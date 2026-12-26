require('dotenv').config();
// Elsőként: egyeznek-e a szerver fájljai a GitHubról telepített változattal (lásd services/deployIntegrity.js).
const deployIntegrity = require('./services/deployIntegrity').reportDeployIntegrity();
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const {
  ChannelType,
  Client,
  Collection,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  MessageType,
  Partials,
  ActivityType,
  Status,
  PermissionFlagsBits,
} = require('discord.js');
const LogManager = require('./services/logManager');
const registerLogEvents = require('./services/registerLogEvents');
const { buildMemberLogMessage } = require('./services/memberLogCard');
const VoiceTracker = require('./voiceTracker');
const GiveawayManager = require('./giveawayManager');
const eventAnnouncement = require('./services/eventAnnouncement');
const eventLastCall = require('./services/eventLastCall');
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
  getJsonState,
  getTrackedDatabaseEntries,
  initDatabase,
  isDatabaseUnavailableError,
  setJsonState,
} = require('./database');
const TempVoiceManager = require('./tempVoiceManager');
const Cs2NewsService = require('./services/cs2NewsService');
const CrateService = require('./services/crateService');
const CreditAllocator = require('./services/creditAllocator');
const { ensureVipReward, VIP_ROLE_ID } = require('./services/vipReward');
const { handleVipRoleGain } = require('./services/vipWelcome');
const { seasonalStatusText } = require('./services/seasonDecor');
const { handleTeammateSearchMessage } = require('./services/teammateSearchRouter');
const {
  collectMessageText,
  extractInviteCodes,
} = require('./services/messageContent');
const { rolePingLedger } = require('./services/rolePingLedger');
const InviteTracker = require('./services/inviteTracker');
const RestMonitor = require('./services/restMonitor');
const RuntimeState = require('./services/runtimeState');
const StatusNotifier = require('./services/statusNotifier');
const DatabaseBackupService = require('./services/databaseBackupService');
const { runRequestedRestore } = require('./services/databaseRestore');
const { offsiteBackupFromEnv } = require('./services/offsiteBackup');
const { Heartbeat } = require('./services/heartbeat');
const { ErrorReporter } = require('./services/errorReporter');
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
const { ArenaServerService, arenaPromoText } = require('./services/arenaServer');
const { ArenaRatings } = require('./services/arenaRatings');
const { ArenaLogIngest } = require('./services/arenaLog');
const { ArenaLogReceiver } = require('./services/arenaLogReceiver');
const { ArenaAdmins } = require('./services/arenaAdmins');
const { ArenaChallenges } = require('./services/arenaChallenges');
const { CardEditorRelay } = require('./services/cardEditorRelay');
const { SteamLinkRelay } = require('./services/steamLinkRelay');
const inventoryPanel = require('./services/inventoryPanel');
const eventLeaderboard = require('./leaderboards/event');
const { LEADERBOARD_BUTTON_ID: EVENT_LEADERBOARD_BUTTON_ID } = require('./commands/event');
const { ArenaWebsiteSync } = require('./services/arenaWebsite');
const { ArenaPresence } = require('./services/arenaPresence');
const { ArenaReports } = require('./services/arenaReports');
const { ArenaAdminLog } = require('./services/arenaAdminLog');
const { ArenaSiteStats } = require('./services/arenaSiteStats');
const { ArenaStreakRewards, ArenaWeeklyKings } = require('./services/arenaStreaks');
const { withHungarianNames } = require('./services/commandLocales');
const { buildSecurityHoldMessage } = require('./services/securityNotice');
const { sendProfileLevelUpNotification } = require('./services/levelUpNotification');
const { initLevelRoles, restoreMemberLevelRole } = require('./services/levelRoles');
const { initCommandAccess, FOADMIN_ROLE_IDS } = require('./services/commandAccess');
const { moderationEvents } = require('./services/moderationService');
const { withTimeout } = require('./services/asyncUtils');
const { ensureMemberDirectory } = require('./services/memberDirectory');
const {
  APPROVED_ROLE_IDS,
  assignApprovedRoles,
  canBotManageRole,
  resolveSuspendedRole,
} = require('./services/accountQuarantine');
// Az index.js-ből kiemelt, önálló modulok (szó szerint áthelyezett kód).
const {
  getMemoryUsageSnapshot,
  formatMemoryUsageSnapshot,
  resolveWsStatusName,
  describeShardCloseCode,
  normalizeDisconnectReason,
  describeReconnectCause,
  recordGatewayDebugMessage,
  getRecentGatewayDebugSummary,
  isDiscordRequestedResumeReconnect,
  isLowSignalCurrentStateReconnect,
  formatShardDiagnostics,
} = require('./services/gatewayDiagnostics');
const {
  isIgnorableInteractionError,
  COMMAND_INTERACTION_CONTROL,
  wrapCommandInteraction,
  sendInteractionPayload,
} = require('./services/interactionReplies');
const {
  TEXT_XP_MIN,
  TEXT_XP_MAX,
  TEXT_COOLDOWN_MS,
  TEXT_MIN_NORMALIZED_LENGTH,
  TEXT_DUPLICATE_WINDOW_MS,
  VOICE_XP_PER_MINUTE,
  VOICE_MIN_ELIGIBLE_MS,
  AFK_CHANNEL_IDS,
  REQUIRED_ENV,
  DISCORD_DEBUG,
  DISCORD_GATEWAY_DEBUG,
  parseSnowflake,
  TEXT_CHANNEL_MULTIPLIERS,
  VOICE_CHANNEL_MULTIPLIERS,
  CREDIT_POOL_PER_HOUR,
  CREDIT_TEXT_WEIGHT,
  CREDIT_VOICE_WEIGHT,
  CREDIT_WEIGHT_CAP,
  CREDIT_PAYOUT_INTERVAL_MS,
  CREDIT_PAYOUT_INITIAL_DELAY_MS,
  TICKET_LOG_CHANNEL_ID,
  ARENA_REPORT_CHANNEL_ID,
  TEMP_VOICE_LOBBY_CHANNEL_ID,
  TEMP_VOICE_CATEGORY_ID,
  TEMP_VOICE_LOG_CHANNEL_ID,
  TEMP_VOICE_JSON_MIRROR,
  TEMP_VOICE_VIP_LOBBY_CHANNEL_ID,
  TEMP_VOICE_VIP_CATEGORY_ID,
  TEMP_VOICE_VIP_NAME_PREFIX,
  TEMP_VOICE_VIP_USER_LIMIT,
  LOG_CHANNEL_ID,
  BOT_STATUS_CHANNEL_ID,
  BOT_STATUS_NOTIFIER_ENABLED,
  EFFECTIVE_LOG_CATEGORY_CHANNELS,
  TEMP_VOICE_NAME_PREFIX,
  TEMP_VOICE_USER_LIMIT,
  TEMP_VOICE_COOLDOWN_MS,
  TEMP_VOICE_LOBBY_TIMEOUT_MS,
  TEMP_VOICE_CHANNEL_FETCH_TTL_MS,
  TEMP_VOICE_EMPTY_CLEANUP_DELAY_MS,
  SUPPORT_ROLE_IDS,
  resolvedMaxOpenTickets,
  REST_MONITOR_SUMMARY_INTERVAL_MS,
  REST_MONITOR_TOP_ROUTES,
  REST_MONITOR_WRITE_FILE,
  REST_MONITOR_CONSOLE_LOGS,
  REST_MONITOR_CONSOLE_RATE_LIMIT,
  REST_MONITOR_CONSOLE_SUMMARY,
  REST_MONITOR_CONSOLE_INVALID_WARNING,
  REST_MONITOR_MAX_SIZE_BYTES,
  REST_MONITOR_MAX_BACKUPS,
  DATABASE_BACKUP_ENABLED,
  DATABASE_BACKUP_INTERVAL_MS,
  DATABASE_BACKUP_RETENTION,
  CS2_NEWS_STATE_WRITE_FILE,
  RUNTIME_STATE_WRITE_FILE,
  RUNTIME_STATE_UPDATE_INTERVAL_MS,
  WATCHDOG_ENABLED,
  WATCHDOG_INTERVAL_MS,
  WATCHDOG_MAX_EVENT_LOOP_LAG_MS,
  WATCHDOG_MAX_EVENT_LOOP_STRIKES,
  WATCHDOG_MAX_DISCONNECTED_MS,
  WATCHDOG_RESTART_ON_DISCONNECT,
  WATCHDOG_MAX_RSS_MB,
  SLOW_COMMAND_WARN_MS,
  COMMAND_HEALTH_RESTART_ENABLED,
  COMMAND_HEALTH_WINDOW_MS,
  COMMAND_TIMEOUT_RESTART_THRESHOLD,
  SLOW_COMMAND_RESTART_THRESHOLD,
  MYSQL_WATCHDOG_RESTART_ON_QUEUE_PRESSURE,
  MYSQL_WATCHDOG_QUEUED_RESTART_THRESHOLD,
  MYSQL_WATCHDOG_REJECTED_DELTA_RESTART_THRESHOLD,
  MYSQL_WATCHDOG_STARTUP_GRACE_MS,
  WATCHDOG_MEMORY_WARN_MB,
  WATCHDOG_MEMORY_WARN_COOLDOWN_MS,
  SHARD_RECONNECT_LOG_WINDOW_MS,
  BENIGN_SHARD_RECONNECT_LOG_INTERVAL_MS,
  BENIGN_SHARD_RECONNECT_BURST_WINDOW_MS,
  BENIGN_SHARD_RECONNECT_BURST_THRESHOLD,
  TEMP_VOICE_MEMORY_PRESSURE_BYTES,
  TEMP_VOICE_RESTART_ON_MEMORY_PRESSURE,
  LOGIN_READY_TIMEOUT_MS,
  LOGIN_TIMEOUT_RESTART,
  WELCOME_TICKET_CHANNEL_ID,
  BOT_STATUS_TEXT,
  DEFAULT_BOT_STATUS_TEXT,
  REGISTER_GLOBAL_COMMANDS,
  GLOBAL_COMMAND_NAMES,
  RESTRICT_GUILD_ID,
  ACCOUNT_MIN_AGE_DAYS,
  ACCOUNT_MIN_AGE_MS,
  QUARANTINE_LOG_CHANNEL_ID,
  SUSPENSION_SWEEP_INTERVAL_MS,
  MAX_SUSPENSION_TIMER_MS,
} = require('./services/botConfig');
// A ticketnyitó szoba (a ticketpanel és a biztonsági felfüggesztésről szóló privát üzenet gombja is ide visz).
const TICKET_PANEL_CHANNEL_ID = parseSnowflake(process.env.TICKET_PANEL_CHANNEL_ID) ?? WELCOME_TICKET_CHANNEL_ID ?? null;
const {
  shouldRateLimitInteraction,
  getCommandRateLimitRemaining,
  getCommandExecutionTimeoutMs,
  getSlowCommandWarnMs,
  getConcurrentCommandExecutionKey,
  validateCommandInput,
} = require('./services/commandLimits');
const { createGuildPolicy } = require('./services/homeGuild');
const { recoverOpenStakes } = require('./services/stakeLedger');
const { replyToStaleComponent } = require('./services/staleComponents');
const { getCommandChannelError } = require('./services/commandChannels');
const {
  isSpamFilterExempt,
  shouldDeleteSpamMessage,
} = require('./services/spamFilter');
const {
  setInviteModerationClient,
  shouldIgnoreDiscordInviteModeration,
  handleDiscordInviteViolation,
} = require('./services/inviteModeration');


function isMissingPermissionsError(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 50013) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('missing permissions')
    || message.includes('missing access');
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

  const flushPromise = flushBeforeExit();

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
  return Promise.allSettled([
    activityStats.flush(),
    commandUsageLog.flush(),
    rolePingLedger.flush(),
    giveawayManager.activity.flush(),
  ]);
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

// Kilépés előtt minden memóriában gyűlt adat mentése. Időkorlátos: egy elérhetetlen adatbázis nem tarthatja fel a kilépést.
async function flushBeforeExit() {
  const save = async () => {
    // Egymástól függetlenül: egyik hibája vagy lassúsága sem tarthatja vissza a többit.
    await Promise.allSettled([
      flushPendingLogData,
      flushPendingStats,
      () => arenaPresence.flush(),
      () => {
        // A hangszobákban ülők utolsó körük óta bent töltött ideje.
        voiceTracker.stop();
        return voiceTracker.runTick();
      },
      () => runtimeState?.writeNow(),
      () => errorReporter.flush(),
    ].map(async (step) => step()));
    await flushDatabase();
  };
  let timer;
  await Promise.race([
    save().catch((error) => console.error(`Mentés leállás előtt sikertelen: ${error.message}`)),
    new Promise((resolve) => { timer = setTimeout(resolve, SHUTDOWN_FLUSH_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer);
}

// Rendezett leállás (SIGTERM / SIGINT, pl. telepítéskor): az időzítők megállnak, minden adat mentődik, és a bot kilép. Kilépés
// nélkül a szerverpanel várna, majd erővel állítaná le a folyamatot, akár mentés közben.
let shutdownStarted = false;
function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`Leállás (${signal}): mentés, majd kilépés.`);
  stopRuntimeWatchdog();
  databaseBackupService?.stop?.();
  runtimeState?.stop(signal);
  for (const service of [
    activityStats, commandUsageLog, websiteSync, cardEditor, steamLinkRelay, arenaWebsite, arenaServer, arenaLogReceiver,
    arenaPresence, arenaChallenges, arenaReports, lfgManager, raidGuard, nukeGuard, backupHealth, heartbeat,
  ]) {
    try {
      service.stop();
    } catch (error) {
      console.error(`Egy szolgáltatás leállítása sikertelen: ${error.message}`);
    }
  }
  arenaRatings.stopRetention();
  arenaRatings.stopSeasonWatch();
  // Ha a Discord-kapcsolat bontása elakadna, akkor is kilép.
  setTimeout(() => process.exit(0), SHUTDOWN_FLUSH_TIMEOUT_MS + 3_000).unref();
  void flushBeforeExit()
    .then(() => client.destroy())
    .catch(() => {})
    .finally(() => process.exit(0));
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

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('beforeExit', () => {
    databaseBackupService?.stop?.();
    runtimeState?.stop('beforeExit');
    void flushDatabase().catch((error) => {
      console.error(`Adatbázis flush sikertelen kilépés előtt: ${error.message}`);
    });
  });
}

const TEMP_VOICE_CONFIG_PATH = path.join(__dirname, '..', 'data', 'tempVoiceConfigs.json');
const TEMP_VOICE_FIXED_CONFIG_PATH = path.join(__dirname, '..', 'data', 'tempVoiceConfigs.fixed.json');
const TEMP_VOICE_OWNER_PREFS_PATH = path.join(__dirname, '..', 'data', 'tempVoiceOwnerPrefs.json');
const CRATE_CONFIG_PATH = (() => {
  const raw = process.env.CRATE_CONFIG_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'crates.json');
})();
const REST_MONITOR_LOG_PATH = (() => {
  const raw = process.env.REST_MONITOR_LOG_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'restMonitor.log');
})();
const DATABASE_BACKUP_PATH = (() => {
  const raw = process.env.DATABASE_BACKUP_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'backups', 'database');
})();
const RUNTIME_STATE_PATH = (() => {
  const raw = process.env.RUNTIME_STATE_PATH?.trim();
  return raw ? path.resolve(raw) : path.join(__dirname, '..', 'data', 'runtime-state.json');
})();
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
// Az ennél régebbi üzenetek gombjait az előző futás küldte (services/staleComponents.js).
const PROCESS_STARTED_AT = Date.now() - process.uptime() * 1000;
const SHUTDOWN_FLUSH_TIMEOUT_MS = 10_000;
let loginTimeoutHandle = null;
let runtimeState = null;
const errorReporter = new ErrorReporter({ dsn: process.env.SENTRY_DSN, release: deployIntegrity.commit });
let statusNotifier = null;
const shardReconnectLogState = new Map();
const shardDisconnectState = new Map();
const benignShardReconnectState = new Map();
const passiveShardReconnectState = new Map();
const activeCommandExecutions = new Map(); // key -> { token, commandName, startedAt, userId, guildId }
const commandHealthEvents = []; // recent slow/timeout command events for self-healing restart decisions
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

// A bot állapota: egyéni állapot („Játszik:” előtag nélkül), alapból „🌐 cs2hun.hu”. A kliens indítási beállításában
// van, így a Discord minden bejelentkezéskor megkapja: egy teljes újracsatlakozás (új munkamenet) után sem tűnik el.
// Télen (nov. 15. – jan. 6., seasonDecor.js) az alap szöveg helyett „❄️ Téli szezon · cs2hun.hu”, decemberben
// „🎄 Boldog karácsonyt! · cs2hun.hu”, dec. 27-től „🎆 Boldog új évet! · cs2hun.hu”; saját BOT_STATUS_TEXT-hez nem nyúl.
// 2026-12-01 óta (a tulajdonos kérése: az 1v1 aréna IP-címét kell promóznunk) ha az 1v1 szerver be van állítva
// (ARENA_SERVER_ADDRESS), az évszakos szöveg helyett „1v1 Aréna · <cím>”, fent lévő játékosoknál „1v1 · 5/20 · <cím>”.
let presenceArena = null;
function buildBotPresence() {
  const promo = BOT_STATUS_TEXT === DEFAULT_BOT_STATUS_TEXT
    ? arenaPromoText(process.env.ARENA_SERVER_ADDRESS, presenceArena?.getStatus?.())
    : null;
  const text = promo ?? seasonalStatusText(BOT_STATUS_TEXT, DEFAULT_BOT_STATUS_TEXT);
  return {
    status: 'online',
    activities: text
      ? [{ type: ActivityType.Custom, name: 'Custom Status', state: text }]
      : [],
  };
}

// Az állapotszöveg percenként frissül (az 1v1 létszáma miatt), de csak akkor küldjük el, ha változott.
let botPresenceText = buildBotPresence().activities[0]?.state ?? null;
const botPresenceTimer = setInterval(() => {
  const next = buildBotPresence();
  const text = next.activities[0]?.state ?? null;
  if (text === botPresenceText || !client?.user) return;
  botPresenceText = text;
  try {
    client.user.setPresence(next);
  } catch (error) {
    console.warn(`Állapotszöveg frissítése nem sikerült: ${error.message}`);
  }
}, 60_000);
botPresenceTimer.unref?.();

const client = new Client({
  presence: buildBotPresence(),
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
setInviteModerationClient(client);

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
// Külső szolgáltatások (docs/kulso-szolgaltatasok.md): mindegyik csak akkor működik, ha a .env-ben be van állítva.
const offsiteBackup = offsiteBackupFromEnv();
const heartbeat = new Heartbeat({
  botUrl: process.env.HEALTHCHECK_BOT_URL,
  backupUrl: process.env.HEALTHCHECK_BACKUP_URL,
  isAlive: () => client.isReady() && !restartScheduled,
});
const databaseBackupService = new DatabaseBackupService({
  offsite: offsiteBackup,
  onFinished: (ok) => heartbeat.backupFinished(ok),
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
    onIssue: (level, category, message, details) => errorReporter.capture({
      level, category, message, stack: details?.stack ?? null, commandName: details?.commandName ?? null,
    }),
    getExtraState: () => ({
      database: getDatabaseRuntimeInfo(),
      // Parancshasználat (óránként frissül): a telepítési napló kiírja, hogy látsszon, mit használnak és mit nem.
      commandUsage: client.commandUsageLog?.getCachedSummary?.() ?? null,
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
      deployIntegrity,
    }),
  });
  runtimeState.start();
  if (deployIntegrity.status === 'mismatch') {
    runtimeState.noteIssue('error', 'deploy_integrity', 'A szerver fájljai nem egyeznek a GitHubról telepített változattal.', {
      commit: deployIntegrity.commit,
      changed: deployIntegrity.changed,
      missing: deployIntegrity.missing,
      extra: deployIntegrity.extra,
    });
  }
}

const giveawayManager = new GiveawayManager(client, {
  // Az aktivitási nyereményjáték ugyanazokkal a szabályokkal számolja az üzeneteket, mint az XP.
  activityRules: {
    minLength: TEXT_MIN_NORMALIZED_LENGTH,
    cooldownMs: TEXT_COOLDOWN_MS,
    duplicateWindowMs: TEXT_DUPLICATE_WINDOW_MS,
  },
});
client.giveawayManager = giveawayManager;
const ticketManager = new TicketManager(client, {
  guildId: process.env.GUILD_ID ?? null,
  // A panel a ticketnyitó csatornába kerül (ugyanoda mutat az üdvözlő üzenet linkje is).
  panelChannelId: TICKET_PANEL_CHANNEL_ID ?? undefined,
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
// és a 4. figyelmeztetés utáni kitiltás jóváhagyása (az /admin warn hívja a client.nukeGuard-on keresztül).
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
// A közösségi 1v1 aréna szerver (docs/1v1-szerver.md): ELO a játékszerver naplójából, állapotkártya és a weboldal
// 1v1 oldala (az /1v1 parancs 2026-11-18-án megszűnt).
const arenaRatings = new ArenaRatings({
  guildId: process.env.GUILD_ID ?? null,
  pairDailyLimit: process.env.ARENA_ELO_PAIR_DAILY_LIMIT,
  minDuels: process.env.ARENA_TOPLIST_MIN_DUELS,
  retentionDays: process.env.ARENA_DUEL_RETENTION_DAYS,
  // ELO-szezonok (a tulajdonos döntése, 2026-11-13): az 1. szezon 2026-12-01 0:00-kor indul, a tesztidőszak archiválva;
  // a váltás előtt adatbázis-mentés.
  season: process.env.ARENA_SEASON,
  seasonStart: process.env.ARENA_SEASON_START ?? '',
  backup: (reason) => databaseBackupService.runBackup(reason),
  // Győzelmi sorozat ELO nélkül (a tulajdonos döntése, 2026-12-08): a mérföldkövekért kredit, napi kerettel
  // (src/services/arenaStreaks.js).
  streakRewards: new ArenaStreakRewards({
    guildId: process.env.GUILD_ID ?? null,
    credits: process.env.ARENA_STREAK_CREDITS,
    dailyCap: process.env.ARENA_STREAK_CREDIT_DAILY_CAP,
  }),
});
client.arenaRatings = arenaRatings;
// A heti sorozat- és fejlövéskirály: hétfőn a Discordon (alapból az 1v1 állapotkártya csatornájában), jutalommal, és a
// weboldalon.
const arenaWeeklyKings = new ArenaWeeklyKings(client, {
  guildId: process.env.GUILD_ID ?? null,
  channelId: process.env.ARENA_WEEKLY_CHANNEL_ID || process.env.ARENA_STATUS_CHANNEL_ID,
  ratings: arenaRatings,
  credits: process.env.ARENA_WEEKLY_KING_CREDITS,
  pageUrl: process.env.ARENA_PAGE_URL,
});
client.arenaWeeklyKings = arenaWeeklyKings;
// A /kihívás sorozatai (1v1 a CS2 szerveren, kreditre): a letét és az állás; minden rögzített párbaj beleszámít.
const arenaChallenges = new ArenaChallenges({ guildId: process.env.GUILD_ID ?? null });
client.arenaChallenges = arenaChallenges;
arenaRatings.onDuelRecorded((duel) => arenaChallenges.onDuel(duel));
// A jelenlét és a játékidő (a plugin 3 mp-enkénti jelzéséből, arena_playtime), és a weboldal statisztikái (a párbajnapló
// memóriás 7 napos ablaka): a weboldal élő adata és pillanatképe használja őket.
const arenaPresence = new ArenaPresence({ guildId: process.env.GUILD_ID ?? null });
client.arenaPresence = arenaPresence;
const arenaSiteStats = new ArenaSiteStats({ ratings: arenaRatings, guildId: process.env.GUILD_ID ?? null });
client.arenaSiteStats = arenaSiteStats;
// A játékosok jelentései a szerverről (/report): kártya az adminoknak a 🗒️┃ticket csatornában.
const arenaReports = new ArenaReports(client, {
  guildId: process.env.GUILD_ID ?? null,
  channelId: ARENA_REPORT_CHANNEL_ID,
  roleIds: SUPPORT_ROLE_IDS,
  ratings: arenaRatings,
  presence: arenaPresence,
  connectUrl: process.env.ARENA_CONNECT_URL,
});
client.arenaReports = arenaReports;
const arenaLogReceiver = new ArenaLogReceiver({
  token: process.env.ARENA_LOG_TOKEN,
  // A Pterodactyl (Cybrancee) a szerver saját portját a SERVER_PORT változóban adja át.
  port: process.env.ARENA_LOG_PORT || process.env.SERVER_PORT,
  allowedIps: process.env.ARENA_LOG_ALLOWED_IPS,
  serverAddress: process.env.ARENA_SERVER_ADDRESS,
  ingest: new ArenaLogIngest({ ratings: arenaRatings, presence: arenaPresence }),
  // A játékszerver saját pluginjának olvasó végpontja (ELO a táblán, !elo, !top).
  api: arenaRatings,
  // A játékszerver adminjai a Discord-rangból és a Steam-összekötésből (/párosítás) (a CS2HUN plugin percenként kérdezi).
  admins: new ArenaAdmins(client, { guildId: process.env.GUILD_ID ?? null }),
  // A futó kihívások a pluginnak (párosítás) és a jelenlét (ki van a szerveren).
  challenges: arenaChallenges,
  presence: arenaPresence,
  reports: arenaReports,
  // A játékbeli adminpanel műveletei a bot adminnaplójába.
  adminLog: new ArenaAdminLog(client, { guildId: process.env.GUILD_ID ?? null }),
});
const arenaServer = new ArenaServerService(client, {
  ratings: arenaRatings,
  guildId: process.env.GUILD_ID ?? null,
  address: process.env.ARENA_SERVER_ADDRESS,
  statusChannelId: process.env.ARENA_STATUS_CHANNEL_ID,
  intervalMs: process.env.ARENA_POLL_INTERVAL_MS,
  title: process.env.ARENA_SERVER_TITLE,
  pageUrl: process.env.ARENA_PAGE_URL,
  connectUrl: process.env.ARENA_CONNECT_URL,
});
client.arenaServer = arenaServer;
// A plugin pályaváltáskor elküldi a szerver pályalistáját (a weboldal pályalistájához).
arenaLogReceiver.rotation = arenaServer;
presenceArena = arenaServer;
// A weboldal (cs2hun.pages.dev) élő számai és toplistája: néhány percenként feltöltött pillanatkép.
const websiteSync = new WebsiteSyncService(client, {
  guildId: process.env.GUILD_ID ?? null,
  url: process.env.WEBSITE_SYNC_URL,
  token: process.env.WEBSITE_SYNC_TOKEN,
  intervalMs: process.env.WEBSITE_SYNC_INTERVAL_MS,
  afkChannelIds: AFK_CHANNEL_IDS,
  hiddenUserIds: process.env.WEBSITE_HIDDEN_USER_IDS,
  presence: arenaPresence,
  siteStats: arenaSiteStats,
  weeklyKings: arenaWeeklyKings,
  runtimeState,
});
client.websiteSync = websiteSync;
// A weboldalas rangkártya-szerkesztő (cs2hun.hu/kartya): ugyanaz a cím és titok, mint a weboldal-szinkroné.
const cardEditor = new CardEditorRelay(client, {
  guildId: process.env.GUILD_ID ?? null,
  syncUrl: process.env.WEBSITE_SYNC_URL,
  token: process.env.WEBSITE_SYNC_TOKEN,
  editorUrl: process.env.CARD_EDITOR_URL,
  collectCardData: (guild, user, member) => require('./commands/profil').collectRankCardData(guild, user, member),
  // A weboldali játékosprofilból kért szerkesztőhöz (Steam-fiók → összekötött tag).
  ratings: arenaRatings,
  runtimeState,
});
client.cardEditor = cardEditor;
// A Discord–Steam párosítás (/párosítás, cs2hun.hu/parositas): Steam-bejelentkezéssel igazolt összekötés. Ugyanaz a cím
// és titok, mint a weboldal-szinkroné.
const steamLinkRelay = new SteamLinkRelay(client, {
  guildId: process.env.GUILD_ID ?? null,
  syncUrl: process.env.WEBSITE_SYNC_URL,
  token: process.env.WEBSITE_SYNC_TOKEN,
  pageUrl: process.env.STEAM_LINK_URL,
  runtimeState,
});
client.steamLinkRelay = steamLinkRelay;
// A weboldal élő adata (30 mp-enként: online, hangban, az 1v1 szerver, a friss párbajok) és a játékosprofilok
// (cs2hun.hu/jatekos/…, megosztási képpel): ugyanaz a cím és titok, mint a weboldal-szinkroné.
const arenaWebsite = new ArenaWebsiteSync(client, {
  guildId: process.env.GUILD_ID ?? null,
  syncUrl: process.env.WEBSITE_SYNC_URL,
  token: process.env.WEBSITE_SYNC_TOKEN,
  hiddenUserIds: process.env.WEBSITE_HIDDEN_USER_IDS,
  afkChannelIds: AFK_CHANNEL_IDS,
  ratings: arenaRatings,
  arenaServer,
  cardEditor,
  presence: arenaPresence,
  siteStats: arenaSiteStats,
  runtimeState,
});
client.arenaWebsite = arenaWebsite;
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

// Szöveges XP és üzenetszámlálás: a sima üzenet és a válasz-üzenet (reply) számít, a rendszerüzenetek (belépés, kitűzés,
// szál létrehozása stb.) nem. Ugyanígy számol az aktivitási nyereményjáték is (services/activityGiveaway.js).
const TEXT_XP_MESSAGE_TYPES = new Set([MessageType.Default, MessageType.Reply]);

async function handleTextMessage(message) {
  if (!message.guild || message.author.bot) {
    return;
  }

  if (message.mentions.everyone || !TEXT_XP_MESSAGE_TYPES.has(message.type)) {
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

  const files = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));
  for (const file of files) {
    const command = require(path.join(commandsPath, file));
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

// Csak a saját szerveren dolgozik a bot (src/services/homeGuild.js): idegen szerverről a RESTRICT_GUILD_ID beállításnál ki
// is lép, különben csak figyelmen kívül hagyja.
const guildPolicy = createGuildPolicy({ restrictGuildId: RESTRICT_GUILD_ID, homeGuildId: process.env.GUILD_ID });

function isAllowedGuildId(guildId) {
  return guildPolicy.isAllowed(guildId);
}

async function leaveIfNotAllowed(guild, reason = 'restricted') {
  if (!guildPolicy.leavesForeignGuilds || !guild || isAllowedGuildId(guild.id)) {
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
  if (!clientInstance?.guilds?.cache) {
    return;
  }
  const foreign = [...clientInstance.guilds.cache.values()].filter((guild) => !isAllowedGuildId(guild.id));
  if (!foreign.length) {
    return;
  }
  if (!guildPolicy.leavesForeignGuilds) {
    console.warn(`A bot ${foreign.length} idegen szerveren is bent van; ott semmit nem csinál (csak a GUILD_ID szerverén dolgozik).`);
    return;
  }
  await Promise.all(foreign.map((guild) => leaveIfNotAllowed(guild, 'startup-check')));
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
  // VIP-szobát csak ezzel a ranggal (vagy adminként) lehet nyitni (tempVoiceVip.js, 2026-12-03).
  vipRoleIds: VIP_ROLE_ID ? [VIP_ROLE_ID] : [],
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
  heartbeat.start();
  auditArchive.start();
  messageSnapshots.start();
  runStartupBackground('Raid-védelem', async () => {
    await raidGuard.init();
    await reconcileMissedJoins();
  });
  // A regisztráció a háttérben fut: a Discord lassú válasza nem akaszthatja meg a szolgáltatások indulását,
  // a korábban regisztrált parancsok közben is működnek.
  runStartupBackground('Slash parancsok', () => registerSlashCommands());
  // Az előző futásban félbemaradt játékok tétjei visszajárnak.
  runStartupBackground('Félbemaradt tétek', () => recoverOpenStakes());
  runStartupBackground('Invite tracker', () => inviteTracker.init());
  runStartupBackground('Temp voice', () => tempVoiceManager.init());
  runStartupBackground('Nyereményjáték-kezelő', () => giveawayManager.init());
  // Az aktivitási event felhívásának egyszeri előnézete a config szobába (services/eventAnnouncement.js).
  runStartupBackground('Event-felhívás', () => eventAnnouncement.postPreviewOnce(readyClient, process.env.GUILD_ID ?? null));
  // Az event „utolsó hívása” (megvan a pontja, de még nincs bent) egyszer, előnézetként a config szobába
  // (services/eventLastCall.js).
  runStartupBackground('Event utolsó hívás', () => eventLastCall.postPreviewOnce(readyClient, process.env.GUILD_ID ?? null));
  runStartupBackground('CS2 hírolvasó', () => cs2NewsService.init());
  runStartupBackground('Ládakonfiguráció', () => crateService.init());
  // A rangsorok (toplista, kredit rangsor, /rank helyezés) teljes taglistával szűrnek; előre betöltjük,
  // hogy az első parancs ne várjon rá.
  const homeGuild = readyClient.guilds.cache.get(process.env.GUILD_ID ?? '') ?? readyClient.guilds.cache.first();
  runStartupBackground('Taglista', async () => {
    // A már hangszobában ülők rögtön számítanak, és a teljes taglista betöltése után azok is, akiket addig nem ismertünk.
    await voiceTracker.syncGuild(homeGuild);
    await ensureMemberDirectory(homeGuild);
    await voiceTracker.syncGuild(homeGuild);
  });
  runStartupBackground('Kredit elszámolás', () => creditAllocator.init());
  runStartupBackground('Heti XP toplista', () => weeklyXpHighlightsService.init());
  runStartupBackground('Aktivitás-statisztika', () => activityStats.init());
  runStartupBackground('Parancsnapló', () => commandUsageLog.init({
    commandNames: () => [...client.commands.keys()],
    // Az új összesítő rögtön a runtime-state.json-ba (a telepítési napló onnan olvassa).
    onSummary: () => { void runtimeState?.writeNow?.(); },
  }));
  runStartupBackground('Rangválasztó', () => selfRoles.init());
  runStartupBackground('Ticketpanel', () => ticketManager.init());
  runStartupBackground('Csapatkereső', () => lfgManager.init());
  runStartupBackground('SZINT-rangok', () => initLevelRoles(readyClient, process.env.GUILD_ID ?? ''));
  runStartupBackground('Weboldal-szinkron', () => websiteSync.init());
  runStartupBackground('Rangkártya-szerkesztő', () => cardEditor.init());
  runStartupBackground('Steam-párosítás', () => steamLinkRelay.init());
  runStartupBackground('Weboldal: élő adat és profilok', () => arenaWebsite.init());
  runStartupBackground('1v1 szerver', () => arenaServer.init());
  runStartupBackground('1v1 napló-fogadó', () => arenaLogReceiver.start());
  runStartupBackground('1v1 jelentések', () => arenaReports.start());
  runStartupBackground('1v1 játékidő', () => arenaPresence.start());
  runStartupBackground('1v1 párbajnapló takarítása', () => arenaRatings.startRetention());
  runStartupBackground('1v1 ELO-szezon', () => arenaRatings.startSeasonWatch());
  runStartupBackground('1v1 heti királyok', () => arenaWeeklyKings.start());
  // Egyszeri, visszamenőleges ELO-levonás a farmolásgyanús pároknál (services/arenaFarmCorrection.js; a tulajdonos döntése, 2026-12-24).
  runStartupBackground('1v1 farmolás-levonás', () => require('./services/arenaFarmCorrection').runFarmCorrection(readyClient));
  // Egy játékos 1v1-adatainak törlése, kérésenként egyszer (services/arenaPlayerErasure.js; a tulajdonos kérése, 2026-12-16).
  runStartupBackground('1v1 játékos adatainak törlése', () => require('./services/arenaPlayerErasure').runPlayerErasures(readyClient));
  // Egy tag átkötése egy másik 1v1-profilra, kérésenként egyszer (services/arenaRelink.js; a tulajdonos kérése, 2026-12-25).
  runStartupBackground('1v1-profil átkötése', () => require('./services/arenaRelink').runRelinks(readyClient));
  runStartupBackground('1v1 játékidő pótlása', () => require('./services/arenaRelink').runPlaytimeFixes(readyClient));
  // Az ELO-rendszer magyarázata a #1v1-szerver csatornában: egyszer kiküldi, változáskor újra kiküldi (nem szerkeszti;
  // services/arenaEloGuide.js, a tulajdonos kérése, 2026-12-16). Utána az állapotkártya frissül: újra kimegy alá.
  runStartupBackground('1v1 ELO-magyarázat', async () => {
    const { status } = await require('./services/arenaEloGuide').ensureGuide(readyClient);
    if (status === 'posted') console.log('1v1: az ELO-magyarázat kiküldve a csatornába.');
    else if (status === 'reposted') console.log('1v1: az ELO-magyarázat változott: újra kiküldve (a régi törölve).');
    if (status === 'posted' || status === 'reposted') {
      await Promise.resolve(readyClient.arenaServer?.updateCard?.({ force: true }))
        .catch((error) => readyClient.arenaServer?.noteCardFailure?.(error));
    }
  });
  // A decemberi verseny nyerteseinek kihirdetése a #1v1-aréna csatornában, egyszer (services/arenaContestResult.js; a
  // tulajdonos kérése, 2026-12-27).
  runStartupBackground('1v1 verseny eredménye', () => require('./services/arenaContestResult').announceContestResult(readyClient));
  runStartupBackground('1v1 kihívások', async () => {
    require('./commands/kihivas').attach(readyClient, arenaChallenges);
    arenaChallenges.start();
  });
  if (DATABASE_BACKUP_ENABLED) {
    runStartupBackground('Adatbázis backup', () => databaseBackupService.runBackup('startup'));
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

// A nyereményjáték posztjának törlése a nyereményjátékot is lezárja (sorsolás és kihirdetés nélkül). Csak a bot saját
// (vagy a gyorsítótárban nem lévő, ismeretlen szerzőjű) üzeneteinél kérdez az adatbázisra.
function handleGiveawayPostDeletion(guildId, messages) {
  const ids = messages
    .filter((message) => message?.id && (!message.author || message.author.id === client.user?.id))
    .map((message) => message.id);
  if (!guildId || !ids.length || !isAllowedGuildId(guildId)) {
    return;
  }
  giveawayManager.handlePostsDeleted(guildId, ids).catch((error) => {
    if (!isDatabaseUnavailableError(error)) {
      console.warn(`Nyereményjáték-poszt törlésének kezelése sikertelen: ${error.message}`);
    }
  });
}

client.on(Events.MessageDelete, (message) => {
  handleGiveawayPostDeletion(message?.guildId ?? message?.guild?.id ?? null, [message]);
});

client.on(Events.MessageBulkDelete, (messages, channel) => {
  handleGiveawayPostDeletion(channel?.guildId ?? channel?.guild?.id ?? null, [...(messages?.values?.() ?? [])]);
});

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

  // Aktivitási nyereményjáték: az érvényes üzenet pontot ér (a szabályok a services/activityGiveaway.js-ben).
  try {
    giveawayManager.activity.noteMessage(message);
  } catch (error) {
    console.warn(`Aktivitási nyereményjáték számlálási hiba: ${error.message}`);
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
  if (!isAllowedGuildId(invite?.guild?.id)) return;
  await inviteTracker.handleInviteCreate(invite).catch(() => {});
});

client.on(Events.InviteDelete, async (invite) => {
  if (!isAllowedGuildId(invite?.guild?.id)) return;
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
    // Igényes, kártyás tájékoztató (services/securityNotice.js): miért, mikor oldódik fel magától, mi a teendő.
    const createdAt = member.user?.createdTimestamp ?? null;
    await member.send(buildSecurityHoldMessage({
      guild: member.guild,
      member,
      kind: 'young',
      releaseAt: Number.isFinite(createdAt) ? createdAt + ACCOUNT_MIN_AGE_MS : null,
      minAgeDays: ACCOUNT_MIN_AGE_DAYS,
    }));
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

// VIP mint támogatói köszönet (vipWelcome.js): aki most kapta meg a VIP-rangot, annak a bot megköszöni, és leírja a Steam-kötést.
client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
  try {
    if (!newMember?.guild || !isAllowedGuildId(newMember.guild.id)) return;
    const result = await handleVipRoleGain(oldMember, newMember);
    if (result.sent === null && result.reason === 'unreachable') {
      console.warn(`VIP-köszönet: ${newMember.id} nem kapta meg (zárt privát üzenet, nincs VIP_WELCOME_CHANNEL_ID).`);
    }
  } catch (err) {
    console.error('GuildMemberUpdate (VIP-köszönet) hiba:', err);
  }
  // Lejárt VIP: a VIP-szobája a benne lévő másik VIP-é lesz.
  tempVoiceManager.handleMemberUpdate(oldMember, newMember).catch((err) => {
    console.warn(`GuildMemberUpdate (VIP-szoba) hiba: ${err.message}`);
  });
});

client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
  nukeGuard.handleAuditEntry(entry, guild).catch((error) => console.warn(`Anti-nuke hiba: ${error.message}`));
});

client.on(Events.GuildMemberRemove, async (member) => {
  try {
    if (!member || !member.guild || member.user?.bot || !isAllowedGuildId(member.guild.id)) return;
    activityStats.recordMemberLeave(member);
    await inviteTracker.handleMemberRemove(member).catch(() => {});
  } catch (err) {
    console.error('GuildMemberRemove invite tracker hiba:', err);
  }
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  if (!isAllowedGuildId(newState?.guild?.id ?? oldState?.guild?.id)) return;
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

// Újraindulás előtti üzenet gombja vagy menüje, amit már senki nem figyel (services/staleComponents.js).
async function answerStaleComponent(interaction) {
  await replyToStaleComponent(interaction, { startedAt: PROCESS_STARTED_AT }).catch((error) => {
    if (!isIgnorableInteractionError(error)) {
      console.error(`Elavult gomb megválaszolása sikertelen: ${error.message}`);
    }
  });
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // A felfüggesztési privát üzenet „Feloldás kérése” gombja és űrlapja DM-ből érkezik (nincs szerver): ezt az egyet
    // a ticketkezelő fogadja, a ticket a saját szerveren nyílik.
    if (!interaction.guildId && ticketManager.isDmTicketInteraction(interaction.customId)) {
      const handler = interaction.isModalSubmit?.() ? ticketManager.handleModal(interaction) : ticketManager.handleButton(interaction);
      await handler.catch((error) => console.error(`Ticket (privát üzenetből) hiba: ${error.message}`));
      return;
    }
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

    // Az 1v1 szerverről érkezett jelentések gombjai és űrlapja (services/arenaReports.js).
    if ((interaction.isButton() || interaction.isModalSubmit()) && arenaReports.isReportInteraction(interaction.customId)) {
      await arenaReports.handleInteraction(interaction).catch((error) => {
        if (!isIgnorableInteractionError(error)) {
          console.error(`1v1 jelentés gomb hiba: ${error.message}`);
        }
      });
      return;
    }

    if (interaction.isButton()) {
      // A VIP-szoba vezérlőpultjának gombjai (tempVoiceVip.js).
      if (interaction.customId?.startsWith('tv:')) {
        await tempVoiceManager.handleControlInteraction(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`VIP szoba gomb hiba: ${error.message}`);
          }
        });
        return;
      }
      // A régi /profil üzeneteken maradt „Részletes profil” gomb (2026-11-29-én megszűnt): érthető, privát válasz.
      const profilCommand = client.commands.get('profil');
      if (profilCommand?.isRetiredProfileButton?.(interaction.customId)) {
        await profilCommand.replyRetiredProfileButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Profil gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      // A /láda-nyitás eredménye alatti „Raktárom” gomb (a 2026-11-18-án megszűnt /raktár helyett): a kattintó saját
      // raktára, privátban.
      if (interaction.customId === inventoryPanel.INVENTORY_BUTTON_ID) {
        await inventoryPanel.openInventory(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Raktár gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      // Az /event kártya „Toplista” gombja (a 2026-11-18-án megszűnt /event-toplista helyett): privátban, a saját oldalnál.
      if (interaction.customId === EVENT_LEADERBOARD_BUTTON_ID) {
        await eventLeaderboard.run(interaction, { ephemeral: true }).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Event-toplista gomb hiba: ${error.message}`);
          }
        });
        return;
      }

      if (cardEditor.isOpenButton(interaction.customId)) {
        await cardEditor.handleButton(interaction).catch((error) => {
          if (!isIgnorableInteractionError(error)) {
            console.error(`Rangkártya-szerkesztő gomb hiba: ${error.message}`);
          }
        });
        return;
      }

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
      await answerStaleComponent(interaction);
      return;
    }

  if (interaction.isAnySelectMenu()) {
    const handled = await tempVoiceManager.handleControlInteraction(interaction);
    if (!handled) {
      await answerStaleComponent(interaction);
    }
    return;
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

    const channelError = getCommandChannelError(interaction);
    if (channelError) {
      await sendInteractionPayload(interaction, { content: channelError, flags: MessageFlags.Ephemeral });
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

const startLoginTimeout = () => {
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
};

// Kért visszaállítás esetén előbb az adatbázis kerül helyre, a bot csak utána lép be (databaseRestore.js).
runRequestedRestore({ backupDir: databaseBackupService.backupDir, backupService: databaseBackupService, offsite: offsiteBackup })
  .then(() => {
    startLoginTimeout();
    return client.login(process.env.DISCORD_TOKEN);
  })
  .catch((error) => {
    logStartupStatus('error', 'Discord login sikertelen', error?.message ?? String(error));
    runtimeState?.noteIssue('error', 'discord_login_failed', `Discord login failed: ${error?.message ?? error}`, {
      stack: error?.stack ?? null,
    });
    requestProcessRestart('discord_login_failed');
  });
