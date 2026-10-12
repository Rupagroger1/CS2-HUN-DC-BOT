// Méret- és szélsőérték-ellenőrzés: hosszú nevek, hosszú megjegyzés, sok rang, tele lista, minden kártya a Discord-korlátokon belül.
const { boot, cleanup, Session, src } = require('./harness.js');

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const log = (...args) => process.stdout.write(args.join(' ') + '\n');
const adOf = (channel) => [...channel.messages.cache.values()].filter((m) => !m.ephemeral && m.v2).slice(-1)[0];

async function resetDb() {
  const { initDatabase } = require(src('database.js'));
  const db = await initDatabase();
  await db.run('DELETE FROM lfg_posts');
  await db.run("DELETE FROM app_state WHERE state_key LIKE 'lfg%'");
}

const LONG_NAME = 'Nagyon*Hosszú_Név~`|>[x](y)@everyone Teszt Elek 123456';
const LONG_NOTE = `${'Mikrofon kell, jó hangulat, nem toxic, kb. 2 óra játék, utána még egy kör ha jól megy. '.repeat(5)}`.slice(0, 300);

(async () => {
  await resetDb();
  const env = await boot();
  const { world, manager, channels } = env;
  const role = env.rolesByName;

  // Hosszú rangcímkék és 30 elemű rangsor a Versengőnél
  const ladder = env.directory.modes.versengo.ladder;
  const base = ladder[0];
  for (let i = 0; i < 30; i += 1) {
    ladder.push({ ...base, key: `x${i}`, label: `Nagyon hosszú rangnév száma ${i} ${'x'.repeat(80)}`.slice(0, 100), index: ladder.length, roleIds: [role('Versengő Silver').id] });
  }
  check('a rangsor 36 elemű', ladder.length === 36, `${ladder.length}`);

  const make = (name, rank = 'Premier 10k') => world.addMember(name, { roleIds: [role('Premier').id, role(rank).id] });

  // Versengő űrlap: 36 rang -> a menüben legfeljebb 25
  const owner = make(LONG_NAME, 'Versengő Gold Nova');
  const s = new Session(env, owner);
  await s.command();
  await s.click('Versengő');
  const rankSelect = s.lastModal.components.find((c) => c.component.custom_id === 'rank').component;
  check('az űrlap rangmenüje legfeljebb 25 opciós és érvényes', rankSelect.options.length <= 25 && world.problems.length === 0, `${rankSelect.options.length} opció; ${world.problems.join(' | ')}`);
  await s.submitModal({ wanted: ['4'], note: LONG_NOTE });
  const ad = adOf(channels.versengo);
  check('a hosszú megjegyzéses, hosszú nevű hirdetés kint van', Boolean(ad), s.view?.text());
  check('nincs API-probléma a hirdetésnél', world.problems.length === 0, world.problems.join(' | '));
  log(ad.text().split('\n').slice(0, 6).join('\n'));

  // 4 jelentkező hosszú névvel
  for (let i = 0; i < 3; i += 1) {
    const m = make(`${LONG_NAME} ${i}`, 'Versengő Gold Nova');
    await new Session(env, m).click('Csatlakozom', ad);
  }
  check('a hirdetés 3 jelentkezővel is érvényes', world.problems.length === 0, world.problems.join(' | '));
  const kickView = new Session(env, owner);
  await kickView.click('Kezelés', ad);
  check('a kezelőpanel hosszú nevekkel is érvényes', world.problems.length === 0 && kickView.view.controls().some((c) => c.kind === 'select'), world.problems.join(' | '));

  // Tele lista: 15 nyitott keresés, hosszú nevekkel
  await resetDb();
  const env2 = env;
  const modes = ['Premier', 'Versengő', 'Szárnysegéd', 'Faceit'];
  const rankOf = { Premier: 'Premier 10k', Versengő: 'Versengő Gold Nova', Szárnysegéd: 'Szárnysegéd Gold Nova', Faceit: 'Faceit 5' };
  for (let i = 0; i < 18; i += 1) {
    const mode = modes[i % 4];
    const m = make(`${LONG_NAME}${i}`, rankOf[mode]);
    const ss = new Session(env2, m);
    await ss.command();
    await ss.click(mode);
    await ss.submitModal(mode === 'Szárnysegéd' ? {} : { wanted: ['3'] });
    world.advance(3 * 60 * 1000);
  }
  const viewer = make('Néző', 'Premier 10k');
  const vs = new Session(env2, viewer);
  await vs.command();
  await vs.click('Nyitott keresések');
  const text = vs.view.text();
  const description = vs.view.embeds[0].description;
  check(`a lista leírása a korlát alatt (${description.length} karakter)`, description.length <= 4096, `${description.length}`);
  check('a lista nem érvénytelen', world.problems.length === 0, world.problems.join(' | '));
  check('a lista jelzi, ha nem fér ki minden keresés', /nem fér ide/.test(vs.view.embeds[0].footer?.text ?? '') || description.split('└').length - 1 >= 15, vs.view.embeds[0].footer?.text);
  log(`a listán ${description.split('└').length - 1} keresés látszik; lábléc: ${vs.view.embeds[0].footer?.text}`);

  // Rang nélküli tag + Faceit-ellenőrzés
  const noRank = world.addMember('Rangtalan');
  const ns = new Session(env2, noRank);
  await ns.command();
  await ns.click('Faceit');
  check('rang nélkül az űrlap érvényes', Boolean(ns.lastModal) && world.problems.length === 0, world.problems.join(' | '));
  await ns.submitModal({ wanted: ['2'] });
  check('rang nélküli keresés kint van, a tipp megjelenik', /💡/.test(ns.view.text()), ns.view.text());

  // Elakadt frissítés újrapróbálása
  const owner3 = make('Szerkeszto', 'Premier 10k');
  world.advance(3 * 60 * 1000);
  const o3 = new Session(env2, owner3);
  await o3.command(); await o3.click('Premier'); await o3.submitModal({ wanted: ['3'] });
  const ad3 = adOf(channels.premier);
  const joiner = make('Jelentkezo', 'Premier 10k');
  const realEdit = ad3.edit.bind(ad3);
  let failures = 0;
  ad3.edit = async (payload) => { failures += 1; throw Object.assign(new Error('Service Unavailable'), { code: 0, status: 503 }); };
  await new Session(env2, joiner).click('Csatlakozom', ad3);
  check('sikertelen szerkesztés mellett is érvényes jelentkezés', failures >= 1 && manager.pendingEdits.size === 1, `${failures} / ${manager.pendingEdits.size}`);
  check('a hirdetés még a régi állapotot mutatja', !ad3.text().includes(joiner.id));
  ad3.edit = realEdit;
  await manager.sweep();
  check('a takarítás újrapróbálja és a hirdetés frissül', ad3.text().includes(joiner.id) && manager.pendingEdits.size === 0, ad3.text());
  world.console.length = 0;

  // Nem V2 (régi, embedes) üzenetet nem szerkesztünk
  const legacy = await channels.premier.send({ content: 'régi hirdetés', embeds: [{ title: 'régi' }] });
  const row = await (await require(src('database.js')).initDatabase()).get('SELECT id FROM lfg_posts ORDER BY id DESC');
  const post = await manager.getPost(Number(row.id));
  post.messageId = legacy.id;
  const before = legacy.history.length;
  const okEdit = await manager.editPostMessage(post);
  check('régi (embedes) üzenet szerkesztése kimarad hiba nélkül', okEdit === true && legacy.history.length === before && world.console.length === 0, world.console.join(' | '));

  log('\n===== ÖSSZEGZÉS =====');
  const failed = results.filter((r) => !r.ok);
  log(`${results.length - failed.length}/${results.length} rendben`);
  for (const f of failed) log(`  FAIL ${f.name}: ${f.detail}`);
  cleanup(world);
  process.exit(failed.length ? 2 : 0);
})().catch((error) => { process.stderr.write('TESZT HIBA ' + (error.stack || error) + '\n'); process.exit(1); });
