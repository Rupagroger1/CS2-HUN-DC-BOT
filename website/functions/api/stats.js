// GET /api/stats – a bot legutóbbi pillanatképe a KV-ból (taglétszám, online, toplista).
// A válasz egy percig a böngészőben és – ahol a Cloudflare engedi – a peremen is cache-elődik, így egy
// forgalmasabb nap sem fogyasztja el az ingyenes KV-olvasási keretet.
const CACHE_SECONDS = 60;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.SITE_DATA) {
    return json(JSON.stringify({ error: 'not_configured' }), 503, { 'cache-control': 'no-store' });
  }
  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/stats', request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const snapshot = await env.SITE_DATA.get('snapshot');
  const response = json(snapshot ?? JSON.stringify({ v: 1, empty: true }), 200, {
    'cache-control': `public, max-age=${CACHE_SECONDS}`,
  });
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
