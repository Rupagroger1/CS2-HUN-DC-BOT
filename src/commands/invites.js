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
  fillRoundedRect,
  drawGlowText,
  formatNumber,
  normalizeDisplayName,
  truncateToWidth,
  fitTextToWidth,
  formatFallbackUserLabel,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawAmbientBackground,
  getRankPalette,
} = require('../services/leaderboardCard');

const RENDER_TIMEOUT_MS = Number.parseInt(process.env.INVITES_CARD_RENDER_TIMEOUT_MS ?? '12000', 10);
const INVITES_FETCH_TIMEOUT_MS = Number.parseInt(process.env.INVITES_CARD_FETCH_TIMEOUT_MS ?? '8000', 10);

const CARD_WIDTH = 900;
const CARD_PADDING = 22;
const CARD_RADIUS = 26;
const HEADER_HEIGHT = 66;
const HERO_HEIGHT = 168;
const STAT_ROW_HEIGHT = 74;
const FOOTER_HEIGHT = 40;
const SECTION_GAP = 16;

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

// A rangsor és az aktív kód-adatok élő Discord API adatból (guild.invites.fetch) jönnek,
// nem a saját DB-számlálóból, hogy a szám garantáltan valós idejű legyen — ha ez a hívás
// bármi miatt (pl. hiányzó Manage Guild jog) elbukik, a kártya a DB-alapú join/leave
// adatokkal még mindig működik, csak a rangsor/aktív kód rész marad ki.
async function loadLiveInviteContext(guild, targetUserId) {
  const invites = await withTimeout(
    () => guild.invites.fetch(),
    INVITES_FETCH_TIMEOUT_MS,
    'Meghívók lekérése (élő)',
  );

  const usesByInviter = new Map();
  const codesByInviter = new Map();

  for (const invite of invites.values()) {
    const inviterId = invite.inviter?.id;
    if (!inviterId) continue;
    usesByInviter.set(inviterId, (usesByInviter.get(inviterId) ?? 0) + (invite.uses ?? 0));
    codesByInviter.set(inviterId, (codesByInviter.get(inviterId) ?? 0) + 1);
  }

  const ranked = [...usesByInviter.entries()]
    .map(([inviterId, uses]) => ({ inviterId, uses, codes: codesByInviter.get(inviterId) ?? 0 }))
    .sort((a, b) => (b.uses !== a.uses ? b.uses - a.uses : b.codes - a.codes));

  const rankIndex = ranked.findIndex((entry) => entry.inviterId === targetUserId);

  return {
    activeCodes: codesByInviter.get(targetUserId) ?? 0,
    activeUses: usesByInviter.get(targetUserId) ?? 0,
    rank: rankIndex >= 0 ? rankIndex + 1 : null,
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
  // Az Intl néha keskeny, nem törhető szóközt ad vissza ( ) - canvas fontokban ez
  // gyakran üres/hiányzó glifként jelenik meg, ezért normál szóközre cseréljük.
  return `${formatted.replace(/\s+/g, ' ')}-kor`;
}

function drawStatCapsule(ctx, x, y, width, height, { value, label, colors, textColor, mutedTextColor }) {
  fillRoundedRect(ctx, x, y, width, height, 18, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.10)');

  const accentBar = ctx.createLinearGradient(x, y, x, y + height);
  accentBar.addColorStop(0, colors[0]);
  accentBar.addColorStop(1, colors[1]);
  fillRoundedRect(ctx, x, y + 10, 5, height - 20, 2.5, accentBar);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const valueFont = `800 26px ${IMAGE_HEADING_FONT}`;
  ctx.font = valueFont;
  ctx.fillStyle = textColor;
  ctx.fillText(value, x + 24, y + height / 2 - 12);

  ctx.font = `600 14px ${IMAGE_FONT}`;
  ctx.fillStyle = mutedTextColor ?? IMAGE_MUTED;
  ctx.fillText(label, x + 24, y + height / 2 + 14);
  ctx.restore();
}

async function renderInviteCard({
  guildName,
  guildIconUrl,
  targetName,
  targetAvatarUrl,
  targetUserId,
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
    + STAT_ROW_HEIGHT + SECTION_GAP
    + FOOTER_HEIGHT;

  const canvas = createCanvas(CARD_WIDTH, cardHeight);
  const ctx = canvas.getContext('2d');

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(CARD_RADIUS, 0);
  ctx.arcTo(CARD_WIDTH, 0, CARD_WIDTH, cardHeight, CARD_RADIUS);
  ctx.arcTo(CARD_WIDTH, cardHeight, 0, cardHeight, CARD_RADIUS);
  ctx.arcTo(0, cardHeight, 0, 0, CARD_RADIUS);
  ctx.arcTo(0, 0, CARD_WIDTH, 0, CARD_RADIUS);
  ctx.closePath();
  ctx.clip();

  drawAmbientBackground(ctx, CARD_WIDTH, cardHeight);
  const ambientSpot = ctx.createRadialGradient(CARD_WIDTH * 0.18, cardHeight * 0.1, 20, CARD_WIDTH * 0.18, cardHeight * 0.1, 240);
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);

  let cursorY = CARD_PADDING;
  const contentX = CARD_PADDING;

  // --- Fejléc ---
  drawGlowText(ctx, 'Meghívó statisztika', contentX, cursorY + HEADER_HEIGHT / 2, {
    font: `800 30px ${IMAGE_HEADING_FONT}`,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.16)',
    glowBlur: 2,
    baseline: 'middle',
  });

  if (guildName) {
    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 16px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(
      truncateToWidth(ctx, guildName, 320, { font: `700 16px ${IMAGE_FONT}` }),
      contentX + contentWidth,
      cursorY + HEADER_HEIGHT / 2,
    );
    ctx.restore();
  }

  cursorY += HEADER_HEIGHT + SECTION_GAP;

  // --- Hero panel: avatar, név, rangsor, nettó meghívás ---
  fillRoundedRect(ctx, contentX, cursorY, contentWidth, HERO_HEIGHT, 24, 'rgba(12, 21, 38, 0.72)', 'rgba(180, 210, 255, 0.12)');

  const heroGloss = ctx.createLinearGradient(contentX, cursorY, contentX, cursorY + HERO_HEIGHT);
  heroGloss.addColorStop(0, 'rgba(255,255,255,0.06)');
  heroGloss.addColorStop(0.4, 'rgba(255,255,255,0.02)');
  heroGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, contentX, cursorY, contentWidth, HERO_HEIGHT, 24, heroGloss);

  const avatarSize = 104;
  const avatarX = contentX + 26;
  const avatarY = cursorY + (HERO_HEIGHT - avatarSize) / 2;
  const avatarImage = await loadAvatarImage(targetAvatarUrl);
  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, targetName, targetUserId);

  const nameX = avatarX + avatarSize + 26;
  const heroRightMargin = 32;
  const heroStatBlockWidth = 280;
  const nameMaxWidth = contentWidth - (nameX - contentX) - heroStatBlockWidth - 24;

  ctx.save();
  ctx.textAlign = 'left';
  const nameFont = `800 30px ${IMAGE_NAME_FONT}`;
  const nameText = truncateToWidth(ctx, targetName, nameMaxWidth, { font: nameFont });
  drawGlowText(ctx, nameText, nameX, cursorY + 46, {
    font: nameFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.5)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: 'rgba(120, 210, 255, 0.14)',
    glowBlur: 1.4,
    align: 'left',
    baseline: 'middle',
  });
  ctx.restore();

  if (liveContext?.rank) {
    const rankPalette = getRankPalette(liveContext.rank);
    const rankLabel = `#${formatNumber(liveContext.rank)} a szerveren (${formatNumber(liveContext.totalInviters)} meghívóból)`;
    ctx.font = '700 15px ' + IMAGE_HEADING_FONT;
    const rankWidth = Math.min(nameMaxWidth, Math.round(ctx.measureText(rankLabel).width) + 32);
    drawCapsule(ctx, nameX, cursorY + 68, rankWidth, 32, rankPalette.badge, rankLabel, {
      color: '#08111f',
      fontSize: 14,
      stroke: 'rgba(255,255,255,0.16)',
    });
  } else {
    ctx.save();
    ctx.font = `600 14px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Jelenleg nincs aktív meghívó kódja', nameX, cursorY + 84);
    ctx.restore();
  }

  const heroStatX = contentX + contentWidth - heroRightMargin;
  ctx.save();
  ctx.textAlign = 'right';
  const netFont = `900 60px ${IMAGE_HEADING_FONT}`;
  drawGlowText(ctx, formatNumber(net), heroStatX, cursorY + 62, {
    font: netFont,
    fillStyle: '#9fdcff',
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(159, 220, 255, 0.22)',
    glowBlur: 2.4,
    align: 'right',
    baseline: 'middle',
  });
  ctx.font = `700 15px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText('NETTÓ MEGHÍVÁS', heroStatX, cursorY + 100);
  ctx.restore();

  cursorY += HERO_HEIGHT + SECTION_GAP;

  // --- Statisztika kapszulák: valós, DB / élő Discord adatból ---
  const statGap = 16;
  const statWidth = Math.floor((contentWidth - statGap * 2) / 3);

  drawStatCapsule(ctx, contentX, cursorY, statWidth, STAT_ROW_HEIGHT, {
    value: formatNumber(joins),
    label: 'Csatlakozás',
    colors: ['#86efac', '#16a34a'],
    textColor: '#eafff0',
  });
  drawStatCapsule(ctx, contentX + statWidth + statGap, cursorY, statWidth, STAT_ROW_HEIGHT, {
    value: formatNumber(leaves),
    label: 'Kilépés',
    colors: ['#fca5a5', '#dc2626'],
    textColor: '#fff0ee',
  });
  const activeLabel = liveContext
    ? `${formatNumber(liveContext.activeUses)} felhasználás`
    : 'Nincs élő adat';
  drawStatCapsule(ctx, contentX + (statWidth + statGap) * 2, cursorY, statWidth, STAT_ROW_HEIGHT, {
    value: liveContext ? `${formatNumber(liveContext.activeCodes)} aktív kód` : '—',
    label: activeLabel,
    colors: ['#93c5fd', '#2563eb'],
    textColor: '#eef6ff',
  });

  cursorY += STAT_ROW_HEIGHT + SECTION_GAP;

  // --- Lábléc ---
  const footerY = cursorY + FOOTER_HEIGHT / 2;
  let footerX = contentX;
  if (guildIconUrl) {
    const guildIcon = await loadAvatarImage(guildIconUrl);
    if (guildIcon) {
      const iconSize = 22;
      ctx.save();
      ctx.beginPath();
      ctx.arc(footerX + iconSize / 2, footerY, iconSize / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(guildIcon, footerX, footerY - iconSize / 2, iconSize, iconSize);
      ctx.restore();
      footerX += iconSize + 10;
    }
  }

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 14px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(`${guildName ?? 'CS2 HUN Hungary'} • ${generatedAtText}`, footerX, footerY);
  ctx.restore();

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
      lines.push(`🏆 #${formatNumber(liveContext.rank)} a szerveren (${formatNumber(liveContext.totalInviters)} meghívóból)`);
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
