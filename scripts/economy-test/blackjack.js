// /blackjack: egyszemélyes (a bot ellen) és párbaj mód – tétek, duplázás, osztás (utána duplázás), Újra-gomb ugyanazon
// az asztalon, Tipp, időkorlát, hibák, pénzmegmaradás. A képrajzolót egy gyors helyettesítő váltja ki (a kép tartalma nem
// pénzügyi kérdés), az állapotot a kép alt-szövegéből olvassuk; a valódi rajzolót a BJ0 szakasz külön kipróbálja.
const path = require('path');
const { boot, createRunner, parseNumber } = require('./harness.js');

const WIN = 2.05;
const NATURAL = 2.5;

(async () => {
  const env = await boot({ seed: 21 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const realCard = require(path.join(__dirname, '..', '..', 'src', 'services', 'blackjackCard.js'));
  const renderer = { fail: 0, calls: 0, scenes: [] };
  env.stubModule('services/blackjackCard.js', {
    WIDTH: 1100,
    HEIGHT: 620,
    async renderBlackjackTable(scene) {
      renderer.calls += 1;
      renderer.scenes.push(scene);
      if (renderer.scenes.length > 50) renderer.scenes.shift();
      if (renderer.fail > 0) {
        renderer.fail -= 1;
        throw new Error('kamu rajzolási hiba');
      }
      return Buffer.from('kamu-png');
    },
  });
  const blackjack = env.load('blackjack');
  const bot = world.client.user;

  // Az asztal állapota a kép alt-szövegéből: „Blackjack | <állapot> | Te: 20 [...] | Osztó: 17 [...] | Tét: … |
  // Kifizetés: … | Egyenleg: …”. Ha a kép nem rajzolható, a szöveges tartalék embed mezőiből.
  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const partOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };
  const statusOf = (message) => altOf(message).split(' | ')[1] ?? message?.title() ?? '';
  const settled = (message) => {
    if (!message) return false;
    if (message.activeButtons().some((b) => b.label === 'Megállok')) return false;
    const payout = partOf(message, 'Kifizetés');
    if (payout !== null) return payout !== '–';
    const field = message.field('Kifizetés');
    return Boolean(field) && !/A kör végén frissül/.test(field);
  };
  const payoutOf = (message) => {
    const text = partOf(message, 'Kifizetés') ?? message.field('Kifizetés') ?? '';
    if (/HIBA|Nincs kifizetés|adminnak/.test(text)) return 0;
    return parseNumber(text);
  };
  const shownBalance = (message) => parseNumber(partOf(message, 'Egyenleg') ?? message.field('Új egyenleg'));
  const activeValue = (message) => {
    const alt = altOf(message);
    const split = /\d\. kéz ▶: (\d+)/.exec(alt);
    if (split) return Number(split[1]);
    const single = /Te: (\d+)/.exec(alt);
    return single ? Number(single[1]) : null;
  };
  const twoHands = (message) => /2 kéz/.test(altOf(message) || message.text());

  function startSingle(user, stake) {
    return world.command(blackjack, user, { ellenfel: bot, kredit: stake });
  }

  // Egy teljes kör egyszerű stratégiával; visszaadja az üzenetet és a ténylegesen feltett összeget.
  async function playSingle(user, stake, { allowSplit = true, allowDouble = true } = {}) {
    const command = startSingle(user, stake);
    await env.advance(500);
    const message = command.replyMessage;
    let staked = stake;
    for (let step = 0; step < 15 && message && message.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
      const labels = message.activeButtons().map((b) => b.label);
      const value = activeValue(message);
      let action = value >= 17 ? 'Megállok' : 'Húzok';
      if (allowSplit && labels.includes('Osztok') && Math.random() < 0.7) action = 'Osztok';
      else if (allowDouble && labels.includes('Duplázok') && value >= 9 && value <= 11) action = 'Duplázok';
      if (action === 'Osztok' || action === 'Duplázok') staked += stake;
      // Osztás után a duplázás is lehet; a duplázás tétje mindig az eredeti tét.
      world.click(user, message, action);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(700);
    }
    await env.until(() => settled(message), { maxMs: 60_000 });
    return { command, message, staked };
  }

  await section('BJ1 sok kör a bot ellen: az egyenleg mindig a kiírt kifizetésnek felel meg', async () => {
    let wrongBalance = 0;
    let wrongPayout = 0;
    let wrongDisplay = 0;
    let unsettled = 0;
    let splits = 0;
    let doubles = 0;
    let naturals = 0;
    const rounds = 120;
    for (let i = 0; i < rounds; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Kartyas', 50_000);
      const stake = 100 + i * 13;
      // eslint-disable-next-line no-await-in-loop
      const { message, staked } = await playSingle(user, stake);
      if (!settled(message)) { unsettled += 1; continue; }
      if (twoHands(message)) splits += 1;
      else if (staked > stake) doubles += 1;
      if (/természetes|Blackjack!/.test(statusOf(message))) naturals += 1;
      if (!twoHands(message)) {
        // Egy kéznél a kifizetés a szabály szerinti: nyerés 2,05×, természetes 21 2,5×, döntetlen a tét.
        const title = statusOf(message);
        const expectedPayout = /Természetes 21/.test(title) ? Math.floor(stake * NATURAL)
          : /^Push/.test(title) ? staked
            : /^Nyertél/.test(title) ? Math.floor(staked * WIN) : 0;
        if (payoutOf(message) !== expectedPayout) wrongPayout += 1;
      }
      // eslint-disable-next-line no-await-in-loop
      const balance = await env.balance(user);
      if (balance !== 50_000 - staked + payoutOf(message)) wrongBalance += 1;
      const next = message.activeButtons().map((b) => b.label);
      if (shownBalance(message) !== balance || next.includes('Megállok') || !next.some((label) => label.startsWith('Újra'))) wrongDisplay += 1;
    }
    check(`${rounds} körből mind lezárult`, unsettled === 0, `${unsettled} félbemaradt`);
    check('az egyenleg = kezdő − feltett tét + kiírt kifizetés', wrongBalance === 0, `${wrongBalance} eltérés`);
    check('a kifizetés a szabály szerinti (2,05× / 2,5× / tét vissza / 0)', wrongPayout === 0, `${wrongPayout} eltérés`);
    check('a végeredmény a valódi egyenleget mutatja, és Újra gombot kínál', wrongDisplay === 0, `${wrongDisplay} hibás kiírás`);
    check('a próba osztást, duplázást és természetes 21-et is lefedett', splits > 0 && doubles > 0 && naturals > 0, `osztás ${splits}, duplázás ${doubles}, természetes ${naturals}`);
  });

  await section('BJ2 dupla kattintás a Duplázokra és a Megállokra: egyszeri levonás, egyszeri kifizetés', async () => {
    let wrong = 0;
    let tested = 0;
    for (let i = 0; i < 40 && tested < 8; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Ketkezes', 10_000);
      const command = startSingle(user, 1000);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (!message.activeButtons().some((b) => b.label === 'Duplázok')) continue;
      tested += 1;
      const action = tested % 2 ? 'Duplázok' : 'Megállok';
      world.click(user, message, action);
      world.click(user, message, action);
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => settled(message), { maxMs: 10_000 });
      const staked = action === 'Duplázok' ? 2000 : 1000;
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== 10_000 - staked + payoutOf(message)) wrong += 1;
    }
    check('legalább 8 kör kipróbálva', tested >= 8, `${tested}`);
    check('dupla kattintásnál sem volt dupla levonás vagy kifizetés', wrong === 0, `${wrong} hibás kör`);
  });

  await section('BJ3 érvénytelen tét és fedezethiány: nincs levonás', async () => {
    const poor = await env.user('Ures', 50);
    const command = startSingle(poor, 100);
    await env.advance(500);
    check('fedezethiánynál privát hibaüzenet', command.replyMessage?.ephemeral === true, command.replyMessage?.text());
    check('az egyenleg érintetlen', (await env.balance(poor)) === 50);
    const rich = await env.user('Gazdag', 1_000_000);
    const huge = startSingle(rich, 100_001);
    await env.advance(500);
    check('a blackjack maximális tétje 100 000: efölött elutasítva', (await env.balance(rich)) === 1_000_000 && /maximum 100[\s  ]?000/.test(huge.replyMessage?.text() ?? ''), huge.replyMessage?.text());
    const top = startSingle(rich, 100_000);
    await env.advance(500);
    const topMessage = top.replyMessage;
    check('pontosan 100 000 kredit tét elfogadva, le is vonódik', !topMessage?.ephemeral && (await env.balance(rich)) === 900_000, topMessage?.text());
    for (let step = 0; step < 10 && topMessage?.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
      world.click(rich, topMessage, 'Megállok');
      await env.advance(1000); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => settled(topMessage), { maxMs: 30_000 });
    check('a 100 000-es kör pontosan elszámolódik', (await env.balance(rich)) === 900_000 + payoutOf(topMessage), `egyenleg: ${await env.balance(rich)}`);
    check('100 000-es tétnél a 2× tét gomb nem lép a maximum fölé', topMessage.buttons().find((b) => b.label === '2× tét')?.disabled === true);
  });

  await section('BJ4 a játékos nem lép 45 másodpercig: a kör eredménnyel zárul, a tét nem tűnik el szó nélkül', async () => {
    let silent = 0;
    let wrong = 0;
    let tested = 0;
    for (let i = 0; i < 20 && tested < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Elkoszon', 5000);
      const command = startSingle(user, 500);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (settled(message)) continue; // természetes 21: azonnal eldőlt
      tested += 1;
      // eslint-disable-next-line no-await-in-loop
      await env.advance(50_000);
      if (!settled(message)) { silent += 1; continue; }
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== 5000 - 500 + payoutOf(message)) wrong += 1;
    }
    check('a lejárt kör kiírja az eredményt (nem marad félkész kártya)', silent === 0, `${silent}/${tested} kör eredmény nélkül maradt`);
    check('a lejárt kör egyenlege a kiírt eredménynek felel meg', wrong === 0, `${wrong} eltérés`);
  });

  await section('BJ5 Megállok az utolsó pillanatban (lassú Discord mellett): a tét nem veszhet el', async () => {
    let lost = 0;
    let tested = 0;
    for (let i = 0; i < 20 && tested < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Utolso', 5000);
      const command = startSingle(user, 500);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (settled(message)) continue;
      tested += 1;
      // eslint-disable-next-line no-await-in-loop
      await env.advance(44_700 - 500);
      world.api.latencyMs = 400;
      world.click(user, message, 'Megállok');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(10_000);
      world.api.latencyMs = 0;
      // eslint-disable-next-line no-await-in-loop
      if (!settled(message) || (await env.balance(user)) !== 5000 - 500 + payoutOf(message)) lost += 1;
    }
    check('a határidő előtt megnyomott Megállok mindig lezárja a kört', lost === 0, `${lost}/${tested} kör tétje eltűnt`);
  });

  await section('BJ6 lassú adatbázis induláskor: a levont tét nem veszhet el', async () => {
    expectConsole(/Blackjack:/);
    const user = await env.user('Varakozo', 5000);
    env.db.latencyMs = 900;
    const command = startSingle(user, 500);
    await env.advance(30_000);
    env.db.latencyMs = 0;
    const message = command.replyMessage;
    if (message && !message.ephemeral) {
      // A kör elindult: játsszuk végig.
      for (let step = 0; step < 10 && message.activeButtons().length; step += 1) {
        world.click(user, message, 'Megállok');
        // eslint-disable-next-line no-await-in-loop
        await env.advance(1000);
      }
      await env.until(() => settled(message), { maxMs: 60_000 });
      check('a kör lezárult, az egyenleg a kiírt eredménynek felel meg', settled(message) && (await env.balance(user)) === 5000 - 500 + payoutOf(message));
    } else {
      check('ha a kör nem indulhatott el, a tét visszajár', (await env.balance(user)) === 5000, `egyenleg: ${await env.balance(user)}`);
    }
  });

  await section('BJ7 a nyeremény jóváírása elbukik: becsületes hibaüzenet', async () => {
    expectConsole(/Blackjack: nem sikerült jóváírni/);
    let shown = 0;
    let tested = 0;
    for (let i = 0; i < 40 && tested < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Hibas', 5000);
      const command = startSingle(user, 500);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (settled(message)) continue;
      env.db.fail({ match: /credit_balance = credit_balance \+/, times: 3 });
      world.click(user, message, 'Megállok');
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => settled(message), { maxMs: 10_000 });
      env.db.clearFaults();
      if (/Nyertél|Push/.test(statusOf(message))) {
        tested += 1;
        if (/jelezd egy adminnak/.test(message.text())) shown += 1;
      }
    }
    check('a nyerő/döntetlen körök mind jelezték a jóváírási hibát', tested > 0 && shown === tested, `${shown}/${tested}`);
  });

  await section('BJ8 egy elbukó Discord-szerkesztés játék közben: nincs kezeletlen hiba, a kör befejezhető', async () => {
    expectConsole(/Blackjack:/);
    let finished = 0;
    let tested = 0;
    for (let i = 0; i < 30 && tested < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Akadozo', 5000);
      const command = startSingle(user, 500);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (settled(message) || activeValue(message) > 11) continue;
      tested += 1;
      world.failApi('edit', { times: 1 });
      world.click(user, message, 'Húzok');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(1000);
      for (let step = 0; step < 10 && message.activeButtons().length && !settled(message); step += 1) {
        world.click(user, message, 'Megállok');
        // eslint-disable-next-line no-await-in-loop
        await env.advance(1000);
      }
      // eslint-disable-next-line no-await-in-loop
      await env.until(() => settled(message), { maxMs: 60_000 });
      // eslint-disable-next-line no-await-in-loop
      if (settled(message) && (await env.balance(user)) === 5000 - 500 + payoutOf(message)) finished += 1;
    }
    check('a kör minden esetben pontos egyenleggel zárult', tested > 0 && finished === tested, `${finished}/${tested}`);
  });

  await section('BJ9 Duplázok a lejárat pillanatában: a duplázott tét is elszámolódik', async () => {
    let wrong = 0;
    let tested = 0;
    for (let i = 0; i < 30 && tested < 4; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const user = await env.user('Hataron', 5000);
      const command = startSingle(user, 500);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(500);
      const message = command.replyMessage;
      if (settled(message) || !message.activeButtons().some((b) => b.label === 'Duplázok')) continue;
      tested += 1;
      // eslint-disable-next-line no-await-in-loop
      await env.advance(44_800 - 500);
      env.db.latencyMs = 150;
      world.click(user, message, 'Duplázok');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(10_000);
      env.db.latencyMs = 0;
      // eslint-disable-next-line no-await-in-loop
      const balance = await env.balance(user);
      if (!settled(message) || balance !== 5000 - 1000 + payoutOf(message)) wrong += 1;
    }
    check('legalább 3 kör kipróbálva', tested >= 3, `${tested}`);
    check('a duplázott tét mindig a kiírt eredmény szerint számolódott el', wrong === 0, `${wrong}/${tested}`);
  });

  await section('BJ10 a lejárt kör kiírja, hogy a bot megállt a játékos helyett', async () => {
    for (let i = 0; i < 10; i += 1) {
      const user = await env.user('Tetlen', 5000); // eslint-disable-line no-await-in-loop
      const command = startSingle(user, 300);
      await env.advance(500); // eslint-disable-line no-await-in-loop
      if (settled(command.replyMessage)) continue;
      await env.advance(46_000); // eslint-disable-line no-await-in-loop
      // Az osztó lapjai még fordulhatnak (animáció): a végeredményt várjuk meg.
      await env.until(() => settled(command.replyMessage), { maxMs: 10_000 }); // eslint-disable-line no-await-in-loop
      check('„Lejárt az idő” magyarázat a végeredményen', /Lejárt az idő/.test(command.replyMessage.text()), command.replyMessage.text());
      return;
    }
    check('találtunk nem azonnal eldőlő kört', false);
  });


  await section('BJ11 Újra ugyanazon az asztalon: 40 kör egy üzeneten, tétváltással, pontos elszámolással', async () => {
    const user = await env.user('Torzsvendeg', 200_000);
    const { message } = await playSingle(user, 1000);
    let expected = 200_000;
    // Az első kör: a playSingle a tényleges tétet adja vissza, de itt az egyenlegből indulunk.
    expected = await env.balance(user);
    let wrong = 0;
    let rounds = 1;
    let stake = 1000;
    for (let i = 0; i < 40; i += 1) {
      if (i === 10) { world.click(user, message, '2× tét'); await env.advance(300); stake *= 2; } // eslint-disable-line no-await-in-loop
      if (i === 20) { world.click(user, message, '½ tét'); await env.advance(300); stake = Math.floor(stake / 2); } // eslint-disable-line no-await-in-loop
      const again = message.activeButtons().find((b) => b.label.startsWith('Újra'));
      if (!again || parseNumber(again.label) !== stake) { wrong += 1; break; }
      world.click(user, message, again.customId);
      await env.advance(500); // eslint-disable-line no-await-in-loop
      let staked = stake;
      for (let step = 0; step < 15 && message.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
        const labels = message.activeButtons().map((b) => b.label);
        const value = activeValue(message);
        let action = value >= 17 ? 'Megállok' : 'Húzok';
        if (labels.includes('Osztok')) action = 'Osztok';
        else if (labels.includes('Duplázok') && value >= 9 && value <= 11) action = 'Duplázok';
        if (action === 'Osztok' || action === 'Duplázok') staked += stake;
        world.click(user, message, action);
        await env.advance(700); // eslint-disable-line no-await-in-loop
      }
      await env.until(() => settled(message) && message.activeButtons().some((b) => b.label.startsWith('Újra')), { maxMs: 60_000 }); // eslint-disable-line no-await-in-loop
      expected = expected - staked + payoutOf(message);
      rounds += 1;
      const balance = await env.balance(user); // eslint-disable-line no-await-in-loop
      if (balance !== expected || shownBalance(message) !== balance) wrong += 1;
    }
    check(`${rounds} kör ugyanazon az üzeneten, mind pontos`, wrong === 0 && rounds === 41, `${wrong} eltérés, ${rounds} kör`);
    check('a munkamenet körszámlálója a képen is látszik', renderer.scenes.at(-1)?.info?.startsWith('41. kör'), renderer.scenes.at(-1)?.info);
    world.click(user, message, 'Kész');
    await env.advance(500);
    check('Kész után nem marad gomb', message.activeButtons().length === 0);
  });

  await section('BJ12 Újra fedezet nélkül: privát hibaüzenet, nincs levonás, nincs új kör', async () => {
    const user = await env.user('Elfogyott', 3000);
    const { message } = await playSingle(user, 1000, { allowSplit: false, allowDouble: false });
    await env.setBalance(user, 200);
    const press = world.click(user, message, (b) => b.label.startsWith('Újra'));
    await env.advance(2000);
    check('privát „Nincs elég egyenleged” üzenet', /Nincs elég egyenleged/.test(press.followUps.map((m) => m.text()).join('\n')), press.followUps.map((m) => m.text()).join(' | '));
    check('az egyenleg érintetlen', (await env.balance(user)) === 200);
    check('nem indult új kör, az Újra gomb letiltva', !message.activeButtons().some((b) => b.label === 'Megállok')
      && message.buttons().find((b) => b.label.startsWith('Újra'))?.disabled === true);
  });

  await section('BJ13 osztás után duplázás: kezenként a saját tét, pontos elszámolás', async () => {
    let tested = 0;
    let wrong = 0;
    for (let i = 0; i < 400 && tested < 4; i += 1) {
      const user = await env.user('Osztoduplazo', 20_000); // eslint-disable-line no-await-in-loop
      const command = startSingle(user, 1000);
      await env.advance(500); // eslint-disable-line no-await-in-loop
      const message = command.replyMessage;
      if (settled(message) || !message.activeButtons().some((b) => b.label === 'Osztok')) {
        if (!settled(message)) { world.click(user, message, 'Megállok'); await env.until(() => settled(message)); } // eslint-disable-line no-await-in-loop
        continue;
      }
      world.click(user, message, 'Osztok');
      await env.advance(700); // eslint-disable-line no-await-in-loop
      if (!message.activeButtons().some((b) => b.label === 'Duplázok')) { // pl. 21 lett az első kéz
        for (let step = 0; step < 10 && message.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
          world.click(user, message, 'Megállok');
          await env.advance(700); // eslint-disable-line no-await-in-loop
        }
        await env.until(() => settled(message)); // eslint-disable-line no-await-in-loop
        continue;
      }
      tested += 1;
      world.click(user, message, 'Duplázok');
      await env.advance(700); // eslint-disable-line no-await-in-loop
      for (let step = 0; step < 10 && message.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
        world.click(user, message, 'Megállok');
        await env.advance(700); // eslint-disable-line no-await-in-loop
      }
      await env.until(() => settled(message), { maxMs: 30_000 }); // eslint-disable-line no-await-in-loop
      const balance = await env.balance(user); // eslint-disable-line no-await-in-loop
      if (!twoHands(message) || partOf(message, 'Tét') === null || parseNumber(partOf(message, 'Tét')) !== 3000
        || balance !== 20_000 - 3000 + payoutOf(message)) wrong += 1;
    }
    check('legalább 2 osztás utáni duplázás kipróbálva', tested >= 2, `${tested}`);
    check('a tét 3× (két kéz, az egyik duplázva), az egyenleg a kiírt kifizetés szerint', wrong === 0, `${wrong}/${tested}`);
  });

  await section('BJ14 Tipp és Szabályok: csak a játékosnak látszik, pénzt nem mozgat; idegen nem nyúlhat az asztalhoz', async () => {
    const user = await env.user('Tanulo', 5000);
    const stranger = await env.user('Kibic', 5000);
    let message = null;
    for (let i = 0; i < 20; i += 1) {
      const command = startSingle(user, 500);
      await env.advance(500); // eslint-disable-line no-await-in-loop
      if (!settled(command.replyMessage)) { message = command.replyMessage; break; }
    }
    const before = await env.balance(user);
    const tip = world.click(user, message, 'Tipp');
    await env.advance(500);
    const tipText = tip.replyMessage?.text() ?? '';
    check('a Tipp privát javaslatot ad', tip.replyMessage?.ephemeral === true && /Tipp: (Húzz|Állj meg|Duplázz|Oszd szét)!/.test(tipText), tipText);
    const strangerClick = world.click(stranger, message, 'Húzok');
    await env.advance(500);
    check('idegen kattintása elutasítva', /nem a te asztalod/.test(strangerClick.replyMessage?.text() ?? '') && strangerClick.replyMessage?.ephemeral === true);
    check('se a Tipp, se az idegen nem mozgatott pénzt', (await env.balance(user)) === before && (await env.balance(stranger)) === 5000);
    world.click(user, message, 'Megállok');
    await env.until(() => settled(message));
    const rules = world.click(user, message, 'Szabályok');
    await env.advance(500);
    check('a Szabályok privát embedben a valódi szorzókkal', rules.replyMessage?.ephemeral === true && /2,5×/.test(rules.replyMessage.text()) && /2,05×/.test(rules.replyMessage.text()), rules.replyMessage?.text());

    const { recommendAction } = blackjack._internal;
    const c = (label) => ({ label, suit: '♠', value: label === 'A' ? 11 : (['J', 'Q', 'K'].includes(label) ? 10 : Number(label)) });
    const both = { canDouble: true, canSplit: true };
    const cases = [
      [['6', '5'], '6', both, 'double', 'kemény 11 a 6 ellen: duplázás'],
      [['10', '6'], '10', both, 'hit', 'kemény 16 a 10 ellen: húzás'],
      [['10', '2'], '4', both, 'stand', 'kemény 12 a 4 ellen: megállás'],
      [['A', 'A'], '10', both, 'split', 'ász-pár: osztás'],
      [['8', '8'], 'A', both, 'split', '8-as pár: osztás'],
      [['10', 'K'], '6', both, 'stand', '20 (tízes pár): nem osztunk'],
      [['A', '7'], '9', both, 'hit', 'lágy 18 a 9 ellen: húzás'],
      [['A', '7'], '5', { canDouble: false, canSplit: false }, 'stand', 'lágy 18 az 5 ellen duplázás nélkül: megállás'],
      [['6', '5'], '6', { canDouble: false, canSplit: false }, 'hit', 'kemény 11, ha nem lehet duplázni: húzás'],
    ];
    const wrong = cases.filter(([cards, up, opts, expected]) => recommendAction(cards.map(c), c(up), opts) !== expected);
    check('az alapstratégia a jól ismert helyzetekben helyes', wrong.length === 0, wrong.map((w) => w[4]).join('; '));
  });

  await section('BJ15 a kép nem rajzolható: szöveges tartalék, a kör végigjátszható és pontos', async () => {
    expectConsole(/nem rajzolható/);
    let tested = 0;
    let wrong = 0;
    for (let i = 0; i < 20 && tested < 3; i += 1) {
      const user = await env.user('Rajzhibas', 5000); // eslint-disable-line no-await-in-loop
      renderer.fail = 100;
      const command = startSingle(user, 500);
      await env.advance(500); // eslint-disable-line no-await-in-loop
      const message = command.replyMessage;
      tested += 1;
      const embedOk = Boolean(message.field('Kifizetés')) && /^(Bot|Te) \(|Te \(/.test((message.embeds[0]?.fields ?? []).map((f) => f.name).join('\n').split('\n').find((n) => /^(Te|Bot) \(/.test(n)) ?? '');
      for (let step = 0; step < 10 && message.activeButtons().some((b) => b.label === 'Megállok'); step += 1) {
        world.click(user, message, 'Megállok');
        await env.advance(1000); // eslint-disable-line no-await-in-loop
      }
      await env.until(() => settled(message), { maxMs: 30_000 }); // eslint-disable-line no-await-in-loop
      if (!embedOk || !settled(message) || (await env.balance(user)) !== 5000 - 500 + payoutOf(message)) wrong += 1; // eslint-disable-line no-await-in-loop
    }
    renderer.fail = 0;
    check('a tartalék embeddel is minden kör pontos', wrong === 0, `${wrong}/${tested}`);
  });

  await section('BJ0 a valódi asztal-rajzoló: minden állapotban érvényes PNG-t ad', async () => {
    const png = (buffer) => Buffer.isBuffer(buffer) && buffer.subarray(1, 4).toString() === 'PNG' && buffer.length > 20_000;
    const scenes = renderer.scenes.slice(-12);
    let bad = 0;
    for (const scene of scenes) {
      if (!png(await realCard.renderBlackjackTable(scene))) bad += 1; // eslint-disable-line no-await-in-loop
    }
    check(`${scenes.length} valódi jelenet (játék, osztó, végeredmény, osztott kéz) kirajzolva`, scenes.length >= 5 && bad === 0, `${bad} hibás`);
  });

  // ---------- Párbaj ----------

  const pvpSettled = (message) => /párbaj vége|elutasítva|lejárt|meghiúsult/.test(message?.title() ?? '')
    || /Párbaj vége/.test(altOf(message));

  async function challenge(challenger, opponent, stake) {
    const command = world.command(blackjack, challenger, { ellenfel: opponent, kredit: stake });
    await env.advance(500);
    return command;
  }

  async function playPvp(a, b, stake) {
    const command = await challenge(a, b, stake);
    const message = command.replyMessage;
    world.click(b, message, 'Elfogadom');
    await env.advance(800);
    for (let step = 0; step < 20 && !pvpSettled(message); step += 1) {
      // Aki soron van („Következő játékos”), az lép: véletlenszerűen húz vagy megáll.
      const currentName = partOf(message, 'Következő') ?? message.field('Következő játékos');
      const current = [a, b].find((u) => u.username === currentName) ?? a;
      const action = Math.random() < 0.45 ? 'Húzok' : 'Megállok';
      world.click(current, message, action);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(800);
    }
    await env.until(() => pvpSettled(message), { maxMs: 200_000, stepMs: 500 });
    return message;
  }

  await section('PV1 sok párbaj: a két játékos pénze együtt pontosan megmarad', async () => {
    let wrong = 0;
    let unsettled = 0;
    let errors = 0;
    const games = 40;
    for (let i = 0; i < games; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const a = await env.user('Kihivo', 20_000);
      // eslint-disable-next-line no-await-in-loop
      const b = await env.user('Kihivott', 20_000);
      const stake = 500 + i * 50;
      // eslint-disable-next-line no-await-in-loop
      const message = await playPvp(a, b, stake);
      if (!pvpSettled(message)) { unsettled += 1; continue; }
      // eslint-disable-next-line no-await-in-loop
      const [ba, bb] = [await env.balance(a), await env.balance(b)];
      if (ba + bb !== 40_000) wrong += 1;
      const allowed = [[20_000, 20_000], [20_000 + stake, 20_000 - stake], [20_000 - stake, 20_000 + stake]];
      if (!allowed.some(([x, y]) => x === ba && y === bb)) errors += 1;
    }
    check(`${games} párbajból mind lezárult`, unsettled === 0, `${unsettled} félbemaradt`);
    check('a két egyenleg összege mindig változatlan', wrong === 0, `${wrong} eltérés`);
    check('mindig pontosan a tétnyi összeg vándorolt (vagy döntetlen)', errors === 0, `${errors} hibás kör`);
  });

  await section('PV2 elutasítás, lejárat, idegen kattintás: a kihívó tétje visszajár', async () => {
    const a = await env.user('Elutasitott', 5000);
    const b = await env.user('Nemkoszi', 5000);
    const declined = await challenge(a, b, 1000);
    check('a kihívó tétje a kihíváskor levonódik', (await env.balance(a)) === 4000);
    const stranger = await env.user('Idegen', 5000);
    const strangerClick = world.click(stranger, declined.replyMessage, 'Elfogadom');
    await env.advance(800);
    check('idegen nem fogadhatja el', /Csak a kihívott/.test(strangerClick.replyMessage?.text() ?? '') && (await env.balance(stranger)) === 5000);
    world.click(a, declined.replyMessage, 'Elfogadom');
    await env.advance(800);
    check('a kihívó sem fogadhatja el a saját kihívását', (await env.balance(a)) === 4000 && !pvpSettled(declined.replyMessage));
    world.click(b, declined.replyMessage, 'Elutasítom');
    await env.advance(800);
    check('elutasítás után a tét visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000);

    const c = await env.user('Varatlan', 5000);
    const d = await env.user('Nemvalaszol', 5000);
    const expired = await challenge(c, d, 700);
    await env.advance(50_000);
    check('megválaszolatlan kihívás lejártakor a tét visszajár', (await env.balance(c)) === 5000 && /lejárt/.test(expired.replyMessage.title() ?? ''), expired.replyMessage.text());
  });

  await section('PV3 dupla kattintás az Elfogadomra, fedezet nélküli elfogadás', async () => {
    const a = await env.user('Duplakihivo', 5000);
    const b = await env.user('Duplaelfogado', 5000);
    const command = await challenge(a, b, 1000);
    world.click(b, command.replyMessage, 'Elfogadom');
    world.click(b, command.replyMessage, 'Elfogadom');
    await env.advance(1000);
    check('az elfogadó tétje egyszer vonódott le', (await env.balance(b)) === 4000, `egyenleg: ${await env.balance(b)}`);

    const c = await env.user('Kihivo', 5000);
    const poor = await env.user('Csorto', 300);
    const second = await challenge(c, poor, 1000);
    const accept = world.click(poor, second.replyMessage, 'Elfogadom');
    await env.advance(1000);
    check('fedezet nélküli elfogadásnál a kihívó tétje visszajár', (await env.balance(c)) === 5000 && (await env.balance(poor)) === 300);
    check('az elfogadó érthető üzenetet kap a hiányzó fedezetről', /Nincs elég egyenleged/.test(accept.followUps.map((m) => m.text()).join('\n')), accept.followUps.map((m) => m.text()).join(' | '));
    check('a nyilvános üzenet is jelzi, hogy a párbaj nem indult el', /meghiúsult/.test(second.replyMessage.title() ?? ''), second.replyMessage.text());
  });

  await section('PV4 párbaj közben elfogy az idő: a soron lévő veszít, a pénz megmarad', async () => {
    const a = await env.user('Tetova', 5000);
    const b = await env.user('Varo', 5000);
    const command = await challenge(a, b, 1000);
    world.click(b, command.replyMessage, 'Elfogadom');
    await env.advance(1000);
    await env.advance(130_000);
    const message = command.replyMessage;
    check('a párbaj lezárult', pvpSettled(message), message.text());
    check('a két egyenleg összege változatlan', (await env.balance(a)) + (await env.balance(b)) === 10_000);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
