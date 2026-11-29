// /bolt (2026-11-29-től új): kirakat a napi ajánlattal, vásárlás megerősítéssel és nyugtával, akciós ár, dupla kattintás,
// fedezethiány, éjféli árváltozás, felpróbálás (semmit nem változtat), Gyűjteményem (fel- és levétel), idegen kattintás, a
// régi vásárlások megmaradnak. A bolti kártyák (kirakat, nyugta) a valódi rajzolóval készülnek (a kártyamérő ezeket is
// ellenőrzi); a rangkártya rajzolása lassú, azt egy gyors helyettesítő váltja ki.
const { boot, createRunner, src } = require('./harness.js');
const { real } = require('./clock.js');

(async () => {
  const env = await boot({ seed: 97 });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const raw = () => env.db.raw;
  // A valódi szervernek vannak rangjai (a profilkártya szintszíne a szint-rangból jön); a kamu szerveren üres lista.
  const { Collection } = require('discord.js');
  if (!world.guild.roles) world.guild.roles = { cache: new Collection() };
  const plain = (text) => String(text ?? '').replace(/[\u00a0\u202f]/g, ' ');

  const rankCard = require(src('rankCard.js'));
  const rendered = { own: [], previews: 0 };
  env.stubModule('rankCard.js', {
    ...rankCard,
    async generateRankCard(options) {
      rendered.own.push(options);
      return Buffer.from('kamu-rangkartya');
    },
    async renderThemePreviewBuffer() { rendered.previews += 1; return null; },
    async renderAvatarDecoPreviewBuffer() { rendered.previews += 1; return null; },
  });
  const shop = env.load('shop');
  const { dailyDeals, resolvePrice } = require(src('services/shopDeals.js'));
  const { CARD_THEME_CATALOG, DEAL_LIST: THEME_DEALS, purchaseCardTheme } = require(src('services/cardThemeShop.js'));
  const { DEAL_LIST: AVATAR_DEALS } = require(src('services/avatarDecoShop.js'));
  const { EFFECT_CATALOG, DEAL_LIST: EFFECT_DEALS } = require(src('services/activeEffectShop.js'));

  const todaysDeals = () => dailyDeals({ theme: THEME_DEALS, avatar: AVATAR_DEALS, effect: EFFECT_DEALS }, Date.now()).deals;

  // A bolti kártyák rajzolása valódi időt kér: valódi időben várunk, amíg a nézet elkészül (a virtuális órát nem tekerjük).
  async function settle(predicate, maxMs = 30_000) {
    const deadline = real.dateNow() + maxMs;
    while (real.dateNow() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      if (await predicate()) return true;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { real.setTimeout(resolve, 15); });
    }
    return false;
  }
  async function open(user) {
    const command = world.command(shop, user, {});
    await settle(() => command.replyMessage && !command.replyMessage.loading && command.replyMessage.buttons().length > 0);
    return command.replyMessage;
  }
  // Egy gomb vagy menü, és várakozás, amíg a nézet frissül (a nézet minden lépésnél új szöveget kap).
  async function act(user, message, { button = null, select = null, values = [] } = {}) {
    const before = message.history.length;
    const interaction = select ? world.select(user, message, select, values) : world.click(user, message, button);
    await interaction.delivered;
    await settle(() => message.history.length > before);
    await settle(async () => { await new Promise((resolve) => { real.setTimeout(resolve, 30); }); return true; });
    return interaction;
  }
  const customIdOf = (message, matcher) => message.buttons().find((b) => matcher(b))?.customId;
  const purchasesOf = (user) => raw().all('SELECT shop_item_id AS item, price_paid AS price, item_snapshot_json AS snapshot FROM shop_purchases WHERE user_id = ? ORDER BY id', user.id);
  const equippedTheme = async (user) => (await raw().get('SELECT equipped_card_theme_id AS id FROM user_stats WHERE guild_id = ? AND user_id = ?', world.guild.id, user.id))?.id ?? null;

  await section('B1 kirakat: a napi ajánlat képpel, a három akciós tétel gombja és a kategóriák', async () => {
    const user = await env.user('Nezelodo', 12_345);
    const message = await open(user);
    const deals = todaysDeals();
    check('privát üzenet, a kirakat képével', message.ephemeral === true && message.attachments.size === 1 && [...message.attachments.values()][0].name === 'bolt.png');
    check('a cím és az egyenleg', /CS2 HUN Bolt/.test(message.text()) && /12 345 kredit/.test(plain(message.text())), message.text());
    check('három napi ajánlat, mindegyik a saját kedvezményével', deals.length === 3 && deals.every((deal) => message.buttons().some((b) => b.label.includes(`(-${deal.percent}%)`))), JSON.stringify(message.buttons().map((b) => b.label)));
    check('a kategóriák és a Gyűjteményem gombja', ['Kártyatémák', 'Avatar-díszek', 'Boosterek', 'Gyűjteményem'].every((label) => message.buttons().some((b) => b.label === label)));
    check('a szövegben az áthúzott régi és az akciós ár', deals.every((deal) => message.text().includes(`**${deal.price.toLocaleString('hu-HU')} kredit**`)), message.text());
  });

  await section('B2 a napi ajánlat témájának megvétele: megerősítés, akciós ár, nyugta, rögtön felvéve', async () => {
    const deal = todaysDeals().find((item) => item.kind === 'theme');
    const start = deal.price + 1_000;
    const user = await env.user('Vevo', start);
    const message = await open(user);
    await act(user, message, { button: (b) => b.customId.endsWith(`:item:theme:${deal.itemKey}`) });
    check('a tétel nézete az akciós árral', /Ma ez a napi ajánlat része/.test(message.text()) && message.buttons().some((b) => b.label === `Megveszem · ${deal.price.toLocaleString('hu-HU')}`), message.text());
    await act(user, message, { button: (b) => b.label.startsWith('Megveszem') });
    check('megerősítést kér, még nem vont le semmit', /Biztosan megveszed/.test(message.text()) && (await env.balance(user)) === start, message.text());
    await act(user, message, { button: 'Igen, megveszem' });
    check('a nyugta kép és szöveg', /Sikeres vásárlás/.test(message.text()) && message.attachments.size === 1 && /megtakarítás/.test(message.text()), message.text());
    check('pontosan az akciós ár ment le', (await env.balance(user)) === start - deal.price, String(await env.balance(user)));
    const rows = await purchasesOf(user);
    const snapshot = JSON.parse(rows[0]?.snapshot ?? '{}');
    check('a vásárlás az akciós árral és a kedvezménnyel rögzült', rows.length === 1 && rows[0].item === `card-theme:${deal.itemKey}` && Number(rows[0].price) === deal.price
      && snapshot.basePrice === deal.basePrice && snapshot.dealPercent === deal.percent, JSON.stringify(rows));
    check('a téma rögtön fel is került', (await equippedTheme(user)) === deal.itemKey);
  });

  await section('B3 dupla kattintás a megerősítésen: csak egy vásárlás (booster, ami többször is megvehető)', async () => {
    const effect = EFFECT_CATALOG[0];
    const price = resolvePrice('effect', EFFECT_DEALS, effect.itemId, effect.price).price;
    const user = await env.user('Duplazo', price * 3);
    const message = await open(user);
    await act(user, message, { button: 'Boosterek' });
    await act(user, message, { select: message.selects()[0].customId, values: [effect.itemId] });
    await act(user, message, { button: (b) => b.label.startsWith('Megveszem') });
    const confirmId = customIdOf(message, (b) => b.label === 'Igen, megveszem');
    const first = world.press(user, message, confirmId);
    const second = world.press(user, message, confirmId);
    await Promise.all([first.delivered, second.delivered]);
    await settle(() => /Sikeres vásárlás/.test(message.text()));
    await new Promise((resolve) => { real.setTimeout(resolve, 300); });
    const third = world.press(user, message, confirmId);
    await third.delivered;
    await new Promise((resolve) => { real.setTimeout(resolve, 300); });
    check('csak egyszer vont le', (await env.balance(user)) === price * 2, String(await env.balance(user)));
    check('egy vásárlás rögzült', (await purchasesOf(user)).length === 1);
  });

  await section('B4 fedezethiány: a Megveszem gomb nem nyomható, a hiány látszik', async () => {
    const theme = CARD_THEME_CATALOG[CARD_THEME_CATALOG.length - 1];
    const user = await env.user('Szegeny', 100);
    const message = await open(user);
    await act(user, message, { button: 'Kártyatémák' });
    await act(user, message, { select: message.selects()[0].customId, values: [theme.themeId] });
    const buy = message.buttons().find((b) => b.label.startsWith('Megveszem'));
    check('a gomb letiltva', buy?.disabled === true, JSON.stringify(buy));
    check('kiírja, mennyi hiányzik', /hiányzik/.test(message.text()), message.text());
    // Hamisított (a kliensben nem nyomható) megerősítés: a bolt nem ad megerősítést fedezet nélkül.
    const before = message.history.length;
    const forged = world.press(user, message, buy.customId);
    await forged.delivered;
    await settle(() => message.history.length > before);
    check('nem ad megerősítést, a hiányt írja', !/Biztosan megveszed/.test(message.text()) && /hiányzik/.test(message.content ?? ''), `${message.content} ${message.text()}`);
    check('az egyenleg változatlan', (await env.balance(user)) === 100);
  });

  await section('B5 közben változott ár (pl. éjfélkor lejárt az ajánlat): nem vásárol, nem von le', async () => {
    const deal = todaysDeals().find((item) => item.kind === 'theme');
    const user = await env.user('Ejfel', deal.basePrice * 2);
    let error = null;
    try {
      await purchaseCardTheme({ guildId: world.guild.id, userId: user.id, themeId: deal.itemKey, expectedPrice: deal.price + 100 });
    } catch (caught) {
      error = caught;
    }
    check('a szolgáltatás elutasítja (price_changed)', error?.code === 'price_changed' && /Közben változott az ár/.test(error.message), error?.message);
    check('semmi nem ment le, nincs vásárlás', (await env.balance(user)) === deal.basePrice * 2 && (await purchasesOf(user)).length === 0);
    // A felületen: a megerősítés éjfél előtt jön, a kattintás éjfél után (a bolt nyitva marad), és az ajánlat másik tételre vált.
    const { nextResetAt } = require(src('services/shopDeals.js'));
    await env.advance(nextResetAt(Date.now()) - Date.now() - 60_000);
    const evening = todaysDeals().find((item) => item.kind === 'theme');
    const message = await open(user);
    await act(user, message, { button: (b) => b.customId.endsWith(`:item:theme:${evening.itemKey}`) });
    await act(user, message, { button: (b) => b.label.startsWith('Megveszem') });
    const before = await env.balance(user);
    const tomorrow = resolvePrice('theme', THEME_DEALS, evening.itemKey, evening.basePrice, Date.now() + 2 * 60_000).price;
    await env.advance(2 * 60_000);
    await act(user, message, { button: 'Igen, megveszem' });
    check('a próba éjfélen át ment, és az ár tényleg változott', tomorrow !== evening.price, `${evening.price} -> ${tomorrow}`);
    if (tomorrow !== evening.price) {
      check('a felület az új árat mutatja, nem vont le', /Közben változott az ár/.test(message.text()) && (await env.balance(user)) === before, message.text());
    } else {
      check('ugyanaz az ár maradt: a vásárlás rendben', /Sikeres vásárlás/.test(message.text()), message.text());
    }
  });

  await section('B6 felpróbálás: a saját kártya a kiválasztott témával, semmi nem változik', async () => {
    const theme = CARD_THEME_CATALOG[1];
    const user = await env.user('Proba', 500);
    const message = await open(user);
    await act(user, message, { button: 'Kártyatémák' });
    await act(user, message, { select: message.selects()[0].customId, values: [theme.themeId] });
    rendered.own.length = 0;
    await act(user, message, { button: 'Felpróbálom' });
    check('a saját kártyája a témával készült', rendered.own.length === 1 && rendered.own[0].equippedThemeId === theme.themeId && rendered.own[0].userId === user.id, JSON.stringify(rendered.own.map((o) => o.equippedThemeId)));
    check('a nézet képpel, és szól, hogy semmi nem változott', /Felpróbálás/.test(message.text()) && /semmi nem változott/.test(message.text()) && message.attachments.size === 1, message.text());
    check('nem vett és nem vett fel semmit', (await env.balance(user)) === 500 && (await equippedTheme(user)) === null && (await purchasesOf(user)).length === 0);
  });

  await section('B7 Gyűjteményem: a régi vásárlás is megvan, fel- és levétel', async () => {
    const user = await env.user('Gyujto', 0);
    // Régi (2026-11-29 előtti) vásárlások: akció-mezők nélkül.
    const now = Date.now();
    for (const [item, price] of [['card-theme:dynamic-5', 10_000], ['card-theme:dynamic-10', 15_000], ['avatar-deco:frame:arany', 60_000]]) {
      // eslint-disable-next-line no-await-in-loop
      await raw().run(
        `INSERT INTO shop_purchases (guild_id, user_id, shop_item_id, item_snapshot_json, price_paid, status, reward_state_json, purchased_at, fulfilled_at)
         VALUES (?, ?, ?, ?, ?, 'completed', '{}', ?, ?)`,
        world.guild.id, user.id, item, JSON.stringify({ price }), price, now, now,
      );
    }
    await raw().run('UPDATE user_stats SET equipped_card_theme_id = ? WHERE guild_id = ? AND user_id = ?', 'dynamic-5', world.guild.id, user.id);
    const message = await open(user);
    await act(user, message, { button: 'Gyűjteményem' });
    check('a régi vásárlások látszanak, a felvett jelölve', /⭐ Óceánkék/.test(message.text()) && /Mélytenger/.test(message.text()) && /Arany keret/.test(message.text()), message.text());
    const themeMenu = message.selects().find((s) => s.customId.endsWith(':wear:theme'));
    await act(user, message, { select: themeMenu.customId, values: ['dynamic-10'] });
    check('téma csere', (await equippedTheme(user)) === 'dynamic-10' && /Felvetted/.test(message.content ?? ''), message.content);
    await act(user, message, { select: message.selects().find((s) => s.customId.endsWith(':wear:theme')).customId, values: ['__none__'] });
    check('vissza az alap kinézetre', (await equippedTheme(user)) === null);
    const decoMenu = () => message.selects().find((s) => s.customId.endsWith(':wear:avatar')).customId;
    await act(user, message, { select: decoMenu(), values: ['frame:arany'] });
    const frame = async () => (await raw().get('SELECT equipped_avatar_frame_id AS id FROM user_stats WHERE guild_id = ? AND user_id = ?', world.guild.id, user.id))?.id ?? null;
    check('a keret felvéve', (await frame()) === 'arany');
    await act(user, message, { select: decoMenu(), values: ['frame:arany'] });
    check('újra választva levéve', (await frame()) === null);
    check('a Gyűjteményem egy kreditet sem mozgatott', (await env.balance(user)) === 0 && (await purchasesOf(user)).length === 3);
  });

  await section('B8 aktív booster mellett: a megerősítés figyelmeztet, hogy az új felülírja', async () => {
    const effect = EFFECT_CATALOG.find((entry) => entry.effectType === 'xp_boost');
    const user = await env.user('Boostos', 100_000);
    await raw().run(
      'INSERT INTO user_active_effects (guild_id, user_id, effect_type, magnitude, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      world.guild.id, user.id, 'xp_boost', 1, Date.now() + 3_600_000, Date.now(),
    );
    const message = await open(user);
    await act(user, message, { button: 'Boosterek' });
    await act(user, message, { select: message.selects()[0].customId, values: [effect.itemId] });
    check('a tétel jelzi az aktív boostert', /Már van ilyen aktív boostered/.test(message.text()), message.text());
    await act(user, message, { button: (b) => b.label.startsWith('Megveszem') });
    check('a megerősítés figyelmeztet', /az új felülírja/.test(message.text()), message.text());
  });

  await section('B9 idegen nem használhatja más boltját', async () => {
    const owner = await env.user('Tulaj', 50_000);
    const stranger = await env.user('Idegen', 50_000);
    const message = await open(owner);
    const press = world.click(stranger, message, 'Kártyatémák');
    await press.delivered;
    await settle(() => press.privateTexts().length > 0, 5_000);
    check('privát elutasítás', /csak az használhatja, aki megnyitotta/.test(press.privateTexts().join(' ')), JSON.stringify(press.privateTexts()));
    check('a bolt nézete nem változott', /CS2 HUN Bolt/.test(message.text()));
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
