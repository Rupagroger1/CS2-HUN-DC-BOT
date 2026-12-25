// GET /og/jatekos/<slug>.jpg – a játékosprofil megosztási képe (a Discord, a Messenger stb. ezt mutatja a link mellett).
// A képet a bot rajzolja és tölti fel (/api/arena/card). A peremhálózat 10 percig gyorsítótárazza.
import { isSlug } from '../../../lib/arenaApi.js';

const CACHE_SECONDS = 600;

function decodeBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function onRequestGet({ request, params, env, waitUntil }) {
  const match = /^([0-9a-f]{10})\.jpg$/.exec(String(params.file ?? ''));
  if (!match || !isSlug(match[1]) || !env.CARD_DB) return new Response('Nincs ilyen kép.', { status: 404 });
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(request.url);
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached;
  let row = null;
  try {
    row = await env.CARD_DB.prepare('SELECT image FROM arena_cards WHERE slug = ?1').bind(match[1]).first();
  } catch {
    row = null;
  }
  if (!row) {
    // Még nincs saját kép: az 1v1 oldal általános képe.
    return Response.redirect(new URL('/img/og-1v1-10.jpg', request.url).toString(), 302);
  }
  const response = new Response(decodeBase64(row.image), {
    headers: {
      'content-type': 'image/jpeg',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
      'x-content-type-options': 'nosniff',
    },
  });
  if (cache) waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
