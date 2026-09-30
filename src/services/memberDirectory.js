// Teljes, megbízható taglista a rangsorokhoz (toplista, kredit rangsor, meghívó toplista).
// Egyszer lekérjük a szerver összes tagját (guild.members.fetch()), utána a discord.js cache-t
// a GuildMembers intent eseményei (belépés/kilépés) naprakészen tartják. Biztonsági hálóként
// néhány óránként újra lekérjük. Ha a lekérés elbukik, a hívók „ismeretlen” választ kapnak, és
// ilyenkor nem szűrnek (inkább mutassunk egy kilépett tagot, mint hogy eltüntessünk valakit).
// A Discord guildenként 30 mp-enként csak egy teljes taglista-kérést (gateway opcode 8) enged, ezért
// minden teljes lekérés ezen a modulon megy át; ha mégis korlátba futunk, a megadott idő után újrapróbáljuk.
const { setTimeout: sleep } = require('node:timers/promises');
const { withTimeout } = require('./asyncUtils');

const FULL_FETCH_TIMEOUT_MS = Number.parseInt(process.env.MEMBER_DIRECTORY_FETCH_TIMEOUT_MS ?? '30000', 10);
const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;
const RATE_LIMIT_RETRIES = 2;
const RATE_LIMIT_BUFFER_MS = 1000;

const directoryState = new Map();

function getState(guildId) {
  let state = directoryState.get(guildId);
  if (!state) {
    state = { completeAt: 0, failedAt: 0, inflight: null };
    directoryState.set(guildId, state);
  }
  return state;
}

// Gateway-korlát (GatewayRateLimitError) esetén a várakozási idő ms-ban, egyébként null.
function rateLimitWaitMs(error) {
  const seconds = Number(error?.data?.retry_after);
  if (error?.name !== 'GatewayRateLimitError' || !Number.isFinite(seconds)) return null;
  return Math.ceil(seconds * 1000) + RATE_LIMIT_BUFFER_MS;
}

async function fetchFullMemberList(guild) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await withTimeout(() => guild.members.fetch(), FULL_FETCH_TIMEOUT_MS, 'Teljes taglista lekérése');
      return;
    } catch (error) {
      const waitMs = rateLimitWaitMs(error);
      if (waitMs === null || attempt >= RATE_LIMIT_RETRIES) throw error;
      await sleep(waitMs, undefined, { ref: false });
    }
  }
}

// true, ha a guild.members.cache most teljes taglistának tekinthető.
async function ensureMemberDirectory(guild) {
  if (!guild) return false;
  const state = getState(guild.id);
  const now = Date.now();
  const fresh = state.completeAt && now - state.completeAt < REFRESH_AFTER_MS;
  if (fresh) return true;
  if (!state.completeAt && state.failedAt && now - state.failedAt < RETRY_AFTER_FAILURE_MS) return false;

  if (!state.inflight) {
    state.inflight = fetchFullMemberList(guild)
      .then(() => {
        state.completeAt = Date.now();
        return true;
      })
      .catch((error) => {
        state.failedAt = Date.now();
        console.warn(`Teljes taglista lekérése sikertelen: ${error.message}`);
        return false;
      })
      .finally(() => {
        state.inflight = null;
      });
  }

  // Egy korábbi teljes lista frissítése közben a régi (eseményekkel naprakész) cache is megbízható.
  if (state.completeAt) return true;
  return state.inflight;
}

// Valódi tag-e: a szerveren van és nem bot. null = nem tudjuk biztosan (a taglista nem teljes).
function isRealMember(guild, userId, directoryReady) {
  const member = guild.members.cache.get(userId) ?? null;
  if (member) return !member.user?.bot;
  return directoryReady ? false : null;
}

// A megadott sorokból csak a valódi, jelenleg is szerveren lévő tagokét tartja meg (sorrendtartó).
// Ha a taglista nem teljes, a cache-ben nem szereplőket megtartja.
async function filterRealMembers(guild, rows, getUserId = (row) => row.userId) {
  const ready = await ensureMemberDirectory(guild);
  return rows.filter((row) => isRealMember(guild, getUserId(row), ready) !== false);
}

module.exports = {
  ensureMemberDirectory,
  filterRealMembers,
  isRealMember,
};
