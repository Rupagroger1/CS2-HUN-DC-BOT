const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { computeProfileLevel } = require('../progression');
const { withTimeout } = require('../services/asyncUtils');
const {
  formatNumber,
  formatCompactNumber,
  pickCompactDisplayName,
  formatFallbackUserLabel,
  renderRankedListCard,
} = require('../services/leaderboardCard');
const { getMemberProfileRanking } = require('../services/memberRankings');

const TOPLIST_LIMIT = (() => {
  const raw = Number.parseInt(process.env.TOPLIST_ITEMS_PER_PAGE ?? '10', 10);
  if (!Number.isFinite(raw)) return 10;
  return Math.min(10, Math.max(5, raw));
})();
const TOPLIST_RENDER_MODE = (process.env.TOPLIST_RENDER_MODE ?? 'embed').trim().toLowerCase();
const PAGINATION_TIMEOUT_MS = 120_000;
const TOPLIST_USER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const TOPLIST_PAGE_BUILD_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_PAGE_BUILD_TIMEOUT_MS ?? '25000', 10);
const TOPLIST_RENDER_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_RENDER_TIMEOUT_MS ?? '12000', 10);
const TOPLIST_REPLY_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_REPLY_TIMEOUT_MS ?? '10000', 10);
const TOPLIST_COMMAND_TIMEOUT_MS = Math.max(30000, TOPLIST_PAGE_BUILD_TIMEOUT_MS + 10000);
const MAX_FIELD_VALUE_LENGTH = 1024;

// Név és avatar egy rangsor-sorhoz: elsősorban a szerveres tagprofilból; ha a taglista épp nem
// teljes és valaki nincs a cache-ben, a Discord felhasználói profiljából.
async function resolveIdentity(guild, userId) {
  const member = guild.members.cache.get(userId) ?? null;
  let user = member?.user ?? guild.client.users.cache.get(userId) ?? null;
  if (!user) {
    user = await withTimeout(
      () => guild.client.users.fetch(userId),
      TOPLIST_USER_FETCH_TIMEOUT_MS,
      `Toplista user fetch (${userId})`,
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

function formatEntries(entries) {
  if (!entries.length) return 'Nincs adat.';

  const lines = [];
  let currentLength = 0;

  for (const entry of entries) {
    const name = entry.displayName.replace(/`/g, '\'');
    const line = `**#${entry.rank}** ${name} | ${formatCompactNumber(entry.profileXP)} XP | ${formatNumber(entry.profileLevel)}. szint`;
    const separatorLength = lines.length ? 1 : 0;
    const nextLength = currentLength + separatorLength + line.length;
    if (nextLength > MAX_FIELD_VALUE_LENGTH) break;
    lines.push(line);
    currentLength = nextLength;
  }

  return lines.length ? lines.join('\n') : 'Nincs adat.';
}

function buildPagerRow(page, hasNext) {
  const previousButton = new ButtonBuilder()
    .setCustomId(`toplista:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const nextButton = new ButtonBuilder()
    .setCustomId(`toplista:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(!hasNext);

  return new ActionRowBuilder().addComponents(previousButton, nextButton);
}

function buildEmbedPage(page, totalPages, entries, hasNext) {
  const embed = new EmbedBuilder()
    .setColor('#60A5FA')
    .setTitle(`Toplista - Oldal ${page}/${totalPages}`)
    .setDescription(formatEntries(entries))
    .setFooter({ text: 'Profil XP rangsor' });

  return {
    page,
    embeds: [embed],
    components: [buildPagerRow(page, hasNext)],
  };
}

function toCardEntry(entry) {
  return {
    rank: entry.rank,
    userId: entry.userId,
    name: entry.displayName,
    avatarUrl: entry.avatarUrl,
    decorations: {
      frameId: entry.equippedAvatarFrameId ?? null,
      glowId: entry.equippedAvatarGlowId ?? null,
      crownId: entry.equippedAvatarCrownId ?? null,
    },
    subText: `${formatNumber(entry.profileLevel)}. szint`,
    valueText: formatCompactNumber(entry.profileXP),
    valueLabel: 'profil XP',
  };
}

// Csak valódi, jelenleg is a szerveren lévő tagok (memberRankings): a helyezés a szűrt sorrendből
// jön, így egyezik a /rank kártya „#N” értékével, és a lapozás nem ugrik vagy ismétel.
async function buildPage(interaction, requestedPage) {
  const guild = interaction.guild;
  const ranking = await getMemberProfileRanking(guild);
  const totalPages = Math.max(1, Math.ceil(ranking.length / TOPLIST_LIMIT));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const offset = (page - 1) * TOPLIST_LIMIT;
  const slice = ranking.slice(offset, offset + TOPLIST_LIMIT);
  const hasNext = page < totalPages;

  const entries = await Promise.all(slice.map(async (row) => {
    const profileXP = Math.max(0, Number(row.profileXP) || 0);
    return {
      ...row,
      profileXP,
      profileLevel: computeProfileLevel(profileXP).level,
      ...(await resolveIdentity(guild, row.userId)),
    };
  }));

  const embedFallback = buildEmbedPage(page, totalPages, entries, hasNext);

  if (TOPLIST_RENDER_MODE !== 'embed' && entries.length) {
    try {
      const imageBuffer = await withTimeout(
        () => renderRankedListCard({
          title: 'Toplista',
          subtitle: [guild.name, 'profil XP rangsor'].filter(Boolean).join(' · '),
          iconUrl: guild.iconURL({ extension: 'png', forceStatic: true, size: 128 }),
          pillLabel: `Oldal ${formatNumber(page)}/${formatNumber(totalPages)}`,
          entries: entries.map(toCardEntry),
        }),
        TOPLIST_RENDER_TIMEOUT_MS,
        `Toplista kep render (${page})`,
      );
      const attachment = new AttachmentBuilder(imageBuffer, { name: `toplista-${page}.png` });
      return {
        page,
        files: [attachment],
        embeds: [],
        components: [buildPagerRow(page, hasNext)],
        fallbackPayload: embedFallback,
      };
    } catch (error) {
      console.error(`Toplista kép renderelése sikertelen: ${error.message}`);
    }
  }

  return {
    ...embedFallback,
    fallbackPayload: embedFallback,
  };
}

function toToplistMessagePayload(pageData, options = {}) {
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

async function editToplistInteractionReply(interaction, pageData, label) {
  try {
    return await withTimeout(
      () => interaction.editReply(toToplistMessagePayload(pageData)),
      TOPLIST_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    const fallbackPayload = pageData.fallbackPayload ?? pageData;
    console.warn(`Toplista reply fallbackra valt: ${error.message}`);
    return interaction.editReply(
      toToplistMessagePayload(fallbackPayload, { clearAttachments: true }),
    );
  }
}

async function editToplistMessage(message, pageData, label) {
  try {
    await withTimeout(
      () => message.edit(toToplistMessagePayload(pageData)),
      TOPLIST_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    const fallbackPayload = pageData.fallbackPayload ?? pageData;
    console.warn(`Toplista oldal fallbackra valt: ${error.message}`);
    await message.edit(
      toToplistMessagePayload(fallbackPayload, { clearAttachments: true }),
    ).catch(() => {});
  }
}

module.exports = {
  timeoutMs: TOPLIST_COMMAND_TIMEOUT_MS,
  disableAutoPrivateReplyTransport: true,
  preventConcurrentUsage: true,
  busyMessage: 'A toplistád még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('toplista')
    .setDescription('Profil toplista lapozható nézettel.')
    .addIntegerOption((option) => option
      .setName('oldal')
      .setDescription('Hanyadik oldal jelenjen meg?')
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
        TOPLIST_PAGE_BUILD_TIMEOUT_MS,
        `Toplista oldal építése (${page})`,
      );
      page = initial.page;
    } catch (error) {
      console.error(`Toplista inicializálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A toplista betöltése túl sokáig tartott. Próbáld meg kicsit később.',
      });
      return;
    }

    const message = await editToplistInteractionReply(
      interaction,
      initial,
      `Toplista reply (${page})`,
    );

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('toplista:')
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
          TOPLIST_PAGE_BUILD_TIMEOUT_MS,
          `Toplista oldal epites (${requestedPage})`,
        );
        page = nextPage.page;

        await editToplistMessage(
          message,
          nextPage,
          `Toplista oldal kuldes (${requestedPage})`,
        );
      } catch (error) {
        console.error(`Toplista lapváltása sikertelen: ${error.message}`);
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
