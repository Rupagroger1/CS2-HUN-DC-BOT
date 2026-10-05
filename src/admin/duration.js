// Időtartamok beírása emberi formában: "30p", "2ó", "1n", "1h30m", "2 nap 6 óra", "1 hét".
// A magyar és a megszokott angol rövidítéseket is érti; a "h" órát jelent (mint a 2d4h formában).

const UNIT_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

const UNIT_WORDS = new Map([
  ['s', 's'], ['mp', 's'], ['sec', 's'], ['masodperc', 's'], ['masodpercet', 's'],
  ['m', 'm'], ['p', 'm'], ['min', 'm'], ['perc', 'm'], ['percet', 'm'], ['perces', 'm'],
  ['h', 'h'], ['o', 'h'], ['hr', 'h'], ['ora', 'h'], ['orat', 'h'], ['oras', 'h'],
  ['d', 'd'], ['n', 'd'], ['nap', 'd'], ['napot', 'd'], ['napos', 'd'],
  ['w', 'w'], ['het', 'w'], ['hetet', 'w'], ['hetes', 'w'],
]);

const NEXT_SMALLER = { w: 'd', d: 'h', h: 'm', m: 's', s: null };

function stripAccents(text) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function parseDuration(input, { defaultUnit = 'm' } = {}) {
  const text = stripAccents(String(input ?? '').trim().toLowerCase()).replace(/\s+es\s+/g, ' ');
  if (!text) return null;

  const token = /\s*(\d+(?:[.,]\d+)?)\s*([a-z]*)\s*,?/y;
  let total = 0;
  let index = 0;
  let previousUnit = null;
  while (index < text.length) {
    token.lastIndex = index;
    const match = token.exec(text);
    if (!match || match[0].length === 0) return null;
    const value = Number.parseFloat(match[1].replace(',', '.'));
    let unit = match[2] ? UNIT_WORDS.get(match[2]) : null;
    if (!match[2]) {
      // Mértékegység nélkül: önmagában az alapegység ("30" = 30 perc), egy egység után a következő kisebb
      // ("1ó30" = 1 óra 30 perc, "2n4" = 2 nap 4 óra). Ilyen szám csak a végén állhat.
      if (token.lastIndex < text.length) return null;
      unit = previousUnit ? NEXT_SMALLER[previousUnit] : defaultUnit;
    }
    if (!unit || !Number.isFinite(value)) return null;
    total += value * UNIT_MS[unit];
    previousUnit = unit;
    index = token.lastIndex;
  }
  return total > 0 ? Math.round(total) : null;
}

const LABELS = [
  ['w', 'hét'],
  ['d', 'nap'],
  ['h', 'óra'],
  ['m', 'perc'],
  ['s', 'mp'],
];

// "1 hét 2 nap", "2 óra 30 perc", "45 mp" - legfeljebb a két legnagyobb nem nulla egység.
function formatDuration(ms) {
  let rest = Math.max(0, Math.round(Number(ms) || 0));
  if (rest < 1000) return '0 mp';
  const parts = [];
  for (const [unit, label] of LABELS) {
    const amount = Math.floor(rest / UNIT_MS[unit]);
    if (amount > 0) {
      parts.push(`${amount} ${label}`);
      rest -= amount * UNIT_MS[unit];
    }
    if (parts.length === 2) break;
  }
  return parts.join(' ');
}

// Rövid, visszaolvasható alak (az autocomplete értéke), pl. 90 perc -> "90m".
function toToken(ms) {
  for (const unit of ['w', 'd', 'h', 'm', 's']) {
    if (ms % UNIT_MS[unit] === 0) return `${ms / UNIT_MS[unit]}${unit}`;
  }
  return `${Math.round(ms / 1000)}s`;
}

const TIMEOUT_PRESETS = ['5m', '10m', '30m', '1h', '3h', '6h', '12h', '1d', '3d', '1w', '2w', '4w'];
const GIVEAWAY_PRESETS = ['30m', '1h', '3h', '6h', '12h', '1d', '2d', '3d', '1w', '2w'];

// Autocomplete-javaslatok: elöl a beírt érték értelmezése, utána az illő előre beállított értékek.
function suggestDurations(focused, { presets = TIMEOUT_PRESETS, minMs = 60 * 1000, maxMs = Infinity } = {}) {
  const typed = String(focused ?? '').trim();
  const choices = [];
  const seen = new Set();
  const push = (ms, prefix = '') => {
    if (!Number.isFinite(ms) || ms < minMs || ms > maxMs) return;
    const token = toToken(ms);
    if (seen.has(token)) return;
    seen.add(token);
    choices.push({ name: `${prefix}${formatDuration(ms)}`, value: token });
  };

  if (typed) {
    const parsed = parseDuration(typed);
    if (parsed === null) {
      choices.push({ name: 'Ismeretlen formátum – pl. 30p, 2ó, 1n, 1ó30p, 1 hét', value: typed.slice(0, 100) });
    } else if (parsed < minMs || parsed > maxMs) {
      choices.push({ name: `${formatDuration(parsed)} – a megengedett tartományon kívül esik`, value: typed.slice(0, 100) });
    } else {
      push(parsed, '⏱️ ');
    }
  }

  const digits = typed.match(/\d+/)?.[0] ?? null;
  for (const preset of presets) {
    const ms = parseDuration(preset);
    if (digits && !String(preset).startsWith(digits)) continue;
    push(ms);
  }
  if (choices.length < 3 && digits) {
    for (const preset of presets) push(parseDuration(preset));
  }
  return choices.slice(0, 25);
}

module.exports = {
  GIVEAWAY_PRESETS,
  TIMEOUT_PRESETS,
  UNIT_MS,
  formatDuration,
  parseDuration,
  suggestDurations,
  toToken,
};
