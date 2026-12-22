const { initDatabase } = require('./database');

async function getDb() {
  return initDatabase();
}

async function getNextTicketNumber(db, guildId) {
  const row = await db.get(
    `
      SELECT COALESCE(MAX(ticket_number), 0) + 1 AS nextNumber
      FROM tickets
      WHERE guild_id = ?
    `,
    guildId,
  );
  return row?.nextNumber ?? 1;
}

async function createTicketRecord({
  guildId,
  userId,
  channelId,
  category,
  subject,
  metadata = null,
}) {
  const db = await getDb();
  const now = Date.now();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ticketNumber = await getNextTicketNumber(db, guildId);

    try {
      await db.run(
        `
          INSERT INTO tickets (
            guild_id,
            user_id,
            channel_id,
            ticket_number,
            category,
            subject,
            metadata_json,
            status,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
        `,
        guildId,
        userId,
        channelId,
        ticketNumber,
        category,
        subject ?? null,
        metadata ? JSON.stringify(metadata) : null,
        now,
      );

      return {
        ticketNumber,
        createdAt: now,
      };
    } catch (error) {
      // SQLite: „UNIQUE constraint failed”, MySQL: ER_DUP_ENTRY („Duplicate entry”).
      if (error.code === 'ER_DUP_ENTRY' || /UNIQUE|Duplicate entry/i.test(error.message ?? '')) {
        // Parallel insert; retry with the next number.
        await new Promise((resolve) => setTimeout(resolve, 25));
        continue;
      }
      throw error;
    }
  }

  throw new Error('Nem sikerült új ticket számot kiosztani.');
}
async function getOpenTicketByUser(guildId, userId) {
  const db = await getDb();
  return db.get(
    `
      SELECT *
      FROM tickets
      WHERE guild_id = ?
        AND user_id = ?
        AND status = 'open'
      ORDER BY created_at DESC
      LIMIT 1
    `,
    guildId,
    userId,
  );
}

async function countOpenTicketsForUser(guildId, userId) {
  const db = await getDb();
  const row = await db.get(
    `
      SELECT COUNT(*) AS count
      FROM tickets
      WHERE guild_id = ?
        AND user_id = ?
        AND status = 'open'
    `,
    guildId,
    userId,
  );
  return row?.count ?? 0;
}

async function getTicketByChannel(guildId, channelId) {
  const db = await getDb();
  return db.get(
    `
      SELECT *
      FROM tickets
      WHERE guild_id = ?
        AND channel_id = ?
      LIMIT 1
    `,
    guildId,
    channelId,
  );
}

async function closeTicketRecord({
  guildId,
  channelId,
  closedBy,
  reason,
}) {
  const db = await getDb();
  const now = Date.now();

  const result = await db.run(
    `
      UPDATE tickets
      SET status = 'closed',
          closed_at = ?,
          closed_by = ?,
          close_reason = ?
      WHERE guild_id = ?
        AND channel_id = ?
        AND status = 'open'
    `,
    now,
    closedBy ?? null,
    reason ?? null,
    guildId,
    channelId,
  );

  return {
    closedAt: now,
    changes: result?.changes ?? 0,
  };
}

// A következő ticketszám előre: a csatorna így rögtön a végleges nevét kapja (átnevezés nélkül).
async function peekNextTicketNumber(guildId) {
  const db = await getDb();
  return getNextTicketNumber(db, guildId);
}

// Egy adminisztrátor átveszi a nyitott ticketet; ha már más átvette, nem írja felül.
async function claimTicketRecord({ guildId, channelId, userId }) {
  const db = await getDb();
  const now = Date.now();
  const result = await db.run(
    `
      UPDATE tickets
      SET claimed_by = ?,
          claimed_at = ?
      WHERE guild_id = ?
        AND channel_id = ?
        AND status = 'open'
        AND claimed_by IS NULL
    `,
    userId,
    now,
    guildId,
    channelId,
  );
  return { claimedAt: now, changes: result?.changes ?? 0 };
}

// Az átvétel visszavonása: a ticket újra szabad.
async function releaseTicketRecord({ guildId, channelId }) {
  const db = await getDb();
  const result = await db.run(
    `
      UPDATE tickets
      SET claimed_by = NULL,
          claimed_at = NULL
      WHERE guild_id = ?
        AND channel_id = ?
        AND status = 'open'
        AND claimed_by IS NOT NULL
    `,
    guildId,
    channelId,
  );
  return { changes: result?.changes ?? 0 };
}

async function listOpenTickets(guildId) {
  const db = await getDb();
  return db.all("SELECT * FROM tickets WHERE guild_id = ? AND status = 'open' ORDER BY ticket_number", guildId);
}

module.exports = {
  releaseTicketRecord,
  listOpenTickets,
  createTicketRecord,
  closeTicketRecord,
  claimTicketRecord,
  peekNextTicketNumber,
  getTicketByChannel,
  getOpenTicketByUser,
  countOpenTicketsForUser,
};

