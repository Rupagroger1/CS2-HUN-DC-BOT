// A /szerver-info kártyája: banneres fejléc (ikon, név, leírás, jelvények) és négy élő mutató
// (tagok, online, voice, mai üzenetek). A Discord kb. 550 px szélesen mutatja, ezért 1100 px széles és
// nagy betűs; a részletek (szerver, boost, biztonság, tartalom) szövegként, embedben kerülnek alá.
const { createCanvas } = require('@napi-rs/canvas');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_TEXT,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  drawAvatar,
  drawAmbientBackground,
  fitTextToWidth,
  truncateToWidth,
} = require('./leaderboardCard');
const {
  TILE_HEIGHT,
  PANEL_RADIUS,
  withIconStroke,
  drawChatIcon,
  drawMicIcon,
  drawMembersIcon,
  drawTile,
} = require('./cardWidgets');

const WIDTH = 1100;
const PADDING = 28;
const GAP = 16;
const HERO_HEIGHT = 330;

const MESSAGE_COLOR = '#3b89e0';
const VOICE_COLOR = '#c4861f';
const MEMBER_COLOR = '#7c6fe0';
const ONLINE_COLOR = '#23a55a';

function drawOnlineIcon(ctx, cx, cy) {
  withIconStroke(ctx, () => {
    drawCirclePath(ctx, cx, cy, 3.5);
    ctx.fill();
    for (const radius of [8, 13]) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -0.3 * Math.PI, 0.3 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0.7 * Math.PI, 1.3 * Math.PI);
      ctx.stroke();
    }
  });
}

// Kép „cover” illesztéssel: kitölti a dobozt, a függőleges fókusz (0 = teteje, 1 = alja) dönti el a vágást.
function drawImageCover(ctx, image, x, y, width, height, focusY = 0.5) {
  const scale = Math.max(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  const drawX = x + (width - drawWidth) / 2;
  const drawY = y + (height - drawHeight) * focusY;
  ctx.drawImage(image, drawX, drawY, drawWidth, drawHeight);
}

// Szótördelés legfeljebb maxLines sorba; ami nem fér ki, „…”-ra végződik.
function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (let index = 0; index < words.length; index += 1) {
    const candidate = current ? `${current} ${words[index]}` : words[index];
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = words[index];
    if (lines.length === maxLines - 1) {
      current = words.slice(index).join(' ');
      break;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines).map((line, index, all) => (
    index === all.length - 1 ? truncateToWidth(ctx, line, maxWidth) : line
  ));
}

function drawChip(ctx, rightX, midY, label) {
  ctx.save();
  ctx.font = `700 22px ${IMAGE_FONT}`;
  const width = Math.round(ctx.measureText(label).width) + 34;
  const height = 42;
  const x = rightX - width;
  fillRoundedRect(ctx, x, midY - height / 2, width, height, height / 2, 'rgba(8, 14, 28, 0.74)', 'rgba(180, 210, 255, 0.26)');
  ctx.fillStyle = IMAGE_TEXT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, midY + 1);
  ctx.restore();
  return x;
}

function drawHero(ctx, x, y, width, height, hero) {
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, PANEL_RADIUS);
  ctx.clip();
  if (hero.bannerImage) {
    drawImageCover(ctx, hero.bannerImage, x, y, width, height, hero.bannerFocusY);
  } else {
    const fallback = ctx.createLinearGradient(x, y, x + width, y + height);
    fallback.addColorStop(0, '#16325c');
    fallback.addColorStop(0.55, '#243b7a');
    fallback.addColorStop(1, '#4a2470');
    ctx.fillStyle = fallback;
    ctx.fillRect(x, y, width, height);
  }
  // Alul és balra sötétítés, hogy a név és a leírás bármilyen banneren olvasható legyen.
  const bottomShade = ctx.createLinearGradient(0, y, 0, y + height);
  bottomShade.addColorStop(0, 'rgba(8, 14, 28, 0.10)');
  bottomShade.addColorStop(0.4, 'rgba(8, 14, 28, 0.45)');
  bottomShade.addColorStop(1, 'rgba(8, 14, 28, 0.95)');
  ctx.fillStyle = bottomShade;
  ctx.fillRect(x, y, width, height);
  const sideShade = ctx.createLinearGradient(x, 0, x + width * 0.8, 0);
  sideShade.addColorStop(0, 'rgba(8, 14, 28, 0.6)');
  sideShade.addColorStop(1, 'rgba(8, 14, 28, 0)');
  ctx.fillStyle = sideShade;
  ctx.fillRect(x, y, width, height);
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, x + 0.5, y + 0.5, width - 1, height - 1, PANEL_RADIUS);
  ctx.strokeStyle = 'rgba(180, 210, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Jelvények a jobb felső sarokban.
  let chipRight = x + width - 22;
  for (const chip of hero.chips ?? []) {
    chipRight = drawChip(ctx, chipRight, y + 44, chip) - 12;
  }

  // Szerver-ikon: kör, sötét gyűrűvel a banner fölött.
  const iconSize = 150;
  const iconX = x + 30;
  const iconY = y + height - 30 - iconSize;
  const iconCx = iconX + iconSize / 2;
  const iconCy = iconY + iconSize / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 6;
  drawCirclePath(ctx, iconCx, iconCy, iconSize / 2 + 6);
  ctx.fillStyle = '#0c1628';
  ctx.fill();
  ctx.restore();
  drawAvatar(ctx, iconX, iconY, iconSize, hero.iconImage, hero.name, hero.name);
  ctx.save();
  drawCirclePath(ctx, iconCx, iconCy, iconSize / 2 + 6);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Név és leírás.
  const textX = iconX + iconSize + 28;
  const textMaxWidth = x + width - 30 - textX;
  const nameFont = fitTextToWidth(ctx, hero.name, {
    maxWidth: textMaxWidth,
    baseSize: 50,
    minSize: 36,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  }).font;
  ctx.font = `600 25px ${IMAGE_FONT}`;
  const descriptionLines = hero.description ? wrapLines(ctx, hero.description, textMaxWidth, 2) : [];
  const nameY = iconCy - (descriptionLines.length ? 14 + descriptionLines.length * 15 : 0);
  drawGlowText(ctx, truncateToWidth(ctx, hero.name, textMaxWidth, { font: nameFont }), textX, nameY, {
    font: nameFont,
    fillStyle: '#f4f8ff',
    shadowColor: 'rgba(0, 0, 0, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    baseline: 'middle',
  });
  descriptionLines.forEach((line, index) => {
    ctx.save();
    ctx.font = `600 25px ${IMAGE_FONT}`;
    ctx.fillStyle = '#d3dff3';
    ctx.textBaseline = 'middle';
    ctx.fillText(line, textX, nameY + 46 + index * 32);
    ctx.restore();
  });
}

async function renderServerInfoCard(data) {
  const height = PADDING + HERO_HEIGHT + GAP + TILE_HEIGHT + PADDING;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const contentX = PADDING;
  const contentWidth = WIDTH - PADDING * 2;
  const contentRight = contentX + contentWidth;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, 26);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, height);

  drawHero(ctx, contentX, PADDING, contentWidth, HERO_HEIGHT, data.hero);

  const tileY = PADDING + HERO_HEIGHT + GAP;
  const tileWidth = Math.floor((contentWidth - GAP * 3) / 4);
  const tiles = [
    { ...data.tiles.members, color: MEMBER_COLOR, icon: drawMembersIcon },
    { ...data.tiles.online, color: ONLINE_COLOR, icon: drawOnlineIcon },
    { ...data.tiles.voice, color: VOICE_COLOR, icon: drawMicIcon },
    { ...data.tiles.messages, color: MESSAGE_COLOR, icon: drawChatIcon },
  ];
  tiles.forEach((tile, index) => {
    const tileX = contentX + index * (tileWidth + GAP);
    drawTile(ctx, tileX, tileY, index === tiles.length - 1 ? contentRight - tileX : tileWidth, tile);
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderServerInfoCard,
};
