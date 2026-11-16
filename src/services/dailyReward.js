const { initDatabase, withTransaction } = require('../database');

const CREDIT_DAILY_BASE = (() => {
  const raw = Number.parseInt(process.env.CREDIT_DAILY_BASE ?? '2000', 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : 2000;
})();
const CREDIT_DAILY_STREAK_BONUS = (() => {
  const raw = Number.parseInt(process.env.CREDIT_DAILY_STREAK_BONUS ?? '150', 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : 150;
})();
const CREDIT_DAILY_STREAK_CAP_DAYS = (() => {
  const raw = Number.parseInt(process.env.CREDIT_DAILY_STREAK_CAP_DAYS ?? '20', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 20;
})();
// Ugyanazt az idozonat hasznaljuk, mint a kredit-kuldes napi limitje (economy.js) - igy a
// "nap" fogalma szerver-szinten konzisztens minden napi-jellegu mechanikan at.
const CREDIT_DAILY_TIMEZONE = (() => {
  const raw = String(process.env.CREDIT_TRANSFER_DAILY_TIMEZONE ?? 'Europe/Budapest').trim();
  return raw || 'Europe/Budapest';
})();

function createDayKeyFormatter(timeZone) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' };
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
  }
}

const DAY_KEY_FORMATTER = createDayKeyFormatter(CREDIT_DAILY_TIMEZONE);

function getDayKey(timestampMs = Date.now()) {
  const parts = DAY_KEY_FORMATTER.formatToParts(new Date(timestampMs));
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return DAY_KEY_FORMATTER.format(new Date(timestampMs));
}

// A következő "nap" kezdete (a beállított időzónában, ms): ekkor lehet újra felvenni a jutalmat.
function getNextResetAt(nowMs = Date.now()) {
  const todayKey = getDayKey(nowMs);
  const coarseStepMs = 30 * 60 * 1000;
  let low = nowMs;
  let high = nowMs + coarseStepMs;
  // Max. ~50 óra előre keresünk (nyári/téli időszámítás-váltáskor is bőven elég).
  for (let i = 0; i < 100 && getDayKey(high) === todayKey; i += 1) {
    low = high;
    high += coarseStepMs;
  }
  while (high - low > 1000) {
    const mid = Math.floor((low + high) / 2);
    if (getDayKey(mid) === todayKey) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return high;
}

function dayKeyToUtcDate(dayKey) {
  const [year, month, day] = dayKey.split('-').map((part) => Number.parseInt(part, 10));
  return new Date(Date.UTC(year, month - 1, day));
}

function daysBetween(dayKeyA, dayKeyB) {
  const a = dayKeyToUtcDate(dayKeyA).getTime();
  const b = dayKeyToUtcDate(dayKeyB).getTime();
  return Math.round((b - a) / 86400000);
}

function computeReward(streak) {
  const cappedStreak = Math.min(Math.max(1, streak), CREDIT_DAILY_STREAK_CAP_DAYS);
  return CREDIT_DAILY_BASE + (cappedStreak - 1) * CREDIT_DAILY_STREAK_BONUS;
}

async function ensureUserRow(db, guildId, userId) {
  await db.run(
    `
      INSERT INTO user_stats (guild_id, user_id)
      VALUES (?, ?)
      ON CONFLICT(guild_id, user_id) DO NOTHING
    `,
    guildId,
    userId,
  );
}

async function getDailyRewardPreview({ guildId, userId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const row = await db.get(
    `
      SELECT credit_balance as balance,
             credit_daily_streak as streak,
             credit_daily_last_claim_day as lastClaimDay
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const todayKey = getDayKey();
  const lastClaimDay = row?.lastClaimDay ?? null;
  const alreadyClaimedToday = lastClaimDay === todayKey;
  const currentStreak = Number(row?.streak ?? 0);
  const nextStreak = !lastClaimDay
    ? 1
    : (alreadyClaimedToday ? currentStreak : (daysBetween(lastClaimDay, todayKey) === 1 ? currentStreak + 1 : 1));

  return {
    balance: Number(row?.balance ?? 0),
    alreadyClaimedToday,
    currentStreak,
    nextStreak,
    nextReward: computeReward(nextStreak),
    // Ha ma már felvette, a holnapi jutalom a következő sorozat-érték alapján számolódik.
    tomorrowReward: computeReward(alreadyClaimedToday ? currentStreak + 1 : nextStreak + 1),
    nextResetAt: getNextResetAt(),
    todayKey,
  };
}

async function claimDailyReward({ guildId, userId }) {
  const db = await initDatabase();
  const todayKey = getDayKey();

  let result;
  await withTransaction('claimDailyReward', async () => {
    await ensureUserRow(db, guildId, userId);

    const row = await db.get(
      `
        SELECT credit_daily_streak as streak, credit_daily_last_claim_day as lastClaimDay
        FROM user_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );

    const lastClaimDay = row?.lastClaimDay ?? null;
    if (lastClaimDay === todayKey) {
      const error = new Error('Ma már felvetted a napi jutalmadat. Gyere vissza holnap!');
      error.code = 'ALREADY_CLAIMED';
      throw error;
    }

    const currentStreak = Number(row?.streak ?? 0);
    const nextStreak = lastClaimDay && daysBetween(lastClaimDay, todayKey) === 1
      ? currentStreak + 1
      : 1;
    const reward = computeReward(nextStreak);

    // A WHERE-be visszatett todayKey-guard a vedelmi haló egy szinkron dupla-kattintás ellen -
    // ha ket parhuzamos claim ver at egymáson, csak az egyik ir sikerrel, a masik ALREADY_CLAIMED-et kap.
    const updated = await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance + ?,
            credit_lifetime_earned = credit_lifetime_earned + ?,
            credit_daily_streak = ?,
            credit_daily_last_claim_day = ?
        WHERE guild_id = ? AND user_id = ?
          AND (credit_daily_last_claim_day IS NULL OR credit_daily_last_claim_day != ?)
      `,
      reward,
      reward,
      nextStreak,
      todayKey,
      guildId,
      userId,
      todayKey,
    );
    if (!updated?.changes) {
      const error = new Error('Ma már felvetted a napi jutalmadat. Gyere vissza holnap!');
      error.code = 'ALREADY_CLAIMED';
      throw error;
    }

    const balanceRow = await db.get(
      `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
      guildId,
      userId,
    );

    result = {
      reward,
      streak: nextStreak,
      balanceAfter: Number(balanceRow?.balance ?? 0),
      tomorrowReward: computeReward(nextStreak + 1),
      nextResetAt: getNextResetAt(),
    };
  });

  return result;
}

module.exports = {
  // A /napi kártya 7 napos sávja ebből számolja az egyes napok jutalmát.
  computeReward,
  getDailyRewardPreview,
  claimDailyReward,
  getNextResetAt,
  CREDIT_DAILY_BASE,
  CREDIT_DAILY_STREAK_BONUS,
  CREDIT_DAILY_STREAK_CAP_DAYS,
};
