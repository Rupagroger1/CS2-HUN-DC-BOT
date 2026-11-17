const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  escapeMarkdown,
} = require('discord.js');
const {
  PAGE_SIZE,
  buildSnapshot,
  loadDecorations,
  resolveIdentity,
} = require('../services/eventLeaderboard');
const { renderEventLeaderboardCard } = require('../services/eventLeaderboardCard');
const { withTimeout } = require('../services/asyncUtils');
const { formatNumber } = require('../services/leaderboardCard');
const { prizeLabel } = require('../services/eventPrize');

// /event-toplista [oldal]: a Community Event pontgyűjtőinek rangsora egy nyilvános kártyán (a tulajdonos kérése,
// 2026-11-03: sokan elérték a pontot, de nem jelentkeztek, mert nem tudnak róla). Minden sorban a pont és az állapot,
// és kiemelve, hány tagnak van meg a pontja úgy, hogy még nincs bent; a kártya alatt a nyereményjáték gombja (bárki
// megnyomhatja: a saját állását látja, és ha megvan a pontja, bekerül). Csak a szerveren lévő tagok szerepelnek, a
// helyezés egyezik a /event kártyáéval. A lapozás a parancs kiadásakori állapoton megy (2 percig), mint a /toplistán.
const PAGINATION_TIMEOUT_MS = 120_000;
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.EVENT_TOPLIST_RENDER_TIMEOUT_MS ?? '15000', 10);
const BUTTON_PREFIX = 'event-toplista:';

const STATUS_TEXT = {
  entered: (row) => `✅ bent · ${row.tickets} jegy`,
  eligible: () => '🟡 **jelentkezhet!**',
  collecting: (row) => `⏳ még ${row.missing} pont`,
  young: () => '⛔ túl friss fiók',
};

function buildComponents(snapshot, page, { pager = true } = {}) {
  const { giveaway, totalPages, viewer } = snapshot;
  const main = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway:join:${giveaway.id}`)
      .setLabel('Jelentkezés / állásom')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🎟️'),
  );
  if (giveaway.message_id) {
    main.addComponents(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Nyereményjáték')
      .setEmoji('🎁')
      .setURL(`https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`));
  }
  const rows = [main];
  if (pager && totalPages > 1) {
    const nav = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}prev:${page}`)
        .setStyle(ButtonStyle.Secondary)
        .setLabel('Előző')
        .setDisabled(page <= 1),
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}next:${page}`)
        .setStyle(ButtonStyle.Secondary)
        .setLabel('Következő')
        .setDisabled(page >= totalPages),
    );
    if (viewer.page) {
      nav.addComponents(new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}me:${page}`)
        .setStyle(ButtonStyle.Secondary)
        .setLabel('Az én helyem')
        .setEmoji('📍')
        .setDisabled(viewer.page === page));
    }
    rows.push(nav);
  }
  return rows;
}

function buildFallbackEmbed(snapshot, page, pageRows) {
  const { giveaway, state, viewer } = snapshot;
  const lines = pageRows.map((row) => `**#${row.rank}** ${escapeMarkdown(row.name)} – **${row.points}** pont · ${STATUS_TEXT[row.status](row)}`);
  const embed = new EmbedBuilder()
    .setColor(0xf97316)
    .setTitle(`Community Event toplista – ${prizeLabel(giveaway.prize)}`)
    .setDescription(lines.join('\n') || 'Még senki nem gyűjtött pontot. Írj a szobákba vagy gyere voice-ba!')
    .addFields({
      name: 'Sorsolás',
      value: `<t:${Math.floor(state.endTime / 1000)}:F> · ${snapshot.entrants} tag bent, ${snapshot.totalTickets} jegy`,
      inline: false,
    });
  if (snapshot.waiting > 0) {
    embed.addFields({
      name: 'Megvan a pontja, de még nincs bent',
      value: `**${snapshot.waiting} tag** – a lenti gombbal jelentkezhet.`,
      inline: false,
    });
  }
  const mine = viewer.rank
    ? `#${viewer.rank} · ${viewer.points} pont · ${STATUS_TEXT[viewer.status](viewer)}`
    : 'Még nincs pontod: írj a szobákba vagy gyere voice-ba!';
  embed.addFields({ name: 'Te', value: mine, inline: false });
  embed.setFooter({ text: `Oldal ${page}/${snapshot.totalPages} · ${formatNumber(snapshot.collectors)} pontgyűjtő` });
  return embed;
}

// Egy oldal üzenete: kép (ha elkészül), különben embed; mindkettőnél a gombok.
async function buildPage(guild, snapshot, requestedPage, label) {
  const page = Math.min(Math.max(1, requestedPage), snapshot.totalPages);
  const slice = snapshot.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const [identities, decorations] = await Promise.all([
    Promise.all(slice.map((row) => resolveIdentity(guild, row.userId))),
    loadDecorations(guild.id, slice.map((row) => row.userId)).catch(() => new Map()),
  ]);
  const pageRows = slice.map((row, index) => ({ ...row, ...identities[index], decorations: decorations.get(row.userId) ?? null }));
  const components = buildComponents(snapshot, page);
  const embedPayload = { page, embeds: [buildFallbackEmbed(snapshot, page, pageRows)], files: [], components };
  try {
    const buffer = await withTimeout(() => renderEventLeaderboardCard({
      prize: String(snapshot.giveaway.prize ?? '').replace(/^★\s*/, ''),
      endTime: snapshot.state.endTime,
      rows: pageRows,
      page,
      totalPages: snapshot.totalPages,
      collectors: snapshot.collectors,
      entrants: snapshot.entrants,
      totalTickets: snapshot.totalTickets,
      waiting: snapshot.waiting,
      minPoints: snapshot.state.minPoints,
      viewer: snapshot.viewer,
    }), RENDER_TIMEOUT_MS, label);
    return {
      page,
      embeds: [],
      files: [new AttachmentBuilder(buffer, { name: `event-toplista-${page}.png` })],
      components,
      fallback: embedPayload,
    };
  } catch (error) {
    console.error(`Event-toplista kép renderelése sikertelen: ${error.message}`);
    return embedPayload;
  }
}

function toPayload(pageData, { clearAttachments = false } = {}) {
  const payload = { embeds: pageData.embeds ?? [], components: pageData.components ?? [] };
  if (pageData.files?.length) {
    payload.files = pageData.files;
    payload.attachments = [];
  } else if (clearAttachments) {
    payload.attachments = [];
  }
  return payload;
}

function targetPage(action, currentPage, snapshot) {
  if (action === 'prev') return Math.max(1, currentPage - 1);
  if (action === 'me') return snapshot.viewer.page ?? currentPage;
  return Math.min(snapshot.totalPages, currentPage + 1);
}

const data = new SlashCommandBuilder()
  .setName('event-toplista')
  .setDescription('A Community Event pontgyűjtőinek toplistája: ki hány pontnál tart, és ki van már bent.')
  .setDMPermission(false)
  .addIntegerOption((option) => option
    .setName('oldal')
    .setDescription('Melyik oldallal kezdjen? (1-től)')
    .setMinValue(1)
    .setRequired(false));

async function execute(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: 'Ez a parancs csak a szerveren használható.', flags: MessageFlags.Ephemeral });
    return;
  }
  const manager = interaction.client.giveawayManager;
  if (!manager?.activity) {
    await interaction.reply({ content: 'A nyereményjáték-rendszer most nem fut. Próbáld újra pár perc múlva.', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();
  const guild = interaction.guild;
  const current = await manager.findActiveActivityGiveaway(guild.id);
  if (!current) {
    await interaction.editReply({ content: 'Most nem fut Community Event. Figyeld a bejelentéseket!' });
    return;
  }
  const snapshot = await buildSnapshot(manager, guild, current.giveaway, current.activity, interaction.user.id);
  let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);
  const first = await buildPage(guild, snapshot, page, `Event-toplista kép (${page})`);
  page = first.page;
  const message = await interaction.editReply(toPayload(first));
  if (snapshot.totalPages <= 1 || typeof message?.createMessageComponentCollector !== 'function') return;

  const collector = message.createMessageComponentCollector({
    filter: (button) => button.customId.startsWith(BUTTON_PREFIX) && button.message.id === message.id,
    time: PAGINATION_TIMEOUT_MS,
  });
  let updating = false;
  collector.on('collect', async (button) => {
    if (button.user.id !== interaction.user.id) {
      await button.reply({
        content: 'Ezt a listát csak az lapozhatja, aki lekérte. A sajátodhoz írd be: `/event-toplista`',
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }
    if (updating) {
      await button.deferUpdate().catch(() => {});
      return;
    }
    updating = true;
    try {
      const [, action, currentRaw] = button.customId.split(':');
      const requested = targetPage(action, Number.parseInt(currentRaw, 10) || page, snapshot);
      await button.deferUpdate().catch(() => {});
      const next = await buildPage(guild, snapshot, requested, `Event-toplista kép (${requested})`);
      page = next.page;
      try {
        await message.edit(toPayload(next));
      } catch (error) {
        console.warn(`Event-toplista oldal embedre vált: ${error.message}`);
        await message.edit(toPayload(next.fallback ?? next, { clearAttachments: true })).catch(() => {});
      }
    } catch (error) {
      console.error(`Event-toplista lapváltása sikertelen: ${error.message}`);
      await button.followUp({ content: 'Az oldal betöltése nem sikerült. Próbáld meg újra.', flags: MessageFlags.Ephemeral }).catch(() => {});
    } finally {
      updating = false;
    }
  });
  // A lapozó lejár, a nyereményjáték gombja marad.
  collector.on('end', async () => {
    await message.edit({ components: buildComponents(snapshot, page, { pager: false }) }).catch(() => {});
  });
}

module.exports = {
  data,
  execute,
  rateLimitMs: 3000,
  preventConcurrentUsage: true,
  busyMessage: 'Az event-toplistád még készül. Várd meg, amíg befejeződik.',
  disableAutoPrivateReplyTransport: true,
  timeoutMs: 40 * 1000,
};
