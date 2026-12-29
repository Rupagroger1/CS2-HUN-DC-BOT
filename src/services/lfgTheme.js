// A csapatkereső közös arculata (a tulajdonos kérése, 2026-12-29: egységes, letisztult, prémium megjelenés mind az öt módra).
// Az alapja a CS2 HUN paneljeinek nyelve (assets/panels: ticket, rangválasztó): szénfekete lap, tömör Saira Condensed betű, és
// a −12°-ban dőlő trikolór. Itt minden hely (játékos, szabad hely) és minden rangtábla ugyanígy dől.
//
// Módonként egyetlen szín változik (MODES.color, a mód ikonjának színe); a többi mindenhol ugyanaz.
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');
const { MODES } = require('./lfgModes');
const { premierTier } = require('./premierTiers');

const SLANT = Math.tan((12 * Math.PI) / 180);
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');

const COLORS = {
  bg: '#141418',
  tile: '#202027',
  tileEmpty: '#1a1a20',
  line: '#34343e',
  figure: '#31313b',
  text: '#f2f4f8',
  muted: '#a9acb8',
  red: '#e5394a',
  white: '#eef2f7',
  green: '#2db56e',
};

const DISPLAY = '"Saira Condensed", "Inter", "DejaVu Sans", "Noto Sans", sans-serif';
let fontsReady = false;

function ensureFonts() {
  if (fontsReady) return;
  for (const [file, family] of [['SairaCondensed-Black.ttf', 'Saira Condensed'], ['Inter-Bold.ttf', 'Inter']]) {
    if (!GlobalFonts.has(family)) GlobalFonts.registerFromPath(path.join(FONT_DIR, file), family);
  }
  fontsReady = true;
}

function displayFont(size) {
  return `900 ${size}px ${DISPLAY}`;
}

function modeColor(modeKey) {
  return `#${(MODES[modeKey]?.color ?? 0xeef2f7).toString(16).padStart(6, '0')}`;
}

// A −12°-ban dőlő tábla: az alja x-től indul, a teteje SLANT·magassággal jobbra van; enyhén lekerekített sarkok.
function slantPath(ctx, x, y, width, height, radius = 0) {
  const shift = SLANT * height;
  const points = [[x + shift, y], [x + shift + width, y], [x + width, y + height], [x, y + height]];
  ctx.beginPath();
  if (!radius) {
    points.forEach(([px, py], index) => (index ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  } else {
    ctx.moveTo((points[0][0] + points[1][0]) / 2, y);
    for (let index = 1; index <= 4; index += 1) {
      const [cx, cy] = points[index % 4];
      const [nx, ny] = points[(index + 1) % 4];
      ctx.arcTo(cx, cy, nx, ny, radius);
    }
  }
  ctx.closePath();
}

// A trikolór: három dőlt sáv.
function drawTricolor(ctx, x, y, height, band, gap) {
  [COLORS.red, COLORS.white, COLORS.green].forEach((color, index) => {
    slantPath(ctx, x + index * (band + gap), y, band, height);
    ctx.fillStyle = color;
    ctx.fill();
  });
}

// Sisakos játékos mellképe: az üres helyek, a kereső társai és a mód-bannerek közös alakja. (cx: közép, bottom: a váll alja)
function drawFigure(ctx, cx, bottom, height, color) {
  const k = height / 100;
  ctx.save();
  ctx.translate(cx - 50 * k, bottom - height);
  ctx.scale(k, k);
  ctx.fillStyle = color;
  ctx.beginPath(); // sisak
  ctx.moveTo(21, 41);
  ctx.bezierCurveTo(20, 14, 33, 2, 51, 2);
  ctx.bezierCurveTo(69, 2, 80, 15, 79, 37);
  ctx.lineTo(82, 44);
  ctx.quadraticCurveTo(82, 47, 78, 47);
  ctx.lineTo(24, 47);
  ctx.quadraticCurveTo(21, 46, 21, 41);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath(); // arc és nyak
  ctx.moveTo(30, 51);
  ctx.lineTo(71, 51);
  ctx.bezierCurveTo(71, 64, 64, 73, 51, 73);
  ctx.bezierCurveTo(38, 73, 30, 64, 30, 51);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath(); // váll
  ctx.moveTo(0, 100);
  ctx.bezierCurveTo(1, 84, 10, 76, 30, 72);
  ctx.bezierCurveTo(40, 81, 62, 81, 72, 72);
  ctx.bezierCurveTo(90, 76, 99, 84, 100, 100);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// --- Rangtáblák ---

// A Versengő és a Szárnysegéd rangcsoportjai.
const CS_RANKS = [
  { pattern: /silver|ezüst/i, color: '#aeb9c7', ink: '#14181f' },
  { pattern: /gold\s*nova|\bgn\b|arany/i, color: '#c8953a', ink: '#1c1303' },
  { pattern: /master\s*guardian|\bmg\b/i, color: '#5b8cff', ink: '#ffffff' },
  { pattern: /legendary\s*eagle|\blem?\b/i, color: '#9a63f5', ink: '#ffffff' },
  { pattern: /supreme|\bsmfc\b/i, color: '#e0455a', ink: '#ffffff' },
  { pattern: /global\s*elite|\bge\b/i, color: '#ffd23f', ink: '#241a00' },
];

function faceitStyle(label) {
  const level = Number(/\d+/.exec(label)?.[0]);
  if (!(level >= 1 && level <= 10)) return null;
  if (level === 1) return { color: '#d9dce2', ink: '#14181f' };
  if (level <= 3) return { color: '#3ec24a', ink: '#05210a' };
  if (level <= 7) return { color: '#ffc21f', ink: '#241a00' };
  if (level <= 9) return { color: '#ff7a2b', ink: '#260d00' };
  return { color: '#ea2a3b', ink: '#ffffff' };
}

// Egy rang táblájának színe és felirata bármelyik módban. A Faceit-szint mögötti ELO-tartomány zárójelben áll: a táblára csak a
// szint kerül, mert a kettő együtt olvashatatlanul apró lenne.
function rankPlate(modeKey, label) {
  const text = String(label ?? '').trim();
  if (!text) return null;
  const style = modeKey === 'premier' ? premierTier(text)
    : modeKey === 'faceit' ? faceitStyle(text)
      : CS_RANKS.find((rank) => rank.pattern.test(text));
  return {
    text: modeKey === 'faceit' ? text.replace(/\s*\(.*\)\s*$/, '') : text,
    color: style?.color ?? '#4a4a57',
    ink: style?.ink ?? '#ffffff',
  };
}

module.exports = { COLORS, SLANT, displayFont, drawFigure, drawTricolor, ensureFonts, modeColor, rankPlate, slantPath };
