// A /skinkvíz eredményei szerverenként: tagonként a legjobb sorozat (és annak pontja), a játékok és a helyes válaszok
// száma. Az app_state táblában, egy JSON-ban (új tábla nélkül). Az írások egy láncba fűzve futnak, hogy két egyszerre
// véget érő játék ne írja felül egymás eredményét.
const { getJsonState, setJsonState } = require('../database');

const stateKey = (guildId) => `skinquiz:scores:${guildId}`;
let chain = Promise.resolve();

async function readScores(guildId) {
  const raw = await getJsonState(stateKey(guildId));
  return raw && typeof raw.users === 'object' && raw.users ? raw : { users: {} };
}

// Egy befejezett játék rögzítése. Visszaadja a korábbi és az új legjobb sorozatot.
function recordGame(guildId, userId, name, { streak, points }) {
  const run = chain.then(async () => {
    const data = await readScores(guildId);
    const previous = data.users[userId] ?? { best: 0, bestPoints: 0, games: 0, correct: 0 };
    const next = {
      ...previous,
      name: String(name ?? previous.name ?? '').slice(0, 64),
      games: (previous.games ?? 0) + 1,
      correct: (previous.correct ?? 0) + streak,
    };
    if (streak > (previous.best ?? 0)) {
      next.best = streak;
      next.bestPoints = points;
      next.bestAt = Date.now();
    }
    data.users[userId] = next;
    await setJsonState(stateKey(guildId), data);
    return { previousBest: previous.best ?? 0, best: next.best ?? 0 };
  });
  chain = run.catch(() => {});
  return run;
}

async function getPersonalBest(guildId, userId) {
  const data = await readScores(guildId);
  return data.users[userId]?.best ?? 0;
}

// A legjobb sorozatok sorrendje; egyenlőségnél aki előbb érte el.
async function topScores(guildId, limit = 10) {
  const data = await readScores(guildId);
  return Object.entries(data.users)
    .filter(([, entry]) => (entry?.best ?? 0) > 0)
    .map(([userId, entry]) => ({ userId, ...entry }))
    .sort((a, b) => (b.best - a.best) || ((a.bestAt ?? 0) - (b.bestAt ?? 0)))
    .slice(0, limit);
}

module.exports = {
  recordGame,
  getPersonalBest,
  topScores,
};
