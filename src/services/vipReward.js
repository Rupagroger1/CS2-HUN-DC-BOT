const { XP_TYPES, getUserStats } = require('../leveling');

const DEFAULT_LEVEL_UP_CHANNEL_ID = '1393913569992638525';
const VIP_ROLE_ID = process.env.VIP_ROLE_ID ?? '1113267230549999666';
const VIP_TEXT_LEVEL_MIN = 25;
const VIP_VOICE_LEVEL_MIN = 25;
// A tulajdonos döntése (2026-11-15): a VIP a támogatók köszönete (vipWelcome.js), ezért a 25/25-ös szintért már nem jár
// automatikusan. Akinek már megvan, megtartja. VIP_LEVEL_REWARD=on visszakapcsolja a régi szintjutalmat.
const VIP_LEVEL_REWARD = /^(1|true|on|igen)$/i.test(String(process.env.VIP_LEVEL_REWARD ?? '').trim());

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

// VIP-e a tag (a támogatók köszönete, vipWelcome.js): a weboldal jelvénye és a játékszerver kiemelése ebből dől el.
function hasVipRole(member, roleId = VIP_ROLE_ID) {
  return Boolean(roleId && member?.roles?.cache?.has?.(roleId));
}

function isVipEligible(stats) {
  if (!stats) {
    return false;
  }
  const textLevel = stats.textLevel ?? 0;
  const voiceLevel = stats.voiceLevel ?? 0;
  return textLevel >= VIP_TEXT_LEVEL_MIN && voiceLevel >= VIP_VOICE_LEVEL_MIN;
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

async function ensureVipReward({ guild, userId, user = null, stats = null, fallbackChannel = null, enabled = VIP_LEVEL_REWARD }) {
  if (!enabled || !guild || !userId || !VIP_ROLE_ID) {
    return false;
  }

  const member = guild.members.cache.get(userId)
    ?? await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    return false;
  }

  const latestStats = stats ?? await getUserStats(guild.id, userId);
  if (!isVipEligible(latestStats)) {
    return false;
  }

  const alreadyHasRole = member.roles.cache.has(VIP_ROLE_ID);
  if (alreadyHasRole) {
    return false;
  }

  const roleGranted = await member.roles.add(VIP_ROLE_ID).catch((error) => {
    console.error(`vipReward: nem sikerült VIP szerepet adni (guildId=${guild.id}, userId=${userId}): ${error.message}`);
    return null;
  });
  if (!roleGranted) {
    // Ne küldjünk gratuláció üzenetet, ha a szerep kiosztása ténylegesen nem sikerült
    // (pl. hiányzó bot jogosultság vagy szerep-hierarchia ütközés).
    return false;
  }

  const channel = await resolveLevelUpChannel(guild, fallbackChannel);
  if (!channel) {
    return true;
  }

  const mention = user?.toString?.() ?? `<@${userId}>`;
  const content = `🎉 Gratulálok ${mention}, elérted a **25/25** szintet és megkaptad a **VIP** rangot!`;

  await channel.send({
    content,
    allowedMentions: { users: [userId], roles: [], parse: [] },
  });

  return true;
}

module.exports = {
  ensureVipReward,
  hasVipRole,
  isVipEligible,
  VIP_LEVEL_REWARD,
  VIP_ROLE_ID,
  VIP_TEXT_LEVEL_MIN,
  VIP_VOICE_LEVEL_MIN,
};

