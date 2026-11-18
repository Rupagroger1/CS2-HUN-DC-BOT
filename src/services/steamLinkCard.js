// A /párosítás kártyája: balra a Discord-fiók, jobbra a Steam-fiók, középen az állapot (PÁROSÍTÁS, MEGERŐSÍTÉS,
// ÖSSZEKÖTVE, LEJÁRT, TÖRÖLVE, SIKERTELEN) és a kettő közti kapocs (?, pipa vagy ×); alul a magyarázó sor és három tény.
// Ugyanazon a képi családon, mint a többi kártya; a szövegek a Discord kicsinyítése miatt legalább 22 px-esek
// (lásd scripts/card-test).
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  drawAmbientBackground,
  drawAvatar,
  drawCirclePath,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText } = require('./blackjackCard');

const WIDTH = 1100;
const HEIGHT = 450;
const OUTER_RADIUS = 26;
const AVATAR = 132;
const SIDE_X = { discord: 190, steam: WIDTH - 190 };
const AVATAR_Y = 146;
const DISCORD_BLURPLE = '#7b8cff';
const STEAM_BLUE = '#66c0f4';

const PHASES = {
  pending: { title: 'PÁROSÍTÁS', accent: STEAM_BLUE, mark: '?' },
  legacy: { title: 'MEGERŐSÍTÉS', accent: '#ffd166', mark: '?' },
  linked: { title: 'ÖSSZEKÖTVE', accent: '#3ddc84', mark: 'check' },
  expired: { title: 'LEJÁRT', accent: '#8ea3c8', mark: 'x' },
  removed: { title: 'TÖRÖLVE', accent: '#ff8a95', mark: 'x' },
  failed: { title: 'SIKERTELEN', accent: '#ff5a67', mark: 'x' },
};
const COLORS = {
  text: '#eef4ff',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.86)',
  gold: '#ffd166',
};

function subtitle(view) {
  switch (view.phase) {
    case 'pending': return 'Kattints lent a „Bejelentkezés Steammel” gombra, és lépj be.';
    case 'legacy': return 'Ezt a Steam-fiókot régen kézzel írtad be. Erősítsd meg Steam-belépéssel!';
    case 'linked': return view.verified === false
      ? 'Összekötve, de még nincs Steam-belépéssel igazolva.'
      : 'Igazolva Steam-belépéssel: a bot mindenhol ezt a fiókot használja.';
    case 'expired': return 'A link lejárt. Írd be újra: /párosítás';
    case 'removed': return 'Az összekötés törölve. Bármikor újra összekötheted: /párosítás';
    default: return view.message || 'A párosítás most nem sikerült. Próbáld újra: /párosítás';
  }
}

function facts(view) {
  switch (view.phase) {
    case 'pending': return [
      ['BELÉPÉS', 'a Steam oldalán'],
      ['JELSZAVAD', 'nem látjuk'],
      ['ÉRVÉNYES', Number.isFinite(view.minutesLeft) ? `még ${Math.max(1, view.minutesLeft)} percig` : '10 percig'],
    ];
    case 'legacy': return [
      ['ÁLLAPOT', 'nem igazolt'],
      ['STEAMID', view.steamId ?? '–'],
      ['TEENDŐ', 'Steam-belépés'],
    ];
    case 'linked': return [
      [view.verified === false ? 'ÁLLAPOT' : 'IGAZOLVA', view.verified === false ? 'nem igazolt' : (view.verifiedText ?? 'Steam-belépéssel')],
      ['STEAMID', view.steamId ?? '–'],
      ['MEGOSZTÁS', view.shared ? 'mások is látják' : 'csak te'],
    ];
    default: return [
      ['PARANCS', '/párosítás'],
      ['BELÉPÉS', 'Steammel'],
      ['IDŐ', 'kb. 1 perc'],
    ];
  }
}

// A Steam-fiók helye, amíg nem tudjuk, melyik: szaggatott kör, benne kérdőjel.
function drawSteamPlaceholder(ctx, cx, cy, radius, accent) {
  ctx.save();
  const fill = ctx.createRadialGradient(cx, cy - radius * 0.3, radius * 0.1, cx, cy, radius);
  fill.addColorStop(0, '#2a475e');
  fill.addColorStop(1, '#141d2b');
  ctx.fillStyle = fill;
  drawCirclePath(ctx, cx, cy, radius);
  ctx.fill();
  ctx.restore();
  drawDisplayText(ctx, '?', cx, cy + 4, { size: 84, color: rgba(accent, 0.95), align: 'center' });
}

function drawSide(ctx, side, person, { accent, dim, placeholder }) {
  const cx = SIDE_X[side];
  const radius = AVATAR / 2;
  const ring = side === 'discord' ? DISCORD_BLURPLE : STEAM_BLUE;
  ctx.save();
  if (dim) ctx.globalAlpha = 0.55;
  const glow = ctx.createRadialGradient(cx, AVATAR_Y, radius * 0.6, cx, AVATAR_Y, radius * 1.9);
  glow.addColorStop(0, rgba(ring, 0.2));
  glow.addColorStop(1, rgba(ring, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(cx - radius * 2, AVATAR_Y - radius * 2, radius * 4, radius * 4);
  if (placeholder) {
    drawSteamPlaceholder(ctx, cx, AVATAR_Y, radius, accent);
  } else {
    drawAvatar(ctx, cx - radius, AVATAR_Y - radius, AVATAR, person?.image ?? null, person?.name ?? '?', person?.id ?? person?.name ?? '?');
  }
  ctx.lineWidth = 5;
  ctx.strokeStyle = rgba(ring, 0.9);
  ctx.shadowColor = rgba(ring, 0.55);
  ctx.shadowBlur = 16;
  if (placeholder) ctx.setLineDash([12, 9]);
  drawCirclePath(ctx, cx, AVATAR_Y, radius + 6);
  ctx.stroke();
  ctx.restore();
  drawDisplayText(ctx, side === 'discord' ? 'DISCORD' : 'STEAM', cx, AVATAR_Y + radius + 32, {
    size: 22, color: ring, align: 'center', spacing: 3,
  });
  drawPlainText(ctx, person?.name ?? '–', cx, AVATAR_Y + radius + 64, {
    size: 26, weight: 800, color: dim ? 'rgba(238, 244, 255, 0.72)' : COLORS.text, align: 'center', maxWidth: 320,
  });
}

// A két fiók közti kapocs: szaggatott vonal (még nincs összekötve) vagy teli (összekötve), középen a jel.
function drawBridge(ctx, phase) {
  const left = SIDE_X.discord + AVATAR / 2 + 24;
  const right = SIDE_X.steam - AVATAR / 2 - 24;
  const cx = WIDTH / 2;
  const cy = AVATAR_Y;
  const linked = phase.mark === 'check';
  ctx.save();
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.strokeStyle = linked ? rgba(phase.accent, 0.9) : 'rgba(255, 255, 255, 0.4)';
  if (!linked) ctx.setLineDash([14, 12]);
  for (const [from, to] of [[left, cx - 46], [cx + 46, right]]) {
    ctx.beginPath();
    ctx.moveTo(from, cy);
    ctx.lineTo(to, cy);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // A jel köre.
  ctx.fillStyle = 'rgba(10, 16, 32, 0.92)';
  drawCirclePath(ctx, cx, cy, 38);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = phase.accent;
  ctx.shadowColor = rgba(phase.accent, 0.6);
  ctx.shadowBlur = 18;
  drawCirclePath(ctx, cx, cy, 38);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = phase.accent;
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  if (phase.mark === 'check') {
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy + 1);
    ctx.lineTo(cx - 4, cy + 13);
    ctx.lineTo(cx + 18, cy - 12);
    ctx.stroke();
  } else if (phase.mark === 'x') {
    ctx.beginPath();
    ctx.moveTo(cx - 13, cy - 13);
    ctx.lineTo(cx + 13, cy + 13);
    ctx.moveTo(cx + 13, cy - 13);
    ctx.lineTo(cx - 13, cy + 13);
    ctx.stroke();
  }
  ctx.restore();
  if (phase.mark === '?') drawDisplayText(ctx, '?', cx, cy + 3, { size: 52, color: phase.accent, align: 'center' });
}

// view: { phase, discord: {id, name, image}, steam: {name, image} | null, steamId, verified, verifiedText, shared,
//         minutesLeft, message }
async function renderSteamLinkCard(view) {
  ensureDisplayFont();
  const phase = PHASES[view.phase] ?? PHASES.failed;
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
  const glow = ctx.createRadialGradient(WIDTH / 2, 150, 10, WIDTH / 2, 150, 420);
  glow.addColorStop(0, rgba(accent, 0.22));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const dim = ['expired', 'removed', 'failed'].includes(view.phase);
  const steamKnown = Boolean(view.steam) && view.phase !== 'pending';
  drawSide(ctx, 'discord', view.discord, { accent, dim });
  drawSide(ctx, 'steam', steamKnown ? view.steam : { name: view.phase === 'pending' ? 'a te fiókod' : '–' }, {
    accent, dim, placeholder: !steamKnown,
  });
  drawBridge(ctx, phase);
  drawDisplayText(ctx, phase.title, WIDTH / 2, 58, {
    size: 54, minSize: 36, maxWidth: 440, color: '#ffffff', align: 'center', spacing: 5,
    glow: { color: rgba(accent, 0.7), blur: 26 },
  });

  drawPanel(ctx, 36, 300, WIDTH - 72, 124);
  drawPlainText(ctx, subtitle(view), WIDTH / 2, 330, {
    size: 24, weight: 700, color: dim ? COLORS.muted : COLORS.text, align: 'center', maxWidth: WIDTH - 100,
  });
  const columnWidth = (WIDTH - 72) / 3;
  facts(view).forEach(([label, value], index) => {
    const cx = 36 + columnWidth * index + columnWidth / 2;
    drawDisplayText(ctx, label, cx, 370, { size: 22, color: COLORS.label, align: 'center', spacing: 2, maxWidth: columnWidth - 40 });
    drawPlainText(ctx, value, cx, 400, {
      size: 26, weight: 800, color: index === 0 ? rgba(accent, 1) : '#ffffff', align: 'center', maxWidth: columnWidth - 30,
    });
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderSteamLinkCard,
};
