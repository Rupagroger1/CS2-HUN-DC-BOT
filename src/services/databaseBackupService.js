const fs = require('node:fs/promises');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const {
  initDatabase,
  getDatabaseProvider,
  getDatabaseTarget,
} = require('../database');

const DEFAULT_BACKUP_TABLES = [
  'user_stats',
  'user_channel_stats',
  'giveaways',
  'giveaway_entries',
  'tickets',
  'crate_defs',
  'user_inventory',
  'credit_robbery_state',
  'temp_voice_configs',
  'temp_voice_owner_prefs',
  'credit_payout_runs',
  'shop_purchases',
  'invite_stats',
  'invite_members',
  'invite_member_sources',
  'app_state',
  // Korábban kimaradtak: a moderációs ügyek (figyelmeztetések, timeoutok, kitiltások) elvesztése a legsúlyosabb.
  'moderation_cases',
  'member_lifecycle',
  'user_steam_links',
  'lfg_posts',
  'pug_lobbies',
  'pug_players',
  'arena_players',
  'arena_duels',
  'arena_seasons',
  'arena_season_results',
  'arena_playtime',
  'user_active_effects',
  'credit_transfer_daily_totals',
];
// Nincs a listában (szándékosan): command_usage (elemzési napló), audit_log_archive (tartós napló, saját megőrzéssel) és
// message_snapshots (rövid életű pillanatképek).


// A mentés csak a kifejezett DATABASE_BACKUP_DISABLED=true (vagy 1 / yes / on / igen) értékkel kapcsolható ki. A korábbi
// DATABASE_BACKUP_ENABLED beállítást szándékosan nem olvassuk: a régi mintafájl `false` értéke sok szerveren ottmaradt, és
// csendben mentés nélkül hagyta az adatbázist.
function isBackupEnabledFromEnv(env = process.env) {
  const disabled = String(env.DATABASE_BACKUP_DISABLED ?? '').trim().toLowerCase();
  return !['true', '1', 'yes', 'on', 'igen'].includes(disabled);
}

function formatTimestampForFile(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

class DatabaseBackupService {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.intervalMs = Number.isFinite(options.intervalMs)
      ? Math.max(15 * 60 * 1000, Math.floor(options.intervalMs))
      : 6 * 60 * 60 * 1000;
    this.retention = Number.isFinite(options.retention)
      ? Math.max(1, Math.min(100, Math.floor(options.retention)))
      : 12;
    this.backupDir = options.backupDir
      ? path.resolve(options.backupDir)
      : path.join(process.cwd(), 'data', 'backups', 'database');
    this.tables = Array.isArray(options.tables) && options.tables.length
      ? [...new Set(options.tables.map((table) => String(table).trim()).filter(Boolean))]
      : DEFAULT_BACKUP_TABLES;
    this.diagnosticReporter = typeof options.diagnosticReporter === 'function'
      ? options.diagnosticReporter
      : null;
    this.timer = null;
    this.running = false;
    this.lastBackupAt = null;
    this.lastBackupPath = null;
    this.lastBackupReason = null;
    this.lastBackupError = null;
    this.lastBackupDurationMs = null;
    this.lastTableCounts = null;
    this.lastSkippedTables = [];
    this.startedAt = Date.now();
  }

  getStatus() {
    return {
      enabled: this.enabled,
      running: this.running,
      intervalMs: this.intervalMs,
      retention: this.retention,
      backupDir: this.backupDir,
      lastBackupAt: this.lastBackupAt,
      lastBackupPath: this.lastBackupPath,
      lastBackupReason: this.lastBackupReason,
      lastBackupError: this.lastBackupError,
      lastBackupDurationMs: this.lastBackupDurationMs,
      lastTableCounts: this.lastTableCounts,
      lastSkippedTables: this.lastSkippedTables,
      startedAt: this.startedAt,
    };
  }

  async collectSnapshot(reason) {
    const db = await initDatabase();
    const tables = {};
    const tableCounts = {};
    const skippedTables = [];

    for (const tableName of this.tables) {
      // Egy hiányzó / olvashatatlan tábla ne vigye el az egész mentést: kihagyjuk, és a hiba látszik az állapotban.
      try {
        const rows = await db.all(`SELECT * FROM ${tableName}`);
        tables[tableName] = rows;
        tableCounts[tableName] = Array.isArray(rows) ? rows.length : 0;
      } catch (error) {
        skippedTables.push({ table: tableName, error: String(error?.message ?? error).slice(0, 200) });
      }
    }
    if (!Object.keys(tables).length) {
      throw new Error(`Egyetlen tábla sem volt olvasható (${skippedTables[0]?.error ?? 'ismeretlen hiba'})`);
    }

    return {
      createdAt: new Date().toISOString(),
      reason,
      provider: getDatabaseProvider(),
      target: getDatabaseTarget(),
      tableCounts,
      skippedTables,
      tables,
    };
  }

  async pruneOldBackups() {
    await fs.mkdir(this.backupDir, { recursive: true });
    const entries = await fs.readdir(this.backupDir, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json.gz')) {
        continue;
      }
      const fullPath = path.join(this.backupDir, entry.name);
      const stat = await fs.stat(fullPath).catch(() => null);
      if (!stat) {
        continue;
      }
      files.push({ fullPath, mtimeMs: stat.mtimeMs });
    }

    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of files.slice(this.retention)) {
      await fs.rm(stale.fullPath, { force: true }).catch(() => {});
    }
  }

  async runBackup(reason = 'manual') {
    if (!this.enabled) {
      return {
        ok: false,
        skipped: true,
        reason: 'disabled',
        status: this.getStatus(),
      };
    }

    if (this.running) {
      return {
        ok: false,
        skipped: true,
        reason: 'already_running',
        status: this.getStatus(),
      };
    }

    this.running = true;
    const startedAt = Date.now();

    try {
      const snapshot = await this.collectSnapshot(reason);
      await fs.mkdir(this.backupDir, { recursive: true });
      const fileName = `db-backup-${formatTimestampForFile(new Date())}.json.gz`;
      const fullPath = path.join(this.backupDir, fileName);
      const tempPath = `${fullPath}.tmp`;
      const payload = Buffer.from(JSON.stringify(snapshot, null, 2));
      const compressed = gzipSync(payload, { level: 9 });

      await fs.writeFile(tempPath, compressed);
      await fs.rename(tempPath, fullPath);
      await this.pruneOldBackups();

      this.lastBackupAt = snapshot.createdAt;
      this.lastBackupPath = fullPath;
      this.lastBackupReason = reason;
      this.lastBackupError = null;
      this.lastTableCounts = snapshot.tableCounts;
      this.lastSkippedTables = snapshot.skippedTables;
      this.lastBackupDurationMs = Date.now() - startedAt;

      this.diagnosticReporter?.('info', 'database_backup', `Adatbázis backup kész: ${fileName}`, {
        reason,
        path: fullPath,
        durationMs: this.lastBackupDurationMs,
        tableCounts: snapshot.tableCounts,
        skippedTables: snapshot.skippedTables,
      });

      return {
        ok: true,
        path: fullPath,
        durationMs: this.lastBackupDurationMs,
        tableCounts: snapshot.tableCounts,
        skippedTables: snapshot.skippedTables,
      };
    } catch (error) {
      this.lastBackupError = error?.message ?? String(error ?? 'unknown');
      this.lastBackupDurationMs = Date.now() - startedAt;
      this.diagnosticReporter?.('error', 'database_backup', `Adatbázis backup hiba: ${this.lastBackupError}`, {
        reason,
        durationMs: this.lastBackupDurationMs,
      });
      return {
        ok: false,
        error: this.lastBackupError,
        durationMs: this.lastBackupDurationMs,
      };
    } finally {
      this.running = false;
    }
  }

  start() {
    if (!this.enabled || this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runBackup('scheduled');
    }, this.intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop() {
    if (!this.timer) {
      return;
    }
    clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = DatabaseBackupService;
module.exports.isBackupEnabledFromEnv = isBackupEnabledFromEnv;
