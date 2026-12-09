// A weboldal heti toplistájának próbája (src/services/weeklyBoard.js + a websiteSync.js heti része), kamu adatokkal:
// memóriás adatbázis, kamu Discord-szerver, virtuális óra, kamu weboldal (a feltöltést a próba fogja el, hálózat nincs).
// Futtatás a tároló gyökeréből: `node scripts/website-test/weekly.js`
//
// Végigjárja: első indítás a hét közepén, heti XP-sorrend, üzenet XP nélkül, nullázás utáni újraszámolás, újraindítás,
// hétváltás (a lezárt hét végeredménye), a téli időszámítás hetét, a kihagyott heteket, az adatbázis-kiesést, és a
// weboldalra küldött adatot (kilépett tag, rejtett tag, a hétfő éjféli soron kívüli feltöltés).
const { boot, createRunner, src } = require('../economy-test/harness.js');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

(async () => {
  // 2026. október 14., szerda 12:00 (budapesti idő, nyári időszámítás).
  const env = await boot({ seed: 11, start: Date.UTC(2026, 9, 14, 10, 0, 0) });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const leveling = require(src('leveling.js'));
  const database = require(src('database.js'));
  // Adatbázis-kiesés az állapot betöltésekor (W9): a heti modul betöltése előtt cseréljük, hogy az ezt használja.
  let failStateLoads = 0;
  const originalGetJsonState = database.getJsonState;
  database.getJsonState = async (...args) => {
    if (failStateLoads > 0) {
      failStateLoads -= 1;
      throw Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' });
    }
    return originalGetJsonState(...args);
  };
  const { WeeklyBoard, weekKeyOf, weekBounds } = require(src('services/weeklyBoard.js'));
  const { WebsiteSyncService } = require(src('services/websiteSync.js'));
  const guildId = world.guild.id;
  const raw = () => env.db.raw;

  const addXp = (user, amount, type = leveling.XP_TYPES.TEXT) => leveling.addExperience(guildId, user.id, amount, type);
  const addMessages = async (user, count) => {
    for (let i = 0; i < count; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await leveling.recordMessageActivity(guildId, user.id, world.channel.id, Date.now());
    }
  };
  const addVoice = (user, seconds) => raw().run(
    'UPDATE user_stats SET voice_seconds = voice_seconds + ? WHERE guild_id = ? AND user_id = ?',
    seconds, guildId, user.id,
  );
  const ids = (entries) => entries.map((entry) => entry.userId);
  const find = (entries, user) => entries.find((entry) => entry.userId === user.id);
  const storedState = () => originalGetJsonState(`website_weekly:${guildId}`);
  // Az óra a megadott budapesti időpontra (a nyári/téli időszámítást a weekBounds-ból vett hétkezdet adja).
  const setTo = async (timestamp) => env.advance(timestamp - Date.now());

  // Régi tagok, akiknek már van XP-jük a mérés indulása előtt (ez nem számít bele a hétbe).
  const veteran = await env.user('Veteran');
  const rookie = await env.user('Ujonc');
  const chatter = await env.user('Csevego');
  await addXp(veteran, 50_000);
  await addXp(veteran, 20_000, leveling.XP_TYPES.VOICE);
  await addMessages(veteran, 40);
  await addVoice(veteran, 90_000);
  await addXp(rookie, 1_000);

  let board = new WeeklyBoard({ guildId });
  const firstStart = Date.now();

  await section('W1 első indítás a hét közepén', async () => {
    const week = await board.getStandings();
    check('a hét hétfő 00:00-kor kezdődik (budapesti idő)', week.start === Date.UTC(2026, 9, 11, 22, 0, 0), new Date(week.start).toISOString());
    check('és a következő hétfő 00:00-kor ér véget', week.end === Date.UTC(2026, 9, 18, 22, 0, 0), new Date(week.end).toISOString());
    check('a mérés most indult, nem a hét elején', week.measuredFrom === firstStart, String(week.measuredFrom));
    check('a korábban szerzett XP nem számít bele: a lista üres', week.entries.length === 0, JSON.stringify(week.entries));
    check('nincs múlt heti lista', week.lastWeek === null);
    const state = await storedState();
    check('a kiindulópont elmentődött', state?.weekKey === '2026-10-12' && Array.isArray(state.users?.[veteran.id]), JSON.stringify(state)?.slice(0, 200));
  });

  await section('W2 heti sorrend: heti XP, üzenet XP nélkül nem számít', async () => {
    await env.advance(2 * HOUR);
    await addXp(veteran, 300);
    await addMessages(veteran, 20);
    await addVoice(veteran, 600);
    await addXp(rookie, 500);
    await addXp(rookie, 40, leveling.XP_TYPES.VOICE);
    await addMessages(chatter, 15);
    const week = await board.getStandings();
    check('a sorrend a heti XP szerint: Újonc, Veterán', JSON.stringify(ids(week.entries)) === JSON.stringify([rookie.id, veteran.id]), JSON.stringify(week.entries));
    const v = find(week.entries, veteran);
    check('a veterán heti értékei: +300 XP, 20 üzenet, 10 perc hang', v?.xp === 300 && v.messages === 20 && v.voiceSeconds === 600, JSON.stringify(v));
    check('az újonc hang-XP-je is beszámít (+540 XP)', find(week.entries, rookie)?.xp === 540, JSON.stringify(find(week.entries, rookie)));
    check('aki csak üzenetet írt XP nélkül, nincs a listán', !find(week.entries, chatter));
  });

  await section('W3 holtversenyben az üzenetszám dönt', async () => {
    const tie = await env.user('Dontetlen');
    await addXp(tie, 540);
    await addMessages(tie, 5);
    const week = await board.getStandings();
    const order = ids(week.entries);
    check('azonos XP-nél a több üzenet előrébb áll', order.indexOf(tie.id) < order.indexOf(rookie.id), JSON.stringify(week.entries));
  });

  await section('W4 nullázás után onnantól számol újra', async () => {
    await leveling.resetExperience(guildId, veteran.id, leveling.XP_TYPES.TEXT);
    let week = await board.getStandings();
    check('a nullázott tag nem kerül negatívba és nem marad bent a régi értékkel', !find(week.entries, veteran), JSON.stringify(find(week.entries, veteran)));
    await addXp(veteran, 120);
    await addMessages(veteran, 3);
    week = await board.getStandings();
    const v = find(week.entries, veteran);
    check('a nullázás utáni XP és üzenetek számítanak', v?.xp === 120 && v.messages === 3, JSON.stringify(v));
    check('a hangidő nem nullázódott, az a hét eleje óta számít tovább', v?.voiceSeconds === 600, JSON.stringify(v));
    const state = await storedState();
    check('a lejjebb vitt kiindulópont el is mentődött', state?.users?.[veteran.id]?.[1] === 0, JSON.stringify(state?.users?.[veteran.id]));
  });

  await section('W5 újraindítás után ugyanaz az állás', async () => {
    const before = await board.getStandings();
    board = new WeeklyBoard({ guildId });
    const after = await board.getStandings();
    check('az új példány az elmentett kiindulópontból ugyanazt adja', JSON.stringify(after) === JSON.stringify(before), `${JSON.stringify(before.entries)} != ${JSON.stringify(after.entries)}`);
  });

  let finalWeek = null;
  await section('W6 hétváltás: a lezárt hét végeredménye a múlt hét', async () => {
    await setTo(Date.UTC(2026, 9, 18, 21, 50, 0)); // vasárnap 23:50
    await addXp(rookie, 1_000);
    finalWeek = await board.getStandings();
    await setTo(Date.UTC(2026, 9, 18, 22, 0, 5)); // hétfő 00:00:05
    const week = await board.getStandings();
    check('új hét kezdődött (okt. 19.)', week.start === Date.UTC(2026, 9, 18, 22, 0, 0) && weekKeyOf(Date.now()) === '2026-10-19');
    check('a folytatólagos mérésnél az új hét a hét elejétől számít', week.measuredFrom === week.start);
    check('az új hét listája üres', week.entries.length === 0, JSON.stringify(week.entries));
    check('a múlt hét végeredménye a vasárnap esti állás', JSON.stringify(week.lastWeek?.entries) === JSON.stringify(finalWeek.entries), `${JSON.stringify(week.lastWeek?.entries)}`);
    check('a múlt hét a mérés indulásától számít (szerda 12:00)', week.lastWeek?.measuredFrom === firstStart && week.lastWeek.start === finalWeek.start);
    await addXp(veteran, 77);
    const next = await board.getStandings();
    check('az új héten a hétfői XP már az új hétbe számít', next.entries.length === 1 && find(next.entries, veteran)?.xp === 77, JSON.stringify(next.entries));
    check('a múlt heti lista közben nem változik', JSON.stringify(next.lastWeek?.entries) === JSON.stringify(finalWeek.entries));
  });

  await section('W7 a téli időszámítás hete (okt. 25.) 167 órás', async () => {
    const { start, end } = weekBounds('2026-10-19');
    check('hétfő 00:00 nyári időben (22:00 UTC)', start === Date.UTC(2026, 9, 18, 22, 0, 0));
    check('a vége hétfő 00:00 téli időben (23:00 UTC)', end === Date.UTC(2026, 9, 25, 23, 0, 0), new Date(end).toISOString());
    check('vasárnap 23:30 téli időben még ez a hét', weekKeyOf(Date.UTC(2026, 9, 25, 22, 30, 0)) === '2026-10-19');
    check('hétfő 00:10 téli időben már a következő', weekKeyOf(Date.UTC(2026, 9, 25, 23, 10, 0)) === '2026-10-26');
  });

  await section('W8 kihagyott hét után nincs több hetet átfogó „múlt hét”', async () => {
    await setTo(Date.UTC(2026, 10, 4, 11, 0, 0)); // nov. 4., szerda 12:00 (téli idő)
    const week = await board.getStandings();
    check('a mérés most indul újra (nem a hét elejétől)', week.measuredFrom === Date.now() && week.start === Date.UTC(2026, 10, 1, 23, 0, 0));
    check('nincs múlt heti lista', week.lastWeek === null);
    check('az új lista üres', week.entries.length === 0, JSON.stringify(week.entries));
  });

  await section('W9 adatbázis-kiesés induláskor: nem ír felül semmit', async () => {
    const before = await storedState();
    const fresh = new WeeklyBoard({ guildId });
    failStateLoads = 1;
    let failed = false;
    try {
      await fresh.getStandings();
    } catch {
      failed = true;
    }
    check('az állapot betöltése hibát jelez', failed);
    check('a tárolt kiindulópont érintetlen', JSON.stringify(await storedState()) === JSON.stringify(before));
    await addXp(rookie, 10);
    const week = await fresh.getStandings();
    check('a következő körben rendben betölt és számol', find(week.entries, rookie)?.xp === 10, JSON.stringify(week.entries));
  });

  // --- A weboldalra küldött adat ---

  const pushes = [];
  global.fetch = async (url, init) => {
    pushes.push({ at: Date.now(), url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => '' };
  };
  // A kamu szerver kiegészítése azzal, amit a weboldal-szinkron olvas.
  const guild = world.guild;
  guild.client = world.client;
  guild.memberCount = 6000;
  guild.vanityURLCode = null;
  guild.afkChannelId = null;
  guild.voiceStates = { cache: new Map() };
  world.client.guilds = {
    cache: new Map([[guild.id, guild]]),
    fetch: async () => ({ approximatePresenceCount: 321 }),
  };
  const fetchMember = guild.members.fetch;
  guild.members.fetch = async (arg) => (arg === undefined ? guild.members.cache : fetchMember(arg));
  for (const member of guild.members.cache.values()) member.displayAvatarURL = () => member.user.displayAvatarURL();

  const hidden = await env.user('Rejtozkodo');
  const leaver = await env.user('Kilepo');
  for (const member of guild.members.cache.values()) member.displayAvatarURL = () => member.user.displayAvatarURL();
  const service = new WebsiteSyncService(world.client, {
    guildId,
    url: 'https://cs2hun.test/api/push',
    token: 'kamu-token',
    hiddenUserIds: hidden.id,
  });

  await section('W10 feltöltés: név, kép, rejtett és kilépett tag', async () => {
    await addXp(hidden, 900);
    await addXp(leaver, 5_000);
    guild.members.cache.delete(leaver.id);
    await service.runOnce();
    const body = pushes.at(-1)?.body;
    const weekly = body?.weekly;
    check('a feltöltésben ott a heti lista', Boolean(weekly && Array.isArray(weekly.top)), JSON.stringify(body)?.slice(0, 300));
    check('a hét határai és a mérés kezdete is', weekly?.start === Date.UTC(2026, 10, 1, 23, 0, 0) && weekly.end === Date.UTC(2026, 10, 8, 23, 0, 0) && weekly.measuredFrom > weekly.start);
    check('a kilépett tag kimarad, a helyezések folytonosak', weekly?.top.every((row, index) => row.rank === index + 1) && !weekly.top.some((row) => row.name.startsWith('Kilepo')), JSON.stringify(weekly?.top));
    const hiddenRow = weekly?.top.find((row) => row.xp === 900);
    check('a rejtett tag név és kép nélkül, de a helyén', hiddenRow?.name === 'Rejtett tag' && hiddenRow.avatarUrl === null && hiddenRow.rank === 1, JSON.stringify(hiddenRow));
    const rookieRow = weekly?.top.find((row) => row.name === rookie.username);
    check('a többiek névvel és képpel', rookieRow?.xp === 10 && /^https:\/\/cdn\.discordapp\.com\//.test(rookieRow.avatarUrl ?? ''), JSON.stringify(rookieRow));
    check('a sorokban nincs Discord-azonosító', !JSON.stringify(weekly).includes(rookie.id));
    check('az összesített toplista változatlanul megvan', Array.isArray(body?.topLevels) && body.topLevels.length > 0 && body.topLevels[0].rank === 1);
    check('a feltöltés jóval a weboldal 64 KB-os korlátja alatt', JSON.stringify(body).length < 16 * 1024, String(JSON.stringify(body).length));
  });

  // A Community oldal adatai (2026-12-09): a hét hang- és chatkirályai, a mai és a heti aktivitás összege, és hogy a
  // hangban lévők melyik csatornacsoportban vannak (csak a nyilvános kategóriák neve; szoba- és tagnév soha).
  await section('W10b Community oldal: heti királyok, aktivitás, hangcsatorna-csoportok', async () => {
    const talker = await env.user('Beszedes');
    const listener = await env.user('Hallgatag');
    await addXp(talker, 200);
    await addMessages(talker, 30);
    await addXp(listener, 100, leveling.XP_TYPES.VOICE);
    await addVoice(listener, 5_400);
    for (const user of [talker, listener]) guild.members.cache.get(user.id).displayAvatarURL = () => user.displayAvatarURL();

    // Kamu aktivitás-összesítő (a valódi alakja: activityStats.summarizeActivity), tagazonosítókkal a top-listákban.
    const summaryCalls = [];
    const fakeSummary = (key) => ({
      messages: key === 'ma' ? 1234 : 9876,
      chatters: 55,
      voiceMinutes: 3_000,
      voiceUsers: 40,
      peak: { count: 17, at: Date.now() - HOUR },
      joins: 6,
      leaves: 2,
      commands: 321,
      partialCoverage: false,
      deltas: { messagesPercent: 12, voiceMinutesPercent: -5, peakDiff: 3 },
      series: key === 'ma'
        ? Array.from({ length: 24 }, (_, hour) => ({ key: String(hour), hour, messages: hour * 2, voice: hour, future: hour > 13, partial: hour === 13, untracked: hour === 0 }))
        : Array.from({ length: 7 }, (_, index) => ({ key: `2026-11-0${index + 1}`, day: `2026-11-0${index + 1}`, messages: 100 + index, voice: 10 + index, future: false, partial: index === 6, untracked: false })),
      topChatters: [{ id: talker.id, value: 30 }],
      topVoice: [{ id: listener.id, value: 90 }],
    });
    world.client.activityStats = { getSummary: async (key) => { summaryCalls.push(key); return fakeSummary(key); } };

    // Hangban: két nyilvános kategória (díszített névvel), egy zárt (admin), egy kategória nélküli szoba, az AFK és egy bot.
    const everyone = { id: guild.id };
    guild.roles = { ...(guild.roles ?? {}), everyone, cache: guild.roles?.cache ?? new Map([[everyone.id, everyone]]) };
    const category = (id, name, visible) => ({ id, name, permissionsFor: (role) => ({ has: () => role === everyone && visible }) });
    const premier = category('900000000000000001', '━━ 🎮 𝐏𝐑𝐄𝐌𝐈𝐄𝐑 ━━', true);
    const chill = category('900000000000000002', '🎧 | Chill & beszélgetés', true);
    const admin = category('900000000000000003', '🔒 Admin', false);
    const room = (id, parent) => ({ id, parent });
    const rooms = {
      p1: room('910000000000000001', premier), p2: room('910000000000000002', premier),
      c1: room('910000000000000003', chill), a1: room('910000000000000004', admin), loose: room('910000000000000005', null),
      afk: room('910000000000000006', null),
    };
    guild.afkChannelId = rooms.afk.id;
    const people = [['p1', false], ['p1', false], ['p2', false], ['c1', false], ['a1', false], ['loose', false], ['afk', false], ['p2', true]];
    guild.voiceStates = { cache: new Map(people.map(([key, bot], index) => [`u${index}`, {
      channelId: rooms[key].id, channel: rooms[key], member: { user: { bot } },
    }])) };

    await service.runOnce();
    const body = pushes.at(-1)?.body;
    const weekly = body?.weekly;
    check('a hét hangja: a legtöbb hangidő elöl, névvel', weekly?.voice?.[0]?.name === listener.username && weekly.voice[0].voiceSeconds === 5_400 && weekly.voice[0].rank === 1,
      JSON.stringify(weekly?.voice));
    check('a hét chatje: a legtöbb üzenet elöl', weekly?.chat?.[0]?.name === talker.username && weekly.chat[0].messages === 30, JSON.stringify(weekly?.chat));
    check('legfeljebb 3-3 tag, és csak akinek van hangideje / üzenete', weekly.voice.length <= 3 && weekly.chat.length <= 3
      && weekly.voice.every((row) => row.voiceSeconds > 0) && weekly.chat.every((row) => row.messages > 0));
    const today = body?.activity?.today;
    const week = body?.activity?.week;
    check('a mai aktivitás összegei', today?.messages === 1234 && today.chatters === 55 && today.voiceMinutes === 3_000 && today.peak === 17
      && today.joins === 6 && today.commands === 321, JSON.stringify(today));
    check('a változás a tegnapihoz képest', today?.change?.messages === 12 && today.change.voice === -5, JSON.stringify(today?.change));
    check('óránként, a még el nem kezdett órák nélkül; a mérés előtti óra „nincs adat”', today?.series.length === 14 && today.series[13].h === 13
      && today.series[5].m === 10 && today.series[0].m === null, JSON.stringify(today?.series));
    check('az elmúlt 7 nap naponként', week?.messages === 9876 && week.series.length === 7 && week.series[6].day === '2026-11-07' && week.series[6].m === 106,
      JSON.stringify(week?.series));
    check('a mai üzenetszám a régi helyén is megvan', body?.stats?.messagesToday === 1234);
    check('az aktivitásban nincs tagazonosító', !JSON.stringify(body.activity).includes(talker.id) && !JSON.stringify(body.activity).includes(listener.id));
    const voice = body?.stats;
    check('a hangban: 6 ember (az AFK és a bot nélkül), 5 foglalt szobában', voice?.voiceNow === 6 && voice.voiceRooms === 5, JSON.stringify(voice));
    check('csoportok: a nyilvános kategóriák, díszítés nélkül, létszám szerint', JSON.stringify(voice?.voiceGroups)
      === JSON.stringify([{ name: 'PREMIER', people: 3, rooms: 2 }, { name: 'Chill & beszélgetés', people: 1, rooms: 1 }]), JSON.stringify(voice?.voiceGroups));
    check('a zárt kategória neve és a szobák neve nem kerül ki', !JSON.stringify(body.stats).includes('Admin'));

    await env.advance(5 * 60_000);
    await service.runOnce();
    check('a 7 napos összesítő negyedóráig megmarad (a mai minden körben friss)', summaryCalls.filter((key) => key === '7nap').length === 1
      && summaryCalls.filter((key) => key === 'ma').length === 2, JSON.stringify(summaryCalls));
    guild.voiceStates = { cache: new Map() };
    guild.afkChannelId = null;
  });

  await section('W11 hétfő 00:00-kor soron kívüli feltöltés a lezárt héttel', async () => {
    guild.members.cache.set(leaver.id, { id: leaver.id, user: leaver, displayName: leaver.username, displayAvatarURL: () => leaver.displayAvatarURL() });
    await setTo(Date.UTC(2026, 10, 8, 22, 55, 0)); // vasárnap 23:55
    service.scheduleWeekTurn();
    const before = pushes.length;
    await env.advance(5 * 60_000 + 4_000);
    check('éjfél előtt még nem fut', pushes.length === before);
    await env.advance(1_000);
    await env.until(() => pushes.length > before && !service.inflight, { maxMs: 4_000 });
    const turn = pushes.slice(before);
    check('pontosan egy soron kívüli feltöltés futott', turn.length === 1, String(turn.length));
    const at = turn[0]?.at ?? 0;
    check('éjfél után 5 másodperccel', at >= Date.UTC(2026, 10, 8, 23, 0, 5) && at < Date.UTC(2026, 10, 8, 23, 0, 10), new Date(at).toISOString());
    const weekly = turn[0]?.body?.weekly;
    check('az új hét üres listával indul', weekly?.top.length === 0 && weekly.start === Date.UTC(2026, 10, 8, 23, 0, 0), JSON.stringify(weekly?.top));
    check('a múlt hét végeredménye: a visszatért tag is látszik', weekly?.lastWeek?.top.some((row) => row.xp === 5_000) && weekly.lastWeek.top[0].xp === 5_000, JSON.stringify(weekly?.lastWeek?.top));
    check('a következő hétváltás is be van állítva', Boolean(service.weekTimer));
    service.stop();
    check('leállításkor az időzítő is törlődik', service.weekTimer === null);
  });

  finish();
})();
