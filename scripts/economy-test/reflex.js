// /reflex: kihívás, elfogadás, korai lövés (a jel után beérkező piros kattintás is), lövés a jelre, egyszerre lövés,
// senki nem lő, elutasítás, visszavonás, lejárat, fedezethiány, idegen kattintás, foglalt tag, törölt üzenet,
// jóváírási hiba, a kassza megmaradása.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 53 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realBoard = require(src('services/leaderboardCard.js'));
  const realCard = require(src('services/reflexCard.js'));
  // Profilkép-letöltés nincs (hálózat nélkül fut), a kártya gyors helyettesítő.
  env.stubModule('services/leaderboardCard.js', { ...realBoard, async loadAvatarImage() { return null; } });
  env.stubModule('services/reflexCard.js', { ...realCard, async renderReflexCard() { return Buffer.from('kamu-png'); } });
  const game = env.load('reflex');

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const phaseOf = (message) => altOf(message).split(' | ')[1] ?? null;
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };

  async function challenge(challenger, opponent, stake) {
    const command = world.command(game, challenger, { ellenfel: opponent, kredit: stake });
    await env.advance(300);
    return command;
  }

  async function acceptAndWaitGo(opponent, message) {
    world.click(opponent, message, 'Elfogadom');
    await env.advance(300);
    await env.until(() => phaseOf(message) === 'Lőj', { maxMs: 10_000 });
  }

  await section('RX1 sok párbaj: a győztes viszi a kasszát, a két tag együttes egyenlege nem változik', async () => {
    let wrong = 0;
    let early = 0;
    let shots = 0;
    for (let i = 0; i < 30; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const a = await env.user('Kihivo', 20_000);
      // eslint-disable-next-line no-await-in-loop
      const b = await env.user('Ellenfel', 20_000);
      const stake = 100 + i * 97;
      // eslint-disable-next-line no-await-in-loop
      const { replyMessage: message } = await challenge(a, b, stake);
      const shooter = i % 2 ? a : b;
      if (i % 5 === 0) {
        world.click(b, message, 'Elfogadom');
        // eslint-disable-next-line no-await-in-loop
        await env.advance(500);
        world.click(shooter, message, 'Várj');
        early += 1;
      } else {
        // eslint-disable-next-line no-await-in-loop
        await acceptAndWaitGo(b, message);
        world.click(shooter, message, 'LŐJ');
        shots += 1;
      }
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => phaseOf(message) === 'Eredmény', { maxMs: 10_000 });
      const winner = fieldOf(message, 'Győztes');
      const expectedWinner = i % 5 === 0 ? (shooter === a ? b : a) : shooter;
      if (winner !== expectedWinner.username) wrong += 1;
      // eslint-disable-next-line no-await-in-loop
      const [balA, balB] = [await env.balance(a), await env.balance(b)];
      if (balA + balB !== 40_000) wrong += 1;
      const winnerBalance = expectedWinner === a ? balA : balB;
      if (winnerBalance !== 20_000 + stake) wrong += 1;
      if (message.activeButtons().length) wrong += 1;
    }
    check('30 párbajból minden győztes és egyenleg pontos, a kassza megmaradt, nem maradt gomb', wrong === 0, `${wrong} hiba`);
    check('volt korai lövés és jelre lövés is', early > 3 && shots > 10, `${early} korai, ${shots} jelre`);
  });

  await section('RX2 elutasítás, visszavonás, lejárat: a kihívó tétje visszajár, az ellenfélé érintetlen', async () => {
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const first = await challenge(a, b, 1000);
    check('a kihívó tétje levonódott', (await env.balance(a)) === 4000);
    world.click(b, first.replyMessage, 'Elutasítom');
    await env.advance(1000);
    check('elutasítás után visszajárt', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000 && /declined/.test(altOf(first.replyMessage)));

    const second = await challenge(a, b, 1000);
    world.click(a, second.replyMessage, 'Visszavonom');
    await env.advance(1000);
    check('visszavonás után visszajárt', (await env.balance(a)) === 5000 && /cancelled/.test(altOf(second.replyMessage)));

    const third = await challenge(a, b, 1000);
    await env.advance(61_000);
    check('lejárat után visszajárt, gomb nélkül', (await env.balance(a)) === 5000 && /expired/.test(altOf(third.replyMessage))
      && third.replyMessage.activeButtons().length === 0);
  });

  await section('RX3 az ellenfélnek nincs fedezete: a párbaj nem indul, a kihívó tétje visszajár', async () => {
    const a = await env.user('Gazdag', 5000);
    const b = await env.user('Szegeny', 100);
    const { replyMessage: message } = await challenge(a, b, 1000);
    const press = world.click(b, message, 'Elfogadom');
    await env.advance(1000);
    check('a kihívó tétje visszajárt, az ellenfélé érintetlen', (await env.balance(a)) === 5000 && (await env.balance(b)) === 100);
    check('az ellenfél privát üzenetet kapott a fedezethiányról', /Nincs elég egyenleged/.test(press.followUps[0]?.text() ?? ''));
    check('a kártya „failed” lezárást mutat', /failed/.test(altOf(message)));
  });

  await section('RX4 egyszerre lövés és dupla kattintás: egy győztes, egy kifizetés', async () => {
    let wrong = 0;
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const a = await env.user('Gyors', 10_000);
      // eslint-disable-next-line no-await-in-loop
      const b = await env.user('Gyors', 10_000);
      // eslint-disable-next-line no-await-in-loop
      const { replyMessage: message } = await challenge(a, b, 1000);
      // eslint-disable-next-line no-await-in-loop
      await acceptAndWaitGo(b, message);
      const id = message.buttons().find((x) => /LŐJ/.test(x.label)).customId;
      world.press(a, message, id);
      world.press(b, message, id);
      world.press(a, message, id);
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => phaseOf(message) === 'Eredmény', { maxMs: 10_000 });
      // eslint-disable-next-line no-await-in-loop
      const total = (await env.balance(a)) + (await env.balance(b));
      if (total !== 20_000) wrong += 1;
      if (fieldOf(message, 'Győztes') !== a.username) wrong += 1;
    }
    check('10 egyszerre lövésből mindig az első nyert, és csak egy kifizetés történt', wrong === 0, `${wrong} hiba`);
  });

  await section('RX4b a piros gomb megnyomása a jel után beérkezve is korai lövés', async () => {
    const a = await env.user('Siet', 5000);
    const b = await env.user('Var', 5000);
    const { replyMessage: message } = await challenge(a, b, 1000);
    world.click(b, message, 'Elfogadom');
    await env.advance(300);
    const redId = message.buttons().find((x) => /Várj/.test(x.label))?.customId;
    await env.until(() => phaseOf(message) === 'Lőj', { maxMs: 10_000 });
    const greenId = message.buttons().find((x) => /LŐJ/.test(x.label))?.customId;
    check('a piros és a zöld gombnak külön azonosítója van', Boolean(redId && greenId && redId !== greenId), `${redId} / ${greenId}`);
    // A kihívó még a pirosat nyomta meg, de a kattintása csak a váltás után ért be.
    world.press(a, message, redId);
    await env.advance(1000);
    check('a késve beérkező piros kattintás korai lövés: az ellenfél nyert',
      fieldOf(message, 'Győztes') === b.username && /korai lövés/.test(altOf(message)),
      altOf(message));
    check('a kassza az ellenfélé', (await env.balance(a)) === 4000 && (await env.balance(b)) === 6000);
  });

  await section('RX5 senki nem lő a jel után: döntetlen, mindkét tét visszajár', async () => {
    const a = await env.user('Alszik', 5000);
    const b = await env.user('Alszik', 5000);
    const { replyMessage: message } = await challenge(a, b, 2000);
    await acceptAndWaitGo(b, message);
    await env.advance(11_000);
    check('mindkét tét visszajárt', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000 && /timeout/.test(altOf(message)));
  });

  await section('RX6 idegen kattintás: nem fogadhat el, nem lőhet', async () => {
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const c = await env.user('Idegen', 5000);
    const { replyMessage: message } = await challenge(a, b, 1000);
    const accept = world.click(c, message, 'Elfogadom');
    await env.advance(500);
    check('az idegen nem fogadhatja el', /Csak a kihívott/.test(accept.replyMessage?.text() ?? '') && (await env.balance(c)) === 5000);
    await acceptAndWaitGo(b, message);
    const shot = world.click(c, message, 'LŐJ');
    await env.advance(500);
    check('az idegen lövése nem számít', /nem a te párbajod/.test(shot.replyMessage?.text() ?? '') && phaseOf(message) === 'Lőj');
    world.click(a, message, 'LŐJ');
    await env.advance(1000);
    check('a valódi lövés után a kihívó nyert', fieldOf(message, 'Győztes') === a.username && (await env.balance(a)) === 6000);
    check('a reakcióidő a jel óta eltelt idő (kb. 1 mp)', /^1[ .]?0\d\d ms$|^\d{3} ms$/.test(fieldOf(message, 'Reakcióidő') ?? ''), fieldOf(message, 'Reakcióidő'));
  });

  await section('RX7 érvénytelen kihívások: magad, bot, túl nagy tét, foglalt tag, fedezethiány', async () => {
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const self = await challenge(a, a, 100);
    check('magadat nem hívhatod ki', /Magadat/.test(self.replyMessage?.text() ?? ''));
    const bot = await challenge(a, world.client.user, 100);
    check('botot nem hívhatsz ki', /Botot/.test(bot.replyMessage?.text() ?? ''));
    const big = await challenge(a, b, 30_000);
    check('a maximum feletti tét elutasítva', /Érvénytelen tét/.test(big.replyMessage?.text() ?? ''));
    const poor = await challenge(a, b, 9000);
    check('fedezet nélkül elutasítva', /Nincs elég egyenleged/.test(poor.replyMessage?.text() ?? ''));
    const running = await challenge(a, b, 100);
    const c = await env.user('C', 5000);
    const busy = await challenge(c, b, 100);
    check('foglalt ellenfél elutasítva', /másik reflex-párbajban/.test(busy.replyMessage?.text() ?? ''));
    world.click(a, running.replyMessage, 'Visszavonom');
    await env.advance(500);
    check('minden egyenleg érintetlen', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000 && (await env.balance(c)) === 5000);
  });

  await section('RX8 törölt üzenet a párbaj közben: mindkét tét visszajár', async () => {
    expectConsole(/Reflex:/);
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const { replyMessage: message } = await challenge(a, b, 1000);
    world.click(b, message, 'Elfogadom');
    await env.advance(500);
    message.markDeleted();
    await env.advance(2000);
    check('mindkét tét visszajárt', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);
  });

  await section('RX9 jóváírási hiba: becsületes hibaüzenet és napló', async () => {
    expectConsole(/Reflex: nem sikerült jóváírni/);
    const a = await env.user('A', 5000);
    const b = await env.user('B', 5000);
    const { replyMessage: message } = await challenge(a, b, 1000);
    await acceptAndWaitGo(b, message);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    world.click(a, message, 'LŐJ');
    await env.advance(3000);
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(message.text()), message.text());
    check('a hiba a naplóba is bekerül', env.consoleLines.some((line) => /Reflex: nem sikerült jóváírni/.test(line.text)));
  });

  await section('RX10 a valódi kártya kirajzolódik minden állapotban', async () => {
    const left = { id: '1', name: 'Rupa' };
    const right = { id: '2', name: 'Dot.X' };
    const views = [
      { phase: 'challenge' }, { phase: 'ready' }, { phase: 'go' },
      { phase: 'result', winnerSide: 'right', reason: 'shot', reactionMs: 312 },
      { phase: 'result', winnerSide: 'left', reason: 'early' },
      { phase: 'closed', reason: 'declined' }, { phase: 'closed', reason: 'timeout' },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderReflexCard({ challenger: left, opponent: right, stake: 2500, ...view });
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind a hét állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
