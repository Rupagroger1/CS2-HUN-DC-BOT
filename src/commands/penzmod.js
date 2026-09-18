const {
  SlashCommandBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { addCredits, removeCredits } = require('../services/economy');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('kredit')
    .setDescription('Admin parancs szerverpénz hozzáadására vagy levonására.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption((option) => option
      .setName('cel')
      .setDescription('A felhasználó, akin módosítasz.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('muvelet')
      .setDescription('Hozzáadás vagy levonás.')
      .setRequired(true)
      .addChoices(
        { name: 'Hozzáadás', value: 'add' },
        { name: 'Levonás', value: 'remove' },
      ))
    .addIntegerOption((option) => option
      .setName('osszeg')
      .setDescription('Összeg kreditben (pozitív egész).')
      .setRequired(true)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.' });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ehhez a parancshoz a kijelölt admin rang szükséges.',
    );
    if (!hasAccess) return;

    const target = interaction.options.getUser('cel', true);
    const op = interaction.options.getString('muvelet', true);
    const amount = interaction.options.getInteger('osszeg', true);

    try {
      let newBalance;
      if (op === 'add') {
        newBalance = await addCredits(interaction.guildId, target.id, amount);
        await interaction.reply({
          content: `Adtál **${formatNumber(amount)}** kreditet ${target} felhasználónak. Új egyenlege: **${formatNumber(newBalance)}**.`,
        });
      } else if (op === 'remove') {
        newBalance = await removeCredits(interaction.guildId, target.id, amount);
        await interaction.reply({
          content: `Elvettél **${formatNumber(amount)}** kreditet ${target} felhasználótól. Új egyenlege: **${formatNumber(newBalance)}**.`,
        });
      } else {
        await interaction.reply({ content: 'Ismeretlen művelet.' });
      }
    } catch (error) {
      await interaction.reply({
        content: 'Hiba történt a kreditmódosítás közben. Próbáld meg újra később.',
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
