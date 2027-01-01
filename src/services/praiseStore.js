// A dicséretek tárolása (player_praises): a /rep parancs és a csapatkereső „Dicséret” gombja ide ír, a /profil kártya, a
// hirdetés képe és a dicséret-kártya innen olvas. A szabályok (ki kit dicsérhet meg) a praiseFlow.js-ben vannak.
const { initDatabase } = require('../database');

// Az indokok. A kulcs kerül az adatbázisba: átnevezni a feliratot lehet, a kulcsot nem.
const REASONS = Object.freeze({
  comms: Object.freeze({ label: 'Jó kommunikáció', icon: 'comms', emoji: '🎧' }),
  team: Object.freeze({ label: 'Csapatjátékos', icon: 'people', emoji: '🤝' }),
  mood: Object.freeze({ label: 'Jó hangulat', icon: 'mood', emoji: '😄' }),
});
const REASON_KEYS = Object.freeze(Object.keys(REASONS));

// Egy tag dicséretei: { total, reasons: { comms, team, mood } }.
async function praiseSummary(guildId, userId) {
  const db = await initDatabase();
  const rows = await db.all(
    'SELECT reason, COUNT(*) AS total FROM player_praises WHERE guild_id = ? AND to_user_id = ? GROUP BY reason',
    String(guildId),
    String(userId),
  );
  const reasons = Object.fromEntries(REASON_KEYS.map((key) => [key, 0]));
  let total = 0;
  for (const row of rows) {
    const count = Number(row.total) || 0;
    total += count;
    if (Object.hasOwn(reasons, row.reason)) reasons[row.reason] += count;
  }
  return { total, reasons };
}

// Több tag dicséreteinek száma: Map(tagazonosító -> darab); akinek nincs, az nem szerepel benne.
async function praiseCounts(guildId, userIds) {
  const ids = [...new Set(userIds.map(String))];
  if (!ids.length) return new Map();
  const db = await initDatabase();
  const rows = await db.all(
    `SELECT to_user_id, COUNT(*) AS total FROM player_praises
     WHERE guild_id = ? AND to_user_id IN (${ids.map(() => '?').join(', ')}) GROUP BY to_user_id`,
    String(guildId),
    ...ids,
  );
  return new Map(rows.map((row) => [String(row.to_user_id), Number(row.total) || 0]));
}

// Akiket a tag egy időpont óta megdicsért: [{ toUserId, createdAt }], a legfrissebb elöl.
async function praisesGivenSince(guildId, fromUserId, since) {
  const db = await initDatabase();
  const rows = await db.all(
    'SELECT to_user_id, created_at FROM player_praises WHERE guild_id = ? AND from_user_id = ? AND created_at > ? ORDER BY created_at DESC',
    String(guildId),
    String(fromUserId),
    since,
  );
  return rows.map((row) => ({ toUserId: String(row.to_user_id), createdAt: Number(row.created_at) }));
}

async function addPraise({ guildId, fromUserId, toUserId, reason, postId, mode, createdAt }) {
  const db = await initDatabase();
  await db.run(
    `INSERT INTO player_praises (guild_id, from_user_id, to_user_id, reason, post_id, mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    String(guildId),
    String(fromUserId),
    String(toUserId),
    reason,
    postId,
    mode,
    createdAt,
  );
}

module.exports = { REASONS, REASON_KEYS, addPraise, praiseCounts, praiseSummary, praisesGivenSince };
