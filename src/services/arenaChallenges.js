// /kihívás: 1v1 párbaj-sorozat a CS2 szerveren, kreditre (a tulajdonos kérése, 2026-11-18). A Discordos rész:
// src/commands/kihivas.js; a játékszerver oldala: game-server/plugin/CS2HUN/Arena/ChallengeSync.cs.
//
// Menet:
//   1. Két tag (mindkettő összekötötte a Steam-fiókját a /párosítás paranccsal) megállapodik egy tétben; mindkét tét levonódik,
//      és letétbe kerül (ez a szolgáltatás tartja számon; az app_state táblába is menti, így a bot újraindulása után is megvan).
//   2. A játékszerver pluginja néhány másodpercenként lekéri a futó kihívásokat (GET /cs2-api/<kulcs>/challenges?online=…),
//      és ha mindkét fél a szerveren van és szabad, egymás ellen párosítja őket; közben megmondja, kik vannak fent.
//   3. A párbajok eredménye a megszokott úton jön (a szerver naplója → arenaLog.js → arenaRatings.recordDuel, a feladás is),
//      és a két fél közötti minden párbaj számít: aki előbb éri el a győzelmek számát (firstTo), viszi a kasszát (2 × tét).
//
// Lezárás pénz szempontjából (minden ág egyszer fut: a fázis „done” lesz és mentődik, mielőtt bármi jóváíródna):
//   - győzelem: a győztes megkapja a kasszát;
//   - gyülekezés (még nem volt párbaj) GATHER_MS-nál tovább: ha a gyülekezés alatt csak az egyik fél volt fent a szerveren,
//     a másik egyszer sem, a megjelent fél nyer (a tulajdonos döntése, 2026-11-18: „aki ott volt, az kapja”); minden más
//     esetben (mindketten fent voltak, de nem párosította őket, egyikük sem jött, a plugin közben kiesett, vagy a bot
//     újraindult, így a jelenlét nem teljes) mindkét tét visszajár;
//   - a sorozat közben az egyik fél ABSENT_MS-nál tovább nincs a szerveren, a másik ott van: a jelenlévő nyer (feladás);
//     ha egyik sincs ott: mindkét tét visszajár;
//   - a plugin PLUGIN_SILENT_MS-nál tovább nem jelentkezik (a szerver leállt): mindkét tét visszajár (senki nem bűnhődik a
//     szerver hibájáért);
//   - összesen MAX_MS után: mindkét tét visszajár;
//   - bármelyik fél a gyülekezés alatt lemondhatja: mindkét tét visszajár; kivéve, ha ő még nem járt a szerveren, az
//     ellenfele viszont már igen (a tulajdonos döntése, 2026-11-18): ilyenkor a lemondással nem úszhatja meg a „nem jött el”
//     vereséget (ugyanaz a feltétel, mint a noShowWinner-ben).
const { EventEmitter } = require('events');
const { addCredits } = require('./economy');
const { getJsonState, setJsonState } = require('../database');

const STATE_KEY = 'arena:challenges';
const GATHER_MS = 15 * 60_000;
const ABSENT_MS = 3 * 60_000;
const PLUGIN_SILENT_MS = 5 * 60_000;
const PLUGIN_FRESH_MS = 2 * 60_000;
const MAX_MS = 45 * 60_000;
const TICK_MS = 15_000;
const GRANT_RETRY_DELAY_MS = 400;
const STEAM_ID64_PATTERN = /^7656\d{13}$/;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class ArenaChallenges extends EventEmitter {
  constructor({ guildId = null, now } = {}) {
    super();
    this.guildId = guildId;
    this.now = now ?? (() => Date.now());
    this.challenges = new Map();
    this.lastPollAt = 0;
    this.timer = null;
    this.loaded = false;
    this.saving = Promise.resolve();
  }

  // --- Állapot ------------------------------------------------------------------------------------------------------

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const saved = await getJsonState(STATE_KEY);
      const now = this.now();
      for (const entry of Array.isArray(saved?.challenges) ? saved.challenges : []) {
        if (!entry?.id || entry.phase === 'done') continue;
        // Újraindulás után mindkét fél kap egy türelmi időt (a jelenlétüket a plugin hamarosan újra jelenti).
        entry.lastSeen = { a: now, b: now };
        // A leállás alatt nem láttuk, ki volt fent: a gyülekezés lejártakor senki nem nyerhet „nem jött el” címen.
        if (entry.phase === 'gathering') entry.presenceGap = true;
        this.challenges.set(entry.id, entry);
      }
      if (this.challenges.size) console.log(`Kihívás: ${this.challenges.size} folyamatban lévő kihívás visszatöltve.`);
    } catch (error) {
      console.error(`Kihívás: a mentett kihívások nem olvashatók (${error.message}).`);
    }
  }

  save() {
    const snapshot = { challenges: [...this.challenges.values()].filter((c) => c.phase !== 'done') };
    this.saving = this.saving.then(() => setJsonState(STATE_KEY, snapshot)).catch((error) => {
      console.error(`Kihívás: az állapot nem menthető (${error.message}).`);
    });
    return this.saving;
  }

  start() {
    if (this.timer) return;
    this.load().catch(() => {});
    this.timer = setInterval(() => {
      this.tick().catch((error) => console.error(`Kihívás: ellenőrzési hiba (${error.message}).`));
    }, TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  // A plugin él-e (az elmúlt PLUGIN_FRESH_MS-ban kérdezett): enélkül nem indítható kihívás.
  isAvailable() {
    return this.now() - this.lastPollAt <= PLUGIN_FRESH_MS;
  }

  active() {
    return [...this.challenges.values()].filter((c) => c.phase !== 'done');
  }

  findActiveFor(discordId) {
    return this.active().find((c) => c.a.discordId === discordId || c.b.discordId === discordId) ?? null;
  }

  // Új kihívás (mindkét tét már levonva). a, b: { discordId, steamId64, name }.
  async create({ id, a, b, stake, firstTo, channelId = null, messageId = null }) {
    if (!STEAM_ID64_PATTERN.test(a.steamId64) || !STEAM_ID64_PATTERN.test(b.steamId64)) throw new Error('érvénytelen Steam-azonosító');
    const now = this.now();
    const challenge = {
      id: String(id),
      a: { discordId: a.discordId, steamId64: a.steamId64, name: a.name },
      b: { discordId: b.discordId, steamId64: b.steamId64, name: b.name },
      stake,
      firstTo,
      score: { a: 0, b: 0 },
      phase: 'gathering',
      createdAt: now,
      acceptedAt: now,
      startedAt: null,
      lastSeen: { a: 0, b: 0 },
      // A gyülekezés alatt fent volt-e a szerveren (legalább egy lekérdezéskor); presenceGap: volt-e vakfolt a figyelésben.
      gatherSeen: { a: false, b: false },
      presenceGap: false,
      channelId,
      messageId,
      result: null,
    };
    this.challenges.set(challenge.id, challenge);
    await this.save();
    this.emit('update', challenge);
    return challenge;
  }

  setMessage(id, { channelId, messageId }) {
    const challenge = this.challenges.get(String(id));
    if (!challenge) return;
    challenge.channelId = channelId;
    challenge.messageId = messageId;
    this.save();
  }

  // --- A plugin felől -------------------------------------------------------------------------------------------------

  // GET /challenges?online=…: a jelenlét feljegyzése, és a futó kihívások a pluginnak.
  pollFromServer(onlineSteamIds = []) {
    const now = this.now();
    // Ha a plugin két lekérdezése között PLUGIN_FRESH_MS-nál több telt el, közben valaki észrevétlenül fent lehetett.
    const gap = this.lastPollAt > 0 && now - this.lastPollAt > PLUGIN_FRESH_MS;
    this.lastPollAt = now;
    const online = new Set(onlineSteamIds.map(String));
    let changed = false;
    for (const challenge of this.active()) {
      if (online.has(challenge.a.steamId64)) challenge.lastSeen.a = now;
      if (online.has(challenge.b.steamId64)) challenge.lastSeen.b = now;
      if (challenge.phase !== 'gathering') continue;
      challenge.gatherSeen ??= { a: false, b: false };
      if (gap && !challenge.presenceGap) {
        challenge.presenceGap = true;
        changed = true;
      }
      for (const side of ['a', 'b']) {
        if (!challenge.gatherSeen[side] && online.has(challenge[side].steamId64)) {
          challenge.gatherSeen[side] = true;
          changed = true;
        }
      }
    }
    if (changed) this.save();
    return this.active().map((c) => ({
      id: c.id,
      a: c.a.steamId64,
      b: c.b.steamId64,
      nameA: c.a.name,
      nameB: c.b.name,
      stake: c.stake,
      firstTo: c.firstTo,
      scoreA: c.score.a,
      scoreB: c.score.b,
    }));
  }

  // Minden rögzített párbaj (arenaRatings.recordDuel): ha két kihívó fél között volt, számít a sorozatba.
  async onDuel({ winner, loser }) {
    const winnerId = String(winner?.steamId64 ?? winner ?? '');
    const loserId = String(loser?.steamId64 ?? loser ?? '');
    for (const challenge of this.active()) {
      const ids = [challenge.a.steamId64, challenge.b.steamId64];
      if (!ids.includes(winnerId) || !ids.includes(loserId) || winnerId === loserId) continue;
      const side = winnerId === challenge.a.steamId64 ? 'a' : 'b';
      challenge.score[side] += 1;
      if (challenge.phase === 'gathering') {
        challenge.phase = 'live';
        challenge.startedAt = this.now();
        // Épp párbajoztak: mindketten a szerveren vannak.
        challenge.lastSeen = { a: this.now(), b: this.now() };
      }
      if (challenge.score[side] >= challenge.firstTo) {
        // eslint-disable-next-line no-await-in-loop
        await this.settle(challenge, side, 'won');
      } else {
        // eslint-disable-next-line no-await-in-loop
        await this.save();
        this.emit('update', challenge);
      }
    }
  }

  // --- Lezárás --------------------------------------------------------------------------------------------------------

  async grant(discordId, amount, context) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await addCredits(this.guildId, discordId, amount);
        return true;
      } catch (error) {
        if (attempt === 2) {
          console.error(`Kihívás: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${discordId}): ${error.message}`);
          return false;
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(GRANT_RETRY_DELAY_MS);
      }
    }
    return false;
  }

  // A győztes viszi a kasszát. reason: won (megnyerte) | absent (az ellenfél elhagyta a szervert)
  //                            | no_show (az ellenfél a gyülekezés alatt egyszer sem jött fel a szerverre)
  async settle(challenge, side, reason) {
    if (challenge.phase === 'done') return;
    challenge.phase = 'done';
    challenge.result = { type: 'win', side, reason, at: this.now(), paid: null };
    await this.save();
    const winner = challenge[side];
    challenge.result.paid = await this.grant(winner.discordId, challenge.stake * 2, `kihívás nyeremény (${reason})`);
    this.emit('update', challenge);
  }

  // Mindkét tét visszajár. reason: expired | both_absent | server_down | timeout | cancelled
  async refund(challenge, reason, by = null) {
    if (challenge.phase === 'done') return;
    challenge.phase = 'done';
    challenge.result = { type: 'refund', reason, by, at: this.now(), paid: null };
    await this.save();
    const results = await Promise.all([
      this.grant(challenge.a.discordId, challenge.stake, `kihívás visszatérítés (${reason})`),
      this.grant(challenge.b.discordId, challenge.stake, `kihívás visszatérítés (${reason})`),
    ]);
    challenge.result.paid = results.every(Boolean);
    this.emit('update', challenge);
  }

  // Lemondás a gyülekezés alatt (bármelyik fél): mindkét tét visszajár. Ha már folyik a sorozat, nem mondható le; és az
  // sem, aki még nem járt a szerveren, ha az ellenfele már igen (különben kibújhatna a „nem jött el” vereség alól).
  async cancel(id, discordId) {
    const challenge = this.challenges.get(String(id));
    if (!challenge || challenge.phase === 'done') return { ok: false, reason: 'gone' };
    if (challenge.a.discordId !== discordId && challenge.b.discordId !== discordId) return { ok: false, reason: 'not_participant' };
    if (challenge.phase !== 'gathering') return { ok: false, reason: 'live' };
    const side = challenge.a.discordId === discordId ? 'a' : 'b';
    const other = side === 'a' ? 'b' : 'a';
    const seen = challenge.gatherSeen;
    if (seen && !challenge.presenceGap && seen[other] === true && seen[side] !== true) {
      return { ok: false, reason: 'opponent_present' };
    }
    await this.refund(challenge, 'cancelled', discordId);
    return { ok: true };
  }

  // A gyülekezés lejártakor: ha csak az egyik fél jött fel a szerverre, ő nyer ('a' | 'b'), különben null (visszajár).
  // Csak teljes megfigyelés mellett: a plugin most is él, és a gyülekezés alatt nem volt sem kiesése, sem bot-újraindulás.
  noShowWinner(challenge, now = this.now()) {
    const seen = challenge.gatherSeen;
    if (!seen || challenge.presenceGap) return null;
    if (!this.lastPollAt || now - this.lastPollAt > PLUGIN_FRESH_MS) return null;
    if (seen.a === true && seen.b === false) return 'a';
    if (seen.b === true && seen.a === false) return 'b';
    return null;
  }

  // Időzített ellenőrzés: lejárat, távollét, néma szerver, felső időkorlát.
  async tick() {
    await this.load();
    const now = this.now();
    for (const challenge of this.active()) {
      if (now - challenge.acceptedAt > MAX_MS) {
        // eslint-disable-next-line no-await-in-loop
        await this.refund(challenge, 'timeout');
        continue;
      }
      if (this.lastPollAt && now - this.lastPollAt > PLUGIN_SILENT_MS) {
        // eslint-disable-next-line no-await-in-loop
        await this.refund(challenge, 'server_down');
        continue;
      }
      if (challenge.phase === 'gathering') {
        if (now - challenge.acceptedAt > GATHER_MS) {
          const side = this.noShowWinner(challenge, now);
          // eslint-disable-next-line no-await-in-loop
          if (side) await this.settle(challenge, side, 'no_show');
          // eslint-disable-next-line no-await-in-loop
          else await this.refund(challenge, 'expired');
        }
        continue;
      }
      // A sorozat közben: a távollét a plugin jelentéseiből (csak ha a plugin él).
      if (!this.lastPollAt || now - this.lastPollAt > PLUGIN_FRESH_MS) continue;
      const goneA = now - challenge.lastSeen.a > ABSENT_MS;
      const goneB = now - challenge.lastSeen.b > ABSENT_MS;
      if (goneA && goneB) {
        // eslint-disable-next-line no-await-in-loop
        await this.refund(challenge, 'both_absent');
      } else if (goneA || goneB) {
        // eslint-disable-next-line no-await-in-loop
        await this.settle(challenge, goneA ? 'b' : 'a', 'absent');
      }
    }
  }
}

module.exports = {
  ArenaChallenges,
  STATE_KEY,
  GATHER_MS,
  ABSENT_MS,
  PLUGIN_SILENT_MS,
  PLUGIN_FRESH_MS,
  MAX_MS,
  TICK_MS,
};
