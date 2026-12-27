// POST /api/arena/profiles – a bot ide tölti fel a játékosprofilokat (Bearer SYNC_TOKEN), részletekben (legfeljebb 25
// profil egy kérésben, a D1 kérésenkénti lekérdezés-kerete miatt).
//   { v: 1, generatedAt, ranks?: { generatedAt, total, ranks: { <slug>: <helyezés> } }, profiles: [ { slug, steamid, body } ],
//     remove?: [slug], prune?: true }
// A ranks a profilok helyezése (egy sor, minden szinkronkor); a body a nyilvános profil (cs2hun.hu/jatekos/<slug>), a
// steamid csak a saját profil megkereséséhez kell, a nyilvános Steam-linkhez a body.steam való. prune: a ranks-ban nem szereplő profilok
// (képeik és párbajnaplójuk) törlése – a teljes szinkron végén.
import { DUEL_KEYS, dropDuels, ensureArenaSchema, hasDb, isBot, isSlug, isSteamId, json, readJson } from '../../../lib/arenaApi.js';

const MAX_BYTES = 512 * 1024;
const MAX_PROFILES = 25;
const MAX_REMOVE = 200;
const MAX_BODY_CHARS = 24 * 1024;

function validProfile(entry) {
  return entry && isSlug(entry.slug) && isSteamId(entry.steamid) && entry.body && typeof entry.body === 'object'
    && typeof entry.body.name === 'string' && Number.isFinite(entry.body.elo);
}

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BYTES);
  if (error) return json({ ok: false, error }, error === 'too_large' ? 413 : 400);
  const profiles = Array.isArray(data?.profiles) ? data.profiles : [];
  const remove = Array.isArray(data?.remove) ? data.remove : [];
  const ranks = data?.ranks;
  if (data?.v !== 1 || profiles.length > MAX_PROFILES || remove.length > MAX_REMOVE
    || !profiles.every(validProfile) || !remove.every(isSlug)
    || (ranks !== undefined && (!ranks || typeof ranks.ranks !== 'object' || Array.isArray(ranks.ranks)
      || !Object.keys(ranks.ranks).every(isSlug)))) {
    return json({ ok: false, error: 'invalid_profiles' }, 400);
  }
  const bodies = profiles.map((entry) => JSON.stringify(entry.body));
  if (bodies.some((body) => body.length > MAX_BODY_CHARS)) return json({ ok: false, error: 'too_large' }, 413);

  const db = env.CARD_DB;
  const now = Date.now();
  const statements = [];
  if (ranks !== undefined) {
    statements.push(db.prepare(
      `INSERT INTO site_live (key, body, updated_at) VALUES ('arena_ranks', ?1, ?2)
       ON CONFLICT (key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
    ).bind(JSON.stringify(ranks), now));
  }
  profiles.forEach((entry, index) => {
    statements.push(db.prepare(
      `INSERT INTO arena_profiles (slug, steamid, body, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (slug) DO UPDATE SET steamid = excluded.steamid, body = excluded.body, updated_at = excluded.updated_at`,
    ).bind(entry.slug, entry.steamid, bodies[index], now));
  });
  if (remove.length) {
    const list = JSON.stringify(remove);
    statements.push(db.prepare('DELETE FROM arena_profiles WHERE slug IN (SELECT value FROM json_each(?1))').bind(list));
    statements.push(db.prepare('DELETE FROM arena_cards WHERE slug IN (SELECT value FROM json_each(?1))').bind(list));
    statements.push(dropDuels(db, remove));
  }
  if (data.prune === true && ranks !== undefined) {
    const keep = JSON.stringify(Object.keys(ranks.ranks));
    statements.push(db.prepare('DELETE FROM arena_profiles WHERE slug NOT IN (SELECT value FROM json_each(?1))').bind(keep));
    statements.push(db.prepare('DELETE FROM arena_cards WHERE slug NOT IN (SELECT value FROM json_each(?1))').bind(keep));
    statements.push(db.prepare(
      `DELETE FROM site_live WHERE ${DUEL_KEYS} AND substr(key, 7, 10) NOT IN (SELECT value FROM json_each(?1))`,
    ).bind(keep));
  }
  try {
    await ensureArenaSchema(db);
    if (statements.length) await db.batch(statements);
    const cards = await db.prepare('SELECT slug, version FROM arena_cards').all();
    // A bot ebből tudja, melyik profilképet kell (újra) feltöltenie.
    return json({ ok: true, saved: profiles.length, cards: Object.fromEntries((cards.results ?? []).map((row) => [row.slug, row.version])) });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
