const {
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
} = require('discord.js');
const {
  addModerationNote,
  clearTimeoutCases,
  clearWarnCase,
  closeActiveCases,
  createTimeoutCase,
  createWarnCase,
  getWarnPolicyForCount,
  recordModerationAction,
} = require('../services/moderationService');
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('../services/commandAccess');
const { formatDuration } = require('./duration');
const { clip, relative, fullDate } = require('./ui');

// Az adminisztrátori lépések magja. A slash-alparancsok és a taginfó-panel gombjai is ezt hívják, így a jogosultság-
// és rangsor-ellenőrzés, a tagnak küldött értesítés, az ügynyilvántartás és a naplózás mindenhol ugyanaz.

const PERMISSION_LABELS = new Map([
  [PermissionFlagsBits.ModerateMembers, 'Timeout adása'],
  [PermissionFlagsBits.KickMembers, 'Kirúgás'],
  [PermissionFlagsBits.BanMembers, 'Kitiltás'],
  [PermissionFlagsBits.ManageMessages, 'Üzenetek kezelése'],
  [PermissionFlagsBits.ManageChannels, 'Csatornák kezelése'],
  [PermissionFlagsBits.ManageRoles, 'Rangok kezelése'],
]);

const DM_COLORS = {
  warn: 0xfacc15,
  sanction: 0xf43f5e,
  lifted: 0x14b8a6,
};

class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
    this.userFacing = true;
  }
}

function fail(message) {
  throw new ActionError(message);
}

// A naplóban a parancsot kiadó adminisztrátor látszódjon végrehajtóként, ne a bot.
function noteModerator(client, targetId, moderatorId) {
  client?.logManager?.noteModeratorAction?.(targetId, moderatorId);
}

function requirePermission({ guild, actorPermissions, permission }) {
  const label = PERMISSION_LABELS.get(permission) ?? 'szükséges';
  if (actorPermissions && !actorPermissions.has(permission)) {
    fail(`Ehhez a(z) „${label}” Discord-jog kell, ami a rangodnak nincs meg.`);
  }
  if (!guild.members.me?.permissions?.has(permission)) {
    fail(`A botnak nincs „${label}” joga.`);
  }
}

// A célpont ellenőrzése: önmagán, a tulajdonoson, a boton, illetve a saját vagy a bot rangjával egyenlő vagy
// magasabb rangú tagon nem lehet moderálni.
function requireModeratable({ guild, actor, targetId, targetMember, needsMember = true }) {
  if (needsMember && !targetMember) fail('A tag nincs a szerveren.');
  if (targetId === actor.id) fail('Saját magadon ezt nem használhatod.');
  if (targetId === guild.ownerId) fail('A szerver tulajdonosán ez nem hajtható végre.');
  if (targetId === guild.client.user.id) fail('A boton ez nem hajtható végre.');
  if (!targetMember) return;
  if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(targetMember.roles.highest) <= 0) {
    fail('Ennek a tagnak a rangja a tiéddel egyenlő vagy magasabb.');
  }
  const me = guild.members.me;
  if (!me || me.roles.highest.comparePositionTo(targetMember.roles.highest) <= 0) {
    fail('A bot rangja nem elég magas ehhez a taghoz.');
  }
}

function consequenceLabel(policy) {
  if (!policy || policy.actionType === 'none') return 'nincs automatikus következmény';
  if (policy.actionType === 'ban') return 'végleges kitiltás';
  if (policy.actionType === 'timeout' && policy.durationMs) return `${formatDuration(policy.durationMs)} timeout`;
  return 'ismeretlen';
}

// --- A tagnak küldött értesítés (DM), ugyanabban a kártyastílusban ---

function dmCard(guild, { color, title, lines, footer = null }) {
  const container = new ContainerBuilder().setAccentColor(color);
  const header = new TextDisplayBuilder().setContent(`### ${title}\n**${escapeMarkdown(guild.name)}**`);
  const icon = guild.iconURL?.({ size: 128 });
  if (icon) {
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(header).setThumbnailAccessory(new ThumbnailBuilder().setURL(icon)));
  } else {
    container.addTextDisplayComponents(header);
  }
  const body = lines.filter(Boolean).join('\n');
  if (body) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(body, 3500)));
  }
  if (footer) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

function quoteReason(reason) {
  return `> ${clip(String(reason ?? '').replace(/\s*\n\s*/g, ' '), 600)}`;
}

function appealHint(client) {
  const channelId = client?.ticketManager?.panelChannelId;
  return channelId
    ? `Ha szerinted tévedés történt, nyiss ticketet itt: <#${channelId}>`
    : 'Ha szerinted tévedés történt, keresd az adminisztrátorokat ticketben.';
}

async function sendDm(user, payload) {
  if (!user || user.bot) return false;
  try {
    await user.send(payload);
    return true;
  } catch {
    return false;
  }
}

// --- Naplózás (#log) ---

async function logAdmin(client, guild, actorId, subcommand, { targetId = null, reason = null, metadata = {} } = {}) {
  if (!client?.logManager) return;
  const target = targetId ? guild.members.cache.get(targetId) : null;
  const user = target?.user ?? (targetId ? client.users.cache.get(targetId) : null);
  await client.logManager.log('admin', 'admin_command', {
    guildId: guild.id,
    executorId: actorId,
    targetId,
    reason,
    metadata: {
      command: '/admin',
      subcommand,
      userTag: target?.displayName ?? user?.globalName ?? user?.username ?? null,
      username: user?.username ?? null,
      avatarUrl: (target ?? user)?.displayAvatarURL?.({ size: 128 }) ?? null,
      ...metadata,
    },
  }).catch(() => {});
}

// --- Műveletek ---

// A Discord legfeljebb 28 napot fogad el a saját órája szerint; pár perc tartalék az óraeltérés miatt.
const DISCORD_TIMEOUT_CAP_MS = 28 * 24 * 60 * 60 * 1000 - 5 * 60 * 1000;

async function applyDiscordTimeout(member, requestedMs, reason, { keepLonger = false } = {}) {
  const durationMs = Math.min(requestedMs, DISCORD_TIMEOUT_CAP_MS);
  const now = Date.now();
  const existingUntil = member.communicationDisabledUntilTimestamp ?? 0;
  if (keepLonger && existingUntil > now + durationMs + 15_000) {
    return { changed: false, untilMs: existingUntil };
  }
  // A discord.js egy frissített másolatot ad vissza, az eredeti objektum nem változik.
  const updated = await member.timeout(durationMs, reason);
  return { changed: true, untilMs: updated?.communicationDisabledUntilTimestamp ?? now + durationMs };
}

// Önálló automatikus kitiltást (4. figyelmeztetés) csak admin vagy annál magasabb szintű adminisztrátor válthat ki.
function canIssueAutomaticBan(actor) {
  return resolveMemberStaffLevel(actor) >= STAFF_LEVELS.ADMIN;
}

async function issueWarn({ guild, actor, targetMember, reason, evidence = null }) {
  const client = guild.client;
  requireModeratable({ guild, actor, targetId: targetMember?.id, targetMember });

  noteModerator(client, targetMember.id, actor.id);
  const result = await createWarnCase({
    guildId: guild.id,
    userId: targetMember.id,
    moderatorId: actor.id,
    reason,
    evidence,
    metadata: { moderatorTag: actor.user.tag },
  });
  const policy = result.policy;
  const consequence = { kind: 'none', untilMs: null, durationMs: null, error: null };

  const dmLines = [
    '**Indok:**',
    quoteReason(reason),
    evidence ? `**Bizonyíték:** ${clip(evidence, 300)}` : null,
    `**Aktív figyelmeztetéseid:** ${result.warnCount} · ez lejár ${relative(result.warnCase.expiresAt)}`,
  ];

  if (policy?.actionType === 'timeout' && policy.durationMs) {
    const timeoutReason = `Automatikus timeout (${result.warnCount} aktív figyelmeztetés): ${reason}`;
    try {
      requirePermission({ guild, actorPermissions: null, permission: PermissionFlagsBits.ModerateMembers });
      const applied = await applyDiscordTimeout(targetMember, policy.durationMs, timeoutReason, { keepLonger: true });
      if (applied.changed) {
        await createTimeoutCase({
          guildId: guild.id,
          userId: targetMember.id,
          moderatorId: actor.id,
          reason: timeoutReason,
          durationMs: policy.durationMs,
          metadata: { source: 'warn_policy', warnCaseId: result.warnCase.id, warnCount: result.warnCount },
        });
        Object.assign(consequence, { kind: 'timeout', untilMs: applied.untilMs, durationMs: policy.durationMs });
        dmLines.push(`**Következmény:** ${formatDuration(policy.durationMs)} timeout, lejár ${relative(applied.untilMs)}`);
      } else {
        Object.assign(consequence, { kind: 'kept', untilMs: applied.untilMs });
        dmLines.push(`**Következmény:** a már futó, hosszabb timeoutod marad érvényben (lejár ${relative(applied.untilMs)}).`);
      }
    } catch (error) {
      consequence.kind = 'failed';
      consequence.error = error.userFacing ? error.message : clip(error.message, 160);
    }
  } else if (policy?.actionType === 'ban' && !canIssueAutomaticBan(actor)) {
    // Próbaidős Admin (vagy alacsonyabb szint) figyelmeztetése nem tilthat ki önállóan: a legerősebb timeout
    // marad, a kitiltást admin hagyja jóvá a biztonsági csatornában.
    const holdPolicy = getWarnPolicyForCount(Math.max(1, policy.minimumWarns - 1));
    const holdReason = `Automatikus timeout (${result.warnCount} aktív figyelmeztetés, a kitiltás jóváhagyásra vár): ${reason}`;
    try {
      if (holdPolicy?.actionType === 'timeout' && holdPolicy.durationMs) {
        requirePermission({ guild, actorPermissions: null, permission: PermissionFlagsBits.ModerateMembers });
        const applied = await applyDiscordTimeout(targetMember, holdPolicy.durationMs, holdReason, { keepLonger: true });
        if (applied.changed) {
          await createTimeoutCase({
            guildId: guild.id,
            userId: targetMember.id,
            moderatorId: actor.id,
            reason: holdReason,
            durationMs: holdPolicy.durationMs,
            metadata: { source: 'warn_policy', warnCaseId: result.warnCase.id, warnCount: result.warnCount },
          });
        }
        consequence.untilMs = applied.untilMs;
        consequence.durationMs = holdPolicy.durationMs;
      }
      const approval = await client.nukeGuard?.requestBanApproval?.({
        guild,
        targetMember,
        actor,
        reason,
        warnCount: result.warnCount,
        warnCaseId: result.warnCase.id,
      });
      if (!approval?.ok) fail('a jóváhagyási kérést nem sikerült elküldeni az adminoknak (nézd meg a biztonsági csatornát és szólj egy adminnak)');
      consequence.kind = 'ban_pending';
      dmLines.push(`**Következmény:** a felhalmozott figyelmeztetések miatt kitiltás jár, amit egy adminnak jóvá kell hagynia. Addig${consequence.durationMs ? ` ${formatDuration(consequence.durationMs)} timeouton vagy` : ' várakozol'}.`);
    } catch (error) {
      consequence.kind = 'failed';
      consequence.error = error.userFacing ? error.message : clip(error.message, 160);
    }
  } else if (policy?.actionType === 'ban') {
    const banReason = `Automatikus kitiltás (${result.warnCount} aktív figyelmeztetés): ${reason}`;
    try {
      requirePermission({ guild, actorPermissions: null, permission: PermissionFlagsBits.BanMembers });
      dmLines.push('**Következmény:** a felhalmozott figyelmeztetések miatt végleges kitiltás.');
      // Kitiltás előtt kell elküldeni, utána már nem érné el.
      consequence.dmSent = await sendDm(targetMember.user, dmCard(guild, { color: DM_COLORS.sanction, title: '⚠️ Figyelmeztetést kaptál', lines: dmLines }));
      await guild.bans.create(targetMember.id, { reason: banReason, deleteMessageSeconds: 0 });
      await Promise.all(['warn', 'timeout'].map((actionType) => closeActiveCases({
        guildId: guild.id,
        userId: targetMember.id,
        actionType,
        moderatorId: actor.id,
        resolutionNote: 'Lezárva automatikus kitiltás miatt',
      })));
      await recordModerationAction({
        guildId: guild.id,
        userId: targetMember.id,
        moderatorId: actor.id,
        actionType: 'ban',
        reason: banReason,
        metadata: { source: 'warn_policy', warnCaseId: result.warnCase.id, warnCount: result.warnCount },
      });
      consequence.kind = 'ban';
    } catch (error) {
      consequence.kind = 'failed';
      consequence.error = error.userFacing ? error.message : clip(error.message, 160);
    }
  }

  const nextPolicy = getWarnPolicyForCount(result.warnCount + 1);
  if (consequence.kind !== 'ban' && consequence.kind !== 'ban_pending') {
    dmLines.push(`**A következő figyelmeztetésnél:** ${consequenceLabel(nextPolicy)}`);
  }
  const dmSent = consequence.dmSent ?? await sendDm(targetMember.user, dmCard(guild, {
    color: DM_COLORS.warn,
    title: '⚠️ Figyelmeztetést kaptál',
    lines: dmLines,
    footer: appealHint(client),
  }));

  const autoResult = {
    none: 'Nincs automatikus következmény.',
    timeout: `Automatikus timeout: ${formatDuration(consequence.durationMs)}, lejár ${relative(consequence.untilMs)}`,
    kept: `Már volt hosszabb timeout, az maradt (lejár ${relative(consequence.untilMs)}).`,
    ban: 'Automatikus végleges kitiltás végrehajtva.',
    ban_pending: `A kitiltás admin jóváhagyására vár (jóváhagyási kérés a biztonsági csatornában)${consequence.durationMs ? `, addig ${formatDuration(consequence.durationMs)} timeout` : ''}.`,
    failed: `Az automatikus következmény nem sikerült: ${consequence.error}`,
  }[consequence.kind];

  await logAdmin(client, guild, actor.id, 'warn', {
    targetId: targetMember.id,
    reason,
    metadata: {
      warnCaseId: result.warnCase.id,
      evidence,
      activeWarnCount: result.warnCount,
      expiresAt: result.warnCase.expiresAt,
      dmSent,
      autoResult,
    },
  });

  return { ...result, consequence, nextPolicy, dmSent, autoResult };
}

async function timeoutMember({ guild, actor, actorPermissions, targetMember, durationMs, reason }) {
  const client = guild.client;
  requireModeratable({ guild, actor, targetId: targetMember?.id, targetMember });
  requirePermission({ guild, actorPermissions, permission: PermissionFlagsBits.ModerateMembers });

  const previousUntil = targetMember.isCommunicationDisabled() ? targetMember.communicationDisabledUntilTimestamp : null;
  noteModerator(client, targetMember.id, actor.id);
  const applied = await applyDiscordTimeout(targetMember, durationMs, reason);
  const timeoutCase = await createTimeoutCase({
    guildId: guild.id,
    userId: targetMember.id,
    moderatorId: actor.id,
    reason,
    durationMs,
    metadata: { source: 'manual' },
  });
  const dmSent = await sendDm(targetMember.user, dmCard(guild, {
    color: DM_COLORS.sanction,
    title: '🔇 Timeoutot kaptál',
    lines: [
      '**Indok:**',
      quoteReason(reason),
      `**Időtartam:** ${formatDuration(durationMs)} · lejár ${fullDate(applied.untilMs)} (${relative(applied.untilMs)})`,
    ],
    footer: appealHint(client),
  }));
  return { untilMs: applied.untilMs, previousUntil, caseId: timeoutCase?.id ?? null, dmSent };
}

async function liftTimeout({ guild, actor, actorPermissions, targetMember, reason }) {
  const client = guild.client;
  requireModeratable({ guild, actor, targetId: targetMember?.id, targetMember });
  requirePermission({ guild, actorPermissions, permission: PermissionFlagsBits.ModerateMembers });
  if (!targetMember.isCommunicationDisabled()) fail('Ennél a tagnál nincs aktív timeout.');

  const previousUntil = targetMember.communicationDisabledUntilTimestamp;
  noteModerator(client, targetMember.id, actor.id);
  await targetMember.timeout(null, reason);
  await clearTimeoutCases({ guildId: guild.id, userId: targetMember.id, moderatorId: actor.id, reason });
  const dmSent = await sendDm(targetMember.user, dmCard(guild, {
    color: DM_COLORS.lifted,
    title: '🔊 A timeoutod feloldva',
    lines: ['**Indok:**', quoteReason(reason)],
  }));
  return { previousUntil, dmSent };
}

async function kickMember({ guild, actor, actorPermissions, targetMember, reason }) {
  const client = guild.client;
  requireModeratable({ guild, actor, targetId: targetMember?.id, targetMember });
  requirePermission({ guild, actorPermissions, permission: PermissionFlagsBits.KickMembers });

  // Kirúgás előtt, mert utána a bot már nem tud üzenni neki.
  const dmSent = await sendDm(targetMember.user, dmCard(guild, {
    color: DM_COLORS.sanction,
    title: '👢 Kirúgtak a szerverről',
    lines: ['**Indok:**', quoteReason(reason), 'Meghívóval később visszaléphetsz.'],
  }));
  noteModerator(client, targetMember.id, actor.id);
  await targetMember.kick(reason);
  await recordModerationAction({
    guildId: guild.id,
    userId: targetMember.id,
    moderatorId: actor.id,
    actionType: 'kick',
    reason,
    metadata: { dmSent, userTag: targetMember.user.tag, source: 'manual' },
  });
  return { dmSent };
}

async function fetchBan(guild, userId) {
  return guild.bans.fetch({ user: userId, force: true }).catch(() => null);
}

async function banUser({ guild, actor, actorPermissions, user, targetMember, reason, deleteMessageSeconds = 0 }) {
  const client = guild.client;
  requireModeratable({ guild, actor, targetId: user.id, targetMember, needsMember: false });
  requirePermission({ guild, actorPermissions, permission: PermissionFlagsBits.BanMembers });
  if (await fetchBan(guild, user.id)) fail('Ez a felhasználó már ki van tiltva.');

  const dmSent = targetMember
    ? await sendDm(user, dmCard(guild, {
      color: DM_COLORS.sanction,
      title: '🔨 Kitiltottak a szerverről',
      lines: ['**Indok:**', quoteReason(reason)],
    }))
    : false;
  noteModerator(client, user.id, actor.id);
  await guild.bans.create(user.id, { reason, deleteMessageSeconds });
  await Promise.all(['warn', 'timeout'].map((actionType) => closeActiveCases({
    guildId: guild.id,
    userId: user.id,
    actionType,
    moderatorId: actor.id,
    resolutionNote: 'Lezárva kitiltás miatt',
  })));
  await recordModerationAction({
    guildId: guild.id,
    userId: user.id,
    moderatorId: actor.id,
    actionType: 'ban',
    reason,
    metadata: { dmSent, userTag: user.tag, source: 'manual', wasMember: Boolean(targetMember), deleteMessageSeconds },
  });
  return { dmSent, wasMember: Boolean(targetMember) };
}

async function unbanUser({ guild, actor, actorPermissions, userId, reason }) {
  const client = guild.client;
  requirePermission({ guild, actorPermissions, permission: PermissionFlagsBits.BanMembers });
  const ban = await fetchBan(guild, userId);
  if (!ban) fail('Ez a felhasználó nincs kitiltva.');

  noteModerator(client, userId, actor.id);
  await guild.bans.remove(userId, reason);
  await recordModerationAction({
    guildId: guild.id,
    userId,
    moderatorId: actor.id,
    actionType: 'unban',
    reason,
    metadata: { userTag: ban.user?.tag ?? null, banReason: ban.reason ?? null },
  });
  return { user: ban.user, banReason: ban.reason ?? null };
}

async function addNote({ guild, actor, user, text }) {
  const note = await addModerationNote({
    guildId: guild.id,
    userId: user.id,
    moderatorId: actor.id,
    text,
    metadata: { moderatorTag: actor.user.tag },
  });
  await logAdmin(guild.client, guild, actor.id, 'jegyzet', { targetId: user.id, reason: text, metadata: { noteId: note?.id ?? null } });
  return note;
}

async function removeWarn({ guild, actor, caseId, reason }) {
  const result = await clearWarnCase({ guildId: guild.id, caseId, moderatorId: actor.id, reason });
  if (!result.ok) {
    fail(result.code === 'inactive'
      ? `A #${caseId} figyelmeztetés már nem aktív (lejárt vagy korábban törölték).`
      : `Nincs #${caseId} azonosítójú figyelmeztetés.`);
  }
  await logAdmin(guild.client, guild, actor.id, 'warn-torles', {
    targetId: result.warnCase.userId,
    reason,
    metadata: { warnCaseId: caseId, remainingWarnCount: result.warnCount },
  });
  return result;
}

module.exports = {
  ActionError,
  addNote,
  banUser,
  appealHint,
  consequenceLabel,
  dmCard,
  fail,
  fetchBan,
  issueWarn,
  kickMember,
  liftTimeout,
  logAdmin,
  noteModerator,
  removeWarn,
  requireModeratable,
  requirePermission,
  sendDm,
  timeoutMember,
  unbanUser,
};
