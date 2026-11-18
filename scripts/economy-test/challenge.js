// /kihívás: kihívás és elfogadás a Discordon, letét, a sorozat a szerver párbajaiból (a valódi ELO-rögzítésen át is),
// győzelem, a kassza megmaradása, elutasítás/visszavonás/lejárat, fedezethiány, érvénytelen kihívások (Steam-kötés nélkül,
// magad, bot, túl nagy tét, foglalt tag, nem elérhető szerver), lemondás a gyülekezés alatt, a gyülekezés lejárata,
// távollét (feladás) és mindkét fél távolléte, néma szerver, felső időkorlát, újraindulás utáni folytatás (egyszeri
// kifizetés), más párbajok nem számítanak, a pluginnak adott lista (Discord-azonosító nélkül), a valódi rajzoló.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 97 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realCard = require(src('services/challengeCard.js'));
  const realBoard = require(src('services/leaderboardCard.js'));
  env.stubModule('services/leaderboardCard.js', { ...realBoard, async loadAvatarImage() { return null; } });
  env.stubModule('services/challengeCard.js', { ...realCard, async renderChallengeCard() { return Buffer.from('kamu-png'); } });
  const challengesModule = require(src('services/arenaChallenges.js'));
  const { ArenaChallenges, GATHER_MS, ABSENT_MS, PLUGIN_SILENT_MS, MAX_MS } = challengesModule;
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const game = env.load('kihivas');
  const raw = () => env.db.raw;

  let service = new ArenaChallenges({ guildId: world.guild.id });
  world.client.arenaChallenges = service;
  game.attach(world.client, service);
  service.start();

  let steamCounter = 1000;
  const steamOf = new Map();
  async function player(name, balance, { link = true } = {}) {
    const user = await env.user(name, balance);
    if (link) {
      steamCounter += 1;
      const steamId64 = `765611980000${String(steamCounter).padStart(5, '0')}`;
      await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, steamId64, Date.now(), Date.now());
      steamOf.set(user.id, steamId64);
    }
    return user;
  }
  // A plugin lekérdezése (pár másodpercenként), a szerveren lévők SteamID-jével.
  const poll = (...users) => service.pollFromServer(users.map((u) => steamOf.get(u.id)));
  async function keepPolling(ms, ...users) {
    for (let t = 0; t < ms; t += 5000) {
      poll(...users);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(5000);
    }
  }
  const duel = (winner, loser) => service.onDuel({ winner: { steamId64: steamOf.get(winner.id) }, loser: { steamId64: steamOf.get(loser.id) } });

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const phaseOf = (message) => altOf(message).split(' | ')[1] ?? null;
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    return match ? match[1].trim() : null;
  };
  async function challenge(a, b, stake, firstTo) {
    poll(a, b);
    const command = world.command(game, a, { ellenfel: b, kredit: stake, ...(firstTo ? { gyozelem: firstTo } : {}) });
    await env.advance(500);
    return command;
  }
  async function accept(b, message) {
    world.click(b, message, 'Elfogadom');
    await env.advance(800);
  }

  await section('CH1 teljes sorozat (első 2 győzelemig): letét, élő állás, győzelem, a kassza a győztesé', async () => {
    const a = await player('Zsolt', 10_000);
    const b = await player('Kopy', 10_000);
    const { replyMessage: message } = await challenge(a, b, 2500);
    check('a kihívó tétje levonódott, a kártya „Kihívás”', (await env.balance(a)) === 7500 && phaseOf(message) === 'Kihívás', altOf(message));
    await accept(b, message);
    check('elfogadás: mindkét tét letétben, „Gyülekező”', (await env.balance(b)) === 7500 && phaseOf(message) === 'Gyülekező', altOf(message));
    check('a gyülekezés alatt van csatlakozás- és lemondás-gomb', message.buttons().some((x) => /Lemondás/.test(x.label)));
    const pairs = poll(a, b);
    check('a plugin listájában a két SteamID és az állás (Discord-azonosító nélkül)', pairs.length === 1 && pairs[0].a === steamOf.get(a.id)
      && pairs[0].b === steamOf.get(b.id) && pairs[0].firstTo === 2 && !JSON.stringify(pairs).includes(a.id), JSON.stringify(pairs));
    await duel(a, b);
    await env.advance(500);
    check('első párbaj: „Élő”, 1–0', phaseOf(message) === 'Élő' && fieldOf(message, 'Állás') === '1–0', altOf(message));
    check('a sorozat alatt már nem mondható le', !message.buttons().some((x) => /Lemondás/.test(x.label)));
    await duel(b, a);
    await env.advance(300);
    await duel(a, b);
    await env.advance(800);
    check('2–1: „Győzelem”, a győztes a kihívó', phaseOf(message) === 'Győzelem' && fieldOf(message, 'Győztes') === a.username && fieldOf(message, 'Állás') === '2–1', altOf(message));
    check('a kassza a győztesé: +2500 / −2500', (await env.balance(a)) === 12_500 && (await env.balance(b)) === 7500);
    const announce = message.channel.messages?.cache ? [...message.channel.messages.cache.values()].pop() : null;
    check('a csatornában eredményhirdetés, mindkét tag megemlítve', /megnyerte a kihívást/.test(announce?.text() ?? '') && announce?.text().includes(`<@${a.id}>`), announce?.text());
    check('a lezárt sorozat már nincs a plugin listájában', poll(a, b).length === 0);
  });

  await section('CH2 sok sorozat véletlen eredménnyel: a két tag együttes egyenlege mindig megmarad', async () => {
    let wrong = 0;
    for (let i = 0; i < 12; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const a = await player('Sok', 20_000);
      // eslint-disable-next-line no-await-in-loop
      const b = await player('Sok', 20_000);
      const firstTo = (i % 3) + 1;
      const stake = 100 + i * 211;
      // eslint-disable-next-line no-await-in-loop
      const { replyMessage: message } = await challenge(a, b, stake, firstTo);
      // eslint-disable-next-line no-await-in-loop
      await accept(b, message);
      let guard = 0;
      while (phaseOf(message) !== 'Győzelem' && guard < 10) {
        guard += 1;
        // eslint-disable-next-line no-await-in-loop
        if (Math.random() < 0.5) await duel(a, b); else await duel(b, a);
        // eslint-disable-next-line no-await-in-loop
        await env.advance(400);
      }
      // eslint-disable-next-line no-await-in-loop
      const [balA, balB] = [await env.balance(a), await env.balance(b)];
      const winnerIsA = fieldOf(message, 'Győztes') === a.username;
      if (balA + balB !== 40_000) wrong += 1;
      if ((winnerIsA ? balA : balB) !== 20_000 + stake) wrong += 1;
      const [sa, sb] = (fieldOf(message, 'Állás') ?? '0–0').split('–').map(Number);
      if (Math.max(sa, sb) !== firstTo) wrong += 1;
    }
    check('12 sorozat (1, 2 és 3 győzelemig): minden egyenleg és állás pontos', wrong === 0, `${wrong} hiba`);
  });

  await section('CH3 elutasítás, visszavonás, 5 perces lejárat, fedezethiány: a kihívó tétje visszajár', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 1000);
    world.click(b, first.replyMessage, 'Elutasítom');
    await env.advance(500);
    check('elutasítás', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000 && fieldOf(first.replyMessage, 'Ok') === 'declined');
    const second = await challenge(a, b, 1000);
    world.click(a, second.replyMessage, 'Visszavonom');
    await env.advance(500);
    check('visszavonás', (await env.balance(a)) === 5000 && fieldOf(second.replyMessage, 'Ok') === 'cancelled');
    const third = await challenge(a, b, 1000);
    for (let i = 0; i < 6; i += 1) {
      poll(a, b);
      await env.advance(60_000); // eslint-disable-line no-await-in-loop
    }
    check('5 perc után lejár, gomb nélkül', (await env.balance(a)) === 5000 && fieldOf(third.replyMessage, 'Ok') === 'pending_expired' && third.replyMessage.activeButtons().length === 0);
    const poor = await player('Szegeny', 300);
    const fourth = await challenge(a, poor, 1000);
    const press = world.click(poor, fourth.replyMessage, 'Elfogadom');
    await env.advance(800);
    check('az ellenfél fedezete nélkül: a kihívó tétje visszajár', (await env.balance(a)) === 5000 && (await env.balance(poor)) === 300
      && fieldOf(fourth.replyMessage, 'Ok') === 'failed' && /Nincs elég egyenleged/.test(press.followUps[0]?.text() ?? ''));
  });

  await section('CH4 érvénytelen kihívások: Steam-kötés, magad, bot, tét, foglalt tag, nem elérhető szerver', async () => {
    const a = await player('A', 50_000);
    const b = await player('B', 50_000);
    const noLink = await player('Kotetlen', 5000, { link: false });
    const r1 = await challenge(noLink, b, 100);
    check('Steam-kötés nélkül a kihívó nem indíthat (/párosítás tipp)', /\/párosítás/.test(r1.replyMessage?.text() ?? '') && (await env.balance(noLink)) === 5000);
    const r2 = await challenge(a, noLink, 100);
    check('Steam-kötés nélküli ellenfél nem hívható ki', /nem kötötte össze/.test(r2.replyMessage?.text() ?? '') && (await env.balance(a)) === 50_000);
    check('magadat nem', /Magadat/.test((await challenge(a, a, 100)).replyMessage?.text() ?? ''));
    check('botot nem', /Botot/.test((await challenge(a, world.client.user, 100)).replyMessage?.text() ?? ''));
    check('túl nagy tét nem', /Érvénytelen tét/.test((await challenge(a, b, 30_000)).replyMessage?.text() ?? ''));
    const running = await challenge(a, b, 100);
    const c = await player('C', 5000);
    check('foglalt ellenfél nem (függő kihívás)', /ellenfeledn/.test((await challenge(c, b, 100)).replyMessage?.text() ?? ''));
    await accept(b, running.replyMessage);
    check('foglalt kihívó nem (folyamatban lévő sorozat)', /Már van egy folyamatban/.test((await challenge(a, c, 100)).replyMessage?.text() ?? ''));
    world.click(a, running.replyMessage, (x) => /Lemondás/.test(x.label));
    await env.advance(800);
    // A plugin percek óta nem kérdezett: a szerver nem elérhető.
    await env.advance(3 * 60_000);
    const down = world.command(game, a, { ellenfel: c, kredit: 100 });
    await env.advance(500);
    check('ha a szerver (plugin) nem jelentkezik, nem indítható kihívás', /nem fogad kihívást/.test(down.replyMessage?.text() ?? '') && (await env.balance(a)) === 50_000);
  });

  await section('CH5 lemondás és lejárat a gyülekezés alatt: mindkét tét visszajár; idegen nem mondhat le', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const x = await player('Idegen', 5000);
    const first = await challenge(a, b, 2000);
    await accept(b, first.replyMessage);
    const foreign = world.click(x, first.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(500);
    check('idegen nem mondhatja le', /nem a te kihívásod/.test(foreign.replyMessage?.text() ?? '') && phaseOf(first.replyMessage) === 'Gyülekező');
    world.click(b, first.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(800);
    check('lemondás: mindkét tét visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000 && fieldOf(first.replyMessage, 'Ok') === 'cancelled', altOf(first.replyMessage));
    const second = await challenge(a, b, 2000);
    await accept(b, second.replyMessage);
    await keepPolling(GATHER_MS + 30_000, a, b); // mindketten fent vannak, de nem párbajoztak
    check('15 perc gyülekezés után, ha mindketten fent voltak: mindkét tét visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000
      && fieldOf(second.replyMessage, 'Ok') === 'expired', altOf(second.replyMessage));
    const third = await challenge(a, b, 2000);
    await accept(b, third.replyMessage);
    await keepPolling(GATHER_MS + 30_000); // a plugin él, de senki nem jött fel
    check('ha egyikük sem jött fel: mindkét tét visszajár', (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000
      && fieldOf(third.replyMessage, 'Ok') === 'expired', altOf(third.replyMessage));
  });

  // A tulajdonos döntése (2026-11-18): aki a gyülekezés alatt feljött a szerverre, nyer, ha a másik egyszer sem jött.
  await section('CH5b nem jött el: aki a gyülekezés alatt fent volt, viszi a kasszát; vakfoltnál (kiesés, újraindulás) visszajár', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 2000);
    await accept(b, first.replyMessage);
    const channelBefore = world.messages.length;
    await keepPolling(GATHER_MS + 30_000, a); // csak a kihívó jött fel
    check('csak a kihívó jött fel: ő nyer, a kassza az övé', phaseOf(first.replyMessage) === 'Győzelem' && fieldOf(first.replyMessage, 'Ok') === 'no_show'
      && fieldOf(first.replyMessage, 'Győztes') === a.username && (await env.balance(a)) === 7000 && (await env.balance(b)) === 3000, altOf(first.replyMessage));
    const announce = world.messages.slice(channelBefore).map((m) => m.content).find((text) => /megnyerte a kihívást/.test(text ?? '')) ?? '';
    check('a csatornában: ki nem jött fel, és mennyi a nyeremény', new RegExp(`<@${b.id}> 15 perc alatt nem jött fel a szerverre`).test(announce) && /\*\*4[\s\u00a0.]?000\*\* kredit/.test(announce), announce);

    const c = await player('C', 5000);
    const d = await player('D', 5000);
    const second = await challenge(c, d, 1000);
    await accept(d, second.replyMessage);
    await keepPolling(5 * 60_000);
    await keepPolling(GATHER_MS - 5 * 60_000 + 30_000, d); // a kihívott jött fel (később), a kihívó nem
    check('csak a kihívott jött fel: ő nyer', fieldOf(second.replyMessage, 'Ok') === 'no_show' && fieldOf(second.replyMessage, 'Győztes') === d.username
      && (await env.balance(c)) === 4000 && (await env.balance(d)) === 6000, altOf(second.replyMessage));

    const e = await player('E', 5000);
    const f = await player('F', 5000);
    const third = await challenge(e, f, 1000);
    await accept(f, third.replyMessage);
    await keepPolling(60_000, e);
    await env.advance(3 * 60_000); // a plugin 3 percig nem kérdez (a figyelésben vakfolt: F ezalatt fent lehetett)
    await keepPolling(GATHER_MS, e);
    check('kiesett a figyelés: senki nem nyerhet „nem jött el” címen, mindkét tét visszajár', fieldOf(third.replyMessage, 'Ok') === 'expired'
      && (await env.balance(e)) === 5000 && (await env.balance(f)) === 5000, altOf(third.replyMessage));

    const g = await player('G', 5000);
    const h = await player('H', 5000);
    const fourth = await challenge(g, h, 1000);
    await accept(h, fourth.replyMessage);
    await keepPolling(60_000, g);
    // „Újraindulás” a gyülekezés alatt: a leállás alatt nem láttuk, ki volt fent.
    service.stop();
    const restarted = new ArenaChallenges({ guildId: world.guild.id });
    await restarted.load();
    check('újraindulás után a gyülekezés megjelölve (vakfolt)', restarted.active().find((x) => x.a.discordId === g.id)?.presenceGap === true);
    service = restarted;
    world.client.arenaChallenges = service;
    game.attach(world.client, service);
    service.start();
    await keepPolling(GATHER_MS, g);
    check('újraindulás a gyülekezés alatt: mindkét tét visszajár', (await env.balance(g)) === 5000 && (await env.balance(h)) === 5000);

    const i = await player('I', 5000);
    const j = await player('J', 5000);
    const fifth = await challenge(i, j, 1000);
    await accept(j, fifth.replyMessage);
    await keepPolling(2 * 60_000, i, j); // mindketten feljöttek, aztán J kilépett, mielőtt párosíthatta volna őket
    await keepPolling(GATHER_MS, i);
    check('mindketten fent voltak (az egyik később kilépett): mindkét tét visszajár', fieldOf(fifth.replyMessage, 'Ok') === 'expired'
      && (await env.balance(i)) === 5000 && (await env.balance(j)) === 5000, altOf(fifth.replyMessage));
  });

  // A tulajdonos döntése (2026-11-18): aki még nem jött fel, nem mondhatja le, ha az ellenfele már fent volt.
  await section('CH5c lemondás: aki még nem jött fel, nem mondhatja le, ha az ellenfele már fent volt', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 1000);
    await accept(b, first.replyMessage);
    await keepPolling(60_000, a); // A feljött, B nem
    const blocked = world.click(b, first.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(500);
    check('B nem mondhatja le: üzenetet kap, a kihívás marad', /már feljött a szerverre/.test(blocked.replyMessage?.text() ?? '')
      && phaseOf(first.replyMessage) === 'Gyülekező' && (await env.balance(b)) === 4000, blocked.replyMessage?.text());
    world.click(a, first.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(800);
    check('a fent lévő A lemondhatja: mindkét tét visszajár', fieldOf(first.replyMessage, 'Ok') === 'cancelled'
      && (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000, altOf(first.replyMessage));

    const second = await challenge(a, b, 1000);
    await accept(b, second.replyMessage);
    await keepPolling(60_000, a, b); // mindketten fent voltak
    await keepPolling(30_000, a);
    world.click(b, second.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(800);
    check('ha mindketten fent voltak: B is lemondhatja', fieldOf(second.replyMessage, 'Ok') === 'cancelled'
      && (await env.balance(b)) === 5000, altOf(second.replyMessage));

    const third = await challenge(a, b, 1000);
    await accept(b, third.replyMessage);
    await keepPolling(30_000);
    world.click(b, third.replyMessage, (btn) => /Lemondás/.test(btn.label));
    await env.advance(800);
    check('ha még senki nem jött fel: lemondható', fieldOf(third.replyMessage, 'Ok') === 'cancelled' && (await env.balance(b)) === 5000);
  });

  await section('CH6 távollét a sorozat közben: aki elmegy, veszít; ha mindketten elmennek, visszajár', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 1000);
    await accept(b, first.replyMessage);
    await duel(a, b);
    await keepPolling(ABSENT_MS + 60_000, a); // B elhagyta a szervert
    check('B 3 percnél tovább nincs fent: A nyer', phaseOf(first.replyMessage) === 'Győzelem' && fieldOf(first.replyMessage, 'Ok') === 'absent'
      && (await env.balance(a)) === 6000 && (await env.balance(b)) === 4000, altOf(first.replyMessage));
    const c = await player('C', 5000);
    const d = await player('D', 5000);
    const second = await challenge(c, d, 1000);
    await accept(d, second.replyMessage);
    await duel(c, d);
    await keepPolling(ABSENT_MS + 60_000); // senki nincs fent, de a plugin él
    check('mindketten távol: mindkét tét visszajár', fieldOf(second.replyMessage, 'Ok') === 'both_absent'
      && (await env.balance(c)) === 5000 && (await env.balance(d)) === 5000, altOf(second.replyMessage));
  });

  await section('CH7 néma szerver és felső időkorlát: mindkét tét visszajár', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 1500);
    await accept(b, first.replyMessage);
    await duel(a, b);
    await env.advance(PLUGIN_SILENT_MS + 60_000); // a plugin nem kérdez (pl. leállt a szerver)
    check('a szerver hallgat: mindkét tét visszajár', fieldOf(first.replyMessage, 'Ok') === 'server_down'
      && (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000, altOf(first.replyMessage));
    const second = await challenge(a, b, 1500);
    await accept(b, second.replyMessage);
    await duel(b, a);
    await keepPolling(MAX_MS + 60_000, a, b); // fent vannak, de nem párbajoznak tovább
    check('45 perc után lezárul: mindkét tét visszajár', fieldOf(second.replyMessage, 'Ok') === 'timeout'
      && (await env.balance(a)) === 5000 && (await env.balance(b)) === 5000, altOf(second.replyMessage));
  });

  await section('CH8 más párbajok nem számítanak; a valódi ELO-rögzítés (a feladás is) beleszámít', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const x = await player('X', 5000);
    const first = await challenge(a, b, 1000, 1);
    await accept(b, first.replyMessage);
    await duel(a, x);
    await duel(x, b);
    await env.advance(500);
    check('egy harmadik féllel vívott párbaj nem számít', phaseOf(first.replyMessage) === 'Gyülekező');
    const ratings = new ArenaRatings({ guildId: world.guild.id });
    ratings.onDuelRecorded((d) => service.onDuel(d));
    await ratings.recordDuel({
      winner: { steamId64: steamOf.get(b.id), name: 'B' }, loser: { steamId64: steamOf.get(a.id), name: 'A' },
      weapon: 'feladta', occurredAt: Date.now(), eventKey: `proba-${Date.now()}`,
    });
    await env.advance(1000);
    check('a valódi recordDuel (itt feladás) eldönti az egy győzelmes sorozatot', phaseOf(first.replyMessage) === 'Győzelem'
      && fieldOf(first.replyMessage, 'Győztes') === b.username && (await env.balance(b)) === 6000, altOf(first.replyMessage));
  });

  await section('CH9 újraindulás: a letét megmarad, a sorozat folytatódik, a kifizetés egyszeri', async () => {
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 2000, 2);
    await accept(b, first.replyMessage);
    await duel(a, b);
    await env.advance(500);
    // „Újraindulás”: új szolgáltatás ugyanazzal az adatbázissal.
    service.stop();
    const restarted = new ArenaChallenges({ guildId: world.guild.id });
    await restarted.load();
    const restored = restarted.active().find((c) => c.a.discordId === a.id);
    check('a folyamatban lévő sorozat visszatöltődött az állással', restored?.phase === 'live' && restored.score.a === 1, JSON.stringify(restored?.score));
    service = restarted;
    world.client.arenaChallenges = service;
    game.attach(world.client, service);
    service.start();
    await env.advance(500);
    await duel(a, b);
    await duel(a, b); // a lezárás után még egy (késve beérkező) párbaj sem fizet újra
    await env.advance(1000);
    check('újraindulás után: a győztes egyszer kapja meg a kasszát', (await env.balance(a)) === 7000 && (await env.balance(b)) === 3000);
    const again = new ArenaChallenges({ guildId: world.guild.id });
    await again.load();
    check('a lezárt sorozat nem töltődik vissza újra', !again.active().some((c) => c.a.discordId === a.id));
  });

  await section('CH10 jóváírási hiba: becsületes hibaüzenet és napló', async () => {
    expectConsole(/Kihívás: nem sikerült jóváírni/);
    const a = await player('A', 5000);
    const b = await player('B', 5000);
    const first = await challenge(a, b, 1000, 1);
    await accept(b, first.replyMessage);
    env.db.fail({ match: /credit_balance = credit_balance \+/, times: 5 });
    // A jóváírás hibánál a virtuális órán vár az újrapróbálás előtt: előbb léptetünk, utána várjuk meg.
    const pending = duel(a, b);
    await env.advance(2000);
    await pending;
    env.db.clearFaults();
    check('a hibát kiírja („jelezd egy adminnak”)', /jelezd egy adminnak/.test(first.replyMessage.text()), first.replyMessage.text());
  });

  await section('CH11 a valódi kártya kirajzolódik minden állapotban', async () => {
    const base = { a: { id: '1', name: 'Zsolt' }, b: { id: '2', name: 'Kopy' }, stake: 2500, firstTo: 2 };
    const views = [
      { ...base, phase: 'pending' }, { ...base, phase: 'gathering', minutesLeft: 12 },
      { ...base, phase: 'live', score: { a: 1, b: 0 } }, { ...base, phase: 'won', score: { a: 2, b: 1 }, winnerSide: 'a', reason: 'won' },
      { ...base, phase: 'won', score: { a: 1, b: 0 }, winnerSide: 'a', reason: 'absent' }, { ...base, phase: 'closed', reason: 'expired' },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      if ((await realCard.renderChallengeCard(view)).length > 10_000) ok += 1;
    }
    check('mind a hat állapot kártyája elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  service.stop();
  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
