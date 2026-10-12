// A nézetek szövegének áttekintése (a végleges szövegek ellenőrzéséhez).
const { boot, cleanup, Session, src } = require('./harness.js');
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
  await os.command();
  show('HUB (üres)', os.view);
  await os.click('Premier');
  await os.submitModal({ wanted: ['3'], note: 'Mikrofon kell, jó hangulat' });
  show('LÉTREHOZÁS UTÁN', os.view);
  await os.click('Kezelés');
  show('KEZELÉS (nyitott)', os.view);
  await os.click('Menü');
  show('HUB (saját kereséssel)', os.view);
  const ad = [...channels.premier.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).pop();
  show('HIRDETÉS (kereső szobájával)', ad);

  const as = new Session(env, a);
  await as.command();
  await as.click('Nyitott keresések');
  show('LISTA (Anna)', as.view);
  await as.click('Menü');
  show('HUB (Anna, még nem jelentkezett)', as.view);
  await as.click('Csatlakozom', ad);
  show('ANNA JELENTKEZETT', as.view);
  await as.command();
  show('HUB (Anna jelentkezett)', as.view);
  await as.click('A keresésem');
  show('JELENTKEZŐ NÉZETE', as.view);

  const bs = new Session(env, b);
  await bs.click('Csatlakozom', ad);
  const cs = new Session(env, make('Cili', 'Premier 25k'));
  await cs.click('Csatlakozom', ad);
  show('CILI (rangeltérés)', cs.view);
  await cs.click('Igen, csatlakozom');
  show('CILI megerősítve (kész csapat, kereső szobájában)', cs.view);
  show('HIRDETÉS (kész)', ad);
  await os.command();
  await os.click('A keresésem');
  show('KEZELÉS (kész csapat)', os.view);
  log('\nKonzol:', world.console.length ? world.console : 'néma', '| Problémák:', world.problems.length ? world.problems : 'nincs');
  cleanup(world); process.exit(0);
})().catch((e) => { process.stderr.write('HIBA ' + (e.stack || e) + '\n'); process.exit(1); });
