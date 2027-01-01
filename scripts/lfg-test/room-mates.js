// A kereső szobájában ülők a hirdetésen (lfgRoomMates.js): a valódi képük és nevük, a létszám, a betelt szoba, a kivételek.
// Futtatás: node scripts/lfg-test/room-mates.js (a csapatkereső próbakörnyezetében: ideiglenes SQLite).
const { Session, boot, cleanup, src } = require('./harness.js');

const results = [];
function check(name, condition, detail = '') {
  results.push(Boolean(condition));
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const PARENT = '5000000000000000001';
const MINUTE = 60 * 1000;

(async () => {
  const { initDatabase } = require(src('database.js'));
  const { lobbyData, publicPost } = require(src('services/lfgCard.js'));
  const env = await boot();
  const { world, manager, channels } = env;
  const role = env.rolesByName;
  const fresh = async () => {
    const db = await initDatabase();
    await db.run('DELETE FROM lfg_posts');
    manager.openOwners.clear();
    world.advance(5 * MINUTE);
  };
  const make = (name, rank = 'Premier 10k') => world.addMember(name, { roleIds: [role('Premier').id, role(rank).id] });
  const teamRoom = (name = 'Csapat 1', options = {}) => world.addVoiceChannel({ name, parentId: PARENT, managed: true, userLimit: 5, ...options });
  const enter = (room, ...members) => members.forEach((member) => world.moveToVoice(member, room));
  // A hirdetés az eseményt rövid késleltetéssel követi.
  const settle = async () => {
    const until = performance.now() + 15000;
    do await sleep(60); while ((manager.roomRefreshTimers.size || manager.postLocks.size) && performance.now() < until);
    if (manager.postLocks.size) check('a hirdetés zárolása feloldódik', false, [...manager.postLocks.keys()].join());
  };
  const search = async (owner, wanted, values = {}) => {
    const session = new Session(env, owner);
    await session.start('Premier');
    await session.submitModal({ wanted: [String(wanted)], ...values });
    const [post] = (await manager.listPosts(world.guild.id, { statuses: ['open'] })).filter((item) => item.ownerId === owner.id);
    return { session, id: post.id, ad: await channels.premier.messages.fetch(post.messageId) };
  };
  const post = (id) => manager.getPost(id);
  const kinds = async (id) => lobbyData(await post(id)).slots.map((slot) => `${slot.kind}:${slot.name ?? ''}`).join(' ');
  const count = async (id) => { const data = lobbyData(await post(id)); return `${data.filled}/${data.size}`; };
  const joinButton = (ad) => ad.controls().find((control) => control.label === 'Csatlakozom');
  const join = async (member, ad) => { const s = new Session(env, member); await s.click('Csatlakozom', ad); return s.view.text(); };

  {
    // A képernyőképen látott eset: 1 hiányzó játékos, négyen a szobában, az ötödik gombnyomás nélkül belép.
    await fresh();
    const [owner, a, b, c, d, late] = ['Kereső', 'Anna', 'Béla', 'Cili', 'Dani', 'Késő'].map((name) => make(name));
    const room = teamRoom();
    enter(room, owner, a, b, c);
    const { id, ad } = await search(owner, 1);
    check('M1 a szobában ülők neve, képe és rangja a kártyán', await kinds(id) === 'owner:Kereső mate:Anna mate:Béla mate:Cili empty:'
      && lobbyData(await post(id)).slots.slice(1, 4).every((slot) => slot.avatarUrl && slot.rankLabel), await kinds(id));
    check('M2 a létszám változatlan: 4/5, még 1 kell', await count(id) === '4/5' && /Még 1 játékos kell/.test(ad.text()), ad.text());
    check('M3 a szövegben is említve, ping nélkül', [a, b, c].every((member) => ad.text().includes(`<@${member.id}>`)) && !ad.payload?.allowedMentions?.users?.length, ad.text());

    const site = publicPost(await post(id));
    check('M4 a weboldalra a szobában ülők neve és képe nem kerül ki', site.slots.filter((slot) => slot.kind === 'friend' && !slot.name && !slot.avatar).length === 3 && !JSON.stringify(site).includes('Anna'), JSON.stringify(site.slots));

    enter(room, d);
    await settle();
    check('M5 a tele szoba 5/5, gombnyomás nélkül is', await count(id) === '5/5' && /Most teli a csapat/.test(ad.text()), ad.text());
    check('M6 ilyenkor a Csatlakozom gomb nem nyomható', joinButton(ad)?.disabled === true);
    check('M7 a keresés még nyitott, a weboldalon már nem látszik', (await post(id)).status === 'open' && (await manager.publicSnapshot(world.guild.id)).length === 0);
    const stale = new Session(env, late);
    await stale.dispatch(world.fakeComponent(late.user, ad, { customId: `lfg2:join:${id}`, kind: 'button' }));
    check('M8 aki közben nyomta meg, érthető választ kap', /Most teli a csapat/.test(stale.view.text()) && (await post(id)).members.length === 1, stale.view.text());

    enter(null, d);
    await settle();
    check('M9 ha kilép, újra nyitott hely van', await count(id) === '4/5' && /Még 1 játékos kell/.test(ad.text()) && !joinButton(ad)?.disabled && !(await post(id)).meta.roomFullAt, ad.text());

    enter(room, d);
    await settle();
    world.advance(MINUTE);
    await manager.sweep(); await settle();
    check('M10 egy perc után még nem végleges', (await post(id)).status === 'open');
    world.advance(MINUTE + 1000);
    await manager.sweep(); await settle();
    const done = await post(id);
    check('M11 két perc után kész csapat, a saját szobájában', done.status === 'full' && done.roomChannelId === room.id && /Megvan a csapat/.test(ad.text()), `${done.status} ${ad.text()}`);
    check('M12 mindenki a csapat tagja, mindenki képe látszik', done.members.length === 5 && lobbyData(done).slots.every((slot) => slot.name && slot.kind !== 'friend') && lobbyData(done).filled === 5, await kinds(id));
    check('M13 új szoba nem nyílt, külön értesítés nem ment ki', ![...channels.premier.messages.cache.values()].some((message) => message.content?.startsWith('🎉')) && ![...world.guild.channels.cache.values()].some((ch) => ch.name?.startsWith('Csapat · ')));
    const mates = await manager.praise.overview(world.guild, d.id, id);
    check('M14 egymást megdicsérhetik', mates.mates.length === 4 && !mates.outside, JSON.stringify(mates));
  }

  {
    // Több hiányzó hely; a társ gombnyomása nem vesz el szabad helyet, a belépő idegené igen.
    await fresh();
    const [owner, friend, x, y, z] = ['Kereső2', 'Társ', 'Xénia', 'Yvett', 'Zoli'].map((name) => make(name));
    const room = teamRoom('Csapat 2');
    enter(room, owner, friend);
    const { id, ad } = await search(owner, 3);
    await join(friend, ad);
    check('M15 a társ gombnyomása nem foglal el szabad helyet', await count(id) === '2/5' && (await post(id)).members.length === 2, await kinds(id));
    enter(room, x);
    await settle();
    check('M16 aki csak belép, szabad helyet tölt be', await count(id) === '3/5' && (await kinds(id)).endsWith('mate:Xénia empty: empty:'), await kinds(id));
    await join(x, ad);
    check('M17 ha utána jelentkezik is, egyszer számít', await count(id) === '3/5' && (await post(id)).meta.mates.length === 0, await kinds(id));
    const xs = new Session(env, x);
    await xs.click('Kilépek', ad);
    check('M18 aki kilép a keresésből, de a szobában marad, nem kerül vissza', await count(id) === '2/5' && !(await kinds(id)).includes('Xénia'), await kinds(id));
    enter(null, x); await settle(); enter(room, x); await settle();
    check('M19 ha kiment és visszajött, újra számít', await count(id) === '3/5', await kinds(id));
    await join(y, ad); enter(room, z);
    await settle();
    check('M20 jelentkező és belépő együtt: 5/5, de még nem végleges', await count(id) === '5/5' && (await post(id)).status === 'open', await kinds(id));
    world.advance(2 * MINUTE + 1000);
    await manager.sweep(); await settle();
    const notice = [...channels.premier.messages.cache.values()].filter((message) => message.content?.startsWith('🎉')).at(-1);
    check('M21 a jelentkező, aki még nincs bent, szól a csapat összeállásáról', (await post(id)).status === 'full' && notice?.content.includes(y.id), notice?.content);
  }

  {
    // A kereső szava számít: ha teli szobából is keres, marad szabad hely.
    await fresh();
    const members = ['Kereső3', 'P1', 'P2', 'P3', 'P4'].map((name) => make(name));
    const room = teamRoom('Csapat 3');
    enter(room, ...members);
    const { id, session, ad } = await search(members[0], 1);
    check('M22 teli szobából indított keresés: 4/5, nyitott', await count(id) === '4/5' && !joinButton(ad)?.disabled, await kinds(id));
    await session.click('Kezelés', ad);
    await session.click('Szerkesztés');
    await session.submitModal({ wanted: ['2'] });
    check('M23 szerkesztés után is marad szabad hely', (await post(id)).status === 'open' && await count(id) === '4/5', await kinds(id));
    enter(null, members[0]);
    await settle();
    check('M24 a kereső nélkül a szobában ülők nem számítanak', await count(id) === '3/5' && (await kinds(id)).includes('friend:'), await kinds(id));
  }

  {
    // Nyilvános társalgó, bot és zárt szoba.
    await fresh();
    const [owner, a, b] = ['Kereső4', 'Lali', 'Móni'].map((name) => make(name));
    const lounge = world.addVoiceChannel({ name: 'Társalgó', parentId: PARENT });
    enter(lounge, owner, a, b);
    const { id } = await search(owner, 4);
    check('M25 a nyilvános társalgóban ülők nem a csapat', await count(id) === '1/5' && !(await kinds(id)).includes('Lali'), await kinds(id));
    const room = teamRoom('Csapat 4');
    const bot = make('Zenebot');
    bot.user.bot = true;
    await room.permissionOverwrites.edit(world.guild.roles.everyone.id, { Connect: false });
    enter(room, owner, a, bot);
    await settle();
    check('M26 zárt csapatszobában is látszanak, a bot nem számít', await count(id) === '2/5' && (await kinds(id)).startsWith('owner:Kereső4 mate:Lali empty:'), await kinds(id));
    const members = ['Nóri', 'Ottó', 'Petra'].map((name) => make(name));
    enter(room, ...members);
    await settle();
    world.advance(2 * MINUTE + 1000);
    await manager.sweep(); await settle();
    const done = await post(id);
    check('M27 zárt szobában is ott marad a csapat, új szoba nem nyílik', done.status === 'full' && done.roomChannelId === room.id, `${done.status} ${done.roomChannelId}`);
  }

  {
    // Későbbre szóló keresés: akikkel most ül, azok nem feltétlenül az esti csapata.
    await fresh();
    const members = ['Kereső5', 'Most1', 'Most2', 'Most3', 'Most4'].map((name) => make(name));
    enter(teamRoom('Csapat 5'), ...members);
    const { id } = await search(members[0], 4, { when: ['in60'] });
    const { meta } = await post(id);
    check('M30 egy óra múlvára szóló keresésnél a mostani szobatársak nem számítanak', meta.whenKind === 'at' && await count(id) === '1/5', `${meta.whenKind} ${await kinds(id)}`);
    world.advance(61 * MINUTE);
    await manager.sweep(); await settle();
    check('M31 a megbeszélt időponttól már igen', await count(id) === '5/5', await kinds(id));
  }

  check('M28 nincs konzol-hiba', world.console.length === 0, world.console.join(' | '));
  check('M29 nincs API-probléma', world.problems.length === 0, world.problems.join(' | '));
  const failed = results.filter((ok) => !ok).length;
  process.stdout.write(`\n${results.length - failed}/${results.length} rendben\n`);
  cleanup(world);
  process.exit(failed ? 1 : 0);
})().catch((error) => { process.stderr.write(`HIBA ${error.stack ?? error}\n`); process.exit(1); });
