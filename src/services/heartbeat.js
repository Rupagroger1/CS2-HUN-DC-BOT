// Életjel a Healthchecks.io-nak (https://healthchecks.io/docs/http_api/): ha elmarad, onnan jön az értesítés, így az is kiderül,
// ha a bot (vagy az egész tárhely) áll, és emiatt magától nem tudna szólni. Leírás: docs/kulso-szolgaltatasok.md.
//   HEALTHCHECK_BOT_URL     – 5 percenként, amíg a bot él és kapcsolódik a Discordhoz
//   HEALTHCHECK_BACKUP_URL  – minden adatbázis-mentés után (hibánál azonnali „/fail” jelzés)
const INTERVAL_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

function checkUrl(raw) {
  try {
    const url = new URL(String(raw ?? '').trim());
    if (url.protocol !== 'https:') return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

class Heartbeat {
  // options: { botUrl, backupUrl, isAlive(), fetch, log }
  constructor(options = {}) {
    this.botUrl = checkUrl(options.botUrl);
    this.backupUrl = checkUrl(options.backupUrl);
    this.isAlive = options.isAlive ?? (() => true);
    this.fetch = options.fetch ?? ((...args) => fetch(...args));
    this.log = options.log ?? console;
    this.timer = null;
    this.failed = false;
    for (const [name, raw, url] of [['HEALTHCHECK_BOT_URL', options.botUrl, this.botUrl], ['HEALTHCHECK_BACKUP_URL', options.backupUrl, this.backupUrl]]) {
      if (raw && !url) this.log.warn(`Életjel: a ${name} hibás (https:// címnek kell lennie).`);
    }
  }

  start() {
    if (!this.botUrl || this.timer) return;
    const beat = () => { if (this.isAlive()) void this.ping(this.botUrl); };
    beat();
    this.timer = setInterval(beat, INTERVAL_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async backupFinished(ok) {
    if (this.backupUrl) await this.ping(ok ? this.backupUrl : `${this.backupUrl}/fail`);
  }

  async ping(url) {
    try {
      const response = await this.fetch(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) });
      await response.arrayBuffer().catch(() => {});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.failed = false;
    } catch (error) {
      if (!this.failed) this.log.warn(`Életjel: a Healthchecks.io nem érhető el (${error.message}).`);
      this.failed = true;
    }
  }
}

module.exports = { Heartbeat };
