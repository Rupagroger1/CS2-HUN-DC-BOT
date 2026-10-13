const { ButtonStyle } = require('discord.js');
const { describeWarnPolicy, listGuildActiveWarns, MAX_TIMEOUT_MS } = require('../services/moderationService');
const actions = require('./actions');
const memberPanel = require('./memberPanel');
const warnBoard = require('./warnBoard');
const ui = require('./ui');
const { formatDuration, parseDuration, suggestDurations } = require('./duration');
const { suggestReasons } = require('./reasons');

// A moderációs alparancsok: warn, warn-törlés, warnok, warnok-szerver, timeout, timeout-feloldás, kirúgás,
// kitiltás, kitiltás-feloldás, taginfó, jegyzet, szabályzat.

const MAX_REASON_LENGTH = 500;
const MIN_TIMEOUT_MS = 60 * 1000;
const BAN_CACHE_MS = 60 * 1000;
const banCache = new Map();

function readReason(interaction, name = 'indok', fallback = null) {
  const value = interaction.options.getString(name)?.trim();
  return value ? value.slice(0, MAX_REASON_LENGTH) : fallback;
}

function panelButton(userId) {
  return ui.row(ui.button(`admin:p:refresh:${userId}`, 'Taginfó', ButtonStyle.Secondary, { emoji: '🛡️' }));
}

function dmText(sent) {
  return sent ? 'DM elküldve' : 'DM nem ment ki (zárt üzenetek)';
}

function reasonQuote(reason) {
  return `> ${ui.plainText(reason, 600) ?? 'nincs megadva'}`;
}

// A tag mindig teljes GuildMember legyen (a parancs opciójából érkező tag nyers is lehet, ha nincs a gyorsítótárban).
async function resolveMember(interaction, name = 'tag') {
  const user = interaction.options.getUser(name, true);
  const { member } = await memberPanel.resolveTarget(interaction.guild, user.id, { user });
  return { user, member };
}

async function warn(interaction, res) {
  const { user, member } = await resolveMember(interaction);
  await res.loading('Figyelmeztetés rögzítése…');
  const reason = readReason(interaction);
  const evidence = interaction.options.getString('bizonyitek')?.trim().slice(0, 1000) || null;
  const result = await actions.issueWarn({ guild: interaction.guild, actor: interaction.member, targetMember: member, reason, evidence });
  const sanctioned = ['timeout', 'ban', 'ban_pending'].includes(result.consequence.kind);
  await res.show(ui.card({
    color: result.consequence.kind === 'failed' ? ui.COLORS.error : (sanctioned ? ui.COLORS.sanction : ui.COLORS.warn),
    title: '⚠️ Figyelmeztetés rögzítve',
    subject: ui.subjectOf(user, member),
    sections: [
      ['**Indok:**', reasonQuote(reason), ui.line('Bizonyíték', ui.plainText(evidence, 300))],
      [
        ui.line('Aktív figyelmeztetések', `${result.warnCount} · ez lejár ${ui.relative(result.warnCase.expiresAt)}`),
        ui.line('Következmény', result.consequence.kind === 'none' ? 'nincs (ennél a lépcsőnél még nem jár)' : result.autoResult),
        ['ban', 'ban_pending'].includes(result.consequence.kind) ? null : ui.line('Következő figyelmeztetésnél', actions.consequenceLabel(result.nextPolicy)),
      ],
    ],
    footer: `Ügy #${result.warnCase.id} · ${dmText(result.dmSent)} · naplózva`,
    rows: result.consequence.kind === 'ban' ? [] : [panelButton(user.id)],
  }));
}

async function warnRemove(interaction, res) {
  const caseId = interaction.options.getInteger('azonosito', true);
  const reason = readReason(interaction, 'indok', 'Admin által törölve');
  await res.loading('Figyelmeztetés törlése…');
  const result = await actions.removeWarn({ guild: interaction.guild, actor: interaction.member, caseId, reason });
  const userId = result.warnCase.userId;
  const { user, member } = await memberPanel.resolveTarget(interaction.guild, userId);
  await res.show(ui.card({
    color: ui.COLORS.lifted,
    title: '♻️ Figyelmeztetés törölve',
    subject: user ? ui.subjectOf(user, member) : null,
    sections: [
      ['**Az eredeti indok:**', reasonQuote(result.warnCase.reason)],
      [ui.line('Törlés indoka', ui.plainText(reason, 300)), ui.line('Maradt aktív', String(result.warnCount))],
    ],
    footer: `Ügy #${caseId} · naplózva`,
    rows: [panelButton(userId)],
  }));
}

async function warnList(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  await res.loading('Figyelmeztetések betöltése…');
  await res.show(await memberPanel.buildWarns(interaction.guild, interaction.member, user.id));
}

async function warnServer(interaction, res) {
  await res.loading('Figyelmeztetések betöltése…');
  await res.show(await warnBoard.buildBoard(interaction.guild, 0));
}

async function timeout(interaction, res) {
  const { user, member } = await resolveMember(interaction);
  const rawDuration = interaction.options.getString('idotartam', true);
  const durationMs = parseDuration(rawDuration);
  if (!durationMs || durationMs < MIN_TIMEOUT_MS || durationMs > MAX_TIMEOUT_MS) {
    actions.fail(`Érvénytelen időtartam: „${ui.clip(rawDuration, 40)}”. 1 perc és ${formatDuration(MAX_TIMEOUT_MS)} között adj meg, pl. 30p, 2ó, 1n, 1ó30p.`);
  }
  const reason = readReason(interaction);
  await res.loading('Timeout beállítása…');
  const result = await actions.timeoutMember({
    guild: interaction.guild,
    actor: interaction.member,
    actorPermissions: interaction.memberPermissions,
    targetMember: member,
    durationMs,
    reason,
  });
  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '🔇 Timeout beállítva',
    subject: ui.subjectOf(user, member),
    sections: [
      [
        ui.line('Időtartam', `${formatDuration(durationMs)} · lejár ${ui.fullDate(result.untilMs)} (${ui.relative(result.untilMs)})`),
        result.previousUntil ? ui.line('Felülírta', `a korábbi timeoutot (lejárt volna ${ui.relative(result.previousUntil)})`) : null,
      ],
      ['**Indok:**', reasonQuote(reason)],
    ],
    footer: `${result.caseId ? `Ügy #${result.caseId} · ` : ''}${dmText(result.dmSent)} · naplózva`,
    rows: [panelButton(user.id)],
  }));
}

async function timeoutLift(interaction, res) {
  const { user, member } = await resolveMember(interaction);
  const reason = readReason(interaction, 'indok', 'Admin által feloldva');
  await res.loading('Timeout feloldása…');
  const result = await actions.liftTimeout({
    guild: interaction.guild,
    actor: interaction.member,
    actorPermissions: interaction.memberPermissions,
    targetMember: member,
    reason,
  });
  await res.show(ui.card({
    color: ui.COLORS.lifted,
    title: '🔊 Timeout feloldva',
    subject: ui.subjectOf(user, member),
    sections: [[
      ui.line('Lejárt volna', ui.relative(result.previousUntil)),
      ui.line('Indok', ui.plainText(reason, 300)),
    ]],
    footer: `${dmText(result.dmSent)} · naplózva`,
    rows: [panelButton(user.id)],
  }));
}

async function kick(interaction, res) {
  const { user, member } = await resolveMember(interaction);
  const reason = readReason(interaction);
  await res.loading('Kirúgás…');
  const result = await actions.kickMember({
    guild: interaction.guild,
    actor: interaction.member,
    actorPermissions: interaction.memberPermissions,
    targetMember: member,
    reason,
  });
  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '👢 Tag kirúgva',
    subject: ui.subjectOf(user, member),
    sections: [['**Indok:**', reasonQuote(reason)]],
    footer: `${dmText(result.dmSent)} · naplózva`,
    rows: [panelButton(user.id)],
  }));
}

const DELETE_LABELS = { 0: 'nem', 3600: 'az elmúlt 1 óra üzenetei', 86400: 'az elmúlt 24 óra üzenetei', 604800: 'az elmúlt 7 nap üzenetei' };

async function ban(interaction, res) {
  const { user, member } = await resolveMember(interaction);
  const reason = readReason(interaction);
  const deleteMessageSeconds = interaction.options.getInteger('uzenetek') ?? 0;
  await res.loading('Kitiltás…');
  const result = await actions.banUser({
    guild: interaction.guild,
    actor: interaction.member,
    actorPermissions: interaction.memberPermissions,
    user,
    targetMember: member,
    reason,
    deleteMessageSeconds,
  });
  banCache.delete(interaction.guildId);
  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '🔨 Felhasználó kitiltva',
    subject: ui.subjectOf(user, member),
    sections: [
      ['**Indok:**', reasonQuote(reason)],
      [
        ui.line('Üzenetek törlése', DELETE_LABELS[deleteMessageSeconds] ?? `${formatDuration(deleteMessageSeconds * 1000)}`),
        result.wasMember ? null : ui.line('Megjegyzés', 'nem volt a szerveren, így DM sem ment neki'),
      ],
    ],
    footer: `${result.wasMember ? `${dmText(result.dmSent)} · ` : ''}naplózva`,
    rows: [panelButton(user.id)],
  }));
}

function parseUserId(raw) {
  const match = String(raw ?? '').match(/\d{17,20}/);
  return match ? match[0] : null;
}

async function unban(interaction, res) {
  const userId = parseUserId(interaction.options.getString('felhasznalo', true));
  if (!userId) actions.fail('Adj meg egy felhasználót a listából vagy egy Discord-azonosítót.');
  const reason = readReason(interaction, 'indok', 'Admin által feloldva');
  await res.loading('Kitiltás feloldása…');
  const result = await actions.unbanUser({
    guild: interaction.guild,
    actor: interaction.member,
    actorPermissions: interaction.memberPermissions,
    userId,
    reason,
  });
  banCache.delete(interaction.guildId);
  await res.show(ui.card({
    color: ui.COLORS.lifted,
    title: '♻️ Kitiltás feloldva',
    subject: result.user ? ui.subjectOf(result.user) : null,
    sections: [[
      ui.line('Az eredeti kitiltás indoka', ui.plainText(result.banReason, 300) ?? 'nincs megadva'),
      ui.line('Feloldás indoka', ui.plainText(reason, 300)),
    ]],
    footer: 'Visszalépni új meghívóval tud · naplózva',
    rows: [panelButton(userId)],
  }));
}

async function memberInfo(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  await res.loading('Taginfó betöltése…');
  await res.show(await memberPanel.buildPanel(interaction.guild, interaction.member, user.id, { hint: { user } }));
}

async function note(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  const text = interaction.options.getString('szoveg', true).trim().slice(0, 1000);
  await res.loading('Jegyzet mentése…');
  const saved = await actions.addNote({ guild: interaction.guild, actor: interaction.member, user, text });
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '📝 Jegyzet mentve',
    subject: ui.subjectOf(user, interaction.guild.members.cache.get(user.id)),
    sections: [[reasonQuote(text)]],
    footer: `Ügy #${saved?.id ?? '?'} · csak az adminisztrátorok látják · naplózva`,
    rows: [panelButton(user.id)],
  }));
}

async function policy(interaction, res) {
  const rows = describeWarnPolicy().map((entry) => (
    `**${entry.minimumWarns}.** figyelmeztetés → ${actions.consequenceLabel(entry)} · a figyelmeztetés ${entry.warnExpiresAfterLabel} múlva jár le`
  ));
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '📜 Figyelmeztetési lépcsők',
    intro: 'A következmény mindig a kiadás utáni aktív figyelmeztetések számától függ. A lejárt vagy törölt figyelmeztetés nem számít.',
    sections: [rows, [
      'Ha a tagon már fut egy hosszabb timeout, a lépcső nem rövidíti le.',
      'A tag minden figyelmeztetésről és következményről DM-et kap, a lépések a #log csatornába is bekerülnek.',
    ]],
  }));
}

// --- Autocomplete ---

function relativeText(ms) {
  const days = Math.floor((Date.now() - ms) / (24 * 60 * 60 * 1000));
  if (days <= 0) return 'ma';
  if (days === 1) return 'tegnap';
  if (days < 14) return `${days} napja`;
  return `${Math.floor(days / 7)} hete`;
}

async function autocompleteWarnId(interaction) {
  const typed = String(interaction.options.getFocused() ?? '').trim().toLowerCase();
  const warns = await listGuildActiveWarns(interaction.guildId);
  const guild = interaction.guild;
  const entries = warns
    .sort((left, right) => right.createdAt - left.createdAt)
    .map((warnCase) => {
      const member = guild.members.cache.get(warnCase.userId);
      const user = member?.user ?? guild.client.users.cache.get(warnCase.userId);
      const name = member?.displayName ?? user?.globalName ?? user?.username ?? `…${warnCase.userId.slice(-4)}`;
      return { warnCase, name, label: `#${warnCase.id} · ${name} · ${String(warnCase.reason ?? '').replace(/\s+/g, ' ')}` };
    })
    .filter(({ warnCase, name, label }) => !typed
      || String(warnCase.id).startsWith(typed.replace('#', ''))
      || name.toLowerCase().includes(typed)
      || label.toLowerCase().includes(typed));
  return entries.slice(0, 25).map(({ warnCase, label }) => ({
    name: ui.clip(`${label} (${relativeText(warnCase.createdAt)})`, 100),
    value: warnCase.id,
  }));
}

async function loadBans(guild) {
  const cached = banCache.get(guild.id);
  if (cached && Date.now() - cached.at < BAN_CACHE_MS) return cached.bans;
  const bans = [...(await guild.bans.fetch({ limit: 1000 })).values()];
  banCache.set(guild.id, { at: Date.now(), bans });
  return bans;
}

async function autocompleteBanned(interaction) {
  const typed = String(interaction.options.getFocused() ?? '').trim().toLowerCase();
  const bans = await loadBans(interaction.guild);
  return bans
    .filter((entry) => !typed
      || entry.user.id.includes(typed)
      || entry.user.username.toLowerCase().includes(typed)
      || (entry.user.globalName ?? '').toLowerCase().includes(typed))
    .slice(0, 25)
    .map((entry) => ({
      name: ui.clip(`${entry.user.globalName ?? entry.user.username} (@${entry.user.username}) · ${entry.reason ? String(entry.reason).replace(/\s+/g, ' ') : 'nincs indok'}`, 100),
      value: entry.user.id,
    }));
}

async function autocomplete(interaction, key) {
  const focused = interaction.options.getFocused(true);
  if (focused.name === 'indok' && ['warn', 'timeout', 'kirugas', 'kitiltas'].includes(key)) {
    return suggestReasons(focused.value);
  }
  if (key === 'timeout' && focused.name === 'idotartam') {
    return suggestDurations(focused.value, { minMs: MIN_TIMEOUT_MS, maxMs: MAX_TIMEOUT_MS });
  }
  if (key === 'warn-torles' && focused.name === 'azonosito') return autocompleteWarnId(interaction);
  if (key === 'kitiltas-felold' && focused.name === 'felhasznalo') return autocompleteBanned(interaction);
  return [];
}

module.exports = {
  autocomplete,
  handlers: {
    warn,
    'warn-torles': warnRemove,
    warnok: warnList,
    'warnok-szerver': warnServer,
    timeout,
    'timeout-felold': timeoutLift,
    kirugas: kick,
    kitiltas: ban,
    'kitiltas-felold': unban,
    taginfo: memberInfo,
    jegyzet: note,
    szabalyzat: policy,
  },
};
