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
  ShopError,
} = require('../services/cardThemeShop');
const { renderThemePreviewBuffer, DEFAULT_THEME_ID } = require('../rankCard');

const VIEW_CATALOG = 'catalog';
const VIEW_DETAILS = 'details';
const THEME_DEFAULT_OPTION_VALUE = '__default__';
const COLLECTOR_TIMEOUT_MS = 4 * 60 * 1000;
const SHOP_COLOR = 0x0f172a;
const PREVIEW_FILENAME = 'theme-preview.png';

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function getThemeCatalogEntry(themeId) {
  return CARD_THEME_CATALOG.find((entry) => entry.themeId === themeId) ?? null;
}

function buildGuildHeader(guild) {
  return {
    name: 'CS2 HUN • Rangkártya Shop',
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

async function buildPreviewAttachment(themeId) {
  const buffer = await renderThemePreviewBuffer(themeId).catch(() => null);
  return buffer ? new AttachmentBuilder(buffer, { name: PREVIEW_FILENAME }) : null;
}

function buildCatalogEmbed(guild, themeShopState, notice) {
  const equippedEntry = themeShopState.equippedThemeId
    ? getThemeCatalogEntry(themeShopState.equippedThemeId)
    : null;

  const embed = new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle('🎨 Rangkártya Shop')
    .setDescription('Válassz egyedi hátteret a /rank és /kredit-info kártyádhoz. A megvett témák megmaradnak - bármikor ingyen válthatsz köztük.')
    .addFields(
      { name: 'Egyenleged', value: `**${formatNumber(themeShopState.balance)}**\nkredit`, inline: true },
      { name: 'Jelenlegi téma', value: equippedEntry ? `${equippedEntry.emoji} ${equippedEntry.name}` : 'Alapértelmezett', inline: true },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Így néz ki most a kártyád háttere.' });

  return embed;
}

function buildDetailsEmbed(guild, themeShopState, entry, notice) {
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
      { name: 'Ár', value: `**${formatNumber(entry.price)}**\nkredit`, inline: true },
      { name: 'Egyenleged', value: `**${formatNumber(themeShopState.balance)}**\nkredit`, inline: true },
      { name: 'Állapot', value: statusText, inline: false },
      ...buildNoticeField(notice),
    )
    .setImage(`attachment://${PREVIEW_FILENAME}`)
    .setFooter({ text: 'Vásárláskor a téma azonnal felszerelődik.' });
}

function buildCatalogComponents(sessionId, themeShopState) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:select`)
    .setPlaceholder('Válassz egy rangkártya-témát...')
    .addOptions(
      {
        label: 'Alapértelmezett',
        description: 'Az eredeti (ingyenes) kinézet',
        value: THEME_DEFAULT_OPTION_VALUE,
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

  const refreshRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${sessionId}:refresh`)
      .setLabel('Frissítés')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary),
  );

  return [new ActionRowBuilder().addComponents(select), refreshRow];
}

function buildDetailsComponents(sessionId, entry) {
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
    new ButtonBuilder()
      .setCustomId(`${sessionId}:back`)
      .setLabel('Vissza')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary),
  )];
}

async function renderCatalogView(guild, themeShopState, sessionId, notice) {
  const previewThemeId = themeShopState.equippedThemeId ?? DEFAULT_THEME_ID;
  const attachment = await buildPreviewAttachment(previewThemeId);
  const embed = buildCatalogEmbed(guild, themeShopState, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildCatalogComponents(sessionId, themeShopState),
    files: attachment ? [attachment] : [],
  };
}

async function renderDetailsView(guild, themeShopState, entry, sessionId, notice) {
  const attachment = await buildPreviewAttachment(entry.themeId);
  const embed = buildDetailsEmbed(guild, themeShopState, entry, notice);
  if (!attachment) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: buildDetailsComponents(sessionId, entry),
    files: attachment ? [attachment] : [],
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('Rangkártya témák vásárlása kreditért.'),

  rateLimitMs: 2500,

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: 'A /shop csak szerveren használható.',
      });
      return;
    }

    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    let themeShopState = await getCardThemeShopState({ guildId, userId });
    const state = {
      view: VIEW_CATALOG,
      notice: null,
      selectedThemeId: null,
    };

    const sessionId = `shop:${interaction.id}`;
    await interaction.reply({
      ...(await renderCatalogView(interaction.guild, themeShopState, sessionId, state.notice)),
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
          content: 'Ezt a shop panelt csak a parancs indítója használhatja.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        return;
      }

      if (!componentInteraction.customId.startsWith(`${sessionId}:`)) {
        return;
      }

      try {
        const action = componentInteraction.customId.split(':').pop();

        if (action === 'refresh') {
          state.notice = null;
          state.view = VIEW_CATALOG;
          themeShopState = await getCardThemeShopState({ guildId, userId });
          await componentInteraction.update(await renderCatalogView(interaction.guild, themeShopState, sessionId, state.notice));
          return;
        }

        if (action === 'select') {
          const selectedValue = componentInteraction.values?.[0];
          state.notice = null;

          if (selectedValue === THEME_DEFAULT_OPTION_VALUE) {
            await componentInteraction.deferUpdate();
            await equipCardTheme({ guildId, userId, themeId: null });
            state.notice = { icon: '✅', text: 'Visszaálltál az alapértelmezett kártya-kinézetre.' };
            state.view = VIEW_CATALOG;
            themeShopState = await getCardThemeShopState({ guildId, userId });
            await interaction.editReply(await renderCatalogView(interaction.guild, themeShopState, sessionId, state.notice));
            return;
          }

          const entry = getThemeCatalogEntry(selectedValue);
          if (!entry) {
            await componentInteraction.reply({ content: 'Ismeretlen téma.', flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          state.selectedThemeId = selectedValue;
          state.view = VIEW_DETAILS;
          themeShopState = await getCardThemeShopState({ guildId, userId });
          const liveEntry = themeShopState.catalog.find((item) => item.themeId === selectedValue) ?? entry;
          await componentInteraction.update(await renderDetailsView(interaction.guild, themeShopState, liveEntry, sessionId, state.notice));
          return;
        }

        if (action === 'back') {
          state.notice = null;
          state.view = VIEW_CATALOG;
          themeShopState = await getCardThemeShopState({ guildId, userId });
          await componentInteraction.update(await renderCatalogView(interaction.guild, themeShopState, sessionId, state.notice));
          return;
        }

        if (action === 'action') {
          await componentInteraction.deferUpdate();
          const themeId = state.selectedThemeId;
          const entry = getThemeCatalogEntry(themeId);
          if (!entry) {
            return;
          }

          try {
            const beforeState = await getCardThemeShopState({ guildId, userId });
            const beforeEntry = beforeState.catalog.find((item) => item.themeId === themeId);

            if (beforeEntry?.owned) {
              await equipCardTheme({ guildId, userId, themeId });
              state.notice = { icon: '✅', text: `Felszerelted: ${entry.emoji} ${entry.name}.` };
            } else {
              const result = await purchaseCardTheme({ guildId, userId, themeId });
              state.notice = {
                icon: '✅',
                text: `Megvetted és felszerelted: ${entry.emoji} ${entry.name}. Új egyenleged: ${formatNumber(result.balanceAfter)} kredit.`,
              };
            }
          } catch (error) {
            const messageText = error instanceof ShopError
              ? error.message
              : (error?.message ?? 'Ismeretlen hiba.');
            state.notice = { icon: '⚠️', text: messageText };
          }

          themeShopState = await getCardThemeShopState({ guildId, userId });
          const liveEntry = themeShopState.catalog.find((item) => item.themeId === themeId) ?? entry;
          await interaction.editReply(await renderDetailsView(interaction.guild, themeShopState, liveEntry, sessionId, state.notice));
        }
      } catch (error) {
        const messageText = error instanceof ShopError
          ? error.message
          : (error?.message ?? 'Ismeretlen shophiba.');

        state.notice = { icon: '⚠️', text: messageText };
        state.view = VIEW_CATALOG;
        themeShopState = await getCardThemeShopState({ guildId, userId }).catch(() => themeShopState);

        const fallbackPayload = await renderCatalogView(interaction.guild, themeShopState, sessionId, state.notice).catch(() => null);
        if (fallbackPayload) {
          if (componentInteraction.deferred || componentInteraction.replied) {
            await interaction.editReply(fallbackPayload).catch(() => {});
          } else {
            await componentInteraction.reply({ content: messageText, flags: MessageFlags.Ephemeral }).catch(() => {});
          }
        } else if (!componentInteraction.deferred && !componentInteraction.replied) {
          await componentInteraction.reply({ content: messageText, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
      }
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
