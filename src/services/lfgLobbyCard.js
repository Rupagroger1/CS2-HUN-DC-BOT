// A csapatkereső hirdetésének lobbi-képe (a tulajdonos kérése, 2026-11-29: a zöld négyzetes létszámsáv helyett): a csapat
// helyei egymás mellett – a kereső és a jelentkezők avatarral, névvel és ranggal (Premiernél a játék rangtáblájának színével),
// a keresővel érkező haverok és a szabad helyek. A toplista képi családján (flatCard.js), 1100 px szélesen.
//
// renderLobbyCard(data): data = { modeLabel, headline, filled, size, slots: [{ kind: 'owner'|'member'|'friend'|'empty',
// name?, avatarUrl?, rankLabel?, premier? }] }. A kész képet a tartalma szerint gyorsítótárazza (ugyanarra az állapotra nem
// rajzol újra).
const { createCanvas } = require('@napi-rs/canvas');
const { drawRoundedRect, fillRoundedRect, drawCardHeader, loadAvatarImage, drawCirclePath } = require('./leaderboardCard');
const {
  COLORS: BASE_COLORS,
  ensureFont,
  drawText,
  fitSize,
  centeredBaseline,
  drawBackground,
  drawPanel,
} = require('./flatCard');
const { toRenderableText } = require('./cardText');
const { premierTier } = require('./premierTiers');

const WIDTH = 1100;
const PAD = 24;
const GAP = 14;
const OUTER_RADIUS = 26;
const HEADER_HEIGHT = 72;
const SLOT_HEIGHT = 222;
const HEIGHT = PAD + HEADER_HEIGHT + GAP + SLOT_HEIGHT + PAD;
const AVATAR_RADIUS = 46;
const AVATAR_TIMEOUT_MS = 2500;
const CACHE_LIMIT = 60;

const COLORS = {
  ...BASE_COLORS,
  owner: '#f2c14e',
  member: '#7ee0b0',
  emptyLine: 'rgba(180, 195, 223, 0.45)',
  neutralPill: '#2a3a58',
  neutralInk: '#e6eeff',
  avatarFill: '#22324f',
};

const cache = new Map();

function initials(name) {
  const letters = toRenderableText(name).split(/\s+/).filter(Boolean).map((part) => part[0]).join('');
  return (letters || '?').slice(0, 2).toUpperCase();
}

function drawAvatar(ctx, image, name, centerX, centerY, ringColor) {
  ctx.save();
  drawCirclePath(ctx, centerX, centerY, AVATAR_RADIUS);
  ctx.fillStyle = COLORS.avatarFill;
  ctx.fill();
  if (image) {
    ctx.clip();
    ctx.drawImage(image, centerX - AVATAR_RADIUS, centerY - AVATAR_RADIUS, AVATAR_RADIUS * 2, AVATAR_RADIUS * 2);
  }
  ctx.restore();
  if (!image) {
    drawText(ctx, initials(name), centerX, centeredBaseline(centerY, 32), { size: 32, weight: 800, color: COLORS.text, align: 'center' });
  }
  ctx.save();
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 4;
  drawCirclePath(ctx, centerX, centerY, AVATAR_RADIUS + 3);
  ctx.stroke();
  ctx.restore();
}

// Rang-címke: Premiernél a rangtábla színével, egyébként semleges.
function drawRankPill(ctx, slot, centerX, baseline, maxWidth) {
  if (!slot.rankLabel) {
    drawText(ctx, 'nincs megadott rang', centerX, baseline, { size: 20, weight: 500, color: COLORS.secondary, align: 'center', maxWidth });
    return;
  }
  const tier = slot.premier ? premierTier(slot.rankLabel) : null;
  const size = fitSize(ctx, slot.rankLabel, maxWidth - 28, 22, 18, 700);
  ctx.save();
  ctx.font = `700 ${size}px "Inter", "DejaVu Sans", sans-serif`;
  const textWidth = Math.min(maxWidth - 28, ctx.measureText(toRenderableText(slot.rankLabel)).width);
  ctx.restore();
  const width = textWidth + 28;
  const height = size + 16;
  const top = baseline - size - 8 + 2;
  fillRoundedRect(ctx, centerX - width / 2, top, width, height, height / 2, tier?.color ?? COLORS.neutralPill);
  drawText(ctx, slot.rankLabel, centerX, centeredBaseline(top + height / 2, size), {
    size, weight: 700, color: tier?.ink ?? COLORS.neutralInk, align: 'center', maxWidth: maxWidth - 28,
  });
}

function drawSlot(ctx, slot, image, x, y, width) {
  const centerX = x + width / 2;
  const avatarY = y + 30 + AVATAR_RADIUS;
  if (slot.kind === 'empty') {
    // Szabad hely: szaggatott kör és felirat, panel nélkül halványan.
    fillRoundedRect(ctx, x, y, width, SLOT_HEIGHT, 18, 'rgba(15, 26, 46, 0.45)');
    ctx.save();
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = COLORS.emptyLine;
    ctx.lineWidth = 3;
    drawCirclePath(ctx, centerX, avatarY, AVATAR_RADIUS);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, '+', centerX, centeredBaseline(avatarY, 44), { size: 44, weight: 600, color: COLORS.secondary, align: 'center' });
    drawText(ctx, 'Szabad hely', centerX, y + 30 + AVATAR_RADIUS * 2 + 52, { size: 24, weight: 600, color: COLORS.secondary, align: 'center' });
    return;
  }
  drawPanel(ctx, x, y, width, SLOT_HEIGHT);
  const ring = slot.kind === 'owner' ? COLORS.owner : slot.kind === 'friend' ? COLORS.secondary : COLORS.member;
  if (slot.kind === 'friend') {
    drawAvatar(ctx, null, '+1', centerX, avatarY, ring);
    drawText(ctx, 'A kereső társa', centerX, y + 30 + AVATAR_RADIUS * 2 + 46, { size: 22, weight: 600, color: COLORS.text, align: 'center', maxWidth: width - 24 });
    drawText(ctx, 'már vele van', centerX, y + SLOT_HEIGHT - 22, { size: 20, weight: 500, color: COLORS.secondary, align: 'center', maxWidth: width - 24 });
    return;
  }
  drawAvatar(ctx, image, slot.name, centerX, avatarY, ring);
  if (slot.kind === 'owner') {
    const label = 'KERESŐ';
    const pillWidth = 92;
    fillRoundedRect(ctx, centerX - pillWidth / 2, avatarY + AVATAR_RADIUS - 6, pillWidth, 26, 13, COLORS.owner);
    drawText(ctx, label, centerX, centeredBaseline(avatarY + AVATAR_RADIUS + 7, 18), { size: 18, weight: 800, color: '#2b2100', align: 'center' });
  }
  const nameSize = fitSize(ctx, toRenderableText(slot.name), width - 24, 26, 20, 700);
  drawText(ctx, slot.name, centerX, y + 30 + AVATAR_RADIUS * 2 + 50, { size: nameSize, weight: 700, color: COLORS.text, align: 'center', maxWidth: width - 24 });
  drawRankPill(ctx, slot, centerX, y + SLOT_HEIGHT - 18, width - 20);
}

async function render(data) {
  ensureFont();
  const slots = data.slots ?? [];
  const images = await Promise.all(slots.map((slot) => (slot.avatarUrl ? loadAvatarImage(slot.avatarUrl, AVATAR_TIMEOUT_MS).catch(() => null) : null)));
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const contentWidth = WIDTH - PAD * 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawBackground(ctx, WIDTH, HEIGHT);
  drawCardHeader(ctx, {
    title: data.headline,
    leftLabel: String(data.modeLabel ?? '').toUpperCase(),
    rightLabel: `${data.filled}/${data.size}`,
    contentX: PAD,
    contentWidth,
    midY: PAD + HEADER_HEIGHT / 2,
    baseSize: 44,
    minSize: 30,
  });
  const top = PAD + HEADER_HEIGHT + GAP;
  // Kétfős (szárnysegéd) csapatnál a két hely középen, nem túl szélesen.
  const slotWidth = Math.min(300, Math.floor((contentWidth - GAP * (slots.length - 1)) / Math.max(1, slots.length)));
  const rowWidth = slotWidth * slots.length + GAP * (slots.length - 1);
  const left = PAD + Math.floor((contentWidth - rowWidth) / 2);
  slots.forEach((slot, index) => drawSlot(ctx, slot, images[index], left + index * (slotWidth + GAP), top, slotWidth));
  ctx.restore();
  return canvas.encode('png');
}

async function renderLobbyCard(data) {
  const key = JSON.stringify(data);
  if (cache.has(key)) {
    const buffer = cache.get(key);
    cache.delete(key);
    cache.set(key, buffer);
    return buffer;
  }
  const buffer = await render(data);
  cache.set(key, buffer);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return buffer;
}

module.exports = { renderLobbyCard };
