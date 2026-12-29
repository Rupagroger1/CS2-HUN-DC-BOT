// VIP hangszobák (2026-12-03, a tulajdonos kérése: „fullba átnézni és fejleszteni… egy komoly rendszer legyen”). Panasz volt
// rá, hogy VIP-rang nélkül is lehetett szobát nyitni: a bot eddig semmit nem ellenőrzött, csak a lobbi Discord-jogára
// hagyatkozott, és a szobák tulajdonosát sem jegyezte meg újraindítás után. Ez a modul a VIP-szobák szabályait és a
// vezérlőpultot tartalmazza; a szobák létrehozását, törlését a TempVoiceManager végzi, és innen hívja a VIP-részeket.
//
// Szabályok:
//   - VIP-szobát csak VIP-rangú tag (vagy admin) nyithat; aki nem az, azt a bot kiteszi a lobbiból, privátban megírja,
//     miért, és a naplóba is bekerül (temp_voice_denied).
//   - A szoba jogai mindig a kategória jogaiból és a szoba állapotából (zárva, rejtve, beengedettek, kitiltottak)
//     számolódnak, egyetlen írással; így nem maradhat bent egy korábbi tulajdonos beállítása.
//   - A zárás és az elrejtés a VIP-rangra is vonatkozik (eddig csak az @everyone-ra, így a zárt szobába bármelyik VIP
//     beléphetett).
//   - Beengedni, kitiltani csak tagot lehet (rangot nem: egy @everyone beengedése az egész szobát nyilvánossá tette).
//   - A tulajdonjog csak VIP-nek (vagy adminnak) adható át; ha a tulajdonos kilép vagy elveszti a VIP-et, a szobában lévő
//     másik VIP kapja meg.
//   - A beállításokat (név, létszám, zárás, rejtés, listák) a bot tulajdonosonként megjegyzi: a következő szoba ugyanígy nyílik.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const { memberHasAnyRole, ADMIN_ROLE_IDS } = require('./services/commandAccess');
const { iconText, withIcon } = require('./services/lfgIcons');
const { STAFF_ALLOW, grantableBits, staffRolesIn } = require('./services/lfgRoomPermissions');

const VIP_COLOR = 0x3b82f6;
const MAX_LIST = 25;
const NAME_MAX = 40;
const DENY_DM_COOLDOWN_MS = 10 * 60 * 1000;
const MEMBER_ALLOW = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.Stream];
const REJECT_DENY = [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.Stream];

function isStaff(member) {
  return Boolean(member && (member.permissions?.has?.(PermissionFlagsBits.Administrator)
    || member.permissions?.has?.(PermissionFlagsBits.ManageChannels)
    || memberHasAnyRole(member, ADMIN_ROLE_IDS)));
}

function hasVipRole(member, vipRoleIds) {
  return Boolean(member?.roles?.cache && vipRoleIds.some((id) => member.roles.cache.has(id)));
}

// Használhat-e VIP-szobát: VIP-rang vagy admin.
function mayUseVip(member, vipRoleIds) {
  return Boolean(member && !member.user?.bot && (hasVipRole(member, vipRoleIds) || isStaff(member)));
}

const uniqueIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^\d{5,20}$/.test(id)))].slice(0, MAX_LIST);

// A tulajdonos mentett beállításai. A régi formátum (nyers jog-felülírások, 2026-12-03 előtt) is átalakul: a tagokra
// vonatkozó engedélyből beengedés, tiltásból kitiltás, az @everyone tiltásából zárás / rejtés lesz; a rangok kimaradnak.
function normalizePrefs(raw, { ownerId = null, everyoneId = null } = {}) {
  const prefs = {
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, NAME_MAX) : null,
    userLimit: Number.isInteger(raw?.userLimit) && raw.userLimit >= 0 && raw.userLimit <= 99 ? raw.userLimit : null,
    locked: Boolean(raw?.locked),
    hidden: Boolean(raw?.hidden),
    permitted: uniqueIds(raw?.permitted),
    rejected: uniqueIds(raw?.rejected),
  };
  if (Array.isArray(raw?.overwrites) && raw.version !== 2) {
    for (const ow of raw.overwrites) {
      const id = String(ow?.id ?? '');
      if (!id) continue;
      if (everyoneId && id === everyoneId) {
        if (ow.connect === 'deny') prefs.locked = true;
        if (ow.view === 'deny') prefs.hidden = true;
        continue;
      }
      const isMember = ow.type === 1 || ow.type === OverwriteType.Member || ow.type === 'member';
      if (!isMember || id === ownerId) continue;
      if (ow.connect === 'allow') prefs.permitted.push(id);
      else if (ow.connect === 'deny') prefs.rejected.push(id);
    }
    prefs.permitted = uniqueIds(prefs.permitted);
    prefs.rejected = uniqueIds(prefs.rejected.filter((id) => !prefs.permitted.includes(id)));
  }
  return prefs;
}

function prefsToStore(room, channel) {
  return {
    version: 2,
    name: room.customName ? channel?.name ?? null : null,
    userLimit: Number.isInteger(room.userLimit) ? room.userLimit : null,
    locked: room.locked,
    hidden: room.hidden,
    permitted: room.permitted,
    rejected: room.rejected,
  };
}

// A szoba jog-felülírásai: a kategória jogai, rajta a zárás / rejtés (az @everyone-ra és a VIP-rangra), a tulajdonos, a
// beengedettek és a kitiltottak, végül a bot (hogy rejtett szobát is kezelni tudjon).
function computeOverwrites({ guild, category, room, vipRoleIds, botId }) {
  const map = new Map();
  for (const ow of category?.permissionOverwrites?.cache?.values?.() ?? []) {
    map.set(ow.id, { id: ow.id, type: ow.type, allow: new PermissionsBitField(ow.allow), deny: new PermissionsBitField(ow.deny) });
  }
  const entry = (id, type) => {
    if (!map.has(id)) map.set(id, { id, type, allow: new PermissionsBitField(), deny: new PermissionsBitField() });
    return map.get(id);
  };
  const deny = (id, type, flags) => { const e = entry(id, type); e.allow.remove(flags); e.deny.add(flags); };
  const allow = (id, type, flags) => { const e = entry(id, type); e.deny.remove(flags); e.allow.add(flags); };
  // Gombbal nyitott csapatszoba: csak a belépés joga változik (látni a kategória szerint látják). A zárás a kategóriában belépést
  // kapó rangokat is kizárja, az adminisztrátori rangokat nem: ők zárt (és betelt) szobába is beléphetnek, és kezelhetik, mint a
  // csapatok privát szobáit (a tulajdonos kérése, 2026-12-29; korábban csak a kategóriában kapott joguk maradt meg).
  // A keresésre jelentkezettek (guests) zárt szobába is beléphetnek.
  if (room.team) {
    const CONNECT = [PermissionFlagsBits.Connect];
    const staffRoleIds = new Set(ADMIN_ROLE_IDS);
    if (room.locked) {
      for (const item of map.values()) if (Number(item.type) === OverwriteType.Role && !staffRoleIds.has(item.id)) item.allow.remove(CONNECT);
      deny(guild.id, OverwriteType.Role, CONNECT);
      const staffAllow = STAFF_ALLOW & grantableBits(guild, category);
      for (const id of staffRolesIn(guild, staffRoleIds)) allow(id, OverwriteType.Role, staffAllow);
    }
    for (const id of [...room.permitted, ...(room.guests ?? [])]) allow(id, OverwriteType.Member, CONNECT);
    for (const id of room.rejected) if (id !== room.ownerId) deny(id, OverwriteType.Member, CONNECT);
    if (room.ownerId) allow(room.ownerId, OverwriteType.Member, CONNECT);
    if (botId) allow(botId, OverwriteType.Member, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]);
    return [...map.values()].map((e) => ({ id: e.id, type: e.type, allow: e.allow.bitfield, deny: e.deny.bitfield }));
  }
  const closedTo = [guild.id, ...vipRoleIds];
  if (room.locked) for (const id of closedTo) deny(id, OverwriteType.Role, [PermissionFlagsBits.Connect]);
  if (room.hidden) for (const id of closedTo) deny(id, OverwriteType.Role, [PermissionFlagsBits.ViewChannel]);
  for (const id of room.rejected) if (id !== room.ownerId) deny(id, OverwriteType.Member, REJECT_DENY);
  for (const id of room.permitted) if (!room.rejected.includes(id)) allow(id, OverwriteType.Member, MEMBER_ALLOW);
  if (room.ownerId) allow(room.ownerId, OverwriteType.Member, MEMBER_ALLOW);
  if (botId) allow(botId, OverwriteType.Member, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]);
  return [...map.values()].map((e) => ({ id: e.id, type: e.type, allow: e.allow.bitfield, deny: e.deny.bitfield }));
}

// Szobanév: egy sor, legfeljebb 40 karakter, link, meghívó és tömeges említés nélkül.
function sanitizeRoomName(raw) {
  const name = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!name) return { error: 'Adj meg egy nevet.' };
  if (name.length > NAME_MAX) return { error: `A név legfeljebb ${NAME_MAX} karakter lehet.` };
  if (/(https?:\/\/|discord\.gg|discord(app)?\.com\/invite|www\.)/i.test(name)) return { error: 'A névben nem lehet link vagy meghívó.' };
  if (/@(everyone|here)/i.test(name)) return { error: 'A névben nem lehet @everyone vagy @here.' };
  return { name };
}

function separator() {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function listLabel(ids) {
  if (!ids.length) return 'senki';
  const shown = ids.slice(0, 10).map((id) => `<@${id}>`).join(', ');
  return ids.length > 10 ? `${shown} és még ${ids.length - 10}` : shown;
}

// A gombbal nyitott csapatszoba vezérlőpultja (a tulajdonos kérése, 2026-12-26): a szoba nyitója szabja meg, ki léphet be;
// a szoba neve nem módosítható. Csak ezek a műveletek engedélyezettek (TEAM_ACTIONS), a kezelő is ellenőrzi.
// A kártya széle is mutatja: zöld, ha nyitva van, piros, ha zárva (a csapatkereső színei, lfgTheme.js).
const TEAM_OPEN_COLOR = 0x2db56e;
const TEAM_LOCKED_COLOR = 0xe5394a;
const TEAM_ACTIONS = new Set(['lock', 'unlock', 'permit', 'reject', 'limit', 'undo']);

function renderTeamPanel(channel, room) {
  const id = channel.id;
  const limit = Number(channel.userLimit) > 0 ? `${channel.userLimit} fő` : 'nincs korlát';
  const lines = [
    `### ${channel.name}`,
    `${room.locked ? iconText('lock', '🔒') : iconText('unlock', '🔓')} ${room.locked ? '**Zárva:** csak a meghívottak és a keresésre jelentkezettek léphetnek be.' : '**Nyitva:** bárki beléphet.'}`,
    room.ownerId ? `**A szoba gazdája:** <@${room.ownerId}>` : null,
    `**Létszám:** ${limit}`,
    room.permitted.length ? `**Meghívva:** ${listLabel(room.permitted)}` : null,
    room.rejected.length ? `**Kirúgva:** ${listLabel(room.rejected)}` : null,
  ];
  const button = (action, icon, emoji, label, style) => withIcon(new ButtonBuilder().setCustomId(`tv:b:${action}:${id}`).setLabel(label).setStyle(style), icon, emoji);
  const row = new ActionRowBuilder().addComponents(
    room.locked ? button('unlock', 'unlock', '🔓', 'Megnyitás', ButtonStyle.Success) : button('lock', 'lock', '🔒', 'Lezárás', ButtonStyle.Secondary),
    button('permit', 'join', '✉️', 'Meghívás', ButtonStyle.Primary),
    button('reject', 'kick', '👢', 'Kirúgás', ButtonStyle.Danger),
    button('limit', 'people', '👥', 'Létszám', ButtonStyle.Secondary),
  );
  if (room.permitted.length || room.rejected.length) row.addComponents(button('undo', 'list', '↩️', 'Lista szerkesztése', ButtonStyle.Secondary));
  return {
    components: [new ContainerBuilder().setAccentColor(room.locked ? TEAM_LOCKED_COLOR : TEAM_OPEN_COLOR)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.filter(Boolean).join('\n')))
      .addActionRowComponents(row)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('-# Csak a szoba gazdája és az adminok kezelhetik. Ha a szoba kiürül, törlődik.'))],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

// A vezérlőpult (Components V2): állapot és gombok; minden változás után ugyanez az üzenet frissül.
function renderPanel(channel, room, { ping = false } = {}) {
  if (room.team) return renderTeamPanel(channel, room);
  const id = channel.id;
  const limit = Number.isInteger(channel.userLimit) && channel.userLimit > 0 ? `${channel.userLimit} fő` : 'nincs korlát';
  const container = new ContainerBuilder().setAccentColor(VIP_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      `## 💎 VIP szoba · ${channel.name}`,
      room.ownerId ? `Tulajdonos: <@${room.ownerId}>` : 'Tulajdonos: nincs (csak admin kezelheti)',
    ].join('\n')))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      `${room.locked ? '🔒 **Zárva** – csak a beengedettek léphetnek be' : '🔓 **Nyitva** – minden VIP beléphet'}`,
      `${room.hidden ? '🙈 **Rejtve** – csak a beengedettek látják' : '👁️ **Látható**'}`,
      `👥 Létszám: **${limit}**`,
      `✅ Beengedve: ${listLabel(room.permitted)}`,
      `⛔ Kitiltva: ${listLabel(room.rejected)}`,
    ].join('\n')))
    .addSeparatorComponents(separator())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`tv:b:rename:${id}`).setEmoji('✏️').setLabel('Átnevezés').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`tv:b:limit:${id}`).setEmoji('👥').setLabel('Létszám').setStyle(ButtonStyle.Secondary),
        room.locked
          ? new ButtonBuilder().setCustomId(`tv:b:unlock:${id}`).setEmoji('🔓').setLabel('Megnyitás').setStyle(ButtonStyle.Success)
          : new ButtonBuilder().setCustomId(`tv:b:lock:${id}`).setEmoji('🔒').setLabel('Bezárás').setStyle(ButtonStyle.Secondary),
        room.hidden
          ? new ButtonBuilder().setCustomId(`tv:b:unhide:${id}`).setEmoji('👁️').setLabel('Felfedés').setStyle(ButtonStyle.Success)
          : new ButtonBuilder().setCustomId(`tv:b:hide:${id}`).setEmoji('🙈').setLabel('Elrejtés').setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`tv:b:permit:${id}`).setEmoji('✅').setLabel('Beengedés').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`tv:b:reject:${id}`).setEmoji('⛔').setLabel('Kitiltás').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`tv:b:kick:${id}`).setEmoji('👢').setLabel('Kirúgás').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`tv:b:undo:${id}`).setEmoji('↩️').setLabel('Lista szerkesztése').setStyle(ButtonStyle.Secondary)
          .setDisabled(!room.permitted.length && !room.rejected.length),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`tv:b:transfer:${id}`).setEmoji('👑').setLabel('Átadás').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`tv:b:reset:${id}`).setEmoji('♻️').setLabel('Alaphelyzet').setStyle(ButtonStyle.Secondary),
      ),
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '-# Csak a tulajdonos és az adminok kezelhetik. A beállításaidat megjegyzem: a következő VIP szobád ugyanígy nyílik.',
    ));
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: ping && room.ownerId ? [room.ownerId] : [] },
  };
}

function deniedDmText(guildName) {
  return [
    `💎 **A VIP szoba a támogatóké** – a(z) ${guildName} szerveren VIP-rang nélkül nem nyitható saját szoba.`,
    'A VIP a közösség támogatóinak köszönete: saját, testreszabható hangszoba, kiemelés a CS2 szerveren és a weboldalon.',
    'Részletek: írd be a szerveren: `/tamogatas`. Addig nyugodtan használd a többi „létrehozás” szobát!',
  ].join('\n');
}

module.exports = {
  DENY_DM_COOLDOWN_MS,
  MAX_LIST,
  TEAM_ACTIONS,
  computeOverwrites,
  deniedDmText,
  hasVipRole,
  isStaff,
  mayUseVip,
  normalizePrefs,
  prefsToStore,
  renderPanel,
  sanitizeRoomName,
  // A modális ablakok és választók összeállítása a kezelőben történik (tempVoiceManager.js), itt csak a közös építőkövek.
  builders: { ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, StringSelectMenuBuilder, ActionRowBuilder },
};
