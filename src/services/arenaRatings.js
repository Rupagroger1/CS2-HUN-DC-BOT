// A közösségi 1v1 szerver ELO-rendszere: a megnyert párbajokból (arenaLog.js) számolja a játékosok pontjait, és ebből
// készül a toplista (az állapotkártya, cs2hun.hu/1v1) és a játékosprofil (cs2hun.hu/jatekos).
//
// - Mindenki 0 ponttal indul, Silver I-ről (a tulajdonos döntése, 2026-12-01; korábban 1000-ről, Gold Nova II-ről).
// - ELO 3 (2026-12-08, a tulajdonos kérése: „aránytalan pontvesztés, túl kevés pontszerzés, nagy különbségű párok, a
//   kezdők a profikkal”; a részletek és a szimuláció: src/services/arenaSkill.js, docs/1v1-pontozas.md):
//   - Rejtett tudásérték (Glicko-2: skill, skill_rd, skill_vol, skill_at): az új játékos 500-ról, nagy bizonytalansággal
//     indul, és ~20–30 párbaj alatt a helyére kerül; a párosítás ezt használja. A meglévő játékosoké az első párbajukkor
//     a mostani ELO-jukból indul (senki ELO-ja és rangja nem változik).
//   - A látható ELO (és a rang) 0-ról indul, egy párbajban annyit lép, amennyit a tudásérték (legfeljebb ±20), és
//     felzárkózik hozzá. Egy teljesen új ellenfél elleni eredmény a rutinos játékosnak alig számít.
//   - Fejlövés: +1 a vesztestől (nullaösszegű). Győzelmi sorozat bónusza nincs (a tulajdonos döntése, 2026-12-08: ez
//     fújta fel hosszú távon a pontokat). A sorozat ELO nélkül jutalmaz (arenaStreaks.js): a recordDuel kiszámolja, a
//     plugin 5, 10, 15 … győzelemnél kihirdeti, és a mérföldkövekért kredit jár (streakRewards).
//   - Farmolás ellen: ha a pár 24 órán (vagy 7 napon) belül már legalább 10-szer játszott, és valamelyikük ezek
//     legalább 80%-át nyerte, a párbaj nem ér pontot, akárki nyer (a győzelem és a vereség számít; a tulajdonos döntése,
//     2026-12-08; a 7 nap és a „mindkét irányban” a szimuláció nyomán). A felzárkózás egy ellenfél ellen 60 napon belül
//     csak az első 10 számított párbajban jár.
//   - A vesztes 0 alá nem mehet (ilyenkor kevesebbet veszít). AFK: ha a vesztes a párbajban meg sem mozdult, és az
//     előzőben sem, a párbaj nem számít (a plugin jelzi, arenaLog.js).
//   - Szezonváltáskor és kézi nullázáskor a látható ELO 0 lesz, a tudásérték marad (bizonytalanabbnak jelölve), így a
//     párosítás az első perctől jó, és mindenki gyorsan visszaér a helyére (a tulajdonos döntése, 2026-12-08).
//   - Korábban (ELO 2, 2026-12-07 – 12-08): klasszikus ELO beszoktató K-val (40 → 16), bizonyossággal és
//     győzelmi sorozat bónusszal; előtte (2026-12-05 – 12-07) rangfüggő szorzó; előtte sima ELO, K = 16.
// - Rang és rangvédelem (arenaTiers.js): a megszerzett rang (rank_tier) csak akkor esik vissza, ha az ELO 25 ponttal a rang
//   határa alá kerül; minden pontot érő párbajnál frissül, és a játékos adataival megy ki (tier).
// - A párbajnaplóban a „rated” mező: 0 = nem számított; 1 és 2 a régi, sima ELO (2: fejlövés-bónusszal), 3 és 4 a rangszorzós
//   (2026-12-05 – 12-07; a valódi nyeremény és veszteség az elo_change-ből és a két ELO-ból számolható); 5 és 6 az ELO 2,
//   7 és 8 az ELO 3 (6 és 8: fejlövés-bónusszal): itt az elo_change a győztes teljes nyereménye, a loser_change a vesztes
//   valódi vesztesége (duelDelta). ELO 4 (2026-12-15): 20 + a bónuszok összege, illetve a távoli (≥ 85% esélyű) párbajnál
//   30 + a bónuszok összege; itt az elo_change és a loser_change tized pontokban (76 = 7,6).
// - ELO 4 (2026-12-15, a profik panasza: „ha egy kezdőt legyőz, gyakran egyáltalán nem kap pontot”): a pontok tizedesre
//   pontosak (arenaSkill.duelPoints), a látható ELO (elo) az egész rész, a tört rész az elo_frac oszlopban gyűlik; a
//   85%-os esélytől sem marad el a párbaj (eddig 'gap': nem számított), csak a győzelmi sorozatba nem számít.
// - A játékszerver pluginja a friss párbajokat (ki mennyit kapott) a memóriában tartott hírfolyamból kéri le
//   (getDuelFeed, /cs2-api/<kulcs>/duels), és kiírja a játékosoknak a chatbe.
// - Párkorlát: ARENA_ELO_PAIR_DAILY_LIMIT > 0 esetén ugyanaz a pár 24 órán belül legfeljebb ennyi párbajért kap pontot (a
//   többi is bekerül a naplóba és a győzelmek közé, csak pont nem jár érte). Alapból 0 = nincs korlát, minden párbaj
//   számít (a tulajdonos döntése, 2026-11-08: „minden párbaj számítson”; korábban alapból 10 volt).
// - A toplistán csak az szerepel, akinek legalább ARENA_TOPLIST_MIN_DUELS (alap 1) párbaja van.
// - A párbajnaplóból (arena_duels) a bot naponta törli az ARENA_DUEL_RETENTION_DAYS (alap 90) napnál régebbi sorokat
//   (a tulajdonos döntése); az összesített pont, győzelem és vereség az arena_players táblában megmarad. 0 = nincs törlés.
// - A játékost a Steam-azonosítója azonosítja; ha egy tag a /párosítás paranccsal összekötötte a Steam-fiókját, a toplistán
//   a Discord-nevével jelenik meg (user_steam_links).
// - Szezonok (a tulajdonos döntése, 2026-11-13: a december 1-jei nyitáskor új szezon, a tesztidőszak archiválva):
//   ARENA_SEASON (alap 1) és ARENA_SEASON_START (alap 2026-12-01 0:00, magyar idő). A kezdéskor egyszer (ensureSeason):
//   adatbázis-mentés, a mostani állás a lezárt szezon végeredménye lesz (arena_season_results, helyezéssel), utána
//   mindenki 0 ELO-ról és 0–0-ról indul (a név és a Steam-összekötés marad). A párbajnapló nem törlődik; a profil
//   ELO-görbéje és a legutóbbi párbajok a szezon kezdetétől számítanak. Az 1. szezon előtti neve „Tesztszezon”.
const { initDatabase, withTransaction, isDatabaseUnavailableError } = require('../database');
const { protectedTierIndex, naturalTierIndex } = require('./arenaTiers');
const arenaSkill = require('./arenaSkill');
const { isMilestone } = require('./arenaStreaks');
const { ANONYMOUS_ID } = require('./arenaAnonymous');

const START_ELO = 0;
// A győzelmi sorozat lekérdezésének felső korlátja (ennél hosszabb sorozatot ennyinek lát; a gyakorlatban elérhetetlen).
const MAX_STREAK_COUNTED = 1000;
// A 0-s kezdésre való egyszeri átállás jelzője (app_state), szerverenként: lásd ensureZeroBase.
const ZERO_BASE_KEY = 'arena_zero_base';
// A kézi nullázás ideje (app_state), szerverenként: lásd resetAllRatings.
const MANUAL_RESET_KEY = 'arena_manual_reset';
const DAY_MS = 24 * 60 * 60 * 1000;
// 0 = nincs párkorlát (minden párbaj számít).
const DEFAULT_PAIR_DAILY_LIMIT = 0;
// A toplistára kerülés feltétele: 1 párbaj (a tulajdonos, 2026-12-05, a nyitáskor: a „10 párbaj után kerülsz fel” már nem
// igaz, nincs minimum). Az ARENA_TOPLIST_MIN_DUELS felülírhatja.
const DEFAULT_MIN_DUELS = 1;
const MAX_NAME_LENGTH = 64;
const DEFAULT_RETENTION_DAYS = 90;
const { HEADSHOT_BONUS } = arenaSkill;
// A „rated” mező értékei a párbajnaplóban. 3 és 4: a rangszorzóval számolt párbaj (2026-12-05 óta; lásd scaledDelta), a
// 4 fejlövés-bónusszal. Az elo_change mindig az alap (szorzó nélküli) pontváltozás.
const RATED_NO = 0;
const RATED_YES = 1;
const RATED_HEADSHOT_BONUS = 2;
const RATED_SCALED = 3;
const RATED_SCALED_HEADSHOT_BONUS = 4;
// ELO 2 (2026-12-07 – 12-08): az elo_change a győztes teljes nyereménye, a loser_change a vesztes vesztesége; a 6
// fejlövés-bónusszal. ELO 3 (2026-12-08 óta, arenaSkill.js): ugyanígy, a 8 fejlövés-bónusszal.
const RATED_V2 = 5;
const RATED_V2_HEADSHOT_BONUS = 6;
const RATED_V3 = 7;
const RATED_V3_HEADSHOT_BONUS = 8;
// ELO 3 a stílusbónuszokkal (2026-12-09; késes ölés, noscope, tiszta győzelem, fejlövés): 10 + a bónuszok összege (2–9).
// Az 1 pontos bónusz továbbra is a 8 (a fejlövés vagy a tiszta győzelem; a pontok szempontjából mindegy, melyik).
const RATED_V3_BONUS_BASE = 10;
// ELO 4 (2026-12-15): 20 + a bónuszok összege (0–7), a távoli (≥ 85% esélyű) párbajnál 30 + a bónuszok összege; az
// elo_change és a loser_change tized pontokban.
const RATED_V4_BASE = 20;
const RATED_V4_FAR_BASE = 30;
const RATED_V4_END = 40;
const POINT_TENTHS = 10;
const isRatedV4 = (rated) => rated >= RATED_V4_BASE && rated < RATED_V4_END;
const isFarRated = (rated) => rated >= RATED_V4_FAR_BASE && rated < RATED_V4_END;
// A naplósor bónusza a rated mezőből (a győzelem pontja e nélkül számít a sorozatba).
function bonusOfRated(rated) {
  if (isFarRated(rated)) return rated - RATED_V4_FAR_BASE;
  if (isRatedV4(rated)) return rated - RATED_V4_BASE;
  if (rated > RATED_V3_BONUS_BASE) return rated - RATED_V3_BONUS_BASE;
  return rated === RATED_V2_HEADSHOT_BONUS || rated === RATED_V3_HEADSHOT_BONUS ? HEADSHOT_BONUS : 0;
}
// Ugyanez SQL-ben (a sorozat lekérdezéséhez).
const BONUS_OF_RATED_SQL = `CASE WHEN rated >= ${RATED_V4_FAR_BASE} AND rated < ${RATED_V4_END} THEN rated - ${RATED_V4_FAR_BASE}
  WHEN rated >= ${RATED_V4_BASE} AND rated < ${RATED_V4_FAR_BASE} THEN rated - ${RATED_V4_BASE}
  WHEN rated > ${RATED_V3_BONUS_BASE} THEN rated - ${RATED_V3_BONUS_BASE}
  WHEN rated IN (${RATED_V2_HEADSHOT_BONUS}, ${RATED_V3_HEADSHOT_BONUS}) THEN ${HEADSHOT_BONUS} ELSE 0 END`;
// A győzelmi sorozat SQL-feltételei (winStreak): a távoli ELO 4-sor sem vereségként, sem győzelemként nem számít; az ELO
// 4-es győzelem mindig pontot hozó (85% alatt legalább +1), a régebbi sor akkor, ha a bónusz nélkül legalább 1 pontot ért.
const FAR_SQL = `(rated >= ${RATED_V4_FAR_BASE} AND rated < ${RATED_V4_END})`;
const STREAK_WIN_SQL = `((rated >= ${RATED_V4_BASE} AND rated < ${RATED_V4_FAR_BASE})
  OR (rated < ${RATED_V4_BASE} AND elo_change - ${BONUS_OF_RATED_SQL} >= 1))`;

// Rangfüggő szorzó (2026-12-05 – 12-07, csak a 3-as és 4-es naplósorok visszaszámolásához; az ELO 2-ben már nincs, mert a
// győztes többet kapott, mint amennyit a vesztes veszített, és ez a sok párbajt játszókat emelte a jobbak fölé):
// Silverben a győzelem másfélszeres, a vereség fele; Gold Novában 1,25-ös és 0,75-ös; Master Guardiantól a sima ELO.
const RANK_SCALE = [
  { upTo: 5, win: 1.5, loss: 0.5 }, // Silver I – Silver Elite Master
  { upTo: 9, win: 1.25, loss: 0.75 }, // Gold Nova I – Gold Nova Master
];

function rankScale(elo) {
  const tier = naturalTierIndex(elo);
  return RANK_SCALE.find((band) => tier <= band.upTo) ?? { win: 1, loss: 1 };
}

// A győztes nyereménye és a vesztes vesztesége az alap pontváltozásból (base), a kettejük párbaj előtti ELO-ja szerint.
// A vesztes 0 alá nem mehet (ilyenkor kevesebbet veszít). Legalább 1 pont, ha az alap is legalább 1.
function scaledDelta(base, winnerElo, loserElo) {
  if (!(base > 0)) return { gain: 0, loss: 0 };
  const gain = Math.max(1, Math.round(base * rankScale(winnerElo).win));
  const loss = Math.max(1, Math.round(base * rankScale(loserElo).loss));
  return { gain, loss: Math.min(loss, Math.max(0, toInt(loserElo))) };
}

// Egy naplózott párbaj pontjai: { gain, loss, bonus }; a győztes nyereménye gain + bonus (bonus: a fejlövésé).
// A régi, 1-es és 2-es sorok szorzó nélkül, a 3-as és 4-es a rangszorzóval, az 5–8 (ELO 2 és 3) a tárolt értékekből.
function duelDelta(row) {
  const rated = toInt(row.rated);
  if (isRatedV4(rated)) {
    // Tized pontokban tárolva (ELO 4); a győzelem a bónusz nélkül.
    const bonus = bonusOfRated(rated);
    const total = toInt(row.eloChange) / POINT_TENTHS;
    const loss = row.loserChange == null ? 0 : toInt(row.loserChange) / POINT_TENTHS;
    return { gain: arenaSkill.roundPoints(Math.max(0, total - bonus)), loss, bonus };
  }
  if (rated >= RATED_V2) {
    const bonus = bonusOfRated(rated);
    const total = toInt(row.eloChange);
    return { gain: Math.max(0, total - bonus), loss: row.loserChange == null ? 0 : toInt(row.loserChange), bonus };
  }
  const base = rated >= RATED_YES ? toInt(row.eloChange) : 0;
  const bonus = rated === RATED_HEADSHOT_BONUS || rated === RATED_SCALED_HEADSHOT_BONUS ? HEADSHOT_BONUS : 0;
  if (rated >= RATED_SCALED) {
    const { gain, loss } = scaledDelta(base, toInt(row.winnerElo), toInt(row.loserElo));
    return { gain, loss, bonus };
  }
  return { gain: base, loss: lossOf(row), bonus };
}
// A plugin hírfolyama: az utolsó ennyi párbaj, legfeljebb ennyi ideig (a plugin pár másodpercenként kérdez).
const FEED_MAX_ITEMS = 200;
const FEED_MAX_AGE_MS = 10 * 60_000;
// A napi párlimithez legalább az utolsó 24 óra kell, ezért ennél rövidebbre nem állítható.
const MIN_RETENTION_DAYS = 2;
const PRUNE_FIRST_DELAY_MS = 10 * 60_000;
const PRUNE_INTERVAL_MS = DAY_MS;
// Szezonok: alapból az 1. szezon 2026. december 1-jén 0:00-kor (magyar idő) indul; előtte a „Tesztszezon” fut.
const DEFAULT_SEASON = 1;
const DEFAULT_SEASON_START = '2026-12-01T00:00:00+01:00';
const TEST_SEASON = Object.freeze({ key: 'teszt', label: 'Tesztszezon' });
const SEASON_CHECK_MS = 60_000;
// Ennyi játékos adatát kéri le egyszerre (getPlayers).
const PLAYERS_AT_ONCE = 4;

function seasonOf(number) {
  return { key: String(number), label: `${number}. szezon` };
}

// Az n. szezon előtti szezon (az 1. előtt a tesztidőszak).
function previousSeason(number) {
  return number <= 1 ? { ...TEST_SEASON } : seasonOf(number - 1);
}

// '' → az alapdátum; 'off' / '0' → nincs szezonváltás; különben ISO-dátum (vagy ezredmásodperc).
function parseSeasonStart(value) {
  const text = String(value ?? '').trim();
  if (['off', '0', 'false', 'nem'].includes(text.toLowerCase())) return null;
  const parsed = /^\d{12,}$/.test(text) ? Number(text) : Date.parse(text || DEFAULT_SEASON_START);
  return Number.isFinite(parsed) ? parsed : Date.parse(DEFAULT_SEASON_START);
}

// '' / érvénytelen → 90; 0 → nincs törlés; 1 → 2 (a minimum).
function parseRetentionDays(value) {
  const text = String(value ?? '').trim();
  if (!text) return DEFAULT_RETENTION_DAYS;
  const number = Number.parseInt(text, 10);
  if (!Number.isFinite(number) || number < 0) return DEFAULT_RETENTION_DAYS;
  if (number === 0) return 0;
  return Math.max(MIN_RETENTION_DAYS, number);
}

// A látható ELO tört része (elo_frac; ELO 4): 0 és 1 közötti, üres vagy hibás érték esetén 0.
function fracOf(value) {
  const number = Number(value);
  return value != null && Number.isFinite(number) && number > 0 && number < 1 ? number : 0;
}

// A tört résszel számolt ELO szétbontva: az egész (látható) rész és a tört rész, 0,1-re kerekítve (lebegőpontos hiba nélkül).
function splitElo(exact) {
  const tenths = Math.max(0, Math.round(Number(exact) * POINT_TENTHS));
  const elo = Math.floor(tenths / POINT_TENTHS);
  const frac = (tenths - elo * POINT_TENTHS) / POINT_TENTHS;
  return { elo, frac: frac > 0 ? frac : null };
}

// A vesztes vesztesége egy naplózott párbajban: a pontváltozás, de legfeljebb annyi, amennyije volt (0 alá nem mehet).
function lossOf(row) {
  const change = toInt(row.eloChange);
  return row.loserElo == null ? change : Math.min(change, Math.max(0, toInt(row.loserElo)));
}

function positiveInt(value, fallback) {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

// 0 is érvényes (a párkorlátnál: nincs korlát).
function nonNegativeInt(value, fallback) {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function cleanStoredName(name) {
  const text = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return text ? text.slice(0, MAX_NAME_LENGTH) : null;
}

function toInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

function mapPlayer(row) {
  if (!row) return null;
  const wins = toInt(row.wins);
  const losses = toInt(row.losses);
  return {
    steamId64: String(row.steamId64),
    name: row.name ?? null,
    elo: toInt(row.elo),
    bestElo: toInt(row.bestElo),
    wins,
    losses,
    duels: wins + losses,
    winRate: wins + losses > 0 ? wins / (wins + losses) : 0,
    lastDuelAt: toInt(row.lastDuelAt),
    discordId: row.discordId ? String(row.discordId) : null,
    // A megszerzett (védett) rang indexe, 0 = Silver I … 17 = Global Elite; ha még nincs eltárolva, az ELO-ból.
    tier: storedTier(row.rankTier, toInt(row.elo)),
    // A párosítás értéke (ELO 3): a rejtett tudásérték egészre kerekítve (ha még nincs: a mostani ELO-ból).
    matchRating: arenaSkill.matchRating({
      elo: row.elo, duels: wins + losses, lastDuelAt: row.lastDuelAt, skill: row.skill, skillRd: row.skillRd,
      skillVol: row.skillVol, skillAt: row.skillAt,
    }),
  };
}

function storedTier(value, elo) {
  const stored = value == null ? -1 : toInt(value);
  return protectedTierIndex(elo, stored);
}

const PLAYER_COLUMNS = `
  p.steam_id64 AS steamId64, p.name AS name, p.elo AS elo, p.best_elo AS bestElo, p.wins AS wins, p.losses AS losses,
  p.last_duel_at AS lastDuelAt, p.rank_tier AS rankTier, l.discord_id AS discordId, p.skill AS skill, p.skill_rd AS skillRd,
  p.skill_vol AS skillVol, p.skill_at AS skillAt
`;

class ArenaRatings {
  constructor({ guildId, pairDailyLimit, minDuels, retentionDays, now, season, seasonStart, backup, streakRewards } = {}) {
    this.guildId = guildId ?? null;
    // A sorozat mérföldköveinek kreditje (arenaStreaks.ArenaStreakRewards); nélküle csak a kihirdetés van.
    this.streakRewards = streakRewards ?? null;
    this.pairDailyLimit = nonNegativeInt(pairDailyLimit, DEFAULT_PAIR_DAILY_LIMIT);
    this.minDuels = positiveInt(minDuels, DEFAULT_MIN_DUELS);
    this.retentionDays = parseRetentionDays(retentionDays);
    this.pruneTimer = null;
    this.pruneFirstTimer = null;
    // A hírfolyam a memóriában: a bot újraindulásakor új „boot” azonosító, így a plugin tudja, hogy elölről számol.
    this.feed = [];
    this.feedSeq = 0;
    this.feedBoot = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.now = now ?? (() => Date.now());
    // Szezon: a sorszám, a kezdete (ezredmásodperc, vagy null: nincs váltás), és a váltás előtti mentés (async függvény).
    // Kezdet nélkül (undefined, pl. a próbákban) nincs szezonváltás; a bot (index.js) mindig átadja (üresen az
    // alapdátummal), így a próbák viselkedése a naptártól független.
    this.season = positiveInt(season, DEFAULT_SEASON);
    this.seasonStart = seasonStart === undefined ? null : parseSeasonStart(seasonStart);
    this.backup = typeof backup === 'function' ? backup : null;
    // A kézi nullázás ideje (resetAllRatings, loadManualReset); 0 = nem volt.
    this.manualResetAt = 0;
    this.seasonReady = false;
    this.seasonSwitching = null;
    this.zeroBaseReady = false;
    this.zeroBasing = null;
    this.seasonTimer = null;
    // Akik minden rögzített párbajról tudni akarnak (pl. a /kihívás sorozatai); a rögzítést nem várakoztatják meg.
    this.duelListeners = new Set();
  }

  onDuelRecorded(listener) {
    this.duelListeners.add(listener);
    return () => this.duelListeners.delete(listener);
  }

  notifyDuel(duel) {
    for (const listener of this.duelListeners) {
      Promise.resolve()
        .then(() => listener(duel))
        .catch((error) => console.error(`1v1: egy párbaj-figyelő hibával állt le (${error.message}).`));
    }
  }

  // --- Szezonok ----------------------------------------------------------------------------------------------------

  // A futó szezon: a kezdete után az n. szezon, előtte az azelőtti (az 1. előtt a „Tesztszezon”).
  currentSeason(now = this.now()) {
    if (this.seasonStart !== null && now >= this.seasonStart) {
      return { ...seasonOf(this.season), startedAt: this.seasonStart };
    }
    return { ...previousSeason(this.season), startedAt: null };
  }

  // A következő szezon és a kezdete, amíg még nem indult el (a weboldal visszaszámlálásához); utána és ha nincs
  // szezonváltás (ARENA_SEASON_START=off), null.
  nextSeason(now = this.now()) {
    if (this.seasonStart === null || now >= this.seasonStart) return null;
    return { ...seasonOf(this.season), startsAt: this.seasonStart };
  }

  // A futó szezon kezdete (a párbajnapló szűréséhez); a váltás előtt 0 (minden párbaj).
  // A kézi nullázás (resetAllRatings) után annak az ideje: a profil ELO-görbéje és legutóbbi párbajai attól számítanak.
  seasonSince(now = this.now()) {
    const season = this.seasonStart !== null && now >= this.seasonStart ? this.seasonStart : 0;
    return Math.max(season, this.manualResetAt ?? 0);
  }

  // A kézi nullázás ideje az adatbázisból (induláskor egyszer; a nullázás maga is beállítja).
  async loadManualReset() {
    if (!this.guildId) return 0;
    const db = await initDatabase();
    const row = await db.get('SELECT state_json AS json FROM app_state WHERE state_key = ?', `${MANUAL_RESET_KEY}:${this.guildId}`);
    let at = 0;
    try {
      at = toInt(JSON.parse(row?.json ?? '{}')?.at);
    } catch {
      at = 0;
    }
    this.manualResetAt = Math.max(this.manualResetAt ?? 0, at);
    return this.manualResetAt;
  }

  // Hány játékost érintene a nullázás (az /admin arena elo-nullazas megerősítő kártyájához).
  async resetPreview() {
    if (!this.guildId) return { players: 0, ranked: 0, topElo: 0 };
    const db = await initDatabase();
    const row = await db.get(
      `SELECT COUNT(*) AS players, SUM(CASE WHEN wins + losses >= ? THEN 1 ELSE 0 END) AS ranked, MAX(elo) AS topElo
       FROM arena_players WHERE guild_id = ?`,
      this.minDuels, this.guildId,
    );
    return { players: toInt(row?.players), ranked: toInt(row?.ranked), topElo: toInt(row?.topElo) };
  }

  // Mindenki ELO-jának nullázása, archív nélkül (a tulajdonos kérése, 2026-12-05, a nyilvános nyitás és a decemberi
  // verseny előtt: „mindenkinek nullázd le az ELO-ját, aki jelenleg megtalálható a toplistán”; archív nélkül). Előtte
  // adatbázis-mentés; utána egy tranzakcióban mindenki 0 ELO, 0 legjobb ELO, 0–0, rang nélkül (Silver I). A nevek, a
  // Steam-összekötések, a lezárt szezonok és a párbajnapló megmaradnak, de a profil ELO-görbéje és legutóbbi párbajai a
  // nullázástól számítanak (seasonSince). Csak az /admin arena elo-nullazas megerősítése után fut.
  async resetAllRatings({ reason = '1v1: ELO-nullázás', now = this.now() } = {}) {
    if (!this.guildId) throw new Error('Nincs beállítva a szerver (guildId).');
    let backup = 'nincs';
    if (this.backup) {
      try {
        await this.backup(reason);
        backup = 'kész';
      } catch (error) {
        backup = 'nem sikerült';
        console.warn(`1v1: a nullázás előtti mentés nem sikerült (${error.message}); a nullázás így is megtörténik.`);
      }
    }
    const guildId = this.guildId;
    const result = await withTransaction('1v1 ELO-nullázás', async () => {
      const db = await initDatabase();
      const before = await db.get(
        `SELECT COUNT(*) AS players, SUM(CASE WHEN wins + losses >= ? THEN 1 ELSE 0 END) AS ranked, MAX(elo) AS topElo
         FROM arena_players WHERE guild_id = ?`,
        this.minDuels, guildId,
      );
      await this.keepSkills(db, guildId);
      await db.run(
        'UPDATE arena_players SET elo = ?, elo_frac = NULL, best_elo = ?, wins = 0, losses = 0, rank_tier = -1 WHERE guild_id = ?',
        START_ELO, START_ELO, guildId,
      );
      const key = `${MANUAL_RESET_KEY}:${guildId}`;
      const json = JSON.stringify({ at: now, reason });
      const updated = await db.run('UPDATE app_state SET state_json = ?, updated_at = ? WHERE state_key = ?', json, now, key);
      if (!toInt(updated?.changes)) {
        await db.run('INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)', key, json, now);
      }
      return { players: toInt(before?.players), ranked: toInt(before?.ranked), topElo: toInt(before?.topElo) };
    });
    this.manualResetAt = now;
    console.log(`1v1: ELO-nullázás – ${result.players} játékos (ebből ${result.ranked} a toplistán) 0 ELO-ra és 0–0-ra állt.`);
    return { ...result, backup, at: now };
  }

  // Játékosok a nullázandó kiválasztásához (/admin aréna játékos-nullázás): ELO szerint csökkenő sorrendben, a Discord-
  // összekötéssel. A szűrést (név, Discord-név, SteamID) a hívó végzi, mert a Discord-név nincs az adatbázisban.
  async listPlayersForAdmin(limit = 300) {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT ${PLAYER_COLUMNS}
       FROM arena_players p LEFT JOIN user_steam_links l ON l.steam_id64 = p.steam_id64
       WHERE p.guild_id = ?
       ORDER BY p.elo DESC, p.wins DESC, p.steam_id64 ASC
       LIMIT ?`,
      this.guildId, Math.max(1, Math.min(1000, toInt(limit) || 300)),
    );
    return rows.map((row, index) => ({ position: index + 1, ...mapPlayer(row) }));
  }

  // Egy játékos nullázásának előnézete: a játékos (helyezéssel) és a futó szezonban (a kézi nullázás óta) pontot érő
  // párbajainak száma, amelyek a nullázással „nem számított” jelölést kapnak.
  async playerResetPreview(steamId64, now = this.now()) {
    const player = await this.getPlayer(steamId64);
    if (!player) return null;
    const db = await initDatabase();
    const row = await db.get(
      `SELECT COUNT(*) AS count FROM arena_duels
       WHERE guild_id = ? AND occurred_at >= ? AND rated >= 1 AND (winner_steam_id64 = ? OR loser_steam_id64 = ?)`,
      this.guildId, this.seasonSince(now), player.steamId64, player.steamId64,
    );
    return { player, ratedDuels: toInt(row?.count) };
  }

  // Egy játékos nullázása (a tulajdonos kérése, 2026-12-21: „nullázd le az elo-ját mindenhol, mert csalással szerzett
  // annyi elo-t”). Előtte adatbázis-mentés; utána egy tranzakcióban:
  // - a játékos 0 ELO, 0 legjobb ELO, 0–0, Silver I, és a rejtett tudásértéke is újraindul (különben a látható ELO a
  //   felzárkózással gyorsan visszakúszna a csalással felhúzott tudásértékhez);
  // - a futó szezonban (a kézi nullázás óta) vívott, pontot érő párbajai „nem számított”-ra állnak (rated = 0): így a
  //   weboldal heti toplistájáról, a profil ELO-görbéjéből és a szezon győzelmei közül is eltűnik a csalással szerzett
  //   rész. Az ellenfelek ELO-ja nem változik (amit tőle nyertek vagy neki vesztettek, az marad).
  // A párbajnapló sorai megmaradnak (a győzelem és a vereség ténye, az egymás elleni mérleg).
  async resetPlayer(steamId64, { reason = '1v1: egy játékos ELO-jának nullázása', now = this.now() } = {}) {
    if (!this.guildId) throw new Error('Nincs beállítva a szerver (guildId).');
    const id = String(steamId64 ?? '');
    if (!/^\d{17}$/.test(id)) throw new Error('Érvénytelen SteamID64.');
    let backup = 'nincs';
    if (this.backup) {
      try {
        await this.backup(reason);
        backup = 'kész';
      } catch (error) {
        backup = 'nem sikerült';
        console.warn(`1v1: a játékosnullázás előtti mentés nem sikerült (${error.message}); a nullázás így is megtörténik.`);
      }
    }
    const guildId = this.guildId;
    const since = this.seasonSince(now);
    const result = await withTransaction('1v1 játékosnullázás', async () => {
      const db = await initDatabase();
      const before = await db.get(
        `SELECT name, elo, best_elo AS bestElo, wins, losses FROM arena_players WHERE guild_id = ? AND steam_id64 = ?`,
        guildId, id,
      );
      if (!before) return null;
      await db.run(
        `UPDATE arena_players SET elo = ?, elo_frac = NULL, best_elo = ?, wins = 0, losses = 0, rank_tier = -1,
           skill = NULL, skill_rd = NULL, skill_vol = NULL, skill_at = NULL
         WHERE guild_id = ? AND steam_id64 = ?`,
        START_ELO, START_ELO, guildId, id,
      );
      const voided = await db.run(
        `UPDATE arena_duels SET rated = ?
         WHERE guild_id = ? AND occurred_at >= ? AND rated >= 1 AND (winner_steam_id64 = ? OR loser_steam_id64 = ?)`,
        RATED_NO, guildId, since, id, id,
      );
      return {
        name: before.name ?? null,
        elo: toInt(before.elo),
        bestElo: toInt(before.bestElo),
        wins: toInt(before.wins),
        losses: toInt(before.losses),
        voidedDuels: toInt(voided?.changes),
      };
    });
    if (!result) return null;
    console.log(`1v1: játékosnullázás – ${id} (${result.name ?? 'névtelen'}): ${result.elo} ELO, ${result.wins}–${result.losses} → 0; `
      + `${result.voidedDuels} párbaj nem számítottra állítva (mentés: ${backup}).`);
    return { ...result, steamId64: id, backup, at: now };
  }

  // ELO 3: nullázás előtt (szezonváltás, kézi nullázás) a még tudásérték nélküli játékosoké a mostani ELO-jukból és
  // párbajaik számából (utána a párbajszám 0 lesz), majd mindenkié bizonytalanabb lesz (RD_AFTER_RESET), hogy a 0-ról
  // induló látható ELO gyorsan visszaérjen. A tudásérték megmarad (a tulajdonos döntése, 2026-12-08). A tranzakción belül.
  async keepSkills(db, guildId) {
    const rows = await db.all(
      `SELECT steam_id64 AS steamId64, elo, wins, losses, last_duel_at AS lastDuelAt FROM arena_players
       WHERE guild_id = ? AND skill IS NULL AND wins + losses > 0`,
      guildId,
    );
    for (const row of rows) {
      const start = arenaSkill.initialSkill({ elo: row.elo, duels: toInt(row.wins) + toInt(row.losses), lastDuelAt: row.lastDuelAt });
      // eslint-disable-next-line no-await-in-loop
      await db.run(
        'UPDATE arena_players SET skill = ?, skill_rd = ?, skill_vol = ?, skill_at = ? WHERE guild_id = ? AND steam_id64 = ?',
        start.skill, start.rd, start.vol, start.at, guildId, row.steamId64,
      );
    }
    await db.run(
      'UPDATE arena_players SET skill_rd = ? WHERE guild_id = ? AND skill IS NOT NULL AND (skill_rd IS NULL OR skill_rd < ?)',
      arenaSkill.RD_AFTER_RESET, guildId, arenaSkill.RD_AFTER_RESET,
    );
  }

  // Percenként megnézi, eljött-e a szezonváltás ideje (indításkor rögtön is).
  startSeasonWatch() {
    if (this.seasonTimer || !this.guildId || this.seasonStart === null) return;
    void this.loadManualReset().catch(() => {});
    const run = () => this.ensureSeason().then(() => this.ensureZeroBase()).catch((error) => {
      if (!isDatabaseUnavailableError(error)) console.warn(`1v1: a szezonváltás nem sikerült: ${error.message}`);
    });
    void run();
    this.seasonTimer = setInterval(() => void run(), SEASON_CHECK_MS);
    this.seasonTimer.unref?.();
  }

  stopSeasonWatch() {
    clearInterval(this.seasonTimer);
    this.seasonTimer = null;
  }

  // A szezonváltás, egyszer: ha eljött a kezdete, és még nincs meg a szezon sora. Előtte adatbázis-mentés (ha van), utána
  // egy tranzakcióban: a mostani állás az előző szezon végeredménye (helyezéssel, ahogy a toplistán volt), és mindenki
  // 0 ELO-ról, 0–0-ról indul. Újraindítás és többszöri hívás után sem fut le kétszer.
  async ensureSeason(now = this.now()) {
    if (!this.guildId || this.seasonStart === null || now < this.seasonStart || this.seasonReady) return { status: 'idle' };
    if (this.seasonSwitching) return this.seasonSwitching;
    const guildId = this.guildId;
    const current = seasonOf(this.season);
    const previous = previousSeason(this.season);
    const hasSeason = async (db) => Boolean(await db.get(
      'SELECT season_key FROM arena_seasons WHERE guild_id = ? AND season_key = ?', guildId, current.key,
    ));
    this.seasonSwitching = (async () => {
      if (await hasSeason(await initDatabase())) {
        this.seasonReady = true;
        return { status: 'already' };
      }
      if (this.backup) {
        try {
          await this.backup(`1v1 szezonváltás: ${previous.label} → ${current.label}`);
        } catch (error) {
          console.warn(`1v1: a szezonváltás előtti mentés nem sikerült (${error.message}); a váltás így is megtörténik.`);
        }
      }
      const result = await withTransaction('1v1 szezonváltás', async () => {
        const db = await initDatabase();
        if (await hasSeason(db)) return { status: 'already' };
        const rows = await db.all(
          `SELECT steam_id64 AS steamId64, name, elo, best_elo AS bestElo, wins, losses, first_seen_at AS firstSeenAt
           FROM arena_players WHERE guild_id = ?
           ORDER BY elo DESC, wins DESC, steam_id64 ASC`,
          guildId,
        );
        let rank = 0;
        let firstSeen = null;
        for (const row of rows) {
          const duels = toInt(row.wins) + toInt(row.losses);
          const finalRank = duels >= this.minDuels ? (rank += 1) : null;
          if (toInt(row.firstSeenAt) > 0) firstSeen = Math.min(firstSeen ?? Infinity, toInt(row.firstSeenAt));
          // eslint-disable-next-line no-await-in-loop
          await db.run(
            `INSERT OR IGNORE INTO arena_season_results
               (guild_id, season_key, steam_id64, name, elo, best_elo, wins, losses, final_rank)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            guildId, previous.key, String(row.steamId64), row.name ?? null, toInt(row.elo), toInt(row.bestElo),
            toInt(row.wins), toInt(row.losses), finalRank,
          );
        }
        await db.run(
          `INSERT OR IGNORE INTO arena_seasons (guild_id, season_key, label, started_at, ended_at) VALUES (?, ?, ?, ?, ?)`,
          guildId, previous.key, previous.label, Math.min(firstSeen ?? this.seasonStart, this.seasonStart), this.seasonStart,
        );
        await db.run(
          'UPDATE arena_seasons SET ended_at = ? WHERE guild_id = ? AND season_key = ? AND ended_at IS NULL',
          this.seasonStart, guildId, previous.key,
        );
        await this.keepSkills(db, guildId);
        await db.run(
          'UPDATE arena_players SET elo = ?, elo_frac = NULL, best_elo = ?, wins = 0, losses = 0, rank_tier = -1 WHERE guild_id = ?',
          START_ELO, START_ELO, guildId,
        );
        await db.run(
          'INSERT INTO arena_seasons (guild_id, season_key, label, started_at, ended_at) VALUES (?, ?, ?, ?, NULL)',
          guildId, current.key, current.label, this.seasonStart,
        );
        // A váltás már 0-ról indít: a 0-s kezdésre való átállás (ensureZeroBase) itt nem kell még egyszer.
        await db.run(
          'INSERT OR IGNORE INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
          `${ZERO_BASE_KEY}:${guildId}`, JSON.stringify({ at: now, season: current.key }), now,
        );
        return { status: 'switched', archived: rows.length, ranked: rank, from: previous.label, to: current.label };
      });
      this.seasonReady = true;
      if (result.status === 'switched') {
        console.log(`1v1: szezonváltás – ${result.from} lezárva (${result.archived} játékos, ebből ${result.ranked} a toplistán), indul a(z) ${result.to}.`);
      }
      return result;
    })().finally(() => {
      this.seasonSwitching = null;
    });
    return this.seasonSwitching;
  }

  // Egyszeri átállás a 0-s kezdésre (a tulajdonos döntése, 2026-12-01: „mindenkinek nullázd az ELO-ját, mindenki nulláról
  // induljon, Silver I-ről”): az 1. szezon 1000 ELO-val indult, ezért mindenki 0 ELO-ra és 0–0-ra áll (a név, a Steam-
  // összekötés és a lezárt szezonok eredménye marad). Előtte adatbázis-mentés. A szezon kezdete után, a szezonváltás
  // után fut; az app_state jelzője miatt újraindítás után sem fut le még egyszer. Szezonváltás nélkül (a próbákban) nem fut.
  async ensureZeroBase(now = this.now()) {
    // Csak a szezonváltás után (különben a lezáratlan szezon eredménye archiválás nélkül veszne el).
    if (!this.guildId || this.seasonStart === null || now < this.seasonStart || this.zeroBaseReady || !this.seasonReady) {
      return { status: 'idle' };
    }
    if (this.zeroBasing) return this.zeroBasing;
    const guildId = this.guildId;
    const key = `${ZERO_BASE_KEY}:${guildId}`;
    const done = async (db) => Boolean(await db.get('SELECT state_key FROM app_state WHERE state_key = ?', key));
    this.zeroBasing = (async () => {
      if (await done(await initDatabase())) {
        this.zeroBaseReady = true;
        return { status: 'already' };
      }
      if (this.backup) {
        try {
          await this.backup('1v1: átállás a 0-s ELO-kezdésre');
        } catch (error) {
          console.warn(`1v1: az átállás előtti mentés nem sikerült (${error.message}); az átállás így is megtörténik.`);
        }
      }
      const result = await withTransaction('1v1 0-s kezdés', async () => {
        const db = await initDatabase();
        if (await done(db)) return { status: 'already' };
        const count = await db.get('SELECT COUNT(*) AS count FROM arena_players WHERE guild_id = ?', guildId);
        await db.run(
          'UPDATE arena_players SET elo = ?, elo_frac = NULL, best_elo = ?, wins = 0, losses = 0, rank_tier = -1 WHERE guild_id = ?',
          START_ELO, START_ELO, guildId,
        );
        await db.run(
          'INSERT OR IGNORE INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
          key, JSON.stringify({ at: now }), now,
        );
        return { status: 'reset', players: toInt(count?.count) };
      });
      this.zeroBaseReady = true;
      if (result.status === 'reset') console.log(`1v1: átállás a 0-s kezdésre – ${result.players} játékos 0 ELO-ra és 0–0-ra állt.`);
      return result;
    })().finally(() => {
      this.zeroBasing = null;
    });
    return this.zeroBasing;
  }

  // Egy játékos lezárt szezonjai (a legutóbbi elöl): [{ key, label, elo, bestElo, wins, losses, duels, rank, total }].
  // A total az adott szezon toplistájának létszáma.
  async getSeasonResults(steamId64) {
    if (!this.guildId || !steamId64) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT r.season_key AS seasonKey, s.label AS label, s.started_at AS startedAt, s.ended_at AS endedAt,
              r.elo AS elo, r.best_elo AS bestElo, r.wins AS wins, r.losses AS losses, r.final_rank AS finalRank,
              (SELECT COUNT(*) FROM arena_season_results t
               WHERE t.guild_id = r.guild_id AND t.season_key = r.season_key AND t.final_rank IS NOT NULL) AS total
       FROM arena_season_results r
       JOIN arena_seasons s ON s.guild_id = r.guild_id AND s.season_key = r.season_key
       WHERE r.guild_id = ? AND r.steam_id64 = ?
       ORDER BY s.started_at DESC`,
      this.guildId, String(steamId64),
    );
    return rows.map((row) => ({
      key: String(row.seasonKey),
      label: String(row.label),
      startedAt: toInt(row.startedAt),
      endedAt: row.endedAt === null || row.endedAt === undefined ? null : toInt(row.endedAt),
      elo: toInt(row.elo),
      bestElo: toInt(row.bestElo),
      wins: toInt(row.wins),
      losses: toInt(row.losses),
      duels: toInt(row.wins) + toInt(row.losses),
      rank: row.finalRank === null || row.finalRank === undefined ? null : toInt(row.finalRank),
      total: toInt(row.total),
    }));
  }

  // Akik egy lezárt szezon toplistáján szerepeltek, de a mostanin (még) nem: a profiljuk ezért megmarad a weboldalon
  // (a mostani adataikkal, helyezés nélkül, és a lezárt szezonjukkal). A toplista sorrendjében, helyezés nélkül.
  async getArchivedOnlyPlayers() {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT p.steam_id64 AS steamId64, p.name AS name, p.elo AS elo, p.best_elo AS bestElo, p.wins AS wins,
              p.losses AS losses, p.last_duel_at AS lastDuelAt, p.rank_tier AS rankTier,
              (SELECT l.discord_id FROM user_steam_links l WHERE l.steam_id64 = p.steam_id64
               ORDER BY l.updated_at DESC LIMIT 1) AS discordId
       FROM arena_players p
       WHERE p.guild_id = ? AND p.wins + p.losses < ?
         AND EXISTS (SELECT 1 FROM arena_season_results r
                     WHERE r.guild_id = p.guild_id AND r.steam_id64 = p.steam_id64 AND r.final_rank IS NOT NULL)
       ORDER BY p.elo DESC, p.wins DESC, p.steam_id64 ASC`,
      this.guildId, this.minDuels,
    );
    return rows.map((row) => ({ rank: null, ...mapPlayer(row) }));
  }

  // A régi párbajok törlése: indulás után 10 perccel, utána naponta.
  startRetention() {
    if (this.pruneTimer || this.pruneFirstTimer || !this.guildId || !this.retentionDays) return;
    const run = () => this.pruneOldDuels().catch((error) => {
      if (!isDatabaseUnavailableError(error)) {
        console.warn(`1v1: a régi párbajok törlése nem sikerült: ${error.message}`);
      }
    });
    this.pruneFirstTimer = setTimeout(() => {
      this.pruneFirstTimer = null;
      void run();
      this.pruneTimer = setInterval(() => void run(), PRUNE_INTERVAL_MS);
      this.pruneTimer.unref?.();
    }, PRUNE_FIRST_DELAY_MS);
    this.pruneFirstTimer.unref?.();
  }

  stopRetention() {
    clearTimeout(this.pruneFirstTimer);
    clearInterval(this.pruneTimer);
    this.pruneFirstTimer = null;
    this.pruneTimer = null;
  }

  // A megőrzési időnél régebbi párbajok törlése a naplóból. A visszatérési érték a törölt sorok száma.
  async pruneOldDuels(now = Date.now()) {
    if (!this.guildId || !this.retentionDays) return 0;
    const db = await initDatabase();
    const result = await db.run(
      'DELETE FROM arena_duels WHERE guild_id = ? AND occurred_at < ?',
      this.guildId, now - this.retentionDays * DAY_MS,
    );
    const removed = toInt(result?.changes);
    if (removed > 0) {
      console.log(`1v1: ${removed} régi párbaj törölve a naplóból (${this.retentionDays} napnál régebbiek).`);
    }
    return removed;
  }

  // Egy megnyert párbaj rögzítése. Ugyanazzal az eventKey-jel másodszor nem számol (status: 'duplicate').
  // headshotBonus: false, ha a fejlövés-bónusz nem jár (a „csak fejlövés” körben minden győzelem fejlövés; a tulajdonos
  // döntése, 2026-11-10: ott ne járjon a +1).
  // afk: igaz, ha a vesztes a párbajban meg sem mozdult, és az előzőben sem (a plugin jelzi, arenaLog.js): a párbaj bekerül
  // a naplóba, de nem számít (sem pont, sem győzelem vagy vereség; ELO 2, 2026-12-07).
  async recordDuel({ winner, loser, weapon = null, headshot = false, headshotBonus = true, style = null, afk = false, occurredAt = Date.now(), eventKey }) {
    if (!this.guildId) throw new Error('1v1 ELO: hiányzik a GUILD_ID.');
    if (!winner?.steamId64 || !loser?.steamId64 || winner.steamId64 === loser.steamId64) {
      throw new Error('1v1 ELO: érvénytelen párbaj.');
    }
    if (!eventKey) throw new Error('1v1 ELO: hiányzik az esemény azonosítója.');
    const guildId = this.guildId;
    // Ha épp most jött el a szezonváltás (a percenkénti ellenőrzés előtt), előbb az fut le, hogy a párbaj már az új
    // szezonba számítson.
    try {
      await this.ensureSeason();
      await this.ensureZeroBase();
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) console.warn(`1v1: a szezonváltás nem sikerült: ${error.message}`);
    }
    return withTransaction('1v1 párbaj', async () => {
      const db = await initDatabase();
      const seen = await db.get('SELECT id FROM arena_duels WHERE guild_id = ? AND event_key = ?', guildId, eventKey);
      if (seen) return { status: 'duplicate' };

      for (const player of [winner, loser]) {
        // eslint-disable-next-line no-await-in-loop
        await db.run(
          `INSERT OR IGNORE INTO arena_players (guild_id, steam_id64, name, elo, best_elo, wins, losses, first_seen_at, last_duel_at)
           VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          guildId, player.steamId64, cleanStoredName(player.name), START_ELO, START_ELO, occurredAt, occurredAt,
        );
      }
      const load = (steamId64) => db.get(
        `SELECT elo, best_elo AS bestElo, wins, losses, rank_tier AS rankTier, last_duel_at AS lastDuelAt, skill,
           skill_rd AS skillRd, skill_vol AS skillVol, skill_at AS skillAt, elo_frac AS eloFrac
         FROM arena_players WHERE guild_id = ? AND steam_id64 = ?`,
        guildId, steamId64,
      );
      const [winnerRow, loserRow] = [await load(winner.steamId64), await load(loser.steamId64)];
      const winnerElo = toInt(winnerRow?.elo ?? START_ELO);
      const loserElo = toInt(loserRow?.elo ?? START_ELO);
      // A látható ELO a tört résszel (ELO 4): elo + elo_frac (üres vagy hibás tört rész: 0).
      const winnerExact = winnerElo + fracOf(winnerRow?.eloFrac);
      const loserExact = loserElo + fracOf(loserRow?.eloFrac);

      const winnerTierBefore = storedTier(winnerRow?.rankTier, winnerElo);
      const loserTierBefore = storedTier(loserRow?.rankTier, loserElo);
      // A párbaj sora a naplóban; az azonosítója (duelId) a hírfolyamba is bekerül: a plugin ebből tudja, hogy az egymás
      // elleni mérleg (getHeadToHead, upTo) már számolta-e (Arena/HeadToHead.cs).
      let duelId = null;
      const insertDuel = async (eloChangeValue, loserChange, ratedValue) => {
        const inserted = await db.run(
          `INSERT INTO arena_duels (guild_id, event_key, winner_steam_id64, loser_steam_id64, winner_elo, loser_elo, elo_change,
             rated, weapon, headshot, occurred_at, loser_change)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          guildId, eventKey, winner.steamId64, loser.steamId64, winnerElo, loserElo, eloChangeValue,
          ratedValue, weapon ? String(weapon).slice(0, 32) : null, headshot ? 1 : 0, occurredAt, loserChange,
        );
        const id = Number(inserted?.lastID);
        duelId = Number.isFinite(id) && id > 0 ? id : null;
        return inserted;
      };

      // AFK-vesztes: csak a napló (a párbaj nem számít: sem pont, sem győzelem vagy vereség).
      if (afk) {
        await insertDuel(0, 0, RATED_NO);
        return {
          status: 'recorded',
          duelId,
          rated: false,
          afk: true,
          change: 0,
          loss: 0,
          base: 0,
          bonus: 0,
          streakBonus: 0,
          headshot: Boolean(headshot),
          pairCount: 0,
          winnerElo,
          loserElo,
          winnerTier: winnerTierBefore,
          winnerTierBefore,
          loserTier: loserTierBefore,
        };
      }

      // A pár korábbi párbajai a szezon (vagy a kézi nullázás) óta: 24 órán belül a párkorlát (ARENA_ELO_PAIR_DAILY_LIMIT,
      // alapból nincs) a számítottakat; a farmolás elleni szabály (arenaSkill.pairUnrated) 24 órán és 7 napon belül mindet
      // és a számítottakat, és hogy ezekből mennyit nyert a mostani győztes; a felzárkózás (arenaSkill.PULL_PAIR_DUELS) a számítottakat 60
      // napon belül.
      const since = this.seasonSince(occurredAt) - 1;
      const dayFrom = Math.max(occurredAt - arenaSkill.ONE_SIDED_WINDOW_MS, since);
      const weekFrom = Math.max(occurredAt - arenaSkill.ONE_SIDED_LONG_WINDOW_MS, since);
      const pullFrom = Math.max(occurredAt - arenaSkill.PULL_PAIR_WINDOW_MS, since);
      const pair = await db.get(
        `SELECT SUM(CASE WHEN occurred_at > ? THEN 1 ELSE 0 END) AS count,
           SUM(CASE WHEN occurred_at > ? AND rated >= 1 THEN 1 ELSE 0 END) AS rated,
           SUM(CASE WHEN occurred_at > ? AND winner_steam_id64 = ? THEN 1 ELSE 0 END) AS wins,
           SUM(CASE WHEN occurred_at > ? AND winner_steam_id64 = ? AND rated >= 1 THEN 1 ELSE 0 END) AS ratedWins,
           SUM(CASE WHEN occurred_at > ? THEN 1 ELSE 0 END) AS weekCount,
           SUM(CASE WHEN occurred_at > ? AND rated >= 1 THEN 1 ELSE 0 END) AS weekRated,
           SUM(CASE WHEN occurred_at > ? AND winner_steam_id64 = ? THEN 1 ELSE 0 END) AS weekWins,
           SUM(CASE WHEN occurred_at > ? AND winner_steam_id64 = ? AND rated >= 1 THEN 1 ELSE 0 END) AS weekRatedWins,
           SUM(CASE WHEN rated >= 1 THEN 1 ELSE 0 END) AS pullRated
         FROM arena_duels
         WHERE guild_id = ? AND occurred_at > ?
           AND ((winner_steam_id64 = ? AND loser_steam_id64 = ?) OR (winner_steam_id64 = ? AND loser_steam_id64 = ?))`,
        dayFrom, dayFrom, dayFrom, winner.steamId64, dayFrom, winner.steamId64,
        weekFrom, weekFrom, weekFrom, winner.steamId64, weekFrom, winner.steamId64,
        guildId, Math.min(weekFrom, pullFrom),
        winner.steamId64, loser.steamId64, loser.steamId64, winner.steamId64,
      );
      const pairCount = toInt(pair?.rated);
      let unratedReason = null;
      if (this.pairDailyLimit > 0 && pairCount >= this.pairDailyLimit) unratedReason = 'pair-limit';
      else if (arenaSkill.pairUnrated({
        day: { duels: toInt(pair?.count), wins: toInt(pair?.wins), rated: pairCount, ratedWins: toInt(pair?.ratedWins) },
        week: { duels: toInt(pair?.weekCount), wins: toInt(pair?.weekWins), rated: toInt(pair?.weekRated), ratedWins: toInt(pair?.weekRatedWins) },
      })) unratedReason = 'one-sided';
      // ELO 3 (arenaSkill.duelPoints): a két tudásérték (ha még nincs: a mostani ELO-ból és a párbajok számából), a
      // látható ELO és a fejlövés.
      const asPlayer = (row, elo) => ({
        // A pontok a tört résszel számolódnak (a vesztes ebből fizet; ELO 4).
        elo,
        skill: row?.skill,
        skillRd: row?.skillRd,
        skillVol: row?.skillVol,
        skillAt: row?.skillAt,
        duels: toInt(row?.wins) + toInt(row?.losses),
        lastDuelAt: row?.lastDuelAt,
      });
      const rated = unratedReason === null;
      // ELO 4 (2026-12-15): a nagy különbségű (≥ 85% esélyű) párbaj is számít, a valódi, tizedesre pontos értékével (eddig
      // 'gap': nem számított, és a profik győzelmeinek ~fele így elveszett); a győzelmi sorozatba továbbra sem (far).
      const scored = rated
        ? arenaSkill.duelPoints({
          winner: asPlayer(winnerRow, winnerExact),
          loser: asPlayer(loserRow, loserExact),
          headshotBonus: headshot && headshotBonus,
          style,
          now: occurredAt,
          pairRated: toInt(pair?.pullRated),
        })
        : null;
      const points = rated
        ? scored
        : { gain: 0, loss: 0, base: 0, bonus: 0, bonuses: null, winnerSkill: null, loserSkill: null, far: false };
      const far = Boolean(points.far);
      // A győzelmi sorozat (arenaStreaks.js) a párbaj előtt: a győztesé és a vesztesé (a nem számított párbaj egyiket sem
      // változtatja, ezért ott le sem kérdezzük). A távoli párbaj (far) győzelme sem tovább nem viszi, sem nem szakítja meg
      // a sorozatot, de a győztes sorozata ilyenkor is visszajön.
      const winnerStreakBefore = rated ? await this.winStreak(db, winner.steamId64, occurredAt) : 0;
      const loserStreakBefore = rated && !far ? await this.winStreak(db, loser.steamId64, occurredAt) : 0;
      let ratedValue = RATED_NO;
      if (rated) ratedValue = (far ? RATED_V4_FAR_BASE : RATED_V4_BASE) + points.bonus;
      // A sorozatot a nem távoli számított győzelem viszi tovább (85% alatt mindig legalább +1 a bónusz nélkül); a nem
      // távoli számított vereség megszakítja (a vesztes sorozata 0 lesz, a brokenStreak a megszakított hossz).
      const streakCounted = rated && !far && points.gain - points.bonus >= 1;
      const streak = streakCounted ? winnerStreakBefore + 1 : winnerStreakBefore;
      const brokenStreak = rated && !far ? loserStreakBefore : 0;

      // Az új ELO a tört résszel: a győztesé felfelé, a vesztesé lefelé (0 alá nem mehet; arenaSkill.duelPoints); a
      // látható ELO az egész rész, a tört rész az elo_frac oszlopba.
      const winnerAfter = splitElo(winnerExact + points.gain);
      const loserAfter = splitElo(Math.max(0, loserExact - points.loss));
      const newWinnerElo = winnerAfter.elo;
      const newLoserElo = loserAfter.elo;
      // A naplóba: az ELO 4-sor tized pontokban; a nem számított a régi módon (0).
      if (rated) await insertDuel(Math.round(points.gain * POINT_TENTHS), Math.round(points.loss * POINT_TENTHS), ratedValue);
      else await insertDuel(0, 0, ratedValue);
      // A rang a védelemmel (arenaTiers.js): az előző rangból és az új ELO-ból.
      // A győztes rangja a párbaj előtt (a játékszerver ebből látja, hogy rangot lépett-e: hang és animáció, DuelFeed.cs).
      const winnerTier = protectedTierIndex(newWinnerElo, winnerTierBefore);
      const loserTier = protectedTierIndex(newLoserElo, loserTierBefore);
      // A tudásérték a számított párbajnál változik (a nem számított csak a győzelmek és vereségek közé kerül).
      const skillSet = (value) => (value
        ? [value.skill, value.rd, value.vol, occurredAt]
        : [null, null, null, null]);
      const [ws, wrd, wvol, wat] = skillSet(points.winnerSkill);
      const [ls, lrd, lvol, lat] = skillSet(points.loserSkill);
      await db.run(
        `UPDATE arena_players SET elo = ?, elo_frac = ?, best_elo = ?, wins = wins + 1, name = COALESCE(?, name), last_duel_at = ?,
           rank_tier = ?, skill = COALESCE(?, skill), skill_rd = COALESCE(?, skill_rd), skill_vol = COALESCE(?, skill_vol),
           skill_at = COALESCE(?, skill_at)
         WHERE guild_id = ? AND steam_id64 = ?`,
        newWinnerElo, rated ? winnerAfter.frac : fracOf(winnerRow?.eloFrac),
        Math.max(toInt(winnerRow?.bestElo ?? START_ELO), newWinnerElo), cleanStoredName(winner.name), occurredAt,
        winnerTier, ws, wrd, wvol, wat, guildId, winner.steamId64,
      );
      await db.run(
        `UPDATE arena_players SET elo = ?, elo_frac = ?, losses = losses + 1, name = COALESCE(?, name), last_duel_at = ?,
           rank_tier = ?, skill = COALESCE(?, skill), skill_rd = COALESCE(?, skill_rd), skill_vol = COALESCE(?, skill_vol),
           skill_at = COALESCE(?, skill_at)
         WHERE guild_id = ? AND steam_id64 = ?`,
        newLoserElo, rated ? loserAfter.frac : fracOf(loserRow?.eloFrac), cleanStoredName(loser.name), occurredAt,
        loserTier, ls, lrd, lvol, lat, guildId, loser.steamId64,
      );
      return {
        status: 'recorded',
        duelId,
        rated,
        afk: false,
        // change: a győztes nyereménye a bónuszok nélkül, bonus: a bónuszoké (a vesztestől), loss: a vesztes valódi
        // vesztesége (a bónuszokkal), base: a győzelem alapja – az ELO 4 óta tizedesre pontosan (0,1); eloGain/eloLoss: a
        // látható (egész) ELO változása; unratedReason: 'pair-limit' (párkorlát) vagy 'one-sided' (farmolás elleni
        // szabály), ha nem számított; far: távoli (≥ 85% esélyű) párbaj; expected: a győztes esélye a párbaj előtt;
        // winnerCalibrating/loserCalibrating: még új (kalibrálódó) játékos; winnerSkill/loserSkill: az új tudásérték
        // egészre kerekítve (a párosításhoz).
        change: arenaSkill.roundPoints(points.gain - points.bonus),
        loss: points.loss,
        base: points.base,
        bonus: points.bonus,
        eloGain: newWinnerElo - winnerElo,
        eloLoss: loserElo - newLoserElo,
        far,
        expected: rated ? points.expected : null,
        winnerCalibrating: Boolean(points.winnerCalibrating),
        loserCalibrating: Boolean(points.loserCalibrating),
        // A bónusz részei (knife, noscope, headshot, flawless; a plugin ebből írja ki), ha volt.
        bonuses: points.bonus ? points.bonuses ?? null : null,
        streakBonus: 0,
        headshot: Boolean(headshot),
        pairCount,
        unratedReason,
        winnerSkill: points.winnerSkill ? Math.round(points.winnerSkill.skill) : null,
        loserSkill: points.loserSkill ? Math.round(points.loserSkill.skill) : null,
        // A győztes sorozata a párbaj után (streakCounted: ez a győzelem növelte-e), és a vesztes megszakított sorozata.
        streak,
        streakCounted,
        brokenStreak,
        streakCredits: 0,
        winnerElo: newWinnerElo,
        loserElo: newLoserElo,
        winnerTier,
        winnerTierBefore,
        loserTier,
      };
    }).then(async (result) => {
      if (result.status === 'recorded') {
        // A sorozat mérföldkövének kreditje (összekötött Steam-fióknál, a napi kereten belül) a hírfolyam előtt, hogy a
        // plugin a jóváírt összeget is kiírhassa. Hiba esetén a párbaj attól még rögzítve van.
        if (result.streakCounted && this.streakRewards && isMilestone(result.streak)) {
          const reward = await this.streakRewards.reward({ steamId64: winner.steamId64, streak: result.streak }).catch((error) => {
            console.warn(`1v1 sorozat: a kredit nem írható jóvá: ${error.message}`);
            return null;
          });
          result.streakCredits = reward?.credits ?? 0;
        }
        this.pushFeed({ winner, loser, weapon, result });
        // Az AFK-párbaj nem igazi párbaj: a kihívások sorozatába sem számít.
        if (!result.afk) this.notifyDuel({ winner, loser, weapon, occurredAt });
      }
      return result;
    });
  }

  // A játékos győzelmi sorozata a mostani párbaj előtt (arenaStreaks.js): a szezonban (vagy a kézi nullázás óta) az utolsó
  // számított veresége óta a pontot hozó győzelmei (legfeljebb MAX_STREAK_COUNTED). A sorrend a napló sorszáma (az egy
  // kötegben jött ölések ideje azonos).
  async winStreak(db, steamId64, occurredAt = this.now()) {
    const since = this.seasonSince(occurredAt);
    const lastLoss = await db.get(
      `SELECT id FROM arena_duels
       WHERE guild_id = ? AND loser_steam_id64 = ? AND rated >= 1 AND NOT ${FAR_SQL} AND occurred_at >= ?
       ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      this.guildId, steamId64, since,
    );
    const wins = await db.get(
      `SELECT COUNT(*) AS count FROM (
         SELECT id FROM arena_duels
         WHERE guild_id = ? AND winner_steam_id64 = ? AND occurred_at >= ? AND id > ? AND rated >= 1
           AND ${STREAK_WIN_SQL}
         LIMIT ${MAX_STREAK_COUNTED}
       ) recent`,
      this.guildId, steamId64, since, toInt(lastLoss?.id),
    );
    return toInt(wins?.count);
  }

  // Egy rögzített párbaj a plugin hírfolyamába (a régieket és a túl sokat elhagyja).
  pushFeed({ winner, loser, weapon, result }) {
    const at = this.now();
    this.feedSeq += 1;
    this.feed.push({
      seq: this.feedSeq,
      at,
      // A párbaj sora a naplóban (arena_duels.id): az egymás elleni mérleg ehhez igazodik (getHeadToHead, upTo).
      duelId: result.duelId ?? null,
      winner: String(winner.steamId64),
      loser: String(loser.steamId64),
      winnerName: cleanStoredName(winner.name),
      loserName: cleanStoredName(loser.name),
      rated: result.rated,
      // Az AFK-vesztes párbaja (nem számított; a plugin ezt külön írja ki).
      afk: Boolean(result.afk),
      // A látható (egész) ELO változása: a régebbi plugin ezt írja ki (int); a pontos (tizedes) érték a points/lossPoints.
      gain: result.eloGain ?? 0,
      loss: result.eloLoss ?? 0,
      bonus: result.bonus,
      // ELO 4 (2026-12-15): a győzelem pontja a bónuszok nélkül és a vesztes teljes vesztesége, tizedesre pontosan; a
      // győztes esélye a párbaj előtt (0–1); távoli-e (≥ 85%: a sorozatba nem számít); kalibrálódik-e a két játékos.
      points: result.rated ? result.change : 0,
      lossPoints: result.rated ? result.loss : 0,
      chance: result.expected == null ? null : Math.round(result.expected * 100) / 100,
      far: Boolean(result.far),
      winnerCalibrating: Boolean(result.winnerCalibrating),
      loserCalibrating: Boolean(result.loserCalibrating),
      // A bónusz részei (2026-12-09): { knife, noscope, headshot, flawless } pontokban, vagy null (a régi plugin a bonus-t
      // fejlövésnek írja ki).
      bonuses: result.bonuses ?? null,
      // A győzelmi sorozat bónusza (ELO 2) megszűnt: mindig 0 (a régebbi plugin miatt marad a mező).
      streakBonus: 0,
      // A győzelmi sorozat ELO nélkül (arenaStreaks.js): a győztes sorozata, ha ez a győzelem növelte (különben 0, hogy a
      // plugin ne hirdesse ki újra ugyanazt a mérföldkövet), a vesztes megszakított sorozata, és a mérföldkőért jóváírt kredit.
      streak: result.streakCounted ? result.streak : 0,
      brokenStreak: result.brokenStreak ?? 0,
      streakCredits: result.streakCredits ?? 0,
      // Miért nem számított ('pair-limit' vagy 'one-sided'), és a két új tudásérték (a plugin párosításához).
      unratedReason: result.unratedReason ?? null,
      winnerSkill: result.winnerSkill ?? null,
      loserSkill: result.loserSkill ?? null,
      headshot: result.headshot,
      weapon: weapon ? String(weapon).slice(0, 32) : null,
      winnerElo: result.winnerElo,
      loserElo: result.loserElo,
      winnerTier: result.winnerTier ?? null,
      winnerTierBefore: result.winnerTierBefore ?? null,
      loserTier: result.loserTier ?? null,
    });
    const cutoff = at - FEED_MAX_AGE_MS;
    while (this.feed.length > FEED_MAX_ITEMS || (this.feed.length && this.feed[0].at < cutoff)) this.feed.shift();
  }

  // A plugin hírfolyama: az `after` sorszám utáni párbajok. Negatív `after` (az első kérés) csak a sorszámot adja,
  // régi párbajokat nem (a plugin csak az ezután történteket írja ki).
  getDuelFeed(after = -1) {
    const from = Number.isFinite(Number(after)) ? Number(after) : -1;
    const cutoff = this.now() - FEED_MAX_AGE_MS;
    const duels = from < 0 ? [] : this.feed.filter((item) => item.seq > from && item.at >= cutoff);
    return { boot: this.feedBoot, seq: this.feedSeq, pairDailyLimit: this.pairDailyLimit, duels };
  }

  async getLeaderboard(limit = 10) {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT ${PLAYER_COLUMNS}
       FROM arena_players p LEFT JOIN user_steam_links l ON l.steam_id64 = p.steam_id64
       WHERE p.guild_id = ? AND p.wins + p.losses >= ?
       ORDER BY p.elo DESC, p.wins DESC, p.steam_id64 ASC
       LIMIT ?`,
      this.guildId, this.minDuels, Math.max(1, Math.min(50, toInt(limit) || 10)),
    );
    return rows.map((row, index) => ({ rank: index + 1, ...mapPlayer(row) }));
  }

  // A párbajok száma `since` óta (az állapotkártya „az elmúlt 24 órában” sorához; a futó szezonból).
  async countDuelsSince(since = 0) {
    if (!this.guildId) return 0;
    const db = await initDatabase();
    const row = await db.get(
      'SELECT COUNT(*) AS count FROM arena_duels WHERE guild_id = ? AND occurred_at >= ?',
      this.guildId, Math.max(toInt(since), this.seasonSince()),
    );
    return toInt(row?.count);
  }

  async countRanked() {
    if (!this.guildId) return 0;
    const db = await initDatabase();
    const row = await db.get(
      'SELECT COUNT(*) AS count FROM arena_players WHERE guild_id = ? AND wins + losses >= ?',
      this.guildId, this.minDuels,
    );
    return toInt(row?.count);
  }

  // Egy játékos adatai és helyezése (null, ha még nem játszott). A helyezés csak a toplistára került játékosnál van.
  async getPlayer(steamId64) {
    if (!this.guildId || !steamId64) return null;
    const db = await initDatabase();
    const player = mapPlayer(await db.get(
      `SELECT ${PLAYER_COLUMNS}
       FROM arena_players p LEFT JOIN user_steam_links l ON l.steam_id64 = p.steam_id64
       WHERE p.guild_id = ? AND p.steam_id64 = ?`,
      this.guildId, String(steamId64),
    ));
    if (!player) return null;
    let rank = null;
    if (player.duels >= this.minDuels) {
      const ahead = await db.get(
        `SELECT COUNT(*) AS count FROM arena_players
         WHERE guild_id = ? AND wins + losses >= ?
           AND (elo > ? OR (elo = ? AND (wins > ? OR (wins = ? AND steam_id64 < ?))))`,
        this.guildId, this.minDuels, player.elo, player.elo, player.wins, player.wins, player.steamId64,
      );
      rank = toInt(ahead?.count) + 1;
    }
    return { ...player, rank, minDuels: this.minDuels };
  }

  // Egy játékos mérlege minden ellenfele ellen a futó szezonban (a weboldal profiljához; a tulajdonos kérése, 2026-12-22):
  // [{ opponentId, wins, losses }], a legtöbb közös párbajjal kezdve. Ugyanúgy számol, mint a játékbeli „MÉRLEG 3–1”
  // (getHeadToHead): minden rögzített párbaj benne van. A törölt játékos névtelenített párbajai nem.
  async getRivals(steamId64) {
    if (!this.guildId || !steamId64) return [];
    const db = await initDatabase();
    const id = String(steamId64);
    const since = this.seasonSince();
    const rows = await db.all(
      `SELECT opponent_id AS opponentId, SUM(won) AS wins, SUM(lost) AS losses FROM (
         SELECT loser_steam_id64 AS opponent_id, 1 AS won, 0 AS lost
         FROM arena_duels WHERE guild_id = ? AND winner_steam_id64 = ? AND occurred_at >= ?
         UNION ALL
         SELECT winner_steam_id64 AS opponent_id, 0 AS won, 1 AS lost
         FROM arena_duels WHERE guild_id = ? AND loser_steam_id64 = ? AND occurred_at >= ?
       ) duels
       WHERE opponent_id <> ?
       GROUP BY opponent_id`,
      this.guildId, id, since, this.guildId, id, since, ANONYMOUS_ID,
    );
    return rows
      .map((row) => ({ opponentId: String(row.opponentId), wins: toInt(row.wins), losses: toInt(row.losses) }))
      .sort((a, b) => (b.wins + b.losses) - (a.wins + a.losses) || b.wins - a.wins || (a.opponentId < b.opponentId ? -1 : 1));
  }

  // Több játékos egyszerre (a játékszerver pluginjának): Map(steamId64 -> játékos a helyezéssel | null).
  async getPlayers(steamIds) {
    // Négyesével párhuzamosan: egymás után telt háznál (32 játékos) 64 egymásra váró kérés lenne. Több egyszerre a bot többi
    // részétől venné el az adatbázis-kapcsolatokat.
    const ids = [...new Set([...steamIds].map(String))];
    const players = new Map();
    for (let i = 0; i < ids.length; i += PLAYERS_AT_ONCE) {
      const part = ids.slice(i, i + PLAYERS_AT_ONCE);
      // eslint-disable-next-line no-await-in-loop
      const found = await Promise.all(part.map((id) => this.getPlayer(id)));
      part.forEach((id, index) => players.set(id, found[index]));
    }
    return players;
  }

  // Az egymás elleni mérleg a játékszerver pluginjának (a párbaj kártyáján: „MÉRLEG 3–1”; a tulajdonos kérése, 2026-12-20):
  // a megadott játékosok egymás közti párbajai a futó szezonban (a megőrzött naplóból), irányonként (ki kit hányszor győzött
  // le): { upTo, pairs: [{ winner, loser, count }] }. Az upTo a napló legnagyobb azonosítója a lekérdezéskor: csak az eddigi
  // sorokat számolja, így a plugin pontosan tudja, melyik párbajt kell még a hírfolyamból hozzáadnia (duelId > upTo).
  // Minden rögzített párbaj számít (a nem számított és az AFK-párbaj is: a naplóban ugyanúgy győztes és vesztes van).
  async getHeadToHead(steamIds) {
    const ids = [...new Set((steamIds ?? []).map(String))].filter((id) => /^\d{17}$/.test(id)).slice(0, 64);
    if (!this.guildId) return { upTo: 0, pairs: [] };
    const db = await initDatabase();
    const top = await db.get('SELECT MAX(id) AS maxId FROM arena_duels');
    const upTo = toInt(top?.maxId);
    if (ids.length < 2 || upTo <= 0) return { upTo, pairs: [] };
    const marks = ids.map(() => '?').join(', ');
    const rows = await db.all(
      `SELECT winner_steam_id64 AS winner, loser_steam_id64 AS loser, COUNT(*) AS count
       FROM arena_duels
       WHERE guild_id = ? AND id <= ? AND occurred_at >= ? AND winner_steam_id64 IN (${marks}) AND loser_steam_id64 IN (${marks})
       GROUP BY winner_steam_id64, loser_steam_id64`,
      this.guildId, upTo, this.seasonSince(), ...ids, ...ids,
    );
    return {
      upTo,
      pairs: rows
        .map((row) => ({ winner: String(row.winner), loser: String(row.loser), count: toInt(row.count) }))
        .filter((pair) => pair.count > 0 && pair.winner !== pair.loser),
    };
  }

  // Több játékos egyetlen lekérdezéssel, helyezés nélkül (a weboldal élő adatához és heti listáihoz): Map(SteamID →
  // játékos). Az összekötött Discord-tag a legutóbbi összekötés (mint a getRankedPlayers-nél).
  async getPlayersBrief(steamIds) {
    const ids = [...new Set((steamIds ?? []).map(String))].filter((id) => /^\d{17}$/.test(id));
    const result = new Map();
    if (!this.guildId || !ids.length) return result;
    const db = await initDatabase();
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.all(
        `SELECT p.steam_id64 AS steamId64, p.name AS name, p.elo AS elo, p.best_elo AS bestElo, p.wins AS wins,
                p.losses AS losses, p.last_duel_at AS lastDuelAt, p.rank_tier AS rankTier,
                (SELECT l.discord_id FROM user_steam_links l WHERE l.steam_id64 = p.steam_id64
                 ORDER BY l.updated_at DESC LIMIT 1) AS discordId
         FROM arena_players p
         WHERE p.guild_id = ? AND p.steam_id64 IN (${part.map(() => '?').join(', ')})`,
        this.guildId, ...part,
      );
      for (const row of rows) {
        const player = mapPlayer(row);
        result.set(player.steamId64, { ...player, listed: player.duels >= this.minDuels });
      }
    }
    return result;
  }

  // A weboldal profiljaihoz: mindenki, akinek legalább minDuels párbaja van, a toplista sorrendjében (helyezéssel). Ha
  // ugyanahhoz a Steam-fiókhoz több tag is összekötötte magát (/párosítás), a legutóbbi számít (így egy játékos egyszer szerepel).
  async getRankedPlayers() {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT p.steam_id64 AS steamId64, p.name AS name, p.elo AS elo, p.best_elo AS bestElo, p.wins AS wins,
              p.losses AS losses, p.last_duel_at AS lastDuelAt, p.rank_tier AS rankTier,
              (SELECT l.discord_id FROM user_steam_links l WHERE l.steam_id64 = p.steam_id64
               ORDER BY l.updated_at DESC LIMIT 1) AS discordId
       FROM arena_players p
       WHERE p.guild_id = ? AND p.wins + p.losses >= ?
       ORDER BY p.elo DESC, p.wins DESC, p.steam_id64 ASC`,
      this.guildId, this.minDuels,
    );
    return rows.map((row, index) => ({ rank: index + 1, ...mapPlayer(row) }));
  }

  // Egy játékos ELO-ja minden pontot érő párbaja után (a megőrzött naplóból, `since` óta), időrendben:
  // [{ at, elo }]; az első elem a párbaj előtti állás.
  async getEloHistory(steamId64, since = 0) {
    if (!this.guildId || !steamId64) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT winner_steam_id64 AS winnerId, winner_elo AS winnerElo, loser_elo AS loserElo, elo_change AS eloChange,
              loser_change AS loserChange, rated AS rated, occurred_at AS occurredAt
       FROM arena_duels
       WHERE guild_id = ? AND (winner_steam_id64 = ? OR loser_steam_id64 = ?) AND occurred_at >= ? AND rated >= 1
       ORDER BY occurred_at ASC, id ASC`,
      this.guildId, String(steamId64), String(steamId64), Math.max(toInt(since), this.seasonSince()),
    );
    const points = [];
    const id = String(steamId64);
    // Az utolsó számított párbaj utáni ELO a mostani (azóta csak nem számított párbaj lehetett, az nem mozdítja).
    const current = rows.length ? await db.get('SELECT elo FROM arena_players WHERE guild_id = ? AND steam_id64 = ?', this.guildId, id) : null;
    const beforeOf = (row) => (String(row.winnerId) === id ? toInt(row.winnerElo) : toInt(row.loserElo));
    for (const [index, row] of rows.entries()) {
      const won = String(row.winnerId) === id;
      const before = beforeOf(row);
      const { gain, loss, bonus } = duelDelta(row);
      // ELO 4: a pontok tizedesre pontosak, a látható ELO az egész rész (a tört rész a naplóban nincs), ezért a párbaj utáni
      // ELO a következő számított párbaj előtti, tárolt ELO (a kettő között nem mozdul); az utolsónál a mostani ELO.
      const next = rows[index + 1];
      let after = next ? beforeOf(next) : Math.floor(Math.max(0, won ? before + gain + bonus : before - loss) + 1e-9);
      if (!next && current?.elo != null) after = toInt(current.elo);
      if (!points.length) points.push({ at: toInt(row.occurredAt) - 1, elo: before });
      points.push({ at: toInt(row.occurredAt), elo: after });
    }
    return points;
  }

  // A legutóbbi párbajok mindenkitől (a weboldal párbajfolyamához), a két játékos játékbeli nevével.
  async getLatestDuels(limit = 8, since = 0) {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT d.winner_steam_id64 AS winnerId, d.loser_steam_id64 AS loserId, d.elo_change AS eloChange, d.rated AS rated,
              d.loser_change AS loserChange, d.winner_elo AS winnerElo, d.loser_elo AS loserElo,
              d.weapon AS weapon, d.headshot AS headshot, d.occurred_at AS occurredAt,
              w.name AS winnerName, lo.name AS loserName
       FROM arena_duels d
       LEFT JOIN arena_players w ON w.guild_id = d.guild_id AND w.steam_id64 = d.winner_steam_id64
       LEFT JOIN arena_players lo ON lo.guild_id = d.guild_id AND lo.steam_id64 = d.loser_steam_id64
       WHERE d.guild_id = ? AND d.occurred_at >= ?
       ORDER BY d.occurred_at DESC, d.id DESC
       LIMIT ?`,
      this.guildId, Math.max(toInt(since), this.seasonSince()), Math.max(1, Math.min(20, toInt(limit) || 8)),
    );
    return rows.map((row) => {
      const { gain, loss, bonus } = duelDelta(row);
      return {
        winnerId: String(row.winnerId),
        loserId: String(row.loserId),
        winnerName: row.winnerName ?? null,
        loserName: row.loserName ?? null,
        gain: arenaSkill.roundPoints(gain + bonus),
        loss,
        rated: toInt(row.rated) >= RATED_YES,
        // ELO 4: távoli párbaj (≥ 85% esély; a sorozatba nem számít).
        far: isFarRated(toInt(row.rated)),
        weapon: row.weapon ?? null,
        headshot: toInt(row.headshot) === 1,
        occurredAt: toInt(row.occurredAt),
      };
    });
  }

  // Steam-fiók → összekötött Discord-tag (/párosítás), több fióknál egyszerre; ha többen kötötték össze, a legutóbbi.
  async getLinkedDiscordIds(steamIds) {
    const ids = [...new Set((steamIds ?? []).map(String).filter((id) => /^\d{17}$/.test(id)))];
    const result = new Map();
    if (!ids.length) return result;
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT steam_id64 AS steamId64, discord_id AS discordId, updated_at AS updatedAt FROM user_steam_links
       WHERE steam_id64 IN (${ids.map(() => '?').join(', ')})
       ORDER BY updated_at ASC`,
      ...ids,
    );
    for (const row of rows) result.set(String(row.steamId64), String(row.discordId));
    return result;
  }

  // Minden tag, aki ehhez a Steam-fiókhoz kötötte magát (a weboldalról kért rangkártya-szerkesztőhöz).
  async getDiscordIdsForSteam(steamId64) {
    if (!/^\d{17}$/.test(String(steamId64 ?? ''))) return [];
    const db = await initDatabase();
    const rows = await db.all('SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ?', String(steamId64));
    return [...new Set(rows.map((row) => String(row.discordId)))];
  }

  // Várható pont a profilhoz (ELO 4): egy egyenlő erős, ismert ellenféllel szemben most mennyit érne a győzelem és mennyibe
  // kerülne a vereség ({ win, loss, calibrating }, arenaSkill.evenPoints); null, ha még nem játszott.
  async getEvenPoints(steamId64, now = this.now()) {
    if (!this.guildId || !steamId64) return null;
    const db = await initDatabase();
    const row = await db.get(
      `SELECT elo, elo_frac AS eloFrac, wins, losses, last_duel_at AS lastDuelAt, skill, skill_rd AS skillRd, skill_vol AS skillVol,
              skill_at AS skillAt
       FROM arena_players WHERE guild_id = ? AND steam_id64 = ?`,
      this.guildId, String(steamId64),
    );
    if (!row) return null;
    return arenaSkill.evenPoints({
      elo: toInt(row.elo) + fracOf(row.eloFrac),
      skill: row.skill,
      skillRd: row.skillRd,
      skillVol: row.skillVol,
      skillAt: row.skillAt,
      duels: toInt(row.wins) + toInt(row.losses),
      lastDuelAt: row.lastDuelAt,
    }, now);
  }

  // A játékos legutóbbi párbajai (a profilhoz), az ellenfél nevével.
  async getRecentDuels(steamId64, limit = 5) {
    return this.duelsOf(steamId64, { since: this.seasonSince(), limit: Math.max(1, Math.min(20, toInt(limit) || 5)) });
  }

  // Egy játékos teljes párbajnaplója a megadott időponttól (a weboldal profiljának párbajnaplójához; a tulajdonos kérése,
  // 2026-12-24): minden, ami az adatbázisban megvan, a korábbi szezoné is. A legújabb elöl.
  async getDuelLog(steamId64, since = 0) {
    return this.duelsOf(steamId64, { since: toInt(since) });
  }

  // A futó szezon minden párbaja időrendben, a farmolásra utaló jelek kereséséhez (arenaFarmSignals.js). A törölt játékoséi nem.
  // voided: pontot ért, de egy játékos nullázása (resetPlayer) utólag nem számítottra állította; a pontjai ilyenkor is
  // megvannak (a napló pontváltozása megmaradt, a tized pontos ELO 4 előttieké egészben).
  async getSeasonDuels(now = this.now()) {
    if (!this.guildId) return [];
    const db = await initDatabase();
    const rows = await db.all(
      `SELECT winner_steam_id64 AS winnerId, loser_steam_id64 AS loserId, elo_change AS eloChange, rated AS rated,
              loser_change AS loserChange, winner_elo AS winnerElo, loser_elo AS loserElo, occurred_at AS occurredAt
       FROM arena_duels
       WHERE guild_id = ? AND occurred_at >= ? AND winner_steam_id64 <> ? AND loser_steam_id64 <> ?
       ORDER BY occurred_at ASC, id ASC`,
      this.guildId, this.seasonSince(now), ANONYMOUS_ID, ANONYMOUS_ID,
    );
    const firstV4 = rows.find((row) => isRatedV4(toInt(row.rated)));
    const tenthsFrom = firstV4 ? toInt(firstV4.occurredAt) : Infinity;
    return rows.map((row) => {
      const rated = toInt(row.rated) >= RATED_YES;
      const voided = !rated && toInt(row.eloChange) > 0;
      const unit = toInt(row.occurredAt) >= tenthsFrom ? POINT_TENTHS : 1;
      const { gain, loss, bonus } = voided
        ? { gain: toInt(row.eloChange) / unit, loss: toInt(row.loserChange) / unit, bonus: 0 }
        : duelDelta(row);
      return {
        winnerId: String(row.winnerId),
        loserId: String(row.loserId),
        at: toInt(row.occurredAt),
        rated,
        voided,
        gain: gain + bonus,
        loss,
        loserElo: toInt(row.loserElo),
      };
    });
  }

  // Egy játékos párbajai az ő szemszögéből, a legújabb elöl; limit nélkül mind.
  async duelsOf(steamId64, { since = 0, limit = null } = {}) {
    if (!this.guildId || !steamId64) return [];
    const db = await initDatabase();
    const id = String(steamId64);
    const rows = await db.all(
      `SELECT d.winner_steam_id64 AS winnerId, d.loser_steam_id64 AS loserId, d.elo_change AS eloChange, d.rated AS rated,
              d.loser_change AS loserChange, d.winner_elo AS winnerElo, d.loser_elo AS loserElo,
              d.weapon AS weapon, d.headshot AS headshot, d.occurred_at AS occurredAt,
              w.name AS winnerName, lo.name AS loserName
       FROM arena_duels d
       LEFT JOIN arena_players w ON w.guild_id = d.guild_id AND w.steam_id64 = d.winner_steam_id64
       LEFT JOIN arena_players lo ON lo.guild_id = d.guild_id AND lo.steam_id64 = d.loser_steam_id64
       WHERE d.guild_id = ? AND (d.winner_steam_id64 = ? OR d.loser_steam_id64 = ?) AND d.occurred_at >= ?
       ORDER BY d.occurred_at DESC, d.id DESC${limit ? ' LIMIT ?' : ''}`,
      this.guildId, id, id, since, ...(limit ? [limit] : []),
    );
    return rows.map((row) => {
      const won = String(row.winnerId) === id;
      const { gain, loss, bonus } = duelDelta(row);
      return {
        won,
        opponentId: String(won ? row.loserId : row.winnerId),
        opponentName: (won ? row.loserName : row.winnerName) ?? null,
        // A győztes nyereménye a bónuszokkal együtt, a vesztes valódi vesztesége (ELO 2-ben a fejlövésé is benne van).
        change: won ? arenaSkill.roundPoints(gain + bonus) : loss,
        bonus: won ? bonus : 0,
        rated: toInt(row.rated) >= RATED_YES,
        far: isFarRated(toInt(row.rated)),
        weapon: row.weapon ?? null,
        headshot: toInt(row.headshot) === 1,
        occurredAt: toInt(row.occurredAt),
      };
    });
  }
}

module.exports = {
  ArenaRatings,
  START_ELO,
  TEST_SEASON,
  DEFAULT_SEASON_START,
  parseSeasonStart,
  HEADSHOT_BONUS,
  parseRetentionDays,
  scaledDelta,
  rankScale,
  duelDelta,
  RATED_V3,
  RATED_V3_HEADSHOT_BONUS,
  RATED_V3_BONUS_BASE,
  RATED_V4_BASE,
  RATED_V4_FAR_BASE,
  splitElo,
  fracOf,
};
