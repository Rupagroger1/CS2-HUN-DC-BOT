// A /bolt napi ajánlata (a tulajdonos kérése, 2026-11-29: a bolt újragondolása, „mindennap legyen miért benézni”).
//
// Naponta (budapesti idő szerint éjfélkor) három tétel kerül akcióba: egy rangkártya-téma, egy avatar-dísz és egy booster.
// A választás a dátumból számolt, ismételhető sorsolás (mindenkinek ugyanaz, újraindítás után is), adatbázis nélkül. Az árat
// mindig a vásárlás pillanatában a szolgáltatás számolja (resolvePrice), nem a gomb: a felület a kiírt árat expectedPrice-ként
// adja át, és ha közben (pl. éjfélkor) változott, a vásárlás nem történik meg (price_changed).
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Europe/Budapest';
const DISCOUNTS = [20, 25, 30];

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const offsetFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'shortOffset' });

// A budapesti naptári nap (ÉÉÉÉ-HH-NN).
function dayKey(now = Date.now()) {
  return dateFormat.format(new Date(now));
}

function budapestOffsetMs(at) {
  const name = offsetFormat.formatToParts(new Date(at)).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT+1';
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0)) * 60 * 1000;
}

// A következő budapesti éjfél (az ajánlat vége).
function nextResetAt(now = Date.now()) {
  const [year, month, day] = dayKey(now).split('-').map(Number);
  const utcMidnight = Date.UTC(year, month - 1, day) + DAY_MS;
  // Az éjfél pillanatának eltolása (téli/nyári idő) a határ körül is pontos: előbb közelítünk, aztán igazítunk.
  let candidate = utcMidnight - budapestOffsetMs(utcMidnight);
  candidate = utcMidnight - budapestOffsetMs(candidate);
  return candidate;
}

// Egyszerű, ismételhető hash (FNV-1a) a sorsoláshoz.
function hash(text) {
  let value = 2166136261;
  for (const char of String(text)) {
    value ^= char.codePointAt(0);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return value;
}

function roundPrice(value) {
  return Math.max(100, Math.round(value / 100) * 100);
}

// Egy fajta (theme / avatar / effect) napi ajánlata. `list`: a fajta katalógusa ([{ itemKey, price, ... }], mindig ugyanabban a
// sorrendben). Visszaad: { kind, itemKey, basePrice, price, percent, entry } vagy null. Fajtánként független, így a bolti
// szolgáltatások egymás nélkül is kiszámolhatják a saját akciós árukat.
function dealFor(kind, list, now = Date.now()) {
  if (!list?.length) return null;
  const day = dayKey(now);
  // Az előző napi tételt kerüljük, hogy egymás után két nap ne ugyanaz legyen.
  const previous = hash(`${dayKey(now - DAY_MS)}:${kind}`) % list.length;
  let index = hash(`${day}:${kind}`) % list.length;
  if (list.length > 1 && index === previous) index = (index + 1) % list.length;
  const entry = list[index];
  const percent = DISCOUNTS[hash(`${day}:${kind}:pct`) % DISCOUNTS.length];
  return { kind, itemKey: entry.itemKey, basePrice: entry.price, price: roundPrice(entry.price * (1 - percent / 100)), percent, entry };
}

// A tétel ára most: az akciós ár, ha ma ő a fajtája ajánlata, különben a teljes ár. Visszaad: { price, basePrice, percent }.
function resolvePrice(kind, list, itemKey, basePrice, now = Date.now()) {
  const deal = dealFor(kind, list, now);
  if (deal && deal.itemKey === itemKey) return { price: deal.price, basePrice, percent: deal.percent };
  return { price: basePrice, basePrice, percent: 0 };
}

// A teljes napi ajánlat. `catalogs`: { theme: [...], avatar: [...], effect: [...] }. Visszaad: { day, endsAt, deals }.
function dailyDeals(catalogs, now = Date.now()) {
  const deals = ['theme', 'avatar', 'effect'].map((kind) => dealFor(kind, catalogs?.[kind], now)).filter(Boolean);
  return { day: dayKey(now), endsAt: nextResetAt(now), deals };
}

module.exports = {
  DAY_MS,
  DISCOUNTS,
  dailyDeals,
  dealFor,
  resolvePrice,
  dayKey,
  nextResetAt,
};
