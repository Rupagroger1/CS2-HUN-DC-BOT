// /rablás: széfkód-minijáték – siker, rossz gomb, lejárat, gyors bevitel, várakozási idők, párhuzamos rablások, hibák.
const { boot, createRunner, parseNumber } = require('./harness.js');

const EMOJI_TO_LABEL = { '🟦': 'Kék', '🟩': 'Zöld', '🟥': 'Piros', '🟨': 'Sárga' };

(async () => {
  const env = await boot({ seed: 61 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  // A kártyarajzoló: gyors helyettesítő (a megkapott adatokat megjegyzi), a valódit az RB-K próbálja ki.
  const path = require('path');
  const realCard = require(path.join(__dirname, '..', '..', 'src', 'services', 'robberyCard.js'));
  const cards = { calls: [], fail: 0 };
  env.stubModule('services/robberyCard.js', {
    ...realCard,
    async renderRobberyCard(data) {
      cards.calls.push(data);
      if (cards.fail > 0) { cards.fail -= 1; throw new Error('kamu rajzolási hiba'); }
      return Buffer.from('kamu-png');
    },
  });
  const rob = env.load('rablas');
  // Az állapot a kép alt-szövegéből („Rablás • Széf feltörése | Rabló: … | Zsákmány: … | Széfkód: 🟦 🟥 …”), a szöveges
  // tartaléknál az embed címéből és mezőiből.
  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const titleOf = (message) => {
    const alt = altOf(message);
    return alt ? alt.split(' | ')[0] : (message?.title() ?? null);
  };
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : (message?.field(name) ?? null);
  };
  const MIN = 60_000;

  const publicRobMessage = (since) => world.messages.slice(since).find((m) => !m.ephemeral && /Rablás/.test(titleOf(m) ?? ''));

  // Rablás indítása; visszaadja a nyilvános üzenetet, a kódot (gombfeliratokként), a zsákmányt és a büntetést.
  async function startRob(robber, target, amount = null) {
    const since = world.messages.length;
    const command = world.command(rob, robber, { cel: target, ...(amount ? { osszeg: amount } : {}) });
    await env.advance(800);
    const message = publicRobMessage(since);
    if (!message) return { command, message: null };
    const code = (fieldOf(message, 'Széfkód') ?? '').split(' ').map((emoji) => EMOJI_TO_LABEL[emoji]);
    const loot = parseNumber(fieldOf(message, 'Zsákmány'));
    const penalty = parseNumber(fieldOf(message, 'Büntetés'));
    // Megvárjuk, amíg a kód eltűnik és megjelennek a gombok.
    await env.until(() => message.activeButtons().length > 0, { maxMs: 10_000 });
    return { command, message, code, loot, penalty };
  }

  const finished = (message) => /Sikeres rablás|Lebuktál/.test(titleOf(message) ?? '');

  await section('RB1 sikeres rablás: a zsákmány pontosan átkerül', async () => {
    const robber = await env.user('Rablo', 10_000);
    const victim = await env.user('Aldozat', 50_000);
    const { message, code, loot } = await startRob(robber, victim);
    check('a rablás elindult, a kód 3–5 lépés', message && code.length >= 3 && code.length <= 5 && code.every(Boolean), message?.text());
    for (const label of code) {
      world.click(robber, message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => finished(message), { maxMs: 10_000 });
    check('sikeres rablás kiírva', /Sikeres rablás/.test(titleOf(message)), message.text());
    check('a zsákmány átkerült', (await env.balance(robber)) === 10_000 + loot && (await env.balance(victim)) === 50_000 - loot, `${loot}`);
    check('a kiírt új egyenleg pontos', parseNumber(fieldOf(message, 'Új egyenleged')) === 10_000 + loot);
  });

  await section('RB2 rossz gomb: lebukás, a büntetés az áldozathoz kerül', async () => {
    const robber = await env.user('Ugyetlen', 10_000);
    const victim = await env.user('Szerencses', 50_000);
    const { message, code, penalty } = await startRob(robber, victim);
    const wrong = ['Kék', 'Zöld', 'Piros', 'Sárga'].find((label) => label !== code[0]);
    world.click(robber, message, wrong);
    await env.until(() => finished(message), { maxMs: 10_000 });
    check('lebukás kiírva', /Lebuktál/.test(titleOf(message)));
    check('a büntetés átkerült', (await env.balance(robber)) === 10_000 - penalty && (await env.balance(victim)) === 50_000 + penalty);
  });

  await section('RB3 kifut az időből: lebukás', async () => {
    const robber = await env.user('Lassu', 10_000);
    const victim = await env.user('Varo', 50_000);
    const { message, penalty } = await startRob(robber, victim);
    await env.advance(40_000);
    check('lebukás kiírva', /Lebuktál/.test(titleOf(message) ?? '') && /időből/.test(message.text()), message.text());
    check('a büntetés átkerült', (await env.balance(robber)) === 10_000 - penalty && (await env.balance(victim)) === 50_000 + penalty);
  });

  await section('RB4 gyors, helyes bevitel (lassú Discord mellett): nem számít hibának', async () => {
    let failed = 0;
    for (let i = 0; i < 5; i += 1) {
      const robber = await env.user('Gyorsujju', 10_000); // eslint-disable-line no-await-in-loop
      const victim = await env.user('Celpont', 50_000); // eslint-disable-line no-await-in-loop
      const { message, code } = await startRob(robber, victim); // eslint-disable-line no-await-in-loop
      world.api.latencyMs = 250;
      // A tag jól memorizálta a kódot, és 200 ms-onként nyomja a gombokat.
      for (const label of code) {
        world.click(robber, message, label);
        await env.advance(200); // eslint-disable-line no-await-in-loop
      }
      await env.until(() => finished(message), { maxMs: 10_000 }); // eslint-disable-line no-await-in-loop
      world.api.latencyMs = 0;
      if (!/Sikeres rablás/.test(titleOf(message) ?? '')) failed += 1;
    }
    check('5 gyors, hibátlan bevitelből mind sikeres', failed === 0, `${failed} hibásan lebukott`);
  });

  await section('RB5 várakozási idők: 30 perc a rablónak, 60 perc védelem az áldozatnak', async () => {
    const robber = await env.user('Visszaeso', 50_000);
    const victim = await env.user('Kifosztott', 50_000);
    const other = await env.user('Masik', 50_000);
    const first = await startRob(robber, victim);
    world.click(robber, first.message, ['Kék', 'Zöld', 'Piros', 'Sárga'].find((label) => label !== first.code[0]));
    await env.until(() => finished(first.message), { maxMs: 10_000 });
    const again = world.command(rob, robber, { cel: other });
    await env.advance(1000);
    check('a rabló 30 percig nem rabolhat újra', /túl forró/.test(again.replyMessage?.text() ?? ''), again.replyMessage?.text());
    const second = world.command(rob, other, { cel: victim });
    await env.advance(1000);
    check('az áldozat 60 percig védett', /védett/.test(second.replyMessage?.text() ?? ''), second.replyMessage?.text());
    await env.advance(31 * MIN);
    const later = await startRob(robber, other);
    check('30 perc múlva a rabló újra próbálkozhat', Boolean(later.message));
    await env.advance(40_000);
  });

  await section('RB6 érvénytelen esetek: túl nagy összeg, szegény áldozat, fedezetlen büntetés', async () => {
    const robber = await env.user('Merész', 10_000);
    const victim = await env.user('Kozepes', 20_000);
    const tooMuch = world.command(rob, robber, { cel: victim, osszeg: 9_999 });
    await env.advance(1000);
    check('a megengedettnél nagyobb összeg elutasítva', /Érvénytelen összeg/.test(tooMuch.replyMessage?.text() ?? ''), tooMuch.replyMessage?.text());
    const poor = await env.user('Szegeny', 50);
    const poorRob = world.command(rob, robber, { cel: poor });
    await env.advance(1000);
    check('túl szegény áldozat elutasítva', /túl alacsony|túl kevés/.test(poorRob.replyMessage?.text() ?? ''), poorRob.replyMessage?.text());
    const broke = await env.user('Csoro', 10);
    const brokeRob = world.command(rob, broke, { cel: victim, osszeg: 1000 });
    await env.advance(1000);
    check('a büntetést fedezni nem tudó rabló elutasítva', /Nincs elég egyenleged/.test(brokeRob.replyMessage?.text() ?? ''), brokeRob.replyMessage?.text());
    const self = world.command(rob, robber, { cel: robber });
    await env.advance(500);
    check('saját magát nem rabolhatja ki', /Saját magadat/.test(self.replyMessage?.text() ?? ''));
    check('egyik egyenleg sem változott', (await env.balance(robber)) === 10_000 && (await env.balance(victim)) === 20_000 && (await env.balance(broke)) === 10);
  });

  await section('RB7 párhuzamosan: egy áldozatot egyszerre csak egy rabló, egy rabló egyszerre csak egyet', async () => {
    const a = await env.user('Elso', 10_000);
    const b = await env.user('Masodik', 10_000);
    const victim = await env.user('Nepszeru', 50_000);
    const other = await env.user('Harmadik', 50_000);
    const first = await startRob(a, victim);
    const second = world.command(rob, b, { cel: victim });
    await env.advance(800);
    check('a második rabló ugyanarra az áldozatra elutasítva', /másik rablási körben/.test(second.replyMessage?.text() ?? ''), second.replyMessage?.text());
    const third = world.command(rob, a, { cel: other });
    await env.advance(800);
    check('ugyanaz a rabló nem indíthat másodikat', /Már folyamatban/.test(third.replyMessage?.text() ?? ''), third.replyMessage?.text());
    for (const label of first.code) {
      world.click(a, first.message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => finished(first.message), { maxMs: 10_000 });
    const total = (await env.balance(a)) + (await env.balance(b)) + (await env.balance(victim)) + (await env.balance(other));
    check('a négy tag pénze együtt változatlan', total === 120_000, `${total}`);
  });

  await section('RB8 az áldozat közben elkölti a pénzét: nincs pénzmozgás, a rabló szabad marad', async () => {
    const robber = await env.user('Peches', 10_000);
    const victim = await env.user('Koltekezo', 50_000);
    const { message, code, loot } = await startRob(robber, victim);
    await env.setBalance(victim, Math.max(0, loot - 1));
    for (const label of code) {
      world.click(robber, message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.advance(3000);
    check('nem mozdult pénz', (await env.balance(robber)) === 10_000 && (await env.balance(victim)) === Math.max(0, loot - 1));
    const victim2 = await env.user('Ujcel', 50_000);
    const retry = await startRob(robber, victim2);
    check('a rabló utána új rablást indíthat (a foglalás felszabadult)', Boolean(retry.message));
    await env.advance(40_000);
  });

  await section('RB9 idegen nyomja a gombot: semmi nem változik', async () => {
    const robber = await env.user('Valodi', 10_000);
    const victim = await env.user('Celszemely', 50_000);
    const stranger = await env.user('Kotnivalo', 10_000);
    const { message, code, loot } = await startRob(robber, victim);
    const strangerClick = world.click(stranger, message, ['Kék', 'Zöld', 'Piros', 'Sárga'].find((label) => label !== code[0]));
    await env.advance(800);
    check('az idegen privát elutasítást kap', /nem a te rablási köröd/.test(strangerClick.replyMessage?.text() ?? ''));
    for (const label of code) {
      world.click(robber, message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => finished(message), { maxMs: 10_000 });
    check('a rabló sikere nem sérült', /Sikeres/.test(titleOf(message)) && (await env.balance(robber)) === 10_000 + loot && (await env.balance(stranger)) === 10_000);
  });

  await section('RB10 védőfelszerelés (Kevlár + Sisak): a rablás el sem indul', async () => {
    const robber = await env.user('Kitartó', 10_000);
    const victim = await env.user('Paancelos', 50_000);
    await env.db.raw.run(
      'INSERT INTO user_active_effects (guild_id, user_id, effect_type, magnitude, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      world.guild.id, victim.id, 'rob_shield', 1, Date.now() + 60 * MIN, Date.now(),
    );
    const command = world.command(rob, robber, { cel: victim });
    await env.advance(1000);
    check('a pajzs megvédi', /Kevlár/.test(command.replyMessage?.text() ?? ''), command.replyMessage?.text());
  });

  await section('RB11 adatbázis-hiba a lezáráskor: nincs félig végrehajtott pénzmozgás', async () => {
    expectConsole(/Rabl/);
    const robber = await env.user('Hibas', 10_000);
    const victim = await env.user('Hibacel', 50_000);
    const { message, code, loot } = await startRob(robber, victim);
    // A rabló jóváírása (a tranzakció második lépése) elbukik: az áldozat levonásának is vissza kell görgetődnie.
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 1 });
    for (const label of code) {
      world.click(robber, message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.advance(3000);
    check('egyik egyenleg sem változott', (await env.balance(robber)) === 10_000 && (await env.balance(victim)) === 50_000, `${loot}`);
  });

  await section('RB-K a képes kártya: szakaszok, a bevitel közben nem rajzol újra, tartalék, valódi rajzoló', async () => {
    const robber = await env.user('Kepes', 10_000);
    const victim = await env.user('Kepaldozat', 50_000);
    const before = cards.calls.length;
    const { message, code, loot } = await startRob(robber, victim);
    const afterStart = cards.calls.length;
    for (const label of code) {
      world.click(robber, message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => finished(message), { maxMs: 10_000 });
    const phases = cards.calls.slice(before).map((data) => data.phase);
    check('a kártya szakaszai: kód → lezárt billentyűk → feltörve', JSON.stringify(phases) === JSON.stringify(['preview', 'input', 'success']), phases.join(' → '));
    check('a bevitel alatt nem készül új kép (csak a szöveges haladás frissül)', cards.calls.length === afterStart + 1, `${cards.calls.length - afterStart} új kép`);
    const success = cards.calls.at(-1);
    check('a feltörve-kártya adatai: zsákmány, kód, új egyenleg', success.amount === loot && success.sequence.length === code.length
      && success.balanceAfter === (await env.balance(robber)), JSON.stringify(success));
    check('az üzeneten egy kép, a szöveges sorban a gratuláció', message.attachments.size === 1 && /feltörte/.test(message.content), message.content);

    const robber2 = await env.user('Ugyetlen', 10_000);
    const victim2 = await env.user('Szerencses', 50_000);
    const second = await startRob(robber2, victim2);
    world.click(robber2, second.message, ['Kék', 'Zöld', 'Piros', 'Sárga'].find((label) => label !== second.code[0]));
    await env.until(() => finished(second.message), { maxMs: 10_000 });
    const fail = cards.calls.at(-1);
    check('lebukás-kártya: a rontott lépés az első, a büntetés és az új egyenleg', fail.phase === 'fail' && fail.failedStep === 0
      && fail.balanceAfter === (await env.balance(robber2)) && /Rossz gombot/.test(fail.reason), JSON.stringify(fail));

    expectConsole(/Rablás: a kártya nem rajzolható/);
    const robber3 = await env.user('Tartalek', 10_000);
    const victim3 = await env.user('Tartalekaldozat', 50_000);
    cards.fail = 100;
    const third = await startRob(robber3, victim3);
    for (const label of third.code) {
      world.click(robber3, third.message, label);
      await env.advance(600); // eslint-disable-line no-await-in-loop
    }
    await env.until(() => finished(third.message), { maxMs: 10_000 });
    cards.fail = 0;
    check('ha a kép nem rajzolható: a régi szöveges kártyák, pontos elszámolással', /Sikeres rablás/.test(third.message.title() ?? '')
      && (await env.balance(robber3)) === 10_000 + third.loot, third.message.text());

    let bad = 0;
    for (const sample of cards.calls.slice(before, before + 3).concat([fail])) {
      const png = await realCard.renderRobberyCard(sample); // eslint-disable-line no-await-in-loop
      if (!(Buffer.isBuffer(png) && png.subarray(1, 4).toString() === 'PNG' && png.length > 20_000)) bad += 1;
    }
    check('a valódi rajzoló minden szakaszban érvényes PNG-t ad', bad === 0, `${bad} hibás`);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
