// /fej-vagy-írás (coinflip): tétlevonás, kifizetés, dupla kattintás, megszakítás, lejárat, hibák.
const { boot, createRunner, parseNumber } = require('./harness.js');

const PAYOUT = (stake) => Math.floor(stake * 2 * 0.96);

(async () => {
  const env = await boot({ seed: 11 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  // A kártyarajzoló: gyors helyettesítő (a megkapott adatokat megjegyzi), a valódit a CF11 próbálja ki.
  const path = require('path');
  const realCard = require(path.join(__dirname, '..', '..', 'src', 'services', 'coinflipCard.js'));
  const cards = { calls: [], fail: 0 };
  env.stubModule('services/coinflipCard.js', {
    ...realCard,
    async renderCoinflipCard(data) {
      cards.calls.push(data);
      if (cards.fail > 0) { cards.fail -= 1; throw new Error('kamu rajzolási hiba'); }
      return Buffer.from('kamu-png');
    },
  });
  const coinflip = env.load('coinflip');
  // Az állapot a kép alt-szövegéből („Fej vagy írás | Nyertél | Tét: … | Új egyenleg: …”), a szöveges üzeneteknél
  // (megszakítás, lejárat, tartalék) az embed címéből és mezőiből.
  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const titleOf = (message) => {
    const alt = altOf(message);
    return alt ? alt.split(' | ')[1] : (message?.title() ?? null);
  };
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : message?.field(name);
  };

  // Egy teljes kör: parancs → oldalválasztás → indítás → eredmény. Visszaadja az üzenetet.
  async function play(user, stake, side = 'Fej') {
    const command = world.command(coinflip, user, { kredit: stake });
    await env.advance(500);
    const message = command.replyMessage;
    world.click(user, message, side);
    await env.advance(500);
    world.click(user, message, 'Indítás');
    await env.until(() => /Nyertél|Vesztettél/.test(titleOf(message) ?? ''), { maxMs: 10_000 });
    return { command, message };
  }

  await section('CF1 sok kör: a levonás és a kifizetés pontosan egyezik a kiírttal', async () => {
    let wins = 0;
    let mismatches = 0;
    let wrongDisplay = 0;
    const rounds = 60;
    for (let i = 0; i < rounds; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Jatekos', 10_000);
      const stake = 50 + i * 37;
      // eslint-disable-next-line no-await-in-loop
      const { message } = await play(user, stake, i % 2 ? 'Fej' : 'Írás');
      const win = /Nyertél/.test(titleOf(message));
      if (win) wins += 1;
      const expected = 10_000 - stake + (win ? PAYOUT(stake) : 0);
      // eslint-disable-next-line no-await-in-loop
      const actual = await env.balance(user);
      if (actual !== expected) mismatches += 1;
      if (parseNumber(fieldOf(message, 'Új egyenleg')) !== actual) wrongDisplay += 1;
      if (message.activeButtons().length) wrongDisplay += 1;
    }
    check(`${rounds} körből minden egyenleg pontos`, mismatches === 0, `${mismatches} eltérés`);
    check('az üzenet a valódi új egyenleget mutatja, és nem marad aktív gomb', wrongDisplay === 0, `${wrongDisplay} hibás kiírás`);
    check('a nyerési arány reális (25–75%)', wins > rounds * 0.25 && wins < rounds * 0.75, `${wins}/${rounds}`);
  });

  await section('CF2 érvénytelen tét: nincs levonás, nincs játéküzenet', async () => {
    const user = await env.user('Szegeny', 100);
    const tooMuch = world.command(coinflip, user, { kredit: 500 });
    await env.advance(500);
    check('fedezet nélkül privát hibaüzenet', tooMuch.replyMessage?.ephemeral && /Nincs elég egyenleged/.test(tooMuch.replyMessage.text()), tooMuch.replyMessage?.text());
    const overMax = world.command(coinflip, user, { kredit: 30_000 });
    await env.advance(500);
    check('a maximum feletti tét elutasítva', /Érvénytelen tét/.test(overMax.replyMessage?.text() ?? ''), overMax.replyMessage?.text());
    check('az egyenleg érintetlen', (await env.balance(user)) === 100);
  });

  await section('CF3 Mégse és lejárat: a tét érintetlen marad', async () => {
    const quitter = await env.user('Meggondolja', 1000);
    const first = world.command(coinflip, quitter, { kredit: 300 });
    await env.advance(500);
    world.click(quitter, first.replyMessage, 'Fej');
    await env.advance(500);
    world.click(quitter, first.replyMessage, 'Mégse');
    await env.advance(1000);
    check('Mégse után nincs levonás', (await env.balance(quitter)) === 1000);
    check('Mégse után nem marad gomb', first.replyMessage.activeButtons().length === 0);

    const sleeper = await env.user('Elalszik', 1000);
    const second = world.command(coinflip, sleeper, { kredit: 300 });
    await env.advance(500);
    world.click(sleeper, second.replyMessage, 'Írás');
    await env.advance(46_000);
    check('lejárat után nincs levonás', (await env.balance(sleeper)) === 1000);
    check('lejárat után „lejárt” üzenet, gomb nélkül', /lejárt/.test(titleOf(second.replyMessage) ?? '') && second.replyMessage.activeButtons().length === 0, second.replyMessage.text());
  });

  await section('CF4 dupla kattintás az Indításra: csak egyszer von le', async () => {
    let wrong = 0;
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Duplaklikk', 5000);
      const command = world.command(coinflip, user, { kredit: 1000 });
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      world.click(user, message, 'Fej');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      world.click(user, message, 'Indítás');
      world.click(user, message, 'Indítás');
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => /Nyertél|Vesztettél/.test(titleOf(message) ?? ''), { maxMs: 10_000 });
      const win = /Nyertél/.test(titleOf(message));
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== 5000 - 1000 + (win ? PAYOUT(1000) : 0)) wrong += 1;
    }
    check('10 dupla kattintásból egyszer sem vont le kétszer', wrong === 0, `${wrong} hibás kör`);
  });

  await section('CF5 más tag gombnyomása nem indít és nem von le semmit', async () => {
    const owner = await env.user('Gazda', 1000);
    const intruder = await env.user('Betolakodo', 1000);
    const command = world.command(coinflip, owner, { kredit: 200 });
    await env.advance(500);
    world.click(owner, command.replyMessage, 'Fej');
    await env.advance(500);
    world.click(intruder, command.replyMessage, 'Indítás');
    await env.advance(3000);
    check('a betolakodó nem indította el a kört', (await env.balance(owner)) === 1000 && (await env.balance(intruder)) === 1000);
  });

  await section('CF6 nyeremény jóváírási hibája: a játékos becsületes hibaüzenetet lát', async () => {
    expectConsole(/Coinflip: nem sikerült jóváírni/);
    const user = await env.user('Peches', 1000);
    const command = world.command(coinflip, user, { kredit: 100 });
    await env.advance(500);
    const message = command.replyMessage;
    world.click(user, message, 'Fej');
    await env.advance(500);
    // Minden jóváírás elbukik (a próba a nyerő dobást kényszeríti ki).
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    env.random.force(0.1);
    world.click(user, message, 'Indítás');
    await env.until(() => /Nyertél|Vesztettél/.test(titleOf(message) ?? ''), { maxMs: 10_000 });
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(message.text()), message.text());
    check('a hiba a naplóba is bekerül', env.consoleLines.some((line) => /Coinflip: nem sikerült jóváírni/.test(line.text)));
  });

  await section('CF7 az animáció közben elbukó Discord-szerkesztés nem viheti el a tétet', async () => {
    expectConsole(/Coinflip:/);
    const user = await env.user('Halozat', 1000);
    const command = world.command(coinflip, user, { kredit: 100 });
    await env.advance(500);
    const message = command.replyMessage;
    world.click(user, message, 'Fej');
    await env.advance(500);
    // A következő üzenetszerkesztés (az animáció első képkockája) hibával tér vissza; a dobás nyerő.
    world.failApi('edit', { times: 1 });
    env.random.force(0.1);
    world.click(user, message, 'Indítás');
    await env.advance(10_000);
    check('a nyerő dobás után a nyeremény jóváírva', (await env.balance(user)) === 1000 - 100 + PAYOUT(100), `egyenleg: ${await env.balance(user)}`);
  });

  await section('CF8 egy adminisztrátor törli az üzenetet dobás közben: a tét nem veszhet el', async () => {
    expectConsole(/Coinflip:/);
    const user = await env.user('Torolt', 1000);
    const command = world.command(coinflip, user, { kredit: 100 });
    await env.advance(500);
    const message = command.replyMessage;
    world.click(user, message, 'Fej');
    await env.advance(500);
    env.random.force(0.1);
    world.click(user, message, 'Indítás');
    await env.advance(700);
    message.markDeleted();
    await env.advance(10_000);
    check('a nyerő dobás nyereménye megérkezett', (await env.balance(user)) === 1000 - 100 + PAYOUT(100), `egyenleg: ${await env.balance(user)}`);
  });

  await section('CF9 lassú adatbázis (600 ms / lekérdezés): a kör így is lezárul', async () => {
    const user = await env.user('Lassu', 1000);
    const command = world.command(coinflip, user, { kredit: 100 });
    await env.advance(3000);
    const message = command.replyMessage;
    world.click(user, message, 'Fej');
    await env.advance(1000);
    env.db.latencyMs = 600;
    world.click(user, message, 'Indítás');
    await env.until(() => /Nyertél|Vesztettél/.test(titleOf(message) ?? ''), { maxMs: 20_000 });
    env.db.latencyMs = 0;
    const win = /Nyertél/.test(titleOf(message) ?? '');
    const done = /Nyertél|Vesztettél/.test(titleOf(message) ?? '');
    check('a kör eredménnyel zárult', done, message.text());
    const expected = done ? 1000 - 100 + (win ? PAYOUT(100) : 0) : 1000;
    check('az egyenleg a kiírt eredménynek megfelelő', (await env.balance(user)) === expected, `egyenleg: ${await env.balance(user)}`);
  });

  await section('CF10 Indítás az utolsó pillanatban: a lejárat nem írja felül a dobás eredményét', async () => {
    const user = await env.user('Hataron', 1000);
    const command = world.command(coinflip, user, { kredit: 100 });
    await env.advance(500);
    const message = command.replyMessage;
    world.click(user, message, 'Fej');
    await env.advance(44_000 - 500);
    world.click(user, message, 'Indítás');
    await env.advance(10_000);
    const win = /Nyertél/.test(titleOf(message) ?? '');
    check('az eredmény látszik (nem „lejárt”)', /Nyertél|Vesztettél/.test(titleOf(message) ?? ''), message.text());
    check('az egyenleg az eredménynek megfelelő', (await env.balance(user)) === 1000 - 100 + (win ? PAYOUT(100) : 0));
  });

  await section('CF11 a képes kártya: állapotok, egy kép az üzeneten, megszakítás, tartalék, valódi rajzoló', async () => {
    const user = await env.user('Kepes', 10_000);
    const before = cards.calls.length;
    const { message } = await play(user, 1000, 'Írás');
    const phases = cards.calls.slice(before).map((data) => data.phase);
    check('a kártya végigmegy: választás → kiválasztva → 3 képkocka feldobás → eredmény',
      JSON.stringify(phases) === JSON.stringify(['choose', 'chosen', 'flip', 'flip', 'flip', 'result']), phases.join(' → '));
    const result = cards.calls.at(-1);
    const win = result.result === result.choice;
    check('az eredmény adatai: a tipp, a dobás, a kifizetés, az új egyenleg', result.choice === 'tail' && ['head', 'tail'].includes(result.result)
      && result.payout === (win ? PAYOUT(1000) : 0) && result.balance === (await env.balance(user)) && result.potential === PAYOUT(1000) - 1000, JSON.stringify(result));
    check('az üzeneten mindig csak egy kép van (a régit lecseréli)', message.attachments.size === 1, `${message.attachments.size} kép`);
    check('az alt-szöveg leírja az eredményt', /Fej vagy írás \| (Nyertél|Vesztettél) \| Tét: 1[\s  ]?000 \| Választás: Írás \| Eredmény: (Fej|Írás)/.test(altOf(message)), altOf(message));

    const quitter = await env.user('Meggondolo', 1000);
    const command = world.command(coinflip, quitter, { kredit: 100 });
    await env.advance(500);
    world.click(quitter, command.replyMessage, 'Fej');
    await env.advance(500);
    world.click(quitter, command.replyMessage, 'Mégse');
    await env.advance(500);
    check('Mégse után a kép lekerül, a szöveges „megszakítva” marad', command.replyMessage.attachments.size === 0 && /megszakítva/.test(command.replyMessage.title() ?? ''), command.replyMessage.text());

    expectConsole(/Coinflip: a kártya nem rajzolható/);
    const fallbackUser = await env.user('Tartalek', 5000);
    cards.fail = 100;
    const fallback = await play(fallbackUser, 500, 'Fej');
    cards.fail = 0;
    const fallbackWin = /Nyertél/.test(fallback.message.title() ?? '');
    check('ha a kép nem rajzolható: a régi szöveges kártya, pontos elszámolással', /Nyertél|Vesztettél/.test(fallback.message.title() ?? '')
      && (await env.balance(fallbackUser)) === 5000 - 500 + (fallbackWin ? PAYOUT(500) : 0), fallback.message.text());

    let bad = 0;
    for (const sample of cards.calls.slice(before, before + 6)) {
      const png = await realCard.renderCoinflipCard(sample); // eslint-disable-line no-await-in-loop
      if (!(Buffer.isBuffer(png) && png.subarray(1, 4).toString() === 'PNG' && png.length > 20_000)) bad += 1;
    }
    check('a valódi rajzoló minden állapotban érvényes PNG-t ad', bad === 0, `${bad} hibás`);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
