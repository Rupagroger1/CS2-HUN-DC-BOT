// Egy játékos 1v1-adatainak törlése (src/services/arenaPlayerErasure.js; a tulajdonos kérése, 2026-12-16) kamu adatokkal:
// memóriás adatbázis valódi párbajokkal (arenaRatings.recordDuel), kamu weboldal, virtuális óra; hálózat nincs.
// Futtatás a tároló gyökeréből:
//   node scripts/arena-test/erasure.js
//
// Végigjárja:
//  - a törölt játékos ELO-sora, szezoneredménye, játékideje és Steam-összekötése (az igazolással és a megosztással együtt)
//    eltűnik, a párbajai névtelenítve maradnak; a heti királyok közül kikerül;
//  - a többi játékos ELO-ja, győzelmei, vereségei, szezoneredménye, játékideje, összekötése és párbajelőzménye nem változik
//    (a törölttel vívott párbajai névtelen ellenféllel maradnak meg);
//  - a weboldal-lépés (POST /api/arena/erase) és hibánál az újrapróbálás; a jelző (app_state) nem tartalmazza a SteamID-t;
//    másodszorra nem fut le;
//  - a névtelen „játékos” egyik listán sincs (heti, aktív, hányan játszottak, heti királyok), és nem kap játékidőt.
const { boot, createRunner, src } = require('../economy-test/harness.js');

const MINUTE = 60_000;

(async () => {
  // 2026. december 14., hétfő 12:00 (UTC).
  const env = await boot({ seed: 41, start: Date.UTC(2026, 11, 14, 12, 0, 0) });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const { ArenaSiteStats } = require(src('services/arenaSiteStats.js'));
  const { weeklyKings } = require(src('services/arenaStreaks.js'));
  const { getJsonState, setJsonState } = require(src('database.js'));
  const { isLinkVerified, isLinkShared, getLinkedSteamId } = require(src('services/steamLinkService.js'));
  const { ANONYMOUS_ID } = require(src('services/arenaAnonymous.js'));
  const { runPlayerErasures, ERASURE_KEY, ERASURE_REQUESTS } = require(src('services/arenaPlayerErasure.js'));
  const guildId = world.guild.id;
  const raw = () => env.db.raw;

  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 20, minDuels: 2 });
  const ERASED = '76561198000000099';
  const OTHER_ERASED = '76561198000000098';
  const A = '76561198000000011';
  const B = '76561198000000022';
  const names = { [ERASED]: 'Törlendő', [OTHER_ERASED]: 'Másik', [A]: 'Alfa', [B]: 'Bravo' };
  let seq = 0;
  const duel = async (winner, loser, { hs = false } = {}) => {
    seq += 1;
    await ratings.recordDuel({
      winner: { steamId64: winner, name: names[winner] },
      loser: { steamId64: loser, name: names[loser] },
      weapon: 'ak47',
      headshot: hs,
      occurredAt: Date.now(),
      eventKey: `e${seq}`,
    });
    await env.advance(MINUTE);
  };

  // A törlendő játékos a hét legjobb sorozata (5 győzelem egymás után) és fejlövéskirálya.
  for (let i = 0; i < 5; i += 1) await duel(ERASED, i % 2 ? A : B, { hs: true });
  await duel(A, ERASED);
  await duel(A, B);
  await duel(A, B);
  await duel(B, A);
  await duel(OTHER_ERASED, B);
  await duel(B, OTHER_ERASED);

  // Szezoneredmény, játékidő, Steam-összekötés (igazolással és megosztással), heti királyok.
  for (const id of [ERASED, A]) {
    await raw().run(
      `INSERT INTO arena_season_results (guild_id, season_key, steam_id64, name, elo, best_elo, wins, losses, final_rank)
       VALUES (?, 'szezon-1', ?, ?, 1200, 1300, 10, 5, 1)`,
      guildId, id, names[id],
    );
    await raw().run(
      `INSERT INTO arena_playtime (guild_id, steam_id64, seconds, estimated_seconds, first_seen_at, last_seen_at)
       VALUES (?, ?, 3600, 600, ?, ?)`,
      guildId, id, Date.now() - 86_400_000, Date.now(),
    );
  }
  const DISCORD_ERASED = '100000000000000099';
  const DISCORD_A = '100000000000000011';
  for (const [discordId, steamId] of [[DISCORD_ERASED, ERASED], [DISCORD_A, A]]) {
    await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
      discordId, steamId, Date.now(), Date.now());
    await setJsonState(`steam_link_verified:${discordId}`, { steamId, name: names[steamId], avatar: null, at: Date.now() });
    await setJsonState(`steam_link_share:${discordId}`, { shared: true, updatedAt: Date.now() });
  }
  const KINGS_KEY = `arena:weekly-kings:${guildId}`;
  await setJsonState(KINGS_KEY, {
    week: '2026-W50',
    result: {
      week: '2026-W50', start: 0, end: 1, credits: 500,
      streak: [{ steamId64: ERASED, name: names[ERASED], discordId: DISCORD_ERASED, streak: 7 }, { steamId64: A, name: 'Alfa', discordId: DISCORD_A, streak: 4 }],
      headshot: [{ steamId64: A, name: 'Alfa', discordId: DISCORD_A, headshots: 3, wins: 5 }],
    },
    postedAt: Date.now(),
  });

  // Kamu kliens: kamu weboldal (a kéréseit rögzíti), a heti királyok kulcsa, a memóriás párbajablak.
  const siteStats = new ArenaSiteStats({ ratings, guildId });
  await siteStats.refresh();
  const calls = [];
  let websiteFails = false;
  const order = [];
  const client = {
    arenaRatings: ratings,
    arenaWeeklyKings: { stateKey: KINGS_KEY, lastResult: null },
    arenaSiteStats: siteStats,
    arenaServer: { refreshTopThree: async () => order.push('kártya'), updateCard: async () => {} },
    websiteSync: { runOnce: async () => order.push('élő adat') },
    arenaWebsite: {
      enabled: true,
      lastFullAt: 12345,
      profileInflight: null,
      profilesOnce: async () => order.push(`profilok (teljes: ${client.arenaWebsite.lastFullAt === 0})`),
      request: async (path, body) => {
        calls.push({ path, body });
        order.push('weboldal-törlés');
        if (websiteFails) throw new Error('HTTP 404');
        return { ok: true, removed: { selections: 1, sessions: 2, profiles: 1, cards: 1, cardRequests: 0, linkSessions: 0 } };
      },
    },
  };

  const snapshot = async (id) => ({
    player: await raw().get('SELECT elo, best_elo, wins, losses, elo_frac, skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, id),
    season: await raw().get('SELECT * FROM arena_season_results WHERE steam_id64 = ?', id),
    playtime: await raw().get('SELECT seconds, estimated_seconds FROM arena_playtime WHERE steam_id64 = ?', id),
    duels: (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE winner_steam_id64 = ? OR loser_steam_id64 = ?', id, id)).n,
    recent: (await ratings.getRecentDuels(id, 20)).map((d) => `${d.won}/${d.change}/${d.occurredAt}`),
  });
  const beforeA = await snapshot(A);
  const beforeB = await snapshot(B);
  const erasedDuels = (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE winner_steam_id64 = ? OR loser_steam_id64 = ?', ERASED, ERASED)).n;
  const totalDuels = (await raw().get('SELECT COUNT(*) AS n FROM arena_duels')).n;
  const boardBefore = siteStats.board({ ranked: [] });
  const scheduled = [];

  await section('A kérések listája', async () => {
    check('L1 a tulajdonos kérése benne van (SteamID-mintás, egyedi azonosítóval)',
      ERASURE_REQUESTS.length >= 1 && ERASURE_REQUESTS.every((r) => /^7656119\d{10}$/.test(r.steamId64) && r.id)
        && new Set(ERASURE_REQUESTS.map((r) => r.id)).size === ERASURE_REQUESTS.length,
      JSON.stringify(ERASURE_REQUESTS));
    check('L2 előtte: a törlendő a heti lista és a királyok élén van',
      boardBefore.kings.streak[0]?.steamId64 === ERASED && boardBefore.active.some((e) => e.steamId64 === ERASED),
      JSON.stringify(boardBefore.kings));

  });
  await section('Törlés (adatbázis és weboldal)', async () => {
    const first = await runPlayerErasures(client, { requests: [{ id: 'proba-1', steamId64: ERASED }], schedule: (fn, ms) => scheduled.push({ fn, ms }) });
    check('T1 lefutott', first.length === 1 && first[0].status === 'erased', JSON.stringify(first));
    check('T2 az ELO-sora (ELO, rang, győzelmek, tudásérték) törölve',
      !(await raw().get('SELECT 1 AS x FROM arena_players WHERE steam_id64 = ?', ERASED)));
    check('T3 a szezoneredménye és a játékideje törölve',
      !(await raw().get('SELECT 1 AS x FROM arena_season_results WHERE steam_id64 = ?', ERASED))
        && !(await raw().get('SELECT 1 AS x FROM arena_playtime WHERE steam_id64 = ?', ERASED)));
    check('T4 a Steam-összekötése, az igazolása és a megosztása törölve',
      (await getLinkedSteamId(DISCORD_ERASED)) === null && !(await isLinkVerified(DISCORD_ERASED, ERASED))
        && !(await isLinkShared(DISCORD_ERASED)));
    const anon = (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE winner_steam_id64 = ? OR loser_steam_id64 = ?', ANONYMOUS_ID, ANONYMOUS_ID)).n;
    const left = (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE winner_steam_id64 = ? OR loser_steam_id64 = ?', ERASED, ERASED)).n;
    check('T5 a párbajai névtelenítve maradnak (a SteamID sehol)', left === 0 && anon === erasedDuels
      && (await raw().get('SELECT COUNT(*) AS n FROM arena_duels')).n === totalDuels, `maradt ${left}, névtelen ${anon}/${erasedDuels}`);
    const kings = await getJsonState(KINGS_KEY);
    check('T6 a heti királyok közül kikerült, a többiek maradnak',
      !JSON.stringify(kings).includes(ERASED) && kings.result.streak.length === 1 && kings.result.streak[0].steamId64 === A
        && kings.result.headshot.length === 1 && JSON.stringify(client.arenaWeeklyKings.lastResult) === JSON.stringify(kings.result),
      JSON.stringify(kings.result));
    check('T7 a weboldal-törlés a SteamID-vel ment ki', calls.length === 1 && calls[0].path === '/api/arena/erase'
      && JSON.stringify(calls[0].body) === JSON.stringify({ v: 1, steamid: ERASED }), JSON.stringify(calls));
    check('T8 előbb teljes profilszinkron (a profilt is törli), utána a weboldal-törlés',
      order.indexOf('profilok (teljes: true)') >= 0 && order.indexOf('profilok (teljes: true)') < order.indexOf('weboldal-törlés')
        && order.includes('kártya') && order.includes('élő adat'), order.join(' → '));
    const marker = await getJsonState(`${ERASURE_KEY}:proba-1`);
    check('T9 a jelző kész, és nincs benne a SteamID', marker?.db?.players === 1 && marker.website === 'done'
      && !JSON.stringify(marker).includes(ERASED), JSON.stringify(marker));
    check('T10 nincs ütemezett újrapróbálás', scheduled.length === 0);

  });
  await section('A többi játékos adata nem változik', async () => {
    const afterA = await snapshot(A);
    const afterB = await snapshot(B);
    check('M1 Alfa: ELO, győzelem, vereség, szezon, játékidő, párbajok, előzmények ugyanazok',
      JSON.stringify(afterA) === JSON.stringify(beforeA), `${JSON.stringify(beforeA)}\n      ${JSON.stringify(afterA)}`);
    check('M2 Bravo ugyanígy', JSON.stringify(afterB) === JSON.stringify(beforeB));
    check('M3 Alfa összekötése és igazolása megvan',
      (await getLinkedSteamId(DISCORD_A)) === A && (await isLinkVerified(DISCORD_A, A)) && (await isLinkShared(DISCORD_A)));
    const recentA = await ratings.getRecentDuels(A, 20);
    check('M4 Alfa előzményében a törölt ellenfél névtelen (azonosító: névtelen, név nincs)',
      recentA.some((d) => d.opponentId === ANONYMOUS_ID && d.opponentName === null) && !recentA.some((d) => d.opponentId === ERASED));
    const rivalsA = await ratings.getRivals(A);
    check('M4b Alfa mérlegében sem a törölt, sem a névtelen ellenfél nincs, a többiek igen',
      rivalsA.length > 0 && !rivalsA.some((row) => row.opponentId === ERASED || row.opponentId === ANONYMOUS_ID), JSON.stringify(rivalsA));
    check('M5 a legutóbbi párbajok listájában sincs a neve', !(await ratings.getLatestDuels(20)).some((d) => d.winnerId === ERASED || d.loserId === ERASED || d.winnerName === names[ERASED] || d.loserName === names[ERASED]));

  });
  await section('A névtelen „játékos” egyik listán sincs', async () => {
    await siteStats.refresh();
    const board = siteStats.board({ ranked: [] });
    const ids = (list) => list.map((e) => e.steamId64);
    check('N1 a párbajablak újratöltődött (a SteamID nincs benne)', !siteStats.rows.some((r) => r.w === ERASED || r.l === ERASED));
    check('N2 heti és aktív lista: se ő, se a névtelen', ![...ids(board.week), ...ids(board.active)].some((id) => id === ERASED || id === ANONYMOUS_ID),
      JSON.stringify({ week: board.week, active: board.active }));
    check('N3 a heti királyok között sincs (a sorozatkirály most más vagy senki)',
      ![...ids(board.kings.streak), ...ids(board.kings.headshot)].some((id) => id === ERASED || id === ANONYMOUS_ID), JSON.stringify(board.kings));
    check('N4 a párbajok száma ugyanannyi, a játékosoké eggyel kevesebb', board.totals.days7 === boardBefore.totals.days7
      && board.totals.players7 === boardBefore.totals.players7 - 1, `${JSON.stringify(boardBefore.totals)} → ${JSON.stringify(board.totals)}`);
    check('N5 az élő adat „hányan játszottak” száma is', siteStats.activity().players === 3, JSON.stringify(siteStats.activity()));
    const direct = weeklyKings([
      { id: 1, w: ANONYMOUS_ID, l: A, rated: true, pts: 10, hs: true, at: 10 },
      { id: 2, w: ANONYMOUS_ID, l: B, rated: true, pts: 10, hs: true, at: 11 },
      { id: 3, w: ANONYMOUS_ID, l: A, rated: true, pts: 10, hs: true, at: 12 },
    ], { weekStart: 0 });
    check('N6 a heti királyok számítása: névtelen nem lehet király', direct.streak.length === 0 && direct.headshot.length === 0, JSON.stringify(direct));

  });
  await section('Másodszor és a weboldal hibája', async () => {
    const again = await runPlayerErasures(client, { requests: [{ id: 'proba-1', steamId64: ERASED }], schedule: (fn, ms) => scheduled.push({ fn, ms }) });
    check('U1 másodszorra nem fut (a weboldalt sem hívja)', again[0].status === 'already-done' && calls.length === 1, JSON.stringify(again));
    websiteFails = true;
    const failing = await runPlayerErasures(client, { requests: [{ id: 'proba-2', steamId64: OTHER_ERASED }], schedule: (fn, ms) => scheduled.push({ fn, ms }) });
    const failingMarker = await getJsonState(`${ERASURE_KEY}:proba-2`);
    check('U2 weboldal-hiba: az adatbázis kész, a weboldal később újra', failing[0].status === 'website-pending'
      && failingMarker.website === 'failed' && failingMarker.db.players === 1 && scheduled.length === 1 && scheduled[0].ms === 10 * MINUTE,
    JSON.stringify({ failing, failingMarker, scheduled: scheduled.length }));
    websiteFails = false;
    await scheduled[0].fn();
    const fixedMarker = await getJsonState(`${ERASURE_KEY}:proba-2`);
    check('U3 az újrapróbálás után kész, az adatbázis-lépés nem ismétlődött', fixedMarker.website === 'done'
      && JSON.stringify(fixedMarker.db) === JSON.stringify(failingMarker.db) && scheduled.length === 1, JSON.stringify(fixedMarker));
    const otherDuels = (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE winner_steam_id64 = ? OR loser_steam_id64 = ?', OTHER_ERASED, OTHER_ERASED)).n;
    check('U4 a második törölt párbajai is névtelenek', otherDuels === 0);
    const restart = await runPlayerErasures(client, { requests: [{ id: 'proba-2', steamId64: OTHER_ERASED }], schedule: (fn, ms) => scheduled.push({ fn, ms }) });
    check('U5 újraindulás után sem fut újra', restart[0].status === 'already-done');

  });
  await section('Új játékosként', async () => {
    await duel(ERASED, B);
    const fresh = await ratings.getPlayer(ERASED);
    check('Ú1 a következő párbajától új játékos (egy győzelem, vereség nélkül)', fresh && fresh.wins === 1 && fresh.losses === 0, JSON.stringify(fresh));
    const kept = await runPlayerErasures(client, { requests: [{ id: 'proba-1', steamId64: ERASED }], schedule: () => {} });
    check('Ú2 egy újraindulás az új adatát nem törli', kept[0].status === 'already-done' && (await ratings.getPlayer(ERASED))?.wins === 1);

  });
  await finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
