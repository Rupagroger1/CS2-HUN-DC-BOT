// A weboldal megosztási képe (og:image, 1200×630): a főoldal hero-jelenetéről (T vs CT) készült képernyőkép, a felső
// sáv, az élő számok és a módválasztó nélkül. Fejlesztői gépen futtatandó, nem a szerveren.
//
//   cd website && npm i --no-save puppeteer-core     (egyszer)
//   node scripts/render-og.mjs [kimenet.jpg]
//
// Kell hozzá a Chrome: a CHROME_PATH környezeti változóval adható meg (alapból a Windows-os telepítési hely).
// A kép neve minden módosításkor új legyen (pl. og-4.jpg), mert a Discord URL szerint gyorsítótárazza az előnézeteket –
// ilyenkor az index.html og:image meta-címkéjét is át kell írni.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const output = path.resolve(process.argv[2] ?? path.join(publicDir, 'img', 'og-4.jpg'));
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

let puppeteer;
try {
  puppeteer = (await import('puppeteer-core')).default;
} catch {
  console.error('Hiányzik a puppeteer-core: futtasd a website mappában: npm i --no-save puppeteer-core');
  process.exit(1);
}

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

// Minimális statikus szerver (a /api/stats üres, így az élő számok nem kellenek a képhez).
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"v":1,"empty":true}');
    return;
  }
  const rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = path.join(publicDir, rel);
  if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars', '--force-color-profile=srgb'],
});
try {
  const page = await browser.newPage();
  await page.setBypassCSP(true);
  // 1600×840 CSS-képpont, 0,75-ös skálával: a kimenet pontosan 1200×630.
  await page.setViewport({ width: 1600, height: 840, deviceScaleFactor: 0.75 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 3500)); // lefut a bevezető (vízjel, szlogen, strigula, ügynökök)
  await page.addStyleTag({
    content: '.topbar,.hero__live,.modepick,.hero__stats{display:none!important}.hero{padding-top:56px!important}'
      + '.agent__img{height:600px!important}.hero__copy{padding-bottom:150px!important}',
  });
  await new Promise((r) => setTimeout(r, 700));
  await page.screenshot({ path: output, type: 'jpeg', quality: 88 });
  console.log('Kész:', output);
} finally {
  await browser.close();
  server.close();
}
