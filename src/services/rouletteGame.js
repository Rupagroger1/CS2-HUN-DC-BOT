// A /rulett szabályai (a tulajdonos kérése, 2026-11-18): európai rulett, egy nullával (37 mező), a szokásos
// kifizetésekkel. A ház előnye a nulla miatt 1/37 ≈ 2,7% minden tétnél (a többi kaszinójátéknál a CASINO_EDGE_BP
// 4%-ot ad; itt a valódi rulett szabályai érvényesek, kerekítés nélkül).
//
//   Piros / Fekete, Páros / Páratlan, 1–18 / 19–36   → a tét 2×-ese  (18 nyerő mező a 37-ből)
//   1–12 / 13–24 / 25–36 (tucat)                     → a tét 3×-osa  (12 nyerő mező)
//   egy szám (0–36)                                   → a tét 36×-osa (1 nyerő mező)
// A nulla minden „külső” tétet (szín, páros, fele, tucat) elvisz.

const POCKETS = 37;
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
// A kerék sorrendje (európai), a nullától az óramutató járásával.
const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];

const OUTSIDE_BETS = {
  red: { label: 'Piros', payout: 2, wins: (n) => RED.has(n) },
  black: { label: 'Fekete', payout: 2, wins: (n) => n > 0 && !RED.has(n) },
  even: { label: 'Páros', payout: 2, wins: (n) => n > 0 && n % 2 === 0 },
  odd: { label: 'Páratlan', payout: 2, wins: (n) => n % 2 === 1 },
  low: { label: '1–18', payout: 2, wins: (n) => n >= 1 && n <= 18 },
  high: { label: '19–36', payout: 2, wins: (n) => n >= 19 && n <= 36 },
  d1: { label: '1–12', payout: 3, wins: (n) => n >= 1 && n <= 12 },
  d2: { label: '13–24', payout: 3, wins: (n) => n >= 13 && n <= 24 },
  d3: { label: '25–36', payout: 3, wins: (n) => n >= 25 && n <= 36 },
};

function colorOf(n) {
  if (n === 0) return 'green';
  return RED.has(n) ? 'red' : 'black';
}

function colorName(n) {
  return { green: 'zöld', red: 'piros', black: 'fekete' }[colorOf(n)];
}

// Egy tét leírása a kulcsából: 'red', 'd2', vagy 'n:17'. Ismeretlen kulcsra null.
function betInfo(key) {
  if (OUTSIDE_BETS[key]) return { key, ...OUTSIDE_BETS[key] };
  const match = /^n:(\d{1,2})$/.exec(String(key ?? ''));
  if (match) {
    const number = Number(match[1]);
    if (number >= 0 && number < POCKETS) {
      return { key, label: `${number} (${colorName(number)})`, payout: 36, wins: (n) => n === number, number };
    }
  }
  return null;
}

// A nyerő mező: 0–36, egyenletes eloszlással.
function rollPocket(random = Math.random) {
  return Math.min(POCKETS - 1, Math.floor(random() * POCKETS));
}

// Egy tét kifizetése (a teljes visszajáró összeg, a tétet is beleértve), vagy 0.
function payoutFor(key, stake, pocket) {
  const info = betInfo(key);
  return info && info.wins(pocket) ? stake * info.payout : 0;
}

module.exports = {
  POCKETS,
  RED,
  WHEEL_ORDER,
  OUTSIDE_BETS,
  colorOf,
  colorName,
  betInfo,
  rollPocket,
  payoutFor,
};
