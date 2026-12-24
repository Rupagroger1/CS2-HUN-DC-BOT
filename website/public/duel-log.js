// A párbajnapló számolása a játékosprofilon (a tulajdonos kérése, 2026-12-24: a teljes elérhető mérkőzéstörténet legyen
// visszakereshető). Tiszta függvények, böngésző nélkül is próbálhatók (scripts/website-test/arena-site.mjs); a felület a
// player.js setupLog-ja. Az adat: GET /api/arena/duels (functions/api/arena/duels.js), a napi csomagot a bot tömöríti
// (src/services/arenaWebsite.js, packDuels). Minden idő budapesti, a látogató órájától függetlenül.
(() => {
  'use strict';

  const DAY_MS = 24 * 60 * 60_000;
  const HALF_HOUR_MS = 30 * 60_000;
  const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' });

  // A budapesti nap („2026-12-24”). Fél óránként egyszer számoljuk ki: sok ezer párbajnál a dátumformázás lassú lenne.
  const dayKeys = new Map();
  function dayKey(at) {
    const slot = Math.floor(at / HALF_HOUR_MS);
    if (!dayKeys.has(slot)) dayKeys.set(slot, dayKeyFormat.format(new Date(slot * HALF_HOUR_MS)));
    return dayKeys.get(slot);
  }

  // A napi csomagokból a párbajok, a legújabb elöl: { at, day, won, hs, weapon, change (null: nem számított), opponent:
  // { name, slug }, rival (az ellenfél kulcsa) }. A hibás sor kimarad. Az ellenfél neve mindenhol a legfrissebb ismert neve.
  function unpack(days) {
    const duels = [];
    const names = new Map();
    for (const [day, log] of Array.isArray(days) ? days : []) {
      for (const row of Array.isArray(log?.d) ? log.d : []) {
        const [seconds, flags, who, gun, change] = row;
        const [name, slug] = log.o?.[who] ?? [];
        if (typeof name !== 'string' || !Number.isFinite(seconds)) continue;
        const rival = slug ?? `~${name}`;
        if (!names.has(rival)) names.set(rival, name);
        const at = day * DAY_MS + seconds * 1000;
        duels.push({
          at,
          day: dayKey(at),
          won: (flags & 1) === 1,
          hs: (flags & 2) === 2,
          weapon: log.w?.[gun] ?? null,
          change: Number.isFinite(change) ? change : null,
          opponent: { name: names.get(rival), slug: slug ?? null },
          rival,
        });
      }
    }
    return duels;
  }

  // Szűrés: rival (az ellenfél kulcsa), result ('win' | 'loss' | 'off'), day („2026-12-24”), since / until (időpont).
  function filter(duels, { rival = null, result = null, day = null, since = null, until = null } = {}) {
    return duels.filter((duel) => (!rival || duel.rival === rival)
      && (!day || duel.day === day)
      && (since === null || duel.at >= since)
      && (until === null || duel.at < until)
      && (!result || (result === 'off' ? duel.change === null : duel.won === (result === 'win'))));
  }

  // Az összesítés: párbajok, győzelmek, vereségek, a pontok egyenlege (tizedre pontosan) és hány párbaj nem számított.
  function summarize(duels) {
    let wins = 0;
    let off = 0;
    let tenths = 0;
    for (const duel of duels) {
      if (duel.won) wins += 1;
      if (duel.change === null) off += 1;
      else tenths += Math.round(duel.change * 10) * (duel.won ? 1 : -1);
    }
    return { count: duels.length, wins, losses: duels.length - wins, points: tenths / 10, off };
  }

  // Csoportok a megjelenés sorrendjében: napok (key: 'day') vagy ellenfelek (key: 'rival', a legtöbb párbaj elöl).
  function group(duels, key) {
    const groups = new Map();
    for (const duel of duels) {
      if (!groups.has(duel[key])) groups.set(duel[key], []);
      groups.get(duel[key]).push(duel);
    }
    const list = [...groups].map(([id, items]) => ({ id, items }));
    return key === 'rival' ? list.sort((a, b) => b.items.length - a.items.length) : list;
  }

  window.cs2hunDuels = { unpack, filter, summarize, group };
})();
