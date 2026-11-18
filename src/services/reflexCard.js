// A /reflex kártyája: két játékos egymással szemben, középen a párbaj állapota (KIHÍVÁS → KÉSZÜLJ… → LŐJ! → eredmény),
// alul a tét, a kassza és a reakcióidő. Ugyanazon a képi családon, mint a többi játék: közös háttér, üvegpanelek, Saira
// betűk; télen a téli dísz is. 1100 px széles, hogy a Discord pontosan a felére kicsinyítse.
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  drawAmbientBackground,
  drawAvatar,
  drawCirclePath,
  formatNumber,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');

const WIDTH = 1100;
const HEIGHT = 424;
const OUTER_RADIUS = 26;
const AVATAR = 150;
const SIDE_X = { left: 180, right: WIDTH - 180 };
const AVATAR_Y = 150;

const PHASES = {
  challenge: { title: 'KIHÍVÁS', accent: '#7fb4ff' },
  ready: { title: 'KÉSZÜLJ…', accent: '#ff5a67' },
  go: { title: 'LŐJ!', accent: '#3ddc84' },
  result: { title: 'GYŐZELEM', accent: '#ffd166' },
  closed: { title: 'LEZÁRVA', accent: '#7f95bd' },
};
const COLORS = {
  gold: '#ffd166',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.86)',
  loss: '#ff8a95',
};

function formatMs(ms) {
  return `${formatNumber(Math.max(0, Math.round(ms)))} ms`;
}

function subtitle(view) {
  const left = view.challenger?.name ?? 'Kihívó';
  const right = view.opponent?.name ?? 'Ellenfél';
  const winner = view.winnerSide === 'left' ? left : right;
  const loser = view.winnerSide === 'left' ? right : left;
  switch (view.phase) {
    case 'challenge': return `${left} kihívta ${right} játékost. Az elfogadás után várd a LŐJ! jelet.`;
    case 'ready': return 'Ne lőj még! Aki a jel előtt lő, veszít.';
    case 'go': return 'Most! Nyomd meg a gombot, aki előbb lő, viszi a kasszát.';
    case 'result':
      return view.reason === 'early'
        ? `${loser} túl korán lőtt, ${winner} viszi a kasszát.`
        : `${winner} lőtt előbb, és viszi a kasszát.`;
    default:
      return {
        declined: `${right} elutasította a kihívást. A tét visszajárt.`,
        expired: 'Lejárt az idő, a kihívást senki nem fogadta el. A tét visszajárt.',
        cancelled: `${left} visszavonta a kihívást. A tét visszajárt.`,
        timeout: 'A jel után senki nem lőtt: döntetlen, mindkét tét visszajárt.',
        failed: 'Az ellenfél tétjét nem sikerült levonni, a párbaj nem indult el. A tét visszajárt.',
      }[view.reason] ?? 'A párbaj lezárult.';
  }
}

function drawPlayer(ctx, side, player, { accent, state }) {
  const cx = SIDE_X[side];
  const radius = AVATAR / 2;
  ctx.save();
  if (state === 'loser') ctx.globalAlpha = 0.45;
  const glow = ctx.createRadialGradient(cx, AVATAR_Y, radius * 0.6, cx, AVATAR_Y, radius * 1.9);
  glow.addColorStop(0, rgba(state === 'winner' ? COLORS.gold : accent, state === 'winner' ? 0.35 : 0.18));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(cx - radius * 2, AVATAR_Y - radius * 2, radius * 4, radius * 4);
  drawAvatar(ctx, cx - radius, AVATAR_Y - radius, AVATAR, player?.image ?? null, player?.name ?? '?', player?.id ?? player?.name ?? '?');
  ctx.lineWidth = 5;
  ctx.strokeStyle = state === 'winner' ? COLORS.gold : rgba(accent, 0.85);
  ctx.shadowColor = rgba(state === 'winner' ? COLORS.gold : accent, 0.6);
  ctx.shadowBlur = 16;
  drawCirclePath(ctx, cx, AVATAR_Y, radius + 6);
  ctx.stroke();
  ctx.restore();
  drawPlainText(ctx, player?.name ?? '?', cx, AVATAR_Y + radius + 34, {
    size: 26, weight: 800, color: state === 'loser' ? 'rgba(238, 244, 255, 0.72)' : '#eef4ff', align: 'center', maxWidth: 300,
  });
  if (state === 'winner') {
    drawSparkle(ctx, cx + radius + 4, AVATAR_Y - radius + 8, 12, COLORS.gold);
    drawSparkle(ctx, cx - radius - 10, AVATAR_Y + 20, 8, COLORS.gold);
  }
}

// view: { phase, challenger: {id, name, image}, opponent: {id, name, image}, stake, winnerSide, reason, reactionMs }
async function renderReflexCard(view) {
  ensureDisplayFont();
  const phase = PHASES[view.phase] ?? PHASES.closed;
  const accent = phase.accent;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(WIDTH / 2, 130, 10, WIDTH / 2, 130, view.phase === 'go' ? 460 : 340);
  glow.addColorStop(0, rgba(accent, view.phase === 'go' ? 0.38 : 0.2));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const states = { left: 'neutral', right: 'neutral' };
  if (view.phase === 'result' && view.winnerSide) {
    states[view.winnerSide] = 'winner';
    states[view.winnerSide === 'left' ? 'right' : 'left'] = 'loser';
  }
  drawPlayer(ctx, 'left', view.challenger, { accent, state: states.left });
  drawPlayer(ctx, 'right', view.opponent, { accent, state: states.right });

  const title = view.phase === 'result' && view.reason === 'early' ? 'KORAI LÖVÉS' : phase.title;
  drawDisplayText(ctx, title, WIDTH / 2, 132, {
    size: view.phase === 'go' ? 120 : 84, minSize: 44, maxWidth: 480, color: '#ffffff', align: 'center', spacing: 6,
    glow: { color: rgba(accent, 0.75), blur: 30 },
  });
  if (view.phase === 'challenge' || view.phase === 'ready') {
    drawDisplayText(ctx, 'VS', WIDTH / 2, 210, { size: 34, color: 'rgba(255, 255, 255, 0.55)', align: 'center', spacing: 6 });
  }
  if (view.phase === 'result' && view.reason !== 'early' && Number.isFinite(view.reactionMs)) {
    drawDisplayText(ctx, formatMs(view.reactionMs), WIDTH / 2, 212, { size: 44, color: COLORS.gold, align: 'center' });
  }

  // Alul: magyarázó sor, alatta három oszlopban a tét, a kassza és a harmadik adat (címke fölötte, érték alatta).
  drawPanel(ctx, 36, 284, WIDTH - 72, 120);
  drawPlainText(ctx, subtitle(view), WIDTH / 2, 314, {
    size: 24, weight: 700, color: view.phase === 'closed' ? COLORS.muted : '#eef4ff', align: 'center', maxWidth: WIDTH - 100,
  });
  const facts = [
    ['TÉT FEJENKÉNT', `${formatNumber(view.stake)} kredit`],
    ['KASSZA', `${formatNumber(view.stake * 2)} kredit`],
    view.phase === 'result' && view.reason !== 'early' && Number.isFinite(view.reactionMs)
      ? ['REAKCIÓIDŐ', formatMs(view.reactionMs)]
      : ['NYEREMÉNY', view.phase === 'closed' ? '–' : `${formatNumber(view.stake * 2)} kredit`],
  ];
  const columnWidth = (WIDTH - 72) / 3;
  facts.forEach(([label, value], index) => {
    const cx = 36 + columnWidth * index + columnWidth / 2;
    drawDisplayText(ctx, label, cx, 350, { size: 22, color: COLORS.label, align: 'center', spacing: 2, maxWidth: columnWidth - 40 });
    drawPlainText(ctx, value, cx, 380, { size: 26, weight: 800, color: index === 2 ? COLORS.gold : '#ffffff', align: 'center', maxWidth: columnWidth - 30 });
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderReflexCard,
  formatMs,
};
