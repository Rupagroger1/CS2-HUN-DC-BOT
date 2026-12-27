// GET /api/arena/profile?slug=<slug> – egy játékos profiljának adatai JSON-ban (az 1v1 oldal játékos-lenyílójához, 2026-12-07):
// ugyanaz, amit a profiloldal (/jatekos/<slug>) mutat, a helyezéssel. A steam mező a
// játékos SteamID-je, a Steam-profil linkjéhez (2026-12-27, a tulajdonos döntése).
//
// Terhelés: csak akkor kéri az oldal, amikor a látogató egy játékosra kattint; a válasz a böngészőben és a peremhálózaton
// 2 percig gyorsítótárazott (a bot a profilokat 5 percenként frissíti), így egy népszerű játékos sem jelent több D1-olvasást.
import { ensureArenaSchema, hasDb, isSlug, json, readLive } from '../../../lib/arenaApi.js';

const CACHE_SECONDS = 120;

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') ?? '';
  if (!isSlug(slug)) return json({ ok: false, error: 'invalid_slug' }, 400);
  if (!hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(new URL(`/api/arena/profile?slug=${slug}`, request.url).toString());
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached;

  let row;
  let ranks;
  try {
    await ensureArenaSchema(env.CARD_DB);
    [row, ranks] = await Promise.all([
      env.CARD_DB.prepare('SELECT body FROM arena_profiles WHERE slug = ?1').bind(slug).first(),
      readLive(env.CARD_DB, 'arena_ranks'),
    ]);
  } catch {
    return json({ ok: false, error: 'unavailable' }, 503);
  }
  let profile = null;
  try {
    profile = row ? JSON.parse(row.body) : null;
  } catch {
    profile = null;
  }
  const status = profile ? 200 : 404;
  const body = profile
    ? { ok: true, slug, rank: ranks?.ranks?.[slug] ?? null, total: ranks?.total ?? null, profile }
    : { ok: false, error: 'not_found' };
  const response = new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': `public, max-age=${status === 200 ? CACHE_SECONDS : 60}`,
    },
  });
  if (cache) waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
