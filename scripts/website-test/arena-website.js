// A weboldal élő adatának és játékosprofiljainak próbája a bot oldalán (src/services/arenaWebsite.js), kamu adatokkal:
// memóriás adatbázis valódi 1v1-párbajokkal (arenaRatings.recordDuel), kamu Discord-szerver, virtuális óra, kamu weboldal
// (a feltöltéseket a próba fogja el, hálózat nincs). Futtatás a tároló gyökeréből:
//   node scripts/website-test/arena-website.js
//
// Végigjárja: az élő adatot (online, hangban, az aréna, a párbajfolyam nevei a toplista szabályai szerint), a profilokat
// (ki kap profilt, helyezés, a győzelem–vereség mérleg – 2026-12-07 óta van, a tulajdonos kérésére –, ELO-görbe, utolsó
// párbajok, a Steam-link, a rejtett tag SteamID-je sehol),
// a csak-változás feltöltést, a rejtett tag eltávolítását, a profilképeket (a valódi rajzolóval, JPEG), a profilból kért
// rangkártya-szerkesztő jelzését (pollSoon), és a weboldal kiesését.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { boot, createRunner, src } = require('../economy-test/harness.js');

const WEBSITE = path.join(__dirname, '..', '..', 'website');
const load = (file) => import(pathToFileURL(path.join(WEBSITE, file)).href);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

(async () => {
  // A párbajnaplót a weboldal valódi végpontjai fogadják (kamu D1), és a böngésző valódi kódja (duel-log.js) bontja ki.
  const { FakeD1 } = await import(pathToFileURL(path.join(__dirname, 'fakeD1.mjs')).href);
  const [duelsApi, profilesApi] = [await load('functions/api/arena/duels.js'), await load('functions/api/arena/profiles.js')];
  // A Node figyelmeztetései (kísérleti SQLite, ES-modulok) még a konzolfigyelés előtt.
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  const env = await boot({ seed: 21, start: Date.UTC(2026, 9, 20, 10, 0, 0) });
  const { world } = env;
  const { check, section, finish, expectConsole } = createRunner(env);
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const { ArenaWebsiteSync } = require(src('services/arenaWebsite.js'));
  const { profileSlug } = require(src('services/arenaProfileSlug.js'));
  const { WebsiteSyncService } = require(src('services/websiteSync.js'));
  const guildId = world.guild.id;
  const raw = () => env.db.raw;

  // A kamu Discord-kliens kiegészítése: a szerver a kliens cache-ében, online-szám lekérdezéssel, hangcsatornák nélkül.
  world.guild.client = world.client;
  world.guild.voiceStates = { cache: new Map() };
  let onlineCalls = 0;
  world.client.guilds = {
    cache: new Map([[guildId, world.guild]]),
    fetch: async () => {
      onlineCalls += 1;
      return { approximatePresenceCount: 321 };
    },
  };

  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 10, minDuels: 10 });
  const ID = (n) => `765611979602700${String(n).padStart(2, '0')}`;
  const names = { 1: 'Anna', 2: 'Bela', 3: 'Cili', 4: 'discord.gg/reklam', 5: 'Rejtozkodo', 6: 'Ujonc' };
  let eventSeq = 0;
  const duel = (winner, loser, { headshot = false, weapon = 'ak47' } = {}) => {
    eventSeq += 1;
    return ratings.recordDuel({
      winner: { steamId64: ID(winner), name: names[winner] },
      loser: { steamId64: ID(loser), name: names[loser] },
      weapon,
      headshot,
      occurredAt: Date.now(),
      eventKey: `e${eventSeq}`,
    });
  };

  // Öt játékos körmérkőzése három napon át (mindenkinek 12 párbaj), egy újonc csak 3 párbajjal.
  for (let day = 0; day < 3; day += 1) {
    for (let a = 1; a <= 5; a += 1) {
      for (let b = a + 1; b <= 5; b += 1) {
        // eslint-disable-next-line no-await-in-loop
        await duel((a + b + day) % 3 === 0 ? b : a, (a + b + day) % 3 === 0 ? a : b, { headshot: (a * b) % 2 === 0 });
        // eslint-disable-next-line no-await-in-loop
        await env.advance(10 * 60_000);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await env.advance(DAY);
  }
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await duel(6, 1, { weapon: 'awp' });
  }

  // Anna és a rejtőzködő tag összekötötte a Steam-fiókját (/stat); a rejtőzködő kérte, hogy ne szerepeljen a weboldalon.
  const anna = world.addUser('AnnaDiscord');
  const hiddenUser = world.addUser('Rejtett');
  const link = (user, steam) => raw().run(
    'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
    user.id, steam, Date.now(), Date.now(),
  );
  await link(anna, ID(1));
  await link(hiddenUser, ID(5));
  await raw().run('INSERT INTO user_stats (guild_id, user_id, profile_level) VALUES (?, ?, 37)', guildId, anna.id);
  // Anna VIP (a támogatók köszönete): a profilján, a toplistán és a profilképén jelvény jár neki.
  const { VIP_ROLE_ID } = require(src('services/vipReward.js'));
  world.guild.members.cache.get(anna.id).roles.cache.set(VIP_ROLE_ID, { id: VIP_ROLE_ID });

  // --- Kamu weboldal ---
  const posts = [];
  let siteDown = false;
  const siteEnv = { SYNC_TOKEN: 'titok', CARD_DB: new FakeD1() };
  let duelsDown = false;
  const browser = { window: {}, Intl, Date, Number, Math, Array, Map, Object, String };
  vm.runInNewContext(readFileSync(path.join(WEBSITE, 'public', 'duel-log.js'), 'utf8'), browser);
  const siteLog = async (key) => {
    const response = await duelsApi.onRequestGet({
      request: new Request(`https://cs2hun.hu/api/arena/duels?slug=${key}`), env: siteEnv, waitUntil: () => {},
    });
    const data = await response.json();
    return { status: response.status, text: JSON.stringify(data), duels: data.ok ? browser.window.cs2hunDuels.unpack(data.days) : [] };
  };
  let cardRequests = 0;
  let serverCards = {};
  const originalFetch = global.fetch;
  global.fetch = async (url, init = {}) => {
    const target = String(url);
    if (!target.startsWith('https://cs2hun.pages.dev/')) return new Response('not found', { status: 404 });
    if (siteDown) return new Response('hiba', { status: 503 });
    if (init.headers?.authorization !== 'Bearer titok') return new Response('unauthorized', { status: 401 });
    const path = new URL(target).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    posts.push({ path, body });
    if (path === '/api/live') return Response.json({ ok: true, cardRequests });
    if (path === '/api/arena/profiles') {
      const saved = await profilesApi.onRequestPost({ request: new Request(target, init), env: siteEnv });
      if (!saved.ok) return saved;
      return Response.json({ ok: true, cards: serverCards });
    }
    if (path === '/api/arena/duels') {
      if (duelsDown) return new Response('hiba', { status: 503 });
      return duelsApi.onRequestPost({ request: new Request(target, init), env: siteEnv });
    }
    if (path === '/api/arena/card') {
      serverCards = { ...serverCards, [body.slug]: body.version };
      return Response.json({ ok: true });
    }
    return new Response('not found', { status: 404 });
  };
  const of = (path) => posts.filter((item) => item.path === path);
  const clear = () => { posts.length = 0; };

  let pollSoonCalls = 0;
  const arenaServer = {
    toSnapshot: () => ({
      address: '185.10.20.30:27015', state: 'online', name: 'CS2 HUN | 1v1 Aréna', map: 'aim_redline', players: 4, maxPlayers: 20,
      checkedAt: Date.now(), lastOnlineAt: Date.now(),
    }),
  };
  const sync = new ArenaWebsiteSync(world.client, {
    guildId,
    syncUrl: 'https://cs2hun.pages.dev/api/push',
    token: 'titok',
    hiddenUserIds: hiddenUser.id,
    ratings,
    arenaServer,
    cardEditor: { pollSoon: () => { pollSoonCalls += 1; } },
  });
  const slug = (n) => profileSlug('titok', ID(n));

  try {
    await section('AW1 be van állítva, és titok nélkül nem fut', async () => {
      check('a címmel és a titokkal be van kapcsolva', sync.enabled);
      const off = new ArenaWebsiteSync(world.client, { guildId, syncUrl: 'https://cs2hun.pages.dev/api/push', token: '', ratings });
      check('titok nélkül kikapcsolva (nem tölt fel semmit)', !off.enabled);
      const plain = new ArenaWebsiteSync(world.client, { guildId, syncUrl: 'http://cs2hun.pages.dev/api/push', token: 'titok', ratings });
      check('nem https címre nem küld', !plain.enabled);
    });

    await section('AW2 profilok: ki kap profilt, helyezés, tartalom', async () => {
      clear();
      const result = await sync.profilesOnce();
      const pushed = of('/api/arena/profiles');
      check('a teljes szinkron fut le elsőre', result?.full === true, JSON.stringify(result));
      const profiles = pushed.flatMap((item) => item.body.profiles);
      const slugs = profiles.map((item) => item.slug).sort();
      check('csak a legalább 10 párbajosok, a rejtett tag nélkül (4 profil)', profiles.length === 4
        && slugs.join() === [slug(1), slug(2), slug(3), slug(4)].sort().join(), JSON.stringify(slugs));
      check('az újonc (3 párbaj) nem kap profilt', !slugs.includes(slug(6)));
      check('a rejtett tag nem kap profilt', !slugs.includes(slug(5)));
      const ranks = pushed[0].body.ranks;
      const board = await ratings.getLeaderboard(10);
      const expectRank = (n) => board.find((row) => row.steamId64 === ID(n))?.rank;
      check('a helyezés ugyanaz, mint a toplistán (a rejtett tag is számít a sorrendbe)', [1, 2, 3, 4].every((n) => ranks.ranks[slug(n)] === expectRank(n))
        && ranks.total === 5, JSON.stringify({ ranks, board: board.map((row) => [row.name, row.rank]) }));
      check('a teljes szinkron utolsó kérése takarít (prune)', pushed[pushed.length - 1].body.prune === true);
      const annaProfile = profiles.find((item) => item.slug === slug(1));
      const body = annaProfile?.body ?? {};
      check('összekötött tagnál a Discord-név, a Discord-szint és a profilkép', body.name === anna.username && body.linked === true
        && body.level === 37 && /^https:\/\/cdn\.discordapp\.com\//.test(body.avatarUrl ?? ''), JSON.stringify(body).slice(0, 300));
      check('VIP jelvény: a VIP-rangú, összekötött Annánál vip: true, a többieknél vip: false',
        body.vip === true && profiles.filter((item) => item.slug !== slug(1)).every((item) => item.body.vip === false),
        JSON.stringify(profiles.map((item) => [item.slug, item.body.vip])));
      check('Steam-link: minden profil törzsében ott a saját SteamID (összekötött tagnál is)', annaProfile.steamid === ID(1)
        && profiles.every((item) => item.body.steam === item.steamid));
      check('a rejtett tag SteamID-je sehol nem megy fel', !JSON.stringify(pushed.map((item) => item.body)).includes(ID(5)));
      const player = await ratings.getPlayer(ID(1));
      // 2026-12-07 óta (a tulajdonos kérésére, a 2026-11-01-i döntést felülírva) a profilban van győzelem–vereség.
      check('a profilban a győzelem–vereség mérleg a játékosé', body.wins === player.wins && body.losses === player.losses
        && body.wins + body.losses === player.duels, JSON.stringify({ body: [body.wins, body.losses], player: [player.wins, player.losses, player.duels] }));
      check('ELO, legjobb ELO, párbajok száma', body.elo === player.elo && body.bestElo === player.bestElo && body.duels === player.duels,
        JSON.stringify({ body: [body.elo, body.bestElo, body.duels], player: [player.elo, player.bestElo, player.duels] }));
      check('az ELO-görbe az első párbaj előtti állással indul (0, a kezdés 2026-12-01 óta), és a mostani ELO-val zárul', body.history?.[0]?.[1] === 0
        && body.history[body.history.length - 1][1] === player.elo, JSON.stringify(body.history));
      check('a görbe napi zárásokból áll (legfeljebb 91 pont, időrendben)', body.history.length <= 91
        && body.history.every((point, index) => index === 0 || point[0] > body.history[index - 1][0]));
      check('legfeljebb 8 legutóbbi párbaj, a legfrissebb elöl', body.recent?.length === 8
        && body.recent.every((item, index) => index === 0 || item.at <= body.recent[index - 1].at), JSON.stringify(body.recent?.map((item) => item.at)));
      const linkName = profiles.find((item) => item.slug === slug(4))?.body;
      check('linket tartalmazó játékbeli név helyett semleges név', !/discord\.gg/.test(linkName?.name ?? '') && Boolean(linkName?.name), linkName?.name);
      const vsHidden = body.recent.find((item) => item.opponent.name === 'Rejtett tag');
      check('a rejtett ellenfél neve „Rejtett tag”, link nélkül', Boolean(vsHidden) && vsHidden.opponent.slug === null, JSON.stringify(body.recent.map((item) => item.opponent)));
      const vsBela = body.recent.find((item) => item.opponent.slug === slug(2));
      check('a profilos ellenfélre link mutat (slug)', Boolean(vsBela) && vsBela.opponent.name === 'Bela');
      check('a párbajoknál ±ELO, fejlövés és fegyver', body.recent.every((item) => Number.isFinite(item.change) && typeof item.hs === 'boolean' && typeof item.won === 'boolean'));
      // ELO 4 (2026-12-15): a várható pont egyenlő erős ellenféllel (a győzelem és a vereség, tizedre kerek, nem negatív).
      check('várható pont: győzelem > 0, vereség ≥ 0, tizedre kerekítve, kalibrálódik-e',
        body.even && body.even.win > 0 && body.even.loss >= 0 && typeof body.even.calibrating === 'boolean'
        && [body.even.win, body.even.loss].every((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9), JSON.stringify(body.even));
    });

    await section('AW2b a mérleg az ellenfelek ellen (rivals)', async () => {
      const profiles = new Map(of('/api/arena/profiles').flatMap((item) => item.body.profiles).map((item) => [item.slug, item.body]));
      const won = async (a, b) => Number((await raw().get(
        'SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ? AND winner_steam_id64 = ? AND loser_steam_id64 = ?', guildId, ID(a), ID(b),
      )).n);
      const problems = [];
      for (const a of [1, 2, 3, 4]) {
        const { rivals } = profiles.get(slug(a));
        for (const b of [1, 2, 3, 4].filter((n) => n !== a)) {
          // eslint-disable-next-line no-await-in-loop
          const expected = [await won(a, b), await won(b, a)];
          if (JSON.stringify(rivals.all[slug(b)]) !== JSON.stringify(expected)) problems.push([a, b, rivals.all[slug(b)], expected]);
          const mirror = profiles.get(slug(b)).rivals.all[slug(a)];
          if (mirror[0] !== expected[1] || mirror[1] !== expected[0]) problems.push(['tükör', a, b, mirror]);
        }
      }
      check('mindenki ellen a naplóban lévő győzelmek és vereségek, a két profil egymás tükre', problems.length === 0, JSON.stringify(problems));
      const { rivals } = profiles.get(slug(1));
      check('csak akinek profilja van: a rejtett tag és az újonc nincs benne', rivals.count === 3 && rivals.top.length === 3
        && Object.keys(rivals.all).sort().join() === [slug(2), slug(3), slug(4)].sort().join() && !JSON.stringify(rivals).includes('Rejtett'),
      JSON.stringify(rivals));
      check('a lista a legtöbb közös párbajjal kezdődik, a profilon látható névvel', rivals.top.every((row, index) => index === 0
        || row.wins + row.losses <= rivals.top[index - 1].wins + rivals.top[index - 1].losses)
        && rivals.top.every((row) => row.name === profiles.get(row.slug).name), JSON.stringify(rivals.top));
      const net = Object.entries(rivals.all).filter(([, [w, l]]) => w + l >= 5).map(([key, [w, l]]) => [key, w - l]);
      const best = Math.max(...net.map(([, value]) => value));
      const worst = Math.min(...net.map(([, value]) => value));
      check('kedvenc és legnehezebb ellenfél: a legnagyobb különbség oda és vissza (vagy senki)',
        (best > 0 ? rivals.best.wins - rivals.best.losses === best : rivals.best === null)
        && (worst < 0 ? rivals.worst.wins - rivals.worst.losses === worst : rivals.worst === null), JSON.stringify({ net, best: rivals.best, worst: rivals.worst }));
      check('SteamID nincs a mérlegben', !/7656119\d{10}/.test(JSON.stringify(rivals)));
    });

    await section('AW3 profilképek: a valódi rajzolóval, JPEG-ben, a helyezés sorrendjében', async () => {
      const cards = of('/api/arena/card');
      check('mind a 4 profilnak van képe', cards.length === 4, String(cards.length));
      check('JPEG (base64)', cards.every((item) => /^\/9j\//.test(item.body.image) && item.body.image.length > 10_000), cards.map((item) => item.body.image.slice(0, 8)).join());
      check('a version az ELO-t, a rangot és a helyezést is tartalmazza', cards.every((item) => /^\d+-\d*-\d+-[0-9a-f]{8}$/.test(item.body.version)));
      clear();
      await env.advance(5 * 60_000);
      await sync.profilesOnce();
      check('változás nélkül nem megy fel újra sem profil, sem kép', of('/api/arena/profiles').flatMap((item) => item.body.profiles).length === 0
        && of('/api/arena/card').length === 0, JSON.stringify(posts.map((item) => item.path)));
      check('a helyezések akkor is frissülnek', Boolean(of('/api/arena/profiles')[0]?.body.ranks));
    });

    await section('AW4 egy új párbaj után csak a két érintett profil megy fel', async () => {
      clear();
      await duel(3, 2, { headshot: true, weapon: 'awp' });
      await env.advance(5 * 60_000);
      await sync.profilesOnce();
      const profiles = of('/api/arena/profiles').flatMap((item) => item.body.profiles).map((item) => item.slug).sort();
      check('csak Cili és Béla profilja', profiles.join() === [slug(2), slug(3)].sort().join(), JSON.stringify(profiles));
      const cili = of('/api/arena/profiles').flatMap((item) => item.body.profiles).find((item) => item.slug === slug(3))?.body;
      check('Cili legfrissebb párbaja a győzelem Béla ellen, fejlövéssel', cili?.recent[0].won === true && cili.recent[0].hs === true
        && cili.recent[0].opponent.slug === slug(2), JSON.stringify(cili?.recent[0]));
      const bela = of('/api/arena/profiles').flatMap((item) => item.body.profiles).find((item) => item.slug === slug(2))?.body;
      check('az új párbaj mindkét mérlegben benne van', cili.rivals.all[slug(2)][0] === bela.rivals.all[slug(3)][1]
        && cili.rivals.all[slug(2)][1] === bela.rivals.all[slug(3)][0], JSON.stringify([cili.rivals.all, bela.rivals.all]));
    });

    await section('AW5 élő adat: online, hangban, aréna, párbajfolyam', async () => {
      clear();
      await sync.liveOnce();
      const live = of('/api/live')[0]?.body;
      check('az online-szám a Discordtól jön, a hangban lévők száma a csatornákból', live?.stats.online === 321 && live.stats.voiceNow === 0, JSON.stringify(live?.stats));
      check('az aréna állapota (pálya, létszám)', live?.arena?.map === 'aim_redline' && live.arena.players === 4);
      check('az utolsó 6 óra párbajai (itt 4), a legújabb elöl', live?.feed.length === 4 && live.feed[0].winner.name === 'Cili' && live.feed[0].loser.name === 'Bela'
        && live.feed[0].hs === true && live.feed[0].weapon === 'awp', JSON.stringify(live?.feed[0]));
      check('a profilos játékosoknál link (slug)', live.feed[0].winner.slug === slug(3) && live.feed[0].loser.slug === slug(2));
      check('a párbajfolyamban Anna a Discord-nevén szerepel (nem a játékbeli nevén)', live.feed.some((item) => item.loser.name === anna.username)
        && !live.feed.some((item) => [item.winner.name, item.loser.name].includes('Anna')), JSON.stringify(live.feed.map((item) => [item.winner.name, item.loser.name])));
      check('az újonc (még nincs profilja) link nélkül', live.feed.filter((item) => item.winner.name === 'Ujonc').every((item) => item.winner.slug === null));
      const hiddenRow = live.feed.find((item) => item.winner.name === 'Rejtett tag' || item.loser.name === 'Rejtett tag');
      check('a rejtett tag neve „Rejtett tag”, link nélkül', !live.feed.some((item) => [item.winner.name, item.loser.name].includes('Rejtozkodo'))
        && (!hiddenRow || [hiddenRow.winner, hiddenRow.loser].filter((side) => side.name === 'Rejtett tag').every((side) => side.slug === null)));
      clear();
      await env.advance(30_000);
      await sync.liveOnce();
      check('az online-számot percenként kérdezi a Discordtól (nem minden feltöltésnél)', onlineCalls === 1, String(onlineCalls));
      await env.advance(7 * HOUR);
      clear();
      await sync.liveOnce();
      check('6 óránál régebbi párbaj nem kerül a folyamba', of('/api/live')[0]?.body.feed.length === 0, JSON.stringify(of('/api/live')[0]?.body.feed?.length));
    });

    await section('AW6 profilból kért rangkártya-szerkesztő: a bot azonnal lekérdez', async () => {
      cardRequests = 2;
      await sync.liveOnce();
      check('a weboldal függő kérést jelez: pollSoon', pollSoonCalls === 1, String(pollSoonCalls));
      cardRequests = 0;
      await sync.liveOnce();
      check('kérés nélkül nem kérdez soron kívül', pollSoonCalls === 1);
    });

    await section('AW7 rejtett lett egy tag: a profilja törlődik', async () => {
      await link(world.addUser('Bela-Discord'), ID(2));
      const hidden2 = new Set([hiddenUser.id]);
      const belaLink = await raw().get('SELECT discord_id AS id FROM user_steam_links WHERE steam_id64 = ?', ID(2));
      hidden2.add(belaLink.id);
      sync.hiddenUserIds = hidden2;
      clear();
      await sync.profilesOnce();
      const first = of('/api/arena/profiles')[0]?.body;
      check('Béla slugja a törlendők között', first?.remove?.includes(slug(2)), JSON.stringify(first?.remove));
      check('és már nincs a helyezések között', first && !(slug(2) in first.ranks.ranks));
      const [own, annaLog] = [await siteLog(slug(2)), await siteLog(slug(1))];
      const left = siteEnv.CARD_DB.raw.prepare("SELECT COUNT(*) AS n FROM site_live WHERE key LIKE ?").get(`duels:${slug(2)}:%`);
      check('a párbajnaplója is törlődik, és a többiekében rögtön „Rejtett tag” lesz', own.status === 404 && left.n === 0
        && annaLog.duels.length > 0 && !annaLog.text.includes(slug(2)) && !annaLog.text.includes('Bela'), JSON.stringify([own.status, left.n]));
    });

    await section('AW8 a weboldal kiesése: nem áll le, és utána folytatja', async () => {
      siteDown = true;
      for (let i = 0; i < 6; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await sync.liveOnce();
      }
      check('5 egymás utáni hiba után egy figyelmeztetés', env.consoleLines.filter((line) => /élő adat, profilok/.test(line.text)).length === 1,
        JSON.stringify(env.consoleLines.slice(-3)));
      siteDown = false;
      clear();
      await sync.liveOnce();
      check('helyreállás után újra feltölt', of('/api/live').length === 1);
      expectConsole(/élő adat, profilok/);
    });

    await section('AW9 a toplista (pillanatkép) sorai is a profilra mutatnak', async () => {
      const site = new WebsiteSyncService(world.client, { guildId, url: 'https://cs2hun.pages.dev/api/push', token: 'titok', hiddenUserIds: hiddenUser.id });
      const top = await site.buildArenaTop(world.guild, ratings);
      const cili = top.find((row) => row.name === 'Cili');
      check('a sorban ott a profil slugja', cili?.slug === slug(3), JSON.stringify(cili));
      const hidden = top.find((row) => row.name === 'Rejtett tag');
      check('a rejtett tagnál nincs slug', hidden && hidden.slug === null, JSON.stringify(hidden));
      const annaRow = top.find((row) => row.slug === slug(1));
      check('VIP jelvény a toplistán: Annánál vip: true, Cilinél és a rejtett tagnál false', annaRow?.vip === true && cili?.vip === false
        && hidden?.vip === false, JSON.stringify(top.map((row) => [row.name, row.vip])));
      // A pillanatkép aréna-része: az első 50 sor (a külön /1v1-toplista oldalnak) és a toplistások száma (2026-12-05).
      site.client = { arenaServer: { toSnapshot: () => ({ state: 'online' }), recentMaps: () => [] }, arenaRatings: ratings };
      const arena = await site.buildArena(world.guild);
      const ranked = await ratings.countRanked();
      check('a pillanatképben a toplista és a toplistások száma (ranked)', arena.top.length === top.length && arena.ranked === ranked && ranked >= top.length,
        JSON.stringify({ top: arena.top.length, ranked: arena.ranked, count: ranked }));
      const asked = [];
      const spy = { ...ratings, getLeaderboard: (limit) => { asked.push(limit); return []; }, countRanked: () => 0 };
      await site.buildArenaTop(world.guild, spy);
      check('az 1v1 toplistából 50 sor megy a weboldalra', asked[0] === 50, JSON.stringify(asked));
    });

    await section('AW10 a VIP elvesztése: Anna profilja és profilképe újra felmegy, jelvény nélkül; a többieké nem', async () => {
      world.guild.members.cache.get(anna.id).roles.cache.delete(VIP_ROLE_ID);
      clear();
      await env.advance(5 * 60_000);
      await sync.profilesOnce();
      const pushed = of('/api/arena/profiles').flatMap((item) => item.body.profiles);
      const cards = of('/api/arena/card');
      check('csak Anna profilja megy fel, vip: false', pushed.length === 1 && pushed[0].slug === slug(1) && pushed[0].body.vip === false,
        JSON.stringify(pushed.map((item) => [item.slug, item.body.vip])));
      check('csak Anna profilképe készül újra', cards.length === 1 && cards[0].body.slug === slug(1), JSON.stringify(cards.map((item) => item.body.slug)));
    });

    // Egy játékos naplója a weboldalon ugyanaz-e, mint az adatbázisban (sorrend, eredmény, pont, fegyver, fejlövés, időpont).
    const logMatches = async (n) => {
      const site = await siteLog(slug(n));
      const own = await ratings.getDuelLog(ID(n));
      const line = (duel, at) => [Math.floor(at / 1000), duel.won, duel.hs ?? duel.headshot, duel.weapon, duel.rated === false ? null : duel.change].join('|');
      const [a, b] = [site.duels.map((duel) => line(duel, duel.at)), own.map((duel) => line(duel, duel.occurredAt))];
      return { ok: site.status === 200 && own.length > 0 && a.join() === b.join(), site, own, detail: JSON.stringify([a.length, b.length, a.slice(0, 2), b.slice(0, 2)]) };
    };
    const logsMatch = async (...players) => {
      const results = [];
      // eslint-disable-next-line no-await-in-loop
      for (const n of players) results.push(await logMatches(n));
      return results;
    };
    const daysOf = () => of('/api/arena/duels').flatMap((item) => item.body.days);

    // Itt már Béla és az eredetileg is rejtett tag sem szerepel a weboldalon (AW7).
    await section('AW11 párbajnapló: a teljes előzmény a weboldalon, a bottól a böngészőig', async () => {
      const results = await logsMatch(1, 3, 4);
      check('mindhárom profil naplója ugyanaz, mint az adatbázisban', results.every((item) => item.ok), JSON.stringify(results.map((item) => item.detail)));
      check('több, mint a profilban lévő 8', results.every((item) => item.own.length > 8), JSON.stringify(results.map((item) => item.own.length)));
      const { site } = results[0];
      const names = new Set(site.duels.map((duel) => `${duel.opponent.name}/${duel.opponent.slug}`));
      check('az ellenfelek neve és linkje: a profilosé a profiljáé, a rejtett tagé „Rejtett tag” link nélkül', names.has(`Cili/${slug(3)}`)
        && names.has('Rejtett tag/null') && !site.text.includes('Rejtozkodo') && !site.text.includes('Bela') && !/discord\.gg/.test(site.text), JSON.stringify([...names]));
      check('SteamID nincs a naplóban', !/7656119\d{10}/.test(site.text));
      check('a rejtett tagnak és az újoncnak nincs naplója', (await siteLog(slug(5))).status === 404 && (await siteLog(slug(6))).status === 404);
      clear();
      await env.advance(5 * 60_000);
      await sync.profilesOnce();
      check('változás nélkül nem megy fel napló', of('/api/arena/duels').length === 0);
      await duel(1, 3, { headshot: true });
      await env.advance(5 * 60_000);
      await sync.profilesOnce();
      check('egy új párbaj: csak a két játékos mai napja megy fel', daysOf().length === 2
        && daysOf().map((item) => item.slug).sort().join() === [slug(1), slug(3)].sort().join(), JSON.stringify(daysOf().map((item) => [item.slug, item.day])));
      const [a, c] = [await logMatches(1), await logMatches(3)];
      check('és mindkettőjüknél ott van', a.ok && c.ok && a.site.duels[0].won && !c.site.duels[0].won, JSON.stringify([a.detail, c.detail]));
    });

    await section('AW12 párbajnapló: ha a feltöltés nem sikerül, a profil akkor is felmegy, és a napló pótlódik', async () => {
      clear();
      duelsDown = true;
      await duel(4, 3);
      await env.advance(5 * 60_000);
      const result = await sync.profilesOnce();
      check('a profilok felmentek, a napló nem', result?.pushed === 2 && result.duels === null, JSON.stringify(result));
      // A következő körökben a profil már nem változott, a napló mégis pótlódik, akkor is, ha közben elmúlt egy nap.
      await sync.profilesOnce();
      await env.advance(26 * HOUR);
      duelsDown = false;
      await duel(4, 1);
      await env.advance(60_000);
      await sync.profilesOnce();
      const results = await logsMatch(1, 3, 4);
      check('a kiesés alatti és utáni párbajok is megvannak', results.every((item) => item.ok), JSON.stringify(results.map((item) => item.detail)));
      check('egy figyelmeztetés, nem körönként', env.consoleLines.filter((line) => /párbajnapló\): sikertelen/.test(line.text)).length === 1);
      expectConsole(/párbajnapló\): sikertelen/);
    });

    await section('AW13 párbajnapló: teljes kör, nullázás, régi napok', async () => {
      clear();
      await env.advance(7 * HOUR);
      const result = await sync.profilesOnce();
      check('a teljes kör csak a változott napot küldi (itt nincs ilyen), és jelzi a legrégebbi napot', result.full && daysOf().length === 0
        && Number.isInteger(of('/api/arena/duels').at(-1)?.body.oldestDay), JSON.stringify(of('/api/arena/duels').map((item) => item.body)));
      // Cili ELO-ját nullázzák: a párbajai „nem számított”-ak lesznek, az ellenfelei naplójában is.
      await ratings.resetPlayer(ID(3));
      await sync.refreshAll();
      const anna1 = await logMatches(1);
      check('nullázás után az ellenfélnél is „nem számított”', anna1.ok && anna1.site.duels.filter((item) => item.opponent.name === 'Cili').length > 0
        && anna1.site.duels.filter((item) => item.opponent.name === 'Cili').every((item) => item.change === null), anna1.detail);
      // Ami a bot naplójából már kiöregedett, a weboldalról is eltűnik.
      const first = await raw().get('SELECT MIN(occurred_at) AS at FROM arena_duels WHERE guild_id = ?', guildId);
      const cut = (Math.floor(first.at / DAY) + 1) * DAY;
      await raw().run('DELETE FROM arena_duels WHERE guild_id = ? AND occurred_at < ?', guildId, cut);
      await sync.refreshAll();
      const old = siteEnv.CARD_DB.raw.prepare("SELECT COUNT(*) AS n FROM site_live WHERE key LIKE 'duels:%' AND CAST(substr(key, 18) AS INTEGER) < ?").get(cut / DAY);
      const after = await logsMatch(1, 4);
      check('a kiöregedett nap a weboldalról is eltűnik, a többi marad', old.n === 0 && after.every((item) => item.ok), JSON.stringify([old.n, after.map((item) => item.detail)]));
    });
  } finally {
    global.fetch = originalFetch;
    sync.stop();
  }

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
