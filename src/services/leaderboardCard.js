const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { fetchWithTimeout } = require('./asyncUtils');

const IMAGE_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const IMAGE_HEADING_FONT = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';
const IMAGE_NAME_FONT = '"Noto Sans", "DejaVu Sans", "Arial", sans-serif';
const IMAGE_TEXT = '#eef4ff';
const IMAGE_MUTED = '#b7c7e8';
const IMAGE_ROW_FILL = 'rgba(18, 31, 55, 0.84)';
const IMAGE_ROW_STROKE = 'rgba(172, 206, 255, 0.13)';

const avatarCache = new Map();

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, width, height, radius, fill, stroke = null) {
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawGlowText(ctx, text, x, y, options = {}) {
  if (!text) return;
  ctx.save();
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.font = options.font ?? `700 20px ${IMAGE_HEADING_FONT}`;

  if (options.shadowColor) {
    ctx.fillStyle = options.shadowColor;
    ctx.fillText(text, x + (options.shadowOffsetX ?? 1), y + (options.shadowOffsetY ?? 2));
  }

  if (options.glowColor) {
    ctx.fillStyle = options.glowColor;
    ctx.globalAlpha = options.glowAlpha ?? 0.9;
    ctx.filter = `blur(${options.glowBlur ?? 2}px)`;
    ctx.fillText(text, x, y);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = options.fillStyle ?? IMAGE_TEXT;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// A hu-HU alapból csak 5 jegytől tagol („1320”, de „12 840”), ami egy kártyán belül
// következetlen; az 'always' minden ezres csoportot szóközzel választ el.
const NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { useGrouping: 'always' });

function formatNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return NUMBER_FORMAT.format(value);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(start, end, t) {
  return start + ((end - start) * t);
}

function hslaColor(h, s, l, a = 1) {
  return `hsla(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}% / ${a})`;
}

function getPageBadgeStyle(page) {
  const t = clamp((page - 1) / 8, 0, 1);
  const startHue = lerp(220, 242, t);
  const endHue = lerp(206, 266, t);
  const topColor = hslaColor(startHue, lerp(86, 82, t), lerp(62, 56, t), 0.98);
  const bottomColor = hslaColor(endHue, lerp(90, 84, t), lerp(67, 60, t), 0.94);
  const stroke = hslaColor(lerp(206, 236, t), lerp(96, 86, t), lerp(88, 76, t), 0.2);
  const shadowColor = hslaColor(lerp(208, 258, t), lerp(92, 84, t), lerp(62, 56, t), lerp(0.38, 0.28, t));
  const textColor = t < 0.08 ? '#f8fdff' : '#eef4ff';

  return {
    colors: [topColor, bottomColor],
    stroke,
    shadowColor,
    textColor,
    shadowBlur: t < 0.08 ? 24 : 20,
  };
}

function normalizeDisplayName(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFKC')
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁯﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeDisplayCandidate(value) {
  const normalized = normalizeDisplayName(value);
  if (!normalized) {
    return '';
  }

  const withoutDecorativeGlyphs = normalized
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}️]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (/[\p{L}\p{N}]/u.test(withoutDecorativeGlyphs)) {
    return withoutDecorativeGlyphs;
  }

  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}

function pickCompactDisplayName(...candidates) {
  const valid = candidates
    .map((candidate) => sanitizeDisplayCandidate(candidate))
    .filter(Boolean);
  if (!valid.length) return '';
  return valid.reduce((shortest, current) => {
    const shortestLen = Array.from(shortest).length;
    const currentLen = Array.from(current).length;
    return currentLen < shortestLen ? current : shortest;
  });
}

function pickDisplayName(...candidates) {
  return pickCompactDisplayName(...candidates);
}

function truncateToWidth(ctx, text, maxWidth, options = {}) {
  if (!text) return '';

  const restoreFont = ctx.font;
  if (options.font) {
    ctx.font = options.font;
  }

  if (ctx.measureText(text).width <= maxWidth) {
    if (options.font) {
      ctx.font = restoreFont;
    }
    return text;
  }

  let characters = Array.from(String(text));
  while (characters.length > 1 && ctx.measureText(`${characters.join('').trimEnd()}…`).width > maxWidth) {
    characters.pop();
  }

  if (options.font) {
    ctx.font = restoreFont;
  }
  return `${characters.join('').trimEnd()}…`;
}

function fitTextToWidth(ctx, text, options = {}) {
  const {
    maxWidth,
    baseSize = 18,
    minSize = 12,
    weight = 700,
    fontFamily = IMAGE_FONT,
  } = options;
  const content = String(text ?? '');
  let fontSize = baseSize;
  let font = `${weight} ${fontSize}px ${fontFamily}`;
  ctx.font = font;
  let width = ctx.measureText(content).width;

  while (fontSize > minSize && width > maxWidth) {
    fontSize -= 1;
    font = `${weight} ${fontSize}px ${fontFamily}`;
    ctx.font = font;
    width = ctx.measureText(content).width;
  }

  return {
    text: content,
    font,
    fontSize,
    width,
  };
}

function hashString(value) {
  const text = String(value ?? '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash) + text.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function getInitials(label) {
  const words = String(label ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return '?';
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  }
  return `${Array.from(words[0])[0] ?? ''}${Array.from(words[1])[0] ?? ''}`.toUpperCase();
}

function formatFallbackUserLabel(userId) {
  if (!userId) return 'Ismeretlen felhasználó';
  const trimmed = String(userId).trim();
  if (trimmed.length <= 8) return `Felhasználó | ${trimmed}`;
  return `Felhasználó | ${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function chunkArray(list, size) {
  const chunks = [];
  for (let index = 0; index < list.length; index += size) {
    chunks.push(list.slice(index, index + size));
  }
  return chunks;
}

async function fetchImage(url, timeoutMs) {
  if (!url) return null;
  const response = await fetchWithTimeout(
    url,
    {},
    timeoutMs,
    `Leaderboard avatar letoltes: ${url}`,
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return loadImage(buffer);
}

async function loadAvatarImage(url, timeoutMs = 10000) {
  if (!url) return null;
  const cached = avatarCache.get(url);
  if (cached) {
    return cached instanceof Promise ? cached : Promise.resolve(cached);
  }

  const promise = fetchImage(url, timeoutMs)
    .catch(() => null)
    .then((image) => {
      avatarCache.set(url, image);
      return image;
    });

  avatarCache.set(url, promise);
  return promise;
}

function drawCapsule(ctx, x, y, width, height, colors, label, options = {}) {
  const radius = height / 2;
  const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(1, colors[1]);
  if (options.shadowColor) {
    ctx.save();
    ctx.shadowColor = options.shadowColor;
    ctx.shadowBlur = options.shadowBlur ?? 16;
    ctx.shadowOffsetY = options.shadowOffsetY ?? 4;
    fillRoundedRect(ctx, x, y, width, height, radius, gradient, options.stroke ?? 'rgba(255,255,255,0.1)');
    ctx.restore();
  } else {
    fillRoundedRect(ctx, x, y, width, height, radius, gradient, options.stroke ?? 'rgba(255,255,255,0.1)');
  }

  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.clip();
  const highlightHeight = Math.max(12, Math.round(height * 0.5));
  const highlight = ctx.createLinearGradient(x, y, x, y + highlightHeight);
  highlight.addColorStop(0, 'rgba(255,255,255,0.22)');
  highlight.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = highlight;
  ctx.fillRect(x + 1, y + 1, width - 2, highlightHeight);
  ctx.restore();

  ctx.save();
  ctx.font = `${options.weight ?? 700} ${options.fontSize ?? 15}px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = options.color ?? '#07111f';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, y + height / 2 + 0.5);
  ctx.restore();
}

function getAvatarPalette(seed) {
  const palettes = [
    ['#5eead4', '#2563eb'],
    ['#93c5fd', '#7c3aed'],
    ['#67e8f9', '#1d4ed8'],
    ['#a5b4fc', '#2563eb'],
    ['#f0abfc', '#7c3aed'],
  ];
  return palettes[hashString(seed) % palettes.length];
}

// Valódi kör: a drawRoundedRect quadratic sarkai size/2 sugárnál nem kört, hanem „squircle”-t adnak.
function drawCirclePath(ctx, centerX, centerY, radius) {
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.closePath();
}

function drawAvatar(ctx, x, y, size, image, fallbackLabel, seed) {
  const radius = size / 2;
  const [from, to] = getAvatarPalette(seed);
  const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);

  ctx.save();
  ctx.shadowColor = 'rgba(5, 10, 20, 0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  drawCirclePath(ctx, x + radius, y + radius, radius);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  if (image) {
    ctx.save();
    drawCirclePath(ctx, x + radius, y + radius, radius);
    ctx.clip();
    ctx.drawImage(image, x, y, size, size);
    ctx.restore();
  } else {
    ctx.save();
    ctx.font = `700 ${Math.round(size * 0.34)}px ${IMAGE_HEADING_FONT}`;
    ctx.fillStyle = '#f8fbff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(fallbackLabel), x + radius, y + radius + 1);
    ctx.restore();
  }
}

// Közös kártyafejléc (/invites, /invites-top): kerek szerver-ikon, cím, alatta egyszer a szerver
// neve. Visszaadja, meddig ér a szöveg bal oldali blokkja, hogy a hívó jobbra mellé rajzolhasson.
async function drawBrandHeader(ctx, {
  x,
  midY,
  iconUrl = null,
  iconImage = null,
  title,
  subtitle = null,
  titleSize = 24,
  iconSize = 44,
  maxTextWidth = Number.POSITIVE_INFINITY,
}) {
  let textX = x;
  const icon = iconImage ?? (iconUrl ? await loadAvatarImage(iconUrl) : null);
  if (icon) {
    const iconCenterX = x + iconSize / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(5, 10, 20, 0.5)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    drawCirclePath(ctx, iconCenterX, midY, iconSize / 2);
    ctx.fillStyle = '#0f1b30';
    ctx.fill();
    ctx.restore();
    ctx.save();
    drawCirclePath(ctx, iconCenterX, midY, iconSize / 2);
    ctx.clip();
    ctx.drawImage(icon, x, midY - iconSize / 2, iconSize, iconSize);
    ctx.restore();
    ctx.save();
    drawCirclePath(ctx, iconCenterX, midY, iconSize / 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    textX += iconSize + 14;
  }

  const titleFont = `800 ${titleSize}px ${IMAGE_HEADING_FONT}`;
  const subtitleSize = Math.round(titleSize * 0.6);
  const subtitleFont = `600 ${subtitleSize}px ${IMAGE_FONT}`;
  const titleY = subtitle ? midY - Math.round(titleSize * 0.46) : midY;
  const titleText = truncateToWidth(ctx, title, maxTextWidth, { font: titleFont });
  drawGlowText(ctx, titleText, textX, titleY, {
    font: titleFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.16)',
    glowBlur: 2,
    baseline: 'middle',
  });
  ctx.font = titleFont;
  let textRight = textX + ctx.measureText(titleText).width;

  if (subtitle) {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = subtitleFont;
    ctx.fillStyle = IMAGE_MUTED;
    const subtitleText = truncateToWidth(ctx, subtitle, maxTextWidth);
    ctx.fillText(subtitleText, textX, midY + Math.round(titleSize * 0.62));
    textRight = Math.max(textRight, textX + ctx.measureText(subtitleText).width);
    ctx.restore();
  }

  return { textX, textRight };
}

function drawAmbientBackground(ctx, width, height) {
  const gradient = ctx.createLinearGradient(-width * 0.15, -height * 0.2, width * 1.05, height * 1.15);
  gradient.addColorStop(0, '#0a1220');
  gradient.addColorStop(0.28, '#0f223a');
  gradient.addColorStop(0.55, '#1a3a5a');
  gradient.addColorStop(0.78, '#2d2d6b');
  gradient.addColorStop(1, '#3f1f5d');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const horizon = ctx.createLinearGradient(0, height * 0.48, 0, height * 0.9);
  horizon.addColorStop(0, 'rgba(0, 0, 0, 0)');
  horizon.addColorStop(0.5, 'rgba(100, 180, 255, 0.12)');
  horizon.addColorStop(1, 'rgba(140, 110, 255, 0.20)');
  ctx.fillStyle = horizon;
  ctx.fillRect(0, height * 0.35, width, height * 0.65);

  const auroraLeft = ctx.createRadialGradient(width * 0.22, height * 0.2, 20, width * 0.22, height * 0.2, 320);
  auroraLeft.addColorStop(0, 'rgba(100, 220, 255, 0.16)');
  auroraLeft.addColorStop(0.6, 'rgba(120, 160, 255, 0.10)');
  auroraLeft.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = auroraLeft;
  ctx.fillRect(0, 0, width, height);

  const auroraRight = ctx.createRadialGradient(width * 0.78, height * 0.14, 24, width * 0.78, height * 0.14, 280);
  auroraRight.addColorStop(0, 'rgba(170, 120, 255, 0.15)');
  auroraRight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = auroraRight;
  ctx.fillRect(0, 0, width, height);

  const bokehColors = [
    'rgba(143, 211, 255, 0.08)',
    'rgba(181, 155, 255, 0.07)',
    'rgba(95, 240, 209, 0.06)',
  ];
  const bokehSeeds = [
    [width * 0.18, height * 0.16, 78],
    [width * 0.56, height * 0.12, 64],
    [width * 0.84, height * 0.28, 86],
    [width * 0.34, height * 0.76, 92],
  ];
  bokehSeeds.forEach(([cx, cy, radius], index) => {
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    glow.addColorStop(0, bokehColors[index % bokehColors.length]);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  });

  ctx.save();
  ctx.strokeStyle = 'rgba(120, 190, 255, 0.06)';
  ctx.lineWidth = 1;
  for (let line = -height; line < width; line += 56) {
    ctx.beginPath();
    ctx.moveTo(line, 0);
    ctx.lineTo(line + height, height);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  for (let y = 0; y < height; y += 6) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();
}

function getRankPalette(rank) {
  if (rank === 1) {
    return {
      card: ['#6b5017', '#cfa43c'],
      accent: '#ffe39a',
      badge: ['#fff2bf', '#d6a52e'],
    };
  }
  if (rank === 2) {
    return {
      card: ['#33455f', '#93a8c6'],
      accent: '#eff6ff',
      badge: ['#eef3fb', '#a9b8cc'],
    };
  }
  if (rank === 3) {
    return {
      card: ['#63362a', '#cb815d'],
      accent: '#ffe4d6',
      badge: ['#ffd8c7', '#d17a52'],
    };
  }
  return {
    card: ['#142844', '#27497c'],
    accent: '#dbeafe',
    badge: ['#c7ddff', '#4f7bff'],
  };
}

// --- Közös rangsor-kártya (toplista, kredit rangsor, heti XP, meghívó toplista) ---------------

const LIST_IMAGE_WIDTH = 1280;
const LIST_PADDING = 24;
const LIST_OUTER_RADIUS = 26;
const LIST_HEADER_HEIGHT = 64;
const LIST_HEADER_GAP = 18;
const LIST_ROW_HEIGHT = 96;
const LIST_ROW_GAP = 12;
const LIST_COLUMN_GAP = 18;
const LIST_ROW_RADIUS = 20;
const LIST_EMPTY_HEIGHT = 150;
const RANK_CHIP_FONT = `800 17px ${IMAGE_HEADING_FONT}`;

// A számokat millió felett rövidítjük („355,8 Mrd”), különben egy sorba nem férnek ki olvashatóan.
const COMPACT_NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { notation: 'compact', maximumFractionDigits: 1 });

function formatCompactNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return Math.abs(value) >= 1_000_000 ? COMPACT_NUMBER_FORMAT.format(value) : formatNumber(Math.round(value));
}

// Egy oldalon minden chip egyforma széles (a leghosszabb helyezéshez igazítva), különben a
// „#10” sorában az avatar és a név elcsúszna a többihez képest.
function measureRankChipWidth(ctx, ranks) {
  ctx.font = RANK_CHIP_FONT;
  const widest = Math.max(0, ...ranks.map((rank) => ctx.measureText(`#${rank}`).width));
  return Math.max(58, Math.round(widest) + 26);
}

function drawRankChip(ctx, x, midY, rank, podiumPalette, width) {
  const label = `#${rank}`;
  const height = 36;
  if (podiumPalette) {
    drawCapsule(ctx, x, midY - height / 2, width, height, podiumPalette.badge, label, {
      color: '#08111f',
      fontSize: 17,
      weight: 800,
      stroke: 'rgba(255,255,255,0.22)',
    });
    return;
  }
  // A 4. helytől visszafogott, sötét chip: ne versenyezzen a dobogósokkal.
  fillRoundedRect(ctx, x, midY - height / 2, width, height, height / 2, 'rgba(59, 130, 246, 0.14)', 'rgba(147, 197, 253, 0.30)');
  ctx.save();
  ctx.font = RANK_CHIP_FONT;
  ctx.fillStyle = '#cfe0ff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, midY + 0.5);
  ctx.restore();
}

function drawRankedRow(ctx, entry, x, y, width, avatarImage, chipWidth) {
  const podiumPalette = entry.rank <= 3 ? getRankPalette(entry.rank) : null;
  const midY = y + LIST_ROW_HEIGHT / 2;
  const hasSub = Boolean(entry.subText);
  const topLineY = hasSub ? y + 37 : midY;
  const bottomLineY = y + 65;

  ctx.save();
  ctx.shadowColor = 'rgba(6, 10, 26, 0.22)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  fillRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS, IMAGE_ROW_FILL, podiumPalette ? null : IMAGE_ROW_STROKE);
  ctx.restore();

  const rowGloss = ctx.createLinearGradient(x, y, x, y + LIST_ROW_HEIGHT);
  rowGloss.addColorStop(0, 'rgba(255,255,255,0.06)');
  rowGloss.addColorStop(0.45, 'rgba(255,255,255,0.02)');
  rowGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS, rowGloss);

  if (podiumPalette) {
    // Dobogós sor: halvány színezés és érem-színű keret, a sor saját lekerekítésén belül.
    ctx.save();
    drawRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS);
    ctx.clip();
    const rowOverlay = ctx.createLinearGradient(x, y, x + width, y);
    rowOverlay.addColorStop(0, `${podiumPalette.card[1]}26`);
    rowOverlay.addColorStop(0.6, `${podiumPalette.card[1]}08`);
    rowOverlay.addColorStop(1, `${podiumPalette.card[1]}00`);
    ctx.fillStyle = rowOverlay;
    ctx.fillRect(x, y, width, LIST_ROW_HEIGHT);
    ctx.restore();

    const rowStroke = ctx.createLinearGradient(x, y, x + width, y);
    rowStroke.addColorStop(0, `${podiumPalette.badge[0]}bb`);
    rowStroke.addColorStop(1, `${podiumPalette.badge[1]}55`);
    ctx.save();
    drawRoundedRect(ctx, x + 0.75, y + 0.75, width - 1.5, LIST_ROW_HEIGHT - 1.5, LIST_ROW_RADIUS);
    ctx.strokeStyle = rowStroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  const chipX = x + 20;
  drawRankChip(ctx, chipX, midY, entry.rank, podiumPalette, chipWidth);

  // Avatar: a vásárolt fény mögé, a keret/korona elé kerül; keret nélkül a dobogósok érem-gyűrűt kapnak.
  const avatarSize = 56;
  const avatarRadius = avatarSize / 2;
  const avatarX = chipX + chipWidth + 18;
  const avatarY = midY - avatarRadius;
  const avatarCenterX = avatarX + avatarRadius;
  const decorations = entry.decorations ?? null;
  if (decorations?.glowId) {
    // Késleltetett require: a rankCard nagy modul, és csak díszes avatarnál kell.
    require('../rankCard').drawAvatarDecorations(ctx, avatarCenterX, midY, avatarRadius, decorations, 'behind');
  }
  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, entry.name, entry.userId);
  if (podiumPalette && !decorations?.frameId) {
    const ring = ctx.createLinearGradient(avatarX, avatarY, avatarX + avatarSize, avatarY + avatarSize);
    ring.addColorStop(0, podiumPalette.badge[0]);
    ring.addColorStop(1, podiumPalette.badge[1]);
    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = ring;
    drawCirclePath(ctx, avatarCenterX, midY, avatarRadius + 3.5);
    ctx.stroke();
    ctx.restore();
  }
  if (decorations?.frameId || decorations?.crownId) {
    require('../rankCard').drawAvatarDecorations(ctx, avatarCenterX, midY, avatarRadius, decorations, 'front');
  }

  // Jobb oldali blokk: a rangsor alapja nagyban, alatta kis címkével, hogy mit jelent.
  const rightX = x + width - 24;
  const valueFont = `800 24px ${IMAGE_HEADING_FONT}`;
  const labelFont = `600 13px ${IMAGE_FONT}`;
  ctx.font = valueFont;
  const valueWidth = ctx.measureText(entry.valueText).width;
  ctx.font = labelFont;
  const labelWidth = entry.valueLabel ? ctx.measureText(entry.valueLabel).width : 0;
  const rightBlockWidth = Math.max(valueWidth, labelWidth);
  const valueY = entry.valueLabel ? y + 37 : midY;

  drawGlowText(ctx, entry.valueText, rightX, valueY, {
    font: valueFont,
    fillStyle: entry.valueColor ?? (podiumPalette ? podiumPalette.accent : IMAGE_TEXT),
    shadowColor: 'rgba(6, 10, 26, 0.4)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    align: 'right',
    baseline: 'middle',
  });
  if (entry.valueLabel) {
    ctx.save();
    ctx.font = labelFont;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(entry.valueLabel, rightX, bottomLineY);
    ctx.restore();
  }

  // Név és alcím: annyi helyet kapnak, amennyi a jobb blokk előtt marad; előbb kisebb betű, aztán „…”.
  const textX = avatarX + avatarSize + 18;
  const textMaxWidth = Math.max(80, rightX - rightBlockWidth - 24 - textX);
  const nameFit = fitTextToWidth(ctx, entry.name, {
    maxWidth: textMaxWidth,
    baseSize: 22,
    minSize: 18,
    weight: 800,
    fontFamily: IMAGE_NAME_FONT,
  });
  const nameText = truncateToWidth(ctx, entry.name, textMaxWidth, { font: nameFit.font });
  drawGlowText(ctx, nameText, textX, topLineY, {
    font: nameFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    glowColor: 'rgba(120, 210, 255, 0.12)',
    glowBlur: 1.5,
    align: 'left',
    baseline: 'middle',
  });

  if (hasSub) {
    ctx.save();
    ctx.font = `600 14px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateToWidth(ctx, entry.subText, textMaxWidth), textX, bottomLineY);
    ctx.restore();
  }
}

// Egységes rangsor-kártya: fejléc (szerver-ikon, cím, alcím, jobbra címke) + két oszlopos sorlista
// (4 bejegyzésig egy oszlop). Bejegyzés: { rank, userId, name, avatarUrl, avatarImage?, decorations?,
// subText?, valueText, valueLabel?, valueColor? }. Üres listánál az emptyText jelenik meg.
async function renderRankedListCard({
  title,
  subtitle = null,
  iconUrl = null,
  iconImage = null,
  pillLabel = null,
  entries = [],
  emptyText = 'Még nincs megjeleníthető adat.',
  emptyHint = null,
}) {
  const contentX = LIST_PADDING;
  const contentWidth = LIST_IMAGE_WIDTH - LIST_PADDING * 2;
  const contentRight = contentX + contentWidth;
  const listColumnCount = entries.length > 4 ? 2 : 1;
  const listRows = Math.ceil(entries.length / listColumnCount);
  const listHeight = entries.length
    ? listRows * LIST_ROW_HEIGHT + Math.max(0, listRows - 1) * LIST_ROW_GAP
    : LIST_EMPTY_HEIGHT;
  const listColumnWidth = listColumnCount > 1
    ? Math.floor((contentWidth - LIST_COLUMN_GAP) / 2)
    : contentWidth;
  const imageHeight = LIST_PADDING * 2 + LIST_HEADER_HEIGHT + LIST_HEADER_GAP + listHeight;

  const canvas = createCanvas(LIST_IMAGE_WIDTH, imageHeight);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, LIST_IMAGE_WIDTH, imageHeight, LIST_OUTER_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, LIST_IMAGE_WIDTH, imageHeight);
  const ambientSpot = ctx.createRadialGradient(LIST_IMAGE_WIDTH * 0.22, imageHeight * 0.12, 30, LIST_IMAGE_WIDTH * 0.22, imageHeight * 0.12, 260);
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, LIST_IMAGE_WIDTH, imageHeight);

  // --- Fejléc ---
  const headerMidY = LIST_PADDING + LIST_HEADER_HEIGHT / 2;
  const pillFont = `700 16px ${IMAGE_FONT}`;
  const pillHeight = 38;
  let pillX = contentRight;
  if (pillLabel) {
    ctx.font = pillFont;
    const pillWidth = Math.round(ctx.measureText(pillLabel).width) + 36;
    pillX = contentRight - pillWidth;
    fillRoundedRect(ctx, pillX, headerMidY - pillHeight / 2, pillWidth, pillHeight, pillHeight / 2, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.20)');
    ctx.save();
    ctx.font = pillFont;
    ctx.fillStyle = IMAGE_TEXT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillLabel, pillX + pillWidth / 2, headerMidY + 0.5);
    ctx.restore();
  }

  await drawBrandHeader(ctx, {
    x: contentX,
    midY: headerMidY,
    iconUrl,
    iconImage,
    title,
    subtitle,
    titleSize: 30,
    iconSize: 56,
    maxTextWidth: pillX - contentX - 70 - 24,
  });

  const listTop = LIST_PADDING + LIST_HEADER_HEIGHT + LIST_HEADER_GAP;

  if (!entries.length) {
    fillRoundedRect(ctx, contentX, listTop, contentWidth, LIST_EMPTY_HEIGHT, LIST_ROW_RADIUS, IMAGE_ROW_FILL, IMAGE_ROW_STROKE);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const emptyMid = listTop + LIST_EMPTY_HEIGHT / 2;
    const emptyFit = fitTextToWidth(ctx, emptyText, {
      maxWidth: contentWidth - 80,
      baseSize: 24,
      minSize: 16,
      weight: 800,
      fontFamily: IMAGE_HEADING_FONT,
    });
    ctx.font = emptyFit.font;
    ctx.fillStyle = IMAGE_TEXT;
    ctx.fillText(truncateToWidth(ctx, emptyText, contentWidth - 80), contentX + contentWidth / 2, emptyHint ? emptyMid - 14 : emptyMid);
    if (emptyHint) {
      ctx.font = `600 15px ${IMAGE_FONT}`;
      ctx.fillStyle = IMAGE_MUTED;
      ctx.fillText(truncateToWidth(ctx, emptyHint, contentWidth - 80), contentX + contentWidth / 2, emptyMid + 20);
    }
    ctx.restore();
    ctx.restore();
    return canvas.encode('png');
  }

  const avatarUrls = [...new Set(entries.filter((entry) => !entry.avatarImage).map((entry) => entry.avatarUrl).filter(Boolean))];
  const avatarMap = new Map(await Promise.all(avatarUrls.map(async (url) => [url, await loadAvatarImage(url)])));

  const chipWidth = measureRankChipWidth(ctx, entries.map((entry) => entry.rank));
  entries.forEach((entry, index) => {
    const columnIndex = listColumnCount > 1 ? index % listColumnCount : 0;
    const rowIndex = listColumnCount > 1 ? Math.floor(index / listColumnCount) : index;
    // A jobb oszlop a maradék pixelt is megkapja, hogy a jobb szél pontosan a fejléccel egy vonalban legyen.
    const rowX = contentX + columnIndex * (listColumnWidth + LIST_COLUMN_GAP);
    const rowWidth = columnIndex === listColumnCount - 1 ? contentRight - rowX : listColumnWidth;
    const rowY = listTop + rowIndex * (LIST_ROW_HEIGHT + LIST_ROW_GAP);
    const avatarImage = entry.avatarImage ?? avatarMap.get(entry.avatarUrl) ?? null;
    drawRankedRow(ctx, entry, rowX, rowY, rowWidth, avatarImage, chipWidth);
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_NAME_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  formatNumber,
  clamp,
  lerp,
  hslaColor,
  getPageBadgeStyle,
  normalizeDisplayName,
  sanitizeDisplayCandidate,
  pickDisplayName,
  pickCompactDisplayName,
  truncateToWidth,
  fitTextToWidth,
  hashString,
  getInitials,
  formatFallbackUserLabel,
  chunkArray,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawBrandHeader,
  drawAmbientBackground,
  renderRankedListCard,
  formatCompactNumber,
  getAvatarPalette,
  getRankPalette,
};
