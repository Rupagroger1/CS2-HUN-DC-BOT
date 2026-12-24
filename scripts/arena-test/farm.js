// Az ELO-farmolásra utaló jelek (src/services/arenaFarmSignals.js) és a /admin arena gyanus-parok parancs próbája kamu
// párbajokkal: a feltűnő párok megvannak-e, a becsületes párok nem kapnak erős jelet, és hogy semmi nem módosul.
//
//   node scripts/arena-test/farm.js
const { boot, createRunner, src } = require('../economy-test/harness.js');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 2, 15, 0, 0);

// Ismételhető véletlen.
function randomOf(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

(async () => {
  const env = await boot({ start: START + 20 * DAY });
  const { check, section, finish } = createRunner(env);
  const { reviewPairs, runsTest, proportionZ } = require(src('services/arenaFarmSignals.js'));
  const { oneSided } = require(src('services/arenaSkill.js'));
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const arenaTools = require(src('admin/arenaTools.js'));
  const { requiredLevel, STAFF_LEVELS } = require(src('admin/access.js'));
  const ui = require(src('admin/ui.js'));

  // Egy pár n párbaja; wins(j, off): az első nyeri-e a j-ediket (off: a pár épp a farmolás elleni szabály alatt áll).
  const play = (a, b, n, { gap = 30_000, perDay = 60, loserElo = 200, from = START }, wins) => {
    const own = [];
    const duels = [];
    let at = from;
    for (let j = 0; j < n; j += 1) {
      at += gap + (j % 7) * 500;
      if (j % perDay === perDay - 1) at += DAY;
      const recent = (ms) => own.filter((item) => item.at > at - ms);
      const blocked = (ms) => oneSided(recent(ms).length, recent(ms).filter((item) => item.won).length);
      const off = blocked(DAY) || blocked(7 * DAY);
      const won = wins(j, off);
      own.push({ at, won });
      duels.push({ winnerId: won ? a : b, loserId: won ? b : a, at, rated: !off, gain: off ? 0 : 8, loss: off ? 0 : Math.min(6, loserElo), loserElo: won ? loserElo : 500 });
    }
    return duels;
  };
  const review = (duels, options) => reviewPairs([...duels].sort((x, y) => x.at - y.at), options);
  // Becsületes mezőny: tíz játékos, állandó erőkülönbségekkel.
  const field = (seed) => {
    const random = randomOf(seed);
    const duels = [];
    for (let a = 0; a < 10; a += 1) {
      for (let b = a + 1; b < 10; b += 1) {
        const chance = 0.5 + (b - a) * 0.045;
        duels.push(...play(`h${a}`, `h${b}`, 90, { from: START + (a * 10 + b) * 20 * MINUTE }, () => random() < chance));
      }
    }
    return duels;
  };
  const keys = (pair) => (pair?.signals ?? []).map((item) => item.key);

  await section('F1 a számolás alapjai', async () => {
    check('sorozatpróba: a váltakozó sok, a tömbökben jövő kevés sorozat', runsTest(Array.from({ length: 40 }, (_, i) => i % 2 === 0)).z > 5
      && runsTest(Array.from({ length: 40 }, (_, i) => Math.floor(i / 10) % 2 === 0)).z < -4 && runsTest([true, true, true]).z === 0);
    check('arányok eltérése: egyformánál 0, nagy különbségnél nagy', proportionZ(10, 100, 10, 100) === 0 && proportionZ(50, 100, 10, 100) > 5 && proportionZ(0, 10, 0, 10) === 0);
    check('üres napló: nincs pár', review([]).length === 0);
  });

  await section('F2 becsületes játékosok: nincs erős jel', async () => {
    const strong = [];
    let pairs = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const duels = field(seed);
      pairs += 45;
      strong.push(...review(duels).filter((pair) => pair.signals.some((item) => item.strong)).map((pair) => [seed, pair.favourite, pair.other, keys(pair)]));
    }
    check(`${pairs} becsületes párból egyik sem kap erős jelet`, strong.length === 0, JSON.stringify(strong));
  });

  await section('F3 a feltűnő párok megvannak, az okkal', async () => {
    const random = randomOf(9);
    const honest = field(1);
    const rule = review([...honest, ...play('x1', 'x2', 300, {}, (j, off) => random() < (off ? 0.45 : 0.93))])[0];
    check('más az eredmény, amikor nem számít', rule.favourite === 'x1' && rule.other === 'x2' && keys(rule).includes('rule'), JSON.stringify(rule));
    const swap = review([...honest, ...play('x1', 'x2', 200, {}, (j) => Math.floor(j / 10) % 2 === 0)])[0];
    check('hosszú, felváltott sorozatok', keys(swap).includes('swap') && swap.signals.find((item) => item.key === 'swap').text.includes('10 párbaj'), JSON.stringify(swap));
    // Éles tanulság (2026-12-24): kevés játékosnál a visszavágó mindig gyors, ez önmagában nem lehet jel.
    const quick = review([...honest, ...play('x1', 'x2', 120, { gap: 5000 }, () => random() < 0.65)]).find((pair) => pair.favourite === 'x1');
    check('a gyors párbajok nem jelentenek erős jelet', !quick?.signals.some((item) => item.strong), JSON.stringify(quick));
    const only = review([...honest, ...play('x1', 'x2', 200, { loserElo: 0 }, () => random() < 0.7)]).find((pair) => pair.favourite === 'x1');
    check('kísérő jelek: egy ellenféltől jött pontok, 0 ELO-s ellenfél, leginkább egymással játszanak – erős jel nélkül',
      ['feed', 'free', 'volume'].every((key) => keys(only).includes(key)) && only.signals.every((item) => !item.strong), JSON.stringify(only));
    check('40 közös párbaj alatt nem jelez', review(play('x1', 'x2', 39, { gap: 5000 }, (j) => Math.floor(j / 10) % 2 === 0)).length === 0);
    const own = review([...honest, ...play('x1', 'x2', 12, {}, () => true)], { player: 'x2' });
    check('egy játékosra szűkítve a jel nélküli ellenfelek is látszanak', own.length === 1 && own[0].duels === 12 && own[0].signals.length === 0
      && review(honest, { player: 'h0' }).length === 9);
  });

  await section('F4 a parancs: csak olvas, és kimondja, hogy jelzés', async () => {
    const guildId = env.world.guild.id;
    const ratings = new ArenaRatings({ guildId, seasonStart: String(START - DAY) });
    await ratings.ensureSeason();
    const raw = env.db.raw;
    const ids = { x1: '76561197960270001', x2: '76561197960270002' };
    const names = { x1: 'Kovács_Bence', x2: 'zoli*42' };
    for (const key of ['x1', 'x2']) {
      // eslint-disable-next-line no-await-in-loop
      await raw.run('INSERT INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at) VALUES (?, ?, ?, 500, 500, 10, 10, ?, ?)',
        guildId, ids[key], names[key], START, START);
    }
    let seq = 0;
    for (const duel of play('x1', 'x2', 120, {}, (j) => Math.floor(j / 10) % 2 === 0)) {
      seq += 1;
      // eslint-disable-next-line no-await-in-loop
      await raw.run(`INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, loser_change, rated, weapon, headshot, occurred_at)
        VALUES (?, ?, ?, ?, 100, 100, 80, 60, ?, 'ak47', 0, ?)`, guildId, `f-${seq}`, ids[duel.winnerId], ids[duel.loserId], duel.rated ? 40 : 0, duel.at);
    }
    const state = async () => JSON.stringify([await raw.all('SELECT * FROM arena_duels ORDER BY id'), await raw.all('SELECT * FROM arena_players ORDER BY steam_id64')]);
    const before = await state();
    const run = async (jatekos) => {
      const replies = [];
      const push = async (payload) => { replies.push(payload); };
      const interaction = {
        guildId, guild: env.world.guild, user: { id: 'u-admin' }, member: {},
        client: { arenaRatings: ratings, arenaWebsite: { eligible: new Map([[ids.x1, 'aaaaaaaaaa'], [ids.x2, 'bbbbbbbbbb']]) } },
        options: { getString: (name) => (name === 'jatekos' ? jatekos : null) },
        reply: push, editReply: push, followUp: push,
      };
      await arenaTools.handlers['arena gyanus-parok'](interaction, ui.createResponder(interaction));
      return replies.at(-1).components.map((item) => item.toJSON()).flatMap((item) => item.components.map((part) => part.content ?? '')).join('\n');
    };
    const text = await run(null);
    check('a pár, a mérleg, az ok és a párbajok linkje', text.includes('Kovács\\_Bence') && text.includes('zoli\\*42') && /120 párbaj, 60–60/.test(text)
      && text.includes('sorozatokban') && /cs2hun\.hu\/jatekos\/(a{10}\?parbajok=b{10}|b{10}\?parbajok=a{10})/.test(text), text);
    check('kimondja: jelek, nem bizonyítékok; SteamID nincs a kártyán', text.includes('nem bizonyítékok') && !/7656119\d{10}/.test(text), text);
    const one = await run(names.x2);
    check('egy játékosra (névvel is)', one.includes('ellenfelei') && one.includes('Kovács\\_Bence'), one);
    check('semmi nem módosult', before === await state());

    // Sok pár, mind sok jellel és hosszú nevekkel: a kártya a Discord 4000 karakteres határa alatt marad.
    const farmers = Array.from({ length: 16 }, (_, i) => `7656119796028${String(i).padStart(4, '0')}`);
    for (const [index, id] of farmers.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await raw.run('INSERT INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at) VALUES (?, ?, ?, 1500, 1500, 10, 10, ?, ?)',
        guildId, id, `__${'hosszú*név_'.repeat(4)}${index}`, START, START);
    }
    for (let pair = 0; pair < 8; pair += 1) {
      for (const duel of play(farmers[pair * 2], farmers[pair * 2 + 1], 120, { loserElo: 0 }, (j) => j % 60 < 40)) {
        seq += 1;
        // eslint-disable-next-line no-await-in-loop
        await raw.run(`INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, loser_change, rated, weapon, headshot, occurred_at)
          VALUES (?, ?, ?, ?, 100, 0, 80, 0, ?, 'ak47', 0, ?)`, guildId, `f-${seq}`, duel.winnerId, duel.loserId, duel.rated ? 40 : 0, duel.at);
      }
    }
    const full = await run(null);
    const shown = (full.match(/\d+ párbaj, \d+–\d+, az első/g) ?? []).length;
    check('sok feltűnő párnál is kifér a kártya, és kiírja, hány maradt ki', full.length < 4000 && shown >= 2 && full.includes(`még ${9 - shown} pár`),
      `${full.length} karakter, ${shown} pár: ${full.slice(-300)}`);
    check('admin szinttől használható', requiredLevel('arena gyanus-parok') === STAFF_LEVELS.ADMIN);
  });

  await section('F5 az egyszeri, visszamenőleges levonás (arenaFarmCorrection.js)', async () => {
    const { planCorrection, runFarmCorrection, STATE_KEY } = require(src('services/arenaFarmCorrection.js'));
    const guildId = env.world.guild.id;
    const raw = env.db.raw;
    await raw.run('DELETE FROM arena_duels');
    await raw.run('DELETE FROM arena_players');
    const id = Object.fromEntries(['farm', 'feed', 'reset', 'mate', 'h0', 'h1', 'h2'].map((key, index) => [key, `7656119796029000${index}`]));
    const random = randomOf(21);
    const cheat = (j, off) => random() < (off ? 0.5 : 0.95);
    const farmed = play('farm', 'feed', 300, {}, cheat);
    // Akit nulláztak: a párbajai utólag nem számítottak, de az ellenfele a tőle szerzett pontokat megtartotta.
    const voided = [
      ...play('farm', 'reset', 200, { from: START + 5 * MINUTE }, cheat),
      ...play('reset', 'mate', 200, { from: START + 9 * MINUTE }, cheat),
    ].map((duel) => ({ ...duel, voided: duel.rated, rated: false }));
    const honest = [['h0', 'h1'], ['h0', 'h2'], ['h1', 'h2'], ['farm', 'h0']]
      .flatMap(([a, b], index) => play(a, b, 90, { from: START + index * 20 * MINUTE }, () => random() < 0.6));
    // Egyoldalú, de végig egyforma pár: a szigorúbb szabály ezt is érintené, mégsem gyanús.
    const uneven = play('h2', 'mate', 60, { perDay: 9, from: START + 3 * 60 * MINUTE }, (j) => j % 10 !== 0);
    const all = [...farmed, ...voided, ...honest, ...uneven].sort((x, y) => x.at - y.at);
    let seq = 0;
    for (const duel of all) {
      seq += 1;
      const scored = duel.rated || duel.voided;
      // eslint-disable-next-line no-await-in-loop
      await raw.run(`INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, loser_change, rated, weapon, headshot, occurred_at)
        VALUES (?, ?, ?, ?, 500, 200, ?, ?, ?, 'ak47', 0, ?)`, guildId, `c-${seq}`, id[duel.winnerId], id[duel.loserId], scored ? 83 : 0, scored ? 61 : 0, duel.rated ? 20 : 0, duel.at);
    }
    for (const key of Object.keys(id)) {
      const zero = key === 'reset';
      // eslint-disable-next-line no-await-in-loop
      await raw.run(`INSERT INTO arena_players (guild_id, steam_id64, name, elo, elo_frac, best_elo, wins, losses, first_seen_at, last_duel_at, rank_tier, skill, skill_rd, skill_vol, skill_at)
        VALUES (?, ?, ?, ?, ?, 2600, 10, 10, ?, ?, ?, ?, 60, 0.06, ?)`, guildId, id[key], `név_${key}`, zero ? 0 : 2500, zero ? null : 0.4, START, START, zero ? 0 : 17, zero ? null : 2550.5, START);
    }

    // A várt levonás külön, a szabály leírásából számolva (10/80%, illetve a pontot érőkből 20/85% és 40/85%).
    const expected = [farmed, voided.filter((duel) => [duel.winnerId, duel.loserId].includes('farm'))].reduce((total, list) => {
      const past = [];
      let sum = total;
      for (const duel of list) {
        const share = (items) => Math.max(...['farm', 'x'].map((who) => items.filter((item) => (item.winnerId === 'farm') === (who === 'farm')).length)) / items.length;
        const blocked = [[DAY, 20], [7 * DAY, 40]].some(([ms, min]) => {
          const recent = past.filter((item) => item.at > duel.at - ms);
          const counted = recent.filter((item) => item.counted);
          return (recent.length >= 10 && share(recent) >= 0.8) || (counted.length >= min && share(counted) >= 0.85);
        });
        const scored = duel.rated || duel.voided;
        past.push({ ...duel, counted: scored && !blocked });
        if (scored && blocked) sum += duel.winnerId === 'farm' ? 83 : -61;
      }
      return sum;
    }, 0) / 10;

    const ratings = new ArenaRatings({ guildId, seasonStart: String(START - DAY) });
    const calls = [];
    const logged = [];
    let backup = { ok: true };
    ratings.backup = async () => { calls.push('mentés'); return backup; };
    const client = {
      arenaRatings: ratings,
      logManager: { log: async (...args) => { logged.push(args); } },
      websiteSync: { runOnce: async () => { calls.push('weboldal'); } },
      arenaWebsite: { refreshAll: async () => { calls.push('profilok'); } },
    };
    const players = () => raw.all('SELECT * FROM arena_players ORDER BY steam_id64');
    const duelsNow = async () => JSON.stringify(await raw.all('SELECT * FROM arena_duels ORDER BY id'));
    const marker = () => raw.get('SELECT state_json AS json FROM app_state WHERE state_key = ?', `${STATE_KEY}:${guildId}`);
    const [before, duelsBefore] = [await players(), await duelsNow()];
    const untouched = async () => JSON.stringify(before) === JSON.stringify(await players()) && !await marker();
    const options = { tries: 3, pause: async () => { calls.push('várakozás'); } };

    const plan = planCorrection(await ratings.getSeasonDuels());
    check('csak a gyanús pár esélyesebb játékosa; a nullázott, az egyoldalú és a rendes párok nem', plan.length === 1 && plan[0].steamId64 === id.farm, JSON.stringify(plan));
    check('a levonás a szabályból külön számolva is ennyi, a nullázott ellenféltől megtartott pontokkal', expected > 50 && Math.abs(plan[0].cut - expected) < 0.05, `${plan[0]?.cut} / ${expected}`);
    check('a határidő utáni párbajok nem számítanak bele', planCorrection(await ratings.getSeasonDuels(), { until: START }).length === 0);

    backup = { ok: false, skipped: true, reason: 'already_running' };
    check('mentés nélkül nem történik semmi, de többször próbálja', (await runFarmCorrection(client, options)).status === 'no-backup' && calls.filter((item) => item === 'mentés').length === 3 && await untouched(), calls.join());
    backup = { ok: true };
    check('ha több játékost érintene a jóváhagyottnál, nem történik semmi', (await runFarmCorrection(client, { ...options, maxPlayers: 0 })).status === 'too-many' && await untouched());

    calls.length = 0;
    const said = [];
    const original = console.log;
    console.log = (...args) => { said.push(args.join(' ')); };
    const result = await runFarmCorrection(client, options).finally(() => { console.log = original; });
    const after = await players();
    const [old, now] = [before, after].map((rows) => rows.find((row) => row.steam_id64 === id.farm));
    const total = (row) => Math.round((row.elo + (row.elo_frac ?? 0)) * 10) / 10;
    check('kész: a látható ELO és a tudásérték ugyanannyival csökkent', result.status === 'done' && Math.abs(total(old) - total(now) - expected) < 0.05
      && Math.abs(old.skill - now.skill - expected) < 0.05, `${total(old)} → ${total(now)}, ${old.skill} → ${now.skill}`);
    check('a rang az új ELO-hoz igazodik; a legjobb ELO, a mérleg és a bizonytalanság marad', now.rank_tier < old.rank_tier
      && ['best_elo', 'wins', 'losses', 'skill_rd', 'skill_vol', 'skill_at', 'last_duel_at'].every((key) => old[key] === now[key]), JSON.stringify(now));
    check('senki más nem változott, a párbajnapló sem', JSON.stringify(before.filter((row) => row !== old)) === JSON.stringify(after.filter((row) => row !== now)) && duelsBefore === await duelsNow());
    const saved = JSON.parse((await marker()).json).players[0];
    check('a korábbi értékek elmentve (visszavonható)', saved.steamId64 === id.farm && saved.before.elo === old.elo && saved.before.eloFrac === old.elo_frac
      && saved.before.skill === old.skill && saved.before.rankTier === old.rank_tier, JSON.stringify(saved));
    check('előbb mentés, utána frissül a weboldal', calls.join() === 'mentés,weboldal,profilok', calls.join());
    check('a konzolon nincs név és SteamID', said.length > 0 && !/név_|7656119/.test(said.join('\n')), said.join('\n'));
    const { buildLogMessage } = require(src('services/logCards.js'));
    const card = JSON.stringify(buildLogMessage({ category: logged[0][0], action: logged[0][1], ...logged[0][2], timestamp: new Date(START).toISOString() }));
    check('az adminnapló kártyáján: ki, mennyiről mennyire', logged.length === 1 && card.includes('farm') && card.includes(`${old.elo} → ${now.elo}`), card);
    const again = await runFarmCorrection(client, options);
    check('másodszor nem von le semmit', again.status === 'already' && JSON.stringify(after) === JSON.stringify(await players()) && logged.length === 1);
    // A tizedes pontok (ELO 4) előtti nullázott párbaj pontjai egészben vannak a naplóban.
    await raw.run(`INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, loser_change, rated, weapon, headshot, occurred_at)
      VALUES (?, 'c-old', ?, ?, 500, 200, 9, 7, 0, 'ak47', 0, ?)`, guildId, id.reset, id.mate, START - 60 * MINUTE);
    const read = (await ratings.getSeasonDuels()).filter((duel) => duel.voided);
    check('a nullázott párbajok pontjai: a régi egészben, az új tizedesre', read[0].gain === 9 && read[0].loss === 7 && read[1].gain === 8.3 && read[1].loss === 6.1
      && read.every((duel) => !duel.rated), JSON.stringify(read.slice(0, 2)));
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
