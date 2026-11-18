// /api/link/session – a Discord–Steam párosítás munkamenete (lásd lib/linkApi.js).
//  POST (bot, Bearer): új munkamenet a /párosítás parancsra: { code, userId, name, avatar, expiresAt }. Ugyanannak a
//    tagnak a korábbi (még nem igazolt vagy már lezárt) munkamenetei ezzel érvényüket vesztik, a régiek törlődnek.
//  GET (böngésző, x-link-code): kit köt össze a link, és hol tart (pending / verified / linked / failed).
import { isBot, json, readJson } from '../../../lib/cardApi.js';
import {
  CLEANUP_AFTER_MS,
  CODE_PATTERN,
  MAX_NAME_LENGTH,
  MAX_TTL_MS,
  cleanDiscordAvatar,
  cleanText,
  codeFrom,
  ensureLinkSchema,
  hashCode,
  isConfigured,
  isUserId,
} from '../../../lib/linkApi.js';
import { steamAvatarUrl } from '../../../lib/steamOpenId.js';

const MAX_BODY_BYTES = 2048;

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BODY_BYTES);
  if (error) return json({ ok: false, error }, 400);

  const now = Date.now();
  const { code, userId, expiresAt } = data ?? {};
  const name = cleanText(data?.name, MAX_NAME_LENGTH);
  const valid = typeof code === 'string' && CODE_PATTERN.test(code)
    && isUserId(userId)
    && name
    && Number.isFinite(expiresAt) && expiresAt > now && expiresAt <= now + MAX_TTL_MS;
  if (!valid) return json({ ok: false, error: 'invalid_session' }, 400);

  const db = env.CARD_DB;
  try {
    await ensureLinkSchema(db);
    // Az igazolt, de a bot által még fel nem dolgozott munkamenet megmarad: az a tag már belépett a Steammel.
    await db.batch([
      db.prepare("DELETE FROM steam_link_sessions WHERE (user_id = ?1 AND status <> 'verified') OR expires_at < ?2")
        .bind(userId, now - CLEANUP_AFTER_MS),
      db.prepare(`INSERT INTO steam_link_sessions (code_hash, user_id, discord_name, discord_avatar, status, created_at, updated_at, expires_at)
                  VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?5, ?6)`)
        .bind(await hashCode(code), userId, name, cleanDiscordAvatar(data?.avatar), now, Math.floor(expiresAt)),
    ]);
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
  return json({ ok: true });
}

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const code = codeFrom(request);
  if (!code) return json({ ok: false, error: 'missing_code' }, 400);
  let row;
  try {
    await ensureLinkSchema(env.CARD_DB);
    row = await env.CARD_DB.prepare(
      `SELECT discord_name AS name, discord_avatar AS avatar, status, steam_name AS steamName, steam_avatar AS steamAvatar,
              message, expires_at AS expiresAt
       FROM steam_link_sessions WHERE code_hash = ?1`,
    ).bind(await hashCode(code)).first();
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
  const now = Date.now();
  if (!row || (row.status === 'pending' && row.expiresAt <= now)) return json({ ok: false, error: 'expired' }, 404);
  return json({
    ok: true,
    now,
    status: row.status,
    expiresAt: row.expiresAt,
    discord: { name: row.name, avatar: row.avatar ?? null },
    steam: row.status === 'pending' ? null : { name: row.steamName ?? null, avatar: steamAvatarUrl(row.steamAvatar, 'full') },
    message: row.message ?? null,
  });
}
