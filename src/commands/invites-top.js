const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  escapeMarkdown,
} = require('discord.js');
const { initDatabase } = require('../database');
const { withTimeout } = require('../services/asyncUtils');
const {
  formatNumber,
  pickCompactDisplayName,
  renderRankedListCard,
} = require('../services/leaderboardCard');
const { fetchInviteLeaderboard } = require('../services/inviteLeaderboard');

const PAGE_LIMIT = 10;
const PAGINATION_TIMEOUT_MS = 120_000;
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.INVITES_TOP_RENDER_TIMEOUT_MS ?? '12000', 10);
const INVITES_FETCH_TIMEOUT_MS = Number.parseInt(process.env.INVITES_TOP_FETCH_TIMEOUT_MS ?? '8000', 10);

function chunkArray(list, size) {
  const chunks = [];
  for (let index = 0; index < list.length; index += size) {
    chunks.push(list.slice(index, index + size));
  }
  return chunks;
}

async function loadInviteStats(guildId, userIds) {
  if (!userIds.length) {
    return new Map();
  }

  const db = await initDatabase();
  const statsByUser = new Map();

  for (const chunk of chunkArray(userIds, 100)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.all(
      `
        SELECT inviter_id as inviterId, joins, leaves
        FROM invite_stats
        WHERE guild_id = ? AND inviter_id IN (${placeholders})
      `,
      guildId,
      ...chunk,
    );

    for (const row of rows ?? []) {
      statsByUser.set(row.inviterId, {
        joins: Number(row.joins) || 0,
        leaves: Number(row.leaves) || 0,
      });
    }
  }

  return statsByUser;
}

function buildPagerRow(page, totalPages) {
  const prev = new ButtonBuilder()
    .setCustomId(`invites-top:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(`invites-top:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(page >= totalPages);

  return new ActionRowBuilder().addComponents(prev, next);
}

function buildEmbedPage({ entries, page }) {
  const totalEntries = entries.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_LIMIT));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const offset = (safePage - 1) * PAGE_LIMIT;
  const slice = entries.slice(offset, offset + PAGE_LIMIT);

  const lines = slice.map((entry) => {
    const name = `**${escapeMarkdown(entry.displayName ?? entry.userId)}**`;
    return [
      `**#${entry.rank}** ${name}`,
      `└ Kódhasználat: **${formatNumber(entry.uses)}** • Aktív kód: **${formatNumber(entry.inviteCount)}**`,
      `  Belépés: **${formatNumber(entry.joins)}** • Kilépés: **${formatNumber(entry.leaves)}**`,
    ].join('\n');
  });

  const embed = new EmbedBuilder()
    .setTitle('Meghívó toplista')
    .setColor('#60A5FA')
    .setDescription(lines.join('\n\n'))
    .setFooter({ text: `Oldal ${safePage}/${totalPages}` });

  return {
    page: safePage,
    embeds: [embed],
    files: [],
    components: [buildPagerRow(safePage, totalPages)],
  };
}

function toCardEntries(entries) {
  return entries.map((entry) => ({
    rank: entry.rank,
    userId: entry.userId,
    name: entry.compactName ?? entry.displayName,
    avatarUrl: entry.avatarUrl,
    subText: `${formatNumber(entry.joins)} belépés · ${formatNumber(entry.leaves)} kilépés`,
    valueText: formatNumber(entry.uses),
    valueLabel: `kódhasználat · ${formatNumber(entry.inviteCount)} kód`,
  }));
}

async function buildPage({
  entries, page, guildName, guildIconUrl,
}) {
  const embedFallback = buildEmbedPage({ entries, page });
  const safePage = embedFallback.page;
  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_LIMIT));
  const offset = (safePage - 1) * PAGE_LIMIT;
  const slice = entries.slice(offset, offset + PAGE_LIMIT);

  try {
    const imageBuffer = await withTimeout(
      () => renderRankedListCard({
        title: 'Meghívó toplista',
        subtitle: [guildName, `${formatNumber(entries.length)} meghívó tag`].filter(Boolean).join(' · '),
        iconUrl: guildIconUrl,
        pillLabel: `Oldal ${formatNumber(safePage)}/${formatNumber(totalPages)}`,
        entries: toCardEntries(slice),
      }),
      RENDER_TIMEOUT_MS,
      `Invites-top kep render (${safePage})`,
    );
    const attachment = new AttachmentBuilder(imageBuffer, { name: `invites-top-${safePage}.png` });
    return {
      page: safePage,
      files: [attachment],
      embeds: [],
      components: embedFallback.components,
      fallbackPayload: embedFallback,
    };
  } catch (error) {
    console.error(`Invites-top kép renderelése sikertelen: ${error.message}`);
    return embedFallback;
  }
}

function toMessagePayload(pageData, options = {}) {
  const payload = {
    embeds: pageData.embeds ?? [],
    components: pageData.components ?? [],
  };

  if (pageData.files?.length) {
    payload.files = pageData.files;
    payload.attachments = [];
  } else if (options.clearAttachments) {
    payload.attachments = [];
  }

  return payload;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('invites-top')
    .setDescription('Szerver meghívó toplista használatok szerint, lapozható.')
    .setDescriptionLocalization('hu', 'Szerver meghívó toplista használatok szerint, lapozható.')
    .addIntegerOption((option) => option
      .setName('oldal')
      .setDescription('Kezdő oldal (1...)')
      .setMinValue(1)
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    // Csak valódi, jelenleg is a szerveren lévő tagok: botok, törölt fiókok és kilépett meghívók nélkül.
    let ranked;
    try {
      ({ ranked } = await fetchInviteLeaderboard(interaction.guild, { timeoutMs: INVITES_FETCH_TIMEOUT_MS }));
    } catch (error) {
      await interaction.editReply({
        content: 'Nem tudtam lekérni a meghívókat. Ellenőrizd, hogy a bot rendelkezik-e `Manage Guild` jogosultsággal.',
      });
      return;
    }

    const inviteStatsMap = await loadInviteStats(interaction.guild.id, ranked.map((entry) => entry.userId));

    const entries = ranked.map((entry) => {
      const stats = inviteStatsMap.get(entry.userId);
      const { member, user } = entry;
      const compactName = pickCompactDisplayName(
        member?.displayName,
        user?.globalName,
        user?.username,
      ) || entry.displayName;
      const avatarUrl = member?.displayAvatarURL?.({
        extension: 'png',
        forceStatic: true,
        size: 128,
      }) ?? user?.displayAvatarURL?.({
        extension: 'png',
        forceStatic: true,
        size: 128,
      }) ?? null;

      return {
        userId: entry.userId,
        rank: entry.rank,
        uses: entry.uses,
        inviteCount: entry.codes,
        joins: stats?.joins ?? entry.uses,
        leaves: stats?.leaves ?? 0,
        displayName: entry.displayName,
        compactName,
        avatarUrl,
      };
    });

    if (!entries.length) {
      await interaction.editReply({
        content: 'Nincs toplista adat: nincs aktív meghívóval rendelkező, jelenleg is a szerveren lévő felhasználó.',
      });
      return;
    }

    const guildName = interaction.guild.name;
    const guildIconUrl = interaction.guild.iconURL({ extension: 'png', forceStatic: true, size: 128 });
    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    const initial = await buildPage({
      entries, page, guildName, guildIconUrl,
    });
    page = initial.page;

    const message = await interaction.editReply(toMessagePayload(initial));

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('invites-top:')
      && componentInteraction.user.id === interaction.user.id
      && componentInteraction.message.id === message.id;

    let isUpdating = false;
    const collector = message.createMessageComponentCollector({
      filter,
      time: PAGINATION_TIMEOUT_MS,
    });

    collector.on('collect', async (button) => {
      if (isUpdating) {
        await button.deferUpdate().catch(() => {});
        return;
      }

      isUpdating = true;
      try {
        const [, action, currentPageRaw] = button.customId.split(':');
        const currentPage = Number.parseInt(currentPageRaw, 10) || page;
        const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_LIMIT));
        page = action === 'prev'
          ? Math.max(1, currentPage - 1)
          : Math.min(totalPages, currentPage + 1);

        await button.deferUpdate().catch(() => {});

        const nextPage = await buildPage({
          entries, page, guildName, guildIconUrl,
        });
        page = nextPage.page;

        try {
          await message.edit(toMessagePayload(nextPage));
        } catch (error) {
          console.warn(`Invites-top oldal fallbackra valt: ${error.message}`);
          await message.edit(
            toMessagePayload(nextPage.fallbackPayload ?? nextPage, { clearAttachments: true }),
          ).catch(() => {});
        }
      } catch (error) {
        console.error(`Invites-top lapváltása sikertelen: ${error.message}`);
        await button.followUp({
          content: 'Az oldal betöltése túl sokáig tartott. Próbáld meg újra.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
      } finally {
        isUpdating = false;
      }
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
