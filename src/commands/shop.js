const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const { ShopError } = require('../services/shopService');

const VIEW_DETAILS = 'details';
const VIEW_CONFIRM = 'confirm';
const COLLECTOR_TIMEOUT_MS = 4 * 60 * 1000;
const SHOP_COLOR = 0x0f172a;
const SUCCESS_COLOR = 0x16a34a;
const WARNING_COLOR = 0xf59e0b;
const ERROR_COLOR = 0xdc2626;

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
  );
}

function renderView(guild, snapshot, sessionId, state) {
  const embed = state.view === VIEW_CONFIRM
    ? buildConfirmEmbed(guild, snapshot, state.notice)
    : buildDetailsEmbed(guild, snapshot, state.notice);

  return {
    embeds: [embed],
    components: [buildActionRow(snapshot, sessionId, state)],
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
