const {
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');
const EsportsNewsService = require('../services/esportsNewsService');
const samples = require('../services/esportsNewsSamples.json');

const MAX_FRESH_ITEMS = 5;

// Major-minta: a 2025-ös StarLadder Budapest Major valódi HLTV-hírei időrendben. A bot ugyanúgy
// "tanul" belőlük (Major-város, résztvevő csapatok), mint élesben, és a kiemelt hírekről mutat előnézetet.
function classifyMajorSamples(preview) {
  const showcase = new Set(samples.showcase);
  const timeline = [...samples.timeline].sort((a, b) => a.publishedAt - b.publishedAt);
  const entries = [];
  for (const item of timeline) {
    preview.learnMajors([item], item.publishedAt);
    const [entry] = preview.classifyItems([item], item.publishedAt);
    if (showcase.has(item.guid)) {
      entries.push(entry);
    }
  }
  return entries;
}

async function classifyFreshItems(preview, liveService) {
  // A futó szolgáltatás Major-tudásának másolatával dolgozunk, hogy az előnézet ne írja az éles állapotot.
  preview.state = JSON.parse(JSON.stringify(liveService?.state ?? { initialized: true, seenGuids: [] }));
  const items = await preview.fetchFeed();
  preview.learnMajors(items);
  return preview.classifyItems(items)
    .filter((entry) => !entry.classification.skip)
    .slice(-MAX_FRESH_ITEMS);
}

module.exports = {
  legacyAdmin: true,
  // A hírek fordítása élőben készül, ez több poszt esetén eltarthat egy darabig (a válasz deferelt).
  timeoutMs: 3 * 60 * 1000,
  slowWarnMs: 3 * 60 * 1000,
  data: new SlashCommandBuilder()
    .setName('esport-teszt')
    .setDescription('E-sport hírek előnézete: Major-minta vagy friss HLTV-hírek.'),

  async execute(interaction) {
    const source = interaction.options.getString('forras') ?? 'major';
    const targetChannel = interaction.options.getChannel('csatorna');
    if (targetChannel && !targetChannel.isTextBased()) {
      await interaction.reply({ content: 'Csak szöveges csatornába lehet küldeni.', flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const liveService = interaction.client.esportsNewsService ?? null;
    const preview = new EsportsNewsService(interaction.client, {
      enabled: false,
      includeInterviews: liveService?.includeInterviews === true,
    });

    let entries;
    try {
      entries = source === 'friss'
        ? await classifyFreshItems(preview, liveService)
        : classifyMajorSamples(preview);
    } catch (error) {
      await interaction.editReply({ content: `Nem sikerült előkészíteni az előnézetet: ${error.message}` });
      return;
    }

    if (!entries.length) {
      await interaction.editReply({ content: 'Nincs olyan hír, amit a bot most kiküldene.' });
      return;
    }

    const sourceLabel = source === 'friss'
      ? 'a HLTV mostani hírfolyamának legutóbbi posztolható hírei'
      : 'valódi HLTV-hírek a 2025-ös StarLadder Budapest Majorról';
    const whereLabel = targetChannel
      ? `kiküldve ide: ${targetChannel}`
      : 'csak te látod őket, a csatornába nem kerül semmi';
    await interaction.editReply({
      content: `**E-sport hírek előnézete** — ${sourceLabel}.\n${entries.length} poszt következik (${whereLabel}). A fordítás élőben készül, pár másodperc.`,
    });

    let sent = 0;
    for (const { item, classification } of entries) {
      try {
        const payload = await preview.buildPayload(item, classification);
        if (targetChannel) {
          await targetChannel.send(payload);
        } else {
          await interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });
        }
        sent += 1;
      } catch (error) {
        await interaction.followUp({
          content: `Nem sikerült megjeleníteni: **${item.title}** (${error.message})`,
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
      }
    }

    if (sent < entries.length) {
      await interaction.editReply({
        content: `**E-sport hírek előnézete** — ${sent}/${entries.length} poszt jelent meg (${whereLabel}).`,
      }).catch(() => {});
    }
  },
};
