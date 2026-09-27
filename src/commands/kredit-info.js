const {
  SlashCommandBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { getUserStats } = require('../leveling');
const { calculateProfileLevelReward } = require('../progression');
const { generateCreditCard } = require('../rankCard');
const { withTimeout } = require('../services/asyncUtils');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

const CREDIT_INFO_MEMBER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.CREDIT_INFO_MEMBER_FETCH_TIMEOUT_MS ?? '12000', 10);
const CREDIT_INFO_CARD_BUILD_TIMEOUT_MS = Number.parseInt(process.env.CREDIT_INFO_CARD_BUILD_TIMEOUT_MS ?? '20000', 10);
const CREDIT_INFO_REPLY_TIMEOUT_MS = Number.parseInt(process.env.CREDIT_INFO_REPLY_TIMEOUT_MS ?? '10000', 10);
const CREDIT_INFO_COMMAND_TIMEOUT_MS = Math.max(
  45000,
  CREDIT_INFO_MEMBER_FETCH_TIMEOUT_MS + CREDIT_INFO_CARD_BUILD_TIMEOUT_MS + 10000,
);
const CREDIT_CARD_CACHE_TTL_MS = Number.parseInt(process.env.CREDIT_CARD_CACHE_TTL_MS ?? '30000', 10);
const CREDIT_CARD_CACHE_MAX = Number.parseInt(process.env.CREDIT_CARD_CACHE_MAX ?? '80', 10);
const creditCardCache = new Map();

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatRelativeTimestamp(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Még nem volt kifizetés';
  }

  return `<t:${Math.floor(timestampMs / 1000)}:R>`;
}

function getCreditCacheKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function getCachedCreditCard(guildId, userId, snapshot) {
  const key = getCreditCacheKey(guildId, userId);
  const entry = creditCardCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    creditCardCache.delete(key);
    return null;
  }
  if (
    entry.snapshot.balance !== snapshot.balance
    || entry.snapshot.totalMessages !== snapshot.totalMessages
    || entry.snapshot.voiceSeconds !== snapshot.voiceSeconds
    || entry.snapshot.profileLevel !== snapshot.profileLevel
    || entry.snapshot.lastPayoutAt !== snapshot.lastPayoutAt
    || entry.snapshot.nextLevelReward !== snapshot.nextLevelReward
    || entry.snapshot.displayName !== snapshot.displayName
    || entry.snapshot.avatarUrl !== snapshot.avatarUrl
    || entry.snapshot.equippedCardThemeId !== snapshot.equippedCardThemeId
    || entry.snapshot.equippedAvatarFrameId !== snapshot.equippedAvatarFrameId
    || entry.snapshot.equippedAvatarGlowId !== snapshot.equippedAvatarGlowId
    || entry.snapshot.equippedAvatarCrownId !== snapshot.equippedAvatarCrownId
  ) {
    return null;
  }
  return entry.buffer ?? null;
}

function setCachedCreditCard(guildId, userId, snapshot, buffer) {
  if (!buffer || !Number.isFinite(CREDIT_CARD_CACHE_TTL_MS) || CREDIT_CARD_CACHE_TTL_MS <= 0) {
    return;
  }

  const key = getCreditCacheKey(guildId, userId);
  creditCardCache.set(key, {
    buffer,
    snapshot,
    expiresAt: Date.now() + CREDIT_CARD_CACHE_TTL_MS,
  });

  const max = Number.isFinite(CREDIT_CARD_CACHE_MAX) ? Math.max(10, CREDIT_CARD_CACHE_MAX) : 80;
  while (creditCardCache.size > max) {
    const oldestKey = creditCardCache.keys().next().value;
    if (!oldestKey) break;
    creditCardCache.delete(oldestKey);
  }
}

function buildCreditFallbackEmbed(targetUser, stats, nextLevelReward, displayName) {
  return new EmbedBuilder()
    .setColor(0x38bdf8)
    .setTitle(`Kredit info - ${displayName}`)
    .setThumbnail(targetUser.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }))
    .addFields(
      {
        name: 'Egyenleg',
        value: `**${formatNumber(stats?.creditBalance ?? 0)} kredit**`,
        inline: true,
      },
      {
        name: 'Profil szint',
        value: `**${formatNumber(stats?.profileLevel ?? 0)}**`,
        inline: true,
      },
      {
        name: 'Következő jutalom',
        value: `**${formatNumber(nextLevelReward)} kredit**`,
        inline: true,
      },
      {
        name: 'Összes üzenet',
        value: `**${formatNumber(stats?.totalMessages ?? 0)}**`,
        inline: true,
      },
      {
        name: 'Beszédidő',
        value: `**${formatNumber(Math.round((stats?.voiceSeconds ?? 0) / 60))} perc**`,
        inline: true,
      },
      {
        name: 'Utolsó kifizetés',
        value: formatRelativeTimestamp(stats?.creditLastPayoutAt ?? null),
        inline: true,
      },
    );
}

async function replyWithCreditCardOrFallback(interaction, buffer, fallbackPayload, label) {
  const attachment = new AttachmentBuilder(buffer, { name: 'kredit.png' });
  try {
    await withTimeout(
      () => interaction.editReply({ files: [attachment] }),
      CREDIT_INFO_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Kreditkártya küldése fallbackra vált: ${error.message}`);
    await interaction.editReply({
      ...fallbackPayload,
      attachments: [],
    });
  }
}

module.exports = {
  timeoutMs: CREDIT_INFO_COMMAND_TIMEOUT_MS,
  disableAutoPrivateReplyTransport: true,
  preventConcurrentUsage: true,
  busyMessage: 'A kreditkártyád még készül. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('kredit')
    .setNameLocalization('hu', 'kredit')
    .setDescription('Kreditáttekintés magadról (adminoknak másokról is).')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Ha megadod, az ő adatait mutatja.')
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser('tag') ?? interaction.user;
    const viewingSelf = targetUser.id === interaction.user.id;
    const resolvedMember = interaction.options.getMember('tag')
      ?? (viewingSelf ? interaction.member : null)
      ?? interaction.guild.members.cache.get(targetUser.id)
      ?? null;

    if (!viewingSelf) {
      const hasAccess = await ensureRoleAccess(
        interaction,
        ADMIN_ROLE_IDS,
        'Más felhasználó kreditjét csak admin jogosultsággal nézheted meg.',
      );
      if (!hasAccess) return;
    }

    await interaction.deferReply();

    try {
      const stats = await getUserStats(interaction.guildId, targetUser.id);
      const nextLevelReward = calculateProfileLevelReward((stats?.profileLevel ?? 0) + 1);
      const avatarUrl = targetUser.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true });

      let displayName = resolvedMember?.displayName ?? targetUser.globalName ?? targetUser.username;
      const member = resolvedMember
        ?? await withTimeout(
          () => interaction.guild.members.fetch(targetUser.id).catch(() => null),
          CREDIT_INFO_MEMBER_FETCH_TIMEOUT_MS,
          `Kredit member fetch (${targetUser.id})`,
        );
      if (member?.displayName) {
        displayName = member.displayName;
      }

      const snapshot = {
        balance: stats?.creditBalance ?? 0,
        totalMessages: stats?.totalMessages ?? 0,
        voiceSeconds: stats?.voiceSeconds ?? 0,
        profileLevel: stats?.profileLevel ?? 0,
        lastPayoutAt: stats?.creditLastPayoutAt ?? null,
        nextLevelReward,
        displayName,
        avatarUrl,
        equippedCardThemeId: stats?.equippedCardThemeId ?? null,
        equippedAvatarFrameId: stats?.equippedAvatarFrameId ?? null,
        equippedAvatarGlowId: stats?.equippedAvatarGlowId ?? null,
        equippedAvatarCrownId: stats?.equippedAvatarCrownId ?? null,
      };
      const fallbackPayload = {
        embeds: [buildCreditFallbackEmbed(targetUser, stats, nextLevelReward, displayName)],
      };

      const cached = getCachedCreditCard(interaction.guildId, targetUser.id, snapshot);
      if (cached) {
        await replyWithCreditCardOrFallback(
          interaction,
          cached,
          fallbackPayload,
          `Kreditkártya küldése (${targetUser.id})`,
        );
        return;
      }

      const cardBuffer = await withTimeout(
        () => generateCreditCard({
          username: displayName,
          avatarUrl,
          balance: snapshot.balance,
          nextLevelReward,
          lastPayoutAt: snapshot.lastPayoutAt,
          totalMessages: snapshot.totalMessages,
          voiceSeconds: snapshot.voiceSeconds,
          profileLevel: snapshot.profileLevel,
          equippedThemeId: snapshot.equippedCardThemeId,
          equippedAvatarFrameId: snapshot.equippedAvatarFrameId,
          equippedAvatarGlowId: snapshot.equippedAvatarGlowId,
          equippedAvatarCrownId: snapshot.equippedAvatarCrownId,
        }),
        CREDIT_INFO_CARD_BUILD_TIMEOUT_MS,
        `Kreditkártya generálása (${targetUser.id})`,
      );

      setCachedCreditCard(interaction.guildId, targetUser.id, snapshot, cardBuffer);

      await replyWithCreditCardOrFallback(
        interaction,
        cardBuffer,
        fallbackPayload,
        `Kreditkártya küldése (${targetUser.id})`,
      );
    } catch (error) {
      console.error(`Kreditkártya generálása sikertelen: ${error.message}`);

      const stats = await getUserStats(interaction.guildId, targetUser.id).catch(() => null);
      const nextLevelReward = calculateProfileLevelReward((stats?.profileLevel ?? 0) + 1);
      const displayName = targetUser.globalName ?? targetUser.username;

      await interaction.editReply({
        embeds: [buildCreditFallbackEmbed(targetUser, stats, nextLevelReward, displayName)],
      });
    }
  },
};
