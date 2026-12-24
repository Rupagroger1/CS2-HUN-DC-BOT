// A játékosok párbajnaplója: a profil (cs2hun.hu/jatekos/<slug>) „Összes párbaj” listája (a tulajdonos kérése, 2026-12-24).
//
// POST – a bot tölti fel (Bearer SYNC_TOKEN), játékosonként és UTC-naponként egy csomagban, csak a változott napokat:
//   { v: 1, days: [ { slug, day, log: { o, w, d } } ], oldestDay? } → { ok: true, saved }
// A day a nap sorszáma 1970 óta, a log a nap párbajai tömören (a bot packDuels-e: src/services/arenaWebsite.js). oldestDay:
// az ennél régebbi napok törlése – a bot naplójában már nincsenek meg.
//
// GET ?slug=<slug> – egy játékos naplója, a legfrissebb nap elöl:
//   { ok: true, slug, days: [[nap, log], …], before: <nap> | null }
// Ha a before nem null, a régebbi napok a &before=<nap> kéréssel jönnek. Terhelés: csak a „Összes párbaj” gombra kéri az
// oldal; a napi csomagok kész szövegként mennek ki (a függvény nem bontja ki őket), 2 percig gyorsítótárazva.
import { DUEL_KEYS, duelKey, ensureArenaSchema, hasDb, isBot, isSlug, json, readJson } from '../../../lib/arenaApi.js';

const MAX_BYTES = 512 * 1024;
const MAX_DAYS = 1500;
const MAX_LOG_CHARS = 128 * 1024;
const DAYS_PER_PAGE = 120;
const CACHE_SECONDS = 120;

const isDay = (value) => Number.isInteger(value) && value >= 10_000 && value <= 99_999;

function validDay(entry) {
  return entry && isSlug(entry.slug) && isDay(entry.day) && entry.log && typeof entry.log === 'object'
    && ['o', 'w', 'd'].every((key) => Array.isArray(entry.log[key]));
}

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BYTES);
  if (error) return json({ ok: false, error }, error === 'too_large' ? 413 : 400);
  const days = Array.isArray(data?.days) ? data.days : [];
  const oldestDay = data?.oldestDay;
  if (data?.v !== 1 || days.length > MAX_DAYS || !days.every(validDay) || (oldestDay !== undefined && !isDay(oldestDay))) {
    return json({ ok: false, error: 'invalid_duels' }, 400);
  }
  const rows = days.map(({ slug, day, log }) => [duelKey(slug, day), JSON.stringify({ o: log.o, w: log.w, d: log.d })]);
  if (rows.some(([, body]) => body.length > MAX_LOG_CHARS)) return json({ ok: false, error: 'too_large' }, 413);

  const db = env.CARD_DB;
  const statements = [];
  if (rows.length) {
    // Egy utasítás az összes sor (a D1 kérésenkénti lekérdezés-kerete miatt); a változatlan sort nem írja újra.
    statements.push(db.prepare(
      `INSERT INTO site_live (key, body, updated_at)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?2 FROM json_each(?1) WHERE true
       ON CONFLICT (key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE site_live.body <> excluded.body`,
    ).bind(JSON.stringify(rows), Date.now()));
  }
  if (oldestDay !== undefined) {
    statements.push(db.prepare(`DELETE FROM site_live WHERE ${DUEL_KEYS} AND CAST(substr(key, 18) AS INTEGER) < ?1`).bind(oldestDay));
  }
  try {
    await ensureArenaSchema(db);
    if (statements.length) await db.batch(statements);
    return json({ ok: true, saved: rows.length });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') ?? '';
  const beforeText = url.searchParams.get('before');
  const before = beforeText === null ? null : Number(beforeText);
  if (!isSlug(slug) || (before !== null && !isDay(before))) return json({ ok: false, error: 'invalid_request' }, 400);
  if (!hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const cacheKey = new Request(new URL(`/api/arena/duels?slug=${slug}${before === null ? '' : `&before=${before}`}`, request.url).toString());
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached;

  let profile;
  let rows;
  try {
    await ensureArenaSchema(env.CARD_DB);
    const [profileResult, dayResult] = await env.CARD_DB.batch([
      env.CARD_DB.prepare('SELECT 1 AS found FROM arena_profiles WHERE slug = ?1').bind(slug),
      // Az ötjegyű napok miatt a kulcs szerinti sorrend az időrend.
      env.CARD_DB.prepare('SELECT key, body FROM site_live WHERE key >= ?1 AND key < ?2 ORDER BY key DESC LIMIT ?3')
        .bind(`duels:${slug}:`, before === null ? `duels:${slug};` : duelKey(slug, before), DAYS_PER_PAGE + 1),
    ]);
    [profile] = profileResult.results ?? [];
    rows = dayResult.results ?? [];
  } catch {
    return json({ ok: false, error: 'unavailable' }, 503);
  }
  // Akinek nincs profilja (például az elrejtett tag), annak a naplója sem látszik.
  if (!profile) return json({ ok: false, error: 'not_found' }, 404);
  const page = rows.slice(0, DAYS_PER_PAGE).map((row) => ({ day: Number(row.key.slice(17)), body: row.body }));
  const more = rows.length > DAYS_PER_PAGE ? page[page.length - 1].day : null;
  const body = `{"ok":true,"slug":"${slug}","days":[${page.map((row) => `[${row.day},${row.body}]`).join(',')}],"before":${more}}`;
  const response = new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${CACHE_SECONDS}` },
  });
  if (cache) waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return response;
}
