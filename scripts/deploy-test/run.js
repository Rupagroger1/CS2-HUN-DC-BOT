// A telepítő (.github/scripts/deploy-cybrancee.sh) próbája kamu Cybrancee-panellel; a valódi szerverhez nem nyúl.
//
//   node scripts/deploy-test/run.js
//
// Amit ellenőriz:
//   - telepítés: feltöltés, egyeztetés, jegyzék, újraindítás, az indulás megvárása;
//   - a szerver csomagjai: friss, régi, hiányzó és nem olvasható node_modules; a naplóba verziószám nem kerül;
//   - ha a bot nem indul el, a futás piros, és a csomagokra vonatkozó jelzés ilyenkor is megjelenik;
//   - MODE=check: ellenőriz, de nem indít újra és nem tölt fel semmit.
'use strict';

const http = require('node:http');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const lock = JSON.parse(git('show', 'HEAD:package-lock.json')).packages;
const sizes = new Map(git('ls-tree', '-r', '-l', 'HEAD', '--', 'src').trim().split('\n')
  .map((line) => { const [meta, file] = line.split('\t'); return [file, Number(meta.trim().split(/\s+/).at(-1))]; }));

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` – ${detail}`}`);
}

// packages: (név) → verzió | null (nincs ilyen fájl)
function startPanel({ packages, starts = true }) {
  const calls = { writes: [], power: 0, deletes: 0 };
  let session = 'regi';
  const state = () => JSON.stringify({
    diagnostics: {
      currentSession: { sessionId: session, startedAt: '2026-01-01T00:00:00.000Z' },
      history: { issues: !starts && session === 'uj'
        ? [{ level: 'error', category: 'startup_step', message: 'próba-hiba', timestampIso: '2026-01-01T00:00:01.000Z' }] : [] },
    },
    client: { ready: starts, commandCount: 26 },
  });
  const listing = (dir) => {
    const prefix = `${dir.replace(/^\//, '')}/`;
    const found = new Map();
    for (const [file, size] of sizes) {
      if (!file.startsWith(prefix)) continue;
      const [name, ...rest] = file.slice(prefix.length).split('/');
      found.set(name, { name, size: rest.length ? 0 : size, is_file: !rest.length, is_symlink: false });
    }
    return JSON.stringify({ data: [...found.values()].map((attributes) => ({ attributes })) });
  };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const url = new URL(req.url, 'http://panel');
      const action = url.pathname.split('/proba/')[1];
      const file = url.searchParams.get('file');
      const send = (code, body = '') => { res.writeHead(code); res.end(body); };
      if (action === 'files/list') return send(200, listing(url.searchParams.get('directory')));
      if (action === 'files/write') { calls.writes.push(file); return send(204); }
      if (action === 'files/delete') { calls.deletes += 1; return send(204); }
      if (action === 'power') { calls.power += 1; session = 'uj'; return send(204); }
      if (action === 'files/contents' && file === '/data/runtime-state.json') return send(200, state());
      const name = file?.match(/^\/node_modules\/(.+)\/package\.json$/)?.[1];
      const version = name ? packages(name) : null;
      return version ? send(200, JSON.stringify({ name, version })) : send(404);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ calls, server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function deploy(options, env = {}) {
  const panel = await startPanel(options);
  const child = spawn('bash', ['.github/scripts/deploy-cybrancee.sh'], {
    cwd: ROOT,
    env: {
      ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', GITHUB_STEP_SUMMARY: '/dev/null',
      PANEL_URL: panel.url, SERVER_ID: 'proba', PANEL_API_KEY: 'proba', AFTER: 'HEAD', FULL: 'true', USAGE_WAIT_SECONDS: '0', ...env,
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const code = await new Promise((resolve) => { child.on('close', resolve); });
  panel.server.close();
  return { code, output, calls: panel.calls };
}

const locked = (name) => lock[`node_modules/${name}`]?.version ?? null;
const OUTDATED = /nem a package-lock\.json szerinti/;

(async () => {
  const [fresh, old, missing, unreadable, broken, scheduled] = await Promise.all([
    deploy({ packages: locked }),
    deploy({ packages: (name) => (name === 'mysql2' ? '0.0.1-regi' : locked(name)) }),
    deploy({ packages: (name) => (name === 'ws' ? null : locked(name)) }),
    deploy({ packages: () => null }, { MODE: 'check' }),
    deploy({ packages: (name) => (name === 'ws' ? null : locked(name)), starts: false }),
    deploy({ packages: (name) => (name === 'mysql2' ? '0.0.1-regi' : locked(name)) }, { MODE: 'check' }),
  ]);

  check('friss csomagok: a telepítés sikeres', fresh.code === 0, fresh.output.slice(-400));
  check('minden src/ fájl, a package.json és a jegyzék felkerül', fresh.calls.writes.length === sizes.size + 3, String(fresh.calls.writes.length));
  check('egyszer indul újra', fresh.calls.power === 1);
  check('friss csomagok: nincs figyelmeztetés', /csomagjai frissek \(\d+ ellenőrizve\)/.test(fresh.output) && !OUTDATED.test(fresh.output));
  check('régi csomag: figyelmeztet, de nem piros', old.code === 0 && OUTDATED.test(old.output) && /NPM INSTALL/.test(old.output));
  check('a naplóba nem kerül verziószám vagy csomagnév', !/0\.0\.1-regi|mysql2/.test(old.output));
  check('hiányzó csomag: figyelmeztet', missing.code === 0 && OUTDATED.test(missing.output));
  check('nem olvasható node_modules: jelzi, nem piros', unreadable.code === 0 && /nem ellenőrizhetők/.test(unreadable.output));
  check('nem induló bot: piros, és a csomagokra is figyelmeztet', broken.code === 1 && /nem indult el rendesen/.test(broken.output) && OUTDATED.test(broken.output));
  check('ütemezett ellenőrzés: figyelmeztet, de nem ír és nem indít újra', scheduled.code === 0 && OUTDATED.test(scheduled.output)
    && !scheduled.calls.writes.length && !scheduled.calls.power && !scheduled.calls.deletes);

  console.log(failed ? `\n${failed} hibás ellenőrzés.` : '\nMinden rendben.');
  process.exit(failed ? 1 : 0);
})();
