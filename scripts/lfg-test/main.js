// A csapatkereső fő ellenőrzése: élő út, szélsőséges esetek, hangszoba-követés, admin-gomb, hibakezelés.
const { boot, cleanup, Session, src } = require('./harness.js');
const { defaultModalValues } = require('./fakes.js');

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const log = (...args) => process.stdout.write(args.join(' ') + '\n');

const PARENT = '5000000000000000001';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function resetDb() {
  const { initDatabase } = require(src('database.js'));
  const db = await initDatabase();
  await db.run('DELETE FROM lfg_posts');
  await db.run("DELETE FROM app_state WHERE state_key LIKE 'lfg%'");
}

async function fresh(options = {}) {
  await resetDb();
  const env = await boot(options);
  const role = env.rolesByName;
  const make = (name, rank = 'Premier 10k', extra = []) => env.world.addMember(name, { roleIds: [role('Premier').id, role(rank).id, ...extra] });
  return { env, role, make, world: env.world, manager: env.manager, channels: env.channels, configRoom: env.configRoom, alertRoom: env.alertRoom };
}

const adOf = (channel) => [...channel.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).slice(-1)[0];
const publicOf = (channel) => [...channel.messages.cache.values()].filter((m) => !m.ephemeral);
const lastPublic = (channel) => publicOf(channel).slice(-1)[0];
const voiceRooms = (world) => [...world.guild.channels.cache.values()].filter((ch) => ch.type === 2);

async function postSearch(env, member, { mode = 'Premier', overrides = {} } = {}) {
  const session = new Session(env, member);
  await session.start(mode);
  await session.submitModal(overrides);
  return session;
}

async function section(title, fn) {
  log(`\n--- ${title} ---`);
  try {
    await fn();
  } catch (error) {
    check(`${title}: kivétel`, false, String(error.stack).split('\n').slice(0, 5).join(' | '));
  }
}

const noTrouble = (world, label = '') => {
  check(`${label}nincs konzol-hiba`, world.console.length === 0, world.console.join(' | '));
  check(`${label}nincs API-probléma`, world.problems.length === 0, world.problems.join(' | '));
};

(async () => {
  // ---------- ALAP ----------
  await section('A1 a parancs: a mód kötelező, az űrlap rögtön megnyílik', async () => {
    const { env, make, world } = await fresh();
    const data = env.commandModule.data.toJSON();
    const option = data.options?.[0];
    check('egyetlen mező van, a mód, és kötelező', data.options?.length === 1 && option.name === 'mod' && option.required === true, JSON.stringify(data.options));
    check('a mód 5 választható érték (2026-11-29 óta a Roham is, a Szárnysegéd után)', JSON.stringify(option.choices.map((c) => c.value)) === JSON.stringify(['premier', 'versengo', 'szarnyseged', 'rush', 'faceit'])
      && option.choices[3].name === 'Roham', JSON.stringify(option.choices));
    check('a mező magyar neve „mód”', option.name_localizations?.hu === 'mód', JSON.stringify(option.name_localizations));
    check('a leírás rövid és érthető', option.description.length <= 100 && /játékmód/.test(option.description), option.description);
    const s = new Session(env, make('Owner'));
    await s.start('Premier');
    check('mód megadásakor rögtön az űrlap nyílik meg', Boolean(s.lastModal) && !s.view, JSON.stringify(s.lastModal?.title));
    // Elavult (gyorsítótárazott) parancs-leírásnál mód nélkül is érkezhet: nincs menü vagy panel, csak rövid segítség.
    const bare = new Session(env, make('Mód nélkül'));
    await bare.command({});
    check('mód nélkül nincs menü, csak segítség', !bare.lastModal && /Válaszd ki a játékmódot/.test(bare.view?.text() ?? '') && bare.view.controls().length === 0, bare.view?.text());
    const wrong = new Session(env, make('Hibás'));
    await wrong.command({ mod: 'valami' });
    check('ismeretlen mód sem nyit semmit', !wrong.lastModal && /Válaszd ki a játékmódot/.test(wrong.view?.text() ?? ''), wrong.view?.text());
    check('nem került ki semmi a csatornákra', Object.values(env.channels).every((ch) => publicOf(ch).length === 0));
    noTrouble(world);
  });

  await section('A2 teljes út + létrehozás utáni nézet', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    const s = await postSearch(env, owner, { overrides: { wanted: ['2'], note: 'Mikrofon kell' } });
    check('a létrehozás-nézet: link-gomb + Kezelés', s.view.controls().some((c) => c.label === 'Hirdetés megnyitása' && c.url) && s.view.controls().some((c) => c.label === 'Kezelés'), JSON.stringify(s.view.controls()));
    const ad = adOf(channels.premier);
    check('a hirdetés kint van', Boolean(ad) && /még 2 játékos kell/i.test(ad.text()), ad?.text());
    // Kezelés a létrehozás-nézetről (helyben frissül)
    await s.click('Kezelés');
    check('a kezelőpanel a helyén nyílt meg', /Keresés #/.test(s.view.text()) && s.view.controls().some((c) => c.label === 'Lezárás'), s.view.text());
    check('a menü megszűnt: nincs „Menü” gomb a kezelőpanelen', !s.view.controls().some((c) => c.label === 'Menü' || /hub/.test(c.customId ?? '')), JSON.stringify(s.view.controls().map((c) => c.label)));
    await new Session(env, a).click('Csatlakozom', ad);
    check('1 jelentkező után még 1 kell', /még 1 játékos kell/i.test(ad.text()), ad.text());
    noTrouble(world);
  });

  // ---------- ELLENŐRZÖTT REGRESSZIÓK ----------
  await section('E1 egyidejű jelentkezés az utolsó helyre', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner');
    const a = make('A'); const b = make('B'); const c = make('C');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    const sessions = [a, b, c].map((m) => new Session(env, m));
    await Promise.all(sessions.map((s) => s.click('Csatlakozom', ad)));
    const texts = sessions.map((s) => s.view?.text() ?? '(nincs)');
    check('pontosan egy nyertes', texts.filter((t) => t.includes('Megvan a csapat')).length === 1, JSON.stringify(texts));
    check('a többiek lezárult-üzenetet kapnak', texts.filter((t) => t.includes('lezárult')).length === 2, JSON.stringify(texts));
    check('pontosan egy hangszoba', voiceRooms(world).length === 1, `${voiceRooms(world).length}`);
    noTrouble(world);
  });

  await section('E2 dupla űrlap-beküldés: csak egy hirdetés', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    const s = new Session(env, owner);
    await s.start('Premier');
    const modal = s.lastModal;
    const one = new Session(env, owner); one.view = s.view; one.lastModal = modal;
    const two = new Session(env, owner); two.view = s.view; two.lastModal = modal;
    await Promise.all([one.submitModal({ wanted: ['2'] }), two.submitModal({ wanted: ['2'] })]);
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('pontosan egy nyitott keresés', open.length === 1, `${open.length}`);
    const ads = publicOf(channels.premier).filter((m) => m.v2);
    check('pontosan egy hirdetés a csatornán', ads.length === 1, `${ads.length}`);
    const texts = [one, two].map((x) => x.view?.text() ?? '');
    check('a másik beküldés érthető várakozás-üzenetet kap', texts.some((t) => /múlva indíthatsz/.test(t)), JSON.stringify(texts));
    noTrouble(world);
  });

  await section('E5 lejárat', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    world.advance(21 * 60 * 1000);
    await manager.sweep();
    check('a hirdetés lejártnak látszik', /lejárt/.test(ad.text()), ad.text().slice(0, 200));
    check('nincs gomb a lejárt hirdetésen', ad.controls().length === 0);
    noTrouble(world);
  });

  await section('E6 privát hangszoba életciklus', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    const room = voiceRooms(world)[0];
    check('privát szoba nyílt (a kereső nem volt hangcsatornában)', Boolean(room) && room.name.startsWith('Csapat · '), room?.name);
    check('a szoba privát', room.permissionOverwrites.cache.get(world.guild.id)?.deny?.has?.(1n << 20n));
    check('a tagok engedélyt kaptak', room.permissionOverwrites.cache.has(owner.id) && room.permissionOverwrites.cache.has(a.id));
    world.advance(50 * 1000); await manager.sweep();
    check('50 mp után még él', world.guild.channels.cache.has(room.id));
    world.advance(15 * 1000); await manager.sweep();
    check('1 perc után (üres) törlődött', !world.guild.channels.cache.has(room.id));
    check('a hirdetésről eltűnt a hangszoba-link', !/Hangszoba/.test(ad.text()), ad.text());
    noTrouble(world);
  });

  await section('E6b hangszoba: használat után kiürül', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    const room = voiceRooms(world)[0];
    const leave = (member) => world.client.emit('voiceStateUpdate', { id: member.id, channelId: room.id, guild: world.guild }, { id: member.id, channelId: null, guild: world.guild });
    room.members.set(owner.id, owner); room.members.set(a.id, a);
    world.advance(5 * 60 * 1000); await manager.sweep();
    room.members.delete(a.id); leave(a); await sleep(80);
    check('amíg bent van valaki, a szoba marad', world.guild.channels.cache.has(room.id));
    room.members.clear(); leave(owner); room.members.set(owner.id, owner); await sleep(80);
    check('aki rögtön visszalép, annak a szobája megmarad', world.guild.channels.cache.has(room.id));
    room.members.clear(); leave(owner); await sleep(80);
    check('kiürüléskor azonnal törlődik', !world.guild.channels.cache.has(room.id));
    check('a hirdetésről eltűnt a hangszoba-link', !/Hangszoba/.test(ad.text()), ad.text());
    noTrouble(world);
  });

  await section('E6c hangszoba: ha a kilépés eseménye kimaradt, a takarítás törli', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    room.members.set(owner.id, owner);
    world.advance(60 * 1000); await manager.sweep();
    room.members.clear();
    world.advance(60 * 1000); await manager.sweep();
    check('a következő percben törlődött', !world.guild.channels.cache.has(room.id));
  });

  // ---------- A PRIVÁT SZOBA JOGAI: az adminok kezelhetik ----------
  // A szoba a kategóriája jogaiból indul (a stáb ott beállított joga megmarad), az adminisztrátori rangok (FőAdmin, Admin,
  // Próbaidős Admin) beléphetnek és kezelhetik, más rang kategóriából örökölt belépési joga viszont nem jön át.
  const F = require('discord.js').PermissionFlagsBits;
  const STAFF_IDS = { FőAdmin: '1209939456249962536', Admin: '1112155595475271791', 'Próbaidős Admin': '1209941587090473000' };
  const STAFF_MANAGE = F.ViewChannel | F.Connect | F.Speak | F.ManageChannels | F.ManageRoles | F.MoveMembers | F.MuteMembers | F.DeafenMembers;
  const has = (overwrite, bits, side = 'allow') => Boolean(overwrite) && (overwrite[side].bitfield & bits) === bits;
  const lacks = (overwrite, bits, side = 'allow') => !overwrite || (overwrite[side].bitfield & bits) === 0n;
  const setupStaffWorld = (world, { categoryOverwrites = () => [] } = {}) => {
    const staff = Object.fromEntries(Object.entries(STAFF_IDS).map(([name, id]) => [name, world.addRole(name, { id })]));
    const tag = world.addRole('Tag');
    const muted = world.addRole('Némított');
    const outsider = world.addMember('Kívülálló');
    const category = world.addCategory({
      id: PARENT,
      name: 'PREMIER',
      overwrites: [
        { id: world.guild.id, type: 0, allow: F.ViewChannel, deny: F.SendTTSMessages },
        { id: tag.id, type: 0, allow: F.ViewChannel | F.Connect | F.Speak },
        { id: muted.id, type: 0, deny: F.Speak | F.Connect },
        { id: staff.Admin.id, type: 0, allow: F.ManageChannels | F.PrioritySpeaker },
        { id: outsider.id, type: 1, allow: F.ViewChannel | F.Connect },
        ...categoryOverwrites({ staff, tag, muted }),
      ],
    });
    return { staff, tag, muted, outsider, category };
  };

  await section('E6c privát szoba: az adminisztrátori rangok beléphetnek és kezelhetik', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { staff, tag, muted, outsider } = setupStaffWorld(world);
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    const ow = (id) => room?.permissionOverwrites.cache.get(id);
    check('a szoba a kategóriában nyílt', room?.parentId === PARENT, room?.parentId);
    check('a szoba privát (@everyone nem léphet be)', has(ow(world.guild.id), F.Connect, 'deny') && lacks(ow(world.guild.id), F.Connect));
    check('a manager is privátnak látja', manager.isRoomPrivate(room, world.guild));
    for (const [name, role] of Object.entries(staff)) {
      check(`${name}: beléphet és kezelheti (csatorna, jogok, áthelyezés, némítás)`, has(ow(role.id), STAFF_MANAGE) && ow(role.id).type === 0,
        String(ow(role.id)?.allow?.toArray?.()));
    }
    check('a kategóriában adott admin-jog megmaradt (Admin: elsőbbségi beszéd)', has(ow(staff.Admin.id), F.PrioritySpeaker));
    check('a kategória @everyone-jogai megmaradtak (látja, TTS tiltva)', has(ow(world.guild.id), F.ViewChannel) && has(ow(world.guild.id), F.SendTTSMessages, 'deny'));
    check('a „Tag” rang a kategóriából nem kap belépést (a szoba privát marad)', lacks(ow(tag.id), F.Connect) && has(ow(tag.id), F.ViewChannel | F.Speak));
    check('a „Némított” rang tiltása megmaradt', has(ow(muted.id), F.Speak | F.Connect, 'deny'));
    check('a kategória tag-szintű joga belépés nélkül jött át', Boolean(ow(outsider.id)) && lacks(ow(outsider.id), F.Connect) && has(ow(outsider.id), F.ViewChannel));
    check('a csapattagok beléphetnek', has(ow(owner.id), F.ViewChannel | F.Connect | F.Speak) && has(ow(a.id), F.ViewChannel | F.Connect | F.Speak) && ow(a.id).type === 1);
    noTrouble(world);
  });

  await section('E6d privát szoba: tagkövetés közben a stáb és a kategória jogai maradnak', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { staff, outsider } = setupStaffWorld(world);
    const owner = make('Owner'); const a = make('A'); const b = make('B');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    await new Session(env, b).click('Csatlakozom', ad);
    const room = voiceRooms(world)[0];
    // A tagkövetés: egy kilépett csapattag joga törlődik, a stábé és a kategóriáé nem.
    const post = (await manager.listPosts(world.guild.id, { statuses: ['full'] }))[0];
    post.members = post.members.filter((m) => m.id !== b.id);
    await manager.syncRoomPermissions(post, world.guild);
    const ow = (id) => room.permissionOverwrites.cache.get(id);
    check('a kilépett csapattag joga törlődött', !ow(b.id));
    check('a megmaradt csapattag joga megvan', has(ow(a.id), F.Connect));
    check('a stáb joga megvan', Object.values(staff).every((role) => has(ow(role.id), STAFF_MANAGE)));
    check('a kategóriából örökölt tag-szintű jog megvan', Boolean(ow(outsider.id)));
    noTrouble(world);
  });

  await section('E6e régi (stáb-jog nélküli) szoba: a takarítás egyszer pótolja', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { staff } = setupStaffWorld(world);
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    // A javítás előtti szoba: csak @everyone-tiltás és a csapattagok.
    for (const id of Object.values(staff).map((r) => r.id)) room.permissionOverwrites.cache.delete(id);
    room.members.set(owner.id, owner);
    world.advance(60 * 1000); await manager.sweep();
    const ow = (id) => room.permissionOverwrites.cache.get(id);
    check('a takarítás pótolta a stáb jogait', Object.values(staff).every((role) => has(ow(role.id), STAFF_MANAGE) && ow(role.id).type === 0),
      Object.values(staff).map((role) => String(ow(role.id)?.allow?.toArray?.())).join(' / '));
    check('a szoba privát maradt', manager.isRoomPrivate(room, world.guild));
    // Ha egy admin szándékosan elveszi a jogot, a takarítás nem írja vissza percenként.
    room.permissionOverwrites.cache.delete(staff['Próbaidős Admin'].id);
    world.advance(60 * 1000); await manager.sweep();
    check('kézi módosítás után nem írja vissza', !ow(staff['Próbaidős Admin'].id));
    check('a használt szoba megmaradt', world.guild.channels.cache.has(room.id));
    noTrouble(world);
  });

  await section('E6f nem Administrator bot: csak a saját jogait osztja ki', async () => {
    const { env, make, world, channels } = await fresh();
    const { staff } = setupStaffWorld(world, {
      // a kategória egy, a bot számára nem kiosztható jogot is tartalmaz
      categoryOverwrites: ({ staff: s }) => [{ id: s.FőAdmin.id, type: 0, allow: F.ManageRoles | F.ManageWebhooks }],
    });
    world.botMember.permissions = new (require('discord.js').PermissionsBitField)(
      require('discord.js').PermissionsBitField.All & ~F.Administrator & ~F.ManageWebhooks & ~F.DeafenMembers,
    );
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    const ow = (id) => room?.permissionOverwrites.cache.get(id);
    check('a szoba létrejött', Boolean(room));
    check('a stáb beléphet és kezelheti (a bot jogain belül)', Object.values(staff).every((role) => has(ow(role.id), F.Connect | F.ManageChannels | F.MoveMembers | F.MuteMembers)));
    check('a bot nem oszt ki „Jogosultságok kezelése” jogot Administrator nélkül', Object.values(staff).every((role) => lacks(ow(role.id), F.ManageRoles)));
    check('a bot saját jogain túli jog kimaradt', Object.values(staff).every((role) => lacks(ow(role.id), F.ManageWebhooks | F.DeafenMembers)));
    noTrouble(world);
  });

  await section('E6g a teljes jog-lista elutasítva: privát tartalék-szoba nyílik', async () => {
    const { env, make, world, manager, channels, alertRoom } = await fresh();
    const { staff, tag } = setupStaffWorld(world);
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    world.channelCreateFailOnce = Object.assign(new Error('Invalid Form Body'), { code: 50035 });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    const ow = (id) => room?.permissionOverwrites.cache.get(id);
    check('a tartalék szoba létrejött és privát', Boolean(room) && manager.isRoomPrivate(room, world.guild));
    check('a stáb a tartalék szobába is beléphet', Object.values(staff).every((role) => has(ow(role.id), F.ViewChannel | F.Connect)));
    check('a kategória jogai nem jöttek át', !ow(tag.id));
    check('nincs riasztás (a szoba megnyílt)', publicOf(alertRoom).length === 0);
    check('a konzolban egy sor jelzi a tartalékot', world.console.length === 1 && /kategória jogai nélkül/.test(world.console[0]), world.console.join(' | '));
    world.console.length = 0;
    noTrouble(world);
  });

  await section('E6h kategória nélkül (vagy nem létező kategóriában) is privát, a stáb kezelheti', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const staff = Object.fromEntries(Object.entries(STAFF_IDS).map(([name, id]) => [name, world.addRole(name, { id })]));
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const room = voiceRooms(world)[0];
    const ow = (id) => room?.permissionOverwrites.cache.get(id);
    check('privát', manager.isRoomPrivate(room, world.guild));
    check('a stáb kezelheti', Object.values(staff).every((role) => has(ow(role.id), STAFF_MANAGE)));
    check('csak a @everyone, a 3 admin-rang és a 2 csapattag joga van rajta', room.permissionOverwrites.cache.size === 6, `${room.permissionOverwrites.cache.size}`);
    noTrouble(world);
  });

  await section('E7 kezelés: a panel a helyén frissül', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A'); const b = make('B');
    await postSearch(env, owner, { overrides: { wanted: ['3'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    await new Session(env, b).click('Csatlakozom', ad);
    const mine = new Session(env, owner);
    await mine.click('Kezelés', ad);
    check('a kezelőpanel megnyílt', /Keresés #/.test(mine.view.text()), mine.view.text());
    check('OPEN panelen nincs hangszoba-gomb', !mine.view.controls().some((c) => /Hangszoba/.test(c.label)), JSON.stringify(mine.view.controls().map((c) => c.label)));
    const panel = mine.view;
    await mine.click('+1 óra', panel);
    check('a +1 óra után ugyanazon az üzeneten marad a panel', mine.view === panel && /Meghosszabbítva/.test(panel.text() + (panel.content ?? '')) && panel.controls().length > 3, `${mine.view === panel} ${panel.text()}`);
    await mine.click('Újra értesít', panel);
    check('újra értesítés: a panel marad és van visszajelzés', mine.view === panel && /nemrég|múlva|Újra értesítve/i.test(panel.text()), panel.text());
    await mine.select('Jelentkező eltávolítása', [a.id], panel);
    check('eltávolítás: a panel marad', mine.view === panel && /eltávolítva/.test(panel.text()), panel.text());
    check('eltávolítás után nincs ott A a hirdetésen', !ad.text().includes(a.id), ad.text());
    await mine.click('Szerkesztés', panel);
    check('szerkesztő űrlap nyílt', mine.lastModal && /szerkesztése/.test(mine.lastModal.title), mine.lastModal?.title);
    await mine.submitModal({ wanted: ['2'], note: 'Új megjegyzés' });
    check('a szerkesztés után a kezelőpanel frissült a helyén', mine.view === panel && /Mentve/.test(panel.text()), panel.text());
    check('a hirdetés megjegyzése frissült', /Új megjegyzés/.test(ad.text()), ad.text());
    await mine.click('Lezárás', panel);
    check('jelentkezővel lezáráskor megerősítés kell', /Biztosan/.test(panel.text()) && panel.controls().some((c) => c.label === 'Mégse'), panel.text());
    await mine.click('Mégse', panel);
    check('a Mégse visszavisz a panelhez', /Keresés #/.test(panel.text()), panel.text());
    await mine.click('Lezárás', panel);
    await mine.click('Igen, lezárom', panel);
    check('lezárás után a hirdetés lezárt', /lezárva|lezárta/i.test(ad.text()), ad.text());
    noTrouble(world);
  });

  await section('E8 idegen nem kezelhet, staff igen', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const x = make('X');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const xs = new Session(env, x);
    await xs.click('Kezelés', ad);
    check('elutasítás', /csak a kereső/i.test(xs.view?.text() ?? ''), xs.view?.text());
    const staff = world.addMember('Mod', { staff: true });
    const ss = new Session(env, staff);
    await ss.click('Kezelés', ad);
    check('staff kezelhet', /Keresés #/.test(ss.view?.text() ?? ''), ss.view?.text());
  });

  await section('E10-E12 várakozás, csere, másik keresésben jelentkező', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const joiner = make('J');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const adA = adOf(channels.premier);
    const s2 = new Session(env, owner);
    await s2.start('Versengő');
    check('2 percen belül új keresés blokkolva (űrlap nélkül)', !s2.lastModal && /múlva/.test(s2.view?.text() ?? ''), s2.view?.text());
    world.advance(3 * 60 * 1000);
    await s2.start('Versengő');
    check('3 perc után az űrlap megnyílik', Boolean(s2.lastModal), s2.view?.text());
    await s2.submitModal({ wanted: ['2'] });
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('a régi keresés lecserélődött', open.length === 1 && open[0].mode === 'versengo', JSON.stringify(open.map((p) => p.mode)));
    check('a régi hirdetés "lecserélve"', /lecserélve/.test(JSON.stringify(adA.components)), adA.text());
    check('a létrehozás-nézet jelzi a cserét', /A korábbi keresésedet/.test(s2.view.text()), s2.view.text());
    const adB = adOf(channels.versengo);
    await new Session(env, joiner).click('Csatlakozom', adB);
    const js = new Session(env, joiner);
    await js.start('Premier');
    check('jelentkező nem indíthat újat (űrlap sem nyílik)', !js.lastModal && /Már jelentkeztél/.test(js.view?.text() ?? ''), js.view?.text());
  });

  await section('E17 szárnysegéd (2 fős)', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner', 'Szárnysegéd Silver'); const a = make('A', 'Szárnysegéd Gold Nova');
    const s = new Session(env, owner);
    await s.start('Szárnysegéd');
    check('nincs "hány társat" mező', !s.lastModal.components.some((c) => /Hány társat/.test(c.label)));
    await s.submitModal({});
    const ad = adOf(channels.szarnyseged);
    await new Session(env, a).click('Csatlakozom', ad);
    check('1 jelentkező = kész csapat', /megvan a csapat/i.test(ad.text()), ad.text());
    noTrouble(world);
  });

  await section('E3 kilépő tag', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    world.removeMember(a);
    // A kártya képe is újrarajzolódik: a kész állapotra várunk, legfeljebb 2 másodpercig.
    for (let i = 0; i < 40 && ad.text().includes(a.id); i += 1) await sleep(50);
    check('a kilépő jelentkező lekerült', !ad.text().includes(a.id), ad.text());
    world.removeMember(owner);
    // A kártya képe is újrarajzolódik: a kész állapotra várunk, legfeljebb 2 másodpercig.
    for (let i = 0; i < 40 && !/elhagyta a szervert/.test(ad.text()); i += 1) await sleep(50);
    check('a kereső kilépése lezárja a hirdetést', /elhagyta a szervert/.test(ad.text()), ad.text());
  });

  await section('E4 törölt hirdetés', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    await adOf(channels.premier).delete();
    await sleep(50);
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('a törölt hirdetés lezárult az adatbázisban', open.length === 0, `${open.length}`);
  });

  await section('E22 lassú adatbázis az űrlap megnyitásakor', async () => {
    const { env, make, world, manager } = await fresh();
    const owner = make('Owner');
    const realGetDb = manager.getDb;
    const slow = async (ms) => {
      const db = await realGetDb();
      const wrap = (fn) => async (...a) => { await sleep(ms); return db[fn](...a); };
      return { get: wrap('get'), all: wrap('all'), run: wrap('run') };
    };
    manager.getDb = () => slow(900);
    const s = new Session(env, owner);
    const started = Date.now();
    await s.start('Premier');
    const took = Date.now() - started;
    check(`900 ms/lekérdezés mellett az űrlap 2,9 mp-en belül megnyílik (${took} ms)`, Boolean(s.lastModal) && world.slow.length === 0, JSON.stringify(world.slow));
    manager.getDb = () => slow(4000);
    const s2 = new Session(env, owner);
    await s2.start('Premier').catch(() => {});
    manager.getDb = realGetDb;
  });

  await section('E-ERR hiba az űrlap feldolgozása közben', async () => {
    const { env, make, world, manager } = await fresh();
    const owner = make('Owner');
    const s = new Session(env, owner);
    await s.start('Premier');
    const realGetDb = manager.getDb;
    let calls = 0;
    manager.getDb = async () => { calls += 1; if (calls >= 2) throw new Error('adatbázis szakadás'); return realGetDb(); };
    await s.submitModal({ wanted: ['2'] });
    manager.getDb = realGetDb;
    const interaction = s.lastInteraction;
    const answered = interaction.responses.some((r) => (r.type === 'editReply' || r.type === 'followUp') && /félresikerült|nem érhető el|Próbáld/i.test(JSON.stringify(r.payload)));
    check('hibánál a felhasználó érthető üzenetet kap (nem marad "gondolkodik")', answered, JSON.stringify(interaction.responses.map((r) => [r.type, r.payload?.content])));
    world.console.length = 0;
  });

  await section('E-ERR2 hiba egy gomb feldolgozása közben (nyilvános hirdetés)', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const realGet = manager.getPostIn.bind(manager);
    manager.getPostIn = async () => { throw new Error('szakadás'); };
    const s = new Session(env, a);
    await s.click('Csatlakozom', ad);
    manager.getPostIn = realGet;
    check('a nyilvános hirdetést a hibaüzenet nem írja felül', /még 2 játékos kell/i.test(ad.text()) && ad.controls().length === 4, ad.text());
    check('privát hibaüzenet ment', /félresikerült/.test(s.view?.text() ?? ''), s.view?.text());
    world.console.length = 0;
  });

  await section('E15 a bot nem írhat a csatornába', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    channels.premier.sendFailure = Object.assign(new Error('Missing Permissions'), { code: 50013 });
    const s = new Session(env, owner);
    await s.start('Premier'); await s.submitModal({ wanted: ['2'] });
    check('érthető hibaüzenet', /nem sikerült kiírni|Jelezd/.test(s.view?.text() ?? ''), s.view?.text());
    const open = await manager.listPosts(world.guild.id, { statuses: ['open', 'closed'] });
    check('a ki nem írt keresés nem marad az adatbázisban', open.length === 0, `${open.length}`);
    channels.premier.sendFailure = null;
    await s.start('Premier');
    check('nincs felesleges 2 perces várakozás a sikertelen kiírás után', Boolean(s.lastModal), s.view?.text());
    world.console.length = 0;
  });

  await section('E16 hangszoba létrehozási hiba, újrapróbálás a hirdetés Kezelés gombjával', async () => {
    const { env, make, world, channels, alertRoom } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    world.channelCreateFailure = Object.assign(new Error('Missing Permissions'), { code: 50013 });
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    world.channelCreateFailure = null;
    check('a csapat kész, a hiba érthetően jelezve', /Megvan a csapat/.test(as.view?.text() ?? '') && /nem sikerült/.test(as.view?.text() ?? '') && /Kezelés/.test(as.view?.text() ?? ''), as.view?.text());
    check('az üzenet nem említi a megszűnt menüt', !/menü|A keresésem/i.test(as.view?.text() ?? ''), as.view?.text());
    check('riasztás ment az adminoknak', publicOf(alertRoom).length === 1, `${publicOf(alertRoom).length}`);
    check('a kész hirdetésen szoba nélkül a Kezelés gomb van (és a Dicséret)', ad.controls().map((c) => c.label).join() === 'Kezelés,Dicséret', JSON.stringify(ad.controls().map((c) => c.label)));
    const other = new Session(env, a);
    await other.click('Kezelés', ad);
    check('a jelentkező nem kezelheti a hirdetést', /csak a kereső/i.test(other.view?.text() ?? '') && !other.view.controls().some((c) => /Hangszoba/.test(c.label)), other.view?.text());
    const os = new Session(env, owner);
    await os.click('Kezelés', ad);
    const roomBtn = os.view.controls().find((x) => /Hangszoba nyitása/.test(x.label));
    check('a kezelőpanelen van „Hangszoba nyitása”', Boolean(roomBtn), os.view.text());
    await os.click('Hangszoba nyitása');
    check('a hangszoba újranyílt', voiceRooms(world).length === 1 && /elkészült/.test(os.view.text()), os.view.text());
    check('a hirdetés megkapta a szoba-linket (a Kezelés gomb helyén)', ad.controls().length === 2 && /hangszob/i.test(ad.controls()[0].label) && ad.controls()[0].url && ad.controls()[1].label === 'Dicséret', JSON.stringify(ad.controls()));
    world.console.length = 0;
  });

  await section('E14 a kereső DM-je tiltva', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    owner.user.dmFails = true;
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    const notice = lastPublic(channels.premier);
    check('csatornában értesítik a keresőt', notice !== ad && /csatlakozott/.test(notice.text()), notice?.text());
  });

  await section('E13 jelentkezési szabályok', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['3'] } });
    const ad = adOf(channels.premier);
    const os = new Session(env, owner);
    await os.click('Csatlakozom', ad);
    check('a kereső nem jelentkezhet a sajátjára', /Te vagy a kereső/.test(os.view?.text() ?? ''));
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    await as.click('Csatlakozom', ad);
    check('kétszeri jelentkezés', /Már jelentkeztél/.test(as.view?.text() ?? ''));
    await as.click('Kilépek', ad);
    check('kilépés', /Kiléptél/.test(as.view?.text() ?? ''));
    await as.click('Csatlakozom', ad);
    check('azonnali újrajelentkezés blokkolva', /múlva jelentkezhetsz/.test(as.view?.text() ?? ''));
    world.advance(61 * 1000);
    await as.click('Csatlakozom', ad);
    const ks = new Session(env, owner);
    await ks.click('Kezelés', ad);
    await ks.select('Jelentkező eltávolítása', [a.id], ks.view);
    await as.click('Csatlakozom', ad);
    check('eltávolított nem jelentkezhet újra', /eltávolított/.test(as.view?.text() ?? ''));
  });

  await section('E20 megszűnt menü, lista és panel: a régi gombok érthető választ kapnak', async () => {
    const { env, make, world, manager, configRoom } = await fresh();
    const member = make('Tag');
    const message = { channel: env.channels.premier };
    const retired = [
      ['gomb', 'lfg2:start:premier'], ['gomb', 'lfg2:hub'], ['gomb', 'lfg2:list'], ['gomb', 'lfg2:mine'], ['gomb', 'lfg2:panel'],
      ['gomb', 'lfg2:lfcompat:all.0'], ['gomb', 'lfg2:lfcompat:premier.1'],
    ];
    for (const [kind, customId] of retired) {
      const interaction = world.fakeComponent(member.user, message, { kind, customId });
      await manager.handleInteraction(interaction);
      const answer = JSON.stringify(interaction.responses);
      check(`${customId}: érthető válasz, nem hiba`, /már nem használható/.test(answer) && /csapattárs/.test(answer), answer);
    }
    for (const customId of ['lfg2:pick', 'lfg2:lfmode:0']) {
      const interaction = world.fakeComponent(member.user, message, { kind: 'select', customId }, ['premier']);
      await manager.handleInteraction(interaction);
      check(`${customId} (menü): érthető válasz`, /már nem használható/.test(JSON.stringify(interaction.responses)), JSON.stringify(interaction.responses));
    }
    check('semmi nem került ki a csatornákra', Object.values(env.channels).every((ch) => publicOf(ch).length === 0) && publicOf(configRoom).length === 0);
    check('a hamisított panel-gomb a tagnak sem tesz ki panelt', publicOf(env.channels.premier).length === 0);
    noTrouble(world);
  });

  await section('E21 a régi kitett panel egyszer törlődik induláskor', async () => {
    const { env, world, manager, configRoom } = await fresh();
    const { getJsonState, setJsonState } = require(src('database.js'));
    const stateKey = `lfg_panel:${world.guild.id}`;
    const panel = await configRoom.send({ content: 'régi panel', components: [] });
    await setJsonState(stateKey, { channelId: configRoom.id, messageId: panel.id, hash: 'x', updatedAt: Date.now() });
    const first = await manager.removeLegacyPanel();
    check('a régi panel törlődött', first.status === 'removed' && publicOf(configRoom).length === 0, JSON.stringify(first));
    const state = await getJsonState(stateKey);
    check('az állapot kiürült', !state.messageId && !state.channelId && Boolean(state.removedAt), JSON.stringify(state));
    const second = await manager.removeLegacyPanel();
    check('másodszor már nincs mit törölni', second.status === 'no_panel', JSON.stringify(second));
    // kézzel már törölt panel: az állapot attól még kiürül
    const gone = await configRoom.send({ content: 'régi panel 2', components: [] });
    await setJsonState(stateKey, { channelId: configRoom.id, messageId: gone.id, hash: 'x', updatedAt: Date.now() });
    await gone.delete();
    const third = await manager.removeLegacyPanel();
    check('a kézzel törölt panel állapota is kiürül', third.status === 'removed', JSON.stringify(third));
    // eltűnt csatorna
    await setJsonState(stateKey, { channelId: '123456789012345678', messageId: '223456789012345678', hash: 'x', updatedAt: Date.now() });
    const fourth = await manager.removeLegacyPanel();
    check('eltűnt csatornánál sem akad el', fourth.status === 'removed', JSON.stringify(fourth));
    // az init sem akad el, ha nincs panel
    const none = await manager.removeLegacyPanel();
    check('panel nélkül nincs teendő', none.status === 'no_panel', JSON.stringify(none));
    noTrouble(world);
  });

  await section('E23 korlát-üzenetek: a hirdetés linkjével, menü említése nélkül', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const joiner = make('J');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    await new Session(env, joiner).click('Csatlakozom', ad);
    // a kereső új keresést indítana, de már vannak jelentkezői
    world.advance(3 * 60 * 1000);
    const os = new Session(env, owner);
    await os.start('Versengő');
    const ownMsg = os.view?.text() ?? '';
    check('jelentkezős saját keresésnél a Kezelés gombra utal, linkkel', !os.lastModal && /Kezelés/.test(ownMsg) && /\]\(https:\/\/discord\.com\/channels\//.test(`${os.view?.content ?? ''}${ownMsg}`) && !/menü|A keresésem/i.test(ownMsg), `${os.view?.content}|${ownMsg}`);
    // a jelentkező másik keresést indítana
    const js = new Session(env, joiner);
    await js.start('Premier');
    const joinedMsg = `${js.view?.content ?? ''}${js.view?.text() ?? ''}`;
    check('jelentkezőnél a kilépés-gombot kínálja, linkkel', !js.lastModal && js.view?.controls().some((c) => /Kilépek és új keresést indítok/.test(c.label ?? ''))
      && /\]\(https:\/\/discord\.com\/channels\//.test(joinedMsg) && !/menü/i.test(joinedMsg), joinedMsg);
    noTrouble(world);
  });

  await section('E24 „Mégse” a rangra figyelmeztető jelentkezésnél', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner', 'Premier 10k'); const far = make('Messzi', 'Premier 25k');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const fs = new Session(env, far);
    await fs.click('Csatlakozom', ad);
    check('rangeltérésnél megerősítést kér', /Biztosan jelentkezel/.test(fs.view.text()) && fs.view.controls().some((c) => c.label === 'Mégse'), fs.view.text());
    check('a „Mégse” nem a megszűnt menüre mutat', !fs.view.controls().some((c) => /hub/.test(c.customId ?? '')), JSON.stringify(fs.view.controls()));
    const confirmView = fs.view;
    await fs.click('Mégse');
    check('a „Mégse” a helyén lezárja a kérdést, nem jelentkezik', fs.view === confirmView && /nem jelentkeztél/.test(confirmView.text()) && confirmView.controls().length === 0, confirmView.text());
    check('a hirdetésen nem jelent meg a tag', !ad.text().includes(far.id), ad.text());
    noTrouble(world);
  });

  // ---------- GYORS INDÍTÁS, ÁTJELENTKEZÉS (2026-11-29) ----------
  await section('Q1 az űrlap a legutóbbi keresés beállításaival nyílik (módonként)', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    const first = new Session(env, owner);
    await first.start('Premier');
    const empty = defaultModalValues(first.lastModal);
    check('első alkalommal a létszám nincs kitöltve', (empty.wanted ?? []).length === 0 && empty.note === '', JSON.stringify(empty));
    await first.submitModal({ wanted: ['2'], scope: ['any'], note: 'Mikrofon kell, jó hangulat' });
    const [post] = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    await manager.finish(post.id, 'closed', { reason: 'owner' });
    world.advance(3 * 60 * 1000);
    const again = new Session(env, owner);
    await again.start('Premier');
    const filled = defaultModalValues(again.lastModal);
    check('a létszám, a keresett rang és a megjegyzés előtöltve', filled.wanted?.[0] === '2' && filled.scope?.[0] === 'any' && filled.note === 'Mikrofon kell, jó hangulat', JSON.stringify(filled));
    check('a leírás jelzi, honnan jön', JSON.stringify(again.lastModal).includes('A legutóbbi keresésed alapján kitöltve'));
    await again.submitModal();
    check('egy kattintással kimegy', /Kint van a keresésed/.test(again.view?.text() ?? ''), again.view?.text());
    const other = new Session(env, owner);
    world.advance(3 * 60 * 1000);
    await other.start('Versengő');
    const otherMode = defaultModalValues(other.lastModal);
    check('másik módnál nem tölt elő', (otherMode.wanted ?? []).length === 0 && otherMode.note === '', JSON.stringify(otherMode));
    check('a hirdetés a megjegyzéssel ment ki', adOf(channels.premier).text().includes('Mikrofon kell'));
    noTrouble(world);
  });

  await section('Q2 rangszerep nélkül a legutóbb választott rang töltődik elő', async () => {
    const { env, role, world, manager } = await fresh();
    const noRank = env.world.addMember('Rangtalan', { roleIds: [role('Premier').id] });
    const s = new Session(env, noRank);
    await s.start('Premier');
    const rankKey = s.lastModal.components.find((label) => label.component?.custom_id === 'rank').component.options[3].value;
    await s.submitModal({ wanted: ['1'], rank: [rankKey], scope: ['same'] });
    const [post] = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    await manager.finish(post.id, 'closed', { reason: 'owner' });
    world.advance(3 * 60 * 1000);
    const again = new Session(env, noRank);
    await again.start('Premier');
    const filled = defaultModalValues(again.lastModal);
    check('a rang és a „pontosan ugyanolyat” megmarad', filled.rank?.[0] === rankKey && filled.scope?.[0] === 'same', JSON.stringify(filled));
    noTrouble(world);
  });

  await section('Q3 saját, jelentkező nélküli keresés mellett jelentkezés: a saját magától lezárul', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const a = make('A'); const b = make('B');
    await postSearch(env, a, { overrides: { wanted: ['2'] } });
    const adA = adOf(channels.premier);
    await postSearch(env, b, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    const adB = adOf(channels.versengo);
    const s = new Session(env, a);
    await s.click('Csatlakozom', adB);
    check('a jelentkezés sikerült, és jelzi a lezárást', /Csatlakoztál/.test(s.view.text()) && /keresésedet \(\[#\d+\]\(https:/.test(s.view.text()) && /lezártam/.test(s.view.text()), s.view.text());
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('csak a B keresése nyitott, benne A', open.length === 1 && open[0].ownerId === b.id && open[0].members.some((m) => m.id === a.id), JSON.stringify(open.map((p) => p.ownerId)));
    check('A régi hirdetése az okkal zárult', /csatlakozott egy másik kereséshez/.test(adA.text()), adA.text());
    world.advance(3 * 60 * 1000);
    noTrouble(world);
  });

  await section('Q4 saját keresés jelentkezőkkel: nem zárja le, érthető üzenet', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const a = make('A'); const b = make('B'); const c = make('C');
    await postSearch(env, a, { overrides: { wanted: ['2'] } });
    await new Session(env, c).click('Csatlakozom', adOf(channels.premier));
    await postSearch(env, b, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    const s = new Session(env, a);
    await s.click('Csatlakozom', adOf(channels.versengo));
    check('nem jelentkezik, a Kezelés gombra utal', /jelentkezőkkel/.test(s.view.text()) && /Kezelés/.test(s.view.text()), s.view.text());
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('mindkét keresés nyitott marad', open.length === 2, `${open.length}`);
    noTrouble(world);
  });

  await section('Q5 máshová jelentkezett: Átjelentkezem gomb', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const o1 = make('O1'); const o2 = make('O2'); const j = make('J');
    await postSearch(env, o1, { overrides: { wanted: ['2'] } });
    const ad1 = adOf(channels.premier);
    await postSearch(env, o2, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    const ad2 = adOf(channels.versengo);
    const s = new Session(env, j);
    await s.click('Csatlakozom', ad1);
    await s.click('Csatlakozom', ad2);
    check('megkérdezi, átjelentkezik-e (linkkel)', /Átjelentkezel ide/.test(s.view.text()) && /\]\(https:/.test(s.view.text()) && s.view.controls().some((c) => c.label === 'Átjelentkezem'), s.view.text());
    check('kérdés közben még az elsőn van', ad1.text().includes(j.id) && !ad2.text().includes(j.id));
    const confirm = s.view;
    await s.click('Átjelentkezem');
    check('a kérdés helyén az eredmény', s.view === confirm && /Csatlakoztál/.test(confirm.text()) && /Kiléptél a\(z\) \[#\d+\]/.test(confirm.text()), confirm.text());
    check('az elsőből kilépett, a másodikon van', !ad1.text().includes(j.id) && ad2.text().includes(j.id), `${ad1.text()} || ${ad2.text()}`);
    const posts = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('a két keresés nyitott, J csak a másodikban', posts.length === 2 && posts.filter((p) => p.members.some((m) => m.id === j.id)).map((p) => p.ownerId).join() === o2.id);
    // Mégse: marad, ahol volt
    const k = make('K');
    const ks = new Session(env, k);
    await ks.click('Csatlakozom', ad1);
    await ks.click('Csatlakozom', ad2);
    await ks.click('Mégse');
    check('Mégse: marad az elsőn', ad1.text().includes(k.id) && !ad2.text().includes(k.id));
    noTrouble(world);
  });

  await section('Q6 átjelentkezés rangeltéréssel: egy megerősítés után kész', async () => {
    const { env, make, world, channels } = await fresh();
    const o1 = make('O1'); const o2 = make('O2', 'Premier 25k'); const j = make('J');
    await postSearch(env, o1, { overrides: { wanted: ['2'] } });
    const ad1 = adOf(channels.premier);
    await postSearch(env, o2, { overrides: { wanted: ['2'], scope: ['same'] } });
    const ad2 = adOf(channels.premier);
    const s = new Session(env, j);
    await s.click('Csatlakozom', ad1);
    await s.click('Csatlakozom', ad2);
    await s.click('Átjelentkezem');
    check('rangeltérésnél megerősítést kér, és az is átjelentkezés', /Biztosan jelentkezel/.test(s.view.text()) && s.view.controls().some((c) => /switchok/.test(c.customId ?? '')), `${s.view.text()} ${JSON.stringify(s.view.controls())}`);
    check('a megerősítésig még az elsőn van', ad1.text().includes(j.id) && !ad2.text().includes(j.id));
    await s.click('Igen, csatlakozom');
    check('átjelentkezett', !ad1.text().includes(j.id) && ad2.text().includes(j.id) && /Kiléptél/.test(s.view.text()), s.view.text());
    noTrouble(world);
  });

  await section('Q7 két tag egyszerre jelentkezik át egymás keresésére (nincs holtpont)', async () => {
    const { env, make, world, channels } = await fresh();
    const o1 = make('O1'); const o2 = make('O2'); const a = make('A'); const b = make('B');
    await postSearch(env, o1, { overrides: { wanted: ['3'] } });
    const ad1 = adOf(channels.premier);
    await postSearch(env, o2, { mode: 'Versengő', overrides: { wanted: ['3'] } });
    const ad2 = adOf(channels.versengo);
    const sa = new Session(env, a); const sb = new Session(env, b);
    await sa.click('Csatlakozom', ad1);
    await sb.click('Csatlakozom', ad2);
    await sa.click('Csatlakozom', ad2);
    await sb.click('Csatlakozom', ad1);
    const done = await Promise.race([
      Promise.all([sa.click('Átjelentkezem'), sb.click('Átjelentkezem')]).then(() => true),
      sleep(5000).then(() => false),
    ]);
    check('mindkettő befejeződik', done);
    check('A a másodikon, B az elsőn', ad2.text().includes(a.id) && !ad1.text().includes(a.id) && ad1.text().includes(b.id) && !ad2.text().includes(b.id), `${ad1.text()} || ${ad2.text()}`);
    noTrouble(world);
  });

  await section('Q8 máshová jelentkezett: „Kilépek és új keresést indítok”', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const o1 = make('O1'); const j = make('J');
    await postSearch(env, o1, { overrides: { wanted: ['2'] } });
    const ad1 = adOf(channels.premier);
    const s = new Session(env, j);
    await s.click('Csatlakozom', ad1);
    await s.start('Versengő');
    await s.click('Kilépek és új keresést indítok');
    check('rögtön megnyílik az űrlap', Boolean(s.lastModal), s.view?.text());
    check('az űrlap bezárásáig még jelentkező', ad1.text().includes(j.id));
    await s.submitModal({ wanted: ['2'] });
    check('kint az új keresés, jelzi a kilépést', /Kint van a keresésed/.test(s.view.text()) && /Kiléptél a\(z\) \[#\d+\]/.test(s.view.text()), s.view.text());
    check('az elsőből kilépett', !ad1.text().includes(j.id), ad1.text());
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('két nyitott keresés, J a saját keresője', open.length === 2 && open.some((p) => p.ownerId === j.id) && !open.find((p) => p.ownerId === o1.id).members.some((m) => m.id === j.id));
    noTrouble(world);
  });

  // ---------- ÉRTESÍTÉS: RANG SZERINTI PING, CSENDES CSATORNA, „SZÓLJ, HA KERESNEK” (2026-11-29) ----------
  const pingedIn = (ad) => [...(ad.text().match(/^🔔 (.*)$/m)?.[1] ?? '').matchAll(/<@&(\d+)>/g)].map((m) => m[1]);
  const flush = async (manager) => { await manager.alertsInflight; await sleep(5); };

  await section('N1 rang szerinti keresés: csak a rangok kapnak pinget, a @mód nem', async () => {
    const { env, role, make, world, channels } = await fresh();
    const owner = make('Owner', 'Premier 10k');
    const s = await postSearch(env, owner, { overrides: { wanted: ['2'], scope: ['similar'] } });
    const roles = pingedIn(adOf(channels.premier));
    check('a kereső rangja és a hozzá legközelebbi (magasabb) rang', roles.length === 2 && roles[0] === role('Premier 10k').id && roles[1] === role('Premier 15k').id, JSON.stringify(roles));
    check('a @Premier nem kapott pinget', !roles.includes(role('Premier').id));
    check('a létrehozás-nézet ugyanezt mutatja', s.view.text().includes(`<@&${role('Premier 10k').id}>`) && !s.view.text().includes(`<@&${role('Premier').id}>`), s.view.text());
    noTrouble(world);
  });

  await section('N2 „Bármilyet” keresés és rang nélküli kereső: a @mód kap pinget', async () => {
    const { env, role, make, world, channels } = await fresh();
    await postSearch(env, make('Any', 'Premier 10k'), { overrides: { wanted: ['2'], scope: ['any'] } });
    check('„Bármilyet”: @Premier', pingedIn(adOf(channels.premier)).join() === role('Premier').id, adOf(channels.premier).text());
    const noRank = world.addMember('NoRank', { roleIds: [role('Versengő').id] });
    await postSearch(env, noRank, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    check('rang nélkül: @Versengő', pingedIn(adOf(channels.versengo)).join() === role('Versengő').id, adOf(channels.versengo).text());
    noTrouble(world);
  });

  await section('N3 csendes csatorna: 5 percen belül ugyanaz a rang nem kap újra pinget', async () => {
    const { env, role, make, world, channels } = await fresh();
    await postSearch(env, make('A'), { overrides: { wanted: ['2'], scope: ['any'] } });
    const second = await postSearch(env, make('B'), { overrides: { wanted: ['2'], scope: ['any'] } });
    const ad = adOf(channels.premier);
    check('a második ping nélkül ment ki', pingedIn(ad).length === 0 && !/^🔔/m.test(ad.text()), ad.text());
    check('a kereső megtudja, miért, és hány másik fut', /Ping nélkül ment ki/.test(second.view.text()) && /1 másik Premier-keresés fut/.test(second.view.text()) && /Újra értesít/.test(second.view.text()), second.view.text());
    world.advance(5 * 60 * 1000 + 1000);
    await postSearch(env, make('C'), { overrides: { wanted: ['2'], scope: ['any'] } });
    check('5 perc után újra van ping', pingedIn(adOf(channels.premier)).join() === role('Premier').id);
    noTrouble(world);
  });

  await section('N4 „Szólj, ha keresnek”: feliratkozás a hirdetés gombjáról, célzott privát üzenet', async () => {
    const { env, role, make, world, manager, channels } = await fresh();
    const first = make('Első', 'Premier 10k');
    await postSearch(env, first, { overrides: { wanted: ['2'], scope: ['any'] } });
    const sub = make('Feliratkozó', 'Premier 5k');
    const ss = new Session(env, sub);
    await ss.click('Szólj, ha keresnek', adOf(channels.premier));
    check('a beállítás privát nézetben nyílik, gyors gombbal', ss.view.ephemeral && /Szólj, ha keresnek/.test(ss.view.text()) && ss.view.controls().some((c) => c.label === 'Kérem: Premier'), ss.view.text());
    const settings = ss.view;
    await ss.click('Kérem: Premier');
    check('mentve, a nézet a helyén frissül', ss.view === settings && /Mentve/.test(settings.content ?? '') && /be van kapcsolva/i.test(settings.text()), `${settings.content} ${settings.text()}`);
    const far = make('Messzi', 'Premier 30k');
    const fs = new Session(env, far);
    await fs.click('Szólj, ha keresnek', adOf(channels.premier));
    await fs.select('Melyik módokról szóljak?', ['premier', 'versengo']);
    const pinged = make('Pingelt', 'Premier 10k');
    const ps = new Session(env, pinged);
    await ps.click('Szólj, ha keresnek', adOf(channels.premier));
    await ps.select('Melyik módokról szóljak?', ['premier']);
    const busy = make('Foglalt', 'Premier 5k');
    const bs = new Session(env, busy);
    await bs.click('Szólj, ha keresnek', adOf(channels.premier));
    await bs.click('Kérem: Premier');
    await bs.click('Csatlakozom', adOf(channels.premier));
    for (const m of [sub, far, pinged, busy]) m.user.dms.length = 0;

    world.advance(3 * 60 * 1000);
    const owner = make('Kereső', 'Premier 10k');
    const os = await postSearch(env, owner, { overrides: { wanted: ['3'], scope: ['similar'], note: 'Esti meccs' } });
    await flush(manager);
    const dm = sub.user.dms[0];
    check('a tartományba eső, nem pingelt feliratkozó privát üzenetet kap', sub.user.dms.length === 1 && /Premier/.test(dm.content) && /Esti meccs/.test(dm.content) && dm.components?.length === 1, JSON.stringify(sub.user.dms));
    check('a tartományon kívüli nem kap', far.user.dms.length === 0);
    check('akit a rangja miatt pingeltek, külön üzenetet nem kap', pinged.user.dms.length === 0);
    check('aki épp másik keresésben van, nem kap', busy.user.dms.length === 0);
    check('a kereső nézete jelzi a privát üzeneteket', /1 tag privát üzenetet kap/.test(os.view.text()), os.view.text());
    const post = (await manager.listPosts(world.guild.id, { statuses: ['open'] })).find((item) => item.ownerId === owner.id);
    check('a címzett a hirdetéssel mentve', JSON.stringify(post.meta.alerted) === JSON.stringify([sub.id]), JSON.stringify(post.meta.alerted));

    // 20 percen belül nem kap újat; leiratkozás után sem
    world.advance(3 * 60 * 1000);
    await postSearch(env, make('Harmadik', 'Premier 5k'), { overrides: { wanted: ['2'], scope: ['similar'] } });
    await flush(manager);
    check('20 percen belül nem kap újabb üzenetet', sub.user.dms.length === 1, `${sub.user.dms.length}`);
    const ls = new Session(env, sub);
    await ls.click('Szólj, ha keresnek', adOf(channels.premier));
    await ls.click('Kikapcsolom');
    check('kikapcsolás', /Kikapcsolva/.test(ls.view.content ?? '') && /ki van kapcsolva/i.test(ls.view.text()), `${ls.view.content} ${ls.view.text()}`);
    check('a feliratkozás elmentve (újraindítás után is)', !(await new (require(src('services/lfgAlerts.js')).LfgAlerts)({ modeKeys: ['premier', 'versengo'] }).get(world.guild.id, sub.id))
      && (await new (require(src('services/lfgAlerts.js')).LfgAlerts)({ modeKeys: ['premier', 'versengo'] }).get(world.guild.id, far.id))?.modes.join() === 'premier,versengo');
    noTrouble(world);
  });

  await section('N5 „Szólj, ha keresnek”: éjszakai csend, tiltott DM, újra értesítés', async () => {
    const { env, make, world, manager, channels } = await fresh();
    await postSearch(env, make('Első'), { overrides: { wanted: ['2'], scope: ['any'] } });
    const sub = make('Fel', 'Premier 5k'); const closed = make('Zárt', 'Premier 5k');
    for (const m of [sub, closed]) {
      const x = new Session(env, m);
      await x.click('Szólj, ha keresnek', adOf(channels.premier));
      await x.click('Kérem: Premier');
    }
    closed.user.dmFails = true;
    manager.alerts.isQuiet = () => true;
    world.advance(3 * 60 * 1000);
    const owner = make('Kereső', 'Premier 10k');
    await postSearch(env, owner, { overrides: { wanted: ['3'], scope: ['similar'] } });
    await flush(manager);
    check('éjjel nem megy üzenet', sub.user.dms.length === 0);
    manager.alerts.isQuiet = () => false;
    world.advance(21 * 60 * 1000);
    const os = new Session(env, owner);
    await os.click('Kezelés', adOf(channels.premier));
    await os.click('Újra értesít');
    await flush(manager);
    check('az újra értesítés a még nem értesített feliratkozónak szól', sub.user.dms.length === 1, `${sub.user.dms.length} ${os.view?.content}`);
    const bump = [...channels.premier.messages.cache.values()].find((m) => /^🔔 .*játékos kell!/u.test(m.content ?? ''));
    await os.click('Kezelés', adOf(channels.premier)); await os.click('Lezárás');
    world.advance(6 * 60 * 1000); await manager.removeClosedCards();
    check('az újra értesítés üzenete a kártyával együtt törlődik', bump?.deleted === true, String(bump?.content));
    check('akinek a DM-je tiltva, arról a feliratkozás lekerül', !(await manager.alerts.get(world.guild.id, closed.id)));
    world.console.length = 0;
    noTrouble(world);
  });

  await section('N6 rang nélküli feliratkozó: csak a „Bármilyet” keresésekről', async () => {
    const { env, role, make, world, manager, channels } = await fresh();
    await postSearch(env, make('Első'), { overrides: { wanted: ['2'], scope: ['any'] } });
    const noRank = world.addMember('Rangtalan', { roleIds: [] });
    const x = new Session(env, noRank);
    await x.click('Szólj, ha keresnek', adOf(channels.premier));
    check('a nézet szól, hogy rang nélkül csak a „Bármilyet” keresésekről', /nincs rangod beállítva/.test(x.view.text()), x.view.text());
    await x.click('Kérem: Premier');
    world.advance(3 * 60 * 1000);
    await postSearch(env, make('Rangos', 'Premier 10k'), { overrides: { wanted: ['2'], scope: ['similar'] } });
    await flush(manager);
    check('rang szerinti keresésről nem kap', noRank.user.dms.length === 0);
    world.advance(21 * 60 * 1000);
    await postSearch(env, make('Bárki', 'Premier 10k'), { overrides: { wanted: ['2'], scope: ['any'] } });
    await flush(manager);
    check('„Bármilyet” keresésről kap', noRank.user.dms.length === 1, `${noRank.user.dms.length}`);
    noTrouble(world);
  });

  // ---------- PREMIER RANGTÁBLÁK (2026-11-29) ----------
  await section('R1 Premier rangtábla-emojik: csak a hiányzók kerülnek fel, a hirdetésen és az űrlapon a táblák', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { ensurePremierPlates } = require(src('services/premierPlates.js'));
    const { Collection } = require('discord.js');
    const stored = new Collection();
    let created = 0;
    const fakeApp = {
      emojis: {
        async fetch() { return stored; },
        async create({ attachment, name }) {
          created += 1;
          const ok = Buffer.isBuffer(attachment) && attachment.length > 0 && attachment.length < 256 * 1024;
          const emoji = { id: `90000000000000000${created}`, name, ok };
          stored.set(emoji.id, emoji);
          return emoji;
        },
      },
    };
    stored.set('8000', { id: '8000', name: 'cs2hun_premier_v1_gold' });
    const plates = await ensurePremierPlates({ application: fakeApp });
    check('hét tábla, a meglévő aranyat nem töltötte fel újra', plates.size === 7 && created === 6 && plates.get('gold').id === '8000', `${plates.size} ${created}`);
    check('a feltöltött képek érvényes, 256 kB alatti PNG-k', [...stored.values()].filter((emoji) => emoji.ok !== undefined).every((emoji) => emoji.ok));
    await ensurePremierPlates({ application: fakeApp });
    check('másodszor nem tölt fel semmit', created === 6, String(created));

    const { LfgRankDirectory } = require(src('services/lfgRanks.js'));
    const directory = new LfgRankDirectory(world.client);
    directory.premierPlates = plates;
    directory.decorate(env.directory);
    const owner = make('Owner', 'Premier 10k');
    const s = new Session(env, owner);
    await s.start('Premier');
    const rankOptions = s.lastModal.components.find((label) => label.component?.custom_id === 'rank').component.options;
    check('az űrlap rangjainál a táblák', rankOptions.every((option) => String(option.emoji?.name ?? '').startsWith('cs2hun_premier_v1_')), JSON.stringify(rankOptions.map((o) => o.emoji)));
    await s.submitModal({ wanted: ['2'] });
    const t = adOf(channels.premier).text();
    check('a hirdetésen a keresett rangok előtt a táblák', /\*\*Keresett rang:\*\* .*<:cs2hun_premier_v1_/.test(t), t);
    const plain = JSON.stringify(require('../../src/services/lfgCard').buildAdCard((await manager.listPosts(world.guild.id, { statuses: ['open'] }))[0]).components[1].toJSON());
    check('kép nélkül a kereső rangja előtt a kék (10K) tábla', plain.includes(`<:cs2hun_premier_v1_blue:${plates.get('blue').id}>`), plain);
    noTrouble(world);
  });

  // ---------- WEBOLDAL: ÉLŐ CSAPATKERESÉSEK (2026-11-29) ----------
  await section('W1 a weboldalra küldött nyitott keresések: csak a nyilvános adatok, a lezárt nem kerül ki', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner', 'Premier 20k'); const a = make('A', 'Premier 15k');
    await postSearch(env, owner, { overrides: { wanted: ['3'], note: 'Titkos megjegyzés' } });
    await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
    const other = make('Masik');
    const os = await postSearch(env, other, { mode: 'Szárnysegéd' });
    let list = await manager.publicSnapshot(world.guild.id);
    const premier = list.find((post) => post.mode === 'premier');
    check('mindkét nyitott keresés kint van', list.length === 2, JSON.stringify(list.map((post) => post.mode)));
    check('mód, létszám, helyek a rangtábla sávjával', premier.modeLabel === 'Premier' && premier.need === 2 && premier.filled === 3 && premier.size === 5
      && premier.slots[0].kind === 'owner' && premier.slots[0].tier === 'pink' && premier.slots.some((slot) => slot.kind === 'member' && slot.tier === 'purple')
      && premier.slots.filter((slot) => slot.kind === 'empty').length === 2, JSON.stringify(premier.slots));
    check('a hirdetés linkje', /^https:\/\/discord\.com\/channels\/\d+\/\d+\/\d+$/.test(premier.url), premier.url);
    // A Discord-avatar címében mindig benne van a tag azonosítója (mint a weboldal toplistáin); máshol nem lehet.
    const json = JSON.stringify(list.map((post) => ({ ...post, slots: post.slots.map(({ avatar, ...slot }) => slot) })));
    check('a megjegyzés és (az avatar címén kívül) a Discord-azonosítók nem kerülnek ki', !json.includes('Titkos megjegyzés') && !json.includes(owner.id) && !json.includes(a.id), json);
    check('csak Discord-CDN avatar', list.every((post) => post.slots.every((slot) => !slot.avatar || slot.avatar.startsWith('https://cdn.discordapp.com/'))));
    await os.click('Kezelés', adOf(channels.szarnyseged));
    await os.click('Lezárás');
    list = await manager.publicSnapshot(world.guild.id);
    check('a lezárt keresés már nincs kint', list.length === 1 && list[0].mode === 'premier', JSON.stringify(list.map((post) => post.mode)));
    noTrouble(world);
  });

  // ---------- RUSH MÓD (2026-11-29) ----------
  await section('RU1 Rush: beállítás nélkül érthető válasz; beállítva rang nélküli, 3 fős keresés', async () => {
    const { env, make, world, manager } = await fresh();
    const owner = make('Owner'); const a = make('A'); const b = make('B');
    const before = new Session(env, owner);
    await before.start('Rush');
    check('beállítás nélkül nem nyílik űrlap, érthető üzenet', !before.lastModal && /Roham csapatkeresés még nincs beállítva/.test(before.view?.text() ?? ''), before.view?.text());
    // Az /admin rush-beallitas eredménye: csatorna és módrang a csapatkereső beállításában.
    const rushChannel = world.addTextChannel({ name: 'rush-kereso', parentId: '5000000000000000001' });
    const rushRole = world.addRole('Rush');
    const { setJsonState } = require(src('database.js'));
    await setJsonState(`lfg_config:${world.guild.id}`, { channels: { rush: rushChannel.id }, modeRoles: { rush: rushRole.id } });
    manager.configCache.clear();
    await manager.getConfig(world.guild.id);
    env.directory.modes.rush.modeRoleId = env.directory.modes.rush.modeRoleId ?? rushRole.id;
    const s = new Session(env, owner);
    await s.start('Rush');
    const fields = (s.lastModal?.components ?? []).map((label) => label.component?.custom_id);
    check('az űrlapon nincs rang és keresett rang, csak létszám (1–2), időpont, megjegyzés', fields.join() === 'wanted,when,note'
      && s.lastModal.components[0].component.options.length === 2, JSON.stringify(fields));
    await s.submitModal({ wanted: ['2'] });
    const ad = [...rushChannel.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).slice(-1)[0];
    check('a hirdetés a Roham csatornájában, a @Roham rangot pingeli', ad && ad.text().includes(`<@&${rushRole.id}>`) && /Még 2 játékos kell/.test(ad.text()), ad?.text());
    check('a kereső sora rang nélkül, nincs rangtipp', ad.text().includes(`<@${owner.id}>`) && !/nincs megadott rang/.test(ad.text()) && !/Add meg a rangodat/.test(s.view.text()), `${ad.text()} || ${s.view.text()}`);
    const post = (await manager.listPosts(world.guild.id, { statuses: ['open'] })).find((item) => item.mode === 'rush');
    const { lobbyData } = require(src('services/lfgCard.js'));
    const lobby = lobbyData(post);
    check('a lobbi-képen 3 hely, rang-címke nélkül', lobby.size === 3 && lobby.slots.length === 3 && lobby.slots.every((slot) => slot.ranked === false || slot.kind === 'empty'), JSON.stringify(lobby.slots));
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    check('a jelentkezőnek nincs rangtipp', /Csatlakoztál \(2\/3\)/.test(as.view.text()) && !/Nincs rangod beállítva/.test(as.view.text()), as.view.text());
    await new Session(env, b).click('Csatlakozom', ad);
    const room = voiceRooms(world).slice(-1)[0];
    check('3 fővel kész a csapat, 3 fős privát szoba', /megvan a csapat/i.test(ad.text()) && room?.userLimit === 3, `${ad.text()} ${room?.userLimit}`);
    const snapshot = await manager.publicSnapshot(world.guild.id);
    check('a weboldalra is rang nélkülinek megy', snapshot.every((item) => item.mode !== 'rush' || item.ranked === false));
    noTrouble(world);
  });

  // ---------- HANGSZOBA-KÖVETÉS ----------
  await section('V1 a kereső hangszobája a hirdetésen', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    const lounge = world.addVoiceChannel({ name: 'Társalgó 1', parentId: PARENT });
    world.moveToVoice(owner, lounge);
    const s = await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    check('a hirdetés mutatja a szobát', ad.text().includes(`<#${lounge.id}>`) && /Hangszoba/.test(ad.text()), ad.text());
    check('a létrehozás-nézet is jelzi', s.view.text().includes(`<#${lounge.id}>`), s.view.text());
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    check('a jelentkező megkapja, hol vár a kereső', as.view.text().includes(`<#${lounge.id}>`), as.view.text());
    noTrouble(world);
  });

  await section('V2 szobaváltás követése (belép, átlép, kilép)', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    check('nincs szoba, a hirdetés nem említ hangszobát', !/Hangszoba/.test(ad.text()));
    const lobby = world.addVoiceChannel({ name: '➕ | létrehozás', parentId: PARENT, lobby: true });
    const room1 = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
    const room2 = world.addVoiceChannel({ name: 'Csapat 2', parentId: PARENT, managed: true, userLimit: 5 });
    world.moveToVoice(owner, lobby);
    await sleep(60);
    check('a „létrehozás” csatorna nem jelenik meg', !/Hangszoba/.test(ad.text()), ad.text());
    world.moveToVoice(owner, room1);
    await sleep(60);
    check('a Csapat 1 megjelent', ad.text().includes(`<#${room1.id}>`), ad.text());
    world.moveToVoice(owner, room2);
    await sleep(60);
    check('átlépés után a Csapat 2 látszik', ad.text().includes(`<#${room2.id}>`) && !ad.text().includes(`<#${room1.id}>`), ad.text());
    world.moveToVoice(owner, null);
    await sleep(60);
    check('kilépés után eltűnt', !/Hangszoba/.test(ad.text()), ad.text());
    const edits = world.events.filter((e) => e.type === 'edit' && e.messageId === ad.id).length;
    check('szűkszavú frissítés (nincs felesleges szerkesztés)', edits <= 5, `${edits} szerkesztés`);
    // szomszéd nem keresők mozgása nem okoz szerkesztést
    const other = make('Más');
    const before = world.events.length;
    world.moveToVoice(other, room1); world.moveToVoice(other, null);
    await sleep(60);
    check('nem kereső mozgása nem frissít hirdetést', world.events.length === before, `${world.events.length - before} esemény`);
    noTrouble(world);
  });

  await section('V2b kihagyott hangállapot-esemény: a takarítás rendbe teszi', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
    // esemény nélkül kerül a szobába (pl. újraindítás közben)
    owner.voice = { channelId: room.id, channel: room };
    room.members.set(owner.id, owner);
    await manager.sweep();
    await sleep(80);
    check('a takarítás után a hirdetés mutatja a szobát', ad.text().includes(`<#${room.id}>`), ad.text());
    const edits = world.events.filter((e) => e.type === 'edit' && e.messageId === ad.id).length;
    await manager.sweep();
    await sleep(80);
    check('a következő takarítás nem szerkeszti feleslegesen', world.events.filter((e) => e.type === 'edit' && e.messageId === ad.id).length === edits);
  });

  await section('V3 mely szobák nem jelennek meg', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const afk = world.addVoiceChannel({ name: 'AFK', parentId: PARENT });
    world.guild.afkChannelId = afk.id;
    const hidden = world.addVoiceChannel({ name: 'Rejtett', parentId: PARENT, hidden: true });
    const privateRoom = world.addVoiceChannel({ name: 'Csapat · Valaki', parentId: PARENT });
    await privateRoom.permissionOverwrites.edit(world.guild.roles.everyone.id, { Connect: false });
    for (const room of [afk, hidden, privateRoom]) {
      world.moveToVoice(owner, room);
      await sleep(60);
      check(`„${room.name}” nem jelenik meg`, !/Hangszoba/.test(ad.text()), ad.text());
    }
  });

  await section('V3b rangokhoz kötött hozzáférés: a mód kategóriájában lévő ideiglenes szoba látszik', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const gated = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5, hidden: true });
    world.moveToVoice(owner, gated);
    await sleep(60);
    check('a mód kategóriájában lévő, rangokhoz kötött csapat-szoba látszik', ad.text().includes(`<#${gated.id}>`), ad.text());
    const elsewhere = world.addVoiceChannel({ name: 'Csapat 1', parentId: '777', managed: true, userLimit: 5, hidden: true });
    world.moveToVoice(owner, elsewhere);
    await sleep(60);
    check('másik kategóriában lévő, nem nyilvános szoba nem látszik', !/Hangszoba/.test(ad.text()), ad.text());
    const locked = world.addVoiceChannel({ name: 'Csapat 2', parentId: PARENT, managed: true, userLimit: 5, hidden: true });
    await locked.permissionOverwrites.edit(world.guild.roles.everyone.id, { Connect: false });
    world.moveToVoice(owner, locked);
    await sleep(60);
    check('lezárt (Connect tiltva) ideiglenes szoba nem látszik', !/Hangszoba/.test(ad.text()), ad.text());
  });

  // ---------- LEJÁRAT ÉS HANGCSATORNA ----------
  const HOLD_TEXT = /amíg a kereső hangcsatornában van, nem jár le/;
  const postOf = async (manager, ad) => manager.getPost(Number((ad.text().match(/Keresés #(\d+)/) || [])[1]));
  const isOpenAd = (ad) => ad.controls().some((c) => c.label === 'Csatlakozom');

  await section('H1 amíg a kereső hangcsatornában ül, a keresés nem jár le', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    check('hangcsatorna nélkül a hirdetés visszaszámol', /lejár <t:\d+:R>/.test(ad.text()) && !HOLD_TEXT.test(ad.text()), ad.text());
    const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 2 });
    world.moveToVoice(owner, room);
    await sleep(60);
    check('belépés után: „nem jár le, amíg hangcsatornában van”', HOLD_TEXT.test(ad.text()) && !/lejár <t:/.test(ad.text()), ad.text());
    world.advance(25 * 60 * 1000); await manager.sweep();
    check('a 20 perces lejárat után is nyitott', isOpenAd(ad) && HOLD_TEXT.test(ad.text()), ad.text());
    world.advance(2 * 60 * 60 * 1000); await manager.sweep();
    check('2 óra múlva is nyitott', isOpenAd(ad), ad.text());
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    check('az eredeti lejárat után is lehet jelentkezni', ad.text().includes(`<@${a.id}>`) && isOpenAd(ad), `${ad.text()} | ${as.view?.text()}`);
    const os = new Session(env, owner);
    await os.click('Kezelés', ad);
    check('a kezelőpanel is jelzi', /Nyitott, amíg a kereső hangcsatornában van, nem jár le/.test(os.view.text()), os.view.text());
    // átlépés másik (nem mutatható, zárt) szobába: továbbra sem jár le
    const closedRoom = world.addVoiceChannel({ name: 'Zárt', parentId: '777', hidden: true });
    await closedRoom.permissionOverwrites.edit(world.guild.roles.everyone.id, { Connect: false });
    world.moveToVoice(owner, closedRoom);
    await sleep(60);
    world.advance(30 * 60 * 1000); await manager.sweep();
    check('zárt szobában ülve sem jár le (bármelyik hangcsatorna számít)', isOpenAd(ad) && HOLD_TEXT.test(ad.text()) && !/Hangszoba/.test(ad.text()), ad.text());
    // kilépés: 10 perc türelmi idő
    world.moveToVoice(owner, null);
    await sleep(60);
    const post = await postOf(manager, ad);
    const left = post.expiresAt - Date.now();
    check('kilépés után újra visszaszámol, kb. 10 percet', /lejár <t:\d+:R>/.test(ad.text()) && left > 9 * 60 * 1000 && left <= 10 * 60 * 1000, `${ad.text()} | ${left}`);
    world.advance(5 * 60 * 1000); await manager.sweep();
    check('5 perccel a kilépés után még nyitott', isOpenAd(ad), ad.text());
    // visszalép, majd újra kilép: a türelmi idő újraindul
    world.moveToVoice(owner, room);
    await sleep(60);
    check('visszalépve újra nem jár le', HOLD_TEXT.test(ad.text()), ad.text());
    world.advance(20 * 60 * 1000); await manager.sweep();
    world.moveToVoice(owner, null);
    await sleep(60);
    world.advance(9 * 60 * 1000); await manager.sweep();
    check('a második kilépés után 9 perccel még nyitott', isOpenAd(ad), ad.text());
    world.advance(2 * 60 * 1000); await manager.sweep();
    check('a türelmi idő után lejár', /lejárt/.test(ad.text()) && ad.controls().length === 0, ad.text());
    noTrouble(world);
  });

  await section('H2 hangcsatornában kiírt keresés; kihagyott kilépés-esemény (pl. újraindítás)', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
    world.moveToVoice(owner, room);
    const s = await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    check('a hirdetés rögtön „nem jár le”', HOLD_TEXT.test(ad.text()), ad.text());
    check('a létrehozás-nézet is jelzi (tegezve)', /amíg hangcsatornában vagy, nem jár le/.test(s.view.text()), s.view.text());
    // esemény nélkül kerül ki a hangcsatornából
    room.members.delete(owner.id);
    owner.voice = { channelId: null, channel: null };
    world.advance(30 * 60 * 1000); await manager.sweep();
    check('nem zárul le azonnal, türelmi időt kap', isOpenAd(ad) && /lejár <t:\d+:R>/.test(ad.text()), ad.text());
    world.advance(11 * 60 * 1000); await manager.sweep();
    check('a türelmi idő után lejár', /lejárt/.test(ad.text()) && ad.controls().length === 0, ad.text());
    noTrouble(world);
  });

  await section('H3 a hangcsatornában ülő keresése: a deploy előtt kiírt hirdetés is átáll', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const room = world.addVoiceChannel({ name: 'Társalgó', parentId: '777' });
    // esemény nélkül kerül a hangcsatornába (a régi kód idején lépett be)
    owner.voice = { channelId: room.id, channel: room };
    room.members.set(owner.id, owner);
    await manager.sweep();
    await sleep(80);
    check('a takarítás után „nem jár le”', HOLD_TEXT.test(ad.text()), ad.text());
    const edits = world.events.filter((e) => e.type === 'edit' && e.messageId === ad.id).length;
    world.advance(25 * 60 * 1000); await manager.sweep(); await sleep(80);
    check('a lejárati időn túl is nyitott, felesleges szerkesztés nélkül', isOpenAd(ad) && world.events.filter((e) => e.type === 'edit' && e.messageId === ad.id).length === edits, ad.text());
    const os = new Session(env, owner);
    await os.click('Kezelés', ad);
    await os.click('+1 óra');
    check('+1 óra hangcsatornában: érthető visszajelzés', /Meghosszabbítva\. Amíg a kereső hangcsatornában van, a keresés nem jár le; utána legkorábban <t:\d+:R>/.test(os.view.text()), os.view.text());
    noTrouble(world);
  });

  await section('H4 AFK-csatorna nem tartja nyitva; a 18 órás felső korlát marad', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const other = make('Other');
    const afk = world.addVoiceChannel({ name: 'AFK', parentId: PARENT });
    world.guild.afkChannelId = afk.id;
    world.moveToVoice(owner, afk);
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    check('AFK-ban ülve visszaszámol', /lejár <t:\d+:R>/.test(ad.text()), ad.text());
    world.advance(21 * 60 * 1000); await manager.sweep();
    check('AFK-ban ülve lejár', /lejárt/.test(ad.text()), ad.text());

    const room = world.addVoiceChannel({ name: 'Társalgó', parentId: PARENT });
    world.moveToVoice(other, room);
    world.advance(3 * 60 * 1000);
    await postSearch(env, other, { overrides: { wanted: ['2'] } });
    const ad2 = adOf(channels.premier);
    check('a második hirdetés „nem jár le”', HOLD_TEXT.test(ad2.text()), ad2.text());
    world.advance(17 * 60 * 60 * 1000); await manager.sweep();
    check('17 óra múlva még nyitott', isOpenAd(ad2), ad2.text());
    world.advance(61 * 60 * 1000); await manager.sweep();
    check('18 óra után hangcsatornában ülve is lejár', /lejárt/.test(ad2.text()) && ad2.controls().length === 0, ad2.text());
    noTrouble(world);
  });

  await section('V4 kész csapat a kereső szobájában (nem nyílik új szoba)', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
    world.moveToVoice(owner, room);
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    const before = voiceRooms(world).length;
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    check('nem nyílt új hangszoba', voiceRooms(world).length === before, `${voiceRooms(world).length} szoba`);
    check('a jelentkező a kereső szobájába kap hivatkozást', as.view.text().includes(`<#${room.id}>`), as.view.text());
    check('a hirdetés a kereső szobáját mutatja + belépés gomb', ad.text().includes(`<#${room.id}>`) && ad.controls().some((c) => /Belépés/.test(c.label) && c.url?.endsWith(room.id)), ad.text());
    const announce = lastPublic(channels.premier);
    check('a bejelentés a kereső szobáját említi, törlési szabály nélkül', announce.text().includes(`<#${room.id}>`) && !/törlődik/.test(announce.text()), announce.text());
    world.advance(60 * 60 * 1000); await manager.sweep();
    check('a kereső szobáját a bot sosem törli (1 óra üresen sem)', world.guild.channels.cache.has(room.id));
    // a szoba megszűnik (üres lett, a szobák kezelője törölte)
    await room.delete('üres');
    await sleep(60);
    check('a törölt szoba linkje eltűnt a hirdetésről', !/Hangszoba:/.test(ad.text()), ad.text());
    noTrouble(world);
  });

  await section('V5 kész csapat: nem megfelelő szoba esetén privát szoba nyílik', async () => {
    for (const [label, build] of [
      ['túl kicsi a létszámkorlát (2 < 5)', (world) => world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 2 })],
      ['másik kategória', (world) => world.addVoiceChannel({ name: 'Csapat 1', parentId: '999', managed: true, userLimit: 5 })],
      ['nem ideiglenes csapat-szoba', (world) => world.addVoiceChannel({ name: 'Társalgó', parentId: PARENT, managed: false, userLimit: 0 })],
    ]) {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const room = build(world);
      world.moveToVoice(owner, room);
      await postSearch(env, owner, { overrides: { wanted: ['1'] } });
      const ad = adOf(channels.premier);
      const base = voiceRooms(world).length;
      await new Session(env, a).click('Csatlakozom', ad);
      check(`${label}: privát szoba nyílt`, voiceRooms(world).length === base + 1 && voiceRooms(world).some((r) => r.name.startsWith('Csapat · ')), `${voiceRooms(world).map((r) => r.name)}`);
    }
  });

  await section('V6 szárnysegéd: a 2 fős szoba megfelel', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner', 'Szárnysegéd Silver'); const a = make('A', 'Szárnysegéd Gold Nova');
    const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 2 });
    world.moveToVoice(owner, room);
    const s = new Session(env, owner);
    await s.start('Szárnysegéd'); await s.submitModal({});
    const ad = adOf(channels.szarnyseged);
    const base = voiceRooms(world).length;
    await new Session(env, a).click('Csatlakozom', ad);
    check('a csapat a kereső szobájába hívódik', voiceRooms(world).length === base && ad.text().includes(`<#${room.id}>`), ad.text());
  });

  await section('V7 csatlakozáskor a jelentkezőt a bot átrakja a kereső hangszobájába', async () => {
    const { env, make, world, channels } = await fresh();
    const { DiscordLikeError } = require('./fakes.js');
    const owner = make('Owner');
    const lounge = world.addVoiceChannel({ name: 'Társalgó 1', parentId: PARENT });
    const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
    world.moveToVoice(owner, lounge);
    await postSearch(env, owner, { overrides: { wanted: ['4'] } });
    const ad = adOf(channels.premier);
    const moves = () => world.events.filter((e) => e.type === 'move');

    const inVoice = make('Hangban');
    world.moveToVoice(inVoice, waiting);
    const s1 = new Session(env, inVoice);
    await s1.click('Csatlakozom', ad);
    check('a hangban ülő jelentkező a kereső szobájába került', inVoice.voice.channelId === lounge.id && moves().length === 1, `${inVoice.voice.channelId} / ${moves().length}`);
    check('a jelentkező látja, hova került', /Átraktalak a kereső hangszobájába/.test(s1.view.text()) && s1.view.text().includes(`<#${lounge.id}>`), s1.view.text());

    const outside = make('Hangon kívül');
    const s2 = new Session(env, outside);
    await s2.click('Csatlakozom', ad);
    check('aki nincs hangban, azt nem húzza be (a Discord nem engedi), linket kap', outside.voice.channelId === null && moves().length === 1
      && s2.view.text().includes(`<#${lounge.id}>`) && /koppints rá/.test(s2.view.text()), s2.view.text());

    const denied = make('Jog nélkül');
    world.moveToVoice(denied, waiting);
    world.moveFailure = new DiscordLikeError('Missing Permissions', 50013);
    const s4 = new Session(env, denied);
    await s4.click('Csatlakozom', ad);
    world.moveFailure = null;
    check('ha az átrakás nem sikerül, a jelentkezés akkor is megvan, és linket kap', denied.voice.channelId === waiting.id && ad.text().includes(denied.id)
      && /nem sikerült átrakni/.test(s4.view.text()), s4.view.text());
    noTrouble(world);
  });

  await section('V8 átrakás: már bent ül, friss szoba, tele szoba, zárt szoba', async () => {
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const already = make('Már bent');
      const lounge = world.addVoiceChannel({ name: 'Társalgó 1', parentId: PARENT });
      world.moveToVoice(owner, lounge); world.moveToVoice(already, lounge);
      await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const s = new Session(env, already);
      await s.click('Csatlakozom', adOf(channels.premier));
      check('aki már a szobában ül, azt nem mozgatja', !world.events.some((e) => e.type === 'move') && /Már a kereső hangszobájában vagy/.test(s.view.text()), s.view.text());
      noTrouble(world, 'már bent: ');
    }
    {
      // A kereső épp átült egy másik szobába (a hirdetés még a régit mutathatja): a jelentkező oda kerül, ahol most van.
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const room1 = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
      const room2 = world.addVoiceChannel({ name: 'Csapat 2', parentId: PARENT, managed: true, userLimit: 5 });
      const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
      world.moveToVoice(owner, room1);
      await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const ad = adOf(channels.premier);
      world.moveToVoice(a, waiting);
      world.moveToVoice(owner, room2);
      await new Session(env, a).click('Csatlakozom', ad);
      check('a jelentkező a kereső mostani szobájába került', a.voice.channelId === room2.id, a.voice.channelId);
      noTrouble(world, 'friss szoba: ');
    }
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const friend = make('Haver'); const a = make('A');
      const small = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 2 });
      const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
      world.moveToVoice(owner, small); world.moveToVoice(friend, small);
      await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const ad = adOf(channels.premier);
      world.moveToVoice(a, waiting);
      const s = new Session(env, a);
      await s.click('Csatlakozom', ad);
      check('a tele szobába nem rakja át', a.voice.channelId === waiting.id && /tele van/.test(s.view.text()), s.view.text());
      noTrouble(world, 'tele szoba: ');
    }
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const locked = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
      await locked.permissionOverwrites.edit(world.guild.roles.everyone.id, { Connect: false });
      const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
      world.moveToVoice(owner, locked);
      await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const ad = adOf(channels.premier);
      world.moveToVoice(a, waiting);
      const s = new Session(env, a);
      await s.click('Csatlakozom', ad);
      check('a kereső lezárt szobájába nem rakja át (és nem is mutatja)', a.voice.channelId === waiting.id && !s.view.text().includes(`<#${locked.id}>`), s.view.text());
      noTrouble(world, 'zárt szoba: ');
    }
  });

  await section('V9 kész csapat: a kereső szobájába átrak, új privát szobába nem', async () => {
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 });
      const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
      world.moveToVoice(owner, room); world.moveToVoice(a, waiting);
      await postSearch(env, owner, { overrides: { wanted: ['1'] } });
      const s = new Session(env, a);
      await s.click('Csatlakozom', adOf(channels.premier));
      check('a csapat a kereső szobájában: a jelentkező átkerült', a.voice.channelId === room.id && /Megvan a csapat! Átraktalak/.test(s.view.text()), s.view.text());
      noTrouble(world, 'kereső szobája: ');
    }
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const elsewhere = world.addVoiceChannel({ name: 'Társalgó', parentId: PARENT });
      const waiting = world.addVoiceChannel({ name: 'Váró', parentId: PARENT });
      world.moveToVoice(owner, elsewhere); world.moveToVoice(a, waiting);
      await postSearch(env, owner, { overrides: { wanted: ['1'] } });
      const before = voiceRooms(world).length;
      const s = new Session(env, a);
      await s.click('Csatlakozom', adOf(channels.premier));
      const privateRoom = voiceRooms(world).slice(before)[0];
      check('új privát szoba nyílt, a jelentkezőt nem rakja át (a kereső nincs benne)', privateRoom && a.voice.channelId === waiting.id
        && s.view.text().includes(`A hangszoba: <#${privateRoom.id}>`), s.view.text());
      noTrouble(world, 'privát szoba: ');
    }
  });

  // ---------- LEZÁRT KÁRTYA (ARCHÍVUM) ----------
  // 2026-11-29 óta (a tulajdonos kérése) a lezárt kártya tömör, kétsoros összefoglaló: az élő keresések legyenek elöl.
  await section('L1 lejárt keresés: tömör összefoglaló a mentett nevekkel, idővel és a meghívóval', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A'); const b = make('B'); const c = make('C');
    await postSearch(env, owner, { overrides: { wanted: ['3'], note: 'Esti meccs, mikrofon kell' } });
    const ad = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', ad);
    const bs = new Session(env, b);
    await bs.click('Csatlakozom', ad);
    await bs.click('Kilépek', ad);
    world.advance(5 * 60 * 1000);
    await new Session(env, c).click('Csatlakozom', ad);
    world.advance(21 * 60 * 1000);
    await manager.sweep();
    const t = ad.text();
    check('lejártnak látszik, a kereső mentett nevével és a keresett ranggal', /\*\*Owner keresése\*\* \(.*5 000 – 19 999\) · 2 jelentkezővel/.test(t) && JSON.stringify(ad.components).includes('Premier: lejárt'), t);
    check('tömör: képcsík és három sor, nincs említés és megjegyzés', t.split('\n').length === 3 && !/<@\d+>/.test(t) && !/Esti meccs/.test(t)
      && JSON.stringify(ad.components).includes('"type":12'), t);
    check('mennyi ideig volt kint', /A keresés lejárt · \d+ percig volt kint/.test(t), t);
    check('kattintható /csapattárs meghívó (a parancs azonosítójával)', t.includes('Te is csapattársat keresel? Használd: </csapattars:1400000000000000777>'), t);
    check('a lejárt kártyán nincs gomb', ad.controls().length === 0);
    noTrouble(world);
  });

  await section('L2 jelentkező nélküli és lezárt kártya, kész csapat ideje és összefoglalója', async () => {
    {
      const { env, make, world, manager, channels } = await fresh();
      const owner = make('Owner');
      await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const ad = adOf(channels.premier);
      world.advance(21 * 60 * 1000);
      await manager.sweep();
      const t = ad.text();
      check('jelentkező nélkül: látszik, kiket vártak, és ott a meghívó', !/jelentkezővel/.test(t) && /5 000 – 19 999/.test(t) && /Használd: <\/csapattars:/.test(t), t);
      noTrouble(world, 'jelentkező nélkül: ');
    }
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      const s = await postSearch(env, owner, { overrides: { wanted: ['2'] } });
      const ad = adOf(channels.premier);
      await new Session(env, a).click('Csatlakozom', ad);
      await s.click('Kezelés', ad);
      await s.click('Lezárás');
      await s.click('Igen, lezárom');
      const t = ad.text();
      check('a kereső által lezárt kártyán a jelentkezők száma és az ok', /Owner keresése/.test(t) && JSON.stringify(ad.components).includes('Premier: lezárva') && /1 jelentkezővel/.test(t) && /A kereső lezárta a keresést/.test(t), t);
      noTrouble(world, 'lezárt: ');
    }
    {
      const { env, make, world, manager, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      await postSearch(env, owner, { overrides: { wanted: ['1'] } });
      const ad = adOf(channels.premier);
      world.advance(4 * 60 * 1000);
      await new Session(env, a).click('Csatlakozom', ad);
      const t = ad.text();
      check('kész csapat, élő szobával: teljes kártya lobbi-képpel, „4 perc alatt összeállt a csapat” + meghívó', /Keresés #\d+ · 4 perc alatt összeállt a csapat/.test(t)
        && /Használd: <\/csapattars:/.test(t) && JSON.stringify(ad.components).includes('"type":12') && ad.controls().length > 0, t);
      // A szoba törlése után a kész csapat kártyája is tömör lesz, a csapat neveivel.
      const room = voiceRooms(world).slice(-1)[0];
      world.advance(16 * 60 * 1000);
      await manager.sweep();
      const after = ad.text();
      check('a szoba törlése után tömör: képcsík és a csapat nevei', !world.guild.channels.cache.has(room.id) && /^5\/5 · Owner, A/.test(after) && JSON.stringify(ad.components).includes('Premier: megvan a csapat!')
        && after.split('\n').length === 4 && /Dicséret/.test(after) && JSON.stringify(ad.components).includes('"type":12'), after);
      noTrouble(world, 'kész: ');
    }
    {
      const { env, make, world, channels } = await fresh();
      const owner = make('Owner'); const a = make('A');
      await postSearch(env, owner, { overrides: { wanted: ['1'] } });
      await new Session(env, a).click('Csatlakozom', adOf(channels.premier));
      check('egy percen belül összeállt csapat', /egy percen belül összeállt a csapat/.test(adOf(channels.premier).text()), adOf(channels.premier).text());
    }
  });

  await section('L3 sok kilépő: a tömör kártya rövid marad', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['4'] } });
    const ad = adOf(channels.premier);
    const leavers = Array.from({ length: 8 }, (_, i) => make(`Kilépő${i}`));
    for (const member of leavers) {
      const ms = new Session(env, member);
      await ms.click('Csatlakozom', ad);
      await ms.click('Kilépek', ad);
    }
    world.advance(21 * 60 * 1000);
    await manager.sweep();
    const t = ad.text();
    check('három sor, kilépő-lista nélkül', t.split('\n').length === 3 && !leavers.some((member) => t.includes(member.id)), t);
    noTrouble(world);
  });

  await section('L5 nyitott kártya: lobbi-kép a helyekkel, alatta a jelentkezők; képhiba esetén szöveges sáv', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['3'] } });
    const ad = adOf(channels.premier);
    const gallery = () => JSON.stringify(ad.components).includes('"type":12');
    check('a nyitott kártyán lobbi-kép van, szöveges sáv nincs', gallery() && !/🟩|⬛/.test(ad.text()) && /\*\*Csapat:\*\* <@\d+>\n/.test(ad.text()) && JSON.stringify(ad.components).includes('Premier csapat: 2/5'), ad.text());
    await new Session(env, a).click('Csatlakozom', ad);
    check('jelentkezés után frissül: 3/5, a jelentkező kattintható', gallery() && /\*\*Csapat:\*\* <@\d+>, <@\d+>/.test(ad.text()) && JSON.stringify(ad.components).includes('Premier csapat: 3/5') && ad.text().includes(`<@${a.id}>`), ad.text());
    const post = (await manager.listPosts(world.guild.id, { statuses: ['open'] }))[0];
    check('a jelentkező avatarja elmentve (a lobbi-képhez)', post.members.find((member) => member.id === a.id)?.avatar?.startsWith('https://'), JSON.stringify(post.members));
    // Ha a kép nem készül el, a hirdetés akkor is frissül, a szöveges létszámsávval.
    const realRender = manager.renderLobby.bind(manager);
    manager.renderLobby = async () => null;
    const b = make('B');
    await new Session(env, b).click('Csatlakozom', ad);
    check('kép nélkül a szöveges sáv', !gallery() && /🟩🟩🟩🟩⬛/.test(ad.text()) && ad.text().includes(`<@${b.id}>`), ad.text());
    manager.renderLobby = realRender;
    noTrouble(world);
  });

  await section('L4 parancs-azonosító és a régi kártyák egyszeri frissítése', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { Collection } = require('discord.js');
    manager.commandId = null;
    check('azonosító nélkül sima szöveg a meghívó', manager.commandMention() === '`/csapattárs`');
    world.guild.commands = { cache: new Collection(), fetch: async () => new Collection([['1499', { id: '1499', name: 'csapattars' }]]) };
    await manager.resolveCommandId();
    check('az azonosítót a szerver parancsaiból lekéri', manager.commandMention() === '</csapattars:1499>', manager.commandMention());

    // Lezárt hirdetések a korábbi (régi) kártyával: a frissítés az újra cseréli őket, a nyitottat nem bántja.
    const owner = make('Owner'); const a = make('A'); const other = make('Másik');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const closedAd = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', closedAd);
    world.advance(21 * 60 * 1000);
    await manager.sweep();
    await postSearch(env, other, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    const openAd = adOf(channels.versengo);
    manager.commandId = '1555';
    const { setJsonState, getJsonState } = require(src('database.js'));
    await setJsonState('lfg_card_layout', { version: 1 });
    manager.archiveRefreshDelayMs = 0;
    const edits = (message) => world.events.filter((e) => e.type === 'edit' && e.messageId === message.id).length;
    const before = { closed: edits(closedAd), open: edits(openAd) };
    const first = await manager.refreshArchivedCards();
    check('a lezárt kártya frissült (az új azonosítóval)', first.status === 'done' && edits(closedAd) === before.closed + 1 && closedAd.text().includes('</csapattars:1555>'), JSON.stringify(first));
    check('a nyitott hirdetéshez nem nyúlt', edits(openAd) === before.open);
    check('megjegyezte, hogy kész', Number((await getJsonState('lfg_card_layout'))?.version) >= 2);
    const second = await manager.refreshArchivedCards();
    check('másodszor nem fut le', second.status === 'up_to_date' && edits(closedAd) === before.closed + 1, JSON.stringify(second));
    await setJsonState('lfg_card_layout', { version: 1 });
    manager.stop();
    const stopped = await manager.refreshArchivedCards();
    check('leállítás után nem szerkeszt', stopped.status === 'stopped' && edits(closedAd) === before.closed + 1, JSON.stringify(stopped));
    noTrouble(world);
  });

  await section('L6 a lezárt kártyák törlődnek: 5 perc a lejárt / lezárt, a kész csapaté a szobája után 1 óra', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const sweep = async () => { await manager.sweep(); await manager.cardRemoval; };
    const MINUTE = 60 * 1000;
    const owner = make('Owner'); const closer = make('Lezáró'); const live = make('Élő'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const expired = adOf(channels.premier);
    const cs = await postSearch(env, closer, { mode: 'Versengő', overrides: { wanted: ['2'] } });
    const closed = adOf(channels.versengo);
    await cs.click('Kezelés', closed); await cs.click('Lezárás');
    const chat = await channels.premier.send({ content: 'Sziasztok! Keresés #1' });
    world.advance(4 * MINUTE); await sweep();
    check('a lezárt kártya 4 perc múlva még látszik', !closed.deleted);
    world.advance(2 * MINUTE); await sweep();
    check('5 perc után törlődik, a nyitott marad', closed.deleted && !expired.deleted);
    world.advance(16 * MINUTE); await sweep();
    check('a lejárt kártya a lejáratkor még látszik', !expired.deleted && /A keresés lejárt/.test(expired.text()));
    world.advance(6 * MINUTE); await sweep();
    check('a lejárt is törlődik, a beszélgetés marad', expired.deleted && !chat.deleted);
    const db = await manager.getDb();
    const rows = await db.all('SELECT * FROM lfg_posts');
    check('a keresések adatai megmaradnak, csak az üzenet hivatkozása ürül', rows.length === 2 && rows.every((row) => row.message_id === null), JSON.stringify(rows));

    // Kész csapat: amíg él a szobája, a kártya marad; utána még egy óráig.
    await postSearch(env, live, { overrides: { wanted: ['1'] } });
    const full = adOf(channels.premier);
    await new Session(env, a).click('Csatlakozom', full);
    const room = voiceRooms(world).slice(-1)[0];
    const notice = [...channels.premier.messages.cache.values()].find((m) => m.replyTo === full.id);
    check('a „Megvan a csapat!” értesítés kint van', /Megvan a csapat!/.test(notice?.content ?? ''));
    world.join?.(a, room);
    const post = await manager.getPost(Number(/Keresés #(\d+)/.exec(full.text())[1]));
    check('a kész csapatnak él a szobája', post.status === 'full' && Boolean(post.roomChannelId) && !post.roomDeletedAt);
    world.advance(3 * 60 * MINUTE);
    await manager.removeClosedCards();
    check('élő szoba mellett órák múlva is kint van', !full.deleted);
    await sweep(); // üres szoba: a takarítás törli
    check('a szoba törlése után még látszik', !world.guild.channels.cache.has(room.id) && !full.deleted);
    world.advance(55 * MINUTE); await sweep();
    check('55 perc múlva is, az értesítéssel együtt', !full.deleted && !notice.deleted);
    world.advance(6 * MINUTE); await sweep();
    check('1 óra után törlődik, az értesítés is', full.deleted && notice.deleted);
    noTrouble(world);
  });

  await section('L7 kártyatörlés: hiba, kézzel törölt üzenet, későbbi időpont és az adatbázisból kikerült régi kártyák', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const { setJsonState } = require(src('database.js'));
    const MINUTE = 60 * 1000;
    const closeAd = async (name, mode, channel) => {
      const session = await postSearch(env, make(name), { mode, overrides: { wanted: ['1'] } });
      const ad = adOf(channel);
      await session.click('Kezelés', ad); await session.click('Lezárás');
      return ad;
    };
    const stuck = await closeAd('Elakadt', 'Premier', channels.premier);
    const gone = await closeAd('Kézzel', 'Versengő', channels.versengo);
    await gone.delete();
    const realDelete = stuck.delete.bind(stuck);
    stuck.delete = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
    world.advance(6 * MINUTE);
    for (let i = 0; i < 7; i += 1) await manager.removeClosedCards();
    const db = await manager.getDb();
    const left = await db.all('SELECT * FROM lfg_posts WHERE message_id IS NOT NULL');
    check('a hibás törlés nem állítja meg a többit', left.length === 1 && left[0].message_id === stuck.id, JSON.stringify(left));
    check('a hiba egyszer kerül a naplóba, 5 próba után nem ismétli', world.console.length === 1 && manager.cardRemoveFailures.get(Number(left[0].id)) === 5, JSON.stringify(world.console));
    world.console.splice(0);
    stuck.delete = realDelete;
    manager.cardRemoveFailures.clear();
    await manager.removeClosedCards();
    check('a hiba elmúltával törlődik', stuck.deleted);

    // Régi kártya, amelynek a sora már nincs meg; mellette élő keresés, tag üzenete, a bot más üzenete.
    const orphan = await closeAd('Régi', 'Premier', channels.premier);
    await db.run('DELETE FROM lfg_posts WHERE message_id = ?', orphan.id);
    const member = await channels.premier.send({ content: 'x', embeds: [{ description: 'Keresés #5' }] });
    member.author = make('Tag').user;
    const other = await channels.premier.send({ content: '🎉 Megvan a csapat!' });
    // Régi értesítések: a kártyájuk már nincs meg (válaszként, illetve csak linkkel), és egy tag ugyanilyen szövegű üzenete.
    const bell = '🔔 <@&1> <@&2> · **Premier**: még **1** játékos kell!';
    const oldFull = await channels.premier.send({ content: '🎉 **Megvan a csapat!** <@1> <@2>.' }, { replyTo: '999' });
    const oldBump = await channels.premier.send({ content: `${bell} https://discord.com/channels/1/2/999` });
    const memberBell = await channels.premier.send({ content: bell }, { replyTo: '999' });
    memberBell.author = member.author;
    world.advance(25 * 60 * MINUTE);
    const opener = await postSearch(env, make('Nyitott'), { overrides: { wanted: ['1'] } });
    const open = adOf(channels.premier);
    const openBell = await channels.premier.send({ content: bell }, { replyTo: open.id });
    await setJsonState('lfg_orphan_cards', null);
    const realResolve = manager.resolveModeChannel.bind(manager);
    manager.resolveModeChannel = async (guild, mode) => (mode === 'premier' ? null : realResolve(guild, mode));
    const missed = await manager.removeOrphanCards();
    check('elérhetetlen szobánál nem jelöli késznek', missed.pending.includes('premier') && !orphan.deleted, JSON.stringify(missed));
    manager.resolveModeChannel = realResolve;
    const first = await manager.removeOrphanCards();
    check('csak az árva kártya törlődik', !first.pending.includes('premier') && first.removed === 3 && orphan.deleted && oldFull.deleted && oldBump.deleted && !member.deleted && !memberBell.deleted && !other.deleted && !open.deleted && !openBell.deleted, JSON.stringify(first));
    const second = await manager.removeOrphanCards();
    check('másodszor az átnézett szobát kihagyja', second.removed === 0 && !second.pending.includes('premier'), JSON.stringify(second));
    await opener.click('Kezelés', open); await opener.click('Lezárás');
    world.advance(6 * MINUTE); await manager.removeClosedCards();
    check('az élő keresés korábbi értesítése a kártyájával együtt törlődik', open.deleted && openBell.deleted && !memberBell.deleted);
    noTrouble(world);

    // Későbbi időpontra összeállt csapat: az időpont előtt nem tűnik el a kártya.
    const post = { id: 1, status: 'full', closedAt: 0, createdAt: 0, expiresAt: 0, messageId: 'x', roomChannelId: null, meta: { whenKind: 'at', startsAt: Date.now() + 5 * 60 * MINUTE } };
    const realGet = manager.getPost.bind(manager);
    manager.getPost = async () => post;
    check('későbbi időpontnál a kártya megmarad', (await manager.removeClosedCard(1)) === false && post.messageId === 'x');
    manager.getPost = realGet;
  });

  // ---------- PANEL / ADMIN ----------
  await section('P1 panel nincs: az adminisztrátor a hirdetés Kezelés gombján zárhat, panelt nem tehet ki', async () => {
    const { env, make, world, manager, channels, configRoom } = await fresh();
    const owner = make('Owner');
    await postSearch(env, owner, { overrides: { wanted: ['2'] } });
    const ad = adOf(channels.premier);
    const staff = world.addMember('Admin', { staff: true });
    const ss = new Session(env, staff);
    await ss.click('Kezelés', ad);
    check('a kezelőpanelen nincs panel-gomb', !ss.view.controls().some((c) => /Panel|kitétel/i.test(c.label)), JSON.stringify(ss.view.controls().map((c) => c.label)));
    await ss.click('Lezárás');
    check('az adminisztrátor lezárhatja a keresést', /lezárva|lezárta/i.test(ad.text()), ad.text());
    // a menüből régen elérhető panel-kitétel azonosítója az adminisztrátornál sem tesz ki semmit
    const forged = world.fakeComponent(staff.user, { channel: configRoom }, { kind: 'button', customId: 'lfg2:panel' });
    await manager.handleInteraction(forged);
    check('hamisított panel-gomb az adminisztrátornál sem tesz ki panelt', publicOf(configRoom).length === 0 && /már nem használható/.test(JSON.stringify(forged.responses)), JSON.stringify(forged.responses));
    noTrouble(world);
  });

  await section('P2 elavult (régi rendszer) gombok', async () => {
    const { env, make, world, manager } = await fresh();
    const member = make('Tag');
    const old = world.fakeComponent(member.user, { channel: env.channels.premier }, { kind: 'button', customId: 'lfg:start:premier' });
    await manager.handleInteraction(old);
    check('a régi gomb érthető választ kap', /elavult/.test(JSON.stringify(old.responses)), JSON.stringify(old.responses));
  });

  log('\n===== ÖSSZEGZÉS =====');
  const failed = results.filter((r) => !r.ok);
  log(`${results.length - failed.length}/${results.length} rendben`);
  for (const f of failed) log(`  FAIL ${f.name}: ${f.detail}`);
  cleanup(null);
  process.exit(failed.length ? 2 : 0);
})().catch((error) => { process.stderr.write('TESZT HIBA ' + (error.stack || error) + '\n'); process.exit(1); });
