// A tesztidőszak törlése, egyszer, a bot indulásakor (a tulajdonos kérése, 2026-12-10: „A tesztszezont meg a régi elokat
// meg mindent ami van a weboldalon meg még akárhol töröld. Az 1v1 szerver 2026. 12. 07. számít csak … azok az elok nem
// számítanak meg az a szezon se”). A tulajdonos döntése (2026-12-10): a mostani ELO-k maradnak, a rejtett tudásérték is
// törlődjön.
//
// 1. ArenaRatings.purgeTestSeason: adatbázis-mentés, majd törlődik a „Tesztszezon” (a profilok „Korábbi szezonok” része),
//    akik csak a tesztben játszottak, a tesztpárbajok naplója és a rejtett tudásérték.
// 2. ArenaPresence.reestimateSince: a játékidő becsült része csak a 2026-12-07 0:00 (magyar idő) óta játszott párbajokból.
// 3. A „múlt hét királya” (ArenaWeeklyKings), ha az a tesztidőszak hete volt: az eredménye törlődik (a hét maga lezárt
//    marad, nem hirdet újra).
// 4. Azonnali frissítés: állapotkártya, weboldal, és egy teljes profilszinkron (a csak teszt-játékosok profilja törlődik a
//    weboldalról, a többieké a „Korábbi szezonok” nélkül kerül fel).
//
// Egyszer fut: a végét az app_state `arena_test_purge:<szerver>` kulcsa jelzi.
const { initDatabase, withTransaction, getJsonState, setJsonState } = require('../database');
const { refreshEverywhere } = require('./arenaLaunchReset');

const TEST_PURGE_KEY = 'arena_test_purge';
// 2026-12-07 0:00 magyar idő (CET, UTC+1): innen számít az 1v1 szerver.
const LIVE_FROM_MS = Date.UTC(2026, 11, 6, 23, 0, 0);

async function markDone(key, value, now) {
  await withTransaction('1v1 tesztidőszak-törlés jelzője', async () => {
    const db = await initDatabase();
    const json = JSON.stringify(value);
    const updated = await db.run('UPDATE app_state SET state_json = ?, updated_at = ? WHERE state_key = ?', json, now, key);
    if (!Number(updated?.changes)) {
      await db.run('INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)', key, json, now);
    }
  });
}

// { status: 'purged' | 'already-done' | 'disabled', result?, playtime?, kings? }
async function runTestPurgeOnce(client, { now = Date.now() } = {}) {
  const ratings = client?.arenaRatings;
  if (!ratings?.guildId) return { status: 'disabled' };
  const key = `${TEST_PURGE_KEY}:${ratings.guildId}`;
  const db = await initDatabase();
  if (await db.get('SELECT state_key FROM app_state WHERE state_key = ?', key)) return { status: 'already-done' };
  const result = await ratings.purgeTestSeason();
  let playtime = null;
  try {
    playtime = await client.arenaPresence?.reestimateSince?.(LIVE_FROM_MS) ?? null;
  } catch (error) {
    console.warn(`1v1: a játékidő újrabecslése nem sikerült: ${error.message}`);
  }
  let kings = false;
  const kingsKey = client.arenaWeeklyKings?.stateKey;
  if (kingsKey) {
    try {
      const state = await getJsonState(kingsKey);
      const start = Number(state?.result?.start);
      if (state?.result && (!Number.isFinite(start) || start < LIVE_FROM_MS)) {
        await setJsonState(kingsKey, { ...state, result: null });
        client.arenaWeeklyKings.lastResult = null;
        kings = true;
      }
    } catch (error) {
      console.warn(`1v1: a teszthét királyainak törlése nem sikerült: ${error.message}`);
    }
  }
  await markDone(key, { at: now, ...result, playtime, kings }, now);
  // A profilok aláírásában nincs benne a lezárt szezonok listája: teljes szinkron kell, hogy mindenkié újra felkerüljön.
  if (client.arenaWebsite) client.arenaWebsite.lastFullAt = 0;
  await refreshEverywhere(client);
  return { status: 'purged', result, playtime, kings };
}

module.exports = {
  LIVE_FROM_MS,
  runTestPurgeOnce,
};
