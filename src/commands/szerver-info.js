const {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { withTimeout } = require('../services/asyncUtils');
const { formatNumber, pickCompactDisplayName, loadAvatarImage } = require('../services/leaderboardCard');
const { formatSigned } = require('../services/cardWidgets');
const { renderServerInfoCard } = require('../services/serverInfoCard');

const STEP_TIMEOUT_MS = 3500;
const BAN_COUNT_TIMEOUT_MS = Number.parseInt(process.env.SERVER_INFO_BAN_FETCH_TIMEOUT_MS ?? '6000', 10);
const RENDER_TIMEOUT_MS = 15000;
const PRESENCE_CACHE_MS = 60_000;
const BAN_FULL_REFRESH_MS = 6 * 60 * 60 * 1000;
// A banner függőleges kivágása (0 = teteje, 1 = alja); 0,42-nél a mostani banneren a két katona arca látszik.
const BANNER_FOCUS_Y = Number.parseFloat(process.env.SERVER_INFO_BANNER_FOCUS_Y ?? '0.42');

const DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const presenceCache = new Map();
const banState = new Map();

function formatAge(timestamp, now = Date.now()) {
  const start = new Date(timestamp);
  const end = new Date(now);
  let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  if (end.getDate() < start.getDate()) months -= 1;
  if (months >= 12) return `${Math.floor(months / 12)} éve`;
  if (months >= 1) return `${months} hónapja`;
  const days = Math.max(0, Math.floor((now - timestamp) / 86_400_000));
  return days ? `${days} napja` : 'ma';
}

function countChannels(guild) {
  const counts = { text: 0, voice: 0 };
  for (const channel of guild.channels.cache.values()) {
    switch (channel.type) {
      case ChannelType.GuildText:
      case ChannelType.GuildAnnouncement:
      case ChannelType.GuildForum:
      case ChannelType.GuildMedia:
        counts.text += 1;
        break;
      case ChannelType.GuildVoice:
      case ChannelType.GuildStageVoice:
        counts.voice += 1;
        break;
      default:
        break;
    }
  }
  return counts;
}

// Élő voice-létszám: botok és az AFK-csatorna nélkül.
function countVoiceNow(guild) {
  const channels = new Set();
  let people = 0;
  for (const state of guild.voiceStates.cache.values()) {
    if (!state.channelId || state.channelId === guild.afkChannelId) continue;
    if (state.member?.user?.bot) continue;
    people += 1;
    channels.add(state.channelId);
  }
  return { people, channels: channels.size };
}

// Online létszám (a presence intent nélkül csak a guild-lekérés közelítő számából), 1 percig cache-elve.
async function resolveOnlineCount(guild) {
  const cached = presenceCache.get(guild.id);
  if (cached && Date.now() - cached.at < PRESENCE_CACHE_MS) {
    return cached.value;
  }
  const fetched = await withTimeout(
    () => guild.client.guilds.fetch({ guild: guild.id, force: true, withCounts: true }),
    STEP_TIMEOUT_MS,
    'Szerver-info online létszám',
  );
  const value = Number.isFinite(fetched?.approximatePresenceCount) ? fetched.approximatePresenceCount : null;
  presenceCache.set(guild.id, { at: Date.now(), value });
  return value;
}

// Kitiltások száma. A Discord oldalanként legfeljebb 1000-et ad vissza, ezért lapozva számolunk;
// utána a GuildModeration intent eseményei a cache-t naprakészen tartják, így elég ritkán újraszámolni.
async function resolveBanCount(guild) {
  if (!guild.members.me?.permissions?.has?.(PermissionFlagsBits.BanMembers)) {
    return null;
  }
  const state = banState.get(guild.id);
  if (state && Date.now() - state.fullAt < BAN_FULL_REFRESH_MS) {
    return guild.bans.cache.size;
  }

  let after;
  for (let page = 0; page < 50; page += 1) {
    const batch = await guild.bans.fetch({ limit: 1000, cache: true, ...(after ? { after } : {}) });
    if (!batch.size) break;
    after = [...batch.keys()].reduce((max, id) => (BigInt(id) > BigInt(max) ? id : max));
    if (batch.size < 1000) break;
  }
  banState.set(guild.id, { fullAt: Date.now() });
  return guild.bans.cache.size;
}

async function resolveAutoModRuleCount(guild) {
  if (!guild.members.me?.permissions?.has?.(PermissionFlagsBits.ManageGuild)) {
    return null;
  }
  const rules = await guild.autoModerationRules.fetch();
  return rules.filter((rule) => rule.enabled).size;
}

async function resolveOwnerName(guild) {
  const member = guild.members.cache.get(guild.ownerId) ?? await guild.fetchOwner();
  return pickCompactDisplayName(member.displayName, member.user?.globalName, member.user?.username) || null;
}

// Egy lépés hibája ne döntse el az egész kártyát: időkorlát/hiba esetén null.
function safeStep(label, fn) {
  return withTimeout(fn, STEP_TIMEOUT_MS, `Szerver-info: ${label}`).catch(() => null);
}

async function collectServerInfo(guild) {
  const [online, ownerName, banCount, autoModRules, week] = await Promise.all([
    resolveOnlineCount(guild).catch(() => null),
    safeStep('tulaj', () => resolveOwnerName(guild)),
    withTimeout(() => resolveBanCount(guild), BAN_COUNT_TIMEOUT_MS, 'Szerver-info kitiltások').catch(() => null),
    safeStep('automod', () => resolveAutoModRuleCount(guild)),
    safeStep('aktivitás', () => guild.client.activityStats?.getSummary('7nap') ?? null),
  ]);

  return {
    online,
    ownerName,
    banCount,
    autoModRules,
    week,
    memberCount: guild.memberCount ?? 0,
    voiceNow: countVoiceNow(guild),
    channels: countChannels(guild),
    hasAutoModFeature: (guild.features ?? []).includes('AUTO_MODERATION'),
    boostTier: Number(guild.premiumTier) || 0,
    boostCount: Number(guild.premiumSubscriptionCount) || 0,
  };
}

// A kártya szövegei: négy fő szám és a kétoszlopos adatlap.
function buildCardData(guild, info) {
  const onlineShare = info.online !== null && info.memberCount
    ? Math.round((info.online / info.memberCount) * 100)
    : null;
  const net = info.week ? info.week.joins - info.week.leaves : null;

  const kpis = [
    {
      label: 'Tagok',
      value: formatNumber(info.memberCount),
      subLead: net !== null ? { text: formatSigned(net), direction: Math.sign(net) } : null,
      sub: net !== null ? 'egy hét alatt' : null,
    },
    {
      label: 'Online',
      value: info.online !== null ? formatNumber(info.online) : '–',
      sub: onlineShare !== null ? `a tagok ${onlineShare}%-a` : 'nem elérhető',
      live: true,
    },
    {
      label: 'Voice-ban',
      value: `${formatNumber(info.voiceNow.people)} fő`,
      sub: info.voiceNow.people ? `${formatNumber(info.voiceNow.channels)} szobában` : 'most csend van',
    },
    {
      label: 'Üzenetek',
      value: info.week ? formatNumber(info.week.messages) : '–',
      sub: info.week ? 'egy hét alatt' : 'nincs adat',
    },
  ];

  let autoMod;
  if (info.autoModRules !== null) {
    autoMod = info.autoModRules > 0 ? `${formatNumber(info.autoModRules)} aktív szabály` : 'nincs aktív szabály';
  } else {
    autoMod = info.hasAutoModFeature ? 'bekapcsolva' : 'nincs';
  }
  const boost = info.boostTier > 0
    ? { label: 'Boost', value: `${info.boostTier}. szint`, note: `${formatNumber(info.boostCount)} boost` }
    : { label: 'Boost', value: `${formatNumber(info.boostCount)} boost` };

  const facts = [
    [
      { label: 'Alapítva', value: DATE_FORMAT.format(new Date(guild.createdTimestamp)), note: formatAge(guild.createdTimestamp) },
      { label: 'Tulajdonos', value: info.ownerName ?? 'ismeretlen' },
      { label: 'Csatornák', value: `${formatNumber(info.channels.text)} szöveges, ${formatNumber(info.channels.voice)} hang` },
    ],
    [
      boost,
      { label: 'AutoMod', value: autoMod },
      { label: 'Kitiltott fiókok', value: info.banCount !== null ? formatNumber(info.banCount) : '–' },
    ],
  ];

  return {
    name: guild.name,
    description: guild.description ?? null,
    bannerFocusY: Number.isFinite(BANNER_FOCUS_Y) ? Math.min(1, Math.max(0, BANNER_FOCUS_Y)) : 0.42,
    kpis,
    facts,
  };
}

// Fejlécképnek a banner, ha nincs, a meghívó háttérképe.
function bannerUrl(guild) {
  return guild.bannerURL({ extension: 'png', size: 1024 })
    ?? guild.splashURL({ extension: 'png', size: 1024 })
    ?? guild.discoverySplashURL({ extension: 'png', size: 1024 });
}

function buildLinkRow(guild) {
  const buttons = [];
  if (guild.rulesChannelId) {
    buttons.push(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Szabályok')
      .setURL(`https://discord.com/channels/${guild.id}/${guild.rulesChannelId}`));
  }
  if (guild.vanityURLCode) {
    buttons.push(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Meghívó link')
      .setURL(`https://discord.gg/${guild.vanityURLCode}`));
  }
  return buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [];
}

// Ha a kép nem készül el, ugyanezek az adatok szövegként.
function buildFallbackEmbed(data) {
  const kpiLine = data.kpis
    .map((kpi) => `**${kpi.label}:** ${kpi.value}${kpi.sub ? ` (${[kpi.subLead?.text, kpi.sub].filter(Boolean).join(' ')})` : ''}`)
    .join('\n');
  const factLines = data.facts.flat()
    .map((fact) => `**${fact.label}:** ${fact.value}${fact.note ? ` · ${fact.note}` : ''}`)
    .join('\n');
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(data.name)
    .setDescription([data.description, kpiLine, factLines].filter(Boolean).join('\n\n'));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('szerver-info')
    .setNameLocalization('hu', 'szerver-infó')
    .setDescription('A szerver adatlapja egy képen: tagok, online, voice, heti forgalom, boost és moderáció.'),

  // Párhuzamos lekérések (≤6 mp) + kép (≤15 mp).
  timeoutMs: 30_000,

  async execute(interaction) {
    const { guild } = interaction;
    if (!guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const [info, bannerImage, iconImage] = await Promise.all([
      collectServerInfo(guild),
      loadAvatarImage(bannerUrl(guild), STEP_TIMEOUT_MS),
      loadAvatarImage(guild.iconURL({ extension: 'png', forceStatic: true, size: 256 }), STEP_TIMEOUT_MS),
    ]);
    const data = buildCardData(guild, info);
    const components = buildLinkRow(guild);

    try {
      const image = await withTimeout(
        () => renderServerInfoCard({ ...data, bannerImage, iconImage }),
        RENDER_TIMEOUT_MS,
        'Szerver-info kártya render',
      );
      await interaction.editReply({
        files: [new AttachmentBuilder(image, { name: 'szerver-info.png' })],
        components,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`Szerver-info kártya renderelése sikertelen: ${error.message}`);
      await interaction.editReply({ embeds: [buildFallbackEmbed(data)], components, allowedMentions: { parse: [] } });
    }
  },
};
