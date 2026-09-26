// Közös kártya-elemek (panel, mutató-csempe, vonalas ikonok, változás-chip) a /aktivitás és a
// /szerver-info kártyájához; a rangsor-kártyák alapelemei a leaderboardCard.js-ben vannak.
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  fitTextToWidth,
  truncateToWidth,
  formatNumber,
} = require('./leaderboardCard');

const PANEL_RADIUS = 20;
// Discord ~50%-ra kicsinyít: a csempe betűi 22–46 px-esek, hogy a képernyőn is olvashatók legyenek.
const TILE_HEIGHT = 150;
const UP_COLORS = { fill: 'rgba(52, 211, 153, 0.15)', stroke: 'rgba(110, 231, 183, 0.32)', text: '#8af0c6' };
const DOWN_COLORS = { fill: 'rgba(248, 113, 113, 0.15)', stroke: 'rgba(252, 165, 165, 0.32)', text: '#fdb4b4' };
const FLAT_COLORS = { fill: 'rgba(148, 163, 184, 0.14)', stroke: 'rgba(203, 213, 225, 0.26)', text: '#d6deeb' };
const MINUS = '−';

function formatSigned(value, suffix = '') {
  if (value > 0) return `+${formatNumber(value)}${suffix}`;
  if (value < 0) return `${MINUS}${formatNumber(Math.abs(value))}${suffix}`;
  return `±0${suffix}`;
}

function drawPanel(ctx, x, y, width, height) {
  ctx.save();
  ctx.shadowColor = 'rgba(6, 10, 26, 0.22)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  fillRoundedRect(ctx, x, y, width, height, PANEL_RADIUS, IMAGE_ROW_FILL, IMAGE_ROW_STROKE);
  ctx.restore();
  const gloss = ctx.createLinearGradient(x, y, x, y + Math.min(height, 120));
  gloss.addColorStop(0, 'rgba(255,255,255,0.05)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, height, PANEL_RADIUS, gloss);
}

function drawPanelTitle(ctx, text, x, y, size = 26) {
  ctx.save();
  ctx.font = `800 ${size}px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawMutedText(ctx, text, x, y, { align = 'left', size = 14, weight = 600, maxWidth = null } = {}) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(maxWidth ? truncateToWidth(ctx, text, maxWidth) : text, x, y);
  ctx.restore();
}

// --- Ikonok (vonalas, a színes körön belül) ---

function withIconStroke(ctx, fn) {
  ctx.save();
  ctx.strokeStyle = '#f4f8ff';
  ctx.fillStyle = '#f4f8ff';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  fn();
  ctx.restore();
}

function drawChatIcon(ctx, cx, cy) {
  withIconStroke(ctx, () => {
    drawRoundedRect(ctx, cx - 10, cy - 8, 20, 14, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy + 6);
    ctx.lineTo(cx - 7, cy + 11);
    ctx.lineTo(cx + 1, cy + 6);
    ctx.stroke();
  });
}

function drawMicIcon(ctx, cx, cy) {
  withIconStroke(ctx, () => {
    drawRoundedRect(ctx, cx - 4, cy - 11, 8, 14, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 1, 8, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy + 7);
    ctx.lineTo(cx, cy + 11);
    ctx.moveTo(cx - 4, cy + 11);
    ctx.lineTo(cx + 4, cy + 11);
    ctx.stroke();
  });
}

function drawClockIcon(ctx, cx, cy) {
  withIconStroke(ctx, () => {
    drawCirclePath(ctx, cx, cy, 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + 5, cy + 3);
    ctx.stroke();
  });
}

function drawMembersIcon(ctx, cx, cy) {
  withIconStroke(ctx, () => {
    drawCirclePath(ctx, cx - 3, cy - 5, 4.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - 3, cy + 10, 8, 1.1 * Math.PI, 1.9 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 7, cy - 1.5);
    ctx.lineTo(cx + 7, cy + 6.5);
    ctx.moveTo(cx + 3, cy + 2.5);
    ctx.lineTo(cx + 11, cy + 2.5);
    ctx.stroke();
  });
}

function drawIconBadge(ctx, cx, cy, color, drawIcon, scale = 1) {
  ctx.save();
  ctx.shadowColor = 'rgba(5, 10, 20, 0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  drawCirclePath(ctx, cx, cy, 20 * scale);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  // Az ikonok 40 px-es körre vannak rajzolva; nagyobb jelvénynél arányosan nagyítjuk őket.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  drawIcon(ctx, 0, 0);
  ctx.restore();
}

// --- Mutató-csempe ---

function drawDeltaChip(ctx, rightX, midY, delta) {
  if (!delta) return;
  const colors = delta.direction > 0 ? UP_COLORS : delta.direction < 0 ? DOWN_COLORS : FLAT_COLORS;
  ctx.save();
  ctx.font = `800 20px ${IMAGE_FONT}`;
  const textWidth = ctx.measureText(delta.text).width;
  const arrowWidth = delta.direction ? 14 : 0;
  const width = Math.round(textWidth + arrowWidth + 26);
  const height = 34;
  const x = rightX - width;
  fillRoundedRect(ctx, x, midY - height / 2, width, height, height / 2, colors.fill, colors.stroke);
  let textX = x + 11;
  if (delta.direction) {
    ctx.beginPath();
    if (delta.direction > 0) {
      ctx.moveTo(textX, midY + 4.5);
      ctx.lineTo(textX + 5.5, midY - 4.5);
      ctx.lineTo(textX + 11, midY + 4.5);
    } else {
      ctx.moveTo(textX, midY - 4.5);
      ctx.lineTo(textX + 5.5, midY + 4.5);
      ctx.lineTo(textX + 11, midY - 4.5);
    }
    ctx.closePath();
    ctx.fillStyle = colors.text;
    ctx.fill();
    textX += arrowWidth;
  }
  ctx.fillStyle = colors.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(delta.text, textX, midY + 0.5);
  ctx.restore();
}

function drawTile(ctx, x, y, width, tile) {
  drawPanel(ctx, x, y, width, TILE_HEIGHT);
  const iconCx = x + 42;
  const iconCy = y + 42;
  drawIconBadge(ctx, iconCx, iconCy, tile.color, tile.icon, 1.15);
  // A változás-chipnek csak akkor foglalunk helyet, ha van; különben a címke kapja a teljes szélességet.
  drawMutedText(ctx, tile.label, x + 76, iconCy, { size: 24, weight: 700, maxWidth: width - 76 - (tile.delta ? 110 : 16) });
  drawDeltaChip(ctx, x + width - 16, iconCy, tile.delta);

  const valueFit = fitTextToWidth(ctx, tile.value, {
    maxWidth: width - 40,
    baseSize: 46,
    minSize: 30,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  drawGlowText(ctx, truncateToWidth(ctx, tile.value, width - 40, { font: valueFit.font }), x + 20, y + 96, {
    font: valueFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.45)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    baseline: 'middle',
  });
  drawMutedText(ctx, tile.sub, x + 20, y + 130, { size: 22, maxWidth: width - 36 });
}

module.exports = {
  PANEL_RADIUS,
  TILE_HEIGHT,
  MINUS,
  formatSigned,
  drawPanel,
  drawPanelTitle,
  drawMutedText,
  withIconStroke,
  drawChatIcon,
  drawMicIcon,
  drawClockIcon,
  drawMembersIcon,
  drawIconBadge,
  drawDeltaChip,
  drawTile,
};
