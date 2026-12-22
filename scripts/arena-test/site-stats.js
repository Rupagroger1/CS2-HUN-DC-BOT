// Az 1v1 weboldal új adatainak próbája (a tulajdonos kérése, 2026-12-07: az 1v1 oldal újratervezése), kamu adatokkal:
// memóriás adatbázis valódi párbajokkal (arenaRatings.recordDuel), kamu Discord-szerver, virtuális óra; hálózat nincs.
// Futtatás a tároló gyökeréből:
//   node scripts/arena-test/site-stats.js
//
// Végigjárja:
//  - a játékidő becslését a párbajnaplóból (estimateFromDuels) és a mért játékidőt (ArenaPresence: jóváírás két jelzés
//    között, a 20 mp-nél hosszabb kiesés nem számít, ki van fent, mentés az adatbázisba, a kezdőérték egyszer, összesítő);
//  - a statisztikákat (ArenaSiteStats): párbajok az elmúlt órában/napban, a 24 órás ELO-változás és az előző helyezés
//    (egy 24 órával korábbi pillanatképpel összevetve), a heti lista (a hét eleji pillanatképpel összevetve), a
//    legaktívabbak, az összesítők, a szezon fejlövés-aránya és kedvenc fegyvere, és hogy a lépésenként frissített ablak
//    ugyanazt adja, mint az egyszerre betöltött;
//  - a heti ritmust (rhythm: hányan párbajoznak átlagosan a hét napjai és órái szerint), a próba saját számításával
//    összevetve, a gyorsítótárat, és hogy egy hétnél kevesebb adatból nincs;
//  - a weboldal pillanatképét (websiteSync.buildArenaBoards): a sorok új mezői, a dobogó profilképei, a mellékes listák
//    nevei (rejtett tag), az összesítők, és hogy a Discord-tag objektuma nem kerül a pillanatképbe;
//  - a „Most az arénákban” listát (arenaWebsite.buildRoster): nevek, aréna száma, rejtett tag, új játékos, sorrend, és
//    hogy régi jelzésnél nem tudjuk (null).
const { boot, createRunner, src } = require('../economy-test/harness.js');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

(async () => {
  // 2026. november 30., hétfő 12:00 (UTC).
  const env = await boot({ seed: 27, start: Date.UTC(2026, 10, 30, 12, 0, 0) });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const { ArenaPresence, estimateFromDuels, ARENA_PLAYTIME_SEED_KEY } = require(src('services/arenaPresence.js'));
  const { ArenaSiteStats, weaponKey } = require(src('services/arenaSiteStats.js'));
  const { WebsiteSyncService } = require(src('services/websiteSync.js'));
  const { ArenaWebsiteSync } = require(src('services/arenaWebsite.js'));
  const { profileSlug } = require(src('services/arenaProfileSlug.js'));
  const { VIP_ROLE_ID } = require(src('services/vipReward.js'));
  const guildId = world.guild.id;
  const raw = () => env.db.raw;

  world.guild.client = world.client;
  world.guild.voiceStates = { cache: new Map() };
  world.client.guilds = { cache: new Map([[guildId, world.guild]]), fetch: async () => ({ approximatePresenceCount: 50 }) };

  const MIN_DUELS = 4;
  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 3, minDuels: MIN_DUELS });
  const ID = (n) => `765611979603000${String(n).padStart(2, '0')}`;
  const UNKNOWN = '76561197960300099';
  const names = { 1: 'Alfa', 2: 'Bravo', 3: 'Charlie', 4: 'Delta', 5: 'Echo', 6: 'Foxtrot' };
  const ALL = [1, 2, 3, 4, 5, 6].map(ID);
  const log = [];
  let seq = 0;
  const duel = async (winner, loser, { hs = false, weapon = 'ak47' } = {}) => {
    seq += 1;
    const at = Date.now();
    const result = await ratings.recordDuel({
      winner: { steamId64: ID(winner), name: names[winner] },
      loser: { steamId64: ID(loser), name: names[loser] },
      weapon,
      headshot: hs,
      occurredAt: at,
      eventKey: `s${seq}`,
    });
    log.push({ w: ID(winner), l: ID(loser), at, rated: result.rated, hs, weapon });
    await env.advance(MINUTE);
    return result;
  };
  const goTo = async (timestamp) => {
    if (timestamp > Date.now()) await env.advance(timestamp - Date.now());
  };
  // A játékosok a látható ELO-val (elo) és a tört résszel együtt (exact; ELO 4, 2026-12-15: a pontok tizedesre pontosak, a
  // 24 órás és a heti mérleg a pontok összege, nem a látható egészek különbsége).
  const eloMap = async () => {
    const brief = await ratings.getPlayersBrief(ALL);
    const rows = await raw().all(`SELECT steam_id64 AS id, elo, elo_frac AS frac FROM arena_players WHERE guild_id = ?
      AND steam_id64 IN (${ALL.map(() => '?').join(', ')})`, guildId, ...ALL);
    const exact = new Map(rows.map((row) => [String(row.id), Math.round((Number(row.elo) + Number(row.frac ?? 0)) * 10) / 10]));
    return new Map([...brief].map(([id, player]) => [id, { ...player, exact: exact.get(id) ?? player.elo }]));
  };
  const tenth = (value) => Math.round(value * 10) / 10;

  // --- A párbajok ---
  // Hétfő (nov. 30.): egy régi párbaj, ami a 7 napos ablakon kívül esik.
  await duel(1, 2, { weapon: 'deagle' });
  // Csütörtök (dec. 3.): két kör Alfa, Bravo, Charlie és Delta között.
  await goTo(Date.UTC(2026, 11, 3, 12, 0, 0));
  const pairs = [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]];
  for (const [a, b] of pairs) await duel(a, b, { hs: (a + b) % 2 === 1, weapon: a === 1 ? 'awp' : 'ak47' });
  for (const [a, b] of pairs) await duel((a + b) % 3 === 0 ? b : a, (a + b) % 3 === 0 ? a : b, { weapon: 'm4a1' });
  // Vasárnap este (dec. 6. 22:00 UTC, a hét vége előtt).
  await goTo(Date.UTC(2026, 11, 6, 22, 0, 0));
  await duel(1, 2, { weapon: 'awp', hs: true });
  await duel(3, 4, { hs: true });
  // A hét eleje: hétfő 0:00 budapesti idő = vasárnap 23:00 UTC.
  const WEEK_START = Date.UTC(2026, 11, 6, 23, 0, 0);
  await goTo(WEEK_START);
  const atWeekStart = await eloMap();
  // Hétfő reggel: Echo (új játékos) első két párbaja.
  await goTo(Date.UTC(2026, 11, 7, 8, 0, 0));
  await duel(2, 1);
  await duel(4, 3);
  await duel(5, 1, { weapon: 'weapon_knife_karambit' });
  await duel(5, 2, { hs: true, weapon: 'weapon_knife_karambit' });
  // A záró idő előtt pontosan 24 órával: pillanatkép (ELO, toplista).
  const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
  await goTo(NOW - DAY);
  const at24 = await eloMap();
  const ranked24 = await ratings.getRankedPlayers();
  await env.advance(MINUTE);
  // Hétfő délután: Alfa és Charlie négyszer (a negyedik már nem számít: párkorlát 3), Echo eléri a toplistához kellő
  // párbajszámot, Foxtrot (új) három győzelme.
  await goTo(Date.UTC(2026, 11, 7, 14, 0, 0));
  const pairResults = [];
  for (let i = 0; i < 4; i += 1) pairResults.push(await duel(1, 3, { weapon: 'awp', hs: i % 2 === 0 }));
  await duel(5, 3, { hs: true, weapon: 'bayonet' });
  await duel(5, 4);
  await duel(2, 4, { weapon: 'awp', hs: true });
  await duel(6, 1, { weapon: 'deagle' });
  await duel(6, 2, { weapon: 'deagle', hs: true });
  // Kedd: az utolsó órában még két párbaj.
  await goTo(Date.UTC(2026, 11, 8, 11, 20, 0));
  await duel(4, 2);
  await duel(6, 5, { weapon: 'deagle' });
  await goTo(NOW);

  // A Discord-tagok: Alfa összekötött VIP tag (Anna), Charlie rejtett tag, Delta összekötött tag (Dani).
  const anna = world.addUser('Anna');
  const hiddenUser = world.addUser('Rejtozkodo');
  const dani = world.addUser('Dani');
  const link = (user, steam) => raw().run(
    'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
    user.id, steam, Date.now(), Date.now(),
  );
  await link(anna, ID(1));
  await link(hiddenUser, ID(3));
  await link(dani, ID(4));
  world.guild.members.cache.get(anna.id).roles.cache.set(VIP_ROLE_ID, { id: VIP_ROLE_ID });

  // A próbák elvárt értékei a párbajnaplóból (a próba saját nyilvántartása).
  const since = (from) => log.filter((row) => row.at >= from);
  const playersOf = (rows) => new Set(rows.flatMap((row) => [row.w, row.l]));

  await section('S1 a párbajok rendben rögzültek', async () => {
    check('a negyedik Alfa–Charlie párbaj már nem számít (párkorlát)', pairResults.slice(0, 3).every((r) => r.rated) && pairResults[3].rated === false,
      JSON.stringify(pairResults.map((r) => r.rated)));
    const ranked = await ratings.getRankedPlayers();
    check('a toplistán öten vannak (Foxtrot 3 párbajjal még nem)', ranked.length === 5 && !ranked.some((p) => p.steamId64 === ID(6)),
      JSON.stringify(ranked.map((p) => [p.name, p.duels])));
    check('Echo a 24 órával korábbi toplistán még nem volt rajta', !ranked24.some((p) => p.steamId64 === ID(5)));
  });

  await section('S2 a játékidő becslése a párbajnaplóból', async () => {
    const { SESSION_PAD_MS } = require(src('services/arenaPresence.js'))._internal;
    check('párbaj nélkül 0', estimateFromDuels([]) === 0);
    check('egy párbaj: 1 perc (a belépés)', estimateFromDuels([1000]) === SESSION_PAD_MS);
    check('három párbaj percenként: 2 perc + 1 perc', estimateFromDuels([0, MINUTE, 2 * MINUTE]) === 3 * MINUTE);
    check('pontosan 5 perc szünet még egy ülés', estimateFromDuels([0, 5 * MINUTE]) === 6 * MINUTE);
    check('5 percnél hosszabb szünet két ülés', estimateFromDuels([0, 5 * MINUTE + 1]) === 2 * MINUTE);
    check('két ülés összege', estimateFromDuels([0, MINUTE, 20 * MINUTE, 20 * MINUTE + 30_000]) === 2 * MINUTE + 90_000);
  });

  const presence = new ArenaPresence({ guildId });
  const A = ID(1);
  const B = ID(2);
  await section('S3 a mért játékidő (jelzések a pluginból)', async () => {
    const T = Date.now();
    presence.note([A, B], T);
    check('az első jelzés még nem ír jóvá időt', presence.pending.size === 0);
    check('a jelzés után tudjuk, ki van fent', JSON.stringify(presence.roster(T)) === JSON.stringify([{ steamId64: A, since: T }, { steamId64: B, since: T }]),
      JSON.stringify(presence.roster(T)));
    presence.note([A, B, 'nem-steam', '123', A], T + 3000);
    check('3 mp múlva mindkettőnek 3 mp, az érvénytelen és az ismétlődő azonosító kimarad',
      presence.pending.get(A)?.ms === 3000 && presence.pending.get(B)?.ms === 3000 && presence.roster(T + 3000).length === 2,
      JSON.stringify([...presence.pending]));
    presence.note([A], T + 6000);
    presence.note([A, B], T + 9000);
    check('aki kiesett egy jelzésből, annak a visszatéréséig nem jár idő',
      presence.pending.get(A).ms === 9000 && presence.pending.get(B).ms === 3000, JSON.stringify([...presence.pending]));
    check('a visszatérő ideje újraindul', presence.roster(T + 9000).find((e) => e.steamId64 === B)?.since === T + 9000
      && presence.roster(T + 9000).find((e) => e.steamId64 === A)?.since === T);
    presence.note([A, B], T + 40_000);
    check('20 mp-nél hosszabb kiesés: senkinek nem jár idő', presence.pending.get(A).ms === 9000 && presence.pending.get(B).ms === 3000);
    check('a kiesés után az ott-tartózkodás is újraindul', presence.roster(T + 40_000).every((e) => e.since === T + 40_000));
    check('20 mp-ig friss a jelzés, utána nem tudjuk, ki van fent (null)', presence.isFresh(T + 60_000) && presence.roster(T + 60_001) === null);
    presence.note([A, B], T + 42_500);
    check('a következő jelzésnél újra jár az idő', presence.pending.get(A).ms === 11_500 && presence.pending.get(B).ms === 5_500);

    const written = await presence.flush();
    const rows = await raw().all('SELECT steam_id64 AS id, seconds, estimated_seconds AS est FROM arena_playtime ORDER BY steam_id64');
    check('mentés: egész másodpercek az adatbázisba (11 és 5), becslés nélkül', written === 2
      && JSON.stringify(rows) === JSON.stringify([{ id: A, seconds: 11, est: 0 }, { id: B, seconds: 5, est: 0 }]), JSON.stringify(rows));
    check('a másodperc alatti maradék a memóriában marad', presence.pending.get(A)?.ms === 500 && presence.pending.get(B)?.ms === 500);
    presence.note([A], T + 45_500);
    const times = await presence.playtimeOf([A, B, ID(3), 'rossz']);
    check('a játékidő a mentett és a még nem mentett rész összege', times.get(A) === 14 && times.get(B) === 5 && !times.has(ID(3)) && times.size === 2,
      JSON.stringify([...times]));

    env.db.fail({ match: /INSERT INTO arena_playtime/ });
    check('adatbázis-hibánál a mentés nem veszít időt', await presence.flush() === 0 && presence.pending.get(A)?.ms === 3500, JSON.stringify([...presence.pending]));
    check('a következő mentés pótolja', await presence.flush() === 1
      && (await raw().get('SELECT seconds FROM arena_playtime WHERE steam_id64 = ?', A)).seconds === 14);
  });

  await section('S4 a becsült kezdőérték (egyszer) és az összesítő', async () => {
    const count = await presence.seedEstimates();
    check('mind a hat párbajozónak lett becslése', count === 6, String(count));
    const rows = new Map((await raw().all('SELECT steam_id64 AS id, seconds, estimated_seconds AS est FROM arena_playtime')).map((row) => [row.id, row]));
    const expected = (id) => Math.round(estimateFromDuels(log.filter((row) => row.w === id || row.l === id).map((row) => row.at).sort((a, b) => a - b)) / 1000);
    const wrong = ALL.filter((id) => rows.get(id)?.est !== expected(id));
    check('a becslés a párbajok idejéből (ülésenként)', wrong.length === 0,
      JSON.stringify(wrong.map((id) => [id, rows.get(id)?.est, expected(id)])));
    check('a mért idő megmarad a becslés mellett', rows.get(A).seconds === 14 && rows.get(B).seconds === 5 && rows.get(ID(3)).seconds === 0);
    const state = await raw().get('SELECT state_json AS json FROM app_state WHERE state_key = ?', ARENA_PLAYTIME_SEED_KEY);
    check('a kezdőérték lefutása megjegyezve', JSON.parse(state?.json ?? '{}').players === 6, state?.json);
    await raw().run('UPDATE arena_playtime SET estimated_seconds = 1 WHERE steam_id64 = ?', ID(6));
    check('másodszor nem fut le (nem írja felül)', await presence.seedEstimates() === null
      && (await raw().get('SELECT estimated_seconds AS est FROM arena_playtime WHERE steam_id64 = ?', ID(6))).est === 1);
    await raw().run('UPDATE arena_playtime SET estimated_seconds = ? WHERE steam_id64 = ?', expected(ID(6)), ID(6));

    const totals = new Map(ALL.map((id) => [id, rows.get(id).seconds + rows.get(id).est]));
    const times = await presence.playtimeOf(ALL);
    check('a játékidő a mért és a becsült összege', ALL.every((id) => times.get(id) === totals.get(id)), JSON.stringify([...times]));
    const summary = await presence.summary(3);
    const order = [...totals].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, 3);
    check('összesítő: a legtöbbet játszó 3', JSON.stringify(summary.top) === JSON.stringify(order.map(([steamId64, seconds]) => ({ steamId64, seconds }))),
      JSON.stringify(summary.top));
    check('összesítő: az összes játékidő és a játékosok száma', summary.totalSeconds === [...totals.values()].reduce((a, b) => a + b, 0) && summary.players === 6,
      JSON.stringify([summary.totalSeconds, summary.players]));
  });

  // A lépésenként frissített ablak (mint a botban): a párbajok közben már frissült egyszer, most csak az újak jönnek.
  const stats = new ArenaSiteStats({ ratings });
  await section('S5 statisztikák: aktivitás, 24 órás változás, heti lista, legaktívabbak', async () => {
    const fresh = new ArenaSiteStats({ ratings });
    await fresh.refresh(NOW);
    const added = await fresh.refresh(NOW);
    check('egy második frissítés nem olvas újra semmit', added === 0, String(added));
    check('az ablakban csak az elmúlt 7 nap párbajai', fresh.rows.length === since(NOW - 7 * DAY).length && fresh.rows.every((row) => row.at >= NOW - 7 * DAY),
      `${fresh.rows.length} / ${since(NOW - 7 * DAY).length}`);

    const activity = fresh.activity(NOW);
    check('párbajok az elmúlt órában és 24 órában, és hányan játszottak',
      activity.hour === since(NOW - HOUR).length && activity.day === since(NOW - DAY).length && activity.players === playersOf(since(NOW - DAY)).size,
      JSON.stringify(activity));

    const ranked = await ratings.getRankedPlayers();
    const board = fresh.board({ ranked, minDuels: MIN_DUELS, now: NOW });
    const nowElo = await eloMap();
    const wrongDelta = ranked.filter((p) => at24.has(p.steamId64)
      && board.moves.get(p.steamId64)?.delta !== tenth(nowElo.get(p.steamId64).exact - at24.get(p.steamId64).exact));
    check('a 24 órás ELO-változás = a mostani ELO − a 24 órával korábbi (a tört résszel, tizedre)', wrongDelta.length === 0,
      JSON.stringify(wrongDelta.map((p) => [p.name, board.moves.get(p.steamId64)?.delta, tenth(nowElo.get(p.steamId64).exact - at24.get(p.steamId64).exact)])));
    const previous = ranked24.map((p) => ({ id: p.steamId64, elo: p.elo, wins: nowElo.get(p.steamId64).wins }))
      .sort((a, b) => b.elo - a.elo || b.wins - a.wins || (a.id < b.id ? -1 : 1));
    const prevRank = new Map(previous.map((p, i) => [p.id, i + 1]));
    const wrongRank = ranked.filter((p) => (board.moves.get(p.steamId64)?.prevRank ?? null) !== (prevRank.get(p.steamId64) ?? null));
    check('az előző helyezés a 24 órával korábbi toplista szerint; Echo új a listán (null)', wrongRank.length === 0
      && board.moves.get(ID(5))?.prevRank === null && board.moves.size === ranked.length,
      JSON.stringify(ranked.map((p) => [p.name, board.moves.get(p.steamId64)?.prevRank, prevRank.get(p.steamId64) ?? null])));

    check('a hét eleje hétfő 0:00 budapesti idő szerint', board.weekStart === WEEK_START, new Date(board.weekStart).toISOString());
    const weekRows = since(WEEK_START);
    const weekExpected = ALL
      .map((id) => ({
        steamId64: id,
        delta: tenth(nowElo.get(id).exact - (atWeekStart.get(id)?.exact ?? 0)),
        wins: weekRows.filter((row) => row.rated && row.w === id).length,
        losses: weekRows.filter((row) => row.rated && row.l === id).length,
      }))
      .filter((entry) => entry.delta > 0)
      .sort((a, b) => b.delta - a.delta || (a.steamId64 < b.steamId64 ? -1 : 1))
      .slice(0, 5);
    check('heti lista: a hét eleje óta szerzett ELO, a számított győzelmek és vereségek', JSON.stringify(board.week) === JSON.stringify(weekExpected),
      `${JSON.stringify(board.week)} != ${JSON.stringify(weekExpected)}`);
    check('Foxtrot (még nincs a toplistán) is felkerülhet a heti listára', board.week.some((entry) => entry.steamId64 === ID(6)));

    const days7 = since(NOW - 7 * DAY);
    const activeExpected = ALL
      .map((id) => ({ steamId64: id, duels: days7.filter((row) => row.w === id || row.l === id).length }))
      .filter((entry) => entry.duels > 0)
      .sort((a, b) => b.duels - a.duels || (a.steamId64 < b.steamId64 ? -1 : 1))
      .slice(0, 5);
    check('legaktívabbak: az elmúlt 7 nap párbajai (a nem számítók is)', JSON.stringify(board.active) === JSON.stringify(activeExpected),
      `${JSON.stringify(board.active)} != ${JSON.stringify(activeExpected)}`);
    const totals = {
      day: since(NOW - DAY).length, week: weekRows.length, days7: days7.length,
      players24: playersOf(since(NOW - DAY)).size, players7: playersOf(days7).size,
    };
    check('összesítők: 24 óra, a hét, 7 nap, játékosok', JSON.stringify(board.totals) === JSON.stringify(totals),
      `${JSON.stringify(board.totals)} != ${JSON.stringify(totals)}`);

    // A lépésenként frissített példány: csütörtök után, hétfő reggel és most frissült – ugyanazt kell adnia.
    const steps = new ArenaSiteStats({ ratings, now: () => NOW });
    await steps.refresh(Date.UTC(2026, 11, 3, 18, 0, 0));
    await steps.refresh(Date.UTC(2026, 11, 7, 9, 0, 0));
    await steps.refresh(NOW);
    const same = (x) => JSON.stringify({ ...x, moves: [...x.moves] });
    check('a lépésenként frissített ablak ugyanaz, mint az egyszerre betöltött',
      steps.rows.length === fresh.rows.length && same(steps.board({ ranked, minDuels: MIN_DUELS, now: NOW })) === same(board),
      `${steps.rows.length} / ${fresh.rows.length}`);
    check('a nyolc napnál régebbi párbaj kiesett az ablakból', steps.rows.every((row) => row.at >= NOW - 7 * DAY));
    await stats.refresh(NOW);
  });

  await section('S5b heti ritmus: mikor szoktak játszani', async () => {
    const rhythm = await stats.rhythm(NOW);
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
    const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const slotOf = (at) => {
      const p = Object.fromEntries(parts.formatToParts(at).map((part) => [part.type, part.value]));
      return [DAYS.indexOf(p.weekday), Number(p.hour)];
    };
    const first = Math.floor(log[0].at / HOUR) * HOUR;
    const end = Math.floor(NOW / HOUR) * HOUR;
    const sums = DAYS.map(() => new Array(24).fill(0));
    const counts = DAYS.map(() => new Array(24).fill(0));
    for (let at = first; at < end; at += HOUR) {
      const [day, hour] = slotOf(at);
      sums[day][hour] += playersOf(log.filter((row) => row.at >= at && row.at < at + HOUR)).size;
      counts[day][hour] += 1;
    }
    const expected = sums.map((row, day) => row.map((sum, hour) => (counts[day][hour] ? Math.round((sum / counts[day][hour]) * 10) : 0)));
    check('hét nap × 24 óra, a hétfő az első', rhythm?.days.length === 7 && rhythm.days.every((row) => row.length === 24));
    check('átlagosan hányan párbajoztak, magyar idő szerint', JSON.stringify(rhythm.days) === JSON.stringify(expected),
      `${JSON.stringify(rhythm.days)} != ${JSON.stringify(expected)}`);
    // Csütörtök 12:00 UTC = 13:00 Budapesten; a négy párbajozó egyszer számít, akárhány párbajuk volt.
    check('csütörtök 13 óra: négyen játszottak', rhythm.days[3][13] === 40, String(rhythm.days[3][13]));
    check('az első teljes óra és a hetek száma', rhythm.from === first && rhythm.weeks === 1, JSON.stringify([rhythm.from, rhythm.weeks]));
    let queries = 0;
    const db = env.db.raw;
    const { all } = db;
    db.all = function counted(sql, ...args) {
      if (/hour_start/.test(sql)) queries += 1;
      return all.call(this, sql, ...args);
    };
    try {
      await stats.rhythm(NOW + 10 * MINUTE);
      check('egy órán belül nem kérdez újra', queries === 0, String(queries));
      const next = await stats.rhythm(NOW + HOUR);
      check('a következő órában az új óra is benne van', next !== rhythm, String(queries));
    } finally {
      db.all = all;
    }
    const early = new ArenaSiteStats({ ratings });
    check('egy hétnél kevesebb adatból nincs ritmus', await early.rhythm(log[0].at + 6 * DAY) === null);
    const nobody = new ArenaSiteStats({ guildId: 'masik-szerver' });
    check('párbaj nélkül nincs ritmus', await nobody.rhythm(NOW) === null);
  });

  await section('S6 a szezon számai: fejlövés-arány és kedvenc fegyver', async () => {
    check('a fegyvernevek: kések egy fegyver, kisbetű, előtag nélkül',
      weaponKey('weapon_knife_karambit') === 'knife' && weaponKey('bayonet') === 'knife' && weaponKey('AK47') === 'ak47'
        && weaponKey('weapon_awp') === 'awp' && weaponKey('') === null && weaponKey(null) === null);
    const season = await stats.seasonStats(NOW);
    check('a szezon párbajai és fejlövései (a nem számítók is)', season.duels === log.length && season.headshots === log.filter((row) => row.hs).length,
      JSON.stringify([season.duels, season.headshots, log.length]));
    const problems = [];
    let weaponChecks = 0;
    for (const id of ALL) {
      const wins = log.filter((row) => row.rated && row.w === id);
      const own = season.players.get(id);
      if ((own?.wins ?? 0) !== wins.length || (own?.headshots ?? 0) !== wins.filter((row) => row.hs).length) problems.push([id, own, wins.length]);
      const counts = new Map();
      for (const row of wins) counts.set(weaponKey(row.weapon), (counts.get(weaponKey(row.weapon)) ?? 0) + 1);
      const sorted = [...counts].sort((a, b) => b[1] - a[1]);
      if (sorted.length && (sorted.length === 1 || sorted[0][1] > sorted[1][1])) {
        weaponChecks += 1;
        if (own?.weapon !== sorted[0][0] || own?.weaponWins !== sorted[0][1]) problems.push([id, own?.weapon, sorted[0]]);
      }
    }
    check('játékosonként a számított győzelmek, a fejlövéses győzelmek és a legtöbb győzelmet hozó fegyver',
      problems.length === 0 && weaponChecks >= 3, JSON.stringify({ problems, weaponChecks }));
    // Echo késes győzelmei (karambit, bayonet) a naplóból: a nagy különbség miatt nem számított győzelem kimarad (2026-12-09).
    const echoKnives = log.filter((row) => row.rated && row.w === ID(5) && weaponKey(row.weapon) === 'knife').length;
    check('Echo kései egy fegyvernek számítanak', echoKnives >= 2 && season.players.get(ID(5))?.weapon === 'knife' && season.players.get(ID(5))?.weaponWins === echoKnives,
      JSON.stringify(season.players.get(ID(5))));
  });

  await section('S7 a weboldal pillanatképe (toplista, dobogó, mellékes listák)', async () => {
    const site = new WebsiteSyncService(world.client, {
      guildId, url: 'https://cs2hun.pages.dev/api/push', token: 'titok', hiddenUserIds: hiddenUser.id, siteStats: stats, presence,
    });
    const ranked = await ratings.getRankedPlayers();
    const board = stats.board({ ranked, minDuels: MIN_DUELS, now: NOW });
    const season = await stats.seasonStats(NOW);
    const times = await presence.playtimeOf(ALL);
    const result = await site.buildArenaBoards(world.guild, ratings);
    const rowOf = (id) => result.top[ranked.findIndex((p) => p.steamId64 === id)];
    const linked = new Map([[ID(1), anna], [ID(3), hiddenUser], [ID(4), dani]]);

    const wrong = [];
    for (const player of ranked) {
      const row = rowOf(player.steamId64);
      const own = season.players.get(player.steamId64);
      const move = board.moves.get(player.steamId64);
      const expect = {
        rank: player.rank,
        delta24: move.delta,
        prevRank: move.prevRank,
        hs: own && own.wins > 0 ? Math.round((own.headshots / own.wins) * 100) : undefined,
        weapon: own?.weapon,
        playtime: times.get(player.steamId64),
      };
      for (const [key, value] of Object.entries(expect)) if (row?.[key] !== value) wrong.push([player.name, key, row?.[key], value]);
    }
    check('a sorokban: helyezés, 24 órás változás, előző helyezés, fejlövés-arány, fegyver, játékidő', wrong.length === 0, JSON.stringify(wrong));
    check('nevek: összekötött tagnál a Discord-név, rejtett tagnál „Rejtett tag” slug nélkül',
      rowOf(ID(1)).name === 'Anna' && rowOf(ID(1)).vip === true && rowOf(ID(4)).name === 'Dani' && rowOf(ID(2)).name === 'Bravo'
        && rowOf(ID(3)).name === 'Rejtett tag' && rowOf(ID(3)).slug === null && rowOf(ID(2)).slug === profileSlug('titok', ID(2)),
      JSON.stringify(result.top.map((row) => [row.name, row.slug, row.vip])));
    const avatarWrong = ranked.filter((player) => {
      const user = linked.get(player.steamId64);
      const should = player.rank <= 3 && user && user !== hiddenUser;
      const row = rowOf(player.steamId64);
      return should ? row.avatarUrl !== user.displayAvatarURL() : 'avatarUrl' in row;
    });
    check('profilkép csak a dobogón, csak összekötött, nem rejtett tagnak', avatarWrong.length === 0 && result.top.some((row) => row.avatarUrl),
      JSON.stringify(result.top.map((row) => [row.rank, row.name, row.avatarUrl ?? null])));

    const nameOf = (id) => {
      if (id === ID(1)) return 'Anna';
      if (id === ID(3)) return 'Rejtett tag';
      if (id === ID(4)) return 'Dani';
      return names[Number(id.slice(-2))];
    };
    const listed = new Set(ranked.map((p) => p.steamId64));
    const slugOf = (id) => (id === ID(3) || !listed.has(id) ? null : profileSlug('titok', id));
    const boardWrong = [];
    const compare = (list, source, field) => {
      if (list.length !== source.length) boardWrong.push([field, list.length, source.length]);
      list.forEach((entry, i) => {
        const id = source[i]?.steamId64;
        if (entry.name !== nameOf(id) || entry.slug !== slugOf(id) || entry[field] !== source[i][field]) boardWrong.push([field, entry, id]);
      });
    };
    compare(result.boards.week, board.week, 'delta');
    compare(result.boards.active, board.active, 'duels');
    const summary = await presence.summary(5);
    compare(result.boards.playtime, summary.top, 'seconds');
    check('mellékes listák: heti, legaktívabbak, legtöbbet játszók – nevek, profil (rejtett és toplistán kívüli: nincs)',
      boardWrong.length === 0 && result.boards.weekStart === WEEK_START, JSON.stringify(boardWrong));
    // A heti sorozat- és fejlövéskirályok (arenaStreaks.weeklyKings): ugyanazok a nevek, mint a többi listán.
    const kingWrong = [];
    const before = boardWrong.length;
    compare(result.boards.streak, board.kings.streak, 'streak');
    compare(result.boards.headshot, board.kings.headshot, 'headshots');
    kingWrong.push(...boardWrong.slice(before));
    check('heti királyok a pillanatképben: sorozat és fejlövés, nevekkel; múlt hét nélkül (nincs heti szolgáltatás) null',
      kingWrong.length === 0 && board.kings.headshot.length > 0 && result.boards.lastKings === null
        && result.boards.headshot.every((entry, i) => entry.wins === board.kings.headshot[i].wins), JSON.stringify([kingWrong, board.kings]));
    const lastWeek = { week: '2026-11-30', start: 1, end: 2, streak: [{ steamId64: ID(1), streak: 9 }], headshot: [{ steamId64: ID(3), headshots: 12, wins: 20 }] };
    const withKings = new WebsiteSyncService(world.client, {
      guildId, url: 'https://cs2hun.pages.dev/api/push', token: 'titok', hiddenUserIds: hiddenUser.id, siteStats: stats, presence,
      weeklyKings: { lastWeek: async () => lastWeek },
    });
    const kingsResult = await withKings.buildArenaBoards(world.guild, ratings);
    const last = kingsResult.boards.lastKings;
    check('a múlt hét királyai: név (a rejtett tag „Rejtett tag”, profil nélkül), érték; a Discord-tag objektuma nincs benne',
      last?.start === 1 && last.streak?.name === 'Anna' && last.streak.streak === 9 && last.headshot?.name === 'Rejtett tag'
        && last.headshot.slug === null && last.headshot.headshots === 12 && !('member' in last.streak), JSON.stringify(last));
    const foxtrot = result.boards.week.find((entry) => entry.name === 'Foxtrot');
    check('a toplistán kívüli játékos is megkapja a nevét és az ELO-ját (egy lekérdezéssel)', foxtrot && foxtrot.slug === null && foxtrot.rank === null
      && foxtrot.elo === (await eloMap()).get(ID(6)).elo, JSON.stringify(foxtrot));
    const hsTotal = log.filter((row) => row.hs).length;
    const expectedStats = {
      duels: log.length,
      headshots: Math.round((hsTotal / log.length) * 100),
      day: board.totals.day,
      week: board.totals.week,
      players24: board.totals.players24,
      players7: board.totals.players7,
      playtimeSeconds: summary.totalSeconds,
    };
    check('a szezon számai a pillanatképben', JSON.stringify(result.stats) === JSON.stringify(expectedStats),
      `${JSON.stringify(result.stats)} != ${JSON.stringify(expectedStats)}`);
    const everything = [...result.top, ...result.boards.week, ...result.boards.active, ...result.boards.playtime, ...result.boards.streak,
      ...result.boards.headshot];
    check('a Discord-tag objektuma nem kerül a pillanatképbe', everything.every((entry) => !('member' in entry)));

    site.client = { arenaServer: { toSnapshot: () => ({ state: 'online' }), recentMaps: () => [] }, arenaRatings: ratings };
    const arena = await site.buildArena(world.guild);
    let json = null;
    try { json = JSON.stringify(arena); } catch (error) { json = null; }
    check('a teljes aréna-rész JSON-ná alakítható, benne a statisztikák és a listák', json && arena.stats?.duels === log.length
      && arena.boards?.week?.length === board.week.length && arena.top.length === ranked.length);

    const old = new WebsiteSyncService(world.client, { guildId, url: 'https://cs2hun.pages.dev/api/push', token: 'titok', hiddenUserIds: hiddenUser.id });
    const plain = await old.buildArenaBoards(world.guild, ratings);
    check('statisztika-szolgáltatás nélkül a régi alak (nincs új mező, nincs lista)', plain.stats === null && plain.boards === null
      && plain.top.every((row) => !('delta24' in row) && !('avatarUrl' in row) && !('playtime' in row)) && plain.ranked === ranked.length);
  });

  await section('S8 „Most az arénákban”: kik vannak fent, melyik arénában', async () => {
    const a2s = [
      { name: 'Alfa', score: 998 },
      { name: 'Bravo', score: 999 },
      { name: 'Charlie', score: 998 },
      { name: 'Echo', score: 997 },
      { name: 'Echo', score: 996 },
      { name: 'Delta', score: 12 },
    ];
    const arenaServer = {
      getStatus: () => ({ players: a2s }),
      toSnapshot: () => ({ state: 'online', players: a2s.length }),
      recentMaps: () => [],
    };
    const live = new ArenaPresence({ guildId });
    const sync = new ArenaWebsiteSync(world.client, {
      guildId, syncUrl: 'https://cs2hun.pages.dev/api/push', token: 'titok', hiddenUserIds: hiddenUser.id,
      ratings, arenaServer, presence: live, siteStats: stats,
    });
    await sync.collectProfiles(world.guild, Date.now());
    const brief = await eloMap();
    const rankOf = new Map((await ratings.getRankedPlayers()).map((p) => [p.steamId64, p.rank]));
    check('jelzés nélkül nem tudjuk, ki van fent (null)', await sync.buildRoster(world.guild) === null);
    const now = Date.now();
    live.note([UNKNOWN, ID(5), ID(3), ID(1), ID(2), ID(4)], now);
    const roster = await sync.buildRoster(world.guild, now);
    const expected = [
      { name: 'Bravo', slug: profileSlug('titok', ID(2)), elo: brief.get(ID(2)).elo, tier: brief.get(ID(2)).tier ?? null, rank: rankOf.get(ID(2)), vip: false, since: now, arena: 1 },
      ...[
        { id: ID(1), name: 'Anna', slug: profileSlug('titok', ID(1)), rank: rankOf.get(ID(1)), vip: true },
        { id: ID(3), name: 'Rejtett tag', slug: null, rank: null, vip: false },
      ].sort((x, y) => brief.get(y.id).elo - brief.get(x.id).elo)
        .map(({ id, ...rest }) => ({ ...rest, elo: brief.get(id).elo, tier: brief.get(id).tier ?? null, since: now, arena: 2 }))
        .map(({ name, slug, elo, tier, rank, vip, since: s, arena }) => ({ name, slug, elo, tier, rank, vip, since: s, arena })),
      ...[
        { id: ID(5), name: 'Echo', slug: profileSlug('titok', ID(5)), rank: rankOf.get(ID(5)), vip: false },
        { id: ID(4), name: 'Dani', slug: profileSlug('titok', ID(4)), rank: rankOf.get(ID(4)), vip: false },
      ].sort((x, y) => brief.get(y.id).elo - brief.get(x.id).elo)
        .map(({ id, name, slug, rank, vip }) => ({ name, slug, elo: brief.get(id).elo, tier: brief.get(id).tier ?? null, rank, vip, since: now, arena: null })),
      { name: 'Új játékos', slug: null, elo: null, tier: null, rank: null, vip: false, since: now, arena: null },
    ];
    check('aréna szerint, azon belül ELO szerint; rejtett tag név és profil nélkül; azonos névnél és pontszám nélkül nincs aréna; ismeretlen: „Új játékos”',
      JSON.stringify(roster) === JSON.stringify(expected), `${JSON.stringify(roster)}\n  != ${JSON.stringify(expected)}`);
    check('a SteamID nem kerül ki a listában', !JSON.stringify(roster).includes('7656119'));

    const payload = await sync.buildLive(world.guild);
    check('az élő adatban ott a lista és a párbajok száma', payload.arena?.roster?.length === 6
      && JSON.stringify(payload.arena?.activity) === JSON.stringify(stats.activity()), JSON.stringify(payload.arena?.activity));
    await env.advance(21_000);
    check('21 mp jelzés nélkül: nem tudjuk (null), nem egy régi lista', await sync.buildRoster(world.guild) === null);
    live.note([], Date.now());
    const empty = await sync.buildRoster(world.guild);
    check('üres szerveren üres lista', Array.isArray(empty) && empty.length === 0);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
