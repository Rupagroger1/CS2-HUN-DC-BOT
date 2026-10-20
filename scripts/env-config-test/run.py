# Kamu .env-es próba a .github/scripts/env_config.py-hoz (Env config munkafolyamat): a több kulcsos törlés, a tiltott kulcsok,
# a BOM és a CRLF megőrzése, és hogy az egy kulcsos set / unset változatlanul működik. A szerverhez nem nyúl.
# Futtatás: python3 scripts/env-config-test/run.py
import os
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PY = os.path.join(ROOT, '.github', 'scripts', 'env_config.py')
EXAMPLE = os.path.join(ROOT, '.env.example')
failures = 0


def run(content, key, action='unset', value=''):
    d = tempfile.mkdtemp()
    orig, new, msg = (os.path.join(d, n) for n in ('orig', 'new', 'msg'))
    with open(orig, 'wb') as f:
        f.write(content)
    env = dict(os.environ, ACTION=action, KEY=key, VALUE=value, ENV_EXAMPLE=EXAMPLE, PYTHONUTF8='1')
    p = subprocess.run([sys.executable, PY, 'edit', orig, new, msg], env=env, capture_output=True)
    out = p.stdout.decode('utf-8')
    new_bytes = open(new, 'rb').read() if os.path.exists(new) else None
    message = open(msg, encoding='utf-8').read() if os.path.exists(msg) else ''
    return p.returncode, out, new_bytes, message


def check(name, cond, detail=''):
    global failures
    print(('PASS  ' if cond else 'FAIL  ') + name + ('' if cond else '  -> ' + detail))
    if not cond:
        failures += 1


BASE = (
    'DISCORD_TOKEN=abc.def.ghi1234567890abcdefghijklmnopqrstuvwxyzABCDEFGH\n'
    'GUILD_ID=1111997202513006613\n'
    '# megjegyzés: kredit\n'
    'CREDIT_POOL_PER_HOUR=15000\n'
    'CREDIT_TEXT_WEIGHT=1\n'
    'export ROB_MIN_AMOUNT=100\n'
    'TEXT_XP_MIN=15\n'
    'ROLE_PING_MUTE_MS=3600000\n'
    'NEW_ACCOUNT_ROLE_NAME="Felfüggesztett"\n'
    'MYSQL_HOST=db.example\n'
    'CRATE_CONFIG_PATH=./data/crates.json\n'
    'RESTRICT_GUILD_ID=\n'
    'CS2_NEWS_AUTHOR_ICON=https://cdn.example.com/a1b2c3.png\n'
    'BOT_ACTIVITY_NAME=\n'
    'WEBSITE_SYNC_TOKEN=xyz\n'
)

# 1) Több kulcs törlése: pontosan azok a sorok tűnnek el, minden más bájtra marad
code, out, new, msg = run(BASE.encode(), 'CREDIT_POOL_PER_HOUR, CREDIT_TEXT_WEIGHT,ROB_MIN_AMOUNT ROLE_PING_MUTE_MS;BOT_ACTIVITY_NAME,NEW_ACCOUNT_ROLE_NAME')
expected = '\n'.join(l for l in BASE.split('\n') if not l.startswith(('CREDIT_POOL', 'CREDIT_TEXT', 'export ROB', 'ROLE_PING', 'BOT_ACTIVITY', 'NEW_ACCOUNT'))).encode()
check('több kulcs: sikeres (0)', code == 0, out)
check('több kulcs: csak a megadott sorok tűntek el', new == expected, repr(new))
check('több kulcs: az üzenet felsorolja mind a 6-ot', msg.startswith('6 beállítás törölve:') and msg.count('\n- ') == 6, msg)
check('több kulcs: a nem .env.example-beli érték rejtve', 'ROLE_PING_MUTE_MS (régi érték: `••••' in msg, msg)
check('több kulcs: az ismert érték látszik', 'CREDIT_POOL_PER_HOUR (régi érték: `15000`)' in msg, msg)

# 2) Hiányzó kulcs: nem hiba, külön sorban jelzi
code, out, new, msg = run(BASE.encode(), 'CREDIT_POOL_PER_HOUR,NINCS_ILYEN_KULCS')
check('hiányzó kulcs: sikeres, a meglévőt törli', code == 0 and b'CREDIT_POOL_PER_HOUR' not in new, out)
check('hiányzó kulcs: jelzi', 'Nem volt az .env-ben (nincs teendő): NINCS_ILYEN_KULCS' in msg, msg)

# 3-7) Tiltott kulcsok: egyik sem törlődik
for label, keys in [
    ('titkos kulcs (MYSQL_HOST)', 'CREDIT_POOL_PER_HOUR,MYSQL_HOST'),
    ('titkos kulcs (WEBSITE_SYNC_TOKEN)', 'CREDIT_POOL_PER_HOUR,WEBSITE_SYNC_TOKEN'),
    ('útvonal-kulcs', 'CREDIT_POOL_PER_HOUR,CRATE_CONFIG_PATH'),
    ('védett kulcs', 'CREDIT_POOL_PER_HOUR,RESTRICT_GUILD_ID'),
    ('titokszerű érték', 'CREDIT_POOL_PER_HOUR,CS2_NEWS_AUTHOR_ICON'),
    ('GUILD_ID', 'CREDIT_POOL_PER_HOUR,GUILD_ID'),
]:
    code, out, new, msg = run(BASE.encode(), keys)
    check('elutasítva, semmi sem törlődik: ' + label, code == 1 and new is None and 'egyiket sem törlöm' in out, out)

# 8) Kétszer szereplő kulcs
code, out, new, msg = run((BASE + 'CREDIT_TEXT_WEIGHT=2\n').encode(), 'CREDIT_POOL_PER_HOUR,CREDIT_TEXT_WEIGHT')
check('kétszer szereplő kulcs: elutasítva', code == 1 and new is None and 'többször szerepel' in out, out)

# 9) Mind hiányzik: nincs teendő
code, out, new, msg = run(BASE.encode(), 'AAA_BBB,CCC_DDD')
check('mind hiányzik: nincs teendő (10)', code == 10 and new is None, out)

# 10) Szabálytalan név: a kimenetbe nem kerül bele
code, out, new, msg = run(BASE.encode(), 'CREDIT_POOL_PER_HOUR,::warning::betores')
check('szabálytalan név: elutasítva, a szöveg nem kerül a kimenetbe', code == 1 and '::warning::betores' not in out and 'betores' not in out, out)

# 11) Túl sok kulcs
code, out, new, msg = run(BASE.encode(), ','.join('KEY_%d_X' % i for i in range(201)))
check('201 kulcs: elutasítva', code == 1 and 'legfeljebb 200' in out, out)

# 12) BOM és CRLF megmarad
crlf = ('﻿' + BASE.replace('\n', '\r\n')).encode()
code, out, new, msg = run(crlf, 'CREDIT_POOL_PER_HOUR,TEXT_XP_MIN')
exp = ('﻿' + '\r\n'.join(l for l in BASE.split('\n') if not l.startswith(('CREDIT_POOL', 'TEXT_XP_MIN')))).encode()
check('BOM + CRLF: megmarad, csak a 2 sor tűnik el', code == 0 and new == exp, repr(new[:80]) if new else out)

# 13) Utolsó sor törlése záró sortörés nélkül
code, out, new, msg = run((BASE + 'LAST_ONE_X=1').encode(), 'CREDIT_POOL_PER_HOUR,LAST_ONE_X')
check('utolsó sor (záró sortörés nélkül) törölhető', code == 0 and new is not None and b'LAST_ONE_X' not in new and new.endswith(b'\nWEBSITE_SYNC_TOKEN=xyz'), repr(new[-40:]) if new else out)

# 14) Egy kulcs: a régi viselkedés változatlan
code, out, new, msg = run(BASE.encode(), 'CREDIT_POOL_PER_HOUR')
check('egy kulcs: régi üzenet', code == 0 and msg == 'CREDIT_POOL_PER_HOUR: törölve (régi érték: `15000`)', msg)
code, out, new, msg = run(BASE.encode(), 'MYSQL_HOST')
check('egy kulcs: titkos kulcs elutasítva', code == 1 and new is None, out)
code, out, new, msg = run(BASE.encode(), 'TEXT_XP_MIN', action='set', value='20')
check('set: változatlanul működik', code == 0 and b'TEXT_XP_MIN=20\n' in new, out)
code, out, new, msg = run(BASE.encode(), 'A,B', action='set', value='1')
check('set: több kulcs nem lehet', code == 1 and new is None, out)

print('\n%s' % ('Minden próba rendben.' if not failures else '%d próba hibás.' % failures))
sys.exit(1 if failures else 0)
