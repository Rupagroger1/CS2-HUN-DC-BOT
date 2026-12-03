// Az 1v1 Aréna állapotkártyájának képe a #1v1-szerver csatornában (a tulajdonos kérése, 2026-12-01: „sokkal komolyabban,
// valami komoly képet, kevesebb emoji, profibb benyomás”). A toplista képi családján (flatCard.js), 1100 px szélesen:
//   - fejléc: CS2 HUN · 1V1 ARÉNA;
//   - négy adat: állapot (színes jelzővel), pálya, játékosok, szezon;
//   - a csatlakozás konzolparancsa nagyban;
//   - alul két panel: a szezon top 3-a (rang, ELO) és a most fent lévők (pont szerint).
//
// renderArenaStatusCard(view) – view: { online, mapLabel, humans, maxPlayers, bots, season, address,
//   top: [{ rank, name, elo }], players: [{ name, score }], morePlayers, minDuels }. Ugyanarra a nézetre nem rajzol újra.
const { createCanvas } = require('@napi-rs/canvas');
const { drawRoundedRect, fillRoundedRect, drawCardHeader } = require('./leaderboardCard');
const {
  COLORS: BASE_COLORS,
  ensureFont,
  drawText,
  fitSize,
  measureText,
  centeredBaseline,
  drawBackground,
  drawPanel,
} = require('./flatCard');
const { toRenderableText } = require('./cardText');
const { tierOf } = require('./arenaTiers');

const WIDTH = 1100;
const PAD = 28;
const GAP = 14;
const OUTER_RADIUS = 26;
const HEADER_HEIGHT = 76;
const STAT_HEIGHT = 112;
const CONNECT_HEIGHT = 100;
const LIST_HEIGHT = 262;
const HEIGHT = PAD + HEADER_HEIGHT + GAP + STAT_HEIGHT + GAP + CONNECT_HEIGHT + GAP + LIST_HEIGHT + PAD;
// A „most a szerveren” lista sorai (36 px-esek); a többiekről egy „…és még N” sor szól.
const LIST_ROWS = 5;
const CACHE_LIMIT = 8;

const COLORS = {
  ...BASE_COLORS,
  online: '#34d27b',
  offline: '#f0525f',
  label: '#8fa3c7',
  accent: '#e8bd54',
  well: 'rgba(8, 13, 26, 0.55)',
  row: 'rgba(255, 255, 255, 0.035)',
};

const cache = new Map();

function label(ctx, text, x, baseline) {
  drawText(ctx, text.toUpperCase(), x, baseline, { size: 17, weight: 700, color: COLORS.label });
}

function statTile(ctx, x, y, width, title, value, { color = '#ffffff', dot = null } = {}) {
  drawPanel(ctx, x, y, width, STAT_HEIGHT);
  label(ctx, title, x + 22, y + 36);
  const content = toRenderableText(value);
  let left = x + 22;
  const maxWidth = width - 44 - (dot ? 26 : 0);
  const size = fitSize(ctx, content, maxWidth, 38, 22, 800);
  const baseline = y + 84;
  if (dot) {
    ctx.save();
    ctx.fillStyle = dot;
    ctx.shadowColor = dot;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(left + 8, baseline - size * 0.36, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    left += 26;
  }
  drawText(ctx, content, left, baseline, { size, weight: 800, color, maxWidth });
}

function connectPanel(ctx, x, y, width, address) {
  drawPanel(ctx, x, y, width, CONNECT_HEIGHT);
  // Bal oldalt az arany sáv: ez a kártya „teendője”.
  ctx.save();
  drawRoundedRect(ctx, x, y, width, CONNECT_HEIGHT, 20);
  ctx.clip();
  ctx.fillStyle = COLORS.accent;
  ctx.fillRect(x, y, 6, CONNECT_HEIGHT);
  ctx.restore();
  label(ctx, 'Csatlakozás · CS2 konzol (~)', x + 28, y + 34);
  const command = `connect ${address}`;
  const size = fitSize(ctx, command, width - 56, 36, 22, 700);
  drawText(ctx, command, x + 28, y + 78, { size, weight: 700, color: '#ffffff', maxWidth: width - 56 });
}

// Lista-panel: soronként sorszám, név (alatta, ha van, kis színes címke, pl. a rang), jobbra az érték.
function listPanel(ctx, x, y, width, title, rows, emptyText, { more = 0, rowHeight = 36, maxRows = LIST_ROWS } = {}) {
  drawPanel(ctx, x, y, width, LIST_HEIGHT);
  label(ctx, title, x + 22, y + 36);
  const top = y + 54;
  if (!rows.length) {
    // Üresen: egy kiemelt sor, alatta (ha van) egy halványabb magyarázat.
    const [first, ...rest] = [].concat(emptyText);
    drawText(ctx, first, x + 22, top + 44, { size: 22, weight: 700, color: '#ffffff', maxWidth: width - 44 });
    rest.forEach((line, index) => {
      drawText(ctx, line, x + 22, top + 80 + index * 30, { size: 18, weight: 600, color: COLORS.secondary, maxWidth: width - 44 });
    });
    return;
  }
  rows.slice(0, maxRows).forEach((row, index) => {
    const rowTop = top + index * rowHeight;
    const inner = rowHeight - 6;
    if (index % 2 === 0) fillRoundedRect(ctx, x + 12, rowTop, width - 24, inner, 10, COLORS.row);
    const mid = rowTop + inner / 2;
    drawText(ctx, String(row.lead), x + 26, centeredBaseline(mid, 20), { size: 20, weight: 800, color: row.leadColor ?? COLORS.label });
    const valueSize = 21;
    const valueWidth = measureText(ctx, row.value, valueSize, 800);
    drawText(ctx, row.value, x + width - 26, centeredBaseline(mid, valueSize), { size: valueSize, weight: 800, color: '#ffffff', align: 'right' });
    const nameLeft = x + 72;
    const nameMax = width - 72 - 26 - valueWidth - 24;
    const name = toRenderableText(row.name);
    if (row.tag) {
      // Két sor: a név fent, a címke alatta.
      drawText(ctx, name, nameLeft, mid - 3, { size: 20, weight: 700, color: '#ffffff', maxWidth: nameMax });
      drawText(ctx, row.tag.toUpperCase(), nameLeft, mid + 19, { size: 14, weight: 700, color: row.tagColor ?? COLORS.label, maxWidth: nameMax });
    } else {
      drawText(ctx, name, nameLeft, centeredBaseline(mid, 20), { size: 20, weight: 700, color: '#ffffff', maxWidth: nameMax });
    }
  });
  if (more > 0) {
    drawText(ctx, `…és még ${more} játékos`, x + 26, y + LIST_HEIGHT - 16, { size: 16, weight: 700, color: COLORS.label });
  }
}

async function render(view) {
  ensureFont();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const contentWidth = WIDTH - PAD * 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, HEIGHT);
  drawCardHeader(ctx, {
    title: '1V1 ARÉNA',
    leftLabel: 'CS2 HUN',
    rightLabel: 'CS2HUN.HU/1V1',
    contentX: PAD,
    contentWidth,
    midY: PAD + HEADER_HEIGHT / 2,
    baseSize: 46,
    minSize: 32,
  });

  // Négy adat egy sorban.
  let y = PAD + HEADER_HEIGHT + GAP;
  const tileWidth = Math.floor((contentWidth - GAP * 3) / 4);
  const tiles = [
    ['Állapot', view.online ? 'Online' : 'Offline', { dot: view.online ? COLORS.online : COLORS.offline, color: view.online ? '#ffffff' : COLORS.offline }],
    ['Pálya', view.online ? (view.mapLabel || '–') : '–', {}],
    ['Játékosok', view.online ? `${view.humans} / ${view.maxPlayers}` : '–', {}],
    ['Szezon', view.season || '–', {}],
  ];
  tiles.forEach(([title, value, options], index) => statTile(ctx, PAD + index * (tileWidth + GAP), y, tileWidth, title, value, options));

  y += STAT_HEIGHT + GAP;
  connectPanel(ctx, PAD, y, contentWidth, view.address);

  y += CONNECT_HEIGHT + GAP;
  const half = Math.floor((contentWidth - GAP) / 2);
  const topRows = (view.top ?? []).map((player) => {
    const tier = tierOf(player.elo, player.tier);
    return { lead: `#${player.rank}`, leadColor: player.rank === 1 ? COLORS.accent : COLORS.label, name: player.name, value: `${player.elo} ELO`, tag: tier.name, tagColor: tier.color };
  });
  listPanel(ctx, PAD, y, half, view.season ? `Toplista · ${view.season}` : 'Toplista', topRows,
    ['Még senki sincs a listán.', `${view.minDuels ?? 10} párbaj után kerülsz fel.`, 'Mindenki 0 ELO-ról, Silver I-ről indul.'], { rowHeight: 62, maxRows: 3 });
  const playerRows = (view.players ?? []).map((player, index) => ({ lead: index + 1, name: player.name, value: `${player.score} pont` }));
  const more = Math.max(0, (view.players?.length ?? 0) - LIST_ROWS) + (view.morePlayers ?? 0);
  listPanel(ctx, PAD + half + GAP, y, half, 'Most a szerveren', playerRows,
    view.online ? ['Most senki sem játszik.', 'Csatlakozz, és légy te az első!'] : ['A szerver most nem érhető el.', 'Pár perc múlva nézz vissza.'], { more });
  ctx.restore();
  return canvas.encode('png');
}

async function renderArenaStatusCard(view) {
  const key = JSON.stringify(view);
  if (cache.has(key)) return cache.get(key);
  const buffer = await render(view);
  cache.set(key, buffer);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return buffer;
}

module.exports = { renderArenaStatusCard };
