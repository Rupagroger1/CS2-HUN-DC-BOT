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
const ENTITY = String.raw`"(.{1,160}?)<(\d*)><(\[U:[01]:\d+\]|STEAM_[0-5]:[01]:\d+|BOT|Console)><([A-Za-z]*)>"`;
const VECTOR = String.raw`\[(-?[\d.]+ -?[\d.]+ -?[\d.]+)\]`;
const KILL = new RegExp(String.raw`^${ENTITY} ${VECTOR} killed ${ENTITY} ${VECTOR} with "([^"]*)"(?: \(([^)]*)\))?\s*$`);
const WORLD = /^World triggered "([A-Za-z_]+)"(?: on "([^"]*)")?\s*$/;
const MAX_LINE_LENGTH = 1024;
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
  constructor({ ratings, now = () => Date.now() } = {}) {
    this.ratings = ratings;
    this.now = now;
    // Induláskor kör közben (lásd fent): az első „Round_End”/„Match_Start” után már a naplósorok szerint.
    this.inRound = true;
    this.warmup = false;
    this.map = null;
    this.queue = Promise.resolve();
    this.stats = { batches: 0, lines: 0, kills: 0, duels: 0, rated: 0, duplicates: 0, ignored: {}, errors: 0 };
    this.lastDataAt = null;
    this.lastError = null;
  }

  // Egy HTTP-kérés teljes szövege (több sor). A visszaadott ígéret a feldolgozás végén teljesül.
  ingestText(text, { receivedAt = this.now() } = {}) {
    const lines = String(text ?? '').split('\n');
    const run = this.queue.then(() => this.processLines(lines, receivedAt));
    this.queue = run.catch(() => {});
    return run;
  }

  async processLines(lines, receivedAt) {
    this.stats.batches += 1;
    this.lastDataAt = receivedAt;
    const results = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      this.stats.lines += 1;
      const event = parseLogLine(line);
      if (!event) continue;
      if (event.type === 'world') {
        this.handleWorld(event);
        continue;
      }
      this.stats.kills += 1;
      try {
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

  async handleKill(event, line, receivedAt) {
    if (this.warmup) return this.ignore('warmup');
    if (!this.inRound) return this.ignore('outside_round');
    const reason = duelRejectionReason(event);
    if (reason) return this.ignore(reason);
    const result = await this.ratings.recordDuel({
      winner: { steamId64: event.attacker.steamId64, name: event.attacker.name },
      loser: { steamId64: event.victim.steamId64, name: event.victim.name },
      weapon: event.weapon,
      headshot: event.headshot,
      occurredAt: receivedAt,
      // Ugyanaz a sor (az időbélyegével együtt) csak egyszer számít, ha a játékszerver újraküldené.
      eventKey: crypto.createHash('sha1').update(line.trim()).digest('hex'),
    });
    if (result.status === 'duplicate') this.stats.duplicates += 1;
    else {
      this.stats.duels += 1;
      if (result.rated) this.stats.rated += 1;
    }
    return result;
  }
}

module.exports = {
  ArenaLogIngest,
  parseLogLine,
  toSteamId64,
  duelRejectionReason,
};
