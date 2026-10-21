// GET /discord – átirányítás a szerver aktuális meghívójára. A meghívót a bot küldi a pillanatképben, így ha
// változik, ez a link akkor is működik; ha még nincs adat, a mostani állandó meghívóra mutat.
const FALLBACK_INVITE = 'https://discord.gg/counter-strike-2-hungary-1111997202513006613';
const INVITE_PATTERN = /^https:\/\/discord\.(?:gg|com\/invite)\/[A-Za-z0-9-]{2,100}$/;

// A meghívót a peremhálózat gyorsítótára 5 percig megjegyzi, így nem minden kattintás olvas a KV-ból (a KV napi
// olvasási kerete véges, és a gombot sokan nyomják egyszerre).
const CACHE_SECONDS = 300;

export async function onRequestGet({ request, env, waitUntil }) {
  let target = FALLBACK_INVITE;
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(new URL('/discord?invite-cache', request.url).toString());
  const cached = await cache?.match(cacheKey).catch(() => null);
  const cachedTarget = cached ? await cached.text() : '';
  if (INVITE_PATTERN.test(cachedTarget)) {
    target = cachedTarget;
  } else {
    try {
      const snapshot = JSON.parse((await env.SITE_DATA?.get('snapshot')) ?? 'null');
      const invite = snapshot?.guild?.inviteUrl;
      if (typeof invite === 'string' && INVITE_PATTERN.test(invite)) target = invite;
    } catch {
      // Hibás vagy hiányzó adat (vagy elérhetetlen KV): marad az alapértelmezett meghívó.
    }
    if (cache) {
      const entry = new Response(target, { headers: { 'cache-control': `public, max-age=${CACHE_SECONDS}` } });
      waitUntil(cache.put(cacheKey, entry).catch(() => {}));
    }
  }
  return new Response(null, {
    status: 302,
    headers: { location: target, 'cache-control': 'no-store' },
  });
}
