// A Community Event pontgyűjtőinek rangsora a /event és a /event-toplista számára.
//
// Csak a szerveren lévő, valódi tagok számítanak (a kilépettek a sorsoláson úgyis kimaradnak), így a /event „#N hely
// a X pontgyűjtő közül” sora egyezik a /event-toplista helyezésével. Az egyenlő pontúak ugyanazt a helyezést kapják
// (1 + a több pontot gyűjtők száma), mint a /event kártyáján.
const { filterRealMembers } = require('./memberDirectory');
const { accountCreatedAt, ticketsFor } = require('./activityGiveaway');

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

module.exports = {
  memberRanking,
  statusOf,
  buildRows,
};
