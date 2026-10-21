// A /láda-nyitás képeinek táblája: minden láda és tárgy neve -> a Steam képtárbeli kép azonosítója.
// Forrás: a nyílt CSGO-API (github.com/ByMykel/CSGO-API) skin- és ládalistája; a képek a Steam saját CDN-jén vannak.
// Új láda vagy tárgy után futtasd: node scripts/crate-images.js  (kimenet: src/services/crateImages.json)
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const API = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en';
const STEAM_IMAGE_PREFIX = 'https://community.akamai.steamstatic.com/economy/image/';
const OUTPUT = path.join(ROOT, 'src', 'services', 'crateImages.json');

// Összevetéshez: a „*” csillag ★ lesz, a betűkön és számokon kívül minden más kimarad (pl. „Kiss♥Love”).
function key(name) {
  return String(name ?? '')
    .replace(/^\*\s*/, '★ ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}★]+/gu, '');
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

function imageId(url) {
  return typeof url === 'string' && url.startsWith(STEAM_IMAGE_PREFIX) ? url.slice(STEAM_IMAGE_PREFIX.length) : null;
}

(async () => {
  const crates = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'crates.json'), 'utf8'));
  const [skins, apiCrates] = await Promise.all([getJson(`${API}/skins.json`), getJson(`${API}/crates.json`)]);

  const skinByKey = new Map();
  for (const skin of skins) {
    if (!skinByKey.has(key(skin.name))) skinByKey.set(key(skin.name), skin);
  }
  const crateByKey = new Map(apiCrates.map((crate) => [key(crate.name), crate]));

  const result = { crates: {}, items: {} };
  const missing = [];
  for (const crate of crates) {
    const crateImage = imageId(crateByKey.get(key(crate.name))?.image);
    if (crateImage) result.crates[crate.name] = crateImage;
    else missing.push(crate.name);
    for (const item of crate.loot ?? []) {
      const itemImage = imageId(skinByKey.get(key(item.name))?.image);
      if (itemImage) result.items[item.name] = itemImage;
      else missing.push(item.name);
    }
  }

  fs.writeFileSync(OUTPUT, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${Object.keys(result.crates).length} láda, ${Object.keys(result.items).length} tárgy -> ${path.relative(ROOT, OUTPUT)}`);
  if (missing.length) console.log(`Kép nélkül marad: ${missing.join(', ')}`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
