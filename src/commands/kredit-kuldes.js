const {
  MessageFlags,
  SlashCommandBuilder,
} = require('discord.js');
const { transferCredits } = require('../services/economy');

const CREDIT_TRANSFER_COMMAND_TIMEOUT_MS = 45000;

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

module.exports = {
  timeoutMs: CREDIT_TRANSFER_COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: true,
  busyMessage: 'A kreditküldésed még fut. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('kredit-kuldes')
    .setNameLocalization('hu', 'kredit-küldés')
    .setDescription('Kredit küldése egy másik felhasználónak, napi fogadási limittel.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Kinek szeretnél kreditet küldeni?')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('osszeg')
      .setNameLocalization('hu', 'összeg')
      .setDescription('Az összeg kreditben (pozitív egész).')
      .setRequired(true)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser('tag', true);
    const amount = interaction.options.getInteger('osszeg', true);
    if (targetUser.id === interaction.user.id) {
      await interaction.reply({
        content: 'Saját magadnak nem küldhetsz kreditet.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (targetUser.bot) {
      await interaction.reply({
        content: 'Botoknak nem küldhetsz kreditet.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const member = interaction.options.getMember('tag')
      ?? interaction.guild.members.cache.get(targetUser.id)
      ?? await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!member) {
      await interaction.editReply({
        content: 'A megadott felhasználó nincs a szerveren.',
      });
      return;
    }

    try {
      const result = await transferCredits(
        interaction.guildId,
        interaction.user.id,
        targetUser.id,
        amount,
      );

      await interaction.editReply({
        content: [
          `Átutaltál **${formatNumber(result.amount)}** kreditet ${targetUser} felhasználónak.`,
          `Új egyenleged: **${formatNumber(result.fromBalance)}** kredit.`,
          `${targetUser} mai fogadott kreditje: **${formatNumber(result.receivedToday)} / ${formatNumber(result.dailyLimit)}**.`,
        ].join('\n'),
      });

      const dmText = [
        `Kaptál **${formatNumber(result.amount)}** kreditet ${interaction.user.tag ?? interaction.user.username} felhasználótól.`,
        `Új egyenleged: **${formatNumber(result.toBalance)}** kredit.`,
        `Mai fogadott kredit: **${formatNumber(result.receivedToday)} / ${formatNumber(result.dailyLimit)}**.`,
      ].join('\n');
      await targetUser.send({ content: dmText }).catch(() => {});
    } catch (error) {
      // transferCredits() már felhasználóbarát, magyar hibaüzenetekkel dob (pl. napi limit
      // elérve, nincs elég kredit) - ezeket eddig eldobtuk egy generikus szöveg mögött, így
      // a felhasználó sosem tudta meg, mi volt a tényleges ok.
      const content = typeof error?.message === 'string' && error.message.trim()
        ? error.message
        : 'Hiba történt a kreditküldés közben. Próbáld meg újra kicsit később.';
      await interaction.editReply({ content });
    }
  },
};
