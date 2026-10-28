// GET /api/skins/callback – ide tér vissza a Steam a belépés után. A Steamtől kapott választ magával a Steammel
// ellenőriztetjük (check_authentication), csak utána hiszünk a SteamID-nek. Siker esetén új munkamenet-kulcs, amely a
// címsor # utáni részében jut el az oldalhoz (a # utáni rész nem kerül szerverre, naplóba, Referer fejlécbe).
import {
  MAX_SESSIONS_PER_PLAYER,
  SESSION_TTL_MS,
  STEAM_OPENID,
  avatarHash,
  ensureSchema,
  isConfigured,
  isState,
  newToken,
  sha256Hex,
} from '../../../lib/skinsApi.js';

const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;
const STEAM_TIMEOUT_MS = 8000;
const PROFILE_TIMEOUT_MS = 2500;
const MAX_NAME_LENGTH = 64;

function backToPage(origin, fragment) {
  return new Response(null, {
    status: 302,
    headers: { location: `${origin}/skins#${fragment}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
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
  if (!isState(state)) return backToPage(url.origin, 'error=state');
  if (params.get('openid.mode') === 'cancel') return backToPage(url.origin, 'error=cancel');
  if (!isConfigured(env)) return backToPage(url.origin, 'error=config');

  const claimed = CLAIMED_ID.exec(params.get('openid.claimed_id') ?? '');
  const wellFormed = claimed
    && params.get('openid.mode') === 'id_res'
    && params.get('openid.op_endpoint') === STEAM_OPENID
    && params.get('openid.identity') === params.get('openid.claimed_id')
    && params.get('openid.return_to') === `${url.origin}/api/skins/callback?state=${state}`;
  if (!wellFormed) return backToPage(url.origin, 'error=login');
  if (!(await verifyWithSteam(params))) return backToPage(url.origin, 'error=steam');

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
    return backToPage(url.origin, 'error=storage');
  }
  return backToPage(url.origin, `login=${token}&state=${state}`);
}
