// A CS2 Premier értékelés színes sávjai (a játék rangtábláinak színei), a csapatkereső lobbi-képéhez és a rangtábla-emojikhoz
// (a tulajdonos kérése, 2026-11-29). Egy rang a címkéje első számából (pl. „5 000 – 9 999” -> 5000) kapja a sávját.
const TIERS = [
  { min: 30_000, key: 'gold', color: '#fed700', ink: '#2b2100', short: '30K' },
  { min: 25_000, key: 'red', color: '#eb4b4b', ink: '#ffffff', short: '25K' },
  { min: 20_000, key: 'pink', color: '#e04cf0', ink: '#ffffff', short: '20K' },
  { min: 15_000, key: 'purple', color: '#a95cff', ink: '#ffffff', short: '15K' },
  { min: 10_000, key: 'blue', color: '#5b77ff', ink: '#ffffff', short: '10K' },
  { min: 5_000, key: 'lightblue', color: '#7fc4ff', ink: '#0b1830', short: '5K' },
  { min: 0, key: 'grey', color: '#b0c3d9', ink: '#0b1830', short: '1K' },
];

function leadingNumber(label) {
  const match = /\d[\d\s  .,]*/.exec(String(label ?? ''));
  if (!match) return null;
  const number = Number(match[0].replace(/[\s  .,]/g, ''));
  return Number.isFinite(number) ? number : null;
}

// A sáv egy értékeléshez (szám) vagy egy rangcímkéhez (szöveg); null, ha nem értelmezhető.
function premierTier(value) {
  const number = typeof value === 'number' ? value : leadingNumber(value);
  if (number === null || number < 0) return null;
  return TIERS.find((tier) => number >= tier.min) ?? null;
}

module.exports = { PREMIER_TIERS: TIERS, premierTier };
