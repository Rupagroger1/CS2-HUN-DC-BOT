// /láda-nyitás és /raktár: ládanyitás, eladás / megtartás, dupla kattintás, fedezethiány, raktárból eladás megerősítéssel.
const fs = require('fs');
const path = require('path');
const { boot, createRunner, parseNumber, SRC_ROOT } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 71 });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  // A valódi ládalista (csak olvassuk).
  const crates = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'data', 'crates.json'), 'utf8')).filter((crate) => crate.enabled !== false);
  world.client.crateService = {
    async refreshRuntime() {},
    getEnabledCrates: () => crates,
    getCrateById: (id) => crates.find((crate) => crate.id === id) ?? null,
  };
  const lootbox = env.load('lootbox');
  const raktar = env.load('raktar');
  const crate = crates[0];

  async function open(user, crateId = crate.id) {
    const command = world.command(lootbox, user, { lada: crateId });
    await env.until(() => /Megkaptad|Hiba/.test(command.replyMessage?.title() ?? '') || /Nincs/.test(command.replyMessage?.text() ?? ''), { maxMs: 30_000 });
    return command;
  }
  const itemCount = async (user, { unsold = true } = {}) => {
    const row = await env.db.raw.get(
      `SELECT COUNT(*) AS c FROM user_inventory WHERE guild_id = ? AND user_id = ?${unsold ? ' AND sold_at IS NULL' : ''}`,
      world.guild.id, user.id,
    );
    return Number(row.c);
  };
  const sellValueOf = (message) => parseNumber(/Eladási érték: \*\*([^*]+)\*\*/.exec(message.text())?.[1]);

  await section('LB1 ládanyitás: levonás, tárgy a raktárban, pontos kiírás', async () => {
    const user = await env.user('Ladanyito', 50_000);
    const command = await open(user);
    const message = command.replyMessage;
    check('a nyeremény kiírva', /Megkaptad/.test(message.title()), message.text());
    check('az ár levonva', (await env.balance(user)) === 50_000 - crate.price);
    check('a kiírt új egyenleg pontos', new RegExp(`Új egyenleg: \\*\\*${(50_000 - crate.price).toLocaleString('hu-HU')}\\*\\*`).test(message.text()), message.text());
    check('a tárgy a raktárba került', (await itemCount(user)) === 1);
  });

  await section('LB2 Eladás gomb (dupla kattintással is): egyszeri jóváírás', async () => {
    const user = await env.user('Elado', 50_000);
    const command = await open(user);
    const message = command.replyMessage;
    const value = sellValueOf(message);
    world.click(user, message, 'ELADÁS');
    world.click(user, message, 'ELADÁS');
    await env.advance(3000);
    check('az eladási érték egyszer jóváírva', (await env.balance(user)) === 50_000 - crate.price + value, `${await env.balance(user)} (érték: ${value})`);
    check('a tárgy eladottnak jelölve', (await itemCount(user)) === 0);
  });

  await section('LB3 Megtartás és lejárat: a tárgy a raktárban marad', async () => {
    const user = await env.user('Gyujto', 50_000);
    const kept = await open(user);
    world.click(user, kept.replyMessage, 'Raktárban hagyom');
    await env.advance(1000);
    const expired = await open(user);
    await env.advance(61_000);
    check('mindkét tárgy a raktárban', (await itemCount(user)) === 2);
    check('a lejárt üzeneten nem marad gomb', expired.replyMessage.activeButtons().length === 0);
    check('csak a két láda ára vonódott le', (await env.balance(user)) === 50_000 - 2 * crate.price);
  });

  await section('LB4 fedezethiány és idegen kattintás', async () => {
    const poor = await env.user('Nincspenz', crate.price - 1);
    const command = await open(poor);
    check('fedezethiánynál hibaüzenet, nincs tárgy', /Hiba/.test(command.replyMessage?.title() ?? '') && (await itemCount(poor)) === 0 && (await env.balance(poor)) === crate.price - 1, command.replyMessage?.text());
    const owner = await env.user('Tulaj', 50_000);
    const stranger = await env.user('Kivancsi', 50_000);
    const opened = await open(owner);
    const click = world.click(stranger, opened.replyMessage, 'ELADÁS');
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
      if (i % 2 === 0) {
        expected += sellValueOf(command.replyMessage);
        world.click(user, command.replyMessage, 'ELADÁS');
        await env.advance(1500); // eslint-disable-line no-await-in-loop
      }
      if ((await env.balance(user)) !== expected) wrong += 1; // eslint-disable-line no-await-in-loop
    }
    check('25 nyitásból minden egyenleg pontos', wrong === 0, `${wrong} eltérés`);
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

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
