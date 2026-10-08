const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { MODES } = require('../services/lfgManager');

const MODE_CHOICES = Object.entries(MODES).map(([value, mode]) => ({ name: mode.label, value }));

// A csapatkereső játékosoknak szóló parancsa: egyetlen parancs, amiből gombos menü nyílik (új keresés, nyitott
// keresések, a saját keresés). Bárhol használható: a hirdetést a bot a mód csatornájába írja ki, így nem kell hozzá külön
// panel vagy szoba. A logika a services/lfgManager.js-ben van.
module.exports = {
  rateLimitMs: 2500,
  data: new SlashCommandBuilder()
    .setName('csapattars')
    .setNameLocalization('hu', 'csapattárs')
    .setDescription('Csapattárs keresése Premierhez, Versengőhöz, Szárnysegédhez és Faceithez.')
    .addStringOption((option) => option
      .setName('mod')
      .setNameLocalization('hu', 'mód')
      .setDescription('Ha megadod, rögtön az űrlap nyílik meg. Nélküle a menü jelenik meg.')
      .addChoices(...MODE_CHOICES)),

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

    const modeKey = interaction.options.getString('mod');
    if (modeKey) {
      await manager.startSearch(interaction, modeKey);
    } else {
      await manager.showHub(interaction);
    }
  },
};
