// Az élő adat, a játékosprofilok, a profilkártya-képek, a Discord-kattintások és a profilból kért rangkártya-szerkesztő
// közös része (a functions/ mappán kívül van, így nem lesz belőle útvonal).
//
// Minden a rangkártya-szerkesztő D1-adatbázisában (CARD_DB) van, öt új táblában (a tulajdonos jóváhagyásával,
// 2026. november; migrations/0004_live_profiles.sql). A függvények az első kérésnél maguk is létrehozzák őket
// (ensureSchema), így élesítéskor nem kell külön lépés. A bot MySQL-adatbázisa a netre továbbra sem kerül ki: a
// weboldal csak azt látja, amit a bot ide feltölt.
//  - site_live: az élő adat (a bot 30 mp-enként: online, hangban, az aréna állapota, a friss párbajok) és a profilok
//    helyezései (egy-egy sor); a játékosok párbajnaplója (duels:<slug>:<nap>, játékosonként és naponként egy sor;
//    functions/api/arena/duels.js).
//  - arena_profiles: játékosonként a profil (slug → JSON). A címben a slug van, nem a SteamID (azt nem tesszük ki).
//  - arena_cards: a profil megosztási képe (JPEG, base64), a bot rajzolja.
//  - discord_clicks: naponta és forrásonként a /discord link kattintásai.
//  - card_requests: a profilból kért rangkártya-szerkesztő (a bot a linket a Discordon, privát üzenetben küldi).

export { isBot, json, readJson } from './cardApi.js';

export const SLUG_PATTERN = /^[0-9a-f]{10}$/;
export const STEAM_ID_PATTERN = /^7656119\d{10}$/;
const SOURCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
// A profilból kért szerkesztő: egy játékos ennyi időnként kérhet, és ennyi ideig vár a bot válaszára.
export const CARD_REQUEST_GAP_MS = 2 * 60_000;
export const CARD_REQUEST_TTL_MS = 10 * 60_000;
export const CARD_REQUEST_STATUSES = ['pending', 'sent', 'unlinked', 'ambiguous', 'dm_closed', 'error', 'expired'];

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS site_live (key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS arena_profiles (slug TEXT PRIMARY KEY, steamid TEXT NOT NULL, body TEXT NOT NULL,
     updated_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS arena_profiles_steamid ON arena_profiles (steamid)',
  'CREATE TABLE IF NOT EXISTS arena_cards (slug TEXT PRIMARY KEY, version TEXT NOT NULL, image TEXT NOT NULL, updated_at INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS discord_clicks (day TEXT NOT NULL, source TEXT NOT NULL, count INTEGER NOT NULL,
     PRIMARY KEY (day, source))`,
  `CREATE TABLE IF NOT EXISTS card_requests (request_id TEXT PRIMARY KEY, steamid TEXT NOT NULL, status TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS card_requests_status ON card_requests (status, created_at)',
  'CREATE INDEX IF NOT EXISTS card_requests_steamid ON card_requests (steamid, created_at)',
];
let schemaReady = null;

// Futtatópéldányonként egyszer fut le; hiba esetén a következő kérés újrapróbálja.
export function ensureArenaSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export function hasDb(env) {
  return Boolean(env.CARD_DB);
}

export function isSlug(value) {
  return typeof value === 'string' && SLUG_PATTERN.test(value);
}

export function isSteamId(value) {
  return typeof value === 'string' && STEAM_ID_PATTERN.test(value);
}

// A Discord-link forrása (?src=…): rövid, kisbetűs azonosító; ami nem ilyen, „other”, ami hiányzik, „direct”.
export function clickSource(value) {
  if (value === null || value === undefined || value === '') return 'direct';
  const text = String(value).toLowerCase();
  return SOURCE_PATTERN.test(text) ? text : 'other';
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' });

// A nap (magyar idő szerint), pl. „2026-11-06”.
export function budapestDay(timestamp = Date.now()) {
  return dayFormat.format(new Date(timestamp));
}

// A párbajnapló sorai a site_live táblában: „duels:<slug>:<UTC-nap sorszáma>”. A „;” közvetlenül a „:” után következik, így
// egy tartomány az egész napló, vagy egy játékosé.
export const duelKey = (slug, day) => `duels:${slug}:${day}`;
export const DUEL_KEYS = "key >= 'duels:' AND key < 'duels;'";

export function dropDuels(db, slugs) {
  return db.prepare(`DELETE FROM site_live WHERE ${DUEL_KEYS} AND substr(key, 7, 10) IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(slugs));
}

export async function readLive(db, key) {
  const row = await db.prepare('SELECT body, updated_at AS updatedAt FROM site_live WHERE key = ?1').bind(key).first();
  if (!row) return null;
  try {
    return JSON.parse(row.body);
  } catch {
    return null;
  }
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;

// Ennél régebbi élő adatot nem fésülünk bele (pl. a bot leállt): ilyenkor a pillanatkép számai maradnak.
const LIVE_MAX_AGE_MS = 10 * 60_000;
// Az élő adat 1v1-mezői (a toplista – top – a pillanatképből jön).
// A mapLabel a pálya olvasható neve (pl. „Forgotten Yard”): a pályával együtt frissül.
const ARENA_LIVE_FIELDS = ['address', 'state', 'name', 'map', 'mapLabel', 'players', 'maxPlayers', 'checkedAt', 'lastOnlineAt'];
// Csak az élő adatban lévő mezők (2026-12-07): kik vannak most az arénákban (roster) és a párbajok száma (activity). Ezek
// a friss élő adatból mindig átkerülnek, akkor is, ha a pillanatkép épp frissebb (különben a pillanatkép feltöltése után
// fél percig eltűnnének).
const ARENA_LIVE_ONLY_FIELDS = ['roster', 'activity'];

// A pillanatkép és az élő adat összefésülése: az élő adat frissebb számai felülírják a pillanatképéit.
export function mergeLive(snapshot, live, now = Date.now()) {
  if (!live || typeof live.generatedAt !== 'number' || now - live.generatedAt > LIVE_MAX_AGE_MS) return snapshot;
  const base = snapshot && !snapshot.empty ? snapshot : { v: 1, generatedAt: live.generatedAt, stats: {}, topLevels: [], arena: null };
  const merged = { ...base, stats: { ...(base.stats ?? {}) }, liveAt: live.generatedAt };
  if (live.generatedAt > (base.generatedAt ?? 0)) {
    for (const key of ['online', 'voiceNow', 'voiceRooms']) {
      if (typeof live.stats?.[key] === 'number') merged.stats[key] = live.stats[key];
    }
    // A hangban lévők csatornacsoportonként (Community oldal), a voiceNow-val együtt frissül.
    if (Array.isArray(live.stats?.voiceGroups)) merged.stats.voiceGroups = live.stats.voiceGroups;
    if (live.arena === null) {
      merged.arena = null;
    } else if (live.arena && typeof live.arena === 'object') {
      const arena = { ...(base.arena ?? {}), top: base.arena?.top ?? [] };
      for (const key of ARENA_LIVE_FIELDS) if (key in live.arena) arena[key] = live.arena[key];
      // Ha az élő adatban új pálya van olvasható név nélkül, a pillanatkép régi pályájának neve ne maradjon mellette.
      if ('map' in live.arena && !('mapLabel' in live.arena)) delete arena.mapLabel;
      merged.arena = arena;
    }
    merged.generatedAt = live.generatedAt;
  }
  if (merged.arena && live.arena && typeof live.arena === 'object') {
    merged.arena = { ...merged.arena };
    for (const key of ARENA_LIVE_ONLY_FIELDS) if (key in live.arena) merged.arena[key] = live.arena[key];
  }
  if (Array.isArray(live.feed)) merged.feed = live.feed;
  // Az élő csapatkeresések csak friss élő adatból (fent: a régi élő adat nem kerül ide), így a lezárt keresés nem marad kint.
  if (Array.isArray(live.lfg)) merged.lfg = live.lfg;
  return merged;
}


// --- A játékosprofil oldala (cs2hun.hu/jatekos/<slug>) -------------------------------------------------------------
// A public/jatekos.html a sablon (magában a „Játékosprofilok” kezdőoldal); a functions/jatekos/[slug].js ebbe írja be a
// játékos nevét, a megosztási címkéket és a profil adatait (a main data-profile attribútumába; a CSP miatt nincs
// beágyazott szkript, a public/player.js innen olvassa). Itt van, hogy Node-ban is próbálható legyen.

const ORIGIN = 'https://cs2hun.hu';
// Ugyanaz, mint a public/_headers CSP-je (a website-check figyeli): a függvények válaszaira a _headers nem vonatkozik.
export const FALLBACK_CSP = "default-src 'self'; img-src 'self' https://cdn.discordapp.com https://raw.githubusercontent.com https://avatars.fastly.steamstatic.com https://*.google-analytics.com https://*.googletagmanager.com data:; style-src 'self'; font-src 'self'; script-src 'self' https://static.cloudflareinsights.com https://*.googletagmanager.com; connect-src 'self' https://cloudflareinsights.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'";


function setMeta(html, attr, key, value) {
  const pattern = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(">)`);
  return html.replace(pattern, (_, open, close) => `${open}${escapeHtml(value)}${close}`);
}

function formatThousands(value) {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function renderProfilePage(template, { slug, profile, rank = null, total = null, cardVersion = null }) {
  const name = String(profile.name ?? 'Játékos').slice(0, 64);
  const elo = Number(profile.elo) || 0;
  const place = rank ? `#${rank}${total ? ` / ${total}` : ''} a toplistán` : 'még nincs a toplistán';
  const title = `${name} – ${formatThousands(elo)} ELO · CS2 HUN | 1v1 Aréna`;
  const description = `${name} a CS2 HUN | 1v1 Aréna szerveren: ${formatThousands(elo)} ELO, ${place}. ELO-görbe és a legutóbbi párbajok.`;
  const url = `${ORIGIN}/jatekos/${slug}`;
  const image = cardVersion ? `${ORIGIN}/og/jatekos/${slug}.jpg?v=${encodeURIComponent(cardVersion)}` : `${ORIGIN}/img/og-1v1-10.jpg`;
  const alt = `${name} profilkártyája – CS2 HUN | 1v1 Aréna`;
  const data = { ...profile, slug, rank, total, card: cardVersion };
  // A csere mindenhol függvény: szövegként a névben álló „$&”, „$'” vagy „$$” különleges jel lenne, és elrontaná a lapot.
  let html = template.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  html = setMeta(html, 'name', 'description', description);
  html = html.replace('<link rel="canonical" href="https://cs2hun.hu/jatekos">', `<link rel="canonical" href="${escapeHtml(url)}">`);
  for (const [key, value] of [['og:url', url], ['og:title', `${name} · CS2 HUN | 1v1 Aréna`], ['og:description', description],
    ['og:image', image], ['og:image:alt', alt]]) {
    html = setMeta(html, 'property', key, value);
  }
  if (cardVersion) {
    html = setMeta(html, 'property', 'og:image:type', 'image/jpeg');
    html = setMeta(html, 'property', 'og:image:width', '1200');
    html = setMeta(html, 'property', 'og:image:height', '630');
  }
  for (const [key, value] of [['twitter:title', `${name} · CS2 HUN | 1v1 Aréna`], ['twitter:description', description],
    ['twitter:image', image], ['twitter:image:alt', alt]]) {
    html = setMeta(html, 'name', key, value);
  }
  html = html.replace('data-profile=""', () => `data-profile="${escapeHtml(JSON.stringify(data))}"`);
  html = html.replace(/(<h1 [^>]*data-p-name>)[^<]*(<\/h1>)/, (_, open, close) => `${open}${escapeHtml(name)}${close}`);
  return html;
}

export function renderMissingPage(template) {
  return template
    .replace(/<title>[^<]*<\/title>/, '<title>Nincs ilyen játékos – CS2 HUN | 1v1 Aréna</title>')
    .replace('data-profile=""', 'data-profile="missing"');
}
