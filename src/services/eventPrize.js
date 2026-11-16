// Az aktivitási event nyereményének megjelenítése: a név (★ jellel csak késnél/kesztyűnél, mint a játékban) és a kép az
// event-kártyák fejlécéhez (/event, /event-toplista, utolsó hívás).
//
// 2026-11-16: a kártya fejlécében beégetve az első event kése (Ursus Knife) maradt, pedig közben a Desert Eagle |
// Printstream nyereményjáték futott (a tulajdonos jelezte). Azóta a kép és a ★ a futó nyereményjáték nevéből jön:
//   1. ismert nyereményhez a repóban tárolt, körbevágott kép (src/assets/event/), kézzel beállított dőlésszöggel;
//   2. más nyereményhez a Steam piacról keresett kép (a ládák képeivel azonos CDN), memóriában megjegyezve;
//   3. ha egyik sem sikerül, a fejléc kép nélkül rajzolódik (a kártya ettől még elkészül).
const fs = require('node:fs');
const path = require('node:path');
const { loadImage } = require('@napi-rs/canvas');
const { fetchWithTimeout } = require('./asyncUtils');
const { loadAvatarImage } = require('./leaderboardCard');

const ASSET_DIR = path.join(__dirname, '..', 'assets', 'event');
const STEAM_IMAGE_BASE = 'https://community.akamai.steamstatic.com/economy/image/';
const STEAM_SEARCH_URL = 'https://steamcommunity.com/market/search/render/';
const LOOKUP_TIMEOUT_MS = 4000;
const FAILED_LOOKUP_RETRY_MS = 60 * 60 * 1000;

// Kés és kesztyű: a játékban ★ jelöli őket.
const STAR_PATTERN = /\b(knife|karambit|bayonet|daggers|gloves|hand wraps)\b/i;

// Ismert nyeremények képe (a minta a „|” nélkül beírt nevet is felismeri, pl. „Desert Eagle Printstream”). A rotation a fejlécben való dőlés (radián): a kés laposabban fekszik, a pisztoly szinte egyenesen.
const KNOWN_PRIZES = [
  { pattern: /ursus knife/i, file: 'ursus-knife-card.png', rotation: -0.3 },
  { pattern: /desert eagle\s*\|?\s*printstream/i, file: 'deagle-printstream-card.png', rotation: -0.06 },
];

function normalizePrize(prize) {
  return String(prize ?? '').replace(/^[★*]\s*/, '').trim();
}

function isStarItem(prize) {
  const raw = String(prize ?? '').trim();
  return /^[★*]/.test(raw) || STAR_PATTERN.test(raw);
}

// A nyeremény neve a megjelenítéshez: „★ Ursus Knife | Vanilla”, de „Desert Eagle | Printstream”.
function prizeLabel(prize) {
  const name = normalizePrize(prize);
  return isStarItem(prize) ? `★ ${name}` : name;
}

function knownPrize(prize) {
  const name = normalizePrize(prize);
  return KNOWN_PRIZES.find((entry) => entry.pattern.test(name)) ?? null;
}

// A Steam piacon a név (minőség nélkül) első találatának képe. Csak a pontos névvel kezdődő találatot fogadjuk el,
// hogy egy hasonló nevű tárgy képe ne kerülhessen a kártyára.
const lookupCache = new Map();
async function lookupSteamImage(prize) {
  const name = normalizePrize(prize);
  if (!name) return null;
  const cached = lookupCache.get(name);
  if (cached && (cached.url || Date.now() - cached.at < FAILED_LOOKUP_RETRY_MS)) return cached.url;
  let url = null;
  try {
    const query = new URLSearchParams({
      query: name, appid: '730', norender: '1', count: '10', search_descriptions: '0',
    });
    const response = await fetchWithTimeout(`${STEAM_SEARCH_URL}?${query}`, {}, LOOKUP_TIMEOUT_MS, 'Steam piaci keresés');
    if (response.ok) {
      const body = await response.json();
      const wanted = name.toLowerCase();
      const match = (body?.results ?? []).find((result) => {
        const hashName = String(result?.hash_name ?? '').replace(/^(StatTrak™|Souvenir)\s+/, '').replace(/^★\s*/, '').toLowerCase();
        return hashName === wanted || hashName.startsWith(`${wanted} (`);
      });
      const icon = match?.asset_description?.icon_url_large || match?.asset_description?.icon_url;
      if (icon) url = `${STEAM_IMAGE_BASE}${icon}/512fx384f`;
    }
  } catch (error) {
    console.warn(`Event: a nyeremény képe nem kereshető a Steamen (${name}): ${error.message}`);
  }
  lookupCache.set(name, { url, at: Date.now() });
  return url;
}

// A nyeremény képe és dőlése: { image, rotation } vagy null.
async function loadPrizeImage(prize) {
  const known = knownPrize(prize);
  if (known) {
    try {
      const image = await loadImage(await fs.promises.readFile(path.join(ASSET_DIR, known.file)));
      return { image, rotation: known.rotation };
    } catch (error) {
      console.warn(`Event: a nyeremény képe nem tölthető be (${known.file}): ${error.message}`);
      return null;
    }
  }
  const url = await lookupSteamImage(prize);
  if (!url) return null;
  const image = await loadAvatarImage(url, LOOKUP_TIMEOUT_MS);
  return image ? { image, rotation: isStarItem(prize) ? -0.3 : -0.06 } : null;
}

module.exports = {
  normalizePrize,
  isStarItem,
  prizeLabel,
  loadPrizeImage,
  lookupSteamImage,
};
