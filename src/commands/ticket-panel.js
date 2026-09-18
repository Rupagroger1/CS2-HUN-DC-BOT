const {
  SlashCommandBuilder,
  ChannelType,
  PermissionsBitField,
} = require('discord.js');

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

    const hasPermission = interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)
      || interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
    if (!hasPermission) {
      await interaction.reply({
        content: 'Ehhez a parancshoz “Manage Server” vagy adminisztrátori jogosultság szükséges.',
      });
      return;
    }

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
