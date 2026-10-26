// /1v1 – a közösségi 1v1 aréna szerver állapota: online-e, melyik pályán megy, kik játszanak, és hogyan lehet csatlakozni.
// Ugyanazt a kártyát mutatja, mint az állapotkártya-csatorna (services/arenaServer.js), csak privátban és frissen lekérdezve.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('1v1')
    .setDescription('A közösségi 1v1 aréna szerver: állapot, játékosok és csatlakozás.'),

  async execute(interaction) {
    const arena = interaction.client.arenaServer ?? null;
    if (!arena) {
      await interaction.reply({ content: 'Az 1v1 szerver figyelése most nem elérhető.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!arena.configured) {
      await interaction.reply({ ...arena.buildView(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    // A lekérdezés néhány másodpercig is tarthat (offline szervernél kivárjuk a választ), ezért előbb jelezzük, hogy dolgozunk.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const status = await arena.getFreshStatus();
    await interaction.editReply({ ...arena.buildView(status), allowedMentions: { parse: [] } });
  },
};
