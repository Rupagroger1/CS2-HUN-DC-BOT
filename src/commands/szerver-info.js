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
const {
  formatNumber,
  pickCompactDisplayName,
  loadAvatarImage,
} = require('../services/leaderboardCard');
const { formatSigned } = require('../services/cardWidgets');
const { ensureMemberDirectory } = require('../services/memberDirectory');
const { renderServerInfoCard } = require('../services/serverInfoCard');

const STEP_TIMEOUT_MS = 3500;
const BAN_COUNT_TIMEOUT_MS = Number.parseInt(process.env.SERVER_INFO_BAN_FETCH_TIMEOUT_MS ?? '6000', 10);
const RENDER_TIMEOUT_MS = 15000;
const PRESENCE_CACHE_MS = 60_000;
const BAN_FULL_REFRESH_MS = 6 * 60 * 60 * 1000;
// A banner felső része látszik: a közepén lévő felirat így nem ütközik a névvel (0 = teteje, 1 = alja).
const BANNER_FOCUS_Y = Number.parseFloat(process.env.SERVER_INFO_BANNER_FOCUS_Y ?? '0');

// Klasszikus boost-küszöbök szintenként.
const BOOST_TIER_TARGETS = { 1: 2, 2: 7, 3: 14 };

const VERIFICATION_LABELS = ['Nincs', 'Alacsony', 'Közepes', 'Magas', 'Legmagasabb'];
const CONTENT_FILTER_LABELS = ['Kikapcsolva', 'Szerep nélkülieknél', 'Minden tagnál'];
const LOCALE_LABELS = {
  hu: 'magyar',
  en: 'angol',
  'en-US': 'angol (US)',
  'en-GB': 'angol (UK)',
  de: 'német',
};

// A szerver valós képességeiből (features) a boost-előnyök; csoportonként a legerősebb feloldott változat.
const PERK_GROUPS = [
  [[['AUDIO_BITRATE_384_KBPS'], '384 kbps hangminőség'], [['AUDIO_BITRATE_256_KBPS'], '256 kbps hangminőség']],
  [[['VIDEO_QUALITY_1080_60FPS'], '1080p 60 FPS stream'], [['VIDEO_QUALITY_720_60FPS'], '720p 60 FPS stream']],
  [[['MAX_FILE_SIZE_100_MB'], '100 MB-os feltöltés'], [['MAX_FILE_SIZE_50_MB'], '50 MB-os feltöltés']],
  [[['ANIMATED_ICON', 'BANNER'], 'Animált ikon és banner']],
  [[['ROLE_ICONS'], 'Szerepikonok']],
];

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
  const counts = { text: 0, voice: 0, category: 0 };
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
      case ChannelType.GuildCategory:
        counts.category += 1;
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

async function resolveOwner(guild) {
  const member = guild.members.cache.get(guild.ownerId) ?? await guild.fetchOwner();
  return {
    id: member.id,
    name: pickCompactDisplayName(member.displayName, member.user?.globalName, member.user?.username) || 'ismeretlen',
  };
}

// Egy lépés hibája ne döntse el az egész kártyát: időkorlát/hiba esetén null.
function safeStep(label, fn) {
  return withTimeout(fn, STEP_TIMEOUT_MS, `Szerver-info: ${label}`).catch(() => null);
}

async function collectServerInfo(guild) {
  const [online, owner, banCount, autoModRules, activity, directoryReady] = await Promise.all([
    resolveOnlineCount(guild).catch(() => null),
    safeStep('tulaj', () => resolveOwner(guild)),
    withTimeout(() => resolveBanCount(guild), BAN_COUNT_TIMEOUT_MS, 'Szerver-info kitiltások').catch(() => null),
    safeStep('automod', () => resolveAutoModRuleCount(guild)),
    safeStep('aktivitás', () => guild.client.activityStats?.getSummary('ma') ?? null),
    safeStep('taglista', () => ensureMemberDirectory(guild)),
  ]);

  const memberCount = guild.memberCount ?? 0;
  const bots = directoryReady ? guild.members.cache.filter((member) => member.user?.bot).size : null;
  const voiceNow = countVoiceNow(guild);
  const channels = countChannels(guild);
  const features = new Set(guild.features ?? []);
  const tier = Number(guild.premiumTier) || 0;
  const boosts = Number(guild.premiumSubscriptionCount) || 0;
  const netToday = activity ? activity.joins - activity.leaves : null;

  return {
    guild,
    online,
    owner,
    banCount,
    autoModRules,
    activity,
    memberCount,
    bots,
    voiceNow,
    channels,
    features,
    boost: {
      tier,
      count: boosts,
      nextTarget: tier < 3 ? BOOST_TIER_TARGETS[tier + 1] : null,
      perks: PERK_GROUPS
        .map((group) => group.find(([required]) => required.every((feature) => features.has(feature)))?.[1])
        .filter(Boolean),
    },
    netToday,
  };
}

function buildCardData(info) {
  const { guild } = info;
  const chips = [];
  if (info.features.has('DISCOVERABLE')) chips.push('Felfedezhető');
  if (info.features.has('COMMUNITY')) chips.push('Közösségi szerver');
  if (info.features.has('PARTNERED')) chips.push('Partner');
  if (info.features.has('VERIFIED')) chips.push('Hitelesített');

  const onlineShare = info.online !== null && info.memberCount
    ? Math.round((info.online / info.memberCount) * 100)
    : null;
  // A csempékben rövid címkék és alsorok: 1100 px-en egy csempe ~250 px, a Discord ennek a felét mutatja.
  const memberSub = [
    info.netToday ? `${formatSigned(info.netToday)} ma` : null,
    info.bots !== null ? `${formatNumber(info.bots)} bot` : null,
  ].filter(Boolean).join(' · ') || 'a szerveren';

  return {
    hero: {
      name: guild.name,
      description: guild.description ?? null,
      chips,
      bannerFocusY: Number.isFinite(BANNER_FOCUS_Y) ? Math.min(1, Math.max(0, BANNER_FOCUS_Y)) : 0,
    },
    tiles: {
      members: { label: 'Tagok', value: formatNumber(info.memberCount), sub: memberSub },
      online: {
        label: 'Online',
        value: info.online !== null ? formatNumber(info.online) : '–',
        sub: onlineShare !== null ? `a tagok ${onlineShare}%-a` : 'nem elérhető',
      },
      voice: {
        label: 'Voice-ban',
        value: `${formatNumber(info.voiceNow.people)} fő`,
        sub: info.voiceNow.people ? `${formatNumber(info.voiceNow.channels)} szobában` : 'most csend van',
      },
      messages: {
        label: 'Üzenetek',
        value: info.activity ? formatNumber(info.activity.messages) : '–',
        sub: info.activity ? 'ma eddig' : 'még nincs adat',
      },
    },
  };
}

// Szöveges haladásjelző a következő boost-szintig (pl. ▰▰▰▰▰▰▰▰▰▰▱▱▱▱).
function boostBar(count, target) {
  const filled = Math.min(target, count);
  return `${'▰'.repeat(filled)}${'▱'.repeat(Math.max(0, target - filled))}`;
}

// A kép alatti részletek szövegként: kattintható tulajdonos és csatornák, Discord-időbélyeg a dátumhoz.
function buildDetailsEmbed(info) {
  const { guild } = info;
  const autoModValue = info.autoModRules !== null
    ? (info.autoModRules > 0 ? `aktív, ${formatNumber(info.autoModRules)} szabály` : 'nincs aktív szabály')
    : (info.features.has('AUTO_MODERATION') ? 'aktív' : 'nincs');
  const createdUnix = Math.floor(guild.createdTimestamp / 1000);

  const serverLines = [
    `**Tulajdonos:** ${info.owner ? `<@${info.owner.id}>` : 'ismeretlen'}`,
    `**Alapítva:** <t:${createdUnix}:D> (${formatAge(guild.createdTimestamp)})`,
    `**Nyelv:** ${LOCALE_LABELS[guild.preferredLocale] ?? guild.preferredLocale ?? 'ismeretlen'}`,
    `**AFK:** ${guild.afkChannelId ? `<#${guild.afkChannelId}> · ${Math.round((guild.afkTimeout ?? 0) / 60)} perc` : 'nincs'}`,
    `**Szabályok:** ${guild.rulesChannelId ? `<#${guild.rulesChannelId}>` : 'nincs'}`,
    `**ID:** \`${guild.id}\``,
  ];
  const securityLines = [
    `**Ellenőrzés:** ${(VERIFICATION_LABELS[guild.verificationLevel] ?? 'ismeretlen').toLowerCase()}`,
    `**Adminisztrátori 2FA:** ${guild.mfaLevel ? 'kötelező' : 'nem kötelező'}`,
    `**Tartalomszűrő:** ${(CONTENT_FILTER_LABELS[guild.explicitContentFilter] ?? 'ismeretlen').toLowerCase()}`,
    `**AutoMod:** ${autoModValue}`,
    `**Szabályzat-elfogadás:** ${info.features.has('MEMBER_VERIFICATION_GATE_ENABLED') ? 'kötelező' : 'nincs'}`,
    `**Kitiltott fiókok:** ${info.banCount !== null ? formatNumber(info.banCount) : 'nem elérhető'}`,
  ];

  const { boost } = info;
  const boostLines = [
    boost.tier > 0
      ? `**${boost.tier}. szint** · ${formatNumber(boost.count)} boost`
      : `**Nincs szint** · ${formatNumber(boost.count)} boost`,
  ];
  if (boost.nextTarget) {
    boostLines.push(`${boostBar(boost.count, boost.nextTarget)} ${formatNumber(boost.count)}/${formatNumber(boost.nextTarget)} · még ${formatNumber(boost.nextTarget - boost.count)} a ${boost.tier + 1}. szintig`);
  } else {
    boostLines.push('A legmagasabb szinten van.');
  }
  if (boost.perks.length) {
    boostLines.push(boost.perks.map((perk) => `✅ ${perk}`).join('\n'));
  }

  const counts = [
    `💬 ${formatNumber(info.channels.text)} szöveges`,
    `🔊 ${formatNumber(info.channels.voice)} hang`,
    `📁 ${formatNumber(info.channels.category)} kategória`,
    `🎭 ${formatNumber(Math.max(0, guild.roles.cache.size - 1))} szerep`,
    `😀 ${formatNumber(guild.emojis.cache.size)} emoji`,
    `🏷️ ${formatNumber(guild.stickers.cache.size)} matrica`,
  ];

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .addFields(
      { name: '🏠 Szerver', value: serverLines.join('\n'), inline: true },
      { name: '🛡️ Biztonság', value: securityLines.join('\n'), inline: true },
      { name: '🚀 Boost', value: boostLines.join('\n'), inline: false },
      { name: '📊 Tartalom', value: counts.join(' · '), inline: false },
    );
}

function buildLinkRow(guild) {
  const buttons = [];
  if (guild.rulesChannelId) {
    buttons.push(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Szabályok')
      .setEmoji('📜')
      .setURL(`https://discord.com/channels/${guild.id}/${guild.rulesChannelId}`));
  }
  if (guild.vanityURLCode) {
    buttons.push(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Meghívó link')
      .setEmoji('🔗')
      .setURL(`https://discord.gg/${guild.vanityURLCode}`));
  }
  return buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [];
}

// Ha a kép nem készül el: a fejléc és az élő számok is szövegként, a részletek fölött.
function buildFallbackEmbeds(data, info) {
  const overview = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(data.hero.name)
    .setDescription(data.hero.description ?? null)
    .addFields(Object.values(data.tiles).map((tile) => ({ name: tile.label, value: `**${tile.value}**\n${tile.sub}`, inline: true })));
  return [overview, buildDetailsEmbed(info)];
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('szerver-info')
    .setNameLocalization('hu', 'szerver-infó')
    .setDescription('A szerver adatlapja: élő létszámok, boost, biztonság, csatornák és rangok.'),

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

    const info = await collectServerInfo(guild);
    const [bannerImage, iconImage] = await Promise.all([
      loadAvatarImage(guild.bannerURL({ extension: 'png', size: 1024 }), STEP_TIMEOUT_MS),
      loadAvatarImage(guild.iconURL({ extension: 'png', forceStatic: true, size: 256 }), STEP_TIMEOUT_MS),
    ]);
    const data = buildCardData(info);
    data.hero.bannerImage = bannerImage;
    data.hero.iconImage = iconImage;
    const components = buildLinkRow(guild);

    try {
      const image = await withTimeout(() => renderServerInfoCard(data), RENDER_TIMEOUT_MS, 'Szerver-info kártya render');
      await interaction.editReply({
        files: [new AttachmentBuilder(image, { name: 'szerver-info.png' })],
        embeds: [buildDetailsEmbed(info)],
        components,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`Szerver-info kártya renderelése sikertelen: ${error.message}`);
      await interaction.editReply({ embeds: buildFallbackEmbeds(data, info), components, allowedMentions: { parse: [] } });
    }
  },
};
