const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const canvasLib = require('@napi-rs/canvas');
const { createCanvas, loadImage } = canvasLib;
const {
  XP_TYPES,
  computeLevelFromXP,
  getProfileTopUsers,
  getProfileRankPosition,
  getUserStats,
} = require('../leveling');
const { drawAvatarDecorations } = require('../rankCard');
const { calculateProfileXP, computeProfileLevel } = require('../progression');
const { fetchWithTimeout, withTimeout } = require('../services/asyncUtils');

const TOPLIST_LIMIT = (() => {
  const raw = Number.parseInt(process.env.TOPLIST_ITEMS_PER_PAGE ?? '10', 10);
  if (!Number.isFinite(raw)) return 10;
  return Math.min(10, Math.max(5, raw));
})();
const TOPLIST_FIRST_PAGE_LIMIT = TOPLIST_LIMIT;
const TOPLIST_RENDER_MODE = (process.env.TOPLIST_RENDER_MODE ?? 'embed').trim().toLowerCase();
const TOPLIST_FETCH_MEMBERS = (process.env.TOPLIST_FETCH_MEMBERS ?? 'false').trim().toLowerCase() === 'true';
const TOPLIST_MEMBER_CACHE_MS = Number.parseInt(process.env.TOPLIST_MEMBER_CACHE_MS ?? '300000', 10);
const TOPLIST_FETCH_MULTIPLIER = Number.parseInt(
  process.env.TOPLIST_FETCH_MULTIPLIER ?? (TOPLIST_FETCH_MEMBERS ? '3' : '1'),
  10,
);
const FETCH_MULTIPLIER = Number.isFinite(TOPLIST_FETCH_MULTIPLIER)
  ? Math.max(1, TOPLIST_FETCH_MULTIPLIER)
  : 1;
const PAGINATION_TIMEOUT_MS = 120_000;
const TOPLIST_MEMBER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const TOPLIST_IMAGE_FETCH_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_IMAGE_FETCH_TIMEOUT_MS ?? '10000', 10);
const TOPLIST_PAGE_BUILD_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_PAGE_BUILD_TIMEOUT_MS ?? '25000', 10);
const TOPLIST_RENDER_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_RENDER_TIMEOUT_MS ?? '12000', 10);
const TOPLIST_REPLY_TIMEOUT_MS = Number.parseInt(process.env.TOPLIST_REPLY_TIMEOUT_MS ?? '10000', 10);
const TOPLIST_COMMAND_TIMEOUT_MS = Math.max(30000, TOPLIST_PAGE_BUILD_TIMEOUT_MS + 10000);
const MAX_FIELD_VALUE_LENGTH = 1024;

const IMAGE_WIDTH = 1280;
const IMAGE_PADDING = 18;
const IMAGE_OUTER_RADIUS = 26;
const IMAGE_HEADER_HEIGHT = 108;
const IMAGE_HEADER_PANEL_HEIGHT = 92;
const IMAGE_HEADER_TITLE_SIZE = 54;
const IMAGE_HEADER_BADGE_WIDTH = 154;
const IMAGE_HEADER_BADGE_HEIGHT = 50;
const IMAGE_HEADER_GUILD_FONT_SIZE = 20;
const IMAGE_SECTION_GAP = 22;
const IMAGE_SECTION_LABEL_HEIGHT = 42;
const IMAGE_FEATURED_GAP = 26;
const IMAGE_FEATURED_HEIGHT = 228;
const IMAGE_LIST_ROW_HEIGHT = 88;
const IMAGE_LIST_ROW_GAP = 12;
const IMAGE_LIST_COLUMN_GAP = 18;
const IMAGE_SELF_PANEL_HEIGHT = 132;
const IMAGE_SELF_CARD_TOP_GAP = 6;
const IMAGE_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const IMAGE_HEADING_FONT = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';
const IMAGE_NAME_FONT = '"Noto Sans", "DejaVu Sans", "Arial", sans-serif';
const IMAGE_TEXT = '#eef4ff';
const IMAGE_MUTED = '#b7c7e8';
const IMAGE_PANEL = 'rgba(15, 27, 48, 0.74)';
const IMAGE_PANEL_BORDER = 'rgba(167, 198, 255, 0.18)';
const IMAGE_ROW_FILL = 'rgba(18, 31, 55, 0.84)';
const IMAGE_ROW_STROKE = 'rgba(172, 206, 255, 0.13)';
const IMAGE_ACCENT = '#9fdcff';

const memberCache = new Map();
const userCache = new Map();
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
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeDisplayCandidate(value) {
  const normalized = normalizeDisplayName(value);
  if (!normalized) {
    return '';
  }

  const withoutDecorativeGlyphs = normalized
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (/[\p{L}\p{N}]/u.test(withoutDecorativeGlyphs)) {
    return withoutDecorativeGlyphs;
  }

  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}

function pickDisplayName(...candidates) {
  return pickCompactDisplayName(...candidates);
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

function formatEntries(entries, startPosition = 1) {
  if (!entries.length) return 'Nincs adat.';

  const lines = [];
  let currentLength = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const position = Number.isFinite(entry.rank) ? entry.rank : startPosition + index;
    const name = (entry.displayName ?? formatFallbackUserLabel(entry.userId)).replace(/`/g, '\'');
    const line = `**#${position}** ${name} | ${formatNumber(entry.profileXP)} XP | Szint ${formatNumber(entry.profileLevel)}`;
    const separatorLength = lines.length ? 1 : 0;
    const nextLength = currentLength + separatorLength + line.length;
    if (nextLength > MAX_FIELD_VALUE_LENGTH) break;
    lines.push(line);
    currentLength = nextLength;
  }

  return lines.length ? lines.join('\n') : 'Nincs adat.';
}

function getCachedMember(userId) {
  const entry = memberCache.get(userId);
  if (!entry) return { hit: false, member: null };
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    memberCache.delete(userId);
    return { hit: false, member: null };
  }
  return { hit: true, member: entry.member ?? null };
}

function setCachedMember(userId, member) {
  const ttl = Number.isFinite(TOPLIST_MEMBER_CACHE_MS) ? TOPLIST_MEMBER_CACHE_MS : 300000;
  if (ttl <= 0) return;
  memberCache.set(userId, {
    member: member ?? null,
    expiresAt: Date.now() + ttl,
  });
}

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
  const ttl = Number.isFinite(TOPLIST_MEMBER_CACHE_MS) ? TOPLIST_MEMBER_CACHE_MS : 300000;
  if (ttl <= 0) return;
  userCache.set(userId, {
    user: user ?? null,
    expiresAt: Date.now() + ttl,
  });
}

function chunkArray(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
}

async function batchFetchMembers(guild, userIds) {
  if (!userIds.length) return;
  const chunks = chunkArray([...new Set(userIds)], 100);
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const fetched = await withTimeout(
        () => guild.members.fetch({ user: chunk, force: false }),
        TOPLIST_MEMBER_FETCH_TIMEOUT_MS,
        `Toplista member fetch (${chunk.length} fo)`,
      );
      for (const id of chunk) {
        const member = fetched.get(id) ?? null;
        setCachedMember(id, member);
        if (member?.user) {
          setCachedUser(id, member.user);
        }
      }
    } catch {
      for (const id of chunk) {
        setCachedMember(id, null);
      }
    }
  }));
}

async function batchFetchUsers(client, userIds) {
  const uniqueIds = [...new Set(userIds)].filter(Boolean);
  if (!uniqueIds.length) return;

  await Promise.all(uniqueIds.map(async (userId) => {
    try {
      const user = await withTimeout(
        () => client.users.fetch(userId),
        TOPLIST_MEMBER_FETCH_TIMEOUT_MS,
        `Toplista user fetch (${userId})`,
      );
      setCachedUser(userId, user ?? null);
    } catch {
      setCachedUser(userId, null);
    }
  }));
}

function resolveEntryIdentity(guild, entry, localCache) {
  const member = localCache.get(entry.userId)
    ?? guild.members.cache.get(entry.userId)
    ?? null;
  const cachedUser = getCachedUser(entry.userId);
  const user = member?.user
    ?? (cachedUser.hit ? cachedUser.user : null)
    ?? guild.client.users.cache.get(entry.userId)
    ?? null;

  const displayName = pickDisplayName(
    member?.displayName,
    user?.globalName,
    user?.username,
  ) || formatFallbackUserLabel(entry.userId);
  const compactName = pickCompactDisplayName(
    member?.displayName,
    user?.globalName,
    user?.username,
  ) || displayName;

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
    compactName,
    avatarUrl,
    initials: getInitials(displayName),
  };
}

async function filterEntriesByMembership(guild, entries, desiredLimit, localCache = new Map()) {
  if (!entries.length) return [];

  if (!TOPLIST_FETCH_MEMBERS) {
    const sliced = entries.slice(0, desiredLimit);
    const missingUserIds = [];

    for (const entry of sliced) {
      if (localCache.has(entry.userId)) continue;
      const cachedMember = guild.members.cache.get(entry.userId) ?? null;
      localCache.set(entry.userId, cachedMember);
      if (cachedMember) {
        setCachedMember(entry.userId, cachedMember);
        if (cachedMember.user) {
          setCachedUser(entry.userId, cachedMember.user);
        }
        continue;
      }

      const cachedUser = getCachedUser(entry.userId);
      if (cachedUser.hit) {
        continue;
      }

      const inMemoryUser = guild.client.users.cache.get(entry.userId) ?? null;
      if (inMemoryUser) {
        setCachedUser(entry.userId, inMemoryUser);
        continue;
      }

      missingUserIds.push(entry.userId);
    }

    if (missingUserIds.length) {
      await batchFetchUsers(guild.client, missingUserIds);
    }

    return sliced.map((entry) => resolveEntryIdentity(guild, entry, localCache));
  }

  const filtered = [];
  const missingIds = [];

  for (const entry of entries) {
    const cachedLocal = localCache.get(entry.userId);
    if (cachedLocal !== undefined) continue;
    const inMemory = guild.members.cache.get(entry.userId) ?? null;
    if (inMemory) {
      localCache.set(entry.userId, inMemory);
      setCachedMember(entry.userId, inMemory);
      continue;
    }
    const cached = getCachedMember(entry.userId);
    if (cached.hit) {
      localCache.set(entry.userId, cached.member);
      continue;
    }
    missingIds.push(entry.userId);
  }

  if (missingIds.length) {
    await batchFetchMembers(guild, missingIds);
    for (const id of missingIds) {
      const cached = getCachedMember(id);
      localCache.set(id, cached.member);
    }
  }

  for (const entry of entries) {
    const member = localCache.get(entry.userId) ?? null;
    if (!member) continue;
    filtered.push(resolveEntryIdentity(guild, entry, localCache));
    if (filtered.length === desiredLimit) break;
  }

  return filtered;
}

async function getFilteredTopUsers(guild, offset, limit, localCache) {
  const rawEntries = await getProfileTopUsers(
    guild.id,
    limit * FETCH_MULTIPLIER,
    offset,
  );
  const withRank = rawEntries.map((entry, index) => ({ ...entry, rank: offset + index + 1 }));
  return filterEntriesByMembership(guild, withRank, limit, localCache);
}

function getPageOffset(page) {
  if (page <= 1) return 0;
  return TOPLIST_FIRST_PAGE_LIMIT + ((page - 2) * TOPLIST_LIMIT);
}

function getPageLimit(page) {
  return page === 1 ? TOPLIST_FIRST_PAGE_LIMIT : TOPLIST_LIMIT;
}

async function fetchImage(url) {
  if (!url) return null;
  const response = await fetchWithTimeout(
    url,
    {},
    TOPLIST_IMAGE_FETCH_TIMEOUT_MS,
    `Toplista avatar letoltes: ${url}`,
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

function buildPagerRow(page, hasNext) {
  const previousButton = new ButtonBuilder()
    .setCustomId(`toplista:prev:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Előző')
    .setDisabled(page <= 1);

  const nextButton = new ButtonBuilder()
    .setCustomId(`toplista:next:${page}`)
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Következő')
    .setDisabled(!hasNext);

  return new ActionRowBuilder().addComponents(previousButton, nextButton);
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
      levelBadge: ['rgba(133, 105, 34, 0.92)', 'rgba(195, 155, 64, 0.78)'],
      levelText: '#fff6dc',
    };
  }
  if (rank === 2) {
    return {
      card: ['#33455f', '#93a8c6'],
      accent: '#eff6ff',
      badge: ['#eef3fb', '#a9b8cc'],
      levelBadge: ['rgba(66, 91, 124, 0.92)', 'rgba(126, 153, 194, 0.76)'],
      levelText: '#f5f9ff',
    };
  }
  if (rank === 3) {
    return {
      card: ['#63362a', '#cb815d'],
      accent: '#ffe4d6',
      badge: ['#ffd8c7', '#d17a52'],
      levelBadge: ['rgba(120, 69, 48, 0.92)', 'rgba(194, 123, 83, 0.76)'],
      levelText: '#fff0e8',
    };
  }
  return {
    card: ['#142844', '#27497c'],
    accent: '#dbeafe',
    badge: ['#c7ddff', '#4f7bff'],
    levelBadge: ['rgba(22, 54, 101, 0.95)', 'rgba(53, 105, 183, 0.82)'],
    levelText: '#eef4ff',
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

function drawAvatar(ctx, x, y, size, image, fallbackLabel, seed, decorations = null) {
  const radius = size / 2;
  const centerX = x + radius;
  const centerY = y + radius;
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

  if (decorations) {
    drawAvatarDecorations(ctx, centerX, centerY, radius, decorations, 'behind');
  }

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

  if (decorations) {
    drawAvatarDecorations(ctx, centerX, centerY, radius, decorations, 'front');
  }
}

function drawProgressBar(ctx, x, y, width, height, progress) {
  fillRoundedRect(ctx, x, y, width, height, height / 2, 'rgba(10, 17, 31, 0.92)', 'rgba(163, 189, 255, 0.10)');

  const safeProgress = Math.max(0, Math.min(1, progress));
  const fillWidth = Math.max(height, width * safeProgress);
  const gradient = ctx.createLinearGradient(x, y, x + fillWidth, y + height);
  gradient.addColorStop(0, '#5eead4');
  gradient.addColorStop(0.55, '#60a5fa');
  gradient.addColorStop(1, '#8b5cf6');
  fillRoundedRect(ctx, x, y, fillWidth, height, height / 2, gradient);

  const sheen = ctx.createLinearGradient(x, y, x, y + height);
  sheen.addColorStop(0, 'rgba(255,255,255,0.28)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, fillWidth, height / 1.8, height / 2, sheen);
}

function drawCanvasFrame(ctx, width, height) {
  const outerGradient = ctx.createLinearGradient(0, 0, width, height);
  outerGradient.addColorStop(0, 'rgba(140, 220, 255, 0.18)');
  outerGradient.addColorStop(0.45, 'rgba(120, 150, 255, 0.10)');
  outerGradient.addColorStop(1, 'rgba(8, 16, 32, 0.36)');

  ctx.save();
  drawRoundedRect(ctx, 0.5, 0.5, width - 1, height - 1, IMAGE_OUTER_RADIUS);
  ctx.strokeStyle = outerGradient;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  const topGlow = ctx.createLinearGradient(0, 0, width, 0);
  topGlow.addColorStop(0, 'rgba(120, 210, 255, 0.18)');
  topGlow.addColorStop(0.5, 'rgba(140, 160, 255, 0.10)');
  topGlow.addColorStop(1, 'rgba(255, 140, 210, 0.14)');
  fillRoundedRect(ctx, 10, 10, width - 20, 18, 9, topGlow);

  const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.18, width / 2, height / 2, Math.max(width, height) * 0.72);
  vignette.addColorStop(0, 'rgba(255,255,255,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.12)');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, width, height, IMAGE_OUTER_RADIUS);
  ctx.clip();
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function drawSectionLabel(ctx, x, y, title, subtitle) {
  const hasSubtitle = Boolean(subtitle);
  const subtitleY = y + 36;
  const underlineY = hasSubtitle ? y + 62 : y + 40;
  const underlineLength = hasSubtitle ? 132 : 104;
  const consumedHeight = hasSubtitle ? 76 : IMAGE_SECTION_LABEL_HEIGHT;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  drawGlowText(ctx, title, x, y, {
    font: `800 28px ${IMAGE_HEADING_FONT}`,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.10)',
    glowBlur: 1.8,
    glowAlpha: 0.75,
    baseline: 'top',
  });

  if (subtitle) {
    ctx.font = `500 15px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.fillText(subtitle, x, subtitleY);
  }

  const underline = ctx.createLinearGradient(x, underlineY, x + 220, underlineY);
  underline.addColorStop(0, 'rgba(120, 210, 255, 0.76)');
  underline.addColorStop(1, 'rgba(120, 210, 255, 0)');
  ctx.strokeStyle = underline;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, underlineY);
  ctx.lineTo(x + underlineLength, underlineY);
  ctx.stroke();

  ctx.restore();
  return consumedHeight;
}

function drawFeaturedCard(ctx, entry, x, y, width, height, avatarImage) {
  const palette = getRankPalette(entry.rank);
  const cardPadding = 18;
  const topBandHeight = 36;
  const avatarSize = 88;
  const avatarY = y + topBandHeight + 8;
  const avatarCenterY = avatarY + avatarSize / 2;
  const nameY = avatarY + avatarSize + 10;
  const xpPanelHeight = 44;
  const xpPanelY = y + height - xpPanelHeight - 14;
  const xpY = xpPanelY + xpPanelHeight / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(6, 10, 26, 0.22)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, palette.card[0]);
  gradient.addColorStop(1, palette.card[1]);
  fillRoundedRect(ctx, x, y, width, height, 28, gradient, 'rgba(255,255,255,0.10)');
  ctx.restore();

  const overlay = ctx.createLinearGradient(x, y, x, y + height);
  overlay.addColorStop(0, 'rgba(255,255,255,0.10)');
  overlay.addColorStop(0.32, 'rgba(255,255,255,0.025)');
  overlay.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, height, 28, overlay);

  const innerGlow = ctx.createRadialGradient(
    x + width / 2,
    avatarCenterY - 10,
    24,
    x + width / 2,
    avatarCenterY - 10,
    Math.min(width, height) * 0.36,
  );
  innerGlow.addColorStop(0, 'rgba(255,255,255,0.08)');
  innerGlow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = innerGlow;
  ctx.fillRect(x + 24, y + 26, width - 48, height - 64);

  fillRoundedRect(
    ctx,
    x + 18,
    xpPanelY,
    width - 36,
    xpPanelHeight,
    20,
    'rgba(7, 15, 29, 0.26)',
    'rgba(255,255,255,0.08)',
  );

  drawCapsule(ctx, x + cardPadding, y + 10, 68, 32, palette.badge, `#${entry.rank}`, {
    color: '#08111f',
    fontSize: 16,
  });

  drawCapsule(
    ctx,
    x + width - cardPadding - 122,
    y + 8,
    122,
    40,
    palette.levelBadge,
    `Szint ${formatNumber(entry.profileLevel)}`,
    {
      color: palette.levelText,
      fontSize: 16,
      stroke: 'rgba(255,255,255,0.18)',
      shadowColor: 'rgba(255,255,255,0.12)',
      shadowBlur: 14,
      shadowOffsetY: 2,
    },
  );

  drawAvatar(
    ctx,
    x + width / 2 - avatarSize / 2,
    avatarY,
    avatarSize,
    avatarImage,
    entry.displayName,
    entry.userId,
    {
      frameId: entry.equippedAvatarFrameId ?? null,
      glowId: entry.equippedAvatarGlowId ?? null,
      crownId: entry.equippedAvatarCrownId ?? null,
    },
  );

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const featuredNameFont = `800 22px ${IMAGE_NAME_FONT}`;
  const name = truncateToWidth(ctx, entry.compactName ?? entry.displayName, width - 56, {
    font: featuredNameFont,
  });
  drawGlowText(ctx, name, x + width / 2, nameY, {
    font: featuredNameFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.50)',
    shadowOffsetX: 0.7,
    shadowOffsetY: 1.4,
    glowColor: 'rgba(145, 205, 255, 0.10)',
    glowBlur: 1.1,
    align: 'center',
    baseline: 'top',
  });

  drawGlowText(ctx, `${formatNumber(entry.profileXP)} XP`, x + width / 2, xpY, {
    font: `900 22px ${IMAGE_HEADING_FONT}`,
    fillStyle: palette.accent,
    shadowColor: 'rgba(6, 10, 26, 0.48)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    glowColor: 'rgba(255,255,255,0.08)',
    glowBlur: 1.1,
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();
}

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
  const statusGap = 16;
  const levelText = `Szint ${formatNumber(entry.profileLevel)}`;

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

  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, entry.displayName, entry.userId, {
    frameId: entry.equippedAvatarFrameId ?? null,
    glowId: entry.equippedAvatarGlowId ?? null,
    crownId: entry.equippedAvatarCrownId ?? null,
  });

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const xpText = `${formatNumber(entry.profileXP)} XP`;
  const totalRightAreaWidth = Math.max(180, statusRightX - textStartX);
  const minNameWidth = 126;
  const maxStatusWidth = Math.max(140, totalRightAreaWidth - minNameWidth - 18);
  const xpFit = fitTextToWidth(ctx, xpText, {
    maxWidth: Math.min(220, Math.max(90, Math.round(maxStatusWidth * 0.58))),
    baseSize: 21,
    minSize: 14,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  const levelFit = fitTextToWidth(ctx, levelText, {
    maxWidth: Math.min(150, Math.max(78, maxStatusWidth - xpFit.width - statusGap)),
    baseSize: 18,
    minSize: 13,
    weight: 800,
    fontFamily: IMAGE_FONT,
  });
  const xpX = statusRightX;
  const levelRightX = xpX - xpFit.width - statusGap;
  const nameMaxWidth = Math.max(120, (levelRightX - levelFit.width) - textStartX - 18);

  ctx.textAlign = 'right';
  drawGlowText(ctx, xpText, xpX, rowCenterY + 1, {
    font: xpFit.font,
    fillStyle: podiumPalette ? podiumPalette.accent : IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.38)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: podiumPalette ? 'rgba(255,255,255,0.08)' : null,
    align: 'right',
    baseline: 'middle',
  });

  ctx.textAlign = 'left';
  const listNameFont = `800 24px ${IMAGE_NAME_FONT}`;
  const name = truncateToWidth(ctx, entry.compactName ?? entry.displayName, nameMaxWidth, {
    font: listNameFont,
  });
  drawGlowText(ctx, name, textStartX, rowCenterY, {
    font: listNameFont,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    glowColor: 'rgba(120, 210, 255, 0.14)',
    glowBlur: 1.5,
    align: 'left',
    baseline: 'middle',
  });

  drawGlowText(ctx, levelText, levelRightX, rowCenterY + 1, {
    font: levelFit.font,
    fillStyle: podiumPalette ? podiumPalette.accent : '#8fbfff',
    shadowColor: 'rgba(11, 27, 58, 0.35)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: podiumPalette ? 'rgba(255,255,255,0.10)' : 'rgba(89, 161, 255, 0.12)',
    glowBlur: 1.4,
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();
}

function drawSelfSummaryPanel(ctx, selfSummary, x, y, width, height, avatarImage) {
  fillRoundedRect(
    ctx,
    x,
    y,
    width,
    height,
    28,
    'rgba(10, 18, 31, 0.92)',
    'rgba(155, 185, 255, 0.12)',
  );
  fillRoundedRect(
    ctx,
    x + 1,
    y + 1,
    width - 2,
    42,
    27,
    'rgba(255,255,255,0.04)',
  );

  const selfAccent = ctx.createLinearGradient(
    x + 16,
    y + 18,
    x + 16,
    y + height - 18,
  );
  selfAccent.addColorStop(0, '#67e8f9');
  selfAccent.addColorStop(1, '#60a5fa');
  fillRoundedRect(ctx, x + 16, y + 16, 4, height - 32, 2, selfAccent);

  drawAvatar(
    ctx,
    x + 28,
    y + 36,
    56,
    avatarImage,
    selfSummary.displayName,
    selfSummary.userId,
    {
      frameId: selfSummary.equippedAvatarFrameId ?? null,
      glowId: selfSummary.equippedAvatarGlowId ?? null,
      crownId: selfSummary.equippedAvatarCrownId ?? null,
    },
  );

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const selfSummaryNameFont = `800 28px ${IMAGE_NAME_FONT}`;
  drawGlowText(ctx, `#${formatNumber(selfSummary.rank)} | ${truncateToWidth(ctx, selfSummary.displayName, 360, {
    font: selfSummaryNameFont,
  })}`, x + 118, y + 40, {
    font: selfSummaryNameFont,
    fillStyle: '#dbeafe',
    shadowColor: 'rgba(6, 10, 26, 0.45)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: null,
    baseline: 'top',
  });

  ctx.font = `700 17px ${IMAGE_FONT}`;
  ctx.fillStyle = IMAGE_MUTED;
  ctx.fillText(`${formatNumber(selfSummary.profileXP)} XP`, x + 118, y + 78);
  ctx.font = `600 15px ${IMAGE_FONT}`;
  ctx.fillText(`${formatNumber(selfSummary.progress.xpIntoLevel)} / ${formatNumber(selfSummary.progress.xpForNextLevel)} XP`, x + 118, y + 100);
  ctx.restore();

  drawCapsule(
    ctx,
    x + width - 148,
    y + 22,
    124,
    36,
    ['rgba(17,55,101,0.95)', 'rgba(38,85,177,0.95)'],
    `Szint ${formatNumber(selfSummary.profileLevel)}`,
    {
      color: '#eef4ff',
      fontSize: 15,
      stroke: 'rgba(255,255,255,0.08)',
    },
  );

  drawProgressBar(
    ctx,
    x + 118,
    y + 112,
    width - 236,
    12,
    selfSummary.progress.xpForNextLevel > 0
      ? selfSummary.progress.xpIntoLevel / selfSummary.progress.xpForNextLevel
      : 1,
  );
}

async function renderToplistImage({
  page,
  guildName,
  entries,
}) {
  const listEntries = entries;
  const contentX = IMAGE_PADDING;
  const contentWidth = IMAGE_WIDTH - IMAGE_PADDING * 2;
  const listColumnCount = listEntries.length
    ? (listEntries.length > 4 ? 2 : 1)
    : 0;
  const listRows = listColumnCount > 0
    ? Math.ceil(listEntries.length / listColumnCount)
    : 0;
  const listHeight = listRows
    ? (listRows * IMAGE_LIST_ROW_HEIGHT) + ((listRows - 1) * IMAGE_LIST_ROW_GAP)
    : 0;
  const listColumnWidth = listColumnCount > 1
    ? Math.floor((contentWidth - IMAGE_LIST_COLUMN_GAP) / 2)
    : contentWidth;
  const contentHeight = IMAGE_HEADER_HEIGHT
    + (listEntries.length ? listHeight : 0)
    + 24;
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
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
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

  const avatarUrls = [
    ...new Set([
      ...entries.map((entry) => entry.avatarUrl).filter(Boolean),
    ].filter(Boolean)),
  ];
  const avatarMap = new Map(await Promise.all(avatarUrls.map(async (url) => [url, await loadAvatarImage(url)])));

  let cursorY = IMAGE_PADDING + 18;
  const titleX = headerPanelX + 20;
  const badgeX = headerPanelX + Math.round((headerPanelWidth - IMAGE_HEADER_BADGE_WIDTH) / 2);
  const guildRightX = headerPanelX + headerPanelWidth - 18;
  const pageBadgeStyle = getPageBadgeStyle(page);

  drawGlowText(ctx, 'Toplista', titleX, headerPanelCenterY, {
    font: `900 ${IMAGE_HEADER_TITLE_SIZE}px ${IMAGE_HEADING_FONT}`,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.68)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.16)',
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

  cursorY = IMAGE_PADDING + IMAGE_HEADER_HEIGHT + 6;

  if (listEntries.length) {
    for (let index = 0; index < listEntries.length; index += 1) {
      const entry = listEntries[index];
      const columnIndex = listColumnCount > 1 ? index % listColumnCount : 0;
      const rowIndex = listColumnCount > 1 ? Math.floor(index / listColumnCount) : index;
      const rowX = contentX + columnIndex * (listColumnWidth + IMAGE_LIST_COLUMN_GAP);
      const rowY = cursorY + rowIndex * (IMAGE_LIST_ROW_HEIGHT + IMAGE_LIST_ROW_GAP);
      drawListRow(
        ctx,
        entry,
        rowX,
        rowY,
        listColumnWidth,
        avatarMap.get(entry.avatarUrl) ?? null,
      );
    }

    cursorY += listHeight;
  }

  ctx.restore();
  return canvas.encode('png');
}

function buildEmbedPage(page, entries, hasNext) {
  const embed = new EmbedBuilder()
    .setColor('#60A5FA')
    .setTitle(`Toplista - Oldal ${page}`)
    .setDescription(formatEntries(entries, getPageOffset(page) + 1))
    .setFooter({ text: 'Profil XP rangsor' });

  return {
    page,
    embeds: [embed],
    components: [buildPagerRow(page, hasNext)],
  };
}

function toToplistMessagePayload(pageData, options = {}) {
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

async function editToplistInteractionReply(interaction, pageData, label) {
  try {
    return await withTimeout(
      () => interaction.editReply(toToplistMessagePayload(pageData)),
      TOPLIST_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    const fallbackPayload = pageData.fallbackPayload ?? pageData;
    console.warn(`Toplista reply fallbackra valt: ${error.message}`);
    return interaction.editReply(
      toToplistMessagePayload(fallbackPayload, { clearAttachments: true }),
    );
  }
}

async function editToplistMessage(message, pageData, label) {
  try {
    await withTimeout(
      () => message.edit(toToplistMessagePayload(pageData)),
      TOPLIST_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    const fallbackPayload = pageData.fallbackPayload ?? pageData;
    console.warn(`Toplista oldal fallbackra valt: ${error.message}`);
    await message.edit(
      toToplistMessagePayload(fallbackPayload, { clearAttachments: true }),
    ).catch(() => {});
  }
}

async function buildSelfSummary(interaction, localCache) {
  const guild = interaction.guild;
  const user = interaction.user;
  let member = localCache.get(user.id)
    ?? (interaction.member?.id === user.id ? interaction.member : null)
    ?? guild.members.cache.get(user.id)
    ?? null;

  if (!member && TOPLIST_FETCH_MEMBERS) {
    member = await withTimeout(
      () => guild.members.fetch(user.id).catch(() => null),
      TOPLIST_MEMBER_FETCH_TIMEOUT_MS,
      `Toplista sajat member fetch (${user.id})`,
    );
    if (member) {
      localCache.set(user.id, member);
      setCachedMember(user.id, member);
    }
  }

  const [rank, stats] = await Promise.all([
    getProfileRankPosition(guild.id, user.id),
    getUserStats(guild.id, user.id),
  ]);

  const textXP = stats?.textXP ?? 0;
  const voiceXP = stats?.voiceXP ?? 0;
  const profileXP = stats?.profileXP ?? calculateProfileXP(textXP, voiceXP);
  const progress = computeProfileLevel(profileXP);
  const profileLevel = stats?.profileLevel ?? progress.level;
  const voiceLevel = computeLevelFromXP(voiceXP, XP_TYPES.VOICE);
  const voiceMinutes = Math.round((stats?.voiceSeconds ?? 0) / 60);
  const displayName = pickDisplayName(
    member?.displayName,
    user.globalName,
    user.username,
  ) || normalizeDisplayName(member?.displayName || user.globalName || user.username);
  const avatarUrl = member?.displayAvatarURL?.({
    extension: 'png',
    forceStatic: true,
    size: 256,
  }) ?? user.displayAvatarURL({
    extension: 'png',
    forceStatic: true,
    size: 256,
  });

  return {
    userId: user.id,
    rank,
    profileXP,
    profileLevel,
    progress,
    textXP,
    voiceXP,
    voiceLevel: voiceLevel.level,
    voiceProgress: voiceLevel,
    totalMessages: stats?.totalMessages ?? 0,
    voiceMinutes,
    displayName,
    avatarUrl,
    equippedAvatarFrameId: stats?.equippedAvatarFrameId ?? null,
    equippedAvatarGlowId: stats?.equippedAvatarGlowId ?? null,
    equippedAvatarCrownId: stats?.equippedAvatarCrownId ?? null,
  };
}

async function buildPage(interaction, requestedPage, localCache) {
  const page = Math.max(1, requestedPage);
  const offset = getPageOffset(page);
  const pageLimit = getPageLimit(page);
  const entries = await getFilteredTopUsers(interaction.guild, offset, pageLimit, localCache);

  if (!entries.length && page > 1) {
    return buildPage(interaction, page - 1, localCache);
  }

  const hasNext = entries.length >= pageLimit;
  const embedFallback = buildEmbedPage(page, entries, hasNext);

  if (TOPLIST_RENDER_MODE !== 'embed') {
    try {
      const imageBuffer = await withTimeout(
        () => renderToplistImage({
          page,
          guildName: interaction.guild?.name ?? null,
          entries,
        }),
        TOPLIST_RENDER_TIMEOUT_MS,
        `Toplista kep render (${page})`,
      );
      const attachment = new AttachmentBuilder(imageBuffer, { name: `toplista-${page}.png` });
      return {
        page,
        files: [attachment],
        embeds: [],
        components: [buildPagerRow(page, hasNext)],
        fallbackPayload: embedFallback,
      };
    } catch (error) {
      console.error(`Toplista kép renderelése sikertelen: ${error.message}`);
    }
  }

  return {
    ...embedFallback,
    fallbackPayload: embedFallback,
  };
}

module.exports = {
  timeoutMs: TOPLIST_COMMAND_TIMEOUT_MS,
  disableAutoPrivateReplyTransport: true,
  preventConcurrentUsage: true,
  busyMessage: 'A toplistád még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('toplista')
    .setDescription('Profil toplista lapozható nézettel.')
    .addIntegerOption((option) => option
      .setName('oldal')
      .setDescription('Hanyadik oldal jelenjen meg?')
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

    const localCache = new Map();
    let page = Math.max(1, interaction.options.getInteger('oldal') ?? 1);

    let initial;
    try {
      initial = await withTimeout(
        () => buildPage(interaction, page, localCache),
        TOPLIST_PAGE_BUILD_TIMEOUT_MS,
        `Toplista oldal építése (${page})`,
      );
      page = initial.page;
    } catch (error) {
      console.error(`Toplista inicializálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A toplista betöltése túl sokáig tartott. Próbáld meg kicsit később.',
      });
      return;
    }

    const message = await editToplistInteractionReply(
      interaction,
      initial,
      `Toplista reply (${page})`,
    );

    const filter = (componentInteraction) => componentInteraction.customId.startsWith('toplista:')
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
          () => buildPage(interaction, requestedPage, localCache),
          TOPLIST_PAGE_BUILD_TIMEOUT_MS,
          `Toplista oldal epites (${requestedPage})`,
        );
        page = nextPage.page;

        await editToplistMessage(
          message,
          nextPage,
          `Toplista oldal kuldes (${requestedPage})`,
        );
      } catch (error) {
        console.error(`Toplista lapváltása sikertelen: ${error.message}`);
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

