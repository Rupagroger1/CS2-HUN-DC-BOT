// A Discord-tag és a Steam-fiók összekötése (user_steam_links). 2026-11-18 óta a /párosítás parancs köti össze, Steam-
// bejelentkezéssel (a weboldalon, lásd steamLinkRelay.js): ez igazolja, hogy a fiók tényleg a tagé. A korábbi, a /stat
// paranccsal beírt összekötések megmaradnak, de „nem igazolt” jelölést kapnak, amíg a tag a /párosítással meg nem erősíti.
// Az igazolás ténye az app_state-ben van (steam_link_verified:<discordId>), az adatbázis sémája nem változott.
const { getJsonState, initDatabase, setJsonState, withTransaction } = require('../database');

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
  await setJsonState(`${VERIFIED_KEY_PREFIX}${discordId}`, null).catch(() => {});
  return (result?.changes ?? 0) > 0;
}

// --- Igazolt összekötés (/párosítás, Steam-bejelentkezéssel) -------------------------------------------------------
const VERIFIED_KEY_PREFIX = 'steam_link_verified:';
const STEAM_ID_PATTERN = /^7656119\d{10}$/;
const AVATAR_HASH_PATTERN = /^[0-9a-f]{40}$/;

async function getVerifiedState(discordId) {
  const state = await getJsonState(`${VERIFIED_KEY_PREFIX}${discordId}`).catch(() => null);
  return state && STEAM_ID_PATTERN.test(String(state.steamId ?? '')) ? state : null;
}

// A tag összekötésének teljes képe a /párosítás panelhez: null, ha nincs összekötve.
async function getSteamLinkInfo(discordId) {
  const db = await ensureDb();
  const row = await db.get(
    'SELECT steam_id64 AS steamId, linked_at AS linkedAt, updated_at AS updatedAt FROM user_steam_links WHERE discord_id = ?',
    discordId,
  );
  if (!row?.steamId) return null;
  const [verified, shared] = await Promise.all([getVerifiedState(discordId), isLinkShared(discordId)]);
  const isVerified = verified?.steamId === String(row.steamId);
  return {
    steamId: String(row.steamId),
    linkedAt: Number(row.linkedAt) || null,
    updatedAt: Number(row.updatedAt) || null,
    verified: isVerified,
    verifiedAt: isVerified ? Number(verified.at) || null : null,
    steamName: isVerified ? verified.name ?? null : null,
    steamAvatar: isVerified ? verified.avatar ?? null : null,
    shared,
  };
}

// Igazolt-e (Steam-belépéssel) a tag összekötése ezzel a Steam-fiókkal.
async function isLinkVerified(discordId, steamId64) {
  const state = await getVerifiedState(discordId);
  return Boolean(state) && state.steamId === String(steamId64 ?? '');
}

// Steam-bejelentkezéssel igazolt összekötés. A Steam igazolta, hogy a fiók a tagé, ezért ha korábban más tag kötötte
// össze magát ugyanezzel a fiókkal (a régi /stat-os önbevallással, vagy a fiók gazdájának egy másik Discord-fiókjával),
// annak az összekötése megszűnik: a visszatérési érték displaced listája őket sorolja fel (a bot értesíti őket).
async function linkVerifiedSteamId(discordId, steamId64, { name = null, avatar = null } = {}) {
  const steamId = String(steamId64 ?? '');
  if (!STEAM_ID_PATTERN.test(steamId) || !/^\d{5,25}$/.test(String(discordId ?? ''))) {
    throw new Error('Érvénytelen Discord- vagy Steam-azonosító.');
  }
  const db = await ensureDb();
  const now = Date.now();
  const outcome = await withTransaction('Steam-párosítás', async () => {
    const others = await db.all(
      'SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ? AND discord_id <> ?',
      steamId,
      discordId,
    );
    if (others.length) {
      await db.run('DELETE FROM user_steam_links WHERE steam_id64 = ? AND discord_id <> ?', steamId, discordId);
    }
    const existing = await db.get('SELECT steam_id64 AS steamId FROM user_steam_links WHERE discord_id = ?', discordId);
    if (existing) {
      await db.run('UPDATE user_steam_links SET steam_id64 = ?, updated_at = ? WHERE discord_id = ?', steamId, now, discordId);
    } else {
      await db.run(
        'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
        discordId,
        steamId,
        now,
        now,
      );
    }
    return {
      displaced: [...new Set(others.map((row) => String(row.discordId)))],
      previousSteamId: existing ? String(existing.steamId) : null,
    };
  });
  // Az igazolás és a kiszorított tagok jelölései a tranzakció után (az app_state külön tábla; hibájuk nem bontja az
  // összekötést, legfeljebb „nem igazolt” marad, és a tag újra megerősítheti).
  await setJsonState(`${VERIFIED_KEY_PREFIX}${discordId}`, {
    steamId,
    at: now,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 64) : null,
    avatar: typeof avatar === 'string' && AVATAR_HASH_PATTERN.test(avatar) ? avatar : null,
  });
  for (const other of outcome.displaced) {
    // eslint-disable-next-line no-await-in-loop
    await setJsonState(`${VERIFIED_KEY_PREFIX}${other}`, null).catch(() => {});
    // eslint-disable-next-line no-await-in-loop
    await setLinkShared(other, false).catch(() => {});
  }
  // Másik Steam-fiókra váltott: a megosztás beállítása a régi fiókra szólt, ezért kikapcsol.
  if (outcome.previousSteamId && outcome.previousSteamId !== steamId) await setLinkShared(discordId, false).catch(() => {});
  return { ...outcome, steamId, changed: outcome.previousSteamId !== steamId };
}

// A mentett Steam-fiók mások által való lekérhetősége: alapból TILOS, a tag külön engedélyezheti (/párosítás: Megosztás).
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
  getSteamLinkInfo,
  isLinkShared,
  isLinkVerified,
  linkVerifiedSteamId,
  removeLinkedSteamId,
  setLinkShared,
  setLinkedSteamId,
};
