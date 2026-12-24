// Egyszeri, visszamenőleges ELO-levonás a farmolásgyanús pároknál (a tulajdonos döntése, 2026-12-24: „Csak a gyanús
// pároktól”). A 2026-12-24-én szigorított szabály (arenaSkill.pairUnrated) visszajátszása ezeknek a pároknak a korábbi
// párbajain: amelyik ma már nem érne pontot, annak a nyereségét az esélyesebb fél elveszti, az ott elvesztett pontjait
// visszakapja. Az ellenfelek ELO-ja nem változik.
//
// - Pár: aminél a gyanús párok vizsgálata (arenaFarmSignals.js) szerint más az eredmény, amikor nem jár pont (rule jel).
// - A látható ELO és a rejtett tudásérték ugyanannyival csökken; különben a felzárkózás gyorsan visszaadná a pontokat.
// - A párbajnapló, a győzelmek, a vereségek és a legjobb ELO nem változik.
// - Csak elkészült adatbázis-mentés után, egy tranzakcióban, egyszer (app_state); a korábbi értékek ott megmaradnak, így
//   a levonás visszavonható.
// - A konzolra nem ír nevet (a telepítési napló nyilvános); a részletek a Discord-adminnaplóba mennek.
const { initDatabase, withTransaction } = require('../database');
const arenaSkill = require('./arenaSkill');
const { COUNTED_RULE_SINCE, reviewPairs } = require('./arenaFarmSignals');
const { protectedTierIndex } = require('./arenaTiers');
const { splitElo, fracOf } = require('./arenaRatings');

const STATE_KEY = 'arena_farm_correction_20261224';
// A tulajdonosnak bemutatott számítás ennyi játékost érintett. Ha az adatbázisból több jönne ki, nem ezt hagyta jóvá.
const MAX_PLAYERS = 4;
// Ha épp fut egy másik mentés (vagy nem sikerült), ennyiszer próbálja újra.
const BACKUP_TRIES = 10;
const BACKUP_WAIT_MS = 30_000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// Akiket nulláztak: az utolsó utólag nullázott párbajukig minden pontot érő párbajuk nullázott (az ellenfeleiknél csak a
// velük játszottak azok). A nullázott pontok náluk már elvesztek.
function resetPlayers(duels) {
  const seen = new Map();
  for (const duel of duels) {
    if (!duel.rated && !duel.voided) continue;
    for (const id of [duel.winnerId, duel.loserId]) {
      const state = seen.get(id) ?? { rated: false, voided: false, mixed: false };
      if (duel.rated) state.rated = true;
      else {
        state.voided = true;
        if (state.rated) state.mixed = true;
      }
      seen.set(id, state);
    }
  }
  return new Set([...seen].filter(([, state]) => state.voided && !state.mixed).map(([id]) => id));
}

// duels: a szezon párbajai időrendben (arenaRatings.getSeasonDuels). Az eredmény: [{ steamId64, cut, duels }], ahol a cut a
// levonandó pont, a duels a kieső párbajok száma.
function planCorrection(duels, { until = COUNTED_RULE_SINCE } = {}) {
  const past = duels.filter((duel) => duel.at < until);
  const reset = resetPlayers(past);
  const suspects = new Map(reviewPairs(past)
    .filter((pair) => pair.signals.some((signal) => signal.key === 'rule'))
    .map((pair) => [pairKey(pair.favourite, pair.other), { favourite: pair.favourite, history: [] }]));
  const cuts = new Map();
  for (const duel of past) {
    const pair = suspects.get(pairKey(duel.winnerId, duel.loserId));
    if (!pair) continue;
    const { favourite, history } = pair;
    const tally = (ms) => {
      const recent = history.filter((item) => item.at > duel.at - ms);
      const rated = recent.filter((item) => item.rated);
      const wins = (list) => list.filter((item) => item.winnerId === duel.winnerId).length;
      return { duels: recent.length, wins: wins(recent), rated: rated.length, ratedWins: wins(rated) };
    };
    const off = arenaSkill.pairUnrated({
      day: tally(arenaSkill.ONE_SIDED_WINDOW_MS), week: tally(arenaSkill.ONE_SIDED_LONG_WINDOW_MS),
    });
    const scored = duel.rated || duel.voided;
    history.push({ at: duel.at, winnerId: duel.winnerId, rated: scored && !off });
    if (!off || !scored || (duel.voided && reset.has(favourite))) continue;
    const entry = cuts.get(favourite) ?? { steamId64: favourite, cut: 0, duels: 0 };
    entry.cut += duel.winnerId === favourite ? duel.gain : -duel.loss;
    entry.duels += 1;
    cuts.set(favourite, entry);
  }
  return [...cuts.values()]
    .map((entry) => ({ ...entry, cut: arenaSkill.roundPoints(entry.cut) }))
    .filter((entry) => entry.cut > 0)
    .sort((a, b) => b.cut - a.cut);
}

async function backupDone(ratings, { tries, pause }) {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await ratings.backup?.('1v1: ELO-levonás a farmolásgyanús pároknál');
      if (result?.ok) return true;
      if (!ratings.backup || result?.reason === 'disabled') return false;
    } catch (error) {
      console.warn(`1v1 farmolás-levonás: a mentés nem sikerült (${error.message}).`);
    }
    // eslint-disable-next-line no-await-in-loop
    if (attempt < tries) await pause(BACKUP_WAIT_MS);
  }
  return false;
}

// { status: 'idle' | 'already' | 'nothing' | 'too-many' | 'no-backup' | 'done', players }
async function runFarmCorrection(client, { now = Date.now(), tries = BACKUP_TRIES, pause = wait, maxPlayers = MAX_PLAYERS } = {}) {
  const ratings = client?.arenaRatings;
  const guildId = ratings?.guildId;
  if (!guildId) return { status: 'idle' };
  const key = `${STATE_KEY}:${guildId}`;
  const applied = async (db) => Boolean(await db.get('SELECT state_key FROM app_state WHERE state_key = ?', key));
  if (await applied(await initDatabase())) return { status: 'already' };

  // A szezon kezdetéhez a kézi nullázás ideje is kell.
  await ratings.loadManualReset();
  const plan = planCorrection(await ratings.getSeasonDuels(now));
  if (!plan.length) return { status: 'nothing' };
  if (plan.length > maxPlayers) {
    console.warn(`1v1 farmolás-levonás: ${plan.length} játékost érintene a jóváhagyott ${maxPlayers} helyett, ezért nem történt semmi.`);
    return { status: 'too-many', players: plan.length };
  }
  if (!await backupDone(ratings, { tries, pause })) {
    console.warn('1v1 farmolás-levonás: nincs elkészült adatbázis-mentés, ezért nem történt semmi.');
    return { status: 'no-backup' };
  }

  const players = await withTransaction('1v1 farmolás-levonás', async () => {
    const db = await initDatabase();
    if (await applied(db)) return null;
    const done = [];
    for (const { steamId64, cut, duels } of plan) {
      // eslint-disable-next-line no-await-in-loop
      const row = await db.get(
        `SELECT name, elo, elo_frac AS eloFrac, rank_tier AS rankTier, skill FROM arena_players
         WHERE guild_id = ? AND steam_id64 = ?`,
        guildId, steamId64,
      );
      if (!row) continue;
      const before = Number(row.elo) + fracOf(row.eloFrac);
      const after = splitElo(Math.max(0, before - cut));
      const removed = arenaSkill.roundPoints(before - after.elo - (after.frac ?? 0));
      const skill = row.skill === null || row.skill === undefined ? null : Math.max(0, Number(row.skill) - removed);
      // eslint-disable-next-line no-await-in-loop
      await db.run(
        'UPDATE arena_players SET elo = ?, elo_frac = ?, rank_tier = ?, skill = ? WHERE guild_id = ? AND steam_id64 = ?',
        after.elo, after.frac, protectedTierIndex(after.elo, Number(row.rankTier)), skill, guildId, steamId64,
      );
      done.push({
        steamId64, name: row.name ?? null, duels, cut, removed, elo: after.elo,
        before: { elo: Number(row.elo), eloFrac: row.eloFrac ?? null, rankTier: row.rankTier ?? null, skill: row.skill ?? null },
      });
    }
    await db.run(
      'INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
      key, JSON.stringify({ at: now, players: done }), now,
    );
    return done;
  });
  if (!players) return { status: 'already' };
  console.log(`1v1 farmolás-levonás: kész, ${players.length} játékos ELO-ja csökkent (mentés: kész).`);
  await Promise.resolve(client.logManager?.log('admin', 'arena_farm_correction', { guildId, metadata: { players } }))
    .catch((error) => console.warn(`1v1 farmolás-levonás: az adminnapló nem sikerült (${error.message}).`));
  await require('./arenaRefresh').refreshEverywhere(client);
  return { status: 'done', players };
}

module.exports = { MAX_PLAYERS, STATE_KEY, planCorrection, runFarmCorrection };
