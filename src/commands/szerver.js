// /szerver – a szerver egy helyen, négy fülön (a tulajdonos kérése, 2026-11-18: az /aktivitás és a régi /szerver-infó
// összevonva, „jól átlátható, ne legyen zsúfolt, nagyon profi”):
//   📊 Aktivitás   – üzenetek, voice, toplisták a választott időszakra (az időszak opció ezt állítja);
//   🏆 Csúcsok     – rekordok és átlagok a megőrzött (legfeljebb 120) napból (activityStats.getRecords);
//   🎮 CS2 szerver – az 1v1 aréna élő állapota (arenaServer.buildView: online-e, pálya, létszám, top 3, Csatlakozás);
//   🏛️ Adatlap     – a szerver adatlapja (serverInfoView.js).
// Minden fül csak az első megnyitáskor készül el, utána a kész nézet jön vissza.
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
  escapeMarkdown,
} = require('discord.js');
const { withTimeout } = require('../services/asyncUtils');
const {
  formatNumber,
  pickCompactDisplayName,
  formatFallbackUserLabel,
} = require('../services/leaderboardCard');
const { ensureMemberDirectory, isRealMember } = require('../services/memberDirectory');
const { APPROVED_ROLE_IDS } = require('../services/accountQuarantine');
const {
  renderActivityCard,
  renderRecordsCard,
  recordDayLabel,
  formatDuration,
  formatShortDate,
  formatTime,
  formatSigned,
} = require('../services/activityCard');

const { buildServerInfoView } = require('../services/serverInfoView');

const TOP_LIMIT = 5;
// Bárki válthat fület (csak nézet), 5 percig; utána a fülek eltűnnek, a látható nézet (és a linkjei) marad.
const TAB_PREFIX = 'szerver:tab:';
const TAB_TIMEOUT_MS = 5 * 60_000;
const TABS = [
  { key: 'aktivitas', label: 'Aktivitás', emoji: '📊' },
  { key: 'csucsok', label: 'Csúcsok', emoji: '🏆' },
  { key: 'cs2', label: 'CS2 szerver', emoji: '🎮' },
  { key: 'adatlap', label: 'Adatlap', emoji: '🏛️' },
];
const TAB_KEYS = new Set(TABS.map((tab) => tab.key));

function tabRow(active) {
  return new ActionRowBuilder().addComponents(TABS.map((tab) => new ButtonBuilder()
    .setCustomId(`${TAB_PREFIX}${tab.key}`)
    .setLabel(tab.label)
    .setEmoji(tab.emoji)
    .setStyle(active === tab.key ? ButtonStyle.Primary : ButtonStyle.Secondary)
    .setDisabled(active === tab.key)));
}
const SUMMARY_TIMEOUT_MS = Number.parseInt(process.env.ACTIVITY_SUMMARY_TIMEOUT_MS ?? '10000', 10);
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.ACTIVITY_RENDER_TIMEOUT_MS ?? '15000', 10);
const USER_FETCH_TIMEOUT_MS = 4000;
const DIRECTORY_TIMEOUT_MS = 4000;

// Név a toplistákhoz; kilépett tagok és botok kimaradnak (mint a többi rangsornál).
// A jelölteket párhuzamosan oldjuk fel, így a cache-ben nem lévők lekérése is legfeljebb egy időkorlát.
async function resolveUserRows(guild, items, directoryReady) {
  const candidates = items
    .filter((item) => isRealMember(guild, item.id, directoryReady) !== false)
    .slice(0, TOP_LIMIT * 2);
  const rows = await Promise.all(candidates.map(async (item) => {
    const member = guild.members.cache.get(item.id) ?? null;
    let user = member?.user ?? guild.client.users.cache.get(item.id) ?? null;
    if (!user) {
      user = await withTimeout(
        () => guild.client.users.fetch(item.id),
        USER_FETCH_TIMEOUT_MS,
        `Aktivitás user fetch (${item.id})`,
      ).catch(() => null);
    }
    if (user?.bot) return null;
    return {
      id: item.id,
      name: pickCompactDisplayName(member?.displayName, user?.globalName, user?.username)
        || formatFallbackUserLabel(item.id),
      value: item.value,
    };
  }));
  return rows.filter(Boolean).slice(0, TOP_LIMIT);
}

// Csak az átlagos tagok számára is látható csatornák kerülnek a képre, hogy adminisztrátori és
// ticket-csatornák neve ne szivárogjon ki. (Az összesítésben minden üzenet benne van.)
function isPublicChannel(guild, channel) {
  const audienceRoles = [guild.roles.everyone, ...APPROVED_ROLE_IDS.map((id) => guild.roles.cache.get(id))]
    .filter(Boolean);
  return audienceRoles.some((role) => channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel));
}

function resolveChannelRows(guild, items) {
  const rows = [];
  for (const item of items) {
    if (rows.length >= TOP_LIMIT) break;
    const channel = guild.channels.cache.get(item.id);
    if (!channel || !isPublicChannel(guild, channel)) continue;
    rows.push({ id: item.id, name: channel.name, value: item.value });
  }
  return rows;
}

function formatDelta(value, suffix) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const arrow = value > 0 ? '▲' : value < 0 ? '▼' : '•';
  return `${arrow} **${formatSigned(value, suffix)}**`;
}

// Tartalék, ha a kép nem készül el: ugyanazok az adatok szövegként, egyetlen embedben. A tagok nevét
// szövegként írjuk ki: embedben a <@id> csak akkor lesz név, ha a néző kliense épp ismeri az adott tagot.
function buildFallbackEmbed(summary, { chatters, voiceUsers, channels }) {
  const listText = (rows, format, label) => (rows.length
    ? rows.map((row, index) => `**${index + 1}.** ${label(row)} — ${format(row.value)}`).join('\n')
    : 'Még nincs adat.');
  const userLabel = (row) => `**${escapeMarkdown(row.name)}**`;
  const embed = new EmbedBuilder()
    .setTitle(`Aktivitás · ${summary.period.label}`)
    .setColor(0x3b89e0)
    .addFields(
      { name: 'Üzenetek', value: `${formatNumber(summary.messages)} (${formatNumber(summary.chatters)} író)`, inline: true },
      { name: 'Voice-csúcs', value: `${formatNumber(summary.peak.count)} fő`, inline: true },
      { name: 'Voice-idő', value: `${formatDuration(summary.voiceMinutes)} (${formatNumber(summary.voiceUsers)} tag)`, inline: true },
      { name: 'Legtöbbet írók', value: listText(chatters, formatNumber, userLabel), inline: true },
      { name: 'Legtöbbet voice-ban', value: listText(voiceUsers, formatDuration, userLabel), inline: true },
      { name: 'Legaktívabb csatornák', value: listText(channels, formatNumber, (row) => `<#${row.id}>`), inline: true },
    );

  const deltas = summary.deltas;
  if (deltas) {
    const parts = [
      ['Üzenetek', formatDelta(deltas.messagesPercent, '%')],
      ['Voice-csúcs', formatDelta(deltas.peakDiff, ' fő')],
      ['Voice-idő', formatDelta(deltas.voiceMinutesPercent, '%')],
    ].filter(([, text]) => text).map(([label, text]) => `${label} ${text}`);
    if (parts.length) {
      const basis = summary.compareLabel.charAt(0).toUpperCase() + summary.compareLabel.slice(1);
      embed.setDescription(`${basis}:\n${parts.join(' · ')}`);
    }
  }

  const footer = [`${formatNumber(summary.joins)} új tag, ${formatNumber(summary.leaves)} kilépett`, `${formatNumber(summary.commands)} parancshasználat`];
  if (summary.partialCoverage && Number.isFinite(summary.trackingStartedAt)) {
    footer.push(`mérés kezdete: ${formatShortDate(summary.trackingStartedAt)} ${formatTime(summary.trackingStartedAt)}`);
  }
  embed.setFooter({ text: footer.join(' · ') });
  return embed;
}

// 🏆 Csúcsok: a rekordok kártyája (vagy szöveges tartalék).
async function buildRecordsView(stats, guild, directoryReady) {
  const records = await withTimeout(() => stats.getRecords(), SUMMARY_TIMEOUT_MS, 'Csúcsok összesítés');
  const [chatters, voiceUsers] = await Promise.all([
    resolveUserRows(guild, records.topChatters, directoryReady),
    resolveUserRows(guild, records.topVoice, directoryReady),
  ]);
  const rows = { chatters, voiceUsers, channels: resolveChannelRows(guild, records.topChannels) };
  try {
    const image = await withTimeout(() => renderRecordsCard({ records, rows }), RENDER_TIMEOUT_MS, 'Csúcsok kártya render');
    return { files: [new AttachmentBuilder(image, { name: 'szerver-csucsok.png' })], embeds: [], linkRows: [] };
  } catch (error) {
    console.error(`Csúcsok kártya renderelése sikertelen: ${error.message}`);
    const { best } = records;
    const line = (label, value) => `**${label}:** ${value}`;
    const embed = new EmbedBuilder()
      .setTitle('🏆 Csúcsok')
      .setColor(0xc4861f)
      .setDescription([
        line('Legtöbb üzenet', best.messages ? `${formatNumber(best.messages.value)} (${recordDayLabel(best.messages.day)})` : '–'),
        line('Voice-csúcs', best.peak ? `${formatNumber(best.peak.count)} fő (${formatShortDate(best.peak.at)}, ${formatTime(best.peak.at)})` : '–'),
        line('Legtöbb voice-idő', best.voiceMinutes ? `${formatDuration(best.voiceMinutes.value)} (${recordDayLabel(best.voiceMinutes.day)})` : '–'),
        line('Legtöbb új tag', best.joins ? `+${formatNumber(best.joins.value)} (${recordDayLabel(best.joins.day)})` : '–'),
      ].join('\n'))
      .setFooter({ text: `${formatNumber(records.dayCount)} nap adataiból` });
    return { files: [], embeds: [embed], linkRows: [] };
  }
}

// 🎮 CS2 szerver: ugyanaz az élő kártya, mint az állapotcsatornában (Csatlakozás és Részletek gombbal).
function buildArenaView(client) {
  const arena = client.arenaServer;
  if (!arena?.buildView) {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('CS2 HUN | 1v1 Aréna')
      .setThumbnail('https://cs2hun.hu/img/1v1/logo-512.png')
      .setDescription('A szerver állapota most nem érhető el. Részletek: https://cs2hun.hu/1v1');
    return { files: [], embeds: [embed], linkRows: [] };
  }
  const view = arena.buildView();
  return { files: [], embeds: view.embeds ?? [], linkRows: view.components ?? [] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('szerver')
    .setDescription('A szerver egy helyen: aktivitás, csúcsok, a CS2 szerver élő állapota és a szerver adatlapja.')
    .addStringOption((option) => option
      .setName('idoszak')
      .setNameLocalization('hu', 'időszak')
      .setDescription('Az Aktivitás fül időszaka (alapból: ma)')
      .setRequired(false)
      .addChoices(
        { name: 'Ma', value: 'ma' },
        { name: 'Tegnap', value: 'tegnap' },
        { name: 'Elmúlt 7 nap', value: '7nap' },
        { name: 'Elmúlt 30 nap', value: '30nap' },
      )),

  // Összesítés (≤10 mp) + taglista (≤4 mp) + kép (≤15 mp): több, mint az alapértelmezett 20 mp keret.
  // (A többi fül a gombnyomásra készül, a saját időkorlátjával.)
  timeoutMs: 45_000,

  async execute(interaction) {
    const stats = interaction.client.activityStats;
    if (!interaction.guild || !stats?.initialized) {
      await interaction.reply({
        content: 'Az aktivitás-statisztika most nem érhető el, próbáld újra egy perc múlva.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();
    const { guild } = interaction;

    let summary;
    try {
      summary = await withTimeout(
        () => stats.getSummary(interaction.options.getString('idoszak') ?? 'ma'),
        SUMMARY_TIMEOUT_MS,
        'Aktivitás összesítés',
      );
    } catch (error) {
      console.error(`Aktivitás összesítés sikertelen: ${error.message}`);
      await interaction.editReply({ content: 'Nem sikerült lekérni a statisztikát, próbáld újra később.' });
      return;
    }

    // Ha a teljes taglista épp nem áll rendelkezésre, inkább nem szűrünk, mint hogy várakozzunk.
    const directoryReady = await withTimeout(
      () => ensureMemberDirectory(guild),
      DIRECTORY_TIMEOUT_MS,
      'Aktivitás taglista',
    ).catch(() => false);
    const [chatters, voiceUsers] = await Promise.all([
      resolveUserRows(guild, summary.topChatters, directoryReady),
      resolveUserRows(guild, summary.topVoice, directoryReady),
    ]);
    const channels = resolveChannelRows(guild, summary.topChannels);

    // Csak a kép megy ki: minden adat rajta van (a mellé írt szöveget úgysem olvasta senki).
    const rows = { chatters, voiceUsers, channels };
    let activityView;
    try {
      const image = await withTimeout(
        () => renderActivityCard({ summary, rows }),
        RENDER_TIMEOUT_MS,
        'Aktivitás kártya render',
      );
      activityView = { files: [new AttachmentBuilder(image, { name: `aktivitas-${summary.period.key}.png` })], embeds: [] };
    } catch (error) {
      console.error(`Aktivitás kártya renderelése sikertelen: ${error.message}`);
      activityView = { files: [], embeds: [buildFallbackEmbed(summary, rows)] };
    }
    const views = { aktivitas: { ...activityView, linkRows: [] } };
    let active = 'aktivitas';
    const payload = ({ tabs = true } = {}) => {
      const view = views[active];
      return {
        files: view.files,
        embeds: view.embeds,
        attachments: [],
        components: [...(tabs ? [tabRow(active)] : []), ...(view.linkRows ?? [])],
        allowedMentions: { parse: [] },
      };
    };
    const buildView = (key) => {
      if (key === 'csucsok') return buildRecordsView(stats, guild, directoryReady);
      if (key === 'cs2') return buildArenaView(interaction.client);
      return buildServerInfoView(guild);
    };
    const message = await interaction.editReply(payload());
    if (typeof message?.createMessageComponentCollector !== 'function') return;
    const collector = message.createMessageComponentCollector({
      filter: (button) => button.customId.startsWith(TAB_PREFIX),
      time: TAB_TIMEOUT_MS,
    });
    let switching = false;
    collector.on('collect', async (button) => {
      const target = button.customId.slice(TAB_PREFIX.length);
      if (switching || target === active || !TAB_KEYS.has(target)) {
        await button.deferUpdate().catch(() => {});
        return;
      }
      switching = true;
      try {
        await button.deferUpdate();
        if (!views[target]) views[target] = await buildView(target);
        active = target;
        await button.editReply(payload());
      } catch (error) {
        console.error(`/szerver fülváltás sikertelen (${target}): ${error.message}`);
        await button.followUp({ content: 'Ez a fül most nem tölthető be, próbáld újra egy perc múlva.', flags: MessageFlags.Ephemeral }).catch(() => {});
      } finally {
        switching = false;
      }
    });
    collector.on('end', async () => {
      // A fülek lejárnak, a látható nézet (és a linkjei) maradnak.
      await interaction.editReply({ components: payload({ tabs: false }).components }).catch(() => {});
    });
  },
};
