// A #rangok panel fejlécképe. A Discord a panelben kb. 566 px szélesre kicsinyíti (≈44%), ezért csak
// kevés, nagy elem van rajta: cím, rövid alcím, és jobbra egy rang-létra (Silver → Gold Nova →
// Legendary Eagle → Global Elite) a szerver saját rang-emojijaiból.
const { createCanvas } = require('@napi-rs/canvas');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  drawRoundedRect,
  drawGlowText,
  drawAmbientBackground,
} = require('./leaderboardCard');

const WIDTH = 1280;
const HEIGHT = 400;

// Emelkedő létra: balról jobbra nagyobb és fényesebb jelvények, mögöttük halvány emelkedő sáv.
function drawRankLadder(ctx, badges) {
  const steps = badges.filter(Boolean);
  if (!steps.length) return;
  const startX = 820;
  const endX = 1220;
  const baseY = 300;
  const rise = 200;
  const slotWidth = (endX - startX) / steps.length;

  const track = ctx.createLinearGradient(startX, 0, endX, 0);
  track.addColorStop(0, 'rgba(120, 170, 255, 0)');
  track.addColorStop(1, 'rgba(255, 214, 110, 0.28)');
  ctx.save();
  ctx.strokeStyle = track;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX + 10, baseY + 60);
  ctx.lineTo(endX - 6, baseY + 60 - rise);
  ctx.stroke();
  ctx.restore();

  steps.forEach((image, index) => {
    const t = steps.length > 1 ? index / (steps.length - 1) : 1;
    const width = 140 + t * 60;
    const height = width * (image.height / image.width);
    const centerX = startX + slotWidth * (index + 0.5);
    const centerY = baseY - rise * t;
    if (index === steps.length - 1) {
      const glow = ctx.createRadialGradient(centerX, centerY, 10, centerX, centerY, width);
      glow.addColorStop(0, 'rgba(255, 214, 110, 0.30)');
      glow.addColorStop(1, 'rgba(255, 214, 110, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(centerX - width, centerY - width, width * 2, width * 2);
    }
    ctx.save();
    ctx.globalAlpha = 0.6 + t * 0.4;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(image, centerX - width / 2, centerY - height / 2, width, height);
    ctx.restore();
  });
}

async function renderSelfRolesBanner({ ladder = [] }) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, 26);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);

  drawRankLadder(ctx, ladder);

  const textX = 64;
  // Rövid kiemelő sáv a cím fölött (dísz, nem szöveg).
  const accent = ctx.createLinearGradient(textX, 0, textX + 120, 0);
  accent.addColorStop(0, '#9cc8ff');
  accent.addColorStop(1, '#3b89e0');
  ctx.fillStyle = accent;
  drawRoundedRect(ctx, textX, 108, 120, 8, 4);
  ctx.fill();

  drawGlowText(ctx, 'Rangválasztó', textX, 190, {
    font: `800 96px ${IMAGE_HEADING_FONT}`,
    fillStyle: '#f6f9ff',
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 2,
    shadowOffsetY: 4,
    baseline: 'middle',
  });
  ctx.save();
  ctx.font = `700 36px ${IMAGE_FONT}`;
  ctx.fillStyle = '#c9d8f2';
  ctx.textBaseline = 'middle';
  ctx.fillText('Játékmódok, rangok, értesítések', textX, 272);
  ctx.restore();

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderSelfRolesBanner,
};
