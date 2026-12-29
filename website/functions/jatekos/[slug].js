// GET /jatekos/<slug> – egy játékos nyilvános profilja (a bot tölti fel: /api/arena/profiles). A sablon a
// public/jatekos.html; ide kerülnek a játékos megosztási címkéi (a Discord a link mellé a játékos saját kártyáját teszi),
// és a profil adatai. A peremhálózat 60 mp-ig gyorsítótárazza. Ismeretlen játékosnál 404 (a sablon „nincs ilyen” állapota).
import { FALLBACK_CSP, ensureArenaSchema, isSlug, readLive, renderMissingPage, renderProfilePage } from '../../lib/arenaApi.js';

const CACHE_SECONDS = 60;

// A _headers a függvények válaszaira nem vonatkozik: a biztonsági fejléceket (CSP …) a sablon statikus válaszából
// másoljuk át, és ha ott nincs (pl. helyi próbán), ugyanazt a CSP-t tesszük rá, mint a _headers (a website-check figyeli,
// hogy a kettő egyezzen).
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
};

function html(body, status, maxAge, from) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
  for (const key of ['content-security-policy', 'strict-transport-security', 'permissions-policy']) {
    const value = from?.headers?.get(key);
    if (value) headers.set(key, value);
  }
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', FALLBACK_CSP);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', maxAge ? `public, max-age=${maxAge}` : 'no-store');
  headers.set('x-robots-tag', 'noindex, follow');
  return new Response(body, { status, headers });
}

export async function onRequestGet({ request, params, env, waitUntil }) {
  const slug = String(params.slug ?? '');
  const templateResponse = await env.ASSETS.fetch(new URL('/jatekos', request.url));
  const template = await templateResponse.text();
  // Amíg az 1v1 Aréna fejlesztés alatt van, a sablon csak ezt írja ki (data-arena-off): minden profil címén ez jelenik meg.
  if (template.includes('data-arena-off')) return html(template, 200, 0, templateResponse);
  if (!isSlug(slug) || !env.CARD_DB) return html(renderMissingPage(template), 404, 0, templateResponse);

  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(new URL(`/jatekos/${slug}`, request.url).toString());
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached;

  let row = null;
  let ranks = null;
  let card = null;
  try {
    await ensureArenaSchema(env.CARD_DB);
    const db = env.CARD_DB;
    [row, ranks, card] = await Promise.all([
      db.prepare('SELECT body FROM arena_profiles WHERE slug = ?1').bind(slug).first(),
      readLive(db, 'arena_ranks'),
      db.prepare('SELECT version FROM arena_cards WHERE slug = ?1').bind(slug).first(),
    ]);
  } catch {
    return html(renderMissingPage(template), 503, 0, templateResponse);
  }
  if (!row) return html(renderMissingPage(template), 404, 0, templateResponse);
  const profile = JSON.parse(row.body);
  const page = renderProfilePage(template, {
    slug,
    profile,
    rank: ranks?.ranks?.[slug] ?? null,
    total: ranks?.total ?? null,
    cardVersion: card?.version ?? null,
  });
  const response = html(page, 200, CACHE_SECONDS, templateResponse);
  if (cache) waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
