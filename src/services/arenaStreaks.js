// Győzelmi sorozat ELO nélkül (a tulajdonos döntése, 2026-12-08: „a top játékosok élvezzék a játékot, de maradjunk
// igazságosak”; az ELO 2 sorozatbónusza hosszú távon felfújta a pontokat, ezért az ELO-hoz nem nyúl).
//
// A sorozat (arenaRatings.recordDuel számolja a párbajnaplóból, a szezon kezdetétől):
//   - csak a pontot hozó győzelem viszi tovább (számított párbaj, és a győztes legalább 1 pontot kapott a fejlövés nélkül):
//     a farmolás elleni szabály miatt nem számított győzelem, és egy teljesen új ellenfél legyőzése (0 pont) nem számít,
//     így új fiókokkal vagy egy gyengébb ismerős ellen nem lehet sorozatot gyűjteni;
//   - a számított vereség megszakítja; a nem számított (AFK, túl egyoldalú pár vagy túl nagy különbség) nem.
// Jutalom:
//   - 5, 10, 15 … győzelemnél a játékszerveren mindenki látja (hanggal), és ha valaki legalább 5-ös sorozatot szakít meg,
//     azt is (game-server/plugin/CS2HUN/DuelFeed.cs);
//   - kredit a mérföldkövekért, ha a Steam-fiók össze van kötve egy Discord-taggal (/párosítás): ARENA_STREAK_CREDITS
//     (alap: 5 → 200, 10 → 500, 15 → 1000, 20-tól minden 5. → 1500), naponta (magyar idő) legfeljebb
//     ARENA_STREAK_CREDIT_DAILY_CAP (alap 3000) tagonként. 0 vagy „off”: nincs kredit;
//   - heti sorozatkirály (a hét leghosszabb sorozata) és fejlövéskirály (a legtöbb fejlövéses, pontot érő győzelem): hétfőn
//     a Discordon (ARENA_WEEKLY_CHANNEL_ID, alapból az 1v1 állapotkártya csatornája) és a weboldalon (cs2hun.hu/1v1), a
//     királyoknak ARENA_WEEKLY_KING_CREDITS (alap 1000) kredit.
// Séma-módosítás nincs: a sorozat a párbajnaplóból jön, a napi keret és a heti eredmény az app_state táblában van.
const { EmbedBuilder, escapeMarkdown } = require('discord.js');
const { initDatabase, getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');
const { addCredits } = require('./economy');
const { weekKeyOf, weekBounds } = require('./weeklyBoard');
const { getZonedParts, shiftDayKey } = require('./activityStats');
const { isAnonymous } = require('./arenaAnonymous');

const STREAK_STEP = 5;
// A kihirdetés és a jutalom ettől a hossztól (és utána minden STREAK_STEP-nél).
const STREAK_ANNOUNCE_FROM = 5;
const DEFAULT_CREDIT_TABLE = '5:200,10:500,15:1000,20:1500';
const DEFAULT_DAILY_CAP = 3000;
const DEFAULT_KING_CREDITS = 1000;
// A heti listán ennyi sor, és ennyi az a legrövidebb sorozat, ami felkerül.
const KING_LIMIT = 5;
const KING_MIN_STREAK = 3;
const DAY_MS = 24 * 60 * 60_000;
const WEEK_MS = 7 * DAY_MS;
const TICK_MS = 5 * 60_000;
const FIRST_TICK_MS = 2 * 60_000;
const GRANT_RETRY_DELAY_MS = 400;
// Az ELO 2 (5, 6) és az ELO 3 (7, 8) naplósoraiban az elo_change a fejlövés +1-ével együtt értendő (arenaRatings.js).
const HEADSHOT_INCLUDED = new Set([6, 8]);
// A stílusbónuszos ELO 3-sorok (2026-12-09): rated = 10 + a bónuszok összege, az elo_change ezzel együtt értendő.
const STYLE_BONUS_BASE = 10;
// ELO 4 (2026-12-15, arenaRatings.js): rated = 20 + a bónuszok összege (a győzelem 85% alatti esélynél mindig legalább +1,
// így pontot hozó), illetve 30 + a bónuszok összege a távoli (≥ 85% esélyű) párbajnál: az ELO-ba számít, a sorozatba nem
// (sem tovább nem viszi, sem nem szakítja meg). Az elo_change itt tized pontokban.
const V4_BASE = 20;
const V4_FAR_BASE = 30;
const V4_END = 40;
const isFar = (rated) => rated >= V4_FAR_BASE && rated < V4_END;

function toInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// „5:200,10:500” → [{ at: 5, credits: 200 }, …] növekvő sorrendben; 'off' / '0' / üres tábla → [] (nincs kredit).
function parseCreditTable(value) {
  const text = String(value ?? '').trim();
  if (!text) return parseCreditTable(DEFAULT_CREDIT_TABLE);
  if (/^(off|0|nem|no)$/i.test(text)) return [];
  const steps = [];
  for (const part of text.split(',')) {
    const match = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(part);
    if (!match) continue;
    const at = Number(match[1]);
    const credits = Number(match[2]);
    if (at >= STREAK_ANNOUNCE_FROM && at % STREAK_STEP === 0 && credits >= 0) steps.push({ at, credits });
  }
  return steps.sort((a, b) => a.at - b.at);
}

function parseAmount(value, fallback) {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  if (/^(off|nem|no)$/i.test(text)) return 0;
  const number = Number.parseInt(text, 10);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

// Mérföldkő: 5, 10, 15 … (a kihirdetés és a kredit ilyenkor jár).
function isMilestone(streak) {
  const value = toInt(streak);
  return value >= STREAK_ANNOUNCE_FROM && value % STREAK_STEP === 0;
}

// A mérföldkő kreditje a táblából: a pontos lépcső, vagy az utolsó lépcső fölött minden 5.-nél az utolsó összeg.
function creditsFor(streak, table) {
  if (!isMilestone(streak) || !table?.length) return 0;
  const value = toInt(streak);
  let credits = 0;
  for (const step of table) if (value >= step.at) credits = step.credits;
  return credits;
}

// A párbajnapló egy sorának pontja a fejlövés +1-e nélkül (a sorozatba csak az számít, ami legalább 1).
function winPoints(row) {
  const rated = toInt(row.rated);
  if (rated < 1 || isFar(rated)) return 0;
  if (rated >= V4_BASE && rated < V4_FAR_BASE) return toInt(row.eloChange) / 10 - (rated - V4_BASE);
  if (rated > STYLE_BONUS_BASE) return toInt(row.eloChange) - (rated - STYLE_BONUS_BASE);
  return toInt(row.eloChange) - (HEADSHOT_INCLUDED.has(rated) ? 1 : 0);
}

// A heti királyok a párbajnapló soraiból (id szerint növekvő sorrendben: { w, l, rated, pts, hs, at }, ahol pts a győzelem
// pontja a fejlövés nélkül). A sorozat a sorokon végigfutva számolódik (a hét előtti sorok is, ha vannak: így a hét elején
// futó sorozat is a teljes hosszával számít); a héten [weekStart, weekEnd) elért leghosszabb számít. Egyenlőségnél az
// előbb elért (sorozat), illetve a jobb arány, aztán az előbb elért (fejlövés). A fejlövéskirályhoz is csak a pontot hozó
// győzelem számít (wins: az ilyen győzelmek száma a héten).
function weeklyKings(rows, { weekStart, weekEnd = Infinity, limit = KING_LIMIT } = {}) {
  const running = new Map();
  const best = new Map();
  const heads = new Map();
  for (const row of rows ?? []) {
    if (!row || row.w === row.l) continue;
    const inWeek = row.at >= weekStart && row.at < weekEnd;
    if (row.rated) {
      running.set(row.l, 0);
      if (row.pts >= 1) {
        const streak = (running.get(row.w) ?? 0) + 1;
        running.set(row.w, streak);
        const old = best.get(row.w);
        if (inWeek && (!old || streak > old.streak)) best.set(row.w, { streak, id: row.id ?? 0, at: row.at });
      }
      if (inWeek && row.pts >= 1) {
        const entry = heads.get(row.w) ?? { headshots: 0, wins: 0, id: 0 };
        entry.wins += 1;
        if (row.hs) {
          entry.headshots += 1;
          entry.id = row.id ?? 0;
        }
        heads.set(row.w, entry);
      }
    }
  }
  // A törölt játékos névtelenített párbajai (arenaAnonymous.js) a másik félnek számítanak, de ő maga nem lehet király.
  const streak = [...best]
    .filter(([steamId64, entry]) => entry.streak >= KING_MIN_STREAK && !isAnonymous(steamId64))
    .sort(([idA, a], [idB, b]) => b.streak - a.streak || a.id - b.id || (idA < idB ? -1 : 1))
    .slice(0, limit)
    .map(([steamId64, entry]) => ({ steamId64, streak: entry.streak }));
  const headshot = [...heads]
    .filter(([steamId64, entry]) => entry.headshots > 0 && !isAnonymous(steamId64))
    .sort(([idA, a], [idB, b]) => b.headshots - a.headshots
      || b.headshots / b.wins - a.headshots / a.wins
      || a.id - b.id
      || (idA < idB ? -1 : 1))
    .slice(0, limit)
    .map(([steamId64, entry]) => ({ steamId64, headshots: entry.headshots, wins: entry.wins }));
  return { streak, headshot };
}

// A napló sorai a weeklyKings alakjában.
function kingRow(row) {
  return {
    id: toInt(row.id),
    w: String(row.winnerId),
    l: String(row.loserId),
    // A távoli ELO 4-párbaj a sorozatban nem számít (a vesztes sorozatát sem szakítja meg).
    rated: toInt(row.rated) >= 1 && !isFar(toInt(row.rated)),
    pts: winPoints(row),
    hs: toInt(row.headshot) === 1,
    at: toInt(row.occurredAt),
  };
}

// A mérföldkövek kreditje (arenaRatings.recordDuel hívja, a párbaj rögzítése után). Egyszerre egy jóváírás fut, így a napi
// keret nem csúszhat át. A napi állást előbb menti, és csak utána írja jóvá (egy újraindulás nem fizet kétszer); ha a
// jóváírás kétszer sem sikerül, a keretből visszaveszi.
class ArenaStreakRewards {
  constructor({ guildId = null, credits, dailyCap, now, grant } = {}) {
    this.guildId = guildId;
    this.table = parseCreditTable(credits);
    this.dailyCap = parseAmount(dailyCap, DEFAULT_DAILY_CAP);
    this.now = now ?? (() => Date.now());
    this.grantCredits = grant ?? ((userId, amount) => addCredits(this.guildId, userId, amount));
    this.queue = Promise.resolve();
  }

  get stateKey() {
    return `arena:streak-credits:${this.guildId}`;
  }

  enabled() {
    return Boolean(this.guildId) && this.table.length > 0 && this.dailyCap > 0;
  }

  // A Steam-fiókhoz kötött Discord-tag (a legutóbb összekötött).
  async discordIdOf(steamId64) {
    const db = await initDatabase();
    const row = await db.get(
      'SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ? ORDER BY updated_at DESC LIMIT 1',
      String(steamId64),
    );
    return row?.discordId ? String(row.discordId) : null;
  }

  // { credits, discordId, capped, reason } – credits: a ténylegesen jóváírt összeg (0, ha nem jár).
  reward({ steamId64, streak }) {
    const run = this.queue.then(() => this.rewardInternal({ steamId64, streak }));
    this.queue = run.catch(() => {});
    return run;
  }

  async rewardInternal({ steamId64, streak }) {
    const full = creditsFor(streak, this.table);
    if (!this.enabled() || full <= 0) return { credits: 0, discordId: null, capped: false, reason: 'none' };
    const discordId = await this.discordIdOf(steamId64);
    if (!discordId) return { credits: 0, discordId: null, capped: false, reason: 'not-linked' };
    const day = getZonedParts(this.now()).dayKey;
    // Ha az adatbázis épp nem érhető el, hiba (a hívó naplózza): üres állásról folytatva a napi keret újraindulna.
    const stored = await getJsonState(this.stateKey).catch((error) => {
      if (isDatabaseUnavailableError(error)) throw error;
      return null;
    });
    const state = stored?.day === day && stored.paid && typeof stored.paid === 'object' ? stored : { day, paid: {} };
    const already = toInt(state.paid[discordId]);
    const credits = Math.max(0, Math.min(full, this.dailyCap - already));
    if (credits <= 0) return { credits: 0, discordId, capped: true, reason: 'daily-cap' };
    state.paid[discordId] = already + credits;
    await setJsonState(this.stateKey, state);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await this.grantCredits(discordId, credits);
        return { credits, discordId, capped: credits < full, reason: 'paid' };
      } catch (error) {
        if (attempt === 2) {
          console.error(`1v1 sorozat: nem sikerült jóváírni ${credits} kreditet (${streak}-es sorozat, userId=${discordId}): ${error.message}`);
        } else {
          // eslint-disable-next-line no-await-in-loop
          await sleep(GRANT_RETRY_DELAY_MS);
        }
      }
    }
    // A keretből visszaveszi (ha közben nem jött új nap).
    const latest = await getJsonState(this.stateKey).catch(() => null);
    if (latest?.day === day && latest.paid) {
      latest.paid[discordId] = Math.max(0, toInt(latest.paid[discordId]) - credits);
      await setJsonState(this.stateKey, latest).catch(() => {});
    }
    return { credits: 0, discordId, capped: false, reason: 'failed' };
  }
}

// A heti királyok: hétfőn (magyar idő) kihirdeti a lezárt hét sorozat- és fejlövéskirályát a Discordon, jóváírja a
// jutalmukat, és megőrzi az eredményt a weboldalnak („a múlt hét királyai”). Az első indításkor csak megjegyzi, hogy a
// múlt hét már lezárult (a funkció előtti hétért nem hirdet és nem fizet). Minden hét egyszer: az állapot (a hét kulcsa)
// a kihirdetés és a kifizetés előtt mentődik.
class ArenaWeeklyKings {
  constructor(client, { guildId = null, channelId = null, ratings = null, credits, now, grant, pageUrl } = {}) {
    this.client = client;
    this.guildId = guildId;
    this.channelId = channelId || null;
    this.ratings = ratings;
    this.kingCredits = parseAmount(credits, DEFAULT_KING_CREDITS);
    this.now = now ?? (() => Date.now());
    this.grantCredits = grant ?? ((userId, amount) => addCredits(this.guildId, userId, amount));
    this.pageUrl = pageUrl || 'https://cs2hun.hu/1v1';
    this.timer = null;
    this.firstTimer = null;
    this.running = null;
    this.lastResult = null;
    this.warned = false;
  }

  get stateKey() {
    return `arena:weekly-kings:${this.guildId}`;
  }

  start() {
    if (this.timer || this.firstTimer || !this.guildId || !this.ratings) return;
    const run = () => this.tick().catch((error) => {
      if (!isDatabaseUnavailableError(error) && !this.warned) {
        this.warned = true;
        console.warn(`1v1 heti királyok: a kihirdetés nem sikerült: ${error.message}`);
      }
    });
    this.firstTimer = setTimeout(() => {
      this.firstTimer = null;
      void run();
      this.timer = setInterval(() => void run(), TICK_MS);
      this.timer.unref?.();
    }, FIRST_TICK_MS);
    this.firstTimer.unref?.();
  }

  stop() {
    clearTimeout(this.firstTimer);
    clearInterval(this.timer);
    this.firstTimer = null;
    this.timer = null;
  }

  // A múlt hét eredménye a weboldalnak (a memóriából; induláskor az app_state-ből).
  async lastWeek() {
    if (this.lastResult) return this.lastResult;
    if (!this.guildId) return null;
    const state = await getJsonState(this.stateKey).catch(() => null);
    this.lastResult = state?.result ?? null;
    return this.lastResult;
  }

  // A hét királyai a párbajnaplóból (a hét előtti 7 nappal együtt, hogy a hét elején futó sorozat is a teljes hosszával
  // számítson; a szezon kezdete előtti párbajok nem).
  async computeWeek(weekKey) {
    const { start, end } = weekBounds(weekKey);
    const since = this.ratings?.seasonSince?.(end - 1) ?? 0;
    const from = Math.max(since, start - WEEK_MS);
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT id, winner_steam_id64 AS winnerId, loser_steam_id64 AS loserId, elo_change AS eloChange, rated, headshot,
         occurred_at AS occurredAt
       FROM arena_duels WHERE guild_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY id ASC`,
      this.guildId, from, end,
    );
    return weeklyKings(rows.map(kingRow), { weekStart: Math.max(start, since), weekEnd: end });
  }

  async tick() {
    if (!this.guildId || !this.ratings) return { status: 'disabled' };
    if (this.running) return this.running;
    this.running = this.tickInternal().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async tickInternal() {
    const now = this.now();
    const currentWeek = weekKeyOf(now);
    const lastWeekKey = shiftDayKey(currentWeek, -7);
    const state = await getJsonState(this.stateKey);
    if (!state?.week) {
      // Első indítás: a múlt hétért nem hirdet (akkor még nem volt sorozat-jutalom).
      await setJsonState(this.stateKey, { week: lastWeekKey, result: null, baseline: true });
      this.lastResult = null;
      return { status: 'baseline', week: lastWeekKey };
    }
    if (state.week >= lastWeekKey) return { status: 'already_done', week: state.week };

    const kings = await this.computeWeek(lastWeekKey);
    const { start, end } = weekBounds(lastWeekKey);
    const describe = await this.describeAll(kings);
    const result = {
      week: lastWeekKey,
      start,
      end,
      streak: describe.streak,
      headshot: describe.headshot,
      credits: this.kingCredits,
    };
    // Előbb ment (egy újraindulás nem hirdet és nem fizet kétszer), utána hirdet és fizet.
    await setJsonState(this.stateKey, { week: lastWeekKey, result, postedAt: now });
    this.lastResult = result;
    const paid = await this.payKings(result);
    const message = await this.post(result, paid).catch((error) => {
      console.warn(`1v1 heti királyok: a Discord-üzenet nem ment ki: ${error.message}`);
      return null;
    });
    return { status: 'posted', week: lastWeekKey, messageId: message?.id ?? null, paid };
  }

  // Név és Discord-tag a sorokhoz (a játékbeli név, ha nincs összekötve).
  async describeAll(kings) {
    const ids = [...kings.streak, ...kings.headshot].map((entry) => entry.steamId64);
    const brief = ids.length && this.ratings?.getPlayersBrief ? await this.ratings.getPlayersBrief(ids) : new Map();
    const who = (steamId64) => {
      const player = brief.get(steamId64);
      return { steamId64, name: player?.name ?? null, discordId: player?.discordId ?? null };
    };
    return {
      streak: kings.streak.map((entry) => ({ ...who(entry.steamId64), streak: entry.streak })),
      headshot: kings.headshot.map((entry) => ({ ...who(entry.steamId64), headshots: entry.headshots, wins: entry.wins })),
    };
  }

  // A két király jutalma (egy tag, aki mindkettő, kétszer kapja). { streak, headshot }: a jóváírt összeg.
  async payKings(result) {
    const paid = { streak: 0, headshot: 0 };
    if (!(this.kingCredits > 0)) return paid;
    for (const kind of ['streak', 'headshot']) {
      const king = result[kind]?.[0];
      if (!king?.discordId) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        await this.grantCredits(king.discordId, this.kingCredits);
        paid[kind] = this.kingCredits;
      } catch (error) {
        console.error(`1v1 heti királyok: nem sikerült jóváírni ${this.kingCredits} kreditet (${kind}, userId=${king.discordId}): ${error.message}`);
      }
    }
    return paid;
  }

  async resolveChannel() {
    if (!this.channelId || !this.client) return null;
    const guild = this.client.guilds?.cache?.get(this.guildId)
      ?? await this.client.guilds?.fetch?.(this.guildId).catch(() => null);
    if (!guild) return null;
    const channel = guild.channels.cache.get(this.channelId) ?? await guild.channels.fetch(this.channelId).catch(() => null);
    return channel && typeof channel.send === 'function' ? channel : null;
  }

  async post(result, paid) {
    if (!result.streak.length && !result.headshot.length) return null;
    const channel = await this.resolveChannel();
    if (!channel) return null;
    return channel.send({ embeds: [buildKingsEmbed(result, paid, this.pageUrl)], allowedMentions: { parse: [] } });
  }
}

const dateFormat = new Intl.DateTimeFormat('hu-HU', { month: 'long', day: 'numeric', timeZone: 'Europe/Budapest' });

function personLabel(entry) {
  if (entry.discordId) return `<@${entry.discordId}>`;
  return `**${escapeMarkdown(String(entry.name ?? 'Névtelen játékos').slice(0, 64))}**`;
}

function formatNumber(value) {
  return new Intl.NumberFormat('hu-HU').format(toInt(value));
}

// A Discord-üzenet: a két király kiemelve (jutalommal), alattuk a 2–3. hely.
function buildKingsEmbed(result, paid = {}, pageUrl = 'https://cs2hun.hu/1v1') {
  const period = `${dateFormat.format(new Date(result.start))} – ${dateFormat.format(new Date(result.end - 1))}`;
  const block = (list, value, prize) => {
    if (!list?.length) return 'Ezen a héten nem volt ilyen.';
    const [first, ...rest] = list.slice(0, 3);
    const lines = [`${personLabel(first)} – ${value(first)}${prize > 0 ? ` · **+${formatNumber(prize)} kredit**` : ''}`];
    rest.forEach((entry, index) => lines.push(`${index + 2}. ${personLabel(entry)} – ${value(entry)}`));
    return lines.join('\n');
  };
  const streakValue = (entry) => `${entry.streak} győzelem egymás után`;
  const headshotValue = (entry) => {
    const share = entry.wins > 0 ? Math.round((entry.headshots / entry.wins) * 100) : 0;
    return `${entry.headshots} fejlövéses győzelem (${share}%)`;
  };
  return new EmbedBuilder()
    .setColor(0xE8B53C)
    .setTitle('Heti királyok – CS2 HUN 1v1 Aréna')
    .setDescription(`${period}`)
    .addFields(
      { name: 'Sorozatkirály', value: block(result.streak, streakValue, paid.streak ?? 0) },
      { name: 'Fejlövéskirály', value: block(result.headshot, headshotValue, paid.headshot ?? 0) },
    )
    .setFooter({ text: `A sorozatba és a fejlövésekbe csak a pontot érő győzelem számít. Az e heti állás: ${pageUrl.replace(/^https?:\/\//, '')}` });
}

module.exports = {
  ArenaStreakRewards,
  ArenaWeeklyKings,
  weeklyKings,
  kingRow,
  winPoints,
  isMilestone,
  creditsFor,
  parseCreditTable,
  buildKingsEmbed,
  STREAK_STEP,
  STREAK_ANNOUNCE_FROM,
  KING_MIN_STREAK,
  _internal: { DEFAULT_CREDIT_TABLE, DEFAULT_DAILY_CAP, DEFAULT_KING_CREDITS, HEADSHOT_INCLUDED },
};
