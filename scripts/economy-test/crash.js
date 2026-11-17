// /crash: tétlevonás, kiszállás gombbal és automatikusan, lezuhanás, azonnali lezuhanás, célba érés (legnagyobb szorzó),
// dupla kattintás, idegen kattintás, egyszerre egy kör, „Újra”, jóváírási és Discord-hiba, a lezuhanási pont eloszlása.
const path = require('path');
const { boot, createRunner, parseNumber } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 41 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realGame = require(src('services/crashGame.js'));
  const realCard = require(src('services/crashCard.js'));

  // A lezuhanási pontot a próba adja meg (sorban); ha nincs megadva, a valódi sorsolás.
  const forced = [];
  env.stubModule('services/crashGame.js', {
    ...realGame,
    rollCrashPoint(...args) {
      return forced.length ? forced.shift() : realGame.rollCrashPoint(...args);
    },
  });
  env.stubModule('services/crashCard.js', {
    ...realCard,
    async renderCrashCard() { return Buffer.from('kamu-png'); },
  });
  const game = env.load('crash');

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };
  const multOf = (text) => Number.parseFloat(String(text ?? '').replace('×', '').replace(',', '.'));
  const over = (message) => /Lezuhant/.test(altOf(message));

  async function start(user, stake, crashPoint, auto) {
    forced.push(crashPoint);
    const command = world.command(game, user, auto == null ? { kredit: stake } : { kredit: stake, kiszallas: auto });
    await env.advance(200);
    return { command, message: command.replyMessage };
  }

  await section('CR1 kiszállás gombbal és lezuhanás: a pénz pontosan egyezik a kiírttal', async () => {
    let mismatches = 0;
    let wins = 0;
    let losses = 0;
    for (let i = 0; i < 40; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Pilota', 50_000);
      const stake = 200 + i * 173;
      const crashPoint = [1.5, 2.2, 3.75, 6.1, 12.4][i % 5];
      // eslint-disable-next-line no-await-in-loop
      const { message } = await start(user, stake, crashPoint);
      // A kiszállás ideje a felszállás után (a felszállás ~2 mp múlva): néha a lezuhanás előtt, néha utána.
      const waitMs = 2000 + [1500, 4000, 9000, 15_000, 22_000][(i * 3) % 5];
      // eslint-disable-next-line no-await-in-loop
      await env.advance(waitMs);
      const buttons = message.activeButtons();
      if (buttons.some((b) => /Kiszállok/.test(b.label))) world.click(user, message, 'Kiszállok');
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => over(message), { maxMs: 60_000 });
      const cashedAt = multOf(fieldOf(message, 'Kiszállás'));
      // eslint-disable-next-line no-await-in-loop
      const balance = await env.balance(user);
      let expected = 50_000 - stake;
      if (Number.isFinite(cashedAt)) {
        wins += 1;
        expected += Math.floor(stake * cashedAt + 1e-9);
        if (!(cashedAt < crashPoint)) mismatches += 1;
        if (parseNumber(fieldOf(message, 'Nyeremény')) !== Math.floor(stake * cashedAt + 1e-9)) mismatches += 1;
      } else {
        losses += 1;
      }
      if (balance !== expected) mismatches += 1;
      if (parseNumber(fieldOf(message, 'Új egyenleg')) !== balance) mismatches += 1;
    }
    check('40 körből minden egyenleg és kiírás pontos, a kiszállás mindig a lezuhanás alatt', mismatches === 0, `${mismatches} eltérés`);
    check('volt kiszállás és lezuhanás is', wins > 5 && losses > 5, `${wins} kiszállás, ${losses} lezuhanás`);
  });

  await section('CR2 automatikus kiszállás: pontosan a megadott szorzóval, vagy veszteség, ha előtte lezuhan', async () => {
    const lucky = await env.user('Auto', 10_000);
    const a = await start(lucky, 1000, 3, 2);
    await env.until(() => over(a.message), { maxMs: 60_000 });
    check('2,00×-es automatikus kiszállás 3,00×-es lezuhanásnál: +2000', (await env.balance(lucky)) === 10_000 - 1000 + 2000, altOf(a.message));
    const unlucky = await env.user('Auto2', 10_000);
    const b = await start(unlucky, 1000, 1.8, 2);
    await env.until(() => over(b.message), { maxMs: 60_000 });
    check('2,00×-es automatikus kiszállás 1,80×-es lezuhanásnál: a tét elveszett', (await env.balance(unlucky)) === 9000, altOf(b.message));
  });

  await section('CR3 azonnali lezuhanás (1,00×): nincs kiszállás, a gomb a visszaszámlálás alatt nem működik', async () => {
    const user = await env.user('Peches', 5000);
    const { message } = await start(user, 1000, 1);
    const countdownButton = message.buttons().find((b) => /Kiszállok/.test(b.label));
    check('a visszaszámlálás alatt a Kiszállok gomb le van tiltva', countdownButton?.disabled === true);
    world.press(user, message, countdownButton.customId);
    await env.until(() => over(message), { maxMs: 30_000 });
    check('azonnali lezuhanásnál a tét elveszett', (await env.balance(user)) === 4000);
  });

  await section('CR4 dupla kattintás a Kiszállokra: egyszer fizet', async () => {
    let wrong = 0;
    for (let i = 0; i < 8; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Duplaklikk', 10_000);
      // eslint-disable-next-line no-await-in-loop
      const { message } = await start(user, 1000, 20);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(2000 + 3000);
      const id = message.buttons().find((b) => /Kiszállok/.test(b.label)).customId;
      world.press(user, message, id);
      world.press(user, message, id);
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => over(message), { maxMs: 60_000 });
      const cashedAt = multOf(fieldOf(message, 'Kiszállás'));
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== 9000 + Math.floor(1000 * cashedAt + 1e-9)) wrong += 1;
    }
    check('8 dupla kattintásból egyszer sem fizetett kétszer', wrong === 0, `${wrong} hiba`);
  });

  await section('CR5 más tag kattintása nem száll ki helyette', async () => {
    const owner = await env.user('Gazda', 5000);
    const intruder = await env.user('Betolakodo', 5000);
    const { message } = await start(owner, 1000, 2.5);
    await env.advance(4000);
    const press = world.click(intruder, message, 'Kiszállok');
    await env.until(() => over(message), { maxMs: 60_000 });
    check('a betolakodó privát üzenetet kapott', press.replyMessage?.ephemeral && /nem a te rakétád/.test(press.replyMessage.text()));
    check('a gazda vesztett (nem szállt ki), a betolakodó egyenlege érintetlen',
      (await env.balance(owner)) === 4000 && (await env.balance(intruder)) === 5000);
  });

  await section('CR6 egyszerre egy kör; a végén indítható új; „Újra” fedezettel és nélküle', async () => {
    const user = await env.user('Sietos', 2500);
    const { message } = await start(user, 1000, 1.5);
    const second = world.command(game, user, { kredit: 1000 });
    await env.advance(300);
    check('repülés közben a második kör elutasítva, levonás nélkül',
      second.replyMessage?.ephemeral && /Már repül/.test(second.replyMessage.text()) && (await env.balance(user)) === 1500);
    await env.until(() => over(message), { maxMs: 60_000 });
    forced.push(1.2);
    world.click(user, message, 'Újra');
    await env.advance(500);
    check('az Újra levonta a tétet, és új kör indult', (await env.balance(user)) === 500 && !over(message));
    await env.until(() => over(message), { maxMs: 60_000 });
    const press = world.click(user, message, 'Újra');
    await env.advance(500);
    check('fedezet nélkül az Újra nem indít kört', (await env.balance(user)) === 500
      && /Nincs elég egyenleged/.test(press.followUps[0]?.text() ?? ''), press.followUps[0]?.text());
    await env.advance(61_000);
    check('egy perc után az Újra gomb is letiltódik', message.activeButtons().length === 0);
  });

  await section('CR7 célba érés: a legnagyobb szorzónál a bent maradt játékos azzal száll ki', async () => {
    process.env.CRASH_MAX_MULTIPLIER = '3';
    const user = await env.user('Celba', 10_000);
    const { message } = await start(user, 1000, 3);
    await env.until(() => over(message), { maxMs: 60_000 });
    delete process.env.CRASH_MAX_MULTIPLIER;
    check('3,00× (a legnagyobb) elérésekor +3000 kredit', (await env.balance(user)) === 9000 + 3000, altOf(message));
  });

  await section('CR8 jóváírási hiba: becsületes hibaüzenet és napló', async () => {
    expectConsole(/Crash: nem sikerült jóváírni/);
    const user = await env.user('Hibas', 5000);
    const { message } = await start(user, 1000, 10);
    await env.advance(4000);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    world.click(user, message, 'Kiszállok');
    await env.until(() => over(message), { maxMs: 60_000 });
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(message.text()), message.text());
    check('a hiba a naplóba is bekerül', env.consoleLines.some((line) => /Crash: nem sikerült jóváírni/.test(line.text)));
  });

  await section('CR9 elbukó Discord-szerkesztés: a nyeremény akkor is jóváíródik', async () => {
    expectConsole(/Crash:/);
    const user = await env.user('Halozat', 5000);
    const { message } = await start(user, 1000, 10, 2);
    world.failApi('edit', { times: 3 });
    await env.until(() => over(message), { maxMs: 60_000 });
    check('a 2,00×-es automatikus kiszállás jóváírva a hibás szerkesztések ellenére', (await env.balance(user)) === 6000);
  });

  await section('CR10 a lezuhanási pont eloszlása: P(pont ≥ x) = 0,96 / x, a körök ~5%-a azonnal lezuhan', async () => {
    let wrong = 0;
    for (const x of [1.01, 1.5, 2, 3.33, 5, 10, 24.99]) {
      const atBoundary = realGame.crashPointFrom(0.96 / x, { max: 1000 });
      const justAbove = realGame.crashPointFrom(0.96 / x + 1e-6, { max: 1000 });
      if (!(atBoundary >= x && justAbove < x)) wrong += 1;
    }
    check('a határon pontosan x, fölötte x alatt (a P(pont ≥ x) = 0,96 / x képlet)', wrong === 0, `${wrong} eltérés`);
    let instant = 0;
    let atLeast2 = 0;
    const samples = 100_000;
    for (let i = 0; i < samples; i += 1) {
      const point = realGame.rollCrashPoint();
      if (point === 1) instant += 1;
      if (point >= 2) atLeast2 += 1;
    }
    // 1,00× = a pont 1,01 alatt: 1 − 0,96 / 1,01 ≈ 4,95%.
    check('azonnali lezuhanás (1,00×) ~4,95%', Math.abs(instant / samples - (1 - 0.96 / 1.01)) < 0.006, `${(100 * instant / samples).toFixed(2)}%`);
    check('2× fölé ~48%', Math.abs(atLeast2 / samples - 0.48) < 0.01, `${(100 * atLeast2 / samples).toFixed(2)}%`);
    check('a szorzó 7 másodpercenként duplázódik', realGame.multiplierAt(7000) === 2 && realGame.multiplierAt(14_000) === 4);
  });

  await section('CR11 a valódi kártya kirajzolódik minden állapotban', async () => {
    const views = [
      { status: 'countdown', multiplier: 1, stake: 5000, autoCashOut: null, payout: 5000, name: 'Próba' },
      { status: 'flying', multiplier: 2.34, stake: 5000, autoCashOut: 3, payout: 11_700 },
      { status: 'flying', multiplier: 3.2, stake: 5000, autoCashOut: null, cashedAt: 2.1, payout: 10_500 },
      { status: 'crashed', multiplier: 4.87, stake: 5000, cashedAt: 2.1, payout: 10_500, balance: 264_138 },
      { status: 'crashed', multiplier: 1, stake: 5000, payout: 0, balance: 249_138 },
      { status: 'crashed', multiplier: 25, reachedMax: true, stake: 5000, cashedAt: 25, payout: 125_000, balance: 400_000 },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderCrashCard(view);
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind a hat állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
