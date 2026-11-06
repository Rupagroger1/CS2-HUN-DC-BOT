// POST /api/arena/card – a bot ide tölti fel egy profil megosztási képét (Bearer SYNC_TOKEN):
//   { slug, version, image: <JPEG, base64> }. Csak akkor, ha a kép tartalma (ELO, helyezés, név) változott; a profil oldalának
// og:image címkéje a version-t is tartalmazza, így a Discord az új képet kéri le.
import { ensureArenaSchema, hasDb, isBot, isSlug, json, readJson } from '../../../lib/arenaApi.js';

const MAX_BYTES = 900 * 1024;
const VERSION_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;
const JPEG_BASE64 = /^\/9j\/[A-Za-z0-9+/]+={0,2}$/;

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BYTES);
  if (error) return json({ ok: false, error }, error === 'too_large' ? 413 : 400);
  if (!isSlug(data?.slug) || typeof data.version !== 'string' || !VERSION_PATTERN.test(data.version)
    || typeof data.image !== 'string' || !JPEG_BASE64.test(data.image)) {
    return json({ ok: false, error: 'invalid_card' }, 400);
  }
  const db = env.CARD_DB;
  try {
    await ensureArenaSchema(db);
    // Csak létező profilhoz (egy törölt profil képe ne maradjon itt).
    const result = await db.prepare(
      `INSERT INTO arena_cards (slug, version, image, updated_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM arena_profiles WHERE slug = ?1)
       ON CONFLICT (slug) DO UPDATE SET version = excluded.version, image = excluded.image, updated_at = excluded.updated_at`,
    ).bind(data.slug, data.version, data.image, Date.now()).run();
    if (!result.meta?.changes) return json({ ok: false, error: 'unknown_profile' }, 404);
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
