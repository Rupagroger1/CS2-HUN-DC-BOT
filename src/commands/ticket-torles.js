const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const { ADMIN_ROLE_IDS, ensureRoleAccess } = require('../services/commandAccess');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('ticket-torles')
    .setNameLocalization('hu', 'ticket-törlés')
    .setDescription('Ticket csatorna törlése slash parancsból, opcionális indokkal.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Melyik ticketet töröljük? (alapértelmezés: aktuális csatorna)')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('ok')
      .setDescription('Törlés indoka')
      .setMaxLength(500)
      .setRequired(false)),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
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
        content: 'A ticket rendszer nem aktív.',
      });
      return;
    }

    const targetChannel = interaction.options.getChannel('csatorna') ?? interaction.channel;
    if (!targetChannel?.isTextBased()) {
      await interaction.reply({
        content: 'Csak szöveges ticket csatornát adhatsz meg törléshez.',
      });
      return;
    }

    const reason = interaction.options.getString('ok') ?? 'Nincs megadva.';

    const result = await manager.closeTicket({
      guild,
      channelId: targetChannel.id,
      closedBy: interaction.user,
      reason,
      suppressChannelNotice: true,
    });

    if (!result.success && result.code !== 'already_closed') {
      await interaction.reply({
        content: result.message ?? 'Nem találtam ticketet ehhez a csatornához, így nem tudom törölni.',
      });
      return;
    }

    const canDeleteChannel = Boolean(targetChannel?.deletable);
    const deleted = Boolean(result.deleted);

    await interaction.reply({
      content: deleted
        ? `✅ Ticket lezárva, csatorna törölve: ${targetChannel}`
        : canDeleteChannel
          ? `✅ Ticket lezárva, csatorna törlése folyamatban: ${targetChannel}`
          : 'Ticket lezárva, de nincs jogosultságom törölni ezt a csatornát.',
    });
  },
};
