// GET /api/skins/loadouts?ids=7656…,7656… – a játékszerver (CS2HUN plugin) kérdezi le a fent lévő játékosok weboldalon
// mentett választását. Nyilvános: a választott skin a játékban is mindenkinek látszik, és csak a megadott SteamID-k
// adata jön vissza (listázni nem lehet). Egy kérésben legfeljebb 64 játékos (egy CS2 szerver teljes létszáma).
import { STEAM_ID_PATTERN, ensureSchema, isConfigured, json } from '../../../lib/skinsApi.js';

const MAX_IDS = 64;

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  const raw = new URL(request.url).searchParams.get('ids') ?? '';
  const ids = [...new Set(raw.split(',').map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => STEAM_ID_PATTERN.test(id))) {
    return json({ ok: false, error: 'invalid_ids' }, 400);
  }
  try {
    await ensureSchema(env.CARD_DB);
    const placeholders = ids.map((_, index) => `?${index + 1}`).join(',');
    const { results } = await env.CARD_DB.prepare(
      `SELECT steamid, loadout, updated_at AS updatedAt FROM skin_selections WHERE steamid IN (${placeholders})`,
    ).bind(...ids).all();
    return json({
      ok: true,
      now: Date.now(),
      players: (results ?? []).map((row) => ({ steamid: row.steamid, updatedAt: row.updatedAt, loadout: JSON.parse(row.loadout) })),
    });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
