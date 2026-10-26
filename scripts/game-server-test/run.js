// A játékszerver-telepítő (.github/scripts/game-server-cybrancee.sh, „Game server (Cybrancee)” munkafolyamat) próbája egy
// kamu Cybrancee-panellel a gépen: a valódi bash-szkript fut, valódi HTTP-kérésekkel (curl), de a panel, a Metamod- és a
// CounterStrikeSharp-letöltés is kamu. A Cybrancee-hez és az internethez nem nyúl. Kell hozzá: bash, curl, jq.
//
//   node scripts/game-server-test/run.js
'use strict';

const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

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

let failures = 0;
function check(name, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  -> ${detail}`}`);
  if (!condition) failures += 1;
}

// --- Kamu panel ---

function createPanel({ uploadFails = false } = {}) {
  const files = new Map([['/game/csgo/gameinfo.gi', { content: GAMEINFO, modified: Date.now() - 3600_000 }]]);
  const dirs = new Set(['/', '/game', '/game/csgo']);
  const panel = {
    files, dirs, state: 'running', calls: [], uploads: [], pulls: [], power: [], authFailures: 0,
    port: 0,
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
  const boot = () => {
    const gameinfo = files.get('/game/csgo/gameinfo.gi')?.content ?? '';
    if (dirs.has('/game/csgo/addons/counterstrikesharp') && gameinfo.includes('csgo/addons/metamod')) {
      addFile('/game/csgo/addons/counterstrikesharp/logs/log-all20261027.txt',
        'CounterStrikeSharp betöltve\nLoaded 0 plugins\n', Date.now());
    }
  };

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
    if (url.pathname.startsWith('/dl/')) { res.end(Buffer.alloc(4096, 2)); return; }

    // Aláírt feltöltési cím (a node-ra, kulcs nélkül, tokennel).
    if (url.pathname === '/upload/file') {
      if (url.searchParams.get('token') !== 'alairt' || uploadFails) { json(res, 413, { error: 'too large' }); return; }
      const name = /filename="([^"]+)"/.exec(body.toString('latin1'))?.[1];
      const dir = url.searchParams.get('directory');
      panel.uploads.push({ name, dir, bytes: body.length });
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
      case 'GET /resources': json(res, 200, { attributes: { current_state: panel.state } }); return;
      case 'POST /power': {
        const { signal } = payload();
        panel.power.push(signal);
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
        res.writeHead(204); res.end(); return;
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

function runScript(panel, { action, dryRun = false, key = KEY }) {
  return new Promise((resolve) => {
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PANEL_URL: `http://127.0.0.1:${panel.port}`,
      SERVER_ID,
      PANEL_API_KEY: key,
      GITHUB_TOKEN: 'kamu-github',
      ACTION: action,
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

  console.log(failures ? `\n${failures} hiba` : '\nMinden próba rendben.');
  process.exit(failures ? 1 : 0);
})();
