// A közösségi 1v1 szerver naplójának fogadása: a CS2 játékszerver a `logaddress_add_http` paranccsal HTTP POST-tal
// küldi a naplósorait a botnak, ez a modul fogadja, és továbbadja a feldolgozónak (arenaLog.js → arenaRatings.js).
//
// - A bot a Cybrancee-szerverének saját portján figyel (a panel Ports/Network fülén látszik; a Pterodactyl a
//   SERVER_PORT változóban adja át, vagy ARENA_LOG_PORT-tal adható meg).
// - Cím: POST http://<a bot IP-je>:<port>/cs2-log/<ARENA_LOG_TOKEN>. A CS2 fejlécet nem tud küldeni, ezért a titok a
//   címben van; rossz cím vagy titok esetén a válasz egyszerű 404 (nem árulja el, hogy itt mi fut).
// - Csak a játékszerver IP-jéről fogad (az ARENA_SERVER_ADDRESS feloldott címe, és az ARENA_LOG_ALLOWED_IPS-ben
//   megadottak). Így a titok önmagában (a kapcsolat titkosítatlan) sem elég ahhoz, hogy valaki hamis párbajt küldjön.
// - Amíg nincs ARENA_LOG_TOKEN, a fogadó nem indul el, és a bot nem nyit portot.
const http = require('node:http');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');
const { parseServerAddress } = require('./a2sQuery');

const PATH_PREFIX = '/cs2-log/';
const MAX_BODY_BYTES = 512 * 1024;
const MIN_TOKEN_LENGTH = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
const ALLOWED_REFRESH_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

function normalizeIp(value) {
  const text = String(value ?? '').trim();
  return text.startsWith('::ffff:') && net.isIPv4(text.slice(7)) ? text.slice(7) : text;
}

function parseIpList(value) {
  return String(value ?? '')
    .split(/[\s,;]+/)
    .map(normalizeIp)
    .filter((ip) => net.isIP(ip));
}

function parsePort(value) {
  const number = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isInteger(number) && number >= 1 && number <= 65535 ? number : null;
}

function digest(text) {
  return crypto.createHash('sha256').update(String(text)).digest();
}

class ArenaLogReceiver {
  constructor(options = {}) {
    this.token = String(options.token ?? '').trim();
    this.port = parsePort(options.port);
    this.host = options.host ?? '0.0.0.0';
    this.staticIps = parseIpList(options.allowedIps);
    this.serverAddress = parseServerAddress(options.serverAddress);
    this.ingest = options.ingest ?? null;
    this.lookup = options.lookup ?? ((host) => dns.lookup(host, { all: true }));
    this.server = null;
    this.allowed = new Set(this.staticIps);
    this.allowedRefreshedAt = 0;
    this.rejectedIps = new Set();
    this.firstDataLogged = false;
    this.ingestWarned = false;
    this.tokenDigest = this.token ? digest(this.token) : null;
  }

  // Miért nem indul (null, ha indulhat).
  disabledReason() {
    if (!this.token) return 'nincs megadva ARENA_LOG_TOKEN';
    if (this.token.length < MIN_TOKEN_LENGTH || !TOKEN_PATTERN.test(this.token)) {
      return `az ARENA_LOG_TOKEN legalább ${MIN_TOKEN_LENGTH} karakter legyen, csak betű, szám, - és _`;
    }
    if (!this.port) return 'nincs port (ARENA_LOG_PORT vagy a Pterodactyl SERVER_PORT)';
    if (!this.serverAddress && !this.staticIps.length) {
      return 'nincs megadva, honnan jöhet napló (ARENA_SERVER_ADDRESS vagy ARENA_LOG_ALLOWED_IPS)';
    }
    if (!this.ingest) return 'nincs feldolgozó';
    return null;
  }

  async start() {
    if (this.server) return true;
    const reason = this.disabledReason();
    if (reason) {
      console.log(`1v1 napló-fogadó: kikapcsolva (${reason}).`);
      return false;
    }
    await this.refreshAllowed();
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) this.reply(res, 500);
      });
    });
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.headersTimeout = REQUEST_TIMEOUT_MS;
    server.keepAliveTimeout = 30_000;
    const listening = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, this.host, () => {
        server.off('error', reject);
        resolve(true);
      });
    }).catch((error) => {
      // Pl. a port foglalt: a bot többi része ettől még fut, csak a párbajok nem érkeznek meg.
      console.warn(`1v1 napló-fogadó: a ${this.port}-es port nem nyitható meg: ${error.message}`);
      return false;
    });
    if (!listening) return false;
    server.on('error', (error) => console.warn(`1v1 napló-fogadó hiba: ${error.message}`));
    this.server = server;
    const allowed = this.allowed.size ? [...this.allowed].join(', ') : 'még egy sem (a cím nem oldható fel)';
    console.log(`1v1 napló-fogadó: figyel a ${this.port}-es porton, a játékszerver címe(i): ${allowed}.`);
    return true;
  }

  stop() {
    this.server?.close();
    this.server?.closeAllConnections?.();
    this.server = null;
  }

  get address() {
    return this.server?.address() ?? null;
  }

  // A játékszerver IP-címei: a megadottak + az ARENA_SERVER_ADDRESS feloldva (domainnél 10 percenként újra).
  async refreshAllowed(now = Date.now()) {
    const next = new Set(this.staticIps);
    if (this.serverAddress) {
      if (net.isIP(this.serverAddress.host)) {
        next.add(normalizeIp(this.serverAddress.host));
      } else {
        try {
          const records = await this.lookup(this.serverAddress.host);
          for (const record of Array.isArray(records) ? records : [records]) {
            if (record?.address) next.add(normalizeIp(record.address));
          }
        } catch {
          // A névfeloldás átmeneti hibájánál marad az előző lista.
          for (const ip of this.allowed) next.add(ip);
        }
      }
    }
    this.allowed = next;
    this.allowedRefreshedAt = now;
  }

  tokenMatches(given) {
    if (!this.tokenDigest) return false;
    return crypto.timingSafeEqual(digest(given), this.tokenDigest);
  }

  reply(res, status, body = '') {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  }

  async handle(req, res) {
    const url = String(req.url ?? '');
    const path = url.split('?')[0];
    if (req.method !== 'POST' || !path.startsWith(PATH_PREFIX) || !this.tokenMatches(path.slice(PATH_PREFIX.length))) {
      req.resume();
      this.reply(res, 404, 'Not found');
      return;
    }
    if (Date.now() - this.allowedRefreshedAt > ALLOWED_REFRESH_MS) {
      await this.refreshAllowed();
    }
    const remote = normalizeIp(req.socket?.remoteAddress);
    if (!this.allowed.has(remote)) {
      req.resume();
      if (!this.rejectedIps.has(remote) && this.rejectedIps.size < 50) {
        this.rejectedIps.add(remote);
        console.warn(`1v1 napló-fogadó: helyes kulccsal, de ismeretlen IP-ről (${remote}) jött napló, elutasítva. `
          + 'Ha ez a játékszerver, add meg az ARENA_LOG_ALLOWED_IPS beállításban.');
      }
      this.reply(res, 403, 'Forbidden');
      return;
    }

    const chunks = [];
    let size = 0;
    let tooLarge = false;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        break;
      }
      chunks.push(chunk);
    }
    if (tooLarge) {
      this.reply(res, 413, 'Too large');
      req.destroy();
      return;
    }
    this.reply(res, 200, 'ok');
    const text = Buffer.concat(chunks).toString('utf8');
    if (!this.firstDataLogged) {
      this.firstDataLogged = true;
      console.log(`1v1 napló-fogadó: megérkeztek az első naplósorok a játékszervertől (${remote}).`);
    }
    const results = await this.ingest.ingestText(text).catch((error) => [{ status: 'error', error }]);
    const failed = results.find((result) => result.status === 'error');
    if (failed && !this.ingestWarned) {
      this.ingestWarned = true;
      console.warn(`1v1 napló-fogadó: egy párbaj mentése nem sikerült: ${failed.error?.message ?? failed.error}`);
    } else if (!failed && results.some((result) => result.status === 'recorded') && this.ingestWarned) {
      this.ingestWarned = false;
      console.log('1v1 napló-fogadó: a párbajok mentése helyreállt.');
    }
  }
}

module.exports = {
  ArenaLogReceiver,
  PATH_PREFIX,
  MIN_TOKEN_LENGTH,
};
