// A /crash kártyája: a rakéta szorzójának görbéje élőben (a parancs ~1 másodpercenként újrarajzolja). Ugyanazon a képi
// családon, mint a nyerőgép és az aknamező: közös háttér, üvegpanelek, Saira számok; télen a téli dísz is.
//   fent: grafikon (rács, a görbe alatta halvány kitöltéssel, a végén a rakéta, lezuhanáskor robbanás), rajta nagy szorzó;
//   lent három csempe: tét · automatikus kiszállás · kiszállás most / nyeremény / veszteség.
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  formatNumber,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');
const { RATE } = require('./crashGame');

const WIDTH = 1100;
const HEIGHT = 520;
const OUTER_RADIUS = 26;
const PLOT = { x: 36, y: 28, width: 1028, height: 300 };
const TILES = { y: 348, height: 146, gap: 16 };

const ACCENT = {
  countdown: '#7fb4ff',
  flying: '#5fd1ff',
  crashed: '#ff5a67',
};
const COLORS = {
  gold: '#ffd166',
  win: '#8af0c6',
  loss: '#ff8a95',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.85)',
};

function formatMultiplier(value) {
  return `×${new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
}

// A függőleges tengely teteje: legalább 2×, és mindig legyen hely a görbe fölött.
function axisMax(multiplier) {
  return Math.max(2, multiplier * 1.25);
}

// A rács értékei: kerek lépések (0,25 / 0,5 / 1 / 2 / 5 / 10) többszörösei 1 fölött, legfeljebb négy vonal.
function niceSteps(max) {
  const candidates = [0.25, 0.5, 1, 2, 5, 10, 20];
  const step = candidates.find((value) => (max - 1) / value <= 4) ?? 20;
  const values = [];
  for (let value = Math.ceil((1 + 1e-9) / step) * step; value < max; value += step) values.push(Number(value.toFixed(2)));
  return values;
}

// A tengely felirata röviden: ×1,5, ×2, ×10 (fölösleges nullák nélkül).
function axisLabel(value) {
  return `×${new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 }).format(value)}`;
}

function drawGrid(ctx, maxY, toY) {
  ctx.save();
  ctx.strokeStyle = 'rgba(172, 206, 255, 0.10)';
  ctx.lineWidth = 1;
  for (const value of [1, ...niceSteps(maxY)]) {
    const y = Math.round(toY(value)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(PLOT.x + 70, y);
    ctx.lineTo(PLOT.x + PLOT.width - 24, y);
    ctx.stroke();
    drawPlainText(ctx, axisLabel(value), PLOT.x + 62, y, { size: 22, weight: 700, color: 'rgba(214, 224, 242, 0.82)', align: 'right', maxWidth: 70 });
  }
  ctx.restore();
}

// Egyszerű rakéta: test, orr, két szárny és láng; az iránya a görbe érintője.
function drawRocket(ctx, x, y, angle, accent) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const flame = ctx.createLinearGradient(-46, 0, -16, 0);
  flame.addColorStop(0, 'rgba(255, 120, 60, 0)');
  flame.addColorStop(1, 'rgba(255, 200, 90, 0.95)');
  ctx.fillStyle = flame;
  ctx.beginPath();
  ctx.moveTo(-16, -7);
  ctx.quadraticCurveTo(-46, 0, -16, 7);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = rgba(accent, 0.8);
  ctx.shadowBlur = 16;
  ctx.fillStyle = '#eef4ff';
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.quadraticCurveTo(12, -10, -16, -9);
  ctx.lineTo(-16, 9);
  ctx.quadraticCurveTo(12, 10, 22, 0);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-10, -9);
  ctx.lineTo(-20, -18);
  ctx.lineTo(-16, -9);
  ctx.moveTo(-10, 9);
  ctx.lineTo(-20, 18);
  ctx.lineTo(-16, 9);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(5, 0, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawExplosion(ctx, x, y) {
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 0, x, y, 70);
  glow.addColorStop(0, 'rgba(255, 210, 120, 0.9)');
  glow.addColorStop(0.35, 'rgba(255, 90, 103, 0.55)');
  glow.addColorStop(1, 'rgba(255, 90, 103, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - 70, y - 70, 140, 140);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  for (let i = 0; i < 16; i += 1) {
    const radius = i % 2 === 0 ? 30 : 13;
    const angle = (Math.PI / 8) * i;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPlot(ctx, view, accent) {
  drawPanel(ctx, PLOT.x, PLOT.y, PLOT.width, PLOT.height);
  const current = Math.max(1, view.multiplier);
  const maxY = axisMax(current);
  const left = PLOT.x + 80;
  const right = PLOT.x + PLOT.width - 40;
  const top = PLOT.y + 30;
  const bottom = PLOT.y + PLOT.height - 30;
  const toY = (value) => bottom - ((value - 1) / (maxY - 1)) * (bottom - top);
  drawGrid(ctx, maxY, toY);

  // A görbe az indulástól a mostani szorzóig; az idő a vízszintes tengely (mindig kitölti a szélesség ~80%-át).
  const totalMs = Math.max(1, Math.log(current) / RATE);
  const span = right - left;
  const endX = left + span * (view.status === 'countdown' ? 0 : Math.min(0.82, 0.25 + totalMs / 40_000));
  const points = [];
  const steps = 48;
  for (let i = 0; i <= steps; i += 1) {
    const t = (totalMs * i) / steps;
    points.push([left + ((endX - left) * i) / steps, toY(Math.exp(RATE * t))]);
  }
  ctx.save();
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, rgba(accent, 0.18));
  fill.addColorStop(1, rgba(accent, 0));
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.lineTo(points[points.length - 1][0], bottom);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = accent;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = rgba(accent, 0.6);
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  // A játékos kiszállása: arany pont a görbén, felirattal.
  if (view.cashedAt) {
    const cashMs = Math.log(view.cashedAt) / RATE;
    const cx = left + (endX - left) * Math.min(1, cashMs / totalMs);
    const cy = toY(view.cashedAt);
    ctx.save();
    ctx.fillStyle = COLORS.gold;
    ctx.shadowColor = rgba(COLORS.gold, 0.8);
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // A felirat a jelölő jobb oldalára kerül; ha ott nem férne el a grafikonon belül, a bal oldalára.
    const cashText = `kiszálltál ${formatMultiplier(view.cashedAt)}`;
    ctx.save();
    ctx.font = `800 24px "DejaVu Sans", "Noto Sans", sans-serif`;
    const cashWidth = ctx.measureText(cashText).width;
    ctx.restore();
    const flip = cx + 14 + cashWidth > PLOT.x + PLOT.width - 16;
    drawPlainText(ctx, cashText, flip ? cx - 14 : cx + 14, cy - 20, {
      size: 24, weight: 800, color: COLORS.gold, align: flip ? 'right' : 'left', maxWidth: 300,
    });
  }

  const [lastX, lastY] = points[points.length - 1];
  if (view.status === 'crashed') {
    drawExplosion(ctx, lastX, lastY);
  } else {
    const [prevX, prevY] = points[points.length - 2] ?? [lastX - 1, lastY];
    drawRocket(ctx, lastX, lastY, Math.atan2(lastY - prevY, lastX - prevX), accent);
  }

  // A nagy szorzó a grafikon bal felső részén (ott a görbe mindig alacsonyan halad); lezuhanáskor piros.
  const label = view.status === 'countdown' ? 'INDUL…' : formatMultiplier(current);
  const color = view.status === 'crashed' ? COLORS.loss : '#ffffff';
  drawDisplayText(ctx, label, PLOT.x + 104, PLOT.y + 84, {
    size: 104, minSize: 60, maxWidth: 480, color, align: 'left',
    glow: { color: rgba(accent, 0.6), blur: 26 },
  });
  const caption = {
    countdown: 'A rakéta mindjárt felszáll',
    flying: view.cashedAt ? 'Te már kiszálltál, a rakéta még repül' : 'Repül! Szállj ki, mielőtt lezuhan',
    crashed: view.reachedMax ? `A rakéta célba ért (${formatMultiplier(current)})` : `Lezuhant ${formatMultiplier(current)}-nél`,
  }[view.status] ?? '';
  drawPlainText(ctx, caption, PLOT.x + 108, PLOT.y + 156, {
    size: 24, weight: 700, color: view.status === 'crashed' ? COLORS.loss : COLORS.muted, align: 'left', maxWidth: 520,
  });
  if (view.name) {
    drawPlainText(ctx, view.name, PLOT.x + PLOT.width - 24, PLOT.y + 28, { size: 22, weight: 700, color: COLORS.muted, align: 'right', maxWidth: 280 });
  }
}

function drawTile(ctx, x, width, { label, value, sub, valueColor = '#ffffff', accent = null }) {
  const { y, height } = TILES;
  if (accent) {
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.45);
    ctx.shadowBlur = 22;
    fillRoundedRect(ctx, x, y, width, height, 20, 'rgba(18, 31, 55, 0.9)');
    ctx.restore();
  }
  drawPanel(ctx, x, y, width, height);
  if (accent) {
    ctx.save();
    drawRoundedRect(ctx, x + 1, y + 1, width - 2, height - 2, 19);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(accent, 0.85);
    ctx.stroke();
    ctx.restore();
  }
  const innerX = x + 22;
  const innerWidth = width - 44;
  drawDisplayText(ctx, label, innerX, y + 34, { size: 26, minSize: 22, maxWidth: innerWidth, color: COLORS.label, spacing: 3 });
  drawDisplayText(ctx, value, innerX, y + 84, {
    size: 56, minSize: 30, maxWidth: innerWidth, color: valueColor, glow: accent ? { color: rgba(accent, 0.5), blur: 18 } : null,
  });
  drawPlainText(ctx, sub, innerX, y + height - 24, { size: 22, weight: 600, color: COLORS.muted, maxWidth: innerWidth });
}

// view: { status: 'countdown'|'flying'|'crashed', multiplier, stake, autoCashOut, cashedAt, payout, balance, reachedMax, name }
async function renderCrashCard(view) {
  ensureDisplayFont();
  const accent = ACCENT[view.status] ?? ACCENT.flying;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  drawPlot(ctx, view, accent);

  const width = (WIDTH - PLOT.x * 2 - TILES.gap * 2) / 3;
  const xAt = (index) => PLOT.x + index * (width + TILES.gap);
  drawTile(ctx, xAt(0), width, { label: 'TÉT', value: formatNumber(view.stake), sub: 'kredit' });
  drawTile(ctx, xAt(1), width, {
    label: 'AUTOMATIKUS KISZÁLLÁS',
    value: view.autoCashOut ? formatMultiplier(view.autoCashOut) : '–',
    sub: view.autoCashOut ? 'ennél kiszáll a bot' : 'nincs beállítva',
  });
  if (view.cashedAt) {
    drawTile(ctx, xAt(2), width, {
      label: 'NYEREMÉNY', value: `+${formatNumber(view.payout)}`,
      sub: view.balance == null ? `${formatMultiplier(view.cashedAt)}-nél kiszálltál` : `egyenleg: ${formatNumber(view.balance)}`,
      valueColor: COLORS.win, accent: COLORS.gold,
    });
    drawSparkle(ctx, xAt(2) + width - 34, TILES.y + 30, 10, COLORS.gold);
  } else if (view.status === 'crashed') {
    drawTile(ctx, xAt(2), width, {
      label: 'VESZTESÉG', value: `−${formatNumber(view.stake)}`,
      sub: view.balance == null ? 'kredit' : `egyenleg: ${formatNumber(view.balance)}`, valueColor: COLORS.loss, accent: '#ff5a67',
    });
  } else {
    const now = view.status === 'countdown' ? view.stake : view.payout;
    drawTile(ctx, xAt(2), width, {
      label: 'KISZÁLLÁS MOST', value: formatNumber(now), sub: 'a gombbal veheted fel', valueColor: COLORS.gold, accent: COLORS.gold,
    });
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderCrashCard,
  formatMultiplier,
};
