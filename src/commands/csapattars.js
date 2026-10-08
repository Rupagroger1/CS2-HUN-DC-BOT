const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { MODES } = require('../services/lfgManager');

const MODE_CHOICES = Object.entries(MODES).map(([value, mode]) => ({ name: mode.label, value }));

// A csapatkereső játékosoknak szóló parancsa. Bárhol használható: a hirdetést a bot a mód csatornájába írja ki,
// így nem kell hozzá külön panel vagy szoba. A logika a services/lfgManager.js-ben van.
module.exports = {
  rateLimitMs: 2500,
  data: new SlashCommandBuilder()
    .setName('csapattars')
    .setNameLocalization('hu', 'csapattárs')
    .setDescription('Csapattárs keresése Premierhez, Versengőhöz, Szárnysegédhez és Faceithez.')
    .addSubcommand((sub) => sub
      .setName('kereses')
      .setNameLocalization('hu', 'keresés')
      .setDescription('Új keresés kiírása, a rangodnak megfelelő tagok értesítésével.')
      .addStringOption((option) => option
        .setName('mod')
        .setNameLocalization('hu', 'mód')
        .setDescription('Melyik játékmódhoz keresel csapattársat?')
        .setRequired(true)
        .addChoices(...MODE_CHOICES)))
    .addSubcommand((sub) => sub
      .setName('lista')
      .setDescription('A nyitott keresések listája, közvetlen jelentkezéssel.')
      .addStringOption((option) => option
        .setName('mod')
        .setNameLocalization('hu', 'mód')
        .setDescription('Csak ennek a módnak a keresései.')
        .addChoices(...MODE_CHOICES))
      .addBooleanOption((option) => option
        .setName('nekem')
        .setDescription('Csak a rangodnak megfelelő keresések.')))
    .addSubcommand((sub) => sub
      .setName('sajat')
      .setNameLocalization('hu', 'saját')
      .setDescription('A saját keresésed kezelése: szerkesztés, hangszoba, lezárás.')),

  async execute(interaction) {
    const manager = interaction.client.lfgManager;
    if (!manager) {
      await interaction.reply({ content: 'A csapatkereső most nem érhető el.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!interaction.guild) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }

    const sub = interaction.options.getSubcommand();
    if (sub === 'kereses') {
      await manager.startSearch(interaction, interaction.options.getString('mod', true));
    } else if (sub === 'lista') {
      await manager.showList(interaction, {
        mode: interaction.options.getString('mod'),
        onlyCompatible: interaction.options.getBoolean('nekem') ?? false,
      });
    } else if (sub === 'sajat') {
      await manager.showMine(interaction);
    }
  },
};
