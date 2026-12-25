// A weboldal megosztási képei (og:image, 2400×1260), oldalanként, a scripts/og-split.html sablonból. A sablon az oldalak
// fejlécét rajzolja: a márkasáv, az oldal színe, a neve és a pontokból álló jele (a pontokat a weboldal dots.js-e rajzolja).
// Fejlesztői gépen futtatandó.
//
//   cd website && npm i --no-save playwright sharp && npx playwright install chromium     (egyszer)
//   node scripts/render-og.mjs                  (minden kép, a lenti PAGES táblázat fájlneveivel, a public/img mappába)
//   node scripts/render-og.mjs biztonsag bot    (csak a megadott oldalak)
//   OG_OUT=/tmp/og node scripts/render-og.mjs   (próbaképek máshova, a public/img érintetlen)
//
// A kép neve minden módosításkor új legyen (a PAGES táblázatban a számot növeld), mert a Discord URL szerint
// gyorsítótárazza az előnézeteket – ilyenkor az oldal og:image / twitter:image címkéit is át kell írni (lásd a README
// „Megosztási kép” pontját).
//
// Élesség: a sablon (1200×630 CSS-pixel) kétszeres felbontásban készül, és a kép is ekkora marad, így a Discord nagy képből
// kicsinyít. A JPEG színcsatornái teljes felbontásúak (4:4:4): az alapbeállítás (4:2:0) a színes sávok és pontok szélét elmosná.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const splitFile = path.join(here, 'og-split.html');
const logo1v1 = path.resolve(here, '..', '..', 'assets', 'branding', '1v1', '1v1-logo-szeles.png');
// Oldal → kép fájlneve (public/img). A kulcsok az og-split.html PAGES táblázatának kulcsai. Új kinézetnél a számot növeld, és
// írd át az oldal og:image címkéit is.
const PAGES = {
  home: 'og-15.jpg',
  kozosseg: 'og-kozosseg-7.jpg',
  '1v1': 'og-1v1-10.jpg',
  biztonsag: 'og-biztonsag-9.jpg',
  parancsok: 'og-parancsok-11.jpg',
  csapattars: 'og-csapattars-9.jpg',
  toplista: 'og-toplista-9.jpg',
  tamogatas: 'og-tamogatas-7.jpg',
  skins: 'og-skins-10.jpg',
  elo: 'og-elo-10.jpg',
  // A Közösség oldal részeinek rövid linkjei (scripts/build-shortlinks.mjs)
  rolunk: 'og-rolunk-10.jpg',
  miert: 'og-miert-9.jpg',
  modok: 'og-modok-9.jpg',
  bot: 'og-bot-11.jpg',
  'heti-toplista': 'og-heti-toplista-9.jpg',
  szabalyzat: 'og-szabalyzat-9.jpg',
  gyik: 'og-gyik-9.jpg',
  // A bot Discordra kitett ELO-magyarázatának fejléce (src/services/arenaEloGuide.js); nem a weboldalra kerül. A bot a kép
  // ujjlenyomatát nézi, ezért a neve állandó.
  'elo-kartya': 'elo-guide-banner.jpg',
  // A Discord-meghívó háttere (a tulajdonos tölti fel); ez sem a weboldalra kerül.
  meghivo: 'meghivo-hatter.jpg',
};
const outDir = process.env.OG_OUT ? path.resolve(process.env.OG_OUT) : path.join(publicDir, 'img');
const repo = (...parts) => path.resolve(here, '..', '..', ...parts);
// A nem a weboldalra szánt képek mappája és mérete.
const OTHER_DIRS = { 'elo-kartya': repo('src', 'assets', 'arena'), meghivo: repo('assets', 'branding', 'logo') };
const SIZES = { meghivo: [1920, 1080] };
fs.mkdirSync(outDir, { recursive: true });
const only = process.argv.slice(2);
const unknown = only.filter((id) => !PAGES[id]);
if (unknown.length) {
  console.error(`Ismeretlen oldal: ${unknown.join(', ')} (lehetséges: ${Object.keys(PAGES).join(', ')})`);
  process.exit(1);
}
const WIDTH = 1200;
const HEIGHT = 630;
const SCALE = 2;

const require = createRequire(import.meta.url);
let chromium;
let sharp;
try {
  ({ chromium } = require('playwright'));
  sharp = require('sharp');
} catch {
  console.error('Hiányzik a playwright vagy a sharp: futtasd a website mappában: npm i --no-save playwright sharp');
  process.exit(1);
}

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

// Minimális statikus szerver: a sablon a /og-split.html címen, a betűk és a képek a public mappából.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const special = { '/og-split.html': splitFile, '/1v1-logo.png': logo1v1 };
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

// WebGL nélkül a dots.js sima vászonra rajzol: a pontok széle így a legsimább, és a kép minden gépen ugyanolyan.
const browser = await chromium.launch({ args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-3d-apis'] });
try {
  for (const [id, entry] of Object.entries(PAGES)) {
    if (only.length && !only.includes(id)) continue;
    const file = entry;
    const [width, height] = SIZES[id] ?? [WIDTH, HEIGHT];
    const output = path.join((!process.env.OG_OUT && OTHER_DIRS[id]) || outDir, file);
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: SCALE });
    await page.goto(`http://127.0.0.1:${port}/og-split.html?page=${encodeURIComponent(id)}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 60_000 });
    const error = await page.evaluate(() => window.__error);
    if (error) throw new Error(`${id}: ${error}`);
    const broken = await page.evaluate(() => [...document.images].filter((img) => !img.naturalWidth).map((img) => img.src));
    if (broken.length) throw new Error(`Nem töltődött be: ${broken.join(', ')}`);
    const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height } });
    await sharp(shot)
      .resize(width * SCALE, height * SCALE, { kernel: 'lanczos3' })
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toFile(output);
    console.log('Kész:', output, `(${Math.round(fs.statSync(output).size / 1024)} KB)`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
