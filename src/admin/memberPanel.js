const {
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { initDatabase } = require('../database');
const { getCombinedRankPosition, getMostActiveTextChannel, getUserStats } = require('../leveling');
const {
  countMemberCasesByType,
  getMemberModerationOverview,
  getModerationCaseById,
  getWarnPolicyForCount,
  listMemberCasesPage,
  listModerationCases,
} = require('../services/moderationService');
const { resolveSuspendedRole } = require('../services/accountQuarantine');
const { withTimeout } = require('../services/asyncUtils');
const actions = require('./actions');
const access = require('./access');
const ui = require('./ui');
const { TIMEOUT_PRESETS, formatDuration, parseDuration } = require('./duration');

// A /admin taginfó adminisztrátori panelje: egy tag minden fontos adata egy kártyán, alatta gombokkal
// (figyelmeztetés, timeout, kirúgás, kitiltás, jegyzet, előzmények). A gombok űrlapot nyitnak, a lépés után a
// panel frissül és felül mutatja az eredményt. Ugyanitt a figyelmeztetések nézet és a lapozható ügyelőzmény.

const FETCH_TIMEOUT_MS = 10_000;
const READ_TIMEOUT_MS = 20_000;
const HISTORY_PAGE_SIZE = 6;
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;
const DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const CASE_STYLE = {
  warn: ['⚠️', 'Figyelmeztetés'],
  warn_clear: ['♻️', 'Figyelmeztetés törölve'],
  timeout: ['🔇', 'Timeout'],
  timeout_remove: ['🔊', 'Timeout feloldva'],
  kick: ['👢', 'Kirúgás'],
  ban: ['🔨', 'Kitiltás'],
  unban: ['♻️', 'Kitiltás feloldva'],
  note: ['📝', 'Jegyzet'],
};

const BAN_DELETE_OPTIONS = [
  { label: 'Ne töröljön üzenetet', value: '0' },
  { label: 'Az elmúlt 1 óra üzenetei', value: '3600' },
  { label: 'Az elmúlt 24 óra üzenetei', value: '86400' },
  { label: 'Az elmúlt 7 nap üzenetei', value: '604800' },
];

// Gombonként: melyik alparancs jogosultsága kell hozzá.
const ACTION_KEYS = {
  warn: 'warn',
  timeout: 'timeout',
  untimeout: 'timeout-felold',
  kick: 'kirugas',
  ban: 'kitiltas',
  unban: 'kitiltas-felold',
  note: 'jegyzet',
  history: 'taginfo',
  warns: 'warnok',
  refresh: 'taginfo',
  warnremove: 'warn-torles',
};

function caseLabel(actionType) {
  const [emoji, label] = CASE_STYLE[actionType] ?? ['•', actionType];
  return `${emoji} ${label}`;
}

function oneLine(text, max) {
  return ui.plainText(text, max) ?? 'nincs indok';
}

// --- Adatok ---

async function resolveTarget(guild, userId, hint = {}) {
  const member = hint.member
    ?? guild.members.cache.get(userId)
    ?? await withTimeout(() => guild.members.fetch(userId).catch(() => null), FETCH_TIMEOUT_MS, `Taginfó tag (${userId})`).catch(() => null);
  const user = member?.user ?? hint.user ?? await guild.client.users.fetch(userId).catch(() => null);
  return { user, member };
}

async function loadSnapshot(guild, user, member) {
  const db = await initDatabase();
  const [overview, counts, notes, stats, combinedRank, favorite, tickets, ban, suspendedRole] = await Promise.all([
    getMemberModerationOverview(guild.id, user.id, { recentLimit: 10 }),
    countMemberCasesByType(guild.id, user.id),
    listModerationCases(guild.id, user.id, { actionTypes: ['note'], includeExpired: true, limit: 1 }),
    getUserStats(guild.id, user.id),
    getCombinedRankPosition(guild.id, user.id).catch(() => null),
    getMostActiveTextChannel(guild.id, user.id).catch(() => null),
    db.get(
      `
        SELECT SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS openTickets, COUNT(*) AS totalTickets
        FROM tickets
        WHERE guild_id = ? AND user_id = ?
      `,
      guild.id,
      user.id,
    ).catch(() => null),
    member ? null : actions.fetchBan(guild, user.id),
    member ? resolveSuspendedRole(guild).catch(() => null) : null,
  ]);
  return { overview, counts, latestNote: notes[0] ?? null, stats: stats ?? {}, combinedRank, favorite, tickets, ban, suspendedRole };
}

// --- Panel ---

function statusLine(user, member, snapshot) {
  const badges = [];
  if (member) {
    if (member.isCommunicationDisabled()) {
      badges.push(`🔇 Timeout alatt, lejár ${ui.relative(member.communicationDisabledUntilTimestamp)}`);
    } else {
      badges.push('🟢 A szerveren');
    }
    if (snapshot.suspendedRole && member.roles.cache.has(snapshot.suspendedRole.id)) badges.push('⛔ Felfüggesztve');
  } else if (snapshot.ban) {
    badges.push('🔨 Kitiltva');
  } else {
    badges.push('🚪 Nincs a szerveren');
  }
  if (user.bot) badges.push('🤖 Bot');
  if (Date.now() - user.createdTimestamp < NEW_ACCOUNT_MS) badges.push('🆕 Friss fiók');
  return badges.join(' · ');
}

function roleList(member, limit = 8) {
  const roles = [...member.roles.cache.values()]
    .filter((role) => role.id !== member.guild.id)
    .sort((left, right) => right.position - left.position);
  if (!roles.length) return 'nincs';
  const shown = roles.slice(0, limit).map((role) => `<@&${role.id}>`);
  return roles.length > limit ? `${shown.join(' ')} +${roles.length - limit}` : shown.join(' ');
}

function caseCountsText(counts) {
  const order = ['warn', 'timeout', 'kick', 'ban', 'note'];
  const parts = order
    .filter((type) => counts[type] > 0)
    .map((type) => `${ui.formatNumber(counts[type])} ${CASE_STYLE[type][1].toLowerCase()}`);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const listed = order.reduce((sum, type) => sum + (counts[type] ?? 0), 0);
  // A többi: törlések, feloldások.
  if (total > listed) parts.push(`${ui.formatNumber(total - listed)} egyéb`);
  return total ? `${ui.formatNumber(total)} (${parts.join(' · ')})` : 'nincs';
}

function moderationSection(guild, snapshot) {
  const { overview } = snapshot;
  const nextExpiry = overview.activeWarns
    .map((warnCase) => warnCase.expiresAt)
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right)[0] ?? null;
  const nextPolicy = getWarnPolicyForCount(overview.warnCount + 1);
  // A jegyzet külön sorban szerepel, ezért itt kimarad.
  const recent = overview.recentCases.filter((entry) => entry.actionType !== 'note').slice(0, 3).map((entry) => (
    `\`#${entry.id}\` ${caseLabel(entry.actionType)} · ${ui.relative(entry.createdAt)} · ${oneLine(entry.reason, 70)}`
  ));
  const note = snapshot.latestNote;

  return [
    '**Moderáció**',
    ui.line('Aktív figyelmeztetések', overview.warnCount
      ? `${overview.warnCount} · a következő lejár ${ui.relative(nextExpiry)}`
      : 'nincs'),
    ui.line('Következő figyelmeztetésnél', actions.consequenceLabel(nextPolicy)),
    ui.line('Összes ügy', caseCountsText(snapshot.counts)),
    recent.length ? `**Legutóbbiak:**\n${recent.join('\n')}` : null,
    note ? ui.line('Legutóbbi jegyzet', `„${oneLine(note.reason, 160)}” – ${ui.nameLink(guild.client, guild, note.moderatorId)}, ${ui.relative(note.createdAt)}`) : null,
  ];
}

function activitySection(snapshot) {
  const { stats, combinedRank, favorite, tickets } = snapshot;
  const level = Number(stats.profileLevel ?? 0);
  const hasXp = Number(stats.profileXP ?? 0) > 0;
  const rankText = hasXp && Number(combinedRank) > 0 ? ` · #${ui.formatNumber(combinedRank)} a rangsorban` : '';
  const voiceSeconds = Number(stats.voiceSeconds ?? 0);
  return [
    '**Aktivitás**',
    ui.line('Szint', `${ui.formatNumber(level)}${rankText} (chat ${ui.formatNumber(stats.textLevel ?? 0)} · hang ${ui.formatNumber(stats.voiceLevel ?? 0)})`),
    `**Üzenetek:** ${ui.formatNumber(stats.totalMessages ?? 0)} · **Hangban:** ${voiceSeconds >= 60 ? formatDuration(voiceSeconds * 1000) : '0 perc'} · **Kredit:** ${ui.formatNumber(stats.creditBalance ?? 0)}`,
    [
      stats.lastMessageAt ? `**Utolsó üzenet:** ${ui.relative(Number(stats.lastMessageAt))}` : null,
      favorite?.channelId ? `**Kedvenc csatorna:** <#${favorite.channelId}>` : null,
    ].filter(Boolean).join(' · ') || null,
    ui.line('Ticketek', `${ui.formatNumber(tickets?.openTickets ?? 0)} nyitott · ${ui.formatNumber(tickets?.totalTickets ?? 0)} összesen`),
  ];
}

function panelButtons(viewer, user, member, snapshot) {
  const id = user.id;
  const can = (key) => access.canUse(viewer, ACTION_KEYS[key]);
  const first = [];
  if (member) {
    first.push(ui.button(`admin:p:warn:${id}`, 'Figyelmeztetés', ButtonStyle.Primary, { emoji: '⚠️', disabled: !can('warn') }));
    first.push(member.isCommunicationDisabled()
      ? ui.button(`admin:p:untimeout:${id}`, 'Timeout feloldása', ButtonStyle.Success, { emoji: '🔊', disabled: !can('untimeout') })
      : ui.button(`admin:p:timeout:${id}`, 'Timeout', ButtonStyle.Secondary, { emoji: '🔇', disabled: !can('timeout') }));
    first.push(ui.button(`admin:p:kick:${id}`, 'Kirúgás', ButtonStyle.Secondary, { emoji: '👢', disabled: !can('kick') }));
  }
  first.push(snapshot.ban
    ? ui.button(`admin:p:unban:${id}`, 'Kitiltás feloldása', ButtonStyle.Success, { emoji: '♻️', disabled: !can('unban') })
    : ui.button(`admin:p:ban:${id}`, 'Kitiltás', ButtonStyle.Danger, { emoji: '🔨', disabled: !can('ban') }));

  const total = Object.values(snapshot.counts).reduce((sum, value) => sum + value, 0);
  const second = [
    ui.button(`admin:p:note:${id}`, 'Jegyzet', ButtonStyle.Secondary, { emoji: '📝', disabled: !can('note') }),
    ui.button(`admin:h:${id}:0`, total ? `Előzmények (${total})` : 'Előzmények', ButtonStyle.Secondary, { emoji: '📋', disabled: !total }),
    ui.button(`admin:p:warns:${id}`, 'Figyelmeztetések', ButtonStyle.Secondary, { emoji: '⚠️', disabled: !snapshot.overview.warnCount }),
    ui.button(`admin:p:refresh:${id}`, 'Frissítés', ButtonStyle.Secondary, { emoji: '🔄' }),
  ];
  return [ui.row(...first), ui.row(...second)];
}

function noticeSection(notice) {
  if (!notice) return [];
  return [[`${notice.ok ? '✅' : '❌'} ${notice.text}`]];
}

async function buildPanel(guild, viewer, userId, { notice = null, hint = {} } = {}) {
  const { user, member } = await resolveTarget(guild, userId, hint);
  if (!user) return ui.errorCard('Nem találom ezt a felhasználót.');
  const snapshot = await withTimeout(() => loadSnapshot(guild, user, member), READ_TIMEOUT_MS, `Taginfó adatok (${userId})`);

  const accountLines = [
    ui.line('Fiók létrehozva', `${ui.fullDate(user.createdTimestamp)} (${ui.relative(user.createdTimestamp)})`),
    member ? ui.line('Csatlakozott', `${ui.fullDate(member.joinedTimestamp)} (${ui.relative(member.joinedTimestamp)})`) : null,
    member ? ui.line('Rangok', roleList(member)) : null,
    snapshot.ban ? ui.line('Kitiltás indoka', ui.plainText(snapshot.ban.reason, 300) ?? 'nincs megadva') : null,
  ];

  const color = snapshot.ban
    ? ui.COLORS.sanction
    : (snapshot.overview.warnCount ? ui.COLORS.warn : ui.COLORS.info);

  return ui.card({
    color,
    title: '🛡️ Taginfó',
    subject: ui.subjectOf(user, member),
    intro: statusLine(user, member, snapshot),
    sections: [
      ...noticeSection(notice),
      accountLines,
      moderationSection(guild, snapshot),
      activitySection(snapshot),
    ],
    footer: `Frissítve ${ui.stamp(new Date(), 'T')}`,
    rows: panelButtons(viewer, user, member, snapshot),
  });
}

// --- Ügyelőzmények ---

function describeCase(guild, entry) {
  const meta = entry.metadata ?? {};
  const head = `\`#${entry.id}\` ${caseLabel(entry.actionType)} · ${ui.relative(entry.createdAt)} · ${ui.nameLink(guild.client, guild, entry.moderatorId)}`;
  const reason = `> ${oneLine(entry.reason, 180)}`;
  let state = null;
  if (entry.actionType === 'warn' || entry.actionType === 'timeout') {
    if (entry.active && entry.expiresAt && entry.expiresAt > Date.now()) {
      state = `🟢 aktív, lejár ${ui.relative(entry.expiresAt)}`;
    } else if (entry.resolutionNote && entry.resolutionNote !== 'Lejárt') {
      state = `lezárva: ${oneLine(entry.resolutionNote, 80)}`;
    } else {
      state = 'lejárt';
    }
    if (entry.actionType === 'timeout' && meta.durationMs) state = `${formatDuration(meta.durationMs)} · ${state}`;
  }
  if (entry.evidence) state = [state, `bizonyíték: ${oneLine(entry.evidence, 80)}`].filter(Boolean).join(' · ');
  return [head, reason, state ? `-# ${state}` : null].filter(Boolean).join('\n');
}

async function buildHistory(guild, userId, page = 0) {
  const { user, member } = await resolveTarget(guild, userId);
  if (!user) return ui.errorCard('Nem találom ezt a felhasználót.');
  const { cases, total } = await withTimeout(
    () => listMemberCasesPage(guild.id, userId, { limit: HISTORY_PAGE_SIZE, offset: Math.max(0, page) * HISTORY_PAGE_SIZE }),
    READ_TIMEOUT_MS,
    `Ügyelőzmények (${userId})`,
  );
  const pageCount = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);

  return ui.card({
    color: ui.COLORS.info,
    title: '📋 Ügyelőzmények',
    subject: ui.subjectOf(user, member),
    intro: `${ui.formatNumber(total)} ügy · ${safePage + 1}/${pageCount}. oldal`,
    sections: cases.length ? cases.map((entry) => [describeCase(guild, entry)]) : [['Ennél a tagnál nincs rögzített ügy.']],
    rows: [ui.row(
      ui.button(`admin:h:${userId}:${safePage - 1}`, 'Előző', ButtonStyle.Secondary, { emoji: '◀️', disabled: safePage <= 0 }),
      ui.button(`admin:h:${userId}:${safePage + 1}`, 'Következő', ButtonStyle.Secondary, { emoji: '▶️', disabled: safePage >= pageCount - 1 }),
      ui.button(`admin:p:refresh:${userId}`, 'Vissza a taginfóhoz', ButtonStyle.Secondary, { emoji: '🛡️' }),
    )],
  });
}

// --- Figyelmeztetések nézet ---

async function buildWarns(guild, viewer, userId, { notice = null } = {}) {
  const { user, member } = await resolveTarget(guild, userId);
  if (!user) return ui.errorCard('Nem találom ezt a felhasználót.');
  const overview = await withTimeout(
    () => getMemberModerationOverview(guild.id, userId, { recentLimit: 1 }),
    READ_TIMEOUT_MS,
    `Figyelmeztetések (${userId})`,
  );
  const warns = [...overview.activeWarns].sort((left, right) => left.createdAt - right.createdAt);
  const lines = warns.map((warnCase, index) => [
    `**${index + 1}.** \`#${warnCase.id}\` · ${ui.relative(warnCase.createdAt)} · ${ui.nameLink(guild.client, guild, warnCase.moderatorId)}`,
    `> ${oneLine(warnCase.reason, 200)}`,
    `-# lejár ${ui.relative(warnCase.expiresAt)}${warnCase.evidence ? ` · bizonyíték: ${oneLine(warnCase.evidence, 100)}` : ''}`,
  ].join('\n'));

  const rows = [];
  if (warns.length && access.canUse(viewer, 'warn-torles')) {
    rows.push(ui.row(new StringSelectMenuBuilder()
      .setCustomId(`admin:wr:${userId}`)
      .setPlaceholder('Figyelmeztetés törlése…')
      .addOptions(warns.slice(0, 25).map((warnCase) => ({
        label: ui.clip(`#${warnCase.id} · ${String(warnCase.reason ?? '').replace(/\s+/g, ' ')}`, 100),
        description: ui.clip(`Kiadva: ${DATE_FORMAT.format(new Date(warnCase.createdAt))} · lejár: ${DATE_FORMAT.format(new Date(warnCase.expiresAt))}`, 100),
        value: String(warnCase.id),
      })))));
  }
  rows.push(ui.row(ui.button(`admin:p:refresh:${userId}`, 'Taginfó', ButtonStyle.Secondary, { emoji: '🛡️' })));

  return ui.card({
    color: warns.length ? ui.COLORS.warn : ui.COLORS.success,
    title: '⚠️ Aktív figyelmeztetések',
    subject: ui.subjectOf(user, member),
    intro: warns.length
      ? `${warns.length} aktív · a következőnél: ${actions.consequenceLabel(getWarnPolicyForCount(warns.length + 1))}`
      : 'Nincs aktív figyelmeztetés.',
    sections: [...noticeSection(notice), ...lines.map((entry) => [entry])],
    rows,
  });
}

// --- Űrlapok ---

function textInput(id, { style = TextInputStyle.Paragraph, required = true, max = 500, placeholder = null } = {}) {
  const input = new TextInputBuilder().setCustomId(id).setStyle(style).setRequired(required).setMaxLength(max);
  if (placeholder) input.setPlaceholder(placeholder);
  return input;
}

function labeled(label, description, component) {
  const builder = new LabelBuilder().setLabel(label);
  if (description) builder.setDescription(description);
  if (component instanceof TextInputBuilder) builder.setTextInputComponent(component);
  else builder.setStringSelectMenuComponent(component);
  return builder;
}

function buildModal(action, user, extra = null) {
  const name = ui.clip(user?.globalName ?? user?.username ?? 'tag', 24);
  const modal = new ModalBuilder().setCustomId(`admin:m:${action}:${user.id}${extra ? `:${extra}` : ''}`);
  const reason = (required = true, description = 'A tag DM-ben megkapja.') => labeled(
    'Indok',
    description,
    textInput('reason', { required, placeholder: required ? 'Pl.: spam, sértegetés, a szabályzat 3. pontja' : 'Nem kötelező' }),
  );

  switch (action) {
    case 'warn':
      return modal.setTitle(ui.clip(`Figyelmeztetés: ${name}`, 45)).addLabelComponents(
        reason(),
        labeled('Bizonyíték', 'Nem kötelező: üzenetlink vagy rövid leírás.', textInput('evidence', { style: TextInputStyle.Short, required: false, max: 1000 })),
      );
    case 'timeout':
      return modal.setTitle(ui.clip(`Timeout: ${name}`, 45)).addLabelComponents(
        labeled('Időtartam', null, new StringSelectMenuBuilder()
          .setCustomId('duration')
          .setRequired(true)
          .addOptions(TIMEOUT_PRESETS.map((token) => ({ label: formatDuration(parseDuration(token)), value: token, default: token === '1h' })))),
        reason(),
      );
    case 'untimeout':
      return modal.setTitle(ui.clip(`Timeout feloldása: ${name}`, 45)).addLabelComponents(reason(false, null));
    case 'kick':
      return modal.setTitle(ui.clip(`Kirúgás: ${name}`, 45)).addLabelComponents(reason());
    case 'ban':
      return modal.setTitle(ui.clip(`Kitiltás: ${name}`, 45)).addLabelComponents(
        reason(true, 'A tag DM-ben megkapja, ha még a szerveren van.'),
        labeled('Üzenetek törlése', null, new StringSelectMenuBuilder()
          .setCustomId('delete')
          .setRequired(true)
          .addOptions(BAN_DELETE_OPTIONS.map((option, index) => ({ ...option, default: index === 0 })))),
      );
    case 'unban':
      return modal.setTitle(ui.clip(`Kitiltás feloldása: ${name}`, 45)).addLabelComponents(reason(false, null));
    case 'note':
      return modal.setTitle(ui.clip(`Jegyzet: ${name}`, 45)).addLabelComponents(labeled(
        'Jegyzet',
        'Csak az adminisztrátorok látják (taginfó, előzmények, napló).',
        textInput('note', { max: 1000 }),
      ));
    case 'warnremove':
      return modal.setTitle(ui.clip(`#${extra} figyelmeztetés törlése`, 45)).addLabelComponents(reason(false, null));
    default:
      return null;
  }
}

function fieldValue(interaction, id) {
  try {
    return interaction.fields.getTextInputValue(id)?.trim() || null;
  } catch {
    return null;
  }
}

function selectValue(interaction, id) {
  try {
    return interaction.fields.getStringSelectValues(id)?.[0] ?? null;
  } catch {
    return null;
  }
}

// Az űrlap beküldése: a lépés végrehajtása, majd a panel (vagy a figyelmeztetések nézet) frissítése.
async function runModalAction(interaction, action, userId, extra) {
  const guild = interaction.guild;
  const actor = interaction.member;
  const actorPermissions = interaction.memberPermissions;
  const { user, member } = await resolveTarget(guild, userId);
  if (!user) throw new actions.ActionError('Nem találom ezt a felhasználót.');
  const reason = fieldValue(interaction, 'reason');

  switch (action) {
    case 'warn': {
      const result = await actions.issueWarn({ guild, actor, targetMember: member, reason, evidence: fieldValue(interaction, 'evidence') });
      return `Figyelmeztetés rögzítve (\`#${result.warnCase.id}\`, ${result.warnCount}. aktív) · ${result.autoResult} · DM ${result.dmSent ? 'elküldve' : 'nem ment ki'}`;
    }
    case 'timeout': {
      const durationMs = parseDuration(selectValue(interaction, 'duration') ?? '1h');
      const result = await actions.timeoutMember({ guild, actor, actorPermissions, targetMember: member, durationMs, reason });
      return `Timeout: ${formatDuration(durationMs)}, lejár ${ui.relative(result.untilMs)} · DM ${result.dmSent ? 'elküldve' : 'nem ment ki'}`;
    }
    case 'untimeout': {
      await actions.liftTimeout({ guild, actor, actorPermissions, targetMember: member, reason: reason ?? 'Feloldva a taginfó-panelről' });
      return 'Timeout feloldva.';
    }
    case 'kick': {
      const result = await actions.kickMember({ guild, actor, actorPermissions, targetMember: member, reason });
      return `Kirúgva · DM ${result.dmSent ? 'elküldve' : 'nem ment ki'}`;
    }
    case 'ban': {
      const deleteMessageSeconds = Number(selectValue(interaction, 'delete') ?? 0) || 0;
      const result = await actions.banUser({ guild, actor, actorPermissions, user, targetMember: member, reason, deleteMessageSeconds });
      return `Kitiltva${result.wasMember ? ` · DM ${result.dmSent ? 'elküldve' : 'nem ment ki'}` : ''}`;
    }
    case 'unban': {
      await actions.unbanUser({ guild, actor, actorPermissions, userId, reason: reason ?? 'Feloldva a taginfó-panelről' });
      return 'Kitiltás feloldva.';
    }
    case 'note': {
      const note = await actions.addNote({ guild, actor, user, text: fieldValue(interaction, 'note') });
      return `Jegyzet mentve (\`#${note?.id ?? '?'}\`).`;
    }
    case 'warnremove': {
      const caseId = Number.parseInt(extra, 10);
      const existing = await getModerationCaseById(guild.id, caseId);
      if (existing && existing.userId !== userId) throw new actions.ActionError('Ez a figyelmeztetés nem ehhez a taghoz tartozik.');
      const result = await actions.removeWarn({ guild, actor, caseId, reason: reason ?? 'Törölve a figyelmeztetések nézetből' });
      return `A \`#${caseId}\` figyelmeztetés törölve · maradt ${result.warnCount} aktív.`;
    }
    default:
      throw new actions.ActionError('Ismeretlen művelet.');
  }
}

async function replyDenied(interaction, text) {
  await interaction.reply({ ...ui.errorCard(text, '⛔ Nincs jogosultságod'), flags: ui.V2_EPHEMERAL }).catch(() => {});
}

// customId-k: admin:p:<művelet>:<userId>, admin:h:<userId>:<oldal>, admin:wr:<userId>, admin:m:<művelet>:<userId>[:extra]
async function handleComponent(interaction) {
  const [, kind, ...parts] = interaction.customId.split(':');
  const guild = interaction.guild;
  const viewer = interaction.member;

  if (kind === 'p') {
    const [action, userId] = parts;
    const denial = access.denialText(viewer, ACTION_KEYS[action] ?? 'taginfo');
    if (denial) return replyDenied(interaction, denial);

    if (action === 'refresh' || action === 'warns') {
      await interaction.deferUpdate();
      const payload = action === 'warns' ? await buildWarns(guild, viewer, userId) : await buildPanel(guild, viewer, userId);
      return interaction.editReply(payload);
    }
    const { user } = await resolveTarget(guild, userId);
    if (!user) return replyDenied(interaction, 'Nem találom ezt a felhasználót.');
    const modal = buildModal(action, user);
    return modal ? interaction.showModal(modal) : null;
  }

  if (kind === 'h') {
    const [userId, page] = parts;
    const denial = access.denialText(viewer, 'taginfo');
    if (denial) return replyDenied(interaction, denial);
    await interaction.deferUpdate();
    return interaction.editReply(await buildHistory(guild, userId, Number.parseInt(page, 10) || 0));
  }

  if (kind === 'wr') {
    const [userId] = parts;
    const denial = access.denialText(viewer, 'warn-torles');
    if (denial) return replyDenied(interaction, denial);
    const { user } = await resolveTarget(guild, userId);
    return interaction.showModal(buildModal('warnremove', user ?? { id: userId }, interaction.values[0]));
  }

  if (kind === 'm') {
    const [action, userId, extra] = parts;
    const denial = access.denialText(viewer, ACTION_KEYS[action] ?? 'taginfo');
    if (denial) return replyDenied(interaction, denial);
    await interaction.deferUpdate();
    let notice;
    try {
      notice = { ok: true, text: await runModalAction(interaction, action, userId, extra) };
    } catch (error) {
      if (!error.userFacing) console.error(`/admin panel (${action}) hiba: ${error.message}`);
      notice = { ok: false, text: error.userFacing ? error.message : ui.describeFailure(error) };
    }
    const payload = action === 'warnremove'
      ? await buildWarns(guild, viewer, userId, { notice })
      : await buildPanel(guild, viewer, userId, { notice });
    return interaction.editReply(payload);
  }
  return null;
}

module.exports = {
  buildHistory,
  buildPanel,
  buildWarns,
  handleComponent,
  resolveTarget,
};
