const {
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');
const EsportsNewsService = require('../services/esportsNewsService');
const samples = require('../services/esportsNewsSamples.json');
const { fetchMatches, matchBaseKey } = require('../services/esportsMatchSource');
const {
  buildCardPayload,
  buildSchedulePayload,
  hungarianDateLabel,
  isBigMatch,
  toScheduleEntry,
} = require('../services/esportsMatchService');

// Meccskártya-előnézet: a következő nagy Bo3/Bo5 meccs kártyája, a legutóbbi lejátszott nagy meccs
// végeredmény-kártyája, és a következő 24 óra menetrendje. (A Liquipedia 30 mp-es korlátja miatt lassú.)
async function buildMatchPreviews() {
  const now = Date.now();
  const sTier = (await fetchMatches('upcoming', { tiers: '1' })).map((match) => ({ ...match, tier: 1 }));
  const aTier = (await fetchMatches('upcoming', { tiers: '2' })).map((match) => ({ ...match, tier: 2 }));
  const upcoming = [...sTier, ...aTier]
    .filter((match) => match.team1 && match.team2 && isBigMatch(match))
    .sort((a, b) => a.startsAt - b.startsAt);
  // A lejátszott meccseknél a szint nem ismert, ezért itt csak az élcsapatos meccsek számítanak.
  const recent = (await fetchMatches('recent', { tiers: '1,2' }))
    .filter((match) => match.finished && match.team1 && match.team2 && isBigMatch({ ...match, tier: 2 }));

  const previews = [];
  const nextCard = upcoming.find((match) => /^Bo[35]$/i.test(match.format ?? '') && match.startsAt > now);
  if (nextCard) {
    previews.push({ label: 'Közelgő meccs kártyája (1 órával kezdés előtt megy ki)', payload: await buildCardPayload(nextCard, 'upcoming') });
  }
  const liveMatch = upcoming.find((match) => match.startsAt <= now && !match.finished);
  if (liveMatch) {
    previews.push({ label: 'Élő meccs (a kártya kezdéskor így frissül)', payload: await buildCardPayload(liveMatch, 'live') });
  }
  if (recent[0]) {
    previews.push({ label: 'Végeredmény (a meccs végén így frissül)', payload: await buildCardPayload(recent[0], 'finished') });
  }
  const windowEnd = now + 24 * 60 * 60 * 1000;
  const entries = upcoming.filter((match) => match.startsAt <= windowEnd).map((match) => toScheduleEntry(match, now));
  if (entries.length) {
    const schedule = { dateLabel: hungarianDateLabel(now), entries, pendingCount: 0 };
    previews.push({ label: 'Napi menetrend (minden nap 10:00-kor megy ki)', payload: buildSchedulePayload(schedule) });
  }
  return { previews, keys: upcoming.map(matchBaseKey) };
}

async function runMatchPreview(interaction, targetChannel) {
  await interaction.editReply({
    content: '**Meccskártyák előnézete** — a Liquipedia élő adataiból. A lekérés kb. egy percig tart (a Liquipedia 30 mp-enként enged egy kérést).',
  });
  let result;
  try {
    result = await buildMatchPreviews();
  } catch (error) {
    await interaction.editReply({ content: `Nem sikerült lekérni a meccseket a Liquipediáról: ${error.message}` });
    return;
  }
  if (!result.previews.length) {
    await interaction.editReply({ content: 'Most nincs olyan nagy meccs a Liquipedián, amiből előnézet készülhetne.' });
    return;
  }
  for (const preview of result.previews) {
    const payload = { ...preview.payload, content: `-# ${preview.label}` };
    if (targetChannel) {
      await targetChannel.send(payload);
    } else {
      await interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });
    }
  }
  await interaction.editReply({
    content: `**Meccskártyák előnézete** — ${result.previews.length} minta ${targetChannel ? `kiküldve ide: ${targetChannel}` : '(csak te látod őket)'}.`,
  });
}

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
  // A meccskártya-előnézet a Liquipedia 30 mp-es korlátja miatt kb. egy perc (a válasz deferelt).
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

    if (source === 'meccsek') {
      await runMatchPreview(interaction, targetChannel);
      return;
    }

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
