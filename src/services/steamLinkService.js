const { initDatabase } = require('../database');

async function ensureDb() {
  return initDatabase();
}

async function getLinkedSteamId(discordId) {
  const db = await ensureDb();
  const row = await db.get(
    'SELECT steam_id64 FROM user_steam_links WHERE discord_id = ?',
    discordId,
  );
  return row?.steam_id64 ?? null;
}

async function setLinkedSteamId(discordId, steamId64) {
  const db = await ensureDb();
  const now = Date.now();
  const existing = await db.get(
    'SELECT discord_id FROM user_steam_links WHERE discord_id = ?',
    discordId,
  );
  if (existing) {
    await db.run(
      'UPDATE user_steam_links SET steam_id64 = ?, updated_at = ? WHERE discord_id = ?',
      steamId64,
      now,
      discordId,
    );
  } else {
    await db.run(
      'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
      discordId,
      steamId64,
      now,
      now,
    );
  }
}

async function removeLinkedSteamId(discordId) {
  const db = await ensureDb();
  const result = await db.run(
    'DELETE FROM user_steam_links WHERE discord_id = ?',
    discordId,
  );
  return (result?.changes ?? 0) > 0;
}

module.exports = {
  getLinkedSteamId,
  setLinkedSteamId,
  removeLinkedSteamId,
};
