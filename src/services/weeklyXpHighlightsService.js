const { AttachmentBuilder } = require('discord.js');
const { loadImage } = require('@napi-rs/canvas');
const { initDatabase, getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');
const { getAllProfileProgress } = require('../leveling');
const { fetchWithTimeout } = require('./asyncUtils');
const { formatNumber, formatCompactNumber, renderRankedListCard } = require('./leaderboardCard');

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_DAY = 0;
const DEFAULT_HOUR = 20;
const DEFAULT_MINUTE = 0;
const DEFAULT_LIMIT = 10;
const IMAGE_FETCH_TIMEOUT_MS = parseInteger(process.env.WEEKLY_XP_HIGHLIGHTS_IMAGE_FETCH_TIMEOUT_MS, 10000, { min: 1000 });
const STATE_VERSION = 1;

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

// Rövid, egy címkébe férő időszak: „09. 13. – 09. 20.” (évváltásnál mindkét dátum évvel).
function formatDateRange(startAt, endAt) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const full = new Intl.DateTimeFormat('hu-HU', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const short = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit' });
  const sameYear = full.format(start).slice(0, 4) === full.format(end).slice(0, 4);
  const clean = (text) => text.replace(/\s+/g, ' ');
  return sameYear
    ? `${clean(short.format(start))} – ${clean(short.format(end))}`
    : `${clean(full.format(start))} – ${clean(full.format(end))}`;
}

// Ugyanaz a rangsor-kártya, mint a /toplista-é (leaderboardCard.renderRankedListCard): két oszlop,
// dobogós kiemelés, a jobb oldalon a heti XP-növekedés.
async function renderWeeklyXpHighlightsImage({
  startAt,
  endAt,
  entries,
}) {
  const safeEntries = Array.isArray(entries) ? entries.slice(0, DEFAULT_LIMIT) : [];
  return renderRankedListCard({
    title: 'Heti XP toplista',
    pillLabel: formatDateRange(startAt, endAt),
    entries: safeEntries.map((entry, index) => {
      return {
        rank: index + 1,
        userId: entry.userId,
        name: entry.displayName,
        avatarImage: entry.avatarImage ?? null,
        avatarUrl: null,
        subText: `${formatNumber(Math.max(0, Number(entry.currentLevel) || 0))}. szint`,
        valueText: `+${formatCompactNumber(Math.max(0, Number(entry.xpGain) || 0))}`,
      };
    }),
    emptyText: 'Ezen a héten még nem gyűlt össze mérhető XP-növekedés.',
    emptyHint: 'A következő összesítő automatikusan érkezik.',
  });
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
      // Adatbázis-kiesésnél a következő (5 perces) kör pótolja; a kiesést az adatbázis-modul jelzi.
      if (!isDatabaseUnavailableError(error)) {
        console.error(`WeeklyXpHighlightsService hiba: ${error.message}`);
      }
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

  // A heti kártya a kiindulópont óta gyűjtött XP-ből; az állapotot nem írja.
  async buildReport(guild, state) {
    const snapshot = await this.captureSnapshot();
    const entries = await this.buildHighlightEntries(guild, state.snapshotUsers, snapshot.rows);
    const imageBuffer = await renderWeeklyXpHighlightsImage({
      startAt: state.snapshotCapturedAt,
      endAt: snapshot.capturedAt,
      entries,
    });
    return { snapshot, entries, imageBuffer };
  }

  // Előnézet (/admin teszt heti-xp): ugyanaz a kártya a mostani állásból, de a heti kiindulópontot és
  // az utolsó poszt adatait nem írja, így az éles heti összesítőt nem befolyásolja.
  async renderPreview() {
    const guild = await this.resolveGuild();
    const state = await this.getState();
    if (!guild || !state.snapshotCapturedAt) {
      return null;
    }

    const { entries, imageBuffer } = await this.buildReport(guild, state);
    return { imageBuffer, entryCount: entries.length };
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

    const { snapshot, entries, imageBuffer } = await this.buildReport(guild, state);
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
