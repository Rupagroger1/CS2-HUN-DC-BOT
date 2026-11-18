// A /nyerőgép kártyája: 3×3-as gép, mellette két-két mutató-csempe (tét, egyenleg, nyeremény, munkamenet).
// Ugyanazon a képi családon van, mint a szintlépés- és a /rank kártya (közös háttér, Saira számok, panelek);
// 1100 px széles, hogy a Discord pontosan a felére (~550 px) kicsinyítse, és a feliratok így is olvashatók legyenek.
//
// Egy kártya a pörgetés egy pillanatát mutatja: a hengerek közül `stopped` db már megállt (a többi pörög),
// az eredmény-állapotban a nyerő vonalak kiemelve, a többi mező halványítva.
// A szimbólumok előre renderelt PNG-k (scripts/render-slot-symbols.js, assets/slot) – futásidőben nincs SVG/Path2D.
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const {
  IMAGE_FONT,
  IMAGE_MUTED,
  IMAGE_TEXT,
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  fitTextToWidth,
  truncateToWidth,
  formatNumber,
  formatCompactNumber,
} = require('./leaderboardCard');
const { DISPLAY_FONT, ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { SYMBOLS, COLUMNS, ROWS } = require('./slotGame');
const { drawSeasonDecor } = require('./seasonDecor');

const WIDTH = 1100;
const HEIGHT = 576;
const OUTER_RADIUS = 26;
const SPRITE_DIR = path.join(__dirname, '..', '..', 'assets', 'slot');

const TILE_WIDTH = 220;
const FRAME = { x: 280, y: 129, width: 540, height: 418, radius: 30, border: 14 };
const WINDOW = {
  x: FRAME.x + FRAME.border,
  y: FRAME.y + FRAME.border,
  width: FRAME.width - FRAME.border * 2,
  height: FRAME.height - FRAME.border * 2,
};
const COLUMN_GAP = 10;
const COLUMN_WIDTH = (WINDOW.width - COLUMN_GAP * (COLUMNS - 1)) / COLUMNS;
const ROW_HEIGHT = WINDOW.height / ROWS;
const SYMBOL_SIZE = 130;
const TILE_GAP = 20;
const TILE_HEIGHT = (FRAME.height - TILE_GAP) / 2;

const COLORS = {
  positive: '#8af0c6',
  negative: '#fdb4b4',
  neutral: '#d6deeb',
  gold: '#ffd166',
};

// Eredmény-fokozatonként a cím és a kiemelőszín. A cím a kártya egyetlen „állapotjelzője”.
const TIER_STYLE = {
  spinning: { title: 'NYERŐGÉP', accent: '#7fb4ff', glow: 0.16, titleColor: '#ffffff' },
  lose: { title: 'NINCS NYEREMÉNY', accent: '#7f95bd', glow: 0.1, titleColor: 'rgba(214, 224, 242, 0.9)' },
  partial: { title: 'KIS NYEREMÉNY', accent: '#ffd166', glow: 0.22, titleColor: '#ffffff' },
  even: { title: 'TÉT VISSZA', accent: '#ffd166', glow: 0.22, titleColor: '#ffffff' },
  win: { title: 'NYERTÉL', accent: '#ffd166', glow: 0.3, titleColor: '#fff3c4' },
  big: { title: 'NAGY NYEREMÉNY', accent: '#ffbf2e', glow: 0.4, titleColor: '#fff3c4', sparkles: 10 },
  jackpot: { title: 'JACKPOT', accent: '#ffd94a', glow: 0.55, titleColor: '#fff6cf', sparkles: 22 },
};

let spritesPromise = null;
function loadSprites() {
  if (!spritesPromise) {
    spritesPromise = Promise.all(SYMBOLS.map(async (symbol) => {
      const buffer = await fs.promises.readFile(path.join(SPRITE_DIR, `${symbol.key}.png`));
      return [symbol.key, await loadImage(buffer)];
    })).then((entries) => Object.fromEntries(entries)).catch((error) => {
      spritesPromise = null;
      throw error;
    });
  }
  return spritesPromise;
}

function hexToRgb(hex) {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// A színt a célszín felé keveri (t = 0..1), pl. mix(accent, '#ffffff', 0.5) = világosabb árnyalat.
function mix(hex, target, t) {
  const from = hexToRgb(hex);
  const to = hexToRgb(target);
  const channel = (index) => Math.round(from[index] + (to[index] - from[index]) * t);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

// Determinisztikus „véletlen”: ugyanaz a pörgő-kép ugyanabból a magból mindig ugyanaz.
function makeRandom(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function cellRect(row, column) {
  return {
    x: WINDOW.x + column * (COLUMN_WIDTH + COLUMN_GAP),
    y: WINDOW.y + row * ROW_HEIGHT,
    width: COLUMN_WIDTH,
    height: ROW_HEIGHT,
  };
}

function cellCenter(row, column) {
  const rect = cellRect(row, column);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

// --- Szöveg ---------------------------------------------------------------------------------------

// Nagy Saira szám/felirat: a látható betűk (nem a betűtípus doboza) kerülnek a midY köré, és ha kell, kisebb lesz.
function drawDisplayText(ctx, text, x, midY, {
  size, minSize = 30, maxWidth = Infinity, color = '#ffffff', align = 'left', glow = null, spacing = 0,
}) {
  ctx.save();
  let fontSize = size;
  ctx.font = `900 ${fontSize}px ${DISPLAY_FONT}`;
  const chars = Array.from(text);
  const measure = () => {
    const widths = chars.map((char) => ctx.measureText(char).width);
    return { widths, total: widths.reduce((sum, width) => sum + width, 0) + spacing * (chars.length - 1) };
  };
  let measured = measure();
  while (fontSize > minSize && measured.total > maxWidth) {
    fontSize -= 1;
    ctx.font = `900 ${fontSize}px ${DISPLAY_FONT}`;
    measured = measure();
  }
  const metrics = ctx.measureText(text.replace(/[^\p{L}\p{N}]/gu, '') || 'H');
  const baseline = midY + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  let cursor = align === 'center' ? x - measured.total / 2 : (align === 'right' ? x - measured.total : x);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const paint = (fill, blur, blurColor) => {
    ctx.fillStyle = fill;
    ctx.shadowColor = blurColor ?? 'transparent';
    ctx.shadowBlur = blur;
    let at = cursor;
    chars.forEach((char, index) => {
      ctx.fillText(char, at, baseline);
      at += measured.widths[index] + spacing;
    });
  };
  if (glow) paint(color, glow.blur, glow.color);
  paint(color, 0, null);
  ctx.restore();
  return measured.total;
}

// Alsó, halvány sor: 24 px, szűk helyen legfeljebb 22 px-ig kisebb, csak végső esetben „…”.
function drawSub(ctx, text, x, midY, maxWidth, color = IMAGE_MUTED) {
  ctx.save();
  const fit = fitTextToWidth(ctx, text, {
    maxWidth, baseSize: 24, minSize: 22, weight: 600, fontFamily: IMAGE_FONT,
  });
  ctx.font = fit.font;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, text, maxWidth), x, midY);
  ctx.restore();
}

// --- Gép ------------------------------------------------------------------------------------------

function drawMachineFrame(ctx, accent) {
  const { x, y, width, height, radius, border } = FRAME;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 12;
  const metal = ctx.createLinearGradient(x, y, x, y + height);
  metal.addColorStop(0, mix(accent, '#ffffff', 0.62));
  metal.addColorStop(0.18, mix(accent, '#ffffff', 0.12));
  metal.addColorStop(0.55, mix(accent, '#000000', 0.38));
  metal.addColorStop(0.82, mix(accent, '#000000', 0.12));
  metal.addColorStop(1, mix(accent, '#000000', 0.55));
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.restore();

  // Fényes felső perem és sötét belső él.
  ctx.save();
  drawRoundedRect(ctx, x + 1.5, y + 1.5, width - 3, height - 3, radius - 1);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.stroke();
  ctx.restore();

  // Az ablak: sötét mélyedés.
  ctx.save();
  drawRoundedRect(ctx, WINDOW.x - 3, WINDOW.y - 3, WINDOW.width + 6, WINDOW.height + 6, 20);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fill();
  drawRoundedRect(ctx, WINDOW.x, WINDOW.y, WINDOW.width, WINDOW.height, 17);
  ctx.fillStyle = '#050a16';
  ctx.fill();
  ctx.restore();

  // Nyerővonal-jelzők a középső sor két oldalán, a peremen.
  const midY = WINDOW.y + WINDOW.height / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.shadowColor = rgba('#000000', 0.5);
  ctx.shadowBlur = 4;
  ctx.beginPath();
  ctx.moveTo(x + 1, midY - 12);
  ctx.lineTo(x + border + 2, midY);
  ctx.lineTo(x + 1, midY + 12);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + width - 1, midY - 12);
  ctx.lineTo(x + width - border - 2, midY);
  ctx.lineTo(x + width - 1, midY + 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCellBackground(ctx, row, column, { highlighted = false, accent }) {
  const { x, y, width, height } = cellRect(row, column);
  const fill = ctx.createLinearGradient(x, y, x, y + height);
  fill.addColorStop(0, '#0d1830');
  fill.addColorStop(1, '#13264a');
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, width, height);
  if (highlighted) {
    const glow = ctx.createRadialGradient(x + width / 2, y + height / 2, 6, x + width / 2, y + height / 2, width * 0.62);
    glow.addColorStop(0, rgba(accent, 0.5));
    glow.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x, y, width, height);
  }
  if (row > 0) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(x, y, width, 1);
  }
}

function drawSymbol(ctx, sprite, cx, cy, scale = 1) {
  const size = SYMBOL_SIZE * scale;
  ctx.drawImage(sprite, cx - size / 2, cy - size / 2, size, size);
}

// Pörgő henger: elmosott, függőlegesen széthúzott szimbólum-szellemek és sebesség-csíkok.
function drawSpinningColumn(ctx, column, sprites, random, accent) {
  const x = WINDOW.x + column * (COLUMN_WIDTH + COLUMN_GAP);
  for (let row = 0; row < ROWS; row += 1) {
    drawCellBackground(ctx, row, column, { accent });
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, WINDOW.y, COLUMN_WIDTH, WINDOW.height);
  ctx.clip();
  const centerX = x + COLUMN_WIDTH / 2;
  const offset = random() * ROW_HEIGHT;
  for (let index = -1; index <= ROWS; index += 1) {
    const symbol = SYMBOLS[Math.floor(random() * SYMBOLS.length)];
    const cy = WINDOW.y + offset + index * ROW_HEIGHT + ROW_HEIGHT / 2 - ROW_HEIGHT / 2;
    const sprite = sprites[symbol.key];
    // Három, függőlegesen eltolt másolat = mozgás-elmosódás.
    [[-30, 0.22], [30, 0.22], [0, 0.5]].forEach(([shift, alpha]) => {
      ctx.globalAlpha = alpha;
      const size = SYMBOL_SIZE * 0.92;
      ctx.drawImage(sprite, centerX - size / 2, cy + shift - size * 0.62, size, size * 1.24);
    });
  }
  ctx.globalAlpha = 1;
  // Sebesség-csíkok.
  for (let streak = 0; streak < 16; streak += 1) {
    const sx = x + 14 + random() * (COLUMN_WIDTH - 28);
    const sy = WINDOW.y + random() * WINDOW.height;
    const length = 40 + random() * 90;
    const gradient = ctx.createLinearGradient(0, sy, 0, sy + length);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
    gradient.addColorStop(0.5, `rgba(255, 255, 255, ${0.07 + random() * 0.08})`);
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(sx, sy, 2 + random() * 2, length);
  }
  ctx.restore();
}

// Henger-árnyék: felül és alul sötétedik, mintha a henger íve elfordulna.
function drawColumnShading(ctx, column) {
  const x = WINDOW.x + column * (COLUMN_WIDTH + COLUMN_GAP);
  const shade = ctx.createLinearGradient(0, WINDOW.y, 0, WINDOW.y + WINDOW.height);
  shade.addColorStop(0, 'rgba(2, 5, 14, 0.5)');
  shade.addColorStop(0.2, 'rgba(2, 5, 14, 0)');
  shade.addColorStop(0.8, 'rgba(2, 5, 14, 0)');
  shade.addColorStop(1, 'rgba(2, 5, 14, 0.5)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, WINDOW.y, COLUMN_WIDTH, WINDOW.height);
}

function drawWinningLines(ctx, lines, accent) {
  if (!lines.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  lines.forEach(({ line, match }) => {
    const cells = line.cells.slice(0, match).map(([row, column]) => cellCenter(row, column));
    ctx.beginPath();
    cells.forEach((point, index) => (index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)));
    ctx.lineWidth = 16;
    ctx.strokeStyle = rgba(accent, 0.28);
    ctx.shadowColor = rgba(accent, 0.9);
    ctx.shadowBlur = 22;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 7;
    ctx.strokeStyle = mix(accent, '#ffffff', 0.35);
    ctx.stroke();
  });
  ctx.restore();
}

function drawSparkle(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(size * 0.12, -size * 0.12, size, 0);
  ctx.quadraticCurveTo(size * 0.12, size * 0.12, 0, size);
  ctx.quadraticCurveTo(-size * 0.12, size * 0.12, -size, 0);
  ctx.quadraticCurveTo(-size * 0.12, -size * 0.12, 0, -size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSparkles(ctx, count, accent, seed) {
  const random = makeRandom(seed);
  const palette = [accent, '#ffffff', mix(accent, '#ffffff', 0.55), '#ffe9a6'];
  for (let index = 0; index < count; index += 1) {
    // Csillagok a gép szélén; a csempék és a cím feliratára nem esnek.
    const side = random();
    let sx;
    let sy;
    if (side < 0.4) {
      sx = FRAME.x - 4 + random() * 16;
      sy = FRAME.y + random() * FRAME.height;
    } else if (side < 0.8) {
      sx = FRAME.x + FRAME.width - 12 + random() * 16;
      sy = FRAME.y + random() * FRAME.height;
    } else {
      sx = FRAME.x + 20 + random() * (FRAME.width - 40);
      sy = FRAME.y - 4 + random() * 12;
    }
    drawSparkle(ctx, sx, sy, 8 + random() * 13, palette[index % palette.length]);
  }
}

// --- Cím és csempék -------------------------------------------------------------------------------

function drawTitle(ctx, style) {
  const midY = 74;
  drawDisplayText(ctx, style.title, WIDTH / 2, midY, {
    size: 72,
    minSize: 44,
    maxWidth: WIDTH - 2 * 120,
    color: style.titleColor,
    align: 'center',
    spacing: 10,
    glow: { color: rgba(style.accent, 0.75), blur: 30 },
  });
}

function drawTile(ctx, x, y, { label, value, sub, valueColor = '#ffffff', accent = null, glow = false }) {
  if (accent) {
    ctx.save();
    ctx.shadowColor = rgba(accent, glow ? 0.65 : 0.4);
    ctx.shadowBlur = glow ? 30 : 18;
    fillRoundedRect(ctx, x, y, TILE_WIDTH, TILE_HEIGHT, 20, 'rgba(18, 31, 55, 0.9)');
    ctx.restore();
  }
  drawPanel(ctx, x, y, TILE_WIDTH, TILE_HEIGHT);
  if (accent) {
    ctx.save();
    drawRoundedRect(ctx, x + 1, y + 1, TILE_WIDTH - 2, TILE_HEIGHT - 2, 19);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(accent, 0.85);
    ctx.stroke();
    ctx.restore();
  }
  const innerX = x + 22;
  const innerWidth = TILE_WIDTH - 44;
  drawDisplayText(ctx, label, innerX, y + 44, {
    size: 30, minSize: 24, maxWidth: innerWidth, color: 'rgba(255, 255, 255, 0.72)', spacing: 5,
  });
  drawDisplayText(ctx, value, innerX, y + 112, {
    size: 74, minSize: 38, maxWidth: innerWidth, color: valueColor,
    glow: accent ? { color: rgba(accent, 0.55), blur: 22 } : null,
  });
  drawSub(ctx, sub, innerX, y + TILE_HEIGHT - 38, innerWidth);
}

function formatSignedCompact(value) {
  if (value > 0) return `+${formatCompactNumber(value)}`;
  if (value < 0) return `−${formatCompactNumber(Math.abs(value))}`;
  return '0';
}

function formatMultiple(multiple) {
  return new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 }).format(multiple);
}

function formatLineStake(stake) {
  return new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1, useGrouping: 'always' }).format(stake / 5);
}

// --- Kártya ---------------------------------------------------------------------------------------

// state: {
//   grid: [[symbol × 3] × 3],      // az (esetleg még nem látszó) végeredmény
//   stopped: 0..3,                // hány henger állt már meg (3 = végeredmény)
//   stake, balance,               // a tét és az egyenleg (pörgés közben a tét levonása utáni)
//   result: { payout, multiple, lines, tier } | null,
//   session: { spins, net },      // a munkamenet eddigi állása (pörgés közben az előző pörgésig)
//   seed: szám                    // a pörgő hengerek képéhez
// }
async function renderSlotCard(state) {
  ensureDisplayFont();
  const sprites = await loadSprites();
  const {
    grid, stopped = 0, stake, balance, result = null, session, seed = 1,
  } = state;
  const finished = stopped >= COLUMNS && result;
  const tier = finished ? result.tier : 'spinning';
  const style = TIER_STYLE[tier];
  const accent = style.accent;
  const winningCells = new Set();
  if (finished) {
    result.lines.forEach(({ line, match }) => {
      line.cells.slice(0, match).forEach(([row, column]) => winningCells.add(`${row}:${column}`));
    });
  }
  const hasWin = winningCells.size > 0;

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Télen a közös téli-karácsonyi dísz (seasonDecor.js), a gép fénye alatt.
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  // A gép mögötti fény a kiemelőszínnel (nyereménynél arany, erősebb).
  const aura = ctx.createRadialGradient(WIDTH / 2, FRAME.y + FRAME.height / 2, 20, WIDTH / 2, FRAME.y + FRAME.height / 2, 520);
  aura.addColorStop(0, rgba(accent, style.glow));
  aura.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const topGlow = ctx.createRadialGradient(WIDTH / 2, 60, 10, WIDTH / 2, 60, 360);
  topGlow.addColorStop(0, rgba(accent, style.glow * 0.7));
  topGlow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = topGlow;
  // A teljes kártyára: a fény a folt széléig fokozatosan halványul (egy kisebb téglalap vízszintes vonalat hagyna).
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  drawTitle(ctx, style);

  // Csempék.
  const leftX = 40;
  const rightX = WIDTH - 40 - TILE_WIDTH;
  const topY = FRAME.y;
  const bottomY = FRAME.y + TILE_HEIGHT + TILE_GAP;
  drawTile(ctx, leftX, topY, {
    label: 'TÉT',
    value: formatCompactNumber(stake),
    sub: `${formatLineStake(stake)} / vonal`,
  });
  drawTile(ctx, leftX, bottomY, {
    label: 'EGYENLEG',
    value: formatCompactNumber(balance),
    sub: 'kredit',
  });

  if (finished) {
    const win = result.payout > 0;
    drawTile(ctx, rightX, topY, {
      label: 'NYEREMÉNY',
      value: win ? `+${formatCompactNumber(result.payout)}` : '0',
      sub: win ? `${formatMultiple(result.multiple)}× a tét` : 'nincs találat',
      valueColor: win ? COLORS.gold : 'rgba(214, 224, 242, 0.7)',
      accent: win ? accent : null,
      glow: tier === 'big' || tier === 'jackpot',
    });
  } else {
    drawTile(ctx, rightX, topY, {
      label: 'NYEREMÉNY',
      value: '–',
      sub: 'pörög…',
      valueColor: 'rgba(214, 224, 242, 0.55)',
    });
  }
  const net = session?.net ?? 0;
  drawTile(ctx, rightX, bottomY, {
    label: 'NETTÓ',
    value: formatSignedCompact(net),
    sub: `${formatNumber(session?.spins ?? 0)} pörgetés`,
    valueColor: net > 0 ? COLORS.positive : (net < 0 ? COLORS.negative : COLORS.neutral),
  });

  // Gép: váz, ablak, hengerek.
  drawMachineFrame(ctx, accent);
  ctx.save();
  drawRoundedRect(ctx, WINDOW.x, WINDOW.y, WINDOW.width, WINDOW.height, 17);
  ctx.clip();
  const random = makeRandom(seed * 7919 + 13);
  for (let column = 0; column < COLUMNS; column += 1) {
    if (column >= stopped) {
      drawSpinningColumn(ctx, column, sprites, random, accent);
    } else {
      for (let row = 0; row < ROWS; row += 1) {
        drawCellBackground(ctx, row, column, { highlighted: winningCells.has(`${row}:${column}`), accent });
      }
    }
  }
  drawWinningLines(ctx, finished ? result.lines : [], accent);
  for (let column = 0; column < Math.min(stopped, COLUMNS); column += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const center = cellCenter(row, column);
      const won = winningCells.has(`${row}:${column}`);
      drawSymbol(ctx, sprites[grid[row][column].key], center.x, center.y, won ? 1.08 : 1);
      if (hasWin && !won) {
        const rect = cellRect(row, column);
        ctx.fillStyle = 'rgba(5, 10, 22, 0.58)';
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      }
    }
  }
  for (let column = 0; column < COLUMNS; column += 1) {
    drawColumnShading(ctx, column);
  }
  // Üveg-csillanás az ablak bal felső sarkán.
  const glare = ctx.createLinearGradient(WINDOW.x, WINDOW.y, WINDOW.x + WINDOW.width * 0.6, WINDOW.y + WINDOW.height * 0.5);
  glare.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  glare.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glare;
  ctx.beginPath();
  ctx.moveTo(WINDOW.x, WINDOW.y);
  ctx.lineTo(WINDOW.x + WINDOW.width * 0.62, WINDOW.y);
  ctx.lineTo(WINDOW.x, WINDOW.y + WINDOW.height * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (style.sparkles) {
    drawSparkles(ctx, style.sparkles, accent, seed + 5);
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderSlotCard,
  loadSprites,
};
