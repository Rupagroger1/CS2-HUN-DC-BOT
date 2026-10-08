// A csapatkereső rangjainak (játékmód- és rang-szerepkörök) pingelési nyilvántartása.
//
// A rangokat csak a bot hirdetése (`/csapattárs`) pingeli, ezért itt csak ez van nyilvántartva: rangonként az utolsó ping
// ideje, hogy ugyanazt a rangot a hirdetések 5 percen belül ne értesítsék újra (több egyidejű keresés sem spamel).
// Az állapot az app_state-ben is él, ezért újraindítás után sem nullázódik a várakozás.
const { getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');

const STATE_KEY = 'role_ping_ledger';
// Ugyanazt a rangot a hirdetések ennyi időn belül nem pingelik újra.
const ROLE_PING_COOLDOWN_MS = 5 * 60 * 1000;
const SAVE_DELAY_MS = 3000;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

function warn(message) {
  console.warn(`Rang-ping nyilvántartás: ${message}`);
}

class RolePingLedger {
  constructor(options = {}) {
    this.loadState = options.load ?? getJsonState;
    this.saveState = options.save ?? setJsonState;
    this.now = options.now ?? Date.now;
    this.roles = new Map(); // rangazonosító -> utolsó ping ideje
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

  // A betöltés közben keletkezett újabb bejegyzések nem vesznek el: mindenhol a későbbi időpont marad. A régi, tagonkénti
  // várakozásokat és szabályszegéseket tartalmazó mezőket (users, strikes) figyelmen kívül hagyja.
  restore(stored) {
    if (!stored || typeof stored !== 'object') return;
    for (const [roleId, at] of Object.entries(stored.roles ?? {})) {
      const value = Number(at);
      if (Number.isFinite(value) && value > (this.roles.get(roleId) ?? 0)) this.roles.set(roleId, value);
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
    for (const [roleId, at] of this.roles) {
      if (now - at >= ROLE_PING_COOLDOWN_MS) {
        this.roles.delete(roleId);
        changed = true;
      }
    }
    return changed;
  }

  lastRolePingAt(roleId) {
    return this.roles.get(String(roleId)) ?? 0;
  }

  // Hány ms van még addig, hogy a rangot a hirdetések újra pingelhessék.
  roleCooldownRemaining(roleId) {
    return Math.max(0, ROLE_PING_COOLDOWN_MS - (this.now() - this.lastRolePingAt(roleId)));
  }

  markPinged(roleIds) {
    const now = this.now();
    for (const roleId of roleIds) this.roles.set(String(roleId), now);
    this.scheduleSave();
  }

  // --- Mentés ---

  snapshot() {
    return { v: 2, roles: Object.fromEntries(this.roles) };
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
  rolePingLedger,
};
