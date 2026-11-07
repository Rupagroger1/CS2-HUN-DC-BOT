// A Community Event pontgyűjtőinek rangsora a /event és a /event-toplista számára.
//
// Csak a szerveren lévő, valódi tagok számítanak (a kilépettek a sorsoláson úgyis kimaradnak), így a /event „#N hely
// a X pontgyűjtő közül” sora egyezik a /event-toplista helyezésével. Az egyenlő pontúak ugyanazt a helyezést kapják
// (1 + a több pontot gyűjtők száma), mint a /event kártyáján.
const { listEntries } = require('../giveaways');
const { initDatabase } = require('../database');
const { filterRealMembers } = require('./memberDirectory');
const { accountCreatedAt, ticketsFor } = require('./activityGiveaway');
const { withTimeout } = require('./asyncUtils');
const { formatFallbackUserLabel, pickCompactDisplayName } = require('./leaderboardCard');

const USER_FETCH_TIMEOUT_MS = 5000;
// A /event-toplista egy oldala.
const PAGE_SIZE = 10;

// A pontgyűjtők (legalább 1 pont) a szerveren lévő tagok közül, csökkenő sorrendben: { at, list: [{ userId, points }] }.
// A pontok legfeljebb egy percesek (az ActivityGiveaways.ranking gyorsítótára), a tagszűrés mindig friss.
async function memberRanking(activity, state, guild) {
  const ranking = await activity.ranking(state);
  const list = await filterRealMembers(guild, ranking.list);
  return { at: ranking.at, list };
}

// Egy tag állapota az eventben, ugyanabban a sorrendben, mint a /event kártyáján.
function statusOf(state, { entered, points, createdAt, now = Date.now() }) {
  if (entered) return 'entered';
  if (createdAt + state.minAccountAgeMs > now) return 'young';
  if (points >= state.minPoints) return 'eligible';
  return 'collecting';
}

// A toplista sorai helyezéssel és állapottal. entries: a jelentkezők; ticketsByUser: a jelentkezők jegyei
// (ActivityGiveaways.summary). A még nem jelentkezettnél a jegy az, ami a pontjaiért járna.
function buildRows(state, guild, list, { entries = [], ticketsByUser = {}, now = Date.now() } = {}) {
  const entered = new Set(entries.map((entry) => String(entry.userId)));
  const rows = [];
  let previous = null;
  list.forEach(({ userId, points }, index) => {
    const rank = previous && previous.points === points ? previous.rank : index + 1;
    const user = guild.members?.cache?.get(userId)?.user ?? guild.client?.users?.cache?.get(userId) ?? { id: userId };
    const isEntered = entered.has(userId);
    const status = statusOf(state, { entered: isEntered, points, createdAt: accountCreatedAt(user), now });
    const tickets = isEntered
      ? Math.max(1, Number(ticketsByUser[userId]) || ticketsFor(state, points))
      : ticketsFor(state, points);
    const row = { rank, userId, points, status, tickets, missing: Math.max(0, state.minPoints - points) };
    rows.push(row);
    previous = row;
  });
  return rows;
}

// Egy pillanatkép az eventről: a sorok, az összesítő és a megadott tag (a parancs kiadója) állása. A /event-toplista
// lapozása ezen megy, és az utolsó hívás (services/eventLastCall.js) is ebből dolgozik.
async function buildSnapshot(manager, guild, giveaway, state, viewerId) {
  const [ranking, entries] = await Promise.all([
    memberRanking(manager.activity, state, guild),
    listEntries(giveaway.id),
  ]);
  const summary = await manager.activity.summary(state, entries);
  const rows = buildRows(state, guild, ranking.list, { entries, ticketsByUser: summary.tickets });
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const index = rows.findIndex((row) => row.userId === String(viewerId));
  let viewer;
  if (index >= 0) {
    viewer = { ...rows[index], page: Math.floor(index / PAGE_SIZE) + 1 };
  } else {
    // Pont nélkül nincs a listán (és jelentkezni sem tudott).
    const entered = summary.tickets[String(viewerId)] !== undefined;
    viewer = {
      userId: String(viewerId),
      rank: null,
      page: null,
      points: 0,
      status: entered ? 'entered' : 'collecting',
      tickets: entered ? summary.tickets[String(viewerId)] : 0,
      missing: state.minPoints,
    };
  }
  return {
    giveaway,
    state,
    rows,
    totalPages,
    viewer,
    collectors: rows.length,
    entrants: summary.count,
    totalTickets: summary.total,
    waiting: rows.filter((row) => row.status === 'eligible').length,
  };
}

// Név és avatar egy sorhoz: a szerveres profilból, ha a tag nincs a cache-ben, a Discord-profiljából.
async function resolveIdentity(guild, userId) {
  const member = guild.members.cache.get(userId) ?? null;
  let user = member?.user ?? guild.client.users.cache.get(userId) ?? null;
  if (!user) {
    user = await withTimeout(() => guild.client.users.fetch(userId), USER_FETCH_TIMEOUT_MS, `Event-toplista user fetch (${userId})`)
      .catch(() => null);
  }
  const name = pickCompactDisplayName(member?.displayName, user?.globalName, user?.username) || formatFallbackUserLabel(userId);
  const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? user?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 })
    ?? null;
  return { name, avatarUrl };
}

// A /boltban vett avatar-díszek (keret, fény) a megadott tagoknak, egy lekérdezéssel. Csak olvas.
async function loadDecorations(guildId, userIds) {
  if (!userIds.length) return new Map();
  const db = await initDatabase();
  const marks = userIds.map(() => '?').join(', ');
  const rows = await db.all(
    `SELECT user_id AS userId, equipped_avatar_frame_id AS frameId, equipped_avatar_glow_id AS glowId
     FROM user_stats WHERE guild_id = ? AND user_id IN (${marks})`,
    guildId,
    ...userIds,
  );
  return new Map((rows ?? []).map((row) => [String(row.userId), { frameId: row.frameId ?? null, glowId: row.glowId ?? null }]));
}

module.exports = {
  PAGE_SIZE,
  memberRanking,
  statusOf,
  buildRows,
  buildSnapshot,
  resolveIdentity,
  loadDecorations,
};
