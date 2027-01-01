const { MessageFlags, SlashCommandBuilder } = require('discord.js');

// Csapattárs megdicsérése (a tulajdonos kérése, 2026-12-31). Ugyanaz a privát panel, mint a kész csapat kártyájának „Dicséret”
// gombjáé; a szabályok és a nézetek a services/praiseFlow.js-ben vannak.
module.exports = {
  rateLimitMs: 2500,
  data: new SlashCommandBuilder()
    .setName('rep')
    .setDescription('Dicsérd meg a csapattársadat, és nézd meg, te hány dicséretet kaptál.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Kit dicsérsz meg? (elhagyható: a listából is választhatsz)')
      .setRequired(false)),

  async execute(interaction) {
    const praise = interaction.client.lfgManager?.praise;
    if (!praise || !interaction.guild) {
      await interaction.reply({
        content: interaction.guild ? 'A dicséretek most nem érhetők el.' : 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await praise.command(interaction, interaction.options.getUser('tag'));
  },
};
