// POST /api/card/poll (bot, Bearer) – a feldolgozatlan mentések és a nyitott munkamenetek száma. A bot ebből tudja,
// hogy sűrűbben (nyitott szerkesztőnél 4 mp, mentés körül 1,5 mp) vagy ritkán (1 perc) kérdezzen. A tag azonosítóját a bot által írt munkamenetből adjuk vissza,
// a böngésző nem írhatja át.
import { ORDER_GRACE_MS, isBot, isConfigured, json } from '../../../lib/cardApi.js';

const MAX_ORDERS = 20;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);

  const db = env.CARD_DB;
  const now = Date.now();
  const [active, orders] = await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM card_sessions WHERE expires_at > ?1').bind(now),
    db.prepare(
      `SELECT o.order_id AS orderId, o.sid AS sid, o.selection AS selection, s.user_id AS userId
       FROM card_orders o JOIN card_sessions s ON s.sid = o.sid
       WHERE o.status = 'pending' AND s.expires_at > ?1
       ORDER BY o.created_at
       LIMIT ${MAX_ORDERS}`,
    ).bind(now - ORDER_GRACE_MS),
  ]);
  return json({
    ok: true,
    active: active.results?.[0]?.n ?? 0,
    orders: (orders.results ?? []).map((row) => ({ ...row, selection: JSON.parse(row.selection) })),
  });
}
