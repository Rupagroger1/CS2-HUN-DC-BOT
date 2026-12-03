// Anti-nuke: a szerver szétverésének (csatornák / rangok tömeges törlése, tömeges kitiltás, idegen bot, admin-jog
// kiosztása) észlelése a Discord auditnaplója alapján, az adminisztrátori tevékenység szokatlan megugrásának jelzése, és a
// az utolsó lépcső (4.) figyelmeztetése utáni automatikus kitiltás jóváhagyáshoz kötése, ha azt Próbaidős Admin (vagy alacsonyabb szint) váltotta ki.
//
// Az auditnapló-bejegyzéseket végrehajtónként számolja (alapból 60 másodperces ablakban). Ha egy küszöböt átlépnek:
//  - a tulajdonos és a FőAdmin / Discord-adminisztrátor tagok esetén csak riasztás megy (FőAdmin-pinggel, gombokkal);
//  - mindenki másnál (Admin vagy Próbaidős Admin, jogosultságot kapott tag, idegen bot) a bot azonnal visszafogja a végrehajtót:
//    leveszi a veszélyes jogú rangjait (a rangok a gombbal visszaadhatók), az embert időkorlátra teszi, a rombolást végző
//    idegen botot pedig kirúgja, ha a jogát nem lehet elvenni. Idegen botnál a tömeges kitiltás / kirúgás csak riasztás
//    (a raid-ellenes botok éppen ezt csinálják).
// A bot saját műveleteit a fenti küszöbökkel nem számolja, de a szokatlanul sok rang-törlést / webhook-létrehozást / kitiltást /
// kirúgást (a bot tokenjének kiszivárgására utalhat) magasabb küszöbbel jelzi: ilyenkor csak riasztás megy, a botot nem lehet
// visszafogni. A raid-riasztás kirúgás / kitiltás gombja előre jelzi a tömeges műveletet (expectBotBulk), arra nem riaszt.
const crypto = require('crypto');
const {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  escapeMarkdown,
} = require('discord.js');
const { FOADMIN_ROLE_IDS, STAFF_LEVELS, ensureMinimumStaffLevel, resolveMemberStaffLevel } = require('./commandAccess');
const { closeActiveCases, recordModerationAction } = require('./moderationService');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const BUTTON_PREFIX = 'nuke:';
const COLORS = { alert: 0xef4444, resolved: 0x22c55e, info: 0xf59e0b };

function envInt(name, fallback, min = 0) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) ? Math.max(min, value) : fallback;
}

function envBool(name, fallback) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return !['0', 'false', 'off', 'no', 'nem'].includes(raw);
}

const ENABLED = envBool('SECURITY_NUKE_ENABLED', true);
const AUTO_CONTAIN = envBool('SECURITY_NUKE_AUTO_CONTAIN', true);
const WINDOW_MS = envInt('SECURITY_NUKE_WINDOW_SECONDS', 60, 10) * 1000;
const CONTAIN_TIMEOUT_MS = envInt('SECURITY_NUKE_TIMEOUT_MINUTES', 60, 1) * MINUTE_MS;
const MUTE_MS = envInt('SECURITY_NUKE_MUTE_MINUTES', 30, 1) * MINUTE_MS;
const TRIP_COOLDOWN_MS = 5 * MINUTE_MS;

const STAFF_ANOMALY_ENABLED = envBool('SECURITY_STAFF_ANOMALY_ENABLED', true);
const STAFF_WINDOW_MS = envInt('SECURITY_STAFF_ANOMALY_MINUTES', 10, 1) * MINUTE_MS;
const STAFF_SOFT_LIMIT = envInt('SECURITY_STAFF_ANOMALY_SOFT', 10, 2);
const STAFF_HARD_LIMIT = envInt('SECURITY_STAFF_ANOMALY_HARD', 3, 2);
const STAFF_ALERT_COOLDOWN_MS = 30 * MINUTE_MS;

const INCIDENT_TTL_MS = 7 * DAY_MS;
const PENDING_BAN_TTL_MS = 30 * DAY_MS;
const MAX_INCIDENTS = 25;
const MAX_SAMPLES = 8;
const PERSIST_DEBOUNCE_MS = 1500;
const SWEEP_MS = 5 * MINUTE_MS;

// Számolt műveletek. A „destructive” jelzés: idegen botnál is jár a visszafogás.
const COUNTED = {
  channel_delete: { action: AuditLogEvent.ChannelDelete, label: 'csatorna törlése', limit: envInt('SECURITY_NUKE_CHANNEL_DELETES', 4, 2), destructive: true },
  role_delete: { action: AuditLogEvent.RoleDelete, label: 'rang törlése', limit: envInt('SECURITY_NUKE_ROLE_DELETES', 4, 2), destructive: true },
  ban: { action: AuditLogEvent.MemberBanAdd, label: 'tag kitiltása', limit: envInt('SECURITY_NUKE_BANS', 5, 2), destructive: false },
  kick: { action: AuditLogEvent.MemberKick, label: 'tag kirúgása', limit: envInt('SECURITY_NUKE_KICKS', 5, 2), destructive: false },
  webhook_create: { action: AuditLogEvent.WebhookCreate, label: 'webhook létrehozása', limit: envInt('SECURITY_NUKE_WEBHOOKS', 4, 2), destructive: true },
  channel_create: { action: AuditLogEvent.ChannelCreate, label: 'csatorna létrehozása', limit: envInt('SECURITY_NUKE_CHANNEL_CREATES', 10, 3), destructive: true },
  role_create: { action: AuditLogEvent.RoleCreate, label: 'rang létrehozása', limit: envInt('SECURITY_NUKE_ROLE_CREATES', 10, 3), destructive: true },
};
// A bot saját fiókjával végzett művelet küszöbei (ugyanabban az ablakban). Magasabbak, mert a bot maga is moderál.
const BOT_LIMITS = {
  role_delete: envInt('SECURITY_NUKE_BOT_ROLE_DELETES', 3, 2),
  webhook_create: envInt('SECURITY_NUKE_BOT_WEBHOOKS', 3, 2),
  ban: envInt('SECURITY_NUKE_BOT_BANS', 10, 3),
  kick: envInt('SECURITY_NUKE_BOT_KICKS', 10, 3),
};
const EXPECTED_BULK_MS = 3 * MINUTE_MS;
const KIND_BY_ACTION = new Map(Object.entries(COUNTED).map(([kind, def]) => [def.action, kind]));

const DANGEROUS_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
];

function hasDangerousPermission(role) {
  return DANGEROUS_PERMISSIONS.some((flag) => role?.permissions?.has?.(flag));
}

function toBigInt(value) {
  try {
    return BigInt(value ?? 0);
  } catch {
    return 0n;
  }
}

function newIncidentId() {
  return crypto.randomBytes(4).toString('hex');
}

function formatMinutes(ms) {
  return `${Math.max(1, Math.round(ms / MINUTE_MS))} perc`;
}

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Az érintett objektum olvasható neve a bejegyzésből (a törölt csatorna / rang már nincs a gyorsítótárban).
function describeEntryTarget(entry, kind) {
  if (kind === 'ban' || kind === 'kick') return entry.targetId ? `<@${entry.targetId}>` : 'ismeretlen tag';
  const nameChange = entry.changes?.find((change) => change.key === 'name');
  const name = nameChange?.old ?? nameChange?.new ?? entry.target?.name ?? null;
  if (kind === 'channel_delete' || kind === 'channel_create') return name ? `#${escapeMarkdown(String(name))}` : `csatorna ${entry.targetId ?? '?'}`;
  return name ? escapeMarkdown(String(name)) : `${kind} ${entry.targetId ?? '?'}`;
}

class NukeGuard {
  // deps: { guildId, alertChannelId, getState, setState, now() }
  constructor(client, deps = {}) {
    this.client = client;
    this.guildId = deps.guildId ?? null;
    this.alertChannelId = deps.alertChannelId ?? null;
    this.getState = deps.getState ?? (async () => null);
    this.setState = deps.setState ?? (async () => {});
    this.now = deps.now ?? (() => Date.now());

    this.counters = new Map(); // `${executorId}:${kind}` -> [{ at, label }]
    this.tripUntil = new Map(); // `${executorId}:${kind}` -> a következő riasztás ideje előtti szünet vége
    this.modActions = new Map(); // moderatorId -> [{ at, type, userId, reason }]
    this.anomalyUntil = new Map(); // moderatorId -> szünet vége
    this.muted = new Map(); // executorId -> a riasztás-szünet vége („tervezett volt”)
    this.botCounters = new Map(); // művelet-fajta -> [{ at, label }] (a bot saját műveletei)
    this.expectedBulk = new Map(); // művelet-fajta -> eddig várt a bot tömeges művelete (raid-gomb)
    this.incidents = new Map(); // id -> incidens
    this.pendingBans = new Map(); // targetId -> jóváhagyásra váró kitiltás
    this.timer = null;
    this.persistTimer = null;
  }

  // --- Életciklus ---

  async init() {
    if (!this.timer) {
      this.timer = setInterval(() => this.sweep().catch(() => {}), SWEEP_MS);
      this.timer.unref?.();
    }
    const state = await this.getState(this.stateKey()).catch(() => null);
    if (!state) return;
    for (const [id, incident] of Object.entries(state.incidents ?? {})) this.incidents.set(id, incident);
    for (const [targetId, pending] of Object.entries(state.pendingBans ?? {})) this.pendingBans.set(targetId, pending);
    for (const [executorId, until] of Object.entries(state.muted ?? {})) this.muted.set(executorId, Number(until));
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
  }

  stateKey() {
    return `nuke_guard:${this.guildId ?? 'default'}`;
  }

  schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist().catch(() => {});
    }, PERSIST_DEBOUNCE_MS);
    this.persistTimer.unref?.();
  }

  async persist() {
    await this.setState(this.stateKey(), {
      incidents: Object.fromEntries(this.incidents),
      pendingBans: Object.fromEntries(this.pendingBans),
      muted: Object.fromEntries(this.muted),
    });
  }

  async sweep() {
    const now = this.now();
    for (const [key, list] of this.counters) {
      const fresh = list.filter((item) => now - item.at <= WINDOW_MS);
      if (fresh.length) this.counters.set(key, fresh); else this.counters.delete(key);
    }
    for (const [key, until] of this.tripUntil) if (now >= until) this.tripUntil.delete(key);
    for (const [key, until] of this.anomalyUntil) if (now >= until) this.anomalyUntil.delete(key);
    for (const [key, until] of this.muted) if (now >= until) this.muted.delete(key);
    for (const [key, list] of this.botCounters) {
      const fresh = list.filter((item) => now - item.at <= WINDOW_MS);
      if (fresh.length) this.botCounters.set(key, fresh); else this.botCounters.delete(key);
    }
    for (const [key, until] of this.expectedBulk) if (now >= until) this.expectedBulk.delete(key);
    for (const [key, list] of this.modActions) {
      const fresh = list.filter((item) => now - item.at <= STAFF_WINDOW_MS);
      if (fresh.length) this.modActions.set(key, fresh); else this.modActions.delete(key);
    }
    for (const [id, incident] of this.incidents) if (now - incident.at > INCIDENT_TTL_MS) this.incidents.delete(id);
    for (const [id, pending] of this.pendingBans) if (now - pending.at > PENDING_BAN_TTL_MS) this.pendingBans.delete(id);
    this.schedulePersist();
  }

  isOurGuild(guild) {
    return Boolean(guild) && (!this.guildId || guild.id === this.guildId);
  }

  isMuted(executorId) {
    const until = this.muted.get(String(executorId));
    return Boolean(until) && this.now() < until;
  }

  // --- Auditnapló ---

  async handleAuditEntry(entry, guild) {
    if (!ENABLED || !entry || !this.isOurGuild(guild)) return;
    const executorId = entry.executorId ?? entry.executor?.id ?? null;
    if (!executorId) return;

    const kind = KIND_BY_ACTION.get(entry.action);
    if (executorId === this.client.user?.id) {
      if (kind && BOT_LIMITS[kind]) await this.countBotAction(entry, guild, executorId, kind);
      return;
    }
    if (kind) {
      await this.countAction(entry, guild, executorId, kind);
      return;
    }
    if (entry.action === AuditLogEvent.BotAdd) {
      await this.onBotAdded(entry, guild, executorId);
    } else if (entry.action === AuditLogEvent.MemberPrune) {
      await this.onPrune(entry, guild, executorId);
    } else if (entry.action === AuditLogEvent.RoleCreate || entry.action === AuditLogEvent.RoleUpdate || entry.action === AuditLogEvent.MemberRoleUpdate) {
      await this.checkAdminGrant(entry, guild, executorId);
    }
  }

  async countAction(entry, guild, executorId, kind) {
    const definition = COUNTED[kind];
    const now = this.now();
    const key = `${executorId}:${kind}`;
    const list = (this.counters.get(key) ?? []).filter((item) => now - item.at <= WINDOW_MS);
    list.push({ at: now, label: describeEntryTarget(entry, kind) });
    this.counters.set(key, list);

    if (list.length < definition.limit) return;
    if (this.isMuted(executorId)) return;
    if (now < (this.tripUntil.get(key) ?? 0)) return;
    // Azonnal beállítjuk a szünetet (még az első await előtt), hogy az egyszerre érkező bejegyzések ne riasszanak többször.
    this.tripUntil.set(key, now + TRIP_COOLDOWN_MS);

    const info = await this.classifyExecutor(guild, executorId);
    const incident = {
      id: newIncidentId(),
      kind,
      label: definition.label,
      executorId,
      at: now,
      count: list.length,
      samples: list.slice(-MAX_SAMPLES).map((item) => item.label),
      protected: info.protected,
      bot: info.bot,
      removedRoleIds: [],
      timedOut: false,
      kicked: false,
      failures: [],
    };
    if (AUTO_CONTAIN && !info.protected && (definition.destructive || !info.bot)) {
      Object.assign(incident, await this.containExecutor(guild, info, `Anti-nuke: ${list.length} × ${definition.label} ${Math.round(WINDOW_MS / 1000)} mp alatt`));
      incident.contained = true;
    }
    await this.openIncident(guild, incident, info);
  }

  // Az adminisztrátor által indított tömeges bot-művelet (pl. a raid-riasztás „Fogvatartottak kirúgása” gombja): erre nem riasztunk.
  expectBotBulk(kind, ms = EXPECTED_BULK_MS) {
    this.expectedBulk.set(kind, this.now() + ms);
  }

  async countBotAction(entry, guild, botId, kind) {
    const now = this.now();
    if (now < (this.expectedBulk.get(kind) ?? 0)) return;
    const list = (this.botCounters.get(kind) ?? []).filter((item) => now - item.at <= WINDOW_MS);
    list.push({ at: now, label: describeEntryTarget(entry, kind) });
    this.botCounters.set(kind, list);
    if (list.length < BOT_LIMITS[kind]) return;
    const key = `${botId}:${kind}`;
    if (this.isMuted(botId) || now < (this.tripUntil.get(key) ?? 0)) return;
    this.tripUntil.set(key, now + TRIP_COOLDOWN_MS);
    const info = await this.classifyExecutor(guild, botId);
    await this.openIncident(guild, {
      id: newIncidentId(),
      kind,
      label: COUNTED[kind].label,
      executorId: botId,
      at: now,
      count: list.length,
      samples: list.slice(-MAX_SAMPLES).map((item) => item.label),
      detail: '**Ezt a bot saját fiókja hajtotta végre.** Ha nem te indítottad (pl. nem a raid-gombbal), a bot tokenje kiszivároghatott: a Discord Developer Portalon azonnal állítsd vissza (Reset Token), és szólj a tárhely-kezelőnek az új token beállításához.',
      protected: true,
      botSelf: true,
      bot: true,
      removedRoleIds: [],
      failures: [],
    }, info);
  }

  async onBotAdded(entry, guild, executorId) {
    if (this.isMuted(executorId)) return;
    const botId = entry.targetId ?? entry.target?.id ?? null;
    if (!botId || guild.ownerId === executorId) return; // a tulajdonos által meghívott bot nem gyanús
    const info = await this.classifyExecutor(guild, executorId);
    const botMember = guild.members.cache.get(botId) ?? await guild.members.fetch(botId).catch(() => null);
    const dangerous = botMember?.roles?.cache?.filter?.((role) => role.id !== guild.id && hasDangerousPermission(role))?.map?.((role) => role.name) ?? [];
    await this.openIncident(guild, {
      id: newIncidentId(),
      kind: 'bot_add',
      label: 'bot hozzáadása',
      executorId,
      targetId: botId,
      at: this.now(),
      count: 1,
      samples: [`<@${botId}>${botMember?.user?.username ? ` (${escapeMarkdown(botMember.user.username)})` : ''}`],
      detail: dangerous.length ? `A bot veszélyes jogú rangot kapott: ${dangerous.map((name) => escapeMarkdown(name)).join(', ')}.` : 'A bot veszélyes jogú rangot nem kapott (még).',
      protected: info.protected,
      bot: info.bot,
      removedRoleIds: [],
      failures: [],
    }, info);
  }

  async onPrune(entry, guild, executorId) {
    if (this.isMuted(executorId)) return;
    const removed = Number(entry.extra?.removed ?? 0);
    const info = await this.classifyExecutor(guild, executorId);
    await this.openIncident(guild, {
      id: newIncidentId(),
      kind: 'prune',
      label: 'inaktív tagok tömeges eltávolítása',
      executorId,
      at: this.now(),
      count: removed,
      samples: [`${removed} tag eltávolítva (${entry.extra?.days ?? '?'} napnyi inaktivitás miatt)`],
      protected: info.protected,
      bot: info.bot,
      removedRoleIds: [],
      failures: [],
    }, info);
  }

  // Rang vagy tag Administrator jogot kapott: a rangon, új rangon vagy a taghoz rendelt rangon keresztül.
  async checkAdminGrant(entry, guild, executorId) {
    if (this.isMuted(executorId)) return;
    const ADMIN = PermissionFlagsBits.Administrator;
    let revert = null;
    let sample = null;
    if (entry.action === AuditLogEvent.RoleCreate || entry.action === AuditLogEvent.RoleUpdate) {
      const change = entry.changes?.find((item) => item.key === 'permissions');
      if (!change) return;
      const nextBits = toBigInt(change.new);
      const previousBits = toBigInt(change.old);
      if (!(nextBits & ADMIN) || (previousBits & ADMIN)) return;
      const role = guild.roles.cache.get(entry.targetId);
      revert = { type: 'role_permissions', roleId: entry.targetId, previousBits: String(previousBits), nextBits: String(nextBits) };
      sample = `Rang: ${role ? escapeMarkdown(role.name) : entry.targetId} <@&${entry.targetId}>`;
    } else {
      const added = entry.changes?.find((item) => item.key === '$add')?.new ?? [];
      const adminRoleIds = added
        .map((item) => item?.id)
        .filter((id) => id && guild.roles.cache.get(id)?.permissions?.has?.(ADMIN));
      if (!adminRoleIds.length) return;
      revert = { type: 'member_roles', memberId: entry.targetId, roleIds: adminRoleIds };
      sample = `Tag: <@${entry.targetId}> · rang: ${adminRoleIds.map((id) => `<@&${id}>`).join(' ')}`;
    }

    const info = await this.classifyExecutor(guild, executorId);
    const incident = {
      id: newIncidentId(),
      kind: 'admin_grant',
      label: 'Adminisztrátor jog kiosztása',
      executorId,
      at: this.now(),
      count: 1,
      samples: [sample],
      protected: info.protected,
      bot: info.bot,
      revert,
      reverted: false,
      removedRoleIds: [],
      failures: [],
    };
    // Nem védett végrehajtó (idegen bot, más fiók) jogkiosztását azonnal visszavonja a bot.
    if (AUTO_CONTAIN && !info.protected) {
      incident.reverted = await this.applyRevert(guild, revert, 'Anti-nuke: nem engedélyezett Adminisztrátor jog');
      if (!incident.reverted) incident.failures.push('az Adminisztrátor jog visszavonása nem sikerült');
    }
    await this.openIncident(guild, incident, info);
  }

  async applyRevert(guild, revert, reason) {
    try {
      if (revert.type === 'role_permissions') {
        const role = guild.roles.cache.get(revert.roleId);
        if (!role || !role.editable) return false;
        await role.setPermissions(toBigInt(revert.previousBits), reason);
        return true;
      }
      if (revert.type === 'member_roles') {
        const member = guild.members.cache.get(revert.memberId) ?? await guild.members.fetch(revert.memberId).catch(() => null);
        if (!member) return false;
        let ok = true;
        for (const roleId of revert.roleIds) {
          const role = guild.roles.cache.get(roleId);
          if (!role || !role.editable) { ok = false; continue; }
          if (member.roles.cache.has(roleId)) await member.roles.remove(role, reason).catch(() => { ok = false; });
        }
        return ok;
      }
    } catch {
      return false;
    }
    return false;
  }

  async reapply(guild, revert, reason) {
    try {
      if (revert.type === 'role_permissions') {
        const role = guild.roles.cache.get(revert.roleId);
        if (!role || !role.editable) return false;
        await role.setPermissions(toBigInt(revert.nextBits), reason);
        return true;
      }
      if (revert.type === 'member_roles') {
        const member = guild.members.cache.get(revert.memberId) ?? await guild.members.fetch(revert.memberId).catch(() => null);
        if (!member) return false;
        for (const roleId of revert.roleIds) {
          const role = guild.roles.cache.get(roleId);
          if (role?.editable) await member.roles.add(role, reason).catch(() => {});
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  // --- A végrehajtó besorolása és visszafogása ---

  async classifyExecutor(guild, executorId) {
    const member = guild.members.cache.get(executorId) ?? await guild.members.fetch(executorId).catch(() => null);
    const user = member?.user ?? this.client.users?.cache?.get(executorId) ?? await this.client.users?.fetch?.(executorId).catch(() => null) ?? null;
    const owner = guild.ownerId === executorId;
    const bot = Boolean(user?.bot);
    const level = member ? resolveMemberStaffLevel(member) : STAFF_LEVELS.NONE;
    // Védett: a tulajdonos és a FőAdmin / Discord-adminisztrátor ember. A bot (idegen) sosem védett.
    const isProtected = owner || (!bot && level >= STAFF_LEVELS.FOADMIN);
    return { id: executorId, member, user, owner, bot, level, protected: isProtected };
  }

  // Veszélyes jogú rangok levétele, időkorlát (embernek) / kirúgás (idegen botnak, ha a jogát nem lehet elvenni).
  async containExecutor(guild, info, reason) {
    const result = { removedRoleIds: [], timedOut: false, kicked: false, failures: [] };
    const member = info.member;
    if (!member) {
      result.failures.push('a végrehajtó nincs a szerveren');
      return result;
    }
    if (info.owner) {
      result.failures.push('a szerver tulajdonosát nem lehet visszafogni');
      return result;
    }

    let stillDangerous = false;
    for (const role of member.roles.cache.values()) {
      if (role.id === guild.id || !hasDangerousPermission(role)) continue;
      if (role.managed || !role.editable) {
        stillDangerous = true;
        continue;
      }
      const removed = await member.roles.remove(role, reason).then(() => true).catch(() => false);
      if (removed) result.removedRoleIds.push(role.id);
      else {
        stillDangerous = true;
        result.failures.push(`a(z) ${role.name} rang levétele nem sikerült`);
      }
    }
    if (stillDangerous && !result.failures.length) result.failures.push('veszélyes jogú rang maradt rajta (a bot rangja alatt nem módosítható)');

    if (!info.bot && member.moderatable) {
      result.timedOut = await member.timeout(CONTAIN_TIMEOUT_MS, reason).then(() => true).catch(() => false);
    }
    if (info.bot && stillDangerous) {
      if (member.kickable) {
        result.kicked = await member.kick(reason).then(() => true).catch(() => false);
        if (!result.kicked) result.failures.push('a bot kirúgása nem sikerült');
      } else {
        result.failures.push('a bot nem rúgható ki (rangsor / jog)');
      }
    }
    return result;
  }

  // --- Riasztások ---

  async resolveAlertChannel() {
    if (!this.alertChannelId) return null;
    const channel = this.client.channels.cache.get(this.alertChannelId) ?? await this.client.channels.fetch(this.alertChannelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
  }

  staffRoles() {
    return [...FOADMIN_ROLE_IDS];
  }

  buildButtons(incident) {
    const id = incident.id;
    const button = (action, label, emoji, style) => new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}${action}:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
    const rows = [];
    if (incident.botSelf) {
      rows.push(new ActionRowBuilder().addComponents(button('ok', 'Én indítottam, rendben', '✅', ButtonStyle.Success)));
      return rows;
    }
    if (incident.kind === 'bot_add') {
      rows.push(new ActionRowBuilder().addComponents(
        button('kickbot', 'Bot kirúgása', '👢', ButtonStyle.Danger),
        button('ok', 'Engedélyezett volt', '✅', ButtonStyle.Success),
      ));
      return rows;
    }
    if (incident.kind === 'prune') {
      rows.push(new ActionRowBuilder().addComponents(
        button('strip', 'Végrehajtó rangjainak levétele', '🔒', ButtonStyle.Primary),
        button('ok', 'Tervezett volt', '✅', ButtonStyle.Success),
      ));
      return rows;
    }
    const first = [];
    if (incident.kind === 'admin_grant' && !incident.reverted) first.push(button('revert', 'Admin jog visszavonása', '↩️', ButtonStyle.Danger));
    first.push(button('ok', incident.contained || incident.reverted ? 'Tervezett volt, visszaállítás' : 'Tervezett volt', '✅', ButtonStyle.Success));
    rows.push(new ActionRowBuilder().addComponents(...first));
    const second = [];
    if (!incident.contained) second.push(button('strip', 'Végrehajtó rangjainak levétele', '🔒', ButtonStyle.Primary));
    second.push(button('ban', 'Végrehajtó kitiltása', '🔨', ButtonStyle.Danger));
    rows.push(new ActionRowBuilder().addComponents(...second));
    return rows;
  }

  describeExecutor(incident, info) {
    const tag = info?.user?.tag ?? info?.user?.username ?? null;
    const kind = info?.owner ? 'szerver tulajdonosa' : info?.bot ? 'bot' : info?.level >= STAFF_LEVELS.FOADMIN ? 'FőAdmin / Discord-adminisztrátor' : info?.level >= STAFF_LEVELS.PROBAIDOS_ADMIN ? 'Admin / Próbaidős Admin' : 'tag';
    return `<@${incident.executorId}>${tag ? ` (${escapeMarkdown(tag)})` : ''} · ${kind}`;
  }

  buildIncidentEmbed(incident, info = null) {
    const lines = [];
    if (incident.kind === 'admin_grant') {
      lines.push('**Adminisztrátor jog került kiosztásra.**');
    } else if (incident.kind === 'bot_add') {
      lines.push('**Új bot került a szerverre.**');
    } else if (incident.kind === 'staff_anomaly') {
      lines.push(`**Szokatlanul sok adminisztrátori művelet** ${formatMinutes(STAFF_WINDOW_MS)} alatt.`);
    } else {
      lines.push(`**${incident.count}** × ${incident.label} ${Math.round(WINDOW_MS / 1000)} másodperc alatt.`);
    }
    if (incident.detail) lines.push(incident.detail);

    if (incident.botSelf) {
      lines.push('A bot saját fiókja nem fogható vissza, ezért ez **csak riasztás**.');
    } else if (incident.protected) {
      lines.push('A végrehajtó védett (tulajdonos / FőAdmin), ezért a bot **nem fogta vissza**, csak jelez. Ha nem te voltál, a gombokkal azonnal lehet dönteni.');
    } else if (incident.contained) {
      const done = [];
      if (incident.removedRoleIds.length) done.push(`levett rangok: ${incident.removedRoleIds.map((id) => `<@&${id}>`).join(' ')}`);
      if (incident.timedOut) done.push(`időkorlát: ${formatMinutes(CONTAIN_TIMEOUT_MS)}`);
      if (incident.kicked) done.push('a bot kirúgva');
      lines.push(`🔒 **A bot azonnal visszafogta a végrehajtót** (${done.length ? done.join(' · ') : 'nem sikerült semmit elvenni'}).`);
    } else if (incident.reverted) {
      lines.push('↩️ A bot visszavonta az Adminisztrátor jogot.');
    }
    if (incident.failures?.length) lines.push(`⚠️ Nem sikerült: ${incident.failures.join('; ')}.`);

    const embed = new EmbedBuilder()
      .setColor(COLORS.alert)
      .setTitle(`🚨 ${incident.kind === 'staff_anomaly' ? 'Szokatlan adminisztrátori aktivitás' : incident.kind === 'bot_add' ? 'Új bot a szerveren' : incident.kind === 'admin_grant' ? 'Adminisztrátor jog kiosztva' : 'Anti-nuke riasztás'}`)
      .setDescription(lines.join('\n'))
      .addFields({ name: 'Végrehajtó', value: this.describeExecutor(incident, info) });
    if (incident.samples?.length) embed.addFields({ name: 'Érintettek', value: clip(incident.samples.join('\n'), 1000) });
    return embed.setTimestamp(new Date(incident.at));
  }

  async openIncident(guild, incident, info) {
    this.incidents.set(incident.id, incident);
    while (this.incidents.size > MAX_INCIDENTS) this.incidents.delete(this.incidents.keys().next().value);
    this.schedulePersist();

    const channel = await this.resolveAlertChannel();
    if (!channel) {
      console.warn(`Anti-nuke: ${incident.label} (${incident.executorId}) – a riasztási csatorna nem elérhető.`);
      return incident;
    }
    const roles = this.staffRoles();
    const message = await channel.send({
      content: `🚨 **Biztonsági riasztás** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [this.buildIncidentEmbed(incident, info)],
      components: this.buildButtons(incident),
      allowedMentions: { parse: [], roles },
    }).catch(() => null);
    incident.messageId = message?.id ?? null;
    return incident;
  }

  // --- Adminisztrátori tevékenység ---

  // A moderációs ügyek (figyelmeztetés, timeout, kitiltás, kirúgás) számolása adminisztrátoronként.
  async noteModerationCase({ guildId = null, moderatorId, userId = null, actionType, reason = null, metadata = null } = {}) {
    if (!STAFF_ANOMALY_ENABLED || !ENABLED || !moderatorId || moderatorId === this.client.user?.id) return;
    if (this.guildId && guildId && guildId !== this.guildId) return;
    if (!['warn', 'timeout', 'ban', 'kick'].includes(actionType)) return;
    // A figyelmeztetés automatikus timeoutját nem számoljuk külön (ugyanaz a művelet).
    if (actionType === 'timeout' && metadata?.source === 'warn_policy') return;
    const now = this.now();
    const list = (this.modActions.get(moderatorId) ?? []).filter((item) => now - item.at <= STAFF_WINDOW_MS);
    list.push({ at: now, type: actionType, userId, reason: clip(reason ?? '', 80) });
    this.modActions.set(moderatorId, list);

    const soft = list.filter((item) => item.type === 'warn' || item.type === 'timeout').length;
    const hard = list.filter((item) => item.type === 'ban' || item.type === 'kick').length;
    if (soft < STAFF_SOFT_LIMIT && hard < STAFF_HARD_LIMIT) return;
    if (this.isMuted(moderatorId) || now < (this.anomalyUntil.get(moderatorId) ?? 0)) return;
    this.anomalyUntil.set(moderatorId, now + STAFF_ALERT_COOLDOWN_MS);

    const guild = this.client.guilds.cache.get(this.guildId ?? guildId ?? '') ?? this.client.guilds.cache.first?.() ?? null;
    if (!guild) return;
    const info = await this.classifyExecutor(guild, moderatorId);
    await this.openIncident(guild, {
      id: newIncidentId(),
      kind: 'staff_anomaly',
      label: 'szokatlan adminisztrátori aktivitás',
      executorId: moderatorId,
      at: now,
      count: list.length,
      detail: `Figyelmeztetés / timeout: **${soft}**, kitiltás / kirúgás: **${hard}**.`,
      samples: list.slice(-MAX_SAMPLES).map((item) => `${item.type} · ${item.userId ? `<@${item.userId}>` : '?'}${item.reason ? ` · ${escapeMarkdown(item.reason)}` : ''}`),
      protected: info.protected,
      bot: info.bot,
      removedRoleIds: [],
      failures: [],
    }, info);
  }

  // --- Az utolsó lépcső (4. figyelmeztetés) utáni kitiltás jóváhagyása ---

  // Próbaidős Admin (vagy alacsonyabb szint) által kiváltott automatikus kitiltás nem megy végbe, amíg admin nem hagyja jóvá.
  async requestBanApproval({ guild, targetMember, actor, reason, warnCount, warnCaseId = null }) {
    const targetId = targetMember?.id;
    if (!targetId) return { ok: false, reason: 'no-target' };
    const existing = this.pendingBans.get(targetId);
    this.pendingBans.set(targetId, {
      requestedBy: actor.id,
      reason: clip(reason ?? '', 500),
      warnCount,
      warnCaseId,
      at: existing?.at ?? this.now(),
      messageId: existing?.messageId ?? null,
    });
    await this.persist().catch(() => {});
    if (existing) return { ok: true, already: true };

    const channel = await this.resolveAlertChannel();
    if (!channel) return { ok: false, reason: 'no-channel' };
    const roles = this.staffRoles();
    const embed = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTitle('⚖️ Kitiltás jóváhagyásra vár')
      .setDescription([
        `<@${targetId}> elérte a(z) **${warnCount}.** aktív figyelmeztetést, ami automatikus végleges kitiltással járna.`,
        `A figyelmeztetést <@${actor.id}> adta ki, akinek a rangja nem elég a kitiltás önálló kiadásához, ezért **a kitiltás csak admin jóváhagyásával történik meg**. A tag addig timeoutban van.`,
      ].join('\n'))
      .addFields(
        { name: 'Tag', value: `<@${targetId}> (${escapeMarkdown(targetMember.user?.tag ?? targetMember.user?.username ?? targetId)})`, inline: true },
        { name: 'Figyelmeztetett', value: `<@${actor.id}>`, inline: true },
        { name: 'Indok', value: clip(reason ?? '–', 900) },
      )
      .setTimestamp(new Date(this.now()));
    const message = await channel.send({
      content: `⚖️ **Kitiltás jóváhagyása** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}banok:${targetId}`).setLabel('Kitiltás jóváhagyása').setEmoji('🔨').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}bandeny:${targetId}`).setLabel('Elvetés (marad a timeout)').setEmoji('🚫').setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [], roles },
    }).catch(() => null);
    const stored = this.pendingBans.get(targetId);
    if (stored) stored.messageId = message?.id ?? null;
    await this.persist().catch(() => {});
    return { ok: Boolean(message), reason: message ? null : 'send-failed' };
  }

  hasPendingBan(targetId) {
    return this.pendingBans.has(String(targetId));
  }

  // --- Gombok ---

  isNukeButton(customId) {
    return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
  }

  async handleButton(interaction) {
    const [action, argument] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
    if (action === 'cancel') {
      await interaction.update({ content: 'Megszakítva.', components: [] }).catch(() => {});
      return;
    }
    if (action === 'banok' || action === 'bandeny') {
      await this.handleBanApproval(interaction, action, argument);
      return;
    }

    const incident = this.incidents.get(argument);
    if (!incident) {
      await interaction.reply({ content: 'Ez a riasztás már nem érhető el (régi vagy a bot újraindult). Kezeld a Discordban kézzel.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    const needsFoAdmin = action === 'ok';
    const allowed = await ensureMinimumStaffLevel(
      interaction,
      needsFoAdmin ? STAFF_LEVELS.FOADMIN : STAFF_LEVELS.ADMIN,
      needsFoAdmin ? 'Ehhez a döntéshez FőAdmin jogosultság kell.' : 'Ehhez admin jogosultság kell.',
    );
    if (!allowed) return;
    const guild = interaction.guild;
    const moderatorId = interaction.user.id;

    if (action === 'ok') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const restored = await this.restoreIncident(guild, incident, `Anti-nuke: tervezett volt (${interaction.user.tag})`);
      this.muted.set(incident.executorId, this.now() + MUTE_MS);
      this.schedulePersist();
      await interaction.editReply({ content: `✅ Rendben, ${formatMinutes(MUTE_MS)}-ig nem riaszt újra ennél a végrehajtónál.${restored ? ` Visszaállítva: ${restored}.` : ''}` }).catch(() => {});
      await this.markResolved(interaction.message, `✅ Tervezett volt${restored ? ` · visszaállítva: ${restored}` : ''}`, moderatorId);
      return;
    }

    if (action === 'kickbot') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const ok = await guild.members.kick(incident.targetId, `Anti-nuke: idegen bot kirúgva (${interaction.user.tag})`).then(() => true).catch(() => false);
      await interaction.editReply({ content: ok ? '👢 A bot kirúgva.' : 'A bot kirúgása nem sikerült (rangsor / jog / már nincs a szerveren).' }).catch(() => {});
      if (ok) await this.markResolved(interaction.message, '👢 Bot kirúgva', moderatorId);
      return;
    }

    if (action === 'revert') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const ok = incident.revert ? await this.applyRevert(guild, incident.revert, `Anti-nuke: Adminisztrátor jog visszavonva (${interaction.user.tag})`) : false;
      if (ok) incident.reverted = true;
      this.schedulePersist();
      await interaction.editReply({ content: ok ? '↩️ Az Adminisztrátor jog visszavonva.' : 'A visszavonás nem sikerült (a rang a bot fölött van, vagy már nem létezik).' }).catch(() => {});
      if (ok) await this.markResolved(interaction.message, '↩️ Admin jog visszavonva', moderatorId);
      return;
    }

    if (action === 'strip') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const denial = this.hierarchyDenial(interaction, incident.executorId);
      if (denial) {
        await interaction.editReply({ content: denial }).catch(() => {});
        return;
      }
      const info = await this.classifyExecutor(guild, incident.executorId);
      const result = await this.containExecutor(guild, info, `Anti-nuke: rangok levétele (${interaction.user.tag})`);
      incident.removedRoleIds = [...new Set([...(incident.removedRoleIds ?? []), ...result.removedRoleIds])];
      incident.timedOut = incident.timedOut || result.timedOut;
      incident.kicked = incident.kicked || result.kicked;
      incident.contained = true;
      this.schedulePersist();
      const summary = [
        result.removedRoleIds.length ? `levett rangok: ${result.removedRoleIds.map((id) => `<@&${id}>`).join(' ')}` : 'rang nem volt levehető',
        result.timedOut ? `időkorlát ${formatMinutes(CONTAIN_TIMEOUT_MS)}` : null,
        result.kicked ? 'bot kirúgva' : null,
      ].filter(Boolean).join(' · ');
      await interaction.editReply({ content: `🔒 ${summary}.${result.failures.length ? ` ⚠️ ${result.failures.join('; ')}.` : ''}`, allowedMentions: { parse: [] } }).catch(() => {});
      await this.markResolved(interaction.message, `🔒 Visszafogva · ${summary}`, moderatorId);
      return;
    }

    if (action === 'ban') {
      const denial = this.hierarchyDenial(interaction, incident.executorId);
      if (denial) {
        await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.reply({
        content: `Biztosan kitiltod <@${incident.executorId}> tagot?`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}confirm-ban:${incident.id}`).setLabel('Igen, kitiltom').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}cancel:${incident.id}`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
        )],
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }

    if (action === 'confirm-ban') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
        await interaction.reply({ content: 'Ehhez nincs meg a szükséges Discord-jogosultságod.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const denial = this.hierarchyDenial(interaction, incident.executorId);
      if (denial) {
        await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      await interaction.deferUpdate().catch(() => {});
      this.client.logManager?.noteModeratorAction?.(incident.executorId, moderatorId);
      const ok = await guild.bans.create(incident.executorId, { reason: `Anti-nuke: kitiltva (${interaction.user.tag})`, deleteMessageSeconds: 0 }).then(() => true).catch(() => false);
      await interaction.editReply({ content: ok ? '🔨 Kitiltva.' : 'A kitiltás nem sikerült (rangsor / jog).', components: [] }).catch(() => {});
      if (ok) await this.markResolved(incident.messageId ? await this.fetchAlertMessage(incident.messageId) : null, '🔨 Végrehajtó kitiltva', moderatorId);
    }
  }

  // A kattintó csak nála alacsonyabb rangú, nem tulajdonos tagon dönthet.
  hierarchyDenial(interaction, targetId) {
    const guild = interaction.guild;
    if (targetId === guild.ownerId) return 'A szerver tulajdonosán ez nem hajtható végre.';
    if (targetId === this.client.user?.id) return 'A boton ez nem hajtható végre.';
    if (interaction.user.id === guild.ownerId) return null;
    const target = guild.members.cache.get(targetId);
    if (!target) return null; // már nincs a szerveren: a kitiltás id alapján is megy, rangsor nincs
    if (interaction.member?.roles?.highest?.comparePositionTo?.(target.roles.highest) <= 0) return 'Ennek a tagnak a rangja a tiéddel egyenlő vagy magasabb.';
    return null;
  }

  async restoreIncident(guild, incident, reason) {
    const parts = [];
    const member = guild.members.cache.get(incident.executorId) ?? await guild.members.fetch(incident.executorId).catch(() => null);
    if (member && incident.removedRoleIds?.length) {
      let given = 0;
      for (const roleId of incident.removedRoleIds) {
        const role = guild.roles.cache.get(roleId);
        if (role?.editable && await member.roles.add(role, reason).then(() => true).catch(() => false)) given += 1;
      }
      if (given) parts.push(`${given} rang`);
    }
    if (member && incident.timedOut && await member.timeout(null, reason).then(() => true).catch(() => false)) parts.push('időkorlát feloldva');
    if (incident.revert && incident.reverted && await this.reapply(guild, incident.revert, reason)) parts.push('Adminisztrátor jog');
    incident.removedRoleIds = [];
    incident.timedOut = false;
    incident.reverted = false;
    this.schedulePersist();
    return parts.join(', ');
  }

  async fetchAlertMessage(messageId) {
    const channel = await this.resolveAlertChannel();
    return channel ? channel.messages.fetch(messageId).catch(() => null) : null;
  }

  async handleBanApproval(interaction, action, targetId) {
    const allowed = await ensureMinimumStaffLevel(interaction, STAFF_LEVELS.ADMIN, 'A kitiltás jóváhagyásához admin jogosultság kell.');
    if (!allowed) return;
    const pending = this.pendingBans.get(String(targetId));
    if (!pending) {
      await interaction.reply({ content: 'Ez a kérés már lezárult.', flags: MessageFlags.Ephemeral }).catch(() => {});
      await interaction.message?.edit?.({ components: [] }).catch(() => {});
      return;
    }
    const guild = interaction.guild;
    const moderatorId = interaction.user.id;

    if (action === 'bandeny') {
      this.pendingBans.delete(String(targetId));
      await this.persist().catch(() => {});
      await interaction.reply({ content: 'Elvetve: a tag nincs kitiltva, a timeout marad.', flags: MessageFlags.Ephemeral }).catch(() => {});
      await this.markResolved(interaction.message, '🚫 Kitiltás elvetve', moderatorId);
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
      await interaction.reply({ content: 'Ehhez nincs meg a „Tagok kitiltása” Discord-jogosultságod.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    if (pending.requestedBy === moderatorId) {
      await interaction.reply({ content: 'A saját kérésedet nem hagyhatod jóvá.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    const denial = this.hierarchyDenial(interaction, String(targetId));
    if (denial) {
      await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
    const banReason = `Automatikus kitiltás (${pending.warnCount} aktív figyelmeztetés), jóváhagyta: ${interaction.user.tag}: ${pending.reason}`;
    const user = await this.client.users.fetch(targetId).catch(() => null);
    await user?.send?.(`Szia! A(z) **${guild.name}** szerveren felhalmozott figyelmeztetéseid (${pending.warnCount} aktív) miatt véglegesen kitiltottak. Ha szerinted tévedés történt, keresd az adminisztrátorokat a szerver fenntartóin keresztül.`).catch(() => {});
    this.client.logManager?.noteModeratorAction?.(targetId, moderatorId);
    const banned = await guild.bans.create(targetId, { reason: banReason, deleteMessageSeconds: 0 }).then(() => true).catch(() => false);
    if (!banned) {
      await interaction.editReply({ content: 'A kitiltás nem sikerült (a bot rangja vagy joga nem elég). A kérés nyitva maradt.' }).catch(() => {});
      return;
    }
    this.pendingBans.delete(String(targetId));
    await this.persist().catch(() => {});
    await Promise.all(['warn', 'timeout'].map((actionType) => closeActiveCases({
      guildId: guild.id,
      userId: String(targetId),
      actionType,
      moderatorId,
      resolutionNote: 'Lezárva jóváhagyott automatikus kitiltás miatt',
    }).catch(() => {})));
    await recordModerationAction({
      guildId: guild.id,
      userId: String(targetId),
      moderatorId,
      actionType: 'ban',
      reason: banReason,
      metadata: { source: 'warn_policy', approvedBy: moderatorId, requestedBy: pending.requestedBy, warnCaseId: pending.warnCaseId, warnCount: pending.warnCount },
    }).catch(() => {});
    await interaction.editReply({ content: '🔨 A kitiltás jóváhagyva és végrehajtva.' }).catch(() => {});
    await this.markResolved(interaction.message, '🔨 Kitiltás jóváhagyva', moderatorId);
  }

  async markResolved(alertMessage, label, moderatorId) {
    const original = alertMessage?.embeds?.[0];
    if (!original) return;
    const embed = EmbedBuilder.from(original)
      .setColor(COLORS.resolved)
      .addFields({ name: 'Döntés', value: `${label} · <@${moderatorId}> · <t:${Math.floor(this.now() / 1000)}:R>` });
    await alertMessage.edit({ embeds: [embed], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

module.exports = { NukeGuard, BUTTON_PREFIX, COUNTED };
