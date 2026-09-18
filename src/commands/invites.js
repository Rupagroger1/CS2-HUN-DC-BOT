const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { initDatabase } = require('../database');

const EMBED_COLOR = 0x2b88ff;

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return value.toLocaleString('hu-HU');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('invites')
    .setDescription('Meghívó statisztika összefoglaló (join/leave/fake/bonus).')
    .addUserOption((option) =>
      option
        .setName('felhasznalo')
        .setDescription('Hagyd üresen, ha a saját meghívóidat néznéd.')
        .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser('felhasznalo') ?? interaction.user;
    await interaction.deferReply();

    const db = await initDatabase();
    const stats = await db.get(
      `
        SELECT joins, leaves, fake, bonus
        FROM invite_stats
        WHERE guild_id = ? AND inviter_id = ?
      `,
      interaction.guild.id,
      targetUser.id,
    ) || { joins: 0, leaves: 0, fake: 0, bonus: 0 };

    const joins = stats.joins ?? 0;
    const leaves = stats.leaves ?? 0;
    const fake = stats.fake ?? 0;
    const bonus = stats.bonus ?? 0;
    const net = Math.max(0, joins - leaves);

    const lines = [
      `✅ ${formatNumber(joins)} csatlakozás`,
      `❌ ${formatNumber(leaves)} kilépés`,
      `🙈 ${formatNumber(fake)} fake`,
      `✨ ${formatNumber(bonus)} bónusz`,
    ];

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setAuthor({
        name: targetUser.tag,
        iconURL: targetUser.displayAvatarURL({ size: 256 }) ?? undefined,
      })
      .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
      .addFields(
        {
          name: '\u200b',
          value: lines.join('\n'),
        },
        {
          name: '\u200b',
          value: `Összesen **${formatNumber(net)}** nettó meghívásod van! 🎉`,
        },
      )
      .setFooter({
        text: interaction.guild.name,
        iconURL: interaction.guild.iconURL({ size: 256 }) ?? undefined,
      })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
