// A csapatkereső időpontjai: a „Mikor játszanátok?” menü lehetőségei (a pillanatnyi budapesti időhöz igazítva)
// és az egyes választások feloldása időbélyeggé / lejárati időre.
const TIME_ZONE = 'Europe/Budapest';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const NOW_TTL_MS = 20 * MINUTE_MS;
const LATER_TTL_MS = 3 * HOUR_MS;
// Egy időponthoz kötött keresés az időpont után még ennyi ideig látszik (a késők miatt).
const SCHEDULED_GRACE_MS = 45 * MINUTE_MS;
const MAX_AHEAD_MS = 18 * HOUR_MS;
// A választólista legfeljebb ennyi egész órás időpontot kínál (a következő ~11 órára).
const MAX_HOUR_SLOTS = 11;
const MIN_SLOT_DISTANCE_MS = 75 * MINUTE_MS;

const clockFormatter = new Intl.DateTimeFormat('hu-HU', {
  timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function formatClock(ms) {
  return clockFormatter.format(new Date(ms));
}

function dayKey(ms) {
  return dayFormatter.format(new Date(ms));
}

// „Ma” / „Holnap” / dátum, a mai naphoz képest (budapesti időben).
function dayWord(ms, nowMs) {
  const key = dayKey(ms);
  if (key === dayKey(nowMs)) return 'Ma';
  if (key === dayKey(nowMs + 24 * HOUR_MS)) return 'Holnap';
  return key;
}

function describeMoment(ms, nowMs) {
  return `${dayWord(ms, nowMs)} ${formatClock(ms)}`;
}

// A menü lehetőségei. A `keep` opció a szerkesztésnél kell („az időpont nem változik”).
function buildWhenOptions(nowMs, { includeKeep = false } = {}) {
  const options = [];
  if (includeKeep) {
    options.push({ value: 'keep', label: 'Marad, ahogy volt', description: 'Az időpont és a lejárat nem változik.' });
  }
  options.push(
    { value: 'now', label: 'Most azonnal', description: 'Azonnal indulnátok.' },
    { value: 'in30', label: '30 percen belül', description: `Kb. ${formatClock(nowMs + 30 * MINUTE_MS)}-kor.` },
    { value: 'in60', label: '1 órán belül', description: `Kb. ${formatClock(nowMs + 60 * MINUTE_MS)}-kor.` },
  );

  let slot = Math.ceil((nowMs + MIN_SLOT_DISTANCE_MS) / HOUR_MS) * HOUR_MS;
  for (let i = 0; i < MAX_HOUR_SLOTS; i += 1, slot += HOUR_MS) {
    options.push({ value: `at:${slot}`, label: describeMoment(slot, nowMs), description: 'Pontos időpont.' });
  }

  options.push({ value: 'later', label: 'Később, megbeszéljük', description: 'Nincs konkrét időpont.' });
  return options;
}

// Egy választás feloldása: { kind, startsAt, label, expiresAt }.
function resolveWhen(value, nowMs) {
  const cap = (expiresAt) => Math.min(expiresAt, nowMs + MAX_AHEAD_MS);

  const relative = { in30: 30 * MINUTE_MS, in60: 60 * MINUTE_MS }[value];
  if (relative) {
    const startsAt = nowMs + relative;
    return {
      kind: 'at',
      startsAt,
      label: describeMoment(startsAt, nowMs),
      expiresAt: cap(startsAt + SCHEDULED_GRACE_MS),
    };
  }

  if (typeof value === 'string' && value.startsWith('at:')) {
    const startsAt = Number(value.slice(3));
    const valid = Number.isFinite(startsAt) && startsAt <= nowMs + MAX_AHEAD_MS;
    if (valid && startsAt > nowMs) {
      return {
        kind: 'at',
        startsAt,
        label: describeMoment(startsAt, nowMs),
        expiresAt: cap(Math.max(nowMs + NOW_TTL_MS, startsAt + SCHEDULED_GRACE_MS)),
      };
    }
    // Az időpont közben elmúlt (a kereső sokáig töltötte az űrlapot), vagy értelmetlen: azonnali keresés.
    if (valid) return { kind: 'now', startsAt: null, label: 'Most azonnal', expiresAt: nowMs + NOW_TTL_MS };
  }

  if (value === 'later') {
    return { kind: 'later', startsAt: null, label: 'Később, megbeszéljük', expiresAt: nowMs + LATER_TTL_MS };
  }

  return { kind: 'now', startsAt: null, label: 'Most azonnal', expiresAt: nowMs + NOW_TTL_MS };
}

module.exports = {
  HOUR_MS,
  MINUTE_MS,
  NOW_TTL_MS,
  TIME_ZONE,
  buildWhenOptions,
  dayKey,
  describeMoment,
  formatClock,
  resolveWhen,
};
