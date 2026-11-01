const { ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } = require('discord.js');
const { hasEntry, listEntries } = require('../giveaways');
const { accountCreatedAt, formatVoice } = require('../services/activityGiveaway');
const ui = require('../admin/ui');

// /event: az aktivitási event (pontküszöbös nyereményjáték) saját állása, csak a parancs kiadójának. Megmutatja a pontokat
// (üzenet, voice), a jegyeket (pontokért és meghívásért), az event alatt meghívott tagokat (melyik számít és melyik miért
// nem még), a jelentkezők és a jegyek számát, a nyerési esélyt és a hátralévő időt. Ha megvan a pont, de még nem
// jelentkezett, egy Jelentkezem gombot is ad (ugyanaz a gomb, mint a nyereményjáték posztján).
const BAR_SEGMENTS = 10;
const INVITE_LIST_LIMIT = 10;
const IGNORABLE_CODES = new Set([10062, 10008, 40060]);

function progressBar(value, max) {
  const filled = Math.max(0, Math.min(BAR_SEGMENTS, Math.floor((value / Math.max(1, max)) * BAR_SEGMENTS)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(BAR_SEGMENTS - filled)}`;
}

function percent(part, whole) {
  if (!whole) return '0%';
  const value = (part / whole) * 100;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace('.', ',')}%`;
}

function pointsSection(state, standing) {
  const target = state.minPoints * state.maxTickets;
  const lines = [
    `**Pontjaid:** ${progressBar(standing.points, state.minPoints)} **${standing.points} / ${state.minPoints}**`,
    `💬 Üzenet: **${standing.messages}** pont · 🎙️ Voice: ${formatVoice(standing.voiceSeconds)} = **${standing.voicePoints}** pont`,
  ];
  if (standing.points < state.minPoints) {
    const missing = state.minPoints - standing.points;
    lines.push(`Még **${missing} pont** kell: pl. ${missing} üzenet vagy kb. ${formatVoice(missing * state.voiceSecondsPerPoint)} voice, vagy a kettő keverve.`);
  } else if (standing.points < target) {
    const next = (standing.activityTickets + 1) * state.minPoints;
    lines.push(`Következő jegy: **${next} pontnál** (még ${next - standing.points} pont).`);
  } else {
    lines.push(`A pontokért járó jegyek maximumát (${state.maxTickets}) elérted.`);
  }
  return lines;
}

function ticketSection(state, standing) {
  if (standing.activityTickets <= 0) {
    return [`🎟️ **Jegyeid:** 0 – a jegyekhez előbb ${state.minPoints} pont kell.`];
  }
  const invite = standing.inviteTickets ? ` + ${standing.inviteTickets} meghívásért` : '';
  return [`🎟️ **Jegyeid:** **${standing.tickets}** (${standing.activityTickets} a pontokért${invite})`];
}

function inviteSection(state, standing, describeReason) {
  if (state.inviteBonusMax <= 0) return [];
  const invites = standing.invites ?? [];
  const lines = [`👥 **Meghívottjaid az event alatt:** ${invites.filter((invite) => invite.valid).length} számít (max. +${state.inviteBonusMax} jegy)`];
  if (!invites.length) {
    lines.push(`Még senkit nem hívtál meg. Minden barátod, aki a meghívó linkeden jön, és aktív lesz (legalább ${state.inviteMinPoints} pont), +1 jegyet ér.`);
  } else {
    const sorted = [...invites].sort((left, right) => Number(right.valid) - Number(left.valid) || right.points - left.points);
    for (const invite of sorted.slice(0, INVITE_LIST_LIMIT)) {
      lines.push(invite.valid
        ? `✅ <@${invite.userId}> – ${invite.points} pont`
        : `${invite.reason === 'inactive' ? '⏳' : '❌'} <@${invite.userId}> – ${describeReason(state, invite)}`);
    }
    if (sorted.length > INVITE_LIST_LIMIT) lines.push(`-# +${sorted.length - INVITE_LIST_LIMIT} további meghívott`);
  }
  if (standing.activityTickets <= 0) {
    lines.push(`-# A meghívásért járó jegy akkor számít, ha a saját ${state.minPoints} pontod is megvan.`);
  }
  return lines;
}

function statusIntro({ state, standing, entered, oldEnough, readyAt }) {
  if (entered) return '✅ **Bent vagy a sorsolásban.**';
  if (!oldEnough) {
    const days = Math.round(state.minAccountAgeMs / (24 * 60 * 60 * 1000));
    return readyAt < state.endTime
      ? `⛔ **Ehhez az eventhez legalább ${days} napos Discord-fiók kell.** A fiókod <t:${Math.floor(readyAt / 1000)}:R> lesz elég régi.`
      : `⛔ **Ehhez az eventhez legalább ${days} napos Discord-fiók kell**, a tiéd az event végéig sem lesz az.`;
  }
  if (standing.points >= state.minPoints) return '🟡 **Megvan a pontod, de még nem jelentkeztél!** Nyomd meg lent a Jelentkezem gombot.';
  return '⏳ **Még nem vagy bent a sorsolásban.** Gyűjtsd össze a pontot, aztán jelentkezz.';
}

const data = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Az aktivitási event: hol tartasz, hány jegyed van, és kiket hívtál meg.')
  .setDMPermission(false);

async function execute(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: 'Ez a parancs csak a szerveren használható.', flags: MessageFlags.Ephemeral });
    return;
  }
  const res = ui.createResponder(interaction);
  try {
    const manager = interaction.client.giveawayManager;
    if (!manager?.activity) {
      await res.show(ui.errorCard('A nyereményjáték-rendszer most nem fut. Próbáld újra pár perc múlva.'));
      return;
    }
    await res.loading('Állás betöltése…');
    const current = await manager.findActiveActivityGiveaway(interaction.guildId);
    if (!current) {
      await res.show(ui.noticeCard('Most nem fut aktivitási event. Figyeld a bejelentéseket!', '🎯 Community Event'));
      return;
    }
    const { giveaway, activity: state } = current;
    const userId = interaction.user.id;
    const [standing, entered, entries] = await Promise.all([
      manager.activity.standingOf(state, userId),
      hasEntry(giveaway.id, userId),
      listEntries(giveaway.id),
    ]);
    const summary = await manager.activity.summary(state, entries);
    const readyAt = accountCreatedAt(interaction.user) + state.minAccountAgeMs;
    const oldEnough = readyAt <= Date.now();
    const open = manager.activity.isOpen(state);

    const mine = entered ? Math.max(1, standing.tickets) : 0;
    const total = summary.total - (summary.tickets[userId] ?? 0) + mine;
    const drawLines = [
      `⏰ **Sorsolás:** ${ui.fullDate(state.endTime)} (${ui.relative(state.endTime)})`,
      `👥 **${ui.formatNumber(summary.count - (summary.tickets[userId] ? 1 : 0) + (entered ? 1 : 0))}** tag van bent · 🎟️ **${ui.formatNumber(total)}** jegy összesen`,
      entered ? `🍀 **Esélyed most:** ${percent(mine, total)}` : null,
    ];

    const buttons = [];
    if (!entered && open && oldEnough && standing.points >= state.minPoints) {
      buttons.push(new ButtonBuilder().setCustomId(`giveaway:join:${giveaway.id}`).setLabel('Jelentkezem').setStyle(ButtonStyle.Success).setEmoji('🎟️'));
    }
    if (giveaway.message_id) {
      buttons.push(new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel('A nyereményjáték posztja')
        .setURL(`https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`));
    }

    await res.show(ui.card({
      color: entered ? ui.COLORS.success : ui.COLORS.info,
      title: `🎯 Community Event – ${ui.plainText(giveaway.prize, 80)}`,
      intro: statusIntro({ state, standing, entered, oldEnough, readyAt }),
      sections: [
        pointsSection(state, standing),
        [...ticketSection(state, standing), ...inviteSection(state, standing, (s, invite) => manager.activity.describeInviteReason(s, invite))],
        drawLines,
      ],
      footer: `1 pont = 1 üzenet (legalább ${manager.activity.rules.minLength} karakter, ${Math.round(manager.activity.rules.cooldownMs / 1000)} mp-enként egy) vagy ${Math.round(state.voiceSecondsPerPoint / 60)} perc voice (nem némítva, nem egyedül, nem AFK-ban)`,
      rows: buttons.length ? [ui.row(...buttons)] : [],
    }));
  } catch (error) {
    if (IGNORABLE_CODES.has(error?.code) || error?.code === 'InteractionAlreadyReplied') return;
    console.error(`/event hiba: ${error.message}`);
    await res.show(ui.errorCard(ui.describeFailure(error))).catch(() => {});
  }
}

module.exports = {
  data,
  execute,
  rateLimitMs: 3000,
  // A válasz mindig csak a kiadónak szól (V2 kártya), ezt a parancs maga intézi.
  disablePrivateErrorTransport: true,
  timeoutMs: 30 * 1000,
};
