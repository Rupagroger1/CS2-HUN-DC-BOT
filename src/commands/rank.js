const {
  SlashCommandBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const {
  getCombinedRankPosition,
  getUserStats,
} = require('../leveling');
const { computeProfileProgress } = require('../progression');
const { generateRankCard } = require('../rankCard');
const { withTimeout } = require('../services/asyncUtils');
const { getMemberProfileRankPosition } = require('../services/memberRankings');
const { getLevelTier } = require('../services/levelRoles');

// A helyezés ugyanabból a tagokra szűrt rangsorból jön, mint a /toplista-é, így a kettő egyezik.
// Ha a szűrt rangsor épp nem érhető el gyorsan (pl. első taglista-lekérés), marad a nyers SQL-helyezés.
const RANK_POSITION_TIMEOUT_MS = 4000;

async function resolveRankPosition(guild, userId) {
  const memberRank = await withTimeout(
    () => getMemberProfileRankPosition(guild, userId),
    RANK_POSITION_TIMEOUT_MS,
    `Rangsor-helyezés (${userId})`,
  ).catch(() => null);
  return memberRank ?? getCombinedRankPosition(guild.id, userId);
}

const RANK_CARD_CACHE_TTL_MS = Number.parseInt(process.env.RANK_CARD_CACHE_TTL_MS ?? '45000', 10);
const RANK_CARD_CACHE_MAX = Number.parseInt(process.env.RANK_CARD_CACHE_MAX ?? '80', 10);
const RANK_MEMBER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.RANK_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const RANK_CARD_BUILD_TIMEOUT_MS = Number.parseInt(process.env.RANK_CARD_BUILD_TIMEOUT_MS ?? '20000', 10);
const RANK_REPLY_TIMEOUT_MS = Number.parseInt(process.env.RANK_REPLY_TIMEOUT_MS ?? '10000', 10);
const RANK_COMMAND_TIMEOUT_MS = Math.max(
  35000,
  RANK_MEMBER_FETCH_TIMEOUT_MS + RANK_CARD_BUILD_TIMEOUT_MS + 8000,
);
const rankCardCache = new Map();

function getCacheKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function getCachedCard(guildId, userId, textXP, voiceXP, equippedThemeId, avatarDecorations) {
  const key = getCacheKey(guildId, userId);
  const entry = rankCardCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    rankCardCache.delete(key);
    return null;
  }
  if (
    entry.textXP !== textXP
    || entry.voiceXP !== voiceXP
    || entry.equippedThemeId !== equippedThemeId
    || entry.equippedAvatarFrameId !== avatarDecorations.frameId
    || entry.equippedAvatarGlowId !== avatarDecorations.glowId
    || entry.equippedAvatarCrownId !== avatarDecorations.crownId
  ) {
    return null;
  }
  return entry.buffer ?? null;
}

function setCachedCard(guildId, userId, textXP, voiceXP, equippedThemeId, avatarDecorations, buffer) {
  if (!buffer || !Number.isFinite(RANK_CARD_CACHE_TTL_MS) || RANK_CARD_CACHE_TTL_MS <= 0) {
    return;
  }

  const key = getCacheKey(guildId, userId);
  rankCardCache.set(key, {
    buffer,
    textXP,
    voiceXP,
    equippedThemeId,
    equippedAvatarFrameId: avatarDecorations.frameId,
    equippedAvatarGlowId: avatarDecorations.glowId,
    equippedAvatarCrownId: avatarDecorations.crownId,
    createdAt: Date.now(),
    expiresAt: Date.now() + RANK_CARD_CACHE_TTL_MS,
  });

  const max = Number.isFinite(RANK_CARD_CACHE_MAX) ? Math.max(10, RANK_CARD_CACHE_MAX) : 80;
  while (rankCardCache.size > max) {
    const oldestKey = rankCardCache.keys().next().value;
    if (!oldestKey) break;
    rankCardCache.delete(oldestKey);
  }
}

function pickShortestName(...candidates) {
  const valid = candidates.filter(Boolean);
  if (!valid.length) return '';
  return valid.reduce((shortest, current) => {
    const shortestLen = Array.from(shortest).length;
    const currentLen = Array.from(current).length;
    return currentLen < shortestLen ? current : shortest;
  });
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function buildRankFallbackEmbed({
  targetUser,
  displayName,
  combinedRank,
  profileXP,
  profileLevel,
  textXP,
  textLevel,
  voiceXP,
  voiceLevel,
  extraStats,
}) {
  return new EmbedBuilder()
    .setColor(0x60a5fa)
    .setTitle(`Rank - ${displayName}`)
    .setThumbnail(targetUser.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }))
    .addFields(
      {
        name: 'Profil',
        value: `Szint **${formatNumber(profileLevel)}** (${formatNumber(textLevel.level)} + ${formatNumber(voiceLevel.level)})\n${formatNumber(profileXP)} XP`,
        inline: true,
      },
      {
        name: 'Helyezés',
        value: `**#${formatNumber(combinedRank)}**`,
        inline: true,
      },
      {
        name: 'Beszédidő',
        value: `**${formatNumber(extraStats.voiceMinutes ?? 0)} perc**`,
        inline: true,
      },
      {
        name: 'Chat',
        value: `Szint **${formatNumber(textLevel.level)}**\n${formatNumber(textXP)} XP`,
        inline: true,
      },
      {
        name: 'Hang',
        value: `Szint **${formatNumber(voiceLevel.level)}**\n${formatNumber(voiceXP)} XP`,
        inline: true,
      },
      {
        name: 'Üzenetek',
        value: `**${formatNumber(extraStats.totalMessages ?? 0)}**`,
        inline: true,
      },
    );
}

async function replyWithRankCardOrFallback(interaction, buffer, fallbackPayload, label) {
  const attachment = new AttachmentBuilder(buffer, { name: 'rank.png' });
  try {
    await withTimeout(
      () => interaction.editReply({ files: [attachment] }),
      RANK_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Rank kep kuldes fallbackra valt: ${error.message}`);
    await interaction.editReply({
      ...fallbackPayload,
      attachments: [],
    });
  }
}

module.exports = {
  timeoutMs: RANK_COMMAND_TIMEOUT_MS,
  disableAutoPrivateReplyTransport: true,
  preventConcurrentUsage: true,
  busyMessage: 'A rangkártyád még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Megmutatja egy felhasználó rangkártyáját.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Melyik felhasználó rangkártyáját néznéd meg?')
      .setRequired(false)),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('tag') ?? interaction.user;
    const guild = interaction.guild;

    if (!guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    try {
      const stats = await getUserStats(guild.id, targetUser.id);
      const textXP = stats.textXP ?? 0;
      const voiceXP = stats.voiceXP ?? 0;
      const equippedThemeId = stats.equippedCardThemeId ?? null;
      const avatarDecorations = {
        frameId: stats.equippedAvatarFrameId ?? null,
        glowId: stats.equippedAvatarGlowId ?? null,
        crownId: stats.equippedAvatarCrownId ?? null,
      };

      const resolvedMember = interaction.options.getMember('tag')
        ?? (interaction.user?.id === targetUser.id ? interaction.member : null)
        ?? guild.members.cache.get(targetUser.id)
        ?? null;
      const memberPromise = Promise.resolve(resolvedMember);
      const combinedRankPromise = resolveRankPosition(guild, targetUser.id);
      const [member, combinedRank] = await Promise.all([
        memberPromise,
        combinedRankPromise,
      ]);

      const displayName = pickShortestName(
        member?.displayName,
        targetUser.globalName,
        targetUser.username,
      ) || targetUser.username;

      // Profilszint = chatszint + hangszint, a kártyán a három szám mindig összeadódik.
      const progress = computeProfileProgress(textXP, voiceXP);
      const profileXP = progress.profileXP;
      const textLevel = progress.text;
      const voiceLevel = progress.voice;

      const extraStats = {
        totalMessages: stats.totalMessages ?? 0,
        voiceMinutes: Math.round((stats.voiceSeconds ?? 0) / 60),
        joinDate: member?.joinedAt ? member.joinedAt.toISOString() : null,
      };
      const fallbackPayload = {
        embeds: [
          buildRankFallbackEmbed({
            targetUser,
            displayName,
            combinedRank,
            profileXP,
            profileLevel: progress.level,
            textXP,
            textLevel,
            voiceXP,
            voiceLevel,
            extraStats,
          }),
        ],
      };

      const cached = getCachedCard(guild.id, targetUser.id, textXP, voiceXP, equippedThemeId, avatarDecorations);
      if (cached) {
        await replyWithRankCardOrFallback(
          interaction,
          cached,
          fallbackPayload,
          `Rank kep kuldes (${targetUser.id})`,
        );
        return;
      }

      const cardBuffer = await withTimeout(
        () => generateRankCard({
          username: displayName,
          userId: targetUser.id,
          avatarUrl: targetUser.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }),
          overallRank: combinedRank,
          profileStats: {
            level: progress.level,
            totalXP: profileXP,
          },
          textStats: {
            level: textLevel.level,
            xpIntoLevel: textLevel.xpIntoLevel,
            xpForNextLevel: textLevel.xpForNextLevel,
            totalXP: textXP,
            nextLevelTotalXP: textLevel.xpForNextLevel,
            rank: combinedRank,
          },
          voiceStats: {
            level: voiceLevel.level,
            xpIntoLevel: voiceLevel.xpIntoLevel,
            xpForNextLevel: voiceLevel.xpForNextLevel,
            totalXP: voiceXP,
            nextLevelTotalXP: voiceLevel.xpForNextLevel,
            rank: combinedRank,
          },
          extraStats,
          // A kiemelőszín a SZINT-rang színe, mint a szintlépés-kártyán.
          levelTier: getLevelTier(guild, progress.level),
          equippedThemeId,
          equippedAvatarFrameId: avatarDecorations.frameId,
          equippedAvatarGlowId: avatarDecorations.glowId,
          equippedAvatarCrownId: avatarDecorations.crownId,
        }),
        RANK_CARD_BUILD_TIMEOUT_MS,
        `Rangkártya generálása (${targetUser.id})`,
      );

      setCachedCard(guild.id, targetUser.id, textXP, voiceXP, equippedThemeId, avatarDecorations, cardBuffer);

      await replyWithRankCardOrFallback(
        interaction,
        cardBuffer,
        fallbackPayload,
        `Rank kep kuldes (${targetUser.id})`,
      );
    } catch (error) {
      console.error(`Rangkártya generálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A rangkártya betöltése túl sokáig tartott, vagy hiba lépett fel. Próbáld meg kicsit később.',
      });
    }
  },
};
