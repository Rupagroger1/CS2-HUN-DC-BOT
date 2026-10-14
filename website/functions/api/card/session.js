// /api/card/session – a rangkártya-szerkesztő munkamenete.
//  POST (bot, Bearer): új munkamenet nyitása a „Rangkártya szerkesztése” gombra. Ugyanannak a tagnak a korábbi linkjei
//    ezzel érvényüket vesztik, a lejárt munkamenetek pedig törlődnek.
//  GET (böngésző, x-card-session): a szerkesztő adatai (kártya, egyenleg, tulajdon, katalógus) és az utolsó mentés állapota.
import { ORDER_GRACE_MS, isBot, isConfigured, isSessionId, isUserId, json, readJson, sessionIdFrom } from '../../../lib/cardApi.js';

const MAX_BODY_BYTES = 96 * 1024;
const MAX_TTL_MS = 60 * 60_000;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BODY_BYTES);
  if (error) return json({ ok: false, error }, 400);

  const now = Date.now();
  const { sid, userId, expiresAt, state, profile, catalog } = data ?? {};
  const valid = isSessionId(sid)
    && isUserId(userId)
    && Number.isFinite(expiresAt) && expiresAt > now && expiresAt <= now + MAX_TTL_MS
    && state && typeof state === 'object'
    && profile && typeof profile === 'object'
    && catalog && typeof catalog === 'object';
  if (!valid) return json({ ok: false, error: 'invalid_session' }, 400);

  // A lejárt munkamenetek a türelmi idő után törlődnek: a lejárat előtt leadott mentést a bot addig még feldolgozhatja.
  const db = env.CARD_DB;
  const cutoff = now - ORDER_GRACE_MS;
  await db.batch([
    db.prepare('DELETE FROM card_orders WHERE sid IN (SELECT sid FROM card_sessions WHERE user_id = ?1 OR expires_at < ?2)').bind(userId, cutoff),
    db.prepare('DELETE FROM card_sessions WHERE user_id = ?1 OR expires_at < ?2').bind(userId, cutoff),
    db.prepare(`INSERT INTO card_sessions (sid, user_id, state, profile, catalog, created_at, updated_at, expires_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)`)
      .bind(sid, userId, JSON.stringify(state), JSON.stringify(profile), JSON.stringify(catalog), now, Math.floor(expiresAt)),
  ]);
  return json({ ok: true });
}

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const sid = sessionIdFrom(request);
  if (!sid) return json({ ok: false, error: 'missing_session' }, 400);

  // A munkamenet és a legutóbbi mentés egy batch-ben (egy tranzakcióban) olvasódik: a result.js is egyszerre írja át a
  // kettőt, így a válaszban sosem lehet „kész” a mentés a régi állapottal (régi előnézet és ár mellett).
  const db = env.CARD_DB;
  const [sessionRows, orderRows] = await db.batch([
    db.prepare(
      'SELECT state, profile, catalog, expires_at AS expiresAt FROM card_sessions WHERE sid = ?1 AND expires_at > ?2',
    ).bind(sid, Date.now()),
    db.prepare(
      'SELECT order_id AS orderId, status, message FROM card_orders WHERE sid = ?1 ORDER BY created_at DESC LIMIT 1',
    ).bind(sid),
  ]);
  const session = sessionRows.results?.[0];
  if (!session) return json({ ok: false, error: 'expired' }, 404);
  const order = orderRows.results?.[0];
  return json({
    ok: true,
    now: Date.now(),
    expiresAt: session.expiresAt,
    state: JSON.parse(session.state),
    profile: JSON.parse(session.profile),
    catalog: JSON.parse(session.catalog),
    order: order ?? null,
  });
}
