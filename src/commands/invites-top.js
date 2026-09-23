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
const { createCanvas } = require('@napi-rs/canvas');
const { initDatabase } = require('../database');
const { withTimeout } = require('../services/asyncUtils');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_NAME_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  fillRoundedRect,
  drawGlowText,
  formatNumber,
  getPageBadgeStyle,
  pickCompactDisplayName,
  truncateToWidth,
  fitTextToWidth,
  formatFallbackUserLabel,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawAmbientBackground,
  getRankPalette,
} = require('../services/leaderboardCard');

const PAGE_LIMIT = 10;
const PAGINATION_TIMEOUT_MS = 120_000;
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.INVITES_TOP_RENDER_TIMEOUT_MS ?? '12000', 10);

const IMAGE_WIDTH = 1280;
const IMAGE_PADDING = 18;
const IMAGE_OUTER_RADIUS = 26;
const IMAGE_HEADER_HEIGHT = 108;
const IMAGE_HEADER_PANEL_HEIGHT = 92;
const IMAGE_HEADER_BADGE_HEIGHT = 50;
const IMAGE_HEADER_GUILD_FONT_SIZE = 20;
const IMAGE_LIST_ROW_HEIGHT = 96;
const IMAGE_LIST_ROW_GAP = 12;
const IMAGE_LIST_COLUMN_GAP = 18;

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

  const lines = slice.map((entry, index) => {
    const rank = offset + index + 1;
    const name = `**${escapeMarkdown(entry.displayName ?? entry.userId)}**`;
    return [
      `**#${rank}** ${name}`,
      `└ Aktív használat: **${formatNumber(entry.uses)}** • Aktív kód: **${formatNumber(entry.inviteCount)}**`,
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

function drawInviteRow(ctx, entry, x, y, width, avatarImage) {
  const podiumPalette = entry.rank <= 3 ? getRankPalette(entry.rank) : null;
  const badgeWidth = 64;
  const badgeHeight = 40;
  const gap = 18;
  const avatarSize = 58;
  const badgeX = x + 18;
  const badgeY = y + Math.round((IMAGE_LIST_ROW_HEIGHT - badgeHeight) / 2);
  const avatarX = badgeX + badgeWidth + gap;
  const avatarY = y + Math.round((IMAGE_LIST_ROW_HEIGHT - avatarSize) / 2);
  const textStartX = avatarX + avatarSize + gap;
  const statusRightX = x + width - 24;
  const nameY = y + 34;
  const subY = y + 68;
  const maxStatWidth = 176;

  ctx.save();
  ctx.shadowColor = podiumPalette ? 'rgba(255, 226, 161, 0.10)' : 'rgba(6, 10, 26, 0.20)';
  ctx.shadowBlur = podiumPalette ? 14 : 8;
  ctx.shadowOffsetY = 3;
  fillRoundedRect(
    ctx,
    x,
    y,
    width,
    IMAGE_LIST_ROW_HEIGHT,
    20,
    IMAGE_ROW_FILL,
    podiumPalette ? null : IMAGE_ROW_STROKE,
  );
  ctx.restore();

  const rowGloss = ctx.createLinearGradient(x, y, x, y + IMAGE_LIST_ROW_HEIGHT);
  rowGloss.addColorStop(0, 'rgba(255,255,255,0.08)');
  rowGloss.addColorStop(0.42, 'rgba(255,255,255,0.025)');
  rowGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, IMAGE_LIST_ROW_HEIGHT, 20, rowGloss);

  if (podiumPalette) {
    const rowOverlay = ctx.createLinearGradient(x, y, x + width, y + IMAGE_LIST_ROW_HEIGHT);
    rowOverlay.addColorStop(0, `${podiumPalette.card[0]}22`);
    rowOverlay.addColorStop(1, `${podiumPalette.card[1]}10`);
    fillRoundedRect(ctx, x, y, width, IMAGE_LIST_ROW_HEIGHT, 20, rowOverlay);

    const rowStroke = ctx.createLinearGradient(x, y, x + width, y);
    rowStroke.addColorStop(0, `${podiumPalette.badge[0]}cc`);
    rowStroke.addColorStop(1, `${podiumPalette.badge[1]}99`);
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = rowStroke;
    ctx.lineWidth = 1.5;
    fillRoundedRect(ctx, x + 0.5, y + 0.5, width - 1, IMAGE_LIST_ROW_HEIGHT - 1, 20, 'rgba(0,0,0,0)', rowStroke);
    ctx.restore();
  }

  drawCapsule(
    ctx,
    badgeX,
    badgeY,
    badgeWidth,
    badgeHeight,
    podiumPalette ? podiumPalette.badge : ['#173967', '#3b6dbc'],
    `#${entry.rank}`,
    {
      color: podiumPalette ? '#08111f' : '#f8fbff',
      fontSize: 18,
      stroke: podiumPalette ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.12)',
      shadowColor: podiumPalette ? 'rgba(255,255,255,0.10)' : 'rgba(72, 122, 255, 0.22)',
      shadowBlur: podiumPalette ? 16 : 14,
      shadowOffsetY: 3,
    },
  );

  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, entry.displayName, entry.userId);

  ctx.save();

  const usesText = `${formatNumber(entry.uses)} haszn.`;
  const codeText = `${formatNumber(entry.inviteCount)} kód`;
  const usesFit = fitTextToWidth(ctx, usesText, {
    maxWidth: maxStatWidth,
    baseSize: 20,
    minSize: 14,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  const codeFit = fitTextToWidth(ctx, codeText, {
    maxWidth: maxStatWidth,
    baseSize: 15,
    minSize: 12,
    weight: 700,
    fontFamily: IMAGE_FONT,
  });

  const nameMaxWidth = Math.max(110, statusRightX - maxStatWidth - 18 - textStartX);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, usesText, statusRightX, nameY, {
    font: usesFit.font,
    fillStyle: podiumPalette ? podiumPalette.accent : IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.38)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: podiumPalette ? 'rgba(255,255,255,0.08)' : null,
    align: 'right',
    baseline: 'middle',
  });
  drawGlowText(ctx, codeText, statusRightX, subY, {
    font: codeFit.font,
    fillStyle: podiumPalette ? podiumPalette.accent : '#8fbfff',
    shadowColor: 'rgba(11, 27, 58, 0.35)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: podiumPalette ? 'rgba(255,255,255,0.10)' : 'rgba(89, 161, 255, 0.12)',
    align: 'right',
    baseline: 'middle',
  });

  ctx.textAlign = 'left';
  const nameFont = `800 22px ${IMAGE_NAME_FONT}`;
  const name = truncateToWidth(ctx, entry.compactName ?? entry.displayName, nameMaxWidth, {
    font: nameFont,
  });
  drawGlowText(ctx, name, textStartX, nameY, {
    font: nameFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    glowColor: 'rgba(120, 210, 255, 0.14)',
    glowBlur: 1.5,
    align: 'left',
    baseline: 'middle',
  });

  const subText = truncateToWidth(
    ctx,
    `${formatNumber(entry.joins)} belépés • ${formatNumber(entry.leaves)} kilépés`,
    nameMaxWidth,
    { font: `600 13px ${IMAGE_FONT}` },
  );
  ctx.font = `600 13px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.textBaseline = 'middle';
  ctx.fillText(subText, textStartX, subY);

  ctx.restore();
}

async function renderInvitesImage({ page, totalPages, guildName, entries }) {
  const contentX = IMAGE_PADDING;
  const contentWidth = IMAGE_WIDTH - IMAGE_PADDING * 2;
  const listColumnCount = entries.length ? (entries.length > 4 ? 2 : 1) : 0;
  const listRows = listColumnCount > 0 ? Math.ceil(entries.length / listColumnCount) : 0;
  const listHeight = listRows
    ? (listRows * IMAGE_LIST_ROW_HEIGHT) + ((listRows - 1) * IMAGE_LIST_ROW_GAP)
    : 0;
  const listColumnWidth = listColumnCount > 1
    ? Math.floor((contentWidth - IMAGE_LIST_COLUMN_GAP) / 2)
    : contentWidth;
  const contentHeight = IMAGE_HEADER_HEIGHT + listHeight + 24;
  const imageHeight = IMAGE_PADDING * 2 + contentHeight;

  const canvas = createCanvas(IMAGE_WIDTH, imageHeight);
  const ctx = canvas.getContext('2d');
  const headerPanelX = IMAGE_PADDING;
  const headerPanelY = IMAGE_PADDING;
  const headerPanelWidth = contentWidth;
  const headerPanelCenterY = headerPanelY + IMAGE_HEADER_PANEL_HEIGHT / 2;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(IMAGE_OUTER_RADIUS, 0);
  ctx.arcTo(IMAGE_WIDTH, 0, IMAGE_WIDTH, imageHeight, IMAGE_OUTER_RADIUS);
  ctx.arcTo(IMAGE_WIDTH, imageHeight, 0, imageHeight, IMAGE_OUTER_RADIUS);
  ctx.arcTo(0, imageHeight, 0, 0, IMAGE_OUTER_RADIUS);
  ctx.arcTo(0, 0, IMAGE_WIDTH, 0, IMAGE_OUTER_RADIUS);
  ctx.closePath();
  ctx.clip();

  drawAmbientBackground(ctx, IMAGE_WIDTH, imageHeight);
  const ambientSpot = ctx.createRadialGradient(IMAGE_WIDTH * 0.22, imageHeight * 0.12, 30, IMAGE_WIDTH * 0.22, imageHeight * 0.12, 260);
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const ambientSpotRight = ctx.createRadialGradient(IMAGE_WIDTH * 0.82, imageHeight * 0.08, 20, IMAGE_WIDTH * 0.82, imageHeight * 0.08, 220);
  ambientSpotRight.addColorStop(0, 'rgba(152, 111, 255, 0.08)');
  ambientSpotRight.addColorStop(1, 'rgba(152, 111, 255, 0)');
  ctx.fillStyle = ambientSpotRight;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const headerGradient = ctx.createLinearGradient(
    headerPanelX,
    headerPanelY,
    headerPanelX + headerPanelWidth,
    headerPanelY + IMAGE_HEADER_PANEL_HEIGHT,
  );
  headerGradient.addColorStop(0, 'rgba(18, 35, 58, 0.72)');
  headerGradient.addColorStop(0.52, 'rgba(20, 35, 70, 0.64)');
  headerGradient.addColorStop(1, 'rgba(42, 28, 78, 0.60)');

  fillRoundedRect(
    ctx,
    headerPanelX,
    headerPanelY,
    headerPanelWidth,
    IMAGE_HEADER_PANEL_HEIGHT,
    28,
    headerGradient,
    'rgba(180, 210, 255, 0.10)',
  );

  const titleX = headerPanelX + 20;
  const guildRightX = headerPanelX + headerPanelWidth - 18;
  const pageBadgeStyle = getPageBadgeStyle(page);
  const pageLabel = totalPages > 1 ? `Oldal ${page}/${totalPages}` : `Oldal ${page}`;

  ctx.font = `800 22px ${IMAGE_HEADING_FONT}`;
  const badgeWidth = Math.max(154, Math.round(ctx.measureText(pageLabel).width) + 56);
  const badgeX = headerPanelX + Math.round((headerPanelWidth - badgeWidth) / 2);

  const titleFit = fitTextToWidth(ctx, 'Meghívó toplista', {
    maxWidth: badgeX - titleX - 24,
    baseSize: 44,
    minSize: 22,
    weight: 900,
    fontFamily: IMAGE_HEADING_FONT,
  });

  drawGlowText(ctx, titleFit.text, titleX, headerPanelCenterY, {
    font: titleFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.68)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.16)',
    glowBlur: 2.2,
    baseline: 'middle',
  });

  drawCapsule(
    ctx,
    badgeX,
    headerPanelCenterY - IMAGE_HEADER_BADGE_HEIGHT / 2,
    badgeWidth,
    IMAGE_HEADER_BADGE_HEIGHT,
    pageBadgeStyle.colors,
    pageLabel,
    {
      color: pageBadgeStyle.textColor,
      fontSize: 20,
      stroke: pageBadgeStyle.stroke,
      shadowColor: pageBadgeStyle.shadowColor,
      shadowBlur: pageBadgeStyle.shadowBlur,
      shadowOffsetY: 4,
    },
  );

  if (guildName) {
    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${IMAGE_HEADER_GUILD_FONT_SIZE}px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(truncateToWidth(ctx, guildName, 360, {
      font: `700 ${IMAGE_HEADER_GUILD_FONT_SIZE}px ${IMAGE_FONT}`,
    }), guildRightX, headerPanelCenterY);
    ctx.restore();
  }

  const avatarUrls = [...new Set(entries.map((entry) => entry.avatarUrl).filter(Boolean))];
  const avatarMap = new Map(await Promise.all(avatarUrls.map(async (url) => [url, await loadAvatarImage(url)])));

  const cursorY = IMAGE_PADDING + IMAGE_HEADER_HEIGHT + 6;

  entries.forEach((entry, index) => {
    const columnIndex = listColumnCount > 1 ? index % listColumnCount : 0;
    const rowIndex = listColumnCount > 1 ? Math.floor(index / listColumnCount) : index;
    const rowX = contentX + columnIndex * (listColumnWidth + IMAGE_LIST_COLUMN_GAP);
    const rowY = cursorY + rowIndex * (IMAGE_LIST_ROW_HEIGHT + IMAGE_LIST_ROW_GAP);
    drawInviteRow(ctx, entry, rowX, rowY, listColumnWidth, avatarMap.get(entry.avatarUrl) ?? null);
  });

  ctx.restore();
  return canvas.encode('png');
}

async function buildPage({ entries, page, guildName }) {
  const embedFallback = buildEmbedPage({ entries, page });
  const safePage = embedFallback.page;
  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_LIMIT));
  const offset = (safePage - 1) * PAGE_LIMIT;
  const slice = entries.slice(offset, offset + PAGE_LIMIT);

  try {
    const imageBuffer = await withTimeout(
      () => renderInvitesImage({ page: safePage, totalPages, guildName, entries: slice }),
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
          ?? formatFallbackUserLabel(userId);
        const compactName = pickCompactDisplayName(
          member?.displayName,
          data.inviterUser?.globalName,
          data.inviterUser?.username,
        ) || displayName;
        const avatarUrl = member?.displayAvatarURL?.({
          extension: 'png',
          forceStatic: true,
          size: 128,
        }) ?? data.inviterUser?.displayAvatarURL?.({
          extension: 'png',
          forceStatic: true,
          size: 128,
        }) ?? null;

        return {
          userId,
          uses: data.uses,
          inviteCount: data.invites.length,
          joins: stats?.joins ?? data.uses,
          leaves: stats?.leaves ?? 0,
          fake: stats?.fake ?? 0,
          bonus: stats?.bonus ?? 0,
          displayName,
          compactName,
          avatarUrl,
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (b.uses !== a.uses) return b.uses - a.uses;
        if (b.inviteCount !== a.inviteCount) return b.inviteCount - a.inviteCount;
        return (a.displayName || '').localeCompare(b.displayName || '', 'hu');
      })
      .map((entry, index) => ({ ...entry, rank: index + 1 }));

    if (!entries.length) {
      await interaction.editReply({
        content: 'Nincs toplista adat: nincs aktív meghívóval rendelkező, jelenleg is a szerveren lévő felhasználó.',
      });
      return;
    }

    const guildName = interaction.guild.name;
    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    const initial = await buildPage({ entries, page, guildName });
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

        const nextPage = await buildPage({ entries, page, guildName });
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
