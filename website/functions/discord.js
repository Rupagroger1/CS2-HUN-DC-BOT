// GET /discord – átirányítás a szerver aktuális meghívójára. A meghívót a bot küldi a pillanatképben, így ha
// változik, ez a link akkor is működik; ha még nincs adat, a mostani állandó meghívóra mutat.
// Mérés: a ?src=… (pl. home, kozosseg-nav, tiktok) szerint naponta megszámoljuk a kattintásokat (D1, discord_clicks;
// /api/discord-clicks, a Discordon: /admin weboldal). A számolás a válasz után fut, az átirányítást nem lassítja.
import { budapestDay, clickSource, ensureArenaSchema } from '../lib/arenaApi.js';
const FALLBACK_INVITE = 'https://discord.gg/cs2hun';
const INVITE_PATTERN = /^https:\/\/discord\.(?:gg|com\/invite)\/[A-Za-z0-9-]{2,100}$/;

// A meghívót a peremhálózat gyorsítótára 5 percig megjegyzi, így nem minden kattintás olvas a KV-ból (a KV napi
// olvasási kerete véges, és a gombot sokan nyomják egyszerre).
const CACHE_SECONDS = 300;

async function countClick(env, source) {
  if (!env.CARD_DB) return;
  try {
    await ensureArenaSchema(env.CARD_DB);
    await env.CARD_DB.prepare(
      `INSERT INTO discord_clicks (day, source, count) VALUES (?1, ?2, 1)
       ON CONFLICT (day, source) DO UPDATE SET count = count + 1`,
    ).bind(budapestDay(), source).run();
  } catch {
    // A mérés nem fontosabb az átirányításnál.
  }
}

export async function onRequestGet({ request, env, waitUntil }) {
  waitUntil(countClick(env, clickSource(new URL(request.url).searchParams.get('src'))));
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
