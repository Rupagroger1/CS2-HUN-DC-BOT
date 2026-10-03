const {
  SlashCommandBuilder,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { ADMIN_ROLE_IDS, ensureRoleAccess } = require('../services/commandAccess');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('ticket-torles')
    .setNameLocalization('hu', 'ticket-törlés')
    .setDescription('Ticket lezárása és csatornájának törlése, opcionális indokkal.')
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
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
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

    const targetChannel = interaction.options.getChannel('csatorna') ?? interaction.channel;
    if (!targetChannel?.isTextBased()) {
      await interaction.reply({ content: 'Csak szöveges ticketcsatornát adhatsz meg.', flags: MessageFlags.Ephemeral });
      return;
    }

    const reason = interaction.options.getString('ok')?.trim() || null;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await manager.closeTicket({
      guild,
      channelId: targetChannel.id,
      closedBy: interaction.user,
      reason,
    });

    if (!result.success && result.code !== 'already_closed') {
      await interaction.editReply({ content: result.message ?? 'Ehhez a csatornához nem tartozik ticket.' });
      return;
    }

    await interaction.editReply({
      content: !targetChannel.deletable
        ? 'A ticket lezárva, de a csatornát nincs jogom törölni.'
        : result.code === 'already_closed'
          ? 'A ticket már le volt zárva, a csatorna törölve.'
          : 'A ticket lezárva, a csatorna pár másodperc múlva törlődik.',
    });
  },
};
