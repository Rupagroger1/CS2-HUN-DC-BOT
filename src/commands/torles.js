const {
  SlashCommandBuilder,
  PermissionsBitField,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

const MAX_DELETE = 100;
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('torles')
    .setNameLocalization('hu', 'törlés')
    .setDescription('Üzenetek törlése a csatornában.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addIntegerOption((option) => option
      .setName('mennyiseg')
      .setDescription('Hány üzenetet töröljünk? (max 100)')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(MAX_DELETE)),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ehhez a parancshoz a kijelölt admin rang szükséges.',
    );
    if (!hasAccess) return;

    const channel = interaction.channel;
    if (!channel?.isTextBased() || channel.isDMBased()) {
      await interaction.reply({
        content: 'Csak szöveges csatornában lehet üzenetet törölni.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const me = guild.members.me;
    const botCanDelete = channel.permissionsFor(me)?.has(PermissionsBitField.Flags.ManageMessages);
    if (!botCanDelete) {
      await interaction.reply({
        content: 'Nincs jogosultságom törölni ebben a csatornában (Manage Messages kell).',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const amount = interaction.options.getInteger('mennyiseg', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const commandReply = await interaction.fetchReply().catch(() => null);
      const fetchLimit = Math.min(MAX_DELETE, Math.max(amount + 5, amount));
      const fetched = await channel.messages.fetch({ limit: fetchLimit });
      if (!fetched.size) {
        await interaction.editReply({ content: 'Nem találtam törölhető üzenetet.' });
        return;
      }

      const cutoff = Date.now() - FOURTEEN_DAYS_MS;
      const recent = [];
      const old = [];
      let pinned = 0;
      let skippedSystem = 0;

      for (const msg of fetched.values()) {
        if (recent.length + old.length >= amount) {
          break;
        }
        if (commandReply?.id && msg.id === commandReply.id) {
          skippedSystem += 1;
          continue;
        }
        if (msg.pinned) {
          pinned += 1;
          continue;
        }
        if (msg.createdTimestamp >= cutoff) {
          recent.push(msg);
        } else {
          old.push(msg);
        }
      }

      let deletedCount = 0;
      // A naplóba üzenetenkénti bejegyzés helyett egy összesítő kerül (lent).
      const logManager = interaction.client.logManager;
      logManager?.noteBotDeletion?.([...recent, ...old].map((msg) => msg.id), null, { silent: true });

      if (recent.length) {
        const deleted = await channel.bulkDelete(recent, true);
        deletedCount += deleted.size;
      }

      for (const msg of old) {
        try {
          await msg.delete();
          deletedCount += 1;
        } catch {
          // Régi üzenet törlése sikertelen, lépjünk tovább.
        }
      }

      if (deletedCount > 0) {
        logManager?.log('messages', 'message_purge', {
          guildId: guild.id,
          channelId: channel.id,
          executorId: interaction.user.id,
          count: deletedCount,
          metadata: {
            userTag: interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username,
            username: interaction.user.username,
            avatarUrl: interaction.user.displayAvatarURL({ size: 128 }),
          },
        }).catch(() => {});
      }

      await interaction.editReply({
        content: `Törölve: ${deletedCount} üzenet.`,
      });
    } catch (error) {
      console.error('torles parancs hiba:', error);
      await interaction.editReply({
        content: 'Hiba történt törlés közben. Ellenőrizd a jogosultságokat vagy próbáld újra.',
      });
    }
  },
};
