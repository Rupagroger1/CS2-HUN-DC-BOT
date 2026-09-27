// Tagokra szűrt rangsorok (profilszint, kredit): a teljes adatbázis-sorrendből kiszűrjük a már nem
// szerveren lévő (kilépett, törölt fiókú) felhasználókat és a botokat, és ebből számoljuk a
// helyezést. Így a lapozás nem ugrik és nem ismétel, a /rank „#N” pedig egyezik a /toplistával.
// Rövid ideig cache-eljük, hogy a lapozás egy konzisztens pillanatképen menjen.
const { getProfileTopUsers } = require('../leveling');
const { getCreditTopUsers } = require('./economy');
const { filterRealMembers } = require('./memberDirectory');

const RANKING_CACHE_MS = 60_000;
const ALL_ROWS = 1_000_000;

const rankingCache = new Map();

function cachedRanking(key, loader) {
  const cached = rankingCache.get(key);
  if (cached && Date.now() - cached.at < RANKING_CACHE_MS) {
    return cached.promise;
  }
  const promise = loader().catch((error) => {
    rankingCache.delete(key);
    throw error;
  });
  rankingCache.set(key, { at: Date.now(), promise });
  return promise;
}

function withRanks(rows) {
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

async function getMemberProfileRanking(guild) {
  return cachedRanking(`profile:${guild.id}`, async () => {
    const rows = await getProfileTopUsers(guild.id, ALL_ROWS, 0);
    return withRanks(await filterRealMembers(guild, rows));
  });
}

async function getMemberCreditRanking(guild) {
  return cachedRanking(`credit:${guild.id}`, async () => {
    const rows = await getCreditTopUsers(guild.id, ALL_ROWS, 0);
    return withRanks(await filterRealMembers(guild, rows));
  });
}

// A felhasználó helyezése a szűrt profil-rangsorban; null, ha nem szerepel benne.
async function getMemberProfileRankPosition(guild, userId) {
  const ranking = await getMemberProfileRanking(guild);
  return ranking.find((row) => row.userId === userId)?.rank ?? null;
}

module.exports = {
  getMemberProfileRanking,
  getMemberCreditRanking,
  getMemberProfileRankPosition,
};
