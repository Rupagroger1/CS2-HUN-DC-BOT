// A közösségi CS2 1v1 szerver (aréna) figyelése: percenként lekérdezi a játékszervert (A2S, lásd a2sQuery.js), és
// - egy állandó, magától frissülő állapotkártyát tart fenn a beállított csatornában (ARENA_STATUS_CHANNEL_ID). A kártya
//   2026-12-04 óta kép nélküli, letisztult embed (a tulajdonos kérése: „a kép mégsem kell, csak a fontos infók; legyen
//   letisztult, egyedi és nagyon profi”): fejlécben az állapot, a pálya és a létszám, alatta a csatlakozás, a szezon top 3-a
//   (rangképpel), és ha van, a most fent lévők. 2026-12-05 óta a csatornában egyetlen Components V2-es doboz (mint a
//   bejelentések), a verseny alatt felül a verseny bannerével, csatolt PNG-ként (buildCardPayload). Mindig csak EGY kártya van: átmeneti Discord-hibánál nem küld újat, és
//   indításkor a bot korábbi, ottfelejtett kártyáit törli (2026-12-04: egy átmeneti hiba után két kártya maradt kint),
// - átadja az állapotot a weboldalnak (websiteSync → cs2hun.hu/1v1).
// (Az /1v1 parancs 2026-11-18-án megszűnt, a tulajdonos kérésére: az állapot, a toplista és a profil a kártyán és a
// cs2hun.hu/1v1 oldalon látszik.)
// Amíg az ARENA_SERVER_ADDRESS nincs megadva, semmit sem kérdez le és nem tesz ki kártyát.
// A szerver beállítása: docs/1v1-szerver.md.
const fs = require('node:fs');
const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
} = require('discord.js');
const { getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');
const { ensureMemberDirectory } = require('./memberDirectory');
// A Discord „Unknown Message” hibakódja: az üzenetet törölték (csak ilyenkor kell új kártya).
const UNKNOWN_MESSAGE = 10008;
const INVALID_FORM_BODY = 50035;
const {
  parseServerAddress,
  formatServerAddress,
  queryInfo: defaultQueryInfo,
  queryPlayers: defaultQueryPlayers,
} = require('./a2sQuery');
const { mapLabel } = require('./arenaMapNames');
const { tierOf } = require('./arenaTiers');
const { formatPoints } = require('./arenaSkill');
const { CONTEST_END_MS, BANNER_PATH: CONTEST_BANNER_FILE } = require('./arenaLaunchAnnouncement');

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 20_000;
const FIRST_RUN_DELAY_MS = 15_000;
const QUERY_TIMEOUT_MS = 3000;
// Ennyi egymás utáni sikertelen lekérdezés után számít a szerver offline-nak (egy elveszett UDP-csomag még nem az).
const OFFLINE_AFTER_FAILURES = 2;
// A kártya akkor is frissül ennyi időnként, ha semmi sem változott (pl. a fent lévők játékideje ne legyen nagyon régi).
const CARD_REFRESH_MS = 10 * 60_000;
// A kártya kinézetének változata: ha a mentett kártya régebbi, egyszer lekerül, és egy új, teljes kártya megy ki helyette
// (2026-12-04: a régi, többször szerkesztett üzenetből az asztali Discordban csak a gombok látszottak).
// 3: 2026-12-05, a szezon neve és az alsó számok nélkül (a tulajdonos: „küldd újra”).
// 4: 2026-12-05, NAGYBETŰS cím, a nyitás után üres toplista (a tulajdonos: „ezt az üzenetet küld újra”).
// 5: 2026-12-05, a tetején a verseny bannere (a tulajdonos: „küldd újra úgy, hogy a tetejébe belerakod ezt a képet”).
// 6: 2026-12-05, egyetlen Components V2-es doboz, mint a bejelentések (a tulajdonos: „így nagyon nem jó, rossz minőségű a
//    kép … egy embedben küldd, mint ahogy a bejelentésekben van”): felül a banner teljes szélességben, alatta a tartalom,
//    alul a gombok.
// 7: 2026-12-05, a banner csatolt PNG-ként, mint a felhívásban (a tulajdonos: „ha megvan, küldd majd újra, hogy az emberek
//    kapjanak értesítést”).
const CARD_LAYOUT_VERSION = 7;
// A decemberi verseny bannere a kártya tetején, a verseny végéig (services/arenaLaunchAnnouncement.js). A weboldalról jön
// (scripts/render-arena-banner.js készíti), így a kártya szerkesztésekor nem kell újra feltölteni.
// A verseny bannere ugyanaz a 3840×1500-as PNG csatolmányként, mint a felhívásban (2026-12-05, a tulajdonos: a weboldalról
// behúzott kép „rossz a minősége, nem olyan, mint a bejelentésekben”). A fájlnévben a kép tartalmának ujjlenyomata van:
// szerkesztéskor a már feltöltött csatolmány megmarad (nem tölti fel újra a ~5 MB-ot), új kép esetén pedig magától cserélődik.
let cachedBannerName;
function contestBannerName() {
  if (cachedBannerName === undefined) {
    try {
      const hash = crypto.createHash('sha1').update(fs.readFileSync(CONTEST_BANNER_FILE)).digest('hex').slice(0, 10);
      cachedBannerName = `arena-verseny-${hash}.png`;
    } catch (error) {
      console.warn(`1v1 szerver: a verseny bannere nem olvasható (${error.message}); a kártya kép nélkül megy ki.`);
      cachedBannerName = null;
    }
  }
  return cachedBannerName;
}
const MAX_LISTED_PLAYERS = 8;
const MAX_NAME_LENGTH = 32;
const DEFAULT_PAGE_URL = 'https://cs2hun.hu/1v1';
// Az 1v1 szerver logója (docs/arculat.md) a kártya címe mellett. Új képhez új fájlnév kell: a Discord a címhez jegyzi meg.
const LOGO_URL = 'https://cs2hun.hu/img/1v1/logo-512.png';
const LEADERBOARD_PATH = '/1v1-toplista';
// A weboldal 1v1 oldala ezzel a horgonnyal magától megnyitja a Steamet (a Discord link gombja steam:// címet nem fogad el).
const DEFAULT_CONNECT_URL = 'https://cs2hun.hu/1v1#csatlakozas';
// Csupa nagybetűvel (a tulajdonos, 2026-12-05: „A címet írd végig caps lockkal”).
const DEFAULT_TITLE = 'CS2 HUN 1V1 ARÉNA';
// A kártyán a most fent lévők közül ennyi név látszik (a többiről „…és még N”).
const CARD_PLAYERS = 8;
// A kártya toplistája és a legutóbbi párbajok (2026-12-04: a csatorna csak a kártyáé, „nyugodtan ki lehet tölteni hasznos
// infóval”).
const CARD_TOP = 10;
const CARD_DUELS = 5;
const DAY_MS = 24 * 60 * 60_000;
// A fegyverek olvasható neve (ugyanaz, mint a weboldalon: website/public/site.js, WEAPONS).
const WEAPONS = {
  ak47: 'AK-47', m4a1: 'M4A4', m4a1_silencer: 'M4A1-S', awp: 'AWP', ssg08: 'SSG 08', deagle: 'Desert Eagle', usp_silencer: 'USP-S',
  glock: 'Glock-18', p250: 'P250', hkp2000: 'P2000', fiveseven: 'Five-SeveN', tec9: 'Tec-9', cz75a: 'CZ75', revolver: 'R8',
  elite: 'Dual Berettas', galilar: 'Galil AR', famas: 'FAMAS', sg556: 'SG 553', aug: 'AUG', mp9: 'MP9', mac10: 'MAC-10',
  hegrenade: 'Gránát', taser: 'Zeus', feladta: 'feladta',
};
// Indításkor ennyi legutóbbi üzenetben keresi a bot korábbi, ottfelejtett kártyáit.
const STRAY_SCAN_LIMIT = 30;
// A szerveren látott pályák (a weboldal pályalistájához, cs2hun.hu/1v1#palyak, a Számok részben). A Workshop-gyűjtemény
// azonosítója csak a játékszerver panelján van, a bot nem ismeri, ezért azt listázzuk, amit a lekérdezések során
// ténylegesen láttunk futni (az app_state táblában, pályaváltáskor mentve). 30 napnál régebben látott pálya kikerül.
const MAP_HISTORY_KEY = 'arena_map_history';
const MAP_HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const MAP_HISTORY_MAX = 60;
const MAP_LIST_MAX = 40;
// A szerver pályalistája (a pályaszavazás maplist.txt-je, vagyis a Workshop-gyűjtemény): a CS2HUN plugin küldi
// pályaváltáskor (arenaLogReceiver.js, type: 'maps'). Ha ismert, a weboldal csak ezeket mutatja.
const MAP_ROTATION_KEY = 'arena_map_rotation';
const MAP_ROTATION_MAX = 100;

const COLORS = {
  online: 0x22c55e,
  empty: 0x3b82f6,
  offline: 0xdc2626,
  unknown: 0x64748b,
};

const unix = (ms) => Math.floor(Number(ms) / 1000);

// A bot egy üzenete állapotkártya-e: a régi (embedes) kártyán az embed címe, az új (Components V2) dobozon a fejléc szövege.
function isCardMessage(message, titles) {
  if (message.embeds?.some((embed) => titles.has(embed.title))) return true;
  const found = [];
  const walk = (node) => {
    const json = typeof node?.toJSON === 'function' ? node.toJSON() : node;
    if (!json) return;
    if (json.type === 10 && typeof json.content === 'string') found.push(json.content);
    for (const child of json.components ?? []) walk(child);
  };
  for (const node of message.components ?? []) walk(node);
  return found.some((content) => [...titles].some((title) => content.startsWith(`## ${title}`)));
}

// A plugin a TAB aréna szerinti rendezéséhez a pontszámot az arénából állítja (1000 − aréna: aréna 1 = 999; 2026-12-04,
// game-server/plugin/CS2HUN/Arena/ArenaScoreboard.cs). Ilyen pontszámnál a kártya az arénát írja, nem a pontot.
const ARENA_SCORE_BASE = 1000;
const arenaOfScore = (score) => (Number.isInteger(score) && score > ARENA_SCORE_BASE - 100 && score < ARENA_SCORE_BASE ? ARENA_SCORE_BASE - score : null);

// A „Most a szerveren” sor pontszám-része: „Aréna 1”, a régi pontszám („**12** pont”), vagy semmi (0: várakozik).
function playerScoreLabel(score) {
  const arena = arenaOfScore(score);
  if (arena) return `Aréna ${arena}`;
  return score ? `**${score}** pont` : null;
}

function weaponLabel(weapon) {
  if (typeof weapon !== 'string' || !weapon) return null;
  const key = weapon.toLowerCase().replace(/^weapon_/, '');
  if (key.startsWith('knife') || key === 'bayonet') return 'kés';
  return WEAPONS[key] ?? clip(key.toUpperCase(), 14);
}

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Linket vagy meghívót tartalmazó név (ne lehessen a játékosnévvel reklámozni a Discordon).
const LINK_IN_NAME = /(?:https?:\/\/|www\.|discord(?:app)?\s*\.\s*(?:gg|com|io|me)|\.gg\s*\/)/i;
const MASKED_NAME = 'Játékos (link a névben)';
// Vezérlőkarakterek, láthatatlan szóközök és írásirány-váltók.
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

// Játékosnév formázás nélkül (pl. a weboldalra): láthatatlan karakterek nélkül, rövidítve, link/meghívó helyett semleges
// szöveggel. Üres névre üres szöveg.
function plainPlayerName(name) {
  const text = String(name ?? '').replace(INVISIBLE, '').trim();
  if (!text) return '';
  if (LINK_IN_NAME.test(text)) return MASKED_NAME;
  return clip(text, MAX_NAME_LENGTH);
}

// Játékosnév a Discord-kártyára: mint fent, és a Discord-formázás kikapcsolva.
function cleanName(name) {
  const text = plainPlayerName(String(name ?? '').replace(/`/g, "'"));
  if (!text || text === MASKED_NAME) return text;
  return escapeMarkdown(text);
}

// Egy toplistás játékos neve, mindig sima szövegként (említés nélkül). 2026-12-11/14, a tulajdonos: a kártyán (embedben)
// az említést a Discord csak akkor írja ki névvel, ha az olvasó gépe már ismeri az illetőt; különben
// „@ismeretlen-felhasználó” látszik, a szerveren lévő tagnál is. Ezért az összekötött tagnál a szerverbeli neve
// (displayName), ha a bot ismeri, különben (és a többieknél) a játékbeli név. nameOf(discordId): a szerverbeli név vagy null.
function playerLabel(player, nameOf = () => null) {
  const discordName = player?.discordId ? nameOf(String(player.discordId)) : null;
  return cleanName(discordName) || cleanName(player?.name) || 'Névtelen játékos';
}

function formatDuration(seconds) {
  const minutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  if (minutes < 1) return 'most jött';
  if (minutes < 60) return `${minutes} perce`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ó ${rest} p` : `${hours} órája`;
}

// Létszám a foglalt helyekkel: a szerver a nyilvános helyek számát mutatja maximumnak (sv_visiblemaxplayers), a VIP-ek és
// az adminok e fölött, foglalt helyen is beléphetnek. Ilyenkor nem „31 / 30”, hanem „30 / 30 (+1 foglalt helyen)”.
function formatPlayerCount(humans, maxPlayers) {
  if (!Number.isFinite(humans) || !Number.isFinite(maxPlayers)) return '– / –';
  if (maxPlayers > 0 && humans > maxPlayers) return `${maxPlayers} / ${maxPlayers} (+${humans - maxPlayers} foglalt helyen)`;
  return `${humans} / ${maxPlayers}`;
}

// A pálya belső neve a Workshop-útvonal nélkül, kisbetűvel (ez a pályalista kulcsa).
function mapKey(raw) {
  const name = String(raw ?? '').trim().toLowerCase().split('/').pop();
  return /^[a-z0-9_.-]{1,64}$/.test(name) ? name : null;
}

// A plugin küldte pályalista: [{ name, id }] – érvényes név (mapKey), Workshop-azonosító (szám, ha van), egy név egyszer.
function cleanRotation(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const names = new Set();
  for (const entry of raw.slice(0, MAP_ROTATION_MAX * 2)) {
    const name = mapKey(typeof entry === 'string' ? entry : entry?.name);
    if (!name || names.has(name)) continue;
    names.add(name);
    const id = String(entry?.id ?? '').trim();
    out.push({ name, id: /^[0-9]{1,20}$/.test(id) ? id : null });
    if (out.length >= MAP_ROTATION_MAX) break;
  }
  return out;
}

function httpsUrl(value, fallback) {
  try {
    const url = new URL(String(value ?? '').trim());
    return url.protocol === 'https:' ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function parseInterval(value) {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) ? Math.max(MIN_INTERVAL_MS, number) : DEFAULT_INTERVAL_MS;
}

class ArenaServerService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.rawAddress = String(options.address ?? '').trim();
    this.address = parseServerAddress(this.rawAddress);
    this.statusChannelId = /^\d{5,25}$/.test(String(options.statusChannelId ?? '').trim())
      ? String(options.statusChannelId).trim()
      : null;
    this.intervalMs = parseInterval(options.intervalMs);
    this.pageUrl = httpsUrl(options.pageUrl, DEFAULT_PAGE_URL);
    // A weboldal külön 1v1-toplistája ugyanazon a címen (pl. https://cs2hun.hu/1v1-toplista).
    this.leaderboardUrl = new URL(LEADERBOARD_PATH, this.pageUrl).toString();
    this.connectUrl = httpsUrl(options.connectUrl, DEFAULT_CONNECT_URL);
    this.title = clip(String(options.title ?? '').trim() || DEFAULT_TITLE, 80);
    this.queryInfo = options.queryInfo ?? defaultQueryInfo;
    this.queryPlayers = options.queryPlayers ?? defaultQueryPlayers;
    // Az ELO-toplista (arenaRatings.js): a kártyán a legjobb 3 játékos.
    this.ratings = options.ratings ?? null;
    this.topThree = [];
    // A kártya toplistája (top 10), a toplistás játékosok száma, a legutóbbi párbajok és az elmúlt 24 óra párbajai.
    this.board = { top: [], ranked: 0, latest: [], day: 0 };
    this.now = options.now ?? (() => Date.now());
    this.timer = null;
    this.firstRunTimer = null;
    this.inflight = null;
    this.cardInflight = null;
    this.failures = 0;
    this.lastCardKey = null;
    this.lastCardAt = 0;
    this.cardWarned = false;
    this.strayChecked = false;
    // A látott pályák (mapKey → { firstSeenAt, lastSeenAt }); null, amíg az adatbázisból be nem töltöttük.
    this.mapHistory = null;
    this.mapHistoryLoading = null;
    this.currentMapKey = null;
    this.mapHistoryWarned = false;
    this.mapNoting = null;
    // A szerver pályalistája ({ maps: [{ name, id }], at }); null, amíg az adatbázisból be nem töltöttük.
    this.mapRotation = null;
    this.mapRotationLoading = null;
    this.status = {
      state: 'unknown',
      info: null,
      players: [],
      checkedAt: null,
      lastOnlineAt: null,
      error: null,
    };
  }

  get configured() {
    return Boolean(this.address);
  }

  get displayAddress() {
    return this.address ? formatServerAddress(this.address) : null;
  }

  init() {
    if (this.timer || this.firstRunTimer) return;
    if (!this.configured) {
      const reason = this.rawAddress ? `érvénytelen ARENA_SERVER_ADDRESS (${clip(this.rawAddress, 60)})` : 'nincs megadva ARENA_SERVER_ADDRESS';
      console.log(`1v1 szerver: kikapcsolva (${reason}).`);
      return;
    }
    const card = this.statusChannelId ? `állapotkártya: <#${this.statusChannelId}>` : 'állapotkártya nélkül (nincs ARENA_STATUS_CHANNEL_ID)';
    console.log(`1v1 szerver: figyelés bekapcsolva (${this.displayAddress}, ${Math.round(this.intervalMs / 1000)} mp-enként, ${card}).`);
    this.firstRunTimer = setTimeout(() => {
      this.firstRunTimer = null;
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.intervalMs);
      this.timer.unref?.();
    }, FIRST_RUN_DELAY_MS);
    this.firstRunTimer.unref?.();
  }

  stop() {
    clearTimeout(this.firstRunTimer);
    clearInterval(this.timer);
    this.firstRunTimer = null;
    this.timer = null;
  }

  async tick() {
    await this.refresh();
    await this.refreshTopThree();
    await this.updateCard().catch((error) => this.noteCardFailure(error));
  }

  // Egy lekérdezés (az egyidejű kérések ugyanazt kapják).
  refresh() {
    if (!this.configured) return Promise.resolve(this.getStatus());
    if (!this.inflight) {
      this.inflight = this.refreshInternal().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async refreshInternal() {
    const checkedAt = this.now();
    try {
      const info = await this.queryInfo(this.address, { timeoutMs: QUERY_TIMEOUT_MS });
      // A játékoslista hiánya nem jelenti, hogy a szerver offline: ilyenkor csak a létszám látszik.
      const players = await this.queryPlayers(this.address, { timeoutMs: QUERY_TIMEOUT_MS }).catch(() => null);
      const wasOffline = this.status.state === 'offline';
      this.failures = 0;
      this.status = {
        state: 'online',
        info,
        players: Array.isArray(players) ? players : [],
        playersKnown: Array.isArray(players),
        checkedAt,
        lastOnlineAt: checkedAt,
        error: null,
      };
      if (wasOffline) console.log(`1v1 szerver: újra elérhető (${this.displayAddress}).`);
      // A pályalista (adatbázis-írás pályaváltáskor) nem lassítja és nem rontja el a lekérdezést.
      this.mapNoting = this.noteMap(info?.map, checkedAt).catch((error) => this.noteMapHistoryFailure(error));
    } catch (error) {
      this.failures += 1;
      const goesOffline = this.failures >= OFFLINE_AFTER_FAILURES || this.status.state !== 'online';
      // Csak az állapotváltás kerül a konzolra: online → offline, illetve ha már az első lekérdezés sem sikerül.
      if (goesOffline && this.status.state !== 'offline') {
        console.warn(`1v1 szerver: nem válaszol (${this.displayAddress}): ${error.message}`);
      }
      this.status = goesOffline
        ? { ...this.status, state: 'offline', info: null, players: [], playersKnown: false, checkedAt, error: error.message }
        : { ...this.status, checkedAt, error: error.message };
    }
    return this.getStatus();
  }

  // A kártya toplistája (a top 3 a weboldalnak is), a legutóbbi párbajok és a számok; adatbázis-hiba esetén az előző marad.
  async refreshTopThree() {
    if (!this.ratings) return;
    try {
      const top = await this.ratings.getLeaderboard(CARD_TOP);
      const [ranked, latest, day] = await Promise.all([
        this.ratings.countRanked?.() ?? top.length,
        this.ratings.getLatestDuels?.(CARD_DUELS) ?? [],
        this.ratings.countDuelsSince?.(this.now() - DAY_MS) ?? 0,
      ]);
      this.topThree = top.slice(0, 3);
      this.board = { top, ranked: Number(ranked) || 0, latest: Array.isArray(latest) ? latest : [], day: Number(day) || 0 };
    } catch {
      // marad az előző
    }
  }

  getStatus() {
    return { ...this.status, configured: this.configured, address: this.displayAddress };
  }

  // A kártyán megjelenő játékosok: név szerint üresek nélkül (még csatlakoznak), pontszám szerint csökkenőben (aréna
  // szerinti pontszámnál ez az aréna szerint növekvő: aréna 1 felül, mint a TAB-on).
  listedPlayers(status) {
    return status.players
      .map((player) => ({ ...player, label: cleanName(player.name) }))
      .filter((player) => player.label)
      .sort((a, b) => b.score - a.score || b.durationSeconds - a.durationSeconds);
  }

  // Az állapotkártya: kép nélküli, letisztult embed (2026-12-04). Fejléc: állapot · pálya · létszám; mezők: csatlakozás,
  // a szezon top 3-a rangképpel, és ha van, a most fent lévők (lábléc nélkül, 2026-12-05).
  buildView(status = this.getStatus()) {
    const embed = new EmbedBuilder().setTitle(this.title).setURL(this.pageUrl).setThumbnail(LOGO_URL);
    if (!status.configured) {
      embed
        .setColor(COLORS.unknown)
        .setDescription([
          'A közösség saját **1v1 aréna szervere** hamarosan indul.',
          'Párbajok egy az egy ellen, több arénában egyszerre: minden párbaj után rögtön jön a hozzád hasonló ELO-jú új ellenfél.',
          '',
          `-# A részleteket itt fogod látni, amint a szerver elindul: ${this.pageUrl}`,
        ].join('\n'));
      return { embeds: [embed], components: [] };
    }

    const info = status.info;
    const online = status.state === 'online' && info;
    const humans = online ? Math.max(0, info.players - info.bots) : 0;
    if (online) {
      embed.setColor(humans > 0 ? COLORS.online : COLORS.empty);
      embed.setDescription(`**Online**${info.passwordProtected ? ' · jelszavas' : ''} · ${clip(mapLabel(info.map) ?? info.map, 40)} · `
        + `${formatPlayerCount(humans, info.maxPlayers)} játékos${info.bots > 0 ? ` (+${info.bots} bot)` : ''}`);
    } else if (status.state === 'offline') {
      embed.setColor(COLORS.offline);
      embed.setDescription([
        '**Offline** – a szerver most nem válaszol.',
        ...(status.lastOnlineAt ? [`-# Utoljára elérhető: <t:${unix(status.lastOnlineAt)}:R>`] : []),
      ].join('\n'));
    } else {
      embed.setColor(COLORS.unknown).setDescription('Az állapot lekérdezése folyamatban…');
    }

    const fields = [{ name: 'Csatlakozás · CS2 konzol (~)', value: `\`\`\`connect ${this.displayAddress}\`\`\`` }];
    if (this.ratings) {
      const board = this.board.top.length ? this.board.top : this.topThree;
      // Az összekötött tag szerverbeli neve (a bot taglistájából), említés helyett.
      const members = this.client?.guilds?.cache?.get?.(this.guildId)?.members?.cache;
      const nameOf = (id) => {
        const member = members?.get?.(id);
        return member && !member.user?.bot ? (member.displayName ?? member.user?.globalName ?? member.user?.username ?? null) : null;
      };
      const top = board.slice(0, CARD_TOP).map((player, index) => {
        // A győzelem–vereség mérleg nem jelenik meg (a tulajdonos döntése, 2026-11-01); a rang a védett rang (arenaTiers.js).
        const tier = tierOf(player.elo, player.tier);
        return `\`${String(index + 1).padStart(2, ' ')}.\` ${playerLabel(player, nameOf)} · **${player.elo}** ELO · ${tier.name}`;
      });
      const minDuels = this.ratings.minDuels ?? 1;
      // Minimum nélkül (1 párbaj) nem kell magyarázni, mikor kerül fel valaki.
      const needs = minDuels > 1 ? ` · ${minDuels} párbaj után kerülsz fel` : '';
      fields.push({
        // A szezon neve nem látszik a kártyán (2026-12-05, a tulajdonos: „ne legyen ott sehol sem az, hogy: 1. szezon”).
        name: 'Toplista',
        value: top.length
          ? [...top, `-# ${Math.max(this.board.ranked, top.length)} játékos a toplistán${needs}`].join('\n')
          : (minDuels > 1 ? `Még senki sincs a listán: ${minDuels} párbaj után kerülsz fel.` : 'Még üres: az első párbajoddal felkerülsz.'),
      });
    }
    if (online) {
      const listed = this.listedPlayers(status);
      if (listed.length) {
        const lines = listed.slice(0, CARD_PLAYERS)
          .map((player, index) => [`\`${index + 1}.\` ${player.label}`, playerScoreLabel(player.score), formatDuration(player.durationSeconds)]
            .filter(Boolean).join(' · '));
        if (listed.length > CARD_PLAYERS) lines.push(`-# …és még ${listed.length - CARD_PLAYERS} játékos`);
        fields.push({ name: 'Most a szerveren', value: lines.join('\n') });
      }
    }
    if (this.ratings && this.board.latest.length) {
      const lines = this.board.latest.slice(0, CARD_DUELS).map((duel) => {
        const weapon = weaponLabel(duel.weapon);
        const extra = [weapon, duel.headshot ? 'fejlövés' : null].filter(Boolean).join(', ');
        const change = duel.rated ? ` · +${formatPoints(duel.gain)}` : '';
        return `**${cleanName(duel.winnerName) || 'Játékos'}** › ${cleanName(duel.loserName) || 'Játékos'}`
          + `${extra ? ` · ${extra}` : ''}${change} · <t:${unix(duel.occurredAt)}:R>`;
      });
      fields.push({ name: 'Legutóbbi párbajok', value: lines.join('\n') });
    }
    embed.addFields(fields);
    // A „Tudnivalók” rész 2026-12-04-én lekerült (a tulajdonos: „ez a tudnivalók rész nem kell”), 2026-12-05-én pedig az
    // alsó számok (párbajok 24 óra alatt, toplistán, szezon) és a „cs2hun.hu/1v1 · frissítve” lábléc (a tulajdonos képe:
    // „ezt a részt töröld, nem kell”; a toplistások száma a toplista alatt megmarad).
    return { embeds: [embed], components: [this.linkRow()] };
  }

  // A verseny bannerének csatolmányneve a verseny végéig, utána null (a kártya magától kép nélkülire vált).
  contestBanner(now = this.now()) {
    if (now >= CONTEST_END_MS) return null;
    return contestBannerName();
  }

  linkRow() {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Csatlakozás').setURL(this.connectUrl),
      // 2026-12-05 óta „Toplista”, és a weboldal külön 1v1-toplista oldalára visz (a tulajdonos: „csak annyit írni, hogy
      // Toplista, ami egyből a weboldalon az 1v1 aréna toplistájához vinne, ami egy külön oldal kéne legyen”).
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Toplista').setURL(this.leaderboardUrl),
    );
  }

  // A csatorna kártyája: egyetlen Components V2-es doboz, mint a bejelentések (2026-12-05, a tulajdonos kérése). Ugyanaz a
  // tartalom, mint a buildView embedjében (az /szerver parancs azt használja): a verseny alatt felül a banner teljes
  // szélességben, alatta a cím és az állapot (mellettük a szerver logója), a részek (csatlakozás, toplista, fent lévők, párbajok) vékony elválasztóval,
  // alul a gombok. A banner a felhívás PNG-je csatolmányként; `existing` a szerkesztett kártya: ha már rajta van ugyanez a
  // kép, csak megtartjuk (attachments: [{ id }]), különben feltöltjük. Más csatolmány nem marad a kártyán.
  buildCardPayload(status = this.getStatus(), { existing = null } = {}) {
    const view = this.buildView(status);
    const data = view.embeds[0].toJSON();
    const container = new ContainerBuilder();
    if (Number.isInteger(data.color)) container.setAccentColor(data.color);
    const banner = this.contestBanner();
    const files = [];
    const attachments = [];
    if (banner) {
      container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${banner}`).setDescription('1v1 Aréna verseny: a top 3 skint nyer'),
      ));
      const kept = existing?.attachments?.find?.((attachment) => attachment.name === banner);
      if (kept) attachments.push({ id: kept.id });
      else files.push(new AttachmentBuilder(fs.readFileSync(CONTEST_BANNER_FILE), { name: banner, description: '1v1 Aréna verseny' }));
    }
    const text = (content) => new TextDisplayBuilder().setContent(content);
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(text([`## ${data.title}`, data.description].filter(Boolean).join('\n')))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(LOGO_URL).setDescription('Az 1v1 Aréna logója')));
    for (const field of data.fields ?? []) {
      container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
      container.addTextDisplayComponents(text(`**${field.name}**\n${field.value}`));
    }
    if (view.components.length) container.addActionRowComponents(this.linkRow());
    return { components: [container], flags: MessageFlags.IsComponentsV2, files, attachments };
  }

  // A kártya „tartalma” a frissítés ideje nélkül: ha ez nem változik, a kártyát nem kell szerkeszteni.
  cardKey(status) {
    return JSON.stringify({
      state: status.state,
      map: status.info?.map ?? null,
      players: status.info ? status.info.players - status.info.bots : null,
      max: status.info?.maxPlayers ?? null,
      bots: status.info?.bots ?? null,
      locked: status.info?.passwordProtected ?? null,
      list: this.listedPlayers(status).slice(0, MAX_LISTED_PLAYERS).map((player) => [player.label, player.score, Math.floor(player.durationSeconds / 60)]),
      lastOnlineAt: status.state === 'offline' ? status.lastOnlineAt : null,
      top: (this.board.top.length ? this.board.top : this.topThree)
        .map((player) => [player.steamId64, player.elo, player.tier, player.discordId, player.name]),
      ranked: this.board.ranked,
      day: this.board.day,
      latest: this.board.latest.map((duel) => [duel.winnerId, duel.loserId, duel.occurredAt, duel.gain]),
      season: this.ratings?.currentSeason?.()?.label ?? null,
      banner: this.contestBanner(),
    });
  }

  updateCard({ force = false } = {}) {
    if (!this.cardInflight) {
      this.cardInflight = this.updateCardInternal({ force }).finally(() => {
        this.cardInflight = null;
      });
    }
    return this.cardInflight;
  }

  async updateCardInternal({ force }) {
    if (!this.configured || !this.statusChannelId) return { status: 'disabled' };
    const status = this.getStatus();
    if (status.state === 'unknown') return { status: 'waiting' };
    const key = this.cardKey(status);
    const now = this.now();
    if (!force && key === this.lastCardKey && now - this.lastCardAt < CARD_REFRESH_MS) {
      return { status: 'unchanged' };
    }

    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) return { status: 'missing_guild' };
    // A toplista említéseihez a teljes taglista (memberDirectory: guildenként egy közös, ritkán frissülő lekérés).
    await ensureMemberDirectory(guild).catch(() => false);
    const channel = guild.channels.cache.get(this.statusChannelId)
      ?? await Promise.resolve(guild.channels.fetch?.(this.statusChannelId)).catch(() => null);
    if (!channel?.isTextBased?.()) {
      throw new Error(`az állapotkártya csatornája (${this.statusChannelId}) nem található vagy nem szöveges.`);
    }

    const stateKey = `arena_status_card:${guild.id}`;
    const state = await getJsonState(stateKey).catch((error) => {
      if (isDatabaseUnavailableError(error)) throw error;
      return null;
    });
    const payload = (existing) => ({ ...this.buildCardPayload(status, { existing }), allowedMentions: { parse: [] } });

    let message = null;
    if (state?.messageId && state.channelId === channel.id) {
      try {
        message = await channel.messages.fetch(state.messageId);
      } catch (error) {
        // Csak ha a kártyát tényleg törölték, jöhet új; átmeneti hibánál (hálózat, Discord-kimaradás) a következő körben
        // újra próbálja. 2026-12-04: egy átmeneti hiba után új kártya ment ki, a régi pedig tovább frissült – két kártya.
        if (error?.code !== UNKNOWN_MESSAGE) throw error;
      }
      // Új kinézetnél, és ha az ELO-magyarázat (services/arenaEloGuide.js) a kártya alatt van, a kártya újra kimegy: a
      // magyarázat után jön (a tulajdonos, 2026-12-16: „ez után jöjjön csak a CS2 HUN 1V1 ARÉNA rész”).
      const reason = !message ? null
        : state.layout !== CARD_LAYOUT_VERSION ? 'új kinézettel újra kiküldve'
          : (await this.guideBelow(guild.id, channel.id, message.id)) ? 'újra kiküldve az ELO-magyarázat alá' : null;
      if (reason) {
        // Előbb a régi kerül le (ha nem sikerül, a következő körben újra próbálja), így sosem lesz kint két kártya.
        try {
          await message.delete();
        } catch (error) {
          if (error?.code !== UNKNOWN_MESSAGE) throw error;
        }
        message = null;
        console.log(`1v1 szerver: az állapotkártya ${reason}.`);
      }
    }
    const posted = !message;
    if (message) {
      try {
        await message.edit(payload(message));
      } catch (error) {
        // Ha a Discord a megtartott csatolmányra hivatkozó tartalmat elutasítja (Invalid Form Body), egyszer újrafeltöltéssel
        // próbáljuk; más (hálózati, átmeneti) hibánál a következő kör próbálja újra.
        if (error?.code !== INVALID_FORM_BODY || !message.attachments?.size) throw error;
        console.warn(`1v1 szerver: a kártya szerkesztése a megtartott bannerrel nem sikerült (${error.message}); újrafeltöltés.`);
        await message.edit(payload(null));
      }
      // Ha valaki a kártyán a „beágyazások eltávolítása” gombra kattintott, a Discord az embedet elrejti, és a szerkesztés
      // sem hozza vissza (2026-12-04: a csatornában csak a két gomb látszott): visszakapcsoljuk.
      if (message.flags?.has?.(MessageFlags.SuppressEmbeds)) {
        await message.suppressEmbeds(false);
        console.log('1v1 szerver: az állapotkártya embedje el volt rejtve; visszakapcsolva.');
      }
    } else {
      message = await channel.send(payload(null));
      try {
        await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, postedAt: now, layout: CARD_LAYOUT_VERSION });
      } catch (error) {
        // Ha az új kártya azonosítója nem menthető, ne maradjon kint egy gazdátlan (frissülni nem fogó) példány.
        await message.delete().catch(() => {});
        throw error;
      }
      // Ha a csatorna megváltozott, a régi kártya ne maradjon ott elavultan.
      if (state?.messageId && state.channelId && state.channelId !== channel.id) {
        const oldChannel = guild.channels.cache.get(state.channelId);
        const oldMessage = await Promise.resolve(oldChannel?.messages?.fetch(state.messageId)).catch(() => null);
        await oldMessage?.delete().catch(() => {});
      }
    }
    this.lastCardKey = key;
    this.lastCardAt = now;
    // Indítás után egyszer (és új kártya után mindig): a bot korábbi, ottfelejtett kártyái lekerülnek.
    if (posted || !this.strayChecked) {
      this.strayChecked = true;
      await this.removeStrayCards(channel, message.id);
    }
    if (this.cardWarned) {
      console.log('1v1 szerver: az állapotkártya frissítése helyreállt.');
      this.cardWarned = false;
    }
    return { status: posted ? 'posted' : 'updated', messageId: message.id };
  }

  // Az ELO-magyarázat ugyanebben a csatornában, a kártya alatt (újabb üzenet: nagyobb Discord-azonosító)? Hibánál nem.
  async guideBelow(guildId, channelId, cardId) {
    const guideId = await require('./arenaEloGuide').trackedGuideId(guildId, channelId).catch(() => null);
    if (!/^\d{1,25}$/.test(String(guideId ?? '')) || !/^\d{1,25}$/.test(String(cardId ?? ''))) return false;
    return BigInt(guideId) > BigInt(cardId);
  }

  // A csatorna legutóbbi üzenetei közül a bot minden más állapotkártyája törlődik (csak a sajátja, csak az 1v1 kártya).
  async removeStrayCards(channel, keepId) {
    const botId = this.client.user?.id;
    if (!botId) return 0;
    const recent = await Promise.resolve(channel.messages.fetch({ limit: STRAY_SCAN_LIMIT })).catch(() => null);
    if (!recent?.values) return 0;
    // A régi, kisbetűs cím is (2026-12-05 előtt), hogy az akkori, ottfelejtett kártyák is lekerüljenek.
    const titles = new Set([this.title, DEFAULT_TITLE, 'CS2 HUN 1v1 Aréna']);
    let removed = 0;
    for (const message of recent.values()) {
      if (message.id === keepId || message.author?.id !== botId) continue;
      if (!isCardMessage(message, titles)) continue;
      // eslint-disable-next-line no-await-in-loop
      if (await message.delete().then(() => true).catch(() => false)) removed += 1;
    }
    if (removed > 0) console.log(`1v1 szerver: ${removed} korábbi, ottfelejtett állapotkártya törölve (csak egy maradt).`);
    return removed;
  }

  noteCardFailure(error) {
    if (this.cardWarned || isDatabaseUnavailableError(error)) return;
    this.cardWarned = true;
    console.warn(`1v1 szerver: az állapotkártya nem frissíthető: ${error.message}`);
  }

  // --- A látott pályák -----------------------------------------------------------------------------------------------

  async loadMapHistory() {
    if (this.mapHistory) return this.mapHistory;
    if (!this.mapHistoryLoading) {
      this.mapHistoryLoading = getJsonState(MAP_HISTORY_KEY)
        .then((stored) => {
          const history = {};
          const entries = stored && typeof stored === 'object' && stored.maps && typeof stored.maps === 'object' ? stored.maps : {};
          for (const [key, value] of Object.entries(entries)) {
            if (mapKey(key) !== key || !Number.isFinite(value?.lastSeenAt)) continue;
            history[key] = {
              firstSeenAt: Number.isFinite(value.firstSeenAt) ? value.firstSeenAt : value.lastSeenAt,
              lastSeenAt: value.lastSeenAt,
            };
          }
          this.mapHistory = history;
          return history;
        })
        .finally(() => {
          this.mapHistoryLoading = null;
        });
    }
    return this.mapHistoryLoading;
  }

  // Egy sikeres lekérdezés pályája. Csak új pályánál vagy pályaváltáskor ír az adatbázisba (15 percenként legfeljebb
  // egyszer, nem minden lekérdezésnél); az adatbázis kiesése a figyelést nem akasztja meg.
  async noteMap(rawMap, at) {
    const key = mapKey(rawMap);
    if (!key) return;
    let history;
    try {
      history = await this.loadMapHistory();
      // A szerver pályalistája is (a weboldalnak), újraindítás után az első lekérdezéskor.
      if (!this.mapRotation) await this.loadMapRotation().catch(() => null);
    } catch (error) {
      this.noteMapHistoryFailure(error);
      return;
    }
    const known = history[key];
    const changed = this.currentMapKey !== key;
    this.currentMapKey = key;
    history[key] = { firstSeenAt: known?.firstSeenAt ?? at, lastSeenAt: at };
    if (known && !changed) return;
    this.pruneMapHistory(at);
    try {
      await setJsonState(MAP_HISTORY_KEY, { maps: this.mapHistory });
    } catch (error) {
      this.noteMapHistoryFailure(error);
    }
  }

  pruneMapHistory(now) {
    const history = this.mapHistory ?? {};
    const entries = Object.entries(history)
      .filter(([, value]) => now - value.lastSeenAt <= MAP_HISTORY_MAX_AGE_MS)
      .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt)
      .slice(0, MAP_HISTORY_MAX);
    this.mapHistory = Object.fromEntries(entries);
  }

  noteMapHistoryFailure(error) {
    if (this.mapHistoryWarned || isDatabaseUnavailableError(error)) return;
    this.mapHistoryWarned = true;
    console.warn(`1v1 szerver: a látott pályák nem menthetők: ${error.message}`);
  }

  async loadMapRotation() {
    if (this.mapRotation) return this.mapRotation;
    if (!this.mapRotationLoading) {
      this.mapRotationLoading = getJsonState(MAP_ROTATION_KEY)
        .then((stored) => {
          this.mapRotation = { maps: cleanRotation(stored?.maps), at: Number.isFinite(stored?.at) ? stored.at : null };
          return this.mapRotation;
        })
        .finally(() => {
          this.mapRotationLoading = null;
        });
    }
    return this.mapRotationLoading;
  }

  // A plugin jelzése: a szerver mostani pályalistája. Csak változáskor ír az adatbázisba. Üres listát nem fogad el
  // (pl. a fájl épp íródik): ilyenkor a régi marad.
  async noteRotation(rawMaps, at = this.now()) {
    const maps = cleanRotation(rawMaps);
    if (!maps.length) return false;
    let current;
    try {
      current = await this.loadMapRotation();
    } catch (error) {
      this.noteMapHistoryFailure(error);
      current = null;
    }
    const same = current && JSON.stringify(current.maps) === JSON.stringify(maps);
    this.mapRotation = { maps, at };
    if (same) return true;
    console.log(`1v1 szerver: a pályalista frissült (${maps.length} pálya): ${maps.map((entry) => entry.name).join(', ')}.`);
    try {
      await setJsonState(MAP_ROTATION_KEY, this.mapRotation);
    } catch (error) {
      this.noteMapHistoryFailure(error);
    }
    return true;
  }

  // A weboldal pályalistája. Ha a plugin már elküldte a szerver pályalistáját, akkor csak azok (a mostani gyűjtemény),
  // az utolsó látással, ha volt (különben lastSeenAt: null); ha még nem, az elmúlt 30 napban látott pályák. Olvasható
  // névvel, név szerint, egy név egyszer (két változat ugyanazzal a névvel a legutóbb látottként). A most futó pályát a
  // weboldal az élő adatból jelöli.
  recentMaps(now = this.now()) {
    const seen = new Map();
    for (const [key, value] of Object.entries(this.mapHistory ?? {})) {
      const lastSeenAt = key === this.currentMapKey && this.status.state === 'online' ? Math.max(value.lastSeenAt, this.status.checkedAt ?? 0) : value.lastSeenAt;
      seen.set(key, lastSeenAt);
    }
    const byLabel = new Map();
    const keep = (name, lastSeenAt) => {
      const label = mapLabel(name) ?? name;
      const previous = byLabel.get(label);
      if (!previous || (previous.lastSeenAt ?? -1) < (lastSeenAt ?? -1)) byLabel.set(label, { name, label, lastSeenAt });
    };
    const rotation = this.mapRotation?.maps ?? [];
    if (rotation.length) {
      // A gyűjtemény neve a Workshop-címből készül, a futó pályáé a fájlnévből: ha a kettő eltér, az olvasható név köti össze.
      const seenByLabel = new Map();
      for (const [key, lastSeenAt] of seen) {
        const label = mapLabel(key) ?? key;
        if ((seenByLabel.get(label) ?? -1) < lastSeenAt) seenByLabel.set(label, lastSeenAt);
      }
      for (const { name } of rotation) keep(name, seen.get(name) ?? seenByLabel.get(mapLabel(name) ?? name) ?? null);
    } else {
      for (const [key, lastSeenAt] of seen) {
        if (now - lastSeenAt <= MAP_HISTORY_MAX_AGE_MS) keep(key, lastSeenAt);
      }
    }
    return [...byLabel.values()]
      .sort((a, b) => a.label.localeCompare(b.label, 'hu'))
      .slice(0, MAP_LIST_MAX);
  }

  // Igaz, ha a pályalista a szerver mostani pályáiból jön (nem az elmúlt 30 nap látott pályáiból).
  mapsFromRotation() {
    return Boolean(this.mapRotation?.maps?.length);
  }

  // A weboldalnak (cs2hun.hu/1v1): csak a létszám, a pálya és a cím – játékosnevek nélkül.
  toSnapshot() {
    if (!this.configured) return null;
    const status = this.getStatus();
    const info = status.state === 'online' ? status.info : null;
    return {
      address: this.displayAddress,
      state: status.state,
      name: info ? clip(info.name, 80) : null,
      map: info ? clip(info.map, 40) : null,
      // Olvasható pályanév (pl. „Forgotten Yard” a „forgottenyard_arenas” helyett); a weboldal ezt mutatja.
      mapLabel: info ? mapLabel(info.map) : null,
      players: info ? Math.max(0, info.players - info.bots) : null,
      maxPlayers: info ? info.maxPlayers : null,
      checkedAt: status.checkedAt,
      lastOnlineAt: status.lastOnlineAt,
    };
  }
}

// A bot állapotszövege az 1v1 Aréna reklámjával (a tulajdonos kérése, 2026-12-01: „az 1v1 aréna IP-címét kell promóznunk”).
// 2026-12-22 óta (kérése: letisztult, ne vágódjon le) „1v1 · 5/20 · <cím>”, üres vagy nem elérhető szervernél „1v1 Aréna · <cím>”.
// A Discord taglistája egy sort mutat, kb. 187 képpontot: ennél hosszabb szövegnél (pl. „connect”, „15 online”) a cím vége
// levágódna. A profilkártya két sorba töri: az első a létszám, a második a cím. Foglalt helyen lévőkkel is legfeljebb „20/20”.
// Érvénytelen vagy hiányzó címnél null (ilyenkor marad az évszakos szöveg).
function arenaPromoText(rawAddress, status = null) {
  let address = null;
  try {
    const parsed = parseServerAddress(rawAddress);
    address = parsed ? formatServerAddress(parsed) : null;
  } catch {
    address = null;
  }
  if (!address) return null;
  const info = status?.state === 'online' ? status.info : null;
  const humans = info ? Math.max(0, (Number(info.players) || 0) - (Number(info.bots) || 0)) : 0;
  if (humans === 0) return `1v1 Aréna · ${address}`;
  const max = Math.max(0, Number(info.maxPlayers) || 0);
  return `1v1 · ${max > 0 ? `${Math.min(humans, max)}/${max}` : `${humans} online`} · ${address}`;
}

module.exports = {
  arenaPromoText,
  ArenaServerService,
  WEAPONS,
  formatPlayerCount,
  cleanName,
  plainPlayerName,
  playerLabel,
  _internal: { cleanName, formatDuration, mapKey, cleanRotation, arenaOfScore, playerScoreLabel },
};
