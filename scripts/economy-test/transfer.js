// /kredit-küldés: azonnali és megerősítéses küldés, napi fogadási limit, fedezethiány, párhuzamos küldés, hibák.
const { boot, createRunner, allTexts } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 41 });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const transfer = env.load('kredit-kuldes');

  const send = (from, to, amount, note) => world.command(transfer, from, { tag: to, osszeg: amount, ...(note ? { megjegyzes: note } : {}) });

  await section('TR1 kis összeg: azonnal megy, nyilvános kártya, DM a címzettnek', async () => {
    const a = await env.user('Kuldo', 5000);
    const b = await env.user('Cimzett', 100);
    const command = send(a, b, 1200, 'köszi   a   meccset');
    await env.advance(2000);
    check('a pénz átment', (await env.balance(a)) === 3800 && (await env.balance(b)) === 1300);
    check('nyilvános kártya a küldésről', command.replyMessage && !command.replyMessage.ephemeral && /1[\s  ]?200/.test(command.replyMessage.text()), command.replyMessage?.text());
    check('a kártyán nem látszik a küldő új egyenlege', !/3[\s  ]?800/.test(command.replyMessage.text()));
    check('a megjegyzés rendezve jelenik meg', /köszi a meccset/.test(command.replyMessage.text()));
    const dm = world.dms.find((entry) => entry.to === b.id);
    check('a címzett DM-et kapott az új egyenlegével', dm && /1[\s  ]?300/.test(dm.message.text()), dm?.message.text());
  });

  await section('TR2 nagy összeg: megerősítés kell (Küldés / Mégsem / lejárat)', async () => {
    const a = await env.user('Nagykuldo', 100_000);
    const b = await env.user('Nagycimzett', 0);
    const confirm = send(a, b, 20_000);
    await env.advance(1000);
    check('privát megerősítő kérdés, még nincs küldés', confirm.replyMessage.ephemeral && /Biztosan/.test(confirm.replyMessage.text()) && (await env.balance(a)) === 100_000);
    world.click(a, confirm.replyMessage, 'Küldés');
    await env.advance(2000);
    check('Küldés után átment', (await env.balance(a)) === 80_000 && (await env.balance(b)) === 20_000);
    check('nyilvános üzenet is ment', confirm.followUps.some((m) => !m.ephemeral && /20[\s  ]?000/.test(m.text())));

    const cancel = send(a, b, 15_000);
    await env.advance(1000);
    world.click(a, cancel.replyMessage, 'Mégsem');
    await env.advance(2000);
    check('Mégsem után nincs küldés', (await env.balance(a)) === 80_000 && /megszakítva/.test(cancel.replyMessage.text()));

    const expire = send(a, b, 15_000);
    await env.advance(31_000);
    check('lejárat után nincs küldés', (await env.balance(a)) === 80_000 && /lejárt/.test(expire.replyMessage.text()));
  });

  await section('TR3 dupla kattintás a Küldésre: egyszer megy át', async () => {
    const a = await env.user('Duplakuldo', 50_000);
    const b = await env.user('Duplacimzett', 0);
    const command = send(a, b, 12_000);
    await env.advance(1000);
    // A két kattintás egyszerre ér a botig (pl. mert az épp egy képet rajzolt, és a Discord-üzenetek összetorlódtak).
    world.click(a, command.replyMessage, 'Küldés');
    world.click(a, command.replyMessage, 'Küldés');
    await env.advance(3000);
    check('csak egyszer ment át', (await env.balance(a)) === 38_000 && (await env.balance(b)) === 12_000, `${await env.balance(a)} / ${await env.balance(b)}`);
  });

  await section('TR4 fedezethiány, saját maga, bot: semmi nem mozdul, érthető üzenet', async () => {
    const a = await env.user('Kevespenz', 500);
    const b = await env.user('Remenykedo', 0);
    const poor = send(a, b, 800);
    await env.advance(2000);
    check('fedezethiánynál nincs küldés', (await env.balance(a)) === 500 && (await env.balance(b)) === 0);
    check('érthető hibaüzenet', /Nincs elég/.test(allTexts(poor)), allTexts(poor));
    const self = send(a, a, 100);
    await env.advance(1000);
    check('saját magának nem küldhet', /Saját magadnak/.test(allTexts(self)) && (await env.balance(a)) === 500);
    const toBot = send(a, world.client.user, 100);
    await env.advance(1000);
    check('botnak nem küldhet', /Botoknak/.test(allTexts(toBot)) && (await env.balance(a)) === 500);
  });

  await section('TR5 napi fogadási limit (50 000): több küldőtől összesen, éjfélkor újraindul', async () => {
    const receiver = await env.user('Nepszeru', 0);
    const senders = [];
    for (let i = 0; i < 3; i += 1) senders.push(await env.user('Adakozo', 100_000)); // eslint-disable-line no-await-in-loop
    send(senders[0], receiver, 9_000);
    await env.advance(2000);
    send(senders[1], receiver, 9_999);
    await env.advance(2000);
    check('két küldés átment', (await env.balance(receiver)) === 18_999, `${await env.balance(receiver)}`);
    // 31 001 maradt a napi limitből: a 32 000-es nem fér bele.
    const third = send(senders[2], receiver, 32_000);
    await env.advance(1000);
    world.click(senders[2], third.replyMessage, 'Küldés');
    await env.advance(2000);
    check('a limit fölötti küldés elutasítva, a küldőnél marad a pénz', (await env.balance(senders[2])) === 100_000 && (await env.balance(receiver)) === 18_999);
    check('a hibaüzenet megmondja, mennyi küldhető még', /31[\s  ]?001/.test(allTexts(third)), allTexts(third));
    // Budapesti idő szerinti éjfél után újra fogadhat.
    const now = new Date(Date.now());
    const budapestHour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Budapest' }).format(now));
    await env.advance(((24 - budapestHour) * 60 + 1) * 60_000);
    const nextDay = send(senders[2], receiver, 32_000);
    await env.advance(1000);
    world.click(senders[2], nextDay.replyMessage, 'Küldés');
    await env.advance(2000);
    check('éjfél után a limit újraindul', (await env.balance(receiver)) === 50_999, `${await env.balance(receiver)}`);
  });

  await section('TR6 két megerősítés egyszerre, a pénz csak az egyikre elég', async () => {
    const a = await env.user('Ketfele', 15_000);
    const b = await env.user('Egyik', 0);
    const c = await env.user('Masik', 0);
    const toB = send(a, b, 10_000);
    const toC = send(a, c, 10_000);
    await env.advance(1500);
    world.click(a, toB.replyMessage, 'Küldés');
    world.click(a, toC.replyMessage, 'Küldés');
    await env.advance(3000);
    const [ba, bb, bc] = [await env.balance(a), await env.balance(b), await env.balance(c)];
    check('csak az egyik ment át', ba === 5_000 && bb + bc === 10_000, `${ba} / ${bb} / ${bc}`);
    check('a másik érthető hibát kapott', /Nincs elég/.test(allTexts(toB) + allTexts(toC)));
  });

  await section('TR7 adatbázis-hiba a küldés közepén: semmi nem vész el, a limit sem fogy', async () => {
    const a = await env.user('Hibakuldo', 5000);
    const b = await env.user('Hibacimzett', 0);
    // A címzett jóváírása (a tranzakció utolsó lépése) elbukik → az egész visszagörgetődik.
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 1 });
    send(a, b, 2000);
    await env.advance(2000);
    check('a küldő pénze megmaradt', (await env.balance(a)) === 5000 && (await env.balance(b)) === 0);
    const retry = send(a, b, 2000);
    await env.advance(2000);
    check('újrapróbálva átmegy', (await env.balance(a)) === 3000 && (await env.balance(b)) === 2000, allTexts(retry));
    const row = await env.db.raw.get('SELECT received_amount AS r FROM credit_transfer_daily_totals WHERE target_user_id = ?', b.id);
    check('a sikertelen próbálkozás nem fogyasztott a napi limitből', Number(row?.r) === 2000, JSON.stringify(row));
  });

  await section('TR8 sok véletlen küldés hat tag között: a pénz összege változatlan', async () => {
    const members = [];
    for (let i = 0; i < 6; i += 1) members.push(await env.user('Kor', 20_000)); // eslint-disable-line no-await-in-loop
    for (let i = 0; i < 80; i += 1) {
      const from = members[Math.floor(Math.random() * members.length)];
      let to = members[Math.floor(Math.random() * members.length)];
      if (to === from) to = members[(members.indexOf(from) + 1) % members.length];
      const amount = 1 + Math.floor(Math.random() * 12_000);
      const command = send(from, to, amount);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(800);
      if (command.replyMessage?.buttons().some((b) => b.label === 'Küldés')) world.click(from, command.replyMessage, 'Küldés');
      // eslint-disable-next-line no-await-in-loop
      await env.advance(800);
    }
    let total = 0;
    for (const member of members) total += await env.balance(member); // eslint-disable-line no-await-in-loop
    check('az összeg pontosan 6 × 20 000', total === 120_000, `${total}`);
  });

  await section('TR9 zárt DM-ű címzett: a küldés ettől még sikeres', async () => {
    const a = await env.user('Kuldo', 3000);
    const b = await env.user('Zartdm', 0);
    b.dmClosed = true;
    const command = send(a, b, 1000);
    await env.advance(2000);
    check('a pénz átment, a nyilvános kártya kiment', (await env.balance(b)) === 1000 && /💸/.test(command.replyMessage.text()));
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
