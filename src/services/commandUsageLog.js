// Parancshasználat-napló: minden elinduló slash parancs egy sort kap a command_usage táblában
// (parancs, alparancs, szerver, felhasználó, időpont), hogy kiderüljön, mit használnak és mit nem.
//
// A rögzítés csak memóriába ír; percenként egy-egy több soros INSERT menti el a puffert, így egy
// parancs sosem vár az adatbázisra. A sor kulcsa az interakció azonosítója, ezért egy újrapróbált
// mentés (pl. kapcsolatbontás után) sem rögzíti kétszer ugyanazt a hívást.
const { initDatabase, getDatabaseProvider, isDatabaseUnavailableError } = require('../database');

const FLUSH_INTERVAL_MS = 60_000;
const INSERT_CHUNK_SIZE = 200;
const MAX_PENDING = 5_000;
const RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = DAY_MS;
// Az első takarítás kicsit később fut, ne az indulás amúgy is zsúfolt perceiben.
const CLEANUP_STARTUP_DELAY_MS = 10 * 60 * 1000;
const WARN_INTERVAL_MS = 30 * 60 * 1000;

function readSubcommand(interaction) {
  try {
    const group = interaction.options?.getSubcommandGroup?.(false) ?? null;
    const subcommand = interaction.options?.getSubcommand?.(false) ?? null;
    const value = [group, subcommand].filter(Boolean).join(' ');
    return value ? value.slice(0, 64) : null;
  } catch {
    return null;
  }
}

class CommandUsageLog {
  constructor() {
    this.pending = [];
    this.droppedCount = 0;
    this.flushTimer = null;
    this.flushInflight = null;
    this.nextCleanupAt = Date.now() + CLEANUP_STARTUP_DELAY_MS;
    this.lastWarnAt = 0;
  }

  // A pufferelés az indulás előtt is működik; a mentés az init() után indul.
  init() {
    if (this.flushTimer) {
      return;
    }
    this.flushTimer = setInterval(() => {
      void this.tick();
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();
  }

  stop() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
    }
    this.flushTimer = null;
  }

  record(interaction) {
    if (!interaction?.id || !interaction.guildId || !interaction.user?.id || interaction.user.bot) {
      return;
    }
    if (this.pending.length >= MAX_PENDING) {
      this.droppedCount += 1;
      return;
    }
    this.pending.push({
      interactionId: interaction.id,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      commandName: String(interaction.commandName ?? 'unknown').slice(0, 64),
      subcommand: readSubcommand(interaction),
      usedAt: interaction.createdTimestamp ?? Date.now(),
    });
  }

  async tick() {
    try {
      await this.flush();
      if (Date.now() >= this.nextCleanupAt) {
        this.nextCleanupAt = Date.now() + CLEANUP_INTERVAL_MS;
        await this.cleanup();
      }
    } catch (error) {
      // Adatbázis-kiesésnél a sorok a pufferben maradnak; a kiesést az adatbázis-modul jelzi.
      if (!isDatabaseUnavailableError(error)) {
        this.warn(`Parancsnapló mentése sikertelen: ${error.message}`);
      }
    }
    if (this.droppedCount > 0) {
      this.warn(`Parancsnapló: megtelt a puffer, ${this.droppedCount} hívás nem került rögzítésre.`);
      this.droppedCount = 0;
    }
  }

  warn(message) {
    const now = Date.now();
    if (now - this.lastWarnAt < WARN_INTERVAL_MS) {
      return;
    }
    this.lastWarnAt = now;
    console.warn(message);
  }

  flush() {
    if (this.flushInflight) {
      return this.flushInflight;
    }
    if (!this.pending.length) {
      return Promise.resolve();
    }
    this.flushInflight = this.writePending().finally(() => {
      this.flushInflight = null;
    });
    return this.flushInflight;
  }

  async writePending() {
    const rows = this.pending;
    this.pending = [];
    let written = 0;
    try {
      const db = await initDatabase();
      const insertVerb = getDatabaseProvider() === 'mysql' ? 'INSERT IGNORE' : 'INSERT OR IGNORE';
      for (; written < rows.length; written += INSERT_CHUNK_SIZE) {
        const chunk = rows.slice(written, written + INSERT_CHUNK_SIZE);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
        const params = chunk.flatMap((row) => [
          row.interactionId,
          row.guildId,
          row.userId,
          row.commandName,
          row.subcommand,
          row.usedAt,
        ]);
        await db.run(
          `${insertVerb} INTO command_usage (interaction_id, guild_id, user_id, command_name, subcommand, used_at) VALUES ${placeholders}`,
          params,
        );
      }
    } catch (error) {
      // A még meg nem írt sorok visszakerülnek a puffer elejére a következő körre.
      const restored = rows.slice(written).concat(this.pending);
      this.droppedCount += Math.max(0, restored.length - MAX_PENDING);
      this.pending = restored.slice(0, MAX_PENDING);
      throw error;
    }
  }

  async cleanup() {
    const db = await initDatabase();
    await db.run('DELETE FROM command_usage WHERE used_at < ?', Date.now() - RETENTION_DAYS * DAY_MS);
  }
}

module.exports = { CommandUsageLog };
