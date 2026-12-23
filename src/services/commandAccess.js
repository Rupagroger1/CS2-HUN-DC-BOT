const fs = require('fs');
const path = require('path');
const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const { getJsonState, setJsonState } = require('../database');

const ADMIN_ROLE_CONFIG_PATH = path.join(__dirname, '..', '..', 'data', 'adminRoles.json');
const ADMIN_ROLE_STATE_KEY = 'admin_roles_config';
const DEFAULT_ADMIN_ROLES = [
  { key: 'foadmin', name: 'FőAdmin', id: '1209939456249962536' },
  { key: 'admin', name: 'Admin', id: '1112155595475271791' },
  { key: 'probaidos_admin', name: 'Próbaidős Admin', id: '1209941587090473000' },
];
const DEFAULT_OWNER_ROLE_IDS = [
  '1209939456249962536',
  '1112155595475271791',
];
const STAFF_LEVELS = Object.freeze({
  NONE: 0,
  PROBAIDOS_ADMIN: 1,
  ADMIN: 2,
  FOADMIN: 3,
  DISCORD_ADMINISTRATOR: 4,
});
const STAFF_LEVEL_LABELS = Object.freeze({
  [STAFF_LEVELS.NONE]: 'Nincs admin szint',
  [STAFF_LEVELS.PROBAIDOS_ADMIN]: 'Próbaidős Admin',
  [STAFF_LEVELS.ADMIN]: 'Admin',
  [STAFF_LEVELS.FOADMIN]: 'FőAdmin',
  [STAFF_LEVELS.DISCORD_ADMINISTRATOR]: 'Discord Administrator',
});

function normalizeRoleEntries(rawRoles) {
  if (!Array.isArray(rawRoles)) {
    return [];
  }

  return rawRoles
    .map((role, index) => {
      if (!role || typeof role !== 'object') {
        return null;
      }

      const id = typeof role.id === 'string' ? role.id.trim() : '';
      if (!id) {
        return null;
      }

      const key = typeof role.key === 'string' && role.key.trim()
        ? role.key.trim().toLowerCase()
        : `role_${index + 1}`;
      const name = typeof role.name === 'string' && role.name.trim()
        ? role.name.trim()
        : key;

      return { key, name, id };
    })
    .filter(Boolean);
}

function readAdminRolesFromDisk() {
  try {
    if (!fs.existsSync(ADMIN_ROLE_CONFIG_PATH)) {
      return [];
    }

    const raw = fs.readFileSync(ADMIN_ROLE_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return normalizeRoleEntries(Array.isArray(parsed) ? parsed : parsed?.roles);
  } catch (error) {
    console.warn(`Failed to load admin roles: ${error.message}`);
    return [];
  }
}

function replaceSetContents(target, values) {
  target.clear();
  for (const value of values) {
    target.add(value);
  }
}

function resolveOwnerOnlyRoleIds(roles) {
  const prioritized = roles
    .filter((role) => role.key === 'foadmin' || role.key === 'admin')
    .map((role) => role.id);

  if (prioritized.length > 0) {
    return prioritized;
  }

  return roles
    .slice(0, Math.min(2, roles.length))
    .map((role) => role.id)
    .filter(Boolean);
}

function resolveRoleIdsByKeys(roles, keys) {
  const keySet = new Set(keys.map((key) => String(key).trim().toLowerCase()).filter(Boolean));
  return roles
    .filter((role) => keySet.has(role.key))
    .map((role) => role.id)
    .filter(Boolean);
}

function getHighestRoleId(roles) {
  return roles[0]?.id ?? null;
}

const ADMIN_ROLES = [];
const ADMIN_ROLE_IDS = new Set();
const STAFF_ROLE_IDS = new Set();
const RENDSZERGAZDA_ROLE_IDS = new Set();
const OWNER_ONLY_ROLE_IDS = new Set();
const PROBAIDOS_ADMIN_ROLE_IDS = new Set();
const ADMIN_LEVEL_ROLE_IDS = new Set();
const FOADMIN_ROLE_IDS = new Set();
const ROLE_IDS_BY_KEY = new Map();

function applyAdminRoles(roles) {
  const normalizedRoles = normalizeRoleEntries(roles);
  const nextRoles = normalizedRoles.length > 0 ? normalizedRoles : [...DEFAULT_ADMIN_ROLES];
  const nextRoleIds = nextRoles.map((role) => role.id);
  const ownerRoleIds = resolveOwnerOnlyRoleIds(nextRoles);
  const explicitFoadminRoleIds = resolveRoleIdsByKeys(nextRoles, ['foadmin']);
  const explicitAdminOnlyRoleIds = resolveRoleIdsByKeys(nextRoles, ['admin']);
  const explicitProbaidosRoleIds = resolveRoleIdsByKeys(nextRoles, ['probaidos_admin']);
  const foadminRoleIds = explicitFoadminRoleIds.length > 0
    ? explicitFoadminRoleIds
    : (nextRoles[0]?.id ? [nextRoles[0].id] : []);
  const adminOnlyRoleIds = explicitAdminOnlyRoleIds.length > 0
    ? explicitAdminOnlyRoleIds
    : (nextRoles[1]?.id ? [nextRoles[1].id] : []);
  const probaidosRoleIds = explicitProbaidosRoleIds.length > 0
    ? explicitProbaidosRoleIds
    : (nextRoles[2]?.id ? [nextRoles[2].id] : []);
  const highestRoleId = getHighestRoleId(nextRoles);
  const nextOwnerRoleIds = foadminRoleIds.length > 0
    ? foadminRoleIds
    : (ownerRoleIds.length > 0 ? ownerRoleIds : (highestRoleId ? [highestRoleId] : DEFAULT_OWNER_ROLE_IDS));
  const nextAdminLevelIds = [...foadminRoleIds, ...adminOnlyRoleIds];
  const nextProbationLevelIds = [...nextAdminLevelIds, ...probaidosRoleIds];

  ADMIN_ROLES.splice(0, ADMIN_ROLES.length, ...nextRoles);

  ROLE_IDS_BY_KEY.clear();
  for (const role of nextRoles) {
    ROLE_IDS_BY_KEY.set(role.key, role.id);
  }

  replaceSetContents(ADMIN_ROLE_IDS, nextRoleIds);
  replaceSetContents(STAFF_ROLE_IDS, nextRoleIds);
  replaceSetContents(PROBAIDOS_ADMIN_ROLE_IDS, nextProbationLevelIds.length > 0 ? nextProbationLevelIds : nextRoleIds);
  replaceSetContents(ADMIN_LEVEL_ROLE_IDS, nextAdminLevelIds.length > 0 ? nextAdminLevelIds : ownerRoleIds);
  replaceSetContents(FOADMIN_ROLE_IDS, foadminRoleIds.length > 0 ? foadminRoleIds : nextOwnerRoleIds);
  replaceSetContents(RENDSZERGAZDA_ROLE_IDS, nextAdminLevelIds.length > 0 ? nextAdminLevelIds : nextRoleIds);
  replaceSetContents(OWNER_ONLY_ROLE_IDS, nextOwnerRoleIds);
}

applyAdminRoles(DEFAULT_ADMIN_ROLES);

async function initCommandAccess() {
  let roles = [];
  let source = 'default';

  try {
    const storedState = await getJsonState(ADMIN_ROLE_STATE_KEY);
    const storedRoles = normalizeRoleEntries(
      Array.isArray(storedState) ? storedState : storedState?.roles,
    );
    if (storedRoles.length > 0) {
      roles = storedRoles;
      source = 'database';
    }
  } catch (error) {
    console.warn(`Failed to load admin roles from database: ${error.message}`);
  }

  if (roles.length === 0) {
    const fileRoles = readAdminRolesFromDisk();
    if (fileRoles.length > 0) {
      roles = fileRoles;
      source = 'file';
      try {
        await setJsonState(ADMIN_ROLE_STATE_KEY, { roles });
      } catch (error) {
        console.warn(`Failed to seed admin roles into database: ${error.message}`);
      }
    }
  }

  applyAdminRoles(roles);

  return {
    source,
    roleCount: ADMIN_ROLES.length,
  };
}

function memberHasAnyRole(member, roleIds) {
  if (!member?.roles?.cache || !roleIds) {
    return false;
  }

  for (const roleId of roleIds) {
    if (member.roles.cache.has(roleId)) {
      return true;
    }
  }
  return false;
}

function resolveMemberStaffLevel(member) {
  const hasDiscordAdministrator = Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || member?.memberPermissions?.has?.(PermissionFlagsBits.Administrator),
  );
  if (hasDiscordAdministrator) {
    return STAFF_LEVELS.DISCORD_ADMINISTRATOR;
  }

  if (memberHasAnyRole(member, FOADMIN_ROLE_IDS)) {
    return STAFF_LEVELS.FOADMIN;
  }
  if (memberHasAnyRole(member, ADMIN_LEVEL_ROLE_IDS)) {
    return STAFF_LEVELS.ADMIN;
  }
  if (memberHasAnyRole(member, PROBAIDOS_ADMIN_ROLE_IDS)) {
    return STAFF_LEVELS.PROBAIDOS_ADMIN;
  }
  return STAFF_LEVELS.NONE;
}

function hasMinimumStaffLevel(member, minimumLevel) {
  return resolveMemberStaffLevel(member) >= minimumLevel;
}

function getStaffLevelLabel(level) {
  return STAFF_LEVEL_LABELS[level] ?? `Ismeretlen szint (${level})`;
}

async function sendPermissionError(interaction, errorMessage) {
  const payload = { content: errorMessage, flags: MessageFlags.Ephemeral };

  if (!interaction?.replied && !interaction?.deferred) {
    await interaction.reply(payload).catch(() => {});
  } else if (interaction?.isRepliable?.()) {
    await interaction.followUp(payload).catch(() => {});
  }
}

async function ensureRoleAccess(interaction, allowedRoleIds, errorMessage = 'Nincs jogosultságod ehhez a parancshoz.') {
  const hasAdmin = Boolean(
    interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    || interaction?.member?.permissions?.has?.(PermissionFlagsBits.Administrator),
  );
  const allowed = hasAdmin || memberHasAnyRole(interaction?.member, allowedRoleIds);
  if (allowed) {
    return true;
  }

  await sendPermissionError(interaction, errorMessage);
  return false;
}

async function ensureMinimumStaffLevel(interaction, minimumLevel, errorMessage = 'Nincs megfelelő admin jogosultságod ehhez a művelethez.') {
  if (hasMinimumStaffLevel(interaction?.member, minimumLevel)) {
    return true;
  }

  await sendPermissionError(interaction, errorMessage);
  return false;
}

// A riasztások gombjaihoz (nukeGuard.js, securityGuard.js): a kattintó csak nála alacsonyabb rangú, nem tulajdonos tagon
// dönthet. A tiltás szövege, vagy null, ha megteheti.
function hierarchyDenial(interaction, targetId) {
  const { guild } = interaction;
  if (targetId === guild.ownerId) return 'A szerver tulajdonosán ez nem hajtható végre.';
  if (targetId === guild.client?.user?.id) return 'A boton ez nem hajtható végre.';
  if (interaction.user.id === guild.ownerId) return null;
  const target = guild.members.cache.get(targetId);
  if (!target) return null; // már nincs a szerveren: a kitiltás id alapján is megy, rangsor nincs
  if (interaction.member?.roles?.highest?.comparePositionTo?.(target.roles.highest) <= 0) return 'Ennek a tagnak a rangja a tiéddel egyenlő vagy magasabb.';
  return null;
}

module.exports = {
  ADMIN_ROLES,
  ADMIN_LEVEL_ROLE_IDS,
  ADMIN_ROLE_IDS,
  FOADMIN_ROLE_IDS,
  OWNER_ONLY_ROLE_IDS,
  PROBAIDOS_ADMIN_ROLE_IDS,
  RENDSZERGAZDA_ROLE_IDS,
  ROLE_IDS_BY_KEY,
  STAFF_LEVELS,
  STAFF_ROLE_IDS,
  ensureMinimumStaffLevel,
  ensureRoleAccess,
  getStaffLevelLabel,
  hasMinimumStaffLevel,
  hierarchyDenial,
  initCommandAccess,
  memberHasAnyRole,
  resolveMemberStaffLevel,
};
