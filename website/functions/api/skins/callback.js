// GET /api/skins/callback – ide tér vissza a Steam a belépés után. A Steamtől kapott választ magával a Steammel
// ellenőriztetjük (check_authentication), csak utána hiszünk a SteamID-nek. Siker esetén új munkamenet-kulcs, amely a
// címsor # utáni részében jut el az oldalhoz (a # utáni rész nem kerül szerverre, naplóba, Referer fejlécbe).
import {
  MAX_SESSIONS_PER_PLAYER,
  SESSION_TTL_MS,
  STEAM_OPENID,
  avatarHash,
  callbackUrl,
  ensureSchema,
  isConfigured,
  isState,
  newToken,
  returnPath,
  sha256Hex,
} from '../../../lib/skinsApi.js';

const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;
// Ezeknek a mezőknek a Steam aláírása alatt kell lenniük (különben a nem aláírt mezőt bárki átírhatná).
const MUST_BE_SIGNED = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'];
// A Steam válasza ennyi ideig használható fel: egy kiszivárgott visszatérési linkkel később nem lehet belépni.
const MAX_NONCE_AGE_MS = 5 * 60_000;
const STEAM_TIMEOUT_MS = 8000;
const PROFILE_TIMEOUT_MS = 2500;
const MAX_NAME_LENGTH = 64;

// A response_nonce az OpenID szerint a kiállítás idejével kezdődik (pl. „2026-10-28T10:00:00Z…”).
function freshNonce(nonce) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(nonce ?? '');
  const issued = match ? Date.parse(match[1]) : NaN;
  const age = Date.now() - issued;
  return Number.isFinite(issued) && age <= MAX_NONCE_AGE_MS && age >= -60_000;
}

function backToPage(origin, fragment, to = null) {
  return new Response(null, {
    status: 302,
    headers: { location: `${origin}${to ?? '/skins'}#${fragment}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}

async function verifyWithSteam(params) {
  const body = new URLSearchParams();
  for (const [key, value] of params) {
    if (key.startsWith('openid.')) body.set(key, value);
  }
  body.set('openid.mode', 'check_authentication');
  try {
    const response = await fetch(STEAM_OPENID, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
    });
    return response.ok && /(?:^|\n)is_valid:true(?:\n|$)/.test(await response.text());
  } catch {
    return false;
  }
}

function xmlField(xml, tag) {
  const match = new RegExp(`<${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</${tag}>`).exec(xml);
  return match ? (match[1] ?? match[2] ?? '') : '';
}

// A név és a profilkép a nyilvános Steam-profilból (kulcs nélkül). Ha a Steam lassú vagy a profil privát, név nélkül
// lépünk be: az oldal ilyenkor a SteamID-t mutatja.
async function fetchProfile(steamid) {
  try {
    const response = await fetch(`https://steamcommunity.com/profiles/${steamid}/?xml=1`, {
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
    if (!response.ok) return { name: null, avatar: null };
    const xml = (await response.text()).slice(0, 64 * 1024);
    // eslint-disable-next-line no-control-regex
    const name = xmlField(xml, 'steamID').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME_LENGTH);
    return { name: name || null, avatar: avatarHash(xmlField(xml, 'avatarMedium').trim()) };
  } catch {
    return { name: null, avatar: null };
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const params = url.searchParams;
  const state = params.get('state');
  const to = returnPath(params.get('to'));
  const back = (fragment) => backToPage(url.origin, fragment, to);
  if (!isState(state)) return back('error=state');
  if (params.get('openid.mode') === 'cancel') return back('error=cancel');
  if (!isConfigured(env)) return back('error=config');

  const claimed = CLAIMED_ID.exec(params.get('openid.claimed_id') ?? '');
  const wellFormed = claimed
    && params.get('openid.mode') === 'id_res'
    && params.get('openid.op_endpoint') === STEAM_OPENID
    && params.get('openid.identity') === params.get('openid.claimed_id')
    && params.get('openid.return_to') === callbackUrl(url.origin, state, to)
    && MUST_BE_SIGNED.every((field) => (params.get('openid.signed') ?? '').split(',').includes(field));
  if (!wellFormed) return back('error=login');
  if (!freshNonce(params.get('openid.response_nonce'))) return back('error=expired');
  if (!(await verifyWithSteam(params))) return back('error=steam');

  const steamid = claimed[1];
  const [profile, token] = [await fetchProfile(steamid), newToken()];
  const now = Date.now();
  const db = env.CARD_DB;
  try {
    await ensureSchema(db);
    // A lejárt munkamenetek törlődnek, és egy játékosnak legfeljebb MAX_SESSIONS_PER_PLAYER eszközön lehet élő belépése.
    await db.batch([
      db.prepare('DELETE FROM skin_sessions WHERE expires_at < ?1').bind(now),
      db.prepare(
        `DELETE FROM skin_sessions WHERE steamid = ?1 AND token_hash NOT IN
           (SELECT token_hash FROM skin_sessions WHERE steamid = ?1 ORDER BY created_at DESC LIMIT ?2)`,
      ).bind(steamid, MAX_SESSIONS_PER_PLAYER - 1),
      db.prepare(
        `INSERT INTO skin_sessions (token_hash, steamid, name, avatar, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
      ).bind(await sha256Hex(token), steamid, profile.name, profile.avatar, now, now + SESSION_TTL_MS),
    ]);
  } catch {
    return back('error=storage');
  }
  return back(`login=${token}&state=${state}`);
}
