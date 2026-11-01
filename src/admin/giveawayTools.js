const { AttachmentBuilder, ChannelType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const {
  getGiveawayById,
  getGiveawayByMessage,
  listEntries,
  listRecentGiveaways,
  setGiveawayEndTime,
  updateGiveawayWinners,
} = require('../giveaways');
const actions = require('./actions');
const ui = require('./ui');
const { GIVEAWAY_PRESETS, formatDuration, parseDuration, suggestDurations } = require('./duration');

// /admin nyereményjáték indítás | befejezés | újrasorsolás | jelentkezők
// A nyereményjáték kiválasztása autocomplete-tel történik (azonosító vagy üzenetlink is beírható).

const MIN_DURATION_MS = 30 * 1000;
const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
// Aktivitási nyereményjáték: a jelentkezéshez szükséges pont (1 üzenet = 1 pont, 3 perc voice = 1 pont).
const MIN_ACTIVITY_POINTS = 10;
const MAX_ACTIVITY_POINTS = 5000;
const ENTRY_PREVIEW_COUNT = 15;
const STATUS_LABELS = { pending: '⏳ indul', active: '🟢 aktív', completed: '🏁 lezárult', cancelled: '🗑️ törölve' };

function giveawayLink(giveaway) {
  return giveaway.message_id
    ? `https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`
    : null;
}

function parseWinnerIds(raw) {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mentionList(ids, empty = 'senki (nem volt érvényes jelentkező)') {
  return ids.length ? ids.map((id) => `<@${id}>`).join(', ') : empty;
}

// A kártyán kattintható név (a <@id> a néző gyorsítótárától függően nyers azonosítóként is megjelenhet).
function nameList(guild, ids, empty = 'senki (nem volt érvényes jelentkező)') {
  if (!ids.length) return empty;
  return ids.map((id) => {
    const member = guild.members.cache.get(id);
    const user = member?.user ?? guild.client.users.cache.get(id);
    return ui.userLink(id, member?.displayName ?? user?.globalName ?? user?.username ?? null);
  }).join(', ');
}

async function resolveGiveaway(interaction) {
  const raw = interaction.options.getString('nyeremenyjatek', true).trim();
  const link = raw.match(/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})/);
  let giveaway = null;
  if (link) {
    if (link[1] !== interaction.guildId) actions.fail('Csak ennek a szervernek a nyereményjátékát kezelheted.');
    giveaway = await getGiveawayByMessage(link[1], link[3]);
  } else {
    const id = Number.parseInt(raw.replace(/^#/, ''), 10);
    if (!Number.isFinite(id)) actions.fail('Válassz nyereményjátékot a listából, vagy adj meg azonosítót / üzenetlinket.');
    giveaway = await getGiveawayById(id);
  }
  if (!giveaway || giveaway.guild_id !== interaction.guildId) actions.fail('Nem találom ezt a nyereményjátékot.');
  return giveaway;
}

function missingBotPermissions(channel, me, needsAttachment) {
  const required = [
    [PermissionFlagsBits.ViewChannel, 'Csatorna megtekintése'],
    [PermissionFlagsBits.SendMessages, 'Üzenetküldés'],
    [PermissionFlagsBits.EmbedLinks, 'Linkek beágyazása'],
  ];
  if (needsAttachment) required.push([PermissionFlagsBits.AttachFiles, 'Fájlcsatolás']);
  const permissions = channel.permissionsFor(me);
  return required.filter(([flag]) => !permissions?.has(flag)).map(([, label]) => label);
}

// Az indítás opciói: az /admin nyereményjáték indítás és a /nyereményjáték is ezeket kapja (az /admin-ban utána jön a csatorna).
function addStartOptions(builder) {
  return builder
    .addStringOption((option) => option.setName('nyeremeny').setNameLocalization('hu', 'nyeremény').setDescription('Mit lehet nyerni?').setRequired(true).setMaxLength(120))
    .addStringOption((option) => option.setName('idotartam').setNameLocalization('hu', 'időtartam').setDescription('Pl. 1n, 2n4ó, 30p, 1 hét – vagy válassz a listából.').setRequired(true).setMaxLength(40).setAutocomplete(true))
    .addIntegerOption((option) => option.setName('nyertesek').setDescription('A nyertesek száma (1–10, alapból 1).').setMinValue(1).setMaxValue(10))
    .addStringOption((option) => option.setName('leiras').setNameLocalization('hu', 'leírás').setDescription('Rövid leírás vagy feltételek.').setMaxLength(500))
    .addAttachmentOption((option) => option.setName('kep').setNameLocalization('hu', 'kép').setDescription('Kép a nyereményről.'))
    .addIntegerOption((option) => option.setName('pontkuszob').setNameLocalization('hu', 'pontküszöb').setDescription('Aktivitási feltétel: ennyi pont kell a jelentkezéshez (1 üzenet = 1 pont, 3 perc voice = 1 pont).').setMinValue(MIN_ACTIVITY_POINTS).setMaxValue(MAX_ACTIVITY_POINTS));
}

// A /nyereményjáték parancs a szobát rögzítve adja át (fixedChannel); az /admin-ban a csatorna opció dönt.
async function start(interaction, res, { fixedChannel = null } = {}) {
  const manager = interaction.client.giveawayManager;
  if (!manager) actions.fail('A nyereményjáték-rendszer nem fut.');
  const prize = interaction.options.getString('nyeremeny', true).trim();
  const rawDuration = interaction.options.getString('idotartam', true);
  const durationMs = parseDuration(rawDuration);
  const winnersCount = interaction.options.getInteger('nyertesek') ?? 1;
  const description = interaction.options.getString('leiras')?.trim() || null;
  const attachment = interaction.options.getAttachment('kep');
  const minPoints = interaction.options.getInteger('pontkuszob') ?? null;
  const channel = fixedChannel ?? interaction.options.getChannel('csatorna') ?? interaction.channel;

  if (!prize) actions.fail('A nyeremény neve nem lehet üres.');
  if (!durationMs || durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
    actions.fail(`Érvénytelen időtartam: „${ui.clip(rawDuration, 40)}”. 30 mp és 30 nap között adj meg, pl. 2n4ó, 30p, 1 hét.`);
  }
  if (!channel?.isTextBased?.()) actions.fail('Csak szöveges csatornában indítható nyereményjáték.');
  if (attachment && !((attachment.contentType ?? '').startsWith('image/') || /\.(gif|png|jpe?g|webp)$/i.test(attachment.name ?? ''))) {
    actions.fail('Csak kép csatolható a nyereményhez.');
  }
  const missing = missingBotPermissions(channel, interaction.guild.members.me, Boolean(attachment));
  if (missing.length) actions.fail(`A bot nem tud posztolni a <#${channel.id}> csatornába. Hiányzó jogok: ${missing.join(', ')}.`);

  await res.loading('Nyereményjáték indítása…');
  const giveaway = await manager.create({
    guildId: interaction.guildId,
    channelId: channel.id,
    prize,
    description,
    imageUrl: attachment?.url ?? null,
    winnersCount,
    endTime: Date.now() + durationMs,
    createdBy: interaction.user.id,
  });
  // Aktivitási feltételnél a kiindulópont (mindenki mostani voice-ideje) a poszt előtt mentődik.
  const activity = minPoints ? await manager.activity.create(giveaway, { minPoints }) : null;
  const message = await manager.publish(giveaway, channel);
  const endsAt = Date.now() + durationMs;

  await res.show(ui.card({
    color: ui.COLORS.success,
    title: '🎁 Nyereményjáték elindult',
    sections: [[
      ui.line('Nyeremény', ui.plainText(prize, 120)),
      ui.line('Nyertesek', String(winnersCount)),
      ui.line('Időtartam', `${formatDuration(durationMs)} · véget ér ${ui.fullDate(endsAt)} (${ui.relative(endsAt)})`),
      activity ? ui.line('Feltétel', manager.activity.shortRuleText(activity)) : null,
      ui.line('Poszt', `[ugrás a nyereményjátékhoz](${message.url})`),
      channel.type === ChannelType.GuildAnnouncement ? '-# Bejelentés-csatorna: a posztot ne tedd közzé (crosspost), mert a közzétett üzenet frissítése akadozik.' : null,
    ]],
    footer: `Azonosító: #${giveaway.id} · a #log csatornába is bekerült`,
  }));
}

async function finish(interaction, res) {
  const manager = interaction.client.giveawayManager;
  if (!manager) actions.fail('A nyereményjáték-rendszer nem fut.');
  const giveaway = await resolveGiveaway(interaction);
  if (giveaway.status !== 'active') {
    const reasons = {
      completed: 'Ez a nyereményjáték már lezárult. Új nyertest az „újrasorsolás” ad.',
      cancelled: 'Ez a nyereményjáték törölve lett (a posztját törölték), nincs mit lezárni.',
    };
    actions.fail(reasons[giveaway.status] ?? 'Ez a nyereményjáték még nem indult el.');
  }
  await res.loading('Sorsolás…');
  await setGiveawayEndTime(giveaway.id, Date.now());
  await manager.finalizeGiveaway(giveaway.id);
  const finished = await getGiveawayById(giveaway.id);
  if (finished?.status !== 'completed') actions.fail('A lezárás nem sikerült, próbáld újra pár másodperc múlva.');
  const winners = parseWinnerIds(finished.winner_ids);
  const entries = await listEntries(giveaway.id);

  await res.show(ui.card({
    color: ui.COLORS.success,
    title: '🏁 Nyereményjáték lezárva',
    sections: [[
      ui.line('Nyeremény', ui.plainText(finished.prize, 120)),
      ui.line('Nyertes', nameList(interaction.guild, winners)),
      ui.line('Jelentkezők', ui.formatNumber(entries.length)),
      giveawayLink(finished) ? ui.line('Poszt', `[ugrás](${giveawayLink(finished)})`) : null,
      '-# A nyertest a bot a nyereményjáték csatornájában is kihirdette.',
    ]],
    footer: `Azonosító: #${finished.id}`,
  }));
}

async function reroll(interaction, res) {
  const manager = interaction.client.giveawayManager;
  const giveaway = await resolveGiveaway(interaction);
  if (giveaway.status !== 'completed') {
    actions.fail('Csak lezárult nyereményjáték sorsolható újra. Ha most akarod lezárni, használd a „befejezés”-t.');
  }
  await res.loading('Újrasorsolás…');
  const entries = await listEntries(giveaway.id);
  if (!entries.length) actions.fail('Ennek a nyereményjátéknak nem volt jelentkezője.');

  // Az újrasorsolás új nyertest keres: a korábbi nyertesek kimaradnak, amíg van más jelentkező.
  const previous = new Set(parseWinnerIds(giveaway.winner_ids));
  const others = entries.filter((entry) => !previous.has(String(entry.userId)));
  const pool = others.length ? others : entries;
  const count = Math.max(1, Number(giveaway.winners_count) || 1);
  // Aktivitási nyereményjátéknál a jegyek szerint és csak a még a szerveren lévők közül.
  const winners = manager?.drawWinners
    ? (await manager.drawWinners(giveaway, pool, count)).map(String)
    : pool.slice(0, count).map((entry) => String(entry.userId));

  await updateGiveawayWinners(giveaway.id, { winnerIds: winners.length ? JSON.stringify(winners) : null });
  manager?.scheduleRefresh?.(giveaway.id, 0);

  const channel = manager?.fetchChannel ? await manager.fetchChannel(giveaway.guild_id, giveaway.channel_id) : null;
  await channel?.send({
    content: `🎲 **Újrasorsolás – ${ui.plainText(giveaway.prize, 100)}** · új nyertes: ${mentionList(winners)}`,
    allowedMentions: { users: winners, roles: [], parse: [] },
  }).catch(() => {});
  await manager?.logGiveawayEvent?.({
    guildId: giveaway.guild_id,
    title: 'Nyereményjáték újrasorsolva',
    color: 0x60a5fa,
    fields: [
      { name: 'ID', value: String(giveaway.id), inline: true },
      { name: 'Nyeremény', value: giveaway.prize || '-', inline: false },
      { name: 'Résztvevők', value: String(entries.length), inline: true },
      { name: 'Új nyertes', value: mentionList(winners), inline: false },
      { name: 'Korábbi nyertes', value: mentionList([...previous], '-'), inline: false },
      { name: 'Újrasorsolta', value: `<@${interaction.user.id}>`, inline: true },
    ],
  });

  await res.show(ui.card({
    color: ui.COLORS.success,
    title: '🎲 Újrasorsolva',
    sections: [[
      ui.line('Nyeremény', ui.plainText(giveaway.prize, 120)),
      ui.line('Új nyertes', nameList(interaction.guild, winners)),
      previous.size ? ui.line('Korábbi nyertes', nameList(interaction.guild, [...previous])) : null,
      ui.line('Jelentkezők', ui.formatNumber(entries.length)),
      others.length ? null : '-# Nem volt más jelentkező, ezért a korábbi nyertesek közül sorsolt.',
    ]],
    footer: `Azonosító: #${giveaway.id} · a nyertest a csatornában is kihirdette`,
  }));
}

async function entriesList(interaction, res) {
  const giveaway = await resolveGiveaway(interaction);
  await res.loading('Jelentkezők betöltése…');
  const entries = await listEntries(giveaway.id);
  const guild = interaction.guild;
  // Aktivitási nyereményjátéknál a pontok és jegyek is látszanak (lezárt játéknál a sorsoláskori, egyébként az élő állás).
  const activityTools = interaction.client.giveawayManager?.activity ?? null;
  const activity = activityTools ? await activityTools.resolve(giveaway.id) : null;
  const standings = activity ? await activityTools.currentStandings(activity, entries.map((entry) => String(entry.userId))) : null;
  const standingSuffix = (userId) => {
    const standing = standings?.[String(userId)];
    return standing ? ` · ${standing.points} pont, ${Math.max(1, standing.tickets)} jegy` : '';
  };
  const preview = entries.slice(0, ENTRY_PREVIEW_COUNT).map((entry, index) => {
    const member = guild.members.cache.get(String(entry.userId));
    const name = member?.displayName ?? guild.client.users.cache.get(String(entry.userId))?.username ?? null;
    return `${index + 1}. ${ui.userLink(String(entry.userId), name)}${standingSuffix(entry.userId)}${member ? '' : ' · 🚪 kilépett'}`;
  });

  await res.show(ui.card({
    color: ui.COLORS.info,
    title: `🎟️ Jelentkezők: ${ui.plainText(giveaway.prize, 80)}`,
    intro: `${STATUS_LABELS[giveaway.status] ?? giveaway.status} · **${ui.formatNumber(entries.length)}** jelentkező${activity ? ` · feltétel: ${activityTools.shortRuleText(activity)}` : ''}`,
    sections: entries.length
      ? [[...preview, entries.length > ENTRY_PREVIEW_COUNT ? `-# +${ui.formatNumber(entries.length - ENTRY_PREVIEW_COUNT)} további – a teljes lista lent, TXT-ben.` : null]]
      : [['Még senki nem jelentkezett.']],
    footer: `Azonosító: #${giveaway.id}`,
  }));

  if (entries.length) {
    const lines = [
      `Nyereményjáték #${giveaway.id}: ${giveaway.prize}`,
      giveawayLink(giveaway) ? `Poszt: ${giveawayLink(giveaway)}` : null,
      `Jelentkezők: ${entries.length}`,
      '',
      ...entries.map((entry, index) => {
        const member = guild.members.cache.get(String(entry.userId));
        const joined = Number(entry.joinedAt) ? new Date(Number(entry.joinedAt)).toISOString().replace(/\.\d{3}Z$/, 'Z') : '-';
        const standing = standings?.[String(entry.userId)];
        const points = standing ? ` – ${activityTools.describeStanding(standing)}` : '';
        return `${index + 1}. ${member?.user?.username ?? '-'} (${entry.userId}) – jelentkezett: ${joined}${points}${member ? '' : ' – kilépett'}`;
      }),
    ].filter((entry) => entry !== null);
    await interaction.followUp({
      content: '📄 A teljes jelentkezőlista:',
      files: [new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name: `nyeremenyjatek-${giveaway.id}-jelentkezok.txt` })],
      flags: MessageFlags.Ephemeral,
    });
  }
}

const AUTOCOMPLETE_FILTERS = {
  'nyeremenyjatek befejezes': (giveaway) => giveaway.status === 'active',
  'nyeremenyjatek ujrasorsolas': (giveaway) => giveaway.status === 'completed',
  'nyeremenyjatek jelentkezok': () => true,
};

function remainingText(endTime) {
  const ms = Number(endTime) - Date.now();
  if (!Number.isFinite(ms)) return '';
  return ms > 0 ? ` · még ${formatDuration(ms)}` : '';
}

async function autocomplete(interaction, key) {
  const focused = interaction.options.getFocused(true);
  if (focused.name === 'idotartam') {
    return suggestDurations(focused.value, { presets: GIVEAWAY_PRESETS, minMs: MIN_DURATION_MS, maxMs: MAX_DURATION_MS });
  }
  if (focused.name !== 'nyeremenyjatek') return [];
  const typed = String(focused.value ?? '').trim().toLowerCase().replace(/^#/, '');
  const filter = AUTOCOMPLETE_FILTERS[key] ?? (() => true);
  const giveaways = await listRecentGiveaways(interaction.guildId, 25);
  return giveaways
    .filter(filter)
    .filter((giveaway) => !typed || String(giveaway.id).startsWith(typed) || String(giveaway.prize ?? '').toLowerCase().includes(typed))
    .map((giveaway) => ({
      name: ui.clip(`#${giveaway.id} · ${giveaway.prize} · ${STATUS_LABELS[giveaway.status] ?? giveaway.status}${giveaway.status === 'active' ? remainingText(giveaway.end_time) : ''} · ${Number(giveaway.entry_count) || 0} jelentkező`, 100),
      value: String(giveaway.id),
    }));
}

module.exports = {
  addStartOptions,
  autocomplete,
  start,
  handlers: {
    'nyeremenyjatek inditas': start,
    'nyeremenyjatek befejezes': finish,
    'nyeremenyjatek ujrasorsolas': reroll,
    'nyeremenyjatek jelentkezok': entriesList,
  },
};
