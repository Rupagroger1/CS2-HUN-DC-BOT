// A weboldal élő adata és játékosprofiljai (a tulajdonos kérésére, 2026. november). A teljes pillanatkép (toplisták,
// taglétszám) továbbra is a websiteSync.js-ből megy 5 percenként a KV-ba; ez a szolgáltatás a gyakrabban változó részt
// és a profilokat küldi a weboldal D1-adatbázisába (website/lib/arenaApi.js). Ugyanaz a cím és titok, mint a
// weboldal-szinkroné (WEBSITE_SYNC_URL, WEBSITE_SYNC_TOKEN); amíg nincs megadva, nem fut.
//
// 1. Élő adat (/api/live, 30 mp-enként): a Discord online- (percenként lekérve) és hangszáma, az 1v1 szerver állapota
//    (arenaServer), és a legutóbbi párbajok (a weboldal párbajfolyama, mint a játék killfeedje). A név ugyanaz, mint a
//    toplistán: összekötött tagnál a Discord-neve (aki kérte, „Rejtett tag”), a többieknél a játékbeli név (link nélkül).
//    A válasz megmondja, van-e a weboldalon profilból kért rangkártya-szerkesztő: ha igen, azonnal lekérdezzük.
// 2. Profilok (/api/arena/profiles, 5 percenként; 6 óránként és induláskor teljes): mindenki, akinek legalább
//    ARENA_TOPLIST_MIN_DUELS párbaja van, kivéve a rejtett tagokat. A címben (cs2hun.hu/jatekos/<slug>) a SteamID helyett
//    egy rövid lenyomat áll (a titokkal képzett HMAC), így a SteamID nem kerül ki. A profilban: név, Discord-szint és -kép
//    (összekötött tagnál), ELO, legjobb ELO, párbajok száma, a 90 napos ELO-görbe (napi zárás) és az utolsó 8 párbaj.
//    Csak a megváltozott profil megy fel. A győzelem–vereség mérleg eleinte szándékosan nem volt benne; 2026-12-07 óta
//    (a tulajdonos kérése: győzelmi arány, játékidő) a profilban a győzelmek és vereségek száma, a fejlövés-arány, a
//    kedvenc fegyver és a játékidő is (arenaSiteStats.js, arenaPresence.js). 2026-12-22 óta (a tulajdonos kérése) az
//    ellenfelek elleni mérleg is (rivals; arenaRatings.getRivals): csak azok, akiknek van profiljuk, így a rejtett tag és
//    a törölt játékos nincs benne.
// 2b. Párbajnapló (/api/arena/duels; a tulajdonos kérése, 2026-12-24): a profilon a teljes elérhető mérkőzéstörténet
//    visszakereshető. Játékosonként és (UTC-)naponként egy csomag megy fel (packDuels), és csak az, amelyik változott; a
//    teljes szinkronkor minden nap újra elkészül, és a weboldal eldobja, ami a bot naplójában már nincs meg. Ha nem sikerül,
//    a profilok akkor is felmennek, a napló a következő körben pótolja (duelsDue).
// 1b. Az élő adat aréna-részében (2026-12-07): roster – kik vannak most az arénákban (a plugin 3 mp-enkénti jelzéséből,
//    SteamID szerint; az aréna száma az A2S-lekérdezés pontszámából, név szerint párosítva), és activity – a párbajok
//    száma az elmúlt órában és 24 órában. A név ugyanúgy, mint a toplistán (rejtett tagnál „Rejtett tag”).
// 3. Megosztási kép (/api/arena/card): a profil képe (arenaProfileCard.js), ha a tartalma (ELO, helyezés, név, kép)
//    változott; egy körben legfeljebb MAX_CARDS_PER_RUN, a helyezés sorrendjében.
const crypto = require('node:crypto');
const { countVoiceNow, describeVoice, parseIdList, HIDDEN_NAME } = require('./websiteSync');
const { plainPlayerName, _internal: { arenaOfScore } } = require('./arenaServer');
const { initDatabase, isDatabaseUnavailableError } = require('../database');
const { withTimeout } = require('./asyncUtils');
const { profileSlug } = require('./arenaProfileSlug');
const { hasVipRole } = require('./vipReward');
const { seasonPhase } = require('./seasonDecor');

const LIVE_INTERVAL_MS = 30_000;
const LIVE_FIRST_DELAY_MS = 20_000;
const ONLINE_REFRESH_MS = 60_000;
const PROFILE_INTERVAL_MS = 5 * 60_000;
const PROFILE_FIRST_DELAY_MS = 90_000;
const FULL_SYNC_MS = 6 * 60 * 60_000;
const FEED_LIMIT = 8;
const FEED_MAX_AGE_MS = 6 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const HISTORY_DAYS = 90;
const RECENT_LIMIT = 8;
const CHUNK = 25;
// Az ellenfelek elleni mérleg: ennyi látszik névvel, ennyi közös párbajtól lehet valaki „kedvenc” vagy „legnehezebb”, és
// legfeljebb ennyi ellenfél megy fel (a weboldal profilonként 24 KB-ot fogad: functions/api/arena/profiles.js).
const RIVALS_SHOWN = 10;
const RIVAL_MIN_DUELS = 5;
const RIVALS_MAX = 400;
const MAX_CARDS_PER_RUN = 12;
const STEP_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 15_000;
const WARN_AFTER_FAILURES = 5;
const USER_AGENT = 'CS2HUN-Bot (arena-website)';
const UNNAMED = 'Névtelen játékos';
// A párbajnapló: ennyi karakternyi csomag megy egy kérésben (a weboldal 512 KB-ot fogad), és ennyivel az utolsó feltöltés
// előttől nézzük újra a naplót (a párbaj ideje a játékszerveré, a feltöltésé a boté).
const DUELS_CHUNK_CHARS = 200_000;
const DUELS_OVERLAP_MS = 60 * 60_000;

function originOf(url) {
  try {
    const parsed = new URL(String(url ?? '').trim());
    return parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

// Az ELO-görbe napi záró értékei (UTC-napok), előtte az első párbaj előtti állással: [[időpont, ELO], …].
function dailyHistory(points) {
  if (!points.length) return [];
  const [first, ...rest] = points;
  const byDay = new Map();
  for (const point of rest) byDay.set(Math.floor(point.at / DAY_MS), point);
  const closes = [...byDay.values()].sort((a, b) => a.at - b.at);
  return [first, ...closes].slice(-(HISTORY_DAYS + 1)).map((point) => [point.at, point.elo]);
}

// Egy játékos egy napjának párbajai tömören: { o: [[név, slug | null], …], w: [fegyver, …], d: [[másodperc a nap kezdetétől,
// 1 = győzelem + 2 = fejlövés, ellenfél sorszáma, fegyver sorszáma (-1: ismeretlen), pont | null (nem számított)], …] }.
// A pont előjel nélküli: vereségnél ennyit veszített. Kibontása: website/public/duel-log.js (unpack).
function packDuels(duels, opponentOf) {
  const days = new Map();
  for (const duel of duels) {
    const day = Math.floor(duel.occurredAt / DAY_MS);
    if (!days.has(day)) days.set(day, { o: [], w: [], d: [], opponents: new Map() });
    const pack = days.get(day);
    if (!pack.opponents.has(duel.opponentId)) {
      const who = opponentOf(duel.opponentId);
      pack.opponents.set(duel.opponentId, pack.o.push([who.name, who.slug]) - 1);
    }
    let weapon = duel.weapon ? pack.w.indexOf(duel.weapon) : -1;
    if (duel.weapon && weapon < 0) weapon = pack.w.push(duel.weapon) - 1;
    pack.d.push([
      Math.floor((duel.occurredAt - day * DAY_MS) / 1000),
      (duel.won ? 1 : 0) + (duel.headshot ? 2 : 0),
      pack.opponents.get(duel.opponentId),
      weapon,
      duel.rated ? duel.change : null,
    ]);
  }
  return [...days].map(([day, { o, w, d }]) => ({ day, log: { o, w, d } }));
}

const hashOf = (value) => crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 8);

class ArenaWebsiteSync {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.origin = originOf(options.syncUrl);
    this.token = String(options.token ?? '').trim();
    this.hiddenUserIds = parseIdList(options.hiddenUserIds);
    this.afkChannelIds = new Set(options.afkChannelIds ?? []);
    this.ratings = options.ratings ?? null;
    this.arenaServer = options.arenaServer ?? null;
    this.cardEditor = options.cardEditor ?? null;
    // A jelenlét és a játékidő (arenaPresence.js), a weboldal statisztikái (arenaSiteStats.js); nélkülük a régi alak.
    this.presence = options.presence ?? null;
    this.siteStats = options.siteStats ?? null;
    // SteamID → helyezés (a profilok gyűjtésekor, 5 percenként): a „Most az arénákban” sorokhoz.
    this.rankById = new Map();
    this.runtimeState = options.runtimeState ?? null;
    this.renderCard = options.renderCard
      ?? ((data) => require('./arenaProfileCard').renderArenaProfileCard(data));
    this.liveTimer = null;
    this.profileTimer = null;
    this.firstTimers = [];
    this.liveInflight = null;
    this.profileInflight = null;
    this.online = { value: null, at: 0 };
    // SteamID → slug azoknál, akiknek van profiljuk (a párbajfolyam és a profilok ellenfél-linkjeihez).
    this.eligible = new Map();
    // SteamID → a profilján látható név (ugyanekkor): az ellenfelek listájához, külön lekérdezés nélkül.
    this.nameById = new Map();
    // slug → a legutóbb feltöltött profil jellemzője (csak a változást küldjük újra) és a kártyához kellő adat.
    this.signatures = new Map();
    this.cardData = new Map();
    // A párbajnapló: slug → az utolsó sikeres feltöltés ideje, `slug:nap` → a feltöltött csomag lenyomata, és akiké még hátravan.
    this.duelsAt = new Map();
    this.duelHashes = new Map();
    this.duelsDue = new Set();
    this.lastDuelsFullAt = 0;
    this.duelsWarned = false;
    this.lastFullAt = 0;
    this.failures = 0;
    this.warned = false;
  }

  get enabled() {
    return Boolean(this.guildId && this.origin && this.token && this.ratings);
  }

  init() {
    if (!this.enabled || this.liveTimer || this.firstTimers.length) return;
    const later = (delay, fn) => {
      const timer = setTimeout(fn, delay);
      timer.unref?.();
      this.firstTimers.push(timer);
    };
    later(LIVE_FIRST_DELAY_MS, () => {
      void this.liveOnce();
      this.liveTimer = setInterval(() => void this.liveOnce(), LIVE_INTERVAL_MS);
      this.liveTimer.unref?.();
    });
    later(PROFILE_FIRST_DELAY_MS, () => {
      void this.profilesOnce();
      this.profileTimer = setInterval(() => void this.profilesOnce(), PROFILE_INTERVAL_MS);
      this.profileTimer.unref?.();
    });
  }

  stop() {
    for (const timer of this.firstTimers) clearTimeout(timer);
    this.firstTimers = [];
    clearInterval(this.liveTimer);
    clearInterval(this.profileTimer);
    this.liveTimer = null;
    this.profileTimer = null;
  }

  guild() {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) throw new Error('A szerver nincs a bot cache-ében.');
    return guild;
  }

  // --- Nevek ------------------------------------------------------------------------------------------------------

  // A név, ahogy a toplistán: rejtett tagnál „Rejtett tag”, összekötött tagnál a Discord-neve, különben a játékbeli név.
  async describePlayer(guild, gameName, discordId, cache = new Map()) {
    const key = `${discordId ?? ''}|${gameName ?? ''}`;
    if (cache.has(key)) return cache.get(key);
    let result;
    if (discordId && this.hiddenUserIds.has(discordId)) {
      result = { name: HIDDEN_NAME, hidden: true, member: null };
    } else {
      const member = discordId
        ? guild.members.cache.get(discordId) ?? await guild.members.fetch(discordId).catch(() => null)
        : null;
      result = { name: member?.displayName ?? (plainPlayerName(gameName) || UNNAMED), hidden: false, member };
    }
    cache.set(key, result);
    return result;
  }

  // --- 1. Élő adat ------------------------------------------------------------------------------------------------

  async getOnline(guild) {
    if (Date.now() - this.online.at < ONLINE_REFRESH_MS) return this.online.value;
    try {
      const fetched = await guild.client.guilds.fetch({ guild: guild.id, force: true, withCounts: true });
      const count = Number(fetched?.approximatePresenceCount);
      this.online = { value: Number.isFinite(count) && count >= 0 ? Math.floor(count) : null, at: Date.now() };
    } catch {
      this.online = { value: this.online.value, at: Date.now() };
    }
    return this.online.value;
  }

  async buildFeed(guild) {
    const duels = await this.ratings.getLatestDuels(FEED_LIMIT, Date.now() - FEED_MAX_AGE_MS);
    if (!duels.length) return [];
    const links = await this.ratings.getLinkedDiscordIds(duels.flatMap((duel) => [duel.winnerId, duel.loserId]));
    const cache = new Map();
    const side = async (steamId, gameName) => {
      const who = await this.describePlayer(guild, gameName, links.get(steamId) ?? null, cache);
      return { name: who.name, slug: who.hidden ? null : this.eligible.get(steamId) ?? null };
    };
    const feed = [];
    for (const duel of duels) {
      feed.push({
        at: duel.occurredAt,
        // eslint-disable-next-line no-await-in-loop
        winner: await side(duel.winnerId, duel.winnerName),
        // eslint-disable-next-line no-await-in-loop
        loser: await side(duel.loserId, duel.loserName),
        gain: duel.gain,
        loss: duel.loss,
        rated: duel.rated,
        hs: duel.headshot,
        weapon: duel.weapon,
      });
    }
    return feed;
  }

  // A most az arénákban lévők (a plugin jelzéséből): [{ name, slug, elo, tier, rank, vip, since, arena }], aréna szerint,
  // azon belül ELO szerint; null, ha a jelzés nem friss (nem tudjuk, ki van fent).
  async buildRoster(guild, now = Date.now()) {
    const list = this.presence?.roster?.(now) ?? null;
    if (!list) return null;
    if (!list.length) return [];
    const ids = list.map((entry) => entry.steamId64);
    const players = this.ratings.getPlayersBrief ? await this.ratings.getPlayersBrief(ids) : new Map();
    const unknown = ids.filter((id) => !players.has(id));
    const links = unknown.length ? await this.ratings.getLinkedDiscordIds(unknown) : new Map();
    // Az aréna száma az A2S-lista pontszámából (a plugin az aréna szerint állítja), a játékbeli név szerint párosítva;
    // azonos nevű játékosoknál nem tudjuk, ki melyik, ilyenkor nincs szám.
    const arenaByName = new Map();
    for (const player of this.arenaServer?.getStatus?.().players ?? []) {
      const key = plainPlayerName(player.name).toLowerCase();
      if (!key) continue;
      arenaByName.set(key, arenaByName.has(key) ? null : arenaOfScore(player.score));
    }
    const cache = new Map();
    const roster = [];
    for (const { steamId64, since } of list) {
      const player = players.get(steamId64) ?? null;
      const discordId = player?.discordId ?? links.get(steamId64) ?? null;
      // eslint-disable-next-line no-await-in-loop
      const who = await this.describePlayer(guild, player?.name ?? null, discordId, cache);
      const nameKey = player?.name ? plainPlayerName(player.name).toLowerCase() : '';
      roster.push({
        name: !player && !who.member && !who.hidden ? 'Új játékos' : who.name,
        slug: who.hidden ? null : this.eligible.get(steamId64) ?? null,
        elo: player ? player.elo : null,
        tier: player ? player.tier ?? null : null,
        rank: who.hidden ? null : this.rankById.get(steamId64) ?? null,
        vip: !who.hidden && hasVipRole(who.member),
        since,
        arena: nameKey ? arenaByName.get(nameKey) ?? null : null,
      });
    }
    return roster.sort((a, b) => (a.arena ?? 999) - (b.arena ?? 999) || (b.elo ?? -1) - (a.elo ?? -1));
  }

  async buildLive(guild) {
    const arena = this.arenaServer?.toSnapshot?.() ?? null;
    let feed = [];
    if (arena) {
      try {
        feed = await withTimeout(() => this.buildFeed(guild), STEP_TIMEOUT_MS, 'Weboldal: párbajfolyam');
      } catch (error) {
        if (!isDatabaseUnavailableError(error)) this.lastError = `párbajfolyam: ${error.message}`;
      }
      if (this.presence) {
        try {
          arena.roster = await withTimeout(() => this.buildRoster(guild), STEP_TIMEOUT_MS, 'Weboldal: kik vannak fent');
        } catch (error) {
          if (!isDatabaseUnavailableError(error)) this.lastError = `kik vannak fent: ${error.message}`;
        }
      }
      if (this.siteStats) {
        try {
          await withTimeout(() => this.siteStats.refresh(), STEP_TIMEOUT_MS, 'Weboldal: párbajok száma');
          arena.activity = this.siteStats.activity();
        } catch (error) {
          if (!isDatabaseUnavailableError(error)) this.lastError = `párbajok száma: ${error.message}`;
        }
      }
    }
    // Az élő csapatkeresések (lfgManager.publicSnapshot): a weboldal csapattárs-oldalán jelennek meg.
    let lfg = [];
    const lfgManager = guild?.client?.lfgManager;
    if (lfgManager?.publicSnapshot) {
      try {
        lfg = await withTimeout(() => lfgManager.publicSnapshot(guild.id), STEP_TIMEOUT_MS, 'Weboldal: csapatkeresések');
      } catch (error) {
        if (!isDatabaseUnavailableError(error)) this.lastError = `csapatkeresések: ${error.message}`;
      }
    }
    // A hangban lévők csatornacsoportonként (Community oldal: „Hol vannak most”), név nélkül; lásd websiteSync.describeVoice.
    const voice = describeVoice(guild, this.afkChannelIds);
    return {
      v: 1,
      generatedAt: Date.now(),
      stats: {
        online: await this.getOnline(guild),
        voiceNow: countVoiceNow(guild, this.afkChannelIds),
        voiceRooms: voice.rooms,
        voiceGroups: voice.groups,
      },
      arena,
      feed,
      lfg,
    };
  }

  liveOnce() {
    if (!this.liveInflight) {
      this.liveInflight = (async () => {
        try {
          const response = await this.request('/api/live', await this.buildLive(this.guild()));
          this.noteSuccess();
          if (Number(response?.cardRequests) > 0) this.cardEditor?.pollSoon?.();
          return response;
        } catch (error) {
          this.noteFailure(error);
          return null;
        }
      })().finally(() => {
        this.liveInflight = null;
      });
    }
    return this.liveInflight;
  }

  // --- 2–3. Profilok és képek -------------------------------------------------------------------------------------

  async getLevels(discordIds) {
    const ids = [...new Set(discordIds.filter(Boolean))];
    const levels = new Map();
    if (!ids.length) return levels;
    const db = await initDatabase();
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.all(
        `SELECT user_id AS userId, profile_level AS level FROM user_stats
         WHERE guild_id = ? AND user_id IN (${part.map(() => '?').join(', ')})`,
        this.guildId, ...part,
      );
      for (const row of rows) levels.set(String(row.userId), Number(row.level) || 0);
    }
    return levels;
  }

  // A mérleg az ellenfelek ellen: { count, top, best, worst, all }, vagy null, ha nem kérdezhető le.
  //  - top: a legtöbb közös párbaj (az első a „legnagyobb rivális”): [{ slug, name, wins, losses }]
  //  - best / worst: akit a legtöbbel többször győzött le, mint ahányszor kikapott tőle, és fordítva; csak legalább
  //    RIVAL_MIN_DUELS közös párbajtól, különben null
  //  - all: slug → [győzelem, vereség] (két játékos összevetéséhez; a név a játékoslistából jön)
  async buildRivals(steamId64) {
    if (!this.ratings.getRivals) return null;
    const rows = (await this.ratings.getRivals(steamId64))
      .filter((row) => this.eligible.has(row.opponentId))
      .slice(0, RIVALS_MAX);
    const describe = (row) => ({
      slug: this.eligible.get(row.opponentId),
      name: this.nameById.get(row.opponentId) ?? UNNAMED,
      wins: row.wins,
      losses: row.losses,
    });
    const known = rows.filter((row) => row.wins + row.losses >= RIVAL_MIN_DUELS);
    const leader = (score) => {
      const [first] = known.filter((row) => score(row) > 0).sort((a, b) => score(b) - score(a));
      return first ? describe(first) : null;
    };
    return {
      count: rows.length,
      top: rows.slice(0, RIVALS_SHOWN).map(describe),
      best: leader((row) => row.wins - row.losses),
      worst: leader((row) => row.losses - row.wins),
      all: Object.fromEntries(rows.map((row) => [this.eligible.get(row.opponentId), [row.wins, row.losses]])),
    };
  }

  async buildProfile(guild, entry, now) {
    const { player, info } = entry;
    const [points, recentRaw] = [
      await this.ratings.getEloHistory(player.steamId64, now - HISTORY_DAYS * DAY_MS),
      await this.ratings.getRecentDuels(player.steamId64, RECENT_LIMIT),
    ];
    const links = await this.ratings.getLinkedDiscordIds(recentRaw.map((duel) => duel.opponentId));
    const cache = new Map();
    const recent = [];
    for (const duel of recentRaw) {
      // eslint-disable-next-line no-await-in-loop
      const who = await this.describePlayer(guild, duel.opponentName, links.get(duel.opponentId) ?? null, cache);
      recent.push({
        at: duel.occurredAt,
        won: duel.won,
        opponent: { name: who.name, slug: who.hidden ? null : this.eligible.get(duel.opponentId) ?? null },
        change: duel.change,
        rated: duel.rated,
        hs: duel.headshot,
        weapon: duel.weapon,
      });
    }
    const history = dailyHistory(points);
    // Várható pont (ELO 4, 2026-12-15): egyenlő erős ellenféllel most mennyit érne a győzelem és mennyibe kerülne a vereség.
    const even = this.ratings.getEvenPoints ? await this.ratings.getEvenPoints(player.steamId64, now) : null;
    // A futó szezon neve és a játékos lezárt szezonjai (pl. „Tesztszezon: 1182 ELO, 1. hely”).
    const season = this.ratings.currentSeason?.().label ?? null;
    const seasons = this.ratings.getSeasonResults
      ? (await this.ratings.getSeasonResults(player.steamId64)).map((result) => ({
        label: result.label,
        elo: result.elo,
        bestElo: result.bestElo,
        duels: result.duels,
        rank: result.rank,
        total: result.total,
      }))
      : [];
    const extra = entry.extra ?? {};
    const rivals = await this.buildRivals(player.steamId64);
    return {
      v: 1,
      name: info.name,
      linked: info.linked,
      avatarUrl: info.avatarUrl,
      level: info.level,
      vip: info.vip === true,
      // A Steam-profil linkjéhez, minden profilon (a tulajdonos döntése, 2026-12-27; a weboldal adatkezelési része is ezt írja).
      // A rejtett tagnak nincs profilja, így linkje sincs.
      steam: player.steamId64,
      elo: player.elo,
      tier: player.tier ?? null,
      bestElo: player.bestElo,
      duels: player.duels,
      // 2026-12-07 óta (a tulajdonos kérése): győzelmek, vereségek, fejlövés-arány (a szezon győzelmeiből), kedvenc
      // fegyver (a legtöbb győzelem), játékidő (másodperc, a becsült kezdőértékkel).
      wins: player.wins,
      losses: player.losses,
      hs: extra.hs ?? null,
      weapon: extra.weapon ?? null,
      playtime: extra.playtime ?? null,
      lastDuelAt: player.lastDuelAt,
      history,
      recent,
      even: even ? { win: even.win, loss: even.loss, calibrating: even.calibrating } : null,
      season,
      // A párbajnaplóban a korábbi szezon párbajai is benne lehetnek: innen tudja a weboldal, mi tartozik a mostanihoz.
      seasonSince: this.ratings.seasonSince?.(now) ?? null,
      seasons,
      rivals,
      updatedAt: now,
    };
  }

  cardVersion(entry) {
    const { player, info } = entry;
    // A VIP és a téli díszítés csak akkor kerül a lenyomatba, ha van: így a kép a tél elején és végén egyszer újrarajzolódik,
    // máskor nem kell mindent újrarajzolni miatta (seasonDecor.js).
    const extra = `${info.vip ? '|vip' : ''}${seasonPhase() ? '|tel' : ''}`;
    return `${player.elo}-${player.tier ?? ''}-${player.rank}-${hashOf(`${info.name}|${info.avatarUrl ?? ''}|${player.bestElo}${extra}`)}`;
  }

  async collectProfiles(guild, now) {
    const ranked = await this.ratings.getRankedPlayers();
    // Akik egy lezárt szezon toplistáján szerepeltek, a mostanin még nem: a profiljuk megmarad (helyezés nélkül), hogy a
    // szezonváltás után se tűnjön el (a lezárt szezonjuk benne látszik).
    const archived = this.ratings.getArchivedOnlyPlayers ? await this.ratings.getArchivedOnlyPlayers() : [];
    const players = [...ranked, ...archived];
    const levels = await this.getLevels(players.map((player) => player.discordId));
    const season = this.siteStats ? await this.siteStats.seasonStats(now).catch(() => null) : null;
    const times = this.presence
      ? await this.presence.playtimeOf(players.map((player) => player.steamId64)).catch(() => new Map())
      : new Map();
    const rankById = new Map();
    const eligible = new Map();
    const nameById = new Map();
    const ranks = {};
    const entries = [];
    const cache = new Map();
    for (const player of players) {
      if (player.discordId && this.hiddenUserIds.has(player.discordId)) continue;
      const slug = profileSlug(this.token, player.steamId64);
      eligible.set(player.steamId64, slug);
      ranks[slug] = player.rank;
      // eslint-disable-next-line no-await-in-loop
      const who = await this.describePlayer(guild, player.name, player.discordId, cache);
      nameById.set(player.steamId64, who.name);
      const info = {
        name: who.name,
        linked: Boolean(who.member),
        avatarUrl: who.member?.displayAvatarURL?.({ extension: 'webp', size: 128 })
          ?? who.member?.user?.displayAvatarURL?.({ extension: 'webp', size: 128 }) ?? null,
        level: who.member ? levels.get(player.discordId) ?? null : null,
        // VIP jelvény (a támogatók köszönete, vipWelcome.js): csak a Discord-taghoz kötött, VIP-rangú játékosnál.
        vip: hasVipRole(who.member),
      };
      const own = season?.players.get(player.steamId64);
      const extra = {
        hs: own && own.wins > 0 ? Math.round((own.headshots / own.wins) * 100) : null,
        weapon: own?.weapon ?? null,
        playtime: times.has(player.steamId64) ? times.get(player.steamId64) : null,
      };
      if (player.rank) rankById.set(player.steamId64, player.rank);
      // A játékidő félórás lépésekben számít változásnak (különben minden aktív profil percenként változna).
      const signature = JSON.stringify([player.elo, player.bestElo, player.duels, player.lastDuelAt, info,
        this.ratings.currentSeason?.().label ?? null, extra.hs, extra.weapon, Math.floor((extra.playtime ?? 0) / 1800)]);
      entries.push({ player, slug, info, signature, extra });
    }
    this.eligible = eligible;
    this.nameById = nameById;
    this.rankById = rankById;
    return { entries, ranks: { generatedAt: now, total: ranked.length, ranks } };
  }

  profilesOnce() {
    if (!this.profileInflight) {
      this.profileInflight = this.syncProfiles().catch((error) => {
        this.noteFailure(error);
        return null;
      }).finally(() => {
        this.profileInflight = null;
      });
    }
    return this.profileInflight;
  }

  // Mindent elölről, a most folyó szinkron után (ELO-nullázás után: a nullázott játékos ellenfeleinek párbajnaplója is
  // változik, náluk viszont a profil többi része nem).
  async refreshAll() {
    await Promise.resolve(this.profileInflight).catch(() => {});
    this.lastFullAt = 0;
    return this.profilesOnce();
  }

  async syncProfiles() {
    const guild = this.guild();
    const now = Date.now();
    const full = now - this.lastFullAt >= FULL_SYNC_MS;
    const { entries, ranks } = await this.collectProfiles(guild, now);
    const changed = entries.filter((entry) => full || this.signatures.get(entry.slug) !== entry.signature);
    const remove = [...this.signatures.keys()].filter((slug) => !(slug in ranks.ranks));

    const bodies = [];
    for (const entry of changed) {
      // eslint-disable-next-line no-await-in-loop
      const body = await this.buildProfile(guild, entry, now);
      bodies.push({ entry, body });
      this.cardData.set(entry.slug, { name: body.name, elo: body.elo, tier: body.tier, bestElo: body.bestElo, avatarUrl: body.avatarUrl, history: body.history, vip: body.vip === true });
    }

    // Részletekben: az első kérés viszi a helyezéseket és a törléseket, a teljes szinkron utolsó kérése a takarítást.
    const chunks = [];
    for (let i = 0; i < bodies.length; i += CHUNK) chunks.push(bodies.slice(i, i + CHUNK));
    if (!chunks.length) chunks.push([]);
    let cards = {};
    for (let index = 0; index < chunks.length; index += 1) {
      const part = chunks[index];
      const payload = {
        v: 1,
        generatedAt: now,
        profiles: part.map(({ entry, body }) => ({ slug: entry.slug, steamid: entry.player.steamId64, body })),
      };
      if (index === 0) {
        payload.ranks = ranks;
        if (remove.length) payload.remove = remove.slice(0, 200);
      }
      if (full && index === chunks.length - 1) {
        payload.ranks = ranks;
        payload.prune = true;
      }
      // eslint-disable-next-line no-await-in-loop
      const response = await this.request('/api/arena/profiles', payload);
      cards = response?.cards && typeof response.cards === 'object' ? response.cards : cards;
      for (const { entry } of part) this.signatures.set(entry.slug, entry.signature);
    }
    for (const slug of remove) {
      this.signatures.delete(slug);
      this.cardData.delete(slug);
    }
    if (full) this.lastFullAt = now;

    for (const { slug } of changed) this.duelsDue.add(slug);
    for (const slug of remove) this.forgetDuels(slug);
    let duels = null;
    try {
      duels = await this.syncDuels(guild, entries, { full: full || remove.length > 0, now });
    } catch (error) {
      this.noteDuelsFailure(error);
    }

    const uploaded = await this.uploadCards(entries, cards);
    this.noteSuccess();
    return { full, total: entries.length, pushed: bodies.length, removed: remove.length, cards: uploaded, duels };
  }

  // --- 2b. Párbajnapló ----------------------------------------------------------------------------------------------

  forgetDuels(slug) {
    this.duelsAt.delete(slug);
    this.duelsDue.delete(slug);
    for (const key of this.duelHashes.keys()) if (key.startsWith(`${slug}:`)) this.duelHashes.delete(key);
  }

  // Az ellenfelek neve és linkje a naplóhoz: akinek profilja van, azé a profiljáé; a többieknél, mint a profil „legutóbbi
  // párbajok” listájában. A who egy szinkronkörben közös, hogy ugyanazt ne kérdezze újra.
  async describeOpponents(guild, duels, who, cache) {
    const missing = new Map();
    for (const { opponentId, opponentName } of duels) {
      if (who.has(opponentId)) continue;
      const slug = this.eligible.get(opponentId);
      if (slug) who.set(opponentId, { name: this.nameById.get(opponentId) ?? UNNAMED, slug });
      else missing.set(opponentId, opponentName);
    }
    if (!missing.size) return;
    const links = await this.ratings.getLinkedDiscordIds([...missing.keys()]);
    for (const [id, gameName] of missing) {
      // eslint-disable-next-line no-await-in-loop
      const { name } = await this.describePlayer(guild, gameName, links.get(id) ?? null, cache);
      who.set(id, { name, slug: null });
    }
  }

  // A megváltozott játékosok naplója (az utolsó feltöltésük napjától), teljes körben mindenkié elölről. Csak az a nap megy
  // fel, amelyiknek a tartalma változott.
  async syncDuels(guild, entries, { full, now }) {
    if (!this.ratings.getDuelLog) return null;
    const wholeLog = full || !this.lastDuelsFullAt;
    // Ha a teljes kör félbeszakad, a következő is teljes.
    if (wholeLog) this.lastDuelsFullAt = 0;
    const who = new Map();
    const names = new Map();
    let batch = [];
    let size = 0;
    let pushed = 0;
    let oldest = null;
    const send = async (extra = {}) => {
      if (batch.length || extra.oldestDay !== undefined) {
        await this.request('/api/arena/duels', { v: 1, days: batch.map(({ slug, day, log }) => ({ slug, day, log })), ...extra });
      }
      for (const { slug, day, hash } of batch) this.duelHashes.set(`${slug}:${day}`, hash);
      pushed += batch.length;
      batch = [];
      size = 0;
    };
    const done = [];
    for (const { slug, player } of entries) {
      if (!wholeLog && !this.duelsDue.has(slug)) continue;
      const last = this.duelsAt.get(slug);
      const since = wholeLog || !last ? 0 : Math.floor((last - DUELS_OVERLAP_MS) / DAY_MS) * DAY_MS;
      // eslint-disable-next-line no-await-in-loop
      const duels = await this.ratings.getDuelLog(player.steamId64, since);
      // eslint-disable-next-line no-await-in-loop
      await this.describeOpponents(guild, duels, who, names);
      for (const { day, log } of packDuels(duels, (id) => who.get(id))) {
        oldest = oldest === null ? day : Math.min(oldest, day);
        const text = JSON.stringify(log);
        const hash = hashOf(text);
        if (this.duelHashes.get(`${slug}:${day}`) === hash) continue;
        // eslint-disable-next-line no-await-in-loop
        if (size + text.length > DUELS_CHUNK_CHARS) await send();
        batch.push({ slug, day, log, hash });
        size += text.length;
      }
      done.push(slug);
    }
    // A teljes kör végén a weboldal eldobja a bot naplójából már kiöregedett napokat.
    await send(wholeLog && oldest !== null ? { oldestDay: oldest } : {});
    for (const slug of done) {
      this.duelsAt.set(slug, now);
      this.duelsDue.delete(slug);
    }
    if (wholeLog) this.lastDuelsFullAt = now;
    this.duelsWarned = false;
    return { days: pushed, full: wholeLog };
  }

  // A napló hibája a profilokat nem akasztja meg: egyszer jelezzük, a következő kör pótolja.
  noteDuelsFailure(error) {
    if (isDatabaseUnavailableError(error)) return;
    this.lastError = `párbajnapló: ${error.message}`;
    if (this.duelsWarned) return;
    this.duelsWarned = true;
    console.warn(`Weboldal (párbajnapló): sikertelen, a következő körben újra: ${error.message}`);
  }

  async uploadCards(entries, current) {
    let uploaded = 0;
    for (const entry of entries) {
      if (uploaded >= MAX_CARDS_PER_RUN) break;
      const version = this.cardVersion(entry);
      const data = this.cardData.get(entry.slug);
      if (current[entry.slug] === version || !data) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        const image = await this.renderCard({ ...data, rank: entry.player.rank });
        // eslint-disable-next-line no-await-in-loop
        await this.request('/api/arena/card', { slug: entry.slug, version, image: Buffer.from(image).toString('base64') });
        uploaded += 1;
      } catch (error) {
        this.lastError = `profilkép (${entry.slug}): ${error.message}`;
      }
    }
    return uploaded;
  }

  // A /discord link kattintásai (/admin weboldal): { from, to, rows: [{ day, source, count }] }.
  async getDiscordClicks(days = 30) {
    const response = await fetch(`${this.origin}/api/discord-clicks?days=${Math.max(1, Math.min(90, Number(days) || 30))}`, {
      headers: { authorization: `Bearer ${this.token}`, 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  // --- Közös ------------------------------------------------------------------------------------------------------

  async request(path, body) {
    const response = await fetch(`${this.origin}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${text ? ` – ${text.slice(0, 200)}` : ''}`);
    }
    return response.json().catch(() => null);
  }

  noteSuccess() {
    if (this.warned) {
      console.warn(`Weboldal (élő adat, profilok): helyreállt ${this.failures} sikertelen próbálkozás után.`);
    }
    this.failures = 0;
    this.warned = false;
  }

  noteFailure(error) {
    if (isDatabaseUnavailableError(error)) return;
    this.failures += 1;
    if (this.failures < WARN_AFTER_FAILURES || this.warned) return;
    this.warned = true;
    const message = `Weboldal (élő adat, profilok): sikertelen (${this.failures}× egymás után): ${error.message}`;
    console.warn(message);
    this.runtimeState?.noteIssue?.('warn', 'arena_website', message, { stack: error?.stack ?? null, lastError: this.lastError ?? null });
  }
}

module.exports = {
  ArenaWebsiteSync,
  profileSlug,
  dailyHistory,
  packDuels,
};
