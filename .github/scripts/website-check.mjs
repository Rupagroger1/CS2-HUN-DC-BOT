// A weboldal feltöltés előtti védőellenőrzése (nem hálózati, függőség nélküli): a hibás oldal ne kerülhessen élesre.
//   * minden JSON-LD blokk érvényes JSON
//   * nincs beágyazott stílus / script (a szigorú CSP miatt tiltott): style="...", <style>, <script> src nélkül (a JSON-LD kivétel)
//   * minden helyi hivatkozás (href / src) létező fájlra, oldalra vagy függvényre mutat
//   * a CSS/JS (és az /img mappa képeire mutató) hivatkozások ?v= ujjlenyomata naprakész (ugyanaz, mint a website/scripts/stamp-assets.mjs --check)
//   * az oldalak közös része (felső sáv, lábléc, ikonok) naprakész (ugyanaz, mint a website/scripts/build-layout.mjs --check)
//   * a játékosprofil függvényének tartalék CSP-je (website/lib/arenaApi.js: FALLBACK_CSP) ugyanaz, mint a _headers-é
// Használat: node .github/scripts/website-check.mjs [website-mappa]   (alapból: website)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2] || 'website';
const publicDir = join(root, 'public');
const problems = [];

function listHtml(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listHtml(full));
    else if (name.endsWith('.html')) out.push(full);
  }
  return out;
}

function functionExists(pathname) {
  const clean = pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  return [`${clean}.js`, `${clean}/index.js`].some((candidate) => existsSync(join(root, 'functions', candidate)))
    || (clean.startsWith('api/') && existsSync(join(root, 'functions', 'api', `${clean.slice(4)}.js`)));
}

function redirectTargets() {
  const file = join(publicDir, '_redirects');
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => line.split(/\s+/)[0]));
}
const redirects = redirectTargets();

function localTargetExists(pathname) {
  if (pathname === '/' || pathname === '') return true;
  if (redirects.has(pathname)) return true;
  const clean = pathname.replace(/^\/+/, '');
  if (existsSync(join(publicDir, clean)) && statSync(join(publicDir, clean)).isFile()) return true;
  if (existsSync(join(publicDir, `${clean}.html`))) return true;
  if (existsSync(join(publicDir, clean, 'index.html'))) return true;
  return functionExists(pathname);
}

for (const file of listHtml(publicDir)) {
  const html = readFileSync(file, 'utf8');
  const label = file.replace(`${root}/`, '');

  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1];
    const isJsonLd = /type\s*=\s*["']application\/ld\+json["']/i.test(attrs);
    const hasSrc = /\bsrc\s*=/.test(attrs);
    if (isJsonLd) {
      try { JSON.parse(match[2]); } catch (error) { problems.push(`${label}: érvénytelen JSON-LD (${error.message})`); }
    } else if (!hasSrc) {
      problems.push(`${label}: beágyazott <script> (a CSP letiltja)`);
    }
  }
  if (/<style\b/i.test(html)) problems.push(`${label}: <style> blokk (a CSP letiltja)`);
  if (/\sstyle\s*=\s*["']/i.test(html)) problems.push(`${label}: style="..." attribútum (a CSP letiltja)`);

  const withoutJsonLd = html.replace(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');
  for (const match of withoutJsonLd.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/gi)) {
    const value = match[1].trim();
    if (!value || value.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) continue;
    const pathname = value.split('#')[0].split('?')[0];
    if (!pathname) continue;
    if (!pathname.startsWith('/')) {
      const dir = file.slice(0, file.lastIndexOf('/'));
      if (!existsSync(join(dir, pathname))) problems.push(`${label}: hiányzó hivatkozott fájl: ${value}`);
      continue;
    }
    if (!localTargetExists(pathname)) problems.push(`${label}: nem létező helyi hivatkozás: ${value}`);
  }
}

// A JS/CSS a _headers szerint egy évig "immutable": elavult ujjlenyomattal a látogató böngészője a régi fájlt tartaná meg.
const stamp = await import(pathToFileURL(resolve(root, 'scripts', 'stamp-assets.mjs')).href);
let staleStamps = [];
try {
  staleStamps = stamp.staleHtmlFiles();
} catch (error) {
  problems.push(`ujjlenyomat-ellenőrzés: ${error.message}`);
}
for (const name of staleStamps) problems.push(`public/${name}: elavult vagy hiányzó ?v= ujjlenyomat egy CSS/JS/kép hivatkozásban`);

// A közös felső sáv, lábléc és ikonkészlet (website/scripts/layout.mjs) minden kézzel szerkesztett oldalon ugyanaz legyen.
const layoutScript = resolve(root, 'scripts', 'build-layout.mjs');
let staleLayout = [];
let layoutHint = '';
if (existsSync(layoutScript)) {
  const layout = await import(pathToFileURL(layoutScript).href);
  layoutHint = layout.LAYOUT_FIX_HINT;
  try {
    staleLayout = layout.staleLayoutFiles();
  } catch (error) {
    problems.push(`közös részek: ${error.message}`);
  }
}
for (const name of staleLayout) problems.push(`public/${name}: a felső sáv / lábléc / ikonkészlet elavult (scripts/layout.mjs)`);

for (const required of ['index.html', 'biztonsag.html', '_headers']) {
  if (!existsSync(join(publicDir, required))) problems.push(`hiányzó kötelező fájl: public/${required}`);
}

// A függvények válaszaira a _headers nem vonatkozik: a /jatekos/<slug> oldal a sablon fejléceit másolja, és ha ott
// nincs, a FALLBACK_CSP-t teszi rá. A kettőnek egyeznie kell.
const arenaLib = join(root, 'lib', 'arenaApi.js');
if (existsSync(arenaLib) && existsSync(join(publicDir, '_headers'))) {
  // Szövegként olvassuk (importálva a Node figyelmeztetne: a website/ mappa nem ES-modulos csomag).
  const FALLBACK_CSP = /export const FALLBACK_CSP = "([^"]+)";/.exec(readFileSync(arenaLib, 'utf8'))?.[1] ?? null;
  const match = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(readFileSync(join(publicDir, '_headers'), 'utf8'));
  if (!match || match[1].trim() !== FALLBACK_CSP) {
    problems.push('lib/arenaApi.js: a FALLBACK_CSP nem egyezik a public/_headers Content-Security-Policy sorával');
  }
}

if (problems.length) {
  console.error(`A weboldal-ellenőrzés ${problems.length} hibát talált:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  if (staleStamps.length) console.error(`Az ujjlenyomatok javítása: ${stamp.FIX_HINT}.`);
  if (staleLayout.length) console.error(`A közös részek javítása: ${layoutHint}.`);
  process.exit(1);
}
console.log('A weboldal-ellenőrzés rendben: JSON-LD érvényes, nincs beágyazott stílus/script, a helyi hivatkozások léteznek, az ujjlenyomatok és a közös részek naprakészek.');
