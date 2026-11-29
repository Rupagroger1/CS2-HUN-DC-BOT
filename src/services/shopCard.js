// A /bolt képei (a tulajdonos kérése, 2026-11-29: „valami nagyon profi”), a toplista képi családján (flatCard.js: közös
// háttér, üvegpanelek, derengő cím), 1100 px szélesen (a Discord kb. a felét mutatja):
//   - renderStorefrontCard: a kirakat – a napi ajánlat három tétele képpel, áthúzott régi és akciós árral, a kedvezmény
//     címkéjével, fent az egyenleg, lent az ajánlat lejárta;
//   - renderReceiptCard: a vásárlási nyugta – a tétel képe, ár (akciónál a megtakarítással), az új egyenleg, időpont és a
//     vásárlás azonosítója.
// A tételek képe (téma: minta-rangkártya, dísz: avatar-előnézet) PNG-pufferként jön a hívótól; ha nincs, a helyén a tétel
// fajtájának nagy felirata áll (pl. a boosterek hatása: „+50% XP”). Emojit a képre nem rajzolunk (a szerveren nincs hozzá betű).
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { drawRoundedRect, fillRoundedRect, drawCardHeader } = require('./leaderboardCard');
const {
  COLORS: BASE_COLORS,
  ensureFont,
  drawText,
  fitSize,
  centeredBaseline,
  drawBackground,
  drawPanel,
  drawHorizontalDivider,
} = require('./flatCard');

const WIDTH = 1100;
const PAD = 24;
const GAP = 16;
const OUTER_RADIUS = 26;
const HEADER_HEIGHT = 72;

const COLORS = {
  ...BASE_COLORS,
  gold: '#f2c14e',
  deal: '#ff6b6b',
  dealText: '#ffffff',
  well: '#0f1a2e',
  struck: '#c3cde0',
};

// A fajták felirata és színe a csempéken.
const KIND_STYLE = {
  theme: { label: 'KÁRTYATÉMA', color: '#8fb8ff' },
  avatar: { label: 'AVATAR-DÍSZ', color: '#c89bff' },
  effect: { label: 'BOOSTER', color: '#7ee0b0' },
};

const NUMBER = new Intl.NumberFormat('hu-HU');
const formatCredits = (value) => `${NUMBER.format(Math.max(0, Math.round(Number(value) || 0)))} kredit`;

async function toImage(buffer) {
  if (!buffer) return null;
  try {
    return await loadImage(buffer);
  } catch {
    return null;
  }
}

function drawImageContain(ctx, image, centerX, centerY, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.save();
  drawRoundedRect(ctx, centerX - width / 2, centerY - height / 2, width, height, 12);
  ctx.clip();
  ctx.drawImage(image, centerX - width / 2, centerY - height / 2, width, height);
  ctx.restore();
}

// A kép helye: a tétel képe, vagy (booster, hiányzó kép) a fajta színével a nagy felirat (pl. „+50% XP”).
function drawItemVisual(ctx, item, image, x, y, width, height) {
  fillRoundedRect(ctx, x, y, width, height, 14, COLORS.well);
  if (image) {
    drawImageContain(ctx, image, x + width / 2, y + height / 2, width - 16, height - 16);
    return;
  }
  const style = KIND_STYLE[item.kind] ?? KIND_STYLE.effect;
  const text = item.visualText || style.label;
  const size = fitSize(ctx, text, width - 40, 44, 24, 800);
  drawText(ctx, text, x + width / 2, centeredBaseline(y + height / 2, size), { size, weight: 800, color: style.color, align: 'center' });
}

// Áthúzott szöveg (a régi ár).
function drawStruck(ctx, text, x, baseline, { size, align = 'left' }) {
  const width = drawText(ctx, text, x, baseline, { size, weight: 600, color: COLORS.struck, align });
  const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  ctx.save();
  ctx.strokeStyle = COLORS.deal;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(left - 2, baseline - size * 0.34);
  ctx.lineTo(left + width + 2, baseline - size * 0.34);
  ctx.stroke();
  ctx.restore();
  return width;
}

// A kedvezmény címkéje (pl. „−25%”) a csempe jobb felső sarkában.
function drawDealBadge(ctx, percent, right, top) {
  const text = `-${percent}%`;
  const size = 26;
  ctx.save();
  ctx.font = `800 ${size}px "Inter", "DejaVu Sans", sans-serif`;
  const width = Math.round(ctx.measureText(text).width) + 28;
  ctx.restore();
  fillRoundedRect(ctx, right - width, top, width, 42, 21, COLORS.deal);
  drawText(ctx, text, right - width / 2, centeredBaseline(top + 21, size), { size, weight: 800, color: COLORS.dealText, align: 'center' });
}

// --- Kirakat ---

const TILE_HEIGHT = 380;
const FOOTER_HEIGHT = 56;
const STOREFRONT_HEIGHT = PAD + HEADER_HEIGHT + GAP + TILE_HEIGHT + GAP + FOOTER_HEIGHT + PAD;

function drawDealTile(ctx, deal, image, x, y, width) {
  drawPanel(ctx, x, y, width, TILE_HEIGHT);
  const inner = x + 20;
  const innerWidth = width - 40;
  const style = KIND_STYLE[deal.kind] ?? KIND_STYLE.effect;
  drawText(ctx, style.label, inner, y + 44, { size: 22, weight: 700, color: style.color, maxWidth: innerWidth - 110 });
  if (deal.percent > 0) drawDealBadge(ctx, deal.percent, x + width - 18, y + 16);

  const visualTop = y + 66;
  const visualHeight = 168;
  drawItemVisual(ctx, deal, image, inner, visualTop, innerWidth, visualHeight);

  const nameTop = visualTop + visualHeight + 46;
  const nameSize = fitSize(ctx, deal.name, innerWidth, 30, 22, 700);
  drawText(ctx, deal.name, inner, nameTop, { size: nameSize, weight: 700, color: COLORS.text, maxWidth: innerWidth });
  if (deal.subtitle) drawText(ctx, deal.subtitle, inner, nameTop + 32, { size: 22, weight: 500, color: COLORS.secondary, maxWidth: innerWidth });

  const priceBaseline = y + TILE_HEIGHT - 26;
  if (deal.owned) {
    // Már megvett tétel: ár helyett a jelzés (a dísz és a téma egyszer vehető meg).
    drawText(ctx, 'Már a tiéd', inner, priceBaseline, { size: 30, weight: 800, color: '#7ee0b0', maxWidth: innerWidth });
  } else if (deal.percent > 0 && deal.basePrice > deal.price) {
    const oldWidth = drawStruck(ctx, NUMBER.format(deal.basePrice), inner, priceBaseline, { size: 24 });
    drawText(ctx, formatCredits(deal.price), inner + oldWidth + 14, priceBaseline, { size: 30, weight: 800, color: COLORS.gold, maxWidth: innerWidth - oldWidth - 14 });
  } else {
    drawText(ctx, formatCredits(deal.price), inner, priceBaseline, { size: 30, weight: 800, color: COLORS.gold, maxWidth: innerWidth });
  }
}

// data: { balance, deals: [{ kind, name, subtitle?, basePrice, price, percent, image (PNG puffer)?, visualText?, owned? }],
//         resetText } – a resetText pl. „Az ajánlat éjfélkor frissül · még 5 óra 12 perc”.
async function renderStorefrontCard(data) {
  ensureFont();
  const canvas = createCanvas(WIDTH, STOREFRONT_HEIGHT);
  const ctx = canvas.getContext('2d');
  const contentWidth = WIDTH - PAD * 2;
  const deals = (data.deals ?? []).slice(0, 3);
  const images = await Promise.all(deals.map((deal) => toImage(deal.image)));

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, STOREFRONT_HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, STOREFRONT_HEIGHT);

  let cursorY = PAD;
  drawCardHeader(ctx, {
    title: 'Napi ajánlat',
    leftLabel: 'CS2 HUN BOLT',
    rightLabel: `Egyenleg: ${formatCredits(data.balance)}`,
    contentX: PAD,
    contentWidth,
    midY: cursorY + HEADER_HEIGHT / 2,
    baseSize: 46,
    minSize: 30,
  });
  cursorY += HEADER_HEIGHT + GAP;

  const columns = Math.max(1, deals.length);
  const tileWidth = Math.floor((contentWidth - GAP * (columns - 1)) / columns);
  deals.forEach((deal, index) => {
    drawDealTile(ctx, deal, images[index], PAD + index * (tileWidth + GAP), cursorY, tileWidth);
  });
  cursorY += TILE_HEIGHT + GAP;

  drawPanel(ctx, PAD, cursorY, contentWidth, FOOTER_HEIGHT);
  drawText(ctx, data.resetText ?? '', WIDTH / 2, centeredBaseline(cursorY + FOOTER_HEIGHT / 2, 22), {
    size: 22, weight: 600, color: COLORS.secondary, align: 'center', maxWidth: contentWidth - 40,
  });
  ctx.restore();
  return canvas.encode('png');
}

// --- Nyugta ---

const RECEIPT_BODY_HEIGHT = 300;
const RECEIPT_HEIGHT = PAD + HEADER_HEIGHT + GAP + RECEIPT_BODY_HEIGHT + PAD;

function receiptRows(data) {
  const rows = [['Tétel', data.name], ['Fajta', (KIND_STYLE[data.kind] ?? KIND_STYLE.effect).label.toLowerCase()]];
  if (data.percent > 0 && data.basePrice > data.pricePaid) {
    rows.push(['Ár', `${formatCredits(data.pricePaid)} (-${data.percent}%)`]);
    rows.push(['Megtakarítás', formatCredits(data.basePrice - data.pricePaid)]);
  } else {
    rows.push(['Ár', formatCredits(data.pricePaid)]);
  }
  if (data.extraLine) rows.push(data.extraLine);
  rows.push(['Új egyenleg', formatCredits(data.balanceAfter)]);
  return rows;
}

// data: { kind, name, image?, visualText?, pricePaid, basePrice, percent, balanceAfter, purchasedAtText, purchaseId,
//         extraLine?: [címke, érték] (pl. a booster lejárta) }
async function renderReceiptCard(data) {
  ensureFont();
  const canvas = createCanvas(WIDTH, RECEIPT_HEIGHT);
  const ctx = canvas.getContext('2d');
  const contentWidth = WIDTH - PAD * 2;
  const image = await toImage(data.image);

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, RECEIPT_HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, RECEIPT_HEIGHT);

  let cursorY = PAD;
  drawCardHeader(ctx, {
    title: 'Sikeres vásárlás',
    leftLabel: 'NYUGTA',
    rightLabel: data.purchaseId ? `#${data.purchaseId}` : null,
    contentX: PAD,
    contentWidth,
    midY: cursorY + HEADER_HEIGHT / 2,
    baseSize: 46,
    minSize: 30,
  });
  cursorY += HEADER_HEIGHT + GAP;

  drawPanel(ctx, PAD, cursorY, contentWidth, RECEIPT_BODY_HEIGHT);
  const visualWidth = 400;
  drawItemVisual(ctx, data, image, PAD + 20, cursorY + 20, visualWidth, RECEIPT_BODY_HEIGHT - 40);

  const left = PAD + 20 + visualWidth + 32;
  const right = PAD + contentWidth - 24;
  const rows = receiptRows(data);
  const rowHeight = Math.min(48, Math.floor((RECEIPT_BODY_HEIGHT - 70) / rows.length));
  let rowY = cursorY + 46;
  rows.forEach(([label, value], index) => {
    drawText(ctx, label, left, rowY, { size: 22, weight: 600, color: COLORS.secondary });
    const highlight = label === 'Új egyenleg' || label === 'Megtakarítás';
    drawText(ctx, value, right, rowY, {
      size: 24, weight: 700, color: highlight ? COLORS.gold : COLORS.text, align: 'right', maxWidth: right - left - 170,
    });
    if (index < rows.length - 1) drawHorizontalDivider(ctx, left, right, rowY + rowHeight / 2 - 4);
    rowY += rowHeight;
  });
  if (data.purchasedAtText) {
    drawText(ctx, data.purchasedAtText, right, cursorY + RECEIPT_BODY_HEIGHT - 22, { size: 22, weight: 500, color: COLORS.secondary, align: 'right' });
  }
  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  KIND_STYLE,
  renderReceiptCard,
  renderStorefrontCard,
};
