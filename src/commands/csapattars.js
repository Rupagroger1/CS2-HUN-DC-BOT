const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { MODES } = require('../services/lfgManager');

const MODE_CHOICES = Object.entries(MODES).map(([value, mode]) => ({ name: mode.label, value }));

// A csapatkereső játékosoknak szóló parancsa: a módot kötelező kiválasztani, és rögtön megnyílik az űrlap. A hirdetést a bot a
// mód csatornájába írja ki, így bárhol használható; a kezelés (lezárás, szerkesztés, hangszoba) a hirdetés Kezelés gombján
// van. Menü, lista vagy kitett panel nincs. A logika a services/lfgManager.js-ben van.
module.exports = {
  rateLimitMs: 2500,
  data: new SlashCommandBuilder()
    .setName('csapattars')
    .setNameLocalization('hu', 'csapattárs')
    .setDescription('Csapattárs keresése Premierhez, Versengőhöz, Szárnysegédhez, Faceithez és Rush-hoz.')
    .addStringOption((option) => option
      .setName('mod')
      .setNameLocalization('hu', 'mód')
      .setDescription('Melyik játékmódhoz keresel csapattársat?')
      .setRequired(true)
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

    // A mód kötelező; ha egy elavult (gyorsítótárazott) parancs-leírás mégis mód nélkül érkezik, a tag érthető választ kap.
    const modeKey = interaction.options.getString('mod');
    if (!modeKey || !Object.hasOwn(MODES, modeKey)) {
      await interaction.reply({
        content: 'Válaszd ki a játékmódot is: írd be, hogy `/csapattárs`, majd válassz a **mód** listából.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await manager.startSearch(interaction, modeKey);
  },
};
