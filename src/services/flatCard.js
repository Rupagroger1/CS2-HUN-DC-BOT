// Az adatgazdag kártyák közös alapja (/szerver fülei, /láda): színek, Inter betű, szövegrajzolás, panel,
// elválasztó vonal és cím. 1100 px széles képekhez méretezve, a Discord ezt kb. 50%-on mutatja.
//
// 2026-11-16 óta (a tulajdonos kérése: „az egésznek hasonló legyen a stílusa, designja”) ugyanazon a képi családon
// vannak, mint a toplista: a közös hangulatos háttér (drawAmbientBackground), üveghatású panelek (cardWidgets.drawPanel)
// és középre írt, derengő cím (drawCardHeader). Télen a háttér a közös téli-karácsonyi díszt is megkapja (seasonDecor.js).
const { toRenderableText } = require('./cardText');
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');
const { truncateToWidth, drawAmbientBackground } = require('./leaderboardCard');
const { drawPanel: drawGlassPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');

const PANEL_RADIUS = 20;

const COLORS = {
  // Átlátszatlan, a panelekkel egyező sötétkék (ahol a felületnek takarnia kell, pl. a láda szalagja alatt).
  well: '#111b2f',
  divider: 'rgba(172, 206, 255, 0.12)',
  text: '#eef4ff',
  secondary: '#b4c3df',
  muted: '#b9c7e2',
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
  const content = maxWidth ? truncateToWidth(ctx, String(text), maxWidth) : toRenderableText(text);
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

// A toplista hátterével azonos: hangulatos átmenet, fények; felül középen halvány jégkék derengés a cím mögött. Télen
// utána a közös téli-karácsonyi dísz (dér, jégkristály, hóesés, ünnepi fény) jön; decor: false, ha a hívó maga
// rajzolja (pl. egy fejléckép után).
function drawBackground(ctx, width, height, { decor = true } = {}) {
  drawAmbientBackground(ctx, width, height);
  // Kicsit sötétebb a toplistánál: ezeken a kártyákon sok az apró szám és a diagram.
  ctx.fillStyle = 'rgba(6, 10, 22, 0.22)';
  ctx.fillRect(0, 0, width, height);
  const spot = ctx.createRadialGradient(width / 2, 40, 30, width / 2, 40, 380);
  spot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  spot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, width, height);
  if (decor) drawSeasonDecor(ctx, width, height);
}

function drawPanel(ctx, x, y, width, height) {
  drawGlassPanel(ctx, x, y, width, height);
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
