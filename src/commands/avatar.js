const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

const AVATAR_COLOR = 0x00e7ff;

function buildAvatarEmbed(targetUser, requester) {
  const basePng = targetUser.displayAvatarURL({ size: 1024, extension: 'png', forceStatic: true });
  const dynamicExtension = targetUser.avatar?.startsWith('a_') ? 'gif' : 'png';
  const fullSize = targetUser.displayAvatarURL({
    size: 1024,
    extension: dynamicExtension,
    forceStatic: false,
  });

  const links = [
    `[PNG](${basePng})`,
  ];
  if (fullSize !== basePng) {
    links.push(`[Animált](${fullSize})`);
  }

  return new EmbedBuilder()
    .setColor(AVATAR_COLOR)
    .setAuthor({
      name: targetUser.tag,
      iconURL: basePng,
    })
    .setTitle('Avatár')
    .setDescription(`Profilkép letöltése: ${links.join(' • ')}`)
    .setImage(fullSize)
    .setFooter({ text: `Lekérte: ${requester.tag}` })
    .setTimestamp();
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('avatar')
    .setNameLocalization('hu', 'avatár')
    .setDescription('Megmutatja egy felhasználó profilképét/avatárját.')
    .addUserOption((option) =>
      option
        .setName('felhasznalo')
        .setNameLocalization('hu', 'felhasználó')
        .setDescription('Kinek az avatárját nézed meg? Ha üres, a sajátod.')
        .setRequired(false)),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('felhasznalo') ?? interaction.user;

    if (!targetUser) {
      await interaction.reply({
        content: 'Nem találtam a megadott felhasználót.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const embed = buildAvatarEmbed(targetUser, interaction.user);
    await interaction.reply({ embeds: [embed] });
  },
};
