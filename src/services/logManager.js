const { EmbedBuilder, Events } = require('discord.js');

const CATEGORY_STYLES = {
  admin: { label: 'Admin parancsok', color: 0xdc2626, emoji: '🛡️' },
  messages: { label: 'Üzenetek', color: 0x38bdf8, emoji: '💬' },
  members: { label: 'Tagok', color: 0x22c55e, emoji: '👥' },
  moderation: { label: 'Moderáció', color: 0xef4444, emoji: '⚖️' },
  roles: { label: 'Rangok', color: 0xf59e0b, emoji: '🎖️' },
  channels: { label: 'Csatornák', color: 0x6366f1, emoji: '#️⃣' },
  permissions: { label: 'Jogosultságok', color: 0x0ea5e9, emoji: '🔑' },
  voice: { label: 'Hang események', color: 0xa855f7, emoji: '🎤' },
  general: { label: 'Esemény', color: 0x94a3b8, emoji: '📌' },
};

const ACTION_LABELS = {
  message_create: 'Új üzenet',
  message_edit: 'Üzenet szerkesztve',
  message_delete: 'Üzenet törölve',
  message_bulk_delete: 'Tömeges törlés',
  member_join: 'Tag csatlakozott',
  member_leave: 'Tag kilépett',
  member_kick: 'Tag kirúgva',
  member_ban: 'Felhasználó kitiltva',
  member_unban: 'Kitiltás feloldva',
  member_roles_granted: 'Rang hozzáadva',
  member_roles_removed: 'Rang elvéve',
  member_timeout_add: 'Timeout beállítva',
  member_timeout_remove: 'Timeout megszűnt',
  member_warn: 'Figyelmeztetés kiadva',
  admin_command: 'Admin parancs használat',
  role_create: 'Rang létrehozva',
  role_update: 'Rang módosítva',
  role_permissions_update: 'Rang jogosultság változott',
  role_delete: 'Rang törölve',
  channel_create: 'Csatorna létrehozva',
  channel_update: 'Csatorna módosítva',
  channel_permissions_update: 'Csatorna jogosultság változott',
  channel_delete: 'Csatorna törölve',
  voice_join: 'Belépett hangcsatornába',
  voice_leave: 'Kilépett hangcsatornából',
  voice_move: 'Átkerült másik hangcsatornába',
  voice_server_mute: 'Szerveres némítás módosítva',
  voice_server_deaf: 'Szerveres süketítés módosítva',
  temp_voice_created: 'Ideiglenes szoba létrejött',
  temp_voice_reused: 'Ideiglenes szoba újrahasználva',
  temp_voice_closed: 'Ideiglenes szoba törölve',
  message_pin: 'Üzenet kitűzve',
  message_unpin: 'Üzenet kitűzés eltávolítva',
};

const KEY_LABELS = {
  old: 'Előtte',
  new: 'Utána',
  oldContent: 'Korábbi üzenet',
  newContent: 'Új üzenet',
  content: 'Üzenet',
  oldAttachments: 'Korábbi mellékletek',
  newAttachments: 'Új mellékletek',
  attachments: 'Mellékletek',
  channelName: 'Csatorna neve',
  fromChannelId: 'Korábbi csatorna',
  toChannelId: 'Új csatorna',
  fromChannelName: 'Korábbi csatornanév',
  toChannelName: 'Új csatornanév',
  parentId: 'Kategória',
  userLimit: 'Felhasználói limit',
  rateLimitPerUser: 'Lassítás',
  accountCreatedAt: 'Fiók létrehozva',
  joinedAt: 'Csatlakozott',
  communicationDisabledUntil: 'Timeout lejárata',
  communication_disabled_until: 'Timeout lejárata',
  expiresAt: 'Lejárat',
  previousExpiry: 'Korábbi lejárat',
  memberCount: 'Taglétszám',
  inviterId: 'Meghívó',
  inviterJoins: 'Meghívások száma',
  addedRoles: 'Kapott rangok',
  removedRoles: 'Elvett rangok',
  permissionOverwrites: 'Jogosultság-változások',
  changes: 'Változások',
  lobbyChannelId: 'Lobby csatorna',
  ownerId: 'Tulajdonos',
  channelId: 'Csatorna',
  channelType: 'Csatornatípus',
  lifetimeMs: 'Fennállási idő',
  partialCount: 'Hiányos elemek',
  earliestId: 'Legkorábbi üzenet',
  latestId: 'Legfrissebb üzenet',
  allow: 'Engedélyezett',
  deny: 'Tiltott',
};

class LogManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.defaultChannelIds = this.prepareIdList(options.defaultChannelIds);
    this.categoryChannelIds = this.prepareCategoryMap(options.categoryChannelIds);
    this.channelCache = new Map();
    this.queue = [];
    this.ready = false;

    if (client) {
      client.once(Events.ClientReady, () => {
        this.ready = true;
        this.flushQueue().catch((error) => {
          console.error(`LogManager queue flush hiba: ${error.message}`);
        });
      });
    }
  }

  prepareIdList(rawIds) {
    if (!rawIds) {
      return [];
    }

    const normalized = Array.isArray(rawIds) ? rawIds : [rawIds];
    const deduped = [...new Set(
      normalized
        .map((id) => (typeof id === 'string' ? id.trim() : String(id).trim()))
        .filter((value) => /^\d{17,20}$/.test(value)),
    )];

    return deduped;
  }

  prepareCategoryMap(rawMap) {
    const map = new Map();
    if (rawMap instanceof Map) {
      for (const [key, ids] of rawMap.entries()) {
        const normalizedKey = typeof key === 'string' ? key.trim().toLowerCase() : '';
        const preparedIds = this.prepareIdList(ids);
        if (normalizedKey && preparedIds.length > 0) {
          map.set(normalizedKey, preparedIds);
        }
      }
    } else if (rawMap && typeof rawMap === 'object') {
      for (const [key, ids] of Object.entries(rawMap)) {
        const normalizedKey = typeof key === 'string' ? key.trim().toLowerCase() : '';
        const preparedIds = this.prepareIdList(ids);
        if (normalizedKey && preparedIds.length > 0) {
          map.set(normalizedKey, preparedIds);
        }
      }
    }
    return map;
  }

  normalizeCategory(category) {
    return typeof category === 'string' && category.trim()
      ? category.trim().toLowerCase()
      : 'general';
  }

  async log(category, action, payload = {}) {
    const normalizedCategory = this.normalizeCategory(category);
    if (!action) {
      return;
    }

    const entry = this.buildEntry(normalizedCategory, action, payload);
    if (!entry) {
      return;
    }

    if (!this.ready) {
      this.queue.push(entry);
      return;
    }

    await this.dispatch(entry);
  }

  buildEntry(category, action, payload) {
    const timestamp = new Date().toISOString();
    const base = {
      timestamp,
      category,
      action,
    };

    const keys = [
      'guildId',
      'channelId',
      'messageId',
      'userId',
      'targetId',
      'roleId',
      'executorId',
      'reason',
      'count',
    ];

    for (const key of keys) {
      if (payload[key] !== undefined && payload[key] !== null) {
        base[key] = payload[key];
      }
    }

    if (!base.guildId && this.guildId) {
      base.guildId = this.guildId;
    }

    if (payload.metadata && Object.keys(payload.metadata).length > 0) {
      base.metadata = this.sanitizeValue(payload.metadata);
    }

    if (payload.extra && Object.keys(payload.extra).length > 0) {
      base.extra = this.sanitizeValue(payload.extra);
    }

    return base;
  }

  sanitizeValue(value, depth = 0) {
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === 'string') {
      if (value.length <= 600) {
        return value;
      }
      return `${value.slice(0, 597)}...`;
    }

    if (typeof value === 'number') {
      if (Number.isNaN(value) || !Number.isFinite(value)) {
        return null;
      }
      return value;
    }

    if (typeof value === 'boolean') {
      return value;
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (Array.isArray(value)) {
      if (depth >= 2) {
        return value.length;
      }
      return value.slice(0, 25).map((item) => this.sanitizeValue(item, depth + 1));
    }

    if (typeof value === 'object') {
      if (depth >= 2) {
        return Object.keys(value).length;
      }
      const entries = Object.entries(value)
        .slice(0, 25)
        .map(([key, val]) => [key, this.sanitizeValue(val, depth + 1)])
        .filter(([, val]) => val !== undefined);
      return Object.fromEntries(entries);
    }

    return String(value);
  }

  buildEmbed(entry) {
    const style = getCategoryStyle(entry.category);
    const actionLabel = formatActionLabel(entry.action);
    const context = {
      client: this.client,
      guildId: entry.guildId ?? this.guildId,
      metadata: entry.metadata,
      userInfoCache: new Map(),
    };

    const memberEmbed = buildMemberEmbed(entry, context);
    if (memberEmbed) {
      return memberEmbed;
    }

    const messageEmbed = buildMessageEmbed(entry, context);
    if (messageEmbed) {
      return messageEmbed;
    }

    const voiceEmbed = buildVoiceEmbed(entry, context);
    if (voiceEmbed) {
      return voiceEmbed;
    }

    const channelEmbed = buildChannelEmbed(entry, context);
    if (channelEmbed) {
      return channelEmbed;
    }

    const embed = new EmbedBuilder()
      .setColor(style.color)
      .setTitle(actionLabel)
      .setTimestamp(entry.timestamp ? new Date(entry.timestamp) : new Date());

    const fields = [];
    const addField = (name, value, inline = true) => {
      if (!value) {
        return;
      }
      fields.push({
        name,
        value: truncate(String(value), 1024),
        inline,
      });
    };

    addField('Felhasználó', formatUser(entry.userId, context));
    addField('Csatorna', formatChannel(entry.channelId));
    addField('Célpont', formatUser(entry.targetId, context));
    addField('Végrehajtó', formatUser(entry.executorId, context));
    if (typeof entry.count === 'number' && Number.isFinite(entry.count)) {
      addField('Darabszám', entry.count.toLocaleString('hu-HU'));
    }
    if (entry.reason) {
      addField('Indok', entry.reason, false);
    }

    const metadataValue = formatMetadata(entry.metadata, context);
    if (metadataValue) {
      addField('Részletek', metadataValue, false);
    }

    const extraValue = formatMetadata(entry.extra, context);
    if (extraValue) {
      addField('Extra', extraValue, false);
    }

    if (fields.length > 0) {
      embed.addFields(fields);
    }

    const primaryUserId = entry.userId ?? entry.targetId ?? entry.executorId ?? null;
    if (primaryUserId) {
      const userInfo = resolveUserInfo(primaryUserId, context);
      if (userInfo.avatarUrl) {
        embed.setThumbnail(userInfo.avatarUrl);
      }
      embed.setAuthor({
        name: userInfo.displayName ?? `Felhasználó ${primaryUserId}`,
        iconURL: userInfo.avatarUrl ?? undefined,
      });
    }

    return embed;
  }

  async dispatch(entry) {
    const channelIds = this.getChannelIds(entry.category);
    if (channelIds.length === 0) {
      return;
    }

    for (const channelId of channelIds) {
      await this.sendToChannel(channelId, entry);
    }
  }

  getChannelIds(category) {
    const normalized = this.normalizeCategory(category);
    if (this.categoryChannelIds.has(normalized)) {
      return this.categoryChannelIds.get(normalized) ?? [];
    }
    return this.defaultChannelIds;
  }

  async resolveChannel(channelId) {
    if (!channelId) {
      return null;
    }

    const cached = this.channelCache.get(channelId);
    // discord.js v14 channel objects no longer expose a `.deleted` property (it's always
    // undefined), so that check never actually evicted a stale cache entry after the channel
    // was deleted in Discord - this pipeline would then keep failing silently forever. The
    // client's own channel cache is authoritative: discord.js removes an entry from it on
    // ChannelDelete, so checking membership there is the correct staleness check.
    if (cached && this.client.channels.cache.has(channelId)) {
      return cached;
    }
    if (cached) {
      this.channelCache.delete(channelId);
    }

    try {
      const fromCache = this.client.channels.cache.get(channelId);
      if (fromCache) {
        this.channelCache.set(channelId, fromCache);
        return fromCache;
      }

      const fetched = await this.client.channels.fetch(channelId);
      if (fetched) {
        this.channelCache.set(channelId, fetched);
        return fetched;
      }
    } catch (error) {
      console.error(`Nem sikerült lekérni a log csatornát (${channelId}): ${error.message}`);
    }

    return null;
  }

  async sendToChannel(channelId, entry) {
    const channel = await this.resolveChannel(channelId);
    if (!channel || !channel.isTextBased()) {
      return;
    }

    const embed = this.buildEmbed(entry);

    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    }).catch((error) => {
      console.error(`Nem sikerült elküldeni a log üzenetet (${channelId}): ${error.message}`);
      // Defense in depth: if the send failed (e.g. Unknown Channel, missing access), don't
      // keep serving a possibly-stale cached channel object next time.
      this.channelCache.delete(channelId);
    });
  }

  async flushQueue() {
    if (!this.queue.length) {
      return;
    }

    const pending = [...this.queue];
    this.queue.length = 0;

    for (const entry of pending) {
      await this.dispatch(entry).catch((error) => {
        console.error(`LogManager flush hiba: ${error.message}`);
      });
    }
  }
}

function buildMemberEmbed(entry, context) {
  if (!entry || !context) {
    return null;
  }
  const action = entry.action;
  if (![
    'member_join',
    'member_leave',
    'member_kick',
    'member_ban',
    'member_unban',
    'member_roles_granted',
    'member_roles_removed',
    'member_timeout_add',
    'member_timeout_remove',
    'member_warn',
  ].includes(action)) {
    return null;
  }

  const metadata = entry.metadata ?? {};
  const userId = entry.userId ?? entry.targetId ?? null;
  const userInfo = userId ? resolveUserInfo(userId, context) : null;
  const guild = context.client?.guilds?.cache?.get(context.guildId ?? '');

  const embed = new EmbedBuilder()
    .setColor(resolveMemberEmbedColor(action))
    .setTitle(resolveMemberEmbedTitle(action))
    .setTimestamp(entry.timestamp ? new Date(entry.timestamp) : new Date());

  const fields = [];
  const addField = (name, value, inline = true) => {
    if (!value) {
      return;
    }
    fields.push({
      name,
      value: truncate(String(value), 1024),
      inline,
    });
  };

  addField('Felhasználó', formatUser(userId, context));
  const createdAt = parseDateInput(metadata.accountCreatedAt);
  const joinedAt = parseDateInput(metadata.joinedAt);
  const memberCount = Number.isFinite(metadata.memberCount)
    ? Number(metadata.memberCount)
    : (Number.isFinite(guild?.memberCount) ? guild.memberCount : null);

  if (action === 'member_join' || action === 'member_leave' || action === 'member_kick') {
    addField('Fiók létrehozva', formatTimestampWithRelative(createdAt));
    addField('Szerverhez csatlakozott', formatTimestampWithRelative(joinedAt));
    if (action !== 'member_join') {
      const eventAt = parseDateInput(entry.timestamp) ?? new Date();
      addField('Szerveren töltött idő', joinedAt ? formatDurationMs(eventAt.getTime() - joinedAt.getTime()) : null);
    }
    addField('Aktuális taglétszám', formatMemberCountValue(memberCount));
    addField('Meghívások száma', formatInviteCountValue(metadata.inviterJoins));
    addField('Csatlakozás forrása', formatInviteSourceField(metadata), false);
    addField('Meghívó készítője', metadata.inviterId ? formatUserCard(metadata.inviterId, context) : null);
    if (action === 'member_kick') {
      addField('Végrehajtó', formatUser(entry.executorId, context));
      addField('Indok', entry.reason, false);
    }
  } else if (action === 'member_ban' || action === 'member_unban') {
    addField('Végrehajtó', formatUser(entry.executorId, context));
    addField('Indok', entry.reason, false);
  } else if (action === 'member_roles_granted') {
    addField('Kapott rangok', formatRoleList(metadata.addedRoles), false);
  } else if (action === 'member_roles_removed') {
    addField('Elvett rangok', formatRoleList(metadata.removedRoles), false);
  } else if (action === 'member_timeout_add' || action === 'member_timeout_remove') {
    addField('Végrehajtó', formatUser(entry.executorId, context));
    addField('Korábbi lejárat', formatTimestampWithRelative(parseDateInput(metadata.previousExpiry)));
    addField('Új lejárat', formatTimestampWithRelative(parseDateInput(metadata.expiresAt)));
    addField('Indok', entry.reason, false);
  } else if (action === 'member_warn') {
    addField('Végrehajtó', formatUser(entry.executorId, context));
    addField('Indok', normalizeMemberReason(entry.reason), false);
    addField('Érintett változások', formatMemberWarnChanges(metadata.changes, context), false);
  }

  if (fields.length > 0) {
    embed.addFields(fields);
  }

  if (userInfo?.avatarUrl) {
    embed.setThumbnail(userInfo.avatarUrl);
  }
  return embed;
}

function resolveMemberEmbedColor(action) {
  switch (action) {
    case 'member_join':
    case 'member_unban':
    case 'member_timeout_remove':
      return 0x00c853;
    case 'member_leave':
      return 0xff1744;
    case 'member_roles_granted':
    case 'member_timeout_add':
      return 0xf59e0b;
    case 'member_roles_removed':
    case 'member_warn':
      return 0xfb7185;
    case 'member_kick':
    case 'member_ban':
      return 0xff1744;
    default:
      return 0x38bdf8;
  }
}

function resolveMemberEmbedTitle(action) {
  switch (action) {
    case 'member_join':
      return 'Tag csatlakozott';
    case 'member_leave':
      return 'Tag kilépett';
    case 'member_kick':
      return 'Tag eltávolítva';
    case 'member_ban':
      return 'Kitiltás rögzítve';
    case 'member_unban':
      return 'Kitiltás feloldva';
    case 'member_roles_granted':
      return 'Rangok hozzáadva';
    case 'member_roles_removed':
      return 'Rangok eltávolítva';
    case 'member_timeout_add':
      return 'Timeout beállítva';
    case 'member_timeout_remove':
      return 'Timeout feloldva';
    case 'member_warn':
      return 'Figyelmeztetés rögzítve';
    default:
      return formatActionLabel(action);
  }
}

function formatRoleList(roleIds) {
  if (!Array.isArray(roleIds) || roleIds.length === 0) {
    return null;
  }
  const lines = roleIds
    .filter(Boolean)
    .slice(0, 8)
    .map((roleId) => `• ${formatRole(roleId) ?? `\`${roleId}\``}`);
  if (roleIds.length > 8) {
    lines.push(`• +${roleIds.length - 8} további rang`);
  }
  return lines.join('\n');
}

function formatMemberWarnChanges(changes, context = {}) {
  if (!Array.isArray(changes) || changes.length === 0) {
    return null;
  }

  const lines = [];
  for (const change of changes.slice(0, 5)) {
    if (!change || !change.key) {
      continue;
    }
    const type = getValueTypeFromKey(change.key);
    const before = formatValue(change.old, { type, context }) ?? 'üres';
    const after = formatValue(change.new, { type, context }) ?? 'üres';
    lines.push(`• **${formatKeyName(change.key)}:** ${before} → ${after}`);
  }

  if (changes.length > 5) {
    lines.push(`• +${changes.length - 5} további módosítás`);
  }

  return lines.length > 0 ? truncate(lines.join('\n'), 1000) : null;
}

function normalizeMemberReason(reason) {
  if (!reason) {
    return null;
  }
  return String(reason)
    .replace(/^warn\s*[:\-]?\s*/i, '')
    .trim() || String(reason).trim();
}

function buildMessageEmbed(entry, context) {
  if (!entry || !context) {
    return null;
  }

  const action = entry.action;
  if (!['message_edit', 'message_delete', 'message_bulk_delete'].includes(action)) {
    return null;
  }

  const metadata = entry.metadata ?? {};
  const userId = entry.userId ?? null;
  const userInfo = userId ? resolveUserInfo(userId, context) : null;
  const embed = new EmbedBuilder()
    .setColor(0x38bdf8)
    .setTitle(resolveMessageEmbedTitle(action))
    .setTimestamp(entry.timestamp ? new Date(entry.timestamp) : new Date());

  const fields = [];
  const addField = (name, value, inline = true) => {
    if (!value) {
      return;
    }
    fields.push({
      name,
      value: truncate(String(value), 1024),
      inline,
    });
  };

  if (action === 'message_bulk_delete') {
    addField('Csatorna', formatChannel(entry.channelId));
    if (typeof entry.count === 'number' && Number.isFinite(entry.count)) {
      addField('Darabszám', entry.count.toLocaleString('hu-HU'));
    }
    const partialCount = Number.isFinite(metadata.partialCount) ? Number(metadata.partialCount) : null;
    if (partialCount !== null) {
      addField('Hiányos üzenetek', partialCount.toLocaleString('hu-HU'));
    }
    return embed.addFields(fields);
  }

  addField('Felhasználó', formatUser(userId, context));
  addField('Csatorna', formatChannel(entry.channelId));

  const beforeText = formatMessageBody(metadata.oldContent, metadata.oldAttachments);
  const afterText = formatMessageBody(metadata.newContent, metadata.newAttachments);
  const deletedText = formatMessageBody(metadata.content, metadata.attachments);

  if (action === 'message_edit') {
    addField('Korábbi üzenet', beforeText, false);
    addField('Új üzenet', afterText, false);
  } else if (action === 'message_delete') {
    addField('Törölt üzenet', deletedText, false);
  }

  if (fields.length > 0) {
    embed.addFields(fields);
  }

  if (userInfo?.avatarUrl) {
    embed.setThumbnail(userInfo.avatarUrl);
  }
  if (userInfo?.displayName) {
    embed.setAuthor({
      name: userInfo.displayName,
      iconURL: userInfo.avatarUrl ?? undefined,
    });
  }

  return embed;
}

function buildVoiceEmbed(entry, context) {
  if (!entry || !context) {
    return null;
  }

  const action = entry.action;
  if (![
    'voice_join',
    'voice_leave',
    'voice_move',
    'voice_server_mute',
    'voice_server_deaf',
    'temp_voice_created',
    'temp_voice_reused',
    'temp_voice_closed',
  ].includes(action)) {
    return null;
  }

  const metadata = entry.metadata ?? {};
  const primaryUserId = entry.userId ?? metadata.ownerId ?? entry.targetId ?? null;
  const primaryUser = primaryUserId ? resolveUserInfo(primaryUserId, context) : null;
  const embed = new EmbedBuilder()
    .setColor(resolveVoiceEmbedColor(action, metadata))
    .setTitle(resolveVoiceEmbedTitle(action, metadata))
    .setTimestamp(entry.timestamp ? new Date(entry.timestamp) : new Date());

  const fields = [];
  const addField = (name, value, inline = true) => {
    if (!value) {
      return;
    }
    fields.push({
      name,
      value: truncate(String(value), 1024),
      inline,
    });
  };

  if (action === 'voice_join' || action === 'voice_leave') {
    addField('Felhasználó', formatUser(primaryUserId, context));
    addField('Csatorna', formatChannel(entry.channelId));
  } else if (action === 'voice_move') {
    addField('Felhasználó', formatUser(primaryUserId, context));
    addField('Innen', formatChannel(metadata.fromChannelId));
    addField('Ide', formatChannel(metadata.toChannelId ?? entry.channelId));
  } else if (action === 'voice_server_mute' || action === 'voice_server_deaf') {
    addField('Felhasználó', formatUser(primaryUserId, context));
    addField('Csatorna', formatChannel(metadata.channelId ?? entry.channelId));
    addField('Állapot', resolveVoiceToggleLabel(action, metadata), true);
    if (entry.executorId) {
      addField('Végrehajtó', formatUser(entry.executorId, context));
    }
  } else if (action === 'temp_voice_created' || action === 'temp_voice_reused') {
    addField('Tulajdonos', formatUser(primaryUserId, context));
    addField('Szoba', formatChannel(entry.channelId));
    addField('Lobby', formatChannel(metadata.lobbyChannelId));
    addField('Név', metadata.channelName ?? null);
    addField('Limit', formatUserLimit(metadata.userLimit), true);
    addField('Működés', action === 'temp_voice_created' ? 'Új ideiglenes szoba létrehozva.' : 'Üres ideiglenes szoba újrahasználva.', false);
  } else if (action === 'temp_voice_closed') {
    addField('Tulajdonos', formatUser(primaryUserId, context));
    addField('Szoba', formatChannel(entry.channelId));
    addField('Lobby', formatChannel(metadata.lobbyChannelId));
    addField('Név', metadata.channelName ?? null);
    addField('Nyitva volt', formatDurationMs(metadata.lifetimeMs), true);
    addField('Állapot', 'Kiürült, ezért automatikusan törölve.', false);
  }

  if (entry.reason && !['temp_voice_created', 'temp_voice_reused', 'temp_voice_closed'].includes(action)) {
    addField('Indok', entry.reason, false);
  }

  if (fields.length > 0) {
    embed.addFields(fields);
  }

  if (primaryUser?.avatarUrl) {
    embed.setThumbnail(primaryUser.avatarUrl);
  }
  if (primaryUser?.displayName) {
    embed.setAuthor({
      name: primaryUser.displayName,
      iconURL: primaryUser.avatarUrl ?? undefined,
    });
  }

  return embed;
}

function buildChannelEmbed(entry, context) {
  if (!entry || !context) {
    return null;
  }

  const action = entry.action;
  if (!['channel_create', 'channel_update', 'channel_delete', 'channel_permissions_update'].includes(action)) {
    return null;
  }

  const metadata = entry.metadata ?? {};
  const embed = new EmbedBuilder()
    .setColor(getCategoryStyle(entry.category).color)
    .setTitle(resolveChannelEmbedTitle(action))
    .setTimestamp(entry.timestamp ? new Date(entry.timestamp) : new Date());

  const fields = [];
  const addField = (name, value, inline = true) => {
    if (!value) {
      return;
    }
    fields.push({
      name,
      value: truncate(String(value), 1024),
      inline,
    });
  };

  addField('Csatorna', formatChannel(entry.channelId));

  if (action === 'channel_create' || action === 'channel_delete') {
    addField('Név', metadata.name ?? null);
    addField('Típus', formatChannelType(metadata.type), true);
    addField('Kategória', formatChannelInline(metadata.parentId), true);
    addField('Lassítás', formatSlowmode(metadata.rateLimitPerUser), true);
    addField('Limit', formatUserLimit(metadata.userLimit), true);
    addField('NSFW', typeof metadata.nsfw === 'boolean' ? (metadata.nsfw ? 'igen' : 'nem') : null, true);
  } else if (action === 'channel_update') {
    addField('Változások', formatChannelChanges(metadata.changes, context), false);
  } else if (action === 'channel_permissions_update') {
    addField('Jogosultságok', formatPermissionOverwriteChanges(metadata.permissionOverwrites, context), false);
  }

  if (entry.executorId) {
    addField('Végrehajtó', formatUser(entry.executorId, context));
  }
  if (entry.reason) {
    addField('Indok', entry.reason, false);
  }

  if (fields.length > 0) {
    embed.addFields(fields);
  }

  return embed;
}

module.exports = LogManager;

function parseDateInput(value) {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDiscordTimestamp(date, style = 'f') {
  if (!date) {
    return null;
  }
  const unix = Math.floor(date.getTime() / 1000);
  return `<t:${unix}:${style}>`;
}

function formatTimestampWithRelative(date) {
  const absolute = formatDiscordTimestamp(date, 'f');
  const relative = formatDiscordTimestamp(date, 'R');
  if (absolute && relative) {
    return `${absolute} (${relative})`;
  }
  return absolute ?? relative;
}

function formatDurationMs(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days} nap`);
  if (hours > 0) parts.push(`${hours} óra`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes} perc`);
  return parts.join(' ');
}

function resolveMessageEmbedTitle(action) {
  switch (action) {
    case 'message_edit':
      return 'Üzenet szerkesztve';
    case 'message_delete':
      return 'Üzenet törölve';
    case 'message_bulk_delete':
      return 'Tömeges üzenettörlés';
    default:
      return formatActionLabel(action);
  }
}

function formatMessageBody(content, attachments) {
  const lines = [];
  const normalizedContent = typeof content === 'string' ? content.trim() : '';
  if (normalizedContent) {
    lines.push(truncate(normalizedContent, 900));
  }

  if (Array.isArray(attachments) && attachments.length > 0) {
    const attachmentList = attachments
      .slice(0, 4)
      .map((attachment) => {
        const name = attachment?.name ? String(attachment.name) : 'ismeretlen fájl';
        return `• ${name}`;
      });
    if (attachmentList.length > 0) {
      lines.push(`Mellékletek:\n${attachmentList.join('\n')}`);
    }
  }

  return lines.length > 0 ? lines.join('\n\n') : 'nincs szöveges tartalom';
}

function resolveVoiceEmbedColor(action, metadata = {}) {
  if (action === 'temp_voice_closed') {
    return 0x64748b;
  }
  if (action === 'temp_voice_created' || action === 'temp_voice_reused') {
    return 0x8b5cf6;
  }
  if (action === 'voice_server_mute') {
    return metadata.muted ? 0xef4444 : 0x22c55e;
  }
  if (action === 'voice_server_deaf') {
    return metadata.deaf ? 0xf97316 : 0x22c55e;
  }
  return 0xa855f7;
}

function resolveVoiceEmbedTitle(action, metadata = {}) {
  switch (action) {
    case 'voice_join':
      return 'Belépett hangcsatornába';
    case 'voice_leave':
      return 'Kilépett hangcsatornából';
    case 'voice_move':
      return 'Átkerült másik hangcsatornába';
    case 'voice_server_mute':
      return metadata.muted ? 'Szerveres némítás bekapcsolva' : 'Szerveres némítás feloldva';
    case 'voice_server_deaf':
      return metadata.deaf ? 'Szerveres süketítés bekapcsolva' : 'Szerveres süketítés feloldva';
    case 'temp_voice_created':
      return 'Ideiglenes szoba létrejött';
    case 'temp_voice_reused':
      return 'Ideiglenes szoba újrahasználva';
    case 'temp_voice_closed':
      return 'Ideiglenes szoba törölve';
    default:
      return formatActionLabel(action);
  }
}

function resolveVoiceToggleLabel(action, metadata = {}) {
  if (action === 'voice_server_mute') {
    return metadata.muted ? 'Némítva' : 'Némítás feloldva';
  }
  if (action === 'voice_server_deaf') {
    return metadata.deaf ? 'Süketítve' : 'Süketítés feloldva';
  }
  return null;
}

function resolveChannelEmbedTitle(action) {
  switch (action) {
    case 'channel_create':
      return 'Csatorna létrehozva';
    case 'channel_update':
      return 'Csatorna módosítva';
    case 'channel_delete':
      return 'Csatorna törölve';
    case 'channel_permissions_update':
      return 'Csatorna jogosultságok módosítva';
    default:
      return formatActionLabel(action);
  }
}

function formatUserLimit(value) {
  if (!Number.isFinite(value)) {
    return null;
  }
  return Number(value) > 0 ? `${Number(value).toLocaleString('hu-HU')} fő` : 'nincs korlát';
}

function formatSlowmode(value) {
  if (!Number.isFinite(value)) {
    return null;
  }
  const seconds = Number(value);
  return seconds > 0 ? `${seconds.toLocaleString('hu-HU')} mp` : 'kikapcsolva';
}

function formatChannelType(value) {
  const labels = {
    0: 'szöveges',
    2: 'hangcsatorna',
    4: 'kategória',
    5: 'bejelentés',
    13: 'színpad',
    15: 'fórum',
    16: 'media',
  };
  if (!Number.isFinite(value)) {
    return null;
  }
  return labels[Number(value)] ?? `típus ${Number(value)}`;
}

function formatChannelChanges(changes, context = {}) {
  if (!changes || typeof changes !== 'object') {
    return null;
  }
  const lines = [];
  for (const [key, change] of Object.entries(changes)) {
    if (!change || typeof change !== 'object') {
      continue;
    }
    const type = getValueTypeFromKey(key);
    const before = formatValue(change.old, { type, context });
    const after = formatValue(change.new, { type, context });
    if (!before && !after) {
      continue;
    }
    lines.push(`• **${formatKeyName(key)}:** ${before ?? 'üres'} → ${after ?? 'üres'}`);
    if (lines.length >= 6) {
      break;
    }
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

function formatPermissionOverwriteChanges(overwrites, context = {}) {
  if (!Array.isArray(overwrites) || overwrites.length === 0) {
    return null;
  }

  const lines = [];
  for (const overwrite of overwrites.slice(0, 5)) {
    if (!overwrite) {
      continue;
    }
    const isRoleOverwrite = overwrite.type === 0 || overwrite.type === 'role';
    const target = isRoleOverwrite
      ? formatRole(overwrite.id)
      : formatUserInline(overwrite.id, context);
    const before = overwrite.before ? 'volt szabály' : 'nem volt szabály';
    const after = overwrite.after ? 'lett szabály' : 'szabály törölve';
    lines.push(`• ${target ?? overwrite.id}: ${before} → ${after}`);
  }

  if (overwrites.length > 5) {
    lines.push(`• +${overwrites.length - 5} további jogosultság-változás`);
  }

  return lines.length > 0 ? lines.join('\n') : null;
}

function getCategoryStyle(category) {
  const normalized = typeof category === 'string' ? category : 'general';
  return CATEGORY_STYLES[normalized] ?? CATEGORY_STYLES.general;
}

function formatActionLabel(action) {
  if (!action) {
    return 'Ismeretlen esemény';
  }
  return ACTION_LABELS[action] ?? toTitleCase(action);
}

function formatInviteSource(metadata = {}) {
  const sourceType = String(metadata.joinSourceType ?? '').trim().toLowerCase();
  const sourceLabel = String(metadata.joinSourceLabel ?? '').trim();
  const inviteCode = String(metadata.inviteCode ?? '').trim();

  if (sourceLabel) {
    return sourceLabel;
  }

  switch (sourceType) {
    case 'vanity':
      return inviteCode ? `discord.gg/${inviteCode} (vanity link)` : 'Vanity link';
    case 'disboard':
      return inviteCode ? `Disboard - discord.gg/${inviteCode}` : 'Disboard';
    case 'expired':
      return inviteCode
        ? `Egyszer használatos meghívó - discord.gg/${inviteCode}`
        : 'Egyszer használatos meghívó';
    case 'normal':
      return inviteCode ? `discord.gg/${inviteCode}` : 'Egyéni meghívó';
    case 'unknown':
      return 'Nem sikerült egyértelműen beazonosítani';
    default:
      return null;
  }
}

function escapeMarkdownLinkText(value) {
  return String(value ?? '').replace(/([\[\]\\()])/g, '\\$1');
}

function formatMetricBadge(value, suffix = '') {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const base = suffix ? `${value} ${suffix}` : String(value);
  return `**\`${base}\`**`;
}

function formatInviteSourceTypeLabel(sourceType) {
  switch (String(sourceType ?? '').trim().toLowerCase()) {
    case 'vanity':
      return 'Vanity link';
    case 'disboard':
      return 'Disboard';
    case 'expired':
      return 'Egyszer használatos meghívó';
    case 'normal':
      return 'Egyéni meghívó';
    case 'unknown':
      return 'Nem beazonosított forrás';
    default:
      return null;
  }
}

function formatInviteSourceField(metadata = {}) {
  const inviteCode = String(metadata.inviteCode ?? '').trim();
  const sourceLabel = formatInviteSource(metadata);

  if (!sourceLabel) {
    return null;
  }

  if (inviteCode) {
    return `**\`discord.gg/${inviteCode}\`**`;
  }

  return `**${sourceLabel}**`;
}

function formatUser(id, context = {}) {
  return formatUserCard(id, context);
}

function formatUserCard(id, context = {}) {
  if (!id) {
    return null;
  }
  const info = resolveUserInfo(id, context);
  const display = info.displayName ? `@${info.displayName}` : `ID: ${id}`;
  const safeDisplay = escapeMarkdownLinkText(display);
  const profileUrl = `https://discord.com/users/${id}`;
  return `[**${safeDisplay}**](${profileUrl})\n\`${id}\``;
}

function formatMemberCountValue(memberCount) {
  if (!Number.isFinite(memberCount)) {
    return null;
  }
  return formatMetricBadge(Number(memberCount).toLocaleString('hu-HU'));
}

function formatInviteCountValue(inviterJoins) {
  if (!Number.isFinite(inviterJoins)) {
    return null;
  }
  return formatMetricBadge(Number(inviterJoins).toLocaleString('hu-HU'));
}

function formatUserInline(id, context = {}) {
  if (!id) {
    return null;
  }
  const info = resolveUserInfo(id, context);
  const display = info.displayName ? `@${info.displayName}` : `ID: ${id}`;
  const safeDisplay = escapeMarkdownLinkText(display);
  const profileUrl = `https://discord.com/users/${id}`;
  return `[**${safeDisplay}**](${profileUrl})`;
}

function formatChannel(id) {
  if (!id) {
    return null;
  }
  return `<#${id}>\n\`${id}\``;
}

function formatChannelInline(id) {
  if (!id) {
    return null;
  }
  return `<#${id}>`;
}

function formatRole(id) {
  if (!id) {
    return null;
  }
  return `<@&${id}>`;
}

function formatMetadata(metadata, context = {}) {
  if (metadata === null || metadata === undefined) {
    return null;
  }

  if (typeof metadata !== 'object' || Array.isArray(metadata)) {
    return formatValue(metadata, { context });
  }

  const entries = Object.entries(metadata);
  if (entries.length === 0) {
    return null;
  }

  const lines = [];
  for (const [key, value] of entries) {
    const formattedValue = formatValue(value, {
      type: getValueTypeFromKey(key),
      context,
    });
    if (!formattedValue) {
      continue;
    }
    lines.push(`• **${formatKeyName(key)}:** ${formattedValue}`);
    if (lines.length >= 8) {
      break;
    }
    if (lines.join('\n').length > 900) {
      break;
    }
  }

  return lines.length ? truncate(lines.join('\n'), 1000) : null;
}

function formatValue(value, options = {}) {
  const { depth = 0, type, context } = options;
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    if (type === 'datetime') {
      const parsed = parseDateInput(value);
      if (parsed) {
        return formatTimestampWithRelative(parsed);
      }
    }
    if (type === 'role' && isSnowflake(value)) {
      return formatRole(value);
    }
    if (type === 'user' && isSnowflake(value)) {
      return formatUserInline(value, context);
    }
    if (type === 'channel' && isSnowflake(value)) {
      return formatChannel(value);
    }
    const sanitized = value.trim();
    const result = sanitized.length ? sanitized : value;
    return truncate(result, depth === 0 ? 420 : 180);
  }

  if (typeof value === 'number') {
    return value.toLocaleString('hu-HU');
  }

  if (typeof value === 'boolean') {
    return value ? 'igen' : 'nem';
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return null;
    }
    const preview = value
      .map((entry) => formatValue(entry, {
        depth: depth + 1,
        type,
        context,
      }))
      .filter(Boolean)
      .slice(0, 5)
      .join(', ');
    const suffix = value.length > 5 ? ` +${value.length - 5} további` : '';
    return truncate(preview + suffix, depth === 0 ? 420 : 180);
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return null;
    }
    const preview = entries
      .map(([key, val]) => {
        const childType = getValueTypeFromKey(key) ?? type;
        const formatted = formatValue(val, {
          depth: depth + 1,
          type: childType,
          context,
        });
        return `${formatKeyName(key)}: ${formatted ?? '-'}`;
      })
      .filter(Boolean)
      .slice(0, 5)
      .join(', ');
    const suffix = entries.length > 5 ? ` +${entries.length - 5} további` : '';
    return truncate(preview + suffix, depth === 0 ? 420 : 180);
  }

  return truncate(String(value), depth === 0 ? 420 : 180);
}

function formatKeyName(key) {
  if (!key) {
    return '';
  }
  if (Object.prototype.hasOwnProperty.call(KEY_LABELS, key)) {
    return KEY_LABELS[key];
  }
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .replace(/^\w/, (char) => char.toUpperCase());
}

function toTitleCase(input) {
  if (!input) {
    return 'Esemény';
  }
  return input
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function truncate(input, maxLength = 1000) {
  if (!input) {
    return null;
  }
  const text = String(input);
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

function resolveUserInfo(id, context = {}) {
  if (!id) {
    return {
      mentionable: false,
      displayName: null,
      avatarUrl: null,
    };
  }

  if (context.userInfoCache?.has(id)) {
    return context.userInfoCache.get(id);
  }

  const result = {
    mentionable: false,
    displayName: null,
    avatarUrl: null,
  };

  const guild = context.guildId && context.client
    ? context.client.guilds.cache.get(context.guildId)
    : null;
  const member = guild?.members?.cache?.get?.(id);
  const user = member?.user ?? context.client?.users?.cache?.get?.(id);
  if (member) {
    result.mentionable = true;
  }
  if (member?.nickname) {
    result.displayName = member.nickname;
  }
  if (!result.displayName && user) {
    result.displayName = user.globalName ?? user.username ?? user.tag ?? null;
  }
  if (!result.displayName && member) {
    result.displayName = member.displayName ?? null;
  }
  if (user?.displayAvatarURL) {
    result.avatarUrl = user.displayAvatarURL({ size: 256 });
  } else if (member?.displayAvatarURL) {
    result.avatarUrl = member.displayAvatarURL({ size: 256 });
  }

  if (!result.displayName && context.metadata) {
    result.displayName = extractNameFromMetadata(context.metadata);
  }

  if (context.userInfoCache) {
    context.userInfoCache.set(id, result);
  }
  return result;
}

function extractNameFromMetadata(metadata, depth = 0) {
  if (!metadata || typeof metadata !== 'object' || depth > 2) {
    return null;
  }

  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === 'string' && /(tag|name|user)/i.test(key)) {
      return value;
    }
    if (typeof value === 'object') {
      const nested = extractNameFromMetadata(value, depth + 1);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

function getValueTypeFromKey(key) {
  if (!key) {
    return null;
  }
  if (/(At|Until|Expiry|expires|created|joined)/i.test(key)) {
    return 'datetime';
  }
  if (/role/i.test(key)) {
    return 'role';
  }
  if (/channel/i.test(key)) {
    return 'channel';
  }
  if (/user|member|target|executor/i.test(key)) {
    return 'user';
  }
  if (/message/i.test(key)) {
    return 'message';
  }
  return null;
}

function isSnowflake(value) {
  return typeof value === 'string' && /^\d{17,20}$/.test(value.trim());
}

