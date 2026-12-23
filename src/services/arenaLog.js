// A közösségi 1v1 szerver naplójának feldolgozása: a CS2 játékszerver a saját naplósorait HTTP-n küldi a botnak
// (logaddress_add_http, lásd arenaLogReceiver.js), ebből a modul kiszűri a megnyert párbajokat, és átadja az
// ELO-számításnak (arenaRatings.js).
//
// Egy aréna-körben az ölés dönti el a párbajt, ezért minden két ember közti ölés egy megnyert párbaj. Nem számít:
// - a bot (BOT) és a konzol, a világ (zuhanás), az öngyilkosság és a csapattárs megölése;
// - a körök közötti ölés: a „Round_End” (és a pályaváltás, „Match_Start”) után a következő „Round_Start”-ig nem
//   számolunk;
// - a bemelegítés („Warmup_Start” … „Warmup_End”), ha a szerver külön naplózza.
// A bot indulásakor (újraindulás, frissítés) kör közbennek vesszük az állapotot: a saját arénában (instant) egy kör a
// teljes pálya (15 perc), és a „kör eleje” sorig várva újraindulás után akár 15 percnyi párbaj kimaradt volna
// (2026-11-10, átnézés). A K4-Arenas rövid köreinél ez legfeljebb egy félbe kapott kör ölését jelenti, ami ugyanúgy
// valódi párbaj.
//
// A naplósor formája (fájlban „L ” előtaggal, HTTP-n ezredmásodperccel):
//   10/26/2026 - 21:40:01.123 - "Név<12><[U:1:12345]><CT>" [10 20 30] killed "Név2<13><[U:1:678]><TERRORIST>" [1 2 3] with "ak47" (headshot)
const crypto = require('node:crypto');

const STEAM_ID64_BASE = 76561197960265728n;
const PREFIX = /^(?:L\s+)?\d{2}\/\d{2}\/\d{4}\s+-\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?(?::\s+|\s+-\s+)/;
// Egy szereplő: "Név<sorszám><azonosító><csapat>". A név tetszőleges szöveg (idézőjel, „<3” is lehet benne), de teljes
// szereplő-jelölés nem: mindig a sor első jelölése számít. Így a játékos által írt szöveg (chat) sosem lehet a naplóban
// szereplő esemény része (biztonsági átvizsgálás, 2026-12-23).
const IDENTITY = String.raw`<(\d*)><(\[U:[01]:\d+\]|STEAM_[0-5]:[01]:\d+|BOT|Console)><([A-Za-z]*)>"`;
const ENTITY = String.raw`"((?:(?!<\d*><(?:\[U:[01]:\d+\]|STEAM_[0-5]:[01]:\d+|BOT|Console)><[A-Za-z]*>" ).){1,160}?)${IDENTITY}`;
const VECTOR = String.raw`\[(-?[\d.]+ -?[\d.]+ -?[\d.]+)\]`;
const KILL = new RegExp(String.raw`^${ENTITY} ${VECTOR} killed ${ENTITY} ${VECTOR} with "([^"]*)"(?: \(([^)]*)\))?\s*$`);
const WORLD = /^World triggered "([A-Za-z_]+)"(?: on "([^"]*)")?\s*$/;
const MAX_LINE_LENGTH = 1024;
const STEAM_ID64_PATTERN = /^7656\d{13}$/;
// A „csak fejlövés” párbaj jelzése ennyi ideig érvényes (a párbaj legfeljebb 60 mp, a napló pár mp-cel később jön).
const HEADSHOT_ONLY_TTL_MS = 120_000;
// Megerősítés a plugintól (biztonsági átvizsgálás, 2026-12-23): egy naplózott ölés csak akkor párbaj, ha a plugin is
// jelezte a pár párbaját (type: start vagy kill), és a jelenlét szerint mindketten a szerveren vannak. Csak akkor szab
// feltételt, ha a jelzések biztosan jönnek: CONFIRM_AFTER igazolt párbaj után (a bot indulásakor futó párbajok jelzése
// elveszett). Ha egymás után CONFIRM_GIVE_UP ölés jön igazolás nélkül (pl. a plugin jelzése leállt), a szabály a
// következő igazolt párbajig szünetel, hogy valódi párbaj ne vesszen el.
const CONFIRM_AFTER = 3;
const CONFIRM_GIVE_UP = 6;
const UNCONFIRMED_LOG_MS = 10 * 60_000;
const pairKey = (a, b) => [String(a), String(b)].sort().join(':');
// A naplósor ideje („10/26/2026 - 21:40:01.123”) a játékszerver órája szerint, összehasonlítható számként (a plugin a párbaj
// kezdetét ugyanígy, ugyanazzal az órával küldi; lásd noteDuelStart). Időzónát nem számol: mindkettő ugyanaz a helyi idő.
const LOG_TIME = /^(?:L\s+)?(\d{2})\/(\d{2})\/(\d{4})\s+-\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?/;
function parseLogTime(text) {
  const match = LOG_TIME.exec(String(text ?? '').trim());
  if (!match) return null;
  const [, month, day, year, hour, minute, second, ms = '0'] = match;
  const time = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), Number(ms.padEnd(3, '0')));
  return Number.isFinite(time) ? time : null;
}
const TEAMS = new Set(['CT', 'TERRORIST']);

// [U:1:N] vagy STEAM_X:Y:Z → 64 bites Steam-azonosító (szövegként, ahogy a user_steam_links is tárolja).
function toSteamId64(raw) {
  const text = String(raw ?? '');
  let match = /^\[U:[01]:(\d+)\]$/.exec(text);
  if (match) return (STEAM_ID64_BASE + BigInt(match[1])).toString();
  match = /^STEAM_[0-5]:([01]):(\d+)$/.exec(text);
  if (match) return (STEAM_ID64_BASE + BigInt(match[2]) * 2n + BigInt(match[1])).toString();
  return null;
}

function entity(name, slot, rawId, team) {
  return {
    name: String(name ?? '').trim(),
    slot: slot === '' ? null : Number(slot),
    steamId64: toSteamId64(rawId),
    bot: rawId === 'BOT',
    team: String(team ?? ''),
  };
}

// Egy naplósor értelmezése: { type: 'kill', … } | { type: 'world', event, value } | null (minden más sor).
function parseLogLine(rawLine) {
  const line = String(rawLine ?? '').replace(/\r$/, '');
  if (!line || line.length > MAX_LINE_LENGTH) return null;
  const body = line.replace(PREFIX, '');
  const world = WORLD.exec(body);
  if (world) {
    return { type: 'world', event: world[1], value: world[2] ?? null };
  }
  const kill = KILL.exec(body);
  if (!kill) return null;
  const modifiers = String(kill[12] ?? '').split(/\s+/).filter(Boolean);
  return {
    type: 'kill',
    attacker: entity(kill[1], kill[2], kill[3], kill[4]),
    victim: entity(kill[6], kill[7], kill[8], kill[9]),
    weapon: String(kill[11] ?? '').slice(0, 32),
    headshot: modifiers.includes('headshot'),
  };
}

// A párbaj (ölés) eldöntése: null, ha számít, különben az ok, amiért nem.
function duelRejectionReason(event) {
  const { attacker, victim } = event;
  if (attacker.bot || victim.bot) return 'bot';
  if (!attacker.steamId64 || !victim.steamId64) return 'not_player';
  if (attacker.steamId64 === victim.steamId64) return 'self';
  if (!TEAMS.has(attacker.team) || !TEAMS.has(victim.team)) return 'no_team';
  if (attacker.team === victim.team) return 'teamkill';
  return null;
}

// A naplót soronként, sorrendben feldolgozó állapotgép. Az egyidejű kéréseket sorba állítja, így a körök állapota
// (kör közben vagyunk-e) mindig a sorok sorrendjét követi.
class ArenaLogIngest {
  constructor({ ratings, presence = null, now = () => Date.now() } = {}) {
    this.ratings = ratings;
    // A szerveren lévők a plugin jelzéséből (arenaPresence.js); nélküle a jelenlétet nem nézi.
    this.presence = presence;
    this.now = now;
    this.confirmed = 0;
    this.unconfirmedInRow = 0;
    this.unconfirmedLoggedAt = null;
    // Induláskor kör közben (lásd fent): az első „Round_End”/„Match_Start” után már a naplósorok szerint.
    this.inRound = true;
    this.warmup = false;
    this.map = null;
    this.queue = Promise.resolve();
    // A játékszerver pluginjának jelzése a párbaj kezdetén: pár -> lejárat, ha „csak fejlövés” kör (noteDuelStart).
    this.headshotOnly = new Map();
    // Ugyanez a párbaj kezdetének idejével (a játékszerver órája szerint): pár -> [{ startedAt, headshotOnly, until }].
    this.duelStarts = new Map();
    // Stílusbónusz (2026-12-09): ennyi ideig vár az ölés feldolgozása a plugin „kill” jelzésére (noteDuelKill), ha a
    // párbaj kezdetén a plugin jelezte, hogy küldeni fogja (styleSignal). A jelzés azonnali HTTP, a napló kötegekben jön,
    // így szinte mindig előbb ér ide; ha mégsem jön meg, a párbaj bónusz nélkül számít.
    this.styleWaitMs = 1500;
    this.stats = { batches: 0, lines: 0, kills: 0, duels: 0, rated: 0, afk: 0, duplicates: 0, ignored: {}, errors: 0 };
    this.lastDataAt = null;
    this.lastError = null;
  }

  // Egy HTTP-kérés teljes szövege (több sor). A visszaadott ígéret a feldolgozás végén teljesül.
  ingestText(text, { receivedAt = this.now() } = {}) {
    const entries = String(text ?? '').split('\n').filter((line) => line.trim()).map((line) => ({ line, event: parseLogLine(line) }));
    // A plugin jelzésére minden ölés a megérkezésétől vár, egymással párhuzamosan. A sorban egymás után várva telt háznál,
    // akadozó jelzésekkel a várakozások összeadódnának, és a párbajok egyre később (vagy meg sem) kerülnének be.
    for (const entry of entries) {
      if (entry.event && entry.event.type !== 'world') entry.waited = this.waitForSignals(entry.event, parseLogTime(entry.line));
    }
    const run = this.queue.then(() => this.processEntries(entries, receivedAt));
    this.queue = run.catch(() => {});
    return run;
  }

  async processEntries(entries, receivedAt) {
    this.stats.batches += 1;
    this.lastDataAt = receivedAt;
    const results = [];
    for (const { line, event, waited } of entries) {
      this.stats.lines += 1;
      if (!event) continue;
      if (event.type === 'world') {
        this.handleWorld(event);
        continue;
      }
      this.stats.kills += 1;
      try {
        // eslint-disable-next-line no-await-in-loop
        await waited;
        // eslint-disable-next-line no-await-in-loop
        results.push(await this.handleKill(event, line, receivedAt));
      } catch (error) {
        // Egy párbaj mentésének hibája (pl. adatbázis-kiesés) ne vigye el a kérés többi sorát.
        this.stats.errors += 1;
        this.lastError = error;
        results.push({ status: 'error', error });
      }
    }
    return results;
  }

  handleWorld({ event, value }) {
    switch (event) {
      case 'Round_Start':
        this.inRound = true;
        break;
      case 'Round_End':
      case 'Game_Over':
      case 'Game_Commencing':
        this.inRound = false;
        break;
      case 'Match_Start':
        this.inRound = false;
        this.warmup = false;
        this.map = value;
        break;
      case 'Warmup_Start':
        this.warmup = true;
        this.inRound = false;
        break;
      case 'Warmup_End':
        this.warmup = false;
        break;
      default:
        break;
    }
  }

  ignore(reason) {
    this.stats.ignored[reason] = (this.stats.ignored[reason] ?? 0) + 1;
    return { status: 'ignored', reason };
  }

  // A plugin a két ember közti párbaj kezdetén szól (POST /cs2-api/<kulcs>/duel, type: start): „csak fejlövés” körben
  // a győzelemért nem jár fejlövés-bónusz (ott minden győzelem fejlövés). Egy pár új párbaja felülírja a régit.
  // serverTime: a párbaj kezdete a játékszerver órája szerint, a naplósor alakjában. 2026-12-05 óta a visszavágó kb. 1 mp
  // múlva indul (a tulajdonos kérése), és az új párbaj jelzése (azonnali HTTP) megelőzheti az előző ölés naplósorát (a
  // napló kötegekben jön): a jelzés így az előző párbaj ölésére vonatkozott volna. Ezért a kezdés idejét is megőrizzük,
  // és az ölés a naplósor ideje szerint a hozzá tartozó (az utolsó előtte kezdődött) párbajt kapja (takeHeadshotOnly).
  noteDuelStart({ a, b, headshotOnly = false, styleSignal = false, at = this.now(), serverTime = null } = {}) {
    if (!STEAM_ID64_PATTERN.test(String(a ?? '')) || !STEAM_ID64_PATTERN.test(String(b ?? '')) || a === b) return false;
    const key = pairKey(a, b);
    if (headshotOnly) this.headshotOnly.set(key, at + HEADSHOT_ONLY_TTL_MS);
    else this.headshotOnly.delete(key);
    if (this.headshotOnly.size > 500) {
      for (const [pair, until] of this.headshotOnly) if (until < at) this.headshotOnly.delete(pair);
    }
    const startedAt = parseLogTime(serverTime);
    if (startedAt != null) {
      const entry = this.duelEntry(key, startedAt, at);
      entry.headshotOnly = headshotOnly === true;
      entry.styleSignal = styleSignal === true;
    }
    return true;
  }

  // Stílusbónusz (POST /cs2-api/<kulcs>/duel, type: kill; a tulajdonos kérése, 2026-12-09): a plugin a párbaj végén
  // jelzi, mivel nyert a győztes: késes ölés lőfegyveres körben (knife), noscope a mesterlövész-fegyverrel nem noscope
  // körben (noscope), és hogy az ellenfele nem sebezte meg (flawless). A plugin dönti el, hogy a kör megengedi-e.
  noteDuelKill({ a, b, winner, knife = false, noscope = false, flawless = false, at = this.now(), serverTime = null } = {}) {
    if (!STEAM_ID64_PATTERN.test(String(a ?? '')) || !STEAM_ID64_PATTERN.test(String(b ?? '')) || a === b) return false;
    if (String(winner) !== String(a) && String(winner) !== String(b)) return false;
    const startedAt = parseLogTime(serverTime);
    if (startedAt == null) return false;
    const entry = this.duelEntry(pairKey(a, b), startedAt, at);
    entry.style = { winner: String(winner), knife: knife === true, noscope: noscope === true, flawless: flawless === true };
    entry.styleWaiter?.();
    return true;
  }

  // A párbaj bejegyzése, amelyhez az ölés tartozik (lásd takeDuel), elhasználás nélkül.
  peekDuel(a, b, killTime) {
    if (killTime == null) return null;
    let match = null;
    for (const entry of this.duelStarts.get(pairKey(a, b)) ?? []) {
      if (entry.startedAt <= killTime && killTime - entry.startedAt <= HEADSHOT_ONLY_TTL_MS) match = entry;
    }
    return match;
  }

  // Ha a plugin stílusjelzést ígért, de még nem jött meg: legfeljebb styleWaitMs-ig vár rá.
  async waitForStyle(entry) {
    if (!entry?.styleSignal || entry.style || !(this.styleWaitMs > 0)) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, this.styleWaitMs);
      entry.styleWaiter = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    entry.styleWaiter = null;
  }

  // Az öléshez tartozó jelzések bevárása (legfeljebb styleWaitMs ideig fajtánként): a párbajé, ha a kezdéséé elveszett (a
  // végéé, a type: kill, még jöhet), és az ölés módjáé.
  async waitForSignals(event, killTime) {
    if (killTime == null || duelRejectionReason(event)) return;
    const { attacker: { steamId64: a }, victim: { steamId64: b } } = event;
    if (!this.peekDuel(a, b, killTime) && this.confirmed >= CONFIRM_AFTER && this.unconfirmedInRow < CONFIRM_GIVE_UP) {
      await this.waitForEntry(a, b, killTime);
    }
    await this.waitForStyle(this.peekDuel(a, b, killTime));
  }

  // Megerősíti-e a plugin, hogy ez a két játékos most párbajozott (lásd CONFIRM_AFTER)? null, ha igen vagy nem tudható;
  // különben az ok, amiért az ölés nem számít.
  unconfirmedReason(a, b, killTime) {
    const present = this.presence?.bothSeen?.([a, b]);
    if (present === false) return 'not_present';
    if (killTime == null) return null;
    if (this.peekDuel(a, b, killTime)) {
      this.confirmed += 1;
      this.unconfirmedInRow = 0;
      return null;
    }
    if (this.confirmed < CONFIRM_AFTER) return null;
    this.unconfirmedInRow += 1;
    return this.unconfirmedInRow > CONFIRM_GIVE_UP ? null : 'unconfirmed';
  }

  async waitForEntry(a, b, killTime) {
    const step = 50;
    for (let waited = 0; waited < this.styleWaitMs && !this.peekDuel(a, b, killTime); waited += step) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, step); });
    }
  }

  noteUnconfirmed(reason, receivedAt) {
    if (this.unconfirmedLoggedAt == null || receivedAt - this.unconfirmedLoggedAt >= UNCONFIRMED_LOG_MS) {
      this.unconfirmedLoggedAt = receivedAt;
      console.warn(`1v1 napló: egy ölés nem számított párbajnak, mert ${reason === 'not_present'
        ? 'az egyik játékos a plugin szerint nincs a szerveren' : 'a plugin nem jelzett párbajt a két játékos között'}.`);
    }
    return this.ignore(reason);
  }

  // Egy párbaj bejegyzése a kezdés ideje szerint (ha még nincs, létrehozza; a régieket elhagyja).
  duelEntry(key, startedAt, at) {
    const list = (this.duelStarts.get(key) ?? []).filter((entry) => entry.until >= at);
    let entry = list.find((item) => item.startedAt === startedAt);
    if (!entry) {
      entry = { startedAt, headshotOnly: false, idle: new Set(), until: at + HEADSHOT_ONLY_TTL_MS };
      list.push(entry);
      list.sort((x, y) => x.startedAt - y.startedAt);
    }
    this.duelStarts.set(key, list.slice(-8));
    if (this.duelStarts.size > 500) {
      for (const [pair, entries] of this.duelStarts) if (entries.every((item) => item.until < at)) this.duelStarts.delete(pair);
    }
    return entry;
  }

  // AFK (POST /cs2-api/<kulcs>/duel, type: idle; ELO 2, 2026-12-07): a plugin jelzi, ha egy párbaj egyik játékosa meg sem
  // mozdult benne (és az előző párbajában sem), vagy ha mégis megmozdult (idle: false). Ha ő veszít, a párbaj nem számít
  // (arenaRatings.recordDuel, afk). serverTime: a párbaj kezdete (ugyanaz, mint a start jelzésé), ebből tudjuk, melyik
  // párbajról van szó. A jelzés jóval az ölés előtt jön (a játékos már legalább 1 mp-e áll), így megelőzi a naplósort.
  noteDuelIdle({ a, b, player, idle = true, at = this.now(), serverTime = null } = {}) {
    if (!STEAM_ID64_PATTERN.test(String(a ?? '')) || !STEAM_ID64_PATTERN.test(String(b ?? '')) || a === b) return false;
    if (String(player) !== String(a) && String(player) !== String(b)) return false;
    const startedAt = parseLogTime(serverTime);
    if (startedAt == null) return false;
    const entry = this.duelEntry(pairKey(a, b), startedAt, at);
    if (idle) entry.idle.add(String(player));
    else entry.idle.delete(String(player));
    return true;
  }

  // A párbaj, amelyhez az ölés tartozik (a kezdés ideje szerint), és a jelzés elhasználódik (egy párbaj, egy győzelem):
  // { headshotOnly, idle } – idle: a párbajban AFK-nak jelzett játékosok.
  // killTime: az ölés ideje a naplósorból (parseLogTime); vele a párbaj a kezdés ideje szerint (lásd noteDuelStart).
  takeDuel(a, b, at, killTime = null) {
    const key = pairKey(a, b);
    const list = killTime == null ? null : this.duelStarts.get(key);
    if (list?.length) {
      let match = null;
      for (const entry of list) {
        if (entry.startedAt <= killTime && killTime - entry.startedAt <= HEADSHOT_ONLY_TTL_MS) match = entry;
      }
      if (match) {
        // Ez és a korábbi párbajok elhasználódtak; az újabbaké (a következő párbaj) megmarad.
        const later = list.filter((entry) => entry.startedAt > match.startedAt);
        if (later.length > 0) {
          this.duelStarts.set(key, later);
        } else {
          this.duelStarts.delete(key);
          this.headshotOnly.delete(key);
        }
        const fresh = match.until >= at;
        return { headshotOnly: match.headshotOnly && fresh, idle: fresh ? match.idle : new Set(), style: fresh ? match.style ?? null : null };
      }
    }
    // A régi út (a plugin nem küldött időt, vagy a két óra nem egyezik): az utolsó jelzés.
    const until = this.headshotOnly.get(key);
    if (until == null) return { headshotOnly: false, idle: new Set(), style: null };
    this.headshotOnly.delete(key);
    return { headshotOnly: until >= at, idle: new Set(), style: null };
  }

  // Ha a párnak „csak fejlövés” párbaja fut: igaz, és a jelzés elhasználódik (lásd takeDuel).
  takeHeadshotOnly(a, b, at, killTime = null) {
    return this.takeDuel(a, b, at, killTime).headshotOnly;
  }

  // Feladás (POST /cs2-api/<kulcs>/duel, type: forfeit): a párbajból sérülten kilépő, nézőnek menő vagy magát megölő
  // játékos vereség (a tulajdonos kérése, 2026-11-10: az ELO-vesztés ne legyen megúszható). A plugin dönti el, mikor;
  // ugyanaz az azonosító csak egyszer számít.
  async recordForfeit({ winner, loser, winnerName = null, loserName = null, id, at = this.now() } = {}) {
    const winnerId = String(winner ?? '');
    const loserId = String(loser ?? '');
    const key = String(id ?? '').slice(0, 64);
    if (!STEAM_ID64_PATTERN.test(winnerId) || !STEAM_ID64_PATTERN.test(loserId) || winnerId === loserId || !key) {
      return { status: 'invalid' };
    }
    this.headshotOnly.delete(pairKey(winnerId, loserId));
    const result = await this.ratings.recordDuel({
      winner: { steamId64: winnerId, name: winnerName ? String(winnerName).slice(0, 64) : null },
      loser: { steamId64: loserId, name: loserName ? String(loserName).slice(0, 64) : null },
      weapon: 'feladta',
      headshot: false,
      occurredAt: at,
      eventKey: crypto.createHash('sha1').update(`forfeit:${key}`).digest('hex'),
    });
    if (result.status === 'duplicate') this.stats.duplicates += 1;
    else {
      this.stats.duels += 1;
      if (result.rated) this.stats.rated += 1;
    }
    return result;
  }

  async handleKill(event, line, receivedAt) {
    if (this.warmup) return this.ignore('warmup');
    if (!this.inRound) return this.ignore('outside_round');
    const reason = duelRejectionReason(event);
    if (reason) return this.ignore(reason);
    const killTime = parseLogTime(line);
    const unconfirmed = this.unconfirmedReason(event.attacker.steamId64, event.victim.steamId64, killTime);
    if (unconfirmed) return this.noteUnconfirmed(unconfirmed, receivedAt);
    const duel = this.takeDuel(event.attacker.steamId64, event.victim.steamId64, receivedAt, killTime);
    // A stílusbónusz csak a jelzett győztesnek (ha a napló szerint más nyert, a jelzés nem erről az ölésről szól).
    const style = duel.style?.winner === String(event.attacker.steamId64) ? duel.style : null;
    const result = await this.ratings.recordDuel({
      winner: { steamId64: event.attacker.steamId64, name: event.attacker.name },
      loser: { steamId64: event.victim.steamId64, name: event.victim.name },
      weapon: event.weapon,
      headshot: event.headshot,
      headshotBonus: !duel.headshotOnly,
      style: style ? { knife: style.knife, noscope: style.noscope, flawless: style.flawless } : null,
      afk: duel.idle.has(String(event.victim.steamId64)),
      occurredAt: receivedAt,
      // Ugyanaz a sor (az időbélyegével együtt) csak egyszer számít, ha a játékszerver újraküldené.
      eventKey: crypto.createHash('sha1').update(line.trim()).digest('hex'),
    });
    if (result.status === 'duplicate') this.stats.duplicates += 1;
    else {
      this.stats.duels += 1;
      if (result.rated) this.stats.rated += 1;
      if (result.afk) this.stats.afk += 1;
    }
    return result;
  }
}

module.exports = {
  ArenaLogIngest,
  parseLogLine,
  parseLogTime,
  toSteamId64,
  duelRejectionReason,
};
