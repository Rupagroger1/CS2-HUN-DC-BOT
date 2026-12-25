// Hibajelentés a Sentry-be (https://sentry.io). Csak akkor működik, ha a .env-ben van SENTRY_DSN; nélküle semmit nem küld.
// Leírás a tulajdonosnak: docs/kulso-szolgaltatasok.md.
//
// Szándékosan nem a @sentry/node csomag: az ~40 csomagot és ~30 MB memóriát jelentene, és új csomaggal a bot csak a panel
// NPM INSTALL kapcsolójával indulna el. Itt csak a nyilvános „envelope” végpontra megy egy kérés:
// https://develop.sentry.dev/sdk/foundations/transport/envelopes/
//
// Adatvédelem: a jelentésben a hiba szövege, a hívási lánc és a parancs neve van. Felhasználó, szerver, üzenet nem kerül bele,
// az azonosítókat, IP- és e-mail-címeket, hivatkozásokat, kulcsokat a redact() kitakarja.
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const REPEAT_MS = 10 * 60_000; // ugyanaz a hiba ennyi időn belül egyszer megy ki (az ismétléseket megszámolja)
const DAY_MS = 24 * 60 * 60_000;
const MAX_PER_DAY = 100; // az ingyenes csomag havi 5000 hibája így nem fogyhat el
const MAX_TRACKED = 500;
const TIMEOUT_MS = 5000;
const LEVELS = { error: 'error', fatal: 'fatal' };

function parseDsn(raw) {
  try {
    const url = new URL(String(raw ?? '').trim());
    const parts = url.pathname.split('/').filter(Boolean);
    const project = parts.pop();
    if (url.protocol !== 'https:' || !url.username || !/^\d+$/.test(project ?? '')) return null;
    const prefix = parts.length ? `/${parts.join('/')}` : '';
    return { url: `https://${url.host}${prefix}/api/${project}/envelope/`, key: url.username };
  } catch {
    return null;
  }
}

function redact(text) {
  return String(text ?? '')
    .replaceAll(ROOT, '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, '<hivatkozás>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<e-mail>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/STEAM_\d:\d:\d+|\[U:\d:\d+\]/g, '<steam>')
    .replace(/\d{15,}/g, '<azonosító>')
    // MySQL: „Duplicate entry 'érték' for key …”, „Incorrect … value: 'érték'” – az érték a felhasználóé lehet.
    .replace(/(Duplicate entry|value:?) '(?:[^'\\]|\\.)*'/gi, "$1 '<érték>'")
    .replace(/(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}(?:\.[\w-]+)*/g, '<kulcs>')
    .slice(0, 1000);
}

// A Node hívási lánca -> Sentry-keretek (a legrégebbi hívás az első).
function parseStack(stack) {
  const frames = [];
  for (const line of String(stack ?? '').split('\n')) {
    const match = /^\s*at (?:(.+?) \()?(?:file:\/\/)?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!match) continue;
    const [, name, file, lineno, colno] = match;
    const inside = path.isAbsolute(file) && file.startsWith(ROOT + path.sep);
    const filename = (inside ? path.relative(ROOT, file) : file).split(path.sep).join('/');
    frames.push({
      function: name ?? '<névtelen>',
      filename: inside ? filename : redact(filename),
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: inside && !filename.includes('node_modules/'),
    });
  }
  return frames.slice(0, 50).reverse();
}

class ErrorReporter {
  // options: { dsn, release, fetch, now, log }
  constructor(options = {}) {
    this.target = parseDsn(options.dsn);
    this.release = options.release ?? null;
    this.fetch = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? console;
    this.seen = new Map(); // lenyomat -> { at, repeats }
    this.day = 0;
    this.sentToday = 0;
    this.pausedUntil = 0;
    this.failed = false;
    this.pending = new Set();
    if (options.dsn && !this.target) this.log.warn('Hibajelentés: a SENTRY_DSN hibás, nem küldök hibát a Sentry-be.');
  }

  get enabled() {
    return Boolean(this.target);
  }

  // Küldhető-e most; ha igen, visszaadja, hányszor ismétlődött a hiba az előző küldés óta, különben null.
  admit(fingerprint) {
    const now = this.now();
    if (now < this.pausedUntil) return null;
    const last = this.seen.get(fingerprint);
    if (last && now - last.at < REPEAT_MS) {
      last.repeats += 1;
      return null;
    }
    const day = Math.floor(now / DAY_MS);
    if (day !== this.day) {
      this.day = day;
      this.sentToday = 0;
    }
    if (this.sentToday >= MAX_PER_DAY) return null;
    this.sentToday += 1;
    this.seen.delete(fingerprint);
    this.seen.set(fingerprint, { at: now, repeats: 0 });
    if (this.seen.size > MAX_TRACKED) this.seen.delete(this.seen.keys().next().value);
    return last?.repeats ?? 0;
  }

  buildEvent({ level, category, message, stack, commandName, repeats }) {
    const frames = parseStack(stack);
    const type = /^(?:Uncaught )?([A-Z]\w*(?:Error|Exception))\b/.exec(String(stack ?? ''))?.[1] ?? category;
    return {
      event_id: crypto.randomBytes(16).toString('hex'),
      timestamp: this.now() / 1000,
      platform: 'node',
      level: LEVELS[level] ?? 'error',
      environment: 'production',
      ...(this.release ? { release: this.release } : {}),
      transaction: commandName ? `/${commandName}` : category,
      tags: { terulet: category, ...(commandName ? { parancs: commandName } : {}) },
      extra: { ismetlodott: repeats },
      exception: { values: [{ type, value: redact(message), ...(frames.length ? { stacktrace: { frames } } : {}) }] },
    };
  }

  // Sosem dob hibát, és nem kell megvárni.
  capture({ level = 'error', category = 'general', message, stack = null, commandName = null }) {
    if (!this.target || !LEVELS[level]) return;
    try {
      const repeats = this.admit(`${category}|${redact(message)}`);
      if (repeats === null) return;
      const event = this.buildEvent({ level, category, message, stack, commandName, repeats });
      const task = this.send(event).finally(() => this.pending.delete(task));
      this.pending.add(task);
    } catch (error) {
      this.log.warn(`Hibajelentés: nem sikerült összeállítani (${error.message}).`);
    }
  }

  async send(event) {
    try {
      const response = await this.fetch(this.target.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=cs2hun-bot/1.0, sentry_key=${this.target.key}`,
        },
        body: `${JSON.stringify({ event_id: event.event_id })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.arrayBuffer().catch(() => {});
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        this.pausedUntil = this.now() + (seconds > 0 ? seconds : 60) * 1000;
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.failed = false;
    } catch (error) {
      // Egyszer szól, amíg újra nem sikerül: a hibajelentő ne árassza el a konzolt.
      if (!this.failed) this.log.warn(`Hibajelentés: a Sentry nem fogadta (${error.message}).`);
      this.failed = true;
    }
  }

  // Kilépés előtt: a folyamatban lévő küldések (egyenként legfeljebb TIMEOUT_MS).
  async flush() {
    await Promise.allSettled([...this.pending]);
  }
}

module.exports = { ErrorReporter, parseDsn, parseStack, redact };
