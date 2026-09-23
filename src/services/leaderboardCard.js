const { loadImage } = require('@napi-rs/canvas');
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

function formatNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return value.toLocaleString('hu-HU');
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
  while (characters.length > 1 && ctx.measureText(`${characters.join('')}...`).width > maxWidth) {
    characters.pop();
  }

  if (options.font) {
    ctx.font = restoreFont;
  }
  return `${characters.join('')}...`;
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
  fillRoundedRect(ctx, x, y, size, size, radius, gradient, 'rgba(255,255,255,0.14)');
  ctx.restore();

  if (image) {
    ctx.save();
    drawRoundedRect(ctx, x, y, size, size, radius);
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
  drawAmbientBackground,
  getAvatarPalette,
  getRankPalette,
};
