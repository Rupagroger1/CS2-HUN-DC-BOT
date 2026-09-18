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
const LEVEL_UP_EMBED_COLOR = 0x10b981;
const LEVEL_UP_TITLE_EMOJIS = ['🙌', '🎉', '🥳', '🤩', '👏', '💪', '💯'];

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

function getLevelUpEmbedColor(profileLevel) {
  if (profileLevel >= 50) {
    return 0xf59e0b;
  }
  if (profileLevel >= 25) {
    return 0xeab308;
  }
  if (profileLevel >= 10) {
    return 0x8b5cf6;
  }
  if (profileLevel >= 5) {
    return 0x3b82f6;
  }
  return LEVEL_UP_EMBED_COLOR;
}

function getLevelUpTitleEmoji(profileLevel) {
  const normalizedLevel = Number.isFinite(profileLevel) ? Math.max(0, Math.floor(profileLevel)) : 0;
  return LEVEL_UP_TITLE_EMOJIS[normalizedLevel % LEVEL_UP_TITLE_EMOJIS.length];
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
  displayName,
  avatarUrl,
  profileLevel,
  levelUpReward,
  rewardGranted,
  balance,
  totalMessages,
  voiceMinutes,
}) {
  return new EmbedBuilder()
    .setColor(getLevelUpEmbedColor(profileLevel))
    .setAuthor({
      name: displayName,
      iconURL: avatarUrl ?? undefined,
    })
    .setTitle(`Szint ${formatNumber(profileLevel)} elérve! ${getLevelUpTitleEmoji(profileLevel)}`)
    .setDescription(formatLevelUpRewardDescription(levelUpReward, rewardGranted))
    .addFields(
      { name: 'Kredit egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
      { name: 'Üzenetek összesen', value: formatNumber(totalMessages), inline: true },
      { name: 'Beszédidő összesen', value: formatMinutes(voiceMinutes), inline: true },
    );
}

function buildProfileLevelUpDmEmbed({
  guild,
  profileLevel,
  levelUpReward,
  rewardGranted,
  balance,
}) {
  const guildIconUrl = guild?.iconURL?.({ size: 128 }) ?? undefined;

  return new EmbedBuilder()
    .setColor(getLevelUpEmbedColor(profileLevel))
    .setAuthor({
      name: guild?.name ?? 'Counter-Strike 2 Hungary',
      iconURL: guildIconUrl,
    })
    .setTitle(`Szint ${formatNumber(profileLevel)} elérve! ${getLevelUpTitleEmoji(profileLevel)}`)
    .setDescription(formatLevelUpRewardDescription(levelUpReward, rewardGranted))
    .addFields(
      { name: 'Új egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
      { name: 'Szerver', value: guild?.name ?? 'Counter-Strike 2 Hungary', inline: true },
    );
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
      console.error(`levelUpNotification: nem sikerult jovairni ${levelUpReward} kreditet szintlepesi jutalomkent (guildId=${guild.id}, userId=${user.id}): ${error.message}`);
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
