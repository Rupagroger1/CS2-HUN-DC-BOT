// Az adatbázis-mentés ellenőrzése: ha ki van kapcsolva, hibázik, vagy régóta nem készült friss mentés, az adminisztrátorok a
// biztonsági csatornában riasztást kapnak (ugyanarról a problémáról 12 óránként legfeljebb egyet). A mentés hallgatólagos
// hibája eddig csak a konzolon látszott, ezért akár hetekig észrevétlen maradhatott.
const { EmbedBuilder } = require('discord.js');
const { FOADMIN_ROLE_IDS } = require('./commandAccess');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const ALERT_COOLDOWN_MS = 12 * HOUR_MS;
const FIRST_CHECK_MS = 15 * MINUTE_MS;
const CHECK_INTERVAL_MS = HOUR_MS;

class BackupHealthMonitor {
  // deps: { client, service (DatabaseBackupService), alertChannelId, now() }
  constructor(deps = {}) {
    this.client = deps.client;
    this.service = deps.service;
    this.alertChannelId = deps.alertChannelId ?? null;
    this.now = deps.now ?? (() => Date.now());
    this.lastAlertAt = new Map(); // probléma-kulcs -> utolsó riasztás
    this.timer = null;
    this.firstTimer = null;
  }

  start() {
    if (!this.firstTimer) {
      this.firstTimer = setTimeout(() => {
        this.check().catch(() => {});
        this.timer = setInterval(() => this.check().catch(() => {}), CHECK_INTERVAL_MS);
        this.timer.unref?.();
      }, FIRST_CHECK_MS);
      this.firstTimer.unref?.();
    }
  }

  stop() {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.timer) clearInterval(this.timer);
    this.firstTimer = null;
    this.timer = null;
  }

  // A jelenlegi problémák: [{ key, title, text, ping }]
  evaluate() {
    const status = this.service?.getStatus?.() ?? {};
    const now = this.now();
    const issues = [];
    if (status.enabled === false) {
      issues.push({
        key: 'disabled',
        title: 'Az adatbázis-mentés ki van kapcsolva',
        text: 'A bot semmilyen mentést nem készít (`DATABASE_BACKUP_DISABLED=true` van beállítva). Ha az adatbázis megsérül vagy adat vész el, nincs mihez visszatérni. Töröld ezt a sort a szerver `.env` fájljából, majd indítsd újra a botot.',
        ping: true,
      });
      return issues;
    }
    if (status.lastBackupError) {
      issues.push({
        key: 'failed',
        title: 'Az adatbázis-mentés hibázik',
        text: `Az utolsó mentés sikertelen volt: ${String(status.lastBackupError).slice(0, 300)}. Addig nem készül új mentés, amíg a hiba fennáll.`,
        ping: true,
      });
    } else {
      const maxAgeMs = Math.max(24 * HOUR_MS, (status.intervalMs ?? 6 * HOUR_MS) * 2);
      const reference = status.lastBackupAt ? Date.parse(status.lastBackupAt) : (status.startedAt ?? now);
      if (Number.isFinite(reference) && now - reference > maxAgeMs && !status.running) {
        issues.push({
          key: 'stale',
          title: 'Régóta nem készült adatbázis-mentés',
          text: status.lastBackupAt
            ? `Az utolsó sikeres mentés ideje: <t:${Math.floor(reference / 1000)}:R>, pedig legalább ${Math.round((status.intervalMs ?? 0) / HOUR_MS) || 6} óránként kellene készülnie.`
            : 'A bot indulása óta még egyetlen mentés sem készült.',
          ping: true,
        });
      }
    }
    if (status.offsite?.lastError) {
      issues.push({
        key: 'offsite',
        title: 'A külső mentés nem sikerült',
        text: `A helyi mentés elkészült, de a másolata nem jutott el a külső tárolóba: ${String(status.offsite.lastError).slice(0, 300)}. Ha a bot tárhelye most veszne el, a legfrissebb adatok is vele vesznének. Teendő: \`docs/kulso-szolgaltatasok.md\`.`,
        ping: true,
      });
    }
    if (Array.isArray(status.lastSkippedTables) && status.lastSkippedTables.length) {
      issues.push({
        key: 'tables',
        title: 'A mentésből táblák maradtak ki',
        text: `Nem olvasható tábla: ${status.lastSkippedTables.map((item) => `\`${item.table}\``).join(', ')}. A többi tábla mentése elkészült.`,
        ping: false,
      });
    }
    return issues;
  }

  async check() {
    const sent = [];
    for (const issue of this.evaluate()) {
      const now = this.now();
      if (now - (this.lastAlertAt.get(issue.key) ?? 0) < ALERT_COOLDOWN_MS) continue;
      this.lastAlertAt.set(issue.key, now);
      if (await this.sendAlert(issue)) sent.push(issue.key);
    }
    return sent;
  }

  async sendAlert(issue) {
    const channel = this.alertChannelId
      ? (this.client.channels.cache.get(this.alertChannelId) ?? await this.client.channels.fetch(this.alertChannelId).catch(() => null))
      : null;
    if (!channel?.isTextBased?.()) {
      console.warn(`Mentés-ellenőrzés: ${issue.title} (a riasztási csatorna nem elérhető).`);
      return false;
    }
    const roles = issue.ping ? [...FOADMIN_ROLE_IDS] : [];
    const message = await channel.send({
      content: issue.ping ? `⚠️ **Mentés-riasztás** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim() : undefined,
      embeds: [new EmbedBuilder().setColor(issue.ping ? 0xef4444 : 0xf59e0b).setTitle(`💾 ${issue.title}`).setDescription(issue.text).setTimestamp(new Date(this.now()))],
      allowedMentions: { parse: [], roles },
    }).catch(() => null);
    return Boolean(message);
  }
}

module.exports = { BackupHealthMonitor };
