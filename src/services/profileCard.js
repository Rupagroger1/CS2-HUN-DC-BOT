// A /profil kártyája (a tulajdonos kérése, 2026-11-18): egy tag mindene egy képen. Fent a profilkép, a név, a jelvények
// (VIP, helyezés a szerveren, mióta tag) és a szint; alatta hat csempe: kredit, 1v1 ELO (helyezés, rang), 1v1 mérleg,
// üzenetek, hangban töltött idő, skinkvíz-rekord. Ugyanazon a képi családon, mint a többi kártya; a szövegek a Discord
// kicsinyítése miatt legalább 22 px-esek (lásd scripts/card-test).
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  drawAvatar,
  drawCirclePath,
  formatNumber,
  fitTextToWidth,
  IMAGE_FONT,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba, DISPLAY_FONT } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');

const WIDTH = 1100;
const HEIGHT = 640;
const OUTER_RADIUS = 26;
const HEADER = { x: 36, y: 36, w: WIDTH - 72, h: 204 };
const GRID = { x: 36, y: 260, gap: 16, tileH: 154 };
const AVATAR = 156;

const COLORS = {
  gold: '#ffd166',
  accent: '#7fb4ff',
  muted: 'rgba(226, 233, 247, 0.9)',
  label: 'rgba(255, 255, 255, 0.86)',
  win: '#8af0c6',
};

function hexOrDefault(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? value : fallback;
}

function drawBadge(ctx, text, x, midY, { fill, stroke, color }) {
  ctx.save();
  ctx.font = `900 22px ${DISPLAY_FONT}`;
  const width = ctx.measureText(text).width + text.length * 2 + 36;
  ctx.restore();
  fillRoundedRect(ctx, x, midY - 20, width, 40, 20, fill, stroke);
  drawDisplayText(ctx, text, x + width / 2, midY, { size: 22, color, align: 'center', spacing: 2 });
  return width;
}

function drawTile(ctx, x, y, w, h, { label, value, sub, valueColor = '#ffffff', accent = null }) {
  drawPanel(ctx, x, y, w, h);
  if (accent) {
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 20);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 5, h);
    ctx.restore();
  }
  const innerX = x + 26;
  const innerW = w - 48;
  drawDisplayText(ctx, label, innerX, y + 36, { size: 24, minSize: 22, maxWidth: innerW, color: COLORS.label, spacing: 3 });
  drawDisplayText(ctx, value, innerX, y + 88, { size: 54, minSize: 30, maxWidth: innerW, color: valueColor });
  if (sub) {
    // 22 képpontról legfeljebb 18-ig kisebb (pl. hosszú rangnév), csak utána vág.
    const size = fitTextToWidth(ctx, sub, { maxWidth: innerW, baseSize: 22, minSize: 18, weight: 700, fontFamily: IMAGE_FONT }).fontSize ?? 20;
    drawPlainText(ctx, sub, innerX, y + h - 26, { size, weight: 700, color: COLORS.muted, maxWidth: innerW });
  }
}

// A CS-ben ismert rövid rangnevek, ha a teljes nem fér el.
const SHORT_TIERS = {
  'Silver Elite Master': 'SEM',
  'Gold Nova Master': 'GNM',
  'Master Guardian I': 'MG1',
  'Master Guardian II': 'MG2',
  'Master Guardian Elite': 'MGE',
  'Distinguished Master Guardian': 'DMG',
  'Legendary Eagle': 'LE',
  'Legendary Eagle Master': 'LEM',
  'Supreme Master First Class': 'SMFC',
};

function fitsAt(ctx, text, size, maxWidth) {
  ctx.save();
  ctx.font = `700 ${size}px ${IMAGE_FONT}`;
  const fits = ctx.measureText(text).width <= maxWidth;
  ctx.restore();
  return fits;
}

function formatJoinDate(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  return `${date.getFullYear()}. ${String(date.getMonth() + 1).padStart(2, '0')}. ${String(date.getDate()).padStart(2, '0')}.`;
}

function formatHours(minutes) {
  const hours = Math.floor((minutes ?? 0) / 60);
  if (hours >= 1) return `${formatNumber(hours)} óra`;
  return `${formatNumber(Math.max(0, Math.round(minutes ?? 0)))} perc`;
}

// data: { name, avatar (Image|null), seed, vip, level, levelColor, serverRank, joinedAt, credits, messages, voiceMinutes,
//         arena: { linked, elo, rank, tierName, tierColor, wins, losses, duels, minDuels } | null, quizBest }
// „16 perce”, „3 órája”, „2 napja” (a régi /kredit kártya szövege szerint).
function payoutAge(lastPayoutAt, now = Date.now()) {
  const timestamp = Number(lastPayoutAt ?? 0);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'még nem volt';
  const diff = Math.max(0, now - timestamp);
  if (diff < 60_000) return 'most';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} perce`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} órája`;
  return `${Math.floor(diff / 86_400_000)} napja`;
}

async function renderProfileCard(data) {
  ensureDisplayFont();
  const accent = hexOrDefault(data.levelColor, COLORS.accent);
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(150, 130, 20, 150, 130, 520);
  glow.addColorStop(0, rgba(accent, 0.24));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // --- Fejléc ---
  drawPanel(ctx, HEADER.x, HEADER.y, HEADER.w, HEADER.h);
  const ax = HEADER.x + 30;
  const ay = HEADER.y + (HEADER.h - AVATAR) / 2;
  const ring = data.vip ? COLORS.gold : accent;
  ctx.save();
  ctx.shadowColor = rgba(ring, 0.7);
  ctx.shadowBlur = 26;
  ctx.lineWidth = 6;
  ctx.strokeStyle = ring;
  drawCirclePath(ctx, ax + AVATAR / 2, ay + AVATAR / 2, AVATAR / 2 + 6);
  ctx.stroke();
  ctx.restore();
  drawAvatar(ctx, ax, ay, AVATAR, data.avatar ?? null, data.name ?? '?', data.seed ?? data.name ?? '0');
  if (data.vip) drawSparkle(ctx, ax + AVATAR - 4, ay + 10, 12, COLORS.gold);

  // Jobbra a szint.
  const levelRight = HEADER.x + HEADER.w - 34;
  drawDisplayText(ctx, 'SZINT', levelRight, HEADER.y + 52, { size: 26, color: COLORS.label, align: 'right', spacing: 4 });
  drawDisplayText(ctx, formatNumber(data.level ?? 0), levelRight, HEADER.y + 128, {
    size: 104, minSize: 60, maxWidth: 220, color: accent, align: 'right', glow: { color: rgba(accent, 0.6), blur: 24 },
  });

  const textX = ax + AVATAR + 34;
  const textW = levelRight - 230 - textX;
  const nameSize = fitTextToWidth(ctx, data.name ?? '?', { maxWidth: textW, baseSize: 48, minSize: 30, weight: 800, fontFamily: IMAGE_FONT }).fontSize ?? 40;
  drawPlainText(ctx, data.name ?? '?', textX, HEADER.y + 74, { size: nameSize, weight: 800, color: '#ffffff', maxWidth: textW });
  let bx = textX;
  const badgeY = HEADER.y + 136;
  if (data.vip) {
    bx += drawBadge(ctx, 'VIP', bx, badgeY, { fill: 'rgba(255, 209, 102, 0.22)', stroke: 'rgba(255, 209, 102, 0.9)', color: COLORS.gold }) + 10;
  }
  if (Number.isFinite(data.serverRank) && data.serverRank > 0) {
    bx += drawBadge(ctx, `#${formatNumber(data.serverRank)} A SZERVEREN`, bx, badgeY, { fill: rgba(accent, 0.2), stroke: rgba(accent, 0.85), color: '#ffffff' }) + 10;
  }
  const joined = formatJoinDate(data.joinedAt);
  if (joined) {
    drawPlainText(ctx, `Tag ${joined} óta`, textX, HEADER.y + 180, { size: 22, weight: 700, color: COLORS.muted, maxWidth: textW });
  }

  // --- Csempék (3 × 2) ---
  const tileW = (WIDTH - GRID.x * 2 - GRID.gap * 2) / 3;
  const arenaSub = (arena) => {
    const tail = arena.rank ? `#${formatNumber(arena.rank)} · ` : '';
    const rest = arena.rank ? '' : ` · még ${formatNumber(Math.max(0, (arena.minDuels ?? 0) - arena.duels))} párbaj a toplistáig`;
    const full = `${tail}${arena.tierName}${rest}`;
    return fitsAt(ctx, full, 20, tileW - 48) ? full : `${tail}${SHORT_TIERS[arena.tierName] ?? arena.tierName}${rest}`;
  };
  const at = (col, row) => [GRID.x + col * (tileW + GRID.gap), GRID.y + row * (GRID.tileH + GRID.gap)];
  const arena = data.arena;
  const tiles = [
    // A kifizetés részletei (2026-11-18-ig a /kredit kártyáján): a következő szintért járó jutalom; az utolsó kifizetés lent.
    {
      label: 'KREDIT',
      value: formatNumber(data.credits ?? 0),
      sub: Number.isFinite(data.nextReward) ? `+${formatNumber(data.nextReward)} a köv. szintért` : 'egyenleg',
      valueColor: COLORS.gold,
      accent: COLORS.gold,
    },
    arena?.linked && arena.duels > 0
      ? {
        label: '1V1 ELO',
        value: formatNumber(arena.elo),
        sub: arenaSub(arena),
        valueColor: hexOrDefault(arena.tierColor, '#ffffff'),
        accent: hexOrDefault(arena.tierColor, COLORS.accent),
      }
      : { label: '1V1 ELO', value: '–', sub: arena?.linked ? 'még nincs párbaja' : 'nincs Steam-kötés (/párosítás)', accent: COLORS.accent },
    arena?.linked && arena.duels > 0
      ? {
        label: '1V1 MÉRLEG',
        value: `${formatNumber(arena.wins)}–${formatNumber(arena.losses)}`,
        sub: `${Math.round((arena.wins / Math.max(1, arena.duels)) * 100)}% győzelem`,
        valueColor: COLORS.win,
        accent: COLORS.win,
      }
      : { label: '1V1 MÉRLEG', value: '–', sub: 'győzelem–vereség', accent: COLORS.win },
    { label: 'ÜZENETEK', value: formatNumber(data.messages ?? 0), sub: 'összesen', accent: '#7fb4ff' },
    { label: 'HANGBAN', value: formatHours(data.voiceMinutes), sub: 'voice-csatornákban', accent: '#b794ff' },
    {
      label: 'SKINKVÍZ',
      value: data.quizBest > 0 ? formatNumber(data.quizBest) : '–',
      sub: data.quizBest > 0 ? 'legjobb sorozat' : 'még nem játszott',
      accent: '#ff9a3c',
    },
  ];
  tiles.forEach((tile, index) => {
    const [x, y] = at(index % 3, Math.floor(index / 3));
    drawTile(ctx, x, y, tileW, GRID.tileH, tile);
  });

  drawPlainText(ctx, `Utolsó kreditkifizetés: ${payoutAge(data.lastPayoutAt)} · Részletek: /profil · /stat`, WIDTH / 2, HEIGHT - 26, {
    size: 22, weight: 700, color: COLORS.muted, align: 'center', maxWidth: WIDTH - 80,
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  renderProfileCard,
};
