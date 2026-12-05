// Az 1v1 aréna nyilvános nyitása előtti ELO-nullázás, egyszer, a bot indulásakor (a tulajdonos kérése, 2026-12-05:
// „mindenkinek nullázd az ELO-ját a toplistában mindenhol”). Ugyanazt csinálja, mint az /admin aréna elo-nullázás
// megerősítése (ArenaRatings.resetAllRatings: előtte adatbázis-mentés, utána mindenki 0 ELO, 0–0, Silver I, archív
// nélkül), csak nem kell hozzá a gombot megnyomni.
//
// Egyszer fut: a végét az app_state `arena_launch_reset:<szerver>` kulcsa jelzi, és ha az /admin paranccsal már volt
// nullázás (manualResetAt), nem nulláz még egyszer (különben a nyitás után játszott párbajok is elvesznének).
//
// refreshEverywhere: a nullázás után rögtön frissíti a #1v1-szerver állapotkártyáját (toplista, legutóbbi párbajok),
// a weboldal toplistáját és a játékosprofilokat, hogy ne a következő ütemezett frissítésig (5–10 perc) látszódjon a régi.
const { initDatabase, withTransaction } = require('../database');

const LAUNCH_RESET_KEY = 'arena_launch_reset';
const LAUNCH_RESET_REASON = '1v1: ELO-nullázás a nyilvános nyitás előtt';

async function refreshEverywhere(client) {
  const steps = [
    ['állapotkártya', async () => {
      await client.arenaServer?.refreshTopThree?.();
      await client.arenaServer?.updateCard?.({ force: true });
    }],
    ['weboldal', () => client.websiteSync?.runOnce?.()],
    ['weboldal-profilok', () => client.arenaWebsite?.profilesOnce?.()],
  ];
  for (const [label, step] of steps) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await step();
    } catch (error) {
      console.warn(`1v1: a nullázás utáni frissítés (${label}) nem sikerült: ${error.message}`);
    }
  }
}

async function markDone(key, value, now) {
  await withTransaction('1v1 nyitási nullázás jelzője', async () => {
    const db = await initDatabase();
    const json = JSON.stringify(value);
    const updated = await db.run('UPDATE app_state SET state_json = ?, updated_at = ? WHERE state_key = ?', json, now, key);
    if (!Number(updated?.changes)) {
      await db.run('INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)', key, json, now);
    }
  });
}

// { status: 'reset' | 'already-done' | 'skipped-manual' | 'disabled', result? }
async function runLaunchResetOnce(client, { now = Date.now() } = {}) {
  const ratings = client?.arenaRatings;
  if (!ratings?.guildId) return { status: 'disabled' };
  const key = `${LAUNCH_RESET_KEY}:${ratings.guildId}`;
  const db = await initDatabase();
  if (await db.get('SELECT state_key FROM app_state WHERE state_key = ?', key)) return { status: 'already-done' };
  if (await ratings.loadManualReset() > 0) {
    await markDone(key, { at: now, skipped: 'manual-reset' }, now);
    return { status: 'skipped-manual' };
  }
  const result = await ratings.resetAllRatings({ reason: LAUNCH_RESET_REASON, now });
  await markDone(key, { at: now, players: result.players, ranked: result.ranked }, now);
  await refreshEverywhere(client);
  return { status: 'reset', result };
}

module.exports = {
  LAUNCH_RESET_REASON,
  refreshEverywhere,
  runLaunchResetOnce,
};
