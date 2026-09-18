const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

const MIN_DURATION_MS = 30 * 1000;
const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_WINNERS = 10;

function listMissingChannelPermissions(channel, member, { needsAttachment = false } = {}) {
  if (!channel?.permissionsFor || !member) {
    return ['Csatorna elérése'];
  }

  const requiredPermissions = [
    [PermissionFlagsBits.ViewChannel, 'Csatorna megtekintése'],
    [PermissionFlagsBits.EmbedLinks, 'Beágyazott linkek'],
  ];

  if (typeof channel.isThread === 'function' && channel.isThread()) {
    requiredPermissions.push([PermissionFlagsBits.SendMessagesInThreads, 'Üzenetküldés szálakban']);
  } else {
    requiredPermissions.push([PermissionFlagsBits.SendMessages, 'Üzenetküldés']);
  }

  if (needsAttachment) {
    requiredPermissions.push([PermissionFlagsBits.AttachFiles, 'Fájlok csatolása']);
  }

  const permissions = channel.permissionsFor(member);
  return requiredPermissions
    .filter(([permission]) => !permissions?.has(permission))
    .map(([, label]) => label);
}

function parseDuration(input) {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  const regex = /(\d+)\s*(d|h|m|s)/g;
  let match;
  let total = 0;
  while ((match = regex.exec(trimmed)) !== null) {
    const value = Number.parseInt(match[1], 10);
    const unit = match[2];
    if (Number.isNaN(value) || value <= 0) {
      return null;
    }
    switch (unit) {
      case 'd':
        total += value * 24 * 60 * 60 * 1000;
        break;
      case 'h':
        total += value * 60 * 60 * 1000;
        break;
      case 'm':
        total += value * 60 * 1000;
        break;
      case 's':
        total += value * 1000;
        break;
      default:
        return null;
    }
  }

  if (total === 0) {
    const numeric = Number.parseInt(trimmed, 10);
    if (Number.isFinite(numeric) && numeric > 0) {
      total = numeric * 60 * 1000;
    }
  }

  const leftover = trimmed.replace(regex, '').trim();
  if (leftover.length > 0) {
    return null;
  }

  return total > 0 ? total : null;
}

function normalizeWinnersCount(rawValue) {
  if (!Number.isFinite(rawValue)) {
    return 1;
  }
  return Math.max(1, Math.min(MAX_WINNERS, Math.floor(rawValue)));
}

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('nyeremenyjatek-uj')
    .setNameLocalization('hu', 'nyeremenyjatek-uj')
    .setDescription('Új nyereményjáték indítása a szerveren.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) => option
      .setName('nyeremeny')
      .setNameLocalization('hu', 'nyeremeny')
      .setDescription('Mit lehet nyerni?')
      .setRequired(true)
      .setMaxLength(120))
    .addStringOption((option) => option
      .setName('idotartam')
      .setNameLocalization('hu', 'idotartam')
      .setDescription('Időtartam pl.: 2d4h, 30m, 90s')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('nyertesek')
      .setNameLocalization('hu', 'nyertesek')
      .setDescription(`Nyertesek száma (1-${MAX_WINNERS}).`)
      .setMinValue(1)
      .setMaxValue(MAX_WINNERS))
    .addStringOption((option) => option
      .setName('leiras')
      .setNameLocalization('hu', 'leiras')
      .setDescription('Rövid leírás vagy feltételek')
      .setMaxLength(500))
    .addAttachmentOption((option) => option
      .setName('kep')
      .setNameLocalization('hu', 'kep')
      .setDescription('Kép csatolása a nyereményhez')
      .setRequired(false))
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Melyik csatornába kerüljön a nyereményjáték?')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),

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

    const manager = interaction.client.giveawayManager;
    if (!manager) {
      await interaction.reply({
        content: 'A nyereményjáték rendszer jelenleg nem érhető el.',
      });
      return;
    }

    const prize = interaction.options.getString('nyeremeny', true).trim();
    const durationInput = interaction.options.getString('idotartam', true);
    const winnersCount = normalizeWinnersCount(interaction.options.getInteger('nyertesek'));
    const description = interaction.options.getString('leiras')?.trim() || null;
    const attachment = interaction.options.getAttachment('kep') ?? null;
    const targetChannel = interaction.options.getChannel('csatorna') ?? interaction.channel;

    if (!targetChannel || !targetChannel.isTextBased()) {
      await interaction.reply({
        content: 'Csak szöveges csatornában indítható nyereményjáték.',
      });
      return;
    }

    if (!prize) {
      await interaction.reply({
        content: 'A nyeremény neve nem lehet üres.',
      });
      return;
    }

    const durationMs = parseDuration(durationInput);
    if (!durationMs || durationMs < MIN_DURATION_MS) {
      await interaction.reply({
        content: 'Az időtartam formátuma érvénytelen. Példa: `1h30m`, `45m`, `2d`.',
      });
      return;
    }

    if (durationMs > MAX_DURATION_MS) {
      await interaction.reply({
        content: 'Az időtartam legfeljebb 30 nap lehet.',
      });
      return;
    }

    let imageUrl = null;
    if (attachment) {
      const contentType = attachment.contentType ?? '';
      const looksLikeImage = contentType.startsWith('image/')
        || /\.(gif|png|jpe?g|webp)$/i.test(attachment.name ?? '');
      if (!looksLikeImage) {
        await interaction.reply({
          content: 'Csak kép formátumú fájl csatolható a nyereményhez.',
        });
        return;
      }
      imageUrl = attachment.url;
    }

    const botMember = interaction.guild.members.me
      ?? await interaction.guild.members.fetchMe().catch(() => null);
    const missingPermissions = listMissingChannelPermissions(targetChannel, botMember, {
      needsAttachment: Boolean(attachment),
    });
    if (missingPermissions.length > 0) {
      await interaction.reply({
        content: `Nem tudom kirakni a nyereményjátékot ebbe a csatornába. Hiányzó jogosultságok: ${missingPermissions.join(', ')}.`,
      });
      return;
    }

    await interaction.deferReply();

    try {
      const giveaway = await manager.create({
        guildId: interaction.guildId,
        channelId: targetChannel.id,
        prize,
        description,
        imageUrl,
        winnersCount,
        endTime: Date.now() + durationMs,
        createdBy: interaction.user.id,
      });

      const message = await manager.publish(giveaway, targetChannel);
      const jumpLink = `https://discord.com/channels/${interaction.guildId}/${targetChannel.id}/${message.id}`;

      await interaction.editReply({
        content: `A nyereményjáték elindult itt: ${jumpLink}`,
      });
    } catch (error) {
      console.error(`Giveaway create failed: ${error.message}`);
      await interaction.editReply({
        content: 'Nem sikerült létrehozni a nyereményjátékot. Ellenőrizd a csatorna jogosultságait és a csatolt képet, majd próbáld újra.',
      });
    }
  },
};
