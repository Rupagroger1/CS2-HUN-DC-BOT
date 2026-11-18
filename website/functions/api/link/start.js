// POST /api/link/start (böngésző, x-link-code) – a „Bejelentkezés Steammel” gomb: új, egyszer használható belépési
// kísérlet, és a Steam belépési oldalának címe. A Steam visszatérési címébe csak a kísérlet azonosítója kerül, a
// párosítás kódja nem; egy újabb kattintás az előző kísérletet érvényteleníti.
import { json } from '../../../lib/cardApi.js';
import {
  codeFrom,
  ensureLinkSchema,
  hashAttempt,
  hashCode,
  isConfigured,
  linkCallbackUrl,
  newAttempt,
} from '../../../lib/linkApi.js';
import { steamLoginUrl } from '../../../lib/steamOpenId.js';

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const code = codeFrom(request);
  if (!code) return json({ ok: false, error: 'missing_code' }, 400);
  const origin = new URL(request.url).origin;
  const attempt = newAttempt();
  try {
    await ensureLinkSchema(env.CARD_DB);
    const result = await env.CARD_DB.prepare(
      `UPDATE steam_link_sessions SET attempt_hash = ?1, updated_at = ?2
       WHERE code_hash = ?3 AND status = 'pending' AND expires_at > ?2`,
    ).bind(await hashAttempt(attempt), Date.now(), await hashCode(code)).run();
    if (!result?.meta?.changes) return json({ ok: false, error: 'expired' }, 404);
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
  return json({ ok: true, url: steamLoginUrl(origin, linkCallbackUrl(origin, attempt)) });
}
