// Cache-busting: minden HTML-ben a helyi .css/.js hivatkozás kap egy tartalom-ujjlenyomatot (?v=...). A Cloudflare Pages a
// JS/CSS fájlokat alapból 4 órára gyorsítótárazza, a HTML viszont mindig friss – ujjlenyomat nélkül egy új HTML mellé
// a böngésző akár órákig a régi app.js-t használta (és pl. a régi mérföldkő-számot mutatta). Az ujjlenyomattal minden
// módosított fájl új címet kap, így egy sima újratöltés is elég.
// 2026-12-21 óta a közvetlenül az /img mappában lévő képek (a fejléc logója, az Apple-ikon) is kapnak
// ujjlenyomatot: a _headers szerint a böngésző egy napig tárolja őket, és az új logó helyett a telefonokon a régi látszott.
// A böngészőikon (/favicon.png) kivétel: a Google állandó ikoncímet kér, és minden új cím után napokig-hetekig a régi ikont
// mutatja a találatoknál (https://developers.google.com/search/docs/appearance/favicon-in-search). A böngésző ezt a fájlt
// minden betöltéskor újra ellenőrzi (nem az /img egynapos tárolásával megy), ezért ujjlenyomat nélkül is friss.
//   node scripts/stamp-assets.mjs           átírja a public/*.html fájlokat
//   node scripts/stamp-assets.mjs --check   csak ellenőriz (hiba esetén 1-es kilépési kód)
// A weboldal feltöltése előtt a .github/scripts/website-check.mjs is ezzel ellenőriz: elavult ujjlenyomattal nincs deploy.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FAVICON = '/favicon.png';
const REFERENCE = /\b(href|src|srcset)="(\/(?:img\/)?[A-Za-z0-9._-]+\.(?:css|js|png|jpg|webp|svg))(?:\?v=[0-9a-f]+)?"/g;
const TEXT = /\.(?:css|js|svg)$/;

export const FIX_HINT = 'futtasd: cd website && node scripts/stamp-assets.mjs, majd commitold az átírt HTML-fájlokat';

export function fingerprint(file) {
  // A sorvégek nem számítanak: egy Windowsos (CRLF) munkapéldányban számolt ujjlenyomat is egyezzen a GitHubon (LF) számolttal.
  // A képek (png, jpg, webp) bájtra, ahogy vannak.
  const content = TEXT.test(file)
    ? fs.readFileSync(path.join(publicDir, file), 'utf8').replace(/\r\n/g, '\n')
    : fs.readFileSync(path.join(publicDir, file));
  return crypto.createHash('sha1').update(content).digest('hex').slice(0, 10);
}

export function stampHtml(html) {
  return html.replace(/<[^>]+>/g, (tag) => {
    // Az előtöltött kép (pl. a füst) címe ujjlenyomat nélkül marad: a CSS is így kéri, és csak az egyező cím használja
    // az előtöltést (különben kétszer töltődne le).
    const preload = /\brel="preload"/.test(tag);
    return tag.replace(REFERENCE, (_, attr, url) => {
      if (!fs.existsSync(path.join(publicDir, url))) throw new Error(`Hiányzó fájl: ${url}`);
      if (url === FAVICON) return `${attr}="${url}"`;
      if (preload && !/\.(?:css|js)$/.test(url)) return `${attr}="${url}"`;
      return `${attr}="${url}?v=${fingerprint(url)}"`;
    });
  });
}

// Azok a public/*.html fájlok, amelyekben valamelyik ?v= ujjlenyomat hiányzik, vagy már nem a hivatkozott fájl mostani tartalmáé.
export function staleHtmlFiles() {
  return fs.readdirSync(publicDir).filter((name) => {
    if (!name.endsWith('.html')) return false;
    const html = fs.readFileSync(path.join(publicDir, name), 'utf8');
    return stampHtml(html) !== html;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stale = staleHtmlFiles();
  if (process.argv.includes('--check')) {
    for (const name of stale) console.error(`Elavult ujjlenyomat: ${name}`);
    if (stale.length) {
      console.error(`Javítás: ${FIX_HINT}.`);
      process.exit(1);
    }
    console.log('Az ujjlenyomatok naprakészek.');
  } else {
    for (const name of stale) {
      const file = path.join(publicDir, name);
      fs.writeFileSync(file, stampHtml(fs.readFileSync(file, 'utf8')));
      console.log(`Átírva: ${name}`);
    }
    console.log(stale.length ? 'Kész.' : 'Nincs mit átírni, minden naprakész.');
  }
}
