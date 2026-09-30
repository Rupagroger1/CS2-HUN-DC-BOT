const {
  SlashCommandBuilder,
  EmbedBuilder,
} = require('discord.js');
const fs = require('node:fs/promises');
const { performance } = require('node:perf_hooks');

const MEMORY_LIMIT_CANDIDATES = [
  '/sys/fs/cgroup/memory.max',
  '/sys/fs/cgroup/memory/memory.limit_in_bytes',
];

const CPU_LIMIT_CANDIDATES = [
  { type: 'v2', path: '/sys/fs/cgroup/cpu.max' },
  {
    type: 'v1',
    quotaPath: '/sys/fs/cgroup/cpu/cpu.cfs_quota_us',
    periodPath: '/sys/fs/cgroup/cpu/cpu.cfs_period_us',
  },
];

const STATUS_TITLE = 'Ping eredmények';

// Európából a Discord (USA) felé ~100 ms WS-ping és ~200-300 ms oda-vissza idő a normális,
// ezért a két mérésnek külön határa van: eddig jó, eddig közepes, fölötte rossz.
const WS_THRESHOLDS = { good: 150, mid: 300 };
const ROUNDTRIP_THRESHOLDS = { good: 400, mid: 800 };

const LATENCY_LEVELS = {
  good: { rank: 0, color: 0x16a34a, emoji: '<:pinggood:1445144090357530835>' },
  mid: { rank: 1, color: 0xf59e0b, emoji: '<:pingmid:1445143557240393880>' },
  bad: { rank: 2, color: 0xdc2626, emoji: '<:pingbad:1445142701526745201>' },
};

function rateLatency(ms, thresholds) {
  if (ms <= thresholds.good) return LATENCY_LEVELS.good;
  if (ms <= thresholds.mid) return LATENCY_LEVELS.mid;
  return LATENCY_LEVELS.bad;
}

function formatLatency(ms) {
  return `${Math.max(0, Math.round(ms))} ms`;
}

function formatFooterUptime(seconds) {
  const totalSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (days > 0) {
    return hours > 0 ? `${days} nap ${hours} óra` : `${days} nap`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} óra ${minutes} perc` : `${hours} óra`;
  }
  if (minutes > 0) {
    return secs > 0 ? `${minutes} perc ${secs} mp` : `${minutes} perc`;
  }
  return `${secs} mp`;
}

function formatIecBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

function formatCpuPercent(value) {
  if (!Number.isFinite(value) || value < 0) {
    return 'n/a';
  }
  if (value < 1) {
    return `${value.toFixed(2)}%`;
  }
  if (value < 10) {
    return `${value.toFixed(1)}%`;
  }
  return `${Math.round(value)}%`;
}

function formatCpuUsage(value, limitPercent) {
  const usage = formatCpuPercent(value);
  if (!Number.isFinite(limitPercent) || limitPercent <= 0) {
    return usage;
  }
  const limit = Number.isInteger(limitPercent)
    ? `${limitPercent}%`
    : `${limitPercent.toFixed(1)}%`;
  return `${usage} / ${limit}`;
}

function getAverageCpuPercent() {
  if (typeof process.cpuUsage !== 'function') {
    return null;
  }

  const uptimeMs = process.uptime() * 1000;
  if (!Number.isFinite(uptimeMs) || uptimeMs <= 0) {
    return null;
  }

  const usage = process.cpuUsage();
  const totalCpuMs = (usage.user + usage.system) / 1000;
  return (totalCpuMs / uptimeMs) * 100;
}

async function readText(filePath) {
  try {
    return (await fs.readFile(filePath, 'utf8')).trim();
  } catch {
    return null;
  }
}

function normalizeLimitBytes(rawValue) {
  if (!rawValue || rawValue === 'max') {
    return null;
  }

  const value = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  if (value >= 1024 ** 5) {
    return null;
  }

  return value;
}

async function readMemoryLimitBytes() {
  for (const candidate of MEMORY_LIMIT_CANDIDATES) {
    const raw = await readText(candidate);
    const value = normalizeLimitBytes(raw);
    if (value) {
      return value;
    }
  }
  return null;
}

async function readCpuLimitPercent() {
  for (const candidate of CPU_LIMIT_CANDIDATES) {
    if (candidate.type === 'v2') {
      const raw = await readText(candidate.path);
      if (!raw) {
        continue;
      }

      const [quotaRaw, periodRaw] = raw.split(/\s+/);
      if (!quotaRaw || !periodRaw || quotaRaw === 'max') {
        continue;
      }

      const quota = Number.parseFloat(quotaRaw);
      const period = Number.parseFloat(periodRaw);
      if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
        return (quota / period) * 100;
      }
      continue;
    }

    const [quotaRaw, periodRaw] = await Promise.all([
      readText(candidate.quotaPath),
      readText(candidate.periodPath),
    ]);

    const quota = Number.parseFloat(quotaRaw ?? '');
    const period = Number.parseFloat(periodRaw ?? '');
    if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
      return (quota / period) * 100;
    }
  }

  return null;
}

async function readRuntimeResourceSnapshot() {
  const [memoryLimitBytes, cpuLimitPercent] = await Promise.all([
    readMemoryLimitBytes(),
    readCpuLimitPercent(),
  ]);

  return {
    cpuPercent: getAverageCpuPercent(),
    cpuLimitPercent,
    memoryLimitBytes,
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Megmutatja, milyen gyorsan reagál a bot.'),

  async execute(interaction) {
    const start = performance.now();
    let reply = null;

    try {
      const response = await interaction.reply({ content: 'Pingelés...', withResponse: true });
      reply = response?.resource?.message ?? null;
      if (!reply) {
        reply = await interaction.fetchReply().catch(() => null);
      }
    } catch (error) {
      if (interaction.deferred || interaction.replied) {
        reply = await interaction.fetchReply().catch(() => null);
      } else {
        throw error;
      }
    }

    const messageRoundtrip = reply
      ? reply.createdTimestamp - interaction.createdTimestamp
      : Math.max(0, Math.round(performance.now() - start));
    // Újraindítás után az első heartbeat-ig (~40 mp) a WS-ping még -1, ezt nem írjuk ki 0 ms-nak.
    const rawGatewayPing = interaction.client.ws.ping;
    const gatewayPing = Number.isFinite(rawGatewayPing) && rawGatewayPing >= 0 ? Math.round(rawGatewayPing) : null;
    const gatewayLevel = gatewayPing === null ? null : rateLatency(gatewayPing, WS_THRESHOLDS);
    const roundtripLevel = rateLatency(messageRoundtrip, ROUNDTRIP_THRESHOLDS);
    const overallLevel = gatewayLevel && gatewayLevel.rank > roundtripLevel.rank ? gatewayLevel : roundtripLevel;
    const gatewayLine = gatewayLevel
      ? `${gatewayLevel.emoji} Élő kapcsolat (WS): \`${formatLatency(gatewayPing)}\``
      : '⏳ Élő kapcsolat (WS): `mérés alatt`';
    const rssBytes = process.memoryUsage().rss;
    const runtimeResources = await readRuntimeResourceSnapshot();
    const resourceLines = [
      `🖥️ CPU használat: ${formatCpuUsage(runtimeResources.cpuPercent, runtimeResources.cpuLimitPercent)}`,
      `💾 Memória használat: ${formatIecBytes(rssBytes)}${runtimeResources.memoryLimitBytes ? ` / ${formatIecBytes(runtimeResources.memoryLimitBytes)}` : ''}`,
    ].join('\n');

    const embed = new EmbedBuilder()
      .setColor(overallLevel.color)
      .setTitle(STATUS_TITLE)
      .addFields(
        {
          name: 'Válaszidők:',
          value: [
            gatewayLine,
            `${roundtripLevel.emoji} Üzenet oda-vissza: \`${formatLatency(messageRoundtrip)}\``,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Erőforrások:',
          value: resourceLines,
          inline: true,
        },
      )
      .setFooter({ text: `Üzemidő: ${formatFooterUptime(process.uptime())}` });

    try {
      await interaction.editReply({ content: null, embeds: [embed] });
    } catch (error) {
      if (String(error?.message ?? '').includes('Invalid Webhook Token')) {
        return;
      }
      throw error;
    }
  },
};
