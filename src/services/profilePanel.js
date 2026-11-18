// Részletes profil – egy tag mindene egy kártyán (a tulajdonos kérése, 2026-11-18): szint és helyezés (mint a /rank),
// kredit, VIP, 1v1 ELO és mérleg (az összekötött Steam-fiókból), üzenetek, hangban töltött idő,
// skinkvíz-rekord. A kártya: src/services/profileCard.js. Csak olvas, semmit nem módosít.
// Ugyanaznap este a parancsok szűrésekor (a tulajdonos döntése) a /profil önálló parancsból a /rank kártya „Részletes
// profil” gombja lett: bárki megnyomhatja, és csak ő látja (privát válasz) annak a tagnak a profilját, akié a rangkártya.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');

const BUTTON_PREFIX = 'profil:open:';
const { getLinkedSteamId } = require('./steamLinkService');
const { hasVipRole } = require('./vipReward');
const { getPersonalBest } = require('./skinQuizScores');
const { tierOf } = require('./arenaTiers');
const { renderProfileCard } = require('./profileCard');
const { loadAvatarImage, formatNumber } = require('./leaderboardCard');
const { calculateProfileLevelReward } = require('../progression');

const AVATAR_TIMEOUT_MS = 2500;

function hoursText(minutes) {
  const hours = Math.floor((minutes ?? 0) / 60);
  return hours >= 1 ? `${formatNumber(hours)} óra` : `${formatNumber(Math.round(minutes ?? 0))} perc`;
}

function altOf(data) {
  const parts = [
    'Profil',
    `Név: ${data.name}`,
    `Szint: ${data.level}`,
    `Helyezés: ${data.serverRank ?? '–'}`,
    `Kredit: ${formatNumber(data.credits)}`,
    `VIP: ${data.vip ? 'igen' : 'nem'}`,
  ];
  if (data.arena?.linked && data.arena.duels > 0) {
    parts.push(`1v1 ELO: ${data.arena.elo}${data.arena.rank ? ` (#${data.arena.rank})` : ''}`, `Mérleg: ${data.arena.wins}–${data.arena.losses}`);
  } else {
    parts.push(`1v1: ${data.arena?.linked ? 'még nincs párbaja' : 'nincs Steam-kötés'}`);
  }
  parts.push(`Üzenetek: ${formatNumber(data.messages)}`, `Hangban: ${hoursText(data.voiceMinutes)}`, `Skinkvíz: ${data.quizBest || '–'}`);
  return parts.join(' | ');
}

async function showProfile(interaction, user, { ephemeral = false } = {}) {
  if (!interaction.guild) {
    await interaction.reply({ content: 'Ezt csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!user || user.bot) {
    await interaction.reply({ content: 'Botnak nincs profilja.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  const { guild } = interaction;
  // A rank.js-t itt töltjük be (a rank.js is ezt a modult tölti be a gombhoz).
  const { collectRankCardData } = require('../commands/profil');
  const member = (user.id === interaction.user.id ? interaction.member : null)
    ?? guild.members.cache.get(user.id)
    ?? await guild.members.fetch?.(user.id).catch(() => null)
    ?? null;

  let card;
  let steamId64;
  let quizBest;
  let avatar;
  try {
    [card, steamId64, quizBest, avatar] = await Promise.all([
      collectRankCardData(guild, user, member),
      getLinkedSteamId(user.id).catch(() => null),
      getPersonalBest(guild.id, user.id).catch(() => 0),
      loadAvatarImage(user.displayAvatarURL?.({ extension: 'png', size: 256, forceStatic: true }), AVATAR_TIMEOUT_MS).catch(() => null),
    ]);
  } catch (error) {
    console.error(`Profil: az adatok nem gyűjthetők (${user.id}): ${error.message}`);
    await interaction.editReply({ content: 'A profil most nem készíthető el, próbáld újra egy kicsit később.' }).catch(() => {});
    return;
  }
  const ratings = interaction.client.arenaRatings ?? null;
  const player = steamId64 && ratings ? await ratings.getPlayer(steamId64).catch(() => null) : null;
  const tier = player ? tierOf(player.elo) : null;

  const data = {
    name: card.displayName,
    avatar,
    seed: user.id,
    vip: hasVipRole(member),
    level: card.progress.level,
    levelColor: card.cardOptions.levelTier?.color ?? null,
    serverRank: Number.isFinite(card.combinedRank) ? card.combinedRank : null,
    joinedAt: card.extraStats.joinDate,
    credits: card.stats.creditBalance ?? 0,
    // A kifizetés részletei (2026-11-18-ig a /kredit kártyáján): a következő szintért járó jutalom és az utolsó kifizetés.
    nextReward: calculateProfileLevelReward((card.progress.level ?? 0) + 1),
    lastPayoutAt: card.stats.creditLastPayoutAt ?? null,
    messages: card.extraStats.totalMessages,
    voiceMinutes: card.extraStats.voiceMinutes,
    arena: steamId64
      ? {
        linked: true,
        elo: player?.elo ?? 0,
        rank: player?.rank ?? null,
        wins: player?.wins ?? 0,
        losses: player?.losses ?? 0,
        duels: player?.duels ?? 0,
        minDuels: player?.minDuels ?? ratings?.minDuels ?? 0,
        tierName: tier?.name ?? null,
        tierColor: tier?.color ?? null,
      }
      : { linked: false },
    quizBest: quizBest ?? 0,
  };

  try {
    const image = await renderProfileCard(data);
    await interaction.editReply({
      files: [new AttachmentBuilder(image, { name: 'profil.png', description: altOf(data) })],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error(`Profil: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embed = new EmbedBuilder()
      .setColor(0x7fb4ff)
      .setTitle(`👤 ${data.name}${data.vip ? ' · VIP' : ''}`)
      .setDescription(altOf(data).split(' | ').slice(2).join('\n'));
    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

// A /rank kártya alatti gomb (bárki megnyomhatja; a kattintó privátban kapja annak a tagnak a profilját, akié a kártya).
function profileButton(userId) {
  return new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${userId}`)
    .setLabel('Részletes profil')
    .setEmoji('👤')
    .setStyle(ButtonStyle.Secondary);
}

function isProfileButton(customId) {
  return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
}

async function handleProfileButton(interaction) {
  const userId = interaction.customId.slice(BUTTON_PREFIX.length);
  if (!/^\d{5,25}$/.test(userId)) return;
  const user = interaction.client.users.cache.get(userId)
    ?? await interaction.client.users.fetch(userId).catch(() => null);
  if (!user) {
    await interaction.reply({ content: 'Ez a tag már nem található.', flags: MessageFlags.Ephemeral });
    return;
  }
  await showProfile(interaction, user, { ephemeral: true });
}

module.exports = {
  BUTTON_PREFIX,
  handleProfileButton,
  isProfileButton,
  profileButton,
  profileRow: (userId) => new ActionRowBuilder().addComponents(profileButton(userId)),
  showProfile,
};
