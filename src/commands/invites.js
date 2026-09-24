const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  AttachmentBuilder,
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
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  formatNumber,
  normalizeDisplayName,
  truncateToWidth,
  fitTextToWidth,
  formatFallbackUserLabel,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawBrandHeader,
  drawAmbientBackground,
  getRankPalette,
} = require('../services/leaderboardCard');
const { fetchInviteLeaderboard } = require('../services/inviteLeaderboard');
const { drawAvatarDecorations } = require('../rankCard');

const RENDER_TIMEOUT_MS = Number.parseInt(process.env.INVITES_CARD_RENDER_TIMEOUT_MS ?? '12000', 10);
const INVITES_FETCH_TIMEOUT_MS = Number.parseInt(process.env.INVITES_CARD_FETCH_TIMEOUT_MS ?? '8000', 10);

const CARD_WIDTH = 900;
const CARD_PADDING = 24;
const CARD_RADIUS = 26;
const HEADER_HEIGHT = 52;
const HERO_HEIGHT = 168;
const TILE_HEIGHT = 86;
const RETENTION_HEIGHT = 62;
const SECTION_GAP = 14;
const PANEL_FILL = 'rgba(12, 21, 38, 0.72)';
const PANEL_STROKE = 'rgba(180, 210, 255, 0.12)';
const NET_COLOR = '#9fdcff';

function normalizeName(value) {
  return normalizeDisplayName(value);
}

function resolveDisplayName(member, user) {
  return normalizeName(member?.displayName)
    || normalizeName(user?.globalName)
    || normalizeName(user?.username)
    || formatFallbackUserLabel(user?.id);
}

async function loadInviteHistory(guildId, inviterId) {
  const db = await initDatabase();
  const stats = await db.get(
    `
      SELECT joins, leaves
      FROM invite_stats
      WHERE guild_id = ? AND inviter_id = ?
    `,
    guildId,
    inviterId,
  ) || { joins: 0, leaves: 0 };

  return {
    joins: Number(stats.joins) || 0,
    leaves: Number(stats.leaves) || 0,
  };
}

// A /shopban vásárolt avatar-díszek (keret/fény/korona), hogy itt is ugyanúgy látszanak, mint
// a /rank és /toplista kártyán. Csak olvasunk: nem hozunk létre user_stats sort.
async function loadAvatarDecorations(guildId, userId) {
  const db = await initDatabase();
  const row = await db.get(
    `
      SELECT equipped_avatar_frame_id AS frameId,
             equipped_avatar_glow_id AS glowId,
             equipped_avatar_crown_id AS crownId
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );
  if (!row) return null;
  return {
    frameId: row.frameId ?? null,
    glowId: row.glowId ?? null,
    crownId: row.crownId ?? null,
  };
}

// A rangsor és az aktív kód-adatok élő Discord API adatból (guild.invites.fetch) jönnek,
// nem a saját DB-számlálóból, hogy a szám garantáltan valós idejű legyen — ha ez a hívás
// bármi miatt (pl. hiányzó Manage Guild jog) elbukik, a kártya a DB-alapú join/leave
// adatokkal még mindig működik, csak a rangsor/aktív kód rész marad ki. A rangsor ugyanaz a
// szűrt lista (csak valódi, szerveren lévő tagok), mint az /invites-top-é, így a két parancs egyezik.
async function loadLiveInviteContext(guild, targetUserId) {
  const { byInviter, ranked } = await fetchInviteLeaderboard(guild, { timeoutMs: INVITES_FETCH_TIMEOUT_MS });
  const own = byInviter.get(targetUserId) ?? null;
  const rankEntry = ranked.find((entry) => entry.userId === targetUserId) ?? null;

  return {
    activeCodes: own?.codes ?? 0,
    activeUses: own?.uses ?? 0,
    rank: rankEntry?.rank ?? null,
    totalInviters: ranked.length,
  };
}

function formatGeneratedAt(date) {
  const formatted = new Intl.DateTimeFormat('hu-HU', {
    timeZone: 'Europe/Budapest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  // Az Intl néha keskeny, nem törhető szóközt ad vissza ( ) - canvas fontokban ez
  // gyakran üres/hiányzó glifként jelenik meg, ezért normál szóközre cseréljük.
  return formatted.replace(/\s+/g, ' ');
}

function formatPercent(ratio) {
  return `${(ratio * 100).toLocaleString('hu-HU', { maximumFractionDigits: 1 })}%`;
}

function drawStatTile(ctx, x, y, width, height, { value, label, colors, tint }) {
  const radius = 18;
  fillRoundedRect(ctx, x, y, width, height, radius, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.10)');

  // A színes felső élt és a halvány színezést a doboz saját lekerekítésébe vágjuk,
  // így a sarkoknál sem lóg ki semmi.
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.clip();
  const wash = ctx.createLinearGradient(x, y, x, y + height);
  wash.addColorStop(0, tint);
  wash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = wash;
  ctx.fillRect(x, y, width, height);
  const edge = ctx.createLinearGradient(x, y, x + width, y);
  edge.addColorStop(0, colors[0]);
  edge.addColorStop(1, colors[1]);
  ctx.fillStyle = edge;
  ctx.fillRect(x, y, width, 3);
  ctx.restore();

  const innerX = x + 20;
  ctx.save();
  ctx.fillStyle = colors[1];
  ctx.beginPath();
  ctx.arc(innerX + 4, y + 27, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 13px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, label, width - 56), innerX + 16, y + 27);

  const valueFit = fitTextToWidth(ctx, value, {
    maxWidth: width - 40,
    baseSize: 30,
    minSize: 20,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  ctx.font = valueFit.font;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(value, innerX, y + 60);
  ctx.restore();
}

function drawDefaultAvatarRing(ctx, centerX, centerY, radius, colors) {
  const ringRadius = radius + 5;
  const gradient = ctx.createLinearGradient(centerX - ringRadius, centerY - ringRadius, centerX + ringRadius, centerY + ringRadius);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(1, colors[1]);
  ctx.save();
  ctx.shadowColor = colors[1];
  ctx.shadowBlur = 14;
  ctx.lineWidth = 3;
  ctx.strokeStyle = gradient;
  drawCirclePath(ctx, centerX, centerY, ringRadius);
  ctx.stroke();
  ctx.restore();
}

async function renderInviteCard({
  guildName,
  guildIconUrl,
  targetName,
  targetAvatarUrl,
  targetUserId,
  decorations,
  joins,
  leaves,
  net,
  liveContext,
  generatedAtText,
}) {
  const contentWidth = CARD_WIDTH - CARD_PADDING * 2;
  const cardHeight = CARD_PADDING * 2
    + HEADER_HEIGHT + SECTION_GAP
    + HERO_HEIGHT + SECTION_GAP
    + TILE_HEIGHT + SECTION_GAP
    + RETENTION_HEIGHT;

  const canvas = createCanvas(CARD_WIDTH, cardHeight);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, cardHeight, CARD_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, CARD_WIDTH, cardHeight);
  const ambientSpot = ctx.createRadialGradient(CARD_WIDTH * 0.18, cardHeight * 0.1, 20, CARD_WIDTH * 0.18, cardHeight * 0.1, 240);
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);

  const contentX = CARD_PADDING;
  const contentRight = contentX + contentWidth;
  let cursorY = CARD_PADDING;

  // --- Fejléc: szerver-ikon, cím, alatta egyszer a szerver neve; jobbra az időpont ---
  const headerMidY = cursorY + HEADER_HEIGHT / 2;
  const timestampFont = `600 14px ${IMAGE_FONT}`;
  ctx.font = timestampFont;
  const timestampWidth = generatedAtText ? ctx.measureText(generatedAtText).width : 0;

  await drawBrandHeader(ctx, {
    x: contentX,
    midY: headerMidY,
    iconUrl: guildIconUrl,
    title: 'Meghívó statisztika',
    subtitle: guildName,
    titleSize: 24,
    iconSize: 44,
    maxTextWidth: contentWidth - 58 - timestampWidth - 24,
  });

  if (generatedAtText) {
    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = timestampFont;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(generatedAtText, contentRight, headerMidY);
    ctx.restore();
  }

  cursorY += HEADER_HEIGHT + SECTION_GAP;

  // --- Hero panel: avatar, név, helyezés | nettó meghívás ---
  const heroTop = cursorY;
  fillRoundedRect(ctx, contentX, heroTop, contentWidth, HERO_HEIGHT, 24, PANEL_FILL, PANEL_STROKE);
  const heroGloss = ctx.createLinearGradient(contentX, heroTop, contentX, heroTop + HERO_HEIGHT);
  heroGloss.addColorStop(0, 'rgba(255,255,255,0.06)');
  heroGloss.addColorStop(0.4, 'rgba(255,255,255,0.02)');
  heroGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, contentX, heroTop, contentWidth, HERO_HEIGHT, 24, heroGloss);

  const rank = liveContext?.rank ?? null;
  const rankPalette = rank ? getRankPalette(rank) : null;
  const ringColors = rank && rank <= 3 ? rankPalette.badge : ['#7dd3fc', '#6366f1'];

  const avatarSize = 112;
  const avatarRadius = avatarSize / 2;
  const avatarX = contentX + 30;
  const avatarY = heroTop + (HERO_HEIGHT - avatarSize) / 2;
  const avatarCenterX = avatarX + avatarRadius;
  const avatarCenterY = avatarY + avatarRadius;
  const avatarImage = await loadAvatarImage(targetAvatarUrl);

  if (decorations?.glowId) {
    drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, decorations, 'behind');
  }
  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, targetName, targetUserId);
  // A megvásárolt keret átveszi az alap gyűrű helyét, a korona mindkettővel mehet.
  if (!decorations?.frameId) {
    drawDefaultAvatarRing(ctx, avatarCenterX, avatarCenterY, avatarRadius, ringColors);
  }
  if (decorations?.frameId || decorations?.crownId) {
    drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, decorations, 'front');
  }

  const netBlockWidth = 240;
  const dividerX = contentRight - netBlockWidth;
  const nameX = avatarX + avatarSize + 30;
  const nameMaxWidth = dividerX - 28 - nameX;

  // Hosszú névnél előbb kisebb betűvel próbáljuk kiférni, csak utána csonkítunk.
  const nameFit = fitTextToWidth(ctx, targetName, {
    maxWidth: nameMaxWidth,
    baseSize: 32,
    minSize: 24,
    weight: 800,
    fontFamily: IMAGE_NAME_FONT,
  });
  const nameText = truncateToWidth(ctx, targetName, nameMaxWidth, { font: nameFit.font });
  drawGlowText(ctx, nameText, nameX, heroTop + 62, {
    font: nameFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.5)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: 'rgba(120, 210, 255, 0.14)',
    glowBlur: 1.4,
    align: 'left',
    baseline: 'middle',
  });

  const rankRowY = heroTop + 94;
  const rankRowMidY = rankRowY + 15;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (rank) {
    const chipLabel = `#${rank}`;
    ctx.font = `800 15px ${IMAGE_HEADING_FONT}`;
    const chipWidth = Math.max(46, Math.round(ctx.measureText(chipLabel).width) + 28);
    drawCapsule(ctx, nameX, rankRowY, chipWidth, 30, rankPalette.badge, chipLabel, {
      color: '#08111f',
      fontSize: 15,
      weight: 800,
      stroke: 'rgba(255,255,255,0.22)',
    });
    const rankText = `hely a ${formatNumber(liveContext.totalInviters)} meghívó tag közül`;
    ctx.font = `600 15px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    const rankTextX = nameX + chipWidth + 12;
    ctx.fillText(truncateToWidth(ctx, rankText, nameMaxWidth - chipWidth - 12), rankTextX, rankRowMidY);
  } else {
    ctx.font = `600 15px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    let note = 'A rangsor most nem érhető el';
    if (liveContext) {
      // Van kódja, mégsincs rangsorban: bot vagy már nem tagja a szervernek.
      note = liveContext.activeCodes > 0 ? 'Nem szerepel a meghívó toplistán' : 'Jelenleg nincs aktív meghívó kódja';
    }
    ctx.fillText(truncateToWidth(ctx, note, nameMaxWidth), nameX, rankRowMidY);
  }
  ctx.restore();

  // Elválasztó a nettó blokk előtt: középen látszik, a végein elhalványul.
  const divider = ctx.createLinearGradient(0, heroTop + 26, 0, heroTop + HERO_HEIGHT - 26);
  divider.addColorStop(0, 'rgba(180, 210, 255, 0)');
  divider.addColorStop(0.5, 'rgba(180, 210, 255, 0.22)');
  divider.addColorStop(1, 'rgba(180, 210, 255, 0)');
  ctx.fillStyle = divider;
  ctx.fillRect(dividerX, heroTop + 26, 1, HERO_HEIGHT - 52);

  const netCenterX = dividerX + netBlockWidth / 2;
  const netText = formatNumber(net);
  const netFit = fitTextToWidth(ctx, netText, {
    maxWidth: netBlockWidth - 44,
    baseSize: 62,
    minSize: 34,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  drawGlowText(ctx, netText, netCenterX, heroTop + 70, {
    font: netFit.font,
    fillStyle: NET_COLOR,
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(159, 220, 255, 0.22)',
    glowBlur: 2.4,
    align: 'center',
    baseline: 'middle',
  });
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 13px ${IMAGE_FONT}`;
  ctx.letterSpacing = '1.5px';
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText('NETTÓ MEGHÍVÁS', netCenterX, heroTop + 118);
  ctx.restore();

  cursorY += HERO_HEIGHT + SECTION_GAP;

  // --- Statisztika dobozok: DB (csatlakozás/kilépés) és élő Discord adat (kódok) ---
  const tileGap = 14;
  const tileWidth = Math.floor((contentWidth - tileGap * 3) / 4);
  const tiles = [
    {
      label: 'Csatlakozás',
      value: formatNumber(joins),
      colors: ['#86efac', '#22c55e'],
      tint: 'rgba(74, 222, 128, 0.09)',
    },
    {
      label: 'Kilépés',
      value: formatNumber(leaves),
      colors: ['#fca5a5', '#ef4444'],
      tint: 'rgba(248, 113, 113, 0.09)',
    },
    {
      label: 'Aktív kód',
      value: liveContext ? formatNumber(liveContext.activeCodes) : '—',
      colors: ['#93c5fd', '#3b82f6'],
      tint: 'rgba(96, 165, 250, 0.09)',
    },
    {
      label: 'Kódhasználat',
      value: liveContext ? formatNumber(liveContext.activeUses) : '—',
      colors: ['#c4b5fd', '#8b5cf6'],
      tint: 'rgba(167, 139, 250, 0.09)',
    },
  ];
  tiles.forEach((tile, index) => {
    // Az utolsó doboz a maradék pixelt is megkapja, hogy a jobb szél pontosan egy vonalban legyen.
    const tileX = contentX + (tileWidth + tileGap) * index;
    const width = index === tiles.length - 1 ? contentRight - tileX : tileWidth;
    drawStatTile(ctx, tileX, cursorY, width, TILE_HEIGHT, tile);
  });

  cursorY += TILE_HEIGHT + SECTION_GAP;

  // --- Megtartás: a meghívottak hány százaléka maradt a szerveren ---
  fillRoundedRect(ctx, contentX, cursorY, contentWidth, RETENTION_HEIGHT, 18, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.10)');
  const retentionInnerX = contentX + 22;
  const retentionInnerWidth = contentWidth - 44;
  const retentionRatio = joins > 0 ? Math.max(0, Math.min(1, net / joins)) : null;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 14px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(
    retentionRatio === null ? 'Még nem érkezett tag a meghívóival' : 'Bent maradt a meghívottak közül',
    retentionInnerX,
    cursorY + 22,
  );
  ctx.textAlign = 'right';
  ctx.font = `800 16px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = retentionRatio === null ? IMAGE_MUTED : '#86efac';
  ctx.fillText(retentionRatio === null ? '—' : formatPercent(retentionRatio), retentionInnerX + retentionInnerWidth, cursorY + 22);
  ctx.restore();

  const barY = cursorY + 38;
  const barHeight = 10;
  fillRoundedRect(
    ctx,
    retentionInnerX,
    barY,
    retentionInnerWidth,
    barHeight,
    barHeight / 2,
    retentionRatio === null ? 'rgba(180, 210, 255, 0.10)' : 'rgba(248, 113, 113, 0.30)',
  );
  if (retentionRatio) {
    const fillWidth = Math.max(barHeight, Math.round(retentionInnerWidth * retentionRatio));
    const barGradient = ctx.createLinearGradient(retentionInnerX, 0, retentionInnerX + fillWidth, 0);
    barGradient.addColorStop(0, '#22c55e');
    barGradient.addColorStop(1, '#86efac');
    fillRoundedRect(ctx, retentionInnerX, barY, fillWidth, barHeight, barHeight / 2, barGradient);
  }

  ctx.restore();
  return canvas.encode('png');
}

function buildFallbackEmbed({
  targetUser, guildIcon, guildName, joins, leaves, net, liveContext,
}) {
  const lines = [
    `✅ ${formatNumber(joins)} csatlakozás`,
    `❌ ${formatNumber(leaves)} kilépés`,
  ];
  if (liveContext) {
    lines.push(`🔗 ${formatNumber(liveContext.activeCodes)} aktív kód • ${formatNumber(liveContext.activeUses)} felhasználás`);
    if (liveContext.rank) {
      lines.push(`🏆 #${liveContext.rank} hely a ${formatNumber(liveContext.totalInviters)} meghívó tag közül`);
    }
  }

  return new EmbedBuilder()
    .setColor(0x2b88ff)
    .setAuthor({
      name: targetUser.tag,
      iconURL: targetUser.displayAvatarURL({ size: 256 }) ?? undefined,
    })
    .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: '​', value: lines.join('\n') },
      { name: '​', value: `Összesen **${formatNumber(net)}** nettó meghívása van!` },
    )
    .setFooter({ text: guildName, iconURL: guildIcon ?? undefined })
    .setTimestamp();
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('invites')
    .setDescription('Meghívó statisztika összefoglaló (join/leave/aktív kód/rangsor).')
    .addUserOption((option) =>
      option
        .setName('felhasznalo')
        .setDescription('Hagyd üresen, ha a saját meghívóidat néznéd.')
        .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser('felhasznalo') ?? interaction.user;
    await interaction.deferReply();

    const guild = interaction.guild;
    const member = guild.members.cache.get(targetUser.id) ?? null;

    const { joins, leaves } = await loadInviteHistory(guild.id, targetUser.id);
    const net = Math.max(0, joins - leaves);

    let liveContext = null;
    try {
      liveContext = await loadLiveInviteContext(guild, targetUser.id);
    } catch (error) {
      console.warn(`Meghívó élő adat lekérése sikertelen (${targetUser.id}): ${error.message}`);
    }

    // A díszek csak kozmetikák: ha a lekérés elbukik, dísz nélkül rajzolunk.
    const decorations = await loadAvatarDecorations(guild.id, targetUser.id).catch(() => null);

    const targetName = resolveDisplayName(member, targetUser);
    const targetAvatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
      ?? targetUser.displayAvatarURL({ extension: 'png', forceStatic: true, size: 256 });
    const guildIconUrl = guild.iconURL({ extension: 'png', forceStatic: true, size: 128 });

    const fallbackEmbed = buildFallbackEmbed({
      targetUser, guildIcon: guildIconUrl, guildName: guild.name, joins, leaves, net, liveContext,
    });

    try {
      const imageBuffer = await withTimeout(
        () => renderInviteCard({
          guildName: guild.name,
          guildIconUrl,
          targetName,
          targetAvatarUrl,
          targetUserId: targetUser.id,
          decorations,
          joins,
          leaves,
          net,
          liveContext,
          generatedAtText: formatGeneratedAt(new Date()),
        }),
        RENDER_TIMEOUT_MS,
        'Meghívó kártya render',
      );
      const attachment = new AttachmentBuilder(imageBuffer, { name: `invites-${targetUser.id}.png` });
      await interaction.editReply({ files: [attachment] });
    } catch (error) {
      console.error(`Meghívó kártya renderelése sikertelen: ${error.message}`);
      await interaction.editReply({ embeds: [fallbackEmbed] });
    }
  },
};
