// Szintlépés-kártyák a #szintlépés csatornába. Egy elrendezés, két fokozat:
// - normál szint: avatar, név, jutalom, haladás a következő SZINT-rangig, jobb oldalt a nagy szintszám;
// - mérföldkő (5., 10., 15. …): nagyobb kártya, erősebb fény; ha a szinthez rang tartozik, „ÚJ RANG”.
// A kiemelőszín a tag SZINT-rangjának színe (5 fehér, 10 türkiz, 15 zöld …), a szám a rangikonok stílusában
// (keskeny, vastag Saira Condensed), így a kártya és a rangikon egy családot alkot.
const path = require('node:path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { drawSeasonDecor } = require('./seasonDecor');
const {
  IMAGE_FONT,
  IMAGE_NAME_FONT,
  IMAGE_MUTED,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawAvatar,
  drawAmbientBackground,
  fitTextToWidth,
  truncateToWidth,
  formatNumber,
} = require('./leaderboardCard');

const WIDTH = 1100;
const PADDING = 40;
const DISPLAY_FAMILY = 'Saira Condensed Black';
const DISPLAY_FONT_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'SairaCondensed-Black.ttf');
const DISPLAY_FONT = `"${DISPLAY_FAMILY}", ${IMAGE_FONT}`;
// Ha a tagnak még nincs SZINT-rangja (vagy a rangnak nincs színe), ez a kiemelőszín.
const DEFAULT_ACCENT = '#9cc8ff';
const REWARD_COLOR = '#ffd166';

const LAYOUTS = {
  normal: {
    height: 300,
    avatarSize: 176,
    label: 74,
    name: 124,
    nameSize: 46,
    reward: 174,
    next: 218,
    track: 238,
    numberCaption: 82,
    numberMid: 176,
    numberSize: 176,
    glow: 0.16,
    glowRadius: 240,
  },
  milestone: {
    height: 360,
    avatarSize: 208,
    label: 92,
    name: 148,
    nameSize: 52,
    reward: 206,
    next: 262,
    track: null,
    numberCaption: 98,
    numberMid: 210,
    numberSize: 210,
    glow: 0.26,
    glowRadius: 300,
  },
};

let displayFontReady = null;
function ensureDisplayFont() {
  if (displayFontReady === null) {
    try {
      displayFontReady = Boolean(GlobalFonts.registerFromPath(DISPLAY_FONT_PATH, DISPLAY_FAMILY))
        || GlobalFonts.has(DISPLAY_FAMILY);
    } catch {
      displayFontReady = false;
    }
  }
  return displayFontReady;
}

function rgba(hex, alpha) {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

// Nagybetűs címke ritkított betűközzel (a canvas betűköz-támogatására nem hagyatkozunk).
function drawSpacedText(ctx, text, x, midY, { font, color, spacing, align = 'left' }) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * (chars.length - 1);
  let cursor = align === 'center' ? x - total / 2 : x;
  chars.forEach((char, index) => {
    ctx.fillText(char, cursor, midY);
    cursor += widths[index] + spacing;
  });
  ctx.restore();
  return total;
}

function drawGlow(ctx, cx, cy, radius, color, alpha, width, height) {
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  glow.addColorStop(0, rgba(color, alpha));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

// Avatar: vásárolt fény mögé, keret elé; keret nélkül a rang színű gyűrű.
function drawDecoratedAvatar(ctx, cx, cy, size, {
  avatarImage, displayName, userId, decorations, accent,
}) {
  const radius = size / 2;
  if (decorations?.glowId) {
    require('../rankCard').drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'behind');
  }
  drawAvatar(ctx, cx - radius, cy - radius, size, avatarImage, displayName, userId);
  if (!decorations?.frameId) {
    ctx.save();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accent;
    ctx.shadowColor = rgba(accent, 0.55);
    ctx.shadowBlur = 18;
    drawCirclePath(ctx, cx, cy, radius + 7);
    ctx.stroke();
    ctx.restore();
  }
  if (decorations?.frameId) {
    require('../rankCard').drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'front');
  }
}

function drawName(ctx, displayName, x, midY, maxWidth, baseSize) {
  const fit = fitTextToWidth(ctx, displayName, {
    maxWidth,
    baseSize,
    minSize: 30,
    weight: 700,
    fontFamily: IMAGE_NAME_FONT,
  });
  ctx.save();
  ctx.font = fit.font;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(4, 8, 20, 0.55)';
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 8;
  ctx.fillText(truncateToWidth(ctx, displayName, maxWidth), x, midY);
  ctx.restore();
}

// „+360 kredit”, sikertelen jóváírásnál halvány figyelmeztetés.
function drawReward(ctx, reward, x, midY) {
  if (!reward || reward.amount <= 0) return;
  ctx.save();
  ctx.textBaseline = 'middle';
  if (reward.granted) {
    ctx.font = `700 30px ${IMAGE_FONT}`;
    ctx.fillStyle = REWARD_COLOR;
    const amount = `+${formatNumber(reward.amount)}`;
    ctx.fillText(amount, x, midY);
    const amountWidth = ctx.measureText(amount).width;
    ctx.font = `400 26px ${IMAGE_FONT}`;
    ctx.fillStyle = rgba(REWARD_COLOR, 0.8);
    ctx.fillText(' kredit', x + amountWidth, midY + 1);
  } else {
    ctx.font = `600 24px ${IMAGE_FONT}`;
    ctx.fillStyle = '#ffb4a8';
    ctx.fillText('A kreditjutalom jóváírása nem sikerült', x, midY);
  }
  ctx.restore();
}

// Balra „Következő rang: SZINT 10” (a rang a saját színével), jobbra – a sáv végéhez igazítva – „még 3 szint”.
function drawNextGoal(ctx, next, x, midY, width, { showRemaining }) {
  if (!next) return;
  const parts = next.tier
    ? [
      { text: 'Következő rang: ', color: IMAGE_MUTED, weight: 400 },
      { text: `SZINT ${formatNumber(next.tier.level)}`, color: next.tier.color || DEFAULT_ACCENT, weight: 700 },
    ]
    : [
      { text: 'Következő cél: ', color: IMAGE_MUTED, weight: 400 },
      { text: `${formatNumber(next.level)}. szint`, color: '#ffffff', weight: 700 },
    ];

  ctx.save();
  ctx.textBaseline = 'middle';
  let rightEdge = x + width;
  if (showRemaining && next.remaining > 0) {
    ctx.font = `400 24px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'right';
    const remaining = `még ${formatNumber(next.remaining)} szint`;
    ctx.fillText(remaining, rightEdge, midY);
    rightEdge -= ctx.measureText(remaining).width + 24;
    ctx.textAlign = 'left';
  }
  let cursor = x;
  for (const part of parts) {
    ctx.font = `${part.weight} 24px ${IMAGE_FONT}`;
    const text = truncateToWidth(ctx, part.text, Math.max(0, rightEdge - cursor));
    ctx.fillStyle = part.color;
    ctx.fillText(text, cursor, midY);
    cursor += ctx.measureText(text).width;
  }
  ctx.restore();
}

// Rekeszek a mérföldkő-blokkban (pl. 6–10): az elért szintek a rang színével kitöltve, a cél rekesze
// a következő rang színével körberajzolva.
function drawTrack(ctx, x, y, width, { level, blockStart, goal }, accent, goalColor) {
  const count = goal - blockStart;
  if (count <= 0) return;
  const gap = 10;
  const height = 12;
  const segmentWidth = (width - gap * (count - 1)) / count;
  for (let index = 0; index < count; index += 1) {
    const segmentLevel = blockStart + index + 1;
    const segmentX = x + index * (segmentWidth + gap);
    if (segmentLevel <= level) {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, accent);
    } else if (segmentLevel === goal) {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, rgba(goalColor, 0.14), rgba(goalColor, 0.85));
    } else {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, 'rgba(255, 255, 255, 0.10)');
    }
  }
}

// Jobb oldali blokk: „SZINT” felirat, alatta a nagy szám a rang színével és halvány fénnyel. A kreditkártya ugyanitt
// a „KREDIT” feliratot és az egyenleget mutatja (caption, text, minSize).
function drawLevelNumber(ctx, level, centerX, layout, accent, maxWidth, { caption = 'SZINT', text = null, minSize = 90 } = {}) {
  drawSpacedText(ctx, caption, centerX, layout.numberCaption, {
    font: `900 30px ${DISPLAY_FONT}`,
    color: 'rgba(255, 255, 255, 0.72)',
    spacing: 8,
    align: 'center',
  });
  text = text ?? formatNumber(level);
  const fit = fitTextToWidth(ctx, text, {
    maxWidth,
    baseSize: layout.numberSize,
    minSize,
    weight: 900,
    fontFamily: DISPLAY_FONT,
  });
  ctx.save();
  ctx.font = fit.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText(text);
  const baseline = layout.numberMid + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  ctx.shadowColor = rgba(accent, 0.55);
  ctx.shadowBlur = 36;
  ctx.fillStyle = accent;
  ctx.fillText(text, centerX, baseline);
  ctx.shadowBlur = 0;
  ctx.fillText(text, centerX, baseline);
  ctx.restore();
}

// A szintlépés- és a /rank kártya közös váza (a hívó vágja le a lekerekített sarkokat): háttér és sötétítés,
// a rang színű fények, bal oldalt az avatar, jobb oldalt elválasztó, „SZINT” és a nagy szám (number: { caption, text,
// width, minSize } a kreditkártyának). A háttér alapból a közös sötét hangulat; a /rank és a /kredit a megvásárolt
// kártyatémát rajzolja ide. Visszaadja a középső szövegoszlop bal szélét és szélességét.
function drawLevelCardFrame(ctx, {
  layout, level, accent, avatarImage, displayName, userId, decorations, drawBackground = drawAmbientBackground,
  seasonDecor = false, number = {},
}) {
  const { height } = layout;
  drawBackground(ctx, WIDTH, height);
  // Sötétítés: a háttér csak hangulat, a kiemelőszín a rangé.
  ctx.fillStyle = 'rgba(6, 10, 22, 0.48)';
  ctx.fillRect(0, 0, WIDTH, height);
  // Télen a közös téli-karácsonyi dísz (seasonDecor.js); a megvásárolt kártyatémát a /rank és a /kredit nem díszíti.
  if (seasonDecor) drawSeasonDecor(ctx, WIDTH, height);

  const numberWidth = number.width ?? 220;
  const numberCenterX = WIDTH - PADDING - numberWidth / 2;
  const avatarCx = PADDING + 10 + layout.avatarSize / 2;
  const avatarCy = height / 2;
  drawGlow(ctx, numberCenterX, layout.numberMid, layout.glowRadius, accent, layout.glow, WIDTH, height);
  drawGlow(ctx, avatarCx, avatarCy, 220, accent, layout.glow * 0.7, WIDTH, height);

  drawDecoratedAvatar(ctx, avatarCx, avatarCy, layout.avatarSize, {
    avatarImage, displayName, userId, decorations, accent,
  });

  // Vékony elválasztó a szöveg és a szám között.
  const dividerX = WIDTH - PADDING - numberWidth - 24;
  const divider = ctx.createLinearGradient(0, 40, 0, height - 40);
  divider.addColorStop(0, 'rgba(255, 255, 255, 0)');
  divider.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
  divider.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = divider;
  ctx.fillRect(dividerX, 40, 2, height - 80);
  // number.hidden: a hívó maga rajzolja a jobb oszlopot (a /profil kártyáján a SZINT és a KREDIT egymás alatt).
  if (!number.hidden) drawLevelNumber(ctx, level, numberCenterX, layout, accent, numberWidth - 20, number);

  const textX = avatarCx + layout.avatarSize / 2 + 48;
  return { textX, textWidth: dividerX - 36 - textX, numberCenterX, numberWidth };
}

async function renderLevelUpCard({
  level,
  displayName,
  userId,
  avatarImage = null,
  decorations = null,
  milestone = false,
  newRank = false,
  reward = null,
  tier = null,
  next = null,
}) {
  ensureDisplayFont();
  const layout = milestone ? LAYOUTS.milestone : LAYOUTS.normal;
  const { height } = layout;
  const accent = tier?.color || DEFAULT_ACCENT;

  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, 26);
  ctx.clip();
  const { textX, textWidth } = drawLevelCardFrame(ctx, {
    layout, level, accent, avatarImage, displayName, userId, decorations, seasonDecor: true,
  });

  if (milestone) {
    // Mérföldkőnél a rang színe a kártya alján is végigfut.
    const bar = ctx.createLinearGradient(0, 0, WIDTH, 0);
    bar.addColorStop(0, rgba(accent, 0));
    bar.addColorStop(0.5, rgba(accent, 0.95));
    bar.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = bar;
    ctx.fillRect(0, height - 5, WIDTH, 5);
  }

  const label = milestone ? (newRank ? 'ÚJ RANG' : 'MÉRFÖLDKŐ') : 'SZINTLÉPÉS';
  drawSpacedText(ctx, label, textX, layout.label, {
    font: `900 ${milestone ? 34 : 32}px ${DISPLAY_FONT}`,
    color: accent,
    spacing: 4,
  });
  drawName(ctx, displayName, textX, layout.name, textWidth, layout.nameSize);
  drawReward(ctx, reward, textX, layout.reward);
  // Mérföldkő után a következő cél mindig 5 szintre van, ezt nem írjuk ki külön.
  drawNextGoal(ctx, next, textX, layout.next, textWidth, { showRemaining: !milestone });
  if (layout.track && next) {
    drawTrack(ctx, textX, layout.track, textWidth, {
      level,
      blockStart: next.blockStart,
      goal: next.level,
    }, accent, next.tier?.color || '#ffffff');
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderLevelUpCard,
  drawLevelNumber,
  // A /rank kártya ugyanebből az alapból épül.
  WIDTH,
  DEFAULT_ACCENT,
  DISPLAY_FONT,
  ensureDisplayFont,
  rgba,
  drawSpacedText,
  drawName,
  drawLevelCardFrame,
};
