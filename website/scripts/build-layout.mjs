// A kézzel szerkesztett oldalak közös részei (ikonkészlet, felső sáv, lábléc) a scripts/layout.mjs-ből.
//   node scripts/build-layout.mjs           → beírja a részeket a PAGES oldalakba (a <!-- layout:… --> jelölők közé)
//   node scripts/build-layout.mjs --check   → csak ellenőriz: hibával áll le, ha valamelyik oldal elavult
// Utána a ?v= ujjlenyomatokat is frissíti (stamp-assets). A /parancsok oldalt a build-commands.mjs állítja elő.
// A .github/scripts/website-check.mjs (deploy előtt és a PR-okon) a staleLayoutFiles()-szal ugyanezt ellenőrzi.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyLayout } from './layout.mjs';
import { stampHtml } from './stamp-assets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');

// fájl → az oldal kulcsa (a menüben ez kapja az aria-current="page" jelölést).
export const PAGES = {
  'index.html': 'home',
  'kozosseg.html': 'kozosseg',
  '1v1.html': '1v1',
  '1v1-toplista.html': '1v1-toplista',
  '1v1-elo.html': '1v1-elo',
  'skins.html': 'skins',
  'frissitesek.html': 'frissitesek',
  'biztonsag.html': 'biztonsag',
  'tamogatas.html': 'tamogatas',
  'csapattars-keresese.html': 'csapattars',
  'kartya.html': 'kartya',
  'parositas.html': 'parositas',
  'jatekos.html': 'jatekos',
  'toplista.html': 'toplista',
  '404.html': '404',
};

export const LAYOUT_FIX_HINT = 'futtasd: cd website && node scripts/build-layout.mjs, majd commitold az átírt HTML-fájlokat';

function render(file, page) {
  const before = fs.readFileSync(path.join(publicDir, file), 'utf8');
  if (!before.includes('<!-- layout:topbar -->') || !before.includes('<!-- layout:footer -->')) {
    throw new Error(`${file}: hiányzik a <!-- layout:topbar --> vagy a <!-- layout:footer --> jelölő`);
  }
  return { before, after: stampHtml(applyLayout(before, page)) };
}

// Azok az oldalak, amelyekben a közös részek nem egyeznek a layout.mjs mostani tartalmával.
export function staleLayoutFiles() {
  return Object.entries(PAGES).filter(([file, page]) => {
    const { before, after } = render(file, page);
    return before !== after;
  }).map(([file]) => file);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const stale = staleLayoutFiles();
    if (stale.length) {
      console.error(`Elavult közös részek: ${stale.join(', ')} – ${LAYOUT_FIX_HINT}.`);
      process.exit(1);
    }
    console.log('A közös részek naprakészek.');
  } else {
    for (const [file, page] of Object.entries(PAGES)) {
      const { before, after } = render(file, page);
      if (after !== before) fs.writeFileSync(path.join(publicDir, file), after);
    }
    console.log('A közös részek beírva.');
  }
}
