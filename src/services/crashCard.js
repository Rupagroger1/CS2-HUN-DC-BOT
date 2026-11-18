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

// A nagy szorzó és az alatta lévő felirat (a rajzoláshoz és a „kiszálltál” felirat elhelyezéséhez).
function headline(view) {
  const current = Math.max(1, view.multiplier);
  return {
    label: view.status === 'countdown' ? 'INDUL…' : formatMultiplier(current),
    caption: {
      countdown: 'A rakéta mindjárt felszáll',
      flying: view.cashedAt ? 'Te már kiszálltál, a rakéta még repül' : 'Repül! Szállj ki, mielőtt lezuhan',
      crashed: view.reachedMax ? `A rakéta célba ért (${formatMultiplier(current)})` : `Lezuhant ${formatMultiplier(current)}-nél`,
    }[view.status] ?? '',
  };
}

// A „kiszálltál ×…” felirat helye: a jelölő körül négy jelölt (jobbra fent, balra fent, jobbra lent, balra lent), az első,
// amelyik a grafikonon belül marad, és nem takarja a görbe végét (robbanás vagy rakéta), a nagy szorzót és a nevet.
// 2026-11-18: korábban mindig jobbra fent volt, és ha a kiszállás közel esett a lezuhanáshoz, a robbanás eltakarta.
const CASH_LABEL = { size: 24, half: 15, gap: 14, endClearance: 46 };
function drawCashLabel(ctx, view, { cx, cy }, { endX, endY, top, bottom, left, right }) {
  const text = `kiszálltál ${formatMultiplier(view.cashedAt)}`;
  ctx.save();
  ctx.font = `800 ${CASH_LABEL.size}px "DejaVu Sans", "Noto Sans", sans-serif`;
  const width = Math.min(300, ctx.measureText(text).width);
  ctx.restore();
  // A nagy szorzó (kb. 0,58 × betűméret karakterenként, legfeljebb 480 px) és az alatta lévő felirat valódi szélességgel.
  const { label, caption } = headline(view);
  ctx.save();
  ctx.font = `700 24px "DejaVu Sans", "Noto Sans", sans-serif`;
  const captionWidth = Math.min(520, ctx.measureText(caption).width);
  ctx.restore();
  const blocked = [
    { x0: PLOT.x + 96, y0: PLOT.y + 22, x1: PLOT.x + 112 + Math.min(480, label.length * 60), y1: PLOT.y + 128 },
    { x0: PLOT.x + 100, y0: PLOT.y + 138, x1: PLOT.x + 116 + captionWidth, y1: PLOT.y + 172 },
  ];
  if (view.name) blocked.push({ x0: PLOT.x + PLOT.width - 320, y0: PLOT.y + 8, x1: PLOT.x + PLOT.width, y1: PLOT.y + 48 });
  // A görbe végén túl (jobbra a robbanástól/rakétától) is van hely, ha a jelölő épp a vég közelében van.
  const pastEnd = Math.max(cx + CASH_LABEL.gap, endX + CASH_LABEL.endClearance + 4);
  const candidates = [
    { x: cx + CASH_LABEL.gap, dy: -22, align: 'left' },
    { x: cx - CASH_LABEL.gap, dy: -22, align: 'right' },
    { x: pastEnd, dy: -22, align: 'left' },
    { x: cx + CASH_LABEL.gap, dy: 30, align: 'left' },
    { x: cx - CASH_LABEL.gap, dy: 30, align: 'right' },
    { x: pastEnd, dy: 30, align: 'left' },
    { x: cx + CASH_LABEL.gap, dy: 58, align: 'left' },
    { x: cx - CASH_LABEL.gap, dy: 58, align: 'right' },
  ].map((c) => {
    const { x } = c;
    const y = cy + c.dy;
    const box = c.align === 'left'
      ? { x0: x, y0: y - CASH_LABEL.half, x1: x + width, y1: y + CASH_LABEL.half }
      : { x0: x - width, y0: y - CASH_LABEL.half, x1: x, y1: y + CASH_LABEL.half };
    return { ...c, x, y, box };
  });
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const distanceToEnd = (box) => {
    const nx = Math.max(box.x0, Math.min(endX, box.x1));
    const ny = Math.max(box.y0, Math.min(endY, box.y1));
    return Math.hypot(endX - nx, endY - ny);
  };
  const fits = (c) => c.box.x0 >= left - 60 && c.box.x1 <= right + 30 && c.box.y0 >= top - 20 && c.box.y1 <= bottom + 20
    && distanceToEnd(c.box) >= CASH_LABEL.endClearance
    && !blocked.some((b) => overlaps(c.box, b));
  // Ha egyik sem fér el hibátlanul: a legkevesebb ütközés, azon belül a görbe végétől legtávolabbi.
  const score = (c) => blocked.filter((b) => overlaps(c.box, b)).length * 1000
    + (distanceToEnd(c.box) < CASH_LABEL.endClearance ? 500 : 0) - Math.min(400, distanceToEnd(c.box));
  const chosen = candidates.find(fits) ?? candidates.reduce((best, c) => (score(c) < score(best) ? c : best));
  drawPlainText(ctx, text, chosen.x, chosen.y, {
    size: CASH_LABEL.size, weight: 800, color: COLORS.gold, align: chosen.align, maxWidth: 300,
  });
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

  // A játékos kiszállása: arany pont a görbén, felirattal (a felirat a robbanás/rakéta után kerül rá, lásd lent).
  let cashMark = null;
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
    cashMark = { cx, cy };
  }

  const [lastX, lastY] = points[points.length - 1];
  if (view.status === 'crashed') {
    drawExplosion(ctx, lastX, lastY);
  } else {
    const [prevX, prevY] = points[points.length - 2] ?? [lastX - 1, lastY];
    drawRocket(ctx, lastX, lastY, Math.atan2(lastY - prevY, lastX - prevX), accent);
  }

  if (cashMark) {
    drawCashLabel(ctx, view, cashMark, { endX: lastX, endY: lastY, top, bottom, left, right });
  }

  // A nagy szorzó a grafikon bal felső részén (ott a görbe mindig alacsonyan halad); lezuhanáskor piros.
  const { label, caption } = headline(view);
  const color = view.status === 'crashed' ? COLORS.loss : '#ffffff';
  drawDisplayText(ctx, label, PLOT.x + 104, PLOT.y + 84, {
    size: 104, minSize: 60, maxWidth: 480, color, align: 'left',
    glow: { color: rgba(accent, 0.6), blur: 26 },
  });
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
