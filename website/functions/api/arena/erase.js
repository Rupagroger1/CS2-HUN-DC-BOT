// POST /api/arena/erase – egy játékos weboldalon tárolt adatainak törlése (Bearer SYNC_TOKEN: csak a bot hívhatja).
//   { v: 1, steamid } → { ok: true, removed: { selections, sessions, profiles, cards, duels, cardRequests, linkSessions } }
// A bot a játékos 1v1-adatainak törlésekor hívja (src/services/arenaPlayerErasure.js; a tulajdonos kérése, 2026-12-16:
// „a rendszer teljesen új játékosként kezeljen”). Törlődik: a weboldalon mentett skinválasztás, a skinválasztó
// belépései (minden eszközön kilép), a nyilvános profil, a rangkártya képe és a párbajnapló, a rangkártya-kérések, és a Steam-párosítás
// még meglévő munkamenetei. Többször hívható: másodszorra már nincs mit törölni.
import { DUEL_KEYS, ensureArenaSchema, hasDb, isBot, isSteamId, json, readJson } from '../../../lib/arenaApi.js';
import { ensureSchema } from '../../../lib/skinsApi.js';
import { ensureLinkSchema } from '../../../lib/linkApi.js';

const MAX_BYTES = 1024;

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BYTES);
  if (error) return json({ ok: false, error }, error === 'too_large' ? 413 : 400);
  if (data?.v !== 1 || !isSteamId(data.steamid)) return json({ ok: false, error: 'invalid_request' }, 400);
  const db = env.CARD_DB;
  const steamid = data.steamid;
  try {
    await ensureArenaSchema(db);
    await ensureSchema(db);
    await ensureLinkSchema(db);
    const results = await db.batch([
      db.prepare('DELETE FROM skin_selections WHERE steamid = ?1').bind(steamid),
      db.prepare('DELETE FROM skin_sessions WHERE steamid = ?1').bind(steamid),
      db.prepare('DELETE FROM arena_cards WHERE slug IN (SELECT slug FROM arena_profiles WHERE steamid = ?1)').bind(steamid),
      db.prepare(`DELETE FROM site_live WHERE ${DUEL_KEYS} AND substr(key, 7, 10) IN (SELECT slug FROM arena_profiles WHERE steamid = ?1)`)
        .bind(steamid),
      db.prepare('DELETE FROM arena_profiles WHERE steamid = ?1').bind(steamid),
      db.prepare('DELETE FROM card_requests WHERE steamid = ?1').bind(steamid),
      db.prepare('DELETE FROM steam_link_sessions WHERE steamid = ?1').bind(steamid),
    ]);
    const changes = results.map((result) => Number(result?.meta?.changes ?? 0));
    const [selections, sessions, cards, duels, profiles, cardRequests, linkSessions] = changes;
    return json({ ok: true, removed: { selections, sessions, profiles, cards, duels, cardRequests, linkSessions } });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
