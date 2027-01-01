// A dicséretek próbája (src/services/praiseFlow.js, praiseStore.js, praiseCard.js): a kész csapat „Dicséret” gombja, a /rep parancs,
// minden szabály (ki, kit, mikor, hányszor), a számok a hirdetés képén, és a hibák érthető kezelése. Kamu adatokkal, valódi SQL-lel.
const { boot, cleanup, Session, src } = require('./harness.js');

const results = [];
function check(name, condition, detail = '') {
  results.push(Boolean(condition));
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}\n`);
}
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

(async () => {
  const { initDatabase } = require(src('database.js'));
  const { praiseCounts, praiseSummary } = require(src('services/praiseStore.js'));
  const { lobbyData, buildAdCard } = require(src('services/lfgCard.js'));
  const { renderPraiseCard } = require(src('services/praiseCard.js'));
  const { renderLobbyCard } = require(src('services/lfgLobbyCard.js'));
  const { MODES } = require(src('services/lfgModes.js'));
  const { dayKey } = require(src('services/lfgTime.js'));
  const { loadImage } = require('@napi-rs/canvas');
  const db = await initDatabase();
  const env = await boot();
  const { world, manager, channels } = env;
  const rep = require(src('commands/rep.js'));
  const make = (name) => world.addMember(name, { roleIds: [env.rolesByName('Premier').id, env.rolesByName('Premier 10k').id] });
  const rows = () => db.all('SELECT * FROM player_praises ORDER BY id');
  const labels = (message) => (message?.controls() ?? []).map((control) => control.label);
  const options = (message) => (message?.controls() ?? []).filter((control) => control.kind === 'select').flatMap((control) => control.options.map((option) => option.label));
  const buttonOf = (message) => message.controls().find((control) => control.label === 'Dicséret');
  // A próba a nap közepén kezdődik, hogy a „naponta 5” ne essen véletlenül éjfélre.
  while (new Date(Date.now()).getUTCHours() !== 10) world.advance(HOUR);

  async function runRep(member, target = null) {
    const session = new Session(env, member);
    const interaction = world.fakeCommand(member.user, channels.premier, target ? { tag: target.user ?? target } : {});
    await rep.execute(interaction);
    session.captureView(interaction);
    return session;
  }

  // Kész csapat: a kereső kiírja, a többiek csatlakoznak.
  async function team(owner, joiners, mode = 'Szárnysegéd') {
    world.advance(3 * MINUTE);
    const session = new Session(env, owner);
    await session.start(mode);
    await session.submitModal(mode === 'Szárnysegéd' ? {} : { wanted: [String(joiners.length)] });
    const post = (await manager.activePostsOf(world.guild.id, owner.id)).find((item) => item.ownerId === owner.id);
    const ad = world.client.channels.cache.get(post.channelId).messages.cache.get(post.messageId);
    for (const joiner of joiners) {
      const joining = new Session(env, joiner);
      // eslint-disable-next-line no-await-in-loop
      await joining.click('Csatlakozom', ad);
      // eslint-disable-next-line no-await-in-loop
      if (joining.view?.controls().some((control) => /^Igen/.test(control.label))) await joining.click((control) => /^Igen/.test(control.label));
    }
    return { post: await manager.getPost(post.id), ad };
  }

  // --- 1. A kész csapat gombja ---
  const [anna, bela, cili, dani, eva] = ['Anna', 'Béla', 'Cili', 'Dani', 'Éva'].map(make);
  const outsider = make('Kívülálló');
  const first = await team(anna, [bela]);
  check('a kész csapat kártyáján van Dicséret gomb', first.post.status === 'full' && Boolean(buttonOf(first.ad)), labels(first.ad).join());

  const early = new Session(env, bela);
  await early.click('Dicséret', first.ad);
  check('a meccs előtt még nem lehet dicsérni, és megmondja, mikortól', /A meccs után dicsérheted meg: \*\*Anna\*\* <t:\d+:R>/.test(early.view.text()) && labels(early.view).length === 0, early.view.text());
  check('a panel privát', early.view.ephemeral === true && early.view.v2 === true);

  world.advance(16 * MINUTE);
  await manager.sweep();
  const compact = await manager.getPost(first.post.id);
  check('a szoba törlése után a tömör kártyán is ott a gomb', Boolean(compact.roomDeletedAt) && labels(first.ad).join() === 'Dicséret' && /A \*\*Dicséret\*\* gombbal/.test(first.ad.text()), `${labels(first.ad)} ${first.ad.text()}`);

  const strange = new Session(env, outsider);
  await strange.click('Dicséret', first.ad);
  check('aki nem volt a csapatban, nem adhat, és érti, miért', /Ez nem a te csapatod volt/.test(strange.view.text()) && labels(strange.view).length === 0, strange.view.text());

  const giver = new Session(env, bela);
  await giver.click('Dicséret', first.ad);
  check('egyetlen csapattársnál rögtön az indokok jönnek', /Miért dicséred meg\?/.test(giver.view.text()) && labels(giver.view).join() === 'Jó kommunikáció,Csapatjátékos,Jó hangulat', labels(giver.view).join());
  const reasonPanel = giver.view;
  const before = reasonPanel.controls();
  await giver.click('Jó kommunikáció');
  check('a dicséret rögzül', (await rows()).length === 1 && (await rows())[0].to_user_id === anna.id && (await rows())[0].reason === 'comms' && Number((await rows())[0].post_id) === first.post.id, JSON.stringify(await rows()));
  check('a visszajelzés ugyanabban az üzenetben, képpel', giver.view === reasonPanel && /Megdicsérted!/.test(giver.view.text()) && /Ma még 4/.test(giver.view.text()) && JSON.stringify(giver.view.components).includes('attachment://dicseret.png'), giver.view.text());

  // A régi gombok (pl. másik eszközön nyitva maradt panel) újra megnyomva sem adnak másodikat.
  const again = world.fakeComponent(bela.user, reasonPanel, before.find((control) => control.label === 'Csapatjátékos'));
  await manager.handleInteraction(again);
  check('ugyanannak egy héten belül nem adható még egy', (await rows()).length === 1 && /ezen a héten már kapott/.test(reasonPanel.text()), reasonPanel.text());

  // Dupla kattintás egyszerre.
  const back = new Session(env, anna);
  await back.click('Dicséret', first.ad);
  const control = back.view.controls().find((item) => item.label === 'Csapatjátékos');
  await Promise.all([1, 2, 3].map(() => manager.handleInteraction(world.fakeComponent(anna.user, back.view, control))));
  check('a többszöri gyors kattintás egy dicséretet ad', (await rows()).length === 2, String((await rows()).length));

  // --- 2. A /rep ---
  const empty = await runRep(outsider);
  check('/rep csapat nélkül: saját kártya és útmutatás', /Még nincs kit megdicsérned/.test(empty.view.text()) && empty.view.ephemeral && JSON.stringify(empty.view.components).includes('dicseret.png'), empty.view.text());
  const foreign = await runRep(outsider, anna);
  check('/rep idegennek: nem lehet, és érthető, miért', /nem volt csapattársad/.test(foreign.view.text()) && labels(foreign.view).length === 0, foreign.view.text());
  const self = await runRep(anna, anna);
  check('/rep magadnak: nem lehet', /Magadat nem dicsérheted meg/.test(self.view.text()) && (await rows()).length === 2, self.view.text());
  const bot = await runRep(anna, world.client.user);
  check('/rep botnak: nem lehet', /Botot nem lehet/.test(bot.view.text()));

  const big = await team(cili, [anna, bela, dani, eva], 'Premier');
  check('ötfős csapat összeállt', big.post.status === 'full' && big.post.members.length === 5, big.post.status);
  world.advance(20 * MINUTE);
  const list = await runRep(anna);
  check('/rep: a lista a megdicsérhető csapattársakkal', options(list.view).sort().join() === ['Cili', 'Dani', 'Éva'].sort().join(), options(list.view).join());
  check('/rep: akit már megdicsért, azt is mutatja', /\*\*Béla\*\*: már megdicsérted, újra <t:/.test(list.view.text()), list.view.text());
  await list.select('Válassz csapattársat', [cili.id]);
  check('a kiválasztott társ kártyája és az indokok', /\*\*Cili\*\*/.test(list.view.text()) && labels(list.view).includes('Másik csapattárs'), labels(list.view).join());
  await list.click('Jó hangulat');
  await list.click('Másik csapattárs dicsérete');
  check('utána folytatható a többivel', options(list.view).sort().join() === ['Dani', 'Éva'].sort().join(), options(list.view).join());
  const direct = await runRep(anna, dani);
  await direct.click('Csapatjátékos');
  check('/rep tag: rögtön az indokok', /Megdicsérted!/.test(direct.view.text()));
  const evaPick = await runRep(anna, eva);
  await evaPick.click('Jó hangulat');
  check('elfogytak a társak: nincs „másik” gomb', labels(evaPick.view).length === 0 && (await rows()).length === 5, labels(evaPick.view).join());

  // --- 3. Napi korlát, hét nap, nap váltása ---
  const fans = ['F1', 'F2'].map(make);
  const extra1 = await team(anna, [fans[0]]);
  world.advance(16 * MINUTE);
  const fifth = new Session(env, anna);
  await fifth.click('Dicséret', extra1.ad);
  await fifth.click('Csapatjátékos');
  check('az ötödik: szól, hogy mára ez volt az utolsó', /Ma ez volt az utolsó/.test(fifth.view.text()), fifth.view.text());
  const extra2 = await team(anna, [fans[1]]);
  world.advance(16 * MINUTE);
  const sixth = new Session(env, anna);
  await sixth.click('Dicséret', extra2.ad);
  check('a hatodik aznap nem megy', /mind az 5 dicséretedet/.test(sixth.view.text()) && labels(sixth.view).length === 0 && (await rows()).length === 6, sixth.view.text());
  const limited = await runRep(anna);
  check('/rep is jelzi a napi korlátot', /Mára elfogytak/.test(limited.view.text()) && options(limited.view).length === 0);
  const today = dayKey(Date.now());
  while (dayKey(Date.now()) === today) world.advance(HOUR);
  const tomorrow = await runRep(anna, fans[1]);
  await tomorrow.click('Jó kommunikáció');
  check('másnap (budapesti idő) újra adható', (await rows()).length === 7, tomorrow.view.text());

  // --- 4. Félbehagyott keresés és időpont ---
  world.advance(5 * MINUTE);
  const openSession = new Session(env, dani);
  await openSession.start('Premier');
  await openSession.submitModal({ wanted: ['4'] });
  const openPost = (await manager.activePostsOf(world.guild.id, dani.id))[0];
  const openAd = channels.premier.messages.cache.get(openPost.messageId);
  await new Session(env, fans[0]).click('Csatlakozom', openAd);
  world.advance(16 * MINUTE);
  let partial = await runRep(fans[0], dani);
  check('nyitott keresés még nem csapat', /nem volt csapattársad/.test(partial.view.text()), partial.view.text());
  await manager.finish(openPost.id, 'closed', { reason: 'owner' });
  partial = await runRep(fans[0], dani);
  check('a lezárt, félig megtelt csapat tagjai megdicsérhetik egymást', /Miért dicséred meg/.test(partial.view.text()), partial.view.text());
  check('a lezárt (nem kész) keresés kártyáján nincs gomb', labels(openAd).length === 0, labels(openAd).join());

  const scheduled = { ...first.post, id: 9999, meta: { whenKind: 'at', startsAt: Date.now() + 2 * HOUR }, closedAt: Date.now() - HOUR };
  const realGetPost = manager.getPostIn;
  manager.getPostIn = async (guildId, id) => (id === 9999 ? scheduled : realGetPost.call(manager, guildId, id));
  const planned = await manager.praise.overview(world.guild, bela.id, '9999');
  check('megbeszélt időpontnál csak az időpont után 15 perccel', planned.mates[0].at === scheduled.meta.startsAt + 15 * MINUTE, JSON.stringify(planned.mates.map((mate) => mate.at)));
  manager.getPostIn = realGetPost;

  // --- 5. Kitiltott állapotok, kilépett tag ---
  fans[0].communicationDisabledUntilTimestamp = Date.now() + HOUR;
  const timedOut = await runRep(fans[0], dani);
  check('timeout alatt nem adható', /Timeout alatt/.test(timedOut.view.text()) && labels(timedOut.view).length === 0);
  fans[0].communicationDisabledUntilTimestamp = null;
  const leaving = await runRep(fans[0], dani);
  const count = (await rows()).length;
  world.removeMember(dani);
  await leaving.click('Jó hangulat');
  check('aki közben kilépett a szerverről, nem kaphat', (await rows()).length === count && /már nincs a szerveren/.test(leaving.view.text()), leaving.view.text());

  // --- 6. Számok a képeken ---
  const summary = await praiseSummary(world.guild.id, anna.id);
  check('az összesítés indokonként', summary.total === 1 && summary.reasons.comms === 1 && summary.reasons.team === 0, JSON.stringify(summary));
  const counts = await praiseCounts(world.guild.id, [anna.id, cili.id, outsider.id]);
  check('több tag száma egyszerre', counts.get(anna.id) === 1 && counts.get(cili.id) === 1 && !counts.has(outsider.id));
  check('másik szerver dicséretei nem számítanak', (await praiseCounts('1', [anna.id])).size === 0);
  const data = lobbyData(big.post, { praiseFor: (id) => counts.get(id) ?? 0 });
  check('a hirdetés képének adataiban ott a szám', data.slots[0].praises === 1 && data.slots.length === 5, JSON.stringify(data.slots[0]));
  const plainImage = await renderLobbyCard({ ...data, slots: data.slots.map((slot) => ({ ...slot, praises: 0 })) });
  const withImage = await renderLobbyCard(data);
  check('a szám látszik a képen', !plainImage.equals(withImage));
  for (const mode of Object.keys(MODES)) {
    const post = { ...big.post, mode, teamSize: MODES[mode].teamSize, wanted: MODES[mode].teamSize - 1, members: big.post.members.slice(0, MODES[mode].teamSize) };
    // eslint-disable-next-line no-await-in-loop
    const image = await loadImage(await renderLobbyCard(lobbyData(post, { praiseFor: () => 1234 })));
    check(`${mode}: nagy számmal is elkészül a kép`, image.width === 1100);
  }
  for (const [label, input] of [['kép nélkül', { name: 'X' }], ['hosszú név, nagy számok', { name: '𝕏'.repeat(40), total: 123456, reasons: { comms: 99999, team: 9999, mood: 13458 }, added: 'mood' }]]) {
    // eslint-disable-next-line no-await-in-loop
    const image = await loadImage(await renderPraiseCard(input));
    check(`dicséret-kártya ${label}`, image.width === 1100 && image.height === 400);
  }
  const old = { ...big.post, closedAt: Date.now() - 8 * DAY, roomDeletedAt: Date.now() };
  check('egy hét után a kártyáról lekerül a gomb', !JSON.stringify(buildAdCard(old).components[0].toJSON()).includes('lfg2:praise'));

  // --- 7. Egy hét múlva ---
  world.advance(8 * DAY);
  const expired = new Session(env, bela);
  const late = world.fakeComponent(bela.user, first.ad, { kind: 'button', customId: `lfg2:praise:${first.post.id}` });
  await manager.handleInteraction(late);
  expired.captureView(late);
  check('a régi gomb egy hét után érthető választ ad', /túl régi/.test(expired.view.text()), expired.view.text());
  const rematch = await team(anna, [bela]);
  world.advance(16 * MINUTE);
  const second = new Session(env, bela);
  await second.click('Dicséret', rematch.ad);
  await second.click('Jó hangulat');
  check('egy hét után ugyanaz a társ újra megdicsérhető', (await praiseSummary(world.guild.id, anna.id)).total === 2, second.view.text());

  // --- 8. Hibák ---
  await sleep(50);
  check('nincs konzol-hiba', world.console.length === 0, world.console.join(' | '));
  check('minden üzenet a Discord határain belül', world.problems.length === 0, world.problems.join(' | '));
  const render = manager.praise.render;
  manager.praise.render = async () => { throw new Error('próba-hiba'); };
  const noImage = await runRep(anna);
  check('kép nélkül is működik', noImage.view.text().length > 20 && !JSON.stringify(noImage.view.components).includes('dicseret.png'));
  manager.praise.render = render;
  const recent = manager.recentTeamsOf;
  manager.recentTeamsOf = async () => { throw new Error('próba-adatbázishiba'); };
  const broken = await runRep(anna);
  check('adatbázis-hibánál nem marad „Egy pillanat…”', /Most nem sikerült/.test(broken.view.text()), broken.view.text());
  manager.recentTeamsOf = recent;

  manager.stop();
  cleanup(world);
  const failed = results.filter((ok) => !ok).length;
  process.stdout.write(`${results.length - failed}/${results.length} rendben\n`);
  process.exit(failed ? 2 : 0);
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack ?? error}\n`); cleanup(null); process.exit(1); });
