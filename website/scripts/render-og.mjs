// A weboldal megosztási képe (og:image, 1200×630): a scripts/og-card.html sablonból (T és CT ügynök, köztük a szlogen,
// alul a szalag). Fejlesztői gépen futtatandó, nem a szerveren.
//
//   cd website && npm i --no-save puppeteer-core sharp     (egyszer)
//   node scripts/render-og.mjs [kimenet.jpg]
//
// Kell hozzá a Chrome: a CHROME_PATH környezeti változóval adható meg (alapból a Windows-os telepítési hely).
// A kép neve minden módosításkor új legyen (pl. og-6.jpg), mert a Discord URL szerint gyorsítótárazza az előnézeteket –
// ilyenkor a HTML-oldalak og:image meta-címkéit is át kell írni (lásd a README „Megosztási kép” pontját).
//
// Élesség: a sablon kétszeres felbontásban készül (2400×1260), és csak utána kicsinyül 1200×630-ra (Lanczos), így a
// betűk és az ügynökök széle sima. A JPEG színcsatornái teljes felbontásúak (4:4:4): az alapbeállítás (4:2:0) a tűzszínű
// feliratok és a narancs szalag szélét elmosná.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const cardFile = path.join(here, 'og-card.html');
const output = path.resolve(process.argv[2] ?? path.join(publicDir, 'img', 'og-5.jpg'));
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
  const file = url.pathname === '/og-card.html' ? cardFile : path.join(publicDir, decodeURIComponent(url.pathname));
  if ((file !== cardFile && !file.startsWith(publicDir + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE });
  await page.goto(`http://127.0.0.1:${port}/og-card.html`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const broken = await page.evaluate(() => [...document.images].filter((img) => !img.naturalWidth).map((img) => img.src));
  if (broken.length) throw new Error(`Nem töltődött be: ${broken.join(', ')}`);
  const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
  await sharp(shot)
    .resize(WIDTH, HEIGHT, { kernel: 'lanczos3' })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toFile(output);
  console.log('Kész:', output, `(${Math.round(fs.statSync(output).size / 1024)} KB)`);
} finally {
  await browser.close();
  server.close();
}
