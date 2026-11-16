// A /blackjack asztala képként (2026-11-16, a tulajdonos kérése: „teljes körű frissítés, valami brutál komoly”).
// Ugyanazon a képi családon van, mint a /nyerőgép és a szintlépés-kártya (közös háttér, Saira számok, üvegpanelek, télen a
// közös téli dísz); 1100 px széles, hogy a Discord pontosan a felére kicsinyítse, és a lapok így is jól olvashatók legyenek.
//
// Bal oldalt a filc asztal: felül az osztó (vagy párbajban az egyik játékos), alul a játékos keze(i), a lapok enyhén
// legyezve, a tét zsetonként a kéz mellett; jobb oldalt három mutató-csempe (tét, kifizetés, egyenleg). A lapokat és a
// színjeleket (♠♥♦♣) a kód rajzolja, nem betűtípusból jönnek, így a szerveren sem múlnak egy rendszerbetűn.
//
// A kép csak megjelenítés: minden adat a parancsból (src/commands/blackjack.js) jön, a kép szöveges leírása (alt-szöveg)
// is ott készül.
const { createCanvas } = require('@napi-rs/canvas');
const {
  IMAGE_FONT,
  IMAGE_MUTED,
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  truncateToWidth,
  formatCompactNumber,
} = require('./leaderboardCard');
const { DISPLAY_FONT, ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');

const WIDTH = 1100;
const HEIGHT = 620;
const OUTER_RADIUS = 26;
const TABLE = { x: 32, y: 120, width: 780, height: 472, radius: 40, rail: 14 };
const FELT = {
  x: TABLE.x + TABLE.rail,
  y: TABLE.y + TABLE.rail,
  width: TABLE.width - TABLE.rail * 2,
  height: TABLE.height - TABLE.rail * 2,
  radius: TABLE.radius - TABLE.rail + 4,
};
const SIDE = { x: TABLE.x + TABLE.width + 20, width: WIDTH - (TABLE.x + TABLE.width + 20) - 32 };
const TILE_GAP = 14;
const TILE_HEIGHT = (TABLE.height - TILE_GAP * 2) / 3;
const CARD_W = 100;
const CARD_H = 140;
const CARD_R = 11;
const CARD_STEP = 64;

const RED = '#d0323f';
const BLACK = '#121826';

// Hangulat (a cím, a fények és a kiemelések színe) a kör állapota szerint.
const TONES = {
  play: { accent: '#7fb4ff', glow: 0.16, title: '#ffffff' },
  dealer: { accent: '#9fc4ff', glow: 0.14, title: '#ffffff' },
  win: { accent: '#ffd166', glow: 0.3, title: '#fff3c4' },
  natural: { accent: '#ffd94a', glow: 0.5, title: '#fff6cf', sparkles: 18 },
  push: { accent: '#a9c4ee', glow: 0.18, title: 'rgba(230, 238, 252, 0.95)' },
  lose: { accent: '#ff7b86', glow: 0.18, title: 'rgba(255, 214, 218, 0.95)' },
};

const VALUE_COLORS = {
  positive: '#8af0c6',
  negative: '#fdb4b4',
  neutral: '#d6deeb',
  gold: '#ffd166',
  muted: 'rgba(214, 224, 242, 0.55)',
};

function mixHex(hex, target, t) {
  const parse = (value) => {
    const n = Number.parseInt(String(value).replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const from = parse(hex);
  const to = parse(target);
  const channel = (index) => Math.round(from[index] + (to[index] - from[index]) * t);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function makeRandom(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// --- Szöveg ------------------------------------------------------------------------------------------

// Saira (vastag, keskeny) felirat: a látható betűk kerülnek a midY köré; ha nem fér ki, kisebb lesz.
function drawDisplayText(ctx, text, x, midY, {
  size, minSize = 18, maxWidth = Infinity, color = '#ffffff', align = 'left', glow = null, spacing = 0,
}) {
  ctx.save();
  let fontSize = size;
  ctx.font = `900 ${fontSize}px ${DISPLAY_FONT}`;
  const chars = Array.from(String(text));
  const measure = () => {
    const widths = chars.map((char) => ctx.measureText(char).width);
    return { widths, total: widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, chars.length - 1) };
  };
  let measured = measure();
  while (fontSize > minSize && measured.total > maxWidth) {
    fontSize -= 1;
    ctx.font = `900 ${fontSize}px ${DISPLAY_FONT}`;
    measured = measure();
  }
  const metrics = ctx.measureText(String(text).replace(/[^\p{L}\p{N}]/gu, '') || 'H');
  const baseline = midY + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  const start = align === 'center' ? x - measured.total / 2 : (align === 'right' ? x - measured.total : x);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const paint = (blur, blurColor) => {
    ctx.fillStyle = color;
    ctx.shadowColor = blurColor ?? 'transparent';
    ctx.shadowBlur = blur;
    let at = start;
    chars.forEach((char, index) => {
      ctx.fillText(char, at, baseline);
      at += measured.widths[index] + spacing;
    });
  };
  if (glow) paint(glow.blur, glow.color);
  paint(0, null);
  ctx.restore();
  return measured.total;
}

// Nevek és apró szövegek: a rendszer betűjével (a Saira nem ismer minden karaktert, egy név pedig bármi lehet).
function drawPlainText(ctx, text, x, midY, {
  size = 22, weight = 600, color = IMAGE_MUTED, align = 'left', maxWidth = 400,
} = {}) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${IMAGE_FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, String(text ?? ''), maxWidth), x, midY);
  ctx.restore();
}

// --- Színjelek ----------------------------------------------------------------------------------------

function fillCircle(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function fillPolygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([px, py], index) => (index ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.fill();
}

// A színjel a (cx, cy) középpont körül, s = teljes magasság.
function drawSuit(ctx, suit, cx, cy, s, color) {
  ctx.save();
  ctx.fillStyle = color;
  if (suit === '♦') {
    fillPolygon(ctx, [[cx, cy - s / 2], [cx + s * 0.38, cy], [cx, cy + s / 2], [cx - s * 0.38, cy]]);
  } else if (suit === '♥') {
    const r = s * 0.265;
    fillCircle(ctx, cx - r * 0.92, cy - s * 0.15, r);
    fillCircle(ctx, cx + r * 0.92, cy - s * 0.15, r);
    fillPolygon(ctx, [[cx - r * 1.88, cy - s * 0.09], [cx + r * 1.88, cy - s * 0.09], [cx, cy + s * 0.46]]);
  } else if (suit === '♠') {
    const r = s * 0.25;
    fillCircle(ctx, cx - r * 0.92, cy + s * 0.05, r);
    fillCircle(ctx, cx + r * 0.92, cy + s * 0.05, r);
    fillPolygon(ctx, [[cx - r * 1.88, cy - s * 0.01], [cx + r * 1.88, cy - s * 0.01], [cx, cy - s * 0.47]]);
    fillPolygon(ctx, [[cx, cy + s * 0.04], [cx - s * 0.17, cy + s * 0.47], [cx + s * 0.17, cy + s * 0.47]]);
  } else {
    const r = s * 0.205;
    fillCircle(ctx, cx, cy - s * 0.22, r);
    fillCircle(ctx, cx - s * 0.225, cy + s * 0.07, r);
    fillCircle(ctx, cx + s * 0.225, cy + s * 0.07, r);
    fillCircle(ctx, cx, cy + s * 0.02, r * 0.6);
    fillPolygon(ctx, [[cx, cy], [cx - s * 0.16, cy + s * 0.47], [cx + s * 0.16, cy + s * 0.47]]);
  }
  ctx.restore();
}

function suitColor(suit) {
  return suit === '♥' || suit === '♦' ? RED : BLACK;
}

// --- Lapok -------------------------------------------------------------------------------------------

function drawCardShadow(ctx, x, y) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  fillRoundedRect(ctx, x, y, CARD_W, CARD_H, CARD_R, '#000000');
  ctx.restore();
}

function drawCardFace(ctx, x, y, card) {
  drawCardShadow(ctx, x, y);
  const face = ctx.createLinearGradient(x, y, x, y + CARD_H);
  face.addColorStop(0, '#ffffff');
  face.addColorStop(1, '#e9edf4');
  fillRoundedRect(ctx, x, y, CARD_W, CARD_H, CARD_R, face, 'rgba(10, 20, 40, 0.25)');

  const color = suitColor(card.suit);
  const label = String(card.label);
  const corner = (cx, cy) => {
    drawDisplayText(ctx, label, cx, cy, { size: label.length > 1 ? 30 : 34, color, align: 'center', spacing: label.length > 1 ? -2 : 0 });
    drawSuit(ctx, card.suit, cx, cy + 30, 18, color);
  };
  corner(x + 19, y + 22);
  ctx.save();
  ctx.translate(x + CARD_W, y + CARD_H);
  ctx.rotate(Math.PI);
  corner(19, 22);
  ctx.restore();

  const cx = x + CARD_W / 2;
  const cy = y + CARD_H / 2;
  if (['J', 'Q', 'K'].includes(label)) {
    const inner = { x: x + 26, y: y + 26, width: CARD_W - 52, height: CARD_H - 52 };
    fillRoundedRect(ctx, inner.x, inner.y, inner.width, inner.height, 7, rgba(color === RED ? '#d0323f' : '#1d2b4a', 0.09), rgba(color === RED ? '#d0323f' : '#1d2b4a', 0.45));
    drawDisplayText(ctx, label, cx, cy - 8, { size: 50, color, align: 'center' });
    drawSuit(ctx, card.suit, cx, cy + 28, 18, color);
  } else if (label === 'A') {
    drawSuit(ctx, card.suit, cx, cy + 2, 52, color);
  } else {
    drawSuit(ctx, card.suit, cx, cy + 2, 40, color);
  }
}

function drawCardBack(ctx, x, y) {
  drawCardShadow(ctx, x, y);
  const back = ctx.createLinearGradient(x, y, x + CARD_W, y + CARD_H);
  back.addColorStop(0, '#24478e');
  back.addColorStop(1, '#0d1c40');
  fillRoundedRect(ctx, x, y, CARD_W, CARD_H, CARD_R, back);
  ctx.save();
  drawRoundedRect(ctx, x + 7, y + 7, CARD_W - 14, CARD_H - 14, CARD_R - 5);
  ctx.clip();
  ctx.strokeStyle = 'rgba(160, 200, 255, 0.16)';
  ctx.lineWidth = 1.5;
  for (let offset = -CARD_H; offset < CARD_W + CARD_H; offset += 13) {
    ctx.beginPath();
    ctx.moveTo(x + offset, y);
    ctx.lineTo(x + offset + CARD_H, y + CARD_H);
    ctx.moveTo(x + offset + CARD_H, y);
    ctx.lineTo(x + offset, y + CARD_H);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  drawRoundedRect(ctx, x + 7, y + 7, CARD_W - 14, CARD_H - 14, CARD_R - 5);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  // Embléma középen.
  const cx = x + CARD_W / 2;
  const cy = y + CARD_H / 2;
  ctx.save();
  ctx.fillStyle = '#0c1a3a';
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 27, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  drawDisplayText(ctx, 'CS2', cx, cy - 6, { size: 22, color: '#ffffff', align: 'center' });
  drawDisplayText(ctx, 'HUN', cx, cy + 12, { size: 14, color: '#ffd166', align: 'center', spacing: 2 });
}

// Egy kéz lapjai legyezve, a (centerX, top) pont köré; a szélesség korlátja miatt sok lapnál sűrűbb.
function handLayout(count, centerX, maxWidth) {
  const step = count > 1 ? Math.min(CARD_STEP, (maxWidth - CARD_W) / (count - 1)) : 0;
  const total = CARD_W + step * Math.max(0, count - 1);
  return { step, left: centerX - total / 2, total };
}

function drawHand(ctx, cards, centerX, top, maxWidth) {
  const { step, left, total } = handLayout(cards.length, centerX, maxWidth);
  const middle = (cards.length - 1) / 2;
  cards.forEach((card, index) => {
    const x = left + index * step;
    const tilt = (index - middle) * 0.035;
    const lift = Math.abs(index - middle) * 3;
    ctx.save();
    ctx.translate(x + CARD_W / 2, top + CARD_H / 2 + lift);
    ctx.rotate(tilt);
    if (card.hidden) drawCardBack(ctx, -CARD_W / 2, -CARD_H / 2);
    else drawCardFace(ctx, -CARD_W / 2, -CARD_H / 2, card);
    ctx.restore();
  });
  return { left, right: left + total };
}

// --- Asztal -------------------------------------------------------------------------------------------

function drawTable(ctx, accent) {
  // Perem: sötétkék, fényes felső éllel (a kártyacsalád színeiben).
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 10;
  const rail = ctx.createLinearGradient(TABLE.x, TABLE.y, TABLE.x, TABLE.y + TABLE.height);
  rail.addColorStop(0, '#2b4372');
  rail.addColorStop(0.5, '#15233f');
  rail.addColorStop(1, '#0b1428');
  drawRoundedRect(ctx, TABLE.x, TABLE.y, TABLE.width, TABLE.height, TABLE.radius);
  ctx.fillStyle = rail;
  ctx.fill();
  ctx.restore();
  ctx.save();
  drawRoundedRect(ctx, TABLE.x + 1.5, TABLE.y + 1.5, TABLE.width - 3, TABLE.height - 3, TABLE.radius - 1);
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(accent, 0.35);
  ctx.stroke();
  ctx.restore();

  // Filc: mélyzöld, középen világosabb, a széleken sötétedik.
  ctx.save();
  drawRoundedRect(ctx, FELT.x, FELT.y, FELT.width, FELT.height, FELT.radius);
  ctx.clip();
  const cx = FELT.x + FELT.width / 2;
  const cy = FELT.y + FELT.height / 2;
  const felt = ctx.createRadialGradient(cx, cy - 40, 30, cx, cy, FELT.width * 0.62);
  felt.addColorStop(0, '#16805f');
  felt.addColorStop(0.55, '#0d5a45');
  felt.addColorStop(1, '#06322a');
  ctx.fillStyle = felt;
  ctx.fillRect(FELT.x, FELT.y, FELT.width, FELT.height);
  // Finom szövet-textúra.
  const random = makeRandom(7);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  for (let i = 0; i < 900; i += 1) {
    ctx.fillRect(FELT.x + random() * FELT.width, FELT.y + random() * FELT.height, 1.5, 1.5);
  }
  ctx.restore();

  // Belső arany szegély.
  ctx.save();
  drawRoundedRect(ctx, FELT.x + 10, FELT.y + 10, FELT.width - 20, FELT.height - 20, FELT.radius - 8);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 220, 150, 0.28)';
  ctx.stroke();
  ctx.restore();
}

// Íves felirat a filc közepén (mint a valódi asztalokon).
function drawArcText(ctx, text, cx, cy, radius, { size = 18, color = 'rgba(255, 232, 180, 0.42)', spacing = 3 } = {}) {
  ensureDisplayFont();
  ctx.save();
  ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width + spacing);
  const total = widths.reduce((sum, width) => sum + width, 0);
  let angle = Math.PI / 2 + total / radius / 2;
  chars.forEach((char, index) => {
    const step = widths[index] / radius;
    angle -= step / 2;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.rotate(angle - Math.PI / 2);
    ctx.fillText(char, 0, 0);
    ctx.restore();
    angle -= step / 2;
  });
  ctx.restore();
}

function drawPill(ctx, text, cx, midY, { fill, color = '#ffffff', stroke = null, size = 24, minWidth = 56, glow = null }) {
  ensureDisplayFont();
  ctx.save();
  ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
  const width = Math.max(minWidth, ctx.measureText(text).width + 28);
  const height = size + 16;
  ctx.restore();
  ctx.save();
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
  }
  fillRoundedRect(ctx, cx - width / 2, midY - height / 2, width, height, height / 2, fill, stroke);
  ctx.restore();
  drawDisplayText(ctx, text, cx, midY, { size, color, align: 'center' });
  return width;
}

function pillWidth(ctx, text, size) {
  ensureDisplayFont();
  ctx.save();
  ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
  const width = ctx.measureText(String(text)).width + 28;
  ctx.restore();
  return width;
}

function measureLabel(ctx, text, plain) {
  ctx.save();
  if (plain) {
    ctx.font = `700 22px ${IMAGE_FONT}`;
    const width = ctx.measureText(String(text)).width;
    ctx.restore();
    return width;
  }
  ensureDisplayFont();
  ctx.font = `900 22px ${DISPLAY_FONT}`;
  const width = ctx.measureText(String(text)).width + 6 * Math.max(0, Array.from(String(text)).length - 1);
  ctx.restore();
  return width;
}

// Kör alakú zseton a kéz mellett, rajta a tét röviden; duplázásnál két zseton egymáson.
function drawChips(ctx, cx, cy, amount, count, accent) {
  for (let index = count - 1; index >= 0; index -= 1) {
    const y = cy - index * 9;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = mixHex(accent, '#1a1030', 0.45);
    ctx.beginPath();
    ctx.arc(cx, y, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Szegély-csíkok.
    ctx.save();
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    for (let stripe = 0; stripe < 6; stripe += 1) {
      const start = (Math.PI / 3) * stripe + 0.12;
      ctx.beginPath();
      ctx.arc(cx, y, 28.5, start, start + 0.38);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.fillStyle = mixHex(accent, '#0b1020', 0.6);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, y, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  drawDisplayText(ctx, formatCompactNumber(amount).replace(/\s/g, ' '), cx, cy - (count - 1) * 9, {
    size: 17, minSize: 10, maxWidth: 38, color: '#ffffff', align: 'center',
  });
}

const RESULT_PILL = {
  win: { fill: 'rgba(255, 209, 102, 0.95)', color: '#2a1d00' },
  natural: { fill: 'rgba(255, 217, 74, 0.98)', color: '#2a1d00' },
  push: { fill: 'rgba(169, 196, 238, 0.92)', color: '#0d1a33' },
  lose: { fill: 'rgba(255, 123, 134, 0.92)', color: '#2a0006' },
  bust: { fill: 'rgba(255, 123, 134, 0.92)', color: '#2a0006' },
};

// Egy sáv (osztó vagy játékos): felirat + érték-jelvény, alatta/fölötte a kéz(ek).
// row: { label, hands: [{ cards, valueText, valueTone, active, result: { text, tone } | null, chips: { amount, count } | null }] }
function drawRow(ctx, row, { cardsTop, labelY, accent }) {
  const hands = row.hands ?? [];
  const slots = Math.max(1, hands.length);
  const slotWidth = (FELT.width - 40) / slots;
  hands.forEach((hand, index) => {
    const slotLeft = FELT.x + 20 + slotWidth * index;
    const chipSpace = hand.chips ? 78 : 0;
    const centerX = slotLeft + chipSpace / 2 + slotWidth / 2;
    const maxWidth = slotWidth - chipSpace - 24;

    if (hand.active && (hands.length > 1 || row.highlightActive)) {
      // Szoros keret a lapok (és a zseton) köré, hogy a filc felirata szabad maradjon.
      const layout = handLayout(hand.cards.length, centerX, maxWidth);
      const boxLeft = layout.left - (hand.chips ? 92 : 14);
      const boxRight = layout.left + layout.total + 14;
      ctx.save();
      ctx.shadowColor = rgba(accent, 0.8);
      ctx.shadowBlur = 24;
      drawRoundedRect(ctx, boxLeft, cardsTop - 10, boxRight - boxLeft, CARD_H + 20, 18);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = rgba(accent, 0.9);
      ctx.stroke();
      ctx.restore();
    }

    const bounds = drawHand(ctx, hand.cards, centerX, cardsTop, maxWidth);
    if (hand.chips) {
      drawChips(ctx, bounds.left - 46, cardsTop + CARD_H / 2 + 8, hand.chips.amount, hand.chips.count, accent);
    }

    // Felirat, érték és (a kör végén) az eredmény egy sorban a kéz fölött/alatt, középre.
    const tone = hand.valueTone ?? 'normal';
    const pillStyle = tone === 'bust'
      ? { fill: 'rgba(255, 123, 134, 0.95)', color: '#2a0006' }
      : tone === 'gold'
        ? { fill: 'rgba(255, 209, 102, 0.97)', color: '#2a1d00', glow: 'rgba(255, 209, 102, 0.8)' }
        : { fill: 'rgba(7, 22, 18, 0.72)', color: '#ffffff', stroke: 'rgba(255, 255, 255, 0.28)' };
    const labelText = hands.length > 1 ? `${index + 1}. KÉZ` : row.label;
    const valueWidth = Math.max(76, pillWidth(ctx, hand.valueText, 22));
    // Osztott kezeknél nincs hely egy sorban: ott az eredmény a lapokra kerül, mint egy pecsét.
    const inlineResult = hand.result && hands.length === 1;
    const resultWidth = hand.result ? pillWidth(ctx, hand.result.text, 20) : 0;
    const pillsWidth = valueWidth + (inlineResult ? 10 + resultWidth : 0);
    const labelWidth = Math.max(40, Math.min(measureLabel(ctx, labelText, row.plainLabel && hands.length === 1), maxWidth - pillsWidth - 12));
    const groupLeft = centerX - (labelWidth + 12 + pillsWidth) / 2;
    if (row.plainLabel && hands.length === 1) {
      drawPlainText(ctx, labelText, groupLeft + labelWidth, labelY, {
        size: 22, weight: 700, color: 'rgba(240, 246, 255, 0.92)', align: 'right', maxWidth: labelWidth,
      });
    } else {
      drawDisplayText(ctx, labelText, groupLeft, labelY, {
        size: 22, minSize: 14, maxWidth: labelWidth, color: 'rgba(240, 246, 255, 0.85)', spacing: 6,
      });
    }
    const valueX = groupLeft + labelWidth + 12;
    drawPill(ctx, hand.valueText, valueX + valueWidth / 2, labelY, { size: 22, minWidth: valueWidth, ...pillStyle });
    if (hand.result) {
      const style = RESULT_PILL[hand.result.tone] ?? RESULT_PILL.push;
      const pillX = inlineResult ? valueX + valueWidth + 10 + resultWidth / 2 : (bounds.left + bounds.right) / 2;
      const pillY = inlineResult ? labelY : cardsTop + CARD_H / 2;
      drawPill(ctx, hand.result.text, pillX, pillY, {
        size: 20,
        minWidth: resultWidth,
        fill: style.fill,
        color: style.color,
        glow: hand.result.tone === 'win' || hand.result.tone === 'natural' ? 'rgba(255, 209, 102, 0.7)' : null,
      });
    }
  });
}

// --- Csempék ------------------------------------------------------------------------------------------

function drawTile(ctx, y, tile, accent) {
  const x = SIDE.x;
  const width = SIDE.width;
  const highlight = tile.highlight ? accent : null;
  if (highlight) {
    ctx.save();
    ctx.shadowColor = rgba(highlight, 0.55);
    ctx.shadowBlur = 26;
    fillRoundedRect(ctx, x, y, width, TILE_HEIGHT, 20, 'rgba(18, 31, 55, 0.9)');
    ctx.restore();
  }
  drawPanel(ctx, x, y, width, TILE_HEIGHT);
  if (highlight) {
    ctx.save();
    drawRoundedRect(ctx, x + 1, y + 1, width - 2, TILE_HEIGHT - 2, 19);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(highlight, 0.85);
    ctx.stroke();
    ctx.restore();
  }
  const innerX = x + 20;
  const innerWidth = width - 40;
  drawDisplayText(ctx, tile.label, innerX, y + 32, {
    size: 24, minSize: 16, maxWidth: innerWidth, color: 'rgba(255, 255, 255, 0.7)', spacing: 4,
  });
  if (tile.plainValue) {
    drawPlainText(ctx, tile.value, innerX, y + 80, {
      size: 32, weight: 700, color: tile.valueColor ?? '#ffffff', maxWidth: innerWidth,
    });
  } else {
    drawDisplayText(ctx, tile.value, innerX, y + 80, {
      size: 58, minSize: 26, maxWidth: innerWidth, color: tile.valueColor ?? '#ffffff',
      glow: highlight ? { color: rgba(highlight, 0.55), blur: 20 } : null,
    });
  }
  if (tile.sub) {
    drawPlainText(ctx, tile.sub, innerX, y + TILE_HEIGHT - 26, { size: 19, maxWidth: innerWidth });
  }
}

function drawSparkle(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(size * 0.12, -size * 0.12, size, 0);
  ctx.quadraticCurveTo(size * 0.12, size * 0.12, 0, size);
  ctx.quadraticCurveTo(-size * 0.12, size * 0.12, -size, 0);
  ctx.quadraticCurveTo(-size * 0.12, -size * 0.12, 0, -size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// --- Kártya -------------------------------------------------------------------------------------------

// state: {
//   title: 'NYERTÉL',                       // a nagy állapotfelirat
//   tone: 'play' | 'dealer' | 'win' | 'natural' | 'push' | 'lose',
//   heading: 'BLACKJACK',                   // bal felső kis felirat
//   player: 'Név',                          // jobb felső sor
//   info: '3. kör · nettó +12 400',         // jobb felső második sor
//   feltText: '…' | undefined,              // íves felirat a filcen (2026-11-17 óta a tulajdonos kérésére nincs: tiszta filc)
//   top: row, bottom: row,                  // lásd drawRow
//   tiles: [{ label, value, sub, valueColor, highlight, plainValue }] × 3,
//   seed: szám,
// }
async function renderBlackjackTable(state) {
  ensureDisplayFont();
  const tone = TONES[state.tone] ?? TONES.play;
  const { accent } = tone;

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, HEIGHT, OUTER_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.5)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawSeasonDecor(ctx, WIDTH, HEIGHT);
  const aura = ctx.createRadialGradient(TABLE.x + TABLE.width / 2, TABLE.y + TABLE.height / 2, 30, TABLE.x + TABLE.width / 2, TABLE.y + TABLE.height / 2, 560);
  aura.addColorStop(0, rgba(accent, tone.glow));
  aura.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const topGlow = ctx.createRadialGradient(WIDTH / 2, 56, 10, WIDTH / 2, 56, 360);
  topGlow.addColorStop(0, rgba(accent, tone.glow * 0.8));
  topGlow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, WIDTH, 160);

  // Fejléc: bal oldalt a játék neve, középen az állapot, jobb oldalt a játékos és a munkamenet.
  const headerMid = 60;
  drawSuit(ctx, '♠', 50, headerMid - 13, 20, 'rgba(255, 255, 255, 0.85)');
  drawSuit(ctx, '♥', 74, headerMid - 13, 20, '#ff6b78');
  drawSuit(ctx, '♣', 50, headerMid + 13, 20, 'rgba(255, 255, 255, 0.85)');
  drawSuit(ctx, '♦', 74, headerMid + 13, 20, '#ff6b78');
  drawDisplayText(ctx, state.heading ?? 'BLACKJACK', 96, headerMid, {
    size: 30, minSize: 20, maxWidth: 190, color: 'rgba(255, 255, 255, 0.9)', spacing: 4,
  });
  drawDisplayText(ctx, state.title, WIDTH / 2, headerMid, {
    size: 70, minSize: 38, maxWidth: 520, color: tone.title, align: 'center', spacing: 8,
    glow: { color: rgba(accent, 0.75), blur: 30 },
  });
  if (state.player) {
    drawPlainText(ctx, state.player, WIDTH - 36, headerMid - 16, {
      size: 24, weight: 700, color: 'rgba(240, 246, 255, 0.95)', align: 'right', maxWidth: 250,
    });
  }
  if (state.info) {
    drawPlainText(ctx, state.info, WIDTH - 36, headerMid + 16, { size: 18, align: 'right', maxWidth: 250 });
  }

  drawTable(ctx, accent);
  if (state.feltText) {
    drawArcText(ctx, state.feltText, FELT.x + FELT.width / 2, FELT.y + FELT.height / 2 - 880, 900);
  }

  const topCards = FELT.y + 56;
  const bottomCards = FELT.y + FELT.height - CARD_H - 56;
  if (state.top) drawRow(ctx, state.top, { cardsTop: topCards, labelY: FELT.y + 30, accent });
  if (state.bottom) drawRow(ctx, state.bottom, { cardsTop: bottomCards, labelY: FELT.y + FELT.height - 30, accent });

  (state.tiles ?? []).slice(0, 3).forEach((tile, index) => {
    drawTile(ctx, TABLE.y + index * (TILE_HEIGHT + TILE_GAP), tile, accent);
  });

  if (tone.sparkles) {
    const random = makeRandom((state.seed ?? 1) * 31 + 5);
    const palette = [accent, '#ffffff', '#ffe9a6'];
    for (let index = 0; index < tone.sparkles; index += 1) {
      const sx = WIDTH / 2 - 300 + random() * 600;
      const sy = 14 + random() * 96;
      if (Math.abs(sx - WIDTH / 2) < 220 && sy > 30 && sy < 92) continue;
      drawSparkle(ctx, sx, sy, 6 + random() * 11, palette[index % palette.length]);
    }
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  WIDTH,
  HEIGHT,
  VALUE_COLORS,
  renderBlackjackTable,
  // A nyereményjáték kártyái (giveawayCard.js) is ezeket a szövegrajzolókat használják.
  drawDisplayText,
  drawPlainText,
  drawSparkle,
};
