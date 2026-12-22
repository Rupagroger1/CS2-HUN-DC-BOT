// Weboldal-szinkron: néhány percenként feltölti a szerver pillanatképét a weboldalra (Cloudflare Pages,
// /api/push), ahonnan az oldal az élő számokat és a toplistát mutatja. Az adatbázis így nem kerül ki a netre:
// a weboldal csak ezt a kis JSON-t látja. Amíg a WEBSITE_SYNC_URL és a WEBSITE_SYNC_TOKEN nincs megadva, nem fut.
//
// Induláskor egy sorban kiírja, be van-e kapcsolva (és ha nincs, melyik beállítás hiányzik), az első feltöltés hibáját
// pedig azonnal. Utána csendes: egy-egy elakadt feltöltés nem ír a konzolra, csak WARN_AFTER_FAILURES egymás utáni hiba
// után egy figyelmeztetést, és ha utána helyreáll, arról egy sort. A titkot (tokent) sosem írja ki.
//
// A heti toplista (weboldal: „Ez a hét”, „Múlt hét”) a weeklyBoard.js-ből jön; hétfő 00:00-kor (budapesti idő) egy
// soron kívüli feltöltés is fut, hogy a lezárt hét végeredménye a vasárnap éjféli állás legyen.
const { getMemberProfileRanking } = require('./memberRankings');
const { filterRealMembers } = require('./memberDirectory');
const { WeeklyBoard, weekKeyOf, weekBounds } = require('./weeklyBoard');
const { withTimeout } = require('./asyncUtils');
const { isDatabaseUnavailableError } = require('../database');
const { plainPlayerName } = require('./arenaServer');
const { profileSlug } = require('./arenaProfileSlug');
const { hasVipRole } = require('./vipReward');
const { PermissionFlagsBits } = require('discord.js');

const DEFAULT_INTERVAL_MS = 5 * 60_000;
const MIN_INTERVAL_MS = 60_000;
// Az első feltöltés előtt kivárjuk, hogy a teljes taglista betöltődjön (a rangsor szűréséhez kell).
const FIRST_RUN_DELAY_MS = 45_000;
const TOP_LIMIT = 10;
// Az 1v1 ELO-toplista hossza a weboldalnak: a külön oldal (/1v1-toplista) mind az 50-et mutatja, a többi oldal az első 10-et.
const ARENA_TOP_LIMIT = 50;
const STEP_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 15_000;
const WARN_AFTER_FAILURES = 3;
// A hétváltás utáni feltöltés ennyivel éjfél után fut (biztosan már az új héten).
const WEEK_TURN_DELAY_MS = 5_000;
const HIDDEN_NAME = 'Rejtett tag';
// A Community oldal (2026-12-09, a tulajdonos kérésére újratervezve): hány csatornacsoport (Discord-kategória) kerül ki a
// „Hol vannak most a hangban” listába, és a hét hang- és chatkirályainak száma.
const VOICE_GROUP_LIMIT = 6;
const WEEK_KINGS_LIMIT = 3;
// Az elmúlt 7 nap összesítője 14 napnyi rekordot olvas; elég negyedóránként frissíteni (a mai nap minden körben friss).
const WEEK_ACTIVITY_TTL_MS = 15 * 60_000;
const USER_AGENT = 'CS2HUN-Bot (website-sync)';

function parseIdList(value) {
  return new Set(String(value ?? '').split(/[\s,;]+/).map((id) => id.trim()).filter((id) => /^\d{5,25}$/.test(id)));
}

// Élő voice-létszám: botok és az AFK-csatornák nélkül (a weboldal élő adata is ezt használja: arenaWebsite.js).
function countVoiceNow(guild, afkChannelIds = new Set()) {
  let people = 0;
  for (const state of guild.voiceStates.cache.values()) {
    if (!state.channelId || state.channelId === guild.afkChannelId || afkChannelIds.has(state.channelId)) continue;
    if (state.member?.user?.bot) continue;
    people += 1;
  }
  return people;
}

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

// Egy csatornacsoport (Discord-kategória) neve a weboldalnak: a díszítés (emoji, vonalak, keretjelek) nélkül, a „fancy”
// betűk sima betűként (NFKC). Ha nem marad benne betű, üres.
function cleanGroupName(value) {
  const text = String(value ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s&+'’.\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.\-'’&+]+|[\s.\-'’&+]+$/g, '')
    .slice(0, 32)
    .trim();
  return /\p{L}/u.test(text) ? text : '';
}

// A hangban lévők csatornacsoportonként (a Discord-kategória neve szerint): { rooms, groups: [{ name, people, rooms }] }.
// Csak a mindenki számára látható kategóriák neve kerül ki (a zárt, pl. adminkategóriák nem), szoba- és tagnév sosem: egy
// ideiglenes hangszoba nevében tagnév is lehet. Botok és AFK-csatornák nélkül, mint a voiceNow; a rooms a foglalt szobák
// száma (a csoportba nem sorolt szobákkal együtt).
function describeVoice(guild, afkChannelIds = new Set(), limit = VOICE_GROUP_LIMIT) {
  const everyone = guild.roles?.everyone ?? null;
  const rooms = new Set();
  const groups = new Map();
  for (const state of guild.voiceStates.cache.values()) {
    if (!state.channelId || state.channelId === guild.afkChannelId || afkChannelIds.has(state.channelId)) continue;
    if (state.member?.user?.bot) continue;
    rooms.add(state.channelId);
    const channel = state.channel ?? guild.channels?.cache?.get(state.channelId) ?? null;
    const parent = channel?.parent ?? null;
    if (!parent || !everyone || parent.permissionsFor?.(everyone)?.has?.(PermissionFlagsBits.ViewChannel) !== true) continue;
    const name = cleanGroupName(parent.name);
    if (!name) continue;
    const group = groups.get(parent.id) ?? { name, people: 0, rooms: new Set() };
    group.people += 1;
    group.rooms.add(state.channelId);
    groups.set(parent.id, group);
  }
  return {
    rooms: rooms.size,
    groups: [...groups.values()]
      .map((group) => ({ name: group.name, people: group.people, rooms: group.rooms.size }))
      .sort((left, right) => right.people - left.people || left.name.localeCompare(right.name, 'hu'))
      .slice(0, limit),
  };
}

// Az aktivitás-összesítő (activityStats.getSummary) a weboldalnak: csak összegek, tagazonosító és név nélkül. A sorozat a
// mai napnál óránként (a még el nem kezdett órák nélkül), több napnál naponként: m = üzenet, v = a legtöbb ember egyszerre
// a hangban. A change a hasonló előző időszakhoz képest (százalék), ha az is teljesen mért.
function describeActivity(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const series = (Array.isArray(summary.series) ? summary.series : [])
    .filter((slot) => !slot.future)
    .map((slot) => ({
      ...(slot.day ? { day: slot.day } : { h: slot.hour }),
      m: slot.untracked ? null : toCount(slot.messages),
      v: slot.untracked ? null : toCount(slot.voice),
    }));
  return {
    messages: toCount(summary.messages),
    chatters: toCount(summary.chatters),
    voiceMinutes: toCount(summary.voiceMinutes),
    voiceUsers: toCount(summary.voiceUsers),
    peak: toCount(summary.peak?.count),
    peakAt: Number.isFinite(summary.peak?.at) ? summary.peak.at : null,
    joins: toCount(summary.joins),
    commands: toCount(summary.commands),
    change: summary.deltas
      ? { messages: summary.deltas.messagesPercent ?? null, voice: summary.deltas.voiceMinutesPercent ?? null }
      : null,
    partial: Boolean(summary.partialCoverage),
    series,
  };
}

class WebsiteSyncService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.url = String(options.url ?? '').trim();
    this.token = String(options.token ?? '').trim();
    const interval = Number.parseInt(options.intervalMs ?? '', 10);
    this.intervalMs = Number.isFinite(interval) ? Math.max(MIN_INTERVAL_MS, interval) : DEFAULT_INTERVAL_MS;
    this.afkChannelIds = new Set(options.afkChannelIds ?? []);
    this.hiddenUserIds = parseIdList(options.hiddenUserIds);
    this.runtimeState = options.runtimeState ?? null;
    this.timer = null;
    this.firstRunTimer = null;
    this.weekTimer = null;
    this.inflight = null;
    this.failures = 0;
    this.warned = false;
    this.everSucceeded = false;
    this.lastStepError = null;
    // Ha a rangsor egyszer nem tölthető be (pl. adatbázis-kiesés), az előzőt küldjük tovább.
    this.lastTopLevels = [];
    this.weeklyBoard = options.weeklyBoard ?? new WeeklyBoard({ guildId: this.guildId });
    this.lastWeekly = null;
    this.lastWeekActivity = null;
    // Az 1v1 oldal statisztikái (arenaSiteStats.js) és a játékidő (arenaPresence.js); nélkülük a toplista a régi alakú.
    this.siteStats = options.siteStats ?? null;
    // A heti sorozat- és fejlövéskirályok (arenaStreaks.ArenaWeeklyKings): a múlt hét eredménye.
    this.weeklyKings = options.weeklyKings ?? null;
    this.presence = options.presence ?? null;
  }

  get enabled() {
    return Boolean(this.guildId && /^https:\/\//.test(this.url) && this.token);
  }

  init() {
    if (this.timer || this.firstRunTimer) {
      return;
    }
    if (!this.enabled) {
      const missing = [];
      if (!this.guildId) missing.push('GUILD_ID');
      if (!this.url) missing.push('WEBSITE_SYNC_URL');
      else if (!/^https:\/\//.test(this.url)) missing.push('WEBSITE_SYNC_URL (nem https:// kezdetű)');
      if (!this.token) missing.push('WEBSITE_SYNC_TOKEN');
      console.warn(`Weboldal-szinkron: kikapcsolva, hiányzik: ${missing.join(', ')}. A weboldal élő számai így nem frissülnek.`);
      return;
    }
    // Bekapcsolt állapotban csendes: csak a hiba (első sikertelen feltöltés, sorozatos hiba) kerül a konzolra.
    this.firstRunTimer = setTimeout(() => {
      this.firstRunTimer = null;
      void this.runOnce();
      this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
      this.timer.unref?.();
    }, FIRST_RUN_DELAY_MS);
    this.firstRunTimer.unref?.();
    this.scheduleWeekTurn();
  }

  stop() {
    clearTimeout(this.firstRunTimer);
    clearInterval(this.timer);
    clearTimeout(this.weekTimer);
    this.firstRunTimer = null;
    this.timer = null;
    this.weekTimer = null;
  }

  // Soron kívüli feltöltés a hét végén (hétfő 00:00 után), utána a következő hétre újra beállítja magát.
  // Ha épp fut egy feltöltés (még a régi héttel), utána indul.
  scheduleWeekTurn() {
    clearTimeout(this.weekTimer);
    const now = Date.now();
    const delay = Math.max(WEEK_TURN_DELAY_MS, weekBounds(weekKeyOf(now)).end - now + WEEK_TURN_DELAY_MS);
    this.weekTimer = setTimeout(() => {
      this.weekTimer = null;
      void Promise.resolve(this.inflight).finally(() => this.runOnce());
      this.scheduleWeekTurn();
    }, delay);
    this.weekTimer.unref?.();
  }

  runOnce() {
    if (!this.inflight) {
      this.inflight = this.syncInternal().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async syncInternal() {
    try {
      const guild = this.client.guilds.cache.get(this.guildId);
      if (!guild) {
        throw new Error('A szerver nincs a bot cache-ében.');
      }
      const snapshot = await this.buildSnapshot(guild);
      await this.push(snapshot);
      this.noteSuccess();
      return snapshot;
    } catch (error) {
      this.noteFailure(error);
      return null;
    }
  }

  // Egy-egy részadat hibája nem állítja meg a feltöltést: az a mező üres (null) marad.
  async step(label, fn, fallback = null) {
    try {
      return await withTimeout(fn, STEP_TIMEOUT_MS, `Weboldal-szinkron: ${label}`);
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) {
        this.lastStepError = `${label}: ${error.message}`;
      }
      return fallback;
    }
  }

  async buildSnapshot(guild) {
    this.lastStepError = null;
    const [online, today, week, topLevels, weekly] = await Promise.all([
      this.step('online létszám', async () => {
        const fetched = await guild.client.guilds.fetch({ guild: guild.id, force: true, withCounts: true });
        return toCount(fetched?.approximatePresenceCount);
      }),
      this.step('mai aktivitás', async () => (await this.client.activityStats?.getSummary('ma')) ?? null),
      this.step('heti aktivitás', () => this.weekActivity()),
      this.step('toplista', () => this.buildTopLevels(guild), null),
      this.step('heti toplista', () => this.buildWeekly(guild), null),
    ]);
    const messagesToday = toCount(today?.messages);
    if (topLevels) {
      this.lastTopLevels = topLevels;
    }
    if (weekly) {
      this.lastWeekly = weekly;
    }
    const arena = await this.buildArena(guild);
    const voice = describeVoice(guild, this.afkChannelIds);
    return {
      v: 1,
      generatedAt: Date.now(),
      guild: {
        name: guild.name,
        inviteUrl: guild.vanityURLCode ? `https://discord.gg/${guild.vanityURLCode}` : null,
      },
      stats: {
        members: toCount(guild.memberCount),
        online,
        voiceNow: this.countVoiceNow(guild),
        voiceRooms: voice.rooms,
        voiceGroups: voice.groups,
        messagesToday,
      },
      // A Community oldal „Számok” része: a mai nap (óránként) és az elmúlt 7 nap (naponként), csak összegek.
      activity: today || week ? { today: describeActivity(today), week: describeActivity(week) } : null,
      topLevels: this.lastTopLevels,
      weekly: this.lastWeekly,
      // A közösségi 1v1 szerver állapota és ELO-toplistája (cs2hun.hu/1v1); null, amíg a szerver nincs beállítva.
      arena,
    };
  }

  // Az elmúlt 7 nap összesítője, WEEK_ACTIVITY_TTL_MS-ig megőrizve. Hibánál a legutóbbit adja (ha van).
  async weekActivity(now = Date.now()) {
    if (this.lastWeekActivity && now - this.lastWeekActivity.at < WEEK_ACTIVITY_TTL_MS) return this.lastWeekActivity.summary;
    const summary = (await this.client.activityStats?.getSummary('7nap', now)) ?? null;
    if (summary) this.lastWeekActivity = { at: now, summary };
    return summary;
  }

  // Az 1v1 szerver állapota (arenaServer) és a legjobb 50 játékosa ELO szerint (a ranked: hányan vannak a toplistán). Ha a
  // toplista egyszer nem tölthető be, az előzőt küldjük tovább. 2026-12-07 óta (a tulajdonos kérése, az 1v1 oldal
  // újratervezése) a sorokban a 24 órás változás és a fejlövés-arány is, mellettük a heti és a legaktívabb játékosok, a
  // legtöbbet játszók és a szezon számai (arena.stats, arena.boards; arenaSiteStats.js, arenaPresence.js).
  async buildArena(guild) {
    const status = this.client.arenaServer?.toSnapshot?.() ?? null;
    if (!status) return null;
    const ratings = this.client.arenaRatings ?? null;
    if (ratings) {
      const result = await this.step('1v1 toplista', () => this.buildArenaBoards(guild, ratings), null);
      if (result) {
        this.lastArenaTop = result.top;
        this.lastArenaRanked = result.ranked;
        this.lastArenaStats = result.stats;
        this.lastArenaBoards = result.boards;
        this.lastArenaRhythm = result.rhythm;
      }
    }
    // A futó ELO-szezon neve (pl. „1. szezon”; az 1. előtt „Tesztszezon”): a weboldal a toplista fejlécébe írja.
    // A következő szezon (amíg még nem indult): { key, label, startsAt } – a weboldal visszaszámlál a kezdetéig.
    const next = ratings?.nextSeason?.() ?? null;
    return {
      ...status,
      top: this.lastArenaTop ?? [],
      ranked: this.lastArenaRanked ?? null,
      season: ratings?.currentSeason?.().label ?? null,
      nextSeason: next ? { label: next.label, startsAt: next.startsAt } : null,
      // A szerver pályái ({ name, label, lastSeenAt }), a weboldal pályalistájához: a plugin küldte pályalista (a
      // Workshop-gyűjtemény; lastSeenAt: null, ha még nem futott), amíg az nincs meg, az elmúlt 30 napban látott pályák.
      maps: this.client.arenaServer?.recentMaps?.() ?? [],
      mapsFromRotation: Boolean(this.client.arenaServer?.mapsFromRotation?.()),
      stats: this.lastArenaStats ?? null,
      boards: this.lastArenaBoards ?? null,
      // Mikor szoktak játszani (2026-12-22): a hét napjai és órái szerint (arenaSiteStats.rhythm).
      rhythm: this.lastArenaRhythm ?? null,
    };
  }

  // Név: az összekötött tag Discord-neve (aki kérte, „Rejtett tag”), a többieké a játékbeli név (link nélkül). A slug a
  // weboldali játékosprofil címe (arenaWebsite.js tölti fel; a rejtett tagnak nincs profilja).
  async describeArenaPlayer(guild, player) {
    let name = null;
    let hidden = false;
    let vip = false;
    let member = null;
    if (player.discordId) {
      if (this.hiddenUserIds.has(player.discordId)) {
        name = HIDDEN_NAME;
        hidden = true;
      } else {
        member = guild.members.cache.get(player.discordId)
          ?? await guild.members.fetch(player.discordId).catch(() => null);
        name = member?.displayName ?? null;
        // VIP jelvény a toplistán (a támogatók köszönete, vipWelcome.js).
        vip = hasVipRole(member);
      }
    }
    return {
      name: name ?? (plainPlayerName(player.name) || 'Névtelen játékos'),
      slug: hidden || player.listed === false ? null : profileSlug(this.token, player.steamId64),
      vip,
      member,
    };
  }

  // A toplista sorai (a próbáknak és a régi hívóknak).
  async buildArenaTop(guild, ratings) {
    return (await this.buildArenaBoards(guild, ratings)).top;
  }

  // A toplista (az első ARENA_TOP_LIMIT), a toplistások száma, és ha van statisztika-szolgáltatás, a sorok bővítése
  // és a mellékes listák.
  async buildArenaBoards(guild, ratings) {
    const stats = this.siteStats;
    const ranked = stats && ratings.getRankedPlayers ? await ratings.getRankedPlayers() : await ratings.getLeaderboard(ARENA_TOP_LIMIT);
    const rows = ranked.slice(0, ARENA_TOP_LIMIT);
    let total = ranked.length;
    if (!stats) total = await ratings.countRanked?.() ?? total;
    let board = null;
    let season = null;
    let playtime = null;
    let rhythm = null;
    if (stats) {
      const now = Date.now();
      await stats.refresh(now);
      board = stats.board({ ranked, minDuels: ratings.minDuels ?? 1, now });
      season = await stats.seasonStats(now);
      rhythm = await stats.rhythm?.(now).catch(() => null) ?? null;
    }
    if (this.presence) {
      playtime = await this.presence.summary(5).catch(() => null);
    }
    const times = this.presence
      ? await this.presence.playtimeOf(rows.map((row) => row.steamId64)).catch(() => new Map())
      : new Map();
    const top = await Promise.all(rows.map(async (row) => {
      const who = await this.describeArenaPlayer(guild, row);
      const entry = {
        rank: row.rank,
        name: who.name,
        elo: row.elo,
        tier: row.tier ?? null,
        wins: row.wins,
        losses: row.losses,
        slug: who.slug,
        vip: who.vip,
      };
      // A dobogó (az első három) profilképe: csak az összekötött, nem rejtett tagé (Discord-kép).
      if (board && row.rank <= 3 && who.member) {
        entry.avatarUrl = who.member.displayAvatarURL?.({ extension: 'webp', size: 128 })
          ?? who.member.user?.displayAvatarURL?.({ extension: 'webp', size: 128 }) ?? null;
      }
      if (board) {
        const move = board.moves.get(row.steamId64);
        entry.delta24 = move?.delta ?? 0;
        entry.prevRank = move?.prevRank ?? null;
      }
      const own = season?.players.get(row.steamId64);
      if (own) {
        entry.hs = own.wins > 0 ? Math.round((own.headshots / own.wins) * 100) : 0;
        entry.weapon = own.weapon;
      }
      if (times.has(row.steamId64)) entry.playtime = times.get(row.steamId64);
      return entry;
    }));
    if (!board) return { top, ranked: total, stats: null, boards: null, rhythm: null };

    // A mellékes listák nevei: a toplista sorai, a többieké egy lekérdezéssel.
    const rankOf = new Map(ranked.map((player) => [player.steamId64, player]));
    const kings = board.kings ?? { streak: [], headshot: [] };
    const lastKings = this.weeklyKings ? await this.weeklyKings.lastWeek().catch(() => null) : null;
    const lastIds = lastKings ? [lastKings.streak?.[0], lastKings.headshot?.[0]].filter(Boolean) : [];
    const ids = [...board.week, ...board.active, ...(playtime?.top ?? []), ...kings.streak, ...kings.headshot, ...lastIds]
      .map((entry) => entry.steamId64);
    const missing = ids.filter((id) => !rankOf.has(id));
    const others = missing.length && ratings.getPlayersBrief ? await ratings.getPlayersBrief(missing) : new Map();
    const cache = new Map();
    const person = async (steamId64) => {
      if (cache.has(steamId64)) return cache.get(steamId64);
      const player = rankOf.get(steamId64) ?? others.get(steamId64) ?? null;
      let value = { name: 'Névtelen játékos', slug: null, vip: false, elo: null, tier: null, rank: null };
      if (player) {
        const { member, ...who } = await this.describeArenaPlayer(guild, player);
        value = { ...who, elo: player.elo, tier: player.tier ?? null, rank: player.rank ?? null };
      }
      cache.set(steamId64, value);
      return value;
    };
    const boards = {
      weekStart: board.weekStart,
      week: await Promise.all(board.week.map(async (entry) => ({
        ...await person(entry.steamId64), delta: entry.delta, wins: entry.wins, losses: entry.losses,
      }))),
      active: await Promise.all(board.active.map(async (entry) => ({ ...await person(entry.steamId64), duels: entry.duels }))),
      playtime: await Promise.all((playtime?.top ?? []).map(async (entry) => ({ ...await person(entry.steamId64), seconds: entry.seconds }))),
      // A hét sorozat- és fejlövéskirályai eddig (arenaStreaks.js), és a múlt hét királyai (hétfőn hirdetve).
      streak: await Promise.all(kings.streak.map(async (entry) => ({ ...await person(entry.steamId64), streak: entry.streak }))),
      headshot: await Promise.all(kings.headshot.map(async (entry) => ({
        ...await person(entry.steamId64), headshots: entry.headshots, wins: entry.wins,
      }))),
      lastKings: lastKings ? {
        start: lastKings.start ?? null,
        streak: lastKings.streak?.[0] ? { ...await person(lastKings.streak[0].steamId64), streak: lastKings.streak[0].streak } : null,
        headshot: lastKings.headshot?.[0]
          ? { ...await person(lastKings.headshot[0].steamId64), headshots: lastKings.headshot[0].headshots }
          : null,
      } : null,
    };
    return {
      top,
      ranked: total,
      boards,
      rhythm,
      stats: {
        duels: season?.duels ?? null,
        headshots: season?.duels ? Math.round((season.headshots / season.duels) * 100) : null,
        day: board.totals.day,
        week: board.totals.week,
        players24: board.totals.players24,
        players7: board.totals.players7,
        playtimeSeconds: playtime?.totalSeconds ?? null,
      },
    };
  }

  // Élő voice-létszám: botok és az AFK-csatornák nélkül.
  countVoiceNow(guild) {
    return countVoiceNow(guild, this.afkChannelIds);
  }

  // A /toplista első helyezettjei (ugyanaz a szűrt rangsor). Aki kérte, hogy ne szerepeljen a weboldalon
  // (WEBSITE_HIDDEN_USER_IDS), név és kép nélkül jelenik meg, így a helyezések egyeznek a Discorddal.
  async buildTopLevels(guild) {
    const ranking = await getMemberProfileRanking(guild);
    const top = ranking.slice(0, TOP_LIMIT);
    return Promise.all(top.map(async (row) => ({
      rank: row.rank,
      level: toCount(row.profileLevel) ?? 0,
      messages: toCount(row.totalMessages),
      voiceSeconds: toCount(row.voiceSeconds),
      ...await this.describeMember(guild, row.userId, row.rank),
    })));
  }

  // A heti toplista: az e heti és (ha van) a múlt heti első TOP_LIMIT tag, ugyanúgy szűrve és névvel, mint fent.
  // 2026-12-09 óta (Community oldal) a hét hang- és chatkirályai is: az e heti legtöbb hangidő (voice) és üzenet (chat)
  // első WEEK_KINGS_LIMIT tagja, ugyanabból a szűrt listából, mint a heti XP-sorrend.
  async buildWeekly(guild) {
    const week = await this.weeklyBoard.getStandings();
    const [real, lastReal] = await Promise.all([
      filterRealMembers(guild, week.entries),
      week.lastWeek ? filterRealMembers(guild, week.lastWeek.entries) : null,
    ]);
    const kings = (field) => real.filter((entry) => entry[field] > 0)
      .sort((left, right) => right[field] - left[field] || right.xp - left.xp)
      .slice(0, WEEK_KINGS_LIMIT);
    const [top, lastTop, voice, chat] = await Promise.all([
      this.describeWeekly(guild, real.slice(0, TOP_LIMIT)),
      lastReal ? this.describeWeekly(guild, lastReal.slice(0, TOP_LIMIT)) : null,
      this.describeWeekly(guild, kings('voiceSeconds')),
      this.describeWeekly(guild, kings('messages')),
    ]);
    const period = ({ start, end, measuredFrom }) => ({ start, end, measuredFrom });
    return {
      ...period(week),
      top,
      voice,
      chat,
      lastWeek: week.lastWeek ? { ...period(week.lastWeek), top: lastTop } : null,
    };
  }

  // A sorok névvel és képpel (a bemenet már szűrt és sorba rendezett; a rank a sorszám).
  async describeWeekly(guild, members) {
    return Promise.all(members.map(async (entry, index) => ({
      rank: index + 1,
      xp: entry.xp,
      messages: entry.messages,
      voiceSeconds: entry.voiceSeconds,
      ...await this.describeMember(guild, entry.userId, index + 1),
    })));
  }

  // Név és kép egy sorhoz. Aki kérte, hogy ne szerepeljen a weboldalon, név és kép nélkül jelenik meg.
  async describeMember(guild, userId, rank) {
    if (this.hiddenUserIds.has(userId)) {
      return { name: HIDDEN_NAME, avatarUrl: null };
    }
    const member = guild.members.cache.get(userId)
      ?? await guild.members.fetch(userId).catch(() => null);
    const user = member?.user ?? await this.client.users.fetch(userId).catch(() => null);
    const size = rank <= 3 ? 256 : 128;
    return {
      name: member?.displayName ?? user?.globalName ?? user?.username ?? 'Ismeretlen tag',
      avatarUrl: (member ?? user)?.displayAvatarURL?.({ extension: 'webp', size }) ?? null,
    };
  }

  async push(snapshot) {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${body ? ` – ${body.slice(0, 200)}` : ''}`);
    }
  }

  noteSuccess() {
    if (this.warned) {
      console.warn(`Weboldal-szinkron helyreállt ${this.failures} sikertelen próbálkozás után.`);
    }
    this.failures = 0;
    this.warned = false;
    this.everSucceeded = true;
  }

  noteFailure(error) {
    this.failures += 1;
    if (!this.everSucceeded && this.failures === 1) {
      console.warn(`Weboldal-szinkron: az első feltöltés sikertelen: ${error.message}`);
    }
    if (this.failures < WARN_AFTER_FAILURES || this.warned) {
      return;
    }
    this.warned = true;
    const message = `Weboldal-szinkron sikertelen (${this.failures}× egymás után): ${error.message}`;
    console.warn(message);
    this.runtimeState?.noteIssue('warn', 'website_sync', message, {
      stack: error?.stack ?? null,
      lastStepError: this.lastStepError ?? null,
    });
  }
}

module.exports = {
  WebsiteSyncService,
  countVoiceNow,
  describeVoice,
  describeActivity,
  cleanGroupName,
  parseIdList,
  HIDDEN_NAME,
};
