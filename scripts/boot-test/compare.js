// A bot két változatának összevetése az indítási próbával (boot.js): ugyanarra az eseménysorra ugyanazt kell tenniük.
// Átalakítás (refaktor) után ezzel igazolható, hogy a viselkedés nem változott.
//
//   node scripts/boot-test/compare.js [alap-ref]     (alapból: origin/audit)
//
// Az alap-ref változatot egy ideiglenes git-munkapéldányba teszi (a node_modules-t a tárolóéból kölcsönzi), a próbát
// mindkét változaton lefuttatja (a mostanin kétszer is, hogy a próba saját determinizmusát is igazolja), és kiírja az
// első eltéréseket. Kilépési kód: 0 = azonos, 1 = eltérés vagy hiba.
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const BASE_REF = process.argv[2] || 'origin/audit';
const BOOT = path.join(__dirname, 'boot.js');

function git(...args) {
  return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function runBoot(root, label) {
  const out = path.join(os.tmpdir(), `boot-naplo-${label}-${process.pid}.json`);
  const result = spawnSync(process.execPath, [BOOT, root, out], { encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(`${label}: ${(result.stdout || '').trim()}${result.stderr ? `\n${result.stderr.trim()}` : ''}\n`);
  if (result.status !== 0 || !fs.existsSync(out)) throw new Error(`A(z) ${label} próbája nem futott le (kód: ${result.status ?? result.signal}).`);
  const data = JSON.parse(fs.readFileSync(out, 'utf8'));
  fs.rmSync(out, { force: true });
  return data;
}

function compare(a, b, labelA, labelB) {
  const problems = [];
  for (const key of ['listeners', 'processListeners', 'timersPending', 'timers', 'unhandled', 'clockErrors']) {
    const ja = JSON.stringify(a[key]);
    const jb = JSON.stringify(b[key]);
    if (ja !== jb) problems.push(`${key} eltér:\n  ${labelA}: ${ja.slice(0, 600)}\n  ${labelB}: ${jb.slice(0, 600)}`);
  }
  const ea = a.events.map((e) => JSON.stringify(e));
  const eb = b.events.map((e) => JSON.stringify(e));
  const limit = Math.max(ea.length, eb.length);
  let firstDiff = -1;
  for (let i = 0; i < limit; i += 1) {
    if (ea[i] !== eb[i]) { firstDiff = i; break; }
  }
  if (firstDiff >= 0) {
    let stepLabel = '(eleje)';
    for (let i = 0; i < firstDiff; i += 1) if (a.events[i][0] === 'lépés') stepLabel = a.events[i][1];
    const show = (list, from) => list.slice(Math.max(0, from - 3), from + 6).map((line, i) => `    ${from - 3 + i + (from < 3 ? 3 - from : 0)}: ${String(line).slice(0, 300)}`).join('\n');
    problems.push(`Az eseménynapló a(z) ${firstDiff}. bejegyzésnél tér el (lépés: ${stepLabel}); hossz: ${ea.length} / ${eb.length}\n  ${labelA}:\n${show(ea, firstDiff)}\n  ${labelB}:\n${show(eb, firstDiff)}`);
  }
  const tables = new Set([...Object.keys(a.db), ...Object.keys(b.db)]);
  for (const table of tables) {
    const ta = JSON.stringify(a.db[table] ?? null);
    const tb = JSON.stringify(b.db[table] ?? null);
    if (ta !== tb) problems.push(`Az adatbázis "${table}" táblája eltér (${(a.db[table] ?? []).length} / ${(b.db[table] ?? []).length} sor).`);
  }
  return problems;
}

function main() {
  const baseSha = git('rev-parse', '--verify', `${BASE_REF}^{commit}`);
  const worktree = path.join(os.tmpdir(), `boot-alap-${baseSha.slice(0, 12)}`);
  if (!fs.existsSync(path.join(worktree, 'src', 'index.js'))) {
    git('worktree', 'add', '--detach', worktree, baseSha);
  }
  const link = path.join(worktree, 'node_modules');
  // Windowson a sima mappa-link rendszergazdai jogot kér, a csatolás (junction) nem.
  if (!fs.existsSync(link)) fs.symlinkSync(path.join(REPO, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');

  let problems = [];
  try {
    process.stdout.write(`Alap: ${BASE_REF} (${baseSha.slice(0, 7)}), most: munkakönyvtár\n`);
    const base = runBoot(worktree, 'alap');
    const head = runBoot(REPO, 'most');
    const again = runBoot(REPO, 'most-ujra');
    const self = compare(head, again, 'most', 'most-ujra');
    if (self.length) {
      problems.push('A próba nem determinisztikus (a mostani változat két futása eltér) – az összevetés nem megbízható:', ...self);
    } else {
      problems = compare(base, head, 'alap', 'most');
    }
  } finally {
    // Előbb csak a linket bontjuk le, hogy a munkapéldány törlése véletlenül se nyúljon át a valódi node_modules-ba.
    try { fs.unlinkSync(link); } catch { /* nincs link, vagy már lebontva */ }
    try { git('worktree', 'remove', '--force', worktree); } catch { /* a munkapéldány eltávolítása nem kritikus */ }
  }

  if (problems.length) {
    process.stdout.write(`\nELTÉRÉS (${problems.length}):\n\n${problems.join('\n\n')}\n`);
    process.exit(1);
  }
  process.stdout.write('\nA két változat viselkedése azonos az indítási próbán.\n');
}

try {
  main();
} catch (error) {
  process.stdout.write(`HIBA: ${error.stack || error}\n`);
  process.exit(1);
}
