// A /crash szabályai (a tulajdonos kérése, 2026-11-17: új szórakoztató parancsok a blackjack mintájára).
//
// A rakéta szorzója 1,00×-ról indul, és időben exponenciálisan nő (alapból 7 másodpercenként duplázódik). A kör elején,
// titokban eldől, hányszorosnál zuhan le (a „lezuhanási pont”); aki előtte kiszáll, a tét × a kiszálláskori szorzót kapja,
// aki nem, elveszti a tétet.
//
// A lezuhanási pont eloszlása: P(pont ≥ x) = (1 − házelőny) / x minden x ≥ 1-re. Ebből bármilyen kiszállási szorzóra
// a várható visszatérítés legfeljebb 1 − házelőny (CASINO_EDGE_BP, mint a többi kaszinójátéknál, alapból 4%; a kiszállás
// a lezuhanási pont alatt kell legyen), és a körök ~5%-a (1 − 0,96 / 1,01) azonnal, 1,00×-nál lezuhan.
// Felső korlát: CRASH_MAX_MULTIPLIER (alapból 25×): ha a rakéta eléri, ott „célba ér”, és aki még bent van, ezzel a
// szorzóval kiszáll.

const DOUBLING_MS = 7000;
const RATE = Math.log(2) / DOUBLING_MS; // szorzó(t) = e^(RATE·t)

function readEdge() {
  const raw = Number.parseInt(process.env.CASINO_EDGE_BP ?? '400', 10);
  return Number.isFinite(raw) ? Math.min(0.5, Math.max(0, raw) / 10_000) : 0.04;
}

function readMaxMultiplier() {
  const raw = Number.parseFloat(process.env.CRASH_MAX_MULTIPLIER ?? '25');
  return Number.isFinite(raw) && raw >= 1.5 ? raw : 25;
}

// Két tizedesre lefelé (a kiírt és a kifizetett szorzó soha nem több a valódinál).
function floor2(value) {
  return Math.floor(value * 100 + 1e-9) / 100;
}

// A lezuhanási pont egy (0, 1] közötti egyenletes véletlenből: (1 − házelőny) / u, két tizedesre lefelé, 1,00 és a
// felső korlát közé szorítva. u = 1 − Math.random(), hogy 0 ne lehessen.
function crashPointFrom(u, { edge = readEdge(), max = readMaxMultiplier() } = {}) {
  const safeU = Math.min(1, Math.max(1e-12, u));
  const point = floor2((1 - edge) / safeU);
  return Math.min(max, Math.max(1, point));
}

function rollCrashPoint(random = Math.random, options) {
  return crashPointFrom(1 - random(), options);
}

// A szorzó a felszállás óta eltelt idő szerint (ms), két tizedesre lefelé.
function multiplierAt(elapsedMs) {
  return floor2(Math.exp(RATE * Math.max(0, elapsedMs)));
}

// Mennyi idő (ms) kell, hogy a szorzó elérje az adott értéket.
function timeToReach(multiplier) {
  return Math.max(0, Math.ceil(Math.log(Math.max(1, multiplier)) / RATE));
}

// Kiszállás az adott pillanatban: a szorzó, ha a rakéta még repül (szigorúan a lezuhanási pont alatt), különben null.
function cashOutAt(elapsedMs, crashPoint) {
  const multiplier = multiplierAt(elapsedMs);
  return multiplier < crashPoint ? multiplier : null;
}

function payoutFor(stake, multiplier) {
  return Math.max(0, Math.floor(stake * multiplier + 1e-9));
}

// Az automatikus kiszállás érvényes értéke (1,01 és a felső korlát között, két tizedesre), vagy null.
function normalizeAutoCashOut(value, max = readMaxMultiplier()) {
  const parsed = Number.parseFloat(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed)) return null;
  return Math.min(max, Math.max(1.01, floor2(parsed)));
}

module.exports = {
  DOUBLING_MS,
  RATE,
  readEdge,
  readMaxMultiplier,
  floor2,
  crashPointFrom,
  rollCrashPoint,
  multiplierAt,
  timeToReach,
  cashOutAt,
  payoutFor,
  normalizeAutoCashOut,
};
