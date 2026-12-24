const { ChannelType, PermissionsBitField, escapeMarkdown } = require('discord.js');
const {
  formatNumber,
  formatSpan,
  line,
  plainText,
  quote,
  renderCard,
  stamp,
  toCount,
  toDate,
  userLink,
} = require('./logCardKit');
const { MEMBER_CARD_ACTIONS, buildMemberLogMessage } = require('./memberLogCard');

// Az összes naplóbejegyzés kártyája (a be-/kilépésé a memberLogCard.js-ben). Ugyanaz a felépítés mindenhol:
// cím, akiről szól (avatarral), részletek, majd jelzések. Ami nem fontos, az ide el sem jut (registerLogEvents).

const COLORS = {
  messageEdit: 0x38bdf8,
  messageDelete: 0x3b82f6,
  roleGrant: 0xf59e0b,
  roleRemove: 0xd97706,
  sanction: 0xf43f5e,
  lifted: 0x14b8a6,
  warn: 0xfacc15,
  voice: 0xa855f7,
  server: 0x6366f1,
  general: 0x94a3b8,
};

const PERMISSION_LABELS = {
  Administrator: 'Adminisztrátor',
  ViewChannel: 'Csatorna megtekintése',
  SendMessages: 'Üzenetküldés',
  SendMessagesInThreads: 'Üzenet szálban',
  CreatePublicThreads: 'Nyilvános szál létrehozása',
  CreatePrivateThreads: 'Privát szál létrehozása',
  EmbedLinks: 'Linkek beágyazása',
  AttachFiles: 'Fájlcsatolás',
  AddReactions: 'Reakciók',
  UseExternalEmojis: 'Külső emojik',
  UseExternalStickers: 'Külső matricák',
  MentionEveryone: '@everyone említés',
  ManageMessages: 'Üzenetek kezelése',
  ManageThreads: 'Szálak kezelése',
  ReadMessageHistory: 'Előzmények olvasása',
  SendTTSMessages: 'Felolvasott üzenet',
  UseApplicationCommands: 'Alkalmazásparancsok',
  SendVoiceMessages: 'Hangüzenet',
  SendPolls: 'Szavazás',
  Connect: 'Csatlakozás',
  Speak: 'Beszéd',
  Stream: 'Videó / képernyőmegosztás',
  UseVAD: 'Hangaktiválás',
  PrioritySpeaker: 'Elsőbbségi beszélő',
  MuteMembers: 'Tagok némítása',
  DeafenMembers: 'Tagok süketítése',
  MoveMembers: 'Tagok áthelyezése',
  UseSoundboard: 'Hangtábla',
  UseExternalSounds: 'Külső hangok',
  UseEmbeddedActivities: 'Tevékenységek',
  ManageChannels: 'Csatornák kezelése',
  ManageRoles: 'Rangok kezelése',
  ManageWebhooks: 'Webhookok kezelése',
  ManageGuild: 'Szerver kezelése',
  ManageGuildExpressions: 'Emojik és matricák kezelése',
  ManageEvents: 'Események kezelése',
  KickMembers: 'Kirúgás',
  BanMembers: 'Kitiltás',
  ModerateMembers: 'Timeout adása',
  ViewAuditLog: 'Napló megtekintése',
  ViewGuildInsights: 'Statisztikák',
  ChangeNickname: 'Saját becenév',
  ManageNicknames: 'Becenevek kezelése',
  CreateInstantInvite: 'Meghívó létrehozása',
  RequestToSpeak: 'Szólási kérelem',
};

// Új rangnál csak ezek a jogok érdekesek (a többi alapjog).
const SENSITIVE_PERMISSIONS = [
  'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers',
  'ModerateMembers', 'ManageMessages', 'MentionEveryone', 'ManageNicknames', 'ViewAuditLog', 'MoveMembers', 'MuteMembers',
];

const CHANNEL_TYPE_LABELS = {
  [ChannelType.GuildText]: 'szöveges',
  [ChannelType.GuildVoice]: 'hang',
  [ChannelType.GuildCategory]: 'kategória',
  [ChannelType.GuildAnnouncement]: 'bejelentés',
  [ChannelType.GuildStageVoice]: 'színpad',
  [ChannelType.GuildForum]: 'fórum',
  [ChannelType.GuildMedia]: 'média',
};

const ADMIN_SUBCOMMAND_TITLES = {
  warn: '⚠️ Figyelmeztetés',
  'warn-torles': '♻️ Figyelmeztetés törölve',
  jegyzet: '📝 Adminisztrátori jegyzet',
  kredit: '💰 Kredit módosítva',
  'xp hozzaadas': '✨ XP hozzáadva',
  'xp elvetel': '➖ XP elvéve',
  'xp nullazas': '🔄 XP nullázva',
  'felfuggesztes-felold': '🔓 Felfüggesztés feloldva',
};

const XP_TYPE_LABELS = { text: 'chat', voice: 'hang', all: 'minden' };

function changeText(before, after) {
  const from = toCount(before);
  const to = toCount(after);
  return from === to ? formatNumber(to) : `${formatNumber(from)} → ${formatNumber(to)}`;
}

function permissionLabel(flag) {
  return PERMISSION_LABELS[flag] ?? flag;
}

function lookupUser(id, context) {
  if (!id) return null;
  const guild = context.client?.guilds?.cache?.get(context.guildId ?? '');
  const member = guild?.members?.cache?.get(id) ?? null;
  const user = member?.user ?? context.client?.users?.cache?.get(id) ?? null;
  return { member, user };
}

function subjectFor(id, context, metadata = {}) {
  if (!id) return null;
  const { member, user } = lookupUser(id, context);
  return {
    id,
    name: member?.nickname ?? user?.globalName ?? user?.username ?? metadata.userTag ?? metadata.tag ?? null,
    username: user?.username ?? metadata.username ?? null,
    avatarUrl: member?.displayAvatarURL?.({ size: 128 }) ?? user?.displayAvatarURL?.({ size: 128 }) ?? metadata.avatarUrl ?? null,
  };
}

function nameOf(id, context, fallback = null) {
  const { member, user } = lookupUser(id, context) ?? {};
  return member?.displayName ?? user?.globalName ?? user?.username ?? fallback;
}

function describeExecutor(entry, context) {
  const meta = entry.metadata ?? {};
  if (meta.automated) return '🤖 automatikus (bot)';
  if (!entry.executorId) return null;
  if (entry.executorId === context.client?.user?.id) return '🤖 automatikus (bot)';
  return userLink(entry.executorId, nameOf(entry.executorId, context, meta.executorName));
}

function channelLabel(id, name) {
  if (id) return `<#${id}>`;
  return name ? `**#${escapeMarkdown(name)}**` : null;
}

function roleLabel(id, context, name = null) {
  if (!id) return name ? `**${escapeMarkdown(name)}**` : null;
  if (id === context.guildId) return '@everyone';
  const guild = context.client?.guilds?.cache?.get(context.guildId ?? '');
  if (guild?.roles?.cache?.has?.(id) || !name) return `<@&${id}>`;
  return `**${escapeMarkdown(name)}**`;
}

function hexColor(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 'nincs';
  return `#${number.toString(16).padStart(6, '0')}`;
}

function yesNo(value) {
  return value ? 'igen' : 'nem';
}

function attachmentNames(attachments) {
  if (!Array.isArray(attachments) || !attachments.length) return null;
  const names = attachments.slice(0, 5).map((file) => escapeMarkdown(String(file?.name ?? 'fájl')));
  return attachments.length > 5 ? `${names.join(', ')} +${attachments.length - 5}` : names.join(', ');
}

function defang(text) {
  return String(text ?? '').replace(/\bhttps?:\/\/([^\s/]+)/gi, (match, host) => `hxxp://${host.replace(/\./g, '[.]')}`);
}

function jumpLink(guildId, channelId, messageId) {
  return guildId && channelId && messageId
    ? `[ugrás az üzenethez](https://discord.com/channels/${guildId}/${channelId}/${messageId})`
    : null;
}

function toBigInt(value) {
  try {
    return BigInt(value ?? 0);
  } catch {
    return 0n;
  }
}

// Egy csatorna-felülírás változása jogonként: ✅ engedélyezve, ❌ tiltva, ➖ alapértelmezettre állítva.
function describeOverwriteChange(overwrite, context) {
  const isRole = overwrite.type === 0 || overwrite.type === 'role';
  const target = isRole ? roleLabel(overwrite.id, context) : userLink(overwrite.id, nameOf(overwrite.id, context));
  if (!overwrite.before && overwrite.after === null) {
    return null;
  }
  if (!overwrite.after) {
    return `• ${target}: egyedi szabály törölve`;
  }
  const beforeAllow = toBigInt(overwrite.before?.allow);
  const beforeDeny = toBigInt(overwrite.before?.deny);
  const afterAllow = toBigInt(overwrite.after?.allow);
  const afterDeny = toBigInt(overwrite.after?.deny);
  const changes = [];
  for (const [flag, bit] of Object.entries(PermissionsBitField.Flags)) {
    const before = (beforeAllow & bit) ? 'allow' : ((beforeDeny & bit) ? 'deny' : 'neutral');
    const after = (afterAllow & bit) ? 'allow' : ((afterDeny & bit) ? 'deny' : 'neutral');
    if (before === after) continue;
    const icon = after === 'allow' ? '✅' : (after === 'deny' ? '❌' : '➖');
    changes.push(`${icon} ${permissionLabel(flag)}`);
  }
  const prefix = overwrite.before ? '' : 'új szabály · ';
  if (!changes.length) return overwrite.before ? null : `• ${target}: új szabály (jogok nélkül)`;
  return `• ${target}: ${prefix}${changes.slice(0, 8).join(', ')}${changes.length > 8 ? ` +${changes.length - 8}` : ''}`;
}

function describePermissionList(added = [], removed = []) {
  const parts = [
    ...(Array.isArray(added) ? added : []).map((flag) => `✅ ${permissionLabel(flag)}`),
    ...(Array.isArray(removed) ? removed : []).map((flag) => `❌ ${permissionLabel(flag)}`),
  ];
  if (!parts.length) return null;
  return parts.length > 12 ? `${parts.slice(0, 12).join(', ')} +${parts.length - 12}` : parts.join(', ');
}

function sensitivePermissions(bitfield) {
  const bits = toBigInt(bitfield);
  const names = SENSITIVE_PERMISSIONS.filter((flag) => bits & PermissionsBitField.Flags[flag]);
  return names.length ? names.map(permissionLabel).join(', ') : null;
}

function change(label, before, after) {
  return `• **${label}:** ${before ?? 'nincs'} → ${after ?? 'nincs'}`;
}

function describeChannelChanges(changes = {}, context) {
  const lines = [];
  for (const [key, value] of Object.entries(changes ?? {})) {
    if (!value || typeof value !== 'object') continue;
    switch (key) {
      case 'name':
        lines.push(change('Név', plainText(value.old, 100), plainText(value.new, 100)));
        break;
      case 'parentId':
        lines.push(change('Kategória', channelLabel(value.old), channelLabel(value.new)));
        break;
      case 'topic':
        lines.push(change('Leírás', plainText(value.old, 150), plainText(value.new, 150)));
        break;
      case 'nsfw':
        lines.push(change('Korhatáros', yesNo(value.old), yesNo(value.new)));
        break;
      case 'rateLimitPerUser':
        lines.push(change('Lassítás', value.old ? `${value.old} mp` : 'ki', value.new ? `${value.new} mp` : 'ki'));
        break;
      case 'bitrate':
        lines.push(change('Bitráta', value.old ? `${Math.round(value.old / 1000)} kbps` : null, value.new ? `${Math.round(value.new / 1000)} kbps` : null));
        break;
      case 'userLimit':
        lines.push(change('Létszámkorlát', value.old ? `${value.old} fő` : 'nincs', value.new ? `${value.new} fő` : 'nincs'));
        break;
      default:
        lines.push(change(key, plainText(value.old, 80), plainText(value.new, 80)));
    }
  }
  return lines.length ? lines.join('\n') : null;
}

function describeRoleChanges(diff = {}) {
  const lines = [];
  if (diff.name) lines.push(change('Név', plainText(diff.name.old, 100), plainText(diff.name.new, 100)));
  if (diff.color) lines.push(change('Szín', hexColor(diff.color.old), hexColor(diff.color.new)));
  if (diff.hoist) lines.push(change('Külön listázva', yesNo(diff.hoist.old), yesNo(diff.hoist.new)));
  if (diff.mentionable) lines.push(change('Említhető', yesNo(diff.mentionable.old), yesNo(diff.mentionable.new)));
  const permissions = describePermissionList(diff.permissions?.added, diff.permissions?.removed);
  if (permissions) lines.push(`• **Jogok:** ${permissions}`);
  return lines.length ? lines.join('\n') : null;
}

// --- Kártyák eseményenként ---

function messageCard(entry, context) {
  const meta = entry.metadata ?? {};
  const subject = subjectFor(entry.userId, context, meta);
  const where = channelLabel(entry.channelId);

  if (entry.action === 'message_edit') {
    const before = quote(meta.oldContent, 900) ?? (meta.oldContent === null ? '-# (a korábbi szöveg nem elérhető)' : '-# (üres)');
    const after = quote(meta.newContent, 900) ?? '-# (üres)';
    const oldFiles = attachmentNames(meta.oldAttachments);
    const newFiles = attachmentNames(meta.newAttachments);
    return {
      color: COLORS.messageEdit,
      title: '✏️ Üzenet szerkesztve',
      subject,
      details: [
        line('Csatorna', [where, jumpLink(entry.guildId, entry.channelId, entry.messageId)].filter(Boolean).join(' · ')),
        `**Előtte:**\n${before}`,
        `**Utána:**\n${after}`,
        oldFiles !== newFiles ? line('Mellékletek', `${oldFiles ?? 'nincs'} → ${newFiles ?? 'nincs'}`) : null,
      ],
    };
  }

  if (entry.action === 'message_delete') {
    const sentAt = toDate(meta.createdAt);
    const files = attachmentNames(meta.attachments);
    // A szűrő által törölt üzenet linkje (adathalász, spam) ne legyen kattintható.
    const body = quote(meta.botReason ? defang(meta.content) : meta.content, 1200);
    return {
      color: COLORS.messageDelete,
      title: '🗑️ Üzenet törölve',
      subject,
      details: [
        line('Csatorna', [where, sentAt ? `küldve ${stamp(sentAt, 'R')}` : null].filter(Boolean).join(' · ')),
        meta.botReason ? line('Törölte', `🤖 automatikus – ${plainText(meta.botReason, 200)}`) : null,
        body,
        line('Mellékletek', files),
        !body && !files ? '-# (a tartalom nem elérhető)' : null,
      ],
    };
  }

  if (entry.action === 'message_purge') {
    return {
      color: COLORS.messageDelete,
      title: '🧹 Üzenetek törölve (/törlés)',
      subject: subjectFor(entry.executorId, context, meta),
      details: [
        line('Csatorna', where),
        line('Törölt üzenetek', formatNumber(entry.count ?? meta.count ?? 0)),
      ],
    };
  }

  // message_bulk_delete
  return {
    color: COLORS.messageDelete,
    title: '🧹 Tömeges üzenettörlés',
    subject: null,
    details: [
      line('Csatorna', where),
      line('Törölt üzenetek', formatNumber(entry.count ?? 0)),
      line('Végrehajtó', describeExecutor(entry, context)),
    ],
  };
}

function memberUpdateCard(entry, context) {
  const meta = entry.metadata ?? {};
  const subject = subjectFor(entry.userId ?? entry.targetId, context, meta);
  const executor = describeExecutor(entry, context);
  const reason = plainText(entry.reason);

  switch (entry.action) {
    case 'member_roles_granted':
    case 'member_roles_removed': {
      const granted = entry.action === 'member_roles_granted';
      const roleIds = (granted ? meta.addedRoles : meta.removedRoles) ?? [];
      const plural = roleIds.length > 1;
      return {
        color: granted ? COLORS.roleGrant : COLORS.roleRemove,
        title: granted ? `🎖️ ${plural ? 'Rangok' : 'Rang'} hozzáadva` : `🎖️ ${plural ? 'Rangok' : 'Rang'} elvéve`,
        subject,
        details: [
          line(plural ? 'Rangok' : 'Rang', roleIds.map((id) => roleLabel(id, context)).join(' ')),
          line('Végrehajtó', executor),
        ],
      };
    }
    case 'member_timeout_add': {
      const expiresAt = toDate(meta.expiresAt);
      const eventAt = toDate(entry.timestamp) ?? new Date();
      return {
        color: COLORS.sanction,
        title: '🔇 Némítás (timeout)',
        subject,
        details: [
          expiresAt ? line('Időtartam', `${formatSpan(expiresAt.getTime() - eventAt.getTime() + 30_000)} · lejár ${stamp(expiresAt, 'R')}`) : null,
          line('Végrehajtó', executor),
          line('Indok', reason ?? 'nincs megadva'),
        ],
      };
    }
    case 'member_timeout_remove':
      return {
        color: COLORS.lifted,
        title: '🔊 Némítás feloldva',
        subject,
        details: [line('Végrehajtó', executor), line('Indok', reason)],
      };
    case 'member_unban':
      return {
        color: COLORS.lifted,
        title: '♻️ Kitiltás feloldva',
        subject,
        details: [line('Végrehajtó', executor), line('Indok', reason)],
      };
    default:
      return null;
  }
}

// Ideiglenes szoba: a csatorna a kártya után hamar törlődik (a megemlítés "ismeretlen"-nek látszana), ezért csak a név.
function voiceChannelLabel(id, name, temp) {
  if (temp && name) return `**${escapeMarkdown(name)}**`;
  return channelLabel(id, name);
}

function voiceCard(entry, context) {
  const meta = entry.metadata ?? {};
  const subject = subjectFor(entry.userId, context, meta);
  switch (entry.action) {
    case 'voice_join':
      return { color: COLORS.voice, title: '🎤 Belépett hangcsatornába', subject, details: [line('Csatorna', voiceChannelLabel(entry.channelId, meta.channelName, meta.temp))] };
    case 'voice_leave':
      return { color: COLORS.voice, title: '🎤 Kilépett a hangcsatornából', subject, details: [line('Csatorna', voiceChannelLabel(entry.channelId, meta.channelName, meta.temp))] };
    case 'voice_move':
      return {
        color: COLORS.voice,
        title: '🎤 Hangcsatornát váltott',
        subject,
        details: [line('Csatorna', `${voiceChannelLabel(meta.fromChannelId, meta.fromChannelName, meta.fromTemp)} → ${voiceChannelLabel(meta.toChannelId ?? entry.channelId, meta.toChannelName, meta.toTemp)}`)],
      };
    case 'voice_server_mute':
    case 'voice_server_deaf': {
      const isMute = entry.action === 'voice_server_mute';
      const active = isMute ? meta.muted : meta.deaf;
      const noun = isMute ? 'némítás' : 'süketítés';
      return {
        color: active ? COLORS.sanction : COLORS.lifted,
        title: active ? `🔇 Szerveres ${noun}` : `🔊 Szerveres ${noun} feloldva`,
        subject,
        details: [
          line('Csatorna', channelLabel(meta.channelId ?? entry.channelId)),
          line('Végrehajtó', describeExecutor(entry, context)),
        ],
      };
    }
    case 'temp_voice_created':
    case 'temp_voice_reused':
    case 'temp_voice_closed': {
      const closed = entry.action === 'temp_voice_closed';
      return {
        color: COLORS.voice,
        title: closed ? '🔈 Ideiglenes szoba bezárva' : '🔊 Ideiglenes szoba megnyitva',
        subject: subjectFor(entry.userId ?? meta.ownerId, context, meta),
        details: [
          line('Szoba', voiceChannelLabel(entry.channelId, meta.channelName, true)),
          closed && Number.isFinite(meta.lifetimeMs) ? line('Nyitva volt', formatSpan(meta.lifetimeMs)) : null,
        ],
      };
    }
    case 'temp_voice_denied':
      // VIP-rang nélkül próbált VIP-szobát nyitni (tempVoiceVip.js): a bot kitette a lobbiból.
      return {
        color: COLORS.sanction,
        title: '💎 VIP szoba elutasítva',
        subject: subjectFor(entry.userId, context, meta),
        details: [
          line('Lobbi', channelLabel(meta.lobbyChannelId ?? entry.channelId)),
          line('Ok', 'nincs VIP-rangja – a bot kitette a lobbiból, és privátban megírta, miért'),
        ],
      };
    default:
      return null;
  }
}

function channelCard(entry, context) {
  const meta = entry.metadata ?? {};
  const executor = describeExecutor(entry, context);
  const reason = plainText(entry.reason);
  const typeLabel = CHANNEL_TYPE_LABELS[meta.type] ?? null;

  switch (entry.action) {
    case 'channel_create':
    case 'channel_delete': {
      const created = entry.action === 'channel_create';
      return {
        color: COLORS.server,
        title: created ? '#️⃣ Csatorna létrehozva' : '#️⃣ Csatorna törölve',
        subject: null,
        details: [
          line('Csatorna', created ? `${channelLabel(entry.channelId)} (${escapeMarkdown(String(meta.name ?? ''))})` : channelLabel(null, meta.name)),
          line('Típus', [typeLabel, meta.parentId ? `kategória: ${channelLabel(meta.parentId)}` : null].filter(Boolean).join(' · ')),
          line('Végrehajtó', executor),
          line('Indok', reason),
        ],
      };
    }
    case 'channel_update':
    case 'channel_permissions_update': {
      const overwriteLines = (Array.isArray(meta.permissionOverwrites) ? meta.permissionOverwrites : [])
        .map((overwrite) => describeOverwriteChange(overwrite, context))
        .filter(Boolean);
      return {
        color: COLORS.server,
        title: entry.action === 'channel_update' ? '#️⃣ Csatorna módosítva' : '🔑 Csatorna-jogosultságok módosítva',
        subject: null,
        details: [
          line('Csatorna', channelLabel(entry.channelId)),
          describeChannelChanges(meta.changes, context),
          overwriteLines.length ? `**Jogosultságok:**\n${overwriteLines.slice(0, 8).join('\n')}${overwriteLines.length > 8 ? `\n• +${overwriteLines.length - 8} további` : ''}` : null,
          line('Végrehajtó', executor),
          line('Indok', reason),
        ],
      };
    }
    default:
      return null;
  }
}

function roleCard(entry, context) {
  const meta = entry.metadata ?? {};
  const executor = describeExecutor(entry, context);
  const reason = plainText(entry.reason);
  switch (entry.action) {
    case 'role_create':
      return {
        color: COLORS.server,
        title: '🏷️ Rang létrehozva',
        subject: null,
        details: [
          line('Rang', `${roleLabel(entry.roleId, context, meta.name)} · szín ${hexColor(meta.color)}`),
          line('Kiemelt jogok', sensitivePermissions(meta.permissions)),
          line('Végrehajtó', executor),
          line('Indok', reason),
        ],
      };
    case 'role_delete':
      return {
        color: COLORS.server,
        title: '🏷️ Rang törölve',
        subject: null,
        details: [
          line('Rang', `**${escapeMarkdown(String(meta.name ?? entry.roleId))}**`),
          line('Végrehajtó', executor),
          line('Indok', reason),
        ],
      };
    case 'role_update':
    case 'role_permissions_update':
      return {
        color: COLORS.server,
        title: entry.action === 'role_update' ? '🏷️ Rang módosítva' : '🔑 Rang jogai módosítva',
        subject: null,
        details: [
          line('Rang', roleLabel(entry.roleId, context, meta.name?.new ?? meta.name)),
          describeRoleChanges(meta),
          line('Végrehajtó', executor),
          line('Indok', reason),
        ],
      };
    default:
      return null;
  }
}

function adminCard(entry, context) {
  const meta = entry.metadata ?? {};
  const subcommand = String(meta.subcommand ?? '');
  const title = ADMIN_SUBCOMMAND_TITLES[subcommand] ?? `🛡️ /admin ${subcommand}`;
  const moderator = entry.executorId ? userLink(entry.executorId, nameOf(entry.executorId, context, meta.moderatorTag)) : null;
  const subject = subjectFor(entry.targetId, context, meta);

  if (subcommand === 'warn') {
    const expiresAt = toDate(meta.expiresAt);
    return {
      color: COLORS.warn,
      title,
      subject,
      details: [
        line('Adminisztrátor', moderator),
        line('Indok', plainText(entry.reason) ?? 'nincs megadva'),
        line('Bizonyíték', plainText(meta.evidence, 200)),
        line('Aktív figyelmeztetések', [formatNumber(meta.activeWarnCount ?? 0), expiresAt ? `ez lejár ${stamp(expiresAt, 'R')}` : null].filter(Boolean).join(' · ')),
        meta.autoResult && !/^Nincs automatikus/.test(meta.autoResult) ? line('Következmény', meta.autoResult) : null,
      ],
    };
  }
  if (subcommand === 'warn-torles') {
    return {
      color: COLORS.lifted,
      title,
      subject,
      details: [
        line('Adminisztrátor', moderator),
        line('Indok', plainText(entry.reason)),
        line('Ügy', meta.warnCaseId ? `#${meta.warnCaseId}` : null),
        line('Maradt aktív', formatNumber(meta.remainingWarnCount ?? 0)),
      ],
    };
  }
  if (subcommand === 'jegyzet') {
    return {
      color: COLORS.general,
      title,
      subject,
      details: [line('Adminisztrátor', moderator), quote(entry.reason, 900)],
    };
  }
  if (subcommand === 'kredit') {
    return {
      color: COLORS.general,
      title,
      subject,
      details: [
        line('Adminisztrátor', moderator),
        line('Művelet', [plainText(meta.operation), meta.amount !== undefined ? `${formatNumber(meta.amount)} kredit` : null].filter(Boolean).join(' · ')),
        line('Egyenleg', changeText(meta.balanceBefore, meta.balanceAfter)),
        line('Indok', plainText(entry.reason)),
      ],
    };
  }
  if (subcommand.startsWith('xp ')) {
    const types = meta.xpType === 'all' ? ['text', 'voice'] : [meta.xpType === 'voice' ? 'voice' : 'text'];
    return {
      color: subcommand === 'xp hozzaadas' ? COLORS.general : COLORS.roleRemove,
      title,
      subject,
      details: [
        line('Adminisztrátor', moderator),
        line('Típus', [XP_TYPE_LABELS[meta.xpType] ?? null, meta.amount ? `${formatNumber(meta.amount)} XP` : null].filter(Boolean).join(' · ')),
        ...types.map((type) => line(type === 'voice' ? 'Hang-XP' : 'Chat-XP', type === 'voice'
          ? changeText(meta.voiceXpBefore, meta.voiceXpAfter)
          : changeText(meta.textXpBefore, meta.textXpAfter))),
        line('Profilszint', changeText(meta.profileLevelBefore, meta.profileLevelAfter)),
        line('Indok', plainText(entry.reason)),
      ],
    };
  }
  if (subcommand === 'felfuggesztes-felold') {
    return { color: COLORS.lifted, title, subject, details: [line('Adminisztrátor', moderator)] };
  }
  return {
    color: COLORS.general,
    title,
    subject,
    details: [line('Adminisztrátor', moderator), line('Indok', plainText(entry.reason)), ...describeExtra(meta, ['command', 'subcommand', 'userTag', 'moderatorTag', 'username', 'avatarUrl'])],
  };
}

// Ismeretlen eseménytípus: cím + a metadata egyszerű felsorolása.
function describeExtra(meta = {}, skipKeys = []) {
  return Object.entries(meta)
    .filter(([key, value]) => !skipKeys.includes(key) && value !== null && value !== undefined && value !== '' && typeof value !== 'object')
    .slice(0, 8)
    .map(([key, value]) => `• **${key}:** ${typeof value === 'boolean' ? yesNo(value) : plainText(value, 150)}`);
}

function genericCard(entry, context, label) {
  const meta = entry.metadata ?? {};
  return {
    color: COLORS.general,
    title: `📌 ${label}`,
    subject: subjectFor(entry.userId ?? entry.targetId, context, meta),
    details: [
      line('Csatorna', channelLabel(entry.channelId)),
      line('Végrehajtó', describeExecutor(entry, context)),
      line('Indok', plainText(entry.reason)),
      ...describeExtra(meta),
    ],
  };
}

// A játékszerver adminjai a Discord-rangból (arenaAdmins.js): ki, milyen ranggal, melyik Steam-fiókkal kapott (vagy
// veszített) admint a CS2 szerveren, és hogy a Steam-összekötése Steam-belépéssel igazolt-e (/párosítás); a régi, a
// /stat-tal kézzel beírt összekötés önbevallás, ezért a Steam-fiók linkje is itt van.
const ARENA_ADMIN_TITLES = {
  add: '🎮 Játékszerver-admin: felvéve',
  update: '🎮 Játékszerver-admin: módosult',
  remove: '🎮 Játékszerver-admin: levéve',
};

function steamProfileLink(steamId) {
  return /^7656\d{13}$/.test(String(steamId ?? '')) ? `[${steamId}](https://steamcommunity.com/profiles/${steamId})` : null;
}

function arenaAdminCard(entry, context) {
  const meta = entry.metadata ?? {};
  const removed = meta.change === 'remove';
  const rank = meta.previousRank && meta.previousRank !== meta.rank ? `${meta.previousRank} → ${meta.rank}` : meta.rank;
  return {
    color: removed ? COLORS.roleRemove : COLORS.roleGrant,
    title: ARENA_ADMIN_TITLES[meta.change] ?? '🎮 Játékszerver-admin',
    subject: subjectFor(entry.targetId, context, meta),
    details: [
      line('Rang', plainText(rank)),
      line('Steam-fiók', steamProfileLink(meta.steamId)),
      line('Előző Steam-fiók', steamProfileLink(meta.previousSteamId)),
      line('Ok', removed
        ? 'a Discord-rangja vagy a Steam-összekötése megszűnt'
        : (meta.verified
          ? 'Discord admin rang + Steam-belépéssel igazolt összekötés (/párosítás)'
          : 'Discord admin rang + régi, kézzel beírt Steam-összekötés (nem igazolt: ellenőrizd, hogy a Steam-fiók tényleg az övé)')),
    ],
  };
}

// Az adminpanel műveletei az 1v1 szerveren (arenaAdminLog.js).
const ARENA_DEEDS = {
  warn: { title: '⚠️ Figyelmeztetés', color: COLORS.warn },
  gag: { title: '💬 Chat letiltva', color: COLORS.sanction },
  mute: { title: '🔇 Hang némítva', color: COLORS.sanction },
  silence: { title: '🔕 Teljes némítás', color: COLORS.sanction },
  kick: { title: '👢 Kirúgás', color: COLORS.sanction },
  ban: { title: '🔨 Kitiltás', color: COLORS.sanction },
  slay: { title: '💀 Megölés', color: COLORS.sanction },
  spectate: { title: '👁️ Nézőbe rakás', color: COLORS.server },
  unban: { title: '🔓 Kitiltás feloldva', color: COLORS.lifted },
  ungag: { title: '💬 Chat engedélyezve', color: COLORS.lifted },
  unmute: { title: '🔊 Hang engedélyezve', color: COLORS.lifted },
  unsilence: { title: '🔔 Némítás feloldva', color: COLORS.lifted },
  map: { title: '🗺️ Pályaváltás', color: COLORS.server },
};

function arenaDeedCard(entry) {
  const meta = entry.metadata ?? {};
  const deed = ARENA_DEEDS[meta.deed] ?? { title: '🎮 Adminművelet', color: COLORS.server };
  const denied = meta.outcome === 'denied';
  const player = (name, id) => (id ? [plainText(name, 64), steamProfileLink(id)].filter(Boolean).join(' · ') : null);
  return {
    color: denied ? COLORS.general : deed.color,
    title: `${deed.title} az 1v1 szerveren${denied ? ' (elutasítva)' : ''}`,
    details: [
      line('Játékos', player(meta.playerName, meta.playerId)),
      line('Új pálya', plainText(meta.newMap, 64)),
      line('Ok', plainText(meta.reason, 120)),
      line('Időtartam', Number.isInteger(meta.minutes) ? (meta.minutes === 0 ? 'végleges' : formatSpan(meta.minutes * 60_000)) : null),
      line(denied ? 'Megpróbálta' : 'Admin', player(meta.adminName, meta.adminId)),
      line('Pálya', meta.deed === 'map' ? null : plainText(meta.map, 64)),
    ],
    flags: [
      denied ? '⛔ Nem volt hozzá joga, ezért nem történt semmi.' : null,
      meta.outcome === 'unsure' ? '❔ A művelet elment, de a szerver nem tudta igazolni, hogy megtörtént.' : null,
    ],
  };
}

// Az egyszeri ELO-levonás a farmolásgyanús pároknál (arenaFarmCorrection.js).
function arenaCorrectionCard(entry) {
  const players = Array.isArray(entry.metadata?.players) ? entry.metadata.players : [];
  return {
    color: COLORS.sanction,
    title: '📉 ELO-levonás a farmolásgyanús pároknál',
    details: players.map((player) => `• ${[plainText(player.name, 64), steamProfileLink(player.steamId64)].filter(Boolean).join(' · ')}: `
      + `**${player.before?.elo} → ${player.elo}** ELO (${player.duels} párbaj)`),
    flags: ['Az ellenfelek ELO-ja és a párbajnapló nem változott. A korábbi értékek elmentve, a levonás visszavonható.'],
  };
}

function buildSpec(entry, context) {
  const action = entry.action;
  if (action.startsWith('message_')) return messageCard(entry, context);
  if (action.startsWith('member_')) return memberUpdateCard(entry, context);
  if (action.startsWith('voice_') || action.startsWith('temp_voice_')) return voiceCard(entry, context);
  if (action.startsWith('channel_')) return channelCard(entry, context);
  if (action.startsWith('role_')) return roleCard(entry, context);
  if (action === 'admin_command') return adminCard(entry, context);
  if (action === 'arena_admin') return arenaAdminCard(entry, context);
  if (action === 'arena_deed') return arenaDeedCard(entry);
  if (action === 'arena_farm_correction') return arenaCorrectionCard(entry);
  return null;
}

// A LogManager ezt küldi ki. null = nincs mit küldeni.
function buildLogMessage(entry, context = {}, { now = Date.now(), label = null } = {}) {
  if (!entry?.action) return null;
  if (MEMBER_CARD_ACTIONS.has(entry.action)) {
    return buildMemberLogMessage(entry, { now });
  }
  const spec = buildSpec(entry, context) ?? genericCard(entry, context, label ?? entry.action);
  return renderCard({ ...spec, eventAt: toDate(entry.timestamp), now });
}

module.exports = {
  buildLogMessage,
};
