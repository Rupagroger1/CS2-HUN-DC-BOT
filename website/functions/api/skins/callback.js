// GET /api/skins/callback – ide tér vissza a Steam a belépés után. A Steamtől kapott választ magával a Steammel
// ellenőriztetjük (check_authentication), csak utána hiszünk a SteamID-nek. Siker esetén új munkamenet-kulcs, amely a
// címsor # utáni részében jut el az oldalhoz (a # utáni rész nem kerül szerverre, naplóba, Referer fejlécbe).
import {
  MAX_SESSIONS_PER_PLAYER,
  SESSION_TTL_MS,
  callbackUrl,
  ensureSchema,
  isConfigured,
  isState,
  newToken,
  returnPath,
  sha256Hex,
} from '../../../lib/skinsApi.js';
import { fetchSteamProfile, verifySteamLogin } from '../../../lib/steamOpenId.js';

function backToPage(origin, fragment, to = null) {
  return new Response(null, {
    status: 302,
    headers: { location: `${origin}${to ?? '/skins'}#${fragment}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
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

  const verified = await verifySteamLogin(params, callbackUrl(url.origin, state, to));
  if (verified.error) return back(`error=${verified.error}`);

  const { steamid } = verified;
  const [profile, token] = [await fetchSteamProfile(steamid), newToken()];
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
