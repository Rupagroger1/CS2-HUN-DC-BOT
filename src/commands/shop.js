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
  getCardThemeShopState,
  purchaseCardTheme,
  equipCardTheme,
} = require('../services/cardThemeShop');
const {
  EFFECT_CATALOG,
  getEffectShopState,
  purchaseEffectItem,
} = require('../services/activeEffectShop');
const {
  CATALOG: AVATAR_DECO_CATALOG,
  SLOT_LABELS: AVATAR_SLOT_LABELS,
  getAvatarDecoShopState,
  purchaseAvatarDeco,
  equipAvatarDeco,
} = require('../services/avatarDecoShop');
const { getCreditBalance } = require('../services/economy');
const {
  renderThemePreviewBuffer,
  renderAvatarDecoPreviewBuffer,
  renderAvatarDecoCombinedPreviewBuffer,
} = require('../rankCard');
const { OPEN_BUTTON_ID: CARD_EDITOR_BUTTON_ID } = require('../services/cardEditorRelay');

const AVATAR_SLOT_EMOJI = { frame: '🖼️', glow: '✨' };

const VIEW_HOME = 'home';
const VIEW_CATALOG = 'catalog';
const VIEW_DETAILS = 'details';
const DEFAULT_OPTION_VALUE = '__default__';
const COLLECTOR_TIMEOUT_MS = 4 * 60 * 1000;
const SHOP_COLOR = 0xde9b35;
const PREVIEW_FILENAME = 'shop-preview.png';

const CATEGORIES = [
  { key: 'themes', emoji: '🎨', label: 'Rangkártya témák', blurb: 'Egyedi háttér a /rank kártyádhoz - örökre megmarad.' },
  { key: 'avatar', emoji: '🖼️', label: 'Avatar-díszek', blurb: 'Keret és fény az avatarod köré - a kettőt egyszerre is viselheted.' },
  { key: 'effects', emoji: '⚡', label: 'Boosterek & felszerelés', blurb: 'Ideiglenes XP-, kredit- és rablás-bónuszok.' },
];

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatEffectDuration(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return `${hours} óra ${minutes} perc`;
  }
  if (hours > 0) {
    return `${hours} óra`;
  }
  return `${minutes} perc`;
}

function describeEffectMagnitude(entry) {
  switch (entry.effectType) {
    case 'xp_boost':
      return `+${Math.round(entry.magnitude * 100)}% XP`;
    case 'credit_boost':
      return `+${Math.round(entry.magnitude * 100)}% óránkénti kredit`;
    case 'rob_shield':
      return 'Védettség /rablás ellen';
    case 'rob_kit':
      return `+${Math.round(entry.magnitude * 100)}pp zsákmány, felezett bukási büntetés`;
    default:
      return '';
  }
}

function getThemeCatalogEntry(themeId) {
  return CARD_THEME_CATALOG.find((entry) => entry.themeId === themeId) ?? null;
}

function getEffectCatalogEntry(itemId) {
  return EFFECT_CATALOG.find((entry) => entry.itemId === itemId) ?? null;
}

function getAvatarDecoCatalogEntry(compositeId) {
  const [slot, itemId] = String(compositeId ?? '').split(':');
  return AVATAR_DECO_CATALOG.find((entry) => entry.slot === slot && entry.itemId === itemId) ?? null;
}

function buildGuildHeader(guild) {
  return {
    name: 'CS2 HUN • Bolt',
    iconURL: guild?.iconURL?.({ size: 256 }) ?? undefined,
  };
}

function buildNoticeField(notice) {
  if (!notice) {
    return [];
  }

  return [{
    name: 'Visszajelzés',
    value: `${notice.icon} ${notice.text}`,
    inline: false,
  }];
}

async function buildThemePreviewAttachment(themeId) {
  const buffer = await renderThemePreviewBuffer(themeId).catch(() => null);
  return buffer ? new AttachmentBuilder(buffer, { name: PREVIEW_FILENAME }) : null;
}

async function buildAvatarDecoPreviewAttachment(slot, itemId) {
  const buffer = await renderAvatarDecoPreviewBuffer(slot, itemId).catch(() => null);
  return buffer ? new AttachmentBuilder(buffer, { name: PREVIEW_FILENAME }) : null;
}

async function buildAvatarDecoCombinedPreviewAttachment(equipped) {
  const buffer = await renderAvatarDecoCombinedPreviewBuffer(equipped.frame, equipped.glow).catch(() => null);
  return buffer ? new AttachmentBuilder(buffer, { name: PREVIEW_FILENAME }) : null;
}

// A rangkártya-témák és a profildíszek nézetében a weboldalas szerkesztő gombja is itt van (a globális
// gombkezelő nyitja meg; a boltpanel gyűjtője a saját munkamenetén kívüli gombokat figyelmen kívül hagyja).
function buildCategoryNavRow(sessionId, guild = null) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${sessionId}:refresh`).setLabel('Frissítés').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${sessionId}:home`).setLabel('Főmenü').setEmoji('🏠').setStyle(ButtonStyle.Secondary),
  );
  if (guild?.client?.cardEditor?.enabled) {
    row.addComponents(
      new ButtonBuilder().setCustomId(CARD_EDITOR_BUTTON_ID).setLabel('Szerkesztés a weboldalon').setStyle(ButtonStyle.Secondary),
    );
  }
  return row;
}

// --- Home ---

function buildHomeEmbed(guild, balance, notice) {
  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setTitle('CS2 HUN Bolt')
    .setDescription('Válassz kategóriát. Kreditet a /napi paranccsal és aktivitással gyűjthetsz.')
    .addFields(
      { name: 'Egyenleged', value: `**${formatNumber(balance)}**`, inline: false },
      ...CATEGORIES.map((category) => ({
        name: `${category.emoji} ${category.label}`,
        value: category.blurb,
        inline: false,
      })),
      ...buildNoticeField(notice),
    );
}

function buildHomeComponents(sessionId) {
  const row = new ActionRowBuilder().addComponents(
    CATEGORIES.map((category) => new ButtonBuilder()
      .setCustomId(`${sessionId}:category:${category.key}`)
      .setLabel(category.label)
      .setEmoji(category.emoji)
      .setStyle(ButtonStyle.Primary)),
  );
  return [row];
}

async function renderHomeView(guild, balance, sessionId, notice) {
  return {
    embeds: [buildHomeEmbed(guild, balance, notice)],
    components: buildHomeComponents(sessionId),
    files: [],
  };
}

// --- Rangkártya témák ---

function buildThemesCatalogEmbed(guild, themeShopState, notice) {
  const equippedEntry = themeShopState.equippedThemeId
    ? getThemeCatalogEntry(themeShopState.equippedThemeId)
    : null;

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle('🎨 Rangkártya témák')
    .setDescription('Válassz egyedi hátteret a /rank és a /kredit kártyádhoz. A megvett témák megmaradnak – bármikor ingyen válthatsz köztük.')
    .addFields(
      { name: 'Egyenleged', value: `**${formatNumber(themeShopState.balance)}**`, inline: true },
      { name: 'Jelenlegi téma', value: equippedEntry ? `${equippedEntry.emoji} ${equippedEntry.name}` : 'Alapértelmezett', inline: true },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Így néz ki most a kártyád háttere.' });
}

function buildThemesDetailsEmbed(guild, themeShopState, entry, notice) {
  const statusText = entry.equipped
    ? '⭐ Felszerelve'
    : entry.owned
      ? '✅ Megvan - felszerelhető'
      : (entry.canAfford ? '✅ Megvehető' : '❌ Nincs elég kredited');

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle(`${entry.emoji} ${entry.name}`)
    .addFields(
      { name: 'Tier', value: `${entry.emoji} ${entry.tierLabel}`, inline: true },
      { name: 'Ár', value: `**${formatNumber(entry.price)}**`, inline: true },
      { name: 'Egyenleged', value: `**${formatNumber(themeShopState.balance)}**`, inline: true },
      { name: 'Állapot', value: statusText, inline: false },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Vásárláskor a téma azonnal felszerelődik.' });
}

function buildThemesCatalogComponents(sessionId, themeShopState, guild = null) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:select`)
    .setPlaceholder('Válassz egy rangkártya-témát...')
    .addOptions(
      {
        label: 'Alapértelmezett',
        description: 'Az eredeti (ingyenes) kinézet',
        value: DEFAULT_OPTION_VALUE,
        emoji: '🔄',
        default: !themeShopState.equippedThemeId,
      },
      ...themeShopState.catalog.map((entry) => ({
        label: `${entry.emoji} ${entry.name}`,
        description: `${entry.tierLabel} • ${formatNumber(entry.price)} kredit${entry.equipped ? ' • Felszerelve' : (entry.owned ? ' • Megvan' : '')}`,
        value: entry.themeId,
        default: entry.equipped,
      })),
    );

  return [new ActionRowBuilder().addComponents(select), buildCategoryNavRow(sessionId, guild)];
}

function buildThemesDetailsComponents(sessionId, entry) {
  const actionButton = new ButtonBuilder()
    .setCustomId(`${sessionId}:action`)
    .setStyle(entry.equipped ? ButtonStyle.Secondary : ButtonStyle.Success)
    .setDisabled(entry.equipped || (!entry.owned && !entry.canAfford));

  if (entry.equipped) {
    actionButton.setLabel('Felszerelve').setEmoji('⭐');
  } else if (entry.owned) {
    actionButton.setLabel('Felszerelés').setEmoji('🛡️');
  } else {
    actionButton.setLabel('Megvásárlás és felszerelés').setEmoji('🛒');
  }

  return [new ActionRowBuilder().addComponents(
    actionButton,
    new ButtonBuilder().setCustomId(`${sessionId}:back`).setLabel('Vissza').setEmoji('↩️').setStyle(ButtonStyle.Secondary),
  )];
}

async function renderThemesCatalogView(guild, themeShopState, sessionId, notice) {
  const previewThemeId = themeShopState.equippedThemeId ?? themeShopState.catalog[0]?.themeId ?? null;
  const attachment = previewThemeId ? await buildThemePreviewAttachment(previewThemeId) : null;
  const embed = buildThemesCatalogEmbed(guild, themeShopState, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildThemesCatalogComponents(sessionId, themeShopState, guild),
    files: attachment ? [attachment] : [],
  };
}

async function renderThemesDetailsView(guild, themeShopState, entry, sessionId, notice) {
  const attachment = await buildThemePreviewAttachment(entry.themeId);
  const embed = buildThemesDetailsEmbed(guild, themeShopState, entry, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildThemesDetailsComponents(sessionId, entry),
    files: attachment ? [attachment] : [],
  };
}

// --- Boosterek & felszerelés ---

function buildEffectsCatalogEmbed(guild, effectShopState, notice) {
  const activeLines = [...effectShopState.activeEffects.entries()].map(([effectType, info]) => {
    const entry = EFFECT_CATALOG.find((item) => item.effectType === effectType);
    const remaining = Math.max(0, info.expiresAt - Date.now());
    return `${entry?.emoji ?? '⚡'} ${entry?.name ?? effectType} - még **${formatEffectDuration(remaining)}**`;
  });

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle('⚡ Boosterek & felszerelés')
    .setDescription('Ideiglenes hatások: XP- és kreditgyorsítók, illetve /rablás elleni/érdekű felszerelés. Újravásárlás felülírja a még aktív hatást, nem halmozódik.')
    .addFields(
      { name: 'Egyenleged', value: `**${formatNumber(effectShopState.balance)}**`, inline: true },
      { name: 'Aktív hatásaid', value: activeLines.length ? activeLines.join('\n') : 'Nincs aktív hatásod.', inline: false },
      ...buildNoticeField(notice),
    );
}

function buildEffectsDetailsEmbed(guild, effectShopState, entry, notice) {
  const active = effectShopState.activeEffects.get(entry.effectType);
  const statusText = !entry.canAfford
    ? '❌ Nincs elég kredited'
    : (active ? '✅ Megvehető (felülírja az aktív hatást)' : '✅ Megvehető');

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle(`${entry.emoji} ${entry.name}`)
    .setDescription(entry.description)
    .addFields(
      { name: 'Hatás', value: describeEffectMagnitude(entry), inline: true },
      { name: 'Időtartam', value: formatEffectDuration(entry.durationMs), inline: true },
      { name: 'Ár', value: `**${formatNumber(entry.price)}**`, inline: true },
      { name: 'Egyenleged', value: `**${formatNumber(effectShopState.balance)}**`, inline: true },
      { name: 'Állapot', value: statusText, inline: false },
      ...buildNoticeField(notice),
    );
}

function buildEffectsCatalogComponents(sessionId, effectShopState) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:select`)
    .setPlaceholder('Válassz egy boostert vagy felszerelést...')
    .addOptions(
      effectShopState.catalog.map((entry) => ({
        label: `${entry.emoji} ${entry.name}`,
        description: `${formatNumber(entry.price)} kredit • ${formatEffectDuration(entry.durationMs)}`,
        value: entry.itemId,
      })),
    );

  return [new ActionRowBuilder().addComponents(select), buildCategoryNavRow(sessionId)];
}

function buildEffectsDetailsComponents(sessionId, entry) {
  const actionButton = new ButtonBuilder()
    .setCustomId(`${sessionId}:action`)
    .setLabel('Megvásárlás')
    .setEmoji('🛒')
    .setStyle(ButtonStyle.Success)
    .setDisabled(!entry.canAfford);

  return [new ActionRowBuilder().addComponents(
    actionButton,
    new ButtonBuilder().setCustomId(`${sessionId}:back`).setLabel('Vissza').setEmoji('↩️').setStyle(ButtonStyle.Secondary),
  )];
}

async function renderEffectsCatalogView(guild, effectShopState, sessionId, notice) {
  return {
    embeds: [buildEffectsCatalogEmbed(guild, effectShopState, notice)],
    components: buildEffectsCatalogComponents(sessionId, effectShopState),
    files: [],
  };
}

async function renderEffectsDetailsView(guild, effectShopState, entry, sessionId, notice) {
  return {
    embeds: [buildEffectsDetailsEmbed(guild, effectShopState, entry, notice)],
    components: buildEffectsDetailsComponents(sessionId, entry),
    files: [],
  };
}

// --- Avatar-díszek ---

function buildAvatarCatalogEmbed(guild, avatarShopState, notice) {
  const frameEntry = avatarShopState.equipped.frame ? getAvatarDecoCatalogEntry(`frame:${avatarShopState.equipped.frame}`) : null;
  const glowEntry = avatarShopState.equipped.glow ? getAvatarDecoCatalogEntry(`glow:${avatarShopState.equipped.glow}`) : null;

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle('🖼️ Avatar-díszek')
    .setDescription('Keret és fény az avatárod köré a /rank és a /toplista kártyáján – a kettő egyszerre, egymástól függetlenül viselhető. A megvett díszek megmaradnak.')
    .addFields(
      { name: 'Egyenleged', value: `**${formatNumber(avatarShopState.balance)}**`, inline: true },
      {
        name: 'Felszerelve',
        value: [
          `${AVATAR_SLOT_EMOJI.frame} Keret: ${frameEntry ? frameEntry.name : 'Nincs'}`,
          `${AVATAR_SLOT_EMOJI.glow} Fény: ${glowEntry ? glowEntry.name : 'Nincs'}`,
        ].join('\n'),
        inline: true,
      },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Így néz ki most az avatarod.' });
}

function buildAvatarDetailsEmbed(guild, avatarShopState, entry, notice) {
  const statusText = entry.equipped
    ? '⭐ Felszerelve'
    : entry.owned
      ? '✅ Megvan - felszerelhető'
      : (entry.canAfford ? '✅ Megvehető' : '❌ Nincs elég kredited');

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle(`${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.name}`)
    .addFields(
      { name: 'Kategória', value: `${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.slotLabel}`, inline: true },
      { name: 'Ár', value: `**${formatNumber(entry.price)}**`, inline: true },
      { name: 'Egyenleged', value: `**${formatNumber(avatarShopState.balance)}**`, inline: true },
      { name: 'Állapot', value: statusText, inline: false },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Vásárláskor a dísz azonnal felszerelődik - a többi diszed megmarad.' });
}

function buildAvatarCatalogComponents(sessionId, avatarShopState, guild = null) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:select`)
    .setPlaceholder('Válassz egy avatar-díszt...')
    .addOptions(
      avatarShopState.catalog.map((entry) => ({
        label: `${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.name}`,
        description: `${entry.slotLabel} • ${formatNumber(entry.price)} kredit${entry.equipped ? ' • Felszerelve' : (entry.owned ? ' • Megvan' : '')}`,
        value: `${entry.slot}:${entry.itemId}`,
      })),
    );

  return [new ActionRowBuilder().addComponents(select), buildCategoryNavRow(sessionId, guild)];
}

function buildAvatarDetailsComponents(sessionId, entry) {
  const actionButton = new ButtonBuilder()
    .setCustomId(`${sessionId}:action`)
    .setDisabled(!entry.owned && !entry.canAfford);

  if (entry.equipped) {
    actionButton.setLabel('Levétel').setEmoji('🚫').setStyle(ButtonStyle.Secondary);
  } else if (entry.owned) {
    actionButton.setLabel('Felszerelés').setEmoji('🛡️').setStyle(ButtonStyle.Success);
  } else {
    actionButton.setLabel('Megvásárlás és felszerelés').setEmoji('🛒').setStyle(ButtonStyle.Success);
  }

  return [new ActionRowBuilder().addComponents(
    actionButton,
    new ButtonBuilder().setCustomId(`${sessionId}:back`).setLabel('Vissza').setEmoji('↩️').setStyle(ButtonStyle.Secondary),
  )];
}

async function renderAvatarCatalogView(guild, avatarShopState, sessionId, notice) {
  const attachment = await buildAvatarDecoCombinedPreviewAttachment(avatarShopState.equipped);
  const embed = buildAvatarCatalogEmbed(guild, avatarShopState, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildAvatarCatalogComponents(sessionId, avatarShopState, guild),
    files: attachment ? [attachment] : [],
  };
}

async function renderAvatarDetailsView(guild, avatarShopState, entry, sessionId, notice) {
  const attachment = await buildAvatarDecoPreviewAttachment(entry.slot, entry.itemId);
  const embed = buildAvatarDetailsEmbed(guild, avatarShopState, entry, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildAvatarDetailsComponents(sessionId, entry),
    files: attachment ? [attachment] : [],
  };
}

// --- Kategória-dispatch ---

async function loadCategoryState(category, guildId, userId) {
  if (category === 'themes') return getCardThemeShopState({ guildId, userId });
  if (category === 'effects') return getEffectShopState({ guildId, userId });
  if (category === 'avatar') return getAvatarDecoShopState({ guildId, userId });
  return null;
}

async function renderCategoryCatalog(category, guild, categoryState, sessionId, notice) {
  if (category === 'themes') return renderThemesCatalogView(guild, categoryState, sessionId, notice);
  if (category === 'effects') return renderEffectsCatalogView(guild, categoryState, sessionId, notice);
  if (category === 'avatar') return renderAvatarCatalogView(guild, categoryState, sessionId, notice);
  return null;
}

function getCategoryEntry(category, categoryState, itemId) {
  if (category === 'themes') return categoryState?.catalog?.find((entry) => entry.themeId === itemId) ?? getThemeCatalogEntry(itemId);
  if (category === 'effects') return categoryState?.catalog?.find((entry) => entry.itemId === itemId) ?? getEffectCatalogEntry(itemId);
  if (category === 'avatar') return categoryState?.catalog?.find((entry) => `${entry.slot}:${entry.itemId}` === itemId) ?? getAvatarDecoCatalogEntry(itemId);
  return null;
}

async function renderCategoryDetails(category, guild, categoryState, entry, sessionId, notice) {
  if (category === 'themes') return renderThemesDetailsView(guild, categoryState, entry, sessionId, notice);
  if (category === 'effects') return renderEffectsDetailsView(guild, categoryState, entry, sessionId, notice);
  if (category === 'avatar') return renderAvatarDetailsView(guild, categoryState, entry, sessionId, notice);
  return null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setNameLocalization('hu', 'bolt')
    .setDescription('Rangkártya-témák, boosterek és avatárdíszek vásárlása kreditért.'),

  rateLimitMs: 2500,

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: 'A /bolt csak szerveren használható.',
      });
      return;
    }

    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    const state = {
      category: null,
      view: VIEW_HOME,
      notice: null,
      selectedItemId: null,
    };
    let categoryState = null;
    let homeBalance = await getCreditBalance(guildId, userId).catch(() => 0);

    const sessionId = `shop:${interaction.id}`;
    await interaction.reply({
      ...(await renderHomeView(interaction.guild, homeBalance, sessionId, state.notice)),
      flags: MessageFlags.Ephemeral,
    });

    const message = await interaction.fetchReply().catch(() => null);
    if (!message) {
      return;
    }

    const collector = message.createMessageComponentCollector({ time: COLLECTOR_TIMEOUT_MS });

    collector.on('collect', async (componentInteraction) => {
      if (componentInteraction.user.id !== interaction.user.id) {
        await componentInteraction.reply({
          content: 'Ezt a boltpanelt csak a parancs indítója használhatja.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        return;
      }

      if (!componentInteraction.customId.startsWith(`${sessionId}:`)) {
        return;
      }

      try {
        const parts = componentInteraction.customId.split(':');
        const action = parts[2];

        if (action === 'category') {
          const categoryKey = parts[3];
          state.notice = null;
          state.category = categoryKey;
          state.view = VIEW_CATALOG;
          categoryState = await loadCategoryState(categoryKey, guildId, userId);
          await componentInteraction.update(await renderCategoryCatalog(categoryKey, interaction.guild, categoryState, sessionId, state.notice));
          return;
        }

        if (action === 'home') {
          state.notice = null;
          state.category = null;
          state.view = VIEW_HOME;
          homeBalance = await getCreditBalance(guildId, userId).catch(() => homeBalance);
          await componentInteraction.update(await renderHomeView(interaction.guild, homeBalance, sessionId, state.notice));
          return;
        }

        if (action === 'refresh') {
          state.notice = null;
          state.view = VIEW_CATALOG;
          categoryState = await loadCategoryState(state.category, guildId, userId);
          await componentInteraction.update(await renderCategoryCatalog(state.category, interaction.guild, categoryState, sessionId, state.notice));
          return;
        }

        if (action === 'select') {
          const selectedValue = componentInteraction.values?.[0];
          state.notice = null;

          if (state.category === 'themes' && selectedValue === DEFAULT_OPTION_VALUE) {
            await componentInteraction.deferUpdate();
            await equipCardTheme({ guildId, userId, themeId: null });
            state.notice = { icon: '✅', text: 'Visszaálltál az alapértelmezett kártya-kinézetre.' };
            categoryState = await loadCategoryState('themes', guildId, userId);
            await interaction.editReply(await renderThemesCatalogView(interaction.guild, categoryState, sessionId, state.notice));
            return;
          }

          const entry = getCategoryEntry(state.category, categoryState, selectedValue);
          if (!entry) {
            await componentInteraction.reply({ content: 'Ismeretlen item.', flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          state.selectedItemId = selectedValue;
          state.view = VIEW_DETAILS;
          categoryState = await loadCategoryState(state.category, guildId, userId);
          const liveEntry = getCategoryEntry(state.category, categoryState, selectedValue) ?? entry;
          await componentInteraction.update(await renderCategoryDetails(state.category, interaction.guild, categoryState, liveEntry, sessionId, state.notice));
          return;
        }

        if (action === 'back') {
          state.notice = null;
          state.view = VIEW_CATALOG;
          categoryState = await loadCategoryState(state.category, guildId, userId);
          await componentInteraction.update(await renderCategoryCatalog(state.category, interaction.guild, categoryState, sessionId, state.notice));
          return;
        }

        if (action === 'action') {
          await componentInteraction.deferUpdate();
          const itemId = state.selectedItemId;
          const category = state.category;
          const entry = getCategoryEntry(category, categoryState, itemId);
          if (!entry) {
            return;
          }

          try {
            if (category === 'themes') {
              const beforeState = await getCardThemeShopState({ guildId, userId });
              const beforeEntry = beforeState.catalog.find((item) => item.themeId === itemId);
              if (beforeEntry?.owned) {
                await equipCardTheme({ guildId, userId, themeId: itemId });
                state.notice = { icon: '✅', text: `Felszerelted: ${entry.emoji} ${entry.name}.` };
              } else {
                const result = await purchaseCardTheme({ guildId, userId, themeId: itemId });
                state.notice = {
                  icon: '✅',
                  text: `Megvetted és felszerelted: ${entry.emoji} ${entry.name}. Új egyenleged: ${formatNumber(result.balanceAfter)} kredit.`,
                };
              }
            } else if (category === 'effects') {
              const result = await purchaseEffectItem({ guildId, userId, itemId });
              state.notice = {
                icon: '✅',
                text: `Megvetted: ${entry.emoji} ${entry.name}. Aktív eddig: <t:${Math.floor(result.expiresAt / 1000)}:R>. Új egyenleged: ${formatNumber(result.balanceAfter)} kredit.`,
              };
            } else if (category === 'avatar') {
              const beforeState = await getAvatarDecoShopState({ guildId, userId });
              const beforeEntry = beforeState.catalog.find((item) => item.slot === entry.slot && item.itemId === entry.itemId);
              if (beforeEntry?.equipped) {
                await equipAvatarDeco({ guildId, userId, slot: entry.slot, itemId: null });
                state.notice = { icon: '✅', text: `Levetted: ${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.name}.` };
              } else if (beforeEntry?.owned) {
                await equipAvatarDeco({ guildId, userId, slot: entry.slot, itemId: entry.itemId });
                state.notice = { icon: '✅', text: `Felszerelted: ${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.name}.` };
              } else {
                const result = await purchaseAvatarDeco({ guildId, userId, slot: entry.slot, itemId: entry.itemId });
                state.notice = {
                  icon: '✅',
                  text: `Megvetted és felszerelted: ${AVATAR_SLOT_EMOJI[entry.slot]} ${entry.name}. Új egyenleged: ${formatNumber(result.balanceAfter)} kredit.`,
                };
              }
            }
          } catch (error) {
            state.notice = { icon: '⚠️', text: error?.message ?? 'Ismeretlen hiba.' };
          }

          categoryState = await loadCategoryState(category, guildId, userId);
          const liveEntry = getCategoryEntry(category, categoryState, itemId) ?? entry;
          await interaction.editReply(await renderCategoryDetails(category, interaction.guild, categoryState, liveEntry, sessionId, state.notice));
        }
      } catch (error) {
        const messageText = error?.message ?? 'Ismeretlen bolthiba.';
        state.notice = { icon: '⚠️', text: messageText };

        // Ha a componentInteraction meg nincs elismerve (ack), akkor egy sima ephemeral valasz
        // is rendben elismeri - nincs szukseg a teljes nezet ujrarenderelesere. Ha viszont mar
        // deferUpdate/update/reply tortent ra (pl. az 'action' agban), csak az eredeti
        // interaction.editReply()-jat tudjuk meg egyszer szerkeszteni, ezert ott a
        // katalogus/fomenu-nezetet allitjuk vissza a notice-szal - kulonben a gomb "sikertelen
        // interakcio" hibat mutatna a felhasznalonak, meg ha a bolt allapota kozben helyesen
        // helyre is allt.
        if (componentInteraction.deferred || componentInteraction.replied) {
          let fallbackPayload = null;
          if (state.category) {
            state.view = VIEW_CATALOG;
            categoryState = await loadCategoryState(state.category, guildId, userId).catch(() => categoryState);
            fallbackPayload = await renderCategoryCatalog(state.category, interaction.guild, categoryState, sessionId, state.notice).catch(() => null);
          } else {
            state.view = VIEW_HOME;
            homeBalance = await getCreditBalance(guildId, userId).catch(() => homeBalance);
            fallbackPayload = await renderHomeView(interaction.guild, homeBalance, sessionId, state.notice).catch(() => null);
          }

          if (fallbackPayload) {
            await interaction.editReply(fallbackPayload).catch(() => {});
          }
        } else {
          await componentInteraction.reply({ content: messageText, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
      }
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
