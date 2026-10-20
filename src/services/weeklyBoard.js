// Heti toplista a weboldalnak (cs2hun.hu, „Ez a hét” és „Múlt hét”): ki szerzett a héten a legtöbb XP-t.
//
// A hét hétfő 00:00-kor kezdődik, budapesti idő szerint. A hét elején egyszer elmentjük mindenki állását (XP, üzenetek,
// hangidő; app_state „website_weekly:<szerver>”), a heti érték a mostani és az akkori állás különbsége. Ugyanazok a
// számlálók (user_stats), mint az összesített toplistán. A sorrend a heti XP: abban már benne vannak a szerzés szabályai
// (üzenetek közti várakozás, a némítva vagy egyedül töltött hangidő nem számít), így üzenetspammel nem lehet előrejutni.
//
// Hétváltáskor a lezárt hét végeredménye (az első KEEP_LAST_WEEK hely) is elmentődik: ez a „Múlt hét” nézet.
// Ha valakinek egy számlálója a kiindulópont alá esik (pl. egy admin nullázta), onnantól számolunk neki újra.
// Az első indításkor (és ha a mérés egy hétnél tovább szünetelt) a hét közepén indul a mérés: ezt a measuredFrom jelzi.
const { getJsonState, setJsonState } = require('../database');
const { getProfileTopUsers } = require('../leveling');
const { getZonedParts, shiftDayKey, dayKeyWeekday, dayStartTimestamp } = require('./activityStats');

const STATE_VERSION = 1;
const ALL_ROWS = 1_000_000;
// A lezárt hétből ennyi helyet őrzünk meg: megjelenítéskor a közben kilépett tagok kiesnek, ezért 10-nél több kell.
const KEEP_LAST_WEEK = 25;
const USER_ID = /^\d{15,22}$/;
const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/;

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

// A hét hétfője napkulcsként (pl. „2026-10-19”), budapesti idő szerint.
function weekKeyOf(timestamp) {
  const today = getZonedParts(timestamp).dayKey;
  return shiftDayKey(today, -((dayKeyWeekday(today) + 6) % 7));
}

// A hét kezdete és vége (a következő hétfő 00:00) epoch ms-ban, a nyári/téli időszámítás váltásával együtt.
function weekBounds(weekKey) {
  return { start: dayStartTimestamp(weekKey), end: dayStartTimestamp(shiftDayKey(weekKey, 7)) };
}

// [XP, üzenetek, hangmásodpercek]
function readCounters(row) {
  return [toCount(row?.profileXP), toCount(row?.totalMessages), toCount(row?.voiceSeconds)];
}

// Mindenki mostani állása. A csupa nulla sorokat nem tároljuk: a hiányzó kiindulópont nulla.
function snapshotUsers(rows) {
  const users = {};
  for (const row of rows ?? []) {
    const userId = String(row?.userId ?? '');
    if (!USER_ID.test(userId)) continue;
    const counters = readCounters(row);
    if (counters.some((value) => value > 0)) users[userId] = counters;
  }
  return users;
}

function normalizeUsers(raw) {
  const users = {};
  if (!raw || typeof raw !== 'object') return users;
  for (const [userId, counters] of Object.entries(raw)) {
    if (!USER_ID.test(userId) || !Array.isArray(counters)) continue;
    users[userId] = [toCount(counters[0]), toCount(counters[1]), toCount(counters[2])];
  }
  return users;
}

function normalizeEntries(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((entry) => USER_ID.test(String(entry?.userId ?? '')) && toCount(entry?.xp) > 0)
    .slice(0, KEEP_LAST_WEEK)
    .map((entry) => ({
      userId: String(entry.userId),
      xp: toCount(entry.xp),
      messages: toCount(entry.messages),
      voiceSeconds: toCount(entry.voiceSeconds),
    }));
}

function normalizeMeasuredFrom(value, weekKey) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : weekBounds(weekKey).start;
}

// Tárolt (vagy sérült) állapotból teljes állapot; null, ha nem használható (ilyenkor újraindul a mérés).
function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== STATE_VERSION || !WEEK_KEY.test(String(raw.weekKey ?? ''))) {
    return null;
  }
  const last = raw.lastWeek;
  return {
    v: STATE_VERSION,
    weekKey: raw.weekKey,
    measuredFrom: normalizeMeasuredFrom(raw.measuredFrom, raw.weekKey),
    users: normalizeUsers(raw.users),
    lastWeek: last && WEEK_KEY.test(String(last.weekKey ?? ''))
      ? {
        weekKey: last.weekKey,
        measuredFrom: normalizeMeasuredFrom(last.measuredFrom, last.weekKey),
        entries: normalizeEntries(last.entries),
      }
      : null,
  };
}

// A kiindulóponthoz képesti növekedés, heti XP szerint csökkenő sorrendben; csak akinek nőtt az XP-je.
// Ha valakinek egy számlálója a kiindulópont alá esett, a kiindulópontját odaviszi (a users objektumot módosítja).
function computeGains(users, rows) {
  let lowered = false;
  const gains = [];
  for (const row of rows ?? []) {
    const userId = String(row?.userId ?? '');
    if (!USER_ID.test(userId)) continue;
    const current = readCounters(row);
    const base = users[userId] ?? [0, 0, 0];
    if (current.some((value, index) => value < base[index])) {
      users[userId] = base.map((value, index) => Math.min(value, current[index]));
      lowered = true;
    }
    const from = users[userId] ?? base;
    const xp = current[0] - from[0];
    if (xp <= 0) continue;
    gains.push({ userId, xp, messages: current[1] - from[1], voiceSeconds: current[2] - from[2] });
  }
  gains.sort((left, right) => (
    right.xp - left.xp
    || right.messages - left.messages
    || right.voiceSeconds - left.voiceSeconds
    || left.userId.localeCompare(right.userId)
  ));
  return { gains, lowered };
}

class WeeklyBoard {
  constructor({ guildId } = {}) {
    this.guildId = guildId ?? null;
    this.loaded = false;
    this.state = null;
    this.dirty = false;
    this.inflight = null;
  }

  get stateKey() {
    return `website_weekly:${this.guildId}`;
  }

  // Új hét: a mostani állás lesz a kiindulópont. Ha az előző mért hét épp a múlt hét volt, annak végeredménye a
  // „Múlt hét”; ha a mérés ennél tovább szünetelt, a különbség több hetet fogna át, ezért akkor nincs múlt heti lista.
  startWeek(previous, weekKey, rows, now) {
    const consecutive = Boolean(previous) && shiftDayKey(previous.weekKey, 7) === weekKey;
    return {
      v: STATE_VERSION,
      weekKey,
      measuredFrom: consecutive ? weekBounds(weekKey).start : now,
      users: snapshotUsers(rows),
      lastWeek: consecutive
        ? {
          weekKey: previous.weekKey,
          measuredFrom: previous.measuredFrom,
          entries: computeGains(previous.users, rows).gains.slice(0, KEEP_LAST_WEEK),
        }
        : null,
    };
  }

  // A heti állás most: { start, end, measuredFrom, entries, lastWeek }. Az entries a teljes (szűretlen) sorrend.
  // Egyszerre csak egy számolás fut (egy elhúzódó, időtúllépett kör ne induljon újra párhuzamosan).
  getStandings(now = Date.now()) {
    if (!this.inflight) {
      this.inflight = this.computeStandings(now).finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async computeStandings(now) {
    if (!this.guildId) {
      throw new Error('A heti toplistához hiányzik a szerver azonosítója.');
    }
    // Ha a tárolt állapot nem olvasható be (adatbázis-kiesés), nem indítunk új mérést: az felülírná a mostanit.
    if (!this.loaded) {
      this.state = normalizeState(await getJsonState(this.stateKey));
      this.loaded = true;
    }
    const rows = await getProfileTopUsers(this.guildId, ALL_ROWS, 0);
    const weekKey = weekKeyOf(now);
    if (!this.state || this.state.weekKey !== weekKey) {
      this.state = this.startWeek(this.state, weekKey, rows, now);
      this.dirty = true;
    }
    const { gains, lowered } = computeGains(this.state.users, rows);
    if (lowered) {
      this.dirty = true;
    }
    if (this.dirty) {
      // Sikertelen mentésnél a memóriabeli állapot marad, és a következő körben újra próbáljuk.
      try {
        await setJsonState(this.stateKey, this.state);
        this.dirty = false;
      } catch {
        // Az adatbázis-kiesést az adatbázis-modul jelzi.
      }
    }

    const { start, end } = weekBounds(weekKey);
    const last = this.state.lastWeek;
    return {
      start,
      end,
      measuredFrom: Math.max(start, this.state.measuredFrom),
      entries: gains,
      lastWeek: last
        ? {
          ...weekBounds(last.weekKey),
          measuredFrom: Math.max(weekBounds(last.weekKey).start, last.measuredFrom),
          entries: last.entries,
        }
        : null,
    };
  }
}

module.exports = {
  WeeklyBoard,
  weekKeyOf,
  weekBounds,
  computeGains,
  normalizeState,
  KEEP_LAST_WEEK,
};
