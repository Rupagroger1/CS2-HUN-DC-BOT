const {
  AttachmentBuilder,
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');

// A heti XP toplista előnézete a mostani állásból. A heti számlálót nem nullázza, és az éles
// összesítő időpontját sem mozdítja el.
module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('heti-xp-teszt')
    .setDescription('A heti XP toplista előnézete a mostani állásból.'),

  async execute(interaction) {
    const targetChannel = interaction.options.getChannel('csatorna');
    if (targetChannel && !targetChannel.isTextBased()) {
      await interaction.reply({ content: 'Csak szöveges csatornába lehet küldeni.', flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const service = interaction.client.weeklyXpHighlightsService ?? null;
    let preview;
    try {
      preview = service ? await service.renderPreview() : null;
    } catch (error) {
      await interaction.editReply({ content: `Nem sikerült elkészíteni az előnézetet: ${error.message}` });
      return;
    }

    if (!preview) {
      await interaction.editReply({ content: 'Még nincs heti kiindulópont, amihez képest a növekedés számolható.' });
      return;
    }

    const payload = {
      content: '-# Heti XP toplista előnézete a mostani állásból (az éles heti összesítőt nem befolyásolja)',
      files: [new AttachmentBuilder(preview.imageBuffer, { name: 'heti-xp-elonezet.png' })],
      allowedMentions: { parse: [] },
    };

    if (targetChannel) {
      await targetChannel.send(payload);
      await interaction.editReply({ content: `Előnézet kiküldve ide: ${targetChannel}.` });
    } else {
      await interaction.editReply(payload);
    }
  },
};
