// Profilszint-lépés (profilszint = chatszint + hangszint, így minden chat- vagy hangszint-lépés egyben
// profilszint-lépés): jutalom jóváírása és a SZINT-rang igazítása, csendben.
// Üzenet 2026-12-22 óta nem megy ki (a tulajdonos kérése: senki sem követte a #szintlépés csatornát, az állás a /profil
// paranccsal nézhető meg). LEVEL_UP_MESSAGES=on visszakapcsolja a csatornaüzeneteket, a szint súlya szerint:
// - a kezdő szintek (LEVEL_UP_SILENT_BELOW alatt) csendesek: csak a kredit íródik jóvá;
// - normál szint: karcsú képkártya (jutalom, haladás a következő SZINT-rangig), a tag pingjével;
// - mérföldkő (minden PROFILE_LEVEL_MILESTONE_EVERY. szint): nagyobb képkártya, rangszerzésnél „ÚJ RANG”.
// A kártya kiemelőszíne a tag SZINT-rangjának színe.
// Privát üzenetet (DM) nem küldünk: a ping értesít, és minden egy helyen marad.
const { AttachmentBuilder } = require('discord.js');
const { calculateProfileLevelReward, PROFILE_LEVEL_MILESTONE_EVERY } = require('../progression');
const { claimProfileLevelNotification, getUserStats } = require('../leveling');
const { addCredits } = require('./economy');
const { withTimeout } = require('./asyncUtils');
const { formatNumber, pickCompactDisplayName, loadAvatarImage } = require('./leaderboardCard');
const { renderLevelUpCard } = require('./levelUpCard');
const { getLevelRoles, syncMemberLevelRole, toLevelTier } = require('./levelRoles');

const DEFAULT_LEVEL_UP_CHANNEL_ID = '1393913569992638525';
const LEVEL_UP_MESSAGES = /^(1|true|on|igen)$/i.test(String(process.env.LEVEL_UP_MESSAGES ?? '').trim());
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

// A SZINT-rangok közül a tag jelenlegi rangja, a következő rang és a haladás addig. Ha nincs több rang
// (50 fölött), a következő cél a következő mérföldkő.
function describeProgress(guild, level) {
  const levelRoles = guild ? getLevelRoles(guild) : [];
  const current = levelRoles.filter((entry) => entry.level <= level).at(-1) ?? null;
  const nextRole = levelRoles.find((entry) => entry.level > level) ?? null;
  const goal = nextRole ? nextRole.level : (Math.floor(level / MILESTONE_EVERY) + 1) * MILESTONE_EVERY;
  return {
    tier: toLevelTier(current),
    newRank: Boolean(current && current.level === level),
    next: {
      level: goal,
      blockStart: Math.min(level, Math.max(current?.level ?? 0, goal - MILESTONE_EVERY)),
      remaining: goal - level,
      tier: toLevelTier(nextRole),
    },
  };
}

// Tartalék, ha a kártya nem készül el: egy sor, a tag pingjével.
function buildCompactMessage({ userId, level, levelUpReward, rewardGranted, newLevelRole }) {
  const parts = [`🎉 <@${userId}> elérte a **${formatNumber(level)}. szintet**!`];
  const reward = rewardText(levelUpReward, rewardGranted);
  if (reward) parts.push(reward);
  if (newLevelRole) parts.push(`új rang: **SZINT ${newLevelRole.level}**`);
  return {
    content: parts.join(' · '),
    allowedMentions: { users: [userId], roles: [], parse: [] },
  };
}

// Képkártya: normál szintnél karcsú kártya a rang-haladással, mérföldkőnél a nagy kártya.
// A szöveg gratulál, pingel, és kiírja az új SZINT-rangot; a részletek a kártyán vannak.
async function buildCardMessage({
  guild, user, member, level, levelUpReward, rewardGranted, stats, newLevelRole,
}) {
  const displayName = pickCompactDisplayName(member?.displayName, user.globalName, user.username)
    || user.username
    || 'Ismeretlen';
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? user.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? null;
  const avatarImage = await loadAvatarImage(avatarUrl, STEP_TIMEOUT_MS);
  const milestone = isMilestoneLevel(level);
  const progress = describeProgress(guild, level);
  const cardInput = {
    level,
    displayName,
    userId: user.id,
    avatarImage,
    milestone,
    newRank: milestone && progress.newRank,
    reward: { amount: levelUpReward, granted: rewardGranted },
    tier: progress.tier,
    next: progress.next,
    decorations: stats
      ? {
        frameId: stats.equippedAvatarFrameId ?? null,
        glowId: stats.equippedAvatarGlowId ?? null,
      }
      : null,
  };

  const image = await withTimeout(
    () => renderLevelUpCard(cardInput),
    RENDER_TIMEOUT_MS,
    `Szintlépés-kártya (${user.id})`,
  );

  const lines = [milestone ? `🏆 Gratulálunk, <@${user.id}>!` : `🎉 <@${user.id}> szintet lépett!`];
  if (newLevelRole) {
    // Sima kiemelt szöveg, nem rang-említés: a kék rangcímke pingnek látszik mindenkinek, akin rajta van a rang.
    lines.push(`Új rangod: **SZINT ${newLevelRole.level}**`);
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
  messages = LEVEL_UP_MESSAGES,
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

  if (!messages) {
    return true;
  }

  // Kezdő szint: nincs üzenet, hacsak a jutalom nem bukott el (azt jelezni kell).
  if (safeProfileLevel < SILENT_BELOW_LEVEL && rewardGranted) {
    return true;
  }

  const channel = await resolveLevelUpChannel(guild, fallbackChannel);
  if (!channel) {
    return true;
  }

  const compact = buildCompactMessage({
    userId: user.id,
    level: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    newLevelRole,
  });

  const stats = await getUserStats(guild.id, user.id).catch(() => null);
  const payload = await buildCardMessage({
    guild,
    user,
    member,
    level: safeProfileLevel,
    levelUpReward,
    rewardGranted,
    stats,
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
