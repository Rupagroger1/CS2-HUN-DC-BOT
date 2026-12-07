// A közösségi 1v1 szerver ELO-rendszerének próbája kamu adatokkal: kamu CS2-naplósorok, a valódi értelmező
// (src/services/arenaLog.js), a valódi ELO-számítás memóriás adatbázison (src/services/arenaRatings.js), a napló-fogadó
// valódi HTTP-kérésekkel a gépen (src/services/arenaLogReceiver.js), az állapotkártya top 3-a,
// a weboldalnak küldött toplista és a régi párbajok törlése (90 nap). A data/ mappába nem ír.
//
//   node scripts/arena-test/elo.js
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { Collection } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

const tickReal = () => new Promise((resolve) => { setImmediate(resolve); });
async function settle(promise) {
  let done = false;
  let value;
  let error;
  promise.then((result) => { done = true; value = result; }, (failure) => { done = true; error = failure; });
  for (let i = 0; i < 20000 && !done; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await tickReal();
  }
  if (!done) throw new Error('a művelet nem fejeződött be');
  if (error) throw error;
  return value;
}
// A kártyarajzolás valódi időt kér (a virtuális óra nem lép közben): valódi időben várunk, legfeljebb ms-ig.
async function settleReal(promise, ms = 30_000) {
  const { real } = require('../economy-test/clock.js');
  let done = false;
  let error;
  promise.then(() => { done = true; }, (failure) => { done = true; error = failure; });
  const deadline = real.dateNow() + ms;
  while (!done && real.dateNow() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { real.setTimeout(resolve, 20); });
  }
  if (!done) throw new Error('a művelet nem fejeződött be');
  if (error) throw error;
}
async function waitFor(predicate) {
  for (let i = 0; i < 20000; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await predicate()) return true;
    // eslint-disable-next-line no-await-in-loop
    await tickReal();
  }
  return false;
}

function request(port, path, body = '', { method = 'POST' } = {}) {
  return settle(new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'content-type': 'text/plain' } }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', (error) => resolve({ status: 0, body: error.code ?? error.message }));
    req.end(body);
  }));
}

function freePort() {
  return settle(new Promise((resolve) => {
    const server = http.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  }));
}

// --- Kamu naplósorok ---

let seq = 0;
function stamp() {
  seq += 1;
  const second = String(seq % 60).padStart(2, '0');
  return `10/27/2026 - 20:${String(Math.floor(seq / 60) % 60).padStart(2, '0')}:${second}.${String(seq % 1000).padStart(3, '0')} - `;
}
const P = (name, slot, steam, team) => `"${name}<${slot}><${steam}><${team}>"`;
const players = {
  anna: (team = 'CT') => P('Anna', 2, '[U:1:1001]', team),
  bela: (team = 'TERRORIST') => P('Béla <3 "AWP"', 3, '[U:1:1002]', team),
  cili: (team = 'CT') => P('Cili', 4, 'STEAM_1:1:600', team),
  dani: (team = 'TERRORIST') => P('Dani', 5, '[U:1:1004]', team),
  bot: (team = 'TERRORIST') => P('Ringo', 9, 'BOT', team),
  spam: (team = 'TERRORIST') => P('free skins discord.gg/xyz', 6, '[U:1:1006]', team),
};
const kill = (attacker, victim, weapon = 'ak47', modifiers = '') => `${stamp()}${attacker} [1 2 3] killed ${victim} [4 5 6] with "${weapon}"${modifiers ? ` (${modifiers})` : ''}`;
const world = (event, value) => `${stamp()}World triggered "${event}"${value ? ` on "${value}"` : ''}`;
const ID = { anna: '76561197960266729', bela: '76561197960266730', cili: '76561197960266929', dani: '76561197960266732', spam: '76561197960266734' };

(async () => {
  const env = await boot({ seed: 31 });
  const { world: discord } = env;
  const { check, section, finish } = createRunner(env);
  const raw = () => env.db.raw;
  const { parseLogLine, toSteamId64, ArenaLogIngest } = require(src('services/arenaLog.js'));
  const {
    ArenaRatings, eloChange, kFactor, certainty, streakBonus, duelPoints, duelDelta, PLACEMENT_DUELS,
  } = require(src('services/arenaRatings.js'));
  const { ArenaLogReceiver } = require(src('services/arenaLogReceiver.js'));
  const { ArenaServerService } = require(src('services/arenaServer.js'));
  discord.client.guilds = { cache: new Collection([[discord.guild.id, discord.guild]]) };
  const guildId = discord.guild.id;
  const warnings = () => env.consoleLines.filter((line) => line.level === 'warn').map((line) => line.text);

  await section('E1 naplósorok értelmezése', async () => {
    const http1 = parseLogLine('10/20/2026 - 10:30:50.123 - "Attacker<93><[U:1:230970467]><CT>" [698 2222 -69] killed "Victim<94><[U:1:1]><TERRORIST>" [1303 2143 64] with "hkp2000" (throughsmoke headshot)');
    check('HTTP-formátum (ezredmásodperc, " - ")', http1?.type === 'kill' && http1.attacker.steamId64 === '76561198191236195' && http1.victim.team === 'TERRORIST', JSON.stringify(http1));
    check('fegyver és fejlövés', http1?.weapon === 'hkp2000' && http1.headshot === true);
    const file = parseLogLine('L 10/20/2026 - 10:30:50: "A<2><STEAM_1:1:600><CT>" [1 2 3] killed "B<3><[U:1:7]><TERRORIST>" [4 5 6] with "awp"');
    check('fájl-formátum („L ” előtag) és STEAM_ azonosító', file?.attacker.steamId64 === ID.cili && file.headshot === false, JSON.stringify(file));
    const tricky = parseLogLine(kill(players.bela(), players.anna()));
    check('furcsa név (<, ", szóköz)', tricky?.attacker.name === 'Béla <3 "AWP"' && tricky.attacker.steamId64 === ID.bela, JSON.stringify(tricky?.attacker));
    const bot = parseLogLine(kill(players.anna(), players.bot()));
    check('bot: nincs Steam-azonosító', bot?.victim.bot === true && bot.victim.steamId64 === null);
    check('World triggered', JSON.stringify(parseLogLine(world('Match_Start', 'aim_redline_fp'))) === JSON.stringify({ type: 'world', event: 'Match_Start', value: 'aim_redline_fp' }));
    check('öngyilkosság és más sor: semmi', parseLogLine(`${stamp()}"A<2><[U:1:5]><CT>" [1 2 3] committed suicide with "world"`) === null && parseLogLine('szemét') === null && parseLogLine('') === null);
    check('Steam-azonosító átváltás', toSteamId64('[U:1:1]') === '76561197960265729' && toSteamId64('STEAM_0:0:1') === '76561197960265730' && toSteamId64('BOT') === null);
  });

  await section('E2 ELO-képlet', async () => {
    check('egyenlő erőnél ±8 (K = 16, 2026-12-03)', eloChange(1000, 1000) === 8);
    check('esélyes győz: kevesebb (4)', eloChange(1200, 1000) === 4, String(eloChange(1200, 1000)));
    check('meglepetés: több (12)', eloChange(1000, 1200) === 12, String(eloChange(1000, 1200)));
    check('nagy különbségnél is legalább 1', eloChange(3000, 100) === 1);
  });

  // ELO 2 (2026-12-07, a játékosok panaszai nyomán; lásd arenaRatings.js eleje).
  await section('E2a ELO 2: beszoktatás, bizonyosság, fejlövés a vesztestől, sorozatbónusz', async () => {
    check('beszoktatás: a K 40-ről 30 párbaj alatt 16-ra csökken, utána 16 marad', kFactor(0) === 40 && kFactor(15) === 28 && kFactor(30) === 16
      && kFactor(500) === 16 && PLACEMENT_DUELS === 30, `${kFactor(0)} ${kFactor(15)} ${kFactor(30)}`);
    check('bizonyosság: 0 párbajnál 1/30, 29-től teljes', Math.abs(certainty(0) - 1 / 30) < 1e-9 && certainty(29) === 1 && certainty(400) === 1);
    const even = duelPoints({ winnerElo: 1000, loserElo: 1000, winnerDuels: 100, loserDuels: 100 });
    check('beszoktatott játékosok, egyenlő erő: +8 / −8 (a pontok összege nem változik)', even.gain === 8 && even.loss === 8 && even.bonus === 0, JSON.stringify(even));
    const hs = duelPoints({ winnerElo: 1000, loserElo: 1000, winnerDuels: 100, loserDuels: 100, headshotBonus: true });
    check('fejlövés: a győztes +9, a vesztes −9 (a +1 a vesztestől jön, nem a semmiből)', hs.gain === 9 && hs.loss === 9 && hs.bonus === 1, JSON.stringify(hs));
    // Azu panasza: „vesztek 13-at, nyerek 3-at”. A régi Silver-szorzóval egy vereség −4, egy győzelem +12 volt, és fordítva
    // a rangszorzó a sok párbajt játszókat emelte. Most a vereség és a győzelem egyenlő erőnél ugyanannyi.
    const strongWins = duelPoints({ winnerElo: 600, loserElo: 400, winnerDuels: 200, loserDuels: 200 });
    const strongLoses = duelPoints({ winnerElo: 400, loserElo: 600, winnerDuels: 200, loserDuels: 200 });
    check('esélyes győz +4, a meglepetés −12: amennyit az egyik kap, annyit veszít a másik', strongWins.gain === 4 && strongWins.loss === 4
      && strongLoses.gain === 12 && strongLoses.loss === 12, JSON.stringify([strongWins, strongLoses]));
    const newcomerWins = duelPoints({ winnerElo: 0, loserElo: 1000, winnerDuels: 0, loserDuels: 300 });
    check('új játékos (0 párbaj) legyőzi a beszoktatottat: ő sokat kap (K 40), a beszoktatott alig veszít', newcomerWins.gain >= 38 && newcomerWins.loss <= 1,
      JSON.stringify(newcomerWins));
    const settledBeatsNew = duelPoints({ winnerElo: 1000, loserElo: 0, winnerDuels: 300, loserDuels: 0 });
    check('a beszoktatott legyőzi az újat: 1 pont (legalább 1), az új 0 alá nem eshet', settledBeatsNew.gain === 1 && settledBeatsNew.loss === 0,
      JSON.stringify(settledBeatsNew));
    check('sorozatbónusz egyenlő ellenfél ellen: 2. győzelem 0, 3. +1, 4. +1, 5. +2, 6. +2, 7. +3, 12. +3',
      [2, 3, 4, 5, 6, 7, 12].map((n) => streakBonus(n, 0.5)).join(',') === '0,1,1,2,2,3,3');
    check('sorozatbónusz a sokkal gyengébb ellen kevesebb (nem lehet farmolni): 75%-os esélynél fele, 90%-nál 1/5',
      streakBonus(7, 0.75) === 2 && streakBonus(7, 0.9) === 1 && streakBonus(5, 0.9) === 0 && streakBonus(7, 0.3) === 3);
    const streak7 = duelPoints({ winnerElo: 1000, loserElo: 1000, winnerDuels: 100, loserDuels: 100, streak: 7, headshotBonus: true });
    check('a sorozatbónusz a győztesé, a vesztestől nem von le többet (7. győzelem fejlövéssel: +12 / −9)', streak7.gain === 12 && streak7.loss === 9
      && streak7.streakBonus === 3, JSON.stringify(streak7));
    check('a 0-s padló: a vesztes legfeljebb annyit veszít, amennyije van', duelPoints({ winnerElo: 3, loserElo: 3, winnerDuels: 100, loserDuels: 100 }).loss === 3);
    // A naplósorok visszaszámolása: az 5-ös és 6-os sor a tárolt értékekből, a régiek a régi szabállyal.
    check('naplósor: ELO 2 (5, 6) a tárolt nyereményből és veszteségből; a régiek (1–4) változatlanul',
      JSON.stringify(duelDelta({ rated: 6, eloChange: 12, loserChange: 9 })) === '{"gain":11,"loss":9,"bonus":1}'
      && JSON.stringify(duelDelta({ rated: 5, eloChange: 8, loserChange: 3 })) === '{"gain":8,"loss":3,"bonus":0}'
      && JSON.stringify(duelDelta({ rated: 2, eloChange: 8, loserElo: 500 })) === '{"gain":8,"loss":8,"bonus":1}'
      && JSON.stringify(duelDelta({ rated: 3, eloChange: 8, winnerElo: 100, loserElo: 100 })) === '{"gain":12,"loss":4,"bonus":0}'
      && JSON.stringify(duelDelta({ rated: 0, eloChange: 0, loserChange: 0 })) === '{"gain":0,"loss":0,"bonus":0}');

    // Az új, erős játékos esete (a panasz: „egy most érkezett FACEIT 10-es 15-ször megöli a top 1-et: −200, 65 győzelem
    // visszahozni”). Régen: −16 körül párbajonként. Most: a top 1 keveset veszít, az új játékos gyorsan felér.
    let top = 1000;
    let smurf = 0;
    for (let i = 0; i < 15; i += 1) {
      const p = duelPoints({ winnerElo: smurf, loserElo: top, winnerDuels: i, loserDuels: 400, streak: i + 1 });
      smurf += p.gain;
      top = Math.max(0, top - p.loss);
    }
    check('az új, erős játékos 15-ször legyőzi a top 1-et: a top 1 legfeljebb ~120-at veszít (régen ~240), az új 450 fölé ér',
      1000 - top <= 120 && smurf >= 450, `top −${1000 - top}, új: ${smurf}`);
  });

  // A próbák nagy része a beállított párkorláttal (10) fut; az alapértelmezést (0 = nincs korlát) az E4b nézi.
  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 10, minDuels: 10 });
  const ingest = new ArenaLogIngest({ ratings });
  const playerRow = (id) => raw().get('SELECT elo, wins, losses, name FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, id);
  const duelCount = async () => Number((await raw().get('SELECT COUNT(*) AS n FROM arena_duels'))?.n ?? 0);
  // Egy játékos adott ELO-val (a 0 feletti, padló nélküli számoláshoz; 2026-12-01 óta mindenki 0-ról indul). duels: a
  // szezonban már lejátszott párbajai (ELO 2: 30 alatt beszoktatás); SETTLED: már beszoktatott (a sima ELO).
  const SETTLED = 40;
  const seedPlayer = (id, elo, name = null, g = guildId, duels = 0) => raw().run(
    `INSERT INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    g, id, name, elo, elo, Math.floor(duels / 2), duels - Math.floor(duels / 2), Date.now(), Date.now(),
  );

  await section('E3 feldolgozás: csak kör közben, emberek között', async () => {
    const results = await ingest.ingestText([
      world('Match_Start', 'aim_redline_fp'),
      kill(players.anna(), players.bela()), // még nincs kör (bemelegítés)
      world('Round_Start'),
      kill(players.anna(), players.bela(), 'ak47', 'headshot'),
      kill(players.cili(), players.bot()), // bot
      kill(players.anna('CT'), players.cili('CT')), // csapattárs
      world('Round_End'),
      kill(players.dani(), players.cili()), // kör után
    ].join('\n'));
    const statuses = results.map((result) => result.status === 'ignored' ? result.reason : result.status);
    check('sorrend: körön kívül, párbaj, bot, csapattárs, körön kívül', JSON.stringify(statuses) === JSON.stringify(['outside_round', 'recorded', 'bot', 'teamkill', 'outside_round']), JSON.stringify(statuses));
    const anna = await playerRow(ID.anna);
    const bela = await playerRow(ID.bela);
    // Fejlövéses győzelem két új játékos között (ELO 2): még egyikük pontja sem mutat semmit (bizonyosság 1/30), így az
    // alap csak 1, és +1 fejlövés-bónusz (a tulajdonos döntése, 2026-11-01), amit a vesztes veszítene, de 0 alá nem eshet.
    check('két új játékos: a győztes +1 +1 fejlövés = 2, a vesztes 0 marad (0 alá nem eshet)', Number(anna?.elo) === 2 && Number(bela?.elo) === 0, JSON.stringify([anna, bela]));
    const firstRow = await raw().get('SELECT rated, elo_change AS eloChange, loser_change AS loserChange FROM arena_duels');
    check('a naplóban: ELO 2, fejlövés-bónusszal (rated = 6), az elo_change a teljes nyeremény (2), a loser_change a valódi veszteség (0)',
      Number(firstRow?.rated) === 6 && Number(firstRow?.eloChange) === 2 && Number(firstRow?.loserChange) === 0, JSON.stringify(firstRow));
    check('győzelem/vereség és a név', Number(anna.wins) === 1 && Number(bela.losses) === 1 && bela.name === 'Béla <3 "AWP"');
    check('egy párbaj a naplóban, fejlövéssel', await duelCount() === 1 && Number((await raw().get('SELECT headshot FROM arena_duels'))?.headshot) === 1);

    const line = kill(players.dani(), players.cili());
    await ingest.ingestText([world('Round_Start'), line].join('\n'));
    const again = await ingest.ingestText(line);
    check('ugyanaz a sor másodszor nem számít', again[0]?.status === 'duplicate' && await duelCount() === 2, JSON.stringify(again));
    await ingest.ingestText([world('Warmup_Start'), world('Round_Start'), kill(players.dani(), players.cili())].join('\n'));
    check('bemelegítés alatt nem számít', ingest.stats.ignored.warmup === 1 && await duelCount() === 2, JSON.stringify(ingest.stats.ignored));
    await ingest.ingestText([world('Warmup_End'), world('Round_Start')].join('\n'));
  });

  await section('E4 beállított párkorlát (ARENA_ELO_PAIR_DAILY_LIMIT=10): ugyanaz a pár naponta legfeljebb 10 párbajért kap pontot', async () => {
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    // 1000-ről: a 0-s padló messze van, és Master Guardianben nincs rangszorzó, így a pontok összege nem változik.
    await seedPlayer(ID.anna, 1000, 'Anna');
    await seedPlayer(ID.bela, 1000, 'Béla');
    const lines = [world('Round_Start')];
    for (let i = 0; i < 12; i += 1) {
      lines.push(i % 2 === 0 ? kill(players.anna(), players.bela()) : kill(players.bela(), players.anna()));
    }
    const results = await ingest.ingestText(lines.join('\n'));
    const rated = results.filter((result) => result.rated).length;
    check('10 számít, 2 nem', rated === 10 && results.filter((result) => result.status === 'recorded' && !result.rated).length === 2, JSON.stringify(results.map((r) => r.rated)));
    const anna = await playerRow(ID.anna);
    const bela = await playerRow(ID.bela);
    check('a győzelmek mind bekerültek (6–6)', Number(anna.wins) === 6 && Number(anna.losses) === 6 && Number(bela.wins) === 6);
    check('a pontok összege nem változik (2000)', Number(anna.elo) + Number(bela.elo) === 2000, `${anna.elo} + ${bela.elo}`);
    const beforeAnna = Number(anna.elo);
    await env.advance(24 * 60 * 60 * 1000 + 1000);
    const next = await ingest.ingestText([world('Round_Start'), kill(players.anna(), players.bela())].join('\n'));
    check('24 óra múlva újra számít', next[0]?.rated === true && Number((await playerRow(ID.anna)).elo) > beforeAnna, JSON.stringify(next));
    const other = await ingest.ingestText(kill(players.anna(), players.dani()));
    check('más ellenféllel közben is számít', other[0]?.rated === true);
  });

  await section('E2b rangok és rangvédelem (2026-12-05: fokozatos sávok, 40 → 150 pont; 25 pont védelem)', async () => {
    const { protectedTierIndex, naturalTierIndex, tierOf, TIER_LIMITS } = require(src('services/arenaTiers.js'));
    const steps = TIER_LIMITS.map((limit, i) => limit - (i > 0 ? TIER_LIMITS[i - 1] : 0));
    check('17 határ, fokozatosan: Silverben 40, Gold Novában 70, MG-ben 90, LE-ben 110, Supreme 130, Global Elite 150 (1340-től)',
      TIER_LIMITS.length === 17 && JSON.stringify(steps) === JSON.stringify([40, 40, 40, 40, 40, 70, 70, 70, 70, 90, 90, 90, 90, 110, 110, 130, 150])
      && tierOf(200).name === 'Silver Elite Master' && tierOf(269).name === 'Silver Elite Master' && tierOf(270).name === 'Gold Nova I'
      && tierOf(1340).name === 'Global Elite' && tierOf(1339).name === 'Supreme Master First Class'
      && tierOf(39).name === 'Silver I' && tierOf(40).name === 'Silver II', JSON.stringify(TIER_LIMITS));
    const site = fs.readFileSync(path.join(__dirname, '..', '..', 'website', 'public', 'site.js'), 'utf8');
    const arenaJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'game-server', 'configs', 'arena.json'), 'utf8'));
    const plugin = fs.readFileSync(path.join(__dirname, '..', '..', 'game-server', 'plugin', 'CS2HUN', 'CS2HUN.cs'), 'utf8');
    check('a weboldal, a játékszerver beállítása és a plugin alapértéke ugyanezek a határok',
      site.includes(`const TIER_LIMITS = [${TIER_LIMITS.join(', ')}];`) && JSON.stringify(arenaJson.SkillGroupElo) === JSON.stringify(TIER_LIMITS)
      && plugin.includes(`${TIER_LIMITS.join(', ')},`));
    check('feljebb lépni azonnal lehet', protectedTierIndex(270, 5) === 6 && protectedTierIndex(750, 3) === 12);
    check('a határ alatt 25 pontig marad a rang', protectedTierIndex(199, 5) === 5 && protectedTierIndex(175, 5) === 5
      && protectedTierIndex(245, 6) === 6);
    check('25 ponttal a határ alatt esik', protectedTierIndex(174, 5) === 4 && naturalTierIndex(174) === 4 && protectedTierIndex(244, 6) === 5);
    check('nagy esésnél sem marad fent (csak egy sáv a védelem)', protectedTierIndex(140, 5) === 4 && protectedTierIndex(80, 5) === 2);
    check('nincs még megszerzett rang (-1): az ELO dönt', protectedTierIndex(170, -1) === 4 && protectedTierIndex(170, undefined) === 4);
    check('a megadott rang számít a megjelenítésben', tierOf(170, 5).name === 'Silver Elite Master' && tierOf(170).name === 'Silver Elite');

    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    const guarded = new ArenaRatings({ guildId });
    await seedPlayer(ID.anna, 205, 'Anna');
    await seedPlayer(ID.bela, 205, 'Béla');
    const seen = [];
    for (let i = 0; i < 12; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const result = await guarded.recordDuel({ winner: { steamId64: ID.bela, name: 'Béla' }, loser: { steamId64: ID.anna, name: 'Anna' }, weapon: 'ak47', eventKey: `rv-${i}` });
      // eslint-disable-next-line no-await-in-loop
      const anna = await guarded.getPlayer(ID.anna);
      seen.push([anna.elo, anna.tier, result.loserTier]);
      if (anna.elo < 170) break;
    }
    // Silverben a vereség fele annyit von le (rangszorzó), így a sorozat lassabban esik.
    check('a vereségsorozatban 175-ig Silver Elite Master marad, alatta Silver Elite (a profil és a hírfolyam is)',
      seen.length >= 4 && seen.every(([elo, tier, feedTier]) => tier === (elo >= 175 ? 5 : 4) && feedTier === tier)
      && seen.some(([elo, tier]) => elo < 200 && tier === 5) && seen[seen.length - 1][0] < 175, JSON.stringify(seen));
    const stored = await raw().get('SELECT rank_tier AS tier FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, ID.anna);
    check('a megszerzett rang az adatbázisban (rank_tier)', Number(stored?.tier) === seen[seen.length - 1][1], JSON.stringify(stored));
    const top = await guarded.getLeaderboard(5);
    check('a toplista is a védett rangot adja (tier)', top.every((row) => Number.isInteger(row.tier)), JSON.stringify(top));

    // Ranglépés a hírfolyamban (2026-12-04): a játékszerver a winnerTierBefore és a winnerTier különbségéből tudja, hogy a
    // győztes rangot lépett (hang és animáció, DuelFeed.cs).
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    const stepper = new ArenaRatings({ guildId });
    await seedPlayer(ID.anna, 195, 'Anna', guildId, SETTLED);
    await seedPlayer(ID.bela, 195, 'Béla', guildId, SETTLED);
    const before = stepper.getDuelFeed(-1).seq;
    await stepper.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'up-1' });
    await stepper.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'up-2' });
    const [up, same] = stepper.getDuelFeed(before).duels;
    check('ranglépés: a hírfolyamban az előző (Silver Elite) és az új rang (Silver Elite Master)',
      up?.winnerElo === 203 && up.gain === 8 && up.loss === 8 && up.winnerTierBefore === 4 && up.winnerTier === 5, JSON.stringify(up));
    check('rang marad: az előző és az új rang ugyanaz', same?.winnerTierBefore === 5 && same.winnerTier === 5, JSON.stringify(same));
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
  });

  // 2026-12-05 – 12-07: rangszorzó a pontokra (Silverben 1,5 / 0,5, Gold Novában 1,25 / 0,75). Az ELO 2-ben már nincs (a
  // győztes többet kapott, mint amennyit a vesztes veszített: az aktivitás vitt fel), de a 3-as és 4-es naplósorok
  // visszaszámolásához megmaradt.
  await section('E2c a régi rangszorzó (a 3-as és 4-es naplósorokhoz), és az aktivitás már nem visz fel', async () => {
    const { scaledDelta } = require(src('services/arenaRatings.js'));
    check('Silver (0 és 269 között): +12 / −4 egyenlő erőnél (alap 8)', JSON.stringify(scaledDelta(8, 100, 100)) === '{"gain":12,"loss":4}'
      && JSON.stringify(scaledDelta(8, 269, 269)) === '{"gain":12,"loss":4}');
    check('Gold Nova (270–569): +10 / −6', JSON.stringify(scaledDelta(8, 270, 270)) === '{"gain":10,"loss":6}'
      && JSON.stringify(scaledDelta(8, 569, 569)) === '{"gain":10,"loss":6}');
    check('Master Guardiantól (570-től): +8 / −8, a pontok összege nem változik', JSON.stringify(scaledDelta(8, 570, 570)) === '{"gain":8,"loss":8}'
      && JSON.stringify(scaledDelta(8, 1400, 1400)) === '{"gain":8,"loss":8}');
    check('vegyes: a győztes a saját, a vesztes a saját rangja szerint (Global Elite nyer Silver ellen: +1 / −1)',
      JSON.stringify(scaledDelta(12, 100, 1400)) === '{"gain":18,"loss":12}' && JSON.stringify(scaledDelta(1, 1400, 100)) === '{"gain":1,"loss":1}');
    check('legalább 1 pont, és a vesztes 0 alá nem mehet', JSON.stringify(scaledDelta(1, 0, 0)) === '{"gain":2,"loss":0}'
      && JSON.stringify(scaledDelta(8, 0, 2)) === '{"gain":12,"loss":2}' && JSON.stringify(scaledDelta(0, 0, 0)) === '{"gain":0,"loss":0}');

    // A panasz: „a top 1 az aktivitáson múlik”. Egy 50%-os játékos (mindig a saját szintjén lévő ellenféllel) 200 párbaj
    // után sem kerül feljebb (a régi szorzóval 40–60 párbaj alatt Silver Elite Masterig, 200-ig ért), a 70%-os viszont igen.
    const climbTo = async (winEvery, total, tag) => {
      await raw().run('DELETE FROM arena_duels');
      await raw().run('DELETE FROM arena_players');
      const climb = new ArenaRatings({ guildId });
      let anna = { elo: 0 };
      for (let duels = 0; duels < total; duels += 1) {
        const annaWins = winEvery(duels);
        const [w, l] = annaWins ? [ID.anna, ID.dani] : [ID.dani, ID.anna];
        // Dani mindig Anna szintjén (egyenlő erő), és már beszoktatott: a párbaj előtt Anna ELO-jára állítjuk.
        // eslint-disable-next-line no-await-in-loop
        await raw().run('UPDATE arena_players SET elo = ?, wins = 50, losses = 50 WHERE guild_id = ? AND steam_id64 = ?', anna.elo, guildId, ID.dani);
        // eslint-disable-next-line no-await-in-loop
        await climb.recordDuel({ winner: { steamId64: w, name: 'W' }, loser: { steamId64: l, name: 'L' }, weapon: 'ak47', eventKey: `${tag}-${duels}` });
        // eslint-disable-next-line no-await-in-loop
        anna = await climb.getPlayer(ID.anna);
      }
      return anna.elo;
    };
    const half = await climbTo((n) => n % 2 === 0, 200, 'half');
    const good = await climbTo((n) => n % 10 < 7, 200, 'good');
    check('50%-os mérleggel 200 párbaj után sem visz fel az aktivitás (40 alatt marad), 70%-kal felér (400 fölé)', half < 40 && good > 400,
      `50%: ${half}, 70%: ${good}`);

    // A profil ELO-görbéje és a párbajlisták a naplóból számolnak: a régi (szorzó nélküli, rated 1/2) és az új (rated 3/4)
    // sorokból is a valódi értéket adják.
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    const mixed = new ArenaRatings({ guildId });
    await seedPlayer(ID.anna, 100, 'Anna', guildId, SETTLED);
    await seedPlayer(ID.bela, 300, 'Béla', guildId, SETTLED);
    const t0 = Date.now() - 60_000;
    // Egy régi sor (2026-12-05 előtt: rated 1, elo_change = a vesztes vesztesége), Anna nyert 100-ról: +9.
    await raw().run(
      `INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, rated, weapon, headshot, occurred_at)
       VALUES (?, 'old-1', ?, ?, 91, 309, 9, 1, 'ak47', 0, ?)`, guildId, ID.anna, ID.bela, t0,
    );
    const r1 = await mixed.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', headshot: true, eventKey: 'new-1' });
    const r2 = await mixed.recordDuel({ winner: { steamId64: ID.bela, name: 'Béla' }, loser: { steamId64: ID.anna, name: 'Anna' }, weapon: 'ak47', eventKey: 'new-2' });
    const annaNow = await mixed.getPlayer(ID.anna);
    const belaNow = await mixed.getPlayer(ID.bela);
    const annaHist = await mixed.getEloHistory(ID.anna, 0);
    const belaHist = await mixed.getEloHistory(ID.bela, 0);
    check('a görbe a régi és az új sorokból is a valódi ELO-hoz ér (Anna, Béla)',
      annaHist.map((p) => p.elo).join(',') === `91,100,${r1.winnerElo},${annaNow.elo}` && belaHist.at(-1)?.elo === belaNow.elo
      && r1.change === r1.base && r1.loss === r1.base + 1 && r2.loss === r2.base && r2.change === r2.base,
      JSON.stringify({ annaHist, belaHist, r1, r2, annaNow, belaNow }));
    const recent = await mixed.getRecentDuels(ID.anna, 5);
    const latest = await mixed.getLatestDuels(5);
    check('a profil legutóbbi párbajai és a párbajfolyam az ELO 2 pontjait mutatja (és a régit is)',
      recent[0]?.change === r2.loss && recent[1]?.change === r1.change + 1 && recent[1]?.bonus === 1 && recent[2]?.change === 9
      && latest[0]?.gain === r2.change && latest[0]?.loss === r2.loss && latest[1]?.gain === r1.change + 1 && latest[1]?.loss === r1.loss,
      JSON.stringify({ recent, latest }));
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
  });

  await section('E4b alapból nincs párkorlát: minden párbaj számít (a tulajdonos döntése, 2026-11-08)', async () => {
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    const unlimited = new ArenaRatings({ guildId });
    check('alapból 0 (nincs korlát)', unlimited.pairDailyLimit === 0, String(unlimited.pairDailyLimit));
    check('a .env-ben 0: nincs korlát', new ArenaRatings({ guildId, pairDailyLimit: '0' }).pairDailyLimit === 0);
    check('hibás érték: az alapértelmezés (0)', new ArenaRatings({ guildId, pairDailyLimit: 'sok' }).pairDailyLimit === 0
      && new ArenaRatings({ guildId, pairDailyLimit: '-3' }).pairDailyLimit === 0);
    check('a .env-ben 10: korlát 10', new ArenaRatings({ guildId, pairDailyLimit: '10' }).pairDailyLimit === 10);
    const free = new ArenaLogIngest({ ratings: unlimited });
    await seedPlayer(ID.anna, 1000, 'Anna');
    await seedPlayer(ID.bela, 1000, 'Béla');
    const lines = [world('Round_Start')];
    for (let i = 0; i < 25; i += 1) {
      lines.push(i % 2 === 0 ? kill(players.anna(), players.bela()) : kill(players.bela(), players.anna()));
    }
    const results = await free.ingestText(lines.join('\n'));
    check('25 párbaj egymás ellen 24 órán belül: mind számít', results.length === 25 && results.every((result) => result.rated), JSON.stringify(results.map((r) => r.rated)));
    const anna = await playerRow(ID.anna);
    const bela = await playerRow(ID.bela);
    check('a pontok összege nem változik (2000)', Number(anna.elo) + Number(bela.elo) === 2000, `${anna.elo} + ${bela.elo}`);
    check('a hírfolyam 0-t küld a pluginnak (nem ír „nem számított” sort)', unlimited.getDuelFeed(-1).pairDailyLimit === 0);
  });

  await section('E5 toplista, helyezés, profil-adatok', async () => {
    // Cili 10 győzelme Dani ellen (két napra osztva a párlimit miatt): Cili az élre kerül, Dani a lista aljára.
    // Cili és Dani is 1000-ről, ahogy Anna és Béla (E4): a sorrend így a párbajokon múlik, nem a padlón (és nincs rangszorzó).
    await raw().run('UPDATE arena_players SET elo = 1000, best_elo = 1000 WHERE guild_id = ? AND steam_id64 IN (?, ?)', guildId, ID.cili, ID.dani);
    if (!(await playerRow(ID.cili))) await seedPlayer(ID.cili, 1000, 'Cili');
    if (!(await playerRow(ID.dani))) await seedPlayer(ID.dani, 1000, 'Dani');
    for (let day = 0; day < 2; day += 1) {
      const lines = [world('Round_Start')];
      for (let i = 0; i < 6; i += 1) lines.push(kill(players.cili(), players.dani()));
      // eslint-disable-next-line no-await-in-loop
      await ingest.ingestText(lines.join('\n'));
      // eslint-disable-next-line no-await-in-loop
      await env.advance(24 * 60 * 60 * 1000 + 1000);
    }
    const top = await ratings.getLeaderboard(10);
    check('csak a legalább 10 párbajosok (Cili, Anna, Béla, Dani)', top.length === 4 && top[0].steamId64 === ID.cili, JSON.stringify(top.map((row) => [row.name, row.elo, row.duels])));
    check('ELO szerint csökkenő', top.every((row, index) => index === 0 || top[index - 1].elo >= row.elo));
    check('helyezések 1-től', top.map((row) => row.rank).join(',') === '1,2,3,4');
    const cili = await ratings.getPlayer(ID.cili);
    check('Cili profilja: 1. hely, 12–0', cili?.rank === 1 && cili.wins === 12 && cili.losses === 0 && cili.bestElo === cili.elo, JSON.stringify(cili));
    const recent = await ratings.getRecentDuels(ID.dani, 3);
    check('Dani legutóbbi párbajai: vereségek Cili ellen', recent.length === 3 && recent.every((duel) => !duel.won && duel.opponentName === 'Cili'), JSON.stringify(recent));
    check('ismeretlen játékos: nincs adat', await ratings.getPlayer('76561197960265999') === null);
    check('összesen 4 játékos a listán', await ratings.countRanked() === 4);
  });

  await section('E6 napló-fogadó: kulcs, IP, méret', async () => {
    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const local = new ArenaLogIngest({ ratings });
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: local });
    check('elindul', await settle(receiver.start()) === true);
    check('rossz kulcs: 404', (await request(port, '/cs2-log/rossz-kulcs-aaaaaaaaaaaaaaaaaaaa', 'x')).status === 404);
    check('GET: 404', (await request(port, `/cs2-log/${token}`, '', { method: 'GET' })).status === 404);
    check('más cím: 404', (await request(port, '/', 'x')).status === 404);
    const before = await duelCount();
    const ok = await request(port, `/cs2-log/${token}`, [world('Round_Start'), kill(players.dani(), players.anna())].join('\n'));
    check('helyes kulcs, engedélyezett IP: 200', ok.status === 200 && ok.body === 'ok', JSON.stringify(ok));
    check('a párbaj bekerült', await waitFor(async () => (await duelCount()) === before + 1));
    const big = await request(port, `/cs2-log/${token}`, 'x'.repeat(600 * 1024));
    check('túl nagy kérés: 413', big.status === 413 || big.status === 0, JSON.stringify(big.status));
    receiver.stop();

    const port2 = await freePort();
    const foreign = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', ingest: local });
    await settle(foreign.start());
    const denied = await request(port2, `/cs2-log/${token}`, kill(players.anna(), players.dani()));
    const denied2 = await request(port2, `/cs2-log/${token}`, kill(players.anna(), players.dani()));
    check('idegen IP: 403', denied.status === 403 && denied2.status === 403);
    check('egy figyelmeztetés az IP-vel', warnings().filter((line) => line.includes('ismeretlen IP-ről (127.0.0.1)')).length === 1, JSON.stringify(warnings()));
    foreign.stop();

    const allowList = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', allowedIps: '127.0.0.1', ingest: local });
    await settle(allowList.start());
    check('ARENA_LOG_ALLOWED_IPS-szel engedélyezve', (await request(port2, `/cs2-log/${token}`, '')).status === 200);
    allowList.stop();

    const short = new ArenaLogReceiver({ token: 'rovid', port: port2, serverAddress: '127.0.0.1', ingest: local });
    const noPort = new ArenaLogReceiver({ token, port: '', serverAddress: '127.0.0.1', ingest: local });
    const noSource = new ArenaLogReceiver({ token, port: port2, ingest: local });
    check('túl rövid kulcs: nem indul', await settle(short.start()) === false && !short.server);
    check('port nélkül: nem indul', await settle(noPort.start()) === false);
    check('játékszerver-cím nélkül: nem indul', await settle(noSource.start()) === false);
    check('kulcs nélkül: nem indul, nem nyit portot', await settle(new ArenaLogReceiver({ port: port2, serverAddress: '127.0.0.1', ingest: local }).start()) === false);
  });

  await section('E6b olvasó végpont a játékszerver pluginjának (ELO a táblán, !elo, !top)', async () => {
    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const local = new ArenaLogIngest({ ratings });
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: local, api: ratings });
    check('elindul', await settle(receiver.start()) === true);
    const get = (path) => request(port, path, '', { method: 'GET' });
    const unknown = '76561197960265999';
    const res = await get(`/cs2-api/${token}/players?ids=${ID.cili},${ID.dani},${unknown},rossz,${ID.cili}`);
    let body = {};
    try { body = JSON.parse(res.body); } catch { /* a check jelzi */ }
    check('játékosok: 200, JSON', res.status === 200 && Boolean(body.players), JSON.stringify(res));
    check('Cili: 1. hely, ELO, 12 győzelem', body.players?.[ID.cili]?.rank === 1 && body.players[ID.cili].ranked === true
      && body.players[ID.cili].wins === 12 && Number.isInteger(body.players[ID.cili].elo), res.body);
    check('Dani: van ELO-ja és helyezése', Number.isInteger(body.players?.[ID.dani]?.elo) && Number.isInteger(body.players[ID.dani].rank), res.body);
    check('ismeretlen játékos: nincs ELO, nincs helyezés', body.players?.[unknown]?.elo === null && body.players[unknown].rank === null
      && body.players[unknown].ranked === false, res.body);
    check('rossz azonosító kimarad, az ismétlés egyszer szerepel', Object.keys(body.players ?? {}).length === 3, res.body);
    check('a válaszban nincs név és Discord-azonosító', !/name|discord/i.test(res.body), res.body);
    const top = await get(`/cs2-api/${token}/top?limit=2`);
    let topBody = {};
    try { topBody = JSON.parse(top.body); } catch { /* a check jelzi */ }
    check('toplista: az első kettő, helyezéssel és névvel', top.status === 200 && topBody.players?.length === 2 && topBody.players[0].rank === 1
      && topBody.players[0].name === 'Cili' && topBody.players[1].rank === 2, top.body);
    check('rossz kulcs: 404', (await get('/cs2-api/rossz-kulcs-aaaaaaaaaaaaaaaaaaaa/players?ids=1')).status === 404);
    check('ismeretlen végpont: 404', (await get(`/cs2-api/${token}/admin`)).status === 404);
    check('kulcs végpont nélkül: 404', (await get(`/cs2-api/${token}`)).status === 404);
    check('POST az olvasó végpontra: 404', (await request(port, `/cs2-api/${token}/players`, 'x')).status === 404);
    check('a napló fogadása közben is megy', (await request(port, `/cs2-log/${token}`, '')).status === 200);
    receiver.stop();

    const port2 = await freePort();
    const foreign = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', ingest: local, api: ratings });
    await settle(foreign.start());
    check('idegen IP-ről: 403', (await request(port2, `/cs2-api/${token}/top`, '', { method: 'GET' })).status === 403);
    foreign.stop();
    const noApi = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: local });
    await settle(noApi.start());
    check('adatforrás nélkül: 404', (await request(port2, `/cs2-api/${token}/top`, '', { method: 'GET' })).status === 404);
    check('kihívás-szolgáltatás nélkül a /challenges: 404', (await request(port2, `/cs2-api/${token}/challenges`, '', { method: 'GET' })).status === 404);
    noApi.stop();
  });

  await section('E6c a /kihívás sorozatai a pluginnak (GET /challenges?online=…)', async () => {
    const { ArenaChallenges } = require(src('services/arenaChallenges.js'));
    const challenges = new ArenaChallenges({ guildId: env.world?.guild?.id ?? 'guild' });
    challenges.loaded = true; // a próbában nincs mentett állapot
    challenges.save = async () => {};
    const token = 'k'.repeat(24) + '_Kihivas1';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: new ArenaLogIngest({ ratings }), api: ratings, challenges });
    check('elindul', await settle(receiver.start()) === true);
    await challenges.create({
      id: 'proba1', stake: 500, firstTo: 2,
      a: { discordId: '111', steamId64: ID.cili, name: 'Cili' }, b: { discordId: '222', steamId64: ID.dani, name: 'Dani' },
    });
    const res = await request(port, `/cs2-api/${token}/challenges?online=${ID.cili},rossz`, '', { method: 'GET' });
    let body = {};
    try { body = JSON.parse(res.body); } catch { /* a check jelzi */ }
    const entry = body.challenges?.[0];
    check('200, a sorozat a két SteamID-vel, névvel, állással', res.status === 200 && entry?.a === ID.cili && entry?.b === ID.dani
      && entry.nameA === 'Cili' && entry.firstTo === 2 && entry.scoreA === 0 && entry.stake === 500, res.body);
    check('a válaszban nincs Discord-azonosító', !/discord|"111"|"222"/i.test(res.body), res.body);
    const live = [...challenges.challenges.values()][0];
    check('a jelenlét feljegyezve (Cili fent, Dani nem), a plugin élőnek számít', live.lastSeen.a > 0 && live.lastSeen.b === 0 && challenges.isAvailable());
    check('rossz kulcs: 404', (await request(port, '/cs2-api/rossz-kulcs-kkkkkkkkkkkkkkkkkk/challenges', '', { method: 'GET' })).status === 404);
    receiver.stop();
  });

  // Az összekötött tagok: Cili és Béla (Béla elrejtve a weboldalon).
  const cili = await env.user('Cili');
  const bela = await env.user('Bela');
  const nobody = await env.user('Nincs');
  const fresh = await env.user('Uj');
  for (const [user, steam] of [[cili, ID.cili], [bela, ID.bela], [fresh, '76561197960265999']]) {
    // eslint-disable-next-line no-await-in-loop
    await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, steam, Date.now(), Date.now());
  }
  const arena = new ArenaServerService(discord.client, {
    guildId,
    address: '127.0.0.1:27015',
    statusChannelId: discord.addChannel('1v1').id,
    ratings,
    queryInfo: async () => ({ name: 'CS2 HUN 1v1', map: 'aim_redline_fp', players: 4, maxPlayers: 20, bots: 0, passwordProtected: false }),
    queryPlayers: async () => [{ name: 'Cili', score: 3, durationSeconds: 300 }],
  });
  discord.client.arenaServer = arena;
  discord.client.arenaRatings = ratings;

  await section('E7 az állapotkártya top 3-a (az /1v1 parancs 2026-11-18-án megszűnt)', async () => {
    await arena.refresh();
    await arena.refreshTopThree();
    const text = arena.buildView().embeds.at(-1).toJSON().description ?? '';
    const embedJson = arena.buildView().embeds.at(-1).toJSON();
    const top = (embedJson.fields ?? []).find((field) => field.name.startsWith('Toplista'))?.value ?? '';
    check('a top 3: Cili az élen, Discord-említéssel, ELO-val és ranggal (győzelem–vereség mérleg nélkül)',
      new RegExp(`^\` ?1\\.\` <@${cili.id}> · \\*\\*\\d+\\*\\* ELO · (Silver|Gold|Master|Distinguished|Legendary|Supreme|Global)`, 'm').test(top)
      && !/12–0/.test(top) && !/\p{Extended_Pictographic}/u.test(top + text), top);
    check('a kártya címe a weboldalra mutat (a teljes lista és a profilok)', embedJson.url === 'https://cs2hun.hu/1v1' && !/\/1v1 toplista/.test(text), JSON.stringify(embedJson.url));
    // 2026-12-04: a csatorna csak a kártyáé – top 10, a legutóbbi párbajok és számok (a „Tudnivalók” rész kérésre lekerült).
    const view = arena.buildView();
    const fieldOf = (name) => (embedJson.fields ?? []).find((field) => field.name.startsWith(name))?.value ?? '';
    check('a legutóbbi párbajok: győztes › vesztes, fegyver, ELO, idő', /^\*\*.+\*\* › .+ · .*<t:\d+:R>$/m.test(fieldOf('Legutóbbi párbajok')), fieldOf('Legutóbbi párbajok'));
    // 2026-12-05: az alsó számok és a lábléc lekerült (a tulajdonos: „ezt a részt töröld, nem kell”).
    check('nincsenek alsó számok (párbajok 24 óra, toplistán, szezon) és lábléc', !['Párbajok (24 óra)', 'Toplistán', 'Szezon'].some((name) => fieldOf(name))
      && !embedJson.footer && !embedJson.timestamp && !/szezon/i.test(JSON.stringify(embedJson)), JSON.stringify(embedJson));
    check('csak egy embed („Tudnivalók” nélkül, a tulajdonos kérése, 2026-12-04)', view.embeds.length === 1, String(view.embeds.length));
    check('a kártya a Discord korlátain belül (embedenként 6000 karakter, mezőnként 1024)', view.embeds.every((embed) => {
      const json = embed.toJSON();
      return JSON.stringify(json).length < 6000 && (json.fields ?? []).every((field) => field.value.length <= 1024);
    }));
  });

  // A tulajdonos kérése (2026-11-18): az 1v1 toplista a /toplista kategóriája lett.
  await section('E7a /toplista kategória:1v1 toplista', async () => {
    const toplista = env.load('toplista');
    const option = toplista.data.toJSON().options.find((entry) => entry.name === 'kategoria');
    check('a kategória kötelező, a nevek „… toplista”', option?.required === true
      && option.choices.map((choice) => choice.name).join(',') === 'Szint toplista,Kredit toplista,1v1 toplista,Meghívó toplista,Event toplista',
    JSON.stringify(option?.choices));
    const asker = await env.user('Toplistazo');
    const board = discord.command(toplista, asker, { kategoria: '1v1' });
    await settleReal(board.done);
    const message = board.replyMessage;
    const image = [...(message?.attachments?.values() ?? [])][0]?.name ?? null;
    const text = message?.text() ?? '';
    check('nyilvános kártya vagy szöveges tartalék', !board.ephemeral && (image === 'toplista-1v1-1.png' || /1v1 toplista/.test(text)), `${image} ${text}`);
    if (!image) {
      check('tartalék: Cili az élen, a Discord-nevével, mérleg nélkül', /#1\*\* Cili · \*\*\d+\*\* ELO/.test(text) && !/12–0/.test(text), text);
    }
    const saved = discord.client.arenaRatings;
    discord.client.arenaRatings = null;
    const none = discord.command(toplista, asker, { kategoria: '1v1' });
    await settleReal(none.done);
    discord.client.arenaRatings = saved;
    check('ha az ELO-rendszer nem él: privát üzenet a weboldallal', none.ephemeral === true && /cs2hun\.hu\/1v1/.test(none.replyMessage?.text() ?? ''), none.replyMessage?.text());
  });

  await section('E7b játékszerver-adminok a Discord-rangból (Steam-összekötéssel)', async () => {
    const { ArenaAdmins } = require(src('services/arenaAdmins.js'));
    const { buildLogMessage } = require(src('services/logCards.js'));
    const ROLE = { foadmin: '1209939456249962536', admin: '1112155595475271791', probaidos: '1209941587090473000' };
    const member = (user) => discord.guild.members.cache.get(user.id);
    const setRole = (user, roleId) => {
      member(user).roles.cache.clear();
      if (roleId) member(user).roles.cache.set(roleId, { id: roleId });
    };
    const owner = await env.user('Tulaj');
    const botUser = discord.addUser('Botka', { bot: true });
    const STEAM = { owner: '76561197960260001', bot: '76561197960260002' };
    for (const [user, steam] of [[owner, STEAM.owner], [botUser, STEAM.bot]]) {
      // eslint-disable-next-line no-await-in-loop
      await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, steam, Date.now(), Date.now());
    }
    discord.guild.ownerId = owner.id;
    // Discord-adminisztrátor jog rang nélkül: nem kap játékbeli admint (a teljes jog csak a szerver tulajdonosáé).
    const discordAdmin = await env.user('DcAdmin');
    await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', discordAdmin.id, '76561197960260003', Date.now(), Date.now());
    member(discordAdmin).permissions = { has: () => true };
    member(botUser).permissions = { has: () => true };
    setRole(cili, ROLE.foadmin);
    setRole(bela, ROLE.probaidos);
    setRole(fresh, null);
    const logs = [];
    discord.client.logManager = { log: async (category, action, payload) => { logs.push({ category, action, ...payload }); } };
    let directoryReady = true;
    const admins = new ArenaAdmins(discord.client, { guildId, ensureDirectory: async () => directoryReady });
    const byId = (list) => Object.fromEntries(list.map((entry) => [entry.steamid, entry.rank]));

    const first = byId(await settle(admins.getAdmins()));
    check('FőAdmin, Próbaidős Admin és a Discord-szerver tulajdonosa a listán, a ranggal', first[ID.cili] === 'foadmin'
      && first[ID.bela] === 'probaidos' && first[STEAM.owner] === 'tulajdonos', JSON.stringify(first));
    check('rang nélküli tag, rang nélküli Discord-adminisztrátor és bot nincs a listán', !first['76561197960265999'] && !first[STEAM.bot]
      && !first['76561197960260003']
      && Object.keys(first).length === 3, JSON.stringify(first));
    check('admin-napló: mindhárom felvétel, a Steam-fiókkal', logs.length === 3 && logs.every((log) => log.category === 'admin'
      && log.action === 'arena_admin' && log.metadata.change === 'add') && logs.some((log) => log.targetId === cili.id
      && log.metadata.rank === 'FőAdmin' && log.metadata.steamId === ID.cili), JSON.stringify(logs));
    const card = JSON.stringify(buildLogMessage({ ...logs.find((log) => log.targetId === cili.id), timestamp: new Date().toISOString() }));
    check('a napló kártyája: cím, rang, Steam-profil link, figyelmeztetés a nem igazolt (régi) összekötésre', /Játékszerver-admin: felvéve/.test(card)
      && /FőAdmin/.test(card) && card.includes(`https://steamcommunity.com/profiles/${ID.cili}`) && /nem igazolt/.test(card)
      && logs.every((log) => log.metadata.verified === false), card.slice(0, 600));
    // A /párosítás (Steam-belépéssel) igazolt összekötése: a napló ezt mondja, figyelmeztetés nélkül.
    const verifiedCard = JSON.stringify(buildLogMessage({ ...logs.find((log) => log.targetId === cili.id), metadata: { ...logs.find((log) => log.targetId === cili.id).metadata, verified: true }, timestamp: new Date().toISOString() }));
    check('igazolt összekötésnél a napló: Steam-belépéssel igazolt, figyelmeztetés nélkül', /Steam-belépéssel igazolt/.test(verifiedCard) && !/nem igazolt/.test(verifiedCard));

    setRole(cili, ROLE.admin);
    setRole(bela, null);
    const cached = byId(await settle(admins.getAdmins()));
    check('30 mp-en belül a gyorsítótárból (nem nézi újra a Discordot)', cached[ID.bela] === 'probaidos', JSON.stringify(cached));
    await env.advance(31_000);
    const second = byId(await settle(admins.getAdmins()));
    check('rangváltás és rang levétele: Cili Admin, Béla lekerül', second[ID.cili] === 'admin' && !second[ID.bela], JSON.stringify(second));
    const changes = logs.slice(3);
    check('admin-napló: Cili FőAdmin → Admin, Béla levéve', changes.length === 2
      && changes.some((log) => log.targetId === cili.id && log.metadata.change === 'update' && log.metadata.previousRank === 'FőAdmin' && log.metadata.rank === 'Admin')
      && changes.some((log) => log.targetId === bela.id && log.metadata.change === 'remove'), JSON.stringify(changes));

    const restarted = new ArenaAdmins(discord.client, { guildId, ensureDirectory: async () => true });
    await settle(restarted.getAdmins());
    check('a bot újraindítása után nincs újra „felvéve” bejegyzés (az állapot az adatbázisban)', logs.length === 5, JSON.stringify(logs.slice(5)));

    directoryReady = false;
    await env.advance(31_000);
    const kept = byId(await settle(admins.getAdmins()));
    check('nem teljes Discord-taglistánál a legutóbbi lista marad (senki nem veszíti el a jogát)', kept[ID.cili] === 'admin' && kept[STEAM.owner] === 'tulajdonos', JSON.stringify(kept));
    const cold = new ArenaAdmins(discord.client, { guildId, ensureDirectory: async () => false });
    let coldError = null;
    try { await settle(cold.getAdmins()); } catch (error) { coldError = error; }
    check('ha még nincs lista és a taglista sem teljes: hiba (a plugin ilyenkor nem változtat)', Boolean(coldError), String(coldError));

    // VIP-ek (a tulajdonos döntése, 2026-11-08): Discord VIP-rang + Steam-összekötés; aki admin is, az csak adminként.
    const { VIP_ROLE_ID } = require(src('services/vipReward.js'));
    const vipUser = await env.user('Vipes');
    const VIP_STEAM = '76561197960260004';
    await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', vipUser.id, VIP_STEAM, Date.now(), Date.now());
    member(vipUser).roles.cache.set(VIP_ROLE_ID, { id: VIP_ROLE_ID });
    member(cili).roles.cache.set(VIP_ROLE_ID, { id: VIP_ROLE_ID });
    const vipCheck = new ArenaAdmins(discord.client, { guildId, ensureDirectory: async () => true });
    const vips = await settle(vipCheck.getVips());
    check('VIP: a VIP-rangú, összekötött tag a listán; a VIP-rangú admin csak adminként', vips.includes(VIP_STEAM) && !vips.includes(ID.cili)
      && byId(await settle(vipCheck.getAdmins()))[ID.cili] === 'admin' && !byId(await settle(vipCheck.getAdmins()))[VIP_STEAM], JSON.stringify(vips));
    check('VIP: jogot nem kap (nincs az adminlistán)', !Object.keys(byId(await settle(vipCheck.getAdmins()))).includes(VIP_STEAM));

    // VIP mint támogatói köszönet (a tulajdonos döntése, 2026-11-15): a 25/25-ös szint már nem ad VIP-et; aki most kapja meg
    // a rangot, azt a bot megköszöni (privát üzenet, ha az zárva: VIP_WELCOME_CHANNEL_ID), és leírja a Steam-kötést.
    {
      const { ensureVipReward, VIP_LEVEL_REWARD } = require(src('services/vipReward.js'));
      const { handleVipRoleGain } = require(src('services/vipWelcome.js'));
      const added = [];
      const channelPosts = [];
      const fakeChannel = { isTextBased: () => true, send: async (msg) => { channelPosts.push(msg); return msg; } };
      const fakeGuild = (members) => ({
        id: guildId,
        members: { cache: new Map(members.map((m) => [m.id, m])), fetch: async (id) => members.find((m) => m.id === id) ?? null },
        channels: { cache: new Map([['1400000000000000001', fakeChannel]]), fetch: async () => null },
        systemChannel: fakeChannel,
      });
      const fakeMember = (id, roles, { dmOpen = true } = {}) => {
        const dms = [];
        const m = {
          id, user: { bot: false }, dms, partial: false,
          roles: { cache: new Map(roles.map((r) => [r, { id: r }])), add: async (r) => { added.push([id, r]); return m; } },
          send: async (msg) => { if (!dmOpen) throw new Error('Cannot send messages to this user'); dms.push(msg); return msg; },
          toString: () => `<@${id}>`,
        };
        return m;
      };
      const leveled = fakeMember('1300000000000000001', []);
      const levelGuild = fakeGuild([leveled]);
      const eligible = { textLevel: 30, voiceLevel: 30 };
      const auto = await ensureVipReward({ guild: levelGuild, userId: leveled.id, stats: eligible });
      check('VIP-köszönet: a 25/25-ös szint alapból már nem ad VIP-et (nincs rangkiosztás, nincs gratuláció)',
        VIP_LEVEL_REWARD === false && auto === false && added.length === 0 && channelPosts.length === 0, JSON.stringify({ auto, added, channelPosts }));
      const forced = await ensureVipReward({ guild: levelGuild, userId: leveled.id, stats: eligible, enabled: true });
      check('VIP-köszönet: VIP_LEVEL_REWARD=on-nal a régi szintjutalom visszakapcsolható', forced === true && added.length === 1, JSON.stringify(added));
      added.length = 0;
      channelPosts.length = 0;

      // Új VIP, összekötött Steam-fiókkal (a Vipes tag a fenti próbából).
      const before = fakeMember(vipUser.id, []);
      const after = fakeMember(vipUser.id, [VIP_ROLE_ID]);
      const guildA = fakeGuild([after]);
      before.guild = guildA; after.guild = guildA;
      const linkedResult = await handleVipRoleGain(before, after, { db: raw() });
      const linkedText = after.dms[0]?.content ?? '';
      check('VIP-köszönet: az új VIP privát üzenetet kap: köszönet a támogatásért, a VIP köszönetként, az előnyök listája',
        linkedResult.sent === 'dm' && /Köszönjük, hogy támogatod/.test(linkedText) && /Köszönetként megkaptad a \*\*VIP\*\* rangot/.test(linkedText)
        && /\[★ VIP\]/.test(linkedText) && /VIP hangszoba/.test(linkedText), linkedText);
      check('VIP-köszönet: összekötött Steam-fióknál nem kéri a /stat-ot, és nem ígér játékbeli előnyt (fegyver, ELO, kredit)',
        linkedResult.linked === true && /már össze van kötve/.test(linkedText) && !/\/párosítás/.test(linkedText)
        && !/fegyver|ELO|kredit|skin/i.test(linkedText), linkedText);

      // Új VIP Steam-kötés nélkül: a /stat útmutatót kapja.
      const plainBefore = fakeMember('1300000000000000002', []);
      const plainAfter = fakeMember('1300000000000000002', [VIP_ROLE_ID]);
      const guildB = fakeGuild([plainAfter]);
      plainBefore.guild = guildB; plainAfter.guild = guildB;
      const unlinked = await handleVipRoleGain(plainBefore, plainAfter, { db: raw() });
      check('VIP-köszönet: Steam-kötés nélkül a /párosítás útmutatót kapja',
        unlinked.sent === 'dm' && unlinked.linked === false && /`\/párosítás`/.test(plainAfter.dms[0]?.content ?? ''), plainAfter.dms[0]?.content);

      // Akinek már megvolt (a régi VIP-ek), más rangváltozásnál sem kap üzenetet; ismeretlen régi állapotnál (partial) sem.
      const keptBefore = fakeMember('1300000000000000003', [VIP_ROLE_ID]);
      const keptAfter = fakeMember('1300000000000000003', [VIP_ROLE_ID, '1300000000000000099']);
      const guildC = fakeGuild([keptAfter]);
      keptBefore.guild = guildC; keptAfter.guild = guildC;
      const kept = await handleVipRoleGain(keptBefore, keptAfter, { db: raw() });
      const partialBefore = { ...fakeMember('1300000000000000004', []), partial: true };
      const partialAfter = fakeMember('1300000000000000004', [VIP_ROLE_ID]);
      partialAfter.guild = guildC;
      const partial = await handleVipRoleGain(partialBefore, partialAfter, { db: raw() });
      const lostAfter = fakeMember('1300000000000000003', []);
      lostAfter.guild = guildC;
      const lost = await handleVipRoleGain(keptAfter, lostAfter, { db: raw() });
      check('VIP-köszönet: a meglévő VIP-ek nem kapnak üzenetet, a rang elvesztésekor sem, és ismeretlen régi állapotnál sem',
        kept.sent === null && partial.sent === null && lost.sent === null && keptAfter.dms.length === 0 && partialAfter.dms.length === 0,
        JSON.stringify({ kept, partial, lost }));

      // Zárt privát üzenet: a beállított csatornába írja (megemlítve), csatorna nélkül nem küld semmit.
      const closedBefore = fakeMember('1300000000000000005', []);
      const closedAfter = fakeMember('1300000000000000005', [VIP_ROLE_ID], { dmOpen: false });
      const guildD = fakeGuild([closedAfter]);
      closedBefore.guild = guildD; closedAfter.guild = guildD;
      const viaChannel = await handleVipRoleGain(closedBefore, closedAfter, { db: raw(), fallbackChannelId: '1400000000000000001' });
      const nowhere = await handleVipRoleGain(closedBefore, closedAfter, { db: raw(), fallbackChannelId: '' });
      check('VIP-köszönet: zárt privát üzenetnél a VIP_WELCOME_CHANNEL_ID csatornába, csak őt megemlítve; csatorna nélkül sehova',
        viaChannel.sent === 'channel' && channelPosts.length === 1 && channelPosts[0].content.startsWith('<@1300000000000000005>')
        && JSON.stringify(channelPosts[0].allowedMentions) === JSON.stringify({ users: ['1300000000000000005'], roles: [], parse: [] })
        && nowhere.sent === null && nowhere.reason === 'unreachable', JSON.stringify({ viaChannel, nowhere, channelPosts }));
      const botBefore = { ...fakeMember('1300000000000000006', []), user: { bot: true } };
      const botAfter = { ...fakeMember('1300000000000000006', [VIP_ROLE_ID]), user: { bot: true }, guild: guildD };
      check('VIP-köszönet: botnak nem ír', (await handleVipRoleGain(botBefore, botAfter, { db: raw() })).sent === null);
    }

    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: new ArenaLogIngest({ ratings }), api: ratings, admins: restarted });
    await settle(receiver.start());
    const res = await request(port, `/cs2-api/${token}/admins`, '', { method: 'GET' });
    let body = {};
    try { body = JSON.parse(res.body); } catch { /* a check jelzi */ }
    check('végpont: 200, SteamID és rang, név és Discord-azonosító nélkül', res.status === 200 && byId(body.admins ?? [])[ID.cili] === 'admin'
      && !/discord|name|1\d{17}/i.test(res.body), res.body);
    check('végpont: a VIP-ek SteamID-je külön listában', Array.isArray(body.vips) && body.vips.includes(VIP_STEAM) && !body.vips.includes(ID.cili), res.body);
    receiver.stop();
    const port2 = await freePort();
    const failing = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: new ArenaLogIngest({ ratings }), api: ratings, admins: cold });
    await settle(failing.start());
    check('végpont hibánál: 503 (a plugin nem vesz el jogot)', (await request(port2, `/cs2-api/${token}/admins`, '', { method: 'GET' })).status === 503);
    failing.stop();
    const port3 = await freePort();
    const noAdmins = new ArenaLogReceiver({ token, port: port3, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: new ArenaLogIngest({ ratings }), api: ratings });
    await settle(noAdmins.start());
    check('adminforrás nélkül: 404', (await request(port3, `/cs2-api/${token}/admins`, '', { method: 'GET' })).status === 404);
    noAdmins.stop();
    delete discord.client.logManager;
  });

  await section('E8 a weboldalnak: top 10 nevekkel, a rejtett tag név nélkül', async () => {
    // A link a névben: ő is kerüljön fel (10 párbaj Anna ellen, két napra osztva).
    for (let day = 0; day < 2; day += 1) {
      const lines = [world('Round_Start')];
      for (let i = 0; i < 5; i += 1) lines.push(kill(players.anna(), players.spam()));
      // eslint-disable-next-line no-await-in-loop
      await ingest.ingestText(lines.join('\n'));
      // eslint-disable-next-line no-await-in-loop
      await env.advance(24 * 60 * 60 * 1000 + 1000);
    }
    const { WebsiteSyncService } = require(src('services/websiteSync.js'));
    const pushes = [];
    global.fetch = async (url, init) => {
      pushes.push(JSON.parse(init.body));
      return { ok: true, status: 200, text: async () => '' };
    };
    const guild = discord.guild;
    guild.memberCount = 10;
    guild.vanityURLCode = null;
    guild.afkChannelId = null;
    guild.voiceStates = { cache: new Map() };
    const fetchMember = guild.members.fetch;
    guild.members.fetch = async (arg) => (arg === undefined ? guild.members.cache : fetchMember(arg));
    discord.client.guilds.fetch = async () => ({ approximatePresenceCount: 5 });
    await arena.refresh();
    const sync = new WebsiteSyncService(discord.client, { guildId, url: 'https://cs2hun.test/api/push', token: 'kamu', hiddenUserIds: bela.id });
    await sync.runOnce();
    const top = pushes.at(-1)?.arena?.top ?? [];
    check('5 játékos a weboldal toplistáján', top.length === 5, JSON.stringify(top));
    check('Cili a Discord-nevével', top[0]?.name === discord.guild.members.cache.get(cili.id).displayName, JSON.stringify(top[0]));
    check('Béla elrejtve', top.some((row) => row.name === 'Rejtett tag') && !JSON.stringify(top).includes('Béla'));
    check('linkes név maszkolva', top.some((row) => row.name === 'Játékos (link a névben)') && !JSON.stringify(top).includes('discord.gg'));
    check('Discord- és Steam-azonosító nincs benne', !JSON.stringify(top).includes(cili.id) && !JSON.stringify(top).includes('7656119'));
    check('a sorok mezői', top.every((row) => Number.isInteger(row.rank) && Number.isInteger(row.elo) && Number.isInteger(row.wins) && Number.isInteger(row.losses)));
  });

  await section('E9 a 90 napnál régebbi párbajok törlése (a pontok megmaradnak)', async () => {
    const { parseRetentionDays } = require(src('services/arenaRatings.js'));
    check('beállítás: üres → 90, 0 → nincs törlés, 1 → 2, hibás → 90', parseRetentionDays('') === 90 && parseRetentionDays('0') === 0
      && parseRetentionDays('1') === 2 && parseRetentionDays('abc') === 90 && parseRetentionDays('30') === 30);
    const DAY = 24 * 60 * 60 * 1000;
    const insertDuel = (key, age) => raw().run(
      `INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change, rated, weapon, headshot, occurred_at)
       VALUES (?, ?, ?, ?, 1000, 1000, 16, 1, 'ak47', 0, ?)`,
      guildId, key, ID.anna, ID.dani, Date.now() - age,
    );
    await insertDuel('regi-1', 91 * DAY);
    await insertDuel('regi-2', 120 * DAY);
    await insertDuel('friss-89', 89 * DAY);
    const players = await raw().all('SELECT steam_id64, elo, wins, losses FROM arena_players ORDER BY steam_id64');
    const before = await duelCount();
    const removed = await ratings.pruneOldDuels();
    check('a két 90 napnál régebbi törölve', removed === 2 && await duelCount() === before - 2, `${removed}, ${before} → ${await duelCount()}`);
    check('a 89 napos megmaradt', Boolean(await raw().get("SELECT id FROM arena_duels WHERE event_key = 'friss-89'")));
    check('a pontok, győzelmek, vereségek nem változtak', JSON.stringify(await raw().all('SELECT steam_id64, elo, wins, losses FROM arena_players ORDER BY steam_id64')) === JSON.stringify(players));
    const keepAll = new ArenaRatings({ guildId, retentionDays: '0' });
    await insertDuel('regi-3', 200 * DAY);
    check('0 napnál nincs törlés', await keepAll.pruneOldDuels() === 0 && Boolean(await raw().get("SELECT id FROM arena_duels WHERE event_key = 'regi-3'")));
    keepAll.startRetention();
    check('0 napnál időzítő sincs', !keepAll.pruneTimer && !keepAll.pruneFirstTimer);

    ratings.startRetention();
    check('az első takarítás 10 perccel az indulás után', Boolean(ratings.pruneFirstTimer));
    await env.advance(10 * 60 * 1000);
    check('lefutott: a 200 napos is törölve', await waitFor(async () => !(await raw().get("SELECT id FROM arena_duels WHERE event_key = 'regi-3'"))));
    await insertDuel('regi-4', 95 * DAY);
    await env.advance(DAY);
    check('egy nap múlva újra lefut', await waitFor(async () => !(await raw().get("SELECT id FROM arena_duels WHERE event_key = 'regi-4'"))));
    ratings.stopRetention();
    check('leállítás után nincs időzítő', !ratings.pruneTimer && !ratings.pruneFirstTimer);
  });

  await section('E10 párbaj után az ELO-változás a játékosoknak (hírfolyam a pluginnak), fejlövés-bónusz', async () => {
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
    const feedRatings = new ArenaRatings({ guildId, pairDailyLimit: 2 });
    const feedIngest = new ArenaLogIngest({ ratings: feedRatings });
    // 1000-ről (a padlótól messze), beszoktatottan: a vesztes a teljes 8-at (fejlövésnél 9-et) veszíti.
    await seedPlayer(ID.anna, 1000, 'Anna', guildId, SETTLED);
    await seedPlayer(ID.dani, 1000, 'Dani', guildId, SETTLED);
    await seedPlayer(ID.cili, 1000, 'Cili', guildId, SETTLED);
    await seedPlayer(ID.bela, 1000, 'Béla', guildId, SETTLED);
    const first = feedRatings.getDuelFeed(-1);
    check('első kérés: csak a sorszám, régi párbaj nélkül', first.seq === 0 && first.duels.length === 0 && typeof first.boot === 'string' && first.pairDailyLimit === 2, JSON.stringify(first));
    await feedIngest.ingestText([
      world('Round_Start'),
      kill(players.anna(), players.dani(), 'ak47', 'headshot'),
      kill(players.dani(), players.anna(), 'awp'),
      kill(players.anna(), players.dani(), 'deagle'), // a pár harmadik párbaja: a napi korlát (2) fölött
      kill(players.anna(), players.bot()), // bot: nem kerül a hírfolyamba
    ].join('\n'));
    const feed = feedRatings.getDuelFeed(first.seq);
    check('három párbaj a hírfolyamban, sorszámmal', feed.duels.length === 3 && feed.seq === 3 && feed.duels.map((d) => d.seq).join(',') === '1,2,3', JSON.stringify(feed));
    const [hs, plain, unrated] = feed.duels;
    check('fejlövés: a győztes +9 (8 + 1), a vesztes −9 (a +1 tőle jön), az új ELO-k', hs.rated && hs.gain === 9 && hs.loss === 9 && hs.bonus === 1
      && hs.winner === ID.anna && hs.loser === ID.dani && hs.winnerElo === 1009 && hs.loserElo === 991, JSON.stringify(hs));
    check('fejlövés nélkül nincs bónusz (a győztes nyereménye = a vesztes vesztesége)', plain.rated && plain.bonus === 0 && plain.gain === plain.loss
      && plain.winner === ID.dani, JSON.stringify(plain));
    check('a napi korlát fölött: nem számított, nincs ELO-változás', unrated.rated === false && unrated.gain === 0 && unrated.loss === 0 && unrated.bonus === 0, JSON.stringify(unrated));
    check('a hírfolyamban a játékbeli név van, Discord-azonosító nincs', hs.winnerName === 'Anna' && !JSON.stringify(feed).includes('discord'), JSON.stringify(hs));
    check('a következő kérés csak az újakat adja', feedRatings.getDuelFeed(3).duels.length === 0 && feedRatings.getDuelFeed(2).duels.length === 1);
    await env.advance(11 * 60 * 1000);
    check('10 percnél régebbi párbaj nincs a hírfolyamban', feedRatings.getDuelFeed(0).duels.length === 0);

    // A profil: a győztesnél a bónusz is benne van, és kiírja; a vesztesnél a valódi veszteség (a fejlövésé is).
    const annaRecent = await feedRatings.getRecentDuels(ID.anna, 5);
    const hsDuel = annaRecent.find((duel) => duel.won && duel.bonus === 1);
    check('Anna profilja: a fejlövéses győzelem +9 (ebből bónusz 1)', hsDuel?.change === 9, JSON.stringify(annaRecent));
    const daniRecent = await feedRatings.getRecentDuels(ID.dani, 5);
    check('Dani profilja: a fejlövéses vereség −9', daniRecent.some((duel) => !duel.won && duel.rated && duel.change === 9 && duel.bonus === 0), JSON.stringify(daniRecent));

    // A napi korlát a fejlövéses (rated = 6: ELO 2, fejlövés-bónusszal) párbajokat is számolja.
    const pairRows = await raw().all('SELECT rated FROM arena_duels ORDER BY id');
    check('napló: 6 (ELO 2, fejlövés-bónusz), 5 (ELO 2), 0', pairRows.map((row) => Number(row.rated)).join(',') === '6,5,0', JSON.stringify(pairRows));

    // A végpont a pluginnak: ugyanaz a kulcs és IP-szűrés, mint a többi.
    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: feedIngest, api: feedRatings });
    await settle(receiver.start());
    await feedIngest.ingestText([world('Round_Start'), kill(players.cili(), players.bela(), 'awp', 'headshot')].join('\n'));
    const res = await request(port, `/cs2-api/${token}/duels?after=3`, '', { method: 'GET' });
    let body = {};
    try { body = JSON.parse(res.body); } catch { /* a check jelzi */ }
    check('végpont: 200, az új párbaj fejlövés-bónusszal', res.status === 200 && body.duels?.length === 1 && body.duels[0].winner === ID.cili
      && body.duels[0].bonus === 1 && body.duels[0].gain === 9 && body.duels[0].loss === 9 && body.boot === first.boot, res.body);
    const firstCall = JSON.parse((await request(port, `/cs2-api/${token}/duels`, '', { method: 'GET' })).body);
    check('végpont „after” nélkül: csak a sorszám', firstCall.seq === 4 && firstCall.duels.length === 0, JSON.stringify(firstCall));
    check('rossz kulccsal: 404', (await request(port, '/cs2-api/rossz-kulcs-aaaaaaaaaaaaaaaaaaaa/duels', '', { method: 'GET' })).status === 404);
    receiver.stop();
  });

  // 2026-11-10 (átnézés): a saját arénában egy kör a teljes pálya; a bot újraindulása után nem várhat a „Round_Start”-ra.
  await section('E3c a bot újraindulása kör közben: az ölés rögtön számít, a kör vége után a következő körig nem', async () => {
    const fresh = new ArenaLogIngest({ ratings: new ArenaRatings({ guildId: `${guildId}-ujraindulas` }) });
    const before = await duelCount();
    const results = await fresh.ingestText([
      kill(players.dani(), players.cili()), // újraindulás után, még nem láttunk kör-sort
      world('Round_End'),
      kill(players.cili(), players.dani()), // pályaváltás előtt, két kör között
      world('Match_Start', 'am_blackline'),
      kill(players.cili(), players.dani()), // az új pálya kör-sora előtt
      world('Round_Start'),
      kill(players.cili(), players.dani()),
    ].join('\n'));
    const statuses = results.map((result) => result.status === 'ignored' ? result.reason : result.status);
    check('sorrend: számít, körön kívül, körön kívül, számít', JSON.stringify(statuses) === JSON.stringify(['recorded', 'outside_round', 'outside_round', 'recorded']), JSON.stringify(statuses));
    check('két párbaj került a naplóba', await duelCount() === before + 2);
  });

  // 2026-11-10 (a tulajdonos kérése): a „csak fejlövés” körben nincs fejlövés-bónusz, és a párbajból sérülten kilépő
  // játékos vereség (a játékszerver pluginjának jelzései: POST /cs2-api/<kulcs>/duel).
  await section('E11 a plugin jelzései: „csak fejlövés” kör bónusz nélkül, feladás vereségként', async () => {
    const signalRatings = new ArenaRatings({ guildId: `${guildId}-jelzes` });
    const signals = new ArenaLogIngest({ ratings: signalRatings });
    const signalRow = (id) => raw().get('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', `${guildId}-jelzes`, id);
    check('rossz jelzés: elutasítva', signals.noteDuelStart({ a: 'x', b: ID.bela }) === false && signals.noteDuelStart({ a: ID.anna, b: ID.anna }) === false);
    check('„csak fejlövés” kör jelzése elfogadva', signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: true }) === true);
    const [hsOnly] = await signals.ingestText(kill(players.anna(), players.bela(), 'deagle', 'headshot'));
    check('„csak fejlövés” körben a fejlövéses győzelem bónusz nélkül (csak az alap)', hsOnly.status === 'recorded' && hsOnly.rated && hsOnly.bonus === 0
      && hsOnly.change === hsOnly.base && hsOnly.base >= 1, JSON.stringify(hsOnly));
    const [normal] = await signals.ingestText(kill(players.anna(), players.bela(), 'deagle', 'headshot'));
    check('a következő (sima) párbajban újra jár a +1 (a jelzés egy párbajra szól)', normal.bonus === 1, JSON.stringify(normal));
    signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: true });
    signals.noteDuelStart({ a: ID.bela, b: ID.anna, headshotOnly: false });
    const [cleared] = await signals.ingestText(kill(players.bela(), players.anna(), 'ak47', 'headshot'));
    check('az új, sima párbaj jelzése törli a régit (bármelyik sorrendben)', cleared.bonus === 1, JSON.stringify(cleared));

    // 2026-12-05: a visszavágó kb. 1 mp múlva indul, így az új párbaj jelzése (azonnali HTTP) előbb érhet a bothoz, mint az
    // előző ölés naplósora. A jelzés a kezdés idejét is viszi (a játékszerver órája, a naplósor alakjában), és az ölés a
    // naplósor ideje szerinti párbajhoz tartozik.
    const at = (time) => `12/05/2026 - ${time} - `;
    const timedKill = (time, attacker, victim) => `${at(time)}${attacker} [1 2 3] killed ${victim} [4 5 6] with "deagle" (headshot)`;
    signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: true, serverTime: '12/05/2026 - 21:00:00.000' });
    signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: false, serverTime: '12/05/2026 - 21:00:06.500' });
    const [raceHs] = await signals.ingestText(timedKill('21:00:05.400', players.anna(), players.bela()));
    const [raceNormal] = await signals.ingestText(timedKill('21:00:09.100', players.bela(), players.anna()));
    check('gyors visszavágó: a „csak fejlövés” párbaj ölése bónusz nélkül, pedig a következő (sima) jelzés előbb jött',
      raceHs.bonus === 0, JSON.stringify(raceHs));
    check('gyors visszavágó: a következő, sima párbaj ölése bónusszal', raceNormal.bonus === 1, JSON.stringify(raceNormal));
    signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: false, serverTime: '12/05/2026 - 21:01:00.000' });
    signals.noteDuelStart({ a: ID.bela, b: ID.anna, headshotOnly: true, serverTime: '12/05/2026 - 21:01:04.200' });
    const [raceNormal2] = await signals.ingestText(timedKill('21:01:03.000', players.anna(), players.bela()));
    const [raceHs2] = await signals.ingestText(timedKill('21:01:08.000', players.anna(), players.bela()));
    check('fordítva is: a sima párbaj ölése bónusszal, a „csak fejlövés” jelzése a saját párbajára marad',
      raceNormal2.bonus === 1 && raceHs2.bonus === 0, JSON.stringify([raceNormal2, raceHs2]));
    signals.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: true, serverTime: '12/05/2026 - 23:30:00.000' });
    const [skewed] = await signals.ingestText(timedKill('21:02:00.000', players.anna(), players.bela()));
    check('ha a két óra nem egyezik (pl. más időzóna), a régi út: az utolsó jelzés számít', skewed.bonus === 0, JSON.stringify(skewed));

    const before = await signalRow(ID.dani);
    const forfeit = await signals.recordForfeit({ winner: ID.cili, loser: ID.dani, winnerName: 'Cili', loserName: 'Dani', id: 'p1-123' });
    const after = await signalRow(ID.dani);
    check('feladás: a kilépő veszít, a másik nyer (vereség az ELO-ban)', forfeit.status === 'recorded' && forfeit.rated && forfeit.change >= 1
      && Number(after.losses) === Number(before?.losses ?? 0) + 1, JSON.stringify([forfeit, before, after]));
    check('feladás: a naplóban „feladta”', (await raw().get(`SELECT weapon FROM arena_duels WHERE guild_id = ? ORDER BY id DESC LIMIT 1`, `${guildId}-jelzes`))?.weapon === 'feladta');
    check('ugyanaz a feladás másodszor nem számít', (await signals.recordForfeit({ winner: ID.cili, loser: ID.dani, id: 'p1-123' })).status === 'duplicate');
    check('rossz feladás (azonos játékos, hiányzó azonosító): elutasítva', (await signals.recordForfeit({ winner: ID.cili, loser: ID.cili, id: 'x' })).status === 'invalid'
      && (await signals.recordForfeit({ winner: ID.cili, loser: ID.dani })).status === 'invalid');

    // A végpont: ugyanaz a kulcs és IP-szűrés, mint a naplóé.
    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: signals, api: signalRatings });
    check('a fogadó elindul', await settle(receiver.start()) === true);
    const post = (body, path = `/cs2-api/${token}/duel`) => request(port, path, typeof body === 'string' ? body : JSON.stringify(body));
    check('POST start: 200', (await post({ type: 'start', a: ID.anna, b: ID.bela, headshotOnly: true })).status === 200);
    const [viaApi] = await signals.ingestText(kill(players.anna(), players.bela(), 'awp', 'headshot'));
    check('a végponton jelzett „csak fejlövés” körben sincs bónusz', viaApi.bonus === 0, JSON.stringify(viaApi));
    const forfeitRes = await post({ type: 'forfeit', winner: ID.anna, loser: ID.bela, winnerName: 'Anna', loserName: 'Béla', id: 'p2-456' });
    check('POST forfeit: 200, rögzítve', forfeitRes.status === 200 && forfeitRes.body.includes('recorded'), JSON.stringify(forfeitRes));
    check('rossz kulcs: 404', (await post({ type: 'start', a: ID.anna, b: ID.bela }, '/cs2-api/rossz-kulcs-aaaaaaaaaaaaaaaaaaaa/duel')).status === 404);
    check('rossz JSON vagy típus: 400', (await post('{nem json')).status === 400 && (await post({ type: 'valami' })).status === 400);
    receiver.stop();
    const port2 = await freePort();
    const foreign = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', ingest: signals, api: signalRatings });
    await settle(foreign.start());
    check('idegen IP-ről: 403', (await request(port2, `/cs2-api/${token}/duel`, JSON.stringify({ type: 'forfeit', winner: ID.anna, loser: ID.bela, id: 'z' }))).status === 403);
    foreign.stop();
  });

  // ELO 2 (2026-12-07; Azu panasza: „pár mp AFK −60 ELO”): ha a vesztes a párbajban meg sem mozdult (és az előzőben sem),
  // a plugin jelzi (type: idle), és a párbaj nem számít. A sorozatbónusz a valódi naplóból számol.
  await section('E11b AFK-vesztes párbaja nem számít; győzelmi sorozat a naplóból', async () => {
    const g = `${guildId}-afk`;
    const afkRatings = new ArenaRatings({ guildId: g });
    const afk = new ArenaLogIngest({ ratings: afkRatings });
    for (const [id, name] of [[ID.anna, 'Anna'], [ID.bela, 'Béla'], [ID.cili, 'Cili'], [ID.dani, 'Dani']]) {
      // eslint-disable-next-line no-await-in-loop
      await seedPlayer(id, 1000, name, g, SETTLED);
    }
    const afkRow = (id) => raw().get('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, id);
    const at = (time) => `12/07/2026 - ${time} - `;
    const timedKill = (time, attacker, victim) => `${at(time)}${attacker} [1 2 3] killed ${victim} [4 5 6] with "ak47"`;
    const startAt = (time) => `12/07/2026 - ${time}`;
    check('rossz AFK-jelzés: elutasítva (nem a pár tagja, nincs idő, rossz azonosító)',
      afk.noteDuelIdle({ a: ID.anna, b: ID.bela, player: ID.cili, serverTime: startAt('20:00:00.000') }) === false
      && afk.noteDuelIdle({ a: ID.anna, b: ID.bela, player: ID.bela }) === false
      && afk.noteDuelIdle({ a: 'x', b: ID.bela, player: ID.bela, serverTime: startAt('20:00:00.000') }) === false);

    afk.noteDuelStart({ a: ID.anna, b: ID.bela, serverTime: startAt('20:00:00.000') });
    check('AFK-jelzés elfogadva', afk.noteDuelIdle({ a: ID.anna, b: ID.bela, player: ID.bela, serverTime: startAt('20:00:00.000') }) === true);
    const annaBefore = await afkRow(ID.anna);
    const belaBefore = await afkRow(ID.bela);
    const feedBefore = afkRatings.getDuelFeed(-1).seq;
    const [idleKill] = await afk.ingestText([world('Round_Start'), timedKill('20:00:03.000', players.anna(), players.bela())].join('\n'));
    const annaAfter = await afkRow(ID.anna);
    const belaAfter = await afkRow(ID.bela);
    check('az AFK-vesztes párbaja: rögzítve, de nem számít (afk)', idleKill.status === 'recorded' && idleKill.afk === true && idleKill.rated === false
      && idleKill.change === 0 && idleKill.loss === 0, JSON.stringify(idleKill));
    check('az AFK-párbaj után az ELO, a győzelem és a vereség sem változik', JSON.stringify(annaAfter) === JSON.stringify(annaBefore)
      && JSON.stringify(belaAfter) === JSON.stringify(belaBefore), JSON.stringify([annaBefore, annaAfter, belaBefore, belaAfter]));
    const afkFeed = afkRatings.getDuelFeed(feedBefore).duels;
    check('a hírfolyamban „afk” jelzéssel (a plugin kiírja, miért nem számított)', afkFeed.length === 1 && afkFeed[0].afk === true && afkFeed[0].rated === false,
      JSON.stringify(afkFeed));
    const afkLogged = await raw().get('SELECT rated, elo_change AS eloChange, loser_change AS loserChange FROM arena_duels WHERE guild_id = ? ORDER BY id DESC LIMIT 1', g);
    check('a naplóban: nem számított (rated = 0)', Number(afkLogged?.rated) === 0 && Number(afkLogged?.eloChange) === 0, JSON.stringify(afkLogged));
    check('a statisztikában is látszik', afk.stats.afk === 1, JSON.stringify(afk.stats));

    // A következő párbaj (újabb kezdés): az előző AFK-jelzés már nem vonatkozik rá.
    afk.noteDuelStart({ a: ID.anna, b: ID.bela, serverTime: startAt('20:00:05.000') });
    const [nextKill] = await afk.ingestText(timedKill('20:00:08.000', players.anna(), players.bela()));
    check('a következő párbaj újra számít (a jelzés egy párbajra szól)', nextKill.rated === true && nextKill.afk === false && nextKill.loss === 8, JSON.stringify(nextKill));

    // Megmozdult (idle: false): mégis számít. A győztes AFK-jelzése nem számít (csak a vesztesé).
    afk.noteDuelStart({ a: ID.cili, b: ID.dani, serverTime: startAt('20:01:00.000') });
    afk.noteDuelIdle({ a: ID.cili, b: ID.dani, player: ID.dani, serverTime: startAt('20:01:00.000') });
    afk.noteDuelIdle({ a: ID.cili, b: ID.dani, player: ID.dani, idle: false, serverTime: startAt('20:01:00.000') });
    const [movedKill] = await afk.ingestText(timedKill('20:01:04.000', players.cili(), players.dani()));
    check('aki az AFK-jelzés után megmozdult, annak a veresége számít', movedKill.rated === true && movedKill.afk === false, JSON.stringify(movedKill));
    afk.noteDuelIdle({ a: ID.cili, b: ID.dani, player: ID.cili, serverTime: startAt('20:01:10.000') });
    const [idleWinner] = await afk.ingestText(timedKill('20:01:12.000', players.cili(), players.dani()));
    check('ha a győztes volt AFK-nak jelezve (és a start-jelzés még meg sem jött), a párbaj számít', idleWinner.rated === true && idleWinner.afk === false,
      JSON.stringify(idleWinner));
    afk.noteDuelIdle({ a: ID.cili, b: ID.dani, player: ID.dani, serverTime: startAt('20:01:20.000') });
    afk.noteDuelStart({ a: ID.dani, b: ID.cili, serverTime: startAt('20:01:20.000') });
    const [idleFirst] = await afk.ingestText(timedKill('20:01:23.000', players.cili(), players.dani()));
    check('az AFK-jelzés a start-jelzés előtt is megmarad (fordított érkezés)', idleFirst.afk === true && idleFirst.rated === false, JSON.stringify(idleFirst));

    // A végpont.
    const token = 'a'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest: afk, api: afkRatings });
    await settle(receiver.start());
    const post = (body) => request(port, `/cs2-api/${token}/duel`, JSON.stringify(body));
    check('POST idle: 200; rossz (nem a pár tagja): 400',
      (await post({ type: 'idle', a: ID.anna, b: ID.bela, player: ID.bela, idle: true, at: startAt('20:02:00.000') })).status === 200
      && (await post({ type: 'idle', a: ID.anna, b: ID.bela, player: ID.cili, at: startAt('20:02:00.000') })).status === 400);
    const [apiIdle] = await afk.ingestText(timedKill('20:02:02.000', players.anna(), players.bela()));
    check('a végponton jelzett AFK-vesztes párbaja sem számít', apiIdle.afk === true && apiIdle.rated === false, JSON.stringify(apiIdle));
    receiver.stop();

    // Győzelmi sorozat a naplóból: egyenlő, beszoktatott ellenfelek ellen 3.-tól +1, 5.-től +2, 7.-től +3; a vereség
    // nullázza, az AFK-párbaj nem számít bele.
    const g2 = `${guildId}-sorozat`;
    const streaks = new ArenaRatings({ guildId: g2 });
    await seedPlayer(ID.anna, 1000, 'Anna', g2, SETTLED);
    await seedPlayer(ID.bela, 1000, 'Béla', g2, SETTLED);
    const bonuses = [];
    let k = 0;
    const win = async (winner, loser, extra = {}) => {
      k += 1;
      // Az ellenfél mindig a győztes szintjén (egyenlő erő), hogy a bónusz teljes legyen.
      const w = await raw().get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, winner);
      await raw().run('UPDATE arena_players SET elo = ? WHERE guild_id = ? AND steam_id64 = ?', Number(w.elo), g2, loser);
      return streaks.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `st-${k}`, ...extra });
    };
    let afkWin = null;
    for (let i = 0; i < 8; i += 1) {
      // A 4. győzelem után egy AFK-párbaj: az nem számít bele a sorozatba.
      // eslint-disable-next-line no-await-in-loop
      if (i === 4) afkWin = await win(ID.anna, ID.bela, { afk: true });
      // eslint-disable-next-line no-await-in-loop
      const r = await win(ID.anna, ID.bela);
      bonuses.push(`${r.streak}:${r.streakBonus}`);
    }
    check('sorozat: 1–8. győzelem bónusza 0,0,1,1,2,2,3,3, az AFK-párbaj nem számít bele (a nyereményben, a vesztestől nem von le többet)',
      afkWin?.afk === true && bonuses.join(',') === '1:0,2:0,3:1,4:1,5:2,6:2,7:3,8:3', bonuses.join(','));
    const lossNow = await win(ID.bela, ID.anna);
    const restart = await win(ID.anna, ID.bela);
    check('a vereség nullázza a sorozatot', lossNow.streak === 1 && restart.streak === 1 && restart.streakBonus === 0, JSON.stringify([lossNow, restart]));
    const feedItem = streaks.getDuelFeed(0).duels.find((duel) => duel.streak === 8);
    check('a hírfolyamban a sorozat és a bónusz is benne van', feedItem?.streakBonus === 3 && feedItem.gain === 8 + 3, JSON.stringify(feedItem));
  });

  await section('E12 ELO-szezon: a nyitáskor új szezon, a tesztszezon archiválva (a tulajdonos döntése, 2026-11-13)', async () => {
    const g = `${guildId}-szezon`;
    const backups = [];
    const start = Date.now() + 60_000;
    const seasoned = (extra = {}) => new ArenaRatings({ guildId: g, seasonStart: String(start), backup: async (reason) => backups.push(reason), minDuels: 10, ...extra });
    const s = seasoned();
    const A = { steamId64: ID.anna, name: 'Anna' };
    const B = { steamId64: ID.bela, name: 'Béla' };
    const C = { steamId64: ID.cili, name: 'Cili' };
    let key = 0;
    const duel = (winner, loser) => s.recordDuel({ winner, loser, weapon: 'ak47', eventKey: `szezon-${key += 1}` });
    const row = (id) => raw().get('SELECT elo, best_elo AS bestElo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, id);

    // A tesztszezon: Anna 10-szer veri Bélát, Cili 2-szer (Anna és Béla a toplistán, Cili nem: 10 párbaj kell).
    for (let i = 0; i < 10; i += 1) await duel(A, B); // eslint-disable-line no-await-in-loop
    for (let i = 0; i < 2; i += 1) await duel(C, B); // eslint-disable-line no-await-in-loop
    const annaBefore = await row(ID.anna);
    check('a kezdés előtt: „Tesztszezon”, a napló teljes, nincs váltás', s.currentSeason().label === 'Tesztszezon' && s.seasonSince() === 0
      && (await s.ensureSeason()).status === 'idle' && backups.length === 0 && Number(annaBefore.wins) === 10);
    const upcoming = s.nextSeason();
    check('a kezdés előtt a következő szezon a kezdetével (a weboldal visszaszámlálásához)', upcoming?.label === '1. szezon' && upcoming.startsAt === start,
      JSON.stringify(upcoming));
    check('kezdet nélkül nincs következő szezon', new ArenaRatings({ guildId: g }).nextSeason() === null
      && new ArenaRatings({ guildId: g, seasonStart: 'off' }).nextSeason() === null);
    check('kezdet nélkül (a próbák és a régi beállítás) soha nincs váltás', new ArenaRatings({ guildId: g }).seasonStart === null
      && (await new ArenaRatings({ guildId: g, seasonStart: 'off' }).ensureSeason(start + 1)).status === 'idle');

    await env.advance(61_000);
    const switched = await s.ensureSeason();
    check('a kezdéskor: váltás, előtte egy mentés az okkal', switched.status === 'switched' && switched.archived === 3 && switched.ranked === 2
      && backups.length === 1 && /Tesztszezon → 1\. szezon/.test(backups[0]), JSON.stringify([switched, backups]));
    const annaAfter = await row(ID.anna);
    check('mindenki 0 ELO-ról (Silver I) és 0–0-ról indul (a sor megmarad)', Number(annaAfter.elo) === 0 && Number(annaAfter.bestElo) === 0
      && Number(annaAfter.wins) === 0 && Number(annaAfter.losses) === 0, JSON.stringify(annaAfter));
    check('a toplista üres, a futó szezon „1. szezon”', (await s.getLeaderboard(10)).length === 0 && await s.countRanked() === 0
      && s.currentSeason().label === '1. szezon' && s.seasonSince() === start && s.nextSeason() === null);
    const annaSeasons = await s.getSeasonResults(ID.anna);
    check('Anna lezárt szezonja: Tesztszezon, 1. hely a 2-ből, a végső ELO-val', annaSeasons.length === 1 && annaSeasons[0].label === 'Tesztszezon'
      && annaSeasons[0].rank === 1 && annaSeasons[0].total === 2 && annaSeasons[0].elo === Number(annaBefore.elo) && annaSeasons[0].duels === 10,
    JSON.stringify(annaSeasons));
    const ciliSeasons = await s.getSeasonResults(ID.cili);
    check('Cili (2 párbaj): a lezárt szezonban helyezés nélkül', ciliSeasons.length === 1 && ciliSeasons[0].rank === null && ciliSeasons[0].duels === 2,
      JSON.stringify(ciliSeasons));
    const archivedOnly = (await s.getArchivedOnlyPlayers()).map((player) => player.steamId64).sort();
    check('a profilok megmaradnak: aki a lezárt szezon toplistáján volt (Anna, Béla), helyezés nélkül; Cili nem',
      JSON.stringify(archivedOnly) === JSON.stringify([ID.anna, ID.bela].sort()), JSON.stringify(archivedOnly));
    check('a profil görbéje és legutóbbi párbajai az új szezontól (a régi napló megmarad)', (await s.getRecentDuels(ID.anna, 5)).length === 0
      && (await s.getEloHistory(ID.anna, 0)).length === 0
      && Number((await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ?', g)).n) === 12);
    check('újra hívva nem fut le még egyszer (újraindítás után sem, nincs újabb mentés)', (await s.ensureSeason()).status === 'idle'
      && (await seasoned().ensureSeason()).status === 'already' && backups.length === 1
      && Number((await raw().get('SELECT COUNT(*) AS n FROM arena_season_results WHERE guild_id = ?', g)).n) === 3);

    const fresh = await duel(A, C);
    const annaNow = await row(ID.anna);
    // Az új szezonban mindenki újra beszoktatás alatt (0 párbaj): két új játékos párbaja még keveset számít (+1).
    check('az új szezon első párbaja: 0-ról számol (a vesztes 0 marad)', fresh.status === 'recorded' && fresh.change === 1 && fresh.loss === 0
      && Number(annaNow.elo) === 1
      && Number(annaNow.wins) === 1 && (await s.getRecentDuels(ID.anna, 5)).length === 1, JSON.stringify([fresh, annaNow]));

    // Ha a kezdés után az első esemény egy párbaj (a percenkénti ellenőrzés előtt), előbb a váltás fut le.
    const g2 = `${guildId}-szezon2`;
    const late = new ArenaRatings({ guildId: g2, seasonStart: String(Date.now() + 30_000) });
    await late.recordDuel({ winner: A, loser: B, weapon: 'awp', eventKey: 'k-1' });
    await env.advance(31_000);
    await late.recordDuel({ winner: B, loser: A, weapon: 'awp', eventKey: 'k-2' });
    const bela2 = await raw().get('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.bela);
    check('a kezdés utáni első párbaj előtt is lefut a váltás (a párbaj már az új szezonba számít)', Number(bela2.wins) === 1 && Number(bela2.losses) === 0
      && Number(bela2.elo) === 1 && (await late.getSeasonResults(ID.bela))[0]?.duels === 1, JSON.stringify(bela2));
    check('új szezonnál a 0-s átállás nem fut le külön (a váltás már 0-ról indít, nincs második mentés)',
      ['already', 'idle'].includes((await s.ensureZeroBase()).status) && await (async () => {
        const restarted = seasoned();
        await restarted.ensureSeason();
        return (await restarted.ensureZeroBase()).status === 'already';
      })() && backups.length === 1, JSON.stringify(backups));

    // Az 1. szezon élesben 1000 ELO-val indult (2026-12-01 0:00), a 0-s kezdés utána jött: az átállás egyszer, mentéssel.
    {
      const g3 = `${guildId}-nullazas`;
      const zeroBackups = [];
      const started = Date.now() - 60_000;
      await raw().run('INSERT INTO arena_seasons (guild_id, season_key, label, started_at, ended_at) VALUES (?, ?, ?, ?, NULL)', g3, '1', '1. szezon', started);
      await seedPlayer(ID.anna, 1000, 'Anna', g3);
      await seedPlayer(ID.bela, 1000, 'Béla', g3);
      await raw().run('UPDATE arena_players SET wins = 3, losses = 1 WHERE guild_id = ? AND steam_id64 = ?', g3, ID.anna);
      await raw().run('INSERT INTO arena_seasons (guild_id, season_key, label, started_at, ended_at) VALUES (?, ?, ?, ?, ?)', g3, 'teszt', 'Tesztszezon', started - 1000, started);
      await raw().run(`INSERT INTO arena_season_results (guild_id, season_key, steam_id64, name, elo, best_elo, wins, losses, final_rank)
        VALUES (?, 'teszt', ?, 'Anna', 1234, 1300, 40, 10, 1)`, g3, ID.anna);
      const z = new ArenaRatings({ guildId: g3, seasonStart: String(started), backup: async (reason) => zeroBackups.push(reason) });
      const early = await z.ensureZeroBase();
      check('átállás: a szezon ellenőrzése előtt nem fut (a lezáratlan szezon nem veszhet el)', early.status === 'idle');
      check('átállás: a szezon már megvan', (await z.ensureSeason()).status === 'already');
      const reset = await z.ensureZeroBase();
      const zr = (id) => raw().get('SELECT elo, best_elo AS bestElo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g3, id);
      const annaZ = await zr(ID.anna);
      check('átállás: mindenki 0 ELO, 0–0, előtte egy mentés', reset.status === 'reset' && reset.players === 2 && Number(annaZ.elo) === 0
        && Number(annaZ.bestElo) === 0 && Number(annaZ.wins) === 0 && Number(annaZ.losses) === 0 && zeroBackups.length === 1
        && /0-s ELO-kezdés/.test(zeroBackups[0]), JSON.stringify([reset, annaZ, zeroBackups]));
      check('átállás: a lezárt szezon eredménye megmarad', (await z.getSeasonResults(ID.anna))[0]?.elo === 1234);
      const again = new ArenaRatings({ guildId: g3, seasonStart: String(started), backup: async (reason) => zeroBackups.push(reason) });
      await again.ensureSeason();
      check('átállás: újraindítás után sem fut le még egyszer', (await again.ensureZeroBase()).status === 'already' && zeroBackups.length === 1);
      const first = await again.recordDuel({ winner: { steamId64: ID.bela, name: 'Béla' }, loser: { steamId64: ID.anna, name: 'Anna' }, weapon: 'ak47', eventKey: 'z-1' });
      check('0-s padló: a győztes +1 (két új játékos), a vesztes 0 marad (veszteség 0)', first.winnerElo === 1 && first.loserElo === 0 && first.change === 1
        && first.loss === 0 && Number((await zr(ID.anna)).elo) === 0, JSON.stringify(first));
      // Béla 3 ponttal, mindketten beszoktatottan (a vereség 8 lenne): legfeljebb annyit veszít, amennyije van.
      await raw().run('UPDATE arena_players SET elo = 3, wins = 20, losses = 20 WHERE guild_id = ? AND steam_id64 = ?', g3, ID.bela);
      await raw().run('UPDATE arena_players SET wins = 20, losses = 20 WHERE guild_id = ? AND steam_id64 = ?', g3, ID.anna);
      const second = await again.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'z-2' });
      check('0-s padló: ha a vesztesnek van pontja, legfeljebb annyit veszít', second.loserElo === 0 && second.loss === 3
        && second.winnerElo === second.change, JSON.stringify(second));
      const feedLoss = again.getDuelFeed(0).duels.map((duel) => duel.loss);
      const annaHist = await again.getEloHistory(ID.anna, 0);
      const annaRecentZ = await again.getRecentDuels(ID.anna, 5);
      const latestZ = await again.getLatestDuels(5);
      check('a hírfolyam, a görbe, a profil és a párbajfolyam is a valódi veszteséget mutatja (0 alá sosem)',
        JSON.stringify(feedLoss) === JSON.stringify([0, 3]) && annaHist.every((point) => point.elo >= 0)
        && annaRecentZ.find((duel) => !duel.won)?.change === 0 && latestZ.find((duel) => duel.loserId === ID.anna)?.loss === 0,
        JSON.stringify({ feedLoss, annaHist, annaRecentZ, latestZ }));
    }

    // Kézi nullázás (/admin arena elo-nullazas; a tulajdonos, 2026-12-05: „mindenkinek nullázd le az ELO-ját”, archív nélkül).
    {
      const g4 = `${guildId}-kezi-nullazas`;
      const resetBackups = [];
      const m = new ArenaRatings({ guildId: g4, seasonStart: String(Date.now() - 120_000), backup: async (reason) => resetBackups.push(reason) });
      await m.ensureSeason();
      for (let i = 0; i < 12; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await m.recordDuel({ winner: A, loser: B, weapon: 'ak47', eventKey: `kn-${i}` });
      }
      const otherBefore = await raw().get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, ID.anna);
      const annaPre = await raw().get('SELECT elo, wins FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g4, ID.anna);
      await env.advance(1000);
      const done = await m.resetAllRatings({ reason: 'próba: nullázás' });
      const rows = await raw().all('SELECT elo, best_elo AS bestElo, wins, losses, rank_tier AS tier, name FROM arena_players WHERE guild_id = ?', g4);
      check('kézi nullázás: előtte mentés, utána mindenki 0 ELO, 0–0, rang nélkül, a név marad',
        Number(annaPre.elo) > 0 && Number(annaPre.wins) === 12 && resetBackups.filter((r) => r === 'próba: nullázás').length === 1 && done.backup === 'kész'
        && done.players === 2 && done.ranked === 2 && rows.length === 2
        && rows.every((r) => Number(r.elo) === 0 && Number(r.bestElo) === 0 && Number(r.wins) === 0 && Number(r.losses) === 0 && Number(r.tier) === -1 && r.name),
        JSON.stringify({ annaPre, done, rows }));
      const otherAfter = await raw().get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, ID.anna);
      check('kézi nullázás: más szerver adatai nem változnak', Number(otherBefore.elo) === Number(otherAfter.elo));
      check('kézi nullázás: a profil párbajai és görbéje a nullázástól számít (a régi párbajok nem látszanak)',
        (await m.getRecentDuels(ID.anna, 5)).length === 0 && m.seasonSince() === done.at
        && (await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ?', g4)).n >= 12);
      const restarted = new ArenaRatings({ guildId: g4, seasonStart: String(Date.now() - 120_000) });
      check('kézi nullázás: újraindítás után is a nullázástól számít', (await restarted.loadManualReset()) === done.at && restarted.seasonSince() === done.at);
      await env.advance(1000);
      const after = await m.recordDuel({ winner: B, loser: A, weapon: 'ak47', eventKey: 'kn-uj' });
      check('kézi nullázás után az első párbaj 0-ról számol, és látszik a profilon', after.status === 'recorded' && after.winnerElo === after.change
        && after.loserElo === 0 && (await m.getRecentDuels(ID.bela, 5)).length === 1, JSON.stringify(after));
    }

    // /admin arena verseny-felhivas és elo-nullazas kamu interakcióval (a tulajdonos, 2026-12-05: „Készíts egy parancsot …
    // a config szobába letesztelgetem … ha minden okés, a bejelentések csatornába is elküldöm”).
    {
      const { MessageFlags, PermissionFlagsBits } = require('discord.js');
      const ui = require(src('admin/ui.js'));
      const arenaTools = require(src('admin/arenaTools.js'));
      const launch = require(src('services/arenaLaunchAnnouncement.js'));
      const adminCommand = require(src('commands/admin.js'));
      const g5 = `${guildId}-nyitas`;
      const r5 = new ArenaRatings({ guildId: g5, seasonStart: String(Date.now() - 120_000), backup: async () => {} });
      await r5.ensureSeason();
      for (let i = 0; i < 11; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await r5.recordDuel({ winner: A, loser: B, weapon: 'ak47', eventKey: `ny-${i}` });
      }
      const sent = [];
      const channel = { id: '1112092321673121792', isTextBased: () => true, send: async (payload) => { sent.push(payload); return { url: 'https://discord.com/channels/x/y/z' }; } };
      const fakeInteraction = ({ ch = null, ping = null, member = 'admin' } = {}) => {
        const replies = [];
        const it = {
          guildId: g5,
          guild: { id: g5, members: { cache: new Map() } },
          user: { id: 'u-admin' },
          member: { permissions: { has: (flag) => member === 'admin' && flag === PermissionFlagsBits.Administrator }, roles: { cache: new Map() } },
          client: { arenaRatings: r5, arenaServer: { displayAddress: '136.243.151.176:60500', pageUrl: 'https://cs2hun.hu/1v1', connectUrl: 'https://cs2hun.hu/1v1#csatlakozas', leaderboardUrl: 'https://cs2hun.hu/1v1-toplista' } },
          options: { getChannel: () => ch, getBoolean: (name) => (name === 'ping' ? ping : null) },
          replied: false,
          deferred: false,
          replies,
          async reply(payload) { this.replied = true; replies.push(payload); },
          async editReply(payload) { replies.push(payload); },
          async followUp(payload) { replies.push(payload); },
          async update(payload) { replies.push(payload); },
          async deferUpdate() { this.deferred = true; },
        };
        return it;
      };
      const flat = (payload) => JSON.stringify(payload.components.map((c) => (c.toJSON ? c.toJSON() : c)));

      const built = launch.buildAnnouncement({ arenaServer: fakeInteraction().client.arenaServer });
      const json = flat(built);
      check('verseny-felhívás: a kártya a bannerrel, a három nyereménnyel, a határidővel és a connect-paranccsal',
        built.files.length === 1 && built.files[0].name === 'arena-verseny.png' && json.includes('attachment://arena-verseny.png')
        && json.includes('Paracord Knife | Marble Fade') && json.includes('Specialist Gloves | Marble Fade') && json.includes('M4A4 | Temukau') && !json.includes('AWP')
        && json.includes(`<t:${Math.floor(Date.parse('2026-12-26T23:59:00+01:00') / 1000)}:R>`) && json.includes('december 26., szombat 23:59 (magyar idő)') && json.includes('connect 136.243.151.176:60500')
        && json.includes('HO HO HO, elkészült a saját CS2 1V1 ARÉNÁNK!') && json.includes('1V1 ARÉNA VERSENY') && !json.includes('Téli pályák') && !json.includes('Megnyitott a') && !json.includes('@everyone') && built.allowedMentions.parse.length === 0);
      const pinged = launch.buildAnnouncement({ ping: true });
      check('verseny-felhívás pinggel: @everyone a kártya elején, és engedi a pinget; cím nélkül is működik (alap linkek)',
        flat(pinged).includes('"content":"@everyone"') && pinged.allowedMentions.parse.includes('everyone') && !flat(pinged).includes('connect ')
        && flat(pinged).includes('https://cs2hun.hu/1v1-toplista'));
      const totalText = JSON.parse(json).flatMap((c) => c.components ?? []).filter((c) => c.type === 10).reduce((n, c) => n + c.content.length, 0);
      check('verseny-felhívás: belefér a Components V2 4000 karakteres szöveghatárába', totalText < 4000, String(totalText));
      const commandJson = adminCommand.data.toJSON();
      const arenaGroup = commandJson.options.find((o) => o.name === 'arena');
      check('/admin arena: a parancs felépíthető, benne a verseny-felhivas és az elo-nullazas',
        arenaGroup && arenaGroup.options.map((o) => o.name).join(',') === 'verseny-felhivas,elo-nullazas' && commandJson.options.length <= 25);

      const preview = fakeInteraction();
      await arenaTools.handlers['arena verseny-felhivas'](preview, ui.createResponder(preview));
      check('verseny-felhivas csatorna nélkül: csak a kiadó látja (ephemeral), senkit nem pingel, és figyelmeztet a nem nullázott toplistára',
        sent.length === 0 && preview.replies.some((p) => (p.flags & MessageFlags.Ephemeral) && p.files?.length === 1)
        && JSON.stringify(preview.replies.at(-1)).includes('elo-nullazas'));
      const toConfig = fakeInteraction({ ch: channel });
      await arenaTools.handlers['arena verseny-felhivas'](toConfig, ui.createResponder(toConfig));
      check('verseny-felhivas a config szobába ping nélkül', sent.length === 1 && sent[0].allowedMentions.parse.length === 0 && !flat(sent[0]).includes('@everyone'));
      let refused = '';
      const noChannelPing = fakeInteraction({ ping: true });
      await arenaTools.handlers['arena verseny-felhivas'](noChannelPing, ui.createResponder(noChannelPing)).catch((e) => { refused = e.message; });
      check('ping csatorna nélkül: nem küld semmit, hibaüzenettel', refused.includes('csatornát') && sent.length === 1);
      const live = fakeInteraction({ ch: channel, ping: true });
      await arenaTools.handlers['arena verseny-felhivas'](live, ui.createResponder(live));
      check('verseny-felhivas pinggel: @everyone-nal megy ki', sent.length === 2 && sent[1].allowedMentions.parse.includes('everyone'));

      const ask = fakeInteraction();
      await arenaTools.handlers['arena elo-nullazas'](ask, ui.createResponder(ask));
      const askJson = JSON.stringify(ask.replies.at(-1));
      const token = (askJson.match(/admin:ar:([0-9a-f]+):yes/) ?? [])[1];
      const stillThere = await raw().get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g5, ID.anna);
      check('elo-nullazas: előbb megerősítést kér a számokkal, és még nem nulláz', token && askJson.includes('toplistán: 2') && Number(stillThere.elo) > 0, askJson.slice(0, 300));
      const stranger = fakeInteraction();
      stranger.user = { id: 'u-masik' };
      stranger.customId = `admin:ar:${token}:yes`;
      await arenaTools.handleComponent(stranger);
      const cancel = fakeInteraction();
      cancel.customId = `admin:ar:${token}:no`;
      await arenaTools.handleComponent(cancel);
      const afterCancel = await raw().get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g5, ID.anna);
      check('elo-nullazas: más nem erősítheti meg, a Mégse nem nulláz', JSON.stringify(stranger.replies).includes('nem te kérted')
        && JSON.stringify(cancel.replies).includes('Megszakítva') && Number(afterCancel.elo) > 0);
      const ask2 = fakeInteraction();
      await arenaTools.handlers['arena elo-nullazas'](ask2, ui.createResponder(ask2));
      const token2 = (JSON.stringify(ask2.replies.at(-1)).match(/admin:ar:([0-9a-f]+):yes/) ?? [])[1];
      const yes = fakeInteraction();
      yes.customId = `admin:ar:${token2}:yes`;
      await arenaTools.handleComponent(yes);
      const rows5 = await raw().all('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ?', g5);
      check('elo-nullazas megerősítve: mindenki 0 ELO, 0–0, és a kártya kiírja', rows5.length === 2
        && rows5.every((r) => Number(r.elo) === 0 && Number(r.wins) === 0 && Number(r.losses) === 0)
        && JSON.stringify(yes.replies.at(-1)).includes('nullázva'));
      const again = fakeInteraction();
      again.customId = `admin:ar:${token2}:yes`;
      await arenaTools.handleComponent(again);
      check('elo-nullazas: ugyanaz a gomb másodszor már lejárt', JSON.stringify(again.replies).includes('lejárt'));
      const after5 = fakeInteraction();
      await arenaTools.handlers['arena verseny-felhivas'](after5, ui.createResponder(after5));
      check('nullázás után a felhívás-előnézet már nem figyelmeztet', !JSON.stringify(after5.replies.at(-1)).includes('elo-nullazas'));
    }

    // A nyitási nullázás a bot indulásakor, egyszer (services/arenaLaunchReset.js; a tulajdonos, 2026-12-05: „mindenkinek
    // nullázd az ELO-ját a toplistában mindenhol”), utána azonnali frissítés (állapotkártya, weboldal, profilok).
    {
      const { runLaunchResetOnce } = require(src('services/arenaLaunchReset.js'));
      const g6 = `${guildId}-nyitasi-nullazas`;
      const r6 = new ArenaRatings({ guildId: g6, seasonStart: String(Date.now() - 120_000), backup: async () => {} });
      await r6.ensureSeason();
      for (let i = 0; i < 11; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await r6.recordDuel({ winner: A, loser: B, weapon: 'ak47', eventKey: `nyn-${i}` });
      }
      const calls = [];
      const fakeClient = {
        arenaRatings: r6,
        arenaServer: { refreshTopThree: async () => calls.push('top'), updateCard: async ({ force }) => calls.push(`card:${force}`) },
        websiteSync: { runOnce: async () => calls.push('web') },
        arenaWebsite: { profilesOnce: async () => { calls.push('profiles'); throw new Error('próba: a weboldal nem elérhető'); } },
      };
      await env.advance(1000);
      const first = await runLaunchResetOnce(fakeClient);
      const rows6 = await raw().all('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ?', g6);
      check('nyitási nullázás: indításkor mindenki 0 ELO, 0–0, és rögtön frissül a kártya, a weboldal és a profilok (hiba esetén is végigmegy)',
        first.status === 'reset' && first.result.ranked === 2 && rows6.every((r) => Number(r.elo) === 0 && Number(r.wins) === 0 && Number(r.losses) === 0)
        && calls.join(',') === 'top,card:true,web,profiles' && (await r6.getLeaderboard(10)).length === 0 && (await r6.getLatestDuels(8)).length === 0,
        JSON.stringify({ first, calls }));
      await env.advance(1000);
      await r6.recordDuel({ winner: B, loser: A, weapon: 'ak47', eventKey: 'nyn-uj' });
      const restarted6 = new ArenaRatings({ guildId: g6, seasonStart: String(Date.now() - 120_000), backup: async () => {} });
      const second = await runLaunchResetOnce({ ...fakeClient, arenaRatings: restarted6 });
      const bela6 = await raw().get('SELECT elo, wins FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g6, ID.bela);
      check('nyitási nullázás: a következő újraindításkor már nem fut le (a nyitás utáni párbaj megmarad)',
        second.status === 'already-done' && Number(bela6.wins) === 1 && Number(bela6.elo) > 0, JSON.stringify({ second, bela6 }));
      const g7 = `${guildId}-kezi-utan`;
      const r7 = new ArenaRatings({ guildId: g7, seasonStart: String(Date.now() - 120_000), backup: async () => {} });
      await r7.ensureSeason();
      await r7.recordDuel({ winner: A, loser: B, weapon: 'ak47', eventKey: 'ku-1' });
      await r7.resetAllRatings({ reason: 'próba: kézi' });
      await env.advance(1000);
      await r7.recordDuel({ winner: A, loser: B, weapon: 'ak47', eventKey: 'ku-2' });
      const fresh7 = new ArenaRatings({ guildId: g7, seasonStart: String(Date.now() - 120_000), backup: async () => {} });
      const skipped = await runLaunchResetOnce({ arenaRatings: fresh7 });
      const anna7 = await raw().get('SELECT wins FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g7, ID.anna);
      check('nyitási nullázás: ha az /admin paranccsal már nulláztak, nem nulláz még egyszer', skipped.status === 'skipped-manual' && Number(anna7.wins) === 1,
        JSON.stringify({ skipped, anna7 }));
    }

  });

  finish();
})();
