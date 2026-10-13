// POST /api/card/result (bot, Bearer) – egy mentés eredménye: sikerült-e, a tagnak szóló üzenet, és a friss állapot
// (egyenleg, tulajdon, felszerelés), amit a szerkesztő azonnal megjelenít.
import { isBot, isConfigured, json, readJson } from '../../../lib/cardApi.js';

const MAX_BODY_BYTES = 32 * 1024;
const ORDER_ID_PATTERN = /^[0-9a-f-]{36}$/;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BODY_BYTES);
  if (error) return json({ ok: false, error }, 400);

  const { orderId, ok, message, state } = data ?? {};
  if (typeof orderId !== 'string' || !ORDER_ID_PATTERN.test(orderId) || typeof ok !== 'boolean') {
    return json({ ok: false, error: 'invalid_result' }, 400);
  }
  const text = typeof message === 'string' ? message.slice(0, 300) : null;
  const now = Date.now();
  const db = env.CARD_DB;
  const statements = [];
  if (state && typeof state === 'object') {
    statements.push(db.prepare(
      'UPDATE card_sessions SET state = ?1, updated_at = ?2 WHERE sid = (SELECT sid FROM card_orders WHERE order_id = ?3)',
    ).bind(JSON.stringify(state), now, orderId));
  }
  statements.push(db.prepare(
    "UPDATE card_orders SET status = ?1, message = ?2, updated_at = ?3 WHERE order_id = ?4 AND status = 'pending'",
  ).bind(ok ? 'done' : 'failed', text, now, orderId));
  await db.batch(statements);
  return json({ ok: true });
}
