// A közösségi 1v1 szerver ELO-rendszerének próbája kamu adatokkal: kamu CS2-naplósorok, a valódi értelmező
// (src/services/arenaLog.js), a valódi ELO-számítás memóriás adatbázison (src/services/arenaRatings.js), a napló-fogadó
// valódi HTTP-kérésekkel a gépen (src/services/arenaLogReceiver.js), az állapotkártya top 3-a,
// a weboldalnak küldött toplista, a régi párbajok törlése (90 nap) és a győzelmi sorozat (heti királyokkal). A data/ mappába
// nem ír.
//
//   node scripts/arena-test/elo.js
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { Collection } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

// A weboldal egy aréna-oldala. Amíg az aréna fejlesztés alatt van (data-arena-off), az eredeti oldal, amely vissza fog kerülni
// (website/arena-eredeti/): így a táblázatai addig sem maradnak le a valódi számoktól. Lásd website/README.md.
const WEBSITE_DIR = path.join(__dirname, '..', '..', 'website');
function arenaPageHtml(file) {
  const live = fs.readFileSync(path.join(WEBSITE_DIR, 'public', file), 'utf8');
  return live.includes('data-arena-off') ? fs.readFileSync(path.join(WEBSITE_DIR, 'arena-eredeti', file), 'utf8') : live;
}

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
  const { ArenaRatings, duelDelta } = require(src('services/arenaRatings.js'));
  const arenaSkill = require(src('services/arenaSkill.js'));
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
    // Biztonsági átvizsgálás (2026-12-23): a játékos által írt szöveg nem lehet esemény; mindig a sor első jelölése számít.
    const line = kill(players.anna(), players.bela()).slice(stamp().length);
    for (const say of ['say', 'say_team']) {
      const said = parseLogLine(`${stamp()}${players.cili()} ${say} "${line.slice(1)}`);
      check(`chat-sor (${say}) sosem ölés, akármit ír bele a játékos`, said === null, JSON.stringify(said));
    }
    const odd = parseLogLine(kill(P('x<1><[U:1:7]><CT>', 2, '[U:1:1001]', 'CT'), players.bela()));
    check('jelölésre hasonlító név: a valódi azonosító számít', odd?.attacker.steamId64 === ID.anna && odd.victim.steamId64 === ID.bela, JSON.stringify(odd));
    const longLine = `${stamp()}"${'<1><BOT><'.repeat(100)}`;
    const startedAt = process.hrtime.bigint();
    for (let i = 0; i < 200; i += 1) parseLogLine(longLine);
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    check('rosszindulatú, hosszú sor sem lassítja a feldolgozást (200 sor < 200 ms)', ms < 200, `${ms} ms`);
    check('Steam-azonosító átváltás', toSteamId64('[U:1:1]') === '76561197960265729' && toSteamId64('STEAM_0:0:1') === '76561197960265730' && toSteamId64('BOT') === null);
  });

  // ELO 3 (2026-12-08, a tulajdonos kérése; src/services/arenaSkill.js): rejtett tudásérték (Glicko-2) és a látható ELO.
  await section('E2 ELO 3: a tudásérték és a látható ELO (arenaSkill.js)', async () => {
    const now = Date.now();
    const settled = (elo, skill = elo) => ({ elo, skill, skillRd: arenaSkill.RD_MIN, skillVol: arenaSkill.VOL_START, skillAt: now, duels: 500 });
    const fresh = () => ({ elo: 0, duels: 0 });
    const points = (winner, loser, headshotBonus = false) => arenaSkill.duelPoints({ winner, loser, headshotBonus, now });
    const even = points(settled(1000), settled(1000));
    // ELO 4 (2026-12-15): a pontok tizedesre pontosak (eddig egészre kerekítve: +8 / −8).
    check('ismert játékosok, egyenlő erő: +7,6 / −7,6 (amennyit az egyik kap, annyit veszít a másik)', even.gain === 7.6 && even.loss === 7.6 && even.bonus === 0,
      JSON.stringify(even));
    const hs = points(settled(1000), settled(1000), true);
    check('fejlövés: a győztes +8,6, a vesztes −8,6 (a +1 a vesztestől jön, nem a semmiből)', hs.gain === 8.6 && hs.loss === 8.6 && hs.bonus === 1, JSON.stringify(hs));
    const table = [0, 100, 200, 300, 400].map((gap) => [points(settled(600 + gap), settled(600)), points(settled(600), settled(600 + gap))]);
    check('az ellenfél erőssége számít: az esélyes győzelme kevesebbet ér, a veresége többet visz (0–400 különbség: +7,6/−7,6, +5,5/−9,7, +3,7/−11,6, +2,4/−12, +1,4/−12,1; ELO 4: tizedesre, a 400-as különbség is számít)',
      table.map(([w, l]) => `+${w.gain}/-${l.loss}`).join(' ') === '+7.6/-7.6 +5.5/-9.7 +3.7/-11.6 +2.4/-12 +1.4/-12.1'
      && table.every(([w, l]) => w.gain === w.loss && l.gain === l.loss) && table.map(([w]) => w.far).join(',') === 'false,false,false,false,true',
      table.map(([w, l]) => `+${w.gain}/-${l.loss}`).join(' '));
    const vetBeatsNew = points(settled(1000), fresh());
    const newBeatsVet = points(fresh(), settled(1000));
    check('egy teljesen új játékos elleni eredmény a rutinosnak alig számít (győzelem +0,1, vereség −0,6), az újnak többet (+20: 12 lépés + 8 felzárkózás; 2026-12-09 előtt +80); az új kalibrálódik',
      vetBeatsNew.gain === 0.1 && vetBeatsNew.loss === 0 && newBeatsVet.loss === 0.6 && newBeatsVet.gain === 20
      && vetBeatsNew.loserCalibrating && !vetBeatsNew.winnerCalibrating && newBeatsVet.winnerCalibrating, JSON.stringify([vetBeatsNew, newBeatsVet]));
    check('az új játékos tudásértéke nagyot mozdul (500-ról ±), a rutinosé alig', Math.abs(newBeatsVet.winnerSkill.skill - 500) > 300
      && Math.abs(newBeatsVet.loserSkill.skill - 1000) < 1 && Math.abs(vetBeatsNew.loserSkill.skill - 500) > 20, JSON.stringify(newBeatsVet));
    const twoNew = points(fresh(), fresh(), true);
    check('két új játékos: a győztes +12 (legfeljebb ennyit lép a tudásértékkel; felzárkózás nincs, mert az ellenfél ismeretlen), a vesztes 0 alá nem eshet',
      twoNew.gain === 12 && twoNew.loss === 0 && twoNew.bonus === 0, JSON.stringify(twoNew));
    check('a 0-s padló: a vesztes legfeljebb annyit veszít, amennyije van', points(settled(3), settled(3)).loss === 3);
    const behind = points(settled(300, 700), settled(700));
    const behindLoss = points(settled(700), settled(300, 700));
    check('felzárkózás: aki a tudásértéke alatt áll, győzelemért többet kap (legfeljebb +8-cal), vereségért kevesebbet veszít',
      behind.gain > 8 && behind.gain <= 8 + 8 && behindLoss.loss === 0, JSON.stringify([behind, behindLoss]));
    const above = points(settled(700), settled(900, 700));
    check('aki a tudásértéke fölött áll, vereségért többet veszít (legfeljebb 10-zel)', above.loss > 8 && above.loss <= 8 + 10, JSON.stringify(above));

    // A meglévő játékosok átállása: a tudásérték a mostani ELO-ból, a bizonytalanság a párbajok számából (senki ELO-ja nem változik).
    const veteran = arenaSkill.initialSkill({ elo: 908, duels: 597 });
    const newish = arenaSkill.initialSkill({ elo: 210, duels: 12 });
    check('átállás: a tudásérték a mostani ELO, a sokat játszott biztos (52), a keveset játszott bizonytalan; az új játékos 500, 300',
      veteran.skill === 908 && veteran.rd === arenaSkill.RD_MIN && newish.skill === 210 && newish.rd > 200
      && JSON.stringify(arenaSkill.initialSkill({ elo: 0, duels: 0 })) === JSON.stringify({ skill: 500, rd: 300, vol: arenaSkill.VOL_START, at: null }),
      JSON.stringify([veteran, newish]));
    check('tétlenség: a bizonytalanság nő (52-ről 30 nap alatt ~75-re, egy év alatt ~198-ra, legfeljebb 350)',
      Math.abs(arenaSkill.currentRd(52, now - 30 * 86_400_000, now) - 75) < 2 && Math.abs(arenaSkill.currentRd(52, now - 365 * 86_400_000, now) - 198) < 2
      && arenaSkill.currentRd(52, now - 3650 * 86_400_000, now) === 350
      && arenaSkill.currentRd(52, now, now) === 52);
    check('farmolás elleni szabály: 10 korábbi párbajból 8 győzelem egyoldalú (bármelyik félé: 2 is), 7 nem, 9 párbaj még nem',
      arenaSkill.oneSided(10, 8) && arenaSkill.oneSided(10, 2) && !arenaSkill.oneSided(10, 7) && !arenaSkill.oneSided(10, 3)
      && !arenaSkill.oneSided(9, 9) && arenaSkill.oneSided(40, 32));
    const none = { duels: 0, wins: 0, rated: 0, ratedWins: 0 };
    const side = (duels, wins, rated, ratedWins) => ({ duels, wins, rated, ratedWins });
    check('a pontot érőkből is: 24 órán belül 20-ból 17, 7 napon belül 40-ből 34 (bármelyik félé); alatta számít',
      arenaSkill.pairUnrated({ day: side(27, 17, 20, 17), week: none }) && arenaSkill.pairUnrated({ day: side(27, 10, 20, 3), week: none })
      && !arenaSkill.pairUnrated({ day: side(27, 16, 20, 16), week: none }) && !arenaSkill.pairUnrated({ day: side(24, 17, 19, 17), week: none })
      && arenaSkill.pairUnrated({ day: none, week: side(50, 34, 40, 34) }) && !arenaSkill.pairUnrated({ day: none, week: side(50, 34, 39, 34) })
      && arenaSkill.pairUnrated({ day: side(10, 8, 10, 8), week: none }) && !arenaSkill.pairUnrated({ day: none, week: none }));
    const settledPair = { winner: settled(700), loser: settled(700), now };
    check('felzárkózás egy ellenfél ellen csak az első 30 számított párbajban (60 nap; 2026-12-09 előtt 10): utána csak a tudásérték lépése',
      points(settled(300, 700), settled(700)).gain > 8 && arenaSkill.duelPoints({ ...settledPair, winner: settled(300, 700), pairRated: 29 }).gain > 8
      && arenaSkill.duelPoints({ ...settledPair, winner: settled(300, 700), pairRated: 30 }).gain === 7.6
      && arenaSkill.duelPoints({ ...settledPair, pairRated: 50 }).gain === 7.6);
    // A naplósorok visszaszámolása: az 5–8 a tárolt értékekből, a régiek a régi szabállyal.
    check('naplósor: ELO 2 és 3 (5–8) a tárolt nyereményből és veszteségből; a régiek (1–4) változatlanul',
      JSON.stringify(duelDelta({ rated: 8, eloChange: 9, loserChange: 9 })) === '{"gain":8,"loss":9,"bonus":1}'
      && JSON.stringify(duelDelta({ rated: 7, eloChange: 8, loserChange: 3 })) === '{"gain":8,"loss":3,"bonus":0}'
      && JSON.stringify(duelDelta({ rated: 6, eloChange: 12, loserChange: 9 })) === '{"gain":11,"loss":9,"bonus":1}'
      && JSON.stringify(duelDelta({ rated: 5, eloChange: 8, loserChange: 3 })) === '{"gain":8,"loss":3,"bonus":0}'
      && JSON.stringify(duelDelta({ rated: 2, eloChange: 8, loserElo: 500 })) === '{"gain":8,"loss":8,"bonus":1}'
      && JSON.stringify(duelDelta({ rated: 3, eloChange: 8, winnerElo: 100, loserElo: 100 })) === '{"gain":12,"loss":4,"bonus":0}'
      && JSON.stringify(duelDelta({ rated: 0, eloChange: 0, loserChange: 0 })) === '{"gain":0,"loss":0,"bonus":0}');

    // Az új, erős játékos esete (a panasz: „egy most érkezett FACEIT 10-es 15-ször megöli a top 1-et: −200”; az ELO 2-ben
    // még ~−120). Most a top 1 alig veszít, az új játékos tudásértéke és ELO-ja gyorsan felér.
    let top = settled(1000);
    let smurf = fresh();
    for (let i = 0; i < 15; i += 1) {
      const p = points(smurf, top);
      smurf = { elo: smurf.elo + p.gain, skill: p.winnerSkill.skill, skillRd: p.winnerSkill.rd, skillVol: p.winnerSkill.vol, skillAt: now, duels: i + 1 };
      top = { ...top, elo: top.elo - p.loss, skill: p.loserSkill.skill, skillRd: p.loserSkill.rd, skillVol: p.loserSkill.vol };
    }
    // 2026-12-09 óta (a tulajdonos döntése: „Google” 11 perc alatt top 1 lett) a látható ELO lassabban jön fel: 15 győzelem
    // után 250–400 között, a tudásérték (a párosítás) ugyanúgy rögtön felér.
    check('az új, erős játékos 15-ször legyőzi a top 1-et: a top 1 legfeljebb 40-et veszít (ELO 2: ~120), az új 250–400 közé ér, a tudásértéke 1000 fölé',
      1000 - top.elo <= 40 && smurf.elo >= 250 && smurf.elo <= 400 && smurf.skill > 1000, `top −${1000 - top.elo}, új: ${smurf.elo} (tudás ${Math.round(smurf.skill)})`);
    // Kezdő (a valódi szintje ~150): az első 20 párbajában 1-et nyer 4-ből egy 300-as ellen; a tudásértéke gyorsan lemegy,
    // így a párosítás a hozzá illőket hozza, az ELO-ja pedig a szintje körül marad (nem ugrik fel).
    let beginner = fresh();
    for (let i = 0; i < 20; i += 1) {
      const opp = settled(300);
      const won = i % 4 === 0;
      const p = won ? points(beginner, opp) : points(opp, beginner);
      const mine = won ? p.winnerSkill : p.loserSkill;
      beginner = { elo: beginner.elo + (won ? p.gain : -p.loss), skill: mine.skill, skillRd: mine.rd, skillVol: mine.vol, skillAt: now, duels: i + 1 };
    }
    check('kezdő: 20 párbaj után a tudásértéke 300 alatt (a párosítás a hozzá illőket hozza), az ELO-ja 200 alatt',
      beginner.skill < 300 && beginner.elo < 200, `ELO ${beginner.elo}, tudás ${Math.round(beginner.skill)}`);
  });

  // A próbák nagy része a beállított párkorláttal (10) fut; az alapértelmezést (0 = nincs korlát) az E4b nézi.
  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 10, minDuels: 10 });
  const ingest = new ArenaLogIngest({ ratings });
  const playerRow = (id) => raw().get('SELECT elo, elo_frac, wins, losses, name FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', guildId, id);
  // A látható ELO a tört résszel (ELO 4: elo + elo_frac), tizedre kerekítve.
  const exactElo = (row) => Math.round((Number(row?.elo ?? 0) + Number(row?.elo_frac ?? 0)) * 10) / 10;
  const duelCount = async () => Number((await raw().get('SELECT COUNT(*) AS n FROM arena_duels'))?.n ?? 0);
  // Egy játékos adott ELO-val (a 0 feletti, padló nélküli számoláshoz; 2026-12-01 óta mindenki 0-ról indul). duels: a
  // szezonban már lejátszott párbajai; settled (alapból igen): ismert játékos, a tudásértéke az ELO-ja, biztos (ELO 3);
  // settled: false esetén nincs még tudásértéke (az első párbajnál az ELO-ból és a párbajok számából indul).
  const SETTLED = 40;
  const seedPlayer = (id, elo, name = null, g = guildId, duels = 0, { settled = true } = {}) => raw().run(
    `INSERT INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at, skill, skill_rd,
       skill_vol, skill_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    g, id, name, elo, elo, Math.floor(duels / 2), duels - Math.floor(duels / 2), Date.now(), Date.now(),
    settled ? elo : null, settled ? arenaSkill.RD_MIN : null, settled ? arenaSkill.VOL_START : null, settled ? Date.now() : null,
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
    // Fejlövéses győzelem két új játékos között (ELO 3): a győztes a tudásértékével lép (legfeljebb 20), felzárkózás nincs
    // (az ellenfél ismeretlen); a fejlövés +1-ét a vesztes adná, de 0 alá nem eshet, így nincs bónusz.
    check('két új játékos: a győztes +12, a vesztes 0 marad (0 alá nem eshet)', Number(anna?.elo) === 12 && Number(bela?.elo) === 0, JSON.stringify([anna, bela]));
    const firstRow = await raw().get(`SELECT rated, elo_change AS eloChange, loser_change AS loserChange, skill_check.skill AS skill
      FROM arena_duels, (SELECT skill FROM arena_players WHERE steam_id64 = '${ID.anna}') skill_check`);
    check('a naplóban: ELO 4 (rated = 20), az elo_change a teljes nyeremény tized pontokban (120 = 12), a loser_change a valódi veszteség (0); a tudásérték eltárolva',
      Number(firstRow?.rated) === 20 && Number(firstRow?.eloChange) === 120 && Number(firstRow?.loserChange) === 0 && Number(firstRow?.skill) > 600,
      JSON.stringify(firstRow));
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
    check('a pontok összege nem változik (2000, a tört résszel)', exactElo(anna) + exactElo(bela) === 2000, `${exactElo(anna)} + ${exactElo(bela)}`);
    const beforeAnna = Number(anna.elo);
    await env.advance(24 * 60 * 60 * 1000 + 1000);
    const next = await ingest.ingestText([world('Round_Start'), kill(players.anna(), players.bela())].join('\n'));
    check('24 óra múlva újra számít', next[0]?.rated === true && Number((await playerRow(ID.anna)).elo) > beforeAnna, JSON.stringify(next));
    const other = await ingest.ingestText(kill(players.anna(), players.dani()));
    // Dani új játékos: Anna (1000) ellen a nagy különbség miatt nem számíthat ('gap', 2026-12-09), de a párkorlát nem fogja.
    check('más ellenféllel közben a párkorlát nem fogja', other[0]?.status === 'recorded' && other[0]?.unratedReason !== 'pair-limit', JSON.stringify(other));
  });

  await section('E2b rangok és rangvédelem (2026-12-15: a felső hat határ lejjebb, Global Elite 1000-től; 25 pont védelem)', async () => {
    const { protectedTierIndex, naturalTierIndex, tierOf, TIER_LIMITS } = require(src('services/arenaTiers.js'));
    const steps = TIER_LIMITS.map((limit, i) => limit - (i > 0 ? TIER_LIMITS[i - 1] : 0));
    check('17 határ: Silverben 40, Gold Novában 70, MG I–II 90, onnan felfelé szűkülve 80, 70, 60, 50, 40, 40 (Global Elite 1000-től)',
      TIER_LIMITS.length === 17 && JSON.stringify(steps) === JSON.stringify([40, 40, 40, 40, 40, 70, 70, 70, 70, 90, 90, 80, 70, 60, 50, 40, 40])
      && tierOf(200).name === 'Silver Elite Master' && tierOf(269).name === 'Silver Elite Master' && tierOf(270).name === 'Gold Nova I'
      && tierOf(1000).name === 'Global Elite' && tierOf(999).name === 'Supreme Master First Class' && tierOf(960).name === 'Supreme Master First Class'
      && tierOf(940).name === 'Legendary Eagle Master' && tierOf(870).name === 'Legendary Eagle' && tierOf(869).name === 'Distinguished Master Guardian'
      && tierOf(39).name === 'Silver I' && tierOf(40).name === 'Silver II', JSON.stringify(TIER_LIMITS));
    // 2026-12-05 és 12-15 között: [40 … 750, 840, 950, 1060, 1190, 1340]. Az új határok egyike sem magasabb a réginél: senki
    // sem esik vissza egy rangot sem, csak feljebb léphet.
    const previousLimits = [40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 750, 840, 950, 1060, 1190, 1340];
    check('egyik határ sem magasabb a 2026-12-15 előttinél (senki sem esik vissza)', TIER_LIMITS.every((limit, i) => limit <= previousLimits[i])
      && Array.from({ length: 1500 }, (_, elo) => elo).every((elo) => naturalTierIndex(elo) >= previousLimits.filter((limit) => elo >= limit).length));
    const site = fs.readFileSync(path.join(__dirname, '..', '..', 'website', 'public', 'site.js'), 'utf8');
    const arenaJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'game-server', 'configs', 'arena.json'), 'utf8'));
    const plugin = fs.readFileSync(path.join(__dirname, '..', '..', 'game-server', 'plugin', 'CS2HUN', 'CS2HUN.cs'), 'utf8');
    check('a weboldal, a játékszerver beállítása és a plugin alapértéke ugyanezek a határok',
      site.includes(`const TIER_LIMITS = [${TIER_LIMITS.join(', ')}];`) && JSON.stringify(arenaJson.SkillGroupElo) === JSON.stringify(TIER_LIMITS)
      && plugin.includes(`${TIER_LIMITS.join(', ')},`));
    // A weboldal rangtáblái (az /1v1 „Mind a 18 rang” listája és csoportsávja, az /1v1-elo rangjai) ugyanezekkel a határokkal
    // (2026-12-16: a #418 után az /1v1 táblázata még a régi határokat mutatta).
    const expectedRanges = TIER_LIMITS.map((limit, i) => `${i === 0 ? 0 : TIER_LIMITS[i - 1]}–${limit - 1}`)
      .concat(`${TIER_LIMITS[TIER_LIMITS.length - 1]}-tól`);
    const groupEnds = [5, 9, 13, 15, 16];
    const expectedGroups = [`0–${TIER_LIMITS[groupEnds[0]] - 1}`]
      .concat(groupEnds.slice(1).map((end, i) => `${TIER_LIMITS[groupEnds[i]]}–${TIER_LIMITS[end] - 1}`))
      .concat(`${TIER_LIMITS[16]}-tól`);
    const fixSuffix = (text) => text.replace(/-t[óő]l$/, '-tól');
    for (const file of ['1v1.html', '1v1-elo.html']) {
      const html = arenaPageHtml(file);
      const ranks = (html.match(/<ol class="ranks">([\s\S]*?)<\/ol>/) || [])[1] || '';
      const ranges = [...ranks.matchAll(/<em>([^<]*)<\/em>/g)].map((m) => fixSuffix(m[1].replace(' · kezdés', '')));
      check(`${file}: a 18 rang ELO-határa ugyanaz, mint a szerveren`, JSON.stringify(ranges) === JSON.stringify(expectedRanges), JSON.stringify(ranges));
      // A lépcső (2026-12-21): 18 fok, a rangcsoport színével.
      const steps = [...html.matchAll(/<i class="stairs__s tier--(\w+)"><\/i>/g)].map((m) => m[1]);
      const expectedSteps = ['silver', 'gold', 'mg', 'eagle', 'smfc', 'ge'].flatMap((tone, i, tones) => {
        const end = i === tones.length - 1 ? TIER_LIMITS.length : groupEnds[i];
        return new Array(end - (i === 0 ? -1 : groupEnds[i - 1])).fill(tone);
      });
      check(`${file}: a lépcső 18 foka a rangcsoportok színével`, JSON.stringify(steps) === JSON.stringify(expectedSteps), JSON.stringify(steps));
      if (file !== '1v1.html') continue;
      // A csoportok határai csak az /1v1 lépcsője alatt vannak kiírva; az első „270 alatt”.
      const groups = (html.match(/<ol class="stairs__groups">([\s\S]*?)<\/ol>/) || [])[1] || '';
      const groupRanges = [...groups.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => fixSuffix(m[1]));
      if (groupRanges[0] === `${TIER_LIMITS[groupEnds[0]]} alatt`) groupRanges[0] = expectedGroups[0];
      check(`${file}: a rangcsoportok sávjai is`, JSON.stringify(groupRanges) === JSON.stringify(expectedGroups), JSON.stringify(groupRanges));
    }
    check('feljebb lépni azonnal lehet', protectedTierIndex(270, 5) === 6 && protectedTierIndex(740, 3) === 12 && protectedTierIndex(1000, 13) === 17);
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
      up?.winnerElo === 202 && up.points === 7.6 && up.lossPoints === 7.6 && up.gain === 7 && up.loss === 8 && up.chance === 0.5
      && up.winnerTierBefore === 4 && up.winnerTier === 5, JSON.stringify(up));
    check('rang marad: az előző és az új rang ugyanaz', same?.winnerTierBefore === 5 && same.winnerTier === 5, JSON.stringify(same));
    await raw().run('DELETE FROM arena_duels');
    await raw().run('DELETE FROM arena_players');
  });

  // 2026-12-05 – 12-07: rangszorzó a pontokra (Silverben 1,5 / 0,5, Gold Novában 1,25 / 0,75). Az ELO 2-ben már nincs (a
  // győztes többet kapott, mint amennyit a vesztes veszített: az aktivitás vitt fel), de a 3-as és 4-es naplósorok
  // visszaszámolásához megmaradt.
  await section('E2c a régi rangszorzó (a 3-as és 4-es naplósorokhoz), és az aktivitás nem visz fel', async () => {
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

    // A panasz: „a top 1 az aktivitáson múlik”. ELO 3: egy 50%-os játékos (mindig egy 500-as, ismert ellenféllel) az
    // ellenfele szintjén áll meg, és 400 párbaj után sincs feljebb, mint 200 után; a 70%-os jóval feljebb (~650).
    const climbTo = async (winEvery, total, tag) => {
      await raw().run('DELETE FROM arena_duels');
      await raw().run('DELETE FROM arena_players');
      const climb = new ArenaRatings({ guildId });
      let anna = { elo: 0 };
      const seen = {};
      for (let duels = 0; duels < total; duels += 1) {
        const annaWins = winEvery(duels);
        const [w, l] = annaWins ? [ID.anna, ID.dani] : [ID.dani, ID.anna];
        // Dani mindig 500-as, ismert játékos (a tudásértéke és az ELO-ja is 500).
        // eslint-disable-next-line no-await-in-loop
        if (duels === 0) await seedPlayer(ID.dani, 500, 'Dani', guildId, SETTLED);
        // eslint-disable-next-line no-await-in-loop
        await raw().run('UPDATE arena_players SET elo = 500, skill = 500, skill_rd = 52 WHERE guild_id = ? AND steam_id64 = ?', guildId, ID.dani);
        // A pár 24 órán belüli sorozata itt nem érdekes (a farmolás elleni szabály külön próba): a régi sorok kimennek.
        // eslint-disable-next-line no-await-in-loop
        await raw().run('DELETE FROM arena_duels');
        // eslint-disable-next-line no-await-in-loop
        await climb.recordDuel({ winner: { steamId64: w, name: 'W' }, loser: { steamId64: l, name: 'L' }, weapon: 'ak47', eventKey: `${tag}-${duels}` });
        // eslint-disable-next-line no-await-in-loop
        anna = await climb.getPlayer(ID.anna);
        if (duels + 1 === 200 || duels + 1 === 400) seen[duels + 1] = anna.elo;
      }
      return seen;
    };
    const half = await climbTo((n) => n % 2 === 0, 400, 'half');
    const good = await climbTo((n) => n % 10 < 7, 200, 'good');
    check('az aktivitás nem visz fel: 50%-kal az ellenfél szintjén (500 ± 60), 400 párbaj után sem feljebb, mint 200 után; 70%-kal ~650',
      Math.abs(half[200] - 500) <= 60 && half[400] <= half[200] + 30 && good[200] > 590 && good[200] < 720,
      `50%: ${half[200]} → ${half[400]}, 70%: ${good[200]}`);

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
    check('a pontok összege nem változik (2000, a tört résszel)', exactElo(anna) + exactElo(bela) === 2000, `${exactElo(anna)} + ${exactElo(bela)}`);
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
    // Idegen címről legfeljebb 20 nyitott kapcsolat; a játékszerver címét ez nem korlátozza.
    const flood = async (expected) => {
      const sockets = Array.from({ length: 40 }, () => net.connect(port2, '127.0.0.1').on('error', () => {}));
      await waitFor(async () => sockets.every((socket) => !socket.connecting));
      for (let i = 0; i < 200; i += 1) await tickReal(); // eslint-disable-line no-await-in-loop
      await waitFor(async () => sockets.filter((socket) => !socket.destroyed).length <= expected);
      const open = sockets.filter((socket) => !socket.destroyed).length;
      sockets.forEach((socket) => socket.destroy());
      return open;
    };
    const left = await flood(20); // az előző kérések életben tartott kapcsolata is számít
    check('idegen címről 40 kapcsolatból legfeljebb 20 marad nyitva', left <= 20 && left >= 15, String(left));
    check('a lezárt kapcsolatok helye felszabadul', await waitFor(async () => foreign.strangers <= 2), String(foreign.strangers));
    foreign.stop();

    const allowList = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', allowedIps: '127.0.0.1', ingest: local });
    await settle(allowList.start());
    check('ARENA_LOG_ALLOWED_IPS-szel engedélyezve', (await request(port2, `/cs2-log/${token}`, '')).status === 200);
    check('a játékszerver címéről nincs kapcsolatkorlát', await flood(40) === 40);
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
    const expected = await ratings.getHeadToHead([ID.cili, ID.dani, unknown]);
    const sent = (body.h2h?.pairs ?? []).map((p) => `${p.w}>${p.l}:${p.n}`).sort().join(',');
    check('egymás elleni mérleg a fent lévők között (upTo, párok: w, l, n)', Number.isInteger(body.h2h?.upTo) && body.h2h.upTo === expected.upTo
      && sent === expected.pairs.map((p) => `${p.winner}>${p.loser}:${p.count}`).sort().join(','), JSON.stringify({ h2h: body.h2h, expected }));
    // 2026-12-22: „most jár itt először” – csak akinek se párbaja, se játékideje; ha ez nem tudható, senkiről nem állítja.
    check('jelenlét nélkül senkit nem jelöl újnak', Object.values(body.players ?? {}).every((p) => !('first' in p)), res.body);
    const seen = '76561197960265998';
    receiver.presence = { playtimeOf: async (list) => new Map(list.includes(seen) ? [[unknown, 5], [seen, 600]] : []) };
    const visit = JSON.parse((await get(`/cs2-api/${token}/players?ids=${ID.cili},${unknown},${seen}`)).body).players;
    check('először jár itt: se párbaj, se játékidő (a belépés első másodpercei nem számítanak)', visit[unknown].first === true
      && !('first' in visit[seen]) && !('first' in visit[ID.cili]), JSON.stringify(visit));
    receiver.presence = { playtimeOf: async () => { throw new Error('kamu hiba'); } };
    const noTimes = await get(`/cs2-api/${token}/players?ids=${unknown}`);
    check('ha a játékidő nem kérdezhető le: 200, senki nem új', noTimes.status === 200 && !/first/.test(noTimes.body), noTimes.body);
    receiver.presence = null;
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
    check('a top 3: Cili az élen, a nevével (említés nélkül), ELO-val és ranggal (győzelem–vereség mérleg nélkül)',
      new RegExp(`^\` ?1\\.\` \\S.* · \\*\\*\\d+\\*\\* ELO · (Silver|Gold|Master|Distinguished|Legendary|Supreme|Global)`, 'm').test(top)
      && !/12–0/.test(top) && !/\p{Extended_Pictographic}/u.test(top + text), top);
    {
      const { playerLabel } = require(src('services/arenaServer.js'));
      const left = { discordId: '999000000000000001', name: 'Kilépett_Béla', elo: 800 };
      check('összekötött, de a bot nem ismeri: a játékbeli neve', playerLabel(left, () => null) === 'Kilépett\\_Béla', playerLabel(left, () => null));
      check('összekötött tag: a szerverbeli neve, említés nélkül', playerLabel(left, () => 'Béla') === 'Béla', playerLabel(left, () => 'Béla'));
      check('a kártyán sehol nincs említés (nem lehet „@ismeretlen-felhasználó”)', !/<@!?\d+>/.test(top), top);
    }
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
    const noGuild = new ArenaAdmins({ guilds: { cache: new Collection() } }, { guildId, ensureDirectory: async () => true });
    const refused = await settle(noGuild.getAdmins().then(() => null, (error) => error));
    check('nem látszik a Discord-szerver: hiba, nem üres lista (az mindenki jogát elvenné)', refused instanceof Error, String(refused));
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
    // ELO 4: a pont tizedesre pontos (points: a győzelem a bónusz nélkül, lossPoints: a vesztes teljes vesztesége); a gain/loss
    // a látható (egész) ELO változása a régebbi pluginnak (1000 → 1008,6 → 1008: +8; 1000 → 991,4 → 991: −9).
    check('fejlövés: a győztes +8,6 (7,6 + 1), a vesztes −8,6 (a +1 tőle jön), az új ELO-k', hs.rated && hs.points === 7.6 && hs.lossPoints === 8.6
      && hs.bonus === 1 && hs.gain === 8 && hs.loss === 9 && hs.chance === 0.5 && hs.far === false
      && hs.winner === ID.anna && hs.loser === ID.dani && hs.winnerElo === 1008 && hs.loserElo === 991, JSON.stringify(hs));
    check('fejlövés nélkül nincs bónusz (a győztes nyereménye = a vesztes vesztesége)', plain.rated && plain.bonus === 0 && plain.points === plain.lossPoints
      && plain.winner === ID.dani, JSON.stringify(plain));
    check('a napi korlát fölött: nem számított, nincs ELO-változás', unrated.rated === false && unrated.gain === 0 && unrated.loss === 0 && unrated.bonus === 0
      && unrated.points === 0 && unrated.lossPoints === 0, JSON.stringify(unrated));
    check('a hírfolyamban a játékbeli név van, Discord-azonosító nincs', hs.winnerName === 'Anna' && !JSON.stringify(feed).includes('discord'), JSON.stringify(hs));
    // Az egymás elleni mérleg (a párbaj kártyáján, 2026-12-20): a hírfolyamban a napló azonosítója, a mérleg addig számol.
    const duelIds = feed.duels.map((d) => d.duelId);
    check('mérleg: a hírfolyam tételeiben a napló azonosítója (növekvő egész)', duelIds.every((id) => Number.isInteger(id) && id > 0)
      && duelIds[0] < duelIds[1] && duelIds[1] < duelIds[2], JSON.stringify(duelIds));
    const h2h = await feedRatings.getHeadToHead([ID.anna, ID.dani, ID.bela, 'rossz', ID.anna]);
    const pairOf = (w, l) => h2h.pairs.find((p) => p.winner === w && p.loser === l)?.count ?? 0;
    check('mérleg: Anna 2 győzelem Dani ellen (a nem számított is), Dani 1; a bot és Béla nincs benne',
      pairOf(ID.anna, ID.dani) === 2 && pairOf(ID.dani, ID.anna) === 1 && h2h.pairs.length === 2, JSON.stringify(h2h));
    check('mérleg: az upTo a legutóbbi napló-azonosító (a plugin az ennél újabbat adja hozzá)', h2h.upTo === duelIds[2], JSON.stringify(h2h));
    const lone = await feedRatings.getHeadToHead([ID.anna]);
    check('mérleg: egy játékosnál nincs pár, de az upTo megvan', lone.pairs.length === 0 && lone.upTo === duelIds[2], JSON.stringify(lone));
    check('a következő kérés csak az újakat adja', feedRatings.getDuelFeed(3).duels.length === 0 && feedRatings.getDuelFeed(2).duels.length === 1);
    await env.advance(11 * 60 * 1000);
    check('10 percnél régebbi párbaj nincs a hírfolyamban', feedRatings.getDuelFeed(0).duels.length === 0);

    // A profil: a győztesnél a bónusz is benne van, és kiírja; a vesztesnél a valódi veszteség (a fejlövésé is).
    const annaRecent = await feedRatings.getRecentDuels(ID.anna, 5);
    const hsDuel = annaRecent.find((duel) => duel.won && duel.bonus === 1);
    check('Anna profilja: a fejlövéses győzelem +8,6 (ebből bónusz 1)', hsDuel?.change === 8.6, JSON.stringify(annaRecent));
    const daniRecent = await feedRatings.getRecentDuels(ID.dani, 5);
    check('Dani profilja: a fejlövéses vereség −8,6', daniRecent.some((duel) => !duel.won && duel.rated && duel.change === 8.6 && duel.bonus === 0), JSON.stringify(daniRecent));

    // A napi korlát a fejlövéses (rated = 21: ELO 4, fejlövés-bónusszal) párbajokat is számolja.
    const pairRows = await raw().all('SELECT rated FROM arena_duels ORDER BY id');
    check('napló: 21 (ELO 4, fejlövés-bónusz), 20 (ELO 4), 0', pairRows.map((row) => Number(row.rated)).join(',') === '21,20,0', JSON.stringify(pairRows));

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
      && body.duels[0].bonus === 1 && body.duels[0].points === 7.6 && body.duels[0].lossPoints === 8.6 && body.duels[0].gain === 8 && body.duels[0].loss === 9
      && body.boot === first.boot, res.body);
    const later = await feedRatings.getHeadToHead([ID.cili, ID.bela, ID.anna]);
    check('mérleg: az új párbaj után Cili 1 győzelem Béla ellen, az upTo az új sor', later.pairs.find((p) => p.winner === ID.cili)?.count === 1
      && later.pairs.length === 1 && later.upTo === body.duels?.[0]?.duelId && later.upTo > duelIds[2], JSON.stringify({ later, duel: body.duels?.[0] }));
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
    // Ismert játékosok 1000-ről: a fejlövés +1-ét a vesztes adja, ezért kell, hogy legyen pontja (a 0-s padló miatt).
    await seedPlayer(ID.anna, 1000, 'Anna', `${guildId}-jelzes`);
    await seedPlayer(ID.bela, 1000, 'Béla', `${guildId}-jelzes`);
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
    const skewedClock = new ArenaLogIngest({ ratings: signalRatings });
    skewedClock.noteDuelStart({ a: ID.anna, b: ID.bela, headshotOnly: true, serverTime: '12/05/2026 - 23:30:00.000' });
    const [skewed] = await skewedClock.ingestText(timedKill('21:02:00.000', players.anna(), players.bela()));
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
    check('POST start: 200', (await post({ type: 'start', a: ID.anna, b: ID.bela, headshotOnly: true, at: '12/05/2026 - 21:05:00.000' })).status === 200);
    const [viaApi] = await signals.ingestText(timedKill('21:05:04.000', players.anna(), players.bela()));
    check('a végponton jelzett „csak fejlövés” körben sincs bónusz', viaApi.bonus === 0, JSON.stringify(viaApi));
    const forfeitRes = await post({ type: 'forfeit', winner: ID.anna, loser: ID.bela, winnerName: 'Anna', loserName: 'Béla', id: 'p2-456' });
    check('POST forfeit: 200, rögzítve', forfeitRes.status === 200 && forfeitRes.body.includes('recorded'), JSON.stringify(forfeitRes));
    check('rossz kulcs: 404', (await post({ type: 'start', a: ID.anna, b: ID.bela }, '/cs2-api/rossz-kulcs-aaaaaaaaaaaaaaaaaaaa/duel')).status === 404);
    check('rossz JSON vagy típus: 400', (await post('{nem json')).status === 400 && (await post({ type: 'valami' })).status === 400);
    // A szerver pályalistája (2026-12-08): a plugin pályaváltáskor küldi, a bot (arenaServer.noteRotation) menti.
    check('POST maps pályalista-fogadó nélkül: 400', (await post({ type: 'maps', maps: [{ name: 'am_x', id: '1' }] })).status === 400);
    const rotations = [];
    receiver.rotation = { noteRotation: async (maps) => { rotations.push(maps); return Array.isArray(maps) && maps.length > 0; } };
    const bigList = Array.from({ length: 100 }, (_, index) => ({ name: `am_nagyon_hosszu_palyanev_${index}`, id: String(3100000000 + index) }));
    const mapsRes = await post({ type: 'maps', maps: bigList });
    check('POST maps 100 pályával (a 4 KB-os korlát fölött): 200, továbbadva', mapsRes.status === 200 && rotations.length === 1 && rotations[0].length === 100,
      JSON.stringify([mapsRes.status, rotations.length]));
    check('POST maps üres listával: 400', (await post({ type: 'maps', maps: [] })).status === 400);
    receiver.stop();
    const port2 = await freePort();
    const foreign = new ArenaLogReceiver({ token, port: port2, host: '127.0.0.1', serverAddress: '10.9.8.7:27015', ingest: signals, api: signalRatings });
    await settle(foreign.start());
    check('idegen IP-ről: 403', (await request(port2, `/cs2-api/${token}/duel`, JSON.stringify({ type: 'forfeit', winner: ID.anna, loser: ID.bela, id: 'z' }))).status === 403);
    foreign.stop();
  });

  // Biztonsági átvizsgálás (2026-12-23): egy naplózott ölés csak akkor párbaj, ha a plugin is jelezte a pár párbaját, és
  // mindketten a szerveren vannak; ha a jelzések nem jönnek, a szabály nem állít meg valódi párbajt.
  await section('E11d az ölés megerősítése a plugin jelzéséből', async () => {
    const { ArenaPresence } = require(src('services/arenaPresence.js'));
    const g = `${guildId}-megerosites`;
    const ratings = new ArenaRatings({ guildId: g });
    let clock = 1_000_000;
    const presence = new ArenaPresence({ guildId: g, now: () => clock });
    const ingest = new ArenaLogIngest({ ratings, presence });
    ingest.styleWaitMs = 150;
    const at = (seconds) => `12/23/2026 - 20:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.000`;
    const timedKill = (seconds, attacker, victim) => `${at(seconds)} - ${attacker} [1 2 3] killed ${victim} [4 5 6] with "ak47"`;
    const outcome = (result) => (result.status === 'ignored' ? result.reason : result.status);
    const send = async (...lines) => {
      const pending = ingest.ingestText(lines.join('\n'));
      await env.advance(400);
      return (await pending).map(outcome);
    };
    check('jelzések nélkül (más plugin, frissen indult bot) a napló dönt', (await send(timedKill(1, players.anna(), players.bela())))[0] === 'recorded');
    for (const second of [10, 20, 30]) {
      ingest.noteDuelStart({ a: ID.anna, b: ID.bela, serverTime: at(second) });
      // eslint-disable-next-line no-await-in-loop
      check(`jelzett párbaj (${second}): számít`, (await send(timedKill(second + 4, players.anna(), players.bela())))[0] === 'recorded');
    }
    check('jelzett párbajok után a jelzés nélküli ölés nem számít', (await send(timedKill(36, players.cili(), players.dani())))[0] === 'unconfirmed');
    ingest.noteDuelStart({ a: ID.anna, b: ID.bela, serverTime: at(40) });
    const trade = await send(timedKill(44, players.anna(), players.bela()), timedKill(44, players.bela(), players.anna()));
    check('egymást lövik meg egyszerre: egy párbaj, egy győztes (az első ölés)', JSON.stringify(trade) === '["recorded","unconfirmed"]', JSON.stringify(trade));
    const late = ingest.ingestText(timedKill(54, players.anna(), players.bela()));
    await env.advance(60);
    ingest.noteDuelKill({ a: ID.anna, b: ID.bela, winner: ID.anna, serverTime: at(50) });
    await env.advance(400);
    check('elveszett kezdésjelzés, de a párbaj végéé megjön: számít', outcome((await late)[0]) === 'recorded');
    const lost = [];
    for (let i = 0; i < 8; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      lost.push((await send(timedKill(60 + i, players.anna(), players.bela())))[0]);
    }
    check('ha a jelzések leállnak, hat ölés után újra a napló dönt', lost.slice(0, 6).every((x) => x === 'unconfirmed') && lost.slice(6).every((x) => x === 'recorded'), JSON.stringify(lost));
    ingest.noteDuelStart({ a: ID.anna, b: ID.bela, serverTime: at(80) });
    await send(timedKill(84, players.anna(), players.bela()));
    check('az első jelzett párbajtól a szabály újra él', (await send(timedKill(86, players.cili(), players.dani())))[0] === 'unconfirmed');
    // Telt ház: egyszerre sok aréna ölése, és az ölés módjának jelzése egyiknél sem jön meg. A várakozások nem adódhatnak össze.
    const crowd = Array.from({ length: 12 }, (_, i) => [76561198300000000n + BigInt(i * 2), 76561198300000001n + BigInt(i * 2)].map(String));
    const steam3 = (id, team) => `"J<1><[U:1:${BigInt(id) - 76561197960265728n}]><${team}>"`;
    for (const [a, b] of crowd) ingest.noteDuelStart({ a, b, styleSignal: true, serverTime: at(100) });
    let written = 0;
    const together = crowd.map(([a, b]) => ingest.ingestText(timedKill(104, steam3(a, 'CT'), steam3(b, 'TERRORIST'))).then(([result]) => {
      if (outcome(result) === 'recorded') written += 1;
    }));
    await env.advance(400);
    check('12 aréna egyszerre, elmaradt jelzésekkel: egy várakozás alatt mind bekerül', written === 12, `${written}`);
    await Promise.all(together);
    check('jelenlét-jelzés nélkül nem tudható, ki van fent', presence.bothSeen([ID.anna, ID.bela]) === null);
    for (let i = 0; i <= 40; i += 1) {
      clock += 3000;
      presence.note([ID.anna, ID.bela]);
    }
    check('folyamatos jelzésnél igen vagy nem', presence.bothSeen([ID.anna, ID.bela]) === true && presence.bothSeen([ID.anna, ID.cili]) === false);
    ingest.noteDuelStart({ a: ID.anna, b: ID.cili, serverTime: at(90) });
    check('aki nincs a szerveren, azzal nincs párbaj', (await send(timedKill(94, players.anna(), players.cili('TERRORIST'))))[0] === 'not_present');
    clock += 60_000;
    presence.note([ID.anna]);
    check('kimaradt jelzések után újra nem tudható', presence.bothSeen([ID.anna, ID.cili]) === null);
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
    check('a következő párbaj újra számít (a jelzés egy párbajra szól)', nextKill.rated === true && nextKill.afk === false && nextKill.loss === 7.6, JSON.stringify(nextKill));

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

    // ELO 3: győzelmi sorozat bónusza nincs (a tulajdonos döntése, 2026-12-08); a farmolás elleni szabály: ha a pár 24 órán
    // belül már legalább 10-szer játszott, és a mostani győztes ezek legalább 80%-át nyerte, a párbaj nem ér pontot.
    const g2 = `${guildId}-sorozat`;
    const streaks = new ArenaRatings({ guildId: g2 });
    await seedPlayer(ID.anna, 1000, 'Anna', g2, SETTLED);
    await seedPlayer(ID.bela, 1000, 'Béla', g2, SETTLED);
    let k = 0;
    const win = (winner, loser, extra = {}) => {
      k += 1;
      return streaks.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `st-${k}`, ...extra });
    };
    const run = [];
    for (let i = 0; i < 9; i += 1) {
      // A 4. győzelem után egy AFK-párbaj (nem számít, de a pár párbajai közé igen).
      // eslint-disable-next-line no-await-in-loop
      if (i === 4) await win(ID.anna, ID.bela, { afk: true });
      // eslint-disable-next-line no-await-in-loop
      run.push(await win(ID.anna, ID.bela));
    }
    check('nincs sorozatbónusz: 9 győzelem egymás után, mind számít, a nyeremény nem nő (7,6-ról csökken, ahogy Anna esélyesebb lesz)',
      run.every((r) => r.rated && r.streakBonus === 0) && run[0].change === 7.6 && run.every((r, i) => i === 0 || r.change <= run[i - 1].change),
      run.map((r) => r.change).join(','));
    const farmed = await win(ID.anna, ID.bela);
    check('farmolás ellen: a 11. párbajnál (10 korábbiból 10 győzelem) már nem ér pontot, de a győzelem és a vereség számít',
      farmed.rated === false && farmed.unratedReason === 'one-sided' && farmed.change === 0 && farmed.loss === 0
      && Number((await raw().get('SELECT wins FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.anna)).wins) === 20 + 10,
      JSON.stringify(farmed));
    const annaSkill = Number((await raw().get('SELECT skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.anna)).skill);
    const comeback = await win(ID.bela, ID.anna);
    check('a gyengébb győzelme sem számít ilyenkor (mindkét irányban: az erősebb így nem csak veszíteni tud), a győzelem bekerül',
      comeback.rated === false && comeback.unratedReason === 'one-sided' && comeback.loss === 0
      && Number((await raw().get('SELECT skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.anna)).skill) === annaSkill
      && Number((await raw().get('SELECT wins FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.bela)).wins) === 20 + 1,
      JSON.stringify(comeback));
    const feed = streaks.getDuelFeed(0).duels;
    const feedItem = feed.find((duel) => duel.unratedReason === 'one-sided');
    check('a hírfolyamban az ok (one-sided) és a számítottaknál a két tudásérték a párosításhoz', feedItem?.rated === false
      && feedItem.winnerSkill === null && feed.every((duel) => duel.streakBonus === 0)
      && feed.filter((duel) => duel.rated).every((duel) => Number.isInteger(duel.winnerSkill) && Number.isInteger(duel.loserSkill)), JSON.stringify(feedItem));
    // 7 napos ablak: másnap is egyoldalú a pár (napi 10 párbajjal sem lehet farmolni), 8 nap múlva újra számít.
    await env.advance(25 * 60 * 60 * 1000);
    const nextDay = await win(ID.anna, ID.bela);
    await env.advance(7 * 24 * 60 * 60 * 1000);
    const nextWeek = await win(ID.anna, ID.bela);
    check('7 napos ablak: másnap is nem számít, egy hét múlva újra számít', nextDay.unratedReason === 'one-sided' && nextWeek.rated === true,
      JSON.stringify([nextDay, nextWeek]));

    // 2026-12-24: a pontot érő párbajok aránya is számít, így a nem számított vereségek nem nyitják újra a párt.
    const g3 = `${guildId}-szamitott`;
    const counted = new ArenaRatings({ guildId: g3 });
    for (const [id, name] of [[ID.anna, 'Anna'], [ID.bela, 'Béla'], [ID.cili, 'Cili']]) {
      // eslint-disable-next-line no-await-in-loop
      await seedPlayer(id, 700, name, g3, SETTLED);
    }
    // n párbaj 20 mp-enként; wins(i, unrated): a győz-e az i-ediken (unrated: az előző párbajuk nem számított). Hány számított.
    const series = async (a, b, n, wins) => {
      let rated = 0;
      let unrated = false;
      for (let i = 0; i < n; i += 1) {
        const [winner, loser] = wins(i, unrated) ? [a, b] : [b, a];
        k += 1;
        // eslint-disable-next-line no-await-in-loop
        const result = await counted.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `sz-${k}` });
        unrated = !result.rated;
        if (result.rated) rated += 1;
        // eslint-disable-next-line no-await-in-loop
        await env.advance(20_000);
      }
      return rated;
    };
    const HOUR = 60 * 60 * 1000;
    const days = [await series(ID.anna, ID.bela, 200, (i, unrated) => !unrated)];
    for (let day = 0; day < 2; day += 1) {
      // eslint-disable-next-line no-await-in-loop
      await env.advance(25 * HOUR);
      // eslint-disable-next-line no-await-in-loop
      days.push(await series(ID.anna, ID.bela, 200, (i, unrated) => !unrated));
    }
    check('aki csak a nem számított párbajokat veszíti el: naponta legfeljebb ~20, egy héten legfeljebb ~40 párbaja ér pontot (napi 200-ból)',
      days[0] <= 22 && days[0] + days[1] + days[2] <= 46, days.join(', '));
    const even = await series(ID.bela, ID.cili, 200, (i) => [true, true, false, true, false][i % 5]);
    check('a 60–40-es pár mind a 200 párbaja számít', even === 200, String(even));
    const streaky = await series(ID.anna, ID.cili, 60, (i) => i < 9 || i % 2 === 0);
    check('a 9–0-ra induló, utána kiegyenlített pár pár párbaj után újra számít', streaky >= 50, String(streaky));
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
    const wholeLog = await s.getDuelLog(ID.anna);
    check('a teljes párbajnaplóban (a weboldal profilján) a korábbi szezon párbajai is benne vannak, a legújabb elöl', wholeLog.length === 10
      && wholeLog.every((duel, index) => index === 0 || duel.occurredAt <= wholeLog[index - 1].occurredAt)
      && (await s.getDuelLog(ID.anna, wholeLog[3].occurredAt)).length >= 4, JSON.stringify(wholeLog.length));
    check('újra hívva nem fut le még egyszer (újraindítás után sem, nincs újabb mentés)', (await s.ensureSeason()).status === 'idle'
      && (await seasoned().ensureSeason()).status === 'already' && backups.length === 1
      && Number((await raw().get('SELECT COUNT(*) AS n FROM arena_season_results WHERE guild_id = ?', g)).n) === 3);

    const fresh = await duel(A, C);
    const annaNow = await row(ID.anna);
    // Az új szezonban a látható ELO 0-ról indul, a tudásérték megmaradt (bizonytalanabbnak jelölve): az ELO felzárkózik.
    const annaSkill = await raw().get('SELECT skill, skill_rd AS rd FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, ID.anna);
    check('az új szezon első párbaja: 0-ról számol (a vesztes 0 marad), a tudásérték megmaradt (bizonytalanság ≥ 150)',
      fresh.status === 'recorded' && fresh.change >= 1 && fresh.loss === 0 && Number(annaNow.elo) === fresh.change
      && Number(annaNow.wins) === 1 && (await s.getRecentDuels(ID.anna, 5)).length === 1 && annaSkill?.skill != null && Number(annaSkill.rd) >= 100,
      JSON.stringify([fresh, annaNow, annaSkill]));

    // Ha a kezdés után az első esemény egy párbaj (a percenkénti ellenőrzés előtt), előbb a váltás fut le.
    const g2 = `${guildId}-szezon2`;
    const late = new ArenaRatings({ guildId: g2, seasonStart: String(Date.now() + 30_000) });
    await late.recordDuel({ winner: A, loser: B, weapon: 'awp', eventKey: 'k-1' });
    await env.advance(31_000);
    await late.recordDuel({ winner: B, loser: A, weapon: 'awp', eventKey: 'k-2' });
    const bela2 = await raw().get('SELECT elo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g2, ID.bela);
    check('a kezdés utáni első párbaj előtt is lefut a váltás (a párbaj már az új szezonba számít)', Number(bela2.wins) === 1 && Number(bela2.losses) === 0
      && Number(bela2.elo) > 0 && (await late.getSeasonResults(ID.bela))[0]?.duels === 1, JSON.stringify(bela2));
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
      // A tudásértékük (1000) megmaradt: a győztes 7,6-ot lép, és felzárkózik (+8), a vesztes 0 alá nem eshet.
      check('0-s padló: a győztes +15,6 (7,6 + 8 felzárkózás a megmaradt tudásértékhez), a vesztes 0 marad (veszteség 0)', first.winnerElo === 15
        && first.loserElo === 0 && first.change === 15.6 && first.loss === 0 && Number((await zr(ID.anna)).elo) === 0, JSON.stringify(first));
      // Béla 3 ponttal, mindketten a tudásértékükön (a vereség 6 lenne): legfeljebb annyit veszít, amennyije van.
      await raw().run('UPDATE arena_players SET elo = 3, elo_frac = NULL, skill = 3, skill_rd = 52, wins = 20, losses = 20 WHERE guild_id = ? AND steam_id64 = ?', g3, ID.bela);
      await raw().run('UPDATE arena_players SET elo = 0, elo_frac = NULL, skill = 68, skill_rd = 52, wins = 20, losses = 20 WHERE guild_id = ? AND steam_id64 = ?', g3, ID.anna);
      const second = await again.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'z-2' });
      check('0-s padló: ha a vesztesnek van pontja, legfeljebb annyit veszít', second.loserElo === 0 && second.loss === 3
        && second.winnerElo === Math.floor(second.change), JSON.stringify(second));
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
      const rows = await raw().all('SELECT elo, elo_frac AS frac, best_elo AS bestElo, wins, losses, rank_tier AS tier, name FROM arena_players WHERE guild_id = ?', g4);
      check('kézi nullázás: előtte mentés, utána mindenki 0 ELO, 0–0, rang nélkül, a név marad',
        Number(annaPre.elo) > 0 && Number(annaPre.wins) === 12 && resetBackups.filter((r) => r === 'próba: nullázás').length === 1 && done.backup === 'kész'
        && done.players === 2 && done.ranked === 2 && rows.length === 2
        && rows.every((r) => Number(r.elo) === 0 && r.frac === null && Number(r.bestElo) === 0 && Number(r.wins) === 0 && Number(r.losses) === 0 && Number(r.tier) === -1 && r.name),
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
      check('kézi nullázás után az első párbaj 0-ról számol, és látszik a profilon', after.status === 'recorded' && after.winnerElo === Math.floor(after.change)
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
      check('/admin arena: a parancs felépíthető, benne a verseny-felhivas, az elo-nullazas, a jatekos-nullazas, a gyanus-parok és az elo-magyarazat',
        arenaGroup && arenaGroup.options.map((o) => o.name).join(',') === 'verseny-felhivas,elo-nullazas,jatekos-nullazas,gyanus-parok,elo-magyarazat' && commandJson.options.length <= 25);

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

    // Egy játékos nullázása (/admin arena jatekos-nullazas; a tulajdonos, 2026-12-21: „nullázd le az elo-ját mindenhol mert
    // csalással szerzett … és küldj neki privátban felszólítást”).
    {
      const { PermissionFlagsBits } = require('discord.js');
      const ui = require(src('admin/ui.js'));
      const arenaTools = require(src('admin/arenaTools.js'));
      const { ArenaSiteStats } = require(src('services/arenaSiteStats.js'));
      const g6 = `${guildId}-jatekos-nullazas`;
      const backups6 = [];
      const r6 = new ArenaRatings({ guildId: g6, seasonStart: String(Date.now() - 120_000), backup: async (reason) => backups6.push(reason) });
      await r6.ensureSeason();
      const Anna = { steamId64: ID.anna, name: 'Anna' };
      const Bela = { steamId64: ID.bela, name: 'Béla' };
      const Cili = { steamId64: ID.cili, name: 'Cili' };
      for (let i = 0; i < 8; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await r6.recordDuel({ winner: Anna, loser: Bela, weapon: 'ak47', eventKey: `jn-ab-${i}` });
        // eslint-disable-next-line no-await-in-loop
        await env.advance(1000);
      }
      for (let i = 0; i < 3; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await r6.recordDuel({ winner: Cili, loser: Bela, weapon: 'ak47', eventKey: `jn-cb-${i}` });
        // eslint-disable-next-line no-await-in-loop
        await env.advance(1000);
      }
      await r6.recordDuel({ winner: Cili, loser: Anna, weapon: 'ak47', eventKey: 'jn-ca' });
      await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', 'd-anna', ID.anna, Date.now(), Date.now());
      const pr = (id) => raw().get('SELECT elo, best_elo AS bestElo, wins, losses, rank_tier AS tier, skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g6, id);
      const annaPre = await pr(ID.anna);
      const belaPre = await pr(ID.bela);
      const ciliPre = await pr(ID.cili);
      const site6 = new ArenaSiteStats({ ratings: r6, guildId: g6 });
      await site6.refresh();
      const weekPre = site6.board({ ranked: await r6.getLeaderboard(10) }).week.map((e) => e.steamId64);
      check('játékosnullázás előtt: Annának van ELO-ja, és a heti toplistán is szerepel', Number(annaPre.elo) > 0 && Number(annaPre.wins) === 8
        && weekPre.includes(ID.anna), JSON.stringify({ annaPre, weekPre }));

      const dms = [];
      const member6 = { permissions: { has: (flag) => flag === PermissionFlagsBits.Administrator }, roles: { cache: new Map() } };
      const users = new Map([['d-anna', { id: 'd-anna', bot: false, send: async (payload) => { dms.push(payload); } }]]);
      const annaMember = { displayName: 'kaposgepesz033', user: { bot: false, username: 'kaposgepesz033' } };
      const fake6 = ({ jatekos = null, focused = '', warn = null, indok = null } = {}) => {
        const replies = [];
        return {
          guildId: g6,
          guild: { id: g6, name: 'CS2 HUN', iconURL: () => null, members: { cache: new Map([['d-anna', annaMember]]) } },
          user: { id: 'u-admin' },
          member: member6,
          client: { arenaRatings: r6, arenaSiteStats: site6, users: { fetch: async (id) => users.get(id) ?? null } },
          options: {
            getString: (name) => (name === 'jatekos' ? jatekos : name === 'indok' ? indok : null),
            getBoolean: (name) => (name === 'figyelmeztetes' ? warn : null),
            getFocused: () => focused,
          },
          replies,
          async reply(payload) { replies.push(payload); },
          async editReply(payload) { replies.push(payload); },
          async followUp(payload) { replies.push(payload); },
          async update(payload) { replies.push(payload); },
          async deferUpdate() {},
        };
      };
      const choices = await arenaTools.autocomplete(fake6({ focused: 'kapos' }));
      check('játékosnullázás: a listában a Discord-nevére is megtalálható, a SteamID-je az érték',
        choices.length === 1 && choices[0].value === ID.anna && choices[0].name.includes('kaposgepesz033') && choices[0].name.includes('játékban: Anna'),
        JSON.stringify(choices));
      check('játékosnullázás: üres kereséssel mindenki, ELO szerint', (await arenaTools.autocomplete(fake6())).length === 3);
      {
        // „Beállítások betöltése sikertelen” (2026-12-25): lassú vagy hibás adatbázis, és a vágásnál kettészelt díszes betű.
        const withPlayers = (list) => { const f = fake6(); f.client = { ...f.client, arenaRatings: list }; return arenaTools.autocomplete(f); };
        const row = (name, n, elo = 1000) => ({ position: n, steamId64: `7656119800000000${n}`, name, elo, wins: 100, losses: 100, discordId: null });
        const labels = [];
        for (let pad = 0; pad < 4; pad += 1) labels.push(...await withPlayers({ listPlayersForAdmin: async () => [row(`${'x'.repeat(pad)}${'𝕱'.repeat(60)}`, 1)] }));
        check('játékoskereső: díszes betűs hosszú név is érvényes, legfeljebb 100 karakter', labels.length === 4 && labels.every((c) => c.name.isWellFormed() && c.name.length <= 100), JSON.stringify(labels));
        const twice = await withPlayers({ listPlayersForAdmin: async () => [row('Kati', 1), row('Kati', 1), row('Laci', 2)] });
        check('játékoskereső: két Discord-fiókhoz kötött Steam-fiók csak egyszer szerepel', twice.length === 2, JSON.stringify(twice));
        let mode = 'ok';
        const flaky = { listPlayersForAdmin: () => (mode === 'ok' ? Promise.resolve([row('Kati', 1)]) : mode === 'hiba' ? Promise.reject(new Error('próba: nincs adatbázis')) : new Promise(() => {})) };
        const warn = console.warn;
        console.warn = () => {};
        try {
          await withPlayers(flaky);
          mode = 'hiba';
          check('játékoskereső: adatbázishibánál a legutóbbi lista', (await withPlayers(flaky)).length === 1);
          mode = 'lassu';
          const waiting = withPlayers(flaky);
          await env.advance(1_600);
          check('játékoskereső: lassú adatbázisnál időben a legutóbbi lista', (await waiting).length === 1);
          const first = withPlayers({ listPlayersForAdmin: () => new Promise(() => {}) });
          await env.advance(2_400);
          check('játékoskereső: korábbi lista nélkül is válaszol a 3 másodperces határ előtt', (await first).length === 0);
        } finally {
          console.warn = warn;
        }
      }

      let unknown = '';
      const bad = fake6({ jatekos: 'senkise' });
      await arenaTools.handlers['arena jatekos-nullazas'](bad, ui.createResponder(bad)).catch((e) => { unknown = e.message; });
      check('játékosnullázás: ismeretlen névre hibaüzenet, semmi nem változik', unknown.includes('Nincs ilyen nevű') && Number((await pr(ID.anna)).elo) === Number(annaPre.elo));

      const ask6 = fake6({ jatekos: 'KaposGepesz033' });
      await arenaTools.handlers['arena jatekos-nullazas'](ask6, ui.createResponder(ask6));
      const ask6Json = JSON.stringify(ask6.replies.at(-1));
      const token6 = (ask6Json.match(/admin:ar:([0-9a-f]+):yes/) ?? [])[1];
      check('játékosnullázás: a beírt névre (kis-nagybetű mindegy) megerősítést kér, és még nem nulláz',
        token6 && ask6Json.includes('kaposgepesz033') && ask6Json.includes('9 párbaj') && ask6Json.includes('<@d-anna>')
        && Number((await pr(ID.anna)).elo) === Number(annaPre.elo) && dms.length === 0, ask6Json.slice(0, 600));
      const no6 = fake6();
      no6.customId = `admin:ar:${token6}:no`;
      await arenaTools.handleComponent(no6);
      check('játékosnullázás: a Mégse nem nulláz és nem küld üzenetet', Number((await pr(ID.anna)).elo) === Number(annaPre.elo) && dms.length === 0);

      const ask7 = fake6({ jatekos: ID.anna });
      await arenaTools.handlers['arena jatekos-nullazas'](ask7, ui.createResponder(ask7));
      const token7 = (JSON.stringify(ask7.replies.at(-1)).match(/admin:ar:([0-9a-f]+):yes/) ?? [])[1];
      const yes7 = fake6();
      yes7.customId = `admin:ar:${token7}:yes`;
      await arenaTools.handleComponent(yes7);
      const annaPost = await pr(ID.anna);
      const belaPost = await pr(ID.bela);
      const ciliPost = await pr(ID.cili);
      check('játékosnullázás megerősítve: előtte mentés, Anna 0 ELO, 0 legjobb, 0–0, rang nélkül, a tudásértéke is újraindul',
        backups6.filter((r) => r.includes('kaposgepesz033 ELO-jának nullázása (csalás)')).length === 1 && Number(annaPost.elo) === 0 && Number(annaPost.bestElo) === 0 && Number(annaPost.wins) === 0
        && Number(annaPost.losses) === 0 && Number(annaPost.tier) === -1 && annaPost.skill === null, JSON.stringify({ annaPost, backups6 }));
      check('játékosnullázás: a többiek ELO-ja és mérlege nem változik',
        JSON.stringify([belaPre, ciliPre]) === JSON.stringify([belaPost, ciliPost]), JSON.stringify({ belaPre, belaPost, ciliPre, ciliPost }));
      const annaRated = await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ? AND rated >= 1 AND (winner_steam_id64 = ? OR loser_steam_id64 = ?)', g6, ID.anna, ID.anna);
      const otherRated = await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ? AND rated >= 1', g6);
      const allDuels = await raw().get('SELECT COUNT(*) AS n FROM arena_duels WHERE guild_id = ?', g6);
      check('játékosnullázás: Anna párbajai nem számítottak lettek, a többieké marad, a napló sorai megvannak',
        Number(annaRated.n) === 0 && Number(otherRated.n) === 3 && Number(allDuels.n) === 12, JSON.stringify({ annaRated, otherRated, allDuels }));
      await site6.refresh();
      const weekPost = site6.board({ ranked: await r6.getLeaderboard(10) }).week.map((e) => e.steamId64);
      check('játékosnullázás: a weboldal heti toplistáján és a profil ELO-görbéjén sincs már a régi pontja',
        !weekPost.includes(ID.anna) && weekPost.includes(ID.cili) && (await r6.getEloHistory(ID.anna, 0)).length === 0
        && !(await r6.getLeaderboard(10)).some((p) => p.steamId64 === ID.anna), JSON.stringify(weekPost));
      const dmJson = JSON.stringify(dms.map((p) => p.components.map((c) => c.toJSON())));
      const doneJson = JSON.stringify(yes7.replies.at(-1));
      check('játékosnullázás: privátban figyelmezteti (csalás, kitiltás), és a kártya kiírja, hogy elment',
        dms.length === 1 && dmJson.includes('ki leszel tiltva a szerverről') && dmJson.includes('csalás') && dms[0].allowedMentions.parse.length === 0
        && doneJson.includes('nullázva') && doneJson.includes('elküldve'), `${dmJson.slice(0, 400)} ${doneJson.slice(0, 300)}`);
      await env.advance(1000);
      const fresh = await r6.recordDuel({ winner: Anna, loser: Bela, weapon: 'ak47', eventKey: 'jn-uj' });
      check('játékosnullázás után az új párbaja 0-ról számol (nem kúszik vissza a régi tudásértékhez)',
        fresh.status === 'recorded' && fresh.winnerElo < 40 && Number((await pr(ID.anna)).wins) === 1, JSON.stringify(fresh));

      const ask8 = fake6({ jatekos: ID.cili, warn: false });
      await arenaTools.handlers['arena jatekos-nullazas'](ask8, ui.createResponder(ask8));
      const token8 = (JSON.stringify(ask8.replies.at(-1)).match(/admin:ar:([0-9a-f]+):yes/) ?? [])[1];
      const yes8 = fake6();
      yes8.customId = `admin:ar:${token8}:yes`;
      await arenaTools.handleComponent(yes8);
      check('játékosnullázás figyelmeztetés nélkül: nullázza, de nem küld üzenetet', Number((await pr(ID.cili)).elo) === 0 && dms.length === 1
        && JSON.stringify(yes8.replies.at(-1)).includes('kikapcsoltad'));
      const { STAFF_LEVELS, requiredLevel } = require(src('admin/access.js'));
      check('játékosnullázás: adminnak is elérhető (próbaidős adminnak nem), a mindenkit nullázó csak főadminnak',
        requiredLevel('arena jatekos-nullazas') === STAFF_LEVELS.ADMIN && STAFF_LEVELS.PROBAIDOS_ADMIN < STAFF_LEVELS.ADMIN
        && requiredLevel('arena elo-nullazas') === STAFF_LEVELS.FOADMIN);
      check('játékosnullázás: ismeretlen SteamID-re nincs változás', (await r6.resetPlayer('76561197960299999')) === null);
    }

    // Az ELO-magyarázat a Discordon (services/arenaEloGuide.js; a tulajdonos, 2026-12-16: „Tedd ki a Discordra is az
    // ELO-magyarázatot”): a számok a valódi pontozásból, egyszeri kiküldés a #1v1-szerver csatornába, frissítés szerkesztéssel.
    {
      const { ContainerBuilder, MessageFlags, PermissionFlagsBits, TextDisplayBuilder } = require('discord.js');
      const ui = require(src('admin/ui.js'));
      const arenaTools = require(src('admin/arenaTools.js'));
      const eloGuide = require(src('services/arenaEloGuide.js'));
      const { ArenaServerService } = require(src('services/arenaServer.js'));
      const { STAFF_LEVELS, requiredLevel } = require(src('admin/access.js'));
      const { TIER_LIMITS } = require(src('services/arenaTiers.js'));
      const { formatPoints } = require(src('services/arenaSkill.js'));
      const nodes = (payload) => {
        const out = [];
        const walk = (node) => {
          const json = typeof node?.toJSON === 'function' ? node.toJSON() : node;
          if (!json) return;
          out.push(json);
          for (const child of json.components ?? []) walk(child);
          for (const child of json.items ?? []) walk(child);
        };
        for (const node of payload.components ?? []) walk(node);
        return out;
      };
      const textsOf = (payload) => nodes(payload).filter((n) => n.type === 10).map((n) => n.content);
      const arenaServer = { guildId: `${guildId}-elo-guide`, statusChannelId: '1440000000000000001', pageUrl: 'https://cs2hun.hu/1v1', leaderboardUrl: 'https://cs2hun.hu/1v1-toplista' };

      const guide = eloGuide.buildGuide({ arenaServer });
      const texts = textsOf(guide);
      const all = texts.join('\n');
      const total = texts.reduce((n, t) => n + t.length, 0);
      const gallery = nodes(guide).find((n) => n.type === 12);
      const buttons = nodes(guide).filter((n) => n.type === 2);
      check('ELO-magyarázat: a kártya a fejlécképpel, a Components V2 4000 karakteres határán belül, ping nélkül',
        guide.files.length === 1 && /^elo-magyarazat-[0-9a-f]{10}\.jpg$/.test(guide.files[0].name)
        && gallery?.items?.[0]?.media?.url === `attachment://${guide.files[0].name}` && (guide.flags & MessageFlags.IsComponentsV2)
        && total < 4000 && guide.allowedMentions.parse.length === 0 && !all.includes('@everyone'), String(total));
      check('ELO-magyarázat: egy gomb, a Részletesen, a cs2hun.hu/1v1-elo oldalra (a Toplista kikerült; a tulajdonos, 2026-12-16)',
        buttons.map((b) => b.url).join(' ') === 'https://cs2hun.hu/1v1-elo' && buttons[0].label === 'Részletesen' && all.includes('cs2hun.hu/1v1-elo'));
      const rows = eloGuide.TABLE_GAPS.map((gap) => eloGuide.pointsRow(gap));
      check('ELO-magyarázat: a táblázat a valódi pontozásból jön (50% ±7,6 … 300 különbség: ±2,4 / ±12)',
        all.includes('**Egyenlő erő** (50%) → **±7,6**') && all.includes('**100** különbség (64%) → favorit **±5,5** · meglepetés **±9,7**')
        && all.includes('**200** különbség (75%) → favorit **±3,7** · meglepetés **±11,6**')
        && all.includes('**300** különbség (84%) → favorit **±2,4** · meglepetés **±12**')
        && rows.slice(1).every((r) => all.includes(`**${r.gap}** különbség (${r.chance}%) → favorit **±${formatPoints(r.favorite)}** · meglepetés **±${formatPoints(r.upset)}**`)),
        JSON.stringify(rows));
      // A weboldal (cs2hun.hu/1v1-elo) táblázata is ugyanezt mutassa: ha a pontozás változik, ez a próba szól.
      const eloPage = arenaPageHtml('1v1-elo.html');
      const pageRows = [...eloPage.matchAll(/<tr><th scope="row">(\d+)<\/th><td>(\d+)%<\/td><td>±([\d,]+)<\/td><td>±([\d,]+)<\/td><\/tr>/g)]
        .map((m) => ({ gap: Number(m[1]), chance: Number(m[2]), favorite: m[3], upset: m[4] }));
      check('ELO-magyarázat: a weboldal táblázata egyezik a valódi pontozással (0–500 különbség)',
        pageRows.length === 6 && pageRows.every((r) => {
          const real = eloGuide.pointsRow(r.gap);
          return real.chance === r.chance && formatPoints(real.favorite) === r.favorite && formatPoints(real.upset) === r.upset;
        }), JSON.stringify(pageRows));
      // Az oldal kalkulátora (elo.js) ugyanennek a pontozásnak a kimeneteit tartja, 25 pontonként.
      const calcSource = fs.readFileSync(path.join(__dirname, '..', '..', 'website', 'public', 'elo.js'), 'utf8');
      const calcStep = Number((calcSource.match(/const STEP = (\d+);/) || [])[1]);
      const calcRows = JSON.parse(`[${((calcSource.match(/const POINTS = \[([\s\S]*?)\n  \];/) || [])[1] || '').trim().replace(/,$/, '')}]`);
      const calcOff = calcRows.map(([chance, favorite, upset], i) => ({ real: eloGuide.pointsRow(i * calcStep), chance, favorite, upset }))
        .filter(({ real, chance, favorite, upset }) => real.chance !== chance
          || formatPoints(real.favorite) !== formatPoints(favorite) || formatPoints(real.upset) !== formatPoints(upset));
      check('ELO-magyarázat: a weboldal kalkulátora minden fokon a valódi pontozást mutatja (0–500 különbség)',
        calcStep === 25 && calcRows.length === 21 && !calcOff.length, JSON.stringify(calcOff));
      check('ELO-magyarázat: a bónuszok, a 85%-os határ, az egyoldalú pár, a 0-s padló, a rangvédelem és a Global Elite a valódi állandókból',
        all.includes('Kés **+3**') && all.includes('Noscope **+2**') && all.includes('Fejlövés **+1**') && all.includes('Tiszta győzelem **+1**')
        && all.includes('**85% fölött:**') && all.includes('10+ párbaj, 80%-ban ugyanaz nyer') && all.includes('0 alá senki nem megy')
        && all.includes('25 pontnál többel') && all.includes(`Global Elite: ${TIER_LIMITS.at(-1)}.`) && all.includes('Global Elite: 1000.'));
      check('ELO-magyarázat: rövid (a tulajdonos, 2026-12-16: „legyen rövidebb”): legfeljebb 1500 karakter, öt szövegblokk',
        total <= 1500 && texts.length === 5, `${total} karakter, ${texts.length} blokk`);
      check('ELO-magyarázat: az állapotkártya „ottfelejtett kártya” takarítása nem törli (más a címe)',
        texts.every((t) => !t.startsWith('## CS2 HUN')) && texts[0].startsWith('## Miért annyi a pont?'));
      const pingedGuide = eloGuide.buildGuide({ arenaServer, ping: true });
      check('ELO-magyarázat pinggel: @everyone a kártya elején, és engedi a pinget',
        textsOf(pingedGuide)[0] === '@everyone' && pingedGuide.allowedMentions.parse.includes('everyone'));
      check('ELO-magyarázat: cím nélkül is működik (alap linkek)',
        nodes(eloGuide.buildGuide({})).filter((n) => n.type === 2).map((b) => b.url).join(' ') === 'https://cs2hun.hu/1v1-elo');
      const v1 = eloGuide.guideVersion({ arenaServer });
      check('ELO-magyarázat: a változat időben állandó (nem szerkeszt minden induláskor), de a tartalommal változik',
        v1 === eloGuide.guideVersion({ arenaServer, now: Date.now() + 30 * 86_400_000 })
        && v1 !== eloGuide.guideVersion({ arenaServer: { ...arenaServer, pageUrl: 'https://uj.cs2hun.hu/1v1' } }));

      // Kamu Discord: egy szerver két szöveges csatornával; a törölt üzenet lekérése 10008-as hibát dob, mint a valódi.
      const makeChannel = (id) => {
        const store = new Map();
        const log = { sent: [], edits: [], deleted: [] };
        let seq = 0;
        const channel = {
          id,
          store,
          log,
          isTextBased: () => true,
          async send(payload) {
            seq += 1;
            const msgId = `${id}-${seq}`;
            const attachments = new Collection((payload.files ?? []).map((file, i) => [`${msgId}-a${i}`, { id: `${msgId}-a${i}`, name: file.name }]));
            const message = {
              id: msgId,
              url: `https://discord.com/channels/g/${id}/${msgId}`,
              attachments,
              payload,
              async edit(next) { log.edits.push(next); message.payload = next; return message; },
              async delete() { log.deleted.push(msgId); store.delete(msgId); },
            };
            store.set(msgId, message);
            log.sent.push(payload);
            return message;
          },
          messages: {
            async fetch(msgId) {
              if (!store.has(msgId)) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
              return store.get(msgId);
            },
          },
        };
        return channel;
      };
      const ch1 = makeChannel('1440000000000000001');
      const ch2 = makeChannel('1440000000000000002');
      const guild = { id: arenaServer.guildId, channels: { cache: new Map([[ch1.id, ch1], [ch2.id, ch2]]), fetch: async () => null } };
      const client = { arenaServer: { ...arenaServer }, guilds: { cache: new Map([[guild.id, guild]]) } };
      const noEnv = {};
      const first = await eloGuide.ensureGuide(client, { env: noEnv });
      const second = await eloGuide.ensureGuide(client, { env: noEnv });
      check('ELO-magyarázat indításkor: egyszer kimegy a #1v1-szerver csatornába, a második indulás nem küld újat',
        first.status === 'posted' && second.status === 'unchanged' && second.messageId === first.messageId
        && ch1.log.sent.length === 1 && ch1.log.edits.length === 0 && ch1.log.sent[0].allowedMentions.parse.length === 0,
        JSON.stringify({ first, second }));
      // A tulajdonos, 2026-12-16: „nem szeretném hogy azt írja hogy módosítva”: változáskor új üzenet, a régi törlődik.
      client.arenaServer.pageUrl = 'https://uj.cs2hun.hu/1v1';
      const third = await eloGuide.ensureGuide(client, { env: noEnv });
      const resent = ch1.store.get(third.messageId);
      check('ELO-magyarázat: ha a tartalom változik, nem szerkeszti („módosítva”), hanem újra kiküldi (képpel), a régit törli',
        third.status === 'reposted' && third.previousId === first.messageId && third.messageId !== first.messageId
        && ch1.log.sent.length === 2 && ch1.log.edits.length === 0 && ch1.log.deleted.includes(first.messageId) && ch1.store.size === 1
        && resent?.payload.files.length === 1 && JSON.stringify(nodes(resent.payload)).includes('https://uj.cs2hun.hu/1v1-elo')
        && (await eloGuide.trackedGuideId(arenaServer.guildId, ch1.id)) === third.messageId, JSON.stringify(third));
      check('ELO-magyarázat: újraküldés után megint nem nyúl hozzá', (await eloGuide.ensureGuide(client, { env: noEnv })).status === 'unchanged'
        && ch1.log.sent.length === 2 && ch1.log.edits.length === 0);
      await ch1.store.get(third.messageId).delete();
      const afterDelete = await eloGuide.ensureGuide(client, { env: noEnv });
      const afterDelete2 = await eloGuide.ensureGuide(client, { env: noEnv });
      check('ELO-magyarázat: ha valaki törölte, a bot nem teszi ki újra (a következő induláskor sem)',
        afterDelete.status === 'removed' && afterDelete2.status === 'removed' && ch1.log.sent.length === 2 && ch1.store.size === 0);
      check('ELO-magyarázat: ARENA_ELO_GUIDE_CHANNEL_ID=off kikapcsolja; csatorna vagy szerver nélkül nem küld',
        (await eloGuide.ensureGuide(client, { env: { ARENA_ELO_GUIDE_CHANNEL_ID: 'off' } })).status === 'disabled'
        && (await eloGuide.ensureGuide({ ...client, arenaServer: { ...arenaServer, statusChannelId: null } }, { env: noEnv })).status === 'disabled'
        && (await eloGuide.ensureGuide({ ...client, guilds: { cache: new Map() } }, { env: noEnv })).status === 'missing_guild');
      let notText = '';
      await eloGuide.ensureGuide(client, { env: { ARENA_ELO_GUIDE_CHANNEL_ID: '1440000000000000009' } }).catch((e) => { notText = e.message; });
      check('ELO-magyarázat: nem létező csatornánál hibát jelez (nem küld)', notText.includes('1440000000000000009'));

      // Másik szerver: kint van az 1. csatornában, aztán ARENA_ELO_GUIDE_CHANNEL_ID-val a 2.-ba költözik.
      const moveServer = { ...arenaServer, guildId: `${guildId}-elo-guide-2` };
      const guild2 = { id: moveServer.guildId, channels: guild.channels };
      const client2 = { arenaServer: moveServer, guilds: { cache: new Map([[guild2.id, guild2]]) } };
      const sentBefore = ch1.log.sent.length;
      const posted1 = await eloGuide.ensureGuide(client2, { env: noEnv });
      const moved = await eloGuide.ensureGuide(client2, { env: { ARENA_ELO_GUIDE_CHANNEL_ID: ch2.id } });
      check('ELO-magyarázat: másik csatornára állítva oda megy ki, és a régi példány törlődik',
        posted1.status === 'posted' && moved.status === 'posted' && ch1.log.sent.length === sentBefore + 1 && ch2.log.sent.length === 1
        && ch1.log.deleted.includes(posted1.messageId) && ch2.store.has(moved.messageId),
        JSON.stringify({ posted1, moved }));

      // A „ottfelejtett kártya” takarítás valódi kódja: a bot magyarázó üzenete a csatornában marad.
      const status = new ArenaServerService({ user: { id: 'bot' } }, { guildId: arenaServer.guildId, statusChannelId: ch2.id });
      const wiped = [];
      const botMessage = (id, components) => ({ id, author: { id: 'bot' }, components, embeds: [], delete: async () => { wiped.push(id); } });
      const strayCard = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent('## CS2 HUN 1V1 ARÉNA\nrégi kártya'));
      const removedCards = await status.removeStrayCards({ messages: { fetch: async () => new Collection([
        ['m-guide', botMessage('m-guide', ch2.store.get(moved.messageId).payload.components)],
        ['m-regi', botMessage('m-regi', [strayCard])],
      ]) } }, 'm-card');
      check('ELO-magyarázat: az állapotkártya takarítása a bot magyarázó üzenetét nem törli (a régi kártyát igen)',
        removedCards === 1 && wiped.join(',') === 'm-regi', JSON.stringify(wiped));

      // /admin aréna elo-magyarázat kamu interakcióval.
      const adminCommand = require(src('commands/admin.js'));
      const arenaGroup = adminCommand.data.toJSON().options.find((o) => o.name === 'arena');
      const sub = arenaGroup.options.find((o) => o.name === 'elo-magyarazat');
      check('/admin aréna elo-magyarázat: a parancs felépíthető (csatorna, ping), csak adminnak',
        sub && sub.options.map((o) => o.name).join(',') === 'csatorna,ping' && requiredLevel('arena elo-magyarazat') === STAFF_LEVELS.ADMIN,
        JSON.stringify(sub?.options?.map((o) => o.name)));
      const manual = makeChannel('1440000000000000003');
      const fakeInteraction = ({ ch = null, ping = null, client: itClient = { arenaServer } } = {}) => ({
        guildId: arenaServer.guildId,
        guild: { id: arenaServer.guildId, members: { cache: new Map() } },
        user: { id: 'u-admin' },
        member: { permissions: { has: (flag) => flag === PermissionFlagsBits.Administrator }, roles: { cache: new Map() } },
        client: itClient,
        options: { getChannel: () => ch, getBoolean: (name) => (name === 'ping' ? ping : null) },
        replied: false,
        deferred: false,
        replies: [],
        async reply(payload) { this.replied = true; this.replies.push(payload); },
        async editReply(payload) { this.replies.push(payload); },
        async followUp(payload) { this.replies.push(payload); },
      });
      const handler = arenaTools.handlers['arena elo-magyarazat'];
      const preview = fakeInteraction();
      await handler(preview, ui.createResponder(preview));
      const previewCard = preview.replies.find((p) => p.files?.length === 1);
      check('elo-magyarázat csatorna nélkül: csak a kiadó látja (ephemeral), a teljes kártya a képpel',
        manual.log.sent.length === 0 && previewCard && (previewCard.flags & MessageFlags.Ephemeral) && (previewCard.flags & MessageFlags.IsComponentsV2)
        && textsOf(previewCard).join('\n').includes('±7,6') && JSON.stringify(preview.replies.at(-1)).includes('csak te látod'));
      const toChannel = fakeInteraction({ ch: manual });
      await handler(toChannel, ui.createResponder(toChannel));
      check('elo-magyarázat csatornával: oda megy ki ping nélkül, és a válasz linkel rá',
        manual.log.sent.length === 1 && manual.log.sent[0].allowedMentions.parse.length === 0 && !(manual.log.sent[0].flags & MessageFlags.Ephemeral)
        && JSON.stringify(toChannel.replies.at(-1)).includes('<#1440000000000000003>'));
      let refused = '';
      const pingNoChannel = fakeInteraction({ ping: true });
      await handler(pingNoChannel, ui.createResponder(pingNoChannel)).catch((e) => { refused = e.message; });
      check('elo-magyarázat: ping csatorna nélkül nem megy, hibaüzenettel', refused.includes('csatornát') && manual.log.sent.length === 1);
      const live = fakeInteraction({ ch: manual, ping: true });
      await handler(live, ui.createResponder(live));
      check('elo-magyarázat pinggel: @everyone-nal megy ki', manual.log.sent.length === 2 && manual.log.sent[1].allowedMentions.parse.includes('everyone')
        && textsOf(manual.log.sent[1])[0] === '@everyone');

      // A #1v1-szerver csatornába kézzel küldött példány lesz a követett (frissülő) példány, és az állapotkártya alá kerül
      // (a tulajdonos, 2026-12-16: „ez után jöjjön csak a CS2 HUN 1V1 ARÉNA rész”). Itt a korábbi példányt már törölték.
      const cardCalls = [];
      const trackedClient = { arenaServer: { ...arenaServer, updateCard: async ({ force }) => { cardCalls.push(force); } }, guilds: client.guilds };
      const sentBeforeTracked = ch1.log.sent.length;
      const adopt = fakeInteraction({ ch: ch1, client: trackedClient });
      await handler(adopt, ui.createResponder(adopt));
      const adoptedId = await eloGuide.trackedGuideId(arenaServer.guildId, ch1.id);
      check('elo-magyarázat a #1v1-szerver csatornába: ez lesz a frissülő példány (a „törölve” jelző megszűnik), és a kártya alá kerül',
        ch1.log.sent.length === sentBeforeTracked + 1 && adoptedId && ch1.store.has(adoptedId) && cardCalls.join(',') === 'true'
        && (await eloGuide.ensureGuide(trackedClient, { env: noEnv })).status === 'unchanged'
        && JSON.stringify(adopt.replies.at(-1)).includes('magától frissülő'), JSON.stringify({ adoptedId, cardCalls }));
      const again = fakeInteraction({ ch: ch1, client: trackedClient });
      await handler(again, ui.createResponder(again));
      const againId = await eloGuide.trackedGuideId(arenaServer.guildId, ch1.id);
      check('elo-magyarázat újra a #1v1-szerver csatornába: az előző példány lekerül, csak egy marad',
        againId && againId !== adoptedId && !ch1.store.has(adoptedId) && ch1.store.has(againId) && ch1.store.size === 1 && cardCalls.length === 2,
        JSON.stringify({ adoptedId, againId, size: ch1.store.size }));
      check('elo-magyarázat másik csatornába: nem a követett példány (a #1v1-szerver példánya marad)',
        (await eloGuide.postTracked(trackedClient, manual, {})).tracked === false && (await eloGuide.trackedGuideId(arenaServer.guildId, ch1.id)) === againId
        && (await eloGuide.trackedGuideId(arenaServer.guildId, manual.id)) === null);
    }
  });

  // ELO 3 (2026-12-08): a meglévő adatok megtartása, farmolás, a párosítás értéke, nullázás, séma.
  await section('E13 ELO 3: átállás a meglévő adatokkal, farmolás, párosítási érték, nullázás', async () => {
    const g = `${guildId}-elo3`;
    const r = new ArenaRatings({ guildId: g });
    const row = (id) => raw().get(`SELECT elo, best_elo AS bestElo, wins, losses, rank_tier AS tier, skill, skill_rd AS rd, skill_vol AS vol,
      skill_at AS at FROM arena_players WHERE guild_id = ? AND steam_id64 = ?`, g, id);
    const columns = (await raw().all('PRAGMA table_info(arena_players)')).map((column) => column.name);
    check('séma: az arena_players táblában a skill, skill_rd, skill_vol, skill_at oszlop (a régiek megvannak)',
      ['skill', 'skill_rd', 'skill_vol', 'skill_at', 'elo', 'best_elo', 'rank_tier'].every((name) => columns.includes(name)), columns.join(','));

    // Átállás: az ELO 3 előtti játékos (tudásérték nélkül) ELO-ja és rangja nem változik, csak a párbaj szerint.
    await seedPlayer(ID.anna, 908, 'Anna', g, 600, { settled: false });
    await seedPlayer(ID.bela, 700, 'Béla', g, 400, { settled: false });
    await raw().run('UPDATE arena_players SET rank_tier = 14 WHERE guild_id = ? AND steam_id64 = ?', g, ID.anna);
    const top = (await r.getLeaderboard(5)).map((p) => `${p.name}:${p.elo}:${p.tier}`).join(',');
    check('átállás előtt: a toplista és a rang a régi (nincs nullázás)', top === 'Anna:908:14,Béla:700:11', top);
    const before = await r.getPlayer(ID.anna);
    check('a párosítás értéke átállás előtt a mostani ELO', before.matchRating === 908 && (await r.getPlayer(ID.bela)).matchRating === 700,
      JSON.stringify(before));
    const first = await r.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'e3-1' });
    const anna = await row(ID.anna);
    const bela = await row(ID.bela);
    check('átállás: az első párbaj a mostani ELO-ból számol (az esélyes Anna +3,4, a 400 párbajos Béla −4), a tudásérték eltárolva',
      first.rated && first.change === 3.4 && first.loss === 4 && Number(anna.elo) === 911 && Number(bela.elo) === 696 && Math.abs(Number(anna.skill) - 911) < 1
      && Math.abs(Number(bela.skill) - 696) < 1 && Number(anna.rd) < 60 && Number(anna.tier) === 14, JSON.stringify([first, anna, bela]));
    const firstFeed = r.getDuelFeed(0).duels.at(-1);
    check('a hírfolyamban a két új tudásérték (a plugin párosításához)', firstFeed?.winnerSkill === 911 && firstFeed?.loserSkill === 696, JSON.stringify(firstFeed));

    // Két friss fiók farmolja egymást (a 2026-12-08-i éles adatokban: 129–0): a 10. után nem ér pontot, a győztes 250 alatt marad.
    const farmer = '76561197960261001';
    const alt = '76561197960261002';
    const farm = [];
    for (let i = 0; i < 129; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      farm.push(await r.recordDuel({ winner: { steamId64: farmer, name: 'Farm I' }, loser: { steamId64: alt, name: 'Farm II' }, weapon: 'deagle', headshot: true, eventKey: `farm-${i}` }));
    }
    const farmRow = await row(farmer);
    // 2026-12-09 óta a nagy különbség szabálya ('gap') már a 10. előtt megállítja: amint a győztes tudásértéke elhúz.
    check('farmolás (két friss fiók, 129–0): legfeljebb az első 10 számít, utána egyoldalú vagy nagy különbség, a győztes ELO-ja 250 alatt (ELO 2: ~490), a győzelmek mind bekerülnek',
      farm.filter((x) => x.rated).length <= 10 && farm.slice(10).every((x) => !x.rated && ['one-sided', 'gap'].includes(x.unratedReason))
      && Number(farmRow.elo) < 250 && Number(farmRow.wins) === 129, `${farmRow.elo} ELO, ${farmRow.wins} győzelem, számított: ${farm.filter((x) => x.rated).length}`);
    await env.advance(25 * 60 * 60 * 1000);
    const nextDay = await r.recordDuel({ winner: { steamId64: farmer, name: 'Farm I' }, loser: { steamId64: alt, name: 'Farm II' }, weapon: 'deagle', eventKey: 'farm-next' });
    await env.advance(8 * 24 * 60 * 60 * 1000);
    const nextWeek = await r.recordDuel({ winner: { steamId64: farmer, name: 'Farm I' }, loser: { steamId64: alt, name: 'Farm II' }, weapon: 'deagle', eventKey: 'farm-week' });
    check('másnap sem számít (7 napos ablak); 8 nap múlva igen, de felzárkózás nélkül (60 napon belül már 10 számított) alig ér valamit',
      ['one-sided', 'gap'].includes(nextDay.unratedReason) && (!nextWeek.rated || nextWeek.change <= 10), JSON.stringify([nextDay, nextWeek]));

    // A párosítás értéke a pluginnak (GET /players): a tudásérték, a még nem játszotté az újoncok kezdőértéke (500).
    const players = await r.getPlayers([farmer, alt, '76561197960269999']);
    check('párosítási érték: a farmoló fölfelé, a farmolt lefelé ment, az ismeretlen 500', players.get(farmer).matchRating > 600
      && players.get(alt).matchRating < 400 && players.get('76561197960269999') === null, JSON.stringify([...players.entries()].map(([id, p]) => [id, p?.matchRating])));

    // Kézi nullázás: az ELO 0, a tudásérték megmarad, bizonytalanabbnak jelölve (a tulajdonos döntése, 2026-12-08).
    const annaBefore = await row(ID.anna);
    const belaBefore = await row(ID.bela);
    await raw().run('UPDATE arena_players SET skill = NULL, skill_rd = NULL WHERE guild_id = ? AND steam_id64 = ?', g, ID.bela);
    await r.resetAllRatings({ reason: 'próba: ELO 3 nullázás' });
    const annaAfter = await row(ID.anna);
    const belaAfter = await row(ID.bela);
    check('nullázás: az ELO 0 és 0–0, a tudásérték marad (bizonytalanság ≥ 150); a tudásérték nélküli is megkapja a régi ELO-jából',
      Number(annaAfter.elo) === 0 && Number(annaAfter.wins) === 0 && Math.abs(Number(annaAfter.skill) - Number(annaBefore.skill)) < 1e-6
      && Number(annaAfter.rd) >= 150 && Number(belaAfter.skill) === Number(belaBefore.elo) && Number(belaAfter.rd) >= 150, JSON.stringify([annaAfter, belaAfter]));
    const back = await r.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' }, loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'e3-back' });
    check('nullázás után a látható ELO felzárkózik (az első győzelem +12 fölött), a párosítás az első perctől a tudásérték szerint',
      back.change > 12 && (await r.getPlayer(ID.anna)).matchRating > 850, JSON.stringify(back));
    check('ugyanaz az esemény másodszor nem számít (nincs dupla pontozás)', (await r.recordDuel({ winner: { steamId64: ID.anna, name: 'Anna' },
      loser: { steamId64: ID.bela, name: 'Béla' }, weapon: 'ak47', eventKey: 'e3-back' })).status === 'duplicate'
      && Number((await row(ID.anna)).wins) === 1);
  });

  // A top játékos panasza (2026-12-09, BATSHIT 849 vs. 425): „csomószor nyer, 0 vagy +1, ha veszít, −17”. 2026-12-09 és
  // 12-15 között, ha valamelyik fél esélye legalább 85% volt, a párbaj nem számított (a topjátékosok győzelmeinek fele így
  // elveszett). ELO 4 (2026-12-15): tizedes ponttal ez is számít (az esélyes kis pontot kap, a meglepetés sem −17), csak
  // bónusz nem jár, és a győzelmi sorozatba nem számít; 85% alatt a győzelem továbbra is legalább +1.
  await section('E13b nagy különbség (ELO 4): 85% fölött is számít, tizedes ponttal, bónusz nélkül; alatta a győzelem legalább +1', async () => {
    const g = `${guildId}-gap`;
    const r = new ArenaRatings({ guildId: g });
    const row = (id) => raw().get('SELECT elo, elo_frac, wins, losses, skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, id);
    const top = '76561197960263001';
    const weak = '76561197960263002';
    const mid = '76561197960263003';
    await seedPlayer(top, 849, 'Top', g, SETTLED);
    await seedPlayer(weak, 425, 'Gyenge', g, SETTLED);
    await seedPlayer(mid, 650, 'Közép', g, SETTLED);
    const duelOf = (w, l, key, extra = {}) => r.recordDuel({ winner: { steamId64: w }, loser: { steamId64: l }, weapon: 'ak47', eventKey: key, ...extra });

    const win = await duelOf(top, weak, 'gap-1', { headshot: true });
    const loss = await duelOf(weak, top, 'gap-2');
    const topRow = await row(top);
    const weakRow = await row(weak);
    check('849 vs 425: számít, de távoli: az esélyes győzelme kis tört pont (nem 0 és nem „nem számít”), a fejlövés bónusza elmarad',
      win.rated && win.far && !win.unratedReason && win.change > 0.5 && win.change < 2 && win.bonus === 0 && win.headshot
      && Math.abs(win.loss - win.change) < 0.2 && win.expected >= 0.85 && !win.streakCounted, JSON.stringify(win));
    check('849 vs 425, meglepetés: számít, az esélyes legfeljebb 13-at veszít (nincs többé −17), a gyengébb ugyanannyit kap',
      loss.rated && loss.far && loss.loss > 10 && loss.loss <= 13 && Math.abs(loss.change - loss.loss) < 0.2, JSON.stringify(loss));
    check('a pontok összege (a tört résszel) nem változik, a győzelmek és vereségek bekerülnek', exactElo(topRow) + exactElo(weakRow) === 849 + 425
      && Number(topRow.wins) === 1 + Math.floor(SETTLED / 2) && Number(topRow.losses) === 1 + SETTLED - Math.floor(SETTLED / 2),
      JSON.stringify([topRow, weakRow]));
    check('a tudásérték nagy különbségnél is tanul (a meglepetés-vereség lejjebb viszi az esélyest)', Number(topRow.skill) < 849 && Number(weakRow.skill) > 425,
      JSON.stringify([topRow.skill, weakRow.skill]));
    const feedItem = r.getDuelFeed(0).duels.find((duel) => duel.winner === top && duel.loser === weak);
    check('a hírfolyamban: számított, távoli (far), az esély és a pontos pont a pluginnak', feedItem?.rated === true && feedItem.far === true
      && feedItem.chance >= 0.85 && feedItem.points === win.change && feedItem.lossPoints === win.loss && feedItem.bonus === 0
      && feedItem.unratedReason === null, JSON.stringify(feedItem));

    // 200 pont különbség (~76%): számít, az esélyes győzelme legalább +1 (eddig 75% fölött 0 is lehetett).
    const close = await duelOf(top, mid, 'gap-3');
    check('849 vs 650: számít, az esélyes győzelme legalább +1', close.rated && close.change >= 1 && close.loss >= 1, JSON.stringify(close));
    const upset = await duelOf(mid, top, 'gap-4');
    check('849 vs 650, meglepetés: számít, az esélyes vereségéért legfeljebb 14 jár (a táblázat: 200-nál −12, a felzárkózással)', upset.rated
      && upset.loss <= 14 && upset.change >= 1, JSON.stringify(upset));

    // Közvetlenül a pontozó: a határ szimmetrikus, egy még bizonytalan játékosnál ritkábban teljesül.
    const known = (skill) => ({ elo: skill, skill, skillRd: arenaSkill.RD_MIN, skillVol: arenaSkill.VOL_START, skillAt: Date.now() });
    check('a határ (ismert játékosok, 85% ≈ 310 pont): 320 pont különbség már nem számít, 300 még igen; mindkét sorrendben ugyanaz',
      arenaSkill.mismatch({ winner: known(900), loser: known(580) }) && arenaSkill.mismatch({ winner: known(580), loser: known(900) })
      && !arenaSkill.mismatch({ winner: known(900), loser: known(600) }) && !arenaSkill.mismatch({ winner: known(600), loser: known(900) }));
    check('bizonytalan újonc (500, ±300) egy 800-as ellen még számít (az esély közelebb van 50%-hoz)',
      !arenaSkill.mismatch({ winner: known(800), loser: { elo: 0, skill: 500, skillRd: 300, skillVol: arenaSkill.VOL_START, skillAt: Date.now() } }));
  });

  await section('E13c stílusbónusz: késes ölés +3, noscope +2, tiszta győzelem +1 (a vesztestől), a plugin jelzéséből', async () => {
    const g = `${guildId}-style`;
    const r = new ArenaRatings({ guildId: g });
    const ingest = new ArenaLogIngest({ ratings: r });
    ingest.styleWaitMs = 300;
    for (const [id, name] of [[ID.anna, 'Anna'], [ID.bela, 'Béla'], [ID.cili, 'Cili'], [ID.dani, 'Dani']]) {
      // eslint-disable-next-line no-await-in-loop
      await seedPlayer(id, 1000, name, g, SETTLED);
    }
    // A látható ELO a tört résszel (ELO 4).
    const eloOf = async (id) => exactElo(await raw().get('SELECT elo, elo_frac FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, id));
    const near = (a, b) => Math.abs(a - b) < 0.05;
    const at = (time) => `12/09/2026 - ${time} - `;
    const startAt = (time) => `12/09/2026 - ${time}`;
    const timedKill = (time, attacker, victim, weapon = 'ak47', mods = '') => `${at(time)}${attacker} [1 2 3] killed ${victim} [4 5 6] with "${weapon}"${mods ? ` (${mods})` : ''}`;
    await ingest.ingestText(world('Round_Start'));

    check('rossz kill-jelzés: elutasítva (nem a pár tagja nyert, nincs idő)',
      ingest.noteDuelKill({ a: ID.anna, b: ID.bela, winner: ID.cili, knife: true, serverTime: startAt('19:00:00.000') }) === false
      && ingest.noteDuelKill({ a: ID.anna, b: ID.bela, winner: ID.anna, knife: true }) === false);

    // 1. Késes ölés lőfegyveres körben, sebzés nélkül: +3 +1 a vesztestől; a jelzés a naplósor előtt jön.
    const anna0 = await eloOf(ID.anna);
    const bela0 = await eloOf(ID.bela);
    ingest.noteDuelStart({ a: ID.anna, b: ID.bela, styleSignal: true, serverTime: startAt('19:00:00.000') });
    ingest.noteDuelKill({ a: ID.anna, b: ID.bela, winner: ID.anna, knife: true, flawless: true, serverTime: startAt('19:00:00.000') });
    const [knife] = await ingest.ingestText(timedKill('19:00:04.000', players.anna(), players.bela(), 'knife'));
    check('késes ölés + tiszta győzelem: +3 +1 bónusz, a vesztes fizeti (nullaösszegű)', knife.rated && knife.bonus === 4
      && knife.bonuses?.knife === 3 && knife.bonuses?.flawless === 1 && knife.bonuses?.noscope === 0
      && near((await eloOf(ID.anna)) - anna0, knife.change + 4) && near(bela0 - (await eloOf(ID.bela)), knife.loss)
      && near(knife.loss, knife.change + 4), JSON.stringify(knife));
    const logged = await raw().get('SELECT rated, elo_change AS eloChange, loser_change AS loserChange FROM arena_duels WHERE guild_id = ? ORDER BY id DESC LIMIT 1', g);
    check('a naplóban: rated = 20 + 4, az elo_change a bónusszal együtt, tized pontokban', Number(logged.rated) === 24
      && Number(logged.eloChange) === Math.round((knife.change + 4) * 10) && Number(logged.loserChange) === Math.round(knife.loss * 10), JSON.stringify(logged));
    const feed = r.getDuelFeed(0).duels.at(-1);
    check('a hírfolyamban a bónusz részei (a plugin így írja ki); a gain/loss az egész ELO változása (1000 → 1011,6; 1000 → 988,4)',
      feed.bonus === 4 && feed.bonuses?.knife === 3 && feed.points === knife.change && feed.lossPoints === knife.loss && feed.gain === 11 && feed.loss === 12,
      JSON.stringify(feed));

    // 2. Noscope + fejlövés; a jelzés a naplósor UTÁN jön (a feldolgozás megvárja).
    ingest.noteDuelStart({ a: ID.cili, b: ID.dani, styleSignal: true, serverTime: startAt('19:01:00.000') });
    const pending = ingest.ingestText(timedKill('19:01:03.000', players.cili(), players.dani(), 'awp', 'headshot'));
    await env.advance(50);
    ingest.noteDuelKill({ a: ID.cili, b: ID.dani, winner: ID.cili, noscope: true, serverTime: startAt('19:01:00.000') });
    const [noscope] = await pending;
    check('noscope + fejlövés, késve érkező jelzéssel: +2 +1', noscope.rated && noscope.bonus === 3 && noscope.bonuses?.noscope === 2
      && noscope.bonuses?.headshot === 1 && noscope.bonuses?.flawless === 0, JSON.stringify(noscope));

    // 3. Nem jön jelzés (elveszett): legfeljebb styleWaitMs várakozás, utána bónusz nélkül (a fejlövés marad).
    ingest.noteDuelStart({ a: ID.anna, b: ID.cili, styleSignal: true, serverTime: startAt('19:02:00.000') });
    const lostPending = ingest.ingestText(timedKill('19:02:03.000', players.anna(), players.cili('TERRORIST'), 'ak47', 'headshot'));
    await env.advance(400);
    const [lost] = await lostPending;
    check('elveszett jelzés: rövid várakozás után számít, csak a fejlövés-bónusszal', lost.rated && lost.bonus === 1,
      JSON.stringify(lost));

    // 4. Régi plugin (nincs styleSignal): nem vár, nincs stílusbónusz.
    ingest.noteDuelStart({ a: ID.bela, b: ID.dani, serverTime: startAt('19:03:00.000') });
    // (Ha várna, a virtuális óra miatt a próba itt elakadna.)
    const [old] = await ingest.ingestText(timedKill('19:03:03.000', players.bela(), players.dani('CT')));
    check('régi plugin: nem vár, nincs bónusz', old.rated && old.bonus === 0, JSON.stringify(old));

    // 5. A jelzés a másik játékost mondja győztesnek: nem erről az ölésről szól, nem jár.
    ingest.noteDuelStart({ a: ID.anna, b: ID.dani, styleSignal: true, serverTime: startAt('19:04:00.000') });
    ingest.noteDuelKill({ a: ID.anna, b: ID.dani, winner: ID.dani, knife: true, serverTime: startAt('19:04:00.000') });
    const [mismatchWinner] = await ingest.ingestText(timedKill('19:04:03.000', players.anna(), players.dani()));
    check('más győztesre szóló jelzés: nincs bónusz', mismatchWinner.rated && mismatchWinner.bonus === 0, JSON.stringify(mismatchWinner));

    // 6. Közvetlenül a pontozó: a vesztes csak egészben fizetheti a bónuszt (a 0-s padlónál kimarad).
    const known = (elo) => ({ elo, skill: 1000, skillRd: arenaSkill.RD_MIN, skillVol: arenaSkill.VOL_START, skillAt: Date.now() });
    const poor = arenaSkill.duelPoints({ winner: known(1000), loser: known(4), style: { knife: true, flawless: true }, headshotBonus: true });
    check('a padlón: amit a vesztes nem tud egészben kifizetni, kimarad (4 ELO: a győzelem és a kés nem fér bele mind)',
      poor.loss <= 4 && poor.gain === poor.base + poor.bonus && poor.bonus === poor.bonuses.knife + poor.bonuses.noscope + poor.bonuses.headshot + poor.bonuses.flawless,
      JSON.stringify(poor));

    // 7. Távoli párbajban (≥ 85%: nagy különbség) nincs bónusz, a pont kicsi.
    await seedPlayer('76561197960264001', 300, 'Gyenge', g, SETTLED);
    const gap = await r.recordDuel({ winner: { steamId64: ID.anna }, loser: { steamId64: '76561197960264001' }, weapon: 'knife', eventKey: 'style-gap',
      style: { knife: true, flawless: true }, headshot: true });
    check('nagy különbségnél (távoli, számít) nincs bónusz, a győzelem kis tört pont', gap.rated && gap.far && gap.bonus === 0
      && Object.values(gap.bonuses ?? {}).every((value) => value === 0) && gap.change < 1, JSON.stringify(gap));

    // 8. A sorozat a bónusz nélküli győzelmi ponttal számol (a 14-es sor: elo_change − 4).
    const streaks = require(src('services/arenaStreaks.js'));
    check('sorozat / heti király: a stílusbónuszos sor pontja a bónusz nélkül', streaks.kingRow({ id: 9, winnerId: 1, loserId: 2, rated: 14, eloChange: 9, headshot: 0, occurredAt: 5 }).pts === 5);
    const v4King = streaks.kingRow({ id: 10, winnerId: 1, loserId: 2, rated: 24, eloChange: 116, headshot: 0, occurredAt: 6 });
    const farKing = streaks.kingRow({ id: 11, winnerId: 1, loserId: 2, rated: 30, eloChange: 13, headshot: 1, occurredAt: 7 });
    check('ELO 4 sor (24: tized pontok, bónusz 4): a pont 7,6; a távoli sor (30) a heti királyba nem számít',
      v4King.rated && Math.abs(v4King.pts - 7.6) < 1e-9 && !farKing.rated && farKing.pts === 0, JSON.stringify([v4King, farKing]));

    // A végpont: POST kill.
    const token = 'k'.repeat(20) + 'B_c-123456';
    const port = await freePort();
    const receiver = new ArenaLogReceiver({ token, port, host: '127.0.0.1', serverAddress: '127.0.0.1:27015', ingest, api: r });
    await settle(receiver.start());
    const post = (body) => request(port, `/cs2-api/${token}/duel`, JSON.stringify(body));
    check('POST kill: 200; rossz győztes: 400',
      (await post({ type: 'kill', a: ID.anna, b: ID.bela, winner: ID.anna, knife: true, at: startAt('19:05:00.000') })).status === 200
      && (await post({ type: 'kill', a: ID.anna, b: ID.bela, winner: ID.cili, at: startAt('19:05:00.000') })).status === 400);
    await receiver.stop();
  });

  // ELO 4 (2026-12-15): a tizedes pontok a tört részben (elo_frac) gyűlnek, a látható ELO az egész rész; a távoli (≥ 85%)
  // párbaj sem a győztes, sem a vesztes sorozatához nem számít (nem növeli, nem szakítja meg).
  await section('E13d ELO 4: a tört pontok gyűlnek, a távoli párbaj a sorozaton kívül marad', async () => {
    const g = `${guildId}-elo4`;
    const r = new ArenaRatings({ guildId: g });
    const top = '76561197960265001';
    const weak = '76561197960265002';
    const mids = ['76561197960265003', '76561197960265004', '76561197960265005'];
    await seedPlayer(top, 900, 'Top', g, SETTLED);
    await seedPlayer(weak, 480, 'Gyenge', g, SETTLED);
    for (const [i, id] of mids.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await seedPlayer(id, 880, `Közép ${i + 1}`, g, SETTLED);
    }
    const row = (id) => raw().get('SELECT elo, elo_frac, skill FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', g, id);
    let n = 0;
    const duel = (winner, loser, extra = {}) => {
      n += 1;
      return r.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `e4-${n}`, ...extra });
    };

    // 1. Öt távoli győzelem: mind kis tört pont; összeadva a tört részben gyűlnek, a látható ELO az egész rész.
    const wins = [];
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      wins.push(await duel(top, weak));
    }
    const sum = Math.round(wins.reduce((total, x) => total + x.change, 0) * 10) / 10;
    const topRow = await row(top);
    check('öt távoli győzelem: mind számít, kis tört pont (1 alatt is lehet), nincs 0 pont és nincs „nem számít”',
      wins.every((x) => x.rated && x.far && !x.unratedReason && x.change > 0 && x.change < 2), wins.map((x) => x.change).join(','));
    check('a tört pontok összeadódnak: az ELO a tört résszel 900 + az összeg, a látható ELO az egész rész',
      exactElo(topRow) === Math.round((900 + sum) * 10) / 10 && Number(topRow.elo) === Math.floor(900 + sum + 1e-9)
      && (topRow.elo_frac === null || (topRow.elo_frac > 0 && topRow.elo_frac < 1)), JSON.stringify({ sum, topRow }));
    const player = await r.getPlayer(top);
    check('a profil és a tábla egész ELO-t mutat', player.elo === Number(topRow.elo) && Number.isInteger(player.elo), JSON.stringify(player));
    const zeroSum = exactElo(await row(weak)) + exactElo(topRow);
    check('a két játékos pontjainak összege (a tört résszel) nem változik', zeroSum === 900 + 480, String(zeroSum));

    // 2. A sorozat: Top 3 győzelem a hozzá közeli ellenfelek ellen (számít), aztán kikap a gyengétől (távoli meglepetés):
    // a sorozat nem szakad meg, a gyenge győzelme sem indít sorozatot; a következő közeli győzelem a 4.
    const streakRun = [];
    for (const id of mids) {
      // eslint-disable-next-line no-await-in-loop
      streakRun.push(await duel(top, id));
    }
    check('közeli ellenfelek ellen a sorozat nő: 1, 2, 3', streakRun.map((x) => x.streak).join(',') === '1,2,3'
      && streakRun.every((x) => x.rated && !x.far && x.streakCounted), streakRun.map((x) => `${x.streak}:${x.change}:${x.far}`).join(','));
    const upset = await duel(weak, top);
    check('távoli meglepetés: számít (a gyenge sokat kap, az esélyes ugyanannyit veszít), de a sorozatba nem számít, és nem szakít meg',
      upset.rated && upset.far && upset.change > 8 && upset.streakCounted === false && upset.brokenStreak === 0, JSON.stringify(upset));
    const next = await duel(top, mids[0]);
    check('a távoli vereség után a következő közeli győzelem a sorozat 4. tagja', next.streak === 4 && next.streakCounted, JSON.stringify(next));
    const breaker = await duel(mids[1], top);
    check('a közeli (nem távoli) vereség megszakítja: brokenStreak = 4', breaker.rated && !breaker.far && breaker.brokenStreak === 4, JSON.stringify(breaker));

    // 3. A naplóban az ELO 4 kódok: 30 (távoli), 20 (közeli), a változás tized pontokban.
    const codes = (await raw().all('SELECT rated, elo_change AS eloChange FROM arena_duels WHERE guild_id = ? ORDER BY id', g));
    check('napló: 5 × 30 (távoli győzelem), 3 × 20, 30 (a meglepetés), 20, 20; az elo_change a tized pont',
      codes.map((x) => Number(x.rated)).join(',') === '30,30,30,30,30,20,20,20,30,20,20'
      && Number(codes[0].eloChange) === Math.round(wins[0].change * 10), JSON.stringify(codes));

    // 4. A pontozó: 85% alatt a győzelem legalább +1, fölötte lehet kevesebb (de 0-nál több).
    const known = (skill) => ({ elo: skill, skill, skillRd: arenaSkill.RD_MIN, skillVol: arenaSkill.VOL_START, skillAt: Date.now() });
    const below = arenaSkill.duelPoints({ winner: known(900), loser: known(620) });
    const above = arenaSkill.duelPoints({ winner: known(900), loser: known(450) });
    check('85% alatt legalább +1 (a 280 pontos különbség is), fölötte tört (0 < pont < 1,5)',
      !below.far && below.gain >= 1 && above.far && above.gain > 0 && above.gain < 1.5, JSON.stringify([below.gain, below.expected, above.gain, above.expected]));
    check('a pont mindig tizedre kerek', [below.gain, below.loss, above.gain, above.loss].every((x) => Math.abs(x * 10 - Math.round(x * 10)) < 1e-9));
  });

  await section('E14 győzelmi sorozat ELO nélkül: számolás, megszakítás, hírfolyam, heti királyok (arenaStreaks.js)', async () => {
    const streaks = require(src('services/arenaStreaks.js'));
    const g = `${guildId}-streak`;
    const r = new ArenaRatings({ guildId: g });
    const others = ['76561197960262001', '76561197960262002', '76561197960262003', '76561197960262004', '76561197960262005'];
    await seedPlayer(ID.anna, 1000, 'Anna', g, SETTLED);
    for (const [i, id] of others.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await seedPlayer(id, 1000, `Ellenfél ${i + 1}`, g, SETTLED);
    }
    let n = 0;
    const duel = (winner, loser, extra = {}) => {
      n += 1;
      return r.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `st-${n}`, ...extra });
    };
    // Anna 10-szer nyer egymás után, 5 különböző ellenfél ellen (páronként 2: a farmolás elleni szabály nem szól bele).
    const run = [];
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      run.push(await duel(ID.anna, others[i % 5]));
    }
    check('a sorozat a pontot hozó győzelmekkel nő: 1, 2, … 10 (mind számított, a nyeremény legalább 1)',
      run.map((x) => x.streak).join(',') === '1,2,3,4,5,6,7,8,9,10' && run.every((x) => x.rated && x.streakCounted && x.change >= 1),
      run.map((x) => `${x.streak}:${x.change}`).join(','));
    check('a sorozat nem ad ELO-t (nincs sorozatbónusz), a nyeremény nem nő', run.every((x, i) => x.streakBonus === 0 && (i === 0 || x.change <= run[i - 1].change)),
      run.map((x) => x.change).join(','));
    const feed = r.getDuelFeed(0).duels;
    check('hírfolyam: a győztes sorozata (streak), a megszakított sorozat 0, kredit nélkül (nincs streakRewards)',
      feed.map((x) => x.streak).join(',') === '1,2,3,4,5,6,7,8,9,10' && feed.every((x) => x.brokenStreak === 0 && x.streakCredits === 0),
      JSON.stringify(feed.at(-1)));

    // Egy teljesen új ellenfél legyőzése (ELO 4: távoli, ≥ 85%; számít, de kis tört ponttal és bónusz nélkül): nem viszi
    // tovább a sorozatot (új fiókokkal nem lehet gyűjteni), de nem is szakítja meg.
    const fresh = await duel(ID.anna, '76561197960262099');
    check('új ellenfél (nagy különbség, távoli): a sorozat marad 10 (nem nő), a győzelem kis tört pont, az ellenfél kalibrálódik', fresh.rated && fresh.far
      && fresh.change < 1 && fresh.loserCalibrating === true && fresh.streakCounted === false && fresh.streak === 10, JSON.stringify(fresh));
    const fresh2 = await duel(ID.anna, '76561197960262098', { headshot: true });
    check('új ellenfél fejlövéssel: bónusz nélkül, a sorozatba nem számít (a fejlövéskirályba sem: kingRow, lent)', fresh2.headshot && fresh2.far
      && fresh2.bonus === 0 && fresh2.change < 1 && fresh2.streak === 10 && fresh2.streakCounted === false, JSON.stringify(fresh2));

    const freshFeed = r.getDuelFeed(0).duels.slice(-2);
    check('a hírfolyamban ilyenkor a sorozat 0 (a plugin nem hirdeti ki újra a 10-et)', freshFeed.length === 2
      && freshFeed.every((x) => x.streak === 0 && x.brokenStreak === 0), JSON.stringify(freshFeed.map((x) => x.streak)));

    // AFK-vereség: nem szakítja meg.
    await duel(others[0], ID.anna, { afk: true });
    const afterAfk = await duel(ID.anna, others[1]);
    check('AFK-vereség (nem számít) nem szakítja meg: a következő győzelem a 11.', afterAfk.streak === 11, JSON.stringify(afterAfk));

    // A számított vereség megszakítja: a győztes hírfolyam-sorában a megszakított hossz.
    const breaker = await duel(others[2], ID.anna);
    check('megszakítás: a győztesnél brokenStreak = 11, a saját sorozata 1', breaker.rated && breaker.brokenStreak === 11 && breaker.streak === 1,
      JSON.stringify(breaker));
    const restart = await duel(ID.anna, others[3]);
    check('a megszakítás után elölről: 1', restart.streak === 1 && r.getDuelFeed(0).duels.find((x) => x.brokenStreak === 11)?.streak === 1,
      JSON.stringify(restart));

    // Nem számított párbaj (párkorlát): sem nem növeli, sem nem szakítja meg.
    const gl = `${guildId}-streak-limit`;
    const limited = new ArenaRatings({ guildId: gl, pairDailyLimit: 1 });
    await seedPlayer(ID.bela, 1000, 'Béla', gl, SETTLED);
    await seedPlayer(ID.cili, 1000, 'Cili', gl, SETTLED);
    await seedPlayer(ID.dani, 1000, 'Dani', gl, SETTLED);
    const lim = (winner, loser) => {
      n += 1;
      return limited.recordDuel({ winner: { steamId64: winner, name: 'W' }, loser: { steamId64: loser, name: 'L' }, weapon: 'ak47', eventKey: `st-${n}` });
    };
    const l1 = await lim(ID.bela, ID.cili);
    const l2 = await lim(ID.bela, ID.cili);
    const l3 = await lim(ID.cili, ID.bela);
    const l4 = await lim(ID.bela, ID.dani);
    check('nem számított győzelem (párkorlát) nem növeli, nem számított vereség nem szakítja meg: 1, (1), –, 2',
      l1.streak === 1 && l2.rated === false && l2.streakCounted === false && l3.rated === false && l3.brokenStreak === 0 && l4.streak === 2,
      JSON.stringify([l1.streak, l2.streak, l3.brokenStreak, l4.streak]));

    // Kézi nullázás (szezonváltás): a sorozat elölről indul.
    await env.advance(60_000);
    await limited.resetAllRatings({ reason: 'próba: sorozat nullázás' });
    const afterReset = await lim(ID.bela, ID.dani);
    check('nullázás után a sorozat elölről indul (1)', afterReset.streak === 1, JSON.stringify(afterReset));
    check('ugyanaz az esemény másodszor: duplicate, a sorozat nem nő', (await limited.recordDuel({ winner: { steamId64: ID.bela, name: 'W' },
      loser: { steamId64: ID.dani, name: 'L' }, weapon: 'ak47', eventKey: `st-${n}` })).status === 'duplicate');

    // Mérföldkövek és kredit-tábla.
    const table = streaks.parseCreditTable('');
    check('mérföldkő: 5, 10, 15 …; az alap kredit-tábla 200/500/1000/1500, 20 fölött minden 5. 1500',
      [4, 5, 6, 10, 15, 20, 25, 40].map((s) => streaks.creditsFor(s, table)).join(',') === '0,200,0,500,1000,1500,1500,1500'
      && streaks.isMilestone(5) && !streaks.isMilestone(7) && !streaks.isMilestone(0), JSON.stringify(table));
    check('kredit-tábla beállítása: „off” nincs kredit, hibás és nem 5-ös lépcső kimarad',
      streaks.parseCreditTable('off').length === 0 && streaks.parseCreditTable('5:100,7:50,x,10:300').map((s) => `${s.at}:${s.credits}`).join(',') === '5:100,10:300');

    // Heti királyok a napló soraiból.
    const W = 1_000_000;
    let id = 0;
    const row = (w, l, at, { rated = true, pts = 5, hs = false } = {}) => {
      id += 1;
      return { id, w, l, rated, pts, hs, at };
    };
    const rows = [
      // A hét előtt 2 győzelem: a hét elején futó sorozat teljes hosszával számít.
      row('A', 'X', W - 10), row('A', 'Y', W - 5),
      row('A', 'X', W + 1, { hs: true }), row('A', 'Y', W + 2, { hs: true }), row('A', 'Z', W + 3),
      row('B', 'X', W + 4, { hs: true }), row('B', 'Y', W + 5, { hs: true }), row('B', 'Z', W + 6, { hs: true }),
      row('B', 'X', W + 7), row('B', 'Y', W + 8),
      row('C', 'A', W + 9), // A megszakítva (5)
      row('C', 'X', W + 10, { rated: false, hs: true }), // nem számított: nem számít
      row('C', 'X', W + 11, { pts: 0, hs: true }), // 0 pont: nem számít
      row('D', 'X', W + 12, { hs: true }), row('D', 'Y', W + 13, { hs: true }), row('D', 'Z', W + 14, { hs: true }),
    ];
    const kings = streaks.weeklyKings(rows, { weekStart: W });
    check('heti sorozatkirály: A 5 (a hét előtti 2-vel), B 5 később érte el, C és D 3-nál kevesebb → nincs a listán',
      kings.streak.map((k) => `${k.steamId64}:${k.streak}`).join(',') === 'A:5,B:5,D:3', JSON.stringify(kings.streak));
    check('heti fejlövéskirály: D és B 3-3, D a jobb arány miatt elöl (100% és 60%), A 2; a nem számított és a 0 pontos győzelem nem számít',
      kings.headshot.map((k) => `${k.steamId64}:${k.headshots}/${k.wins}`).join(',') === 'D:3/3,B:3/5,A:2/3', JSON.stringify(kings.headshot));
    const empty = streaks.weeklyKings([row('A', 'B', W + 1)], { weekStart: W });
    check('heti királyok: 3-nál rövidebb sorozat nem kerül fel', empty.streak.length === 0 && empty.headshot.length === 0);
    check('a napló sora (kingRow): a fejlövés +1-e nélkül (8-as sor: 6 → 5 pont; 7-es: 0 pont)',
      streaks.kingRow({ id: 1, winnerId: 1, loserId: 2, rated: 8, eloChange: 6, headshot: 1, occurredAt: 5 }).pts === 5
      && streaks.kingRow({ id: 2, winnerId: 1, loserId: 2, rated: 7, eloChange: 0, headshot: 0, occurredAt: 5 }).pts === 0
      && streaks.kingRow({ id: 3, winnerId: 1, loserId: 2, rated: 0, eloChange: 0, headshot: 1, occurredAt: 5 }).rated === false);

    // A weboldal statisztikái (memóriás ablak) a hét királyait is adják, ugyanabból a naplóból.
    const { ArenaSiteStats } = require(src('services/arenaSiteStats.js'));
    const site = new ArenaSiteStats({ ratings: r, guildId: g });
    await site.refresh();
    const board = site.board({ ranked: await r.getLeaderboard(10) });
    check('weboldal: a hét sorozatkirálya Anna (11), a hírfolyammal egyezően', board.kings?.streak?.[0]?.steamId64 === ID.anna
      && board.kings.streak[0].streak === 11, JSON.stringify(board.kings));
  });

  finish();
})();
