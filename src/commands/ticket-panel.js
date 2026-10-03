const {
  SlashCommandBuilder,
  MessageFlags,
  PermissionsBitField,
} = require('discord.js');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

// A ticketpanelt a bot magától tartja karban a ticketnyitó csatornában; ez a parancs azonnal újraküldi.
module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('A ticketpanel újraküldése a ticketnyitó csatornába.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({ content: 'Csak szerveren használható.', flags: MessageFlags.Ephemeral });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ehhez a parancshoz a kijelölt admin rang szükséges.',
    );
    if (!hasAccess) return;

    const manager = interaction.client.ticketManager;
    if (!manager) {
      await interaction.reply({ content: 'A ticketrendszer nem aktív.', flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await manager.ensurePanel({ force: true }).catch((error) => ({ status: 'error', error }));
    if (result.status !== 'posted') {
      const reason = result.status === 'missing_channel'
        ? 'nem találom a ticketnyitó csatornát'
        : result.error?.message ?? result.status;
      await interaction.editReply({ content: `Nem sikerült újraküldeni a panelt: ${reason}.` });
      return;
    }
    await interaction.editReply({ content: `A ticketpanel újraküldve: <#${manager.panelChannelId}>` });
  },
};
