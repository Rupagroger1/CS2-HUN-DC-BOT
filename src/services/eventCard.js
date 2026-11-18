// A /event kártyája (nyilvános kép, a /rank és az /invites kártyák stílusában): a Community Event egy tagjának állása.
//
// Felépítés (1100 px széles, mert a Discord kb. 550 px szélesen mutatja):
// - Fejléc: „COMMUNITY EVENT”, a nyeremény neve, a sorsolás ideje és a hátralévő idő, jobbra a nyeremény képe narancs
//   fénnyel (a futó nyereményjáték nevéből, lásd eventPrize.js).
// - Hero: avatar (a /boltban vett kerettel, fénnyel), név, státusz (bent van / jelentkezhet / még gyűjt / friss fiók),
//   helyezés a pontgyűjtők között, jobbra nagyban a pontszám.
// - Haladás: sáv 0-tól a maximális jegyig (alapból 300 pont), jelölőkkel (100: jelentkezés, 200: 2 jegy, 300: 3 jegy),
//   alatta a következő cél.
// - Csempék: üzenet-pont, voice (idő és pont), érvényes meghívottak, jegyek.
// - Lábléc: hányan vannak bent, hány jegy van összesen, és a tag esélye (ha bent van).
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { drawSeasonDecor } = require('./seasonDecor');
const {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_NAME_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  formatNumber,
  truncateToWidth,
  fitTextToWidth,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawAmbientBackground,
  getRankPalette,
} = require('./leaderboardCard');
const { drawAvatarDecorations } = require('../rankCard');
const { loadPrizeImage, prizeLabel } = require('./eventPrize');

const CARD_WIDTH = 1100;
const CARD_PADDING = 28;
const CARD_RADIUS = 26;
const HEADER_HEIGHT = 156;
const HERO_HEIGHT = 206;
const PROGRESS_HEIGHT = 168;
const TILE_HEIGHT = 124;
const FOOTER_HEIGHT = 96;
const SECTION_GAP = 16;
const PANEL_FILL = 'rgba(12, 21, 38, 0.72)';
const PANEL_STROKE = 'rgba(180, 210, 255, 0.12)';
const ORANGE = '#ff9a3c';
const ORANGE_LIGHT = '#ffd29a';
const GREEN = '#86efac';

// A státusz-kapszula színei és felirata.
const STATUS_STYLES = {
  entered: { label: 'BENT A SORSOLÁSBAN', colors: ['#bbf7d0', '#22c55e'] },
  eligible: { label: 'JELENTKEZHET', colors: ['#bfdbfe', '#3b82f6'] },
  collecting: { label: 'MÉG GYŰJT', colors: ['#fde68a', '#f59e0b'] },
  young: { label: 'TÚL FRISS FIÓK', colors: ['#fecaca', '#ef4444'] },
};

// A nyeremény képe a fejlécben enyhén dőlve (a kés kb. 17°-kal, laposabban: így szélesebb és jobban kitölti a fejléc jobb
// oldalát). Nyereményenként egyszer készül el: elforgatva egy külön vászonra, és a nem átlátszó részére vágva.
async function preparePrizeImage(prize) {
  const loaded = await loadPrizeImage(prize);
  if (!loaded) return null;
  const { image, rotation } = loaded;
  const size = Math.ceil(Math.hypot(image.width, image.height));
  const rotated = createCanvas(size, size);
  const rctx = rotated.getContext('2d');
  rctx.translate(size / 2, size / 2);
  rctx.rotate(rotation);
  rctx.imageSmoothingQuality = 'high';
  rctx.drawImage(image, -image.width / 2, -image.height / 2);
  const { data } = rctx.getImageData(0, 0, size, size);
  let [minX, minY, maxX, maxY] = [size, size, 0, 0];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (data[(y * size + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const cropped = createCanvas(width, height);
  cropped.getContext('2d').drawImage(rotated, minX, minY, width, height, 0, 0, width, height);
  return cropped;
}

// Nyereménynév -> a kész kép ígérete. Sikertelen betöltést nem jegyzünk meg (egy átmeneti Steam-hiba után újrapróbál).
const prizeImageCache = new Map();
function loadHeaderPrizeImage(prize) {
  const key = String(prize ?? '');
  if (!prizeImageCache.has(key)) {
    const promise = preparePrizeImage(prize).catch(() => null).then((image) => {
      if (!image) prizeImageCache.delete(key);
      return image;
    });
    prizeImageCache.set(key, promise);
  }
  return prizeImageCache.get(key);
}

// Pl. 11 520 mp -> „3 ó 12 p”, 300 mp -> „5 p”.
function formatDuration(seconds) {
  const minutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours} ó ${rest} p`;
  if (hours) return `${hours} ó`;
  return `${rest} p`;
}

// A sorsolásig hátralévő idő: „6 nap 4 óra”, „3 óra 20 perc”, „12 perc”.
function formatRemaining(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return hours ? `${days} nap ${hours} óra` : `${days} nap`;
  if (hours) return rest ? `${hours} óra ${rest} perc` : `${hours} óra`;
  return `${rest} perc`;
}

const DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatPercent(part, whole) {
  if (!whole) return '0%';
  const value = (part / whole) * 100;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace('.', ',')}%`;
}

function drawPanel(ctx, x, y, width, height, radius = 22) {
  fillRoundedRect(ctx, x, y, width, height, radius, PANEL_FILL, PANEL_STROKE);
  const gloss = ctx.createLinearGradient(x, y, x, y + height);
  gloss.addColorStop(0, 'rgba(255,255,255,0.06)');
  gloss.addColorStop(0.4, 'rgba(255,255,255,0.02)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, height, radius, gloss);
}

function drawStatTile(ctx, x, y, width, height, { value, label, sub = null, colors, tint }) {
  const radius = 18;
  fillRoundedRect(ctx, x, y, width, height, radius, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.10)');
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.clip();
  const wash = ctx.createLinearGradient(x, y, x, y + height);
  wash.addColorStop(0, tint);
  wash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = wash;
  ctx.fillRect(x, y, width, height);
  const edge = ctx.createLinearGradient(x, y, x + width, y);
  edge.addColorStop(0, colors[0]);
  edge.addColorStop(1, colors[1]);
  ctx.fillStyle = edge;
  ctx.fillRect(x, y, width, 3);
  ctx.restore();

  const innerX = x + 22;
  ctx.save();
  ctx.fillStyle = colors[1];
  ctx.beginPath();
  ctx.arc(innerX + 6, y + 34, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 22px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(truncateToWidth(ctx, label, width - 62), innerX + 20, y + 34);

  const valueFit = fitTextToWidth(ctx, value, {
    maxWidth: width - 44,
    baseSize: 42,
    minSize: 26,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  ctx.font = valueFit.font;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(value, innerX, sub ? y + 76 : y + 82);
  if (sub) {
    // 21 képpontról legfeljebb 18-ig kisebb, csak utána vág (a keskeny csempében is olvasható maradjon).
    ctx.font = fitTextToWidth(ctx, sub, { maxWidth: width - 44, baseSize: 21, minSize: 18, weight: 700, fontFamily: IMAGE_FONT }).font;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(truncateToWidth(ctx, sub, width - 44), innerX, y + 106);
  }
  ctx.restore();
}

function drawDefaultAvatarRing(ctx, centerX, centerY, radius, colors) {
  const ringRadius = radius + 5;
  const gradient = ctx.createLinearGradient(centerX - ringRadius, centerY - ringRadius, centerX + ringRadius, centerY + ringRadius);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(1, colors[1]);
  ctx.save();
  ctx.shadowColor = colors[1];
  ctx.shadowBlur = 14;
  ctx.lineWidth = 3;
  ctx.strokeStyle = gradient;
  drawCirclePath(ctx, centerX, centerY, ringRadius);
  ctx.stroke();
  ctx.restore();
}

// A fejléc: narancs fénnyel a jobb oldalon, ott a nyeremény képe; balra a cím, a nyeremény és a sorsolás ideje.
// A /event-toplista is ezt használja, más felső címkével (kicker).
async function drawHeader(ctx, x, y, width, { prize, endTime, now, kicker = 'COMMUNITY EVENT' }) {
  const height = HEADER_HEIGHT;
  drawPanel(ctx, x, y, width, height, 24);
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 24);
  ctx.clip();
  const glow = ctx.createRadialGradient(x + width - 190, y + height / 2, 10, x + width - 190, y + height / 2, 320);
  glow.addColorStop(0, 'rgba(255, 140, 50, 0.42)');
  glow.addColorStop(0.55, 'rgba(255, 110, 30, 0.12)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, width, height);
  // Ferde, halvány narancs csíkok (a felhívás bannerének stílusában).
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i += 1) {
    const sx = x + width - 420 + i * 62;
    ctx.fillStyle = `rgba(255, ${130 + i * 8}, 40, ${0.035 + (i % 3) * 0.015})`;
    ctx.beginPath();
    ctx.moveTo(sx, y);
    ctx.lineTo(sx + 10 + (i % 2) * 8, y);
    ctx.lineTo(sx + 10 + (i % 2) * 8 - height * 0.45, y + height);
    ctx.lineTo(sx - height * 0.45, y + height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const knife = await loadHeaderPrizeImage(prize);
  if (knife) {
    // A fejlécen belül marad (fent-lent 10 px), legfeljebb 330 px széles.
    let kh = height - 20;
    let kw = knife.width * kh / knife.height;
    if (kw > 330) {
      kw = 330;
      kh = knife.height * kw / knife.width;
    }
    const kx = x + width - kw - 26;
    const ky = y + (height - kh) / 2;
    ctx.save();
    drawRoundedRect(ctx, x, y, width, height, 24);
    ctx.clip();
    ctx.shadowColor = 'rgba(255, 138, 42, 0.75)';
    ctx.shadowBlur = 22;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(knife, kx, ky, kw, kh);
    ctx.restore();
  }

  const textX = x + 30;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 22px ${IMAGE_HEADING_FONT}`;
  ctx.letterSpacing = '4px';
  ctx.fillStyle = ORANGE;
  ctx.fillText(kicker, textX, y + 38);
  ctx.restore();

  const prizeText = prizeLabel(prize);
  const prizeFit = fitTextToWidth(ctx, prizeText, {
    maxWidth: width - 360,
    baseSize: 46,
    minSize: 30,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  drawGlowText(ctx, truncateToWidth(ctx, prizeText, width - 360, { font: prizeFit.font }), textX, y + 82, {
    font: prizeFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    glowColor: 'rgba(255, 170, 90, 0.18)',
    glowBlur: 2,
    align: 'left',
    baseline: 'middle',
  });

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 22px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  const ended = endTime <= now;
  const when = ended
    ? 'A sorsolás lezárult'
    : `Sorsolás: ${DATE_FORMAT.format(new Date(endTime))} · még ${formatRemaining(endTime - now)}`;
  ctx.fillText(truncateToWidth(ctx, when, width - 360), textX, y + 126);
  ctx.restore();
}

// A haladássáv: 0-tól a maximális (pl. 300) pontig, jelölőkkel a küszöböknél.
function drawProgress(ctx, x, y, width, { points, minPoints, maxTickets, nextHint }) {
  drawPanel(ctx, x, y, width, PROGRESS_HEIGHT, 20);
  const innerX = x + 28;
  const innerWidth = width - 56;
  const target = minPoints * maxTickets;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_TEXT;
  ctx.fillText(truncateToWidth(ctx, nextHint, innerWidth - 300), innerX, y + 34);
  ctx.textAlign = 'right';
  ctx.font = `800 28px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = points >= minPoints ? GREEN : ORANGE_LIGHT;
  ctx.fillText(`${formatNumber(points)} / ${formatNumber(target)} pont`, innerX + innerWidth, y + 34);
  ctx.restore();

  const barY = y + 66;
  const barHeight = 22;
  fillRoundedRect(ctx, innerX, barY, innerWidth, barHeight, barHeight / 2, 'rgba(180, 210, 255, 0.10)', 'rgba(180, 210, 255, 0.10)');
  const ratio = Math.max(0, Math.min(1, points / target));
  if (ratio > 0) {
    const fillWidth = Math.max(barHeight, Math.round(innerWidth * ratio));
    const gradient = ctx.createLinearGradient(innerX, 0, innerX + innerWidth, 0);
    gradient.addColorStop(0, '#f97316');
    gradient.addColorStop(0.5, '#fbbf24');
    gradient.addColorStop(1, '#86efac');
    ctx.save();
    ctx.shadowColor = 'rgba(251, 146, 60, 0.55)';
    ctx.shadowBlur = 12;
    fillRoundedRect(ctx, innerX, barY, fillWidth, barHeight, barHeight / 2, gradient);
    ctx.restore();
    ctx.save();
    drawRoundedRect(ctx, innerX, barY, fillWidth, barHeight, barHeight / 2);
    ctx.clip();
    const shine = ctx.createLinearGradient(0, barY, 0, barY + barHeight);
    shine.addColorStop(0, 'rgba(255,255,255,0.35)');
    shine.addColorStop(0.5, 'rgba(255,255,255,0)');
    ctx.fillStyle = shine;
    ctx.fillRect(innerX, barY, fillWidth, barHeight);
    ctx.restore();
  }

  // Jelölők a küszöböknél: 100 = jelentkezés, 200 = 2 jegy, 300 = 3 jegy.
  for (let tickets = 1; tickets <= maxTickets; tickets += 1) {
    const value = minPoints * tickets;
    const markerX = innerX + innerWidth * (value / target);
    const reached = points >= value;
    ctx.save();
    ctx.fillStyle = reached ? '#ffffff' : 'rgba(220, 230, 255, 0.55)';
    if (tickets < maxTickets) ctx.fillRect(Math.round(markerX) - 1, barY - 6, 2, barHeight + 12);
    ctx.textBaseline = 'middle';
    ctx.textAlign = tickets === maxTickets ? 'right' : 'center';
    ctx.font = `800 23px ${IMAGE_HEADING_FONT}`;
    ctx.fillStyle = reached ? GREEN : IMAGE_TEXT;
    const labelX = tickets === maxTickets ? innerX + innerWidth : markerX;
    ctx.fillText(formatNumber(value), labelX, barY + barHeight + 22);
    ctx.font = `700 21px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(tickets === 1 ? 'jelentkezés' : `${tickets} jegy`, labelX, barY + barHeight + 47);
    ctx.restore();
  }
}

// A kártya. Bemenet: a tag adatai (név, avatar, díszek), a nyeremény, az állás és az event összesítője.
async function renderEventCard({
  displayName,
  avatarUrl,
  userId,
  decorations = null,
  prize,
  endTime,
  status,
  rank = null,
  collectors = 0,
  standing,
  minPoints,
  maxTickets,
  voiceSecondsPerPoint,
  inviteBonusMax,
  entrants = 0,
  totalTickets = 0,
  chanceTickets = 0,
  now = Date.now(),
}) {
  const contentWidth = CARD_WIDTH - CARD_PADDING * 2;
  const cardHeight = CARD_PADDING * 2 + HEADER_HEIGHT + HERO_HEIGHT + PROGRESS_HEIGHT + TILE_HEIGHT + FOOTER_HEIGHT + SECTION_GAP * 4;
  const canvas = createCanvas(CARD_WIDTH, cardHeight);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, cardHeight, CARD_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, CARD_WIDTH, cardHeight);
  const warm = ctx.createRadialGradient(CARD_WIDTH * 0.86, cardHeight * 0.08, 20, CARD_WIDTH * 0.86, cardHeight * 0.08, 420);
  warm.addColorStop(0, 'rgba(255, 140, 50, 0.16)');
  warm.addColorStop(1, 'rgba(255, 140, 50, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);
  // Télen a közös téli-karácsonyi dísz (seasonDecor.js).
  drawSeasonDecor(ctx, CARD_WIDTH, cardHeight);

  const contentX = CARD_PADDING;
  const contentRight = contentX + contentWidth;
  let cursorY = CARD_PADDING;

  await drawHeader(ctx, contentX, cursorY, contentWidth, { prize, endTime, now });
  cursorY += HEADER_HEIGHT + SECTION_GAP;

  // --- Hero: avatar, név, státusz, helyezés | pontszám ---
  const heroTop = cursorY;
  drawPanel(ctx, contentX, heroTop, contentWidth, HERO_HEIGHT, 24);
  const rankPalette = rank ? getRankPalette(rank) : null;
  const ringColors = rank && rank <= 3 ? rankPalette.badge : ['#fdba74', '#f97316'];
  const avatarSize = 146;
  const avatarRadius = avatarSize / 2;
  const avatarX = contentX + 30;
  const avatarY = heroTop + (HERO_HEIGHT - avatarSize) / 2;
  const avatarCenterX = avatarX + avatarRadius;
  const avatarCenterY = avatarY + avatarRadius;
  const avatarImage = await loadAvatarImage(avatarUrl);
  if (decorations?.glowId) drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, decorations, 'behind');
  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, displayName, userId);
  if (decorations?.frameId) drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, decorations, 'front');
  else drawDefaultAvatarRing(ctx, avatarCenterX, avatarCenterY, avatarRadius, ringColors);

  const pointsBlockWidth = 260;
  const dividerX = contentRight - pointsBlockWidth;
  const nameX = avatarX + avatarSize + 32;
  const nameMaxWidth = dividerX - 24 - nameX;
  const nameFit = fitTextToWidth(ctx, displayName, {
    maxWidth: nameMaxWidth,
    baseSize: 42,
    minSize: 30,
    weight: 800,
    fontFamily: IMAGE_NAME_FONT,
  });
  drawGlowText(ctx, truncateToWidth(ctx, displayName, nameMaxWidth, { font: nameFit.font }), nameX, heroTop + 58, {
    font: nameFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.5)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: 'rgba(255, 190, 120, 0.14)',
    glowBlur: 1.4,
    align: 'left',
    baseline: 'middle',
  });

  const statusStyle = STATUS_STYLES[status] ?? STATUS_STYLES.collecting;
  ctx.save();
  ctx.font = `800 20px ${IMAGE_HEADING_FONT}`;
  const statusWidth = Math.min(nameMaxWidth, Math.round(ctx.measureText(statusStyle.label).width) + 40);
  ctx.restore();
  drawCapsule(ctx, nameX, heroTop + 92, statusWidth, 40, statusStyle.colors, statusStyle.label, {
    color: '#08111f',
    fontSize: 20,
    weight: 800,
    stroke: 'rgba(255,255,255,0.22)',
  });

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const rankRowMidY = heroTop + 160;
  if (rank) {
    const chipLabel = `#${rank}`;
    ctx.font = `800 24px ${IMAGE_HEADING_FONT}`;
    const chipWidth = Math.max(64, Math.round(ctx.measureText(chipLabel).width) + 32);
    drawCapsule(ctx, nameX, rankRowMidY - 20, chipWidth, 40, rank <= 3 ? rankPalette.badge : ['#fed7aa', '#fb923c'], chipLabel, {
      color: '#08111f',
      fontSize: 24,
      weight: 800,
      stroke: 'rgba(255,255,255,0.22)',
    });
    ctx.font = `600 23px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    const text = `hely a ${formatNumber(collectors)} pontgyűjtő közül`;
    ctx.fillText(truncateToWidth(ctx, text, nameMaxWidth - chipWidth - 14), nameX + chipWidth + 14, rankRowMidY);
  } else {
    ctx.font = `600 23px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(truncateToWidth(ctx, 'Még nincs pontja az event alatt', nameMaxWidth), nameX, rankRowMidY);
  }
  ctx.restore();

  const divider = ctx.createLinearGradient(0, heroTop + 26, 0, heroTop + HERO_HEIGHT - 26);
  divider.addColorStop(0, 'rgba(180, 210, 255, 0)');
  divider.addColorStop(0.5, 'rgba(180, 210, 255, 0.22)');
  divider.addColorStop(1, 'rgba(180, 210, 255, 0)');
  ctx.fillStyle = divider;
  ctx.fillRect(dividerX, heroTop + 26, 1, HERO_HEIGHT - 52);

  const pointsCenterX = dividerX + pointsBlockWidth / 2;
  const pointsText = formatNumber(standing.points);
  const pointsFit = fitTextToWidth(ctx, pointsText, {
    maxWidth: pointsBlockWidth - 44,
    baseSize: 86,
    minSize: 46,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  drawGlowText(ctx, pointsText, pointsCenterX, heroTop + 92, {
    font: pointsFit.font,
    fillStyle: standing.points >= minPoints ? GREEN : ORANGE_LIGHT,
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: standing.points >= minPoints ? 'rgba(134, 239, 172, 0.24)' : 'rgba(255, 170, 90, 0.24)',
    glowBlur: 2.4,
    align: 'center',
    baseline: 'middle',
  });
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 23px ${IMAGE_FONT}`;
  ctx.letterSpacing = '2px';
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText('AKTIVITÁSI PONT', pointsCenterX, heroTop + 158);
  ctx.restore();

  cursorY += HERO_HEIGHT + SECTION_GAP;

  // --- Haladás ---
  let nextHint;
  if (standing.points < minPoints) {
    const missing = minPoints - standing.points;
    nextHint = `Még ${formatNumber(missing)} pont a jelentkezéshez`;
  } else if (standing.activityTickets < maxTickets) {
    const next = (standing.activityTickets + 1) * minPoints;
    nextHint = `Következő jegy: még ${formatNumber(next - standing.points)} pont`;
  } else {
    nextHint = 'A pontokért járó jegyek megvannak';
  }
  drawProgress(ctx, contentX, cursorY, contentWidth, { points: standing.points, minPoints, maxTickets, nextHint });
  cursorY += PROGRESS_HEIGHT + SECTION_GAP;

  // --- Csempék ---
  const tileGap = 14;
  const tileWidth = Math.floor((contentWidth - tileGap * 3) / 4);
  const validInvites = (standing.invites ?? []).filter((invite) => invite.valid).length;
  const tickets = standing.activityTickets > 0 ? standing.tickets : 0;
  const tiles = [
    {
      label: 'Üzenet',
      value: `${formatNumber(standing.messages)} pont`,
      sub: '1 üzenet = 1 pont',
      colors: ['#93c5fd', '#3b82f6'],
      tint: 'rgba(96, 165, 250, 0.09)',
    },
    {
      label: 'Voice',
      value: `${formatNumber(standing.voicePoints)} pont`,
      sub: standing.voiceSeconds > 0 ? `${formatDuration(standing.voiceSeconds)} voice-ban` : `${Math.round(voiceSecondsPerPoint / 60)} perc = 1 pont`,
      colors: ['#c4b5fd', '#8b5cf6'],
      tint: 'rgba(167, 139, 250, 0.09)',
    },
    {
      label: 'Meghívott',
      value: formatNumber(validInvites),
      sub: inviteBonusMax > 0 ? `+${formatNumber(Math.min(validInvites, inviteBonusMax))} jegy (max. +${inviteBonusMax})` : null,
      colors: ['#86efac', '#22c55e'],
      tint: 'rgba(74, 222, 128, 0.09)',
    },
    {
      label: 'Jegy',
      value: formatNumber(tickets),
      sub: tickets > 0
        ? (standing.inviteTickets ? `${standing.activityTickets} + ${standing.inviteTickets} meghívásért` : 'a pontokért')
        : `${formatNumber(minPoints)} pontnál az első`,
      colors: ['#fed7aa', '#f97316'],
      tint: 'rgba(251, 146, 60, 0.10)',
    },
  ];
  tiles.forEach((tile, index) => {
    const tileX = contentX + (tileWidth + tileGap) * index;
    const width = index === tiles.length - 1 ? contentRight - tileX : tileWidth;
    drawStatTile(ctx, tileX, cursorY, width, TILE_HEIGHT, tile);
  });
  cursorY += TILE_HEIGHT + SECTION_GAP;

  // --- Lábléc: jelentkezők, jegyek, esély ---
  drawPanel(ctx, contentX, cursorY, contentWidth, FOOTER_HEIGHT, 20);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 24px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_TEXT;
  const footerMidY = cursorY + FOOTER_HEIGHT / 2;
  ctx.fillText(`${formatNumber(entrants)} tag bent a sorsolásban · ${formatNumber(totalTickets)} jegy`, contentX + 28, footerMidY - 14);
  ctx.font = `700 22px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText('Állásod: /event · Jelentkezés: a lenti gombbal', contentX + 28, footerMidY + 18);
  ctx.textAlign = 'right';
  if (chanceTickets > 0) {
    ctx.font = `700 22px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText('ESÉLY', contentRight - 28, footerMidY - 20);
    ctx.font = `800 40px ${IMAGE_HEADING_FONT}`;
    ctx.fillStyle = GREEN;
    ctx.fillText(formatPercent(chanceTickets, totalTickets), contentRight - 28, footerMidY + 14);
  } else {
    ctx.font = `700 22px ${IMAGE_FONT}`;
    ctx.fillStyle = ORANGE_LIGHT;
    const note = {
      young: 'Ehhez az eventhez friss a fiók',
      eligible: 'Jelentkezhet a lenti gombbal',
    }[status] ?? 'Még nincs bent a sorsolásban';
    ctx.fillText(note, contentRight - 28, footerMidY);
  }
  ctx.restore();

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderEventCard,
  formatRemaining,
  // Közös rajzelemek (a /event kártyája; 2026-11-18-ig az event toplistáé is).
  drawEventHeader: drawHeader,
  drawPanel,
  HEADER_HEIGHT,
  ORANGE,
  ORANGE_LIGHT,
  GREEN,
};
