// /láda-nyitás és /raktár: ládanyitás, eladás / megtartás, dupla kattintás, fedezethiány, raktárból eladás megerősítéssel.
// A ládakártya rajzolóját egy gyors helyettesítő váltja ki (a kép tartalma nem pénzügyi kérdés): az eredményt a kép
// alt-szövegéből és a gombokból olvassuk, ahogy egy képernyőolvasó is.
const fs = require('fs');
const path = require('path');
const { boot, createRunner, parseNumber, SRC_ROOT, src } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 71 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  // A valódi ládalista (csak olvassuk), az élessel azonos értékszámítással (crateService).
  const { normalizeCrate } = require(src('services/crateService.js'));
  const crates = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'data', 'crates.json'), 'utf8'))
    .map(normalizeCrate)
    .filter((crate) => crate && crate.enabled !== false);
  world.client.crateService = {
    async refreshRuntime() {},
    getEnabledCrates: () => crates,
    getCrateById: (id) => crates.find((crate) => crate.id === id) ?? null,
  };
  const realCard = require(src('services/crateCard.js'));
  const renderer = { fail: 0, phases: [] };
  env.stubModule('services/crateCard.js', {
    ...realCard,
    async renderCrateCard(data) {
      renderer.phases.push(data.phase);
      if (renderer.fail > 0) {
        renderer.fail -= 1;
        throw new Error('kamu rajzolási hiba');
      }
      return Buffer.from(`kamu-png-${data.phase}`);
    },
    async loadCardImages() {
      return { crateImage: null, itemImages: new Map() };
    },
  });
  const lootbox = env.load('lootbox');
  // 2026-11-18 óta nincs önálló /raktár: a /láda-nyitás „Raktárom” gombja és „Raktáram” eleme nyitja
  // (services/inventoryPanel.js). A raktár-próbák egy próbaparancson át futnak (ugyanaz az openInventory, a régi
  // szűrőkkel), a két új bejáratot külön szakasz próbálja ki.
  const inventoryPanel = require(src('services/inventoryPanel.js'));
  const raktar = {
    data: { name: 'raktar', toJSON: () => ({ name: 'raktar' }) },
    execute: (interaction) => inventoryPanel.openInventory(interaction, {
      page: interaction.options.getInteger('oldal') ?? 1,
      crateId: interaction.options.getString('lada'),
      orderBy: interaction.options.getString('rendezes') ?? 'newest',
    }),
  };
  const crate = crates[0];

  // A végeredmény: a kép alt-szövege („… Eladási érték: 4 150 kredit. Új egyenleg: 45 850 kredit.”), vagy ha a kép
  // nem készült el, a tartalék szöveg.
  const resultText = (message) => message?.attachments.first()?.description ?? message?.text() ?? '';
  const isFinal = (message) => /Eladási érték/.test(resultText(message));
  const sellValueOf = (message) => parseNumber(/Eladási érték: \**([\d\s  ]+)/.exec(resultText(message))?.[1]);
  const balanceOf = (message) => parseNumber(/Új egyenleg: \**([\d\s  ]+)/.exec(resultText(message))?.[1]);
  const sellButton = (b) => b.customId.startsWith('loot:sell:');
  const keepButton = (b) => b.customId.startsWith('loot:keep:');

  async function open(user, crateId = crate.id) {
    const command = world.command(lootbox, user, { lada: crateId });
    await env.until(() => {
      // A hibaüzenet élesben is privát üzenetként megy (a közös válaszkezelő viszi át).
      if (command.privateTexts().some((text) => /Hiba|Nincs/.test(text))) return true;
      const message = command.replyMessage;
      if (!message || message.loading || message.deleted) return false;
      if (/Hiba/.test(message.title() ?? '') || /Nincs/.test(message.text())) return true;
      return isFinal(message) && message.buttons().length > 0;
    }, { maxMs: 30_000 });
    return command;
  }
  const itemCount = async (user, { unsold = true } = {}) => {
    const row = await env.db.raw.get(
      `SELECT COUNT(*) AS c FROM user_inventory WHERE guild_id = ? AND user_id = ?${unsold ? ' AND sold_at IS NULL' : ''}`,
      world.guild.id, user.id,
    );
    return Number(row.c);
  };

  await section('LB1 ládanyitás: levonás, tárgy a raktárban, pontos kiírás, egyetlen kép szöveg nélkül', async () => {
    const user = await env.user('Ladanyito', 50_000);
    renderer.phases = [];
    const command = await open(user);
    const message = command.replyMessage;
    check('a végeredmény a képen (alt-szöveg), embed és szöveg nélkül', isFinal(message) && message.embedJson.length === 0 && !message.content, resultText(message));
    check('a kép előtt pörgés és lassulás', renderer.phases.join(',') === 'spin,slow,final', renderer.phases.join(','));
    check('az ár levonva', (await env.balance(user)) === 50_000 - crate.price);
    check('a kiírt új egyenleg pontos', balanceOf(message) === 50_000 - crate.price, resultText(message));
    check('a tárgy a raktárba került', (await itemCount(user)) === 1);
    const sell = message.buttons().find(sellButton);
    check('az eladás gombján a kiírt eladási érték', sell && parseNumber(sell.label) === sellValueOf(message), `${sell?.label} / ${sellValueOf(message)}`);
    check('két gomb: eladás és megtartás', message.buttons().length === 2 && message.buttons().some(keepButton));
  });

  await section('LB2 Eladás gomb (dupla kattintással is): egyszeri jóváírás, a kimenet a letiltott gombon', async () => {
    const user = await env.user('Elado', 50_000);
    const command = await open(user);
    const message = command.replyMessage;
    const value = sellValueOf(message);
    world.click(user, message, sellButton);
    world.click(user, message, sellButton);
    await env.advance(3000);
    const expected = 50_000 - crate.price + value;
    check('az eladási érték egyszer jóváírva', (await env.balance(user)) === expected, `${await env.balance(user)} (érték: ${value})`);
    check('a tárgy eladottnak jelölve', (await itemCount(user)) === 0);
    const outcome = message.buttons()[0];
    check('egy letiltott gomb mutatja a bevételt és az egyenleget, mellette a Raktárom', message.buttons().length === 2 && outcome.disabled
      && message.buttons()[1].customId === 'lada:raktar' && !message.buttons()[1].disabled
      && /Eladva/.test(outcome.label) && outcome.label.replace(/\s/g, '').includes(`+${value}kredit`) && outcome.label.replace(/\s/g, '').includes(`${expected}kredit`), outcome?.label);
  });

  await section('LB3 Megtartás és lejárat: a tárgy a raktárban marad', async () => {
    const user = await env.user('Gyujto', 50_000);
    const kept = await open(user);
    world.click(user, kept.replyMessage, keepButton);
    await env.advance(1000);
    const onlyInventory = (message) => message.activeButtons().map((b) => b.customId).join(',') === 'lada:raktar';
    check('megtartás után letiltott „A raktárba került” gomb (és a Raktárom)', onlyInventory(kept.replyMessage) && /raktárba került/.test(kept.replyMessage.buttons()[0]?.label ?? ''));
    const expired = await open(user);
    await env.advance(61_000);
    check('mindkét tárgy a raktárban', (await itemCount(user)) === 2);
    check('a lejárt üzeneten csak a Raktárom marad aktív', onlyInventory(expired.replyMessage));
    check('lejáratkor is látszik, hogy a raktárba került', /raktárba került/.test(expired.replyMessage.buttons()[0]?.label ?? ''));
    check('csak a két láda ára vonódott le', (await env.balance(user)) === 50_000 - 2 * crate.price);
  });

  await section('LB4 fedezethiány és idegen kattintás', async () => {
    const poor = await env.user('Nincspenz', crate.price - 1);
    const command = await open(poor);
    const errorText = command.privateTexts().at(-1) ?? '';
    check('fedezethiánynál privát hibaüzenet, nincs tárgy, nincs levonás', /Hiba/.test(errorText) && (await itemCount(poor)) === 0 && (await env.balance(poor)) === crate.price - 1, errorText);
    check('a hibaüzenet érthető: kevés a kredit, és mennyi a láda ára', /Nincs elég kredited/.test(errorText) && errorText.replace(/\s/g, '').includes(`${crate.price}kredit`), errorText);
    check('a hibából nem marad nyilvános üzenet', !command.replyMessage || command.replyMessage.deleted || command.replyMessage.ephemeral);
    const owner = await env.user('Tulaj', 50_000);
    const stranger = await env.user('Kivancsi', 50_000);
    const opened = await open(owner);
    const click = world.click(stranger, opened.replyMessage, sellButton);
    await env.advance(1000);
    check('az idegen nem adhatja el', /nem a te/.test(click.replyMessage?.text() ?? '') && (await itemCount(owner)) === 1);
  });

  await section('LB5 sok nyitás és eladás: a pénz a kiírt értékekkel egyezik', async () => {
    const user = await env.user('Sorozat', 500_000);
    let expected = 500_000;
    let wrong = 0;
    for (let i = 0; i < 25; i += 1) {
      const command = await open(user); // eslint-disable-line no-await-in-loop
      expected -= crate.price;
      if (balanceOf(command.replyMessage) !== expected) wrong += 1;
      if (i % 2 === 0) {
        expected += sellValueOf(command.replyMessage);
        world.click(user, command.replyMessage, sellButton);
        await env.advance(1500); // eslint-disable-line no-await-in-loop
      }
      if ((await env.balance(user)) !== expected) wrong += 1; // eslint-disable-line no-await-in-loop
    }
    check('25 nyitásból minden egyenleg pontos (kiírt és valódi is)', wrong === 0, `${wrong} eltérés`);
  });

  await section('LB6 a kép nem készül el: ugyanaz az eredmény szövegként, az eladás ugyanúgy működik', async () => {
    expectConsole(/Ládanyitás: a kártya nem rajzolható/);
    const user = await env.user('Kepnelkul', 50_000);
    renderer.fail = 3;
    const command = await open(user);
    const message = command.replyMessage;
    check('szöveges tartalék a pontos adatokkal', message.attachments.size === 0 && isFinal(message) && balanceOf(message) === 50_000 - crate.price, message.text());
    const value = sellValueOf(message);
    world.click(user, message, sellButton);
    await env.advance(2000);
    check('az eladás a tartalékból is pontos', (await env.balance(user)) === 50_000 - crate.price + value && (await itemCount(user)) === 0);
    renderer.fail = 0;
  });

  await section('LB7 minden láda: a kiírt adatok és a valódi pénzmozgás egyeznek', async () => {
    const user = await env.user('Gyujtemeny', 500_000);
    let expected = 500_000;
    let wrong = 0;
    for (const each of crates) {
      const command = await open(user, each.id); // eslint-disable-line no-await-in-loop
      expected -= each.price;
      const message = command.replyMessage;
      if (!isFinal(message) || !resultText(message).startsWith(`${each.name}:`)) wrong += 1;
      if (balanceOf(message) !== expected || (await env.balance(user)) !== expected) wrong += 1; // eslint-disable-line no-await-in-loop
    }
    check(`${crates.length} láda: mindegyiknél a jó láda és pontos egyenleg`, wrong === 0, `${wrong} eltérés`);
  });

  await section('LB8 a láda összességében veszteséges: a kék és lila tárgy kevesebbet ér, a rózsaszín kicsit többet', async () => {
    // Elmélet: a kék és a lila tárgy mindig kevesebbet ér a ládánál, a rózsaszín kicsit többet (legfeljebb +30%), a
    // piros annál is többet; ládánként a várható visszatérülés és a nyereséges nyitások aránya a beállított esélyekből.
    const bad = [];
    for (const each of crates) {
      const total = each.loot.reduce((sum, item) => sum + item.chance, 0);
      let expected = 0;
      let profitShare = 0;
      for (const item of each.loot) {
        const share = item.chance / total;
        const width = item.sellMax - item.sellMin + 1;
        expected += share * ((item.sellMin + item.sellMax) / 2);
        profitShare += share * (Math.max(0, Math.min(width, item.sellMax - each.price)) / width);
        if (['blue', 'purple'].includes(item.color) && item.sellMax >= each.price) bad.push(`${each.name}: ${item.name} ${item.sellMax}`);
        if (item.color === 'pink' && (item.sellMin <= each.price || item.sellMax > each.price * 1.3)) bad.push(`${each.name}: ${item.name} ${item.sellMin}–${item.sellMax}`);
        if (['red', 'gold'].includes(item.color) && item.sellMin <= each.price * 1.3) bad.push(`${each.name}: ${item.name} ${item.sellMin}`);
      }
      const rtp = expected / each.price;
      if (rtp < 0.7 || rtp > 0.9) bad.push(`${each.name}: visszatérülés ${(rtp * 100).toFixed(1)}%`);
      if (profitShare < 0.15 || profitShare > 0.35) bad.push(`${each.name}: nyereséges nyitás ${(profitShare * 100).toFixed(1)}%`);
    }
    check('minden ládánál: kék és lila a láda ára alatt, rózsaszín kicsit fölötte, piros és kés még fölötte; 70–90% visszatérülés, 15–35% nyereséges nyitás', bad.length === 0, bad.join(' | '));

    // Gyakorlat: a valódi pénzmozgás (economy.openCrate) 3000 nyitáson.
    const { openCrate } = require(src('services/economy.js'));
    const user = await env.user('Statisztika', 100_000_000);
    const opens = 3000;
    let paid = 0;
    let returned = 0;
    let profitable = 0;
    for (let i = 0; i < opens; i += 1) {
      const each = crates[i % crates.length];
      const result = await openCrate({ guildId: world.guild.id, userId: user.id, crate: each }); // eslint-disable-line no-await-in-loop
      paid += each.price;
      returned += result.item.sellValue;
      if (result.item.sellValue > each.price) profitable += 1;
    }
    const rtp = returned / paid;
    const profitShare = profitable / opens;
    check(`${opens} nyitás: az egyenleg pontosan az árakkal csökkent`, (await env.balance(user)) === 100_000_000 - paid);
    check('a nyitások 15–35%-a nyereséges', profitShare >= 0.15 && profitShare <= 0.35, `${(profitShare * 100).toFixed(1)}%`);
    check('átlagosan kevesebb jön vissza, mint az ár (70–90%)', rtp >= 0.7 && rtp <= 0.9, `${(rtp * 100).toFixed(1)}%`);
  });

  // ---------- Raktár ----------

  async function openInventory(user, options = {}) {
    const command = world.command(raktar, user, options);
    await env.until(() => /Virtuális raktár/.test(command.replyMessage?.title() ?? ''), { maxMs: 10_000 });
    return command;
  }
  async function fillInventory(user, count) {
    for (let i = 0; i < count; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await env.db.raw.run(
        'INSERT INTO user_inventory (guild_id, user_id, crate_id, item_name, rarity, sell_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        world.guild.id, user.id, crate.id, `Teszt skin ${i + 1}`, 'blue', 1000 + i, Date.now() + i,
      );
    }
  }

  await section('RK0 a raktár csak a használójának látszik (a közös válaszkezelőn át, mint élesben)', async () => {
    const user = await env.user('Titkos', 0);
    await fillInventory(user, 3);
    const before = world.messages.length;
    const command = world.command(raktar, user, {});
    const inventoryMessages = () => world.messages.slice(before).filter((m) => !m.deleted && /Virtuális raktár/.test(m.title() ?? ''));
    await env.until(() => inventoryMessages().length > 0, { maxMs: 10_000 });
    const visible = inventoryMessages();
    check('a raktár egyetlen privát üzenetben jelenik meg', visible.length === 1 && visible[0].ephemeral, visible.map((m) => (m.ephemeral ? 'privát' : 'NYILVÁNOS')).join(', ') || 'nincs');
    check('nyilvános üzenet egyáltalán nem keletkezett', world.messages.slice(before).every((m) => m.ephemeral || m.deleted), world.messages.slice(before).map((m) => `${m.ephemeral ? 'privát' : 'nyilvános'}: ${m.text().slice(0, 40)}`).join(' | '));
    check('a parancs válasza maga a privát raktár', command.replyMessage === visible[0]);
    const message = visible[0];
    if (message) {
      world.select(user, message, 'raktar:sell', [message.selects()[0].options[0].value]);
      await env.advance(2000);
      check('eladás után is minden privát', world.messages.slice(before).every((m) => m.ephemeral || m.deleted) && (await itemCount(user)) === 2);
    }
  });

  await section('RK1 raktár: egy tárgy eladása a menüből, oldal eladása megerősítéssel', async () => {
    const user = await env.user('Raktaros', 0);
    await fillInventory(user, 12);
    const command = await openInventory(user);
    const message = command.replyMessage;
    check('privát, 10 tétel az első oldalon', message.ephemeral && message.selects()[0]?.options.length === 10);
    const first = message.selects()[0].options[0];
    world.select(user, message, 'raktar:sell', [first.value]);
    await env.advance(2000);
    check('egy tárgy eladva', (await env.balance(user)) === parseNumber(first.description.split('·')[1]) && (await itemCount(user)) === 11, message.text());
    const before = await env.balance(user);
    world.click(user, message, (b) => b.customId === 'raktar:ask-page');
    await env.advance(1000);
    check('megerősítést kér', /Biztosan/.test(message.title() ?? ''));
    world.click(user, message, 'Igen, eladom');
    world.click(user, message, 'Igen, eladom');
    await env.advance(2000);
    check('az oldal (10 tárgy) egyszer eladva', (await itemCount(user)) === 1 && (await env.balance(user)) > before, `${await itemCount(user)} maradt`);
  });

  await section('RK2 „Összes eladása”: csak a megerősítéskor látott tárgyak kelnek el', async () => {
    const user = await env.user('Ovatos', 100_000);
    await fillInventory(user, 3);
    const command = await openInventory(user);
    const message = command.replyMessage;
    world.click(user, message, (b) => b.customId === 'raktar:ask-all');
    await env.advance(1000);
    check('a megerősítés 3 tárgyat ígér', /\(\*\*3\*\*\)/.test(message.text()), message.text());
    // Közben egy másik csatornában nyit egy ládát (új tárgy érkezik).
    await open(user);
    world.click(user, message, 'Igen, eladom');
    await env.advance(2000);
    check('a megerősítés után érkezett tárgy megmaradt', (await itemCount(user)) === 1, `${await itemCount(user)} maradt`);
  });

  await section('RK3 „Összes eladása” rendben: pontosan a megerősítésben ígért összeg érkezik; Mégsem: semmi nem kel el', async () => {
    const user = await env.user('Kiarusito', 0);
    await fillInventory(user, 15);
    const command = await openInventory(user);
    const message = command.replyMessage;
    world.click(user, message, (b) => b.customId === 'raktar:ask-all');
    await env.advance(1000);
    world.click(user, message, 'Mégsem');
    await env.advance(1000);
    check('Mégsem után minden tárgy megmaradt', (await itemCount(user)) === 15 && /Virtuális raktár/.test(message.title() ?? ''));
    world.click(user, message, (b) => b.customId === 'raktar:ask-all');
    await env.advance(1000);
    const promised = parseNumber(/\*\*([\d\s  ]+)\*\* kreditért/.exec(message.text())?.[1]);
    world.click(user, message, 'Igen, eladom');
    await env.advance(2000);
    check('mind a 15 tárgy eladva', (await itemCount(user)) === 0);
    check('a jóváírt összeg a megerősítésben ígért', (await env.balance(user)) === promised && promised > 0, `${await env.balance(user)} / ${promised}`);
  });

  await section('RK4 a /raktár helyett: „Raktáram” a láda-választóban és „Raktárom” gomb a láda alatt', async () => {
    const user = await env.user('Gyujtogeto', 50_000);
    await fillInventory(user, 2);
    // A láda-választó (autocomplete): üres keresésnél az első elem a raktár.
    const offered = [];
    await lootbox.autocomplete({
      client: world.client,
      options: { getFocused: () => ({ name: 'lada', value: '' }) },
      respond: async (choices) => { offered.push(...choices); },
    });
    check('a láda-választó első eleme a „Raktáram”', offered[0]?.value === 'raktar' && /Raktáram/.test(offered[0]?.name ?? '') && offered.length <= 25, JSON.stringify(offered.slice(0, 2)));
    const searched = [];
    await lootbox.autocomplete({
      client: world.client,
      options: { getFocused: () => ({ name: 'lada', value: crate.name.slice(0, 4).toLowerCase() }) },
      respond: async (choices) => { searched.push(...choices); },
    });
    check('ládanévre keresve a „Raktáram” nem zavar', searched.every((choice) => choice.value !== 'raktar') && searched.some((choice) => choice.value === crate.id), JSON.stringify(searched));
    const before = await env.balance(user);
    const command = world.command(lootbox, user, { lada: 'raktar' });
    await env.until(() => /Virtuális raktár/.test(command.replyMessage?.title() ?? ''), { maxMs: 10_000 });
    check('a „Raktáram” a raktárat nyitja, privátban', command.replyMessage?.ephemeral === true && /Virtuális raktár/.test(command.replyMessage?.title() ?? ''));
    check('nem nyitott ládát, nem vont le kreditet', (await env.balance(user)) === before && (await itemCount(user)) === 2);
    // A láda alatti „Raktárom” gomb: egy másik tag is megnyomhatja, ő a saját raktárát kapja (az index.js kezeli).
    const opened = await open(user);
    const other = await env.user('Kivancsi', 0);
    await fillInventory(other, 1);
    const press = world.press(other, opened.replyMessage, 'lada:raktar');
    check('a láda üzenetének gyűjtője nem kezeli (nem „Ez nem a te nyereményed”)', (await press.delivered) === false);
    await inventoryPanel.openInventory(press);
    await env.until(() => /Virtuális raktár/.test(press.replyMessage?.title() ?? ''), { maxMs: 10_000 });
    check('a gomb megnyomója a saját raktárát kapja, privátban', press.replyMessage?.ephemeral === true && /1 db/.test(press.replyMessage?.text() ?? ''), press.replyMessage?.text());
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
