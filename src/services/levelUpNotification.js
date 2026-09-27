// Profilszint-lépés (profilszint = chatszint + hangszint, így minden chat- vagy hangszint-lépés egyben
// profilszint-lépés): jutalom jóváírása + értesítés a #szintlépés csatornában, a szint súlya szerint.
// - a kezdő szintek (LEVEL_UP_SILENT_BELOW alatt) csendesek: csak a kredit íródik jóvá;
// - normál szint: karcsú képkártya (jutalom, helyezés, haladás a következő mérföldkőig), a tag pingjével;
// - mérföldkő (minden PROFILE_LEVEL_MILESTONE_EVERY. szint): képkártya.
// Privát üzenetet (DM) nem küldünk: a ping értesít, és minden egy helyen marad.
const { AttachmentBuilder } = require('discord.js');
const { calculateProfileLevelReward, PROFILE_LEVEL_MILESTONE_EVERY } = require('../progression');
const { claimProfileLevelNotification, getUserStats } = require('../leveling');
const { addCredits } = require('./economy');
const { withTimeout } = require('./asyncUtils');
const { formatNumber, pickCompactDisplayName, loadAvatarImage } = require('./leaderboardCard');
const { getMemberProfileRankPosition } = require('./memberRankings');
const { renderLevelUpCard, renderLevelUpMilestoneCard } = require('./levelUpCard');
const { syncMemberLevelRole } = require('./levelRoles');

const DEFAULT_LEVEL_UP_CHANNEL_ID = '1393913569992638525';
const SILENT_BELOW_LEVEL = (() => {
  const raw = Number.parseInt(process.env.LEVEL_UP_SILENT_BELOW ?? '5', 10);
  return Number.isFinite(raw) ? Math.max(1, raw) : 5;
})();
const MILESTONE_EVERY = PROFILE_LEVEL_MILESTONE_EVERY > 0 ? PROFILE_LEVEL_MILESTONE_EVERY : 5;
const STEP_TIMEOUT_MS = 4000;
const RENDER_TIMEOUT_MS = 12000;

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function isMilestoneLevel(level) {
  return level > 0 && level % MILESTONE_EVERY === 0;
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

function rewardText(levelUpReward, rewardGranted) {
  if (levelUpReward <= 0) return null;
  return rewardGranted
    ? `+${formatNumber(levelUpReward)} kredit`
    : `⚠️ a ${formatNumber(levelUpReward)} kredites jutalom jóváírása nem sikerült, jelezd egy adminnak`;
}

// A lépő részszint ({ type: 'text' | 'voice', level }), ha ismert; a profilszint a kettő összege.
function normalizeSource(source) {
  const level = Number(source?.level);
  if (!['text', 'voice'].includes(source?.type) || !Number.isFinite(level) || level <= 0) return null;
  return { type: source.type, level: Math.floor(level) };
}

// Tartalék, ha a kártya nem készül el: egy sor, a tag pingjével.
function buildCompactMessage({ userId, level, levelUpReward, rewardGranted, rankPosition, source, newLevelRole }) {
  const parts = [`🎉 <@${userId}> elérte a **${formatNumber(level)}. szintet**!`];
  if (source) parts.push(`${source.type === 'voice' ? 'hangszint' : 'chatszint'} ${formatNumber(source.level)}`);
  const reward = rewardText(levelUpReward, rewardGranted);
  if (reward) parts.push(reward);
  if (rankPosition) parts.push(`#${rankPosition} a toplistán`);
  if (newLevelRole) parts.push(`új rang: <@&${newLevelRole.role.id}> ${newLevelRole.level}`);
  return {
    content: parts.join(' · '),
    allowedMentions: { users: [userId], roles: [], parse: [] },
  };
}

// Képkártya: normál szintnél karcsú kártya a mérföldkő-haladással, mérföldkőnél a nagy kártya.
// A szöveg gratulál, pingel, és kiírja az új SZINT-rangot (a rang-említés nem pingel); a részletek a kártyán vannak.
async function buildCardMessage({
  user, member, level, levelUpReward, rewardGranted, rankPosition, stats, source, newLevelRole,
}) {
  const displayName = pickCompactDisplayName(member?.displayName, user.globalName, user.username)
    || user.username
    || 'Ismeretlen';
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? user.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? null;
  const avatarImage = await loadAvatarImage(avatarUrl, STEP_TIMEOUT_MS);
  const milestone = isMilestoneLevel(level);
  const blockStart = milestone ? level : Math.floor(level / MILESTONE_EVERY) * MILESTONE_EVERY;
  const nextMilestone = blockStart + MILESTONE_EVERY;
  const rewardStat = {
    label: 'Jutalom',
    value: levelUpReward > 0 ? (rewardGranted ? `+${formatNumber(levelUpReward)} kredit` : 'jóváírás sikertelen') : '–',
  };
  const rankStat = { label: 'Helyezés', value: rankPosition ? `#${rankPosition}` : '–' };
  const cardInput = {
    level,
    displayName,
    userId: user.id,
    avatarImage,
    source,
    decorations: stats
      ? {
        frameId: stats.equippedAvatarFrameId ?? null,
        glowId: stats.equippedAvatarGlowId ?? null,
        crownId: stats.equippedAvatarCrownId ?? null,
      }
      : null,
  };

  const image = await withTimeout(
    () => (milestone
      ? renderLevelUpMilestoneCard({
        ...cardInput,
        stats: [rewardStat, rankStat, { label: 'Következő cél', value: `${formatNumber(nextMilestone)}. szint` }],
      })
      : renderLevelUpCard({
        ...cardInput,
        stats: [rewardStat, rankStat],
        track: { level, blockStart, milestone: nextMilestone },
      })),
    RENDER_TIMEOUT_MS,
    `Szintlépés-kártya (${user.id})`,
  );

  const lines = [milestone ? `🏆 Gratulálunk, <@${user.id}>!` : `🎉 <@${user.id}> szintet lépett!`];
  if (newLevelRole) {
    // Minden SZINT-rang neve „SZINT”, a szintet az ikon mutatja, az említés viszont ikon nélkül jelenik meg.
    lines.push(`Új rangod: <@&${newLevelRole.role.id}> ${newLevelRole.level}`);
  }
  if (levelUpReward > 0 && !rewardGranted) {
    lines.push(rewardText(levelUpReward, false));
  }
  return {
    content: lines.join('\n'),
    files: [new AttachmentBuilder(image, { name: `szint-${level}.png` })],
    allowedMentions: { users: [user.id], roles: [], parse: [] },
  };
}

async function sendProfileLevelUpNotification({
  guild,
  user,
  profileLevel,
  fallbackChannel,
  source = null,
}) {
  if (!guild || !user) {
    return false;
  }

  const safeSource = normalizeSource(source);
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

  // A SZINT-rang a csendes kezdő szinteken is igazodik; ha új rang került fel, az üzenet kiírja.
  const member = guild.members?.cache?.get(user.id)
    ?? (await guild.members?.fetch?.(user.id).catch(() => null))
    ?? null;
  const newLevelRole = member
    ? await syncMemberLevelRole(member, safeProfileLevel).catch((error) => {
      console.warn(`SZINT-rang frissítése sikertelen (${user.id}): ${error.message}`);
      return null;
    })
    : null;

  // Kezdő szint: nincs üzenet, hacsak a jutalom nem bukott el (azt jelezni kell).
  if (safeProfileLevel < SILENT_BELOW_LEVEL && rewardGranted) {
    return true;
  }

  const channel = await resolveLevelUpChannel(guild, fallbackChannel);
  if (!channel) {
    return true;
  }

  const rankPosition = await withTimeout(
    () => getMemberProfileRankPosition(guild, user.id),
    STEP_TIMEOUT_MS,
    `Szintlépés helyezés (${user.id})`,
  ).catch(() => null);
  const compact = buildCompactMessage({
    userId: user.id,
    level: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    rankPosition,
    source: safeSource,
    newLevelRole,
  });

  const stats = await getUserStats(guild.id, user.id).catch(() => null);
  const payload = await buildCardMessage({
    user,
    member,
    level: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    rankPosition,
    stats,
    source: safeSource,
    newLevelRole,
  }).catch((error) => {
    console.warn(`Szintlépés-kártya renderelése sikertelen, egysoros üzenet megy helyette: ${error.message}`);
    return compact;
  });

  await channel.send(payload).catch(() => null);
  return true;
}

module.exports = {
  sendProfileLevelUpNotification,
  resolveLevelUpChannel,
  isMilestoneLevel,
  SILENT_BELOW_LEVEL,
};
