// Véletlenszerű terhelési teszt: sok tag véletlen műveleteket végez (keresés, jelentkezés, kezelés, szobaváltás, időugrás,
// törlés, kilépés), közben az invariánsokat ellenőrizzük. Ugyanaz a magérték ugyanazt a sorrendet adja.
const { boot, cleanup, Session, src } = require('./harness.js');

const SEED = Number(process.env.SEED || 1);
const STEPS = Number(process.env.STEPS || 400);
let state = SEED >>> 0;
const rand = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const out = (text) => process.stdout.write(text + '\n');

const PARENT = '5000000000000000001';
const failures = [];
const note = (message) => { if (!failures.includes(message)) failures.push(message); };

async function main() {
  const { initDatabase } = require(src('database.js'));
  const db = await initDatabase();
  await db.run('DELETE FROM lfg_posts');
  await db.run("DELETE FROM app_state WHERE state_key LIKE 'lfg%'");
  const env = await boot();
  const { world, manager, channels } = env;
  const role = env.rolesByName;
  const modes = [['Premier', 'premier', 'Premier 10k'], ['Versengő', 'versengo', 'Versengő Gold Nova'], ['Szárnysegéd', 'szarnyseged', 'Szárnysegéd Gold Nova'], ['Faceit', 'faceit', 'Faceit 5']];
  const members = [];
  for (let i = 0; i < 9; i += 1) {
    const [, , rank] = pick(modes);
    members.push(world.addMember(`Tag${i}`, { roleIds: [role('Premier').id, role(rank).id] }));
  }
  const staff = world.addMember('Mod', { staff: true });
  const rooms = [
    world.addVoiceChannel({ name: 'Csapat 1', parentId: PARENT, managed: true, userLimit: 5 }),
    world.addVoiceChannel({ name: 'Csapat 2', parentId: PARENT, managed: true, userLimit: 2 }),
    world.addVoiceChannel({ name: 'Társalgó', parentId: '9', userLimit: 0 }),
    world.addVoiceChannel({ name: '➕ | létrehozás', parentId: PARENT, lobby: true }),
  ];
  const sessions = new Map([...members, staff].map((m) => [m.id, new Session(env, m)]));
  const allSessions = () => [...sessions.values()];

  const ads = () => Object.values(channels).flatMap((ch) => [...ch.messages.cache.values()].filter((m) => !m.ephemeral && m.v2 && !m.deleted));

  let counters = { search: 0, join: 0, manage: 0, move: 0, time: 0, other: 0, harness: 0 };

  async function act(label, fn) {
    try {
      await fn();
    } catch (error) {
      // a próbakörnyezet korlátai (pl. nincs ilyen gomb a nézeten) nem hibák
      if (/Nincs ilyen gomb|le van tiltva|Link gomb|kötelező mezője üres|Nincs megnyitott/.test(error.message)) { counters.harness += 1; return; }
      note(`${label}: ${error.stack.split('\n').slice(0, 3).join(' | ')}`);
    }
  }

  async function checkInvariants(step, label) {
    // 1. konzol és API
    if (world.console.length) { note(`[${step} ${label}] konzol: ${world.console.splice(0).join(' | ')}`); }
    for (const problem of world.problems.splice(0)) note(`[${step} ${label}] API: ${problem}`);
    if (world.slow.length) note(`[${step} ${label}] lassú válasz: ${JSON.stringify(world.slow.splice(0))}`);
    // 2. adatbázis-invariánsok
    const open = await manager.listPosts(world.guild.id, { statuses: ['open'], limit: 100 });
    const seen = new Map();
    for (const post of open) {
      for (const member of post.members) {
        if (seen.has(member.id)) note(`[${step} ${label}] ${member.id} két nyitott keresésben (#${seen.get(member.id)} és #${post.id})`);
        seen.set(member.id, post.id);
      }
      const joiners = post.members.filter((m) => m.id !== post.ownerId).length;
      if (joiners >= post.wanted) note(`[${step} ${label}] #${post.id} nyitott, de betelt (${joiners}/${post.wanted})`);
      if (post.wanted < 1 || post.wanted > post.teamSize - 1) note(`[${step} ${label}] #${post.id} érvénytelen létszám (${post.wanted}/${post.teamSize})`);
    }
    const full = await manager.listPosts(world.guild.id, { statuses: ['full'], limit: 100 });
    for (const post of full) {
      const joiners = post.members.filter((m) => m.id !== post.ownerId).length;
      if (joiners < post.wanted) note(`[${step} ${label}] #${post.id} kész, de hiányzik tag (${joiners}/${post.wanted})`);
    }
    // 3. a megjelenített hirdetés egyezik az adatbázissal
    for (const post of [...open, ...full]) {
      const message = post.messageId ? [...Object.values(channels).flatMap((ch) => [...ch.messages.cache.values()])].find((m) => m.id === post.messageId) : null;
      if (!message || message.deleted) continue;
      const text = message.text();
      const needed = post.wanted - (post.members.length - 1);
      if (post.status === 'open' && !text.toLowerCase().includes(`még ${needed} játékos kell`)) note(`[${step} ${label}] #${post.id} hirdetése elavult: ${needed} kell, a kártyán: ${text.split('\n').find((l) => /játékos kell/.test(l))}`);
      // A kész csapat kártyája a szobája törlése után tömör összefoglaló (2026-11-29): ott a nevek látszanak, nem az említések.
      const compact = post.status === 'full' && post.roomDeletedAt;
      for (const member of post.members) {
        const name = String((member.id === post.ownerId ? post.meta?.ownerName ?? member.name : member.name) ?? '').slice(0, 31);
        const shown = compact ? (name && text.includes(name)) : text.includes(member.id);
        if (!shown) note(`[${step} ${label}] #${post.id} hirdetésén nem látszik ${member.id}${compact ? ` (${name})` : ''}`);
      }
    }
    // 4. a keresők nyilvántartása
    for (const post of open) if (manager.openOwners.get(post.ownerId) !== post.id && !manager.sweeping) note(`[${step} ${label}] #${post.id} hiányzik a keresők nyilvántartásából`);
    // 5. hangszobák: minden él szobát egy hirdetés tart nyilván
    const roomIds = new Set([...open, ...full].map((p) => p.roomChannelId).filter(Boolean));
    for (const room of world.guild.channels.cache.values()) {
      if (room.type === 2 && room.name.startsWith('Csapat · ') && !roomIds.has(room.id)) note(`[${step} ${label}] árva privát hangszoba: ${room.name}`);
    }
  }

  const randomSession = () => pick(allSessions());
  const answered = (interaction) => {
    if (interaction.deferred && !interaction.responses.some((r) => ['editReply', 'editReply(update)', 'followUp', 'update'].includes(r.type))) {
      return `deferred, de nincs végső válasz (${interaction.customId})`;
    }
    if (!interaction.deferred && !interaction.replied) return `egyáltalán nem válaszolt (${interaction.customId ?? interaction.kind})`;
    return null;
  };

  for (let step = 1; step <= STEPS; step += 1) {
    const roll = rand();
    let label = '';
    if (roll < 0.22) {
      label = 'új keresés'; counters.search += 1;
      const session = randomSession();
      const [modeLabel] = pick(modes);
      await act(label, async () => {
        const interaction = await session.start(modeLabel);
        const problem = interaction && answered(interaction);
        if (problem && !session.lastModal) note(`[${step} ${label}] ${problem}`);
        if (session.lastModal) {
          const wanted = String(1 + Math.floor(rand() * 4));
          const sub = await session.submitModal(modeLabel === 'Szárnysegéd' ? {} : { wanted: [wanted], note: chance(0.5) ? 'teszt megjegyzés' : '' });
          const p2 = answered(sub); if (p2) note(`[${step} ${label}] ${p2}`);
        }
      });
    } else if (roll < 0.50) {
      label = 'jelentkezés / kilépés'; counters.join += 1;
      const list = ads();
      if (list.length) {
        const ad = pick(list);
        const session = randomSession();
        await act(label, async () => {
          const interaction = await session.click(chance(0.8) ? 'Csatlakozom' : 'Kilépek', ad);
          const p = answered(interaction); if (p) note(`[${step} ${label}] ${p}`);
          if (session.view?.controls?.().some((c) => c.label === 'Igen, csatlakozom') && chance(0.7)) await session.click('Igen, csatlakozom');
        });
      }
    } else if (roll < 0.70) {
      label = 'kezelés'; counters.manage += 1;
      const list = ads();
      if (list.length) {
        const ad = pick(list);
        const ownerId = (ad.text().match(/<@(\d+)>/) || [])[1];
        const session = chance(0.85) ? sessions.get(ownerId) ?? randomSession() : (chance(0.5) ? sessions.get(staff.id) : randomSession());
        await act(label, async () => {
          const opened = await session.click('Kezelés', ad);
          const p = answered(opened); if (p) note(`[${step} ${label}] ${p}`);
          const view = session.view;
          for (let k = 0; k < 3 && view; k += 1) {
            const buttons = view.controls().filter((c) => !c.disabled && c.customId);
            if (!buttons.length) break;
            const choice = pick(buttons);
            if (choice.kind === 'select') {
              const values = choice.options.map((o) => o.value);
              const interaction = await session.select(choice.label, [pick(values)], view);
              const q = answered(interaction); if (q) note(`[${step} ${label}] ${q}`);
            } else {
              const interaction = await session.click(choice.customId, view);
              const q = interaction.modalShown ? null : answered(interaction); if (q) note(`[${step} ${label}] ${q}`);
              if (session.lastModal) {
                const sub = await session.submitModal({ wanted: [String(1 + Math.floor(rand() * 4))], when: [pick(['keep', 'now', 'in30', 'later'])] });
                const r = answered(sub); if (r) note(`[${step} ${label}] ${r}`);
              }
            }
          }
        });
      }
    } else if (roll < 0.80) {
      label = 'hangcsatorna'; counters.move += 1;
      const member = pick([...members, staff]);
      world.moveToVoice(member, pick([...rooms, null, null]));
      await sleep(30);
    } else if (roll < 0.88) {
      label = 'idő + takarítás'; counters.time += 1;
      world.advance(Math.floor(rand() * 25 * 60 * 1000));
      await act(label, () => manager.sweep());
      // üres szobák
      for (const room of world.guild.channels.cache.values()) if (room.type === 2 && room.members?.size) { /* használatban */ }
    } else if (roll < 0.915) {
      label = 'verseny (egyidejű műveletek)'; counters.race = (counters.race || 0) + 1;
      const list = ads();
      if (list.length) {
        const ad = pick(list);
        const ownerId = (ad.text().match(/<@(\d+)>/) || [])[1];
        const fighters = [randomSession(), randomSession(), randomSession()];
        const tasks = fighters.map((session) => act(label, async () => {
          const interaction = await session.click(chance(0.85) ? 'Csatlakozom' : 'Kilépek', ad);
          const p = answered(interaction); if (p) note(`[${step} ${label}] ${p}`);
        }));
        const owner = sessions.get(ownerId);
        if (owner && chance(0.5)) tasks.push(act(label, async () => { await owner.click('Kezelés', ad); const v = owner.view; const b = v?.controls().find((c) => /Lezárás|\+1 óra/.test(c.label) && !c.disabled); if (b) await owner.click(b.label, v); }));
        // két keresés indítása egyszerre ugyanattól
        const starter = randomSession();
        tasks.push(act(label, async () => { await starter.start('Premier'); if (starter.lastModal) await starter.submitModal({ wanted: ['2'] }); }));
        await Promise.all(tasks);
      }
    } else if (roll < 0.93) {
      label = 'hirdetés törlése'; counters.other += 1;
      const list = ads();
      if (list.length) await act(label, () => pick(list).delete());
      await sleep(30);
    } else if (roll < 0.95) {
      label = 'tag kilép'; counters.other += 1;
      const member = pick(members);
      if (world.guild.members.cache.has(member.id)) {
        world.removeMember(member);
        await sleep(30);
        // A kártya újrarajzolása terhelt gépen tovább tarthat: megvárjuk a futó műveleteket (legfeljebb 2 másodpercig).
        for (let i = 0; i < 40 && manager.postLocks.size; i += 1) await sleep(50);
      }
    } else {
      label = 'elavult gomb'; counters.other += 1;
      const session = randomSession();
      await act(label, async () => {
        // a megszűnt menü/lista/panel régi üzeneteinek gombjai: mindig érthető választ kell kapniuk
        const customId = pick(['lfg2:hub', 'lfg2:list', 'lfg2:mine', 'lfg2:panel', 'lfg2:start:premier', 'lfg2:lfcompat:all.0']);
        const interaction = world.fakeComponent(session.user, { channel: session.channel }, { kind: 'button', customId });
        await session.dispatch(interaction);
        const p = answered(interaction); if (p) note(`[${step} ${label}] ${p}`);
        if (!/már nem használható/.test(JSON.stringify(interaction.responses))) note(`[${step} ${label}] ${customId}: nincs „már nem használható” válasz`);
      });
    }
    // néha két művelet egyszerre (verseny)
    await sleep(20);
    await checkInvariants(step, label);
    if (failures.length > 12) break;
  }

  // a végén: takarítás és újabb ellenőrzés
  world.advance(30 * 60 * 1000);
  await manager.sweep();
  await sleep(60);
  await checkInvariants('vég', 'záró takarítás');

  out(`SEED=${SEED} lépés=${STEPS} ${JSON.stringify(counters)}`);
  const open = await manager.listPosts(world.guild.id, { statuses: ['open', 'full', 'closed', 'expired', 'replaced'], limit: 100 });
  out(`létrehozott keresések (összes állapot): ${open.length}`);
  if (failures.length) { out('HIBÁK:'); for (const f of failures) out('  - ' + f); } else out('Minden invariáns teljesült.');
  cleanup(world);
  process.exit(failures.length ? 2 : 0);
}

main().catch((error) => { process.stderr.write('TESZT HIBA ' + (error.stack || error) + '\n'); process.exit(1); });
