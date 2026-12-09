// A skinválasztó (/skins) katalógusa: public/skin-data/catalog.json.
// Forrás: a játékszerveren futó WeaponPaints plugin saját adatfájljai (data/*_hu.json), ugyanabból a kiadásból, amelyet a
// telepítő feltesz (.github/scripts/game-server-cybrancee.sh, ADDONS: Nereziel/cs2-WeaponPaints). Így a weboldalon
// az aréna fegyvereinek skinjei, a kések, kesztyűk, ügynökök és kitűzők választhatók (amelyeket a szerver ismer),
// ugyanazokkal a magyar nevekkel, mint a játékbeli !ws menüben. Ahol az angol név más, az is bekerül (a játékosok a
// skineket többnyire angolul ismerik: „Redline”, „Case Hardened”), és arra is lehet keresni.
//
//   curl -LO https://github.com/Nereziel/cs2-WeaponPaints/releases/download/build-466/WeaponPaints.zip
//   unzip WeaponPaints.zip -d wp
//   node scripts/build-skin-catalog.mjs wp/addons/counterstrikesharp/plugins/WeaponPaints/data
//
// A WeaponPaints frissítésekor (új kiadás a telepítőben) a katalógust is újra kell építeni.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = 'Nereziel/cs2-WeaponPaints build-466';
const IMAGE_BASE = 'https://raw.githubusercontent.com/Nereziel/cs2-WeaponPaints/main/website/img/skins/';
const outFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'skin-data', 'catalog.json');

// A vásárlómenü sorrendje és csoportjai – csak az 1v1 arénában használt fegyverek (a tulajdonos kérése, 2026-12-10:
// „csomó minden felesleges … zeus, zenekészlet, csomó fegyver ami nincs bent”). A körök: AK-47, M4A4, M4A1-S, AWP,
// SSG 08 (puskakörök), USP-S, Glock-18, Desert Eagle (pisztolykörök), Desert Eagle- és R8 Revolver-kör, késkör
// (game-server/plugin/CS2HUN/Arena/ArenaConfig.cs, DefaultRounds). Ha új kör jön, a fegyverét ide is fel kell venni.
const GROUPS = [
  ['rifle', 'Puskák', ['ak47', 'm4a1', 'm4a1_silencer']],
  ['sniper', 'Mesterlövész-puskák', ['awp', 'ssg08']],
  ['pistol', 'Pisztolyok', ['usp_silencer', 'glock', 'deagle', 'revolver']],
];
// A WeaponPaints többi fegyvere (P250, Nova, Negev, Zeus …) az arénában nem kerül a kézbe: kimarad.
const UNUSED = ['hkp2000', 'elite', 'p250', 'tec9', 'fiveseven', 'cz75a', 'mac10', 'mp9', 'mp7', 'mp5sd', 'ump45', 'p90', 'bizon',
  'galilar', 'famas', 'sg556', 'aug', 'g3sg1', 'scar20', 'nova', 'xm1014', 'sawedoff', 'mag7', 'm249', 'negev', 'taser'];

const dataDir = process.argv[2];
if (!dataDir || !fs.existsSync(path.join(dataDir, 'skins_hu.json'))) {
  console.error('Használat: node scripts/build-skin-catalog.mjs <WeaponPaints data mappa> (benne skins_hu.json stb.)');
  process.exit(1);
}
const read = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));
const readEnglish = (name) => (fs.existsSync(path.join(dataDir, name)) ? read(name) : []);

function image(url) {
  if (!url) return '';
  if (!url.startsWith(IMAGE_BASE)) throw new Error(`Váratlan képcím: ${url}`);
  return url.slice(IMAGE_BASE.length);
}

// „AK-47  | AUTOEXEC” → ['AK-47', 'AUTOEXEC']; a kések és kesztyűk „(★)” jelölése a név elé kerül, ahogy a játékban.
function split(paintName) {
  const index = paintName.indexOf(' | ');
  const head = (index < 0 ? paintName : paintName.slice(0, index)).trim();
  const tail = index < 0 ? '' : paintName.slice(index + 3).trim();
  const label = head.endsWith('(★)') ? `★ ${head.slice(0, -3).trim()}` : head;
  return [label, tail];
}

const byName = (a, b) => a[1].localeCompare(b[1], 'hu') || a[0] - b[0];

// A Doppler-félék fázisai ugyanazzal a névvel szerepelnek az adatban; a festés azonosítója alapján kapnak jelölést.
const PHASES = {
  415: ['Rubin', 'Ruby'], 416: ['Zafír', 'Sapphire'], 417: ['Fekete gyöngy', 'Black Pearl'],
  418: ['1. fázis', 'Phase 1'], 419: ['2. fázis', 'Phase 2'], 420: ['3. fázis', 'Phase 3'], 421: ['4. fázis', 'Phase 4'],
  568: ['Smaragd', 'Emerald'], 569: ['1. fázis', 'Phase 1'], 570: ['2. fázis', 'Phase 2'], 571: ['3. fázis', 'Phase 3'], 572: ['4. fázis', 'Phase 4'],
  617: ['Fekete gyöngy', 'Black Pearl'], 618: ['2. fázis', 'Phase 2'], 619: ['Zafír', 'Sapphire'],
  852: ['1. fázis', 'Phase 1'], 853: ['2. fázis', 'Phase 2'], 854: ['3. fázis', 'Phase 3'], 855: ['4. fázis', 'Phase 4'],
  1119: ['Smaragd', 'Emerald'], 1120: ['1. fázis', 'Phase 1'], 1121: ['2. fázis', 'Phase 2'], 1122: ['3. fázis', 'Phase 3'], 1123: ['4. fázis', 'Phase 4'],
};

// Egy fegyveren belül ne legyen két egyforma nevű skin: a fázis, vagy ha az nem ismert, a változat sorszáma kerül mellé.
function distinguish(skins) {
  const groups = new Map();
  for (const skin of skins) groups.set(skin[1], [...(groups.get(skin[1]) ?? []), skin]);
  for (const same of groups.values()) {
    if (same.length < 2) continue;
    same.sort((a, b) => a[0] - b[0]).forEach((skin, index) => {
      const [hu, en] = PHASES[skin[0]] ?? [`${index + 1}. változat`, `variant ${index + 1}`];
      skin[3] = `${skin[3] ?? skin[1]} · ${en}`;
      skin[1] = `${skin[1]} · ${hu}`;
    });
  }
  return skins;
}

// Az angol név, ha eltér a magyartól (különben nem kerül be, így kisebb a fájl).
function withEnglish(entry, english) {
  return english && english !== entry[1] ? [...entry, english] : entry;
}

const englishSkins = new Map(readEnglish('skins_en.json').map((row) => [`${row.weapon_defindex}:${Number(row.paint)}`, split(row.paint_name)]));
const englishGloves = new Map(readEnglish('gloves_en.json').map((row) => [`${row.weapon_defindex}:${Number(row.paint)}`, split(row.paint_name)]));

// Fegyverek és kések: fegyverenként a gyári kép és a festések [azonosító, név, kép] hármasai.
const weapons = new Map();
for (const row of read('skins_hu.json')) {
  const [label, skinName] = split(row.paint_name);
  const paint = Number(row.paint);
  let weapon = weapons.get(row.weapon_name);
  if (!weapon) {
    weapon = { d: row.weapon_defindex, n: row.weapon_name, l: label, img: '', skins: [] };
    const englishLabel = englishSkins.get(`${row.weapon_defindex}:0`)?.[0];
    if (englishLabel && englishLabel !== label) weapon.le = englishLabel;
    weapons.set(row.weapon_name, weapon);
  }
  const english = englishSkins.get(`${row.weapon_defindex}:${paint}`)?.[1];
  if (paint === 0) weapon.img = image(row.image);
  else weapon.skins.push(withEnglish([paint, skinName, image(row.image)], english));
}
for (const weapon of weapons.values()) distinguish(weapon.skins).sort(byName);

const groups = GROUPS.map(([id, label, names]) => ({
  id,
  l: label,
  weapons: names.map((name) => {
    const weapon = weapons.get(`weapon_${name}`);
    if (!weapon) throw new Error(`Hiányzó fegyver a WeaponPaints adataiban: weapon_${name}`);
    weapons.delete(`weapon_${name}`);
    return weapon;
  }),
}));
for (const name of UNUSED) weapons.delete(`weapon_${name}`);
const knives = [...weapons.values()].filter((weapon) => /^weapon_(?:knife_|bayonet)/.test(weapon.n));
for (const knife of knives) weapons.delete(knife.n);
if (weapons.size) throw new Error(`Besorolatlan fegyver(ek): ${[...weapons.keys()].join(', ')}`);
knives.sort((a, b) => a.l.localeCompare(b.l, 'hu'));

// Kesztyűk: típusonként (defindex) a festések. A 0-s „gyári” sort az oldal maga adja.
const gloveMap = new Map();
for (const row of read('gloves_hu.json')) {
  if (!row.weapon_defindex) continue;
  const [label, skinName] = split(row.paint_name);
  let glove = gloveMap.get(row.weapon_defindex);
  if (!glove) {
    glove = { d: row.weapon_defindex, l: label, skins: [] };
    const englishLabel = englishGloves.get(`${row.weapon_defindex}:${Number(row.paint)}`)?.[0];
    if (englishLabel && englishLabel !== label) glove.le = englishLabel;
    gloveMap.set(row.weapon_defindex, glove);
  }
  const english = englishGloves.get(`${row.weapon_defindex}:${Number(row.paint)}`)?.[1];
  glove.skins.push(withEnglish([Number(row.paint), skinName, image(row.image)], english));
}
const gloves = [...gloveMap.values()].sort((a, b) => a.l.localeCompare(b.l, 'hu'));
for (const glove of gloves) distinguish(glove.skins).sort(byName);

// Ügynökök oldalanként: [modell, név, kép]. A „null” modell a gyári ügynök, azt az oldal adja.
const englishAgents = new Map(readEnglish('agents_en.json').map((row) => [row.model, row.agent_name]));
const agents = { t: [], ct: [] };
for (const row of read('agents_hu.json')) {
  if (!row.model || row.model === 'null') continue;
  (row.team === 2 ? agents.t : agents.ct).push(withEnglish([row.model, row.agent_name, image(row.image)], englishAgents.get(row.model)));
}
agents.t.sort(byName);
agents.ct.sort(byName);

function simple(name) {
  const english = new Map(readEnglish(`${name}_en.json`).map((row) => [Number(row.id), row.name]));
  return read(`${name}_hu.json`)
    .map((row) => withEnglish([Number(row.id), row.name, image(row.image)], english.get(Number(row.id))))
    .sort(byName);
}

const catalog = {
  source: SOURCE,
  img: IMAGE_BASE,
  groups,
  knives,
  gloves,
  agents,
  // Zenekészlet nincs: az 1v1-ben nem hallani (nincs MVP), a tulajdonos kérésére kimarad (2026-12-10).
  pins: simple('collectibles'),
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(catalog)}\n`);
const skinCount = [...groups.flatMap((group) => group.weapons), ...knives].reduce((sum, weapon) => sum + weapon.skins.length, 0);
console.log(`Kész: ${path.relative(process.cwd(), outFile)} (${skinCount} skin, ${knives.length} kés, ${gloves.length} kesztyűtípus, `
  + `${agents.t.length + agents.ct.length} ügynök, ${catalog.pins.length} kitűző; `
  + `${Math.round(fs.statSync(outFile).size / 1024)} KB)`);
