// A Valve hivatalos CS2-posztjainak figyelése és magyar nyelvű kiküldése a #cs2-frissítések csatornába.
//
// Posztfajták (a Steam közösségi bejelentésekből):
// - "update": nagy frissítés – egy bemutató blogposzt és a vele (5 percen belül) érkező frissítési jegyzet
//   egy kártyán: bevezető, szakaszok képekkel, majd "Változások".
// - "patch": önálló frissítési jegyzet ("Counter-Strike 2 Update").
// - "news": minden más hivatalos poszt (Major, kapszula, Armory, esemény).
// A párosításhoz a magányos posztot pár percig érleljük, hogy a párja is megjelenhessen.
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  Routes,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThreadAutoArchiveDuration,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { runWithRetry, parseRetryAfterMs, defaultShouldRetry } = require('./networkRetry');
const { STAFF_LEVELS, ensureMinimumStaffLevel } = require('./commandAccess');
const {
  STEAM_APP_ID,
  announcementGidFromUrl,
  blocksPlainText,
  canonicalPostUrl,
  communityAnnouncementUrl,
  countListItems,
  parseSteamPost,
} = require('./cs2NewsParser');
const { applyTranslations, buildSegments, isClaudeConfigured, translatePost } = require('./cs2NewsTranslator');
const { kindStyle, renderPost } = require('./cs2NewsRenderer');

const DEFAULT_NEWS_CHANNEL_ID = '1442123484271607879';
const DEFAULT_POLL_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_NEWS_PING_ROLE_ID = String(process.env.CS2_NEWS_PING_ROLE_ID || '1489337852444541090').trim() || null;
const CROSSPOST_ENABLED = String(process.env.CS2_NEWS_CROSSPOST ?? 'true').trim().toLowerCase() !== 'false';

function readIntEnv(name, fallback, min, max = Number.MAX_SAFE_INTEGER) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

const NEWS_REQUEST_TIMEOUT_MS = readIntEnv('CS2_NEWS_REQUEST_TIMEOUT_MS', 10_000, 1000);
const NEWS_REQUEST_MAX_ATTEMPTS = readIntEnv('CS2_NEWS_REQUEST_MAX_ATTEMPTS', 3, 1, 6);
const NEWS_RETRY_BASE_DELAY_MS = readIntEnv('CS2_NEWS_RETRY_BASE_DELAY_MS', 700, 100);
const NEWS_RETRY_MAX_DELAY_MS = readIntEnv('CS2_NEWS_RETRY_MAX_DELAY_MS', 12_000, 500);
const POLL_FETCH_COUNT = readIntEnv('CS2_NEWS_POLL_FETCH_COUNT', 30, 10, 100);

// A Steam API időnként néhány percre 502-t vagy időtúllépést ad. Egy ilyen kimaradás ártalmatlan, mert az
// első sikeres lekérés pótolja a kimaradt posztokat, ezért csak kb. fél óra folyamatos hiba után szólunk.
const NEWS_FAILURE_WARN_AFTER_MS = 30 * 60 * 1000;
const NEWS_FAILURE_REWARN_MS = 3 * 60 * 60 * 1000;

// A Valve a blogposztot és a hozzá tartozó jegyzetet legfeljebb ~1,5 perc eltéréssel teszi ki (2025-26: max 83 mp).
const PAIR_WINDOW_MS = 5 * 60 * 1000;
// A párja nélküli posztot ennyi ideig érleljük, hogy az esetleges párja is megjelenhessen a Steam API-ban.
const SETTLE_MS = 6 * 60 * 1000;
// Ennél régebbi posztot sosem küldünk ki (pl. elveszett állapot vagy hosszú leállás után).
const MAX_POST_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_PUBLISH_ATTEMPTS = 3;
const MAX_PROCESSED_GIDS = 300;
const MAX_POST_RECORDS = 30;
const DISCORD_REQUEST_TIMEOUT_MS = 25_000;

const STATE_KEY = 'cs2_news_state';
const STATE_FILE = path.join(__dirname, '..', '..', 'data', 'cs2NewsState.json');
const LEGACY_STATE_FILE = path.join(__dirname, '..', 'data', 'cs2NewsState.json');
const BUTTON_PREFIX = 'cs2news:';
const REVIEW_ACCENT = 0xe67e22;
// A poszt alá tett értékelő reakciók: egyelőre a sima ✅/❌. Saját emojinál a 'név:id' párt tedd ezek elé,
// a sima pár tartaléknak maradhat (ha az első nem érhető el, a következő kerül fel).
const RATING_REACTION_SETS = [
  ['✅', '❌'],
];

const OFFICIAL_FEED_NAMES = new Set(['steam_community_announcements']);
const OFFICIAL_FEED_LABELS = new Set(['community announcements']);
const DIRECT_UPDATE_TITLE_PATTERNS = [
  /\bcounter-strike 2 update\b/i,
  /\bcounter-strike 2 pre-release update\b/i,
  /\bcs2 workshop update\b/i,
  /\brelease notes\b/i,
  /\bpatch notes\b/i,
];
const PATCH_TITLES = [
  [/pre-release update/i, 'Counter-Strike 2 előzetes frissítés'],
  [/workshop update/i, 'CS2 Workshop-frissítés'],
];
const POST_TYPE_LABELS = {
  update: 'Nagy frissítés: a bemutató blogposzt és a hozzá tartozó frissítési jegyzet',
  patch: 'Frissítési jegyzet (patch notes)',
  news: 'Hivatalos CS2-hír',
};

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function isOfficialSteamAnnouncement(item) {
  return OFFICIAL_FEED_NAMES.has(normalizeText(item?.feedname))
    || OFFICIAL_FEED_LABELS.has(normalizeText(item?.feedlabel))
    || normalizeText(item?.url).includes('/steam_community_announcements/');
}

function isDirectUpdateTitle(title) {
  return DIRECT_UPDATE_TITLE_PATTERNS.some((pattern) => pattern.test(String(title || '')));
}

async function fetchSteamWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NEWS_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...options,
      headers: { 'User-Agent': 'CS2-HUN-DC-BOT/1.0', ...(options.headers ?? {}) },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

// A poszt saját linkjének átirányításait követi (legfeljebb 3 lépés), amíg a bejelentés oldalához nem ér.
async function followToAnnouncementGid(url) {
  let next = url;
  for (let hop = 0; next && hop < 3; hop += 1) {
    const announcementGid = announcementGidFromUrl(next);
    if (announcementGid) {
      return announcementGid;
    }
    try {
      const response = await fetchSteamWithTimeout(next, { redirect: 'manual' });
      await response.body?.cancel?.().catch(() => {});
      const location = response.headers.get('location');
      next = location ? new URL(location, next).toString() : null;
    } catch {
      return null;
    }
  }
  return announcementGidFromUrl(next);
}

// A bejelentéshez tartozó esemény azonosítója a store esemény-API-jából (ugyanezt hívja a hírnézet is).
async function fetchEventGid(announcementGid) {
  try {
    const response = await fetchSteamWithTimeout(
      `https://store.steampowered.com/events/ajaxgetpartnerevent?appid=${STEAM_APP_ID}&announcement_gid=${announcementGid}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    const json = await response.json();
    const eventGid = String(json?.event?.gid ?? '');
    const matches = String(json?.event?.announcement_body?.gid ?? '') === announcementGid;
    return json?.success === 1 && matches && /^\d{6,25}$/.test(eventGid) ? eventGid : null;
  } catch {
    return null;
  }
}

function patchTitleFor(title) {
  return PATCH_TITLES.find(([pattern]) => pattern.test(String(title || '')))?.[1] ?? 'Counter-Strike 2 frissítés';
}

function isTransientNewsFetchError(error) {
  const status = Number(error?.status ?? 0);
  if (status === 429 || status >= 500) {
    return true;
  }
  if (error?.code === 'STEAM_NEWS_TIMEOUT') {
    return true;
  }
  if (error?.name === 'TypeError' && /fetch failed/i.test(String(error?.message ?? ''))) {
    return true;
  }
  return defaultShouldRetry(error);
}

// A posztokból kiküldendő csoportok: blogposzt + 5 percen belüli jegyzet párban, a többi önállóan.
function buildPostGroups(items) {
  const sorted = [...items].sort((a, b) => a.date - b.date);
  const notes = sorted.filter((item) => isDirectUpdateTitle(item.title));
  const others = sorted.filter((item) => !isDirectUpdateTitle(item.title));
  const pairedNotes = new Set();
  const groups = [];

  for (const item of others) {
    const partner = notes
      .filter((candidate) => !pairedNotes.has(candidate.gid) && Math.abs(candidate.date - item.date) <= PAIR_WINDOW_MS)
      .sort((a, b) => Math.abs(a.date - item.date) - Math.abs(b.date - item.date))[0];
    if (partner) {
      pairedNotes.add(partner.gid);
    }
    groups.push({ kind: partner ? 'update' : 'news', primary: item, notes: partner ?? null });
  }
  for (const item of notes) {
    if (!pairedNotes.has(item.gid)) {
      groups.push({ kind: 'patch', primary: item, notes: null });
    }
  }

  return groups
    .map((group) => ({
      ...group,
      key: group.primary.gid,
      gids: [group.primary.gid, group.notes?.gid].filter(Boolean),
      date: Math.max(group.primary.date, group.notes?.date ?? 0),
    }))
    .sort((a, b) => a.date - b.date);
}

function sendBoundedRequest(client, method, route, options = {}) {
  return client.rest[method](route, { ...options, signal: AbortSignal.timeout(DISCORD_REQUEST_TIMEOUT_MS) });
}

class Cs2NewsService {
  constructor(client, options = {}) {
    this.client = client;
    this.channelId = options.channelId || DEFAULT_NEWS_CHANNEL_ID;
    this.reviewChannelId = options.reviewChannelId || null;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs)
      ? Math.max(60 * 1000, options.pollIntervalMs)
      : DEFAULT_POLL_INTERVAL_MS;
    this.statePath = options.statePath || STATE_FILE;
    this.legacyStatePath = options.legacyStatePath || LEGACY_STATE_FILE;
    this.stateKey = options.stateKey || STATE_KEY;
    this.persistStateToDisk = options.persistStateToDisk === true;
    this.newsPingRoleId = options.newsPingRoleId ?? DEFAULT_NEWS_PING_ROLE_ID;
    this.crosspostEnabled = options.crosspost ?? CROSSPOST_ENABLED;

    this.latestTimestamp = null;
    this.processedGids = [];
    this.posts = {};
    this.timer = null;
    this.isRunning = false;
    this.consecutiveFetchFailures = 0;
    this.firstFetchFailureAt = 0;
    this.fetchFailureWarnedAt = 0;
    this.publishFailures = new Map();
    this.crosspostChain = Promise.resolve();
    this.originalPostUrls = new Map(); // News API gid -> az eredeti poszt store-linkje
  }

  async init() {
    if (!this.channelId) {
      console.warn('CS2NewsService: nincs beállított csatorna ID.');
      return;
    }
    await this.loadState();
    await this.poll();
  }

  async stop() {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  scheduleNext() {
    if (!this.isRunning) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.poll().catch((error) => {
        console.error(`CS2NewsService poll hiba: ${error.message}`);
      });
    }, this.pollIntervalMs);
  }

  // --- Állapot ---

  applyStateSnapshot(rawState) {
    const state = rawState && typeof rawState === 'object' ? rawState : {};
    this.latestTimestamp = Number(state.latestTimestamp) || null;
    // A régi állapot "recentPublishedGids" listája ugyanaz, mint a feldolgozott posztoké (kiküldött vagy kihagyott).
    this.processedGids = [...new Set(
      (Array.isArray(state.recentPublishedGids) ? state.recentPublishedGids : [])
        .map((gid) => String(gid ?? '').trim())
        .filter(Boolean),
    )].slice(-MAX_PROCESSED_GIDS);
    this.posts = state.posts && typeof state.posts === 'object' ? { ...state.posts } : {};
  }

  buildStateSnapshot() {
    return {
      version: 2,
      latestTimestamp: this.latestTimestamp,
      recentPublishedGids: [...this.processedGids],
      posts: this.posts,
    };
  }

  async loadState() {
    if (this.stateKey) {
      try {
        const parsed = await getJsonState(this.stateKey);
        if (parsed && typeof parsed === 'object') {
          this.applyStateSnapshot(parsed);
          return;
        }
      } catch (error) {
        console.warn(`CS2NewsService state adatbázis betöltési hiba: ${error.message}`);
      }
    }

    for (const filePath of [this.statePath, this.legacyStatePath].filter(Boolean)) {
      try {
        const parsed = JSON.parse(await fs.readFile(filePath, 'utf8'));
        this.applyStateSnapshot(parsed);
        await this.saveState();
        return;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.warn(`CS2NewsService state fájl betöltési hiba (${filePath}): ${error.message}`);
        }
      }
    }
    this.applyStateSnapshot(null);
  }

  async saveState() {
    const state = this.buildStateSnapshot();
    if (this.stateKey) {
      try {
        await setJsonState(this.stateKey, state);
      } catch (error) {
        console.warn(`CS2NewsService state adatbázis mentési hiba: ${error.message}`);
      }
    }
    if (!this.persistStateToDisk) {
      return;
    }
    try {
      await fs.mkdir(path.dirname(this.statePath), { recursive: true });
      await fs.writeFile(this.statePath, JSON.stringify(state), 'utf8');
    } catch (error) {
      console.warn(`CS2NewsService state mentési hiba: ${error.message}`);
    }
  }

  isProcessed(gid) {
    return this.processedGids.includes(String(gid));
  }

  markProcessed(items) {
    for (const item of items.filter(Boolean)) {
      const gid = String(item.gid ?? '').trim();
      if (gid && !this.processedGids.includes(gid)) {
        this.processedGids.push(gid);
      }
      if (!this.latestTimestamp || item.date > this.latestTimestamp) {
        this.latestTimestamp = item.date;
      }
    }
    this.processedGids = this.processedGids.slice(-MAX_PROCESSED_GIDS);
  }

  recordPost(key, record) {
    this.posts[key] = record;
    const keys = Object.keys(this.posts).sort((a, b) => (this.posts[a].postedAt ?? 0) - (this.posts[b].postedAt ?? 0));
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_POST_RECORDS))) {
      delete this.posts[old];
    }
  }

  // --- Steam ---

  async fetchNewsItems(count = POLL_FETCH_COUNT) {
    const apiCount = Math.max(10, Math.min(100, Number(count) || POLL_FETCH_COUNT));
    const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${STEAM_APP_ID}&count=${apiCount}&maxlength=0&feeds=steam_community_announcements`;
    const response = await runWithRetry(
      async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), NEWS_REQUEST_TIMEOUT_MS);
        try {
          const result = await fetch(url, {
            headers: { 'User-Agent': 'CS2-HUN-DC-BOT/1.0', Accept: 'application/json' },
            signal: controller.signal,
          });
          if (!result.ok) {
            const requestError = new Error(`Steam hírek lekérése sikertelen: ${result.status}`);
            requestError.status = result.status;
            requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
            throw requestError;
          }
          return result;
        } catch (error) {
          if (error?.name === 'AbortError') {
            const timeoutError = new Error('Steam hírek lekérés timeout');
            timeoutError.code = 'STEAM_NEWS_TIMEOUT';
            throw timeoutError;
          }
          throw error;
        } finally {
          clearTimeout(timeout);
        }
      },
      {
        maxAttempts: NEWS_REQUEST_MAX_ATTEMPTS,
        baseDelayMs: NEWS_RETRY_BASE_DELAY_MS,
        maxDelayMs: NEWS_RETRY_MAX_DELAY_MS,
        shouldRetry: (error) => isTransientNewsFetchError(error),
      },
    );

    const json = await response.json();
    const items = json?.appnews?.newsitems;
    if (!Array.isArray(items)) {
      return [];
    }
    return items
      .map((item) => ({
        gid: String(item.gid ?? '').trim(),
        title: String(item.title || '').trim(),
        url: item.url,
        date: item.date ? item.date * 1000 : Date.now(),
        contents: item.contents ?? '',
        feedname: item.feedname ?? '',
        feedlabel: item.feedlabel ?? '',
      }))
      .filter((item) => item.gid && isOfficialSteamAnnouncement(item));
  }

  // Az eredeti poszt linkje a store hírnézetébe, ami csak az esemény azonosítójával tölt be (lásd
  // canonicalPostUrl). A poszt saját linkje (…/externalpost/…/<gid>) a bejelentés oldalára irányít át: abból
  // jön a bejelentés azonosítója, ahhoz pedig a store esemény-API-ja adja meg az eseményét. Ha az esemény
  // nem kérhető le, a közösségi bejelentés-oldal, végső esetben a Steam saját linkje marad; ezek
  // böngészőben mindig a jó posztra visznek.
  async resolveOriginalPostUrl(item) {
    const fallback = /^https:\/\//i.test(String(item?.url ?? '')) ? item.url : null;
    if (!item?.gid) {
      return fallback;
    }
    const cached = this.originalPostUrls.get(item.gid);
    if (cached) {
      return cached;
    }

    const announcementGid = await followToAnnouncementGid(fallback);
    if (!announcementGid) {
      return fallback;
    }
    const eventGid = await fetchEventGid(announcementGid);
    if (!eventGid) {
      return communityAnnouncementUrl(announcementGid);
    }
    const url = canonicalPostUrl(eventGid);
    this.originalPostUrls.set(item.gid, url);
    if (this.originalPostUrls.size > MAX_PROCESSED_GIDS) {
      this.originalPostUrls.delete(this.originalPostUrls.keys().next().value);
    }
    return url;
  }

  noteFetchFailure(error) {
    const now = Date.now();
    this.consecutiveFetchFailures += 1;
    if (!this.firstFetchFailureAt) {
      this.firstFetchFailureAt = now;
    }
    const transient = isTransientNewsFetchError(error);
    if (transient && now - this.firstFetchFailureAt < NEWS_FAILURE_WARN_AFTER_MS) {
      return;
    }
    if (this.fetchFailureWarnedAt && now - this.fetchFailureWarnedAt < NEWS_FAILURE_REWARN_MS) {
      return;
    }
    this.fetchFailureWarnedAt = now;
    if (!transient) {
      console.error(`CS2NewsService poll hiba: ${error.message}`);
      return;
    }
    console.warn(
      `CS2NewsService: a Steam hírek lekérése egymás után ${this.consecutiveFetchFailures} alkalommal sikertelen (utolsó hiba: ${error.message}). `
      + 'A bot tovább próbálkozik, a kimaradt posztokat az első sikeres lekérés pótolja.',
    );
  }

  noteFetchSuccess() {
    const failures = this.consecutiveFetchFailures;
    const wasReported = this.fetchFailureWarnedAt > 0;
    this.consecutiveFetchFailures = 0;
    this.firstFetchFailureAt = 0;
    this.fetchFailureWarnedAt = 0;
    if (wasReported) {
      console.log(`CS2NewsService: a Steam hírek lekérése újra működik (${failures} sikertelen lekérés után).`);
    }
  }

  // --- Lekérdezés ---

  async poll() {
    this.isRunning = true;
    try {
      let items;
      try {
        items = await this.fetchNewsItems();
      } catch (error) {
        this.noteFetchFailure(error);
        return;
      }
      this.noteFetchSuccess();
      if (!items.length) {
        return;
      }

      // Legelső indulás (nincs állapot): a mostani posztok "már látottak", csak az ezutániak mennek ki.
      if (!this.processedGids.length && !this.latestTimestamp) {
        this.markProcessed(items);
        await this.saveState();
        return;
      }

      const now = Date.now();
      const pending = buildPostGroups(items).filter((group) => group.gids.some((gid) => !this.isProcessed(gid)));
      if (!pending.length) {
        return;
      }

      let channel = null;
      let changed = false;
      for (const group of pending) {
        const settled = group.kind === 'update' || now - group.date >= SETTLE_MS;
        if (!settled) {
          continue;
        }
        if (now - group.date > MAX_POST_AGE_MS) {
          this.markProcessed([group.primary, group.notes]);
          changed = true;
          continue;
        }
        channel = channel ?? await this.ensureChannel();
        if (!channel) {
          console.warn('CS2NewsService: nem található a beállított hírcsatorna.');
          break;
        }
        try {
          await this.publishGroup(group, channel, { live: true });
          this.publishFailures.delete(group.key);
          this.markProcessed([group.primary, group.notes]);
          changed = true;
        } catch (error) {
          const attempts = (this.publishFailures.get(group.key) ?? 0) + 1;
          this.publishFailures.set(group.key, attempts);
          if (attempts >= MAX_PUBLISH_ATTEMPTS) {
            console.error(`CS2NewsService: a(z) "${group.primary.title}" posztot ${attempts} próbálkozás után sem sikerült kiküldeni, kihagyom: ${error.message}`);
            this.publishFailures.delete(group.key);
            this.markProcessed([group.primary, group.notes]);
            changed = true;
            continue;
          }
          console.error(`CS2NewsService: nem sikerült kiküldeni a(z) "${group.primary.title}" posztot (${attempts}/${MAX_PUBLISH_ATTEMPTS}), a következő körben újra próbálom: ${error.message}`);
          break;
        }
      }
      if (changed) {
        await this.saveState();
      }
    } catch (error) {
      console.error(`CS2NewsService poll hiba: ${error.message}`);
    } finally {
      this.scheduleNext();
    }
  }

  // --- Poszt összeállítása ---

  // A csoportból a ténylegesen kiküldendő rész: ha a pár egyik fele már korábban kiment, csak a másik.
  resolveGroupParts(group) {
    if (group.kind === 'update') {
      if (this.isProcessed(group.primary.gid) && !this.isProcessed(group.notes.gid)) {
        return { kind: 'patch', blogItem: null, notesItem: group.notes, linkedBlog: group.primary };
      }
      return {
        kind: 'update',
        blogItem: group.primary,
        notesItem: this.isProcessed(group.notes.gid) ? null : group.notes,
        linkedNotes: group.notes,
      };
    }
    if (group.kind === 'patch') {
      return { kind: 'patch', blogItem: null, notesItem: group.primary };
    }
    return { kind: 'news', blogItem: group.primary, notesItem: null };
  }

  async preparePost(group, { useCache = true, parts = null } = {}) {
    const resolved = parts ?? this.resolveGroupParts(group);
    const { kind, blogItem, notesItem } = resolved;

    let bodyBlocks = [];
    let changeBlocks = [];
    let hero = null;
    if (kind === 'patch') {
      bodyBlocks = parseSteamPost(notesItem.contents).blocks;
    } else {
      bodyBlocks = parseSteamPost(blogItem.contents).blocks;
      // A bevezető (első címsor előtti) első képe/videója a kártya fejlécképe lesz.
      const heroIndex = bodyBlocks.findIndex((block) => block.type === 'media' || block.type === 'heading' || block.type === 'category');
      if (heroIndex >= 0 && bodyBlocks[heroIndex].type === 'media') {
        hero = bodyBlocks[heroIndex].media;
        bodyBlocks = bodyBlocks.filter((_, index) => index !== heroIndex);
      }
      if (notesItem) {
        changeBlocks = parseSteamPost(notesItem.contents).blocks;
      }
    }

    const sourceTitle = kind === 'patch' ? patchTitleFor(notesItem.title) : blogItem.title;
    const segments = buildSegments([...bodyBlocks, ...changeBlocks]);
    const translation = await translatePost({
      title: sourceTitle,
      translateTitle: kind !== 'patch',
      postTypeLabel: POST_TYPE_LABELS[kind],
      segments,
    }, { useCache });

    const allBlocks = [...bodyBlocks, ...changeBlocks];
    const showSummary = translation.summary.length >= 2 && (kind === 'patch'
      ? countListItems(allBlocks) >= 10
      : blocksPlainText(allBlocks).length >= 1200);

    const primaryItem = blogItem ?? notesItem;
    const links = [];
    if (kind === 'patch') {
      links.push({ label: 'Eredeti angol jegyzet', url: await this.resolveOriginalPostUrl(notesItem) });
      if (resolved.linkedBlog) {
        links.push({ label: 'A frissítés bemutatója', url: await this.resolveOriginalPostUrl(resolved.linkedBlog) });
      }
    } else {
      links.push({ label: 'Eredeti angol poszt', url: await this.resolveOriginalPostUrl(blogItem) });
      if (kind === 'update' && resolved.linkedNotes) {
        links.push({ label: 'Eredeti frissítési jegyzet', url: await this.resolveOriginalPostUrl(resolved.linkedNotes) });
      }
    }

    return {
      kind,
      parts: {
        kind,
        blogGid: blogItem?.gid ?? null,
        notesGid: notesItem?.gid ?? null,
        linkedBlogGid: resolved.linkedBlog?.gid ?? null,
        linkedNotesGid: resolved.linkedNotes?.gid ?? null,
      },
      translation,
      post: {
        kind,
        title: translation.title || sourceTitle,
        date: primaryItem.date,
        hero,
        summary: showSummary ? translation.summary : [],
        bodyBlocks: applyTranslations(bodyBlocks, translation.texts),
        changeBlocks: applyTranslations(changeBlocks, translation.texts),
        links,
      },
    };
  }

  // --- Kiküldés ---

  async publishGroup(group, channel, { live = true, parts = null } = {}) {
    const prepared = await this.preparePost(group, { parts });
    const payloads = renderPost(prepared.post, { pingRoleId: live ? this.newsPingRoleId : null });
    // A nyilvántartás kulcsa a ténylegesen kiküldött rész (egy pár két fele külön is kimehet).
    const recordKey = prepared.parts.blogGid ?? prepared.parts.notesGid;

    const sent = [];
    try {
      for (const payload of payloads) {
        sent.push(await channel.send(payload));
      }
    } catch (error) {
      // Félig kiment poszt ne maradjon a csatornában: a következő kör az egészet újraküldi.
      for (const message of sent) {
        await message.delete().catch(() => {});
      }
      throw error;
    }

    if (live) {
      this.addRatingReactions(sent.at(-1));
      this.queueCrosspost(channel, sent);
      this.startDiscussionThread(sent[0], prepared.post.title).catch(() => {});
      this.recordPost(recordKey, {
        channelId: channel.id,
        messageIds: sent.map((message) => message.id),
        kind: prepared.kind,
        title: prepared.post.title,
        parts: prepared.parts,
        provider: prepared.translation.provider,
        postedAt: Date.now(),
      });
      await this.sendReviewIfNeeded(recordKey, prepared, sent).catch((error) => {
        console.warn(`CS2NewsService: az ellenőrző üzenet küldése sikertelen: ${error.message}`);
      });
    }
    return { messages: sent, prepared };
  }

  // Pipa és X a poszt (utolsó üzenete) alá, hogy a tagok egy kattintással értékelhessék a frissítést.
  // Háttérben fut, a kiküldést nem tartja fel; ha a saját emoji nem megy, a sima ✅/❌ kerül fel.
  addRatingReactions(message) {
    if (!message) {
      return Promise.resolve();
    }
    return (async () => {
      let lastError = null;
      for (const emojis of RATING_REACTION_SETS) {
        try {
          for (const emoji of emojis) {
            await sendBoundedRequest(this.client, 'put',
              Routes.channelMessageOwnReaction(message.channelId, message.id, encodeURIComponent(emoji)));
          }
          return;
        } catch (error) {
          lastError = error;
        }
      }
      console.warn(`CS2NewsService: az értékelő reakciók nem kerültek fel a posztra: ${lastError.message}`);
    })();
  }

  // Hírcsatornában a posztot közzé is tesszük, hogy a csatornát követő szerverekre is eljusson.
  // Sorban, időkorláttal: a közzététel óránként csatornánként 10-re korlátozott, nem akaszthatja meg a botot.
  queueCrosspost(channel, messages) {
    if (!this.crosspostEnabled || channel?.type !== ChannelType.GuildAnnouncement) {
      return;
    }
    this.crosspostChain = this.crosspostChain.then(async () => {
      for (const message of messages) {
        try {
          await sendBoundedRequest(this.client, 'post', Routes.channelMessageCrosspost(channel.id, message.id));
        } catch (error) {
          console.warn(`CS2NewsService: a poszt közzététele a követő szerverek felé nem sikerült: ${error.message}`);
          return;
        }
      }
    });
  }

  // Beszélgetés-szál csak akkor nyílik, ha a tagok írhatnak is bele (most a csatorna ezt tiltja).
  canMembersPostInThreads(channel) {
    const guild = channel?.guild;
    if (!guild) {
      return false;
    }
    if (channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.SendMessagesInThreads)) {
      return true;
    }
    return channel.permissionOverwrites?.cache?.some((overwrite) => overwrite.type === OverwriteType.Role
      && overwrite.id !== guild.id
      && overwrite.allow.has(PermissionFlagsBits.SendMessagesInThreads)) ?? false;
  }

  async startDiscussionThread(message, title) {
    if (!message?.channel || !this.canMembersPostInThreads(message.channel)) {
      return;
    }
    await message.startThread({
      name: `💬 ${title}`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
    }).catch((error) => {
      console.warn(`CS2NewsService: a beszélgetés-szál nem nyitható meg: ${error.message}`);
    });
  }

  async resolveTextChannel(channelId) {
    if (!channelId) {
      return null;
    }
    const cached = this.client.channels.cache.get(channelId);
    if (cached?.isTextBased()) {
      return cached;
    }
    try {
      const fetched = await this.client.channels.fetch(channelId);
      return fetched?.isTextBased() ? fetched : null;
    } catch (error) {
      console.warn(`CS2NewsService csatorna fetch hiba (${channelId}): ${error.message}`);
      return null;
    }
  }

  async ensureChannel() {
    return this.resolveTextChannel(this.channelId);
  }

  // --- Ellenőrzés (log-csatorna) ---

  reviewReasons(prepared) {
    const { translation } = prepared;
    const reasons = [];
    if (translation.claudeError) {
      reasons.push(`A Claude-fordítás nem sikerült (${translation.claudeError}), ezért Google gépi fordítás ment ki.`);
    }
    reasons.push(...translation.issues);
    return reasons;
  }

  async sendReviewIfNeeded(recordKey, prepared, messages) {
    const reasons = this.reviewReasons(prepared);
    if (!reasons.length || !this.reviewChannelId) {
      return;
    }
    const reviewChannel = await this.resolveTextChannel(this.reviewChannelId);
    if (!reviewChannel || reviewChannel.id === messages[0]?.channelId) {
      return;
    }
    const style = kindStyle(prepared.kind);
    const container = new ContainerBuilder().setAccentColor(REVIEW_ACCENT);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent([
      '### ⚠️ CS2-hír: érdemes átnézni a fordítást',
      `**${prepared.post.title}** · ${style.label}`,
      ...reasons.map((reason) => `- ${reason}`),
      `-# [Ugrás a poszthoz](${messages[0].url})`,
    ].join('\n')));
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}retranslate:${recordKey}`).setStyle(ButtonStyle.Primary).setEmoji('🔄').setLabel('Újrafordítás'),
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}delete:${recordKey}`).setStyle(ButtonStyle.Danger).setEmoji('🗑️').setLabel('Poszt törlése'),
    ));
    await reviewChannel.send({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  // --- Admin gombok ---

  isNewsButton(customId) {
    return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
  }

  async handleButton(interaction) {
    const [, action, key] = interaction.customId.split(':');
    const allowed = await ensureMinimumStaffLevel(interaction, STAFF_LEVELS.PROBAIDOS_ADMIN, 'Ehhez a művelethez admin jogosultság kell.');
    if (!allowed) {
      return;
    }

    if (action === 'delete') {
      const record = this.posts[key];
      await interaction.reply({
        content: record
          ? `Biztosan törlöd a(z) **${record.title}** posztot a hírcsatornából${record.messageIds.length > 1 ? ` (${record.messageIds.length} üzenet)` : ''}? A követő szerverekről is eltűnik.`
          : 'Ehhez a poszthoz már nincs nyilvántartott üzenet (lehet, hogy már törölték).',
        components: record ? [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}delete-confirm:${key}`).setStyle(ButtonStyle.Danger).setLabel('Igen, törlöm'),
        )] : [],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'delete-confirm') {
      await interaction.update({ content: 'Törlés folyamatban…', components: [] });
      const deleted = await this.deletePost(key);
      await interaction.editReply({ content: deleted ? '🗑️ A poszt törölve.' : 'A posztot nem találtam (lehet, hogy már törölték).' });
      return;
    }

    if (action === 'retranslate') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const result = await this.retranslatePost(key);
        await interaction.editReply({ content: result });
      } catch (error) {
        await interaction.editReply({ content: `Az újrafordítás nem sikerült: ${error.message}` });
      }
    }
  }

  async deletePost(key) {
    const record = this.posts[key];
    if (!record) {
      return false;
    }
    for (const messageId of record.messageIds) {
      await sendBoundedRequest(this.client, 'delete', Routes.channelMessage(record.channelId, messageId)).catch(() => {});
    }
    delete this.posts[key];
    await this.saveState();
    return true;
  }

  async findItemsByGid(gids) {
    const wanted = gids.filter(Boolean);
    const items = await this.fetchNewsItems(100);
    return new Map(items.filter((item) => wanted.includes(item.gid)).map((item) => [item.gid, item]));
  }

  async retranslatePost(key) {
    const record = this.posts[key];
    if (!record?.parts) {
      throw new Error('ehhez a poszthoz nincs nyilvántartott üzenet');
    }
    const { parts } = record;
    const byGid = await this.findItemsByGid([parts.blogGid, parts.notesGid, parts.linkedBlogGid, parts.linkedNotesGid]);
    const resolved = {
      kind: parts.kind,
      blogItem: parts.blogGid ? byGid.get(parts.blogGid) : null,
      notesItem: parts.notesGid ? byGid.get(parts.notesGid) : null,
      linkedBlog: parts.linkedBlogGid ? byGid.get(parts.linkedBlogGid) : null,
      linkedNotes: parts.linkedNotesGid ? byGid.get(parts.linkedNotesGid) : null,
    };
    if ((parts.blogGid && !resolved.blogItem) || (parts.notesGid && !resolved.notesItem)) {
      throw new Error('az eredeti poszt már nem érhető el a Steam hírfolyamában');
    }

    const prepared = await this.preparePost({ key }, { useCache: false, parts: resolved });
    const payloads = renderPost(prepared.post, { pingRoleId: this.newsPingRoleId });
    const providerLabel = prepared.translation.provider === 'claude' ? 'Claude' : 'Google gépi fordítás';

    if (payloads.length === record.messageIds.length) {
      for (const [index, payload] of payloads.entries()) {
        await sendBoundedRequest(this.client, 'patch', Routes.channelMessage(record.channelId, record.messageIds[index]), {
          body: {
            components: payload.components.map((component) => component.toJSON()),
            flags: MessageFlags.IsComponentsV2,
            allowed_mentions: { parse: [] },
          },
        });
      }
      this.recordPost(key, { ...record, title: prepared.post.title, provider: prepared.translation.provider, retranslatedAt: Date.now() });
      await this.saveState();
      return `🔄 Újrafordítva (${providerLabel}), a poszt frissült.${prepared.translation.claudeError ? `\nA Claude-hiba: ${prepared.translation.claudeError}` : ''}`;
    }

    // Más lett az üzenetek száma: a régit töröljük, az újat ping nélkül tesszük ki.
    const channel = await this.resolveTextChannel(record.channelId);
    if (!channel) {
      throw new Error('a hírcsatorna nem érhető el');
    }
    for (const messageId of record.messageIds) {
      await sendBoundedRequest(this.client, 'delete', Routes.channelMessage(record.channelId, messageId)).catch(() => {});
    }
    const sent = [];
    for (const payload of renderPost(prepared.post, { pingRoleId: null })) {
      sent.push(await channel.send(payload));
    }
    this.addRatingReactions(sent.at(-1));
    this.queueCrosspost(channel, sent);
    this.recordPost(key, {
      ...record,
      messageIds: sent.map((message) => message.id),
      title: prepared.post.title,
      provider: prepared.translation.provider,
      retranslatedAt: Date.now(),
    });
    await this.saveState();
    return `🔄 Újrafordítva (${providerLabel}). A poszt hossza megváltozott, ezért újra kiküldtem (ping nélkül).`;
  }

  // --- Admin előnézet (/admin teszt cs2-frissítés) ---

  async listRecentGroups(limit = 10) {
    const items = await this.fetchNewsItems(60);
    return buildPostGroups(items)
      .sort((a, b) => b.date - a.date)
      .slice(0, limit)
      .map((group) => ({
        ...group,
        posted: group.gids.some((gid) => this.posts[gid]),
        processed: group.gids.every((gid) => this.isProcessed(gid)),
      }));
  }

  // A csoport teljes tartalma (a feldolgozottságtól függetlenül) – előnézethez és kézi kiküldéshez.
  fullGroupParts(group) {
    if (group.kind === 'update') {
      return { kind: 'update', blogItem: group.primary, notesItem: group.notes, linkedNotes: group.notes };
    }
    return group.kind === 'patch'
      ? { kind: 'patch', blogItem: null, notesItem: group.primary }
      : { kind: 'news', blogItem: group.primary, notesItem: null };
  }

  async renderGroupPreview(group) {
    const prepared = await this.preparePost(group, { parts: this.fullGroupParts(group) });
    return { prepared, payloads: renderPost(prepared.post, { pingRoleId: null }) };
  }

  // Élesítés kézzel: egy kimaradt poszt kiküldése a hírcsatornába pinggel, közzététellel, mintha most jött volna.
  async publishGroupManually(group) {
    if (group.gids.some((gid) => this.posts[gid])) {
      throw new Error('ez a poszt már kiment a hírcsatornába');
    }
    const channel = await this.ensureChannel();
    if (!channel) {
      throw new Error('a hírcsatorna nem érhető el');
    }
    const result = await this.publishGroup(group, channel, { live: true, parts: this.fullGroupParts(group) });
    this.markProcessed([group.primary, group.notes]);
    await this.saveState();
    return result;
  }

  translatorStatus() {
    return isClaudeConfigured() ? 'Claude' : 'Google gépi fordítás (nincs ANTHROPIC_API_KEY)';
  }
}

Cs2NewsService.buildPostGroups = buildPostGroups;
Cs2NewsService.isDirectUpdateTitle = isDirectUpdateTitle;

module.exports = Cs2NewsService;
