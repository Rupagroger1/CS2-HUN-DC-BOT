// /profil – egy tag mindene egy kártyán (a tulajdonos kérése, 2026-11-18): szint és helyezés (mint a /rank), kredit, VIP,
// 1v1 ELO és mérleg (az összekötött Steam-fiókból, mint a /1v1 profil), üzenetek, hangban töltött idő, skinkvíz-rekord.
// A kártya: src/services/profileCard.js. Csak olvas, semmit nem módosít.
const {
  SlashCommandBuilder,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { collectRankCardData } = require('./rank');
const { getLinkedSteamId } = require('../services/steamLinkService');
const { hasVipRole } = require('../services/vipReward');
const { getPersonalBest } = require('../services/skinQuizScores');
const { tierOf } = require('../services/arenaTiers');
const { renderProfileCard } = require('../services/profileCard');
const { loadAvatarImage, formatNumber } = require('../services/leaderboardCard');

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

module.exports = {
  data: new SlashCommandBuilder()
    .setName('profil')
    .setDescription('Egy tag mindene egy kártyán: szint, kredit, 1v1 ELO, VIP, skinkvíz-rekord.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Kinek a profilját nézed meg? (Ha üres, a sajátod.)')
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const user = interaction.options.getUser('tag') ?? interaction.user;
    if (user.bot) {
      await interaction.reply({ content: 'Botnak nincs profilja.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply();
    const { guild } = interaction;
    const member = interaction.options.getMember?.('tag')
      ?? (user.id === interaction.user.id ? interaction.member : null)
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
  },
};
