const { EmbedBuilder } = require('discord.js');

const STATUS_COLORS = {
  online: 0x22c55e,
  restart: 0xef4444,
  warning: 0xf59e0b,
};

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function truncateForField(text, maxLength = 1000) {
  const str = String(text ?? '').trim();
  if (!str) {
    return 'nincs adat';
  }
  if (str.length <= maxLength) {
    return str;
  }
  return `${str.slice(0, Math.max(0, maxLength - 3))}...`;
}

function formatDurationHuman(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    return 'ismeretlen';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} nap`);
  if (hours > 0) parts.push(`${hours} óra`);
  if (minutes > 0) parts.push(`${minutes} perc`);
  if (days === 0 && hours === 0) parts.push(`${seconds} mp`);

  return parts.join(' ') || '0 mp';
}

function formatMemoryLine(snapshot) {
  if (!snapshot) {
    return 'nincs adat';
  }
  return `RSS: **${snapshot.rssMb} MB** · Heap: **${snapshot.heapUsedMb}/${snapshot.heapTotalMb} MB** · External: **${snapshot.externalMb} MB**`;
}

// Describes *why* the previous process ended, in plain Hungarian, for the startup embed.
// The raw shutdownReason strings come from all over index.js (watchdog checks, uncaught
// exceptions, etc.) and are already human-readable, so we just present them with a label
// that reflects the severity of what happened.
function describePreviousSession(summary) {
  if (!summary) {
    return {
      label: 'Első indulás ezen a session-adatbázison.',
      isRestart: false,
    };
  }
  if (summary.wasClean && !summary.shutdownReason) {
    return {
      label: 'Az előző futás szabályosan, kézi leállítás/újraindítás miatt ért véget.',
      isRestart: false,
    };
  }
  if (summary.shutdownReason) {
    return {
      label: `Önvédelmi újraindítás történt. Ok: **${truncateForField(summary.shutdownReason, 300)}**`,
      isRestart: true,
    };
  }
  return {
    label: 'Az előző futás váratlanul ért véget (külső leállítás vagy összeomlás), konkrét ok nélkül.',
    isRestart: true,
  };
}

class StatusNotifier {
  constructor(client, options = {}) {
    this.client = client;
    this.channelId = parseSnowflake(options.channelId) ?? null;
    this.channelCache = null;
    this.enabled = Boolean(this.channelId);
  }

  async resolveChannel() {
    if (!this.channelId) {
      return null;
    }
    if (this.channelCache && this.client.channels.cache.has(this.channelId)) {
      return this.channelCache;
    }

    const channel = this.client.channels.cache.get(this.channelId)
      ?? await this.client.channels.fetch(this.channelId).catch(() => null);
    if (channel?.isTextBased()) {
      this.channelCache = channel;
      return channel;
    }
    this.channelCache = null;
    return null;
  }

  async send(payload, timeoutMs = 5000) {
    if (!this.enabled) {
      return false;
    }
    try {
      const channel = await this.resolveChannel();
      if (!channel) {
        return false;
      }

      let timeoutHandle;
      const timeout = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('statusNotifier timeout')), timeoutMs);
      });
      await Promise.race([channel.send(payload), timeout]).finally(() => clearTimeout(timeoutHandle));
      return true;
    } catch (error) {
      console.error(`StatusNotifier: nem sikerült rendszerüzenetet küldeni: ${error.message}`);
      return false;
    }
  }

  async sendStartupNotice({ guildCount, commandCount, previousSessionSummary }) {
    if (!this.enabled) {
      return false;
    }

    const { label, isRestart } = describePreviousSession(previousSessionSummary);
    const user = this.client.user;

    const embed = new EmbedBuilder()
      .setColor(STATUS_COLORS.online)
      .setAuthor({
        name: user?.tag ?? 'CS2 HUN Bot',
        iconURL: user?.displayAvatarURL?.({ size: 64 }) ?? undefined,
      })
      .setTitle(isRestart ? '🟢 A bot újraindult, és készen áll' : '🟢 A bot elindult, és készen áll')
      .setDescription(label)
      .addFields(
        { name: 'Szerverek', value: String(guildCount ?? 0), inline: true },
        { name: 'Betöltött parancsok', value: String(commandCount ?? 0), inline: true },
        { name: 'Node.js', value: process.version, inline: true },
      )
      .setFooter({ text: 'CS2 HUN DC BOT · rendszerfelügyelet' })
      .setTimestamp();

    return this.send({ embeds: [embed] });
  }

  async sendCrashNotice({ reason, memorySnapshot, stack, uptimeMs }) {
    if (!this.enabled) {
      return false;
    }

    const embed = new EmbedBuilder()
      .setColor(STATUS_COLORS.restart)
      .setTitle('🔴 Kritikus hiba — önvédelmi újraindítás indul')
      .setDescription(`**Ok:** ${truncateForField(reason, 500)}`)
      .addFields(
        { name: 'Futásidő az újraindításig', value: formatDurationHuman(uptimeMs), inline: true },
        { name: 'Memóriahasználat', value: formatMemoryLine(memorySnapshot), inline: false },
      );

    if (stack) {
      embed.addFields({
        name: 'Hibarészletek (stack trace)',
        value: `\`\`\`\n${truncateForField(stack, 1000)}\n\`\`\``,
        inline: false,
      });
    }

    embed
      .setFooter({ text: 'CS2 HUN DC BOT · rendszerfelügyelet' })
      .setTimestamp();

    return this.send({ embeds: [embed] });
  }

  // Kezeletlen promise-elutasításokhoz: ezek nem feltétlenül indítanak újraindítást, de valós
  // hibát jeleznek, amiről érdemes tudni - ezért kevésbé riasztó (sárga) színnel, de a teljes
  // hibaüzenettel és stack trace-szel küldjük el.
  async sendUnhandledRejectionNotice({ message, stack }) {
    if (!this.enabled) {
      return false;
    }

    const embed = new EmbedBuilder()
      .setColor(STATUS_COLORS.warning)
      .setTitle('🟡 Kezeletlen promise-hiba észlelve')
      .setDescription(`**Üzenet:** ${truncateForField(message, 500)}`)
      .setFooter({ text: 'CS2 HUN DC BOT · rendszerfelügyelet' })
      .setTimestamp();

    if (stack) {
      embed.addFields({
        name: 'Hibarészletek (stack trace)',
        value: `\`\`\`\n${truncateForField(stack, 1000)}\n\`\`\``,
        inline: false,
      });
    }

    return this.send({ embeds: [embed] });
  }
}

module.exports = StatusNotifier;
