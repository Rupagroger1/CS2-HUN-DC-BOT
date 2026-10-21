// Apró közös kártya-elemek: előjeles szám (/aktivitás, /szerver-info) és a nyerőgép panelje.
// A lapos kártyák alapja a flatCard.js, a rangsor-kártyáké a leaderboardCard.js.
const {
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  fillRoundedRect,
  formatNumber,
} = require('./leaderboardCard');

const PANEL_RADIUS = 20;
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

module.exports = {
  formatSigned,
  drawPanel,
};
