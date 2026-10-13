// Tartós napló: két kiegészítő tábla az adatbázisban, hogy a Discordban látható naplónál ne legyen gyengébb a bizonyíték.
//
// 1) AuditLogArchive – a LogManager minden bejegyzése (új, hozzáfűzős tábla; törlés csak a megőrzési idő lejárta után).
//    Ha egy támadó kitörli a napló csatornát vagy az üzeneteit, a bejegyzések az adatbázisban megmaradnak.
// 2) MessageSnapshots – a nyilvános csatornákban írt üzenetek utolsó ismert tartalma rövid ideig (alapból 14 nap).
//    A Discord a gyorsítótárban nem lévő (pl. újraindítás előtt írt) üzenet szerkesztésekor a „régi” tartalmat nem adja
//    vissza, törlésekor se a szerzőt, se a szöveget; a pillanatképből a napló ilyenkor is meg tudja mutatni.
//    Ticketek és privát (nem mindenki által látható) csatornák üzenetei nem kerülnek bele.
//
// Mindkettő csak írás-kötegelő: az üzenetfeldolgozást nem lassítja, adatbázis-hiba esetén a naplózás megy tovább.
const { initDatabase, isDatabaseUnavailableError } = require('../database');

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const WARN_THROTTLE_MS = 10 * MINUTE_MS;
const MAX_CONTENT_LENGTH = 4000;
const MAX_ENTRY_JSON_LENGTH = 60000;

function envInt(name, fallback, min, max) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function envBool(name, fallback) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return !['0', 'false', 'off', 'no', 'nem'].includes(raw);
}

function clip(value, max) {
  const text = value === undefined || value === null ? '' : String(value);
  return text.length > max ? text.slice(0, max) : text;
}

function idOrNull(value) {
  return value === undefined || value === null || value === '' ? null : clip(value, 32);
}

class BufferedWriter {
  constructor(label, options = {}) {
    this.label = label;
    this.getDb = options.getDb ?? initDatabase;
    this.now = options.now ?? (() => Date.now());
    this.flushIntervalMs = options.flushIntervalMs ?? 3000;
    this.maxBuffer = options.maxBuffer ?? 5000;
    this.batchSize = options.batchSize ?? 100;
    this.buffer = [];
    this.flushTimer = null;
    this.maintenanceTimer = null;
    this.flushing = null;
    this.stopped = false;
    this.lastWarnAt = 0;
    this.stats = { written: 0, dropped: 0, failures: 0, lastError: null, purged: 0 };
  }

  warn(error) {
    this.stats.failures += 1;
    this.stats.lastError = error?.message ?? String(error);
    if (isDatabaseUnavailableError(error)) return;
    const now = this.now();
    if (now - this.lastWarnAt < WARN_THROTTLE_MS) return;
    this.lastWarnAt = now;
    console.warn(`${this.label} hiba: ${this.stats.lastError}`);
  }

  enqueue(row) {
    if (this.stopped) return;
    this.buffer.push(row);
    if (this.buffer.length > this.maxBuffer) {
      const overflow = this.buffer.length - this.maxBuffer;
      this.buffer.splice(0, overflow);
      this.stats.dropped += overflow;
    }
    if (this.buffer.length >= this.batchSize) {
      void this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, this.flushIntervalMs);
      this.flushTimer.unref?.();
    }
  }

  // Egyszerre egy kötegírás fut; a hibás köteg visszakerül a sor elejére (a következő próbálkozásig megmarad).
  async flush() {
    if (this.flushing) return this.flushing;
    const run = (async () => {
      while (this.buffer.length) {
        const batch = this.buffer.splice(0, this.batchSize);
        try {
          await this.writeBatch(batch);
          this.stats.written += batch.length;
        } catch (error) {
          this.buffer.unshift(...batch);
          if (this.buffer.length > this.maxBuffer) {
            const overflow = this.buffer.length - this.maxBuffer;
            this.buffer.splice(this.buffer.length - overflow, overflow);
            this.stats.dropped += overflow;
          }
          this.warn(error);
          return;
        }
      }
    })();
    // Az üres sor miatt azonnal lefutó körnél a „folyamatban” jelzés nem ragadhat be: a végén mindig töröljük.
    this.flushing = run;
    try {
      await run;
    } finally {
      if (this.flushing === run) this.flushing = null;
    }
  }

  start() {
    this.stopped = false;
    if (!this.maintenanceTimer) {
      this.maintenanceTimer = setInterval(() => {
        this.purge().catch((error) => this.warn(error));
      }, 6 * 60 * MINUTE_MS);
      this.maintenanceTimer.unref?.();
      // Az első takarítás indulás után nem sokkal (hogy ne az indítással versenyezzen).
      const first = setTimeout(() => this.purge().catch((error) => this.warn(error)), 10 * MINUTE_MS);
      first.unref?.();
    }
  }

  async stop() {
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    this.maintenanceTimer = null;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    await this.flush().catch(() => {});
    this.stopped = true;
  }
}

class AuditLogArchive extends BufferedWriter {
  constructor(options = {}) {
    super('Naplóarchívum', options);
    this.enabled = options.enabled ?? envBool('AUDIT_LOG_ARCHIVE_ENABLED', true);
    this.retentionMs = (options.retentionDays ?? envInt('AUDIT_LOG_ARCHIVE_DAYS', 180, 7, 3650)) * DAY_MS;
  }

  // A LogManager által összeállított bejegyzés (timestamp, category, action, guildId, ... metadata).
  record(entry) {
    if (!this.enabled || !entry?.action) return;
    let json = JSON.stringify(entry);
    if (json.length > MAX_ENTRY_JSON_LENGTH) {
      json = JSON.stringify({ ...entry, metadata: { truncated: true, size: json.length } });
    }
    const parsedAt = Date.parse(entry.timestamp ?? '');
    this.enqueue({
      guildId: idOrNull(entry.guildId) ?? 'unknown',
      category: clip(entry.category ?? 'general', 64),
      action: clip(entry.action, 96),
      userId: idOrNull(entry.userId),
      targetId: idOrNull(entry.targetId),
      executorId: idOrNull(entry.executorId),
      channelId: idOrNull(entry.channelId),
      messageId: idOrNull(entry.messageId),
      roleId: idOrNull(entry.roleId),
      reason: entry.reason === undefined || entry.reason === null ? null : clip(entry.reason, 2000),
      json,
      createdAt: Number.isFinite(parsedAt) ? parsedAt : this.now(),
    });
  }

  async writeBatch(rows) {
    const db = await this.getDb();
    const placeholders = rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const row of rows) {
      params.push(row.guildId, row.category, row.action, row.userId, row.targetId, row.executorId, row.channelId, row.messageId, row.roleId, row.reason, row.json, row.createdAt);
    }
    await db.run(
      `INSERT INTO audit_log_archive (guild_id, category, action, user_id, target_id, executor_id, channel_id, message_id, role_id, reason, entry_json, created_at) VALUES ${placeholders}`,
      ...params,
    );
  }

  // Az egyetlen törlés: a megőrzési időnél régebbi bejegyzések.
  async purge() {
    if (!this.enabled) return 0;
    const db = await this.getDb();
    const result = await db.run('DELETE FROM audit_log_archive WHERE created_at < ?', this.now() - this.retentionMs);
    const removed = Number(result?.changes ?? result?.affectedRows ?? 0);
    this.stats.purged += removed;
    return removed;
  }

  // Keresés az archívumban (a legújabb elöl): userId a taggal kapcsolatos, executorId a végrehajtó szerinti szűrés.
  async search({ guildId, userId = null, executorId = null, action = null, sinceMs = null, limit = 50 } = {}) {
    await this.flush();
    const db = await this.getDb();
    const where = ['guild_id = ?'];
    const params = [guildId];
    if (userId) { where.push('(user_id = ? OR target_id = ?)'); params.push(userId, userId); }
    if (executorId) { where.push('executor_id = ?'); params.push(executorId); }
    if (action) { where.push('action = ?'); params.push(action); }
    if (sinceMs) { where.push('created_at >= ?'); params.push(sinceMs); }
    const rows = await db.all(
      `SELECT id, category, action, user_id AS userId, target_id AS targetId, executor_id AS executorId, channel_id AS channelId, message_id AS messageId, reason, entry_json AS entryJson, created_at AS createdAt FROM audit_log_archive WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
      ...params,
      Math.max(1, Math.min(500, Math.floor(limit))),
    );
    return rows.map((row) => ({ ...row, createdAt: Number(row.createdAt), entry: safeParse(row.entryJson) }));
  }

  getStatus() {
    return { enabled: this.enabled, retentionDays: Math.round(this.retentionMs / DAY_MS), buffered: this.buffer.length, ...this.stats };
  }
}

function safeParse(json) {
  try { return JSON.parse(json); } catch { return null; }
}

class MessageSnapshots extends BufferedWriter {
  // options.isCapturable(message): a csatorna nyilvános-e (privát csatornák és ticketek üzenetét nem mentjük)
  constructor(options = {}) {
    super('Üzenet-pillanatkép', options);
    this.enabled = options.enabled ?? envBool('MESSAGE_SNAPSHOTS_ENABLED', true);
    this.retentionMs = (options.retentionDays ?? envInt('MESSAGE_SNAPSHOT_DAYS', 14, 1, 90)) * DAY_MS;
    this.isCapturable = options.isCapturable ?? (() => true);
    this.pending = new Map(); // messageId -> sor (még nincs kiírva)
  }

  static serializeAttachments(attachments) {
    if (!attachments || !attachments.size) return [];
    return [...attachments.values()].slice(0, 10).map((attachment) => ({
      id: attachment.id ?? null,
      name: clip(attachment.name, 200),
      size: attachment.size ?? null,
      contentType: attachment.contentType ?? null,
      url: clip(attachment.url, 500),
    }));
  }

  // Emberi szerző üzenete a szerverben; a rögzítés nem blokkol.
  record(message) {
    if (!this.enabled || !message?.id || !message.guildId || !message.author || message.author.bot || message.webhookId || message.system) return;
    let capturable = false;
    try {
      capturable = Boolean(this.isCapturable(message));
    } catch {
      capturable = false;
    }
    if (!capturable) return;
    const now = this.now();
    const row = {
      messageId: String(message.id),
      guildId: String(message.guildId),
      channelId: String(message.channelId),
      authorId: String(message.author.id),
      content: clip(message.content ?? '', MAX_CONTENT_LENGTH),
      attachmentsJson: JSON.stringify(MessageSnapshots.serializeAttachments(message.attachments)),
      createdAt: Number.isFinite(message.createdTimestamp) ? message.createdTimestamp : now,
      updatedAt: now,
    };
    this.pending.set(row.messageId, row);
    this.enqueue(row);
  }

  async writeBatch(rows) {
    const db = await this.getDb();
    const placeholders = rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const row of rows) params.push(row.messageId, row.guildId, row.channelId, row.authorId, row.content, row.attachmentsJson, row.createdAt, row.updatedAt);
    await db.run(
      `INSERT INTO message_snapshots (message_id, guild_id, channel_id, author_id, content, attachments_json, created_at, updated_at) VALUES ${placeholders}
       ON CONFLICT(message_id) DO UPDATE SET content = excluded.content, attachments_json = excluded.attachments_json, updated_at = excluded.updated_at`,
      ...params,
    );
    for (const row of rows) {
      if (this.pending.get(row.messageId) === row) this.pending.delete(row.messageId);
    }
  }

  // A mentett (vagy még ki nem írt) pillanatkép; hibánál null, a naplózás ilyenkor a régi módon megy tovább.
  async get(messageId) {
    if (!this.enabled || !messageId) return null;
    const id = String(messageId);
    const pending = this.pending.get(id);
    if (pending) return this.toSnapshot(pending);
    try {
      const db = await this.getDb();
      const row = await db.get(
        'SELECT message_id AS messageId, guild_id AS guildId, channel_id AS channelId, author_id AS authorId, content, attachments_json AS attachmentsJson, created_at AS createdAt, updated_at AS updatedAt FROM message_snapshots WHERE message_id = ?',
        id,
      );
      return row ? this.toSnapshot(row) : null;
    } catch (error) {
      this.warn(error);
      return null;
    }
  }

  toSnapshot(row) {
    let attachments = [];
    try { attachments = JSON.parse(row.attachmentsJson ?? '[]'); } catch { attachments = []; }
    return {
      messageId: row.messageId,
      guildId: row.guildId,
      channelId: row.channelId,
      authorId: row.authorId,
      content: row.content ?? '',
      attachments: Array.isArray(attachments) ? attachments : [],
      createdAt: Number(row.createdAt),
    };
  }

  // Törölt üzenet pillanatképe a naplózás után már nem kell.
  async remove(messageId) {
    if (!messageId) return;
    const id = String(messageId);
    this.pending.delete(id);
    const index = this.buffer.findIndex((row) => row.messageId === id);
    if (index >= 0) this.buffer.splice(index, 1);
    try {
      const db = await this.getDb();
      await db.run('DELETE FROM message_snapshots WHERE message_id = ?', id);
    } catch (error) {
      this.warn(error);
    }
  }

  async purge() {
    if (!this.enabled) return 0;
    const db = await this.getDb();
    const result = await db.run('DELETE FROM message_snapshots WHERE updated_at < ?', this.now() - this.retentionMs);
    const removed = Number(result?.changes ?? result?.affectedRows ?? 0);
    this.stats.purged += removed;
    return removed;
  }

  getStatus() {
    return { enabled: this.enabled, retentionDays: Math.round(this.retentionMs / DAY_MS), buffered: this.buffer.length, ...this.stats };
  }
}

module.exports = { AuditLogArchive, MessageSnapshots };
