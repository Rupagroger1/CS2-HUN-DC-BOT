// A gombos csapatkereső (services/lfgPanels.js) próbája a valódi LfgManagerrel és a valódi TempVoiceManagerrel: be- és
// kikapcsolás, a kártyák a szobák alján, a kereséssel nyíló hangszoba, „Csak hangszoba kell”, a szoba gazdájának vezérlőpultja.
// Futtatás: node scripts/lfg-test/buttons.js (a csapatkereső próbakörnyezetében: ideiglenes SQLite).
const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, Collection, PermissionFlagsBits: F, PermissionsBitField } = require('discord.js');
const { Session, boot, cleanup, src } = require('./harness.js');

const results = [];
function check(name, condition, detail = '') {
  results.push(Boolean(condition));
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const MEMBER_ROLE = '6000000000000000001';

async function setup() {
  const env = await boot();
  const { world, manager } = env;
  const { getJsonState, setJsonState } = require(src('database.js'));
  const TempVoiceManager = require(src('tempVoiceManager.js'));
  const { LfgPanels, buildPanel } = require(src('services/lfgPanels.js'));
  world.addRole('Tag', { id: MEMBER_ROLE });

  // Módonként saját kategória (a tagrang külön belépést kap), benne a keresések szobája és a ➕ szoba.
  const rush = world.addTextChannel({ name: 'roham-kereso' });
  await setJsonState(`lfg_config:${world.guild.id}`, { channels: { rush: rush.id }, modeRoles: { rush: world.addRole('Roham').id } });
  await manager.getConfig?.(world.guild.id);
  const text = { ...env.channels, rush };
  const lobbies = {};
  const nowhere = path.join(__dirname, '.nincs');
  const makeVoice = () => {
    const voice = new TempVoiceManager(world.client, {
      storagePath: path.join(nowhere, 'a.json'), fixedConfigPath: path.join(nowhere, 'b.json'), ownerPrefsPath: path.join(nowhere, 'c.json'),
      emptyChannelCleanupDelayMs: 250, roomsSaveDelayMs: 0,
    });
    voice.emitWarn = (message) => env.warns.push(message);
    voice.emitDebug = () => {};
    for (const [mode, lobby] of Object.entries(lobbies)) {
      voice.setConfig({ lobbyChannelId: lobby.id, guildId: world.guild.id, categoryId: lobby.parentId, namePrefix: 'Csapat', userLimit: { szarnyseged: 2, rush: 3 }[mode] ?? 5, cooldownMs: 0, lobbyTimeoutMs: 0 });
    }
    world.client.tempVoiceManager = voice;
    env.voice = voice;
    return voice;
  };
  env.warns = [];
  for (const [mode, channel] of Object.entries(text)) {
    const category = world.addCategory({ name: mode, overwrites: [
      { id: world.guild.id, type: 0, deny: F.ViewChannel },
      { id: MEMBER_ROLE, type: 0, allow: F.ViewChannel | F.Connect },
    ] });
    channel.parentId = category.id;
    lobbies[mode] = world.addVoiceChannel({ name: '➕ | létrehozás', parentId: category.id });
    lobbies[mode].isVoiceBased = () => true;
    await lobbies[mode].permissionOverwrites.set([
      { id: world.guild.id, type: 0, allow: 0n, deny: F.ViewChannel },
      { id: MEMBER_ROLE, type: 0, allow: F.ViewChannel | F.Connect, deny: F.Speak },
    ]);
  }
  makeVoice();

  // A Discordhoz hasonlóan: a kategóriában nyíló szoba a kategória jogaival jön létre.
  const create = world.guild.channels.create;
  world.guild.channels.create = async (options) => {
    const room = await create(options);
    if (!options.permissionOverwrites) {
      for (const [id, item] of world.guild.channels.cache.get(options.parent)?.permissionOverwrites?.cache ?? []) room.permissionOverwrites.cache.set(id, item);
    }
    room.setUserLimit = async (limit) => { room.userLimit = limit; return room; };
    return room;
  };
  // A hangállapot-esemény a szobakezelőhöz is eljut (az index.js köti be).
  const move = world.moveToVoice.bind(world);
  world.moveToVoice = (member, channel) => {
    const before = member.voice.channel;
    move(member, channel);
    member.voice.disconnect = async () => { world.moveToVoice(member, null); };
    env.voice.handleVoiceStateUpdate(
      { channelId: before?.id ?? null, channel: before ?? null, member, guild: world.guild },
      { channelId: channel?.id ?? null, channel: channel ?? null, member, guild: world.guild },
    ).catch((error) => env.warns.push(String(error)));
  };
  world.client.on('channelDelete', (channel) => { env.voice.handleChannelDelete(channel).catch(() => {}); });

  manager.panels = new LfgPanels(manager, { quietMs: { few: 40, some: 10 }, minGapMs: 0 });
  await manager.panels.init(world.guild);
  const make = (name, options) => {
    const session = new Session(env, world.addMember(name, options));
    return session;
  };
  const panelOf = (mode) => [...text[mode].messages.cache.values()].filter((m) => !m.deleted && m.controls().some((c) => c.customId?.startsWith('lfg2:seek')));
  const adOf = (mode) => [...text[mode].messages.cache.values()].filter((m) => !m.deleted && m.controls().some((c) => c.label === 'Csatlakozom')).at(-1);
  const rooms = (mode) => [...world.guild.channels.cache.values()].filter((c) => c.type === ChannelType.GuildVoice && c.parentId === text[mode].parentId && c.id !== lobbies[mode].id);
  return { env, world, manager, text, lobbies, make, panelOf, adOf, rooms, makeVoice, getJsonState, setJsonState, LfgPanels, buildPanel };
}

// A Discord szabálya szerint: beléphet-e a tag (a @everyone, a rangok, végül a tag saját joga dönt).
function canConnect(world, room, member, roles = [MEMBER_ROLE]) {
  const cache = room.permissionOverwrites.cache;
  const need = F.ViewChannel | F.Connect;
  let bits = PermissionsBitField.All & ~F.Administrator;
  const apply = (allow, deny) => { bits = (bits & ~deny) | allow; };
  const everyone = cache.get(world.guild.id);
  if (everyone) apply(everyone.allow.bitfield, everyone.deny.bitfield);
  const list = roles.map((id) => cache.get(id)).filter(Boolean);
  apply(list.reduce((sum, item) => sum | item.allow.bitfield, 0n), list.reduce((sum, item) => sum | item.deny.bitfield, 0n));
  const own = cache.get(member.id);
  if (own) apply(own.allow.bitfield, own.deny.bitfield);
  return (bits & need) === need;
}

(async () => {
  const t = await setup();
  const { env, world, manager, text, lobbies, make, panelOf, adOf, rooms, buildPanel } = t;
  const MODES = ['premier', 'versengo', 'szarnyseged', 'rush', 'faceit'];
  const linkOf = (message, label) => message.controls().find((c) => c.label === label)?.url ?? null;
  const search = async (session, mode, values = {}) => {
    await session.click('Társat keresek', panelOf(mode)[0]);
    await session.submitModal({ wanted: ['1'], ...values });
  };

  // --- 1. Bekapcsolás ---
  const originals = Object.fromEntries(MODES.map((mode) => [mode, JSON.stringify([...lobbies[mode].permissionOverwrites.cache.values()].map((o) => [o.id, o.type, String(o.allow.bitfield), String(o.deny.bitfield)]))]));
  let outcome = await manager.panels.setEnabled(world.guild, true);
  check('K1 bekapcsolás mind az öt módra', outcome.ok && outcome.report.length === 5, JSON.stringify(outcome.report));
  check('K2 minden szobában egy kártya van, két gombbal', MODES.every((mode) => panelOf(mode).length === 1 && panelOf(mode)[0].controls().length === 2));
  const visitor = make('Látogató', { roleIds: [MEMBER_ROLE] });
  check('K3 a ➕ szobákat a tagok nem látják', MODES.every((mode) => !canConnect(world, lobbies[mode], visitor.member)));
  check('K4 a bot látja a ➕ szobákat', MODES.every((mode) => lobbies[mode].permissionOverwrites.cache.get('BOT')?.allow.has(F.ViewChannel)));
  check('K2b minden kártyán a mód saját mozgó bannere van, a fájlja megvan', MODES.every((mode) => {
    const { components, files } = buildPanel(mode);
    return JSON.stringify(components[0].toJSON()).includes(`attachment://${files[0].name}`) && files[0].attachment.endsWith(`panel-${mode}.gif`) && fs.existsSync(files[0].attachment);
  }));
  await manager.panels.setEnabled(world.guild, true);
  check('K5 ismételt bekapcsolás: továbbra is egy kártya', MODES.every((mode) => panelOf(mode).length === 1));

  // --- 2. A kártya a szoba alján ---
  const say = (mode, content = 'szia') => text[mode].send(content).then((message) => {
    message.author = visitor.user;
    message.guildId = world.guild.id; message.channelId = text[mode].id;
    manager.panels.handleMessage(message);
  });
  const lastIsPanel = (mode) => [...text[mode].messages.cache.values()].filter((m) => !m.deleted).at(-1) === panelOf(mode)[0];
  await say('faceit');
  check('A1 beszélgetés közben a kártya nem ugrik azonnal', !lastIsPanel('faceit'));
  await sleep(90);
  check('A2 a szünetben alulra kerül, a régi törlődik', lastIsPanel('faceit') && panelOf('faceit').length === 1);
  const posted = panelOf('faceit')[0].id;
  await sleep(90);
  check('A3 magától nem kerül ki újra', panelOf('faceit')[0].id === posted);
  const stray = panelOf('faceit')[0];
  await stray.delete();
  manager.panels.handleMessageDelete({ id: stray.id, guildId: world.guild.id });
  await sleep(60);
  check('A4 a kézzel törölt kártya visszakerül', panelOf('faceit').length === 1);

  // --- 3. Keresés: rögtön nyílik a hangszoba ---
  const owner = make('Kereső', { roleIds: [MEMBER_ROLE] });
  await search(owner, 'premier', { wanted: ['2'] });
  let ad = adOf('premier');
  let [room] = rooms('premier');
  check('S1 a kereséssel egy hangszoba nyílik (Csapat 1, 5 fő)', rooms('premier').length === 1 && room.name === 'Csapat 1' && room.userLimit === 5, owner.view?.text());
  check('S2 a szobába a tagok beléphetnek', canConnect(world, room, visitor.member));
  check('S3 a hirdetés a szobára mutat', ad && ad.text().includes(room.id) , ad?.text());
  check('S4 a kereső privát üzenetében ott a belépő gomb', linkOf(owner.view, 'Belépés a hangszobába')?.endsWith(room.id));
  check('S5 a hirdetésen is van belépő gomb', linkOf(ad, 'Belépés a hangszobába')?.endsWith(room.id), JSON.stringify(ad.controls().map((c) => c.label)));
  const roomPanel = () => [...room.messages.cache.values()].filter((m) => !m.deleted && m.controls().some((c) => c.customId?.startsWith('tv:'))).at(-1);
  check('S6 a szoba csevegőjében vezérlőpult van, átnevezés nélkül', roomPanel()?.controls().map((c) => c.label).join() === 'Lezárás,Meghívás,Kirúgás,Létszám', roomPanel()?.controls().map((c) => c.label).join());
  world.advance(50 * 1000); await env.voice.runBackgroundSweep();
  check('S7 50 másodperc után az üres szoba még megvan', rooms('premier').length === 1);
  world.advance(15 * 1000); await manager.sweep(); await env.voice.runBackgroundSweep(); await sleep(30);
  check('S8 1 perc után az üres szoba törlődik, a hirdetés marad (belépő gomb nélkül)', rooms('premier').length === 0 && adOf('premier') === ad && !linkOf(ad, 'Belépés a hangszobába'), ad.text());
  const early = make('Korai', { roleIds: [MEMBER_ROLE] });
  await early.click('Csatlakozom', ad);
  [room] = rooms('premier');
  check('S9 jelentkezéskor új szoba nyílik, és a jelentkező linket kap', rooms('premier').length === 1 && linkOf(early.view, 'Belépés a hangszobába')?.endsWith(room.id) && linkOf(ad, 'Belépés a hangszobába')?.endsWith(room.id), early.view?.text());
  await early.click('Kilépek', ad);
  world.advance(65 * 1000); await env.voice.runBackgroundSweep(); await sleep(30);
  await owner.click('Kezelés', ad);
  await owner.click('Hangszoba nyitása');
  [room] = rooms('premier');
  check('S10 a kereső a Kezelésből is nyithat újat', rooms('premier').length === 1, owner.view?.text());
  world.moveToVoice(owner.member, room);
  world.advance(5 * 60 * 1000); await env.voice.runBackgroundSweep();
  check('S11 amíg bent van valaki, a szoba marad', rooms('premier').length === 1);
  world.moveToVoice(owner.member, null); await sleep(330);
  check('S12 kiürüléskor azonnal törlődik, a hirdetés marad', rooms('premier').length === 0 && adOf('premier') === ad);
  await owner.click('Kezelés', ad);
  await owner.click('Hangszoba nyitása');
  [room] = rooms('premier');
  world.moveToVoice(owner.member, room);
  world.moveToVoice(visitor.member, room);
  world.moveToVoice(owner.member, null); await sleep(330);
  check('S13 amíg a nyitott keresés szobájában ül valaki, a szoba marad', rooms('premier').length === 1);
  world.moveToVoice(visitor.member, null); await sleep(330);
  check('S14 az utolsó kilépésekor törlődik', rooms('premier').length === 0);
  await owner.click('Kezelés', ad);
  await owner.click('Hangszoba nyitása');
  [room] = rooms('premier');

  // --- 4. A gazda vezérlőpultja ---
  const press = async (who, action, extra = {}) => {
    const interaction = world.fakeComponent(who.user, roomPanel(), { kind: 'button', customId: `tv:${extra.kind ?? 'b'}:${action}:${room.id}` });
    interaction.users = new Collection((extra.users ?? []).map((m) => [m.id, m.user]));
    if (extra.value !== undefined) { interaction.fields = { getTextInputValue: () => extra.value }; interaction.isFromMessage = () => true; }
    if (extra.values) interaction.values = extra.values;
    // A választó és az űrlap saját privát üzeneten van.
    if (extra.kind === 'u' || extra.kind === 's') interaction.update = async (payload) => { interaction.replied = true; interaction.record('update', payload); };
    await env.voice.handleControlInteraction(interaction);
    await sleep(5);
    return JSON.stringify(interaction.responses);
  };
  check('V1 más nem kezelheti', /Ezt csak a szoba/.test(await press(visitor, 'lock')) && canConnect(world, room, visitor.member));
  check('V2 a gazda sem nevezheti át (hamisított gombbal sem)', /nem érhető el/.test(await press(owner, 'rename')) && /nem érhető el/.test(await press(owner, 'rename', { kind: 'm', value: 'Más név' })) && room.name === 'Csapat 1');
  world.moveToVoice(owner.member, room);
  const friend = make('Barát', { roleIds: [MEMBER_ROLE] });
  world.moveToVoice(friend.member, room);
  // Az adminrangok a kategóriában nem kapnak külön belépési jogot (a rejtett @everyone miatt a jogot a zárásnak kell megadnia).
  const { ADMIN_ROLE_IDS } = require(src('services/commandAccess.js'));
  for (const id of ADMIN_ROLE_IDS) if (!world.guild.roles.cache.has(id)) world.addRole('Admin', { id });
  do await sleep(60); while (manager.roomRefreshTimers.size || manager.postLocks.size);
  const seated = await manager.getPost(manager.openOwners.get(owner.member.id));
  check('V2b a szobába belépő barát a hirdetésre is felkerül', seated?.meta.mates.map((mate) => mate.name).join() === 'Barát' && ad.text().includes(friend.member.id), JSON.stringify(seated?.meta.mates));
  await press(owner, 'lock');
  check('V3a lezárva minden adminrang beléphet (betelt szobába is), és kezelheti', ADMIN_ROLE_IDS.size === 3 && [...ADMIN_ROLE_IDS].every((id) => {
    const allow = room.permissionOverwrites.cache.get(id)?.allow?.bitfield ?? 0n;
    const wanted = F.Connect | F.MoveMembers | F.MuteMembers | F.DeafenMembers | F.ManageChannels;
    return canConnect(world, room, { id: 'admin' }, [MEMBER_ROLE, id]) && (allow & wanted) === wanted;
  }));
  check('V3 lezárva idegen nem léphet be', !canConnect(world, room, visitor.member));
  check('V4 a gazda, és aki már bent volt, visszajöhet', canConnect(world, room, owner.member) && canConnect(world, room, friend.member));
  check('V5 a pulton Megnyitás gomb van', roomPanel().controls().some((c) => c.label === 'Megnyitás'));

  const joiner = make('Jelentkező', { roleIds: [MEMBER_ROLE] });
  await joiner.click('Csatlakozom', ad);
  check('V6 a jelentkező a zárt szobába is beléphet, és linket kap', canConnect(world, room, joiner.member) && linkOf(joiner.view, 'Belépés a hangszobába')?.endsWith(room.id), joiner.view?.text());
  await joiner.click('Kilépek', ad);
  check('V7 ha kilép a keresésből, a belépési joga megszűnik', !canConnect(world, room, joiner.member));

  await press(owner, 'permit', { kind: 'u', users: [visitor.member] });
  const invite = [...room.messages.cache.values()].at(-1);
  check('V8 a meghívott beléphet, és értesítést kap', canConnect(world, room, visitor.member) && [...room.messages.cache.values()].some((m) => m.text().includes('meghívott ebbe')), invite?.text?.());
  world.moveToVoice(visitor.member, room);
  await press(owner, 'reject', { kind: 'u', users: [visitor.member] });
  check('V9 a kirúgott kikerül, és nem jöhet vissza', visitor.member.voice.channelId === null && !canConnect(world, room, visitor.member));
  await press(owner, 'unlock');
  check('V9a megnyitás után a szoba jogai közt nem marad külön adminjog', [...ADMIN_ROLE_IDS].every((id) => !room.permissionOverwrites.cache.has(id)));
  check('V10 megnyitás után a kirúgott továbbra sem, más igen', !canConnect(world, room, visitor.member) && canConnect(world, room, joiner.member));
  await visitor.click('Csatlakozom', ad);
  check('V11 a kirúgott a keresésre sem jelentkezhet', /kirúgott/.test(visitor.view.text()), visitor.view.text());
  await press(owner, 'undo', { kind: 's', values: [`r:${visitor.member.id}`] });
  check('V12 a listáról levéve újra beléphet', canConnect(world, room, visitor.member));
  await press(owner, 'limit', { kind: 'm', value: '4' });
  check('V13 létszám', room.userLimit === 4);
  world.permissionFailure = new Error('Missing Permissions');
  const failed = await press(owner, 'lock');
  world.permissionFailure = null;
  check('V14 Discord-hibánál érthető üzenet, a szoba nyitva marad', /Nem sikerült/.test(failed) && env.voice.rooms.get(room.id).locked === false, failed);
  env.warns.length = 0;
  await press(owner, 'limit', { kind: 'm', value: '5' });

  // --- 5. Betelés és kiürülés ---
  world.advance(3 * 60 * 1000);
  const second = make('Második', { roleIds: [MEMBER_ROLE] });
  const hall = world.addVoiceChannel({ name: 'Társalgó' });
  world.moveToVoice(second.member, hall);
  await second.click('Csatlakozom', ad);
  check('B1 aki hangszobában ül, azt a bot átrakja', second.member.voice.channelId === room.id);
  await joiner.click('Csatlakozom', ad);
  if (/megerősít|mégis|biztos/i.test(joiner.view.text())) await joiner.click((c) => c.kind === 'button');
  check('B2 betelt: ugyanaz a szoba marad, új nem nyílik', rooms('premier').length === 1 && rooms('premier')[0].id === room.id && /összeállt|kész/i.test(ad.text()), ad.text());
  for (const member of [owner.member, friend.member, second.member]) world.moveToVoice(member, null);
  await sleep(330);
  check('B3 kiürülés után a szoba törlődik, a kategória és a szöveges szoba marad', rooms('premier').length === 0 && world.guild.channels.cache.has(text.premier.id) && world.guild.channels.cache.has(text.premier.parentId));
  check('B4 a hirdetés tömör archívum lesz', !linkOf(ad, 'Belépés a hangszobába'), ad.text());

  // --- 6. Lezárt / lejárt keresés üres szobája ---
  const lone = make('Magányos', { roleIds: [MEMBER_ROLE] });
  await search(lone, 'rush');
  [room] = rooms('rush');
  check('L1 Rohamnál 3 fős szoba nyílik', room?.userLimit === 3, lone.view?.text());
  await lone.click('Kezelés', adOf('rush'));
  await lone.click('Lezárás');
  await sleep(330);
  check('L2 a keresés lezárásakor az üres szoba törlődik', rooms('rush').length === 0);
  const slow = make('Lassú', { roleIds: [MEMBER_ROLE] });
  await search(slow, 'szarnyseged');
  check('L3 Szárnysegédnél 2 fős szoba', rooms('szarnyseged')[0]?.userLimit === 2);
  world.advance(21 * 60 * 1000);
  await manager.sweep();
  await sleep(330);
  check('L4 lejáratkor is törlődik', rooms('szarnyseged').length === 0);
  const later = make('Későbbi', { roleIds: [MEMBER_ROLE] });
  await search(later, 'rush', { when: ['later'] });
  check('L5 későbbre szóló keresésnél nem áll órákig üres szoba', rooms('rush').length === 0 && Boolean(adOf('rush')), later.view?.text());

  // --- 7. Hiba a szobanyitáskor ---
  const unlucky = make('Peches', { roleIds: [MEMBER_ROLE] });
  world.channelCreateFailure = new Error('Missing Permissions');
  await search(unlucky, 'faceit');
  world.channelCreateFailure = null;
  check('H1 ha a szoba nem nyílik meg, a keresés akkor is kimegy', Boolean(adOf('faceit')) && rooms('faceit').length === 0, unlucky.view?.text());
  env.warns.length = 0;

  // --- 8. „Csak hangszoba kell” ---
  const group = make('Csapatos', { roleIds: [MEMBER_ROLE] });
  await group.click('Csak hangszoba kell', panelOf('versengo')[0]);
  [room] = rooms('versengo');
  check('C1 szoba nyílik hirdetés nélkül, linkkel', room && !adOf('versengo') && linkOf(group.view, 'Belépés a hangszobába')?.endsWith(room.id), group.view?.text());
  await group.click('Csak hangszoba kell', panelOf('versengo')[0]);
  check('C2 dupla kattintás: ugyanaz a szoba', rooms('versengo').length === 1);
  const other = make('Másik', { roleIds: [MEMBER_ROLE] });
  await other.click('Csak hangszoba kell', panelOf('versengo')[0]);
  check('C3 más külön szobát kap (Csapat 2)', rooms('versengo').map((r) => r.name).join() === 'Csapat 1,Csapat 2');
  check('C4a a tájékoztató 1 percet ír', /Ha 1 percen belül senki nem lép be/.test(other.view?.text() ?? ''), other.view?.text());
  world.advance(45 * 1000);
  await env.voice.runBackgroundSweep();
  check('C4b 45 másodpercnél még megvannak', rooms('versengo').length === 2);
  world.advance(20 * 1000);
  await env.voice.runBackgroundSweep();
  check('C4 ha 1 percig senki nem lép be, a szobák törlődnek', rooms('versengo').length === 0);
  world.moveToVoice(group.member, hall);
  await group.click('Csak hangszoba kell', panelOf('versengo')[0]);
  [room] = rooms('versengo');
  check('C5 aki hangszobában ül, azt a bot átrakja', group.member.voice.channelId === room?.id, group.view?.text());
  await press(group, 'lock');
  await search(group, 'versengo');
  check('C6a akinek a szobájában már ülnek, annál nincs üres várakozás', env.voice.isRoomHeld(room.id) === false);
  check('C6 a saját zárt szobájából indított keresés ugyanoda hív', rooms('versengo').length === 1 && adOf('versengo').text().includes(room.id), adOf('versengo')?.text());
  await other.click('Csatlakozom', adOf('versengo'));
  check('C7 és a jelentkező be is léphet', canConnect(world, room, other.member));

  // --- 9. Újraindítás ---
  await env.voice.flushRooms();
  const voice = t.makeVoice();
  await voice.restoreRooms();
  check('U1 újraindítás után a szoba gazdája és zárása megmarad', voice.isTeamRoomOf(room.id, group.member.id) && voice.rooms.get(room.id).locked === true);
  manager.panels.stop();
  manager.panels = new t.LfgPanels(manager, { quietMs: { few: 40, some: 10 }, minGapMs: 0 });
  await manager.panels.init(world.guild);
  await sleep(330);
  check('U2 újraindítás után is bekapcsolt, módonként egy kártya', manager.panels.isEnabled(world.guild.id) && MODES.every((mode) => panelOf(mode).length === 1));

  // --- 9/b. Törölt ➕ szobák (2026-12-29): induláskor a bot eldobta a beállításukat, és egy gomb sem nyitott szobát ---
  const keptLobbies = { faceit: lobbies.faceit, rush: lobbies.rush };
  const rushCategory = world.guild.channels.cache.get(lobbies.rush.parentId);
  world.guild.channels.cache.delete(lobbies.faceit.id);
  world.guild.channels.cache.delete(lobbies.rush.id);
  world.guild.channels.cache.delete(rushCategory.id);
  world.advance(2 * 60 * 1000);
  const reborn = t.makeVoice();
  await reborn.pruneInvalidConfigs();
  await reborn.restoreRooms();
  check('T1 törölt ➕ szobánál a mód szobabeállítása megmarad, a törölt kategóriáé nem',
    Boolean(reborn.getConfigByLobbyId(keptLobbies.faceit.id)) && !reborn.getConfigByLobbyId(keptLobbies.rush.id));
  const later2 = make('Törölt utáni', { roleIds: [MEMBER_ROLE] });
  await later2.click('Csak hangszoba kell', panelOf('faceit')[0]);
  const [reopened] = rooms('faceit');
  check('T2 a „Csak hangszoba kell” a ➕ szoba nélkül is szobát nyit', reopened?.name === 'Csapat 1' && reopened.userLimit === 5, later2.view?.text());
  world.advance(6 * 60 * 1000);
  await env.voice.runBackgroundSweep();
  check('T3 és üresen ugyanúgy törlődik', rooms('faceit').length === 0);
  await search(later2, 'faceit');
  check('T4 a keresés is nyit szobát', rooms('faceit').length === 1 && Boolean(linkOf(adOf('faceit'), 'Belépés a hangszobába')), adOf('faceit')?.text());
  world.advance(2 * 60 * 1000);
  await env.voice.runBackgroundSweep();
  for (const lobby of Object.values(keptLobbies)) world.guild.channels.cache.set(lobby.id, lobby);
  world.guild.channels.cache.set(rushCategory.id, rushCategory);
  t.makeVoice();

  // --- 10. Visszaváltás ---
  outcome = await manager.panels.setEnabled(world.guild, false);
  check('R1 kikapcsolás rendben', outcome.ok, JSON.stringify(outcome.report));
  check('R2 a kártyák eltűntek', MODES.every((mode) => panelOf(mode).length === 0));
  check('R3 a ➕ szobák jogai pontosan az eredetiek', MODES.every((mode) => JSON.stringify([...lobbies[mode].permissionOverwrites.cache.values()].map((o) => [o.id, o.type, String(o.allow.bitfield), String(o.deny.bitfield)])) === originals[mode]));
  await say('faceit');
  await sleep(90);
  check('R4 a kártya nem jön vissza', panelOf('faceit').length === 0);
  world.advance(3 * 60 * 1000);
  const classic = make('Régi', { roleIds: [MEMBER_ROLE] });
  classic.channel = text.premier;
  await classic.start('Premier');
  await classic.submitModal({ wanted: ['1'] });
  check('R5 a régi rendszerben a kiíráskor nem nyílik szoba', Boolean(adOf('premier')) && rooms('premier').length === 0);

  check('Z1 nincs figyelmeztetés, elutasított üzenet vagy konzolhiba', !env.warns.length && !world.problems.length && !world.slow.length
    && !world.console.filter((line) => line.startsWith('ERROR') && !/nem nyílt hangszoba/.test(line)).length, JSON.stringify([env.warns, world.problems, world.slow, world.console]));

  manager.stop();
  manager.panels.stop();
  const failedCount = results.filter((ok) => !ok).length;
  process.stdout.write(`${results.length - failedCount}/${results.length} rendben\n`);
  cleanup(world);
  process.exit(failedCount ? 2 : 0);
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack ?? error}\n`); cleanup(null); process.exit(1); });
