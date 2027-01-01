const fs = require('node:fs/promises');
const path = require('node:path');
const {
  initDatabase,
  withTransaction,
  getDatabaseProvider,
  getDatabaseTarget,
} = require('../database');
const { BackupWriter, backupTime, verifyBackup } = require('./backupFile');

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
  'player_praises',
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

const DAY_MS = 24 * 60 * 60 * 1000;
// A legutóbbi mentések (retention) mellett ennyi napra visszamenőleg naponta egy, és ennyi hétre visszamenőleg hetente egy
// marad: egy későn észrevett hiba elé is vissza lehet lépni, és a sűrű újraindítás sem tolja ki a régebbi mentéseket.
const DAILY_KEPT = 14;
const WEEKLY_KEPT = 8;
// A mentések együtt legfeljebb ennyi helyet foglalhatnak (a legrégebbiek mennek), de a MIN_KEPT legfrissebb mindig marad.
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MIN_KEPT = 3;

// Melyik mentések maradnak: a files időrendben csökkenő { time, size } lista; a megtartandók halmazát adja vissza.
function backupsToKeep(files, retention, { maxTotalBytes = MAX_TOTAL_BYTES } = {}) {
  const wanted = new Set(files.slice(0, retention));
  const bucket = (size, limit) => {
    const seen = new Set();
    for (const file of files) {
      const key = Math.floor(file.time / size);
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > limit) break;
      wanted.add(file);
    }
  };
  bucket(DAY_MS, DAILY_KEPT);
  bucket(7 * DAY_MS, WEEKLY_KEPT);
  const kept = new Set();
  let total = 0;
  for (const file of files) {
    if (!wanted.has(file)) continue;
    total += file.size;
    if (total > maxTotalBytes && kept.size >= MIN_KEPT) break;
    kept.add(file);
  }
  return kept;
}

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
    this.verify = options.verify ?? verifyBackup;
    this.offsite = options.offsite?.requested ? options.offsite : null; // offsiteBackup.js: titkosított másolat máshol
    this.onFinished = options.onFinished ?? null; // (ok) => …: minden mentés végén, a külső másolat után
    this.lastOffsiteAt = null;
    this.lastOffsiteError = this.offsite?.configError ?? null;
    this.offsiteTask = null;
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
      ...(this.offsite ? { offsite: { lastAt: this.lastOffsiteAt, lastError: this.lastOffsiteError } } : {}),
    };
  }

  async readTables() {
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
    return { tables, tableCounts, skippedTables };
  }

  // Minden tábla ugyanabból a pillanatból való (egy tranzakcióban olvasva): egy közben lezajló vásárlás vagy párbaj így nem
  // kerülhet félig a mentésbe. MySQL-en ez nem zárolja a táblákat, a bot közben írhat.
  async collectSnapshot(reason) {
    const createdAt = new Date().toISOString();
    const { tables, tableCounts, skippedTables } = await withTransaction('Adatbázis backup', () => this.readTables());
    return {
      createdAt,
      reason,
      provider: getDatabaseProvider(),
      target: getDatabaseTarget(),
      tableCounts,
      skippedTables,
      tables,
    };
  }

  // Kiírja a pillanatképet, majd visszaolvassa és összeveti: a fájl csak így számít kész mentésnek.
  async writeSnapshot(snapshot, fullPath) {
    const { tables, ...header } = snapshot;
    const writer = new BackupWriter(fullPath);
    try {
      await writer.start(header);
      for (const [name, rows] of Object.entries(tables)) {
        // eslint-disable-next-line no-await-in-loop
        await writer.table(name, rows);
      }
      await writer.finish({});
    } catch (error) {
      await writer.abort();
      throw error;
    }
    try {
      await this.verify(fullPath, writer.tables);
    } catch (error) {
      await fs.rm(fullPath, { force: true }).catch(() => {});
      throw new Error(`a kész mentés visszaolvasása nem sikerült: ${error.message}`);
    }
  }

  async pruneOldBackups() {
    await fs.mkdir(this.backupDir, { recursive: true });
    const entries = await fs.readdir(this.backupDir, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const fullPath = path.join(this.backupDir, entry.name);
      const time = backupTime(entry.name);
      // Leállítás miatt félbemaradt írás (egyszerre csak egy mentés fut, a mostani ekkorra már kész).
      if (time === null && entry.name.endsWith('.json.gz.tmp')) {
        await fs.rm(fullPath, { force: true }).catch(() => {});
        continue;
      }
      if (time === null) {
        continue;
      }
      const stat = await fs.stat(fullPath).catch(() => null);
      if (stat) {
        files.push({ fullPath, time, size: stat.size });
      }
    }

    files.sort((a, b) => b.time - a.time);
    const kept = backupsToKeep(files, this.retention);
    for (const file of files) {
      if (!kept.has(file)) {
        await fs.rm(file.fullPath, { force: true }).catch(() => {});
      }
    }
  }

  // A külső másolat a háttérben készül: a lassú vagy elérhetetlen tároló a mentést (és az arra várókat) nem tartja fel, a hibáját
  // a mentés-ellenőrzés (backupHealth.js) jelzi. Az előző feltöltést megvárja, hogy egyszerre csak egy fusson.
  finish(ok, fullPath = null) {
    const previous = this.offsiteTask;
    this.offsiteTask = (async () => {
      await previous;
      let done = ok;
      if (ok && this.offsite?.enabled) {
        try {
          await this.offsite.upload(fullPath);
          this.lastOffsiteAt = new Date().toISOString();
          this.lastOffsiteError = null;
        } catch (error) {
          this.lastOffsiteError = error?.message ?? String(error);
          this.diagnosticReporter?.('error', 'database_backup_offsite', `Külső mentés hiba: ${this.lastOffsiteError}`, {});
        }
      }
      if (this.offsite && this.lastOffsiteError) done = false;
      await this.onFinished?.(done);
    })().catch((error) => console.warn(`Mentés utáni teendők hibája: ${error.message}`));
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
      await this.writeSnapshot(snapshot, fullPath);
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

      this.finish(true, fullPath);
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
      this.finish(false);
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
module.exports.backupsToKeep = backupsToKeep;
module.exports.DEFAULT_BACKUP_TABLES = DEFAULT_BACKUP_TABLES;
