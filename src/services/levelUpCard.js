// Szintlépés-kártyák a #szintlépés csatornába, egy családban:
// - renderLevelUpCard: normál szint (karcsú kártya: avatar, új szint, jutalom, helyezés, haladás a
//   következő mérföldkőig szintenkénti rekeszekkel);
// - renderLevelUpMilestoneCard: mérföldkő (5., 10., 15. … szint, nagyobb, kiemelt kártya).
const { createCanvas } = require('@napi-rs/canvas');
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
  drawAvatar,
  drawAmbientBackground,
  fitTextToWidth,
  truncateToWidth,
  formatNumber,
} = require('./leaderboardCard');

const WIDTH = 1100;
const PADDING = 28;

// Normál szint kék, a mérföldkövek közül minden 10. arany, a többi lila-kék.
const ACCENTS = {
  blue: { from: '#9cc8ff', to: '#3b89e0', glow: 'rgba(80, 150, 255, 0.18)', pillText: '#06101f' },
  gold: { from: '#ffe39a', to: '#d6a52e', glow: 'rgba(255, 214, 110, 0.22)', pillText: '#231800' },
  violet: { from: '#c7ddff', to: '#7c6fe0', glow: 'rgba(140, 120, 255, 0.22)', pillText: '#0b1020' },
};
const MILESTONE_GOLD = { stroke: 'rgba(255, 214, 110, 0.75)', fill: 'rgba(255, 214, 110, 0.12)' };
// A profilszint a chat- és a hangszint összege: a kártya megmutatja, melyik lépett (a /rank sorainak színeivel).
const SOURCE_STYLES = {
  text: { label: 'CHAT', accent: '#7fe3ff' },
  voice: { label: 'HANG', accent: '#ffa3e3' },
};

function startCard(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, width, height, 26);
  ctx.clip();
  drawAmbientBackground(ctx, width, height);
  return { canvas, ctx };
}

function drawSpotlight(ctx, cx, cy, radius, accent, width, height) {
  const spotlight = ctx.createRadialGradient(cx, cy, 20, cx, cy, radius);
  spotlight.addColorStop(0, accent.glow);
  spotlight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spotlight;
  ctx.fillRect(0, 0, width, height);
}

// Avatar: vásárolt fény mögé, keret/korona elé; dísz nélkül a kiemelés színű gyűrű.
function drawDecoratedAvatar(ctx, cx, cy, size, {
  avatarImage, displayName, userId, decorations, accent,
}) {
  const radius = size / 2;
  if (decorations?.glowId) {
    require('../rankCard').drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'behind');
  }
  drawAvatar(ctx, cx - radius, cy - radius, size, avatarImage, displayName, userId);
  if (!decorations?.frameId) {
    const ring = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    ring.addColorStop(0, accent.from);
    ring.addColorStop(1, accent.to);
    ctx.save();
    ctx.lineWidth = size >= 170 ? 4 : 3.5;
    ctx.strokeStyle = ring;
    drawCirclePath(ctx, cx, cy, radius + 6);
    ctx.stroke();
    ctx.restore();
  }
  if (decorations?.frameId || decorations?.crownId) {
    require('../rankCard').drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'front');
  }
}

function drawAccentPill(ctx, x, midY, label, accent) {
  ctx.save();
  ctx.font = `800 22px ${IMAGE_FONT}`;
  const width = Math.round(ctx.measureText(label).width) + 36;
  const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
  gradient.addColorStop(0, accent.from);
  gradient.addColorStop(1, accent.to);
  fillRoundedRect(ctx, x, midY - 20, width, 40, 20, gradient, 'rgba(255,255,255,0.25)');
  ctx.fillStyle = accent.pillText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, midY + 1);
  ctx.restore();
  return width;
}

// Üveg-címke: „HANG · SZINT 32” – a lépő részszint a kiemelő címke mellett.
function drawSourcePill(ctx, x, midY, source) {
  const style = SOURCE_STYLES[source?.type];
  if (!style || !Number.isFinite(source.level)) return;
  ctx.save();
  ctx.font = `800 22px ${IMAGE_FONT}`;
  const tail = ` · SZINT ${formatNumber(source.level)}`;
  const headWidth = ctx.measureText(style.label).width;
  const width = Math.round(headWidth + ctx.measureText(tail).width) + 36;
  fillRoundedRect(ctx, x, midY - 20, width, 40, 20, 'rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.22)');
  ctx.textBaseline = 'middle';
  ctx.fillStyle = style.accent;
  ctx.fillText(style.label, x + 18, midY + 1);
  ctx.fillStyle = '#f6f9ff';
  ctx.fillText(tail, x + 18 + headWidth, midY + 1);
  ctx.restore();
}

function drawLevelTitle(ctx, level, x, midY, size) {
  drawGlowText(ctx, `${formatNumber(level)}. szint`, x, midY, {
    font: `800 ${size}px ${IMAGE_HEADING_FONT}`,
    fillStyle: '#f6f9ff',
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    baseline: 'middle',
  });
}

function drawName(ctx, displayName, x, midY, maxWidth, { baseSize, minSize }) {
  const fit = fitTextToWidth(ctx, displayName, {
    maxWidth,
    baseSize,
    minSize,
    weight: 700,
    fontFamily: IMAGE_NAME_FONT,
  });
  ctx.save();
  ctx.font = fit.font;
  ctx.fillStyle = '#d7e3f7';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, displayName, maxWidth), x, midY);
  ctx.restore();
}

function drawStatBox(ctx, x, y, width, height, stat, valueSize = 34) {
  fillRoundedRect(ctx, x, y, width, height, 16, 'rgba(12, 21, 38, 0.72)', 'rgba(180, 210, 255, 0.16)');
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `600 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, stat.label, width - 40), x + 20, y + Math.round(height * 0.3));
  const valueFit = fitTextToWidth(ctx, stat.value, {
    maxWidth: width - 40,
    baseSize: valueSize,
    minSize: 26,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  ctx.font = valueFit.font;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(truncateToWidth(ctx, stat.value, width - 40), x + 20, y + Math.round(height * 0.68));
  ctx.restore();
}

// Szintenkénti rekeszek a mérföldkő-blokkban (pl. 21–25): az elért szintek kitöltve, a mérföldkő
// rekesze arany kerettel, fölötte egy mondatban a hátralévő szintek és a cél.
function drawMilestoneTrack(ctx, x, y, width, { level, blockStart, milestone }, accent) {
  const remaining = milestone - level;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `600 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, `Még ${formatNumber(remaining)} szint a ${formatNumber(milestone)}. szintig`, width), x, y);
  ctx.restore();

  const count = milestone - blockStart;
  const gap = 8;
  const segmentWidth = (width - gap * (count - 1)) / count;
  const segmentY = y + 24;
  const segmentHeight = 16;
  for (let index = 0; index < count; index += 1) {
    const segmentLevel = blockStart + index + 1;
    const segmentX = x + index * (segmentWidth + gap);
    if (segmentLevel <= level) {
      const fill = ctx.createLinearGradient(segmentX, 0, segmentX + segmentWidth, 0);
      fill.addColorStop(0, accent.from);
      fill.addColorStop(1, accent.to);
      fillRoundedRect(ctx, segmentX, segmentY, segmentWidth, segmentHeight, segmentHeight / 2, fill);
    } else if (segmentLevel === milestone) {
      fillRoundedRect(ctx, segmentX, segmentY, segmentWidth, segmentHeight, segmentHeight / 2, MILESTONE_GOLD.fill, MILESTONE_GOLD.stroke);
    } else {
      fillRoundedRect(ctx, segmentX, segmentY, segmentWidth, segmentHeight, segmentHeight / 2, 'rgba(148, 163, 184, 0.16)', 'rgba(180, 205, 255, 0.10)');
    }
  }
}

async function renderLevelUpCard({
  level,
  displayName,
  userId,
  avatarImage = null,
  decorations = null,
  stats,
  track,
  source = null,
}) {
  const height = 300;
  const { canvas, ctx } = startCard(WIDTH, height);
  const accent = ACCENTS.blue;

  const avatarSize = 172;
  const avatarCx = PADDING + 26 + avatarSize / 2;
  const avatarCy = height / 2;
  drawSpotlight(ctx, avatarCx, avatarCy, 220, accent, WIDTH, height);
  drawDecoratedAvatar(ctx, avatarCx, avatarCy, avatarSize, {
    avatarImage, displayName, userId, decorations, accent,
  });

  // Jobb oldalt két adat-doboz egymás alatt.
  const columnWidth = 280;
  const columnX = WIDTH - PADDING - columnWidth;
  const boxGap = 12;
  const boxHeight = Math.floor((height - PADDING * 2 - boxGap) / 2);
  stats.slice(0, 2).forEach((stat, index) => {
    drawStatBox(ctx, columnX, PADDING + index * (boxHeight + boxGap), columnWidth, boxHeight, stat, 36);
  });

  const textX = avatarCx + avatarSize / 2 + 40;
  const textWidth = columnX - 30 - textX;
  const pillWidth = drawAccentPill(ctx, textX, 56, 'SZINTLÉPÉS', accent);
  drawSourcePill(ctx, textX + pillWidth + 12, 56, source);
  drawLevelTitle(ctx, level, textX, 122, 62);
  drawName(ctx, displayName, textX, 180, textWidth, { baseSize: 34, minSize: 26 });
  drawMilestoneTrack(ctx, textX, 226, textWidth, track, accent);

  ctx.restore();
  return canvas.encode('png');
}

async function renderLevelUpMilestoneCard({
  level,
  displayName,
  userId,
  avatarImage = null,
  decorations = null,
  stats,
  source = null,
}) {
  const height = 400;
  const { canvas, ctx } = startCard(WIDTH, height);
  const accent = level % 10 === 0 ? ACCENTS.gold : ACCENTS.violet;

  const avatarSize = 200;
  const avatarCx = PADDING + 30 + avatarSize / 2;
  const avatarCy = height / 2;
  drawSpotlight(ctx, avatarCx, avatarCy, 260, accent, WIDTH, height);

  // Halvány, nagy szintszám vízjelként a jobb oldalon (a szövegek alatt).
  ctx.save();
  ctx.font = `800 260px ${IMAGE_HEADING_FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.fillText(String(level), WIDTH - 20, height - 40);
  ctx.restore();

  drawDecoratedAvatar(ctx, avatarCx, avatarCy, avatarSize, {
    avatarImage, displayName, userId, decorations, accent,
  });

  const textX = avatarCx + avatarSize / 2 + 48;
  const textMaxWidth = WIDTH - PADDING - textX;
  const pillWidth = drawAccentPill(ctx, textX, 64, 'MÉRFÖLDKŐ', accent);
  drawSourcePill(ctx, textX + pillWidth + 12, 64, source);
  drawLevelTitle(ctx, level, textX, 138, 74);
  drawName(ctx, displayName, textX, 204, textMaxWidth, { baseSize: 38, minSize: 28 });

  // Három adat-doboz.
  const boxGap = 14;
  const boxY = 250;
  const boxHeight = 112;
  const boxWidth = Math.floor((textMaxWidth - boxGap * (stats.length - 1)) / stats.length);
  stats.forEach((stat, index) => {
    const boxX = textX + index * (boxWidth + boxGap);
    const width = index === stats.length - 1 ? WIDTH - PADDING - boxX : boxWidth;
    drawStatBox(ctx, boxX, boxY, width, boxHeight, stat);
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderLevelUpCard,
  renderLevelUpMilestoneCard,
};
