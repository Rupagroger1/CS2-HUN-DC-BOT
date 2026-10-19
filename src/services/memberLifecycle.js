const { initDatabase, isDatabaseOutageActive, isDatabaseUnavailableError } = require('../database');
const { withTimeout } = require('./asyncUtils');

// A be-/kilépési napló adatforrásai. Minden lekérdezés opcionális kiegészítés: hiba vagy lassú adatbázis
// esetén a napló ezek nélkül megy ki, ezért itt nem dobunk tovább hibát.

const QUERY_TIMEOUT_MS = 5000;
const WARN_THROTTLE_MS = 10 * 60 * 1000;
const lastWarnAt = new Map();

function warnThrottled(key, error) {
  if (isDatabaseUnavailableError(error)) return;
  // A saját 5 mp-es időkorlátunk akadozó adatbázisnál is lejár: azt az adatbázis-modul már összesítve jelzi.
  if (error?.code === 'ASYNC_OPERATION_TIMEOUT' && isDatabaseOutageActive()) return;
  const now = Date.now();
  if (now - (lastWarnAt.get(key) ?? 0) < WARN_THROTTLE_MS) return;
  lastWarnAt.set(key, now);
  console.warn(`Tagnapló (${key}) hiba: ${error.message}`);
}

async function runQuery(key, task, fallback = null) {
  try {
    return await withTimeout(async () => task(await initDatabase()), QUERY_TIMEOUT_MS, `Tagnapló: ${key}`);
  } catch (error) {
    warnThrottled(key, error);
    return fallback;
  }
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function toTimestamp(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

async function getLifecycle(guildId, userId) {
  return runQuery('előzmények', async (db) => {
    const row = await db.get(
      `
        SELECT join_count AS joinCount,
               leave_count AS leaveCount,
               last_joined_at AS lastJoinedAt,
               last_left_at AS lastLeftAt
        FROM member_lifecycle
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );
    if (!row) return null;
    return {
      joinCount: toNumber(row.joinCount),
      leaveCount: toNumber(row.leaveCount),
      lastJoinedAt: toTimestamp(row.lastJoinedAt),
      lastLeftAt: toTimestamp(row.lastLeftAt),
    };
  });
}

async function recordJoin(guildId, userId, joinedAt) {
  await runQuery('belépés mentése', (db) => db.run(
    `
      INSERT INTO member_lifecycle (guild_id, user_id, join_count, leave_count, first_joined_at, last_joined_at)
      VALUES (?, ?, 1, 0, ?, ?)
      ON CONFLICT(guild_id, user_id)
      DO UPDATE SET join_count = join_count + 1, last_joined_at = excluded.last_joined_at
    `,
    guildId,
    userId,
    joinedAt,
    joinedAt,
  ));
}

// Ha a tagról még nincs sor (a napló bevezetése előtt lépett be), a kilépés egy belépést is rögzít.
async function recordLeave(guildId, userId, { joinedAt = null, leftAt, departure }) {
  await runQuery('kilépés mentése', (db) => db.run(
    `
      INSERT INTO member_lifecycle (guild_id, user_id, join_count, leave_count, first_joined_at, last_joined_at, last_left_at, last_departure)
      VALUES (?, ?, 1, 1, ?, ?, ?, ?)
      ON CONFLICT(guild_id, user_id)
      DO UPDATE SET leave_count = leave_count + 1, last_left_at = excluded.last_left_at, last_departure = excluded.last_departure
    `,
    guildId,
    userId,
    joinedAt,
    joinedAt,
    leftAt,
    departure,
  ));
}

// Csak olvas: a getUserStats sort hozna létre minden új belépőnek.
async function getProfileSummary(guildId, userId) {
  return runQuery('profil', async (db) => {
    const row = await db.get(
      `
        SELECT profile_level AS profileLevel,
               total_messages AS totalMessages,
               voice_seconds AS voiceSeconds
        FROM user_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );
    if (!row) return null;
    return {
      profileLevel: toNumber(row.profileLevel),
      totalMessages: toNumber(row.totalMessages),
      voiceSeconds: toNumber(row.voiceSeconds),
    };
  });
}

async function getModerationSummary(guildId, userId, now = Date.now()) {
  return runQuery('moderáció', async (db) => {
    const row = await db.get(
      `
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN action_type = 'warn' AND active = 1 AND (expires_at IS NULL OR expires_at > ?) THEN 1 ELSE 0 END) AS activeWarns
        FROM moderation_cases
        WHERE guild_id = ? AND user_id = ?
      `,
      now,
      guildId,
      userId,
    );
    return {
      total: toNumber(row?.total),
      activeWarns: toNumber(row?.activeWarns),
    };
  });
}

// A belépés forrása (invite tracker). Kilépéskor a tracker ezt a sort törli, ezért a kilépés kezelője
// rögtön az esemény elején olvassa (a tracker eseménykezelője később fut).
async function getMemberSource(guildId, memberId) {
  return runQuery('belépési forrás', async (db) => {
    const row = await db.get(
      `
        SELECT source_type AS sourceType,
               invite_code AS inviteCode,
               inviter_id AS inviterId
        FROM invite_member_sources
        WHERE guild_id = ? AND member_id = ?
      `,
      guildId,
      memberId,
    );
    if (row) {
      return {
        sourceType: row.sourceType ?? null,
        inviteCode: row.inviteCode ?? null,
        inviterId: row.inviterId ?? null,
      };
    }
    const legacy = await db.get(
      `
        SELECT inviter_id AS inviterId
        FROM invite_members
        WHERE guild_id = ? AND member_id = ?
      `,
      guildId,
      memberId,
    );
    return legacy?.inviterId ? { sourceType: 'normal', inviteCode: null, inviterId: legacy.inviterId } : null;
  });
}

module.exports = {
  getLifecycle,
  getMemberSource,
  getModerationSummary,
  getProfileSummary,
  recordJoin,
  recordLeave,
};
