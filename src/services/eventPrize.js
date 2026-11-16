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

// A ritkaság magyarul (a Steam „type” mezőjéből, pl. „Covert Pistol” -> „Rejtett” + „pisztoly”).
const RARITY_NAMES = {
  contraband: 'Csempészáru',
  covert: 'Rejtett',
  extraordinary: 'Rendkívüli',
  classified: 'Titkos',
  restricted: 'Korlátozott',
  'mil-spec grade': 'Katonai',
  'mil-spec': 'Katonai',
  'industrial grade': 'Ipari',
  'consumer grade': 'Fogyasztói',
  'base grade': 'Alap',
  'high grade': 'Kiváló',
  remarkable: 'Figyelemre méltó',
  exotic: 'Egzotikus',
};
const WEAPON_TYPES = {
  pistol: 'pisztoly',
  rifle: 'gépkarabély',
  'sniper rifle': 'mesterlövész-puska',
  smg: 'géppisztoly',
  shotgun: 'sörétes puska',
  machinegun: 'géppuska',
  knife: 'kés',
  gloves: 'kesztyű',
  sticker: 'matrica',
  agent: 'ügynök',
  container: 'láda',
};

function describeType(type) {
  const clean = String(type ?? '').replace(/^★\s*/, '').replace(/^(StatTrak™|Souvenir)\s+/, '').trim().toLowerCase();
  if (!clean) return null;
  const rarityKey = Object.keys(RARITY_NAMES).sort((a, b) => b.length - a.length).find((key) => clean.startsWith(key));
  if (!rarityKey) return null;
  const rest = clean.slice(rarityKey.length).trim();
  const kind = WEAPON_TYPES[rest] ?? null;
  return kind ? `${RARITY_NAMES[rarityKey]} ${kind}` : RARITY_NAMES[rarityKey];
}

// A név összevetéshez: kisbetű, „|”, ★ és StatTrak/Souvenir nélkül, egy szóközzel („Desert Eagle Printstream” is egyezik).
function comparable(name) {
  return String(name ?? '')
    .replace(/^(StatTrak™|Souvenir)\s+/, '')
    .replace(/^★\s*/, '')
    .replace(/\s*\(([^)]*)\)\s*$/, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// A Steam piacon a nyeremény adatai: kép, ritkaság (magyarul) és színe, a legolcsóbb sima (nem StatTrak/Souvenir) ajánlat
// centben (USD). Csak a pontosan egyező nevű találatokat fogadjuk el, hogy egy hasonló nevű tárgy ne kerülhessen a kártyára.
// Visszaad: { imageUrl, rarity, color, priceCents } vagy null; memóriában megjegyzi (a sikertelent 1 óráig).
const lookupCache = new Map();
async function lookupPrizeInfo(prize) {
  const name = normalizePrize(prize);
  if (!name) return null;
  const key = comparable(name);
  const cached = lookupCache.get(key);
  if (cached && (cached.info || Date.now() - cached.at < FAILED_LOOKUP_RETRY_MS)) return cached.info;
  let info = null;
  try {
    const query = new URLSearchParams({
      query: name.replace(/\|/g, ' ').replace(/\s+/g, ' '), appid: '730', norender: '1', count: '20', search_descriptions: '0',
    });
    const response = await fetchWithTimeout(`${STEAM_SEARCH_URL}?${query}`, {}, LOOKUP_TIMEOUT_MS, 'Steam piaci keresés');
    if (response.ok) {
      const body = await response.json();
      const matches = (body?.results ?? []).filter((result) => comparable(result?.hash_name) === key);
      const best = matches.find((result) => !/^(StatTrak™|Souvenir)\s/.test(result.hash_name)) ?? matches[0];
      if (best) {
        const description = best.asset_description ?? {};
        const icon = description.icon_url_large || description.icon_url;
        const prices = matches
          .filter((result) => !/^(StatTrak™|Souvenir)\s/.test(result.hash_name))
          .map((result) => Number(result.sell_price))
          .filter((price) => Number.isFinite(price) && price > 0);
        info = {
          imageUrl: icon ? `${STEAM_IMAGE_BASE}${icon}/512fx384f` : null,
          rarity: describeType(description.type),
          color: /^[0-9a-f]{6}$/i.test(description.name_color ?? '') ? `#${description.name_color}` : null,
          priceCents: prices.length ? Math.min(...prices) : null,
        };
      }
    }
  } catch (error) {
    console.warn(`Nyeremény: a nyeremény adatai nem kereshetők a Steamen (${name}): ${error.message}`);
  }
  lookupCache.set(key, { info, at: Date.now() });
  return info;
}

async function lookupSteamImage(prize) {
  return (await lookupPrizeInfo(prize))?.imageUrl ?? null;
}

// Piaci ár szövegként: „kb. 36 $-tól”.
function formatPrice(priceCents) {
  if (!Number.isFinite(priceCents) || priceCents <= 0) return null;
  const dollars = priceCents / 100;
  const text = dollars >= 100
    ? Math.round(dollars).toLocaleString('hu-HU')
    : dollars.toLocaleString('hu-HU', { maximumFractionDigits: dollars >= 10 ? 0 : 2 });
  return `kb. ${text} $-tól`;
}

// A nyeremény képe és dőlése: { image, rotation } vagy null.
// Ha a hívó már lekérte a Steam-adatokat (options.info, akár null), nem keres újra.
async function loadPrizeImage(prize, options = {}) {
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
  const url = 'info' in options ? (options.info?.imageUrl ?? null) : await lookupSteamImage(prize);
  if (!url) return null;
  const image = await loadAvatarImage(url, LOOKUP_TIMEOUT_MS);
  return image ? { image, rotation: isStarItem(prize) ? -0.3 : -0.06 } : null;
}

module.exports = {
  normalizePrize,
  lookupPrizeInfo,
  describeType,
  formatPrice,
  isStarItem,
  prizeLabel,
  loadPrizeImage,
  lookupSteamImage,
};
