const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
} = require('discord.js');
const { getCreditTopUsers, getCreditRankPosition, getCreditBalance } = require('../services/economy');

const PAGE_LIMIT = 10;
const TOP_FETCH_LIMIT = 100;
const PAGINATION_TIMEOUT_MS = 120_000;
const LEADERBOARD_COLOR = 0xd6b400; // ugyanaz az "arany" szín, mint a lootbox legritkább tier-jénél
const RANK_ONE_EMOJI = '<:blue1:1462472179840188436>';
const RANK_TWO_EMOJI = '<:blue2:1462472192406196245>';
const RANK_THREE_EMOJI = '<:blue3:1462472206419497164>';
const RANK_FOUR_EMOJI = '<:blue4:1462472221816525023>';
const RANK_FIVE_EMOJI = '<:blue5:1462472238715637811>';
const RANK_SIX_EMOJI = '<:blue6:1462472261997953246>';
const RANK_SEVEN_EMOJI = '<:blue7:1462472281627558125>';
const RANK_EIGHT_EMOJI = '<:blue8:1462472293912678556>';
const RANK_NINE_EMOJI = '<:blue9:1462472306919215254>';
const RANK_TEN_EMOJI = '<:blue10:1462472320428933130>';

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatRankPrefix(rank) {
  switch (rank) {
    case 1:
      return RANK_ONE_EMOJI;
    case 2:
      return RANK_TWO_EMOJI;
    case 3:
      return RANK_THREE_EMOJI;
    case 4:
      return RANK_FOUR_EMOJI;
    case 5:
      return RANK_FIVE_EMOJI;
    case 6:
      return RANK_SIX_EMOJI;
    case 7:
      return RANK_SEVEN_EMOJI;
    case 8:
      return RANK_EIGHT_EMOJI;
    case 9:
      return RANK_NINE_EMOJI;
    case 10:
      return RANK_TEN_EMOJI;
    default:
      return `${rank}.`;
  }
}

function buildPagerRow(page, totalPages) {
  const prev = new ButtonBuilder()
    .setCustomId(`leggazdagabb:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(`leggazdagabb:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(page >= totalPages);

  return new ActionRowBuilder().addComponents(prev, next);
}

function buildPage({ entries, page, viewerLine }) {
  const totalEntries = entries.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_LIMIT));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const offset = (safePage - 1) * PAGE_LIMIT;
  const slice = entries.slice(offset, offset + PAGE_LIMIT);

  const lines = slice.map((entry, index) => {
    const rank = offset + index + 1;
    const name = `**${escapeMarkdown(entry.displayName)}**`;
    return `${formatRankPrefix(rank)} ${name}\n└ ${formatNumber(entry.creditBalance)} kredit`;
  });

  const embed = new EmbedBuilder()
    .setTitle('💰 Leggazdagabbak')
    .setDescription(lines.join('\n\n') || 'Még nincs kire rangsorolni.')
    .setColor(LEADERBOARD_COLOR)
    .setFooter({ text: `Oldal ${safePage}/${totalPages}${viewerLine ? `\n${viewerLine}` : ''}` });

  return {
    embed,
    components: [buildPagerRow(safePage, totalPages)],
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leggazdagabb')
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

    const rows = await getCreditTopUsers(interaction.guild.id, TOP_FETCH_LIMIT, 0);

    if (!rows.length) {
      await interaction.editReply({
        content: 'Még nincs kredit-adat ezen a szerveren.',
      });
      return;
    }

    const entries = rows.map((row) => {
      const member = interaction.guild.members.cache.get(row.userId) ?? null;
      return {
        userId: row.userId,
        creditBalance: Number(row.creditBalance) || 0,
        displayName: member?.displayName ?? `Felhasználó ${row.userId}`,
      };
    });

    const [viewerRank, viewerBalance] = await Promise.all([
      getCreditRankPosition(interaction.guild.id, interaction.user.id),
      getCreditBalance(interaction.guild.id, interaction.user.id),
    ]);
    const viewerLine = `A te helyezésed: #${formatNumber(viewerRank)} • ${formatNumber(viewerBalance)} kredit`;

    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    const initial = buildPage({ entries, page, viewerLine });

    const message = await interaction.editReply({
      embeds: [initial.embed],
      components: initial.components,
    });

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('leggazdagabb:')
      && componentInteraction.user.id === interaction.user.id
      && componentInteraction.message.id === message.id;

    const collector = message.createMessageComponentCollector({
      filter,
      time: PAGINATION_TIMEOUT_MS,
    });

    collector.on('collect', async (button) => {
      const [, action, currentPageRaw] = button.customId.split(':');
      const currentPage = Number.parseInt(currentPageRaw, 10) || page;
      const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_LIMIT));
      page = action === 'prev'
        ? Math.max(1, currentPage - 1)
        : Math.min(totalPages, currentPage + 1);

      const nextPage = buildPage({ entries, page, viewerLine });

      await button.update({
        embeds: [nextPage.embed],
        components: nextPage.components,
      }).catch(() => {});
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
