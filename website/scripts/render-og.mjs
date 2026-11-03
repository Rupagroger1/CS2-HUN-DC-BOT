// A weboldal megosztási képei (og:image, 2400×1260), oldalanként: a scripts/og-card.html sablonból (a háttér a weboldal
// füstje, ugyanazzal a shaderrel; rajta a márka, egy rövid, nagy főcím és legfeljebb egy rövid alcím). Fejlesztői gépen
// futtatandó, nem a szerveren.
//
//   cd website && npm i --no-save puppeteer-core sharp     (egyszer)
//   node scripts/render-og.mjs                  (minden kép, a lenti PAGES táblázat fájlneveivel, a public/img mappába)
//   node scripts/render-og.mjs biztonsag bot    (csak a megadott oldalak)
//
// Kell hozzá a Chrome: a CHROME_PATH környezeti változóval adható meg (alapból a Windows-os telepítési hely).
// A kép neve minden módosításkor új legyen (a PAGES táblázatban a számot növeld), mert a Discord URL szerint
// gyorsítótárazza az előnézeteket – ilyenkor az oldal og:image / twitter:image címkéit is át kell írni (lásd a README
// „Megosztási kép” pontját).
//
// Élesség: a sablon (1200×630 CSS-pixel) kétszeres felbontásban készül, és a kép is ekkora marad (2400×1260; a füst is
// ekkora vásznon rajzolódik, nem egy kis kép felnagyítása). Így a Discord és a többi oldal nagy képből kicsinyít (élesebb,
// mint egy 1200 px-es képből, főleg nagy felbontású kijelzőn), a betűk és a füst széle sima. A JPEG színcsatornái
// teljes felbontásúak (4:4:4): az alapbeállítás (4:2:0) a tűzszínű feliratok szélét elmosná. A füst a szoftveres WebGL-lel
// (SwiftShader) rajzolódik, így minden gépen ugyanaz a kép készül.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const cardFile = path.join(here, 'og-card.html');
// A 2026. novemberi arculat sablonja (főoldal, Community, 1v1 Arena): fekete alap, ferde piros penge, nincs WebGL.
const splitFile = path.join(here, 'og-split.html');
// A füst shadere (a korábbi weboldal-hero kódja): csak a képekhez kell, az oldalon már nem fut.
const smokeFile = path.join(here, 'og-smoke.js');
// Oldal → kép fájlneve (public/img). Új kinézetnél a számot növeld, és írd át az oldal og:image címkéit is.
// A kulcsok az og-card.html (vagy, ahol { template } áll, az og-split.html) PAGES táblázatának kulcsai.
const PAGES = {
  // A 2026. novemberi arculat (scripts/og-split.html)
  home: { file: 'og-12.jpg', template: 'og-split.html' },
  kozosseg: { file: 'og-kozosseg-1.jpg', template: 'og-split.html' },
  '1v1': { file: 'og-1v1-2.jpg', template: 'og-split.html' },
  // A korábbi sablon (scripts/og-card.html, a régi hero füstjével)
  biztonsag: 'og-biztonsag-2.jpg',
  parancsok: 'og-parancsok-2.jpg',
  csapattars: 'og-csapattars-2.jpg',
  // A főoldal szekcióinak rövid linkjei (scripts/build-shortlinks.mjs)
  frissitesek: 'og-frissitesek-2.jpg',
  rolunk: 'og-rolunk-3.jpg',
  miert: 'og-miert-2.jpg',
  modok: 'og-modok-2.jpg',
  bot: 'og-bot-2.jpg',
  toplista: 'og-toplista-2.jpg',
  'heti-toplista': 'og-heti-toplista-2.jpg',
  szabalyzat: 'og-szabalyzat-2.jpg',
  gyik: 'og-gyik-2.jpg',
};
const only = process.argv.slice(2);
const unknown = only.filter((id) => !PAGES[id]);
if (unknown.length) {
  console.error(`Ismeretlen oldal: ${unknown.join(', ')} (lehetséges: ${Object.keys(PAGES).join(', ')})`);
  process.exit(1);
}
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const WIDTH = 1200;
const HEIGHT = 630;
const SCALE = 2;

let puppeteer;
let sharp;
try {
  puppeteer = (await import('puppeteer-core')).default;
  sharp = (await import('sharp')).default;
} catch {
  console.error('Hiányzik a puppeteer-core vagy a sharp: futtasd a website mappában: npm i --no-save puppeteer-core sharp');
  process.exit(1);
}

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

// Minimális statikus szerver: a sablon a /og-card.html címen, a betűk és a képek a public mappából.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const special = { '/og-card.html': cardFile, '/og-split.html': splitFile, '/og-smoke.js': smokeFile };
  const file = special[url.pathname] ?? path.join(publicDir, decodeURIComponent(url.pathname));
  if ((!Object.values(special).includes(file) && !file.startsWith(publicDir + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  // Rootként (pl. Linuxos konténerben) a Chrome csak homokozó nélkül indul el.
  args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
});
try {
  for (const [id, entry] of Object.entries(PAGES)) {
    if (only.length && !only.includes(id)) continue;
    const { file, template = 'og-card.html' } = typeof entry === 'string' ? { file: entry } : entry;
    const output = path.join(publicDir, 'img', file);
    const page = await browser.newPage();
    await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE });
    await page.goto(`http://127.0.0.1:${port}/${template}?page=${id}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, { timeout: 120_000 });
    const error = await page.evaluate(() => window.__error);
    if (error) throw new Error(`${id}: ${error}`);
    const broken = await page.evaluate(() => [...document.images].filter((img) => !img.naturalWidth).map((img) => img.src));
    if (broken.length) throw new Error(`Nem töltődött be: ${broken.join(', ')}`);
    const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
    await sharp(shot)
      .resize(WIDTH * SCALE, HEIGHT * SCALE, { kernel: 'lanczos3' })
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toFile(output);
    console.log('Kész:', output, `(${Math.round(fs.statSync(output).size / 1024)} KB)`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
