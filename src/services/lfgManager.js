// Csapattárs-kereső.
//
// Hogyan használják a tagok: bárhol kiadják a `/csapattárs` parancsot (gombos menü: új keresés, nyitott keresések, a saját
// keresés; vagy a panel gombjait), kitöltenek egy űrlapot (hány társ kell, a rangjuk, kiket várnak, mikor, megjegyzés),
// és a bot kiírja a keresést a mód csatornájába.
// A hirdetés (lfgCard.js: Components V2 kártya) követi a jelentkezőket (létszámsáv, névsor rangokkal), a „Csatlakozom /
// Kilépek / Kezelés” gombok működnek (a lezárás, szerkesztés stb. a Kezelés privát panelén), és ha megvan a csapat, a
// bot privát (csak a csapattagoknak belépős) hangszobát nyit.
//
// Rangok: a szerver Onboarding-jából jönnek (lfgRanks.js): a bot felismeri a kereső rangját a rangjai alapján, a
// játékmód rangját (@Premier stb.) mindig elsőként pingeli, mellé a „hasonló rang” tartományból legfeljebb két rangot
// (a kereső rangját és a hozzá legközelebbit), és a jelentkezőnél figyelmeztet, ha a rangja kívül esik a keresett
// tartományon.
//
// Tárolás: minden hirdetés az `lfg_posts` táblában él (újraindítás-biztos). A tag-lista és a hirdetés részletei
// (rangtartomány, pingek, időpont) a `members_json` oszlopban egy JSON-objektumként vannak (v2 formátum); a régi,
// egyszerű azonosító-tömb formátumot is érti. A beállítások (csatornák, hangszoba-kategória) az app_state-ben.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { version: discordVersion } = require('discord.js');
const { initDatabase, getJsonState, setJsonState } = require('../database');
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
const { FOADMIN_ROLE_IDS } = require('./commandAccess');
const {
  CLOSE_REASONS,
  LEGACY_PREFIX,
  MODES,
  PREFIX,
  STATUS,
  STATUS_COLORS,
  clip,
  isActive,
  joinerCount,
  memberRankText,
  messageUrlFor,
  rangeText,
  roomUrlFor,
  slotBar,
  stillNeeded,
  whenText: describeWhen,
} = require('./lfgModes');
const { buildAdCard, buildPanelCard } = require('./lfgCard');
const { ROLE_PING_COOLDOWN_MS, rolePingLedger } = require('./rolePingLedger');
const { buildRoleRouting } = require('./lfgRouting');
const { applyRoleMentionLock, parseLockMode, roleEditMode } = require('./lfgRoleLock');
const { describeAutoModRule, syncAutoModRule } = require('./lfgAutoMod');

const SWEEP_INTERVAL_MS = MINUTE_MS;
const NEW_SEARCH_COOLDOWN_MS = 2 * MINUTE_MS;
const ROLE_LOCK_FIRST_RUN_MS = 20 * 1000;
const ROLE_LOCK_INTERVAL_MS = 30 * MINUTE_MS;
const MAX_LIFETIME_MS = 18 * HOUR_MS;
const EXTEND_STEP_MS = HOUR_MS;
// Hangszoba-élettartam: a szobát, amelybe még senki nem lépett be, ennyi ideig tartjuk meg (időponthoz kötött csapatnál az
// időpont után számítva, legfeljebb ROOM_UNUSED_SCHEDULED_MAX_MS-ig); a már használt szoba, amikor mindenki kilépett belőle,
// ennyi türelmi idő (+ egy takarítási kör) után törlődik, hogy egy gyors újracsatlakozás ne nyissa újra a kérdést.
const ROOM_UNUSED_MS = 15 * MINUTE_MS;
const ROOM_UNUSED_SCHEDULED_MAX_MS = 12 * HOUR_MS;
const ROOM_EMPTY_GRACE_MS = 3 * MINUTE_MS;
const KEEP_FINISHED_POSTS_MS = 45 * 24 * HOUR_MS;
const VERIFY_MESSAGE_EVERY_MS = 10 * MINUTE_MS;
const FACEIT_LOOKUP_TIMEOUT_MS = 2500;
const MAX_LIST_ENTRIES = 15;
const CONFIG_CACHE_MS = 30 * 1000;
const NOTICE_DELETE_MS = 20 * 1000;
const REJOIN_COOLDOWN_MS = MINUTE_MS;
const BUMP_COOLDOWN_MS = 20 * MINUTE_MS;
const MAX_BUMPS = 3;
// Egy keresés a játékmód rangja mellett legfeljebb ennyi (rang szerinti) rangot pingel.
const MAX_RANK_PINGS = 2;
const ROOM_ALERT_COOLDOWN_MS = 15 * MINUTE_MS;

const SCOPE_LABELS = {
  similar: 'Hasonló rangúakat',
  any: 'Bármilyen rangot',
  same: 'Csak az enyémmel azonosat',
};

// --- Segédek ---

function ephemeral(content, extra = {}) {
  return { content, flags: MessageFlags.Ephemeral, ...extra };
}

function logError(scope, error) {
  console.error(`Csapatkereső: ${scope}: ${error?.message ?? error}`);
}

// A lista szűrőjének állapota a gombok azonosítójában: „mód.0/1” (a mód kulcsa vagy „all”, majd hogy csak a rangnak
// megfelelők látszanak-e).
function listStateArg({ mode, onlyCompatible }) {
  return `${mode ?? 'all'}.${onlyCompatible ? 1 : 0}`;
}

function parseListState(arg) {
  const [modeRaw, flag] = String(arg ?? '').split('.');
  return { mode: Object.hasOwn(MODES, modeRaw) ? modeRaw : null, onlyCompatible: flag === '1' };
}

// A Discord a kérés tartalmát utasította el (400 / „Invalid Form Body”), nem jogosultság vagy hiányzó csatorna miatt.
function isRejectedContent(error) {
  return error?.status === 400 || error?.code === 50035;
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

// A csapatnak szóló rövid magyarázat a szoba élettartamáról.
function roomRuleNote(post) {
  const startsAt = Number(post.meta?.startsAt ?? 0);
  const unused = post.meta?.whenKind === 'at' && startsAt && startsAt > Date.now()
    ? `Ha a megbeszélt időpont (<t:${Math.floor(startsAt / 1000)}:t>) után 15 percen belül senki nem lép be, a szoba törlődik`
    : 'Ha 15 percen belül senki nem lép be, a szoba törlődik';
  return `-# 🔊 ${unused}; ha mindenki kilép belőle, 3 perc múlva törlődik. A **Kezelés** gombbal újra megnyitható.`;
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
    this.panelInflight = null;
    this.listeners = [];
  }

  // --- Életciklus ---

  async init() {
    if (typeof LabelBuilder !== 'function') {
      console.warn(`Csapatkereső: a discord.js (${discordVersion}) nem támogatja az űrlap-menüket (LabelBuilder), az űrlap nem fog megnyílni. Frissítsd a discord.js-t (^14.26.4).`);
    }
    this.registerListeners();
    await this.pingLedger.ensureLoaded();
    const guild = this.primaryGuild();
    if (guild) this.ranks.get(guild).catch(() => {});
    this.startRoleLock();
    await this.sweep().catch((error) => logError('indulási takarítás sikertelen', error));
    this.sweepTimer = setInterval(() => {
      this.sweep().catch((error) => logError('takarítás sikertelen', error));
    }, this.sweepIntervalMs);
    this.sweepTimer.unref?.();
    await this.ensurePanel().catch((error) => logError('panel ellenőrzése sikertelen', error));
  }

  stop() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const timer of this.roleLockTimers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.roleLockTimers = [];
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
    on(Events.MessageDelete, (message) => this.handleMessageDelete(message).catch((error) => logError('törölt hirdetés kezelése', error)));
    on(Events.GuildMemberRemove, (member) => this.handleMemberRemove(member).catch((error) => logError('kilépő tag kezelése', error)));
    on(Events.ChannelDelete, (channel) => this.handleChannelDelete(channel).catch((error) => logError('törölt hangszoba kezelése', error)));
  }

  primaryGuild() {
    return this.client.guilds.cache.get(this.guildId ?? '') ?? this.client.guilds.cache.first?.() ?? null;
  }

  // --- Beállítások (csatornák, hangszoba-kategória) ---

  async getConfig(guildId) {
    const cached = this.configCache.get(guildId);
    if (cached && Date.now() - cached.at < CONFIG_CACHE_MS) return cached.value;
    const stored = await getJsonState(`lfg_config:${guildId}`).catch(() => null);
    const value = {
      channels: { ...(stored?.channels ?? {}) },
      voiceCategoryId: stored?.voiceCategoryId ?? null,
    };
    this.configCache.set(guildId, { value, at: Date.now() });
    return value;
  }

  async updateConfig(guildId, patch) {
    const current = await this.getConfig(guildId);
    const next = {
      channels: { ...current.channels, ...(patch.channels ?? {}) },
      voiceCategoryId: patch.voiceCategoryId !== undefined ? patch.voiceCategoryId : current.voiceCategoryId,
    };
    await setJsonState(`lfg_config:${guildId}`, next);
    this.configCache.set(guildId, { value: next, at: Date.now() });
    return next;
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

  buildPanelPayload() {
    return buildPanelCard();
  }

  // Az új hirdetések Components V2 kártyák (meta.ui = 'v2'); a korábban kiírt, embedes hirdetések embedesek maradnak
  // (egy üzenet nem alakítható át egyikből a másikba), így a már kint lévők is frissíthetők.
  buildPostPayload(post) {
    return post.meta?.ui === 'v2' ? buildAdCard(post) : this.buildLegacyPostPayload(post);
  }

  buildLegacyPostPayload(post) {
    const mode = MODES[post.mode];
    const joined = joinerCount(post);
    const need = stillNeeded(post);
    const meta = post.meta ?? {};
    const isOpen = post.status === STATUS.OPEN;

    const titleStatus = {
      [STATUS.OPEN]: `még ${need} játékos kell`,
      [STATUS.FULL]: 'Megvan a csapat!',
      [STATUS.CLOSED]: 'lezárva',
      [STATUS.EXPIRED]: 'lejárt',
      [STATUS.REPLACED]: 'lecserélve',
    }[post.status] ?? '';

    const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
    const embed = new EmbedBuilder()
      .setColor(STATUS_COLORS[post.status] ?? mode.color)
      .setTitle(`${mode.emoji} ${mode.label} · ${titleStatus}`)
      .setDescription([
        `👑 **Kereső:** <@${post.ownerId}> · ${memberRankText(owner)}`,
        post.note ? `> ${post.note}` : null,
      ].filter(Boolean).join('\n'))
      .addFields({ name: 'Csapat', value: slotBar(post), inline: false });

    const friends = Math.max(0, post.teamSize - post.wanted - 1);
    const rosterLines = post.members.map((member) => (
      `${member.id === post.ownerId ? '👑' : '▪️'} <@${member.id}> · ${memberRankText(member)}`
    ));
    if (friends > 0) rosterLines.push(`▪️ +${friends} fő már a keresővel van`);
    embed.addFields({ name: 'Névsor', value: clip(rosterLines.join('\n'), 1000), inline: false });

    if (meta.range) {
      embed.addFields({ name: 'Keresett rang', value: rangeText(post), inline: true });
    }

    embed.addFields({ name: 'Mikor', value: this.whenText(post), inline: true });
    if (meta.verified) {
      embed.addFields({
        name: 'Steam-fiók szerint',
        value: `🔗 Faceit: ${meta.verified.level}. szint · ${meta.verified.elo} ELO (nem igazolt)`,
        inline: true,
      });
    }

    const roomUrl = roomUrlFor(post);
    if (roomUrl) embed.addFields({ name: 'Hangszoba', value: `<#${post.roomChannelId}>`, inline: true });

    if (isOpen) {
      embed.addFields({ name: 'Lejár', value: `<t:${Math.floor(post.expiresAt / 1000)}:R>`, inline: true });
    }
    if (meta.ownerAvatar) embed.setThumbnail(meta.ownerAvatar);
    const closeText = !isOpen && post.status !== STATUS.FULL ? CLOSE_REASONS[meta.closeReason] : null;
    embed.setFooter({
      text: isOpen
        ? `Keresés #${post.id} · jelentkezz a Csatlakozom gombbal`
        : `Keresés #${post.id}${closeText ? ` · ${closeText}` : ''}`,
    });

    let components = [];
    if (isOpen) {
      components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}join:${post.id}`).setLabel('Csatlakozom').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setEmoji('⚙️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`${PREFIX}close:${post.id}`).setLabel('Lezárom').setStyle(ButtonStyle.Danger),
      )];
    } else if (post.status === STATUS.FULL && roomUrl) {
      components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Hangszoba').setEmoji('🔊').setStyle(ButtonStyle.Link).setURL(roomUrl),
      )];
    }
    return { embeds: [embed], components };
  }

  whenText(post) {
    return describeWhen(post);
  }

  // --- Panel ---

  async ensurePanel({ force = false, channelId = null } = {}) {
    if (this.panelInflight) return this.panelInflight;
    this.panelInflight = this.ensurePanelInternal({ force, channelId }).finally(() => {
      this.panelInflight = null;
    });
    return this.panelInflight;
  }

  async ensurePanelInternal({ force, channelId }) {
    const guild = this.primaryGuild();
    if (!guild) return { status: 'missing_guild' };
    const stateKey = `lfg_panel:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);

    const targetId = channelId ?? state?.channelId ?? null;
    if (!targetId) return { status: 'no_channel' };
    const channel = guild.channels.cache.get(targetId) ?? await guild.channels.fetch(targetId).catch(() => null);
    if (!channel?.isTextBased?.()) return { status: 'missing_channel' };

    const payload = this.buildPanelPayload();
    const hash = JSON.stringify((payload.embeds ?? []).map((embed) => embed.toJSON()))
      + JSON.stringify(payload.components.map((component) => component.toJSON()));

    if (!force && state?.messageId && state.channelId === channel.id && state.hash === hash) {
      const existing = await channel.messages.fetch(state.messageId).catch(() => null);
      if (existing) return { status: 'unchanged', messageId: existing.id };
    }

    // Előbb az új panel megy ki, utána törlődik a régi (így nincs „módosítva” jelölés, és sosem marad panel nélkül).
    const message = await channel.send({ ...payload, allowedMentions: { parse: [] } });
    await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, hash, updatedAt: Date.now() });

    if (state?.messageId && state.channelId) {
      const oldChannel = guild.channels.cache.get(state.channelId);
      await oldChannel?.messages?.delete(state.messageId).catch(() => {});
    }
    await this.deleteLegacyPanels(channel, message.id);
    return { status: 'posted', messageId: message.id, channelId: channel.id };
  }

  // A korábbi (régi rendszerű) panelek ugyanebben a csatornában.
  async deleteLegacyPanels(channel, keepId) {
    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!recent) return;
    for (const message of recent.values()) {
      if (message.id === keepId || message.author?.id !== this.client.user?.id) continue;
      const serialized = JSON.stringify(message.components?.map((component) => component.toJSON?.() ?? component) ?? []);
      if (serialized.includes(`"custom_id":"${LEGACY_PREFIX}start:`)) {
        await message.delete().catch(() => {});
      }
    }
  }

  // --- Interakciók ---

  isLfgInteraction(interaction) {
    const customId = interaction?.customId;
    return typeof customId === 'string' && (customId.startsWith(PREFIX) || customId.startsWith(LEGACY_PREFIX));
  }

  async handleInteraction(interaction) {
    const { customId } = interaction;
    if (!customId.startsWith(PREFIX)) {
      // A régi rendszer kitett panelje: a gombok már nem működnek.
      await interaction.reply(ephemeral('Ez a csapatkereső panel elavult. Használd a `/csapattárs` parancsot, vagy kérd meg az adminokat, hogy tegyék ki újra a panelt.'));
      return true;
    }

    const [action, arg] = customId.slice(PREFIX.length).split(':');
    const postId = Number(arg);

    if (interaction.isModalSubmit?.()) {
      if (action === 'form') await this.submitForm(interaction, arg);
      else if (action === 'editform') await this.submitEdit(interaction, postId);
      return true;
    }

    if (action === 'pick' && interaction.isStringSelectMenu?.()) {
      await this.join(interaction, Number(interaction.values?.[0]));
      return true;
    }
    if (action === 'kick' && interaction.isStringSelectMenu?.()) {
      await this.kick(interaction, postId, String(interaction.values?.[0] ?? ''));
      return true;
    }
    if (action === 'lfmode' && interaction.isStringSelectMenu?.()) {
      const picked = String(interaction.values?.[0] ?? '');
      await this.showList(interaction, { mode: Object.hasOwn(MODES, picked) ? picked : null, onlyCompatible: arg === '1' });
      return true;
    }

    switch (action) {
      case 'start': await this.startSearch(interaction, arg); break;
      case 'hub': await this.showHub(interaction); break;
      case 'list': await this.showList(interaction, { mode: null, onlyCompatible: false }); break;
      case 'lfcompat': {
        const state = parseListState(arg);
        await this.showList(interaction, { mode: state.mode, onlyCompatible: !state.onlyCompatible });
        break;
      }
      case 'mine': await this.showMine(interaction); break;
      case 'join': await this.join(interaction, postId); break;
      case 'joinok': await this.join(interaction, postId, { force: true }); break;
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
    return true;
  }

  // Egy komponens-interakció válasza: ha a hirdetésen kattintottak, privát üzenet; ha egy privát üzeneten (kezelőpanel,
  // megerősítés, lista), annak a cseréje.
  async answer(interaction, post, content, extra = {}) {
    // Csak privát (ephemeral) üzenetet cserélünk le; a nyilvános hirdetést soha, ezért ha bizonytalan, privát válasz megy.
    const onPrivateMessage = interaction.isMessageComponent?.()
      && interaction.message?.flags?.has?.(MessageFlags.Ephemeral) === true
      && interaction.message?.id !== post?.messageId;
    try {
      if (onPrivateMessage) {
        await interaction.editReply({ content, embeds: [], components: [], ...extra });
      } else if (interaction.deferred || interaction.replied) {
        await interaction.followUp(ephemeral(content, extra));
      } else {
        await interaction.reply(ephemeral(content, extra));
      }
    } catch (error) {
      logError('válasz küldése sikertelen', error);
    }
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

  async startSearch(interaction, modeKey) {
    const mode = MODES[modeKey];
    const guild = interaction.guild;
    if (!mode || !guild) {
      await interaction.reply(ephemeral(mode ? 'Ezt csak a szerveren használhatod.' : 'Ismeretlen játékmód.'));
      return;
    }

    const member = interaction.member?.roles?.cache
      ? interaction.member
      : await guild.members.fetch(interaction.user.id).catch(() => null);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await interaction.reply(ephemeral(blocked));
      return;
    }

    const db = await this.getDb();
    const recent = await db.get(
      'SELECT MAX(created_at) AS last_created FROM lfg_posts WHERE guild_id = ? AND owner_id = ?',
      guild.id,
      interaction.user.id,
    );
    const lastCreated = Number(recent?.last_created ?? 0);
    if (lastCreated && Date.now() - lastCreated < NEW_SEARCH_COOLDOWN_MS) {
      await interaction.reply(ephemeral(
        `Új keresést ${formatDuration(NEW_SEARCH_COOLDOWN_MS - (Date.now() - lastCreated))} múlva indíthatsz. (Ez védi a csatornát a spamtől.)`,
      ));
      return;
    }

    const own = (await this.activePostsOf(guild.id, interaction.user.id)).find((post) => post.ownerId === interaction.user.id);
    if (own && joinerCount(own) > 0) {
      await interaction.reply(ephemeral(
        `Már van egy aktív keresésed jelentkezőkkel (#${own.id}). Előbb zárd le a hirdetés **Kezelés** gombjával (vagy a \`/csapattárs\` menü „A keresésem” gombjával).`,
      ));
      return;
    }

    const directory = await this.ranks.get(guild);
    await this.showModalSafely(interaction, () => this.buildModal(modeKey, member, directory));
  }

  // Az űrlap megnyitása: ha a Discord elutasítja (pl. érvénytelen űrlap-tartalom), a felhasználó érthető üzenetet kap, a
  // hiba pedig a naplóba kerül (az interakció ilyenkor még megválaszolatlan, így a válasz elmehet).
  async showModalSafely(interaction, buildModal) {
    try {
      await interaction.showModal(buildModal());
    } catch (error) {
      logError('az űrlap megnyitása sikertelen', error);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply(ephemeral('Az űrlapot most nem sikerült megnyitni. Próbáld meg újra, és ha így is hibás, jelezd az adminoknak.')).catch(() => {});
      }
    }
  }

  buildModal(modeKey, member, directory) {
    const mode = MODES[modeKey];
    const ladder = directory.modes[modeKey].ladder.slice(0, 25);
    const detected = member ? detectRank(member, ladder) : null;

    const modal = new ModalBuilder()
      .setCustomId(`${PREFIX}form:${modeKey}`)
      .setTitle(`Csapattárs keresés – ${mode.label}`);

    const maxWanted = mode.teamSize - 1;
    if (maxWanted > 1) {
      modal.addLabelComponents(new LabelBuilder()
        .setLabel('Hány társat keresel?')
        .setDescription('Rajtad kívül hány játékos hiányzik a csapatból.')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('wanted')
          .setPlaceholder('Válassz')
          .setRequired(true)
          .addOptions(Array.from({ length: maxWanted }, (_, index) => ({
            label: `${index + 1} játékost`,
            value: String(index + 1),
            ...(index + 1 === maxWanted ? { description: 'Egyedül kezdenél.' } : {}),
          })))));
    }

    modal.addLabelComponents(new LabelBuilder()
      .setLabel(modeKey === 'premier' ? 'A te CS Ratinged' : 'A te rangod')
      .setDescription(detected
        ? 'A rangjaid alapján előre kitöltve, átírhatod.'
        : 'Nincs beállított rangod ehhez a módhoz: válassz, vagy hagyd üresen.')
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId('rank')
        .setPlaceholder('Nem adom meg')
        .setMinValues(0)
        .setRequired(false)
        .addOptions(ladder.map((entry) => ({
          label: clip(entry.label, 100),
          value: entry.key,
          default: detected?.key === entry.key,
          ...(entry.emojiObject ? { emoji: entry.emojiObject } : {}),
        })))));

    const similar = detected ? computeRange(modeKey, ladder, detected.index, 'similar') : null;
    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Kiket vártok?')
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
            default: Boolean(detected),
          },
          {
            label: SCOPE_LABELS.same,
            value: 'same',
            description: clip(detected ? detected.label : 'Add meg a rangod.', 100),
          },
          {
            label: SCOPE_LABELS.any,
            value: 'any',
            description: 'Nincs rangkorlát, a mód összes tagját értesítjük.',
            default: !detected,
          },
        ])));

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

    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Megjegyzés')
      .setDescription('Nyelv, mikrofon, hangulat. Linket nem tehetsz bele.')
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId('note')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(MAX_NOTE_LENGTH)));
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

  async submitForm(interaction, modeKey) {
    const mode = MODES[modeKey];
    const guild = interaction.guild;
    if (!mode || !guild) {
      await interaction.reply(ephemeral('Ismeretlen játékmód.'));
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const member = interaction.member?.roles?.cache
      ? interaction.member
      : await guild.members.fetch(interaction.user.id).catch(() => null);
    const blocked = await this.checkEligibility(member, guild);
    if (blocked) {
      await interaction.editReply({ content: blocked });
      return;
    }

    const noteResult = sanitizeNote(interaction.fields.getTextInputValue('note'));
    if (!noteResult.ok) {
      await interaction.editReply({ content: 'A megjegyzésben nem lehet link vagy meghívó. Kérlek írd át, és indítsd újra a keresést.' });
      return;
    }

    const directory = await this.ranks.get(guild);
    const modeData = directory.modes[modeKey];
    const ladder = modeData.ladder;

    const wantedRaw = mode.teamSize - 1 > 1 ? Number(this.readSelect(interaction, 'wanted')[0]) : 1;
    const wanted = Number.isInteger(wantedRaw) ? Math.max(1, Math.min(mode.teamSize - 1, wantedRaw)) : 1;
    const scopeChoice = this.readSelect(interaction, 'scope')[0] ?? 'similar';
    const when = resolveWhen(this.readSelect(interaction, 'when')[0] ?? 'now', Date.now());

    let rankEntry = findEntryByKey(ladder, this.readSelect(interaction, 'rank')[0]);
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
      await interaction.editReply({ content: 'Nem található a keresések csatornája. Kérlek jelezd az adminoknak.' });
      return;
    }
    const memberPermissions = member ? channel.permissionsFor?.(member) : null;
    if (memberPermissions && !memberPermissions.has(PermissionFlagsBits.ViewChannel)) {
      await interaction.editReply({ content: `Nem látod a(z) <#${channel.id}> csatornát, ezért nem írhatsz oda keresést.` });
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
      await interaction.editReply({ content: 'A bot most nem tud írni a keresések csatornájába. Kérlek jelezd az adminoknak.' });
      return;
    }

    const db = await this.getDb();
    const now = Date.now();
    const recent = await db.get(
      'SELECT MAX(created_at) AS last_created FROM lfg_posts WHERE guild_id = ? AND owner_id = ?',
      guild.id,
      interaction.user.id,
    );
    const lastCreated = Number(recent?.last_created ?? 0);
    if (lastCreated && now - lastCreated < NEW_SEARCH_COOLDOWN_MS) {
      await interaction.editReply({
        content: `Új keresést ${formatDuration(NEW_SEARCH_COOLDOWN_MS - (now - lastCreated))} múlva indíthatsz. (Ez védi a csatornát a spamtől.)`,
      });
      return;
    }

    const outcome = await this.withUserLock(interaction.user.id, async () => {
      const active = await this.activePostsOf(guild.id, interaction.user.id);
      const own = active.find((post) => post.ownerId === interaction.user.id);
      if (own && joinerCount(own) > 0) {
        return { error: `Már van egy aktív keresésed jelentkezőkkel (#${own.id}). Előbb zárd le a hirdetés **Kezelés** gombjával (vagy a \`/csapattárs\` menü „A keresésem” gombjával).` };
      }
      const joinedElsewhere = active.find((post) => post.ownerId !== interaction.user.id);
      if (joinedElsewhere) {
        return { error: `Már jelentkeztél egy keresésre (#${joinedElsewhere.id}). Lépj ki belőle, mielőtt újat indítasz.` };
      }
      return { replace: own ?? null };
    });
    if (outcome.error) {
      await interaction.editReply({ content: outcome.error });
      return;
    }
    if (outcome.replace) await this.finish(outcome.replace.id, STATUS.REPLACED, { reason: 'replaced' }).catch(() => {});

    const ownerRank = rankEntry
      ? {
        rankKey: rankEntry.key,
        rankLabel: rankEntry.label,
        rankEmoji: rankEntry.emoji ?? null,
        rankIndex: rankEntry.index,
      }
      : {};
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
      ui: 'v2',
    };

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
      JSON.stringify({ v: 2, members: [{ id: interaction.user.id, name: meta.ownerName, ...ownerRank, joinedAt: now }], meta }),
      rankEntry?.label ?? null,
      rankEntry?.roleIds?.[0] ?? null,
      when.label,
      noteResult.text,
      STATUS.OPEN,
      now,
      Math.min(when.expiresAt, now + MAX_LIFETIME_MS),
    );
    const post = await this.getPost(Number(insert?.lastID));
    if (!post) {
      await interaction.editReply({ content: 'A keresést nem sikerült elmenteni. Próbáld meg újra kicsit később.' });
      return;
    }

    const pings = this.computePings(guild, modeData, range, rankEntry?.key ?? null);
    post.meta.pinged = pings.allowed;
    // A kártyában említett tagok (kereső, jelentkezők) nem kapnak pinget: csak a megadott rangok.
    const allowedMentions = { parse: [], roles: pings.allowed };
    try {
      let message;
      try {
        message = await channel.send({ ...this.buildPostPayload(post), allowedMentions });
      } catch (error) {
        // Ha a Discord magát az új kártyát utasítja el (érvénytelen tartalom), a hirdetés a régi, embedes kinézettel
        // még kiírható; a többi hibánál (jogosultság, hiányzó csatorna) ez sem segítene.
        if (post.meta.ui !== 'v2' || !isRejectedContent(error)) throw error;
        logError(`a kártya kinézetét a Discord elutasította (#${post.id}), tartalék: embedes hirdetés`, error);
        post.meta.ui = null;
        message = await channel.send({
          ...this.buildPostPayload(post),
          content: pings.allowed.length ? pings.allowed.map((id) => `<@&${id}>`).join(' ') : undefined,
          allowedMentions,
        });
      }
      post.messageId = message.id;
      await this.savePost(post);
      if (pings.allowed.length) this.pingLedger.markPinged(pings.allowed);
    } catch (error) {
      logError('a hirdetés kiírása sikertelen', error);
      post.status = STATUS.CLOSED;
      post.closedAt = Date.now();
      post.meta.closeReason = 'message_deleted';
      await this.savePost(post).catch(() => {});
      await interaction.editReply({ content: 'A hirdetést nem sikerült kiírni. Jelezd az adminoknak.' });
      return;
    }

    await interaction.editReply({ content: this.buildCreatedNotice(post, channel, pings, outcome.replace, { rankKnown: Boolean(rankEntry) }) });
  }

  buildCreatedNotice(post, channel, pings, replaced, { rankKnown }) {
    const lines = [`✅ A keresésed kint van: ${messageUrlFor(post) ?? `<#${channel.id}>`}`];
    if (pings.allowed.length) {
      lines.push(`🔔 Értesítve: ${pings.allowed.map((id) => `<@&${id}>`).join(' ')}`);
    }
    for (const item of pings.suppressed) {
      const why = item.reason === 'cooldown'
        ? `nemrég már volt pingelve (${formatDuration(item.remaining)} múlva lehet újra)`
        : 'a bot nem pingelheti';
      lines.push(`ℹ️ <@&${item.roleId}> nem kapott értesítést: ${why}.`);
    }
    if (!pings.allowed.length && !pings.suppressed.length) {
      lines.push('ℹ️ Rang szerinti értesítést nem tudtam küldeni, a hirdetés a csatornában látható.');
    }
    if (!rankKnown) {
      lines.push('💡 Add meg a rangod (Rangjaim beállítása), hogy a bot a hasonló rangúaknak tudjon szólni.');
    }
    if (replaced) lines.push(`🔁 A korábbi keresésedet (#${replaced.id}) lezártam.`);
    lines.push(`⏱️ Lejár: <t:${Math.floor(post.expiresAt / 1000)}:R>. A **Kezelés** gombbal szerkesztheted, meghosszabbíthatod vagy lezárhatod.`);
    return lines.join('\n');
  }

  // Kiket értesítünk: elsőként mindig a játékmód rangját (@Premier, @Versengő stb.), mellé – ha a keresés rang szerinti
  // (hasonló / ugyanaz a rang) – legfeljebb MAX_RANK_PINGS rangot: a kereső rangját és a keresett tartományból a hozzá
  // legközelebbit (azonos távolságnál a magasabbat). „Bármilyen rangnál”, vagy ha a kereső rangját nem ismerjük, csak a
  // játékmód rangja kap értesítést. A rangokra egy időszakon belül csak egyszer pingelünk (a várakozó vagy nem említhető
  // rang helyett a következő legközelebbi jön), így több egyidejű keresés sem spamel; a játékmód rangja mindig kap pinget.
  computePings(guild, modeData, range, ownerRankKey) {
    const mode = this.evaluateRoles(guild, [modeData?.modeRoleId].filter(Boolean), Infinity, { ignoreCooldown: true });

    const ladder = modeData?.ladder ?? [];
    const ownerPosition = ladder.findIndex((entry) => entry.key === ownerRankKey);
    const rankScoped = range && range.scope !== 'any' && !range.isEverything;
    if (!rankScoped || ownerPosition < 0) return mode;

    const inRange = new Set(range.keys ?? []);
    const roleIds = ladder
      .map((entry, position) => ({ entry, position }))
      .filter(({ entry }) => inRange.has(entry.key))
      .sort((a, b) => Math.abs(a.position - ownerPosition) - Math.abs(b.position - ownerPosition) || b.position - a.position)
      .flatMap(({ entry }) => entry.roleIds)
      .filter((roleId) => !mode.allowed.includes(roleId));
    const ranks = this.evaluateRoles(guild, [...new Set(roleIds)], MAX_RANK_PINGS);
    return { allowed: [...mode.allowed, ...ranks.allowed], suppressed: [...mode.suppressed, ...ranks.suppressed] };
  }

  evaluateRoles(guild, roleIds, limit = Infinity, { ignoreCooldown = false } = {}) {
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
      const remaining = ignoreCooldown ? 0 : this.pingLedger.roleCooldownRemaining(roleId);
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

  async join(interaction, postId, { force = false } = {}) {
    await interaction.deferUpdate().catch(() => {});
    const guild = interaction.guild;
    const user = interaction.user;

    const outcome = await this.withUserLock(user.id, () => this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post) return { error: 'Ez a keresés már nem elérhető.' };
      if (post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (Date.now() >= post.expiresAt) {
        await this.finishLocked(post, STATUS.EXPIRED, { reason: 'expired' });
        return { error: 'Ez a keresés lejárt.', post };
      }
      if (post.ownerId === user.id) return { error: 'Te vagy a kereső.', post };
      if (post.members.some((member) => member.id === user.id)) return { error: 'Már jelentkeztél erre a keresésre.', post };
      if (post.meta.removed?.includes(user.id)) return { error: 'A kereső eltávolított ebből a keresésből.', post };
      const leftAgo = Date.now() - Number(post.meta.leftAt?.[user.id] ?? 0);
      if (leftAgo < REJOIN_COOLDOWN_MS) {
        return { error: `Nemrég léptél ki ebből a keresésből, ${formatDuration(REJOIN_COOLDOWN_MS - leftAgo)} múlva jelentkezhetsz újra.`, post };
      }

      const member = interaction.member?.roles?.cache ? interaction.member : await guild.members.fetch(user.id).catch(() => null);
      const blocked = await this.checkEligibility(member, guild);
      if (blocked) return { error: blocked, post };

      const active = await this.activePostsOf(guild.id, user.id);
      const other = active.find((item) => item.id !== post.id);
      if (other) {
        return {
          error: other.ownerId === user.id
            ? `Van egy saját aktív keresésed (#${other.id}). Előbb zárd le a hirdetés **Kezelés** gombjával (vagy a \`/csapattárs\` menü „A keresésem” gombjával), mielőtt másikra jelentkezel.`
            : `Már jelentkeztél egy másik keresésre (#${other.id}). Lépj ki belőle a Kilépek gombbal, mielőtt másikra jelentkezel.`,
          post,
        };
      }

      const directory = await this.ranks.get(guild);
      const ladder = directory.modes[post.mode].ladder;
      const rank = member ? detectRank(member, ladder) : null;
      const range = post.meta?.range;
      if (!force && rank && range && !isRankInRange(range, rank)) {
        return { confirm: true, post, rank };
      }

      post.members.push({
        id: user.id,
        name: clip(member?.displayName ?? user.globalName ?? user.username, 40),
        rankKey: rank?.key ?? null,
        rankLabel: rank?.label ?? null,
        rankEmoji: rank?.emoji ?? null,
        rankIndex: rank?.index ?? null,
        joinedAt: Date.now(),
      });

      let room = null;
      const becameFull = joinerCount(post) >= post.wanted;
      if (becameFull) {
        post.status = STATUS.FULL;
        post.closedAt = Date.now();
        room = await this.ensureRoom(post, guild);
      } else if (post.roomChannelId && !post.roomDeletedAt) {
        await this.syncRoomPermissions(post, guild);
      }
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, becameFull, room, rank };
    }));

    if (outcome.error) {
      await this.answer(interaction, outcome.post, outcome.error);
      return;
    }

    if (outcome.confirm) {
      const range = outcome.post.meta.range;
      await interaction.followUp(ephemeral(
        `⚠️ Ez a keresés **${range.label}** rangúaknak szól, te viszont **${outcome.rank.label}** vagy. Biztosan jelentkezel?`,
        {
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`${PREFIX}joinok:${outcome.post.id}`).setLabel('Igen, csatlakozom').setStyle(ButtonStyle.Primary),
          )],
        },
      )).catch((error) => logError('megerősítés küldése sikertelen', error));
      return;
    }

    const { post, becameFull, room, rank } = outcome;
    const rankNote = rank ? '' : '\n💡 Nincs beállított rangod ehhez a módhoz (Rangjaim beállítása), így a kereső nem látja a rangodat.';
    if (becameFull) {
      await this.answer(interaction, post, room
        ? `🎉 Megvan a csapat! A privát hangszoba: <#${room.id}>${rankNote}`
        : `🎉 Megvan a csapat! (A privát hangszobát most nem sikerült létrehozni, az adminisztrátorok értesítve vannak. Addig egyeztessetek privátban.)${rankNote}`);
      await this.announceFull(interaction, post, room);
      return;
    }
    await this.answer(interaction, post, `✅ Csatlakoztál (${post.teamSize - post.wanted + joinerCount(post)}/${post.teamSize}). A kereső értesítést kapott.${rankNote}`);
    await this.notifyOwner(interaction, post, rank);
  }

  async leave(interaction, postId) {
    await interaction.deferUpdate().catch(() => {});
    const outcome = await this.withUserLock(interaction.user.id, () => this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (post.ownerId === interaction.user.id) return { error: 'Te vagy a kereső, a hirdetést a **Kezelés** gombnál zárhatod le.', post };
      if (!post.members.some((member) => member.id === interaction.user.id)) return { error: 'Nem jelentkeztél erre a keresésre.', post };

      post.members = post.members.filter((member) => member.id !== interaction.user.id);
      post.meta.leftAt = { ...(post.meta.leftAt ?? {}), [interaction.user.id]: Date.now() };
      if (post.roomChannelId && !post.roomDeletedAt) await this.syncRoomPermissions(post, interaction.guild);
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post };
    }));
    await this.answer(interaction, outcome.post, outcome.error ?? 'Kiléptél a keresésből.');
  }

  async notifyOwner(interaction, post, rank) {
    const link = messageUrlFor(post) ?? '';
    const text = [
      `<@${interaction.user.id}> csatlakozott a keresésedhez (${post.teamSize - post.wanted + joinerCount(post)}/${post.teamSize}).`,
      rank ? `Rangja: ${rank.emoji ? `${rank.emoji} ` : ''}${rank.label}` : 'Nincs megadott rangja.',
      link,
    ].filter(Boolean).join('\n');
    const owner = this.client.users.cache.get(post.ownerId) ?? await this.client.users.fetch(post.ownerId).catch(() => null);
    const sent = await owner?.send({ content: text }).then(() => true).catch(() => false);
    if (!sent) {
      // Ha a kereső tiltja a privát üzeneteket, a csatornában szólunk neki (rövid ideig látszik).
      const notice = await interaction.channel?.send({
        content: `<@${post.ownerId}> ${interaction.user.username} csatlakozott a keresésedhez (${post.teamSize - post.wanted + joinerCount(post)}/${post.teamSize}).`,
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
    const payload = {
      content: `🎉 **Megvan a csapat!** ${mentions}.${roomText}${room ? `\n${roomRuleNote(post)}` : ''}`,
      allowedMentions: { users: post.members.map((member) => member.id) },
    };
    const channel = this.client.channels.cache.get(post.channelId) ?? interaction.channel;
    const original = post.messageId ? await channel?.messages?.fetch(post.messageId).catch(() => null) : null;
    const sent = original?.reply ? await original.reply(payload).then(() => true).catch(() => false) : false;
    if (!sent) await channel?.send(payload).catch(() => {});
  }

  // --- Kezelés (kereső / adminisztrátor) ---

  isStaff(interaction) {
    const permissions = interaction.memberPermissions;
    return Boolean(permissions?.has?.(PermissionFlagsBits.ManageMessages) || permissions?.has?.(PermissionFlagsBits.ModerateMembers));
  }

  canManage(interaction, post) {
    return post.ownerId === interaction.user.id || this.isStaff(interaction);
  }

  async close(interaction, postId, { confirmed = false } = {}) {
    await interaction.deferUpdate().catch(() => {});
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
      await this.answer(
        interaction,
        outcome.post,
        `⚠️ A keresésen már **${joinerCount(outcome.post)}** jelentkező van. Biztosan lezárod?`,
        {
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`${PREFIX}closeok:${outcome.post.id}`).setLabel('Igen, lezárom').setStyle(ButtonStyle.Danger),
          )],
        },
      );
      return;
    }
    await this.answer(interaction, outcome.post, outcome.error ?? '✅ A keresést lezártam.');
  }

  async manage(interaction, postId) {
    const post = await this.getPostIn(interaction.guildId, postId);
    if (!post || !isActive(post)) {
      await interaction.reply(ephemeral('Ez a keresés már lezárult.'));
      return;
    }
    if (!this.canManage(interaction, post)) {
      await interaction.reply(ephemeral('A keresést csak a kereső (vagy egy adminisztrátor) kezelheti.'));
      return;
    }
    await interaction.reply({ ...this.buildManagePayload(post), flags: MessageFlags.Ephemeral });
  }

  buildManagePayload(post) {
    const open = post.status === STATUS.OPEN;
    const roomUrl = roomUrlFor(post);
    const bumps = Number(post.meta?.bumps ?? 0);
    const embed = new EmbedBuilder()
      .setColor(MODES[post.mode].color)
      .setTitle(`Keresés #${post.id} kezelése`)
      .setDescription([
        `${MODES[post.mode].emoji} **${MODES[post.mode].label}** · ${slotBar(post)}`,
        `Állapot: ${open ? 'nyitott' : 'megvan a csapat'}${open ? ` · lejár <t:${Math.floor(post.expiresAt / 1000)}:R>` : ''}`,
        roomUrl ? `Hangszoba: <#${post.roomChannelId}>` : 'Hangszoba: még nincs.',
        open ? `Újra értesítés: ${bumps}/${MAX_BUMPS} felhasználva` : null,
        messageUrlFor(post) ? `[A hirdetés](${messageUrlFor(post)})` : null,
      ].filter(Boolean).join('\n'));
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}edit:${post.id}`).setLabel('Szerkesztés').setEmoji('✏️').setStyle(ButtonStyle.Primary).setDisabled(!open),
      new ButtonBuilder().setCustomId(`${PREFIX}room:${post.id}`).setLabel(roomUrl ? 'Hangszoba' : 'Hangszoba nyitása').setEmoji('🔊').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}extend:${post.id}`).setLabel('+1 óra').setEmoji('⏱️').setStyle(ButtonStyle.Secondary).setDisabled(!open),
      new ButtonBuilder().setCustomId(`${PREFIX}bump:${post.id}`).setLabel('Újra értesít').setEmoji('🔔').setStyle(ButtonStyle.Secondary).setDisabled(!open),
      new ButtonBuilder().setCustomId(`${PREFIX}close:${post.id}`).setLabel('Lezárás').setStyle(ButtonStyle.Danger).setDisabled(!open),
    );
    const components = [buttons];

    const joiners = post.members.filter((member) => member.id !== post.ownerId);
    if (open && joiners.length) {
      components.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${PREFIX}kick:${post.id}`)
          .setPlaceholder('Jelentkező eltávolítása')
          .addOptions(joiners.slice(0, 25).map((member) => ({
            label: clip(member.name ?? member.id, 100),
            description: clip(member.rankLabel ?? 'nincs megadott rang', 100),
            value: member.id,
          }))),
      ));
    }
    return { embeds: [embed], components };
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
            label: `${index + 1} játékost`,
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
      .setDescription('Linket nem tehetsz bele.')
      .setTextInputComponent(noteInput));
    await this.showModalSafely(interaction, () => modal);
  }

  async submitEdit(interaction, postId) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const noteResult = sanitizeNote(interaction.fields.getTextInputValue('note'));
    if (!noteResult.ok) {
      await interaction.editReply({ content: 'A megjegyzésben nem lehet link vagy meghívó.' });
      return;
    }

    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.' };
      if (!this.canManage(interaction, post)) return { error: 'A keresést csak a kereső (vagy egy adminisztrátor) szerkesztheti.' };

      const wantedRaw = post.teamSize - 1 > 1 ? Number(this.readSelect(interaction, 'wanted')[0]) : post.wanted;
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
      if (joinerCount(post) >= post.wanted) {
        becameFull = true;
        post.status = STATUS.FULL;
        post.closedAt = Date.now();
        room = await this.ensureRoom(post, interaction.guild);
      }
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, becameFull, room };
    });

    if (outcome.error) {
      await interaction.editReply({ content: outcome.error });
      return;
    }
    if (outcome.becameFull) {
      await interaction.editReply({ content: '✅ Mentve. Mivel már annyian vagytok, ahányan kellettek, a csapat kész.' });
      await this.announceFull(interaction, outcome.post, outcome.room);
      return;
    }
    await interaction.editReply({ content: `✅ A keresés (#${outcome.post.id}) frissítve.` });
  }

  async extend(interaction, postId) {
    await interaction.deferUpdate().catch(() => {});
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
    await this.answer(
      interaction,
      outcome.post,
      outcome.error ?? `✅ Meghosszabbítva: a keresés most <t:${Math.floor(outcome.post.expiresAt / 1000)}:R> jár le.`,
    );
  }

  // A kereső (vagy adminisztrátor) eltávolít egy jelentkezőt; az illető ugyanerre a keresésre nem jelentkezhet újra.
  async kick(interaction, postId, memberId) {
    await interaction.deferUpdate().catch(() => {});
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'Jelentkezőt csak a kereső (vagy egy adminisztrátor) távolíthat el.', post };
      if (memberId === post.ownerId || !post.members.some((member) => member.id === memberId)) {
        return { error: 'Ez a tag nincs a jelentkezők között.', post };
      }
      post.members = post.members.filter((member) => member.id !== memberId);
      post.meta.removed = [...new Set([...(post.meta.removed ?? []), memberId])];
      if (post.roomChannelId && !post.roomDeletedAt) await this.syncRoomPermissions(post, interaction.guild);
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post };
    });
    if (outcome.error) {
      await this.answer(interaction, outcome.post, outcome.error);
      return;
    }
    const refreshed = { ...this.buildManagePayload(outcome.post), content: `✅ <@${memberId}> eltávolítva a keresésből.` };
    const onPrivate = interaction.message?.flags?.has?.(MessageFlags.Ephemeral) === true;
    if (onPrivate) await interaction.editReply(refreshed).catch((error) => logError('kezelőpanel frissítése sikertelen', error));
    else await interaction.followUp(ephemeral(refreshed.content)).catch(() => {});
  }

  // Újra értesítés: ugyanazokat a rangokat pingeli, ha a keresés nem halad. Korlátozva: 20 perc a két értesítés között,
  // legfeljebb 3 alkalom, és a rangonkénti ping-védelem is érvényes.
  async bump(interaction, postId) {
    await interaction.deferUpdate().catch(() => {});
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'Újra értesíteni csak a kereső (vagy egy adminisztrátor) tud.', post };
      const now = Date.now();
      const sinceLast = now - Number(post.meta.lastBumpAt ?? 0);
      if (post.meta.lastBumpAt && sinceLast < BUMP_COOLDOWN_MS) {
        return { error: `Újra értesíteni ${formatDuration(BUMP_COOLDOWN_MS - sinceLast)} múlva lehet.`, post };
      }
      // A játékmód rangja mindig kap pinget, ezért közvetlenül egy értesítés után (kiírás vagy előző újra értesítés) nem megy.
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
            : 'Most egyetlen rang sem értesíthető. Jelezd az adminoknak.',
          post,
        };
      }

      const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
      const original = post.messageId ? await channel?.messages?.fetch(post.messageId).catch(() => null) : null;
      const payload = {
        content: `🔔 ${pings.allowed.map((id) => `<@&${id}>`).join(' ')} · **${MODES[post.mode].label}**: még **${stillNeeded(post)}** játékos kell! ${messageUrlFor(post) ?? ''}`.trim(),
        allowedMentions: { roles: pings.allowed },
      };
      const sent = original?.reply ? await original.reply(payload).then(() => true).catch(() => false) : false;
      if (!sent && !(await channel?.send(payload).then(() => true).catch(() => false))) {
        return { error: 'Az értesítést nem sikerült kiküldeni.', post };
      }
      this.pingLedger.markPinged(pings.allowed);
      post.meta.lastBumpAt = now;
      post.meta.bumps = Number(post.meta.bumps ?? 0) + 1;
      await this.savePost(post);
      return { post, roles: pings.allowed };
    });
    await this.answer(
      interaction,
      outcome.post,
      outcome.error ?? `🔔 Újra értesítve: ${outcome.roles.map((id) => `<@&${id}>`).join(' ')}`,
    );
  }

  async openRoom(interaction, postId) {
    await interaction.deferUpdate().catch(() => {});
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPostIn(interaction.guildId, postId);
      if (!post || !isActive(post)) return { error: 'Ez a keresés már lezárult.', post };
      if (!this.canManage(interaction, post)) return { error: 'A hangszobát csak a kereső (vagy egy adminisztrátor) nyithatja.', post };
      const existing = roomUrlFor(post);
      if (existing) return { post, url: existing, existed: true };
      const room = await this.ensureRoom(post, interaction.guild);
      if (!room) return { error: 'A hangszobát nem sikerült létrehozni. Jelezd az adminoknak.', post };
      await this.savePost(post);
      await this.editPostMessage(post);
      return { post, url: roomUrlFor(post) };
    });
    await this.answer(
      interaction,
      outcome.post,
      outcome.error ?? `🔊 ${outcome.existed ? 'A hangszoba' : 'A privát hangszoba elkészült'}: ${outcome.url}\nA csapattagok léphetnek be; aki később csatlakozik, automatikusan engedélyt kap.\n${roomRuleNote(outcome.post)}`,
    );
  }

  // --- Állapotváltások ---

  // Zárolt környezetben hívandó: új állapot mentése és a kiírt üzenet frissítése.
  async finishLocked(post, status, { reason = null, byUserId = null } = {}) {
    post.status = status;
    post.closedAt = Date.now();
    post.meta.closeReason = reason;
    if (byUserId) post.meta.closedBy = byUserId;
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

  async editPostMessage(post) {
    if (!post.messageId) return;
    const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(post.messageId).catch(() => null);
    await message?.edit({ ...this.buildPostPayload(post), allowedMentions: { parse: [] } })
      .catch((error) => logError(`a hirdetés frissítése sikertelen (#${post.id})`, error));
  }

  // --- Hangszoba ---

  roomPermissions(post, guild) {
    const allow = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak,
      PermissionFlagsBits.Stream,
      PermissionFlagsBits.UseVAD,
    ];
    return [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] },
      ...post.members.map((member) => ({ id: member.id, allow })),
    ];
  }

  async ensureRoom(post, guild) {
    if (post.roomChannelId && !post.roomDeletedAt) {
      const existing = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
      if (existing) {
        // A szoba már megvan (korán nyitották): az új tagok is kapjanak belépési jogot.
        await this.syncRoomPermissions(post, guild);
        return existing;
      }
    }
    const config = await this.getConfig(guild.id);
    const adChannel = this.client.channels.cache.get(post.channelId);
    const owner = guild.members?.cache?.get(post.ownerId);
    const baseOptions = {
      name: clip(`Csapat · ${owner?.displayName ?? post.meta?.ownerName ?? post.ownerId}`, 100),
      type: ChannelType.GuildVoice,
      parent: config.voiceCategoryId ?? adChannel?.parentId ?? undefined,
      userLimit: post.teamSize,
      reason: `Csapattárs-kereső #${post.id}`,
    };
    // A szoba csak privátként nyílhat: ha a jogosultságokkal nem hozható létre, NEM hozunk nyilvános tartalék-szobát (a tagok
    // privátot várnak, egy bárki által beléphető szoba idegeneket engedne a csapat beszélgetésébe). Az adminisztrátorok értesülnek.
    let room;
    try {
      room = await guild.channels.create({ ...baseOptions, permissionOverwrites: this.roomPermissions(post, guild) });
    } catch (error) {
      await this.reportRoomFailure(post, `a privát szoba nem hozható létre: ${error?.message ?? error}`);
      return null;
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
    post.meta.roomLastActiveAt = null;
    return room;
  }

  // Az @everyone-től meg van tagadva a belépés a szobába?
  isRoomPrivate(room, guild) {
    const overwrite = room?.permissionOverwrites?.cache?.get?.(guild.roles.everyone.id);
    const deny = overwrite?.deny;
    if (!deny) return false;
    if (typeof deny.has === 'function') return deny.has(PermissionFlagsBits.Connect);
    return Array.isArray(deny) && deny.includes(PermissionFlagsBits.Connect);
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
          'Nyilvános szobát a bot szándékosan nem nyit. Javítsd a bot jogait (Csatornák kezelése, Szerepkörök kezelése), majd a kereső a **Kezelés → Hangszoba nyitása** gombbal újra megpróbálhatja.',
        ].join('\n'))
        .setTimestamp(new Date(now))],
      allowedMentions: { parse: [], roles },
    }).catch(() => {});
  }

  // A hangszoba jogai követik a csapat tagjait (jelentkezéskor engedély, kilépéskor törlés).
  async syncRoomPermissions(post, guild) {
    const room = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
    if (!room?.permissionOverwrites) return;
    const memberIds = new Set(post.members.map((member) => member.id));
    const allowed = { ViewChannel: true, Connect: true, Speak: true, Stream: true, UseVAD: true };
    for (const id of memberIds) {
      await room.permissionOverwrites.edit(id, allowed).catch((error) => logError(`hangszoba-jog beállítása sikertelen (#${post.id})`, error));
    }
    for (const overwrite of room.permissionOverwrites.cache?.values?.() ?? []) {
      if (overwrite.type === 1 && !memberIds.has(overwrite.id)) {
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
        await this.finish(Number(row.id), STATUS.EXPIRED, { reason: 'expired' }).catch((error) => {
          logError(`a lejárt hirdetés lezárása sikertelen (#${row.id})`, error);
        });
      }

      const rooms = await db.all('SELECT * FROM lfg_posts WHERE room_channel_id IS NOT NULL AND room_deleted_at IS NULL');
      for (const row of rooms) {
        await this.sweepRoom(toPost(row)).catch((error) => logError(`a hangszoba takarítása sikertelen (#${row.id})`, error));
      }

      await this.verifyOpenMessages();

      await db.run(
        `DELETE FROM lfg_posts
         WHERE status <> ? AND closed_at IS NOT NULL AND closed_at < ?
           AND (room_channel_id IS NULL OR room_deleted_at IS NOT NULL)`,
        STATUS.OPEN,
        now - KEEP_FINISHED_POSTS_MS,
      );
    } finally {
      this.sweeping = false;
    }
  }

  // A nyitott hirdetések üzenetének létezése (ritkán, hogy a kézzel törölt hirdetés ne maradjon „nyitva”).
  async verifyOpenMessages() {
    const db = await this.getDb();
    const rows = await db.all('SELECT * FROM lfg_posts WHERE status = ?', STATUS.OPEN);
    const now = Date.now();
    let checked = 0;
    for (const row of rows) {
      const post = toPost(row);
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
      await markDeleted();
      return;
    }

    const now = Date.now();
    if ((room.members?.size ?? 0) > 0) {
      // Használatban van: megjegyezzük, mikor láttuk utoljára bent embert (innen számít a kiürülés utáni türelmi idő).
      await this.withPostLock(post.id, async () => {
        const current = await this.getPost(post.id);
        if (!current || current.roomChannelId !== post.roomChannelId || current.roomDeletedAt) return;
        current.meta.roomLastActiveAt = now;
        await this.savePost(current);
      });
      return;
    }

    const lastActive = Number(post.meta?.roomLastActiveAt ?? 0);
    const due = lastActive
      ? now - lastActive >= ROOM_EMPTY_GRACE_MS + this.sweepIntervalMs
      : now >= roomUnusedDeadline(post);
    if (due) {
      await room.delete(lastActive ? 'Csapattárs-kereső: a hangszoba kiürült' : 'Csapattárs-kereső: senki nem lépett be a hangszobába').catch(() => {});
      await markDeleted();
    }
  }

  // --- Listák, saját keresések, statisztika ---

  async compatibleWith(guild, member, post) {
    const range = post.meta?.range;
    if (!range || range.scope === 'any' || range.isEverything) return true;
    const directory = await this.ranks.get(guild);
    const rank = member ? detectRank(member, directory.modes[post.mode].ladder) : null;
    // Ha nincs rangja ebben a módban, nem zárjuk ki: a lista szűrése nem „tilt”.
    return !rank || isRankInRange(range, rank);
  }

  // Igaz, ha a gombot egy privát (ephemeral) üzeneten nyomták meg (menü, lista, saját keresés): ilyenkor a nézet ennek az
  // üzenetnek a helyén cserélődik, nem keletkezik új üzenet.
  isOnPrivateMessage(interaction) {
    return interaction.isMessageComponent?.() === true
      && interaction.message?.flags?.has?.(MessageFlags.Ephemeral) === true;
  }

  // Egy privát nézet megnyitása: privát üzenetről indulva annak a cseréje, egyébként (parancs, nyilvános panel) új
  // privát válasz. A nézetet utána az interaction.editReply() adja.
  async openPrivateView(interaction) {
    if (this.isOnPrivateMessage(interaction)) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  backButton() {
    return new ButtonBuilder().setCustomId(`${PREFIX}hub`).setLabel('Vissza a menübe').setEmoji('⬅️').setStyle(ButtonStyle.Secondary);
  }

  // A főmenü (/csapattárs): módonként egy gomb a keresés indításához, a nyitott keresések és a saját keresés.
  async showHub(interaction) {
    await this.openPrivateView(interaction);
    const guild = interaction.guild;
    if (!guild) {
      await interaction.editReply({ content: 'Ezt csak a szerveren használhatod.', embeds: [], components: [] });
      return;
    }
    await interaction.editReply({ content: '', ...(await this.buildHubPayload(guild, interaction.user.id)) });
  }

  async buildHubPayload(guild, userId) {
    const posts = await this.listPosts(guild.id, { statuses: [STATUS.OPEN, STATUS.FULL], limit: 100 });
    const open = posts.filter((post) => post.status === STATUS.OPEN);
    const mine = posts.filter((post) => post.members.some((member) => member.id === userId));
    const own = mine.find((post) => post.ownerId === userId && post.status === STATUS.OPEN)
      ?? mine.find((post) => post.ownerId === userId);
    const joined = own ? null : mine.find((post) => post.status === STATUS.OPEN);

    const modeLines = Object.entries(MODES).map(([key, mode]) => {
      const count = open.filter((post) => post.mode === key).length;
      return `${mode.emoji} **${mode.label}** · ${count ? `${count} nyitott` : 'nincs nyitott'} · ${mode.blurb}`;
    });
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎮 Csapattárs kereső')
      .setDescription([
        'Válaszd ki, melyik játékmódhoz keresel csapattársat. A bot kiírja a keresést, és **a rangodnak megfelelő tagokat értesíti**.',
        '',
        ...modeLines,
      ].join('\n'))
      .setFooter({ text: 'A rangodat a Rangjaim beállításánál add meg, a bot ebből tölti ki az űrlapot.' });

    const link = (post) => (messageUrlFor(post) ? ` · [ugrás](${messageUrlFor(post)})` : '');
    if (own) {
      const state = own.status === STATUS.OPEN
        ? `még ${stillNeeded(own)} játékos kell · lejár <t:${Math.floor(own.expiresAt / 1000)}:R>`
        : 'megvan a csapat';
      embed.addFields({ name: 'A keresésed', value: `${MODES[own.mode].emoji} **${MODES[own.mode].label}** · #${own.id} · ${state}${link(own)}` });
    } else if (joined) {
      embed.addFields({
        name: 'Jelentkeztél',
        value: `${MODES[joined.mode].emoji} **${MODES[joined.mode].label}** · #${joined.id} · <@${joined.ownerId}> keresésére${link(joined)}`,
      });
    }

    const modeRow = new ActionRowBuilder().addComponents(
      ...Object.entries(MODES).map(([key, mode]) => new ButtonBuilder()
        .setCustomId(`${PREFIX}start:${key}`)
        .setLabel(mode.label)
        .setEmoji(mode.emoji)
        .setStyle(ButtonStyle.Primary)),
    );
    const viewRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}list`).setLabel(`Nyitott keresések (${open.length})`).setEmoji('📋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}mine`).setLabel('A keresésem').setEmoji('⚙️').setStyle(ButtonStyle.Secondary).setDisabled(!own && !joined),
    );
    return { embeds: [embed], components: [modeRow, viewRow] };
  }

  // A lista szűrői: játékmód-választó és a „csak a rangomnak megfelelők” kapcsoló (+ vissza a menübe).
  buildListControls({ mode, onlyCompatible }) {
    const filter = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}lfmode:${onlyCompatible ? 1 : 0}`)
        .setPlaceholder('Szűrés játékmódra')
        .addOptions(
          { label: 'Minden játékmód', value: 'all', default: !mode },
          ...Object.entries(MODES).map(([key, item]) => ({ label: item.label, value: key, default: mode === key })),
        ),
    );
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PREFIX}lfcompat:${listStateArg({ mode, onlyCompatible })}`)
        .setLabel(onlyCompatible ? 'Mind mutatása' : 'Csak a rangomnak megfelelők')
        .setEmoji(onlyCompatible ? '📋' : '🎯')
        .setStyle(onlyCompatible ? ButtonStyle.Success : ButtonStyle.Secondary),
      this.backButton(),
    );
    return [filter, buttons];
  }

  async showList(interaction, { mode = null, onlyCompatible = false } = {}) {
    await this.openPrivateView(interaction);
    const guild = interaction.guild;
    if (!guild) {
      await interaction.editReply({ content: 'Ezt csak a szerveren használhatod.', embeds: [], components: [] });
      return;
    }
    const member = interaction.member?.roles?.cache ? interaction.member : await guild.members.fetch(interaction.user.id).catch(() => null);

    let posts = await this.listPosts(guild.id, { statuses: [STATUS.OPEN], mode, limit: 50 });
    if (onlyCompatible) {
      const filtered = [];
      for (const post of posts) {
        if (post.ownerId !== interaction.user.id && await this.compatibleWith(guild, member, post)) filtered.push(post);
      }
      posts = filtered;
    }
    posts = posts.slice(0, MAX_LIST_ENTRIES);

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle(`Aktív csapatkeresések${mode ? ` · ${MODES[mode].label}` : ''}${onlyCompatible ? ' · neked való' : ''}`);
    const controls = this.buildListControls({ mode, onlyCompatible });

    if (!posts.length) {
      embed.setDescription(onlyCompatible
        ? 'Most nincs a rangodnak megfelelő nyitott keresés. Indíts egyet a `/csapattárs` menüjében.'
        : 'Most nincs nyitott keresés. Légy te az első: indíts egyet a `/csapattárs` menüjében.');
      await interaction.editReply({ content: '', embeds: [embed], components: controls });
      return;
    }

    embed.setDescription(posts.map((post) => {
      const link = messageUrlFor(post);
      const range = post.meta?.range;
      return [
        `${MODES[post.mode].emoji} **${MODES[post.mode].label}** · <@${post.ownerId}> · ${slotBar(post)}`,
        `└ ${range && !range.isEverything && range.scope !== 'any' ? `${range.label} · ` : ''}${this.whenText(post)}${link ? ` · [ugrás](${link})` : ''}`,
      ].join('\n');
    }).join('\n'));
    embed.setFooter({ text: 'A listából közvetlenül is jelentkezhetsz.' });

    const joinable = posts.filter((post) => post.ownerId !== interaction.user.id).slice(0, 25);
    const pickRows = joinable.length
      ? [new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${PREFIX}pick`)
          .setPlaceholder('Csatlakozás egy kereséshez')
          .addOptions(joinable.map((post) => ({
            label: clip(`${MODES[post.mode].label} · ${post.members.find((m) => m.id === post.ownerId)?.rankLabel ?? 'rang nélkül'} · ${stillNeeded(post)} kell`, 100),
            description: clip(post.meta?.ownerName ? `Kereső: ${post.meta.ownerName}` : `Keresés #${post.id}`, 100),
            value: String(post.id),
          }))),
      )]
      : [];
    await interaction.editReply({ content: '', embeds: [embed], components: [...pickRows, ...controls] });
  }

  async showMine(interaction) {
    await this.openPrivateView(interaction);
    const guild = interaction.guild;
    if (!guild) {
      await interaction.editReply({ content: 'Ezt csak a szerveren használhatod.', embeds: [], components: [] });
      return;
    }
    const back = new ActionRowBuilder().addComponents(this.backButton());
    const posts = await this.listPosts(guild.id, { statuses: [STATUS.OPEN, STATUS.FULL], limit: 100 });
    const mine = posts.filter((post) => post.members.some((member) => member.id === interaction.user.id));
    const ownPost = mine.find((post) => post.ownerId === interaction.user.id && post.status === STATUS.OPEN)
      ?? mine.find((post) => post.ownerId === interaction.user.id);

    if (ownPost) {
      const payload = this.buildManagePayload(ownPost);
      await interaction.editReply({ content: '', ...payload, components: [...payload.components, back] });
      return;
    }
    const joined = mine.find((post) => post.status === STATUS.OPEN);
    if (joined) {
      await interaction.editReply({
        content: `Jelenleg a(z) #${joined.id} keresésen vagy jelentkezőként (${MODES[joined.mode].label}): ${messageUrlFor(joined) ?? ''}\nKilépni a hirdetés **Kilépek** gombjával tudsz.`,
        embeds: [],
        components: [back],
      });
      return;
    }
    await interaction.editReply({ content: 'Nincs aktív keresésed. Indíts egyet a `/csapattárs` menüjében.', embeds: [], components: [back] });
  }

  async getStats(guildId, days) {
    const db = await this.getDb();
    const since = Date.now() - days * 24 * HOUR_MS;
    const rows = await db.all(
      'SELECT mode, status, created_at, closed_at FROM lfg_posts WHERE guild_id = ? AND created_at >= ?',
      guildId,
      since,
    );
    const empty = () => ({ created: 0, full: 0, expired: 0, closed: 0, replaced: 0, open: 0, fillTimes: [] });
    const total = empty();
    const byMode = Object.fromEntries(Object.keys(MODES).map((key) => [key, empty()]));
    for (const row of rows) {
      for (const bucket of [total, byMode[row.mode]].filter(Boolean)) {
        bucket.created += 1;
        if (row.status === STATUS.FULL) {
          bucket.full += 1;
          if (row.closed_at != null) bucket.fillTimes.push(Number(row.closed_at) - Number(row.created_at));
        } else if (row.status === STATUS.EXPIRED) bucket.expired += 1;
        else if (row.status === STATUS.CLOSED) bucket.closed += 1;
        else if (row.status === STATUS.REPLACED) bucket.replaced += 1;
        else if (row.status === STATUS.OPEN) bucket.open += 1;
      }
    }
    const median = (values) => {
      if (!values.length) return null;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const finish = (bucket) => ({
      ...bucket,
      decided: bucket.created - bucket.open - bucket.replaced,
      medianFillMs: median(bucket.fillTimes),
    });
    return { total: finish(total), byMode: Object.fromEntries(Object.entries(byMode).map(([key, bucket]) => [key, finish(bucket)])) };
  }

  // Adminisztrátor: egy keresés lezárása azonosító alapján.
  async staffClose(guildId, postId, staffUserId) {
    return this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.guildId !== guildId) return { error: 'Nincs ilyen keresés.' };
      if (post.status !== STATUS.OPEN) return { error: 'Ez a keresés már nem nyitott.' };
      await this.finishLocked(post, STATUS.CLOSED, { reason: 'staff', byUserId: staffUserId });
      return { post };
    });
  }

  // Adminisztrátor: a csapatkereső állapota (beállítások, rangok, jogosultságok): hibakereséshez.
  async healthReport(guild) {
    const lines = [];
    const problems = [];
    const config = await this.getConfig(guild.id);
    const directory = await this.ranks.get(guild, { waitMs: 3000 });
    const botMember = guild.members?.me;

    if (typeof LabelBuilder !== 'function') problems.push(`A discord.js (${discordVersion}) nem támogatja az űrlap-menüket: frissítsd ^14.26.4-re.`);
    lines.push(`Rangok forrása: ${directory.source === 'onboarding' ? 'a szerver bevezetője (Onboarding)' : 'tartalék (a bevezető nem érhető el)'}`);
    if (directory.source !== 'onboarding') problems.push('A bevezető (Onboarding) nem olvasható, a rangok tartalék listából jönnek.');

    for (const [key, mode] of Object.entries(MODES)) {
      const data = directory.modes[key];
      const channelId = config.channels?.[key] || mode.channelId;
      const channel = guild.channels.cache.get(channelId);
      let channelText = channel ? `<#${channelId}>` : `❌ nem található (${channelId})`;
      if (!channel) problems.push(`${mode.label}: a keresések csatornája nem található.`);
      else {
        const permissions = channel.permissionsFor?.(botMember);
        if (permissions && !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
          channelText += ' ⚠️ a bot nem írhat ide';
          problems.push(`${mode.label}: a bot nem írhat a csatornába.`);
        }
      }
      const rolesWithRank = data.ladder.filter((entry) => entry.roleIds.length).length;
      const canMentionAll = botMember?.permissions?.has?.(PermissionFlagsBits.MentionEveryone);
      const modeRole = guild.roles.cache.get(data.modeRoleId);
      if (!modeRole) problems.push(`${mode.label}: a mód rangja nem található.`);
      else if (!modeRole.mentionable && !canMentionAll) problems.push(`${mode.label}: a mód rangját a bot nem pingelheti (nem említhető).`);
      const unpingable = canMentionAll ? [] : data.ladder
        .flatMap((entry) => entry.roleIds)
        .filter((roleId) => { const role = guild.roles.cache.get(roleId); return role && !role.mentionable; });
      if (unpingable.length) problems.push(`${mode.label}: ${unpingable.length} rang szerepköre nem említhető, ezekre a bot nem tud pingelni (állítsd „Bárki megemlítheti” értékre, vagy adj a botnak „Mindenki és minden rang említése” jogot).`);
      lines.push(`${mode.emoji} **${mode.label}**: ${channelText} · ${data.ladder.length} rang (${rolesWithRank} szerepkörrel) · ${data.fromOnboarding ? 'bevezetőből' : 'tartalék'}`);
    }

    const permissions = botMember?.permissions;
    if (!permissions?.has?.(PermissionFlagsBits.ManageChannels)) problems.push('A bot nem hozhat létre hangszobát (hiányzik a Csatornák kezelése jog).');
    if (!permissions?.has?.(PermissionFlagsBits.ManageRoles)) problems.push('Privát hangszobához a „Szerepkörök kezelése” jog kell; nélküle nem nyílik hangszoba (nyilvános szobát a bot nem hoz létre).');
    lines.push(`Hangszoba kategóriája: ${config.voiceCategoryId ? `<#${config.voiceCategoryId}>` : 'a keresések csatornájának kategóriája'}`);

    const lockMode = parseLockMode(process.env.LFG_ROLE_MENTION_LOCK);
    const routing = await this.roleRouting(guild);
    const stillMentionable = [...routing.keys()].filter((roleId) => guild.roles.cache.get(roleId)?.mentionable).length;
    if (lockMode === 'lock' || lockMode === 'soft') {
      if (lockMode === 'lock') {
        lines.push(stillMentionable
          ? `Ping-zár: be, de ${stillMentionable} rang még említhető (a karbantartás 30 percenként fut)`
          : `Ping-zár: be (${routing.size} rangot csak a \`/csapattárs\` hirdetése pingel)`);
        if (!permissions?.has?.(PermissionFlagsBits.MentionEveryone)) problems.push('Ping-zár mellett a botnak „Mindenki és minden rang említése” jog (vagy Administrator) kell, különben a hirdetések sem pingelnek.');
      } else {
        lines.push(stillMentionable === routing.size
          ? `Ping-zár: puha mód (${routing.size} rang pingelhető; a próbálkozást az AutoMod blokkolja, és a \`/csapattárs\` parancsra figyelmeztet)`
          : `Ping-zár: puha mód, de ${routing.size - stillMentionable} rang még nem pingelhető (a karbantartás 30 percenként fut)`);
      }
      const autoMod = await describeAutoModRule(guild);
      lines.push(`AutoMod-szabály (a begépelt @rang blokkolása küldés előtt): ${autoMod.enabled ? `be (${autoMod.patterns} minta)` : (autoMod.exists ? 'ki' : 'nincs')}`);
      if (!autoMod.enabled && !autoMod.unknown) problems.push('Az AutoMod-szabály nincs bekapcsolva (a bot a következő karbantartáskor létrehozza; „Szerver kezelése” jog kell hozzá).');
    } else {
      lines.push(`Ping-zár: ${lockMode === 'unlock' ? 'feloldás folyamatban' : 'ki'} (${stillMentionable} rang pingelhető kézzel)`);
    }
    return { lines, problems };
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
