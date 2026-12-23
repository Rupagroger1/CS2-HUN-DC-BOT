#!/usr/bin/env python3
"""A Cybrancee (Pterodactyl) játékszerver konzoljának lekérése és a hibák szétválogatása a game-server-cybrancee.sh-hoz.

Használat: panel_console.py [report | csslog | perf | capture | errors]
  (paraméter nélkül) a konzol sorai, ahogy a panel „View All” fülén látszanak (színkódok és titkok nélkül)
  report             összesítés: hány hiba-jellegű sor van, ebből melyik ismert és ártalmatlan, és melyik figyelendő
  csslog             a standard bemeneten kapott CounterStrikeSharp-napló hibái ([EROR], [FATL]) csoportosítva, az ok
                     (a kivétel) sorával; NEW_HOURS (alapból 3): ennyi órán belüli hibák külön is számolva
  perf               a standard bemeneten kapott CounterStrikeSharp-napló CS2HUN-teljesítménysorai (5 percenként: tick,
                     akadás, plugin-idő, GC, memória, időzítők), az akadás-figyelmeztetések és a percenkénti párosítási
                     idők, táblázatban és összesítve; PERF_ROWS (alapból 150): legfeljebb ennyi sor a táblázatban
  capture            a konzol élő rögzítése (előzmények nélkül) a standard kimenetre, soronként, amíg le nem állítják
                     (SIGTERM) vagy le nem telik CAPTURE_SECONDS (alapból 900); a kapcsolódás után létrehozza a
                     CAPTURE_READY fájlt (ha meg van adva), hogy a hívó csak utána indítsa újra a szervert
  errors             a standard bemeneten kapott konzolsorok közül azok, amelyeket a panel az „Error” fülre tesz (a panel
                     szabálya: a sorban bárhol, kis- és nagybetűtől függetlenül ott van az „error” betűsor), fajtánként
                     összevonva, darabszámmal, egy példával és – ha ismert – a magyarázatával

Környezeti változók: PANEL_URL, PANEL_API_KEY, SERVER_ID; REDACT (soronként egy elrejtendő érték, pl. az RCON-jelszó);
CONSOLE_WAIT (legfeljebb ennyi másodpercig gyűjt, alapból 8). A panel a konzolnak csak az utolsó ~150 sorát őrzi.

A konzol a panel websocketjén érhető el (ugyanúgy, ahogy a böngésző kapja): a panel API-ja ad egy rövid életű tokent és a
websocket címét, a „send logs” kérésre a szerver elküldi az előzményeket. Csak a Python alapkönyvtárát használja.
Hiba esetén a standard hibakimenetre ír, a kilépési kód 1.
"""
import base64
import calendar
import json
import os
import re
import signal
import socket
import ssl
import struct
import sys
import time
import urllib.parse
import urllib.request

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r")
# Az indítási sorban a titkok (a Pterodactyl kiírja a teljes parancsot) és a napló-fogadó kulcsa.
SECRET_ARGS = re.compile(r'((?:^|\s)\+?(?:rcon_password|sv_password|sv_setsteamaccount)\s+)("[^"]*"|\S+)')
LOG_KEY = re.compile(r"(/cs2-log/)[^\s\"']+")
# A játékosok IP-címe (a „watch” kimenetében, MASK_IPS=1): a munkafolyamat naplóját más is láthatja.
IPV4 = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
MASK_IPS = os.environ.get("MASK_IPS") == "1"

# Hiba-jellegű sor: hibát, sikertelenséget, kivételt jelző szó, plusz a pluginok [EROR]/[FATL] sorai. Az „error” előtt nem
# állhat betű: a panel „Error” füle a „terrorist” szót is hibának számolja (pl. a server_cvar „cash_team_terrorist_…”
# sorait), ezért mutat ott sokszor 99+ hibát.
ERRORISH = re.compile(r"(?<![a-z])error|fail|exception|fatal|\[EROR\]|\[FATL\]|crash|couldn't|unable to|segmentation", re.I)

# Ismert, ártalmatlan sorok: a dedikált CS2 szerver nem rajzol és nincs felhasználója, ezek a kliens részei.
KNOWN = [
    (re.compile(r"texturebase\.cpp.*Falling back to error texture", re.I),
     "textúra/lightmap nem tölthető be – a szerver nem rajzol, ártalmatlan"),
    (re.compile(r"librenderdoc\.so", re.I),
     "librenderdoc.so hiányzik – grafikus hibakereső, szerveren nem kell"),
    (re.compile(r"^with error:\s*$", re.I),
     "egy könyvtár betöltése nem sikerült (melyik: az előtte lévő sor; az ok: az utána lévő)"),
    (re.compile(r"Error writing user config file 'cfg/cs2_user_", re.I),
     "játékos-beállítófájl (cs2_user_*.vcfg) nem írható – a szervernek nincs felhasználója"),
    (re.compile(r'Failed loading resource "[^"]*\.vvis_c" \(ERROR_FILEOPEN', re.I),
     "pálya láthatósági adata (.vvis_c) hiányzik – a játékot nem érinti"),
    (re.compile(r"Unknown command '(mp_weapons_glow_on_ground|sv_gameinstructor_enable)'", re.I),
     "a CS2 alap játékmód-beállításának elavult parancsa – ártalmatlan"),
    (re.compile(r"exec: couldn't exec '\{\*\}cfg/gamemode_\w+_server\.cfg'", re.I),
     "nincs külön gamemode_*_server.cfg – nem is kell"),
    (re.compile(r"exec: couldn't exec '\{\*\}cfg/maps/[^']+\.cfg'", re.I),
     "nincs pályánkénti beállítófájl (cfg/maps/*.cfg) – nem is kell"),
    (re.compile(r"\[S_API FAIL\] Tried to access Steam interface \w+ before SteamAPI_Init succeeded", re.I),
     "a szerver indításkor a Steam-kapcsolat előtt kérdez – a CS2 szokásos indítási üzenete, ártalmatlan"),
    (re.compile(r"Error parsing string 'kRender\w+' as int", re.I),
     "egy pálya-objektum fényhatása szövegként van megadva – a pálya hibája, alapértéken marad, a játékot nem érinti"),
    (re.compile(r"CNavMesh::TestRayToMesh error\.\s+Ray did not exit nav area", re.I),
     "a botok útkeresése: az aréna-pálya navigációs hálója pontatlan (a bot csak páratlan létszámnál van) – ártalmatlan"),
]



def fail(message):
    print(message, file=sys.stderr)
    sys.exit(1)


def websocket_credentials(panel, key, server):
    url = f"{panel}/api/client/servers/{server}/websocket"
    request = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {key}",
        "Accept": "Application/vnd.pterodactyl.v1+json",
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        data = json.load(response)["data"]
    return data["token"], data["socket"]


class WebSocket:
    """Egyszerű websocket-kliens (RFC 6455): szöveges üzenetek küldése és fogadása."""

    def __init__(self, url, origin, timeout):
        parts = urllib.parse.urlparse(url)
        port = parts.port or (443 if parts.scheme == "wss" else 80)
        sock = socket.create_connection((parts.hostname, port), timeout=timeout)
        if parts.scheme == "wss":
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=parts.hostname)
        self.sock = sock
        key = base64.b64encode(os.urandom(16)).decode()
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        sock.sendall((
            f"GET {path} HTTP/1.1\r\nHost: {parts.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: {origin}\r\n\r\n"
        ).encode())
        self.buffer = b""
        while b"\r\n\r\n" not in self.buffer:
            chunk = sock.recv(4096)
            if not chunk:
                raise ConnectionError("a websocket kapcsolat bontva a kézfogás alatt")
            self.buffer += chunk
        head, self.buffer = self.buffer.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0].decode("latin-1")
        if " 101 " not in f"{status} ":
            raise ConnectionError(f"a websocket nem nyílt meg: {status}")

    def _read(self, count):
        while len(self.buffer) < count:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("a websocket kapcsolat bontva")
            self.buffer += chunk
        data, self.buffer = self.buffer[:count], self.buffer[count:]
        return data

    def _send_frame(self, opcode, payload):
        mask = os.urandom(4)
        header = bytes([0x80 | opcode])
        if len(payload) < 126:
            header += bytes([0x80 | len(payload)])
        elif len(payload) < 65536:
            header += bytes([0x80 | 126]) + struct.pack(">H", len(payload))
        else:
            header += bytes([0x80 | 127]) + struct.pack(">Q", len(payload))
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(header + mask + masked)

    def send(self, obj):
        self._send_frame(0x1, json.dumps(obj).encode())

    def receive(self):
        """A következő szöveges üzenet (a ping-re pong megy, a darabolt üzenetet összerakja); bontáskor None."""
        message = b""
        while True:
            first, second = self._read(2)
            opcode, length = first & 0x0F, second & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._read(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._read(8))[0]
            mask = self._read(4) if second & 0x80 else None
            payload = self._read(length)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:
                return None
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode in (0x1, 0x2, 0x0):
                message += payload
                if first & 0x80:
                    return message.decode("utf-8", "replace")

    def close(self):
        try:
            self._send_frame(0x8, b"")
            self.sock.close()
        except OSError:
            pass


def fetch_console(panel, key, server, wait):
    token, url = websocket_credentials(panel, key, server)
    ws = WebSocket(url, panel, timeout=10)
    lines = []
    try:
        ws.send({"event": "auth", "args": [token]})
        deadline = time.monotonic() + wait
        asked = False
        last_line = None
        while time.monotonic() < deadline:
            # A „send logs” után az előzmények egyben jönnek: ha 2 mp-ig nincs új sor, kész.
            if last_line is not None and time.monotonic() - last_line > 2:
                break
            ws.sock.settimeout(max(0.2, min(2.0, deadline - time.monotonic())))
            try:
                raw = ws.receive()
            except socket.timeout:
                continue
            if raw is None:
                break
            event = json.loads(raw)
            name, args = event.get("event"), event.get("args") or []
            if name == "auth success" and not asked:
                ws.send({"event": "send logs", "args": [None]})
                asked = True
                last_line = time.monotonic()
            elif name in ("jwt error", "token expired"):
                raise ConnectionError(f"a panel elutasította a websocket tokent ({name})")
            elif name == "console output" and args:
                lines.extend(str(args[0]).split("\n"))
                last_line = time.monotonic()
        if not asked:
            raise ConnectionError("a panel nem igazolta vissza a websocket tokent (auth success)")
    finally:
        ws.close()
    return lines


def clean(lines, secrets):
    result = []
    for line in lines:
        line = ANSI.sub("", line).rstrip()
        for secret in secrets:
            line = line.replace(secret, "••••")
        line = SECRET_ARGS.sub(r"\1••••", line)
        line = LOG_KEY.sub(r"\1••••", line)
        if MASK_IPS:
            line = IPV4.sub("•.•.•.•", line)
        if line.strip():
            result.append(line)
    return result


# A panel „Error” fülének szabálya (a panel saját kódja, assets/142.*.js: t.toLowerCase().includes("error")): minden sor,
# amiben bárhol ott van az „error” betűsor – így a „TERRORIST” csapatnév is.
def panel_level_error(line):
    return "error" in line.lower()


# A panel „Error” fülére kerülő, de nem hibát jelző sorok magyarázata (a KNOWN után nézzük).
PANEL_ONLY = [
    (re.compile(r"CTMDBG"),
     "a CS2 saját csapatváltási hibakereső sora (nem hiba): a játékos csapatában ott a „TERRORIST” szó"),
    (re.compile(r"TERRORIST"),
     "nem hiba: a sorban a „TERRORIST” csapatnév szerepel"),
]

# Fajták szerint összevonáshoz: a játékos azonosítója („Név<1><[U:1:123]><CT>”), a számok és az elérési utak
# pályanevei egységesítve, így ugyanaz az üzenet más játékossal vagy pályával egy fajta.
PLAYER_ID = re.compile(r'"[^<>]*?<\d+><[^<>]*><[A-Za-z]*>"')
NUMBER = re.compile(r"\d+(?:\.\d+)?")
MAP_PATH = re.compile(r"maps/[^/\s'\")]+")


def error_kind(line):
    key = PLAYER_ID.sub("<játékos>", line)
    key = MAP_PATH.sub("maps/<pálya>", key)
    return NUMBER.sub("#", key).strip()


def explain(line):
    for pattern, label in KNOWN + PANEL_ONLY:
        if pattern.search(line):
            return label
    return None


def errors_report(lines):
    """A panel „Error” fülére kerülő sorok fajtánként (a panel szabályával), darabszámmal és egy példával."""
    kinds = {}
    for index, line in enumerate(lines):
        if not panel_level_error(line):
            continue
        kind = kinds.setdefault(error_kind(line), {
            "count": 0, "example": line, "label": explain(line), "position": index + 1,
            # Az előtte lévő két sor (pl. leállításkor vagy induláskor jön-e), ha az nem maga is „Error” sor.
            "before": [prev for prev in lines[max(0, index - 2):index] if not panel_level_error(prev)],
            # És az utána lévő két sor (pl. a „with error:” után maga a hibaüzenet, vagy hogy végül sikerült-e).
            "after": [nxt for nxt in lines[index + 1:index + 3] if not panel_level_error(nxt)],
        })
        kind["count"] += 1
    total = sum(kind["count"] for kind in kinds.values())
    print(f"A panel „Error” fülére került sorok: {total} ({len(kinds)} féle), az összes rögzített sorból: {len(lines)}")
    ordered = sorted(kinds.values(), key=lambda kind: -kind["count"])
    for kind in ordered[:60]:
        label = f" – {kind['label']}" if kind["label"] else ""
        print(f"  - {kind['count']}×{label} (először a rögzítés {kind['position']}. sorában)")
        for prev in kind["before"]:
            print(f"      előtte: {prev[:200]}")
        print(f"    | {kind['example'][:300]}")
        for nxt in kind["after"]:
            print(f"      utána: {nxt[:200]}")
    if len(ordered) > 60:
        print(f"  … és még {len(ordered) - 60} féle")
    return total


def capture_console(panel, key, server, seconds, ready):
    """A konzol élő sorai a standard kimenetre (soronként, azonnal kiírva), előzmények nélkül."""
    token, url = websocket_credentials(panel, key, server)
    ws = WebSocket(url, panel, timeout=10)
    deadline = time.monotonic() + seconds
    authed = False
    try:
        ws.send({"event": "auth", "args": [token]})
        while time.monotonic() < deadline:
            ws.sock.settimeout(max(0.2, min(2.0, deadline - time.monotonic())))
            try:
                raw = ws.receive()
            except socket.timeout:
                continue
            if raw is None:
                break
            event = json.loads(raw)
            name, args = event.get("event"), event.get("args") or []
            if name == "auth success":
                if not authed and ready:
                    with open(ready, "w", encoding="utf-8"):
                        pass
                authed = True
            elif name == "token expiring":
                # A websocket tokenje ~10 percig él: lejárat előtt új tokennel azonosítjuk magunkat újra.
                token, _ = websocket_credentials(panel, key, server)
                ws.send({"event": "auth", "args": [token]})
            elif name in ("jwt error", "token expired"):
                raise ConnectionError(f"a panel elutasította a websocket tokent ({name})")
            elif name == "console output" and args and authed:
                for line in str(args[0]).split("\n"):
                    sys.stdout.write(line + "\n")
                sys.stdout.flush()
            elif name == "daemon message" and args and authed:
                sys.stdout.write(f"[Pterodactyl Daemon]: {args[0]}\n")
                sys.stdout.flush()
        if not authed:
            raise ConnectionError("a panel nem igazolta vissza a websocket tokent (auth success)")
    finally:
        ws.close()


def report(lines):
    errorish = [line for line in lines if ERRORISH.search(line)]
    known = {}
    unknown = []
    for line in errorish:
        for pattern, label in KNOWN:
            if pattern.search(line):
                known[label] = known.get(label, 0) + 1
                break
        else:
            unknown.append(line)
    print(f"Konzol: {len(lines)} sor (a panel az utolsó ~150-et őrzi), ebből hiba-jellegű: {len(errorish)}"
          f" – ismert, ártalmatlan: {len(errorish) - len(unknown)}, figyelendő: {len(unknown)}")
    if known:
        print("Ismert, ártalmatlan (a dedikált szervernek nincs grafikája és játékosfiókja):")
        for label, count in sorted(known.items(), key=lambda item: -item[1]):
            print(f"  - {count}× {label}")
    if unknown:
        print("Figyelendő sorok:")
        for line in unknown:
            print(f"  | {line}")
    return len(unknown)


CSS_ENTRY = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.\d+ [+-]\d{2}:\d{2} \[(\w{4})\] (.*)$")
PLUGIN_LOADING = re.compile(r"\(cssharp:PluginContext\) Loading plugin (\S+)")
PLUGIN_LOADED = re.compile(r"\(cssharp:PluginContext\) Finished loading plugin ")
PLUGIN_FAILED = re.compile(r"Failed to load plugin from \S*/([^/\s]+)\.dll")


def css_stamp(day, clock):
    return calendar.timegm(time.strptime(f"{day} {clock}", "%Y-%m-%d %H:%M:%S"))


def plugin_loads(text):
    """Pluginonként (a .dll neve) a legutóbbi sikeres betöltés ideje: „Loading plugin X”, majd „Finished loading plugin …”."""
    loaded = {}
    pending = None
    for line in text.splitlines():
        entry = CSS_ENTRY.match(line)
        if not entry:
            continue
        day, clock, _level, message = entry.groups()
        loading = PLUGIN_LOADING.search(message)
        if loading:
            pending = loading.group(1)
        elif PLUGIN_FAILED.search(message):
            pending = None
        elif pending and PLUGIN_LOADED.search(message):
            loaded[pending] = css_stamp(day, clock)
            pending = None
    return loaded


def css_errors(text, new_hours, now=None):
    """A napló [EROR]/[FATL] bejegyzései üzenet szerint csoportosítva: (darab, utolsó időpont, üzenet, ok, új darab).

    Egy plugin betöltési hibája nem számít újnak, ha utána ugyanaz a plugin hibátlanul betöltődött (pl. telepítéskor a
    CounterStrikeSharp az új fájlt azonnal betölti, még a beállítása előtt; az újraindítás után már rendben van)."""
    now = now or time.time()
    loaded = plugin_loads(text)
    groups = {}
    current = None
    for line in text.splitlines():
        entry = CSS_ENTRY.match(line)
        if entry:
            day, clock, level, message = entry.groups()
            current = None
            if level not in ("EROR", "FATL"):
                continue
            stamp = css_stamp(day, clock)
            # A számok (azonosítók, IP-címek, idők) ne bontsák szét az egyforma hibákat.
            key = f"[{level}] {re.sub(r'[0-9]+', '#', message)}"
            group = groups.setdefault(key, {"count": 0, "new": 0, "resolved": 0, "last": "", "stamp": 0, "message": "", "cause": "", "lines": 0})
            group["count"] += 1
            group["last"] = clock
            group["stamp"] = stamp
            group["message"] = f"[{level}] {message}"
            failed = PLUGIN_FAILED.search(message)
            if failed and loaded.get(failed.group(1), 0) > stamp:
                group["resolved"] += 1
            elif now - stamp <= new_hours * 3600:
                group["new"] += 1
            group["lines"] = 0
            current = group
        elif current is not None and line.strip() and current["lines"] < 6:
            # A folytatósorokban a kivétel: a belső („--->”) az igazi ok, különben az első sor (pl. „System.…Exception: …”).
            current["lines"] += 1
            text_line = line.strip()
            if text_line.startswith("--->"):
                current["cause"] = text_line[4:].strip()
                current["lines"] = 6
            elif current["lines"] == 1 and not current["cause"]:
                current["cause"] = text_line
    return groups


def css_report(text, new_hours):
    groups = css_errors(text, new_hours)
    total = sum(g["count"] for g in groups.values())
    new = sum(g["new"] for g in groups.values())
    print(f"CounterStrikeSharp-napló: {total} hiba ({len(groups)} féle), ebből az utolsó {new_hours:g} órában: {new}")
    for group in sorted(groups.values(), key=lambda g: g["stamp"], reverse=True):
        note = ", ÚJ" if group["new"] else (", utána hibátlanul betöltődött" if group["resolved"] == group["count"] else "")
        print(f"  - {group['count']}× (utoljára {group['last']}{note}) {group['message'][:300]}")
        if group["cause"]:
            print(f"      ↳ {group['cause'][:300]}")
    return new


# A CS2HUN plugin teljesítménynaplója (PerfMonitor.cs, 2026-12-07): 5 percenként egy sor, ha volt játékos.
PERF_LINE = re.compile(
    r"CS2HUN: teljesítmény az utolsó (?P<minutes>\d+) percben: legfeljebb (?P<players>\d+) játékos \| "
    r"tick (?P<tick>[\d.,]+)/s \(cél (?P<target>\d+)\), leghosszabb képkocka-köz (?P<gap>\d+) ms, "
    r"akadás \(>2 tick\) (?P<hitches>\d+) db, ebből 100 ms fölött (?P<big>\d+) db \| "
    r"plugin: átlag (?P<plugin>[\d.,]+) ms/képkocka \((?P<pct>[\d.,]+)%\), leghosszabb (?P<pmax>[\d.,]+) ms; .*? \| "
    r"\.NET: GC (?P<g0>\d+)/(?P<g1>\d+)/(?P<g2>\d+), szünet (?P<pause>\d+) ms, foglalás (?P<alloc>[\d.,]+) MB/perc, "
    r"halom (?P<heap>\d+) MB \| memória (?P<mem>\d+) MB \| "
    r"időzítők: CSS (?P<css>\d+), saját (?P<pending>\d+) várakozik \((?P<ran>\d+) lefutott\)")
# A teljesítménysor vége 2026-12-17 óta: a játékosok pingje (mind, és a magyar IP-ről játszók külön; „-”, ha nincs minta).
PING_PART = (r"átlag (?P<{p}avg>\d+) ms, medián (?P<{p}med>\d+) ms, 90% alatt (?P<{p}p90>\d+) ms, "
             r"legnagyobb (?P<{p}max>\d+) ms \((?P<{p}n>\d+) játékos\)")
PING_LINE = re.compile(r"\| ping: (?:" + PING_PART.format(p="") + r"|-); magyar IP: (?:" + PING_PART.format(p="hu") + r"|-)")
# Az azonnali figyelmeztetés, ha 250 ms-nál tovább nem jött képkocka.
HITCH_LINE = re.compile(
    r"CS2HUN: akadás: (?P<gap>\d+) ms-ig nem jött képkocka \((?P<players>\d+) játékos\); az előző képkockában a plugin "
    r"(?P<plugin>[\d.,]+) ms-ot futott, a \.NET szemétgyűjtése (?P<gc>[\d.,]+) ms szünetet tartott")
# A percenkénti aréna-sor párosítási része (Arena: „várakozás a sorban …”). A „2 mp fölött” 2026-12-08 óta van benne
# (a tulajdonos célja: 1,5–2 mp; a régebbi naplókban nincs).
ARENA_LINE = re.compile(
    r"CS2HUN: aréna az utolsó percben: (?P<duels>\d+) párbaj indult.*?"
    r"várakozás a sorban \([^)]*\): (?P<pairs>\d+) párosítás, átlag (?P<avg>[\d.,]+) mp, "
    r"leghosszabb (?P<max>[\d.,]+) mp, (?:2 mp fölött (?P<target>\d+), )?5 mp fölött (?P<over>\d+)"
    r"(?:; visszavágó (?P<rematch>\d+) \((?P<third>\d+) harmadszor egymás után, (?P<human>\d+) emberi párbajból\))?")

# A percsor párbajkezdési része (2026-12-22 óta, FrameStart.cs: a kezdés a képkocka elején), és a javítások külön sorai.
START_PART = re.compile(r"(?P<repaired>\d+) javított párbajkezdés, (?P<late>\d+) párbajnál kesztyű miatt később jövő fegyver")
# A győztes kezének pihenője az új fegyver előtt (2026-12-23 óta, HandRest.cs: az SSG 08 hibás tartása).
HANDS_PART = re.compile(r"(?P<rested>\d+) győztes keze pihent az új fegyver előtt \(legrövidebb (?P<min>\d+) ms\), (?P<missed>\d+) nem")
START_LINE = re.compile(r"CS2HUN: aréna: (?P<what>párbajkezdés javítva: .*|a képkocka eleje nem jött meg.*)")

# A tétlenség miatti szünet kezdete és vége (Arena/DuelWatch.cs). A visszatérés oka csak az újabb naplókban van benne.
IDLE_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) \d+ mp-ig tétlen volt, szünetre került")
BACK_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*?) megmozdult(?: \((?P<how>[^)]*)\))?, visszajött a szünetről")
# A pályaváltás után is szünetelő játékos, és maga az új pálya (2026-12-23: a szünet nem ment át a pályaváltáson).
KEPT_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) a pályaváltás után is szüneten marad")
TEAM_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) csapatválasztása a pálya betöltésekor nem hozza vissza")
# A szünet vége bevitel nélkül (kilépett, csapatot váltott).
LEFT_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) szünete véget ért \((?P<how>[^)]*)\)")
MAP_LINE = re.compile(r"CS2HUN: (?P<map>[\w./-]+): \d+ aréna \(\d+ kezdőpontból\)")
# Az AFK-jelzés (ha ő veszít, a párbaj nem számít) és az „Itt vagy?” figyelmeztetés (2026-12-23 óta).
SIGNAL_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) az előző párbajában sem mozdult: ha most veszít")
WARN_LINE = re.compile(r"CS2HUN: aréna: (?P<name>.*) figyelmeztetést kapott, mert eddig nem mozdult")
# Aki a jelzés után ennyi másodpercen belül nem került szünetre, az közben megmozdult: ott volt (vagy kilépett).
PAUSE_FOLLOWS_SECONDS = 60
# Ha valaki a visszatérése után ennyi másodpercen belül megint szünetre kerül, a visszatérése gyanús: nem volt ott.
AGAIN_SECONDS = 180


# A percsor állapota a perc végén: „most 1 párbaj, 0 várakozó, 2 játékos (1 bot, bot_quota 1)”.
ARENA_NOW = re.compile(r"most \d+ párbaj, \d+ várakozó, \d+ játékos \([^)]*\)")


def number(text):
    return float(text.replace(",", "."))


def ping_cell(row):
    """A táblázat ping-oszlopa: „23 ms (21)” (átlag, és a magyar IP-ről játszóké), vagy „-”."""
    if "avg" not in row:
        return "-"
    return f"{row['avg']:.0f} ms ({row['huavg']:.0f})" if "huavg" in row else f"{row['avg']:.0f} ms (-)"


def ping_total(rows):
    """A ping összesítése a sorok átlagából (a játékosszámmal súlyozva), külön a magyar IP-ről játszókra."""
    def part(prefix):
        rated = [r for _, r in rows if f"{prefix}avg" in r]
        if not rated:
            return "nincs adat"
        weight = sum(r[f"{prefix}n"] for r in rated)
        avg = sum(r[f"{prefix}avg"] * r[f"{prefix}n"] for r in rated) / weight
        return (f"átlag {avg:.0f} ms, a sorok mediánja {sorted(r[f'{prefix}med'] for r in rated)[len(rated) // 2]:.0f} ms, "
                f"legrosszabb 90% {max(r[f'{prefix}p90'] for r in rated):.0f} ms, legnagyobb {max(r[f'{prefix}max'] for r in rated):.0f} ms")
    return f"Ping (a játékosok, 5 perces sorokból): {part('')}; magyar IP-ről: {part('hu')}"


def idle_report(breaks):
    """A tétlenség miatti szünetek (idő mp-ben, mi történt, név, részlet), nevek nélkül: ki mennyi idő után jött vissza,
    utána megint szünetre került-e (a váltakozás a hiba, amit 2026-12-23-án a tulajdonos jelzett), és a pályaváltáson
    átment-e a szünete. Ami történhet: „away” (szünetre került), „back” (visszajött), „kept” (új pályán is szünetel),
    „team” (a csapatválasztása nem számít, mert még tölt), „left” (bevitel nélkül véget ért), „map”."""
    print("=== Szünetek tétlenség miatt (nevek nélkül) ===")
    if not any(what == "away" for _at, what, _name, _how in breaks):
        print("  (nem volt ilyen szünet ebben a naplóban)")
        return
    order, since, back_at, again, lost, waits, rows = {}, {}, {}, 0, 0, [], []
    for at, what, name, how in breaks:
        clock = f"{at // 3600:02d}:{at // 60 % 60:02d}:{at % 60:02d}"
        if what == "map":
            if since:
                rows.append(f"  {clock}  új pálya ({how}), szünetel: {', '.join(f'{order[n]}.' for n in since)} játékos")
            continue
        if what != "away" and name not in since:
            continue
        who = order.setdefault(name, len(order) + 1)
        if what == "kept":
            rows.append(f"  {clock}  {who}. játékos az új pályán is szünetel")
        elif what == "team":
            rows.append(f"  {clock}  {who}. játékostól csapatválasztás jött a pálya betöltésekor (nem számít)")
        elif what == "left":
            del since[name]
            rows.append(f"  {clock}  {who}. játékos szünete véget ért ({how})")
        elif what == "away":
            # Az előző szünetéből nincs visszatérés a naplóban: !afk, csapatválasztás, újracsatlakozás, vagy elveszett szünet.
            lost += name in since
            since[name] = at
            soon = name in back_at and at - back_at[name] <= AGAIN_SECONDS
            again += soon
            rows.append(f"  {clock}  {who}. játékos szünetre került"
                        + (f" ({at - back_at[name]} mp-cel a visszatérése után megint)" if soon else ""))
        else:
            waits.append(at - since.pop(name))
            back_at[name] = at
            rows.append(f"  {clock}  {who}. játékos visszajött {waits[-1]} mp után" + (f" ({how})" if how else ""))
    groups = [("legfeljebb 3 mp", 0, 3), ("4–10 mp", 4, 10), ("11–60 mp", 11, 60), ("60 mp fölött", 61, 10**9)]
    print(f"{sum(1 for b in breaks if b[1] == 'away')} szünet, {len(order)} játékos; {len(waits)} visszatérés: "
          + ", ".join(f"{label} {sum(low <= w <= high for w in waits)}" for label, low, high in groups)
          + f"; {again} alkalommal {AGAIN_SECONDS} mp-en belül megint szünet (váltakozás)"
          + f"; {lost} alkalommal új szünet visszatérési sor nélkül")
    for row in rows[-40:]:
        print(row)


def presence_report(breaks, signals):
    """Kit nézett a szerver tétlennek, és kiről derült ki, hogy ott volt (2026-12-23, a tulajdonos: aktív játékosok kerültek
    AFK-ba). signals: (idő mp-ben, „signal” vagy „warn”, név); a sok, szünet nélküli jelzés téves érzékelésre utal."""
    for kind, label in (("signal", "AFK-jelzés"), ("warn", "„Itt vagy?” figyelmeztetés")):
        rows = [(at, name) for at, what, name in signals if what == kind]
        if not rows:
            print(f"{label}: 0")
            continue
        paused = sum(any(what == "away" and name == who and 0 <= then - at <= PAUSE_FOLLOWS_SECONDS for then, what, name, _how in breaks)
                     for at, who in rows)
        print(f"{label}: {len(rows)} ({len({name for _, name in rows})} játékos), ebből {PAUSE_FOLLOWS_SECONDS} mp-en belül szünet lett "
              f"{paused}, nem lett {len(rows) - paused}")


def perf_report(text, limit=150):
    """A CS2HUN plugin teljesítmény-, akadás- és párosítási sorai egy CounterStrikeSharp-naplóból, összesítve."""
    rows, hitches, arena, starts, fixes, hands, breaks, signals = [], [], [], [], [], [], [], []
    for line in text.splitlines():
        entry = CSS_ENTRY.match(line)
        if not entry:
            continue
        _day, clock, _level, message = entry.groups()
        stamp = clock[:5]
        match = PERF_LINE.search(message)
        if match:
            values = {key: number(value) for key, value in match.groupdict().items()}
            ping = PING_LINE.search(message)
            if ping:
                values.update({key: number(value) for key, value in ping.groupdict().items() if value is not None})
            rows.append((stamp, values))
            continue
        match = HITCH_LINE.search(message)
        if match:
            hitches.append((stamp, {key: number(value) for key, value in match.groupdict().items()}))
            continue
        match = START_LINE.search(message)
        if match:
            fixes.append((stamp, match.group("what")))
            continue
        seen = [(what, match) for what, pattern in (("signal", SIGNAL_LINE), ("warn", WARN_LINE)) if (match := pattern.search(message))]
        if seen:
            hours, minutes, seconds = (int(part) for part in clock.split(":"))
            signals.append((hours * 3600 + minutes * 60 + seconds, seen[0][0], seen[0][1].group("name")))
            continue
        found = [(what, match) for what, pattern in (("away", IDLE_LINE), ("back", BACK_LINE), ("kept", KEPT_LINE),
                                                ("team", TEAM_LINE), ("left", LEFT_LINE), ("map", MAP_LINE))
                 if (match := pattern.search(message))]
        if found:
            what, match = found[0]
            hours, minutes, seconds = (int(part) for part in clock.split(":"))
            fields = match.groupdict()
            breaks.append((hours * 3600 + minutes * 60 + seconds, what, fields.get("name", ""), fields.get("how") or fields.get("map") or ""))
            continue
        match = ARENA_LINE.search(message)
        if match:
            start = START_PART.search(message)
            if start:
                starts.append((int(match.group("duels")), int(start.group("repaired")), int(start.group("late"))))
            rest = HANDS_PART.search(message)
            if rest and int(rest.group("rested")) + int(rest.group("missed")) > 0:
                hands.append((int(rest.group("rested")), int(rest.group("missed")), int(rest.group("min"))))
            values = {key: number(value) for key, value in match.groupdict().items() if value is not None}
            now = ARENA_NOW.search(message)
            values["now"] = now.group(0) if now else ""
            arena.append((stamp, values))

    print("=== Teljesítmény (a CS2HUN plugin 5 perces sorai; az idő UTC, a magyar idő ennél 1 órával több) ===")
    if not rows:
        print("  (nincs teljesítménysor: ebben a naplóban nem volt játékos, vagy a plugin még a régebbi változat)")
    else:
        print(f"{len(rows)} sor, {rows[0][0]}–{rows[-1][0]}, legfeljebb {max(r['players'] for _, r in rows):.0f} játékos")
        if len(rows) > limit:
            print(f"  (az utolsó {limit} sor; a teljes nap összesítése lent)")
        print("  idő    ját.  tick/s  max köz  akadás (100 ms+)  plugin ms/képkocka (max)  GC-szünet  halom  memória"
              "  CSS-időzítők  saját  ping (magyar IP)")
        for stamp, r in rows[-limit:]:
            print(f"  {stamp}  {r['players']:4.0f}  {r['tick']:6.1f}  {r['gap']:4.0f} ms  {r['hitches']:5.0f} ({r['big']:.0f})"
                  f"          {r['plugin']:6.3f} ({r['pmax']:5.1f})             {r['pause']:4.0f} ms  {r['heap']:3.0f} MB"
                  f"  {r['mem']:5.0f} MB  {r['css']:7.0f}  {r['pending']:9.0f}  {ping_cell(r)}")
        ticks = [r["tick"] for _, r in rows]
        first, last = rows[0][1], rows[-1][1]
        print(f"Összesen: tick legkisebb {min(ticks):.1f}/s (átlag {sum(ticks) / len(ticks):.1f}, cél {last['target']:.0f}); "
              f"akadás {sum(r['hitches'] for _, r in rows):.0f} db, ebből 100 ms fölött {sum(r['big'] for _, r in rows):.0f}; "
              f"leghosszabb képkocka-köz {max(r['gap'] for _, r in rows):.0f} ms")
        print(f"Plugin: átlag {sum(r['plugin'] for _, r in rows) / len(rows):.3f} ms/képkocka "
              f"(legfeljebb {max(r['plugin'] for _, r in rows):.3f}), egy képkocka leghosszabb plugin-ideje "
              f"{max(r['pmax'] for _, r in rows):.1f} ms; GC-szünet összesen {sum(r['pause'] for _, r in rows):.0f} ms")
        print(ping_total(rows))
        print(f"Memória: {first['mem']:.0f} → {last['mem']:.0f} MB (legfeljebb {max(r['mem'] for _, r in rows):.0f}), "
              f".NET-halom {first['heap']:.0f} → {last['heap']:.0f} MB; CSS-időzítők {first['css']:.0f} → {last['css']:.0f} "
              f"(legfeljebb {max(r['css'] for _, r in rows):.0f}; ha folyamatosan nő, szivárgás)")
    print(f"Akadás-figyelmeztetés (250 ms-nál hosszabb szünet, játékossal): {len(hitches)} db")
    for stamp, h in hitches[-10:]:
        print(f"  {stamp}  {h['gap']:.0f} ms, {h['players']:.0f} játékos; plugin {h['plugin']:.1f} ms, GC {h['gc']:.1f} ms")

    # A duplát a szerver nem látja: ez csak azt mutatja, hogy a kezdés maga rendben ment-e.
    print("=== Párbajkezdés a képkocka elején (a percenkénti aréna-sorokból) ===")
    if starts:
        print(f"{sum(s[0] for s in starts)} párbaj indult, {sum(s[1] for s in starts)} kezdést kellett javítani, "
              f"{sum(s[2] for s in starts)} párbajnál jött a fegyver a kesztyű miatt később")
        if hands:
            print(f"A győztes keze az új fegyver előtt {sum(h[0] for h in hands)} alkalommal pihent eleget "
                  f"(legrövidebb {min(h[2] for h in hands)} ms), {sum(h[1] for h in hands)} alkalommal nem")
    else:
        print("  (nincs ilyen sor ebben a naplóban)")
    for stamp, what in fixes[-20:]:
        print(f"  {stamp}  {what}")

    idle_report(breaks)
    presence_report(breaks, signals)

    print("=== Párosítás (a percenkénti aréna-sorok, emberek; a halál utáni 1 mp nélkül) ===")
    busy = [(stamp, a) for stamp, a in arena if a["pairs"] > 0]
    if not busy:
        print("  (nincs párosítás ebben a naplóban)")
        return
    pairs = sum(a["pairs"] for _, a in busy)
    worst = max(busy, key=lambda item: item[1]["max"])
    slow = [(stamp, a) for stamp, a in busy if a["over"] > 0]
    if slow:
        print(f"Percek 5 mp fölötti várakozással: {len(slow)} (az utolsó {min(len(slow), 40)}; a percsor végi állapottal):")
        for stamp, a in slow[-40:]:
            print(f"  {stamp}  {a['pairs']:.0f} párosítás, átlag {a['avg']:.1f} mp, leghosszabb {a['max']:.1f} mp, "
                  f"5 mp fölött {a['over']:.0f}; {a['now']}")
    counted = [a for _, a in busy if "target" in a]
    target = (f"2 mp fölött {sum(a['target'] for a in counted):.0f} ({sum(a['pairs'] for a in counted):.0f} párosításból); "
              if counted else "")
    print(f"{len(busy)} perc párosítással, {pairs:.0f} párosítás; átlagos várakozás "
          f"{sum(a['avg'] * a['pairs'] for _, a in busy) / pairs:.1f} mp; leghosszabb {worst[1]['max']:.1f} mp ({worst[0]}); "
          f"{target}5 mp fölött {sum(a['over'] for _, a in busy):.0f}; a legtöbb párbaj egy perc alatt "
          f"{max(a['duels'] for _, a in arena):.0f}")
    # A párok váltakozása (2026-12-15 óta a percsorban): hány visszavágó, és hány legalább a harmadik egymás után.
    rated = [a for _, a in arena if "human" in a]
    human = sum(a["human"] for a in rated)
    if human:
        rematch = sum(a["rematch"] for a in rated)
        third = sum(a["third"] for a in rated)
        print(f"Párok váltakozása: {human:.0f} emberi párbajból {rematch:.0f} visszavágó ({rematch / human:.0%}), ebből "
              f"{third:.0f} legalább a harmadik egymás után ugyanazzal ({third / human:.0%})")


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "perf":
        perf_report(sys.stdin.read(), int(os.environ.get("PERF_ROWS", "150")))
        return 0
    if len(sys.argv) > 1 and sys.argv[1] == "csslog":
        new = css_report(sys.stdin.read(), float(os.environ.get("NEW_HOURS", "3")))
        if new:
            print(f"::warning::A CounterStrikeSharp-naplóban {new} új hiba van (lásd fent).")
        return 0
    secrets = [s for s in os.environ.get("REDACT", "").split("\n") if len(s) >= 4]
    if len(sys.argv) > 1 and sys.argv[1] == "errors":
        errors_report(clean(sys.stdin.read().split("\n"), secrets))
        return 0
    if len(sys.argv) > 1 and sys.argv[1] == "tail":
        # A rögzített konzol utolsó sorai (pl. egy összeomlás előtt), titkok és IP-címek nélkül.
        lines = clean(sys.stdin.read().split("\n"), secrets)
        for line in lines[-int(os.environ.get("TAIL_LINES", "150")):]:
            print(IPV4.sub("•.•.•.•", line))
        return 0
    panel = os.environ.get("PANEL_URL", "").rstrip("/")
    key = os.environ.get("PANEL_API_KEY", "")
    server = os.environ.get("SERVER_ID", "")
    if not (panel and key and server):
        fail("hiányzik: PANEL_URL, PANEL_API_KEY vagy SERVER_ID")
    if len(sys.argv) > 1 and sys.argv[1] == "capture":
        # A SIGTERM (a hívó leállítja) rendes kilépés: a már kiírt sorok megmaradnak.
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        try:
            capture_console(panel, key, server, float(os.environ.get("CAPTURE_SECONDS", "900")),
                            os.environ.get("CAPTURE_READY", ""))
        except (OSError, ValueError, KeyError, ConnectionError) as error:
            fail(f"a konzol nem rögzíthető: {error}")
        return 0
    wait = float(os.environ.get("CONSOLE_WAIT", "8"))
    try:
        lines = clean(fetch_console(panel, key, server, wait), secrets)
    except (OSError, ValueError, KeyError, ConnectionError) as error:
        fail(f"a konzol nem olvasható: {error}")
    if len(sys.argv) > 1 and sys.argv[1] == "report":
        unknown = report(lines)
        if unknown:
            print(f"::warning::A konzolban {unknown} figyelendő hibasor van (lásd fent).")
    else:
        for line in lines:
            print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
