// /admin ping – a bot válaszideje. 2026-11-18-ig önálló /ping volt; a tagok listájáról az /admin alá került (30 nap alatt
// csak 2 ember, az adminok használták). A tulajdonos kérésére (2026-11-18) ugyanúgy néz ki és ugyanúgy mér, mint a régi
// /ping: klasszikus embed (Ping eredmények, Válaszidők, jelerősség-emojik, üzemidő a láblécben), Újramérés gombbal, a
// csatornában mindenki látja. A jogosultságot az /admin ellenőrzi (Próbaidős admintól), a válasz ezért nem a közös
// admin-kártya (res), hanem a régi üzenet.
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const { performance } = require('node:perf_hooks');
const { initDatabase } = require('../database');

const STATUS_TITLE = 'Ping eredmények';

// Európából a Discord (USA) felé ~100 ms WS-ping és ~200-300 ms oda-vissza idő a normális,
// ezért a két mérésnek külön határa van: eddig jó, eddig közepes, fölötte rossz.
const WS_THRESHOLDS = { good: 150, mid: 300 };
const ROUNDTRIP_THRESHOLDS = { good: 400, mid: 800 };
const DATABASE_THRESHOLDS = { good: 150, mid: 400 };
const REFRESH_BUTTON_ID = 'ping:refresh';
const REFRESH_WINDOW_MS = 60_000;
const REFRESH_COOLDOWN_MS = 3_000;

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

async function measureDatabaseLatency() {
  const startedAt = performance.now();
  try {
    const db = await initDatabase();
    await db.get('SELECT 1 AS ok');
    return Math.round(performance.now() - startedAt);
  } catch {
    return null;
  }
}

async function buildPingEmbed(interaction, messageRoundtrip) {
  // Újraindítás után az első heartbeat-ig (~40 mp) a WS-ping még -1, ezt nem írjuk ki 0 ms-nak.
  const rawGatewayPing = interaction.client?.ws?.ping;
  const gatewayPing = Number.isFinite(rawGatewayPing) && rawGatewayPing >= 0 ? Math.round(rawGatewayPing) : null;
  const databasePing = await measureDatabaseLatency();

  const gatewayLevel = gatewayPing === null ? null : rateLatency(gatewayPing, WS_THRESHOLDS);
  const roundtripLevel = rateLatency(messageRoundtrip, ROUNDTRIP_THRESHOLDS);
  const databaseLevel = databasePing === null ? null : rateLatency(databasePing, DATABASE_THRESHOLDS);
  const overallLevel = [gatewayLevel, roundtripLevel, databaseLevel]
    .filter(Boolean)
    .reduce((worst, level) => (level.rank > worst.rank ? level : worst), LATENCY_LEVELS.good);

  const latencyLines = [
    gatewayLevel
      ? `${gatewayLevel.emoji} Élő kapcsolat (WS): \`${formatLatency(gatewayPing)}\``
      : '⏳ Élő kapcsolat (WS): `mérés alatt`',
    `${roundtripLevel.emoji} Üzenet oda-vissza: \`${formatLatency(messageRoundtrip)}\``,
    databaseLevel
      ? `${databaseLevel.emoji} Adatbázis: \`${formatLatency(databasePing)}\``
      : `${LATENCY_LEVELS.bad.emoji} Adatbázis: \`nem elérhető\``,
  ];

  const embed = new EmbedBuilder()
    .setColor(overallLevel.color)
    .setTitle(STATUS_TITLE)
    .setDescription(overallLevel.rank === 0
      ? 'Minden rendben, a bot gyorsan reagál.'
      : overallLevel.rank === 1
        ? 'A bot működik, de egy kicsit lassabb a szokásosnál.'
        : 'A bot lassan válaszol, lehet, hogy átmeneti probléma van.')
    .addFields({ name: 'Válaszidők', value: latencyLines.join('\n'), inline: true })
    .setFooter({ text: `Üzemidő: ${formatFooterUptime(process.uptime())}` })
    .setTimestamp();

  return embed;
}

function buildRefreshRow(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(REFRESH_BUTTON_ID)
      .setLabel('Újramérés')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

async function ping(interaction) {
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

  try {
    const embed = await buildPingEmbed(interaction, messageRoundtrip);
    reply = await interaction.editReply({ content: null, embeds: [embed], components: [buildRefreshRow()] });
  } catch (error) {
    if (String(error?.message ?? '').includes('Invalid Webhook Token')) {
      return;
    }
    throw error;
  }

  if (!reply?.createMessageComponentCollector) {
    return;
  }

  // Az újramérés a parancs lefutása után is él egy percig (csak a hívónak).
  const collector = reply.createMessageComponentCollector({
    filter: (component) => component.customId === REFRESH_BUTTON_ID && component.user.id === interaction.user.id,
    time: REFRESH_WINDOW_MS,
  });
  let lastRefreshAt = 0;

  collector.on('collect', async (button) => {
    if (Date.now() - lastRefreshAt < REFRESH_COOLDOWN_MS) {
      await button.reply({ content: 'Egy pillanat, az előző mérés még friss.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    lastRefreshAt = Date.now();

    try {
      // Az újramérésnél nincs új üzenet, ezért a gomb nyugtázásának (deferUpdate) saját idejét mérjük.
      const startedAt = performance.now();
      await button.deferUpdate();
      const roundtrip = Math.round(performance.now() - startedAt);
      const embed = await buildPingEmbed(interaction, roundtrip);
      await interaction.editReply({ embeds: [embed], components: [buildRefreshRow()] });
    } catch (error) {
      if (!String(error?.message ?? '').includes('Invalid Webhook Token')) {
        console.error(`Ping újramérés hiba: ${error.message}`);
      }
    }
  });

  collector.on('end', async () => {
    await interaction.editReply({ components: [] }).catch(() => {});
  });
}

module.exports = {
  handlers: {
    ping,
  },
};
