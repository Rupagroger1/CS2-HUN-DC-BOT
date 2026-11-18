// A nyereményjátékok képei (2026-11-16, a tulajdonos kérése: „brutál komoly frissítés … mindenki akarjon jelentkezni”):
//   * plakát a poszt tetején: a nyeremény nagy képe a ritkaság színű fényben, a neve, a ritkasága, a piaci ára, a sorsolás
//     ideje, a feltétel és a felajánló – egy pillantásra látszik, miért éri meg jelentkezni;
//   * nyertes-kártya a sorsoláskor: „GRATULÁLUNK!”, a nyertes(ek) avatárja és neve, a nyeremény, és hogy hányan voltak.
// Ugyanazon a képi családon van, mint a többi kártya (közös háttér, Saira feliratok, üvegpanelek, télen a téli dísz).
// A kép csak megjelenítés; ha nem rajzolható, a nyereményjáték kép nélkül (a régi módon) megy tovább.
const { createCanvas } = require('@napi-rs/canvas');
const {
  drawRoundedRect,
  fillRoundedRect,
  drawAmbientBackground,
  drawAvatar,
  drawCirclePath,
  formatNumber,
  fitTextToWidth,
  IMAGE_FONT,
} = require('./leaderboardCard');
const { ensureDisplayFont, rgba } = require('./levelUpCard');
const { drawPanel } = require('./cardWidgets');
const { drawSeasonDecor } = require('./seasonDecor');
const { drawDisplayText, drawPlainText, drawSparkle } = require('./blackjackCard');

const WIDTH = 1100;
const POSTER_HEIGHT = 560;
const WINNER_HEIGHT = 600;
const RADIUS = 26;
const GOLD = '#ffd166';
const DEFAULT_ACCENT = '#ffb547';

function makeRandom(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function seedOf(text) {
  let hash = 2166136261;
  for (const char of String(text ?? '')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// „AK-47 | Redline” -> ['AK-47', 'Redline']; „★ Ursus Knife | Vanilla” -> ['★ Ursus Knife', 'Vanilla']; ha nincs „|”, egy rész.
function splitPrize(label) {
  const parts = String(label ?? '').split('|').map((part) => part.trim()).filter(Boolean);
  return parts.length >= 2 ? [parts[0], parts.slice(1).join(' | ')] : [null, String(label ?? '').trim()];
}

function drawBase(ctx, width, height, accent, { glowX, glowY, glowRadius = 420, strength = 0.32 } = {}) {
  drawAmbientBackground(ctx, width, height);
  ctx.fillStyle = 'rgba(6, 10, 22, 0.45)';
  ctx.fillRect(0, 0, width, height);
  drawSeasonDecor(ctx, width, height);
  const glow = ctx.createRadialGradient(glowX, glowY, 20, glowX, glowY, glowRadius);
  glow.addColorStop(0, rgba(accent, strength));
  glow.addColorStop(0.6, rgba(accent, strength * 0.25));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

// A nyeremény képe a (cx, cy) köré, legfeljebb maxW × maxH-ban, fénnyel és tükröződő „talapzattal”.
function drawPrizeImage(ctx, image, cx, cy, maxW, maxH, accent, rotation = 0) {
  if (!image) {
    drawGiftBox(ctx, cx, cy, Math.min(maxW, maxH) * 0.62, accent);
    return;
  }
  const scale = Math.min(maxW / image.width, maxH / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  // Talapzat: lapos, fénylő ellipszis a tárgy alatt.
  ctx.save();
  ctx.translate(cx, cy + h / 2 + 10);
  ctx.scale(1, 0.18);
  const pedestal = ctx.createRadialGradient(0, 0, 4, 0, 0, w * 0.55);
  pedestal.addColorStop(0, rgba(accent, 0.55));
  pedestal.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = pedestal;
  ctx.fillRect(-w, -w, w * 2, w * 2);
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.shadowColor = rgba(accent, 0.85);
  ctx.shadowBlur = 38;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
}

// Ha nincs kép: egy rajzolt ajándékdoboz masnival.
function drawGiftBox(ctx, cx, cy, size, accent) {
  const box = { x: cx - size / 2, y: cy - size * 0.3, w: size, h: size * 0.7 };
  ctx.save();
  ctx.shadowColor = rgba(accent, 0.8);
  ctx.shadowBlur = 40;
  const body = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
  body.addColorStop(0, accent);
  body.addColorStop(1, rgba('#7a3b00', 1));
  fillRoundedRect(ctx, box.x, box.y, box.w, box.h, 14, body);
  ctx.restore();
  fillRoundedRect(ctx, box.x - 12, box.y - size * 0.16, box.w + 24, size * 0.2, 12, rgba('#ffffff', 0.92));
  ctx.fillStyle = '#d0323f';
  ctx.fillRect(cx - size * 0.07, box.y - size * 0.16, size * 0.14, box.h + size * 0.16);
  ctx.save();
  ctx.fillStyle = '#d0323f';
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + dir * size * 0.15, box.y - size * 0.24, size * 0.16, size * 0.09, dir * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Egy hosszú, „ · ”-tal tagolt sor tördelve: annyi sorba (legfeljebb háromba), amennyibe 21 képpontos félkövérrel kifér.
function splitSubLines(ctx, text, maxWidth) {
  if (!text) return [];
  ctx.save();
  ctx.font = `700 21px ${IMAGE_FONT}`;
  const lines = [];
  for (const part of text.split(' · ')) {
    const last = lines[lines.length - 1];
    if (last != null && ctx.measureText(`${last} · ${part}`).width <= maxWidth) lines[lines.length - 1] = `${last} · ${part}`;
    else lines.push(part);
  }
  ctx.restore();
  if (lines.length <= 3) return lines;
  return [...lines.slice(0, 2), lines.slice(2).join(' · ')];
}

function drawPill(ctx, text, x, midY, { fill, color = '#ffffff', size = 20, stroke = null }) {
  ensureDisplayFont();
  const probe = createCanvas(10, 10).getContext('2d');
  const width = drawDisplayText(probe, text, 0, 5, { size, spacing: 2 }) + 30;
  const height = size + 16;
  fillRoundedRect(ctx, x, midY - height / 2, width, height, height / 2, fill, stroke);
  drawDisplayText(ctx, text, x + 15, midY, { size, color, spacing: 2 });
  return width;
}

function drawConfetti(ctx, width, height, seed, accent, { top = 0, bottom = height, count = 70 } = {}) {
  const random = makeRandom(seed);
  const palette = [accent, GOLD, '#ffffff', '#7fd6ff', '#ff7bb0', '#8af0c6'];
  for (let i = 0; i < count; i += 1) {
    const x = random() * width;
    const y = top + random() * (bottom - top);
    const w = 6 + random() * 8;
    const h = 3 + random() * 4;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(random() * Math.PI);
    ctx.globalAlpha = 0.35 + random() * 0.5;
    ctx.fillStyle = palette[i % palette.length];
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
}

// --- Plakát ------------------------------------------------------------------------------------------

// data: {
//   prizeLabel: '★ Ursus Knife | Vanilla',   // a megjelenített név (eventPrize.prizeLabel)
//   prizeImage: { image, rotation } | null,  // a nyeremény képe (Steam vagy feltöltött)
//   rarity: 'Rejtett pisztoly' | null, rarityColor: '#eb4b4b' | null, priceText: 'kb. 38 $-tól' | null,
//   kicker: 'NYEREMÉNYJÁTÉK', endText: 'november 23. 19:20', winners: 1,
//   requirement: '200 aktivitási pont' | null, requirementSub: '3 jegyig · +2 meghívásért' | null,
//   host: 'RØNIN' | null,
// }
async function renderGiveawayPoster(data) {
  ensureDisplayFont();
  const accent = data.rarityColor ?? DEFAULT_ACCENT;
  // A magasság a jobb oldali panel tartalmához igazodik (pl. ha a feltétel részletei több sorba törnek), a bal oldal
  // ilyenkor függőlegesen középen marad.
  const subLines = splitSubLines(createCanvas(10, 10).getContext('2d'), data.requirementSub, WIDTH - 590 - 30 - 56);
  const [weaponPart] = splitPrize(data.prizeLabel);
  const prizeBlock = (weaponPart ? 54 : 0) + 60 + (data.rarity || data.priceText ? 56 : 0);
  const panelNeed = 70 + prizeBlock + 40 + (78 * 2 + 10) + (subLines.length ? 18 + subLines.length * 28 : 22) + 64;
  const height = Math.max(POSTER_HEIGHT, panelNeed + 60);
  const shift = (height - POSTER_HEIGHT) / 2;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, RADIUS);
  ctx.clip();
  drawBase(ctx, WIDTH, height, accent, { glowX: 300, glowY: 270 + shift, glowRadius: 460, strength: 0.42 });

  // Bal oldal: a nyeremény, mögötte fénysugarak.
  ctx.save();
  ctx.translate(290, 270 + shift);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 14; i += 1) {
    ctx.rotate((Math.PI * 2) / 14);
    const ray = ctx.createLinearGradient(0, 0, 0, -330);
    ray.addColorStop(0, rgba(accent, 0.14));
    ray.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-26, -330);
    ctx.lineTo(26, -330);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  drawPrizeImage(ctx, data.prizeImage?.image ?? null, 290, 262 + shift, 470, 300, accent, data.prizeImage?.rotation ?? 0);

  const random = makeRandom(seedOf(data.prizeLabel));
  for (let i = 0; i < 9; i += 1) {
    drawSparkle(ctx, 70 + random() * 440, 70 + shift + random() * 400, 5 + random() * 9, i % 2 ? '#ffffff' : accent);
  }

  // Jobb oldal: panel a tudnivalókkal.
  const panel = { x: 590, y: 30, w: WIDTH - 590 - 30, h: height - 60 };
  drawPanel(ctx, panel.x, panel.y, panel.w, panel.h);
  ctx.save();
  drawRoundedRect(ctx, panel.x, panel.y, panel.w, 6, 3);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
  const innerX = panel.x + 28;
  const innerW = panel.w - 56;
  const ctaY = panel.y + panel.h - 64;
  drawDisplayText(ctx, data.kicker ?? 'NYEREMÉNYJÁTÉK', innerX, panel.y + 46, { size: 24, minSize: 16, maxWidth: innerW, color: accent, spacing: 5 });

  // Tudnivalók alul: 2 × 2-es rács (a felhívás és a feltétel részletei fölött), cellánként halvány címke és érték.
  const cells = [
    ['SORSOLÁS', data.endText ?? '–'],
    ['NYERTES', data.winners > 1 ? `${data.winners} tag` : '1 tag'],
    ['FELTÉTEL', data.requirement ?? 'Egy kattintás'],
    ['FELAJÁNLOTTA', data.host ?? 'CS2 HUN'],
  ];
  const cellW = (innerW - 16) / 2;
  const cellH = 78;
  // A feltétel részletei a felhívás fölött (a „ · ” elválasztóknál tördelve, lásd fent).
  const gridTop = ctaY - (subLines.length ? 18 + subLines.length * 28 : 22) - (cellH * 2 + 10);
  cells.forEach(([label, value], index) => {
    const cx = innerX + (index % 2) * (cellW + 16);
    const cy = gridTop + Math.floor(index / 2) * (cellH + 10);
    fillRoundedRect(ctx, cx, cy, cellW, cellH, 14, 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.08)');
    drawDisplayText(ctx, label, cx + 16, cy + 23, { size: 20, color: 'rgba(255, 255, 255, 0.82)', spacing: 2, maxWidth: cellW - 32 });
    const valueSize = fitTextToWidth(ctx, value, { maxWidth: cellW - 32, baseSize: 24, minSize: 19, weight: 800, fontFamily: IMAGE_FONT }).fontSize ?? 22;
    drawPlainText(ctx, value, cx + 16, cy + 54, { size: valueSize, weight: 800, color: '#f2f6ff', maxWidth: cellW - 32 });
  });

  // A név (és a ritkaság/ár) a felirat és a rács közötti hely közepére.
  const [weapon, skin] = splitPrize(data.prizeLabel);
  const hasPills = Boolean(data.rarity || data.priceText);
  const blockHeight = (weapon ? 54 : 0) + 60 + (hasPills ? 56 : 0);
  const areaTop = panel.y + 70;
  let y = areaTop + Math.max(0, (gridTop - 16 - areaTop - blockHeight) / 2) + 24;
  if (weapon) {
    drawDisplayText(ctx, weapon.toUpperCase(), innerX, y, { size: 32, minSize: 20, maxWidth: innerW, color: 'rgba(240, 246, 255, 0.8)', spacing: 2 });
    y += 54;
  }
  drawDisplayText(ctx, skin.toUpperCase(), innerX, y, {
    size: weapon ? 64 : 52, minSize: 24, maxWidth: innerW, color: '#ffffff', spacing: 2,
    glow: { color: rgba(accent, 0.6), blur: 24 },
  });
  y += 58;
  let pillX = innerX;
  if (data.rarity) {
    pillX += drawPill(ctx, data.rarity.toUpperCase(), pillX, y, { fill: rgba(accent, 0.92), color: '#140a0a', size: 20 }) + 10;
  }
  if (data.priceText) {
    drawPill(ctx, data.priceText.toUpperCase(), pillX, y, { fill: 'rgba(255, 255, 255, 0.12)', color: GOLD, size: 20, stroke: 'rgba(255, 209, 102, 0.7)' });
  }

  // Felhívás alul.
  const cta = ctx.createLinearGradient(innerX, 0, innerX + innerW, 0);
  cta.addColorStop(0, accent);
  cta.addColorStop(1, GOLD);
  ctx.save();
  ctx.shadowColor = rgba(accent, 0.6);
  ctx.shadowBlur = 20;
  fillRoundedRect(ctx, innerX, ctaY, innerW, 44, 22, cta);
  ctx.restore();
  drawDisplayText(ctx, 'JELENTKEZZ A GOMBBAL LENT!', innerX + innerW / 2, ctaY + 22, {
    size: 22, minSize: 14, maxWidth: innerW - 30, color: '#1b0e00', align: 'center', spacing: 3,
  });
  subLines.forEach((line, index) => {
    drawPlainText(ctx, line, innerX + innerW / 2, ctaY - 22 - (subLines.length - 1 - index) * 28, { size: 21, weight: 700, align: 'center', maxWidth: innerW });
  });

  ctx.restore();
  return canvas.encode('png');
}

// --- Nyertes-kártya ----------------------------------------------------------------------------------

// data: {
//   prizeLabel, prizeImage, rarity, rarityColor,
//   winners: [{ name, avatar (Image|null), id, sub: '3 jegy · 12% esély' | null }],
//   stats: [{ label: 'JELENTKEZŐ', value: '42' }, …] (legfeljebb 3),
// }
async function renderGiveawayWinners(data) {
  ensureDisplayFont();
  const accent = data.rarityColor ?? DEFAULT_ACCENT;
  const canvas = createCanvas(WIDTH, WINNER_HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, WINNER_HEIGHT, RADIUS);
  ctx.clip();
  drawBase(ctx, WIDTH, WINNER_HEIGHT, GOLD, { glowX: WIDTH / 2, glowY: 80, glowRadius: 520, strength: 0.34 });
  drawConfetti(ctx, WIDTH, WINNER_HEIGHT, seedOf(data.prizeLabel) + 7, accent, { top: 0, bottom: 210, count: 80 });

  drawDisplayText(ctx, 'GRATULÁLUNK!', WIDTH / 2, 70, {
    size: 84, minSize: 50, maxWidth: WIDTH - 160, color: '#fff3c4', align: 'center', spacing: 8,
    glow: { color: rgba(GOLD, 0.85), blur: 34 },
  });
  const random = makeRandom(seedOf(data.prizeLabel));
  for (let i = 0; i < 14; i += 1) {
    const sx = 140 + random() * (WIDTH - 280);
    const sy = 18 + random() * 110;
    if (Math.abs(sx - WIDTH / 2) < 300 && sy > 34 && sy < 108) continue;
    drawSparkle(ctx, sx, sy, 6 + random() * 12, i % 3 ? GOLD : '#ffffff');
  }

  // Bal: a nyertes(ek).
  const winners = (data.winners ?? []).slice(0, 5);
  const left = { x: 40, y: 140, w: 600, h: 310 };
  drawPanel(ctx, left.x, left.y, left.w, left.h);
  if (winners.length <= 1) {
    const winner = winners[0];
    const size = 168;
    const ax = left.x + 40;
    const ay = left.y + (left.h - size) / 2;
    ctx.save();
    ctx.shadowColor = rgba(GOLD, 0.8);
    ctx.shadowBlur = 34;
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 6;
    drawCirclePath(ctx, ax + size / 2, ay + size / 2, size / 2 + 6);
    ctx.stroke();
    ctx.restore();
    drawAvatar(ctx, ax, ay, size, winner?.avatar ?? null, winner?.name ?? '?', winner?.id ?? '0');
    // Korona az avatár fölött.
    drawCrown(ctx, ax + size / 2, ay - 14, 46);
    const tx = ax + size + 34;
    const tw = left.x + left.w - tx - 24;
    drawDisplayText(ctx, 'A NYERTES', tx, left.y + 92, { size: 22, color: GOLD, spacing: 5 });
    drawPlainText(ctx, winner?.name ?? 'Nincs érvényes jelentkező', tx, left.y + 146, {
      size: 40, weight: 800, color: '#ffffff', maxWidth: tw,
    });
    if (winner?.sub) drawPlainText(ctx, winner.sub, tx, left.y + 196, { size: 23, weight: 700, maxWidth: tw });
  } else {
    drawDisplayText(ctx, `${winners.length} NYERTES`, left.x + left.w / 2, left.y + 40, { size: 24, color: GOLD, align: 'center', spacing: 5 });
    const size = winners.length <= 3 ? 120 : 92;
    const gap = (left.w - winners.length * size) / (winners.length + 1);
    winners.forEach((winner, index) => {
      const ax = left.x + gap + index * (size + gap);
      const ay = left.y + 90;
      ctx.save();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 4;
      ctx.shadowColor = rgba(GOLD, 0.7);
      ctx.shadowBlur = 20;
      drawCirclePath(ctx, ax + size / 2, ay + size / 2, size / 2 + 4);
      ctx.stroke();
      ctx.restore();
      drawAvatar(ctx, ax, ay, size, winner.avatar ?? null, winner.name, winner.id ?? String(index));
      const nameWidth = size + gap - 10;
      const nameSize = fitTextToWidth(ctx, winner.name, { maxWidth: nameWidth, baseSize: 22, minSize: 18, weight: 800, fontFamily: IMAGE_FONT }).fontSize ?? 20;
      drawPlainText(ctx, winner.name, ax + size / 2, ay + size + 32, {
        size: nameSize, weight: 800, color: '#ffffff', align: 'center', maxWidth: nameWidth,
      });
    });
  }

  // Jobb: a nyeremény.
  const right = { x: 660, y: 140, w: WIDTH - 660 - 40, h: 310 };
  drawPanel(ctx, right.x, right.y, right.w, right.h);
  ctx.save();
  drawRoundedRect(ctx, right.x, right.y, right.w, right.h, 20);
  ctx.clip();
  const glow = ctx.createRadialGradient(right.x + right.w / 2, right.y + 130, 10, right.x + right.w / 2, right.y + 130, 240);
  glow.addColorStop(0, rgba(accent, 0.4));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(right.x, right.y, right.w, right.h);
  ctx.restore();
  drawDisplayText(ctx, 'MEGNYERTE', right.x + right.w / 2, right.y + 34, { size: 22, color: 'rgba(255, 255, 255, 0.86)', align: 'center', spacing: 4 });
  drawPrizeImage(ctx, data.prizeImage?.image ?? null, right.x + right.w / 2, right.y + 140, right.w - 80, 160, accent, data.prizeImage?.rotation ?? 0);
  drawPlainText(ctx, data.prizeLabel, right.x + right.w / 2, right.y + right.h - 52, {
    size: 22, weight: 800, color: '#ffffff', align: 'center', maxWidth: right.w - 40,
  });
  if (data.rarity) {
    drawPlainText(ctx, data.rarity, right.x + right.w / 2, right.y + right.h - 22, { size: 21, weight: 800, color: accent, align: 'center', maxWidth: right.w - 40 });
  }

  // Alul: statisztika-csempék.
  const stats = (data.stats ?? []).slice(0, 3);
  if (stats.length) {
    const top = 470;
    const gap = 20;
    const w = (WIDTH - 80 - gap * (stats.length - 1)) / stats.length;
    stats.forEach((stat, index) => {
      const x = 40 + index * (w + gap);
      drawPanel(ctx, x, top, w, 100);
      drawDisplayText(ctx, stat.label, x + 24, top + 30, { size: 22, color: 'rgba(255, 255, 255, 0.86)', spacing: 3, maxWidth: w - 48 });
      drawDisplayText(ctx, stat.value, x + 24, top + 70, { size: 40, minSize: 20, color: '#ffffff', maxWidth: w - 48 });
    });
  }

  ctx.restore();
  return canvas.encode('png');
}

function drawCrown(ctx, cx, baseY, width) {
  const h = width * 0.62;
  ctx.save();
  ctx.shadowColor = rgba(GOLD, 0.9);
  ctx.shadowBlur = 16;
  const fill = ctx.createLinearGradient(0, baseY - h, 0, baseY);
  fill.addColorStop(0, '#fff1b8');
  fill.addColorStop(1, '#f2a91d');
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(cx - width / 2, baseY);
  ctx.lineTo(cx - width / 2, baseY - h * 0.55);
  ctx.lineTo(cx - width / 4, baseY - h * 0.25);
  ctx.lineTo(cx, baseY - h);
  ctx.lineTo(cx + width / 4, baseY - h * 0.25);
  ctx.lineTo(cx + width / 2, baseY - h * 0.55);
  ctx.lineTo(cx + width / 2, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

module.exports = {
  WIDTH,
  POSTER_HEIGHT,
  WINNER_HEIGHT,
  renderGiveawayPoster,
  renderGiveawayWinners,
  splitPrize,
  formatNumber,
};
