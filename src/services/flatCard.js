// A lapos, sötét kártyák közös alapja (/aktivitás, /szerver-info): színek, Inter betű, szövegrajzolás,
// panel és elválasztó vonal. 1100 px széles képekhez méretezve, a Discord ezt kb. 50%-on mutatja.
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');
const { fillRoundedRect, truncateToWidth } = require('./leaderboardCard');

const PANEL_RADIUS = 16;

const COLORS = {
  backgroundTop: '#0e1524',
  backgroundBottom: '#0a0f19',
  panel: '#121b2b',
  panelStroke: 'rgba(160, 185, 230, 0.10)',
  divider: 'rgba(160, 185, 230, 0.10)',
  text: '#eaf0fa',
  secondary: '#a7b4ca',
  muted: '#8290a8',
};

// Az Inter változtatható betű: a vastagságot a „wght” tengely adja, a ctx.font súlya csak a
// tartalék betűknek (DejaVu) szól. Ha az Inter nem tölthető be, a DejaVu rajzol.
const INTER_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'Inter-Regular.ttf');
const FONT_STACK = '"Inter", "DejaVu Sans", "Noto Sans", sans-serif';
const CAP_HEIGHT = 0.727;
let fontReady = null;

function ensureFont() {
  if (fontReady === null) {
    try {
      fontReady = GlobalFonts.has('Inter') || Boolean(GlobalFonts.registerFromPath(INTER_PATH, 'Inter'));
    } catch {
      fontReady = false;
    }
  }
  return fontReady;
}

function setFont(ctx, size, weight) {
  ctx.fontVariationSettings = `"wght" ${weight}`;
  ctx.font = `${weight >= 600 ? 'bold' : 'normal'} ${size}px ${FONT_STACK}`;
}

function measureText(ctx, text, size, weight) {
  ctx.save();
  setFont(ctx, size, weight);
  const width = ctx.measureText(text).width;
  ctx.restore();
  return width;
}

// Alapvonalra igazított szöveg; a visszatérési érték a kirajzolt szélesség.
function drawText(ctx, text, x, baseline, {
  size = 22,
  weight = 500,
  color = COLORS.text,
  align = 'left',
  maxWidth = null,
} = {}) {
  if (!text) return 0;
  ctx.save();
  setFont(ctx, size, weight);
  const content = maxWidth ? truncateToWidth(ctx, String(text), maxWidth) : String(text);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(content, x, baseline);
  const width = ctx.measureText(content).width;
  ctx.restore();
  return width;
}

// Az a betűméret (maxSize és minSize között), amellyel a szöveg kifér; utána „…” vág.
function fitSize(ctx, text, maxWidth, maxSize, minSize, weight) {
  let size = maxSize;
  while (size > minSize && measureText(ctx, text, size, weight) > maxWidth) {
    size -= 1;
  }
  return size;
}

// Függőlegesen középre: a nagybetűk magasságát igazítjuk a középvonalhoz.
function centeredBaseline(midY, size) {
  return Math.round(midY + (size * CAP_HEIGHT) / 2);
}

// Szótördelés legfeljebb maxLines sorba; ami nem fér ki, „…”-ra végződik.
function wrapText(ctx, text, maxWidth, maxLines, size, weight) {
  ctx.save();
  setFont(ctx, size, weight);
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (let index = 0; index < words.length; index += 1) {
    const candidate = current ? `${current} ${words[index]}` : words[index];
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = words[index];
    if (lines.length === maxLines - 1) {
      current = words.slice(index).join(' ');
      break;
    }
  }
  if (current) lines.push(current);
  const result = lines.slice(0, maxLines).map((line, index, all) => (
    index === all.length - 1 ? truncateToWidth(ctx, line, maxWidth) : line
  ));
  ctx.restore();
  return result;
}

function drawBackground(ctx, width, height) {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, COLORS.backgroundTop);
  gradient.addColorStop(1, COLORS.backgroundBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function drawPanel(ctx, x, y, width, height) {
  fillRoundedRect(ctx, x + 0.5, y + 0.5, width - 1, height - 1, PANEL_RADIUS, COLORS.panel, COLORS.panelStroke);
}

function drawVerticalDivider(ctx, x, top, bottom) {
  ctx.save();
  ctx.strokeStyle = COLORS.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, top);
  ctx.lineTo(Math.round(x) + 0.5, bottom);
  ctx.stroke();
  ctx.restore();
}

function drawHorizontalDivider(ctx, left, right, y) {
  ctx.save();
  ctx.strokeStyle = COLORS.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, Math.round(y) + 0.5);
  ctx.lineTo(right, Math.round(y) + 0.5);
  ctx.stroke();
  ctx.restore();
}

module.exports = {
  PANEL_RADIUS,
  COLORS,
  FONT_STACK,
  CAP_HEIGHT,
  ensureFont,
  setFont,
  measureText,
  drawText,
  fitSize,
  centeredBaseline,
  wrapText,
  drawBackground,
  drawPanel,
  drawVerticalDivider,
  drawHorizontalDivider,
};
