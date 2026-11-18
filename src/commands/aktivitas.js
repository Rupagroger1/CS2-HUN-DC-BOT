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
  formatDuration,
  formatShortDate,
  formatTime,
  formatSigned,
} = require('../services/activityCard');

const { buildServerInfoView } = require('../services/serverInfoView');

const TOP_LIMIT = 5;
// Két fül (a tulajdonos döntése, 2026-11-18: a /szerver-infó beolvadt ide): Aktivitás és Szerver adatlapja. Bárki
// válthat (csak nézet), 5 percig; utána a fülek eltűnnek, az adatlap linkjei maradnak.
const TAB_PREFIX = 'aktivitas:tab:';
const TAB_TIMEOUT_MS = 5 * 60_000;

function tabRow(active) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${TAB_PREFIX}aktivitas`)
      .setLabel('Aktivitás')
      .setEmoji('📊')
      .setStyle(active === 'aktivitas' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(active === 'aktivitas'),
    new ButtonBuilder()
      .setCustomId(`${TAB_PREFIX}adatlap`)
      .setLabel('Szerver adatlapja')
      .setEmoji('🏛️')
      .setStyle(active === 'adatlap' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(active === 'adatlap'),
  );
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

module.exports = {
  data: new SlashCommandBuilder()
    .setName('aktivitas')
    .setNameLocalization('hu', 'aktivitás')
    .setDescription('Szerverstatisztika: aktivitás (üzenetek, voice, toplisták) és a szerver adatlapja egy helyen.')
    .addStringOption((option) => option
      .setName('idoszak')
      .setNameLocalization('hu', 'időszak')
      .setDescription('Melyik időszakot mutassa? (alapból: ma)')
      .setRequired(false)
      .addChoices(
        { name: 'Ma', value: 'ma' },
        { name: 'Tegnap', value: 'tegnap' },
        { name: 'Elmúlt 7 nap', value: '7nap' },
        { name: 'Elmúlt 30 nap', value: '30nap' },
      )),

  // Összesítés (≤10 mp) + taglista (≤4 mp) + kép (≤15 mp): több, mint az alapértelmezett 20 mp keret.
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
    let sheetView = null;
    let active = 'aktivitas';
    const payload = ({ tabs = true } = {}) => {
      const view = active === 'adatlap' ? sheetView : activityView;
      const links = active === 'adatlap' ? sheetView?.linkRows ?? [] : [];
      return {
        files: view.files,
        embeds: view.embeds,
        attachments: [],
        components: [...(tabs ? [tabRow(active)] : []), ...links],
        allowedMentions: { parse: [] },
      };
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
      if (switching || target === active || !['aktivitas', 'adatlap'].includes(target)) {
        await button.deferUpdate().catch(() => {});
        return;
      }
      switching = true;
      try {
        await button.deferUpdate();
        if (target === 'adatlap' && !sheetView) sheetView = await buildServerInfoView(guild);
        active = target;
        await button.editReply(payload());
      } catch (error) {
        console.error(`Aktivitás fülváltás sikertelen: ${error.message}`);
      } finally {
        switching = false;
      }
    });
    collector.on('end', async () => {
      // A fülek lejárnak, a látható nézet (és az adatlap linkjei) maradnak.
      await interaction.editReply({ components: payload({ tabs: false }).components }).catch(() => {});
    });
  },
};
