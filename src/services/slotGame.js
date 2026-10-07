// A /nyerőgép játékszabályai: szimbólumok, nyerővonalak, pörgetés és kifizetés. Tiszta logika (se Discord,
// se adatbázis), hogy egyben tesztelhető legyen; a megjelenítés a slotCard.js-ben, a folyamat a slot.js-ben van.
//
// A tábla 3 henger × 3 sor, minden mező egymástól függetlenül, a súlyok szerint sorsolódik. 5 nyerővonal van
// (3 sor + 2 átló), a tét egyenlően oszlik meg köztük. Egy vonal nyer, ha 3 egyforma van rajta (a szimbólum
// szorzója), vagy ha a bal oldali két mező egyforma (ennek fele). A vonalak nyereménye összeadódik.
const crypto = require('node:crypto');

const SYMBOLS = [
  { key: 'cherries', name: 'cseresznye', emoji: '🍒', weight: 30, tripleMult: 5 },
  { key: 'lemon', name: 'citrom', emoji: '🍋', weight: 30, tripleMult: 5 },
  { key: 'orange', name: 'narancs', emoji: '🍊', weight: 30, tripleMult: 5 },
  { key: 'grape', name: 'szőlő', emoji: '🍇', weight: 20, tripleMult: 10 },
  { key: 'watermelon', name: 'dinnye', emoji: '🍉', weight: 15, tripleMult: 20 },
  { key: 'seven', name: 'hetes', emoji: '7️⃣', weight: 10, tripleMult: 50 },
];

// cells: [sor, oszlop] párok; a vonal bal oldali két mezője az első kettő.
const PAYLINES = [
  { id: 1, name: 'Felső sor', cells: [[0, 0], [0, 1], [0, 2]] },
  { id: 2, name: 'Középső sor', cells: [[1, 0], [1, 1], [1, 2]] },
  { id: 3, name: 'Alsó sor', cells: [[2, 0], [2, 1], [2, 2]] },
  { id: 4, name: 'Átló ↘', cells: [[0, 0], [1, 1], [2, 2]] },
  { id: 5, name: 'Átló ↗', cells: [[2, 0], [1, 1], [0, 2]] },
];

const ROWS = 3;
const COLUMNS = 3;
const TOTAL_WEIGHT = SYMBOLS.reduce((sum, symbol) => sum + symbol.weight, 0);

// Tét-szorzó határok a „nagy” és a „jackpot” nyereményhez (a teljes tét többszöröse).
const BIG_WIN_MULTIPLE = 4;
const JACKPOT_MULTIPLE = 10;

function getSymbol(key) {
  return SYMBOLS.find((symbol) => symbol.key === key) ?? SYMBOLS[0];
}

function pickSymbol() {
  let roll = crypto.randomInt(TOTAL_WEIGHT);
  for (const symbol of SYMBOLS) {
    if (roll < symbol.weight) return symbol;
    roll -= symbol.weight;
  }
  return SYMBOLS[0];
}

// grid[sor][oszlop]
function rollGrid() {
  return Array.from({ length: ROWS }, () => Array.from({ length: COLUMNS }, () => pickSymbol()));
}

function evaluateLine(symbols) {
  const [a, b, c] = symbols;
  if (a.key === b.key && b.key === c.key) return { match: 3, symbol: a };
  if (a.key === b.key) return { match: 2, symbol: a };
  return { match: 0, symbol: null };
}

// A szorzókat fél egységben számoljuk (3 egyforma = 2 × tripleMult, pár = tripleMult), így a kifizetés
// egész számokkal pontos: tét ÷ 5 vonalanként, fél egység = ÷ 2, azaz tét × félEgység ÷ 10.
function evaluateGrid(grid, stake) {
  const lines = [];
  let halfUnits = 0;
  for (const line of PAYLINES) {
    const symbols = line.cells.map(([row, column]) => grid[row][column]);
    const result = evaluateLine(symbols);
    if (!result.match) continue;
    const lineHalfUnits = result.match === 3 ? result.symbol.tripleMult * 2 : result.symbol.tripleMult;
    halfUnits += lineHalfUnits;
    lines.push({
      line,
      match: result.match,
      symbol: result.symbol,
      // A teljes tét többszöröse (pl. 0,5; 1; 4; 10).
      multiple: lineHalfUnits / 10,
    });
  }

  const payout = Math.floor((stake * halfUnits) / 10);
  const multiple = halfUnits / 10;
  // 0 kreditet fizető „nyerő” vonalat (pl. 1 kredit tét, egy pár) nem mutatunk nyerésnek.
  const visibleLines = payout > 0 ? lines : [];
  return {
    payout,
    multiple,
    lines: visibleLines,
    tier: getTier(payout, stake, multiple),
  };
}

function getTier(payout, stake, multiple) {
  if (payout <= 0) return 'lose';
  if (payout < stake) return 'partial';
  if (payout === stake) return 'even';
  if (multiple >= JACKPOT_MULTIPLE) return 'jackpot';
  if (multiple >= BIG_WIN_MULTIPLE) return 'big';
  return 'win';
}

function spin(stake) {
  const grid = rollGrid();
  return { grid, ...evaluateGrid(grid, stake) };
}

// Elméleti visszafizetési arány (a lefelé kerekítés nélkül): vonalanként a három egyforma és a pár várható értéke.
function getTheoreticalRtp() {
  let expected = 0;
  for (const symbol of SYMBOLS) {
    const p = symbol.weight / TOTAL_WEIGHT;
    expected += (p ** 3) * symbol.tripleMult + (p ** 2) * (1 - p) * (symbol.tripleMult / 2);
  }
  return expected;
}

module.exports = {
  SYMBOLS,
  PAYLINES,
  ROWS,
  COLUMNS,
  BIG_WIN_MULTIPLE,
  JACKPOT_MULTIPLE,
  getSymbol,
  rollGrid,
  evaluateGrid,
  spin,
  getTheoreticalRtp,
};
