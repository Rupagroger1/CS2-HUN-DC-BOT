// GET /api/link/callback?a=<kísérlet> – ide tér vissza a Steam a párosítás belépése után. A választ magával a Steammel
// ellenőriztetjük (lib/steamOpenId.js), és csak a még élő kísérlethez tartozó munkamenetet igazoljuk (egyszer: utána a
// kísérlet törlődik). Az oldal (/parositas) a böngészőfülben megőrzött kóddal kérdezi le az eredményt.
import {
  ATTEMPT_PATTERN,
  ensureLinkSchema,
  hashAttempt,
  isConfigured,
  linkCallbackUrl,
} from '../../../lib/linkApi.js';
import { fetchSteamProfile, verifySteamLogin } from '../../../lib/steamOpenId.js';

function backToPage(origin, fragment) {
  return new Response(null, {
    status: 302,
    headers: { location: `${origin}/parositas#${fragment}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const params = url.searchParams;
  const back = (fragment) => backToPage(url.origin, fragment);
  const attempt = params.get('a') ?? '';
  if (!ATTEMPT_PATTERN.test(attempt)) return back('error=login');
  if (params.get('openid.mode') === 'cancel') return back('error=cancel');
  if (!isConfigured(env)) return back('error=config');

  const db = env.CARD_DB;
  const attemptHash = await hashAttempt(attempt);
  try {
    await ensureLinkSchema(db);
    const row = await db.prepare(
      "SELECT 1 AS found FROM steam_link_sessions WHERE attempt_hash = ?1 AND status = 'pending' AND expires_at > ?2",
    ).bind(attemptHash, Date.now()).first();
    if (!row) return back('error=expired');
  } catch {
    return back('error=storage');
  }

  const verified = await verifySteamLogin(params, linkCallbackUrl(url.origin, attempt));
  if (verified.error) return back(`error=${verified.error}`);
  const profile = await fetchSteamProfile(verified.steamid);
  try {
    const now = Date.now();
    const result = await db.prepare(
      `UPDATE steam_link_sessions SET status = 'verified', steamid = ?1, steam_name = ?2, steam_avatar = ?3,
              attempt_hash = NULL, updated_at = ?4
       WHERE attempt_hash = ?5 AND status = 'pending' AND expires_at > ?4`,
    ).bind(verified.steamid, profile.name, profile.avatar, now, attemptHash).run();
    if (!result?.meta?.changes) return back('error=expired');
  } catch {
    return back('error=storage');
  }
  return back('steam=ok');
}
