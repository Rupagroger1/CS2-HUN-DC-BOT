// Az „utolsó hívás” kártyája (nyilvános kép, a tulajdonos kérése, 2026-11-07): a Community Event vége előtt azok a
// tagok, akiknek megvan a jelentkezéshez kellő pont, de még nincsenek bent a sorsolásban. A /event-toplista stílusában.
//
// Felépítés (1100 px széles, mert a Discord kb. 550 px szélesen mutatja):
// - Fejléc: a /event kártyájáé (kés, nyeremény, sorsolás ideje), „COMMUNITY EVENT · UTOLSÓ HÍVÁS” felirattal.
// - Felhívás: nagy narancs számmal, hány tagnak van meg a pontja úgy, hogy még nincs bent, mellette hogy mikor a
//   sorsolás („Holnap 17:56-kor sorsolás”) és a teendő.
// - Sorok: ezek a tagok a legtöbb ponttal kezdve (legfeljebb 20), két oszlopban, a toplista-helyezésükkel, a pontjukkal
//   és azzal, hány jegy járna nekik.
// - Lábléc: a teendő, és ha nem fér ki mindenki, hogy még hányan vannak.
const { createCanvas } = require('@napi-rs/canvas');
const { drawSeasonDecor } = require('./seasonDecor');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  drawRoundedRect,
  fillRoundedRect,
  drawGlowText,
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
} = require('./leaderboardCard');
const {
  drawEventHeader,
  drawPanel,
  HEADER_HEIGHT,
  GREEN,
} = require('./eventCard');

const CARD_WIDTH = 1100;
const CARD_PADDING = 28;
const CARD_RADIUS = 26;
const ALERT_HEIGHT = 160;
const FOOTER_HEIGHT = 88;
const SECTION_GAP = 16;
// Legfeljebb ennyi tag fér a képre (10 sor, két oszlopban); a többiek száma a láblécbe kerül.
const MAX_ROWS = 20;
const ATTENTION = '#ffa94d';
// A sorban a név mellett ennyi hely kell a ranghoz és az avatarhoz (a közös rangsor-sor méretei, leaderboardCard.js).
const ROW_LEFT = 16 + 14 + 60 + 14;
const ROW_RIGHT = 18 + 16;

const BUDAPEST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' });
const BUDAPEST_TIME = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });
const BUDAPEST_DATE = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' });

// Hány naptári nap van (budapesti idő szerint) most és a sorsolás között: 0 = ma, 1 = holnap.
function daysUntil(endTime, now = Date.now()) {
  const day = (ms) => Date.parse(`${BUDAPEST_DAY.format(new Date(ms))}T00:00:00Z`);
  return Math.round((day(endTime) - day(now)) / 86_400_000);
}

// „Holnap 17:56-kor sorsolás”, „Ma 17:56-kor sorsolás”, messzebb „Sorsolás: november 8. 17:56”.
function whenText(endTime, now = Date.now()) {
  if (endTime <= now) return 'A jelentkezés lezárult';
  const time = BUDAPEST_TIME.format(new Date(endTime));
  const days = daysUntil(endTime, now);
  if (days === 0) return `Ma ${time}-kor sorsolás`;
  if (days === 1) return `Holnap ${time}-kor sorsolás`;
  return `Sorsolás: ${BUDAPEST_DATE.format(new Date(endTime))} ${time}`;
}

// A sor alcíme: „Jelentkezhet! · 3 jegy”, ha kifér, különben csak „Jelentkezhet!”.
function rowEntry(ctx, row, rowWidth, chipWidth) {
  const valueText = formatNumber(row.points);
  ctx.save();
  ctx.font = `800 32px ${IMAGE_HEADING_FONT}`;
  const valueWidth = ctx.measureText(valueText).width;
  ctx.font = `600 22px ${IMAGE_FONT}`;
  const rightBlock = Math.max(valueWidth, ctx.measureText('pont').width);
  const maxWidth = rowWidth - ROW_LEFT - chipWidth - ROW_RIGHT - rightBlock;
  const long = `Jelentkezhet! · ${formatNumber(row.tickets)} jegy`;
  const subText = ctx.measureText(long).width <= maxWidth ? long : 'Jelentkezhet!';
  ctx.restore();
  return {
    rank: row.rank,
    userId: row.userId,
    name: row.name,
    avatarUrl: row.avatarUrl,
    decorations: row.decorations ?? null,
    valueText,
    valueLabel: 'pont',
    subText,
    subColor: ATTENTION,
    valueColor: ATTENTION,
  };
}

function drawAlert(ctx, x, y, width, { waiting, minPoints, endTime, now }) {
  const height = ALERT_HEIGHT;
  const hot = waiting > 0;
  drawPanel(ctx, x, y, width, height, 22);
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 22);
  ctx.clip();
  const glow = ctx.createLinearGradient(x, 0, x + width, 0);
  glow.addColorStop(0, hot ? 'rgba(255, 140, 50, 0.26)' : 'rgba(34, 197, 94, 0.20)');
  glow.addColorStop(0.55, hot ? 'rgba(255, 140, 50, 0.08)' : 'rgba(34, 197, 94, 0.05)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, width, height);
  ctx.restore();
  // Narancs keret: ez a kártya lényege, ide nézzen először a szem.
  ctx.save();
  drawRoundedRect(ctx, x + 1, y + 1, width - 2, height - 2, 22);
  ctx.strokeStyle = hot ? 'rgba(255, 169, 77, 0.55)' : 'rgba(134, 239, 172, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Balra a jelvény: a szám nagyban, alatta „TAG”.
  const badgeX = x + 20;
  const badgeY = y + 20;
  const badgeW = 176;
  const badgeH = height - 40;
  const fill = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeW, badgeY + badgeH);
  fill.addColorStop(0, hot ? 'rgba(255, 150, 60, 0.34)' : 'rgba(34, 197, 94, 0.26)');
  fill.addColorStop(1, hot ? 'rgba(255, 100, 30, 0.12)' : 'rgba(34, 197, 94, 0.08)');
  fillRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 20, fill, hot ? 'rgba(255, 190, 120, 0.55)' : 'rgba(134, 239, 172, 0.45)');
  const count = formatNumber(waiting);
  const countFit = fitTextToWidth(ctx, count, { maxWidth: badgeW - 24, baseSize: 76, minSize: 40, weight: 800, fontFamily: IMAGE_HEADING_FONT });
  drawGlowText(ctx, count, badgeX + badgeW / 2, badgeY + 50, {
    font: countFit.font,
    fillStyle: hot ? ATTENTION : GREEN,
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    glowColor: hot ? 'rgba(255, 150, 60, 0.45)' : 'rgba(34, 197, 94, 0.35)',
    glowBlur: 12,
    align: 'center',
    baseline: 'middle',
  });
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 20px ${IMAGE_HEADING_FONT}`;
  ctx.letterSpacing = '4px';
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText('TAG', badgeX + badgeW / 2 + 2, badgeY + badgeH - 22);
  ctx.restore();

  // Jobbra a szöveg: mi a helyzet, mikor a sorsolás, mi a teendő.
  const textX = badgeX + badgeW + 26;
  const maxWidth = x + width - 28 - textX;
  const label = hot ? 'MEGVAN A PONTJA, DE MÉG NINCS BENT A SORSOLÁSBAN' : 'MINDENKI BENT VAN, AKINEK MEGVAN A PONTJA';
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 19px ${IMAGE_FONT}`;
  ctx.letterSpacing = '1.5px';
  ctx.fillStyle = hot ? ATTENTION : GREEN;
  ctx.fillText(truncateToWidth(ctx, label, maxWidth), textX, y + 40);
  ctx.restore();

  const when = endTime <= now ? 'A jelentkezés lezárult' : `${whenText(endTime, now)} – ${hot ? 'jelentkezz most!' : 'gyűjts tovább!'}`;
  const whenFit = fitTextToWidth(ctx, when, { maxWidth, baseSize: 38, minSize: 28, weight: 800, fontFamily: IMAGE_HEADING_FONT });
  drawGlowText(ctx, truncateToWidth(ctx, when, maxWidth, { font: whenFit.font }), textX, y + 84, {
    font: whenFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    align: 'left',
    baseline: 'middle',
  });

  const hint = hot
    ? `Egy kattintás: a „Jelentkezés / állásom” gomb · ${formatNumber(minPoints)} ponttól`
    : `${formatNumber(minPoints)} ponttól lehet jelentkezni · Saját állásod: /event`;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 21px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, hint, maxWidth), textX, y + 124);
  ctx.restore();
}

function drawFooter(ctx, x, y, width, { hidden }) {
  drawPanel(ctx, x, y, width, FOOTER_HEIGHT, 20);
  const midY = y + FOOTER_HEIGHT / 2;
  ctx.save();
  ctx.textBaseline = 'middle';
  let rightWidth = 0;
  if (hidden > 0) {
    const more = `+${formatNumber(hidden)} további tag`;
    ctx.textAlign = 'right';
    ctx.font = `800 24px ${IMAGE_HEADING_FONT}`;
    ctx.fillStyle = ATTENTION;
    ctx.fillText(more, x + width - 28, midY);
    rightWidth = ctx.measureText(more).width + 24;
  }
  const leftMax = width - 56 - rightWidth;
  ctx.textAlign = 'left';
  ctx.font = `700 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(truncateToWidth(ctx, 'Jelentkezés: a lenti „Jelentkezés / állásom” gombbal', leftMax), x + 28, midY - 14);
  ctx.font = `600 19px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  const long = 'Ha már bent vagy, nincs teendőd · Állásod: /event · Toplista: /event-toplista';
  const hint = ctx.measureText(long).width <= leftMax ? long : 'Ha már bent vagy, nincs teendőd · Állásod: /event';
  ctx.fillText(truncateToWidth(ctx, hint, leftMax), x + 28, midY + 18);
  ctx.restore();
}

// A kártya. rows: a még nem jelentkezett, de jogosult tagok a legtöbb ponttal kezdve
// ({ rank, userId, name, avatarUrl, decorations, points, tickets }); waiting: hányan vannak összesen (a képen legfeljebb 20).
async function renderEventLastCallCard({
  prize,
  endTime,
  rows = [],
  waiting = rows.length,
  minPoints = 100,
  now = Date.now(),
}) {
  const shown = rows.slice(0, MAX_ROWS);
  const hidden = Math.max(0, waiting - shown.length);
  const contentX = CARD_PADDING;
  const contentWidth = CARD_WIDTH - CARD_PADDING * 2;
  const contentRight = contentX + contentWidth;
  const columns = shown.length > 4 ? 2 : 1;
  const listRows = Math.ceil(shown.length / columns);
  const listHeight = shown.length ? listRows * LIST_ROW_HEIGHT + Math.max(0, listRows - 1) * LIST_ROW_GAP : 0;
  const columnWidth = columns > 1 ? Math.floor((contentWidth - LIST_COLUMN_GAP) / 2) : contentWidth;
  const cardHeight = CARD_PADDING * 2 + HEADER_HEIGHT + ALERT_HEIGHT + FOOTER_HEIGHT
    + (shown.length ? listHeight + SECTION_GAP : 0) + SECTION_GAP * 2;

  const canvas = createCanvas(CARD_WIDTH, cardHeight);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, cardHeight, CARD_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, CARD_WIDTH, cardHeight);
  const warm = ctx.createRadialGradient(CARD_WIDTH * 0.2, 260, 20, CARD_WIDTH * 0.2, 260, 520);
  warm.addColorStop(0, 'rgba(255, 140, 50, 0.14)');
  warm.addColorStop(1, 'rgba(255, 140, 50, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);
  // Télen a közös téli-karácsonyi dísz (seasonDecor.js).
  drawSeasonDecor(ctx, CARD_WIDTH, cardHeight);

  let cursorY = CARD_PADDING;
  await drawEventHeader(ctx, contentX, cursorY, contentWidth, { prize, endTime, now, kicker: 'COMMUNITY EVENT · UTOLSÓ HÍVÁS' });
  cursorY += HEADER_HEIGHT + SECTION_GAP;

  drawAlert(ctx, contentX, cursorY, contentWidth, { waiting, minPoints, endTime, now });
  cursorY += ALERT_HEIGHT + SECTION_GAP;

  if (shown.length) {
    const urls = [...new Set(shown.map((row) => row.avatarUrl).filter(Boolean))];
    const avatars = new Map(await Promise.all(urls.map(async (url) => [url, await loadAvatarImage(url)])));
    const chipWidth = measureRankChipWidth(ctx, shown.map((row) => row.rank));
    shown.forEach((row, index) => {
      const column = columns > 1 ? index % columns : 0;
      const line = columns > 1 ? Math.floor(index / columns) : index;
      const rowX = contentX + column * (columnWidth + LIST_COLUMN_GAP);
      const rowWidth = column === columns - 1 ? contentRight - rowX : columnWidth;
      const rowY = cursorY + line * (LIST_ROW_HEIGHT + LIST_ROW_GAP);
      drawRankedRow(ctx, rowEntry(ctx, row, rowWidth, chipWidth), rowX, rowY, rowWidth, avatars.get(row.avatarUrl) ?? null, chipWidth);
    });
    cursorY += listHeight + SECTION_GAP;
  }

  drawFooter(ctx, contentX, cursorY, contentWidth, { hidden });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  MAX_ROWS,
  daysUntil,
  whenText,
  renderEventLastCallCard,
};
