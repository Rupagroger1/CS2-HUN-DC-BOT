const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
} = require('discord.js');
const { initDatabase } = require('../database');

const PAGE_LIMIT = 10;
const PAGINATION_TIMEOUT_MS = 120_000;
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

function computeColor(topUses) {
  const clamped = Math.max(0, Math.min(1, topUses / 100));
  const start = { r: 0x0b, g: 0xd9, b: 0xd1 };
  const end = { r: 0xff, g: 0xc1, b: 0x2b };
  const mix = (s, e) => Math.round(s + (e - s) * clamped);
  const r = mix(start.r, end.r);
  const g = mix(start.g, end.g);
  const b = mix(start.b, end.b);
  return (r << 16) + (g << 8) + b;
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
        SELECT inviter_id as inviterId, joins, leaves, fake, bonus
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
        fake: Number(row.fake) || 0,
        bonus: Number(row.bonus) || 0,
      });
    }
  }

  return statsByUser;
}

function buildPage({
  entries,
  page,
}) {
  const totalEntries = entries.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_LIMIT));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const offset = (safePage - 1) * PAGE_LIMIT;
  const slice = entries.slice(offset, offset + PAGE_LIMIT);

  const topUses = entries[0]?.uses ?? 0;
  const color = computeColor(topUses);
  const lines = slice.map((entry, index) => {
    const rank = offset + index;
    const name = `**${escapeMarkdown(entry.displayName ?? entry.userId)}**`;
    return [
      `${formatRankPrefix(rank + 1)} ${name}`,
      `└ Aktív használat: **${formatNumber(entry.uses)}** • Aktív kód: **${formatNumber(entry.inviteCount)}**`,
      `  Belépés: **${formatNumber(entry.joins)}** • Kilépés: **${formatNumber(entry.leaves)}**`,
    ].join('\n');
  });

  const embed = new EmbedBuilder()
    .setTitle('Meghívó toplista')
    .setDescription(lines.join('\n\n'))
    .setColor(color)
    .setFooter({
      text: `Oldal ${safePage}/${totalPages}`,
    });

  const components = [buildPagerRow(safePage, totalPages)];
  return { embed, components };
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

    let invites;
    try {
      invites = await interaction.guild.invites.fetch();
    } catch (error) {
      await interaction.editReply({
        content: 'Nem tudtam lekérni a meghívókat. Ellenőrizd, hogy a bot rendelkezik-e `Manage Guild` jogosultsággal.',
      });
      return;
    }

    const statsByUser = new Map();

    for (const invite of invites.values()) {
      const inviterId = invite.inviter?.id;
      if (!inviterId) {
        continue;
      }

      let entry = statsByUser.get(inviterId);
      if (!entry) {
        entry = {
          uses: 0,
          invites: [],
          inviterUser: invite.inviter ?? null,
        };
        statsByUser.set(inviterId, entry);
      } else if (!entry.inviterUser && invite.inviter) {
        entry.inviterUser = invite.inviter;
      }

      entry.uses += invite.uses ?? 0;
      entry.invites.push(invite);
    }

    const inviterIds = [...statsByUser.keys()];
    const inviteStatsMap = await loadInviteStats(interaction.guild.id, inviterIds);

    const entries = Array.from(statsByUser.entries())
      .map(([userId, data]) => {
        const stats = inviteStatsMap.get(userId);
        const member = interaction.guild.members.cache.get(userId) ?? null;
        const displayName = member?.displayName
          ?? data.inviterUser?.globalName
          ?? data.inviterUser?.username
          ?? data.inviterUser?.tag
          ?? userId;

        return {
          userId,
          uses: data.uses,
          inviteCount: data.invites.length,
          joins: stats?.joins ?? data.uses,
          leaves: stats?.leaves ?? 0,
          fake: stats?.fake ?? 0,
          bonus: stats?.bonus ?? 0,
          displayName,
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (b.uses !== a.uses) return b.uses - a.uses;
        if (b.inviteCount !== a.inviteCount) return b.inviteCount - a.inviteCount;
        return (a.displayName || '').localeCompare(b.displayName || '', 'hu');
      });

    if (!entries.length) {
      await interaction.editReply({
        content: 'Nincs toplista adat: nincs aktív meghívóval rendelkező, jelenleg is a szerveren lévő felhasználó.',
      });
      return;
    }

    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    const initial = buildPage({
      entries,
      page,
    });

    const message = await interaction.editReply({
      embeds: [initial.embed],
      components: initial.components,
    });

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('invites-top:')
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

      const nextPage = buildPage({
        entries,
        page,
      });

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
