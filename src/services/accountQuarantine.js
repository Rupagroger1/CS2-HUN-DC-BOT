const { PermissionFlagsBits } = require('discord.js');

const DEFAULT_APPROVED_ROLE_IDS = ['1112129878146428949'];
const DEFAULT_SUSPENDED_ROLE_ID = '1112156948528382043';
const DEFAULT_SUSPENDED_ROLE_NAME = 'Felfüggesztett';

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function parseRoleIdList(rawValue, fallback = []) {
  const items = typeof rawValue === 'string'
    ? rawValue.split(',').map((id) => id.trim()).filter(Boolean)
    : [];
  return items.length ? items : [...fallback];
}

const APPROVED_ROLE_IDS = parseRoleIdList(process.env.AUTO_ASSIGN_ROLE_IDS, DEFAULT_APPROVED_ROLE_IDS);

async function resolveSuspendedRole(guild) {
  if (!guild) {
    return null;
  }

  const configuredId = parseSnowflake(process.env.NEW_ACCOUNT_ROLE_ID)
    ?? parseSnowflake(DEFAULT_SUSPENDED_ROLE_ID);
  if (configuredId) {
    const role = guild.roles.cache.get(configuredId)
      ?? await guild.roles.fetch(configuredId).catch(() => null);
    if (role) {
      return role;
    }
  }

  const configuredName = (process.env.NEW_ACCOUNT_ROLE_NAME ?? DEFAULT_SUSPENDED_ROLE_NAME).trim()
    || DEFAULT_SUSPENDED_ROLE_NAME;
  if (!configuredName) {
    return null;
  }

  return guild.roles.cache.find((role) => role.name === configuredName) ?? null;
}

function canBotManageRole(guild, role) {
  const botMember = guild?.members?.me;
  if (!botMember?.permissions?.has?.(PermissionFlagsBits.ManageRoles)) {
    return false;
  }
  if (!role) {
    return false;
  }
  return role.position < botMember.roles.highest.position;
}

function isUnknownMemberError(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 10007) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('unknown member');
}

async function assignApprovedRoles(member, options = {}) {
  const logger = typeof options.logger === 'function' ? options.logger : (message) => console.warn(message);
  const reason = options.reason || 'Auto-assign role on join';

  if (!member?.guild) {
    return { ok: false, addedRoleIds: [], reason: 'missing-member' };
  }

  if (!APPROVED_ROLE_IDS.length) {
    return { ok: true, addedRoleIds: [], reason: null };
  }

  const botMember = member.guild.members.me;
  if (!botMember?.permissions?.has?.(PermissionFlagsBits.ManageRoles)) {
    logger('Auto-assign: bot lacks ManageRoles permission or botMember is unavailable.');
    return { ok: false, addedRoleIds: [], reason: 'missing-manage-roles' };
  }

  const addedRoleIds = [];
  for (const roleId of APPROVED_ROLE_IDS) {
    if (!roleId) {
      continue;
    }

    const role = member.guild.roles.cache.get(roleId)
      ?? await member.guild.roles.fetch(roleId).catch(() => null);
    if (!role) {
      continue;
    }

    if (role.position >= botMember.roles.highest.position) {
      logger(`Auto-assign: role ${roleId} is higher than bot role; skipping.`);
      continue;
    }

    if (member.roles.cache.has(role.id)) {
      continue;
    }

    try {
      await member.roles.add(role, reason);
      addedRoleIds.push(role.id);
    } catch (error) {
      if (isUnknownMemberError(error)) {
        continue;
      }
      logger(`Failed to auto-assign role ${roleId} to ${member.id}: ${error?.message ?? error}`);
    }
  }

  return {
    ok: true,
    addedRoleIds,
    reason: null,
  };
}

module.exports = {
  APPROVED_ROLE_IDS,
  assignApprovedRoles,
  canBotManageRole,
  resolveSuspendedRole,
};
