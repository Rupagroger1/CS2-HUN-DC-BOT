// A /event-toplista kártyája (nyilvános kép): a Community Event pontgyűjtőinek rangsora.
//
// Felépítés (1100 px széles, mert a Discord kb. 550 px szélesen mutatja):
// - Fejléc: a /event kártyájáé (kés, nyeremény, sorsolás ideje), „COMMUNITY EVENT · TOPLISTA” felirattal.
// - Összesítő: hányan vannak bent és hány jegy van, hány pontgyűjtő van, és kiemelve, hány tagnak van meg a pontja úgy,
//   hogy még nem jelentkezett (ez a lista lényege: így feltűnik nekik és a barátaiknak is).
// - Sorok: a közös rangsor-sorok (mint a /toplistán), két oszlopban, soronként a pont és az állapot (bent · N jegy /
//   jelentkezhet / még X pont / túl friss fiók). A parancs kiadójának sorát fehér keret jelöli.
// - Lábléc: a parancs kiadójának helyezése és teendője, és az oldalszám.
const { createCanvas } = require('@napi-rs/canvas');
const { drawSeasonDecor } = require('./seasonDecor');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  drawRoundedRect,
  fillRoundedRect,
  formatNumber,
  truncateToWidth,
  fitTextToWidth,
  loadAvatarImage,
  drawAmbientBackground,
  drawRankedRow,
  measureRankChipWidth,
  LIST_ROW_HEIGHT,
  LIST_ROW_GAP,
  LIST_COLUMN_GAP,
  LIST_ROW_RADIUS,
} = require('./leaderboardCard');
const {
  drawEventHeader,
  drawPanel,
  HEADER_HEIGHT,
  ORANGE_LIGHT,
  GREEN,
} = require('./eventCard');

const CARD_WIDTH = 1100;
const CARD_PADDING = 28;
const CARD_RADIUS = 26;
const SUMMARY_HEIGHT = 100;
const FOOTER_HEIGHT = 88;
const EMPTY_HEIGHT = 220;
const SECTION_GAP = 16;
// A „jelentkezhetne, de még nincs bent” kiemelése: élénkebb narancs, mint a pontszámok halvány narancsa.
const ATTENTION = '#ffa94d';
const YOUNG = '#fca5a5';

// Egy sor felirata és színei az állapot szerint.
function rowStyle(row) {
  if (row.status === 'entered') {
    return { subText: `Bent · ${formatNumber(row.tickets)} jegy`, subColor: GREEN, valueColor: GREEN };
  }
  if (row.status === 'eligible') return { subText: 'Jelentkezhet!', subColor: ATTENTION, valueColor: ATTENTION };
  if (row.status === 'young') return { subText: 'Túl friss fiók', subColor: YOUNG };
  return { subText: `Még ${formatNumber(row.missing)} pont kell`, subColor: IMAGE_MUTED };
}

// A parancs kiadójának sora a láblécben: hol áll, és mi a teendője.
function viewerLine(viewer, page) {
  if (!viewer) return { text: '', color: IMAGE_TEXT };
  if (!viewer.rank) {
    if (viewer.status === 'entered') return { text: `Te: bent vagy · ${formatNumber(viewer.tickets)} jegy`, color: GREEN };
    return { text: 'Te: még nincs pontod – írj a szobákba vagy gyere voice-ba!', color: ORANGE_LIGHT };
  }
  const where = viewer.page && viewer.page !== page ? ` (${formatNumber(viewer.page)}. oldal)` : '';
  const head = `Te: #${formatNumber(viewer.rank)}${where} · ${formatNumber(viewer.points)} pont`;
  if (viewer.status === 'entered') return { text: `${head} · bent vagy, ${formatNumber(viewer.tickets)} jegy`, color: GREEN };
  if (viewer.status === 'eligible') return { text: `${head} · jelentkezz a lenti gombbal!`, color: ATTENTION };
  if (viewer.status === 'young') return { text: `${head} · ehhez az eventhez friss a fiókod`, color: YOUNG };
  return { text: `${head} · még ${formatNumber(viewer.missing)} pont a jelentkezéshez`, color: ORANGE_LIGHT };
}

function drawSummary(ctx, x, y, width, { entrants, totalTickets, collectors, waiting, minPoints }) {
  drawPanel(ctx, x, y, width, SUMMARY_HEIGHT, 20);
  const midY = y + SUMMARY_HEIGHT / 2;
  const rightX = x + width - 28;
  const waitingLabel = 'MEGVAN A PONTJA, DE MÉG NINCS BENT';
  const labelFont = `700 18px ${IMAGE_FONT}`;
  ctx.save();
  ctx.font = labelFont;
  ctx.letterSpacing = '1px';
  const rightWidth = Math.ceil(ctx.measureText(waitingLabel).width);
  ctx.restore();

  if (waiting > 0) {
    // Narancs fény a jobb oldalon: ide nézzen először a szem.
    ctx.save();
    drawRoundedRect(ctx, x, y, width, SUMMARY_HEIGHT, 20);
    ctx.clip();
    const glow = ctx.createLinearGradient(x + width - rightWidth - 80, 0, x + width, 0);
    glow.addColorStop(0, 'rgba(255, 140, 50, 0)');
    glow.addColorStop(1, 'rgba(255, 140, 50, 0.20)');
    ctx.fillStyle = glow;
    ctx.fillRect(x + width - rightWidth - 80, y, rightWidth + 80, SUMMARY_HEIGHT);
    ctx.restore();
  }

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const leftMax = width - 56 - rightWidth - 28;
  const entered = `${formatNumber(entrants)} tag bent a sorsolásban · ${formatNumber(totalTickets)} jegy`;
  const enteredFit = fitTextToWidth(ctx, entered, { maxWidth: leftMax, baseSize: 26, minSize: 21, weight: 700, fontFamily: IMAGE_FONT });
  ctx.font = enteredFit.font;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(truncateToWidth(ctx, entered, leftMax), x + 28, midY - 15);
  ctx.font = `600 20px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  const collected = `${formatNumber(collectors)} pontgyűjtő · ${formatNumber(minPoints)} ponttól lehet jelentkezni`;
  ctx.fillText(truncateToWidth(ctx, collected, leftMax), x + 28, midY + 20);

  // Jobbra: hány tagnak van meg a pontja úgy, hogy még nincs bent (0-nál zölden).
  ctx.textAlign = 'right';
  ctx.font = labelFont;
  ctx.letterSpacing = '1px';
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(waitingLabel, rightX, midY - 22);
  ctx.letterSpacing = '0px';
  ctx.font = `800 40px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = waiting > 0 ? ATTENTION : GREEN;
  ctx.fillText(`${formatNumber(waiting)} tag`, rightX, midY + 16);
  ctx.restore();
}

function drawFooter(ctx, x, y, width, { viewer, page, totalPages }) {
  drawPanel(ctx, x, y, width, FOOTER_HEIGHT, 20);
  const midY = y + FOOTER_HEIGHT / 2;
  const pageLabel = `Oldal ${formatNumber(page)}/${formatNumber(totalPages)}`;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.font = `800 24px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(pageLabel, x + width - 28, midY);
  const pageWidth = ctx.measureText(pageLabel).width;

  const leftMax = width - 56 - pageWidth - 24;
  const line = viewerLine(viewer, page);
  ctx.textAlign = 'left';
  ctx.font = `700 24px ${IMAGE_FONT}`;
  ctx.fillStyle = line.color;
  ctx.fillText(truncateToWidth(ctx, line.text, leftMax), x + 28, midY - 14);
  ctx.font = `600 19px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, 'Jelentkezés: a lenti gombbal · Saját állásod: /event', leftMax), x + 28, midY + 18);
  ctx.restore();
}

function drawEmpty(ctx, x, y, width) {
  fillRoundedRect(ctx, x, y, width, EMPTY_HEIGHT, LIST_ROW_RADIUS, IMAGE_ROW_FILL, IMAGE_ROW_STROKE);
  const midY = y + EMPTY_HEIGHT / 2;
  const title = 'Még senki nem gyűjtött pontot';
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fit = fitTextToWidth(ctx, title, { maxWidth: width - 80, baseSize: 34, minSize: 26, weight: 800, fontFamily: IMAGE_HEADING_FONT });
  ctx.font = fit.font;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(title, x + width / 2, midY - 22);
  ctx.font = `600 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText('Írj a szobákba vagy gyere voice-ba: így gyűlik a pont', x + width / 2, midY + 28);
  ctx.restore();
}

// A kártya. rows: az oldal sorai ({ rank, userId, name, avatarUrl, decorations, points, status, tickets, missing });
// viewer: a parancs kiadójának állása ({ userId, rank, page, points, status, tickets, missing }) vagy null.
async function renderEventLeaderboardCard({
  prize,
  endTime,
  rows = [],
  page = 1,
  totalPages = 1,
  collectors = 0,
  entrants = 0,
  totalTickets = 0,
  waiting = 0,
  minPoints = 100,
  viewer = null,
  now = Date.now(),
}) {
  const contentX = CARD_PADDING;
  const contentWidth = CARD_WIDTH - CARD_PADDING * 2;
  const contentRight = contentX + contentWidth;
  const columns = rows.length > 4 ? 2 : 1;
  const listRows = Math.ceil(rows.length / columns);
  const listHeight = rows.length ? listRows * LIST_ROW_HEIGHT + Math.max(0, listRows - 1) * LIST_ROW_GAP : EMPTY_HEIGHT;
  const columnWidth = columns > 1 ? Math.floor((contentWidth - LIST_COLUMN_GAP) / 2) : contentWidth;
  const cardHeight = CARD_PADDING * 2 + HEADER_HEIGHT + SUMMARY_HEIGHT + listHeight + FOOTER_HEIGHT + SECTION_GAP * 3;

  const canvas = createCanvas(CARD_WIDTH, cardHeight);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, cardHeight, CARD_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, CARD_WIDTH, cardHeight);
  const warm = ctx.createRadialGradient(CARD_WIDTH * 0.86, 80, 20, CARD_WIDTH * 0.86, 80, 420);
  warm.addColorStop(0, 'rgba(255, 140, 50, 0.16)');
  warm.addColorStop(1, 'rgba(255, 140, 50, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);
  // Télen a közös téli-karácsonyi dísz (seasonDecor.js).
  drawSeasonDecor(ctx, CARD_WIDTH, cardHeight);

  let cursorY = CARD_PADDING;
  await drawEventHeader(ctx, contentX, cursorY, contentWidth, { prize, endTime, now, kicker: 'COMMUNITY EVENT · TOPLISTA' });
  cursorY += HEADER_HEIGHT + SECTION_GAP;

  drawSummary(ctx, contentX, cursorY, contentWidth, { entrants, totalTickets, collectors, waiting, minPoints });
  cursorY += SUMMARY_HEIGHT + SECTION_GAP;

  if (!rows.length) {
    drawEmpty(ctx, contentX, cursorY, contentWidth);
  } else {
    const urls = [...new Set(rows.map((row) => row.avatarUrl).filter(Boolean))];
    const avatars = new Map(await Promise.all(urls.map(async (url) => [url, await loadAvatarImage(url)])));
    const chipWidth = measureRankChipWidth(ctx, rows.map((row) => row.rank));
    rows.forEach((row, index) => {
      const column = columns > 1 ? index % columns : 0;
      const line = columns > 1 ? Math.floor(index / columns) : index;
      const rowX = contentX + column * (columnWidth + LIST_COLUMN_GAP);
      const rowWidth = column === columns - 1 ? contentRight - rowX : columnWidth;
      const rowY = cursorY + line * (LIST_ROW_HEIGHT + LIST_ROW_GAP);
      const entry = {
        rank: row.rank,
        userId: row.userId,
        name: row.name,
        avatarUrl: row.avatarUrl,
        decorations: row.decorations ?? null,
        valueText: formatNumber(row.points),
        valueLabel: 'pont',
        ...rowStyle(row),
      };
      drawRankedRow(ctx, entry, rowX, rowY, rowWidth, avatars.get(row.avatarUrl) ?? null, chipWidth);
      if (viewer && row.userId === viewer.userId) {
        ctx.save();
        drawRoundedRect(ctx, rowX + 1, rowY + 1, rowWidth - 2, LIST_ROW_HEIGHT - 2, LIST_ROW_RADIUS);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
    });
  }
  cursorY += listHeight + SECTION_GAP;

  drawFooter(ctx, contentX, cursorY, contentWidth, { viewer, page, totalPages });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderEventLeaderboardCard,
  rowStyle,
  viewerLine,
};
