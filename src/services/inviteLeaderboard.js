const { withTimeout } = require('./asyncUtils');

const MEMBER_FETCH_CHUNK_SIZE = 100;
const MEMBER_FETCH_TIMEOUT_MS = Number.parseInt(process.env.INVITES_MEMBER_FETCH_TIMEOUT_MS ?? '8000', 10);

// A törölt Discord-fiókok „deleted_user_<hex>” felhasználónevet és „Deleted User” megjelenő nevet kapnak.
function isDeletedUser(user) {
  if (!user) return false;
  return /^deleted_user_[0-9a-f]+$/i.test(user.username ?? '') || user.globalName === 'Deleted User';
}

// Kik vannak még a szerveren: 100-as csomagokban kérdezzük le (GuildMembers intent). Ha egy csomag
// lekérése elbukik, azokat nem dobjuk el vakon, hanem ellenőrizetlenként megtartjuk.
async function resolveMembers(guild, userIds) {
  const members = new Map();
  const unverified = new Set();

  for (let index = 0; index < userIds.length; index += MEMBER_FETCH_CHUNK_SIZE) {
    const chunk = userIds.slice(index, index + MEMBER_FETCH_CHUNK_SIZE);
    const missing = chunk.filter((id) => {
      const cached = guild.members.cache.get(id);
      if (cached) members.set(id, cached);
      return !cached;
    });
    if (!missing.length) continue;

    try {
      const fetched = await withTimeout(
        () => guild.members.fetch({ user: missing }),
        MEMBER_FETCH_TIMEOUT_MS,
        `Meghívó toplista tagság-ellenőrzés (${missing.length} fő)`,
      );
      for (const [id, member] of fetched) {
        members.set(id, member);
      }
    } catch {
      missing.forEach((id) => unverified.add(id));
    }
  }

  return { members, unverified };
}

// Élő meghívó-rangsor a Discord invite-okból: meghívónként összesített kódhasználat és aktív kódok.
// A rangsorban csak valódi, jelenleg is a szerveren lévő tagok szerepelnek (nem bot, nem törölt fiók).
// A byInviter mindenkit tartalmaz, hogy egy kiszűrt felhasználó saját adatai is lekérdezhetők maradjanak.
async function fetchInviteLeaderboard(guild, { timeoutMs = 8000 } = {}) {
  const invites = await withTimeout(
    () => guild.invites.fetch(),
    timeoutMs,
    'Meghívók lekérése (élő)',
  );

  const byInviter = new Map();
  for (const invite of invites.values()) {
    const inviterId = invite.inviter?.id;
    if (!inviterId) continue;
    let entry = byInviter.get(inviterId);
    if (!entry) {
      entry = { userId: inviterId, user: invite.inviter ?? null, uses: 0, codes: 0 };
      byInviter.set(inviterId, entry);
    }
    entry.uses += invite.uses ?? 0;
    entry.codes += 1;
  }

  const candidates = [...byInviter.values()].filter((entry) => !entry.user?.bot && !isDeletedUser(entry.user));
  const { members, unverified } = await resolveMembers(guild, candidates.map((entry) => entry.userId));

  const ranked = candidates
    .filter((entry) => members.has(entry.userId) || unverified.has(entry.userId))
    .map((entry) => {
      const member = members.get(entry.userId) ?? null;
      return {
        ...entry,
        member,
        displayName: member?.displayName ?? entry.user?.globalName ?? entry.user?.username ?? entry.userId,
      };
    })
    .sort((a, b) => {
      if (b.uses !== a.uses) return b.uses - a.uses;
      if (b.codes !== a.codes) return b.codes - a.codes;
      return a.displayName.localeCompare(b.displayName, 'hu');
    })
    .map((entry, index) => ({ ...entry, rank: index + 1 }));

  return { byInviter, ranked };
}

module.exports = {
  fetchInviteLeaderboard,
  isDeletedUser,
};
