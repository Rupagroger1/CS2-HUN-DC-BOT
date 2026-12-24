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
// - Ugyanitt egy olvasó végpont is van a játékszerver saját pluginjának (CS2HUN): GET /cs2-api/<ARENA_LOG_TOKEN>/players
//   ?ids=<SteamID64,...> a játékosok ELO-ja és helyezése (a táblához, a belépési üzenethez, a !elo parancshoz) és az egymás
//   elleni mérlegük (h2h: a párbaj kártyájához, 2026-12-20; arenaRatings.js, getHeadToHead), és
//   GET /cs2-api/<ARENA_LOG_TOKEN>/top?limit=N a toplista eleje (!top), és GET /cs2-api/<ARENA_LOG_TOKEN>/admins (és a VIP-ek) a
//   játékszerver adminjai a Discord-rangból (SteamID és rang, arenaAdmins.js), és GET /cs2-api/<ARENA_LOG_TOKEN>/duels
//   ?after=<sorszám> a friss párbajok ELO-változása (a plugin kiírja a chatbe; csak a játékbeli név szerepel benne).
//   Ugyanaz a kulcs és ugyanaz az IP-szűrés védi, mint a naplót: csak a játékszerverről kérdezhető. Csak olvas,
//   Discord-azonosítót nem ad ki.
// - POST /cs2-api/<ARENA_LOG_TOKEN>/duel (JSON, ugyanúgy védve): a plugin jelzései (arenaLog.js):
//   { "type": "start", "a": SteamID64, "b": SteamID64, "headshotOnly": bool, "at": "12/05/2026 - 21:40:01.123" } – a
//   párbaj kezdete („csak fejlövés” körben nem jár fejlövés-bónusz; az „at” a játékszerver órája, a naplósor alakjában), és { "type": "forfeit", "winner", "loser", "winnerName", "loserName", "id" } – a
//   párbajból sérülten kilépő játékos vereség, és { "type": "idle", "a", "b", "player", "idle": bool, "at" } – a párbaj (a
//   kezdete az „at”) egyik játékosa meg sem mozdult (és az előzőben sem): ha ő veszít, a párbaj nem számít (ELO 2, AFK).
// - POST /cs2-api/<ARENA_LOG_TOKEN>/admin (JSON, ugyanúgy védve): egy művelet a játékbeli adminpanelről, a bot adminnaplójába
//   (arenaAdminLog.js).
const http = require('node:http');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');
const { parseServerAddress } = require('./a2sQuery');
const { SKILL_PRIOR } = require('./arenaSkill');

const PATH_PREFIX = '/cs2-log/';
const API_PREFIX = '/cs2-api/';
const MAX_API_IDS = 64;
const MAX_API_TOP = 20;
// Legfeljebb ennyi játékidővel még „először jár itt” (lásd newcomers).
const FIRST_VISIT_SECONDS = 60;
const STEAM_ID64_PATTERN = /^7656\d{13}$/;
const MAX_BODY_BYTES = 512 * 1024;
// 16 KB a pályalista (type: maps, legfeljebb 100 pálya) miatt; a többi jelzés ennél jóval kisebb.
const MAX_API_BODY_BYTES = 16 * 1024;
const MIN_TOKEN_LENGTH = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
// Ennyi kapcsolat lehet egyszerre nyitva nem a játékszerver címéről (limitStrangers).
const MAX_STRANGERS = 20;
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
    // Az olvasó végpont adatforrása: getPlayers(ids) -> Map(steamId64 -> játékos | null), getLeaderboard(limit).
    this.api = options.api ?? null;
    // A játékszerver adminjai: getAdmins() -> [{ steamid, rank }] (arenaAdmins.js).
    this.admins = options.admins ?? null;
    // A /kihívás sorozatai (arenaChallenges.js): a plugin lekéri őket, és jelenti, kik vannak a szerveren.
    this.challenges = options.challenges ?? null;
    // A jelenlét és a játékidő (arenaPresence.js): a challenges kérés online= listájából (3 mp-enként).
    this.presence = options.presence ?? null;
    // Játékosjelentések (/report a játékban): arenaReports.js.
    this.reports = options.reports ?? null;
    this.adminLog = options.adminLog ?? null;
    // A szerver pályalistája (arenaServer.js: noteRotation): a plugin pályaváltáskor küldi (type: 'maps').
    this.rotation = options.rotation ?? null;
    this.lookup = options.lookup ?? ((host) => dns.lookup(host, { all: true }));
    this.server = null;
    this.allowed = new Set(this.staticIps);
    this.allowedRefreshedAt = 0;
    this.rejectedIps = new Set();
    this.strangers = 0;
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
    server.maxHeadersCount = 50;
    server.on('connection', (socket) => this.limitStrangers(socket));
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

  // A port nyilvános: idegen címről egyszerre legfeljebb MAX_STRANGERS kapcsolat lehet nyitva, a többit azonnal bontja. A
  // játékszerver kapcsolatait ez nem érinti, így tömeges kapcsolódás sem szorítja ki őket.
  limitStrangers(socket) {
    if (this.allowed.has(normalizeIp(socket.remoteAddress))) return;
    if (this.strangers >= MAX_STRANGERS) {
      socket.destroy();
      return;
    }
    this.strangers += 1;
    socket.once('close', () => { this.strangers -= 1; });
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

  replyJson(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value));
  }

  // Csak a játékszerver IP-jéről (a kulcs önmagában nem elég, a kapcsolat titkosítatlan).
  async remoteAllowed(req) {
    if (Date.now() - this.allowedRefreshedAt > ALLOWED_REFRESH_MS) {
      await this.refreshAllowed();
    }
    const remote = normalizeIp(req.socket?.remoteAddress);
    if (this.allowed.has(remote)) return remote;
    if (!this.rejectedIps.has(remote) && this.rejectedIps.size < 50) {
      this.rejectedIps.add(remote);
      console.warn(`1v1 napló-fogadó: helyes kulccsal, de ismeretlen IP-ről (${remote}) jött kérés, elutasítva. `
        + 'Ha ez a játékszerver, add meg az ARENA_LOG_ALLOWED_IPS beállításban.');
    }
    return null;
  }

  async handle(req, res) {
    const url = String(req.url ?? '');
    const path = url.split('?')[0];
    if (req.method === 'GET' && path.startsWith(API_PREFIX)) {
      await this.handleApi(req, res, url);
      return;
    }
    if (req.method === 'POST' && path.startsWith(API_PREFIX)) {
      await this.handleApiPost(req, res, path);
      return;
    }
    if (req.method !== 'POST' || !path.startsWith(PATH_PREFIX) || !this.tokenMatches(path.slice(PATH_PREFIX.length))) {
      req.resume();
      this.reply(res, 404, 'Not found');
      return;
    }
    const remote = await this.remoteAllowed(req);
    if (!remote) {
      req.resume();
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

// A plugin jelzései (POST /cs2-api/<kulcs>/duel): a párbaj kezdete, az AFK-jelzés és a feladás (arenaLog.js).
ArenaLogReceiver.prototype.handleApiPost = async function handleApiPost(req, res, path) {
  const rest = path.slice(API_PREFIX.length);
  const slash = rest.indexOf('/');
  const token = slash === -1 ? rest : rest.slice(0, slash);
  const endpoint = slash === -1 ? '' : rest.slice(slash + 1);
  const known = endpoint === 'duel' || (endpoint === 'report' && this.reports) || (endpoint === 'admin' && this.adminLog);
  if (!this.ingest || !this.tokenMatches(token) || !known) {
    req.resume();
    this.reply(res, 404, 'Not found');
    return;
  }
  if (!await this.remoteAllowed(req)) {
    req.resume();
    this.reply(res, 403, 'Forbidden');
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_API_BODY_BYTES) {
      this.reply(res, 413, 'Too large');
      req.destroy();
      return;
    }
    chunks.push(chunk);
  }
  let body = null;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object') {
    this.replyJson(res, 400, { error: 'invalid' });
    return;
  }
  if (endpoint === 'report') {
    try {
      const result = await this.reports.accept(body);
      this.replyJson(res, result.status === 'invalid' ? 400 : 200, result);
    } catch (error) {
      // Nem sikerült elmenteni: a plugin ugyanezzel az azonosítóval újra próbálja.
      console.warn(`1v1 jelentések: egy jelentés mentése nem sikerült: ${error.message}`);
      this.replyJson(res, 503, { error: 'unavailable' });
    }
    return;
  }
  if (endpoint === 'admin') {
    try {
      const result = await this.adminLog.accept(body);
      this.replyJson(res, result.status === 'invalid' ? 400 : 200, result);
    } catch (error) {
      console.warn(`1v1 adminnapló: egy művelet naplózása nem sikerült: ${error.message}`);
      this.replyJson(res, 503, { error: 'unavailable' });
    }
    return;
  }
  if (body.type === 'start') {
    const ok = this.ingest.noteDuelStart({
      a: body.a,
      b: body.b,
      headshotOnly: body.headshotOnly === true,
      styleSignal: body.styleSignal === true,
      serverTime: typeof body.at === 'string' ? body.at.slice(0, 40) : null,
    });
    this.replyJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: 'invalid' });
    return;
  }
  if (body.type === 'kill') {
    // Stílusbónusz (késes ölés, noscope, tiszta győzelem; arenaLog.noteDuelKill).
    const ok = this.ingest.noteDuelKill({
      a: body.a,
      b: body.b,
      winner: body.winner,
      knife: body.knife === true,
      noscope: body.noscope === true,
      flawless: body.flawless === true,
      serverTime: typeof body.at === 'string' ? body.at.slice(0, 40) : null,
    });
    this.replyJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: 'invalid' });
    return;
  }
  if (body.type === 'idle') {
    const ok = this.ingest.noteDuelIdle({
      a: body.a, b: body.b, player: body.player, idle: body.idle !== false, serverTime: typeof body.at === 'string' ? body.at.slice(0, 40) : null,
    });
    this.replyJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: 'invalid' });
    return;
  }
  if (body.type === 'maps') {
    // A pályaszavazás listája (név és Workshop-azonosító); a weboldal pályalistája ebből készül.
    const ok = this.rotation ? await this.rotation.noteRotation(body.maps).catch(() => false) : false;
    this.replyJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: 'invalid' });
    return;
  }
  if (body.type === 'forfeit') {
    const result = await this.ingest.recordForfeit({
      winner: body.winner, loser: body.loser, winnerName: body.winnerName, loserName: body.loserName, id: body.id,
    }).catch((error) => ({ status: 'error', error }));
    if (result.status === 'error') {
      console.warn(`1v1 feladás: a mentés nem sikerült: ${result.error?.message ?? result.error}`);
      this.replyJson(res, 503, { error: 'unavailable' });
      return;
    }
    this.replyJson(res, result.status === 'invalid' ? 400 : 200, { status: result.status });
    return;
  }
  this.replyJson(res, 400, { error: 'invalid' });
};

// A közös rész a játékos-adatokban: a plugin ennyit kap (nevet és Discord-azonosítót nem).
// mmr: a párosítás értéke (ELO 3, a rejtett tudásérték; src/services/arenaSkill.js): a még nem játszott játékosé az
// újoncok kezdőértéke.
function publicPlayer(player) {
  if (!player) return { elo: null, tier: null, rank: null, wins: 0, losses: 0, ranked: false, mmr: SKILL_PRIOR };
  return {
    elo: player.elo,
    mmr: Number.isFinite(player.matchRating) ? player.matchRating : SKILL_PRIOR,
    // A megszerzett (védett) rang: 0 = Silver I … 17 = Global Elite (arenaTiers.js).
    tier: player.tier ?? null,
    rank: player.rank ?? null,
    wins: player.wins,
    losses: player.losses,
    ranked: player.rank != null,
  };
}

// Aki most jár itt először (a plugin üdvözli, Chat.cs): se párbaja, se FIRST_VISIT_SECONDS-nál több játékideje (a mostani
// belépés első másodpercei már benne lehetnek). Ha a játékidő nem kérdezhető le, inkább senkit nem köszöntünk újként.
ArenaLogReceiver.prototype.newcomers = async function newcomers(ids) {
  if (!ids.length || typeof this.presence?.playtimeOf !== 'function') return new Set();
  try {
    const times = await this.presence.playtimeOf(ids);
    return new Set(ids.filter((id) => (times.get(id) ?? 0) <= FIRST_VISIT_SECONDS));
  } catch (error) {
    console.warn(`1v1 plugin-végpont: a játékidő nem kérdezhető le: ${error.message}`);
    return new Set();
  }
};

ArenaLogReceiver.prototype.handleApi = async function handleApi(req, res, url) {
  req.resume();
  const parsed = new URL(url, 'http://localhost');
  const rest = parsed.pathname.slice(API_PREFIX.length);
  const slash = rest.indexOf('/');
  const token = slash === -1 ? rest : rest.slice(0, slash);
  const endpoint = slash === -1 ? '' : rest.slice(slash + 1);
  const source = endpoint === 'admins' ? this.admins : (endpoint === 'challenges' ? this.challenges ?? this.presence : this.api);
  if (!source || !this.tokenMatches(token) || !['players', 'top', 'admins', 'duels', 'challenges'].includes(endpoint)) {
    this.reply(res, 404, 'Not found');
    return;
  }
  if (!await this.remoteAllowed(req)) {
    this.reply(res, 403, 'Forbidden');
    return;
  }
  if (endpoint === 'admins') {
    // Hibánál 503: a plugin ilyenkor nem változtat a meglévő jogokon (senki nem veszíti el egy pillanatnyi hiba miatt).
    const admins = await this.admins.getAdmins().catch((error) => {
      console.warn(`1v1 adminok: a lista nem állítható össze: ${error.message}`);
      return null;
    });
    if (!admins) {
      this.replyJson(res, 503, { error: 'unavailable' });
      return;
    }
    // A VIP-ek (Discord VIP-rang, Steam-összekötéssel): a plugin csak kiemeli őket, jogot nem kapnak.
    const vips = typeof this.admins.getVips === 'function' ? await this.admins.getVips().catch(() => []) : [];
    this.replyJson(res, 200, { admins: admins.map(({ steamid, rank }) => ({ steamid, rank })), vips: [...vips] });
    return;
  }
  if (endpoint === 'challenges') {
    // A futó /kihívás sorozatok (két SteamID, nevek, állás); az online= a szerveren lévő játékosok SteamID-je
    // (vesszővel), ebből tudja a bot, ki van fent (a távollét a sorozatban feladás). Discord-azonosító nincs benne.
    const online = [...new Set(String(parsed.searchParams.get('online') ?? '').split(',').map((id) => id.trim()))]
      .filter((id) => STEAM_ID64_PATTERN.test(id))
      .slice(0, MAX_API_IDS);
    // A jelenlét (ki van az arénákban) és a játékidő: a kérés maga a jelzés, üres szerveren is jön.
    try {
      this.presence?.note(online);
    } catch (error) {
      console.warn(`1v1 jelenlét: a jelzés nem dolgozható fel: ${error.message}`);
    }
    if (!this.challenges) {
      this.replyJson(res, 200, { challenges: [] });
      return;
    }
    await this.challenges.load?.();
    this.replyJson(res, 200, { challenges: this.challenges.pollFromServer(online) });
    return;
  }
  if (endpoint === 'duels') {
    // A friss párbajok (ki mennyi ELO-t kapott vagy veszített): a plugin pár másodpercenként kéri, és kiírja a chatbe.
    // Csak a játékban látható adatok (SteamID, játékbeli név, ELO); Discord-azonosító nincs benne.
    if (typeof this.api.getDuelFeed !== 'function') {
      this.reply(res, 404, 'Not found');
      return;
    }
    this.replyJson(res, 200, this.api.getDuelFeed(Number.parseInt(parsed.searchParams.get('after') ?? '-1', 10)));
    return;
  }
  if (endpoint === 'players') {
    const ids = [...new Set(String(parsed.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()))]
      .filter((id) => STEAM_ID64_PATTERN.test(id))
      .slice(0, MAX_API_IDS);
    const found = ids.length ? await this.api.getPlayers(ids) : new Map();
    const newcomers = await this.newcomers(ids.filter((id) => !found.get(id)));
    const players = {};
    for (const id of ids) {
      players[id] = publicPlayer(found.get(id) ?? null);
      if (newcomers.has(id)) players[id].first = true;
    }
    // Az egymás elleni mérleg a fent lévők között (a párbaj kártyáján, Arena/HeadToHead.cs): hiba esetén null, a plugin
    // ilyenkor a mérleget nem mutatja (az ELO attól még megy).
    let h2h = null;
    if (typeof this.api.getHeadToHead === 'function') {
      h2h = await this.api.getHeadToHead(ids).then(({ upTo, pairs }) => ({
        upTo,
        pairs: pairs.map(({ winner, loser, count }) => ({ w: winner, l: loser, n: count })),
      })).catch((error) => {
        console.warn(`1v1 plugin-végpont: az egymás elleni mérleg nem kérdezhető le: ${error.message}`);
        return null;
      });
    }
    this.replyJson(res, 200, { players, minDuels: this.api.minDuels ?? null, h2h });
    return;
  }
  const limit = Math.max(1, Math.min(MAX_API_TOP, Number.parseInt(parsed.searchParams.get('limit') ?? '', 10) || 5));
  const rows = await this.api.getLeaderboard(limit);
  this.replyJson(res, 200, {
    players: rows.map((row) => ({ rank: row.rank, name: row.name ?? '?', elo: row.elo, tier: row.tier ?? null, wins: row.wins, losses: row.losses })),
  });
};

module.exports = {
  ArenaLogReceiver,
  PATH_PREFIX,
  API_PREFIX,
  MIN_TOKEN_LENGTH,
};
