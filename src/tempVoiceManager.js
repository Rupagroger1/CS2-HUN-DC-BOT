const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const { initDatabase, withTransaction, getJsonState, setJsonState } = require('./database');

// Futás közben (pl. az /admin rush-beallitas) felvett „létrehozás” szobák: a fix konfiguráció (data/tempVoiceConfigs.fixed.json)
// mellé, az app_state-ben tárolva, mert a data/ mappát a telepítés nem írja, a fix fájl pedig zárolja a konfigurációt.
const EXTRA_CONFIGS_KEY = 'temp_voice_extra_lobbies';
const vip = require('./tempVoiceVip');
// A szobák nyilvántartása (2026-12-03): szoba → lobbi, szám, tulajdonos, VIP-állapot, vezérlőpult. Eddig csak a memóriában
// élt, ezért minden újraindítás (telepítés) után a tulajdonos elveszett, az átnevezett VIP-szobákat pedig a bot nem ismerte fel.
const ROOMS_STATE_KEY = 'temp_voice_rooms';

const TEMP_VOICE_LOG_EVENTS = String(process.env.TEMP_VOICE_LOG_EVENTS ?? 'true').trim().toLowerCase() === 'true';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clampBitrate(value) {
  const min = 8000;
  const max = 384000;
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(Math.max(Math.floor(value), min), max);
}

function normalizeLimit(value, fallback = 2) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(99, Math.floor(value)));
}

function normalizeMs(value, fallback = 0) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

function isIgnorableMoveFailure(error) {
  const message = String(error?.message ?? '').toLowerCase();
  const code = Number(error?.code);
  if (code === 40032) {
    return true;
  }
  return message.includes('target user is not connected to voice')
    || message.includes('unknown channel')
    || message.includes('unknown voice state')
    || message.includes('unknown member');
}

function isIgnorableDirectMessageFailure(error) {
  const message = String(error?.message ?? '').toLowerCase();
  const code = Number(error?.code);
  if (code === 50007) {
    return true;
  }
  return message.includes('cannot send messages to this user')
    || message.includes('no mutual guilds');
}

const HEALTH_SWEEP_INTERVAL_MS = 45000;
// A néhány másodperces Discord-válasz (főleg induláskor, amikor sok kérés megy egyszerre) nem hiba, ezért csak a tényleg
// elakadt (15 mp feletti) létrehozás/törlés kerül a konzolra.
const SLOW_OPERATION_THRESHOLD_MS = 15000;
const METRIC_SAMPLE_SIZE = 20;
const MEMORY_PRESSURE_LIMIT_BYTES = 384 * 1024 * 1024;
const MEMORY_WARNING_COOLDOWN_MS = 5 * 60 * 1000;
const CHANNEL_FETCH_TTL_MS = 5 * 60 * 1000;
const EMPTY_CHANNEL_CLEANUP_DELAY_MS = 800;

// A gombbal nyitott szoba fenntartásának lejárta után ennyivel ellenőriz.
const HOLD_MARGIN_MS = 250;

class TempVoiceManager {
  constructor(client, options = {}) {
    this.client = client;
    this.configs = new Map(); // lobbyChannelId -> config
    this.initialized = false;
    this.loadedFromStorage = false;
    this.defaultSettings = {
      namePrefix: 'Csapat',
      userLimit: 2,
      cooldownMs: 3000,
      lobbyTimeoutMs: 5000,
    };

    this.activeChannels = new Map(); // channelId -> { guildId, lobbyChannelId, number }
    this.pendingNumbers = new Map(); // lobbyChannelId -> Set<number>
    this.guildLocks = new Map(); // guildId -> Promise
    this.deletingChannels = new Set();
    this.channelCleanupTimers = new Map(); // channelId -> timeout
    this.lobbyParentCache = new Map(); // lobbyChannelId -> parentId|null
    this.lobbyTimeouts = new Map(); // memberId -> timeout
    this.storagePath = options.storagePath ?? path.join(process.cwd(), 'data', 'tempVoiceConfigs.json');
    this.fixedConfigPath = options.fixedConfigPath ?? path.join(process.cwd(), 'data', 'tempVoiceConfigs.fixed.json');
    this.ownerPrefsPath = options.ownerPrefsPath ?? path.join(process.cwd(), 'data', 'tempVoiceOwnerPrefs.json');
    this.jsonMirrorEnabled = options.jsonMirrorEnabled === true;
    this.dbReady = null;
    this.channelState = new Map(); // channelId -> metadata
    this.channelOwners = new Map(); // channelId -> ownerId
    this.ownerPrefs = new Map(); // ownerId -> prefs
    this.ownerPrefsPersistChains = new Map(); // ownerId -> persist chain promise
    this.memberCooldowns = new Map(); // key -> timestamp
    this.lockedConfigs = false;
    this.guildChannelFetchState = new Map(); // guildId -> { fetchedAt, pending }
    this.metrics = {
      creations: [],
      deletions: [],
      memory: [],
    };
    this.maxMetricSamples = Number.isFinite(options.maxMetricSamples)
      ? Math.max(5, Math.floor(options.maxMetricSamples))
      : METRIC_SAMPLE_SIZE;
    this.slowOperationThresholdMs = normalizeMs(options.slowOperationThresholdMs, SLOW_OPERATION_THRESHOLD_MS)
      || SLOW_OPERATION_THRESHOLD_MS;
    const requestedSweep = normalizeMs(options.healthCheckIntervalMs, HEALTH_SWEEP_INTERVAL_MS);
    this.healthCheckIntervalMs = Math.min(Math.max(requestedSweep || HEALTH_SWEEP_INTERVAL_MS, 30000), 60000);
    this.memoryPressureLimitBytes = Number.isFinite(options.memoryPressureLimitBytes)
      ? Math.max(64 * 1024 * 1024, Math.floor(options.memoryPressureLimitBytes))
      : MEMORY_PRESSURE_LIMIT_BYTES;
    this.memoryRestartEnabled = options.memoryRestartEnabled === true;
    this.diagnosticReporter = typeof options.diagnosticReporter === 'function' ? options.diagnosticReporter : null;
    this.workerRestartFn = typeof options.workerRestartFn === 'function' ? options.workerRestartFn : null;
    this.backgroundSweepHandle = null;
    this.backgroundSweepRunning = false;
    this.lastMemoryWarningAt = 0;
    this.memoryWarningCooldownMs = MEMORY_WARNING_COOLDOWN_MS;
    const retentionFallback = Math.max(this.healthCheckIntervalMs * 2, 60000);
    this.cooldownRetentionMs = normalizeMs(options.cooldownRetentionMs, retentionFallback) || retentionFallback;
    this.channelFetchTtlMs = Number.isFinite(options.channelFetchTtlMs)
      ? Math.max(0, Math.floor(options.channelFetchTtlMs))
      : CHANNEL_FETCH_TTL_MS;
    this.emptyChannelCleanupDelayMs = Number.isFinite(options.emptyChannelCleanupDelayMs)
      ? Math.max(250, Math.floor(options.emptyChannelCleanupDelayMs))
      : EMPTY_CHANNEL_CLEANUP_DELAY_MS;
    this.logChannelId = typeof options.logChannelId === 'string' ? options.logChannelId : null;
    this.logChannelCache = null;
    this.logChannelFetchPromise = null;
    // VIP-szobák (tempVoiceVip.js): a VIP-rangok, a szobák állapota és a nyilvántartás mentése.
    this.vipRoleIds = [...new Set((Array.isArray(options.vipRoleIds) ? options.vipRoleIds : []).map(String).filter(Boolean))];
    this.rooms = new Map(); // channelId -> szobaállapot (lásd newRoomState)
    this.deniedDmAt = new Map(); // memberId -> utolsó elutasító DM ideje
    this.roomsSaveTimer = null;
    this.roomsSaveChain = Promise.resolve();
    this.roomsSaveDelayMs = Number.isFinite(options.roomsSaveDelayMs) ? Math.max(0, options.roomsSaveDelayMs) : 1500;

    if (options.lobbyChannelId) {
      this.setConfig({
        lobbyChannelId: options.lobbyChannelId,
        guildId: options.guildId ?? null,
        categoryId: options.categoryId ?? null,
        namePrefix: options.namePrefix,
        userLimit: options.userLimit,
        cooldownMs: options.cooldownMs,
        lobbyTimeoutMs: options.lobbyTimeoutMs,
      });
    }
  }

  createConfig(base = {}) {
    const namePrefix = base.namePrefix?.trim() || this.defaultSettings.namePrefix;
    return {
      lobbyChannelId: base.lobbyChannelId ?? null,
      guildId: base.guildId ?? null,
      categoryId: base.categoryId ?? null,
      allowCustomization: Boolean(base.allowCustomization),
      namePrefix,
      userLimit: normalizeLimit(base.userLimit, this.defaultSettings.userLimit),
      cooldownMs: normalizeMs(base.cooldownMs, this.defaultSettings.cooldownMs),
      lobbyTimeoutMs: normalizeMs(base.lobbyTimeoutMs, this.defaultSettings.lobbyTimeoutMs),
      nameMatcher: this.buildNameMatcher(namePrefix),
      lastCreationAt: 0,
    };
  }

  setConfig(partialConfig) {
    if (!partialConfig?.lobbyChannelId) {
      throw new Error('lobbyChannelId kötelező a temp voice konfigurációhoz.');
    }

    let config = this.configs.get(partialConfig.lobbyChannelId);
    if (!config) {
      config = this.createConfig({
        lobbyChannelId: partialConfig.lobbyChannelId,
        guildId: partialConfig.guildId ?? null,
      });
      this.configs.set(partialConfig.lobbyChannelId, config);
    }

    if (partialConfig.guildId) {
      config.guildId = partialConfig.guildId;
    }

    if (Object.prototype.hasOwnProperty.call(partialConfig, 'categoryId')) {
      config.categoryId = partialConfig.categoryId ?? null;
      this.lobbyParentCache.delete(config.lobbyChannelId);
    }

    if (typeof partialConfig.namePrefix === 'string' && partialConfig.namePrefix.trim().length > 0) {
      config.namePrefix = partialConfig.namePrefix.trim();
      config.nameMatcher = this.buildNameMatcher(config.namePrefix);
    }

    if (Number.isFinite(partialConfig.userLimit)) {
      config.userLimit = normalizeLimit(partialConfig.userLimit, config.userLimit);
    }

    if (Number.isFinite(partialConfig.cooldownMs)) {
      config.cooldownMs = normalizeMs(partialConfig.cooldownMs, config.cooldownMs);
    }

    if (Number.isFinite(partialConfig.lobbyTimeoutMs)) {
      config.lobbyTimeoutMs = normalizeMs(partialConfig.lobbyTimeoutMs, config.lobbyTimeoutMs);
    }

    if (Object.prototype.hasOwnProperty.call(partialConfig, 'allowCustomization')) {
      config.allowCustomization = Boolean(partialConfig.allowCustomization);
    }

    return config;
  }

  getConfigs() {
    return Array.from(this.configs.values());
  }

  getConfigByLobbyId(lobbyChannelId) {
    if (!lobbyChannelId) {
      return null;
    }
    return this.configs.get(lobbyChannelId) ?? null;
  }

  getConfigByManagedChannel(channel) {
    if (!channel) {
      return null;
    }
    const tracked = this.activeChannels.get(channel.id);
    if (tracked) {
      return this.getConfigByLobbyId(tracked.lobbyChannelId);
    }
    for (const config of this.configs.values()) {
      if (this.shouldTrackChannel(channel, config)) {
        return config;
      }
    }
    return null;
  }

  isLobbyChannelId(channelId) {
    if (!channelId) {
      return false;
    }
    return this.configs.has(channelId);
  }

  // Készül-e napló-kártya a szobák megnyitásáról / bezárásáról (TEMP_VOICE_LOG_EVENTS).
  get logsRoomEvents() {
    return TEMP_VOICE_LOG_EVENTS;
  }

  // A szoba tulajdonosa úgy, ahogy a bezárási kártya is mutatja (channelState / activeChannels, majd a nyilvántartás).
  getRoomOwnerId(channelId) {
    const tracked = this.channelState.get(channelId) ?? this.activeChannels.get(channelId);
    return tracked?.ownerId ?? this.getChannelOwner(channelId) ?? null;
  }

  isTempVoiceRelatedChannelId(channelId) {
    if (!channelId) {
      return false;
    }
    return this.isLobbyChannelId(channelId)
      || this.activeChannels.has(channelId)
      || this.channelState.has(channelId);
  }

  isTempVoiceRelatedChannel(channel) {
    if (!channel) {
      return false;
    }
    return this.isLobbyChannelId(channel.id) || this.isManagedChannel(channel);
  }

  buildNameMatcher(prefix) {
    const safe = escapeRegExp(prefix.trim());
    return new RegExp(`^${safe}\\s+(\\d+)$`, 'i');
  }

  getConfig() {
    return this.getConfigs();
  }

  async loadConfigsFromDisk() {
    if (!this.storagePath) {
      return false;
    }

    try {
      const raw = await fs.readFile(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          this.setConfig(entry);
        }
        if (parsed.length > 0) {
          this.loadedFromStorage = true;
        }
        return parsed.length > 0;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.emitWarn(`TempVoiceManager: nem sikerült betölteni a konfigurációt (${error.message}).`);
      }
    }

    return false;
  }

  async loadFixedConfigsFromDisk() {
    if (!this.fixedConfigPath) {
      return false;
    }
    try {
      const raw = await fs.readFile(this.fixedConfigPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.configs.clear();
        for (const entry of parsed) {
          this.setConfig(entry);
        }
        this.loadedFromStorage = true;
        this.lockedConfigs = true;
        return true;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.emitWarn(`TempVoiceManager: nem sikerült betölteni a fix konfigurációt (${error.message}).`);
      }
    }
    return false;
  }

  async loadOwnerPrefsFromDisk() {
    if (!this.ownerPrefsPath) {
      return false;
    }
    try {
      const raw = await fs.readFile(this.ownerPrefsPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.ownerPrefs = new Map(parsed.entries ? parsed.entries : Object.entries(parsed));
        return this.ownerPrefs.size > 0;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.emitWarn(`TempVoiceManager: nem sikerült betölteni a felhasználói beállításokat (${error.message}).`);
      }
    }
    return false;
  }

  async saveOwnerPrefsToDisk() {
    if (!this.jsonMirrorEnabled) {
      return;
    }
    if (!this.ownerPrefsPath) {
      return;
    }
    try {
      await fs.mkdir(path.dirname(this.ownerPrefsPath), { recursive: true });
      const serializable = Object.fromEntries(this.ownerPrefs);
      await fs.writeFile(this.ownerPrefsPath, JSON.stringify(serializable, null, 2), 'utf8');
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült menteni a felhasználói beállításokat (${error.message}).`);
    }
  }

  async loadOwnerPrefsFromDatabase() {
    try {
      const db = await this.getDatabase();
      const rows = await db.all(`
        SELECT owner_id AS ownerId, prefs_json AS prefsJson
        FROM temp_voice_owner_prefs
      `);
      if (!Array.isArray(rows) || !rows.length) {
        return false;
      }

      const nextPrefs = new Map();
      for (const row of rows) {
        if (!row?.ownerId || typeof row.prefsJson !== 'string') {
          continue;
        }
        try {
          const parsed = JSON.parse(row.prefsJson);
          if (parsed && typeof parsed === 'object') {
            nextPrefs.set(row.ownerId, parsed);
          }
        } catch {
          // skip malformed stored prefs
        }
      }

      if (!nextPrefs.size) {
        return false;
      }

      this.ownerPrefs = nextPrefs;
      return true;
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült adatbázisból betölteni a felhasználói beállításokat (${error.message}).`);
      return false;
    }
  }

  async saveOwnerPrefsToDatabase(ownerId = null) {
    let db;
    try {
      db = await this.getDatabase();
      if (ownerId) {
        const prefs = this.ownerPrefs.get(ownerId) ?? null;
        if (!prefs) {
          await db.run(
            `
              DELETE FROM temp_voice_owner_prefs
              WHERE owner_id = ?
            `,
            ownerId,
          );
          return;
        }

        await db.run(
          `
            INSERT INTO temp_voice_owner_prefs (owner_id, prefs_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(owner_id) DO UPDATE SET
              prefs_json = excluded.prefs_json,
              updated_at = excluded.updated_at
          `,
          ownerId,
          JSON.stringify(prefs ?? {}),
          Date.now(),
        );
        return;
      }

      await withTransaction('TempVoiceManager.saveOwnerPrefs', async () => {
        await db.run('DELETE FROM temp_voice_owner_prefs');
        for (const [entryOwnerId, prefs] of this.ownerPrefs.entries()) {
          await db.run(
            `
              INSERT INTO temp_voice_owner_prefs (owner_id, prefs_json, updated_at)
              VALUES (?, ?, ?)
            `,
            entryOwnerId,
            JSON.stringify(prefs ?? {}),
            Date.now(),
          );
        }
      });
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült adatbázisba menteni a felhasználói beállításokat (${error.message}).`);
    }
  }

  async persistOwnerPrefs(ownerId = null) {
    // Keyed per owner (not one global chain) so one slow write never delays every
    // other owner's/guild's channel close or control-panel action.
    const chainKey = ownerId ?? '__all__';
    const previous = this.ownerPrefsPersistChains.get(chainKey) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        await this.saveOwnerPrefsToDisk();
        await this.saveOwnerPrefsToDatabase(ownerId);
      });
    this.ownerPrefsPersistChains.set(chainKey, next);
    await next;
  }

  async saveConfigsToDisk() {
    if (!this.jsonMirrorEnabled) {
      return;
    }
    if (this.lockedConfigs) {
      return;
    }
    if (!this.storagePath) {
      return;
    }

    const payload = this.getConfigs().map((config) => ({
      lobbyChannelId: config.lobbyChannelId,
      guildId: config.guildId,
      categoryId: config.categoryId,
      allowCustomization: Boolean(config.allowCustomization),
      namePrefix: config.namePrefix,
      userLimit: config.userLimit,
      cooldownMs: config.cooldownMs,
      lobbyTimeoutMs: config.lobbyTimeoutMs,
    }));

    try {
      await fs.mkdir(path.dirname(this.storagePath), { recursive: true });
      await fs.writeFile(this.storagePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült elmenteni a konfigurációt (${error.message}).`);
    }
  }

  async getDatabase() {
    if (!this.dbReady) {
      this.dbReady = initDatabase().catch((error) => {
        this.emitWarn(`TempVoiceManager: adatbázis inicializálás sikertelen (${error.message}).`);
        this.dbReady = null;
        throw error;
      });
    }
    return this.dbReady;
  }

  async loadConfigsFromDatabase() {
    const ensureAllowCustomization = async (db) => {
      try {
        const columns = await db.all('PRAGMA table_info(temp_voice_configs);');
        const names = new Set(columns.map((c) => c.name));
        if (!names.has('allow_customization')) {
          await db.run('ALTER TABLE temp_voice_configs ADD COLUMN allow_customization INTEGER NOT NULL DEFAULT 0;');
        }
      } catch (error) {
        this.emitWarn(`TempVoiceManager: nem sikerült ellenőrizni az allow_customization oszlopot (${error.message}).`);
      }
    };

    try {
      const db = await this.getDatabase();
      await ensureAllowCustomization(db);
      const rows = await db.all(`
        SELECT
          lobby_channel_id AS lobbyChannelId,
          guild_id AS guildId,
          category_id AS categoryId,
          name_prefix AS namePrefix,
          user_limit AS userLimit,
          cooldown_ms AS cooldownMs,
          lobby_timeout_ms AS lobbyTimeoutMs,
          allow_customization AS allowCustomization
        FROM temp_voice_configs
      `);
      if (!Array.isArray(rows) || !rows.length) {
        return false;
      }
      this.loadedFromStorage = true;
      rows.forEach((row) => this.setConfig(row));
      return true;
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült betölteni a temp voice adatbázis beállításokat (${error.message}).`);
      return false;
    }
  }

  async saveConfigsToDatabase() {
    if (this.lockedConfigs) {
      return;
    }
    try {
      const db = await this.getDatabase();
      await withTransaction('TempVoiceManager.saveConfigs', async () => {
        await db.run('DELETE FROM temp_voice_configs');
        const configs = this.getConfigs();
        for (const config of configs) {
          await db.run(
            `
              INSERT INTO temp_voice_configs (
                lobby_channel_id,
                guild_id,
                category_id,
                name_prefix,
                user_limit,
                cooldown_ms,
                lobby_timeout_ms,
                allow_customization
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `,
            config.lobbyChannelId,
            config.guildId ?? null,
            config.categoryId ?? null,
            config.namePrefix,
            config.userLimit,
            config.cooldownMs,
            config.lobbyTimeoutMs,
            config.allowCustomization ? 1 : 0,
          );
        }
      });
    } catch (error) {
      this.emitWarn(`TempVoiceManager: nem sikerült adatbázisba menteni a temp voice beállításokat (${error.message}).`);
    }
  }

  async persistConfigs() {
    if (this.lockedConfigs) {
      return;
    }
    await this.saveConfigsToDisk();
    await this.saveConfigsToDatabase();
  }

  async pruneInvalidConfigs() {
    let changed = false;
    const toDelete = [];
    for (const config of this.getConfigs()) {
      let guild = config.guildId ? this.client.guilds.cache.get(config.guildId) : null;
      if (!guild && config.guildId) {
        try {
          guild = await this.client.guilds.fetch(config.guildId);
        } catch (error) {
          const code = error?.code ?? error?.rawError?.code ?? error?.status ?? error?.httpStatus;
          const isUnknownGuild = code === 10004;
          if (!isUnknownGuild) {
            // Transient/network failure (timeout, rate limit, temporary outage) - never delete
            // a valid config over this, only over a confirmed "guild no longer exists".
            this.emitWarn(`TempVoiceManager: nem sikerült feloldani a guildet ${config.guildId} (${error?.message ?? error}), config megtartva.`);
            continue;
          }
          guild = null;
        }
      }

      if (!guild) {
        guild = await this.resolveGuild(config).catch(() => null);
      }

      if (!guild) {
        toDelete.push(config.lobbyChannelId);
        continue;
      }

      const cachedLobby = guild.channels.cache.get(config.lobbyChannelId);
      if (cachedLobby && cachedLobby.isVoiceBased()) {
        continue; // a cache alapján rendben van
      }

      let lobby = cachedLobby ?? null;
      if (!lobby) {
        try {
          lobby = await guild.channels.fetch(config.lobbyChannelId);
        } catch (error) {
          const code = error?.code ?? error?.rawError?.code ?? error?.status ?? error?.httpStatus;
          const isMissingChannel = code === 10003 || code === 404;
          if (!isMissingChannel) {
            this.emitWarn(
              `TempVoiceManager: nem sikerült ellenőrizni a lobby csatornát (${config.lobbyChannelId}): ${error?.message ?? error}`,
            );
            continue; // ne töröljünk pillanatnyi hiba miatt
          }
        }
      }

      if (!lobby || !lobby.isVoiceBased()) {
        // Törölt „létrehozás” szoba: amíg a kategória megvan, a csapatkereső gombjai ebből a beállításból nyitják a „Csapat N”
        // szobákat (openTeamRoom), ezért marad. (2026-12-29: az eldobása miatt újraindítás után egyik gomb sem nyitott szobát.)
        if (!this.isVipConfig(config) && config.categoryId && guild.channels.cache.has(config.categoryId)) {
          continue;
        }
        toDelete.push(config.lobbyChannelId);
      }
    }
    for (const lobbyId of toDelete) {
      this.configs.delete(lobbyId);
      changed = true;
    }
    if (changed) {
      await this.persistConfigs();
    }
  }

  async init() {
    const ownerPrefsLoadedFromDb = await this.loadOwnerPrefsFromDatabase();
    if (!ownerPrefsLoadedFromDb) {
      const ownerPrefsLoadedFromDisk = await this.loadOwnerPrefsFromDisk();
      if (ownerPrefsLoadedFromDisk) {
        await this.saveOwnerPrefsToDatabase();
      }
    } else if (ownerPrefsLoadedFromDb && this.jsonMirrorEnabled) {
      await this.saveOwnerPrefsToDisk();
    }
    const loadedFromFixed = await this.loadFixedConfigsFromDisk();
    await this.loadExtraConfigs();
    if (!loadedFromFixed) {
      const loadedFromDb = await this.loadConfigsFromDatabase();
      if (!loadedFromDb) {
        const loadedFromDisk = await this.loadConfigsFromDisk();
        if (loadedFromDisk) {
          try {
            await this.getDatabase();
            await this.saveConfigsToDatabase();
          } catch (error) {
            this.emitWarn(`TempVoiceManager: nem sikerült adatbázisba menteni a betöltött fájlos konfigurációt (${error?.message ?? error}).`);
          }
        }
      } else if (this.jsonMirrorEnabled) {
        await this.saveConfigsToDisk();
      }
    }
    if (!this.loadedFromStorage && this.configs.size) {
      await this.persistConfigs();
      this.loadedFromStorage = true;
    }
    this.initialized = true;
    await this.refreshAllGuilds();
    await this.pruneInvalidConfigs();
    await this.restoreRooms();
    this.checkVipLobbies();
    this.startBackgroundSweep();
  }

  // A futás közben felvett szobák betöltése (lásd EXTRA_CONFIGS_KEY). Hiba esetén a fix szobák akkor is működnek.
  async loadExtraConfigs() {
    try {
      const stored = await getJsonState(EXTRA_CONFIGS_KEY);
      for (const entry of Array.isArray(stored?.lobbies) ? stored.lobbies : []) {
        if (entry?.lobbyChannelId) this.setConfig(entry);
      }
    } catch (error) {
      this.emitWarn(`TempVoiceManager: a futás közben felvett szobák betöltése sikertelen (${error?.message ?? error}).`);
    }
  }

  // Új „létrehozás” szoba felvétele futás közben (azonnal működik, és újraindítás után is megmarad).
  async addExtraLobby(config) {
    const created = this.setConfig(config);
    const stored = await getJsonState(EXTRA_CONFIGS_KEY).catch(() => null);
    const lobbies = (Array.isArray(stored?.lobbies) ? stored.lobbies : []).filter((entry) => entry?.lobbyChannelId !== config.lobbyChannelId);
    lobbies.push({
      lobbyChannelId: created.lobbyChannelId,
      guildId: created.guildId,
      categoryId: created.categoryId,
      allowCustomization: Boolean(created.allowCustomization),
      namePrefix: created.namePrefix,
      userLimit: created.userLimit,
      cooldownMs: created.cooldownMs,
      lobbyTimeoutMs: created.lobbyTimeoutMs,
    });
    await setJsonState(EXTRA_CONFIGS_KEY, { lobbies });
    return created;
  }

  // Futás közben felvett „létrehozás” szoba törlése (pl. a Roham-beállítás kettőzött szobája, 2026-11-30).
  async removeExtraLobby(lobbyChannelId) {
    const id = String(lobbyChannelId);
    const stored = await getJsonState(EXTRA_CONFIGS_KEY).catch(() => null);
    const lobbies = Array.isArray(stored?.lobbies) ? stored.lobbies : [];
    const remaining = lobbies.filter((entry) => String(entry?.lobbyChannelId) !== id);
    if (remaining.length === lobbies.length) return false;
    this.configs.delete(id);
    await setJsonState(EXTRA_CONFIGS_KEY, { lobbies: remaining });
    return true;
  }

  async refreshAllGuilds() {
    await this.ensureGuildCache();
    for (const config of this.configs.values()) {
      const guild = await this.resolveGuild(config);
      if (!guild) {
        continue;
      }
      await this.ensureGuildChannelsCached(guild, { force: true });
      if (!config.categoryId) {
        await this.fetchLobbyChannel(guild, config);
      }
      this.syncActiveChannels(guild, config);
    }
  }

  async ensureGuildCache() {
    if (!this.client.guilds.cache.size) {
      await this.client.guilds.fetch().catch(() => null);
    }
    return this.client.guilds.cache;
  }

  async resolveGuild(config) {
    if (config.guildId) {
      let cached = this.client.guilds.cache.get(config.guildId);
      if (!cached) {
        cached = await this.client.guilds.fetch(config.guildId).catch(() => null);
      }
      if (cached) {
        return cached;
      }
    }

    await this.ensureGuildCache();
    for (const guild of this.client.guilds.cache.values()) {
      if (guild.channels.cache.has(config.lobbyChannelId)) {
        config.guildId = guild.id;
        return guild;
      }
    }
    return null;
  }

  async ensureGuildChannelsCached(guild, { force = false } = {}) {
    if (!guild?.id || !guild.channels?.fetch) {
      return null;
    }

    const ttl = this.channelFetchTtlMs ?? CHANNEL_FETCH_TTL_MS;
    if (ttl <= 0 && !force) {
      return guild.channels.cache;
    }

    const now = Date.now();
    const state = this.guildChannelFetchState.get(guild.id);
    if (state?.pending) {
      await state.pending;
      return guild.channels.cache;
    }

    if (!force && state && now - state.fetchedAt < ttl) {
      return guild.channels.cache;
    }

    const pending = guild.channels.fetch()
      .then((channels) => {
        this.guildChannelFetchState.set(guild.id, {
          fetchedAt: Date.now(),
          pending: null,
        });
        return channels;
      })
      .catch(() => {
        this.guildChannelFetchState.set(guild.id, {
          fetchedAt: Date.now(),
          pending: null,
        });
        return guild.channels.cache;
      });

    this.guildChannelFetchState.set(guild.id, {
      fetchedAt: state?.fetchedAt ?? 0,
      pending,
    });

    await pending;
    return guild.channels.cache;
  }

  syncActiveChannels(guild, config) {
    for (const [channelId, info] of this.activeChannels.entries()) {
      if (info.guildId === guild.id && info.lobbyChannelId === config.lobbyChannelId
        && !guild.channels.cache.has(channelId)) {
        this.activeChannels.delete(channelId);
        this.channelState.delete(channelId);
      }
    }

    for (const channel of guild.channels.cache.values()) {
      if (this.shouldTrackChannel(channel, config)) {
        const number = this.extractChannelNumber(channel.name, config);
        if (!Number.isInteger(number)) {
          continue;
        }
        this.activeChannels.set(channel.id, {
          guildId: guild.id,
          lobbyChannelId: config.lobbyChannelId,
          number,
        });
        this.updateChannelStateSnapshot(channel, { reason: 'sync' });
      }
    }
  }

  async updateSettings(partial = {}) {
    const config = this.setConfig(partial);
    if (!config) {
      return null;
    }

    const shouldPersist = this.initialized || partial.forcePersist;
    const needsRescan = Boolean(
      Object.prototype.hasOwnProperty.call(partial, 'lobbyChannelId')
        || Object.prototype.hasOwnProperty.call(partial, 'categoryId')
        || Object.prototype.hasOwnProperty.call(partial, 'namePrefix')
        || Object.prototype.hasOwnProperty.call(partial, 'userLimit'),
    );

    if (Object.prototype.hasOwnProperty.call(partial, 'lobbyTimeoutMs')) {
      this.clearAllLobbyTimeouts();
    }

    if (needsRescan && this.initialized) {
      await this.refreshAllGuilds();
    }

    if (shouldPersist) {
      await this.persistConfigs();
    }
    if (shouldPersist && !this.backgroundSweepHandle && this.configs.size) {
      this.startBackgroundSweep();
    }

    return config;
  }

  async handleVoiceStateUpdate(oldState, newState) {
    const member = newState.member ?? oldState.member;
    if (!member || member.user.bot) {
      return;
    }

    const guild = member.guild;
    if (!guild || !this.configs.size) {
      return;
    }

    const sameChannel = oldState.channelId && oldState.channelId === newState.channelId;
    const oldChannel = oldState.channel;
    const newChannel = newState.channel;

    if (sameChannel) {
      if (newChannel && this.isManagedChannel(newChannel)) {
        this.updateChannelStateSnapshot(newChannel, {
          reason: 'voiceStateUpdate:update',
          memberId: member.id,
        });
      }
      return;
    }

    if (newChannel && this.isManagedChannel(newChannel)) {
      this.clearScheduledChannelCleanup(newChannel.id);
      this.noteHeldRoomJoin(newChannel.id);
      this.updateChannelStateSnapshot(newChannel, {
        reason: 'voiceStateUpdate:join',
        memberId: member.id,
      });
    }

    if (oldChannel && this.isManagedChannel(oldChannel)) {
      this.updateChannelStateSnapshot(oldChannel, {
        reason: 'voiceStateUpdate:leave',
        memberId: member.id,
      });
      this.handleOwnerLeft(oldChannel, member.id).catch((error) => {
        this.emitWarn(`TempVoiceManager: a tulajdonjog továbbadása sikertelen ${oldChannel.id}: ${error?.message ?? error}`);
      });
      this.renewHold(oldChannel);
      this.scheduleChannelCleanup(oldChannel, {
        reason: 'voiceStateUpdate:leave',
      });
    }

    const newLobbyConfig = this.getConfigByLobbyId(newState.channelId);
    if (newLobbyConfig) {
      this.startLobbyTimeout(newState.member ?? member, newLobbyConfig);
      // Locked per lobby (not per guild): different lobbies' creates/deletes must never
      // queue behind each other, only joins to the SAME lobby need to serialize (for safe
      // channel-number reservation and safe reuse-vs-cleanup ordering).
      await this.queueGuildTask(`${guild.id}:${newLobbyConfig.lobbyChannelId}`, () => this.handleLobbyJoin(member, newLobbyConfig));
      return;
    }

    const oldLobbyConfig = this.getConfigByLobbyId(oldState.channelId);
    if (oldLobbyConfig) {
      this.clearLobbyTimeout(member.id);
    }
  }

  async handleChannelDelete(channel) {
    if (!channel) {
      return;
    }

    if (this.logChannelId && channel.id === this.logChannelId) {
      this.logChannelCache = null;
      this.logChannelFetchPromise = null;
    }

    if (channel.type !== ChannelType.GuildVoice) {
      return;
    }
    this.forgetChannel(channel.id);
    this.deletingChannels.delete(channel.id);
  }

  // Removes every trace of a channel from in-memory tracking. Centralized here so no
  // teardown path can forget one of the maps (channelOwners previously leaked forever
  // because several call sites cleaned up activeChannels/channelState but not it).
  forgetChannel(channelId) {
    if (!channelId) {
      return;
    }
    this.activeChannels.delete(channelId);
    this.channelState.delete(channelId);
    this.channelOwners.delete(channelId);
    this.clearScheduledChannelCleanup(channelId);
    if (this.rooms.delete(channelId)) {
      this.scheduleRoomsSave();
    }
  }

  // Lock key for a channel's create/reuse/cleanup task: scoped to its lobby (not the whole
  // guild) so unrelated lobbies never queue behind each other.
  buildChannelLockKey(channel) {
    const guildId = channel?.guild?.id ?? channel?.guildId ?? null;
    if (!guildId) {
      return null;
    }
    const tracked = this.activeChannels.get(channel.id) ?? this.channelState.get(channel.id);
    const lobbyChannelId = tracked?.lobbyChannelId ?? this.getConfigByManagedChannel(channel)?.lobbyChannelId ?? null;
    return lobbyChannelId ? `${guildId}:${lobbyChannelId}` : guildId;
  }

  clearScheduledChannelCleanup(channelId) {
    if (!channelId) {
      return;
    }

    const timer = this.channelCleanupTimers.get(channelId);
    if (!timer) {
      return;
    }

    clearTimeout(timer);
    this.channelCleanupTimers.delete(channelId);
  }

  scheduleChannelCleanup(channel, { delayMs = this.emptyChannelCleanupDelayMs, reason = 'scheduled-cleanup' } = {}) {
    if (!channel?.id || !this.isManagedChannel(channel) || this.deletingChannels.has(channel.id)) {
      return;
    }

    const cleanupDelayMs = normalizeMs(delayMs, this.emptyChannelCleanupDelayMs);
    this.clearScheduledChannelCleanup(channel.id);

    const timer = setTimeout(() => {
      this.channelCleanupTimers.delete(channel.id);

      const liveChannel = this.client.channels.cache.get(channel.id) ?? channel;
      if (!liveChannel || liveChannel.type !== ChannelType.GuildVoice) {
        this.forgetChannel(channel.id);
        return;
      }

      this.queueGuildTask(
        this.buildChannelLockKey(liveChannel),
        () => this.cleanupChannel(liveChannel, { reason }),
      ).catch((error) => {
        this.emitWarn(`TempVoiceManager: ütemezett cleanup hiba ${channel.id}: ${error?.message ?? 'ismeretlen hiba'}`);
      });
    }, Math.max(0, cleanupDelayMs));

    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    this.channelCleanupTimers.set(channel.id, timer);
  }

  async handleLobbyJoin(member, config) {
    if (!member?.voice || member.user.bot) {
      return;
    }

    if (member.voice.channelId !== config.lobbyChannelId) {
      return;
    }

    const guild = member.guild;
    if (!guild) {
      return;
    }

    // VIP-lobbi: csak VIP-rangú tag (vagy admin) nyithat szobát, a Discord-jogoktól függetlenül.
    const isVip = this.isVipConfig(config);
    if (isVip && !vip.mayUseVip(member, this.vipRoleIds)) {
      await this.denyVipLobby(member, config);
      return;
    }

    if (!(await this.consumeCooldown(member, config))) {
      return;
    }

    // A VIP-szoba mindig újonnan nyílik (egy kiürült szobán az előző tulajdonos beállításai maradnának).
    const reusable = isVip ? null : await this.findReusableChannel(guild, config);
    if (reusable) {
      this.setChannelOwner(reusable.id, member.id);
      this.trackRoom(reusable, config, { ownerId: member.id, number: this.extractChannelNumber(reusable.name, config) });
      this.updateChannelStateSnapshot(reusable, {
        reason: 'reuse',
        memberId: member.id,
        ownerId: member.id,
      });
      const moved = await this.moveMemberToChannel(member, reusable);
      if (moved) {
        // Fire-and-forget: the member is already moved in, so the log write and prefs
        // replay must not delay this lobby's task queue for the next join/cleanup.
        this.logStructuredEvent('temp_voice_reused', {
          guildId: guild.id,
          userId: member.id,
          channelId: reusable.id,
          metadata: {
            ownerId: member.id,
            lobbyChannelId: config.lobbyChannelId,
            channelName: reusable.name ?? null,
            userLimit: reusable.userLimit ?? config.userLimit ?? null,
          },
        }).catch(() => {});
      }
      return;
    }

    const categoryId = await this.resolveCategoryId(guild, config);
    const number = await this.computeNextChannelNumber(guild, config);
    if (!number) {
      return;
    }

    // A VIP-tulajdonos mentett beállításai (név, létszám, zárás, rejtés, listák) már a létrehozáskor érvényesek.
    const prefs = isVip ? vip.normalizePrefs(this.getOwnerPrefs(member.id), { ownerId: member.id, everyoneId: guild.id }) : null;
    const preferredName = prefs?.name ?? null;
    const preferredLimit = Number.isInteger(prefs?.userLimit) ? normalizeLimit(prefs.userLimit, config.userLimit) : null;
    const room = this.newRoomState(config, { guildId: guild.id, ownerId: member.id, number, prefs });

    const pendingSet = this.getPendingSet(config.lobbyChannelId);
    pendingSet.add(number);

    const creationStartedAt = process.hrtime.bigint();
    try {
      const name = preferredName ?? `${config.namePrefix} ${number}`;
      const bitrate = this.resolveBitrate(guild);
      const createOptions = {
        name,
        type: ChannelType.GuildVoice,
        parent: categoryId ?? undefined,
        userLimit: preferredLimit ?? config.userLimit,
        bitrate,
        reason: `Ideiglenes hangszoba létrehozása ${member.displayName ?? member.user.tag} számára`,
      };
      if (isVip) {
        createOptions.permissionOverwrites = this.roomOverwrites(guild, categoryId, room);
      }
      let channel;
      try {
        channel = await guild.channels.create(createOptions);
      } catch (error) {
        if (!isVip || (!room.permitted.length && !room.rejected.length)) throw error;
        // Egy azóta kilépett tag a listán elronthatja a jogokat: a listák nélkül újrapróbálja.
        this.emitWarn(`TempVoiceManager: a VIP-szoba a mentett listákkal nem jött létre (${error?.message ?? error}), listák nélkül újra.`);
        room.permitted = [];
        room.rejected = [];
        createOptions.permissionOverwrites = this.roomOverwrites(guild, categoryId, room);
        channel = await guild.channels.create(createOptions);
      }

      this.trackOperationDuration('create', creationStartedAt, {
        status: 'success',
        guildId: guild.id,
        channelId: channel.id,
        memberId: member.id,
      });

      this.activeChannels.set(channel.id, {
        guildId: guild.id,
        lobbyChannelId: config.lobbyChannelId,
        number,
      });
      this.updateChannelStateSnapshot(channel, {
        reason: 'create',
        memberId: member.id,
        createdAt: Date.now(),
        ownerId: member.id,
      });
      this.trackRoom(channel, config, room);
      const moved = await this.moveMemberToChannel(member, channel);
      this.setChannelOwner(channel.id, member.id);
      if (moved) {
        // Fire-and-forget for the same reason as the reuse path above.
        this.logStructuredEvent('temp_voice_created', {
          guildId: guild.id,
          userId: member.id,
          channelId: channel.id,
          metadata: {
            ownerId: member.id,
            lobbyChannelId: config.lobbyChannelId,
            channelName: channel.name ?? null,
            userLimit: channel.userLimit ?? config.userLimit ?? null,
          },
        }).catch(() => {});
      }
      if (isVip) {
        this.sendControlPanel(member, channel).catch(() => {});
      }
    } catch (error) {
      const errorCode = this.extractErrorCode(error);
      this.trackOperationDuration('create', creationStartedAt, {
        status: 'error',
        guildId: guild.id,
        memberId: member.id,
        errorCode,
      });
      this.emitWarn(
        `TempVoiceManager: nem sikerült létrehozni a szobát (felhasználó: ${member.id}, szerver: ${guild.id}, hiba: ${errorCode ?? error.message}).`,
      );
    } finally {
      pendingSet.delete(number);
      if (pendingSet.size === 0) {
        this.pendingNumbers.delete(config.lobbyChannelId);
      }
      this.collectRuntimeStats();
    }
  }

  // --- Gombbal nyitott csapatszobák (lfgPanels.js, 2026-12-26) ---
  // Ugyanazok a „Csapat N” szobák, mint amiket a „létrehozás” szoba nyit, csak a tagnak nem kell hozzá hangcsatornában ülnie.
  // Mivel üresen nyílnak, egy ideig „fenntartottak”: addig üresen sem törlődnek, és másnak sem adja oda őket a bot. A
  // fenntartás a szobák nyilvántartásában van, így az újraindítást is túléli.

  // A kategória csapatszobáit nyitó „létrehozás” szoba azonosítója (a VIP-é nem), vagy null.
  teamLobbyOf(categoryId) {
    if (!categoryId) return null;
    for (const config of this.configs.values()) {
      if (!this.isVipConfig(config) && this.getExpectedParentId(config) === categoryId) return config.lobbyChannelId;
    }
    return null;
  }

  isRoomHeld(channelId) {
    return Number(this.rooms.get(channelId)?.holdUntil ?? 0) > Date.now();
  }

  isTeamRoomOf(channelId, ownerId) {
    const room = this.rooms.get(channelId);
    return Boolean(room?.team && room.ownerId === ownerId);
  }

  // A tag saját, gombbal nyitott szobája ebben a kategóriában, ha még várják (fenntartott), vagy épp benne ül; különben null.
  teamRoomOf(guild, categoryId, ownerId) {
    const lobbyId = this.teamLobbyOf(categoryId);
    if (!lobbyId) return null;
    for (const room of this.rooms.values()) {
      if (room.lobbyChannelId !== lobbyId || !this.isTeamRoomOf(room.channelId, ownerId)) continue;
      const channel = guild.channels.cache.get(room.channelId);
      if (!channel || this.deletingChannels.has(channel.id)) continue;
      if (this.isRoomHeld(channel.id) || channel.members?.has?.(ownerId)) return channel;
    }
    return null;
  }

  isRejectedFrom(channelId, userId) {
    return this.rooms.get(channelId)?.rejected?.includes(userId) === true;
  }

  // A keresésre jelentkezettek: zárt szobába is beléphetnek. A Discord-jogokat csak zárt szobánál kell átírni.
  async setRoomGuests(channelId, ids) {
    const room = this.rooms.get(channelId);
    if (!room?.team) return;
    const guests = [...new Set(ids)].filter((id) => id !== room.ownerId);
    if (JSON.stringify(guests) === JSON.stringify(room.guests ?? [])) return;
    room.guests = guests;
    this.scheduleRoomsSave();
    const channel = this.client.channels.cache.get(channelId);
    if (!room.locked || !channel) return;
    await this.applyRoomPermissions(channel, room, 'Csapatszoba: a jelentkezők belépési joga').catch((error) => {
      this.emitWarn(`TempVoiceManager: a jelentkezők belépési joga nem állítható be ${channelId}: ${error?.message ?? error}`);
    });
  }

  // `holdKey`: ki tartja fenn (egy keresés vagy egy tag); más nem oldhatja fel. `sticky`: nem csak az első belépőt várja,
  // hanem kiürülés után is ennyi ideig marad (renewHold). A törlés a fenntartás lejártakor, percre pontosan fut.
  // Visszaad: igaz, ha a szoba a hívóé.
  holdRoom(channelId, { holdMs, holdKey, sticky = false }) {
    const room = this.rooms.get(channelId);
    if (!room || (this.isRoomHeld(channelId) && room.holdKey !== holdKey)) return false;
    Object.assign(room, { holdUntil: Date.now() + holdMs, holdMs, holdKey, holdSticky: sticky });
    this.scheduleRoomsSave();
    const channel = this.client.channels.cache.get(channelId);
    if (channel) this.scheduleChannelCleanup(channel, { delayMs: holdMs + HOLD_MARGIN_MS, reason: 'hold-expired' });
    return true;
  }

  renewHold(channel) {
    const room = this.rooms.get(channel?.id);
    if (room?.holdSticky && room.holdKey && room.holdMs > 0 && this.countHumanMembers(channel) === 0) {
      room.holdUntil = Date.now() + room.holdMs;
      this.scheduleRoomsSave();
    }
  }

  // A fenntartás vége: ha a szoba üres, a szokásos módon törlődik.
  releaseRoom(channelId, holdKey) {
    const room = this.rooms.get(channelId);
    if (!room?.holdUntil || room.holdKey !== holdKey) return;
    Object.assign(room, { holdUntil: null, holdKey: null, holdSticky: false });
    this.scheduleRoomsSave();
    const channel = this.client.channels.cache.get(channelId);
    if (channel && this.countHumanMembers(channel) === 0) this.scheduleChannelCleanup(channel, { reason: 'hold-released' });
  }

  noteHeldRoomJoin(channelId) {
    const room = this.rooms.get(channelId);
    if (room?.holdUntil && !room.holdSticky) this.releaseRoom(channelId, room.holdKey);
  }

  // Csapatszoba nyitása a kategóriában. Visszaad: a szoba, vagy null (nincs ilyen „létrehozás” szoba, vagy a létrehozás sikertelen).
  async openTeamRoom(guild, categoryId, { ownerId, holdMs, holdKey, sticky = false }) {
    const config = this.getConfigByLobbyId(this.teamLobbyOf(categoryId));
    if (!guild || !config) return null;
    return this.queueGuildTask(`${guild.id}:${config.lobbyChannelId}`, async () => {
      // Akinek már van saját szobája itt (várja, vagy benne ül), az azt viszi tovább, a beállításaival együtt.
      const own = this.teamRoomOf(guild, categoryId, ownerId);
      if (own) {
        this.rooms.get(own.id).holdUntil = null;
        this.holdRoom(own.id, { holdMs, holdKey, sticky });
        return own;
      }
      const number = await this.computeNextChannelNumber(guild, config);
      if (!number) return null;
      const startedAt = process.hrtime.bigint();
      const pending = this.getPendingSet(config.lobbyChannelId);
      pending.add(number);
      let channel;
      try {
        channel = await guild.channels.create({
          name: `${config.namePrefix} ${number}`,
          type: ChannelType.GuildVoice,
          parent: categoryId,
          userLimit: config.userLimit,
          bitrate: this.resolveBitrate(guild),
          reason: 'Csapatszoba nyitása a csapatkereső gombjával',
        });
      } catch (error) {
        this.emitWarn(`TempVoiceManager: a gombbal kért szoba nem jött létre (${error?.message ?? error}).`);
        return null;
      } finally {
        pending.delete(number);
        if (pending.size === 0) this.pendingNumbers.delete(config.lobbyChannelId);
      }
      this.trackOperationDuration('create', startedAt, { status: 'success', guildId: guild.id, channelId: channel.id, memberId: ownerId });
      this.activeChannels.set(channel.id, { guildId: guild.id, lobbyChannelId: config.lobbyChannelId, number });
      this.updateChannelStateSnapshot(channel, { reason: 'create', memberId: ownerId, ownerId, createdAt: Date.now() });
      this.trackRoom(channel, config, { ownerId, number, team: true });
      this.setChannelOwner(channel.id, ownerId);
      this.holdRoom(channel.id, { holdMs, holdKey, sticky });
      this.sendControlPanel(null, channel, { ping: false }).catch(() => {});
      this.logStructuredEvent('temp_voice_created', {
        guildId: guild.id,
        userId: ownerId,
        channelId: channel.id,
        metadata: { ownerId, lobbyChannelId: config.lobbyChannelId, channelName: channel.name ?? null, userLimit: channel.userLimit ?? config.userLimit ?? null },
      }).catch(() => {});
      return channel;
    });
  }

  resolveBitrate(guild) {
    return clampBitrate(guild?.maximumBitrate ?? 64000);
  }

  getPendingSet(lobbyChannelId) {
    let set = this.pendingNumbers.get(lobbyChannelId);
    if (!set) {
      set = new Set();
      this.pendingNumbers.set(lobbyChannelId, set);
    }
    return set;
  }

  async resolveCategoryId(guild, config) {
    if (config.categoryId) {
      return config.categoryId;
    }

    const lobby = await this.fetchLobbyChannel(guild, config);
    return lobby?.parentId ?? null;
  }

  async fetchLobbyChannel(guild, config) {
    if (!guild || !config.lobbyChannelId) {
      return null;
    }

    let channel = guild.channels.cache.get(config.lobbyChannelId);
    if (!channel) {
      channel = await guild.channels.fetch(config.lobbyChannelId).catch(() => null);
    }
    if (!channel || !channel.isVoiceBased()) {
      return null;
    }
    if (!config.guildId) {
      config.guildId = guild.id;
    }
    this.lobbyParentCache.set(config.lobbyChannelId, channel.parentId ?? null);
    return channel;
  }

  async computeNextChannelNumber(guild, config) {
    await this.ensureGuildChannelsCached(guild);
    if (!config.categoryId && !this.lobbyParentCache.has(config.lobbyChannelId)) {
      await this.fetchLobbyChannel(guild, config);
    }
    const used = new Set();

    for (const info of this.activeChannels.values()) {
      if (info.guildId === guild.id && info.lobbyChannelId === config.lobbyChannelId && Number.isInteger(info.number)) {
        used.add(info.number);
      }
    }

    const pending = this.pendingNumbers.get(config.lobbyChannelId);
    if (pending) {
      for (const value of pending) {
        used.add(value);
      }
    }

    for (const channel of guild.channels.cache.values()) {
      if (this.shouldTrackChannel(channel, config)) {
        const number = this.extractChannelNumber(channel.name, config);
        if (Number.isInteger(number)) {
          used.add(number);
        }
      }
    }

    let candidate = 1;
    while (used.has(candidate)) {
      candidate += 1;
    }
    return candidate;
  }

  extractChannelNumber(name, config) {
    const matcher = config?.nameMatcher ?? this.buildNameMatcher(this.defaultSettings.namePrefix);
    if (typeof name !== 'string') {
      return null;
    }
    const match = name.match(matcher);
    if (!match) {
      return null;
    }
    const value = Number.parseInt(match[1], 10);
    return Number.isFinite(value) ? value : null;
  }

  shouldTrackChannel(channel, config) {
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      return false;
    }

    if (!config) {
      return false;
    }

    const expectedParentId = this.getExpectedParentId(config);
    if (expectedParentId === undefined) {
      // Category not resolved yet (e.g. right after a restart, before refreshAllGuilds
      // finishes) - fail closed instead of matching by name alone, so an unrelated
      // channel that happens to match the naming pattern never gets misclassified as ours.
      return false;
    }
    if (channel.parentId !== expectedParentId) {
      return false;
    }

    if (channel.id === config.lobbyChannelId) {
      return false;
    }

    return Boolean(this.extractChannelNumber(channel.name, config));
  }

  getExpectedParentId(config) {
    if (config.categoryId) {
      return config.categoryId;
    }
    if (!config.lobbyChannelId) {
      return undefined;
    }
    if (!this.lobbyParentCache.has(config.lobbyChannelId)) {
      return undefined;
    }
    return this.lobbyParentCache.get(config.lobbyChannelId);
  }

  isManagedChannel(channel) {
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      return false;
    }

    if (this.activeChannels.has(channel.id)) {
      return true;
    }

    for (const config of this.configs.values()) {
      if (this.shouldTrackChannel(channel, config)) {
        return true;
      }
    }
    return false;
  }

  async cleanupChannel(channel, { reason = 'cleanup-check' } = {}) {
    if (!channel?.id) {
      return;
    }

    this.clearScheduledChannelCleanup(channel.id);

    if (!this.isManagedChannel(channel)) {
      return;
    }

    if (this.deletingChannels.has(channel.id)) {
      return;
    }

    this.updateChannelStateSnapshot(channel, {
      reason,
    });

    const humanMembers = this.countHumanMembers(channel);
    if (humanMembers > 0) {
      return;
    }
    // Gombbal nyitott, még várt szoba (holdRoom): az idő lejártakor ellenőrzi újra.
    if (this.isRoomHeld(channel.id)) {
      this.scheduleChannelCleanup(channel, { delayMs: this.rooms.get(channel.id).holdUntil - Date.now() + HOLD_MARGIN_MS, reason: 'hold-expired' });
      return;
    }

    // Reserve the channel synchronously (no await between the guard check above and this
    // line) so a concurrent cleanup call for the same channel can never pass the guard too.
    this.deletingChannels.add(channel.id);

    const trackedInfo = this.channelState.get(channel.id) ?? this.activeChannels.get(channel.id);
    const closePayload = {
      guildId: channel.guild?.id ?? trackedInfo?.guildId ?? null,
      userId: trackedInfo?.ownerId ?? this.getChannelOwner(channel.id) ?? null,
      channelId: channel.id,
      metadata: {
        ownerId: trackedInfo?.ownerId ?? this.getChannelOwner(channel.id) ?? null,
        lobbyChannelId: trackedInfo?.lobbyChannelId ?? null,
        channelName: channel.name ?? null,
        userLimit: channel.userLimit ?? null,
        lifetimeMs: Number.isFinite(trackedInfo?.createdAt) ? Math.max(0, Date.now() - trackedInfo.createdAt) : null,
      },
    };
    const deleteStartedAt = process.hrtime.bigint();
    try {
      await channel.delete('Ideiglenes hangszoba kiürült.');
      this.trackOperationDuration('delete', deleteStartedAt, {
        status: 'success',
        channelId: channel.id,
        guildId: channel.guild?.id ?? trackedInfo?.guildId ?? null,
      });
      // A napló háttérben megy, nem késlelteti a törlést. (A VIP-beállítások minden változáskor mentődnek, nem itt.)
      this.logStructuredEvent('temp_voice_closed', closePayload).catch(() => {});
      this.forgetChannel(channel.id);
    } catch (error) {
      const errorCode = this.extractErrorCode(error);
      this.trackOperationDuration('delete', deleteStartedAt, {
        status: 'error',
        channelId: channel.id,
        guildId: channel.guild?.id ?? trackedInfo?.guildId ?? null,
        errorCode,
      });
      if (errorCode === 10003 || errorCode === 404) {
        this.forgetChannel(channel.id);
        return;
      }
      this.emitWarn(`TempVoiceManager: nem sikerült törölni a szobát ${channel.id}: ${error.message}`);
    } finally {
      this.deletingChannels.delete(channel.id);
      this.collectRuntimeStats();
    }
  }

  async queueGuildTask(guildId, task) {
    if (!guildId) {
      return task();
    }

    const previous = this.guildLocks.get(guildId) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(() => task());

    const tracked = next.finally(() => {
      if (this.guildLocks.get(guildId) === tracked) {
        this.guildLocks.delete(guildId);
      }
    });
    this.guildLocks.set(guildId, tracked);

    return next;
  }

  async findReusableChannel(guild, config) {
    await this.ensureGuildChannelsCached(guild);
    if (!config.categoryId && !this.lobbyParentCache.has(config.lobbyChannelId)) {
      await this.fetchLobbyChannel(guild, config);
    }
    const candidates = [];

    for (const channel of guild.channels.cache.values()) {
      if (!this.shouldTrackChannel(channel, config)) {
        continue;
      }
      const number = this.extractChannelNumber(channel.name, config);
      if (!Number.isInteger(number)) {
        continue;
      }
      // A gombbal nyitott szobán az előző gazda beállításai maradhatnak (zárás, kirúgottak): nem kapja meg más.
      if (this.deletingChannels.has(channel.id) || this.rooms.get(channel.id)?.team) {
        continue;
      }
      const humanMembers = channel.members.filter((member) => !member.user.bot).size;
      if (humanMembers === 0) {
        candidates.push({ channel, number });
      }
    }

    if (!candidates.length) {
      return null;
    }

    candidates.sort((a, b) => a.number - b.number);
    return candidates[0].channel;
  }

  async moveMemberToChannel(member, channel) {
    if (!member?.voice || !channel) {
      return false;
    }

    const config = this.getConfigByManagedChannel(channel);
    const number = config ? this.extractChannelNumber(channel.name, config) : null;
    if (Number.isInteger(number) && config) {
      this.activeChannels.set(channel.id, {
        guildId: channel.guildId,
        lobbyChannelId: config.lobbyChannelId,
        number,
      });
    }

    const moved = await member.voice.setChannel(channel).then(() => true).catch((error) => {
      if (!isIgnorableMoveFailure(error)) {
        this.emitWarn(
          `TempVoiceManager: nem sikerült áthelyezni ${member.id} felhasználót a ${channel.id} szobába: ${error?.message ?? 'ismeretlen hiba'}`,
        );
      }
      return false;
    });
    if (!moved) {
      this.scheduleChannelCleanup(channel, {
        delayMs: 0,
        reason: 'move-failed',
      });
    } else {
      this.clearScheduledChannelCleanup(channel.id);
      this.clearLobbyTimeout(member.id);
      this.updateChannelStateSnapshot(channel, {
        reason: 'memberMove',
        memberId: member.id,
      });
    }
    return moved;
  }

  async consumeCooldown(member, config) {
    const guild = member.guild;
    if (!guild) {
      return false;
    }

    const cooldown = config.cooldownMs ?? 0;
    if (cooldown <= 0) {
      return true;
    }

    const now = Date.now();
    this.pruneMemberCooldowns(now);
    const cooldownKey = this.buildMemberCooldownKey(config, member.id);
    if (cooldownKey) {
      const lastMemberCreation = this.memberCooldowns.get(cooldownKey) ?? 0;
      const memberElapsed = now - lastMemberCreation;
      if (memberElapsed < cooldown) {
        this.notifyCooldown(member, cooldown - memberElapsed, 'member').catch(() => {});
        return false;
      }
    }

    // Guild-wide (not lobby-scoped) per-member key: without this, a member could bypass
    // their own cooldown entirely by cycling through the guild's other lobbies, flooding
    // guild.channels.create() far faster than intended and congesting every lobby's queue.
    const guildWideKey = member.id ? `guildwide:${guild.id}:${member.id}` : null;
    if (guildWideKey) {
      const lastAnywhereCreation = this.memberCooldowns.get(guildWideKey) ?? 0;
      const guildElapsed = now - lastAnywhereCreation;
      if (guildElapsed < cooldown) {
        this.notifyCooldown(member, cooldown - guildElapsed, 'member').catch(() => {});
        return false;
      }
    }

    const last = config.lastCreationAt ?? 0;
    const elapsed = now - last;
    if (elapsed < cooldown) {
      const remaining = cooldown - elapsed;
      this.notifyCooldown(member, remaining, 'global').catch(() => {});
      return false;
    }

    config.lastCreationAt = now;
    if (cooldownKey) {
      this.memberCooldowns.set(cooldownKey, now);
    }
    if (guildWideKey) {
      this.memberCooldowns.set(guildWideKey, now);
    }
    return true;
  }

  async notifyCooldown(member, remainingMs, scope = 'global') {
    const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
    const guild = member.guild ?? null;
    const iconIsAnimated = guild?.icon?.startsWith('a_') ?? false;
    const iconUrl = guild?.iconURL({
      extension: iconIsAnimated ? 'gif' : 'png',
      forceStatic: !iconIsAnimated,
      size: 256,
    }) ?? null;
    const embed = new EmbedBuilder()
      .setColor(scope === 'member' ? 0x5865f2 : 0xc27c0e)
      .setTitle(`⏳ Túl gyorsan próbáltál szobát létrehozni, kérlek, várj még ${seconds} másodpercet, mielőtt újra próbálkozol.`);
    if (iconUrl) {
      embed.setThumbnail(iconUrl);
    }
    try {
      await member.send({ embeds: [embed] });
    } catch (error) {
      if (!isIgnorableDirectMessageFailure(error)) {
        this.emitWarn(`TempVoiceManager: nem sikerült cooldown üzenetet küldeni ${member.id} felhasználónak: ${error.message}`);
      }
    }
  }

  buildMemberCooldownKey(config, memberId) {
    if (!memberId) {
      return null;
    }
    const lobbyId = typeof config === 'string' ? config : config?.lobbyChannelId;
    if (!lobbyId) {
      return null;
    }
    return `${lobbyId}:${memberId}`;
  }

  pruneMemberCooldowns(now = Date.now()) {
    for (const [key, timestamp] of this.memberCooldowns.entries()) {
      if (now - timestamp > this.cooldownRetentionMs) {
        this.memberCooldowns.delete(key);
      }
    }
  }

  startLobbyTimeout(member, config) {
    if (!member || (config?.lobbyTimeoutMs ?? 0) <= 0) {
      return;
    }

    const guild = member.guild;
    if (!guild) {
      return;
    }

    this.clearLobbyTimeout(member.id);

    const timeout = setTimeout(async () => {
      try {
        const fresh = await guild.members.fetch(member.id).catch(() => null);
        if (fresh?.voice?.channelId === config.lobbyChannelId) {
          await fresh.voice.disconnect('Túl sokáig volt a létrehozó szobában.');
        }
      } catch (error) {
        this.emitWarn(`TempVoiceManager: nem sikerült lecsatlakoztatni ${member.id} felhasználót a lobbyból: ${error.message}`);
      } finally {
        this.clearLobbyTimeout(member.id);
      }
    }, config.lobbyTimeoutMs);

    this.lobbyTimeouts.set(member.id, timeout);
  }

  clearLobbyTimeout(memberId) {
    if (!memberId) {
      return;
    }

    const timeout = this.lobbyTimeouts.get(memberId);
    if (timeout) {
      clearTimeout(timeout);
    }
    this.lobbyTimeouts.delete(memberId);
  }

  clearAllLobbyTimeouts() {
    for (const timeout of this.lobbyTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.lobbyTimeouts.clear();
  }

  startBackgroundSweep() {
    this.stopBackgroundSweep();
    if (!this.configs.size) {
      return;
    }
    const runner = async () => {
      if (this.backgroundSweepRunning) {
        return;
      }
      this.backgroundSweepRunning = true;
      try {
        await this.runBackgroundSweep();
      } catch (error) {
        this.emitWarn(`TempVoiceManager: háttérsöprés hiba: ${error.message}`);
      } finally {
        this.backgroundSweepRunning = false;
      }
    };
    runner();
    this.backgroundSweepHandle = setInterval(runner, this.healthCheckIntervalMs);
    if (typeof this.backgroundSweepHandle.unref === 'function') {
      this.backgroundSweepHandle.unref();
    }
  }

  stopBackgroundSweep() {
    if (this.backgroundSweepHandle) {
      clearInterval(this.backgroundSweepHandle);
      this.backgroundSweepHandle = null;
    }
    this.backgroundSweepRunning = false;
  }

  async runBackgroundSweep() {
    const trackedIds = new Set([...this.activeChannels.keys(), ...this.channelState.keys()]);
    let cleaned = 0;
    for (const channelId of trackedIds) {
      let channel = this.client.channels.cache.get(channelId);
      if (!channel) {
        channel = await this.client.channels.fetch(channelId).catch(() => null);
      }
      if (!channel || channel.type !== ChannelType.GuildVoice) {
        this.forgetChannel(channelId);
        continue;
      }
      this.updateChannelStateSnapshot(channel, { reason: 'background-sweep' });
      if (this.countHumanMembers(channel) === 0) {
        // Routed through the SAME per-lobby lock as the scheduled-cleanup timer and
        // creation, so a sweep tick can never race a reuse/creation for that lobby.
        await this.queueGuildTask(
          this.buildChannelLockKey(channel),
          () => this.cleanupChannel(channel, { reason: 'background-sweep' }),
        ).catch((error) => {
          this.emitWarn(`TempVoiceManager: háttérsöprés cleanup hiba ${channel.id}: ${error?.message ?? 'ismeretlen hiba'}`);
        });
        cleaned += 1;
      } else {
        this.clearScheduledChannelCleanup(channel.id);
      }
    }
    if (cleaned > 0) {
      this.emitDebug(`TempVoiceManager: háttérsöprés ${cleaned} üres szobát törölt.`);
    }
    this.pruneMemberCooldowns();
    this.collectRuntimeStats();
  }

  countHumanMembers(channel) {
    if (!channel?.members) {
      return 0;
    }
    try {
      return channel.members.filter((member) => !member.user.bot).size;
    } catch {
      let count = 0;
      for (const member of channel.members.values()) {
        if (!member.user?.bot) {
          count += 1;
        }
      }
      return count;
    }
  }

  setChannelOwner(channelId, ownerId) {
    if (!channelId || !ownerId) {
      return;
    }
    this.channelOwners.set(channelId, ownerId);
    const existing = this.channelState.get(channelId);
    if (existing) {
      existing.ownerId = ownerId;
      this.channelState.set(channelId, existing);
    }
    const room = this.rooms.get(channelId);
    if (room && room.ownerId !== ownerId) {
      room.ownerId = ownerId;
      this.scheduleRoomsSave();
    }
  }

  getChannelOwner(channelId) {
    if (!channelId) {
      return null;
    }
    const fromMap = this.channelOwners.get(channelId);
    if (fromMap) {
      return fromMap;
    }
    const state = this.channelState.get(channelId);
    return state?.ownerId ?? null;
  }

  canControlChannel(member, channel) {
    if (!member || !channel) {
      return false;
    }
    if (vip.isStaff(member)) {
      return true;
    }
    const ownerId = this.getChannelOwner(channel.id);
    if (ownerId !== member.id) {
      return false;
    }
    // VIP-szobát a tulajdonos is csak addig kezelhet, amíg VIP.
    const config = this.getConfigByManagedChannel(channel);
    return !this.isVipConfig(config) || vip.mayUseVip(member, this.vipRoleIds);
  }

  isCustomizationAllowed(target) {
    if (!target) {
      return false;
    }
    const config = target.lobbyChannelId ? target : this.getConfigByManagedChannel(target);
    return Boolean(config?.allowCustomization);
  }

  getOwnerPrefs(ownerId) {
    if (!ownerId) {
      return null;
    }
    return this.ownerPrefs.get(ownerId) ?? null;
  }

  async setOwnerPrefs(ownerId, prefs) {
    if (!ownerId || !prefs) {
      return;
    }
    this.ownerPrefs.set(ownerId, prefs);
    await this.persistOwnerPrefs(ownerId);
  }

  // --- VIP-szobák (tempVoiceVip.js) ---

  isVipConfig(config) {
    return Boolean(config?.allowCustomization);
  }

  newRoomState(config, { guildId = null, ownerId = null, number = null, prefs = null } = {}) {
    return {
      channelId: null,
      guildId,
      lobbyChannelId: config?.lobbyChannelId ?? null,
      number: Number.isInteger(number) ? number : null,
      ownerId,
      createdAt: Date.now(),
      vip: this.isVipConfig(config),
      // Gombbal nyitott csapatszoba (openTeamRoom): a gazdája a vezérlőpulton szabja meg, ki léphet be.
      team: false,
      guests: [],
      locked: Boolean(prefs?.locked),
      hidden: Boolean(prefs?.hidden),
      permitted: prefs?.permitted ? [...prefs.permitted] : [],
      rejected: prefs?.rejected ? [...prefs.rejected] : [],
      customName: Boolean(prefs?.name),
      userLimit: Number.isInteger(prefs?.userLimit) ? prefs.userLimit : null,
      panelMessageId: null,
    };
  }

  // A szoba felvétele a nyilvántartásba (újraindítás után is megmarad). `room` lehet kész állapot vagy részadat.
  trackRoom(channel, config, room = {}) {
    if (!channel?.id) {
      return null;
    }
    const existing = this.rooms.get(channel.id);
    const state = existing
      ? Object.assign(existing, Object.fromEntries(Object.entries(room).filter(([, value]) => value !== undefined)))
      : Object.assign(this.newRoomState(config, { guildId: channel.guild?.id ?? null }), room);
    state.channelId = channel.id;
    state.guildId = channel.guild?.id ?? state.guildId;
    state.lobbyChannelId = config?.lobbyChannelId ?? state.lobbyChannelId;
    this.rooms.set(channel.id, state);
    this.scheduleRoomsSave();
    return state;
  }

  scheduleRoomsSave() {
    if (this.roomsSaveTimer) {
      clearTimeout(this.roomsSaveTimer);
    }
    this.roomsSaveTimer = setTimeout(() => {
      this.roomsSaveTimer = null;
      this.flushRooms().catch(() => {});
    }, this.roomsSaveDelayMs);
    if (typeof this.roomsSaveTimer.unref === 'function') {
      this.roomsSaveTimer.unref();
    }
  }

  async flushRooms() {
    if (this.roomsSaveTimer) {
      clearTimeout(this.roomsSaveTimer);
      this.roomsSaveTimer = null;
    }
    const snapshot = [...this.rooms.values()].filter((room) => room.channelId).map((room) => ({ ...room }));
    this.roomsSaveChain = this.roomsSaveChain
      .then(() => setJsonState(ROOMS_STATE_KEY, { rooms: snapshot }))
      .catch((error) => {
        this.emitWarn(`TempVoiceManager: a szobák nyilvántartásának mentése sikertelen (${error?.message ?? error}).`);
      });
    return this.roomsSaveChain;
  }

  // Indításkor: a nyilvántartott, még létező szobák (az átnevezettek is) újra a bot kezelésébe kerülnek, a tulajdonosukkal;
  // az üresek hamarosan törlődnek, a már nem létezők kikerülnek.
  async restoreRooms() {
    let stored = null;
    try {
      stored = await getJsonState(ROOMS_STATE_KEY);
    } catch (error) {
      this.emitWarn(`TempVoiceManager: a szobák nyilvántartása nem olvasható (${error?.message ?? error}).`);
      return 0;
    }
    let restored = 0;
    for (const entry of Array.isArray(stored?.rooms) ? stored.rooms : []) {
      const config = this.getConfigByLobbyId(entry?.lobbyChannelId);
      const guild = entry?.guildId ? this.client.guilds?.cache?.get(entry.guildId) : null;
      const channel = guild?.channels?.cache?.get(entry?.channelId);
      if (!config || !channel || channel.type !== ChannelType.GuildVoice) {
        continue;
      }
      const expectedParentId = this.getExpectedParentId(config);
      if (expectedParentId !== undefined && channel.parentId !== expectedParentId) {
        continue;
      }
      const room = {
        ...this.newRoomState(config, { guildId: guild.id }),
        ...entry,
        vip: this.isVipConfig(config),
        permitted: vip.normalizePrefs({ permitted: entry.permitted }).permitted,
        rejected: vip.normalizePrefs({ rejected: entry.rejected }).rejected,
      };
      this.rooms.set(channel.id, room);
      this.activeChannels.set(channel.id, { guildId: guild.id, lobbyChannelId: config.lobbyChannelId, number: room.number });
      if (room.ownerId) {
        this.channelOwners.set(channel.id, room.ownerId);
      }
      this.updateChannelStateSnapshot(channel, { reason: 'restore', ownerId: room.ownerId ?? undefined, createdAt: room.createdAt });
      if (this.countHumanMembers(channel) === 0) {
        this.scheduleChannelCleanup(channel, { reason: 'restore-empty' });
      }
      restored += 1;
    }
    await this.flushRooms();
    return restored;
  }

  roomOverwrites(guild, categoryId, room) {
    const category = categoryId ? guild.channels.cache.get(categoryId) ?? null : null;
    return vip.computeOverwrites({
      guild,
      category,
      room,
      vipRoleIds: this.vipRoleIds,
      botId: guild.members?.me?.id ?? this.client.user?.id ?? null,
    });
  }

  async applyRoomPermissions(channel, room, reason) {
    const overwrites = this.roomOverwrites(channel.guild, channel.parentId ?? null, room);
    await channel.permissionOverwrites.set(overwrites, reason);
  }

  async saveRoomPrefs(channel, room) {
    if (!room?.vip || !room.ownerId) {
      return;
    }
    await this.setOwnerPrefs(room.ownerId, vip.prefsToStore(room, channel));
  }

  // Nem VIP tag a VIP-lobbiban: kikerül, privátban megtudja, miért (10 percenként legfeljebb egyszer), és naplózódik.
  async denyVipLobby(member, config) {
    this.clearLobbyTimeout(member.id);
    await member.voice?.disconnect?.('VIP szoba: nincs VIP-rangja')?.catch?.(() => {});
    const now = Date.now();
    if (now - (this.deniedDmAt.get(member.id) ?? 0) >= vip.DENY_DM_COOLDOWN_MS) {
      this.deniedDmAt.set(member.id, now);
      await member.send(vip.deniedDmText(member.guild?.name ?? 'CS2 HUN')).catch(() => {});
    }
    await this.client?.logManager?.log?.('voice', 'temp_voice_denied', {
      guildId: member.guild?.id ?? null,
      userId: member.id,
      channelId: config.lobbyChannelId,
      metadata: { lobbyChannelId: config.lobbyChannelId, reason: 'no_vip' },
    })?.catch?.(() => {});
  }

  // A vezérlőpult kiküldése a szoba csevegőjébe (az előzőt nem törli, de csak a legutóbbi frissül).
  async sendControlPanel(member, channel, { ping = true } = {}) {
    const room = this.rooms.get(channel?.id);
    if (!(room?.vip || room?.team) || typeof channel?.send !== 'function') {
      return null;
    }
    const message = await channel.send(vip.renderPanel(channel, room, { ping: ping && Boolean(member) })).catch(() => null);
    if (message?.id) {
      room.panelMessageId = message.id;
      this.scheduleRoomsSave();
    }
    return message;
  }

  async refreshPanel(channel) {
    const room = this.rooms.get(channel?.id);
    if (!(room?.vip || room?.team)) {
      return;
    }
    const message = room.panelMessageId ? await channel.messages?.fetch?.(room.panelMessageId).catch(() => null) : null;
    if (message?.edit) {
      const { flags, ...payload } = vip.renderPanel(channel, room);
      const ok = await message.edit(payload).then(() => true).catch(() => false);
      if (ok) {
        return;
      }
    }
    await this.sendControlPanel(null, channel, { ping: false });
  }

  async transferRoom(channel, newOwner, reason) {
    const room = this.rooms.get(channel.id);
    if (!room) {
      return false;
    }
    const previous = room.ownerId;
    room.ownerId = newOwner.id;
    this.setChannelOwner(channel.id, newOwner.id);
    const ok = await this.applyRoomPermissions(channel, room, reason).then(() => true).catch((error) => {
      this.emitWarn(`TempVoiceManager: a tulajdonjog átadásakor a jogok frissítése sikertelen ${channel.id}: ${error?.message ?? error}`);
      return false;
    });
    if (!ok) {
      room.ownerId = previous;
      this.setChannelOwner(channel.id, previous);
      return false;
    }
    this.scheduleRoomsSave();
    await channel.send?.({ content: `👑 <@${newOwner.id}> lett a szoba tulajdonosa.`, allowedMentions: { users: [newOwner.id] } }).catch(() => {});
    await this.refreshPanel(channel);
    return true;
  }

  // A szobában lévő első VIP (vagy admin), aki átveheti a tulajdonjogot.
  findSuccessor(channel, excludeId) {
    for (const candidate of channel.members?.values?.() ?? []) {
      if (candidate.id !== excludeId && !candidate.user?.bot && vip.mayUseVip(candidate, this.vipRoleIds)) {
        return candidate;
      }
    }
    return null;
  }

  // A tulajdonos kilépett a VIP-szobából, de mások maradtak: a szobában lévő VIP kapja meg.
  async handleOwnerLeft(channel, memberId) {
    const room = this.rooms.get(channel?.id);
    if (!room?.vip || room.ownerId !== memberId || this.countHumanMembers(channel) === 0) {
      return;
    }
    const successor = this.findSuccessor(channel, memberId);
    if (successor) {
      await this.transferRoom(channel, successor, 'VIP szoba: a tulajdonos kilépett');
    }
  }

  // A tag elvesztette a VIP-rangot: a szobája a benne lévő másik VIP-é lesz (ő maga már nem kezelheti).
  async handleMemberUpdate(oldMember, newMember) {
    if (!this.vipRoleIds.length || !newMember || newMember.user?.bot) {
      return;
    }
    const lost = vip.hasVipRole(oldMember, this.vipRoleIds) && !vip.mayUseVip(newMember, this.vipRoleIds);
    if (!lost) {
      return;
    }
    for (const room of this.rooms.values()) {
      if (!room.vip || room.ownerId !== newMember.id) {
        continue;
      }
      const channel = newMember.guild?.channels?.cache?.get(room.channelId);
      const successor = channel ? this.findSuccessor(channel, newMember.id) : null;
      if (successor) {
        await this.transferRoom(channel, successor, 'VIP szoba: a tulajdonos VIP-je lejárt');
      }
    }
  }

  // Indítási ellenőrzés: ha a VIP-lobbiba a Discord-jogok szerint bárki beléphet, figyelmeztet (a bot így is kiszűri).
  checkVipLobbies() {
    for (const config of this.configs.values()) {
      if (!this.isVipConfig(config)) {
        continue;
      }
      if (!this.vipRoleIds.length) {
        this.emitWarn('TempVoiceManager: nincs beállítva VIP-rang (VIP_ROLE_ID), ezért a VIP-szobát csak adminok nyithatják.');
        continue;
      }
      const guild = config.guildId ? this.client.guilds?.cache?.get(config.guildId) : null;
      const lobby = guild?.channels?.cache?.get(config.lobbyChannelId);
      const everyone = guild?.roles?.everyone;
      if (lobby && everyone && lobby.permissionsFor?.(everyone)?.has?.(PermissionFlagsBits.Connect)) {
        this.emitWarn(`TempVoiceManager: a VIP „létrehozás” szobába (${lobby.id}) a Discord-jogok szerint bárki beléphet. A bot a nem VIP tagokat kiteszi, de érdemes a lobbinál az @everyone csatlakozását tiltani.`);
      }
    }
  }

  // --- A VIP-vezérlőpult kezelése ---

  async handleControlInteraction(interaction) {
    const customId = interaction?.customId;
    if (!customId || !customId.startsWith('tv:')) {
      return false;
    }
    const parts = customId.split(':');
    const kind = parts[1];
    const reply = async (content) => {
      const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
      if (interaction.deferred || interaction.replied) {
        return interaction.followUp(payload).catch(() => {});
      }
      return interaction.reply(payload).catch(() => {});
    };

    const legacy = !['b', 'u', 's', 'm'].includes(kind);
    const channelId = legacy ? (kind === 'accesspick' ? parts[3] : parts[2]) : parts[3];
    const action = legacy ? null : parts[2];
    const channel = channelId ? await interaction.client.channels.fetch(channelId).catch(() => null) : null;
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      await reply('A szoba már nem létezik.');
      return true;
    }
    // A telepítés előtt nyitott (még nem nyilvántartott) VIP-szobát is átveszi, a memóriában ismert tulajdonossal.
    const managedConfig = this.getConfigByManagedChannel(channel);
    const room = this.rooms.get(channel.id)
      ?? (this.isVipConfig(managedConfig)
        ? this.trackRoom(channel, managedConfig, {
          ownerId: this.getChannelOwner(channel.id),
          number: this.extractChannelNumber(channel.name, managedConfig),
        })
        : null);
    if (!(room?.vip || room?.team)) {
      await reply('Ez nem VIP szoba, nem szabható személyre.');
      return true;
    }
    if (room.team && !vip.TEAM_ACTIONS.has(action)) {
      await reply('Ez a művelet ebben a szobában nem érhető el.');
      return true;
    }
    const member = await channel.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member || !this.canControlChannel(member, channel)) {
      await reply(room.ownerId === interaction.user.id
        ? 'A VIP-rangod lejárt, ezért a szobát már nem kezelheted.'
        : 'Ezt csak a szoba tulajdonosa vagy egy admin kezelheti.');
      return true;
    }
    if (legacy) {
      // A 2026-12-03 előtti (lenyíló menüs) vezérlőpult gombjai: új panel megy ki helyette.
      await reply('Ez a vezérlőpult elavult – küldtem egy újat a szoba csevegőjébe.');
      await this.sendControlPanel(null, channel, { ping: false });
      return true;
    }
    const ctx = { interaction, channel, room, member, reply, config: this.getConfigByManagedChannel(channel) };
    if (kind === 'b') return this.handleVipButton(ctx, action);
    if (kind === 'u') return this.handleVipUserPick(ctx, action);
    if (kind === 's') return this.handleVipUndo(ctx);
    return this.handleVipModal(ctx, action);
  }

  // Állapotváltás: a jogok újraírása, mentés; hiba esetén az állapot visszaáll.
  async commitRoom(ctx, mutate, reason) {
    const { channel, room } = ctx;
    const before = JSON.stringify(room);
    mutate(room);
    try {
      await this.applyRoomPermissions(channel, room, room.team ? reason.replace('VIP szoba', 'Csapatszoba') : reason);
    } catch (error) {
      Object.assign(room, JSON.parse(before));
      this.emitWarn(`TempVoiceManager: VIP szoba jogainak frissítése sikertelen ${channel.id}: ${error?.message ?? error}`);
      return false;
    }
    this.scheduleRoomsSave();
    await this.saveRoomPrefs(channel, room).catch(() => {});
    return true;
  }

  async handleVipButton(ctx, action) {
    const { interaction, channel, room, reply } = ctx;
    const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, UserSelectMenuBuilder, StringSelectMenuBuilder } = vip.builders;
    if (action === 'rename' || action === 'limit') {
      const input = new TextInputBuilder()
        .setCustomId('value')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
      if (action === 'rename') {
        input.setLabel('Új név (legfeljebb 40 karakter)').setMaxLength(40).setValue(channel.name.slice(0, 40));
      } else {
        input.setLabel('Létszám (0 = nincs korlát, legfeljebb 99)').setMaxLength(2).setValue(String(channel.userLimit ?? 0));
      }
      const modal = new ModalBuilder()
        .setCustomId(`tv:m:${action}:${channel.id}`)
        .setTitle(action === 'rename' ? 'Szoba átnevezése' : 'Létszám beállítása')
        .addComponents(new ActionRowBuilder().addComponents(input));
      await interaction.showModal(modal).catch(() => {});
      return true;
    }

    const toggles = {
      lock: ['locked', true, 'VIP szoba: bezárás'],
      unlock: ['locked', false, 'VIP szoba: megnyitás'],
      hide: ['hidden', true, 'VIP szoba: elrejtés'],
      unhide: ['hidden', false, 'VIP szoba: felfedés'],
    };
    if (toggles[action] || action === 'reset') {
      await interaction.deferUpdate().catch(() => {});
      let ok;
      if (action === 'reset') {
        ok = await this.resetRoom(ctx);
      } else {
        const [field, value] = toggles[action];
        ok = await this.commitRoom(ctx, (state) => {
          state[field] = value;
          // Csapatszoba zárásakor, aki épp bent van, meghívottá válik: ha megszakad a kapcsolata, visszajöhet.
          if (state.team && action === 'lock') {
            const inside = [...(channel.members?.values?.() ?? [])].filter((m) => !m.user?.bot && m.id !== state.ownerId && !state.rejected.includes(m.id));
            state.permitted = [...new Set([...state.permitted, ...inside.map((m) => m.id)])].slice(0, vip.MAX_LIST);
          }
        }, toggles[action][2]);
      }
      if (!ok) {
        await reply('Nem sikerült a változtatás (Discord hiba). Próbáld újra kicsit később.');
        return true;
      }
      room.panelMessageId = interaction.message?.id ?? room.panelMessageId;
      const { flags, ...payload } = vip.renderPanel(channel, room);
      await interaction.editReply(payload).catch(() => this.refreshPanel(channel));
      return true;
    }

    const pickers = {
      permit: ['Kiket engedsz be? (akkor is beléphetnek, ha a szoba zárva vagy rejtve van)', 10],
      reject: ['Kiket tiltasz ki? (aki bent van, azt a bot kiteszi)', 10],
      kick: ['Kit teszel ki a szobából? (visszajöhet; ha ne jöjjön vissza, használd a Kitiltást)', 1],
      transfer: ['Kinek adod át a szobát? (VIP-nek kell lennie, és bent kell lennie a szobában)', 1],
    };
    if (room.team) {
      pickers.permit = ['Kiket hívsz meg? (szólok nekik, és akkor is beléphetnek, ha a szoba zárva van)', 10];
      pickers.reject = ['Kiket rúgsz ki? (aki bent van, kikerül, és nem jöhet vissza, amíg le nem veszed a listáról)', 10];
    }
    if (pickers[action]) {
      const [text, max] = pickers[action];
      const select = new UserSelectMenuBuilder()
        .setCustomId(`tv:u:${action}:${channel.id}`)
        .setPlaceholder('Válassz tagot')
        .setMinValues(1)
        .setMaxValues(max);
      await interaction.reply({ content: text, components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }

    if (action === 'undo') {
      const label = (id) => {
        const cached = channel.guild.members.cache.get(id);
        return (cached?.displayName ?? cached?.user?.username ?? `…${id.slice(-4)}`).slice(0, 80);
      };
      const options = [
        ...room.permitted.map((id) => ({ label: `✅ ${label(id)}`, description: room.team ? 'Meghívás visszavonása' : 'Beengedés visszavonása', value: `p:${id}` })),
        ...room.rejected.map((id) => ({ label: `⛔ ${label(id)}`, description: room.team ? 'Újra beléphet' : 'Kitiltás feloldása', value: `r:${id}` })),
      ].slice(0, 25);
      if (!options.length) {
        await reply('A listák üresek, nincs mit visszavonni.');
        return true;
      }
      const select = new StringSelectMenuBuilder()
        .setCustomId(`tv:s:undo:${channel.id}`)
        .setPlaceholder('Kit veszel le a listáról?')
        .setMinValues(1)
        .setMaxValues(options.length)
        .addOptions(options);
      await interaction.reply({ content: 'Válaszd ki, kiket veszel le a listákról:', components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }

    await reply('Ismeretlen művelet.');
    return true;
  }

  async resetRoom(ctx) {
    const { channel, room, config } = ctx;
    const ok = await this.commitRoom(ctx, (state) => {
      Object.assign(state, { locked: false, hidden: false, permitted: [], rejected: [], customName: false, userLimit: null });
    }, 'VIP szoba: alaphelyzet');
    if (!ok) {
      return false;
    }
    const defaultName = Number.isInteger(room.number) && config ? `${config.namePrefix} ${room.number}` : null;
    if (defaultName && channel.name !== defaultName) {
      await this.withDiscordTimeout(channel.setName(defaultName, 'VIP szoba: alaphelyzet'));
    }
    if (config && channel.userLimit !== config.userLimit) {
      await this.withDiscordTimeout(channel.setUserLimit(config.userLimit, 'VIP szoba: alaphelyzet'));
    }
    await this.saveRoomPrefs(channel, room).catch(() => {});
    return true;
  }

  // A Discord az átnevezést korlátozza (10 percenként 2×): ilyenkor a kérés sorban áll, a válasz nem várhat rá.
  async withDiscordTimeout(promise, ms = 4000) {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); });
    const result = await Promise.race([promise.then(() => 'ok', () => 'error'), timeout]);
    clearTimeout(timer);
    return result;
  }

  async handleVipUserPick(ctx, action) {
    const { interaction, channel, room, member } = ctx;
    const done = (content) => interaction.update({ content, components: [], allowedMentions: { parse: [] } }).catch(() => ctx.reply(content));
    const ids = [...(interaction.users?.keys?.() ?? [])];
    const members = await Promise.all(ids.map((id) => channel.guild.members.fetch(id).catch(() => null)));
    const valid = members.filter((target) => target && !target.user?.bot);
    if (!valid.length) {
      await done('A kiválasztottak között nincs a szerveren lévő tag.');
      return true;
    }

    if (action === 'permit') {
      const targets = valid.filter((target) => target.id !== room.ownerId);
      if (!targets.length) {
        await done('A tulajdonost nem kell beengedni.');
        return true;
      }
      if (new Set([...room.permitted, ...targets.map((t) => t.id)]).size > vip.MAX_LIST) {
        await done(`Legfeljebb ${vip.MAX_LIST} tagot engedhetsz be. Vegyél le valakit a Lista szerkesztésével.`);
        return true;
      }
      const invited = targets.filter((target) => !room.permitted.includes(target.id) && target.voice?.channelId !== channel.id);
      const ok = await this.commitRoom(ctx, (state) => {
        const add = targets.map((t) => t.id);
        state.permitted = [...new Set([...state.permitted, ...add])];
        state.rejected = state.rejected.filter((id) => !add.includes(id));
      }, `VIP szoba: beengedés (${member.id})`);
      await done(ok ? `✅ ${room.team ? 'Meghívva' : 'Beengedve'}: ${targets.map((t) => `<@${t.id}>`).join(', ')}` : 'Nem sikerült (Discord hiba).');
      if (ok && room.team && invited.length) {
        await channel.send({
          content: `✉️ ${invited.map((t) => `<@${t.id}>`).join(', ')}: <@${member.id}> meghívott ebbe a hangszobába.`,
          allowedMentions: { parse: [], users: invited.map((t) => t.id) },
        }).catch(() => {});
      }
      if (ok) await this.refreshPanel(channel);
      return true;
    }

    if (action === 'reject') {
      const targets = valid.filter((target) => target.id !== room.ownerId && target.id !== member.id && !vip.isStaff(target));
      if (!targets.length) {
        await done(`Magadat, a tulajdonost és az adminokat nem lehet ${room.team ? 'kirúgni' : 'kitiltani'}.`);
        return true;
      }
      if (new Set([...room.rejected, ...targets.map((t) => t.id)]).size > vip.MAX_LIST) {
        await done(`Legfeljebb ${vip.MAX_LIST} tagot tilthatsz ki. Vegyél le valakit a Lista szerkesztésével.`);
        return true;
      }
      const ok = await this.commitRoom(ctx, (state) => {
        const add = targets.map((t) => t.id);
        state.rejected = [...new Set([...state.rejected, ...add])];
        state.permitted = state.permitted.filter((id) => !add.includes(id));
      }, `VIP szoba: kitiltás (${member.id})`);
      if (ok) {
        for (const target of targets) {
          if (target.voice?.channelId === channel.id) {
            await target.voice.disconnect(`${room.team ? 'Csapatszoba: kirúgva' : 'VIP szoba: kitiltva'} (${member.id})`).catch(() => {});
          }
        }
        await this.refreshPanel(channel);
      }
      const teamHint = room.team ? '\n-# Ha a keresésedre is jelentkezett, onnan a hirdetés **Kezelés** gombjával veheted le.' : '';
      await done(ok ? `⛔ ${room.team ? 'Kirúgva' : 'Kitiltva'}: ${targets.map((t) => `<@${t.id}>`).join(', ')}${teamHint}` : 'Nem sikerült (Discord hiba).');
      return true;
    }

    const target = valid[0];
    if (action === 'kick') {
      if (target.voice?.channelId !== channel.id) {
        await done('Ő nincs a szobában.');
        return true;
      }
      if (target.id === room.ownerId || target.id === member.id || vip.isStaff(target)) {
        await done('Magadat, a tulajdonost és az adminokat nem lehet kitenni.');
        return true;
      }
      const ok = await target.voice.disconnect(`VIP szoba: kitéve (${member.id})`).then(() => true).catch(() => false);
      await done(ok ? `👢 <@${target.id}> kikerült a szobából.` : 'Nem sikerült kitenni (Discord hiba).');
      return true;
    }

    if (action === 'transfer') {
      if (target.id === room.ownerId) {
        await done('Már ő a tulajdonos.');
        return true;
      }
      if (target.voice?.channelId !== channel.id) {
        await done('Csak a szobában lévő tagnak adhatod át.');
        return true;
      }
      if (!vip.mayUseVip(target, this.vipRoleIds)) {
        await done('VIP szobát csak VIP-rangú tagnak lehet átadni.');
        return true;
      }
      const ok = await this.transferRoom(channel, target, `VIP szoba: átadás (${member.id})`);
      await done(ok ? `👑 Átadva: <@${target.id}>` : 'Nem sikerült átadni (Discord hiba).');
      return true;
    }

    await done('Ismeretlen művelet.');
    return true;
  }

  async handleVipUndo(ctx) {
    const { interaction, channel, member } = ctx;
    const values = interaction.values ?? [];
    const permitOff = values.filter((v) => v.startsWith('p:')).map((v) => v.slice(2));
    const rejectOff = values.filter((v) => v.startsWith('r:')).map((v) => v.slice(2));
    const ok = await this.commitRoom(ctx, (state) => {
      state.permitted = state.permitted.filter((id) => !permitOff.includes(id));
      state.rejected = state.rejected.filter((id) => !rejectOff.includes(id));
    }, `VIP szoba: lista szerkesztése (${member.id})`);
    if (ok) await this.refreshPanel(channel);
    await interaction.update({
      content: ok ? `↩️ Levéve a listáról: ${[...permitOff, ...rejectOff].map((id) => `<@${id}>`).join(', ')}` : 'Nem sikerült (Discord hiba).',
      components: [],
      allowedMentions: { parse: [] },
    }).catch(() => {});
    return true;
  }

  async handleVipModal(ctx, action) {
    const { interaction, channel, room, member, reply, config } = ctx;
    const fromPanel = interaction.isFromMessage?.() === true;
    if (fromPanel) {
      await interaction.deferUpdate().catch(() => {});
    } else {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    const value = interaction.fields?.getTextInputValue?.('value') ?? '';
    const finish = async (problem) => {
      if (problem) {
        await reply(problem);
        if (!fromPanel) return;
      }
      if (fromPanel) {
        room.panelMessageId = interaction.message?.id ?? room.panelMessageId;
        const { flags, ...payload } = vip.renderPanel(channel, room);
        await interaction.editReply(payload).catch(() => this.refreshPanel(channel));
      } else {
        await interaction.editReply({ content: 'Kész.' }).catch(() => {});
        await this.refreshPanel(channel);
      }
    };

    if (action === 'rename') {
      const { name, error } = vip.sanitizeRoomName(value);
      if (error) {
        await finish(error);
        return true;
      }
      const number = config ? this.extractChannelNumber(name, config) : null;
      if (Number.isInteger(number) && number !== room.number) {
        await finish(`A „${config.namePrefix} <szám>” nevek a számozott szobáknak vannak fenntartva, válassz másikat.`);
        return true;
      }
      const result = await this.withDiscordTimeout(channel.setName(name, `VIP szoba: átnevezés (${member.id})`));
      if (result === 'error') {
        await finish('Nem sikerült átnevezni (Discord hiba).');
        return true;
      }
      room.customName = !(config && name === `${config.namePrefix} ${room.number}`);
      this.scheduleRoomsSave();
      await this.saveRoomPrefs(channel, room).catch(() => {});
      await finish(result === 'timeout'
        ? 'A Discord 10 percenként csak kétszer engedi átnevezni a szobát: az új név pár percen belül megjelenik.'
        : null);
      return true;
    }

    if (action === 'limit') {
      const limit = Number.parseInt(String(value).trim(), 10);
      if (!/^\d{1,2}$/.test(String(value).trim()) || !Number.isFinite(limit) || limit < 0 || limit > 99) {
        await finish('Egy 0 és 99 közötti számot adj meg (0 = nincs korlát).');
        return true;
      }
      const result = await this.withDiscordTimeout(channel.setUserLimit(limit, `${room.team ? 'Csapatszoba' : 'VIP szoba'}: létszám (${member.id})`));
      if (result === 'error') {
        await finish('Nem sikerült beállítani a létszámot (Discord hiba).');
        return true;
      }
      room.userLimit = limit;
      this.scheduleRoomsSave();
      await this.saveRoomPrefs(channel, room).catch(() => {});
      await finish(null);
      return true;
    }

    await finish('Ismeretlen művelet.');
    return true;
  }

  updateChannelStateSnapshot(channel, metadata = {}) {
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      return null;
    }
    const config = this.getConfigByManagedChannel(channel);
    if (!config) {
      return null;
    }
    const now = Date.now();
    const existing =
      this.channelState.get(channel.id)
      ?? {
        channelId: channel.id,
        guildId: channel.guild?.id ?? null,
        lobbyChannelId: config.lobbyChannelId,
        number: this.extractChannelNumber(channel.name, config),
        createdAt: metadata.createdAt ?? now,
      };
    if (metadata.createdAt) {
      existing.createdAt = metadata.createdAt;
    }
    if (metadata.ownerId) {
      existing.ownerId = metadata.ownerId;
      this.channelOwners.set(channel.id, metadata.ownerId);
    } else if (!existing.ownerId && this.channelOwners.has(channel.id)) {
      existing.ownerId = this.channelOwners.get(channel.id);
    }
    existing.lastActivityAt = now;
    existing.memberCount = this.countHumanMembers(channel);
    if (metadata.reason) {
      existing.lastReason = metadata.reason;
    }
    if (metadata.memberId) {
      existing.lastActorId = metadata.memberId;
    }
    this.channelState.set(channel.id, existing);
    return existing;
  }

  getDurationMs(startedAt) {
    if (typeof startedAt === 'bigint') {
      return Number(process.hrtime.bigint() - startedAt) / 1e6;
    }
    if (typeof startedAt === 'number') {
      return Date.now() - startedAt;
    }
    return 0;
  }

  trackOperationDuration(type, startedAt, context = {}) {
    const durationMs = this.getDurationMs(startedAt);
    const collection = type === 'delete' ? this.metrics.deletions : this.metrics.creations;
    collection.push(durationMs);
    if (collection.length > this.maxMetricSamples) {
      collection.shift();
    }
    const baseMessage = `TempVoiceManager: ${type} ${context.status ?? 'success'} (${durationMs.toFixed(1)}ms, guild: ${context.guildId ?? 'n/a'}, channel: ${context.channelId ?? 'n/a'}, user: ${context.memberId ?? 'n/a'})`;
    if (context.status === 'error') {
      const reason = context.errorCode ?? 'ismeretlen hiba';
      if (reason === 10003 || reason === 404 || reason === '10003' || reason === '404') {
        this.emitDebug(`${baseMessage}, ártalmatlan hiba: ${reason}`);
      } else {
        this.emitWarn(`${baseMessage}, hiba: ${reason}`);
      }
    } else if (durationMs >= this.slowOperationThresholdMs) {
      const what = type === 'delete' ? 'törlése' : 'létrehozása';
      this.emitWarn(
        `Ideiglenes hangszoba ${what} ${Math.round(durationMs / 1000)} mp-ig tartott, a Discord lassan válaszolt `
        + `(csatorna: ${context.channelId ?? 'n/a'}, tag: ${context.memberId ?? 'n/a'}).`,
      );
    } else {
      this.emitDebug(baseMessage);
    }
    return durationMs;
  }

  extractErrorCode(error) {
    if (!error) {
      return null;
    }
    return error.code
      ?? error.status
      ?? error.httpStatus
      ?? error.rawError?.code
      ?? error.rawError?.status
      ?? null;
  }

  emitDebug(message) {
    if (typeof this.client?.emit === 'function') {
      this.client.emit('debug', message);
    } else if (typeof console?.debug === 'function') {
      console.debug(message);
    }
  }

  emitWarn(message) {
    if (typeof this.client?.emit === 'function') {
      this.client.emit('warn', message);
    } else {
      console.warn(message);
    }
    this.sendLogMessage('warn', message);
  }

  async logStructuredEvent(action, payload = {}) {
    // Az adminok kérésére alapból be (a TEMP_VOICE_LOG_EVENTS=false kikapcsolja): ez a napló legnagyobb forgalmú része.
    if (!action || !this.client?.logManager || !TEMP_VOICE_LOG_EVENTS) {
      return;
    }
    await this.client.logManager.log('voice', action, payload).catch((error) => {
      console.warn(`TempVoiceManager: strukturált log küldése sikertelen (${error.message}).`);
    });
  }

  collectRuntimeStats() {
    if (typeof process?.memoryUsage !== 'function') {
      return;
    }
    const usage = process.memoryUsage();
    const heapUsed = usage.heapUsed ?? 0;
    const rss = usage.rss ?? 0;
    this.metrics.memory.push({
      ts: Date.now(),
      heapUsed,
      rss,
      trackedChannels: this.channelState.size,
    });
    if (this.metrics.memory.length > this.maxMetricSamples) {
      this.metrics.memory.shift();
    }
    if (heapUsed >= this.memoryPressureLimitBytes) {
      const now = Date.now();
      if (now - this.lastMemoryWarningAt >= this.memoryWarningCooldownMs) {
        this.lastMemoryWarningAt = now;
        this.emitWarn(`TempVoiceManager: magas memóriahasználat (${(heapUsed / 1048576).toFixed(1)} MiB heap, RSS ${(rss / 1048576).toFixed(1)} MiB).`);
        this.diagnosticReporter?.('warn', 'temp_voice_memory_high', `TempVoiceManager magas memóriahasználat (${(heapUsed / 1048576).toFixed(1)} MiB heap, RSS ${(rss / 1048576).toFixed(1)} MiB).`, {
          heapUsedMb: Number((heapUsed / 1048576).toFixed(1)),
          rssMb: Number((rss / 1048576).toFixed(1)),
          trackedChannels: this.channelState.size,
          restartEnabled: this.memoryRestartEnabled,
        });
        if (this.memoryRestartEnabled) {
          this.triggerWorkerRestart('memory_pressure');
        }
      }
    }
  }

  triggerWorkerRestart(reason) {
    this.diagnosticReporter?.('error', 'temp_voice_restart_request', `TempVoiceManager újraindítást kér: ${reason}`, {
      reason,
    });
    if (this.workerRestartFn) {
      try {
        this.workerRestartFn(reason);
        return;
      } catch (error) {
        this.emitWarn(`TempVoiceManager: workerRestartFn hibát dobott (${error.message}).`);
      }
    }
    this.emitWarn(`TempVoiceManager: a temp voice worker újraindítása javasolt (${reason}).`);
  }

  isTextChannel(channel) {
    if (!channel) {
      return false;
    }
    if (typeof channel.isTextBased === 'function') {
      return channel.isTextBased();
    }
    return channel.type === ChannelType.GuildText
      || channel.type === ChannelType.GuildAnnouncement
      || channel.type === ChannelType.PublicThread
      || channel.type === ChannelType.PrivateThread
      || channel.type === ChannelType.AnnouncementThread;
  }

  async fetchLogChannel() {
    if (!this.logChannelId || !this.client?.channels) {
      return null;
    }
    if (!this.client.readyAt) {
      return null;
    }
    if (this.logChannelCache && this.isTextChannel(this.logChannelCache)) {
      return this.logChannelCache;
    }
    try {
      const channelManager = this.client.channels;
      if (!channelManager?.cache) {
        return null;
      }
      const cached = channelManager.cache.get(this.logChannelId);
      if (cached && this.isTextChannel(cached)) {
        this.logChannelCache = cached;
        return cached;
      }
      if (!this.logChannelFetchPromise) {
        this.logChannelFetchPromise = channelManager
          .fetch(this.logChannelId)
          .then((channel) => {
            if (channel && this.isTextChannel(channel)) {
              this.logChannelCache = channel;
              return channel;
            }
            return null;
          })
          .catch(() => null)
          .finally(() => {
            this.logChannelFetchPromise = null;
          });
      }
      const fetched = await this.logChannelFetchPromise;
      return fetched && this.isTextChannel(fetched) ? fetched : null;
    } catch {
      return null;
    }
  }

  sanitizeLogMessage(message) {
    if (!message) {
      return '';
    }
    const text = String(message);
    const collapsed = text.length > 1800 ? `${text.slice(0, 1800)}.` : text;
    return collapsed.replace(/@/g, '@\u200b').replace(/`/g, '\u200b`');
  }

  async sendLogMessage(level, message) {
    if (!this.logChannelId || !message) {
      return;
    }
    try {
      const channel = await this.fetchLogChannel();
      if (!channel) {
        return;
      }
      const sanitized = this.sanitizeLogMessage(message);
      if (!sanitized) {
        return;
      }
      const emoji = level === 'warn' ? '⚠️' : 'ℹ️';
      const timestamp = new Date().toLocaleTimeString('hu-HU', { hour12: false });
      await channel.send({
        content: `${emoji} **TempVoice ${level.toUpperCase()}** \`${timestamp}\`\n${sanitized}`,
        allowedMentions: { parse: [] },
      }).catch(() => {});
    } catch (error) {
      console.warn(`TempVoiceManager: log üzenet küldése sikertelen (${error.message}).`);
    }
  }
}

module.exports = TempVoiceManager;
