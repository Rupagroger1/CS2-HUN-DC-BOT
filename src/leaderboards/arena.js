// A /toplista „1v1 toplista” kategóriája (a tulajdonos kérése, 2026-11-18): az 1v1 Aréna ELO-toplistája ugyanazon a
// kártyán, mint a többi toplista. Az /1v1 toplista parancs ugyanezen a napon megszűnt; az adat az arenaRatings-ből jön
// (a futó szezon, legalább ARENA_TOPLIST_MIN_DUELS párbaj), legfeljebb 50 játékos, oldalanként 10.
// Aki a /párosítás paranccsal összekötötte a Steam-fiókját, a Discord-nevével és -avatarjával szerepel, a többiek a
// játékbeli nevükkel (a linkek és meghívók kiszűrve, mint az állapotkártyán). A győzelem–vereség mérleg nem látszik
// (a tulajdonos döntése, 2026-11-01).
const {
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
  pickCompactDisplayName,
  formatFallbackUserLabel,
  renderRankedListCard,
} = require('../services/leaderboardCard');
const { cleanName } = require('../services/arenaServer');

const PAGE_LIMIT = 10;
const MAX_PLAYERS = 50;
const PAGINATION_TIMEOUT_MS = 120_000;
const USER_FETCH_TIMEOUT_MS = 8000;
const PAGE_BUILD_TIMEOUT_MS = 25_000;
const RENDER_TIMEOUT_MS = 12_000;
const COMMAND_TIMEOUT_MS = 40_000;
const BUTTON_PREFIX = 'toplista-1v1:';
const TITLE = '1v1 toplista';

async function resolveIdentity(guild, player) {
  const fallbackName = cleanName(player.name) || 'Névtelen játékos';
  if (!player.discordId) return { displayName: fallbackName, avatarUrl: null };
  const member = guild.members.cache.get(player.discordId) ?? null;
  let user = member?.user ?? guild.client.users.cache.get(player.discordId) ?? null;
  if (!user) {
    user = await withTimeout(
      () => guild.client.users.fetch(player.discordId),
      USER_FETCH_TIMEOUT_MS,
      `1v1 toplista user fetch (${player.discordId})`,
    ).catch(() => null);
  }
  const displayName = pickCompactDisplayName(member?.displayName, user?.globalName, user?.username)
    || fallbackName
    || formatFallbackUserLabel(player.discordId);
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? user?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? null;
  return { displayName, avatarUrl };
}

function buildPagerRow(page, hasNext) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}prev:${page}`).setStyle(ButtonStyle.Secondary).setLabel('Előző').setDisabled(page <= 1),
    new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}next:${page}`).setStyle(ButtonStyle.Secondary).setLabel('Következő').setDisabled(!hasNext),
  );
}

function footerText(ratings, total) {
  const season = ratings.currentSeason?.()?.label;
  const minDuels = ratings.minDuels ?? 1;
  const parts = [`${formatNumber(total)} játékos a listán`];
  if (minDuels > 1) parts.push(`legalább ${formatNumber(minDuels)} párbaj kell hozzá`);
  if (season) parts.unshift(season);
  return parts.join(' · ');
}

async function buildPage(interaction, ratings, requestedPage) {
  const { guild } = interaction;
  const [players, total] = await Promise.all([ratings.getLeaderboard(MAX_PLAYERS), ratings.countRanked()]);
  const totalPages = Math.max(1, Math.ceil(Math.min(players.length, MAX_PLAYERS) / PAGE_LIMIT));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const slice = players.slice((page - 1) * PAGE_LIMIT, page * PAGE_LIMIT);
  const hasNext = page < totalPages;
  const entries = await Promise.all(slice.map(async (player) => ({ ...player, ...(await resolveIdentity(guild, player)) })));

  const lines = entries.map((entry) => `**#${entry.rank}** ${escapeMarkdown(entry.displayName)} · **${formatNumber(entry.elo)}** ELO`);
  const embedFallback = {
    page,
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`⚔️ ${TITLE} – Oldal ${page}/${totalPages}`)
      .setDescription(lines.length ? lines.join('\n') : ((ratings.minDuels ?? 1) > 1 ? `Még senki nincs a listán: legalább ${formatNumber(ratings.minDuels)} párbaj kell hozzá.` : 'Még üres: az első párbajoddal felkerülsz.'))
      .setFooter({ text: `${footerText(ratings, total)} · cs2hun.hu/1v1` })],
    components: totalPages > 1 ? [buildPagerRow(page, hasNext)] : [],
  };
  if (!entries.length) return { ...embedFallback, fallbackPayload: embedFallback };

  try {
    const image = await withTimeout(
      () => renderRankedListCard({
        title: TITLE,
        pillLabel: `Oldal ${formatNumber(page)}/${formatNumber(totalPages)}`,
        entries: entries.map((entry) => ({
          rank: entry.rank,
          userId: entry.discordId ?? entry.steamId64,
          name: entry.displayName,
          avatarUrl: entry.avatarUrl,
          subText: 'ELO',
          valueText: formatNumber(entry.elo),
        })),
      }),
      RENDER_TIMEOUT_MS,
      `1v1 toplista kép (${page})`,
    );
    return {
      page,
      files: [new AttachmentBuilder(image, { name: `toplista-1v1-${page}.png` })],
      embeds: [],
      components: totalPages > 1 ? [buildPagerRow(page, hasNext)] : [],
      fallbackPayload: embedFallback,
    };
  } catch (error) {
    console.error(`1v1 toplista kép renderelése sikertelen: ${error.message}`);
    return { ...embedFallback, fallbackPayload: embedFallback };
  }
}

function toPayload(pageData) {
  return {
    embeds: pageData.embeds ?? [],
    components: pageData.components ?? [],
    files: pageData.files ?? [],
    attachments: [],
  };
}

async function run(interaction, { page: startPage = 1 } = {}) {
  const ratings = interaction.client.arenaRatings;
  if (!interaction.guild || !ratings?.getLeaderboard) {
    await interaction.reply({ content: 'Az 1v1 toplista most nem érhető el. Megnézheted itt: https://cs2hun.hu/1v1#toplista', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply();
  let page = Math.max(1, Number(startPage) || 1);
  let initial;
  try {
    initial = await withTimeout(() => buildPage(interaction, ratings, page), PAGE_BUILD_TIMEOUT_MS, `1v1 toplista oldal (${page})`);
    page = initial.page;
  } catch (error) {
    console.error(`1v1 toplista betöltése sikertelen: ${error.message}`);
    await interaction.editReply({ content: 'A toplista betöltése most nem sikerült. Próbáld újra kicsit később.' });
    return;
  }
  const message = await interaction.editReply(toPayload(initial)).catch(() => interaction.editReply(toPayload(initial.fallbackPayload)));
  if (!initial.components?.length || typeof message?.createMessageComponentCollector !== 'function') return;

  const collector = message.createMessageComponentCollector({
    filter: (button) => button.customId.startsWith(BUTTON_PREFIX) && button.user.id === interaction.user.id,
    time: PAGINATION_TIMEOUT_MS,
  });
  let busy = false;
  collector.on('collect', async (button) => {
    if (busy) {
      await button.deferUpdate().catch(() => {});
      return;
    }
    busy = true;
    try {
      const action = button.customId.slice(BUTTON_PREFIX.length).split(':')[0];
      const requested = action === 'prev' ? Math.max(1, page - 1) : page + 1;
      await button.deferUpdate().catch(() => {});
      const next = await withTimeout(() => buildPage(interaction, ratings, requested), PAGE_BUILD_TIMEOUT_MS, `1v1 toplista oldal (${requested})`);
      page = next.page;
      await message.edit(toPayload(next)).catch(() => message.edit(toPayload(next.fallbackPayload)));
    } catch (error) {
      console.error(`1v1 toplista lapváltása sikertelen: ${error.message}`);
      await button.followUp({ content: 'Az oldal betöltése nem sikerült. Próbáld újra.', flags: MessageFlags.Ephemeral }).catch(() => {});
    } finally {
      busy = false;
    }
  });
  collector.on('end', async () => {
    await message.edit({ components: [] }).catch(() => {});
  });
}

module.exports = {
  run,
  TIMEOUT_MS: COMMAND_TIMEOUT_MS,
  BUTTON_PREFIX,
};
