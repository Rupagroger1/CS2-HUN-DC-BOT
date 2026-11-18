// /rulett: közös asztal, tétek gombbal és számmenüvel, pörgetés (időre és a nyitó gombjára), kifizetés minden tétfajtára
// (a nulla is), tagonkénti 8 tétes korlát, fedezethiány, a lezárás után teljesülő (késve érkező) tét visszajár, csak a nyitó
// pörgethet korán, régi kör gombja nem számít, Új kör, egy asztal csatornánként, üres asztal, törölt üzenet (visszatérítés),
// jóváírási hiba, a nyerő szám eloszlása, a valódi rajzoló minden állapotban.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 71 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realGame = require(src('services/rouletteGame.js'));
  const realCard = require(src('services/rouletteCard.js'));

  // A nyerő számot a próba adja meg (sorban); ha nincs megadva, a valódi sorsolás.
  const forced = [];
  env.stubModule('services/rouletteGame.js', {
    ...realGame,
    rollPocket(...args) {
      return forced.length ? forced.shift() : realGame.rollPocket(...args);
    },
  });
  env.stubModule('services/rouletteCard.js', { ...realCard, async renderRouletteCard() { return Buffer.from('kamu-png'); } });
  const game = env.load('rulett');

  // A szabályok a próbában külön felírva (nem a játék kódjából): a kifizetés a tét ennyiszerese, ha nyer.
  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const expected = (key, n) => {
    if (key.startsWith('n:')) return Number(key.slice(2)) === n ? 36 : 0;
    const rules = {
      red: RED.has(n), black: n > 0 && !RED.has(n), even: n > 0 && n % 2 === 0, odd: n % 2 === 1,
      low: n >= 1 && n <= 18, high: n >= 19, d1: n >= 1 && n <= 12, d2: n >= 13 && n <= 24, d3: n >= 25,
    };
    return rules[key] ? (key.startsWith('d') ? 3 : 2) : 0;
  };

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const phaseOf = (message) => altOf(message).split(' | ')[1] ?? null;
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };
  const channels = [];
  const freshChannel = () => {
    const channel = world.addChannel(`rulett-${channels.length + 1}`);
    channels.push(channel);
    return channel;
  };

  async function open(user, stake, channel) {
    const command = world.command(game, user, { tet: stake }, channel ? { channel } : undefined);
    await env.advance(300);
    return command;
  }
  const betButton = (message, key) => message.buttons().find((b) => b.customId.includes(':b:') && b.customId.endsWith(`:${key}`));
  const numberMenu = (message, n) => message.selects().find((s) => s.customId.endsWith(n <= 18 ? ':low' : ':high'));
  async function bet(user, message, key) {
    let press;
    if (key.startsWith('n:')) {
      const menu = numberMenu(message, Number(key.slice(2)));
      press = world.select(user, message, menu.customId, [key]);
    } else {
      press = world.press(user, message, betButton(message, key).customId);
    }
    await env.advance(100);
    return press;
  }
  async function waitResult(message) {
    await env.until(() => ['Eredmény', 'Lezárva'].includes(phaseOf(message)), { maxMs: 60_000 });
  }

  await section('RL1 sok kör, sok tag: minden kifizetés a szabály szerint, a pénz pontosan stimmel', async () => {
    const keys = ['red', 'black', 'even', 'odd', 'low', 'high', 'd1', 'd2', 'd3', 'n:0', 'n:17', 'n:32', 'n:36'];
    let wrong = 0;
    let wins = 0;
    for (let round = 0; round < 12; round += 1) {
      const channel = freshChannel();
      // eslint-disable-next-line no-await-in-loop
      const players = [await env.user('Asztal', 50_000), await env.user('Asztal', 50_000), await env.user('Asztal', 50_000)];
      const stake = 100 + round * 37;
      // eslint-disable-next-line no-await-in-loop
      const { replyMessage: message } = await open(players[0], stake, channel);
      const placed = [];
      for (let i = 0; i < 9; i += 1) {
        const player = players[i % 3];
        const key = keys[(round * 5 + i) % keys.length];
        // eslint-disable-next-line no-await-in-loop
        await bet(player, message, key);
        placed.push({ player, key });
      }
      const pocket = [0, 17, 32, 36, 1, 2, 13, 24, 25, 18, 19, 12][round];
      forced.push(pocket);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(31_000);
      // eslint-disable-next-line no-await-in-loop
      await waitResult(message);
      if (fieldOf(message, 'Eredmény')?.split(' ')[0] !== String(pocket)) wrong += 1;
      for (const player of players) {
        const mine = placed.filter((p) => p.player === player);
        const gain = mine.reduce((sum, p) => sum + stake * expected(p.key, pocket), 0) - mine.length * stake;
        wins += mine.filter((p) => expected(p.key, pocket) > 0).length;
        // eslint-disable-next-line no-await-in-loop
        if ((await env.balance(player)) !== 50_000 + gain) wrong += 1;
      }
    }
    check('12 kör × 9 tét: minden egyenleg és a nyerő szám pontos', wrong === 0, `${wrong} hiba`);
    check('volt nyertes és vesztes tét is (a nulla is szerepelt)', wins > 10 && wins < 100, `${wins} nyertes tét`);
  });

  await section('RL2 a 8 tétes korlát és a fedezethiány: nem von le, privát üzenetet ad', async () => {
    const channel = freshChannel();
    const rich = await env.user('Gazdag', 100_000);
    const poor = await env.user('Szegeny', 150);
    const { replyMessage: message } = await open(rich, 100, channel);
    const firstBet = await bet(rich, message, 'red');
    check('az elfogadott tétről privát visszaigazolás (a lehetséges nyereménnyel)', firstBet.replyMessage?.ephemeral
      && /✅ Tét: \*\*Piros\*\* – 100 kredit \(nyerés esetén 200\)/.test(firstBet.replyMessage?.text() ?? ''), firstBet.replyMessage?.text());
    for (let i = 1; i < 8; i += 1) await bet(rich, message, 'red'); // eslint-disable-line no-await-in-loop
    const ninth = await bet(rich, message, 'black');
    check('a 9. tét elutasítva', /legfeljebb 8 tétet/.test(ninth.replyMessage?.text() ?? '') && (await env.balance(rich)) === 100_000 - 800);
    await bet(poor, message, 'red');
    const broke = await bet(poor, message, 'red');
    check('fedezet nélkül elutasítva, egyenleg kiírva', /Nincs elég egyenleged/.test(broke.replyMessage?.text() ?? '') && (await env.balance(poor)) === 50);
    forced.push(5);
    await env.advance(31_000);
    await waitResult(message);
    check('a kör lezárult, 9 tét szerepelt', fieldOf(message, 'Tétek') === '9', altOf(message));
  });

  await section('RL3 a lezárás után teljesülő levonás tétje visszajár, és nem vesz részt', async () => {
    const channel = freshChannel();
    const opener = await env.user('Nyito', 10_000);
    const late = await env.user('Keso', 10_000);
    const { replyMessage: message } = await open(opener, 1000, channel);
    await bet(opener, message, 'red');
    env.db.latencyMs = 1500;
    const slow = world.press(late, message, betButton(message, 'black').customId);
    await env.advance(50);
    forced.push(2); // fekete: a késő tét nyert volna
    world.press(opener, message, message.buttons().find((b) => /Pörgetés most/.test(b.label)).customId);
    await env.until(() => slow.replyMessage, { maxMs: 30_000 });
    env.db.latencyMs = 0;
    await waitResult(message);
    check('a késő tét visszajárt, nem nyert', (await env.balance(late)) === 10_000 && /lezárult, a téted visszajárt/.test(slow.replyMessage?.text() ?? ''),
      `egyenleg ${await env.balance(late)}, válasz: ${slow.replyMessage?.text()}, ${altOf(message)}`);
    check('a körben csak a nyitó tétje szerepelt', fieldOf(message, 'Tétek') === '1' && (await env.balance(opener)) === 9000);
  });

  await section('RL4 csak a nyitó pörgethet korán; régi kör gombja nem számít; Új kör ugyanazon az üzeneten', async () => {
    const channel = freshChannel();
    const opener = await env.user('Nyito', 10_000);
    const other = await env.user('Masik', 10_000);
    const { replyMessage: message } = await open(opener, 500, channel);
    await bet(other, message, 'red');
    const early = world.click(other, message, (b) => /Pörgetés most/.test(b.label));
    await env.advance(300);
    check('más nem pörgethet korán', /csak az indíthatja/.test(early.replyMessage?.text() ?? '') && phaseOf(message) === 'Fogadás');
    const oldRed = betButton(message, 'red').customId;
    forced.push(1);
    world.click(opener, message, (b) => /Pörgetés most/.test(b.label));
    await waitResult(message);
    check('a nyitó korán pörgethet', phaseOf(message) === 'Eredmény' && (await env.balance(other)) === 10_500);
    world.click(other, message, 'Új kör');
    await env.advance(500);
    check('Új kör: ugyanazon az üzeneten új fogadás', phaseOf(message) === 'Fogadás' && fieldOf(message, 'Kör') === '2', altOf(message));
    const stale = world.press(other, message, oldRed);
    await env.advance(300);
    check('az előző kör gombja nem tesz tétet', /lezárult/.test(stale.replyMessage?.text() ?? '') && (await env.balance(other)) === 10_500);
    forced.push(0);
    await bet(other, message, 'red');
    world.click(other, message, (b) => /Pörgetés most/.test(b.label));
    await env.advance(300);
    check('az új kört az indíthatja korán, aki az Új kört nyomta', phaseOf(message) !== 'Fogadás');
    await waitResult(message);
    check('a nulla a pirosat is viszi', (await env.balance(other)) === 10_000);
  });

  await section('RL5 egy asztal csatornánként; üres asztal bezárul', async () => {
    const channel = freshChannel();
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const first = await open(a, 100, channel);
    const second = await open(b, 200, channel);
    check('ugyanott a második asztal elutasítva', /már fut egy rulettasztal/.test(second.replyMessage?.text() ?? ''));
    await env.advance(31_000);
    await waitResult(first.replyMessage);
    check('tét nélkül az asztal bezárul, gomb nélkül', phaseOf(first.replyMessage) === 'Lezárva' && first.replyMessage.activeButtons().length === 0);
    const third = await open(b, 200, channel);
    check('bezárás után ugyanott újra nyitható', phaseOf(third.replyMessage) === 'Fogadás');
    await env.advance(31_000);
  });

  await section('RL6 törölt üzenet a fogadás alatt: minden tét visszajár', async () => {
    expectConsole(/Rulett:/);
    const channel = freshChannel();
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const { replyMessage: message } = await open(a, 300, channel);
    await bet(a, message, 'red');
    await bet(b, message, 'n:7');
    await bet(b, message, 'd1');
    message.markDeleted();
    await env.advance(2000);
    check('mindenki tétje visszajárt', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);
    await env.advance(31_000);
    check('a pörgetés nem futott le (nincs nyeremény)', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);
  });

  await section('RL7 jóváírási hiba: becsületes hibaüzenet és napló', async () => {
    expectConsole(/Rulett: nem sikerült jóváírni/);
    const channel = freshChannel();
    const a = await env.user('A', 5000);
    const { replyMessage: message } = await open(a, 1000, channel);
    await bet(a, message, 'red');
    forced.push(1);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    await env.advance(31_000);
    await waitResult(message);
    env.db.clearFaults();
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(message.text()), message.text());
  });

  await section('RL8 a nyerő szám eloszlása és a valódi rajzoló', async () => {
    const counts = new Array(37).fill(0);
    for (let i = 0; i < 37 * 2000; i += 1) counts[realGame.rollPocket()] += 1;
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    check('mind a 37 szám előfordul, nagyjából egyenletesen (±12%)', min > 2000 * 0.88 && max < 2000 * 1.12, `${min}–${max}`);
    let edgeOk = true;
    for (const key of ['red', 'black', 'even', 'odd', 'low', 'high', 'd1', 'd2', 'd3', 'n:5']) {
      let back = 0;
      for (let n = 0; n < 37; n += 1) back += realGame.payoutFor(key, 1, n);
      if (Math.abs(back / 37 - 36 / 37) > 1e-9) edgeOk = false;
    }
    check('minden tétfajta várható visszatérítése 36/37 (a ház előnye 2,7%)', edgeOk);
    const bets = [
      { name: 'Rupa', label: 'Piros', stake: 500, payout: 1000 },
      { name: 'Dot.X', label: '17 (fekete)', stake: 500, payout: 0 },
    ];
    const views = [
      { phase: 'betting', secondsLeft: 20, bets, totalStake: 1000 },
      { phase: 'betting', secondsLeft: 20, bets: [], totalStake: 0 },
      { phase: 'spinning', bets, totalStake: 1000, rotation: 1, ballAngle: 2 },
      { phase: 'result', bets, totalStake: 1000, pocket: 0, winners: 0, totalPaid: 0 },
      { phase: 'result', bets, totalStake: 1000, pocket: 19, winners: 1, totalPaid: 1000 },
      { phase: 'closed', bets: [], totalStake: 0, note: 'Senki nem tett.' },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderRouletteCard({ stake: 500, ...view });
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind a hat állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
