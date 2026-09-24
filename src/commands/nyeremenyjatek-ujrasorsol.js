const {
  SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const crypto = require('node:crypto');
const {
  getGiveawayById,
  getGiveawayByMessage,
  listEntries,
  updateGiveawayWinners,
} = require('../giveaways');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

function parseMessageLink(raw) {
  if (!raw) {
    return null;
  }
  const match = raw.match(/discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})/i);
  if (!match) {
    return null;
  }
  return {
    guildId: match[1],
    channelId: match[2],
    messageId: match[3],
  };
}

function selectWinners(entries, winnersCount = 1) {
  if (!entries || entries.length === 0) {
    return [];
  }

  const total = Math.max(1, Math.floor(winnersCount));
  const pool = entries.map((entry) => entry.userId);
  const shuffled = [...pool];

  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const count = Math.min(total, shuffled.length);
  const winners = new Set(shuffled.slice(0, count));
  return entries.filter((entry) => winners.has(entry.userId));
}

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('nyeremenyjatek-ujrasorsol')
    .setNameLocalization('hu', 'nyeremenyjatek-ujrasorsol')
    .setDescription('Nyereményjáték újrasorsolása azonosító vagy üzenet link alapján.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addIntegerOption((option) => option
      .setName('azonosito')
      .setDescription('Nyereményjáték azonosító (ID).')
      .setRequired(false))
    .addStringOption((option) => option
      .setName('uzenet_link')
      .setDescription('Nyereményjáték üzenet linkje.')
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ezt a parancsot csak a kijelölt admin rang használhatja.',
    );
    if (!hasAccess) return;

    const idInput = interaction.options.getInteger('azonosito');
    const linkInput = interaction.options.getString('uzenet_link');
    if (!idInput && !linkInput) {
      await interaction.reply({
        content: 'Adj meg nyereményjáték azonosítót vagy üzenet linket.',
      });
      return;
    }
    if (idInput && linkInput) {
      await interaction.reply({
        content: 'Csak azonosító vagy üzenet link adható meg, kérlek válassz egyet.',
      });
      return;
    }

    await interaction.deferReply();

    let giveaway = null;
    if (idInput) {
      giveaway = await getGiveawayById(idInput);
    } else if (linkInput) {
      const parsed = parseMessageLink(linkInput);
      if (!parsed) {
        await interaction.editReply({ content: 'Az üzenet link formátuma érvénytelen.' });
        return;
      }
      if (interaction.guildId && parsed.guildId !== interaction.guildId) {
        await interaction.editReply({ content: 'Csak a jelenlegi szerver nyereményjátéka sorsolható újra.' });
        return;
      }
      giveaway = await getGiveawayByMessage(parsed.guildId, parsed.messageId);
    }
    if (!giveaway) {
      await interaction.editReply({ content: 'Nem található ilyen nyereményjáték.' });
      return;
    }

    if (interaction.guildId && giveaway.guild_id && giveaway.guild_id !== interaction.guildId) {
      await interaction.editReply({ content: 'Csak a jelenlegi szerver nyereményjátéka sorsolható újra.' });
      return;
    }

    const now = Date.now();
    if (giveaway.status === 'active' && giveaway.end_time && giveaway.end_time > now) {
      await interaction.editReply({ content: 'A nyereményjáték még nem járt le, nem sorsolható újra.' });
      return;
    }

    const entries = await listEntries(giveaway.id);
    if (!entries.length) {
      await interaction.editReply({ content: 'Nincs érvényes jelentkező ehhez a nyereményjátékhoz.' });
      return;
    }

    const winnersCount = Number.isFinite(Number(giveaway.winners_count))
      ? Math.max(1, Math.floor(giveaway.winners_count))
      : 1;
    const winners = selectWinners(entries, winnersCount);
    const winnerIds = winners.map((entry) => entry.userId);
    const winnerIdsJson = winnerIds.length ? JSON.stringify(winnerIds) : null;

    await updateGiveawayWinners(giveaway.id, {
      winnerIds: winnerIdsJson,
      completedAt: giveaway.status === 'active' ? now : null,
    });

    const manager = interaction.client?.giveawayManager;
    // A poszt frissítése a háttérben: egy közzétett üzenet szerkesztése percekig is tarthat.
    if (manager?.scheduleRefresh) {
      manager.scheduleRefresh(giveaway.id, 0);
    }

    const logWinnerText = winnerIds.length
      ? winnerIds.map((id) => `<@${id}>`).join(', ')
      : 'senki (nincs érvényes jelentkezés)';
    const messageLink = giveaway.message_id
      ? `https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`
      : null;
    if (manager?.logGiveawayEvent) {
      await manager.logGiveawayEvent({
        guildId: giveaway.guild_id,
        title: 'Nyereményjáték újrasorsolva',
        color: 0x60a5fa,
        fields: [
          { name: 'ID', value: String(giveaway.id), inline: true },
          { name: 'Nyeremény', value: giveaway.prize || '-', inline: false },
          { name: 'Résztvevők', value: String(entries.length), inline: true },
          { name: 'Nyertesek', value: logWinnerText, inline: false },
          { name: 'Újrasorsolta', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Üzenet', value: messageLink ?? '-', inline: false },
        ],
      });
    }

    let channel = null;
    if (manager?.fetchChannel && giveaway.guild_id && giveaway.channel_id) {
      channel = await manager.fetchChannel(giveaway.guild_id, giveaway.channel_id);
    } else if (interaction.channel?.isTextBased?.()) {
      channel = interaction.channel;
    }

    const winnerText = winnerIds.length
      ? winnerIds.map((id) => `<@${id}>`).join(', ')
      : 'senki (nincs érvényes jelentkezés)';
    if (channel?.isTextBased?.()) {
      await channel.send({
        content: `**Újrasorsolás kész! Nyertes:** ${winnerText}`,
        allowedMentions: { users: winnerIds, roles: [], parse: [] },
      }).catch(() => {});
    }

    await interaction.editReply({
      content: [
        `Újrasorsolás kész. Nyertes(ek): ${winnerText}`,
        `Résztvevők: ${entries.length}`,
      ].join('\n'),
    });
  },
};
