const {
  SlashCommandBuilder,
  ChannelType,
  PermissionsBitField,
} = require('discord.js');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Fejlett, modern ticket-panel kihelyezése.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Melyik csatornába küldjük a panelt? (alapértelmezetten az aktuális)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({
        content: 'Csak szerveren használható.',
      });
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
      await interaction.reply({
        content: 'A ticket rendszer nincs inicializálva.',
      });
      return;
    }

    const targetChannel = interaction.options.getChannel('csatorna') ?? interaction.channel;

    if (!targetChannel?.isTextBased()) {
      await interaction.reply({
        content: 'A ticket panelt csak szöveges csatornába küldheted.',
      });
      return;
    }

    await manager.deployPanel({
      channel: targetChannel,
      executor: interaction.user,
    });

    await interaction.reply({
      content: `✅ Ticket panel publikálva itt: ${targetChannel}`,
    });
  },
};
