// Cache-busting: minden HTML-ben a helyi .css/.js hivatkozás kap egy tartalom-ujjlenyomatot (?v=...). A Cloudflare Pages a
// JS/CSS fájlokat alapból 4 órára gyorsítótárazza, a HTML viszont mindig friss – ujjlenyomat nélkül egy új HTML mellé
// a böngésző akár órákig a régi app.js-t használta (és pl. a régi mérföldkő-számot mutatta). Az ujjlenyomattal minden
// módosított fájl új címet kap, így egy sima újratöltés is elég.
//   node scripts/stamp-assets.mjs           átírja a public/*.html fájlokat
//   node scripts/stamp-assets.mjs --check   csak ellenőriz (hiba esetén 1-es kilépési kód)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const REFERENCE = /\b(href|src)="(\/[A-Za-z0-9._-]+\.(?:css|js))(?:\?v=[0-9a-f]+)?"/g;

export function fingerprint(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(path.join(publicDir, file))).digest('hex').slice(0, 10);
}

export function stampHtml(html) {
  return html.replace(REFERENCE, (_, attr, url) => {
    if (!fs.existsSync(path.join(publicDir, url))) throw new Error(`Hiányzó fájl: ${url}`);
    return `${attr}="${url}?v=${fingerprint(url)}"`;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const name of fs.readdirSync(publicDir).filter((file) => file.endsWith('.html'))) {
    const file = path.join(publicDir, name);
    const before = fs.readFileSync(file, 'utf8');
    const after = stampHtml(before);
    if (before === after) continue;
    stale += 1;
    if (check) console.error(`Elavult ujjlenyomat: ${name}`);
    else {
      fs.writeFileSync(file, after);
      console.log(`Átírva: ${name}`);
    }
  }
  if (check && stale) process.exit(1);
  console.log(check ? 'Az ujjlenyomatok naprakészek.' : stale ? 'Kész.' : 'Nincs mit átírni, minden naprakész.');
}
