const { AttachmentBuilder, MessageFlags } = require('discord.js');
const { kindStyle, measurePayload } = require('../services/cs2NewsRenderer');
const EsportsNewsService = require('../services/esportsNewsService');
const samples = require('../services/esportsNewsSamples.json');
const actions = require('./actions');
const ui = require('./ui');

// /admin teszt …: a hírszolgáltatások és a heti összesítő előnézete. Alapból csak az adminisztrátor látja,
// a "csatorna" opcióval kiküldhető (ping és közzététel nélkül), a CS2-hírnél az "éles" a hírcsatornába küld.

const CS2_LIST_LIMIT = 10;
const MAX_FRESH_ESPORTS_ITEMS = 5;
const DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function previewChannel(interaction) {
  const channel = interaction.options.getChannel('csatorna');
  if (channel && !channel.isTextBased()) actions.fail('Csak szöveges csatornába lehet küldeni.');
  return channel;
}

// --- CS2-frissítések ---

function cs2StatusLabel(group) {
  if (group.posted) return '✅ kiment';
  return group.processed ? '▫️ feldolgozva' : '🆕 új';
}

function describeCs2Group(group, index, selected) {
  const style = kindStyle(group.kind);
  const title = group.kind === 'update' ? `${group.primary.title} + jegyzet` : group.primary.title;
  const marker = index + 1 === selected ? '▶' : `${index + 1}.`;
  return `\`${marker.padStart(3, ' ')}\` ${style.emoji} ${DATE_FORMAT.format(group.date)} · **${ui.plainText(title, 80)}** · ${cs2StatusLabel(group)}`;
}

async function cs2Update(interaction, res) {
  const service = interaction.client.cs2NewsService;
  if (!service) actions.fail('A CS2-hírszolgáltatás nem fut.');
  const position = interaction.options.getInteger('sorszam') ?? 1;
  const channel = previewChannel(interaction);
  const live = interaction.options.getBoolean('eles') === true;
  await res.loading('Steam-posztok lekérése…');

  const groups = await service.listRecentGroups(CS2_LIST_LIMIT);
  const group = groups[position - 1];
  if (!group) actions.fail(`Nincs ${position}. poszt (a lista ${groups.length} elemű).`);
  const listSection = groups.map((entry, index) => describeCs2Group(entry, index, position));
  const statusCard = (title, color, lines, footer = null) => ui.card({
    color,
    title,
    intro: `Fordító: ${service.translatorStatus()}`,
    sections: [listSection, lines],
    footer,
  });

  if (live) {
    await res.show(statusCard('⏳ Kiküldés a hírcsatornába…', ui.COLORS.pending, [`A(z) **${position}.** poszt fordítása folyamatban, Claude-dal akár egy perc.`]));
    const { messages, prepared } = await service.publishGroupManually(group);
    await res.show(statusCard('📰 CS2-frissítés kiküldve', ui.COLORS.success, [
      ui.line('Poszt', `[ugrás](${messages[0].url})`),
      ui.line('Üzenetek', String(messages.length)),
      ui.line('Fordító', prepared.translation.provider === 'claude' ? 'Claude' : 'Google gépi fordítás'),
    ]));
    return;
  }

  await res.show(statusCard('⏳ Előnézet készül…', ui.COLORS.pending, [`A(z) **${position}.** poszt fordítása folyamatban (pár másodperc, Claude-dal akár egy perc).`]));
  const { prepared, payloads } = await service.renderGroupPreview(group);
  for (const payload of payloads) {
    if (channel) await channel.send(payload);
    else await interaction.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
  }
  const sizes = payloads.map((payload) => measurePayload(payload));
  await res.show(statusCard('👁️ CS2-frissítés előnézete', ui.COLORS.info, [
    ui.line('Hol', channel ? `kiküldve ide: <#${channel.id}> (ping és közzététel nélkül)` : 'lent, csak te látod'),
    ui.line('Fordító', [
      prepared.translation.provider === 'claude' ? 'Claude' : 'Google gépi fordítás',
      prepared.translation.claudeError ? `Claude-hiba: ${ui.plainText(prepared.translation.claudeError, 150)}` : null,
      ...prepared.translation.issues.map((issue) => ui.plainText(issue, 120)),
    ].filter(Boolean).join(' · ')),
    `-# ${payloads.length} üzenet (${sizes.map((size) => `${size.text} karakter, ${size.components} komponens`).join(' + ')})`,
  ], 'Másik poszt: sorszám opció · élesben a hírcsatornába: éles opció'));
}

// --- Heti XP ---

async function weeklyXp(interaction, res) {
  const channel = previewChannel(interaction);
  const service = interaction.client.weeklyXpHighlightsService;
  if (!service) actions.fail('A heti XP-összesítő nem fut.');
  await res.loading('Heti toplista előnézete…');
  const preview = await service.renderPreview();
  if (!preview) actions.fail('Még nincs heti kiindulópont, amihez képest a növekedés számolható.');

  const payload = {
    content: '-# Heti XP toplista előnézete a mostani állásból (az éles heti összesítőt nem befolyásolja)',
    files: [new AttachmentBuilder(preview.imageBuffer, { name: 'heti-xp-elonezet.png' })],
    allowedMentions: { parse: [] },
  };
  if (channel) await channel.send(payload);
  else await interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });

  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '📈 Heti XP előnézet',
    sections: [[
      ui.line('Hol', channel ? `kiküldve ide: <#${channel.id}>` : 'lent, csak te látod'),
      '-# A heti számláló nem nullázódik, és az éles összesítő időpontja sem változik.',
    ]],
  }));
}

// --- E-sport ---

// Major-minta: a 2025-ös StarLadder Budapest Major valódi HLTV-hírei időrendben. A bot ugyanúgy "tanul"
// belőlük (Major-város, résztvevő csapatok), mint élesben, és a kiemelt hírekről mutat előnézetet.
function classifyMajorSamples(preview) {
  const showcase = new Set(samples.showcase);
  const timeline = [...samples.timeline].sort((a, b) => a.publishedAt - b.publishedAt);
  const entries = [];
  for (const item of timeline) {
    preview.learnMajors([item], item.publishedAt);
    const [entry] = preview.classifyItems([item], item.publishedAt);
    if (showcase.has(item.guid)) entries.push(entry);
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
    .slice(-MAX_FRESH_ESPORTS_ITEMS);
}

async function esports(interaction, res) {
  const source = interaction.options.getString('forras') ?? 'major';
  const channel = previewChannel(interaction);
  await res.loading('E-sport hírek előkészítése…');

  const liveService = interaction.client.esportsNewsService ?? null;
  const preview = new EsportsNewsService(interaction.client, {
    enabled: false,
    includeInterviews: liveService?.includeInterviews === true,
  });
  const entries = source === 'friss' ? await classifyFreshItems(preview, liveService) : classifyMajorSamples(preview);
  if (!entries.length) actions.fail('Nincs olyan hír, amit a bot most kiküldene.');

  const sourceLabel = source === 'friss' ? 'a HLTV mostani hírfolyamából' : 'valódi HLTV-hírek a 2025-ös Budapest Majorról';
  await res.show(ui.card({ color: ui.COLORS.pending, title: `⏳ ${entries.length} hír fordítása…`, intro: sourceLabel }));

  const failed = [];
  for (const { item, classification } of entries) {
    try {
      const payload = await preview.buildPayload(item, classification);
      if (channel) await channel.send(payload);
      else await interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });
    } catch (error) {
      failed.push(`${ui.plainText(item.title, 80)}: ${ui.plainText(error.message, 120)}`);
    }
  }

  await res.show(ui.card({
    color: failed.length ? ui.COLORS.warn : ui.COLORS.info,
    title: '🏆 E-sport hírek előnézete',
    intro: sourceLabel,
    sections: [
      [
        ui.line('Megjelent', `${entries.length - failed.length}/${entries.length} hír`),
        ui.line('Hol', channel ? `kiküldve ide: <#${channel.id}>` : 'lent, csak te látod'),
      ],
      failed.length ? ['**Nem sikerült:**', ...failed] : [],
    ],
  }));
}

module.exports = {
  handlers: {
    'teszt cs2-frissites': cs2Update,
    'teszt heti-xp': weeklyXp,
    'teszt esport': esports,
  },
  // A fordítás akár percekig is tarthat.
  timeouts: {
    'teszt cs2-frissites': 5 * 60 * 1000,
    'teszt esport': 3 * 60 * 1000,
  },
};
