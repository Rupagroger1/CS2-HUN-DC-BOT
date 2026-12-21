// Az 1v1 weboldal statisztikái (a tulajdonos kérésére, 2026-12-07: heti/napi toplista, legaktívabbak, a ranglista
// változásai, győzelmi és fejlövés-arány). Séma-módosítás nélkül, a párbajnaplóból (arena_duels).
//
// Terhelés (a tulajdonos: „ne legyenek indokolatlan adatbázis-lekérdezések”): az elmúlt 7 nap párbajai (a futó
// szezonból) egy memóriás ablakban vannak. Az első feltöltés egyszer olvassa be őket (az időindexen), utána minden frissítés
// csak az új sorokat kéri le (id > az utolsó), ami a weboldal 30 mp-es élő adatánál néhány sor. A régi sorok kiesnek az
// ablakból; szezonváltáskor (vagy kézi nullázáskor) az ablak újraépül. A szezon egészére vonatkozó játékosonkénti adat
// (győzelmek fegyverenként, fejlövések) egy csoportosított lekérdezés, SEASON_CACHE_MS-ig megőrizve.
const { initDatabase } = require('../database');
const { duelDelta, RATED_V4_FAR_BASE } = require('./arenaRatings');
const { roundPoints } = require('./arenaSkill');
const { weekKeyOf, weekBounds } = require('./weeklyBoard');
const { weeklyKings } = require('./arenaStreaks');
const { isAnonymous } = require('./arenaAnonymous');

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WINDOW_MS = 7 * DAY_MS;
const PAGE = 5000;
const SEASON_CACHE_MS = 4 * 60_000;
const BOARD_LIMIT = 5;

function toInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

// A kések (knife_karambit, bayonet …) egy fegyvernek számítanak.
function weaponKey(weapon) {
  const key = String(weapon ?? '').toLowerCase().replace(/^weapon_/, '');
  if (!key) return null;
  if (key.startsWith('knife') || key === 'bayonet') return 'knife';
  return key.slice(0, 32);
}

class ArenaSiteStats {
  constructor({ ratings, guildId, now } = {}) {
    this.ratings = ratings ?? null;
    this.guildId = guildId ?? ratings?.guildId ?? null;
    this.now = now ?? (() => Date.now());
    // [{ id, w, l, rated, gain, loss, pts, hs, at }] id szerint növekvő sorrendben (pts: a győzelem pontja a fejlövés
    // nélkül, a heti királyokhoz).
    this.rows = null;
    this.lastId = 0;
    this.since = null;
    this.inflight = null;
    this.season = null;
  }

  windowStart(now) {
    return Math.max(this.ratings?.seasonSince?.(now) ?? 0, now - WINDOW_MS);
  }

  // A memóriás ablak és a szezonadat eldobása (egy játékos nullázása után a régi párbajai már nem számítanak; a
  // következő frissítés újraolvassa az ablakot). Futó frissítés közben annak a végét megvárja (az épp a sorokat tölti).
  invalidate() {
    const reset = () => {
      this.rows = null;
      this.lastId = 0;
      this.season = null;
    };
    if (this.inflight) return this.inflight.then(reset, reset);
    reset();
    return Promise.resolve();
  }

  // Az ablak frissítése (egyszerre egy fut; a többi hívó ugyanazt várja).
  refresh(now = this.now()) {
    if (!this.inflight) {
      this.inflight = this.refreshInternal(now).finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async refreshInternal(now) {
    if (!this.guildId) return 0;
    const since = this.ratings?.seasonSince?.(now) ?? 0;
    if (since !== this.since) {
      this.rows = null;
      this.lastId = 0;
      this.since = since;
      this.season = null;
    }
    const db = await initDatabase();
    const start = this.windowStart(now);
    const columns = `id, winner_steam_id64 AS winnerId, loser_steam_id64 AS loserId, winner_elo AS winnerElo,
      loser_elo AS loserElo, elo_change AS eloChange, loser_change AS loserChange, rated, headshot, occurred_at AS occurredAt`;
    let added = 0;
    if (!this.rows) {
      const rows = await db.all(
        `SELECT ${columns} FROM arena_duels WHERE guild_id = ? AND occurred_at >= ? ORDER BY occurred_at ASC, id ASC`,
        this.guildId, start,
      );
      this.rows = [];
      this.append(rows);
      this.rows.sort((a, b) => a.id - b.id);
      added = rows.length;
    } else {
      for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const rows = await db.all(
          `SELECT ${columns} FROM arena_duels WHERE guild_id = ? AND id > ? AND occurred_at >= ? ORDER BY id ASC LIMIT ${PAGE}`,
          this.guildId, this.lastId, start,
        );
        this.append(rows);
        added += rows.length;
        if (rows.length < PAGE) break;
      }
    }
    if (this.rows.length && this.rows[0].at < start) this.rows = this.rows.filter((row) => row.at >= start);
    return added;
  }

  append(rows) {
    for (const row of rows) {
      const rated = toInt(row.rated) >= 1;
      const { gain, loss, bonus } = duelDelta(row);
      // A távoli ELO 4-párbaj (≥ 85% esély; arenaRatings.js): az ELO-ba számít, a győzelmi sorozatba nem.
      const far = toInt(row.rated) >= RATED_V4_FAR_BASE && toInt(row.rated) < RATED_V4_FAR_BASE + 10;
      this.rows.push({
        id: toInt(row.id),
        w: String(row.winnerId),
        l: String(row.loserId),
        rated,
        gain: rated ? gain + bonus : 0,
        loss: rated ? loss : 0,
        pts: rated ? gain : 0,
        far,
        hs: toInt(row.headshot) === 1,
        at: toInt(row.occurredAt),
      });
      this.lastId = Math.max(this.lastId, toInt(row.id));
    }
  }

  // A párbajok száma az elmúlt órában és 24 órában, és hányan játszottak 24 óra alatt (a weboldal élő adatához).
  activity(now = this.now()) {
    const rows = this.rows ?? [];
    let hour = 0;
    let day = 0;
    const players = new Set();
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (row.at < now - DAY_MS) continue;
      day += 1;
      if (row.at >= now - HOUR_MS) hour += 1;
      // A törölt játékos névtelenített párbajai (arenaAnonymous.js): a párbaj számít, ő nem játékos.
      if (!isAnonymous(row.w)) players.add(row.w);
      if (!isAnonymous(row.l)) players.add(row.l);
    }
    return { hour, day, players: players.size };
  }

  // A weboldal pillanatképéhez (5 percenként): ranked a toplistások (getRankedPlayers, helyezés szerint).
  //  - moves: SteamID → { delta: ELO-változás 24 óra alatt, prevRank: a 24 órával korábbi helyezés, vagy null, ha akkor
  //    még nem volt a toplistán }
  //  - week: a hét (hétfő 0:00-tól, budapesti idő) legtöbb ELO-t szerzői, a mérlegükkel
  //  - active: az elmúlt 7 nap legtöbb párbajt vívói
  //  - totals: párbajok 24 óra / a héten / 7 nap, és hányan játszottak 24 óra / 7 nap alatt
  //  - kings: a hét sorozat- és fejlövéskirályai eddig (arenaStreaks.weeklyKings; a hét előtti, ablakban lévő párbajok a
  //    hét elején futó sorozatot is teljes hosszával számolják)
  board({ ranked = [], minDuels = 1, now = this.now() } = {}) {
    const rows = this.rows ?? [];
    const dayStart = now - DAY_MS;
    const weekStart = Math.max(weekBounds(weekKeyOf(now)).start, this.since ?? 0);
    const day = new Map();
    const week = new Map();
    const active = new Map();
    const players24 = new Set();
    let duels24 = 0;
    let duelsWeek = 0;
    // A törölt játékos névtelenített párbajai (arenaAnonymous.js): a másik félnek számítanak, ő maga egyik listán sincs.
    const bump = (map, id, field, value) => {
      if (isAnonymous(id)) return;
      const entry = map.get(id) ?? { delta: 0, wins: 0, losses: 0, duels: 0, all: 0 };
      entry[field] += value;
      map.set(id, entry);
    };
    for (const row of rows) {
      bump(active, row.w, 'duels', 1);
      bump(active, row.l, 'duels', 1);
      if (row.at >= weekStart) {
        duelsWeek += 1;
        if (row.rated) {
          bump(week, row.w, 'delta', row.gain);
          bump(week, row.w, 'wins', 1);
          bump(week, row.l, 'delta', -row.loss);
          bump(week, row.l, 'losses', 1);
        }
      }
      if (row.at >= dayStart) {
        duels24 += 1;
        if (!isAnonymous(row.w)) players24.add(row.w);
        if (!isAnonymous(row.l)) players24.add(row.l);
        // Minden párbaj (a nem számított is) benne van a játékos párbajszámában: a 24 órával korábbi listához mind le kell vonni.
        bump(day, row.w, 'all', 1);
        bump(day, row.l, 'all', 1);
        if (row.rated) {
          bump(day, row.w, 'delta', row.gain);
          bump(day, row.w, 'duels', 1);
          bump(day, row.l, 'delta', -row.loss);
          bump(day, row.l, 'duels', 1);
        }
      }
    }
    // A 24 órával korábbi sorrend: ELO most − a 24 órás változás; aki akkor még nem érte el a toplistához kellő
    // párbajszámot, az új a listán.
    const previous = ranked
      .map((player) => {
        const entry = day.get(player.steamId64);
        const duelsBefore = player.duels - (entry?.all ?? 0);
        return { id: player.steamId64, elo: Math.max(0, player.elo - (entry?.delta ?? 0)), wins: player.wins, listed: duelsBefore >= minDuels };
      })
      .filter((player) => player.listed)
      .sort((a, b) => b.elo - a.elo || b.wins - a.wins || (a.id < b.id ? -1 : 1));
    const prevRank = new Map(previous.map((player, index) => [player.id, index + 1]));
    const moves = new Map();
    for (const player of ranked) {
      // Az ELO 4 óta a pontok tizedesre pontosak: a mérleg is 0,1-re kerekítve (lebegőpontos maradék nélkül).
      moves.set(player.steamId64, { delta: roundPoints(day.get(player.steamId64)?.delta ?? 0), prevRank: prevRank.get(player.steamId64) ?? null });
    }
    const topOf = (map, score, filter) => [...map]
      .filter(([, entry]) => filter(entry))
      .sort(([idA, a], [idB, b]) => score(b) - score(a) || (idA < idB ? -1 : 1))
      .slice(0, BOARD_LIMIT)
      .map(([steamId64, entry]) => ({ steamId64, ...entry }));
    return {
      moves,
      week: topOf(week, (entry) => entry.delta, (entry) => entry.delta > 0)
        .map(({ steamId64, delta, wins, losses }) => ({ steamId64, delta: roundPoints(delta), wins, losses })),
      active: topOf(active, (entry) => entry.duels, (entry) => entry.duels > 0)
        .map(({ steamId64, duels }) => ({ steamId64, duels })),
      weekStart,
      // A távoli párbaj a sorozatban nem számít (sem győzelemként, sem vereségként; arenaStreaks.kingRow ugyanígy).
      kings: weeklyKings(rows.map((row) => (row.far ? { ...row, rated: false, pts: 0 } : row)), { weekStart }),
      totals: { day: duels24, week: duelsWeek, days7: rows.length, players24: players24.size, players7: active.size },
    };
  }

  // A szezon játékosonkénti adatai (győzelmek, fejlövéses győzelmek, a legtöbb győzelmet hozó fegyver) és a szezon
  // összesítője (párbajok, fejlövések). SEASON_CACHE_MS-ig megőrizve (a profilok és a toplista ugyanazt kapják).
  async seasonStats(now = this.now()) {
    if (!this.guildId) return { players: new Map(), duels: 0, headshots: 0 };
    const since = this.ratings?.seasonSince?.(now) ?? 0;
    if (this.season && this.season.since === since && now - this.season.at < SEASON_CACHE_MS) return this.season.value;
    const db = await initDatabase();
    const [rows, total] = await Promise.all([
      db.all(
        `SELECT winner_steam_id64 AS steamId64, weapon, COUNT(*) AS wins, SUM(headshot) AS hs
         FROM arena_duels WHERE guild_id = ? AND occurred_at >= ? AND rated >= 1
         GROUP BY winner_steam_id64, weapon`,
        this.guildId, since,
      ),
      db.get(
        'SELECT COUNT(*) AS duels, SUM(headshot) AS hs FROM arena_duels WHERE guild_id = ? AND occurred_at >= ?',
        this.guildId, since,
      ),
    ]);
    const players = new Map();
    for (const row of rows) {
      const id = String(row.steamId64);
      const entry = players.get(id) ?? { wins: 0, headshots: 0, weapons: new Map() };
      const wins = toInt(row.wins);
      entry.wins += wins;
      entry.headshots += toInt(row.hs);
      const key = weaponKey(row.weapon);
      if (key) entry.weapons.set(key, (entry.weapons.get(key) ?? 0) + wins);
      players.set(id, entry);
    }
    for (const entry of players.values()) {
      let best = null;
      for (const [weapon, wins] of entry.weapons) if (!best || wins > best.wins) best = { weapon, wins };
      entry.weapon = best?.weapon ?? null;
      entry.weaponWins = best?.wins ?? 0;
      delete entry.weapons;
    }
    const value = { players, duels: toInt(total?.duels), headshots: toInt(total?.hs) };
    this.season = { since, at: now, value };
    return value;
  }
}

module.exports = {
  ArenaSiteStats,
  weaponKey,
  _internal: { WINDOW_MS, DAY_MS, HOUR_MS },
};
