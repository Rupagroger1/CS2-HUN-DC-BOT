// /blackjack: egyszemélyes (a bot ellen) és párbaj mód – tétek, duplázás, osztás, időkorlát, hibák, pénzmegmaradás.
const { boot, createRunner, parseNumber } = require('./harness.js');

const WIN = 2.05;
const NATURAL = 2.5;

(async () => {
  const env = await boot({ seed: 21 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const blackjack = env.load('blackjack');
  const bot = world.client.user;

  const RUNNING_TITLES = new Set(['Blackjack', 'Blackjack – osztott kéz']);
  const settled = (message) => message && !RUNNING_TITLES.has(message.title()) && !/A kör végén frissül/.test(message.text());
  const payoutOf = (message) => {
    const text = message.field('Kifizetés') ?? '';
    if (/Nincs kifizetés/.test(text)) return 0;
    return parseNumber(text);
  };
  const activeValue = (message) => {
    const fields = message.embeds[0]?.fields ?? [];
    const field = fields.find((f) => f.name.includes('▶')) ?? fields.find((f) => f.name.startsWith('Te ('));
    return field ? parseNumber(field.name.replace(/^\d+\. kéz/, '')) : null;
  };

  function startSingle(user, stake) {
    return world.command(blackjack, user, { ellenfel: bot, kredit: stake });
  }

  // Egy teljes kör egyszerű stratégiával; visszaadja az üzenetet és a ténylegesen feltett összeget.
  async function playSingle(user, stake, { allowSplit = true, allowDouble = true } = {}) {
    const command = startSingle(user, stake);
    await env.advance(500);
    const message = command.replyMessage;
    let staked = stake;
    for (let step = 0; step < 15 && message && message.activeButtons().length; step += 1) {
      const labels = message.activeButtons().map((b) => b.label);
      const value = activeValue(message);
      let action = value >= 17 ? 'Megállok' : 'Húzok';
      if (allowSplit && labels.includes('Osztok') && Math.random() < 0.7) action = 'Osztok';
      else if (allowDouble && labels.includes('Duplázok') && value >= 9 && value <= 11) action = 'Duplázok';
      if (action === 'Osztok' || action === 'Duplázok') staked += stake;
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
      if (staked > stake * 1.5 && /2 kéz/.test(message.text())) splits += 1;
      else if (staked > stake) doubles += 1;
      if (/természetes|Blackjack!/.test(message.title())) naturals += 1;
      if (!/2 kéz/.test(message.text())) {
        // Egy kéznél a kifizetés a szabály szerinti: nyerés 2,05×, természetes 21 2,5×, döntetlen a tét.
        const title = message.title();
        const expectedPayout = /Természetes 21/.test(title) ? Math.floor(stake * NATURAL)
          : /^Push/.test(title) ? staked
            : /^Nyertél/.test(title) ? Math.floor(staked * WIN) : 0;
        if (payoutOf(message) !== expectedPayout) wrongPayout += 1;
      }
      // eslint-disable-next-line no-await-in-loop
      const balance = await env.balance(user);
      if (balance !== 50_000 - staked + payoutOf(message)) wrongBalance += 1;
      if (parseNumber(message.field('Új egyenleg')) !== balance || message.activeButtons().length) wrongDisplay += 1;
    }
    check(`${rounds} körből mind lezárult`, unsettled === 0, `${unsettled} félbemaradt`);
    check('az egyenleg = kezdő − feltett tét + kiírt kifizetés', wrongBalance === 0, `${wrongBalance} eltérés`);
    check('a kifizetés a szabály szerinti (2,05× / 2,5× / tét vissza / 0)', wrongPayout === 0, `${wrongPayout} eltérés`);
    check('a végeredmény a valódi egyenleget mutatja, gomb nélkül', wrongDisplay === 0, `${wrongDisplay} hibás kiírás`);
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
    const huge = startSingle(rich, 500_000);
    await env.advance(500);
    check('a kaszinó maximális tétje (25 000) a blackjackre is vonatkozik', (await env.balance(rich)) === 1_000_000 && /Érvénytelen tét/.test(huge.replyMessage?.text() ?? ''), huge.replyMessage?.text());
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
      if (/Nyertél|Push/.test(message.title())) {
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
      check('„Lejárt az idő” magyarázat a végeredményen', /Lejárt az idő/.test(command.replyMessage.text()), command.replyMessage.text());
      return;
    }
    check('találtunk nem azonnal eldőlő kört', false);
  });

  // ---------- Párbaj ----------

  const pvpSettled = (message) => /párbaj vége|elutasítva|lejárt/.test(message?.title() ?? '');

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
      const currentName = message.field('Következő játékos');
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
