// A csapatkereső hirdetésének képe: a csapat felállása (a tulajdonos kérése, 2026-12-29: teljesen újragondolt, egységes és prémium
// megjelenés). Fent a mód neve és a létszám, alatta a csapat helyei dőlt játékoskártyákon: a tag avatarja, neve és rangtáblája; a
// szabad helyen egy sisakos alak körvonala. A színek, a betű és a dőlés közös (lfgTheme.js), módonként csak a kiemelőszín más.
//
// renderLobbyCard(data): data = { mode, modeLabel, full, filled, size, slots: [{ kind: 'owner'|'member'|'mate'|'friend'|'empty',
// name?, avatarUrl?, rankLabel?, ranked?, praises? }] }. A kész képet a tartalma szerint gyorsítótárazza (ugyanarra az állapotra nem
// rajzol újra). `archived: true`, `headline`, `done`: a lezárt keresés keskeny csíkja.
//
// A Discord a képet gépen kb. felére, telefonon kb. harmadára kicsinyíti: a legkisebb betű ezért itt 26 képpontos.
const { createCanvas } = require('@napi-rs/canvas');
const { formatNumber, loadAvatarImage, truncateToWidth } = require('./leaderboardCard');
const { toRenderableText } = require('./cardText');
const { drawIcon } = require('./lfgIcons');
const { COLORS, SLANT, displayFont, drawFigure, drawTricolor, ensureFonts, modeColor, rankPlate, slantPath } = require('./lfgTheme');

const WIDTH = 1100;
const PAD = 28;
const HEADER = 104;
const TILE_HEIGHT = 312;
const PORTRAIT_HEIGHT = 204;
const GAP = 9;
const HEIGHT = HEADER + TILE_HEIGHT + PAD;
const NAME_SIZE = 38;
const PLATE_HEIGHT = 38;
const AVATAR_TIMEOUT_MS = 2500;
const CACHE_LIMIT = 60;

const cache = new Map();

// Nagyobb avatar a nagyobb kártyára (a mentett cím 128 képpontos).
function portraitUrl(url) {
  return typeof url === 'string' ? url.replace(/([?&]size=)\d+/, '$1256') : null;
}

function initials(name) {
  const letters = toRenderableText(name).split(/\s+/).filter(Boolean).map((part) => part[0]).join('');
  return (letters || '?').slice(0, 2).toUpperCase();
}

// Szöveg a Saira betűvel; ha nem fér ki, előbb kisebb lesz, utána „…”-ra végződik. A nagybetűk közepe a `middle` vonalra kerül.
function label(ctx, value, x, middle, { size, minSize = 26, color = COLORS.text, align = 'center', maxWidth = Infinity } = {}) {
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

// Rangtábla: a CS2 Premier tábla formája (vékony csík, utána a tábla), minden módban a rang saját színével.
function drawRankPlate(ctx, plate, centerX, top, maxWidth) {
  const stripe = 10;
  const padding = 16;
  const shift = SLANT * PLATE_HEIGHT;
  const room = maxWidth - stripe - shift - padding;
  let size = 28;
  ctx.font = displayFont(size);
  while (size > 22 && ctx.measureText(plate.text).width > room) {
    size -= 1;
    ctx.font = displayFont(size);
  }
  const body = Math.min(room, ctx.measureText(plate.text).width) + padding;
  const left = centerX - (stripe + body + shift) / 2;
  ctx.fillStyle = plate.color;
  slantPath(ctx, left, top, 5, PLATE_HEIGHT);
  ctx.fill();
  slantPath(ctx, left + stripe, top, body, PLATE_HEIGHT, 3);
  ctx.fill();
  label(ctx, plate.text, left + stripe + (body + shift) / 2, top + PLATE_HEIGHT / 2, { size, minSize: 22, color: plate.ink, maxWidth: room });
}

function drawPortrait(ctx, slot, image, x, y, width, accent) {
  const full = width + SLANT * TILE_HEIGHT;
  const centerX = x + SLANT * (TILE_HEIGHT - PORTRAIT_HEIGHT / 2) + width / 2;
  ctx.save();
  slantPath(ctx, x, y, width, TILE_HEIGHT, 8);
  ctx.clip();
  ctx.beginPath();
  ctx.rect(x, y, full, PORTRAIT_HEIGHT);
  ctx.clip();
  if (image) {
    // Kitölti a kártyát. Széles kártyán (két- és háromfős csapat) a teljes avatar középen áll, mögötte a saját, elmosott képe.
    const side = width + SLANT * PORTRAIT_HEIGHT;
    ctx.imageSmoothingQuality = 'high';
    if (side <= PORTRAIT_HEIGHT * 1.25) {
      ctx.drawImage(image, centerX - side / 2, y + (PORTRAIT_HEIGHT - side) / 2, side, side);
    } else {
      ctx.save();
      ctx.filter = 'blur(22px) brightness(0.35)';
      ctx.drawImage(image, centerX - side * 0.6, y + PORTRAIT_HEIGHT / 2 - side * 0.6, side * 1.2, side * 1.2);
      ctx.restore();
      const inner = PORTRAIT_HEIGHT * 1.12;
      const visible = inner - SLANT * PORTRAIT_HEIGHT;
      slantPath(ctx, centerX - inner / 2, y, visible, PORTRAIT_HEIGHT);
      ctx.clip();
      ctx.drawImage(image, centerX - inner / 2, y + (PORTRAIT_HEIGHT - inner) / 2, inner, inner);
    }
  } else if (slot.kind === 'friend' || slot.kind === 'empty') {
    // A váll a kártya aljához, a dőlés miatt balrább igazodik.
    drawFigure(ctx, centerX - SLANT * 52, y + PORTRAIT_HEIGHT, 150, slot.kind === 'friend' ? '#5a5b69' : COLORS.figure);
  } else {
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(x, y, full, PORTRAIT_HEIGHT);
    ctx.globalAlpha = 1;
    label(ctx, initials(slot.name), centerX, y + PORTRAIT_HEIGHT / 2, { size: 96 });
  }
  ctx.restore();
}

// A tag dicséreteinek száma (/rep) a kép jobb felső sarkában; dicséret nélkül nincs jel.
function drawPraises(ctx, count, x, y, width) {
  const height = 42;
  const iconSize = 26;
  const text = formatNumber(count);
  ctx.font = displayFont(30);
  const textWidth = ctx.measureText(text).width;
  const chipWidth = iconSize + textWidth + 26;
  const left = x + SLANT * (TILE_HEIGHT - height) + width - chipWidth;
  ctx.save();
  slantPath(ctx, x, y, width, TILE_HEIGHT, 8);
  ctx.clip();
  slantPath(ctx, left, y, chipWidth, height);
  ctx.fillStyle = COLORS.green;
  ctx.fill();
  ctx.restore();
  const content = left + (chipWidth + SLANT * height - iconSize - 7 - textWidth) / 2;
  drawIcon(ctx, 'praise', content, y + height / 2 - iconSize / 2 - 1, iconSize, '#ffffff');
  label(ctx, text, content + iconSize + 7, y + height / 2, { size: 30, align: 'left', color: '#ffffff' });
}

function drawSlot(ctx, slot, image, x, y, width, { mode, accent }) {
  const empty = slot.kind === 'empty';
  slantPath(ctx, x, y, width, TILE_HEIGHT, 8);
  ctx.fillStyle = empty ? COLORS.tileEmpty : COLORS.tile;
  ctx.fill();
  drawPortrait(ctx, slot, image, x, y, width, accent);

  // A név és a rang a kártya aljának közepén; a dőlés miatt lejjebb balrább esik a közép.
  const centerAt = (offset) => x + SLANT * (TILE_HEIGHT - offset) + width / 2;
  const nameMiddle = PORTRAIT_HEIGHT + 32;
  const plateTop = PORTRAIT_HEIGHT + 58;
  const inner = width - 10;

  if (empty) {
    ctx.save();
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 2;
    slantPath(ctx, x + 1, y + 1, width - 2, TILE_HEIGHT - 2, 8);
    ctx.stroke();
    ctx.restore();
    label(ctx, 'Szabad hely', centerAt(PORTRAIT_HEIGHT + 54), y + PORTRAIT_HEIGHT + 54, { size: 32, color: COLORS.muted, maxWidth: inner });
    return;
  }

  // A betöltött helyet a mód színe zárja le a kép alatt.
  ctx.save();
  slantPath(ctx, x, y, width, TILE_HEIGHT, 8);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y + PORTRAIT_HEIGHT - 6, width + SLANT * TILE_HEIGHT, 6);
  ctx.restore();

  if (slot.kind === 'friend') {
    label(ctx, 'A kereső társa', centerAt(nameMiddle), y + nameMiddle, { size: 34, maxWidth: inner });
    label(ctx, 'foglalt hely', centerAt(plateTop + 19), y + plateTop + 19, { size: 28, color: COLORS.muted, maxWidth: inner });
    return;
  }
  const plate = slot.ranked === false ? null : rankPlate(mode, slot.rankLabel);
  const alone = slot.ranked === false;
  label(ctx, slot.name, centerAt(alone ? PORTRAIT_HEIGHT + 54 : nameMiddle), y + (alone ? PORTRAIT_HEIGHT + 54 : nameMiddle), { size: NAME_SIZE, minSize: 28, maxWidth: inner });
  if (plate) drawRankPlate(ctx, plate, centerAt(plateTop + PLATE_HEIGHT / 2), y + plateTop, inner);
  else if (slot.ranked !== false) label(ctx, 'rang nélkül', centerAt(plateTop + 19), y + plateTop + 19, { size: 28, color: COLORS.muted, maxWidth: inner });

  if (slot.praises > 0) drawPraises(ctx, slot.praises, x, y, width);
  if (slot.kind === 'owner') {
    // „Kereső” jel a kártya bal alsó képsarkában, a mód színével.
    const tagHeight = 36;
    const tagTop = PORTRAIT_HEIGHT - 6 - tagHeight;
    ctx.font = displayFont(26);
    const tagWidth = ctx.measureText('Kereső').width + 24;
    const tagLeft = x + SLANT * (TILE_HEIGHT - tagTop - tagHeight);
    slantPath(ctx, tagLeft, y + tagTop, tagWidth, tagHeight);
    ctx.fillStyle = accent;
    ctx.fill();
    label(ctx, 'Kereső', tagLeft + (tagWidth + SLANT * tagHeight) / 2, y + tagTop + tagHeight / 2, { size: 26, color: '#0d0d10' });
  }
}

function drawHeader(ctx, data, accent) {
  const middle = HEADER / 2 + 2;
  drawTricolor(ctx, PAD, middle - 24, 48, 9, 6);
  const right = `${data.filled}/${data.size}`;
  ctx.font = displayFont(60);
  const rightWidth = ctx.measureText(right).width;
  label(ctx, String(data.modeLabel ?? '').toLocaleUpperCase('hu-HU'), PAD + 72, middle, { size: 60, align: 'left', maxWidth: WIDTH - PAD * 2 - 100 - rightWidth });
  label(ctx, right, WIDTH - PAD, middle, { size: 60, align: 'right', color: data.full ? COLORS.green : accent });
}

// A lezárt keresés és a már szétment kész csapat keskeny csíkja (2026-12-29): a mód, mi lett vele, és a csapat kis dőlt képei. A
// nem összeállt keresés visszafogott, szürke, hogy a csatornában az élő keresések legyenek feltűnőek; a kész csapat színes marad.
const STRIP_HEIGHT = 136;

function drawStripSlot(ctx, slot, image, x, y, width, height, { accent, done }) {
  const centerX = x + (width + SLANT * height) / 2;
  const empty = slot.kind === 'empty';
  ctx.save();
  slantPath(ctx, x, y, width, height, 6);
  ctx.fillStyle = empty ? COLORS.tileEmpty : COLORS.tile;
  ctx.fill();
  ctx.clip();
  if (image) {
    const side = Math.max(height, width + SLANT * height);
    ctx.imageSmoothingQuality = 'high';
    if (!done) ctx.filter = 'grayscale(1) brightness(0.72)';
    ctx.drawImage(image, centerX - side / 2, y + (height - side) / 2, side, side);
    ctx.filter = 'none';
  } else if (empty || slot.kind === 'friend') {
    drawFigure(ctx, centerX - SLANT * 26, y + height, 76, empty ? COLORS.figure : '#5a5b69');
  } else {
    label(ctx, initials(slot.name), centerX, y + height / 2, { size: 46, color: done ? COLORS.text : COLORS.muted });
  }
  if (!empty) {
    ctx.fillStyle = done ? accent : '#5a5c68';
    ctx.fillRect(x, y + height - 5, width + SLANT * height, 5);
  }
  ctx.restore();
  if (!empty) return;
  slantPath(ctx, x + 1, y + 1, width - 2, height - 2, 6);
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawStrip(ctx, data, images, accent) {
  const done = Boolean(data.done);
  const height = 100;
  const top = (STRIP_HEIGHT - height) / 2;
  const width = 88;
  const total = data.slots.length * width + (data.slots.length - 1) * GAP + SLANT * height;
  const left = WIDTH - PAD - total;
  data.slots.forEach((slot, index) => drawStripSlot(ctx, slot, images[index], left + index * (width + GAP), top, width, height, { accent, done }));
  if (done) drawTricolor(ctx, PAD, top + 8, height - 16, 11, 7);
  else {
    ctx.fillStyle = '#5a5c68';
    slantPath(ctx, PAD + 8, top + 8, 11, height - 16);
    ctx.fill();
  }
  const textLeft = PAD + (done ? 88 : 50);
  const room = left - textLeft - 24;
  label(ctx, String(data.modeLabel ?? '').toLocaleUpperCase('hu-HU'), textLeft, 48, { size: 52, align: 'left', maxWidth: room, color: done ? COLORS.text : '#c9ccd6' });
  label(ctx, data.headline, textLeft, 97, { size: 34, minSize: 28, align: 'left', maxWidth: room, color: done ? COLORS.green : COLORS.muted });
}

async function render(data) {
  ensureFonts();
  const slots = data.slots ?? [];
  const images = await Promise.all(slots.map((slot) => (slot.avatarUrl ? loadAvatarImage(portraitUrl(slot.avatarUrl), AVATAR_TIMEOUT_MS).catch(() => null) : null)));
  const boardHeight = data.archived ? STRIP_HEIGHT : HEIGHT;
  const canvas = createCanvas(WIDTH, boardHeight);
  const ctx = canvas.getContext('2d');
  const accent = modeColor(data.mode);

  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, WIDTH, boardHeight);
  if (data.archived) {
    drawStrip(ctx, data, images, accent);
    return canvas.encode('png');
  }
  drawHeader(ctx, data, data.full ? COLORS.green : accent);
  const shift = SLANT * TILE_HEIGHT;
  const width = (WIDTH - PAD * 2 - shift - GAP * (slots.length - 1)) / Math.max(1, slots.length);
  slots.forEach((slot, index) => drawSlot(ctx, slot, images[index], PAD + index * (width + GAP), HEADER, width, { mode: data.mode, accent }));
  return canvas.encode('png');
}

async function renderLobbyCard(data) {
  const key = JSON.stringify(data);
  if (cache.has(key)) {
    const buffer = cache.get(key);
    cache.delete(key);
    cache.set(key, buffer);
    return buffer;
  }
  const buffer = await render(data);
  cache.set(key, buffer);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return buffer;
}

module.exports = { renderLobbyCard };
