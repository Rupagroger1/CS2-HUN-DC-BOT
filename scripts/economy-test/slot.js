// /nyerőgép (slot): az első pörgetés a parancsra, a többi gombbal; tét felezése/duplázása, dupla kattintás, hibák.
// A képrajzolót egy gyors helyettesítő váltja ki (a kép tartalma nem pénzügyi kérdés), így a próba determinisztikus.
const { boot, createRunner, parseNumber } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 31 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const renderer = { fail: 0, calls: 0 };
  env.stubModule('services/slotCard.js', {
    WIDTH: 960,
    HEIGHT: 540,
    async renderSlotCard() {
      renderer.calls += 1;
      if (renderer.fail > 0) {
        renderer.fail -= 1;
        throw new Error('kamu rajzolási hiba');
      }
      return Buffer.from('kamu-png');
    },
  });
  const slot = env.load('slot');

  // A végeredmény a kép alt-szövegében: „Nyeremény: 1 234 kredit.” vagy „Nincs nyeremény.”
  const finalOf = (message) => {
    const description = message.attachments.first()?.description ?? '';
    if (/Nincs nyeremény/.test(description)) return 0;
    const match = /Nyeremény: ([\d\s  ]+) kredit/.exec(description) ?? /Nyeremény: \*\*([\d\s  ]+)\*\*/.exec(message.text());
    if (match) return parseNumber(match[1]);
    if (/# Nincs nyeremény/.test(message.text())) return 0;
    return null;
  };
  const spinButton = (message) => message.buttons().find((b) => b.customId.endsWith(':spin'));
  const idle = (message) => finalOf(message) !== null && spinButton(message) && !/pörögnek/.test(message.attachments.first()?.description ?? '');

  async function start(user, stake) {
    const command = world.command(slot, user, { kredit: stake });
    await env.until(() => command.replyMessage && idle(command.replyMessage), { maxMs: 15_000 });
    return command;
  }

  async function spinAgain(user, message) {
    world.click(user, message, (b) => b.customId.endsWith(':spin'));
    await env.advance(200);
    await env.until(() => idle(message) && !spinButton(message).disabled, { maxMs: 15_000 });
  }

  await section('SL1 sok pörgetés: minden kör pontosan a kiírt nyereménnyel számol', async () => {
    const user = await env.user('Porgeto', 100_000);
    const stake = 500;
    const command = await start(user, stake);
    const message = command.replyMessage;
    let expected = 100_000 - stake + finalOf(message);
    let wrong = (await env.balance(user)) === expected ? 0 : 1;
    let wins = finalOf(message) > 0 ? 1 : 0;
    const spins = 80;
    for (let i = 1; i < spins; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await spinAgain(user, message);
      const payout = finalOf(message);
      if (payout > 0) wins += 1;
      expected = expected - stake + payout;
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== expected) wrong += 1;
    }
    check(`${spins} pörgetésből mind pontos`, wrong === 0, `${wrong} eltérés`);
    check('volt nyerő és vesztes pörgetés is', wins > 0 && wins < spins, `${wins}/${spins} nyerő`);
    world.click(user, message, 'Kész');
    await env.advance(1000);
    check('Kész után nem marad gomb', message.activeButtons().length === 0);
  });

  await section('SL2 dupla kattintás a Pörgetésre: csak egyszer von le', async () => {
    const user = await env.user('Duplazo', 10_000);
    const command = await start(user, 1000);
    const message = command.replyMessage;
    const before = await env.balance(user);
    world.click(user, message, (b) => b.customId.endsWith(':spin'));
    world.click(user, message, (b) => b.customId.endsWith(':spin'));
    await env.advance(200);
    await env.until(() => idle(message) && !spinButton(message).disabled, { maxMs: 15_000 });
    check('egy levonás, egy kifizetés', (await env.balance(user)) === before - 1000 + finalOf(message), `előtte ${before}, utána ${await env.balance(user)}`);
  });

  await section('SL3 tét felezése/duplázása, fedezethiány, maximum', async () => {
    const user = await env.user('Tetallito', 5000);
    const command = await start(user, 1000);
    const message = command.replyMessage;
    world.click(user, message, '2× tét');
    await env.advance(500);
    check('a duplázott tét a gombon', /2[\s  ]?000/.test(spinButton(message).label), spinButton(message).label);
    world.click(user, message, '½ tét');
    await env.advance(500);
    check('a felezett tét a gombon', /1[\s  ]?000/.test(spinButton(message).label), spinButton(message).label);
    await env.setBalance(user, 300);
    // A régi (még engedélyezett) gombra kattint, pedig közben elfogyott a pénze.
    const press = world.press(user, message, spinButton(message).customId);
    await env.advance(3000);
    check('fedezet nélkül privát hibaüzenet', /Nincs elég egyenleged/.test(press.followUps.map((m) => m.text()).join('\n')));
    check('nincs levonás', (await env.balance(user)) === 300);
    check('a Pörgetés gomb letiltva marad', spinButton(message).disabled === true);

    const rich = await env.user('Nagykutya', 1_000_000);
    const over = world.command(slot, rich, { kredit: 30_000 });
    await env.advance(500);
    check('a maximum feletti tét elutasítva', /Érvénytelen tét/.test(over.replyMessage?.text() ?? '') && (await env.balance(rich)) === 1_000_000);
  });

  await section('SL4 egyszerre két gép: a második parancs nem indul, amíg az első pörög', async () => {
    const user = await env.user('Ketgepes', 10_000);
    const first = world.command(slot, user, { kredit: 100 });
    await env.advance(100);
    const second = world.command(slot, user, { kredit: 100 });
    await env.advance(500);
    check('a második gép visszautasítva', /már pörög/.test(second.replyMessage?.text() ?? ''), second.replyMessage?.text());
    await env.until(() => first.replyMessage && idle(first.replyMessage), { maxMs: 15_000 });
    check('csak egy tét vonódott le', (await env.balance(user)) === 10_000 - 100 + finalOf(first.replyMessage));
  });

  await section('SL5 az első kép nem küldhető el (lassú adatbázis): a tét visszajár', async () => {
    expectConsole(/Nyerőgép: az első kép nem küldhető el/);
    const user = await env.user('Elkesett', 5000);
    env.db.latencyMs = 1000;
    const command = world.command(slot, user, { kredit: 700 });
    await env.advance(20_000);
    env.db.latencyMs = 0;
    const balance = await env.balance(user);
    const played = command.replyMessage && finalOf(command.replyMessage) !== null;
    check('a kör nem indulhatott el (a próba a visszatérítést ellenőrzi)', !played && env.consoleLines.some((line) => /az első kép nem küldhető el/.test(line.text)));
    check('vagy lefutott a kör, vagy visszajárt a tét', played ? balance === 5000 - 700 + finalOf(command.replyMessage) : balance === 5000, `egyenleg: ${balance}`);
  });

  await section('SL6 a nyeremény jóváírása egyszer elbukik: az újrapróbálás megmenti', async () => {
    let tested = 0;
    let wrong = 0;
    const user = await env.user('Ujraprobal', 100_000);
    const command = await start(user, 400);
    const message = command.replyMessage;
    for (let i = 0; i < 60 && tested < 3; i += 1) {
      const before = await env.balance(user); // eslint-disable-line no-await-in-loop
      const rule = env.db.fail({ match: /credit_balance = credit_balance \+/, times: 1 });
      // eslint-disable-next-line no-await-in-loop
      await spinAgain(user, message);
      env.db.clearFaults();
      if (rule.hits === 0) continue; // nem nyert, nem volt jóváírás
      tested += 1;
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== before - 400 + finalOf(message)) wrong += 1;
    }
    check('legalább egy nyerő pörgetés kipróbálva', tested > 0, `${tested}`);
    check('az egyszeri hiba után is megérkezett a nyeremény', wrong === 0, `${wrong} elveszett`);
  });

  await section('SL7 a jóváírás tartósan elbukik: becsületes hibaüzenet', async () => {
    expectConsole(/Nyerőgép: nem sikerült jóváírni/);
    let tested = 0;
    let shown = 0;
    const user = await env.user('Tartoshiba', 100_000);
    const command = await start(user, 400);
    const message = command.replyMessage;
    for (let i = 0; i < 60 && tested < 2; i += 1) {
      const rule = env.db.fail({ match: /credit_balance = credit_balance \+/, times: 2 });
      // eslint-disable-next-line no-await-in-loop
      await spinAgain(user, message);
      env.db.clearFaults();
      if (rule.hits === 0) continue;
      tested += 1;
      if (/jelezd egy adminnak/.test(message.text())) shown += 1;
    }
    check('a hiba minden esetben kiírva', tested > 0 && shown === tested, `${shown}/${tested}`);
  });

  await section('SL8 törölt üzenet pörgetés közben: a nyeremény akkor is megérkezik', async () => {
    expectConsole(/Nyerőgép:/);
    let tested = 0;
    let wrong = 0;
    for (let i = 0; i < 30 && tested < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Torolt', 10_000);
      // eslint-disable-next-line no-await-in-loop
      const command = await start(user, 300);
      const message = command.replyMessage;
      const before = await env.balance(user); // eslint-disable-line no-await-in-loop
      world.click(user, message, (b) => b.customId.endsWith(':spin'));
      // eslint-disable-next-line no-await-in-loop
      await env.advance(1000);
      message.markDeleted();
      // eslint-disable-next-line no-await-in-loop
      await env.advance(10_000);
      const after = await env.balance(user); // eslint-disable-line no-await-in-loop
      if (after === before - 300) continue; // vesztes pörgetés (nincs mit ellenőrizni)
      tested += 1;
      if (after <= before - 300) wrong += 1;
    }
    check('legalább egy nyerő pörgetés kipróbálva', tested > 0, `${tested}`);
    check('a nyerő pörgetések nyereménye a törlés ellenére megérkezett', wrong === 0, `${wrong}/${tested}`);
  });

  await section('SL9 a kép nem rajzolható: szöveges tartalék, a játék megy tovább', async () => {
    expectConsole(/Nyerőgép: a kártya nem rajzolható/);
    const user = await env.user('Tartalek', 10_000);
    renderer.fail = 100;
    const command = world.command(slot, user, { kredit: 200 });
    await env.until(() => /Nyertél|Nincs nyeremény/.test(command.replyMessage?.title() ?? ''), { maxMs: 15_000 });
    renderer.fail = 0;
    const message = command.replyMessage;
    const payout = parseNumber(message.field('Nyeremény')) ?? 0;
    check('a tartalék nézet kiírta az eredményt', /Nyertél|Nincs nyeremény/.test(message.title() ?? ''), message.text());
    check('az egyenleg a kiírt eredménynek felel meg', (await env.balance(user)) === 10_000 - 200 + payout);
  });

  await section('SL10 tétlenség: 2 perc után a gép lezárul, a gombok eltűnnek', async () => {
    const user = await env.user('Tetlen', 10_000);
    const command = await start(user, 100);
    await env.advance(125_000);
    check('nem marad gomb', command.replyMessage.activeButtons().length === 0);
    const again = world.command(slot, user, { kredit: 100 });
    await env.until(() => again.replyMessage && idle(again.replyMessage), { maxMs: 15_000 });
    check('utána új gép indítható', Boolean(again.replyMessage && idle(again.replyMessage)));
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
