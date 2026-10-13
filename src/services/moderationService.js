const { EventEmitter } = require('events');
const { initDatabase } = require('../database');

// Minden létrehozott moderációs ügyről értesít ('case'): a biztonsági őr ebből ismeri fel a szokatlan adminisztrátori aktivitást.
const moderationEvents = new EventEmitter();

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MONTH_MS = 30 * DAY_MS;
// A Discord legfeljebb 28 napos timeoutot enged.
const MAX_TIMEOUT_MS = 28 * DAY_MS;
const MAX_WARN_EXPIRY_MS = 6 * MONTH_MS;
const MAX_WARN_EXPIRY_DAYS = Math.floor(MAX_WARN_EXPIRY_MS / DAY_MS);
const WARN_POLICY = [
  { minimumWarns: 1, warnExpiresAfterMs: 1 * MONTH_MS, actionType: 'none' },
  { minimumWarns: 2, warnExpiresAfterMs: 1 * MONTH_MS, actionType: 'timeout', durationMs: 1 * HOUR_MS },
  { minimumWarns: 3, warnExpiresAfterMs: 2 * MONTH_MS, actionType: 'timeout', durationMs: 6 * HOUR_MS },
  { minimumWarns: 4, warnExpiresAfterMs: 3 * MONTH_MS, actionType: 'timeout', durationMs: 1 * DAY_MS },
  { minimumWarns: 5, warnExpiresAfterMs: 3 * MONTH_MS, actionType: 'timeout', durationMs: 3 * DAY_MS },
  { minimumWarns: 6, warnExpiresAfterMs: 3 * MONTH_MS, actionType: 'timeout', durationMs: 7 * DAY_MS },
  { minimumWarns: 7, warnExpiresAfterMs: 4 * MONTH_MS, actionType: 'timeout', durationMs: 10 * DAY_MS },
  { minimumWarns: 8, warnExpiresAfterMs: 5 * MONTH_MS, actionType: 'timeout', durationMs: 14 * DAY_MS },
  { minimumWarns: 9, warnExpiresAfterMs: 6 * MONTH_MS, actionType: 'ban' },
];

const ACTION_LABELS = {
  warn: 'Warn kiadva',
  warn_clear: 'Warn törölve',
  timeout: 'Timeout beállítva',
  timeout_remove: 'Timeout feloldva',
  kick: 'Tag kirúgva',
  ban: 'Tag kitiltva',
  unban: 'Kitiltás feloldva',
  note: 'Admin jegyzet',
  nickname: 'Nicknév módosítva',
  role_add: 'Szerep hozzáadva',
  role_remove: 'Szerep elvéve',
};

// Serializes concurrent warn-creation calls per guild:user so two near-simultaneous warns
// (two moderators, or a double-click) can't both read the same pre-insert warn count and
// both get tagged with the same escalation tier - the second warn would then apply a weaker
// timeout than it should. Same locking pattern as inviteModeration.js's runInviteModerationSerial.
const warnCreationLocks = new Map();

async function runWarnCreationSerial(guildId, userId, task) {
  const key = `${guildId}:${userId}`;
  const previous = warnCreationLocks.get(key) ?? Promise.resolve();
  let releaseCurrent;
  const current = new Promise((resolve) => {
    releaseCurrent = resolve;
  });
  const queued = previous.finally(() => current);
  warnCreationLocks.set(key, queued);

  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    releaseCurrent();
    setTimeout(() => {
      const active = warnCreationLocks.get(key);
      if (active === queued) {
        warnCreationLocks.delete(key);
      }
    }, 0);
  }
}

function serializeMetadata(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }
  return JSON.stringify(value);
}

function parseMetadata(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') {
    return null;
  }

  try {
    return JSON.parse(rawValue);
  } catch {
    return null;
  }
}

function buildInClause(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Az IN záradékhoz legalább egy érték szükséges.');
  }
  return `(${values.map(() => '?').join(', ')})`;
}

function normalizeCaseRow(row) {
  if (!row) {
    return null;
  }

  return {
    id: Number(row.id),
    guildId: row.guildId,
    userId: row.userId,
    moderatorId: row.moderatorId,
    actionType: row.actionType,
    reason: row.reason,
    evidence: row.evidence ?? null,
    metadata: parseMetadata(row.metadataJson),
    createdAt: Number(row.createdAt ?? 0),
    expiresAt: row.expiresAt === null || row.expiresAt === undefined ? null : Number(row.expiresAt),
    active: Boolean(row.active),
    resolvedAt: row.resolvedAt === null || row.resolvedAt === undefined ? null : Number(row.resolvedAt),
    resolvedBy: row.resolvedBy ?? null,
    resolutionNote: row.resolutionNote ?? null,
  };
}

function getWarnPolicyForCount(warnCount) {
  let match = null;
  for (const policy of WARN_POLICY) {
    if (warnCount >= policy.minimumWarns) {
      match = policy;
    }
  }
  return match;
}

function getActionLabel(actionType) {
  return ACTION_LABELS[actionType] ?? actionType;
}

function formatDurationHuman(durationMs) {
  const safeDuration = Math.max(0, Math.floor(Number(durationMs ?? 0)));
  if (safeDuration === 0) {
    return '0 perc';
  }

  if (safeDuration % DAY_MS === 0) {
    const totalDays = Math.floor(safeDuration / DAY_MS);
    if (totalDays >= 30 && totalDays % 30 === 0) {
      const totalMonths = Math.floor(totalDays / 30);
      return `${totalMonths} hónap`;
    }
  }

  const totalMinutes = Math.floor(safeDuration / MINUTE_MS);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];

  if (days > 0) {
    parts.push(`${days} nap`);
  }
  if (hours > 0) {
    parts.push(`${hours} óra`);
  }
  if (minutes > 0) {
    parts.push(`${minutes} perc`);
  }

  return parts.join(' ');
}

function describeWarnPolicy() {
  return WARN_POLICY.map((entry) => ({
    minimumWarns: entry.minimumWarns,
    warnExpiresAfterMs: entry.warnExpiresAfterMs,
    warnExpiresAfterLabel: formatDurationHuman(entry.warnExpiresAfterMs),
    actionType: entry.actionType,
    durationMs: entry.durationMs ?? null,
    durationLabel: entry.durationMs ? formatDurationHuman(entry.durationMs) : null,
  }));
}

async function createModerationCase({
  guildId,
  userId,
  moderatorId,
  actionType,
  reason,
  evidence = null,
  metadata = null,
  expiresAt = null,
  active = false,
}) {
  const db = await initDatabase();
  const createdAt = Date.now();
  const result = await db.run(
    `
      INSERT INTO moderation_cases (
        guild_id,
        user_id,
        moderator_id,
        action_type,
        reason,
        evidence,
        metadata_json,
        created_at,
        expires_at,
        active
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    guildId,
    userId,
    moderatorId,
    actionType,
    reason,
    evidence,
    serializeMetadata(metadata),
    createdAt,
    expiresAt,
    active ? 1 : 0,
  );

  const created = await getModerationCaseById(guildId, result.lastID);
  try {
    moderationEvents.emit('case', { guildId, userId, moderatorId, actionType, reason, metadata, caseId: result.lastID });
  } catch (error) {
    console.warn(`Moderációs esemény figyelő hiba: ${error.message}`);
  }
  return created;
}

async function getModerationCaseById(guildId, caseId) {
  const db = await initDatabase();
  const row = await db.get(
    `
      SELECT
        id,
        guild_id AS guildId,
        user_id AS userId,
        moderator_id AS moderatorId,
        action_type AS actionType,
        reason,
        evidence,
        metadata_json AS metadataJson,
        created_at AS createdAt,
        expires_at AS expiresAt,
        active,
        resolved_at AS resolvedAt,
        resolved_by AS resolvedBy,
        resolution_note AS resolutionNote
      FROM moderation_cases
      WHERE guild_id = ? AND id = ?
      LIMIT 1
    `,
    guildId,
    caseId,
  );
  return normalizeCaseRow(row);
}

async function expireModerationCases(guildId, userId = null, actionTypes = ['warn', 'timeout']) {
  const db = await initDatabase();
  const now = Date.now();
  const params = [now, 'Lejárt', now, guildId];
  const conditions = [
    'active = 1',
    'expires_at IS NOT NULL',
    'expires_at <= ?',
    'guild_id = ?',
    `action_type IN ${buildInClause(actionTypes)}`,
  ];

  if (userId) {
    conditions.push('user_id = ?');
  }

  params.push(...actionTypes);
  if (userId) {
    params.push(userId);
  }

  await db.run(
    `
      UPDATE moderation_cases
      SET active = 0,
          resolved_at = ?,
          resolution_note = ?
      WHERE ${conditions.join(' AND ')}
    `,
    ...params,
  );
}

async function closeActiveCases({
  guildId,
  userId,
  actionType,
  moderatorId = null,
  resolutionNote = 'Lezárva',
}) {
  const db = await initDatabase();
  const now = Date.now();
  await db.run(
    `
      UPDATE moderation_cases
      SET active = 0,
          resolved_at = ?,
          resolved_by = ?,
          resolution_note = ?
      WHERE guild_id = ?
        AND user_id = ?
        AND action_type = ?
        AND active = 1
    `,
    now,
    moderatorId,
    resolutionNote,
    guildId,
    userId,
    actionType,
  );
}

async function listModerationCases(guildId, userId, options = {}) {
  const db = await initDatabase();
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(50, options.limit)) : 10;
  const actionTypes = Array.isArray(options.actionTypes) ? options.actionTypes.filter(Boolean) : [];
  const conditions = ['guild_id = ?', 'user_id = ?'];
  const params = [guildId, userId];

  if (actionTypes.length > 0) {
    conditions.push(`action_type IN ${buildInClause(actionTypes)}`);
    params.push(...actionTypes);
  }

  if (options.activeOnly) {
    conditions.push('active = 1');
  }

  if (!options.includeExpired) {
    conditions.push('(expires_at IS NULL OR expires_at > ?)');
    params.push(Date.now());
  }

  const rows = await db.all(
    `
      SELECT
        id,
        guild_id AS guildId,
        user_id AS userId,
        moderator_id AS moderatorId,
        action_type AS actionType,
        reason,
        evidence,
        metadata_json AS metadataJson,
        created_at AS createdAt,
        expires_at AS expiresAt,
        active,
        resolved_at AS resolvedAt,
        resolved_by AS resolvedBy,
        resolution_note AS resolutionNote
      FROM moderation_cases
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT ?
    `,
    ...params,
    limit,
  );

  return rows.map((row) => normalizeCaseRow(row));
}

async function getActiveWarns(guildId, userId) {
  return listModerationCases(guildId, userId, {
    actionTypes: ['warn'],
    activeOnly: true,
    includeExpired: false,
    limit: 25,
  });
}

async function getActiveTimeoutCase(guildId, userId) {
  const cases = await listModerationCases(guildId, userId, {
    actionTypes: ['timeout'],
    activeOnly: true,
    includeExpired: false,
    limit: 1,
  });
  return cases[0] ?? null;
}

async function listGuildActiveWarns(guildId) {
  const db = await initDatabase();
  const rows = await db.all(
    `
      SELECT
        id,
        guild_id AS guildId,
        user_id AS userId,
        moderator_id AS moderatorId,
        action_type AS actionType,
        reason,
        evidence,
        metadata_json AS metadataJson,
        created_at AS createdAt,
        expires_at AS expiresAt,
        active,
        resolved_at AS resolvedAt,
        resolved_by AS resolvedBy,
        resolution_note AS resolutionNote
      FROM moderation_cases
      WHERE guild_id = ?
        AND action_type = 'warn'
        AND active = 1
        AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY user_id ASC, created_at DESC
    `,
    guildId,
    Date.now(),
  );

  return rows.map((row) => normalizeCaseRow(row));
}

async function createWarnCase({ guildId, userId, moderatorId, reason, evidence = null, metadata = null }) {
  return runWarnCreationSerial(guildId, userId, async () => {
    await expireModerationCases(guildId, userId, ['warn']);
    const existingWarns = await getActiveWarns(guildId, userId);
    const nextWarnCount = existingWarns.length + 1;
    const policy = getWarnPolicyForCount(nextWarnCount);
    const warnExpiresAfterMs = policy?.warnExpiresAfterMs ?? MONTH_MS;

    const warnCase = await createModerationCase({
      guildId,
      userId,
      moderatorId,
      actionType: 'warn',
      reason,
      evidence,
      metadata: {
        ...(metadata ?? {}),
        warnCountAtIssue: nextWarnCount,
        warnExpiresAfterMs,
      },
      expiresAt: Date.now() + warnExpiresAfterMs,
      active: true,
    });
    const activeWarns = await getActiveWarns(guildId, userId);

    return {
      warnCase,
      activeWarns,
      warnCount: activeWarns.length,
      policy: getWarnPolicyForCount(activeWarns.length),
      warnExpiresAfterMs,
    };
  });
}

async function clearWarnCase({ guildId, caseId, moderatorId, reason = 'Warn törölve' }) {
  await expireModerationCases(guildId, null, ['warn']);
  const warnCase = await getModerationCaseById(guildId, caseId);
  if (!warnCase || warnCase.actionType !== 'warn') {
    return { ok: false, code: 'not_found' };
  }
  if (!warnCase.active) {
    return { ok: false, code: 'inactive', warnCase };
  }

  const db = await initDatabase();
  const resolvedAt = Date.now();
  await db.run(
    `
      UPDATE moderation_cases
      SET active = 0,
          resolved_at = ?,
          resolved_by = ?,
          resolution_note = ?
      WHERE guild_id = ? AND id = ?
    `,
    resolvedAt,
    moderatorId,
    reason,
    guildId,
    caseId,
  );

  const clearCase = await createModerationCase({
    guildId,
    userId: warnCase.userId,
    moderatorId,
    actionType: 'warn_clear',
    reason,
    metadata: { warnCaseId: caseId },
    active: false,
  });
  const activeWarns = await getActiveWarns(guildId, warnCase.userId);

  return {
    ok: true,
    warnCase: await getModerationCaseById(guildId, caseId),
    clearCase,
    activeWarns,
    warnCount: activeWarns.length,
  };
}

async function createTimeoutCase({
  guildId,
  userId,
  moderatorId,
  reason,
  durationMs,
  metadata = null,
}) {
  const normalizedDuration = Math.max(MINUTE_MS, Math.min(MAX_TIMEOUT_MS, Math.floor(Number(durationMs ?? 0))));
  await expireModerationCases(guildId, userId, ['timeout']);
  await closeActiveCases({
    guildId,
    userId,
    actionType: 'timeout',
    moderatorId,
    resolutionNote: 'Felülírva új timeouttal',
  });

  return createModerationCase({
    guildId,
    userId,
    moderatorId,
    actionType: 'timeout',
    reason,
    metadata: {
      ...(metadata ?? {}),
      durationMs: normalizedDuration,
    },
    expiresAt: Date.now() + normalizedDuration,
    active: true,
  });
}

async function clearTimeoutCases({ guildId, userId, moderatorId, reason = 'Timeout feloldva' }) {
  await expireModerationCases(guildId, userId, ['timeout']);
  const activeTimeout = await getActiveTimeoutCase(guildId, userId);
  if (!activeTimeout) {
    return { ok: false, code: 'not_found' };
  }

  await closeActiveCases({
    guildId,
    userId,
    actionType: 'timeout',
    moderatorId,
    resolutionNote: reason,
  });

  const clearCase = await createModerationCase({
    guildId,
    userId,
    moderatorId,
    actionType: 'timeout_remove',
    reason,
    metadata: { timeoutCaseId: activeTimeout.id },
    active: false,
  });

  return {
    ok: true,
    previousTimeout: activeTimeout,
    clearCase,
  };
}

async function recordModerationAction({
  guildId,
  userId,
  moderatorId,
  actionType,
  reason,
  evidence = null,
  metadata = null,
}) {
  return createModerationCase({
    guildId,
    userId,
    moderatorId,
    actionType,
    reason,
    evidence,
    metadata,
    active: false,
  });
}

// Egy tag teljes ügyelőzménye lapozva (a lejárt és lezárt ügyekkel együtt), a legújabb elöl.
async function listMemberCasesPage(guildId, userId, { limit = 8, offset = 0 } = {}) {
  const db = await initDatabase();
  const safeLimit = Math.max(1, Math.min(25, Math.floor(Number(limit) || 8)));
  const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
  const [rows, totalRow] = await Promise.all([
    db.all(
      `
        SELECT
          id,
          guild_id AS guildId,
          user_id AS userId,
          moderator_id AS moderatorId,
          action_type AS actionType,
          reason,
          evidence,
          metadata_json AS metadataJson,
          created_at AS createdAt,
          expires_at AS expiresAt,
          active,
          resolved_at AS resolvedAt,
          resolved_by AS resolvedBy,
          resolution_note AS resolutionNote
        FROM moderation_cases
        WHERE guild_id = ? AND user_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?
      `,
      guildId,
      userId,
      safeLimit,
      safeOffset,
    ),
    db.get(
      'SELECT COUNT(*) AS total FROM moderation_cases WHERE guild_id = ? AND user_id = ?',
      guildId,
      userId,
    ),
  ]);

  return {
    cases: rows.map((row) => normalizeCaseRow(row)),
    total: Number(totalRow?.total ?? 0),
  };
}

// Ügyek száma típusonként, pl. { warn: 4, timeout: 2, note: 1 }.
async function countMemberCasesByType(guildId, userId) {
  const db = await initDatabase();
  const rows = await db.all(
    `
      SELECT action_type AS actionType, COUNT(*) AS total
      FROM moderation_cases
      WHERE guild_id = ? AND user_id = ?
      GROUP BY action_type
    `,
    guildId,
    userId,
  );
  return Object.fromEntries(rows.map((row) => [row.actionType, Number(row.total ?? 0)]));
}

async function addModerationNote({ guildId, userId, moderatorId, text, metadata = null }) {
  return createModerationCase({
    guildId,
    userId,
    moderatorId,
    actionType: 'note',
    reason: text,
    metadata,
    active: false,
  });
}

async function getMemberModerationOverview(guildId, userId, options = {}) {
  const [activeWarns, activeTimeout, recentCases] = await Promise.all([
    getActiveWarns(guildId, userId),
    getActiveTimeoutCase(guildId, userId),
    listModerationCases(guildId, userId, {
      includeExpired: true,
      limit: Number.isFinite(options.recentLimit) ? options.recentLimit : 8,
    }),
  ]);

  return {
    maxWarnExpiryDays: MAX_WARN_EXPIRY_DAYS,
    activeWarns,
    warnCount: activeWarns.length,
    activeTimeout,
    recentCases,
    policy: getWarnPolicyForCount(activeWarns.length),
  };
}

module.exports = {
  MAX_TIMEOUT_MS,
  MAX_WARN_EXPIRY_DAYS,
  addModerationNote,
  closeActiveCases,
  countMemberCasesByType,
  clearTimeoutCases,
  clearWarnCase,
  createTimeoutCase,
  createWarnCase,
  describeWarnPolicy,
  expireModerationCases,
  formatDurationHuman,
  getActionLabel,
  getActiveTimeoutCase,
  getActiveWarns,
  getMemberModerationOverview,
  getModerationCaseById,
  getWarnPolicyForCount,
  listGuildActiveWarns,
  listMemberCasesPage,
  listModerationCases,
  moderationEvents,
  recordModerationAction,
};
