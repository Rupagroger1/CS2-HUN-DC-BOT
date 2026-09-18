const {
  SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const {
  getGiveawayById,
  getGiveawayByMessage,
  listEntries,
  getEntryCount,
} = require('../giveaways');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

const MAX_ATTACHMENT_BYTES = 7_500_000;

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

function formatJoinedAt(value) {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'n/a';
  }
  return date.toISOString();
}

function buildExportLines(entries, metadata = {}) {
  const lines = [];
  lines.push(`Nyereményjáték azonosító: ${metadata.giveawayId ?? 'n/a'}`);
  if (metadata.channelId && metadata.messageId && metadata.guildId) {
    lines.push(`Csatorna: ${metadata.channelId}`);
    lines.push(`Üzenet: ${metadata.messageId}`);
    lines.push(`Ugrás: https://discord.com/channels/${metadata.guildId}/${metadata.channelId}/${metadata.messageId}`);
  }
  lines.push(`Résztvevők száma: ${entries.length}`);
  lines.push('');

  entries.forEach((entry, index) => {
    lines.push(
      `${index + 1}. ${entry.userId} <@${entry.userId}> - ${formatJoinedAt(entry.joinedAt)}`,
    );
  });

  return lines;
}

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('nyeremenyjatek-jelentkezok')
    .setDescription('Egy nyereményjáték összes jelentkezőjének listázása.')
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

    let giveaway = null;
    if (idInput) {
      giveaway = await getGiveawayById(idInput);
    } else if (linkInput) {
      const parsed = parseMessageLink(linkInput);
      if (!parsed) {
        await interaction.reply({
          content: 'Az üzenet link formátuma érvénytelen.',
        });
        return;
      }

      if (interaction.guildId && parsed.guildId !== interaction.guildId) {
        await interaction.reply({
          content: 'Csak a jelenlegi szerveren lévő nyereményjáték kérhető le.',
        });
        return;
      }

      giveaway = await getGiveawayByMessage(parsed.guildId, parsed.messageId);
    }

    if (!giveaway) {
      await interaction.reply({
        content: 'Nem található ilyen nyereményjáték.',
      });
      return;
    }

    if (interaction.guildId && giveaway.guild_id && giveaway.guild_id !== interaction.guildId) {
      await interaction.reply({
        content: 'Csak a jelenlegi szerveren lévő nyereményjáték kérhető le.',
      });
      return;
    }

    await interaction.deferReply();

    const entries = await listEntries(giveaway.id);
    const count = entries.length || await getEntryCount(giveaway.id);

    if (count === 0) {
      await interaction.editReply({ content: 'Erre a nyereményjátékra még nem jelentkezett senki.' });
      return;
    }

    const lines = buildExportLines(entries, {
      giveawayId: giveaway.id,
      guildId: giveaway.guild_id,
      channelId: giveaway.channel_id,
      messageId: giveaway.message_id,
    });
    const buffer = Buffer.from(lines.join('\n'), 'utf8');

    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      await interaction.editReply({
        content: `A lista túl nagy (${count} résztvevő). Kérlek szólj, és kisebb csomagokban küldöm.`,
      });
      return;
    }

    await interaction.editReply({
      content: `Résztvevők száma: ${count}`,
      files: [{ attachment: buffer, name: `nyeremenyjatek-${giveaway.id}-jelentkezok.txt` }],
    });
  },
};
