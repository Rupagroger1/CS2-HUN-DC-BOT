const {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  Routes,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { ADMIN_ROLE_IDS } = require('../services/commandAccess');
const actions = require('./actions');
const ui = require('./ui');
const { formatDuration } = require('./duration');

// Csatornaeszközök: üzenettörlés szűrőkkel, lassítás, zárolás/feloldás, valamint a ticketek kezelése.

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000 - 60 * 1000;
const MAX_OLD_DELETES = 30;
const SCAN_LIMIT = 1000;
const LOCK_STATE_KEY = 'admin_channel_locks';
const LOCK_BITS = PermissionFlagsBits.SendMessages
  | PermissionFlagsBits.SendMessagesInThreads
  | PermissionFlagsBits.CreatePublicThreads
  | PermissionFlagsBits.CreatePrivateThreads;
const STAFF_SEND_BITS = PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads;
const LOCKABLE_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum]);
const URL_PATTERN = /https?:\/\/\S+|discord(?:\.gg|(?:app)?\.com\/invite)\/\S+/i;

const FILTER_LABELS = {
  botok: 'csak botok üzenetei',
  emberek: 'csak tagok (nem botok) üzenetei',
  linkek: 'csak linket tartalmazó üzenetek',
  csatolmanyok: 'csak képet vagy fájlt tartalmazó üzenetek',
};

function auditReason(interaction, text) {
  return ui.clip(`${text} · moderátor: ${interaction.user.username}`, 500);
}

function targetChannel(interaction) {
  return interaction.options.getChannel('csatorna') ?? interaction.channel;
}

const PERMISSION_LABELS = new Map([
  [PermissionFlagsBits.ManageMessages, 'Üzenetek kezelése'],
  [PermissionFlagsBits.ManageChannels, 'Csatornák kezelése'],
]);

// A moderátortól elég az "Üzenetek kezelése" (mindhárom staff-rangnak megvan, a többit az admin-szint dönti el);
// a módosítást a bot végzi, ezért neki kell a csatornához szükséges jog.
function requireChannelPermission(interaction, channel, botPermission = PermissionFlagsBits.ManageMessages) {
  if (!channel.permissionsFor(interaction.member)?.has(PermissionFlagsBits.ManageMessages)) {
    actions.fail('Ebben a csatornában nincs „Üzenetek kezelése” jogod.');
  }
  if (!channel.permissionsFor(interaction.guild.members.me)?.has(botPermission)) {
    actions.fail(`A botnak nincs „${PERMISSION_LABELS.get(botPermission)}” joga ebben a csatornában.`);
  }
}

// --- /admin törlés ---

function matchesFilters(message, { userId, filter, contains }) {
  if (userId && message.author?.id !== userId) return false;
  if (filter === 'botok' && !message.author?.bot) return false;
  if (filter === 'emberek' && message.author?.bot) return false;
  if (filter === 'linkek' && !URL_PATTERN.test(message.content ?? '')) return false;
  if (filter === 'csatolmanyok' && !(message.attachments?.size || message.stickers?.size || message.embeds?.some((embed) => embed.image || embed.video))) return false;
  if (contains && !(message.content ?? '').toLowerCase().includes(contains)) return false;
  return true;
}

async function purge(interaction, res) {
  const channel = targetChannel(interaction);
  if (!channel?.isTextBased?.() || !channel.messages) actions.fail('Csak szöveges csatornában lehet üzeneteket törölni.');
  requireChannelPermission(interaction, channel);

  const amount = interaction.options.getInteger('mennyiseg', true);
  const targetUser = interaction.options.getUser('tag');
  const filter = interaction.options.getString('szuro');
  const contains = interaction.options.getString('tartalmaz')?.trim().toLowerCase() || null;
  const criteria = { userId: targetUser?.id ?? null, filter, contains };
  const filtered = Boolean(criteria.userId || filter || contains);
  await res.loading('Üzenetek keresése…');

  const scanLimit = filtered ? SCAN_LIMIT : Math.min(SCAN_LIMIT, amount + 50);
  const matches = [];
  let scanned = 0;
  let pinned = 0;
  let before;
  while (matches.length < amount && scanned < scanLimit) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!batch.size) break;
    for (const message of batch.values()) {
      scanned += 1;
      if (matches.length >= amount) break;
      if (message.pinned) {
        pinned += 1;
        continue;
      }
      if (matchesFilters(message, criteria)) matches.push(message);
    }
    before = batch.lastKey();
    if (batch.size < 100) break;
  }

  if (!matches.length) {
    await res.show(ui.noticeCard(filtered ? 'A szűrőknek megfelelő törölhető üzenetet nem találtam.' : 'Nem találtam törölhető üzenetet.', 'ℹ️ Nincs mit törölni'));
    return;
  }

  const cutoff = Date.now() - FOURTEEN_DAYS_MS;
  const recent = matches.filter((message) => message.createdTimestamp > cutoff);
  const old = matches.filter((message) => message.createdTimestamp <= cutoff);
  const logManager = interaction.client.logManager;
  // A naplóba üzenetenkénti bejegyzés helyett egy összesítő kerül.
  logManager?.noteBotDeletion?.(matches.map((message) => message.id), null, { silent: true });

  await res.show(ui.loadingCard(`${ui.formatNumber(matches.length)} üzenet törlése…`));
  let deleted = 0;
  for (let index = 0; index < recent.length; index += 100) {
    const result = await channel.bulkDelete(recent.slice(index, index + 100), true);
    deleted += result.size;
  }
  let oldDeleted = 0;
  for (const message of old.slice(0, MAX_OLD_DELETES)) {
    if (await message.delete().then(() => true).catch(() => false)) oldDeleted += 1;
  }
  deleted += oldDeleted;
  const oldSkipped = Math.max(0, old.length - MAX_OLD_DELETES);

  if (deleted > 0) {
    logManager?.log('messages', 'message_purge', {
      guildId: interaction.guildId,
      channelId: channel.id,
      executorId: interaction.user.id,
      count: deleted,
      metadata: {
        userTag: interaction.member?.displayName ?? interaction.user.username,
        username: interaction.user.username,
        avatarUrl: interaction.user.displayAvatarURL({ size: 128 }),
      },
    }).catch(() => {});
  }

  const filterLines = [
    targetUser ? `tőle: ${ui.userLink(targetUser.id, targetUser.globalName ?? targetUser.username)}` : null,
    filter ? FILTER_LABELS[filter] : null,
    contains ? `tartalmazza: „${ui.plainText(contains, 60)}”` : null,
  ].filter(Boolean);
  const skipped = [
    pinned ? `${pinned} kitűzött` : null,
    oldSkipped ? `${oldSkipped} 14 napnál régebbi (egyszerre legfeljebb ${MAX_OLD_DELETES} ilyen törölhető)` : null,
  ].filter(Boolean);

  await res.show(ui.card({
    color: ui.COLORS.success,
    title: `🧹 ${ui.formatNumber(deleted)} üzenet törölve`,
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      ui.line('Szűrő', filterLines.join(' · ') || 'nincs'),
      ui.line('Átnézve', `${ui.formatNumber(scanned)} üzenet`),
      skipped.length ? ui.line('Kihagyva', skipped.join(' · ')) : null,
      deleted < amount && !skipped.length && matches.length < amount ? `-# Csak ennyi megfelelő üzenetet találtam az utolsó ${ui.formatNumber(scanned)} között.` : null,
    ]],
    footer: 'naplózva',
  }));
}

// --- /admin csatorna lassítás ---

async function slowmode(interaction, res) {
  const channel = targetChannel(interaction);
  if (!('rateLimitPerUser' in channel) || typeof channel.setRateLimitPerUser !== 'function') {
    actions.fail('Ennél a csatornatípusnál nem állítható lassítás.');
  }
  requireChannelPermission(interaction, channel, PermissionFlagsBits.ManageChannels);
  const seconds = interaction.options.getInteger('ido', true);
  const previous = channel.rateLimitPerUser ?? 0;
  await res.loading('Lassítás beállítása…');
  await channel.setRateLimitPerUser(seconds, auditReason(interaction, seconds ? `Lassítás: ${formatDuration(seconds * 1000)}` : 'Lassítás kikapcsolva'));
  await res.show(ui.card({
    color: seconds ? ui.COLORS.warn : ui.COLORS.lifted,
    title: seconds ? '🐢 Lassítás bekapcsolva' : '🐇 Lassítás kikapcsolva',
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      ui.line('Új érték', seconds ? `${formatDuration(seconds * 1000)} üzenetenként` : 'nincs'),
      ui.line('Korábban', previous ? formatDuration(previous * 1000) : 'nincs'),
    ]],
    footer: 'naplózva',
  }));
}

// --- /admin csatorna zárolás / feloldás ---

async function readLocks() {
  const state = await getJsonState(LOCK_STATE_KEY).catch(() => null);
  return state && typeof state === 'object' ? state : {};
}

async function writeLocks(locks) {
  await setJsonState(LOCK_STATE_KEY, locks);
}

function overwriteSnapshot(channel, id, type) {
  const overwrite = channel.permissionOverwrites.cache.get(id);
  return overwrite
    ? { id, type: overwrite.type, allow: overwrite.allow.bitfield.toString(), deny: overwrite.deny.bitfield.toString() }
    : { id, type, missing: true };
}

async function putOverwrite(client, channelId, { id, type, allow, deny }, reason) {
  await client.rest.put(Routes.channelPermission(channelId, id), {
    body: { type, allow: allow.toString(), deny: deny.toString() },
    reason,
  });
}

function requireLockable(interaction, channel) {
  if (!channel || !LOCKABLE_TYPES.has(channel.type)) {
    actions.fail('Csak szöveges, bejelentés- vagy fórumcsatorna zárolható.');
  }
  requireChannelPermission(interaction, channel, PermissionFlagsBits.ManageChannels);
  if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    actions.fail('A botnak nincs „Rangok kezelése” joga, ez kell a csatorna jogainak módosításához.');
  }
}

async function lock(interaction, res) {
  const channel = targetChannel(interaction);
  requireLockable(interaction, channel);
  const locks = await readLocks();
  if (locks[channel.id]) actions.fail(`A <#${channel.id}> már zárolva van (${ui.relative(locks[channel.id].lockedAt)}).`);
  const reason = interaction.options.getString('indok')?.trim().slice(0, 300) || null;
  await res.loading('Csatorna zárolása…');

  const guild = interaction.guild;
  // Akiknek a zárolás elveszi az írási jogot: @everyone és minden rang, amelyiknek itt kifejezetten
  // engedélyezett az írás (a staff-rangok kivételével, ők külön engedélyt kapnak).
  const staffRoleIds = new Set([...ADMIN_ROLE_IDS].filter((id) => guild.roles.cache.has(id)));
  const silenced = [guild.id, ...channel.permissionOverwrites.cache
    .filter((overwrite) => overwrite.type === 0 && overwrite.id !== guild.id && !staffRoleIds.has(overwrite.id)
      && (overwrite.allow.bitfield & LOCK_BITS) !== 0n)
    .map((overwrite) => overwrite.id)];
  const snapshot = [
    ...silenced.map((id) => overwriteSnapshot(channel, id, 0)),
    ...[...staffRoleIds].map((id) => overwriteSnapshot(channel, id, 0)),
  ];

  // Előbb mentünk, hogy egy félbeszakadt zárolás is pontosan visszaállítható legyen.
  locks[channel.id] = { lockedAt: Date.now(), lockedBy: interaction.user.id, reason, snapshot };
  await writeLocks(locks);

  const audit = auditReason(interaction, `Zárolás${reason ? `: ${reason}` : ''}`);
  for (const entry of snapshot) {
    const allow = BigInt(entry.missing ? 0 : entry.allow);
    const deny = BigInt(entry.missing ? 0 : entry.deny);
    const isStaff = staffRoleIds.has(entry.id);
    await putOverwrite(interaction.client, channel.id, {
      id: entry.id,
      type: 0,
      allow: isStaff ? allow | STAFF_SEND_BITS : allow & ~LOCK_BITS,
      deny: isStaff ? deny & ~STAFF_SEND_BITS : deny | LOCK_BITS,
    }, audit);
  }

  const notice = await channel.send({
    ...ui.card({
      color: ui.COLORS.sanction,
      title: '🔒 A csatorna ideiglenesen zárolva',
      sections: [[reason ? `**Indok:** ${ui.plainText(reason, 300)}` : 'A moderátorok hamarosan újranyitják.']],
    }),
    flags: MessageFlags.IsComponentsV2,
  }).catch(() => null);
  if (notice) {
    locks[channel.id].noticeMessageId = notice.id;
    await writeLocks(locks);
  }

  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '🔒 Csatorna zárolva',
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      ui.line('Indok', ui.plainText(reason, 300) ?? 'nincs megadva'),
      ui.line('Írási jog elvéve', `@everyone${silenced.length > 1 ? ` + ${silenced.length - 1} rang` : ''}`),
    ]],
    footer: 'A staff írhat tovább · a feloldás (/admin csatorna feloldás) minden jogot pontosan visszaállít · naplózva',
  }));
}

async function unlock(interaction, res) {
  const channel = targetChannel(interaction);
  requireLockable(interaction, channel);
  const locks = await readLocks();
  const entry = locks[channel.id];
  await res.loading('Csatorna feloldása…');
  const audit = auditReason(interaction, 'Zárolás feloldva');

  if (!entry) {
    // Nem a bot zárolta: az @everyone írási tiltását vesszük le.
    const everyone = channel.permissionOverwrites.cache.get(interaction.guild.id);
    if (!everyone || (everyone.deny.bitfield & LOCK_BITS) === 0n) {
      actions.fail(`A <#${channel.id}> nincs zárolva.`);
    }
    await putOverwrite(interaction.client, channel.id, {
      id: everyone.id,
      type: 0,
      allow: everyone.allow.bitfield,
      deny: everyone.deny.bitfield & ~LOCK_BITS,
    }, audit);
  } else {
    for (const saved of entry.snapshot ?? []) {
      if (saved.missing) {
        await channel.permissionOverwrites.delete(saved.id, audit).catch(() => {});
      } else {
        await putOverwrite(interaction.client, channel.id, { id: saved.id, type: saved.type, allow: BigInt(saved.allow), deny: BigInt(saved.deny) }, audit);
      }
    }
    if (entry.noticeMessageId) {
      interaction.client.logManager?.noteBotDeletion?.([entry.noticeMessageId], null, { silent: true });
      await channel.messages.delete(entry.noticeMessageId).catch(() => {});
    }
    delete locks[channel.id];
    await writeLocks(locks);
  }

  await channel.send({
    ...ui.card({ color: ui.COLORS.lifted, title: '🔓 A csatorna újra nyitva' }),
    flags: MessageFlags.IsComponentsV2,
  }).catch(() => {});

  await res.show(ui.card({
    color: ui.COLORS.lifted,
    title: '🔓 Csatorna feloldva',
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      entry ? ui.line('Zárolva volt', `${ui.relative(entry.lockedAt)} óta`) : null,
    ]],
    footer: entry
      ? 'A korábbi csatornajogok pontosan visszaálltak · naplózva'
      : 'Nem a bot zárolta, ezért csak az @everyone írási tiltása került le · naplózva',
  }));
}

// --- /admin ticket ---

async function ticketPanel(interaction, res) {
  const manager = interaction.client.ticketManager;
  if (!manager) actions.fail('A ticketrendszer nem fut.');
  await res.loading('Ticketpanel újraküldése…');
  const result = await manager.ensurePanel({ force: true }).catch((error) => ({ status: 'error', error }));
  if (result.status !== 'posted') {
    actions.fail(result.status === 'missing_channel'
      ? 'Nem találom a ticketnyitó csatornát.'
      : `A panelt nem sikerült újraküldeni: ${result.error?.message ?? result.status}`);
  }
  await res.show(ui.card({
    color: ui.COLORS.success,
    title: '🎫 Ticketpanel újraküldve',
    sections: [[ui.line('Csatorna', `<#${manager.panelChannelId}>`), '-# A régi panelt a bot lecserélte, a panel ezután is magától karbantartott.']],
  }));
}

// --- /admin csapatkereso ---

async function lfgPanel(interaction, res) {
  const manager = interaction.client.lfgManager;
  if (!manager) actions.fail('A csapatkereső nem fut.');
  const channel = interaction.options.getChannel('csatorna') ?? interaction.channel;
  if (!channel?.isTextBased?.()) actions.fail('Csak szöveges csatornát adhatsz meg.');
  await res.loading('Csapatkereső panel kitétele…');
  const result = await manager.ensurePanel({ force: true, channelId: channel.id }).catch((error) => ({ status: 'error', error }));
  if (result.status !== 'posted') {
    actions.fail(`A panelt nem sikerült kitenni: ${result.error?.message ?? result.status}`);
  }
  await res.show(ui.card({
    color: ui.COLORS.success,
    title: '🎮 Csapatkereső panel kitéve',
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      '-# A korábbi panel (a régi rendszeré is) törlődött. A bot a panelt ezután is magától karbantartja.',
    ]],
  }));
}

async function ticketClose(interaction, res) {
  const manager = interaction.client.ticketManager;
  if (!manager) actions.fail('A ticketrendszer nem fut.');
  const channel = interaction.options.getChannel('csatorna') ?? interaction.channel;
  if (!channel?.isTextBased?.()) actions.fail('Csak ticketcsatornát adhatsz meg.');
  const reason = interaction.options.getString('indok')?.trim().slice(0, 500) || null;
  await res.loading('Ticket lezárása…');
  const result = await manager.closeTicket({ guild: interaction.guild, channelId: channel.id, closedBy: interaction.user, reason });
  if (!result.success && result.code !== 'already_closed') {
    actions.fail(result.message ?? 'Ehhez a csatornához nem tartozik ticket.');
  }
  // Ha a saját ticketcsatornájában zárta le, a csatorna (és vele ez az üzenet) pár másodperc múlva eltűnik.
  await res.show(ui.card({
    color: ui.COLORS.success,
    title: result.code === 'already_closed' ? '🎫 A ticket már le volt zárva' : '🎫 Ticket lezárva',
    sections: [[
      ui.line('Csatorna', `#${ui.plainText(channel.name, 80)}`),
      ui.line('Indok', ui.plainText(reason, 300) ?? 'nincs megadva'),
      channel.deletable ? '-# A csatorna pár másodperc múlva törlődik, a napló és az átirat a #log-ba kerül.' : '-# A csatornát a botnak nincs joga törölni.',
    ]],
  }));
}

module.exports = {
  handlers: {
    torles: purge,
    'csatorna lassitas': slowmode,
    'csatorna zarolas': lock,
    'csatorna feloldas': unlock,
    'ticket panel': ticketPanel,
    'ticket lezaras': ticketClose,
    'csapatkereso panel': lfgPanel,
  },
};
