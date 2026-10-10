require('dotenv').config();
const crypto = require('node:crypto');

if (typeof globalThis.fetch !== 'function') {
  let cachedFetch = null;
  globalThis.fetch = (...args) => {
    if (cachedFetch) {
      return cachedFetch(...args);
    }
    return import('node-fetch').then((module) => {
      cachedFetch = module.default;
      return cachedFetch(...args);
    });
  };
}
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  Collection,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  ActivityType,
  Status,
  PermissionFlagsBits, // added
} = require('discord.js');
const LogManager = require('./services/logManager');
const registerLogEvents = require('./services/registerLogEvents');
const { buildMemberLogMessage } = require('./services/memberLogCard');
const VoiceTracker = require('./voiceTracker');
const GiveawayManager = require('./giveawayManager');
const TicketManager = require('./ticketManager');
const LfgManager = require('./services/lfgManager');
const { getActiveEffect, EFFECT_TYPES } = require('./services/activeEffects');
const {
  XP_TYPES,
  addExperience,
  recordMessageActivity,
  sanitizeVoiceProgressSinceGlobalReset,
  tryClaimTextXpCooldown,
} = require('./leveling');
const {
  flushDatabase,
  getDatabaseRuntimeInfo,
  getDatabaseTarget,
  getJsonState,
  getTrackedDatabaseEntries,
  initDatabase,
  isDatabaseUnavailableError,
  setJsonState,
} = require('./database');
const TempVoiceManager = require('./tempVoiceManager');
const Cs2NewsService = require('./services/cs2NewsService');
const EsportsNewsService = require('./services/esportsNewsService');
const CrateService = require('./services/crateService');
const CreditAllocator = require('./services/creditAllocator');
const { ensureVipReward } = require('./services/vipReward');
const { handleTeammateSearchMessage } = require('./services/teammateSearchRouter');
const {
  attachmentCount,
  collectMessageText,
  extractInviteCodes,
  extractUrls,
  hostnameOf: getHostname,
} = require('./services/messageContent');
const { rolePingLedger } = require('./services/rolePingLedger');
const InviteTracker = require('./services/inviteTracker');
const RestMonitor = require('./services/restMonitor');
const RuntimeState = require('./services/runtimeState');
const StatusNotifier = require('./services/statusNotifier');
const DatabaseBackupService = require('./services/databaseBackupService');
const WeeklyXpHighlightsService = require('./services/weeklyXpHighlightsService');
const { ActivityStatsService } = require('./services/activityStats');
const { CommandUsageLog } = require('./services/commandUsageLog');
const { SecurityGuard } = require('./services/securityGuard');
const { RaidGuard } = require('./services/raidGuard');
const { NukeGuard } = require('./services/nukeGuard');
const { AuditLogArchive, MessageSnapshots } = require('./services/auditArchive');
const { BackupHealthMonitor } = require('./services/backupHealth');
const { SelfRolesService } = require('./services/selfRoles');
const { WebsiteSyncService } = require('./services/websiteSync');
const { withHungarianNames } = require('./services/commandLocales');
const { sendProfileLevelUpNotification } = require('./services/levelUpNotification');
const { initLevelRoles, restoreMemberLevelRole } = require('./services/levelRoles');
const { initCommandAccess, memberHasAnyRole, ADMIN_ROLE_IDS, FOADMIN_ROLE_IDS } = require('./services/commandAccess');
const { moderationEvents, recordModerationAction } = require('./services/moderationService');
const { withTimeout } = require('./services/asyncUtils');
const { ensureMemberDirectory } = require('./services/memberDirectory');
const {
  APPROVED_ROLE_IDS,
  assignApprovedRoles,
  canBotManageRole,
  resolveSuspendedRole,
} = require('./services/accountQuarantine');


const TEXT_XP_MIN = Number.parseInt(process.env.TEXT_XP_MIN ?? '8', 10);
const TEXT_XP_MAX = Number.parseInt(process.env.TEXT_XP_MAX ?? '14', 10);
const TEXT_COOLDOWN_MS = Number.parseInt(process.env.TEXT_COOLDOWN_MS ?? '20000', 10);
const TEXT_MIN_NORMALIZED_LENGTH = Number.parseInt(process.env.TEXT_MIN_NORMALIZED_LENGTH ?? '8', 10);
const TEXT_DUPLICATE_WINDOW_MS = Number.parseInt(process.env.TEXT_DUPLICATE_WINDOW_MS ?? '600000', 10);
const VOICE_XP_PER_MINUTE = Number.parseInt(process.env.VOICE_XP_PER_MINUTE ?? '4', 10);
const VOICE_MIN_ELIGIBLE_MS = Number.parseInt(process.env.VOICE_MIN_ELIGIBLE_MS ?? '60000', 10);
const AFK_CHANNEL_IDS = new Set(
  (process.env.AFK_CHANNEL_IDS ?? '')
    .split(',')
    .concat('1434954629707206810')
    .map((id) => id.trim())
    .filter(Boolean),
);
const REQUIRED_ENV = ['DISCORD_TOKEN', 'APPLICATION_ID', 'GUILD_ID'];
const DISCORD_DEBUG = (process.env.DISCORD_DEBUG ?? 'false').trim().toLowerCase() === 'true'
  || (process.env.DISCORD_DEBUG ?? '') === '1';
const DISCORD_GATEWAY_DEBUG = (process.env.DISCORD_GATEWAY_DEBUG ?? 'false').trim().toLowerCase() === 'true'
  || (process.env.DISCORD_GATEWAY_DEBUG ?? '') === '1';

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function parseIdList(rawValue) {
  if (!rawValue) {
    return [];
  }

  return rawValue
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

function isIgnorableInteractionError(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 10062 || code === 40060) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('unknown interaction')
    || message.includes('interaction has already been acknowledged')
    || message.includes('invalid webhook token');
}

function isMissingPermissionsError(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 50013) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('missing permissions')
    || message.includes('missing access');
}

function getInviteModerationStateKey(guildId) {
  return `${INVITE_MODERATION_STATE_PREFIX}:${guildId}`;
}

function normalizeInviteModerationState(rawValue) {
  const users = {};
  const rawUsers = rawValue && typeof rawValue === 'object' && rawValue.users && typeof rawValue.users === 'object'
    ? rawValue.users
    : {};

  for (const [userId, entry] of Object.entries(rawUsers)) {
    if (!/^\d{17,20}$/.test(String(userId))) {
      continue;
    }

    users[userId] = {
      stage: Number.isFinite(Number(entry?.stage)) ? Math.max(0, Math.floor(Number(entry.stage))) : 0,
      lastAction: typeof entry?.lastAction === 'string' ? entry.lastAction : null,
      lastViolationAt: Number.isFinite(Number(entry?.lastViolationAt)) ? Number(entry.lastViolationAt) : null,
      lastInvite: typeof entry?.lastInvite === 'string' ? entry.lastInvite : null,
    };
  }

  return { users };
}

async function getInviteModerationState(guildId) {
  const rawState = await getJsonState(getInviteModerationStateKey(guildId)).catch(() => null);
  return normalizeInviteModerationState(rawState);
}

async function setInviteModerationState(guildId, state) {
  await setJsonState(getInviteModerationStateKey(guildId), normalizeInviteModerationState(state));
}

async function updateInviteModerationRecord(guildId, userId, updater) {
  const state = await getInviteModerationState(guildId);
  const currentRecord = state.users[userId] ?? {
    stage: 0,
    lastAction: null,
    lastViolationAt: null,
    lastInvite: null,
  };
  const nextRecord = updater({ ...currentRecord }) ?? currentRecord;

  state.users[userId] = {
    stage: Number.isFinite(Number(nextRecord.stage)) ? Math.max(0, Math.floor(Number(nextRecord.stage))) : currentRecord.stage,
    lastAction: typeof nextRecord.lastAction === 'string' ? nextRecord.lastAction : currentRecord.lastAction,
    lastViolationAt: Number.isFinite(Number(nextRecord.lastViolationAt))
      ? Number(nextRecord.lastViolationAt)
      : currentRecord.lastViolationAt,
    lastInvite: typeof nextRecord.lastInvite === 'string' ? nextRecord.lastInvite : currentRecord.lastInvite,
  };

  await setInviteModerationState(guildId, state);
  return state.users[userId];
}

async function runInviteModerationSerial(guildId, userId, task) {
  const key = `${guildId}:${userId}`;
  const previous = inviteModerationLocks.get(key) ?? Promise.resolve();
  let releaseCurrent;
  const current = new Promise((resolve) => {
    releaseCurrent = resolve;
  });
  const queued = previous.finally(() => current);
  inviteModerationLocks.set(key, queued);

  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    releaseCurrent();
    setTimeout(() => {
      const active = inviteModerationLocks.get(key);
      if (active === queued) {
        inviteModerationLocks.delete(key);
      }
    }, 0);
  }
}

function buildInviteModerationEmbed({ title, description, color, footer }) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: footer ?? 'Counter-Strike 2 Hungary' });
}

async function sendInviteModerationDm(user, embed) {
  if (!user || !embed) {
    return;
  }
  await user.send({ embeds: [embed] }).catch(() => {});
}

async function sendInviteChannelNotice(message, content, delayMs = 10000) {
  const warningMessage = await message.channel.send({
    content,
    allowedMentions: { users: [message.author.id], roles: [], parse: [] },
  }).catch(() => null);

  if (!warningMessage) {
    return;
  }

  setTimeout(() => {
    warningMessage.delete().catch(() => {});
  }, delayMs);
}

function getCachedDiscordInviteTargetGuildId(inviteCode) {
  const normalizedCode = String(inviteCode ?? '').trim().toLowerCase();
  if (!normalizedCode) {
    return null;
  }

  const cached = discordInviteLookupCache.get(normalizedCode);
  if (!cached) {
    return null;
  }

  if (!Number.isFinite(cached.expiresAt) || cached.expiresAt <= Date.now()) {
    discordInviteLookupCache.delete(normalizedCode);
    return null;
  }

  return typeof cached.guildId === 'string' && cached.guildId.trim()
    ? cached.guildId.trim()
    : null;
}

function cacheDiscordInviteTargetGuildId(inviteCode, guildId) {
  const normalizedCode = String(inviteCode ?? '').trim().toLowerCase();
  const normalizedGuildId = String(guildId ?? '').trim();
  if (!normalizedCode || !normalizedGuildId) {
    return;
  }

  discordInviteLookupCache.set(normalizedCode, {
    guildId: normalizedGuildId,
    expiresAt: Date.now() + DISCORD_INVITE_LOOKUP_CACHE_TTL_MS,
  });
}

async function resolveDiscordInviteTargetGuildId(inviteCode) {
  const normalizedCode = String(inviteCode ?? '').trim();
  if (!normalizedCode) {
    return null;
  }

  const cachedGuildId = getCachedDiscordInviteTargetGuildId(normalizedCode);
  if (cachedGuildId) {
    return cachedGuildId;
  }

  try {
    const invite = await client.fetchInvite(normalizedCode).catch(() => null);
    const targetGuildId = String(invite?.guild?.id ?? '').trim() || null;
    if (targetGuildId) {
      cacheDiscordInviteTargetGuildId(normalizedCode, targetGuildId);
    }
    return targetGuildId;
  } catch {
    return null;
  }
}

async function shouldIgnoreDiscordInviteModeration(inviteCode, currentGuildId = null) {
  const targetGuildId = await resolveDiscordInviteTargetGuildId(inviteCode);
  if (!targetGuildId) {
    return false;
  }

  const normalizedCurrentGuildId = String(currentGuildId ?? '').trim();
  if (normalizedCurrentGuildId && targetGuildId === normalizedCurrentGuildId) {
    return true;
  }

  return DISCORD_INVITE_IGNORE_GUILD_IDS.has(targetGuildId);
}

async function handleDiscordInviteViolation(message, inviteCode) {
  const guild = message.guild;
  const member = message.member;
  const user = message.author;
  if (!guild || !member || !user) {
    return;
  }

  const guildId = guild.id;
  const userId = user.id;
  await runInviteModerationSerial(guildId, userId, async () => {
    const now = Date.now();
    const state = await getInviteModerationState(guildId);
    const currentStage = Math.max(0, Number(state.users[userId]?.stage ?? 0));
    const moderatorId = client.user?.id ?? guild.client.user?.id ?? 'system';

    if (currentStage <= 0) {
      await updateInviteModerationRecord(guildId, userId, (record) => ({
        ...record,
        stage: 1,
        lastAction: 'warn',
        lastViolationAt: now,
        lastInvite: inviteCode,
      }));

      await sendInviteModerationDm(user, buildInviteModerationEmbed({
        title: 'Discord meghívó törölve',
        description: [
          'A bot törölte az üzenetedet, mert Discord meghívó linket küldtél a szerveren.',
          '',
          'A következő ilyen üzenetért automatikus **kick** jár.',
        ].join('\n'),
        color: 0xf59e0b,
        footer: guild.name,
      }));

      await sendInviteChannelNotice(
        message,
        `${user}, Discord meghívó link nem küldhető. Ez az első figyelmeztetésed, a következő ilyen üzenetért kick jár.`,
      );

      await recordModerationAction({
        guildId,
        userId,
        moderatorId,
        actionType: 'note',
        reason: 'Discord meghívó link törölve - első figyelmeztetés',
        metadata: { stage: 1, inviteCode },
      }).catch(() => {});
      return;
    }

    if (currentStage === 1) {
      await sendInviteModerationDm(user, buildInviteModerationEmbed({
        title: 'Kick ismételt Discord meghívó miatt',
        description: [
          'Ismét Discord meghívó linket küldtél, ezért a bot eltávolított a szerverről.',
          '',
          'Ha visszajössz és újra meghívót küldesz, automatikus **ban** következik.',
        ].join('\n'),
        color: 0xef4444,
        footer: guild.name,
      }));

      await member.kick('Ismételt Discord meghívó link küldése');

      await updateInviteModerationRecord(guildId, userId, (record) => ({
        ...record,
        stage: 2,
        lastAction: 'kick',
        lastViolationAt: now,
        lastInvite: inviteCode,
      }));

      await recordModerationAction({
        guildId,
        userId,
        moderatorId,
        actionType: 'kick',
        reason: 'Ismételt Discord meghívó link küldése',
        metadata: { stage: 2, inviteCode },
      }).catch(() => {});

      await sendInviteChannelNotice(
        message,
        `${user}, ismételt Discord meghívó link miatt kickelve lettél.`,
      );
      return;
    }

    await sendInviteModerationDm(user, buildInviteModerationEmbed({
      title: 'Ban ismételt Discord meghívó miatt',
      description: [
        'Korábban már kick járt Discord meghívó link küldéséért, és újra megszegted ugyanezt a szabályt.',
        '',
        'Ezért a bot automatikusan **kitiltott** a szerverről.',
      ].join('\n'),
      color: 0xdc2626,
      footer: guild.name,
    }));

    await guild.members.ban(userId, {
      reason: 'Kick utáni ismételt Discord meghívó link küldése',
      deleteMessageSeconds: 0,
    });

    await updateInviteModerationRecord(guildId, userId, (record) => ({
      ...record,
      stage: 3,
      lastAction: 'ban',
      lastViolationAt: now,
      lastInvite: inviteCode,
    }));

    await recordModerationAction({
      guildId,
      userId,
      moderatorId,
      actionType: 'ban',
      reason: 'Kick utáni ismételt Discord meghívó link küldése',
      metadata: { stage: 3, inviteCode },
    }).catch(() => {});

    await sendInviteChannelNotice(
      message,
      `${user}, ismételt Discord meghívó link miatt kitiltva lettél.`,
    );
  });
}

function promiseWithTimeout(promise, timeoutMs, label) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`${label} timeout (${timeoutMs}ms)`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutHandle));
}

function getMemoryUsageSnapshot() {
  if (typeof process?.memoryUsage !== 'function') {
    return null;
  }
  const usage = process.memoryUsage();
  return {
    rssMb: Math.round((usage.rss ?? 0) / (1024 * 1024)),
    heapUsedMb: Math.round((usage.heapUsed ?? 0) / (1024 * 1024)),
    heapTotalMb: Math.round((usage.heapTotal ?? 0) / (1024 * 1024)),
    externalMb: Math.round((usage.external ?? 0) / (1024 * 1024)),
    arrayBuffersMb: Math.round((usage.arrayBuffers ?? 0) / (1024 * 1024)),
  };
}

function formatMemoryUsageSnapshot(snapshot) {
  if (!snapshot) {
    return 'memória adat nem elérhető';
  }
  return `RSS ${snapshot.rssMb}MB, heap ${snapshot.heapUsedMb}/${snapshot.heapTotalMb}MB, external ${snapshot.externalMb}MB, arrayBuffers ${snapshot.arrayBuffersMb}MB`;
}

function resolveWsStatusName(statusValue) {
  if (!Number.isFinite(statusValue)) {
    return String(statusValue ?? 'unknown');
  }
  return Object.entries(Status).find(([, value]) => value === statusValue)?.[0] ?? String(statusValue);
}

async function runStartupStep(name, fn, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 30000;
  const optional = options.optional !== false;
  try {
    await promiseWithTimeout(Promise.resolve().then(fn), timeoutMs, name);
    return true;
  } catch (error) {
    logStartupStatus(optional ? 'warn' : 'error', `${name} sikertelen`, error.message);
    runtimeState?.noteIssue(optional ? 'warn' : 'error', 'startup_step', `${name} indítás hiba: ${error.message}`, {
      name,
      optional,
      timeoutMs,
      stack: error?.stack ?? null,
    });
    if (!optional) {
      throw error;
    }
    return false;
  }
}

function runStartupBackground(name, fn) {
  Promise.resolve()
    .then(fn)
    .catch((error) => {
      console.error(`${name} inditas hiba: ${error.message}`);
      runtimeState?.noteIssue('warn', 'startup_background', `${name} inditas hiba: ${error.message}`, {
        name,
        stack: error?.stack ?? null,
      });
    });
}

function logStartupStatus(level, message, details = null) {
  const icon = level === 'error'
    ? '❌'
    : level === 'warn'
      ? '⚠️'
      : level === 'start'
        ? '🔄'
        : '✅';

  const line = details
    ? `${icon} ${message} - ${details}`
    : `${icon} ${message}`;

  if (level === 'error') {
    console.error(line);
    return;
  }
  if (level === 'warn') {
    console.warn(line);
    return;
  }
  console.log(line);
}

function requestProcessRestart(reason, details = {}) {
  if (restartScheduled) {
    return;
  }
  restartScheduled = true;
  const snapshot = getMemoryUsageSnapshot();
  const memorySuffix = snapshot ? ` | ${formatMemoryUsageSnapshot(snapshot)}` : '';
  console.error(`Kritikus hiba, ujrainditas indul: ${reason}${memorySuffix}`);
  if (details?.stack) {
    console.error(details.stack);
  }
  void runtimeState?.noteRestart(reason, snapshot);

  // Best-effort Discord notice + DB flush run in parallel, each internally time-bounded, so a
  // slow/unreachable Discord API can't meaningfully delay the actual restart.
  const notifyPromise = statusNotifier?.sendCrashNotice({
    reason,
    memorySnapshot: snapshot,
    stack: details?.stack ?? null,
    uptimeMs: process.uptime() * 1000,
  }).catch(() => {}) ?? Promise.resolve();

  const flushPromise = flushDatabase()
    .catch((error) => {
      console.error(`Adatbázis flush sikertelen újraindítás előtt: ${error.message}`);
    });

  void Promise.allSettled([notifyPromise, flushPromise])
    .finally(() => {
      setTimeout(() => {
        process.exit(1);
      }, 500);
    });
}

function pruneCommandHealthEvents(now = Date.now()) {
  const cutoff = now - COMMAND_HEALTH_WINDOW_MS;
  while (commandHealthEvents.length && commandHealthEvents[0].timestamp < cutoff) {
    commandHealthEvents.shift();
  }
}

function countCommandHealthEvents(type) {
  return commandHealthEvents.reduce((count, event) => count + (event.type === type ? 1 : 0), 0);
}

function noteCommandHealthEvent(type, details = {}) {
  if (!COMMAND_HEALTH_RESTART_ENABLED || restartScheduled) {
    return;
  }

  const now = Date.now();
  commandHealthEvents.push({
    timestamp: now,
    type,
    commandName: details.commandName ?? null,
    durationMs: details.durationMs ?? null,
  });
  pruneCommandHealthEvents(now);

  const timeoutCount = countCommandHealthEvents('timeout');
  const slowCount = countCommandHealthEvents('slow');

  if (type === 'timeout' && timeoutCount >= COMMAND_TIMEOUT_RESTART_THRESHOLD) {
    runtimeState?.noteIssue('error', 'command_health_restart', 'Túl sok parancs timeout rövid időn belül, önvédelmi restart indul.', {
      timeoutCount,
      threshold: COMMAND_TIMEOUT_RESTART_THRESHOLD,
      windowMs: COMMAND_HEALTH_WINDOW_MS,
      lastCommandName: details.commandName ?? null,
    });
    requestProcessRestart(`tul sok parancs timeout (${timeoutCount}/${COMMAND_TIMEOUT_RESTART_THRESHOLD})`);
    return;
  }

  if (type === 'slow' && slowCount >= SLOW_COMMAND_RESTART_THRESHOLD) {
    runtimeState?.noteIssue('warn', 'command_health_restart', 'Túl sok lassú parancs rövid időn belül, önvédelmi restart indul.', {
      slowCount,
      threshold: SLOW_COMMAND_RESTART_THRESHOLD,
      windowMs: COMMAND_HEALTH_WINDOW_MS,
      lastCommandName: details.commandName ?? null,
    });
    requestProcessRestart(`tul sok lassu parancs (${slowCount}/${SLOW_COMMAND_RESTART_THRESHOLD})`);
  }
}

// Independent of MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE - this never restarts anything, it
// just surfaces database.js's forced-expiry backstop (see forciblyExpiredOperations) as its own
// visible warning the moment it happens, instead of only being discoverable by someone manually
// pulling telemetry. Each occurrence is itself a diagnostic clue toward the still-unconfirmed
// root cause, so it needs to be seen even on a run where pressure never gets high enough to
// trigger a self-restart at all.
function checkMysqlForcedExpiries() {
  const info = getDatabaseRuntimeInfo();
  if (info?.provider !== 'mysql') {
    return;
  }

  const telemetry = info.telemetry ?? {};
  const forciblyExpired = Number(telemetry.forciblyExpiredOperations ?? 0);
  const delta = Math.max(0, forciblyExpired - lastMysqlForciblyExpiredOperations);
  lastMysqlForciblyExpiredOperations = forciblyExpired;

  if (delta <= 0) {
    return;
  }

  const recentExpiries = (telemetry.recentMysqlEvents ?? [])
    .filter((event) => event.event === 'forcibly_expired')
    .slice(-delta);

  runtimeState?.noteIssue('warn', 'mysql_operation_forcibly_expired', `${delta} MySQL muvelet(ek) kenyszeritve felszabaditva - beragadt allapotban voltak a normalis idokorlatokon tul.`, {
    delta,
    forciblyExpiredTotal: forciblyExpired,
    recentExpiries,
    poolStats: info.poolStats ?? null,
  });
}

function checkMysqlQueuePressure() {
  if (!MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE || restartScheduled) {
    return;
  }

  const info = getDatabaseRuntimeInfo();
  if (info?.provider !== 'mysql') {
    return;
  }

  const telemetry = info.telemetry ?? {};
  const queued = Number(telemetry.queuedMysqlOperations ?? 0);
  const rejected = Number(telemetry.rejectedMysqlOperations ?? 0);
  const rejectedDelta = Math.max(0, rejected - lastMysqlRejectedOperations);
  lastMysqlRejectedOperations = rejected;

  if (process.uptime() * 1000 < MYSQL_WATCHDOG_STARTUP_GRACE_MS) {
    // Still warming up: the baseline above keeps advancing so a burst during this window
    // is never counted once grace ends, but never restart over it while it's expected.
    return;
  }

  if (queued >= MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD) {
    runtimeState?.noteIssue('error', 'mysql_queue_pressure_restart', 'MySQL várakozási sor túl magas, önvédelmi restart indul.', {
      queued,
      threshold: MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD,
      active: telemetry.activeMysqlOperations ?? null,
      rejected,
      // Our own app-level slot count vs. the mysql2 pool's *real* connection counts - if these
      // ever diverge a lot (e.g. active/queued pinned at the limit while poolStats.allConnections
      // is far below MYSQL_CONNECTION_LIMIT), that proves the pool itself has shrunk rather than
      // genuine concurrent demand, which points back at connection handling, not capacity.
      poolStats: info.poolStats ?? null,
      // This whole in-memory timeline resets on the very next restart - persisting it into the
      // issue itself (history.issues survives restarts) is the only way to still have it to
      // look at afterward, instead of it vanishing the instant this crash's own restart happens.
      recentMysqlEvents: telemetry.recentMysqlEvents ?? [],
      mysqlPoolRecreations: telemetry.mysqlPoolRecreations ?? 0,
      connectionsDestroyedOnTimeout: telemetry.connectionsDestroyedOnTimeout ?? 0,
      forciblyExpiredOperations: telemetry.forciblyExpiredOperations ?? 0,
    });
    requestProcessRestart(`mysql queue tul magas (${queued}/${MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD})`);
    return;
  }

  if (rejectedDelta >= MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD) {
    runtimeState?.noteIssue('error', 'mysql_rejected_pressure_restart', 'Túl sok MySQL queue elutasítás egy watchdog ablakban, önvédelmi restart indul.', {
      rejectedDelta,
      threshold: MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD,
      rejectedTotal: rejected,
      queued,
      active: telemetry.activeMysqlOperations ?? null,
      poolStats: info.poolStats ?? null,
      recentMysqlEvents: telemetry.recentMysqlEvents ?? [],
      mysqlPoolRecreations: telemetry.mysqlPoolRecreations ?? 0,
      connectionsDestroyedOnTimeout: telemetry.connectionsDestroyedOnTimeout ?? 0,
      forciblyExpiredOperations: telemetry.forciblyExpiredOperations ?? 0,
    });
    requestProcessRestart(`mysql queue elutasitas tul sok (${rejectedDelta}/${MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD})`);
  }
}

function stopRuntimeWatchdog() {
  if (!watchdogTimer) {
    return;
  }
  clearInterval(watchdogTimer);
  watchdogTimer = null;
}

function startRuntimeWatchdog(clientInstance) {
  if (!WATCHDOG_ENABLED || watchdogTimer) {
    return;
  }

  const markDisconnected = () => {
    if (!clientInstance.readyTimestamp) {
      return;
    }
    if (!watchdogDisconnectedSince) {
      watchdogDisconnectedSince = Date.now();
    }
  };

  const markConnected = () => {
    watchdogDisconnectedSince = null;
    watchdogDisconnectWarnedAt = 0;
  };

  clientInstance.on(Events.ShardReady, markConnected);
  clientInstance.on(Events.ShardResume, markConnected);
  clientInstance.on(Events.ShardReconnecting, markDisconnected);
  clientInstance.on(Events.ShardDisconnect, markDisconnected);
  clientInstance.on(Events.Invalidated, () => {
    requestProcessRestart('Gateway session invalidated');
  });

  watchdogExpectedAt = Date.now() + WATCHDOG_INTERVAL_MS;
  watchdogLagStrikes = 0;
  watchdogTimer = setInterval(() => {
    const now = Date.now();
    const lagMs = Math.max(0, now - watchdogExpectedAt);
    watchdogExpectedAt = now + WATCHDOG_INTERVAL_MS;

    if (lagMs > WATCHDOG_MAX_EVENT_LOOP_LAG_MS) {
      watchdogLagStrikes += 1;
      console.warn(`Watchdog: event loop lag ${lagMs}ms (${watchdogLagStrikes}/${WATCHDOG_MAX_EVENT_LOOP_STRIKES})`);
      runtimeState?.noteIssue('warn', 'watchdog_event_loop_lag', `Watchdog event loop lag ${lagMs}ms (${watchdogLagStrikes}/${WATCHDOG_MAX_EVENT_LOOP_STRIKES})`, {
        lagMs,
        strikes: watchdogLagStrikes,
        maxStrikes: WATCHDOG_MAX_EVENT_LOOP_STRIKES,
      });
    } else {
      watchdogLagStrikes = 0;
    }

    if (watchdogLagStrikes >= WATCHDOG_MAX_EVENT_LOOP_STRIKES) {
      requestProcessRestart(`event loop lag tul magas (${lagMs}ms)`);
      return;
    }

    if (clientInstance.ws.status === Status.Ready) {
      watchdogDisconnectedSince = null;
    } else {
      markDisconnected();
    }

    if (watchdogDisconnectedSince && (now - watchdogDisconnectedSince) > WATCHDOG_MAX_DISCONNECTED_MS) {
      const disconnectedMs = now - watchdogDisconnectedSince;
      if (WATCHDOG_RESTART_ON_DISCONNECT) {
        requestProcessRestart(`gateway disconnected ${disconnectedMs}ms`);
      } else if ((now - watchdogDisconnectWarnedAt) >= Math.max(60_000, WATCHDOG_INTERVAL_MS)) {
        watchdogDisconnectWarnedAt = now;
        console.warn(`Watchdog: gateway disconnected ${disconnectedMs}ms, auto restart tiltva.`);
        runtimeState?.noteIssue('warn', 'watchdog_gateway_disconnect', `Watchdog gateway disconnected ${disconnectedMs}ms`, {
          disconnectedMs,
          autoRestart: false,
        });
      }
      return;
    }

    if (WATCHDOG_MAX_RSS_MB > 0) {
      const snapshot = getMemoryUsageSnapshot();
      if (snapshot) {
        if (
          WATCHDOG_MEMORY_WARN_MB > 0
          && snapshot.rssMb >= WATCHDOG_MEMORY_WARN_MB
          && (now - lastMemoryWarningAt) >= WATCHDOG_MEMORY_WARN_COOLDOWN_MS
        ) {
          lastMemoryWarningAt = now;
          console.warn(`Watchdog: memoria magas (${formatMemoryUsageSnapshot(snapshot)}, warn ${WATCHDOG_MEMORY_WARN_MB}MB, restart ${WATCHDOG_MAX_RSS_MB}MB)`);
          runtimeState?.noteIssue('warn', 'watchdog_memory_high', `Watchdog memoria magas: ${formatMemoryUsageSnapshot(snapshot)}`, {
            snapshot,
            warnMb: WATCHDOG_MEMORY_WARN_MB,
            restartMb: WATCHDOG_MAX_RSS_MB,
          });
        }
        if (snapshot.rssMb > WATCHDOG_MAX_RSS_MB) {
          requestProcessRestart(`rss memoria tul magas (${snapshot.rssMb}MB > ${WATCHDOG_MAX_RSS_MB}MB)`);
        }
      }
    }

    checkMysqlForcedExpiries();
    checkMysqlQueuePressure();
  }, WATCHDOG_INTERVAL_MS);

  if (typeof watchdogTimer.unref === 'function') {
    watchdogTimer.unref();
  }
}

function shouldRateLimitInteraction(interaction) {
  if (!INTERACTION_RATE_LIMIT_ENABLED) {
    return false;
  }
  if (!interaction?.user?.id) {
    return false;
  }
  if (interaction.isAutocomplete?.()) {
    return false;
  }

  const isAdmin = Boolean(
    interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    || interaction?.member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || memberHasAnyRole(interaction?.member, ADMIN_ROLE_IDS),
  );
  if (isAdmin) {
    return false;
  }

  const windowMs = Number.isFinite(INTERACTION_RATE_LIMIT_WINDOW_MS)
    ? Math.max(1000, INTERACTION_RATE_LIMIT_WINDOW_MS)
    : 10000;
  const maxCount = Number.isFinite(INTERACTION_RATE_LIMIT_MAX)
    ? Math.max(1, INTERACTION_RATE_LIMIT_MAX)
    : 8;

  const now = Date.now();
  const bucket = interactionRateBuckets.get(interaction.user.id) ?? { count: 0, windowStart: now };
  if (now - bucket.windowStart > windowMs) {
    bucket.count = 0;
    bucket.windowStart = now;
  }
  bucket.count += 1;
  interactionRateBuckets.set(interaction.user.id, bucket);

  return bucket.count > maxCount;
}

function getCommandRateLimitMs(commandName, command) {
  const normalized = typeof commandName === 'string' ? commandName.trim().toLowerCase() : '';
  const overrideFromCommand = Number.isFinite(command?.rateLimitMs) ? command.rateLimitMs : null;
  if (overrideFromCommand !== null) {
    return Math.max(0, overrideFromCommand);
  }
  if (normalized && COMMAND_RATE_LIMIT_OVERRIDES.has(normalized)) {
    return Math.max(0, COMMAND_RATE_LIMIT_OVERRIDES.get(normalized));
  }
  return Number.isFinite(COMMAND_RATE_LIMIT_DEFAULT_MS)
    ? Math.max(0, COMMAND_RATE_LIMIT_DEFAULT_MS)
    : 0;
}

function sweepCommandRateLimits(now = Date.now()) {
  if (COMMAND_RATE_LIMIT_SWEEP_MS <= 0) {
    return;
  }
  if (now - commandRateLimitLastSweep < COMMAND_RATE_LIMIT_SWEEP_MS) {
    return;
  }
  commandRateLimitLastSweep = now;
  for (const [key, lastUsed] of commandRateLimitState.entries()) {
    if (now - lastUsed > COMMAND_RATE_LIMIT_MAX_AGE_MS) {
      commandRateLimitState.delete(key);
    }
  }
}

function getCommandRateLimitRemaining(interaction, commandName, command) {
  if (!COMMAND_RATE_LIMIT_ENABLED) {
    return 0;
  }
  if (!interaction?.user?.id) {
    return 0;
  }

  const isAdmin = Boolean(
    interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    || interaction?.member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || memberHasAnyRole(interaction?.member, ADMIN_ROLE_IDS),
  );
  if (isAdmin) {
    return 0;
  }

  const cooldownMs = getCommandRateLimitMs(commandName, command);
  if (cooldownMs <= 0) {
    return 0;
  }

  const now = Date.now();
  sweepCommandRateLimits(now);
  const guildPart = interaction.guildId ?? 'dm';
  const normalizedCommand = typeof commandName === 'string' ? commandName.trim().toLowerCase() : 'unknown';
  const key = `${interaction.user.id}:${guildPart}:${normalizedCommand}`;
  const lastUsed = commandRateLimitState.get(key) ?? 0;
  const elapsed = now - lastUsed;
  if (elapsed < cooldownMs) {
    return cooldownMs - elapsed;
  }
  commandRateLimitState.set(key, now);
  return 0;
}

function getCommandExecutionTimeoutMs(command, interaction = null) {
  // Egy parancs (pl. az /admin egy hosszú előnézete) az adott interakcióhoz saját időkorlátot adhat.
  const resolved = typeof command?.resolveTimeoutMs === 'function' ? command.resolveTimeoutMs(interaction) : null;
  const override = Number.isFinite(resolved)
    ? Math.floor(resolved)
    : (Number.isFinite(command?.timeoutMs) ? Math.floor(command.timeoutMs) : null);
  if (override !== null) {
    return Math.max(5000, override);
  }
  return COMMAND_EXECUTION_TIMEOUT_MS;
}

// A várhatóan hosszú (deferelt) parancsok ne számítsanak "lassúnak": se konzolsor, se önvédelmi restart.
function getSlowCommandWarnMs(command, interaction = null) {
  const resolved = typeof command?.resolveSlowWarnMs === 'function' ? command.resolveSlowWarnMs(interaction) : null;
  return Number.isFinite(resolved) ? Math.max(SLOW_COMMAND_WARN_MS, resolved) : SLOW_COMMAND_WARN_MS;
}

const COMMAND_INTERACTION_CONTROL = Symbol('commandInteractionControl');

function createEditReplyPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }

  const editPayload = { ...payload };
  delete editPayload.flags;
  delete editPayload.ephemeral;
  return editPayload;
}

function hasExplicitInteractionVisibility(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return Object.prototype.hasOwnProperty.call(payload, 'flags')
    || Object.prototype.hasOwnProperty.call(payload, 'ephemeral');
}

function wantsEphemeralResponse(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return payload.flags === MessageFlags.Ephemeral || payload.ephemeral === true;
}

function targetIsEphemeralReply(interaction) {
  return interaction?.ephemeral === true;
}

function getEmbedText(embed) {
  const data = embed?.data && typeof embed.data === 'object' ? embed.data : embed;
  if (!data || typeof data !== 'object') {
    return '';
  }

  const parts = [
    data.title,
    data.description,
    data.footer?.text,
    ...(Array.isArray(data.fields)
      ? data.fields.flatMap((field) => [field?.name, field?.value])
      : []),
  ];

  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .join('\n');
}

function getInteractionPayloadText(payload) {
  if (typeof payload === 'string') {
    return payload;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return '';
  }

  const parts = [];
  if (typeof payload.content === 'string') {
    parts.push(payload.content);
  }
  if (Array.isArray(payload.embeds)) {
    for (const embed of payload.embeds) {
      const text = getEmbedText(embed);
      if (text) {
        parts.push(text);
      }
    }
  }

  return parts.join('\n');
}

function shouldForcePrivateInteractionPayload(payload) {
  const text = getInteractionPayloadText(payload).trim();
  if (!text) {
    return false;
  }

  return [
    /\bhiba\b/iu,
    /\bhib[aá]s\b/iu,
    /nem siker[uü]lt/iu,
    /t[uú]l sok[aá]ig/iu,
    /id[oő]t[uú]ll[eé]p/iu,
    /\btimeout\b/iu,
    /pr[oó]b[aá]ld(?: meg)?(?: [uú]jra| k[eé]s[oő]bb| kicsit k[eé]s[oő]bb)/iu,
    /[eé]rv[eé]nytelen/iu,
    /nincs (?:ilyen|enged[eé]lyezett|[eé]rv[eé]nyes|akt[ií]v|el[eé]rhet[oő])/iu,
    /nincs .*inicializ[aá]lva/iu,
    /nem tal[aá]lhat[oó]|nem tal[aá]ltam/iu,
    /csak .*haszn[aá]lhatod/iu,
    /m[aá]r .*folyamatban/iu,
    /v[aá]rd meg,? am[ií]g/iu,
    /nem el[eé]g magas/iu,
  ].some((pattern) => pattern.test(text));
}

function isLikelyPublicInteractionPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return (Array.isArray(payload.embeds) && payload.embeds.length > 0)
    || (Array.isArray(payload.files) && payload.files.length > 0)
    || (Array.isArray(payload.components) && payload.components.length > 0)
    || (Array.isArray(payload.attachments) && payload.attachments.length > 0)
    || payload.poll != null;
}

function shouldDefaultToPrivateInteractionPayload(payload) {
  if (shouldForcePrivateInteractionPayload(payload)) {
    return true;
  }

  if (hasExplicitInteractionVisibility(payload)) {
    return false;
  }

  return !isLikelyPublicInteractionPayload(payload);
}

function createPrivateInteractionPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      content: typeof payload === 'string' ? payload : String(payload ?? ''),
      flags: MessageFlags.Ephemeral,
    };
  }

  if (wantsEphemeralResponse(payload)) {
    return payload;
  }

  const privatePayload = {
    ...payload,
    flags: MessageFlags.Ephemeral,
  };
  delete privatePayload.ephemeral;
  return privatePayload;
}

function shouldUseAutomaticPrivateReplyTransport(interaction, command) {
  if (command?.disableAutoPrivateReplyTransport === true) {
    return false;
  }

  if (command?.enableAutoPrivateReplyTransport !== true) {
    return false;
  }

  const commandName = typeof interaction?.commandName === 'string'
    ? interaction.commandName.trim().toLowerCase()
    : '';

  if (!interaction?.isChatInputCommand?.() || !interaction?.inGuild?.() || !commandName) {
    return false;
  }

  return commandName !== 'admin';
}

function shouldUsePrivateErrorTransport(interaction, command) {
  if (command?.disablePrivateErrorTransport === true) {
    return false;
  }
  return Boolean(interaction?.isChatInputCommand?.() && interaction?.inGuild?.());
}

function wrapCommandInteraction(interaction, command) {
  const useAutoPrivateReplyTransport = shouldUseAutomaticPrivateReplyTransport(interaction, command);
  const usePrivateErrorTransport = shouldUsePrivateErrorTransport(interaction, command);

  if (!useAutoPrivateReplyTransport && !usePrivateErrorTransport) {
    return interaction;
  }

  const state = {
    autoPrivateOriginalReply: false,
    privateOriginalDeleted: false,
    publicOriginalReplyTouched: false,
    publicReplyMessage: null,
    suppressFurtherReplies: false,
  };

  const ensurePrivateOriginalDeleted = async () => {
    if (!state.autoPrivateOriginalReply || state.privateOriginalDeleted) {
      return;
    }

    await interaction.deleteReply().catch(() => {});
    state.privateOriginalDeleted = true;
  };

  const methodCache = new Map();

  const routePayloadAsPrivateNotice = async (payload) => {
    const privatePayload = createPrivateInteractionPayload(payload);

    if (targetIsEphemeralReply(interaction)) {
      return interaction.editReply(createEditReplyPayload(privatePayload));
    }

    if (interaction.deferred && !state.publicOriginalReplyTouched) {
      await interaction.deleteReply().catch(() => {});
      state.privateOriginalDeleted = true;
      return interaction.followUp(privatePayload);
    }

    if (interaction.deferred || interaction.replied) {
      return interaction.followUp(privatePayload);
    }

    state.autoPrivateOriginalReply = true;
    state.privateOriginalDeleted = false;
    return interaction.reply(privatePayload);
  };

  return new Proxy(interaction, {
    get(target, prop) {
      if (prop === COMMAND_INTERACTION_CONTROL) {
        return {
          suppressReplies: () => {
            state.suppressFurtherReplies = true;
          },
        };
      }

      if (prop === 'reply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (useAutoPrivateReplyTransport && !state.autoPrivateOriginalReply && shouldDefaultToPrivateInteractionPayload(payload)) {
              state.autoPrivateOriginalReply = true;
              state.privateOriginalDeleted = false;
              return target.reply(createPrivateInteractionPayload(payload));
            }

            return target.reply(payload);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'deferReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (options) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (state.autoPrivateOriginalReply || hasExplicitInteractionVisibility(options)) {
              if (wantsEphemeralResponse(options)) {
                state.autoPrivateOriginalReply = true;
                state.privateOriginalDeleted = false;
              }
              return target.deferReply(options);
            }

            if (!useAutoPrivateReplyTransport) {
              return target.deferReply(options);
            }

            state.autoPrivateOriginalReply = true;
            state.privateOriginalDeleted = false;
            const nextOptions = options && typeof options === 'object' && !Array.isArray(options)
              ? { ...options, flags: MessageFlags.Ephemeral }
              : { flags: MessageFlags.Ephemeral };
            return target.deferReply(nextOptions);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'editReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (!state.autoPrivateOriginalReply) {
              const result = await target.editReply(createEditReplyPayload(payload));
              state.publicOriginalReplyTouched = true;
              return result;
            }

            const routePrivately = wantsEphemeralResponse(payload)
              || shouldForcePrivateInteractionPayload(payload)
              || shouldDefaultToPrivateInteractionPayload(payload);

            if (routePrivately) {
              if (!state.privateOriginalDeleted) {
                return target.editReply(createEditReplyPayload(payload));
              }

              return target.followUp(createPrivateInteractionPayload(payload));
            }

            const publicPayload = createEditReplyPayload(payload);
            if (state.publicReplyMessage) {
              return state.publicReplyMessage.edit(publicPayload);
            }

            await ensurePrivateOriginalDeleted();
            const sentMessage = await target.followUp(publicPayload);
            state.publicReplyMessage = sentMessage ?? null;
            return sentMessage;
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'followUp') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (!state.autoPrivateOriginalReply) {
              return target.followUp(payload);
            }

            const routePrivately = wantsEphemeralResponse(payload)
              || shouldForcePrivateInteractionPayload(payload)
              || shouldDefaultToPrivateInteractionPayload(payload);

            if (routePrivately) {
              return target.followUp(createPrivateInteractionPayload(payload));
            }

            await ensurePrivateOriginalDeleted();
            const sentMessage = await target.followUp(createEditReplyPayload(payload));
            if (!state.publicReplyMessage && sentMessage) {
              state.publicReplyMessage = sentMessage;
            }
            return sentMessage;
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'fetchReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (...args) => {
            if (args.length === 0 && state.publicReplyMessage) {
              return state.publicReplyMessage;
            }

            return target.fetchReply(...args);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'deleteReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (...args) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (args.length === 0 && state.publicReplyMessage) {
              const replyMessage = state.publicReplyMessage;
              state.publicReplyMessage = null;
              return replyMessage.delete();
            }

            if (args.length === 0) {
              state.privateOriginalDeleted = true;
            }

            return target.deleteReply(...args);
          });
        }

        return methodCache.get(prop);
      }

      const value = target[prop];
      if (typeof value === 'function') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, value.bind(target));
        }
        return methodCache.get(prop);
      }

      return value;
    },
  });
}

async function sendInteractionPayload(interaction, payload) {
  if (!interaction?.isRepliable?.()) {
    return;
  }

  const wantsEphemeral = wantsEphemeralResponse(payload);
  const initialReplyIsEphemeral = interaction.ephemeral === true;

  if (interaction.deferred) {
    if (wantsEphemeral && !initialReplyIsEphemeral) {
      await interaction.deleteReply().catch(() => {});
      await interaction.followUp(payload).catch(() => {});
      return;
    }

    await interaction.editReply(createEditReplyPayload(payload))
      .catch(() => interaction.followUp(payload).catch(() => {}));
    return;
  }

  if (interaction.replied) {
    await interaction.followUp(payload).catch(() => {});
    return;
  }

  await interaction.reply(payload).catch(() => {});
}

function getConcurrentCommandExecutionKey(interaction, commandName, command) {
  if (!command?.preventConcurrentUsage || !interaction?.user?.id) {
    return null;
  }

  const scope = typeof command.concurrentScope === 'string'
    ? command.concurrentScope.trim().toLowerCase()
    : 'user';
  const normalizedCommand = typeof commandName === 'string' && commandName.trim()
    ? commandName.trim().toLowerCase()
    : 'unknown';

  if (scope === 'global') {
    return `global:${normalizedCommand}`;
  }

  if (scope === 'guild') {
    return `guild:${interaction.guildId ?? 'dm'}:${normalizedCommand}`;
  }

  return `user:${interaction.user.id}:${interaction.guildId ?? 'dm'}:${normalizedCommand}`;
}

function releaseActiveCommandExecution(key, token) {
  if (!key) {
    return;
  }

  const active = activeCommandExecutions.get(key);
  if (active?.token === token) {
    activeCommandExecutions.delete(key);
  }
}

// Leállításkor a memóriában gyűlt aktivitás-, parancsnapló- és rang-ping adatok mentése; egyik hibája sem
// akaszthatja meg a másikat vagy az utána következő adatbázis-flusht.
function flushPendingStats() {
  return Promise.allSettled([activityStats.flush(), commandUsageLog.flush(), rolePingLedger.flush()]);
}

// Leállás előtt: a még ki nem írt naplóarchívum, üzenet-pillanatkép és védelmi állapot mentése.
function flushPendingLogData() {
  return Promise.allSettled([
    raidGuard.persist(),
    nukeGuard.persist(),
    auditArchive.stop(),
    messageSnapshots.stop(),
  ]);
}

function registerProcessGuards() {
  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
    console.error(`Unhandled rejection: ${message}`);
    runtimeState?.noteIssue('error', 'unhandled_rejection', `Unhandled rejection: ${message}`, {
      message,
    }, {
      counterKey: 'unhandledRejections',
    });
    void statusNotifier?.sendUnhandledRejectionNotice({
      message: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack ?? null : null,
    }).catch(() => {});
  });

  process.on('uncaughtException', (error) => {
    console.error(`Uncaught exception: ${error.stack ?? error.message}`);
    runtimeState?.noteIssue('error', 'uncaught_exception', `Uncaught exception: ${error.message}`, {
      stack: error?.stack ?? null,
    }, {
      counterKey: 'uncaughtExceptions',
    });
    requestProcessRestart(`uncaughtException: ${error.message}`, { stack: error?.stack ?? null });
  });

  process.on('SIGTERM', () => {
    stopRuntimeWatchdog();
    databaseBackupService?.stop?.();
    runtimeState?.stop('SIGTERM');
    activityStats.stop();
    commandUsageLog.stop();
    websiteSync.stop();
    lfgManager.stop();
    raidGuard.stop();
    nukeGuard.stop();
    backupHealth.stop();
    // Előbb a még nem mentett védelmi állapot, napló- és aktivitás-adatok, utána az adatbázis-flush.
    void flushPendingLogData().then(() => flushPendingStats()).then(() => flushDatabase()).catch((error) => {
      console.error(`Adatbázis flush sikertelen SIGTERM alatt: ${error.message}`);
    });
  });

  process.on('SIGINT', () => {
    stopRuntimeWatchdog();
    databaseBackupService?.stop?.();
    runtimeState?.stop('SIGINT');
    activityStats.stop();
    commandUsageLog.stop();
    websiteSync.stop();
    lfgManager.stop();
    raidGuard.stop();
    nukeGuard.stop();
    backupHealth.stop();
    void flushPendingLogData().then(() => flushPendingStats()).then(() => flushDatabase()).catch((error) => {
      console.error(`Adatbázis flush sikertelen SIGINT alatt: ${error.message}`);
    });
  });

  process.on('beforeExit', () => {
    databaseBackupService?.stop?.();
    runtimeState?.stop('beforeExit');
    void flushDatabase().catch((error) => {
      console.error(`Adatbázis flush sikertelen kilépés előtt: ${error.message}`);
    });
  });
}

function parseChannelMultipliers(rawValue) {
  if (!rawValue) {
    return new Map();
  }

  try {
    const parsed = JSON.parse(rawValue);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('JSON must be an object');
    }

    return new Map(
      Object.entries(parsed)
        .map(([key, value]) => [key, Number(value)])
        .filter(([, value]) => Number.isFinite(value)),
    );
  } catch (error) {
    console.warn(`Nem sikerült értelmezni a TEXT_CHANNEL_MULTIPLIERS értéket: ${error.message}`);
    return new Map();
  }
}

function parseLogCategoryChannels(rawValue) {
  if (!rawValue) {
    return new Map();
  }

  try {
    const parsed = JSON.parse(rawValue);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('JSON must be an object');
    }

    const entries = Object.entries(parsed)
      .map(([category, ids]) => {
        const normalizedCategory = typeof category === 'string' ? category.trim().toLowerCase() : '';
        if (!normalizedCategory) {
          return null;
        }

        const idList = (Array.isArray(ids) ? ids : [ids])
          .map((value) => parseSnowflake(typeof value === 'string' ? value : String(value)))
          .filter(Boolean);
        if (idList.length === 0) {
          return null;
        }
        return [normalizedCategory, [...new Set(idList)]];
      })
      .filter(Boolean);

    return new Map(entries);
  } catch (error) {
    console.warn(`Nem sikerült értelmezni a LOG_CATEGORY_CHANNELS értéket: ${error.message}`);
    return new Map();
  }
}

function parseKeywordList(rawValue) {
  if (!rawValue) {
    return [];
  }

  return rawValue
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function parseCommandNameList(rawValue) {
  if (!rawValue) {
    return [];
  }

  const items = rawValue
    .split(',')
    .map((value) => value.trim().replace(/^\//, '').toLowerCase())
    .filter(Boolean);

  return [...new Set(items)];
}

function hasLoneSurrogate(input) {
  if (typeof input !== 'string') {
    return false;
  }
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function collectStringOptions(options) {
  if (!Array.isArray(options) || options.length === 0) {
    return [];
  }
  const results = [];
  for (const option of options) {
    if (option?.type === ApplicationCommandOptionType.String && typeof option.value === 'string') {
      results.push({ name: option.name ?? 'opció', value: option.value });
    }
    if (Array.isArray(option?.options) && option.options.length > 0) {
      results.push(...collectStringOptions(option.options));
    }
  }
  return results;
}

const COMMAND_INPUT_RGI_EMOJI_REGEX = (() => {
  try {
    return new RegExp('\\p{RGI_Emoji}', 'v');
  } catch {
    return null;
  }
})();
const COMMAND_INPUT_EMOJI_PRESENTATION_FALLBACK_REGEX = /\p{Emoji_Presentation}/u;
const COMMAND_INPUT_EMOJI_SEQUENCE_FALLBACK_REGEX = /[#*0-9]\uFE0F?\u20E3|[\u{1F1E6}-\u{1F1FF}]{2}|(?:[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u21AA\u231A-\u231B\u2328\u23CF\u23E9-\u23FA\u24C2\u25AA-\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u27BF])\uFE0F/u;

function containsBlockedEmoji(input) {
  if (typeof input !== 'string' || !input) {
    return false;
  }
  if (COMMAND_INPUT_RGI_EMOJI_REGEX) {
    return COMMAND_INPUT_RGI_EMOJI_REGEX.test(input);
  }
  return COMMAND_INPUT_EMOJI_PRESENTATION_FALLBACK_REGEX.test(input)
    || COMMAND_INPUT_EMOJI_SEQUENCE_FALLBACK_REGEX.test(input);
}

function validateCommandInput(interaction) {
  if (!COMMAND_INPUT_FILTER_ENABLED) {
    return null;
  }

  const options = collectStringOptions(interaction?.options?.data ?? []);
  if (options.length === 0) {
    return null;
  }

  const maxLen = Number.isFinite(COMMAND_INPUT_MAX_LEN) ? Math.max(1, COMMAND_INPUT_MAX_LEN) : 600;
  const maxMarks = Number.isFinite(COMMAND_INPUT_MAX_MARKS) ? Math.max(0, COMMAND_INPUT_MAX_MARKS) : 32;
  const blockEmoji = COMMAND_INPUT_BLOCK_EMOJI;
  const blockZeroWidth = COMMAND_INPUT_BLOCK_ZERO_WIDTH;
  const customEmojiRegex = blockEmoji ? /<a?:[\w]{2,32}:\d{17,20}>/ : null;
  const controlRegex = /[\x00-\x1F\x7F]/;
  const zeroWidthRegex = /[\u200B-\u200F\uFEFF]/;
  const markRegex = /\p{Mark}/gu;

  for (const option of options) {
    const value = option.value ?? '';
    if (value.length > maxLen) {
      return `A(z) \`${option.name}\` túl hosszú (max. ${maxLen} karakter).`;
    }
    if (hasLoneSurrogate(value)) {
      return `A(z) \`${option.name}\` érvénytelen karaktert tartalmaz.`;
    }
    if (controlRegex.test(value)) {
      return `A(z) \`${option.name}\` tiltott vezérlő karaktert tartalmaz.`;
    }
    if (blockZeroWidth && zeroWidthRegex.test(value)) {
      return `A(z) \`${option.name}\` tiltott rejtett karaktert tartalmaz.`;
    }
    if (blockEmoji && (containsBlockedEmoji(value) || customEmojiRegex?.test(value))) {
      return `A(z) \`${option.name}\` nem tartalmazhat emojit.`;
    }
    const marks = value.match(markRegex)?.length ?? 0;
    if (marks > maxMarks) {
      return `A(z) \`${option.name}\` túl sok speciális/összevont karaktert tartalmaz.`;
    }
  }

  return null;
}

function parseCommandRateLimitOverrides(rawValue) {
  if (!rawValue) {
    return new Map();
  }
  try {
    const parsed = JSON.parse(rawValue);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('JSON must be an object');
    }
    const entries = Object.entries(parsed)
      .map(([key, value]) => {
        const normalized = typeof key === 'string' ? key.trim().toLowerCase() : '';
        const parsedValue = Number.parseInt(value, 10);
        if (!normalized || !Number.isFinite(parsedValue) || parsedValue < 0) {
          return null;
        }
        return [normalized, parsedValue];
      })
      .filter(Boolean);
    return new Map(entries);
  } catch (error) {
    console.warn(`Nem sikerült értelmezni a COMMAND_RATE_LIMIT_OVERRIDES értéket: ${error.message}`);
    return new Map();
  }
}

const TEXT_CHANNEL_MULTIPLIERS = parseChannelMultipliers(process.env.TEXT_CHANNEL_MULTIPLIERS);
const VOICE_CHANNEL_MULTIPLIERS = parseChannelMultipliers(process.env.VOICE_CHANNEL_MULTIPLIERS);
const rawCreditPool = Number.parseInt(process.env.CREDIT_POOL_PER_HOUR ?? '15000', 10);
const CREDIT_POOL_PER_HOUR = Number.isFinite(rawCreditPool) && rawCreditPool > 0
  ? rawCreditPool
  : 15_000;
const rawCreditTextWeight = Number.parseFloat(process.env.CREDIT_TEXT_WEIGHT ?? '1');
const CREDIT_TEXT_WEIGHT = Number.isFinite(rawCreditTextWeight) ? rawCreditTextWeight : 1;
const rawCreditVoiceWeight = Number.parseFloat(process.env.CREDIT_VOICE_WEIGHT ?? '0.75');
const CREDIT_VOICE_WEIGHT = Number.isFinite(rawCreditVoiceWeight) ? rawCreditVoiceWeight : 0.75;
const rawCreditWeightCap = Number.parseInt(process.env.CREDIT_WEIGHT_CAP ?? '240', 10);
const CREDIT_WEIGHT_CAP = Number.isFinite(rawCreditWeightCap) && rawCreditWeightCap > 0
  ? rawCreditWeightCap
  : 240;
const rawCreditInterval = Number.parseInt(process.env.CREDIT_PAYOUT_INTERVAL_MS ?? '3600000', 10);
const CREDIT_PAYOUT_INTERVAL_MS = Number.isFinite(rawCreditInterval) && rawCreditInterval > 0
  ? Math.max(300_000, rawCreditInterval)
  : 60 * 60 * 1000;
const rawCreditInitialDelay = Number.parseInt(process.env.CREDIT_PAYOUT_INITIAL_DELAY_MS ?? '90000', 10);
const CREDIT_PAYOUT_INITIAL_DELAY_MS = Number.isFinite(rawCreditInitialDelay)
  ? Math.max(0, rawCreditInitialDelay)
  : 90_000;
const CHAT_EMOJI = '<:chat45:1461437126691262691>';
const VOICE_EMOJI = '<:mic3:1461437134119637105>';
const DEFAULT_TEMP_VOICE_LOBBY_ID = '1419250834319085629';
const DEFAULT_TEMP_VOICE_CATEGORY_ID = '1112061609620283512';
const DEFAULT_TEMP_VOICE_LOG_CHANNEL_ID = '1112156294053376081';
const DEFAULT_LOG_CHANNEL_ID = '1112156294053376081';
const DEFAULT_TICKET_LOG_CHANNEL_ID = '1427727162290475008';
const TICKET_LOG_CHANNEL_ID = parseSnowflake(process.env.TICKET_LOG_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_TICKET_LOG_CHANNEL_ID);
const DEFAULT_LEVEL_UP_CHANNEL_ID = '1393913569992638525';
const TEMP_VOICE_LOBBY_CHANNEL_ID = parseSnowflake(process.env.TEMP_VOICE_LOBBY_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_TEMP_VOICE_LOBBY_ID);
const TEMP_VOICE_CATEGORY_ID = parseSnowflake(process.env.TEMP_VOICE_CATEGORY_ID)
  ?? parseSnowflake(DEFAULT_TEMP_VOICE_CATEGORY_ID);
const TEMP_VOICE_LOG_CHANNEL_ID = parseSnowflake(process.env.TEMP_VOICE_LOG_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_TEMP_VOICE_LOG_CHANNEL_ID);
const TEMP_VOICE_JSON_MIRROR = (process.env.TEMP_VOICE_JSON_MIRROR ?? 'false').trim().toLowerCase() === 'true';
const DEFAULT_TEMP_VOICE_VIP_LOBBY_ID = '1421874440358199317';
const DEFAULT_TEMP_VOICE_VIP_CATEGORY_ID = '1402447093016166430';
const TEMP_VOICE_VIP_LOBBY_CHANNEL_ID = parseSnowflake(process.env.TEMP_VOICE_VIP_LOBBY_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_TEMP_VOICE_VIP_LOBBY_ID);
const TEMP_VOICE_VIP_CATEGORY_ID = parseSnowflake(process.env.TEMP_VOICE_VIP_CATEGORY_ID)
  ?? parseSnowflake(DEFAULT_TEMP_VOICE_VIP_CATEGORY_ID);
const TEMP_VOICE_VIP_NAME_PREFIX = (process.env.TEMP_VOICE_VIP_NAME_PREFIX ?? 'VIP').trim() || 'VIP';
const rawTempVoiceVipLimit = Number.parseInt(process.env.TEMP_VOICE_VIP_USER_LIMIT ?? '5', 10);
const TEMP_VOICE_VIP_USER_LIMIT = Number.isFinite(rawTempVoiceVipLimit)
  ? Math.max(1, Math.min(99, rawTempVoiceVipLimit))
  : 5;
const LEVEL_UP_CHANNEL_ID = parseSnowflake(process.env.LEVEL_UP_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_LEVEL_UP_CHANNEL_ID);
const LOG_CHANNEL_ID = parseSnowflake(process.env.LOG_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_LOG_CHANNEL_ID);
const BOT_STATUS_CHANNEL_ID = parseSnowflake(process.env.BOT_STATUS_CHANNEL_ID)
  ?? LOG_CHANNEL_ID;
// Off by request 2026-09-21, once the recurring MySQL restart loop was confirmed fixed - the
// user wants to go back to checking the Cybrancee panel console directly instead of automated
// Discord notices. StatusNotifier itself already no-ops cleanly when constructed without a
// channelId (see its `enabled` flag), so this is a single, easily-reversible switch - flip back
// to true (or just unset the var) in .env to restore startup/crash/unhandled-rejection notices,
// no code change needed either way.
const BOT_STATUS_NOTIFIER_ENABLED = (process.env.BOT_STATUS_NOTIFIER_ENABLED ?? 'false').trim().toLowerCase() === 'true';
// A naplók a LOG_CHANNEL_ID-be mennek, kivéve a be- és kilépések: a szerverre való be-/kilépés (members) és a
// hangcsatornák ki-be lépegetése az ideiglenes szobákkal együtt (voice) a #be-ki csatornába kerül
// (MEMBER_LOG_CHANNEL_ID). Más kategória csak .env-ben irányítható máshova (LOG_CATEGORY_CHANNELS,
// ADMIN_COMMAND_LOG_CHANNEL_ID); ha a célcsatorna nem elérhető, a bejegyzés a LOG_CHANNEL_ID-be kerül
// (logManager.dispatch).
const DEFAULT_MEMBER_LOG_CHANNEL_ID = '1558473769767542854';
const MEMBER_LOG_CHANNEL_ID = parseSnowflake(process.env.MEMBER_LOG_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_MEMBER_LOG_CHANNEL_ID);
const LOG_CATEGORY_CHANNELS = parseLogCategoryChannels(process.env.LOG_CATEGORY_CHANNELS);
const ADMIN_COMMAND_LOG_CHANNEL_ID = parseSnowflake(process.env.ADMIN_COMMAND_LOG_CHANNEL_ID);
const EFFECTIVE_LOG_CATEGORY_CHANNELS = new Map(LOG_CATEGORY_CHANNELS);
for (const category of ['members', 'voice']) {
  if (MEMBER_LOG_CHANNEL_ID && !EFFECTIVE_LOG_CATEGORY_CHANNELS.has(category)) {
    EFFECTIVE_LOG_CATEGORY_CHANNELS.set(category, [MEMBER_LOG_CHANNEL_ID]);
  }
}
if (ADMIN_COMMAND_LOG_CHANNEL_ID) {
  EFFECTIVE_LOG_CATEGORY_CHANNELS.set('admin', [ADMIN_COMMAND_LOG_CHANNEL_ID]);
}
const DEFAULT_MAJOR_MATCH_CHANNEL_ID = '1442116836962467921';
const rawMajorMatchLimit = Number.parseInt(process.env.MAJOR_MATCH_LIMIT ?? '20', 10);
const MAJOR_MATCH_LIMIT = Number.isFinite(rawMajorMatchLimit)
  ? Math.max(5, Math.min(30, rawMajorMatchLimit))
  : 20;
const rawMajorMatchPoll = Number.parseInt(process.env.MAJOR_MATCH_POLL_INTERVAL_MS ?? '60000', 10);
const MAJOR_MATCH_POLL_INTERVAL_MS = Number.isFinite(rawMajorMatchPoll)
  ? Math.max(30000, rawMajorMatchPoll)
  : 60000;
const MAJOR_MATCH_CHANNEL_ID = parseSnowflake(process.env.MAJOR_MATCH_CHANNEL_ID)
  ?? parseSnowflake(DEFAULT_MAJOR_MATCH_CHANNEL_ID);
const MAJOR_MATCH_KEYWORDS = parseKeywordList(process.env.MAJOR_MATCH_KEYWORDS);
const SPAM_KEYWORDS = parseKeywordList(
  process.env.SPAM_KEYWORDS
    ?? 'crypto,withdraw,deposit,rebate,airdrop,bonus,claim,usdt,btc,eth,stake,casino',
);
// Mindig tiltott címek: a Discord-meghívót elrejtő átirányítók (a meghívó-szűrőt kerülnék ki), függetlenül a SPAM_DOMAINS értékétől.
const ALWAYS_BLOCKED_DOMAINS = ['dsc.gg', 'discord.me', 'discord.link', 'invite.gg'];
const SPAM_DOMAINS = [...new Set([
  ...parseKeywordList(
    process.env.SPAM_DOMAINS
      ?? 'bit.ly,bitly.com,cutt.ly,tinyurl.com,shorturl.at,shorturl.gg,t.me,discord.gift,steamcommmunity.com,is.gd,rb.gy,ow.ly,rebrand.ly,tiny.cc,v.gd,clck.ru,s.id,t.ly,adf.ly,bit.do,x.gd,ouo.io',
  ),
  ...ALWAYS_BLOCKED_DOMAINS,
])];
const SPAM_KEYWORD_PATTERNS = SPAM_KEYWORDS.map((keyword) => new RegExp(`(?<![\\p{L}\\p{N}])${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu'));
const SPAM_ALLOW_ROLE_IDS = new Set(parseIdList(process.env.SPAM_ALLOW_ROLE_IDS));
const SPAM_ALLOW_CHANNEL_IDS = new Set(parseIdList(process.env.SPAM_ALLOW_CHANNEL_IDS));
const SPAM_BLOCK_IMAGE_ONLY = (process.env.SPAM_BLOCK_IMAGE_ONLY ?? 'false').trim().toLowerCase() === 'true';
const DISCORD_INVITE_IGNORE_GUILD_IDS = new Set([
  ...parseIdList(process.env.DISCORD_INVITE_IGNORE_GUILD_IDS),
  process.env.GUILD_ID ?? '',
].map((id) => String(id ?? '').trim()).filter(Boolean));
const rawDiscordInviteLookupCacheTtl = Number.parseInt(process.env.DISCORD_INVITE_LOOKUP_CACHE_TTL_MS ?? '600000', 10);
const DISCORD_INVITE_LOOKUP_CACHE_TTL_MS = Number.isFinite(rawDiscordInviteLookupCacheTtl)
  ? Math.max(60_000, rawDiscordInviteLookupCacheTtl)
  : 600_000;
const TEMP_VOICE_NAME_PREFIX = (process.env.TEMP_VOICE_NAME_PREFIX ?? 'Csapat').trim() || 'Csapat';
const rawTempVoiceLimit = Number.parseInt(process.env.TEMP_VOICE_USER_LIMIT ?? '2', 10);
const TEMP_VOICE_USER_LIMIT = Number.isFinite(rawTempVoiceLimit)
  ? Math.max(1, Math.min(99, rawTempVoiceLimit))
  : 2;
const rawTempVoiceCooldown = Number.parseInt(process.env.TEMP_VOICE_COOLDOWN_MS ?? '0', 10);
const TEMP_VOICE_COOLDOWN_MS = Number.isFinite(rawTempVoiceCooldown)
  ? Math.max(0, rawTempVoiceCooldown)
  : 0;
const rawTempVoiceLobbyTimeout = Number.parseInt(process.env.TEMP_VOICE_LOBBY_TIMEOUT_MS ?? '5000', 10);
const TEMP_VOICE_LOBBY_TIMEOUT_MS = Number.isFinite(rawTempVoiceLobbyTimeout)
  ? Math.max(0, rawTempVoiceLobbyTimeout)
  : 5000;
const rawTempVoiceChannelFetchTtl = Number.parseInt(process.env.TEMP_VOICE_CHANNEL_FETCH_TTL_MS ?? '300000', 10);
const TEMP_VOICE_CHANNEL_FETCH_TTL_MS = Number.isFinite(rawTempVoiceChannelFetchTtl)
  ? Math.max(0, rawTempVoiceChannelFetchTtl)
  : 300000;
const rawTempVoiceEmptyCleanupDelay = Number.parseInt(process.env.TEMP_VOICE_EMPTY_CLEANUP_DELAY_MS ?? '800', 10);
const TEMP_VOICE_EMPTY_CLEANUP_DELAY_MS = Number.isFinite(rawTempVoiceEmptyCleanupDelay)
  ? Math.max(250, rawTempVoiceEmptyCleanupDelay)
  : 800;
const TEMP_VOICE_CONFIG_PATH = path.join(__dirname, '..', 'data', 'tempVoiceConfigs.json');
const TEMP_VOICE_FIXED_CONFIG_PATH = path.join(__dirname, '..', 'data', 'tempVoiceConfigs.fixed.json');
const TEMP_VOICE_OWNER_PREFS_PATH = path.join(__dirname, '..', 'data', 'tempVoiceOwnerPrefs.json');
const SUPPORT_ROLE_IDS = parseIdList(process.env.TICKET_SUPPORT_ROLE_ID);
const rawMaxOpenTickets = process.env.TICKET_MAX_OPEN;
const parsedMaxOpenTickets = rawMaxOpenTickets
  ? Number.parseInt(rawMaxOpenTickets, 10)
  : Number.POSITIVE_INFINITY;
const resolvedMaxOpenTickets = Number.isFinite(parsedMaxOpenTickets) && parsedMaxOpenTickets > 0
  ? parsedMaxOpenTickets
  : Number.POSITIVE_INFINITY;
const CRATE_CONFIG_PATH = (() => {
  const raw = process.env.CRATE_CONFIG_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'crates.json');
})();
const rawRestMonitorSummaryInterval = Number.parseInt(process.env.REST_MONITOR_SUMMARY_INTERVAL_MS ?? '300000', 10);
const REST_MONITOR_SUMMARY_INTERVAL_MS = Number.isFinite(rawRestMonitorSummaryInterval)
  ? Math.max(30000, rawRestMonitorSummaryInterval)
  : 300000;
const rawRestMonitorTopRoutes = Number.parseInt(process.env.REST_MONITOR_TOP_ROUTES ?? '5', 10);
const REST_MONITOR_TOP_ROUTES = Number.isFinite(rawRestMonitorTopRoutes)
  ? Math.max(1, Math.min(20, rawRestMonitorTopRoutes))
  : 5;
const REST_MONITOR_WRITE_FILE = (process.env.REST_MONITOR_WRITE_FILE ?? 'true').trim().toLowerCase() !== 'false';
const REST_MONITOR_CONSOLE_LOGS = (process.env.REST_MONITOR_CONSOLE_LOGS ?? 'true').trim().toLowerCase() !== 'false';
const REST_MONITOR_CONSOLE_RATE_LIMIT = (process.env.REST_MONITOR_CONSOLE_RATE_LIMIT ?? 'false').trim().toLowerCase() !== 'false';
const REST_MONITOR_CONSOLE_SUMMARY = (process.env.REST_MONITOR_CONSOLE_SUMMARY ?? 'false').trim().toLowerCase() !== 'false';
const REST_MONITOR_CONSOLE_INVALID_WARNING = (process.env.REST_MONITOR_CONSOLE_INVALID_WARNING ?? 'true').trim().toLowerCase() !== 'false';
const REST_MONITOR_LOG_PATH = (() => {
  const raw = process.env.REST_MONITOR_LOG_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'restMonitor.log');
})();
const rawRestMonitorMaxSizeMb = Number.parseInt(process.env.REST_MONITOR_MAX_SIZE_MB ?? '5', 10);
const REST_MONITOR_MAX_SIZE_BYTES = Number.isFinite(rawRestMonitorMaxSizeMb)
  ? Math.max(1, rawRestMonitorMaxSizeMb) * 1024 * 1024
  : 5 * 1024 * 1024;
const rawRestMonitorMaxBackups = Number.parseInt(process.env.REST_MONITOR_MAX_BACKUPS ?? '3', 10);
const REST_MONITOR_MAX_BACKUPS = Number.isFinite(rawRestMonitorMaxBackups)
  ? Math.max(1, Math.min(10, rawRestMonitorMaxBackups))
  : 3;
// Mindig BE van kapcsolva; csak a kifejezett DATABASE_BACKUP_DISABLED=true kapcsolja ki (a régi DATABASE_BACKUP_ENABLED-et nem olvassuk).
const DATABASE_BACKUP_ENABLED = DatabaseBackupService.isBackupEnabledFromEnv(process.env);
if (/^(false|0|off|no|nem)$/i.test(String(process.env.DATABASE_BACKUP_ENABLED ?? '').trim())) {
  console.warn('A DATABASE_BACKUP_ENABLED beállítás már nem használt, az adatbázis-mentés be van kapcsolva. Kikapcsolni csak a DATABASE_BACKUP_DISABLED=true tudja.');
}
const rawDatabaseBackupIntervalMs = Number.parseInt(process.env.DATABASE_BACKUP_INTERVAL_MS ?? '21600000', 10);
const DATABASE_BACKUP_INTERVAL_MS = Number.isFinite(rawDatabaseBackupIntervalMs)
  ? Math.max(15 * 60 * 1000, rawDatabaseBackupIntervalMs)
  : 21_600_000;
const rawDatabaseBackupRetention = Number.parseInt(process.env.DATABASE_BACKUP_RETENTION ?? '12', 10);
const DATABASE_BACKUP_RETENTION = Number.isFinite(rawDatabaseBackupRetention)
  ? Math.max(1, Math.min(100, rawDatabaseBackupRetention))
  : 12;
const DATABASE_BACKUP_PATH = (() => {
  const raw = process.env.DATABASE_BACKUP_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'backups', 'database');
})();
const CS2_NEWS_STATE_WRITE_FILE = (process.env.CS2_NEWS_STATE_WRITE_FILE ?? 'false').trim().toLowerCase() === 'true';
const RUNTIME_STATE_WRITE_FILE = (process.env.RUNTIME_STATE_WRITE_FILE ?? 'true').trim().toLowerCase() !== 'false';
const rawRuntimeStateInterval = Number.parseInt(process.env.RUNTIME_STATE_UPDATE_INTERVAL_MS ?? '60000', 10);
const RUNTIME_STATE_UPDATE_INTERVAL_MS = Number.isFinite(rawRuntimeStateInterval)
  ? Math.max(10_000, rawRuntimeStateInterval)
  : 60_000;
const RUNTIME_STATE_PATH = (() => {
  const raw = process.env.RUNTIME_STATE_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'runtime-state.json');
})();
const WATCHDOG_ENABLED = (process.env.WATCHDOG_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const rawWatchdogInterval = Number.parseInt(process.env.WATCHDOG_INTERVAL_MS ?? '60000', 10);
const WATCHDOG_INTERVAL_MS = Number.isFinite(rawWatchdogInterval)
  ? Math.max(10_000, rawWatchdogInterval)
  : 60_000;
const rawWatchdogMaxLag = Number.parseInt(process.env.WATCHDOG_MAX_EVENT_LOOP_LAG_MS ?? '10000', 10);
const WATCHDOG_MAX_EVENT_LOOP_LAG_MS = Number.isFinite(rawWatchdogMaxLag)
  ? Math.max(1000, rawWatchdogMaxLag)
  : 10_000;
const rawWatchdogLagStrikes = Number.parseInt(process.env.WATCHDOG_MAX_EVENT_LOOP_STRIKES ?? '3', 10);
const WATCHDOG_MAX_EVENT_LOOP_STRIKES = Number.isFinite(rawWatchdogLagStrikes)
  ? Math.max(1, rawWatchdogLagStrikes)
  : 3;
const rawWatchdogDisconnectedMax = Number.parseInt(process.env.WATCHDOG_MAX_DISCONNECTED_MS ?? '300000', 10);
const WATCHDOG_MAX_DISCONNECTED_MS = Number.isFinite(rawWatchdogDisconnectedMax)
  ? Math.max(30_000, rawWatchdogDisconnectedMax)
  : 300_000;
const WATCHDOG_RESTART_ON_DISCONNECT = (process.env.WATCHDOG_RESTART_ON_DISCONNECT ?? 'false').trim().toLowerCase() === 'true';
const rawWatchdogMaxRssMb = Number.parseInt(process.env.WATCHDOG_MAX_RSS_MB ?? '450', 10);
const WATCHDOG_MAX_RSS_MB = Number.isFinite(rawWatchdogMaxRssMb)
  ? Math.max(0, rawWatchdogMaxRssMb)
  : 450;
const rawWatchdogMemoryWarnMb = Number.parseInt(
  process.env.WATCHDOG_MEMORY_WARN_MB ?? String(Math.max(0, WATCHDOG_MAX_RSS_MB - 50)),
  10,
);
const rawSlowCommandWarnMs = Number.parseInt(process.env.SLOW_COMMAND_WARN_MS ?? '5000', 10);
const SLOW_COMMAND_WARN_MS = Number.isFinite(rawSlowCommandWarnMs)
  ? Math.max(500, rawSlowCommandWarnMs)
  : 5000;
const rawCommandExecutionTimeoutMs = Number.parseInt(process.env.COMMAND_EXECUTION_TIMEOUT_MS ?? '20000', 10);
const COMMAND_EXECUTION_TIMEOUT_MS = Number.isFinite(rawCommandExecutionTimeoutMs)
  ? Math.max(5000, rawCommandExecutionTimeoutMs)
  : 20_000;
const COMMAND_HEALTH_RESTART_ENABLED = (process.env.COMMAND_HEALTH_RESTART_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const rawCommandHealthWindowMs = Number.parseInt(process.env.COMMAND_HEALTH_WINDOW_MS ?? '300000', 10);
const COMMAND_HEALTH_WINDOW_MS = Number.isFinite(rawCommandHealthWindowMs)
  ? Math.max(30_000, rawCommandHealthWindowMs)
  : 300_000;
const rawCommandTimeoutRestartThreshold = Number.parseInt(process.env.COMMAND_TIMEOUT_RESTART_THRESHOLD ?? '3', 10);
const COMMAND_TIMEOUT_RESTART_THRESHOLD = Number.isFinite(rawCommandTimeoutRestartThreshold)
  ? Math.max(1, rawCommandTimeoutRestartThreshold)
  : 3;
const rawSlowCommandRestartThreshold = Number.parseInt(process.env.SLOW_COMMAND_RESTART_THRESHOLD ?? '8', 10);
const SLOW_COMMAND_RESTART_THRESHOLD = Number.isFinite(rawSlowCommandRestartThreshold)
  ? Math.max(1, rawSlowCommandRestartThreshold)
  : 8;
const MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE = (process.env.MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE ?? 'false').trim().toLowerCase() === 'true';
const rawMysqlWatchdogQueuedRestartThreshold = Number.parseInt(process.env.MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD ?? '20', 10);
const MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD = Number.isFinite(rawMysqlWatchdogQueuedRestartThreshold)
  ? Math.max(1, rawMysqlWatchdogQueuedRestartThreshold)
  : 20;
const rawMysqlWatchdogRejectedDeltaThreshold = Number.parseInt(process.env.MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD ?? '3', 10);
const MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD = Number.isFinite(rawMysqlWatchdogRejectedDeltaThreshold)
  ? Math.max(1, rawMysqlWatchdogRejectedDeltaThreshold)
  : 3;
// A fresh boot re-syncs voice sessions/config from scratch and can briefly saturate the
// small MySQL operation-slot pool (see database.js) while everything initializes at once.
// Without this grace period, that expected startup burst could itself trip the queue-
// pressure restart above, causing a restart loop (restart -> startup burst -> restart...).
const rawMysqlWatchdogStartupGraceMs = Number.parseInt(process.env.MYSQL_WATCHDOG_STARTUP_GRACE_MS ?? '90000', 10);
const MYSQL_WATCHDOG_STARTUP_GRACE_MS = Number.isFinite(rawMysqlWatchdogStartupGraceMs)
  ? Math.max(0, rawMysqlWatchdogStartupGraceMs)
  : 90000;
const WATCHDOG_MEMORY_WARN_MB = Number.isFinite(rawWatchdogMemoryWarnMb)
  ? Math.max(0, rawWatchdogMemoryWarnMb)
  : Math.max(0, WATCHDOG_MAX_RSS_MB - 50);
const rawWatchdogMemoryWarnCooldownMs = Number.parseInt(process.env.WATCHDOG_MEMORY_WARN_COOLDOWN_MS ?? '300000', 10);
const WATCHDOG_MEMORY_WARN_COOLDOWN_MS = Number.isFinite(rawWatchdogMemoryWarnCooldownMs)
  ? Math.max(30_000, rawWatchdogMemoryWarnCooldownMs)
  : 300_000;
const rawShardReconnectLogWindowMs = Number.parseInt(process.env.SHARD_RECONNECT_LOG_WINDOW_MS ?? '120000', 10);
const SHARD_RECONNECT_LOG_WINDOW_MS = Number.isFinite(rawShardReconnectLogWindowMs)
  ? Math.max(30_000, rawShardReconnectLogWindowMs)
  : 120_000;
const rawBenignShardReconnectLogIntervalMs = Number.parseInt(process.env.BENIGN_SHARD_RECONNECT_LOG_INTERVAL_MS ?? '21600000', 10);
const BENIGN_SHARD_RECONNECT_LOG_INTERVAL_MS = Number.isFinite(rawBenignShardReconnectLogIntervalMs)
  ? Math.max(60_000, rawBenignShardReconnectLogIntervalMs)
  : 6 * 60 * 60 * 1000;
const rawBenignShardReconnectBurstWindowMs = Number.parseInt(process.env.BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS ?? '1800000', 10);
const BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS = Number.isFinite(rawBenignShardReconnectBurstWindowMs)
  ? Math.max(60_000, rawBenignShardReconnectBurstWindowMs)
  : 30 * 60 * 1000;
const BENIGN_SHARD_RECONNECT_BURST_THRESHOLD = Math.max(2, Number.parseInt(process.env.BENIGN_SHARD_RECONNECT_BURST_THRESHOLD ?? '4', 10) || 4);
const rawTempVoiceMemoryPressureMb = Number.parseInt(process.env.TEMP_VOICE_MEMORY_PRESSURE_MB ?? '384', 10);
const TEMP_VOICE_MEMORY_PRESSURE_BYTES = Number.isFinite(rawTempVoiceMemoryPressureMb)
  ? Math.max(64, rawTempVoiceMemoryPressureMb) * 1024 * 1024
  : 384 * 1024 * 1024;
const TEMP_VOICE_RESTART_ON_MEMORY_PRESSURE = (process.env.TEMP_VOICE_RESTART_ON_MEMORY_PRESSURE ?? 'false').trim().toLowerCase() === 'true';
const LOGIN_READY_TIMEOUT_MS = 45_000;
const LOGIN_TIMEOUT_RESTART = (process.env.LOGIN_TIMEOUT_RESTART ?? 'true').trim().toLowerCase() !== 'false';
const INTERACTION_RATE_LIMIT_ENABLED = (process.env.INTERACTION_RATE_LIMIT_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const INTERACTION_RATE_LIMIT_WINDOW_MS = Number.parseInt(process.env.INTERACTION_RATE_LIMIT_WINDOW_MS ?? '10000', 10);
const INTERACTION_RATE_LIMIT_MAX = Number.parseInt(process.env.INTERACTION_RATE_LIMIT_MAX ?? '8', 10);
const COMMAND_RATE_LIMIT_ENABLED = (process.env.COMMAND_RATE_LIMIT_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const COMMAND_RATE_LIMIT_DEFAULT_MS = Number.parseInt(process.env.COMMAND_RATE_LIMIT_DEFAULT_MS ?? '3000', 10);
const COMMAND_RATE_LIMIT_OVERRIDES = parseCommandRateLimitOverrides(process.env.COMMAND_RATE_LIMIT_OVERRIDES);
const COMMAND_RATE_LIMIT_SWEEP_MS = Number.parseInt(process.env.COMMAND_RATE_LIMIT_SWEEP_MS ?? '300000', 10);
const COMMAND_RATE_LIMIT_MAX_AGE_MS = (() => {
  let max = Number.isFinite(COMMAND_RATE_LIMIT_DEFAULT_MS) ? COMMAND_RATE_LIMIT_DEFAULT_MS : 0;
  for (const value of COMMAND_RATE_LIMIT_OVERRIDES.values()) {
    if (Number.isFinite(value)) {
      max = Math.max(max, value);
    }
  }
  return Math.max(60_000, max * 3);
})();
const COMMAND_INPUT_FILTER_ENABLED = (process.env.COMMAND_INPUT_FILTER_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const COMMAND_INPUT_BLOCK_EMOJI = (process.env.COMMAND_INPUT_BLOCK_EMOJI ?? 'true').trim().toLowerCase() !== 'false';
const COMMAND_INPUT_BLOCK_ZERO_WIDTH = (process.env.COMMAND_INPUT_BLOCK_ZERO_WIDTH ?? 'true').trim().toLowerCase() !== 'false';
const COMMAND_INPUT_MAX_LEN = Number.parseInt(process.env.COMMAND_INPUT_MAX_LEN ?? '600', 10);
const COMMAND_INPUT_MAX_MARKS = Number.parseInt(process.env.COMMAND_INPUT_MAX_MARKS ?? '32', 10);

const lastMessageContent = new Map();
// A burst of rapid messages from the same user across many channels used to fire one
// independent recordMessageActivity/tryClaimTextXpCooldown/addExperience sequence PER message,
// all concurrently (handleTextMessage is fire-and-forget from the message handler) - all of
// them hitting the SAME user_stats row. MySQL serializes concurrent writers to one row at the
// row-lock level regardless of how many connections/slots we have, so a burst like this queues
// up server-side and can cascade into the 15s/30s client timeouts seen as
// "VoiceTracker tick error"/"message_xp_handler" warnings clustering together, independent of
// pool size or connection reuse settings. Routing this through one FIFO queue (same pattern as
// voiceTracker.js's queueVoiceXpTask) makes concurrent messages from any number of users process
// one at a time instead of bursting against each other.
let messageXpTaskQueue = Promise.resolve();
function queueMessageXpTask(task) {
  const next = messageXpTaskQueue.catch(() => {}).then(task);
  messageXpTaskQueue = next.catch(() => {});
  return next;
}
const suspensionTimers = new Map();
let suspensionSweepHandle = null;
let suspensionSweepRunning = false;
let watchdogTimer = null;
let watchdogExpectedAt = 0;
let watchdogLagStrikes = 0;
let watchdogDisconnectedSince = null;
let watchdogDisconnectWarnedAt = 0;
let lastMemoryWarningAt = 0;
let lastMysqlRejectedOperations = 0;
let lastMysqlForciblyExpiredOperations = 0;
let restartScheduled = false;
let loginTimeoutHandle = null;
let runtimeState = null;
let statusNotifier = null;
const shardReconnectLogState = new Map();
const shardDisconnectState = new Map();
const benignShardReconnectState = new Map();
const passiveShardReconnectState = new Map();
const gatewayDebugTrail = [];
const interactionRateBuckets = new Map(); // userId -> { count, windowStart }
const commandRateLimitState = new Map(); // key -> lastUsed
const activeCommandExecutions = new Map(); // key -> { token, commandName, startedAt, userId, guildId }
const commandHealthEvents = []; // recent slow/timeout command events for self-healing restart decisions
let commandRateLimitLastSweep = 0;
const inviteModerationLocks = new Map(); // guildId:userId -> Promise
const discordInviteLookupCache = new Map(); // inviteCode -> { guildId, expiresAt }
const INVITE_MODERATION_STATE_PREFIX = 'invite_moderation';
const RULES_CHANNEL_ID = parseSnowflake(process.env.RULES_CHANNEL_ID);
const WELCOME_TICKET_CHANNEL_ID = parseSnowflake(process.env.WELCOME_TICKET_CHANNEL_ID);
const WELCOME_ROLES_CHANNEL_ID = parseSnowflake(process.env.WELCOME_ROLES_CHANNEL_ID);
const WELCOME_EMBED_COLOR = 0xff4655;
const RAW_BOT_ACTIVITY_NAME = (process.env.BOT_ACTIVITY_NAME ?? '').trim();
const BOT_ACTIVITY_NAME = RAW_BOT_ACTIVITY_NAME.length ? RAW_BOT_ACTIVITY_NAME : null;
const REGISTER_GLOBAL_COMMANDS = String(process.env.REGISTER_GLOBAL_COMMANDS ?? '1').trim() !== '0';
const GLOBAL_COMMAND_NAMES = parseCommandNameList(process.env.GLOBAL_COMMAND_NAMES);
const RESTRICT_GUILD_ID = (process.env.RESTRICT_GUILD_ID ?? '').trim() || null;

// Config: default 7 days, overridable by env variable
const ACCOUNT_MIN_AGE_DAYS = Number.parseInt(process.env.ACCOUNT_MIN_AGE_DAYS ?? '7', 10);
const ACCOUNT_MIN_AGE_MS = ACCOUNT_MIN_AGE_DAYS * 24 * 60 * 60 * 1000;
const QUARANTINE_LOG_CHANNEL_ID = process.env.QUARANTINE_LOG_CHANNEL_ID ?? '1112156294053376081';
const rawSuspensionSweep = Number.parseInt(process.env.SUSPENSION_SWEEP_INTERVAL_MS ?? '3600000', 10);
const SUSPENSION_SWEEP_INTERVAL_MS = Number.isFinite(rawSuspensionSweep)
  ? Math.max(0, rawSuspensionSweep)
  : 60 * 60 * 1000;
const MAX_SUSPENSION_TIMER_MS = 2147483647;

for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}
for (const key of REQUIRED_ENV) {
  const raw = process.env[key];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      console.error(`Missing required environment variable: ${key}`);
      process.exit(1);
    }
    if (trimmed !== raw) {
      process.env[key] = trimmed;
    }
  }
}

registerProcessGuards();

function getTrackedRuntimeFiles() {
  return [
    ...getTrackedDatabaseEntries(),
    { label: 'temp_voice_fixed_config', filePath: TEMP_VOICE_FIXED_CONFIG_PATH },
    { label: 'rest_monitor_log', filePath: REST_MONITOR_LOG_PATH },
    { label: 'runtime_state', filePath: RUNTIME_STATE_PATH },
  ];
}

function describeShardCloseCode(code) {
  const numericCode = Number(code);
  switch (numericCode) {
    case 1000:
      return 'normal closure';
    case 1001:
      return 'endpoint going away';
    case 1006:
      return 'abnormal closure / halozati megszakadas';
    case 4000:
      return 'unknown gateway error';
    case 4001:
      return 'unknown opcode';
    case 4002:
      return 'decode error';
    case 4003:
      return 'not authenticated';
    case 4004:
      return 'authentication failed';
    case 4005:
      return 'already authenticated';
    case 4007:
      return 'invalid sequence';
    case 4008:
      return 'gateway rate limited';
    case 4009:
      return 'session timed out';
    case 4010:
      return 'invalid shard';
    case 4011:
      return 'sharding required';
    case 4012:
      return 'invalid API version';
    case 4013:
      return 'invalid intents';
    case 4014:
      return 'disallowed intents';
    case 4200:
      return 'discord altal kert reconnect / resume';
    default:
      return Number.isFinite(numericCode) ? 'ismeretlen close code' : 'n/a';
  }
}

function normalizeDisconnectReason(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return null;
  }
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

function getShardDiagnostics(shardId) {
  const shard = client?.ws?.shards?.get?.(shardId);
  const wsStatusValue = client?.ws?.status;
  return {
    shardId: shardId ?? null,
    wsStatusValue: Number.isFinite(wsStatusValue) ? wsStatusValue : null,
    wsStatusName: resolveWsStatusName(wsStatusValue),
    clientPingMs: Number.isFinite(client?.ws?.ping) ? Math.round(client.ws.ping) : null,
    shardPingMs: Number.isFinite(shard?.ping) ? Math.round(shard.ping) : null,
    shardStatus: shard?.status ?? null,
    shardDestroyed: typeof shard?.destroyed === 'boolean' ? shard.destroyed : null,
    shardSequence: Number.isFinite(shard?.sequence) ? shard.sequence : null,
    sessionId: typeof shard?.sessionId === 'string' ? shard.sessionId : null,
    uptimeSec: Math.round(process.uptime()),
    memory: getMemoryUsageSnapshot(),
    watchdogDisconnectedMs: watchdogDisconnectedSince ? Math.max(0, Date.now() - watchdogDisconnectedSince) : null,
  };
}

function describeReconnectCause(details = {}) {
  if (Number.isFinite(details.code)) {
    switch (Number(details.code)) {
      case 1000:
        return 'gateway normalisan zart, majd ujracsatlakozas indult';
      case 1001:
        return 'a gateway endpoint bezarult vagy valtas tortent';
      case 1006:
        return 'valoszinuleg halozati vagy hoszt oldali megszakadas';
      case 4007:
        return 'érvénytelen sequence, session folytatás nem volt megbízható';
      case 4008:
        return 'gateway rate limit miatt ujracsatlakozas';
      case 4009:
        return 'gateway session timeout';
      case 4200:
        return 'a Discord gateway ujracsatlakozast kert, a session folytathato';
      case 4010:
      case 4011:
      case 4012:
      case 4013:
      case 4014:
        return 'gateway konfiguracios vagy intent problema';
      default:
        return null;
    }
  }
  return null;
}

function recordGatewayDebugMessage(message) {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return;
  }
  gatewayDebugTrail.push({
    at: Date.now(),
    message: text.length > 220 ? `${text.slice(0, 217)}...` : text,
  });
  const maxEntries = 20;
  while (gatewayDebugTrail.length > maxEntries) {
    gatewayDebugTrail.shift();
  }
}

function getRecentGatewayDebugSummary() {
  const now = Date.now();
  const maxAgeMs = 90_000;
  while (gatewayDebugTrail.length && (now - gatewayDebugTrail[0].at) > maxAgeMs) {
    gatewayDebugTrail.shift();
  }
  if (!gatewayDebugTrail.length) {
    return null;
  }
  const recent = gatewayDebugTrail.slice(-3).map((entry) => entry.message);
  return recent.join(' || ');
}

function isDiscordRequestedResumeReconnect(details = {}) {
  const code = Number(details.code);
  if (Number.isFinite(code) && code === 4200) {
    return true;
  }

  const summary = String(details.gatewayDebugSummary ?? '');
  if (!summary) {
    return false;
  }

  return /Told to reconnect by Discord/i.test(summary)
    && /Recover:\s*Resume/i.test(summary);
}

function isLowSignalCurrentStateReconnect(details = {}) {
  if (details.diagnosticSource !== 'current_state_only') {
    return false;
  }

  if (Number.isFinite(Number(details.code))) {
    return false;
  }

  const summary = String(details.gatewayDebugSummary ?? '').trim();
  if (!summary) {
    return true;
  }

  if (/Told to reconnect by Discord|Destroying shard|Recover:\s*Resume|session timed out|invalid sequence|rate limit|disallowed intents|authentication failed/i.test(summary)) {
    return false;
  }

  return /Heartbeat acknowledged/i.test(summary);
}

function formatShardDiagnostics(details = {}) {
  const parts = [];
  if (details.diagnosticSource) {
    parts.push(`source=${details.diagnosticSource}`);
  }
  if (details.code != null) {
    parts.push(`code=${details.code}`);
    const codeDescription = describeShardCloseCode(details.code);
    if (codeDescription && codeDescription !== 'n/a') {
      parts.push(`close=${codeDescription}`);
    }
  }
  if (details.reason) {
    parts.push(`reason="${details.reason}"`);
  }
  if (typeof details.wasClean === 'boolean') {
    parts.push(`clean=${details.wasClean}`);
  }
  if (details.causeHint) {
    parts.push(`cause=${details.causeHint}`);
  }
  if (details.wsStatusName) {
    parts.push(`ws=${details.wsStatusName}`);
  }
  if (details.shardStatus != null) {
    parts.push(`shardStatus=${details.shardStatus}`);
  }
  if (typeof details.shardDestroyed === 'boolean') {
    parts.push(`destroyed=${details.shardDestroyed}`);
  }
  if (Number.isFinite(details.shardSequence)) {
    parts.push(`seq=${details.shardSequence}`);
  }
  if (details.sessionId) {
    parts.push(`session=${details.sessionId}`);
  }
  if (Number.isFinite(details.clientPingMs)) {
    parts.push(`ping=${details.clientPingMs}ms`);
  }
  if (Number.isFinite(details.shardPingMs)) {
    parts.push(`shardPing=${details.shardPingMs}ms`);
  }
  if (Number.isFinite(details.disconnectAgeMs)) {
    parts.push(`disconnectAge=${details.disconnectAgeMs}ms`);
  }
  if (Number.isFinite(details.watchdogDisconnectedMs)) {
    parts.push(`watchdogDisconnected=${details.watchdogDisconnectedMs}ms`);
  }
  if (Number.isFinite(details.uptimeSec)) {
    parts.push(`uptime=${details.uptimeSec}s`);
  }
  if (details.gatewayDebugSummary) {
    parts.push(`gatewayDebug="${details.gatewayDebugSummary}"`);
  }
  if (details.memory) {
    parts.push(formatMemoryUsageSnapshot(details.memory));
  }
  return parts.join(' | ');
}

function noteShardReconnect(shardId) {
  const key = String(shardId ?? 'n/a');
  const now = Date.now();
  const lastDisconnect = shardDisconnectState.get(key) ?? null;
  const currentDiagnostics = getShardDiagnostics(shardId);
  const gatewayDebugSummary = getRecentGatewayDebugSummary();
  const reconnectDetails = lastDisconnect
    ? {
      ...currentDiagnostics,
      ...lastDisconnect,
      diagnosticSource: 'last_disconnect',
      disconnectAgeMs: Number.isFinite(lastDisconnect.timestamp) ? Math.max(0, now - lastDisconnect.timestamp) : null,
      causeHint: describeReconnectCause(lastDisconnect),
      gatewayDebugSummary,
    }
    : {
      ...currentDiagnostics,
      diagnosticSource: 'current_state_only',
      causeHint: 'a gateway nem adott kulon disconnect close okot ehhez a reconnecthez',
      gatewayDebugSummary,
    };
  const isDiscordResumeReconnect = isDiscordRequestedResumeReconnect(reconnectDetails);
  const isLowSignalReconnect = isLowSignalCurrentStateReconnect(reconnectDetails);

  if (isDiscordResumeReconnect) {
    const state = benignShardReconnectState.get(key);
    if (!state || (now - state.windowStartedAt) > BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS) {
      benignShardReconnectState.set(key, {
        windowStartedAt: now,
        count: 1,
        lastLoggedAt: !state ? 0 : state.lastLoggedAt ?? 0,
        burstWarned: false,
      });
    } else {
      state.count += 1;
    }

    const activeState = benignShardReconnectState.get(key);
    const suffix = ` | ${formatShardDiagnostics({
      ...reconnectDetails,
      diagnosticSource: reconnectDetails.diagnosticSource === 'current_state_only'
        ? 'discord_requested_resume'
        : reconnectDetails.diagnosticSource,
    })}`;
    const shouldLogInfo = !activeState
      || !Number.isFinite(activeState.lastLoggedAt)
      || (now - activeState.lastLoggedAt) > BENIGN_SHARD_RECONNECT_LOG_INTERVAL_MS;

    if (activeState && activeState.count >= BENIGN_SHARD_RECONNECT_BURST_THRESHOLD && !activeState.burstWarned) {
      activeState.burstWarned = true;
      console.warn(`Discord gateway reconnect/resume gyakran ismetlodik (shard ${key}) ${activeState.count} alkalommal ${Math.round(BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS / 60000)} percen belul.${suffix}`);
      runtimeState?.noteIssue('warn', 'discord_gateway_reconnect_resume_burst', `Discord gateway reconnect/resume gyakran ismetlodik (shard ${key})`, {
        shardId: shardId ?? null,
        count: activeState.count,
        windowMs: BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS,
        reconnectDetails,
      });
    } else if (shouldLogInfo && activeState) {
      activeState.lastLoggedAt = now;
      runtimeState?.noteIssue('info', 'discord_gateway_reconnect_resume', `Discord gateway reconnect/resume (shard ${key})`, {
        shardId: shardId ?? null,
        countInRecentWindow: activeState.count,
        reconnectDetails,
      });
    }

    return {
      ...reconnectDetails,
      benignGatewayReconnect: true,
    };
  }

  if (isLowSignalReconnect) {
    const passiveKey = `${key}:low_signal`;
    const state = passiveShardReconnectState.get(passiveKey);
    if (!state || (now - state.windowStartedAt) > BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS) {
      passiveShardReconnectState.set(passiveKey, {
        windowStartedAt: now,
        count: 1,
        lastLoggedAt: !state ? 0 : state.lastLoggedAt ?? 0,
        burstWarned: false,
      });
    } else {
      state.count += 1;
    }

    const activeState = passiveShardReconnectState.get(passiveKey);
    const suffix = ` | ${formatShardDiagnostics({
      ...reconnectDetails,
      diagnosticSource: 'low_signal_current_state',
      causeHint: 'nincs kulon disconnect ok; valoszinuleg gateway allapotjelzes vagy atmeneti reconnect zaj',
    })}`;
    const shouldLogInfo = !activeState
      || !Number.isFinite(activeState.lastLoggedAt)
      || (now - activeState.lastLoggedAt) > BENIGN_SHARD_RECONNECT_LOG_INTERVAL_MS;

    if (activeState && activeState.count >= BENIGN_SHARD_RECONNECT_BURST_THRESHOLD && !activeState.burstWarned) {
      activeState.burstWarned = true;
      console.warn(`Discord gateway reconnect jelzes gyakran ismetlodik (shard ${key}) ${activeState.count} alkalommal ${Math.round(BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS / 60000)} percen belul.${suffix}`);
      runtimeState?.noteIssue('warn', 'discord_gateway_reconnect_low_signal_burst', `Discord gateway reconnect jelzes gyakran ismetlodik (shard ${key})`, {
        shardId: shardId ?? null,
        count: activeState.count,
        windowMs: BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS,
        reconnectDetails,
      });
    } else if (shouldLogInfo && activeState) {
      activeState.lastLoggedAt = now;
      runtimeState?.noteIssue('info', 'discord_gateway_reconnect_low_signal', `Discord gateway reconnect jelzes (shard ${key})`, {
        shardId: shardId ?? null,
        countInRecentWindow: activeState.count,
        reconnectDetails,
      });
    }

    return {
      ...reconnectDetails,
      passiveGatewayReconnect: true,
    };
  }

  const existing = shardReconnectLogState.get(key);
  const suffix = ` | ${formatShardDiagnostics(reconnectDetails)}`;

  if (!existing || (now - existing.windowStartedAt) > SHARD_RECONNECT_LOG_WINDOW_MS) {
    shardReconnectLogState.set(key, {
      windowStartedAt: now,
      lastAt: now,
      count: 1,
      muted: false,
    });
    console.warn(`Discord shard reconnecting (shard ${key})${suffix}`);
    runtimeState?.noteIssue('warn', 'discord_shard_reconnecting', `Discord shard reconnecting (shard ${key})`, {
      shardId: shardId ?? null,
      count: 1,
      reconnectDetails,
    });
    return reconnectDetails;
  }

  existing.count += 1;
  existing.lastAt = now;
  if (!existing.muted) {
    existing.muted = true;
    console.warn(`Discord shard reconnecting ismetlodik (shard ${key}); a tovabbi reconnect logok ${Math.round(SHARD_RECONNECT_LOG_WINDOW_MS / 1000)}s-ig nem jelennek meg kulon sorban.${suffix ? ` Utolso ok: ${suffix.slice(3)}` : ''}`);
    runtimeState?.noteIssue('warn', 'discord_shard_reconnecting_burst', `Discord shard reconnecting ismetlodik (shard ${key})`, {
      shardId: shardId ?? null,
      count: existing.count,
      windowMs: SHARD_RECONNECT_LOG_WINDOW_MS,
      reconnectDetails,
    });
  }
  return reconnectDetails;
}

function clearShardReconnectState(shardId, eventType) {
  const key = String(shardId ?? 'n/a');
  const existing = shardReconnectLogState.get(key);
  const lastDisconnect = shardDisconnectState.get(key) ?? null;
  if (!existing) {
    return;
  }

  shardReconnectLogState.delete(key);
  if (existing.count <= 1) {
    return;
  }

  const durationMs = Math.max(0, (existing.lastAt ?? Date.now()) - existing.windowStartedAt);
  const durationSec = Math.max(1, Math.round(durationMs / 1000));
  console.log(`Discord shard ${eventType} (shard ${key}) ${existing.count} reconnect jelzes utan ${durationSec}s alatt stabilizalodott.${lastDisconnect ? ` Elozo ok: ${formatShardDiagnostics(lastDisconnect)}` : ''}`);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.GuildMember, Partials.User],
  allowedMentions: { parse: [], users: [], roles: [], repliedUser: false },
});

statusNotifier = new StatusNotifier(client, { channelId: BOT_STATUS_NOTIFIER_ENABLED ? BOT_STATUS_CHANNEL_ID : null });

client.on(Events.Error, (error) => {
  console.error(`Discord client error: ${error?.stack ?? error?.message ?? error}`);
  runtimeState?.noteIssue('error', 'discord_client_error', `Discord client error: ${error?.message ?? error}`, {
    stack: error?.stack ?? null,
  }, {
    counterKey: 'clientErrors',
  });
});
client.on(Events.Warn, (message) => {
  console.warn(`Discord client warn: ${message}`);
  runtimeState?.noteIssue('warn', 'discord_client_warn', `Discord client warn: ${message}`, {
    message,
  }, {
    counterKey: 'clientWarnings',
  });
});
client.on(Events.Debug, (message) => {
  const isGatewayMessage = /\b(shard|heartbeat|resume|resum|session|reconnect|identify|gateway|websocket|ws)\b/i.test(String(message ?? ''));
  if (isGatewayMessage) {
    recordGatewayDebugMessage(message);
  }
  if (DISCORD_DEBUG || (DISCORD_GATEWAY_DEBUG && isGatewayMessage)) {
    console.debug(`Discord debug: ${message}`);
  }
});
client.on(Events.ShardError, (error) => {
  const diagnostics = getShardDiagnostics(null);
  console.error(`Discord shard error: ${error?.stack ?? error?.message ?? error}${diagnostics ? ` | ${formatShardDiagnostics(diagnostics)}` : ''}`);
  runtimeState?.noteIssue('error', 'discord_shard_error', `Discord shard error: ${error?.message ?? error}`, {
    stack: error?.stack ?? null,
    diagnostics,
  }, {
    counterKey: 'shardErrors',
  });
});
client.on(Events.ShardReady, (shardId, unavailableGuilds) => {
  runtimeState?.noteGatewayEvent('shard_ready', {
    shardId: shardId ?? null,
    unavailableGuildCount: Array.isArray(unavailableGuilds) ? unavailableGuilds.length : 0,
  });
  clearShardReconnectState(shardId, 'ready');
});
client.on(Events.ShardResume, (shardId, replayedEvents) => {
  runtimeState?.noteGatewayEvent('shard_resume', {
    shardId: shardId ?? null,
    replayedEvents: Number.isFinite(replayedEvents) ? replayedEvents : 0,
  });
  clearShardReconnectState(shardId, 'resumed');
});
client.on(Events.ShardDisconnect, (event, shardId) => {
  const key = String(shardId ?? 'n/a');
  const diagnostics = getShardDiagnostics(shardId);
  const disconnectDetails = {
    shardId: shardId ?? null,
    timestamp: Date.now(),
    code: event?.code ?? null,
    close: describeShardCloseCode(event?.code),
    causeHint: describeReconnectCause({ code: event?.code ?? null }),
    reason: normalizeDisconnectReason(event?.reason),
    wasClean: typeof event?.wasClean === 'boolean' ? event.wasClean : null,
    wsStatusValue: diagnostics.wsStatusValue,
    wsStatusName: diagnostics.wsStatusName,
    clientPingMs: diagnostics.clientPingMs,
    shardPingMs: diagnostics.shardPingMs,
    watchdogDisconnectedMs: diagnostics.watchdogDisconnectedMs,
    memory: diagnostics.memory,
    shardStatus: diagnostics.shardStatus,
    shardDestroyed: diagnostics.shardDestroyed,
    shardSequence: diagnostics.shardSequence,
    sessionId: diagnostics.sessionId,
  };
  shardDisconnectState.set(key, disconnectDetails);
  const isDiscordResumeReconnect = isDiscordRequestedResumeReconnect(disconnectDetails);
  const disconnectLevel = isDiscordResumeReconnect ? 'info' : 'warn';
  const disconnectCategory = isDiscordResumeReconnect ? 'discord_gateway_reconnect_resume' : 'discord_shard_disconnect';
  const disconnectMessage = `Discord shard disconnect (shard ${key}) | ${formatShardDiagnostics(disconnectDetails)}`;
  if (isDiscordResumeReconnect) {
    console.log(disconnectMessage);
  } else {
    console.warn(disconnectMessage);
  }
  runtimeState?.noteIssue(disconnectLevel, disconnectCategory, `Discord shard disconnect (shard ${shardId ?? 'n/a'})`, {
    ...disconnectDetails,
  });
  runtimeState?.noteGatewayEvent('shard_disconnect', {
    shardId: shardId ?? null,
    code: disconnectDetails.code,
    close: disconnectDetails.close,
    reason: disconnectDetails.reason,
    wasClean: disconnectDetails.wasClean,
  });
});
client.on(Events.ShardReconnecting, (shardId) => {
  const reconnectDetails = noteShardReconnect(shardId);
  runtimeState?.noteGatewayEvent('shard_reconnecting', {
    shardId: shardId ?? null,
    reconnectDetails,
  });
});
client.on(Events.Invalidated, () => {
  runtimeState?.noteIssue('error', 'gateway_invalidated', 'Discord gateway session invalidated.');
  runtimeState?.noteGatewayEvent('gateway_invalidated');
});

client.commands = new Collection();
const restMonitor = new RestMonitor(client, {
  summaryIntervalMs: REST_MONITOR_SUMMARY_INTERVAL_MS,
  topRoutes: REST_MONITOR_TOP_ROUTES,
  writeFile: REST_MONITOR_WRITE_FILE,
  logPath: REST_MONITOR_LOG_PATH,
  maxLogSizeBytes: REST_MONITOR_MAX_SIZE_BYTES,
  maxLogBackups: REST_MONITOR_MAX_BACKUPS,
  consoleLogging: REST_MONITOR_CONSOLE_LOGS,
  consoleRateLimit: REST_MONITOR_CONSOLE_RATE_LIMIT,
  consoleSummary: REST_MONITOR_CONSOLE_SUMMARY,
  consoleInvalidWarning: REST_MONITOR_CONSOLE_INVALID_WARNING,
});
const databaseBackupService = new DatabaseBackupService({
  enabled: DATABASE_BACKUP_ENABLED,
  intervalMs: DATABASE_BACKUP_INTERVAL_MS,
  retention: DATABASE_BACKUP_RETENTION,
  backupDir: DATABASE_BACKUP_PATH,
  diagnosticReporter: (level, category, message, details) => {
    runtimeState?.noteIssue(level, category, message, details);
  },
});
client.databaseBackupService = databaseBackupService;
client.restMonitor = restMonitor;
restMonitor.start();
databaseBackupService.start();
if (!DATABASE_BACKUP_ENABLED) {
  databaseBackupService.stop();
}
startRuntimeWatchdog(client);
if (RUNTIME_STATE_WRITE_FILE) {
  runtimeState = new RuntimeState(client, {
    filePath: RUNTIME_STATE_PATH,
    updateIntervalMs: RUNTIME_STATE_UPDATE_INTERVAL_MS,
    resolveWsStatusName,
    getMemoryUsageSnapshot,
    getRestSnapshot: () => restMonitor.getSnapshot(),
    getDataFiles: getTrackedRuntimeFiles,
    getExtraState: () => ({
      database: getDatabaseRuntimeInfo(),
      backups: databaseBackupService.getStatus(),
      restartScheduled,
      slowCommandWarnMs: SLOW_COMMAND_WARN_MS,
      commandHealth: {
        restartEnabled: COMMAND_HEALTH_RESTART_ENABLED,
        windowMs: COMMAND_HEALTH_WINDOW_MS,
        timeoutThreshold: COMMAND_TIMEOUT_RESTART_THRESHOLD,
        slowThreshold: SLOW_COMMAND_RESTART_THRESHOLD,
        recentTimeouts: countCommandHealthEvents('timeout'),
        recentSlowCommands: countCommandHealthEvents('slow'),
      },
      shardDisconnects: [...shardDisconnectState.entries()].map(([shardId, details]) => ({
        shardId,
        ...details,
      })),
      watchdog: {
        enabled: WATCHDOG_ENABLED,
        maxRssMb: WATCHDOG_MAX_RSS_MB,
        warnRssMb: WATCHDOG_MEMORY_WARN_MB,
        mysqlQueueRestartEnabled: MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE,
        mysqlQueuedRestartThreshold: MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD,
        mysqlRejectedDeltaRestartThreshold: MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD,
      },
      tempVoice: {
        memoryPressureMb: Math.round(TEMP_VOICE_MEMORY_PRESSURE_BYTES / (1024 * 1024)),
        restartOnMemoryPressure: TEMP_VOICE_RESTART_ON_MEMORY_PRESSURE,
      },
    }),
  });
  runtimeState.start();
}

const giveawayManager = new GiveawayManager(client);
client.giveawayManager = giveawayManager;
const ticketManager = new TicketManager(client, {
  guildId: process.env.GUILD_ID ?? null,
  // A panel a ticketnyitó csatornába kerül (ugyanoda mutat az üdvözlő üzenet linkje is).
  panelChannelId: parseSnowflake(process.env.TICKET_PANEL_CHANNEL_ID) ?? WELCOME_TICKET_CHANNEL_ID ?? undefined,
  categoryId: process.env.TICKET_CATEGORY_ID ?? null,
  supportRoleIds: SUPPORT_ROLE_IDS,
  // Ticket napló kizárólag ebbe a csatornába megy (kérés szerint fix ID)
  logChannelId: TICKET_LOG_CHANNEL_ID,
  maxOpenTicketsPerUser: resolvedMaxOpenTickets,
});
client.ticketManager = ticketManager;
const lfgManager = new LfgManager(client, {
  guildId: process.env.GUILD_ID ?? null,
  getAlertChannelId: () => securityGuard.alertChannelId,
});
client.lfgManager = lfgManager;
// Az üzenet nyilvános csatornában (a @everyone látja) született-e: privát csatornák, ticketek és privát szálak üzenetéről nem
// készül pillanatkép.
function isPubliclyViewableMessage(message) {
  let channel = message?.channel ?? null;
  const everyone = message?.guild?.roles?.everyone ?? null;
  if (!channel || !everyone) return false;
  if (channel.isThread?.()) {
    if (channel.type === ChannelType.PrivateThread) return false;
    channel = channel.parent ?? null;
  }
  if (!channel?.permissionsFor) return false;
  return Boolean(channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel));
}

// A napló valamelyik csatornáját törölték: a naplózás ezzel megszűnik (a támadó nyomai eltűnhetnek), ezért a biztonsági
// csatornában (vagy ha az a törölt, egy másik csatornában) és a szerver tulajdonosának privátban is jelzünk.
async function handleLogChannelDeleted({ channel, guild, executorId, reason }) {
  const resolvedGuild = guild ?? channel?.guild ?? null;
  if (!resolvedGuild || !isAllowedGuildId(resolvedGuild.id)) return;
  const roles = [...FOADMIN_ROLE_IDS];
  const executor = executorId ? `<@${executorId}>` : 'ismeretlen (az auditnapló nem mutatta)';
  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle('🚨 Napló-csatorna törölve')
    .setDescription([
      `A(z) **#${channel?.name ?? channel?.id}** napló-csatornát törölték, ezért a bejegyzései már nem kerülnek oda.`,
      'Ha nem te voltál, azonnal nézd meg a szerver auditnaplóját és a jogosultságokat, mert a törlés a nyomok eltüntetésére utalhat.',
      'A naplóbejegyzések a bot adatbázisában (naplóarchívum) megmaradnak.',
    ].join('\n'))
    .addFields(
      { name: 'Törölte', value: executor, inline: true },
      { name: 'Indok', value: reason ? String(reason).slice(0, 300) : '–', inline: true },
    )
    .setTimestamp(new Date());
  const payload = {
    content: `🚨 **Napló-csatorna törölve** ${roles.map((id) => `<@&${id}>`).join(' ')}`.trim(),
    embeds: [embed],
    allowedMentions: { parse: [], roles },
  };
  const candidates = [securityGuard.alertChannelId, ...logManager.defaultChannelIds, ...[...logManager.categoryChannelIds.values()].flat(), resolvedGuild.systemChannelId]
    .filter((id) => id && id !== channel?.id);
  let delivered = false;
  for (const id of [...new Set(candidates)]) {
    const target = client.channels.cache.get(id) ?? await client.channels.fetch(id).catch(() => null);
    if (target?.isTextBased?.() && await target.send(payload).then(() => true).catch(() => false)) {
      delivered = true;
      break;
    }
  }
  const owner = await resolvedGuild.fetchOwner().catch(() => null);
  await owner?.send({ embeds: [embed] }).then(() => { delivered = true; }).catch(() => {});
  if (!delivered) console.warn(`Napló-csatorna törölve (${channel?.id}), de a jelzés sehová sem ment ki.`);
}

// Tartós napló: minden naplóbejegyzés az adatbázisba is kerül (a Discord-csatorna törlése nem viszi el), a nyilvános csatornák
// üzenetei pedig rövid ideig pillanatképként, hogy a gyorsítótárban nem lévő üzenet szerkesztése / törlése is naplózható legyen.
const auditArchive = new AuditLogArchive();
const messageSnapshots = new MessageSnapshots({ isCapturable: isPubliclyViewableMessage });
client.auditArchive = auditArchive;
client.messageSnapshots = messageSnapshots;
const logManager = new LogManager(client, {
  guildId: process.env.GUILD_ID ?? null,
  defaultChannelIds: LOG_CHANNEL_ID ? [LOG_CHANNEL_ID] : [],
  categoryChannelIds: EFFECTIVE_LOG_CATEGORY_CHANNELS,
  archive: auditArchive,
});
client.logManager = logManager;
registerLogEvents(client, logManager, {
  guildId: process.env.GUILD_ID ?? null,
  messageSnapshots,
  onLogChannelDeleted: (details) => handleLogChannelDeleted(details),
});
// Csalók, feltört fiókok és NSFW elleni védelem; a riasztások gombjai az InteractionCreate-ben.
const securityGuard = new SecurityGuard(client, {
  guildId: process.env.GUILD_ID ?? null,
  isExempt: (message) => isSpamFilterExempt(message),
});
// Tömeges belépés (raid) észlelése: raid-módban az új belépők ideiglenes fogva tartása; a riasztás gombjai az InteractionCreate-ben.
const raidGuard = new RaidGuard(client, {
  guildId: process.env.GUILD_ID ?? null,
  alertChannelId: securityGuard.alertChannelId,
  getState: getJsonState,
  setState: setJsonState,
  resolveSuspendedRole,
  assignApprovedRoles,
  approvedRoleIds: APPROVED_ROLE_IDS,
  onReleased: (member) => restoreMemberLevelRole(member),
});
// Anti-nuke: tömeges törlés / kitiltás, idegen bot, admin-jog kiosztás észlelése az auditnaplóból, szokatlan adminisztrátori aktivitás,
// és a 9. figyelmeztetés utáni kitiltás jóváhagyása (az /admin warn hívja a client.nukeGuard-on keresztül).
const nukeGuard = new NukeGuard(client, {
  guildId: process.env.GUILD_ID ?? null,
  alertChannelId: securityGuard.alertChannelId,
  getState: getJsonState,
  setState: setJsonState,
});
client.nukeGuard = nukeGuard;
// Az adatbázis-mentés állapotának figyelése: kikapcsolt / hibás / régi mentésnél riasztás a biztonsági csatornában.
const backupHealth = new BackupHealthMonitor({
  client,
  service: databaseBackupService,
  alertChannelId: securityGuard.alertChannelId,
});
moderationEvents.on('case', (event) => {
  nukeGuard.noteModerationCase(event).catch((error) => console.warn(`Anti-nuke (adminisztrátori aktivitás) hiba: ${error.message}`));
});
const crateService = new CrateService({
  configPath: CRATE_CONFIG_PATH,
});
client.crateService = crateService;
const creditAllocator = new CreditAllocator({
  guildId: process.env.GUILD_ID ?? null,
  poolPerHour: CREDIT_POOL_PER_HOUR,
  textWeight: CREDIT_TEXT_WEIGHT,
  voiceWeight: CREDIT_VOICE_WEIGHT,
  weightCap: CREDIT_WEIGHT_CAP,
  intervalMs: CREDIT_PAYOUT_INTERVAL_MS,
  initialDelayMs: CREDIT_PAYOUT_INITIAL_DELAY_MS,
});
client.creditAllocator = creditAllocator;
const weeklyXpHighlightsService = new WeeklyXpHighlightsService(client, {
  guildId: process.env.GUILD_ID ?? null,
  channelId: process.env.WEEKLY_XP_HIGHLIGHTS_CHANNEL_ID ?? process.env.LEVEL_UP_CHANNEL_ID ?? null,
  enabled: process.env.WEEKLY_XP_HIGHLIGHTS_ENABLED ?? 'false',
  scheduleDay: process.env.WEEKLY_XP_HIGHLIGHTS_DAY ?? '0',
  scheduleHour: process.env.WEEKLY_XP_HIGHLIGHTS_HOUR ?? '20',
  scheduleMinute: process.env.WEEKLY_XP_HIGHLIGHTS_MINUTE ?? '0',
  intervalMs: process.env.WEEKLY_XP_HIGHLIGHTS_INTERVAL_MS ?? '300000',
  limit: process.env.WEEKLY_XP_HIGHLIGHTS_LIMIT ?? '10',
});
client.weeklyXpHighlightsService = weeklyXpHighlightsService;
const activityStats = new ActivityStatsService(client, {
  guildId: process.env.GUILD_ID ?? null,
  afkChannelIds: AFK_CHANNEL_IDS,
});
client.activityStats = activityStats;
const commandUsageLog = new CommandUsageLog();
client.commandUsageLog = commandUsageLog;
const selfRoles = new SelfRolesService(client, {
  guildId: process.env.GUILD_ID ?? null,
  channelId: process.env.SELF_ROLES_CHANNEL_ID || undefined,
});
client.selfRoles = selfRoles;
// A weboldal (cs2hun.pages.dev) élő számai és toplistája: néhány percenként feltöltött pillanatkép.
const websiteSync = new WebsiteSyncService(client, {
  guildId: process.env.GUILD_ID ?? null,
  url: process.env.WEBSITE_SYNC_URL,
  token: process.env.WEBSITE_SYNC_TOKEN,
  intervalMs: process.env.WEBSITE_SYNC_INTERVAL_MS,
  afkChannelIds: AFK_CHANNEL_IDS,
  hiddenUserIds: process.env.WEBSITE_HIDDEN_USER_IDS,
  runtimeState,
});
const inviteTracker = new InviteTracker(client);
client.inviteTracker = inviteTracker;

function getRandomInt(min, max) {
  const low = Math.ceil(min);
  const high = Math.floor(max);
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

function getChannelMultiplier(channelMultipliers, channelId) {
  return channelMultipliers.get(channelId) ?? 1;
}

function getChannelLink(guildId, channelId) {
  if (!guildId || !channelId) {
    return null;
  }
  return `https://discord.com/channels/${guildId}/${channelId}`;
}

function getChannelsAndRolesUrl(guildId) {
  if (!guildId) {
    return null;
  }
  return `https://discord.com/channels/${guildId}/customize-community`;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function estimateMessageCount(textGain) {
  const safeMin = Number.isFinite(TEXT_XP_MIN) && TEXT_XP_MIN > 0 ? TEXT_XP_MIN : 1;
  const safeMax = Number.isFinite(TEXT_XP_MAX) && TEXT_XP_MAX > 0 ? TEXT_XP_MAX : safeMin;
  const avg = (safeMin + safeMax) / 2;
  const gain = Number(textGain ?? 0);
  if (!Number.isFinite(gain) || gain <= 0) {
    return 0;
  }
  return Math.max(0, Math.round(gain / avg));
}

function estimateVoiceMinutes(voiceGain) {
  const perMinute = Number.isFinite(VOICE_XP_PER_MINUTE) && VOICE_XP_PER_MINUTE > 0
    ? VOICE_XP_PER_MINUTE
    : 1;
  const gain = Number(voiceGain ?? 0);
  if (!Number.isFinite(gain) || gain <= 0) {
    return 0;
  }
  return Math.max(0, Math.round(gain / perMinute));
}

function formatMinutes(totalMinutes) {
  const total = Math.max(0, Math.floor(totalMinutes));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours > 0) {
    return `${formatNumber(hours)} óra${minutes ? ` ${formatNumber(minutes)} perc` : ''}`;
  }
  return `${formatNumber(minutes)} perc`;
}

function isBlockedDomain(hostname) {
  if (!hostname) {
    return false;
  }
  for (const blocked of SPAM_DOMAINS) {
    if (hostname === blocked || hostname.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

function isSpamFilterExempt(message) {
  const member = message?.member;
  if (!member) {
    return false;
  }
  if (member.permissions?.has(PermissionFlagsBits.Administrator)
    || member.permissions?.has(PermissionFlagsBits.ManageMessages)
    || memberHasAnyRole(member, ADMIN_ROLE_IDS)) {
    return true;
  }
  if (SPAM_ALLOW_ROLE_IDS.size > 0
    && member.roles?.cache?.some((role) => SPAM_ALLOW_ROLE_IDS.has(role.id))) {
    return true;
  }
  return false;
}

function shouldDeleteSpamMessage(message) {
  if (!message?.guild) {
    return null;
  }

  if (!SPAM_KEYWORDS.length && !SPAM_DOMAINS.length && !SPAM_BLOCK_IMAGE_ONLY) {
    return null;
  }

  if (SPAM_ALLOW_CHANNEL_IDS.has(message.channelId) || isSpamFilterExempt(message)) {
    return null;
  }

  const text = collectMessageText(message);
  const lower = text.toLowerCase();
  const urls = extractUrls(text);
  const domains = urls.map(getHostname).filter(Boolean);
  const hasBlockedDomain = domains.some((domain) => isBlockedDomain(domain));
  if (hasBlockedDomain) {
    return 'blocked-domain';
  }

  // Szó eleji illesztés: az „eth” a „Seth” / „Kenneth” névben nem találat, az „ethereum” / „claims” viszont az.
  const hasKeyword = SPAM_KEYWORD_PATTERNS.some((pattern) => pattern.test(lower));
  const hasPromoSignal = urls.length > 0
    || attachmentCount(message) > 0
    || (message.embeds?.length ?? 0) > 0;
  if (hasKeyword && hasPromoSignal) {
    return 'keyword-promo';
  }

  if (SPAM_BLOCK_IMAGE_ONLY && (message.attachments?.size ?? 0) > 0 && !message.content?.trim()) {
    return 'image-only';
  }

  return null;
}

function buildWelcomeEmbed(member) {
  if (!member?.guild) {
    return null;
  }

  const channelsAndRolesUrl = getChannelsAndRolesUrl(member.guild.id);
  const rulesFieldValue = RULES_CHANNEL_ID
    ? `Kérjük, olvasd el: <#${RULES_CHANNEL_ID}>`
    : 'Kérjük, olvasd el a szerver szabályzatát. Házirend nélküli játék nincs!';

  const ticketFieldValue = WELCOME_TICKET_CHANNEL_ID
    ? `Ha segítség kell, nyiss ticketet itt: <#${WELCOME_TICKET_CHANNEL_ID}>`
    : 'Ha segítségre van szükséged, nyiss ticketet a szerveren a Ticket panelen.';

  const rolesChannelLink = WELCOME_ROLES_CHANNEL_ID
    ? getChannelLink(member.guild.id, WELCOME_ROLES_CHANNEL_ID)
    : null;
  const preferredRolesLink = channelsAndRolesUrl ?? rolesChannelLink;

  const rolesFieldValue = preferredRolesLink
    ? channelsAndRolesUrl
      ? `Állítsd be a csatornáidat és rangjaidat itt: [Csatornák és rangok](${preferredRolesLink})`
      : `Állítsd be a csatornáidat és rangjaidat a szerver csatornájában: [Csatornák & rangok szoba](${preferredRolesLink})`
    : 'Állítsd be a csatornákat és a rangokat a kijelölt szerver csatornában.';

  const embed = new EmbedBuilder()
    .setColor(WELCOME_EMBED_COLOR)
    .setTitle(`👋 Szia ${member.displayName ?? member.user.username}!`)
    .setDescription(`Üdvözlünk a ${member.guild.name} szerverén!`)
    .addFields(
      { name: '1️⃣ Olvasd el a szabályzatot', value: rulesFieldValue },
      { name: '2️⃣ Nyiss ticketet, ha segítség kell', value: ticketFieldValue },
      { name: '3️⃣ Személyre szabás', value: rolesFieldValue },
    )
    .setFooter({
      text: 'Jó játékot és kellemes időtöltést kívánunk!',
      iconURL: member.guild.iconURL({ size: 64 }) ?? undefined,
    })
    .setTimestamp();

  const avatarUrl = member.user.displayAvatarURL({ size: 256 }) ?? null;
  if (avatarUrl) {
    embed.setThumbnail(avatarUrl);
  }

  return embed;
}

function buildWelcomeComponents(guildId) {
  const buttons = [];

  const rulesLink = getChannelLink(guildId, RULES_CHANNEL_ID);
  if (rulesLink) {
    buttons.push(
      new ButtonBuilder()
        .setLabel('Szabályzat')
        .setEmoji('📜')
        .setStyle(ButtonStyle.Link)
        .setURL(rulesLink),
    );
  }

  const ticketLink = getChannelLink(guildId, WELCOME_TICKET_CHANNEL_ID);
  if (ticketLink) {
    buttons.push(
      new ButtonBuilder()
        .setLabel('Ticket')
        .setEmoji('🎫')
        .setStyle(ButtonStyle.Link)
        .setURL(ticketLink),
    );
  }

  const channelsAndRolesLink = getChannelsAndRolesUrl(guildId);
  const rolesLink = channelsAndRolesLink
    ?? (WELCOME_ROLES_CHANNEL_ID ? getChannelLink(guildId, WELCOME_ROLES_CHANNEL_ID) : null);
  if (rolesLink) {
    buttons.push(
      new ButtonBuilder()
        .setLabel('Csatornák & rangok')
        .setEmoji('🎛️')
        .setStyle(ButtonStyle.Link)
        .setURL(rolesLink),
    );
  }

  if (buttons.length === 0) {
    return [];
  }

  return [new ActionRowBuilder().addComponents(buttons)];
}

function getAccountAgeMs(member) {
  const createdAt = member?.user?.createdAt;
  if (!createdAt) {
    return 0;
  }
  return Date.now() - createdAt.getTime();
}

function scheduleSuspensionRelease(member, role, accountAgeMs = null) {
  if (!member || !role) {
    return;
  }

  const ageMs = Number.isFinite(accountAgeMs) ? accountAgeMs : getAccountAgeMs(member);
  const remainingMs = ACCOUNT_MIN_AGE_MS - ageMs;
  if (remainingMs <= 0) {
    if (member.roles.cache.has(role.id) && !raidGuard.isHeld(member.id)) {
      member.roles.remove(role, 'Felfüggesztett: automatikus feloldás')
        .then(() => assignApprovedRoles(member, {
          reason: 'Auto-assign role after suspension release',
          logger: (message) => console.warn(message),
        }))
        .catch(() => {});
    }
    return;
  }

  if (remainingMs > MAX_SUSPENSION_TIMER_MS) {
    return; // sweep will handle
  }

  const existing = suspensionTimers.get(member.id);
  if (existing) {
    clearTimeout(existing);
  }

  const timeout = setTimeout(async () => {
    suspensionTimers.delete(member.id);
    const guild = member.guild;
    if (!guild) {
      return;
    }

    const fresh = await guild.members.fetch(member.id).catch(() => null);
    if (!fresh || !fresh.roles.cache.has(role.id)) {
      return;
    }

    if (getAccountAgeMs(fresh) < ACCOUNT_MIN_AGE_MS || raidGuard.isHeld(fresh.id)) {
      return;
    }

    if (!canBotManageRole(guild, role)) {
      return;
    }

    await fresh.roles.remove(role, 'Felfüggesztett: automatikus feloldás').catch(() => {});
    await assignApprovedRoles(fresh, {
      reason: 'Auto-assign role after suspension release',
      logger: (message) => console.warn(message),
    }).catch(() => {});
  }, remainingMs);

  suspensionTimers.set(member.id, timeout);
  if (typeof timeout.unref === 'function') {
    timeout.unref();
  }
}

async function runSuspensionSweep() {
  const guildId = process.env.GUILD_ID;
  if (!guildId) {
    return;
  }

  const guild = client.guilds.cache.get(guildId)
    ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    return;
  }

  const role = await resolveSuspendedRole(guild);
  if (!role || !canBotManageRole(guild, role)) {
    return;
  }

  // A role.members a cache-ből jön; a teljes taglistát a memberDirectory tartja (saját lekérés helyett,
  // mert a Discord guildenként 30 mp-enként csak egy teljes taglista-kérést enged).
  await ensureMemberDirectory(guild);
  if (role.members.size === 0) {
    return;
  }

  const now = Date.now();
  // A raid-módban fogva tartottakat a raid-védelem engedi el (a fiókkor szerinti feloldás nem érvényes rájuk).
  const eligibleMembers = role.members.filter((member) => (
    now - member.user.createdAt.getTime() >= ACCOUNT_MIN_AGE_MS && !raidGuard.isHeld(member.id)
  ));

  for (const member of eligibleMembers.values()) {
    await member.roles.remove(role, 'Felfüggesztett: automatikus feloldás').catch(() => {});
    await assignApprovedRoles(member, {
      reason: 'Auto-assign role after suspension release',
      logger: (message) => console.warn(message),
    }).catch(() => {});
    suspensionTimers.delete(member.id);
  }
}

function startSuspensionSweep() {
  if (suspensionSweepHandle || SUSPENSION_SWEEP_INTERVAL_MS <= 0) {
    return;
  }

  const runner = async () => {
    if (suspensionSweepRunning) {
      return;
    }
    suspensionSweepRunning = true;
    try {
      await runSuspensionSweep();
    } catch (error) {
      console.warn(`Suspension sweep error: ${error.message}`);
    } finally {
      suspensionSweepRunning = false;
    }
  };

  runner();
  suspensionSweepHandle = setInterval(runner, SUSPENSION_SWEEP_INTERVAL_MS);
  if (typeof suspensionSweepHandle.unref === 'function') {
    suspensionSweepHandle.unref();
  }
}

async function resolveLevelUpChannel(guild, fallbackChannel) {
  if (!guild) {
    return null;
  }

  const configuredId = LEVEL_UP_CHANNEL_ID;
  if (configuredId) {
    const existing = guild.channels.cache.get(configuredId)
      ?? (await guild.channels.fetch(configuredId).catch(() => null));
    if (existing?.isTextBased()) {
      return existing;
    }
  }

  if (fallbackChannel?.isTextBased()) {
    return fallbackChannel;
  }

  const systemChannel = guild.systemChannel ?? guild.publicUpdatesChannel;
  if (systemChannel?.isTextBased()) {
    return systemChannel;
  }

  const firstText = guild.channels.cache.find((channel) => channel.isTextBased());
  return firstText ?? null;
}

async function sendLevelUpNotification({
  guild,
  user,
  type,
  newLevel,
  xpForNextLevel,
  fallbackChannel,
}) {
  if (!guild || !user) {
    return;
  }

  const channel = await resolveLevelUpChannel(guild, fallbackChannel);
  if (!channel) {
    return;
  }

  const isVoice = type === XP_TYPES.VOICE;
  const typeLabel = isVoice ? "hang" : "szöveg";
  const content = `🎉 Gratulálok ${user}, **${typeLabel}** szintet léptél! Szinted: **${newLevel}**`;
  const mention = user?.toString?.() ?? `<@${user.id}>`;
  const member = guild.members?.cache?.get(user.id) ?? null;
  const displayName = member?.displayName ?? user.globalName ?? user.username ?? mention;
  const description = `## ${content.replace(mention, displayName)}`;

  const embed = new EmbedBuilder()
    .setColor(0x00c853)
    .setDescription(description);

  await channel.send({
    content: mention,
    embeds: [embed],
    allowedMentions: { users: [user.id], roles: [], parse: [] },
  });
}

async function sendLevelUpNotificationV2({
  guild,
  user,
  profileLevel,
  fallbackChannel,
}) {
  return sendProfileLevelUpNotification({
    guild,
    user,
    profileLevel,
    fallbackChannel,
  });
}

async function handleTextMessage(message) {
  if (!message.guild || message.author.bot) {
    return;
  }

  if (message.mentions.everyone || message.type !== 0) {
    return;
  }

  const guildId = message.guild.id;
  const userId = message.author.id;
  const now = Date.now();

  const normalizedContent = message.content
    ? message.content.replace(/\s+/g, ' ').trim().toLowerCase()
    : '';
  const lastContentKey = `${guildId}:${userId}`;
  if (normalizedContent.length > 0) {
    const previousContent = lastMessageContent.get(lastContentKey);
  const duplicateWindowMs = Number.isFinite(TEXT_DUPLICATE_WINDOW_MS) ? Math.max(0, TEXT_DUPLICATE_WINDOW_MS) : 600000;
  if (
      previousContent
      && previousContent.content === normalizedContent
      && Number.isFinite(previousContent.at)
      && now - previousContent.at < duplicateWindowMs
    ) {
      return;
    }
  } else if (lastMessageContent.has(lastContentKey)) {
    lastMessageContent.delete(lastContentKey);
  }

  if (normalizedContent.length > 0) {
    lastMessageContent.set(lastContentKey, {
      content: normalizedContent,
      at: now,
    });
  }

  const minNormalizedLength = Number.isFinite(TEXT_MIN_NORMALIZED_LENGTH)
    ? Math.max(1, TEXT_MIN_NORMALIZED_LENGTH)
    : 8;

  const result = await queueMessageXpTask(async () => {
    await recordMessageActivity(guildId, userId, message.channelId, now);

    if (normalizedContent.length < minNormalizedLength) {
      return null;
    }

    const cooldownClaimed = await tryClaimTextXpCooldown(guildId, userId, now, TEXT_COOLDOWN_MS);
    if (!cooldownClaimed) {
      return null;
    }

    const baseXp = getRandomInt(TEXT_XP_MIN, TEXT_XP_MAX);
    const channelMultiplier = getChannelMultiplier(TEXT_CHANNEL_MULTIPLIERS, message.channelId);
    const boostEffect = await getActiveEffect(guildId, userId, EFFECT_TYPES.XP_BOOST);
    const boostMultiplier = boostEffect ? 1 + boostEffect.magnitude : 1;
    const xpGain = Math.max(TEXT_XP_MIN, Math.round(baseXp * channelMultiplier * boostMultiplier));

    return addExperience(guildId, userId, xpGain, XP_TYPES.TEXT);
  });

  if (!result) {
    return;
  }

  if (result.profileLeveledUp) {
    await sendProfileLevelUpNotification({
      guild: message.guild,
      user: message.author,
      profileLevel: result.profileLevel,
      fallbackChannel: message.channel,
    });
    await ensureVipReward({
      guild: message.guild,
      userId,
      user: message.author,
      fallbackChannel: message.channel,
    });
  }
}

function loadCommands() {
  const commandsPath = path.join(__dirname, 'commands');
  if (!fs.existsSync(commandsPath)) {
    return;
  }

  const disabledCommandNames = new Set(['akasztofa', 'szocsata']);
  const files = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));
  for (const file of files) {
    const command = require(path.join(commandsPath, file));
    if (command?.legacyAdmin) {
      continue;
    }
    if (disabledCommandNames.has(command?.data?.name)) {
      continue;
    }
    if (command?.data && command?.execute) {
      client.commands.set(command.data.name, command);
    } else {
      console.warn(`Skipping command ${file}; missing data or execute export.`);
    }
  }
}

async function registerSlashCommands() {
  const commands = client.commands.map((command) => {
    const json = withHungarianNames(command.data.toJSON());
    // Alapértelmezés: csak guilden használhatók (DM-ben ne jelenjenek meg)
    if (json.dm_permission === undefined) {
      json.dm_permission = false;
    }
    if (json.dmPermission === undefined) {
      json.dmPermission = false;
    }
    return json;
  });
  const guildId = process.env.GUILD_ID;
  const allNames = new Set(commands.map((command) => command.name));
  const useGlobalNameList = GLOBAL_COMMAND_NAMES.length > 0;
  const globalNameSet = useGlobalNameList ? new Set(GLOBAL_COMMAND_NAMES) : null;
  const missingGlobals = useGlobalNameList
    ? GLOBAL_COMMAND_NAMES.filter((name) => !allNames.has(name))
    : [];

  const globalCommands = [];
  const guildCommands = [];

  if (useGlobalNameList) {
    for (const command of commands) {
      if (globalNameSet.has(command.name)) {
        globalCommands.push(command);
      } else {
        guildCommands.push(command);
      }
    }
  } else if (REGISTER_GLOBAL_COMMANDS) {
    // Ha nincs megadott névlista, válasszunk egyetlen szcópot, hogy elkerüljük a duplikációkat.
    globalCommands.push(...commands);
  } else {
    guildCommands.push(...commands);
  }

  if (!guildId && guildCommands.length > 0) {
    throw new Error('GUILD_ID nincs konfigurálva, és lenne guild szintű parancsregisztráció.');
  }

  if (missingGlobals.length) {
    console.warn(`Ismeretlen GLOBAL_COMMAND_NAMES: ${missingGlobals.join(', ')}`);
  }

  // Csak akkor küldjük újra a teljes parancslistát, ha változott: a Discord megőrzi a regisztrált parancsokat,
  // a felesleges tömeges felülírás pedig lassú (sok parancs × 32 nyelvi változat).
  const stateKey = `slash_commands:${client.application.id}`;
  const hash = crypto.createHash('sha1')
    .update(JSON.stringify({ guildId: guildId ?? null, globalEnabled: REGISTER_GLOBAL_COMMANDS, guildCommands, globalCommands }))
    .digest('hex');
  const previous = await getJsonState(stateKey).catch(() => null);
  if (previous?.hash === hash) {
    return;
  }

  if (guildId) {
    await client.application.commands.set(guildCommands, guildId);
  }

  if (REGISTER_GLOBAL_COMMANDS) {
    await client.application.commands.set(globalCommands);
  } else {
    // Globális regisztráció letiltva: töröljük az esetleg korábban létrehozott globális parancsokat, hogy ne duplikáljanak.
    await client.application.commands.set([]);
  }

  await setJsonState(stateKey, { hash, registeredAt: Date.now() });
}

function isAllowedGuildId(guildId) {
  if (!RESTRICT_GUILD_ID) {
    return true;
  }
  return guildId === RESTRICT_GUILD_ID;
}

async function leaveIfNotAllowed(guild, reason = 'restricted') {
  if (!guild || isAllowedGuildId(guild.id)) {
    return false;
  }
  try {
    await guild.leave();
    console.warn(`Kiléptem a nem engedélyezett szerverről (${guild.id}). Ok: ${reason}`);
    return true;
  } catch (error) {
    console.error(`Nem sikerült kilépni a nem engedélyezett szerverről (${guild.id}): ${error.message}`);
    return false;
  }
}

async function enforceGuildRestriction(clientInstance) {
  if (!RESTRICT_GUILD_ID || !clientInstance?.guilds?.cache) {
    return;
  }
  const leaveTasks = [];
  for (const guild of clientInstance.guilds.cache.values()) {
    if (!isAllowedGuildId(guild.id)) {
      leaveTasks.push(leaveIfNotAllowed(guild, 'startup-check'));
    }
  }
  if (leaveTasks.length > 0) {
    await Promise.all(leaveTasks);
  }
}

const voiceTracker = new VoiceTracker(client, {
  xpPerMinute: VOICE_XP_PER_MINUTE,
  minimumEligibleMs: VOICE_MIN_ELIGIBLE_MS,
  afkChannelIds: AFK_CHANNEL_IDS,
  channelMultipliers: VOICE_CHANNEL_MULTIPLIERS,
  maxAwardMultiplier: Number.parseFloat(process.env.VOICE_AWARD_MAX_MULTIPLIER ?? '1.2'),
  groupBonusThree: Number.parseFloat(process.env.VOICE_GROUP_BONUS_THREE ?? '0.1'),
  groupBonusFourPlus: Number.parseFloat(process.env.VOICE_GROUP_BONUS_FOUR_PLUS ?? '0.2'),
  onXpAward: async () => {},
  onLevelUp: async ({ guildId, userId, profileLevel }) => {
    const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    const user = await client.users.fetch(userId).catch(() => null);
    if (!guild || !user) {
      return;
    }
    await sendProfileLevelUpNotification({
      guild,
      user,
      profileLevel,
      fallbackChannel: null,
    });
    await ensureVipReward({
      guild,
      userId,
      user,
      fallbackChannel: null,
    });
  },
});
const tempVoiceManager = new TempVoiceManager(client, {
  lobbyChannelId: TEMP_VOICE_LOBBY_CHANNEL_ID,
  guildId: process.env.GUILD_ID ?? null,
  categoryId: TEMP_VOICE_CATEGORY_ID,
  namePrefix: TEMP_VOICE_NAME_PREFIX,
  userLimit: TEMP_VOICE_USER_LIMIT,
  cooldownMs: TEMP_VOICE_COOLDOWN_MS,
  lobbyTimeoutMs: TEMP_VOICE_LOBBY_TIMEOUT_MS,
  channelFetchTtlMs: TEMP_VOICE_CHANNEL_FETCH_TTL_MS,
  emptyChannelCleanupDelayMs: TEMP_VOICE_EMPTY_CLEANUP_DELAY_MS,
  memoryPressureLimitBytes: TEMP_VOICE_MEMORY_PRESSURE_BYTES,
  memoryRestartEnabled: TEMP_VOICE_RESTART_ON_MEMORY_PRESSURE,
  diagnosticReporter: (level, category, message, details) => {
    runtimeState?.noteIssue(level, category, message, details);
  },
  workerRestartFn: (reason) => {
    requestProcessRestart(`temp voice ${reason}`);
  },
  storagePath: TEMP_VOICE_CONFIG_PATH,
  fixedConfigPath: TEMP_VOICE_FIXED_CONFIG_PATH,
  ownerPrefsPath: TEMP_VOICE_OWNER_PREFS_PATH,
  jsonMirrorEnabled: TEMP_VOICE_JSON_MIRROR,
  logChannelId: TEMP_VOICE_LOG_CHANNEL_ID,
});
if (TEMP_VOICE_VIP_LOBBY_CHANNEL_ID) {
  tempVoiceManager.updateSettings({
    lobbyChannelId: TEMP_VOICE_VIP_LOBBY_CHANNEL_ID,
    guildId: process.env.GUILD_ID ?? null,
    categoryId: TEMP_VOICE_VIP_CATEGORY_ID,
    namePrefix: TEMP_VOICE_VIP_NAME_PREFIX,
    userLimit: TEMP_VOICE_VIP_USER_LIMIT,
    allowCustomization: true,
  });
}
client.tempVoiceManager = tempVoiceManager;
const cs2NewsService = new Cs2NewsService(client, {
  channelId: process.env.CS2_NEWS_CHANNEL_ID ?? null,
  reviewChannelId: process.env.CS2_NEWS_LOG_CHANNEL_ID ?? process.env.LOG_CHANNEL_ID ?? null,
  pollIntervalMs: Number.parseInt(process.env.CS2_NEWS_POLL_INTERVAL_MS ?? '300000', 10),
  statePath: path.join(__dirname, '..', 'data', 'cs2NewsState.json'),
  legacyStatePath: path.join(__dirname, 'data', 'cs2NewsState.json'),
  persistStateToDisk: CS2_NEWS_STATE_WRITE_FILE,
});
client.cs2NewsService = cs2NewsService;
const esportsNewsService = new EsportsNewsService(client, {
  enabled: (process.env.ESPORTS_NEWS_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
  channelId: process.env.ESPORTS_NEWS_CHANNEL_ID ?? null,
  pollIntervalMs: Number.parseInt(process.env.ESPORTS_NEWS_POLL_INTERVAL_MS ?? '600000', 10),
  includeInterviews: (process.env.ESPORTS_NEWS_INCLUDE_INTERVIEWS ?? 'false').trim().toLowerCase() === 'true',
});
client.esportsNewsService = esportsNewsService;

client.once(Events.ClientReady, async (readyClient) => {
  if (loginTimeoutHandle) {
    clearTimeout(loginTimeoutHandle);
    loginTimeoutHandle = null;
  }
  await runStartupStep('Adatbázis kapcsolat', () => initDatabase(), { timeoutMs: 20000, optional: false });
  const startupSanity = await runStartupStep('Progress sanity check', () => sanitizeVoiceProgressSinceGlobalReset(process.env.GUILD_ID ?? ''), {
    timeoutMs: 20000,
    optional: true,
  });
  if (startupSanity?.checked && startupSanity?.sanitizedUsers?.length) {
    const affected = startupSanity.sanitizedUsers.map((entry) => entry.userId);
    console.warn(`Progress sanity check: ${startupSanity.sanitizedUsers.length} user voice/profil adata nullazva reset utani lehetetlen ugrás miatt.`);
    runtimeState?.noteIssue('warn', 'progress_sanity_reset', 'Reset utani lehetetlen voice/profil ugrás javítva.', {
      affectedUserIds: affected,
      elapsedMs: startupSanity.elapsedMs,
      maxVoiceSeconds: startupSanity.maxVoiceSeconds,
      maxAwardableVoiceXp: startupSanity.maxAwardableVoiceXp,
    });
  }
  await runStartupStep('Jogosultsági konfiguráció', () => initCommandAccess(), {
    timeoutMs: 15000,
    optional: false,
  });
  startSuspensionSweep();
  await runStartupStep('Parancsmodulok betöltése', () => loadCommands(), { timeoutMs: 15000, optional: false });
  await enforceGuildRestriction(readyClient);
  voiceTracker.start();
  securityGuard.start();
  runStartupBackground('Anti-nuke', () => nukeGuard.init());
  backupHealth.start();
  auditArchive.start();
  messageSnapshots.start();
  runStartupBackground('Raid-védelem', async () => {
    await raidGuard.init();
    await reconcileMissedJoins();
  });
  // A regisztráció a háttérben fut: a Discord lassú válasza nem akaszthatja meg a szolgáltatások indulását,
  // a korábban regisztrált parancsok közben is működnek.
  runStartupBackground('Slash parancsok', () => registerSlashCommands());
  runStartupBackground('Invite tracker', () => inviteTracker.init());
  runStartupBackground('Temp voice', () => tempVoiceManager.init());
  runStartupBackground('Nyereményjáték-kezelő', () => giveawayManager.init());
  runStartupBackground('CS2 hírolvasó', () => cs2NewsService.init());
  runStartupBackground('E-sport hírolvasó', () => esportsNewsService.init());
  runStartupBackground('Ládakonfiguráció', () => crateService.init());
  // A rangsorok (toplista, kredit rangsor, /rank helyezés) teljes taglistával szűrnek; előre betöltjük,
  // hogy az első parancs ne várjon rá.
  runStartupBackground('Taglista', () => ensureMemberDirectory(
    readyClient.guilds.cache.get(process.env.GUILD_ID ?? '') ?? readyClient.guilds.cache.first(),
  ));
  runStartupBackground('Kredit elszámolás', () => creditAllocator.init());
  runStartupBackground('Heti XP toplista', () => weeklyXpHighlightsService.init());
  runStartupBackground('Aktivitás-statisztika', () => activityStats.init());
  runStartupBackground('Parancsnapló', () => commandUsageLog.init());
  runStartupBackground('Rangválasztó', () => selfRoles.init());
  runStartupBackground('Ticketpanel', () => ticketManager.init());
  runStartupBackground('Csapatkereső', () => lfgManager.init());
  runStartupBackground('SZINT-rangok', () => initLevelRoles(readyClient, process.env.GUILD_ID ?? ''));
  runStartupBackground('Weboldal-szinkron', () => websiteSync.init());
  if (DATABASE_BACKUP_ENABLED) {
    runStartupBackground('Adatbázis backup', () => databaseBackupService.runBackup('startup'));
  }
  try {
    if (BOT_ACTIVITY_NAME) {
      await readyClient.user.setPresence({
        status: 'online',
        activities: [
          {
            name: BOT_ACTIVITY_NAME,
            type: ActivityType.Playing,
          },
        ],
      });
    } else {
      await readyClient.user.setPresence({
        status: 'online',
        activities: [],
      });
    }
  } catch (error) {
    console.error(`Nem sikerült beállítani a bot státuszát: ${error.message}`);
  }
  logStartupStatus('success', 'Bot készen áll');
  runStartupBackground('Rendszerfelügyeleti indulás-értesítés', async () => {
    const previousSessionSummary = await runtimeState?.getPreviousSessionSummary?.().catch(() => null) ?? null;
    await statusNotifier?.sendStartupNotice({
      guildCount: readyClient.guilds.cache.size,
      commandCount: client.commands.size,
      previousSessionSummary,
    });
  });
});

client.on(Events.GuildCreate, async (guild) => {
  if (!isAllowedGuildId(guild?.id)) {
    await leaveIfNotAllowed(guild, 'guild-create');
  }
});

// Idegen Discord-szerver meghívója: törlés és lépcsős szankció (figyelmeztetés, kirúgás, kitiltás). Az üzenet összes
// meghívó-kódját megnézi (egy engedélyezett meghívó mellé elbújtatott idegen is megfogja), a továbbított üzenetekét is.
// true, ha az üzenetet kezelte (törölte).
async function moderateDiscordInvites(message) {
  // Legfeljebb 5 kódot oldunk fel (minden kód egy API-hívás): egy tucat meghívót tartalmazó üzenet így sem terheli a botot.
  // Ennél több meghívó egy üzenetben nem jogos (a hatodik mögé idegen szervert lehetne elrejteni), ezért az már szabálysértés.
  const inviteCodes = extractInviteCodes(collectMessageText(message));
  const checkedCodes = inviteCodes.slice(0, 5);
  if (inviteCodes.length > 5) checkedCodes.push(inviteCodes[5]);
  for (const [index, inviteCode] of checkedCodes.entries()) {
    const shouldIgnoreInvite = index < 5 && await shouldIgnoreDiscordInviteModeration(inviteCode, message.guild.id);
    if (shouldIgnoreInvite) continue;

    logManager.noteBotDeletion(message.id, 'meghívószűrő: más Discord-szerver meghívója');
    await message.delete().catch(() => {});
    try {
      await handleDiscordInviteViolation(message, inviteCode);
    } catch (error) {
      const details = {
        stack: error?.stack ?? null,
        guildId: message.guild?.id ?? null,
        channelId: message.channelId ?? null,
        userId: message.author?.id ?? null,
        inviteCode,
      };
      if (isMissingPermissionsError(error)) {
        console.warn(`Discord invite moderációs figyelmeztetés: ${error.message}`);
        runtimeState?.noteIssue('warn', 'discord_invite_moderation_permissions', `Discord invite moderációs figyelmeztetés: ${error.message}`, details);
      } else {
        console.error(`Discord invite moderációs hiba: ${error.message}`);
        runtimeState?.noteIssue('error', 'discord_invite_moderation', `Discord invite moderációs hiba: ${error.message}`, details);
      }
    }
    return true;
  }
  return false;
}

client.on(Events.MessageCreate, async (message) => {
  if (!message || !message.guild) {
    return;
  }
  if (message.author?.bot) {
    // Webhookok és idegen botok üzenete: csak az adathalász-linkeket nézi át a biztonsági őr (a saját botunkét nem).
    if (isAllowedGuildId(message.guild.id)) {
      await securityGuard.inspectBotMessage(message).catch((error) => {
        console.error(`Biztonsági őr hiba (bot-üzenet): ${error.message}`);
      });
    }
    return;
  }
  if (!isAllowedGuildId(message.guild.id)) {
    await leaveIfNotAllowed(message.guild, 'message-create');
    return;
  }
  messageSnapshots.record(message);

  // A biztonsági őr dönt a régi spamszűrő ítéletéről is (törlés + napló, ismétlésnél némítás).
  const guardResult = await securityGuard.inspectMessage(message, { legacyReason: shouldDeleteSpamMessage(message) })
    .catch((error) => {
      console.error(`Biztonsági őr hiba: ${error.message}`);
      return { handled: false };
    });
  if (guardResult.handled) {
    return;
  }

  if (await moderateDiscordInvites(message)) {
    return;
  }

  // A spam- és meghívó-szűrőn átjutott üzenetek számítanak aktivitásnak.
  activityStats.recordMessage(message);

  const redirected = await handleTeammateSearchMessage(message);
  if (redirected) {
    return;
  }

  handleTextMessage(message).catch((error) => {
    // Adatbázis-kiesésnél az adatbázis-modul egyszer, összesítve jelez; üzenetenként nem írunk.
    if (isDatabaseUnavailableError(error)) {
      return;
    }
    console.error(`Failed to handle message XP: ${error.message}`);
    runtimeState?.noteIssue('error', 'message_xp_handler', `Failed to handle message XP: ${error.message}`, {
      stack: error?.stack ?? null,
      channelId: message.channelId ?? null,
      guildId: message.guild?.id ?? null,
      userId: message.author?.id ?? null,
    });
  });
});

// Szerkesztett üzenet: ugyanazon a szűrőláncon megy át, mint az új (az utólag beírt meghívó, link vagy kulcsszó sem
// kerülheti ki), a késve érkező link-előnézet (embed) is.
async function handleEditedMessage(oldMessage, newMessage) {
  const contentChanged = oldMessage?.partial || (oldMessage?.content ?? '') !== (newMessage.content ?? '');
  // A régi kulcsszó-szűrő csak az utólag átírt szövegre fut: a késve érkező link-előnézet (embed) szövege nem a taggé.
  const legacyReason = contentChanged && !newMessage.partial && !newMessage.author?.bot ? shouldDeleteSpamMessage(newMessage) : null;
  const guardResult = await securityGuard.inspectMessageUpdate(oldMessage, newMessage, { legacyReason });
  if (guardResult?.handled || newMessage.partial || newMessage.author?.bot || !newMessage.member) {
    return;
  }
  if (contentChanged) {
    await moderateDiscordInvites(newMessage);
  }
}

client.on(Events.MessageUpdate, (oldMessage, newMessage) => {
  if (!newMessage?.guild || !isAllowedGuildId(newMessage.guild.id)) {
    return;
  }
  handleEditedMessage(oldMessage, newMessage).catch((error) => {
    console.error(`Biztonsági őr hiba (szerkesztés): ${error.message}`);
  });
});

client.on(Events.InviteCreate, async (invite) => {
  await inviteTracker.handleInviteCreate(invite).catch(() => {});
});

client.on(Events.InviteDelete, async (invite) => {
  await inviteTracker.handleInviteDelete(invite).catch(() => {});
});

// Az alaprang kiosztása. Raid-módban a tag nem kapja meg, hanem fogva kerül (a raid-védelem engedi el).
async function grantMemberAccess(member) {
  if (raidGuard.isRaidMode()) {
    await raidGuard.holdMember(member);
    return;
  }
  try {
    await assignApprovedRoles(member, {
      reason: 'Auto-assign role on join',
      logger: (message) => console.warn(message),
    });
  } catch (err) {
    console.warn('Auto-assign roles error:', err);
  }
  // Visszalépő tag: a megmaradt profilszintje szerinti SZINT-rangot visszakapja.
  await restoreMemberLevelRole(member).catch((err) => {
    console.warn(`SZINT-rang visszaadása sikertelen (${member.id}): ${err.message}`);
  });
}

// Új tag rangjai: friss fiók → Felfüggesztett; szabályzat-elfogadásra (Membership Screening) váró tag → az elfogadás után
// (GuildMemberUpdate); raid-módban → fogva tartás; különben az alaprang. A karantén hibáját az adminisztrátorok is látják.
async function admitNewMember(member) {
  const accountAgeMs = getAccountAgeMs(member);
  const isTooNew = accountAgeMs < ACCOUNT_MIN_AGE_MS;

  if (!isTooNew) {
    if (member.pending) {
      return;
    }
    await grantMemberAccess(member);
    return;
  }

  const botMember = member.guild.members.me;
  if (!botMember || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.warn('Botnak nincs ManageRoles joga, nem tudom kiosztani a Felfüggesztett szerepet.');
    await raidGuard.reportFailure('a botnak nincs Szerepkörök kezelése joga (a friss fiók nem kapja meg a Felfüggesztett rangot)', member);
    return;
  }

  const role = await resolveSuspendedRole(member.guild);
  if (!role) {
    console.warn('Felfüggesztett szerep nem elérhető, kilép a korlátozás folyamata.');
    await raidGuard.reportFailure('a Felfüggesztett rang nem található (a friss fiók nem kap korlátozást)', member);
    return;
  }

  if (role.position >= botMember.roles.highest.position) {
    console.warn('A Felfüggesztett szerep magasabban van, mint a bot szerepe; nem tudom kiosztani.');
    await raidGuard.reportFailure('a Felfüggesztett rang a bot rangja fölött van (a friss fiók nem kap korlátozást)', member);
    return;
  }

  if (!member.roles.cache.has(role.id)) {
    await member.roles.add(role, 'Felfüggesztett: túl friss Discord-fiók').catch(async (err) => {
      console.warn(`Failed to assign suspended role to ${member.id}: ${err?.message ?? err}`);
      await raidGuard.reportFailure(`a Felfüggesztett rang kiosztása sikertelen (${err?.message ?? err})`, member);
    });
  }

  scheduleSuspensionRelease(member, role, accountAgeMs);

  try {
    await member.send(
      `Szia! A fiókod kevesebb mint ${ACCOUNT_MIN_AGE_DAYS} napos, ezért biztonsági okból ideiglenesen felfüggesztett szerepet kaptál. Ha szeretnéd feloldatni vagy úgy érzed, tévedés történt, írj egy adminnak vagy nyiss ticketet.`
    );
  } catch {
    // DM kuldese sikertelen lehet - nem kritikus
  }

  try {
    const logChannelId = QUARANTINE_LOG_CHANNEL_ID?.trim();
    if (!logChannelId) {
      return;
    }
    const logChannel = await client.channels.fetch(logChannelId).catch(() => null);
    const createdTimestamp = member.user?.createdTimestamp ?? null;
    const card = buildMemberLogMessage({
      action: 'member_quarantine',
      timestamp: new Date().toISOString(),
      userId: member.id,
      metadata: {
        username: member.user?.username ?? null,
        globalName: member.user?.globalName ?? null,
        nickname: member.nickname ?? null,
        avatarUrl: member.displayAvatarURL({ size: 128 }),
        accountCreatedAt: createdTimestamp ? new Date(createdTimestamp).toISOString() : null,
        roleId: role.id,
        quarantineUntil: createdTimestamp ? new Date(createdTimestamp + ACCOUNT_MIN_AGE_MS).toISOString() : null,
      },
    });
    if (card && logChannel?.isTextBased?.()) {
      await logChannel.send(card);
    }
  } catch (err) {
    console.warn('Felfüggesztés logolása sikertelen:', err.message);
  }
}

// A leállás alatt (az előző futás utolsó élet-jele óta) belépett tagok utólag végigmennek a belépési folyamaton.
async function reconcileMissedJoins() {
  const since = raidGuard.missedSince();
  if (!since) return;
  const guild = client.guilds.cache.get(process.env.GUILD_ID ?? '');
  if (!guild) return;
  await ensureMemberDirectory(guild);
  const suspendedRole = await resolveSuspendedRole(guild);
  let handled = 0;
  for (const member of guild.members.cache.values()) {
    if (member.user?.bot || (member.joinedTimestamp ?? 0) <= since || raidGuard.isHeld(member.id)) continue;
    const alreadyHandled = APPROVED_ROLE_IDS.some((roleId) => member.roles.cache.has(roleId))
      || (suspendedRole && member.roles.cache.has(suspendedRole.id));
    if (alreadyHandled) continue;
    await admitNewMember(member).catch((error) => console.warn(`Kimaradt belépő feldolgozása sikertelen (${member.id}): ${error.message}`));
    handled += 1;
  }
  if (handled) console.warn(`Raid-védelem: ${handled} leállás alatt belépett tag utólag feldolgozva.`);
}

client.on(Events.GuildMemberAdd, async (member) => {
  try {
    if (!member || !member.guild || member.user?.bot || !isAllowedGuildId(member.guild.id)) return;

    activityStats.recordMemberJoin(member);
    await inviteTracker.handleMemberAdd(member).catch(() => {});
    await raidGuard.noteJoin(member).catch((err) => console.warn(`Raid-védelem hiba (belépő számolása): ${err.message}`));
    await admitNewMember(member);
  } catch (err) {
    console.error('GuildMemberAdd suspension hiba:', err);
  }
});

// Szabályzat-elfogadás (Membership Screening): az elfogadás után kapja meg az alaprangot a tag.
client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
  try {
    if (!newMember?.guild || newMember.user?.bot || !isAllowedGuildId(newMember.guild.id)) return;
    if (oldMember?.partial || oldMember?.pending !== true || newMember.pending !== false) return;
    // A friss fiók a belépéskor már megkapta a Felfüggesztett rangot, azt az időzítő / sweep engedi el.
    if (getAccountAgeMs(newMember) < ACCOUNT_MIN_AGE_MS) return;
    await grantMemberAccess(newMember);
  } catch (err) {
    console.error('GuildMemberUpdate (szabályzat-elfogadás) hiba:', err);
  }
});

client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
  nukeGuard.handleAuditEntry(entry, guild).catch((error) => console.warn(`Anti-nuke hiba: ${error.message}`));
});

client.on(Events.GuildMemberRemove, async (member) => {
  try {
    if (!member || !member.guild || member.user?.bot) return;
    activityStats.recordMemberLeave(member);
    await inviteTracker.handleMemberRemove(member).catch(() => {});
  } catch (err) {
    console.error('GuildMemberRemove invite tracker hiba:', err);
  }
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  try {
    activityStats.handleVoiceStateUpdate(oldState, newState);
  } catch (error) {
    console.warn(`Aktivitás-statisztika voice hiba: ${error.message}`);
  }
  voiceTracker.handleVoiceStateUpdate(oldState, newState).catch((error) => {
    console.error(`Voice tracker error: ${error.message}`);
    runtimeState?.noteIssue('error', 'voice_tracker', `Voice tracker error: ${error.message}`, {
      stack: error?.stack ?? null,
      guildId: newState?.guild?.id ?? oldState?.guild?.id ?? null,
    });
  });
  tempVoiceManager.handleVoiceStateUpdate(oldState, newState).catch((error) => {
    console.error(`Temp voice manager error: ${error.message}`);
    runtimeState?.noteIssue('error', 'temp_voice_manager', `Temp voice manager error: ${error.message}`, {
      stack: error?.stack ?? null,
      guildId: newState?.guild?.id ?? oldState?.guild?.id ?? null,
    });
  });
});

client.on(Events.ChannelDelete, (channel) => {
  tempVoiceManager.handleChannelDelete(channel).catch(() => {});
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (!isAllowedGuildId(interaction.guildId ?? null)) {
      const payload = {
        content: 'Ez a bot csak a Counter-Strike 2 Hungary szerveren használható.',
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.isRepliable?.()) {
        await sendInteractionPayload(interaction, payload);
      }
      if (interaction.guild) {
        await leaveIfNotAllowed(interaction.guild, 'interaction');
      }
      return;
    }

    if (shouldRateLimitInteraction(interaction)) {
      const payload = {
        content: 'Túl sok kérés rövid időn belül. Kérlek várj pár másodpercet, majd próbáld újra.',
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.isRepliable?.()) {
        await sendInteractionPayload(interaction, payload);
      }
      return;
    }

    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && lfgManager.isLfgInteraction(interaction)) {
      await lfgManager.handleInteraction(interaction).catch((error) => {
        if (!isIgnorableInteractionError(error)) {
          console.error(`Csapatkereső hiba: ${error.message}`);
          if (interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) {
            interaction.reply({ content: 'Hiba történt. Próbáld meg újra kicsit később.', flags: MessageFlags.Ephemeral }).catch(() => {});
          }
        }
      });
      return;
    }

    if (interaction.isMessageComponent() && selfRoles.isSelfRoleInteraction(interaction)) {
      await selfRoles.handleInteraction(interaction).catch((error) => {
        if (!isIgnorableInteractionError(error)) {
          console.error(`Rangválasztó hiba: ${error.message}`);
        }
      });
      return;
    }

    // Az /admin válaszain lévő gombok, menük és űrlapok (taginfó-panel, lapozás, megerősítés).
    const adminCommand = client.commands.get('admin');
    if ((interaction.isMessageComponent() || interaction.isModalSubmit())
      && adminCommand?.isAdminComponent?.(interaction.customId)) {
      await adminCommand.handleComponent(interaction).catch((error) => {
        if (!isIgnorableInteractionError(error)) {
          console.error(`Admin panel hiba: ${error.message}`);
        }
      });
      return;
    }

    if (interaction.isButton()) {
      if (nukeGuard.isNukeButton(interaction.customId)) {
        await nukeGuard.handleButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Anti-nuke gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      if (raidGuard.isRaidButton(interaction.customId)) {
        await raidGuard.handleButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Raid-riasztás gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      if (securityGuard.isGuardButton(interaction.customId)) {
        await securityGuard.handleButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Biztonsági riasztás gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      if (ticketManager.isTicketButton(interaction.customId)) {
        await ticketManager.handleButton(interaction).catch((error) => {
          if (error?.message?.includes('Unknown Message')) {
            return;
          }
          console.error(`Ticket button hiba: ${error.message}`);
        });
        return;
      }

      if (cs2NewsService.isNewsButton(interaction.customId)) {
        await cs2NewsService.handleButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`CS2 hír gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      if (interaction.customId?.startsWith('giveaway:join:')) {
        await giveawayManager.handleButton(interaction).catch((error) => {
          console.error(`Giveaway button hiba: ${error.message}`);
          if (!interaction.replied && !interaction.deferred) {
            interaction.reply({ content: 'Hiba történt. Próbáld újra!', flags: MessageFlags.Ephemeral }).catch(() => {});
          }
        });
        return;
      }
      return;
    }

  if (interaction.isAnySelectMenu?.()) {
    const handled = await tempVoiceManager.handleControlInteraction(interaction);
    if (handled) {
      return;
    }
  } else if (interaction.isStringSelectMenu()) {
    const handled = await tempVoiceManager.handleControlInteraction(interaction);
    if (handled) {
      return;
    }
  }

  if (interaction.isAutocomplete()) {
    const command = client.commands.get(interaction.commandName);
    if (command?.autocomplete) {
      try {
        await command.autocomplete(interaction);
      } catch (error) {
        if (!isIgnorableInteractionError(error)) {
          console.error(`Autocomplete hiba ${interaction.commandName}: ${error.message}`);
          runtimeState?.noteIssue('warn', 'autocomplete', `Autocomplete hiba ${interaction.commandName}: ${error.message}`, {
            commandName: interaction.commandName,
            stack: error?.stack ?? null,
          });
        }
      }
    } else {
      await interaction.respond([]).catch(() => {});
    }
    return;
  }

    if (interaction.isModalSubmit()) {
      const handled = await tempVoiceManager.handleControlInteraction(interaction);
      if (handled) {
        return;
      }
      if (ticketManager.isTicketModal(interaction.customId)) {
        await ticketManager.handleModal(interaction).catch((error) => {
          if (error?.message?.includes('Unknown Message')) {
            return;
          }
          console.error(`Ticket modal hiba: ${error.message}`);
        });
      }
      return;
    }

    if (!interaction.isChatInputCommand()) {
      return;
    }

    const command = client.commands.get(interaction.commandName);
    if (!command) {
      await sendInteractionPayload(interaction, {
        content: 'Ismeretlen parancs.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const inputError = validateCommandInput(interaction);
    if (inputError) {
      const payload = { content: inputError, flags: MessageFlags.Ephemeral };
      await sendInteractionPayload(interaction, payload);
      return;
    }

    const remainingMs = getCommandRateLimitRemaining(interaction, interaction.commandName, command);
    if (remainingMs > 0) {
      const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      const payload = {
        content: `Túl gyorsan használod ezt a parancsot. Várj még ${remainingSeconds} másodpercet.`,
        flags: MessageFlags.Ephemeral,
      };
      await sendInteractionPayload(interaction, payload);
      return;
    }

    activityStats.recordCommand(interaction);
    const commandStartedAt = Date.now();
    const concurrencyKey = getConcurrentCommandExecutionKey(interaction, interaction.commandName, command);
    if (concurrencyKey) {
      const active = activeCommandExecutions.get(concurrencyKey);
      if (active) {
        await sendInteractionPayload(interaction, {
          content: command.busyMessage ?? 'Ez a parancs nálad már fut. Várd meg, amíg befejeződik.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    commandUsageLog.record(interaction);
    const executionToken = Symbol(`command:${interaction.commandName}:${interaction.id}`);
    if (concurrencyKey) {
      activeCommandExecutions.set(concurrencyKey, {
        token: executionToken,
        commandName: interaction.commandName,
        startedAt: commandStartedAt,
        userId: interaction.user?.id ?? null,
        guildId: interaction.guildId ?? null,
      });
    }

    let commandInteraction = interaction;
    try {
      commandInteraction = wrapCommandInteraction(interaction, command);
      const commandExecution = Promise.resolve()
        .then(() => command.execute(commandInteraction))
        .finally(() => {
          releaseActiveCommandExecution(concurrencyKey, executionToken);
        });

      await withTimeout(
        commandExecution,
        getCommandExecutionTimeoutMs(command, interaction),
        `Command ${interaction.commandName}`,
      );

      const durationMs = Date.now() - commandStartedAt;
      if (durationMs >= getSlowCommandWarnMs(command, interaction)) {
        const message = `Lassu parancs vegrehajtas: ${interaction.commandName} (${durationMs}ms)`;
        console.warn(message);
        runtimeState?.noteIssue('warn', 'slow_command', message, {
          commandName: interaction.commandName,
          durationMs,
          userId: interaction.user?.id ?? null,
          guildId: interaction.guildId ?? null,
        });
        noteCommandHealthEvent('slow', {
          commandName: interaction.commandName,
          durationMs,
        });
      }
    } catch (error) {
      const durationMs = Date.now() - commandStartedAt;
      if (!isIgnorableInteractionError(error)) {
        console.error(`Command execution failed for ${interaction.commandName}: ${error.message}`);
        runtimeState?.noteIssue('error', 'command_execution', `Command execution failed for ${interaction.commandName}: ${error.message}`, {
          commandName: interaction.commandName,
          durationMs,
          stack: error?.stack ?? null,
          userId: interaction.user?.id ?? null,
          guildId: interaction.guildId ?? null,
        });
      }
      if (error?.code === 'ASYNC_OPERATION_TIMEOUT') {
        noteCommandHealthEvent('timeout', {
          commandName: interaction.commandName,
          durationMs,
        });
      }
      const replyOptions = {
        content: error?.code === 'ASYNC_OPERATION_TIMEOUT'
          ? 'A parancs túl sokáig futott, ezért megszakítottam. Próbáld meg újra kicsit később.'
          : 'Hiba történt a parancs futtatásakor. Kérlek próbáld meg később.',
        flags: MessageFlags.Ephemeral,
      };

      await sendInteractionPayload(commandInteraction, replyOptions);
      if (error?.code === 'ASYNC_OPERATION_TIMEOUT') {
        commandInteraction?.[COMMAND_INTERACTION_CONTROL]?.suppressReplies?.();
      }
    }
  } catch (error) {
    if (!isIgnorableInteractionError(error)) {
      console.error(`Interaction handler error: ${error.message}`);
      runtimeState?.noteIssue('error', 'interaction_handler', `Interaction handler error: ${error.message}`, {
        stack: error?.stack ?? null,
        interactionType: interaction?.type ?? null,
        commandName: interaction?.commandName ?? null,
        userId: interaction?.user?.id ?? null,
        guildId: interaction?.guildId ?? null,
      });
    }
    const replyOptions = {
      content: 'Hiba történt a parancs feldolgozásakor. Kérlek próbáld meg később.',
      flags: MessageFlags.Ephemeral,
    };

    if (interaction.isRepliable()) {
      await sendInteractionPayload(interaction, replyOptions);
    }
  }
});

loginTimeoutHandle = setTimeout(() => {
  if (client.isReady?.()) {
    return;
  }
  const statusValue = client.ws?.status;
  const statusName = resolveWsStatusName(statusValue);
  logStartupStatus('warn', 'Discord ready jel késik', `ws=${statusName}, timeout=${LOGIN_READY_TIMEOUT_MS}ms`);
  runtimeState?.noteIssue('warn', 'discord_ready_timeout', `Discord nem lett ready ${LOGIN_READY_TIMEOUT_MS}ms utan (ws status=${statusName})`, {
    timeoutMs: LOGIN_READY_TIMEOUT_MS,
    statusName,
    statusValue,
  });
  if (LOGIN_TIMEOUT_RESTART) {
    requestProcessRestart(`discord_ready_timeout_${statusName}`);
  }
}, LOGIN_READY_TIMEOUT_MS);
if (typeof loginTimeoutHandle.unref === 'function') {
  loginTimeoutHandle.unref();
}

client.login(process.env.DISCORD_TOKEN)
  .catch((error) => {
    logStartupStatus('error', 'Discord login sikertelen', error?.message ?? String(error));
    runtimeState?.noteIssue('error', 'discord_login_failed', `Discord login failed: ${error?.message ?? error}`, {
      stack: error?.stack ?? null,
    });
    requestProcessRestart('discord_login_failed');
  });







