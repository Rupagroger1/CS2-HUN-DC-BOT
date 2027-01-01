// Csapattárs-kereső.
//
// Hogyan használják a tagok: bárhol kiadják a `/csapattárs mód:…` parancsot (a mód kötelező), kitöltenek egy űrlapot (hány társ
// kell, a rangjuk, kiket várnak, mikor, megjegyzés), és a bot kiírja a keresést a mód csatornájába. Menü, lista vagy kitett panel
// nincs: minden a hirdetés gombjain történik.
// A hirdetés (lfgCard.js: Components V2 kártya) követi a jelentkezőket (létszámsáv, névsor rangokkal) és azt a hangszobát,
// ahol a kereső épp ül; a „Csatlakozom / Kilépek / Kezelés” gombok működnek (a lezárás, szerkesztés stb. a Kezelés privát
// panelén), és ha megvan a csapat, a bot privát (csak a csapattagoknak belépős) hangszobát nyit. Ha a kereső ekkor már egy
// csapat-szobában ül (ideiglenes „Csapat N” szoba a mód kategóriájában), a csapat oda hívódik, nem nyílik új szoba.
// A privát nézetek (kezelés, megerősítések) az lfgViews.js-ben vannak.
//
// Rangok: a szerver Onboarding-jából jönnek (lfgRanks.js): a bot felismeri a kereső rangját a rangjai alapján, rang szerinti
// keresésnél a „hasonló rang” tartományból legfeljebb két rangot pingel (a kereső rangját és a hozzá legközelebbit), egyébként a
// játékmód rangját (@Premier stb.; lásd computePings), és a jelentkezőnél figyelmeztet, ha a rangja kívül esik a keresett
// tartományon. A feliratkozott tagok („Szólj, ha keresnek”, lfgAlerts.js) privát üzenetet kapnak a hozzájuk illő keresésekről.
//
// Tárolás: minden hirdetés az `lfg_posts` táblában él (újraindítás-biztos). A tag-lista és a hirdetés részletei
// (rangtartomány, pingek, időpont, a kereső szobája) a `members_json` oszlopban egy JSON-objektumként vannak (v2 formátum);
// a régi, egyszerű azonosító-tömb formátumot is érti. A csatornák felülírása az app_state-ben (lfg_config) marad.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { version: discordVersion } = require('discord.js');
const { initDatabase, getJsonState, isDatabaseUnavailableError, setJsonState } = require('../database');
const { resolveSuspendedRole } = require('./accountQuarantine');
const {
  LfgRankDirectory,
  computeRange,
  detectRank,
  findEntryByKey,
  findEntryByNumber,
  isRankInRange,
} = require('./lfgRanks');
const {
  HOUR_MS,
  MINUTE_MS,
  buildWhenOptions,
  resolveWhen,
} = require('./lfgTime');
const { MAX_NOTE_LENGTH, sanitizeNote } = require('./lfgText');
const { ADMIN_ROLE_IDS, FOADMIN_ROLE_IDS, STAFF_LEVELS, resolveMemberStaffLevel } = require('./commandAccess');
const {
  LEGACY_PREFIX,
  MODES,
  PREFIX,
  STATUS,
  clip,
  isActive,
  isRanked,
  filledSeats,
  friendSeats,
  joinerCount,
  joinersFull,
  messageUrlFor,
  roomUrlFor,
  seatedMates,
  stillNeeded,
} = require('./lfgModes');
const { buildAdCard, imageData, isCompact, publicPost } = require('./lfgCard');
const { renderLobbyCard } = require('./lfgLobbyCard');
const { PraiseFlow } = require('./praiseFlow');
const { praiseCounts } = require('./praiseStore');
const { ensureLfgIcons, withIcon } = require('./lfgIcons');
const { ensurePremierPlates } = require('./premierPlates');
const {
  MEMBER_ALLOW,
  allowOptions,
  buildRoomOverwrites,
  isRoomPrivate,
  missingStaffGrants,
  parentMemberOverwriteIds,
  resolveParent,
} = require('./lfgRoomPermissions');
const {
  MAX_LIST_ENTRIES,
  buildCloseConfirmView,
  buildCreatedView,
  buildJoinConfirmView,
  buildAlertMessage,
  buildAlertSettingsView,
  buildManageView,
  buildSwitchConfirmView,
  plainName,
} = require('./lfgViews');
const { absorbMates, applyMates, declineMate, keepOneSeatOpen, matesChanged, noteRoomFull, roomFullDue } = require('./lfgRoomMates');
const { ROLE_PING_COOLDOWN_MS, rolePingLedger } = require('./rolePingLedger');
const { buildRoleRouting } = require('./lfgRouting');
const { applyRoleMentionLock, parseLockMode, roleEditMode } = require('./lfgRoleLock');
const { syncAutoModRule } = require('./lfgAutoMod');
const { LfgAlerts, MAX_ALERTS_PER_SEARCH } = require('./lfgAlerts');
const { LfgPanels, ROOM_PANEL_HINT, SEEK_ACTION, VOICE_ACTION, isPanelMessage, roomLinkRow } = require('./lfgPanels');

const SWEEP_INTERVAL_MS = MINUTE_MS;
const NEW_SEARCH_COOLDOWN_MS = 2 * MINUTE_MS;
const ROLE_LOCK_FIRST_RUN_MS = 20 * 1000;
const ROLE_LOCK_INTERVAL_MS = 30 * MINUTE_MS;
const MAX_LIFETIME_MS = 18 * HOUR_MS;
const EXTEND_STEP_MS = HOUR_MS;
// Amíg a kereső hangcsatornában ül (nem az AFK-ban), a keresése nem jár le (legfeljebb MAX_LIFETIME_MS-ig). Ha kilép, és a
// lejárat addigra elmúlt vagy közel van, ennyi ideje marad még (egy gyors újracsatlakozás így nem zárja le a keresést).
const VOICE_LEAVE_GRACE_MS = 10 * MINUTE_MS;
// Hangszoba-élettartam: a szobát, amelybe még senki nem lépett be, ennyi ideig tartjuk meg (időponthoz kötött csapatnál az
// időpont után számítva, legfeljebb ROOM_UNUSED_SCHEDULED_MAX_MS-ig). A percenkénti takarítás miatt a törlés 1–2 perc után
// történik. A már használt szoba viszont, amint mindenki kilépett belőle, szinte azonnal törlődik, mint a többi ideiglenes
// hangszoba (a tulajdonos kérése, 2026-12-29).
const ROOM_UNUSED_MS = MINUTE_MS;
const ROOM_UNUSED_SCHEDULED_MAX_MS = 12 * HOUR_MS;
const ROOM_EMPTIED_DELAY_MS = 800;
// Gombos csapatkereső (lfgPanels.js): a kereséssel együtt nyíló szoba ennyi ideig várja az első belépőt (a tulajdonos kérése, 2026-12-27);
// a hirdetés marad, és a következő jelentkezőnek új szoba nyílik. A kész csapatot ROOM_UNUSED_MS-ig várja.
const SEARCH_ROOM_HOLD_MS = MINUTE_MS;
const KEEP_FINISHED_POSTS_MS = 45 * 24 * HOUR_MS;
const VERIFY_MESSAGE_EVERY_MS = 10 * MINUTE_MS;
const FACEIT_LOOKUP_TIMEOUT_MS = 2500;
// Az űrlap megnyitása előtti ellenőrzésre ennyit várunk (az űrlapnak 3 másodpercen belül meg kell nyílnia).
const PRECHECK_TIMEOUT_MS = 1500;
// A kereső szobaváltásait ennyi idő után követi a hirdetés (az „➕ létrehozás” csatornán átmenő ugrás ne villogjon).
const OWNER_ROOM_DEBOUNCE_MS = 3000;
// A jelentkező átrakására a kereső hangszobájába legfeljebb ennyit várunk (utána a link marad).
const MOVE_TIMEOUT_MS = 4000;
// A lezárt hirdetések kártyájának elrendezése. Ha változik, induláskor a bot egyszer, lassan (kártyánként várakozva) az új
// elrendezésre frissíti a korábban lezárt hirdetéseket is (legfeljebb a legutóbbi ARCHIVE_REFRESH_LIMIT darabot).
// 3: 2026-11-29, a lezárt kártya tömör összefoglaló lett (lfgCard.js). 4: 2026-12-29, keskeny képcsík a közös arculattal.
const CARD_LAYOUT_VERSION = 4;
// A lobbi-kép (lfgLobbyCard.js) neve a hirdetés csatolmányai között, és hogy legfeljebb mennyit várunk a rajzolására (utána a
// szöveges létszámsáv marad, a hirdetés nem késik).
const LOBBY_FILE = 'lobbi.png';
const LOBBY_RENDER_TIMEOUT_MS = 4000;
// A weboldalra küldött nyitott keresések legnagyobb száma (a /api/live mérete miatt).
const PUBLIC_LIMIT = 10;
const ARCHIVE_REFRESH_LIMIT = 300;
const ARCHIVE_REFRESH_START_MS = 2 * MINUTE_MS;
const ARCHIVE_REFRESH_DELAY_MS = 1500;
// A parancs belső neve: a kártyán ezzel lesz kattintható a /csapattárs (</csapattars:azonosító>).
const COMMAND_NAME = 'csapattars';
const CONFIG_CACHE_MS = 30 * 1000;
// A lezárt kártyák törlése (a tulajdonos kérése, 2027-01-01: a szobában az maradjon, amihez csatlakozni lehet). A lejárt, lezárt és
// lecserélt keresés ennyi ideig látszik még; az összeállt csapat kártyája a hangszobája végétől számítva.
const CLOSED_CARD_KEEP_MS = 5 * MINUTE_MS;
const FULL_CARD_KEEP_MS = HOUR_MS;
const CARD_REMOVE_DELAY_MS = 1500; // két törlés között, hogy a Discord korlátait ne terhelje
const CARD_REMOVE_ATTEMPTS = 5; // ennyi sikertelen próba után a következő indulásig békén hagyja
// Az adatbázisban már nem szereplő, régi kártyák egyszeri törlése: csak a biztosan régi üzenetekhez nyúl.
const ORPHAN_CARD_MIN_AGE_MS = 24 * HOUR_MS;
const ORPHAN_SCAN_MAX_PAGES = 200;
// 2: 2027-01-01, a kártyák mellett a régi értesítések is törlődnek (a módok szobáit újra végignézi).
const ORPHAN_SCAN_VERSION = 2;
// A bot nyilvános értesítései egy keresésről: „🎉 Megvan a csapat!” és „🔔 … még N játékos kell!”.
const NOTICE_PATTERN = /^(🎉 \*\*Megvan a csapat!\*\*|🔔 [^\n]*: még \*\*\d+\*\* játékos kell!)/u;
const NOTICE_DELETE_MS = 20 * 1000;
const REJOIN_COOLDOWN_MS = MINUTE_MS;
const BUMP_COOLDOWN_MS = 20 * MINUTE_MS;
const MAX_BUMPS = 3;
// Egy rang szerinti keresés legfeljebb ennyi rangot pingel (a kereső rangját és a hozzá legközelebbit).
const MAX_RANK_PINGS = 2;
// A „Szólj, ha keresnek” privát üzenetei között ennyit vár a bot (a Discord korlátai miatt).
const ALERT_GAP_MS = 400;
const ROOM_ALERT_COOLDOWN_MS = 15 * MINUTE_MS;
// Egy elakadt hirdetés-frissítést a takarítás (percenként) ennyiszer próbál újra, utána feladja.
const MAX_EDIT_RETRIES = 5;
const TIMED_OUT = Symbol('timed-out');
// A megszűnt menü, lista és kitett panel gombjai és menüi (lásd route()).
const RETIRED_ACTIONS = new Set(['start', 'hub', 'list', 'lfmode', 'lfcompat', 'mine', 'panel', 'pick']);

const SCOPE_LABELS = {
  similar: 'Hasonló rangút',
  any: 'Bármilyet',
  same: 'Pontosan ugyanolyat',
};

// --- Segédek ---

function ephemeral(content, extra = {}) {
  return { content, flags: MessageFlags.Ephemeral, ...extra };
}

function logError(scope, error) {
  // Adatbázis-kiesésnél (pl. a percenkénti takarításnál) az adatbázis-modul egyszer, összesítve jelez.
  if (isDatabaseUnavailableError(error)) return;
  console.error(`Csapatkereső: ${scope}: ${error?.message ?? error}`);
}

// Az interakció már nem válaszolható (lejárt a 3 másodperc / a token): ilyenkor nincs mit tenni, és nem is hiba.
function isStaleInteraction(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 10062 || code === 40060) return true;
  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('unknown interaction') || message.includes('already been acknowledged') || message.includes('invalid webhook token');
}

// A Discord a kérés tartalmát utasította el (400 / „Invalid Form Body”), nem jogosultság vagy hiányzó csatorna miatt.
function isRejectedContent(error) {
  return error?.status === 400 || error?.code === 50035;
}

// Egy feladat eredménye, de legfeljebb `ms` ideig várunk rá (TIMED_OUT, ha lassú). A feladat hibája is TIMED_OUT-ot ad.
function raceTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
    timer.unref?.();
  });
  return Promise.race([Promise.resolve(promise).catch(() => TIMED_OUT), timeout]).finally(() => clearTimeout(timer));
}

function parseState(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw ?? '[]');
  } catch {
    parsed = [];
  }
  // Régi (v1) formátum: egyszerű azonosító-tömb.
  if (Array.isArray(parsed)) {
    return { members: parsed.map((id) => ({ id: String(id) })), meta: {} };
  }
  const members = (Array.isArray(parsed?.members) ? parsed.members : [])
    .filter((member) => member && member.id)
    .map((member) => ({
      id: String(member.id),
      rankKey: member.rankKey ?? null,
      rankLabel: member.rankLabel ?? null,
      rankEmoji: member.rankEmoji ?? null,
      rankIndex: Number.isInteger(member.rankIndex) ? member.rankIndex : null,
      joinedAt: Number(member.joinedAt) || null,
      name: member.name ?? null,
      avatar: typeof member.avatar === 'string' ? member.avatar : null,
      ...(member.seat === 'friend' ? { seat: 'friend' } : {}),
    }));
  const meta = parsed?.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
  return { members, meta };
}

function serializeState(post) {
  return JSON.stringify({ v: 2, members: post.members, meta: post.meta });
}

function toPost(row) {
  if (!row) return null;
  const { members, meta } = parseState(row.members_json);
  const ownerId = String(row.owner_id);
  if (!members.some((member) => member.id === ownerId)) members.unshift({ id: ownerId });
  return {
    id: Number(row.id),
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    messageId: row.message_id ? String(row.message_id) : null,
    ownerId,
    mode: String(row.mode),
    teamSize: Number(row.team_size),
    wanted: Number(row.missing),
    members,
    meta,
    rankText: row.rank_text ?? null,
    whenLabel: row.when_label ?? null,
    note: row.note ?? null,
    status: String(row.status),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    closedAt: row.closed_at != null ? Number(row.closed_at) : null,
    roomChannelId: row.room_channel_id ? String(row.room_channel_id) : null,
    roomCreatedAt: row.room_created_at != null ? Number(row.room_created_at) : null,
    roomDeletedAt: row.room_deleted_at != null ? Number(row.room_deleted_at) : null,
  };
}

// Meddig vár a még üresen álló szoba: a létrehozástól számított ROOM_UNUSED_MS; ha a csapat időpontra szerveződött, az
// időpont utáni ROOM_UNUSED_MS (de legfeljebb ROOM_UNUSED_SCHEDULED_MAX_MS a létrehozástól).
function roomUnusedDeadline(post) {
  const created = Number(post.roomCreatedAt ?? 0);
  let deadline = created + ROOM_UNUSED_MS;
  const startsAt = Number(post.meta?.startsAt ?? 0);
  if (post.meta?.whenKind === 'at' && startsAt) {
    deadline = Math.max(deadline, Math.min(startsAt + ROOM_UNUSED_MS, created + ROOM_UNUSED_SCHEDULED_MAX_MS));
  }
  return deadline;
}

// A csapatnak szóló rövid magyarázat a szoba élettartamáról (a kereső saját szobájára nem vonatkozik: azt a bot nem kezeli).
function roomRuleNote(post) {
  if (post.meta?.roomShared) return '';
  const startsAt = Number(post.meta?.startsAt ?? 0);
  const unused = post.meta?.whenKind === 'at' && startsAt && startsAt > Date.now()
    ? `Ha a megbeszélt időpont (<t:${Math.floor(startsAt / 1000)}:t>) után 1 percen belül senki nem lép be, a szoba törlődik`
    : 'Ha 1 percen belül senki nem lép be, a szoba törlődik';
  return `-# ${unused}; ha mindenki kilép belőle, azonnal törlődik.`;
}

// Mikortól törölhető a hirdetés üzenete (null: még nem; nyitott keresés, vagy kész csapat élő hangszobával).
function cardRemovalAt(post) {
  if (post.status === STATUS.OPEN) return null;
  const closedAt = Number(post.closedAt) || Number(post.expiresAt) || Number(post.createdAt);
  if (post.status !== STATUS.FULL) return closedAt + CLOSED_CARD_KEEP_MS;
  if (post.roomChannelId && !post.roomDeletedAt) return null;
  // Időpontra szerveződött csapatnál a kártya az időpont előtt nem tűnik el (a Kezelés gombjával nyithatnak szobát).
  const startsAt = post.meta?.whenKind === 'at' ? Number(post.meta.startsAt) || 0 : 0;
  return Math.max(closedAt, Number(post.roomDeletedAt) || 0, startsAt) + FULL_CARD_KEEP_MS;
}

// A keresés azonosítója a hirdetésre mutató linkkel (ha a hirdetés ki van írva): a tag innen éri el a Kezelés / Kilépek gombot.
function adRef(post) {
  const url = messageUrlFor(post);
  return url ? `[#${post.id}](${url})` : `#${post.id}`;
}

function formatDuration(ms) {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes} perc ${seconds} mp` : `${seconds} mp`;
}

class LfgManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.getDb = options.getDb ?? initDatabase;
    this.ranks = options.rankDirectory ?? new LfgRankDirectory(client);
    this.sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
    this.roomEmptiedDelayMs = options.roomEmptiedDelayMs ?? ROOM_EMPTIED_DELAY_MS;
    this.roomEmptiedTimers = new Map(); // szobaazonosító -> a kiürült privát szoba törlésének időzítője
    this.roomDebounceMs = options.roomDebounceMs ?? OWNER_ROOM_DEBOUNCE_MS;
    this.verifyFaceit = options.verifyFaceit ?? defaultVerifyFaceit;
    // Az adminisztrátori riasztás csatornája (pl. ha a privát hangszoba nem hozható létre): a hívó adja meg.
    this.getAlertChannelId = options.getAlertChannelId ?? (() => null);
    this.lastRoomAlertAt = 0;
    this.sweepTimer = null;
    this.sweeping = false;
    this.postLocks = new Map();
    this.userLocks = new Map();
    // A rangok pingelési nyilvántartása közös a kézi ping szűrővel (teammateSearchRouter), így a kettő tud egymásról.
    this.pingLedger = options.pingLedger ?? rolePingLedger;
    this.roleLockTimers = [];
    this.roleLockRunning = false;
    this.lastVerified = new Map(); // hirdetés-azonosító -> utolsó ellenőrzés
    this.configCache = new Map();
    this.listeners = [];
    // A nyitott keresések keresői (tagazonosító -> hirdetés-azonosító): a hangcsatorna-váltásokat így lehet adatbázis nélkül
    // szűrni. Minden mentésnél és a takarításkor frissül.
    this.openOwners = new Map();
    this.roomRefreshTimers = new Map();
    // Azok a hirdetések, amelyek frissítését a Discord nem fogadta el (pl. átmeneti hiba): hirdetés-azonosító -> a sikertelen
    // próbák száma. A takarítás újra megpróbálja, legfeljebb MAX_EDIT_RETRIES alkalommal.
    this.pendingEdits = new Map();
    // A szobák, amelyeknél a takarítás már ellenőrizte az adminisztrátori rangok jogait (botindításonként egyszer).
    this.staffCheckedRooms = new Set();
    // A /csapattárs parancs azonosítója (a kártyán kattintható parancs-említéshez). Induláskor lekérjük, és minden
    // /csapattárs használatkor frissül.
    this.commandId = options.commandId ?? null;
    this.archiveRefreshDelayMs = options.archiveRefreshDelayMs ?? ARCHIVE_REFRESH_DELAY_MS;
    this.archiveRefreshStartMs = options.archiveRefreshStartMs ?? ARCHIVE_REFRESH_START_MS;
    // A lezárt kártyák törlése a takarítás után, a háttérben fut (hirdetés-azonosító -> a sikertelen próbák száma).
    this.cardRemoveDelayMs = options.cardRemoveDelayMs ?? CARD_REMOVE_DELAY_MS;
    this.cardRemoveFailures = new Map();
    this.cardRemoval = null;
    // „Szólj, ha keresnek” (lfgAlerts.js): a feliratkozott tagok privát üzenetet kapnak a hozzájuk illő keresésekről.
    this.alerts = options.alerts ?? new LfgAlerts({ modeKeys: Object.keys(MODES) });
    this.alertGapMs = options.alertGapMs ?? ALERT_GAP_MS;
    // A Premier rangtábla-emojik feltöltője (premierPlates.js); null: kikapcsolva.
    this.premierPlatesLoader = options.premierPlatesLoader === undefined ? ensurePremierPlates : options.premierPlatesLoader;
    this.iconsReady = Promise.resolve(); // a gombok saját ikonjai (lfgIcons.js) feltöltődtek-e
    // Gombos csapatkereső: állandó kártyák a módok szobáiban (lfgPanels.js), kikapcsolható.
    this.panels = options.panels ?? new LfgPanels(this);
    // Dicséretek (praiseFlow.js): a kész csapat kártyájának „Dicséret” gombja és a /rep parancs.
    this.praise = options.praise ?? new PraiseFlow(this);
    this.stopped = false;
  }

  // --- Életciklus ---

  async init() {
    if (typeof LabelBuilder !== 'function') {
      console.warn(`Csapatkereső: a discord.js (${discordVersion}) nem támogatja az űrlap-menüket (LabelBuilder), az űrlap nem fog megnyílni. Frissítsd a discord.js-t (^14.26.4).`);
    }
    this.stopped = false;
    this.registerListeners();
    await this.pingLedger.ensureLoaded();
    const guild = this.primaryGuild();
    if (guild) this.ranks.get(guild).catch(() => {});
    // A Premier rangtábla-emojik (premierPlates.js) a háttérben: ha nem sikerül, maradnak a bevezető emojijai.
    if (this.premierPlatesLoader) {
      this.premierPlatesReady = Promise.resolve()
        .then(() => this.premierPlatesLoader(this.client))
        .then((plates) => {
          if (plates?.size) this.ranks.setPremierPlates?.(plates);
          return plates;
        })
        .catch((error) => logError('a Premier rangtábla-emojik feltöltése sikertelen', error));
    }
    this.iconsReady = ensureLfgIcons(this.client).catch((error) => logError('a gombok ikonjainak feltöltése sikertelen', error));
    this.startRoleLock();
    await this.panels.init(guild).catch((error) => logError('a gombos csapatkereső indítása sikertelen', error));
    await this.sweep().catch((error) => logError('indulási takarítás sikertelen', error));
    this.sweepTimer = setInterval(() => {
      this.sweep().catch((error) => logError('takarítás sikertelen', error));
    }, this.sweepIntervalMs);
    this.sweepTimer.unref?.();
    await this.removeLegacyPanel().catch((error) => logError('a régi panel törlése sikertelen', error));
    await this.resolveCommandId().catch(() => {});
    // A korábban lezárt hirdetések frissítése az új kártyára (egyszer, kicsivel az indulás után, a háttérben).
    const refresh = setTimeout(() => {
      this.refreshArchivedCards().catch((error) => logError('a lezárt hirdetések frissítése sikertelen', error))
        .then(() => this.removeOrphanCards())
        .catch((error) => logError('a régi kártyák törlése sikertelen', error));
    }, this.archiveRefreshStartMs);
    refresh.unref?.();
    this.roleLockTimers.push(refresh);
  }

  stop() {
    this.stopped = true;
    this.panels.stop();
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const timer of this.roleLockTimers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.roleLockTimers = [];
    for (const timer of this.roomRefreshTimers.values()) clearTimeout(timer);
    this.roomRefreshTimers.clear();
    for (const timer of this.roomEmptiedTimers.values()) clearTimeout(timer);
    this.roomEmptiedTimers.clear();
    for (const [event, handler] of this.listeners) this.client.off?.(event, handler);
    this.listeners = [];
  }

  // --- Rangok útvonala ---

  // Mely rangok tartoznak a csapatkeresőhöz, és melyik csatornában pingelhetők (a játékmód beállított csatornájában).
  // A kézi ping szűrő (teammateSearchRouter) ebből dolgozik; az összeállítás az lfgRouting.js-ben van.
  async roleRouting(guild) {
    const directory = await this.ranks.get(guild, { waitMs: 500 });
    const config = await this.getConfig(guild.id);
    return buildRoleRouting(directory, (modeKey) => config.channels?.[modeKey] || MODES[modeKey].channelId);
  }

  // Ping-zár (lfgRoleLock.js) és AutoMod-szabály (lfgAutoMod.js): a játékmódok és a rangok csak a `/csapattárs` paranccsal
  // pingelhetők. Puha módban (alapállapot) a rangok pingelhetők maradnak, a próbálkozást az AutoMod blokkolja és figyelmeztet;
  // zárolt módban nem is említhetők. Induláskor kicsivel később, majd 30 percenként ellenőrzi (az új rangokat és az esetleg
  // átállított említhetőséget is rendbe teszi).
  startRoleLock() {
    if (parseLockMode(process.env.LFG_ROLE_MENTION_LOCK) === 'off' || this.roleLockTimers.length) return;
    const run = () => this.maintainRoleLock().catch((error) => logError('a ping-zár karbantartása sikertelen', error));
    const first = setTimeout(run, ROLE_LOCK_FIRST_RUN_MS);
    const repeat = setInterval(run, ROLE_LOCK_INTERVAL_MS);
    first.unref?.();
    repeat.unref?.();
    this.roleLockTimers.push(first, repeat);
  }

  async maintainRoleLock() {
    const mode = parseLockMode(process.env.LFG_ROLE_MENTION_LOCK);
    const guild = this.primaryGuild();
    if (mode === 'off' || !guild || this.roleLockRunning) return;
    this.roleLockRunning = true;
    try {
      await guild.roles.fetch().catch(() => null);
      const routing = await this.roleRouting(guild);
      // Előbb az AutoMod-szabály (azonnal véd), utána a lassabb, rangonkénti említhetőség-átállítás.
      const modeNames = [...routing.values()]
        .filter((entry) => entry.primary)
        .map((entry) => guild.roles.cache.get(entry.roleId)?.name)
        .filter(Boolean);
      const rule = await syncAutoModRule({ guild, roleNames: modeNames, roleIds: [...routing.keys()], mode });
      if (rule.action === 'failed' || rule.action === 'skipped') console.warn(`Csapatkereső: az AutoMod-szabály nem frissült: ${rule.reason}`);
      if (rule.dropped) console.warn(`Csapatkereső: az AutoMod-szabályba ${rule.dropped} tétel már nem fért bele.`);
      const result = await applyRoleMentionLock({ guild, roleIds: [...routing.keys()], mode: roleEditMode(mode) });
      if (result.failed) console.warn(`Csapatkereső: a ping-zár ${result.failed} rangnál nem sikerült (jogosultság vagy rangsorrend).`);
      if (result.skippedReason) console.warn(`Csapatkereső: a ping-zár kimaradt: ${result.skippedReason}`);
    } finally {
      this.roleLockRunning = false;
    }
  }

  registerListeners() {
    if (typeof this.client.on !== 'function' || this.listeners.length) return;
    const on = (event, handler) => {
      this.client.on(event, handler);
      this.listeners.push([event, handler]);
    };
    on(Events.MessageCreate, (message) => this.panels.handleMessage(message));
    on(Events.MessageDelete, (message) => this.panels.handleMessageDelete(message));
    on(Events.MessageDelete, (message) => this.handleMessageDelete(message).catch((error) => logError('törölt hirdetés kezelése', error)));
    on(Events.GuildMemberRemove, (member) => this.handleMemberRemove(member).catch((error) => logError('kilépő tag kezelése', error)));
    on(Events.ChannelDelete, (channel) => this.handleChannelDelete(channel).catch((error) => logError('törölt hangszoba kezelése', error)));
    on(Events.VoiceStateUpdate, (oldState, newState) => {
      try {
        this.handleVoiceStateUpdate(oldState, newState);
      } catch (error) {
        logError('hangcsatorna-váltás kezelése', error);
      }
    });
  }

  primaryGuild() {
    return this.client.guilds.cache.get(this.guildId ?? '') ?? this.client.guilds.cache.first?.() ?? null;
  }

  // --- Beállítások (a keresések csatornái, a privát hangszobák kategóriája) ---

  // Az alapértelmezett csatornákat (lfgModes.js) az app_state `lfg_config:<szerver>` kulcsa felülírhatja.
  async getConfig(guildId) {
    const cached = this.configCache.get(guildId);
    if (cached && Date.now() - cached.at < CONFIG_CACHE_MS) return cached.value;
    const stored = await getJsonState(`lfg_config:${guildId}`).catch(() => null);
    const value = {
      channels: { ...(stored?.channels ?? {}) },
      voiceCategoryId: stored?.voiceCategoryId ?? null,
      // A bevezetőben még nem szereplő módrangok (pl. a Rush az /admin rush-beallitas után): a rangkönyvtár ezekkel egészít ki.
      modeRoles: { ...(stored?.modeRoles ?? {}) },
    };
    this.configCache.set(guildId, { value, at: Date.now() });
    this.ranks.setModeRoles?.(value.modeRoles);
    // A beállítással felvett mód-ikonok (pl. a Rush szerver-emojija az /admin rush-beallitas után): a hirdetéseken ezek
    // látszanak az alapértelmezett (Unicode) ikon helyett.
    for (const [modeKey, emoji] of Object.entries(stored?.modeEmojis ?? {})) {
      if (MODES[modeKey] && /^<a?:\w{2,32}:\d{5,25}>$/.test(String(emoji))) MODES[modeKey].emoji = String(emoji);
    }
    return value;
  }

  async channelIdFor(guildId, modeKey) {
    const config = await this.getConfig(guildId);
    return config.channels?.[modeKey] || MODES[modeKey].channelId;
  }

  // --- Adatbázis ---

  async getPost(postId) {
    if (!Number.isInteger(postId)) return null;
    const db = await this.getDb();
    return toPost(await db.get('SELECT * FROM lfg_posts WHERE id = ?', postId));
  }

  // Csak az adott szerver hirdetését adja vissza (a gombok azonosítója szerverfüggetlen).
  async getPostIn(guildId, postId) {
    const post = await this.getPost(postId);
    return post && (!guildId || post.guildId === String(guildId)) ? post : null;
  }

  async savePost(post) {
    noteRoomFull(post);
    const db = await this.getDb();
    await db.run(
      `UPDATE lfg_posts
       SET message_id = ?, missing = ?, members_json = ?, rank_text = ?, rank_role_id = ?, when_label = ?,
           note = ?, status = ?, expires_at = ?, closed_at = ?,
           room_channel_id = ?, room_created_at = ?, room_deleted_at = ?
       WHERE id = ?`,
      post.messageId,
      post.wanted,
      serializeState(post),
      post.rankText,
      post.meta?.ownerRankRoleId ?? null,
      post.whenLabel,
      post.note,
      post.status,
      post.expiresAt,
      post.closedAt,
      post.roomChannelId,
      post.roomCreatedAt,
      post.roomDeletedAt,
      post.id,
    );
    this.indexPost(post);
  }

  // A nyitott keresések keresőinek nyilvántartása (a hangcsatorna-váltások szűrésére).
  indexPost(post) {
    if (post.status === STATUS.OPEN) this.openOwners.set(post.ownerId, post.id);
    else if (this.openOwners.get(post.ownerId) === post.id) this.openOwners.delete(post.ownerId);
  }

  async listPosts(guildId, { statuses = [STATUS.OPEN], mode = null, limit = MAX_LIST_ENTRIES } = {}) {
    const db = await this.getDb();
    const placeholders = statuses.map(() => '?').join(', ');
    const params = [guildId, ...statuses];
    let modeClause = '';
    if (mode) {
      modeClause = ' AND mode = ?';
      params.push(mode);
    }
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || MAX_LIST_ENTRIES));
    const rows = await db.all(
      `SELECT * FROM lfg_posts WHERE guild_id = ? AND status IN (${placeholders})${modeClause}
       ORDER BY created_at DESC LIMIT ${safeLimit}`,
      ...params,
    );
    return rows.map(toPost);
  }

  async activePostsOf(guildId, userId) {
    const posts = await this.listPosts(guildId, { statuses: [STATUS.OPEN], limit: 100 });
    return posts.filter((post) => post.members.some((member) => member.id === userId));
  }

  // A tag legutóbbi csapatai (a dicséretekhez): a `since` óta lezárult keresések, amelyekben a kereső vagy jelentkező volt, és
  // volt rajta kívül más is. A legfrissebb elöl.
  async recentTeamsOf(guildId, userId, since) {
    const db = await this.getDb();
    const rows = await db.all(
      `SELECT * FROM lfg_posts WHERE guild_id = ? AND status <> ? AND closed_at > ? AND members_json LIKE ?
       ORDER BY closed_at DESC LIMIT 100`,
      String(guildId),
      STATUS.OPEN,
      since,
      `%"${userId}"%`,
    );
    return rows.map(toPost).filter((post) => post.members.length > 1 && post.members.some((member) => member.id === userId));
  }

  async withLock(map, key, task) {
    const previous = map.get(key) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const tail = run.catch(() => {});
    map.set(key, tail);
    try {
      return await run;
    } finally {
      if (map.get(key) === tail) map.delete(key);
    }
  }

  withPostLock(postId, task) {
    return this.withLock(this.postLocks, postId, task);
  }

  withUserLock(userId, task) {
    return this.withLock(this.userLocks, userId, task);
  }

  // --- Megjelenítés ---

  // A hirdetés üzenete: a kártya és a képe (felállás, lezárás után keskeny csík) csatolmányként. `withLobby: false`: kép nélkül (tartalék).
  // Az `attachments: []` szerkesztéskor a régi képet cseréli.
  async buildPostPayload(post, options = {}) {
    const { withLobby = true, ...cardOptions } = options;
    const image = withLobby ? await this.renderLobby(post) : null;
    const card = buildAdCard(post, {
      commandMention: this.commandMention(),
      ...cardOptions,
      lobbyImageUrl: image ? `attachment://${LOBBY_FILE}` : null,
    });
    return { ...card, files: image ? [new AttachmentBuilder(image, { name: LOBBY_FILE })] : [], attachments: [] };
  }

  // A weboldal „Élő csapatkeresések” része (website: csapattars-keresese.html): a nyitott, ki is írt keresések nyilvános adatai,
  // a legfrissebb elöl, legfeljebb PUBLIC_LIMIT darab. A weboldal-szinkron (arenaWebsite.js) 30 mp-enként küldi.
  async publicSnapshot(guildId = this.guildId ?? this.primaryGuild()?.id) {
    if (!guildId) return [];
    const now = Date.now();
    const avatarFor = (userId) => this.client.users.cache.get(userId)?.displayAvatarURL?.({ size: 128, extension: 'png', forceStatic: true }) ?? null;
    const posts = await this.listPosts(guildId, { statuses: [STATUS.OPEN], limit: PUBLIC_LIMIT });
    return posts
      .filter((post) => post.messageId && stillNeeded(post) > 0 && (post.expiresAt > now || post.meta?.voiceHold))
      .map((post) => publicPost(post, { avatarFor }));
  }

  async renderLobby(post) {
    const avatarFor = (userId) => this.client.users.cache.get(userId)?.displayAvatarURL?.({ size: 128, extension: 'png', forceStatic: true }) ?? null;
    // A tagok dicséreteinek száma a felállás képére; ha nem olvasható ki, a kép nélküle készül.
    const counts = isCompact(post) ? new Map()
      : await praiseCounts(post.guildId, [...post.members, ...seatedMates(post)].map((member) => member.id)).catch(() => new Map());
    const praiseFor = (userId) => counts.get(userId) ?? 0;
    const image = await raceTimeout(renderLobbyCard(imageData(post, { avatarFor, praiseFor })), LOBBY_RENDER_TIMEOUT_MS);
    if (image === TIMED_OUT || !image) {
      logError(`a lobbi-kép nem készült el (#${post.id}), szöveges létszámsáv`, new Error('időtúllépés vagy rajzolási hiba'));
      return null;
    }
    return image;
  }

  // A /csapattárs említése a kártyán: kattintható, ha ismerjük a parancs azonosítóját, különben sima szöveg.
  commandMention() {
    return this.commandId ? `</${COMMAND_NAME}:${this.commandId}>` : '`/csapattárs`';
  }

  // A parancs azonosítója: a szerver (vagy a globális) parancsai közül. A regisztrálás csak változáskor fut, így a gyorsítótár
  // üres lehet: ilyenkor egyszer lekérjük.
  async resolveCommandId() {
    const find = (commands) => commands?.find?.((command) => command.name === COMMAND_NAME)?.id ?? null;
    const guild = this.primaryGuild();
    const id = find(guild?.commands?.cache) ?? find(this.client.application?.commands?.cache)
      ?? find(await guild?.commands?.fetch?.().catch(() => null))
      ?? find(await this.client.application?.commands?.fetch?.().catch(() => null));
    if (id) this.commandId = String(id);
    return this.commandId;
  }

  // A korábban lezárt hirdetések kártyájának frissítése az új elrendezésre. Egyszer fut elrendezés-változásonként (az állapot
  // az app_state `lfg_card_layout` kulcsán), kártyánként várakozva, hogy a Discord korlátait ne terhelje; leállításkor megáll,
  // és a következő induláskor elölről kezdi (a szerkesztés megismételhető).
  async refreshArchivedCards() {
    const stateKey = 'lfg_card_layout';
    const state = await getJsonState(stateKey).catch(() => null);
    if (Number(state?.version) === CARD_LAYOUT_VERSION) return { status: 'up_to_date', processed: 0 };
    const db = await this.getDb();
    const rows = await db.all(
      `SELECT id FROM lfg_posts WHERE status <> ? AND message_id IS NOT NULL ORDER BY id DESC LIMIT ${ARCHIVE_REFRESH_LIMIT}`,
      STATUS.OPEN,
    );
    let processed = 0;
    for (const row of rows) {
      if (this.stopped) return { status: 'stopped', processed };
      await this.withPostLock(Number(row.id), async () => {
        const post = await this.getPost(Number(row.id));
        if (!post || post.status === STATUS.OPEN) return;
        await this.editPostMessage(post);
        processed += 1;
      }).catch((error) => logError(`a lezárt hirdetés frissítése sikertelen (#${row.id})`, error));
      if (this.archiveRefreshDelayMs > 0) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, this.archiveRefreshDelayMs);
          timer.unref?.();
        });
      }
    }
    if (this.stopped) return { status: 'stopped', processed };
    await setJsonState(stateKey, { version: CARD_LAYOUT_VERSION, refreshedAt: Date.now(), processed });
    return { status: 'done', processed };
  }

  // --- A lezárt kártyák törlése ---

  async pauseBetweenRemovals() {
    if (this.cardRemoveDelayMs > 0) await new Promise((resolve) => { setTimeout(resolve, this.cardRemoveDelayMs).unref?.(); });
  }

  // A lejárt türelmi idejű kártyák törlése, egyesével. A keresés adatai (statisztika, előtöltött űrlap) megmaradnak, csak az
  // üzenet tűnik el. Visszaad: hány kártya törlődött.
  async removeClosedCards() {
    const db = await this.getDb();
    const rows = await db.all(
      'SELECT * FROM lfg_posts WHERE status <> ? AND message_id IS NOT NULL AND closed_at <= ? ORDER BY id',
      STATUS.OPEN,
      Date.now() - CLOSED_CARD_KEEP_MS,
    );
    let removed = 0;
    for (const row of rows) {
      if (this.stopped) break;
      const removeAt = cardRemovalAt(toPost(row));
      const postId = Number(row.id);
      if (removeAt === null || Date.now() < removeAt || (this.cardRemoveFailures.get(postId) ?? 0) >= CARD_REMOVE_ATTEMPTS) continue;
      try {
        if (await this.removeClosedCard(postId)) removed += 1;
        this.cardRemoveFailures.delete(postId);
      } catch (error) {
        const attempts = (this.cardRemoveFailures.get(postId) ?? 0) + 1;
        this.cardRemoveFailures.set(postId, attempts);
        if (attempts === 1) logError(`a lezárt kártya törlése sikertelen (#${postId})`, error);
      }
      await this.pauseBetweenRemovals();
    }
    return removed;
  }

  async removeClosedCard(postId) {
    return this.withPostLock(postId, async () => {
      // Friss adatból: közben a csapat új szobát nyithatott.
      const post = await this.getPost(postId);
      const removeAt = post?.messageId ? cardRemovalAt(post) : null;
      if (removeAt === null || Date.now() < removeAt) return false;
      let removed = false;
      try {
        const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId);
        // Előbb lekérjük: így a törlés naplózása is tudja, hogy a bot saját üzenete volt, és nem ír róla bejegyzést.
        // A keresésről szóló értesítések (noticeIds) a kártyával együtt tűnnek el.
        for (const id of channel?.messages ? [...(post.meta.noticeIds ?? []), post.messageId] : []) {
          const message = await channel.messages.fetch(id).catch((error) => {
            if (Number(error?.code) === 10008) return null;
            throw error;
          });
          if (message?.author?.id !== this.client.user?.id) continue;
          await message.delete();
          removed = true;
        }
      } catch (error) {
        // 10008: az üzenet, 10003: a csatorna már nincs meg.
        if (![10008, 10003].includes(Number(error?.code))) throw error;
      }
      post.messageId = null;
      delete post.meta.noticeIds;
      await this.savePost(post);
      this.pendingEdits.delete(post.id);
      return removed;
    });
  }

  // Egyszer fut (az állapot az app_state `lfg_orphan_cards` kulcsán): a módok szobáiban a bot azon keresés-kártyáit törli,
  // amelyek keresése az adatbázisból már kikerült (KEEP_FINISHED_POSTS_MS-nál régebbiek), így a rendes törlés nem látja őket,
  // és azokat az értesítéseit, amelyeknek a kártyája már nincs kint.
  async removeOrphanCards() {
    const stateKey = 'lfg_orphan_cards';
    const state = await getJsonState(stateKey);
    const doneAt = state?.version === ORPHAN_SCAN_VERSION ? { ...state.doneAt } : {};
    const guild = this.primaryGuild();
    const pendingModes = Object.keys(MODES).filter((modeKey) => !doneAt[modeKey]);
    if (!guild || !pendingModes.length) return { status: guild ? 'up_to_date' : 'missing_guild', removed: 0, pending: pendingModes };
    let removed = 0;
    const pending = [];
    for (const modeKey of pendingModes) {
      const channel = await this.resolveModeChannel(guild, modeKey);
      const result = channel ? await this.removeOrphanCardsIn(channel) : null;
      removed += result?.removed ?? 0;
      if (this.stopped) return { status: 'stopped', removed, pending };
      // Ha a szoba nem érhető el, vagy egy törlés nem sikerült, a következő induláskor újra sorra kerül.
      if (!result || result.failed) {
        pending.push(modeKey);
        continue;
      }
      doneAt[modeKey] = Date.now();
      await setJsonState(stateKey, { version: ORPHAN_SCAN_VERSION, doneAt });
    }
    return { status: pending.length ? 'incomplete' : 'done', removed, pending };
  }

  async removeOrphanCardsIn(channel) {
    const db = await this.getDb();
    const result = { removed: 0, failed: 0 };
    let before;
    for (let page = 0; page < ORPHAN_SCAN_MAX_PAGES; page += 1) {
      const messages = [...(await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) })).values()];
      for (const message of messages) {
        if (this.stopped) return result;
        if (this.isSearchNotice(message)) {
          if (!(await this.isOrphanNotice(message))) continue;
        } else if (!this.isOldSearchCard(message)
          || await db.get('SELECT id FROM lfg_posts WHERE message_id = ?', String(message.id))) {
          continue;
        }
        const ok = await message.delete().then(() => true).catch((error) => Number(error?.code) === 10008);
        result[ok ? 'removed' : 'failed'] += 1;
        await this.pauseBetweenRemovals();
      }
      if (messages.length < 100) break;
      before = messages.at(-1).id;
      await this.pauseBetweenRemovals();
    }
    return result;
  }

  isSearchNotice(message) {
    return Boolean(this.client.user?.id) && message.author?.id === this.client.user.id && NOTICE_PATTERN.test(message.content ?? '');
  }

  // Igaz, ha az értesítés kártyája már nincs kint. Ha még kint van, az értesítést a kereséshez jegyzi, így azzal együtt törlődik.
  async isOrphanNotice(message) {
    const cardId = message.reference?.messageId ?? /\/channels\/\d+\/\d+\/(\d+)/.exec(message.content)?.[1];
    if (!cardId) return Date.now() - message.createdTimestamp >= ORPHAN_CARD_MIN_AGE_MS;
    const db = await this.getDb();
    const row = await db.get('SELECT id FROM lfg_posts WHERE message_id = ?', String(cardId));
    return !row || !(await this.rememberNotice(Number(row.id), message));
  }

  // Az értesítés azonosítója a kereséshez kerül (removeClosedCard). Hamis, ha a keresés kártyája közben eltűnt.
  async rememberNotice(postId, message) {
    return this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post?.messageId) return false;
      post.meta.noticeIds = [...new Set([...(post.meta.noticeIds ?? []), String(message.id)])];
      await this.savePost(post);
      return true;
    });
  }

  // A bot saját, biztosan régi keresés-kártyája: a láblécében „Keresés #N” áll.
  isOldSearchCard(message) {
    if (!this.client.user?.id || message.author?.id !== this.client.user.id) return false;
    if (isPanelMessage(message) || Date.now() - message.createdTimestamp < ORPHAN_CARD_MIN_AGE_MS) return false;
    const toData = (items) => (items ?? []).map((item) => item.toJSON?.() ?? item);
    return /Keresés #\d+/.test(JSON.stringify([toData(message.components), toData(message.embeds)]));
  }

  // --- A megszűnt panel ---

  // Kitett panel már nincs: ha egy korábbi verzió kitett egyet (az állapot a `lfg_panel:<szerver>` kulcson van), induláskor
  // törli az üzenetet, és az állapotot üresre állítja, így a törlés egyszer fut le. A gombjai már nem működnének.
  async removeLegacyPanel() {
    const guild = this.primaryGuild();
    if (!guild) return { status: 'missing_guild' };
    const stateKey = `lfg_panel:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);
    if (!state?.messageId || !state.channelId) return { status: 'no_panel' };

    const channel = guild.channels.cache.get(state.channelId) ?? await guild.channels.fetch(state.channelId).catch(() => null);
    if (channel?.messages) {
      const deleted = await channel.messages.delete(state.messageId).then(() => true).catch((error) => Number(error?.code) === 10008);
      if (!deleted) return { status: 'unreachable' };
    }
    await setJsonState(stateKey, { channelId: null, messageId: null, removedAt: Date.now() });
    return { status: 'removed' };
  }

  // --- Interakciók ---

  isLfgInteraction(interaction) {
    const customId = interaction?.customId;
    return typeof customId === 'string' && (customId.startsWith(PREFIX) || customId.startsWith(LEGACY_PREFIX));
  }

  // Minden kattintás és űrlap ide fut be. Garantált, hogy a tag választ kap: váratlan hiba esetén is érthető üzenetet.
  async handleInteraction(interaction) {
    try {
      await this.route(interaction);
    } catch (error) {
      if (isStaleInteraction(error)) return true;
      logError(`„${interaction.customId ?? 'ismeretlen'}” sikertelen`, error);
      await this.failSoftly(interaction, error);
    }
    return true;
  }

  async failSoftly(interaction, error) {
    const content = isDatabaseUnavailableError(error)
      ? 'Az adatbázis most nem érhető el. Próbáld újra egy perc múlva.'
      : 'Valami félresikerült, a kérésedet nem tudtam teljesíteni. Próbáld újra, és ha ismétlődik, jelezd az adminisztrátoroknak.';
    try {
      if (interaction.__lfgAck === 'reply') await interaction.editReply({ content, embeds: [], components: [] });
      else if (interaction.deferred || interaction.replied) await interaction.followUp(ephemeral(content));
      else await interaction.reply(ephemeral(content));
    } catch (inner) {
      if (!isStaleInteraction(inner)) logError('a hibaüzenet küldése sikertelen', inner);
    }
  }

  async route(interaction) {
    const { customId } = interaction;
    if (!customId.startsWith(PREFIX)) {
      // A régi rendszer kitett panelje: a gombok már nem működnek.
      await interaction.reply(ephemeral('Ez a gomb elavult. Használd a `/csapattárs` parancsot.'));
      return;
    }

    const [action, arg, extra] = customId.slice(PREFIX.length).split(':');
    const postId = Number(arg);

    if (this.praise.handles(action)) {
      await this.praise.handle(interaction, customId.slice(PREFIX.length).split(':'));
      return;
    }

    if (interaction.isModalSubmit?.()) {
      // `form:<mód>:leave`: a „Kilépek és újat indítok” gombról nyílt űrlap (lásd startSearch).
      if (action === 'form') await this.submitForm(interaction, arg, { leaveOther: extra === 'leave' });
      else if (action === 'editform') await this.submitEdit(interaction, postId);
      return;
    }

    // A megszűnt menü, lista és panel régi üzenetein még lehetnek gombok: azok érthető választ kapnak.
    if (RETIRED_ACTIONS.has(action)) {
      await interaction.reply(ephemeral('Ez a gomb már nem használható. Új kereséshez írd be: `/csapattárs`, és válaszd ki a játékmódot.'));
      return;
    }

    if (action === 'kick' && interaction.isStringSelectMenu?.()) {
      await this.kick(interaction, postId, String(interaction.values?.[0] ?? ''));
      return;
    }
    if (action === 'alertset' && interaction.isStringSelectMenu?.()) {
      await this.setAlerts(interaction, [...(interaction.values ?? [])].map(String));
      return;
    }

    switch (action) {
      case 'cancel': await this.cancelJoin(interaction); break;
      case 'join': await this.join(interaction, postId); break;
      case 'joinok': await this.join(interaction, postId, { force: true }); break;
      case 'switch': await this.join(interaction, postId, { allowSwitch: true }); break;
      case 'switchok': await this.join(interaction, postId, { force: true, allowSwitch: true }); break;
      case SEEK_ACTION: await this.startSearch(interaction, arg); break;
      case VOICE_ACTION: await this.panels.openVoiceOnly(interaction, arg); break;
      case 'newsearch': await this.startSearch(interaction, arg, { leaveOther: true }); break;
      case 'alerts': await this.openAlerts(interaction, postId); break;
      case 'alerton': await this.setAlerts(interaction, [arg], { add: true }); break;
      case 'alertsoff': await this.setAlerts(interaction, []); break;
      case 'leave': await this.leave(interaction, postId); break;
      case 'close': await this.close(interaction, postId); break;
      case 'closeok': await this.close(interaction, postId, { confirmed: true }); break;
      case 'manage': await this.manage(interaction, postId); break;
      case 'edit': await this.openEdit(interaction, postId); break;
      case 'room': await this.openRoom(interaction, postId); break;
      case 'extend': await this.extend(interaction, postId); break;
      case 'bump': await this.bump(interaction, postId); break;
      default: await interaction.reply(ephemeral('Ismeretlen művelet.')); break;
    }
  }

  // Igaz, ha a gombot egy privát (ephemeral) üzeneten nyomták meg (kezelőpanel, megerősítés): ilyenkor a nézet ennek az
  // üzenetnek a helyén cserélődik, nem keletkezik új üzenet.
  isOnPrivateMessage(interaction) {
    const fromMessage = interaction.isMessageComponent?.() === true || interaction.isFromMessage?.() === true;
    return fromMessage && interaction.message?.flags?.has?.(MessageFlags.Ephemeral) === true;
  }

  // Az interakció nyugtázása. Hibánál (lejárt a 3 másodperc) kivétel: a műveletet ilyenkor nem hajtjuk végre, hogy a tag ne
  // egy „nem sikerült” jelzés mögött kapjon mégis jelentkezést vagy lezárást.
  async ackUpdate(interaction) {
    await interaction.deferUpdate();
    interaction.__lfgAck = 'update';
  }

  async ackReply(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    interaction.__lfgAck = 'reply';
  }

  // Privát nézet megnyitása: privát üzenetről indulva annak a cseréje, egyébként (űrlap, nyilvános hirdetés) új privát üzenet.
  async openPrivateView(interaction) {
    if (this.isOnPrivateMessage(interaction)) await this.ackUpdate(interaction);
    else await this.ackReply(interaction);
  }

  // A nézet kiküldése a nyugtázás módja szerint: új privát üzenet (deferReply), a privát üzenet cseréje a helyén (deferUpdate
  // privát üzeneten), vagy új privát üzenet a nyilvános hirdetésen történt kattintás után. A nyilvános hirdetést soha nem cseréli.
  async present(interaction, payload, { post = null } = {}) {
    const body = { content: '', embeds: [], components: [], ...payload };
    if (interaction.__lfgAck === 'reply') {
      await interaction.editReply(body);
      return;
    }
    if (interaction.__lfgAck === 'update' && this.isOnPrivateMessage(interaction) && interaction.message?.id !== post?.messageId) {
      await interaction.editReply(body);
      return;
    }
    const fresh = { ...body, flags: MessageFlags.Ephemeral };
    if (!fresh.content) delete fresh.content;
    if (interaction.deferred || interaction.replied) await interaction.followUp(fresh);
    else await interaction.reply(fresh);
  }

  async memberOf(interaction) {
    if (interaction.member?.roles?.cache) return interaction.member;
    return interaction.guild?.members?.fetch?.(interaction.user.id).catch(() => null) ?? null;
  }

  async checkEligibility(member, guild) {
    if (!member) return 'Nem találom a tagságodat, próbáld újra.';
    const timeoutUntil = Number(member.communicationDisabledUntilTimestamp ?? 0);
    if (timeoutUntil > Date.now()) return 'Timeout alatt nem használhatod a csapatkeresőt.';
    const suspended = await resolveSuspendedRole(guild).catch(() => null);
    if (suspended && member.roles?.cache?.has(suspended.id)) {
      return 'A fiókod felfüggesztett állapotban van, ezért a csapatkereső most nem használható. Nyiss ticketet, ha ez tévedés.';
    }
    return null;
  }

  // --- Új keresés ---

  // Új keresés korlátai: várakozás az előző létrehozása után, jelentkezővel rendelkező aktív keresés, másik keresésre való
  // jelentkezés. Visszaad: { error } vagy { replace } (a jelentkező nélküli régi keresés, amelyet az új lecserél). A másik
  // keresésre való jelentkezésnél az error mellett `joined` is van (abból a „Kilépek és újat indítok” gombbal ki lehet lépni);
  // `ignoreJoined`: ez a jelentkezés nem akadály (a tag épp ezzel a gombbal indít újat).
  async searchLimitFor(guildId, userId, { ignoreJoined = false } = {}) {
    const db = await this.getDb();
    const [recent, active] = await Promise.all([
      db.get('SELECT MAX(created_at) AS last_created FROM lfg_posts WHERE guild_id = ? AND owner_id = ?', guildId, userId),
      this.activePostsOf(guildId, userId),
    ]);
    const now = Date.now();
    const lastCreated = Number(recent?.last_created ?? 0);
    if (lastCreated && now - lastCreated < NEW_SEARCH_COOLDOWN_MS) {
      return { error: `Új keresést ${formatDuration(NEW_SEARCH_COOLDOWN_MS - (now - lastCreated))} múlva indíthatsz. (Ez védi a csatornát a spamtől.)` };
    }
    const own = active.find((post) => post.ownerId === userId) ?? null;
    if (own && joinerCount(own) > 0) {
      return { error: `Már van egy aktív keresésed jelentkezőkkel (${adRef(own)}). Előbb zárd le a hirdetés **Kezelés** gombjával.` };
    }
    const joinedElsewhere = active.find((post) => post.ownerId !== userId);
    if (joinedElsewhere && !ignoreJoined) {
      return {
        error: `Már jelentkeztél egy keresésre (${adRef(joinedElsewhere)}). Ha inkább saját keresést indítanál, az alábbi gombbal kilépsz belőle, és rögtön megnyílik az űrlap.`,
        joined: joinedElsewhere,
      };
    }
    return { replace: own };
  }

  // A tag legutóbbi keresése ebben a módban (az űrlap előtöltéséhez): { wanted, scope, note, rankKey } vagy null. A hirdetések
  // a lezárásuk után még KEEP_FINISHED_POSTS_MS ideig megmaradnak, így ennyi ideig emlékszik.
  async lastSearchOf(guildId, userId, modeKey) {
    const db = await this.getDb();
    const post = toPost(await db.get(
      'SELECT * FROM lfg_posts WHERE guild_id = ? AND owner_id = ? AND mode = ? ORDER BY created_at DESC LIMIT 1',
      guildId,
      userId,
      modeKey,
    ));
    if (!post) return null;
    return {
      wanted: post.wanted,
      scope: post.meta?.scope ?? null,
      note: post.note ?? null,
      rankKey: post.members.find((member) => member.id === userId)?.rankKey ?? null,
    };
  }

  // `leaveOther`: a „Kilépek és újat indítok” gomb (a tag egy másik keresésre jelentkezett; a kilépés az űrlap beküldésekor
  // történik, így ha meggondolja magát és bezárja az űrlapot, a jelentkezése megmarad).
  async startSearch(interaction, modeKey, { leaveOther = false } = {}) {
    if (interaction.commandId && interaction.commandName === COMMAND_NAME) this.commandId = String(interaction.commandId);
    const mode = MODES[modeKey];
    const guild = interaction.guild;
    if (!mode || !guild) {
      await interaction.reply(ephemeral(mode ? 'Ezt csak a szerveren használhatod.' : 'Ismeretlen játékmód.'));
      return;
    }

    const member = await this.memberOf(interaction);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await interaction.reply(ephemeral(blocked));
      return;
    }
    // Az új mód (pl. Rush) csatornáját az adminok hozzák létre (/admin rush-beallitas); addig érthető válasz.
    const channelId = await raceTimeout(this.channelIdFor(guild.id, modeKey), PRECHECK_TIMEOUT_MS);
    if (!channelId) {
      await interaction.reply(ephemeral(`A ${mode.label} csapatkeresés még nincs beállítva a szerveren. Szólj egy adminisztrátornak.`));
      return;
    }

    // A korlátokat az űrlap beküldésekor is ellenőrizzük; itt csak azért, hogy a tag ne töltsön ki feleslegesen űrlapot. Az
    // űrlapnak 3 másodpercen belül meg kell nyílnia, ezért lassú adatbázisnál nem várunk az ellenőrzésre.
    // A legutóbbi keresés (az űrlap előtöltéséhez) ugyanígy: ha lassú, az űrlap üresen nyílik.
    const [limit, last, directory] = await Promise.all([
      raceTimeout(this.searchLimitFor(guild.id, interaction.user.id, { ignoreJoined: leaveOther }), PRECHECK_TIMEOUT_MS),
      raceTimeout(this.lastSearchOf(guild.id, interaction.user.id, modeKey), PRECHECK_TIMEOUT_MS),
      this.ranks.get(guild),
    ]);
    if (limit !== TIMED_OUT && limit.error) {
      const components = limit.joined ? [new ActionRowBuilder().addComponents(
        withIcon(new ButtonBuilder().setCustomId(`${PREFIX}newsearch:${modeKey}`).setLabel('Kilépek és új keresést indítok').setStyle(ButtonStyle.Primary), 'leave', '↪️'),
      )] : [];
      await interaction.reply(ephemeral(limit.error, { components }));
      return;
    }
    await this.showModalSafely(interaction, () => this.buildModal(modeKey, member, directory, {
      last: last === TIMED_OUT ? null : last,
      leaveOther,
    }));
  }

  // Az űrlap megnyitása: ha a Discord elutasítja (pl. érvénytelen űrlap-tartalom), a felhasználó érthető üzenetet kap, a
  // hiba pedig a naplóba kerül (az interakció ilyenkor még megválaszolatlan, így a válasz elmehet).
  async showModalSafely(interaction, buildModal) {
    try {
      await interaction.showModal(buildModal());
    } catch (error) {
      if (isStaleInteraction(error)) return;
      logError('az űrlap megnyitása sikertelen', error);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply(ephemeral('Az űrlapot most nem sikerült megnyitni. Próbáld meg újra, és ha így is hibás, jelezd az adminisztrátoroknak.')).catch(() => {});
      }
    }
  }

  // Az űrlap. `last`: a tag legutóbbi keresése ebben a módban (lastSearchOf): a létszám, a keresett rang, a megjegyzés és – ha a
  // rangjai alapján nem ismerhető fel – a saját rangja is abból töltődik elő, így az ismétlődő keresés egy kattintás.
  buildModal(modeKey, member, directory, { last = null, leaveOther = false } = {}) {
    const mode = MODES[modeKey];
    const ladder = directory.modes[modeKey].ladder.slice(0, 25);
    const detected = member ? detectRank(member, ladder) : null;
    const remembered = detected ? null : findEntryByKey(ladder, last?.rankKey);
    const known = detected ?? remembered;

    const modal = new ModalBuilder()
      .setCustomId(`${PREFIX}form:${modeKey}${leaveOther ? ':leave' : ''}`)
      .setTitle(`Csapatkeresés · ${mode.label}`);

    const maxWanted = mode.teamSize - 1;
    const lastWanted = Number.isInteger(last?.wanted) && last.wanted >= 1 && last.wanted <= maxWanted ? last.wanted : null;
    if (maxWanted > 1) {
      modal.addLabelComponents(new LabelBuilder()
        .setLabel('Hány társat keresel?')
        .setDescription(lastWanted
          ? 'Rajtad kívül hány játékos hiányzik. A legutóbbi keresésed alapján kitöltve.'
          : 'Rajtad kívül hány játékos hiányzik a csapatból.')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('wanted')
          .setPlaceholder('Válassz')
          .setRequired(true)
          .addOptions(Array.from({ length: maxWanted }, (_, index) => ({
            label: `${index + 1} játékos`,
            value: String(index + 1),
            ...(index + 1 === maxWanted ? { description: 'Egyedül kezdenél.' } : {}),
            ...(index + 1 === lastWanted ? { default: true } : {}),
          })))));
    }

    // Rang nélküli módnál (Rush) nincs rangválasztás: a keresés mindenkinek szól, aki a módot játssza.
    if (isRanked(modeKey) && ladder.length) {
      modal.addLabelComponents(new LabelBuilder()
        .setLabel(modeKey === 'premier' ? 'A te CS Ratinged' : 'A te rangod')
        .setDescription(detected
          ? 'A rangjaid alapján előre kitöltve, átírhatod.'
          : remembered
            ? 'A legutóbbi keresésed alapján előre kitöltve, átírhatod.'
            : 'Nincs rangod beállítva ehhez a módhoz: válassz, vagy hagyd üresen.')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('rank')
          .setPlaceholder('Nem adom meg')
          .setMinValues(0)
          .setRequired(false)
          .addOptions(ladder.map((entry) => ({
            label: clip(entry.label, 100),
            value: entry.key,
            default: known?.key === entry.key,
            ...(entry.emojiObject ? { emoji: entry.emojiObject } : {}),
          })))));

      const similar = known ? computeRange(modeKey, ladder, known.index, 'similar') : null;
      // A keresett rang: a legutóbbi választás, ha még értelmes (a rang szerintiekhez ismert rang kell), különben a szokásos.
      const scopeDefault = last?.scope === 'any' || (known && ['similar', 'same'].includes(last?.scope))
        ? last.scope
        : (known ? 'similar' : 'any');
      modal.addLabelComponents(new LabelBuilder()
        .setLabel('Milyen rangú társat keresel?')
        .setDescription('Ez alapján értesítjük a megfelelő rangú tagokat.')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('scope')
          .setPlaceholder('Válassz')
          .setRequired(true)
          .addOptions([
            {
              label: SCOPE_LABELS.similar,
              value: 'similar',
              description: clip(similar && !similar.isEverything ? similar.label : 'Add meg a rangod a pontos tartományhoz.', 100),
              default: scopeDefault === 'similar',
            },
            {
              label: SCOPE_LABELS.same,
              value: 'same',
              description: clip(known ? known.label : 'Add meg a rangod.', 100),
              default: scopeDefault === 'same',
            },
            {
              label: SCOPE_LABELS.any,
              value: 'any',
              description: 'Nincs rangkorlát, a mód összes tagját értesítjük.',
              default: scopeDefault === 'any',
            },
          ])));
    }

    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Mikor játszanátok?')
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId('when')
        .setPlaceholder('Válassz')
        .setRequired(true)
        .addOptions(buildWhenOptions(Date.now()).map((option, index) => ({
          label: option.label,
          value: option.value,
          description: option.description,
          default: index === 0,
        })))));

    const noteInput = new TextInputBuilder()
      .setCustomId('note')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setMaxLength(MAX_NOTE_LENGTH);
    const lastNote = clip(String(last?.note ?? '').trim(), MAX_NOTE_LENGTH);
    if (lastNote) noteInput.setValue(lastNote);
    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Megjegyzés')
      .setDescription(lastNote
        ? 'A legutóbbi megjegyzésed, átírhatod vagy törölheted. Linket nem tehetsz bele.'
        : 'Nem kötelező. Pl. mikrofon, nyelv, hangulat. Linket nem tehetsz bele.')
      .setTextInputComponent(noteInput));
    return modal;
  }

  readSelect(interaction, id) {
    try {
      return interaction.fields.getStringSelectValues(id) ?? [];
    } catch {
      return [];
    }
  }

  async resolveVerifiedFaceit(userId) {
    try {
      return await Promise.race([
        this.verifyFaceit(userId),
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), FACEIT_LOOKUP_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
    } catch {
      return null;
    }
  }

  async submitForm(interaction, modeKey, { leaveOther = false } = {}) {
    const mode = MODES[modeKey];
    const guild = interaction.guild;
    if (!mode || !guild) {
      await interaction.reply(ephemeral('Ismeretlen játékmód.'));
      return;
    }
    // Az űrlap a parancsból nyílt, ezért az eredmény új privát válasz.
    await this.openPrivateView(interaction);

    const member = await this.memberOf(interaction);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await this.present(interaction, { content: blocked });
      return;
    }

    const noteResult = sanitizeNote(interaction.fields.getTextInputValue('note'));
    if (!noteResult.ok) {
      await this.present(interaction, { content: 'A megjegyzésben nem lehet link vagy meghívó. Kérlek írd át, és indítsd újra a keresést.' });
      return;
    }

    const directory = await this.ranks.get(guild);
    const modeData = directory.modes[modeKey];
    const ladder = modeData.ladder;

    const wantedRaw = mode.teamSize - 1 > 1 ? Number(this.readSelect(interaction, 'wanted')[0]) : 1;
    const wanted = Number.isInteger(wantedRaw) ? Math.max(1, Math.min(mode.teamSize - 1, wantedRaw)) : 1;
    const scopeChoice = this.readSelect(interaction, 'scope')[0] ?? 'similar';
    const when = resolveWhen(this.readSelect(interaction, 'when')[0] ?? 'now', Date.now());

    const rankEntry = findEntryByKey(ladder, this.readSelect(interaction, 'rank')[0]);
    let verified = null;
    if (modeKey === 'faceit') {
      // A mentett Steam-fiók alapján kapott Faceit-szint csak tájékoztató adat: a Steam-összekötés önbevallás (nincs
      // tulajdonjog-igazolás), ezért „nem igazolt” jelzéssel kerül a hirdetésre, és nem írja felül a megadott rangot.
      verified = await this.resolveVerifiedFaceit(interaction.user.id);
      if (verified && !findEntryByNumber(ladder, verified.level)) verified = null;
    }

    const range = computeRange(modeKey, ladder, rankEntry?.index ?? null, scopeChoice);

    const channel = await this.resolveModeChannel(guild, modeKey);
    if (!channel) {
      await this.present(interaction, { content: 'Nem található a keresések csatornája. Kérlek jelezd az adminisztrátoroknak.' });
      return;
    }
    const memberPermissions = member ? channel.permissionsFor?.(member) : null;
    if (memberPermissions && !memberPermissions.has(PermissionFlagsBits.ViewChannel)) {
      await this.present(interaction, { content: `Nem látod a(z) <#${channel.id}> csatornát, ezért nem írhatsz oda keresést.` });
      return;
    }
    const botMember = guild.members.me;
    const botPermissions = channel.permissionsFor?.(botMember);
    if (botPermissions && !botPermissions.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ])) {
      logError('a bot nem írhat a csatornába', new Error(`#${channel.id}`));
      await this.present(interaction, { content: 'A bot most nem tud írni a keresések csatornájába. Kérlek jelezd az adminisztrátoroknak.' });
      return;
    }

    const meta = {
      scope: range.scope,
      range: {
        scope: range.scope,
        isEverything: range.isEverything,
        keys: range.keys,
        roleIds: range.roleIds,
        label: range.label,
        firstEmoji: range.firstEmoji,
        lastEmoji: range.lastEmoji,
      },
      startsAt: when.startsAt,
      whenKind: when.kind,
      verified: verified ? { kind: 'faceit', level: verified.level, elo: verified.elo } : null,
      ownerAvatar: interaction.user.displayAvatarURL?.({ size: 128, extension: 'png', forceStatic: true }) ?? null,
      ownerRankRoleId: rankEntry?.roleIds?.[0] ?? null,
      ownerName: clip(member?.displayName ?? interaction.user.globalName ?? interaction.user.username, 80),
      ownerRoomId: this.currentOwnerRoomId(guild, interaction.user.id, channel),
      voiceHold: this.ownerInVoice(guild, interaction.user.id),
      ui: 'v2',
    };

    // A létrehozás egyetlen zárolt lépés: két egyidejű beküldés (dupla kattintás) nem hozhat létre két hirdetést. A „Kilépek és
    // új keresést indítok” gombról nyílt űrlapnál a másik keresésből az új sikeres kiírása után lép ki (ugyanebben a zárolásban),
    // így ha a kiírás nem sikerül, a jelentkezése megmarad.
    const outcome = await this.withUserLock(interaction.user.id, async () => {
      const created = await this.createPost({
        guild, channel, interaction, mode, modeKey, modeData, range, rankEntry, wanted, when, noteText: noteResult.text, meta,
        ignoreJoined: leaveOther,
      });
      if (created.error || !leaveOther) return created;
      const left = await this.leaveJoinedSearch(guild, interaction.user.id).catch((error) => {
        logError('kilépés a korábbi keresésből sikertelen', error);
        return null;
      });
      return { ...created, left };
    });
    if (outcome.error) {
      await this.present(interaction, { content: outcome.error });
      return;
    }

    const notes = [];
    if (outcome.left) notes.push(`Kiléptél a(z) ${adRef(outcome.left)} keresésből.`);
    if (!rankEntry && isRanked(modeKey)) {
      notes.push(`Add meg a rangodat ${this.rankSetupHint()}: így a bot a hozzád hasonló rangúaknak tud szólni, és az űrlap is előre kitöltődik.`);
    }
    const openedRoom = this.openedRoomOf(outcome.post, guild);
    if (openedRoom) {
      const moved = await this.moveJoinerToRoom(guild, interaction.user.id, openedRoom);
      notes.push(moved === 'moved' || moved === 'already'
        ? `Átraktalak a csapatod hangszobájába: <#${openedRoom.id}>`
        : `A csapatod hangszobája: <#${openedRoom.id}>. Lépj be, és várd ott a társaidat.`);
      notes.push(`-# Ha 1 percig senki nincs bent, a szoba törlődik. A hirdetésed marad, és ha valaki jelentkezik, új szoba nyílik. ${ROOM_PANEL_HINT}`);
    } else if (outcome.post.meta.ownerRoomId) {
      notes.push(`A hirdetésen látszik, hol találnak meg: <#${outcome.post.meta.ownerRoomId}>. Ha másik szobába lépsz, frissül.`);
    } else {
      notes.push('Ha belépsz egy hangszobába, a hirdetésen megjelenik, hol találnak meg.');
    }
    await this.present(interaction, buildCreatedView({
      post: outcome.post,
      pings: outcome.pings,
      replaced: outcome.replaced,
      notes,
      formatWait: formatDuration,
      alerted: outcome.alerted ?? 0,
      parallel: outcome.parallel ?? null,
      roomUrl: openedRoom ? roomUrlFor(outcome.post) : null,
    }), { post: outcome.post });
  }

  // A keresés létrehozása (a felhasználó zárolásában fut). Visszaad: { post, pings, replaced } vagy { error }.
  async createPost({ guild, channel, interaction, mode, modeKey, modeData, range, rankEntry, wanted, when, noteText, meta, ignoreJoined = false }) {
    const limit = await this.searchLimitFor(guild.id, interaction.user.id, { ignoreJoined });
    if (limit.error) return { error: limit.error };

    const db = await this.getDb();
    const now = Date.now();
    const insert = await db.run(
      `INSERT INTO lfg_posts
         (guild_id, channel_id, owner_id, mode, team_size, missing, members_json, rank_text, rank_role_id,
          when_label, note, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      guild.id,
      channel.id,
      interaction.user.id,
      modeKey,
      mode.teamSize,
      wanted,
      JSON.stringify({
        v: 2,
        members: [{
          id: interaction.user.id,
          name: meta.ownerName,
          ...(rankEntry ? { rankKey: rankEntry.key, rankLabel: rankEntry.label, rankEmoji: rankEntry.emoji ?? null, rankIndex: rankEntry.index } : {}),
          joinedAt: now,
        }],
        meta,
      }),
      rankEntry?.label ?? null,
      rankEntry?.roleIds?.[0] ?? null,
      when.label,
      noteText,
      STATUS.OPEN,
      now,
      Math.min(when.expiresAt, now + MAX_LIFETIME_MS),
    );
    const post = await this.getPost(Number(insert?.lastID));
    if (!post) return { error: 'A keresést nem sikerült elmenteni. Próbáld meg újra kicsit később.' };

    // Gombos csapatkeresőnél az azonnali kereséshez rögtön hangszoba nyílik. Ha nem sikerül, a keresés szoba nélkül megy ki.
    await this.openSearchRoom(post, guild, channel);
    // Akik már most a keresővel ülnek a csapatszobájában: ők a társai.
    await this.syncRoomMates(post, guild);
    keepOneSeatOpen(post);
    post.meta.friendIds = post.meta.mates.slice(0, friendSeats(post)).map((mate) => mate.id);

    const pings = this.computePings(guild, modeData, range, rankEntry?.key ?? null);
    post.meta.pinged = pings.allowed;
    // „Szólj, ha keresnek”: a privát üzenetet a sikeres kiírás után, a háttérben küldjük; a címzettek a hirdetéssel együtt
    // mentődnek, hogy az újra értesítés ugyanazoknak ne küldjön újra.
    const alertIds = await this.pickAlertRecipients(guild, post, modeData, channel, pings.allowed).catch((error) => {
      logError('a feliratkozók kiválasztása sikertelen', error);
      return [];
    });
    post.meta.alerted = alertIds;
    // A kártyában említett tagok (kereső, jelentkezők) nem kapnak pinget: csak a megadott rangok.
    const allowedMentions = { parse: [], roles: pings.allowed };
    let message = null;
    try {
      try {
        message = await channel.send({ ...(await this.buildPostPayload(post)), allowedMentions });
      } catch (error) {
        // Ha a Discord magát az új kártyát utasítja el (pl. a kereső avatarjának címe miatt), a hirdetés avatar nélkül még
        // kiírható; a többi hibánál (jogosultság, hiányzó csatorna) ez sem segítene.
        if (!isRejectedContent(error)) throw error;
        logError(`a kártya kinézetét a Discord elutasította (#${post.id}), tartalék: avatar nélküli kártya`, error);
        message = await channel.send({ ...(await this.buildPostPayload(post, { withAvatar: false, withLobby: false })), allowedMentions });
      }
      post.messageId = message.id;
      await this.savePost(post);
    } catch (error) {
      logError('a hirdetés kiírása sikertelen', error);
      // A ki nem írt (vagy el nem mentett) keresés nem marad meg: adatbázis-sor nélküli hirdetés gombjai nem működnének, és az
      // új keresés várakozási ideje sem mehet el rá.
      await message?.delete?.().catch(() => {});
      this.releaseSearchRoom(post);
      await db.run('DELETE FROM lfg_posts WHERE id = ?', post.id).catch(() => {});
      return { error: 'A hirdetést nem sikerült kiírni. Jelezd az adminisztrátoroknak.' };
    }
    if (pings.allowed.length) this.pingLedger.markPinged(pings.allowed);
    if (alertIds.length) this.sendAlerts(post, alertIds);

    // A régi (jelentkező nélküli) keresés csak az új sikeres kiírása után cserélődik le, így hiba esetén nem vész el.
    if (limit.replace) await this.finish(limit.replace.id, STATUS.REPLACED, { reason: 'replaced' }).catch(() => {});
    // Ping nélküli kiírásnál (csendes csatorna) a kereső megtudja, hány másik keresés fut most ebben a módban.
    const parallel = pings.allowed.length
      ? null
      : (await this.listPosts(guild.id, { mode: modeKey, limit: 100 }).catch(() => [])).filter((item) => item.id !== post.id).length;
    return { post, pings, replaced: limit.replace, alerted: alertIds.length, parallel };
  }

  // --- „Szólj, ha keresnek” ---

  // A keresésről privát üzenetet kapó feliratkozók (lfgAlerts.js): a módra feliratkozott, a hirdetés csatornáját látó tagok, akik
  // most nincsenek keresésben, nem kaptak pinget a rangjukon keresztül, és a rangjuk illik a kereséshez (rang szerinti
  // keresésnél kell ismert, a tartományba eső rang). A kereső rangjához legközelebbiek elöl, legfeljebb MAX_ALERTS_PER_SEARCH.
  async pickAlertRecipients(guild, post, modeData, channel, pingedRoleIds = []) {
    const subscribers = await this.alerts.subscribersOf(guild.id, post.mode);
    if (!subscribers.length) return [];
    const open = await this.listPosts(guild.id, { statuses: [STATUS.OPEN], limit: 100 });
    const busy = new Set(open.flatMap((item) => item.members.map((member) => member.id)));
    const already = new Set(post.meta?.alerted ?? []);
    const ladder = modeData?.ladder ?? [];
    const range = post.meta?.range;
    const rankScoped = range && range.scope !== 'any' && !range.isEverything;
    const ownerIndex = post.members.find((member) => member.id === post.ownerId)?.rankIndex;
    const now = Date.now();
    const candidates = [];
    for (const userId of subscribers) {
      if (userId === post.ownerId || busy.has(userId) || already.has(userId) || !this.alerts.canSend(userId, now)) continue;
      const member = guild.members?.cache?.get(userId);
      if (!member || member.user?.bot) continue;
      if (Number(member.communicationDisabledUntilTimestamp ?? 0) > now) continue;
      if (pingedRoleIds.some((roleId) => member.roles?.cache?.has(roleId))) continue;
      if (channel?.permissionsFor?.(member)?.has?.(PermissionFlagsBits.ViewChannel) === false) continue;
      const rank = detectRank(member, ladder);
      if (rankScoped && !(rank && isRankInRange(range, rank))) continue;
      const distance = rank && Number.isInteger(ownerIndex) ? Math.abs(rank.index - ownerIndex) : Number.MAX_SAFE_INTEGER;
      candidates.push({ userId, distance });
    }
    return candidates
      .sort((a, b) => a.distance - b.distance)
      .slice(0, MAX_ALERTS_PER_SEARCH)
      .map((candidate) => candidate.userId);
  }

  // A privát üzenetek kiküldése a háttérben, egymás után. Aki letiltotta a privát üzeneteket a szerver tagjaitól, arról a
  // feliratkozás lekerül (úgysem kapná meg).
  sendAlerts(post, userIds) {
    const payload = { ...buildAlertMessage(post), allowedMentions: { parse: [] } };
    const run = async () => {
      for (const [index, userId] of userIds.entries()) {
        if (this.stopped) return;
        this.alerts.markSent(userId);
        const user = this.client.users.cache.get(userId) ?? await this.client.users.fetch(userId).catch(() => null);
        await user?.send(payload).catch(async (error) => {
          if (Number(error?.code) === 50007) await this.alerts.setModes(post.guildId, userId, []).catch(() => {});
          else logError(`„Szólj, ha keresnek” üzenet sikertelen (#${post.id})`, error);
        });
        if (index < userIds.length - 1 && this.alertGapMs > 0) await new Promise((resolve) => setTimeout(resolve, this.alertGapMs));
      }
    };
    this.alertsInflight = run().catch((error) => logError('a feliratkozók értesítése sikertelen', error));
    return this.alertsInflight;
  }

  // A beállítások privát nézete (a hirdetés 🔔 gombja). `postId`: a hirdetés, amelyről nyílt (annak módja az ajánlott).
  async openAlerts(interaction, postId) {
    await this.openPrivateView(interaction);
    const post = Number.isInteger(postId) ? await this.getPostIn(interaction.guildId, postId).catch(() => null) : null;
    await this.present(interaction, await this.alertSettingsPayload(interaction, { suggestedMode: post?.mode ?? null }));
  }

  // Feliratkozás módosítása: `modes` az új lista (a menüből), `add`: hozzáadás a meglévőkhöz (a gyors „Kérem” gomb).
  async setAlerts(interaction, modes, { add = false } = {}) {
    await this.openPrivateView(interaction);
    const guildId = interaction.guildId;
    const current = await this.alerts.get(guildId, interaction.user.id);
    const wanted = add ? [...(current?.modes ?? []), ...modes] : modes;
    const saved = await this.alerts.setModes(guildId, interaction.user.id, wanted.filter((mode) => Object.hasOwn(MODES, mode)));
    const notice = saved.length
      ? `Mentve. Szólok privátban, ha ${saved.map((mode) => `**${MODES[mode].label}**`).join(', ')} keresés indul, amely illik a rangodhoz.`
      : 'Kikapcsolva: nem kapsz több privát üzenetet a keresésekről.';
    await this.present(interaction, await this.alertSettingsPayload(interaction, { notice }));
  }

  async alertSettingsPayload(interaction, { notice = null, suggestedMode = null } = {}) {
    const guild = interaction.guild;
    const subscription = await this.alerts.get(guild.id, interaction.user.id);
    const member = await this.memberOf(interaction);
    const directory = await this.ranks.get(guild);
    const ranks = Object.fromEntries(Object.keys(MODES).map((modeKey) => {
      const rank = member ? detectRank(member, directory.modes[modeKey]?.ladder ?? []) : null;
      return [modeKey, rank];
    }));
    return buildAlertSettingsView({
      modes: subscription?.modes ?? [],
      ranks,
      suggestedMode,
      notice,
      rankHint: this.rankSetupHint(),
    });
  }

  // Hol állítható be a rang: a rangválasztó csatornája, ha ismert.
  rankSetupHint() {
    const channelId = this.client.selfRoles?.channelId;
    return channelId ? `a <#${channelId}> csatornán, a „Rangjaim beállítása” gombbal` : 'a rangválasztónál';
  }

  // Kiket értesítünk (a tulajdonos döntése, 2026-11-29: kevesebb, de célzottabb ping):
  //   - rang szerinti keresésnél (hasonló / ugyanaz a rang, ismert kereső-ranggal) csak a rangokat: legfeljebb MAX_RANK_PINGS
  //     rangot a keresett tartományból, a kereső rangjához legközelebbieket (azonos távolságnál a magasabbat); a játékmód
  //     rangja (@Premier stb.) ilyenkor nem kap pinget;
  //   - „Bármilyen rangnál”, ha a kereső rangját nem ismerjük, vagy a tartományban nincs rang-szerepkör: a játékmód rangját.
  // Csendes csatorna: egy rangot (a játékmód rangját is) ROLE_PING_COOLDOWN_MS-on belül csak egyszer pingelünk; ha minden
  // érintett rang várakozik, a hirdetés ping nélkül megy ki (a feliratkozók privátban akkor is értesülnek, a kereső pedig a
  // Kezelés → Újra értesít gombbal később szólhat).
  computePings(guild, modeData, range, ownerRankKey) {
    const ladder = modeData?.ladder ?? [];
    const ownerPosition = ladder.findIndex((entry) => entry.key === ownerRankKey);
    const rankScoped = range && range.scope !== 'any' && !range.isEverything;
    if (rankScoped && ownerPosition >= 0) {
      const inRange = new Set(range.keys ?? []);
      const roleIds = ladder
        .map((entry, position) => ({ entry, position }))
        .filter(({ entry }) => inRange.has(entry.key))
        .sort((a, b) => Math.abs(a.position - ownerPosition) - Math.abs(b.position - ownerPosition) || b.position - a.position)
        .flatMap(({ entry }) => entry.roleIds)
        .filter((roleId) => roleId !== modeData?.modeRoleId && guild.roles.cache.has(roleId));
      if (roleIds.length) return this.evaluateRoles(guild, [...new Set(roleIds)], MAX_RANK_PINGS);
    }
    return this.evaluateRoles(guild, [modeData?.modeRoleId].filter(Boolean));
  }

  evaluateRoles(guild, roleIds, limit = Infinity) {
    const botPermissions = guild.members?.me?.permissions;
    const allowed = [];
    const suppressed = [];
    for (const roleId of roleIds) {
      if (allowed.length >= limit) break;
      const role = guild.roles.cache.get(roleId);
      if (!role) continue;
      if (!(role.mentionable || botPermissions?.has?.(PermissionFlagsBits.MentionEveryone))) {
        suppressed.push({ roleId, reason: 'unpingable' });
        continue;
      }
      const remaining = this.pingLedger.roleCooldownRemaining(roleId);
      if (remaining > 0) {
        suppressed.push({ roleId, reason: 'cooldown', remaining });
        continue;
      }
      allowed.push(roleId);
    }
    return { allowed, suppressed };
  }

  async resolveModeChannel(guild, modeKey) {
    const channelId = await this.channelIdFor(guild.id, modeKey);
    const channel = guild.channels.cache.get(channelId)
      ?? await guild.channels.fetch(channelId).catch(() => null)
      ?? await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return null;
    return channel;
  }

  // --- Jelentkezés / kilépés ---

  // Jelentkezés. Ha a tagnak van másik aktív keresése: a saját, jelentkező nélküli keresése magától lezárul; ha máshová
  // jelentkezett, megerősítés után (Átjelentkezem, `allowSwitch`) onnan kilép. `force`: a rangeltérés már megerősítve.
  async join(interaction, postId, { force = false, allowSwitch = false } = {}) {
    await this.ackUpdate(interaction);
    const guild = interaction.guild;
    const user = interaction.user;

    const outcome = await this.withUserLock(user.id, async () => {
      // A tag másik aktív keresése (a tag zárolása alatt ez nem változhat a tag saját műveletétől). Ha van, mindkét keresés
      // zárolódik, azonosító szerinti sorrendben, hogy két egymás felé átjelentkező tag ne várjon egymásra.
      const otherId = (await this.activePostsOf(interaction.guildId, user.id)).find((item) => item.id !== postId)?.id ?? null;
      const run = () => this.joinLocked(interaction, postId, otherId, { force, allowSwitch });
      if (!otherId) return this.withPostLock(postId, run);
      const [first, second] = [postId, otherId].sort((a, b) => a - b);
      return this.withPostLock(first, () => this.withPostLock(second, run));
    });

    if (outcome.error) {
      await this.present(interaction, { content: outcome.error }, { post: outcome.post });
      return;
    }
    if (outcome.switchConfirm) {
      await this.present(interaction, buildSwitchConfirmView(outcome.post, adRef(outcome.other)), { post: outcome.post });
      return;
    }
    if (outcome.confirm) {
      await this.present(
        interaction,
        buildJoinConfirmView(outcome.post, outcome.post.meta.range, outcome.rank, { switching: outcome.switching }),
        { post: outcome.post },
      );
      return;
    }

    const { post, becameFull, room, rank, released } = outcome;
    const rankNote = rank || !isRanked(post.mode) ? '' : `\nNincs rangod beállítva ehhez a módhoz, így a kereső nem látja a rangodat (${this.rankSetupHint()} add meg).`;
    const releaseNote = !released ? ''
      : released.kind === 'close'
        ? `\nA saját, jelentkező nélküli keresésedet (${adRef(released.post)}) lezártam.`
        : `\nKiléptél a(z) ${adRef(released.post)} keresésből.`;
    if (becameFull) {
      // A csapat a kereső szobájába hívódott (nem nyílt új szoba): a jelentkező oda kerül, ahol a kereső ül.
      const moved = room && post.meta.roomShared ? await this.moveJoinerToRoom(guild, user.id, room) : null;
      const roomText = room && moved ? this.roomMoveText(moved, room) : room ? `A hangszoba: <#${room.id}>` : null;
      await this.present(interaction, {
        content: roomText
          ? `🎉 Megvan a csapat! ${roomText}${releaseNote}${rankNote}`
          : `🎉 Megvan a csapat! A privát hangszobát most nem sikerült létrehozni, az adminisztrátorok értesítve vannak. A kereső a hirdetés **Kezelés** gombjával újra megpróbálhatja, addig egyeztessetek privátban.${releaseNote}${rankNote}`,
      }, { post });
      await this.announceFull(interaction, post, room);
      return;
    }
    // A kereső szobája most (élőben, nem a hirdetés esetleg néhány másodperccel későbbi állapota szerint).
    const adChannel = guild.channels.cache.get(post.channelId) ?? this.client.channels.cache.get(post.channelId);
    const ownerRoom = this.shareableVoiceChannel(guild, this.ownerVoiceChannel(guild, post.ownerId), adChannel);
    // Ha a kereső nem ül hangszobában, de a kereséssel szoba is nyílt, a jelentkező oda mehet.
    const joinRoom = ownerRoom ?? this.openedRoomOf(post, guild);
    const moved = joinRoom ? await this.moveJoinerToRoom(guild, user.id, joinRoom) : null;
    const roomHint = joinRoom ? `\n${this.roomMoveText(moved, joinRoom, { ownerInside: Boolean(ownerRoom) })}` : '';
    await this.present(interaction, {
      content: `Csatlakoztál (${filledSeats(post)}/${post.teamSize}). A keresőt értesítettük.${roomHint}${releaseNote}${rankNote}`,
      components: joinRoom && moved !== 'moved' && moved !== 'already' ? [roomLinkRow(joinRoom)] : [],
    }, { post });
    await this.notifyOwner(interaction, post, rank);
  }

  // A jelentkezés zárolt része (a tag és a keresés(ek) zárolásában fut, lásd join).
  async joinLocked(interaction, postId, otherId, { force, allowSwitch }) {
    const guild = interaction.guild;
    const user = interaction.user;
    const post = await this.getPostIn(interaction.guildId, postId);
    if (!post) return { error: 'Ez a keresés már nem elérhető.' };
    if (post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
    if (Date.now() >= post.expiresAt && !(await this.keepPastExpiry(post))) {
      await this.finishLocked(post, STATUS.EXPIRED, { reason: 'expired' });
      return { error: 'Ez a keresés lejárt.', post };
    }
    if (post.ownerId === user.id) return { error: 'Te vagy a kereső.', post };
    if (post.members.some((member) => member.id === user.id)) return { error: 'Már jelentkeztél erre a keresésre.', post };
    if (post.meta.removed?.includes(user.id)) return { error: 'A kereső eltávolított ebből a keresésből.', post };
    if (post.meta.roomOpened && this.client.tempVoiceManager?.isRejectedFrom?.(post.roomChannelId, user.id)) {
      return { error: 'A kereső kirúgott a hangszobájából, ezért erre a keresésre nem jelentkezhetsz.', post };
    }
    const leftAgo = Date.now() - Number(post.meta.leftAt?.[user.id] ?? 0);
    if (leftAgo < REJOIN_COOLDOWN_MS) {
      return { error: `Nemrég léptél ki ebből a keresésből, ${formatDuration(REJOIN_COOLDOWN_MS - leftAgo)} múlva jelentkezhetsz újra.`, post };
    }

    // Élőben nézzük, kik ülnek a kereső szobájában: a teli csapatba csak az jelentkezhet, aki már bent van.
    await this.syncRoomMates(post, guild);
    if (stillNeeded(post) === 0 && !post.meta.mates.some((mate) => mate.id === user.id)) {
      return { error: 'Most teli a csapat: a többiek már a kereső hangszobájában ülnek. Ha valaki kilép, újra lehet csatlakozni.', post };
    }

    const member = await this.memberOf(interaction);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) return { error: blocked, post };

    // A másik aktív keresés: a saját, jelentkező nélküli lezárul, a máshová szóló jelentkezésből (megerősítés után) kilép.
    let release = null;
    const other = otherId ? await this.getPost(otherId) : null;
    if (other && other.status === STATUS.OPEN && other.members.some((member) => member.id === user.id)) {
      if (other.ownerId === user.id) {
        if (joinerCount(other) > 0) {
          return { error: `Van egy saját aktív keresésed jelentkezőkkel (${adRef(other)}). Előbb zárd le a hirdetés **Kezelés** gombjával, mielőtt másikra jelentkezel.`, post };
        }
        release = { kind: 'close', post: other };
      } else if (!allowSwitch) {
        return { switchConfirm: true, post, other };
      } else {
        release = { kind: 'leave', post: other };
      }
    }

    const directory = await this.ranks.get(guild);
    const ladder = directory.modes[post.mode].ladder;
    const rank = member ? detectRank(member, ladder) : null;
    const range = post.meta?.range;
    if (!force && rank && range && !isRankInRange(range, rank)) {
      return { confirm: true, post, rank, switching: release?.kind === 'leave' };
    }

    post.members.push({
      id: user.id,
      name: clip(member?.displayName ?? user.globalName ?? user.username, 40),
      avatar: user.displayAvatarURL?.({ size: 128, extension: 'png', forceStatic: true }) ?? null,
      rankKey: rank?.key ?? null,
      rankLabel: rank?.label ?? null,
      rankEmoji: rank?.emoji ?? null,
      rankIndex: rank?.index ?? null,
      joinedAt: Date.now(),
      // Aki már a kiíráskor a keresővel ült, a saját (foglalt) helyén marad, nem vesz el szabad helyet.
      ...(post.meta.friendIds?.includes(user.id) ? { seat: 'friend' } : {}),
    });
    post.meta.mates = post.meta.mates.filter((mate) => mate.id !== user.id);

    let room = null;
    const becameFull = joinersFull(post);
    if (becameFull) {
      absorbMates(post);
      post.status = STATUS.FULL;
      post.closedAt = Date.now();
      room = await this.ensureRoom(post, guild);
    } else if (post.meta.roomOpened && !this.openedRoomOf(post, guild)) {
      // A kereséssel nyílt szoba közben üresen törlődött: a jelentkezőnek (és a keresőnek) új nyílik.
      await this.openSearchRoom(post, guild, guild.channels.cache.get(post.channelId));
    } else if (post.roomChannelId && !post.roomDeletedAt) {
      await this.syncRoomPermissions(post, guild);
    }
    await this.savePost(post);
    await this.editPostMessage(post);
    // A jelentkezés után a korábbi keresés: ha ez nem sikerül, a jelentkezés akkor is érvényes (a hibát naplózzuk).
    let released = null;
    try {
      if (release?.kind === 'close') await this.finishLocked(release.post, STATUS.CLOSED, { reason: 'joined_other', byUserId: user.id });
      if (release?.kind === 'leave') await this.removeJoinerLocked(release.post, user.id, guild);
      released = release;
    } catch (error) {
      logError(`a korábbi keresés (#${release?.post?.id}) elengedése sikertelen`, error);
    }
    return { post, becameFull, room, rank, released };
  }

  // A jelentkező átrakása abba a hangszobába, ahol a kereső ül. A Discord csak hangcsatornában ülő tagot enged áthelyezni:
  // aki nincs hangban, azt a bot nem tudja behúzni, ő a szoba linkjét kapja. Csak a hirdetésen is mutatott (nyilvános vagy
  // nem zárt csapat-) szobába, illetve a csapat szobájába rakunk át; a tele szobába nem. Az eredmény:
  // 'moved' | 'already' | 'not_in_voice' | 'full' | 'failed'.
  async moveJoinerToRoom(guild, userId, room) {
    const member = guild.members?.cache?.get(userId) ?? await guild.members?.fetch?.(userId).catch(() => null);
    const currentId = member?.voice?.channelId ?? null;
    if (!currentId || typeof member.voice.setChannel !== 'function') return 'not_in_voice';
    if (currentId === room.id) return 'already';
    const limit = Number(room.userLimit ?? 0);
    if (limit > 0 && (room.members?.size ?? 0) >= limit) return 'full';
    const result = await raceTimeout(
      member.voice.setChannel(room.id, 'Csapattárs-kereső: csatlakozott a kereséshez').then(() => true),
      MOVE_TIMEOUT_MS,
    );
    return result === true ? 'moved' : 'failed';
  }

  roomMoveText(moved, room, { ownerInside = true } = {}) {
    if (!ownerInside) {
      return moved === 'moved' || moved === 'already'
        ? `A csapat hangszobájában vagy: <#${room.id}>`
        : `A csapat hangszobája: <#${room.id}> – koppints rá a belépéshez.`;
    }
    switch (moved) {
      case 'moved': return `Átraktalak a kereső hangszobájába: <#${room.id}>`;
      case 'already': return `Már a kereső hangszobájában vagy: <#${room.id}>`;
      case 'full': return `A kereső itt vár: <#${room.id}> (a szoba most tele van, ezért nem raktalak át).`;
      case 'failed': return `A kereső itt vár: <#${room.id}> (most nem sikerült átrakni, lépj be kézzel).`;
      // A Discord nem enged hangcsatornán kívüli tagot behúzni: a link egy koppintással beléptet.
      default: return `A kereső itt vár: <#${room.id}> – koppints rá a belépéshez. (Ha csatlakozáskor már ülsz egy hangcsatornában, a bot magától átrak.)`;
    }
  }

  async leave(interaction, postId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withUserLock(interaction.user.id, () => this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (post.ownerId === interaction.user.id) return { error: 'Te vagy a kereső, a hirdetést a **Kezelés** gombnál zárhatod le.', post };
      if (!post.members.some((member) => member.id === interaction.user.id)) return { error: 'Nem jelentkeztél erre a keresésre.', post };

      await this.removeJoinerLocked(post, interaction.user.id, interaction.guild);
      return { post };
    }));
    await this.present(interaction, { content: outcome.error ?? 'Kiléptél a keresésből.' }, { post: outcome.post });
  }

  // Zárolt környezetben hívandó: a jelentkező kilép (a kilépés ideje az újrajelentkezési várakozáshoz), a hangszoba joga és a
  // hirdetés frissül.
  async removeJoinerLocked(post, userId, guild) {
    post.members = post.members.filter((member) => member.id !== userId);
    post.meta.leftAt = { ...(post.meta.leftAt ?? {}), [userId]: Date.now() };
    // Ha még a kereső szobájában ül, attól nem kerül vissza a csapatba.
    if (this.mateRoom(post, guild)?.members?.has?.(userId)) declineMate(post, userId);
    if (post.roomChannelId && !post.roomDeletedAt) await this.syncRoomPermissions(post, guild);
    await this.savePost(post);
    await this.editPostMessage(post);
  }

  // A tag kilép abból a (nem saját) nyitott keresésből, amelyre jelentkezett. A tag zárolásában hívandó. Visszaad: a keresés,
  // amelyből kilépett, vagy null.
  async leaveJoinedSearch(guild, userId) {
    const joined = (await this.activePostsOf(guild.id, userId)).find((post) => post.ownerId !== userId);
    if (!joined) return null;
    return this.withPostLock(joined.id, async () => {
      const post = await this.getPost(joined.id);
      if (!post || post.status !== STATUS.OPEN || !post.members.some((member) => member.id === userId)) return null;
      await this.removeJoinerLocked(post, userId, guild);
      return post;
    });
  }

  async notifyOwner(interaction, post, rank) {
    const link = messageUrlFor(post) ?? '';
    const room = this.openedRoomOf(post, interaction.guild);
    const text = [
      `<@${interaction.user.id}> csatlakozott a keresésedhez (${filledSeats(post)}/${post.teamSize}).`,
      rank ? `Rangja: ${rank.emoji ? `${rank.emoji} ` : ''}${rank.label}` : (isRanked(post.mode) ? 'Nincs megadott rangja.' : null),
      room ? `A hangszobátok: <#${room.id}>` : null,
      link,
    ].filter(Boolean).join('\n');
    const owner = this.client.users.cache.get(post.ownerId) ?? await this.client.users.fetch(post.ownerId).catch(() => null);
    const sent = await owner?.send({ content: text }).then(() => true).catch(() => false);
    if (!sent) {
      // Ha a kereső tiltja a privát üzeneteket, a csatornában szólunk neki (rövid ideig látszik).
      const notice = await interaction.channel?.send({
        content: `<@${post.ownerId}> ${interaction.user.username} csatlakozott a keresésedhez (${filledSeats(post)}/${post.teamSize}).`,
        allowedMentions: { users: [post.ownerId] },
      }).catch(() => null);
      if (notice) {
        const timer = setTimeout(() => notice.delete().catch(() => {}), NOTICE_DELETE_MS);
        timer.unref?.();
      }
    }
  }

  async announceFull(interaction, post, room) {
    const mentions = post.members.map((member) => `<@${member.id}>`).join(' ');
    const roomText = room ? ` Hangszoba: <#${room.id}>` : '';
    const ruleNote = room ? roomRuleNote(post) : '';
    const payload = {
      content: `🎉 **Megvan a csapat!** ${mentions}.${roomText}${ruleNote ? `\n${ruleNote}` : ''}`,
      allowedMentions: { users: post.members.map((member) => member.id) },
    };
    const channel = this.client.channels.cache.get(post.channelId) ?? interaction.channel;
    const original = post.messageId ? await channel?.messages?.fetch(post.messageId).catch(() => null) : null;
    const sent = (await original?.reply?.(payload).catch(() => null)) ?? (await channel?.send(payload).catch(() => null));
    if (sent) await this.rememberNotice(post.id, sent).catch((error) => logError(`az értesítés feljegyzése sikertelen (#${post.id})`, error));
  }

  // --- Kezelés (kereső / adminisztrátor) ---

  isStaff(interaction) {
    const permissions = interaction.memberPermissions;
    return Boolean(permissions?.has?.(PermissionFlagsBits.ManageMessages) || permissions?.has?.(PermissionFlagsBits.ModerateMembers));
  }

  // Adminisztrátor a bot szintjei szerint (Próbaidős Admin és följebb) vagy a Discord jogai szerint.
  isStaffMember(interaction) {
    return this.isStaff(interaction)
      || (interaction.member ? resolveMemberStaffLevel(interaction.member) >= STAFF_LEVELS.PROBAIDOS_ADMIN : false);
  }

  canManage(interaction, post) {
    return post.ownerId === interaction.user.id || this.isStaffMember(interaction);
  }

  // A csapat tagjai (a kereső és a jelentkezők) és az adminisztrátorok.
  isTeamMember(interaction, post) {
    return post.members.some((member) => member.id === interaction.user.id) || this.isStaffMember(interaction);
  }

  bumpState(post) {
    return { used: Number(post.meta?.bumps ?? 0), max: MAX_BUMPS };
  }

  // A kezelőpanel újrarajzolása a művelet eredményével (a panel a helyén frissül). Ha a keresés közben lezárult, a panel helyett
  // az eredmény látszik.
  async presentManage(interaction, postId, notice) {
    const post = await this.getPost(postId);
    if (post && isActive(post)) {
      await this.present(interaction, buildManageView(post, { notice, bumps: this.bumpState(post) }), { post });
    } else {
      await this.present(interaction, { content: notice }, { post });
    }
  }

  async close(interaction, postId, { confirmed = false } = {}) {
    await this.ackUpdate(interaction);
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'A keresést csak a kereső (vagy egy adminisztrátor) zárhatja le.', post };
      // Jelentkezőkkel már nem lezárunk egyetlen kattintásra (elütés ellen).
      if (!confirmed && joinerCount(post) > 0) return { confirm: true, post };
      const byOwner = post.ownerId === interaction.user.id;
      await this.finishLocked(post, STATUS.CLOSED, { reason: byOwner ? 'owner' : 'staff', byUserId: interaction.user.id });
      return { post };
    });
    if (outcome.confirm) {
      await this.present(interaction, buildCloseConfirmView(outcome.post, joinerCount(outcome.post)), { post: outcome.post });
      return;
    }
    await this.present(interaction, { content: outcome.error ?? 'A keresést lezártam.' }, { post: outcome.post });
  }

  async manage(interaction, postId) {
    await this.openPrivateView(interaction);
    const post = await this.getPostIn(interaction.guildId, postId);
    if (!post || !isActive(post)) {
      await this.present(interaction, { content: 'Ez a keresés már lezárult.' }, { post });
      return;
    }
    if (!this.canManage(interaction, post)) {
      await this.present(interaction, { content: 'A keresést csak a kereső (vagy egy adminisztrátor) kezelheti.' }, { post });
      return;
    }
    await this.present(interaction, buildManageView(post, { bumps: this.bumpState(post) }), { post });
  }

  async openEdit(interaction, postId) {
    const post = await this.getPostIn(interaction.guildId, postId);
    if (!post || post.status !== STATUS.OPEN) {
      await interaction.reply(ephemeral('Ez a keresés már lezárult.'));
      return;
    }
    if (!this.canManage(interaction, post)) {
      await interaction.reply(ephemeral('A keresést csak a kereső (vagy egy adminisztrátor) szerkesztheti.'));
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(`${PREFIX}editform:${post.id}`)
      .setTitle(`Keresés #${post.id} szerkesztése`);
    const maxWanted = post.teamSize - 1;
    if (maxWanted > 1) {
      modal.addLabelComponents(new LabelBuilder()
        .setLabel('Hány társat keresel?')
        .setDescription('Rajtad kívül hány játékos kell összesen (a már jelentkezőket is beleértve).')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('wanted')
          .setRequired(true)
          .addOptions(Array.from({ length: maxWanted }, (_, index) => ({
            label: `${index + 1} játékos`,
            value: String(index + 1),
            default: index + 1 === post.wanted,
          })))));
    }
    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Mikor játszanátok?')
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId('when')
        .setRequired(true)
        .addOptions(buildWhenOptions(Date.now(), { includeKeep: true }).map((option, index) => ({
          label: option.label,
          value: option.value,
          description: option.description,
          default: index === 0,
        })))));
    const noteInput = new TextInputBuilder()
      .setCustomId('note')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setMaxLength(MAX_NOTE_LENGTH);
    if (post.note) noteInput.setValue(post.note);
    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Megjegyzés')
      .setDescription('Nem kötelező. Linket nem tehetsz bele.')
      .setTextInputComponent(noteInput));
    await this.showModalSafely(interaction, () => modal);
  }

  async submitEdit(interaction, postId) {
    // A szerkesztő űrlap a kezelőpanelről nyílik: a panel a helyén frissül.
    await this.openPrivateView(interaction);

    const noteResult = sanitizeNote(interaction.fields.getTextInputValue('note'));
    if (!noteResult.ok) {
      await this.presentManage(interaction, postId, 'A megjegyzésben nem lehet link vagy meghívó, ezért nem mentettem.');
      return;
    }

    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.' };
      if (!this.canManage(interaction, post)) return { error: 'A keresést csak a kereső (vagy egy adminisztrátor) szerkesztheti.' };

      const wantedRaw = post.teamSize - 1 > 1 ? Number(this.readSelect(interaction, 'wanted')[0]) : post.wanted;
      const wantedBefore = post.wanted;
      if (Number.isInteger(wantedRaw)) post.wanted = Math.max(1, Math.min(post.teamSize - 1, wantedRaw));
      post.note = noteResult.text;

      const whenValue = this.readSelect(interaction, 'when')[0] ?? 'keep';
      if (whenValue !== 'keep') {
        const when = resolveWhen(whenValue, Date.now());
        post.whenLabel = when.label;
        post.meta.startsAt = when.startsAt;
        post.meta.whenKind = when.kind;
        post.expiresAt = Math.min(when.expiresAt, post.createdAt + MAX_LIFETIME_MS);
      }

      let room = null;
      let becameFull = false;
      await this.syncRoomMates(post, interaction.guild);
      if (post.wanted !== wantedBefore) keepOneSeatOpen(post);
      if (joinersFull(post)) {
        becameFull = true;
        absorbMates(post);
        post.status = STATUS.FULL;
        post.closedAt = Date.now();
        room = await this.ensureRoom(post, interaction.guild);
      }
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, becameFull, room };
    });

    if (outcome.error) {
      await this.present(interaction, { content: outcome.error });
      return;
    }
    if (outcome.becameFull) {
      await this.present(interaction, { content: 'Mentve. Mivel már annyian vagytok, ahányan kellettek, a csapat kész.' });
      await this.announceFull(interaction, outcome.post, outcome.room);
      return;
    }
    await this.presentManage(interaction, postId, 'Mentve, a hirdetés frissült.');
  }

  async extend(interaction, postId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'A keresést csak a kereső (vagy egy adminisztrátor) hosszabbíthatja.', post };
      const limit = post.createdAt + MAX_LIFETIME_MS;
      if (post.expiresAt >= limit) return { error: `Ennél tovább nem hosszabbítható (legfeljebb ${MAX_LIFETIME_MS / HOUR_MS} óra).`, post };
      post.expiresAt = Math.min(Math.max(post.expiresAt, Date.now()) + EXTEND_STEP_MS, limit);
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post };
    });
    await this.presentManage(
      interaction,
      postId,
      outcome.error
        ? outcome.error
        : outcome.post.meta.voiceHold
          ? `Meghosszabbítva. Amíg a kereső hangcsatornában van, a keresés nem jár le; utána legkorábban <t:${Math.floor(outcome.post.expiresAt / 1000)}:R>.`
          : `Meghosszabbítva: a keresés most <t:${Math.floor(outcome.post.expiresAt / 1000)}:R> jár le.`,
    );
  }

  // A kereső (vagy adminisztrátor) eltávolít egy jelentkezőt; az illető ugyanerre a keresésre nem jelentkezhet újra.
  async kick(interaction, postId, memberId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'Jelentkezőt csak a kereső (vagy egy adminisztrátor) távolíthat el.', post };
      const removed = post.members.find((member) => member.id === memberId);
      if (memberId === post.ownerId || !removed) {
        return { error: 'Ez a tag nincs a jelentkezők között.', post };
      }
      post.members = post.members.filter((member) => member.id !== memberId);
      post.meta.removed = [...new Set([...(post.meta.removed ?? []), memberId])];
      if (post.roomChannelId && !post.roomDeletedAt) await this.syncRoomPermissions(post, interaction.guild);
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, name: plainName(removed.name, 'A jelentkező') };
    });
    await this.presentManage(
      interaction,
      postId,
      outcome.error ? outcome.error : `${outcome.name} eltávolítva a keresésből.`,
    );
  }

  // Újra értesítés: ugyanazokat a rangokat pingeli, ha a keresés nem halad. Korlátozva: 20 perc a két értesítés között,
  // legfeljebb 3 alkalom, és a rangonkénti ping-védelem is érvényes.
  async bump(interaction, postId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'Újra értesíteni csak a kereső (vagy egy adminisztrátor) tud.', post };
      if (stillNeeded(post) === 0) return { error: 'Most teli a csapat, nincs kit keresni. Ha valaki kilép a szobából, újra értesíthetsz.', post };
      const now = Date.now();
      const sinceLast = now - Number(post.meta.lastBumpAt ?? 0);
      if (post.meta.lastBumpAt && sinceLast < BUMP_COOLDOWN_MS) {
        return { error: `Újra értesíteni ${formatDuration(BUMP_COOLDOWN_MS - sinceLast)} múlva lehet.`, post };
      }
      // Közvetlenül egy értesítés után (kiírás vagy előző újra értesítés) nem megy: a rangok úgyis várakoznának.
      const sinceNotified = now - Math.max(post.createdAt, Number(post.meta.lastBumpAt ?? 0));
      if (sinceNotified < ROLE_PING_COOLDOWN_MS) {
        return { error: `A rangok nemrég értesítést kaptak, ${formatDuration(ROLE_PING_COOLDOWN_MS - sinceNotified)} múlva próbáld újra.`, post };
      }
      if (Number(post.meta.bumps ?? 0) >= MAX_BUMPS) {
        return { error: `Ennél többször nem lehet újra értesíteni (legfeljebb ${MAX_BUMPS}×). Indíts új keresést, ha szükséges.`, post };
      }

      const guild = interaction.guild;
      const directory = await this.ranks.get(guild);
      const ownerRankKey = post.members.find((member) => member.id === post.ownerId)?.rankKey ?? null;
      const pings = this.computePings(guild, directory.modes[post.mode], post.meta.range, ownerRankKey);
      if (!pings.allowed.length) {
        const wait = pings.suppressed.find((item) => item.reason === 'cooldown');
        return {
          error: wait
            ? `A rangok nemrég értesítést kaptak, ${formatDuration(wait.remaining)} múlva próbáld újra.`
            : 'Most egyetlen rang sem értesíthető. Jelezd az adminisztrátoroknak.',
          post,
        };
      }

      const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
      const original = post.messageId ? await channel?.messages?.fetch(post.messageId).catch(() => null) : null;
      const payload = {
        content: `🔔 ${pings.allowed.map((id) => `<@&${id}>`).join(' ')} · **${MODES[post.mode].label}**: még **${stillNeeded(post)}** játékos kell! ${messageUrlFor(post) ?? ''}`.trim(),
        allowedMentions: { roles: pings.allowed },
      };
      const sent = (await original?.reply?.(payload).catch(() => null)) ?? (await channel?.send(payload).catch(() => null));
      if (!sent) {
        return { error: 'Az értesítést nem sikerült kiküldeni.', post };
      }
      this.pingLedger.markPinged(pings.allowed);
      post.meta.lastBumpAt = now;
      post.meta.bumps = Number(post.meta.bumps ?? 0) + 1;
      post.meta.noticeIds = [...(post.meta.noticeIds ?? []), String(sent.id)];
      // A még nem értesített feliratkozók is szólást kapnak (akik már kaptak üzenetet erről a keresésről, nem kapnak újat).
      const alertIds = await this.pickAlertRecipients(guild, post, directory.modes[post.mode], channel, pings.allowed).catch(() => []);
      post.meta.alerted = [...(post.meta.alerted ?? []), ...alertIds];
      await this.savePost(post);
      if (alertIds.length) this.sendAlerts(post, alertIds);
      return { post, roles: pings.allowed };
    });
    await this.presentManage(
      interaction,
      postId,
      outcome.error ? outcome.error : `Újra értesítve: ${outcome.roles.map((id) => `<@&${id}>`).join(' ')}`,
    );
  }

  // Hangszoba nyitása a kész csapatnak (ha a szoba nem jött létre, vagy már törlődött). A csapat tagjai és az adminisztrátorok
  // nyithatják. Ha a kereső épp egy csapat-szobában ül, a csapat oda hívódik; egyébként privát szoba nyílik.
  async openRoom(interaction, postId) {
    await this.ackUpdate(interaction);
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || !isActive(post)) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.isTeamMember(interaction, post)) return { error: 'A hangszobát csak a csapat tagjai (vagy egy adminisztrátor) nyithatják.', post };
      const existing = roomUrlFor(post);
      if (existing) return { post, url: existing, existed: true };
      const room = await this.ensureRoom(post, interaction.guild);
      if (!room) return { error: 'A hangszobát nem sikerült létrehozni. Jelezd az adminisztrátoroknak.', post };
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, url: roomUrlFor(post), room };
    });
    if (outcome.error) {
      await this.presentManage(interaction, postId, outcome.error);
      return;
    }
    const note = roomRuleNote(outcome.post);
    await this.presentManage(
      interaction,
      postId,
      `${outcome.existed ? 'A hangszoba' : 'A hangszoba elkészült'}: ${outcome.url}${note ? `\n${note}` : ''}`,
    );
  }

  // A „Mégse” a rangra figyelmeztető jelentkezés-megerősítésen: a privát üzenet rövid visszajelzésre vált.
  async cancelJoin(interaction) {
    await this.ackUpdate(interaction);
    await this.present(interaction, { content: 'Rendben, nem jelentkeztél.' });
  }

  // --- Állapotváltások ---

  // Zárolt környezetben hívandó: új állapot mentése és a kiírt üzenet frissítése.
  async finishLocked(post, status, { reason = null, byUserId = null } = {}) {
    post.status = status;
    post.closedAt = Date.now();
    post.meta.closeReason = reason;
    if (byUserId) post.meta.closedBy = byUserId;
    if (status !== STATUS.FULL) this.releaseSearchRoom(post);
    await this.savePost(post);
    await this.editPostMessage(post);
  }

  async finish(postId, status, details = {}) {
    return this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN) return null;
      await this.finishLocked(post, status, details);
      return post;
    });
  }

  // A kiírt hirdetés frissítése. Ha a Discord átmenetileg nem fogadja el, a takarítás később újra megpróbálja, így a hirdetés
  // nem marad tartósan elavult. Visszaad: igaz, ha nincs teendő vagy a frissítés sikerült.
  async editPostMessage(post) {
    if (!post.messageId) return true;
    const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(post.messageId).catch(() => null);
    if (!message) return true; // törölt hirdetés: nincs mit frissíteni (a törlést külön kezeljük)
    // A Components V2 jelző utólag nem tehető egy régi (embedes) üzenetre: ezeket nem szerkesztjük.
    if (message.flags?.has && !message.flags.has(MessageFlags.IsComponentsV2)) return true;
    try {
      try {
        await message.edit({ ...(await this.buildPostPayload(post)), allowedMentions: { parse: [] } });
      } catch (error) {
        // Ha a Discord a képes változatot utasítja el, a hirdetés kép nélkül (szöveges létszámsávval) frissül.
        if (!isRejectedContent(error)) throw error;
        await message.edit({ ...(await this.buildPostPayload(post, { withLobby: false })), allowedMentions: { parse: [] } });
      }
      this.pendingEdits.delete(post.id);
      return true;
    } catch (error) {
      if (Number(error?.code) === 10008) return true;
      const attempts = (this.pendingEdits.get(post.id) ?? 0) + 1;
      this.pendingEdits.set(post.id, attempts);
      // Csak az első kudarcot naplózzuk, a további újrapróbálkozások ne töltsék a konzolt.
      if (attempts === 1) logError(`a hirdetés frissítése sikertelen (#${post.id})`, error);
      return false;
    }
  }

  // --- A kereső hangszobája ---

  // A tag pillanatnyi hangcsatornája (null, ha nincs hangcsatornában).
  ownerVoiceChannel(guild, userId) {
    const member = guild.members?.cache?.get(userId);
    return member?.voice?.channel ?? guild.voiceStates?.cache?.get(userId)?.channel ?? null;
  }

  // Olyan hangcsatorna, amelybe a tagok is beléphetnek, így a hirdetésen érdemes mutatni: nem a „létrehozás” és nem az
  // AFK-csatorna, és vagy nyilvános (a @everyone látja és beléphet), vagy a mód kategóriájában lévő, nem zárt ideiglenes
  // csapat-szoba (az ugyanannak a közönségnek szól, mint a mód csatornái, akkor is, ha a hozzáférés rangokhoz kötött).
  shareableVoiceChannel(guild, channel, adChannel) {
    if (!channel || channel.type !== ChannelType.GuildVoice) return null;
    if (guild.afkChannelId && channel.id === guild.afkChannelId) return null;
    const tempVoice = this.client.tempVoiceManager;
    if (tempVoice?.isLobbyChannelId?.(channel.id)) return null;
    const everyone = guild.roles.everyone;
    if (channel.permissionsFor?.(everyone)?.has?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]) === true) return channel;
    const lockedForEveryone = channel.permissionOverwrites?.cache?.get(everyone.id)?.deny?.has?.(PermissionFlagsBits.Connect) === true;
    const inModeCategory = Boolean(adChannel?.parentId) && channel.parentId === adChannel.parentId;
    return tempVoice?.isManagedChannel?.(channel) === true && !lockedForEveryone && inModeCategory ? channel : null;
  }

  // A hirdetésen mutatott hangcsatorna azonosítója a keresőhöz (vagy null). `adChannel`: a hirdetés csatornája.
  currentOwnerRoomId(guild, userId, adChannel) {
    return this.shareableVoiceChannel(guild, this.ownerVoiceChannel(guild, userId), adChannel)?.id ?? null;
  }

  // A kereső hangcsatornában ül-e (bármelyikben, az AFK-csatornát kivéve): amíg igen, a keresése nem jár le.
  ownerInVoice(guild, userId) {
    const channel = this.ownerVoiceChannel(guild, userId);
    return Boolean(channel) && !(guild.afkChannelId && channel.id === guild.afkChannelId);
  }

  // A „nem jár le, amíg hangcsatornában van” állapot (meta.voiceHold) frissítése. Kilépéskor a lejárat legalább
  // VOICE_LEAVE_GRACE_MS-mal később lesz (de legfeljebb MAX_LIFETIME_MS a kiírástól). Visszaad: igaz, ha változott (mentendő).
  updateVoiceHold(post, inVoice, now = Date.now()) {
    if (Boolean(post.meta.voiceHold) === inVoice) return false;
    post.meta.voiceHold = inVoice;
    if (!inVoice) post.expiresAt = Math.max(post.expiresAt, Math.min(now + VOICE_LEAVE_GRACE_MS, post.createdAt + MAX_LIFETIME_MS));
    return true;
  }

  // Zárolt környezetben hívandó, ha a hirdetés lejárati ideje elmúlt: igaz, ha mégis marad. Marad, amíg a kereső
  // hangcsatornában ül, és akkor is, ha a hirdetés még hangcsatornában ülőnek mutatta, de közben kilépett (kihagyott esemény,
  // újraindítás): ilyenkor a kilépés utáni türelmi idő jár neki. A MAX_LIFETIME_MS felső korlát mindig érvényes.
  async keepPastExpiry(post) {
    const now = Date.now();
    if (now >= post.createdAt + MAX_LIFETIME_MS) return false;
    const guild = this.client.guilds.cache.get(post.guildId);
    const inVoice = guild ? this.ownerInVoice(guild, post.ownerId) : false;
    if (!this.updateVoiceHold(post, inVoice, now)) return inVoice;
    await this.savePost(post);
    await this.editPostMessage(post);
    return post.expiresAt > now;
  }

  // A kereső szobaváltását a hirdetés követi (a kereső belép egy hangszobába, átlép, kilép). Gyorsan váltakozó eseményeket
  // összevon, és a nem keresőket azonnal kiszűri (adatbázis nélkül).
  handleVoiceStateUpdate(oldState, newState) {
    if (oldState?.channelId === newState?.channelId) return;
    const userId = newState?.id ?? oldState?.id;
    const postId = userId ? this.openOwners.get(userId) : null;
    if (postId) this.scheduleRoomRefresh(postId);
    this.scheduleMatesRefresh(oldState, newState, userId);
    this.scheduleEmptiedRoom(oldState);
  }

  // Valaki belépett egy kereső szobájába, vagy kilépett onnan: a hirdetés képén és létszámában is ott lesz (vagy lekerül).
  scheduleMatesRefresh(oldState, newState, userId) {
    if (!this.openOwners.size) return;
    const channels = (newState?.guild ?? oldState?.guild)?.channels?.cache;
    for (const channelId of [oldState?.channelId, newState?.channelId]) {
      const members = channelId ? channels?.get?.(channelId)?.members : null;
      if (!members?.size) continue;
      for (const [ownerId, postId] of this.openOwners) {
        if (ownerId !== userId && members.has(ownerId)) this.scheduleRoomRefresh(postId);
      }
    }
  }

  // A kereső csapatszobája, ha épp benne ül: a mód kategóriájának ideiglenes szobája, vagy a kereséssel nyílt szoba (zárva is).
  // A nyilvános társalgóban ülők nem a csapat tagjai, ezért az nem számít; későbbre szóló keresésnél a mostani szobatársak sem.
  mateRoom(post, guild) {
    const { whenKind, startsAt } = post.meta;
    if (whenKind && whenKind !== 'now' && !(whenKind === 'at' && Number(startsAt) > 0 && Date.now() >= startsAt)) return null;
    const channel = guild ? this.ownerVoiceChannel(guild, post.ownerId) : null;
    const tempVoice = this.client.tempVoiceManager;
    if (!channel || channel.type !== ChannelType.GuildVoice || channel.id === guild.afkChannelId) return null;
    if (!tempVoice?.isManagedChannel?.(channel) || tempVoice.isLobbyChannelId?.(channel.id)) return null;
    const adChannel = guild.channels.cache.get(post.channelId) ?? this.client.channels.cache.get(post.channelId);
    const inModeCategory = Boolean(adChannel?.parentId) && channel.parentId === adChannel.parentId;
    return inModeCategory || (post.meta.roomOpened && channel.id === post.roomChannelId) ? channel : null;
  }

  // A kereső szobájában ülők átvétele a nyitott hirdetésbe (lfgRoomMates.js); a mentés a hívóé. Visszaad: igaz, ha változott.
  async syncRoomMates(post, guild) {
    const directory = await this.ranks.get(guild).catch(() => null);
    return applyMates(post, this.mateRoom(post, guild), directory?.modes?.[post.mode]?.ladder ?? []);
  }

  // Zárolt környezetben hívandó: a szobában ülőkkel együtt tartósan megvan a csapat, a keresés lezárul, a csapat ott marad, ahol ül.
  async finishInRoom(post, guild, room) {
    absorbMates(post);
    post.status = STATUS.FULL;
    post.closedAt = Date.now();
    if (post.meta.roomOpened && post.roomChannelId === room.id) {
      await this.ensureRoom(post, guild);
    } else {
      this.releaseSearchRoom(post);
      post.meta.roomOpened = false;
      this.useSharedRoom(post, room);
    }
    await this.savePost(post);
    await this.editPostMessage(post);
  }

  // A csapat privát szobája („Csapat · név”), amint kiürült, törlődik. A „Csapat N” szobákat a szobakezelő (tempVoiceManager) törli.
  scheduleEmptiedRoom(oldState) {
    const roomId = oldState?.channelId;
    const room = roomId ? oldState.guild?.channels?.cache?.get?.(roomId) : null;
    if (!room || room.type !== ChannelType.GuildVoice || (room.members?.size ?? 0) > 0) return;
    if (this.client.tempVoiceManager?.isManagedChannel?.(room)) return;
    clearTimeout(this.roomEmptiedTimers.get(roomId));
    const timer = setTimeout(() => {
      this.roomEmptiedTimers.delete(roomId);
      this.closeEmptiedRoom(roomId).catch((error) => logError('a kiürült hangszoba törlése sikertelen', error));
    }, this.roomEmptiedDelayMs);
    timer.unref?.();
    this.roomEmptiedTimers.set(roomId, timer);
  }

  async closeEmptiedRoom(roomId) {
    const db = await this.getDb();
    const row = await db.get('SELECT * FROM lfg_posts WHERE room_channel_id = ? AND room_deleted_at IS NULL', String(roomId));
    const post = row ? toPost(row) : null;
    if (!post || post.meta.roomShared) return;
    post.meta.roomLastActiveAt = Date.now();
    await this.sweepRoom(post); // ha közben visszalépett valaki, a szoba marad
  }

  scheduleRoomRefresh(postId) {
    clearTimeout(this.roomRefreshTimers.get(postId));
    const timer = setTimeout(() => {
      this.roomRefreshTimers.delete(postId);
      this.refreshOwnerRoom(postId).catch((error) => logError('a kereső szobájának frissítése sikertelen', error));
    }, this.roomDebounceMs);
    timer.unref?.();
    this.roomRefreshTimers.set(postId, timer);
  }

  async refreshOwnerRoom(postId) {
    const finished = await this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN) return null;
      const guild = this.client.guilds.cache.get(post.guildId);
      if (!guild) return null;
      const adChannel = guild.channels.cache.get(post.channelId) ?? this.client.channels.cache.get(post.channelId);
      const roomId = this.currentOwnerRoomId(guild, post.ownerId, adChannel);
      const roomChanged = (post.meta.ownerRoomId ?? null) !== roomId;
      const holdChanged = this.updateVoiceHold(post, this.ownerInVoice(guild, post.ownerId));
      const mates = await this.syncRoomMates(post, guild);
      const mateRoom = this.mateRoom(post, guild);
      if (mateRoom && roomFullDue(post) && stillNeeded(post) === 0) {
        post.meta.ownerRoomId = roomId;
        await this.finishInRoom(post, guild, mateRoom);
        return { post, room: mateRoom };
      }
      if (!roomChanged && !holdChanged && !mates) return null;
      post.meta.ownerRoomId = roomId;
      await this.savePost(post);
      await this.editPostMessage(post);
      return null;
    });
    // Akik bent ülnek, látják, hogy megvannak: csak akkor szólunk, ha egy jelentkező még nincs a szobában. A zároláson kívül, mert
    // az értesítés feljegyzése is zárol.
    if (finished && finished.post.members.some((member) => !finished.room.members?.has?.(member.id))) {
      await this.announceFull({ channel: null }, finished.post, finished.room);
    }
  }

  // --- Hangszoba ---

  // A privát szoba jogai (lásd lfgRoomPermissions.js): a kategória jogai + @everyone nem léphet be + az adminisztrátori rangok
  // beléphetnek és kezelhetik + a csapattagok beléphetnek. `inherit: false`: tartalék a kategória jogai és a kezelési jog nélkül.
  roomPermissions(post, guild, parent = null, { inherit = true } = {}) {
    return buildRoomOverwrites({
      guild,
      parent,
      memberIds: post.members.map((member) => member.id),
      staffRoleIds: ADMIN_ROLE_IDS,
      inherit,
    });
  }

  // Ha a kereső épp egy ideiglenes csapat-szobában ül (a mód csatornájának kategóriájában, a csapat belefér), a csapat oda
  // hívódik: ők már ott vannak együtt, új szobát nem nyitunk. A szoba nem a botté (nem védjük és nem töröljük).
  adoptOwnerRoom(post, guild) {
    const channel = this.ownerTeamRoom(post, guild);
    return channel ? this.useSharedRoom(post, channel) : null;
  }

  useSharedRoom(post, channel) {
    post.roomChannelId = channel.id;
    post.roomCreatedAt = Date.now();
    post.roomDeletedAt = null;
    post.meta.roomShared = true;
    post.meta.roomLastActiveAt = null;
    return channel;
  }

  // Az a csapat-szoba a mód kategóriájában, ahol a kereső épp ül, ha a csapat belefér (különben null).
  ownerTeamRoom(post, guild) {
    const adChannel = this.client.channels.cache.get(post.channelId) ?? guild.channels.cache.get(post.channelId);
    const channel = this.shareableVoiceChannel(guild, this.ownerVoiceChannel(guild, post.ownerId), adChannel);
    const tempVoice = this.client.tempVoiceManager;
    if (!channel || !tempVoice?.isManagedChannel?.(channel)) return null;
    if (!adChannel?.parentId || channel.parentId !== adChannel.parentId) return null;
    const limit = Number(channel.userLimit ?? 0);
    if (limit > 0 && limit < post.teamSize) return null;
    return channel;
  }

  // --- A kereséssel együtt nyíló szoba (gombos csapatkereső, lfgPanels.js) ---
  // Ez egy szokásos „Csapat N” szoba (a kategória jogaival, tehát a keresővel érkező barátok is beléphetnek), a szobakezelő
  // (tempVoiceManager) törli, ha kiürült. A keresés csak fenntartja, amíg nyitott, illetve amíg a kész csapat be nem ér.

  holdKeyOf(post) {
    return `post:${post.id}`;
  }

  // Zárolt környezetben (vagy új keresésnél) hívandó; a mentés a hívóé. Csak „Most azonnal” keresésnél: időpontra szerveződő
  // csapatnak a szoba betelés után nyílik, különben órákig üresen állna.
  async openSearchRoom(post, guild, adChannel) {
    if (!this.panels.isEnabled(guild.id)) return null;
    post.meta.roomButton = true;
    if (post.meta.whenKind !== 'now') return null;
    // Más csapatszobájában ül: a hirdetés oda hív. A saját szobáját viszont átveszi, hogy zárva is beengedje a jelentkezőket.
    const sitting = this.ownerTeamRoom(post, guild);
    if (sitting && !this.client.tempVoiceManager?.isTeamRoomOf?.(sitting.id, post.ownerId)) return null;
    const room = await Promise.resolve(this.client.tempVoiceManager?.openTeamRoom?.(guild, adChannel?.parentId, {
      ownerId: post.ownerId,
      holdMs: post.status === STATUS.FULL ? ROOM_UNUSED_MS : SEARCH_ROOM_HOLD_MS,
      holdKey: this.holdKeyOf(post),
    })).catch((error) => {
      logError(`a kereséshez nem nyílt hangszoba (#${post.id})`, error);
      return null;
    });
    if (!room) return null;
    post.roomChannelId = room.id;
    post.roomCreatedAt = Date.now();
    post.roomDeletedAt = null;
    post.meta.roomShared = true;
    post.meta.roomOpened = true;
    post.meta.roomLastActiveAt = null;
    await this.syncRoomGuests(post);
    return room;
  }

  async syncRoomGuests(post) {
    await this.client.tempVoiceManager?.setRoomGuests?.(post.roomChannelId, post.members.map((member) => member.id));
  }

  openedRoomOf(post, guild) {
    if (!post.meta?.roomOpened || !post.roomChannelId || post.roomDeletedAt) return null;
    return guild.channels.cache.get(post.roomChannelId) ?? null;
  }

  releaseSearchRoom(post) {
    if (post.meta?.roomOpened && post.roomChannelId) this.client.tempVoiceManager?.releaseRoom?.(post.roomChannelId, this.holdKeyOf(post));
  }

  // Percenként: lezárult keresésnél, illetve kész csapatnál az első belépő után elengedi a szobát.
  keepSearchRoom(post, room) {
    if (post.status === STATUS.OPEN) return;
    if (post.status !== STATUS.FULL || (room.members?.size ?? 0) > 0) this.releaseSearchRoom(post);
  }

  async ensureRoom(post, guild) {
    // A kereső időközben átülhetett a mód egy másik csapat-szobájába: a csapat oda megy, ahol ő van.
    if (post.meta.roomOpened) {
      const current = this.ownerTeamRoom(post, guild);
      if (current && current.id !== post.roomChannelId) {
        this.releaseSearchRoom(post);
        post.meta.roomOpened = false;
        return this.adoptOwnerRoom(post, guild);
      }
      const opened = this.openedRoomOf(post, guild);
      if (opened) {
        // Ha már bent ül valaki, nincs mire várni: a szoba onnantól a szokásos módon, kiürüléskor törlődik.
        if ((opened.members?.size ?? 0) > 0) this.releaseSearchRoom(post);
        else this.client.tempVoiceManager?.holdRoom?.(opened.id, { holdMs: ROOM_UNUSED_MS, holdKey: this.holdKeyOf(post) });
        await this.syncRoomGuests(post);
        return opened;
      }
    }
    if (post.roomChannelId && !post.roomDeletedAt) {
      const existing = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
      if (existing) {
        // A szoba már megvan: az új tagok is kapjanak belépési jogot (a kereső saját szobájánál nincs mit beállítani).
        await this.syncRoomPermissions(post, guild);
        return existing;
      }
    }
    const adopted = this.adoptOwnerRoom(post, guild);
    if (adopted) return adopted;

    const config = await this.getConfig(guild.id);
    const adChannel = this.client.channels.cache.get(post.channelId);
    const opened = await this.openSearchRoom(post, guild, adChannel);
    if (opened) return opened;
    post.meta.roomOpened = false;
    const owner = guild.members?.cache?.get(post.ownerId);
    const parentId = config.voiceCategoryId ?? adChannel?.parentId ?? null;
    const parent = resolveParent(guild, parentId);
    const baseOptions = {
      name: clip(`Csapat · ${owner?.displayName ?? post.meta?.ownerName ?? post.ownerId}`, 100),
      type: ChannelType.GuildVoice,
      parent: parentId ?? undefined,
      userLimit: post.teamSize,
      reason: `Csapattárs-kereső #${post.id}`,
    };
    // A szoba csak privátként nyílhat: ha a jogosultságokkal nem hozható létre, NEM hozunk nyilvános tartalék-szobát (a tagok
    // privátot várnak, egy bárki által beléphető szoba idegeneket engedne a csapat beszélgetésébe). Az adminisztrátorok értesülnek.
    // Ha a kategória jogaival együtt nem jön létre, egyszer az alapjogokkal is megpróbáljuk (privát, a stáb beléphet).
    let room;
    try {
      room = await guild.channels.create({ ...baseOptions, permissionOverwrites: this.roomPermissions(post, guild, parent) });
    } catch (error) {
      try {
        room = await guild.channels.create({ ...baseOptions, permissionOverwrites: this.roomPermissions(post, guild, parent, { inherit: false }) });
        logError(`a hangszoba a kategória jogai nélkül nyílt (#${post.id}), az admin-kezelési jogot a takarítás próbálja pótolni`, error);
      } catch (fallbackError) {
        await this.reportRoomFailure(post, `a privát szoba nem hozható létre: ${fallbackError?.message ?? fallbackError}`);
        return null;
      }
    }
    if (!room) return null;
    // Létrehozás után ellenőrizzük, hogy tényleg privát-e (az @everyone nem léphet be); ha nem, a szoba törlődik.
    if (!this.isRoomPrivate(room, guild)) {
      await room.delete('Csapattárs-kereső: a szoba nem lett privát').catch(() => {});
      await this.reportRoomFailure(post, 'a létrehozott szoba nem privát (az @everyone beléphetne), ezért törölve lett');
      return null;
    }
    post.roomChannelId = room.id;
    post.roomCreatedAt = Date.now();
    post.roomDeletedAt = null;
    post.meta.roomShared = false;
    post.meta.roomLastActiveAt = null;
    return room;
  }

  // Az @everyone-től meg van tagadva a belépés a szobába, és rang szerint csak az adminisztrátori rangok léphetnek be?
  isRoomPrivate(room, guild) {
    return isRoomPrivate(room, guild, ADMIN_ROLE_IDS);
  }

  // A privát hangszoba nem nyílt meg: konzol + riasztás az adminisztrátoroknak (15 percenként egyszer), hogy a hiba ne maradjon észrevétlen.
  async reportRoomFailure(post, detail) {
    logError(`hangszoba létrehozása sikertelen (#${post.id})`, new Error(detail));
    const now = Date.now();
    if (now - this.lastRoomAlertAt < ROOM_ALERT_COOLDOWN_MS) return;
    this.lastRoomAlertAt = now;
    const channelId = this.getAlertChannelId?.();
    if (!channelId) return;
    const channel = this.client.channels.cache.get(channelId) ?? await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel?.send) return;
    const roles = [...FOADMIN_ROLE_IDS];
    await channel.send({
      content: `⚠️ **Csapatkereső: nem nyílt hangszoba** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('A csapat privát hangszobája nem jött létre')
        .setDescription([
          `Keresés: #${post.id} (${MODES[post.mode]?.label ?? post.mode}) · kereső: <@${post.ownerId}>`,
          `Ok: ${detail}`,
          'Nyilvános szobát a bot szándékosan nem nyit. Javítsd a bot jogait (Csatornák kezelése, Szerepkörök kezelése), majd a kereső a hirdetés Kezelés gombjával újra megpróbálhatja.',
        ].join('\n'))
        .setTimestamp(new Date(now))],
      allowedMentions: { parse: [], roles },
    }).catch(() => {});
  }

  // A hangszoba jogai követik a csapat tagjait (jelentkezéskor engedély, kilépéskor törlés; a kategóriától örökölt tag-jogok
  // maradnak), és az adminisztrátori rangok kezelési joga is pótlódik, ha hiányzik (pl. a javítás előtt nyílt szobában).
  // A kereső saját (ideiglenes) szobájának jogaihoz nem nyúlunk.
  async syncRoomPermissions(post, guild) {
    if (post.meta?.roomShared) {
      if (post.meta.roomOpened) await this.syncRoomGuests(post);
      return;
    }
    const room = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
    if (!room?.permissionOverwrites) return;
    const memberIds = new Set(post.members.map((member) => member.id));
    const allowed = allowOptions(MEMBER_ALLOW);
    const fail = (error) => logError(`hangszoba-jog beállítása sikertelen (#${post.id})`, error);
    for (const id of memberIds) {
      await room.permissionOverwrites.edit(id, allowed, { type: OverwriteType.Member }).catch(fail);
    }
    for (const grant of missingStaffGrants(room, guild, ADMIN_ROLE_IDS)) {
      await room.permissionOverwrites.edit(grant.id, grant.options, { type: OverwriteType.Role }).catch(fail);
    }
    const inherited = parentMemberOverwriteIds(guild, room);
    for (const overwrite of room.permissionOverwrites.cache?.values?.() ?? []) {
      if (Number(overwrite.type) === OverwriteType.Member && !memberIds.has(overwrite.id) && !inherited.has(overwrite.id)) {
        await room.permissionOverwrites.delete(overwrite.id).catch(() => {});
      }
    }
  }

  // --- Esemény-kezelők ---

  async handleMessageDelete(message) {
    if (!message?.id) return;
    const db = await this.getDb();
    const row = await db.get('SELECT id FROM lfg_posts WHERE message_id = ? AND status = ?', String(message.id), STATUS.OPEN);
    if (!row) return;
    await this.withPostLock(Number(row.id), async () => {
      const post = await this.getPost(Number(row.id));
      if (!post || post.status !== STATUS.OPEN) return;
      post.status = STATUS.CLOSED;
      post.closedAt = Date.now();
      post.meta.closeReason = 'message_deleted';
      await this.savePost(post);
    });
  }

  async handleMemberRemove(member) {
    if (!member?.id || !member.guild) return;
    const posts = await this.activePostsOf(member.guild.id, member.id);
    for (const candidate of posts) {
      await this.withPostLock(candidate.id, async () => {
        const post = await this.getPost(candidate.id);
        if (!post || post.status !== STATUS.OPEN) return;
        if (post.ownerId === member.id) {
          await this.finishLocked(post, STATUS.CLOSED, { reason: 'owner_left' });
          return;
        }
        post.members = post.members.filter((item) => item.id !== member.id);
        await this.savePost(post);
        await this.editPostMessage(post);
        const owner = this.client.users.cache.get(post.ownerId) ?? await this.client.users.fetch(post.ownerId).catch(() => null);
        await owner?.send({ content: `${member.user?.username ?? 'Egy jelentkező'} elhagyta a szervert, ezért lekerült a keresésedről (#${post.id}).` }).catch(() => {});
      });
    }
  }

  async handleChannelDelete(channel) {
    if (!channel?.id || channel.type !== ChannelType.GuildVoice) return;
    const db = await this.getDb();
    const row = await db.get('SELECT id FROM lfg_posts WHERE room_channel_id = ? AND room_deleted_at IS NULL', String(channel.id));
    if (!row) return;
    await this.withPostLock(Number(row.id), async () => {
      const post = await this.getPost(Number(row.id));
      if (!post) return;
      post.roomDeletedAt = Date.now();
      await this.savePost(post);
      await this.editPostMessage(post);
    });
  }

  // --- Időzített takarítás ---

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const db = await this.getDb();
      const now = Date.now();

      const due = await db.all('SELECT id FROM lfg_posts WHERE status = ? AND expires_at <= ?', STATUS.OPEN, now);
      for (const row of due) {
        await this.expireIfDue(Number(row.id)).catch((error) => {
          logError(`a lejárt hirdetés lezárása sikertelen (#${row.id})`, error);
        });
      }

      const rooms = await db.all('SELECT * FROM lfg_posts WHERE room_channel_id IS NOT NULL AND room_deleted_at IS NULL');
      for (const row of rooms) {
        await this.sweepRoom(toPost(row)).catch((error) => logError(`a hangszoba takarítása sikertelen (#${row.id})`, error));
      }

      await this.verifyOpenMessages();
      await this.retryPendingEdits();

      await db.run(
        `DELETE FROM lfg_posts
         WHERE status <> ? AND closed_at IS NOT NULL AND closed_at < ?
           AND (room_channel_id IS NULL OR room_deleted_at IS NOT NULL)`,
        STATUS.OPEN,
        now - KEEP_FINISHED_POSTS_MS,
      );
      // A háttérben, hogy a sok régi kártya lassú törlése a takarítást (és az indulást) ne tartsa fel.
      this.cardRemoval ??= this.removeClosedCards()
        .catch((error) => logError('a lezárt kártyák törlése sikertelen', error))
        .finally(() => { this.cardRemoval = null; });
    } finally {
      this.sweeping = false;
    }
  }

  // A lejárt hirdetés lezárása, hacsak a kereső hangcsatornában nem ül (lásd keepPastExpiry).
  async expireIfDue(postId) {
    return this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN || Date.now() < post.expiresAt) return null;
      if (await this.keepPastExpiry(post)) return null;
      await this.finishLocked(post, STATUS.EXPIRED, { reason: 'expired' });
      return post;
    });
  }

  // A nyitott hirdetések üzenetének létezése (ritkán, hogy a kézzel törölt hirdetés ne maradjon „nyitva”). Közben a keresők
  // nyilvántartását is újraépíti.
  async verifyOpenMessages() {
    const db = await this.getDb();
    const rows = await db.all('SELECT * FROM lfg_posts WHERE status = ?', STATUS.OPEN);
    this.openOwners = new Map(rows.map((row) => [String(row.owner_id), Number(row.id)]));
    const now = Date.now();
    let checked = 0;
    for (const row of rows) {
      const post = toPost(row);
      // A kereső szobája (és hogy hangcsatornában ül-e) eltérhet a hirdetésen láthatótól (kihagyott esemény, újraindítás, a deploy
      // előtt kiírt hirdetés): rendbe tesszük.
      const guild = this.client.guilds.cache.get(post.guildId);
      if (guild && (
        this.currentOwnerRoomId(guild, post.ownerId, this.client.channels.cache.get(post.channelId)) !== (post.meta.ownerRoomId ?? null)
        || this.ownerInVoice(guild, post.ownerId) !== Boolean(post.meta.voiceHold)
        || matesChanged(post, this.mateRoom(post, guild))
        || roomFullDue(post)
      )) {
        this.scheduleRoomRefresh(post.id);
      }
      if (!post.messageId || checked >= 10) continue;
      if (now - (this.lastVerified.get(post.id) ?? 0) < VERIFY_MESSAGE_EVERY_MS) continue;
      this.lastVerified.set(post.id, now);
      checked += 1;
      const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
      if (!channel?.messages) continue;
      try {
        await channel.messages.fetch(post.messageId);
      } catch (error) {
        if (Number(error?.code) === 10008) {
          await this.withPostLock(post.id, async () => {
            const current = await this.getPost(post.id);
            if (!current || current.status !== STATUS.OPEN) return;
            current.status = STATUS.CLOSED;
            current.closedAt = Date.now();
            current.meta.closeReason = 'message_deleted';
            await this.savePost(current);
          });
        }
      }
    }
    for (const id of [...this.lastVerified.keys()]) {
      if (!rows.some((row) => Number(row.id) === id)) this.lastVerified.delete(id);
    }
  }

  // Az elakadt hirdetés-frissítések újrapróbálása.
  async retryPendingEdits() {
    for (const [postId, attempts] of [...this.pendingEdits]) {
      if (attempts > MAX_EDIT_RETRIES) {
        this.pendingEdits.delete(postId);
        continue;
      }
      await this.withPostLock(postId, async () => {
        const post = await this.getPost(postId);
        if (!post) {
          this.pendingEdits.delete(postId);
          return;
        }
        await this.editPostMessage(post);
      }).catch((error) => logError(`a hirdetés újrafrissítése sikertelen (#${postId})`, error));
    }
  }

  async sweepRoom(post) {
    const guild = this.client.guilds.cache.get(post.guildId);
    if (!guild) return;
    const room = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
    const markDeleted = async () => {
      await this.withPostLock(post.id, async () => {
        const current = await this.getPost(post.id);
        if (!current) return;
        current.roomDeletedAt = Date.now();
        await this.savePost(current);
        await this.editPostMessage(current);
      });
    };

    if (!room) {
      this.staffCheckedRooms.delete(post.roomChannelId);
      await markDeleted();
      return;
    }
    // A kereső saját (ideiglenes) szobáját nem a bot kezeli: a törlésről a szobák kezelője (temp voice) gondoskodik.
    if (post.meta?.roomShared) {
      if (post.meta.roomOpened) this.keepSearchRoom(post, room);
      return;
    }
    await this.ensureStaffAccess(room, guild);

    const now = Date.now();
    if ((room.members?.size ?? 0) > 0) {
      // Használatban van: megjegyezzük, mikor láttuk utoljára bent embert (ha egy kilépés eseménye kimaradt, a következő kör törli).
      await this.withPostLock(post.id, async () => {
        const current = await this.getPost(post.id);
        if (!current || current.roomChannelId !== post.roomChannelId || current.roomDeletedAt) return;
        current.meta.roomLastActiveAt = now;
        await this.savePost(current);
      });
      return;
    }

    const lastActive = Number(post.meta?.roomLastActiveAt ?? 0);
    const due = lastActive > 0 || now >= roomUnusedDeadline(post);
    if (due) {
      await room.delete(lastActive ? 'Csapattárs-kereső: a hangszoba kiürült' : 'Csapattárs-kereső: senki nem lépett be a hangszobába').catch(() => {});
      this.staffCheckedRooms.delete(room.id);
      await markDeleted();
    }
  }

  // Az adminisztrátori rangok beléphetnek és kezelhetik a szobát: ha a jog hiányzik (pl. a javítás előtt nyílt szobában),
  // pótoljuk. Szobánként botindításonként egyszer, hogy egy szándékos kézi módosítást ne írjunk vissza percenként.
  async ensureStaffAccess(room, guild) {
    if (this.staffCheckedRooms.has(room.id)) return;
    this.staffCheckedRooms.add(room.id);
    for (const grant of missingStaffGrants(room, guild, ADMIN_ROLE_IDS)) {
      await room.permissionOverwrites?.edit?.(grant.id, grant.options, { type: OverwriteType.Role, reason: 'Csapattárs-kereső: az adminok kezelhetik a szobát' })
        .catch((error) => logError(`hangszoba admin-jogának pótlása sikertelen (${room.id})`, error));
    }
  }
}

// Alapértelmezett Faceit-ellenőrzés: ha a tag összekötötte a Steam-fiókját, és a FACEIT API be van állítva,
// a valódi szintet és ELO-t adja vissza. Bármilyen hiba esetén null (a keresés ettől még kimegy).
async function defaultVerifyFaceit(userId) {
  try {
    const { getFaceitStatsBySteamId, isFaceitConfigured } = require('./faceit');
    if (!isFaceitConfigured()) return null;
    const { getLinkedSteamId } = require('./steamLinkService');
    const steamId = await getLinkedSteamId(userId);
    if (!steamId) return null;
    const stats = await getFaceitStatsBySteamId(steamId);
    const level = Number(stats?.skillLevel);
    if (!Number.isInteger(level) || level < 1 || level > 10) return null;
    return { level, elo: stats.faceitElo != null ? Number(stats.faceitElo).toLocaleString('hu-HU') : '?' };
  } catch {
    return null;
  }
}

module.exports = LfgManager;
module.exports.MODES = MODES;
module.exports.STATUS = STATUS;
