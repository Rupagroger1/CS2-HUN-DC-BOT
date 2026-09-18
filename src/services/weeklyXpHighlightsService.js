const { AttachmentBuilder } = require('discord.js');
const canvasLib = require('@napi-rs/canvas');
const { createCanvas, loadImage } = canvasLib;
const { initDatabase, getJsonState, setJsonState } = require('../database');
const { getAllProfileProgress } = require('../leveling');
const { fetchWithTimeout } = require('./asyncUtils');

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_DAY = 0;
const DEFAULT_HOUR = 20;
const DEFAULT_MINUTE = 0;
const DEFAULT_LIMIT = 10;
const IMAGE_FETCH_TIMEOUT_MS = parseInteger(process.env.WEEKLY_XP_HIGHLIGHTS_IMAGE_FETCH_TIMEOUT_MS, 10000, { min: 1000 });
const STATE_VERSION = 1;

const IMAGE_WIDTH = 940;
const IMAGE_PADDING = 28;
const IMAGE_HEADER_HEIGHT = 138;
const IMAGE_ROW_HEIGHT = 84;
const IMAGE_ROW_GAP = 10;
const IMAGE_EMPTY_HEIGHT = 180;
const IMAGE_RADIUS = 28;
const IMAGE_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const IMAGE_HEADING_FONT = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';

function parseBoolean(value, fallback = false) {
  if (typeof value === 'boolean') {
    return value;
  }

  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }

  if (['1', 'true', 'yes', 'on', 'igen'].includes(normalized)) {
    return true;
  }
  if (['0', 'false', 'no', 'off', 'nem'].includes(normalized)) {
    return false;
  }
  return fallback;
}

function parseInteger(value, fallback, { min = null, max = null } = {}) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  let normalized = parsed;
  if (Number.isFinite(min)) {
    normalized = Math.max(min, normalized);
  }
  if (Number.isFinite(max)) {
    normalized = Math.min(max, normalized);
  }
  return normalized;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return value.toLocaleString('hu-HU');
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function buildStateKey(guildId) {
  return `weekly_xp_highlights:${guildId}`;
}

function buildSlotKey(date) {
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
    pad2(date.getHours()),
    pad2(date.getMinutes()),
  ].join('-');
}

function formatDateRange(startAt, endAt) {
  const formatter = new Intl.DateTimeFormat('hu-HU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  return `${formatter.format(new Date(startAt))} - ${formatter.format(new Date(endAt))}`;
}

function normalizeDisplayName(value) {
  if (!value) {
    return '';
  }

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
  const valid = candidates
    .map((candidate) => sanitizeDisplayCandidate(candidate))
    .filter(Boolean);

  if (!valid.length) {
    return '';
  }

  return valid.reduce((shortest, current) => {
    const shortestLength = Array.from(shortest).length;
    const currentLength = Array.from(current).length;
    return currentLength < shortestLength ? current : shortest;
  });
}

function formatFallbackUserLabel(userId) {
  const trimmed = String(userId ?? '').trim();
  if (!trimmed) {
    return 'Ismeretlen felhasználó';
  }
  if (trimmed.length <= 8) {
    return `Felhasználó ${trimmed}`;
  }
  return `Felhasználó ${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const safeRadius = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + safeRadius, y);
  ctx.lineTo(x + width - safeRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  ctx.lineTo(x + width, y + height - safeRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  ctx.lineTo(x + safeRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  ctx.lineTo(x, y + safeRadius);
  ctx.quadraticCurveTo(x, y, x + safeRadius, y);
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

function truncateText(ctx, text, maxWidth) {
  const content = String(text ?? '');
  if (!content) {
    return '';
  }

  if (ctx.measureText(content).width <= maxWidth) {
    return content;
  }

  const characters = Array.from(content);
  while (characters.length > 1 && ctx.measureText(`${characters.join('')}...`).width > maxWidth) {
    characters.pop();
  }

  return `${characters.join('')}...`;
}

function getRankPalette(rank) {
  if (rank === 1) {
    return {
      accent: '#facc15',
      chipFrom: '#fef08a',
      chipTo: '#f59e0b',
      glow: 'rgba(250, 204, 21, 0.25)',
      rowTop: 'rgba(63, 50, 12, 0.96)',
      rowBottom: 'rgba(36, 27, 7, 0.96)',
    };
  }
  if (rank === 2) {
    return {
      accent: '#dbeafe',
      chipFrom: '#f8fafc',
      chipTo: '#94a3b8',
      glow: 'rgba(219, 234, 254, 0.18)',
      rowTop: 'rgba(42, 51, 68, 0.96)',
      rowBottom: 'rgba(26, 33, 46, 0.96)',
    };
  }
  if (rank === 3) {
    return {
      accent: '#fdba74',
      chipFrom: '#fed7aa',
      chipTo: '#c2410c',
      glow: 'rgba(253, 186, 116, 0.18)',
      rowTop: 'rgba(59, 35, 20, 0.96)',
      rowBottom: 'rgba(35, 22, 14, 0.96)',
    };
  }
  return {
    accent: '#93c5fd',
    chipFrom: '#bfdbfe',
    chipTo: '#2563eb',
    glow: 'rgba(96, 165, 250, 0.10)',
    rowTop: 'rgba(20, 27, 38, 0.96)',
    rowBottom: 'rgba(13, 19, 28, 0.96)',
  };
}

async function loadRemoteImage(url) {
  if (!url) {
    return null;
  }

  const response = await fetchWithTimeout(
    url,
    {},
    IMAGE_FETCH_TIMEOUT_MS,
    `Heti XP kep letoltes: ${url}`,
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  return loadImage(buffer);
}

async function renderWeeklyXpHighlightsImage({
  guildName,
  guildIconImage = null,
  startAt,
  endAt,
  entries,
}) {
  const safeEntries = Array.isArray(entries) ? entries.slice(0, DEFAULT_LIMIT) : [];
  const hasEntries = safeEntries.length > 0;
  const contentHeight = hasEntries
    ? (safeEntries.length * IMAGE_ROW_HEIGHT) + ((safeEntries.length - 1) * IMAGE_ROW_GAP)
    : IMAGE_EMPTY_HEIGHT;
  const imageHeight = IMAGE_PADDING + IMAGE_HEADER_HEIGHT + contentHeight + IMAGE_PADDING;

  const canvas = createCanvas(IMAGE_WIDTH, imageHeight);
  const ctx = canvas.getContext('2d');

  const background = ctx.createLinearGradient(0, 0, IMAGE_WIDTH, imageHeight);
  background.addColorStop(0, '#081018');
  background.addColorStop(0.42, '#0e1a28');
  background.addColorStop(1, '#0b1219');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const glowLeft = ctx.createRadialGradient(IMAGE_WIDTH * 0.2, 90, 30, IMAGE_WIDTH * 0.2, 90, 300);
  glowLeft.addColorStop(0, 'rgba(34, 197, 94, 0.18)');
  glowLeft.addColorStop(1, 'rgba(34, 197, 94, 0)');
  ctx.fillStyle = glowLeft;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  const glowRight = ctx.createRadialGradient(IMAGE_WIDTH * 0.82, 70, 20, IMAGE_WIDTH * 0.82, 70, 240);
  glowRight.addColorStop(0, 'rgba(59, 130, 246, 0.18)');
  glowRight.addColorStop(1, 'rgba(59, 130, 246, 0)');
  ctx.fillStyle = glowRight;
  ctx.fillRect(0, 0, IMAGE_WIDTH, imageHeight);

  fillRoundedRect(
    ctx,
    10,
    10,
    IMAGE_WIDTH - 20,
    imageHeight - 20,
    IMAGE_RADIUS,
    'rgba(7, 12, 18, 0.72)',
    'rgba(255, 255, 255, 0.08)',
  );

  const headerX = IMAGE_PADDING;
  const headerY = IMAGE_PADDING;

  if (guildIconImage) {
    ctx.save();
    drawRoundedRect(ctx, headerX, headerY + 6, 58, 58, 18);
    ctx.clip();
    ctx.drawImage(guildIconImage, headerX, headerY + 6, 58, 58);
    ctx.restore();
  } else {
    const iconGradient = ctx.createLinearGradient(headerX, headerY, headerX + 58, headerY + 58);
    iconGradient.addColorStop(0, '#22c55e');
    iconGradient.addColorStop(1, '#2563eb');
    fillRoundedRect(ctx, headerX, headerY + 6, 58, 58, 18, iconGradient);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 46px ${IMAGE_HEADING_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Heti XP Top 10', headerX + 78, headerY);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 20px ${IMAGE_FONT}`;
  ctx.fillText('Az előző időszak legaktívabb tagjai', headerX + 78, headerY + 54);

  const rangeLabel = formatDateRange(startAt, endAt);
  const periodWidth = 220;
  const periodX = IMAGE_WIDTH - IMAGE_PADDING - periodWidth;
  const periodY = headerY + 8;
  const periodGradient = ctx.createLinearGradient(periodX, periodY, periodX + periodWidth, periodY + 50);
  periodGradient.addColorStop(0, 'rgba(34, 197, 94, 0.18)');
  periodGradient.addColorStop(1, 'rgba(37, 99, 235, 0.16)');
  fillRoundedRect(ctx, periodX, periodY, periodWidth, 50, 16, periodGradient, 'rgba(255,255,255,0.08)');
  ctx.fillStyle = '#dbeafe';
  ctx.font = `700 14px ${IMAGE_FONT}`;
  ctx.fillText('IDŐSZAK', periodX + 16, periodY + 10);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 16px ${IMAGE_FONT}`;
  ctx.fillText(rangeLabel, periodX + 16, periodY + 27);

  ctx.fillStyle = '#64748b';
  ctx.font = `600 16px ${IMAGE_FONT}`;
  const guildLabel = truncateText(ctx, guildName || 'Discord szerver', IMAGE_WIDTH - (headerX + 78) - 260);
  ctx.fillText(guildLabel, headerX + 78, headerY + 84);

  let currentY = IMAGE_PADDING + IMAGE_HEADER_HEIGHT;
  if (!hasEntries) {
    fillRoundedRect(
      ctx,
      IMAGE_PADDING,
      currentY,
      IMAGE_WIDTH - (IMAGE_PADDING * 2),
      IMAGE_EMPTY_HEIGHT,
      24,
      'rgba(15, 23, 33, 0.94)',
      'rgba(255, 255, 255, 0.06)',
    );
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 30px ${IMAGE_HEADING_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('Ezen a héten még nem gyűlt össze mérhető XP növekedés.', IMAGE_WIDTH / 2, currentY + 54);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 18px ${IMAGE_FONT}`;
    ctx.fillText('A következő heti frissítésnél automatikusan jön az új toplista.', IMAGE_WIDTH / 2, currentY + 98);
    return canvas.toBuffer('image/png');
  }

  for (let index = 0; index < safeEntries.length; index += 1) {
    const entry = safeEntries[index];
    const rank = index + 1;
    const palette = getRankPalette(rank);
    const rowX = IMAGE_PADDING;
    const rowY = currentY;
    const rowWidth = IMAGE_WIDTH - (IMAGE_PADDING * 2);

    ctx.save();
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = rank <= 3 ? 16 : 8;
    ctx.shadowOffsetY = 4;
    const rowGradient = ctx.createLinearGradient(rowX, rowY, rowX, rowY + IMAGE_ROW_HEIGHT);
    rowGradient.addColorStop(0, palette.rowTop);
    rowGradient.addColorStop(1, palette.rowBottom);
    fillRoundedRect(ctx, rowX, rowY, rowWidth, IMAGE_ROW_HEIGHT, 22, rowGradient, 'rgba(255,255,255,0.06)');
    ctx.restore();

    const rankChipX = rowX + 18;
    const rankChipY = rowY + 16;
    const rankChipWidth = 54;
    const rankChipHeight = 52;
    const rankChipGradient = ctx.createLinearGradient(rankChipX, rankChipY, rankChipX + rankChipWidth, rankChipY + rankChipHeight);
    rankChipGradient.addColorStop(0, palette.chipFrom);
    rankChipGradient.addColorStop(1, palette.chipTo);
    fillRoundedRect(ctx, rankChipX, rankChipY, rankChipWidth, rankChipHeight, 18, rankChipGradient);
    ctx.fillStyle = rank <= 2 ? '#111827' : '#f8fafc';
    ctx.font = `800 25px ${IMAGE_HEADING_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${rank}`, rankChipX + (rankChipWidth / 2), rankChipY + (rankChipHeight / 2) + 1);

    const avatarSize = 52;
    const avatarX = rankChipX + rankChipWidth + 16;
    const avatarY = rowY + 16;
    if (entry.avatarImage) {
      ctx.save();
      drawRoundedRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 18);
      ctx.clip();
      ctx.drawImage(entry.avatarImage, avatarX, avatarY, avatarSize, avatarSize);
      ctx.restore();
    } else {
      const avatarGradient = ctx.createLinearGradient(avatarX, avatarY, avatarX + avatarSize, avatarY + avatarSize);
      avatarGradient.addColorStop(0, '#0f766e');
      avatarGradient.addColorStop(1, '#2563eb');
      fillRoundedRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 18, avatarGradient);
    }

    const textX = avatarX + avatarSize + 18;
    const metricsRightX = rowX + rowWidth - 22;
    const metricGap = 10;
    const levelText = `LVL: +${formatNumber(entry.levelGain)}`;
    const xpText = `XP: +${formatNumber(entry.xpGain)}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    ctx.font = `800 18px ${IMAGE_FONT}`;
    const xpWidth = Math.ceil(ctx.measureText(xpText).width) + 26;
    const levelWidth = Math.ceil(ctx.measureText(levelText).width) + 26;
    const xpChipX = metricsRightX - xpWidth;
    const levelChipX = xpChipX - metricGap - levelWidth;
    const chipY = rowY + 22;
    const chipHeight = 40;

    fillRoundedRect(
      ctx,
      levelChipX,
      chipY,
      levelWidth,
      chipHeight,
      16,
      'rgba(34, 197, 94, 0.16)',
      'rgba(34, 197, 94, 0.24)',
    );
    fillRoundedRect(
      ctx,
      xpChipX,
      chipY,
      xpWidth,
      chipHeight,
      16,
      'rgba(59, 130, 246, 0.16)',
      'rgba(59, 130, 246, 0.24)',
    );

    ctx.fillStyle = '#dcfce7';
    ctx.fillText(levelText, levelChipX + levelWidth - 13, chipY + (chipHeight / 2) + 1);
    ctx.fillStyle = '#dbeafe';
    ctx.fillText(xpText, xpChipX + xpWidth - 13, chipY + (chipHeight / 2) + 1);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 26px ${IMAGE_HEADING_FONT}`;
    const nameWidth = Math.max(120, levelChipX - textX - 16);
    const displayName = truncateText(ctx, `@${entry.displayName}`, nameWidth);
    ctx.fillText(displayName, textX, rowY + 17);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 15px ${IMAGE_FONT}`;
    ctx.fillText(
      `Aktuális szint: ${formatNumber(entry.currentLevel)} • Össz XP: ${formatNumber(entry.currentXP)}`,
      textX,
      rowY + 52,
    );

    currentY += IMAGE_ROW_HEIGHT + IMAGE_ROW_GAP;
  }

  return canvas.toBuffer('image/png');
}

class WeeklyXpHighlightsService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.channelId = options.channelId ?? null;
    this.enabled = parseBoolean(options.enabled, false);
    this.intervalMs = parseInteger(options.intervalMs, DEFAULT_INTERVAL_MS, { min: 60_000 });
    this.scheduleDay = parseInteger(options.scheduleDay, DEFAULT_DAY, { min: 0, max: 6 });
    this.scheduleHour = parseInteger(options.scheduleHour, DEFAULT_HOUR, { min: 0, max: 23 });
    this.scheduleMinute = parseInteger(options.scheduleMinute, DEFAULT_MINUTE, { min: 0, max: 59 });
    this.limit = parseInteger(options.limit, DEFAULT_LIMIT, { min: 3, max: 10 });
    this.timer = null;
    this.running = false;
    this.imageCache = new Map();
  }

  get stateKey() {
    return buildStateKey(this.guildId);
  }

  async init() {
    if (!this.enabled || !this.guildId || !this.channelId) {
      return;
    }

    await initDatabase();
    await this.ensureBaseline();
    this.start();
  }

  start() {
    if (this.timer || !this.enabled || !this.guildId || !this.channelId) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runSafe();
    }, this.intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    void this.runSafe();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runSafe(options = {}) {
    if (this.running) {
      return null;
    }

    this.running = true;
    try {
      return await this.tick(options);
    } catch (error) {
      console.error(`WeeklyXpHighlightsService hiba: ${error.message}`);
      return null;
    } finally {
      this.running = false;
    }
  }

  async getState() {
    const rawState = await getJsonState(this.stateKey).catch(() => null);
    const users = rawState && typeof rawState.snapshotUsers === 'object' && rawState.snapshotUsers
      ? rawState.snapshotUsers
      : {};

    return {
      version: Number.isFinite(Number(rawState?.version)) ? Number(rawState.version) : STATE_VERSION,
      snapshotCapturedAt: Number.isFinite(Number(rawState?.snapshotCapturedAt)) ? Number(rawState.snapshotCapturedAt) : null,
      snapshotUsers: users,
      lastReportSlotKey: typeof rawState?.lastReportSlotKey === 'string' ? rawState.lastReportSlotKey : null,
      lastReportAt: Number.isFinite(Number(rawState?.lastReportAt)) ? Number(rawState.lastReportAt) : null,
      lastReportChannelId: typeof rawState?.lastReportChannelId === 'string' ? rawState.lastReportChannelId : null,
      lastReportMessageId: typeof rawState?.lastReportMessageId === 'string' ? rawState.lastReportMessageId : null,
    };
  }

  async setState(state) {
    const normalizedUsers = {};
    const sourceUsers = state && typeof state.snapshotUsers === 'object' && state.snapshotUsers
      ? state.snapshotUsers
      : {};

    for (const [userId, entry] of Object.entries(sourceUsers)) {
      if (!/^\d{17,20}$/.test(String(userId))) {
        continue;
      }

      normalizedUsers[userId] = {
        profileXP: Math.max(0, Number.parseInt(String(entry?.profileXP ?? 0), 10) || 0),
        profileLevel: Math.max(0, Number.parseInt(String(entry?.profileLevel ?? 0), 10) || 0),
      };
    }

    await setJsonState(this.stateKey, {
      version: STATE_VERSION,
      snapshotCapturedAt: Number.isFinite(Number(state?.snapshotCapturedAt)) ? Number(state.snapshotCapturedAt) : null,
      snapshotUsers: normalizedUsers,
      lastReportSlotKey: typeof state?.lastReportSlotKey === 'string' ? state.lastReportSlotKey : null,
      lastReportAt: Number.isFinite(Number(state?.lastReportAt)) ? Number(state.lastReportAt) : null,
      lastReportChannelId: typeof state?.lastReportChannelId === 'string' ? state.lastReportChannelId : null,
      lastReportMessageId: typeof state?.lastReportMessageId === 'string' ? state.lastReportMessageId : null,
    });
  }

  getMostRecentSchedule(now = new Date()) {
    const reference = new Date(now.getTime());
    const candidate = new Date(reference.getTime());
    const currentDay = candidate.getDay();
    const dayDiff = (currentDay - this.scheduleDay + 7) % 7;
    candidate.setDate(candidate.getDate() - dayDiff);
    candidate.setHours(this.scheduleHour, this.scheduleMinute, 0, 0);

    if (candidate.getTime() > reference.getTime()) {
      candidate.setDate(candidate.getDate() - 7);
    }

    return candidate;
  }

  async ensureBaseline() {
    const state = await this.getState();
    if (state.snapshotCapturedAt && Object.keys(state.snapshotUsers).length) {
      return state;
    }

    const snapshot = await this.captureSnapshot();
    await this.setState({
      ...state,
      snapshotCapturedAt: snapshot.capturedAt,
      snapshotUsers: snapshot.users,
    });
    console.log(`Heti XP toplista baseline rögzítve (${Object.keys(snapshot.users).length} felhasználó).`);
    return {
      ...state,
      snapshotCapturedAt: snapshot.capturedAt,
      snapshotUsers: snapshot.users,
    };
  }

  async captureSnapshot() {
    const rows = await getAllProfileProgress(this.guildId);
    const users = {};

    for (const row of rows ?? []) {
      const userId = String(row?.userId ?? '').trim();
      if (!/^\d{17,20}$/.test(userId)) {
        continue;
      }

      users[userId] = {
        profileXP: Math.max(0, Number(row?.profileXP ?? 0)),
        profileLevel: Math.max(0, Number(row?.profileLevel ?? 0)),
      };
    }

    return {
      capturedAt: Date.now(),
      users,
      rows: Array.isArray(rows) ? rows : [],
    };
  }

  async resolveGuild() {
    if (!this.guildId) {
      return null;
    }

    return this.client.guilds.cache.get(this.guildId)
      ?? this.client.guilds.fetch(this.guildId).catch(() => null);
  }

  async resolveChannel(guild) {
    if (!guild || !this.channelId) {
      return null;
    }

    const channel = guild.channels.cache.get(this.channelId)
      ?? await guild.channels.fetch(this.channelId).catch(() => null);

    if (!channel || typeof channel.send !== 'function') {
      return null;
    }

    return channel;
  }

  async fetchMembersMap(guild, userIds) {
    const ids = [...new Set(userIds)].filter((id) => /^\d{17,20}$/.test(String(id)));
    const result = new Map();

    if (!ids.length) {
      return result;
    }

    const chunks = [];
    for (let index = 0; index < ids.length; index += 100) {
      chunks.push(ids.slice(index, index + 100));
    }

    for (const chunk of chunks) {
      const fetched = await guild.members.fetch({ user: chunk, force: false }).catch(() => null);
      for (const id of chunk) {
        result.set(id, fetched?.get(id) ?? guild.members.cache.get(id) ?? null);
      }
    }

    return result;
  }

  async getCachedImage(url) {
    if (!url) {
      return null;
    }

    const cached = this.imageCache.get(url);
    if (cached) {
      return cached instanceof Promise ? cached : Promise.resolve(cached);
    }

    const promise = loadRemoteImage(url)
      .catch(() => null)
      .then((image) => {
        if (image) {
          this.imageCache.set(url, image);
        } else {
          // Ne cachel-junk le egy sikertelen letoltest vegleg: egy atmeneti halozati hiba
          // korabban orokre "ures" avatarkent jelent meg minden kesobbi heti toplistan,
          // meg azutan is, hogy a kep ujra elerhetove valt. Sikertelen lekeres utan toroljuk
          // a bejegyzest, hogy a kovetkezo hivas ujra probalkozzon.
          this.imageCache.delete(url);
        }
        return image;
      });

    this.imageCache.set(url, promise);
    return promise;
  }

  async buildHighlightEntries(guild, baselineUsers, snapshotRows) {
    const rawEntries = [];
    for (const row of snapshotRows ?? []) {
      const userId = String(row?.userId ?? '').trim();
      if (!/^\d{17,20}$/.test(userId)) {
        continue;
      }

      const currentXP = Math.max(0, Number(row?.profileXP ?? 0));
      const currentLevel = Math.max(0, Number(row?.profileLevel ?? 0));
      const previous = baselineUsers[userId] ?? { profileXP: 0, profileLevel: 0 };
      const xpGain = Math.max(0, currentXP - Math.max(0, Number(previous.profileXP ?? 0)));
      const levelGain = Math.max(0, currentLevel - Math.max(0, Number(previous.profileLevel ?? 0)));

      if (xpGain <= 0) {
        continue;
      }

      rawEntries.push({
        userId,
        xpGain,
        levelGain,
        currentXP,
        currentLevel,
      });
    }

    rawEntries.sort((left, right) => (
      right.xpGain - left.xpGain
      || right.levelGain - left.levelGain
      || right.currentXP - left.currentXP
      || left.userId.localeCompare(right.userId)
    ));

    const memberMap = await this.fetchMembersMap(
      guild,
      rawEntries.slice(0, Math.max(this.limit * 4, this.limit)).map((entry) => entry.userId),
    );

    const entries = [];
    for (const entry of rawEntries) {
      const member = memberMap.get(entry.userId) ?? guild.members.cache.get(entry.userId) ?? null;
      if (!member) {
        continue;
      }

      const user = member.user ?? guild.client.users.cache.get(entry.userId) ?? null;
      const displayName = pickDisplayName(
        member.displayName,
        user?.globalName,
        user?.username,
      ) || formatFallbackUserLabel(entry.userId);

      const avatarUrl = member.displayAvatarURL?.({
        extension: 'png',
        forceStatic: true,
        size: 128,
      }) ?? user?.displayAvatarURL?.({
        extension: 'png',
        forceStatic: true,
        size: 128,
      }) ?? null;

      entries.push({
        ...entry,
        displayName,
        avatarUrl,
      });

      if (entries.length >= this.limit) {
        break;
      }
    }

    const avatarImages = await Promise.all(entries.map(async (entry) => ({
      userId: entry.userId,
      image: await this.getCachedImage(entry.avatarUrl),
    })));
    const imageMap = new Map(avatarImages.map((entry) => [entry.userId, entry.image]));

    return entries.map((entry) => ({
      ...entry,
      avatarImage: imageMap.get(entry.userId) ?? null,
    }));
  }

  async tick(options = {}) {
    if (!this.enabled || !this.guildId || !this.channelId) {
      return { status: 'disabled' };
    }

    const force = parseBoolean(options.force, false);
    const guild = await this.resolveGuild();
    if (!guild) {
      return { status: 'missing_guild' };
    }

    const channel = await this.resolveChannel(guild);
    if (!channel) {
      return { status: 'missing_channel' };
    }

    const state = await this.getState();
    if (!state.snapshotCapturedAt || !Object.keys(state.snapshotUsers).length) {
      const snapshot = await this.captureSnapshot();
      await this.setState({
        ...state,
        snapshotCapturedAt: snapshot.capturedAt,
        snapshotUsers: snapshot.users,
      });
      return { status: 'baseline_captured' };
    }

    const mostRecentSchedule = this.getMostRecentSchedule();
    const slotKey = buildSlotKey(mostRecentSchedule);

    if (!force) {
      if (state.lastReportSlotKey === slotKey) {
        return { status: 'already_posted', slotKey };
      }

      if (Number(state.snapshotCapturedAt) > mostRecentSchedule.getTime()) {
        return { status: 'waiting_for_next_slot', slotKey };
      }
    }

    const snapshot = await this.captureSnapshot();
    const entries = await this.buildHighlightEntries(guild, state.snapshotUsers, snapshot.rows);
    const guildIconUrl = guild.iconURL({
      extension: 'png',
      forceStatic: true,
      size: 128,
    });
    const guildIconImage = await this.getCachedImage(guildIconUrl);
    const imageBuffer = await renderWeeklyXpHighlightsImage({
      guildName: guild.name,
      guildIconImage,
      startAt: state.snapshotCapturedAt,
      endAt: snapshot.capturedAt,
      entries,
    });
    const fileName = `heti-xp-top10-${buildSlotKey(new Date(snapshot.capturedAt))}.png`;
    const attachment = new AttachmentBuilder(imageBuffer, { name: fileName });
    const message = await channel.send({
      files: [attachment],
      allowedMentions: { parse: [] },
    });

    await this.setState({
      ...state,
      snapshotCapturedAt: snapshot.capturedAt,
      snapshotUsers: snapshot.users,
      lastReportSlotKey: force ? `manual-${Date.now()}` : slotKey,
      lastReportAt: snapshot.capturedAt,
      lastReportChannelId: channel.id,
      lastReportMessageId: message.id,
    });

    console.log(`Heti XP toplista kiküldve a(z) ${channel.id} csatornába (${entries.length} sor).`);
    return {
      status: 'posted',
      slotKey,
      entryCount: entries.length,
      messageId: message.id,
    };
  }
}

module.exports = WeeklyXpHighlightsService;
module.exports.renderWeeklyXpHighlightsImage = renderWeeklyXpHighlightsImage;
