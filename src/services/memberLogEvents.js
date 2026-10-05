const {
  AuditLogEvent,
  Events,
  GuildMemberFlags,
  UserFlags,
} = require('discord.js');
const { isLevelRoleId } = require('./levelRoles');
const { withTimeout } = require('./asyncUtils');
const lifecycle = require('./memberLifecycle');

// Be- és kilépési napló: az esemény pillanatában összegyűjti a kártyához (memberLogCard.js) szükséges adatokat.
// A távozás okát (kilépés / kirúgás / kitiltás) az audit log eseményeiből ismeri fel, mert a Discord a
// kirúgott és kitiltott tagokról is ugyanazt a "tag eltávolítva" eseményt küldi.

const DAY_MS = 24 * 60 * 60 * 1000;
const ACCOUNT_MIN_AGE_DAYS = Number.parseInt(process.env.ACCOUNT_MIN_AGE_DAYS ?? '7', 10);
const ACCOUNT_MIN_AGE_MS = Number.isFinite(ACCOUNT_MIN_AGE_DAYS) ? Math.max(0, ACCOUNT_MIN_AGE_DAYS) * DAY_MS : 0;
const CAUSE_WAIT_MS = 2500;
const CAUSE_POLL_MS = 250;
const RECENT_ACTION_TTL_MS = 30_000;
const BAN_CARD_DELAY_MS = 4000;
const JOIN_SOURCE_SETTLE_MS = 300;
const JOIN_SOURCE_WAIT_MS = 8000;
const RAID_WINDOW_MS = 60_000;
const USER_FETCH_TIMEOUT_MS = 3000;
const MAX_ROLE_IDS = 25;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toIso(timestamp) {
  return Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp).toISOString() : null;
}

function captureIdentity(member) {
  const user = member.user;
  return {
    username: user?.username ?? null,
    globalName: user?.globalName ?? null,
    nickname: member.nickname ?? null,
    avatarUrl: member.displayAvatarURL?.({ size: 128 }) ?? user?.displayAvatarURL?.({ size: 128 }) ?? null,
  };
}

// Kilépéskor a tag rangjai: @everyone, integrációs (booster, bot) és automatikus SZINT-rangok nélkül.
function captureRoles(member) {
  const guild = member.guild;
  const roles = [...(member.roles?.cache?.values() ?? [])]
    .filter((role) => role.id !== guild.id && !role.managed && !isLevelRoleId(guild, role.id))
    .sort((a, b) => b.position - a.position);
  return {
    roleIds: roles.slice(0, MAX_ROLE_IDS).map((role) => role.id),
    roleCount: roles.length,
  };
}

async function resolveUserName(client, guild, userId, fallbackName = null) {
  if (!userId) return null;
  const member = guild.members.cache.get(userId);
  if (member) return member.displayName;
  const cached = client.users.cache.get(userId);
  if (cached) return cached.globalName ?? cached.username;
  if (fallbackName) return fallbackName;
  const fetched = await withTimeout(() => client.users.fetch(userId), USER_FETCH_TIMEOUT_MS, 'Felhasználó lekérése')
    .catch(() => null);
  return fetched ? (fetched.globalName ?? fetched.username) : null;
}

function registerMemberLogEvents(client, logManager, { shouldHandleGuild, resolveAuditLogEntry }) {
  const recentRemovals = new Map(); // guildId:userId -> { type, executorId, reason, at }
  const recentBotAdds = new Map(); // guildId:botId -> { executorId, at }
  const recentDepartures = new Map(); // guildId:userId -> { at }
  const recentJoinTimes = [];

  const noteDeparture = (guildId, userId) => {
    prune(recentDepartures);
    recentDepartures.set(`${guildId}:${userId}`, { at: Date.now() });
  };

  const hadRecentDeparture = (guildId, userId) => {
    const value = recentDepartures.get(`${guildId}:${userId}`);
    return Boolean(value) && Date.now() - value.at <= RECENT_ACTION_TTL_MS;
  };

  const prune = (map) => {
    const now = Date.now();
    for (const [key, value] of map) {
      if (now - value.at > RECENT_ACTION_TTL_MS) map.delete(key);
    }
  };

  const noteRemoval = (guildId, userId, info) => {
    prune(recentRemovals);
    const key = `${guildId}:${userId}`;
    const previous = recentRemovals.get(key);
    recentRemovals.set(key, {
      type: info.type,
      executorId: info.executorId ?? previous?.executorId ?? null,
      reason: info.reason ?? previous?.reason ?? null,
      at: Date.now(),
    });
  };

  const takeRecent = (map, key) => {
    const value = map.get(key);
    if (!value || Date.now() - value.at > RECENT_ACTION_TTL_MS) return null;
    map.delete(key);
    return value;
  };

  const waitForRecent = async (map, key) => {
    for (let waited = 0; waited < CAUSE_WAIT_MS; waited += CAUSE_POLL_MS) {
      const value = takeRecent(map, key);
      if (value) return value;
      await sleep(CAUSE_POLL_MS);
    }
    return takeRecent(map, key);
  };

  // since: az esemény ideje; ennél korábbi (gyorsítótárazott) audit-lekérés nem használható.
  const auditEntryFor = async (guild, action, userId, since) => {
    const entry = await resolveAuditLogEntry(guild, action, userId, { since }).catch(() => null);
    return entry ? { executorId: entry.executorId ?? null, reason: entry.reason ?? null } : null;
  };

  // Kilépés / kirúgás / kitiltás. Az audit log eseménye általában a távozással együtt érkezik; ha nem jön
  // meg, egyszer rákérdezünk az audit logra is.
  const resolveDepartureCause = async (guild, userId) => {
    const key = `${guild.id}:${userId}`;
    const since = Date.now();
    // A kitiltásról a GuildBanAdd végrehajtó nélkül szól; a végrehajtót hozó audit eseményre is várunk.
    const deadline = Date.now() + CAUSE_WAIT_MS;
    let recent = takeRecent(recentRemovals, key);
    while (!recent?.executorId && Date.now() < deadline) {
      await sleep(CAUSE_POLL_MS);
      const latest = takeRecent(recentRemovals, key);
      if (latest) {
        recent = {
          type: latest.type,
          executorId: latest.executorId ?? recent?.executorId ?? null,
          reason: latest.reason ?? recent?.reason ?? null,
          at: latest.at,
        };
      }
    }
    if (recent) {
      if (!recent.executorId) {
        const action = recent.type === 'kick' ? AuditLogEvent.MemberKick : AuditLogEvent.MemberBanAdd;
        const audit = await auditEntryFor(guild, action, userId, since);
        return { ...recent, executorId: audit?.executorId ?? null, reason: audit?.reason ?? recent.reason ?? null };
      }
      return recent;
    }
    const kick = await auditEntryFor(guild, AuditLogEvent.MemberKick, userId, since);
    if (kick) return { type: 'kick', ...kick };
    const ban = await auditEntryFor(guild, AuditLogEvent.MemberBanAdd, userId, since);
    if (ban) return { type: 'ban', ...ban };
    return takeRecent(recentRemovals, key) ?? { type: 'leave', executorId: null, reason: null };
  };

  const countRecentJoins = (now) => {
    recentJoinTimes.push(now);
    while (recentJoinTimes.length && now - recentJoinTimes[0] > RAID_WINDOW_MS) {
      recentJoinTimes.shift();
    }
    return recentJoinTimes.length;
  };

  // A belépés forrását az invite tracker állapítja meg (index.js eseménykezelője); annak eredményét várjuk meg,
  // és csak ha az nem érhető el, olvassuk az elmentett sort.
  const resolveJoinSource = async (guildId, memberId) => {
    await sleep(JOIN_SOURCE_SETTLE_MS);
    const tracker = client.inviteTracker;
    const tracked = typeof tracker?.waitForMemberSource === 'function'
      ? await tracker.waitForMemberSource(guildId, memberId, JOIN_SOURCE_WAIT_MS).catch(() => null)
      : null;
    if (tracked) return tracked;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const stored = await lifecycle.getMemberSource(guildId, memberId);
      if (stored) return stored;
      await sleep(500);
    }
    return null;
  };

  const describeSource = async (guild, source, { withInviterUses }) => {
    if (!source?.sourceType) return {};
    const inviterId = source.inviterId ?? null;
    const showsInviter = source.sourceType === 'normal' || source.sourceType === 'expired';
    return {
      joinSourceType: source.sourceType,
      inviteCode: source.inviteCode ?? null,
      inviterId: showsInviter ? inviterId : null,
      inviterName: showsInviter ? await resolveUserName(client, guild, inviterId, source.inviterTag ?? null) : null,
      inviterUses: showsInviter && withInviterUses
        ? client.inviteTracker?.getInviterUses?.(guild.id, inviterId) ?? null
        : null,
    };
  };

  const send = (category, action, payload) => {
    logManager.log(category, action, payload).catch((error) => {
      console.error(`Log (${action}) hiba: ${error.message}`);
    });
  };

  const handleMemberJoin = async (member) => {
    const guild = member.guild;
    const now = Date.now();
    const raidCount = countRecentJoins(now);
    const memberCount = guild.memberCount ?? null;
    const identity = captureIdentity(member);
    const createdAt = member.user?.createdTimestamp ?? null;
    const joinedAt = member.joinedTimestamp ?? now;

    const [source, history, profile, moderation] = await Promise.all([
      resolveJoinSource(guild.id, member.id),
      lifecycle.getLifecycle(guild.id, member.id),
      lifecycle.getProfileSummary(guild.id, member.id),
      lifecycle.getModerationSummary(guild.id, member.id),
    ]);
    await lifecycle.recordJoin(guild.id, member.id, joinedAt);

    const hadActivity = Boolean(profile && (profile.totalMessages > 0 || profile.voiceSeconds > 0 || profile.profileLevel > 0));
    const quarantined = Boolean(createdAt) && ACCOUNT_MIN_AGE_MS > 0 && now - createdAt < ACCOUNT_MIN_AGE_MS;

    send('members', 'member_join', {
      guildId: guild.id,
      userId: member.id,
      metadata: {
        ...identity,
        accountCreatedAt: toIso(createdAt),
        joinedAt: toIso(joinedAt),
        memberCount,
        ...await describeSource(guild, source, { withInviterUses: true }),
        previousJoins: history?.joinCount ?? 0,
        lastLeftAt: toIso(history?.lastLeftAt),
        didRejoin: Boolean(member.flags?.has?.(GuildMemberFlags.DidRejoin)) || hadActivity,
        profileLevel: profile?.profileLevel ?? null,
        modCases: moderation?.total ?? 0,
        modActiveWarns: moderation?.activeWarns ?? 0,
        spammer: Boolean(member.user?.flags?.has?.(UserFlags.Spammer)),
        quarantineUntil: quarantined ? toIso(createdAt + ACCOUNT_MIN_AGE_MS) : null,
        raidCount,
      },
    });
  };

  const handleMemberLeave = async (member) => {
    const guild = member.guild;
    // A belépési forrást az invite tracker a saját kezelőjében törli, ezért itt rögtön, minden várakozás előtt olvassuk.
    const storedSourcePromise = lifecycle.getMemberSource(guild.id, member.id);
    noteDeparture(guild.id, member.id);
    const memberCount = guild.memberCount ?? null;
    const identity = captureIdentity(member);
    const roles = captureRoles(member);
    const boosterSince = member.premiumSinceTimestamp ?? null;
    const timedOutUntil = member.communicationDisabledUntilTimestamp ?? null;

    const cause = await resolveDepartureCause(guild, member.id);
    const leftAt = Date.now();
    const [storedSource, history, profile, moderation] = await Promise.all([
      storedSourcePromise,
      lifecycle.getLifecycle(guild.id, member.id),
      lifecycle.getProfileSummary(guild.id, member.id),
      lifecycle.getModerationSummary(guild.id, member.id),
    ]);
    const source = storedSource ?? client.inviteTracker?.getDepartedSource?.(guild.id, member.id) ?? null;
    const joinedAt = member.joinedTimestamp ?? history?.lastJoinedAt ?? null;
    await lifecycle.recordLeave(guild.id, member.id, { joinedAt, leftAt, departure: cause.type });
    const attributed = logManager.attributeExecutor(cause.executorId, member.id);

    const payload = {
      guildId: guild.id,
      userId: member.id,
      executorId: attributed.executorId ?? undefined,
      reason: cause.reason ?? undefined,
      metadata: {
        ...identity,
        departure: cause.type,
        automated: attributed.automated,
        executorName: attributed.automated ? null : await resolveUserName(client, guild, attributed.executorId),
        joinedAt: toIso(joinedAt),
        memberCount,
        ...roles,
        ...await describeSource(guild, source, { withInviterUses: false }),
        profileLevel: profile?.profileLevel ?? null,
        totalMessages: profile?.totalMessages ?? null,
        voiceSeconds: profile?.voiceSeconds ?? null,
        boosterSince: toIso(boosterSince),
        timedOutUntil: toIso(timedOutUntil),
        previousLeaves: history?.leaveCount ?? 0,
        modCases: moderation?.total ?? 0,
        modActiveWarns: moderation?.activeWarns ?? 0,
      },
    };

    send('members', 'member_leave', payload);
    // Ha a moderációs napló külön csatornában van, a kirúgás oda is bekerül (a kitiltásról a handleBan ír).
    if (cause.type === 'kick' && !logManager.sharesRoute('members', 'moderation')) {
      send('moderation', 'member_kick', payload);
    }
  };

  // Kitiltás: a tagét a távozási kártya mutatja (ha egy csatornába megy minden, külön kártya nem kell);
  // a nem tag (ID alapján) kitiltottakról külön kártya készül.
  const handleBan = async (ban) => {
    const guild = ban.guild;
    const user = ban.user;
    const since = Date.now();
    await sleep(BAN_CARD_DELAY_MS);
    const wasMember = hadRecentDeparture(guild.id, user.id);
    if (wasMember && logManager.sharesRoute('members', 'moderation')) {
      return;
    }
    const audit = await auditEntryFor(guild, AuditLogEvent.MemberBanAdd, user.id, since);
    const attributed = logManager.attributeExecutor(audit?.executorId ?? null, user.id);
    send('moderation', 'member_ban', {
      guildId: guild.id,
      userId: user.id,
      executorId: attributed.executorId ?? undefined,
      reason: audit?.reason ?? ban.reason ?? undefined,
      metadata: {
        username: user.username ?? null,
        globalName: user.globalName ?? null,
        avatarUrl: user.displayAvatarURL?.({ size: 128 }) ?? null,
        wasMember,
        automated: attributed.automated,
        executorName: attributed.automated ? null : await resolveUserName(client, guild, attributed.executorId),
      },
    });
  };

  const handleBotJoin = async (member) => {
    const guild = member.guild;
    const memberCount = guild.memberCount ?? null;
    const identity = captureIdentity(member);
    const since = Date.now();
    const added = await waitForRecent(recentBotAdds, `${guild.id}:${member.id}`)
      ?? await auditEntryFor(guild, AuditLogEvent.BotAdd, member.id, since);
    send('members', 'bot_join', {
      guildId: guild.id,
      userId: member.id,
      executorId: added?.executorId ?? undefined,
      metadata: {
        ...identity,
        memberCount,
        executorName: await resolveUserName(client, guild, added?.executorId),
      },
    });
  };

  const handleBotLeave = async (member) => {
    const guild = member.guild;
    const memberCount = guild.memberCount ?? null;
    const identity = captureIdentity(member);
    const cause = await resolveDepartureCause(guild, member.id);
    const attributed = logManager.attributeExecutor(cause.executorId, member.id);
    send('members', 'bot_leave', {
      guildId: guild.id,
      userId: member.id,
      executorId: attributed.executorId ?? undefined,
      reason: cause.reason ?? undefined,
      metadata: {
        ...identity,
        departure: cause.type,
        memberCount,
        automated: attributed.automated,
        executorName: attributed.automated ? null : await resolveUserName(client, guild, attributed.executorId),
      },
    });
  };

  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (!shouldHandleGuild(guild) || !entry?.targetId) {
      return;
    }
    if (entry.action === AuditLogEvent.MemberKick) {
      noteRemoval(guild.id, entry.targetId, { type: 'kick', executorId: entry.executorId, reason: entry.reason });
    } else if (entry.action === AuditLogEvent.MemberBanAdd) {
      noteRemoval(guild.id, entry.targetId, { type: 'ban', executorId: entry.executorId, reason: entry.reason });
    } else if (entry.action === AuditLogEvent.BotAdd) {
      prune(recentBotAdds);
      recentBotAdds.set(`${guild.id}:${entry.targetId}`, { executorId: entry.executorId ?? null, at: Date.now() });
    }
  });

  client.on(Events.GuildBanAdd, (ban) => {
    if (!shouldHandleGuild(ban.guild) || !ban.user?.id) {
      return;
    }
    noteRemoval(ban.guild.id, ban.user.id, { type: 'ban', reason: ban.reason ?? null });
    handleBan(ban).catch((error) => {
      console.error(`Tagnapló (kitiltás) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildMemberAdd, (member) => {
    if (!shouldHandleGuild(member.guild)) {
      return;
    }
    const task = member.user?.bot ? handleBotJoin(member) : handleMemberJoin(member);
    task.catch((error) => {
      console.error(`Tagnapló (belépés) hiba: ${error.message}`);
    });
  });

  client.on(Events.GuildMemberRemove, (member) => {
    if (!shouldHandleGuild(member.guild)) {
      return;
    }
    const task = member.user?.bot ? handleBotLeave(member) : handleMemberLeave(member);
    task.catch((error) => {
      console.error(`Tagnapló (kilépés) hiba: ${error.message}`);
    });
  });
}

module.exports = registerMemberLogEvents;
