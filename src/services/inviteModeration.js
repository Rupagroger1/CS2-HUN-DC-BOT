// Idegen Discord-szerverek meghívóinak lépcsős szankciója (az index.js-ből kiemelve, szó szerint): figyelmeztetés,
// kirúgás, majd kitiltás; az állapot a JSON-állapottárban, felhasználónként sorosítva; a meghívó → szerver feloldás
// gyorsítótárral; a DM és a csatornaértesítés. A meghívós üzenet felismerése (moderateDiscordInvites) az index.js-ben van.
const { EmbedBuilder } = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { recordModerationAction } = require('./moderationService');
const {
  DISCORD_INVITE_IGNORE_GUILD_IDS,
  DISCORD_INVITE_LOOKUP_CACHE_TTL_MS,
} = require('./botConfig');

// A bot Discord-kliense: az index.js a létrehozása után azonnal beállítja. Csak eseménykezelőkből használjuk, amelyek
// a kliens létrehozása után futnak (az áthelyezés előtt ugyanígy a később definiált client konstansra támaszkodott).
let client = null;
function setInviteModerationClient(value) {
  client = value;
}

const inviteModerationLocks = new Map(); // guildId:userId -> Promise
const discordInviteLookupCache = new Map(); // inviteCode -> { guildId, expiresAt }
const INVITE_MODERATION_STATE_PREFIX = 'invite_moderation';

function getInviteModerationStateKey(guildId) {
  return `${INVITE_MODERATION_STATE_PREFIX}:${guildId}`;
}

function normalizeInviteModerationState(rawValue) {
  const users = {};
  const rawUsers = rawValue && typeof rawValue === 'object' && rawValue.users && typeof rawValue.users === 'object'
    ? rawValue.users
    : {};

  for (const [userId, entry] of Object.entries(rawUsers)) {
    if (!/^\d{17,20}$/.test(String(userId))) {
      continue;
    }

    users[userId] = {
      stage: Number.isFinite(Number(entry?.stage)) ? Math.max(0, Math.floor(Number(entry.stage))) : 0,
      lastAction: typeof entry?.lastAction === 'string' ? entry.lastAction : null,
      lastViolationAt: Number.isFinite(Number(entry?.lastViolationAt)) ? Number(entry.lastViolationAt) : null,
      lastInvite: typeof entry?.lastInvite === 'string' ? entry.lastInvite : null,
    };
  }

  return { users };
}

async function getInviteModerationState(guildId) {
  const rawState = await getJsonState(getInviteModerationStateKey(guildId)).catch(() => null);
  return normalizeInviteModerationState(rawState);
}

async function setInviteModerationState(guildId, state) {
  await setJsonState(getInviteModerationStateKey(guildId), normalizeInviteModerationState(state));
}

async function updateInviteModerationRecord(guildId, userId, updater) {
  const state = await getInviteModerationState(guildId);
  const currentRecord = state.users[userId] ?? {
    stage: 0,
    lastAction: null,
    lastViolationAt: null,
    lastInvite: null,
  };
  const nextRecord = updater({ ...currentRecord }) ?? currentRecord;

  state.users[userId] = {
    stage: Number.isFinite(Number(nextRecord.stage)) ? Math.max(0, Math.floor(Number(nextRecord.stage))) : currentRecord.stage,
    lastAction: typeof nextRecord.lastAction === 'string' ? nextRecord.lastAction : currentRecord.lastAction,
    lastViolationAt: Number.isFinite(Number(nextRecord.lastViolationAt))
      ? Number(nextRecord.lastViolationAt)
      : currentRecord.lastViolationAt,
    lastInvite: typeof nextRecord.lastInvite === 'string' ? nextRecord.lastInvite : currentRecord.lastInvite,
  };

  await setInviteModerationState(guildId, state);
  return state.users[userId];
}

async function runInviteModerationSerial(guildId, userId, task) {
  const key = `${guildId}:${userId}`;
  const previous = inviteModerationLocks.get(key) ?? Promise.resolve();
  let releaseCurrent;
  const current = new Promise((resolve) => {
    releaseCurrent = resolve;
  });
  const queued = previous.finally(() => current);
  inviteModerationLocks.set(key, queued);

  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    releaseCurrent();
    setTimeout(() => {
      const active = inviteModerationLocks.get(key);
      if (active === queued) {
        inviteModerationLocks.delete(key);
      }
    }, 0);
  }
}

function buildInviteModerationEmbed({ title, description, color, footer }) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: footer ?? 'Counter-Strike 2 Hungary' });
}

async function sendInviteModerationDm(user, embed) {
  if (!user || !embed) {
    return;
  }
  await user.send({ embeds: [embed] }).catch(() => {});
}

async function sendInviteChannelNotice(message, content, delayMs = 10000) {
  const warningMessage = await message.channel.send({
    content,
    allowedMentions: { users: [message.author.id], roles: [], parse: [] },
  }).catch(() => null);

  if (!warningMessage) {
    return;
  }

  setTimeout(() => {
    warningMessage.delete().catch(() => {});
  }, delayMs);
}

function getCachedDiscordInviteTargetGuildId(inviteCode) {
  const normalizedCode = String(inviteCode ?? '').trim().toLowerCase();
  if (!normalizedCode) {
    return null;
  }

  const cached = discordInviteLookupCache.get(normalizedCode);
  if (!cached) {
    return null;
  }

  if (!Number.isFinite(cached.expiresAt) || cached.expiresAt <= Date.now()) {
    discordInviteLookupCache.delete(normalizedCode);
    return null;
  }

  return typeof cached.guildId === 'string' && cached.guildId.trim()
    ? cached.guildId.trim()
    : null;
}

function cacheDiscordInviteTargetGuildId(inviteCode, guildId) {
  const normalizedCode = String(inviteCode ?? '').trim().toLowerCase();
  const normalizedGuildId = String(guildId ?? '').trim();
  if (!normalizedCode || !normalizedGuildId) {
    return;
  }

  discordInviteLookupCache.set(normalizedCode, {
    guildId: normalizedGuildId,
    expiresAt: Date.now() + DISCORD_INVITE_LOOKUP_CACHE_TTL_MS,
  });
}

async function resolveDiscordInviteTargetGuildId(inviteCode) {
  const normalizedCode = String(inviteCode ?? '').trim();
  if (!normalizedCode) {
    return null;
  }

  const cachedGuildId = getCachedDiscordInviteTargetGuildId(normalizedCode);
  if (cachedGuildId) {
    return cachedGuildId;
  }

  try {
    const invite = await client.fetchInvite(normalizedCode).catch(() => null);
    const targetGuildId = String(invite?.guild?.id ?? '').trim() || null;
    if (targetGuildId) {
      cacheDiscordInviteTargetGuildId(normalizedCode, targetGuildId);
    }
    return targetGuildId;
  } catch {
    return null;
  }
}

async function shouldIgnoreDiscordInviteModeration(inviteCode, currentGuildId = null) {
  const targetGuildId = await resolveDiscordInviteTargetGuildId(inviteCode);
  if (!targetGuildId) {
    return false;
  }

  const normalizedCurrentGuildId = String(currentGuildId ?? '').trim();
  if (normalizedCurrentGuildId && targetGuildId === normalizedCurrentGuildId) {
    return true;
  }

  return DISCORD_INVITE_IGNORE_GUILD_IDS.has(targetGuildId);
}

async function handleDiscordInviteViolation(message, inviteCode) {
  const guild = message.guild;
  const member = message.member;
  const user = message.author;
  if (!guild || !member || !user) {
    return;
  }

  const guildId = guild.id;
  const userId = user.id;
  await runInviteModerationSerial(guildId, userId, async () => {
    const now = Date.now();
    const state = await getInviteModerationState(guildId);
    const currentStage = Math.max(0, Number(state.users[userId]?.stage ?? 0));
    const moderatorId = client.user?.id ?? guild.client.user?.id ?? 'system';

    if (currentStage <= 0) {
      await updateInviteModerationRecord(guildId, userId, (record) => ({
        ...record,
        stage: 1,
        lastAction: 'warn',
        lastViolationAt: now,
        lastInvite: inviteCode,
      }));

      await sendInviteModerationDm(user, buildInviteModerationEmbed({
        title: 'Discord meghívó törölve',
        description: [
          'A bot törölte az üzenetedet, mert Discord meghívó linket küldtél a szerveren.',
          '',
          'A következő ilyen üzenetért automatikus **kick** jár.',
        ].join('\n'),
        color: 0xf59e0b,
        footer: guild.name,
      }));

      await sendInviteChannelNotice(
        message,
        `${user}, Discord meghívó link nem küldhető. Ez az első figyelmeztetésed, a következő ilyen üzenetért kick jár.`,
      );

      await recordModerationAction({
        guildId,
        userId,
        moderatorId,
        actionType: 'note',
        reason: 'Discord meghívó link törölve - első figyelmeztetés',
        metadata: { stage: 1, inviteCode },
      }).catch(() => {});
      return;
    }

    if (currentStage === 1) {
      await sendInviteModerationDm(user, buildInviteModerationEmbed({
        title: 'Kick ismételt Discord meghívó miatt',
        description: [
          'Ismét Discord meghívó linket küldtél, ezért a bot eltávolított a szerverről.',
          '',
          'Ha visszajössz és újra meghívót küldesz, automatikus **ban** következik.',
        ].join('\n'),
        color: 0xef4444,
        footer: guild.name,
      }));

      await member.kick('Ismételt Discord meghívó link küldése');

      await updateInviteModerationRecord(guildId, userId, (record) => ({
        ...record,
        stage: 2,
        lastAction: 'kick',
        lastViolationAt: now,
        lastInvite: inviteCode,
      }));

      await recordModerationAction({
        guildId,
        userId,
        moderatorId,
        actionType: 'kick',
        reason: 'Ismételt Discord meghívó link küldése',
        metadata: { stage: 2, inviteCode },
      }).catch(() => {});

      await sendInviteChannelNotice(
        message,
        `${user}, ismételt Discord meghívó link miatt kickelve lettél.`,
      );
      return;
    }

    await sendInviteModerationDm(user, buildInviteModerationEmbed({
      title: 'Ban ismételt Discord meghívó miatt',
      description: [
        'Korábban már kick járt Discord meghívó link küldéséért, és újra megszegted ugyanezt a szabályt.',
        '',
        'Ezért a bot automatikusan **kitiltott** a szerverről.',
      ].join('\n'),
      color: 0xdc2626,
      footer: guild.name,
    }));

    await guild.members.ban(userId, {
      reason: 'Kick utáni ismételt Discord meghívó link küldése',
      deleteMessageSeconds: 0,
    });

    await updateInviteModerationRecord(guildId, userId, (record) => ({
      ...record,
      stage: 3,
      lastAction: 'ban',
      lastViolationAt: now,
      lastInvite: inviteCode,
    }));

    await recordModerationAction({
      guildId,
      userId,
      moderatorId,
      actionType: 'ban',
      reason: 'Kick utáni ismételt Discord meghívó link küldése',
      metadata: { stage: 3, inviteCode },
    }).catch(() => {});

    await sendInviteChannelNotice(
      message,
      `${user}, ismételt Discord meghívó link miatt kitiltva lettél.`,
    );
  });
}

module.exports = {
  setInviteModerationClient,
  shouldIgnoreDiscordInviteModeration,
  handleDiscordInviteViolation,
};
