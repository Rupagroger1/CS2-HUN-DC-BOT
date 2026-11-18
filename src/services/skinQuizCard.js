// A /skinkvíz kártyája: két valódi CS2-skin egymás mellett (képpel, a ritkaság színével), fent a sorozat és a pontok,
// válasz után az árak és hogy melyik a drágább. Ugyanazon a képi családon, mint a többi játék: közös háttér,
// üvegpanelek, Saira betűk; télen a téli dísz is. 1100 px széles, hogy a Discord pontosan a felére kicsinyítse.
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  formatNumber,
  IMAGE_FONT,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba, DISPLAY_FONT } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');
const { imageUrl, formatUsd } = require('./skinQuizPool');

const WIDTH = 1100;
const HEIGHT = 596;
const OUTER_RADIUS = 26;
const PANEL = { y: 104, width: 500, height: 356 };
const PANEL_X = { left: 36, right: WIDTH - 36 - 500 };
const IMAGE_BOX = { width: 340, height: 176, top: 22 };

const COLORS = {
  win: '#3ddc84',
  loss: '#ff5a67',
  gold: '#ffd166',
  muted: 'rgba(226, 233, 247, 0.92)',
  label: 'rgba(255, 255, 255, 0.88)',
  accent: '#7fb4ff',
};

// A ritkaság színe szövegként: világosítva, hogy a sötét háttéren a kicsinyített képen is jól olvasható legyen.
function textTone(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * 0.45);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

// A Steam ritkaság-színei (a tétel típusából, pl. „Covert Rifle”, „★ Extraordinary Gloves”).
function rarityColor(type = '') {
  if (type.includes('★') || /Extraordinary|Contraband/i.test(type)) return '#e4ae39';
  if (/Covert/i.test(type)) return '#eb4b4b';
  if (/Classified/i.test(type)) return '#d32ce6';
  if (/Restricted/i.test(type)) return '#8847ff';
  if (/Mil-Spec/i.test(type)) return '#4b69ff';
  if (/Industrial/i.test(type)) return '#5e98d9';
  return '#b0c3d9';
}

// „★ StatTrak™ Butterfly Knife | Fade (Factory New)” → { weapon: '★ Butterfly Knife', skin: 'Fade', meta: 'Factory New · StatTrak™' }
function describeItem(name = '') {
  let rest = name.trim();
  const star = rest.startsWith('★');
  rest = rest.replace(/^★\s*/, '');
  let tag = null;
  const tagMatch = /^(StatTrak™|Souvenir)\s+/i.exec(rest);
  if (tagMatch) {
    tag = tagMatch[1];
    rest = rest.slice(tagMatch[0].length);
  }
  const wearMatch = /\s*\(([^)]*)\)\s*$/.exec(rest);
  const wear = wearMatch ? wearMatch[1] : null;
  if (wearMatch) rest = rest.slice(0, wearMatch.index);
  const index = rest.indexOf(' | ');
  const weapon = (index < 0 ? rest : rest.slice(0, index)).trim();
  const skin = index < 0 ? '' : rest.slice(index + 3).trim();
  return {
    weapon: `${star ? '★ ' : ''}${weapon}`,
    skin: skin || weapon,
    meta: [wear, tag].filter(Boolean).join(' · '),
  };
}

// --- Skinképek: a letöltött PNG-ket (nem a kibontott képet) tartjuk meg, legfeljebb 150-et, így a memória kicsi marad.
const IMAGE_CACHE_LIMIT = 150;
const IMAGE_TIMEOUT_MS = 3000;
const imageBuffers = new Map();
const inflight = new Map();

async function fetchImageBuffer(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function loadSkinImage(item) {
  const url = imageUrl(item);
  if (!url) return null;
  let buffer = imageBuffers.get(url);
  if (buffer) {
    imageBuffers.delete(url);
    imageBuffers.set(url, buffer);
  } else {
    if (!inflight.has(url)) {
      inflight.set(url, fetchImageBuffer(url).catch(() => null).finally(() => inflight.delete(url)));
    }
    buffer = await inflight.get(url);
    if (!buffer) return null;
    imageBuffers.set(url, buffer);
    while (imageBuffers.size > IMAGE_CACHE_LIMIT) imageBuffers.delete(imageBuffers.keys().next().value);
  }
  try {
    return await loadImage(buffer);
  } catch {
    imageBuffers.delete(url);
    return null;
  }
}

function drawSkinImage(ctx, image, cx, top, label, color) {
  if (image) {
    const scale = Math.min(IMAGE_BOX.width / image.width, IMAGE_BOX.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    ctx.drawImage(image, cx - width / 2, top + (IMAGE_BOX.height - height) / 2, width, height);
    ctx.restore();
    return;
  }
  // Ha a kép nem jött le: a fegyver neve halványan a helyén.
  drawDisplayText(ctx, label, cx, top + IMAGE_BOX.height / 2, {
    size: 48, minSize: 22, maxWidth: IMAGE_BOX.width, color: rgba(color, 0.55), align: 'center', spacing: 2,
  });
}

function drawTag(ctx, text, x, y, color, { alignRight = false } = {}) {
  ctx.save();
  ctx.font = `900 22px ${DISPLAY_FONT}`;
  const width = Math.max(110, ctx.measureText(text).width + text.length * 2 + 36);
  ctx.restore();
  const left = alignRight ? x - width : x;
  fillRoundedRect(ctx, left, y, width, 40, 20, rgba(color, 0.32), rgba(color, 0.95));
  drawDisplayText(ctx, text, left + width / 2, y + 20, { size: 22, color: '#ffffff', align: 'center', spacing: 2 });
}

function drawSide(ctx, side, view) {
  const item = view[side];
  const image = side === 'left' ? view.leftImage : view.rightImage;
  const x = PANEL_X[side];
  const { y, width, height } = PANEL;
  const cx = x + width / 2;
  const color = rarityColor(item?.type);
  const info = describeItem(item?.name);
  const revealed = view.phase !== 'question';
  const pricier = view.left && view.right
    ? (view.left.price >= view.right.price ? 'left' : 'right')
    : null;
  const isPricier = revealed && pricier === side;
  const chosen = view.chosen === side;

  ctx.save();
  if (revealed && !isPricier) ctx.globalAlpha = 0.82;
  drawPanel(ctx, x, y, width, height);
  // Ritkaság-sáv és fény a kép mögött.
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, 22);
  ctx.clip();
  const glow = ctx.createRadialGradient(cx, y + IMAGE_BOX.top + IMAGE_BOX.height / 2, 10, cx, y + IMAGE_BOX.top + IMAGE_BOX.height / 2, 260);
  glow.addColorStop(0, rgba(color, 0.32));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, 5);
  ctx.restore();

  drawSkinImage(ctx, image, cx, y + IMAGE_BOX.top, info.weapon.replace(/^★\s*/, ''), color);
  drawPlainText(ctx, info.weapon, cx, y + 256, { size: 24, weight: 700, color: COLORS.muted, align: 'center', maxWidth: width - 40 });
  drawPlainText(ctx, info.skin, cx, y + 291, { size: 32, weight: 800, color: '#ffffff', align: 'center', maxWidth: width - 40 });
  if (info.meta) drawPlainText(ctx, info.meta, cx, y + 326, { size: 22, weight: 700, color: textTone(color), align: 'center', maxWidth: width - 40 });
  ctx.restore();

  if (revealed) {
    // Az ár a kép alján, sötét kapszulában.
    const priceText = formatUsd(item.price);
    const pillWidth = 210;
    fillRoundedRect(ctx, cx - pillWidth / 2, y + 180, pillWidth, 52, 26, 'rgba(6, 10, 22, 0.82)', rgba(isPricier ? COLORS.win : '#ffffff', isPricier ? 0.9 : 0.25));
    drawDisplayText(ctx, priceText, cx, y + 206, {
      size: 38, minSize: 24, maxWidth: pillWidth - 24, color: isPricier ? COLORS.win : 'rgba(255, 255, 255, 0.8)', align: 'center',
    });
    if (isPricier) drawTag(ctx, 'DRÁGÁBB', x + 16, y + 16, COLORS.win);
  }
  // A választott oldal kerete: zöld, ha eltalálta, piros, ha nem; kérdés közben nincs.
  if (revealed && chosen) {
    const good = isPricier;
    ctx.save();
    ctx.lineWidth = 4;
    ctx.strokeStyle = good ? COLORS.win : COLORS.loss;
    ctx.shadowColor = rgba(good ? COLORS.win : COLORS.loss, 0.7);
    ctx.shadowBlur = 18;
    drawRoundedRect(ctx, x + 2, y + 2, width - 4, height - 4, 22);
    ctx.stroke();
    ctx.restore();
    drawTag(ctx, good ? 'A TIPPED ✓' : 'A TIPPED ✗', x + width - 16, y + 16, good ? COLORS.win : COLORS.loss, { alignRight: true });
  }
}

function subtitle(view) {
  switch (view.phase) {
    case 'question': return 'Melyik skin drágább a Steam piacon? Nyomd meg az alatta lévő gombot.';
    case 'correct': return `Helyes! +${formatNumber(view.gained ?? 0)} pont. Jön a következő pár…`;
    case 'timeout': return `Lejárt az idő. A sorozatod: ${formatNumber(view.streak)} (${formatNumber(view.points)} pont).`;
    default: return `Nem talált! A sorozatod: ${formatNumber(view.streak)} (${formatNumber(view.points)} pont).`;
  }
}

function drawChip(ctx, label, value, right, y, color) {
  ctx.save();
  ctx.font = `900 22px ${DISPLAY_FONT}`;
  const labelWidth = ctx.measureText(label).width + Math.max(0, label.length - 1) * 2;
  ctx.font = `800 28px ${IMAGE_FONT}`;
  const valueWidth = ctx.measureText(String(value)).width;
  ctx.restore();
  const width = labelWidth + valueWidth + 52;
  const x = right - width;
  fillRoundedRect(ctx, x, y, width, 52, 26, 'rgba(10, 16, 32, 0.7)', rgba(color, 0.7));
  drawDisplayText(ctx, label, x + 20, y + 26, { size: 22, color: COLORS.label, spacing: 2 });
  drawPlainText(ctx, String(value), x + 32 + labelWidth, y + 26, { size: 28, weight: 800, color, align: 'left', maxWidth: valueWidth + 4 });
  return x;
}

// view: { phase: 'question'|'correct'|'wrong'|'timeout', left, right, leftImage, rightImage, chosen, streak, points,
//         gained, best, pricesAt }
async function renderSkinQuizCard(view) {
  ensureDisplayFont();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);

  const accent = { question: COLORS.accent, correct: COLORS.win }[view.phase] ?? COLORS.loss;
  const glow = ctx.createRadialGradient(WIDTH / 2, 40, 10, WIDTH / 2, 40, 520);
  glow.addColorStop(0, rgba(accent, 0.2));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Fejléc: cím balra, sorozat / pont / rekord jobbra.
  const title = { question: 'MELYIK DRÁGÁBB?', correct: 'HELYES!' }[view.phase] ?? (view.phase === 'timeout' ? 'LEJÁRT AZ IDŐ' : 'NEM TALÁLT!');
  let chipLeft = WIDTH - 40;
  chipLeft = drawChip(ctx, 'REKORD', formatNumber(Math.max(view.best ?? 0, view.streak ?? 0)), chipLeft, 26, COLORS.gold) - 12;
  chipLeft = drawChip(ctx, 'PONT', formatNumber(view.points ?? 0), chipLeft, 26, '#ffffff') - 12;
  chipLeft = drawChip(ctx, 'SOROZAT', formatNumber(view.streak ?? 0), chipLeft, 26, accent) - 12;
  drawDisplayText(ctx, title, 40, 52, {
    size: 46, minSize: 28, maxWidth: chipLeft - 60, color: '#ffffff', spacing: 3, glow: { color: rgba(accent, 0.6), blur: 22 },
  });

  drawSide(ctx, 'left', view);
  drawSide(ctx, 'right', view);

  // VS középen.
  const vsY = PANEL.y + 140;
  ctx.save();
  ctx.beginPath();
  ctx.arc(WIDTH / 2, vsY, 30, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8, 12, 26, 0.92)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(accent, 0.8);
  ctx.stroke();
  ctx.restore();
  drawDisplayText(ctx, 'VS', WIDTH / 2, vsY, { size: 24, color: '#ffffff', align: 'center', spacing: 1 });
  if (view.phase === 'correct') {
    drawSparkle(ctx, WIDTH / 2 + 34, vsY - 34, 10, COLORS.gold);
  }

  // Lábléc: magyarázó sor és a forrás.
  drawPanel(ctx, 36, 476, WIDTH - 72, 96);
  drawPlainText(ctx, subtitle(view), WIDTH / 2, 506, {
    size: 25, weight: 700, color: view.phase === 'wrong' || view.phase === 'timeout' ? '#ffd6da' : '#eef4ff', align: 'center', maxWidth: WIDTH - 120,
  });
  const date = view.pricesAt ? new Date(view.pricesAt) : null;
  const dateText = date && Number.isFinite(date.getTime())
    ? `, ${date.getUTCFullYear()}. ${String(date.getUTCMonth() + 1).padStart(2, '0')}. ${String(date.getUTCDate()).padStart(2, '0')}.`
    : '';
  drawPlainText(ctx, `Árak: Steam piac, legalacsonyabb eladási ár (USD)${dateText}`, WIDTH / 2, 545, {
    size: 22, weight: 700, color: 'rgba(214, 224, 242, 0.84)', align: 'center', maxWidth: WIDTH - 120,
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  rarityColor,
  describeItem,
  loadSkinImage,
  renderSkinQuizCard,
};
