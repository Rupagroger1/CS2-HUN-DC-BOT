const { initDatabase } = require('./database');

async function createGiveaway({
  guildId,
  channelId,
  prize,
  description,
  imageUrl,
  winnersCount = 1,
  endTime,
  createdBy,
}) {
  const db = await initDatabase();
  const now = Date.now();
  const safeWinners = Number.isFinite(winnersCount) ? Math.max(1, Math.floor(winnersCount)) : 1;

  const result = await db.run(
    `
      INSERT INTO giveaways (
        guild_id,
        channel_id,
        prize,
        description,
        image_url,
        winners_count,
        end_time,
        created_by,
        status,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `,
    guildId,
    channelId,
    prize,
    description ?? null,
    imageUrl ?? null,
    safeWinners,
    endTime,
    createdBy,
    now,
  );

  return {
    id: result.lastID,
    guild_id: guildId,
    channel_id: channelId,
    prize,
    description: description ?? null,
    image_url: imageUrl ?? null,
    winners_count: safeWinners,
    end_time: endTime,
    created_by: createdBy,
    status: 'pending',
    created_at: now,
    completed_at: null,
    winner_ids: null,
    message_id: null,
  };
}

async function setGiveawayMessage(giveawayId, { channelId, messageId, imageUrl = null } = {}) {
  const db = await initDatabase();
  await db.run(
    `
      UPDATE giveaways
      SET channel_id = ?,
          message_id = ?,
          status = 'active',
          image_url = COALESCE(?, image_url)
      WHERE id = ?
    `,
    channelId,
    messageId,
    imageUrl,
    giveawayId,
  );

  return getGiveawayById(giveawayId);
}

async function getGiveawayById(id) {
  const db = await initDatabase();
  return db.get(
    `
      SELECT *
      FROM giveaways
      WHERE id = ?
    `,
    id,
  );
}

async function getGiveawayByMessage(guildId, messageId) {
  const db = await initDatabase();
  return db.get(
    `
      SELECT *
      FROM giveaways
      WHERE guild_id = ? AND message_id = ?
    `,
    guildId,
    messageId,
  );
}

async function getActiveGiveaways() {
  const db = await initDatabase();
  return db.all(
    `
      SELECT *
      FROM giveaways
      WHERE status IN ('pending', 'active')
    `,
  );
}

async function getDueGiveaways(now = Date.now()) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT *
      FROM giveaways
      WHERE status = 'active'
        AND end_time IS NOT NULL
        AND end_time <= ?
    `,
    now,
  );
}

async function markGiveawayCompleted(id, { completedAt = null, winnerIds = null } = {}) {
  const db = await initDatabase();
  const result = await db.run(
    `
      UPDATE giveaways
      SET status = 'completed',
          completed_at = ?,
          winner_ids = ?
      WHERE id = ?
        AND status != 'completed'
    `,
    completedAt,
    winnerIds,
    id,
  );

  return { changes: result?.changes ?? 0 };
}

// A nyereményjáték visszavonása (a posztját törölték): sorsolás nélkül lezárul, 'cancelled' állapotba kerül.
async function markGiveawayCancelled(id, cancelledAt = Date.now()) {
  const db = await initDatabase();
  const result = await db.run(
    `
      UPDATE giveaways
      SET status = 'cancelled',
          completed_at = ?
      WHERE id = ?
        AND status IN ('pending', 'active')
    `,
    cancelledAt,
    id,
  );
  return { changes: result?.changes ?? 0 };
}

async function updateGiveawayWinners(id, { winnerIds = null, completedAt = null } = {}) {
  const db = await initDatabase();
  await db.run(
    `
      UPDATE giveaways
      SET winner_ids = ?,
          completed_at = COALESCE(?, completed_at),
          status = 'completed'
      WHERE id = ?
    `,
    winnerIds,
    completedAt,
    id,
  );

  return getGiveawayById(id);
}

// Azonnali lezáráshoz: a lejárat a mostani időpontra kerül, a sorsolást a manager végzi.
async function setGiveawayEndTime(id, endTime) {
  const db = await initDatabase();
  const result = await db.run(
    `
      UPDATE giveaways
      SET end_time = ?
      WHERE id = ?
        AND status = 'active'
    `,
    endTime,
    id,
  );
  return { changes: result?.changes ?? 0 };
}

// A legutóbbi nyereményjátékok a jelentkezők számával (az admin parancsok automatikus kiegészítéséhez).
async function listRecentGiveaways(guildId, limit = 25) {
  const db = await initDatabase();
  const safeLimit = Math.max(1, Math.min(25, Math.floor(Number(limit) || 25)));
  return db.all(
    `
      SELECT g.id,
             g.prize,
             g.status,
             g.end_time,
             g.winners_count,
             g.channel_id,
             g.message_id,
             (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) AS entry_count
      FROM giveaways g
      WHERE g.guild_id = ?
      ORDER BY g.id DESC
      LIMIT ?
    `,
    guildId,
    safeLimit,
  );
}

async function addEntry(giveawayId, userId) {
  const db = await initDatabase();
  const now = Date.now();
  const result = await db.run(
    `
      INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id, joined_at)
      VALUES (?, ?, ?)
    `,
    giveawayId,
    userId,
    now,
  );

  return {
    added: (result?.changes ?? 0) > 0,
    joinedAt: now,
  };
}

async function hasEntry(giveawayId, userId) {
  const db = await initDatabase();
  const row = await db.get(
    `
      SELECT 1 AS found
      FROM giveaway_entries
      WHERE giveaway_id = ? AND user_id = ?
    `,
    giveawayId,
    String(userId),
  );
  return Boolean(row?.found);
}

async function getEntryCount(giveawayId) {
  const db = await initDatabase();
  const row = await db.get(
    `
      SELECT COUNT(*) AS count
      FROM giveaway_entries
      WHERE giveaway_id = ?
    `,
    giveawayId,
  );
  return row?.count ?? 0;
}

async function listEntries(giveawayId) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT user_id AS userId, joined_at AS joinedAt
      FROM giveaway_entries
      WHERE giveaway_id = ?
      ORDER BY joined_at ASC
    `,
    giveawayId,
  );
}

// A legutóbb jelentkezettek (a poszt „Legutóbb csatlakozott” sorához), a legfrissebb elöl.
async function listRecentEntries(giveawayId, limit = 3) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT user_id AS userId, joined_at AS joinedAt
      FROM giveaway_entries
      WHERE giveaway_id = ?
      ORDER BY joined_at DESC
      LIMIT ?
    `,
    giveawayId,
    Math.max(1, Math.min(10, Number(limit) || 3)),
  );
}

module.exports = {
  createGiveaway,
  setGiveawayMessage,
  getGiveawayById,
  getGiveawayByMessage,
  getActiveGiveaways,
  getDueGiveaways,
  markGiveawayCompleted,
  markGiveawayCancelled,
  updateGiveawayWinners,
  setGiveawayEndTime,
  listRecentGiveaways,
  addEntry,
  hasEntry,
  getEntryCount,
  listEntries,
  listRecentEntries,
};
