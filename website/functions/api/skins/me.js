// /api/skins/me – a belépett játékos (fejléc: x-skins-session).
//  GET: SteamID, név, profilkép és a weboldalon mentett választás.
//  PUT: a választás mentése ({ loadout }). A szerverre a CS2HUN plugin viszi át (fent lévő játékosnál pár másodperc).
//  DELETE: kilépés ezen az eszközön.
import { avatarUrl, ensureSchema, isConfigured, json, parseLoadout, readJson, sessionFrom } from '../../../lib/skinsApi.js';

const MAX_BODY_BYTES = 48 * 1024;
// Két mentés között ennyi időnek el kell telnie (a gyors kattintgatás ne fogyassza a napi keretet).
const SAVE_GAP_MS = 2000;

async function withSession(context, handler) {
  const { request, env } = context;
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    await ensureSchema(env.CARD_DB);
    const session = await sessionFrom(request, env);
    if (!session) return json({ ok: false, error: 'unauthorized' }, 401);
    return await handler(session);
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}

export function onRequestGet(context) {
  return withSession(context, async (session) => {
    const row = await context.env.CARD_DB.prepare('SELECT loadout, updated_at AS updatedAt FROM skin_selections WHERE steamid = ?1')
      .bind(session.steamid).first();
    return json({
      ok: true,
      user: { steamid: session.steamid, name: session.name, avatar: avatarUrl(session.avatar) },
      loadout: row ? JSON.parse(row.loadout) : { t: {}, ct: {} },
      updatedAt: row?.updatedAt ?? null,
    });
  });
}

export function onRequestPut(context) {
  return withSession(context, async (session) => {
    const { data, error } = await readJson(context.request, MAX_BODY_BYTES);
    if (error) return json({ ok: false, error }, 400);
    const loadout = parseLoadout(data?.loadout);
    if (!loadout) return json({ ok: false, error: 'invalid_loadout' }, 400);

    const now = Date.now();
    const db = context.env.CARD_DB;
    // Egyetlen utasítás: csak akkor ír, ha az előző mentés óta eltelt SAVE_GAP_MS (két párhuzamos kérésből sem lesz két írás).
    const result = await db.prepare(
      `INSERT INTO skin_selections (steamid, loadout, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (steamid) DO UPDATE SET loadout = excluded.loadout, updated_at = excluded.updated_at
       WHERE skin_selections.updated_at <= ?4`,
    ).bind(session.steamid, JSON.stringify(loadout), now, now - SAVE_GAP_MS).run();
    if (!result.meta?.changes) return json({ ok: false, error: 'too_fast' }, 429);
    return json({ ok: true, updatedAt: now, loadout });
  });
}

export function onRequestDelete(context) {
  return withSession(context, async (session) => {
    await context.env.CARD_DB.prepare('DELETE FROM skin_sessions WHERE token_hash = ?1').bind(session.tokenHash).run();
    return json({ ok: true });
  });
}
