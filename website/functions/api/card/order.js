// POST /api/card/order – a böngésző mentése: a kívánt kártya-állapot (téma, keret, fény, saját kiemelőszín).
// Csak kérés: a bot dolgozza fel (/api/card/poll), ő ellenőrzi az árat és az egyenleget, és ő vonja le a kreditet.
// Munkamenetenként egyszerre egy függő mentés lehet (ezt az adatbázis egyedi indexe is kikényszeríti).
import { isConfigured, json, parseSelection, readJson, sessionIdFrom } from '../../../lib/cardApi.js';

const MAX_BODY_BYTES = 2 * 1024;
const MAX_ORDERS_PER_SESSION = 40;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const sid = sessionIdFrom(request);
  if (!sid) return json({ ok: false, error: 'missing_session' }, 400);
  const { data, error } = await readJson(request, MAX_BODY_BYTES);
  if (error) return json({ ok: false, error }, 400);
  const selection = parseSelection(data?.selection);
  if (!selection) return json({ ok: false, error: 'invalid_selection' }, 400);

  const db = env.CARD_DB;
  const now = Date.now();
  const session = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM card_orders WHERE sid = ?1) AS orders,
            (SELECT COUNT(*) FROM card_orders WHERE sid = ?1 AND status = 'pending') AS pending
     FROM card_sessions WHERE sid = ?1 AND expires_at > ?2`,
  ).bind(sid, now).first();
  if (!session) return json({ ok: false, error: 'expired' }, 404);
  if (session.pending > 0) return json({ ok: false, error: 'pending' }, 409);
  if (session.orders >= MAX_ORDERS_PER_SESSION) return json({ ok: false, error: 'too_many' }, 429);

  const orderId = crypto.randomUUID();
  try {
    await db.prepare(
      `INSERT INTO card_orders (order_id, sid, selection, status, message, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'pending', NULL, ?4, ?4)`,
    ).bind(orderId, sid, JSON.stringify(selection), now).run();
  } catch (insertError) {
    if (/UNIQUE/i.test(String(insertError?.message ?? insertError))) return json({ ok: false, error: 'pending' }, 409);
    throw insertError;
  }
  return json({ ok: true, orderId });
}
