// GET /api/arena/players – a játékoskereső (cs2hun.hu/jatekos) listája: minden játékosprofil neve, helyezése, ELO-ja és
// VIP-jelzése, helyezés szerint. SteamID és a profil többi adata nincs benne (az a profil oldalán van). A profilokat a bot
// tölti fel (/api/arena/profiles); a rejtett tagoknak nincs profiljuk, így itt sincsenek.
//
// Terhelés: a lista a böngészőben és a peremhálózaton 5 percig gyorsítótárazott (adatközpontonként 5 percenként egy D1-
// olvasás), és csak akkor kéri le az oldal, amikor a látogató a keresőbe kattint. A profilok törzséből csak a négy mezőt
// olvassuk ki (json_extract), így a válasz kicsi, és a függvény processzorideje is.
import { ensureArenaSchema, hasDb, isSlug, json, readLive } from '../../../lib/arenaApi.js';

const CACHE_SECONDS = 300;
const MAX_PLAYERS = 2000;
const MAX_NAME = 40;

export async function onRequestGet({ request, env, waitUntil }) {
  if (!hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(new URL('/api/arena/players', request.url).toString());
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached;

  let rows;
  let ranks;
  try {
    await ensureArenaSchema(env.CARD_DB);
    const db = env.CARD_DB;
    [rows, ranks] = await Promise.all([
      db.prepare(
        `SELECT slug, json_extract(body, '$.name') AS name, json_extract(body, '$.elo') AS elo, json_extract(body, '$.vip') AS vip
         FROM arena_profiles LIMIT ?1`,
      ).bind(MAX_PLAYERS).all(),
      readLive(db, 'arena_ranks'),
    ]);
  } catch {
    return json({ ok: false, error: 'unavailable' }, 503);
  }
  const rankOf = ranks?.ranks && typeof ranks.ranks === 'object' ? ranks.ranks : {};
  const players = (rows?.results ?? [])
    .filter((row) => isSlug(row.slug) && typeof row.name === 'string' && row.name.trim() && Number.isFinite(row.elo))
    .map((row) => {
      const rank = Number.isInteger(rankOf[row.slug]) && rankOf[row.slug] > 0 ? rankOf[row.slug] : null;
      // A json_extract a JSON true-t 1-ként adja.
      return { slug: row.slug, name: row.name.trim().slice(0, MAX_NAME), elo: Math.round(row.elo), rank, vip: row.vip === 1 || row.vip === true };
    })
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.elo - a.elo || a.name.localeCompare(b.name, 'hu'));
  const response = new Response(JSON.stringify({ ok: true, total: players.length, players }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
    },
  });
  if (cache) waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
