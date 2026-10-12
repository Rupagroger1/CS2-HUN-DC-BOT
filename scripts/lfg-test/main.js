// A csapatkereső fő ellenőrzése: élő út, szélsőséges esetek, hangszoba-követés, admin-gomb, hibakezelés.
const { boot, cleanup, Session, src } = require('./harness.js');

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
  await session.command();
  await session.click(mode);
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
  await section('A1 hub és űrlap', async () => {
    const { env, make, world } = await fresh();
    const owner = make('Owner');
    const s = new Session(env, owner);
    await s.command();
    check('a hub megnyílt, 4 mód + lista gomb', s.view.controls().filter((c) => c.kind === 'button').length === 5, JSON.stringify(s.view.controls().map((c) => c.label)));
    check('nincs "A keresésem" gomb keresés nélkül', !s.view.controls().some((c) => c.label === 'A keresésem'));
    check('nincs admin-gomb sima tagnak', !s.view.controls().some((c) => /Panel/.test(c.label)));
    check('nincs rang-tipp, ha van rangja', !/💡/.test(s.view.text()));
    const noRank = world.addMember('Rangtalan');
    const ns = new Session(env, noRank);
    await ns.command();
    check('rang nélkülinek van tipp', /💡/.test(ns.view.text()), ns.view.text());
    noTrouble(world);
  });

  await section('A2 teljes út + létrehozás utáni nézet', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner'); const a = make('A');
    const s = await postSearch(env, owner, { overrides: { wanted: ['2'], note: 'Mikrofon kell' } });
    check('a létrehozás-nézet: link-gomb + Kezelés', s.view.controls().some((c) => c.label === 'Hirdetés megnyitása' && c.url) && s.view.controls().some((c) => c.label === 'Kezelés'), JSON.stringify(s.view.controls()));
    const ad = adOf(channels.premier);
    check('a hirdetés kint van', Boolean(ad) && /még 2 játékos kell/.test(ad.text()), ad?.text());
    // Kezelés a létrehozás-nézetről (helyben frissül)
    await s.click('Kezelés');
    check('a kezelőpanel a helyén nyílt meg', /Keresés #/.test(s.view.text()) && s.view.controls().some((c) => c.label === 'Lezárás'), s.view.text());
    check('van vissza-gomb', s.view.controls().some((c) => c.label === 'Menü'));
    await s.click('Menü');
    check('a menü visszajött', /Csapatkereső/.test(s.view.text()) && /A keresésed/.test(s.view.text()), s.view.text());
    await new Session(env, a).click('Csatlakozom', ad);
    check('1 jelentkező után még 1 kell', /még 1 játékos kell/.test(ad.text()), ad.text());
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
    await s.command();
    await s.click('Premier');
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
    world.advance(10 * 60 * 1000); await manager.sweep();
    check('10 perc után még él', world.guild.channels.cache.has(room.id));
    world.advance(6 * 60 * 1000); await manager.sweep();
    check('16 perc után (üres) törlődött', !world.guild.channels.cache.has(room.id));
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
    room.members.set(owner.id, owner);
    world.advance(60 * 1000); await manager.sweep();
    room.members.clear();
    world.advance(60 * 1000); await manager.sweep();
    check('1 perc üresen: még él', world.guild.channels.cache.has(room.id));
    world.advance(4 * 60 * 1000); await manager.sweep();
    check('5 perc üresen: törlődött', !world.guild.channels.cache.has(room.id));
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
    await s2.command(); await s2.click('Versengő');
    check('2 percen belül új keresés blokkolva (űrlap nélkül)', !s2.lastModal && /múlva/.test(s2.view?.text() ?? ''), s2.view?.text());
    world.advance(3 * 60 * 1000);
    await s2.command(); await s2.click('Versengő');
    check('3 perc után az űrlap megnyílik', Boolean(s2.lastModal), s2.view?.text());
    await s2.submitModal({ wanted: ['2'] });
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'] });
    check('a régi keresés lecserélődött', open.length === 1 && open[0].mode === 'versengo', JSON.stringify(open.map((p) => p.mode)));
    check('a régi hirdetés "lecserélve"', /lecserélve/.test(adA.text()), adA.text());
    check('a létrehozás-nézet jelzi a cserét', /A korábbi keresésedet/.test(s2.view.text()), s2.view.text());
    const adB = adOf(channels.versengo);
    await new Session(env, joiner).click('Csatlakozom', adB);
    const js = new Session(env, joiner);
    await js.command(); await js.click('Premier');
    check('jelentkező nem indíthat újat (űrlap sem nyílik)', !js.lastModal && /Már jelentkeztél/.test(js.view?.text() ?? ''), js.view?.text());
  });

  await section('E17 szárnysegéd (2 fős)', async () => {
    const { env, make, world, channels } = await fresh();
    const owner = make('Owner', 'Szárnysegéd Silver'); const a = make('A', 'Szárnysegéd Gold Nova');
    const s = new Session(env, owner);
    await s.command(); await s.click('Szárnysegéd');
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
    await sleep(50);
    check('a kilépő jelentkező lekerült', !ad.text().includes(a.id), ad.text());
    world.removeMember(owner);
    await sleep(50);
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
    await s.command();
    const started = Date.now();
    await s.click('Premier');
    const took = Date.now() - started;
    check(`900 ms/lekérdezés mellett az űrlap 2,9 mp-en belül megnyílik (${took} ms)`, Boolean(s.lastModal) && world.slow.length === 0, JSON.stringify(world.slow));
    manager.getDb = () => slow(4000);
    const s2 = new Session(env, owner);
    await s2.command().catch(() => {});
    manager.getDb = realGetDb;
  });

  await section('E-ERR hiba az űrlap feldolgozása közben', async () => {
    const { env, make, world, manager } = await fresh();
    const owner = make('Owner');
    const s = new Session(env, owner);
    await s.command(); await s.click('Premier');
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
    check('a nyilvános hirdetést a hibaüzenet nem írja felül', /még 2 játékos kell/.test(ad.text()) && ad.controls().length === 3, ad.text());
    check('privát hibaüzenet ment', /félresikerült/.test(s.view?.text() ?? ''), s.view?.text());
    world.console.length = 0;
  });

  await section('E15 a bot nem írhat a csatornába', async () => {
    const { env, make, world, manager, channels } = await fresh();
    const owner = make('Owner');
    channels.premier.sendFailure = Object.assign(new Error('Missing Permissions'), { code: 50013 });
    const s = new Session(env, owner);
    await s.command(); await s.click('Premier'); await s.submitModal({ wanted: ['2'] });
    check('érthető hibaüzenet', /nem sikerült kiírni|Jelezd/.test(s.view?.text() ?? ''), s.view?.text());
    const open = await manager.listPosts(world.guild.id, { statuses: ['open', 'closed'] });
    check('a ki nem írt keresés nem marad az adatbázisban', open.length === 0, `${open.length}`);
    channels.premier.sendFailure = null;
    await s.command(); await s.click('Premier');
    check('nincs felesleges 2 perces várakozás a sikertelen kiírás után', Boolean(s.lastModal), s.view?.text());
    world.console.length = 0;
  });

  await section('E16 hangszoba létrehozási hiba, újrapróbálás a menüből', async () => {
    const { env, make, world, channels, alertRoom } = await fresh();
    const owner = make('Owner'); const a = make('A');
    await postSearch(env, owner, { overrides: { wanted: ['1'] } });
    const ad = adOf(channels.premier);
    world.channelCreateFailure = Object.assign(new Error('Missing Permissions'), { code: 50013 });
    const as = new Session(env, a);
    await as.click('Csatlakozom', ad);
    world.channelCreateFailure = null;
    check('a csapat kész, a hiba érthetően jelezve', /Megvan a csapat/.test(as.view?.text() ?? '') && /nem sikerült/.test(as.view?.text() ?? '') && /A keresésem/.test(as.view?.text() ?? ''), as.view?.text());
    check('riasztás ment az adminoknak', publicOf(alertRoom).length === 1, `${publicOf(alertRoom).length}`);
    check('a kész hirdetésen nincs felesleges gomb', ad.controls().length === 0, JSON.stringify(ad.controls().map((c) => c.label)));
    const os = new Session(env, owner);
    await os.command();
    check('a menüben látszik a kész csapat', /megvan a csapat/.test(os.view.text()), os.view.text());
    await os.click('A keresésem');
    const roomBtn = os.view.controls().find((x) => /Hangszoba nyitása/.test(x.label));
    check('a „A keresésem” nézeten van „Hangszoba nyitása”', Boolean(roomBtn), os.view.text());
    world.world = null;
    await os.click('Hangszoba nyitása');
    check('a hangszoba újranyílt', voiceRooms(world).length === 1 && /elkészült/.test(os.view.text()), os.view.text());
    check('a hirdetés megkapta a szoba-linket', ad.controls().some((c) => /hangszob/i.test(c.label)), ad.text());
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

  await section('E20 lista és szűrők', async () => {
    const { env, make, world } = await fresh();
    const specs = [['K1', 'Premier', 'Premier 10k'], ['K2', 'Versengő', 'Versengő Gold Nova'], ['K3', 'Faceit', 'Faceit 5']];
    for (const [name, mode, rank] of specs) {
      const m = make(name, rank);
      await postSearch(env, m, { mode, overrides: { wanted: ['2'] } });
      world.advance(3 * 60 * 1000);
    }
    const viewer = make('Néző', 'Premier 10k');
    const vs = new Session(env, viewer);
    await vs.command();
    check('a menüben látszik a darabszám', /\(3\)/.test(vs.view.controls().map((c) => c.label).join(' ')) && /Nyitott keresések: .*Premier \*\*1\*\*/.test(vs.view.text()), vs.view.text());
    await vs.click('Nyitott keresések');
    const first = vs.view;
    log(first.text());
    check('3 keresés a listán', (first.text().match(/└/g) || []).length === 3);
    check('nincs nyers említés a listában (<@id>)', !/<@\d+>/.test(first.text()), (first.text().match(/<@\d+>/g) || []).join(','));
    check('a keresők nevei olvashatók', /K1/.test(first.text()) && /K2/.test(first.text()) && /K3/.test(first.text()));
    await vs.select('Szűrés játékmódra', ['premier'], first);
    check('szűrés módra (a lista a helyén frissül)', vs.view === first && first.text().includes('Premier') && !first.text().includes('Faceit'), first.text());
    await vs.click('Csak a rangomnak megfelelők', first);
    check('rang szerinti szűrés nem hibázik', vs.view === first && world.console.length === 0, world.console.join(' | '));
    await vs.click('Menü', first);
    check('vissza a menübe', /Csatonakereső|Csapatkereső/.test(first.text()));
    // jelentkezés a listából
    await vs.click('Nyitott keresések');
    const list = vs.view;
    const pick = list.controls().find((c) => c.kind === 'select' && /Csatlakozás/.test(c.label));
    await vs.select(pick.label, [pick.options[0].value], list);
    check('listából jelentkezés: a nézet a helyén eredményt mutat + vissza-gombot', /Csatlakoztál/.test(list.text()) && list.controls().some((c) => c.label === 'Menü'), list.text());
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
    await s.command(); await s.click('Szárnysegéd'); await s.submitModal({});
    const ad = adOf(channels.szarnyseged);
    const base = voiceRooms(world).length;
    await new Session(env, a).click('Csatlakozom', ad);
    check('a csapat a kereső szobájába hívódik', voiceRooms(world).length === base && ad.text().includes(`<#${room.id}>`), ad.text());
  });

  // ---------- PANEL / ADMIN ----------
  await section('P1 panel: adminisztrátori gomb a menüben, a panel működik', async () => {
    const { env, make, world, manager, configRoom } = await fresh();
    const staff = world.addMember('Admin', { staff: true });
    const ss = new Session(env, staff);
    await ss.command({}, configRoom);
    const panelBtn = ss.view.controls().find((c) => /Panel kitétele/.test(c.label));
    check('az adminisztrátor lát panel-gombot', Boolean(panelBtn), JSON.stringify(ss.view.controls().map((c) => c.label)));
    const member = make('Tag');
    const ms = new Session(env, member);
    await ms.command({}, configRoom);
    check('a sima tag nem lát panel-gombot', !ms.view.controls().some((c) => /Panel/.test(c.label)));
    // a tag nem tudja kényszeríteni a gomb azonosítójával sem
    const forged = world.fakeComponent(member.user, ms.view, { kind: 'button', customId: 'lfg2:panel' });
    await manager.handleInteraction(forged);
    check('hamisított panel-gomb a tagnak nem tesz ki panelt', publicOf(configRoom).length === 0, `${publicOf(configRoom).length}`);
    await ss.click(panelBtn.label);
    const panels = publicOf(configRoom);
    check('a panel kikerült az aktuális csatornába', panels.length === 1 && panels[0].v2, `${panels.length}`);
    console.log(panels[0].text());
    check('a visszajelzés érthető', /A panel kikerült/.test(ss.view.text()), ss.view.text());
    // a panel gombjai működnek
    const ps = new Session(env, make('Panelező'));
    await ps.click('Premier', panels[0]);
    check('a panel „Premier” gombja űrlapot nyit', Boolean(ps.lastModal), ps.view?.text());
    await ps.click('Nyitott keresések', panels[0]);
    check('a panel „Nyitott keresések” gombja listát ad', /Nyitott keresések/.test(ps.view.text()), ps.view.text());
    // újraindítás: nem változott a panel -> nem kerül ki újra; kézzel törölve -> nem kerül ki újra
    const status1 = await manager.ensurePanel();
    check('változatlan panelt nem rak ki újra', status1.status === 'unchanged', JSON.stringify(status1));
    await panels[0].delete();
    const status2 = await manager.ensurePanel();
    check('a kézzel törölt panelt nem rakja vissza', status2.status === 'removed' && publicOf(configRoom).length === 0, JSON.stringify(status2));
    const status3 = await manager.ensurePanel();
    check('törlés után sem rak ki magától panelt', status3.status === 'no_panel' && publicOf(configRoom).length === 0, JSON.stringify(status3));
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
