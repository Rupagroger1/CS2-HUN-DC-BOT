// /api/card/request – a rangkártya-szerkesztő a játékosprofilból (Steam-belépéssel, fejléc: x-skins-session).
//  POST: kérés. A bot a Steam-fiókhoz a /stat paranccsal összekötött Discord-tagnak privát üzenetben küldi el a
//        szerkesztő linkjét (a böngésző a linket nem kapja meg: így csak a Discord-fiók gazdája nyithatja meg).
//        Játékosonként 2 percenként egy kérés.
//  GET ?id=…: a kérés állapota (pending, sent, unlinked, ambiguous, dm_closed, error, expired).
import { ensureSchema, isConfigured, sessionFrom } from '../../../lib/skinsApi.js';
import {
  CARD_REQUEST_GAP_MS,
  CARD_REQUEST_TTL_MS,
  REQUEST_ID_PATTERN,
  ensureArenaSchema,
  json,
  newRequestId,
} from '../../../lib/arenaApi.js';

async function withSession({ request, env }, handler) {
  if (!isConfigured(env) || !env.SYNC_TOKEN) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    await ensureSchema(env.CARD_DB);
    const session = await sessionFrom(request, env);
    if (!session) return json({ ok: false, error: 'unauthorized' }, 401);
    await ensureArenaSchema(env.CARD_DB);
    return await handler(session, env.CARD_DB);
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}

export function onRequestPost(context) {
  return withSession(context, async (session, db) => {
    const now = Date.now();
    const id = newRequestId();
    // Egyetlen utasítás: csak akkor ír, ha az előző kérés óta eltelt a várakozási idő.
    const result = await db.prepare(
      `INSERT INTO card_requests (request_id, steamid, status, created_at, updated_at)
       SELECT ?1, ?2, 'pending', ?3, ?3
       WHERE NOT EXISTS (SELECT 1 FROM card_requests WHERE steamid = ?2 AND created_at > ?4)`,
    ).bind(id, session.steamid, now, now - CARD_REQUEST_GAP_MS).run();
    if (!result.meta?.changes) return json({ ok: false, error: 'too_fast' }, 429);
    return json({ ok: true, requestId: id });
  });
}

export function onRequestGet(context) {
  return withSession(context, async (session, db) => {
    const id = new URL(context.request.url).searchParams.get('id') ?? '';
    if (!REQUEST_ID_PATTERN.test(id)) return json({ ok: false, error: 'invalid_id' }, 400);
    const row = await db.prepare('SELECT status, created_at AS createdAt FROM card_requests WHERE request_id = ?1 AND steamid = ?2')
      .bind(id, session.steamid).first();
    if (!row) return json({ ok: false, error: 'not_found' }, 404);
    const status = row.status === 'pending' && Date.now() - row.createdAt > CARD_REQUEST_TTL_MS ? 'expired' : row.status;
    return json({ ok: true, status });
  });
}
