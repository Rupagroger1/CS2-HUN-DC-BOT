const {
  SlashCommandBuilder,
} = require('discord.js');
const { ensureRoleAccess, RENDSZERGAZDA_ROLE_IDS } = require('../services/commandAccess');
const {
  assignApprovedRoles,
  canBotManageRole,
  resolveSuspendedRole,
} = require('../services/accountQuarantine');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('felfuggesztes-felold')
    .setNameLocalization('hu', 'felfuggesztes-felold')
    .setDescription('Felfuggesztett szerep kezi feloldasa egy tagnal.')
    .setDMPermission(false)
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Tag, akirol leveszed a felfuggesztest.')
      .setRequired(true)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren hasznalhatod.',
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      RENDSZERGAZDA_ROLE_IDS,
      'Nincs jogosultsagod ehhez a parancshoz.',
    );
    if (!hasAccess) {
      return;
    }

    const targetUser = interaction.options.getUser('tag', true);
    await interaction.deferReply();

    const member = interaction.options.getMember('tag')
      ?? interaction.guild.members.cache.get(targetUser.id)
      ?? await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!member) {
      await interaction.editReply({
        content: 'A megadott tag nem talalhato a szerveren.',
      });
      return;
    }

    const role = await resolveSuspendedRole(interaction.guild);
    if (!role) {
      await interaction.editReply({
        content: 'Nem talalom a Felfuggesztett szerepet. Ellenorizd a beallitast.',
      });
      return;
    }

    if (!canBotManageRole(interaction.guild, role)) {
      await interaction.editReply({
        content: 'A bot nem tudja kezelni a Felfuggesztett szerepet.',
      });
      return;
    }

    if (!member.roles.cache.has(role.id)) {
      await interaction.editReply({
        content: 'A megadott tag nincs felfuggesztve.',
      });
      return;
    }

    try {
      await member.roles.remove(role, 'Felfuggesztett: kezi feloldas');
      await assignApprovedRoles(member, {
        reason: 'Auto-assign role after manual suspension release',
        logger: (message) => console.warn(message),
      });
    } catch (error) {
      await interaction.editReply({
        content: 'Nem sikerult feloldani a felfuggesztest. Probald meg kesobb.',
      });
      return;
    }

    await interaction.editReply({
      content: `Felfuggesztes feloldva: ${member.user.tag}. Az alap rangok kiosztasa is lefutott.`,
    });
  },
};
