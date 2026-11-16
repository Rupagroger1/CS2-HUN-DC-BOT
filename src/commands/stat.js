const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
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
const {
  SteamLinkConflictError,
  getLinkedSteamId,
  isLinkShared,
  setLinkShared,
  setLinkedSteamId,
  removeLinkedSteamId,
} = require('../services/steamLinkService');
const { renderCs2StatCard, renderFaceitStatCard } = require('../services/statCard');
const { loadAvatarImage } = require('../services/leaderboardCard');

// --- Képes kártyák (2026-11-17) -----------------------------------------------------------------------
// A CS2 és a FACEIT lap képként (services/statCard.js); a régi szöveges kártyák a tartalék, ha a kép nem rajzolható.
const AVATAR_TIMEOUT_MS = 4000;

// A kártyán magyar számformátum (ezres tagolás szóközzel, tizedesvessző), a régi szöveges nézet a sajátját használja.
function huNumber(value, digits = 0) {
  const numeric = Number(value);
  if (value == null || !Number.isFinite(numeric)) return 'N/A';
  return new Intl.NumberFormat('hu-HU', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: 'always' }).format(numeric);
}

function huPercent(value, digits = 1) {
  const text = huNumber(value, digits);
  return text === 'N/A' ? text : `${text} %`;
}

function huPlaytime(seconds) {
  const numeric = Number(seconds);
  if (seconds == null || !Number.isFinite(numeric) || numeric < 0) return 'N/A';
  const hours = Math.round(numeric / 3600);
  return hours > 0 ? `${huNumber(hours)} óra` : `${huNumber(Math.round(numeric / 60))} perc`;
}

function toneFor(value, good, warn) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'neutral';
  if (numeric >= good) return 'good';
  if (numeric >= warn) return 'warn';
  return 'bad';
}

function buildCs2View(stats, avatar) {
  const totals = stats.totals ?? {};
  const hasBanInfo = Boolean(stats.bans);
  const days = Number(stats.bans?.daysSinceLastBan);
  const banDetail = Number.isFinite(days) && days >= 0 ? `${huNumber(days)} napja` : null;
  const bans = [
    { label: 'Közösségi', banned: hasBanInfo ? Boolean(stats.bans.communityBanned) : null },
    { label: 'VAC', banned: hasBanInfo ? Number(stats.bans.vacBans ?? 0) > 0 : null, detail: banDetail },
    { label: 'Játék', banned: hasBanInfo ? Number(stats.bans.gameBans ?? 0) > 0 : null, detail: banDetail },
    { label: 'Gazdasági', banned: hasBanInfo ? isEconomyBanned(stats.bans.economyBan) : null },
  ];
  const known = bans.filter((ban) => ban.banned != null);
  const country = stats.countryCode && /^[A-Za-z]{2}$/.test(String(stats.countryCode).trim()) ? String(stats.countryCode).trim().toUpperCase() : null;
  return {
    name: stats.displayName ?? 'Ismeretlen',
    avatar,
    seed: stats.steamId ?? '0',
    steamLevel: stats.level != null ? huNumber(stats.level) : null,
    rankText: stats.profileRank != null ? `CS2-rang ${huNumber(stats.profileRank)}` : null,
    country,
    clean: known.length ? !known.some((ban) => ban.banned) : null,
    bans,
    hero: [
      { label: 'K/D', value: huNumber(totals.kd, 2), tone: toneFor(totals.kd, 1.1, 0.9) },
      { label: 'NYERÉSI ARÁNY', value: huPercent(totals.winRate, 1), tone: toneFor(totals.winRate, 55, 45) },
      { label: 'HEADSHOT %', value: huPercent(totals.headshotPercent, 0), tone: 'neutral' },
    ],
    tiles: [
      { label: 'KILLEK', value: huNumber(totals.kills) },
      { label: 'HALÁLOK', value: huNumber(totals.deaths) },
      { label: 'MVP', value: huNumber(totals.mvps) },
      { label: 'MECCSEK', value: huNumber(totals.matches) },
      { label: 'JÁTSZOTT IDŐ', value: huPlaytime(totals.timePlayedSeconds) },
      { label: 'PONTOSSÁG', value: huPercent(totals.accuracy, 1) },
    ],
    footer: `Fiók létrehozva: ${formatDateTime(stats.accountCreatedAt)} · Frissítve: ${new Date(stats.statsFetchedAt ?? Date.now()).toLocaleString('hu-HU')}`,
  };
}

function buildFaceitView(stats, avatar) {
  const lifetime = stats.lifetime ?? {};
  return {
    name: stats.nickname ?? 'Ismeretlen',
    avatar,
    seed: stats.steamId ?? stats.nickname ?? '0',
    level: Number.isFinite(Number(stats.skillLevel)) ? Number(stats.skillLevel) : null,
    elo: stats.faceitElo != null ? huNumber(stats.faceitElo) : null,
    region: stats.region ?? null,
    tiles: [
      { label: 'MECCSEK', value: huNumber(lifetime.matches) },
      { label: 'NYERÉSI ARÁNY', value: huPercent(lifetime.winRate, 0), tone: toneFor(lifetime.winRate, 55, 45) },
      { label: 'K/D', value: huNumber(lifetime.kdRatio, 2), tone: toneFor(lifetime.kdRatio, 1.1, 0.9) },
      { label: 'HEADSHOT %', value: huPercent(lifetime.headshotPercent, 0) },
    ],
    recent: Array.isArray(lifetime.recentResults) ? lifetime.recentResults.slice(-10) : [],
  };
}

function cs2Alt(view) {
  const banned = view.bans.filter((ban) => ban.banned).map((ban) => ban.label);
  return [
    'CS2 statisztika', view.name,
    `K/D: ${view.hero[0].value}`, `Nyerési arány: ${view.hero[1].value}`, `Headshot: ${view.hero[2].value}`,
    ...view.tiles.map((tile) => `${tile.label.toLowerCase()}: ${tile.value}`),
    `Tiltás: ${view.clean == null ? 'ismeretlen' : (banned.length ? banned.join(', ') : 'nincs')}`,
  ].join(' | ');
}

function faceitAlt(view) {
  return [
    'FACEIT statisztika', view.name, `Szint: ${view.level ?? '?'}`, `ELO: ${view.elo ?? 'N/A'}`,
    ...view.tiles.map((tile) => `${tile.label.toLowerCase()}: ${tile.value}`),
    `Utolsó 10 meccs: ${view.recent.map((entry) => (entry === '1' || entry === 1 ? 'GY' : 'V')).join(' ') || 'nincs'}`,
  ].join(' | ');
}

// Mindkét lap képe előre (a fülváltás így azonnali). Hibánál az adott lap null, és a szöveges kártya megy helyette.
async function renderStatImages(cs2Stats, faceitStats) {
  const [cs2Avatar, faceitAvatar] = await Promise.all([
    cs2Stats.avatar ? loadAvatarImage(cs2Stats.avatar, AVATAR_TIMEOUT_MS).catch(() => null) : null,
    faceitStats?.avatar ? loadAvatarImage(faceitStats.avatar, AVATAR_TIMEOUT_MS).catch(() => null) : null,
  ]);
  const render = async (fn, view, alt, name) => {
    try {
      return { buffer: await fn(view), alt: alt(view).slice(0, 1000), name };
    } catch (error) {
      console.error(`/stat: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
      return null;
    }
  };
  const [cs2, faceit] = await Promise.all([
    render(renderCs2StatCard, buildCs2View(cs2Stats, cs2Avatar), cs2Alt, 'cs2-statisztika.png'),
    faceitStats ? render(renderFaceitStatCard, buildFaceitView(faceitStats, faceitAvatar ?? cs2Avatar), faceitAlt, 'faceit-statisztika.png') : null,
  ]);
  return { cs2, faceit };
}

const TAB_TIMEOUT_MS = 5 * 60_000;
const FACEIT_COLOR = 0xfe8c22;
const CS2_COLOR = 0x1b2838;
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

async function fetchCombinedStats(steamInput) {
  const cs2Stats = await getCs2StatsBySteamId(steamInput);

  let faceitStats = null;
  if (isFaceitConfigured()) {
    try {
      faceitStats = await getFaceitStatsBySteamId(steamInput);
    } catch (error) {
      const isMissingProfile = error instanceof FaceitServiceError && error.code === 'FACEIT_PLAYER_NOT_FOUND';
      if (!isMissingProfile) {
        console.error('FACEIT lekérés sikertelen (opcionális, a CS2 statisztika ettől még megjelenik):', error);
      }
    }
  }

  return { cs2Stats, faceitStats };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stat')
    .setDescription('Lekéri egy játékos CS2- és FACEIT-statisztikáját – mentett fióknál ID nélkül is.')
    .addStringOption((option) => option
      .setName('steam')
      .setDescription('Steam64 ID / SteamID2 / SteamID3 / profillink (üresen a mentett fiókodat használja)')
      .setRequired(false))
    .addUserOption((option) => option
      .setName('felhasznalo')
      .setNameLocalization('hu', 'felhasználó')
      .setDescription('Egy másik tag mentett Steam-fiókja (csak ha ő engedélyezte a megosztást).')
      .setRequired(false))
    .addBooleanOption((option) => option
      .setName('mentes')
      .setNameLocalization('hu', 'mentés')
      .setDescription('Mentsd el ezt a Steam-azonosítót a fiókodhoz, hogy legközelebb ne kelljen megadni.')
      .setRequired(false))
    .addBooleanOption((option) => option
      .setName('megosztas')
      .setNameLocalization('hu', 'megosztás')
      .setDescription('Engedélyezed, hogy más tagok lekérjék a mentett Steam-fiókodat? (alapból nem)')
      .setRequired(false))
    .addBooleanOption((option) => option
      .setName('torles')
      .setNameLocalization('hu', 'törlés')
      .setDescription('Töröld az elmentett Steam-összekapcsolásodat (a többi opciót figyelmen kívül hagyja).')
      .setRequired(false)),

  async execute(interaction) {
    const torles = interaction.options.getBoolean('torles') ?? false;

    if (torles) {
      const removed = await removeLinkedSteamId(interaction.user.id);
      await interaction.reply({
        content: removed
          ? '🗑️ A Steam-összekapcsolásod törölve lett.'
          : 'Nem volt elmentve Steam-fiókod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const steamInput = interaction.options.getString('steam');
    const targetUser = interaction.options.getUser('felhasznalo');
    const shouldSave = interaction.options.getBoolean('mentes') ?? false;
    const shareOption = interaction.options.getBoolean('megosztas');
    const targetsOtherUser = Boolean(targetUser) && targetUser.id !== interaction.user.id;

    // Csak a megosztás beállítása (a mentett fiókodra): nincs lekérés.
    if (shareOption !== null && !steamInput && !targetsOtherUser) {
      const saved = await getLinkedSteamId(interaction.user.id);
      if (!saved) {
        await interaction.reply({ content: 'Előbb mentened kell egy Steam-fiókot: `/stat steam:<azonosító> mentés:Igen`.', flags: MessageFlags.Ephemeral });
        return;
      }
      await setLinkShared(interaction.user.id, shareOption);
      await interaction.reply({
        content: shareOption
          ? '🔓 Mostantól más tagok is lekérhetik a mentett Steam-fiókod statisztikáját a `/stat felhasználó:@te` paranccsal (a Steam-profilod linkje és az azonosítód is látszik nekik). Kikapcsolás: `/stat megosztás:Nem`.'
          : '🔒 Mások mostantól nem kérhetik le a mentett Steam-fiókodat.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Más tag fiókja csak az ő engedélyével kérhető le (a Discord-fiók és a Steam-profil összekötése személyes adat).
    if (targetsOtherUser && !steamInput && !(await isLinkShared(targetUser.id))) {
      await interaction.reply({
        content: `${targetUser} nem engedélyezte, hogy mások lekérjék a Steam-statisztikáját. (Ő a \`/stat megosztás:Igen\` paranccsal engedélyezheti.)`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (!isSteamConfigured()) {
      await interaction.reply({
        content: 'A CS2 statisztikákhoz nincs beállítva Steam Web API kulcs. Állítsd be a STEAM_WEB_API_KEY változót.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let resolvedSteamInput = steamInput;
    let usingSavedLink = false;

    if (!resolvedSteamInput) {
      const lookupDiscordId = targetsOtherUser ? targetUser.id : interaction.user.id;
      const saved = await getLinkedSteamId(lookupDiscordId);
      if (!saved) {
        const message = targetsOtherUser
          ? `${targetUser} még nem kötött össze Steam-fiókot.`
          : 'Nincs elmentve Steam-fiókod. Add meg a `steam` opciót, és állítsd a `mentes` opciót `True`-ra, hogy legközelebb ne kelljen újra megadnod.';
        await interaction.reply({ content: message, flags: MessageFlags.Ephemeral });
        return;
      }
      resolvedSteamInput = saved;
      usingSavedLink = true;
    }

    await interaction.deferReply();

    try {
      const { cs2Stats, faceitStats } = await fetchCombinedStats(resolvedSteamInput);

      const noteParts = [];

      if (shouldSave && targetsOtherUser) {
        noteParts.push('ℹ️ A `mentés` csak a saját fiókodnál működik, ezért ezt nem mentettem el.');
      } else if (shouldSave) {
        try {
          await setLinkedSteamId(interaction.user.id, cs2Stats.steamId);
          if (shareOption !== null) await setLinkShared(interaction.user.id, shareOption);
          noteParts.push('💾 Steam-fiók elmentve — legközelebb elég csak annyit írni: `/stat`. Mások alapból nem kérhetik le (engedélyezés: `/stat megosztás:Igen`).');
        } catch (saveError) {
          if (saveError instanceof SteamLinkConflictError) {
            noteParts.push('⚠️ Ezt a Steam-fiókot már egy másik tag összekötötte, ezért nem mentettem el. Ha a tiéd, nyiss ticketet.');
          } else {
            console.error('Nem sikerült elmenteni a Steam-összekapcsolást:', saveError);
            noteParts.push('⚠️ A statisztikát megtaláltam, de a mentés nem sikerült. Próbáld újra.');
          }
        }
      }

      if (usingSavedLink) {
        noteParts.push(targetsOtherUser
          ? `📌 ${targetUser} mentett Steam-fiókja alapján.`
          : '📌 A mentett Steam-fiókod alapján.');
      }

      const cs2Embed = buildCs2Embed(cs2Stats);
      const faceitEmbed = faceitStats ? buildFaceitEmbed(faceitStats) : null;
      const images = await renderStatImages(cs2Stats, faceitStats);
      const linkButtons = [];
      if (cs2Stats.profileUrl) {
        linkButtons.push(new ButtonBuilder()
          .setLabel('Steam-profil')
          .setStyle(ButtonStyle.Link)
          .setURL(cs2Stats.profileUrl));
      }
      if (faceitStats?.nickname) {
        linkButtons.push(new ButtonBuilder()
          .setLabel('FACEIT-profil')
          .setStyle(ButtonStyle.Link)
          .setURL(`https://www.faceit.com/en/players/${encodeURIComponent(faceitStats.nickname)}`));
      }

      // Egyszerre csak egy lap látszik (CS2 / FACEIT), a két gomb váltogat köztük; így nem
      // egy hosszú, két embedes fal jelenik meg.
      const buildPayload = (activeTab) => {
        const components = [];
        const tabRow = new ActionRowBuilder();
        if (faceitEmbed) {
          tabRow.addComponents(
            new ButtonBuilder()
              .setCustomId('stat:tab:cs2')
              .setLabel('CS2')
              .setStyle(activeTab === 'cs2' ? ButtonStyle.Primary : ButtonStyle.Secondary)
              .setDisabled(activeTab === 'cs2'),
            new ButtonBuilder()
              .setCustomId('stat:tab:faceit')
              .setLabel('FACEIT')
              .setStyle(activeTab === 'faceit' ? ButtonStyle.Primary : ButtonStyle.Secondary)
              .setDisabled(activeTab === 'faceit'),
          );
        }
        if (linkButtons.length) {
          tabRow.addComponents(...linkButtons);
        }
        if (tabRow.components.length) {
          components.push(tabRow);
        }
        const showFaceit = activeTab === 'faceit' && faceitEmbed;
        const image = showFaceit ? images.faceit : images.cs2;
        const visual = image
          ? { embeds: [], files: [new AttachmentBuilder(image.buffer, { name: image.name, description: image.alt })], attachments: [] }
          : { embeds: [showFaceit ? faceitEmbed : cs2Embed], files: [], attachments: [] };
        return {
          ...visual,
          components,
          content: noteParts.length ? noteParts.join('\n') : '',
          allowedMentions: { parse: [] },
        };
      };

      const message = await interaction.editReply(buildPayload('cs2'));

      if (faceitEmbed && message?.createMessageComponentCollector) {
        let currentTab = 'cs2';
        const collector = message.createMessageComponentCollector({
          filter: (component) => component.customId.startsWith('stat:tab:'),
          time: TAB_TIMEOUT_MS,
        });
        collector.on('collect', async (component) => {
          currentTab = component.customId === 'stat:tab:faceit' ? 'faceit' : 'cs2';
          await component.update(buildPayload(currentTab)).catch(() => {});
        });
        collector.on('end', async () => {
          // A váltógombok lejárnak, a profil-linkek maradnak.
          const finalPayload = buildPayload(currentTab);
          finalPayload.components = linkButtons.length
            ? [new ActionRowBuilder().addComponents(...linkButtons)]
            : [];
          await interaction.editReply(finalPayload).catch(() => {});
        });
      }
    } catch (error) {
      let friendly = 'Nem sikerült lekérni a statisztikát. Próbáld meg később.';
      if (error instanceof SteamServiceError) {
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
      `🎮 Lejátszott meccsek: ${formatPlainNumber(totals.matches)}`,
      `🎯 Pontosság: ${formatPlainPercent(totals.accuracy, 1)}`,
    ].join('\n'),
    inline: false,
  });

  embed.addFields(embedFields);

  embed.setFooter({
    text: `Adatok frissítve: ${new Date(stats.statsFetchedAt ?? Date.now()).toLocaleString('hu-HU')}`,
  });

  return embed;
}
