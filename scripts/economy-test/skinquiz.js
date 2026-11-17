// /skinkvíz: kérdés–válasz menet, sorozat és pontok (sorozat-szorzó), nehézség (egyre közelebbi árak), rossz válasz,
// lejárt idő, dupla és késve beérkező kattintás, idegen kattintás, egyszerre egy játék, Új játék, toplista és egyéni
// rekord, kreditet nem mozgat, az árlista letöltése és tartaléka, kártyahiba, a valódi rajzoló minden állapotban.
// Hálózat nélkül fut: a fetch le van tiltva, az árlista a próba saját listája.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 67 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);

  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('A próbában nincs hálózat.');
  };

  const poolModule = require(src('services/skinQuizPool.js'));
  const realCard = require(src('services/skinQuizCard.js'));
  let cardFails = false;
  env.stubModule('services/skinQuizCard.js', {
    ...realCard,
    async loadSkinImage() { return null; },
    async renderSkinQuizCard() {
      if (cardFails) throw new Error('kamu rajzhiba');
      return Buffer.from('kamu-png');
    },
  });
  const game = env.load('skinkviz');
  const scores = require(src('services/skinQuizScores.js'));

  // A próba árlistája: 140 tétel, mértani sorban növő árral (így minden nehézségi sávhoz van pár).
  const weapons = ['AK-47', 'M4A4', 'AWP', 'Glock-18', 'USP-S', 'MP9', 'Desert Eagle'];
  const items = Array.from({ length: 140 }, (_, i) => ({
    name: `${weapons[i % weapons.length]} | Teszt ${i} (Field-Tested)`,
    price: Math.round(100 * 1.06 ** i),
    type: 'Covert Rifle',
    icon: `kamu-${i}`,
  }));
  const priceOf = new Map(items.map((item) => [item.name, item.price]));
  await env.database.setJsonState(poolModule.STATE_KEY, { fetchedAt: Date.now(), items, source: 'steam' });

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  // A skinkvíz alt-szövegében „ · ” választja el a mezőket (a skinnevekben „ | ” van).
  const phaseOf = (message) => altOf(message).split(' · ')[1] ?? null;
  const fieldOf = (message, name) => {
    const part = altOf(message).split(' · ').find((x) => x.startsWith(`${name}: `));
    return part ? part.slice(name.length + 2).trim() : null;
  };
  const sides = (message) => ({ left: fieldOf(message, 'Bal'), right: fieldOf(message, 'Jobb') });
  const correctSide = (message) => {
    const { left, right } = sides(message);
    return priceOf.get(left) > priceOf.get(right) ? 'left' : 'right';
  };
  const other = (side) => (side === 'left' ? 'right' : 'left');
  const pickButton = (message, side) => message.buttons().find((b) => b.customId.includes(':pick:') && b.customId.endsWith(`:${side}`));

  async function start(user) {
    const command = world.command(game, user, {});
    await env.advance(300);
    return command;
  }
  // Válasz, majd megvárja a következő kérdést (helyes válasznál) vagy a játék végét.
  async function answer(user, message, side) {
    const round = fieldOf(message, 'Sorozat');
    world.press(user, message, pickButton(message, side).customId);
    await env.advance(300);
    await env.until(() => phaseOf(message) === 'Rossz' || phaseOf(message) === 'Lejárt'
      || (phaseOf(message) === 'Kérdés' && fieldOf(message, 'Sorozat') !== round), { maxMs: 10_000 });
  }

  await section('SQ1 hosszú sorozat: pontok sorozat-szorzóval, egyre nehezebb párok, a végén rossz válasz', async () => {
    const user = await env.user('Kvizes', 1000);
    const { replyMessage: message } = await start(user);
    check('az első kérdés kint van, két válaszgombbal', phaseOf(message) === 'Kérdés' && Boolean(pickButton(message, 'left') && pickButton(message, 'right')), altOf(message));
    const ratios = [];
    let wrong = 0;
    for (let n = 1; n <= 15; n += 1) {
      const { left, right } = sides(message);
      ratios.push(Math.max(priceOf.get(left), priceOf.get(right)) / Math.min(priceOf.get(left), priceOf.get(right)));
      // eslint-disable-next-line no-await-in-loop
      await answer(user, message, correctSide(message));
      if (Number(fieldOf(message, 'Sorozat')) !== n || Number(fieldOf(message, 'Pont')) !== (n * (n + 1)) / 2) wrong += 1;
    }
    check('15 helyes válasz: a sorozat és a pont (1+2+…+n) mindig pontos', wrong === 0, `${wrong} hiba, ${altOf(message)}`);
    check('eleinte jól elkülönülő árak (×1,5 felett)', ratios.slice(0, 3).every((r) => r >= 1.5), ratios.slice(0, 3).join(', '));
    check('a 12. válasz után közeli árak (×1,4 alatt)', ratios.slice(12).every((r) => r <= 1.4 + 1e-9), ratios.slice(12).join(', '));
    await answer(user, message, other(correctSide(message)));
    check('rossz válasz: vége, az árak és a tipp látszanak', phaseOf(message) === 'Rossz' && /Bal ár: \$/.test(altOf(message)) && /Tipp: (bal|jobb)/.test(altOf(message)));
    check('a végén Új játék és Toplista gomb', message.activeButtons().map((b) => b.label).join(',') === 'Új játék,Toplista', message.activeButtons().map((b) => b.label).join(','));
    check('új egyéni rekord üzenet', /Új egyéni rekord: 15/.test(message.text()), message.text());
    const top = await scores.topScores(world.guild.id);
    const mine = top.find((row) => row.userId === user.id);
    check('a toplistán 15-ös sorozat, 120 ponttal', mine?.best === 15 && mine?.bestPoints === 120 && mine?.games === 1, JSON.stringify(mine));
    check('kredit nem mozdult', (await env.balance(user)) === 1000);
  });

  await section('SQ2 lejárt idő: 20 mp válasz nélkül a játék véget ér, az eddigi sorozat számít', async () => {
    const user = await env.user('Lassu', 0);
    const { replyMessage: message } = await start(user);
    await answer(user, message, correctSide(message));
    await answer(user, message, correctSide(message));
    await env.advance(19_000);
    check('19 mp után még kérdés', phaseOf(message) === 'Kérdés');
    await env.advance(1500);
    check('20 mp után lejárt, 2-es sorozattal', phaseOf(message) === 'Lejárt' && fieldOf(message, 'Sorozat') === '2' && fieldOf(message, 'Tipp') === 'nincs', altOf(message));
    check('az eredmény mentve', (await scores.getPersonalBest(world.guild.id, user.id)) === 2);
  });

  await section('SQ3 dupla kattintás és késve beérkező kattintás: egy kérdésre egy válasz', async () => {
    const user = await env.user('Dupla', 0);
    const { replyMessage: message } = await start(user);
    const side = correctSide(message);
    const id = pickButton(message, side).customId;
    world.press(user, message, id);
    world.press(user, message, id);
    world.press(user, message, pickButton(message, other(side)).customId);
    await env.advance(300);
    check('csak az első válasz számít (helyes, 1-es sorozat)', phaseOf(message) === 'Helyes' && fieldOf(message, 'Sorozat') === '1', altOf(message));
    await env.until(() => phaseOf(message) === 'Kérdés', { maxMs: 10_000 });
    // Az előző kérdés gombja késve: nem számít a mostani kérdésre.
    world.press(user, message, id.replace(/:(left|right)$/, ':left'));
    world.press(user, message, id.replace(/:(left|right)$/, ':right'));
    await env.advance(500);
    check('az előző kör gombja figyelmen kívül marad', phaseOf(message) === 'Kérdés' && fieldOf(message, 'Sorozat') === '1', altOf(message));
    await answer(user, message, other(correctSide(message)));
  });

  await section('SQ4 idegen kattintás és toplista gomb', async () => {
    const owner = await env.user('Gazda', 0);
    const stranger = await env.user('Idegen', 0);
    const { replyMessage: message } = await start(owner);
    const press = world.press(stranger, message, pickButton(message, correctSide(message)).customId);
    await env.advance(300);
    check('az idegen nem válaszolhat', /nem a te kvízed/.test(press.replyMessage?.text() ?? '') && phaseOf(message) === 'Kérdés');
    await answer(owner, message, other(correctSide(message)));
    const again = world.click(stranger, message, 'Új játék');
    await env.advance(300);
    check('az idegen nem indíthat új játékot a más üzenetén', /nem a te kvízed/.test(again.replyMessage?.text() ?? '') && phaseOf(message) === 'Rossz');
    const top = world.click(stranger, message, 'Toplista');
    await env.advance(300);
    const text = top.replyMessage?.text() ?? '';
    check('a toplistát bárki megnézheti (privát válasz), a legjobb van elöl', /Skinkvíz-toplista/.test(text) && top.replyMessage?.ephemeral
      && text.indexOf('15') > -1 && text.indexOf('15') < text.indexOf('**2**'), text);
    check('a toplista lábléce a saját legjobbat mutatja', /A te legjobb sorozatod: 0/.test(JSON.stringify(top.replyMessage?.embedJson ?? [])));
  });

  await section('SQ5 egyszerre egy játék; Új játék ugyanazon az üzeneten; rekord csak ha jobb', async () => {
    const user = await env.user('Ujra', 0);
    const first = await start(user);
    const second = await start(user);
    check('második párhuzamos játék elutasítva', /Már fut egy skinkvízed/.test(second.replyMessage?.text() ?? ''));
    const message = first.replyMessage;
    await answer(user, message, correctSide(message));
    await answer(user, message, correctSide(message));
    await answer(user, message, other(correctSide(message)));
    check('első játék: 2-es rekord', /Új egyéni rekord: 2/.test(message.text()));
    world.click(user, message, 'Új játék');
    await env.advance(500);
    check('az Új játék ugyanazon az üzeneten indít, nulláról', phaseOf(message) === 'Kérdés' && fieldOf(message, 'Sorozat') === '0', altOf(message));
    await answer(user, message, correctSide(message));
    await answer(user, message, other(correctSide(message)));
    check('rosszabb eredménynél nincs rekord-üzenet', phaseOf(message) === 'Rossz' && !/rekord/.test(message.content ?? ''), message.text());
    const top = await scores.topScores(world.guild.id, 50);
    const mine = top.find((row) => row.userId === user.id);
    check('a legjobb marad 2, a játékok száma 2, a helyes válaszok 3', mine?.best === 2 && mine?.games === 2 && mine?.correct === 3, JSON.stringify(mine));
    const third = await start(user);
    check('vége után új /skinkvíz indítható', phaseOf(third.replyMessage) === 'Kérdés');
    await answer(user, third.replyMessage, other(correctSide(third.replyMessage)));
  });

  await section('SQ6 egy perc után a végső gombok eltűnnek', async () => {
    const user = await env.user('Tetlen', 0);
    const { replyMessage: message } = await start(user);
    await answer(user, message, other(correctSide(message)));
    check('a vége után van gomb', message.activeButtons().length === 2);
    await env.advance(61_000);
    check('egy perc múlva nincs gomb', message.activeButtons().length === 0);
  });

  await section('SQ7 kártyahiba: szöveges tartalék, a játék megy tovább', async () => {
    expectConsole(/Skinkvíz: a kártya nem rajzolható/);
    const user = await env.user('Hiba', 0);
    cardFails = true;
    const { replyMessage: message } = await start(user);
    check('a kérdés szövegesen kint van, gombokkal', /Skinkvíz · Kérdés/.test(message.text()) && message.activeButtons().length === 2, message.text());
    cardFails = false;
    world.click(user, message, (b) => b.customId.endsWith(':left'));
    await env.advance(4000);
    check('a válasz után a játék folytatódik vagy véget ér', ['Kérdés', 'Rossz'].includes(phaseOf(message)), altOf(message));
    if (phaseOf(message) === 'Kérdés') await answer(user, message, other(correctSide(message)));
  });

  await section('SQ8 árlista: letöltés szűréssel, 429-nél szünet, kevés tételnél a régi marad, tartalék pillanatkép', async () => {
    const { fetchPool, toItem, pickPair, baseName } = poolModule;
    const good = (i) => ({
      hash_name: `AK-47 | Minta ${i} (Field-Tested)`, sell_price: 150, sell_listings: 50,
      asset_description: { icon_url: `ikon${i}`, type: 'Covert Rifle' },
    });
    check('a nem skin, a ritka, az ár vagy kép nélküli tétel kimarad', [
      toItem({ ...good(1), hash_name: 'Sticker Capsule' }),
      toItem({ ...good(1), sell_listings: 3 }),
      toItem({ ...good(1), sell_price: 0 }),
      toItem({ ...good(1), asset_description: { type: 'x' } }),
    ].every((x) => x === null) && toItem(good(1))?.name === 'AK-47 | Minta 1 (Field-Tested)');
    let calls = 0;
    const pauses = [];
    const result = await fetchPool({
      fetchPage: async (tag, startAt) => {
        calls += 1;
        if (calls === 2) throw Object.assign(new Error('429'), { status: 429 });
        const key = `${tag}-${startAt}`;
        return [good(key), good(key), { hash_name: 'Kamu' }];
      },
      pause: async (ms) => { pauses.push(ms); },
    });
    check('minden oldalt lekér, a kettőzés és a szemét kimarad', calls === 26 && result.length === 25, `${calls} kérés, ${result.length} tétel`);
    check('429 után egyszer egy perc szünet, egyébként 4 mp', pauses.filter((ms) => ms === 60_000).length === 1 && pauses.filter((ms) => ms === 4000).length === 25);
    let failing = 0;
    await fetchPool({ fetchPage: async () => { failing += 1; throw new Error('le'); }, pause: async () => {} });
    check('5 hiba után abbahagyja', failing === 5, `${failing}`);

    // Elavult mentett lista: azonnal azt adja, a háttérben frissítene (hálózat nincs, így a régi marad).
    expectConsole(/Skinkvíz: az árlista frissítése kevés tételt hozott/);
    poolModule.resetForTests();
    await env.database.setJsonState(poolModule.STATE_KEY, { fetchedAt: Date.now() - 13 * 3600_000, items, source: 'steam' });
    const before = fetchCalls;
    const stale = await poolModule.getPool();
    check('elavult listánál is azonnal van lista', stale.items.length === items.length);
    await env.advance(30_000);
    check('a háttérben megpróbálta frissíteni', fetchCalls > before, `${fetchCalls - before} kérés`);
    const after = await poolModule.getPool();
    check('sikertelen frissítés után a régi lista marad', after.items.length === items.length && after.fetchedAt === stale.fetchedAt);
    const again = fetchCalls;
    await poolModule.getPool();
    await env.advance(10_000);
    check('sikertelen próba után egy órán belül nem próbálja újra', fetchCalls === again);

    poolModule.resetForTests();
    await env.database.setJsonState(poolModule.STATE_KEY, null);
    const snapshot = await poolModule.getPool();
    check('mentett lista nélkül a pillanatkép a tartalék (legalább 200 valódi skin)', snapshot.source === 'snapshot' && snapshot.items.length >= 200, `${snapshot.source} ${snapshot.items.length}`);
    poolModule.resetForTests();
    await env.database.setJsonState(poolModule.STATE_KEY, { fetchedAt: Date.now(), items, source: 'steam' });

    const variants = [
      { name: 'AK-47 | Redline (Field-Tested)', price: 1000 },
      { name: 'StatTrak™ AK-47 | Redline (Minimal Wear)', price: 2000 },
      { name: 'AWP | Asiimov (Field-Tested)', price: 1800 },
    ];
    let samePair = 0;
    for (let i = 0; i < 200; i += 1) {
      const pair = pickPair(variants, 0);
      if (pair && baseName(pair.left.name) === baseName(pair.right.name)) samePair += 1;
    }
    check('ugyanannak a skinnek két változata nem kerül egy párba', samePair === 0, `${samePair}`);
  });

  await section('SQ9 a valódi kártya kirajzolódik minden állapotban (valódi árlistából)', async () => {
    const snapshotItems = require(src('services/skinQuizSnapshot.json')).items;
    const knife = snapshotItems.find((item) => item.name.startsWith('★')) ?? snapshotItems[0];
    const plain = snapshotItems.find((item) => !item.name.startsWith('★')) ?? snapshotItems[1];
    const base = { left: knife, right: plain, leftImage: null, rightImage: null, streak: 4, points: 10, best: 7, pricesAt: Date.now() };
    const views = [
      { phase: 'question' }, { phase: 'correct', chosen: 'left', gained: 4 },
      { phase: 'wrong', chosen: 'right' }, { phase: 'timeout' },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderSkinQuizCard({ ...base, ...view });
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind a négy állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
    const info = realCard.describeItem('★ StatTrak™ Butterfly Knife | Fade (Factory New)');
    check('a név bontása (fegyver, skin, kopás · StatTrak)', info.weapon === '★ Butterfly Knife' && info.skin === 'Fade' && info.meta === 'Factory New · StatTrak™', JSON.stringify(info));
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
