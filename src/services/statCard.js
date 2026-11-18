// A /stat kártyái (2026-11-17, a tulajdonos kérése: a régi, szöveges parancsok felújítása, „nagyon profin”, a Discord
// fél méretű nézetében is élesen). Két lap, mint eddig (CS2 és FACEIT), de képként:
//   * CS2: Steam-avatár, név, Steam-szint, ország; jól látható „TISZTA FIÓK” / „TILTÁS” jelzés; nagyban a K/D, a nyerési
//     arány és a HS%; alatta a többi szám; legalul a négy tiltás (közösségi, VAC, játék, gazdasági) pipával / X-szel;
//   * FACEIT: avatár, név, a FACEIT szintjelvénye (1–10, a FACEIT színeivel) és az ELO; meccsek, nyerési arány, K/D, HS%;
//     az utolsó 10 meccs zöld/piros kockákkal.
// A kép csak megjelenítés: a számokat a parancs (src/commands/stat.js) formázza és adja át.
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  drawAvatar,
  drawCirclePath,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText } = require('./blackjackCard');

const WIDTH = 1100;
const CS2_HEIGHT = 700;
const FACEIT_HEIGHT = 640;
const RADIUS = 26;
const GOOD = '#4ade80';
const WARN = '#fbbf24';
const BAD = '#ff7b86';
const MUTED = '#c3d1ec';

// Egy szín világosítva (fehérrel keverve), a sötét alapon olvasható szövegszínhez.
function lighten(color, amount) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  const rgb = hex
    ? [0, 8, 16].map((shift) => (Number.parseInt(hex[1], 16) >> (16 - shift)) & 255)
    : (/rgba?\(([^)]*)\)/i.exec(color)?.[1] ?? '255,255,255').split(',').slice(0, 3).map((part) => Number.parseFloat(part));
  const mixed = rgb.map((c) => Math.round(c + (255 - c) * amount));
  return `rgb(${mixed[0]}, ${mixed[1]}, ${mixed[2]})`;
}
const FACEIT_ORANGE = '#ff5500';

const TONE_COLORS = { good: GOOD, warn: WARN, bad: BAD, neutral: '#ffffff' };

function drawBase(ctx, width, height, accent) {
  ctx.save();
  drawRoundedRect(ctx, 0, 0, width, height, RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, width, height);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, width, height);
  drawSeasonDecor(ctx, width, height);
  const glow = ctx.createRadialGradient(170, 110, 20, 170, 110, 520);
  glow.addColorStop(0, rgba(accent, 0.26));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

function drawMark(ctx, cx, cy, size, ok) {
  ctx.save();
  ctx.fillStyle = ok ? GOOD : BAD;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0b1220';
  ctx.lineWidth = size * 0.14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (ok) {
    ctx.moveTo(cx - size * 0.22, cy + size * 0.02);
    ctx.lineTo(cx - size * 0.05, cy + size * 0.18);
    ctx.lineTo(cx + size * 0.24, cy - size * 0.16);
  } else {
    ctx.moveTo(cx - size * 0.17, cy - size * 0.17);
    ctx.lineTo(cx + size * 0.17, cy + size * 0.17);
    ctx.moveTo(cx + size * 0.17, cy - size * 0.17);
    ctx.lineTo(cx - size * 0.17, cy + size * 0.17);
  }
  ctx.stroke();
  ctx.restore();
}

// Fejléc: nagy avatár gyűrűvel, név, alatta kis címkék (pl. „Steam-szint 42 · HU”), jobbra egy állapotjelvény.
function drawHeader(ctx, { avatar, name, seed, kicker, chips = [], ring, badge }) {
  const size = 132;
  const ax = 36;
  const ay = 30;
  ctx.save();
  ctx.shadowColor = rgba(ring, 0.7);
  ctx.shadowBlur = 24;
  ctx.strokeStyle = ring;
  ctx.lineWidth = 6;
  drawCirclePath(ctx, ax + size / 2, ay + size / 2, size / 2 + 4);
  ctx.stroke();
  ctx.restore();
  drawAvatar(ctx, ax, ay, size, avatar ?? null, name ?? '?', seed ?? name ?? '0');
  const tx = ax + size + 30;
  // A felirat a gyűrű színének világosabb árnyalata (a sötét alapon a kicsinyített képen is jól olvasható legyen).
  drawDisplayText(ctx, kicker, tx, ay + 26, { size: 26, color: lighten(ring, 0.3), spacing: 5, maxWidth: 520 });
  drawPlainText(ctx, name ?? 'Ismeretlen', tx, ay + 74, { size: 46, weight: 800, color: '#ffffff', maxWidth: badge ? 520 : 860 });
  let cx = tx;
  chips.filter(Boolean).forEach((chip) => {
    ctx.save();
    ctx.font = `800 22px "DejaVu Sans", sans-serif`;
    const w = ctx.measureText(chip).width + 30;
    ctx.restore();
    fillRoundedRect(ctx, cx, ay + 104, w, 38, 19, 'rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0.18)');
    drawPlainText(ctx, chip, cx + 15, ay + 123, { size: 22, weight: 800, color: MUTED, maxWidth: w });
    cx += w + 10;
  });
  if (badge) badge();
}

function drawStatTile(ctx, x, y, w, h, { label, value, tone = 'neutral', big = false }) {
  drawPanel(ctx, x, y, w, h);
  const color = TONE_COLORS[tone] ?? '#ffffff';
  if (big && tone !== 'neutral') {
    ctx.save();
    drawRoundedRect(ctx, x, y, 6, h, 3);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  drawDisplayText(ctx, label, x + 22, y + 30, { size: big ? 26 : 23, color: 'rgba(255, 255, 255, 0.86)', spacing: 3, maxWidth: w - 44 });
  drawDisplayText(ctx, value ?? 'N/A', x + 22, y + (big ? 88 : 74), {
    size: big ? 76 : 44, minSize: 22, maxWidth: w - 44, color,
  });
}

// data: {
//   name, avatar (Image|null), seed, steamLevel, country, rankText,
//   bans: [{ label, banned: true | false | null, detail }], clean: true | false | null,
//   hero: [{ label, value, tone }] × 3, tiles: [{ label, value }] × 6, footer,
// }
async function renderCs2StatCard(data) {
  ensureDisplayFont();
  const clean = data.clean;
  const ring = clean === false ? BAD : '#7fb4ff';
  const canvas = createCanvas(WIDTH, CS2_HEIGHT);
  const ctx = canvas.getContext('2d');
  drawBase(ctx, WIDTH, CS2_HEIGHT, ring);

  drawHeader(ctx, {
    avatar: data.avatar,
    name: data.name,
    seed: data.seed,
    kicker: 'CS2 STATISZTIKA',
    ring,
    chips: [
      data.steamLevel != null ? `Steam-szint ${data.steamLevel}` : null,
      data.rankText,
      data.country,
    ],
    badge: clean == null ? null : () => {
      const text = clean ? 'TISZTA FIÓK' : 'TILTÁS';
      const w = clean ? 250 : 190;
      const x = WIDTH - 36 - w;
      const y = 44;
      ctx.save();
      ctx.shadowColor = rgba(clean ? GOOD : BAD, 0.6);
      ctx.shadowBlur = 22;
      fillRoundedRect(ctx, x, y, w, 64, 32, rgba(clean ? GOOD : BAD, 0.92));
      ctx.restore();
      drawMark(ctx, x + 36, y + 32, 38, clean);
      drawDisplayText(ctx, text, x + 64, y + 32, { size: 30, color: '#0b1220', spacing: 2, maxWidth: w - 76 });
    },
  });

  // Fő számok.
  const heroTop = 200;
  const gap = 18;
  const heroW = (WIDTH - 72 - gap * 2) / 3;
  (data.hero ?? []).slice(0, 3).forEach((tile, index) => {
    drawStatTile(ctx, 36 + index * (heroW + gap), heroTop, heroW, 140, { ...tile, big: true });
  });
  // Többi szám.
  const tilesTop = heroTop + 140 + gap;
  const tiles = (data.tiles ?? []).slice(0, 6);
  const tileW = (WIDTH - 72 - gap * 2) / 3;
  tiles.forEach((tile, index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    drawStatTile(ctx, 36 + col * (tileW + gap), tilesTop + row * (104 + 12), tileW, 104, tile);
  });
  // Tiltások.
  const bansTop = tilesTop + 2 * 116 + 6;
  const bans = data.bans ?? [];
  const banW = (WIDTH - 72 - gap * 3) / 4;
  bans.slice(0, 4).forEach((ban, index) => {
    const x = 36 + index * (banW + gap);
    drawPanel(ctx, x, bansTop, banW, 66);
    if (ban.banned == null) {
      drawPlainText(ctx, '–', x + 30, bansTop + 33, { size: 30, weight: 800, color: MUTED });
    } else {
      drawMark(ctx, x + 32, bansTop + 33, 34, !ban.banned);
    }
    drawPlainText(ctx, ban.label, x + 60, bansTop + (ban.banned && ban.detail ? 22 : 33), { size: 22, weight: 800, color: '#ffffff', maxWidth: banW - 72 });
    if (ban.banned && ban.detail) {
      drawPlainText(ctx, ban.detail, x + 60, bansTop + 47, { size: 20, weight: 800, color: BAD, maxWidth: banW - 72 });
    }
  });
  if (data.footer) {
    drawPlainText(ctx, data.footer, WIDTH - 36, CS2_HEIGHT - 20, { size: 21, weight: 700, color: 'rgba(214, 224, 242, 0.88)', align: 'right', maxWidth: WIDTH - 72 });
  }
  ctx.restore();
  return canvas.encode('png');
}

function faceitLevelColor(level) {
  if (level >= 10) return '#fe1f00';
  if (level >= 8) return '#ff6309';
  if (level >= 4) return '#ffc800';
  if (level >= 2) return '#1ce400';
  return '#eeeeee';
}

// A FACEIT szintjelvény: kör a szinttel, körülötte ív a szint arányában (1–10).
function drawFaceitLevel(ctx, cx, cy, r, level) {
  const color = faceitLevelColor(level ?? 0);
  ctx.save();
  ctx.fillStyle = '#121212';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = r * 0.16;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.82, Math.PI * 0.75, Math.PI * 2.25);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  const ratio = Math.max(0, Math.min(1, (level ?? 0) / 10));
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.82, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * ratio);
  ctx.stroke();
  ctx.restore();
  drawDisplayText(ctx, level != null ? String(level) : '?', cx, cy + 2, { size: Math.round(r * 0.95), color, align: 'center' });
}

// data: { name, avatar, seed, level, elo, region, tiles: [{ label, value, tone }] × 4, recent: ['1', '0', …] }
async function renderFaceitStatCard(data) {
  ensureDisplayFont();
  const canvas = createCanvas(WIDTH, FACEIT_HEIGHT);
  const ctx = canvas.getContext('2d');
  drawBase(ctx, WIDTH, FACEIT_HEIGHT, FACEIT_ORANGE);

  drawHeader(ctx, {
    avatar: data.avatar,
    name: data.name,
    seed: data.seed,
    kicker: 'FACEIT STATISZTIKA',
    ring: FACEIT_ORANGE,
    chips: [data.region ? `Régió: ${data.region}` : null],
    badge: () => {
      const cx = WIDTH - 36 - 70;
      drawFaceitLevel(ctx, cx, 100, 64, data.level);
      drawDisplayText(ctx, 'ELO', cx - 100, 74, { size: 24, color: 'rgba(255, 255, 255, 0.86)', align: 'right', spacing: 3 });
      drawDisplayText(ctx, data.elo ?? 'N/A', cx - 100, 118, { size: 60, minSize: 30, maxWidth: 220, color: '#ffffff', align: 'right' });
    },
  });

  const top = 200;
  const gap = 18;
  const tileW = (WIDTH - 72 - gap * 3) / 4;
  (data.tiles ?? []).slice(0, 4).forEach((tile, index) => {
    drawStatTile(ctx, 36 + index * (tileW + gap), top, tileW, 140, { ...tile, big: true });
  });

  // Az utolsó 10 meccs.
  const recentTop = top + 140 + 30;
  drawDisplayText(ctx, 'AZ UTOLSÓ 10 MECCS', 36, recentTop, { size: 26, color: '#ffffff', spacing: 4 });
  const recent = (data.recent ?? []).slice(-10);
  const wins = recent.filter((entry) => entry === '1' || entry === 1).length;
  if (recent.length) {
    drawPlainText(ctx, `${wins} győzelem · ${recent.length - wins} vereség`, WIDTH - 36, recentTop, { size: 24, weight: 800, color: MUTED, align: 'right', maxWidth: 400 });
  }
  const boxTop = recentTop + 30;
  const boxGap = 12;
  const boxW = (WIDTH - 72 - boxGap * 9) / 10;
  const boxH = FACEIT_HEIGHT - boxTop - 40;
  for (let index = 0; index < 10; index += 1) {
    const entry = recent[index];
    const x = 36 + index * (boxW + boxGap);
    if (entry === undefined) {
      fillRoundedRect(ctx, x, boxTop, boxW, boxH, 16, 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.1)');
      continue;
    }
    const won = entry === '1' || entry === 1;
    ctx.save();
    ctx.shadowColor = rgba(won ? GOOD : BAD, 0.45);
    ctx.shadowBlur = 16;
    fillRoundedRect(ctx, x, boxTop, boxW, boxH, 16, rgba(won ? GOOD : BAD, 0.88));
    ctx.restore();
    drawDisplayText(ctx, won ? 'GY' : 'V', x + boxW / 2, boxTop + boxH / 2, { size: 44, color: '#0b1220', align: 'center' });
  }
  if (!recent.length) {
    drawPlainText(ctx, 'Még nincs FACEIT-meccs', WIDTH / 2, boxTop + boxH / 2, { size: 30, weight: 800, color: MUTED, align: 'center', maxWidth: 700 });
  }
  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  CS2_HEIGHT,
  FACEIT_HEIGHT,
  renderCs2StatCard,
  renderFaceitStatCard,
  faceitLevelColor,
};
