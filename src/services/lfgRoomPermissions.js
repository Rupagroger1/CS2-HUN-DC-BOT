// A csapat privát hangszobájának jogai (a /csapattárs betelésekor nyíló „Csapat · <kereső>” szoba).
//
// A szoba a kategóriája jogaiból indul, hogy ami ott be van állítva (pl. a stáb kezelési joga, egy rang tiltása), az itt is
// érvényes legyen; erre jön:
//  • @everyone: nem léphet be (a szoba a csapaté);
//  • az adminisztrátori rangok (FőAdmin, Admin, Próbaidős Admin): beléphetnek, és kezelhetik a szobát (átnevezés, limit,
//    jogok, áthelyezés, némítás, törlés), mint az ideiglenes csapat-szobákat;
//  • a csapat tagjai: beléphetnek, beszélhetnek, közvetíthetnek.
// A kategóriából csak az adminisztrátori rangok és a csapattagok belépési engedélye jön át, másoké nem: különben egy, a
// kategóriában belépést kapó rang (pl. minden tag) bárkit beengedne, és a szoba nem lenne privát.
const { ChannelType, OverwriteType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const F = PermissionFlagsBits;

// A csapattagok joga a szobában.
const MEMBER_ALLOW = F.ViewChannel | F.Connect | F.Speak | F.Stream | F.UseVAD;
// Az adminisztrátori rangok joga a szobában: belépés + a szoba kezelése.
const STAFF_ALLOW = MEMBER_ALLOW
  | F.ManageChannels
  | F.ManageRoles
  | F.MoveMembers
  | F.MuteMembers
  | F.DeafenMembers;

const toBits = (value) => {
  if (value == null) return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value.bitfield === 'bigint') return value.bitfield;
  return PermissionsBitField.resolve(value);
};

// A szoba kategóriája, ha jogforrásként használható (létező kategória).
function resolveParent(guild, parentId) {
  if (!parentId) return null;
  const parent = guild.channels?.cache?.get?.(parentId) ?? null;
  return parent?.type === ChannelType.GuildCategory ? parent : null;
}

// Amit a bot megadhat vagy megtilthat egy csatorna-jogban. A Discord csak a bot saját jogait engedi kiosztani, a
// „Jogosultságok kezelése” (ManageRoles) jogot pedig csak Administrator joggal. Ismeretlen bot-tagnál nem szűrünk (a
// létrehozás hibájára a hívó az alapjogokkal próbálkozik újra).
function grantableBits(guild, parent) {
  const me = guild.members?.me;
  if (!me?.permissions) return PermissionsBitField.All;
  if (me.permissions.has(F.Administrator)) return PermissionsBitField.All;
  let bits = toBits(me.permissions);
  const inParent = parent?.permissionsFor?.(me);
  if (inParent) bits &= toBits(inParent);
  return bits & ~F.ManageRoles;
}

// Az adminisztrátori rangok közül azok, amelyek a szerveren léteznek (nem létező rangra a Discord elutasítaná a jogot).
function staffRolesIn(guild, staffRoleIds) {
  const everyoneId = guild.roles?.everyone?.id;
  return [...(staffRoleIds ?? [])].filter((id) => id && id !== everyoneId && guild.roles?.cache?.has?.(id));
}

// A szoba létrehozásához a jog-lista (`permissionOverwrites`).
// `inherit: false`: a kategória jogai és a stáb kezelési joga nélkül (tartalék, ha a teljes lista nem fogadható el); a stáb
// ilyenkor is beléphet.
function buildRoomOverwrites({ guild, parent = null, memberIds = [], staffRoleIds = [], inherit = true }) {
  const everyoneId = guild.roles.everyone.id;
  const staff = new Set(staffRolesIn(guild, staffRoleIds));
  const members = new Set(memberIds);
  const entries = new Map();

  if (inherit && parent?.permissionOverwrites?.cache) {
    for (const overwrite of parent.permissionOverwrites.cache.values()) {
      const type = Number(overwrite.type) === OverwriteType.Member ? OverwriteType.Member : OverwriteType.Role;
      let allow = toBits(overwrite.allow);
      const keepsConnect = type === OverwriteType.Role ? staff.has(overwrite.id) : members.has(overwrite.id);
      if (!keepsConnect) allow &= ~F.Connect;
      entries.set(overwrite.id, { id: overwrite.id, type, allow, deny: toBits(overwrite.deny) });
    }
  }

  const add = (id, type, allowBits, denyBits = 0n) => {
    const current = entries.get(id) ?? { id, type, allow: 0n, deny: 0n };
    current.allow = (current.allow | allowBits) & ~denyBits;
    current.deny = (current.deny & ~allowBits) | denyBits;
    entries.set(id, current);
  };
  add(everyoneId, OverwriteType.Role, 0n, F.Connect);
  for (const id of staff) add(id, OverwriteType.Role, inherit ? STAFF_ALLOW : MEMBER_ALLOW);
  for (const id of members) add(id, OverwriteType.Member, MEMBER_ALLOW);

  const grantable = inherit ? grantableBits(guild, parent) : PermissionsBitField.All;
  return [...entries.values()]
    .map((entry) => ({ ...entry, allow: entry.allow & grantable, deny: entry.deny & grantable }))
    .filter((entry) => entry.id === everyoneId || entry.allow !== 0n || entry.deny !== 0n);
}

// Egy jog-bitmező a `permissionOverwrites.edit()` alakjában: { ViewChannel: true, Connect: true, ... }.
function allowOptions(bits) {
  return Object.fromEntries(new PermissionsBitField(bits).toArray().map((name) => [name, true]));
}

// Az adminisztrátori rangok joga a már meglévő szobában: a hiányzó jogok (rangonként egy `edit` mezővel), hogy a régebben,
// stáb-jog nélkül nyílt szobák is kezelhetők legyenek.
function missingStaffGrants(room, guild, staffRoleIds) {
  const parent = resolveParent(guild, room?.parentId);
  const wanted = STAFF_ALLOW & grantableBits(guild, parent);
  const grants = [];
  for (const id of staffRolesIn(guild, staffRoleIds)) {
    const current = room?.permissionOverwrites?.cache?.get?.(id);
    const missing = wanted & ~toBits(current?.allow);
    if (missing !== 0n) grants.push({ id, options: allowOptions(missing) });
  }
  return grants;
}

// A kategória tag-szintű jogai (ezeket a tagkövetés nem törli a szobából, csak a kilépett csapattagokét).
function parentMemberOverwriteIds(guild, room) {
  const parent = resolveParent(guild, room?.parentId);
  const ids = new Set();
  for (const overwrite of parent?.permissionOverwrites?.cache?.values?.() ?? []) {
    if (Number(overwrite.type) === OverwriteType.Member) ids.add(overwrite.id);
  }
  return ids;
}

// Privát-e a szoba: az @everyone nem léphet be, és rang szerinti belépési engedélyt csak az adminisztrátori rangok kaptak.
function isRoomPrivate(room, guild, staffRoleIds) {
  const everyoneId = guild.roles.everyone.id;
  const cache = room?.permissionOverwrites?.cache;
  const everyone = cache?.get?.(everyoneId);
  if (!everyone?.deny || (toBits(everyone.deny) & F.Connect) === 0n) return false;
  const staff = new Set(staffRoleIds ?? []);
  for (const overwrite of cache.values()) {
    if (Number(overwrite.type) !== OverwriteType.Role || overwrite.id === everyoneId || staff.has(overwrite.id)) continue;
    if ((toBits(overwrite.allow) & F.Connect) !== 0n) return false;
  }
  return true;
}

module.exports = {
  MEMBER_ALLOW,
  STAFF_ALLOW,
  allowOptions,
  buildRoomOverwrites,
  grantableBits,
  isRoomPrivate,
  missingStaffGrants,
  parentMemberOverwriteIds,
  resolveParent,
  staffRolesIn,
};
