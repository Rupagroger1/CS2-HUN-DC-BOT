const { initDatabase } = require('../database');

async function ensureDb() {
  return initDatabase();
}

async function recordReactionTime(guildId, userId, reactionMs) {
  const db = await ensureDb();
  const existing = await db.get(
    'SELECT best_ms FROM reaction_times WHERE guild_id = ? AND user_id = ?',
    guildId,
    userId,
  );
  const now = Date.now();
  if (!existing) {
    await db.run(
      'INSERT INTO reaction_times (guild_id, user_id, best_ms, updated_at) VALUES (?, ?, ?, ?)',
      guildId,
      userId,
      reactionMs,
      now,
    );
    return { bestMs: reactionMs, isNewBest: true };
  }
  if (reactionMs < existing.best_ms) {
    await db.run(
      'UPDATE reaction_times SET best_ms = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?',
      reactionMs,
      now,
      guildId,
      userId,
    );
    return { bestMs: reactionMs, isNewBest: true };
  }
  return { bestMs: existing.best_ms, isNewBest: false };
}

async function getUserBestReaction(guildId, userId) {
  const db = await ensureDb();
  const row = await db.get(
    'SELECT best_ms FROM reaction_times WHERE guild_id = ? AND user_id = ?',
    guildId,
    userId,
  );
  return row?.best_ms ?? null;
}

async function getTopReactionTimes(guildId, limit = 5) {
  const db = await ensureDb();
  const top = await db.all(
    `
      SELECT user_id, best_ms
      FROM reaction_times
      WHERE guild_id = ?
      ORDER BY best_ms ASC
      LIMIT ?
    `,
    guildId,
    limit,
  );
  return top ?? [];
}

module.exports = {
  recordReactionTime,
  getUserBestReaction,
  getTopReactionTimes,
};

