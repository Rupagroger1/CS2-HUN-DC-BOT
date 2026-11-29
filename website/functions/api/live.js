// POST /api/live – a bot 30 mp-enként ide küldi az élő adatot (Bearer SYNC_TOKEN): a Discord online- és hangszámát, az
// 1v1 szerver állapotát (pálya, létszám) és a friss párbajokat (a weboldal párbajfolyama). A D1-be kerül (a KV napi
// írási kerete ehhez kevés lenne), a /api/stats a teljes pillanatképpel összefésülve adja ki.
// A válaszban a függő (profilból kért) rangkártya-szerkesztők száma: ha van, a bot azonnal lekérdezi őket.
import { ensureArenaSchema, hasDb, isBot, json, readJson } from '../../lib/arenaApi.js';

const MAX_BYTES = 32 * 1024;
const MAX_FEED = 12;
// Az élő csapatkeresések (a bot legfeljebb 10-et küld; a csapattárs-oldal mutatja).
const MAX_LFG = 12;

function validLive(data) {
  return data
    && data.v === 1
    && typeof data.generatedAt === 'number'
    && (!data.stats || typeof data.stats === 'object')
    && (data.arena === null || data.arena === undefined || typeof data.arena === 'object')
    && (!data.feed || (Array.isArray(data.feed) && data.feed.length <= MAX_FEED))
    && (!data.lfg || (Array.isArray(data.lfg) && data.lfg.length <= MAX_LFG));
}

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !hasDb(env)) return json({ ok: false, error: 'not_configured' }, 503);
  if (!(await isBot(request, env))) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data, error } = await readJson(request, MAX_BYTES);
  if (error) return json({ ok: false, error }, error === 'too_large' ? 413 : 400);
  if (!validLive(data)) return json({ ok: false, error: 'invalid_live' }, 400);

  const db = env.CARD_DB;
  const now = Date.now();
  try {
    await ensureArenaSchema(db);
    const [, pending] = await db.batch([
      db.prepare(
        `INSERT INTO site_live (key, body, updated_at) VALUES ('live', ?1, ?2)
         ON CONFLICT (key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
      ).bind(JSON.stringify({ ...data, receivedAt: now }), now),
      db.prepare("SELECT COUNT(*) AS n FROM card_requests WHERE status = 'pending' AND created_at > ?1").bind(now - 10 * 60_000),
    ]);
    return json({ ok: true, cardRequests: pending.results?.[0]?.n ?? 0 });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
