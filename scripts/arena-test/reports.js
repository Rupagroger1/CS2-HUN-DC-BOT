// A játékosjelentések (/report a játékban; src/services/arenaReports.js) próbája kamu Discorddal, memóriás SQLite-tal és
// virtuális órával: mi kerül az adminok kártyájára, a korlátok, az összevonás, a gombok, és hogy hálózati vagy adatbázishiba
// miatt ne vesszen el jelentés, és ne menjen ki kétszer. A végén a valódi HTTP-végpont.
//
//   node scripts/arena-test/reports.js
const http = require('http');
const H = require('../economy-test/harness.js');

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const steam = (n) => `765611970000000${String(n).padStart(2, '0')}`;
const TARGET = steam(1);
const OTHER = steam(2);
const REPORTER = steam(11);
const ROLE = '1200000000000000001';

// A valódi hálózat a virtuális órával együtt.
const settle = (promise) => {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  return (async () => {
    while (!done) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    return promise;
  })();
};

(async () => {
  const env = await H.boot();
  const { check, section, expectConsole, finish } = H.createRunner(env);
  const { world } = env;
  const guildId = world.guild.id;
  const access = require(H.src('services/commandAccess.js'));
  // Mentési hiba: a következő ennyi mentés nem sikerül (a setJsonState a harness hibáit megkerüli).
  const { setJsonState, getJsonState } = env.database;
  let failSaves = 0;
  env.database.setJsonState = async (key, value) => {
    if (failSaves > 0 && value && key.startsWith('arena:reports:')) {
      failSaves -= 1;
      throw new Error('Connection lost');
    }
    return setJsonState(key, value);
  };
  const { ArenaReports, _internal } = require(H.src('services/arenaReports.js'));
  const { ArenaRatings } = require(H.src('services/arenaRatings.js'));

  const ratings = new ArenaRatings({ guildId, minDuels: 1 });
  const channels = [];
  let facts = { avatarUrl: 'https://avatars.steamstatic.com/kamu.jpg', createdAt: Date.now() - 800 * DAY, cs2Hours: 45, vacBans: 1, gameBans: 0, daysSinceLastBan: 412 };
  // Minden szakasz saját csatornával és saját nyilvántartással.
  const make = async (options = {}) => {
    const channel = world.addChannel(`ticket${channels.length + 1}`);
    channels.push(channel);
    await setJsonState(`arena:reports:${guildId}`, null);
    const reports = new ArenaReports(world.client, {
      guildId, channelId: channel.id, roleIds: [ROLE], ratings, presence: { playtimeOf: async () => new Map([[TARGET, 7_500]]) },
      connectUrl: 'https://cs2hun.hu/1v1/csatlakozas', accountFacts: async () => facts, ...options,
    });
    return { channel, reports };
  };
  let seq = 0;
  const report = (over = {}) => {
    seq += 1;
    return {
      id: `proba-${String(seq).padStart(6, '0')}`, reporter: REPORTER, reporterName: 'Matyi', target: TARGET, targetName: 'Kovács Bence', targetLeft: false,
      reason: 'cheat', note: 'falon át lő', map: 'am_mirage_mid_p', players: 12, dueled: true, ...over,
    };
  };
  const cards = (channel) => [...channel.messages.cache.values()].filter((message) => !message.deleted);
  const send = async (reports, over) => {
    const result = await reports.accept(report(over));
    await reports.flush();
    return result;
  };
  const adminRole = access.ROLE_IDS_BY_KEY.get('probaidos_admin');
  const admin = (name) => {
    const user = world.addUser(name);
    world.guild.members.cache.get(user.id).roles.cache.set(adminRole, { id: adminRole });
    return user;
  };
  const press = async (reports, user, message, action, { outcome = null, modal = false } = {}) => {
    const no = /#(\d+)/.exec(message.text())[1];
    const said = [];
    const interaction = {
      customId: `arenareport:${action}:${no}`, user, member: world.guild.members.cache.get(user.id), message, modal: null, deferred: false, replied: false,
      isButton: () => !modal, isModalSubmit: () => modal, isRepliable: () => true,
      fields: { getTextInputValue: () => outcome },
      showModal: async (built) => { interaction.modal = built.toJSON(); interaction.replied = true; },
      deferUpdate: async () => { interaction.deferred = true; },
      reply: async (payload) => { said.push(payload.content); interaction.replied = true; },
      followUp: async (payload) => { said.push(payload.content); },
    };
    if (!reports.isReportInteraction(interaction.customId)) throw new Error(`nem jelentés-gomb: ${interaction.customId}`);
    await reports.handleInteraction(interaction);
    return { said: said.join('\n'), modal: interaction.modal };
  };

  await section('A kártya tartalma', async () => {
    await ratings.recordDuel({ winner: { steamId64: TARGET, name: 'Kovács Bence' }, loser: { steamId64: REPORTER, name: 'Matyi' }, weapon: 'ak47', headshot: true, occurredAt: Date.now() - 2 * MIN, eventKey: 'jelentes-proba-1' });
    await env.database.initDatabase().then((db) => db.run(
      'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', '100000000000000077', REPORTER, Date.now(), Date.now(),
    ));
    const { channel, reports } = await make();
    const result = await send(reports);
    check('a válasz: elküldve, és hogy mikor küldhet újat', result.status === 'sent' && result.wait === _internal.COOLDOWN_MS / 1000, JSON.stringify(result));
    const [card] = cards(channel);
    const text = card?.text() ?? '';
    const has = (name, ...parts) => check(name, parts.every((part) => text.includes(part)), text);
    check('egy üzenet, a rangok pingjével az elején', cards(channel).length === 1 && text.startsWith(`<@&${ROLE}>`), text);
    has('új jelentés, sorszámmal és okkal', 'Új jelentés #1', 'Csalás');
    has('a jelentett neve, SteamID-je és profilja', 'Kovács Bence', TARGET, `https://steamcommunity.com/profiles/${TARGET}`);
    has('a jelentő neve, SteamID-je és Discordja', 'Matyi', REPORTER, '<@100000000000000077>');
    has('a leírás idézetként', '> falon át lő');
    has('ELO és mérleg', '1 győzelem, 0 vereség');
    has('Steam-fiók: kitiltás, kor, CS2-idő', '1 VAC-kitiltás (412 napja)', 'a fiók kora 2 év', '45 óra CS2');
    has('játékidő a szerveren', '2 óra 5 perc a szerveren');
    has('egymás ellen és az utolsó párbajuk', 'Matyi 0–1 Kovács Bence', 'AK-47', 'fejlövés');
    has('pálya és létszám', 'Mirage Mid', '12 játékos');
    check('első jelentésnél nincs „korábbi” sor', !text.includes('Korábbi jelentései'), text);
    check('gombok: Átveszem, Megoldva, Alaptalan, Steam-profil, Csatlakozás',
      card.buttons().map((button) => button.label).join(',') === 'Átveszem,Megoldva,Alaptalan,Steam-profil,Csatlakozás', JSON.stringify(card.buttons()));
  });

  await section('Kevés adattal is kimegy', async () => {
    const broken = () => { throw new Error('nem elérhető'); };
    const { channel, reports } = await make({
      ratings: { getPlayer: broken, getHeadToHead: broken, getRecentDuels: broken }, presence: { playtimeOf: broken }, accountFacts: broken, connectUrl: null, roleIds: [],
    });
    await send(reports, { note: null, map: '', players: 0, targetLeft: true, dueled: false });
    const text = cards(channel)[0]?.text() ?? '';
    check('a kártya kimegy a nevekkel és a SteamID-kkel', [TARGET, REPORTER, 'Csalás', 'a jelentett már kilépett'].every((part) => text.includes(part)), text);
    check('üres vagy hibás érték nem látszik', !/null|undefined|NaN/.test(text), text);
    // Egy lassú Steam sem tartja vissza sokáig.
    const slow = await make({ accountFacts: () => new Promise(() => {}) });
    const pending = send(slow.reports);
    await env.advance(15_000);
    await pending;
    check('lassú Steam mellett is kimegy', cards(slow.channel).length === 1);
  });

  await section('Rosszindulatú név és leírás', async () => {
    const { channel, reports } = await make();
    await send(reports, { targetName: '**@everyone** <@1>', reporterName: '[katt](https://rossz.hu)', note: `<@&${ROLE}> @here https://rossz.hu\n# nagy ${'x'.repeat(500)}` });
    const [card] = cards(channel);
    const body = card.text().split('\n').slice(1).join('\n');
    check('nincs belőle említés', !body.includes('@everyone') && !body.includes('@here') && !body.includes('<@1>') && !body.includes(`<@&${ROLE}>`), body);
    check('nincs belőle kattintható link', !body.includes('https://rossz') && !body.includes('](https://rossz'), body);
    check('a leírás egy sor, vágva', !body.includes('\n# nagy') && !body.includes('x'.repeat(201)), body);
  });

  await section('Hibás kérések', async () => {
    const { channel, reports } = await make();
    const bad = [{ target: REPORTER }, { target: '123' }, { reporter: 'x' }, { reason: 'toString' }, { reason: '' }, { id: 'x' }, { target: null }];
    for (const over of bad) check(`elutasítva: ${JSON.stringify(over)}`, (await send(reports, over)).status === 'invalid');
    check('nem ment ki semmi', cards(channel).length === 0 && (await reports.accept(null)).status === 'invalid');
  });

  await section('Korlátok', async () => {
    const { channel, reports } = await make();
    const first = report();
    await reports.accept(first);
    await reports.flush();
    check('ugyanaz a kérés másodszor: elküldve, de nem lesz belőle második', (await reports.accept(first)).status === 'sent' && cards(channel).length === 1);
    check('ugyanaz a játékos egy napon belül: már megvan', (await send(reports)).status === 'duplicate');
    await env.advance(MIN);
    const early = await send(reports, { target: OTHER });
    check('3 percen belül más sem: várni kell, a hátralévő idővel', early.status === 'cooldown' && early.wait === 120, JSON.stringify(early));
    for (let i = 0; i < 4; i += 1) {
      await env.advance(3 * MIN);
      check(`${i + 2}. jelentés a napi keretben`, (await send(reports, { target: steam(20 + i) })).status === 'sent');
    }
    await env.advance(3 * MIN);
    check('a napi keret fölött nem', (await send(reports, { target: steam(30) })).status === 'limit');
    check('más játékos közben jelenthet', (await send(reports, { target: steam(30), reporter: steam(12) })).status === 'sent');
    await env.advance(DAY);
    check('egy nap múlva újra', (await send(reports, { target: steam(31) })).status === 'sent');
    check('a kártyák száma', cards(channel).length === 7, String(cards(channel).length));
  });

  await section('Több jelentés ugyanarról', async () => {
    const { channel, reports } = await make();
    await send(reports);
    await env.advance(10 * MIN);
    await send(reports, { reporter: steam(12), reporterName: 'Zoli', reason: 'abuse', note: 'anyázik' });
    let all = cards(channel);
    check('nem lesz második kártya, csak egy rövid válasz', all.length === 2 && all[0].text().includes('Jelentették (2)') && all[0].text().includes('Zoli')
      && all[0].text().includes('Csalás, Sértő viselkedés'), all.map((message) => message.text()).join('\n=====\n'));
    check('a második jelentőnél nincs újabb ping', all[1].text().includes('Újabb jelentés #1') && !all[1].text().includes(`<@&${ROLE}>`), all[1].text());
    await env.advance(10 * MIN);
    await send(reports, { reporter: steam(13), reporterName: 'Petra' });
    all = cards(channel);
    check('a harmadiknál van, és kiírja, hányan jelentették', all.length === 3 && all[2].text().startsWith(`<@&${ROLE}>`) && all[2].text().includes('3 játékos'), all[2]?.text());
    await env.advance(7 * HOUR);
    await send(reports, { reporter: steam(14), reporterName: 'Gergő' });
    all = cards(channel);
    check('6 óra múlva új ügy, a korábbival a kártyán', all.length === 4 && all[3].text().includes('Új jelentés #2') && all[3].text().includes('Korábbi jelentései:** 1 (1 nyitott)'), all[3]?.text());
    // Egyszerre érkező jelentések: egy kártya, minden jelentő rajta.
    const burst = await make();
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => burst.reports.accept(report({ reporter: steam(40 + i), reporterName: `J${i}` }))));
    await burst.reports.flush();
    const main = cards(burst.channel).filter((message) => message.text().includes('Új jelentés'));
    check('hat egyszerre érkező: egy ügy', results.every((r) => r.status === 'sent') && main.length === 1 && main[0].text().includes('Jelentették (6)')
      && main[0].text().includes('és még 1 jelentés'), main.map((message) => message.text()).join('\n=====\n'));
  });

  await section('Ping-áradat', async () => {
    const { channel, reports } = await make();
    for (let i = 0; i < 12; i += 1) await send(reports, { reporter: steam(50 + i), target: steam(70 + i) });
    const pinged = cards(channel).filter((message) => message.text().startsWith('<@&'));
    check(`12 új ügyből óránként legfeljebb ${_internal.MAX_PINGS_PER_HOUR} ping, de minden kártya kimegy`, cards(channel).length === 12 && pinged.length === _internal.MAX_PINGS_PER_HOUR, `${cards(channel).length}/${pinged.length}`);
  });

  await section('Kezelés a gombokkal', async () => {
    const { channel, reports } = await make();
    const boss = admin('fonok');
    const helper = admin('segito');
    const member = world.addUser('tag');
    await send(reports);
    const [card] = cards(channel);
    check('sima tag nem kezelheti', (await press(reports, member, card, 'claim')).said.includes('csak az adminok') && card.text().includes('Új jelentés'));
    await press(reports, boss, card, 'claim');
    check('átvéve: látszik, ki kezeli, és az Átveszem gomb eltűnt', card.text().includes('Folyamatban #1') && card.text().includes(`Átvette <@${boss.id}>`)
      && !card.buttons().some((button) => button.label === 'Átveszem'), card.text());
    check('a kártya többi adata megmaradt', card.text().includes('1 VAC-kitiltás') && card.text().includes('falon át lő'), card.text());
    check('más már nem veheti át', (await press(reports, helper, card, 'claim')).said.includes(`<@${boss.id}>`));
    const asked = await press(reports, helper, card, 'resolve');
    check('a Megoldva megkérdezi, mi lett az intézkedés', asked.modal?.custom_id === 'arenareport:resolve:1' && card.text().includes('Folyamatban'), JSON.stringify(asked.modal));
    await press(reports, helper, card, 'resolve', { modal: true, outcome: 'kitiltva 7 napra' });
    check('lezárva: ki, és mi lett', card.text().includes('Megoldva #1') && card.text().includes(`Lezárta <@${helper.id}>`) && card.text().includes('> kitiltva 7 napra'), card.text());
    check('lezárva csak az Újranyitás és a profil', card.buttons().map((button) => button.label).join(',') === 'Újranyitás,Steam-profil', JSON.stringify(card.buttons()));
    check('kétszer nem zárható le', (await press(reports, boss, card, 'unfounded')).said.includes('már lezárta') && card.text().includes('Megoldva'));
    await press(reports, boss, card, 'reopen');
    check('újranyitható', card.text().includes('Új jelentés #1') && card.buttons().some((button) => button.label === 'Átveszem') && !card.text().includes('Lezárta'), card.text());
    await press(reports, boss, card, 'resolve', { modal: true });
    await env.advance(5 * MIN);
    check('intézkedés után, ha folytatja, ugyanaz a játékos újra jelentheti', (await send(reports)).status === 'sent' && cards(channel).length === 2);
    check('a kezelés nem küld újabb üzenetet', cards(channel).length === 2);

    // Admin a saját ügyében.
    const own = admin('jelentett');
    await env.database.initDatabase().then((db) => db.run(
      'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', own.id, OTHER, Date.now(), Date.now(),
    ));
    await send(reports, { target: OTHER, targetName: 'Admin', reporter: steam(12) });
    const mine = cards(channel).at(-1);
    check('a róla szólót nem kezelheti', (await press(reports, own, mine, 'unfounded')).said.includes('másik admin')
      && (await press(reports, own, mine, 'resolve')).modal === null && mine.text().includes('Új jelentés'), mine.text());
    const stale = await make();
    check('a már nem nyilvántartott jelentésnél megmondja', (await press(stale.reports, boss, card, 'claim')).said.includes('nincs meg'));
  });

  await section('Alaptalan jelentések', async () => {
    const { channel, reports } = await make();
    const boss = admin('biro');
    for (let i = 0; i < 3; i += 1) {
      await send(reports, { target: steam(80 + i) });
      await press(reports, boss, cards(channel).at(-1), 'unfounded');
      await env.advance(HOUR);
      if (i === 1) {
        await send(reports, { target: steam(85) });
        check('a kártyán látszik, hogy volt már alaptalan jelentése', cards(channel).at(-1).text().includes('2 alaptalan jelentése volt'), cards(channel).at(-1).text());
        await env.advance(HOUR);
      }
    }
    const blocked = await send(reports, { target: steam(90) });
    check('három alaptalan után egy hétig nem jelenthet', blocked.status === 'blocked' && blocked.wait > 6 * 86_400, JSON.stringify(blocked));
    check('más igen', (await send(reports, { target: steam(90), reporter: steam(12) })).status === 'sent');
    await env.advance(7 * DAY);
    check('egy hét múlva újra', (await send(reports, { target: steam(91) })).status === 'sent');
  });

  await section('Discord- és adatbázishiba', async () => {
    const { channel, reports } = await make();
    expectConsole(/1v1 jelentések: egy kártya most nem küldhető ki/, /mentése nem sikerült/, /nem menthető/);
    world.failApi('send', { times: 2 });
    check('Discord-hiba mellett is elfogadja', (await send(reports)).status === 'sent' && cards(channel).length === 0);
    await env.advance(_internal.RETRY_MS + 1_000);
    await env.advance(_internal.RETRY_MS + 1_000);
    await reports.flush();
    check('később kimegy, egyszer', cards(channel).length === 1, String(cards(channel).length));

    // Újraindulás: egy másik példány küldi ki, ami még nem ment ki.
    world.failApi('send', { times: 1 });
    await send(reports, { target: OTHER, reporter: steam(12) });
    reports.stop();
    const again = new ArenaReports(world.client, { guildId, channelId: channel.id, roleIds: [ROLE], ratings, accountFacts: async () => facts });
    await again.start();
    await again.flush();
    check('újraindulás után is kimegy, a régi nem ismétlődik', cards(channel).length === 2 && cards(channel)[1].text().includes('#2'), cards(channel).map((message) => message.text()).join('\n=====\n'));

    // Az adatbázis nem ment: a játékos nem kap „elküldve” választ, és az ismételt kérés rendben megy.
    const body = report({ target: steam(33), reporter: steam(13) });
    failSaves = 1;
    const refused = await again.accept(body).then(() => null, (error) => error);
    check('ha nem menthető, hibával tér vissza', refused instanceof Error);
    check('az ismételt kérés sikerül', (await again.accept(body)).status === 'sent');
    await again.flush();
    check('és egy kártya lesz belőle', cards(channel).length === 3);

    // A kártya kiment, de az azonosítója nem menthető: ne menjen ki még egyszer.
    const late = report({ target: steam(34), reporter: steam(14) });
    await again.flush();
    const accepted = again.accept(late);
    await accepted;
    failSaves = 1;
    await again.flush();
    await env.advance(_internal.RETRY_MS + 1_000);
    await again.flush();
    const both = cards(channel).filter((message) => message.text().includes(steam(34)));
    check('kiküldés utáni mentési hiba: nem megy ki kétszer, és az adatai megvannak', both.length === 1 && both[0].text().includes('1 VAC-kitiltás'), String(both.length));

    // Gomb mentési hibával.
    const boss = admin('mento');
    failSaves = 1;
    const tried = await press(again, boss, both[0], 'claim');
    check('a gomb megmondja, ha nem sikerült menteni', tried.said.includes('nem sikerült elmenteni') && both[0].text().includes('Új jelentés'), tried.said);

    // Az admin kitörölte a kártyát.
    both[0].markDeleted();
    await again.accept(report({ target: steam(34), reporter: steam(15) }));
    await again.flush();
    await env.advance(4 * MIN);
    await send(again, { target: steam(34), reporter: steam(16) });
    check('a törölt kártya helyett a következő jelentés új ügy', cards(channel).filter((message) => message.text().includes(steam(34))).length === 1);
    again.stop();
  });

  await section('Egy játékos adatainak törlése', async () => {
    const { channel, reports } = await make();
    await send(reports);
    await env.advance(5 * MIN);
    await send(reports, { reporter: steam(12), reporterName: 'Zoli' });
    await send(reports, { reporter: TARGET, reporterName: 'Kovács Bence', target: OTHER, targetName: 'Másik', note: 'a barátom' });
    check('előtte: két ügy és egy válasz', cards(channel).length === 3);
    check('a törlés két ügyet érint', await reports.forget(TARGET) === 2);
    await reports.flush();
    const left = cards(channel);
    const state = JSON.stringify(await getJsonState(`arena:reports:${guildId}`));
    check('a róla szóló kártya és a válasza eltűnt', left.length === 1 && left[0].text().includes('Másik'), left.map((message) => message.text()).join('\n'));
    check('a sajátjában se a neve, se a SteamID-je', !left[0].text().includes('Kovács Bence') && !left[0].text().includes(TARGET) && left[0].text().includes('törölt játékos'), left[0].text());
    check('a nyilvántartásban sincs', !state.includes(TARGET) && !state.includes('Kovács Bence'), state);
  });

  await section('A végpont (valódi HTTP)', async () => {
    const { ArenaLogReceiver } = require(H.src('services/arenaLogReceiver.js'));
    const { channel, reports } = await make();
    const token = 'kamu-kulcs-0123456789abcdef';
    const port = await settle(new Promise((resolve) => {
      const server = http.createServer();
      server.listen(0, '127.0.0.1', () => { const { port: free } = server.address(); server.close(() => resolve(free)); });
    }));
    const receiver = new ArenaLogReceiver({ token, port, allowedIps: '127.0.0.1', ingest: {}, reports });
    await settle(Promise.resolve(receiver.start()));
    const post = (body, key = token) => settle(new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: `/cs2-api/${key}/report`, method: 'POST' }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      req.on('error', (error) => resolve({ status: 0, body: error.message }));
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    }));
    const ok = await post(report());
    await reports.flush();
    check('helyes kulccsal: 200, elküldve, és kint a kártya', ok.status === 200 && JSON.parse(ok.body).status === 'sent' && cards(channel).length === 1, JSON.stringify(ok));
    check('a várakozás is a válaszban van', JSON.parse((await post(report({ target: OTHER }))).body).status === 'cooldown');
    check('rossz kulccsal: 404', (await post(report(), 'rossz-kulcs-0123456789abcdef')).status === 404);
    check('hibás adat: 400', (await post({ reporter: 1 })).status === 400 && (await post('{nem json')).status === 400);
    expectConsole(/mentése nem sikerült/);
    failSaves = 1;
    check('ha nem menthető: 503 (a plugin újra próbálja)', (await post(report({ reporter: steam(12), target: OTHER }))).status === 503);
    receiver.reports = null;
    check('jelentések nélkül: 404', (await post(report())).status === 404);
    await settle(Promise.resolve(receiver.stop()));
  });

  await finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
