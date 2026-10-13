const { getJsonState, initDatabase, setJsonState } = require('../database');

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

// Ugyanazt a Steam-fiókot egyszerre csak egy Discord-fiók kötheti össze: az összekötés önbevallás (nincs tulajdonjog-
// igazolás), így legalább az ne lehessen, hogy többen ugyanazt a profilt viseljék, vagy valaki más fiókját „elfoglalják”.
class SteamLinkConflictError extends Error {
  constructor() {
    super('Ezt a Steam-fiókot már egy másik tag összekötötte.');
    this.name = 'SteamLinkConflictError';
  }
}

async function setLinkedSteamId(discordId, steamId64) {
  const db = await ensureDb();
  const now = Date.now();
  const conflict = await db.get(
    'SELECT discord_id FROM user_steam_links WHERE steam_id64 = ? AND discord_id <> ?',
    steamId64,
    discordId,
  );
  if (conflict) throw new SteamLinkConflictError();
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
  await setLinkShared(discordId, false).catch(() => {});
  return (result?.changes ?? 0) > 0;
}

// A mentett Steam-fiók mások által való lekérhetősége: alapból TILOS, a tag külön engedélyezheti (/stat megosztás:igen).
// A Discord-fiók és a Steam-profil összekapcsolása személyes adat, hozzájárulás nélkül nem adjuk ki.
const SHARE_KEY_PREFIX = 'steam_link_share:';

async function isLinkShared(discordId) {
  const state = await getJsonState(`${SHARE_KEY_PREFIX}${discordId}`).catch(() => null);
  return state?.shared === true;
}

async function setLinkShared(discordId, shared) {
  await setJsonState(`${SHARE_KEY_PREFIX}${discordId}`, { shared: Boolean(shared), updatedAt: Date.now() });
}

module.exports = {
  SteamLinkConflictError,
  getLinkedSteamId,
  isLinkShared,
  removeLinkedSteamId,
  setLinkShared,
  setLinkedSteamId,
};
