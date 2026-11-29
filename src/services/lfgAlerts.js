// „Szólj, ha keresnek” – a csapatkereső feliratkozásai (a tulajdonos kérése, 2026-11-29).
//
// Aki feliratkozik (a hirdetések 🔔 gombjával), privát üzenetet kap, ha a kiválasztott játékmódban a rangjához illő keresés
// indul. A rang-ping így csak a kereső rangjához legközelebbi rangokat éri el, a többi érdeklődő pedig célzottan, privátban
// értesül. Korlátok, hogy ne legyen zavaró:
//   - tagonként legfeljebb ALERT_COOLDOWN_MS-onként egy üzenet;
//   - éjjel (QUIET_START_HOUR–QUIET_END_HOUR, budapesti idő) nem megy üzenet;
//   - keresésenként legfeljebb MAX_ALERTS_PER_SEARCH tag (a kereső rangjához legközelebbiek).
// Tárolás: az app_state `lfg_alerts:<szerver>` kulcsán (tagazonosító -> { modes, since }). Az utolsó üzenet ideje csak memóriában
// van (újraindításkor legfeljebb egy üzenettel több mehet).
const { getJsonState, setJsonState } = require('../database');

const MINUTE_MS = 60 * 1000;
const ALERT_COOLDOWN_MS = 20 * MINUTE_MS;
const MAX_ALERTS_PER_SEARCH = 15;
const QUIET_START_HOUR = 0;
const QUIET_END_HOUR = 8;
const TIME_ZONE = 'Europe/Budapest';

const hourFormat = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: TIME_ZONE });

function budapestHour(ms) {
  return Number(hourFormat.format(new Date(ms)));
}

function isQuietTime(ms) {
  const hour = budapestHour(ms);
  return hour >= QUIET_START_HOUR && hour < QUIET_END_HOUR;
}

class LfgAlerts {
  constructor({ load = getJsonState, save = setJsonState, modeKeys = [], quiet = isQuietTime } = {}) {
    this.load = load;
    this.save = save;
    this.isQuiet = quiet;
    this.modeKeys = new Set(modeKeys);
    this.guilds = new Map(); // szerver -> Map(tag -> { modes, since })
    this.loading = new Map(); // szerver -> Promise
    this.lastSentAt = new Map(); // tag -> utolsó üzenet ideje
    this.writing = Promise.resolve();
  }

  async ensureLoaded(guildId) {
    if (this.guilds.has(guildId)) return this.guilds.get(guildId);
    if (!this.loading.has(guildId)) {
      this.loading.set(guildId, (async () => {
        const stored = await this.load(`lfg_alerts:${guildId}`).catch(() => null);
        const users = new Map();
        for (const [userId, entry] of Object.entries(stored?.users ?? {})) {
          const modes = (Array.isArray(entry?.modes) ? entry.modes : []).filter((mode) => this.modeKeys.has(mode));
          if (modes.length) users.set(String(userId), { modes, since: Number(entry.since) || Date.now() });
        }
        // Ha közben (a betöltés alatt) valaki már beállított valamit, az marad.
        const current = this.guilds.get(guildId);
        if (current) for (const [userId, entry] of current) users.set(userId, entry);
        this.guilds.set(guildId, users);
        return users;
      })().finally(() => this.loading.delete(guildId)));
    }
    return this.loading.get(guildId);
  }

  async get(guildId, userId) {
    const users = await this.ensureLoaded(guildId);
    return users.get(String(userId)) ?? null;
  }

  // A tag feliratkozásai (üres lista: leiratkozás). A mentés sorban történik, hogy két gyors kattintás ne írja felül egymást.
  async setModes(guildId, userId, modes) {
    const users = await this.ensureLoaded(guildId);
    const clean = [...new Set((modes ?? []).filter((mode) => this.modeKeys.has(mode)))];
    if (clean.length) users.set(String(userId), { modes: clean, since: users.get(String(userId))?.since ?? Date.now() });
    else users.delete(String(userId));
    const snapshot = { v: 1, users: Object.fromEntries(users) };
    const write = this.writing.catch(() => {}).then(() => this.save(`lfg_alerts:${guildId}`, snapshot));
    this.writing = write;
    await write;
    return clean;
  }

  async subscribersOf(guildId, modeKey) {
    const users = await this.ensureLoaded(guildId);
    return [...users].filter(([, entry]) => entry.modes.includes(modeKey)).map(([userId]) => userId);
  }

  // Kaphat-e most üzenetet: nem éjjel, és nem kapott az utóbbi ALERT_COOLDOWN_MS-ban.
  canSend(userId, now = Date.now()) {
    if (this.isQuiet(now)) return false;
    return now - (this.lastSentAt.get(String(userId)) ?? 0) >= ALERT_COOLDOWN_MS;
  }

  markSent(userId, now = Date.now()) {
    this.lastSentAt.set(String(userId), now);
    if (this.lastSentAt.size > 5000) {
      for (const [id, at] of this.lastSentAt) if (now - at >= ALERT_COOLDOWN_MS) this.lastSentAt.delete(id);
    }
  }
}

module.exports = {
  ALERT_COOLDOWN_MS,
  MAX_ALERTS_PER_SEARCH,
  QUIET_END_HOUR,
  QUIET_START_HOUR,
  LfgAlerts,
  isQuietTime,
};
