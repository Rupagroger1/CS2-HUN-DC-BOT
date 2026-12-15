const path = require('node:path');
const fs = require('node:fs/promises');
const { AsyncLocalStorage } = require('node:async_hooks');
const { computeLevel, computeProfileProgress, sanitizeXp } = require('./progression');

let dbInstance;
let sqlDb;
let persistTimer;
let persistPromise;
let sqliteDbPath;
let mysqlModule;
let mysqlPool;
let mysqlInitPromise;
const mysqlTransactionStorage = new AsyncLocalStorage();
const PROJECT_ROOT = path.resolve(__dirname, '..');
const MYSQL_PORT_FALLBACK = 3306;
const MYSQL_CONNECT_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_CONNECT_TIMEOUT_MS ?? '10000', 10);
  return Number.isFinite(raw) ? Math.max(1000, raw) : 10000;
})();
const MYSQL_QUERY_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_QUERY_TIMEOUT_MS ?? '15000', 10);
  return Number.isFinite(raw) ? Math.max(1000, raw) : 15000;
})();
const MYSQL_CONNECTION_LIMIT = (() => {
  const raw = Number.parseInt(process.env.MYSQL_CONNECTION_LIMIT ?? '5', 10);
  return Number.isFinite(raw) ? Math.max(1, raw) : 5;
})();
const MYSQL_IDLE_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_IDLE_TIMEOUT_MS ?? '15000', 10);
  return Number.isFinite(raw) ? Math.max(1000, raw) : 15000;
})();
const MYSQL_MAX_IDLE_CONNECTIONS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_MAX_IDLE_CONNECTIONS ?? '0', 10);
  return Number.isFinite(raw) ? Math.min(MYSQL_CONNECTION_LIMIT, Math.max(0, raw)) : 0;
})();
const MYSQL_QUEUE_LIMIT = (() => {
  const raw = Number.parseInt(process.env.MYSQL_QUEUE_LIMIT ?? '25', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 25;
})();
const MYSQL_QUEUE_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_QUEUE_TIMEOUT_MS ?? '30000', 10);
  return Number.isFinite(raw) ? Math.max(250, raw) : 30000;
})();
const MYSQL_TRANSACTION_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_TRANSACTION_TIMEOUT_MS ?? '60000', 10);
  return Number.isFinite(raw) ? Math.max(5000, raw) : 60000;
})();
// Titkosított MySQL-kapcsolat. 'verify' (alapértelmezett): TLS + a szerver saját CA-jának rögzítése;
// 'require': TLS ellenőrzés nélkül; 'off': titkosítatlan (csak vészhelyzetre, ha a szerver nem tud TLS-t).
const MYSQL_SSL_MODE = (() => {
  const raw = String(process.env.MYSQL_SSL_MODE ?? 'verify').trim().toLowerCase();
  return ['verify', 'require', 'off'].includes(raw) ? raw : 'verify';
})();
const MYSQL_SSL_CA_PATH = path.resolve(PROJECT_ROOT, process.env.MYSQL_SSL_CA_PATH ?? path.join('data', 'mysql-ca.pem'));
let mysqlSslResolution = null;
let mysqlTlsState = MYSQL_SSL_MODE === 'off' ? 'off' : 'pending';
const databaseTelemetry = {
  successfulQueries: 0,
  failedQueries: 0,
  lastQueryAt: null,
  lastSuccessAt: null,
  lastErrorAt: null,
  lastQueryDurationMs: null,
  lastError: null,
  lastConnectAt: null,
  lastConnectErrorAt: null,
  lastConnectError: null,
  activeMysqlOperations: 0,
  queuedMysqlOperations: 0,
  rejectedMysqlOperations: 0,
  serverMaxConnections: null,
  serverMaxUsedConnections: null,
  serverThreadsConnectedAtProbe: null,
  serverLimitsProbedAt: null,
  accountMaxUserConnections: null,
  // Two rounds of fixes (release()->destroy() on timeout, then MYSQL_MAX_IDLE_CONNECTIONS 0->8)
  // both failed to stop the recurring mysql_rejected_pressure_restart - the final-snapshot
  // poolStats alone wasn't enough to tell WHY. These give a timeline building up TO a crash
  // instead of just the last instant, and two counters for mechanisms that were only ever
  // theorized about, never actually measured.
  mysqlPoolRecreations: 0,
  connectionsDestroyedOnTimeout: 0,
  recentMysqlEvents: [],
  // A confirmed root cause STILL hasn't been found after three targeted fixes (release-vs-
  // destroy, MYSQL_MAX_IDLE_CONNECTIONS, timed BEGIN/COMMIT/ROLLBACK) each failed to stop the
  // recurring pileup - activeMysqlOperations still climbs to the ceiling with none of those
  // fixed mechanisms ever firing (mysqlPoolRecreations/connectionsDestroyedOnTimeout stay 0).
  // Rather than guess a fourth blind fix, this is a backstop: every granted slot is now tracked
  // individually with its own age, and anything still held far past what any legitimate
  // operation could ever need gets forcibly reclaimed and loudly logged - this stops the
  // self-restart cycle regardless of the exact mechanism, AND the forced-expiry log entries
  // (label, age, whether it even had a connection yet) are themselves the next diagnostic clue.
  forciblyExpiredOperations: 0,
};
const mysqlOperationQueue = [];
const activeMysqlOperationRecords = new Map();
let mysqlOperationRecordSeq = 0;
// Purely a diagnostic tripwire for whether AsyncLocalStorage context is reaching COMMIT/ROLLBACK
// calls at all - see the comment where this is read, in handleMysqlTransactionControl.
let openMysqlTransactions = 0;
const MYSQL_EVENT_TIMELINE_MAX = 60;
const MYSQL_SLOW_CONNECT_WARN_MS = 1500;
const MYSQL_STUCK_OPERATION_MS = (() => {
  const raw = Number.parseInt(process.env.MYSQL_STUCK_OPERATION_MS ?? '90000', 10);
  return Number.isFinite(raw) ? Math.max(30000, raw) : 90000;
})();
const MYSQL_STUCK_SWEEP_INTERVAL_MS = 20_000;

function recordMysqlEvent(event, details = {}) {
  databaseTelemetry.recentMysqlEvents.push({
    timestamp: new Date().toISOString(),
    event,
    ...details,
  });
  if (databaseTelemetry.recentMysqlEvents.length > MYSQL_EVENT_TIMELINE_MAX) {
    databaseTelemetry.recentMysqlEvents.splice(
      0,
      databaseTelemetry.recentMysqlEvents.length - MYSQL_EVENT_TIMELINE_MAX,
    );
  }
}

function currentMysqlLoadSnapshot() {
  return {
    active: databaseTelemetry.activeMysqlOperations,
    queued: databaseTelemetry.queuedMysqlOperations,
    openMysqlTransactions,
    poolStats: getMysqlPoolStats(),
  };
}

// Rövid adatbázis-kiesés (pl. a tárhely MySQL-szerverének újraindulása) ne töltse tele a konzolt: a hibákat itt
// összesítjük. Csak ha a kiesés DB_OUTAGE_WARN_AFTER_MS-nál tovább tart, írunk egy figyelmeztetést, és akkor a
// helyreállásról is egy sort. A szolgáltatások ilyen hibánál nem írnak (isDatabaseUnavailableError).
//
// Kétféle kiesés van:
// - elérhetetlen: a szerver nem fogad kapcsolatot (DATABASE_UNAVAILABLE_CODES);
// - akadozik: a kapcsolat él, de a lekérdezések nem kapnak időben választ, vagy betelt a szerver tárhelye
//   (DATABASE_DEGRADED_CODES). Ilyenkor az olvasások néha még sikerülnek, ezért egy sikeres lekérdezés még nem jelenti
//   a helyreállást: csak ha DB_DEGRADED_QUIET_MS ideig nem jött újabb ilyen hiba.
// A betelt tárhely (2026-10-19-én így állt le minden írás) azonnal, külön üzenettel jelez, mert azt csak a
// tárhelyszolgáltató tudja megoldani.
const DB_OUTAGE_WARN_AFTER_MS = 3 * 60 * 1000;
const DB_OUTAGE_REWARN_MS = 30 * 60 * 1000;
const DB_DEGRADED_QUIET_MS = 2 * 60 * 1000;
const DATABASE_STORAGE_FULL_CODES = new Set(['ER_RECORD_FILE_FULL', 'ER_DISK_FULL']);
const DATABASE_STORAGE_FULL_ERRNOS = new Set([1114, 1021]);
const DATABASE_DEGRADED_CODES = new Set([
  'PROTOCOL_SEQUENCE_TIMEOUT', // mysql2: „Query inactivity timeout”, a lekérdezés nem kapott időben választ
  'MYSQL_QUEUE_TIMEOUT', // a műveletek túl sokáig vártak szabad kapcsolatra (a lassú szerver miatt torlódnak)
  'MYSQL_QUEUE_FULL',
  ...DATABASE_STORAGE_FULL_CODES,
]);
const DATABASE_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'ER_SERVER_SHUTDOWN',
  'ER_CON_COUNT_ERROR',
  'MYSQL_ACQUIRE_TIMEOUT',
]);
const databaseOutage = {
  startedAt: 0,
  failures: 0,
  lastError: null,
  warnedAt: 0,
  lastFailureAt: 0,
  degraded: false,
  storageFull: false,
};

function errorCode(error) {
  return String(error?.code ?? '').trim().toUpperCase();
}

function isDatabaseStorageFullError(error) {
  return DATABASE_STORAGE_FULL_CODES.has(errorCode(error)) || DATABASE_STORAGE_FULL_ERRNOS.has(Number(error?.errno));
}

function isDatabaseDegradedError(error) {
  return DATABASE_DEGRADED_CODES.has(errorCode(error)) || isDatabaseStorageFullError(error);
}

// Igaz, ha a hiba az adatbázis kieséséből vagy akadozásából jön (nem a kérés hibája): ilyenkor a szolgáltatások nem
// írnak külön hibát, mert ezt a modul összesítve jelzi, a felhasználó pedig „próbáld újra később” választ kap.
function isDatabaseUnavailableError(error) {
  if (DATABASE_UNAVAILABLE_CODES.has(errorCode(error)) || isDatabaseDegradedError(error)) {
    return true;
  }
  return /connect (?:econnrefused|etimedout)|connection lost|server shutdown|getaddrinfo|ehostunreach|enetunreach/i
    .test(String(error?.message ?? ''));
}

// Igaz, amíg egy adatbázis-kiesés vagy -akadozás tart (pl. egy saját időkorlát ilyenkor szintén ebből fakad).
function isDatabaseOutageActive() {
  return Boolean(databaseOutage.startedAt);
}

function formatOutageDuration(ms) {
  const minutes = Math.round(ms / 60000);
  return minutes >= 1 ? `${minutes} perc` : `${Math.max(1, Math.round(ms / 1000))} mp`;
}

function describeDatabaseOutage(duration) {
  const details = `(${databaseOutage.failures} sikertelen művelet, utolsó hiba: ${databaseOutage.lastError})`;
  if (databaseOutage.storageFull) {
    return 'Adatbázis: betelt a MySQL-szerver tárhelye, ezért az írások nem sikerülnek '
      + `${details}. Ezt csak a tárhelyszolgáltató (Cybrancee) tudja megoldani: szólj az ügyfélszolgálatnak. `
      + 'A bot tovább próbálkozik, a menthető adatok a memóriában várnak.';
  }
  if (databaseOutage.degraded) {
    return `Adatbázis: a MySQL-szerver ${formatOutageDuration(duration)} óta akadozik, a lekérdezések nem kapnak időben `
      + `választ ${details}. A bot tovább próbálkozik, a menthető adatok a memóriában várnak.`;
  }
  return `Adatbázis: a MySQL-szerver ${formatOutageDuration(duration)} óta nem érhető el ${details}. `
    + 'A bot tovább próbálkozik, a menthető adatok a memóriában várnak.';
}

function noteDatabaseUnavailable(error) {
  if (!isDatabaseUnavailableError(error)) {
    return;
  }
  const now = Date.now();
  if (!databaseOutage.startedAt) {
    databaseOutage.startedAt = now;
    databaseOutage.failures = 0;
    databaseOutage.warnedAt = 0;
    databaseOutage.degraded = false;
    databaseOutage.storageFull = false;
  }
  databaseOutage.failures += 1;
  databaseOutage.lastFailureAt = now;
  databaseOutage.lastError = error?.message ?? String(error ?? 'unknown');
  const firstStorageFull = isDatabaseStorageFullError(error) && !databaseOutage.storageFull;
  if (isDatabaseDegradedError(error)) databaseOutage.degraded = true;
  if (firstStorageFull) databaseOutage.storageFull = true;
  databaseTelemetry.outage = {
    active: true,
    startedAt: new Date(databaseOutage.startedAt).toISOString(),
    failures: databaseOutage.failures,
    lastError: databaseOutage.lastError,
    kind: databaseOutage.storageFull ? 'storage_full' : (databaseOutage.degraded ? 'degraded' : 'unreachable'),
  };
  const duration = now - databaseOutage.startedAt;
  const recentlyWarned = databaseOutage.warnedAt && now - databaseOutage.warnedAt < DB_OUTAGE_REWARN_MS;
  // A betelt tárhely egyértelmű és sürgős: azonnal szólunk; minden mást csak tartós kiesésnél.
  if (!firstStorageFull && (duration < DB_OUTAGE_WARN_AFTER_MS || recentlyWarned)) {
    return;
  }
  databaseOutage.warnedAt = now;
  console.warn(describeDatabaseOutage(duration));
}

function noteDatabaseAvailable() {
  if (!databaseOutage.startedAt) {
    return;
  }
  // Akadozásnál az egyes sikeres lekérdezések még nem jelentik a helyreállást (lásd fent).
  if (databaseOutage.degraded && Date.now() - databaseOutage.lastFailureAt < DB_DEGRADED_QUIET_MS) {
    return;
  }
  const endedAt = Date.now();
  const durationMs = endedAt - databaseOutage.startedAt;
  if (databaseOutage.warnedAt) {
    console.log(`Adatbázis: a MySQL-kapcsolat helyreállt (${formatOutageDuration(durationMs)} kiesés után).`);
  }
  databaseTelemetry.outagesThisSession = (databaseTelemetry.outagesThisSession ?? 0) + 1;
  databaseTelemetry.lastOutage = {
    startedAt: new Date(databaseOutage.startedAt).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    durationMs,
    failures: databaseOutage.failures,
    lastError: databaseOutage.lastError,
    kind: databaseOutage.storageFull ? 'storage_full' : (databaseOutage.degraded ? 'degraded' : 'unreachable'),
  };
  databaseTelemetry.outage = null;
  databaseOutage.startedAt = 0;
  databaseOutage.failures = 0;
  databaseOutage.lastError = null;
  databaseOutage.warnedAt = 0;
  databaseOutage.lastFailureAt = 0;
  databaseOutage.degraded = false;
  databaseOutage.storageFull = false;
}

function markConnectSuccess() {
  databaseTelemetry.lastConnectAt = new Date().toISOString();
  databaseTelemetry.lastConnectErrorAt = null;
  databaseTelemetry.lastConnectError = null;
  noteDatabaseAvailable();
}

function markConnectError(error) {
  databaseTelemetry.lastConnectErrorAt = new Date().toISOString();
  databaseTelemetry.lastConnectError = error?.message ?? String(error ?? 'unknown');
  noteDatabaseUnavailable(error);
}

function markQuerySuccess(startedAt) {
  const now = Date.now();
  databaseTelemetry.successfulQueries += 1;
  databaseTelemetry.lastQueryAt = new Date(now).toISOString();
  databaseTelemetry.lastSuccessAt = new Date(now).toISOString();
  databaseTelemetry.lastQueryDurationMs = Math.max(0, now - startedAt);
  databaseTelemetry.lastErrorAt = null;
  databaseTelemetry.lastError = null;
  noteDatabaseAvailable();
}

function markQueryError(startedAt, error) {
  const now = Date.now();
  databaseTelemetry.failedQueries += 1;
  databaseTelemetry.lastQueryAt = new Date(now).toISOString();
  databaseTelemetry.lastErrorAt = new Date(now).toISOString();
  databaseTelemetry.lastQueryDurationMs = Math.max(0, now - startedAt);
  databaseTelemetry.lastError = error?.message ?? String(error ?? 'unknown');
  noteDatabaseUnavailable(error);
}

function syncMysqlQueueTelemetry() {
  databaseTelemetry.queuedMysqlOperations = mysqlOperationQueue.length;
}

function createMysqlQueueError(label) {
  const error = new Error(`${label}: a MySQL várakozási sora megtelt.`);
  error.code = 'MYSQL_QUEUE_FULL';
  return error;
}

function createMysqlQueueTimeoutError(label) {
  const error = new Error(`${label}: a MySQL-kapcsolatra várakozás időtúllépést ért el (${MYSQL_QUEUE_TIMEOUT_MS} ms).`);
  error.code = 'MYSQL_QUEUE_TIMEOUT';
  error.timeoutMs = MYSQL_QUEUE_TIMEOUT_MS;
  return error;
}

function createMysqlOperationRecord(label) {
  const id = ++mysqlOperationRecordSeq;
  activeMysqlOperationRecords.set(id, {
    id,
    label,
    startedAt: Date.now(),
    connection: null,
    // Populated by touchMysqlTransactionStep() for transaction-scoped operations only, so a
    // forced expiry can tell "one query has been running the whole time" (a real hang) apart
    // from "many queries each completed fine, the total just added up" (a slow batch).
    currentStepSql: null,
    currentStepStartedAt: null,
    completedSteps: 0,
  });
  return id;
}

// The returned function is what every call site already treats as an opaque "releaseSlot"
// callback - the .recordId tag riding along on it is only for attachMysqlOperationConnection()
// and the stuck-operation sweep below, invisible to normal release() call sites.
function bindMysqlOperationRelease(recordId) {
  const release = () => releaseMysqlOperationRecord(recordId);
  release.recordId = recordId;
  return release;
}

// Called once a slot-holder actually obtains a real connection, so a forced expiry (below) has
// something to destroy() instead of only being able to free the accounting.
function attachMysqlOperationConnection(releaseSlot, connection) {
  const record = activeMysqlOperationRecords.get(releaseSlot?.recordId);
  if (record) {
    record.connection = connection;
  }
}

// A transaction's tracked "age" only ever showed the whole BEGIN..COMMIT span - once it's
// stuck, that alone can't distinguish "still on its very first query" (a genuine single-query
// hang) from "already ran a dozen queries fine, just cumulatively over budget" (a slow batch,
// not a hang). Called before/after every query that runs inside an active transaction so a
// forced expiry can report exactly which of those it is.
function touchMysqlTransactionStep(recordId, sqlSnippet, phase) {
  const record = activeMysqlOperationRecords.get(recordId);
  if (!record) {
    return;
  }
  if (phase === 'start') {
    record.currentStepSql = sqlSnippet;
    record.currentStepStartedAt = Date.now();
  } else {
    record.completedSteps = (record.completedSteps ?? 0) + 1;
    record.currentStepSql = null;
    record.currentStepStartedAt = null;
  }
}

function promoteNextQueuedMysqlOperation() {
  const next = mysqlOperationQueue.shift();
  syncMysqlQueueTelemetry();
  if (!next) {
    return;
  }

  if (next.timeoutHandle) {
    clearTimeout(next.timeoutHandle);
  }
  databaseTelemetry.activeMysqlOperations += 1;
  const nextId = createMysqlOperationRecord(next.label);
  recordMysqlEvent('granted_after_wait', {
    label: next.label,
    waitedMs: Date.now() - next.queuedAt,
    ...currentMysqlLoadSnapshot(),
  });
  next.resolve(bindMysqlOperationRelease(nextId));
}

function releaseMysqlOperationRecord(recordId) {
  // Idempotent: a forced expiry (sweepStuckMysqlOperations) may have already reclaimed this
  // exact slot. If the original, very-late caller's own release still fires afterward, this
  // must be a safe no-op rather than double-releasing a slot that's already been handed to
  // someone else.
  if (!activeMysqlOperationRecords.delete(recordId)) {
    return;
  }
  databaseTelemetry.activeMysqlOperations = Math.max(0, databaseTelemetry.activeMysqlOperations - 1);
  promoteNextQueuedMysqlOperation();
}

// Backstop for a leak whose exact mechanism is still unconfirmed: three targeted fixes at the
// likely mechanisms (see the databaseTelemetry.forciblyExpiredOperations comment above) each
// failed to stop activeMysqlOperations climbing to the ceiling over ~30-45 minutes. No single
// legitimate operation can validly hold a slot this long - a non-transactional query is bounded
// by MYSQL_ACQUIRE_TIMEOUT_MS + MYSQL_QUERY_TIMEOUT_MS (~30s total), and a transaction is meant
// to respect MYSQL_TRANSACTION_TIMEOUT_MS (60s) even though nothing previously enforced that.
// Anything older than that is proven-stuck, not just slow, so reclaiming it here can't cut off
// real in-progress work - only work that our own timeouts should already have ended.
function stuckMysqlOperationThreshold(label) {
  return label === 'MySQL-tranzakció' ? MYSQL_TRANSACTION_TIMEOUT_MS : MYSQL_STUCK_OPERATION_MS;
}

function sweepStuckMysqlOperations() {
  const now = Date.now();
  for (const record of [...activeMysqlOperationRecords.values()]) {
    const ageMs = now - record.startedAt;
    if (ageMs < stuckMysqlOperationThreshold(record.label)) {
      continue;
    }

    databaseTelemetry.forciblyExpiredOperations += 1;
    recordMysqlEvent('forcibly_expired', {
      label: record.label,
      ageMs,
      hadConnection: Boolean(record.connection),
      // completedSteps>0 with currentStepSql set means several queries ran fine and only the
      // LAST one is actually stuck (age of that one = now - currentStepStartedAt, much smaller
      // than the full ageMs) - a real single-query hang. completedSteps==0 with the same
      // currentStepSql held since near the start means the very first query never returned.
      // currentStepSql===null with completedSteps>0 means every individual query completed and
      // the cumulative total simply ran past the threshold - not a hang at all, a slow batch.
      completedSteps: record.completedSteps,
      currentStepSql: record.currentStepSql,
      currentStepAgeMs: record.currentStepStartedAt ? now - record.currentStepStartedAt : null,
      ...currentMysqlLoadSnapshot(),
    });

    if (record.connection) {
      try {
        record.connection.destroy();
      } catch {
        // best effort - already in a last-resort cleanup path
      }
    }
    if (record.label === 'MySQL-tranzakció') {
      openMysqlTransactions = Math.max(0, openMysqlTransactions - 1);
    }
    releaseMysqlOperationRecord(record.id);
  }
}

const mysqlStuckOperationSweepTimer = setInterval(sweepStuckMysqlOperations, MYSQL_STUCK_SWEEP_INTERVAL_MS);
if (typeof mysqlStuckOperationSweepTimer.unref === 'function') {
  mysqlStuckOperationSweepTimer.unref();
}

function acquireMysqlOperationSlot(label = 'MySQL muvelet') {
  if (databaseTelemetry.activeMysqlOperations < MYSQL_CONNECTION_LIMIT) {
    databaseTelemetry.activeMysqlOperations += 1;
    const id = createMysqlOperationRecord(label);
    return Promise.resolve(bindMysqlOperationRelease(id));
  }

  if (mysqlOperationQueue.length >= MYSQL_QUEUE_LIMIT) {
    databaseTelemetry.rejectedMysqlOperations += 1;
    recordMysqlEvent('queue_full_rejected', { label, ...currentMysqlLoadSnapshot() });
    return Promise.reject(createMysqlQueueError(label));
  }

  recordMysqlEvent('queued', { label, ...currentMysqlLoadSnapshot() });

  return new Promise((resolve, reject) => {
    const entry = {
      resolve,
      reject,
      timeoutHandle: null,
      label,
      queuedAt: Date.now(),
    };
    entry.timeoutHandle = setTimeout(() => {
      const index = mysqlOperationQueue.indexOf(entry);
      if (index !== -1) {
        mysqlOperationQueue.splice(index, 1);
        syncMysqlQueueTelemetry();
      }
      databaseTelemetry.rejectedMysqlOperations += 1;
      recordMysqlEvent('rejected', {
        label,
        waitedMs: Date.now() - entry.queuedAt,
        ...currentMysqlLoadSnapshot(),
      });
      reject(createMysqlQueueTimeoutError(label));
    }, MYSQL_QUEUE_TIMEOUT_MS);
    mysqlOperationQueue.push(entry);
    syncMysqlQueueTelemetry();
  });
}

function normalizeDatabaseProvider(rawValue) {
  const value = String(rawValue ?? 'sqlite').trim().toLowerCase();
  return value === 'mysql' ? 'mysql' : 'sqlite';
}

const DATABASE_PROVIDER = normalizeDatabaseProvider(process.env.DATABASE_PROVIDER);

function normalizeParams(params) {
  if (!params || !params.length) {
    return [];
  }
  if (params.length === 1 && Array.isArray(params[0])) {
    return params[0];
  }
  return params;
}

function resolveSqliteDatabasePath() {
  return sqliteDbPath ?? path.join(PROJECT_ROOT, 'data', 'levels.sqlite');
}

function getMysqlConfig() {
  const host = String(process.env.MYSQL_HOST ?? '').trim();
  const port = Number.parseInt(process.env.MYSQL_PORT ?? String(MYSQL_PORT_FALLBACK), 10);
  const database = String(process.env.MYSQL_DATABASE ?? '').trim();
  const user = String(process.env.MYSQL_USER ?? '').trim();
  const password = String(process.env.MYSQL_PASSWORD ?? '');

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : MYSQL_PORT_FALLBACK,
    database,
    user,
    password,
  };
}

function validateMysqlConfig() {
  const config = getMysqlConfig();
  const missing = [];

  if (!config.host) {
    missing.push('MYSQL_HOST');
  }
  if (!config.database) {
    missing.push('MYSQL_DATABASE');
  }
  if (!config.user) {
    missing.push('MYSQL_USER');
  }

  if (missing.length) {
    throw new Error(`MySQL adatbázis beállítás hiányzik: ${missing.join(', ')}`);
  }

  return config;
}

function getDatabaseProvider() {
  return DATABASE_PROVIDER;
}

function getDatabasePath() {
  return DATABASE_PROVIDER === 'sqlite' ? resolveSqliteDatabasePath() : null;
}

function getDatabaseTarget() {
  if (DATABASE_PROVIDER === 'sqlite') {
    return resolveSqliteDatabasePath();
  }

  const config = getMysqlConfig();
  const host = config.host || 'unset-host';
  const database = config.database || 'unset-database';
  return `mysql://${host}:${config.port}/${database}`;
}

function getTrackedDatabaseEntries() {
  const filePath = getDatabasePath();
  if (!filePath) {
    return [];
  }

  return [
    { label: 'xp_database', filePath },
  ];
}

function getDatabaseRuntimeInfo() {
  const telemetry = { ...databaseTelemetry };
  if (DATABASE_PROVIDER === 'sqlite') {
    return {
      provider: 'sqlite',
      target: getDatabaseTarget(),
      path: resolveSqliteDatabasePath(),
      telemetry,
    };
  }

  const config = getMysqlConfig();
  return {
    provider: 'mysql',
    target: getDatabaseTarget(),
    host: config.host || null,
    port: config.port,
    database: config.database || null,
    tls: mysqlTlsState,
    connectTimeoutMs: MYSQL_CONNECT_TIMEOUT_MS,
    queryTimeoutMs: MYSQL_QUERY_TIMEOUT_MS,
    connectionLimit: MYSQL_CONNECTION_LIMIT,
    idleTimeoutMs: MYSQL_IDLE_TIMEOUT_MS,
    maxIdleConnections: MYSQL_MAX_IDLE_CONNECTIONS,
    queueLimit: MYSQL_QUEUE_LIMIT,
    queueTimeoutMs: MYSQL_QUEUE_TIMEOUT_MS,
    telemetry,
    poolStats: getMysqlPoolStats(),
  };
}

function normalizeStateKey(stateKey) {
  const normalized = String(stateKey ?? '').trim();
  if (!normalized) {
    throw new Error('State key hiányzik.');
  }
  return normalized;
}

async function getJsonState(stateKey) {
  const normalizedKey = normalizeStateKey(stateKey);
  const db = await initDatabase();
  const row = await db.get(
    `
      SELECT state_json AS stateJson
      FROM app_state
      WHERE state_key = ?
    `,
    normalizedKey,
  );

  if (!row?.stateJson) {
    return null;
  }

  return JSON.parse(row.stateJson);
}

async function setJsonState(stateKey, value) {
  const normalizedKey = normalizeStateKey(stateKey);
  const db = await initDatabase();
  await db.run(
    `
      INSERT INTO app_state (state_key, state_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(state_key) DO UPDATE SET
        state_json = excluded.state_json,
        updated_at = excluded.updated_at
    `,
    normalizedKey,
    JSON.stringify(value ?? null),
    Date.now(),
  );
}

async function openSqliteDatabase(filePath) {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(PROJECT_ROOT, 'node_modules', 'sql.js', 'dist', file),
  });

  let fileBuffer = null;
  try {
    fileBuffer = await fs.readFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  const database = fileBuffer ? new SQL.Database(new Uint8Array(fileBuffer)) : new SQL.Database();
  return { SQL, database };
}

function schedulePersist() {
  if (DATABASE_PROVIDER !== 'sqlite' || !sqliteDbPath || !sqlDb) {
    return;
  }
  if (persistTimer) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistNow();
  }, 250);
}

async function persistNow() {
  if (DATABASE_PROVIDER !== 'sqlite' || !sqliteDbPath || !sqlDb) {
    return Promise.resolve();
  }

  if (persistPromise) {
    return persistPromise;
  }

  persistPromise = (async () => {
    const data = sqlDb.export();
    await fs.mkdir(path.dirname(sqliteDbPath), { recursive: true });
    await fs.writeFile(sqliteDbPath, Buffer.from(data));
  })().finally(() => {
    persistPromise = null;
  });

  return persistPromise;
}

async function flushDatabase() {
  if (DATABASE_PROVIDER !== 'sqlite') {
    return Promise.resolve();
  }

  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await persistNow();
}

function wrapSqliteDb(database) {
  return {
    async run(sql, ...params) {
      const startedAt = Date.now();
      const statementParams = normalizeParams(params);
      try {
        const stmt = database.prepare(sql);
        stmt.bind(statementParams);
        stmt.step();
        stmt.free();
        const changes = typeof database.getRowsModified === 'function' ? database.getRowsModified() : 0;
        let lastID = null;
        if (/^\s*insert/i.test(sql)) {
          const row = database.exec('SELECT last_insert_rowid() AS id;');
          if (row && row[0] && row[0].values && row[0].values[0]) {
            lastID = row[0].values[0][0] ?? null;
          }
        }
        markQuerySuccess(startedAt);
        schedulePersist();
        return { changes, lastID };
      } catch (error) {
        markQueryError(startedAt, error);
        throw error;
      }
    },
    async get(sql, ...params) {
      const startedAt = Date.now();
      const statementParams = normalizeParams(params);
      try {
        const stmt = database.prepare(sql);
        stmt.bind(statementParams);
        const row = stmt.step() ? stmt.getAsObject() : undefined;
        stmt.free();
        markQuerySuccess(startedAt);
        return row;
      } catch (error) {
        markQueryError(startedAt, error);
        throw error;
      }
    },
    async all(sql, ...params) {
      const startedAt = Date.now();
      const statementParams = normalizeParams(params);
      try {
        const stmt = database.prepare(sql);
        stmt.bind(statementParams);
        const rows = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        markQuerySuccess(startedAt);
        return rows;
      } catch (error) {
        markQueryError(startedAt, error);
        throw error;
      }
    },
  };
}

const SQLITE_SCHEMA_STATEMENTS = [
  'PRAGMA journal_mode = WAL;',
  `
    CREATE TABLE IF NOT EXISTS user_stats (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      text_xp INTEGER NOT NULL DEFAULT 0,
      voice_xp INTEGER NOT NULL DEFAULT 0,
      profile_xp INTEGER NOT NULL DEFAULT 0,
      text_level INTEGER NOT NULL DEFAULT 0,
      voice_level INTEGER NOT NULL DEFAULT 0,
      profile_level INTEGER NOT NULL DEFAULT 0,
      profile_level_notified INTEGER NOT NULL DEFAULT 0,
      last_message_at INTEGER,
      total_messages INTEGER NOT NULL DEFAULT 0,
      voice_seconds INTEGER NOT NULL DEFAULT 0,
      credit_balance INTEGER NOT NULL DEFAULT 0,
      credit_lifetime_earned INTEGER NOT NULL DEFAULT 0,
      credit_last_text_snapshot INTEGER,
      credit_last_voice_snapshot INTEGER,
      credit_last_payout_at INTEGER,
      equipped_card_theme_id TEXT,
      equipped_badge_id TEXT,
      equipped_avatar_frame_id TEXT,
      equipped_avatar_glow_id TEXT,
      card_accent_color TEXT,
      credit_daily_streak INTEGER NOT NULL DEFAULT 0,
      credit_daily_last_claim_day TEXT,
      PRIMARY KEY (guild_id, user_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS user_channel_stats (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      last_message_at INTEGER,
      PRIMARY KEY (guild_id, user_id, channel_id)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_stats_guild_text_xp
    ON user_stats (guild_id, text_xp DESC)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_stats_guild_voice_xp
    ON user_stats (guild_id, voice_xp DESC)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_stats_guild_profile_xp
    ON user_stats (guild_id, profile_xp DESC)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_stats_guild_credit_balance
    ON user_stats (guild_id, credit_balance DESC)
  `,
  `
    CREATE TABLE IF NOT EXISTS user_active_effects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      effect_type TEXT NOT NULL,
      magnitude REAL NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_active_effects_lookup
    ON user_active_effects (guild_id, user_id, effect_type)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_user_channel_stats_guild_user_msg
    ON user_channel_stats (guild_id, user_id, message_count DESC)
  `,
  `
    CREATE TABLE IF NOT EXISTS giveaways (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      prize TEXT NOT NULL,
      description TEXT,
      image_url TEXT,
      winners_count INTEGER NOT NULL,
      end_time INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      completed_at INTEGER,
      winner_ids TEXT
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS giveaway_entries (
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (giveaway_id, user_id),
      FOREIGN KEY (giveaway_id) REFERENCES giveaways(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      ticket_number INTEGER NOT NULL,
      category TEXT NOT NULL,
      subject TEXT,
      metadata_json TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      closed_at INTEGER,
      closed_by TEXT,
      close_reason TEXT,
      UNIQUE (guild_id, ticket_number)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_tickets_guild_status
    ON tickets (guild_id, status)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_tickets_channel
    ON tickets (guild_id, channel_id)
  `,
  `
    CREATE TABLE IF NOT EXISTS crate_defs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price INTEGER NOT NULL,
      loot_table TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS user_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      crate_id TEXT,
      item_name TEXT NOT NULL,
      rarity TEXT,
      sell_value INTEGER NOT NULL,
      sold_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (crate_id) REFERENCES crate_defs(id) ON DELETE SET NULL
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_inventory_guild_user
    ON user_inventory (guild_id, user_id, sold_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_robbery_state (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_rob_at INTEGER,
      last_robbed_at INTEGER,
      PRIMARY KEY (guild_id, user_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_transfer_daily_totals (
      guild_id TEXT NOT NULL,
      target_user_id TEXT NOT NULL,
      day_key TEXT NOT NULL,
      received_amount INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, target_user_id, day_key)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS temp_voice_configs (
      lobby_channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      category_id TEXT,
      name_prefix TEXT NOT NULL,
      user_limit INTEGER NOT NULL,
      cooldown_ms INTEGER NOT NULL,
      lobby_timeout_ms INTEGER NOT NULL,
      allow_customization INTEGER NOT NULL DEFAULT 0
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS temp_voice_owner_prefs (
      owner_id TEXT PRIMARY KEY,
      prefs_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_payout_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      run_at INTEGER NOT NULL,
      pool_size INTEGER NOT NULL,
      total_weight REAL NOT NULL,
      distributed_amount INTEGER NOT NULL,
      user_count INTEGER NOT NULL,
      duration_ms INTEGER
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS shop_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      shop_item_id TEXT NOT NULL,
      item_snapshot_json TEXT NOT NULL,
      price_paid INTEGER NOT NULL,
      status TEXT NOT NULL,
      reward_state_json TEXT,
      fulfillment_error TEXT,
      purchased_at INTEGER NOT NULL,
      fulfilled_at INTEGER,
      expires_at INTEGER,
      refunded_at INTEGER
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_shop_purchases_user_status
    ON shop_purchases (guild_id, user_id, status, purchased_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_shop_purchases_item_status
    ON shop_purchases (guild_id, shop_item_id, status, purchased_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_shop_purchases_expiry
    ON shop_purchases (status, expires_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_stats (
      guild_id TEXT NOT NULL,
      inviter_id TEXT NOT NULL,
      joins INTEGER NOT NULL DEFAULT 0,
      leaves INTEGER NOT NULL DEFAULT 0,
      fake INTEGER NOT NULL DEFAULT 0,
      bonus INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, inviter_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_members (
      guild_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      inviter_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, member_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_member_sources (
      guild_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'unknown',
      source_label TEXT,
      invite_code TEXT,
      inviter_id TEXT,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, member_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS app_state (
      state_key TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS moderation_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      evidence TEXT,
      metadata_json TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      resolved_at INTEGER,
      resolved_by TEXT,
      resolution_note TEXT
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild_user_created
    ON moderation_cases (guild_id, user_id, created_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild_action_active
    ON moderation_cases (guild_id, action_type, active, expires_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild_user_active_action_expiry
    ON moderation_cases (guild_id, user_id, active, action_type, expires_at, created_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild_active_action_expiry_user
    ON moderation_cases (guild_id, active, action_type, expires_at, user_id, created_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS user_steam_links (
      discord_id TEXT PRIMARY KEY,
      steam_id64 TEXT NOT NULL,
      linked_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS command_usage (
      interaction_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      command_name TEXT NOT NULL,
      subcommand TEXT,
      used_at INTEGER NOT NULL
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_command_usage_guild_used
    ON command_usage (guild_id, used_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_command_usage_guild_command_used
    ON command_usage (guild_id, command_name, used_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS member_lifecycle (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      join_count INTEGER NOT NULL DEFAULT 0,
      leave_count INTEGER NOT NULL DEFAULT 0,
      first_joined_at INTEGER,
      last_joined_at INTEGER,
      last_left_at INTEGER,
      last_departure TEXT,
      PRIMARY KEY (guild_id, user_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS lfg_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      owner_id TEXT NOT NULL,
      mode TEXT NOT NULL,
      team_size INTEGER NOT NULL,
      missing INTEGER NOT NULL,
      members_json TEXT NOT NULL,
      rank_text TEXT,
      rank_role_id TEXT,
      when_label TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      closed_at INTEGER,
      room_channel_id TEXT,
      room_created_at INTEGER,
      room_deleted_at INTEGER
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_lfg_posts_owner_status
    ON lfg_posts (guild_id, owner_id, status)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_lfg_posts_status_expiry
    ON lfg_posts (status, expires_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS pug_lobbies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      creator_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      state_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      closed_at INTEGER
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_pug_lobbies_status_expiry
    ON pug_lobbies (status, expires_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS pug_players (
      lobby_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      display_name TEXT,
      rating INTEGER NOT NULL,
      rating_source TEXT NOT NULL,
      rating_label TEXT,
      team TEXT,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (lobby_id, user_id)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_pug_players_guild_user
    ON pug_players (guild_id, user_id)
  `,
  // Közösségi 1v1 szerver: a játékosok ELO-ja (Steam-azonosító szerint) és a párbajok naplója (src/services/arenaRatings.js).
  `
    CREATE TABLE IF NOT EXISTS arena_players (
      guild_id TEXT NOT NULL,
      steam_id64 TEXT NOT NULL,
      name TEXT,
      elo INTEGER NOT NULL DEFAULT 1000,
      best_elo INTEGER NOT NULL DEFAULT 1000,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      first_seen_at INTEGER NOT NULL,
      last_duel_at INTEGER NOT NULL,
      rank_tier INTEGER NOT NULL DEFAULT -1,
      skill REAL,
      skill_rd REAL,
      skill_vol REAL,
      skill_at INTEGER,
      elo_frac REAL,
      PRIMARY KEY (guild_id, steam_id64)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_arena_players_guild_elo
    ON arena_players (guild_id, elo)
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_duels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      event_key TEXT NOT NULL,
      winner_steam_id64 TEXT NOT NULL,
      loser_steam_id64 TEXT NOT NULL,
      winner_elo INTEGER NOT NULL,
      loser_elo INTEGER NOT NULL,
      elo_change INTEGER NOT NULL,
      rated INTEGER NOT NULL,
      weapon TEXT,
      headshot INTEGER NOT NULL DEFAULT 0,
      occurred_at INTEGER NOT NULL,
      loser_change INTEGER,
      UNIQUE (guild_id, event_key)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_arena_duels_pair
    ON arena_duels (guild_id, winner_steam_id64, loser_steam_id64, occurred_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_arena_duels_loser
    ON arena_duels (guild_id, loser_steam_id64, occurred_at)
  `,
  // 1v1 ELO-szezonok (a tulajdonos döntése, 2026-11-13: a nyitáskor új szezon, a tesztidőszak archiválva): a szezonok és
  // egy lezárt szezon végeredménye játékosonként (src/services/arenaRatings.js, ensureSeason).
  `
    CREATE TABLE IF NOT EXISTS arena_seasons (
      guild_id TEXT NOT NULL,
      season_key TEXT NOT NULL,
      label TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      PRIMARY KEY (guild_id, season_key)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_season_results (
      guild_id TEXT NOT NULL,
      season_key TEXT NOT NULL,
      steam_id64 TEXT NOT NULL,
      name TEXT,
      elo INTEGER NOT NULL,
      best_elo INTEGER NOT NULL,
      wins INTEGER NOT NULL,
      losses INTEGER NOT NULL,
      final_rank INTEGER,
      PRIMARY KEY (guild_id, season_key, steam_id64)
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_arena_duels_time
    ON arena_duels (guild_id, occurred_at)
  `,
  // 1v1: a játékidő (a tulajdonos jóváhagyásával, 2026-12-07; src/services/arenaPresence.js): a mért másodpercek (a
  // játékszerver pluginjának 3 mp-enkénti jelenlétjelzéséből) és a bevezetéskor a régi párbajokból becsült kezdőérték.
  `
    CREATE TABLE IF NOT EXISTS arena_playtime (
      guild_id TEXT NOT NULL,
      steam_id64 TEXT NOT NULL,
      seconds INTEGER NOT NULL DEFAULT 0,
      estimated_seconds INTEGER NOT NULL DEFAULT 0,
      first_seen_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, steam_id64)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS audit_log_archive (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      user_id TEXT,
      target_id TEXT,
      executor_id TEXT,
      channel_id TEXT,
      message_id TEXT,
      role_id TEXT,
      reason TEXT,
      entry_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_audit_log_archive_guild_created
    ON audit_log_archive (guild_id, created_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_audit_log_archive_guild_user
    ON audit_log_archive (guild_id, user_id, created_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_audit_log_archive_guild_executor
    ON audit_log_archive (guild_id, executor_id, created_at)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_audit_log_archive_guild_action
    ON audit_log_archive (guild_id, action, created_at)
  `,
  `
    CREATE TABLE IF NOT EXISTS message_snapshots (
      message_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      content TEXT,
      attachments_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_message_snapshots_updated
    ON message_snapshots (updated_at)
  `,
];

function mysqlEngineSuffix() {
  return ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
}

const MYSQL_SCHEMA_STATEMENTS = [
  `
    CREATE TABLE IF NOT EXISTS user_stats (
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      text_xp BIGINT NOT NULL DEFAULT 0,
      voice_xp BIGINT NOT NULL DEFAULT 0,
      profile_xp BIGINT NOT NULL DEFAULT 0,
      text_level INT NOT NULL DEFAULT 0,
      voice_level INT NOT NULL DEFAULT 0,
      profile_level INT NOT NULL DEFAULT 0,
      profile_level_notified INT NOT NULL DEFAULT 0,
      last_message_at BIGINT NULL,
      total_messages BIGINT NOT NULL DEFAULT 0,
      voice_seconds BIGINT NOT NULL DEFAULT 0,
      credit_balance BIGINT NOT NULL DEFAULT 0,
      credit_lifetime_earned BIGINT NOT NULL DEFAULT 0,
      credit_last_text_snapshot BIGINT NULL,
      credit_last_voice_snapshot BIGINT NULL,
      credit_last_payout_at BIGINT NULL,
      equipped_card_theme_id VARCHAR(96) NULL,
      equipped_badge_id VARCHAR(96) NULL,
      equipped_avatar_frame_id VARCHAR(96) NULL,
      equipped_avatar_glow_id VARCHAR(96) NULL,
      card_accent_color VARCHAR(7) NULL,
      credit_daily_streak BIGINT NOT NULL DEFAULT 0,
      credit_daily_last_claim_day VARCHAR(16) NULL,
      PRIMARY KEY (guild_id, user_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS user_channel_stats (
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      message_count BIGINT NOT NULL DEFAULT 0,
      last_message_at BIGINT NULL,
      PRIMARY KEY (guild_id, user_id, channel_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS giveaways (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      message_id VARCHAR(32) NULL,
      prize TEXT NOT NULL,
      description TEXT NULL,
      image_url TEXT NULL,
      winners_count INT NOT NULL,
      end_time BIGINT NOT NULL,
      created_by VARCHAR(32) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      created_at BIGINT NOT NULL,
      completed_at BIGINT NULL,
      winner_ids LONGTEXT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS giveaway_entries (
      giveaway_id BIGINT UNSIGNED NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (giveaway_id, user_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS tickets (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      ticket_number INT NOT NULL,
      category VARCHAR(100) NOT NULL,
      subject TEXT NULL,
      metadata_json LONGTEXT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      created_at BIGINT NOT NULL,
      closed_at BIGINT NULL,
      closed_by VARCHAR(32) NULL,
      close_reason TEXT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_tickets_guild_ticket (guild_id, ticket_number)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS crate_defs (
      id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      price BIGINT NOT NULL,
      loot_table LONGTEXT NOT NULL,
      enabled TINYINT(1) NOT NULL DEFAULT 1,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS user_inventory (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      crate_id VARCHAR(64) NULL,
      item_name VARCHAR(255) NOT NULL,
      rarity VARCHAR(64) NULL,
      sell_value BIGINT NOT NULL,
      sold_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_robbery_state (
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      last_rob_at BIGINT NULL,
      last_robbed_at BIGINT NULL,
      PRIMARY KEY (guild_id, user_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS user_active_effects (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      effect_type VARCHAR(48) NOT NULL,
      magnitude DOUBLE NOT NULL DEFAULT 0,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_transfer_daily_totals (
      guild_id VARCHAR(32) NOT NULL,
      target_user_id VARCHAR(32) NOT NULL,
      day_key VARCHAR(16) NOT NULL,
      received_amount BIGINT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (guild_id, target_user_id, day_key)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS temp_voice_configs (
      lobby_channel_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      category_id VARCHAR(32) NULL,
      name_prefix VARCHAR(100) NOT NULL,
      user_limit INT NOT NULL,
      cooldown_ms BIGINT NOT NULL,
      lobby_timeout_ms BIGINT NOT NULL,
      allow_customization TINYINT(1) NOT NULL DEFAULT 0,
      PRIMARY KEY (lobby_channel_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS temp_voice_owner_prefs (
      owner_id VARCHAR(32) NOT NULL,
      prefs_json LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (owner_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS credit_payout_runs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      run_at BIGINT NOT NULL,
      pool_size BIGINT NOT NULL,
      total_weight DOUBLE NOT NULL,
      distributed_amount BIGINT NOT NULL,
      user_count INT NOT NULL,
      duration_ms BIGINT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS shop_purchases (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      shop_item_id VARCHAR(96) NOT NULL,
      item_snapshot_json LONGTEXT NOT NULL,
      price_paid BIGINT NOT NULL,
      status VARCHAR(48) NOT NULL,
      reward_state_json LONGTEXT NULL,
      fulfillment_error TEXT NULL,
      purchased_at BIGINT NOT NULL,
      fulfilled_at BIGINT NULL,
      expires_at BIGINT NULL,
      refunded_at BIGINT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_stats (
      guild_id VARCHAR(32) NOT NULL,
      inviter_id VARCHAR(32) NOT NULL,
      joins BIGINT NOT NULL DEFAULT 0,
      leaves BIGINT NOT NULL DEFAULT 0,
      fake BIGINT NOT NULL DEFAULT 0,
      bonus BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, inviter_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_members (
      guild_id VARCHAR(32) NOT NULL,
      member_id VARCHAR(32) NOT NULL,
      inviter_id VARCHAR(32) NOT NULL,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (guild_id, member_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS invite_member_sources (
      guild_id VARCHAR(32) NOT NULL,
      member_id VARCHAR(32) NOT NULL,
      source_type VARCHAR(32) NOT NULL DEFAULT 'unknown',
      source_label TEXT NULL,
      invite_code VARCHAR(64) NULL,
      inviter_id VARCHAR(32) NULL,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (guild_id, member_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS app_state (
      state_key VARCHAR(128) NOT NULL,
      state_json LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (state_key)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS moderation_cases (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      moderator_id VARCHAR(32) NOT NULL,
      action_type VARCHAR(64) NOT NULL,
      reason TEXT NOT NULL,
      evidence TEXT NULL,
      metadata_json LONGTEXT NULL,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      resolved_at BIGINT NULL,
      resolved_by VARCHAR(32) NULL,
      resolution_note TEXT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS user_steam_links (
      discord_id VARCHAR(32) NOT NULL,
      steam_id64 VARCHAR(20) NOT NULL,
      linked_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (discord_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS command_usage (
      interaction_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      command_name VARCHAR(64) NOT NULL,
      subcommand VARCHAR(64) NULL,
      used_at BIGINT NOT NULL,
      PRIMARY KEY (interaction_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS member_lifecycle (
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      join_count INT NOT NULL DEFAULT 0,
      leave_count INT NOT NULL DEFAULT 0,
      first_joined_at BIGINT NULL,
      last_joined_at BIGINT NULL,
      last_left_at BIGINT NULL,
      last_departure VARCHAR(16) NULL,
      PRIMARY KEY (guild_id, user_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS lfg_posts (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      message_id VARCHAR(32) NULL,
      owner_id VARCHAR(32) NOT NULL,
      mode VARCHAR(32) NOT NULL,
      team_size INT NOT NULL,
      missing INT NOT NULL,
      members_json TEXT NOT NULL,
      rank_text VARCHAR(255) NULL,
      rank_role_id VARCHAR(32) NULL,
      when_label VARCHAR(100) NULL,
      note TEXT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      closed_at BIGINT NULL,
      room_channel_id VARCHAR(32) NULL,
      room_created_at BIGINT NULL,
      room_deleted_at BIGINT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS pug_lobbies (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      message_id VARCHAR(32) NULL,
      creator_id VARCHAR(32) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      state_json TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      closed_at BIGINT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS pug_players (
      lobby_id BIGINT UNSIGNED NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      display_name VARCHAR(100) NULL,
      rating INT NOT NULL,
      rating_source VARCHAR(16) NOT NULL,
      rating_label VARCHAR(100) NULL,
      team VARCHAR(1) NULL,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (lobby_id, user_id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_players (
      guild_id VARCHAR(32) NOT NULL,
      steam_id64 VARCHAR(20) NOT NULL,
      name VARCHAR(64) NULL,
      elo INT NOT NULL DEFAULT 1000,
      best_elo INT NOT NULL DEFAULT 1000,
      wins INT NOT NULL DEFAULT 0,
      losses INT NOT NULL DEFAULT 0,
      first_seen_at BIGINT NOT NULL,
      last_duel_at BIGINT NOT NULL,
      rank_tier INT NOT NULL DEFAULT -1,
      skill DOUBLE NULL,
      skill_rd DOUBLE NULL,
      skill_vol DOUBLE NULL,
      skill_at BIGINT NULL,
      elo_frac DOUBLE NULL,
      PRIMARY KEY (guild_id, steam_id64)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_duels (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      event_key VARCHAR(40) NOT NULL,
      winner_steam_id64 VARCHAR(20) NOT NULL,
      loser_steam_id64 VARCHAR(20) NOT NULL,
      winner_elo INT NOT NULL,
      loser_elo INT NOT NULL,
      elo_change INT NOT NULL,
      rated TINYINT NOT NULL,
      weapon VARCHAR(32) NULL,
      headshot TINYINT NOT NULL DEFAULT 0,
      occurred_at BIGINT NOT NULL,
      loser_change INT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_arena_duels_event (guild_id, event_key)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_seasons (
      guild_id VARCHAR(32) NOT NULL,
      season_key VARCHAR(32) NOT NULL,
      label VARCHAR(64) NOT NULL,
      started_at BIGINT NOT NULL,
      ended_at BIGINT NULL,
      PRIMARY KEY (guild_id, season_key)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_season_results (
      guild_id VARCHAR(32) NOT NULL,
      season_key VARCHAR(32) NOT NULL,
      steam_id64 VARCHAR(20) NOT NULL,
      name VARCHAR(64) NULL,
      elo INT NOT NULL,
      best_elo INT NOT NULL,
      wins INT NOT NULL,
      losses INT NOT NULL,
      final_rank INT NULL,
      PRIMARY KEY (guild_id, season_key, steam_id64)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS arena_playtime (
      guild_id VARCHAR(32) NOT NULL,
      steam_id64 VARCHAR(20) NOT NULL,
      seconds BIGINT NOT NULL DEFAULT 0,
      estimated_seconds BIGINT NOT NULL DEFAULT 0,
      first_seen_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      PRIMARY KEY (guild_id, steam_id64)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS audit_log_archive (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      guild_id VARCHAR(32) NOT NULL,
      category VARCHAR(64) NOT NULL,
      action VARCHAR(96) NOT NULL,
      user_id VARCHAR(32) NULL,
      target_id VARCHAR(32) NULL,
      executor_id VARCHAR(32) NULL,
      channel_id VARCHAR(32) NULL,
      message_id VARCHAR(32) NULL,
      role_id VARCHAR(32) NULL,
      reason TEXT NULL,
      entry_json MEDIUMTEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id)
    )${mysqlEngineSuffix()}
  `,
  `
    CREATE TABLE IF NOT EXISTS message_snapshots (
      message_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      author_id VARCHAR(32) NOT NULL,
      content TEXT NULL,
      attachments_json TEXT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (message_id)
    )${mysqlEngineSuffix()}
  `,
];

const MYSQL_INDEX_DEFINITIONS = [
  { table: 'user_stats', name: 'idx_user_stats_guild_text_xp', definition: '(guild_id, text_xp)' },
  { table: 'user_stats', name: 'idx_user_stats_guild_voice_xp', definition: '(guild_id, voice_xp)' },
  { table: 'user_stats', name: 'idx_user_stats_guild_profile_xp', definition: '(guild_id, profile_xp)' },
  { table: 'user_stats', name: 'idx_user_stats_guild_credit_balance', definition: '(guild_id, credit_balance)' },
  { table: 'user_channel_stats', name: 'idx_user_channel_stats_guild_user_msg', definition: '(guild_id, user_id, message_count)' },
  { table: 'user_active_effects', name: 'idx_user_active_effects_lookup', definition: '(guild_id, user_id, effect_type)' },
  { table: 'tickets', name: 'idx_tickets_guild_status', definition: '(guild_id, status)' },
  { table: 'tickets', name: 'idx_tickets_channel', definition: '(guild_id, channel_id)' },
  { table: 'user_inventory', name: 'idx_inventory_guild_user', definition: '(guild_id, user_id, sold_at)' },
  { table: 'shop_purchases', name: 'idx_shop_purchases_user_status', definition: '(guild_id, user_id, status, purchased_at)' },
  { table: 'shop_purchases', name: 'idx_shop_purchases_item_status', definition: '(guild_id, shop_item_id, status, purchased_at)' },
  { table: 'shop_purchases', name: 'idx_shop_purchases_expiry', definition: '(status, expires_at)' },
  { table: 'moderation_cases', name: 'idx_moderation_cases_guild_user_created', definition: '(guild_id, user_id, created_at)' },
  { table: 'moderation_cases', name: 'idx_moderation_cases_guild_action_active', definition: '(guild_id, action_type, active, expires_at)' },
  { table: 'moderation_cases', name: 'idx_moderation_cases_guild_user_active_action_expiry', definition: '(guild_id, user_id, active, action_type, expires_at, created_at)' },
  { table: 'moderation_cases', name: 'idx_moderation_cases_guild_active_action_expiry_user', definition: '(guild_id, active, action_type, expires_at, user_id, created_at)' },
  { table: 'command_usage', name: 'idx_command_usage_guild_used', definition: '(guild_id, used_at)' },
  { table: 'command_usage', name: 'idx_command_usage_guild_command_used', definition: '(guild_id, command_name, used_at)' },
  { table: 'lfg_posts', name: 'idx_lfg_posts_owner_status', definition: '(guild_id, owner_id, status)' },
  { table: 'lfg_posts', name: 'idx_lfg_posts_status_expiry', definition: '(status, expires_at)' },
  { table: 'pug_lobbies', name: 'idx_pug_lobbies_status_expiry', definition: '(status, expires_at)' },
  { table: 'pug_players', name: 'idx_pug_players_guild_user', definition: '(guild_id, user_id)' },
  { table: 'arena_players', name: 'idx_arena_players_guild_elo', definition: '(guild_id, elo)' },
  { table: 'arena_duels', name: 'idx_arena_duels_pair', definition: '(guild_id, winner_steam_id64, loser_steam_id64, occurred_at)' },
  { table: 'arena_duels', name: 'idx_arena_duels_loser', definition: '(guild_id, loser_steam_id64, occurred_at)' },
  { table: 'arena_duels', name: 'idx_arena_duels_time', definition: '(guild_id, occurred_at)' },
  { table: 'audit_log_archive', name: 'idx_audit_log_archive_guild_created', definition: '(guild_id, created_at)' },
  { table: 'audit_log_archive', name: 'idx_audit_log_archive_guild_user', definition: '(guild_id, user_id, created_at)' },
  { table: 'audit_log_archive', name: 'idx_audit_log_archive_guild_executor', definition: '(guild_id, executor_id, created_at)' },
  { table: 'audit_log_archive', name: 'idx_audit_log_archive_guild_action', definition: '(guild_id, action, created_at)' },
  { table: 'message_snapshots', name: 'idx_message_snapshots_updated', definition: '(updated_at)' },
];

function stripIdentifierQuotes(value) {
  return String(value ?? '').trim().replace(/^['"`]|['"`]$/g, '');
}

function quoteIdentifier(value) {
  const normalized = String(value ?? '').replace(/`/g, '``');
  return `\`${normalized}\``;
}

function parsePragmaTableInfo(sql) {
  const match = String(sql ?? '').match(/^\s*PRAGMA\s+table_info\(([^)]+)\)\s*;?\s*$/i);
  if (!match) {
    return null;
  }
  return stripIdentifierQuotes(match[1]);
}

function isMysqlJournalPragma(sql) {
  return /^\s*PRAGMA\s+journal_mode\s*=\s*WAL\s*;?\s*$/i.test(String(sql ?? ''));
}

function isMysqlBegin(sql) {
  return /^\s*BEGIN(?:\s+(?:IMMEDIATE|TRANSACTION))?\s*;?\s*$/i.test(String(sql ?? ''));
}

function isMysqlCommit(sql) {
  return /^\s*COMMIT\s*;?\s*$/i.test(String(sql ?? ''));
}

function isMysqlRollback(sql) {
  return /^\s*ROLLBACK\s*;?\s*$/i.test(String(sql ?? ''));
}

function stripTrailingSemicolon(sql) {
  return String(sql ?? '').replace(/;\s*$/, '');
}

function transformSqlForMysql(sql) {
  let transformed = stripTrailingSemicolon(sql);

  if (isMysqlJournalPragma(transformed)) {
    return transformed;
  }

  transformed = transformed.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT IGNORE INTO');

  if (/\bON\s+CONFLICT\s*\([^)]+\)\s*DO\s+NOTHING\b/i.test(transformed)) {
    transformed = transformed.replace(/\bINSERT\s+INTO\b/i, 'INSERT IGNORE INTO');
    transformed = transformed.replace(/\s+ON\s+CONFLICT\s*\([^)]+\)\s*DO\s+NOTHING\b/i, '');
    return transformed;
  }

  transformed = transformed.replace(
    /\s+ON\s+CONFLICT\s*\(([^)]+)\)\s*DO\s+UPDATE\s+SET\s+([\s\S]+)$/i,
    (_fullMatch, _conflictColumns, setClause) => {
      const normalizedSetClause = String(setClause)
        .trim()
        .replace(/\bexcluded\.([a-zA-Z0-9_]+)\b/g, 'VALUES($1)');
      return ` ON DUPLICATE KEY UPDATE ${normalizedSetClause}`;
    },
  );

  return transformed;
}

function isReconnectableMysqlError(error) {
  const code = String(error?.code ?? '').trim().toUpperCase();
  if ([
    'PROTOCOL_CONNECTION_LOST',
    'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
    'ECONNRESET',
    'EPIPE',
    'ETIMEDOUT',
    'ETIMEOUT',
    'ECONNREFUSED',
    'PROTOCOL_SEQUENCE_TIMEOUT',
    'PROTOCOL_ENQUEUE_AFTER_QUIT',
    'ER_SERVER_SHUTDOWN',
    'ER_CLIENT_INTERACTION_TIMEOUT',
    'PROTOCOL_PACKETS_OUT_OF_ORDER',
  ].includes(code)) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('client was disconnected by the server because of inactivity')
    || message.includes('packets out of order');
}

// mysql2's own client-side query `timeout` option does NOT cancel the in-flight command on
// the connection when it fires - it only rejects our promise early (see mysql2's
// Query#_handleTimeoutError, which never touches Connection#_command/_commands). The
// connection object still believes it's waiting for that command's response. If we then
// release() this connection back to the pool as if it were idle, the next borrower's query
// silently gets queued behind the still-pending "ghost" command instead of executing - it
// won't run until the original slow query eventually answers, which can itself exceed that
// borrower's timeout too, compounding into repeated queue-timeout warnings. Such a
// connection must be destroy()ed (evicted, replaced by the pool) rather than released.
function isConnectionStateUncertainError(error) {
  return String(error?.code ?? '').trim().toUpperCase() === 'PROTOCOL_SEQUENCE_TIMEOUT';
}

function releaseOrDestroyMysqlConnection(connection, error) {
  if (!connection) {
    return;
  }
  if (isConnectionStateUncertainError(error)) {
    databaseTelemetry.connectionsDestroyedOnTimeout += 1;
    recordMysqlEvent('connection_destroyed_on_timeout', currentMysqlLoadSnapshot());
    connection.destroy();
    return;
  }
  connection.release();
}

function getMysqlPoolStats() {
  const corePool = mysqlPool?.pool;
  if (!corePool) {
    return null;
  }
  return {
    allConnections: corePool._allConnections?.length ?? null,
    freeConnections: corePool._freeConnections?.length ?? null,
    connectionQueueLength: corePool._connectionQueue?.length ?? null,
  };
}

async function loadMysqlModule() {
  if (!mysqlModule) {
    mysqlModule = require('mysql2/promise');
  }
  return mysqlModule;
}

async function closeMysqlPool(reason = 'unknown') {
  if (!mysqlPool) {
    return;
  }

  const poolToClose = mysqlPool;
  const statsBeforeClose = getMysqlPoolStats();
  mysqlPool = null;
  databaseTelemetry.mysqlPoolRecreations += 1;
  recordMysqlEvent('pool_recreated', { reason, poolStatsBeforeClose: statsBeforeClose });
  await poolToClose.end().catch(() => {});
}

function isMysqlCertificateError(error) {
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return /HANDSHAKE_SSL_ERROR|certificate|self[- ]signed|CERT_/i.test(text);
}

// Egyszer, az első pool előtt dönti el a TLS-beállítást. A MySQL automatikus tanúsítványa nem
// tartalmazza a gépnevet, ezért a névellenőrzés helyett a szerver saját CA-ját rögzítjük: csak az ezzel
// aláírt tanúsítványt fogadjuk el. Ha a tárhely újragenerálná a tanúsítványt, a bot nem áll le, hanem
// titkosítva, de ellenőrzés nélkül csatlakozik, és ezt figyelmeztetésként jelzi.
function resolveMysqlSslOptions(mysql, config) {
  if (!mysqlSslResolution) {
    mysqlSslResolution = decideMysqlSslOptions(mysql, config).catch((error) => {
      mysqlSslResolution = null;
      throw error;
    });
  }
  return mysqlSslResolution;
}

async function decideMysqlSslOptions(mysql, config) {
  if (MYSQL_SSL_MODE === 'off') {
    mysqlTlsState = 'off';
    return null;
  }
  const encryptOnly = { rejectUnauthorized: false };
  if (MYSQL_SSL_MODE === 'require') {
    mysqlTlsState = 'encrypted';
    return encryptOnly;
  }

  const ca = await fs.readFile(MYSQL_SSL_CA_PATH, 'utf8').catch(() => null);
  if (!ca) {
    console.warn(`MySQL TLS: nincs meg a CA-fájl (${MYSQL_SSL_CA_PATH}), titkosítva, de ellenőrzés nélkül csatlakozom.`);
    mysqlTlsState = 'encrypted_unverified';
    return encryptOnly;
  }

  const verified = { ca, rejectUnauthorized: true, checkServerIdentity: () => undefined };
  let probe = null;
  try {
    probe = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      connectTimeout: MYSQL_CONNECT_TIMEOUT_MS,
      ssl: verified,
    });
    mysqlTlsState = 'verified';
    return verified;
  } catch (error) {
    if (!isMysqlCertificateError(error)) {
      throw error;
    }
    console.warn(`MySQL TLS: a szerver tanúsítványa nem a rögzített CA-hoz tartozik (${error.message}); titkosítva, de ellenőrzés nélkül csatlakozom. Frissíteni kell a ${path.basename(MYSQL_SSL_CA_PATH)} fájlt.`);
    recordMysqlEvent('tls_verify_fallback', { message: error.message });
    mysqlTlsState = 'encrypted_unverified';
    return encryptOnly;
  } finally {
    await probe?.end().catch(() => {});
  }
}

async function getMysqlPool() {
  if (mysqlPool) {
    return mysqlPool;
  }

  const config = validateMysqlConfig();
  const mysql = await loadMysqlModule();
  const ssl = await resolveMysqlSslOptions(mysql, config);
  // A TLS-döntés alatt egy párhuzamos hívás már létrehozhatta a poolt.
  if (mysqlPool) {
    return mysqlPool;
  }
  try {
    mysqlPool = mysql.createPool({
      ...(ssl ? { ssl } : {}),
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      connectTimeout: MYSQL_CONNECT_TIMEOUT_MS,
      waitForConnections: true,
      connectionLimit: MYSQL_CONNECTION_LIMIT,
      queueLimit: MYSQL_QUEUE_LIMIT,
      // Avoid retaining sockets until the hosting provider closes them for inactivity.
      maxIdle: MYSQL_MAX_IDLE_CONNECTIONS,
      idleTimeout: MYSQL_IDLE_TIMEOUT_MS,
      charset: 'utf8mb4',
      supportBigNumbers: true,
      bigNumberStrings: false,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
    });
    markConnectSuccess();
  } catch (error) {
    markConnectError(error);
    throw error;
  }

  return mysqlPool;
}

function getMysqlTransactionStore() {
  const store = mysqlTransactionStorage.getStore();
  return store && store.connection && !store.closed ? store : null;
}

// mysql2's connectTimeout only bounds the auth handshake, not the raw TCP
// connect, so a network blip can make pool.getConnection() hang far longer
// than configured. That would permanently pin one of the app-level MySQL
// operation slots (see acquireMysqlOperationSlot), starving every other
// query behind it. This wall-clock deadline guarantees the slot is always
// released even if the underlying connect attempt never settles.
const MYSQL_ACQUIRE_TIMEOUT_MS = MYSQL_CONNECT_TIMEOUT_MS + 5000;

function createMysqlAcquireTimeoutError(label) {
  const error = new Error(`${label}: MySQL-kapcsolat megszerzese tul sokaig tartott (${MYSQL_ACQUIRE_TIMEOUT_MS} ms).`);
  error.code = 'MYSQL_ACQUIRE_TIMEOUT';
  error.timeoutMs = MYSQL_ACQUIRE_TIMEOUT_MS;
  return error;
}

async function acquireMysqlConnection(pool, label) {
  let settled = false;
  let timeoutHandle;
  const startedAt = Date.now();

  const connectionPromise = pool.getConnection().then((connection) => {
    if (settled) {
      // We already gave up on this attempt; don't leak the socket.
      connection.destroy();
      return undefined;
    }
    return connection;
  });

  try {
    const connection = await Promise.race([
      connectionPromise,
      new Promise((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(createMysqlAcquireTimeoutError(label));
        }, MYSQL_ACQUIRE_TIMEOUT_MS);
      }),
    ]);
    const acquireDurationMs = Date.now() - startedAt;
    if (acquireDurationMs >= MYSQL_SLOW_CONNECT_WARN_MS) {
      // Distinguishes "not enough real connections" from "real connections exist but take a
      // long time to establish/reuse" - the poolStats snapshot alone never showed this, since
      // by the time a rejection triggers a snapshot, a slow-but-eventually-successful connect
      // has already finished and looks the same as a fast one.
      recordMysqlEvent('slow_connection_acquire', { label, acquireDurationMs, ...currentMysqlLoadSnapshot() });
    }
    return connection;
  } finally {
    settled = true;
    clearTimeout(timeoutHandle);
  }
}

async function runMysqlWithExecutor(label, callback) {
  const activeTransaction = getMysqlTransactionStore();
  if (activeTransaction?.connection) {
    return callback(activeTransaction.connection);
  }

  const releaseSlot = await acquireMysqlOperationSlot(label);
  let connection = null;
  let settledError = null;
  try {
    const pool = await getMysqlPool();
    connection = await acquireMysqlConnection(pool, label);
    attachMysqlOperationConnection(releaseSlot, connection);
    return await callback(connection);
  } catch (error) {
    settledError = error;
    if (error?.code === 'MYSQL_ACQUIRE_TIMEOUT') {
      markConnectError(error);
      await closeMysqlPool(`acquire_timeout:${label}`);
    }
    throw error;
  } finally {
    releaseOrDestroyMysqlConnection(connection, settledError);
    releaseSlot();
  }
}

async function executeMysqlTableInfo(tableName, mode) {
  const [rows] = await runMysqlWithExecutor(
    `MySQL table info (${tableName})`,
    (executor) => executor.query({
      sql: `
        SELECT
          COLUMN_NAME AS name,
          DATA_TYPE AS type,
          COLUMN_DEFAULT AS dflt_value,
          CASE WHEN IS_NULLABLE = 'NO' THEN 1 ELSE 0 END AS notnull,
          CASE WHEN COLUMN_KEY = 'PRI' THEN 1 ELSE 0 END AS pk
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION ASC
      `,
      timeout: MYSQL_QUERY_TIMEOUT_MS,
      values: [tableName],
    }),
  );

  if (mode === 'get') {
    return rows[0];
  }

  return rows;
}

// beginTransaction()/commit()/rollback() are just connection.query('START TRANSACTION'/'COMMIT'/
// 'ROLLBACK') under the hood (see mysql2/lib/base/connection.js) - called with NO timeout option,
// unlike every other query in this file. If one ever hangs (a poisoned connection from an earlier
// in-transaction timeout with a still-pending "ghost" command ahead of it - see
// isConnectionStateUncertainError's comment - or genuine server-side lock contention with no
// server-side lock-wait timeout shorter than our patience), the awaiting call never settles, so
// the surrounding try/finally never runs and the slot + connection leak forever. That matches
// what the timeline diagnostics actually showed: activeMysqlOperations climbing to the ceiling
// over ~30-45 minutes with zero 'queued'/'rejected' events recorded along the way - i.e. slots
// being granted and never freed, not real contention. Issuing these as plain timed queries
// instead of the untimed convenience methods bounds the wait like every other query here.
function runMysqlTransactionControlCommand(connection, commandSql) {
  return connection.query({ sql: commandSql, timeout: MYSQL_QUERY_TIMEOUT_MS });
}

// THE ACTUAL ROOT CAUSE, confirmed by direct reproduction outside this codebase: every
// transaction here was built on mysqlTransactionStorage.enterWith(), called from deep inside
// handleMysqlTransactionControl's BEGIN branch - itself only reached via a separately AWAITED
// "await db.run('BEGIN')" call from the application. AsyncLocalStorage's enterWith() only
// affects "the remainder of the current synchronous execution and following asynchronous calls
// FROM THAT POINT" - it does NOT retroactively reach a caller that is already suspended
// awaiting the function that will eventually call it. A minimal, isolated reproduction (plain
// enterWith() inside an awaited nested async function, checked immediately after in the
// caller) confirmed the caller's continuation reliably reverts to whatever context was ambient
// BEFORE the nested call - never the value enterWith() just set - on Node 22. This means every
// "transaction" body's own queries, and its own COMMIT/ROLLBACK, were never actually seeing the
// BEGIN'd connection: they silently ran on separate, auto-committed connections instead (this
// is WHY no data corruption was ever observed - each query still succeeded on its own, just
// non-atomically), while the original BEGIN'd connection sat untouched until forcibly reclaimed.
// The fix is withMysqlTransaction() below, which uses AsyncLocalStorage.run() instead - .run()
// correctly scopes its store to the ENTIRE dynamic extent of the callback passed to it
// (proven by the same reproduction), because the callback runs *inside* the .run() call rather
// than the caller being suspended on a separately-awaited call that sets the context too late.
async function withMysqlTransaction(label, callback) {
  if (getMysqlTransactionStore()) {
    throw new Error('Beágyazott MySQL-tranzakció nem támogatott.');
  }

  const releaseSlot = await acquireMysqlOperationSlot(label);
  const pool = await getMysqlPool();
  let connection = null;
  try {
    connection = await acquireMysqlConnection(pool, label);
    attachMysqlOperationConnection(releaseSlot, connection);
    touchMysqlTransactionStep(releaseSlot.recordId, 'START TRANSACTION', 'start');
    await runMysqlTransactionControlCommand(connection, 'START TRANSACTION');
    touchMysqlTransactionStep(releaseSlot.recordId, null, 'done');
  } catch (error) {
    if (error?.code === 'MYSQL_ACQUIRE_TIMEOUT') {
      markConnectError(error);
      await closeMysqlPool(`acquire_timeout:${label}`);
    }
    releaseOrDestroyMysqlConnection(connection, error);
    releaseSlot();
    throw error;
  }

  const store = { connection, releaseSlot, poisoned: false };
  openMysqlTransactions += 1;
  let finalError = null;

  try {
    const result = await mysqlTransactionStorage.run(store, () => callback());
    if (store.poisoned) {
      throw Object.assign(
        new Error('MySQL-tranzakció kapcsolata bizonytalan állapotú egy korábbi lekérdezés-időtúllépés miatt, kényszerített zárás.'),
        { code: 'PROTOCOL_SEQUENCE_TIMEOUT' },
      );
    }
    touchMysqlTransactionStep(releaseSlot.recordId, 'COMMIT', 'start');
    await runMysqlTransactionControlCommand(connection, 'COMMIT');
    touchMysqlTransactionStep(releaseSlot.recordId, null, 'done');
    return result;
  } catch (error) {
    finalError = error;
    if (!store.poisoned) {
      try {
        touchMysqlTransactionStep(releaseSlot.recordId, 'ROLLBACK', 'start');
        await runMysqlTransactionControlCommand(connection, 'ROLLBACK');
        touchMysqlTransactionStep(releaseSlot.recordId, null, 'done');
      } catch {
        // The rollback itself failing leaves the connection equally uncertain - destroy()
        // below the same as any other poisoned case, but surface the ORIGINAL error, not this
        // secondary one, to the caller.
        store.poisoned = true;
      }
    }
    throw error;
  } finally {
    releaseOrDestroyMysqlConnection(connection, store.poisoned ? { code: 'PROTOCOL_SEQUENCE_TIMEOUT' } : finalError);
    releaseSlot();
    openMysqlTransactions = Math.max(0, openMysqlTransactions - 1);
  }
}

// Provider-agnostic entry point application code should use for anything that needs multiple
// statements to commit or roll back together - see the withMysqlTransaction comment for why
// the old "await db.run('BEGIN')" + later independent db.run() calls pattern never actually
// worked for the MySQL provider. SQLite never had this problem (single in-memory handle, no
// pooling/AsyncLocalStorage involved), so it keeps the simple sequential form.
async function withTransaction(label, callback) {
  if (DATABASE_PROVIDER === 'mysql') {
    return withMysqlTransaction(label, callback);
  }

  const db = await initDatabase();
  await db.run('BEGIN');
  try {
    const result = await callback();
    await db.run('COMMIT');
    return result;
  } catch (error) {
    await db.run('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function handleMysqlTransactionControl(sql) {
  if (isMysqlBegin(sql)) {
    if (getMysqlTransactionStore()) {
      throw new Error('Beágyazott MySQL-tranzakció nem támogatott.');
    }

    const releaseSlot = await acquireMysqlOperationSlot('MySQL-tranzakció');
    const pool = await getMysqlPool();
    let connection = null;
    try {
      connection = await acquireMysqlConnection(pool, 'MySQL-tranzakció');
      attachMysqlOperationConnection(releaseSlot, connection);
      touchMysqlTransactionStep(releaseSlot.recordId, 'START TRANSACTION', 'start');
      await runMysqlTransactionControlCommand(connection, 'START TRANSACTION');
      touchMysqlTransactionStep(releaseSlot.recordId, null, 'done');
      mysqlTransactionStorage.enterWith({ connection, releaseSlot, poisoned: false });
      openMysqlTransactions += 1;
      return { changes: 0, lastID: null };
    } catch (error) {
      if (error?.code === 'MYSQL_ACQUIRE_TIMEOUT') {
        markConnectError(error);
        await closeMysqlPool('acquire_timeout:MySQL-tranzakcio');
      }
      releaseOrDestroyMysqlConnection(connection, error);
      releaseSlot();
      throw error;
    }
  }

  const store = getMysqlTransactionStore();
  if (!store?.connection) {
    // If this fires while a transaction is genuinely still open elsewhere (openMysqlTransactions
    // > 0), it proves AsyncLocalStorage's context isn't reaching this specific call - the
    // BEGIN'd transaction becomes permanently invisible to its own COMMIT/ROLLBACK, which then
    // silently no-ops here instead of ever releasing that transaction's slot+connection. That
    // would explain the forced-expiry evidence directly: completedSteps stuck at 1 (only BEGIN
    // ever touched that record) with nothing after it, forever, on every occurrence so far.
    if (openMysqlTransactions > 0) {
      recordMysqlEvent('commit_or_rollback_no_context', { sql, openMysqlTransactions });
    }
    return { changes: 0, lastID: null };
  }

  let controlError = null;
  try {
    if (store.poisoned) {
      // An earlier query inside this same transaction already hit a client-side timeout on
      // this connection - it left a "ghost" command mysql2 is still waiting on a real server
      // response for (see isConnectionStateUncertainError). Issuing COMMIT/ROLLBACK now would
      // just silently queue behind that ghost, and mysql2 only starts a queued command's OWN
      // timeout once it's actually dispatched - not while waiting its turn - so even our timed
      // runMysqlTransactionControlCommand() would inherit an effectively unbounded wait (this is
      // exactly what the forced-expiry backstop was catching, consistently at ~60-76s: the
      // ghost's real server response arriving late, then ROLLBACK's own 15s only starting after
      // that). Destroying the connection directly is instant and just as correct either way:
      // MySQL auto-rolls-back any uncommitted transaction the instant its connection drops, so a
      // COMMIT request on a poisoned connection can never safely succeed anyway.
      throw Object.assign(
        new Error('MySQL-tranzakció kapcsolata bizonytalan állapotú egy korábbi lekérdezés-időtúllépés miatt, kényszerített zárás.'),
        { code: 'PROTOCOL_SEQUENCE_TIMEOUT' },
      );
    }
    const controlSql = isMysqlCommit(sql) ? 'COMMIT' : 'ROLLBACK';
    touchMysqlTransactionStep(store.releaseSlot?.recordId, controlSql, 'start');
    await runMysqlTransactionControlCommand(store.connection, controlSql);
    touchMysqlTransactionStep(store.releaseSlot?.recordId, null, 'done');
  } catch (error) {
    controlError = error;
    throw error;
  } finally {
    releaseOrDestroyMysqlConnection(store.connection, controlError);
    if (typeof store.releaseSlot === 'function') {
      store.releaseSlot();
    }
    mysqlTransactionStorage.enterWith(null);
    openMysqlTransactions = Math.max(0, openMysqlTransactions - 1);
  }

  return { changes: 0, lastID: null };
}

async function executeMysqlQuery(sql, params, mode) {
  const startedAt = Date.now();
  const normalizedSql = stripTrailingSemicolon(sql);
  const statementParams = normalizeParams(params);
  const tableInfoTarget = parsePragmaTableInfo(normalizedSql);

  if (tableInfoTarget) {
    try {
      const result = await executeMysqlTableInfo(tableInfoTarget, mode);
      markQuerySuccess(startedAt);
      return result;
    } catch (error) {
      markQueryError(startedAt, error);
      throw error;
    }
  }

  if (isMysqlJournalPragma(normalizedSql)) {
    if (mode === 'all') {
      return [];
    }
    if (mode === 'get') {
      return undefined;
    }
    return { changes: 0, lastID: null };
  }

  if (isMysqlBegin(normalizedSql) || isMysqlCommit(normalizedSql) || isMysqlRollback(normalizedSql)) {
    return handleMysqlTransactionControl(normalizedSql);
  }

  const transformedSql = transformSqlForMysql(normalizedSql);
  const activeTransaction = getMysqlTransactionStore();
  const runExecutor = async (executor) => executor.query({
    sql: transformedSql,
    timeout: MYSQL_QUERY_TIMEOUT_MS,
    values: statementParams,
  });

  try {
    let rowsOrResult;
    if (activeTransaction?.connection) {
      const recordId = activeTransaction.releaseSlot?.recordId;
      touchMysqlTransactionStep(recordId, transformedSql.slice(0, 120), 'start');
      [rowsOrResult] = await runExecutor(activeTransaction.connection);
      touchMysqlTransactionStep(recordId, null, 'done');
    } else {
      [rowsOrResult] = await runMysqlWithExecutor(`MySQL query (${mode})`, runExecutor);
    }
    markQuerySuccess(startedAt);

    if (mode === 'run') {
      return {
        changes: rowsOrResult?.affectedRows ?? 0,
        lastID: rowsOrResult?.insertId ?? null,
      };
    }

    const rows = Array.isArray(rowsOrResult) ? rowsOrResult : [];
    if (mode === 'get') {
      return rows[0];
    }
    return rows;
  } catch (error) {
    if (activeTransaction && isConnectionStateUncertainError(error)) {
      // A query inside this transaction left a ghost command pending on the connection - mark
      // the transaction so the eventual COMMIT/ROLLBACK (handleMysqlTransactionControl) knows to
      // destroy the connection outright instead of trying a graceful command that would just
      // silently queue behind the ghost with no effective timeout of its own.
      activeTransaction.poisoned = true;
    }
    if (!activeTransaction && isReconnectableMysqlError(error)) {
      markConnectError(error);
      if (isConnectionStateUncertainError(error)) {
        // Just a client-side query timeout on one connection (already destroy()ed by
        // runMysqlWithExecutor's finally, not released back in a bad state) - the pool still
        // has its other, unaffected connections, so a retry just needs a fresh replacement,
        // not a full pool teardown. Tearing down the whole pool here would also abort every
        // other operation concurrently using it for a problem that was actually local to one
        // connection.
      } else {
        await closeMysqlPool(`reconnectable_error:${error?.code ?? 'unknown'}`);
      }
      const [rowsOrResult] = await runMysqlWithExecutor(`MySQL query retry (${mode})`, runExecutor);
      markQuerySuccess(startedAt);

      if (mode === 'run') {
        return {
          changes: rowsOrResult?.affectedRows ?? 0,
          lastID: rowsOrResult?.insertId ?? null,
        };
      }

      const rows = Array.isArray(rowsOrResult) ? rowsOrResult : [];
      if (mode === 'get') {
        return rows[0];
      }
      return rows;
    }

    markQueryError(startedAt, error);
    throw error;
  }
}

function createMysqlWrapper() {
  return {
    run(sql, ...params) {
      return executeMysqlQuery(sql, params, 'run');
    },
    get(sql, ...params) {
      return executeMysqlQuery(sql, params, 'get');
    },
    all(sql, ...params) {
      return executeMysqlQuery(sql, params, 'all');
    },
  };
}

async function ensureSqliteColumns(dbInstanceRef) {
  // Az 1v1 megszerzett rangja (rangvédelem, 2026-12-03; src/services/arenaTiers.js): -1 = még nincs.
  const arenaPlayerColumns = await dbInstanceRef.all('PRAGMA table_info(arena_players);');
  if (arenaPlayerColumns.length > 0 && !arenaPlayerColumns.some((column) => column.name === 'rank_tier')) {
    await dbInstanceRef.run('ALTER TABLE arena_players ADD COLUMN rank_tier INTEGER NOT NULL DEFAULT -1;');
  }
  // Az 1v1 rejtett tudásértéke (ELO 3, Glicko-2, 2026-12-08; src/services/arenaSkill.js): üres = még nincs (az első
  // párbajnál a mostani ELO-ból indul).
  // A látható ELO tört része (ELO 4, 2026-12-15): a pontok tizedesre pontosan gyűlnek, az elo az egész része; üres = 0.
  for (const [name, type] of [['skill', 'REAL'], ['skill_rd', 'REAL'], ['skill_vol', 'REAL'], ['skill_at', 'INTEGER'], ['elo_frac', 'REAL']]) {
    if (arenaPlayerColumns.length > 0 && !arenaPlayerColumns.some((column) => column.name === name)) {
      // eslint-disable-next-line no-await-in-loop
      await dbInstanceRef.run(`ALTER TABLE arena_players ADD COLUMN ${name} ${type};`);
    }
  }
  // Az 1v1 vesztesének valódi vesztesége (ELO 2, 2026-12-07; src/services/arenaRatings.js): a régi soroknál üres.
  const arenaDuelColumns = await dbInstanceRef.all('PRAGMA table_info(arena_duels);');
  if (arenaDuelColumns.length > 0 && !arenaDuelColumns.some((column) => column.name === 'loser_change')) {
    await dbInstanceRef.run('ALTER TABLE arena_duels ADD COLUMN loser_change INTEGER;');
  }
  const tempVoiceColumns = await dbInstanceRef.all('PRAGMA table_info(temp_voice_configs);');
  const tempVoiceColumnNames = new Set(tempVoiceColumns.map((column) => column.name));
  if (!tempVoiceColumnNames.has('allow_customization')) {
    await dbInstanceRef.run('ALTER TABLE temp_voice_configs ADD COLUMN allow_customization INTEGER NOT NULL DEFAULT 0;');
  }

  const ticketColumns = await dbInstanceRef.all('PRAGMA table_info(tickets);');
  const ticketColumnNames = new Set(ticketColumns.map((column) => column.name));
  if (!ticketColumnNames.has('close_reason')) {
    await dbInstanceRef.run('ALTER TABLE tickets ADD COLUMN close_reason TEXT;');
  }
  if (!ticketColumnNames.has('metadata_json')) {
    await dbInstanceRef.run('ALTER TABLE tickets ADD COLUMN metadata_json TEXT;');
  }
  if (!ticketColumnNames.has('claimed_by')) {
    await dbInstanceRef.run('ALTER TABLE tickets ADD COLUMN claimed_by TEXT;');
  }
  if (!ticketColumnNames.has('claimed_at')) {
    await dbInstanceRef.run('ALTER TABLE tickets ADD COLUMN claimed_at INTEGER;');
  }

  const userStatColumns = await dbInstanceRef.all('PRAGMA table_info(user_stats);');
  const userStatColumnNames = new Set(userStatColumns.map((column) => column.name));

  if (!userStatColumnNames.has('total_messages')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN total_messages INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('voice_seconds')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN voice_seconds INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('profile_xp')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN profile_xp INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('profile_level')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN profile_level INTEGER NOT NULL DEFAULT 0;');
  }
  const profileLevelNotifiedAdded = !userStatColumnNames.has('profile_level_notified');
  if (profileLevelNotifiedAdded) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN profile_level_notified INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('last_message_at')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN last_message_at INTEGER;');
  }
  if (!userStatColumnNames.has('credit_balance')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_balance INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('credit_lifetime_earned')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_lifetime_earned INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('credit_last_text_snapshot')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_last_text_snapshot INTEGER;');
  }
  if (!userStatColumnNames.has('credit_last_voice_snapshot')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_last_voice_snapshot INTEGER;');
  }
  if (!userStatColumnNames.has('credit_last_payout_at')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_last_payout_at INTEGER;');
  }
  if (!userStatColumnNames.has('equipped_card_theme_id')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN equipped_card_theme_id TEXT;');
  }
  if (!userStatColumnNames.has('equipped_badge_id')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN equipped_badge_id TEXT;');
  }
  if (!userStatColumnNames.has('equipped_avatar_frame_id')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN equipped_avatar_frame_id TEXT;');
  }
  if (!userStatColumnNames.has('equipped_avatar_glow_id')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN equipped_avatar_glow_id TEXT;');
  }
  // A rangkártya saját kiemelőszíne (#rrggbb); üres = a SZINT-rang színe.
  if (!userStatColumnNames.has('card_accent_color')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN card_accent_color TEXT;');
  }
  if (!userStatColumnNames.has('credit_daily_streak')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_daily_streak INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userStatColumnNames.has('credit_daily_last_claim_day')) {
    await dbInstanceRef.run('ALTER TABLE user_stats ADD COLUMN credit_daily_last_claim_day TEXT;');
  }

  await dbInstanceRef.run(`
    UPDATE user_stats
    SET credit_last_text_snapshot = text_xp,
        credit_last_voice_snapshot = voice_xp
    WHERE credit_last_text_snapshot IS NULL
       OR credit_last_voice_snapshot IS NULL
  `);

  if (profileLevelNotifiedAdded) {
    await dbInstanceRef.run(`
      UPDATE user_stats
      SET profile_level_notified = profile_level
    `);
  }

  const giveawayColumns = await dbInstanceRef.all('PRAGMA table_info(giveaways);');
  const giveawayColumnNames = new Set(giveawayColumns.map((column) => column.name));
  if (!giveawayColumnNames.has('description')) {
    await dbInstanceRef.run('ALTER TABLE giveaways ADD COLUMN description TEXT;');
  }
  if (!giveawayColumnNames.has('image_url')) {
    await dbInstanceRef.run('ALTER TABLE giveaways ADD COLUMN image_url TEXT;');
  }
  if (!giveawayColumnNames.has('winner_ids')) {
    await dbInstanceRef.run('ALTER TABLE giveaways ADD COLUMN winner_ids TEXT;');
  }
  if (!giveawayColumnNames.has('completed_at')) {
    await dbInstanceRef.run('ALTER TABLE giveaways ADD COLUMN completed_at INTEGER;');
  }

  await dbInstanceRef.run(`
    UPDATE giveaways
    SET winners_count = 1
    WHERE winners_count IS NULL OR winners_count < 1
  `);
}

// A szintrendszer modellje. 2 (2026-09-27): profilszint = chatszint + hangszint, mindkettő a
// 250 + 75·szint + 25·szint² görbén, profil-XP = chat-XP + hang-XP. Előtte (1): profil-XP =
// chat-XP + 0,8 × hang-XP egy közös görbén, a chat- és hangszint pedig duplázódó görbén.
const PROGRESSION_MODEL_STATE_KEY = 'progression_model';
const PROGRESSION_MODEL_VERSION = 2;
const LEGACY_PROFILE_VOICE_WEIGHT = 0.8;
const PROFILE_BACKFILL_BATCH_SIZE = 200;

async function readJsonStateWith(dbInstanceRef, stateKey) {
  const row = await dbInstanceRef.get(
    `
      SELECT state_json AS stateJson
      FROM app_state
      WHERE state_key = ?
    `,
    stateKey,
  );
  return row?.stateJson ? JSON.parse(row.stateJson) : null;
}

async function writeJsonStateWith(dbInstanceRef, stateKey, value) {
  await dbInstanceRef.run(
    `
      INSERT INTO app_state (state_key, state_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(state_key) DO UPDATE SET
        state_json = excluded.state_json,
        updated_at = excluded.updated_at
    `,
    stateKey,
    JSON.stringify(value ?? null),
    Date.now(),
  );
}

// A heti XP-toplista alapállapota a régi profil-XP-ben van. Átálláskor minden tagnál a régi és az
// új érték különbségével eltoljuk, így a heti növekedés nem ugrik meg (különben a hang-XP 20%-a
// „heti szerzésként” jelenne meg). A progressionModel jelző miatt egy alapállapotot csak egyszer tolunk el.
async function rebaseWeeklyHighlightsBaseline(dbInstanceRef, rows) {
  const rowsByGuild = new Map();
  for (const row of rows) {
    if (!rowsByGuild.has(row.guildId)) rowsByGuild.set(row.guildId, new Map());
    rowsByGuild.get(row.guildId).set(String(row.userId), row);
  }

  for (const [guildId, guildRows] of rowsByGuild) {
    const stateKey = `weekly_xp_highlights:${guildId}`;
    const state = await readJsonStateWith(dbInstanceRef, stateKey);
    const users = state?.snapshotUsers;
    if (!users || typeof users !== 'object' || state.progressionModel === PROGRESSION_MODEL_VERSION) {
      continue;
    }

    for (const [userId, entry] of Object.entries(users)) {
      const row = guildRows.get(userId);
      if (!row || !entry) continue;
      const textXp = sanitizeXp(row.textXP);
      const voiceXp = sanitizeXp(row.voiceXP);
      const legacyXp = textXp + Math.floor(voiceXp * LEGACY_PROFILE_VOICE_WEIGHT);
      const legacyLevel = computeLevel(legacyXp).level;
      const progress = computeProfileProgress(textXp, voiceXp);
      users[userId] = {
        profileXP: Math.max(0, Number(entry.profileXP ?? 0) + (progress.profileXP - legacyXp)),
        profileLevel: Math.max(0, Number(entry.profileLevel ?? 0) + (progress.level - legacyLevel)),
      };
    }

    await writeJsonStateWith(dbInstanceRef, stateKey, { ...state, snapshotUsers: users, progressionModel: PROGRESSION_MODEL_VERSION });
  }
}

// Minden induláskor az XP-ből újraszámolja a chat-, hang- és profilszintet. Modellváltáskor (egyszer)
// a szintugrásért nem jár kredit és értesítés: a profile_level_notified felhúzódik az új szintre, és
// a már kifizetett szint akkor sem csökken, ha a kerekítés miatt valakinek 1 szinttel kevesebb lett.
async function backfillProfileProgress(dbInstanceRef) {
  const modelState = await readJsonStateWith(dbInstanceRef, PROGRESSION_MODEL_STATE_KEY).catch(() => null);
  const migrating = Number(modelState?.version) !== PROGRESSION_MODEL_VERSION;

  const rows = (await dbInstanceRef.all(`
    SELECT guild_id AS guildId,
           user_id AS userId,
           text_xp AS textXP,
           voice_xp AS voiceXP,
           text_level AS textLevel,
           voice_level AS voiceLevel,
           profile_xp AS profileXP,
           profile_level AS profileLevel,
           profile_level_notified AS profileLevelNotified
    FROM user_stats
  `)) ?? [];

  const updatesByGuild = new Map();
  for (const row of rows) {
    const progress = computeProfileProgress(row.textXP, row.voiceXP);
    const storedLevel = Number(row.profileLevel ?? 0);
    if (
      Number(row.textLevel ?? 0) === progress.text.level
      && Number(row.voiceLevel ?? 0) === progress.voice.level
      && Number(row.profileXP ?? 0) === progress.profileXP
      && storedLevel === progress.level
    ) {
      continue;
    }

    const notified = Number(row.profileLevelNotified ?? 0);
    let nextNotified = notified;
    if (migrating) {
      if (notified >= storedLevel) nextNotified = Math.max(notified, progress.level);
    } else if (notified === storedLevel || notified > progress.level) {
      nextNotified = progress.level;
    }

    if (!updatesByGuild.has(row.guildId)) updatesByGuild.set(row.guildId, []);
    updatesByGuild.get(row.guildId).push({
      userId: row.userId,
      textLevel: progress.text.level,
      voiceLevel: progress.voice.level,
      profileXP: progress.profileXP,
      profileLevel: progress.level,
      notified: nextNotified,
    });
  }

  for (const [guildId, updates] of updatesByGuild) {
    for (let offset = 0; offset < updates.length; offset += PROFILE_BACKFILL_BATCH_SIZE) {
      const chunk = updates.slice(offset, offset + PROFILE_BACKFILL_BATCH_SIZE);
      const caseParts = chunk.map(() => 'WHEN ? THEN ?').join(' ');
      const caseParams = (key) => chunk.flatMap((update) => [update.userId, update[key]]);
      const idPlaceholders = chunk.map(() => '?').join(', ');
      await dbInstanceRef.run(
        `
          UPDATE user_stats
          SET text_level = CASE user_id ${caseParts} ELSE text_level END,
              voice_level = CASE user_id ${caseParts} ELSE voice_level END,
              profile_xp = CASE user_id ${caseParts} ELSE profile_xp END,
              profile_level = CASE user_id ${caseParts} ELSE profile_level END,
              profile_level_notified = CASE user_id ${caseParts} ELSE profile_level_notified END
          WHERE guild_id = ?
            AND user_id IN (${idPlaceholders})
        `,
        ...caseParams('textLevel'),
        ...caseParams('voiceLevel'),
        ...caseParams('profileXP'),
        ...caseParams('profileLevel'),
        ...caseParams('notified'),
        guildId,
        ...chunk.map((update) => update.userId),
      );
    }
  }

  if (migrating) {
    await rebaseWeeklyHighlightsBaseline(dbInstanceRef, rows);
    await writeJsonStateWith(dbInstanceRef, PROGRESSION_MODEL_STATE_KEY, {
      version: PROGRESSION_MODEL_VERSION,
      migratedAt: Date.now(),
      rowsUpdated: [...updatesByGuild.values()].reduce((sum, updates) => sum + updates.length, 0),
    });
  }
}

async function ensureMysqlColumn(dbInstanceRef, tableName, columnName, definition) {
  const columns = await dbInstanceRef.all(`PRAGMA table_info(${tableName});`);
  const existingNames = new Set(columns.map((column) => String(column.name ?? '').toLowerCase()));
  if (!existingNames.has(String(columnName).toLowerCase())) {
    await dbInstanceRef.run(`ALTER TABLE ${quoteIdentifier(tableName)} ADD COLUMN ${definition}`);
    return true;
  }
  return false;
}

async function ensureMysqlIndex(dbInstanceRef, tableName, indexName, definition) {
  const rows = await dbInstanceRef.all(
    `
      SELECT INDEX_NAME AS indexName
      FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?
      LIMIT 1
    `,
    tableName,
    indexName,
  );

  if (Array.isArray(rows) && rows.length > 0) {
    return;
  }

  await dbInstanceRef.run(`CREATE INDEX ${quoteIdentifier(indexName)} ON ${quoteIdentifier(tableName)} ${definition}`);
}

async function ensureMysqlColumns(dbInstanceRef) {
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'rank_tier', 'rank_tier INT NOT NULL DEFAULT -1');
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'skill', 'skill DOUBLE NULL');
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'skill_rd', 'skill_rd DOUBLE NULL');
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'skill_vol', 'skill_vol DOUBLE NULL');
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'skill_at', 'skill_at BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'arena_players', 'elo_frac', 'elo_frac DOUBLE NULL');
  await ensureMysqlColumn(dbInstanceRef, 'arena_duels', 'loser_change', 'loser_change INT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'temp_voice_configs', 'allow_customization', 'allow_customization TINYINT(1) NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'tickets', 'close_reason', 'close_reason TEXT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'tickets', 'metadata_json', 'metadata_json LONGTEXT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'tickets', 'claimed_by', 'claimed_by VARCHAR(32) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'tickets', 'claimed_at', 'claimed_at BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'total_messages', 'total_messages BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'voice_seconds', 'voice_seconds BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'profile_xp', 'profile_xp BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'profile_level', 'profile_level INT NOT NULL DEFAULT 0');
  const profileLevelNotifiedAdded = await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'profile_level_notified', 'profile_level_notified INT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'last_message_at', 'last_message_at BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_balance', 'credit_balance BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_lifetime_earned', 'credit_lifetime_earned BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_last_text_snapshot', 'credit_last_text_snapshot BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_last_voice_snapshot', 'credit_last_voice_snapshot BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_last_payout_at', 'credit_last_payout_at BIGINT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'equipped_card_theme_id', 'equipped_card_theme_id VARCHAR(96) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'equipped_badge_id', 'equipped_badge_id VARCHAR(96) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'equipped_avatar_frame_id', 'equipped_avatar_frame_id VARCHAR(96) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'equipped_avatar_glow_id', 'equipped_avatar_glow_id VARCHAR(96) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'card_accent_color', 'card_accent_color VARCHAR(7) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_daily_streak', 'credit_daily_streak BIGINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn(dbInstanceRef, 'user_stats', 'credit_daily_last_claim_day', 'credit_daily_last_claim_day VARCHAR(16) NULL');
  await ensureMysqlColumn(dbInstanceRef, 'giveaways', 'description', 'description TEXT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'giveaways', 'image_url', 'image_url TEXT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'giveaways', 'winner_ids', 'winner_ids LONGTEXT NULL');
  await ensureMysqlColumn(dbInstanceRef, 'giveaways', 'completed_at', 'completed_at BIGINT NULL');

  await dbInstanceRef.run(`
    UPDATE user_stats
    SET credit_last_text_snapshot = text_xp,
        credit_last_voice_snapshot = voice_xp
    WHERE credit_last_text_snapshot IS NULL
       OR credit_last_voice_snapshot IS NULL
  `);

  if (profileLevelNotifiedAdded) {
    await dbInstanceRef.run(`
      UPDATE user_stats
      SET profile_level_notified = profile_level
    `);
  }

  await dbInstanceRef.run(`
    UPDATE giveaways
    SET winners_count = 1
    WHERE winners_count IS NULL OR winners_count < 1
  `);
}

async function ensureSqliteSchema(dbInstanceRef) {
  for (const statement of SQLITE_SCHEMA_STATEMENTS) {
    await runSchemaStatement(dbInstanceRef, statement);
  }

  await ensureSqliteColumns(dbInstanceRef);
  await backfillProfileProgress(dbInstanceRef);
  await dropRetiredSchema(dbInstanceRef);
  await persistNow();
}

// A tartós napló és az üzenet-pillanatképek táblái kiegészítők: ha a létrehozásuk valamiért nem sikerül, a bot ettől még elindul
// (a két szolgáltatás adatbázis-hibánál magától kihagyja az írást), nem áll le az egész.
const OPTIONAL_SCHEMA_TABLES = ['audit_log_archive', 'message_snapshots'];

async function runSchemaStatement(dbInstanceRef, statement) {
  try {
    await dbInstanceRef.run(statement);
  } catch (error) {
    if (!OPTIONAL_SCHEMA_TABLES.some((table) => String(statement).includes(table))) throw error;
    console.warn(`Opcionális tábla / index létrehozása sikertelen: ${error.message}`);
  }
}

// Egyszeri takarítás (2026-10-20, a tulajdonos kérésére): a semmire sem használt táblák, a megszűnt korona-dísz oszlopa és
// (teszt)vásárlása, valamint a megszüntetett e-sport rendszer állapota. Egyszer fut le (a jelzője az app_state-ben van); ha valami
// nem sikerül, a bot ettől elindul, és a következő induláskor újra megpróbálja.
const RETIRED_SCHEMA_CLEANUP_KEY = 'retired_schema_cleanup';
const RETIRED_SCHEMA_CLEANUP_VERSION = 1;
const RETIRED_TABLES = ['casino_bets', 'reaction_times', 'shop_items'];
const RETIRED_USER_STATS_COLUMNS = ['equipped_avatar_crown_id'];
const RETIRED_APP_STATE_KEYS = ['esports_match_state', 'esports_news_state'];
const RETIRED_SHOP_ITEM_PREFIX = 'avatar-deco:crown:';

async function dropRetiredSchema(dbInstanceRef) {
  try {
    const done = await readJsonStateWith(dbInstanceRef, RETIRED_SCHEMA_CLEANUP_KEY).catch(() => null);
    if (Number(done?.version) >= RETIRED_SCHEMA_CLEANUP_VERSION) {
      return;
    }
    for (const table of RETIRED_TABLES) {
      await dbInstanceRef.run(`DROP TABLE IF EXISTS ${quoteIdentifier(table)}`);
    }
    const columns = await dbInstanceRef.all('PRAGMA table_info(user_stats);');
    const existing = new Set(columns.map((column) => String(column.name ?? '').toLowerCase()));
    for (const column of RETIRED_USER_STATS_COLUMNS) {
      if (existing.has(column)) {
        await dbInstanceRef.run(`ALTER TABLE ${quoteIdentifier('user_stats')} DROP COLUMN ${quoteIdentifier(column)}`);
      }
    }
    await dbInstanceRef.run(
      `DELETE FROM app_state WHERE state_key IN (${RETIRED_APP_STATE_KEYS.map(() => '?').join(', ')})`,
      ...RETIRED_APP_STATE_KEYS,
    );
    await dbInstanceRef.run('DELETE FROM shop_purchases WHERE shop_item_id LIKE ?', `${RETIRED_SHOP_ITEM_PREFIX}%`);
    await writeJsonStateWith(dbInstanceRef, RETIRED_SCHEMA_CLEANUP_KEY, {
      version: RETIRED_SCHEMA_CLEANUP_VERSION,
      at: new Date().toISOString(),
    });
  } catch (error) {
    console.warn(`Adatbázis-takarítás (régi táblák, korona-oszlop) sikertelen, a következő induláskor újra megpróbálom: ${error.message}`);
  }
}

async function ensureMysqlSchema(dbInstanceRef) {
  for (const statement of MYSQL_SCHEMA_STATEMENTS) {
    await runSchemaStatement(dbInstanceRef, statement);
  }

  await ensureMysqlColumns(dbInstanceRef);

  for (const index of MYSQL_INDEX_DEFINITIONS) {
    try {
      await ensureMysqlIndex(dbInstanceRef, index.table, index.name, index.definition);
    } catch (error) {
      if (!OPTIONAL_SCHEMA_TABLES.includes(index.table)) throw error;
      console.warn(`Opcionális index létrehozása sikertelen (${index.name}): ${error.message}`);
    }
  }

  await backfillProfileProgress(dbInstanceRef);
  await dropRetiredSchema(dbInstanceRef);
}

async function initSqliteDatabase() {
  if (dbInstance) {
    return dbInstance;
  }

  sqliteDbPath = resolveSqliteDatabasePath();
  await fs.mkdir(path.dirname(sqliteDbPath), { recursive: true });

  const { database } = await openSqliteDatabase(sqliteDbPath);
  sqlDb = database;
  dbInstance = wrapSqliteDb(database);
  markConnectSuccess();

  await ensureSqliteSchema(dbInstance);
  return dbInstance;
}

// One-time diagnostic at startup: our own MYSQL_CONNECTION_LIMIT is an app-side guess at
// what the hosting plan allows. If it's set far below what the server actually permits,
// that's a real, fixable capacity bottleneck (not just a startup-burst timing issue) - this
// makes the actual ceiling and current load visible without ever connecting to the DB from
// outside the running bot process.
async function probeMysqlServerLimits(pool) {
  try {
    const [[maxConnRow]] = await pool.query("SHOW VARIABLES LIKE 'max_connections'");
    const [[maxUsedRow]] = await pool.query("SHOW STATUS LIKE 'Max_used_connections'");
    const [[threadsRow]] = await pool.query("SHOW STATUS LIKE 'Threads_connected'");
    const [[maxUserConnRow]] = await pool.query("SHOW VARIABLES LIKE 'max_user_connections'");

    let accountMaxUserConnections = null;
    try {
      const [grantRows] = await pool.query('SHOW GRANTS FOR CURRENT_USER()');
      for (const row of grantRows) {
        const grantText = Object.values(row)[0];
        const match = typeof grantText === 'string' && grantText.match(/MAX_USER_CONNECTIONS\s+(\d+)/i);
        if (match) {
          accountMaxUserConnections = Number.parseInt(match[1], 10);
        }
      }
    } catch {
      // SHOW GRANTS can be restricted on some shared hosts - not fatal, just skip it.
    }

    const serverMaxConnections = Number.parseInt(maxConnRow?.Value, 10);
    const serverMaxUsedConnections = Number.parseInt(maxUsedRow?.Value, 10);
    const serverThreadsConnected = Number.parseInt(threadsRow?.Value, 10);
    const globalMaxUserConnections = Number.parseInt(maxUserConnRow?.Value, 10);

    databaseTelemetry.serverMaxConnections = Number.isFinite(serverMaxConnections) ? serverMaxConnections : null;
    databaseTelemetry.serverMaxUsedConnections = Number.isFinite(serverMaxUsedConnections) ? serverMaxUsedConnections : null;
    databaseTelemetry.serverThreadsConnectedAtProbe = Number.isFinite(serverThreadsConnected) ? serverThreadsConnected : null;
    databaseTelemetry.serverLimitsProbedAt = new Date().toISOString();
    databaseTelemetry.accountMaxUserConnections = Number.isFinite(accountMaxUserConnections)
      ? accountMaxUserConnections
      : (Number.isFinite(globalMaxUserConnections) && globalMaxUserConnections > 0 ? globalMaxUserConnections : null);

    // Not printed to console - every boot triggered this line, purely informational and pure
    // clutter for day-to-day startup. The numbers are still captured above and visible on demand
    // via runtime-state.json (extra.database.telemetry) whenever anyone actually needs them.
  } catch (error) {
    // Purely informational - never let this block startup or the real connection check.
    console.warn(`MySQL szerver diagnosztika sikertelen (nem kritikus): ${error.message}`);
  }
}

async function initMysqlDatabase() {
  if (dbInstance) {
    return dbInstance;
  }

  const pool = await getMysqlPool();
  try {
    await pool.query('SELECT 1');
    markConnectSuccess();
  } catch (error) {
    markConnectError(error);
    throw error;
  }

  await probeMysqlServerLimits(pool);

  dbInstance = createMysqlWrapper();
  await ensureMysqlSchema(dbInstance);
  return dbInstance;
}

async function initDatabase() {
  if (dbInstance) {
    return dbInstance;
  }

  if (DATABASE_PROVIDER === 'mysql') {
    if (!mysqlInitPromise) {
      mysqlInitPromise = initMysqlDatabase()
        .catch(async (error) => {
          dbInstance = null;
          await closeMysqlPool('init_failed');
          throw error;
        })
        .finally(() => {
          mysqlInitPromise = null;
        });
    }
    return mysqlInitPromise;
  }

  return initSqliteDatabase();
}

module.exports = {
  isDatabaseUnavailableError,
  isDatabaseOutageActive,
  flushDatabase,
  getDatabasePath,
  getDatabaseProvider,
  getDatabaseRuntimeInfo,
  getDatabaseTarget,
  getJsonState,
  getTrackedDatabaseEntries,
  initDatabase,
  setJsonState,
  withTransaction,
};
