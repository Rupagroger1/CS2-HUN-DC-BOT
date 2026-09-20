const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  escapeMarkdown,
} = require('discord.js');
const canvasLib = require('@napi-rs/canvas');
const { createCanvas, loadImage } = canvasLib;
const { getCreditTopUsers } = require('../services/economy');
const { fetchWithTimeout, withTimeout } = require('../services/asyncUtils');

// Ugyanaz a vizuális nyelv, mint a toplista.js kép-módja (renderToplistImage) - szándékosan
// nem osztott modulból, hanem önálló másolatból, hogy ne kelljen a nagy, korábban már
// átvizsgált toplista.js-hez hozzányúlni. A layout/szín-konstansok innen szó szerint átvéve.
const PAGE_LIMIT = 10;
const PAGINATION_TIMEOUT_MS = 120_000;
const LEADERBOARD_RENDER_MODE = (process.env.KREDIT_RANGSOR_RENDER_MODE ?? 'image').trim().toLowerCase();
const MEMBER_CACHE_MS = Number.parseInt(process.env.KREDIT_RANGSOR_MEMBER_CACHE_MS ?? '300000', 10);
const MEMBER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const IMAGE_FETCH_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_IMAGE_FETCH_TIMEOUT_MS ?? '10000', 10);
const PAGE_BUILD_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_PAGE_BUILD_TIMEOUT_MS ?? '25000', 10);
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_RENDER_TIMEOUT_MS ?? '12000', 10);
const REPLY_TIMEOUT_MS = Number.parseInt(process.env.KREDIT_RANGSOR_REPLY_TIMEOUT_MS ?? '10000', 10);
const COMMAND_TIMEOUT_MS = Math.max(30000, PAGE_BUILD_TIMEOUT_MS + 10000);

const IMAGE_WIDTH = 1280;
const IMAGE_PADDING = 18;
const IMAGE_OUTER_RADIUS = 26;
const IMAGE_HEADER_HEIGHT = 108;
const IMAGE_HEADER_PANEL_HEIGHT = 92;
const IMAGE_HEADER_TITLE_SIZE = 54;
const IMAGE_HEADER_BADGE_WIDTH = 154;
const IMAGE_HEADER_BADGE_HEIGHT = 50;
const IMAGE_HEADER_GUILD_FONT_SIZE = 20;
const IMAGE_LIST_ROW_HEIGHT = 88;
const IMAGE_LIST_ROW_GAP = 12;
const IMAGE_LIST_COLUMN_GAP = 18;
const IMAGE_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const IMAGE_HEADING_FONT = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';
const IMAGE_NAME_FONT = '"Noto Sans", "DejaVu Sans", "Arial", sans-serif';
const IMAGE_TEXT = '#eef4ff';
const IMAGE_MUTED = '#b7c7e8';
const IMAGE_ROW_FILL = 'rgba(18, 31, 55, 0.84)';
const IMAGE_ROW_STROKE = 'rgba(172, 206, 255, 0.13)';

const userCache = new Map();
const avatarCache = new Map();

// --- rajzoló segédfüggvények (toplista.js recept, változtatás nélkül) ---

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

// --- felhasználó-azonosítás (cache -> guild member cache -> client.users.fetch fallback) ---
// Ugyanaz a lánc, mint a toplista.js TOPLIST_FETCH_MEMBERS=false ága: senkit nem dobunk el,
// mindenkinek próbálunk nevet/avatart találni, akkor is, ha épp nincs a guild member cache-ben.

function getCachedUser(userId) {
  const entry = userCache.get(userId);
  if (!entry) return { hit: false, user: null };
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    userCache.delete(userId);
    return { hit: false, user: null };
  }
  return { hit: true, user: entry.user ?? null };
}

function setCachedUser(userId, user) {
  const ttl = Number.isFinite(MEMBER_CACHE_MS) ? MEMBER_CACHE_MS : 300000;
  if (ttl <= 0) return;
  userCache.set(userId, {
    user: user ?? null,
    expiresAt: Date.now() + ttl,
  });
}

async function batchFetchUsers(client, userIds) {
  const uniqueIds = [...new Set(userIds)].filter(Boolean);
  if (!uniqueIds.length) return;

  await Promise.all(uniqueIds.map(async (userId) => {
    try {
      const user = await withTimeout(
        () => client.users.fetch(userId),
        MEMBER_FETCH_TIMEOUT_MS,
        `Kredit rangsor user fetch (${userId})`,
      );
      setCachedUser(userId, user ?? null);
    } catch {
      setCachedUser(userId, null);
    }
  }));
}

function resolveEntryIdentity(guild, entry) {
  const member = guild.members.cache.get(entry.userId) ?? null;
  const cachedUser = getCachedUser(entry.userId);
  const user = member?.user
    ?? (cachedUser.hit ? cachedUser.user : null)
    ?? guild.client.users.cache.get(entry.userId)
    ?? null;

  const displayName = pickCompactDisplayName(
    member?.displayName,
    user?.globalName,
    user?.username,
  ) || formatFallbackUserLabel(entry.userId);

  const avatarUrl = member?.displayAvatarURL?.({
    extension: 'png',
    forceStatic: true,
    size: 128,
  }) ?? user?.displayAvatarURL?.({
    extension: 'png',
    forceStatic: true,
    size: 128,
  }) ?? null;

  return {
    ...entry,
    displayName,
    avatarUrl,
  };
}

async function resolveEntries(guild, entries) {
  const missingUserIds = [];

  for (const entry of entries) {
    if (guild.members.cache.has(entry.userId)) continue;
    const cachedUser = getCachedUser(entry.userId);
    if (cachedUser.hit) continue;
    if (guild.client.users.cache.has(entry.userId)) continue;
    missingUserIds.push(entry.userId);
  }

  if (missingUserIds.length) {
    await batchFetchUsers(guild.client, missingUserIds);
  }

  return entries.map((entry) => resolveEntryIdentity(guild, entry));
}

async function fetchImage(url) {
  if (!url) return null;
  const response = await fetchWithTimeout(
    url,
    {},
    IMAGE_FETCH_TIMEOUT_MS,
    `Kredit rangsor avatar letoltes: ${url}`,
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return loadImage(buffer);
}

async function loadAvatarImage(url) {
  if (!url) return null;
  const cached = avatarCache.get(url);
  if (cached) {
    return cached instanceof Promise ? cached : Promise.resolve(cached);
  }

  const promise = fetchImage(url)
    .catch(() => null)
    .then((image) => {
      avatarCache.set(url, image);
      return image;
    });

  avatarCache.set(url, promise);
  return promise;
}

// --- lista-sor: egyetlen jobbra igazított "X kredit" statisztika a toplista XP+Szint páros helyett ---

function drawListRow(ctx, entry, x, y, width, avatarImage) {
  const podiumPalette = entry.rank <= 3 ? getRankPalette(entry.rank) : null;
  const badgeWidth = 64;
  const badgeHeight = 40;
  const gap = 18;
  const avatarSize = 58;
  const badgeX = x + 18;
  const badgeY = y + Math.round((IMAGE_LIST_ROW_HEIGHT - badgeHeight) / 2);
  const avatarX = badgeX + badgeWidth + gap;
  const avatarY = y + Math.round((IMAGE_LIST_ROW_HEIGHT - avatarSize) / 2);
  const rowCenterY = y + IMAGE_LIST_ROW_HEIGHT / 2;
  const textStartX = avatarX + avatarSize + gap;
  const statusRightX = x + width - 24;

  ctx.save();
  ctx.shadowColor = podiumPalette ? 'rgba(255, 226, 161, 0.10)' : 'rgba(6, 10, 26, 0.20)';
  ctx.shadowBlur = podiumPalette ? 14 : 8;
  ctx.shadowOffsetY = 3;
  fillRoundedRect(
    ctx,
    x,
    y,
    width,
    IMAGE_LIST_ROW_HEIGHT,
    20,
    IMAGE_ROW_FILL,
    podiumPalette ? null : IMAGE_ROW_STROKE,
  );
  ctx.restore();

  const rowGloss = ctx.createLinearGradient(x, y, x, y + IMAGE_LIST_ROW_HEIGHT);
  rowGloss.addColorStop(0, 'rgba(255,255,255,0.08)');
  rowGloss.addColorStop(0.42, 'rgba(255,255,255,0.025)');
  rowGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, IMAGE_LIST_ROW_HEIGHT, 20, rowGloss);

  if (podiumPalette) {
    const rowOverlay = ctx.createLinearGradient(x, y, x + width, y + IMAGE_LIST_ROW_HEIGHT);
    rowOverlay.addColorStop(0, `${podiumPalette.card[0]}22`);
    rowOverlay.addColorStop(1, `${podiumPalette.card[1]}10`);
    fillRoundedRect(ctx, x, y, width, IMAGE_LIST_ROW_HEIGHT, 20, rowOverlay);

    const rowStroke = ctx.createLinearGradient(x, y, x + width, y);
    rowStroke.addColorStop(0, `${podiumPalette.badge[0]}cc`);
    rowStroke.addColorStop(1, `${podiumPalette.badge[1]}99`);
    ctx.save();
    drawRoundedRect(ctx, x + 0.5, y + 0.5, width - 1, IMAGE_LIST_ROW_HEIGHT - 1, 20);
    ctx.strokeStyle = rowStroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  drawCapsule(
    ctx,
    badgeX,
    badgeY,
    badgeWidth,
    badgeHeight,
    podiumPalette ? podiumPalette.badge : ['#173967', '#3b6dbc'],
    `#${entry.rank}`,
    {
      color: podiumPalette ? '#08111f' : '#f8fbff',
      fontSize: 18,
      stroke: podiumPalette ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.12)',
      shadowColor: podiumPalette ? 'rgba(255,255,255,0.10)' : 'rgba(72, 122, 255, 0.22)',
      shadowBlur: podiumPalette ? 16 : 14,
      shadowOffsetY: 3,
    },
  );

  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, entry.displayName, entry.userId);

  ctx.save();

  const statText = `${formatNumber(entry.creditBalance)} kredit`;
  const totalRightAreaWidth = Math.max(180, statusRightX - textStartX);
  const minNameWidth = 140;
  const maxStatWidth = Math.max(160, totalRightAreaWidth - minNameWidth - 18);
  const statFit = fitTextToWidth(ctx, statText, {
    maxWidth: Math.min(260, maxStatWidth),
    baseSize: 24,
    minSize: 15,
    weight: 900,
    fontFamily: IMAGE_HEADING_FONT,
  });
  const statX = statusRightX;
  const nameMaxWidth = Math.max(120, (statX - statFit.width - 18) - textStartX - 18);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, statText, statX, rowCenterY, {
    font: statFit.font,
    fillStyle: podiumPalette ? podiumPalette.accent : IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.38)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    align: 'right',
    baseline: 'middle',
  });

  ctx.textAlign = 'left';
  const nameFont = `800 22px ${IMAGE_NAME_FONT}`;
  const name = truncateToWidth(ctx, entry.displayName, nameMaxWidth, { font: nameFont });
  drawGlowText(ctx, name, textStartX, rowCenterY, {
    font: nameFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    align: 'left',
    baseline: 'middle',
  });

  ctx.restore();
}

async function renderLeaderboardImage({ page, guildName, entries }) {
  const contentX = IMAGE_PADDING;
  const contentWidth = IMAGE_WIDTH - IMAGE_PADDING * 2;
  const listColumnCount = entries.length
    ? (entries.length > 4 ? 2 : 1)
    : 0;
  const listRows = listColumnCount > 0
    ? Math.ceil(entries.length / listColumnCount)
    : 0;
  const listHeight = listRows
    ? (listRows * IMAGE_LIST_ROW_HEIGHT) + ((listRows - 1) * IMAGE_LIST_ROW_GAP)
    : 0;
  const listColumnWidth = listColumnCount > 1
    ? Math.floor((contentWidth - IMAGE_LIST_COLUMN_GAP) / 2)
    : contentWidth;
  const contentHeight = IMAGE_HEADER_HEIGHT + listHeight + 24;
  const imageHeight = IMAGE_PADDING * 2 + contentHeight;

  const canvas = createCanvas(IMAGE_WIDTH, imageHeight);
  const ctx = canvas.getContext('2d');
  const headerPanelX = IMAGE_PADDING;
  const headerPanelY = IMAGE_PADDING;
  const headerPanelWidth = contentWidth;
  const headerPanelCenterY = headerPanelY + IMAGE_HEADER_PANEL_HEIGHT / 2;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, IMAGE_WIDTH, imageHeight, IMAGE_OUTER_RADIUS);
  ctx.clip();
  drawAmbientBackground(ctx, IMAGE_WIDTH, imageHeight);

  const ambientSpot = ctx.createRadialGradient(IMAGE_WIDTH * 0.22, imageHeight * 0.12, 30, IMAGE_WIDTH * 0.22, imageHeight * 0.12, 260);
  ambientSpot.addColorStop(0, 'rgba(255, 214, 111, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(255, 214, 111, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const ambientSpotRight = ctx.createRadialGradient(IMAGE_WIDTH * 0.82, imageHeight * 0.08, 20, IMAGE_WIDTH * 0.82, imageHeight * 0.08, 220);
  ambientSpotRight.addColorStop(0, 'rgba(152, 111, 255, 0.08)');
  ambientSpotRight.addColorStop(1, 'rgba(152, 111, 255, 0)');
  ctx.fillStyle = ambientSpotRight;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const headerGradient = ctx.createLinearGradient(
    headerPanelX,
    headerPanelY,
    headerPanelX + headerPanelWidth,
    headerPanelY + IMAGE_HEADER_PANEL_HEIGHT,
  );
  headerGradient.addColorStop(0, 'rgba(18, 35, 58, 0.72)');
  headerGradient.addColorStop(0.52, 'rgba(20, 35, 70, 0.64)');
  headerGradient.addColorStop(1, 'rgba(42, 28, 78, 0.60)');

  fillRoundedRect(
    ctx,
    headerPanelX,
    headerPanelY,
    headerPanelWidth,
    IMAGE_HEADER_PANEL_HEIGHT,
    28,
    headerGradient,
    'rgba(180, 210, 255, 0.10)',
  );

  const avatarUrls = [...new Set(entries.map((entry) => entry.avatarUrl).filter(Boolean))];
  const avatarMap = new Map(await Promise.all(avatarUrls.map(async (url) => [url, await loadAvatarImage(url)])));

  const titleX = headerPanelX + 20;
  const badgeX = headerPanelX + Math.round((headerPanelWidth - IMAGE_HEADER_BADGE_WIDTH) / 2);
  const guildRightX = headerPanelX + headerPanelWidth - 18;
  const pageBadgeStyle = getPageBadgeStyle(page);

  // Dinamikusan zsugorodó cím, hogy a "Kredit Rangsor" se lógjon bele a középre igazított
  // oldal-jelvénybe - a toplista "Toplista" szava rövidebb, ezért ott ez fix méretben is
  // elfért, itt biztosra megyünk.
  const titleMaxWidth = Math.max(140, badgeX - titleX - 24);
  const titleFit = fitTextToWidth(ctx, 'Kredit Rangsor', {
    maxWidth: titleMaxWidth,
    baseSize: IMAGE_HEADER_TITLE_SIZE,
    minSize: 30,
    weight: 900,
    fontFamily: IMAGE_HEADING_FONT,
  });

  drawGlowText(ctx, titleFit.text, titleX, headerPanelCenterY, {
    font: titleFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.68)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(255, 214, 111, 0.18)',
    glowBlur: 2.2,
    baseline: 'middle',
  });

  drawCapsule(
    ctx,
    badgeX,
    headerPanelCenterY - IMAGE_HEADER_BADGE_HEIGHT / 2,
    IMAGE_HEADER_BADGE_WIDTH,
    IMAGE_HEADER_BADGE_HEIGHT,
    pageBadgeStyle.colors,
    `Oldal ${page}`,
    {
      color: pageBadgeStyle.textColor,
      fontSize: 22,
      stroke: pageBadgeStyle.stroke,
      shadowColor: pageBadgeStyle.shadowColor,
      shadowBlur: pageBadgeStyle.shadowBlur,
      shadowOffsetY: 4,
    },
  );

  if (guildName) {
    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${IMAGE_HEADER_GUILD_FONT_SIZE}px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(truncateToWidth(ctx, guildName, 360, {
      font: `700 ${IMAGE_HEADER_GUILD_FONT_SIZE}px ${IMAGE_FONT}`,
    }), guildRightX, headerPanelCenterY);
    ctx.restore();
  }

  const listStartY = IMAGE_PADDING + IMAGE_HEADER_HEIGHT + 6;

  if (entries.length) {
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const columnIndex = listColumnCount > 1 ? index % listColumnCount : 0;
      const rowIndex = listColumnCount > 1 ? Math.floor(index / listColumnCount) : index;
      const rowX = contentX + columnIndex * (listColumnWidth + IMAGE_LIST_COLUMN_GAP);
      const rowY = listStartY + rowIndex * (IMAGE_LIST_ROW_HEIGHT + IMAGE_LIST_ROW_GAP);
      drawListRow(ctx, entry, rowX, rowY, listColumnWidth, avatarMap.get(entry.avatarUrl) ?? null);
    }
  }

  ctx.restore();
  return canvas.encode('png');
}

function buildPagerRow(page, hasNext) {
  const prev = new ButtonBuilder()
    .setCustomId(`kredit-rangsor:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(`kredit-rangsor:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(!hasNext);

  return new ActionRowBuilder().addComponents(prev, next);
}

function buildEmbedFallbackPage(page, entries, hasNext) {
  const lines = entries.length
    ? entries.map((entry) => `**#${entry.rank}** ${escapeMarkdown(entry.displayName)} | ${formatNumber(entry.creditBalance)} kredit`)
    : ['Nincs adat.'];

  const embed = new EmbedBuilder()
    .setColor(0xd6b400)
    .setTitle(`💰 Kredit Rangsor - Oldal ${page}`)
    .setDescription(lines.join('\n'));

  return {
    page,
    embeds: [embed],
    files: [],
    components: [buildPagerRow(page, hasNext)],
  };
}

async function buildPage(interaction, requestedPage) {
  const page = Math.max(1, requestedPage);
  const offset = (page - 1) * PAGE_LIMIT;

  const rows = await getCreditTopUsers(interaction.guild.id, PAGE_LIMIT, offset);

  if (!rows.length && page > 1) {
    return buildPage(interaction, page - 1);
  }

  const rawEntries = rows.map((row, index) => ({
    userId: row.userId,
    creditBalance: Number(row.creditBalance) || 0,
    rank: offset + index + 1,
  }));
  const entries = await resolveEntries(interaction.guild, rawEntries);
  const hasNext = rows.length >= PAGE_LIMIT;

  const embedFallback = buildEmbedFallbackPage(page, entries, hasNext);

  if (LEADERBOARD_RENDER_MODE !== 'embed') {
    try {
      const imageBuffer = await withTimeout(
        () => renderLeaderboardImage({
          page,
          guildName: interaction.guild?.name ?? null,
          entries,
        }),
        RENDER_TIMEOUT_MS,
        `Kredit rangsor kep render (${page})`,
      );
      const attachment = new AttachmentBuilder(imageBuffer, { name: `kredit-rangsor-${page}.png` });
      return {
        page,
        files: [attachment],
        embeds: [],
        components: [buildPagerRow(page, hasNext)],
        fallbackPayload: embedFallback,
      };
    } catch (error) {
      console.error(`Kredit rangsor kép renderelése sikertelen: ${error.message}`);
    }
  }

  return { ...embedFallback, fallbackPayload: embedFallback };
}

function toMessagePayload(pageData, options = {}) {
  const payload = {
    embeds: pageData.embeds ?? [],
    components: pageData.components ?? [],
  };

  if (pageData.files?.length) {
    payload.files = pageData.files;
    payload.attachments = [];
  } else if (options.clearAttachments) {
    payload.attachments = [];
  }

  return payload;
}

async function editInteractionReply(interaction, pageData, label) {
  try {
    return await withTimeout(
      () => interaction.editReply(toMessagePayload(pageData)),
      REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Kredit rangsor reply fallbackra valt: ${error.message}`);
    return interaction.editReply(
      toMessagePayload(pageData.fallbackPayload ?? pageData, { clearAttachments: true }),
    );
  }
}

async function editMessage(message, pageData, label) {
  try {
    await withTimeout(
      () => message.edit(toMessagePayload(pageData)),
      REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Kredit rangsor szerkesztes fallbackra valt: ${error.message}`);
    await message.edit(
      toMessagePayload(pageData.fallbackPayload ?? pageData, { clearAttachments: true }),
    ).catch(() => {});
  }
}

module.exports = {
  timeoutMs: COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: true,
  busyMessage: 'A kredit rangsor még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('kredit-rangsor')
    .setDescription('Szerver kredit-ranglista egyenleg szerint, lapozható.')
    .setDescriptionLocalization('hu', 'Szerver kredit-ranglista egyenleg szerint, lapozható.')
    .addIntegerOption((option) => option
      .setName('oldal')
      .setDescription('Kezdő oldal (1...)')
      .setMinValue(1)
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    let initial;
    try {
      initial = await withTimeout(
        () => buildPage(interaction, page),
        PAGE_BUILD_TIMEOUT_MS,
        `Kredit rangsor oldal epites (${page})`,
      );
      page = initial.page;
    } catch (error) {
      console.error(`Kredit rangsor inicializálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A lista betöltése túl sokáig tartott. Próbáld meg kicsit később.',
      });
      return;
    }

    const message = await editInteractionReply(interaction, initial, `Kredit rangsor reply (${page})`);

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('kredit-rangsor:')
      && componentInteraction.user.id === interaction.user.id
      && componentInteraction.message.id === message.id;

    let isUpdating = false;
    const collector = message.createMessageComponentCollector({
      filter,
      time: PAGINATION_TIMEOUT_MS,
    });

    collector.on('collect', async (button) => {
      if (isUpdating) {
        await button.deferUpdate().catch(() => {});
        return;
      }

      isUpdating = true;
      try {
        const [, action, currentPageRaw] = button.customId.split(':');
        const currentPage = Number.parseInt(currentPageRaw, 10) || page;
        const requestedPage = action === 'prev'
          ? Math.max(1, currentPage - 1)
          : currentPage + 1;

        await button.deferUpdate().catch(() => {});

        const nextPage = await withTimeout(
          () => buildPage(interaction, requestedPage),
          PAGE_BUILD_TIMEOUT_MS,
          `Kredit rangsor oldal epites (${requestedPage})`,
        );
        page = nextPage.page;

        await editMessage(message, nextPage, `Kredit rangsor oldal kuldes (${requestedPage})`);
      } catch (error) {
        console.error(`Kredit rangsor lapváltása sikertelen: ${error.message}`);
        await button.followUp({
          content: 'Az oldal betöltése túl sokáig tartott. Próbáld meg újra.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
      } finally {
        isUpdating = false;
      }
    });

    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => {});
    });
  },
};
