// A /láda-nyitás képe, a játékbeli ládanyitás mintájára: fent a láda, középen a skinek szalagja egy
// jelzővonallal, alul az eredmény. Három fázis: „spin” (gyors, elmosódott szalag), „slow” (lassul, a nyeremény
// már közeledik), „final” (megállt, a nyeremény középen, a többi elhalványul). Lapos, sötét stílus
// (flatCard.js), 1100 px széles, a Discord kb. a felét mutatja.
const { createCanvas } = require('@napi-rs/canvas');
const { drawRoundedRect, fillRoundedRect, loadAvatarImage } = require('./leaderboardCard');
const {
  COLORS: BASE_COLORS,
  ensureFont,
  drawText,
  fitSize,
  centeredBaseline,
  drawBackground,
  drawPanel,
  drawVerticalDivider,
} = require('./flatCard');
const crateImages = require('./crateImages.json');

const WIDTH = 1100;
const PAD = 24;
const GAP = 12;
const OUTER_RADIUS = 24;
const HEADER_HEIGHT = 56;
const REEL_HEIGHT = 236;
const RESULT_HEIGHT = 148;
const TILE_WIDTH = 184;
const TILE_HEIGHT = 196;
const TILE_GAP = 10;
const PITCH = TILE_WIDTH + TILE_GAP;
const HEIGHT = PAD + HEADER_HEIGHT + GAP + REEL_HEIGHT + GAP + RESULT_HEIGHT + PAD;

const STEAM_IMAGE_BASE = 'https://community.akamai.steamstatic.com/economy/image/';
const IMAGE_SIZE_SUFFIX = '/256fx192f';
const IMAGE_TIMEOUT_MS = 2500;

const COLORS = {
  ...BASE_COLORS,
  tile: '#172235',
  marker: '#f2c14e',
  neutral: '#5b6b86',
};

// A CS2 ritkaságszínei.
const RARITY_COLORS = {
  blue: '#4b69ff',
  purple: '#8847ff',
  pink: '#d32ce6',
  red: '#eb4b4b',
  gold: '#e4ae39',
};

function rarityColor(tag) {
  return RARITY_COLORS[String(tag ?? '').toLowerCase()] ?? COLORS.neutral;
}

// Kés és kesztyű: a szalagon arany ★ csempe, mint a játékban; csak a végén derül ki, mi az.
function isSpecialItem(item) {
  const name = String(item?.name ?? '');
  return String(item?.color ?? '').toLowerCase() === 'gold' || /^[*★]/.test(name);
}

// „AK-47 | Asiimov” -> fegyver és minta; a kés/kesztyű „*” jele ★ lesz.
function splitItemName(name) {
  const clean = String(name ?? 'Ismeretlen').replace(/^\*\s*/, '★ ').trim();
  const index = clean.indexOf('|');
  if (index < 0) return { weapon: null, skin: clean };
  return { weapon: clean.slice(0, index).trim(), skin: clean.slice(index + 1).trim() };
}

function imageUrl(imageId) {
  return imageId ? `${STEAM_IMAGE_BASE}${imageId}${IMAGE_SIZE_SUFFIX}` : null;
}

function loadItemImage(name) {
  return loadAvatarImage(imageUrl(crateImages.items?.[name]), IMAGE_TIMEOUT_MS);
}

function loadCrateImage(name) {
  return loadAvatarImage(imageUrl(crateImages.crates?.[name]), IMAGE_TIMEOUT_MS);
}

// A szalag és a láda képei egyszerre, időkorláttal; ami nem jön meg, helyette a csempén a fegyver neve áll.
async function loadCardImages(crateName, itemNames) {
  const unique = [...new Set(itemNames)];
  const [crateImage, ...images] = await Promise.all([
    loadCrateImage(crateName),
    ...unique.map((name) => loadItemImage(name)),
  ]);
  return { crateImage, itemImages: new Map(unique.map((name, index) => [name, images[index]])) };
}

// --- Rajzelemek ---

function drawImageContain(ctx, image, centerX, centerY, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.drawImage(image, centerX - width / 2, centerY - height / 2, width, height);
}

function drawStar(ctx, centerX, centerY, radius, color) {
  ctx.save();
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const r = index % 2 === 0 ? radius : radius * 0.45;
    const x = centerX + Math.cos(angle) * r;
    const y = centerY + Math.sin(angle) * r;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawTile(ctx, item, left, top, { hideSpecial }) {
  const color = rarityColor(item.color);
  fillRoundedRect(ctx, left, top, TILE_WIDTH, TILE_HEIGHT, 10, COLORS.tile);

  ctx.save();
  drawRoundedRect(ctx, left, top, TILE_WIDTH, TILE_HEIGHT, 10);
  ctx.clip();
  const glow = ctx.createLinearGradient(0, top + TILE_HEIGHT, 0, top + TILE_HEIGHT * 0.35);
  glow.addColorStop(0, `${color}66`);
  glow.addColorStop(1, `${color}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(left, top, TILE_WIDTH, TILE_HEIGHT);
  ctx.fillStyle = color;
  ctx.fillRect(left, top + TILE_HEIGHT - 6, TILE_WIDTH, 6);
  ctx.restore();

  const centerX = left + TILE_WIDTH / 2;
  const centerY = top + (TILE_HEIGHT - 6) / 2;
  if (hideSpecial && isSpecialItem(item)) {
    drawStar(ctx, centerX, centerY, 46, RARITY_COLORS.gold);
    return;
  }
  if (item.image) {
    drawImageContain(ctx, item.image, centerX, centerY, TILE_WIDTH - 16, TILE_HEIGHT - 44);
    return;
  }
  const { weapon, skin } = splitItemName(item.name);
  drawText(ctx, weapon ?? skin, centerX, centerY + 8, {
    size: 22,
    weight: 600,
    color: COLORS.secondary,
    align: 'center',
    maxWidth: TILE_WIDTH - 20,
  });
}

// A szalag egy külön, átlátszatlan vásznon: így az elmosás (több eltolt rajzolás átlaga) pontos marad.
function renderStrip(strip, winnerIndex, offset, width, { hideSpecial, final }) {
  const canvas = createCanvas(width, REEL_HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.panel;
  ctx.fillRect(0, 0, width, REEL_HEIGHT);
  const centerX = width / 2;
  const top = (REEL_HEIGHT - TILE_HEIGHT) / 2;
  strip.forEach((item, index) => {
    const tileCenter = centerX + (index - winnerIndex) * PITCH + offset;
    const left = Math.round(tileCenter - TILE_WIDTH / 2);
    if (left > width || left + TILE_WIDTH < 0) return;
    drawTile(ctx, item, left, top, { hideSpecial: hideSpecial || (final && index !== winnerIndex) });
    if (final && index !== winnerIndex) {
      fillRoundedRect(ctx, left, top, TILE_WIDTH, TILE_HEIGHT, 10, 'rgba(13, 19, 31, 0.62)');
    }
  });
  if (final) {
    const winner = strip[winnerIndex];
    ctx.save();
    drawRoundedRect(ctx, centerX - TILE_WIDTH / 2 + 1, top + 1, TILE_WIDTH - 2, TILE_HEIGHT - 2, 10);
    ctx.strokeStyle = rarityColor(winner?.color);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}

const PHASES = {
  spin: { offset: 2.6, blurPasses: 8, blurSpread: 40, hideSpecial: true },
  slow: { offset: 0.42, blurPasses: 4, blurSpread: 12, hideSpecial: true },
  final: { offset: 0, blurPasses: 1, blurSpread: 0, hideSpecial: false },
};

function drawReel(ctx, data, x, y, width) {
  const phase = PHASES[data.phase] ?? PHASES.final;
  drawPanel(ctx, x, y, width, REEL_HEIGHT);
  const strip = renderStrip(data.strip, data.winnerIndex, Math.round(phase.offset * PITCH), width - 2, {
    hideSpecial: phase.hideSpecial,
    final: data.phase === 'final',
  });

  ctx.save();
  drawRoundedRect(ctx, x + 1, y + 1, width - 2, REEL_HEIGHT - 2, 15);
  ctx.clip();
  // Mozgás-elmosás: n eltolt példány egyenlő súlyú átlaga (az i. rétegé 1/(i+1)).
  for (let pass = 0; pass < phase.blurPasses; pass += 1) {
    const shift = phase.blurPasses === 1 ? 0 : (pass / (phase.blurPasses - 1) - 0.5) * phase.blurSpread;
    ctx.globalAlpha = 1 / (pass + 1);
    ctx.drawImage(strip, x + 1 + shift, y);
  }
  ctx.globalAlpha = 1;

  // A két szélén elhalványul, mint a játékban.
  for (const [from, to] of [[x, x + 150], [x + width, x + width - 150]]) {
    const fade = ctx.createLinearGradient(from, 0, to, 0);
    fade.addColorStop(0, 'rgba(18, 27, 43, 0.95)');
    fade.addColorStop(1, 'rgba(18, 27, 43, 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(Math.min(from, to), y, 150, REEL_HEIGHT);
  }

  // Jelzővonal középen, fent és lent egy-egy kis háromszöggel; a végén csak a háromszögek, hogy a
  // nyeremény képe tisztán látsszon.
  const centerX = Math.round(x + width / 2);
  ctx.fillStyle = COLORS.marker;
  if (data.phase !== 'final') ctx.fillRect(centerX - 1.5, y + 10, 3, REEL_HEIGHT - 20);
  for (const [tipY, baseY] of [[y + 22, y + 8], [y + REEL_HEIGHT - 22, y + REEL_HEIGHT - 8]]) {
    ctx.beginPath();
    ctx.moveTo(centerX, tipY);
    ctx.lineTo(centerX - 9, baseY);
    ctx.lineTo(centerX + 9, baseY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawHeader(ctx, data, x, y, width) {
  const midY = y + HEADER_HEIGHT / 2;
  let textX = x + 4;
  if (data.crateImage) {
    drawImageContain(ctx, data.crateImage, x + 36, midY, 72, 54);
    textX = x + 84;
  }
  const right = x + width - 4;
  const priceWidth = drawText(ctx, data.priceText, right, centeredBaseline(midY, 24), { size: 24, weight: 600, align: 'right' });
  drawText(ctx, 'Ár', right - priceWidth - 12, centeredBaseline(midY, 22), { size: 22, weight: 500, color: COLORS.muted, align: 'right' });
  const maxWidth = right - priceWidth - 60 - textX;
  const size = fitSize(ctx, data.crateName, maxWidth, 34, 26, 800);
  drawText(ctx, data.crateName, textX, centeredBaseline(midY, size), { size, weight: 800, maxWidth });
}

function drawResult(ctx, data, x, y, width) {
  drawPanel(ctx, x, y, width, RESULT_HEIGHT);
  const statsWidth = 460;
  const statsLeft = x + width - statsWidth;
  const left = x + 24;

  if (data.phase !== 'final' || !data.result) {
    ctx.fillStyle = COLORS.neutral;
    fillRoundedRect(ctx, left, y + 26, 6, RESULT_HEIGHT - 52, 3, COLORS.neutral);
    drawText(ctx, 'Nyitás…', left + 26, centeredBaseline(y + RESULT_HEIGHT / 2, 42), { size: 42, weight: 800, color: COLORS.secondary });
    return;
  }

  const { result } = data;
  const color = rarityColor(result.color);
  fillRoundedRect(ctx, left, y + 22, 6, RESULT_HEIGHT - 44, 3, color);
  const textLeft = left + 26;
  const textWidth = statsLeft - 24 - textLeft;
  const { weapon, skin } = splitItemName(result.name);
  if (weapon) {
    drawText(ctx, weapon, textLeft, y + 50, { size: 24, weight: 500, color: COLORS.secondary, maxWidth: textWidth });
  }
  const skinSize = fitSize(ctx, skin, textWidth, 42, 30, 800);
  drawText(ctx, skin, textLeft, y + 96, { size: skinSize, weight: 800, maxWidth: textWidth });
  if (result.chanceText) {
    drawText(ctx, result.chanceText, textLeft, y + 128, { size: 22, weight: 500, color: COLORS.muted, maxWidth: textWidth });
  }

  drawVerticalDivider(ctx, statsLeft, y + 22, y + RESULT_HEIGHT - 22);
  const columnWidth = statsWidth / 2;
  [
    { label: 'Eladási érték', value: result.sellValueText },
    { label: 'Egyenleged', value: result.balanceText },
  ].forEach((stat, index) => {
    const columnLeft = statsLeft + 24 + index * columnWidth;
    const innerWidth = columnWidth - 36;
    drawText(ctx, stat.label, columnLeft, y + 56, { size: 22, weight: 600, color: COLORS.secondary, maxWidth: innerWidth });
    const valueSize = fitSize(ctx, stat.value, innerWidth, 34, 24, 750);
    drawText(ctx, stat.value, columnLeft, y + 100, { size: valueSize, weight: 750, maxWidth: innerWidth });
  });
}

/**
 * @param {object} data
 * @param {'spin'|'slow'|'final'} data.phase
 * @param {string} data.crateName
 * @param {string} data.priceText       pl. „4 000 kredit”
 * @param {import('@napi-rs/canvas').Image|null} data.crateImage
 * @param {Array<{name: string, color: string, image: object|null}>} data.strip
 * @param {number} data.winnerIndex
 * @param {{name, color, chanceText, sellValueText, balanceText}} [data.result]  csak a „final” fázisban
 */
async function renderCrateCard(data) {
  ensureFont();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const contentWidth = WIDTH - PAD * 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, HEIGHT);
  let cursorY = PAD;
  drawHeader(ctx, data, PAD, cursorY, contentWidth);
  cursorY += HEADER_HEIGHT + GAP;
  drawReel(ctx, data, PAD, cursorY, contentWidth);
  cursorY += REEL_HEIGHT + GAP;
  drawResult(ctx, data, PAD, cursorY, contentWidth);
  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderCrateCard,
  loadCardImages,
  splitItemName,
  isSpecialItem,
  rarityColor,
};
