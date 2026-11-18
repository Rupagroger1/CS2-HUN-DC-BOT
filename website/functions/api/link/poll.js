// POST /api/link/poll (bot, Bearer) – a Steammel már igazolt, de még nem mentett párosítások (verified), és a nyitott
// munkamenetek száma (pending: ebből tudja a bot, hogy sűrűn vagy ritkán kérdezzen). Közben a régi munkamenetek törlődnek.
import { isBot, json } from '../../../lib/cardApi.js';
import { CLEANUP_AFTER_MS, PROCESS_GRACE_MS, ensureLinkSchema, isConfigured } from '../../../lib/linkApi.js';

const MAX_VERIFIED = 20;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const db = env.CARD_DB;
  const now = Date.now();
  try {
    await ensureLinkSchema(db);
    const [, pending, verified] = await db.batch([
      db.prepare('DELETE FROM steam_link_sessions WHERE expires_at < ?1').bind(now - CLEANUP_AFTER_MS),
      db.prepare("SELECT COUNT(*) AS n FROM steam_link_sessions WHERE status = 'pending' AND expires_at > ?1").bind(now),
      db.prepare(
        `SELECT code_hash AS id, user_id AS userId, steamid, steam_name AS steamName, steam_avatar AS steamAvatar
         FROM steam_link_sessions WHERE status = 'verified' AND expires_at > ?1
         ORDER BY updated_at LIMIT ${MAX_VERIFIED}`,
      ).bind(now - PROCESS_GRACE_MS),
    ]);
    return json({ ok: true, pending: pending.results?.[0]?.n ?? 0, verified: verified.results ?? [] });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
