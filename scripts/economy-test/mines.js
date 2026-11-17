// /aknamező: tétlevonás, kiszállás, C4, véletlen mező, dupla kattintás, lejárat (lépéssel és lépés nélkül), idegen
// kattintás, egyszerre egy játék, „Újra”, legnagyobb szorzó, jóváírási és Discord-hiba, a szorzó matematikája.
const path = require('path');
const { boot, createRunner, parseNumber } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 29 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realGame = require(src('services/minesGame.js'));
  const realCard = require(src('services/minesCard.js'));

  // A körök megjegyzése (a próba így tudja, hol vannak a C4-ek), és gyors kártya-helyettesítő.
  const rounds = [];
  env.stubModule('services/minesGame.js', {
    ...realGame,
    createRound(args) {
      const round = realGame.createRound(args);
      rounds.push(round);
      return round;
    },
  });
  const cards = { calls: [] };
  env.stubModule('services/minesCard.js', {
    ...realCard,
    async renderMinesCard(view) {
      cards.calls.push(view);
      return Buffer.from('kamu-png');
    },
  });
  const game = env.load('aknamezo');

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const statusOf = (message) => altOf(message).split(' | ')[1] ?? null;
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };
  const tile = (cell) => (button) => button.customId.endsWith(`:c:${cell}`);
  const safeCells = (round) => [...Array(25).keys()].filter((cell) => !round.bombCells.has(cell) && !round.revealed.has(cell));
  const bombCell = (round) => [...round.bombCells][0];
  const expectedPayout = (stake, picks, bombs) => realGame.payoutFor(stake, realGame.payoutMultiplier(picks, bombs));

  async function start(user, stake, bombs) {
    const before = rounds.length;
    const command = world.command(game, user, bombs == null ? { kredit: stake } : { kredit: stake, bombak: bombs });
    await env.advance(500);
    return { command, message: command.replyMessage, round: rounds[before] ?? null };
  }

  await section('MN1 sok kör: a levonás, a kiszállás és a C4 pontosan egyezik a kiírttal', async () => {
    let mismatches = 0;
    let wrongDisplay = 0;
    let busts = 0;
    let cashes = 0;
    for (let i = 0; i < 60; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Jatekos', 50_000);
      const stake = 100 + i * 211;
      const bombs = [1, 3, 5, 10, 24][i % 5];
      // eslint-disable-next-line no-await-in-loop
      const { message, round } = await start(user, stake, bombs);
      const picks = bombs === 24 ? 1 : 1 + (i % 4);
      let expected = 50_000 - stake;
      if (i % 3 === 0 && bombs !== 24) {
        // C4-re lép a második lépésben.
        world.click(user, message, tile(safeCells(round)[0]));
        // eslint-disable-next-line no-await-in-loop
        await env.advance(300);
        world.click(user, message, tile(bombCell(round)));
        // eslint-disable-next-line no-await-in-loop
        await env.until(() => /Bumm/.test(statusOf(message) ?? ''), { maxMs: 5000 });
        busts += 1;
      } else {
        for (let p = 0; p < picks; p += 1) {
          world.click(user, message, tile(safeCells(round)[0]));
          // eslint-disable-next-line no-await-in-loop
          await env.advance(300);
        }
        if (round.status === 'playing') {
          world.click(user, message, 'Kiszállás');
          // eslint-disable-next-line no-await-in-loop
          await env.advance(300);
        }
        // eslint-disable-next-line no-await-in-loop
        await env.until(() => /Kiszálltál/.test(statusOf(message) ?? ''), { maxMs: 5000 });
        expected += expectedPayout(stake, picks, bombs);
        cashes += 1;
      }
      // eslint-disable-next-line no-await-in-loop
      const actual = await env.balance(user);
      if (actual !== expected) mismatches += 1;
      if (parseNumber(fieldOf(message, 'Új egyenleg')) !== actual) wrongDisplay += 1;
      const tiles = message.buttons().filter((b) => b.customId.includes(':c:'));
      if (tiles.some((b) => !b.disabled)) wrongDisplay += 1;
    }
    check('60 körből minden egyenleg pontos (kiszállás és C4 is)', mismatches === 0, `${mismatches} eltérés`);
    check('a kártya a valódi új egyenleget mutatja, a kör végén nem marad nyomható mező', wrongDisplay === 0, `${wrongDisplay} hibás kiírás`);
    check('volt kiszállás és C4 is', busts > 5 && cashes > 5, `${cashes} kiszállás, ${busts} C4`);
  });

  await section('MN2 érvénytelen tét és fedezethiány: nincs levonás, nincs játék', async () => {
    const user = await env.user('Szegeny', 100);
    const tooMuch = world.command(game, user, { kredit: 500 });
    await env.advance(500);
    check('fedezet nélkül privát hibaüzenet', tooMuch.replyMessage?.ephemeral && /Nincs elég egyenleged/.test(tooMuch.replyMessage.text()), tooMuch.replyMessage?.text());
    const overMax = world.command(game, user, { kredit: 30_000 });
    await env.advance(500);
    check('a maximum feletti tét elutasítva', /Érvénytelen tét/.test(overMax.replyMessage?.text() ?? ''), overMax.replyMessage?.text());
    check('az egyenleg érintetlen', (await env.balance(user)) === 100);
  });

  await section('MN3 dupla kattintás: a Kiszállás egyszer fizet, egy mező egyszer nyílik', async () => {
    let wrong = 0;
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Duplaklikk', 10_000);
      // eslint-disable-next-line no-await-in-loop
      const { message, round } = await start(user, 1000, 3);
      const first = safeCells(round)[0];
      world.click(user, message, tile(first));
      world.press(user, message, message.buttons().find(tile(first)).customId);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      if (round.revealed.size !== 1) wrong += 1;
      world.click(user, message, 'Kiszállás');
      world.click(user, message, 'Kiszállás');
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => /Kiszálltál/.test(statusOf(message) ?? ''), { maxMs: 5000 });
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== 10_000 - 1000 + expectedPayout(1000, 1, 3)) wrong += 1;
    }
    check('10 dupla kattintásból egyszer sem fizetett kétszer, és nem nyílt két mező', wrong === 0, `${wrong} hiba`);
  });

  await section('MN4 lejárat: lépés nélkül visszajár a tét, lépés után a bot kiszáll a nyereménnyel', async () => {
    const idle = await env.user('Elalszik', 5000);
    const first = await start(idle, 2000, 3);
    await env.advance(61_000);
    await env.advance(1000);
    check('lépés nélkül a tét visszajárt', (await env.balance(idle)) === 5000, `egyenleg: ${await env.balance(idle)}`);
    check('„Lejárt, a tét visszajárt” állapot, nyomható gomb nélkül',
      /visszajárt/.test(statusOf(first.message) ?? '') && first.message.activeButtons().length === 0, altOf(first.message));

    const sleeper = await env.user('Felig', 5000);
    const second = await start(sleeper, 2000, 5);
    world.click(sleeper, second.message, tile(safeCells(second.round)[0]));
    await env.advance(500);
    world.click(sleeper, second.message, tile(safeCells(second.round)[0]));
    await env.advance(61_000);
    await env.advance(1000);
    check('két lépés után lejárva a nyeremény jóváírva', (await env.balance(sleeper)) === 5000 - 2000 + expectedPayout(2000, 2, 5),
      `egyenleg: ${await env.balance(sleeper)}`);
    check('a kártyán „Kiszálltál”, gomb nélkül', /Kiszálltál/.test(statusOf(second.message) ?? '') && second.message.activeButtons().length === 0);
  });

  await section('MN5 más tag kattintása: nem lép, nem fizet ki, privát választ kap', async () => {
    const owner = await env.user('Gazda', 3000);
    const intruder = await env.user('Betolakodo', 3000);
    const { message, round } = await start(owner, 1000, 3);
    const press = world.click(intruder, message, tile(safeCells(round)[0]));
    await env.advance(1000);
    check('a betolakodó nem nyitott mezőt', round.revealed.size === 0);
    check('a betolakodó privát üzenetet kapott', press.replyMessage?.ephemeral && /nem a te aknameződ/.test(press.replyMessage.text()), press.replyMessage?.text());
    check('az egyenlegek: csak a gazda tétje vonódott le', (await env.balance(owner)) === 2000 && (await env.balance(intruder)) === 3000);
    world.click(owner, message, tile(bombCell(round)));
    await env.advance(1000);
  });

  await section('MN6 egyszerre egy játék; a kör végén indítható új', async () => {
    const user = await env.user('Sietos', 10_000);
    const first = await start(user, 500, 3);
    const second = world.command(game, user, { kredit: 500 });
    await env.advance(500);
    check('futó kör mellett a második elutasítva, levonás nélkül',
      second.replyMessage?.ephemeral && /Már fut egy aknameződ/.test(second.replyMessage.text()) && (await env.balance(user)) === 9500);
    world.click(user, first.message, tile(bombCell(first.round)));
    await env.advance(1000);
    const third = await start(user, 500, 3);
    check('a C4 után új aknamező indítható', third.message && !third.message.ephemeral && (await env.balance(user)) === 9000);
    world.click(user, third.message, tile(bombCell(third.round)));
    await env.advance(1000);
  });

  await section('MN7 „Újra”: újra levonja a tétet, új mezővel; fedezet nélkül nem indul', async () => {
    const user = await env.user('Ujrazo', 1500);
    const { message, round } = await start(user, 1000, 3);
    world.click(user, message, tile(bombCell(round)));
    await env.advance(1000);
    const before = rounds.length;
    const press = world.click(user, message, 'Újra');
    await env.advance(1000);
    check('fedezet nélkül az Újra nem indít kört', rounds.length === before && (await env.balance(user)) === 500
      && /Nincs elég egyenleged/.test(press.followUps[0]?.text() ?? ''), press.followUps[0]?.text());

    const rich = await env.user('Gazdag', 10_000);
    const game2 = await start(rich, 1000, 3);
    world.click(rich, game2.message, tile(bombCell(game2.round)));
    await env.advance(1000);
    world.click(rich, game2.message, 'Újra');
    await env.advance(1000);
    const again = rounds[rounds.length - 1];
    check('az Újra új kört indított, és újra levonta a tétet',
      again !== game2.round && again.status === 'playing' && (await env.balance(rich)) === 8000 && /Játékban/.test(statusOf(game2.message) ?? ''));
    world.click(rich, game2.message, tile(safeCells(again)[0]));
    await env.advance(500);
    world.click(rich, game2.message, 'Kiszállás');
    await env.advance(1000);
    check('az új kör kiszállása is pontos', (await env.balance(rich)) === 8000 + expectedPayout(1000, 1, 3));
  });

  await section('MN8 véletlen mező és a legnagyobb szorzó', async () => {
    const user = await env.user('Szerencse', 10_000);
    const { message, round } = await start(user, 1000, 3);
    world.click(user, message, 'Véletlen mező');
    await env.advance(1000);
    check('a Véletlen mező egy mezőt nyitott (vagy C4-re lépett)', round.revealed.size === 1 || round.status === 'busted');
    if (round.status === 'playing') {
      world.click(user, message, 'Kiszállás');
      await env.advance(1000);
    }

    process.env.MINES_MAX_MULTIPLIER = '2';
    const capped = await env.user('Plafon', 10_000);
    const g = await start(capped, 1000, 10);
    world.click(capped, g.message, tile(safeCells(g.round)[0]));
    await env.advance(500);
    if (g.round.status === 'playing') {
      world.click(capped, g.message, tile(safeCells(g.round)[0]));
      await env.advance(500);
    }
    await env.until(() => /Kiszálltál/.test(statusOf(g.message) ?? ''), { maxMs: 5000 });
    delete process.env.MINES_MAX_MULTIPLIER;
    check('a legnagyobb szorzónál (2×) a bot magától kiszállt, pontosan 2× tétet fizetve',
      (await env.balance(capped)) === 10_000 - 1000 + 2000 && /legnagyobb szorzót/.test(g.message.text()), `${await env.balance(capped)} / ${g.message.text()}`);

    const allIn = await env.user('Mindent', 10_000);
    const h = await start(allIn, 1000, 24);
    world.click(allIn, h.message, tile(safeCells(h.round)[0]));
    await env.until(() => /Kiszálltál/.test(statusOf(h.message) ?? ''), { maxMs: 5000 });
    check('24 C4-nél az egyetlen biztonságos mező után automatikus kiszállás (24×)',
      (await env.balance(allIn)) === 10_000 - 1000 + expectedPayout(1000, 1, 24) && expectedPayout(1000, 1, 24) === 24_000);
  });

  await section('MN9 jóváírási hiba: becsületes hibaüzenet és napló', async () => {
    expectConsole(/Aknamező: nem sikerült jóváírni/);
    const user = await env.user('Peches', 5000);
    const { message, round } = await start(user, 1000, 3);
    world.click(user, message, tile(safeCells(round)[0]));
    await env.advance(500);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    world.click(user, message, 'Kiszállás');
    await env.advance(3000);
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(message.text()), message.text());
    check('a hiba a naplóba is bekerül', env.consoleLines.some((line) => /Aknamező: nem sikerült jóváírni/.test(line.text)));
  });

  await section('MN10 elbukó Discord-szerkesztés: a nyeremény akkor is jóváíródik', async () => {
    expectConsole(/Aknamező:/);
    const user = await env.user('Halozat', 5000);
    const { message, round } = await start(user, 1000, 3);
    world.click(user, message, tile(safeCells(round)[0]));
    await env.advance(500);
    world.failApi('edit', { times: 1 });
    world.click(user, message, 'Kiszállás');
    await env.advance(3000);
    check('a nyeremény jóváírva a hibás szerkesztés ellenére', (await env.balance(user)) === 5000 - 1000 + expectedPayout(1000, 1, 3));
  });

  await section('MN11 a szorzó matematikája: minden pillanatban 1 − házelőny a várható visszatérítés', async () => {
    let wrong = 0;
    for (let bombs = 1; bombs <= 24; bombs += 1) {
      for (let picks = 1; picks <= 25 - bombs; picks += 1) {
        let survive = 1;
        for (let i = 0; i < picks; i += 1) survive *= (25 - bombs - i) / (25 - i);
        const multiplier = realGame.payoutMultiplier(picks, bombs, { max: Infinity });
        if (Math.abs(multiplier * survive - 0.96) > 1e-9) wrong += 1;
      }
    }
    check('minden bombaszámra és lépésszámra a szorzó × túlélési esély = 0,96', wrong === 0, `${wrong} eltérés`);
    const placements = new Set();
    for (let i = 0; i < 200; i += 1) placements.add([...realGame.placeBombs(3)].sort((a, b) => a - b).join(','));
    check('a C4-ek helye körről körre változik', placements.size > 150, `${placements.size} különböző`);
  });

  await section('MN12 a valódi kártya kirajzolódik minden állapotban', async () => {
    const views = [
      { status: 'playing', stake: 5000, bombs: 3, picks: 0, multiplier: 1, next: 1.09, payout: 0, name: 'Próba' },
      { status: 'playing', stake: 5000, bombs: 3, picks: 4, multiplier: 1.81, next: 2.32, payout: 9050 },
      { status: 'cashed', reason: 'cashout', stake: 25_000, bombs: 3, picks: 6, multiplier: 3.02, payout: 75_500, balance: 1_264_138 },
      { status: 'busted', stake: 5000, bombs: 5, picks: 2, multiplier: 1.53, payout: 0, balance: 249_138 },
      { status: 'refunded', stake: 5000, bombs: 5, picks: 0, multiplier: 1, payout: 0, balance: 10_000 },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderMinesCard(view);
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind az öt állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
