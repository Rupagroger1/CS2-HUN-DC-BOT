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
const { ShopError } = require('../services/shopService');
const {
  CARD_THEME_CATALOG,
  getCardThemeShopState,
  purchaseCardTheme,
  equipCardTheme,
} = require('../services/cardThemeShop');
const { renderThemePreviewBuffer } = require('../rankCard');

const VIEW_DETAILS = 'details';
const VIEW_CONFIRM = 'confirm';
const VIEW_THEME_CATALOG = 'theme_catalog';
const VIEW_THEME_DETAILS = 'theme_details';
const THEME_DEFAULT_OPTION_VALUE = '__default__';
const COLLECTOR_TIMEOUT_MS = 4 * 60 * 1000;
const SHOP_COLOR = 0x0f172a;
const SUCCESS_COLOR = 0x16a34a;
const WARNING_COLOR = 0xf59e0b;
const ERROR_COLOR = 0xdc2626;

function getThemeCatalogEntry(themeId) {
  return CARD_THEME_CATALOG.find((entry) => entry.themeId === themeId) ?? null;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

async function resolveMember(interaction) {
  if (!interaction.guild || !interaction.user?.id) {
    return null;
  }

  return (interaction.member?.id === interaction.user.id ? interaction.member : null)
    ?? interaction.guild.members.cache.get(interaction.user.id)
    ?? interaction.guild.members.fetch(interaction.user.id).catch(() => null);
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

function buildGuildHeader(guild) {
  return {
    name: 'CS2 HUN • Credit Shop',
    iconURL: guild?.iconURL?.({ size: 256 }) ?? undefined,
  };
}

function getStatusPresentation(snapshot) {
  const item = snapshot.item;
  const missingCredits = Math.max(0, item.price - snapshot.balance);

  switch (item.availability.status) {
    case 'available':
      return {
        color: SUCCESS_COLOR,
        shortLabel: '✅ Megvehető',
        actionLabel: 'Megvásárlás',
        actionEmoji: '🛒',
      };
    case 'insufficient_credits':
      return {
        color: ERROR_COLOR,
        shortLabel: '❌ Nem megvehető',
        actionLabel: 'Nincs elég kredit',
        actionEmoji: '🔒',
        missingCredits,
      };
    case 'already_owned':
      return {
        color: WARNING_COLOR,
        shortLabel: '⚠️ Már megvan',
        actionLabel: 'Már megvan',
        actionEmoji: '👑',
      };
    case 'pending':
      return {
        color: WARNING_COLOR,
        shortLabel: '⚠️ Folyamatban',
        actionLabel: 'Folyamatban',
        actionEmoji: '⏳',
      };
    default:
      return {
        color: SHOP_COLOR,
        shortLabel: '⚠️ Nem elérhető',
        actionLabel: 'Nem elérhető',
        actionEmoji: '🔒',
      };
  }
}

function buildDetailsEmbed(guild, snapshot, notice) {
  const item = snapshot.item;
  const status = getStatusPresentation(snapshot);
  const embed = new EmbedBuilder()
    .setColor(status.color)
    .setAuthor(buildGuildHeader(guild))
    .addFields(
      {
        name: 'Megvehető rangok kreditért',
        value: `<@&${item.roleId}>`,
        inline: false,
      },
      {
        name: 'Egyenleged',
        value: `**${formatNumber(snapshot.balance)}**\nkredit`,
        inline: true,
      },
      {
        name: 'Ár',
        value: `**${formatNumber(item.price)}**\nkredit`,
        inline: true,
      },
      {
        name: 'Státusz',
        value: status.shortLabel,
        inline: true,
      },
      ...buildNoticeField(notice),
    );

  if (Number.isFinite(status.missingCredits) && status.missingCredits > 0) {
    embed.addFields({
      name: 'Hiányzó kredit',
      value: `**${formatNumber(status.missingCredits)} kredit**`,
      inline: false,
    });
  }

  if (item.purchasedAt) {
    embed.addFields({
      name: 'Megvásárolva',
      value: `<t:${Math.floor(item.purchasedAt / 1000)}:F>`,
      inline: false,
    });
  }

  return embed;
}

function buildConfirmEmbed(guild, snapshot, notice) {
  const item = snapshot.item;
  const balanceAfter = Math.max(0, snapshot.balance - item.price);

  return new EmbedBuilder()
    .setColor(SUCCESS_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .addFields(
      {
        name: 'Megvehető rangok kreditért',
        value: `<@&${item.roleId}>`,
        inline: false,
      },
      {
        name: 'Egyenleged',
        value: `**${formatNumber(snapshot.balance)}**\nkredit`,
        inline: true,
      },
      {
        name: 'Ár',
        value: `**${formatNumber(item.price)}**\nkredit`,
        inline: true,
      },
      {
        name: 'Vásárlás után',
        value: `**${formatNumber(balanceAfter)}**\nkredit`,
        inline: true,
      },
      ...buildNoticeField(notice),
    )
    .setFooter({ text: 'A megerősítés után a VIP rangot azonnal megkapod.' });
}

function buildActionRow(snapshot, sessionId, state) {
  const status = getStatusPresentation(snapshot);

  if (state.view === VIEW_CONFIRM) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${sessionId}:confirm`)
        .setLabel('Megerősítem')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`${sessionId}:cancel`)
        .setLabel('Vissza')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary),
    );
  }

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${sessionId}:buy`)
      .setLabel(status.actionLabel)
      .setEmoji(status.actionEmoji)
      .setStyle(snapshot.item.availability.canPurchase ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(!snapshot.item.availability.canPurchase),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:refresh`)
      .setLabel('Frissítés')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:themes`)
      .setLabel('Rangkártya témák')
      .setEmoji('🎨')
      .setStyle(ButtonStyle.Secondary),
  );
}

function buildThemeSelectRow(sessionId, themeShopState) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${sessionId}:theme_select`)
    .setPlaceholder('Válassz egy rangkártya-témát...')
    .addOptions(
      {
        label: 'Alapértelmezett',
        description: 'Vissza az eredeti (ingyenes) kinézetre',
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

  return new ActionRowBuilder().addComponents(select);
}

function buildThemeCatalogEmbed(guild, themeShopState, notice) {
  const equippedEntry = themeShopState.equippedThemeId
    ? getThemeCatalogEntry(themeShopState.equippedThemeId)
    : null;

  return new EmbedBuilder()
    .setColor(SHOP_COLOR)
    .setAuthor(buildGuildHeader(guild))
    .setTitle('🎨 Rangkártya témák')
    .setDescription('Válassz egy hátteret a /rank és /kredit-info kártyádhoz. A megvett témák megmaradnak, bármikor válthatsz köztük ingyen.')
    .addFields(
      {
        name: 'Egyenleged',
        value: `**${formatNumber(themeShopState.balance)}**\nkredit`,
        inline: true,
      },
      {
        name: 'Jelenlegi téma',
        value: equippedEntry ? `${equippedEntry.emoji} ${equippedEntry.name}` : 'Alapértelmezett',
        inline: true,
      },
      ...buildNoticeField(notice),
    );
}

function buildThemeDetailsEmbed(guild, themeShopState, entry, notice) {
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
    .setImage('attachment://theme-preview.png')
    .setFooter({ text: 'Vásárláskor a téma azonnal felszerelődik.' });
}

function buildThemeDetailsActionRow(sessionId, entry) {
  const actionButton = new ButtonBuilder()
    .setCustomId(`${sessionId}:theme_action`)
    .setStyle(entry.equipped ? ButtonStyle.Secondary : ButtonStyle.Success)
    .setDisabled(entry.equipped || (!entry.owned && !entry.canAfford));

  if (entry.equipped) {
    actionButton.setLabel('Felszerelve').setEmoji('⭐');
  } else if (entry.owned) {
    actionButton.setLabel('Felszerelés').setEmoji('🛡️');
  } else {
    actionButton.setLabel('Megvásárlás és felszerelés').setEmoji('🛒');
  }

  return new ActionRowBuilder().addComponents(
    actionButton,
    new ButtonBuilder()
      .setCustomId(`${sessionId}:theme_back`)
      .setLabel('Vissza a témákhoz')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary),
  );
}

function renderView(guild, snapshot, sessionId, state) {
  const embed = state.view === VIEW_CONFIRM
    ? buildConfirmEmbed(guild, snapshot, state.notice)
    : buildDetailsEmbed(guild, snapshot, state.notice);

  return {
    embeds: [embed],
    components: [buildActionRow(snapshot, sessionId, state)],
    files: [],
  };
}

function renderThemeCatalogView(guild, themeShopState, sessionId, state) {
  const embed = buildThemeCatalogEmbed(guild, themeShopState, state.notice);
  const backRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${sessionId}:theme_vip_back`)
      .setLabel('Vissza a VIP ranghoz')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary),
  );

  return {
    embeds: [embed],
    components: [buildThemeSelectRow(sessionId, themeShopState), backRow],
    files: [],
  };
}

async function renderThemeDetailsView(guild, themeShopState, entry, sessionId, state) {
  const buffer = await renderThemePreviewBuffer(entry.themeId).catch(() => null);
  const embed = buildThemeDetailsEmbed(guild, themeShopState, entry, state.notice);
  if (!buffer) {
    embed.setImage(null);
  }

  return {
    embeds: [embed],
    components: [buildThemeDetailsActionRow(sessionId, entry)],
    files: buffer ? [new AttachmentBuilder(buffer, { name: 'theme-preview.png' })] : [],
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('VIP rang vásárlása kreditért.'),

  rateLimitMs: 2500,

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: 'A /shop csak szerveren használható.',
      });
      return;
    }

    const shopService = interaction.client.shopService;
    if (!shopService) {
      await interaction.reply({
        content: 'A shop rendszer nincs inicializálva.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let member = await resolveMember(interaction);
    if (!member) {
      await interaction.reply({
        content: 'Nem sikerült betölteni a tagságodat a shophoz.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let snapshot = await shopService.getCatalogForUser({
      guild: interaction.guild,
      member,
    });

    const state = {
      view: VIEW_DETAILS,
      notice: null,
    };

    const sessionId = `shop:${interaction.id}`;
    await interaction.reply({
      ...renderView(interaction.guild, snapshot, sessionId, state),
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
          state.view = VIEW_DETAILS;
          member = await resolveMember(interaction) ?? member;
          snapshot = await shopService.getCatalogForUser({
            guild: interaction.guild,
            member,
          });
          await componentInteraction.update(renderView(interaction.guild, snapshot, sessionId, state));
          return;
        }

        if (action === 'buy') {
          state.notice = null;
          state.view = snapshot.item.availability.canPurchase ? VIEW_CONFIRM : VIEW_DETAILS;

          if (!snapshot.item.availability.canPurchase) {
            state.notice = {
              icon: snapshot.item.availability.icon,
              text: snapshot.item.availability.reason,
            };
          }

          await componentInteraction.update(renderView(interaction.guild, snapshot, sessionId, state));
          return;
        }

        if (action === 'cancel') {
          state.notice = null;
          state.view = VIEW_DETAILS;
          member = await resolveMember(interaction) ?? member;
          snapshot = await shopService.getCatalogForUser({
            guild: interaction.guild,
            member,
          });
          await componentInteraction.update(renderView(interaction.guild, snapshot, sessionId, state));
          return;
        }

        if (action === 'confirm') {
          await componentInteraction.deferUpdate();

          try {
            const result = await shopService.purchaseVip({
              guild: interaction.guild,
              member,
            });

            state.notice = {
              icon: '✅',
              text: `Sikeres vásárlás. Megkaptad a <@&${result.roleId}> rangot. Új egyenleged: ${formatNumber(result.balanceAfter)} kredit.`,
            };
          } catch (error) {
            const messageText = error instanceof ShopError
              ? error.message
              : (error?.message ?? 'Ismeretlen shophiba.');

            state.notice = {
              icon: error?.code === 'insufficient_credits' ? '❌' : '⚠️',
              text: messageText,
            };
          }

          state.view = VIEW_DETAILS;
          member = await resolveMember(interaction) ?? member;
          snapshot = await shopService.getCatalogForUser({
            guild: interaction.guild,
            member,
          });

          await interaction.editReply(renderView(interaction.guild, snapshot, sessionId, state));
          return;
        }

        if (action === 'themes') {
          state.notice = null;
          state.view = VIEW_THEME_CATALOG;
          const themeShopState = await getCardThemeShopState({
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
          await componentInteraction.update(renderThemeCatalogView(interaction.guild, themeShopState, sessionId, state));
          return;
        }

        if (action === 'theme_vip_back') {
          state.notice = null;
          state.view = VIEW_DETAILS;
          member = await resolveMember(interaction) ?? member;
          snapshot = await shopService.getCatalogForUser({
            guild: interaction.guild,
            member,
          });
          await componentInteraction.update(renderView(interaction.guild, snapshot, sessionId, state));
          return;
        }

        if (action === 'theme_select') {
          const selectedValue = componentInteraction.values?.[0];
          state.notice = null;

          if (selectedValue === THEME_DEFAULT_OPTION_VALUE) {
            await componentInteraction.deferUpdate();
            await equipCardTheme({
              guildId: interaction.guildId,
              userId: interaction.user.id,
              themeId: null,
            });
            state.notice = { icon: '✅', text: 'Visszaálltál az alapértelmezett kártya-kinézetre.' };
            state.view = VIEW_THEME_CATALOG;
            const themeShopState = await getCardThemeShopState({
              guildId: interaction.guildId,
              userId: interaction.user.id,
            });
            await interaction.editReply(renderThemeCatalogView(interaction.guild, themeShopState, sessionId, state));
            return;
          }

          const entry = getThemeCatalogEntry(selectedValue);
          if (!entry) {
            await componentInteraction.reply({ content: 'Ismeretlen téma.', flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          state.selectedThemeId = selectedValue;
          state.view = VIEW_THEME_DETAILS;
          const themeShopState = await getCardThemeShopState({
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
          const liveEntry = themeShopState.catalog.find((item) => item.themeId === selectedValue) ?? entry;
          await componentInteraction.update(
            await renderThemeDetailsView(interaction.guild, themeShopState, liveEntry, sessionId, state),
          );
          return;
        }

        if (action === 'theme_back') {
          state.notice = null;
          state.view = VIEW_THEME_CATALOG;
          const themeShopState = await getCardThemeShopState({
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
          await componentInteraction.update(renderThemeCatalogView(interaction.guild, themeShopState, sessionId, state));
          return;
        }

        if (action === 'theme_action') {
          await componentInteraction.deferUpdate();
          const themeId = state.selectedThemeId;
          const entry = getThemeCatalogEntry(themeId);
          if (!entry) {
            return;
          }

          try {
            const beforeState = await getCardThemeShopState({
              guildId: interaction.guildId,
              userId: interaction.user.id,
            });
            const beforeEntry = beforeState.catalog.find((item) => item.themeId === themeId);

            if (beforeEntry?.owned) {
              await equipCardTheme({ guildId: interaction.guildId, userId: interaction.user.id, themeId });
              state.notice = { icon: '✅', text: `Felszerelted: ${entry.emoji} ${entry.name}.` };
            } else {
              const result = await purchaseCardTheme({ guildId: interaction.guildId, userId: interaction.user.id, themeId });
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

          const themeShopState = await getCardThemeShopState({
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
          const liveEntry = themeShopState.catalog.find((item) => item.themeId === themeId) ?? entry;
          await interaction.editReply(
            await renderThemeDetailsView(interaction.guild, themeShopState, liveEntry, sessionId, state),
          );
        }
      } catch (error) {
        const messageText = error instanceof ShopError
          ? error.message
          : (error?.message ?? 'Ismeretlen shophiba.');

        if (componentInteraction.deferred || componentInteraction.replied) {
          state.notice = {
            icon: '⚠️',
            text: messageText,
          };
          state.view = VIEW_DETAILS;
          await interaction.editReply(renderView(interaction.guild, snapshot, sessionId, state)).catch(() => {});
        } else {
          await componentInteraction.reply({
            content: messageText,
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
        }
      }
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
