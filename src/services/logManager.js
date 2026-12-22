const { Events } = require('discord.js');
const { buildLogMessage } = require('./logCards');

// A napló kézbesítése: sorba állítás indulásig, kategória szerinti csatorna, küldés. A bejegyzések kinézete
// a logCards.js-ben van.

const ACTION_LABELS = {
  message_create: 'Új üzenet',
  admin_command: 'Admin parancs',
  member_warn: 'Figyelmeztetés',
};

const BOT_DELETION_TTL_MS = 2 * 60 * 1000;
const MODERATOR_ACTION_TTL_MS = 60 * 1000;

class LogManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.defaultChannelIds = this.prepareIdList(options.defaultChannelIds);
    this.categoryChannelIds = this.prepareCategoryMap(options.categoryChannelIds);
    this.channelCache = new Map();
    // Tartós archívum (adatbázis): a bejegyzések akkor is megmaradnak, ha a napló csatornát vagy üzeneteit kitörlik.
    this.archive = options.archive ?? null;
    this.queue = [];
    this.ready = false;
    this.botDeletions = new Map(); // messageId -> { reason, silent, at }
    this.moderatorActions = new Map(); // targetId -> { moderatorId, at }

    if (client) {
      client.once(Events.ClientReady, () => {
        this.ready = true;
        this.flushQueue().catch((error) => {
          console.error(`LogManager queue flush hiba: ${error.message}`);
        });
      });
    }
  }

  prepareIdList(rawIds) {
    if (!rawIds) {
      return [];
    }

    const normalized = Array.isArray(rawIds) ? rawIds : [rawIds];
    return [...new Set(
      normalized
        .map((id) => (typeof id === 'string' ? id.trim() : String(id).trim()))
        .filter((value) => /^\d{17,20}$/.test(value)),
    )];
  }

  prepareCategoryMap(rawMap) {
    const map = new Map();
    const entries = rawMap instanceof Map
      ? [...rawMap.entries()]
      : (rawMap && typeof rawMap === 'object' ? Object.entries(rawMap) : []);
    for (const [key, ids] of entries) {
      const normalizedKey = typeof key === 'string' ? key.trim().toLowerCase() : '';
      const preparedIds = this.prepareIdList(ids);
      if (normalizedKey && preparedIds.length > 0) {
        map.set(normalizedKey, preparedIds);
      }
    }
    return map;
  }

  normalizeCategory(category) {
    return typeof category === 'string' && category.trim()
      ? category.trim().toLowerCase()
      : 'general';
  }

  // A bot által törölt üzenetek: a törlési napló ebből tudja, hogy a bot törölte és miért. A silent törlésről
  // (pl. /törlés) a törlést végző modul maga ír összesítőt, ezért arról nincs külön bejegyzés.
  noteBotDeletion(messageIds, reason, { silent = false } = {}) {
    const now = Date.now();
    for (const [id, value] of this.botDeletions) {
      if (now - value.at > BOT_DELETION_TTL_MS) this.botDeletions.delete(id);
    }
    for (const id of [].concat(messageIds ?? [])) {
      if (id) this.botDeletions.set(String(id), { reason: reason ?? null, silent, at: now });
    }
  }

  takeBotDeletion(messageId) {
    const value = this.botDeletions.get(String(messageId ?? ''));
    if (!value || Date.now() - value.at > BOT_DELETION_TTL_MS) return null;
    this.botDeletions.delete(String(messageId));
    return value;
  }

  // Adminisztrátor kérésére a bot hajt végre valamit (pl. /admin kirúgás, riasztás gombja): az audit log a botot
  // mutatja végrehajtónak, a naplóban viszont az adminisztrátornak kell látszania.
  noteModeratorAction(targetId, moderatorId) {
    const now = Date.now();
    for (const [id, value] of this.moderatorActions) {
      if (now - value.at > MODERATOR_ACTION_TTL_MS) this.moderatorActions.delete(id);
    }
    if (targetId && moderatorId) {
      this.moderatorActions.set(String(targetId), { moderatorId: String(moderatorId), at: now });
    }
  }

  peekModeratorAction(targetId) {
    const value = this.moderatorActions.get(String(targetId ?? ''));
    return value && Date.now() - value.at <= MODERATOR_ACTION_TTL_MS ? value.moderatorId : null;
  }

  // Ha a bot hajtotta végre: a kérő adminisztrátor, különben "automatikus" jelölés.
  attributeExecutor(executorId, targetId) {
    const botId = this.client?.user?.id ?? null;
    if (!executorId || executorId !== botId) {
      return { executorId: executorId ?? null, automated: false };
    }
    const moderatorId = this.peekModeratorAction(targetId);
    return moderatorId ? { executorId: moderatorId, automated: false } : { executorId, automated: true };
  }

  // Ugyanabba a csatorná(k)ba mennek-e a két kategória bejegyzései (duplikáció elkerüléséhez).
  sharesRoute(categoryA, categoryB) {
    const a = this.getChannelIds(categoryA);
    const b = this.getChannelIds(categoryB);
    return a.length === b.length && a.every((id) => b.includes(id));
  }

  async log(category, action, payload = {}) {
    const normalizedCategory = this.normalizeCategory(category);
    if (!action) {
      return;
    }

    const entry = this.buildEntry(normalizedCategory, action, payload);
    if (!entry) {
      return;
    }
    // Egy idegen szerver eseménye (a bot nyilvános, máshová is meghívható) nem kerül a mi naplónkba és archívumunkba.
    if (this.guildId && entry.guildId && String(entry.guildId) !== String(this.guildId)) {
      return;
    }

    // Az archívum a csatorna-kézbesítéstől függetlenül ír: hiba itt sem akaszthatja meg a naplózást.
    try {
      this.archive?.record(entry);
    } catch (error) {
      console.error(`Naplóarchívum hiba: ${error.message}`);
    }

    if (!this.ready) {
      this.queue.push(entry);
      return;
    }

    await this.dispatch(entry);
  }

  buildEntry(category, action, payload) {
    const base = {
      timestamp: new Date().toISOString(),
      category,
      action,
    };

    const keys = [
      'guildId',
      'channelId',
      'messageId',
      'userId',
      'targetId',
      'roleId',
      'executorId',
      'reason',
      'count',
    ];

    for (const key of keys) {
      if (payload[key] !== undefined && payload[key] !== null) {
        base[key] = payload[key];
      }
    }

    if (!base.guildId && this.guildId) {
      base.guildId = this.guildId;
    }

    if (payload.metadata && Object.keys(payload.metadata).length > 0) {
      base.metadata = this.sanitizeValue(payload.metadata);
    }

    return base;
  }

  sanitizeValue(value, depth = 0) {
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === 'string') {
      return value.length <= 2000 ? value : `${value.slice(0, 1997)}...`;
    }

    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }

    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'bigint') {
      return value.toString();
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (Array.isArray(value)) {
      if (depth >= 4) {
        return value.length;
      }
      return value.slice(0, 25).map((item) => this.sanitizeValue(item, depth + 1));
    }

    if (typeof value === 'object') {
      if (depth >= 4) {
        return Object.keys(value).length;
      }
      const entries = Object.entries(value)
        .slice(0, 25)
        .map(([key, val]) => [key, this.sanitizeValue(val, depth + 1)])
        .filter(([, val]) => val !== undefined);
      return Object.fromEntries(entries);
    }

    return String(value);
  }

  async dispatch(entry) {
    const channelIds = this.getChannelIds(entry.category);
    if (channelIds.length === 0) {
      return;
    }

    const payload = buildLogMessage(
      entry,
      { client: this.client, guildId: entry.guildId ?? this.guildId },
      { label: ACTION_LABELS[entry.action] ?? entry.action },
    );
    if (!payload) {
      return;
    }

    let delivered = false;
    for (const channelId of channelIds) {
      if (await this.sendToChannel(channelId, payload)) {
        delivered = true;
      }
    }

    // Ha a kategória külön csatornába megy, de az nem elérhető (törölték, elveszett a hozzáférés), a bejegyzés
    // ne vesszen el: a közös naplócsatornába kerül.
    if (!delivered && this.categoryChannelIds.has(entry.category)) {
      for (const channelId of this.defaultChannelIds) {
        if (!channelIds.includes(channelId)) {
          await this.sendToChannel(channelId, payload);
        }
      }
    }
  }

  // A napló valamelyik kategóriájának célcsatornája-e (a törlésüket riasztással jelezzük).
  isLogChannelId(channelId) {
    const id = String(channelId ?? '');
    if (!id) return false;
    if (this.defaultChannelIds.includes(id)) return true;
    for (const ids of this.categoryChannelIds.values()) {
      if (ids.includes(id)) return true;
    }
    return false;
  }

  getChannelIds(category) {
    const normalized = this.normalizeCategory(category);
    if (this.categoryChannelIds.has(normalized)) {
      return this.categoryChannelIds.get(normalized) ?? [];
    }
    return this.defaultChannelIds;
  }

  async resolveChannel(channelId) {
    if (!channelId) {
      return null;
    }

    const cached = this.channelCache.get(channelId);
    // discord.js v14 channel objects no longer expose a `.deleted` property (it's always
    // undefined), so that check never actually evicted a stale cache entry after the channel
    // was deleted in Discord - this pipeline would then keep failing silently forever. The
    // client's own channel cache is authoritative: discord.js removes an entry from it on
    // ChannelDelete, so checking membership there is the correct staleness check.
    if (cached && this.client.channels.cache.has(channelId)) {
      return cached;
    }
    if (cached) {
      this.channelCache.delete(channelId);
    }

    try {
      const fromCache = this.client.channels.cache.get(channelId);
      if (fromCache) {
        this.channelCache.set(channelId, fromCache);
        return fromCache;
      }

      const fetched = await this.client.channels.fetch(channelId);
      if (fetched) {
        this.channelCache.set(channelId, fetched);
        return fetched;
      }
    } catch (error) {
      console.error(`Nem sikerült lekérni a log csatornát (${channelId}): ${error.message}`);
    }

    return null;
  }

  // true, ha a bejegyzés kikerült a csatornába.
  async sendToChannel(channelId, payload) {
    const channel = await this.resolveChannel(channelId);
    if (!channel || !channel.isTextBased()) {
      return false;
    }

    return channel.send(payload).then(() => true).catch((error) => {
      console.error(`Nem sikerült elküldeni a log üzenetet (${channelId}): ${error.message}`);
      // Defense in depth: if the send failed (e.g. Unknown Channel, missing access), don't
      // keep serving a possibly-stale cached channel object next time.
      this.channelCache.delete(channelId);
      return false;
    });
  }

  async flushQueue() {
    if (!this.queue.length) {
      return;
    }

    const pending = [...this.queue];
    this.queue.length = 0;

    for (const entry of pending) {
      await this.dispatch(entry).catch((error) => {
        console.error(`LogManager flush hiba: ${error.message}`);
      });
    }
  }
}

module.exports = LogManager;
