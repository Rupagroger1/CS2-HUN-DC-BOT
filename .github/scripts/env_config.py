#!/usr/bin/env python3
"""A Cybrancee szerveren lévő `.env` feldolgozása: ellenőrzés, listázás, egy kulcs átírása, egy vagy több kulcs törlése.

Csak a letöltött fájllal dolgozik, hálózatot nem használ (a letöltést, mentést és feltöltést az env-config-cybrancee.sh végzi).

Alapelvek:
  * Értéket csak biztonságos alakban és csak a `.env.example`-ben szereplő kulcsnál ír ki: egyszerű szöveg / szám, nem titokszerű,
    nem titkos nevű kulcs alatt. Minden más helyett
    csak annyi látszik, hogy elrejtve, és a hossza. A kimenet így nem tartalmazhat sem titkot, sem vezérlőkaraktert (a GitHub
    futtatójának `::parancs::` sorai ellen is véd).
  * Átírni vagy hozzáadni csak a `.env.example` fájlban felsorolt, nem titkos, nem védett kulcsot lehet, biztonságos alakú értékre;
    törölni az ismeretlen (pl. régi, már nem használt) nem titkos kulcsot is lehet, de annak értéke sosem íródik ki.
  * Ha a fájl nem szokványos (CR-only sorvég, NUL, HTML, nem lezárt idézőjel), vagy a kulcs kétszer szerepel / többsoros
    értékű, nem módosít semmit.
  * A módosítás sorszinten történik: a célsoron kívül minden sor bájtra pontosan megmarad (a sorvégek soronként, a fájlvégi
    sortörés hiánya is; egyetlen kivétel: ha egy záró sortörés nélküli CRLF fájl utolsó sorát töröljük, az új utolsó sor végén
    egy CR maradhat, ez a dotenv-nek nem számít). A módosított sor végén álló megjegyzés elvész.

Használat:
  env_config.py check ORIG
  env_config.py list ORIG
  env_config.py edit ORIG NEW MSGFILE      (környezeti változók: ACTION=set|unset, KEY, VALUE; unset-nél a KEY több kulcs is lehet,
                                           vesszővel / szóközzel elválasztva: ha bármelyik nem törölhető, egyiket sem törli)

Kilépési kód: 0 = sikeres (edit: a NEW fájl elkészült), 10 = nincs teendő, 1 = elutasítva / hiba.
"""
import os
import re
import sys

EXIT_OK = 0
EXIT_REFUSED = 1
EXIT_NOOP = 10

MAX_FILE_BYTES = 512 * 1024
MAX_VALUE_LENGTH = 200
MAX_UNSET_KEYS = 200

# Titkos kulcsnevek (kis- és nagybetű mindegy). A MYSQL_ előtag az egész adatbázis-hozzáférést lefedi.
SECRET_KEY_RE = re.compile(
    r'(TOKEN|SECRET|PASS|API_?KEY|KEY$|PRIVATE|CREDENTIAL|DSN|WEBHOOK|COOKIE|SALT|AUTH(?!OR)|SIGNATURE|^MYSQL_|DATABASE_URL|_URL$|_URI$|CONNECTION)'
    r'|(^|_)(KEYS?|PWD|PW|PIN|JWT|PSK|RCON|OTP|SEED|MNEMONIC|PHRASE|PASSPHRASE|GSLT|BEARER|HMAC|CERT|PEM)(_|$)',
    re.IGNORECASE,
)
# Védett kulcsok: hibás átírásuk leállítaná a botot, vagy kikapcsolná a védelmet.
PROTECTED_KEYS = {'GUILD_ID', 'APPLICATION_ID', 'CLIENT_ID', 'DATABASE_PROVIDER', 'RESTRICT_GUILD_ID'}
# Útvonal-jellegű kulcsok: rossz értékkel a bot (pl. naplóforgatás) fontos fájlokat írhatna át vagy törölhetne.
PATH_KEY_RE = re.compile(r'(_PATH|_DIR|_FILE|_FOLDER)$')
# Ha a fájlban egyik sincs, nem a bot .env-je (pl. hibaoldalt kaptunk vissza).
ANCHOR_KEYS = ('DISCORD_TOKEN', 'GUILD_ID')

KEY_SHAPE_RE = re.compile(r'[A-Z][A-Z0-9_]{1,63}')
# Ismeretlen (nem a .env.example-ben szereplő) kulcs nevét csak akkor írjuk ki, ha szokványos, szavakból álló név.
PLAIN_KEY_NAME_RE = re.compile(r'[A-Z][A-Z0-9]{0,19}(_[A-Z0-9]{1,20})+')
SAFE_VALUE_RE = re.compile(r'[\w.,:/ -]*')
LINE_RE = re.compile(r'^([ \t]*(?:export[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]*)([ \t]*=[ \t]*)(.*)$')
QUOTES = ('"', "'", '`')


def key_is_secret(key):
    return bool(SECRET_KEY_RE.search(key))


def value_is_secret(value):
    """Titokszerű érték: URL jelszóval, vagy hosszú, szóköz és vessző nélküli, betűket ÉS számokat tartalmazó karaktersor
    (Discord-token, API-kulcs, JWT...), vagy bármilyen 32+ karakteres, szünet nélküli betű-szám sorozat. A tiszta számsor
    (Discord-azonosító) és a szavakból álló lista nem az."""
    if re.search(r'://[^/@\s:]*:[^/@\s]+@', value):
        return True
    if re.search(r'[A-Za-z0-9]{32,}', value):
        return True
    return (len(value) >= 24 and re.fullmatch(r'[A-Za-z0-9_./+=:-]+', value) is not None
            and re.search('[A-Za-z]', value) is not None and re.search('[0-9]', value) is not None)


def value_is_plain(value):
    return len(value) <= MAX_VALUE_LENGTH and SAFE_VALUE_RE.fullmatch(value) is not None


def load_known_keys():
    path = os.environ.get('ENV_EXAMPLE') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '.env.example')
    known = set()
    try:
        with open(path, encoding='utf-8') as handle:
            for line in handle:
                match = re.match(r'^\s*#?\s*([A-Z][A-Z0-9_]*)\s*=', line)
                if match:
                    known.add(match.group(1))
    except OSError:
        pass
    return known


class Entry:
    __slots__ = ('key', 'first', 'last', 'prefix', 'value', 'multiline', 'odd', 'unterminated')

    def __init__(self, key, first, last, prefix, value, multiline, odd, unterminated):
        self.key = key
        self.first = first
        self.last = last
        self.prefix = prefix
        self.value = value
        self.multiline = multiline
        self.odd = odd
        self.unterminated = unterminated


def split_lines(text):
    """(sorok sortörés nélkül - a CRLF-ből a CR a sor része marad -, van-e záró sortörés)"""
    lines = text.split('\n')
    if lines and lines[-1] == '':
        lines.pop()
        return lines, True
    return lines, False


def join_lines(lines, trailing_newline):
    return '\n'.join(lines) + ('\n' if trailing_newline and lines else '')


def strip_cr(line):
    return line[:-1] if line.endswith('\r') else line


def find_close(segment, quote):
    index = 0
    while index < len(segment):
        char = segment[index]
        if char == '\\' and index + 1 < len(segment) and segment[index + 1] == quote:
            index += 2
            continue
        if char == quote:
            return index
        index += 1
    return None


def parse(text):
    """A dotenv szabályai szerint: idézőjeles érték több soron át is tarthat; a `#` az idézőjelen kívül megjegyzést kezd."""
    lines, _ = split_lines(text)
    entries = []
    index = 0
    while index < len(lines):
        body = strip_cr(lines[index])
        match = LINE_RE.match(body)
        if not match:
            index += 1
            continue
        prefix, key, _equals, rest = match.groups()
        if rest[:1] in QUOTES:
            quote = rest[0]
            parts = []
            current = index
            segment = rest[1:]
            while True:
                position = find_close(segment, quote)
                if position is not None:
                    parts.append(segment[:position])
                    tail = segment[position + 1:].strip(' \t')
                    entries.append(Entry(key, index, current, prefix, '\n'.join(parts), current > index,
                                         bool(tail) and not tail.startswith('#'), False))
                    index = current + 1
                    break
                parts.append(segment)
                current += 1
                if current >= len(lines):
                    entries.append(Entry(key, index, len(lines) - 1, prefix, None, True, True, True))
                    index = len(lines)
                    break
                segment = strip_cr(lines[current])
        else:
            value = rest.split('#', 1)[0].strip(' \t')
            entries.append(Entry(key, index, index, prefix, value, False, False, False))
            index += 1
    return entries


def decode(raw):
    """(szöveg BOM nélkül, volt-e BOM, hiba) - a szokatlan tartalmat (nem UTF-8, NUL, CR-only sorvég) elutasítja.
    Az elején álló BOM (Windowsos szerkesztők teszik oda) megengedett, íráskor megmarad; a dotenv is figyelmen kívül hagyja."""
    if len(raw) > MAX_FILE_BYTES:
        return None, False, 'Az .env szokatlanul nagy, nem nyúlok hozzá.'
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        return None, False, 'Az .env nem UTF-8 kódolású szöveg, nem nyúlok hozzá.'
    bom = text.startswith('\ufeff')
    if bom:
        text = text[1:]
    if '\x00' in text:
        return None, False, 'Az .env NUL karaktert tartalmaz (nem sima szövegfájl), nem nyúlok hozzá.'
    for line in text.split('\n'):
        if '\r' in strip_cr(line):
            return None, False, 'Az .env sorvége szokatlan (magányos CR karakter), nem nyúlok hozzá.'
    return text, bom, None


def check_text(text):
    if re.search(r'<\s*(html|!doctype|head|body)\b', text[:4096], re.IGNORECASE):
        return 'A szerver nem .env fájlt adott vissza (HTML-oldalnak tűnik), nem nyúlok hozzá.'
    entries = parse(text)
    if not entries:
        return 'Az .env üresnek tűnik vagy nem beállítás-fájl, nem nyúlok hozzá.'
    if any(entry.unterminated for entry in entries):
        return 'Az .env-ben lezáratlan idézőjel van, nem nyúlok hozzá.'
    if not any(entry.key in ANCHOR_KEYS for entry in entries):
        return 'Az .env-ben nincs DISCORD_TOKEN vagy GUILD_ID, ez nem a bot beállításfájlja, nem nyúlok hozzá.'
    return None


def load(path):
    with open(path, 'rb') as handle:
        raw = handle.read()
    text, bom, error = decode(raw)
    if error is None:
        error = check_text(text)
    return text, error, bom


def render_value(key, entry_value, quoted_odd=False, known=None):
    """(kiírható szöveg, rejtett-e). Soha nem ad vissza biztonságosnak nem ítélt tartalmat: értéket csak a .env.example-ben
    szereplő (ismert), nem titkos nevű kulcsnál mutat; ha a .env.example nem olvasható, minden érték rejtve marad."""
    if key_is_secret(key):
        return '•••• (titkos kulcs, %d karakter)' % (len(entry_value) if entry_value is not None else 0), True
    if entry_value is None or quoted_odd:
        return '•••• (nem szokványos érték)', True
    if known is not None and key not in known:
        return '•••• (nem a .env.example-ben szereplő kulcs, %d karakter)' % len(entry_value), True
    if value_is_secret(entry_value):
        return '•••• (titokszerű érték, %d karakter)' % len(entry_value), True
    if entry_value == '':
        return '(üres)', False
    if not value_is_plain(entry_value):
        return '•••• (nem szokványos karakterek, %d karakter)' % len(entry_value), True
    return entry_value, False


def display_key(key, known):
    if key in known or PLAIN_KEY_NAME_RE.fullmatch(key):
        return key
    return None


def command_check(path):
    _, error, _bom = load(path)
    if error:
        print('::error::' + error)
        return EXIT_REFUSED
    return EXIT_OK


def command_list(path):
    text, error, _bom = load(path)
    if error:
        print('::error::' + error)
        return EXIT_REFUSED
    known = load_known_keys()
    summary_path = os.environ.get('GITHUB_STEP_SUMMARY')
    rows = []
    hidden = 0
    odd = 0
    print('A szerver .env beállításai (a titkos és a nem szokványos értékek elrejtve):')
    for entry in parse(text):
        name = display_key(entry.key, known)
        if name is None:
            odd += 1
            continue
        shown, was_hidden = render_value(entry.key, entry.value, entry.multiline or entry.odd, known)
        hidden += 1 if was_hidden else 0
        print('%s=%s' % (name, shown))
        rows.append((name, shown))
    total = len(rows)
    print('Összesen %d beállítás, ebből %d elrejtve.%s' % (total, hidden, (' Ezen kívül %d szokatlan nevű sor kimaradt.' % odd) if odd else ''))
    if summary_path:
        with open(summary_path, 'a', encoding='utf-8') as out:
            out.write('### Az .env beállításai (titkos értékek elrejtve)\n\n| Kulcs | Érték |\n| --- | --- |\n')
            for name, shown in rows:
                out.write('| `%s` | %s |\n' % (name, shown))
            out.write('\nÖsszesen **%d** beállítás, ebből **%d** elrejtve.%s\n' % (total, hidden, (' Ezen kívül %d szokatlan nevű sor kimaradt.' % odd) if odd else ''))
    return EXIT_OK


def refuse(message):
    print('::error::' + message)
    return EXIT_REFUSED


def validate_key(key, known, allow_unknown=False):
    if KEY_SHAPE_RE.fullmatch(key or '') is None:
        return 'Érvénytelen kulcsnév (csak nagybetű, szám és aláhúzás, betűvel kezdődően, legalább 2 karakter).'
    if key_is_secret(key):
        return 'Titkos jellegű kulcsot (token, jelszó, API-kulcs, webhook, adatbázis-hozzáférés) ezen az úton nem módosítok: azt a Cybrancee panelen állítsd be.'
    if key in PROTECTED_KEYS:
        return 'Védett kulcs (a bot működéséhez vagy a védelemhez elengedhetetlen), ezen az úton nem módosítom.'
    if PATH_KEY_RE.search(key):
        return 'Útvonal-jellegű kulcsot (…_PATH, …_DIR, …_FILE) ezen az úton nem módosítok: rossz érték fontos fájlokat vihetne el.'
    if key not in known and not allow_unknown:
        return 'Ismeretlen kulcs: csak a .env.example fájlban felsorolt beállítás írható át (új kulcsot előbb abba kell felvenni).'
    return None


def validate_value(value):
    if value == '':
        return 'Üres érték: törléshez az unset műveletet használd.'
    if value != value.strip(' '):
        return 'Az érték elején és végén nem lehet szóköz.'
    if not value_is_plain(value):
        return ('Az érték csak betűt, számot, szóközt, pontot, vesszőt, kettőspontot, per-jelet, kötőjelet és aláhúzást tartalmazhat '
                '(legfeljebb %d karakter); bonyolultabb értéket a Cybrancee panelen állíts be.' % MAX_VALUE_LENGTH)
    if value_is_secret(value):
        return 'Az érték titokszerűnek tűnik (hosszú kulcs / URL jelszóval): titkot ezen az úton nem írok, azt a panelen állítsd be.'
    return None


def split_key_list(raw):
    """Az unset KEY mezője több kulcsot is tartalmazhat (vessző, pontosvessző, szóköz vagy sortörés választja el)."""
    keys = []
    for item in re.split(r'[\s,;]+', raw or ''):
        if item and item not in keys:
            keys.append(item)
    return keys


def command_unset_many(orig_path, new_path, msg_path, keys):
    """Több kulcs törlése egyetlen lépésben (egy mentés, egy írás). Ha bármelyik kulcs nem törölhető, egyiket sem törli."""
    if len(keys) > MAX_UNSET_KEYS:
        return refuse('Egyszerre legfeljebb %d kulcs törölhető (most %d).' % (MAX_UNSET_KEYS, len(keys)))
    known = load_known_keys()
    problems = []
    for key in keys:
        error = validate_key(key, known, allow_unknown=True)
        if error:
            # A név csak akkor kerül a kimenetbe, ha szabályos kulcsnév (a kimenetbe nem kerülhet tetszőleges szöveg).
            name = key if KEY_SHAPE_RE.fullmatch(key) else '(érvénytelen név)'
            problems.append('%s: %s' % (name, error))
    text, error, bom = load(orig_path)
    if error:
        return refuse(error)
    lines, trailing_newline = split_lines(text)
    entries = parse(text)
    targets = set(keys)
    removed = []
    missing = []
    for key in keys:
        matches = [entry for entry in entries if entry.key == key]
        if not matches:
            missing.append(key)
            continue
        if len(matches) > 1:
            problems.append('%s: többször szerepel az .env-ben, ezt a panelen rendezd.' % key)
            continue
        match = matches[0]
        if match.multiline or match.odd:
            problems.append('%s: többsoros vagy nem szokványos alakú érték, ezen az úton nem törlöm.' % key)
            continue
        if value_is_secret(match.value):
            problems.append('%s: a jelenlegi értéke titokszerű, ezen az úton nem törlöm.' % key)
            continue
        removed.append(match)
    if problems:
        for problem in problems:
            print('::error::' + problem)
        return refuse('%d kulcs nem törölhető (lásd fent), ezért egyiket sem törlöm. Vedd ki őket a listából, és futtasd újra.' % len(problems))
    if not removed:
        return finish(msg_path, 'A megadott kulcsok egyike sincs az .env-ben. Nincs teendő.', EXIT_NOOP)

    drop = set()
    for match in removed:
        drop.update(range(match.first, match.last + 1))
    new_lines = [line for index, line in enumerate(lines) if index not in drop]
    new_text = join_lines(new_lines, trailing_newline)
    problem = check_text(new_text)
    if problem:
        return refuse('A módosítás után az .env nem maradna érvényes, ezért nem írok. (%s)' % problem.rstrip('.'))
    # Belső ellenőrzés: a megadott kulcsokon kívül minden beállítás változatlan, a megadott kulcsok egyike sem maradt meg,
    # és pontosan annyi sor tűnt el, amennyit a törölt beállítások elfoglaltak.
    after = parse(new_text)
    kept_before = [(e.key, e.value) for e in entries if e.key not in targets]
    kept_after = [(e.key, e.value) for e in after if e.key not in targets]
    if (kept_before != kept_after or any(e.key in targets for e in after)
            or len(new_lines) != len(lines) - len(drop)):
        return refuse('Belső ellenőrzés sikertelen: a módosítás a megadott kulcsokon kívül mást is érintene. Nem írok.')

    removed.sort(key=lambda entry: entry.first)
    parts = ['%d beállítás törölve:' % len(removed)]
    for match in removed:
        parts.append('- %s (régi érték: `%s`)' % (match.key, render_value(match.key, match.value, known=known)[0]))
    if missing:
        parts.append('- Nem volt az .env-ben (nincs teendő): %s' % ', '.join(missing))
    with open(new_path, 'wb') as handle:
        handle.write((('﻿' if bom else '') + new_text).encode('utf-8'))
    return finish(msg_path, '\n'.join(parts), EXIT_OK)


def command_edit(orig_path, new_path, msg_path):
    action = os.environ.get('ACTION', '')
    key = os.environ.get('KEY', '')
    value = os.environ.get('VALUE', '')
    if action not in ('set', 'unset'):
        return refuse('Ismeretlen művelet (list / set / unset).')
    if action == 'unset':
        keys = split_key_list(key)
        if len(keys) > 1:
            return command_unset_many(orig_path, new_path, msg_path, keys)
    known = load_known_keys()
    error = validate_key(key, known, allow_unknown=(action == 'unset'))
    if error:
        return refuse(error)
    if action == 'set':
        error = validate_value(value)
        if error:
            return refuse(error)
    text, error, bom = load(orig_path)
    if error:
        return refuse(error)
    lines, trailing_newline = split_lines(text)
    entries = parse(text)
    matches = [entry for entry in entries if entry.key == key]
    if len(matches) > 1:
        return refuse('A(z) %s kulcs többször szerepel az .env-ben: ezt a panelen rendezd, itt nem módosítom.' % key)
    match = matches[0] if matches else None
    if match is not None:
        if match.multiline or match.odd:
            return refuse('A(z) %s értéke többsoros vagy nem szokványos alakú, ezen az úton nem módosítom.' % key)
        if value_is_secret(match.value):
            return refuse('A(z) %s jelenlegi értéke titokszerű, ezen az úton nem módosítom és nem törlöm.' % key)

    old_shown = render_value(key, match.value, known=known)[0] if match is not None else None
    new_lines = list(lines)
    new_trailing = trailing_newline

    if action == 'set':
        if match is not None and match.value == value:
            return finish(msg_path, '%s már ennyi: `%s`. Nincs teendő.' % (key, old_shown), EXIT_NOOP)
        rendered = '"%s"' % value if ' ' in value else value
        if match is not None:
            had_cr = lines[match.first].endswith('\r')
            new_lines[match.first] = match.prefix + key + '=' + rendered + ('\r' if had_cr else '')
            message = '%s: `%s` → `%s`' % (key, old_shown, value)
        else:
            crlf = sum(1 for line in lines if line.endswith('\r')) * 2 > len(lines)
            if not trailing_newline and new_lines:
                if crlf and not new_lines[-1].endswith('\r'):
                    new_lines[-1] += '\r'
            new_lines.append(key + '=' + rendered + ('\r' if crlf else ''))
            new_trailing = True
            message = '%s: új beállítás: `%s`' % (key, value)
    else:
        if match is None:
            return finish(msg_path, '%s nincs az .env-ben. Nincs teendő.' % key, EXIT_NOOP)
        del new_lines[match.first:match.last + 1]
        message = '%s: törölve (régi érték: `%s`)' % (key, old_shown)

    new_text = join_lines(new_lines, new_trailing)
    problem = check_text(new_text)
    if problem:
        return refuse('A módosítás után az .env nem maradna érvényes, ezért nem írok. (%s)' % problem.rstrip('.'))
    # Belső ellenőrzés: a megadott kulcson kívül minden sor változatlan, a kulcs értéke pontosan a kívánt.
    after = parse(new_text)
    kept_before = [(e.key, e.value) for e in entries if e.key != key]
    kept_after = [(e.key, e.value) for e in after if e.key != key]
    target_after = [e for e in after if e.key == key]
    if kept_before != kept_after or (action == 'set' and (len(target_after) != 1 or target_after[0].value != value)) or (action == 'unset' and target_after):
        return refuse('Belső ellenőrzés sikertelen: a módosítás a megadott kulcson kívül mást is érintene. Nem írok.')
    if action == 'set' and match is not None:
        lines_ok = (len(new_lines) == len(lines) and new_lines[:match.first] == lines[:match.first]
                    and new_lines[match.first + 1:] == lines[match.first + 1:])
    elif action == 'set':
        lines_ok = (len(new_lines) == len(lines) + 1 and new_lines[:len(lines) - 1] == lines[:-1]
                    and new_lines[len(lines) - 1].rstrip('\r') == lines[-1].rstrip('\r'))
    else:
        lines_ok = new_lines == lines[:match.first] + lines[match.last + 1:]
    if not lines_ok:
        return refuse('Belső ellenőrzés sikertelen: a módosítás a megadott kulcson kívül mást is érintene. Nem írok.')

    with open(new_path, 'wb') as handle:
        handle.write((('\ufeff' if bom else '') + new_text).encode('utf-8'))
    return finish(msg_path, message, EXIT_OK)


def finish(msg_path, message, code):
    with open(msg_path, 'w', encoding='utf-8') as handle:
        handle.write(message)
    return code


def main(argv):
    if len(argv) >= 3 and argv[1] == 'check':
        return command_check(argv[2])
    if len(argv) >= 3 and argv[1] == 'list':
        return command_list(argv[2])
    if len(argv) >= 5 and argv[1] == 'edit':
        return command_edit(argv[2], argv[3], argv[4])
    print('Használat: env_config.py check|list ORIG | edit ORIG NEW MSGFILE')
    return EXIT_REFUSED


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv))
    except Exception as error:  # a hibaüzenet soha nem tartalmazhat fájltartalmat
        print('::error::Belső hiba a feldolgozásban (%s), nem módosítottam semmit.' % type(error).__name__)
        sys.exit(EXIT_REFUSED)
