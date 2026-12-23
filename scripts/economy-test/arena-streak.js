// 1v1 győzelmi sorozat kreditje (src/services/arenaStreaks.js, a tulajdonos döntése, 2026-12-08): a mérföldkövek (5, 10,
// 15 …) kreditje a valódi párbaj-rögzítésen át (arenaRatings.recordDuel), csak összekötött Steam-fióknak, napi kerettel;
// ugyanaz az esemény kétszer nem fizet, a jóváírási hiba nem fizet és a keretet visszaadja, egyszerre jött mérföldkövek
// sem lépik át a keretet; „off” beállítással nincs kredit. Heti királyok: az első indításkor nem hirdet és nem fizet, hétfőn
// a Discordon kihirdeti a lezárt hét sorozat- és fejlövéskirályát, egyszer fizet (újraindulás után sem kétszer), a nem
// összekötött király nem kap kreditet, és csatorna nélkül is lezárja a hetet.
const path = require('path');
const { Collection } = require('discord.js');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 58 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const arenaSkill = require(src('services/arenaSkill.js'));
  const streaks = require(src('services/arenaStreaks.js'));
  const { ArenaStreakRewards, ArenaWeeklyKings } = streaks;
  const { weekKeyOf, weekBounds } = require(src('services/weeklyBoard.js'));
  const raw = () => env.db.raw;
  const guildId = world.guild.id;
  world.client.guilds = { cache: new Collection([[guildId, world.guild]]) };

  let steamCounter = 3000;
  const nextSteam = () => {
    steamCounter += 1;
    return `765611980000${String(steamCounter).padStart(5, '0')}`;
  };
  // Egy 1v1 játékos (beállt tudásértékkel, 1000 ELO-val), és ha kell, a hozzá kötött Discord-tag.
  async function player(name, { link = true, balance = 0 } = {}) {
    const steamId64 = nextSteam();
    await raw().run(
      `INSERT INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at, skill, skill_rd,
         skill_vol, skill_at) VALUES (?, ?, ?, 1000, 1000, 20, 20, ?, ?, 1000, ?, ?, ?)`,
      guildId, steamId64, name, Date.now(), Date.now(), arenaSkill.RD_MIN, arenaSkill.VOL_START, Date.now(),
    );
    let user = null;
    if (link) {
      user = await env.user(name, balance);
      await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, steamId64, Date.now(), Date.now());
    }
    return { steamId64, user, name };
  }
  let eventCounter = 0;
  const duel = (ratings, winner, loser, extra = {}) => {
    eventCounter += 1;
    return ratings.recordDuel({
      winner: { steamId64: winner.steamId64, name: winner.name },
      loser: { steamId64: loser.steamId64, name: loser.name },
      weapon: 'ak47',
      eventKey: extra.eventKey ?? `streak-${eventCounter}`,
      headshot: Boolean(extra.headshot),
    });
  };
  // Egy sorozat: a győztes egymás után n-szer nyer, körbe 5 ellenfél ellen (páronként kevés párbaj: a farmolás elleni szabály
  // nem szól bele).
  async function winRun(ratings, winner, opponents, count, extra = {}) {
    const results = [];
    for (let i = 0; i < count; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      results.push(await duel(ratings, winner, opponents[i % opponents.length], extra));
    }
    return results;
  }
  const opponentsFor = async (label) => Promise.all([1, 2, 3, 4, 5].map((i) => player(`${label} ellenfél ${i}`, { link: false })));
  const totalCredits = async () => Number((await raw().get('SELECT COALESCE(SUM(credit_balance), 0) AS total FROM user_stats')).total);

  await section('S1 mérföldkövek kreditje a párbaj-rögzítésen át (5 → 200, 10 → 500), csak összekötött fióknak', async () => {
    const rewards = new ArenaStreakRewards({ guildId });
    const ratings = new ArenaRatings({ guildId, streakRewards: rewards });
    const anna = await player('Anna', { balance: 1000 });
    const opponents = await opponentsFor('S1');
    const before = await totalCredits();
    const run = await winRun(ratings, anna, opponents, 10);
    check('a sorozat 1 … 10, a 5. és a 10. győzelemnél kredit (200 és 500), máskor 0',
      run.map((x) => x.streakCredits).join(',') === '0,0,0,0,200,0,0,0,0,500' && run.at(-1).streak === 10,
      run.map((x) => `${x.streak}:${x.streakCredits}`).join(','));
    check('Anna egyenlege 1000 + 700', await env.balance(anna.user) === 1700, String(await env.balance(anna.user)));
    check('a pénz nem keletkezik máshol: az összes kredit pontosan 700-zal nőtt', await totalCredits() - before === 700);
    const feed = ratings.getDuelFeed(0).duels;
    check('a hírfolyamban a jóváírt kredit (a plugin kiírja)', feed.filter((x) => x.streakCredits > 0).map((x) => `${x.streak}:${x.streakCredits}`).join(',')
      === '5:200,10:500', JSON.stringify(feed.map((x) => x.streakCredits)));
    const again = await duel(ratings, anna, opponents[0], { eventKey: run.length ? 'streak-10-dup' : 'x' });
    const dup = await duel(ratings, anna, opponents[0], { eventKey: 'streak-10-dup' });
    check('ugyanaz az esemény másodszor nem rögzül és nem fizet', again.status === 'recorded' && dup.status === 'duplicate'
      && await env.balance(anna.user) === 1700);

    const bela = await player('Béla', { link: false });
    const belaOpp = await opponentsFor('S1b');
    const belaRun = await winRun(ratings, bela, belaOpp, 5);
    check('összekötés nélkül: a sorozat kihirdetésre kerül (5), de kredit nem jár, és senki egyenlege nem változik',
      belaRun.at(-1).streak === 5 && belaRun.every((x) => x.streakCredits === 0) && await totalCredits() - before === 700);
  });

  await section('S2 napi keret (tagonként, magyar idő szerint), egyszerre jött mérföldkövek, „off”', async () => {
    let now = Date.now();
    const rewards = new ArenaStreakRewards({ guildId, dailyCap: 600, now: () => now });
    const cili = await player('Cili', { balance: 0 });
    const r5 = await rewards.reward({ steamId64: cili.steamId64, streak: 5 });
    const r10 = await rewards.reward({ steamId64: cili.steamId64, streak: 10 });
    const r15 = await rewards.reward({ steamId64: cili.steamId64, streak: 15 });
    check('keret 600: 200, aztán 500 helyett 400 (capped), aztán 0 (daily-cap)',
      r5.credits === 200 && r10.credits === 400 && r10.capped && r15.credits === 0 && r15.reason === 'daily-cap',
      JSON.stringify([r5, r10, r15]));
    check('Cili egyenlege 600', await env.balance(cili.user) === 600);
    const r7 = await rewards.reward({ steamId64: cili.steamId64, streak: 7 });
    check('nem mérföldkő (7): nem fizet', r7.credits === 0 && r7.reason === 'none');
    now += 24 * 60 * 60 * 1000;
    const nextDay = await rewards.reward({ steamId64: cili.steamId64, streak: 5 });
    check('másnap újra jár (a keret napi)', nextDay.credits === 200 && await env.balance(cili.user) === 800, JSON.stringify(nextDay));

    const dani = await player('Dani', { balance: 0 });
    const parallel = await Promise.all([10, 15, 20, 25].map((streak) => rewards.reward({ steamId64: dani.steamId64, streak })));
    check('egyszerre négy mérföldkő (500+1000+1500+1500): összesen sem több a keretnél (600)',
      parallel.reduce((sum, x) => sum + x.credits, 0) === 600 && await env.balance(dani.user) === 600, JSON.stringify(parallel));

    // A keret elfogyott; ha az állás egy adatbázis-kiesés miatt nem olvasható, nem indulhat elölről.
    const db = raw();
    const { get } = db;
    db.get = async (sql, ...params) => {
      if (/app_state/.test(sql)) throw Object.assign(new Error('kamu kiesés'), { code: 'ECONNRESET' });
      return get.call(db, sql, ...params);
    };
    const outage = await rewards.reward({ steamId64: dani.steamId64, streak: 10 }).then(() => 'fizetett', (error) => error.code);
    db.get = get;
    check('adatbázis-kiesés közben: nem fizet, a napi keret nem indul újra', outage === 'ECONNRESET' && await env.balance(dani.user) === 600
      && (await rewards.reward({ steamId64: dani.steamId64, streak: 10 })).reason === 'daily-cap', String(outage));

    const off = new ArenaStreakRewards({ guildId, credits: 'off' });
    const offResult = await off.reward({ steamId64: dani.steamId64, streak: 10 });
    check('ARENA_STREAK_CREDITS=off: nincs kredit', offResult.credits === 0 && off.enabled() === false && await env.balance(dani.user) === 600);
    const noCap = new ArenaStreakRewards({ guildId, dailyCap: '0' });
    check('ARENA_STREAK_CREDIT_DAILY_CAP=0: nincs kredit', (await noCap.reward({ steamId64: dani.steamId64, streak: 10 })).credits === 0
      && await env.balance(dani.user) === 600);
  });

  await section('S3 jóváírási hiba: nem fizet, a keretet visszaadja, a párbaj attól még rögzül', async () => {
    expectConsole(/nem sikerült jóváírni/);
    let failures = 2;
    let granted = 0;
    const rewards = new ArenaStreakRewards({
      guildId,
      dailyCap: 300,
      grant: async (userId, amount) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('kamu adatbázis-hiba');
        }
        granted += amount;
      },
    });
    const ratings = new ArenaRatings({ guildId, streakRewards: rewards });
    const emma = await player('Emma', { balance: 0 });
    const opponents = await opponentsFor('S3');
    // Az újrapróbálás előtti szünet a virtuális órán: közben tekerjük az időt.
    let run = null;
    const pending = winRun(ratings, emma, opponents, 5).then((value) => { run = value; });
    await env.until(() => run !== null, { maxMs: 30_000 });
    await pending;
    check('kétszeri hiba: a 5. győzelem rögzül, kredit 0', run.at(-1).status === 'recorded' && run.at(-1).streak === 5 && run.at(-1).streakCredits === 0
      && granted === 0, JSON.stringify(run.at(-1)));
    const retry = await rewards.reward({ steamId64: emma.steamId64, streak: 5 });
    check('a keret visszajárt: a következő mérföldkő a teljes 200-at kapja', retry.credits === 200 && granted === 200, JSON.stringify(retry));
  });

  await section('S4 heti királyok: első indítás csak megjegyzi, hétfőn kihirdet és egyszer fizet', async () => {
    const channel = world.addChannel('1v1');
    const ratings = new ArenaRatings({ guildId });
    const kings = new ArenaWeeklyKings(world.client, { guildId, channelId: channel.id, ratings });
    // Az előző szakaszok párbajai egy korábbi hétre kerülnek: át a következő hét elejére (hétfő 0:10, magyar idő).
    const toNextWeek = async () => {
      const end = weekBounds(weekKeyOf(Date.now())).end;
      await env.advance(end - Date.now() + 10 * 60_000);
    };
    await toNextWeek();
    const first = await kings.tick();
    check('első indítás: baseline, nincs üzenet', first.status === 'baseline' && channel.messages.cache.size === 0, JSON.stringify(first));
    check('ugyanazon a héten újra: already_done', (await kings.tick()).status === 'already_done');

    const king = await player('Király', { balance: 0 });
    const sniper = await player('Mesterlövész', { balance: 0 });
    const ghost = await player('Szellem', { link: false });
    const opponents = await opponentsFor('S4');
    await winRun(ratings, king, opponents, 7);
    await winRun(ratings, sniper, opponents, 4, { headshot: true });
    await winRun(ratings, ghost, opponents, 3);
    const before = await totalCredits();

    await toNextWeek();
    const posted = await kings.tick();
    const message = channel.messages.cache.last();
    const embed = message?.embeds?.[0];
    const text = JSON.stringify(embed ?? {});
    check('hétfőn kihirdet: egy üzenet, a sorozatkirály (7) és a fejlövéskirály (4) a Discord-tagként, jutalommal',
      posted.status === 'posted' && channel.messages.cache.size === 1 && text.includes(`<@${king.user.id}>`) && text.includes('7 győzelem egymás után')
      && text.includes(`<@${sniper.user.id}>`) && text.includes('4 fejlövéses győzelem (100%)') && text.includes('+1') && text.includes('kredit'),
      text.slice(0, 600));
    check('a királyok kapnak 1000-1000 kreditet, más nem; az összes kredit pontosan 2000-rel nőtt',
      await env.balance(king.user) === 1000 && await env.balance(sniper.user) === 1000 && await totalCredits() - before === 2000);
    check('senkit nem pingel (allowedMentions)', message && !/@everyone|@here/.test(text));
    check('a hét eredménye a weboldalnak (lastWeek): sorozatkirály Király 7, a Szellem (3) is a listán, név szerint',
      (await kings.lastWeek())?.streak?.[0]?.streak === 7 && (await kings.lastWeek()).streak.some((x) => x.name === 'Szellem' && x.streak === 3));
    check('ugyanazon a héten újra: nem hirdet, nem fizet', (await kings.tick()).status === 'already_done' && channel.messages.cache.size === 1
      && await totalCredits() - before === 2000);
    const restarted = new ArenaWeeklyKings(world.client, { guildId, channelId: channel.id, ratings });
    check('újraindulás után sem kétszer (az állapot az app_state-ben)', (await restarted.tick()).status === 'already_done'
      && (await restarted.lastWeek())?.week === posted.week && await totalCredits() - before === 2000);

    // Egy hét, amelyben a sorozatkirály nincs összekötve, és nincs csatorna: lezárja a hetet, a nem összekötött nem kap.
    const noChannel = new ArenaWeeklyKings(world.client, { guildId, channelId: null, ratings, credits: '500' });
    await winRun(ratings, ghost, opponents, 6);
    await toNextWeek();
    const lonely = await noChannel.tick();
    check('csatorna nélkül is lezárja a hetet; a nem összekötött király nem kap kreditet', lonely.status === 'posted' && lonely.messageId === null
      && lonely.paid.streak === 0 && await totalCredits() - before === 2000 && (await noChannel.lastWeek()).streak[0].name === 'Szellem',
      JSON.stringify(lonely));
  });

  // ELO 4 (2026-12-15): a nagy különbségű (≥ 85% esélyű, „távoli”) párbaj is ad tizedes ELO-pontot, de a sorozatba és a
  // heti királyokba nem számít: új fiókok legyőzésével nem lehet kreditet gyűjteni.
  await section('S4b ELO 4: a távoli győzelem (új fiókok ellen) nem ad sorozat-kreditet, és a heti királyba sem számít', async () => {
    const rewards = new ArenaStreakRewards({ guildId });
    const ratings = new ArenaRatings({ guildId, streakRewards: rewards });
    const kings = new ArenaWeeklyKings(world.client, { guildId, channelId: null, ratings, credits: '500' });
    const farmer = await player('Újfiók-gyűjtő', { balance: 0 });
    const honest = await player('Becsületes', { balance: 0 });
    const before = await totalCredits();
    // 10 vadonatúj fiók (még nincs a táblában: 500-as tudásérték, nagy bizonytalanság) ellen, fejlövéssel.
    const fresh = [];
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      fresh.push(await duel(ratings, farmer, { steamId64: nextSteam(), name: `Új ${i + 1}` }, { headshot: true }));
    }
    check('10 győzelem új fiókok ellen: mind számít (kis tört pont), de távoli: a sorozat 0, kredit nincs, bónusz nincs',
      fresh.every((x) => x.rated && x.far && x.change > 0 && x.bonus === 0 && !x.streakCounted && x.streakCredits === 0)
      && await env.balance(farmer.user) === 0, fresh.map((x) => `${x.change}:${x.far}:${x.streak}`).join(','));
    // A becsületes 3-szor nyer hozzá közeli ellenfelek ellen, fejlövéssel: ez a hét sorozat- és fejlövéskirálya.
    const opponents = await opponentsFor('S4b');
    const honestRun = await winRun(ratings, honest, opponents, 3, { headshot: true });
    check('közeli ellenfelek ellen a sorozat nő (1, 2, 3)', honestRun.map((x) => x.streak).join(',') === '1,2,3' && honestRun.every((x) => !x.far),
      honestRun.map((x) => `${x.streak}:${x.far}`).join(','));
    const end = weekBounds(weekKeyOf(Date.now())).end;
    await env.advance(end - Date.now() + 10 * 60_000);
    const closed = await kings.tick();
    const week = await kings.lastWeek();
    check('a heti királyok: a becsületes (3), az újfiók-gyűjtő sem a sorozat-, sem a fejlövéslistán',
      closed.status === 'posted' && week.streak?.[0]?.name === 'Becsületes' && week.streak[0].streak === 3
      && !week.streak.some((x) => x.name === 'Újfiók-gyűjtő') && !(week.headshot ?? []).some((x) => x.name === 'Újfiók-gyűjtő')
      && (week.headshot ?? [])[0]?.name === 'Becsületes', JSON.stringify(week));
    check('kredit csak a becsületesnek jár (a két királyi jutalom, 500 + 500), az újfiók-gyűjtőnek semmi',
      await env.balance(farmer.user) === 0 && await env.balance(honest.user) === 1000 && await totalCredits() - before === 1000,
      `${await env.balance(farmer.user)} / ${await env.balance(honest.user)} / ${await totalCredits() - before}`);
  });

  await section('S5 senki egyenlege nem negatív', async () => {
    check('nincs negatív egyenleg', (await env.negativeBalances()).length === 0);
  });

  finish();
})();
