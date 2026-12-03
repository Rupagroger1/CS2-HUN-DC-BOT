// A VIP hangszobák kamu adatos próbája (2026-12-03): `node scripts/tempvoice-test/vip.js`
// A valódi TempVoiceManager fut, memóriás SQLite-on (az economy-test környezete), kamu Discord-szerverrel és virtuális órával.
// A data/ mappába nem ír. Ellenőrzi: a VIP-zárat, a jogokat, a vezérlőpult műveleteit, a tulajdonjogot és az újraindítást.
const path = require('node:path');
const H = require('../economy-test/harness.js');
const { ChannelType, Collection, OverwriteType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const GUILD_ID = '900000000000000001';
const VIP_ROLE = '900000000000000002';
const STAFF_ROLE = '900000000000000003';
const LOBBY_ID = '900000000000000010';
const CATEGORY_ID = '900000000000000011';
const BOT_ID = '900000000000000099';
let nextId = 900000000000001000n;
const newId = () => String((nextId += 1n));

function makeWorld() {
  const logs = [];
  const dms = [];
  const sent = [];
  const guild = { id: GUILD_ID, name: 'Kamu CS2', ownerId: '1', maximumBitrate: 96000 };
  guild.roles = { everyone: { id: GUILD_ID }, cache: new Collection() };
  const channels = new Collection();
  const members = new Collection();
  guild.channels = {
    cache: channels,
    fetch: async (id) => (id ? channels.get(id) ?? Promise.reject(Object.assign(new Error('Unknown Channel'), { code: 10003 })) : channels),
    async create(opts) {
      if (world.failCreateWithLists && (opts.permissionOverwrites ?? []).some((ow) => world.goneIds.includes(ow.id))) {
        throw Object.assign(new Error('Unknown Member'), { code: 10013 });
      }
      const channel = makeVoice({ id: newId(), name: opts.name, parentId: opts.parent ?? null, userLimit: opts.userLimit ?? 0 });
      if (opts.permissionOverwrites) channel.permissionOverwrites.setRaw(opts.permissionOverwrites);
      else channel.permissionOverwrites.setRaw(category.permissionOverwrites.list());
      world.created.push({ channel, opts });
      return channel;
    },
  };
  guild.members = {
    cache: members,
    me: null,
    fetch: async (id) => members.get(id) ?? Promise.reject(new Error('Unknown Member')),
  };

  function overwriteStore() {
    const cache = new Collection();
    const store = {
      cache,
      writes: 0,
      setRaw(list) {
        cache.clear();
        for (const ow of list) {
          cache.set(ow.id, { id: ow.id, type: ow.type, allow: new PermissionsBitField(ow.allow ?? 0n), deny: new PermissionsBitField(ow.deny ?? 0n) });
        }
      },
      async set(list) {
        if (world.failPermissionWrites) throw new Error('Missing Permissions');
        store.writes += 1;
        store.setRaw(list);
        return store;
      },
      list() {
        return [...cache.values()].map((ow) => ({ id: ow.id, type: ow.type, allow: ow.allow.bitfield, deny: ow.deny.bitfield }));
      },
    };
    return store;
  }

  function makeVoice({ id, name, parentId, userLimit = 0, type = ChannelType.GuildVoice }) {
    const channel = {
      id, name, parentId, userLimit, type, guild, guildId: GUILD_ID,
      permissionOverwrites: overwriteStore(),
      messages: { fetch: async (messageId) => world.messages.get(messageId) ?? Promise.reject(new Error('Unknown Message')) },
      get parent() { return parentId ? channels.get(parentId) : null; },
      get members() { return members.filter((m) => m.voice.channelId === id); },
      isVoiceBased: () => type === ChannelType.GuildVoice,
      async setName(value) { if (world.renameHangs) return new Promise(() => {}); channel.name = value; return channel; },
      async setUserLimit(value) { channel.userLimit = value; return channel; },
      async send(payload) {
        const message = { id: newId(), channelId: id, payload, async edit(next) { message.payload = next; message.edits += 1; return message; }, edits: 0 };
        world.messages.set(message.id, message);
        sent.push(message);
        return message;
      },
      async delete() { channels.delete(id); world.deleted.push(id); return channel; },
      permissionsFor(role) {
        const ow = channel.permissionOverwrites.cache.get(role.id) ?? category.permissionOverwrites.cache.get(role.id);
        return new PermissionsBitField(ow?.deny?.has(PermissionFlagsBits.Connect) ? 0n : PermissionFlagsBits.Connect);
      },
    };
    channels.set(id, channel);
    return channel;
  }

  const category = makeVoice({ id: CATEGORY_ID, name: 'VIP RÉSZLEG', parentId: null, type: ChannelType.GuildCategory });
  category.permissionOverwrites.setRaw([
    { id: GUILD_ID, type: OverwriteType.Role, allow: 0n, deny: PermissionFlagsBits.Connect },
    { id: VIP_ROLE, type: OverwriteType.Role, allow: PermissionFlagsBits.Connect | PermissionFlagsBits.ViewChannel, deny: 0n },
  ]);
  const lobby = makeVoice({ id: LOBBY_ID, name: '➕ | létrehozás', parentId: CATEGORY_ID });

  function member(name, { vip = false, staff = false, bot = false } = {}) {
    const id = newId();
    const roles = new Collection();
    if (vip) roles.set(VIP_ROLE, { id: VIP_ROLE });
    if (staff) roles.set(STAFF_ROLE, { id: STAFF_ROLE });
    const m = {
      id, guild, displayName: name, user: { id, bot, username: name, tag: name, displayAvatarURL: () => null },
      roles: { cache: roles, highest: { position: 1 } },
      permissions: { has: (flag) => staff && (flag === PermissionFlagsBits.ManageChannels) },
      voice: {
        channelId: null,
        get channel() { return channels.get(m.voice.channelId) ?? null; },
        async setChannel(ch) { const old = m.voice.channelId; m.voice.channelId = ch?.id ?? null; await world.voiceEvent(m, old, m.voice.channelId); return m; },
        async disconnect() { const old = m.voice.channelId; m.voice.channelId = null; world.disconnects.push(m.id); await world.voiceEvent(m, old, null); return m; },
      },
      async send(payload) { dms.push({ id, payload }); return {}; },
    };
    members.set(id, m);
    return m;
  }

  const client = {
    user: { id: BOT_ID },
    readyAt: new Date(),
    guilds: { cache: new Collection([[GUILD_ID, guild]]), fetch: async () => guild },
    channels: { cache: channels, fetch: async (id) => channels.get(id) ?? null },
    logManager: { log: async (category_, action, payload) => { logs.push({ category: category_, action, payload }); } },
  };
  guild.client = client;
  const botMember = member('bot', { bot: true });
  members.delete(botMember.id);
  guild.members.me = { id: BOT_ID };

  const world = {
    guild, client, lobby, category, logs, dms, sent, member, messages: new Map(), created: [], deleted: [], disconnects: [], goneIds: [],
    failCreateWithLists: false, failPermissionWrites: false, renameHangs: false, manager: null,
    async voiceEvent(m, oldId, newIdValue) {
      if (!world.manager) return;
      const state = (cid) => ({ channelId: cid, channel: cid ? channels.get(cid) ?? null : null, member: m });
      await world.manager.handleVoiceStateUpdate(state(oldId), state(newIdValue));
    },
    async join(m, channelId) {
      const old = m.voice.channelId;
      m.voice.channelId = channelId;
      await world.voiceEvent(m, old, channelId);
    },
  };
  return world;
}

// Interakciók: gomb, felhasználó-választó, lista-választó, modális ablak.
function interaction(world, user, customId, extra = {}) {
  const calls = { replies: [], updates: [], modals: [], edits: [], followUps: [] };
  const it = {
    customId, user: { id: user.id }, client: world.client, calls, deferred: false, replied: false,
    message: extra.message ?? null,
    inGuild: () => true,
    isFromMessage: () => Boolean(extra.message),
    async reply(p) { it.replied = true; calls.replies.push(p); return {}; },
    async followUp(p) { calls.followUps.push(p); return {}; },
    async update(p) { it.replied = true; calls.updates.push(p); return {}; },
    async deferUpdate() { it.deferred = true; return {}; },
    async deferReply() { it.deferred = true; return {}; },
    async editReply(p) { calls.edits.push(p); if (extra.message) extra.message.payload = p; return {}; },
    async showModal(m) { calls.modals.push(m); return {}; },
    users: extra.users ? new Collection(extra.users.map((u) => [u.id, u.user])) : undefined,
    values: extra.values,
    fields: extra.value !== undefined ? { getTextInputValue: () => extra.value } : undefined,
  };
  return it;
}

const textOf = (payload) => JSON.stringify(payload?.components?.map((c) => c.toJSON?.() ?? c) ?? payload);
const lastText = (calls) => {
  const all = [...calls.replies, ...calls.updates, ...calls.followUps];
  return all.length ? String(all.at(-1).content ?? '') : '';
};

(async () => {
  const env = await H.boot();
  const say = env.print;
  let ok = 0;
  let bad = 0;
  const check = (name, cond, info = '') => {
    if (cond) ok += 1; else bad += 1;
    say(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  -> ${typeof info === 'string' ? info : JSON.stringify(info)}`}`);
  };
  const TempVoiceManager = require(H.src('tempVoiceManager.js'));
  const scratch = path.join(__dirname, '.nincs');
  const makeManager = (world) => {
    const manager = new TempVoiceManager(world.client, {
      vipRoleIds: [VIP_ROLE],
      storagePath: path.join(scratch, 'a.json'),
      fixedConfigPath: path.join(scratch, 'b.json'),
      ownerPrefsPath: path.join(scratch, 'c.json'),
      emptyChannelCleanupDelayMs: 1000,
      roomsSaveDelayMs: 0,
    });
    manager.setConfig({ lobbyChannelId: LOBBY_ID, guildId: GUILD_ID, categoryId: CATEGORY_ID, namePrefix: 'VIP', userLimit: 5, cooldownMs: 0, lobbyTimeoutMs: 0, allowCustomization: true });
    manager.emitWarn = (msg) => world.warns.push(msg);
    manager.emitDebug = () => {};
    world.warns = world.warns ?? [];
    world.manager = manager;
    return manager;
  };
  const room = (m, world) => [...m.rooms.values()].find((r) => world.guild.channels.cache.has(r.channelId));
  const ow = (channel, id) => channel.permissionOverwrites.cache.get(id);
  const denies = (channel, id, flag) => Boolean(ow(channel, id)?.deny?.has(flag));
  const allows = (channel, id, flag) => Boolean(ow(channel, id)?.allow?.has(flag));

  const world = makeWorld();
  const manager = makeManager(world);

  // --- 1. A VIP-zár ---
  const outsider = world.member('Kívülálló');
  await world.join(outsider, LOBBY_ID);
  check('V1 VIP-rang nélkül nem nyílik szoba, a bot kiteszi a lobbiból', world.created.length === 0 && outsider.voice.channelId === null
    && world.disconnects.includes(outsider.id), { created: world.created.length, ch: outsider.voice.channelId });
  check('V2 privátban megtudja, miért (/tamogatas)', world.dms.some((d) => d.id === outsider.id && /VIP szoba a támogatóké/.test(String(d.payload)) && /tamogatas/.test(String(d.payload))));
  check('V3 a naplóba bekerül (temp_voice_denied)', world.logs.some((l) => l.action === 'temp_voice_denied' && l.payload.userId === outsider.id));
  await world.join(outsider, LOBBY_ID);
  check('V4 újrapróbálkozásnál nem kap újabb DM-et (10 perc)', world.dms.filter((d) => d.id === outsider.id).length === 1);

  const staff = world.member('Admin', { staff: true });
  await world.join(staff, LOBBY_ID);
  check('V5 admin VIP-rang nélkül is nyithat szobát', world.created.length === 1 && staff.voice.channelId === world.created[0].channel.id);
  await staff.voice.disconnect();
  await env.advance(2000);

  // --- 2. Szoba nyitása VIP-ként ---
  const owner = world.member('Vipes', { vip: true });
  const createdBefore = world.created.length;
  await world.join(owner, LOBBY_ID);
  const first = world.created[createdBefore]?.channel;
  check('S1 VIP tag szobát kap, és átkerül bele', first && owner.voice.channelId === first.id && first.name === 'VIP 1', first?.name);
  check('S2 a szoba jogai: a kategóriáé + a tulajdonos + a bot (egyetlen írással a létrehozáskor)',
    first && allows(first, VIP_ROLE, PermissionFlagsBits.Connect) && denies(first, GUILD_ID, PermissionFlagsBits.Connect)
    && allows(first, owner.id, PermissionFlagsBits.Connect) && allows(first, BOT_ID, PermissionFlagsBits.ViewChannel));
  const panel = world.sent.find((m) => m.channelId === first?.id);
  check('S3 kimegy az új vezérlőpult (gombokkal, a tulajdonost megemlítve)', panel && /VIP szoba/.test(textOf(panel.payload)) && /tv:b:lock/.test(textOf(panel.payload))
    && panel.payload.allowedMentions.users.includes(owner.id));

  // --- 3. Vezérlőpult ---
  const press = async (who, action, extra = {}) => {
    const it = interaction(world, who, `tv:b:${action}:${first.id}`, { message: panel, ...extra });
    await manager.handleControlInteraction(it);
    return it;
  };
  const stranger = world.member('Idegen VIP', { vip: true });
  let it = await press(stranger, 'lock');
  check('P1 más (nem tulajdonos) nem kezelheti', /csak a szoba tulajdonosa/.test(lastText(it.calls)) && !room(manager, world).locked);

  it = await press(owner, 'lock');
  check('P2 Bezárás: az @everyone és a VIP-rang sem léphet be, a tulajdonos igen; a panel frissül',
    room(manager, world).locked && denies(first, GUILD_ID, PermissionFlagsBits.Connect) && denies(first, VIP_ROLE, PermissionFlagsBits.Connect)
    && allows(first, owner.id, PermissionFlagsBits.Connect) && /tv:b:unlock/.test(textOf(it.calls.edits.at(-1))));

  it = await press(owner, 'hide');
  check('P3 Elrejtés: a VIP-rang sem látja', room(manager, world).hidden && denies(first, VIP_ROLE, PermissionFlagsBits.ViewChannel));

  const friend = world.member('Barát (nem VIP)');
  it = interaction(world, owner, `tv:u:permit:${first.id}`, { users: [friend] });
  await manager.handleControlInteraction(it);
  check('P4 Beengedés: a nem VIP barát zárt, rejtett szobába is beléphet', room(manager, world).permitted.includes(friend.id)
    && allows(first, friend.id, PermissionFlagsBits.Connect) && allows(first, friend.id, PermissionFlagsBits.ViewChannel), lastText(it.calls));

  const troll = world.member('Rendetlen', { vip: true });
  await world.join(troll, first.id);
  it = interaction(world, owner, `tv:u:reject:${first.id}`, { users: [troll, staff] });
  await manager.handleControlInteraction(it);
  check('P5 Kitiltás: a bent lévőt a bot kiteszi, admint nem lehet kitiltani', room(manager, world).rejected.includes(troll.id)
    && !room(manager, world).rejected.includes(staff.id) && troll.voice.channelId === null && denies(first, troll.id, PermissionFlagsBits.Connect));

  const guest = world.member('Vendég', { vip: true });
  await world.join(guest, first.id);
  it = interaction(world, owner, `tv:u:kick:${first.id}`, { users: [guest] });
  await manager.handleControlInteraction(it);
  check('P6 Kirúgás: kikerül, de nem kerül a tiltólistára', guest.voice.channelId === null && !room(manager, world).rejected.includes(guest.id));

  it = interaction(world, owner, `tv:u:transfer:${first.id}`, { users: [friend] });
  await world.join(friend, first.id);
  await manager.handleControlInteraction(it);
  check('P7 Átadás nem VIP-nek nem lehetséges', room(manager, world).ownerId === owner.id && /csak VIP-rangú/.test(lastText(it.calls)), lastText(it.calls));

  it = interaction(world, owner, `tv:s:undo:${first.id}`, { values: [`r:${troll.id}`] });
  await manager.handleControlInteraction(it);
  check('P8 Lista szerkesztése: a kitiltás feloldható', !room(manager, world).rejected.includes(troll.id) && !ow(first, troll.id));

  it = interaction(world, owner, `tv:m:rename:${first.id}`, { message: panel, value: 'Esti meccs' });
  await manager.handleControlInteraction(it);
  check('P9 Átnevezés', first.name === 'Esti meccs' && room(manager, world).customName);
  it = interaction(world, owner, `tv:m:rename:${first.id}`, { message: panel, value: 'discord.gg/valami' });
  await manager.handleControlInteraction(it);
  check('P10 linkes név elutasítva', first.name === 'Esti meccs' && /link/.test(lastText(it.calls)), lastText(it.calls));
  it = interaction(world, owner, `tv:m:rename:${first.id}`, { message: panel, value: 'VIP 7' });
  await manager.handleControlInteraction(it);
  check('P11 a számozott nevek fenntartva', first.name === 'Esti meccs' && /fenntartva/.test(lastText(it.calls)));
  world.renameHangs = true;
  it = interaction(world, owner, `tv:m:rename:${first.id}`, { message: panel, value: 'Lassú név' });
  const pending = manager.handleControlInteraction(it);
  await env.advance(5000);
  await pending;
  world.renameHangs = false;
  check('P12 a Discord átnevezési korlátjánál a válasz nem akad el (magyarázat)', /10 percenként/.test(lastText(it.calls)), lastText(it.calls));

  it = interaction(world, owner, `tv:m:limit:${first.id}`, { message: panel, value: '3' });
  await manager.handleControlInteraction(it);
  check('P13 Létszám', first.userLimit === 3 && room(manager, world).userLimit === 3);
  it = interaction(world, owner, `tv:m:limit:${first.id}`, { message: panel, value: '150' });
  await manager.handleControlInteraction(it);
  check('P14 hibás létszám elutasítva', first.userLimit === 3 && /0 és 99/.test(lastText(it.calls)));

  world.failPermissionWrites = true;
  it = await press(owner, 'unlock');
  world.failPermissionWrites = false;
  check('P15 Discord-hibánál az állapot nem vált át (és szól)', room(manager, world).locked && /Nem sikerült/.test(lastText(it.calls)));

  it = interaction(world, owner, `tv:settings:${first.id}`, { values: ['lock'] });
  const panelsBefore = world.sent.length;
  await manager.handleControlInteraction(it);
  check('P16 a régi (lenyíló menüs) panel: elavult, új panel megy ki', /elavult/.test(lastText(it.calls)) && world.sent.length === panelsBefore + 1);

  // --- 4. Mentett beállítások ---
  const prefs = manager.getOwnerPrefs(owner.id);
  check('B1 a beállítások mentve (új formátum)', prefs?.version === 2 && prefs.locked && prefs.hidden && prefs.name === 'Esti meccs'
    && prefs.userLimit === 3 && prefs.permitted.includes(friend.id), prefs);

  // --- 5. Tulajdonos távozása és VIP elvesztése ---
  const vip2 = world.member('Másik VIP', { vip: true });
  await world.join(vip2, first.id);
  await owner.voice.disconnect();
  await env.advance(10);
  check('T1 a tulajdonos kilépett: a bent lévő VIP lett a tulajdonos (a nem VIP barát nem)', room(manager, world)?.ownerId === vip2.id
    && allows(first, vip2.id, PermissionFlagsBits.Connect) && !ow(first, owner.id), room(manager, world)?.ownerId);
  check('T2 a szobában értesítés az új tulajdonosról', world.sent.some((m) => m.channelId === first.id && /lett a szoba tulajdonosa/.test(String(m.payload.content))));

  await world.join(owner, first.id);
  const oldRoles = new Collection(vip2.roles.cache);
  vip2.roles.cache.delete(VIP_ROLE);
  await manager.handleMemberUpdate({ ...vip2, roles: { cache: oldRoles } }, vip2);
  check('T3 lejárt VIP: a szoba a bent lévő másik VIP-é lesz', room(manager, world)?.ownerId === owner.id);
  it = await press(vip2, 'unlock');
  check('T4 lejárt VIP nem kezelheti a szobát', /csak a szoba tulajdonosa/.test(lastText(it.calls)));

  // --- 6. Újraindítás ---
  await manager.flushRooms();
  await env.advance(10);
  const restarted = makeManager(world);
  await restarted.restoreRooms();
  check('R1 újraindítás után az átnevezett szoba is ismert, a tulajdonossal', restarted.isManagedChannel(first)
    && restarted.getChannelOwner(first.id) === owner.id && restarted.rooms.get(first.id)?.locked === true);
  it = interaction(world, owner, `tv:b:unhide:${first.id}`, { message: panel });
  await restarted.handleControlInteraction(it);
  check('R2 újraindítás után is kezelhető a panelről', restarted.rooms.get(first.id)?.hidden === false && !denies(first, VIP_ROLE, PermissionFlagsBits.ViewChannel));

  for (const m of [owner, friend, vip2]) if (m.voice.channelId) await m.voice.disconnect();
  await env.advance(2000);
  check('R3 a kiürült szoba törlődik, és kikerül a nyilvántartásból', world.deleted.includes(first.id) && !restarted.rooms.has(first.id));

  // --- 7. Új szoba a mentett beállításokkal; kilépett tag a listán ---
  world.goneIds = [friend.id];
  world.failCreateWithLists = true;
  const before = world.created.length;
  await world.join(owner, LOBBY_ID);
  const second = world.created[before]?.channel;
  check('N1 a következő szoba a mentett névvel, létszámmal, zárva nyílik', second && second.name === 'Esti meccs' && second.userLimit === 3
    && denies(second, VIP_ROLE, PermissionFlagsBits.Connect), second?.name);
  check('N2 ha egy listán lévő tag miatt a létrehozás hibás, listák nélkül újrapróbálja', second && !ow(second, friend.id)
    && world.warns.some((w) => /listák nélkül/.test(w)));
  world.failCreateWithLists = false;

  // --- 8. Régi formátumú beállítás átalakítása ---
  const vip = require(H.src('tempVoiceVip.js'));
  const legacy = vip.normalizePrefs({
    name: 'Régi', userLimit: 4,
    overwrites: [
      { id: GUILD_ID, type: 0, connect: 'deny', view: 'inherit' },
      { id: '111111111111111111', type: 1, connect: 'allow' },
      { id: '222222222222222222', type: 1, connect: 'deny' },
      { id: '333333333333333333', type: 0, connect: 'allow' },
    ],
  }, { ownerId: owner.id, everyoneId: GUILD_ID });
  check('L1 a régi mentett beállítás átalakul (zárás, beengedés, tiltás; rang nem)', legacy.locked && !legacy.hidden
    && legacy.permitted.join() === '111111111111111111' && legacy.rejected.join() === '222222222222222222' && legacy.userLimit === 4, legacy);

  // --- 9. Nem VIP lobbi viselkedése változatlan ---
  check('X1 nem VIP lobbi: nincs VIP-zár (a beállítás szerint)', manager.isVipConfig({ allowCustomization: false }) === false);
  check('X2 nem volt kezeletlen hiba', env.unhandled.length === 0 && env.clock.errors.length === 0, [...env.unhandled, ...env.clock.errors.map(String)]);

  say(`\n${ok}/${ok + bad} rendben`);
  process.exit(bad ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
