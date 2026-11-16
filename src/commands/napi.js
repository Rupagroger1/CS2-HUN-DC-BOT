const {
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const {
  getDailyRewardPreview, claimDailyReward, computeReward, CREDIT_DAILY_STREAK_CAP_DAYS,
} = require('../services/dailyReward');
const { renderDailyCard } = require('../services/dailyCard');

// 2026-11-17: a válasz képes kártya (services/dailyCard.js: mai jutalom, 7 napos sáv, sorozat, egyenleg); ha a kép nem
// rajzolható, a régi szöveges kártya a tartalék. A kép alt-szövege a teljes állapotot leírja (képernyőolvasó, próbák).
const RESET_TIME_FORMAT = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });

function resetText(nextResetAt) {
  return Number.isFinite(Number(nextResetAt)) ? `holnap ${RESET_TIME_FORMAT.format(new Date(Number(nextResetAt)))}` : 'holnap';
}

function displayNameOf(interaction) {
  return interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username ?? null;
}

// Képes válasz; hibánál null (a hívó a szöveges kártyát küldi).
async function buildCardReply({ state, interaction, reward, streak, balance, tomorrowReward, nextResetAt, content }) {
  try {
    const image = await renderDailyCard({
      state,
      name: displayNameOf(interaction),
      reward,
      streak,
      cap: CREDIT_DAILY_STREAK_CAP_DAYS,
      rewardForDay: computeReward,
      balance,
      tomorrowReward,
      resetText: resetText(nextResetAt),
    });
    const alt = [
      'Napi jutalom',
      state === 'claimed' ? `Felvéve: ${formatNumber(reward)} kredit` : `Ma már felvetted, következő: ${formatNumber(reward)} kredit`,
      `Sorozat: ${formatNumber(streak)} nap`,
      `Egyenleg: ${formatNumber(balance)} kredit`,
      `Holnap: ${formatNumber(tomorrowReward)} kredit`,
    ].join(' | ');
    return {
      content,
      files: [new AttachmentBuilder(image, { name: 'napi-jutalom.png', description: alt })],
      flags: MessageFlags.Ephemeral,
    };
  } catch (error) {
    console.error(`/napi: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    return null;
  }
}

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

      const card = await buildCardReply({
        state: 'claimed',
        interaction,
        reward: result.reward,
        streak: result.streak,
        balance: result.balanceAfter,
        tomorrowReward: result.tomorrowReward,
        nextResetAt: result.nextResetAt,
        content: `🎁 Felvetted a mai jutalmad: **${formatNumber(result.reward)}** kredit. A következőt <t:${unixSeconds(result.nextResetAt)}:R> veheted fel.`,
      });
      await interaction.reply(card ?? { embeds: [embed], flags: MessageFlags.Ephemeral });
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
        const card = preview ? await buildCardReply({
          state: 'already',
          interaction,
          reward: preview.tomorrowReward,
          streak,
          balance: preview.balance,
          tomorrowReward: preview.tomorrowReward,
          nextResetAt: preview.nextResetAt,
          content: `⏳ Ma már felvetted a jutalmad. A következőt (**${formatNumber(preview.tomorrowReward)}** kredit) <t:${unixSeconds(preview.nextResetAt)}:R> veheted fel.`,
        }) : null;
        await interaction.reply(card ?? { embeds: [embed], flags: MessageFlags.Ephemeral });
        return;
      }

      await interaction.reply({
        content: error.message ?? 'Nem sikerült felvenni a napi jutalmat.',
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
