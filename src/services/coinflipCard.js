// A /fej-vagy-írás kártyája (2026-11-17, a tulajdonos kérése: a régi, szöveges parancsok felújítása, „nagyon profin”, a
// Discord fél méretű nézetében is élesen). Rajzolt érmék: FEJ (arany, koronával) és ÍRÁS (arany, „CS2 HUN” felirattal).
// Állapotok: választás (két érme), kiválasztva (a választott kiemelve), feldobás (forgó, élére álló érme mozgáscsíkokkal),
// eredmény (nagy érme a kijött oldallal, NYERTÉL / VESZTETTÉL). Alul mindig a tét, a (lehetséges) nyeremény és az egyenleg.
// Ugyanazon a képi családon van, mint a többi kártya (közös háttér, Saira feliratok, üvegpanelek, télen a téli dísz).
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  drawAmbientBackground,
  formatNumber,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');

const WIDTH = 1100;
const HEIGHT = 640;
const RADIUS = 26;
const GOLD = '#ffd166';
const WIN = '#4ade80';
const LOSE = '#ff7b86';
const BLUE = '#7fb4ff';

const LABELS = { head: 'FEJ', tail: 'ÍRÁS' };

function drawCrown(ctx, cx, cy, w, color) {
  const h = w * 0.62;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, cy + h / 2);
  ctx.lineTo(cx - w / 2, cy - h * 0.1);
  ctx.lineTo(cx - w / 4, cy + h * 0.15);
  ctx.lineTo(cx, cy - h / 2);
  ctx.lineTo(cx + w / 4, cy + h * 0.15);
  ctx.lineTo(cx + w / 2, cy - h * 0.1);
  ctx.lineTo(cx + w / 2, cy + h / 2);
  ctx.closePath();
  ctx.fill();
  for (const dx of [-w / 2, 0, w / 2]) {
    ctx.beginPath();
    ctx.arc(cx + dx, (dx === 0 ? cy - h / 2 : cy - h * 0.1) - w * 0.06, w * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Egy érme a (cx, cy) középponttal; squash: függőleges lapítás (1 = szemből, 0,1 = élére állva), dim: halványított.
function drawCoin(ctx, cx, cy, r, face, { squash = 1, dim = false, glow = null } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, Math.max(0.08, squash));
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 50;
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
  }
  // Perem (vastagság, ha lapítva látszik).
  const edge = ctx.createLinearGradient(0, -r, 0, r);
  edge.addColorStop(0, '#b07a12');
  edge.addColorStop(1, '#6b4506');
  ctx.fillStyle = edge;
  ctx.beginPath();
  ctx.arc(0, r * 0.08, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  // Lap.
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.05);
  body.addColorStop(0, '#fff3b8');
  body.addColorStop(0.45, '#f2c14e');
  body.addColorStop(1, '#a86e0e');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  // Recézett perem.
  ctx.strokeStyle = 'rgba(110, 70, 8, 0.55)';
  ctx.lineWidth = Math.max(1.5, r * 0.018);
  for (let i = 0; i < 72; i += 1) {
    const a = (Math.PI * 2 * i) / 72;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
    ctx.lineTo(Math.cos(a) * r * 0.99, Math.sin(a) * r * 0.99);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 245, 200, 0.85)';
  ctx.lineWidth = Math.max(2, r * 0.03);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120, 76, 8, 0.6)';
  ctx.lineWidth = Math.max(1.5, r * 0.02);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  // Az oldal jele.
  const ink = '#7a4c06';
  if (squash > 0.35) {
    if (face === 'head') {
      drawCrown(ctx, 0, -r * 0.12, r * 0.9, ink);
      drawDisplayText(ctx, 'FEJ', 0, r * 0.46, { size: Math.round(r * 0.38), color: ink, align: 'center', spacing: 3 });
    } else {
      drawDisplayText(ctx, 'CS2', 0, -r * 0.12, { size: Math.round(r * 0.62), color: ink, align: 'center', spacing: 2 });
      drawDisplayText(ctx, 'HUN · ÍRÁS', 0, r * 0.46, { size: Math.round(r * 0.22), color: ink, align: 'center', spacing: 3 });
    }
  }
  // Csillanás.
  const shine = ctx.createLinearGradient(-r, -r, r * 0.2, r * 0.2);
  shine.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
  shine.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = shine;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  if (dim) {
    ctx.fillStyle = 'rgba(8, 12, 24, 0.6)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.02, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMotion(ctx, cx, cy, r, frame) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 220, 140, 0.35)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i += 1) {
    const offset = (i - 2) * r * 0.32;
    ctx.lineWidth = 6 - Math.abs(i - 2);
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.9 + frame * 6, r * 1.25 + i * 10, Math.PI * 1.15 + offset / 900, Math.PI * 1.85 - offset / 900);
    ctx.stroke();
  }
  ctx.restore();
}

// data: {
//   phase: 'choose' | 'chosen' | 'flip' | 'result',
//   choice: 'head' | 'tail' | null, result: 'head' | 'tail' | null, frame: 0..2 (feldobásnál),
//   stake, balance, potential (nyereség, ha bejön), payout (eredménynél), payoutFailed, name,
// }
async function renderCoinflipCard(data) {
  ensureDisplayFont();
  const { phase } = data;
  const won = phase === 'result' && data.result === data.choice;
  const accent = phase === 'result' ? (won ? WIN : LOSE) : (phase === 'flip' ? GOLD : BLUE);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(WIDTH / 2, 290, 20, WIDTH / 2, 290, 440);
  glow.addColorStop(0, rgba(accent, phase === 'result' ? 0.34 : 0.2));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Fejléc.
  drawCoin(ctx, 56, 52, 24, 'head');
  drawDisplayText(ctx, 'FEJ VAGY ÍRÁS', 92, 52, { size: 34, color: '#ffffff', spacing: 4, maxWidth: 320 });
  if (data.name) {
    drawPlainText(ctx, data.name, WIDTH - 36, 52, { size: 30, weight: 800, color: '#ffffff', align: 'right', maxWidth: 300 });
  }
  let title = 'VÁLASSZ OLDALT';
  let titleColor = '#ffffff';
  if (phase === 'chosen') title = `A TIPPED: ${LABELS[data.choice]}`;
  if (phase === 'flip') title = 'FELDOBÁS…';
  if (phase === 'result') {
    title = won ? 'NYERTÉL!' : 'VESZTETTÉL';
    titleColor = won ? '#d9ffe6' : '#ffd6da';
  }
  drawDisplayText(ctx, title, WIDTH / 2, 132, {
    size: 76, minSize: 40, maxWidth: 820, color: titleColor, align: 'center', spacing: 6,
    glow: { color: rgba(accent, 0.75), blur: 30 },
  });

  // Az érmék.
  const stageY = 318;
  if (phase === 'choose' || phase === 'chosen') {
    for (const [face, x] of [['head', WIDTH / 2 - 190], ['tail', WIDTH / 2 + 190]]) {
      const selected = data.choice === face;
      const dim = phase === 'chosen' && !selected;
      drawCoin(ctx, x, stageY, selected ? 118 : 104, face, { dim, glow: selected ? rgba(GOLD, 0.85) : null });
      drawDisplayText(ctx, LABELS[face], x, stageY + 150, {
        size: 40, color: dim ? 'rgba(255, 255, 255, 0.45)' : (selected ? GOLD : '#ffffff'), align: 'center', spacing: 6,
      });
    }
    drawDisplayText(ctx, 'VAGY', WIDTH / 2, stageY, { size: 34, color: 'rgba(255, 255, 255, 0.72)', align: 'center', spacing: 4 });
  } else if (phase === 'flip') {
    const frame = Math.max(0, Math.min(2, data.frame ?? 0));
    const squash = [0.18, 0.62, 0.3][frame];
    const lift = [0, -24, 8][frame];
    drawMotion(ctx, WIDTH / 2, stageY + lift, 120, frame);
    drawCoin(ctx, WIDTH / 2, stageY + lift, 120, frame === 1 ? 'tail' : 'head', { squash, glow: rgba(GOLD, 0.6) });
    drawPlainText(ctx, `A tipped: ${LABELS[data.choice] ?? '?'}`, WIDTH / 2, stageY + 150, {
      size: 30, weight: 800, color: GOLD, align: 'center', maxWidth: 600,
    });
  } else {
    drawCoin(ctx, WIDTH / 2, stageY + 4, 122, data.result, { glow: rgba(won ? GOLD : '#ff9aa4', won ? 0.9 : 0.4) });
    drawPlainText(ctx, `Eredmény: ${LABELS[data.result]} · a tipped: ${LABELS[data.choice]}`, WIDTH / 2, stageY + 150, {
      size: 30, weight: 800, color: won ? WIN : LOSE, align: 'center', maxWidth: 800,
    });
    if (won) {
      [[300, 230, 16], [800, 220, 18], [340, 380, 10], [770, 390, 12], [250, 310, 9], [860, 320, 9]]
        .forEach(([x, y, s], index) => drawSparkle(ctx, x, y, s, index % 2 ? '#ffffff' : GOLD));
    }
  }

  // Alul: tét, nyeremény, egyenleg.
  const tilesTop = 500;
  const tileGap = 18;
  const tileW = (WIDTH - 72 - tileGap * 2) / 3;
  const tileH = HEIGHT - tilesTop - 26;
  let prizeTile;
  if (phase === 'result') {
    if (data.payoutFailed) prizeTile = { label: 'KIFIZETÉS', value: 'HIBA', color: LOSE };
    else prizeTile = { label: 'KIFIZETÉS', value: data.payout > 0 ? `+${formatNumber(data.payout)}` : '0', color: data.payout > 0 ? GOLD : 'rgba(214, 224, 242, 0.7)' };
  } else {
    prizeTile = { label: 'HA BEJÖN', value: `+${formatNumber(data.potential)}`, color: GOLD };
  }
  const tiles = [
    { label: 'TÉT', value: formatNumber(data.stake) },
    prizeTile,
    { label: phase === 'result' ? 'ÚJ EGYENLEG' : 'EGYENLEG', value: data.balance == null ? '–' : formatNumber(data.balance) },
  ];
  tiles.forEach((tile, index) => {
    const x = 36 + index * (tileW + tileGap);
    drawPanel(ctx, x, tilesTop, tileW, tileH);
    drawDisplayText(ctx, tile.label, x + 22, tilesTop + 30, { size: 25, color: 'rgba(255, 255, 255, 0.86)', spacing: 3, maxWidth: tileW - 44 });
    drawDisplayText(ctx, tile.value, x + 22, tilesTop + 80, { size: 58, minSize: 28, maxWidth: tileW - 44, color: tile.color ?? '#ffffff' });
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderCoinflipCard,
};
