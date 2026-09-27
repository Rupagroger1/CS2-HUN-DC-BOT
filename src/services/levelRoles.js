// SZINT-rangok: a profilszint alapján minden tag a legmagasabb elért „SZINT N” rangot viseli (a szerveren
// 5-ösével vannak), a korábbiakat elveszíti. A rangokat az adminok hozzák létre és színezik; jogot nem adnak,
// csak a név színét. A bot név szerint ismeri fel őket, így átsorolás vagy újraszínezés után sincs teendő.
//
// Mikor igazodik a rang:
// - szintlépéskor (levelUpNotification), a mérföldkő-kártya ki is írja az új rangot;
// - admin XP-nullázás után (resetxp), hogy a rang visszaváltson;
// - visszalépéskor (GuildMemberAdd), a megmaradt profilszint szerint;
// - induláskor és 6 óránként teljes egyeztetés: ez a visszamenőleges kiosztás is, és csendes (nincs ping,
//   nincs kártya); API-hívás csak az eltérő tagoknál történik.
const { getAllProfileProgress, getProfileLevel } = require('../leveling');
const { ensureMemberDirectory } = require('./memberDirectory');
const { isAssignableRole } = require('./selfRoles');

const LEVEL_ROLE_NAME = /^SZINT\s+(\d{1,3})$/i;
const AUDIT_REASON = 'Profilszint-rang';
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

function isLevelRoleName(name) {
  return LEVEL_ROLE_NAME.test(String(name ?? ''));
}

// A kiosztható SZINT-rangok szint szerint növekvő sorrendben. Veszélyes jogú vagy a bot fölötti rangot nem
// ad ki (ugyanaz a szűrő, mint a rangválasztónál).
function getLevelRoles(guild) {
  return guild.roles.cache
    .filter((role) => LEVEL_ROLE_NAME.test(role.name) && isAssignableRole(guild, role))
    .map((role) => ({ level: Number(LEVEL_ROLE_NAME.exec(role.name)[1]), role }))
    .sort((a, b) => a.level - b.level);
}

function targetLevelRole(levelRoles, profileLevel) {
  let target = null;
  for (const entry of levelRoles) {
    if (entry.level <= profileLevel) target = entry;
  }
  return target;
}

function isInSync(member, levelRoles, target) {
  const held = levelRoles.filter(({ role }) => member.roles.cache.has(role.id));
  return target ? held.length === 1 && held[0].role.id === target.role.id : held.length === 0;
}

// A tag SZINT-rangjainak igazítása. Visszaadja az újonnan felkerült rangot (vagy null-t).
async function syncMemberLevelRole(member, profileLevel, levelRoles = getLevelRoles(member.guild)) {
  if (!member || member.user?.bot || !levelRoles.length) return null;
  const target = targetLevelRole(levelRoles, Math.max(0, Number(profileLevel) || 0));
  if (isInSync(member, levelRoles, target)) return null;

  const toRemove = levelRoles
    .filter(({ role }) => role.id !== target?.role.id && member.roles.cache.has(role.id))
    .map(({ role }) => role.id);
  if (toRemove.length) await member.roles.remove(toRemove, AUDIT_REASON);
  if (target && !member.roles.cache.has(target.role.id)) {
    await member.roles.add(target.role, AUDIT_REASON);
    return target.role;
  }
  return null;
}

// Belépéskor: ha a tag korábban már szintet lépett, visszakapja a rangját.
async function restoreMemberLevelRole(member) {
  if (!member || member.user?.bot) return null;
  const levelRoles = getLevelRoles(member.guild);
  if (!levelRoles.length) return null;
  const profileLevel = await getProfileLevel(member.guild.id, member.id);
  return syncMemberLevelRole(member, profileLevel, levelRoles);
}

async function syncAllLevelRoles(guild) {
  const levelRoles = getLevelRoles(guild);
  if (!levelRoles.length) return { changed: 0, failed: 0 };
  await ensureMemberDirectory(guild);
  const rows = await getAllProfileProgress(guild.id);
  const levels = new Map(rows.map((row) => [String(row.userId), Number(row.profileLevel) || 0]));

  let changed = 0;
  let failed = 0;
  // Sorban, egyenként: a discord.js a rangkiosztás sebességkorlátját magától kivárja.
  for (const member of guild.members.cache.values()) {
    if (member.user?.bot) continue;
    const level = levels.get(member.id) ?? 0;
    if (isInSync(member, levelRoles, targetLevelRole(levelRoles, level))) continue;
    try {
      await syncMemberLevelRole(member, level, levelRoles);
      changed += 1;
    } catch {
      failed += 1;
    }
  }
  if (failed) console.warn(`SZINT-rangok egyeztetése: ${failed} tagnál nem sikerült a rang módosítása.`);
  return { changed, failed };
}

let sweepTimer = null;
let sweepInflight = null;

function runSweep(guild) {
  if (!sweepInflight) {
    sweepInflight = syncAllLevelRoles(guild)
      .catch((error) => console.warn(`SZINT-rangok egyeztetése sikertelen: ${error.message}`))
      .finally(() => {
        sweepInflight = null;
      });
  }
  return sweepInflight;
}

async function initLevelRoles(client, guildId) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  await runSweep(guild);
  if (!sweepTimer) {
    sweepTimer = setInterval(() => {
      const current = client.guilds.cache.get(guildId);
      if (current) void runSweep(current);
    }, SWEEP_INTERVAL_MS);
    sweepTimer.unref?.();
  }
}

module.exports = {
  getLevelRoles,
  initLevelRoles,
  isLevelRoleName,
  restoreMemberLevelRole,
  syncAllLevelRoles,
  syncMemberLevelRole,
};
