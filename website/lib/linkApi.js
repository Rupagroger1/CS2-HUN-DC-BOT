// A Discord–Steam párosítás (/parositas, a bot /párosítás parancsa) végpontjainak közös része. A functions/ mappán
// kívül van, így nem lesz belőle útvonal.
//
// A folyamat:
//  1. A bot (Bearer SYNC_TOKEN) munkamenetet nyit: egy véletlen kód lenyomata, a Discord-tag azonosítója, neve és
//     profilképe (/api/link/session POST). A tag a kódot a linkben kapja (…/parositas#<kód>), privát Discord-üzenetben.
//  2. Az oldal a kóddal (x-link-code fejléc) lekéri, kit köt össze (GET), és a „Bejelentkezés Steammel” gombra egy
//     belépési kísérletet indít (/api/link/start): ez egy új, egyszer használható azonosítót kap, és csak ez kerül a
//     Steam visszatérési címébe, maga a kód nem hagyja el a böngészőt.
//  3. A Steam visszatér (/api/link/callback): a belépést magával a Steammel ellenőriztetjük, és a munkamenet
//     „verified” lesz a SteamID-vel. A bot ezt lekérdezi (/api/link/poll), elmenti az összekötést a saját adatbázisába,
//     és visszaírja az eredményt (/api/link/result: linked / failed); az oldal ezt mutatja.
// Az adatbázisban (D1) a kódnak és a kísérletnek csak a SHA-256 lenyomata van. Egy munkamenet legfeljebb 15 percig él,
// utána (a bot feldolgozási türelmi ideje után) törlődik; egy tag új párosítása az előzőt érvényteleníti.
// A tábla: migrations/0005_steam_link.sql (a tulajdonos jóváhagyásával, 2026-11-18).

import { sha256Hex } from './skinsApi.js';

export const CODE_HEADER = 'x-link-code';
export const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const USER_ID_PATTERN = /^\d{5,25}$/;
const DISCORD_AVATAR = /^https:\/\/cdn\.discordapp\.com\/[A-Za-z0-9_./?=&-]{1,200}$/;
export const MAX_TTL_MS = 15 * 60_000;
// A lejárat előtt (az utolsó pillanatban) igazolt párosítást a bot még ennyi ideig feldolgozhatja.
export const PROCESS_GRACE_MS = 5 * 60_000;
// A lezárt vagy lejárt munkamenetek ennyi idő után törlődnek (addig az oldal még megmutatja az eredményt).
export const CLEANUP_AFTER_MS = 15 * 60_000;
export const MAX_NAME_LENGTH = 64;
export const MAX_MESSAGE_LENGTH = 300;
export const STATUSES = ['pending', 'verified', 'linked', 'failed'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS steam_link_sessions (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
     discord_name TEXT NOT NULL, discord_avatar TEXT, status TEXT NOT NULL, attempt_hash TEXT, steamid TEXT,
     steam_name TEXT, steam_avatar TEXT, message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS steam_link_sessions_user ON steam_link_sessions (user_id)',
  'CREATE INDEX IF NOT EXISTS steam_link_sessions_attempt ON steam_link_sessions (attempt_hash)',
  'CREATE INDEX IF NOT EXISTS steam_link_sessions_status ON steam_link_sessions (status, expires_at)',
];
let schemaReady = null;

// Hogy élesítéskor ne kelljen külön lépés, az első kérés maga hozza létre (IF NOT EXISTS). Futtatópéldányonként egyszer
// fut le; hiba esetén a következő kérés újrapróbálja.
export function ensureLinkSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export function isConfigured(env) {
  return Boolean(env.SYNC_TOKEN && env.CARD_DB);
}

export function isUserId(value) {
  return typeof value === 'string' && USER_ID_PATTERN.test(value);
}

export function isCodeHash(value) {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

export function codeFrom(request) {
  const code = request.headers.get(CODE_HEADER) ?? '';
  return CODE_PATTERN.test(code) ? code : null;
}

export const hashCode = (code) => sha256Hex(`link:${code}`);
export const hashAttempt = (attempt) => sha256Hex(`attempt:${attempt}`);

// Megjeleníthető, rövid, vezérlőkarakter nélküli szöveg (a név a bottól jön, de a weboldal csak szövegként írja ki).
export function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, max);
  return text || null;
}

export function cleanDiscordAvatar(value) {
  return typeof value === 'string' && DISCORD_AVATAR.test(value) ? value : null;
}

export function newAttempt() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A Steam ide tér vissza (openid.return_to); a callback pontosan ezt várja vissza.
export function linkCallbackUrl(origin, attempt) {
  return `${origin}/api/link/callback?a=${attempt}`;
}
