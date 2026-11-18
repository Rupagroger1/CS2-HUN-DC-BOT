// A /rulett kártyája: balra az európai rulettkerék (37 mező, a golyó a nyerő számon), jobbra az asztal állapota
// (fogadás visszaszámlálással, pörgetés, eredmény) és a tétek listája a nyereményekkel. Ugyanazon a képi családon, mint a
// többi játék; a szövegek a Discord kicsinyítése miatt legalább 22 px-esek (lásd scripts/card-test).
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
const { WHEEL_ORDER, colorOf, colorName } = require('./rouletteGame');

const WIDTH = 1100;
const HEIGHT = 640;
const OUTER_RADIUS = 26;
const WHEEL = { x: 290, y: 330, r: 236 };
const PANEL = { x: 560, y: 36, w: WIDTH - 560 - 36, h: HEIGHT - 72 };
const MAX_ROWS = 8;

const POCKET_FILL = { red: '#c8243a', black: '#141a26', green: '#13955a' };
const POCKET_TEXT = { red: '#ff6b7d', black: '#e8edf7', green: '#3ddc84' };
const COLORS = {
  gold: '#ffd166',
  win: '#8af0c6',
  loss: '#ff8a95',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.86)',
};
const PHASE = {
  betting: { title: 'RULETT', accent: '#7fb4ff' },
  spinning: { title: 'PÖRGETÉS…', accent: '#ffd166' },
  result: { title: 'EREDMÉNY', accent: '#3ddc84' },
  closed: { title: 'LEZÁRVA', accent: '#7f95bd' },
};

const SLICE = (Math.PI * 2) / WHEEL_ORDER.length;

// A mező szöge a kerék elforgatásával: a 0-s mező közepe felül van (−90°), ha a forgatás 0.
function pocketAngle(index, rotation) {
  return -Math.PI / 2 + index * SLICE + rotation;
}

function drawWheel(ctx, { rotation = 0, pocket = null, ballAngle = null, highlight = false }) {
  const { x, y, r } = WHEEL;
  ctx.save();
  // Külső fa/fém perem és árnyék.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 40;
  ctx.beginPath();
  ctx.arc(x, y, r + 22, 0, Math.PI * 2);
  const rim = ctx.createRadialGradient(x, y, r, x, y, r + 22);
  rim.addColorStop(0, '#5a3b1a');
  rim.addColorStop(0.5, '#8a5f2e');
  rim.addColorStop(1, '#3a2510');
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.restore();

  // A 37 mező.
  WHEEL_ORDER.forEach((number, index) => {
    const mid = pocketAngle(index, rotation);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, r, mid - SLICE / 2, mid + SLICE / 2);
    ctx.closePath();
    ctx.fillStyle = POCKET_FILL[colorOf(number)];
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 215, 140, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
  // A nyerő mező kiemelése.
  if (highlight && pocket != null) {
    const index = WHEEL_ORDER.indexOf(pocket);
    const mid = pocketAngle(index, rotation);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, r, mid - SLICE / 2, mid + SLICE / 2);
    ctx.closePath();
    ctx.shadowColor = rgba(COLORS.gold, 0.9);
    ctx.shadowBlur = 24;
    ctx.lineWidth = 4;
    ctx.strokeStyle = COLORS.gold;
    ctx.stroke();
    ctx.restore();
  }
  // Számok a mezőkön, kifelé olvasva.
  WHEEL_ORDER.forEach((number, index) => {
    const mid = pocketAngle(index, rotation);
    ctx.save();
    ctx.translate(x + Math.cos(mid) * (r - 26), y + Math.sin(mid) * (r - 26));
    ctx.rotate(mid + Math.PI / 2);
    ctx.font = `800 22px "DejaVu Sans", "Noto Sans", sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(number), 0, 0);
    ctx.restore();
  });

  // Belső tál és a golyó pályája.
  ctx.beginPath();
  ctx.arc(x, y, r - 58, 0, Math.PI * 2);
  const bowl = ctx.createRadialGradient(x, y - 40, 20, x, y, r - 58);
  bowl.addColorStop(0, '#3b2a18');
  bowl.addColorStop(1, '#1a120a');
  ctx.fillStyle = bowl;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 215, 140, 0.6)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Középső agy (arany kereszt).
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const hub = ctx.createRadialGradient(0, -10, 4, 0, 0, 62);
  hub.addColorStop(0, '#fff1c1');
  hub.addColorStop(0.5, '#d9a441');
  hub.addColorStop(1, '#7a5512');
  ctx.fillStyle = hub;
  for (let i = 0; i < 4; i += 1) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.roundRect?.(-9, -110, 18, 100, 9);
    if (!ctx.roundRect) ctx.rect(-9, -110, 18, 100);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // A golyó: eredménynél a nyerő mező belső szélén, pörgetéskor a pálya egy pontján.
  let angle = ballAngle;
  if (pocket != null && ballAngle == null) angle = pocketAngle(WHEEL_ORDER.indexOf(pocket), rotation);
  if (angle != null) {
    const radius = pocket != null && ballAngle == null ? r - 50 : r - 64;
    const bx = x + Math.cos(angle) * radius;
    const by = y + Math.sin(angle) * radius;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 8;
    const ball = ctx.createRadialGradient(bx - 4, by - 4, 1, bx, by, 13);
    ball.addColorStop(0, '#ffffff');
    ball.addColorStop(1, '#b8c2d6');
    ctx.fillStyle = ball;
    ctx.beginPath();
    ctx.arc(bx, by, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function statusLine(view) {
  switch (view.phase) {
    case 'betting':
      return view.secondsLeft > 0 ? `Fogadás: még ${view.secondsLeft} mp` : 'Indul a pörgetés…';
    case 'spinning': return 'A golyó gurul…';
    case 'result': return view.bets.length ? `${view.winners} nyertes tét a ${view.bets.length}-ből.` : 'Senki nem tett ebben a körben.';
    default: return view.note ?? 'Az asztal bezárult.';
  }
}

function drawResultBadge(ctx, pocket, cx, cy) {
  const color = colorOf(pocket);
  ctx.save();
  ctx.shadowColor = rgba(POCKET_TEXT[color], 0.7);
  ctx.shadowBlur = 26;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.fillStyle = POCKET_FILL[color];
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = COLORS.gold;
  ctx.stroke();
  drawDisplayText(ctx, String(pocket), cx, cy, { size: 60, color: '#ffffff', align: 'center' });
}

// A nyerő szám tulajdonságai két sorban (pl. „FEKETE · PÁRATLAN” és „1–18 · 13–24”).
function pocketTraits(pocket) {
  if (pocket === 0) return ['ZÖLD NULLA', 'MINDEN KÜLSŐ TÉT VESZÍT'];
  return [
    `${colorName(pocket).toUpperCase()} · ${pocket % 2 === 0 ? 'PÁROS' : 'PÁRATLAN'}`,
    `${pocket <= 18 ? '1–18' : '19–36'} · ${pocket <= 12 ? '1–12' : (pocket <= 24 ? '13–24' : '25–36')}`,
  ];
}

// view: { phase: 'betting'|'spinning'|'result'|'closed', stake, secondsLeft, bets: [{ name, label, stake, payout }],
//         pocket, rotation, ballAngle, winners, totalStake, totalPaid, note }
async function renderRouletteCard(view) {
  ensureDisplayFont();
  const phase = PHASE[view.phase] ?? PHASE.closed;
  const accent = phase.accent;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(WHEEL.x, WHEEL.y, 40, WHEEL.x, WHEEL.y, 420);
  glow.addColorStop(0, rgba(accent, 0.22));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const showPocket = view.phase === 'result' && Number.isInteger(view.pocket);
  drawWheel(ctx, {
    rotation: view.rotation ?? 0,
    pocket: showPocket ? view.pocket : null,
    ballAngle: view.phase === 'spinning' ? view.ballAngle ?? 0 : null,
    highlight: showPocket,
  });

  // Jobb oldali panel.
  drawPanel(ctx, PANEL.x, PANEL.y, PANEL.w, PANEL.h);
  const innerX = PANEL.x + 28;
  const innerW = PANEL.w - 56;
  let y = PANEL.y + 50;
  if (showPocket) {
    drawResultBadge(ctx, view.pocket, innerX + 56, y + 34);
    drawDisplayText(ctx, phase.title, innerX + 132, y - 2, { size: 38, color: '#ffffff', spacing: 4, glow: { color: rgba(accent, 0.6), blur: 20 } });
    pocketTraits(view.pocket).forEach((line, index) => {
      drawPlainText(ctx, line, innerX + 132, y + 38 + index * 28, { size: 22, weight: 800, color: COLORS.muted, maxWidth: innerW - 132 });
    });
    y += 116;
  } else {
    drawDisplayText(ctx, phase.title, innerX, y, { size: 48, color: '#ffffff', spacing: 6, glow: { color: rgba(accent, 0.6), blur: 22 } });
    y += 52;
  }
  drawPlainText(ctx, statusLine(view), innerX, y, { size: 24, weight: 700, color: view.phase === 'betting' ? '#eef4ff' : COLORS.muted, maxWidth: innerW });
  y += 34;

  // A tétek listája (a legutóbbiak felül; eredménynél a nyeremény szerint).
  const rowsTop = y;
  const rowH = 44;
  const bets = [...(view.bets ?? [])];
  if (view.phase === 'result') bets.sort((a, b) => (b.payout ?? 0) - (a.payout ?? 0));
  const shown = bets.slice(0, MAX_ROWS);
  if (!shown.length) {
    fillRoundedRect(ctx, innerX, rowsTop, innerW, rowH * 2, 14, 'rgba(255, 255, 255, 0.04)', 'rgba(255, 255, 255, 0.08)');
    drawPlainText(ctx, view.phase === 'betting' ? 'Még nincs tét. Válassz lent egy gombot!' : 'Nem volt tét.', innerX + innerW / 2, rowsTop + rowH, {
      size: 22, weight: 700, color: COLORS.muted, align: 'center', maxWidth: innerW - 30,
    });
  }
  shown.forEach((bet, index) => {
    const ry = rowsTop + index * rowH;
    const won = view.phase === 'result' && bet.payout > 0;
    const lost = view.phase === 'result' && !bet.payout;
    fillRoundedRect(ctx, innerX, ry, innerW, rowH - 6, 12, won ? 'rgba(61, 220, 132, 0.12)' : 'rgba(255, 255, 255, 0.04)', won ? 'rgba(138, 240, 198, 0.55)' : 'rgba(255, 255, 255, 0.07)');
    const mid = ry + (rowH - 6) / 2;
    drawPlainText(ctx, bet.name, innerX + 14, mid, { size: 22, weight: 800, color: '#ffffff', maxWidth: innerW * 0.33 });
    drawPlainText(ctx, bet.label, innerX + innerW * 0.37, mid, { size: 22, weight: 700, color: COLORS.muted, maxWidth: innerW * 0.36 });
    const amount = view.phase === 'result'
      ? (won ? `+${formatNumber(bet.payout)}` : `−${formatNumber(bet.stake)}`)
      : formatNumber(bet.stake);
    drawPlainText(ctx, amount, innerX + innerW - 14, mid, {
      size: 22, weight: 800, color: won ? COLORS.win : (lost ? COLORS.loss : COLORS.gold), align: 'right', maxWidth: innerW * 0.26,
    });
  });
  if (bets.length > MAX_ROWS) {
    drawPlainText(ctx, `+${bets.length - MAX_ROWS} további tét`, innerX, rowsTop + MAX_ROWS * rowH + 8, { size: 22, weight: 700, color: COLORS.muted, maxWidth: innerW });
  }

  // Alul: tét tippenként, kassza, kifizetve.
  const factsY = PANEL.y + PANEL.h - 44;
  const facts = [
    ['TÉT', `${formatNumber(view.stake)}`],
    ['KASSZA', formatNumber(view.totalStake ?? 0)],
    view.phase === 'result' ? ['KIFIZETVE', formatNumber(view.totalPaid ?? 0)] : ['TÉTEK', String(bets.length)],
  ];
  const colW = innerW / 3;
  facts.forEach(([label, value], index) => {
    const fx = innerX + colW * index;
    drawDisplayText(ctx, label, fx, factsY - 16, { size: 22, color: COLORS.label, spacing: 2, maxWidth: colW - 10 });
    drawPlainText(ctx, value, fx, factsY + 16, { size: 26, weight: 800, color: index === 2 && view.phase === 'result' ? COLORS.win : '#ffffff', maxWidth: colW - 10 });
  });
  if (view.phase === 'result' && view.winners > 0) {
    drawSparkle(ctx, WHEEL.x + WHEEL.r - 10, WHEEL.y - WHEEL.r + 30, 12, COLORS.gold);
    drawSparkle(ctx, WHEEL.x - WHEEL.r + 30, WHEEL.y + WHEEL.r - 20, 9, COLORS.gold);
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderRouletteCard,
  pocketTraits,
};
