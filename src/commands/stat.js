const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const {
  getFaceitStatsBySteamId,
  isFaceitConfigured,
  FaceitServiceError,
} = require('../services/faceit');
const {
  getCs2StatsBySteamId,
  isSteamConfigured,
  SteamServiceError,
} = require('../services/steam');

const FACEIT_COLOR = 0xfe8c22;
const CS2_COLOR = 0x1b2838;
const PLATFORM_FACEIT = 'faceit';
const PLATFORM_CS2 = 'cs2';
const COLOR_GOOD = 0x16a34a;
const COLOR_WARN = 0xf59e0b;
const COLOR_BAD = 0xdc2626;
const YES_EMOJI = '<:yes:1435715067923534048>';
const NO_EMOJI = '<:no:1435715069265711124>';
const STEAM_PROFILE_ICON = '<:steamicon:1435724227524169874>';
const STEAM_ID_ICON = '<:steamid:1435724951767220254>';
const HEADSHOT_EMOJI = '<:headshot:1436050599085867029>';
const KILLS_EMOJI = '<:SKULL:1462459532885229774>';
const DEATHS_EMOJI = '<:Deaths:1462459036250411018>';
const KNIFE_EMOJI = '<:knifekill:1436033542743392257>';
const CLOCK_EMOJI = '<:clock:1462461032009044284>';
const CALENDAR_EMOJI = '<:calendar:1462461861487448226>';
const MVP_EMOJI = '<:MVP:1462462099186913454>';
const STARS_EMOJI = '<:stars:1462461560130637876>';
const GRAPH_EMOJI = '<:graph:1462463246161281186>';
const STATUS_OK = YES_EMOJI;
const STATUS_FAIL = NO_EMOJI;

function formatNumber(value, fractionDigits = 0) {
  if (value == null) return 'N/A';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'N/A';
  const formatter = new Intl.NumberFormat('hu-HU', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return formatter.format(numeric);
}

function formatPercent(value, fractionDigits = 1) {
  if (value == null) return 'N/A';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'N/A';
  return `${formatNumber(numeric, fractionDigits)}%`;
}

function buildRecentResultsLine(results = []) {
  if (!Array.isArray(results) || !results.length) {
    return 'Nincs adat';
  }
  return results
    .slice(-10)
    .map((entry) => (entry === '1' || entry === 1 ? YES_EMOJI : NO_EMOJI))
    .join(' ');
}

function formatPlainNumber(value, fractionDigits = 0) {
  if (value == null) return 'N/A';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'N/A';
  return numeric.toFixed(fractionDigits);
}

function formatPlainPercent(value, fractionDigits = 1) {
  const formatted = formatPlainNumber(value, fractionDigits);
  return formatted === 'N/A' ? formatted : `${formatted} %`;
}

function formatDateTime(timestampSeconds) {
  if (!timestampSeconds) return 'N/A';
  const date = new Date(Number(timestampSeconds) * 1000);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleString('hu-HU', { dateStyle: 'long', timeStyle: 'short' });
}

function formatPlaytime(seconds) {
  if (seconds == null) return 'N/A';
  const numeric = Number(seconds);
  if (!Number.isFinite(numeric) || numeric < 0) return 'N/A';
  const totalMinutes = Math.round(numeric / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return `${formatNumber(hours)} óra ${formatNumber(minutes)} perc`;
  }
  if (hours > 0) {
    return `${formatNumber(hours)} óra`;
  }
  return `${formatNumber(minutes)} perc`;
}

function formatDateFromDaysAgo(days) {
  if (days == null) return null;
  const numeric = Number(days);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  const date = new Date(Date.now() - (numeric * 24 * 60 * 60 * 1000));
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('hu-HU', { dateStyle: 'long' });
}

function formatBanStatus(flag) {
  if (flag == null) return 'N/A';
  return flag ? STATUS_OK : STATUS_FAIL;
}

function formatEconomyBan(status) {
  if (!status) return 'N/A';
  const normalized = String(status).toLowerCase();
  return normalized !== 'none' && normalized !== 'n/a' ? STATUS_OK : STATUS_FAIL;
}

function isEconomyBanned(status) {
  if (!status) return null;
  const normalized = String(status).toLowerCase();
  if (normalized === 'none' || normalized === 'n/a') {
    return false;
  }
  return true;
}

function buildBanDetails(daysSinceLastBan) {
  const lastBanDate = formatDateFromDaysAgo(daysSinceLastBan);
  const lastBanDays = Number(daysSinceLastBan);
  const parts = [];
  if (lastBanDate) {
    parts.push(lastBanDate);
  }
  if (Number.isFinite(lastBanDays) && lastBanDays >= 0) {
    parts.push(`${formatNumber(lastBanDays)} napja`);
  }
  if (!parts.length) {
    return null;
  }
  return `(${parts.join(', ')})`;
}

function buildBanLine(label, flag, details) {
  if (flag == null) {
    return `${label}: N/A`;
  }
  let line = `${label}: ${formatBanStatus(flag)}`;
  if (flag && details) {
    line += ` ${details}`;
  }
  return line;
}

function buildCountryFlag(code) {
  if (!code) return null;
  const trimmed = String(code).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(trimmed)) return null;

  const OFFSET = 0x1F1E6;
  const flagChars = [...trimmed]
    .map((char) => String.fromCodePoint(OFFSET + (char.charCodeAt(0) - 65)));
  return flagChars.join('');
}

function pickMoodColor(metrics, fallbackColor) {
  const winRate = Number(metrics?.winRate);
  if (Number.isFinite(winRate)) {
    if (winRate >= 55) return COLOR_GOOD;
    if (winRate >= 45) return COLOR_WARN;
    return COLOR_BAD;
  }

  const kd = Number(metrics?.kd);
  if (Number.isFinite(kd)) {
    if (kd >= 1.1) return COLOR_GOOD;
    if (kd >= 0.9) return COLOR_WARN;
    return COLOR_BAD;
  }

  return fallbackColor;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stat')
    .setDescription('Lekéri egy játékos CS2 vagy FACEIT statisztikáját Steam ID vagy profil link alapján.')
    .setDescriptionLocalization('hu', 'Lekéri egy játékos CS2 vagy FACEIT statisztikáját Steam ID vagy profil link alapján.')
    .addStringOption((option) => option
      .setName('steam')
      .setDescription('Steam64 ID / SteamID2 / SteamID3 vagy Steam profil link')
      .setDescriptionLocalization('hu', 'Steam64 ID / SteamID2 / SteamID3 vagy Steam profil link')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('platform')
      .setDescription('Melyik platform statisztikáját nézzük meg?')
      .setDescriptionLocalization('hu', 'Melyik platform statisztikáját nézzük meg?')
      .setRequired(true)
      .addChoices(
        { name: 'CS2', value: PLATFORM_CS2 },
        { name: 'FACEIT', value: PLATFORM_FACEIT },
      )),

  async execute(interaction) {
    const steamInput = interaction.options.getString('steam', true);
    const platform = interaction.options.getString('platform') ?? PLATFORM_FACEIT;

    if (platform === PLATFORM_FACEIT && !isFaceitConfigured()) {
      await interaction.reply({
        content: 'A FACEIT statisztikákhoz nincs beállítva API kulcs. Állítsd be a FACEIT_API_KEY változót.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (platform === PLATFORM_CS2 && !isSteamConfigured()) {
      await interaction.reply({
        content: 'A CS2 statisztikákhoz nincs beállítva Steam Web API kulcs. Állítsd be a STEAM_WEB_API_KEY változót.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    try {
      if (platform === PLATFORM_CS2) {
        const stats = await getCs2StatsBySteamId(steamInput);
        const embed = buildCs2Embed(stats);
        await interaction.editReply({ embeds: [embed] });
      } else {
        const stats = await getFaceitStatsBySteamId(steamInput);
        const embed = buildFaceitEmbed(stats);
        await interaction.editReply({ embeds: [embed] });
      }
    } catch (error) {
      let friendly = 'Nem sikerült lekérni a statisztikát. Próbáld meg később.';
      if (error instanceof FaceitServiceError) {
        switch (error.code) {
          case 'STEAM_ID_INVALID':
          case 'STEAM_ID_MISSING':
          case 'FACEIT_ID_INVALID':
          case 'FACEIT_ID_MISSING':
          case 'FACEIT_API_KEY_MISSING':
            friendly = error.message;
            break;
          case 'FACEIT_PLAYER_NOT_FOUND':
            friendly = 'Ehhez a Steam ID-hoz nem találtam FACEIT profilt.';
            break;
          case 'FACEIT_TIMEOUT':
            friendly = 'A FACEIT API nem válaszolt időben. Próbáld újra később.';
            break;
          default:
            friendly = `FACEIT hiba: ${error.message}`;
            break;
        }
      } else if (error instanceof SteamServiceError) {
        switch (error.code) {
          case 'STEAM_API_KEY_MISSING':
            friendly = 'A CS2 statisztikákhoz nincs beállítva Steam API kulcs.';
            break;
          case 'STEAM_FORBIDDEN':
            friendly = 'A Steam API elutasította a kulcsot (Forbidden). Ellenőrizd a STEAM_WEB_API_KEY érvényességét, és hogy nincs-e IP-hez kötve, vagy generálj új kulcsot.';
            break;
          case 'STEAM_PROFILE_PRIVATE':
            friendly = 'A játékos profilja privát, ezért nem érhetők el a statisztikák.';
            break;
          case 'STEAM_STATS_NOT_FOUND':
          case 'STEAM_STATS_EMPTY':
            friendly = 'Ehhez a Steam ID-hoz nem találtam CS2 statisztikát.';
            break;
          case 'STEAM_TIMEOUT':
            friendly = 'A Steam API nem válaszolt időben. Próbáld újra később.';
            break;
          case 'STEAM_ID_INVALID':
          case 'STEAM_ID_MISSING':
          case 'STEAM_VANITY_NOT_FOUND':
            friendly = error.message;
            break;
          default:
            friendly = `Steam hiba: ${error.message}`;
            break;
        }
      } else {
        console.error('Ismeretlen hiba a /stat parancsban:', error);
      }

      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: friendly });
      } else {
        await interaction.reply({ content: friendly, flags: MessageFlags.Ephemeral });
      }
    }
  },
};

function buildFaceitEmbed(stats) {
  const lifetime = stats.lifetime ?? {};
  const moodColor = pickMoodColor(
    {
      winRate: lifetime.winRate,
      kd: lifetime.kdRatio,
    },
    FACEIT_COLOR,
  );

  const embed = new EmbedBuilder()
    .setColor(moodColor)
    .setTitle(`${stats.nickname} - FACEIT statisztika`)
    .setDescription(`Steam ID: \`${stats.steamId}\``)
    .setTimestamp(new Date(stats.statsFetchedAt ?? Date.now()));

  if (stats.avatar) {
    embed.setThumbnail(stats.avatar);
  }

  const eloLine = [
    stats.faceitElo != null ? `ELO: **${formatNumber(stats.faceitElo)}**` : null,
    stats.skillLevel != null ? `Szint: **${stats.skillLevel}**` : null,
  ].filter(Boolean).join(' · ');

  if (eloLine) {
    embed.addFields({ name: 'Rang adatok', value: eloLine, inline: false });
  }

  embed.addFields(
    {
      name: 'Alap statok',
      value: [
        `Lejátszott meccs: **${formatNumber(lifetime.matches)}**`,
        `Win rate: **${formatPercent(lifetime.winRate)}**`,
        `K/D arány: **${formatNumber(lifetime.kdRatio, 2)}**`,
        `HS%: **${formatPercent(lifetime.headshotPercent)}**`,
      ].join('\n'),
      inline: false,
    },
  );

  embed.addFields({
    name: 'Legutóbbi 10 meccs',
    value: buildRecentResultsLine(lifetime.recentResults),
    inline: false,
  });

  const footerParts = [];
  footerParts.push(`FACEIT régió: ${stats.region ?? 'ismeretlen'}`);
  embed.setFooter({ text: footerParts.join(' · ') });

  return embed;
}

function buildCs2Embed(stats) {
  const totals = stats.totals ?? {};
  const moodColor = pickMoodColor(
    {
      winRate: totals.winRate,
      kd: totals.kd,
    },
    CS2_COLOR,
  );
  const embed = new EmbedBuilder()
    .setColor(moodColor)
    .setTimestamp(new Date(stats.statsFetchedAt ?? Date.now()));

  if (stats.avatar) {
    embed.setThumbnail(stats.avatar);
  }

  const identifierLines = [];
  if (stats.profileUrl) {
    const displayName = stats.displayName ?? 'N/A';
    identifierLines.push(`Profilnév: [${displayName}](${stats.profileUrl})`);
  } else {
    identifierLines.push(`Profilnév: ${stats.displayName ?? 'N/A'}`);
  }
  const steamIdRaw = stats.steamId ?? 'N/A';
  const steamIdDisplay = steamIdRaw.length > 17
    ? `${steamIdRaw.slice(0, 4)}.${steamIdRaw.slice(-4)}`
    : steamIdRaw;
  identifierLines.push(`${STEAM_ID_ICON} Steam ID: ${steamIdDisplay}`);
  if (stats.level != null) {
    identifierLines.push(`${STEAM_PROFILE_ICON} Steam szint: ${formatNumber(stats.level)}`);
  }
  if (stats.profileRank != null) {
    identifierLines.push(`🎖️ CS2 rang: ${formatPlainNumber(stats.profileRank)}`);
  }
  if (stats.countryCode) {
    const flag = buildCountryFlag(stats.countryCode);
    identifierLines.push(`🌍 Ország: ${flag ?? stats.countryCode}`);
  }

  const embedFields = [
    {
      name: 'Azonosítók',
      value: identifierLines.join('\n'),
      inline: false,
    },
  ];

  const hasBanInfo = Boolean(stats.bans);
  const daysSinceLastBan = hasBanInfo ? stats.bans?.daysSinceLastBan : null;
  const banDetailsWithDays = buildBanDetails(daysSinceLastBan);
  const banDetailsNoDays = buildBanDetails(null);
  const communityFlag = hasBanInfo ? Boolean(stats.bans.communityBanned) : null;
  const vacFlag = hasBanInfo ? (Number(stats.bans.vacBans ?? 0) > 0) : null;
  const gameFlag = hasBanInfo ? (Number(stats.bans.gameBans ?? 0) > 0) : null;
  const economyFlag = hasBanInfo ? isEconomyBanned(stats.bans.economyBan) : null;
  embedFields.push({
    name: 'Biztonság / tiltások',
    value: [
      buildBanLine('Közösségi tiltás', communityFlag, banDetailsNoDays),
      buildBanLine('VAC tiltás', vacFlag, banDetailsWithDays),
      buildBanLine('Játéktiltás', gameFlag, banDetailsWithDays),
      buildBanLine('Gazdasági tiltás', economyFlag, banDetailsNoDays),
    ].join('\n'),
    inline: false,
  });

  embedFields.push(
    {
      name: `${GRAPH_EMOJI} K/D`,
      value: [
        `\`${formatPlainNumber(totals.kd, 2)}\``,
        `${STARS_EMOJI} Win rate`,
        `\`${formatPlainPercent(totals.winRate, 1)}\``,
      ].join('\n'),
      inline: true,
    },
    {
      name: `${KILLS_EMOJI} Kills`,
      value: [
        `\`${formatPlainNumber(totals.kills)}\``,
        `${HEADSHOT_EMOJI} Headshot kill %`,
        `\`${formatPlainPercent(totals.headshotPercent, 0)}\``,
      ].join('\n'),
      inline: true,
    },
    {
      name: `${DEATHS_EMOJI} Deaths`,
      value: [
        `\`${formatPlainNumber(totals.deaths)}\``,
        `${KNIFE_EMOJI} Knife kills`,
        `\`${formatPlainNumber(totals.knifeKills)}\``,
      ].join('\n'),
      inline: true,
    },
  );

  embedFields.push({
    name: 'Fiók adatok',
    value: [
      `${CALENDAR_EMOJI} Fiók létrehozva: ${formatDateTime(stats.accountCreatedAt)}`,
      `${CLOCK_EMOJI} Játszott idő: ${formatPlaytime(totals.timePlayedSeconds)}`,
      `${MVP_EMOJI} MVP-k: ${formatPlainNumber(totals.mvps)}`,
    ].join('\n'),
    inline: false,
  });

  embed.addFields(embedFields);

  embed.setFooter({
    text: `Adatok frissítve: ${new Date(stats.statsFetchedAt ?? Date.now()).toLocaleString('hu-HU')}`,
  });

  return embed;
}
