// A /szerver-info kártyája: egyetlen kép, a parancs nem ír mellé szöveget.
// Felülről lefelé: a szerver bannere teljes szélességben, ráérő kerek ikonnal · név és leírás ·
// négy fő szám (tagok, online, voice, heti üzenetek) · kétoszlopos adatlap. Ugyanaz a képi család, mint a toplistán
// és a /aktivitás kártyáján (flatCard.js); 1100 px széles, a Discord kb. a felét mutatja.
const { createCanvas } = require('@napi-rs/canvas');
const { drawRoundedRect, drawCirclePath, drawAvatar } = require('./leaderboardCard');
const { drawSeasonDecor, drawSantaHat } = require('./seasonDecor');
const {
  COLORS: BASE_COLORS,
  ensureFont,
  measureText,
  drawText,
  fitSize,
  wrapText,
  drawBackground,
  drawPanel,
  drawVerticalDivider,
  drawHorizontalDivider,
} = require('./flatCard');

const WIDTH = 1100;
const PAD = 24;
const GAP = 12;
const OUTER_RADIUS = 26;
const BANNER_HEIGHT = 208;
const ICON_SIZE = 136;
const ICON_RING = 7;
const KPI_HEIGHT = 128;
const FACT_ROW_HEIGHT = 50;
const FACTS_PAD_Y = 10;

const COLORS = {
  ...BASE_COLORS,
  live: '#3ba55d',
  up: '#4ade80',
  down: '#f87171',
};

// Kép „cover” illesztéssel: kitölti a dobozt, a függőleges fókusz (0 = teteje, 1 = alja) dönti el a vágást.
function drawImageCover(ctx, image, x, y, width, height, focusY = 0.5) {
  const scale = Math.max(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) * focusY, drawWidth, drawHeight);
}

// --- Fejléc: banner, ikon, név, leírás ---

// A banner egy külön vásznon, alul átlátszóvá halványítva: így a kártya hátterébe olvad (bármilyen is az), és a kártya
// egy darabnak hat. Banner nélkül egy halvány jégkék–lila derengés kerül a helyére.
function drawBanner(ctx, image, focusY) {
  const layer = createCanvas(WIDTH, BANNER_HEIGHT);
  const layerCtx = layer.getContext('2d');
  if (image) {
    drawImageCover(layerCtx, image, 0, 0, WIDTH, BANNER_HEIGHT, focusY);
  } else {
    const fallback = layerCtx.createLinearGradient(0, 0, WIDTH, BANNER_HEIGHT);
    fallback.addColorStop(0, 'rgba(70, 120, 200, 0.34)');
    fallback.addColorStop(1, 'rgba(130, 80, 200, 0.30)');
    layerCtx.fillStyle = fallback;
    layerCtx.fillRect(0, 0, WIDTH, BANNER_HEIGHT);
  }
  layerCtx.globalCompositeOperation = 'destination-in';
  const fade = layerCtx.createLinearGradient(0, 0, 0, BANNER_HEIGHT);
  fade.addColorStop(0, 'rgba(0, 0, 0, 1)');
  fade.addColorStop(0.45, 'rgba(0, 0, 0, 0.92)');
  fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
  layerCtx.fillStyle = fade;
  layerCtx.fillRect(0, 0, WIDTH, BANNER_HEIGHT);
  ctx.drawImage(layer, 0, 0);
}

function drawServerIcon(ctx, centerX, centerY, image, name) {
  ctx.save();
  ctx.shadowColor = 'rgba(4, 8, 18, 0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  drawCirclePath(ctx, centerX, centerY, ICON_SIZE / 2 + ICON_RING);
  ctx.fillStyle = COLORS.well;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(172, 206, 255, 0.22)';
  ctx.stroke();
  ctx.restore();

  const left = centerX - ICON_SIZE / 2;
  const top = centerY - ICON_SIZE / 2;
  if (!image) {
    drawAvatar(ctx, left, top, ICON_SIZE, null, name, name);
    return;
  }
  ctx.save();
  drawCirclePath(ctx, centerX, centerY, ICON_SIZE / 2);
  ctx.clip();
  ctx.drawImage(image, left, top, ICON_SIZE, ICON_SIZE);
  ctx.restore();
}

// A név és a leírás; a visszatérési érték az utolsó sor alja.
function drawIdentity(ctx, data, x, top) {
  const maxWidth = WIDTH - PAD - x;
  const nameSize = fitSize(ctx, data.name, maxWidth, 42, 30, 800);
  const nameBaseline = top + 46;
  drawText(ctx, data.name, x, nameBaseline, { size: nameSize, weight: 800, maxWidth });

  const lines = data.description ? wrapText(ctx, data.description, maxWidth, 2, 24, 500) : [];
  lines.forEach((line, index) => {
    drawText(ctx, line, x, nameBaseline + 38 + index * 32, { size: 24, weight: 500, color: COLORS.secondary });
  });
  return nameBaseline + (lines.length ? 38 + (lines.length - 1) * 32 : 0) + 10;
}

// --- Fő számok ---

function drawKpiRow(ctx, kpis, x, y, width) {
  drawPanel(ctx, x, y, width, KPI_HEIGHT);
  const cellWidth = width / kpis.length;
  kpis.forEach((kpi, index) => {
    const cellX = x + index * cellWidth;
    if (index > 0) drawVerticalDivider(ctx, cellX, y + 20, y + KPI_HEIGHT - 20);
    const left = cellX + 24;
    const innerWidth = cellWidth - 42;

    const labelBaseline = y + 36;
    let labelX = left;
    if (kpi.live) {
      ctx.save();
      drawCirclePath(ctx, left + 5, labelBaseline - 8, 5);
      ctx.fillStyle = COLORS.live;
      ctx.fill();
      ctx.restore();
      labelX += 18;
    }
    drawText(ctx, kpi.label, labelX, labelBaseline, {
      size: 22,
      weight: 600,
      color: COLORS.secondary,
      maxWidth: innerWidth - (labelX - left),
    });

    const valueSize = fitSize(ctx, kpi.value, innerWidth, 46, 32, 750);
    drawText(ctx, kpi.value, left - 1, y + 83, { size: valueSize, weight: 750, maxWidth: innerWidth });

    // Az alsor elején opcionális színes rész (pl. „+48” zölden), utána szürke szöveg.
    let subX = left;
    if (kpi.subLead) {
      const color = kpi.subLead.direction > 0 ? COLORS.up : kpi.subLead.direction < 0 ? COLORS.down : COLORS.secondary;
      subX += drawText(ctx, kpi.subLead.text, subX, y + 110, { size: 22, weight: 700, color }) + 7;
    }
    drawText(ctx, kpi.sub, subX, y + 110, { size: 22, weight: 500, color: COLORS.muted, maxWidth: innerWidth - (subX - left) });
  });
}

// --- Adatlap: két oszlop, soronként címke balra, érték jobbra ---

function drawFactRow(ctx, fact, left, right, midY) {
  const baseline = Math.round(midY + 8);
  let valueRight = right;
  if (fact.note) {
    const noteWidth = drawText(ctx, fact.note, right, baseline, { size: 22, weight: 500, color: COLORS.muted, align: 'right' });
    const dotWidth = drawText(ctx, '·', right - noteWidth - 10, baseline, { size: 22, weight: 700, color: COLORS.muted, align: 'right' });
    valueRight = right - noteWidth - 10 - dotWidth - 10;
  }
  const labelWidth = measureText(ctx, fact.label, 22, 500);
  drawText(ctx, fact.label, left, baseline, { size: 22, weight: 500, color: COLORS.secondary });
  drawText(ctx, fact.value, valueRight, baseline, {
    size: 24,
    weight: 600,
    align: 'right',
    maxWidth: Math.max(60, valueRight - left - labelWidth - 24),
  });
}

function drawFacts(ctx, columns, x, y, width, rowCount) {
  const height = rowCount * FACT_ROW_HEIGHT + FACTS_PAD_Y * 2;
  drawPanel(ctx, x, y, width, height);
  const columnWidth = width / columns.length;
  columns.forEach((facts, columnIndex) => {
    const columnX = x + columnIndex * columnWidth;
    if (columnIndex > 0) drawVerticalDivider(ctx, columnX, y + 18, y + height - 18);
    const left = columnX + 24;
    const right = columnX + columnWidth - 24;
    facts.forEach((fact, rowIndex) => {
      const rowTop = y + FACTS_PAD_Y + rowIndex * FACT_ROW_HEIGHT;
      if (rowIndex > 0) drawHorizontalDivider(ctx, left, right, rowTop);
      drawFactRow(ctx, fact, left, right, rowTop + FACT_ROW_HEIGHT / 2);
    });
  });
  return height;
}

async function renderServerInfoCard(data) {
  ensureFont();
  const rowCount = Math.max(1, ...data.facts.map((column) => column.length));
  const scratch = createCanvas(10, 10).getContext('2d');

  // A magasság a leírás sorainak számától függ, ezért előbb kiszámoljuk.
  const iconCenterX = PAD + 4 + ICON_SIZE / 2;
  const iconCenterY = BANNER_HEIGHT;
  const textX = iconCenterX + ICON_SIZE / 2 + ICON_RING + 24;
  const descriptionLines = data.description ? wrapText(scratch, data.description, WIDTH - PAD - textX, 2, 24, 500).length : 0;
  const identityBottom = Math.max(
    iconCenterY + ICON_SIZE / 2 + ICON_RING,
    BANNER_HEIGHT + 46 + (descriptionLines ? 38 + (descriptionLines - 1) * 32 : 0) + 10,
  );
  const kpiY = identityBottom + 18;
  const factsY = kpiY + KPI_HEIGHT + GAP;
  const height = factsY + rowCount * FACT_ROW_HEIGHT + FACTS_PAD_Y * 2 + PAD;

  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, height, { decor: false });
  drawBanner(ctx, data.bannerImage, data.bannerFocusY);
  // Télen a téli-karácsonyi dísz a banner fölé kerül (a fényfüzér a kártya tetején, a pelyhek a banneren is), az ikon
  // pedig mikulássapkát kap, mint a weboldal logója.
  const season = drawSeasonDecor(ctx, WIDTH, height);
  drawServerIcon(ctx, iconCenterX, iconCenterY, data.iconImage, data.name);
  if (season) drawSantaHat(ctx, iconCenterX - ICON_SIZE * 0.2, iconCenterY - ICON_SIZE * 0.36, ICON_SIZE * 0.72, -0.4);
  drawIdentity(ctx, data, textX, BANNER_HEIGHT);
  drawKpiRow(ctx, data.kpis, PAD, kpiY, WIDTH - PAD * 2);
  drawFacts(ctx, data.facts, PAD, factsY, WIDTH - PAD * 2, rowCount);
  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderServerInfoCard,
};
