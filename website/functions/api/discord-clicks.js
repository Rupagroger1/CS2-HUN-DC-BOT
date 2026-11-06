// GET /api/discord-clicks?days=30 (bot, Bearer SYNC_TOKEN) – a /discord link kattintásai naponta és forrásonként
// (a bot /admin weboldal parancsa mutatja). Legfeljebb 90 nap.
import { budapestDay, ensureArenaSchema, hasDb, isBot, json } from '../../lib/arenaApi.js';

export async function onRequestGet({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const days = Math.max(1, Math.min(90, Number.parseInt(new URL(request.url).searchParams.get('days') ?? '30', 10) || 30));
  const from = budapestDay(Date.now() - (days - 1) * 86_400_000);
  try {
    await ensureArenaSchema(env.CARD_DB);
    const rows = await env.CARD_DB.prepare('SELECT day, source, count FROM discord_clicks WHERE day >= ?1 ORDER BY day, source')
      .bind(from).all();
    return json({ ok: true, from, to: budapestDay(), rows: rows.results ?? [] });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
