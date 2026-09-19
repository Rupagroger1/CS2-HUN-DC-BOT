const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { calculateProfileLevelReward } = require('../progression');
const { claimProfileLevelNotification, getUserStats } = require('../leveling');
const { addCredits } = require('./economy');

const DEFAULT_LEVEL_UP_CHANNEL_ID = '1393913569992638525';
const LEVEL_UP_FOOTER_TEXT = 'Szintlépési rendszer';

const LEVEL_UP_TIERS = [
  { minLevel: 50, color: 0xf59e0b, name: 'Legenda', emoji: '👑' },
  { minLevel: 25, color: 0xeab308, name: 'Elit', emoji: '🏆' },
  { minLevel: 10, color: 0x8b5cf6, name: 'Veterán', emoji: '🏅' },
  { minLevel: 5, color: 0x3b82f6, name: 'Harcos', emoji: '🥈' },
  { minLevel: 0, color: 0x10b981, name: 'Újonc', emoji: '🥉' },
];

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatMinutes(totalMinutes) {
  const total = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(total / (60 * 24));
  const hours = Math.floor((total % (60 * 24)) / 60);
  const minutes = total % 60;

  if (days > 0) {
    return `${formatNumber(days)} nap${hours ? ` ${formatNumber(hours)} óra` : ''}`;
  }
  if (hours > 0) {
    return `${formatNumber(hours)} óra${minutes ? ` ${formatNumber(minutes)} perc` : ''}`;
  }
  return `${formatNumber(minutes)} perc`;
}

function getLevelUpTier(profileLevel) {
  const normalizedLevel = Number.isFinite(profileLevel) ? Math.max(0, Math.floor(profileLevel)) : 0;
  return LEVEL_UP_TIERS.find((tier) => normalizedLevel >= tier.minLevel) ?? LEVEL_UP_TIERS[LEVEL_UP_TIERS.length - 1];
}

async function resolveLevelUpChannel(guild, fallbackChannel) {
  if (!guild) {
    return null;
  }

  const configuredId = parseSnowflake(process.env.LEVEL_UP_CHANNEL_ID) ?? DEFAULT_LEVEL_UP_CHANNEL_ID;
  if (configuredId) {
    const existing = guild.channels.cache.get(configuredId)
      ?? (await guild.channels.fetch(configuredId).catch(() => null));
    if (existing?.isTextBased()) {
      return existing;
    }
  }

  if (fallbackChannel?.isTextBased()) {
    return fallbackChannel;
  }

  const systemChannel = guild.systemChannel ?? guild.publicUpdatesChannel;
  if (systemChannel?.isTextBased()) {
    return systemChannel;
  }

  const firstText = guild.channels.cache.find((channel) => channel.isTextBased());
  return firstText ?? null;
}

function formatLevelUpRewardDescription(levelUpReward, rewardGranted) {
  if (levelUpReward <= 0) {
    return 'Gratulálunk az új szinthez!';
  }
  if (rewardGranted) {
    return `Szintlépési jutalom jóváírva: **+${formatNumber(levelUpReward)} kredit**`;
  }
  return `⚠️ A szintlépési jutalom (**${formatNumber(levelUpReward)} kredit**) jóváírása sikertelen volt, kérlek jelezd egy adminnak!`;
}

function buildProfileLevelUpEmbed({
  guild,
  displayName,
  avatarUrl,
  profileLevel,
  levelUpReward,
  rewardGranted,
  balance,
  totalMessages,
  voiceMinutes,
}) {
  const tier = getLevelUpTier(profileLevel);
  const guildName = guild?.name ?? 'Counter-Strike 2 Hungary';
  const guildIconUrl = guild?.iconURL?.({ size: 64 }) ?? undefined;

  return new EmbedBuilder()
    .setColor(tier.color)
    .setAuthor({
      name: displayName,
      iconURL: avatarUrl ?? undefined,
    })
    .setThumbnail(avatarUrl ?? null)
    .setTitle(`Szint ${formatNumber(profileLevel)} elérve! ${tier.emoji}`)
    .setDescription(formatLevelUpRewardDescription(levelUpReward, rewardGranted))
    .addFields(
      { name: 'Rang', value: tier.name, inline: true },
      { name: 'Kredit egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
      { name: 'Üzenetek összesen', value: formatNumber(totalMessages), inline: true },
      { name: 'Beszédidő összesen', value: formatMinutes(voiceMinutes), inline: true },
    )
    .setFooter({ text: `${guildName} • ${LEVEL_UP_FOOTER_TEXT}`, iconURL: guildIconUrl })
    .setTimestamp();
}

function buildProfileLevelUpDmEmbed({
  guild,
  avatarUrl,
  profileLevel,
  levelUpReward,
  rewardGranted,
  balance,
}) {
  const tier = getLevelUpTier(profileLevel);
  const guildName = guild?.name ?? 'Counter-Strike 2 Hungary';
  const guildIconUrl = guild?.iconURL?.({ size: 128 }) ?? undefined;

  return new EmbedBuilder()
    .setColor(tier.color)
    .setAuthor({
      name: guildName,
      iconURL: guildIconUrl,
    })
    .setThumbnail(avatarUrl ?? null)
    .setTitle(`Szint ${formatNumber(profileLevel)} elérve! ${tier.emoji}`)
    .setDescription(formatLevelUpRewardDescription(levelUpReward, rewardGranted))
    .addFields(
      { name: 'Rang', value: tier.name, inline: true },
      { name: 'Új egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
      { name: 'Szerver', value: guildName, inline: true },
    )
    .setFooter({ text: LEVEL_UP_FOOTER_TEXT, iconURL: guildIconUrl })
    .setTimestamp();
}

async function sendProfileLevelUpNotification({
  guild,
  user,
  profileLevel,
  fallbackChannel,
}) {
  if (!guild || !user) {
    return false;
  }

  const safeProfileLevel = Number.isFinite(profileLevel) ? Math.max(0, Math.floor(profileLevel)) : 0;
  const claimed = await claimProfileLevelNotification(guild.id, user.id, safeProfileLevel).catch(() => false);
  if (!claimed) {
    return false;
  }

  const levelUpReward = calculateProfileLevelReward(safeProfileLevel);
  let rewardGranted = levelUpReward <= 0;
  if (levelUpReward > 0) {
    try {
      await addCredits(guild.id, user.id, levelUpReward);
      rewardGranted = true;
    } catch (error) {
      console.error(`levelUpNotification: nem sikerült jóváírni ${levelUpReward} kreditet szintlépési jutalomként (guildId=${guild.id}, userId=${user.id}): ${error.message}`);
    }
  }

  const stats = await getUserStats(guild.id, user.id).catch(() => null);
  const member = guild.members?.cache?.get(user.id) ?? null;
  const displayName = member?.displayName ?? user.globalName ?? user.username ?? `Felhasználó ${user.id}`;
  const avatarUrl = user.displayAvatarURL?.({ size: 128, extension: 'png' }) ?? null;
  const balance = Number.isFinite(stats?.creditBalance) ? stats.creditBalance : levelUpReward;
  const totalMessages = Number.isFinite(stats?.totalMessages) ? stats.totalMessages : 0;
  const voiceMinutes = Number.isFinite(stats?.voiceSeconds) ? Math.round(stats.voiceSeconds / 60) : 0;
  const channel = await resolveLevelUpChannel(guild, fallbackChannel);

  const embed = buildProfileLevelUpEmbed({
    guild,
    displayName,
    avatarUrl,
    profileLevel: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    balance,
    totalMessages,
    voiceMinutes,
  });

  const sentMessage = channel
    ? await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    }).catch(() => null)
    : null;

  const dmEmbed = buildProfileLevelUpDmEmbed({
    guild,
    avatarUrl,
    profileLevel: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    balance,
  });

  const components = sentMessage?.url
    ? [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setURL(sentMessage.url)
          .setLabel('Szintlépés megnyitása'),
      ),
    ]
    : [];

  await user.send({
    embeds: [dmEmbed],
    components,
  }).catch(() => {});

  return true;
}

module.exports = {
  sendProfileLevelUpNotification,
  resolveLevelUpChannel,
};
