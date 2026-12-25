// Weboldal: akadálymentesség (axe-core, minden oldal, telefonon és gépen) és sebesség (Lighthouse, a fő oldalak, telefonon).
//
//   node scripts/quality/website.mjs                       (minden)
//   PAGES=/1v1 LIGHTHOUSE=/1v1 node scripts/quality/website.mjs    (LIGHTHOUSE=off: csak az axe)
//
// A repó website/public mappáját szolgálja ki; az /api/ és /og/ kéréseket az élő cs2hun.hu-ról veszi (csak olvas), hogy a
// listák valódi tartalommal látsszanak. Kilépési kód: 1, ha komoly akadálymentességi hiba van, vagy egy oldal pontszáma a
// határ alá esik. A sebesség a GitHub-gépen ingadozik, ezért a határa laza: a nagy romlást fogja meg.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import lighthouse from 'lighthouse';
import puppeteer from 'puppeteer-core';

const ROOT = fileURLToPath(new URL('../../website/public', import.meta.url));
const LIVE = 'https://cs2hun.hu';
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium'].find((file) => existsSync(file));
const PAGES = (process.env.PAGES || '/,/1v1,/1v1-toplista,/1v1-elo,/toplista,/heti-toplista,/kozosseg,/skins,/parancsok,/gyik,/bot,/miert,/modok,/rolunk,/szabalyzat,/tamogatas,/biztonsag,/csapattars-keresese,/parositas,/kartya').split(',');
const LIGHTHOUSE = process.env.LIGHTHOUSE === 'off' ? [] : (process.env.LIGHTHOUSE || '/,/1v1,/toplista,/parancsok').split(',');
const LIMITS = { performance: 50, accessibility: 95, 'best-practices': 90, seo: 90 };
const VIEWPORTS = { telefon: { width: 390, height: 844, isMobile: true, hasTouch: true }, gép: { width: 1366, height: 900 } };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8' };

const liveCache = new Map();
function live(path) {
  if (!liveCache.has(path)) {
    liveCache.set(path, fetch(LIVE + path, { signal: AbortSignal.timeout(15_000) })
      .then(async (response) => ({ status: response.status, type: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) }))
      .catch((error) => {
        console.warn(`Az élő oldal nem adott választ (${path}): ${error.message}. Az oldal adatok nélkül látszik.`);
        return { status: 503, type: 'application/json', body: Buffer.from('{}') };
      }));
  }
  return liveCache.get(path);
}

const server = createServer(async (request, response) => {
  const { pathname, search } = new URL(request.url, 'http://localhost');
  if (/^\/(api|og)\//.test(pathname)) {
    const { status, type, body } = request.method === 'GET' ? await live(pathname + search) : { status: 405, type: 'text/plain', body: '' };
    response.writeHead(status, { 'Content-Type': type ?? 'application/octet-stream' });
    response.end(body);
    return;
  }
  const wanted = join(ROOT, normalize(decodeURIComponent(pathname)));
  const file = [wanted, `${wanted}.html`, join(wanted, 'index.html')].find((path) => path.startsWith(ROOT) && existsSync(path) && statSync(path).isFile());
  response.writeHead(file ? 200 : 404, { 'Content-Type': TYPES[extname(file ?? '.html')] ?? 'application/octet-stream' });
  response.end(readFileSync(file ?? join(ROOT, '404.html')));
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const base = `http://localhost:${server.address().port}`;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
const problems = [];

async function axe(path, label) {
  const page = await browser.newPage();
  try {
    await page.setViewport(VIEWPORTS[label]);
    // Mozgás nélkül: a beúszó elemek azonnal láthatók, így a kontrasztjuk is mérhető.
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.goto(base + path, { waitUntil: 'load', timeout: 30_000 });
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    await page.evaluate(AXE);
    const violations = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => `${node.target.join(' ')} (${(node.any[0] ?? node.all[0] ?? node.none[0])?.message ?? ''})`) })));
    for (const { id, impact, help, targets } of violations) {
      const serious = impact === 'serious' || impact === 'critical';
      const line = `${path} (${label}) ${id} [${impact}]: ${help} – ${targets.length} helyen, pl. ${targets.slice(0, 3).join(' | ')}`;
      if (serious) problems.push(line);
      console.log(`${serious ? 'HIBA' : 'megjegyzés'}  ${line}`);
    }
  } finally {
    await page.close();
  }
}

try {
  const jobs = PAGES.flatMap((path) => Object.keys(VIEWPORTS).map((label) => [path, label]));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await axe(...job);
  }));
  console.log(`\nAkadálymentesség: ${PAGES.length} oldal, ${problems.length} komoly hiba.\n`);

  // Egymás után: két egyszerre futó mérés egymást lassítaná.
  for (const path of LIGHTHOUSE) {
    const { lhr } = await lighthouse(base + path, { port: Number(new URL(browser.wsEndpoint()).port), logLevel: 'error', output: 'json' });
    const scores = Object.fromEntries(Object.keys(LIMITS).map((key) => [key, Math.round((lhr.categories[key]?.score ?? 0) * 100)]));
    const metric = (id) => lhr.audits[id]?.displayValue ?? '–';
    console.log(`Lighthouse ${path}: sebesség ${scores.performance}, akadálymentesség ${scores.accessibility}, bevált gyakorlat ${scores['best-practices']}, kereső ${scores.seo} (LCP ${metric('largest-contentful-paint')}, TBT ${metric('total-blocking-time')}, CLS ${metric('cumulative-layout-shift')})`);
    for (const [key, limit] of Object.entries(LIMITS)) {
      if (scores[key] >= limit) continue;
      const failing = lhr.categories[key].auditRefs.filter((ref) => ref.weight > 0 && (lhr.audits[ref.id].score ?? 1) < 0.9).map((ref) => ref.id);
      problems.push(`${path}: ${key} ${scores[key]} pont, a határ ${limit} (${failing.join(', ')})`);
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (problems.length) console.log(`\n${problems.length} hiba:\n${problems.map((line) => `- ${line}`).join('\n')}`);
else console.log('\nA weboldal rendben.');
process.exit(problems.length ? 1 : 0);
