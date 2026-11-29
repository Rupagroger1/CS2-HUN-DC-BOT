// A nézetek szövegének áttekintése (a végleges szövegek ellenőrzéséhez).
const { boot, cleanup, Session, src } = require('./harness.js');
const { defaultModalValues } = require('./fakes.js');
const log = (...a) => process.stdout.write(a.join(' ') + '\n');
function show(title, message) {
  log(`\n===== ${title} =====`);
  if (!message) { log('(nincs üzenet)'); return; }
  log(`[${message.v2 ? 'V2' : 'klasszikus'}${message.ephemeral ? ', privát' : ', nyilvános'}]`);
  if (message.content) log('content: ' + message.content);
  log(message.text());
  const controls = message.controls();
  if (controls.length) log('-- vezérlők: ' + controls.map((c) => (c.kind === 'select' ? `<${c.label}: ${c.options.map((o) => o.label).join(' | ')}>` : `[${c.label}${c.url ? ' ↗' : ''}${c.disabled ? ' (tiltva)' : ''}]`)).join(' '));
}
(async () => {
  const { initDatabase } = require(src('database.js'));
  const db = await initDatabase();
  await db.run('DELETE FROM lfg_posts'); await db.run("DELETE FROM app_state WHERE state_key LIKE 'lfg%'");
  const env = await boot();
  const { world, manager, channels } = env;
  const role = env.rolesByName;
  const make = (n, rank = 'Premier 10k') => world.addMember(n, { roleIds: [role('Premier').id, role(rank).id] });
  const owner = make('Kiss_Pista'); const a = make('Anna'); const b = make('Béla');
  const room = world.addVoiceChannel({ name: 'Csapat 1', parentId: '5000000000000000001', managed: true, userLimit: 5 });
  world.moveToVoice(owner, room);

  const os = new Session(env, owner);
  await os.start('Premier');
  show('ŰRLAP', { v2: false, ephemeral: true, content: os.lastModal?.title, text: () => (os.lastModal?.components ?? []).map((c) => c.label).join('\n'), controls: () => [] });
  await os.submitModal({ wanted: ['3'], note: 'Mikrofon kell, jó hangulat' });
  show('LÉTREHOZÁS UTÁN', os.view);
  await os.click('Kezelés');
  show('KEZELÉS (nyitott)', os.view);
  const ad = [...channels.premier.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).pop();
  show('HIRDETÉS (kereső szobájával)', ad);

  const as = new Session(env, a);
  await as.click('Csatlakozom', ad);
  show('ANNA JELENTKEZETT', as.view);
  await as.start('Versengő');
  show('ANNA ÚJAT INDÍTANA (jelentkezett máshová)', as.view);
  await os.start('Versengő');
  show('A KERESŐ ÚJAT INDÍTANA (van jelentkezője)', os.view);

  const bs = new Session(env, b);
  await bs.click('Csatlakozom', ad);
  const cs = new Session(env, make('Cili', 'Premier 25k'));
  await cs.click('Csatlakozom', ad);
  show('CILI (rangeltérés)', cs.view);
  await cs.click('Mégse');
  show('CILI: Mégse', cs.view);
  const cs2 = new Session(env, make('Dani', 'Premier 25k'));
  await cs2.click('Csatlakozom', ad);
  await cs2.click('Igen, csatlakozom');
  show('DANI megerősítve (kész csapat, kereső szobájában)', cs2.view);
  show('HIRDETÉS (kész)', ad);

  // Átjelentkezés és ismételt keresés (2026-11-29)
  const e = make('Erik'); const f = make('Feri');
  world.advance(3 * 60 * 1000);
  const es = new Session(env, e);
  await es.start('Versengő');
  await es.submitModal({ wanted: ['2'] });
  const adE = [...channels.versengo.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).pop();
  const fs2 = new Session(env, f);
  await fs2.start('Szárnysegéd');
  await fs2.submitModal();
  const adF = [...channels.szarnyseged.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).pop();
  const gs = new Session(env, make('Gabi'));
  await gs.click('Csatlakozom', adE);
  await gs.click('Csatlakozom', adF);
  show('GABI MÁSHOVÁ IS JELENTKEZNE', gs.view);
  await gs.click('Átjelentkezem');
  show('GABI ÁTJELENTKEZETT', gs.view);
  const hs = new Session(env, make('Hanna'));
  await hs.click('Csatlakozom', adE);
  await hs.start('Premier');
  show('HANNA ÚJAT INDÍTANA (jelentkezett máshová)', hs.view);
  const ivan = make('Ivan');
  const ps = new Session(env, ivan);
  await ps.start('Premier');
  await ps.submitModal({ wanted: ['2'], scope: ['any'], note: 'Esti meccsek, mikrofon kell' });
  const [ivanPost] = (await manager.listPosts(world.guild.id, { statuses: ['open'] })).filter((p) => p.ownerId === ivan.id);
  await manager.finish(ivanPost.id, 'closed', { reason: 'owner' });
  world.advance(3 * 60 * 1000);
  await ps.start('Premier');
  const prefilled = defaultModalValues(ps.lastModal);
  show('IVAN ÚJRA (előtöltött űrlap)', { v2: false, ephemeral: true, content: ps.lastModal?.title, text: () => (ps.lastModal?.components ?? [])
    .map((c) => `${c.label} — ${c.description ?? ''} → ${JSON.stringify(prefilled[c.component?.custom_id] ?? null)}`).join('\n'), controls: () => [] });
  // „Szólj, ha keresnek” (2026-11-29)
  const ls = new Session(env, make('Leó', 'Premier 20k'));
  await ls.start('Premier');
  await ls.submitModal({ wanted: ['2'] });
  const zs = new Session(env, make('Zoli', 'Premier 5k'));
  await zs.click('Szólj, ha keresnek', [...channels.premier.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).pop());
  show('SZÓLJ, HA KERESNEK (kikapcsolva)', zs.view);
  await zs.click('Kérem: Premier');
  show('SZÓLJ, HA KERESNEK (bekapcsolva)', zs.view);
  world.advance(3 * 60 * 1000);
  const ks = new Session(env, make('Kata', 'Premier 10k'));
  await ks.start('Premier');
  await ks.submitModal({ wanted: ['2'], scope: ['similar'], note: 'Este 8-tól, mikrofon kell' });
  show('KATA KERESÉSE (privát üzenettel)', ks.view);
  await manager.alertsInflight;
  const dm = zs.member.user.dms.slice(-1)[0];
  show('ZOLI PRIVÁT ÜZENETE', { v2: false, ephemeral: false, content: dm?.content, text: () => dm?.content ?? '(nincs)', controls: () => (dm?.components ?? []).flatMap((row) => row.components ?? []).map((c) => ({ label: c.data?.label ?? c.label })) });
  show('RÉGI MENÜ-GOMB', await (async () => {
    const stale = world.fakeComponent(a.user, { channel: channels.premier }, { kind: 'button', customId: 'lfg2:list' });
    await manager.handleInteraction(stale);
    return stale.replyMessage;
  })());
  log('\nKonzol:', world.console.length ? world.console : 'néma', '| Problémák:', world.problems.length ? world.problems : 'nincs');
  cleanup(world); process.exit(0);
})().catch((e) => { process.stderr.write('HIBA ' + (e.stack || e) + '\n'); process.exit(1); });
