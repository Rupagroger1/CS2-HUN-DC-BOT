const { AttachmentBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { kindStyle, measurePayload } = require('../services/cs2NewsRenderer');
const eventAnnouncement = require('../services/eventAnnouncement');
const eventLastCall = require('../services/eventLastCall');
const actions = require('./actions');
const ui = require('./ui');

// /admin teszt …: a hírszolgáltatások és a heti összesítő előnézete. Alapból csak az adminisztrátor látja,
// a "csatorna" opcióval kiküldhető (ping és közzététel nélkül), a CS2-hírnél az "éles" a hírcsatornába küld.

const CS2_LIST_LIMIT = 10;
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

// --- Event-felhívás ---

// Az aktivitási event felhívása: ha fut event, annak a dátumával és a posztjára mutató gombbal.
async function eventAnnouncementPreview(interaction, res) {
  const channel = previewChannel(interaction);
  await res.loading('Event-felhívás…');
  const current = await eventAnnouncement.currentEvent(interaction.client, interaction.guildId);
  const payload = eventAnnouncement.buildAnnouncement(current, eventAnnouncement.messageRules(interaction.client));
  if (channel) await channel.send(payload);
  else await interaction.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });

  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '🔪 Event-felhívás',
    sections: [[
      ui.line('Hol', channel ? `kiküldve ide: <#${channel.id}>` : 'lent, csak te látod'),
      current
        ? ui.line('Event', `#${current.giveaway.id} · ${ui.plainText(current.giveaway.prize, 80)} · sorsolás ${ui.fullDate(current.activity.endTime)}`)
        : '-# Most nem fut aktivitási event, ezért a felhívás az alapértékeket mutatja, dátum és poszt-gomb nélkül. '
          + 'Ha előbb elindítod (/nyereményjáték, pontküszöb: 100), a kiküldött felhívásban a sorsolás ideje és a poszt gombja is benne lesz.',
    ]],
  }));
}

// --- Event: utolsó hívás ---

// Felhívás azoknak, akiknek megvan a pontja, de még nincsenek bent (services/eventLastCall.js), a futó event friss állásából.
// Az everyone opcióval az @everyone tényleg pingel, de csak ha a kiadó maga is pingelhetne @everyone-t abban a szobában.
async function eventLastCallPreview(interaction, res) {
  const channel = previewChannel(interaction);
  const everyone = interaction.options.getBoolean('everyone') === true;
  if (everyone && !channel) actions.fail('Az @everyone ping csak a csatorna opcióval működik (a csak neked szóló előnézet senkit nem értesít).');
  if (everyone && !channel.permissionsFor?.(interaction.member)?.has?.(PermissionFlagsBits.MentionEveryone)) {
    actions.fail(`Ebben a szobában (<#${channel.id}>) nincs jogod @everyone-t pingelni, ezért a bot sem teszi meg helyetted.`);
  }
  await res.loading('Utolsó hívás: a még nem jelentkezettek összegyűjtése…');
  const guild = interaction.guild ?? interaction.client.guilds?.cache?.get(interaction.guildId) ?? null;
  const built = await eventLastCall.buildLastCall(interaction.client.giveawayManager, guild, { everyone });
  if (!built) actions.fail('Most nem fut Community Event, így nincs kinek szólni.');
  if (channel) await channel.send(built.payload);
  else await interaction.followUp({ ...built.payload, flags: built.payload.flags | MessageFlags.Ephemeral });

  let where = 'lent, csak te látod';
  if (channel) where = `kiküldve ide: <#${channel.id}> (${everyone ? '@everyone pinggel' : 'ping nélkül'})`;
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '⏰ Event: utolsó hívás',
    sections: [[
      ui.line('Hol', where),
      ui.line('Event', `#${built.giveaway.id} · ${ui.plainText(built.giveaway.prize, 80)} · sorsolás ${ui.fullDate(built.state.endTime)}`),
      ui.line('Még nincs bent', `${built.waiting} tag, akinek megvan a pontja`),
      built.image ? null : '-# A kép nem készült el, ezért kép nélkül ment ki.',
    ].filter(Boolean)],
  }));
}

module.exports = {
  handlers: {
    'teszt cs2-frissites': cs2Update,
    'teszt heti-xp': weeklyXp,
    'teszt event-felhivas': eventAnnouncementPreview,
    'teszt event-utolso-hivas': eventLastCallPreview,
  },
  // A fordítás akár percekig is tarthat.
  timeouts: {
    'teszt cs2-frissites': 5 * 60 * 1000,
  },
};
