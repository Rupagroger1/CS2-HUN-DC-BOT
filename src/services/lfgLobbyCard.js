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
// A hely függőleges rendje (2026-11-29, a tulajdonos kérése: „ne lógjanak egymásba a dolgok”): avatar, alatta külön sorban a
// KERESŐ címke, a név, végül a rang – mindegyik a saját sávjában, köztük térközzel, minden helyen ugyanott.
const SLOT_HEIGHT = 268;
const AVATAR_RADIUS = 48;
const AVATAR_TOP = 18;
const TAG_TOP = AVATAR_TOP + AVATAR_RADIUS * 2 + 12;
const TAG_HEIGHT = 26;
const NAME_BASELINE = TAG_TOP + TAG_HEIGHT + 40;
const PILL_HEIGHT = 40;
const PILL_TOP = NAME_BASELINE + 18;
const HEIGHT = PAD + HEADER_HEIGHT + GAP + SLOT_HEIGHT + PAD;
const AVATAR_TIMEOUT_MS = 2500;
const CACHE_LIMIT = 60;

const COLORS = {
  ...BASE_COLORS,
  owner: '#f5c542',
  member: '#4fe0a0',
  friend: '#9fb3d6',
  slotFill: '#0f1830',
  emptyFill: 'rgba(15, 24, 48, 0.72)',
  emptyLine: 'rgba(200, 214, 240, 0.7)',
  neutralPill: '#33466a',
  neutralInk: '#ffffff',
  avatarFill: '#22324f',
};

const cache = new Map();

function initials(name) {
  const letters = toRenderableText(name).split(/\s+/).filter(Boolean).map((part) => part[0]).join('');
  return (letters || '?').slice(0, 2).toUpperCase();
}

// Átlátszatlan, éles szélű hely-panel a szerepe színével (kereső: arany, jelentkező: zöld, társ: szürkéskék).
function drawSlotPanel(ctx, x, y, width, accent) {
  fillRoundedRect(ctx, x, y, width, SLOT_HEIGHT, 18, COLORS.slotFill);
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, x + 1.5, y + 1.5, width - 3, SLOT_HEIGHT - 3, 17);
  ctx.stroke();
  // Felül egy vékony, erősebb sáv a szerep színével.
  ctx.beginPath();
  drawRoundedRect(ctx, x, y, width, SLOT_HEIGHT, 18);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, width, 6);
  ctx.restore();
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
    drawText(ctx, initials(name), centerX, centeredBaseline(centerY, 34), { size: 34, weight: 800, color: COLORS.text, align: 'center' });
  }
  ctx.save();
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 5;
  drawCirclePath(ctx, centerX, centerY, AVATAR_RADIUS + 2);
  ctx.stroke();
  ctx.restore();
}

function textWidth(ctx, text, size, weight) {
  ctx.save();
  ctx.fontVariationSettings = `"wght" ${weight}`;
  ctx.font = `${weight >= 600 ? 'bold' : 'normal'} ${size}px "Inter", "DejaVu Sans", sans-serif`;
  const width = ctx.measureText(toRenderableText(text)).width;
  ctx.restore();
  return width;
}

// Rang-címke a saját sávjában: Premiernél a rangtábla színével, egyébként semleges.
function drawRankPill(ctx, slot, centerX, top, maxWidth) {
  if (!slot.rankLabel) {
    drawText(ctx, 'rang nélkül', centerX, centeredBaseline(top + PILL_HEIGHT / 2, 20), { size: 20, weight: 600, color: COLORS.secondary, align: 'center', maxWidth });
    return;
  }
  const tier = slot.premier ? premierTier(slot.rankLabel) : null;
  const size = fitSize(ctx, slot.rankLabel, maxWidth - 24, 24, 18, 800);
  const width = Math.min(maxWidth, textWidth(ctx, slot.rankLabel, size, 800) + 26);
  fillRoundedRect(ctx, centerX - width / 2, top, width, PILL_HEIGHT, PILL_HEIGHT / 2, tier?.color ?? COLORS.neutralPill);
  drawText(ctx, slot.rankLabel, centerX, centeredBaseline(top + PILL_HEIGHT / 2, size), {
    size, weight: 800, color: tier?.ink ?? COLORS.neutralInk, align: 'center', maxWidth: maxWidth - 24,
  });
}

function drawTag(ctx, label, centerX, top, fill, ink) {
  const size = 18;
  const width = textWidth(ctx, label, size, 800) + 24;
  fillRoundedRect(ctx, centerX - width / 2, top, width, TAG_HEIGHT, TAG_HEIGHT / 2, fill);
  drawText(ctx, label, centerX, centeredBaseline(top + TAG_HEIGHT / 2, size), { size, weight: 800, color: ink, align: 'center' });
}

function drawName(ctx, name, centerX, y, width) {
  const content = toRenderableText(name);
  const size = fitSize(ctx, content, width - 28, 30, 20, 800);
  drawText(ctx, content, centerX, y + NAME_BASELINE, { size, weight: 800, color: '#ffffff', align: 'center', maxWidth: width - 28 });
}

function drawSlot(ctx, slot, image, x, y, width) {
  const centerX = x + width / 2;
  const avatarY = y + AVATAR_TOP + AVATAR_RADIUS;
  if (slot.kind === 'empty') {
    fillRoundedRect(ctx, x, y, width, SLOT_HEIGHT, 18, COLORS.emptyFill);
    ctx.save();
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = COLORS.emptyLine;
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, x + 1.5, y + 1.5, width - 3, SLOT_HEIGHT - 3, 17);
    ctx.stroke();
    drawCirclePath(ctx, centerX, avatarY, AVATAR_RADIUS);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, '+', centerX, centeredBaseline(avatarY, 48), { size: 48, weight: 700, color: '#dbe6ff', align: 'center' });
    drawText(ctx, 'Szabad hely', centerX, y + NAME_BASELINE, { size: 26, weight: 700, color: '#dbe6ff', align: 'center' });
    return;
  }
  const accent = slot.kind === 'owner' ? COLORS.owner : slot.kind === 'friend' ? COLORS.friend : COLORS.member;
  drawSlotPanel(ctx, x, y, width, accent);
  if (slot.kind === 'friend') {
    drawAvatar(ctx, null, '+1', centerX, avatarY, accent);
    drawTag(ctx, 'TÁRS', centerX, y + TAG_TOP, COLORS.friend, '#0b1830');
    drawName(ctx, 'A kereső társa', centerX, y, width);
    drawText(ctx, 'már vele van', centerX, centeredBaseline(y + PILL_TOP + PILL_HEIGHT / 2, 22), { size: 22, weight: 600, color: COLORS.secondary, align: 'center' });
    return;
  }
  drawAvatar(ctx, image, slot.name, centerX, avatarY, accent);
  if (slot.kind === 'owner') drawTag(ctx, 'KERESŐ', centerX, y + TAG_TOP, COLORS.owner, '#2b2100');
  drawName(ctx, slot.name, centerX, y, width);
  // Rang nélküli módnál (Rush) nincs rang-címke.
  if (slot.ranked !== false) drawRankPill(ctx, slot, centerX, y + PILL_TOP, width - 20);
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
