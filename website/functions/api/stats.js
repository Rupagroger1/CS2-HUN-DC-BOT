// GET /api/stats – a bot legutóbbi pillanatképe a KV-ból (taglétszám, toplisták, 5 percenként), összefésülve az élő
// adattal a D1-ből (online, hangban, az 1v1 szerver állapota és a friss párbajok, 30 mp-enként; /api/live).
// A válasz 20 mp-ig a böngészőben és a peremen is gyorsítótárazott (egy KV- és egy D1-olvasás 20 mp-enként és
// adatközpontonként), így egy forgalmasabb nap sem fogyasztja el az ingyenes keretet.
import { mergeLive } from '../../lib/arenaApi.js';

const CACHE_SECONDS = 20;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

async function readLive(env) {
  if (!env.CARD_DB) return null;
  try {
    const row = await env.CARD_DB.prepare("SELECT body FROM site_live WHERE key = 'live'").first();
    return row ? JSON.parse(row.body) : null;
  } catch {
    // Még nincs tábla (a bot még nem küldött élő adatot), vagy a D1 most nem érhető el: a pillanatkép magában is jó.
    return null;
  }
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.SITE_DATA) {
    return json(JSON.stringify({ error: 'not_configured' }), 503, { 'cache-control': 'no-store' });
  }
  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/stats', request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  let snapshot;
  try {
    snapshot = await env.SITE_DATA.get('snapshot');
  } catch {
    // A KV most nem olvasható (pl. elfogyott a napi keret): rövid, gyorsítótárazott hibaválasz, az oldal élő adat nélkül
    // is működik (a számok helyén „–” marad), és a következő percben újra próbálja.
    const failure = json(JSON.stringify({ error: 'unavailable' }), 503, { 'cache-control': 'public, max-age=30' });
    waitUntil(cache.put(cacheKey, failure.clone()).catch(() => {}));
    return failure;
  }
  let parsed = null;
  try {
    parsed = snapshot ? JSON.parse(snapshot) : null;
  } catch {
    parsed = null;
  }
  const merged = mergeLive(parsed, await readLive(env));
  const body = merged ? JSON.stringify(merged) : JSON.stringify({ v: 1, empty: true });
  const response = json(body, 200, { 'cache-control': `public, max-age=${CACHE_SECONDS}` });
  waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
