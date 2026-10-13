const { MessageFlags, SlashCommandBuilder } = require('discord.js');

// 10 fős sorbaállás (PUG): a parancs kitesz egy lobby-kártyát „Csatlakozom / Kilépek” gombokkal. 10 főnél a bot két
// kiegyensúlyozott csapatot rak össze, a kapitányok felváltva tiltanak a pályákból, és mindkét csapat saját hangszobát kap.
// A logika a services/pugManager.js-ben van.
module.exports = {
  rateLimitMs: 3000,
  data: new SlashCommandBuilder()
    .setName('pug')
    .setDescription('10 fős meccs: kiegyensúlyozott csapatok, pályatiltás, saját hangszobák.'),

  async execute(interaction) {
    const manager = interaction.client.pugManager;
    if (!manager) {
      await interaction.reply({ content: 'A PUG most nem érhető el.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!interaction.guild) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    await manager.create(interaction);
  },
};
