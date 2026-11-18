// A /kihívás kártyája: a két játékos egymással szemben, középen a sorozat állása (pl. 1 : 0) és az állapot (KIHÍVÁS,
// GYÜLEKEZŐ, ÉLŐ, GYŐZELEM, LEZÁRVA), alul a magyarázó sor és a tét, a kassza, a formátum. Ugyanazon a képi családon, mint
// a többi kártya; a szövegek a Discord kicsinyítése miatt legalább 22 px-esek (lásd scripts/card-test).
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
const HEIGHT = 450;
const OUTER_RADIUS = 26;
const AVATAR = 150;
const SIDE_X = { a: 180, b: WIDTH - 180 };
const AVATAR_Y = 150;

const PHASES = {
  pending: { title: 'KIHÍVÁS', accent: '#7fb4ff' },
  gathering: { title: 'GYÜLEKEZŐ', accent: '#ffd166' },
  live: { title: 'ÉLŐ', accent: '#ff5a67' },
  won: { title: 'GYŐZELEM', accent: '#3ddc84' },
  closed: { title: 'LEZÁRVA', accent: '#7f95bd' },
};
const COLORS = {
  gold: '#ffd166',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.86)',
};

const REFUND_TEXT = {
  declined: (v) => `${v.b.name} elutasította a kihívást. A tét visszajárt.`,
  cancelled: () => 'A kihívást lemondták. A tétek visszajártak.',
  expired: () => 'Lejárt az idő, a sorozat nem indult el. A tétek visszajártak.',
  pending_expired: () => 'Senki nem fogadta el időben. A tét visszajárt.',
  both_absent: () => 'Egyikőtök sem volt a szerveren. A tétek visszajártak.',
  server_down: () => 'A szerver nem volt elérhető. A tétek visszajártak.',
  timeout: () => 'Letelt a sorozat ideje. A tétek visszajártak.',
  failed: () => 'Az ellenfél tétjét nem sikerült levonni. A tét visszajárt.',
};

function subtitle(view) {
  const a = view.a?.name ?? 'Kihívó';
  const b = view.b?.name ?? 'Ellenfél';
  switch (view.phase) {
    case 'pending': return `${a} kihívta ${b} játékost egy 1v1 sorozatra a szerveren.`;
    case 'gathering': return 'Lépjetek fel a szerverre! Aki nem jön fel időben, elveszíti a tétjét.';
    case 'live': return `Folyik a sorozat: aki előbb ér el ${view.firstTo} győzelmet, viszi a kasszát.`;
    case 'won': {
      const winner = view.winnerSide === 'a' ? a : b;
      if (view.reason === 'absent') return `${winner} nyert: az ellenfele elhagyta a szervert.`;
      if (view.reason === 'no_show') return `${winner} nyert: az ellenfele nem jött fel a szerverre.`;
      return `${winner} megnyerte a sorozatot, és viszi a kasszát.`;
    }
    default: return (REFUND_TEXT[view.reason] ?? (() => 'A kihívás lezárult.'))(view);
  }
}

function drawPlayer(ctx, side, player, { accent, state }) {
  const cx = SIDE_X[side];
  const radius = AVATAR / 2;
  ctx.save();
  if (state === 'loser') ctx.globalAlpha = 0.5;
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

// view: { phase: 'pending'|'gathering'|'live'|'won'|'closed', a: {id, name, image}, b: {...}, stake, firstTo,
//         score: {a, b}, winnerSide, reason, minutesLeft }
async function renderChallengeCard(view) {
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
  const glow = ctx.createRadialGradient(WIDTH / 2, 140, 10, WIDTH / 2, 140, 420);
  glow.addColorStop(0, rgba(accent, 0.24));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const states = { a: 'neutral', b: 'neutral' };
  if (view.phase === 'won' && view.winnerSide) {
    states[view.winnerSide] = 'winner';
    states[view.winnerSide === 'a' ? 'b' : 'a'] = 'loser';
  }
  drawPlayer(ctx, 'a', view.a, { accent, state: states.a });
  drawPlayer(ctx, 'b', view.b, { accent, state: states.b });

  // Középen: a cím, alatta az állás (a sorozat alatt és a végén) vagy „VS”.
  drawDisplayText(ctx, phase.title, WIDTH / 2, 74, {
    size: 54, minSize: 36, maxWidth: 460, color: '#ffffff', align: 'center', spacing: 5,
    glow: { color: rgba(accent, 0.7), blur: 26 },
  });
  const showScore = ['live', 'won'].includes(view.phase) || (view.phase === 'closed' && (view.score?.a || view.score?.b));
  if (showScore) {
    drawDisplayText(ctx, `${view.score?.a ?? 0} : ${view.score?.b ?? 0}`, WIDTH / 2, 170, {
      size: 110, color: '#ffffff', align: 'center', spacing: 4, glow: { color: rgba(accent, 0.5), blur: 24 },
    });
  } else {
    drawDisplayText(ctx, 'VS', WIDTH / 2, 170, { size: 64, color: 'rgba(255, 255, 255, 0.72)', align: 'center', spacing: 6 });
  }
  if (view.phase === 'gathering' && Number.isFinite(view.minutesLeft)) {
    drawPlainText(ctx, `még ${Math.max(0, view.minutesLeft)} perc a kezdésig`, WIDTH / 2, 244, { size: 22, weight: 800, color: COLORS.gold, align: 'center', maxWidth: 420 });
  } else if (['live', 'won'].includes(view.phase)) {
    drawPlainText(ctx, `első ${view.firstTo} győzelemig`, WIDTH / 2, 244, { size: 22, weight: 800, color: COLORS.muted, align: 'center', maxWidth: 420 });
  }

  // Alul: magyarázó sor, alatta három oszlopban a tét, a kassza, a formátum.
  drawPanel(ctx, 36, 300, WIDTH - 72, 124);
  drawPlainText(ctx, subtitle(view), WIDTH / 2, 330, {
    size: 24, weight: 700, color: view.phase === 'closed' ? COLORS.muted : '#eef4ff', align: 'center', maxWidth: WIDTH - 100,
  });
  const facts = [
    ['TÉT FEJENKÉNT', `${formatNumber(view.stake)} kredit`],
    ['KASSZA', `${formatNumber(view.stake * 2)} kredit`],
    ['FORMÁTUM', view.firstTo > 1 ? `első ${view.firstTo} győzelemig` : 'egy párbaj'],
  ];
  const columnWidth = (WIDTH - 72) / 3;
  facts.forEach(([label, value], index) => {
    const cx = 36 + columnWidth * index + columnWidth / 2;
    drawDisplayText(ctx, label, cx, 370, { size: 22, color: COLORS.label, align: 'center', spacing: 2, maxWidth: columnWidth - 40 });
    drawPlainText(ctx, value, cx, 400, { size: 26, weight: 800, color: index === 1 ? COLORS.gold : '#ffffff', align: 'center', maxWidth: columnWidth - 30 });
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderChallengeCard,
};
