// Az 1v1 aréna pontozása (ELO 3, 2026-12-08): rejtett tudásérték (Glicko-2) és az ebből számolt látható ELO.
//
// A tulajdonos kérése (2026-12-08): „aránytalan pontvesztés, túl kevés pontszerzés, nagy ELO-különbségű párok, a kezdők
// a profikkal” – a pontozás, a rangok és a párosítás teljes átvizsgálása, az ELO és a Glicko-2 tesztekkel való
// összevetése, a meglévő adatok és rangok megtartásával. A tulajdonos döntései: a tudásérték új oszlopokban (nincs
// nullázás), a győzelmi sorozat bónusza megszűnik, farmolás elleni szabály, nullázáskor a tudásérték megmarad.
//
// Miért így (docs/1v1-pontozas.md; a szimuláció: scripts/arena-test/rating-sim.js):
// - Az ELO 2 hosszú távon felfújódott (a sorozatbónusz és a 0-s padló pontot teremtett), így az ELO egyre inkább a
//   játszott párbajok számát mutatta; az új játékos 100+ párbaj alatt ért a helyére, közben a kezdőket verte, a
//   rutinosaktól pedig pontot vitt el; két friss fiókkal 129–0-val 500 ELO volt „farmolható”.
// - A tiszta Glicko-2 a 0-s kezdéssel rosszabb (a 0-ról induló újonc értéke hamis, a farmolásra érzékenyebb).
// - Ezért két szám van:
//   1. Tudásérték (skill, skill_rd, skill_vol): Glicko-2, párbajonként. Az új játékos 500-ról indul, nagy
//      bizonytalansággal (300), így ~20–30 párbaj alatt a helyére kerül. A párosítás (a játékszerver pluginja) ezt
//      használja. A bizonytalanság tétlenséggel nő (a visszatérő játékos gyorsabban mozdul).
//      Bizonyosság-megosztás: egy párbaj meglepetése főleg a bizonytalanabb játékos értékét mozdítja (egy rutinos
//      játékos alig veszít egy teljesen új ellen, és alig nyer rajta), a két egyformán ismert játékos között a sima
//      Glicko-2.
//   2. Látható ELO (elo, a rang ebből, rangvédelemmel): 0-ról indul (a tulajdonos döntése, 2026-12-01). Egy párbajban
//      annyit lép, amennyit a tudásérték (legfeljebb ±12), és közben felzárkózik a tudásértékhez: ha alatta van, a
//      győzelem többet, a vereség kevesebbet ér (legfeljebb +8 párbajonként); ha fölötte, fordítva (legfeljebb 10).
//      2026-12-09 óta lassabban (a tulajdonos döntése: „Google” 0-ról 11 perc, 69 párbaj alatt lett top 1; eddig ±20,
//      +60, 0,2-es arány, ellenfelenként 10 párbaj): egy erős új játékos ~100 párbaj alatt ér a helyére (rating-sim.js).
//      A tudásérték és vele a párosítás ettől nem lassul.
//      A felzárkózás célja a „biztos” érték (tudásérték − a bizonytalanság 52 fölötti része), így az új játékos ELO-ja
//      a mérés pontosságával együtt nő, nem ugrik. Felzárkózás csak ismert ellenfél ellen jár (bizonytalanság ≤ 100
//      teljesen, 200 fölött semmi), és egy ellenfél ellen 60 nap alatt (a szezonon vagy a nullázáson belül) csak az
//      első 30 számított párbajban: két fiók egymás ellen nem tudja egymást felhúzni (naponta vagy hetente 10
//      párbajjal sem; enélkül egy hónap alatt ~850-ig lehetett volna, rating-sim.js).
//   - Fejlövés: +1, a vesztestől (nullaösszegű). Győzelmi sorozat bónusza nincs (a volatilitás követi a valódi
//     fejlődést). A győzelem legalább +1, ha a győztes esélye 85% alatt volt.
//   - ELO 4 (2026-12-15, a tulajdonos: a profik panasza, „ha egy kezdőt legyőz, gyakran egyáltalán nem kap pontot”): a pontok
//     tizedesre pontosan járnak (0,1 pontonként; a látható ELO az egész része, a tört rész az elo_frac oszlopban gyűlik), és
//     a 85%-os esélytől sem marad el a párbaj: egy kezdő legyőzése kevés, de mindig valamennyi pont (pl. 93%-nál +0,6), a
//     váratlan vereség pedig ugyanúgy számít. Eddig 85%-tól egyik irányban sem mozdult az ELO, és a szimulációban a profik
//     győzelmeinek ~50%-a így elveszett. A 85% fölötti („távoli”) párbaj a győzelmi sorozatba továbbra sem számít (far).
// - A meglévő játékosok tudásértéke az első párbajukkor a mostani ELO-jukból indul, a bizonytalanság a párbajaik
//   számából (initialSkill): senki ELO-ja és rangja nem változik az átálláskor.

const SCALE = 400 / Math.LN10;
const DAY_MS = 24 * 60 * 60 * 1000;

const SKILL_PRIOR = 500;
const RD_NEW = 300;
const RD_MIN = 52;
const RD_MAX = 350;
const VOL_START = 0.03;
const TAU = 0.3;
// Tétlenség: a bizonytalanság naponta ennyi négyzetével nő (52-ről egy hét alatt 58-ra, egy hónap alatt 75-re, egy év
// alatt 198-ra). A szimulációban a 20 (egy hónap: 120) zajosabb volt: a ritkábban játszók ELO-ja jobban ugrált.
const RD_GROWTH_PER_DAY = 10;
// Szezonváltás és kézi nullázás után legalább ekkora bizonytalanság (a látható ELO 0-ról indul, a tudásérték marad).
const RD_AFTER_RESET = 150;
// A látható ELO: egy párbajban legfeljebb ennyit lép a tudásértékkel, és a felzárkózás része és határai.
const STEP_MAX = 12;
const PULL_SHARE = 0.03;
const PULL_UP_MAX = 8;
const PULL_DOWN_MAX = 10;
// Felzárkózás csak ismert ellenfél ellen: bizonytalanság ≤ 100 → teljes, ≥ 200 → semmi.
const PULL_SURE_RD = [100, 200];
// A számított győzelem mindig legalább +1 (2026-12-09: eddig 75% alatt; a nagy különbségű párbaj azóta nem számít, lásd
// MISMATCH_SHARE, így a 75–85%-os sávban sem lehet 0 a győzelem).
const MIN_GAIN_BELOW = 0.85;
// Nagy különbség: ha a párbaj előtt valamelyik fél esélye a két tudásértékből legalább 85% (egyformán ismert játékosoknál
// ~310 pont különbség). 2026-12-09 és 12-15 között az ilyen párbaj nem számított az ELO-ba (a top játékosok panasza: a
// kerekítés miatt 0-t kaptak a győzelemért, a vereségért ~14-et vesztettek). Az ELO 4 óta a pontok tizedesre pontosak, így a
// párbaj számít (a valódi, kicsi érték jár), csak a győzelmi sorozatba nem (sem tovább nem viszi, sem nem szakítja meg; a
// sorozat kreditet ér, és nem lehet kezdők vagy új fiókok ellen gyűjteni).
const MISMATCH_SHARE = 0.85;
// A pontok felbontása (ELO 4): 0,1.
const POINT_STEP = 0.1;
// Kalibrálódó (még új) játékos: ekkora bizonytalanság fölött (az ellene elért eredmény alig mozdítja a rutinos ellenfél
// ELO-ját; a chat ezt jelzi, hogy ne tűnjön hibának; 200 fölött a felzárkózás sem jár ellene, lásd PULL_SURE_RD).
const CALIBRATING_RD = 200;
const HEADSHOT_BONUS = 1;
// Stílusbónuszok (a tulajdonos kérése, 2026-12-09), a fejlövéshez hasonlóan a vesztestől (nullaösszegű), csak számított
// párbajban: késes ölés lőfegyveres körben +3, noscope a mesterlövész-fegyverrel (nem noscope körben) +2, tiszta győzelem
// (az ellenfél nem sebezte meg a győztest) +1. A plugin dönti el, mi jár (a kör fajtája szerint, DuelWatch.cs).
const KNIFE_BONUS = 3;
const NOSCOPE_BONUS = 2;
const FLAWLESS_BONUS = 1;
// Felzárkózás egy ellenfél ellen: 60 napon belül (a szezon vagy a nullázás óta) csak az első ennyi számított párbajban
// (a farmolás ellen; a rendszeres játékos ELO-ja már a helyén van, neki a felzárkózás amúgy is ~0). 7 napos ablakkal a
// hetente 10 párbajos farmolás 6 hét alatt ~800-ig vitt volna, 60 nappal 3 hónap alatt ~365-ig. 2026-12-09 óta 30 (eddig
// 10): a lassabb felzárkózással egy erős új játékos kevés ellenfél ellen 10 párbajonként ~550-nél megrekedt volna.
const PULL_PAIR_DUELS = 30;
const PULL_PAIR_WINDOW_MS = 60 * DAY_MS;
// Farmolás elleni szabály (a tulajdonos döntése, 2026-12-08): ha a pár 24 órán belül már legalább 10-szer játszott, és
// valamelyikük ezek legalább 80%-át megnyerte, a párbaj nem ér pontot, akárki nyer (a győzelem és a vereség számít).
// Ugyanez 7 napra is: a napi 10 párbajos farmolás különben egy hónap alatt ~970 tudáspontig vitt volna.
// Mindkét irányban: ha a gyengébb győzelme számítana, az erősebbé nem, az erősebb az ilyen ellenfél ellen csak veszíteni
// tudna (a szimulációban egy erős–gyenge pár 30 nap alatt −460 tudáspont).
const ONE_SIDED_DUELS = 10;
const ONE_SIDED_SHARE = 0.8;
const ONE_SIDED_WINDOW_MS = DAY_MS;
const ONE_SIDED_LONG_WINDOW_MS = 7 * DAY_MS;
// Ugyanez a pontot érő párbajokra is (a tulajdonos döntése, 2026-12-24): ha 24 órán belül legalább 20-ból, vagy 7 napon belül
// legalább 40-ből 85%-ot ugyanaz nyert, a pár nem ér pontot. A nem számított párbajok ezen nem változtatnak, így a pár addig
// áll, amíg a régiek ki nem esnek az ablakból. A határ azért magasabb, hogy a kiegyenlített párokat ne érintse.
const COUNTED_DUELS = 20;
const COUNTED_LONG_DUELS = 40;
const COUNTED_SHARE = 0.85;

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const finite = (value, fallback) => (Number.isFinite(Number(value)) && value !== null ? Number(value) : fallback);
const g = (phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));

// A bizonytalanság a tétlenséggel (at: a tudásérték utolsó frissítése, ms).
function currentRd(rd, at, now) {
  const base = clamp(finite(rd, RD_NEW), RD_MIN, RD_MAX);
  const days = at ? Math.max(0, (now - at) / DAY_MS) : 0;
  return Math.min(RD_MAX, Math.sqrt(base * base + RD_GROWTH_PER_DAY * RD_GROWTH_PER_DAY * days));
}

// A tudásérték kezdete egy játékosnak, akinek még nincs (új játékos, vagy az ELO 3 előtti): a meglévő ELO-ból és a
// szezonbeli párbajok számából. { skill, rd, vol, at }
function initialSkill({ elo = 0, duels = 0, lastDuelAt = null } = {}) {
  const n = Math.max(0, Math.trunc(finite(duels, 0)));
  if (n === 0) return { skill: SKILL_PRIOR, rd: RD_NEW, vol: VOL_START, at: null };
  return {
    skill: Math.max(0, finite(elo, 0)),
    rd: clamp(350 / Math.sqrt(1 + n / 10), RD_MIN, RD_NEW),
    vol: VOL_START,
    at: lastDuelAt ? finite(lastDuelAt, null) : null,
  };
}

// Egy játékos tudásértéke a párbaj előtt: a tárolt, vagy (ha nincs) a kezdő; a bizonytalanság a tétlenséggel.
function skillOf(player, now) {
  const stored = player?.skill != null && Number.isFinite(Number(player.skill));
  const base = stored
    ? { skill: Number(player.skill), rd: finite(player.skillRd, RD_NEW), vol: finite(player.skillVol, VOL_START), at: finite(player.skillAt, null) }
    : initialSkill({ elo: player?.elo, duels: player?.duels, lastDuelAt: player?.lastDuelAt });
  return {
    skill: base.skill,
    rd: currentRd(base.rd, base.at, now),
    vol: clamp(finite(base.vol, VOL_START), 0.01, 0.2),
  };
}

// A várható eredmény a két tudásértékből, a két bizonytalansággal (szimmetrikus: a két oldalé 1-re egészül ki).
function expectedScore(a, b) {
  const phi = Math.sqrt(a.rd * a.rd + b.rd * b.rd) / SCALE;
  return 1 / (1 + Math.exp((-g(phi) * (a.skill - b.skill)) / SCALE));
}

// Egy Glicko-2-lépés (Glickman, 2012) egyetlen párbajra: p a játékos, o az ellenfél, s = 1 győzelem, 0 vereség.
function glicko2(p, o, s) {
  const mu = p.skill / SCALE;
  const phi = p.rd / SCALE;
  const muj = o.skill / SCALE;
  const phij = o.rd / SCALE;
  const gj = g(phij);
  const e = 1 / (1 + Math.exp(-gj * (mu - muj)));
  const v = 1 / (gj * gj * e * (1 - e));
  const delta = v * gj * (s - e);
  const a = Math.log(p.vol * p.vol);
  const f = (x) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0 && k < 100) k += 1;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i += 1) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * gj * (s - e);
  return { skill: muNew * SCALE, rd: phiNew * SCALE, vol };
}

// A felzárkózás egy játékos látható ELO-jára (a frissített tudásértékből): a „biztos” érték felé fel, a tudásérték felé le.
function pull(display, after) {
  const target = after.skill - Math.max(0, after.rd - RD_MIN);
  if (target > display) return Math.min(PULL_UP_MAX, PULL_SHARE * (target - display));
  if (after.skill < display) return Math.max(-PULL_DOWN_MAX, PULL_SHARE * (after.skill - display));
  return 0;
}

// Mennyire ismert az ellenfél (a felzárkózáshoz): 1, ha a bizonytalansága ≤ 100; 0, ha ≥ 200.
function sureOf(rd) {
  const [lo, hi] = PULL_SURE_RD;
  return clamp((hi - rd) / (hi - lo), 0, 1);
}

// Egy párbaj pontjai. winner/loser: { elo (látható), skill, skillRd, skillVol, skillAt, duels, lastDuelAt }; pairRated: a
// pár számított párbajai az elmúlt 60 napban, a szezon vagy a nullázás óta (a felzárkózáshoz, PULL_PAIR_DUELS).
// Vissza: { gain, loss, bonus, base, expected, winnerSkill, loserSkill, far, winnerCalibrating, loserCalibrating } – gain: a
// győztes teljes nyereménye (a bónuszokkal), loss: a vesztes valódi vesztesége (a 0-s padlóval), bonus: a bónuszoké (a
// vesztestől), base: a győzelem a bónuszok nélkül (ELO 4: mind tizedesre pontosan, 0,1), expected: a győztes esélye a párbaj
// előtt, winnerSkill/loserSkill: az új tudásértékek ({ skill, rd, vol }), far: távoli párbaj (≥ 85%), winnerCalibrating/
// loserCalibrating: még új játékos (bizonytalanság ≥ CALIBRATING_RD).
function duelPoints({ winner, loser, headshotBonus = false, style = null, now = Date.now(), pairRated = 0 }) {
  const w = skillOf(winner, now);
  const l = skillOf(loser, now);
  // A látható ELO a tört résszel (ELO 4: elo + elo_frac); a vesztes ebből fizet, 0 alá nem mehet.
  const winnerElo = Math.max(0, finite(winner?.elo, 0));
  const loserElo = Math.max(0, finite(loser?.elo, 0));
  const expected = expectedScore(w, l);
  const nw = glicko2(w, l, 1);
  const nl = glicko2(l, w, 0);
  // Bizonyosság-megosztás: a bizonytalanabb fél mozdul a meglepetéssel (egyforma bizonytalanságnál a sima Glicko-2).
  const total = w.rd * w.rd + l.rd * l.rd;
  const shareW = Math.min(1, (2 * w.rd * w.rd) / total);
  const shareL = Math.min(1, (2 * l.rd * l.rd) / total);
  const winnerSkill = { skill: w.skill + (nw.skill - w.skill) * shareW, rd: Math.max(RD_MIN, nw.rd), vol: nw.vol };
  const loserSkill = { skill: l.skill + (nl.skill - l.skill) * shareL, rd: Math.max(RD_MIN, nl.rd), vol: nl.vol };
  // A látható ELO: a tudásérték lépése (legfeljebb ±12), és a felzárkózás a lépés utáni különbségből.
  const upStep = clamp(winnerSkill.skill - w.skill, 0, STEP_MAX);
  const downStep = clamp(l.skill - loserSkill.skill, 0, STEP_MAX);
  const fresh = finite(pairRated, 0) < PULL_PAIR_DUELS ? 1 : 0;
  const up = upStep + pull(winnerElo + upStep, winnerSkill) * sureOf(l.rd) * fresh;
  const down = downStep - pull(loserElo - downStep, loserSkill) * sureOf(w.rd) * fresh;
  // ELO 4: tizedesre pontosan (0,1), kerekítés miatti 0 nélkül; 85% alatt a győzelem legalább +1 (mint eddig).
  const base = Math.max(expected < MIN_GAIN_BELOW ? 1 : 0, roundPoints(up));
  let loss = Math.max(0, roundPoints(down));
  // A bónuszokat a vesztes fizeti, mindegyiket csak egészben (ha a 0-s padló miatt nem tudja, az kimarad). Távoli párbajban
  // (≥ 85% esély) nincs bónusz (mint 2026-12-09 és 12-15 között, amikor az ilyen párbaj nem számított): egy kezdő vagy egy új
  // fiók ellen nem lehet késes öléssel vagy fejlövéssel pontot gyűjteni.
  const far = Math.max(expected, 1 - expected) >= MISMATCH_SHARE;
  const bonuses = { knife: 0, noscope: 0, headshot: 0, flawless: 0 };
  let bonus = 0;
  for (const [key, value, on] of far ? [] : [
    ['knife', KNIFE_BONUS, style?.knife],
    ['noscope', NOSCOPE_BONUS, style?.noscope],
    ['headshot', HEADSHOT_BONUS, headshotBonus],
    ['flawless', FLAWLESS_BONUS, style?.flawless],
  ]) {
    if (on && loserElo - loss - bonus >= value) {
      bonuses[key] = value;
      bonus += value;
    }
  }
  loss = roundPoints(Math.min(loss + bonus, loserElo));
  return {
    gain: roundPoints(base + bonus),
    loss,
    bonus,
    bonuses,
    base,
    expected,
    winnerSkill,
    loserSkill,
    // Távoli párbaj (≥ 85% esély): számít, de bónusz nélkül, és a győzelmi sorozatba nem (MISMATCH_SHARE).
    far,
    // Kalibrálódik-e a két játékos (a párbaj előtti bizonytalanság, CALIBRATING_RD).
    winnerCalibrating: w.rd >= CALIBRATING_RD,
    loserCalibrating: l.rd >= CALIBRATING_RD,
  };
}

// A pont 0,1-re kerekítve (ELO 4).
function roundPoints(value) {
  const steps = Math.round(finite(value, 0) / POINT_STEP);
  return steps === 0 ? 0 : steps / Math.round(1 / POINT_STEP);
}

// Várható pont (ELO 4, a profilhoz): egy egyenlő erős, már beállt (ismert) ellenféllel szemben most mennyit kapna a
// játékos a győzelemért és mennyit veszítene a vereségért, bónusz nélkül, mint egy új ellenfél ellen (a felzárkózással
// együtt: aki a tudása alatt áll, többet kap). calibrating: a játékos még kalibrálódik (ilyenkor nagyobbakat lép).
function evenPoints(player, now = Date.now()) {
  const self = skillOf(player, now);
  const opponent = { elo: Math.max(0, Math.round(self.skill)), skill: self.skill, skillRd: RD_MIN, skillVol: VOL_START, skillAt: now };
  const win = duelPoints({ winner: player, loser: opponent, now });
  const loss = duelPoints({ winner: opponent, loser: player, now });
  return { win: win.gain, loss: loss.loss, calibrating: self.rd >= CALIBRATING_RD };
}

// A pont kiírása magyar tizedesvesszővel, a felesleges ,0 nélkül (7,6; 8; 0,1).
function formatPoints(value) {
  const rounded = roundPoints(value);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
}

// Egyoldalú-e a pár (farmolás elleni szabály): pairDuels a pár korábbi párbajai (24 órán, ill. 7 napon belül), wins ebből
// az egyik félé (mindegy, melyiké: a szabály mindkét irányban ugyanaz).
function oneSided(pairDuels, wins) {
  const n = Math.max(0, Math.trunc(finite(pairDuels, 0)));
  const a = clamp(finite(wins, 0), 0, n);
  return n >= ONE_SIDED_DUELS && Math.max(a, n - a) / n >= ONE_SIDED_SHARE;
}

// Pont nélküli-e a pár következő párbaja. day és week: a pár korábbi párbajai 24 órán, ill. 7 napon belül – mind (duels) és
// ebből az egyik félé (wins), a pontot érők (rated) és ebből ugyanazé a félé (ratedWins).
function pairUnrated({ day, week }) {
  const counted = (rated, wins, min) => rated >= min && Math.max(wins, rated - wins) / rated >= COUNTED_SHARE;
  return oneSided(day.duels, day.wins) || oneSided(week.duels, week.wins)
    || counted(day.rated, day.ratedWins, COUNTED_DUELS) || counted(week.rated, week.ratedWins, COUNTED_LONG_DUELS);
}

// Távoli-e a pár (MISMATCH_SHARE; az ELO 4 óta csak a győzelmi sorozathoz): a párbaj előtti esélyek a két tudásértékből (a tétlenséggel nőtt
// bizonytalansággal; egy még bizonytalan játékosnál az esély közelebb van 50%-hoz, így ritkábban teljesül).
function mismatch({ winner, loser, now = Date.now() }) {
  const expected = expectedScore(skillOf(winner, now), skillOf(loser, now));
  return Math.max(expected, 1 - expected) >= MISMATCH_SHARE;
}

// A párosításhoz (a plugin): a tudásérték egészre kerekítve.
function matchRating(player, now = Date.now()) {
  return Math.round(skillOf(player, now).skill);
}

module.exports = {
  SKILL_PRIOR,
  RD_NEW,
  RD_MIN,
  RD_MAX,
  VOL_START,
  RD_AFTER_RESET,
  STEP_MAX,
  HEADSHOT_BONUS,
  KNIFE_BONUS,
  NOSCOPE_BONUS,
  FLAWLESS_BONUS,
  ONE_SIDED_DUELS,
  ONE_SIDED_SHARE,
  ONE_SIDED_WINDOW_MS,
  ONE_SIDED_LONG_WINDOW_MS,
  COUNTED_DUELS,
  COUNTED_LONG_DUELS,
  COUNTED_SHARE,
  MISMATCH_SHARE,
  MIN_GAIN_BELOW,
  POINT_STEP,
  CALIBRATING_RD,
  PULL_PAIR_DUELS,
  PULL_PAIR_WINDOW_MS,
  currentRd,
  initialSkill,
  skillOf,
  expectedScore,
  glicko2,
  duelPoints,
  roundPoints,
  formatPoints,
  evenPoints,
  oneSided,
  pairUnrated,
  mismatch,
  matchRating,
};
