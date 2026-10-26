// A játékszerver-telepítő (.github/scripts/game-server-cybrancee.sh, „Game server (Cybrancee)” munkafolyamat) próbája egy
// kamu Cybrancee-panellel a gépen: a valódi bash-szkript fut, valódi HTTP-kérésekkel (curl), de a panel, a Metamod- és a
// CounterStrikeSharp-letöltés is kamu. A Cybrancee-hez és az internethez nem nyúl. Kell hozzá: bash, curl, jq.
//
//   node scripts/game-server-test/run.js
'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, '.github', 'scripts', 'game-server-cybrancee.sh');
const SERVER_ID = '711efe60';
const KEY = 'kamu-panel-kulcs-123';
const GAMEINFO = [
  '"GameInfo"',
  '{',
  '\tFileSystem',
  '\t{',
  '\t\tSearchPaths',
  '\t\t{',
  '\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override',
  '',
  '\t\t\tGame\tcsgo',
  // Az igazi gameinfo.gi hosszú: nagy fájlnál a „grep -q | curl” csővezeték félbevágja az olvasást (curl: 23).
  ...Array.from({ length: 4000 }, (_, i) => `\t\t\t// kitöltő sor ${i} – a valódi fájlban itt további beállítások vannak`),
  '\t\t}',
  '\t}',
  '}',
  '',
].join('\n');

const DB_PASSWORD = 'titkos-adatbazis-jelszo-42';

// A K4-Arenas kiadás zip-je a valódi szerkezettel (K4-Arenas/{plugins,shared}, macOS-szeméttel együtt).
function buildK4Zip() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'k4-'));
  for (const file of ['K4-Arenas/plugins/K4-Arenas/K4-Arenas.dll', 'K4-Arenas/plugins/K4-Arenas/lang/en.json',
    'K4-Arenas/shared/K4-ArenaSharedApi/K4-ArenaSharedApi.dll', 'K4-Arenas/shared/KitsuneMenu/KitsuneMenu.dll',
    '__MACOSX/K4-Arenas/plugins/K4-Arenas/._K4-Arenas.dll']) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), 'x');
  }
  execFileSync('zip', ['-qr', 'K4-Arenas.zip', 'K4-Arenas', '__MACOSX'], { cwd: dir });
  return fs.readFileSync(path.join(dir, 'K4-Arenas.zip'));
}
const K4_ZIP = buildK4Zip();
const K4_CONFIG = '/game/csgo/addons/counterstrikesharp/configs/plugins/K4-Arenas/K4-Arenas.json';

let failures = 0;
function check(name, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  -> ${detail}`}`);
  if (!condition) failures += 1;
}

// --- Kamu panel ---

function createPanel({ uploadFails = false, flakyResources = false } = {}) {
  const files = new Map([['/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() - 3600_000 }]]);
  const dirs = new Set(['/', '/game', '/game/csgo']);
  const panel = {
    files, dirs, state: 'running', calls: [], uploads: [], pulls: [], power: [], authFailures: 0,
    port: 0, databases: [], dbCreates: 0, variables: {}, flakyAfterPower: false,
  };
  const addDir = (dir) => {
    let current = '';
    for (const part of dir.split('/').filter(Boolean)) {
      current += `/${part}`;
      dirs.add(current);
    }
  };
  const addFile = (file, content = '', modified = Date.now()) => {
    addDir(path.posix.dirname(file));
    files.set(file, { content, modified });
  };
  const listing = (dir) => {
    const norm = dir.replace(/\/+$/, '') || '/';
    if (!dirs.has(norm)) return null;
    const children = new Map();
    for (const d of dirs) {
      if (d !== norm && path.posix.dirname(d) === norm) children.set(path.posix.basename(d), { is_file: false, modified: Date.now() });
    }
    for (const [file, info] of files) {
      if (path.posix.dirname(file) === norm) children.set(path.posix.basename(file), { is_file: true, modified: info.modified, size: info.content.length });
    }
    return [...children].map(([name, info]) => ({
      object: 'file_object',
      attributes: {
        name, is_file: info.is_file, is_symlink: false, size: info.size ?? 0,
        // A Pterodactyl ISO-időt ad időzónával; a node lehet nem UTC.
        modified_at: new Date(info.modified).toISOString().replace('Z', '+00:00'),
      },
    }));
  };
  // Újraindításkor: ha a CounterStrikeSharp fent van és a gameinfo.gi-ben ott a Metamod sora, friss napló készül.
  const LOG = '/game/csgo/addons/counterstrikesharp/logs/log-all20261027.txt';
  const appendLog = (text) => addFile(LOG, `${files.get(LOG)?.content ?? ''}${text}`, Date.now());
  const boot = () => {
    const gameinfo = files.get('/game/csgo/gameinfo.gi')?.content ?? '';
    if (!dirs.has('/game/csgo/addons/counterstrikesharp') || !gameinfo.includes('csgo/addons/metamod')) return;
    appendLog('CounterStrikeSharp betöltve\n');
    if (!dirs.has('/game/csgo/addons/counterstrikesharp/plugins/K4-Arenas')) return;
    // A K4-Arenas első indításkor elkészíti a beállítófájlját (még a gyári adatbázissal).
    if (!files.has(K4_CONFIG)) {
      addFile(K4_CONFIG, JSON.stringify({
        'use-predefined-config': true,
        'database-settings': { host: 'localhost', username: 'root', database: 'database', password: 'password', port: 3306, sslmode: 'preferred', 'table-prefix': '', 'table-purge-days': 30 },
        'round-settings': [
          { TranslationName: 'k4.rounds.rifle', TeamSize: 1 },
          { TranslationName: 'k4.rounds.awp', TeamSize: 1 },
          { TranslationName: 'k4.rounds.2vs2', TeamSize: 2, EnabledByDefault: false },
          { TranslationName: 'k4.rounds.3vs3', TeamSize: 3, EnabledByDefault: false },
        ],
        ConfigVersion: 10,
      }, null, 2));
    }
    const db = JSON.parse(files.get(K4_CONFIG).content)['database-settings'];
    appendLog(db.host === 'db.kamu.hu' && db.password === DB_PASSWORD
      ? '[INFO] (plugin:K4-Arenas) Database connected, tables ready\n'
      : '[EROR] (plugin:K4-Arenas) Unable to connect to any of the specified MySQL hosts\n');
  };

  const dbView = (db, withPassword) => ({
    object: 'server_database',
    attributes: {
      id: 'db1', host: { address: 'db.kamu.hu', port: 3306 }, name: db.name, username: db.username,
      connections_from: db.remote, max_connections: 0,
      ...(withPassword ? { relationships: { password: { object: 'database_password', attributes: { password: db.password } } } } : {}),
    },
  });
  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

  panel.server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await readBody(req);
    panel.calls.push(`${req.method} ${url.pathname}`);

    // Kamu letöltések (Metamod-tükör és GitHub API).
    if (url.pathname === '/mms/mmsource-latest-linux') { res.end('mmsource-2.0.0-git1483-linux.tar.gz\n'); return; }
    if (url.pathname === '/mms/mmsource-2.0.0-git1483-linux.tar.gz') { res.end(Buffer.alloc(2048, 1)); return; }
    if (url.pathname === '/gh/repos/roflmuffin/CounterStrikeSharp/releases/latest') {
      const base = `http://127.0.0.1:${panel.port}/dl`;
      json(res, 200, { tag_name: 'v1.0.378', assets: [
        { name: 'counterstrikesharp-linux-1.0.378.zip', browser_download_url: `${base}/css-linux.zip` },
        { name: 'counterstrikesharp-with-runtime-windows-1.0.378.zip', browser_download_url: `${base}/css-win.zip` },
        { name: 'counterstrikesharp-with-runtime-linux-1.0.378.zip', browser_download_url: `${base}/counterstrikesharp-with-runtime-linux-1.0.378.zip` },
      ] });
      return;
    }
    if (url.pathname === '/gh/repos/KitsuneLab-Development/K4-Arenas/releases/latest') {
      json(res, 200, { tag_name: 'v2.0.8', assets: [
        { name: 'K4-Arenas-Bots.zip', browser_download_url: `http://127.0.0.1:${panel.port}/dl/bots.zip` },
        { name: 'K4-Arenas.zip', browser_download_url: `http://127.0.0.1:${panel.port}/dl/K4-Arenas.zip` },
      ] });
      return;
    }
    if (url.pathname === '/dl/K4-Arenas.zip') { res.end(K4_ZIP); return; }
    if (url.pathname.startsWith('/dl/')) { res.end(Buffer.alloc(4096, 2)); return; }

    // Aláírt feltöltési cím (a node-ra, kulcs nélkül, tokennel).
    if (url.pathname === '/upload/file') {
      if (url.searchParams.get('token') !== 'alairt' || uploadFails) { json(res, 413, { error: 'too large' }); return; }
      const name = /filename="([^"]+)"/.exec(body.toString('latin1'))?.[1];
      const dir = url.searchParams.get('directory');
      panel.uploads.push({ name, dir, bytes: body.length, raw: body.toString('latin1') });
      addFile(`${dir}/${name}`, 'archive');
      res.end('');
      return;
    }

    const prefix = `/api/client/servers/${SERVER_ID}`;
    if (req.headers.authorization !== `Bearer ${KEY}` || !url.pathname.startsWith(prefix)) {
      panel.authFailures += 1;
      json(res, 403, { errors: [{ code: 'AccessDeniedHttpException' }] });
      return;
    }
    const route = url.pathname.slice(prefix.length) || '/';
    const payload = () => JSON.parse(body.toString('utf8') || '{}');
    switch (`${req.method} ${route}`) {
      case 'GET /': json(res, 200, { attributes: { name: 'CSGO 2', identifier: SERVER_ID } }); return;
      case 'GET /resources':
        // Az igazi panel újraindítás közben egyszer nem JSON-t adott (jq: parse error), ezt utánozzuk.
        if (flakyResources && panel.flakyAfterPower) {
          panel.flakyAfterPower = false;
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('no healthy upstream');
          return;
        }
        json(res, 200, { attributes: { current_state: panel.state } }); return;
      case 'POST /power': {
        const { signal } = payload();
        panel.power.push(signal);
        panel.flakyAfterPower = true;
        if (signal === 'stop') panel.state = 'offline';
        if (signal === 'restart' || signal === 'start') {
          panel.state = 'starting';
          setTimeout(() => { boot(); panel.state = 'running'; }, 300);
        }
        res.writeHead(204); res.end(); return;
      }
      case 'GET /files/list': {
        const data = listing(url.searchParams.get('directory'));
        if (!data) { json(res, 404, { errors: [] }); return; }
        json(res, 200, { object: 'list', data }); return;
      }
      case 'GET /files/contents': {
        const file = files.get(url.searchParams.get('file'));
        if (!file) { json(res, 404, { errors: [] }); return; }
        res.end(file.content); return;
      }
      case 'POST /files/write': addFile(url.searchParams.get('file'), body.toString('utf8')); res.writeHead(204); res.end(); return;
      case 'GET /files/upload': json(res, 200, { object: 'signed_url', attributes: { url: `http://127.0.0.1:${panel.port}/upload/file?token=alairt` } }); return;
      case 'POST /files/pull': {
        const { url: from, directory, filename } = payload();
        panel.pulls.push({ from, directory, filename });
        addFile(`${directory}/${filename}`, 'archive');
        res.writeHead(204); res.end(); return;
      }
      case 'POST /files/decompress': {
        const { root, file } = payload();
        if (!files.has(`${root}/${file}`)) { json(res, 404, { errors: [] }); return; }
        if (/^mmsource/.test(file)) { addFile(`${root}/addons/metamod/bin/linuxsteamrt64/libserver.so`, 'mm'); addFile(`${root}/addons/metamod.vdf`, 'vdf'); }
        if (/^counterstrikesharp/.test(file)) { addDir(`${root}/addons/counterstrikesharp/plugins`); addFile(`${root}/addons/metamod/counterstrikesharp.vdf`, 'vdf'); }
        if (/^k4-arenas/.test(file)) { addDir(`${root}/addons/counterstrikesharp/plugins/K4-Arenas`); addDir(`${root}/addons/counterstrikesharp/shared/K4-ArenaSharedApi`); }
        res.writeHead(204); res.end(); return;
      }
      case 'GET /databases': {
        const withPassword = url.searchParams.get('include') === 'password';
        json(res, 200, { object: 'list', data: panel.databases.map((db) => dbView(db, withPassword)) }); return;
      }
      case 'POST /databases': {
        const { database, remote } = payload();
        panel.dbCreates += 1;
        const db = { name: `s7_${database}`, username: 'u7_kamu', remote, password: DB_PASSWORD };
        panel.databases.push(db);
        json(res, 200, dbView(db, url.searchParams.get('include') === 'password')); return;
      }
      case 'PUT /startup/variable': {
        const { key, value } = payload();
        panel.variables[key] = value;
        json(res, 200, { object: 'egg_variable', attributes: { env_variable: key, server_value: value } }); return;
      }
      case 'POST /files/delete': {
        const { root, files: names } = payload();
        for (const name of names) files.delete(`${root}/${name}`);
        res.writeHead(204); res.end(); return;
      }
      default: json(res, 404, { errors: [{ detail: `ismeretlen: ${req.method} ${route}` }] });
    }
  });
  return new Promise((resolve) => {
    panel.server.listen(0, '127.0.0.1', () => {
      panel.port = panel.server.address().port;
      resolve(panel);
    });
  });
}

function runScript(panel, { action, dryRun = false, key = KEY, value = '' }) {
  return new Promise((resolve) => {
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PANEL_URL: `http://127.0.0.1:${panel.port}`,
      SERVER_ID,
      PANEL_API_KEY: key,
      GITHUB_TOKEN: 'kamu-github',
      ACTION: action,
      VALUE: value,
      DRY_RUN: dryRun ? 'true' : 'false',
      MMS_DROP: `http://127.0.0.1:${panel.port}/mms`,
      GITHUB_API: `http://127.0.0.1:${panel.port}/gh`,
      POLL_SECONDS: '1',
      VERIFY_TIMEOUT_SECONDS: '6',
    };
    const child = spawn('bash', [SCRIPT], { env });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

(async () => {
  {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'status' });
    check('status: lefut', code === 0, out);
    check('status: semmi sincs fent', /Metamod: nincs · CounterStrikeSharp: nincs · gameinfo.gi sor: nincs beírva/.test(out), out);
    check('status: nem indít újra, nem ír', panel.power.length === 0 && !panel.calls.some((c) => c.startsWith('POST')), JSON.stringify(panel.calls));
    panel.server.close();
  }

  {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'install-plugins', dryRun: true });
    check('próbafutás: lefut', code === 0, out);
    check('próbafutás: nem tölt fel, nem indít újra', panel.uploads.length === 0 && panel.power.length === 0, JSON.stringify(panel));
    check('próbafutás: a gameinfo.gi változatlan', panel.files.get('/game/csgo/gameinfo.gi').content === GAMEINFO);
    panel.server.close();
  }

  {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'install-plugins' });
    check('telepítés: lefut', code === 0, out);
    check('telepítés: előbb leállít, utána elindít', JSON.stringify(panel.power) === JSON.stringify(['stop', 'start']), JSON.stringify(panel.power));
    check('telepítés: a Linuxos Metamod és a with-runtime Linuxos CounterStrikeSharp került fel a game/csgo-ba',
      panel.uploads.map((u) => `${u.dir}/${u.name}`).join(',') === '/game/csgo/mmsource-2.0.0-git1483-linux.tar.gz,/game/csgo/counterstrikesharp-with-runtime-linux-1.0.378.zip',
      JSON.stringify(panel.uploads));
    check('telepítés: kicsomagolva, az archívumok törölve', panel.dirs.has('/game/csgo/addons/counterstrikesharp') && !panel.files.has('/game/csgo/counterstrikesharp-with-runtime-linux-1.0.378.zip'));
    const gameinfo = panel.files.get('/game/csgo/gameinfo.gi').content;
    check('telepítés: a Metamod sora a Game_LowViolence alatt, ugyanazzal a behúzással',
      gameinfo.includes('\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override\n\t\t\tGame\tcsgo/addons/metamod\n'), gameinfo);
    check('telepítés: az ellenőrzés a friss naplót látja', /A CounterStrikeSharp betöltődött/.test(out) && /Metamod: fent van · CounterStrikeSharp: fent van · gameinfo.gi sor: beírva/.test(out), out);
    check('telepítés: a kulcs nem került a kimenetbe', !out.includes(KEY));

    // Másodszor: a sort nem írja be újra.
    const again = await runScript(panel, { action: 'install-plugins' });
    const lines = panel.files.get('/game/csgo/gameinfo.gi').content.split('\n').filter((line) => line.includes('csgo/addons/metamod'));
    check('ismételt telepítés: lefut, a sor csak egyszer van benne', again.code === 0 && lines.length === 1, again.out);
    panel.server.close();
  }

  {
    const panel = await createPanel({ uploadFails: true });
    const { code, out } = await runScript(panel, { action: 'install-plugins' });
    check('ha a feltöltés nem megy: a szerver maga tölti le (pull)', code === 0 && panel.pulls.length === 2 && /maga tölti le/.test(out), out);
    panel.server.close();
  }

  {
    const panel = await createPanel();
    panel.files.set('/game/csgo/gameinfo.gi', { content: GAMEINFO.replace('Game_LowViolence', 'Game_Valami'), modified: Date.now() });
    const { code, out } = await runScript(panel, { action: 'patch-gameinfo' });
    check('ismeretlen gameinfo.gi: hibával áll le, nem ír bele', code !== 0 && /nem található a Game_LowViolence/.test(out) && panel.power.length === 0, out);
    panel.server.close();
  }

  {
    const panel = await createPanel();
    const { code, out } = await runScript(panel, { action: 'status', key: 'rossz-kulcs' });
    check('rossz kulcs: érthető hibával áll le', code !== 0 && /nem fér hozzá a játékszerverhez/.test(out) && !out.includes('rossz-kulcs'), out);
    panel.server.close();
  }

  {
    const panel = await createPanel();
    panel.files.set('/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() });
    // A CounterStrikeSharp hiányzik: az ellenőrzésnek pirosnak kell lennie (nem jön friss napló).
    const { code, out } = await runScript(panel, { action: 'patch-gameinfo' });
    check('ha nem töltődik be: a futás piros, érthető üzenettel', code !== 0 && /nem jelent meg friss CounterStrikeSharp-napló/.test(out), out.slice(-600));
    panel.server.close();
  }

  {
    const panel = await createPanel();
    const early = await runScript(panel, { action: 'install-arena' });
    check('aréna: CounterStrikeSharp nélkül érthető hibával áll le', early.code !== 0 && /Előbb a CounterStrikeSharp kell/.test(early.out), early.out);

    await runScript(panel, { action: 'install-plugins' });
    panel.power.length = 0;
    const { code, out } = await runScript(panel, { action: 'install-arena' });
    check('aréna: lefut', code === 0, out.slice(-1500));
    check('aréna: egy adatbázis jött létre a panelen', panel.dbCreates === 1 && panel.databases[0].remote === '%');
    const k4Upload = panel.uploads.find((u) => /^k4-arenas/.test(u.name));
    check('aréna: a zip a CounterStrikeSharp mappaszerkezetében, macOS-szemét nélkül',
      Boolean(k4Upload) && k4Upload.raw.includes('addons/counterstrikesharp/plugins/K4-Arenas/K4-Arenas.dll')
      && k4Upload.raw.includes('addons/counterstrikesharp/shared/K4-ArenaSharedApi/') && !k4Upload.raw.includes('__MACOSX') && !k4Upload.raw.includes('/._'),
      k4Upload?.name);
    const config = JSON.parse(panel.files.get(K4_CONFIG)?.content ?? '{}');
    const db = config['database-settings'] ?? {};
    check('aréna: az adatbázis a beállításban', db.host === 'db.kamu.hu' && db.port === 3306 && db.database === 's7_arena' && db.username === 'u7_kamu' && db.password === DB_PASSWORD, JSON.stringify(db));
    check('aréna: a többi beállítás megmaradt', db.sslmode === 'preferred' && config['use-predefined-config'] === true && config.ConfigVersion === 10);
    check('aréna: a 2v2/3v3 körök kivéve, az egyéniek maradtak', JSON.stringify((config['round-settings'] ?? []).map((r) => r.TranslationName)) === JSON.stringify(['k4.rounds.rifle', 'k4.rounds.awp']), JSON.stringify(config['round-settings']));
    check('aréna: első indítás (beállítófájl), majd újraindítás', JSON.stringify(panel.power) === JSON.stringify(['restart', 'restart']), JSON.stringify(panel.power));
    check('aréna: betöltődött, az első indítás régi hibáját nem jelzi', /A K4-Arenas betöltődött/.test(out) && !/A K4-Arenas hibát jelzett/.test(out), out.slice(-800));
    check('aréna: az adatbázis-jelszó nincs a kimenetben (csak maszkolva)', !out.replace(`::add-mask::${DB_PASSWORD}`, '').includes(DB_PASSWORD));

    panel.power.length = 0;
    const again = await runScript(panel, { action: 'install-arena' });
    check('aréna ismét: a meglévő adatbázist használja, nincs első indítás', again.code === 0 && panel.dbCreates === 1 && JSON.stringify(panel.power) === JSON.stringify(['restart']), again.out.slice(-800));

    // Ha az adatbázis rossz (pl. a jelszót átírták a panelen), a futás piros.
    panel.databases[0].password = 'mas-jelszo';
    const broken = await runScript(panel, { action: 'install-arena' });
    check('aréna: adatbázis-hibánál piros, a hibasorral', broken.code !== 0 && /A K4-Arenas hibát jelzett/.test(broken.out) && /Unable to connect/.test(broken.out), broken.out.slice(-800));
    panel.server.close();
  }

  {
    const panel = await createPanel({ flakyResources: true });
    await runScript(panel, { action: 'install-plugins' });
    const { code, out } = await runScript(panel, { action: 'install-arena' });
    check('ha a panel újraindítás közben nem JSON-t ad: kivárja, nem áll le', code === 0 && /A K4-Arenas betöltődött/.test(out) && !/parse error/.test(out), out.slice(-800));
    panel.server.close();
  }

  {
    const panel = await createPanel();
    const bad = await runScript(panel, { action: 'set-collection', value: '123; rm -rf /' });
    check('gyűjtemény: hibás azonosító elutasítva', bad.code !== 0 && /csak számjegy/.test(bad.out) && !Object.keys(panel.variables).length, bad.out);
    const ok = await runScript(panel, { action: 'set-collection', value: '3456789012' });
    check('gyűjtemény: beállítva és újraindítva', ok.code === 0 && panel.variables.HOST_WORKSHOP_COLLECTION === '3456789012' && panel.power.includes('restart'), ok.out);
    panel.server.close();
  }

  console.log(failures ? `\n${failures} hiba` : '\nMinden próba rendben.');
  process.exit(failures ? 1 : 0);
})();
