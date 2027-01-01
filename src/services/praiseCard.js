// A dicséret-kártya (/rep): egy tag avatarja, neve, az összes dicsérete és a három indok bontása. Ugyanaz az arculat, mint a
// csapatkereső hirdetésének képe (lfgTheme.js): szénfekete lap, tömör betű, a −12°-ban dőlő táblák és a trikolór.
//
// renderPraiseCard({ name, avatarUrl, total, reasons: { comms, team, mood }, added }) – `added`: a most adott dicséret indoka
// (az a tábla zöld). A legkisebb betű 26 képpontos, mert a Discord telefonon kb. harmadára kicsinyíti a képet.
const { createCanvas } = require('@napi-rs/canvas');
const { formatNumber, loadAvatarImage, truncateToWidth } = require('./leaderboardCard');
const { toRenderableText } = require('./cardText');
const { COLORS, SLANT, displayFont, drawFigure, drawTricolor, ensureFonts, slantPath } = require('./lfgTheme');
const { drawIcon } = require('./lfgIcons');
const { REASONS, REASON_KEYS } = require('./praiseStore');

const WIDTH = 1100;
const HEIGHT = 400;
const PAD = 28;
const GAP = 12;
const PORTRAIT = { width: 226, height: HEIGHT - PAD * 2 };
const TILE = { height: 160 };
const AVATAR_TIMEOUT_MS = 2000;

// Egy sor szöveg; ha nem fér ki, előbb kisebb lesz, utána „…”-ra végződik. A nagybetűk közepe a `middle` vonalra kerül.
function line(ctx, value, x, middle, { size, minSize = 26, color = COLORS.text, align = 'left', maxWidth = Infinity }) {
  let content = toRenderableText(value);
  let current = size;
  ctx.font = displayFont(current);
  while (current > minSize && ctx.measureText(content).width > maxWidth) {
    current -= 1;
    ctx.font = displayFont(current);
  }
  if (ctx.measureText(content).width > maxWidth) content = truncateToWidth(ctx, content, maxWidth);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(content, x, middle + current * 0.35);
  return ctx.measureText(content).width;
}

function drawPortrait(ctx, image) {
  const { width, height } = PORTRAIT;
  const full = width + SLANT * height;
  ctx.save();
  slantPath(ctx, PAD, PAD, width, height, 10);
  ctx.fillStyle = COLORS.tile;
  ctx.fill();
  ctx.clip();
  if (image) {
    const side = Math.max(full, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, PAD + (full - side) / 2, PAD + (height - side) / 2, side, side);
  } else {
    drawFigure(ctx, PAD + full / 2 - SLANT * 90, PAD + height, 250, '#5a5b69');
  }
  ctx.fillStyle = COLORS.green;
  ctx.fillRect(PAD, PAD + height - 8, full, 8);
  ctx.restore();
}

function drawReason(ctx, key, count, x, y, width, added) {
  const { height } = TILE;
  const ink = added ? '#ffffff' : COLORS.text;
  slantPath(ctx, x, y, width, height, 8);
  ctx.fillStyle = added ? COLORS.green : COLORS.tile;
  ctx.fill();
  // A tábla felső sora: jel és darabszám; alatta az indok. A dőlés miatt a sorok közepe lejjebb balrább esik.
  const centerAt = (offset) => x + SLANT * (height - offset) + width / 2;
  const number = formatNumber(count);
  ctx.font = displayFont(68);
  const numberWidth = ctx.measureText(number).width;
  const iconSize = 52;
  const rowWidth = iconSize + 16 + numberWidth;
  const left = centerAt(62) - rowWidth / 2;
  drawIcon(ctx, REASONS[key].icon, left, y + 62 - iconSize / 2, iconSize, count || added ? ink : COLORS.muted);
  line(ctx, number, left + iconSize + 16, y + 62, { size: 68, color: count || added ? ink : COLORS.muted });
  line(ctx, REASONS[key].label, centerAt(126), y + 126, { size: 32, color: added ? ink : COLORS.muted, align: 'center', maxWidth: width - 24 });
}

async function renderPraiseCard({ name, avatarUrl = null, total = 0, reasons = {}, added = null }) {
  ensureFonts();
  const image = avatarUrl ? await loadAvatarImage(avatarUrl, AVATAR_TIMEOUT_MS).catch(() => null) : null;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawPortrait(ctx, image);

  // A portré jobb széle dől: a fejléc feljebb van, ezért jobbrább kezdődik, mint az indokok táblái.
  const edgeAt = (y) => PAD + SLANT * (HEIGHT - PAD - y) + PORTRAIT.width;
  const headLeft = edgeAt(PAD) + 30;
  const right = WIDTH - PAD;

  // Jobbra fent a jel és az összes dicséret.
  const totalText = formatNumber(total);
  ctx.font = displayFont(118);
  const totalWidth = ctx.measureText(totalText).width;
  line(ctx, totalText, right, 96, { size: 118, align: 'right', color: total ? COLORS.green : COLORS.muted });
  const iconSize = 78;
  const iconLeft = right - totalWidth - 20 - iconSize;
  drawIcon(ctx, 'praise', iconLeft, 96 - iconSize / 2 - 3, iconSize, total ? COLORS.green : COLORS.muted);
  line(ctx, 'dicséret', right, 172, { size: 34, align: 'right', color: COLORS.muted });

  const nameRoom = iconLeft - 30 - headLeft;
  drawTricolor(ctx, headLeft - 6, 44, 30, 7, 5);
  line(ctx, added ? 'DICSÉRETET KAPOTT' : 'CSAPATTÁRSI DICSÉRETEK', headLeft + 46, 59, { size: 32, color: added ? COLORS.green : COLORS.muted, maxWidth: nameRoom - 46 });
  line(ctx, name, headLeft - 10, 128, { size: 78, minSize: 38, maxWidth: nameRoom });

  const top = HEIGHT - PAD - TILE.height;
  const shift = SLANT * TILE.height;
  const left = edgeAt(HEIGHT - PAD) + GAP;
  const width = (right - left - shift - GAP * (REASON_KEYS.length - 1)) / REASON_KEYS.length;
  REASON_KEYS.forEach((key, index) => drawReason(ctx, key, reasons[key] ?? 0, left + index * (width + GAP), top, width, added === key));
  return canvas.encode('png');
}

module.exports = { renderPraiseCard };
