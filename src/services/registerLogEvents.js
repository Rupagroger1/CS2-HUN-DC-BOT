const {
  AuditLogEvent,
  ChannelType,
  Events,
  PermissionFlagsBits,
  PermissionsBitField,
} = require('discord.js');
const { initDatabase } = require('../database');
const { isLevelRoleName } = require('./levelRoles');

const MAX_AUDIT_AGE_MS = 15_000;
const AUDIT_FETCH_COOLDOWN_MS = Number.isFinite(Number.parseInt(process.env.AUDIT_LOG_FETCH_COOLDOWN_MS ?? '2000', 10))
  ? Math.max(500, Number.parseInt(process.env.AUDIT_LOG_FETCH_COOLDOWN_MS ?? '2000', 10))
  : 2000;
const INVITE_LOG_LOOKUP_DELAY_MS = Number.isFinite(Number.parseInt(process.env.INVITE_LOG_LOOKUP_DELAY_MS ?? '1200', 10))
  ? Math.max(0, Number.parseInt(process.env.INVITE_LOG_LOOKUP_DELAY_MS ?? '1200', 10))
  : 1200;
const MESSAGE_EDIT_DEDUP_WINDOW_MS = 4000;
const memberRoleState = new Map();
const auditFetchCache = new Map(); // key -> { fetchedAt, entries, pending }
const recentMessageEditFingerprints = new Map();

function registerLogEvents(client, logManager, options = {}) {
  if (!client || !logManager) {
    return;
  }

  const targetGuildId = options.guildId ?? null;

  const shouldHandleGuild = (guild) => {
    if (!guild) {
      return false;
    }
    return !targetGuildId || guild.id === targetGuildId;
  };

  const isTempVoiceAuditReason = (reason) => typeof reason === 'string'
    && (/^Temp voice:/i.test(reason) || /Ideiglenes hangszoba/i.test(reason));

  const isTempVoiceRelatedChannel = (channel) => Boolean(
    channel
      && client.tempVoiceManager
      && typeof client.tempVoiceManager.isTempVoiceRelatedChannel === 'function'
      && client.tempVoiceManager.isTempVoiceRelatedChannel(channel),
  );

  const isTempVoiceRelatedChannelId = (channelId) => Boolean(
    channelId
      && client.tempVoiceManager
      && typeof client.tempVoiceManager.isTempVoiceRelatedChannelId === 'function'
      && client.tempVoiceManager.isTempVoiceRelatedChannelId(channelId),
  );

  const shouldSuppressTempVoiceChannelLog = (channel, auditEntry) => (
    isTempVoiceRelatedChannel(channel) || isTempVoiceAuditReason(auditEntry?.reason)
  );

  const shouldSuppressTempVoiceVoiceLog = (oldState, newState) => (
    isTempVoiceRelatedChannelId(oldState?.channelId)
    || isTempVoiceRelatedChannelId(newState?.channelId)
    || isTempVoiceRelatedChannel(oldState?.channel)
    || isTempVoiceRelatedChannel(newState?.channel)
  );

  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    const resolvedNew = newMessage.partial
      ? await newMessage.fetch().catch(() => newMessage)
      : newMessage;
    const resolvedOld = oldMessage.partial
      ? await oldMessage.fetch().catch(() => oldMessage)
      : oldMessage;

    const guild = resolvedNew.guild ?? resolvedOld.guild;
    if (!shouldHandleGuild(guild) || resolvedNew.author?.bot) {
      return;
    }

    const oldContent = resolvedOld.content ?? null;
    const newContent = resolvedNew.content ?? null;
    const attachmentsChanged = (resolvedOld.attachments?.size ?? 0) !== (resolvedNew.attachments?.size ?? 0);
    if (!attachmentsChanged && oldContent === newContent) {
      return;
    }

    if (shouldSuppressDuplicateMessageEdit(resolvedOld, resolvedNew, oldContent, newContent)) {
      return;
    }

    logManager.log('messages', 'message_edit', {
      guildId: guild.id,
      channelId: resolvedNew.channelId,
      messageId: resolvedNew.id,
      userId: resolvedNew.author?.id,
      metadata: {
        oldContent,
        newContent,
        oldAttachments: serializeAttachments(resolvedOld.attachments),
        newAttachments: serializeAttachments(resolvedNew.attachments),
      },
    }).catch((error) => {
      console.error(`Log (message_edit) hiba: ${error.message}`);
    });
  });

  client.on(Events.MessageDelete, async (message) => {
    const resolved = message.partial
      ? await message.fetch().catch(() => message)
      : message;
    if (!shouldHandleGuild(resolved.guild)) {
      return;
    }

    logManager.log('messages', 'message_delete', {
      guildId: resolved.guild?.id ?? null,
      channelId: resolved.channelId ?? null,
      messageId: resolved.id ?? null,
      userId: resolved.author?.id ?? null,
      metadata: {
        hadContent: Boolean(resolved.content),
        content: resolved.content ?? null,
        attachments: serializeAttachments(resolved.attachments),
        partial: resolved.partial ?? false,
      },
    }).catch((error) => {
      console.error(`Log (message_delete) hiba: ${error.message}`);
    });
  });

  client.on(Events.MessageBulkDelete, async (messages, channel) => {
    const sample = messages.first();
    const guild = (channel?.guild) ?? sample?.guild ?? null;
    if (!shouldHandleGuild(guild)) {
      return;
    }

    logManager.log('messages', 'message_bulk_delete', {
      guildId: guild?.id ?? null,
      channelId: channel?.id ?? sample?.channelId ?? null,
      count: messages.size,
      metadata: {
        earliestId: messages.lastKey() ?? null,
        latestId: messages.firstKey() ?? null,
        partialCount: [...messages.values()].filter((msg) => msg.partial).length,
      },
    }).catch((error) => {
      console.error(`Log (message_bulk_delete) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    if (!shouldHandleGuild(member.guild) || member.user?.bot) {
      return;
    }

    memberRoleState.set(`${member.guild.id}:${member.id}`, getRoleIdSet(member) ?? new Set());

    if (INVITE_LOG_LOOKUP_DELAY_MS > 0) {
      await sleep(INVITE_LOG_LOOKUP_DELAY_MS);
    }
    const inviteInfo = await fetchInviteInfoWithRetry(client, member.guild.id, member.id).catch(() => null);

    logManager.log('members', 'member_join', {
      guildId: member.guild.id,
      userId: member.id,
      metadata: {
        tag: member.user?.tag ?? null,
        accountCreatedAt: member.user?.createdAt?.toISOString() ?? null,
        joinedAt: member.joinedAt?.toISOString() ?? null,
        memberCount: member.guild?.memberCount ?? null,
        joinSourceType: inviteInfo?.sourceType ?? null,
        joinSourceLabel: inviteInfo?.sourceLabel ?? null,
        inviteCode: inviteInfo?.inviteCode ?? null,
        inviterId: inviteInfo?.inviterId ?? null,
        inviterJoins: inviteInfo?.inviterJoins ?? null,
      },
    }).catch((error) => {
      console.error(`Log (member_join) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    if (!shouldHandleGuild(member.guild) || member.user?.bot) {
      return;
    }

    memberRoleState.delete(`${member.guild.id}:${member.id}`);

    const inviteInfo = await fetchInviteInfo(member.guild.id, member.id).catch(() => null);
    const auditEntry = await resolveAuditLogEntry(member.guild, AuditLogEvent.MemberKick, member.id);
    const action = auditEntry ? 'member_kick' : 'member_leave';
    const category = auditEntry ? 'moderation' : 'members';

    logManager.log(category, action, {
      guildId: member.guild.id,
      userId: member.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: {
        tag: member.user?.tag ?? null,
        joinedAt: member.joinedAt?.toISOString() ?? null,
        accountCreatedAt: member.user?.createdAt?.toISOString() ?? null,
        memberCount: member.guild?.memberCount ?? null,
        joinSourceType: inviteInfo?.sourceType ?? null,
        joinSourceLabel: inviteInfo?.sourceLabel ?? null,
        inviteCode: inviteInfo?.inviteCode ?? null,
        inviterId: inviteInfo?.inviterId ?? null,
        inviterJoins: inviteInfo?.inviterJoins ?? null,
      },
    }).catch((error) => {
      console.error(`Log (${action}) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildBanAdd, async (ban) => {
    if (!shouldHandleGuild(ban.guild)) {
      return;
    }

    const auditEntry = await resolveAuditLogEntry(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    logManager.log('moderation', 'member_ban', {
      guildId: ban.guild.id,
      userId: ban.user.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? ban.reason ?? undefined,
      metadata: {
        tag: ban.user.tag,
      },
    }).catch((error) => {
      console.error(`Log (member_ban) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildBanRemove, async (ban) => {
    if (!shouldHandleGuild(ban.guild)) {
      return;
    }

    const auditEntry = await resolveAuditLogEntry(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    logManager.log('moderation', 'member_unban', {
      guildId: ban.guild.id,
      userId: ban.user.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? ban.reason ?? undefined,
      metadata: {
        tag: ban.user.tag,
      },
    }).catch((error) => {
      console.error(`Log (member_unban) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    const guild = newMember.guild ?? oldMember.guild;
    if (!shouldHandleGuild(guild) || newMember.user?.bot) {
      return;
    }

    const memberRoleStateKey = `${guild.id}:${newMember.id}`;
    const cachedRoles = memberRoleState.get(memberRoleStateKey);
    const roleDiff = diffMemberRoles(oldMember, newMember, cachedRoles);
    memberRoleState.set(memberRoleStateKey, roleDiff.currentRoles ?? new Set());
    // Az automatikus SZINT-rangok (levelRoles.js) változása nem kerül a naplóba: a profilszintből kiolvasható,
    // a visszamenőleges kiosztás pedig több száz bejegyzéssel árasztaná el a log-csatornát.
    const loggable = (roleId) => !isLevelRoleName(guild.roles.cache.get(roleId)?.name);
    const addedRoles = roleDiff.added.filter(loggable);
    const removedRoles = roleDiff.removed.filter(loggable);
    if (addedRoles.length > 0) {
      logManager.log('roles', 'member_roles_granted', {
        guildId: guild.id,
        userId: newMember.id,
        metadata: { addedRoles },
      }).catch((error) => {
        console.error(`Log (member_roles_granted) hiba: ${error.message}`);
      });
    }
    if (removedRoles.length > 0) {
      logManager.log('roles', 'member_roles_removed', {
        guildId: guild.id,
        userId: newMember.id,
        metadata: { removedRoles },
      }).catch((error) => {
        console.error(`Log (member_roles_removed) hiba: ${error.message}`);
      });
    }

    const timeoutChange = diffTimeout(oldMember, newMember);
    if (timeoutChange) {
      const auditEntry = await resolveAuditLogEntry(guild, AuditLogEvent.MemberUpdate, newMember.id);
      logManager.log('moderation', timeoutChange.active ? 'member_timeout_add' : 'member_timeout_remove', {
        guildId: guild.id,
        userId: newMember.id,
        executorId: auditEntry?.executorId ?? undefined,
        reason: auditEntry?.reason ?? undefined,
        metadata: timeoutChange,
      }).catch((error) => {
        console.error(`Log (member_timeout) hiba: ${error.message}`);
      });
    }
  });

  client.on(Events.GuildRoleCreate, async (role) => {
    if (!shouldHandleGuild(role.guild)) {
      return;
    }

    const auditEntry = await resolveAuditLogEntry(role.guild, AuditLogEvent.RoleCreate, role.id);
    logManager.log('roles', 'role_create', {
      guildId: role.guild.id,
      roleId: role.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeRole(role),
    }).catch((error) => {
      console.error(`Log (role_create) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildRoleUpdate, async (oldRole, newRole) => {
    if (!shouldHandleGuild(newRole.guild)) {
      return;
    }

    const diff = diffRole(oldRole, newRole);
    if (!diff) {
      return;
    }

    const permissionsChanged = Boolean(diff.permissions);
    const category = permissionsChanged ? 'permissions' : 'roles';
    const action = permissionsChanged ? 'role_permissions_update' : 'role_update';
    const auditEntry = await resolveAuditLogEntry(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);

    logManager.log(category, action, {
      guildId: newRole.guild.id,
      roleId: newRole.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: diff,
    }).catch((error) => {
      console.error(`Log (${action}) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildRoleDelete, async (role) => {
    if (!shouldHandleGuild(role.guild)) {
      return;
    }

    const auditEntry = await resolveAuditLogEntry(role.guild, AuditLogEvent.RoleDelete, role.id);
    logManager.log('roles', 'role_delete', {
      guildId: role.guild.id,
      roleId: role.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeRole(role),
    }).catch((error) => {
      console.error(`Log (role_delete) hiba: ${error.message}`);
    });
  });

  client.on(Events.ChannelCreate, async (channel) => {
    if (!shouldHandleChannel(channel, targetGuildId)) {
      return;
    }
    const auditEntry = channel.guild
      ? await resolveAuditLogEntry(channel.guild, AuditLogEvent.ChannelCreate, channel.id)
      : null;

    if (shouldSuppressTempVoiceChannelLog(channel, auditEntry)) {
      return;
    }

    logManager.log('channels', 'channel_create', {
      guildId: channel.guild?.id ?? null,
      channelId: channel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeChannel(channel),
    }).catch((error) => {
      console.error(`Log (channel_create) hiba: ${error.message}`);
    });
  });

  client.on(Events.ChannelUpdate, async (oldChannel, newChannel) => {
    if (!shouldHandleChannel(newChannel, targetGuildId)) {
      return;
    }

    const diff = diffChannel(oldChannel, newChannel);
    const permissionDiffs = diffPermissionOverwrites(oldChannel, newChannel);
    if (!diff && permissionDiffs.length === 0) {
      return;
    }

    const category = permissionDiffs.length > 0 ? 'permissions' : 'channels';
    const action = permissionDiffs.length > 0 ? 'channel_permissions_update' : 'channel_update';
    const auditEntry = newChannel.guild
      ? await resolveAuditLogEntry(newChannel.guild, AuditLogEvent.ChannelUpdate, newChannel.id)
      : null;

    if (shouldSuppressTempVoiceChannelLog(newChannel, auditEntry)) {
      return;
    }

    logManager.log(category, action, {
      guildId: newChannel.guild?.id ?? null,
      channelId: newChannel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: {
        changes: diff,
        permissionOverwrites: permissionDiffs.slice(0, 10),
      },
    }).catch((error) => {
      console.error(`Log (${action}) hiba: ${error.message}`);
    });
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (!shouldHandleChannel(channel, targetGuildId)) {
      return;
    }

    const auditEntry = channel.guild
      ? await resolveAuditLogEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id)
      : null;

    if (shouldSuppressTempVoiceChannelLog(channel, auditEntry)) {
      return;
    }

    logManager.log('channels', 'channel_delete', {
      guildId: channel.guild?.id ?? null,
      channelId: channel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeChannel(channel),
    }).catch((error) => {
      console.error(`Log (channel_delete) hiba: ${error.message}`);
    });
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guild = newState.guild ?? oldState.guild;
    if (!shouldHandleGuild(guild)) {
      return;
    }

    const member = newState.member ?? oldState.member;
    if (!member || member.user?.bot) {
      return;
    }

    const suppressTempVoiceMovementLogs = shouldSuppressTempVoiceVoiceLog(oldState, newState);

    if (!suppressTempVoiceMovementLogs && !oldState.channelId && newState.channelId) {
      logManager.log('voice', 'voice_join', {
        guildId: guild.id,
        userId: member.id,
        channelId: newState.channelId,
        metadata: {
          channelName: newState.channel?.name ?? null,
        },
      }).catch((error) => {
        console.error(`Log (voice_join) hiba: ${error.message}`);
      });
    } else if (!suppressTempVoiceMovementLogs && oldState.channelId && !newState.channelId) {
      logManager.log('voice', 'voice_leave', {
        guildId: guild.id,
        userId: member.id,
        channelId: oldState.channelId,
        metadata: {
          channelName: oldState.channel?.name ?? null,
        },
      }).catch((error) => {
        console.error(`Log (voice_leave) hiba: ${error.message}`);
      });
    } else if (!suppressTempVoiceMovementLogs && oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
      logManager.log('voice', 'voice_move', {
        guildId: guild.id,
        userId: member.id,
        channelId: newState.channelId,
        metadata: {
          fromChannelId: oldState.channelId,
          toChannelId: newState.channelId,
          fromChannelName: oldState.channel?.name ?? null,
          toChannelName: newState.channel?.name ?? null,
        },
      }).catch((error) => {
        console.error(`Log (voice_move) hiba: ${error.message}`);
      });
    }

    if (oldState.serverMute !== newState.serverMute) {
      logManager.log('moderation', 'voice_server_mute', {
        guildId: guild.id,
        userId: member.id,
        metadata: {
          muted: newState.serverMute,
          channelId: newState.channelId ?? oldState.channelId,
        },
      }).catch((error) => {
        console.error(`Log (voice_server_mute) hiba: ${error.message}`);
      });
    }

    if (oldState.serverDeaf !== newState.serverDeaf) {
      logManager.log('moderation', 'voice_server_deaf', {
        guildId: guild.id,
        userId: member.id,
        metadata: {
          deaf: newState.serverDeaf,
          channelId: newState.channelId ?? oldState.channelId,
        },
      }).catch((error) => {
        console.error(`Log (voice_server_deaf) hiba: ${error.message}`);
      });
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (!shouldHandleGuild(guild) || !entry) {
      return;
    }

    if (entry.action === AuditLogEvent.MemberUpdate && entry.reason && /warn/i.test(entry.reason)) {
      logManager.log('moderation', 'member_warn', {
        guildId: guild.id,
        executorId: entry.executorId ?? undefined,
        targetId: entry.targetId ?? undefined,
        reason: entry.reason,
        metadata: {
          changes: entry.changes?.map((change) => ({
            key: change.key,
            old: change.old ?? null,
            new: change.new ?? null,
          })) ?? [],
        },
      }).catch((error) => {
        console.error(`Log (member_warn) hiba: ${error.message}`);
      });
    }
  });
}

function serializeAttachments(attachments) {
  if (!attachments || attachments.size === 0) {
    return [];
  }
  return attachments.map((attachment) => ({
    id: attachment.id,
    name: attachment.name,
    size: attachment.size,
    contentType: attachment.contentType ?? null,
    url: attachment.url,
  }));
}

function diffMemberRoles(oldMember, newMember, fallbackPreviousRoles = null) {
  const previousFromOld = getRoleIdSet(oldMember);
  const previousRoles = previousFromOld
    ?? (fallbackPreviousRoles ? new Set(fallbackPreviousRoles) : new Set());
  const currentRoles = getRoleIdSet(newMember) ?? new Set();

  const added = [];
  for (const roleId of currentRoles) {
    if (!previousRoles.has(roleId)) {
      added.push(roleId);
    }
  }

  const removed = [];
  for (const roleId of previousRoles) {
    if (!currentRoles.has(roleId)) {
      removed.push(roleId);
    }
  }

  return { added, removed, currentRoles };
}

function diffTimeout(oldMember, newMember) {
  const oldTimestamp = oldMember.communicationDisabledUntilTimestamp ?? null;
  const newTimestamp = newMember.communicationDisabledUntilTimestamp ?? null;
  if (oldTimestamp === newTimestamp) {
    return null;
  }

  return {
    active: Boolean(newTimestamp),
    expiresAt: newTimestamp ? new Date(newTimestamp).toISOString() : null,
    previousExpiry: oldTimestamp ? new Date(oldTimestamp).toISOString() : null,
  };
}

function serializeRole(role) {
  return {
    id: role.id,
    name: role.name,
    color: role.color,
    mentionable: role.mentionable,
    hoist: role.hoist,
    position: role.position,
    managed: role.managed,
    permissions: role.permissions?.bitfield?.toString() ?? null,
  };
}

function diffRole(oldRole, newRole) {
  const diff = {};
  if (oldRole.name !== newRole.name) {
    diff.name = { old: oldRole.name, new: newRole.name };
  }
  if (oldRole.color !== newRole.color) {
    diff.color = { old: oldRole.color, new: newRole.color };
  }
  if (oldRole.mentionable !== newRole.mentionable) {
    diff.mentionable = { old: oldRole.mentionable, new: newRole.mentionable };
  }
  if (oldRole.hoist !== newRole.hoist) {
    diff.hoist = { old: oldRole.hoist, new: newRole.hoist };
  }

  const permissionDiff = diffPermissions(oldRole.permissions, newRole.permissions);
  if (permissionDiff) {
    diff.permissions = permissionDiff;
  }

  return Object.keys(diff).length > 0 ? diff : null;
}

function diffPermissions(oldPermissions, newPermissions) {
  if (!oldPermissions || !newPermissions) {
    return null;
  }

  const oldArray = new PermissionsBitField(oldPermissions).toArray();
  const newArray = new PermissionsBitField(newPermissions).toArray();
  const added = newArray.filter((perm) => !oldArray.includes(perm));
  const removed = oldArray.filter((perm) => !newArray.includes(perm));

  if (added.length === 0 && removed.length === 0) {
    return null;
  }

  return { added, removed };
}

function shouldHandleChannel(channel, targetGuildId) {
  if (!channel || !channel.guild) {
    return false;
  }

  if (targetGuildId && channel.guild.id !== targetGuildId) {
    return false;
  }

  if (
    channel.type === ChannelType.DM
    || channel.type === ChannelType.GroupDM
    || channel.type === ChannelType.PrivateThread
    || channel.type === ChannelType.PublicThread
    || channel.type === ChannelType.AnnouncementThread
  ) {
    return false;
  }

  return true;
}

function serializeChannel(channel) {
  return {
    id: channel.id,
    name: 'name' in channel ? channel.name : null,
    type: channel.type,
    parentId: channel.parentId ?? null,
    position: channel.position ?? null,
    topic: 'topic' in channel ? channel.topic : undefined,
    nsfw: 'nsfw' in channel ? channel.nsfw : undefined,
    bitrate: 'bitrate' in channel ? channel.bitrate : undefined,
    userLimit: 'userLimit' in channel ? channel.userLimit : undefined,
    rateLimitPerUser: 'rateLimitPerUser' in channel ? channel.rateLimitPerUser : undefined,
  };
}

function diffChannel(oldChannel, newChannel) {
  const diff = {};
  if ('name' in oldChannel && 'name' in newChannel && oldChannel.name !== newChannel.name) {
    diff.name = { old: oldChannel.name, new: newChannel.name };
  }
  if (oldChannel.parentId !== newChannel.parentId) {
    diff.parentId = { old: oldChannel.parentId, new: newChannel.parentId };
  }
  if ('topic' in oldChannel && 'topic' in newChannel && oldChannel.topic !== newChannel.topic) {
    diff.topic = { old: oldChannel.topic, new: newChannel.topic };
  }
  if ('nsfw' in oldChannel && 'nsfw' in newChannel && oldChannel.nsfw !== newChannel.nsfw) {
    diff.nsfw = { old: oldChannel.nsfw, new: newChannel.nsfw };
  }
  if ('rateLimitPerUser' in oldChannel && 'rateLimitPerUser' in newChannel
    && oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) {
    diff.rateLimitPerUser = {
      old: oldChannel.rateLimitPerUser,
      new: newChannel.rateLimitPerUser,
    };
  }
  if ('bitrate' in oldChannel && 'bitrate' in newChannel && oldChannel.bitrate !== newChannel.bitrate) {
    diff.bitrate = { old: oldChannel.bitrate, new: newChannel.bitrate };
  }
  if ('userLimit' in oldChannel && 'userLimit' in newChannel && oldChannel.userLimit !== newChannel.userLimit) {
    diff.userLimit = { old: oldChannel.userLimit, new: newChannel.userLimit };
  }
  return Object.keys(diff).length > 0 ? diff : null;
}

function diffPermissionOverwrites(oldChannel, newChannel) {
  const oldOverwrites = normalizeOverwrites(oldChannel.permissionOverwrites);
  const newOverwrites = normalizeOverwrites(newChannel.permissionOverwrites);
  const diffs = [];
  const overwriteIds = new Set([...oldOverwrites.keys(), ...newOverwrites.keys()]);

  for (const overwriteId of overwriteIds) {
    const before = oldOverwrites.get(overwriteId);
    const after = newOverwrites.get(overwriteId);

    if (!before && after) {
      diffs.push({
        id: overwriteId,
        type: after.type,
        before: null,
        after: formatOverwrite(after),
      });
    } else if (before && !after) {
      diffs.push({
        id: overwriteId,
        type: before.type,
        before: formatOverwrite(before),
        after: null,
      });
    } else if (before && after
      && (!before.allow.equals(after.allow) || !before.deny.equals(after.deny))) {
      diffs.push({
        id: overwriteId,
        type: after.type,
        before: formatOverwrite(before),
        after: formatOverwrite(after),
      });
    }
  }

  return diffs;
}

function normalizeOverwrites(overwrites) {
  if (!overwrites) {
    return new Map();
  }

  if ('cache' in overwrites && overwrites.cache) {
    return new Map(overwrites.cache.entries());
  }

  if (typeof overwrites.entries === 'function') {
    return new Map(overwrites.entries());
  }

  if (Array.isArray(overwrites)) {
    return new Map(overwrites.map((overwrite) => [overwrite.id, overwrite]));
  }

  return new Map();
}

function formatOverwrite(overwrite) {
  if (!overwrite) {
    return null;
  }

  return {
    allow: overwrite.allow?.bitfield?.toString() ?? null,
    deny: overwrite.deny?.bitfield?.toString() ?? null,
  };
}

async function resolveAuditLogEntry(guild, action, targetId) {
  if (!guild || !guild.members?.me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) {
    return null;
  }

  try {
    const entries = await fetchAuditEntriesCached(guild, action);
    const now = Date.now();
    return entries.find((entry) => {
      if (targetId && entry.targetId !== targetId) {
        return false;
      }
      return now - entry.createdTimestamp <= MAX_AUDIT_AGE_MS;
    }) ?? null;
  } catch (error) {
    console.error(`Audit log lekérés sikertelen (${action}): ${error.message}`);
    return null;
  }
}

function shouldSuppressDuplicateMessageEdit(oldMessage, newMessage, oldContent, newContent) {
  const messageId = newMessage?.id ?? oldMessage?.id ?? null;
  if (!messageId) {
    return false;
  }

  const fingerprint = JSON.stringify({
    messageId,
    channelId: newMessage?.channelId ?? oldMessage?.channelId ?? null,
    oldContent: oldContent ?? null,
    newContent: newContent ?? null,
    oldAttachments: serializeAttachments(oldMessage?.attachments),
    newAttachments: serializeAttachments(newMessage?.attachments),
  });

  const now = Date.now();
  for (const [key, seenAt] of recentMessageEditFingerprints.entries()) {
    if (now - seenAt > MESSAGE_EDIT_DEDUP_WINDOW_MS) {
      recentMessageEditFingerprints.delete(key);
    }
  }

  const previousSeenAt = recentMessageEditFingerprints.get(fingerprint);
  if (previousSeenAt && now - previousSeenAt <= MESSAGE_EDIT_DEDUP_WINDOW_MS) {
    return true;
  }

  recentMessageEditFingerprints.set(fingerprint, now);
  return false;
}

async function fetchAuditEntriesCached(guild, action) {
  const key = `${guild.id}:${action}`;
  const now = Date.now();
  const state = auditFetchCache.get(key);

  if (state?.pending) {
    return state.pending;
  }

  if (state?.entries && now - state.fetchedAt < AUDIT_FETCH_COOLDOWN_MS) {
    return state.entries;
  }

  const pending = guild.fetchAuditLogs({ limit: 5, type: action })
    .then((logs) => {
      const entries = [...logs.entries.values()];
      auditFetchCache.set(key, {
        fetchedAt: Date.now(),
        entries,
        pending: null,
      });
      return entries;
    })
    .catch((error) => {
      console.error(`Audit log lekérés sikertelen (${action}): ${error.message}`);
      const fallbackEntries = state?.entries ?? [];
      auditFetchCache.set(key, {
        fetchedAt: Date.now(),
        entries: fallbackEntries,
        pending: null,
      });
      return fallbackEntries;
    });

  auditFetchCache.set(key, {
    fetchedAt: state?.fetchedAt ?? 0,
    entries: state?.entries ?? [],
    pending,
  });

  return pending;
}

module.exports = registerLogEvents;

function getRoleIdSet(member) {
  if (!member?.roles?.cache) {
    return null;
  }
  try {
    return new Set(member.roles.cache.keys());
  } catch {
    return new Set(member.roles.cache.map((role) => role.id));
  }
}

function sleep(ms) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchInviteInfo(guildId, memberId) {
  if (!guildId || !memberId) {
    return null;
  }
  const db = await initDatabase();
  const sourceRow = await db.get(
    `
      SELECT source_type AS sourceType,
             source_label AS sourceLabel,
             invite_code AS inviteCode,
             inviter_id AS inviterId
      FROM invite_member_sources
      WHERE guild_id = ? AND member_id = ?
    `,
    guildId,
    memberId,
  );

  const legacyInviteRow = !sourceRow?.inviterId
    ? await db.get(
      `
        SELECT inviter_id as inviterId
        FROM invite_members
        WHERE guild_id = ? AND member_id = ?
      `,
      guildId,
      memberId,
    )
    : null;

  const inviterId = sourceRow?.inviterId ?? legacyInviteRow?.inviterId ?? null;
  const sourceType = sourceRow?.sourceType ?? (inviterId ? 'normal' : null);
  const sourceLabel = sourceRow?.sourceLabel ?? null;
  const inviteCode = sourceRow?.inviteCode ?? null;

  if (!sourceType && !inviterId && !inviteCode) {
    return null;
  }

  const stats = inviterId
    ? await db.get(
    `
        SELECT joins, leaves, fake, bonus
        FROM invite_stats
        WHERE guild_id = ? AND inviter_id = ?
      `,
      guildId,
      inviterId,
    )
    : null;

  return {
    sourceType,
    sourceLabel,
    inviteCode,
    inviterId,
    inviterJoins: Number.isFinite(stats?.joins) ? stats.joins : null,
    inviterLeaves: Number.isFinite(stats?.leaves) ? stats.leaves : null,
    inviterBonus: Number.isFinite(stats?.bonus) ? stats.bonus : null,
    inviterFake: Number.isFinite(stats?.fake) ? stats.fake : null,
  };
}

async function fetchInviteInfoWithRetry(client, guildId, memberId, attempts = 6, retryDelayMs = 500) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const inviteInfo = await fetchInviteInfo(guildId, memberId);
    if (inviteInfo) {
      return inviteInfo;
    }

    if (attempt === 0) {
      const tracked = await client?.inviteTracker?.waitForMemberSource?.(guildId, memberId, 7000);
      if (tracked) {
        const refreshed = await fetchInviteInfo(guildId, memberId);
        if (refreshed) {
          return refreshed;
        }
      }
    }

    if (attempt < attempts - 1) {
      await sleep(retryDelayMs);
    }
  }

  return null;
}

