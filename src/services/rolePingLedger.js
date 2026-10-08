// A csapatkereső rangjainak (játékmód- és rang-szerepkörök) pingelési nyilvántartása.
//
// Ezt használja a kézi ping szűrő (teammateSearchRouter) és a bot saját hirdetése (lfgManager) is, így a kettő tud
// egymásról: ha valaki kézzel pingelt egy rangot, a bot hirdetése 5 percig nem pingeli újra, és fordítva.
// Három dolgot tart nyilván:
//   - rangonként az utolsó ping idejét (bárki pingelte);
//   - tagonként és rangonként az utolsó kézi ping idejét (a személyes várakozáshoz);
//   - tagonként a szabályszegéseket (3 az ablakon belül: timeout).
// Az állapot az app_state-ben is él, ezért újraindítás után sem nullázódnak a várakozások és a szabályszegések.
const { getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');

const STATE_KEY = 'role_ping_ledger';
// Egy rangot (bárki által) ennyi időn belül nem pingelünk újra.
const ROLE_PING_COOLDOWN_MS = 5 * 60 * 1000;
// Ugyanaz a tag ugyanazt a rangot ennyi időn belül nem pingelheti újra kézzel.
const USER_PING_COOLDOWN_MS = 30 * 60 * 1000;
const SAVE_DELAY_MS = 3000;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

function envMs(name, fallback, min) {
  const parsed = Number.parseInt(process.env[name] ?? `${fallback}`, 10);
  return Number.isFinite(parsed) ? Math.max(min, parsed) : fallback;
}

// Ennyi időn belül számítanak egybe a szabályszegések.
const STRIKE_WINDOW_MS = envMs('ROLE_PING_WARN_WINDOW_MS', USER_PING_COOLDOWN_MS, 60_000);

function warn(message) {
  console.warn(`Rang-ping nyilvántartás: ${message}`);
}

class RolePingLedger {
  constructor(options = {}) {
    this.loadState = options.load ?? getJsonState;
    this.saveState = options.save ?? setJsonState;
    this.now = options.now ?? Date.now;
    this.strikeWindowMs = options.strikeWindowMs ?? STRIKE_WINDOW_MS;
    this.roles = new Map(); // rangazonosító -> utolsó ping ideje (bárki)
    this.users = new Map(); // `${rangazonosító}:${tagazonosító}` -> utolsó kézi ping ideje
    this.strikes = new Map(); // tagazonosító -> [{ at, soft }]
    this.loading = null;
    this.writing = Promise.resolve();
    this.saveTimer = null;
    this.pruneTimer = null;
    this.dirty = false;
  }

  // Egyszer tölt be az adatbázisból; adatbázis-hibánál memóriában működik tovább (a hibát az adatbázis-modul jelzi).
  ensureLoaded() {
    if (!this.loading) {
      this.loading = this.loadFromStore().finally(() => this.startPruning());
    }
    return this.loading;
  }

  async loadFromStore() {
    try {
      this.restore(await this.loadState(STATE_KEY));
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) warn(`betöltés sikertelen: ${error.message}`);
    }
  }

  // A betöltés közben keletkezett újabb bejegyzések nem vesznek el: mindenhol a későbbi időpont marad.
  restore(stored) {
    if (!stored || typeof stored !== 'object') return;
    const keep = (map, key, at) => {
      const value = Number(at);
      if (Number.isFinite(value) && value > (map.get(key) ?? 0)) map.set(key, value);
    };
    for (const [roleId, at] of Object.entries(stored.roles ?? {})) keep(this.roles, roleId, at);
    for (const [key, at] of Object.entries(stored.users ?? {})) keep(this.users, key, at);
    for (const [userId, list] of Object.entries(stored.strikes ?? {})) {
      if (!Array.isArray(list)) continue;
      const merged = [...(this.strikes.get(userId) ?? []), ...list
        .filter((entry) => entry && Number.isFinite(Number(entry.at)))
        .map((entry) => ({ at: Number(entry.at), soft: Boolean(entry.soft) }))];
      merged.sort((a, b) => a.at - b.at);
      this.strikes.set(userId, merged.filter((entry, index) => index === 0 || entry.at !== merged[index - 1].at));
    }
    this.prune();
  }

  startPruning() {
    if (this.pruneTimer) return;
    this.pruneTimer = setInterval(() => {
      if (this.prune()) this.scheduleSave();
    }, PRUNE_INTERVAL_MS);
    this.pruneTimer.unref?.();
  }

  stop() {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.pruneTimer = null;
    this.saveTimer = null;
  }

  // Kiveszi a lejárt bejegyzéseket. Igaz, ha változott valami.
  prune() {
    const now = this.now();
    let changed = false;
    const maxAge = Math.max(USER_PING_COOLDOWN_MS, ROLE_PING_COOLDOWN_MS);
    for (const [key, at] of this.roles) {
      if (now - at >= maxAge) { this.roles.delete(key); changed = true; }
    }
    for (const [key, at] of this.users) {
      if (now - at >= USER_PING_COOLDOWN_MS) { this.users.delete(key); changed = true; }
    }
    for (const [userId, list] of this.strikes) {
      const recent = list.filter((entry) => now - entry.at < this.strikeWindowMs);
      if (recent.length === list.length) continue;
      changed = true;
      if (recent.length) this.strikes.set(userId, recent);
      else this.strikes.delete(userId);
    }
    return changed;
  }

  // --- Várakozások ---

  lastRolePingAt(roleId) {
    return this.roles.get(String(roleId)) ?? 0;
  }

  // Hány ms van még addig, hogy a rangot (bárki) újra pingelhesse.
  roleCooldownRemaining(roleId) {
    return Math.max(0, ROLE_PING_COOLDOWN_MS - (this.now() - this.lastRolePingAt(roleId)));
  }

  // Hány ms van még addig, hogy ez a tag újra pingelhesse ezt a rangot kézzel.
  userCooldownRemaining(roleId, userId) {
    const last = this.users.get(`${roleId}:${userId}`) ?? 0;
    return Math.max(0, USER_PING_COOLDOWN_MS - (this.now() - last));
  }

  // Rögzíti a pinget. Kézi pingnél a tag is megadandó (személyes várakozás); a bot saját hirdetésénél nem.
  markPinged(roleIds, userId = null) {
    const now = this.now();
    for (const roleId of roleIds) {
      this.roles.set(String(roleId), now);
      if (userId) this.users.set(`${roleId}:${userId}`, now);
    }
    this.scheduleSave();
  }

  // --- Szabályszegések ---

  // `soft`: enyhe eset (pl. a rangot épp most pingelte valaki más): az első ilyen az ablakban még nem számít bele a
  // timeoutba, az ismétlés már igen. A visszaadott `count` a beszámító szabályszegések száma.
  recordStrike(userId, { soft = false } = {}) {
    this.prune();
    const list = this.strikes.get(userId) ?? [];
    list.push({ at: this.now(), soft: Boolean(soft) && list.length === 0 });
    this.strikes.set(userId, list);
    this.scheduleSave();
    return { count: list.filter((entry) => !entry.soft).length, soft: list[list.length - 1].soft };
  }

  strikeCount(userId) {
    this.prune();
    return (this.strikes.get(userId) ?? []).filter((entry) => !entry.soft).length;
  }

  clearStrikes(userId) {
    if (this.strikes.delete(userId)) this.scheduleSave();
  }

  // --- Mentés ---

  snapshot() {
    return {
      v: 1,
      roles: Object.fromEntries(this.roles),
      users: Object.fromEntries(this.users),
      strikes: Object.fromEntries(this.strikes),
    };
  }

  scheduleSave() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush().catch(() => {});
    }, SAVE_DELAY_MS);
    this.saveTimer.unref?.();
  }

  // Azonnali mentés (leálláskor is ezt hívjuk). A mentések sorban futnak, így nem előzik meg egymást.
  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.writing = this.writing.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      try {
        await this.saveState(STATE_KEY, this.snapshot());
      } catch (error) {
        this.dirty = true;
        if (!isDatabaseUnavailableError(error)) warn(`mentés sikertelen: ${error.message}`);
      }
    });
    return this.writing;
  }
}

const rolePingLedger = new RolePingLedger();

module.exports = {
  ROLE_PING_COOLDOWN_MS,
  RolePingLedger,
  STRIKE_WINDOW_MS,
  USER_PING_COOLDOWN_MS,
  rolePingLedger,
};
