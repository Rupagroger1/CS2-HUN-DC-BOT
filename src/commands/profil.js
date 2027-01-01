// /profil – a tag profilkártyája (a tulajdonos kérése, 2026-11-18: a /rank és a /kredit egy parancsban, a mostani
// méretben). A rangkártya (avatar, #helyezés, üzenet és hangidő, chat- és hangszint sáv) jobb oszlopában egymás alatt
// a SZINT és a KREDIT. Alatta a Rangkártya szerkesztése gomb. A Részletes profil gomb a tulajdonos kérésére 2026-11-29-én
// megszűnt; a régi üzeneteken maradt gombja érthető választ kap (RETIRED_PROFILE_PREFIX, index.js).
const {
  SlashCommandBuilder,
  ActionRowBuilder,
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
const { praiseCounts } = require('../services/praiseStore');

// A megszűnt „Részletes profil” gomb azonosító-előtagja (a régi /profil üzeneteken még ott lehet).
const RETIRED_PROFILE_PREFIX = 'profil:open:';
const RETIRED_PROFILE_TEXT = 'A Részletes profil megszűnt: a `/profil` kártya mutatja a helyezésedet, a szintedet és a kreditedet.';

function isRetiredProfileButton(customId) {
  return typeof customId === 'string' && customId.startsWith(RETIRED_PROFILE_PREFIX);
}

async function replyRetiredProfileButton(interaction) {
  await interaction.reply({ content: RETIRED_PROFILE_TEXT, flags: MessageFlags.Ephemeral });
}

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

// A gyorsítótárazott kép csak akkor használható, ha az XP és a kártya kinézete (téma, keret, fény, kiemelőszín)
// azóta nem változott.
function cardSignature(stats) {
  return [
    stats.creditBalance ?? 0,
    stats.textXP ?? 0,
    stats.voiceXP ?? 0,
    stats.equippedCardThemeId ?? '',
    stats.equippedAvatarFrameId ?? '',
    stats.equippedAvatarGlowId ?? '',
    stats.cardAccentColor ?? '',
  ].join('|');
}

function getCachedCard(guildId, userId, signature) {
  const key = getCacheKey(guildId, userId);
  const entry = rankCardCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    rankCardCache.delete(key);
    return null;
  }
  if (entry.signature !== signature) {
    return null;
  }
  return entry.buffer ?? null;
}

function setCachedCard(guildId, userId, signature, buffer) {
  if (!buffer || !Number.isFinite(RANK_CARD_CACHE_TTL_MS) || RANK_CARD_CACHE_TTL_MS <= 0) {
    return;
  }

  const key = getCacheKey(guildId, userId);
  rankCardCache.set(key, {
    buffer,
    signature,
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
      ...(extraStats.praises > 0 ? [{ name: 'Dicséretek', value: `**${formatNumber(extraStats.praises)}**`, inline: true }] : []),
    );
}

async function replyWithRankCardOrFallback(interaction, buffer, fallbackPayload, label) {
  const attachment = new AttachmentBuilder(buffer, { name: 'rank.png' });
  // A kártya alatt a weboldalas szerkesztő gombja (ha be van állítva; bárki megnyomhatja, a sajátját szerkeszti).
  const editorRow = interaction.client?.cardEditor?.buildOpenRow?.() ?? null;
  const components = editorRow?.components?.length
    ? [new ActionRowBuilder().addComponents(...editorRow.components)]
    : [];
  try {
    await withTimeout(
      () => interaction.editReply({ files: [attachment], components }),
      RANK_REPLY_TIMEOUT_MS,
      label,
    );
  } catch (error) {
    console.warn(`Rank kep kuldes fallbackra valt: ${error.message}`);
    await interaction.editReply({
      ...fallbackPayload,
      attachments: [],
      components,
    });
  }
}

// A rangkártya összes adata egy taghoz: a /rank és a weboldalas szerkesztő (élő előnézet) is ebből dolgozik, így a
// kettő ugyanazt a kártyát mutatja. A cardOptions a rankCard.js drawRankCard/generateRankCard bemenete (kép nélkül).
async function collectRankCardData(guild, targetUser, resolvedMember = null) {
  const [stats, member, combinedRank, praises] = await Promise.all([
    getUserStats(guild.id, targetUser.id),
    Promise.resolve(resolvedMember ?? guild.members.cache.get(targetUser.id) ?? null),
    resolveRankPosition(guild, targetUser.id),
    // A csapattársaktól kapott dicséretek (/rep); ha nem olvasható ki, a kártya nélküle készül el.
    praiseCounts(guild.id, [targetUser.id]).then((counts) => counts.get(String(targetUser.id)) ?? 0).catch(() => 0),
  ]);
  const textXP = stats.textXP ?? 0;
  const voiceXP = stats.voiceXP ?? 0;

  const displayName = pickShortestName(
    member?.displayName,
    targetUser.globalName,
    targetUser.username,
  ) || targetUser.username;

  // Profilszint = chatszint + hangszint, a kártyán a három szám mindig összeadódik.
  const progress = computeProfileProgress(textXP, voiceXP);
  const textLevel = progress.text;
  const voiceLevel = progress.voice;

  const extraStats = {
    totalMessages: stats.totalMessages ?? 0,
    voiceMinutes: Math.round((stats.voiceSeconds ?? 0) / 60),
    joinDate: member?.joinedAt ? member.joinedAt.toISOString() : null,
    praises,
  };
  const tier = getLevelTier(guild, progress.level);

  return {
    stats,
    displayName,
    combinedRank,
    progress,
    extraStats,
    signature: `${cardSignature(stats)}|${praises}`,
    avatarUrl: targetUser.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }),
    cardOptions: {
      username: displayName,
      userId: targetUser.id,
      overallRank: combinedRank,
      profileStats: {
        level: progress.level,
        totalXP: progress.profileXP,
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
      // A kiemelőszín a SZINT-rang színe, mint a szintlépés-kártyán (ha a tag nem választott sajátot).
      levelTier: tier ? { color: tier.color ?? null } : null,
      equippedThemeId: stats.equippedCardThemeId ?? null,
      equippedAvatarFrameId: stats.equippedAvatarFrameId ?? null,
      equippedAvatarGlowId: stats.equippedAvatarGlowId ?? null,
      accentColor: stats.cardAccentColor ?? null,
      // A /profil jobb oszlopában a SZINT alatt (2026-11-18, a /kredit helyett).
      creditBalance: Math.max(0, Math.round(Number(stats.creditBalance) || 0)),
    },
  };
}

module.exports = {
  timeoutMs: RANK_COMMAND_TIMEOUT_MS,
  disableAutoPrivateReplyTransport: true,
  preventConcurrentUsage: true,
  busyMessage: 'A profilkártyád még készül. Várd meg, amíg befejeződik.',
  // A weboldalas rangkártya-szerkesztő (cardEditorRelay.js) is ezzel gyűjti az előnézet adatait.
  collectRankCardData,
  isRetiredProfileButton,
  replyRetiredProfileButton,
  data: new SlashCommandBuilder()
    .setName('profil')
    .setDescription('A profilod egy kártyán: helyezés, szint, chat- és hangszint, kredit.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Kinek a profilját néznéd meg? (alapból a sajátod)')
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
      const resolvedMember = interaction.options.getMember('tag')
        ?? (interaction.user?.id === targetUser.id ? interaction.member : null)
        ?? guild.members.cache.get(targetUser.id)
        ?? null;
      const card = await collectRankCardData(guild, targetUser, resolvedMember);
      const { progress } = card;

      const fallbackPayload = {
        embeds: [
          buildRankFallbackEmbed({
            targetUser,
            displayName: card.displayName,
            combinedRank: card.combinedRank,
            profileXP: progress.profileXP,
            profileLevel: progress.level,
            textXP: card.stats.textXP ?? 0,
            textLevel: progress.text,
            voiceXP: card.stats.voiceXP ?? 0,
            voiceLevel: progress.voice,
            extraStats: card.extraStats,
          }),
        ],
      };

      const cached = getCachedCard(guild.id, targetUser.id, card.signature);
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
        () => generateRankCard({ ...card.cardOptions, avatarUrl: card.avatarUrl }),
        RANK_CARD_BUILD_TIMEOUT_MS,
        `Rangkártya generálása (${targetUser.id})`,
      );

      setCachedCard(guild.id, targetUser.id, card.signature, cardBuffer);

      await replyWithRankCardOrFallback(
        interaction,
        cardBuffer,
        fallbackPayload,
        `Rank kep kuldes (${targetUser.id})`,
      );
    } catch (error) {
      console.error(`Rangkártya generálása sikertelen: ${error.message}`);
      await interaction.editReply({
        content: 'A profilkártya betöltése túl sokáig tartott, vagy hiba lépett fel. Próbáld meg kicsit később.',
      });
    }
  },
};
