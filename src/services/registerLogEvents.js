const {
  AuditLogEvent,
  ChannelType,
  Events,
  PermissionFlagsBits,
  PermissionsBitField,
} = require('discord.js');
const { isLevelRoleId } = require('./levelRoles');
const registerMemberLogEvents = require('./memberLogEvents');

const MAX_AUDIT_AGE_MS = 15_000;
const AUDIT_FETCH_COOLDOWN_MS = Number.isFinite(Number.parseInt(process.env.AUDIT_LOG_FETCH_COOLDOWN_MS ?? '2000', 10))
  ? Math.max(500, Number.parseInt(process.env.AUDIT_LOG_FETCH_COOLDOWN_MS ?? '2000', 10))
  : 2000;
const MESSAGE_EDIT_DEDUP_WINDOW_MS = 4000;
const AUDIT_SETTLE_MS = 1200;
const ONBOARDING_GRACE_MS = 2 * 60 * 1000;
const memberRoleState = new Map();
const auditFetchCache = new Map(); // key -> { fetchedAt, entries, pending }
const recentMessageEditFingerprints = new Map();

function registerLogEvents(client, logManager, options = {}) {
  if (!client || !logManager) {
    return;
  }

  const targetGuildId = options.guildId ?? null;
  // Üzenet-pillanatképek (a gyorsítótárban nem lévő üzenet szerkesztéséhez / törléséhez) és a napló csatorna törlésének jelzése.
  const snapshots = options.messageSnapshots ?? null;
  const onLogChannelDeleted = typeof options.onLogChannelDeleted === 'function' ? options.onLogChannelDeleted : null;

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

  const isLobbyChannelId = (channelId) => Boolean(
    channelId
      && client.tempVoiceManager
      && typeof client.tempVoiceManager.isLobbyChannelId === 'function'
      && client.tempVoiceManager.isLobbyChannelId(channelId),
  );

  // Ideiglenes szoba (a lobby nem): ezek hamar törlődnek, ezért a kártya a csatorna nevét írja, nem megemlítést.
  const isTempRoomId = (channelId) => isTempVoiceRelatedChannelId(channelId) && !isLobbyChannelId(channelId);

  const send = (category, action, payload) => {
    logManager.log(category, action, payload).catch((error) => {
      console.error(`Log (${action}) hiba: ${error.message}`);
    });
  };

  // A Discord az audit-bejegyzést a gateway-esemény után kicsivel rögzíti, ezért várunk egy keveset.
  const settledAuditEntry = async (guild, action, targetId) => {
    const since = Date.now();
    await sleep(AUDIT_SETTLE_MS);
    return resolveAuditLogEntry(guild, action, targetId, { since });
  };

  const isBot = (userId) => Boolean(userId) && userId === client.user?.id;

  // A bot saját, rendszeresen ismétlődő csatornaműveletei (ideiglenes hangszoba, ticket, csapatkereső szoba): ezekből naponta
  // sok van, a naplóba nem kerülnek. A bot minden más csatornaműveletét (pl. egy kiszivárgott token használatát) naplózzuk.
  const isRoutineBotChannel = (channel, auditEntry) => {
    if (shouldSuppressTempVoiceChannelLog(channel, auditEntry)) return true;
    if (/^Csapattárs-kereső/i.test(String(auditEntry?.reason ?? ''))) return true;
    const name = String(channel?.name ?? '');
    if (name.startsWith('Csapat · ')) return true;
    const ticketCategoryId = client.ticketManager?.categoryId ?? null;
    if (ticketCategoryId && channel?.parentId === ticketCategoryId) return true;
    return /┃\d{4}/.test(name);
  };

  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    // A gyorsítótárban nem lévő (pl. újraindítás előtt írt) üzenet „régi” tartalmát a Discord nem adja vissza: azt a pillanatkép adja.
    const snapshot = oldMessage.partial && snapshots ? await snapshots.get(newMessage.id ?? oldMessage.id) : null;
    const resolvedNew = newMessage.partial
      ? await newMessage.fetch().catch(() => newMessage)
      : newMessage;
    const resolvedOld = oldMessage.partial
      ? await oldMessage.fetch().catch(() => oldMessage)
      : oldMessage;

    const guild = resolvedNew.guild ?? resolvedOld.guild;
    if (!shouldHandleGuild(guild) || resolvedNew.author?.bot || resolvedNew.webhookId) {
      return;
    }

    const oldContent = snapshot ? snapshot.content : (resolvedOld.content ?? null);
    const newContent = resolvedNew.content ?? null;
    const oldAttachments = snapshot ? snapshot.attachments : serializeAttachments(resolvedOld.attachments);
    const newAttachments = serializeAttachments(resolvedNew.attachments);
    const attachmentsChanged = oldAttachments.length !== newAttachments.length;
    if (!attachmentsChanged && oldContent === newContent) {
      return;
    }

    if (shouldSuppressDuplicateMessageEdit(resolvedOld, resolvedNew, oldContent, newContent)) {
      return;
    }
    snapshots?.record(resolvedNew);

    logManager.log('messages', 'message_edit', {
      guildId: guild.id,
      channelId: resolvedNew.channelId,
      messageId: resolvedNew.id,
      userId: resolvedNew.author?.id,
      metadata: {
        ...identityOf(resolvedNew.member, resolvedNew.author),
        oldContent,
        newContent,
        oldAttachments,
        newAttachments,
      },
    }).catch((error) => {
      console.error(`Log (message_edit) hiba: ${error.message}`);
    });
  });

  client.on(Events.MessageDelete, async (message) => {
    if (!shouldHandleGuild(message.guild)) {
      return;
    }
    // A bot által törölt üzenetnél (szűrők) a kártya a törlés okát is mutatja; a /törlés összesítőt ír.
    const botDeletion = logManager.takeBotDeletion(message.id);
    if (botDeletion?.silent || message.author?.bot || message.webhookId) {
      snapshots?.remove(message.id);
      return;
    }
    let content = message.content ?? null;
    let attachments = serializeAttachments(message.attachments);
    let author = message.author ?? null;
    let member = message.member ?? null;
    let createdTimestamp = message.createdTimestamp ?? null;
    // A bot által nem látott (gyorsítótárban nem lévő) üzenetnél a szerzőt és a szöveget a pillanatkép adja, ha van.
    if (!author && snapshots) {
      const snapshot = await snapshots.get(message.id);
      if (snapshot) {
        author = client.users.cache.get(snapshot.authorId) ?? await client.users.fetch(snapshot.authorId).catch(() => null);
        member = message.guild?.members?.cache?.get(snapshot.authorId) ?? null;
        content = snapshot.content;
        attachments = snapshot.attachments;
        createdTimestamp = snapshot.createdAt;
        if (!author) author = { id: snapshot.authorId };
      }
    }
    snapshots?.remove(message.id);
    // Régi, a bot által nem látott üzenet: se szerző, se tartalom - nincs mit naplózni.
    if (!author || (!content && attachments.length === 0 && !botDeletion)) {
      return;
    }

    send('messages', 'message_delete', {
      guildId: message.guildId,
      channelId: message.channelId,
      messageId: message.id,
      userId: author.id,
      metadata: {
        ...identityOf(member, author),
        content,
        attachments,
        createdAt: createdTimestamp ? new Date(createdTimestamp).toISOString() : null,
        botReason: botDeletion?.reason ?? null,
      },
    });
  });

  client.on(Events.MessageBulkDelete, async (messages, channel) => {
    const guild = channel?.guild ?? messages.first()?.guild ?? null;
    if (!shouldHandleGuild(guild)) {
      return;
    }
    const noted = [...messages.keys()].map((id) => logManager.takeBotDeletion(id));
    if (noted.some((value) => value?.silent)) {
      return;
    }

    const audit = await settledAuditEntry(guild, AuditLogEvent.MessageBulkDelete, channel?.id);
    const attributed = logManager.attributeExecutor(audit?.executorId, null);
    send('messages', 'message_bulk_delete', {
      guildId: guild.id,
      channelId: channel?.id ?? messages.first()?.channelId ?? null,
      count: messages.size,
      executorId: attributed.executorId ?? undefined,
      metadata: { automated: attributed.automated },
    });
  });

  client.on(Events.GuildMemberAdd, (member) => {
    if (!shouldHandleGuild(member.guild) || member.user?.bot) {
      return;
    }
    memberRoleState.set(`${member.guild.id}:${member.id}`, getRoleIdSet(member) ?? new Set());
  });

  client.on(Events.GuildMemberRemove, (member) => {
    if (!shouldHandleGuild(member.guild)) {
      return;
    }
    memberRoleState.delete(`${member.guild.id}:${member.id}`);
  });

  // Be- és kilépési napló (külön modul, saját kártyával). Az index.js tag-eseménykezelői előtt kell
  // feliratkoznia: a kilépő tag meghívó-forrását az invite tracker ott törli.
  registerMemberLogEvents(client, logManager, {
    shouldHandleGuild,
    resolveAuditLogEntry,
  });

  // A kitiltást a memberLogEvents naplózza (tagnál a távozási kártyán, nem tagnál külön kártyán).

  client.on(Events.GuildBanRemove, async (ban) => {
    if (!shouldHandleGuild(ban.guild)) {
      return;
    }

    const audit = await settledAuditEntry(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    const attributed = logManager.attributeExecutor(audit?.executorId, ban.user.id);
    send('moderation', 'member_unban', {
      guildId: ban.guild.id,
      userId: ban.user.id,
      executorId: attributed.executorId ?? undefined,
      reason: audit?.reason ?? undefined,
      metadata: {
        tag: ban.user.globalName ?? ban.user.username ?? null,
        username: ban.user.username ?? null,
        avatarUrl: ban.user.displayAvatarURL?.({ size: 128 }) ?? null,
        automated: attributed.automated,
      },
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
    // Az automatikus SZINT-rangok (levelRoles.js) és a Discord által kezelt rangok (booster, integrációk)
    // változása nem kerül a naplóba.
    const loggable = (roleId) => !isLevelRoleId(guild, roleId) && !guild.roles.cache.get(roleId)?.managed;
    const addedRoles = roleDiff.added.filter(loggable);
    const removedRoles = roleDiff.removed.filter(loggable);
    const timeoutChange = diffTimeout(oldMember, newMember);

    if (addedRoles.length > 0 || removedRoles.length > 0) {
      // Csak a kézi rangváltozás fontos: a bot saját kiosztásai (rangválasztó, belépéskori rangok, jutalmak),
      // a tag saját választása és a belépéskori Discord-onboarding kimarad.
      const audit = await settledAuditEntry(guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
      const executorId = audit?.executorId ?? null;
      const moderatorId = isBot(executorId) ? logManager.peekModeratorAction(newMember.id) : null;
      const recentlyJoined = Date.now() - (newMember.joinedTimestamp ?? 0) < ONBOARDING_GRACE_MS;
      const skip = (isBot(executorId) && !moderatorId)
        || executorId === newMember.id
        || (!executorId && recentlyJoined);
      if (!skip) {
        const base = {
          guildId: guild.id,
          userId: newMember.id,
          executorId: (moderatorId ?? executorId) ?? undefined,
          reason: audit?.reason ?? undefined,
        };
        const identity = identityOf(newMember);
        if (addedRoles.length > 0) send('roles', 'member_roles_granted', { ...base, metadata: { ...identity, addedRoles } });
        if (removedRoles.length > 0) send('roles', 'member_roles_removed', { ...base, metadata: { ...identity, removedRoles } });
      }
    }

    if (timeoutChange) {
      const audit = await settledAuditEntry(guild, AuditLogEvent.MemberUpdate, newMember.id);
      // A figyelmeztetés automatikus timeoutja a figyelmeztetés kártyáján már szerepel.
      if (/^Automatikus timeout \(\d+ aktív warn\)/.test(audit?.reason ?? '')) {
        return;
      }
      const attributed = logManager.attributeExecutor(audit?.executorId, newMember.id);
      send('moderation', timeoutChange.active ? 'member_timeout_add' : 'member_timeout_remove', {
        guildId: guild.id,
        userId: newMember.id,
        executorId: attributed.executorId ?? undefined,
        reason: audit?.reason ?? undefined,
        metadata: { ...identityOf(newMember), ...timeoutChange, automated: attributed.automated },
      });
    }
  });

  client.on(Events.GuildRoleCreate, async (role) => {
    if (!shouldHandleGuild(role.guild)) {
      return;
    }

    const auditEntry = await settledAuditEntry(role.guild, AuditLogEvent.RoleCreate, role.id);
    send('roles', 'role_create', {
      guildId: role.guild.id,
      roleId: role.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeRole(role),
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
    const auditEntry = await settledAuditEntry(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);

    // A csapatkereső ping-zárát a bot maga tartja karban (lfgRoleLock.js): az 50+ azonos módosítás csak zaj lenne a naplóban
    // (a Discord saját naplójában természetesen megvan).
    if (isBot(auditEntry?.executorId) && Object.keys(diff).join() === 'mentionable') {
      return;
    }

    send(category, action, {
      guildId: newRole.guild.id,
      roleId: newRole.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: diff,
    });
  });

  client.on(Events.GuildRoleDelete, async (role) => {
    if (!shouldHandleGuild(role.guild)) {
      return;
    }

    const auditEntry = await settledAuditEntry(role.guild, AuditLogEvent.RoleDelete, role.id);
    send('roles', 'role_delete', {
      guildId: role.guild.id,
      roleId: role.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeRole(role),
    });
  });

  // A bot rendszeres csatornaműveletei (ticketcsatornák, ideiglenes szobák, csapatkereső szobák) nem kerülnek a naplóba, minden más
  // botművelet igen (lásd isRoutineBotChannel).
  client.on(Events.ChannelCreate, async (channel) => {
    if (!shouldHandleChannel(channel, targetGuildId)) {
      return;
    }
    const auditEntry = await settledAuditEntry(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    if (shouldSuppressTempVoiceChannelLog(channel, auditEntry) || (isBot(auditEntry?.executorId) && isRoutineBotChannel(channel, auditEntry))) {
      return;
    }

    send('channels', 'channel_create', {
      guildId: channel.guild?.id ?? null,
      channelId: channel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeChannel(channel),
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
    // A jogosultság-változás külön audit típus; a módosító ott van, ha a csatorna adatai nem változtak.
    const since = Date.now();
    await sleep(AUDIT_SETTLE_MS);
    const lookup = (type) => resolveAuditLogEntry(newChannel.guild, type, newChannel.id, { since });
    const auditEntry = await lookup(AuditLogEvent.ChannelUpdate)
      ?? (permissionDiffs.length > 0
        ? await lookup(AuditLogEvent.ChannelOverwriteUpdate)
          ?? await lookup(AuditLogEvent.ChannelOverwriteCreate)
          ?? await lookup(AuditLogEvent.ChannelOverwriteDelete)
        : null);

    if (shouldSuppressTempVoiceChannelLog(newChannel, auditEntry) || (isBot(auditEntry?.executorId) && isRoutineBotChannel(newChannel, auditEntry))) {
      return;
    }

    send(category, action, {
      guildId: newChannel.guild?.id ?? null,
      channelId: newChannel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: {
        changes: diff,
        permissionOverwrites: permissionDiffs.slice(0, 10),
      },
    });
  });

  client.on(Events.ChannelDelete, async (channel) => {
    if (!shouldHandleChannel(channel, targetGuildId)) {
      return;
    }

    const auditEntry = await settledAuditEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    // Ha a napló valamelyik csatornáját törölték, a naplózás megszűnik: erről külön, más helyen is értesítünk.
    if (onLogChannelDeleted && logManager.isLogChannelId?.(channel.id)) {
      Promise.resolve(onLogChannelDeleted({ channel, guild: channel.guild, executorId: auditEntry?.executorId ?? null, reason: auditEntry?.reason ?? null }))
        .catch((error) => console.error(`Napló-csatorna törlésének jelzése sikertelen: ${error.message}`));
    }
    if (shouldSuppressTempVoiceChannelLog(channel, auditEntry) || (isBot(auditEntry?.executorId) && isRoutineBotChannel(channel, auditEntry))) {
      return;
    }

    send('channels', 'channel_delete', {
      guildId: channel.guild?.id ?? null,
      channelId: channel.id,
      executorId: auditEntry?.executorId ?? undefined,
      reason: auditEntry?.reason ?? undefined,
      metadata: serializeChannel(channel),
    });
  });

  // Szerveres némítás/süketítés: csak csatlakozott állapotban, valódi (true/false) változásnál. Belépéskor a
  // korábbi állapot ismeretlen (null), ezt régen "feloldásnak" naplózta (napi ~240 téves bejegyzés).
  const logVoiceModeration = async (member, guild, action, active, channelId) => {
    const audit = await settledAuditEntry(guild, AuditLogEvent.MemberUpdate, member.id);
    const attributed = logManager.attributeExecutor(audit?.executorId, member.id);
    send('moderation', action, {
      guildId: guild.id,
      userId: member.id,
      executorId: attributed.executorId ?? undefined,
      metadata: {
        ...identityOf(member),
        [action === 'voice_server_mute' ? 'muted' : 'deaf']: active,
        channelId,
        automated: attributed.automated,
      },
    });
  };

  const NO_VOICE_CHANNEL = Object.freeze({ id: null, name: null, temp: false, closedWithRoom: false });
  const lobbyOrigins = new Map(); // guildId:userId -> { id, name, temp, at }: a csatorna, ahonnan a lobbyba léptek
  const LOBBY_ORIGIN_TTL_MS = 60 * 60 * 1000;

  const pruneLobbyOrigins = () => {
    const now = Date.now();
    for (const [key, value] of lobbyOrigins) {
      if (now - value.at > LOBBY_ORIGIN_TTL_MS) lobbyOrigins.delete(key);
    }
  };

  const humanCount = (channel) => {
    const members = channel?.members;
    if (!members || typeof members.values !== 'function') {
      return null;
    }
    let count = 0;
    for (const channelMember of members.values()) {
      if (!channelMember?.user?.bot) count += 1;
    }
    return count;
  };

  // Új vagy újrahasznosított (addig üres) ideiglenes szobába a lobbyból a bot teszi a tagot, és a szoba megnyitásáról
  // külön kártya készül: az már mutatja a belépést, egy "Belépett" kártya duplikálná. A tag ilyenkor egyedül van a szobában.
  const arrivalCoveredByRoomCard = (state) => Boolean(
    client.tempVoiceManager?.logsRoomEvents !== false
      && state?.channelId
      && isTempRoomId(state.channelId)
      && humanCount(state.channel) === 1,
  );

  // A szoba tulajdonosa kilép utolsóként: a szoba üresen törlődik, és a bezárás kártyája (tulajdonossal, nyitvatartással)
  // már mutatja a kilépést, egy "Kilépett" kártya duplikálná.
  const departureCoveredByRoomCard = (state, member) => Boolean(
    client.tempVoiceManager?.logsRoomEvents !== false
      && state?.channelId
      && isTempRoomId(state.channelId)
      && humanCount(state.channel) === 0
      && typeof client.tempVoiceManager.getRoomOwnerId === 'function'
      && client.tempVoiceManager.getRoomOwnerId(state.channelId) === member?.id,
  );

  const voiceEndpoint = (state, member = null) => (state?.channelId
    ? {
      id: state.channelId,
      name: state.channel?.name ?? null,
      temp: isTempRoomId(state.channelId),
      closedWithRoom: member ? departureCoveredByRoomCard(state, member) : false,
    }
    : NO_VOICE_CHANNEL);

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guild = newState.guild ?? oldState.guild;
    if (!shouldHandleGuild(guild)) {
      return;
    }

    const member = newState.member ?? oldState.member;
    if (!member || member.user?.bot) {
      return;
    }

    const identity = identityOf(member);
    const from = voiceEndpoint(oldState, member);
    const to = voiceEndpoint(newState);
    // A lobby csak átmenet (a bot a belépőt rögtön a saját szobájába teszi), ezért nincs róla külön kártya: a tag
    // lobby előtti csatornáját megjegyezzük, és a lobbyból kilépést onnan számítjuk (így a "Csapat 2 → Csapat 5"
    // váltás és a lobbyból való lecsatlakozás is a valódi csatornát mutatja).
    let origin = from;
    let target = to;
    if (from.id !== to.id) {
      const key = `${guild.id}:${member.id}`;
      if (isLobbyChannelId(to.id)) {
        if (!isLobbyChannelId(from.id)) {
          pruneLobbyOrigins();
          lobbyOrigins.set(key, { ...from, at: Date.now() });
        }
        target = null;
      } else if (isLobbyChannelId(from.id)) {
        origin = lobbyOrigins.get(key) ?? NO_VOICE_CHANNEL;
        lobbyOrigins.delete(key);
        if (arrivalCoveredByRoomCard(newState)) {
          // Csak a korábbi csatornából való kilépés marad (ha volt); ugyanabba a szobába visszatérésről nincs kártya.
          target = origin.id && origin.id !== to.id ? NO_VOICE_CHANNEL : null;
        }
      }
    }

    if (target && origin.id !== target.id) {
      if (!origin.id) {
        send('voice', 'voice_join', {
          guildId: guild.id,
          userId: member.id,
          channelId: target.id,
          metadata: { ...identity, channelName: target.name, temp: target.temp },
        });
      } else if (!target.id) {
        if (!origin.closedWithRoom) {
          send('voice', 'voice_leave', {
            guildId: guild.id,
            userId: member.id,
            channelId: origin.id,
            metadata: { ...identity, channelName: origin.name, temp: origin.temp },
          });
        }
      } else {
        send('voice', 'voice_move', {
          guildId: guild.id,
          userId: member.id,
          channelId: target.id,
          metadata: {
            ...identity,
            fromChannelId: origin.id,
            toChannelId: target.id,
            fromChannelName: origin.name,
            toChannelName: target.name,
            fromTemp: origin.temp,
            toTemp: target.temp,
          },
        });
      }
    }

    const stayedConnected = Boolean(oldState.channelId && newState.channelId);
    const changed = (before, after) => typeof before === 'boolean' && typeof after === 'boolean' && before !== after;
    if (stayedConnected && changed(oldState.serverMute, newState.serverMute)) {
      logVoiceModeration(member, guild, 'voice_server_mute', newState.serverMute, newState.channelId).catch(() => {});
    }
    if (stayedConnected && changed(oldState.serverDeaf, newState.serverDeaf)) {
      logVoiceModeration(member, guild, 'voice_server_deaf', newState.serverDeaf, newState.channelId).catch(() => {});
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

async function resolveAuditLogEntry(guild, action, targetId, { since = 0 } = {}) {
  if (!guild || !guild.members?.me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) {
    return null;
  }

  try {
    const entries = await fetchAuditEntriesCached(guild, action, since);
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

// Rövid ideig gyorsítótárazott audit-lekérés. A minStartedAt-nál korábban indított lekérés eredménye nem
// használható: az abban az időpontban történt esemény bejegyzése még nem lehet benne (pl. két tag egymás után
// pár másodpercen belül kap rangot).
async function fetchAuditEntriesCached(guild, action, minStartedAt = 0) {
  const key = `${guild.id}:${action}`;
  const now = Date.now();
  const state = auditFetchCache.get(key);

  if (state?.pending && state.startedAt >= minStartedAt) {
    return state.pending;
  }

  if (state?.entries && !state.pending && now - state.startedAt < AUDIT_FETCH_COOLDOWN_MS && state.startedAt >= minStartedAt) {
    return state.entries;
  }

  const startedAt = now;
  const pending = guild.fetchAuditLogs({ limit: 10, type: action })
    .then((logs) => [...logs.entries.values()])
    .catch((error) => {
      console.error(`Audit log lekérés sikertelen (${action}): ${error.message}`);
      return state?.entries ?? [];
    })
    .then((entries) => {
      if (auditFetchCache.get(key)?.pending === pending) {
        auditFetchCache.set(key, { startedAt, entries, pending: null });
      }
      return entries;
    });

  auditFetchCache.set(key, {
    startedAt,
    entries: state?.entries ?? [],
    pending,
  });

  return pending;
}

module.exports = registerLogEvents;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Név és avatar az esemény pillanatában: a kártya akkor is helyes, ha a tag azóta kilépett vagy nincs gyorsítótárban.
function identityOf(member, user = member?.user) {
  if (!member && !user) {
    return {};
  }
  return {
    userTag: member?.displayName ?? user?.globalName ?? user?.username ?? null,
    username: user?.username ?? null,
    avatarUrl: member?.displayAvatarURL?.({ size: 128 }) ?? user?.displayAvatarURL?.({ size: 128 }) ?? null,
  };
}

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
