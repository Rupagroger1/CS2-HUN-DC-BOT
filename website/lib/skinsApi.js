// A skinválasztó (/skins) végpontjainak közös része. A functions/ mappán kívül van, így nem lesz belőle útvonal.
//
// Belépés: Steam OpenID (a Steam igazolja, hogy kié a fiók; jelszót, e-mailt nem látunk). Utána a böngésző egy saját
// kulcsot kap, és az x-skins-session fejlécben küldi (mint a kártyaszerkesztő): süti nincs, így CSRF sem.
// Az adatbázisban csak a kulcs SHA-256 lenyomata van. A választásokat a játékszerver CS2HUN pluginja kérdezi le
// (/api/skins/loadouts), és írja be a WeaponPaints tábláiba.

export const SESSION_HEADER = 'x-skins-session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const MAX_SESSIONS_PER_PLAYER = 5;
export const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STATE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const STEAM_ID_PATTERN = /^7656119\d{10}$/;
const AVATAR_PATTERN = /^[0-9a-f]{40}$/;

// A WeaponPaints értékei. A „gyári” (alapértelmezett) választás kifejezett érték, mert a játékban a !ws menü
// is így menti, és csak így írja felül a weboldal a játékban korábban választottat.
export const DEFAULT_KNIFE = 'weapon_knife';
const KNIFE_PATTERN = /^weapon_(?:knife|bayonet|knife_[a-z0-9_]{2,40})$/;
const AGENT_PATTERN = /^[a-z0-9_]{1,40}\/[a-z0-9_]{1,60}$/;
const DEFINDEX_KEY = /^[1-9]\d{0,4}$/;
const MAX_SKINS_PER_SIDE = 120;
export const SIDES = ['t', 'ct'];

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

export function isConfigured(env) {
  return Boolean(env.CARD_DB);
}

// A két tábla a kártyaszerkesztő D1-adatbázisában van (migrations/0003_skins.sql). Hogy élesítéskor ne kelljen külön
// lépés, a függvények az első kérésnél maguk is létrehozzák (IF NOT EXISTS: ha már megvan, nem csinál semmit).
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS skin_sessions (token_hash TEXT PRIMARY KEY, steamid TEXT NOT NULL, name TEXT, avatar TEXT,
     created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS skin_sessions_steamid ON skin_sessions (steamid)',
  'CREATE INDEX IF NOT EXISTS skin_sessions_expires ON skin_sessions (expires_at)',
  'CREATE TABLE IF NOT EXISTS skin_selections (steamid TEXT PRIMARY KEY, loadout TEXT NOT NULL, updated_at INTEGER NOT NULL)',
];
let schemaReady = null;

// Futtatópéldányonként egyszer fut le; hiba esetén a következő kérés újrapróbálja.
export function ensureSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A belépés utáni visszatérés helye: csak ezek a helyi oldalak (nyitott átirányítás nem lehet belőle). Más: null (/skins).
const RETURN_PATH = /^\/(?:|kozosseg|1v1|skins|kartya|frissitesek|parancsok|biztonsag|tamogatas|csapattars-keresese|jatekos(?:\/[0-9a-f]{10})?)$/;

export function returnPath(value) {
  return typeof value === 'string' && RETURN_PATH.test(value) && value !== '/skins' ? value : null;
}

// A Steam ide tér vissza (openid.return_to); a callback pontosan ezt várja vissza.
export function callbackUrl(origin, state, to = null) {
  return `${origin}/api/skins/callback?state=${state}${to ? `&to=${encodeURIComponent(to)}` : ''}`;
}

export function isState(value) {
  return typeof value === 'string' && STATE_PATTERN.test(value);
}

export function isSteamId(value) {
  return typeof value === 'string' && STEAM_ID_PATTERN.test(value);
}

export function avatarUrl(hash) {
  return typeof hash === 'string' && AVATAR_PATTERN.test(hash)
    ? `https://avatars.fastly.steamstatic.com/${hash}_medium.jpg`
    : null;
}

export function avatarHash(url) {
  const match = /\/([0-9a-f]{40})(?:_medium|_full)?\.jpg$/.exec(url ?? '');
  return match ? match[1] : null;
}

// A belépett játékos a fejlécben küldött kulcs alapján (lejárt kulccsal nincs belépve).
export async function sessionFrom(request, env) {
  const token = request.headers.get(SESSION_HEADER) ?? '';
  if (!TOKEN_PATTERN.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await env.CARD_DB.prepare(
    'SELECT steamid, name, avatar FROM skin_sessions WHERE token_hash = ?1 AND expires_at > ?2',
  ).bind(hash, Date.now()).first();
  return row ? { ...row, tokenHash: hash } : null;
}

export async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { error: 'too_large' };
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) return { error: 'too_large' };
  try {
    return { data: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: 'invalid_json' };
  }
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// Egy fegyver skinje: p = festés (0: gyári), w = kopás (0–1), s = minta (0–1000), st = StatTrak.
function parseSkin(value) {
  if (!isObject(value)) return null;
  const { p, w = 0, s = 0, st = false } = value;
  if (!isInt(p, 0, 99_999) || typeof w !== 'number' || !(w >= 0 && w <= 1) || !isInt(s, 0, 1000) || typeof st !== 'boolean') {
    return null;
  }
  return { p, w: Math.round(w * 1e6) / 1e6, s, st };
}

// Egy oldal (T vagy CT) választásai. Ami hiányzik, azt a weboldal nem állította: a szerveren a játékban választott marad.
function parseSide(value) {
  if (value === undefined) return {};
  if (!isObject(value)) return null;
  const side = {};
  if (value.skins !== undefined) {
    if (!isObject(value.skins)) return null;
    const entries = Object.entries(value.skins);
    if (entries.length > MAX_SKINS_PER_SIDE) return null;
    side.skins = {};
    for (const [key, raw] of entries) {
      if (!DEFINDEX_KEY.test(key) || Number(key) > 65_535) return null;
      const skin = parseSkin(raw);
      if (!skin) return null;
      side.skins[key] = skin;
    }
  }
  if (value.knife !== undefined) {
    if (typeof value.knife !== 'string' || !KNIFE_PATTERN.test(value.knife)) return null;
    side.knife = value.knife;
  }
  if (value.glove !== undefined) {
    if (!isInt(value.glove, 0, 65_535)) return null;
    side.glove = value.glove;
  }
  if (value.agent !== undefined) {
    if (value.agent !== '' && (typeof value.agent !== 'string' || !AGENT_PATTERN.test(value.agent))) return null;
    side.agent = value.agent;
  }
  for (const key of ['music', 'pin']) {
    if (value[key] !== undefined) {
      if (!isInt(value[key], 0, 65_535)) return null;
      side[key] = value[key];
    }
  }
  return side;
}

// A teljes választás: { t: {...}, ct: {...} }. Hibás vagy ismeretlen szerkezetnél null.
export function parseLoadout(value) {
  if (!isObject(value)) return null;
  if (Object.keys(value).some((key) => !SIDES.includes(key))) return null;
  const loadout = {};
  for (const key of SIDES) {
    const side = parseSide(value[key]);
    if (!side) return null;
    loadout[key] = side;
  }
  return loadout;
}
