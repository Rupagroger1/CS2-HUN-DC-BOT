const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  MentionableSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const { initDatabase, withTransaction, getJsonState, setJsonState } = require('./database');

// Futás közben (pl. az /admin rush-beallitas) felvett „létrehozás” szobák: a fix konfiguráció (data/tempVoiceConfigs.fixed.json)
// mellé, az app_state-ben tárolva, mert a data/ mappát a telepítés nem írja, a fix fájl pedig zárolja a konfigurációt.
const EXTRA_CONFIGS_KEY = 'temp_voice_extra_lobbies';
const { memberHasAnyRole, ADMIN_ROLE_IDS } = require('./services/commandAccess');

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

    if (!(await this.consumeCooldown(member, config))) {
      return;
    }

    const reusable = await this.findReusableChannel(guild, config);
    if (reusable) {
      this.setChannelOwner(reusable.id, member.id);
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
      this.sendControlPanel(member, reusable).catch(() => {});
      this.applyOwnerPrefs(reusable, member.id).catch((error) => {
        this.emitWarn(`TempVoiceManager: nem sikerült visszaállítani a mentett beállításokat ${reusable.id}: ${error?.message ?? error}`);
      });
      return;
    }

    const categoryId = await this.resolveCategoryId(guild, config);
    const number = await this.computeNextChannelNumber(guild, config);
    if (!number) {
      return;
    }

    const ownerPrefs = this.isCustomizationAllowed(config)
      ? this.getOwnerPrefs(member.id)
      : null;
    const preferredName = typeof ownerPrefs?.name === 'string' && ownerPrefs.name.trim().length > 0
      ? ownerPrefs.name.trim()
      : null;
    const preferredLimit = Number.isInteger(ownerPrefs?.userLimit)
      ? normalizeLimit(ownerPrefs.userLimit, config.userLimit)
      : null;

    const pendingSet = this.getPendingSet(config.lobbyChannelId);
    pendingSet.add(number);

    const creationStartedAt = process.hrtime.bigint();
    try {
      const name = preferredName ?? `${config.namePrefix} ${number}`;
      const bitrate = this.resolveBitrate(guild);
      const channel = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: categoryId ?? undefined,
        userLimit: preferredLimit ?? config.userLimit,
        bitrate,
        reason: `Ideiglenes hangszoba létrehozása ${member.displayName ?? member.user.tag} számára`,
      });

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
      this.sendControlPanel(member, channel).catch(() => {});
      this.applyOwnerPrefs(channel, member.id).catch((error) => {
        this.emitWarn(`TempVoiceManager: nem sikerült visszaállítani a mentett beállításokat ${channel.id}: ${error?.message ?? error}`);
      });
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

    const matcher = config.nameMatcher;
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
      // Non-essential bookkeeping (owner-prefs snapshot for VIP customization, structured
      // log message) must never delay the Discord-visible deletion above - this used to be
      // the direct cause of "deletion feels slow" (an awaited MySQL write gated the delete
      // call). Run it in the background instead; the channel object still has its
      // pre-deletion name/limit/overwrites cached, so this is safe to read after delete().
      // IMPORTANT: must be invoked (it captures the owner id synchronously before its first
      // await) BEFORE forgetChannel() below, which erases the channelOwners entry.
      this.updatePrefsFromChannel(channel).catch((error) => {
        this.emitWarn(`TempVoiceManager: nem sikerült elmenteni a tulajdonos beállításait törlés után ${channel.id}: ${error?.message ?? error}`);
      });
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
      if (this.deletingChannels.has(channel.id)) {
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
    if (member.permissions?.has(PermissionFlagsBits.ManageChannels)
      || member.permissions?.has(PermissionFlagsBits.Administrator)
      || memberHasAnyRole(member, ADMIN_ROLE_IDS)) {
      return true;
    }
    const ownerId = this.getChannelOwner(channel.id);
    return ownerId === member.id;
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

  captureOverwrites(channel) {
    const overwrites = [];
    if (!channel?.permissionOverwrites?.cache) {
      return overwrites;
    }

    const encode = (overwrite, flag) => {
      if (overwrite.allow.has(flag)) return 'allow';
      if (overwrite.deny.has(flag)) return 'deny';
      return 'inherit';
    };

    for (const overwrite of channel.permissionOverwrites.cache.values()) {
      overwrites.push({
        id: overwrite.id,
        type: overwrite.type,
        connect: encode(overwrite, PermissionFlagsBits.Connect),
        speak: encode(overwrite, PermissionFlagsBits.Speak),
        stream: encode(overwrite, PermissionFlagsBits.Stream),
        view: encode(overwrite, PermissionFlagsBits.ViewChannel),
      });
    }
    return overwrites;
  }

  async applyOwnerPrefs(channel, ownerId) {
    if (!channel || !ownerId || !this.isCustomizationAllowed(channel)) {
      return;
    }
    const prefs = this.getOwnerPrefs(ownerId);
    if (!prefs) {
      return;
    }

    if (prefs.name && typeof prefs.name === 'string') {
      await channel.setName(prefs.name, 'Temp voice: owner preferált név').catch(() => {});
    }

    if (Number.isInteger(prefs.userLimit) && prefs.userLimit >= 0 && prefs.userLimit <= 99) {
      await channel.setUserLimit(prefs.userLimit, 'Temp voice: owner preferált limit').catch(() => {});
    }

    if (Array.isArray(prefs.overwrites) && prefs.overwrites.length) {
      const decode = (value) => (value === 'allow' ? true : value === 'deny' ? false : null);
      // Independent per-target REST calls - no need to run them sequentially, and an
      // owner with many saved overwrites was holding up the lobby's task queue for one
      // round-trip per entry.
      await Promise.allSettled(prefs.overwrites.map((ow) => {
        const payload = {};
        const connect = decode(ow.connect);
        const speak = decode(ow.speak);
        const stream = decode(ow.stream);
        const view = decode(ow.view);
        if (connect !== null) payload.Connect = connect;
        if (speak !== null) payload.Speak = speak;
        if (stream !== null) payload.Stream = stream;
        if (view !== null) payload.ViewChannel = view;
        return channel.permissionOverwrites
          .edit(ow.id, payload, { reason: 'Temp voice: owner preferált engedélyek' })
          .catch(() => {});
      }));
    }
  }

  async updatePrefsFromChannel(channel) {
    if (!channel || !this.isCustomizationAllowed(channel)) {
      return;
    }
    const ownerId = this.getChannelOwner(channel.id);
    if (!ownerId) {
      return;
    }
    const prefs = this.getOwnerPrefs(ownerId) ?? {};
    prefs.name = channel.name;
    prefs.userLimit = Number.isFinite(channel.userLimit) ? channel.userLimit : prefs.userLimit;
    prefs.overwrites = this.captureOverwrites(channel);
    await this.setOwnerPrefs(ownerId, prefs);
  }

  async sendControlPanel(member, channel) {
    if (!member || !channel) {
      return;
    }
    if (!this.isCustomizationAllowed(channel)) {
      return;
    }

    const settingsMenu = new StringSelectMenuBuilder()
      .setCustomId(`tv:settings:${channel.id}`)
      .setPlaceholder('⚙️ Csatorna beállításai')
      .addOptions(
        { label: 'Név módosítása', value: 'rename', description: 'Új csatornanév beállítása' },
        { label: 'Létszám limit', value: 'limit', description: 'Max. felhasználószám beállítása' },
        { label: 'Zárolás', value: 'lock', description: 'Csatlakozás tiltása @everyone számára' },
        { label: 'Feloldás', value: 'unlock', description: 'Csatlakozás engedélyezése @everyone számára' },
        { label: 'Tulajdonos átadása', value: 'transfer', description: 'Kezelési jog átadása másnak' },
      );

    const accessMenu = new StringSelectMenuBuilder()
      .setCustomId(`tv:access:${channel.id}`)
      .setPlaceholder('🔒 Hozzáférés / engedélyek')
      .addOptions(
        { label: 'Engedélyezés (whitelist)', value: 'permit', description: 'Felhasználó vagy rang beengedése' },
        { label: 'Tiltás (blacklist)', value: 'reject', description: 'Felhasználó vagy rang tiltása' },
      );

    const ownerLabel = this.getChannelOwner(channel.id) ? `<@${this.getChannelOwner(channel.id)}>` : 'nincs';
    const memberAvatar = member.user?.displayAvatarURL({ size: 128, extension: 'png' }) ?? null;

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('TempVoice vezérlőpult')
      .setDescription('Itt tudod testre szabni a saját ideiglenes szobádat.')
      .addFields(
        { name: 'Szoba', value: `<#${channel.id}>`, inline: true },
        { name: 'Tulajdonos', value: ownerLabel, inline: true },
        { name: 'Jogosultság', value: 'Csak a tulajdonos vagy admin módosíthat.', inline: false },
        {
          name: 'Funkciók',
          value: [
            '• Név módosítása',
            '• Létszám limit',
            '• Zárolás / feloldás',
            '• Whitelist / blacklist',
            '• Tulajdonos átadása',
          ].join('\n'),
          inline: false,
        },
      );

    if (memberAvatar) {
      embed.setThumbnail(memberAvatar);
    }

    const components = [
      new ActionRowBuilder().addComponents(settingsMenu),
      new ActionRowBuilder().addComponents(accessMenu),
    ];

    const payload = {
      content: `<@${member.id}> itt tudod állítani a szobádat:`,
      embeds: [embed],
      components,
      allowedMentions: { users: [member.id], roles: [] },
    };

    if (typeof channel.send === 'function') {
      await channel.send(payload).catch(() => {});
      return;
    }

    // Ha a csatorna nem szöveges/támogatott, csendben elengedjük (nem DM-ezünk).
  }

  parseTargetId(raw) {
    if (!raw || typeof raw !== 'string') {
      return null;
    }
    const trimmed = raw.trim();
    const userMatch = trimmed.match(/^<@!?(\d+)>$/);
    if (userMatch) {
      return { id: userMatch[1], type: 'user' };
    }
    const roleMatch = trimmed.match(/^<@&(\d+)>$/);
    if (roleMatch) {
      return { id: roleMatch[1], type: 'role' };
    }
    if (/^\d+$/.test(trimmed)) {
      return { id: trimmed, type: 'unknown' };
    }
    return null;
  }

  async handleControlInteraction(interaction) {
    const customId = interaction?.customId;
    if (!customId || !customId.startsWith('tv:')) {
      return false;
    }

    const parts = customId.split(':');
    if (parts.length < 3) {
      return false;
    }

    const scope = parts[1];
    const actionFromScope = scope === 'accesspick' ? parts[2] : null;
    const channelId = scope === 'accesspick' ? parts[3] : parts[2];
    const ephemeral = interaction.inGuild?.() ? MessageFlags.Ephemeral : undefined;
    const needsEarlyDefer = interaction.isModalSubmit?.()
      || (interaction.isMentionableSelectMenu?.() && scope === 'accesspick');
    if (needsEarlyDefer && !interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ flags: ephemeral }).catch(() => {});
    }

    let channel = null;
    try {
      if (needsEarlyDefer) {
        // Defense in depth: only trust interaction.channel when it's actually the channel
        // the customId names. Discord sets this correctly today, but the authorization
        // check right below keys off whichever channel object ends up in `channel`, so
        // this must never silently diverge from the customId.
        const inferred = interaction.channel ?? null;
        channel = inferred && inferred.id === channelId ? inferred : null;
      }
      if (!channel || channel.type !== ChannelType.GuildVoice) {
        channel = await interaction.client.channels.fetch(channelId).catch(() => null);
      }
    } catch {
      channel = null;
    }
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      const content = 'A csatorna nem elérhető vagy már törölték.';
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content, flags: ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: ephemeral }).catch(() => {});
      }
      return true;
    }

    if (!this.isCustomizationAllowed(channel)) {
      const content = 'Ez a csatorna nem személyre szabható (csak VIP temp voice esetén engedélyezett).';
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content, flags: ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: ephemeral }).catch(() => {});
      }
      return true;
    }

    const guild = channel.guild ?? null;
    const member = guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null;
    if (!member || !this.canControlChannel(member, channel)) {
      const content = 'Ezt csak a szoba tulajdonosa vagy egy admin módosíthatja.';
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content, flags: ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: ephemeral }).catch(() => {});
      }
      return true;
    }

    if (interaction.isMentionableSelectMenu()) {
      if (scope !== 'accesspick') {
        return false;
      }

      const respond = async (payload) => {
        const finalPayload = { flags: ephemeral, ...payload };
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply(finalPayload).catch(() => interaction.followUp(finalPayload).catch(() => {}));
        }
        return interaction.reply(finalPayload).catch(() => {});
      };

      const action = actionFromScope;
      if (action !== 'permit' && action !== 'reject') {
        await respond({ content: 'Ismeretlen hozzáférési opció.' });
        return true;
      }

      const selectedUser = interaction.users?.first?.() ?? null;
      const selectedRole = interaction.roles?.first?.() ?? null;
      const target = selectedUser ?? selectedRole ?? null;
      const targetType = selectedUser ? 'user' : selectedRole ? 'role' : 'unknown';

      if (!target) {
        await respond({ content: 'Nem találom a kiválasztott felhasználót vagy rangot.' });
        return true;
      }

      const overwriteTarget = target.id ?? target;
      const mention = targetType === 'role' ? `<@&${overwriteTarget}>` : `<@${overwriteTarget}>`;
      if (action === 'permit') {
        const ok = await channel.permissionOverwrites
          .edit(
            overwriteTarget,
            { Connect: true, Speak: true, Stream: true, ViewChannel: true },
            { reason: `Temp voice: whitelist by ${member.id}` },
          )
          .then(() => true)
          .catch(() => false);
        if (!ok) {
          await respond({ content: `Nem sikerült engedélyezni: ${mention} (Discord hiba).` });
          return true;
        }
        await this.updatePrefsFromChannel(channel);
        await respond({ content: `Engedélyezve: ${mention}` });
        return true;
      }

      const ok = await channel.permissionOverwrites
        .edit(
          overwriteTarget,
          { Connect: false, Speak: false, Stream: false },
          { reason: `Temp voice: blacklist by ${member.id}` },
        )
        .then(() => true)
        .catch(() => false);
      if (!ok) {
        await respond({ content: `Nem sikerült tiltani: ${mention} (Discord hiba).` });
        return true;
      }
      await this.updatePrefsFromChannel(channel);
      await respond({ content: `Tiltva: ${mention}` });
      return true;
    }

    if (interaction.isStringSelectMenu()) {
      const choice = interaction.values?.[0];
      if (!choice) {
        await interaction.reply({ content: 'Nincs kiválasztott opció.', flags: ephemeral }).catch(() => {});
        return true;
      }

      if (scope === 'settings') {
        if (choice === 'rename') {
          const modal = new ModalBuilder()
            .setCustomId(`tv:rename:${channelId}`)
            .setTitle('Csatornanév módosítása')
            .addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId('name')
                  .setLabel('Új név')
                  .setStyle(TextInputStyle.Short)
                  .setMaxLength(80)
                  .setRequired(true)
                  .setPlaceholder(channel.name),
              ),
            );
          await interaction.showModal(modal).catch(() => {});
          return true;
        }

        if (choice === 'limit') {
          const modal = new ModalBuilder()
            .setCustomId(`tv:limit:${channelId}`)
            .setTitle('Felhasználói limit')
            .addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId('limit')
                  .setLabel('Létszám (0 = végtelen, max 99)')
                  .setStyle(TextInputStyle.Short)
                  .setRequired(true)
                  .setPlaceholder(String(channel.userLimit ?? 0)),
              ),
            );
          await interaction.showModal(modal).catch(() => {});
          return true;
        }

        if (choice === 'lock') {
          const everyone = guild?.roles?.everyone;
          const ok = everyone
            ? await channel.permissionOverwrites
              .edit(everyone, { Connect: false }, { reason: 'Temp voice: lock' })
              .then(() => true)
              .catch(() => false)
            : false;
          if (!ok) {
            await interaction.reply({ content: 'Nem sikerült zárolni a csatornát (Discord hiba).', flags: ephemeral }).catch(() => {});
            return true;
          }
          await this.updatePrefsFromChannel(channel);
          await interaction.reply({ content: 'Csatorna zárolva (@everyone nem csatlakozhat).', flags: ephemeral }).catch(() => {});
          return true;
        }

        if (choice === 'unlock') {
          const everyone = guild?.roles?.everyone;
          const ok = everyone
            ? await channel.permissionOverwrites
              .edit(everyone, { Connect: null }, { reason: 'Temp voice: unlock' })
              .then(() => true)
              .catch(() => false)
            : false;
          if (!ok) {
            await interaction.reply({ content: 'Nem sikerült feloldani a csatornát (Discord hiba).', flags: ephemeral }).catch(() => {});
            return true;
          }
          await this.updatePrefsFromChannel(channel);
          await interaction.reply({ content: 'Csatorna feloldva (@everyone csatlakozhat).', flags: ephemeral }).catch(() => {});
          return true;
        }

        if (choice === 'transfer') {
          const modal = new ModalBuilder()
            .setCustomId(`tv:transfer:${channelId}`)
            .setTitle('Tulajdonos átadása')
            .addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId('target')
                  .setLabel('Felhasználó (mention vagy ID)')
                  .setStyle(TextInputStyle.Short)
                  .setMaxLength(32)
                  .setRequired(true),
              ),
            );
          await interaction.showModal(modal).catch(() => {});
          return true;
        }

        await interaction.reply({ content: 'Ismeretlen beállítás.', flags: ephemeral }).catch(() => {});
        return true;
      }

      if (scope === 'access') {
        if (choice === 'permit' || choice === 'reject') {
          const select = new MentionableSelectMenuBuilder()
            .setCustomId(`tv:accesspick:${choice}:${channelId}`)
            .setPlaceholder('Válassz felhasználót vagy rangot')
            .setMinValues(1)
            .setMaxValues(1);
          const row = new ActionRowBuilder().addComponents(select);
          const payload = {
            content: choice === 'permit'
              ? 'Válaszd ki, kit szeretnél engedélyezni.'
              : 'Válaszd ki, kit szeretnél tiltani.',
            components: [row],
            flags: ephemeral,
          };
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp(payload).catch(() => {});
          } else {
            await interaction.reply(payload).catch(() => {});
          }
          return true;
        }
        await interaction.reply({ content: 'Ismeretlen hozzáférési opció.', flags: ephemeral }).catch(() => {});
        return true;
      }
    }

    if (interaction.isModalSubmit()) {
      const action = scope; // rename | limit | permit | reject | transfer
      const replyFlags = MessageFlags.Ephemeral;
      if (!interaction.deferred && !interaction.replied) {
        await interaction.deferReply({ flags: replyFlags }).catch(() => {});
      }
      const respond = async (payload) => {
        const finalPayload = { flags: replyFlags, ...payload };
        if (interaction.deferred || interaction.replied) {
          return interaction.editReply(finalPayload).catch(() => interaction.followUp(finalPayload).catch(() => {}));
        }
        return interaction.reply(finalPayload).catch(() => {});
      };

      if (action === 'rename') {
        const newName = interaction.fields.getTextInputValue('name')?.trim();
        if (!newName) {
          await respond({ content: 'Adj meg egy új nevet.' });
          return true;
        }
        if (newName.length > 80) {
          await respond({ content: 'A név maximum 80 karakter lehet.' });
          return true;
        }
        const renameConfig = this.getConfigByManagedChannel(channel);
        if (renameConfig) {
          const collisionNumber = this.extractChannelNumber(newName, renameConfig);
          if (Number.isInteger(collisionNumber)) {
            const collidesWithOther = [...this.activeChannels.entries()]
              .some(([id, info]) => id !== channel.id
                && info.lobbyChannelId === renameConfig.lobbyChannelId
                && info.number === collisionNumber);
            if (collidesWithOther) {
              await respond({ content: `Ez a név már foglalt egy másik szoba által (${newName}). Válassz másikat.` });
              return true;
            }
          }
        }
        const renamed = await channel.setName(newName, `Temp voice: rename by ${member.id}`).then(() => true).catch(() => false);
        if (!renamed) {
          await respond({ content: 'Nem sikerült átnevezni a csatornát (Discord hiba).' });
          return true;
        }
        await this.updatePrefsFromChannel(channel);
        await respond({ content: `Név frissítve: ${newName}` });
        return true;
      }

      if (action === 'limit') {
        const raw = interaction.fields.getTextInputValue('limit')?.trim();
        const value = Number.parseInt(raw, 10);
        if (!Number.isFinite(value) || value < 0 || value > 99) {
          await respond({ content: 'Érvényes számot adj meg 0 és 99 között.' });
          return true;
        }
        let updatedChannel = null;
        try {
          updatedChannel = await channel.setUserLimit(value, `Temp voice: limit by ${member.id}`);
        } catch (error) {
          await respond({ content: `Nem sikerült beállítani a limitet: ${error?.message ?? error}` });
          return true;
        }

        const refreshed = await channel.fetch().catch(() => null);
        const effectiveLimit = refreshed?.userLimit ?? updatedChannel?.userLimit ?? channel.userLimit ?? 0;
        if (effectiveLimit !== value) {
          const label = effectiveLimit === 0 ? 'végtelen' : `${effectiveLimit}`;
          await respond({ content: `A limit nem frissült megfelelően. Jelenlegi limit: ${label}` });
          return true;
        }

        const label = value === 0 ? 'végtelen' : `${value}`;
        await this.updatePrefsFromChannel(updatedChannel ?? channel);
        await respond({ content: `Felhasználói limit beállítva: ${label}` });
        return true;
      }

      if (action === 'permit' || action === 'reject') {
        const raw = interaction.fields.getTextInputValue('target');
        const parsed = this.parseTargetId(raw);
        if (!parsed) {
          await respond({ content: 'Adj meg egy felhasználót vagy rangot (mention vagy ID).' });
          return true;
        }

        const { id } = parsed;
        let target = null;
        let targetType = parsed.type;

        if (targetType === 'role' || targetType === 'unknown') {
          target = guild?.roles?.cache.get(id) ?? (await guild?.roles?.fetch(id).catch(() => null));
          if (target) {
            targetType = 'role';
          }
        }

        if (!target && (targetType === 'user' || targetType === 'unknown')) {
          target = guild?.members?.cache.get(id) ?? (await guild?.members?.fetch(id).catch(() => null));
          if (target) {
            targetType = 'user';
          }
        }

        if (!target) {
          await respond({ content: 'Nem találom a megadott felhasználót vagy rangot.' });
          return true;
        }

        const overwriteTarget = target.id ?? target;
        const mention = targetType === 'role' ? `<@&${target.id}>` : `<@${target.id}>`;
        if (action === 'permit') {
          const ok = await channel.permissionOverwrites
            .edit(
              overwriteTarget,
              { Connect: true, Speak: true, Stream: true, ViewChannel: true },
              { reason: `Temp voice: permit by ${member.id}` },
            )
            .then(() => true)
            .catch(() => false);
          if (!ok) {
            await respond({ content: `Nem sikerült engedélyezni: ${mention} (Discord hiba).` });
            return true;
          }
          await this.updatePrefsFromChannel(channel);
          await respond({ content: `Engedélyezve: ${mention}` });
          return true;
        }

        if (action === 'reject') {
          const ok = await channel.permissionOverwrites
            .edit(
              overwriteTarget,
              { Connect: false, Speak: false, Stream: false },
              { reason: `Temp voice: reject by ${member.id}` },
            )
            .then(() => true)
            .catch(() => false);
          if (!ok) {
            await respond({ content: `Nem sikerült tiltani: ${mention} (Discord hiba).` });
            return true;
          }
          await this.updatePrefsFromChannel(channel);
          await respond({ content: `Tiltva: ${mention}` });
          return true;
        }
      }

      if (action === 'transfer') {
        const raw = interaction.fields.getTextInputValue('target');
        const parsed = this.parseTargetId(raw);
        if (!parsed || !parsed.id) {
          await respond({ content: 'Adj meg egy felhasználót (mention vagy ID).' });
          return true;
        }
        const newOwner = guild ? await guild.members.fetch(parsed.id).catch(() => null) : null;
        if (!newOwner) {
          await respond({ content: 'Nem találom a megadott felhasználót a szerveren.' });
          return true;
        }
        if (newOwner.user?.bot) {
          await respond({ content: 'Botnak nem adható át a tulajdonjog.' });
          return true;
        }
        if (newOwner.voice?.channelId !== channel.id) {
          await respond({ content: 'A felhasználónak ebben a szobában kell lennie az átadáshoz.' });
          return true;
        }

        const ok = await channel.permissionOverwrites
          .edit(newOwner.id, { Connect: true, Speak: true, Stream: true }, { reason: `Temp voice: transfer by ${member.id}` })
          .then(() => true)
          .catch(() => false);
        if (!ok) {
          await respond({ content: 'Nem sikerült átadni a tulajdonjogot (Discord hiba).' });
          return true;
        }
        this.setChannelOwner(channel.id, newOwner.id);
        await this.updatePrefsFromChannel(channel);
        await respond({ content: `Tulajdonos átadva: <@${newOwner.id}>` });
        return true;
      }

      await respond({ content: 'Ismeretlen művelet.' });
      return true;
    }

    return false;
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
