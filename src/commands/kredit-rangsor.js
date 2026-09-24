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
const { withTimeout } = require('../services/asyncUtils');
const {
  formatNumber,
  formatCompactNumber,
  pickCompactDisplayName,
  formatFallbackUserLabel,
  renderRankedListCard,
} = require('../services/leaderboardCard');
const { getMemberCreditRanking } = require('../services/memberRankings');

const PAGE_LIMIT = 10;
const PAGINATION_TIMEOUT_MS = 120_000;
const LEADERBOARD_RENDER_MODE = (process.env.KREDIT_RANGSOR_RENDER_MODE ?? 'image').trim().toLowerCase();
const USER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const PAGE_BUILD_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_PAGE_BUILD_TIMEOUT_MS ?? '25000', 10);
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_RENDER_TIMEOUT_MS ?? '12000', 10);
const REPLY_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_REPLY_TIMEOUT_MS ?? '10000', 10);
const COMMAND_TIMEOUT_MS = Math.max(30000, PAGE_BUILD_TIMEOUT_MS + 10000);

// Kreditnél a pontos összeg számít, ezért csak milliárd felett rövidítünk.
function formatCredit(value) {
  return Math.abs(value) >= 1_000_000_000 ? formatCompactNumber(value) : formatNumber(Math.round(value));
}

// Név és avatar: elsősorban a szerveres tagprofilból, különben a Discord felhasználói profilból.
async function resolveIdentity(guild, userId) {
  const member = guild.members.cache.get(userId) ?? null;
  let user = member?.user ?? guild.client.users.cache.get(userId) ?? null;
  if (!user) {
    user = await withTimeout(
      () => guild.client.users.fetch(userId),
      USER_FETCH_TIMEOUT_MS,
      `Kredit rangsor user fetch (${userId})`,
    ).catch(() => null);
  }

  const displayName = pickCompactDisplayName(
    member?.displayName,
    user?.globalName,
    user?.username,
  ) || formatFallbackUserLabel(userId);
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? user?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? null;

  return { displayName, avatarUrl };
}

function buildPagerRow(page, hasNext) {
  const prev = new ButtonBuilder()
    .setCustomId(`kredit-rangsor:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(`kredit-rangsor:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(!hasNext);

  return new ActionRowBuilder().addComponents(prev, next);
}

function buildEmbedFallbackPage(page, totalPages, entries, hasNext) {
  const lines = entries.length
    ? entries.map((entry) => `**#${entry.rank}** ${escapeMarkdown(entry.displayName)} | ${formatCredit(entry.creditBalance)} kredit`)
    : ['Nincs adat.'];

  const embed = new EmbedBuilder()
    .setColor(0xd6b400)
    .setTitle(`💰 Kredit rangsor - Oldal ${page}/${totalPages}`)
    .setDescription(lines.join('\n'));

  return {
    page,
    embeds: [embed],
    files: [],
    components: [buildPagerRow(page, hasNext)],
  };
}

function toCardEntry(entry) {
  const lifetime = Number(entry.creditLifetimeEarned) || 0;
  return {
    rank: entry.rank,
    userId: entry.userId,
    name: entry.displayName,
    avatarUrl: entry.avatarUrl,
    // Az alcímben elég a kerekített érték; a pontos egyenleg jobbra, nagyban látszik.
    subText: lifetime > 0 ? `Összes szerzett: ${formatCompactNumber(lifetime)}` : null,
    valueText: formatCredit(entry.creditBalance),
    valueLabel: 'kredit',
  };
}

// Csak valódi, jelenleg is a szerveren lévő tagok (memberRankings), a helyezés a szűrt sorrendből.
async function buildPage(interaction, requestedPage) {
  const guild = interaction.guild;
  const ranking = await getMemberCreditRanking(guild);
  const totalPages = Math.max(1, Math.ceil(ranking.length / PAGE_LIMIT));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const offset = (page - 1) * PAGE_LIMIT;
  const hasNext = page < totalPages;

  const entries = await Promise.all(ranking.slice(offset, offset + PAGE_LIMIT).map(async (row) => ({
    ...row,
    creditBalance: Number(row.creditBalance) || 0,
    ...(await resolveIdentity(guild, row.userId)),
  })));

  const embedFallback = buildEmbedFallbackPage(page, totalPages, entries, hasNext);

  if (LEADERBOARD_RENDER_MODE !== 'embed' && entries.length) {
    try {
      const imageBuffer = await withTimeout(
        () => renderRankedListCard({
          title: 'Kredit rangsor',
          subtitle: [guild.name, 'egyenleg szerint'].filter(Boolean).join(' · '),
          iconUrl: guild.iconURL({ extension: 'png', forceStatic: true, size: 128 }),
          pillLabel: `Oldal ${formatNumber(page)}/${formatNumber(totalPages)}`,
          entries: entries.map(toCardEntry),
        }),
        RENDER_TIMEOUT_MS,
        `Kredit rangsor kep render (${page})`,
      );
      const attachment = new AttachmentBuilder(imageBuffer, { name: `kredit-rangsor-${page}.png` });
      return {
        page,
        files: [attachment],
        embeds: [],
        components: [buildPagerRow(page, hasNext)],
        fallbackPayload: embedFallback,
      };
    } catch (error) {
      console.error(`Kredit rangsor kép renderelése sikertelen: ${error.message}`);
    }
  }

  return { ...embedFallback, fallbackPayload: embedFallback };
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

async function editInteractionReply(interaction, pageData, label) {
  try {
    return await withTimeout(
      () => interaction.editReply(toMessagePayload(pageData)),
      REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Kredit rangsor reply fallbackra valt: ${error.message}`);
    return interaction.editReply(
      toMessagePayload(pageData.fallbackPayload ?? pageData, { clearAttachments: true }),
    );
  }
}

async function editMessage(message, pageData, label) {
  try {
    await withTimeout(
      () => message.edit(toMessagePayload(pageData)),
      REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Kredit rangsor szerkesztes fallbackra valt: ${error.message}`);
    await message.edit(
      toMessagePayload(pageData.fallbackPayload ?? pageData, { clearAttachments: true }),
    ).catch(() => {});
  }
}

module.exports = {
  timeoutMs: COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: true,
  busyMessage: 'A kredit rangsor még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('kredit-rangsor')
    .setDescription('Szerver kredit-ranglista egyenleg szerint, lapozható.')
    .setDescriptionLocalization('hu', 'Szerver kredit-ranglista egyenleg szerint, lapozható.')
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

    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    let initial;
    try {
      initial = await withTimeout(
        () => buildPage(interaction, page),
        PAGE_BUILD_TIMEOUT_MS,
        `Kredit rangsor oldal epites (${page})`,
      );
      page = initial.page;
    } catch (error) {
      console.error(`Kredit rangsor inicializálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A lista betöltése túl sokáig tartott. Próbáld meg kicsit később.',
      });
      return;
    }

    const message = await editInteractionReply(interaction, initial, `Kredit rangsor reply (${page})`);

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('kredit-rangsor:')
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
        const requestedPage = action === 'prev'
          ? Math.max(1, currentPage - 1)
          : currentPage + 1;

        await button.deferUpdate().catch(() => {});

        const nextPage = await withTimeout(
          () => buildPage(interaction, requestedPage),
          PAGE_BUILD_TIMEOUT_MS,
          `Kredit rangsor oldal epites (${requestedPage})`,
        );
        page = nextPage.page;

        await editMessage(message, nextPage, `Kredit rangsor oldal kuldes (${requestedPage})`);
      } catch (error) {
        console.error(`Kredit rangsor lapváltása sikertelen: ${error.message}`);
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
