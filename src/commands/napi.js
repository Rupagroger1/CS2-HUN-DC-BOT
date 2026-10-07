const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { getDailyRewardPreview, claimDailyReward, CREDIT_DAILY_STREAK_CAP_DAYS } = require('../services/dailyReward');

const DAILY_COLOR = 0x16a34a;
const DAILY_ALREADY_COLOR = 0x475569;

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

// A sorozat előrehaladása a maximumig (pl. ▰▰▰▰▱▱▱▱▱▱ 4/10 sávban, 20 napos határnál).
function buildStreakBar(streak) {
  const segments = 10;
  const cap = Math.max(1, CREDIT_DAILY_STREAK_CAP_DAYS);
  const filled = Math.min(segments, Math.max(0, Math.round((Math.min(streak, cap) / cap) * segments)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(segments - filled)}`;
}

function unixSeconds(ms) {
  return Math.floor(Number(ms) / 1000);
}

module.exports = {
  rateLimitMs: 2500,
  data: new SlashCommandBuilder()
    .setName('napi')
    .setDescription('Napi kreditjutalom – minél több egymást követő napon jössz, annál nagyobb az összeg.'),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    try {
      const result = await claimDailyReward({ guildId, userId });
      const streakCapped = result.streak >= CREDIT_DAILY_STREAK_CAP_DAYS;

      const embed = new EmbedBuilder()
        .setColor(DAILY_COLOR)
        .setTitle('🎁 Napi jutalom felvéve')
        .setDescription(`Megkaptad a mai jutalmadat: **${formatNumber(result.reward)}** kredit.`)
        .addFields(
          {
            name: 'Sorozat',
            value: `${buildStreakBar(result.streak)}\n**${formatNumber(result.streak)}** nap${streakCapped ? ' (max)' : `, a maximum ${formatNumber(CREDIT_DAILY_STREAK_CAP_DAYS)} nap`}`,
            inline: false,
          },
          { name: 'Új egyenleged', value: `**${formatNumber(result.balanceAfter)}** kredit`, inline: true },
          { name: 'Holnapi jutalom', value: `**${formatNumber(result.tomorrowReward)}** kredit`, inline: true },
          { name: 'Újra felveheted', value: `<t:${unixSeconds(result.nextResetAt)}:R>`, inline: true },
        )
        .setFooter({ text: 'Gyere vissza holnap, hogy ne szakadjon meg a sorozatod!' });

      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    } catch (error) {
      if (error.code === 'ALREADY_CLAIMED') {
        const preview = await getDailyRewardPreview({ guildId, userId }).catch(() => null);
        const streak = Number(preview?.currentStreak ?? 0);
        const embed = new EmbedBuilder()
          .setColor(DAILY_ALREADY_COLOR)
          .setTitle('⏳ Ma már jártál itt')
          .setDescription(error.message)
          .addFields(
            {
              name: 'Jelenlegi sorozat',
              value: `${buildStreakBar(streak)}\n**${formatNumber(streak)}** nap`,
              inline: false,
            },
            { name: 'Egyenleged', value: `**${formatNumber(preview?.balance ?? 0)}** kredit`, inline: true },
            ...(preview?.nextResetAt
              ? [
                { name: 'Következő jutalom', value: `**${formatNumber(preview.tomorrowReward)}** kredit`, inline: true },
                { name: 'Felveheted', value: `<t:${unixSeconds(preview.nextResetAt)}:R>`, inline: true },
              ]
              : []),
          );
        await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        return;
      }

      await interaction.reply({
        content: error.message ?? 'Nem sikerült felvenni a napi jutalmat.',
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
