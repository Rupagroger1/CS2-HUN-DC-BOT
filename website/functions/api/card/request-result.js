// POST /api/card/request-result (bot, Bearer) – a profilból kért szerkesztő eredménye: { requestId, status }.
import { isBot, isConfigured, json, readJson } from '../../../lib/cardApi.js';
import { CARD_REQUEST_STATUSES, REQUEST_ID_PATTERN, ensureArenaSchema } from '../../../lib/arenaApi.js';

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, 2048);
  if (error) return json({ ok: false, error }, 400);
  const status = data?.status;
  if (!REQUEST_ID_PATTERN.test(String(data?.requestId ?? '')) || !CARD_REQUEST_STATUSES.includes(status) || status === 'pending') {
    return json({ ok: false, error: 'invalid_result' }, 400);
  }
  try {
    await ensureArenaSchema(env.CARD_DB);
    await env.CARD_DB.prepare("UPDATE card_requests SET status = ?1, updated_at = ?2 WHERE request_id = ?3 AND status = 'pending'")
      .bind(status, Date.now(), data.requestId).run();
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
