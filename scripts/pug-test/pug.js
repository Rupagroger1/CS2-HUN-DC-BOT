// 10 fős sorbaállás (/pug) kamu adatokkal: a valódi pugManager, a valódi SQL egy memóriás SQLite-on, kamu Discord-világ
// (hangszobákkal, rangokkal, hangállapotokkal) és virtuális óra. A data/ mappába nem ír.
//
//   node scripts/pug-test/pug.js
const { boot, createRunner, src } = require('../economy-test/harness.js');
const { extendWorld } = require('./world.js');

// A tartalék rangosztály Premier-sávjainak szerepkörei (lfgRanks.js FALLBACK_PREMIER).
const PREMIER = {
  p1: '1150393142042960042', // 1 000 – 4 999
  p2: '1150394065649668128', // 5 000 – 9 999
  p3: '1150394213494698044', // 10 000 – 14 999
  p4: '1150394592638795898', // 15 000 – 19 999
  p5: '1150394663958741122', // 20 000 – 24 999
  p6: '1150395181187739690', // 25 000 – 29 999
  p7: '1150394847149170749', // 30 000 – 35 000
};

(async () => {
  const env = await boot({ seed: 23 });
  const world = extendWorld(env.world);
  const { check, section, expectConsole, finish } = createRunner(env);
  const rating = require(src('services/pugRating.js'));
  const { buildFallbackDirectory } = require(src('services/lfgRanks.js'));
  const PugManager = require(src('services/pugManager.js'));
  const pug = env.load('pug');
  const raw = () => env.db.raw;

  const directory = buildFallbackDirectory();
  const faceit = new Map();
  let faceitDelayMs = 0;
  const alertChannel = world.addPugChannel('riasztasok');
  const managerOptions = () => ({
    guildId: world.guild.id,
    rankDirectory: { get: async () => directory },
    verifyFaceit: async (userId) => {
      if (faceitDelayMs) await new Promise((resolve) => { setTimeout(resolve, faceitDelayMs); });
      return faceit.get(userId) ?? null;
    },
    getAlertChannelId: () => alertChannel.id,
  });
  let manager = new PugManager(world.client, managerOptions());
  world.client.pugManager = manager;
  await manager.init();

  let counter = 0;
  function players(count, prefix, { ranks = [], faceitElos = [] } = {}) {
    return Array.from({ length: count }, (_, i) => {
      counter += 1;
      const user = world.addPugMember(`${prefix}${counter}`, { roleIds: ranks[i] ? [PREMIER[ranks[i]]] : [] });
      if (faceitElos[i]) faceit.set(user.id, { elo: faceitElos[i], level: null });
      return user;
    });
  }

  // Megvárja, amíg az interakciók (parancs vagy gomb) feldolgozása véget ér, közben teker a virtuális órán.
  async function settle(...interactions) {
    let finished = false;
    Promise.all(interactions.map((interaction) => interaction.done)).then(() => { finished = true; });
    await env.until(() => finished, { maxMs: 60_000, stepMs: 25 });
    return finished;
  }

  const lastText = (interaction) => interaction.privateTexts().at(-1) ?? '';

  async function lobbyOf(user) {
    const row = await raw().get(
      `SELECT l.id FROM pug_players p JOIN pug_lobbies l ON l.id = p.lobby_id
       WHERE p.user_id = ? AND l.status IN ('open', 'veto', 'live') ORDER BY l.id DESC`,
      user.id,
    );
    return row ? manager.getLobby(Number(row.id)) : null;
  }

  function cardOf(lobby, channel = world.channel) {
    return channel.messages.cache.get(lobby.messageId) ?? null;
  }

  async function create(user, channel = world.channel) {
    const interaction = world.command(pug, user, {}, { channel });
    await settle(interaction);
    return interaction;
  }

  async function join(user, lobby, channel = world.channel) {
    const interaction = world.pugClick(manager, user, cardOf(lobby, channel), 'Csatlakozom');
    await settle(interaction);
    return interaction;
  }

  // Egy lobby 10 fővel (az első a szervező). Visszaadja a friss lobbyt.
  async function fullLobby(users) {
    await create(users[0]);
    let lobby = await lobbyOf(users[0]);
    for (const user of users.slice(1)) {
      // eslint-disable-next-line no-await-in-loop
      await join(user, lobby);
    }
    lobby = await manager.getLobby(lobby.id);
    return lobby;
  }

  // A soron következő kapitány tilt egy pályát (az első még bent lévőt, vagy a megadottat).
  async function banNext(lobby, mapName = null) {
    const current = await manager.getLobby(lobby.id);
    const captainId = current.state.teams[current.state.turn].captainId;
    const captain = world.client.users.cache.get(captainId);
    const card = cardOf(current);
    const target = mapName ?? card.activeButtons().find((b) => b.customId.includes(':ban:')).label;
    const interaction = world.pugClick(manager, captain, card, (b) => b.customId.includes(':ban:') && b.label === target);
    await settle(interaction);
    return { interaction, map: target, captain };
  }

  async function confirm(user, message, label, confirmLabel) {
    const ask = world.pugClick(manager, user, message, label);
    await settle(ask);
    const prompt = ask.replyMessage;
    if (!prompt?.buttons().length) return { ask, prompt, done: null };
    const done = world.pugClick(manager, user, prompt, confirmLabel);
    await settle(done);
    return { ask, prompt, done };
  }

  // --- Tiszta függvények ---

  await section('PG1 játékerő-becslés és csapatbeosztás', async () => {
    const ratingsSets = [
      [2500, 2100, 1900, 1800, 1500, 1400, 1300, 1000, 800, 600],
      [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
      [3500, 600, 600, 600, 600, 600, 600, 600, 600, 600],
      [1234, 987, 1555, 2010, 777, 1640, 1100, 1890, 905, 1300],
    ];
    let wrong = 0;
    for (const ratings of ratingsSets) {
      const list = ratings.map((value, i) => ({ userId: `u${i}`, rating: value }));
      const split = rating.balanceTeams(list, () => 0.3);
      // Független ellenőrzés: minden 5-ös felosztás közül a legkisebb különbség.
      let best = Infinity;
      for (let mask = 0; mask < 1024; mask += 1) {
        if (mask.toString(2).split('').filter((bit) => bit === '1').length !== 5) continue;
        const sumA = list.filter((_, i) => mask & (1 << i)).reduce((acc, p) => acc + p.rating, 0);
        best = Math.min(best, Math.abs(ratings.reduce((a, b) => a + b, 0) - 2 * sumA));
      }
      const ids = [...split.A, ...split.B].map((p) => p.userId).sort();
      if (split.A.length !== 5 || split.B.length !== 5 || new Set(ids).size !== 10 || Math.abs(split.sumA - split.sumB) !== best) wrong += 1;
    }
    check('a beosztás mindig a legkisebb különbségű 5–5-ös felosztás', wrong === 0, `${wrong} hibás`);
    check('a kapitány a csapat legerősebbje', rating.pickCaptain([{ userId: 'a', rating: 900 }, { userId: 'b', rating: 1900 }, { userId: 'c', rating: 1200 }]).userId === 'b');

    const verified = rating.resolveRating({ faceit: { elo: 2150, level: 10 }, member: null, directory });
    check('összekötött Faceit: a valódi ELO számít', verified.rating === 2150 && verified.source === 'faceit', JSON.stringify(verified));
    const member = (roleIds) => ({ roles: { cache: new Map(roleIds.map((id) => [id, {}])) } });
    const premier = rating.resolveRating({ faceit: null, member: member([PREMIER.p3]), directory });
    check('Premier 10 000 – 14 999 ≈ 1 275', premier.rating === 1275 && premier.source === 'premier', JSON.stringify(premier));
    const highest = rating.resolveRating({ faceit: null, member: member([PREMIER.p1, PREMIER.p5]), directory });
    check('több Premier-sávnál a legmagasabb számít', highest.rating === rating.premierToElo(22500), JSON.stringify(highest));
    const none = rating.resolveRating({ faceit: null, member: member([]), directory });
    check('rang nélkül alapérték', none.rating === rating.DEFAULT_RATING && none.source === 'default', JSON.stringify(none));
    const levelOnly = rating.resolveRating({ faceit: { elo: null, level: 7 }, member: null, directory });
    check('ELO nélküli Faceit-szint: a szint sávjának közepe', levelOnly.rating === rating.FACEIT_LEVEL_ELO[7], JSON.stringify(levelOnly));
    const ladder = directory.modes.premier.ladder.map((entry) => rating.estimateFromRanks(member(entry.roleIds), directory).rating);
    check('a Premier-sávok becslése szigorúan nő', ladder.every((value, i) => i === 0 || value > ladder[i - 1]), ladder.join(', '));
  });

  await section('PG2 a pályalista beállítása (PUG_MAP_POOL)', async () => {
    const { parseMapPool, DEFAULT_MAP_POOL } = PugManager;
    check('alapból 7 pálya, a Cache-sel', DEFAULT_MAP_POOL.length === 7 && DEFAULT_MAP_POOL.includes('Cache') && !DEFAULT_MAP_POOL.includes('Overpass'));
    check('vesszővel elválasztva, ismétlés nélkül', JSON.stringify(parseMapPool(' Mirage, Inferno ,mirage,Nuke ')) === JSON.stringify(['Mirage', 'Inferno', 'Nuke']));
    check('1 pálya érvénytelen', parseMapPool('Mirage') === null);
    check('11 pálya érvénytelen', parseMapPool('a,b,c,d,e,f,g,h,i,j,k') === null);
  });

  // --- Élő út ---

  await section('PG3 teljes meccs: 10 beálló, csapatok, hangszobák, tiltás, meccs vége', async () => {
    const ranks = ['p7', 'p6', 'p5', 'p4', 'p4', 'p3', 'p3', 'p2', 'p1', null];
    const users = players(10, 'Jatekos', { ranks, faceitElos: [null, null, 2400] });
    const waiting = world.addLobbyVoice();
    for (const user of users.slice(0, 6)) world.setVoice(user, waiting);

    const command = await create(users[0]);
    const created = await lobbyOf(users[0]);
    check('a /pug privát választ ad a lobby linkjével', /Kész a lobby/.test(lastText(command)) && command.replyMessage?.ephemeral, lastText(command));
    check('a kártya kint van a csatornában (1/10)', cardOf(created) && /1\/10/.test(cardOf(created).title()), cardOf(created)?.title());
    check('a kártyán Csatlakozom / Kilépek / Lezárás gomb', ['Csatlakozom', 'Kilépek', 'Lezárás'].every((label) => cardOf(created).buttons().some((b) => b.label === label)));

    const second = await join(users[1], created);
    check('beálláskor privát visszajelzés a használt értékkel', /Beálltál \(2\/10\)/.test(lastText(second)) && /Premier/.test(lastText(second)), lastText(second));
    const verified = await join(users[2], created);
    check('összekötött Faceit-fióknál a valódi ELO', /Faceit 2\s?400 ELO/.test(lastText(verified)), lastText(verified));
    for (const user of users.slice(3, 9)) {
      // eslint-disable-next-line no-await-in-loop
      await join(user, created);
    }
    check('9 főnél még gyűjt', /9\/10/.test(cardOf(created).title()), cardOf(created).title());
    const roomsBefore = world.createdRooms.length;
    const last = await join(users[9], created);
    const lobby = await manager.getLobby(created.id);
    check('10 főnél tiltásra vált', lobby.status === 'veto', lobby.status);
    check('a 10. beálló privát értesítést kap a csapatáról', /Megvan a 10 fő/.test(lastText(last)), lastText(last));
    const teamA = lobby.players.filter((p) => p.team === 'A');
    const teamB = lobby.players.filter((p) => p.team === 'B');
    check('két 5 fős csapat', teamA.length === 5 && teamB.length === 5);
    const best = rating.balanceTeams(lobby.players, () => 0).diff;
    const diff = Math.abs(teamA.reduce((a, p) => a + p.rating, 0) - teamB.reduce((a, p) => a + p.rating, 0));
    check('a csapatok összege a lehető legközelebb van egymáshoz', diff === best, `${diff} vs ${best}`);
    const capA = lobby.players.find((p) => p.userId === lobby.state.teams.A.captainId);
    const capB = lobby.players.find((p) => p.userId === lobby.state.teams.B.captainId);
    check('a kapitányok a csapatuk legerősebbjei', capA.rating === Math.max(...teamA.map((p) => p.rating)) && capB.rating === Math.max(...teamB.map((p) => p.rating)));
    const sumA = teamA.reduce((a, p) => a + p.rating, 0);
    const sumB = teamB.reduce((a, p) => a + p.rating, 0);
    check('az erősebb csapat kezdi a tiltást', sumA === sumB || lobby.state.turn === (sumA > sumB ? 'A' : 'B'), `${sumA} / ${sumB} -> ${lobby.state.turn}`);

    const rooms = world.createdRooms.slice(roomsBefore);
    check('két hangszoba nyílt', rooms.length === 2 && lobby.state.rooms.A && lobby.state.rooms.B, rooms.map((r) => r.name).join(', '));
    check('a szobák 5 fősek és a kártya kategóriájában vannak', rooms.every((room) => room.userLimit === 5 && room.parentId === world.channel.parentId));
    const roomA = world.guild.channels.cache.get(lobby.state.rooms.A);
    const roomB = world.guild.channels.cache.get(lobby.state.rooms.B);
    check('a szobák privátok: csak a saját csapat léphet be', teamA.every((p) => roomA.canConnect(p.userId) && !roomB.canConnect(p.userId))
      && teamB.every((p) => roomB.canConnect(p.userId) && !roomA.canConnect(p.userId)) && !roomA.canConnect('9999'));
    const moved = users.slice(0, 6).every((user) => {
      const team = lobby.players.find((p) => p.userId === user.id).team;
      return world.guild.members.cache.get(user.id).voice.channelId === lobby.state.rooms[team];
    });
    check('a hangban ülő játékosok átkerültek a csapatuk szobájába', moved);
    check('aki nem ült hangban, azt nem húzta be a bot', world.guild.members.cache.get(users[9].id).voice.channelId === null);
    const ping = world.channel.messages.cache.find((m) => /Megvan a 10 fő a PUG/.test(m.content));
    check('a csatornában szól a 10 játékosnak', ping && users.every((user) => ping.content.includes(`<@${user.id}>`)), ping?.content);

    const card = cardOf(lobby);
    check('a kártyán a pályák gombjai és a két csapat', card.buttons().filter((b) => b.customId.includes(':ban:')).length === 7 && /A csapat/.test(card.text()) && /B csapat/.test(card.text()));
    const turnCaptain = lobby.state.teams[lobby.state.turn].captainId;
    const otherTeam = lobby.state.turn === 'A' ? 'B' : 'A';
    const outsider = world.pugClick(manager, world.client.users.cache.get(lobby.players.find((p) => p.userId !== capA.userId && p.userId !== capB.userId).userId), card, 'Mirage');
    await settle(outsider);
    check('nem kapitány nem tilthat', /Csak a kapitányok/.test(lastText(outsider)), lastText(outsider));
    const wrongTurn = world.pugClick(manager, world.client.users.cache.get(lobby.state.teams[otherTeam].captainId), card, 'Mirage');
    await settle(wrongTurn);
    check('a másik kapitány nem tilthat soron kívül', /várd meg a sorodat/.test(lastText(wrongTurn)), lastText(wrongTurn));

    const banned = [];
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const { map } = await banNext(lobby, ['Nuke', 'Ancient', 'Anubis', 'Cache', 'Dust II', 'Inferno'][i]);
      banned.push(map);
    }
    const live = await manager.getLobby(lobby.id);
    check('6 tiltás után a megmaradt pálya a meccs pályája', live.status === 'live' && live.state.map === 'Mirage', `${live.status} ${live.state.map}`);
    check('a tiltások felváltva jöttek', live.state.bans.every((ban, i) => ban.team === (i % 2 === 0 ? lobby.state.turn : otherTeam)) && live.state.bans.every((ban) => !ban.auto));
    check('a kártya a meccs nézetét mutatja (Meccs vége gomb)', /Mirage/.test(cardOf(live).title()) && cardOf(live).activeButtons().some((b) => b.label === 'Meccs vége'));
    check('a pálya kihirdetése a csatornában', world.channel.messages.cache.some((m) => /a pálya \*\*Mirage\*\*/.test(m.content)));

    const lateBan = world.pugPress(manager, world.client.users.cache.get(turnCaptain), card, `pug:ban:${lobby.id}:0`);
    await settle(lateBan);
    check('a tiltás vége után a régi tiltógomb érthető választ ad', /véget ért/.test(lastText(lateBan)), lastText(lateBan));

    const stranger = players(1, 'Idegen')[0];
    const refused = await confirm(stranger, cardOf(live), 'Meccs vége', 'Igen, vége');
    check('kívülálló nem zárhatja le a meccset', /kapitányok, a szervező/.test(refused.prompt?.text() ?? ''), refused.prompt?.text());
    const captainUser = world.client.users.cache.get(capB.userId);
    world.setVoice(captainUser, roomB);
    const ended = await confirm(captainUser, cardOf(live), 'Meccs vége', 'Igen, vége');
    const finished = await manager.getLobby(lobby.id);
    check('a kapitány megerősítés után lezárja a meccset', finished.status === 'finished' && /lezárva/.test(ended.prompt.text()), `${finished.status} ${ended.prompt?.text()}`);
    check('a hangszobák törölve', roomA.deleted && roomB.deleted && world.guild.members.cache.get(captainUser.id).voice.channelId === null);
    check('a kártya végleges, gomb nélkül', cardOf(finished).buttons().length === 0 && /véget ért/.test(cardOf(finished).title()), cardOf(finished).title());
    const again = await create(users[3]);
    check('a meccs után a játékosok újra indíthatnak PUG-ot', /Kész a lobby/.test(lastText(again)), lastText(again));
    const fresh = await lobbyOf(users[3]);
    await confirm(users[3], cardOf(fresh), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG4 egy tag egyszerre csak egy lobbyban lehet', async () => {
    const [a, b, c] = players(3, 'Egyszerre');
    await create(a);
    await create(b);
    const lobbyA = await lobbyOf(a);
    const lobbyB = await lobbyOf(b);
    const first = await join(c, lobbyA);
    check('az elsőbe beállt', /Beálltál/.test(lastText(first)), lastText(first));
    const second = await join(c, lobbyB);
    check('a másodikba nem állhat be', /másik PUG-ban/.test(lastText(second)), lastText(second));
    const again = await join(c, lobbyA);
    check('ugyanoda kétszer sem', /Már bent vagy/.test(lastText(again)), lastText(again));
    const own = await create(c);
    check('lobbyban ülve nem indíthat újat', /Már benne vagy egy PUG-ban/.test(lastText(own)), lastText(own));
    const leave = world.pugClick(manager, c, cardOf(lobbyA), 'Kilépek');
    await settle(leave);
    const now = await join(c, lobbyB);
    check('kilépés után beállhat a másikba', /Beálltál/.test(lastText(now)), lastText(now));
    await confirm(a, cardOf(lobbyA), 'Lezárás', 'Igen, lezárom');
    await confirm(b, cardOf(lobbyB), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG5 kilépés, és ha mindenki kilép, a lobby lezárul', async () => {
    const [owner, guest] = players(2, 'Kilepo');
    await create(owner);
    const lobby = await lobbyOf(owner);
    await join(guest, lobby);
    const out = world.pugClick(manager, guest, cardOf(lobby), 'Kilépek');
    await settle(out);
    check('a kilépő visszajelzést kap, a kártya 1/10', /Kiléptél/.test(lastText(out)) && /1\/10/.test(cardOf(lobby).title()), cardOf(lobby).title());
    const notIn = world.pugClick(manager, guest, cardOf(lobby), 'Kilépek');
    await settle(notIn);
    check('aki nincs bent, az nem léphet ki', /Nem vagy bent/.test(lastText(notIn)), lastText(notIn));
    const ownerOut = world.pugClick(manager, owner, cardOf(lobby), 'Kilépek');
    await settle(ownerOut);
    const closed = await manager.getLobby(lobby.id);
    check('az utolsó kilépővel a lobby lezárul', closed.status === 'cancelled' && cardOf(closed).buttons().length === 0, closed.status);
  });

  await section('PG6 a meg nem telt lobby 60 perc után lejár, a beállás frissíti', async () => {
    const [owner, guest, late] = players(3, 'Lejaro');
    await create(owner);
    const lobby = await lobbyOf(owner);
    await env.advance(40 * 60 * 1000);
    await join(guest, lobby);
    await env.advance(40 * 60 * 1000);
    check('a beállás után még nyitva (40 + 40 perc)', (await manager.getLobby(lobby.id)).status === 'open');
    await env.advance(21 * 60 * 1000);
    const expired = await manager.getLobby(lobby.id);
    check('az utolsó beállás után 60 perccel lejárt', expired.status === 'expired' && /lejárt/.test(cardOf(expired).title()), expired.status);
    const tooLate = world.pugPress(manager, late, cardOf(expired), `pug:join:${lobby.id}`);
    await settle(tooLate);
    check('lejárt lobbyba nem lehet beállni', /lezárult/.test(lastText(tooLate)), lastText(tooLate));
    check('a játékosok újra szabadok', !(await lobbyOf(owner)) && !(await lobbyOf(guest)));
  });

  await section('PG7 ha a kapitány nem tilt, a bot tilt helyette', async () => {
    const users = players(10, 'Lassu');
    const lobby = await fullLobby(users);
    await banNext(lobby, 'Nuke');
    await env.advance(41 * 1000);
    let current = await manager.getLobby(lobby.id);
    check('40 másodperc után automatikus tiltás', current.state.bans.length === 2 && current.state.bans[1].auto === true, JSON.stringify(current.state.bans));
    check('a kártyán látszik, hogy a bot tiltott', /a bot tiltott/.test(cardOf(current).text()));
    await env.advance(5 * 41 * 1000);
    current = await manager.getLobby(lobby.id);
    check('teljesen automatikus tiltással is pálya lesz', current.status === 'live' && current.state.bans.length === 6 && current.state.mapPool.includes(current.state.map), `${current.status} ${current.state.map}`);
    await confirm(users[0], cardOf(current), 'Meccs vége', 'Igen, vége');
  });

  await section('PG8 újraindítás tiltás közben: a lobby és a gombok tovább működnek', async () => {
    const users = players(10, 'Ujrainditas');
    const lobby = await fullLobby(users);
    await banNext(lobby, 'Nuke');
    manager.stop();
    // Újraindítás: új példány ugyanazzal az adatbázissal, a régi kártyán lévő gombokkal.
    manager = new PugManager(world.client, managerOptions());
    world.client.pugManager = manager;
    await manager.init();
    const { interaction } = await banNext(lobby, 'Ancient');
    let current = await manager.getLobby(lobby.id);
    check('az új példány elfogadja a régi kártya tiltógombját', current.state.bans.length === 2 && !interaction.privateTexts().length, interaction.privateTexts().join(' | '));
    manager.stop();
    await env.advance(60 * 1000); // a leállás alatt lejár a tiltási idő
    manager = new PugManager(world.client, managerOptions());
    world.client.pugManager = manager;
    await manager.init();
    await env.advance(1000);
    current = await manager.getLobby(lobby.id);
    check('a leállás alatt lejárt tiltási időt induláskor pótolja', current.state.bans.length === 3 && current.state.bans[2].auto, JSON.stringify(current.state.bans.map((b) => b.map)));
    await env.advance(4 * 41 * 1000);
    current = await manager.getLobby(lobby.id);
    check('a tiltás az újraindítás után is végigmegy', current.status === 'live', current.status);
    await confirm(users[0], cardOf(current), 'Meccs vége', 'Igen, vége');
  });

  await section('PG9 egyszerre kattintók: pontosan 10 fő, egyetlen csapatbeosztás', async () => {
    const [owner, ...rest] = players(13, 'Tolongo');
    await create(owner);
    const lobby = await lobbyOf(owner);
    env.db.latencyMs = 15;
    world.api.latencyMs = 30;
    const roomsBefore = world.createdRooms.length;
    const clicks = rest.map((user) => world.pugClick(manager, user, cardOf(lobby), 'Csatlakozom'));
    const double = world.pugClick(manager, rest[0], cardOf(lobby), 'Csatlakozom');
    await settle(...clicks, double);
    // A késleltetés visszaállítása az ellenőrzés előtt (a késleltetett lekérdezés a virtuális óra tekerésére várna).
    env.db.latencyMs = 0;
    world.api.latencyMs = 0;
    const current = await manager.getLobby(lobby.id);
    const rows = await raw().all('SELECT user_id FROM pug_players WHERE lobby_id = ?', lobby.id);
    check('pontosan 10 játékos', current.players.length === 10 && rows.length === 10, `${rows.length}`);
    check('a 12 kattintóból 9 állt be, a többiek „megtelt” választ kaptak', clicks.filter((c) => /Beálltál|Megvan a 10 fő/.test(lastText(c))).length === 9
      && clicks.filter((c) => /megtelt/.test(lastText(c))).length === 3, clicks.map((c) => lastText(c).slice(0, 20)).join(' | '));
    check('a dupla kattintás nem állított be kétszer', /Már bent vagy/.test(lastText(double)), lastText(double));
    check('egyetlen csapatbeosztás, két hangszoba', current.status === 'veto' && world.createdRooms.length - roomsBefore === 2);
    check('minden kattintás 3 másodpercen belül választ kapott', world.unanswered.length === 0 && world.late.length === 0);
    await confirm(owner, cardOf(current), 'Lezárás', 'Igen, lezárom');
    const closed = await manager.getLobby(lobby.id);
    check('tiltás közben a szervező lezárhatja, a hangszobák törlődnek', closed.status === 'cancelled' && !world.guild.channels.cache.has(current.state.rooms.A) && !world.guild.channels.cache.has(current.state.rooms.B));
  });

  await section('PG10 lezárás: csak a szervező vagy adminisztrátor', async () => {
    const [owner, guest] = players(2, 'Zaro');
    const admin = world.addPugMember('Admin', { staff: true });
    await create(owner);
    const lobby = await lobbyOf(owner);
    await join(guest, lobby);
    const refused = await confirm(guest, cardOf(lobby), 'Lezárás', 'Igen, lezárom');
    check('a beálló nem zárhatja le', /szervező vagy egy adminisztrátor/.test(refused.prompt?.text() ?? '') && !refused.done, refused.prompt?.text());
    const keep = world.pugClick(manager, owner, cardOf(lobby), 'Lezárás');
    await settle(keep);
    const cancelled = world.pugClick(manager, owner, keep.replyMessage, 'Mégse');
    await settle(cancelled);
    check('a Mégse nem zár le semmit', (await manager.getLobby(lobby.id)).status === 'open' && /nem változott/.test(keep.replyMessage.text()));
    const byAdmin = await confirm(admin, cardOf(lobby), 'Lezárás', 'Igen, lezárom');
    const closed = await manager.getLobby(lobby.id);
    check('az adminisztrátor lezárhatja', closed.status === 'cancelled' && closed.state.endedBy === admin.id && /Lezártad/.test(byAdmin.prompt.text()), closed.status);
    const stale = world.pugPress(manager, owner, byAdmin.prompt, `pug:closeok:${lobby.id}`);
    await settle(stale);
    check('egy régi megerősítés a lezárt lobbyn érthető választ ad', /már lezárult/.test(byAdmin.prompt.text()), byAdmin.prompt.text());
  });

  await section('PG11 ha a hangszoba nem jön létre: a meccs megy tovább, az adminok értesülnek', async () => {
    expectConsole(/PUG: a hangszobák nem jöttek létre/);
    const users = players(10, 'Szobatlan');
    world.failApi('createChannel', { times: 1, status: 403, code: 50013, message: 'Missing Permissions' });
    const lobby = await fullLobby(users);
    check('a tiltás elindult hangszoba nélkül', lobby.status === 'veto' && !lobby.state.rooms.A && lobby.state.roomError, JSON.stringify(lobby.state.rooms));
    check('a kártyán látszik a hiba', /nem sikerült létrehozni/.test(cardOf(lobby).text()));
    check('riasztás az adminisztrátori csatornában', alertChannel.messages.cache.some((m) => /PUG: nem nyíltak meg/.test(m.content)));
    const before = world.createdRooms.length;
    world.ignoreOverwrites = true;
    const users2 = players(10, 'Nyilvanos');
    const lobby2 = await fullLobby(users2);
    world.ignoreOverwrites = false;
    const leftovers = world.createdRooms.slice(before).filter((room) => !room.deleted);
    check('nem privát szobát a bot nem hagy meg (a másik csapat hallgatózhatna)', leftovers.length === 0 && lobby2.state.roomError, leftovers.map((r) => r.name).join(', '));
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await banNext(lobby);
    }
    check('a tiltás hangszoba nélkül is végigmegy', (await manager.getLobby(lobby.id)).status === 'live');
    await confirm(users[0], cardOf(lobby), 'Meccs vége', 'Igen, vége');
    await confirm(users2[0], cardOf(lobby2), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG12 üres hangszobák: 15 perc után a meccs véget ér', async () => {
    const users = players(10, 'Urest');
    const lobby = await fullLobby(users);
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await banNext(lobby);
    }
    const roomA = world.guild.channels.cache.get(lobby.state.rooms.A);
    const someone = world.client.users.cache.get(lobby.players.find((p) => p.team === 'A').userId);
    world.setVoice(someone, roomA);
    await env.advance(30 * 60 * 1000);
    check('amíg ül valaki a szobában, a meccs tart', (await manager.getLobby(lobby.id)).status === 'live');
    world.setVoice(someone, null);
    await env.advance(14 * 60 * 1000);
    check('14 perc ürességnél még tart', (await manager.getLobby(lobby.id)).status === 'live');
    await env.advance(3 * 60 * 1000);
    const done = await manager.getLobby(lobby.id);
    check('15 perc ürességnél lezárul, a szobák törlődnek', done.status === 'finished' && done.state.endReason === 'empty' && roomA.deleted, `${done.status} ${done.state.endReason}`);
  });

  await section('PG13 leghosszabb meccsidő: 4 óra után magától lezárul', async () => {
    expectConsole(/PUG: a hangszobák nem jöttek létre/);
    const users = players(10, 'Hosszu');
    world.failApi('createChannel', { times: 1, status: 403, code: 50013, message: 'Missing Permissions' });
    const lobby = await fullLobby(users);
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await banNext(lobby);
    }
    await env.advance(3 * 60 * 60 * 1000);
    check('3 óra után még tart (hangszoba nélkül nincs üresség-figyelés)', (await manager.getLobby(lobby.id)).status === 'live');
    await env.advance(62 * 60 * 1000);
    const done = await manager.getLobby(lobby.id);
    check('4 óra után lezárul', done.status === 'finished' && done.state.endReason === 'timeout', `${done.status} ${done.state.endReason}`);
  });

  await section('PG14 törölt kártya: gyűjtés közben lezárul, tiltás közben újra kikerül', async () => {
    const [owner] = players(1, 'Torolt');
    await create(owner);
    const open = await lobbyOf(owner);
    cardOf(open).markDeleted();
    world.client.emit('messageDelete', { id: open.messageId });
    await env.advance(1000);
    check('a gyűjtő lobby lezárul', (await manager.getLobby(open.id)).status === 'cancelled');

    const users = players(10, 'Ujrakartya');
    const lobby = await fullLobby(users);
    const oldId = lobby.messageId;
    cardOf(lobby).markDeleted();
    world.client.emit('messageDelete', { id: oldId });
    await env.advance(1000);
    const current = await manager.getLobby(lobby.id);
    check('tiltás közben új kártya kerül ki', current.status === 'veto' && current.messageId && current.messageId !== oldId && cardOf(current), current.messageId);
    await banNext(current);
    check('az új kártyán tovább lehet tiltani', (await manager.getLobby(lobby.id)).state.bans.length === 1);
    await confirm(users[0], cardOf(current), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG15 a szervert elhagyó tag lekerül a gyűjtő lobbyról', async () => {
    const [owner, guest] = players(2, 'Tavozo');
    await create(owner);
    const lobby = await lobbyOf(owner);
    await join(guest, lobby);
    world.client.emit('guildMemberRemove', { id: guest.id, guild: world.guild, user: guest });
    await env.advance(1000);
    const current = await manager.getLobby(lobby.id);
    check('lekerült, a kártya frissült', current.players.length === 1 && /1\/10/.test(cardOf(current).title()));
    await confirm(owner, cardOf(current), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG16 korlátok: legfeljebb 3 nyitott lobby, 2 perc várakozás', async () => {
    const owners = players(4, 'Korlat');
    for (const owner of owners.slice(0, 3)) {
      // eslint-disable-next-line no-await-in-loop
      await create(owner);
    }
    const fourth = await create(owners[3]);
    check('a 4. nyitott lobby nem indul', /3 nyitott PUG/.test(lastText(fourth)), lastText(fourth));
    const first = await lobbyOf(owners[0]);
    await confirm(owners[0], cardOf(first), 'Lezárás', 'Igen, lezárom');
    const quick = await create(owners[0]);
    check('lezárás után 2 percig nem indíthat újat', /múlva indíthatsz/.test(lastText(quick)), lastText(quick));
    await env.advance(2 * 60 * 1000);
    const later = await create(owners[0]);
    check('2 perc után igen', /Kész a lobby/.test(lastText(later)), lastText(later));
    for (const owner of owners.slice(0, 3)) {
      // eslint-disable-next-line no-await-in-loop
      const lobby = await lobbyOf(owner);
      // eslint-disable-next-line no-await-in-loop
      if (lobby) await confirm(owner, cardOf(lobby), 'Lezárás', 'Igen, lezárom');
    }
  });

  await section('PG17 adatbázis-hiba és lassú Faceit: érthető válasz, nincs félkész állapot', async () => {
    expectConsole(/PUG: „pug:join:\d+” sikertelen/, /PUG: a lobby kiírása sikertelen/);
    const [owner, guest, slow] = players(3, 'Hibas');
    await create(owner);
    const lobby = await lobbyOf(owner);
    env.db.fail({ match: /INSERT INTO pug_players/ });
    const failed = await join(guest, lobby);
    check('a tag érthető hibaüzenetet kap', /Az adatbázis most nem érhető el/.test(lastText(failed)), lastText(failed));
    check('nem állt be félig', (await manager.getLobby(lobby.id)).players.length === 1 && !(await lobbyOf(guest)));
    const retry = await join(guest, lobby);
    check('újra próbálva beáll', /Beálltál/.test(lastText(retry)), lastText(retry));

    faceitDelayMs = 30_000;
    faceit.set(slow.id, { elo: 3000 });
    const slowJoin = await join(slow, lobby);
    faceitDelayMs = 0;
    check('lassú Faceit mellett is beáll (becsült értékkel)', /Beálltál/.test(lastText(slowJoin)) && !/3\s?000/.test(lastText(slowJoin)), lastText(slowJoin));
    check('a gombnyomás 3 másodpercen belül választ kapott', world.unanswered.length === 0 && world.late.length === 0);

    const [creator] = players(1, 'Kiirashiba');
    world.failApi('send', { times: 1, status: 403, code: 50013, message: 'Missing Permissions' });
    const noCard = await create(creator);
    check('ha a kártya nem kerül ki, nem marad lobby', /nem sikerült kiírni/.test(lastText(noCard)) && !(await lobbyOf(creator)), lastText(noCard));
    await confirm(owner, cardOf(lobby), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG18 félbemaradt csapatbeosztás: a takarítás pótolja', async () => {
    expectConsole(/PUG: „pug:join:\d+” sikertelen/);
    const users = players(10, 'Felbe');
    await create(users[0]);
    const lobby = await lobbyOf(users[0]);
    for (const user of users.slice(1, 9)) {
      // eslint-disable-next-line no-await-in-loop
      await join(user, lobby);
    }
    // A csapatbeosztás tranzakciójának utolsó lépése (a lobby mentése) hibázik: a már beírt csapatoknak is vissza kell vonódniuk.
    env.db.fail({ match: /UPDATE pug_lobbies/, times: 1 });
    const last = await join(users[9], lobby);
    check('a 10. beálló hibaüzenetet kap', /Valami félresikerült|nem érhető el/.test(lastText(last)), lastText(last));
    let current = await manager.getLobby(lobby.id);
    check('a csapatbeosztás nem maradt félkészen (minden játékos csapat nélkül)', current.status === 'open' && current.players.every((p) => !p.team), current.status);
    await env.advance(61 * 1000);
    current = await manager.getLobby(lobby.id);
    check('a takarítás összerakja a csapatokat', current.status === 'veto' && current.players.every((p) => p.team), current.status);
    await confirm(users[0], cardOf(current), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG19 csoportos törlés (adminisztrátori takarítás) is lezárja a gyűjtő lobbyt', async () => {
    const [owner] = players(1, 'Csoportos');
    await create(owner);
    const lobby = await lobbyOf(owner);
    cardOf(lobby).markDeleted();
    const { Collection } = require('discord.js');
    world.client.emit('messageDeleteBulk', new Collection([[lobby.messageId, { id: lobby.messageId }], ['123', { id: '123' }]]));
    await env.advance(1000);
    check('a lobby lezárult, a szervező újra szabad', (await manager.getLobby(lobby.id)).status === 'cancelled' && !(await lobbyOf(owner)));
  });

  await section('PG20 a leállás alatt törölt kártya induláskor kiderül', async () => {
    const users = players(10, 'Offline');
    const lobby = await fullLobby(users);
    const [lonely] = players(1, 'OfflineGyujto');
    await create(lonely);
    const open = await lobbyOf(lonely);
    manager.stop();
    // A bot nem fut: a törlésről nem jön esemény.
    cardOf(lobby).markDeleted();
    cardOf(open).markDeleted();
    manager = new PugManager(world.client, managerOptions());
    world.client.pugManager = manager;
    await manager.init();
    await env.advance(2000);
    const current = await manager.getLobby(lobby.id);
    check('a tiltás alatti lobby kártyája újra kikerült', current.status === 'veto' && current.messageId !== lobby.messageId && cardOf(current), current.messageId);
    check('a gyűjtő lobby lezárult (nem marad gomb nélkül)', (await manager.getLobby(open.id)).status === 'cancelled' && !(await lobbyOf(lonely)));
    await confirm(users[0], cardOf(current), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG21 sikertelen szobatörlés: a takarítás újra megpróbálja', async () => {
    expectConsole(/PUG: a hangszoba törlése sikertelen/);
    const users = players(10, 'Torlo');
    const lobby = await fullLobby(users);
    const roomA = world.guild.channels.cache.get(lobby.state.rooms.A);
    const roomB = world.guild.channels.cache.get(lobby.state.rooms.B);
    world.failApi('deleteChannel', { times: 1, match: ({ channel }) => channel.id === roomA.id });
    await confirm(users[0], cardOf(lobby), 'Lezárás', 'Igen, lezárom');
    let closed = await manager.getLobby(lobby.id);
    check('a lobby lezárult, az egyik szoba törlése elakadt', closed.status === 'cancelled' && !roomA.deleted && roomB.deleted && closed.state.roomsPending?.length === 1, JSON.stringify(closed.state.roomsPending));
    await env.advance(61 * 1000);
    closed = await manager.getLobby(lobby.id);
    check('a takarítás törölte a maradék szobát', roomA.deleted && !closed.state.roomsPending && closed.state.roomsDeletedAt);
  });

  await section('PG22 ha a szobák mentése nem sikerül: nem marad árva szoba, és a játékosok értesülnek', async () => {
    expectConsole(/PUG: a hangszobák mentése sikertelen/);
    const users = players(10, 'Arva');
    await create(users[0]);
    const lobby = await lobbyOf(users[0]);
    for (const user of users.slice(1, 9)) {
      // eslint-disable-next-line no-await-in-loop
      await join(user, lobby);
    }
    const before = world.createdRooms.length;
    const original = manager.saveLobby.bind(manager);
    let failed = false;
    manager.saveLobby = async (item) => {
      if (!failed && item.status === 'veto' && item.state.roomsCreatedAt) {
        failed = true;
        throw Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' });
      }
      return original(item);
    };
    const last = await join(users[9], lobby);
    manager.saveLobby = original;
    const rooms = world.createdRooms.slice(before);
    check('a létrehozott szobák törlődtek (nincs árva szoba)', failed && rooms.length === 2 && rooms.every((room) => room.deleted));
    check('a 10. beálló sikeres választ kap', /Megvan a 10 fő/.test(lastText(last)), lastText(last));
    check('a csatornában szól a 10 játékosnak', world.channel.messages.cache.some((m) => m.content.includes(`Megvan a 10 fő a PUG #${lobby.id}`)));
    const current = await manager.getLobby(lobby.id);
    check('a tiltás megy tovább hangszoba nélkül', current.status === 'veto' && !current.state.rooms?.A);
    await confirm(users[0], cardOf(current), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG23 szálban indított PUG: a szobák a csatorna kategóriájába kerülnek', async () => {
    const text = world.addPugChannel('pug-chat');
    const thread = world.addPugThread('esti meccs', text);
    const users = players(10, 'Szal');
    await create(users[0], thread);
    const lobby = await lobbyOf(users[0]);
    check('a kártya a szálban van', Boolean(cardOf(lobby, thread)));
    for (const user of users.slice(1)) {
      // eslint-disable-next-line no-await-in-loop
      await join(user, lobby, thread);
    }
    const current = await manager.getLobby(lobby.id);
    const rooms = [current.state.rooms.A, current.state.rooms.B].map((id) => world.guild.channels.cache.get(id));
    check('a szobák a szöveges csatorna kategóriájában (nem a szál alatt)', rooms.every((room) => room && room.parentId === text.parentId), rooms.map((r) => r?.parentId).join(', '));
    await confirm(users[0], cardOf(current, thread), 'Lezárás', 'Igen, lezárom');
  });

  await section('PG24 páros számú pálya: a döntő tiltás akkor is a gyengébb csapaté', async () => {
    const savedPool = manager.mapPool;
    manager.mapPool = ['Mirage', 'Inferno', 'Nuke', 'Ancient'];
    // Páratlan összeg (2001 ELO): a két csapat ereje nem lehet egyenlő, így a sorrend nem véletlen.
    const users = players(10, 'Paros', { ranks: ['p7', 'p6', 'p5', 'p4', 'p3', 'p3', 'p2', 'p2', 'p1', 'p1'], faceitElos: [2001] });
    const lobby = await fullLobby(users);
    manager.mapPool = savedPool;
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await banNext(lobby);
    }
    const current = await manager.getLobby(lobby.id);
    const sum = (team) => current.players.filter((p) => p.team === team).reduce((a, p) => a + p.rating, 0);
    const weaker = sum('A') < sum('B') ? 'A' : 'B';
    check('3 tiltás után meccs', current.status === 'live' && current.state.bans.length === 3);
    check('az utolsó tiltás a gyengébb csapaté', sum('A') !== sum('B') && current.state.bans[2].team === weaker, `${sum('A')} / ${sum('B')}: ${current.state.bans.map((b) => b.team).join('')}`);
    await confirm(users[0], cardOf(current), 'Meccs vége', 'Igen, vége');
  });

  await section('PG25 a kilépő szervező átadja a szervezést', async () => {
    const [owner, second, third] = players(3, 'Atado');
    await create(owner);
    const lobby = await lobbyOf(owner);
    await join(second, lobby);
    await join(third, lobby);
    const out = world.pugClick(manager, owner, cardOf(lobby), 'Kilépek');
    await settle(out);
    const current = await manager.getLobby(lobby.id);
    check('a legrégebben bent lévő lett a szervező', current.creatorId === second.id && cardOf(current).text().includes(`<@${second.id}> 10 fős meccset szervez`));
    const former = await confirm(owner, cardOf(current), 'Lezárás', 'Igen, lezárom');
    check('a kilépett szervező már nem zárhatja le', /szervező vagy egy adminisztrátor/.test(former.prompt?.text() ?? '') && (await manager.getLobby(lobby.id)).status === 'open');
    await confirm(second, cardOf(current), 'Lezárás', 'Igen, lezárom');
    check('az új szervező lezárhatja', (await manager.getLobby(lobby.id)).status === 'cancelled');
  });

  await section('PG26 leállítás után nem indul új időzítő', async () => {
    const users = players(10, 'Leallitott');
    const lobby = await fullLobby(users);
    manager.stop();
    const { interaction } = await banNext(lobby);
    check('a leállított példány nem indít tiltási időzítőt', manager.vetoTimers.size === 0 && !interaction.privateTexts().length);
    manager = new PugManager(world.client, managerOptions());
    world.client.pugManager = manager;
    await manager.init();
    check('az új példány átveszi a tiltást', manager.vetoTimers.size === 1);
    await confirm(users[0], cardOf(await manager.getLobby(lobby.id)), 'Lezárás', 'Igen, lezárom');
  });

  manager.stop();
  finish();
})();
