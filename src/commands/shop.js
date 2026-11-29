// /bolt – a szerver boltja, 2026-11-29-től új alapokon (a tulajdonos kérése: „valami nagyon profi”, és mindennap legyen miért
// benézni). A tulajdonos választása szerint négy rész:
//   - Kirakat: képes kártya a napi ajánlattal (shopDeals.js: naponta egy téma, egy avatar-dísz és egy booster akcióban,
//     budapesti éjfélig), alatta a kategóriák;
//   - Felpróbálás: vétel előtt a saját /profil kártyádon látod, hogyan néz ki a téma vagy a dísz;
//   - Gyűjteményem: a megvett témák és díszek egy helyen, egy választással felvehetők/levehetők, és az aktív boosterek;
//   - Vásárlási nyugta: a vétel után képes nyugta (ár, megtakarítás, új egyenleg, azonosító).
// A vásárlás mindig megerősítéssel megy (a megerősítés egyszer használható, így a dupla kattintás sem vesz kétszer), az árat
// a bolti szolgáltatás a vásárlás pillanatában számolja, és ha a mutatott ár közben változott, nem vásárol (price_changed).
// A régi vásárlások és a felszerelt tárgyak változatlanok: ugyanazok a táblák és szolgáltatások (cardThemeShop,
// avatarDecoShop, activeEffectShop).
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  AttachmentBuilder,
  MessageFlags,
} = require('discord.js');
const {
  CARD_THEME_CATALOG,
  DEAL_LIST: THEME_DEALS,
  getCardThemeShopState,
  purchaseCardTheme,
  equipCardTheme,
} = require('../services/cardThemeShop');
const {
  EFFECT_CATALOG,
  DEAL_LIST: EFFECT_DEALS,
  getEffectShopState,
  purchaseEffectItem,
} = require('../services/activeEffectShop');
const {
  CATALOG: AVATAR_CATALOG,
  DEAL_LIST: AVATAR_DEALS,
  getAvatarDecoShopState,
  purchaseAvatarDeco,
  equipAvatarDeco,
} = require('../services/avatarDecoShop');
const { getCreditBalance } = require('../services/economy');
const { dailyDeals, resolvePrice } = require('../services/shopDeals');
const { renderStorefrontCard, renderReceiptCard } = require('../services/shopCard');
const { withTimeout } = require('../services/asyncUtils');
const { generateRankCard, renderThemePreviewBuffer, renderAvatarDecoPreviewBuffer } = require('../rankCard');

const SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const RENDER_TIMEOUT_MS = 12_000;
const SHOP_COLOR = 0xde9b35;
const OK_COLOR = 0x22c55e;
const IMAGE_NAME = 'bolt.png';

const KINDS = {
  theme: { emoji: '🎨', label: 'Kártyatémák', single: 'kártyatéma', blurb: 'Háttér a /profil kártyádhoz – örökre a tiéd.' },
  avatar: { emoji: '🖼️', label: 'Avatar-díszek', single: 'avatar-dísz', blurb: 'Keret és fény az avatarod köré – a kettőt egyszerre is viselheted.' },
  effect: { emoji: '⚡', label: 'Boosterek', single: 'booster', blurb: 'Ideiglenes XP-, kredit- és rablás-bónuszok.' },
};
const AVATAR_SLOT = {
  frame: { emoji: '🖼️', label: 'Keret', subtitle: 'Keret az avatarod köré' },
  glow: { emoji: '✨', label: 'Fény', subtitle: 'Fény az avatarod mögé' },
};

const NUMBER = new Intl.NumberFormat('hu-HU');
const credits = (value) => `${NUMBER.format(Math.max(0, Math.round(Number(value) || 0)))} kredit`;
const timeFormat = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Budapest',
});
const clockFormat = new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Budapest' });

// --- Katalógus: a három szolgáltatás tételei egységes alakban ---

function effectVisual(entry) {
  const pct = Math.round(Number(entry.magnitude) * 100);
  switch (entry.effectType) {
    case 'xp_boost': return `+${pct}% XP`;
    case 'credit_boost': return `+${pct}% kredit`;
    case 'rob_shield': return 'Rablásvédelem';
    case 'rob_kit': return 'Rablókészlet';
    default: return 'Booster';
  }
}

function durationText(ms) {
  const minutes = Math.max(0, Math.round(Number(ms) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours} óra ${rest} perc`;
  if (hours) return `${hours} óra`;
  return `${rest} perc`;
}

// Egy tétel: { kind, key, name, emoji, basePrice, subtitle, description, raw }.
function toItem(kind, raw) {
  if (kind === 'theme') {
    return {
      kind, key: raw.themeId, name: raw.name, emoji: raw.emoji ?? '🎨', basePrice: raw.price,
      subtitle: `${raw.tierLabel ?? ''} téma`.trim(), description: 'Háttér a /profil kártyádhoz. Vásárláskor rögtön fel is veszed.', raw,
    };
  }
  if (kind === 'avatar') {
    const slot = AVATAR_SLOT[raw.slot] ?? AVATAR_SLOT.frame;
    return {
      kind, key: `${raw.slot}:${raw.itemId}`, name: raw.name, emoji: slot.emoji, basePrice: raw.price,
      subtitle: slot.subtitle, description: `${slot.subtitle} a /profil kártyádon. Vásárláskor rögtön fel is veszed.`, raw,
    };
  }
  return {
    kind, key: raw.itemId, name: raw.name, emoji: raw.emoji ?? '⚡', basePrice: raw.price,
    subtitle: `${effectVisual(raw)} · ${durationText(raw.durationMs)}`, description: raw.description, raw,
  };
}

const ITEMS = {
  theme: CARD_THEME_CATALOG.map((raw) => toItem('theme', raw)),
  avatar: AVATAR_CATALOG.map((raw) => toItem('avatar', raw)),
  effect: EFFECT_CATALOG.map((raw) => toItem('effect', raw)),
};
const DEAL_LISTS = { theme: THEME_DEALS, avatar: AVATAR_DEALS, effect: EFFECT_DEALS };

function findItem(kind, key) {
  return ITEMS[kind]?.find((item) => item.key === key) ?? null;
}

function priceOf(item, now = Date.now()) {
  return resolvePrice(item.kind, DEAL_LISTS[item.kind], item.key, item.basePrice, now);
}

function priceText(pricing) {
  return pricing.percent > 0
    ? `~~${NUMBER.format(pricing.basePrice)}~~ **${credits(pricing.price)}** (-${pricing.percent}%)`
    : `**${credits(pricing.price)}**`;
}

// --- A tag állapota (egyenleg, megvett és felvett tárgyak, aktív boosterek) ---

async function loadState(guildId, userId) {
  const [themes, avatar, effects] = await Promise.all([
    getCardThemeShopState({ guildId, userId }),
    getAvatarDecoShopState({ guildId, userId }),
    getEffectShopState({ guildId, userId }),
  ]);
  const ownedAvatar = new Set(avatar.catalog.filter((entry) => entry.owned).map((entry) => `${entry.slot}:${entry.itemId}`));
  const equippedAvatar = new Set(avatar.catalog.filter((entry) => entry.equipped).map((entry) => `${entry.slot}:${entry.itemId}`));
  return {
    balance: Number(effects.balance ?? themes.balance ?? 0),
    ownedThemes: new Set(themes.ownedThemeIds ?? []),
    equippedTheme: themes.equippedThemeId ?? null,
    ownedAvatar,
    equippedAvatar,
    activeEffects: effects.activeEffects ?? new Map(),
  };
}

function ownership(state, item) {
  if (item.kind === 'theme') return { owned: state.ownedThemes.has(item.key), equipped: state.equippedTheme === item.key };
  if (item.kind === 'avatar') return { owned: state.ownedAvatar.has(item.key), equipped: state.equippedAvatar.has(item.key) };
  return { owned: false, equipped: false };
}

// --- Képek ---

async function safeRender(label, task) {
  try {
    return await withTimeout(task, RENDER_TIMEOUT_MS, label);
  } catch (error) {
    console.warn(`Bolt: ${label} nem készült el: ${error.message}`);
    return null;
  }
}

function itemPreview(item) {
  if (item.kind === 'theme') return safeRender(`téma-előnézet (${item.key})`, () => renderThemePreviewBuffer(item.key));
  if (item.kind === 'avatar') return safeRender(`dísz-előnézet (${item.key})`, () => renderAvatarDecoPreviewBuffer(item.raw.slot, item.raw.itemId));
  return Promise.resolve(null);
}

// A tag saját profilkártyája, a megadott témával / díszekkel (felpróbálás és a Gyűjteményem képe).
async function renderOwnCard(interaction, overrides = {}) {
  return safeRender('saját profilkártya', async () => {
    const { collectRankCardData } = require('./profil');
    const card = await collectRankCardData(interaction.guild, interaction.user, interaction.member ?? null);
    return generateRankCard({ ...card.cardOptions, ...overrides, avatarUrl: card.avatarUrl });
  });
}

function tryOnOverrides(state, item) {
  if (item.kind === 'theme') return { equippedThemeId: item.key };
  if (item.kind === 'avatar') {
    const [slot, itemId] = item.key.split(':');
    const current = {
      equippedAvatarFrameId: [...state.equippedAvatar].find((key) => key.startsWith('frame:'))?.split(':')[1] ?? null,
      equippedAvatarGlowId: [...state.equippedAvatar].find((key) => key.startsWith('glow:'))?.split(':')[1] ?? null,
    };
    return { ...current, [slot === 'glow' ? 'equippedAvatarGlowId' : 'equippedAvatarFrameId']: itemId };
  }
  return {};
}

function withImage(payload, buffer) {
  if (!buffer) return { ...payload, files: [], attachments: [] };
  payload.embeds[0].setImage(`attachment://${IMAGE_NAME}`);
  return { ...payload, files: [new AttachmentBuilder(buffer, { name: IMAGE_NAME })], attachments: [] };
}

// --- Nézetek ---

function button(sessionId, action, label, { emoji = null, style = ButtonStyle.Secondary, disabled = false } = {}) {
  const built = new ButtonBuilder().setCustomId(`${sessionId}:${action}`).setLabel(label).setStyle(style).setDisabled(disabled);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function navRow(sessionId, { home = true, collection = true, back = null } = {}) {
  const row = new ActionRowBuilder();
  if (back) row.addComponents(button(sessionId, back, 'Vissza', { emoji: '↩️' }));
  if (home) row.addComponents(button(sessionId, 'home', 'Kirakat', { emoji: '🏪' }));
  if (collection) row.addComponents(button(sessionId, 'collection', 'Gyűjteményem', { emoji: '🎒' }));
  return row;
}

function categoryRow(sessionId) {
  return new ActionRowBuilder().addComponents(
    ...Object.entries(KINDS).map(([kind, info]) => button(sessionId, `cat:${kind}`, info.label, { emoji: info.emoji })),
    button(sessionId, 'collection', 'Gyűjteményem', { emoji: '🎒', style: ButtonStyle.Primary }),
  );
}

function dealsOf(now = Date.now()) {
  const plan = dailyDeals({
    theme: ITEMS.theme.map((item) => ({ itemKey: item.key, price: item.basePrice })),
    avatar: ITEMS.avatar.map((item) => ({ itemKey: item.key, price: item.basePrice })),
    effect: ITEMS.effect.map((item) => ({ itemKey: item.key, price: item.basePrice })),
  }, now);
  return {
    endsAt: plan.endsAt,
    deals: plan.deals.map((deal) => ({ ...deal, item: findItem(deal.kind, deal.itemKey) })).filter((deal) => deal.item),
  };
}

function untilText(endsAt, now = Date.now()) {
  const minutes = Math.max(1, Math.round((endsAt - now) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? `még ${hours} óra ${minutes % 60} perc` : `még ${minutes} perc`;
}

async function homeView(ctx, notice = null) {
  const { state, sessionId } = ctx;
  const { endsAt, deals } = dealsOf();
  const lines = [
    `Egyenleged: **${credits(state.balance)}**`,
    '',
    `**🔥 Napi ajánlat** – frissül <t:${Math.floor(endsAt / 1000)}:R>`,
    ...deals.map((deal) => {
      const owned = ownership(state, deal.item).owned;
      return `${deal.item.emoji} **${deal.item.name}** · ${owned ? '✅ már a tiéd' : priceText({ price: deal.price, basePrice: deal.basePrice, percent: deal.percent })}`;
    }),
    '',
    ...Object.values(KINDS).map((info) => `${info.emoji} **${info.label}** – ${info.blurb}`),
    '-# 🎒 A Gyűjteményemben a megvett tárgyaidat egy választással felveheted vagy leveheted.',
  ];
  const embed = new EmbedBuilder().setColor(SHOP_COLOR).setTitle('🏪 CS2 HUN Bolt').setDescription(lines.join('\n'));
  const dealRow = new ActionRowBuilder().addComponents(deals.map((deal) => button(
    sessionId,
    `item:${deal.kind}:${deal.item.key}`,
    `${deal.item.name} (-${deal.percent}%)`,
    { emoji: '🔥', style: ButtonStyle.Success },
  )));
  const previews = await Promise.all(deals.map((deal) => itemPreview(deal.item)));
  const image = await safeRender('kirakat', () => renderStorefrontCard({
    balance: state.balance,
    deals: deals.map((deal, index) => ({
      kind: deal.kind,
      name: deal.item.name,
      subtitle: deal.item.subtitle,
      basePrice: deal.basePrice,
      price: deal.price,
      percent: deal.percent,
      image: previews[index],
      visualText: deal.kind === 'effect' ? effectVisual(deal.item.raw) : null,
      owned: ownership(state, deal.item).owned,
    })),
    resetText: `Az ajánlat éjfélkor frissül · ${untilText(endsAt)}`,
  }));
  const components = deals.length ? [dealRow, categoryRow(sessionId)] : [categoryRow(sessionId)];
  return withImage({ content: notice ?? '', embeds: [embed], components }, image);
}

function catalogView(ctx, kind, notice = null) {
  const { state, sessionId } = ctx;
  const info = KINDS[kind];
  const items = ITEMS[kind];
  const lines = items.map((item) => {
    const { owned, equipped } = ownership(state, item);
    const status = equipped ? '⭐ felvéve' : owned ? '✅ megvan' : priceText(priceOf(item));
    const active = kind === 'effect' ? state.activeEffects.get(item.raw.effectType) : null;
    const activeText = active ? ` · aktív, lejár <t:${Math.floor(active.expiresAt / 1000)}:R>` : '';
    return `${item.emoji} **${item.name}** – ${status}${activeText}`;
  });
  const embed = new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setTitle(`${info.emoji} ${info.label}`)
    .setDescription([info.blurb, '', ...lines, '', `Egyenleged: **${credits(state.balance)}**`].join('\n'))
    .setFooter({ text: 'Válassz egy tételt a részletekhez és a felpróbáláshoz.' });
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:pick:${kind}`)
    .setPlaceholder('Válassz egy tételt…')
    .addOptions(items.slice(0, 25).map((item) => {
      const pricing = priceOf(item);
      const { owned, equipped } = ownership(state, item);
      return {
        label: item.name.slice(0, 100),
        value: item.key,
        emoji: item.emoji,
        description: (equipped ? 'Felvéve' : owned ? 'Megvan' : `${credits(pricing.price)}${pricing.percent ? ` (-${pricing.percent}%)` : ''}`).slice(0, 100),
      };
    }));
  const nav = navRow(sessionId);
  // A témáknál és a díszeknél a weboldalas kártyaszerkesztő gombja is (a globális gombkezelő nyitja meg).
  if (kind !== 'effect') {
    for (const component of ctx.interaction.client?.cardEditor?.buildOpenRow?.()?.components ?? []) nav.addComponents(component);
  }
  return {
    content: notice ?? '',
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(select), nav],
    files: [],
    attachments: [],
  };
}

async function itemView(ctx, item, notice = null) {
  const { state, sessionId } = ctx;
  const pricing = priceOf(item);
  const { owned, equipped } = ownership(state, item);
  const lines = [item.description, ''];
  if (item.kind === 'effect') {
    const active = state.activeEffects.get(item.raw.effectType);
    lines.push(`Hatás: **${effectVisual(item.raw)}**, ${durationText(item.raw.durationMs)} át`);
    if (active) lines.push(`⏳ Már van ilyen aktív boostered, lejár <t:${Math.floor(active.expiresAt / 1000)}:R>. Az új felülírja (mostantól számítva).`);
  }
  if (equipped) lines.push('⭐ **Ez van most rajtad.**');
  else if (owned) lines.push('✅ **Már a tiéd.** Egy gombnyomással felveheted.');
  else {
    lines.push(`Ár: ${priceText(pricing)}`);
    if (pricing.percent) lines.push('🔥 Ma ez a napi ajánlat része!');
    lines.push(`Egyenleged: **${credits(state.balance)}**${state.balance < pricing.price ? ` – még **${credits(pricing.price - state.balance)}** hiányzik` : ''}`);
  }
  const embed = new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setTitle(`${item.emoji} ${item.name}`)
    .setAuthor({ name: KINDS[item.kind].label })
    .setDescription(lines.join('\n'));

  const actions = new ActionRowBuilder();
  if (item.kind === 'effect' || !owned) {
    actions.addComponents(button(sessionId, `confirm:${item.kind}:${item.key}`, `Megveszem · ${NUMBER.format(pricing.price)}`, {
      emoji: '🛒', style: ButtonStyle.Success, disabled: state.balance < pricing.price,
    }));
  } else if (!equipped) {
    actions.addComponents(button(sessionId, `equip:${item.kind}:${item.key}`, 'Felveszem', { emoji: '⭐', style: ButtonStyle.Primary }));
  } else {
    actions.addComponents(button(sessionId, `unequip:${item.kind}:${item.key}`, item.kind === 'theme' ? 'Alap kinézetre váltok' : 'Leveszem', { emoji: '↩️' }));
  }
  if (item.kind !== 'effect') {
    actions.addComponents(button(sessionId, `tryon:${item.kind}:${item.key}`, 'Felpróbálom', { emoji: '👀', style: ButtonStyle.Primary }));
  }
  const image = await itemPreview(item);
  return withImage({
    content: notice ?? '',
    embeds: [embed],
    components: [actions, navRow(sessionId, { back: `cat:${item.kind}` })],
  }, image);
}

async function tryOnView(ctx, item) {
  const { state, sessionId, interaction } = ctx;
  const { owned, equipped } = ownership(state, item);
  const pricing = priceOf(item);
  const embed = new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setTitle(`👀 Felpróbálás: ${item.name}`)
    .setDescription(equipped
      ? 'Ez van most rajtad: így látják a többiek a /profil kártyádat.'
      : `Így nézne ki a /profil kártyád ezzel: **${item.name}**. Csak te látod, semmi nem változott.`);
  const actions = new ActionRowBuilder();
  if (!owned) {
    actions.addComponents(button(sessionId, `confirm:${item.kind}:${item.key}`, `Megveszem · ${NUMBER.format(pricing.price)}`, {
      emoji: '🛒', style: ButtonStyle.Success, disabled: state.balance < pricing.price,
    }));
  } else if (!equipped) {
    actions.addComponents(button(sessionId, `equip:${item.kind}:${item.key}`, 'Felveszem', { emoji: '⭐', style: ButtonStyle.Primary }));
  }
  actions.addComponents(button(sessionId, `item:${item.kind}:${item.key}`, 'Vissza a tételhez', { emoji: '↩️' }));
  const image = await renderOwnCard(interaction, tryOnOverrides(state, item));
  if (!image) embed.setFooter({ text: 'A kártyát most nem sikerült megrajzolni, próbáld újra kicsit később.' });
  return withImage({ content: '', embeds: [embed], components: [actions] }, image);
}

function confirmView(ctx, item, token) {
  const { state, sessionId } = ctx;
  const pricing = priceOf(item);
  const lines = [
    `${item.emoji} **${item.name}** (${KINDS[item.kind].single})`,
    `Ár: ${priceText(pricing)}`,
    `Egyenleged utána: **${credits(state.balance - pricing.price)}**`,
  ];
  if (item.kind === 'effect' && state.activeEffects.get(item.raw.effectType)) {
    lines.push('⚠️ Már van ilyen aktív boostered: az új felülírja (a hatása és az ideje is az újé lesz).');
  }
  if (item.kind !== 'effect') lines.push('Vásárláskor rögtön fel is veszed.');
  const embed = new EmbedBuilder().setColor(SHOP_COLOR).setTitle('🛒 Biztosan megveszed?').setDescription(lines.join('\n'));
  return {
    content: '',
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      button(sessionId, `buy:${token}`, 'Igen, megveszem', { emoji: '✅', style: ButtonStyle.Success }),
      button(sessionId, `item:${item.kind}:${item.key}`, 'Mégse'),
    )],
    files: [],
    attachments: [],
  };
}

async function receiptView(ctx, item, result) {
  const { sessionId } = ctx;
  const extraLine = item.kind === 'effect' && result.expiresAt
    ? ['Aktív eddig', clockFormat.format(new Date(result.expiresAt))]
    : null;
  const [preview] = await Promise.all([itemPreview(item)]);
  const image = await safeRender('nyugta', () => renderReceiptCard({
    kind: item.kind,
    name: item.name,
    image: preview,
    visualText: item.kind === 'effect' ? effectVisual(item.raw) : null,
    pricePaid: result.pricePaid,
    basePrice: result.basePrice,
    percent: result.dealPercent,
    balanceAfter: result.balanceAfter,
    purchasedAtText: timeFormat.format(new Date(result.purchasedAt ?? Date.now())),
    purchaseId: result.purchaseId,
    extraLine,
  }));
  const lines = [`Megvetted: ${item.emoji} **${item.name}** – ${credits(result.pricePaid)}.`];
  if (result.dealPercent) lines.push(`🔥 Napi ajánlat: **${credits(result.basePrice - result.pricePaid)}** megtakarítás.`);
  if (item.kind === 'effect') lines.push(`⏳ Aktív <t:${Math.floor(result.expiresAt / 1000)}:R> lejártáig.`);
  else lines.push('⭐ Már rajtad is van: a /profil kártyádon látszik.');
  lines.push(`Új egyenleged: **${credits(result.balanceAfter)}**`);
  const embed = new EmbedBuilder().setColor(OK_COLOR).setTitle('✅ Sikeres vásárlás').setDescription(lines.join('\n'));
  const actions = new ActionRowBuilder();
  if (item.kind !== 'effect') actions.addComponents(button(sessionId, `tryon:${item.kind}:${item.key}`, 'Megnézem a profilomon', { emoji: '👀', style: ButtonStyle.Primary }));
  actions.addComponents(button(sessionId, 'home', 'Kirakat', { emoji: '🏪' }), button(sessionId, 'collection', 'Gyűjteményem', { emoji: '🎒' }));
  return withImage({ content: '', embeds: [embed], components: [actions] }, image);
}

async function collectionView(ctx, notice = null) {
  const { state, sessionId, interaction } = ctx;
  const themes = ITEMS.theme.filter((item) => state.ownedThemes.has(item.key));
  const decos = ITEMS.avatar.filter((item) => state.ownedAvatar.has(item.key));
  const effects = [...state.activeEffects.entries()];
  const themeLines = themes.length
    ? themes.map((item) => `${state.equippedTheme === item.key ? '⭐' : '▫️'} ${item.name}`).join('\n')
    : '-# Még nincs. Nézz be a 🎨 Kártyatémák közé!';
  const decoLines = decos.length
    ? decos.map((item) => `${state.equippedAvatar.has(item.key) ? '⭐' : '▫️'} ${AVATAR_SLOT[item.raw.slot]?.label}: ${item.name}`).join('\n')
    : '-# Még nincs. Nézz be a 🖼️ Avatar-díszek közé!';
  const effectLines = effects.length
    ? effects.map(([type, effect]) => {
      const item = ITEMS.effect.find((candidate) => candidate.raw.effectType === type && Number(candidate.raw.magnitude) === Number(effect.magnitude))
        ?? ITEMS.effect.find((candidate) => candidate.raw.effectType === type);
      return `⚡ ${item ? `${item.name} (${effectVisual(item.raw)})` : type} – lejár <t:${Math.floor(effect.expiresAt / 1000)}:R>`;
    }).join('\n')
    : '-# Most nincs aktív boostered.';
  const embed = new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setTitle('🎒 Gyűjteményem')
    .setDescription(`⭐ = ez van most rajtad. Lent a menükkel bármikor válthatsz. Egyenleged: **${credits(state.balance)}**`)
    .addFields(
      { name: `🎨 Kártyatémák (${themes.length}/${ITEMS.theme.length})`, value: themeLines, inline: true },
      { name: `🖼️ Avatar-díszek (${decos.length}/${ITEMS.avatar.length})`, value: decoLines, inline: true },
      { name: '⚡ Aktív boosterek', value: effectLines, inline: false },
    );

  const components = [];
  if (themes.length) {
    components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${sessionId}:wear:theme`)
      .setPlaceholder('Kártyatéma felvétele…')
      .addOptions([
        { label: 'Alap kinézet (téma nélkül)', value: '__none__', emoji: '↩️', default: !state.equippedTheme },
        ...themes.slice(0, 24).map((item) => ({ label: item.name, value: item.key, emoji: item.emoji, default: state.equippedTheme === item.key })),
      ])));
  }
  if (decos.length) {
    components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(`${sessionId}:wear:avatar`)
      .setPlaceholder('Avatar-dísz felvétele vagy levétele…')
      .addOptions([
        ...decos.slice(0, 23).map((item) => ({
          label: `${AVATAR_SLOT[item.raw.slot]?.label}: ${item.name}`,
          value: item.key,
          emoji: AVATAR_SLOT[item.raw.slot]?.emoji,
          description: state.equippedAvatar.has(item.key) ? 'Most rajtad van – válaszd ki a levételhez' : 'Felvétel',
        })),
      ])));
  }
  const nav = navRow(sessionId, { collection: false });
  const editorRow = interaction.client?.cardEditor?.buildOpenRow?.() ?? null;
  for (const component of editorRow?.components ?? []) nav.addComponents(component);
  components.push(nav);
  const image = await renderOwnCard(interaction);
  return withImage({ content: notice ?? '', embeds: [embed], components }, image);
}

// --- Műveletek ---

async function equip(ctx, kind, key, wear) {
  const { guildId, userId } = ctx;
  if (kind === 'theme') {
    await equipCardTheme({ guildId, userId, themeId: wear ? key : null });
    return;
  }
  const [slot, itemId] = String(key).split(':');
  await equipAvatarDeco({ guildId, userId, slot, itemId: wear ? itemId : null });
}

async function purchase(ctx, item, expectedPrice) {
  const { guildId, userId } = ctx;
  if (item.kind === 'theme') return purchaseCardTheme({ guildId, userId, themeId: item.key, expectedPrice });
  if (item.kind === 'avatar') return purchaseAvatarDeco({ guildId, userId, slot: item.raw.slot, itemId: item.raw.itemId, expectedPrice });
  return purchaseEffectItem({ guildId, userId, itemId: item.key, expectedPrice });
}

async function refreshState(ctx) {
  ctx.state = await loadState(ctx.guildId, ctx.userId);
}

// Egy gomb vagy menü kezelése. Visszaad: az új nézet (payload).
async function handleAction(ctx, component) {
  const parts = component.customId.slice(ctx.sessionId.length + 1).split(':');
  const [action, kind] = parts;
  const key = parts.slice(2).join(':');

  if (action === 'home') {
    await refreshState(ctx);
    return homeView(ctx);
  }
  if (action === 'collection') {
    await refreshState(ctx);
    return collectionView(ctx);
  }
  if (action === 'cat' && KINDS[kind]) {
    await refreshState(ctx);
    return catalogView(ctx, kind);
  }
  if (action === 'pick' && KINDS[kind]) {
    const item = findItem(kind, String(component.values?.[0] ?? ''));
    if (!item) return catalogView(ctx, kind, '⚠️ Ismeretlen tétel.');
    await refreshState(ctx);
    return itemView(ctx, item);
  }
  if (action === 'wear' && (kind === 'theme' || kind === 'avatar')) {
    const value = String(component.values?.[0] ?? '');
    await refreshState(ctx);
    if (kind === 'theme') {
      if (value === '__none__') {
        await equip(ctx, 'theme', null, false);
        await refreshState(ctx);
        return collectionView(ctx, '✅ Visszaváltottál az alap kinézetre.');
      }
      const item = findItem('theme', value);
      if (!item || !ctx.state.ownedThemes.has(item.key)) return collectionView(ctx, '⚠️ Ez a téma nincs meg neked.');
      await equip(ctx, 'theme', item.key, true);
      await refreshState(ctx);
      return collectionView(ctx, `✅ Felvetted: ${item.emoji} ${item.name}.`);
    }
    const item = findItem('avatar', value);
    if (!item || !ctx.state.ownedAvatar.has(item.key)) return collectionView(ctx, '⚠️ Ez a dísz nincs meg neked.');
    const wearing = ctx.state.equippedAvatar.has(item.key);
    await equip(ctx, 'avatar', item.key, !wearing);
    await refreshState(ctx);
    return collectionView(ctx, wearing ? `✅ Levetted: ${item.name}.` : `✅ Felvetted: ${item.emoji} ${item.name}.`);
  }

  const item = KINDS[kind] ? findItem(kind, key) : null;
  if (action === 'buy') {
    // A megerősítés egyszer használható: a token a megerősítő nézettel született, és itt el is fogy.
    const pending = ctx.pendingBuy;
    ctx.pendingBuy = null;
    if (!pending || pending.token !== kind) {
      await refreshState(ctx);
      return homeView(ctx, '⚠️ Ez a megerősítés már nem érvényes. Válaszd ki újra a tételt.');
    }
    try {
      const result = await purchase(ctx, pending.item, pending.price);
      await refreshState(ctx);
      return receiptView(ctx, pending.item, result);
    } catch (error) {
      await refreshState(ctx);
      return itemView(ctx, pending.item, `⚠️ ${error?.message ?? 'A vásárlás nem sikerült.'}`);
    }
  }
  if (!item) {
    await refreshState(ctx);
    return homeView(ctx, '⚠️ Ismeretlen tétel.');
  }
  await refreshState(ctx);
  if (action === 'item') return itemView(ctx, item);
  if (action === 'tryon') return tryOnView(ctx, item);
  if (action === 'confirm') {
    const { owned } = ownership(ctx.state, item);
    if (owned && item.kind !== 'effect') return itemView(ctx, item, '✅ Ez már a tiéd.');
    const price = priceOf(item).price;
    if (ctx.state.balance < price) return itemView(ctx, item, `⚠️ Még ${credits(price - ctx.state.balance)} hiányzik ehhez.`);
    const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    ctx.pendingBuy = { token, item, price };
    return confirmView(ctx, item, token);
  }
  if (action === 'equip' || action === 'unequip') {
    const { owned } = ownership(ctx.state, item);
    if (!owned) return itemView(ctx, item, '⚠️ Ez még nincs meg neked.');
    await equip(ctx, item.kind, item.key, action === 'equip');
    await refreshState(ctx);
    return itemView(ctx, item, action === 'equip' ? `✅ Felvetted: ${item.name}.` : item.kind === 'theme' ? '✅ Visszaváltottál az alap kinézetre.' : `✅ Levetted: ${item.name}.`);
  }
  return homeView(ctx, '⚠️ Ismeretlen művelet.');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setNameLocalization('hu', 'bolt')
    .setDescription('A bolt: napi ajánlat, kártyatémák, avatar-díszek és boosterek kreditért, felpróbálással.'),

  rateLimitMs: 2500,
  timeoutMs: 60_000,

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({ content: 'A /bolt csak szerveren használható.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ctx = {
      interaction,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      sessionId: `shop:${interaction.id}`,
      state: null,
      pendingBuy: null,
    };
    try {
      await refreshState(ctx);
    } catch (error) {
      console.error(`Bolt betöltése sikertelen: ${error.message}`);
      const balance = await getCreditBalance(ctx.guildId, ctx.userId).catch(() => null);
      await interaction.editReply({ content: `A bolt most nem érhető el. Próbáld újra kicsit később.${balance !== null ? ` (Egyenleged: ${credits(balance)})` : ''}` });
      return;
    }
    const message = await interaction.editReply(await homeView(ctx));
    if (typeof message?.createMessageComponentCollector !== 'function') return;

    const collector = message.createMessageComponentCollector({ time: SESSION_TIMEOUT_MS });
    let busy = false;
    collector.on('collect', async (component) => {
      if (component.user.id !== interaction.user.id) {
        await component.reply({ content: 'Ezt a boltot csak az használhatja, aki megnyitotta. Nyisd meg a sajátodat: `/bolt`.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      // A szerkesztő gombja (card-editor:open) a globális kezelőhöz tartozik.
      if (!component.customId.startsWith(`${ctx.sessionId}:`)) return;
      if (busy) {
        await component.deferUpdate().catch(() => {});
        return;
      }
      busy = true;
      try {
        await component.deferUpdate();
        collector.resetTimer?.();
        const payload = await handleAction(ctx, component);
        await interaction.editReply(payload);
      } catch (error) {
        console.error(`Bolt hiba: ${error.message}`);
        const fallback = await refreshState(ctx).then(() => homeView(ctx, '⚠️ Valami félresikerült, a vásárlásaid nem változtak. Próbáld újra.')).catch(() => null);
        await interaction.editReply(fallback ?? { content: 'A bolt most nem érhető el. Próbáld újra kicsit később.', embeds: [], components: [], files: [], attachments: [] }).catch(() => {});
      } finally {
        busy = false;
      }
    });
    collector.on('end', async () => {
      await interaction.editReply({ components: [] }).catch(() => {});
    });
  },
};
