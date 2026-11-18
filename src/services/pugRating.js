// A 10 fős sorbaállás (PUG) játékerő-becslése és csapatbeosztása. Tiszta függvények (nincs Discord vagy adatbázis), hogy
// a pugManager.js-től külön is kipróbálhatók legyenek.
//
// Közös skála: Faceit ELO. A forrás sorrendje:
//   1. a tag összekötött Steam-fiókjához tartozó Faceit ELO (a FACEIT API-ból; a fiókot a tag a /párosítás paranccsal köti össze,
//      ezért a címke „összekötött fiók”, nem „ellenőrzött”),
//   2. a rangválasztóban beállított Faceit-szint (a szint ELO-sávjának közepe),
//   3. a Premier-sáv (a sáv közepe, Faceit ELO-ra átszámolva),
//   4. a Versengő, majd a Szárnysegéd rang (a rangosztályban elfoglalt helye szerint),
//   5. ha semmi sincs: alapérték.
// A 2–5. csak becslés: a csapatok így is kiegyensúlyozottak lesznek, de a pontos ELO-hoz érdemes összekötni a Steam-fiókot.
const { detectRank, parseLeadingNumber } = require('./lfgRanks');

const DEFAULT_RATING = 1000;
const MIN_RATING = 100;
const MAX_RATING = 4000;

// A Faceit-szintek ELO-sávjainak közepe (1. szint: 100–500, …, 10. szint: 2001+).
const FACEIT_LEVEL_ELO = [null, 300, 625, 825, 975, 1125, 1275, 1440, 1640, 1875, 2250];

// A rangosztályban elfoglalt hely szerinti becslés tartománya (a legalsó és a legfelső rang ELO-ja).
const LADDER_SPAN = {
  premier: [600, 2600],
  versengo: [600, 2000],
  szarnyseged: [600, 1800],
  faceit: [300, 2250],
};

const SOURCE_ORDER = ['faceit', 'premier', 'versengo', 'szarnyseged'];

const SOURCE_LABELS = {
  faceit: 'Faceit',
  premier: 'Premier',
  versengo: 'Versengő',
  szarnyseged: 'Szárnysegéd',
};

function clampRating(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_RATING;
  return Math.max(MIN_RATING, Math.min(MAX_RATING, number));
}

function formatRating(value) {
  return Math.round(Number(value) || 0).toLocaleString('hu-HU');
}

// Premier-pontszám -> nagyjából megfelelő Faceit ELO (5 000 ≈ 750, 15 000 ≈ 1 450, 25 000 ≈ 2 150).
function premierToElo(premier) {
  return clampRating(400 + Number(premier) * 0.07);
}

// A címke összes száma: „10 000 – 14 999” -> [10000, 14999].
function labelNumbers(label) {
  return (String(label ?? '').match(/\d+(?:[\s ,.]\d{3})*/g) ?? [])
    .map((part) => Number(part.replace(/[\s ,.]/g, '')))
    .filter((number) => Number.isFinite(number));
}

function byPosition(modeKey, entry, ladder) {
  const [low, high] = LADDER_SPAN[modeKey];
  if (ladder.length <= 1) return clampRating((low + high) / 2);
  return clampRating(low + ((high - low) * entry.index) / (ladder.length - 1));
}

// Egy rangosztály-bejegyzés (lfgRanks) ELO-becslése.
function estimateEntry(modeKey, entry, ladder) {
  if (modeKey === 'faceit') {
    let level = parseLeadingNumber(entry.label);
    if (!(Number.isInteger(level) && level >= 1 && level <= 10) && ladder.length === 10) level = entry.index + 1;
    if (Number.isInteger(level) && level >= 1 && level <= 10) return { rating: FACEIT_LEVEL_ELO[level], level };
    return { rating: byPosition(modeKey, entry, ladder), level: null };
  }
  if (modeKey === 'premier') {
    const numbers = labelNumbers(entry.label).filter((number) => number >= 100);
    if (numbers.length >= 2) return { rating: premierToElo((numbers[0] + numbers[1]) / 2) };
    if (numbers.length === 1) return { rating: premierToElo(numbers[0] + 2500) };
  }
  return { rating: byPosition(modeKey, entry, ladder) };
}

// A tag rangjaiból (a rangválasztó szerepköreiből) becsült érték, vagy null, ha egyik játékmódhoz sincs rangja.
function estimateFromRanks(member, directory) {
  for (const modeKey of SOURCE_ORDER) {
    const ladder = directory?.modes?.[modeKey]?.ladder;
    if (!Array.isArray(ladder) || !ladder.length) continue;
    const entry = detectRank(member, ladder);
    if (!entry) continue;
    const { rating, level } = estimateEntry(modeKey, entry, ladder);
    const label = modeKey === 'faceit' && level
      ? `Faceit ${level}. szint`
      : `${SOURCE_LABELS[modeKey]}: ${entry.label}`;
    return { rating: clampRating(rating), source: modeKey === 'faceit' ? 'faceit_rank' : modeKey, label: label.slice(0, 100) };
  }
  return null;
}

// A végleges érték: az összekötött fiók Faceit ELO-ja (ha van), különben a rangok szerinti becslés, különben az alapérték.
function resolveRating({ faceit = null, member = null, directory = null } = {}) {
  const elo = Number(faceit?.elo);
  if (Number.isFinite(elo) && elo > 0) {
    return { rating: clampRating(elo), source: 'faceit', label: `Faceit ${formatRating(elo)} ELO (összekötött fiók)` };
  }
  const level = Number(faceit?.level);
  if (Number.isInteger(level) && level >= 1 && level <= 10) {
    return { rating: FACEIT_LEVEL_ELO[level], source: 'faceit', label: `Faceit ${level}. szint (összekötött fiók)` };
  }
  return estimateFromRanks(member, directory) ?? { rating: DEFAULT_RATING, source: 'default', label: 'nincs megadott rang' };
}

function teamSum(players) {
  return players.reduce((sum, player) => sum + Number(player.rating || 0), 0);
}

// Két 5 fős csapat a legkisebb összeg-különbséggel. Mind a 126 felosztást megnézi (az első játékos rögzítve az egyik
// csapatban); ha több egyformán jó van, véletlenszerűen választ közülük, és véletlenszerű, melyik lesz az „A” csapat.
// Döntetlen különbségnél a kiegyensúlyozottabb erősségű (a két legjobb játékos közti kisebb különbségű) felosztás nyer.
function balanceTeams(players, random = Math.random) {
  if (!Array.isArray(players) || players.length < 2 || players.length % 2 !== 0) {
    throw new Error('A csapatbeosztáshoz páros számú (legalább 2) játékos kell.');
  }
  const size = players.length / 2;
  const total = teamSum(players);
  let best = [];
  let bestKey = null;
  const pick = [0];
  const walk = (start) => {
    if (pick.length === size) {
      const inA = new Set(pick);
      const teamA = players.filter((_, i) => inA.has(i));
      const teamB = players.filter((_, i) => !inA.has(i));
      const diff = Math.abs(total - 2 * teamSum(teamA));
      const topDiff = Math.abs(Math.max(...teamA.map((p) => p.rating)) - Math.max(...teamB.map((p) => p.rating)));
      const key = [diff, topDiff];
      const cmp = bestKey ? (key[0] - bestKey[0]) || (key[1] - bestKey[1]) : -1;
      if (cmp < 0) {
        best = [[teamA, teamB]];
        bestKey = key;
      } else if (cmp === 0) {
        best.push([teamA, teamB]);
      }
      return;
    }
    for (let i = start; i < players.length; i += 1) {
      pick.push(i);
      walk(i + 1);
      pick.pop();
    }
  };
  walk(1);
  const chosen = best[Math.min(best.length - 1, Math.floor(random() * best.length))];
  const [teamA, teamB] = random() < 0.5 ? chosen : [chosen[1], chosen[0]];
  return { A: teamA, B: teamB, sumA: teamSum(teamA), sumB: teamSum(teamB), diff: bestKey[0] };
}

// A kapitány a csapat legerősebbje (egyenlőségnél a korábban beálló).
function pickCaptain(team) {
  return [...team].sort((a, b) => (b.rating - a.rating) || (Number(a.joinedAt ?? 0) - Number(b.joinedAt ?? 0)))[0] ?? null;
}

module.exports = {
  DEFAULT_RATING,
  FACEIT_LEVEL_ELO,
  balanceTeams,
  clampRating,
  estimateFromRanks,
  formatRating,
  pickCaptain,
  premierToElo,
  resolveRating,
  teamSum,
};
