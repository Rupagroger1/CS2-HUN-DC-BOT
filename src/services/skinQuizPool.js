// A /skinkvíz árlistája és párválasztása (a tulajdonos kérése, 2026-11-17: „Melyik drágább?” skinkvíz).
//
// Az árak a Steam piac keresőjéből jönnek (ugyanaz a nyilvános, kulcs nélküli végpont, amit a /ár is használ):
// népszerű fegyverskinek, kések és kesztyűk, a legalacsonyabb eladási árral (USD centben; a kereső más pénznemet nem ad).
// A lista 12 óránként, a háttérben frissül, kérésenként 4 másodperc szünettel, hogy a /ár forgalmát ne zavarja; a kész
// lista az app_state táblába kerül (új tábla nélkül), így újraindítás után azonnal megvan. Ha még sosem sikerült
// letölteni (pl. az első indításkor, vagy ha a Steam épp tilt), a csomagban lévő pillanatkép
// (skinQuizSnapshot.json, a scripts/skin-quiz/build-snapshot.js készíti) a tartalék.
const { getJsonState, setJsonState } = require('../database');
const SNAPSHOT = require('./skinQuizSnapshot.json');

const STATE_KEY = 'skinquiz:pool';
const SEARCH_URL = 'https://steamcommunity.com/market/search/render/';
const IMAGE_BASE = 'https://community.akamai.steamstatic.com/economy/image/';
const MARKET_USER_AGENT = process.env.STEAM_MARKET_USER_AGENT
  ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const REFRESH_MS = 12 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
const REQUEST_GAP_MS = 4000;
const RATE_LIMIT_PAUSE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MIN_POOL_SIZE = 60;
const MIN_LISTINGS = 10;
const MIN_PRICE_CENTS = 3;
const PAGE_SIZE = 10;

// Típuscímke a Steam keresőben → hány oldalt (10 tétel) kérünk belőle, népszerűség szerint.
const SOURCES = [
  ['tag_CSGO_Type_Rifle', 6],
  ['tag_CSGO_Type_Pistol', 5],
  ['tag_CSGO_Type_SMG', 3],
  ['tag_CSGO_Type_SniperRifle', 3],
  ['tag_CSGO_Type_Shotgun', 2],
  ['tag_CSGO_Type_Machinegun', 1],
  ['tag_CSGO_Type_Knife', 4],
  ['tag_Type_Hands', 2],
];

// Nehézség a sorozat hossza szerint: a két ár aránya ebbe a sávba esik. Eleinte jól elkülönülő árak, később egyre
// közelebbiek.
function difficultyFor(streak) {
  if (streak < 3) return { min: 1.5, max: 4 };
  if (streak < 7) return { min: 1.25, max: 2.5 };
  if (streak < 12) return { min: 1.12, max: 1.8 };
  return { min: 1.06, max: 1.4 };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Egy keresőtalálatból a kvíz tétele, vagy null, ha nem használható (nem skin, túl ritka, nincs ára vagy képe).
function toItem(result) {
  const name = typeof result?.hash_name === 'string' ? result.hash_name.trim() : '';
  const price = Number(result?.sell_price);
  const listings = Number(result?.sell_listings);
  const icon = result?.asset_description?.icon_url;
  const type = result?.asset_description?.type ?? '';
  if (!name.includes(' | ') || !icon || typeof icon !== 'string') return null;
  if (!Number.isInteger(price) || price < MIN_PRICE_CENTS) return null;
  if (!Number.isFinite(listings) || listings < MIN_LISTINGS) return null;
  return { name, price, type: String(type), icon };
}

async function fetchSearchPage(tag, start) {
  const url = `${SEARCH_URL}?appid=730&norender=1&count=${PAGE_SIZE}&start=${start}`
    + `&sort_column=popular&sort_dir=desc&category_730_Type%5B%5D=${encodeURIComponent(tag)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': MARKET_USER_AGENT },
    });
    if (!response.ok) {
      const error = new Error(`Steam piactér: HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    if (!(data?.success === true || data?.success === 1) || !Array.isArray(data.results)) return [];
    return data.results;
  } finally {
    clearTimeout(timer);
  }
}

// A teljes lista letöltése. Hibás oldalt kihagy; 429-nél egyszer kivár egy percet; ha a hibák elszaporodnak, abbahagyja.
async function fetchPool({ fetchPage = fetchSearchPage, gapMs = REQUEST_GAP_MS, pause = sleep } = {}) {
  const items = new Map();
  let failures = 0;
  let pausedForRateLimit = false;
  let first = true;
  for (const [tag, pages] of SOURCES) {
    for (let page = 0; page < pages; page += 1) {
      if (failures >= 5) break;
      if (!first) await pause(gapMs); // eslint-disable-line no-await-in-loop
      first = false;
      try {
        const results = await fetchPage(tag, page * PAGE_SIZE); // eslint-disable-line no-await-in-loop
        for (const result of results) {
          const item = toItem(result);
          if (item && !items.has(item.name)) items.set(item.name, item);
        }
      } catch (error) {
        failures += 1;
        if (error?.status === 429 && !pausedForRateLimit) {
          pausedForRateLimit = true;
          await pause(RATE_LIMIT_PAUSE_MS); // eslint-disable-line no-await-in-loop
        }
      }
    }
  }
  return [...items.values()];
}

function isValidPool(value) {
  return Boolean(value && Number.isFinite(value.fetchedAt) && Array.isArray(value.items) && value.items.length >= MIN_POOL_SIZE);
}

let pool = null;
let loading = null;
let refreshing = null;
let lastAttemptAt = 0;

async function refreshPool(options) {
  lastAttemptAt = Date.now();
  try {
    const items = await fetchPool(options);
    if (items.length < MIN_POOL_SIZE) {
      console.warn(`Skinkvíz: az árlista frissítése kevés tételt hozott (${items.length}), a régi marad.`);
      return false;
    }
    pool = { fetchedAt: Date.now(), items, source: 'steam' };
    await setJsonState(STATE_KEY, pool).catch((error) => {
      console.warn(`Skinkvíz: az árlista nem menthető (${error.message}).`);
    });
    return true;
  } catch (error) {
    console.warn(`Skinkvíz: az árlista frissítése nem sikerült (${error.message}).`);
    return false;
  }
}

async function loadPool() {
  try {
    const saved = await getJsonState(STATE_KEY);
    if (isValidPool(saved)) return { ...saved, source: saved.source ?? 'steam' };
  } catch (error) {
    console.warn(`Skinkvíz: a mentett árlista nem olvasható (${error.message}).`);
  }
  return { fetchedAt: SNAPSHOT.fetchedAt, items: SNAPSHOT.items, source: 'snapshot' };
}

// Az aktuális lista (azonnal); ha elavult, a háttérben frissül.
async function getPool() {
  if (!pool) {
    if (!loading) loading = loadPool().then((loaded) => { pool = pool ?? loaded; }).finally(() => { loading = null; });
    await loading;
  }
  const stale = Date.now() - pool.fetchedAt > REFRESH_MS;
  if (stale && !refreshing && Date.now() - lastAttemptAt > RETRY_AFTER_FAILURE_MS) {
    refreshing = refreshPool().finally(() => { refreshing = null; });
  }
  return pool;
}

// „StatTrak™ AK-47 | Redline (Field-Tested)” → „ak-47 | redline”: ugyanannak a skinnek a változatai ne kerüljenek egy párba.
function baseName(name) {
  return name
    .replace(/^★\s*/, '')
    .replace(/^(StatTrak™|Souvenir)\s*/i, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim()
    .toLowerCase();
}

function ratioOf(a, b) {
  return Math.max(a.price, b.price) / Math.min(a.price, b.price);
}

// Két tétel a sorozat nehézségének megfelelő árkülönbséggel, véletlen sorrendben. Az utóbbi körök tételeit (recent)
// lehetőleg kerüli.
function pickPair(items, streak, { random = Math.random, recent = new Set() } = {}) {
  if (!Array.isArray(items) || items.length < 2) return null;
  const { min, max } = difficultyFor(streak);
  const fresh = items.filter((item) => !recent.has(item.name));
  const source = fresh.length >= 20 ? fresh : items;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const a = source[Math.floor(random() * source.length)];
    const base = baseName(a.name);
    const candidates = source.filter((b) => b !== a && baseName(b.name) !== base && ratioOf(a, b) >= min && ratioOf(a, b) <= max);
    if (candidates.length) {
      const b = candidates[Math.floor(random() * candidates.length)];
      return random() < 0.5 ? { left: a, right: b } : { left: b, right: a };
    }
  }
  // Tartalék: bármely két különböző árú tétel.
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const a = items[Math.floor(random() * items.length)];
    const b = items[Math.floor(random() * items.length)];
    if (a !== b && a.price !== b.price) return { left: a, right: b };
  }
  return null;
}

function imageUrl(item, size = '360fx360f') {
  return item?.icon ? `${IMAGE_BASE}${item.icon}/${size}` : null;
}

function formatUsd(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function resetForTests() {
  pool = null;
  loading = null;
  refreshing = null;
  lastAttemptAt = 0;
}

module.exports = {
  STATE_KEY,
  SOURCES,
  REFRESH_MS,
  difficultyFor,
  toItem,
  fetchPool,
  refreshPool,
  getPool,
  baseName,
  pickPair,
  imageUrl,
  formatUsd,
  resetForTests,
};
