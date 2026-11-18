const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} = require('discord.js');
const { hasEntry, listEntries } = require('../giveaways');
const { cardDisplayName } = require('../services/cardText');
const { initDatabase } = require('../database');
const { accountCreatedAt, formatVoice } = require('../services/activityGiveaway');
const { renderEventCard } = require('../services/eventCard');
const { prizeLabel } = require('../services/eventPrize');
const { memberRanking } = require('../services/eventLeaderboard');
const { withTimeout } = require('../services/asyncUtils');

// /event [tag]: a Community Event (aktivitási nyereményjáték) állása egy kártyán, mindenkinek látható, hogy a tagok lássák
// egymás állását (a tulajdonos kérése, 2026-11-01). A /rank és az /invites kártyák stílusában: pontok, haladás 300
// pontig, jegyek (pontokért + meghívásért), meghívottak, helyezés a pontgyűjtők között, a sorsolás ideje és az esély.
// A kártya alatt a nyereményjáték gombja (bárki megnyomhatja: a saját állását látja, és ha megvan a pontja, bekerül)
// és a nyereményjáték posztjára mutató gomb. Mint a többi kártyás parancs, a #bot-parancsok szobában fut.
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.EVENT_CARD_RENDER_TIMEOUT_MS ?? '15000', 10);

function resolveDisplayName(member, user) {
  return cardDisplayName(member, user, 'Ismeretlen');
}

// A /boltban vásárolt avatar-díszek (keret, fény), mint a /rank és az /invites kártyán. Csak olvas.
async function loadAvatarDecorations(guildId, userId) {
  const db = await initDatabase();
  const row = await db.get(
    'SELECT equipped_avatar_frame_id AS frameId, equipped_avatar_glow_id AS glowId FROM user_stats WHERE guild_id = ? AND user_id = ?',
    guildId,
    userId,
  );
  return row ? { frameId: row.frameId ?? null, glowId: row.glowId ?? null } : null;
}

// A „Toplista” gomb (2026-11-18 óta az /event-toplista parancs helyett): bárki megnyomhatja, a kattintó privátban kapja
// az event toplistáját a saját oldalánál (index.js → leaderboards/event.js).
const LEADERBOARD_BUTTON_ID = 'event:toplista';

function buildButtons(giveaway) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway:join:${giveaway.id}`)
      .setLabel('Jelentkezés / állásom')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🎟️'),
    new ButtonBuilder()
      .setCustomId(LEADERBOARD_BUTTON_ID)
      .setLabel('Toplista')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('🏆'),
  );
  if (giveaway.message_id) {
    row.addComponents(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Nyereményjáték')
      .setEmoji('🎁')
      .setURL(`https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`));
  }
  return [row];
}

function buildFallbackEmbed({ displayName, avatarUrl, giveaway, state, standing, status, rank, collectors, entrants, totalTickets, chanceTickets }) {
  const statusText = {
    entered: '✅ Bent van a sorsolásban',
    eligible: '🟡 Megvan a pontja, jelentkezhet',
    collecting: '⏳ Még gyűjt',
    young: '⛔ Túl friss fiók ehhez az eventhez',
  }[status];
  const tickets = standing.activityTickets > 0 ? standing.tickets : 0;
  return new EmbedBuilder()
    .setColor(0xf97316)
    .setAuthor({ name: displayName, iconURL: avatarUrl || undefined })
    .setTitle(`Community Event – ${prizeLabel(giveaway.prize)}`)
    .setDescription(statusText)
    .addFields(
      { name: 'Pont', value: `**${standing.points}** / ${state.minPoints * state.maxTickets}`, inline: true },
      { name: 'Helyezés', value: rank ? `#${rank} / ${collectors}` : '–', inline: true },
      { name: 'Jegy', value: String(tickets), inline: true },
      { name: 'Üzenet', value: `${standing.messages} pont`, inline: true },
      { name: 'Voice', value: `${formatVoice(standing.voiceSeconds)} = ${standing.voicePoints} pont`, inline: true },
      { name: 'Esély', value: chanceTickets ? `${((chanceTickets / Math.max(1, totalTickets)) * 100).toFixed(1).replace('.', ',')}%` : '–', inline: true },
      { name: 'Sorsolás', value: `<t:${Math.floor(state.endTime / 1000)}:F> · ${entrants} tag bent, ${totalTickets} jegy`, inline: false },
    );
}

const data = new SlashCommandBuilder()
  .setName('event')
  .setDescription('A Community Event állása kártyán: pontok, jegyek, meghívottak, helyezés.')
  .setDMPermission(false)
  .addUserOption((option) => option
    .setName('tag')
    .setDescription('Kinek az állását nézed meg? Üresen hagyva a sajátod.')
    .setRequired(false));

async function execute(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: 'Ez a parancs csak a szerveren használható.', flags: MessageFlags.Ephemeral });
    return;
  }
  const manager = interaction.client.giveawayManager;
  if (!manager?.activity) {
    await interaction.reply({ content: 'A nyereményjáték-rendszer most nem fut. Próbáld újra pár perc múlva.', flags: MessageFlags.Ephemeral });
    return;
  }
  const targetUser = interaction.options.getUser('tag') ?? interaction.user;
  if (targetUser.bot) {
    await interaction.reply({ content: 'Botoknak nincs állásuk az eventben.', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();
  const guild = interaction.guild;
  const current = await manager.findActiveActivityGiveaway(guild.id);
  if (!current) {
    await interaction.editReply({ content: 'Most nem fut Community Event. Figyeld a bejelentéseket!' });
    return;
  }
  const { giveaway, activity: state } = current;
  const member = interaction.options.getMember('tag')
    ?? (targetUser.id === interaction.user.id ? interaction.member : null)
    ?? guild.members.cache.get(targetUser.id)
    ?? null;

  const [standing, entered, entries, ranking, decorations] = await Promise.all([
    manager.activity.standingOf(state, targetUser.id),
    hasEntry(giveaway.id, targetUser.id),
    listEntries(giveaway.id),
    // Csak a szerveren lévő tagok közül, mint a /event-toplistán (a helyezés így egyezik).
    memberRanking(manager.activity, state, guild),
    loadAvatarDecorations(guild.id, targetUser.id).catch(() => null),
  ]);
  const summary = await manager.activity.summary(state, entries);
  const { rank, collectors } = manager.activity.rankOf(ranking, targetUser.id, standing.points);
  const oldEnough = accountCreatedAt(targetUser) + state.minAccountAgeMs <= Date.now();
  let status = 'collecting';
  if (entered) status = 'entered';
  else if (!oldEnough) status = 'young';
  else if (standing.points >= state.minPoints) status = 'eligible';

  // A gyorsítótárazott összesítő (1 perc) helyett a tag friss jegyszáma számít.
  const chanceTickets = entered ? Math.max(1, standing.tickets) : 0;
  const hadEntry = summary.tickets[targetUser.id] !== undefined;
  const totalTickets = summary.total - (summary.tickets[targetUser.id] ?? 0) + chanceTickets;
  const entrants = summary.count - (hadEntry ? 1 : 0) + (entered ? 1 : 0);

  const displayName = resolveDisplayName(member, targetUser);
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? targetUser.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 })
    ?? null;
  const cardData = {
    displayName,
    avatarUrl,
    userId: targetUser.id,
    decorations,
    prize: String(giveaway.prize ?? '').replace(/^★\s*/, ''),
    endTime: state.endTime,
    status,
    rank,
    collectors,
    standing,
    minPoints: state.minPoints,
    maxTickets: state.maxTickets,
    voiceSecondsPerPoint: state.voiceSecondsPerPoint,
    inviteBonusMax: state.inviteBonusMax,
    entrants,
    totalTickets,
    chanceTickets,
  };
  const components = buildButtons(giveaway);

  try {
    const buffer = await withTimeout(() => renderEventCard(cardData), RENDER_TIMEOUT_MS, 'Event-kártya renderelése');
    await interaction.editReply({
      files: [new AttachmentBuilder(buffer, { name: `event-${targetUser.id}.png` })],
      components,
    });
  } catch (error) {
    console.error(`Event-kártya renderelése sikertelen: ${error.message}`);
    await interaction.editReply({
      embeds: [buildFallbackEmbed({ ...cardData, giveaway, state })],
      components,
    });
  }
}

module.exports = {
  LEADERBOARD_BUTTON_ID,
  data,
  execute,
  rateLimitMs: 3000,
  preventConcurrentUsage: true,
  busyMessage: 'Az event-kártyád még készül. Várd meg, amíg befejeződik.',
  disableAutoPrivateReplyTransport: true,
  timeoutMs: 40 * 1000,
};
