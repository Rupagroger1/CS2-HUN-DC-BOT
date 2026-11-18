// POST /api/link/result (bot, Bearer) – egy igazolt párosítás eredménye: { id, status: 'linked' | 'failed', message }.
// Az oldal ezt mutatja a tagnak (a message a bot rövid, magyar magyarázata).
import { isBot, json, readJson } from '../../../lib/cardApi.js';
import { MAX_MESSAGE_LENGTH, cleanText, ensureLinkSchema, isCodeHash, isConfigured } from '../../../lib/linkApi.js';

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, 2048);
  if (error) return json({ ok: false, error }, 400);
  const status = data?.status;
  if (!isCodeHash(data?.id) || !['linked', 'failed'].includes(status)) return json({ ok: false, error: 'invalid_result' }, 400);
  try {
    await ensureLinkSchema(env.CARD_DB);
    const result = await env.CARD_DB.prepare(
      "UPDATE steam_link_sessions SET status = ?1, message = ?2, updated_at = ?3 WHERE code_hash = ?4 AND status = 'verified'",
    ).bind(status, cleanText(data?.message, MAX_MESSAGE_LENGTH), Date.now(), data.id).run();
    return json({ ok: true, updated: Boolean(result?.meta?.changes) });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
