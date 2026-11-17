// Az /aknamező szabályai (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a blackjack mintájára).
//
// 5×5-ös mező, alatta a játékos által választott számú C4. Minden biztonságos mezővel nő a szorzó; bármikor ki lehet
// szállni a pillanatnyi szorzóval, C4-re lépve a tét elvész. A szorzó a valódi esélyből számol (k biztonságos mező után
// a túlélés esélye C(25-b, k) / C(25, k)), a házelőny (CASINO_EDGE_BP, mint a többi kaszinójátéknál) egyszer, a végén
// vonódik le – így bármelyik pillanatban kiszállva a várható visszatérítés ugyanannyi: 1 − házelőny.
//
// Felső korlát: MINES_MAX_MULTIPLIER (alapból 25×). Ha a szorzó eléri, a játék magától kiszáll ezzel – így egy tét
// legfeljebb ennyiszeresét hozhatja (a szerver pénzének egyensúlya miatt).

const GRID_SIZE = 25;
const COLUMNS = 5;
const MIN_BOMBS = 1;
const MAX_BOMBS = 24;
const DEFAULT_BOMBS = 3;

function readEdge() {
  const raw = Number.parseInt(process.env.CASINO_EDGE_BP ?? '400', 10);
  return Number.isFinite(raw) ? Math.min(0.5, Math.max(0, raw) / 10_000) : 0.04;
}

function readMaxMultiplier() {
  const raw = Number.parseFloat(process.env.MINES_MAX_MULTIPLIER ?? '25');
  return Number.isFinite(raw) && raw >= 1.5 ? raw : 25;
}

function clampBombs(bombs) {
  const value = Number.parseInt(bombs, 10);
  if (!Number.isFinite(value)) return DEFAULT_BOMBS;
  return Math.min(MAX_BOMBS, Math.max(MIN_BOMBS, value));
}

// A „tiszta” (házelőny nélküli) szorzó k biztonságos mező után: a túlélés esélyének reciproka.
function fairMultiplier(safePicks, bombs) {
  let multiplier = 1;
  for (let i = 0; i < safePicks; i += 1) {
    multiplier *= (GRID_SIZE - i) / (GRID_SIZE - bombs - i);
  }
  return multiplier;
}

// A kifizetési szorzó: a tiszta szorzó a házelőnnyel csökkentve, a felső korláttal. 0 biztonságos mezőnél 1 (a tét).
function payoutMultiplier(safePicks, bombs, { edge = readEdge(), max = readMaxMultiplier() } = {}) {
  if (safePicks <= 0) return 1;
  return Math.min(max, fairMultiplier(safePicks, bombs) * (1 - edge));
}

function payoutFor(stake, multiplier) {
  return Math.max(0, Math.floor(stake * multiplier));
}

// A C4-ek helye: `bombs` különböző mező 0..24 között (Fisher–Yates; a random a próbákhoz cserélhető).
function placeBombs(bombs, random = Math.random) {
  const cells = Array.from({ length: GRID_SIZE }, (_, index) => index);
  for (let i = cells.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return new Set(cells.slice(0, bombs));
}

// Egy kör állapota és lépései; a pénzhez nem nyúl (azt a parancs intézi).
function createRound({ stake, bombs, random = Math.random }) {
  const count = clampBombs(bombs);
  return {
    stake,
    bombs: count,
    bombCells: placeBombs(count, random),
    revealed: new Set(),
    hitCell: null,
    status: 'playing', // playing | cashed | busted
  };
}

function safeCellsTotal(round) {
  return GRID_SIZE - round.bombs;
}

// Egy mező felfedése: { result: 'safe' | 'bomb' | 'ignored', autoCashOut } – az autoCashOut igaz, ha minden biztonságos
// mező elfogyott, vagy a szorzó elérte a felső korlátot (ilyenkor a parancs rögtön kifizet).
function reveal(round, cell, options = {}) {
  if (round.status !== 'playing' || !Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE || round.revealed.has(cell)) {
    return { result: 'ignored', autoCashOut: false };
  }
  if (round.bombCells.has(cell)) {
    round.hitCell = cell;
    round.status = 'busted';
    return { result: 'bomb', autoCashOut: false };
  }
  round.revealed.add(cell);
  const picks = round.revealed.size;
  const max = options.max ?? readMaxMultiplier();
  const allFound = picks >= safeCellsTotal(round);
  const capped = payoutMultiplier(picks, round.bombs, { ...options, max }) >= max;
  return { result: 'safe', autoCashOut: allFound || capped };
}

function currentMultiplier(round, options) {
  return payoutMultiplier(round.revealed.size, round.bombs, options);
}

function nextMultiplier(round, options) {
  if (round.revealed.size >= safeCellsTotal(round)) return null;
  return payoutMultiplier(round.revealed.size + 1, round.bombs, options);
}

module.exports = {
  GRID_SIZE,
  COLUMNS,
  MIN_BOMBS,
  MAX_BOMBS,
  DEFAULT_BOMBS,
  readEdge,
  readMaxMultiplier,
  clampBombs,
  fairMultiplier,
  payoutMultiplier,
  payoutFor,
  placeBombs,
  createRound,
  safeCellsTotal,
  reveal,
  currentMultiplier,
  nextMultiplier,
};
