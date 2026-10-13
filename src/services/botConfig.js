// A bot környezeti változókból számolt beállításai (az index.js-ből kiemelve, szó szerint, az eredeti sorrendben):
// XP, kredit, ideiglenes hangszobák, naplócsatornák, spamszűrő, meghívók, REST-figyelő, adatbázis-mentés, futási
// állapot, felügyelő (watchdog), parancs-egészség, MySQL-felügyelet, shard-újracsatlakozás, korlátozások, bemenetszűrő,
// üdvözlés és karantén. A sorrend számít: egyes értékek a korábbiakra épülnek, és a hibás értékekre figyelmeztető
// konzolüzenetek is ebben a sorrendben jelennek meg. Csak a dotenv betöltése után szabad betölteni (az index.js 1. sora).
// A data/ mappára mutató útvonalak (__dirname) az index.js-ben maradtak.
const DatabaseBackupService = require('./databaseBackupService');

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

const SUPPORT_ROLE_IDS = parseIdList(process.env.TICKET_SUPPORT_ROLE_ID);
const rawMaxOpenTickets = process.env.TICKET_MAX_OPEN;
const parsedMaxOpenTickets = rawMaxOpenTickets
  ? Number.parseInt(rawMaxOpenTickets, 10)
  : Number.POSITIVE_INFINITY;
const resolvedMaxOpenTickets = Number.isFinite(parsedMaxOpenTickets) && parsedMaxOpenTickets > 0
  ? parsedMaxOpenTickets
  : Number.POSITIVE_INFINITY;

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

const CS2_NEWS_STATE_WRITE_FILE = (process.env.CS2_NEWS_STATE_WRITE_FILE ?? 'false').trim().toLowerCase() === 'true';
const RUNTIME_STATE_WRITE_FILE = (process.env.RUNTIME_STATE_WRITE_FILE ?? 'true').trim().toLowerCase() !== 'false';
const rawRuntimeStateInterval = Number.parseInt(process.env.RUNTIME_STATE_UPDATE_INTERVAL_MS ?? '60000', 10);
const RUNTIME_STATE_UPDATE_INTERVAL_MS = Number.isFinite(rawRuntimeStateInterval)
  ? Math.max(10_000, rawRuntimeStateInterval)
  : 60_000;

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

module.exports = {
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
  TEMP_VOICE_LOBBY_CHANNEL_ID,
  TEMP_VOICE_CATEGORY_ID,
  TEMP_VOICE_LOG_CHANNEL_ID,
  TEMP_VOICE_JSON_MIRROR,
  TEMP_VOICE_VIP_LOBBY_CHANNEL_ID,
  TEMP_VOICE_VIP_CATEGORY_ID,
  TEMP_VOICE_VIP_NAME_PREFIX,
  TEMP_VOICE_VIP_USER_LIMIT,
  LEVEL_UP_CHANNEL_ID,
  LOG_CHANNEL_ID,
  BOT_STATUS_CHANNEL_ID,
  BOT_STATUS_NOTIFIER_ENABLED,
  EFFECTIVE_LOG_CATEGORY_CHANNELS,
  SPAM_KEYWORDS,
  SPAM_DOMAINS,
  SPAM_KEYWORD_PATTERNS,
  SPAM_ALLOW_ROLE_IDS,
  SPAM_ALLOW_CHANNEL_IDS,
  SPAM_BLOCK_IMAGE_ONLY,
  DISCORD_INVITE_IGNORE_GUILD_IDS,
  DISCORD_INVITE_LOOKUP_CACHE_TTL_MS,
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
  COMMAND_EXECUTION_TIMEOUT_MS,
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
  INTERACTION_RATE_LIMIT_ENABLED,
  INTERACTION_RATE_LIMIT_WINDOW_MS,
  INTERACTION_RATE_LIMIT_MAX,
  COMMAND_RATE_LIMIT_ENABLED,
  COMMAND_RATE_LIMIT_DEFAULT_MS,
  COMMAND_RATE_LIMIT_OVERRIDES,
  COMMAND_RATE_LIMIT_SWEEP_MS,
  COMMAND_RATE_LIMIT_MAX_AGE_MS,
  COMMAND_INPUT_FILTER_ENABLED,
  COMMAND_INPUT_BLOCK_EMOJI,
  COMMAND_INPUT_BLOCK_ZERO_WIDTH,
  COMMAND_INPUT_MAX_LEN,
  COMMAND_INPUT_MAX_MARKS,
  RULES_CHANNEL_ID,
  WELCOME_TICKET_CHANNEL_ID,
  WELCOME_ROLES_CHANNEL_ID,
  WELCOME_EMBED_COLOR,
  BOT_ACTIVITY_NAME,
  REGISTER_GLOBAL_COMMANDS,
  GLOBAL_COMMAND_NAMES,
  RESTRICT_GUILD_ID,
  ACCOUNT_MIN_AGE_DAYS,
  ACCOUNT_MIN_AGE_MS,
  QUARANTINE_LOG_CHANNEL_ID,
  SUSPENSION_SWEEP_INTERVAL_MS,
  MAX_SUSPENSION_TIMER_MS,
};
