const {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const access = require('../admin/access');
const { MODES } = require('../services/lfgManager');

const MODE_CHOICES = Object.entries(MODES).map(([value, mode]) => ({ name: mode.label, value }));

function formatMinutes(ms) {
  if (ms == null) return '–';
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 90) return `${minutes} perc`;
  return `${(minutes / 60).toFixed(1).replace('.', ',')} óra`;
}

function statsLine(bucket) {
  if (!bucket.created) return 'nincs keresés';
  const rate = bucket.decided > 0 ? `${Math.round((bucket.full / bucket.decided) * 100)}%` : '–';
  return [
    `kiírt **${bucket.created}**`,
    `megvolt a csapat **${bucket.full}** (${rate})`,
    `lejárt **${bucket.expired}**`,
    `lezárt **${bucket.closed}**`,
    `összeállási idő (medián) **${formatMinutes(bucket.medianFillMs)}**`,
  ].join(' · ');
}

// A csapatkereső adminisztrátori parancsa: egyetlen parancs, a `művelet` választja ki, mit tegyen (panel, csatornák,
// hangszoba-kategória, állapotellenőrzés, statisztika, lezárás). A többi mező a műveletek kiegészítő adata.
// A játékosoknak szóló parancs a /csapattárs. A jogosultság műveletenként állítható (access: `csapatkereso <művelet>`).
const ACTION_CHOICES = [
  { name: 'Állapot ellenőrzése', value: 'allapot' },
  { name: 'Statisztika (napok)', value: 'statisztika' },
  { name: 'Panel kitétele (csatorna)', value: 'panel' },
  { name: 'Mód csatornájának beállítása (mód, csatorna)', value: 'csatorna' },
  { name: 'Hangszoba-kategória beállítása (kategória)', value: 'hangszoba' },
  { name: 'Keresés lezárása (azonosító)', value: 'lezaras' },
];

module.exports = {
  rateLimitMs: 2000,
  data: new SlashCommandBuilder()
    .setName('csapatkereso')
    .setNameLocalization('hu', 'csapatkereső')
    .setDescription('Csapatkereső beállítások és statisztika (adminisztrátoroknak).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption((option) => option
      .setName('muvelet')
      .setNameLocalization('hu', 'művelet')
      .setDescription('Mit szeretnél csinálni?')
      .setRequired(true)
      .addChoices(...ACTION_CHOICES))
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Panelhez / mód csatornájához: melyik csatorna? (üresen: ez / az alapértelmezett)')
      .addChannelTypes(ChannelType.GuildText))
    .addStringOption((option) => option
      .setName('mod')
      .setNameLocalization('hu', 'mód')
      .setDescription('Csatorna-beállításhoz: melyik játékmód?')
      .addChoices(...MODE_CHOICES))
    .addChannelOption((option) => option
      .setName('kategoria')
      .setNameLocalization('hu', 'kategória')
      .setDescription('Hangszobához: ide nyílnak a privát hangszobák (üresen: a keresés csatornájának kategóriája).')
      .addChannelTypes(ChannelType.GuildCategory))
    .addIntegerOption((option) => option
      .setName('napok')
      .setDescription('Statisztikához: hány napra visszamenőleg? (alapból 7)')
      .addChoices({ name: '7 nap', value: 7 }, { name: '14 nap', value: 14 }, { name: '30 nap', value: 30 }))
    .addIntegerOption((option) => option
      .setName('azonosito')
      .setNameLocalization('hu', 'azonosító')
      .setDescription('Lezáráshoz: a keresés száma (a hirdetés láblécében: Keresés #12).')
      .setMinValue(1)),

  async execute(interaction) {
    const manager = interaction.client.lfgManager;
    if (!manager) {
      await interaction.reply({ content: 'A csapatkereső nem fut.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!interaction.guild) {
      await interaction.reply({ content: 'Ezt csak a szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }

    const action = interaction.options.getString('muvelet', true);
    const denial = access.denialText(interaction.member, `csapatkereso ${action}`);
    if (denial) {
      await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild;

    if (action === 'panel') {
      const channel = interaction.options.getChannel('csatorna') ?? interaction.channel;
      if (!channel?.isTextBased?.()) {
        await interaction.editReply({ content: 'Csak szöveges csatornát adhatsz meg.' });
        return;
      }
      const result = await manager.ensurePanel({ force: true, channelId: channel.id }).catch((error) => ({ status: 'error', error }));
      if (result.status !== 'posted') {
        await interaction.editReply({ content: `A panelt nem sikerült kitenni: ${result.error?.message ?? result.status}` });
        return;
      }
      await interaction.editReply({
        content: `✅ A csapatkereső panel kikerült ide: <#${channel.id}>. A korábbi panel (a régi rendszeré is) törlődött, a bot ezután is karbantartja.`,
      });
      return;
    }

    if (action === 'csatorna') {
      const modeKey = interaction.options.getString('mod');
      if (!modeKey || !MODES[modeKey]) {
        await interaction.editReply({ content: 'Add meg, melyik játékmód csatornáját állítod (**mód**), és hogy melyik csatorna legyen (**csatorna**; üresen az alapértelmezett).' });
        return;
      }
      const channel = interaction.options.getChannel('csatorna');
      await manager.updateConfig(guild.id, { channels: { [modeKey]: channel?.id ?? null } });
      await interaction.editReply({
        content: channel
          ? `✅ A(z) **${MODES[modeKey].label}** keresései mostantól ide kerülnek: <#${channel.id}>. A már kiírt keresések a helyükön maradnak.`
          : `✅ A(z) **${MODES[modeKey].label}** csatornája visszaállt az alapértelmezettre: <#${MODES[modeKey].channelId}>.`,
      });
      return;
    }

    if (action === 'hangszoba') {
      const category = interaction.options.getChannel('kategoria');
      await manager.updateConfig(guild.id, { voiceCategoryId: category?.id ?? null });
      await interaction.editReply({
        content: category
          ? `✅ A csapat-hangszobák mostantól ebbe a kategóriába nyílnak: <#${category.id}>.`
          : '✅ A csapat-hangszobák a keresés csatornájának kategóriájába nyílnak (alapértelmezett).',
      });
      return;
    }

    if (action === 'allapot') {
      const report = await manager.healthReport(guild);
      const embed = new EmbedBuilder()
        .setColor(report.problems.length ? 0xf59e0b : 0x22c55e)
        .setTitle('Csapatkereső állapota')
        .setDescription(report.lines.join('\n'));
      embed.addFields({
        name: report.problems.length ? `⚠️ Teendők (${report.problems.length})` : '✅ Minden rendben',
        value: report.problems.length ? report.problems.map((item) => `• ${item}`).join('\n').slice(0, 1000) : 'Nem találtam hibát.',
      });
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (action === 'statisztika') {
      const days = interaction.options.getInteger('napok') ?? 7;
      const stats = await manager.getStats(guild.id, days);
      const embed = new EmbedBuilder()
        .setColor(0x3b82f6)
        .setTitle(`Csapatkereső statisztika · utolsó ${days} nap`)
        .setDescription(statsLine(stats.total))
        .addFields(Object.entries(MODES).map(([key, mode]) => ({
          name: `${mode.emoji} ${mode.label}`,
          value: statsLine(stats.byMode[key]),
        })))
        .setFooter({ text: 'A „megvolt a csapat” aránya a lezárult keresésekre vonatkozik (a nyitottakat és a lecseréltet nem számolja).' });
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (action === 'lezaras') {
      const id = interaction.options.getInteger('azonosito');
      if (!id) {
        await interaction.editReply({ content: 'Add meg a lezárandó keresés számát (**azonosító**; a hirdetés láblécében: Keresés #12).' });
        return;
      }
      const result = await manager.staffClose(guild.id, id, interaction.user.id);
      await interaction.editReply({ content: result.error ? `❌ ${result.error}` : `✅ A(z) #${id} keresést lezártam.` });
    }
  },
};
