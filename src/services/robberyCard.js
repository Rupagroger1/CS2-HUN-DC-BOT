// A /rablás kártyája (2026-11-17, a tulajdonos kérése: a régi, szöveges parancsok felújítása, „nagyon profin”, a Discord
// fél méretű nézetében is élesen). Egy széf billentyűzete: a kód nagy színes billentyűkkel (a szín neve is rajta, hogy
// színtévesztők is lássák).
//   * 'preview': a kód látszik – „JEGYEZD MEG A KÓDOT!”;
//   * 'input': a billentyűk lezárva („?”) – „ÍRD BE A KÓDOT!” (a haladás a szöveges sorban frissül, a kép nem: így a
//     gyors gombnyomások nem várnak képrajzolásra);
//   * 'success': „FELTÖRVE!” – a kód pipákkal, arany fény;
//   * 'fail': „LEBUKTÁL!” – a rontott lépés piros X-szel, rendőrlámpa-fény (piros-kék).
// Alul: zsákmány, büntetés, és lépések / új egyenleg. Ugyanazon a képi családon van, mint a többi kártya.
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

const WIDTH = 1100;
const HEIGHT = 640;
const RADIUS = 26;
const GOLD = '#ffd166';
const WIN = '#4ade80';
const LOSE = '#ff7b86';

const KEYS = {
  blue: { color: '#3b82f6', label: 'KÉK' },
  green: { color: '#22c55e', label: 'ZÖLD' },
  red: { color: '#ef4444', label: 'PIROS' },
  yellow: { color: '#facc15', label: 'SÁRGA' },
};

function drawSafeIcon(ctx, cx, cy, size) {
  fillRoundedRect(ctx, cx - size / 2, cy - size / 2, size, size, size * 0.16, '#9aa8c2');
  fillRoundedRect(ctx, cx - size * 0.4, cy - size * 0.4, size * 0.8, size * 0.8, size * 0.1, '#3a4660');
  ctx.save();
  ctx.strokeStyle = '#d6deeb';
  ctx.lineWidth = size * 0.08;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + size * 0.16, cy - size * 0.1);
  ctx.stroke();
  ctx.restore();
}

function drawMark(ctx, cx, cy, size, kind) {
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = size * 0.16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'check') {
    ctx.moveTo(cx - size * 0.36, cy + size * 0.02);
    ctx.lineTo(cx - size * 0.1, cy + size * 0.28);
    ctx.lineTo(cx + size * 0.4, cy - size * 0.28);
  } else {
    ctx.moveTo(cx - size * 0.3, cy - size * 0.3);
    ctx.lineTo(cx + size * 0.3, cy + size * 0.3);
    ctx.moveTo(cx + size * 0.3, cy - size * 0.3);
    ctx.lineTo(cx - size * 0.3, cy + size * 0.3);
  }
  ctx.stroke();
  ctx.restore();
}

// Egy billentyű: state 'show' (színes, sorszámmal), 'hidden' (sötét, „?”), 'done' (színes, pipával),
// 'failed' (piros keret, X), 'dim' (halvány, a lebukás utáni lépések).
function drawKey(ctx, x, y, w, h, key, index, state) {
  const meta = KEYS[key] ?? { color: '#64748b', label: '?' };
  const hidden = state === 'hidden';
  const dim = state === 'dim';
  ctx.save();
  ctx.shadowColor = hidden ? 'rgba(0, 0, 0, 0.5)' : rgba(meta.color, dim ? 0.15 : 0.6);
  ctx.shadowBlur = hidden ? 16 : 26;
  ctx.shadowOffsetY = 6;
  const fill = ctx.createLinearGradient(x, y, x, y + h);
  if (hidden) {
    fill.addColorStop(0, '#2a3550');
    fill.addColorStop(1, '#151d31');
  } else {
    fill.addColorStop(0, meta.color);
    fill.addColorStop(1, rgba(meta.color, 0.72));
  }
  fillRoundedRect(ctx, x, y, w, h, 22, fill);
  ctx.restore();
  // Felső csillanás és keret, mint egy fizikai gombon.
  fillRoundedRect(ctx, x + 6, y + 6, w - 12, h * 0.38, 16, 'rgba(255, 255, 255, 0.12)');
  ctx.save();
  drawRoundedRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 21);
  ctx.lineWidth = state === 'failed' ? 6 : 3;
  ctx.strokeStyle = state === 'failed' ? '#ffffff' : 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();
  ctx.restore();

  const cx = x + w / 2;
  drawDisplayText(ctx, String(index + 1), x + 22, y + 26, { size: 26, color: hidden ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.9)' });
  if (hidden) {
    drawDisplayText(ctx, '?', cx, y + h / 2 - 4, { size: 80, color: 'rgba(214, 224, 242, 0.75)', align: 'center' });
  } else if (state === 'done') {
    drawMark(ctx, cx, y + h / 2 - 12, 64, 'check');
  } else if (state === 'failed') {
    drawMark(ctx, cx, y + h / 2 - 12, 64, 'x');
  }
  if (!hidden) {
    drawDisplayText(ctx, meta.label, cx, y + h - 28, { size: 30, minSize: 18, maxWidth: w - 20, color: '#ffffff', align: 'center', spacing: 2 });
  }
  if (dim) {
    fillRoundedRect(ctx, x, y, w, h, 22, 'rgba(8, 12, 24, 0.62)');
  }
}

// data: {
//   phase: 'preview' | 'input' | 'success' | 'fail',
//   sequence: ['blue', 'green', …], failedStep (0-tól, lebukásnál; null ha lejárt az idő), progress,
//   robber, target (nevek), amount, penalty, balanceAfter (eredménynél), seconds (a memorizálásra / bevitelre),
// }
async function renderRobberyCard(data) {
  ensureDisplayFont();
  const { phase } = data;
  const sequence = data.sequence ?? [];
  const accent = phase === 'success' ? GOLD : (phase === 'fail' ? LOSE : (phase === 'preview' ? '#7fb4ff' : '#f59e0b'));

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  if (phase === 'fail') {
    // Rendőrlámpa: balra piros, jobbra kék fény.
    for (const [x, color] of [[0, '#ff3344'], [WIDTH, '#3b82f6']]) {
      const light = ctx.createRadialGradient(x, 0, 10, x, 0, 520);
      light.addColorStop(0, rgba(color, 0.45));
      light.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  } else {
    const glow = ctx.createRadialGradient(WIDTH / 2, 300, 20, WIDTH / 2, 300, 460);
    glow.addColorStop(0, rgba(accent, phase === 'success' ? 0.34 : 0.2));
    glow.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  // Fejléc: a parancs, és ki kit rabol.
  drawSafeIcon(ctx, 56, 52, 40);
  drawDisplayText(ctx, 'RABLÁS', 92, 52, { size: 34, color: '#ffffff', spacing: 5 });
  const who = [data.robber, data.target].filter(Boolean).join(' → ');
  if (who) {
    drawPlainText(ctx, who, WIDTH - 36, 52, { size: 28, weight: 800, color: '#ffffff', align: 'right', maxWidth: 640 });
  }
  const titles = {
    preview: 'JEGYEZD MEG A KÓDOT!',
    input: 'ÍRD BE A KÓDOT!',
    success: 'FELTÖRVE!',
    fail: 'LEBUKTÁL!',
  };
  drawDisplayText(ctx, titles[phase] ?? 'RABLÁS', WIDTH / 2, 134, {
    size: 78, minSize: 42, maxWidth: 940, color: phase === 'fail' ? '#ffd6da' : (phase === 'success' ? '#fff3c4' : '#ffffff'),
    align: 'center', spacing: 5, glow: { color: rgba(accent, 0.8), blur: 30 },
  });

  // A billentyűk.
  const count = Math.max(1, sequence.length);
  const gap = 20;
  const keyW = Math.min(170, (WIDTH - 120 - gap * (count - 1)) / count);
  const keyH = 200;
  const rowW = keyW * count + gap * (count - 1);
  const rowX = (WIDTH - rowW) / 2;
  const rowY = 206;
  sequence.forEach((key, index) => {
    let state = 'show';
    if (phase === 'input') state = 'hidden';
    if (phase === 'success') state = 'done';
    if (phase === 'fail') {
      const failed = Number.isInteger(data.failedStep) ? data.failedStep : null;
      if (failed === null) state = index < (data.progress ?? 0) ? 'done' : 'dim';
      else state = index < failed ? 'done' : (index === failed ? 'failed' : 'dim');
    }
    drawKey(ctx, rowX + index * (keyW + gap), rowY, keyW, keyH, key, index, state);
  });
  if (phase === 'success') {
    [[rowX - 30, rowY + 20, 16], [rowX + rowW + 30, rowY + 40, 18], [rowX - 20, rowY + keyH - 20, 10], [rowX + rowW + 20, rowY + keyH - 10, 12]]
      .forEach(([x, y, s], index) => drawSparkle(ctx, x, y, s, index % 2 ? '#ffffff' : GOLD));
  }
  let hint = null;
  if (phase === 'preview') hint = data.seconds ? `${data.seconds} mp múlva eltűnik – utána nyomd vissza sorrendben!` : 'A kód hamarosan eltűnik!';
  if (phase === 'input') hint = data.seconds ? `${data.seconds} másodperced van · az első rossz gomb lebukás` : 'Az első rossz gomb lebukás';
  if (phase === 'fail') hint = data.reason ?? null;
  if (hint) {
    drawPlainText(ctx, hint, WIDTH / 2, rowY + keyH + 36, {
      size: 26, weight: 800, color: phase === 'fail' ? LOSE : '#c3d1ec', align: 'center', maxWidth: WIDTH - 100,
    });
  }

  // Alul: zsákmány, büntetés, lépések / új egyenleg.
  const tilesTop = 500;
  const tileGap = 18;
  const tileW = (WIDTH - 72 - tileGap * 2) / 3;
  const tileH = HEIGHT - tilesTop - 26;
  const done = phase === 'success' || phase === 'fail';
  const tiles = [
    {
      label: 'ZSÁKMÁNY',
      value: phase === 'success' ? `+${formatNumber(data.amount)}` : formatNumber(data.amount),
      color: phase === 'fail' ? 'rgba(214, 224, 242, 0.55)' : GOLD,
    },
    {
      label: phase === 'fail' ? 'ELVESZTETTED' : 'BÜNTETÉS',
      value: phase === 'fail' ? `−${formatNumber(data.penalty)}` : formatNumber(data.penalty),
      color: phase === 'fail' ? LOSE : (phase === 'success' ? 'rgba(214, 224, 242, 0.55)' : '#ffb3b8'),
    },
    done
      ? { label: 'ÚJ EGYENLEGED', value: data.balanceAfter == null ? '–' : formatNumber(data.balanceAfter), color: phase === 'success' ? WIN : '#ffffff' }
      : { label: 'LÉPÉSEK', value: `${sequence.length}`, color: '#ffffff' },
  ];
  tiles.forEach((tile, index) => {
    const x = 36 + index * (tileW + tileGap);
    drawPanel(ctx, x, tilesTop, tileW, tileH);
    drawDisplayText(ctx, tile.label, x + 22, tilesTop + 30, { size: 25, color: 'rgba(255, 255, 255, 0.72)', spacing: 3, maxWidth: tileW - 44 });
    drawDisplayText(ctx, tile.value, x + 22, tilesTop + 80, { size: 58, minSize: 28, maxWidth: tileW - 44, color: tile.color });
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  KEYS,
  renderRobberyCard,
};
