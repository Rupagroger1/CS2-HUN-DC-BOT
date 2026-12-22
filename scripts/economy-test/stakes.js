// A bent lévő tétek nyilvántartása (src/services/stakeLedger.js) minden tétes játékban: kör közbeni újraindulás után a tét
// visszajár (osztás, duplázás, több rulett-tét, párbaj két tagja is), a már félbeszakadt kör utána nem fizet még egyszer,
// a rendesen lejátszott körök után nem marad nyitott tét, és az elveszett válaszú véglegesítés (a szerver végrehajtotta, de
// a kapcsolat közben megszakadt) sem von le vagy ír jóvá duplán.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 131 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const stubCard = (file, name) => env.stubModule(`services/${file}`, { ...require(src(`services/${file}`)), async [name]() { return Buffer.from('kamu-png'); } });
  env.stubModule('services/leaderboardCard.js', { ...require(src('services/leaderboardCard.js')), async loadAvatarImage() { return null; } });
  stubCard('blackjackCard.js', 'renderBlackjackTable');
  stubCard('crashCard.js', 'renderCrashCard');
  stubCard('minesCard.js', 'renderMinesCard');
  stubCard('rouletteCard.js', 'renderRouletteCard');
  stubCard('reflexCard.js', 'renderReflexCard');
  stubCard('challengeCard.js', 'renderChallengeCard');
  const forcedCrash = [];
  const realCrash = require(src('services/crashGame.js'));
  env.stubModule('services/crashGame.js', { ...realCrash, rollCrashPoint: () => (forcedCrash.length ? forcedCrash.shift() : 1.5) });
  const realMines = require(src('services/minesGame.js'));
  const minesRounds = [];
  env.stubModule('services/minesGame.js', {
    ...realMines,
    createRound(args) {
      const round = realMines.createRound(args);
      minesRounds.push(round);
      return round;
    },
  });

  // A tranzakció lefut, de a válasza elvész (a hívó hibát kap): a következő N, megadott címkéjű tranzakciónál.
  const lost = { label: null, times: 0 };
  const realTransaction = env.database.withTransaction;
  env.database.withTransaction = async (label, callback) => {
    const result = await realTransaction(label, callback);
    if (lost.times > 0 && label === lost.label) {
      lost.times -= 1;
      throw Object.assign(new Error('Connection lost: a válasz elveszett'), { code: 'PROTOCOL_CONNECTION_LOST' });
    }
    return result;
  };

  const { openPot, recoverOpenStakes, STAKE_KEY_PREFIX } = require(src('services/stakeLedger.js'));
  const games = Object.fromEntries(['blackjack', 'crash', 'aknamezo', 'rulett', 'reflex', 'kihivas'].map((name) => [name, env.load(name)]));
  const openStakes = async () => env.db.raw.all('SELECT state_key AS ref, state_json AS json FROM app_state WHERE state_key LIKE ?', `${STAKE_KEY_PREFIX}%`);
  // Újraindulás: az új folyamat minden bent maradt tétet előző futásbelinek lát.
  const restart = () => recoverOpenStakes({ bootId: 'kovetkezo-futas' });
  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const phaseOf = (message) => altOf(message).split(' | ')[1] ?? null;

  async function blackjackUntil(predicate, stake) {
    for (let i = 0; i < 400; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Asztal', 10_000);
      const command = world.command(games.blackjack, user, { ellenfel: world.client.user, kredit: stake });
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (predicate(message)) return { user, message };
      // Nem ilyen lapok: a kör rendes befejezése.
      if (message.activeButtons().some((b) => b.label === 'Megállok')) world.click(user, message, 'Megállok');
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => !message.activeButtons().some((b) => b.label === 'Megállok') && /Kifizetés: [^–]/.test(altOf(message)), { maxMs: 60_000 });
    }
    throw new Error('nem jött ki a keresett leosztás');
  }
  const has = (label) => (message) => message.activeButtons().some((b) => b.label.startsWith(label));

  await section('ST1 blackjack: újraindulás kör közben, osztás után is: a teljes tét visszajár, a régi kör nem fizet újra', async () => {
    const { user, message } = await blackjackUntil(has('Megállok'), 700);
    check('a tét levonva, egy nyitott tétsor van', (await env.balance(user)) === 9300 && (await openStakes()).length === 1);
    const summary = await restart();
    check('újraindulás után a tét visszajárt', (await env.balance(user)) === 10_000 && summary.count === 1 && summary.amount === 700, JSON.stringify(summary));
    check('nincs több nyitott tétsor', (await openStakes()).length === 0);
    check('a második visszatérítés már nem ír jóvá semmit', (await restart()).count === 0 && (await env.balance(user)) === 10_000);
    world.click(user, message, 'Megállok');
    await env.advance(20_000);
    check('a félbeszakadt kör utólagos lezárása nem fizet még egyszer', (await env.balance(user)) === 10_000, `${await env.balance(user)}`);

    const split = await blackjackUntil(has('Osztok'), 600);
    world.click(split.user, split.message, split.message.activeButtons().find((b) => b.label.startsWith('Osztok')).label);
    await env.advance(500);
    check('osztás után két tétsor (1 200 kredit) van bent', (await openStakes()).length === 2 && (await env.balance(split.user)) === 8800);
    await restart();
    check('osztás utáni újraindulásnál mindkét tét visszajár', (await env.balance(split.user)) === 10_000);
    await env.advance(120_000);
    check('a lejárat sem fizet utána', (await env.balance(split.user)) === 10_000);
  });

  await section('ST2 blackjack párbaj: a kihívó tétje a kihívás alatt, mindkettőjüké a játék alatt visszajár', async () => {
    const a = await env.user('Kihivo', 5000);
    const b = await env.user('Ellenfel', 5000);
    world.command(games.blackjack, a, { ellenfel: b, kredit: 800 });
    await env.advance(500);
    await restart();
    check('kihívás alatt: a kihívó tétje visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);
    await env.advance(60_000);
    check('a lejárt kihívás nem térít vissza még egyszer', (await env.balance(a)) === 5000);
    const c = await env.user('Kihivo', 5000);
    const d = await env.user('Ellenfel', 5000);
    // Ha mindkettő azonnal blackjacket kapna, a párbaj rögtön véget érne: a rögzített véletlennel ez nem fordul elő.
    const command = world.command(games.blackjack, c, { ellenfel: d, kredit: 800 });
    await env.advance(500);
    world.click(d, command.replyMessage, 'Elfogadom');
    await env.advance(500);
    const inPlay = (await openStakes()).reduce((sum, row) => sum + JSON.parse(row.json).amount, 0);
    await restart();
    check('játék közben: mindkét tét visszajár', inPlay === 1600 && (await env.balance(c)) === 5000 && (await env.balance(d)) === 5000, `bent volt: ${inPlay}`);
    await env.advance(180_000);
    check('a félbeszakadt párbajok utána nem fizetnek', (await env.balance(c)) === 5000 && (await env.balance(d)) === 5000);
  });

  await section('ST3 crash és aknamező: újraindulás repülés / lépések közben', async () => {
    const pilot = await env.user('Pilota', 5000);
    forcedCrash.push(30);
    const crash = world.command(games.crash, pilot, { kredit: 900 });
    await env.advance(6000);
    check('repülés közben a tét bent van', (await env.balance(pilot)) === 4100 && (await openStakes()).length === 1);
    await restart();
    check('crash: a tét visszajár', (await env.balance(pilot)) === 5000);
    world.click(pilot, crash.replyMessage, 'Kiszállok');
    await env.advance(60_000);
    check('crash: a régi rakéta kiszállása nem fizet', (await env.balance(pilot)) === 5000);

    const digger = await env.user('Aknasz', 5000);
    const mines = world.command(games.aknamezo, digger, { kredit: 400, bombak: 3 });
    await env.advance(500);
    const round = minesRounds.at(-1);
    const safe = [...Array(25).keys()].find((cell) => !round.bombCells.has(cell));
    world.click(digger, mines.replyMessage, (button) => button.customId.endsWith(`:c:${safe}`));
    await env.advance(500);
    await restart();
    check('aknamező: a tét visszajár', (await env.balance(digger)) === 5000);
    await env.advance(5 * 60_000);
    check('aknamező: a lejárat automatikus kiszállása nem fizet utána', (await env.balance(digger)) === 5000);
  });

  await section('ST4 rulett: több tag több tétje egyszerre jár vissza', async () => {
    const users = [await env.user('Rulettes', 5000), await env.user('Rulettes', 5000), await env.user('Rulettes', 5000)];
    const command = world.command(games.rulett, users[0], { tet: 250 });
    await env.advance(500);
    const board = command.replyMessage;
    const press = async (user, key) => {
      world.press(user, board, board.buttons().find((b) => b.customId.includes(':b:') && b.customId.endsWith(`:${key}`)).customId);
      await env.advance(100);
    };
    await press(users[0], 'red');
    await press(users[0], 'red');
    await press(users[1], 'black');
    await press(users[2], 'd1');
    check('négy tétsor van bent', (await openStakes()).length === 4 && (await env.balance(users[0])) === 4500);
    const summary = await restart();
    const balances = await Promise.all(users.map((user) => env.balance(user)));
    check('mindenki visszakapta', summary.count === 4 && summary.users === 3 && balances.every((value) => value === 5000), JSON.stringify({ summary, balances }));
    await env.advance(60_000);
    check('a félbeszakadt pörgetés utána nem fizet', (await Promise.all(users.map((user) => env.balance(user)))).every((value) => value === 5000));
  });

  await section('ST5 reflex és kihívás: a várakozó és az elfogadott párbaj tétje is visszajár', async () => {
    const a = await env.user('Lovo', 5000);
    const b = await env.user('Lovo', 5000);
    const duel = world.command(games.reflex, a, { ellenfel: b, kredit: 500 });
    await env.advance(300);
    world.click(b, duel.replyMessage, 'Elfogadom');
    await env.advance(300);
    check('elfogadás után két tét van bent', (await openStakes()).length === 2);
    await restart();
    check('reflex: mindkét tét visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);
    await env.until(() => phaseOf(duel.replyMessage) === 'Lőj', { maxMs: 10_000 });
    world.click(a, duel.replyMessage, 'LŐJ');
    await env.advance(2000);
    check('reflex: a régi párbaj győztese nem kap kasszát', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);

    const { ArenaChallenges } = require(src('services/arenaChallenges.js'));
    const service = new ArenaChallenges({ guildId: world.guild.id });
    world.client.arenaChallenges = service;
    games.kihivas.attach(world.client, service);
    service.start();
    const players = [];
    for (let i = 0; i < 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Arenas', 5000);
      // eslint-disable-next-line no-await-in-loop
      await env.db.raw.run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, `7656119800009900${i}`, Date.now(), Date.now());
      players.push(user);
    }
    service.pollFromServer([]);
    const pending = world.command(games.kihivas, players[0], { ellenfel: players[1], kredit: 1000 });
    await env.advance(500);
    check('kihívás: a kihívó tétje bent van', (await openStakes()).length === 1 && (await env.balance(players[0])) === 4000);
    await restart();
    check('kihívás: elfogadás előtti újraindulásnál visszajár', (await env.balance(players[0])) === 5000);
    world.click(players[0], pending.replyMessage, 'Visszavonom');
    await env.advance(6 * 60_000);
    check('kihívás: a visszavonás / lejárat nem térít vissza még egyszer', (await env.balance(players[0])) === 5000);

    service.pollFromServer([]);
    const second = world.command(games.kihivas, players[0], { ellenfel: players[1], kredit: 1000 });
    await env.advance(500);
    world.click(players[1], second.replyMessage, 'Elfogadom');
    await env.advance(800);
    check('elfogadás után a sorozat felel a tétekért: nincs nyitott tétsor', (await openStakes()).length === 0 && service.active().length === 1);
    await restart();
    check('az elfogadott sorozat tétje újrainduláskor letétben marad', (await env.balance(players[0])) === 4000 && (await env.balance(players[1])) === 4000);
    service.stop();
  });

  await section('ST6 rendesen lejátszott körök után nem marad nyitott tét', async () => {
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Rendes', 10_000);
      forcedCrash.push(i % 2 ? 1.4 : 9);
      const crash = world.command(games.crash, user, { kredit: 100 });
      // eslint-disable-next-line no-await-in-loop
      await env.advance(4000);
      if (crash.replyMessage.activeButtons().some((b) => /Kiszállok/.test(b.label))) world.click(user, crash.replyMessage, 'Kiszállok');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(40_000);
      const mines = world.command(games.aknamezo, user, { kredit: 100, bombak: 5 });
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const round = minesRounds.at(-1);
      const cell = i % 2 ? [...round.bombCells][0] : [...Array(25).keys()].find((c) => !round.bombCells.has(c));
      world.click(user, mines.replyMessage, (button) => button.customId.endsWith(`:c:${cell}`));
      // eslint-disable-next-line no-await-in-loop
      await env.advance(10 * 60_000);
    }
    await blackjackUntil(has('Osztok'), 100).then(async ({ user, message }) => {
      world.click(user, message, 'Megállok');
      await env.advance(60_000);
    });
    const left = await openStakes();
    check('nincs bent maradt tét', left.length === 0, left.map((row) => row.json).join(' | '));
  });

  await section('ST7 elveszett válaszú véglegesítés: nincs dupla jóváírás és nem ragad bent a tét', async () => {
    const user = await env.user('Halozat', 1000);
    const pot = openPot({ guildId: world.guild.id, game: 'Próba' });
    await pot.stake(user.id, 300);
    Object.assign(lost, { label: 'Tét elszámolása', times: 1 });
    const settling = pot.settle([{ userId: user.id, amount: 750 }], 'próba');
    await env.advance(1000);
    const result = await settling;
    check('a kifizetés egyszer íródott jóvá', result.ok && (await env.balance(user)) === 1450, `${await env.balance(user)}`);

    Object.assign(lost, { label: 'Tét levonása', times: 1 });
    let refused = null;
    await openPot({ guildId: world.guild.id, game: 'Próba' }).stake(user.id, 200).catch((error) => { refused = error; });
    await env.advance(1000);
    check('ha a levonás válasza veszett el, a kör nem indul, és a tét visszajár', Boolean(refused) && (await env.balance(user)) === 1450 && (await openStakes()).length === 0);

    let tooMuch = null;
    await openPot({ guildId: world.guild.id, game: 'Próba' }).stake(user.id, 5000).catch((error) => { tooMuch = error; });
    check('fedezet nélkül nincs levonás és nincs tétsor', Boolean(tooMuch) && (await env.balance(user)) === 1450 && (await openStakes()).length === 0);
  });

  await section('ST8 tartós adatbázishiba az elszámoláskor: a tét újrainduláskor visszajár; a mostani futás tétjeihez nem nyúl', async () => {
    expectConsole(/Próba: nem sikerült jóváírni/);
    const user = await env.user('Hibas', 1000);
    const pot = openPot({ guildId: world.guild.id, game: 'Próba' });
    await pot.stake(user.id, 400);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    const settling = pot.settle([{ userId: user.id, amount: 800 }], 'próba');
    await env.advance(2000);
    check('a hiba kiderül, semmi nem íródott jóvá', !(await settling).ok && (await env.balance(user)) === 600);
    env.db.clearFaults();
    check('a futó folyamat tétjeit az indulási visszatérítés nem bántja', (await recoverOpenStakes()).count === 0 && (await env.balance(user)) === 600);
    await restart();
    check('újraindulás után legalább a tét visszajár', (await env.balance(user)) === 1000 && (await openStakes()).length === 0);
  });

  finish();
})();
