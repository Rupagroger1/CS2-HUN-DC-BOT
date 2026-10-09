const crypto = require('node:crypto');
const { ButtonStyle } = require('discord.js');
const {
  XP_TYPES,
  addExperience,
  getUserStats,
  removeExperience,
  resetExperience,
  resetUserProgress,
} = require('../leveling');
const { addCredits, getCreditBalance, removeCredits, setCredits } = require('../services/economy');
const { ensureVipReward } = require('../services/vipReward');
const { sendProfileLevelUpNotification } = require('../services/levelUpNotification');
const { syncMemberLevelRole } = require('../services/levelRoles');
const { assignApprovedRoles, canBotManageRole, resolveSuspendedRole } = require('../services/accountQuarantine');
const access = require('./access');
const actions = require('./actions');
const ui = require('./ui');

// XP- és kreditkorrekciók, valamint a felfüggesztés kézi feloldása. Minden módosítás a #log-ba is bekerül.

const CONFIRM_TTL_MS = 5 * 60 * 1000;
const pendingConfirmations = new Map();

const TYPE_LABELS = {
  text: { xp: 'Chat-XP', level: 'Chatszint' },
  voice: { xp: 'Hang-XP', level: 'Hangszint' },
};

function signed(value) {
  const number = Number(value) || 0;
  return `${number >= 0 ? '+' : '−'}${ui.formatNumber(Math.abs(number))}`;
}

function change(before, after) {
  const from = Number(before) || 0;
  const to = Number(after) || 0;
  return from === to ? ui.formatNumber(to) : `${ui.formatNumber(from)} → ${ui.formatNumber(to)}`;
}

function readReason(interaction) {
  return interaction.options.getString('indok')?.trim().slice(0, 300) || null;
}

function xpLines(type, before, after) {
  const keys = type === 'all' ? ['text', 'voice'] : [type];
  const lines = [];
  for (const key of keys) {
    const xpField = key === 'text' ? 'textXP' : 'voiceXP';
    const levelField = key === 'text' ? 'textLevel' : 'voiceLevel';
    const diff = Number(after[xpField] ?? 0) - Number(before[xpField] ?? 0);
    lines.push(ui.line(TYPE_LABELS[key].xp, `${change(before[xpField], after[xpField])}${diff ? ` (${signed(diff)})` : ''}`));
    lines.push(ui.line(TYPE_LABELS[key].level, change(before[levelField], after[levelField])));
  }
  lines.push(ui.line('Profilszint', change(before.profileLevel, after.profileLevel)));
  return lines;
}

async function syncLevelRole(guild, userId, profileLevel) {
  const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
  if (!member) return;
  await syncMemberLevelRole(member, profileLevel ?? 0).catch((error) => {
    console.warn(`SZINT-rang frissítése sikertelen (${userId}): ${error.message}`);
  });
}

function logXp(interaction, subcommand, user, { type, amount = null, before, after, reason }) {
  return actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, subcommand, {
    targetId: user.id,
    reason,
    metadata: {
      xpType: type,
      amount,
      textXpBefore: Number(before.textXP ?? 0),
      textXpAfter: Number(after.textXP ?? 0),
      voiceXpBefore: Number(before.voiceXP ?? 0),
      voiceXpAfter: Number(after.voiceXP ?? 0),
      profileLevelBefore: Number(before.profileLevel ?? 0),
      profileLevelAfter: Number(after.profileLevel ?? 0),
    },
  });
}

function xpCard(interaction, user, { title, color, type, before, after, reason }) {
  return ui.card({
    color,
    title,
    subject: ui.subjectOf(user, interaction.guild.members.cache.get(user.id)),
    sections: [xpLines(type, before, after), [ui.line('Indok', ui.plainText(reason, 300) ?? 'nincs megadva')]],
    footer: 'naplózva',
  });
}

async function xpAdd(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  const amount = interaction.options.getInteger('mennyiseg', true);
  const type = interaction.options.getString('tipus', true) === 'voice' ? XP_TYPES.VOICE : XP_TYPES.TEXT;
  const reason = readReason(interaction);
  if (user.bot) actions.fail('Botok nem kaphatnak XP-t.');
  await res.loading('XP hozzáadása…');

  const before = await getUserStats(interaction.guildId, user.id);
  const result = await addExperience(interaction.guildId, user.id, amount, type);
  const after = await getUserStats(interaction.guildId, user.id);
  if (result.profileLeveledUp) {
    await sendProfileLevelUpNotification({ guild: interaction.guild, user, profileLevel: result.profileLevel, fallbackChannel: interaction.channel })
      .catch((error) => console.warn(`Szintlépés-értesítés sikertelen (${user.id}): ${error.message}`));
  }
  await ensureVipReward({ guild: interaction.guild, userId: user.id, user, stats: after, fallbackChannel: interaction.channel }).catch(() => {});
  await logXp(interaction, 'xp hozzaadas', user, { type, amount, before, after, reason });
  await res.show(xpCard(interaction, user, { title: '✨ XP hozzáadva', color: ui.COLORS.success, type, before, after, reason }));
}

async function xpRemove(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  const amount = interaction.options.getInteger('mennyiseg', true);
  const type = interaction.options.getString('tipus', true) === 'voice' ? XP_TYPES.VOICE : XP_TYPES.TEXT;
  const reason = readReason(interaction);
  await res.loading('XP elvétele…');

  const before = await getUserStats(interaction.guildId, user.id);
  const current = Number(type === XP_TYPES.VOICE ? before.voiceXP : before.textXP) || 0;
  if (current <= 0) actions.fail(`Ennek a tagnak nincs ${TYPE_LABELS[type].xp}-je.`);
  const after = await removeExperience(interaction.guildId, user.id, amount, type);
  await syncLevelRole(interaction.guild, user.id, after.profileLevel);
  await logXp(interaction, 'xp elvetel', user, { type, amount, before, after, reason });
  await res.show(xpCard(interaction, user, {
    title: amount > current ? '➖ XP elvéve (a teljes egyenleg)' : '➖ XP elvéve',
    color: ui.COLORS.warn,
    type,
    before,
    after,
    reason,
  }));
}

function createConfirmation(payload) {
  const token = crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  for (const [key, value] of pendingConfirmations) {
    if (value.expiresAt < now) pendingConfirmations.delete(key);
  }
  pendingConfirmations.set(token, { ...payload, expiresAt: now + CONFIRM_TTL_MS });
  return token;
}

async function xpReset(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  const type = interaction.options.getString('tipus', true);
  const reason = readReason(interaction);
  await res.loading('Adatok betöltése…');
  const before = await getUserStats(interaction.guildId, user.id);
  const token = createConfirmation({ kind: 'xp-reset', actorId: interaction.user.id, userId: user.id, type, reason });
  const what = { text: 'a chat-XP-jét (és az üzenetszámlálóját)', voice: 'a hang-XP-jét (és a hangidejét)', all: 'a teljes szintjét (minden XP, üzenet- és hangszámláló)' }[type];

  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '⚠️ Biztosan nullázod?',
    subject: ui.subjectOf(user, interaction.guild.members.cache.get(user.id)),
    intro: `Ezzel nullázod ${what}. **Ez nem vonható vissza.**`,
    sections: [[
      ui.line('Jelenleg', `profilszint ${ui.formatNumber(before.profileLevel ?? 0)} · chat-XP ${ui.formatNumber(before.textXP ?? 0)} · hang-XP ${ui.formatNumber(before.voiceXP ?? 0)}`),
      ui.line('Indok', ui.plainText(reason, 300) ?? 'nincs megadva'),
    ]],
    footer: 'A megerősítés 5 percig érvényes.',
    rows: [ui.row(
      ui.button(`admin:cf:${token}:yes`, 'Igen, nullázom', ButtonStyle.Danger, { emoji: '🗑️' }),
      ui.button(`admin:cf:${token}:no`, 'Mégse', ButtonStyle.Secondary),
    )],
  }));
}

async function runXpReset(interaction, pending) {
  const guild = interaction.guild;
  const user = await interaction.client.users.fetch(pending.userId).catch(() => null);
  if (!user) actions.fail('Nem találom ezt a felhasználót.');
  const before = await getUserStats(guild.id, user.id);
  let after;
  if (pending.type === 'all') {
    after = await resetUserProgress(guild.id, user.id);
  } else {
    await resetExperience(guild.id, user.id, pending.type === 'voice' ? XP_TYPES.VOICE : XP_TYPES.TEXT);
    after = await getUserStats(guild.id, user.id);
  }
  await syncLevelRole(guild, user.id, after.profileLevel);
  await logXp(interaction, 'xp nullazas', user, { type: pending.type, before, after, reason: pending.reason });
  return xpCard(interaction, user, { title: '🔄 XP nullázva', color: ui.COLORS.sanction, type: pending.type, before, after, reason: pending.reason });
}

async function handleConfirmation(interaction) {
  const [, , token, answer] = interaction.customId.split(':');
  const pending = pendingConfirmations.get(token);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingConfirmations.delete(token);
    await interaction.update(ui.noticeCard('A megerősítés lejárt, futtasd újra a parancsot.', '⌛ Lejárt'));
    return;
  }
  if (pending.actorId !== interaction.user.id) {
    await interaction.reply({ ...ui.errorCard('Ezt a megerősítést nem te kérted.'), flags: ui.V2_EPHEMERAL });
    return;
  }
  pendingConfirmations.delete(token);
  if (answer !== 'yes') {
    await interaction.update(ui.noticeCard('Nem történt változás.', '↩️ Megszakítva'));
    return;
  }
  const denial = access.denialText(interaction.member, 'xp nullazas');
  if (denial) {
    await interaction.update(ui.errorCard(denial, '⛔ Nincs jogosultságod'));
    return;
  }
  await interaction.deferUpdate();
  try {
    await interaction.editReply(await runXpReset(interaction, pending));
  } catch (error) {
    if (!error.userFacing) console.error(`/admin xp nullázás hiba: ${error.message}`);
    await interaction.editReply(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error)));
  }
}

const CREDIT_OPERATIONS = {
  hozzaadas: { title: '💰 Kredit hozzáadva', color: ui.COLORS.success, label: 'hozzáadás' },
  levonas: { title: '💸 Kredit levonva', color: ui.COLORS.warn, label: 'levonás' },
  beallitas: { title: '🧮 Egyenleg beállítva', color: ui.COLORS.info, label: 'beállítás' },
};

async function credit(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  const operation = interaction.options.getString('muvelet', true);
  const amount = interaction.options.getInteger('osszeg', true);
  const reason = readReason(interaction);
  const config = CREDIT_OPERATIONS[operation];
  if (!config) actions.fail('Ismeretlen művelet.');
  if (operation !== 'beallitas' && amount < 1) actions.fail('Az összegnek legalább 1-nek kell lennie.');
  if (user.bot) actions.fail('Botoknak nincs kreditegyenlege.');
  await res.loading('Egyenleg módosítása…');

  const before = Number(await getCreditBalance(interaction.guildId, user.id)) || 0;
  let after;
  if (operation === 'hozzaadas') {
    after = await addCredits(interaction.guildId, user.id, amount);
  } else if (operation === 'levonas') {
    if (before < amount) {
      actions.fail(`Nincs ennyi kreditje: az egyenlege **${ui.formatNumber(before)}**. Ha nullára vagy más értékre akarod tenni, használd a „beállítás” műveletet.`);
    }
    after = await removeCredits(interaction.guildId, user.id, amount);
  } else {
    ({ after } = await setCredits(interaction.guildId, user.id, amount));
  }
  after = Number(after) || 0;

  await actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, 'kredit', {
    targetId: user.id,
    reason,
    metadata: { operation: config.label, amount, balanceBefore: before, balanceAfter: after },
  });
  await res.show(ui.card({
    color: config.color,
    title: config.title,
    subject: ui.subjectOf(user, interaction.guild.members.cache.get(user.id)),
    sections: [[
      ui.line('Egyenleg', `${change(before, after)}${after !== before ? ` (${signed(after - before)})` : ''}`),
      ui.line('Indok', ui.plainText(reason, 300) ?? 'nincs megadva'),
    ]],
    footer: 'naplózva',
  }));
}

async function releaseSuspension(interaction, res) {
  const user = interaction.options.getUser('tag', true);
  await res.loading('Felfüggesztés feloldása…');
  const member = interaction.guild.members.cache.get(user.id)
    ?? await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) actions.fail('A tag nincs a szerveren.');
  const role = await resolveSuspendedRole(interaction.guild);
  if (!role) actions.fail('Nem találom a Felfüggesztett rangot, ellenőrizd a beállítást.');
  if (!canBotManageRole(interaction.guild, role)) actions.fail('A bot nem tudja kezelni a Felfüggesztett rangot (rangsor).');
  if (!member.roles.cache.has(role.id)) actions.fail('Ez a tag nincs felfüggesztve.');

  await member.roles.remove(role, `Felfüggesztés kézi feloldása · adminisztrátor: ${interaction.user.username}`);
  const assigned = await assignApprovedRoles(member, {
    reason: 'Alaprangok a felfüggesztés kézi feloldása után',
    logger: (message) => console.warn(message),
  });
  await actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, 'felfuggesztes-felold', { targetId: member.id });
  await res.show(ui.card({
    color: ui.COLORS.lifted,
    title: '🔓 Felfüggesztés feloldva',
    subject: ui.subjectOf(user, member),
    sections: [[
      ui.line('Levett rang', `<@&${role.id}>`),
      ui.line('Kiosztott alaprangok', assigned.addedRoleIds?.length ? assigned.addedRoleIds.map((id) => `<@&${id}>`).join(' ') : 'nem kellett újat adni'),
    ]],
    footer: 'naplózva',
  }));
}

module.exports = {
  handleConfirmation,
  handlers: {
    'xp hozzaadas': xpAdd,
    'xp elvetel': xpRemove,
    'xp nullazas': xpReset,
    kredit: credit,
    'felfuggesztes-felold': releaseSuspension,
  },
};
