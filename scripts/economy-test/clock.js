// Virtuális óra a gazdasági próbákhoz: a setTimeout/setInterval és a Date.now a teszt saját idejét követi,
// így a 45 másodperces vagy 30 perces időkorlátok is azonnal kipróbálhatók, és minden futás ugyanúgy zajlik.
const { AsyncResource } = require('async_hooks');

const real = {
  setTimeout: global.setTimeout,
  clearTimeout: global.clearTimeout,
  setInterval: global.setInterval,
  clearInterval: global.clearInterval,
  setImmediate: global.setImmediate,
  dateNow: Date.now,
};

class VirtualTimer {
  constructor(clock, id) {
    this.clock = clock;
    this.id = id;
  }

  unref() { return this; }

  ref() { return this; }

  hasRef() { return true; }

  refresh() {
    const timer = this.clock.timers.get(this.id);
    if (timer) timer.at = this.clock.now + timer.delay;
    return this;
  }

  [Symbol.toPrimitive]() { return this.id; }
}

class VirtualClock {
  constructor(startMs) {
    this.now = startMs;
    this.timers = new Map();
    this.seq = 0;
    this.errors = [];
    this.installed = false;
  }

  install() {
    if (this.installed) return;
    this.installed = true;
    const clock = this;
    Date.now = () => clock.now;
    global.setTimeout = (fn, ms, ...args) => clock.schedule(fn, ms, args, false);
    global.setInterval = (fn, ms, ...args) => clock.schedule(fn, ms, args, true);
    global.clearTimeout = (handle) => clock.cancel(handle);
    global.clearInterval = (handle) => clock.cancel(handle);
  }

  uninstall() {
    if (!this.installed) return;
    this.installed = false;
    Date.now = real.dateNow;
    global.setTimeout = real.setTimeout;
    global.setInterval = real.setInterval;
    global.clearTimeout = real.clearTimeout;
    global.clearInterval = real.clearInterval;
  }

  schedule(fn, ms, args, repeat) {
    if (typeof fn !== 'function') throw new TypeError('A setTimeout első paramétere függvény kell legyen.');
    this.seq += 1;
    const id = this.seq;
    // A Node is legalább 1 ms-ot vár, a hibás értéket pedig 1 ms-nak veszi.
    const delay = Number.isFinite(Number(ms)) && Number(ms) >= 1 ? Math.floor(Number(ms)) : 1;
    const handle = new VirtualTimer(this, id);
    // Az időzítő a létrehozó aszinkron környezetében fut (mint a valódi setTimeout).
    const bound = AsyncResource.bind(() => fn(...args));
    this.timers.set(id, { id, at: this.now + delay, delay, repeat, fn: bound, handle });
    return handle;
  }

  cancel(handle) {
    if (handle == null) return;
    const id = typeof handle === 'object' ? handle.id : Number(handle);
    this.timers.delete(id);
  }

  // A függő ígéretek (és a rájuk épülő láncok) lefuttatása a következő időugrás előtt.
  async flush() {
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => real.setImmediate(resolve));
    }
  }

  nextTimer(limit) {
    let next = null;
    for (const timer of this.timers.values()) {
      if (timer.at > limit) continue;
      if (!next || timer.at < next.at || (timer.at === next.at && timer.id < next.id)) next = timer;
    }
    return next;
  }

  // Az idő előretekerése: a lejáró időzítők sorban, a saját idejükben futnak le.
  async advance(ms) {
    const target = this.now + Math.max(0, ms);
    await this.flush();
    for (;;) {
      const next = this.nextTimer(target);
      if (!next) break;
      this.now = Math.max(this.now, next.at);
      if (next.repeat) next.at = this.now + next.delay;
      else this.timers.delete(next.id);
      try {
        const result = next.fn();
        if (result && typeof result.catch === 'function') {
          result.catch((error) => this.errors.push(error));
        }
      } catch (error) {
        this.errors.push(error);
      }
      // eslint-disable-next-line no-await-in-loop
      await this.flush();
    }
    this.now = target;
    await this.flush();
  }

  sleep(ms) {
    return new Promise((resolve) => this.schedule(resolve, ms, [], false));
  }
}

module.exports = { VirtualClock, real };
