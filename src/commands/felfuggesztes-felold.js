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
    .setDescription('Felfüggesztett szerep kézi feloldása egy tagnál.')
    .setDMPermission(false)
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Tag, akiről leveszed a felfüggesztést.')
      .setRequired(true)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      RENDSZERGAZDA_ROLE_IDS,
      'Nincs jogosultságod ehhez a parancshoz.',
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
        content: 'A megadott tag nem található a szerveren.',
      });
      return;
    }

    const role = await resolveSuspendedRole(interaction.guild);
    if (!role) {
      await interaction.editReply({
        content: 'Nem találom a Felfüggesztett szerepet. Ellenőrizd a beállítást.',
      });
      return;
    }

    if (!canBotManageRole(interaction.guild, role)) {
      await interaction.editReply({
        content: 'A bot nem tudja kezelni a Felfüggesztett szerepet.',
      });
      return;
    }

    if (!member.roles.cache.has(role.id)) {
      await interaction.editReply({
        content: 'A megadott tag nincs felfüggesztve.',
      });
      return;
    }

    try {
      await member.roles.remove(role, 'Felfüggesztett: kézi feloldás');
      await assignApprovedRoles(member, {
        reason: 'Auto-assign role after manual suspension release',
        logger: (message) => console.warn(message),
      });
    } catch (error) {
      await interaction.editReply({
        content: 'Nem sikerült feloldani a felfüggesztést. Próbáld meg később.',
      });
      return;
    }

    await interaction.editReply({
      content: `Felfüggesztés feloldva: ${member.user.tag}. Az alap rangok kiosztása is lefutott.`,
    });
  },
};
