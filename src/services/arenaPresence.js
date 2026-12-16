// Az 1v1 szerver jelenléte és a játékidő (a tulajdonos kérésére, 2026-12-07: „ki hány órát játszott”, „kik játszanak
// éppen”; az új tábla a tulajdonos jóváhagyásával).
//
// Forrás: a játékszerver pluginja (CS2HUN, ChallengeSync.cs) 3 mp-enként lekéri a futó kihívásokat, és a kérésben
// elküldi az arénákban (T vagy CT csapatban) lévő emberek SteamID-jét (GET /cs2-api/<kulcs>/challenges?online=…, üres
// szerveren üresen). Ez megbízható és pontos: a SteamID a játékszervertől jön, nem névből találgatjuk. A nézők és az
// !afk-ban lévők nincsenek benne, így a játékidő az arénában töltött idő.
//
// - Játékidő: két egymás utáni jelzés között eltelt időt annak írjuk jóvá, aki mindkettőben fent volt. Ha a jelzések
//   között MAX_BEAT_GAP_MS-nál több telik el (a plugin vagy a bot újraindult, hálózati hiba), azt az időt senkinek nem
//   írjuk jóvá (inkább kevesebb, mint több). A memóriában gyűlik, FLUSH_MS-enként (és leálláskor) kerül az adatbázisba,
//   egy-egy összevont írással.
// - Kezdőérték (egyszer, a bevezetéskor; a tulajdonos döntése: „becsléssel”): a megőrzött párbajnaplóból. Egy játékos
//   párbajai közt SESSION_GAP_MS-nál kisebb szünet egy ülés; az ülés hossza az első és az utolsó párbaj közti idő, plusz
//   SESSION_PAD_MS (az első párbaj és a belépés). Az estimated_seconds oszlopba kerül (külön a mérttől, így látszik, mennyi
//   a becslés); az app_state ARENA_PLAYTIME_SEED_KEY kulcsa jelzi, hogy lefutott.
// - Jelenlét (a weboldal „Most az arénákban” része): a legutóbbi jelzés SteamID-jei és hogy ki mióta van fent; ha a
//   jelzés FRESH_MS-nál régebbi, nem tudjuk (null).
const { initDatabase, isDatabaseUnavailableError, withTransaction } = require('../database');
const { isAnonymous } = require('./arenaAnonymous');

const MAX_BEAT_GAP_MS = 20_000;
const FRESH_MS = 20_000;
const FLUSH_MS = 2 * 60_000;
const SEED_DELAY_MS = 2 * 60_000;
const SESSION_GAP_MS = 5 * 60_000;
const SESSION_PAD_MS = 60_000;
const SEED_PAGE = 20_000;
const MAX_IDS = 64;
const WRITE_CHUNK = 50;
const ARENA_PLAYTIME_SEED_KEY = 'arena_playtime_seed';
const STEAM_ID64_PATTERN = /^7656\d{13}$/;

function toInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

// A párbajok idejéből becsült játékidő (ms): [{ at }] időrendben → összeg.
function estimateFromDuels(times) {
  if (!times.length) return 0;
  let total = 0;
  let start = times[0];
  let last = times[0];
  for (let i = 1; i < times.length; i += 1) {
    const at = times[i];
    if (at - last > SESSION_GAP_MS) {
      total += last - start + SESSION_PAD_MS;
      start = at;
    }
    last = at;
  }
  return total + last - start + SESSION_PAD_MS;
}

class ArenaPresence {
  constructor({ guildId, now } = {}) {
    this.guildId = guildId ?? null;
    this.now = now ?? (() => Date.now());
    this.lastBeatAt = 0;
    // SteamID → { since } (a legutóbbi jelzés szerint fent lévők).
    this.online = new Map();
    // SteamID → { ms, firstAt, lastAt } (még nem mentett játékidő).
    this.pending = new Map();
    this.flushTimer = null;
    this.seedTimer = null;
    this.flushing = null;
    this.warned = false;
  }

  // Egy jelzés a pluginból: az arénákban lévők SteamID-je.
  note(steamIds, at = this.now()) {
    const ids = [...new Set((steamIds ?? []).map(String))].filter((id) => STEAM_ID64_PATTERN.test(id)).slice(0, MAX_IDS);
    const gap = this.lastBeatAt > 0 ? at - this.lastBeatAt : 0;
    const credit = gap > 0 && gap <= MAX_BEAT_GAP_MS ? gap : 0;
    const next = new Map();
    for (const id of ids) {
      const previous = credit > 0 ? this.online.get(id) : null;
      next.set(id, { since: previous?.since ?? at });
      if (previous) {
        const entry = this.pending.get(id) ?? { ms: 0, firstAt: previous.since, lastAt: at };
        entry.ms += credit;
        entry.lastAt = at;
        this.pending.set(id, entry);
      }
    }
    this.online = next;
    this.lastBeatAt = at;
  }

  isFresh(at = this.now()) {
    return this.lastBeatAt > 0 && at - this.lastBeatAt <= FRESH_MS;
  }

  // A most fent lévők: [{ steamId64, since }], vagy null, ha a jelzés nem friss (nem tudjuk).
  roster(at = this.now()) {
    if (!this.isFresh(at)) return null;
    return [...this.online].map(([steamId64, { since }]) => ({ steamId64, since }));
  }

  start() {
    if (this.flushTimer || !this.guildId) return;
    this.flushTimer = setInterval(() => void this.flush(), FLUSH_MS);
    this.flushTimer.unref?.();
    this.seedTimer = setTimeout(() => {
      this.seedTimer = null;
      this.seedEstimates().catch((error) => {
        if (!isDatabaseUnavailableError(error)) console.warn(`1v1 játékidő: a becsült kezdőérték nem számolható: ${error.message}`);
      });
    }, SEED_DELAY_MS);
    this.seedTimer.unref?.();
  }

  stop() {
    clearInterval(this.flushTimer);
    clearTimeout(this.seedTimer);
    this.flushTimer = null;
    this.seedTimer = null;
  }

  // A gyűlt játékidő mentése (egész másodpercek; a maradék a memóriában marad a következő mentésig).
  flush() {
    if (!this.flushing) {
      this.flushing = this.flushInternal().finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing;
  }

  async flushInternal() {
    if (!this.guildId || !this.pending.size) return 0;
    const rows = [];
    for (const [id, entry] of this.pending) {
      const seconds = Math.floor(entry.ms / 1000);
      if (seconds <= 0) continue;
      rows.push({ id, seconds, firstAt: entry.firstAt, lastAt: entry.lastAt });
      entry.ms -= seconds * 1000;
    }
    for (const row of rows) {
      const entry = this.pending.get(row.id);
      if (entry && entry.ms <= 0) this.pending.delete(row.id);
    }
    if (!rows.length) return 0;
    try {
      const db = await initDatabase();
      for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
        const part = rows.slice(i, i + WRITE_CHUNK);
        // eslint-disable-next-line no-await-in-loop
        await db.run(
          `INSERT INTO arena_playtime (guild_id, steam_id64, seconds, estimated_seconds, first_seen_at, last_seen_at)
           VALUES ${part.map(() => '(?, ?, ?, 0, ?, ?)').join(', ')}
           ON CONFLICT(guild_id, steam_id64) DO UPDATE SET
             seconds = seconds + excluded.seconds,
             last_seen_at = excluded.last_seen_at`,
          ...part.flatMap((row) => [this.guildId, row.id, row.seconds, row.firstAt, row.lastAt]),
        );
      }
      this.warned = false;
      return rows.length;
    } catch (error) {
      // Visszatesszük, a következő mentés újrapróbálja.
      for (const row of rows) {
        const entry = this.pending.get(row.id) ?? { ms: 0, firstAt: row.firstAt, lastAt: row.lastAt };
        entry.ms += row.seconds * 1000;
        this.pending.set(row.id, entry);
      }
      if (!this.warned && !isDatabaseUnavailableError(error)) {
        this.warned = true;
        console.warn(`1v1 játékidő: a mentés nem sikerült (újrapróbálja): ${error.message}`);
      }
      return 0;
    }
  }

  // A becsült kezdőérték a megőrzött párbajnaplóból (egyszer).
  async seedEstimates() {
    if (!this.guildId) return null;
    const db = await initDatabase();
    const done = await db.get('SELECT state_key FROM app_state WHERE state_key = ?', ARENA_PLAYTIME_SEED_KEY);
    if (done) return null;
    const times = new Map();
    let lastId = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.all(
        `SELECT id, winner_steam_id64 AS winnerId, loser_steam_id64 AS loserId, occurred_at AS at
         FROM arena_duels WHERE guild_id = ? AND id > ? ORDER BY id ASC LIMIT ${SEED_PAGE}`,
        this.guildId, lastId,
      );
      for (const row of rows) {
        const at = toInt(row.at);
        for (const id of [String(row.winnerId), String(row.loserId)]) {
          // A törölt játékos névtelenített párbajai (arenaAnonymous.js): neki nincs játékideje.
          if (isAnonymous(id)) continue;
          if (!times.has(id)) times.set(id, []);
          times.get(id).push(at);
        }
        lastId = Math.max(lastId, toInt(row.id));
      }
      if (rows.length < SEED_PAGE) break;
    }
    const rows = [];
    for (const [id, list] of times) {
      if (!STEAM_ID64_PATTERN.test(id)) continue;
      list.sort((a, b) => a - b);
      rows.push({ id, seconds: Math.round(estimateFromDuels(list) / 1000), firstAt: list[0], lastAt: list[list.length - 1] });
    }
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      const part = rows.slice(i, i + WRITE_CHUNK);
      // eslint-disable-next-line no-await-in-loop
      await db.run(
        `INSERT INTO arena_playtime (guild_id, steam_id64, seconds, estimated_seconds, first_seen_at, last_seen_at)
         VALUES ${part.map(() => '(?, ?, 0, ?, ?, ?)').join(', ')}
         ON CONFLICT(guild_id, steam_id64) DO UPDATE SET
           estimated_seconds = excluded.estimated_seconds,
           first_seen_at = excluded.first_seen_at`,
        ...part.flatMap((row) => [this.guildId, row.id, row.seconds, row.firstAt, row.lastAt]),
      );
    }
    const now = this.now();
    await db.run(
      'INSERT OR IGNORE INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
      ARENA_PLAYTIME_SEED_KEY, JSON.stringify({ at: now, players: rows.length, sessionGapMs: SESSION_GAP_MS }), now,
    );
    console.log(`1v1 játékidő: becsült kezdőérték ${rows.length} játékosnak a párbajnaplóból.`);
    return rows.length;
  }

  // A becsült rész újraszámolása csak a fromMs óta játszott párbajokból (a tulajdonos kérése, 2026-12-10: az 1v1 szerver
  // 2026-12-07 óta számít, a tesztidőszak játékideje ne látszódjon). A mérés kezdete (a becslés lefutása, app_state) utáni
  // időt a mért rész adja, azt nem bántjuk; akinek így semmi sem marad, annak a sora törlődik. Vissza: { players, removed }
  // vagy null, ha a becslés még le sem futott.
  async reestimateSince(fromMs) {
    if (!this.guildId) return null;
    const db = await initDatabase();
    const seed = await db.get('SELECT state_json AS json FROM app_state WHERE state_key = ?', ARENA_PLAYTIME_SEED_KEY);
    if (!seed) return null;
    let seedAt = 0;
    try {
      seedAt = toInt(JSON.parse(seed.json ?? '{}')?.at);
    } catch {
      seedAt = 0;
    }
    if (seedAt <= 0) return null;
    const times = new Map();
    let lastId = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.all(
        `SELECT id, winner_steam_id64 AS winnerId, loser_steam_id64 AS loserId, occurred_at AS at
         FROM arena_duels WHERE guild_id = ? AND id > ? AND occurred_at >= ? AND occurred_at <= ? ORDER BY id ASC LIMIT ${SEED_PAGE}`,
        this.guildId, lastId, fromMs, seedAt,
      );
      for (const row of rows) {
        const at = toInt(row.at);
        for (const id of [String(row.winnerId), String(row.loserId)]) {
          // A törölt játékos névtelenített párbajai (arenaAnonymous.js): neki nincs játékideje.
          if (isAnonymous(id)) continue;
          if (!times.has(id)) times.set(id, []);
          times.get(id).push(at);
        }
        lastId = Math.max(lastId, toInt(row.id));
      }
      if (rows.length < SEED_PAGE) break;
    }
    return withTransaction('1v1 játékidő újrabecslése', async () => {
      const tx = await initDatabase();
      await tx.run('UPDATE arena_playtime SET estimated_seconds = 0 WHERE guild_id = ?', this.guildId);
      let players = 0;
      for (const [id, list] of times) {
        if (!STEAM_ID64_PATTERN.test(id)) continue;
        list.sort((a, b) => a - b);
        const seconds = Math.round(estimateFromDuels(list) / 1000);
        if (seconds <= 0) continue;
        // eslint-disable-next-line no-await-in-loop
        const updated = await tx.run(
          'UPDATE arena_playtime SET estimated_seconds = ? WHERE guild_id = ? AND steam_id64 = ?',
          seconds, this.guildId, id,
        );
        if (toInt(updated?.changes)) players += 1;
      }
      const removed = await tx.run(
        'DELETE FROM arena_playtime WHERE guild_id = ? AND seconds = 0 AND estimated_seconds = 0',
        this.guildId,
      );
      return { players, removed: toInt(removed?.changes), seedAt };
    });
  }

  // Játékidő másodpercben (mért + becsült, a még nem mentett résszel együtt): Map(SteamID → másodperc).
  async playtimeOf(steamIds) {
    const ids = [...new Set((steamIds ?? []).map(String))].filter((id) => STEAM_ID64_PATTERN.test(id));
    const result = new Map();
    if (!this.guildId || !ids.length) return result;
    const db = await initDatabase();
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.all(
        `SELECT steam_id64 AS steamId64, seconds + estimated_seconds AS total FROM arena_playtime
         WHERE guild_id = ? AND steam_id64 IN (${part.map(() => '?').join(', ')})`,
        this.guildId, ...part,
      );
      for (const row of rows) result.set(String(row.steamId64), toInt(row.total));
    }
    for (const id of ids) {
      const extra = Math.floor((this.pending.get(id)?.ms ?? 0) / 1000);
      if (extra > 0) result.set(id, (result.get(id) ?? 0) + extra);
    }
    return result;
  }

  // A legtöbbet játszók és az összes játékidő: { top: [{ steamId64, seconds }], totalSeconds, players }.
  async summary(limit = 5) {
    if (!this.guildId) return { top: [], totalSeconds: 0, players: 0 };
    const db = await initDatabase();
    const [top, sum] = await Promise.all([
      db.all(
        `SELECT steam_id64 AS steamId64, seconds + estimated_seconds AS total FROM arena_playtime
         WHERE guild_id = ? ORDER BY seconds + estimated_seconds DESC, steam_id64 ASC LIMIT ?`,
        this.guildId, Math.max(1, Math.min(20, toInt(limit) || 5)),
      ),
      db.get(
        'SELECT SUM(seconds + estimated_seconds) AS total, COUNT(*) AS players FROM arena_playtime WHERE guild_id = ?',
        this.guildId,
      ),
    ]);
    return {
      top: top.map((row) => ({ steamId64: String(row.steamId64), seconds: toInt(row.total) })),
      totalSeconds: toInt(sum?.total),
      players: toInt(sum?.players),
    };
  }
}

module.exports = {
  ArenaPresence,
  estimateFromDuels,
  ARENA_PLAYTIME_SEED_KEY,
  _internal: { MAX_BEAT_GAP_MS, FRESH_MS, SESSION_GAP_MS, SESSION_PAD_MS },
};
