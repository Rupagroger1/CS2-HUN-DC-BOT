const { Collection } = require('discord.js');
const {
  XP_TYPES,
  applyVoiceExperienceBatch,
} = require('./leveling');
const { getActiveEffect, EFFECT_TYPES } = require('./services/activeEffects');
const { isDatabaseUnavailableError } = require('./database');

const DEFAULT_CHANNEL_RESOLVE_TTL_MS = 60_000;

class VoiceTracker {
  constructor(client, options = {}) {
    this.client = client;
    this.sessions = new Collection();
    this.xpPerMinute = options.xpPerMinute ?? 20;
    this.onLevelUp = options.onLevelUp ?? (() => {});
    this.onXpAward = options.onXpAward ?? (() => {});
    this.tickInterval = null;
    this.tickRunning = false;
    this.minimumEligibleMs = options.minimumEligibleMs ?? 30_000;
    this.afkChannelIds = new Set(options.afkChannelIds ?? []);
    this.channelMultipliers = options.channelMultipliers ?? new Map();
    this.maxAwardMultiplier = Number.isFinite(options.maxAwardMultiplier)
      ? Math.max(0.5, options.maxAwardMultiplier)
      : 1.2;
    this.groupBonusThree = Number.isFinite(options.groupBonusThree) ? options.groupBonusThree : 0.1;
    this.groupBonusFourPlus = Number.isFinite(options.groupBonusFourPlus) ? options.groupBonusFourPlus : 0.2;
    this.channelResolveTtlMs = Number.isFinite(options.channelResolveTtlMs)
      ? Math.max(5_000, Math.floor(options.channelResolveTtlMs))
      : DEFAULT_CHANNEL_RESOLVE_TTL_MS;
    this.channelResolveState = new Map();
    // Every voice-state change (join/leave/mute/unmute) that ends a session's eligibility
    // fires its own applyVoiceExperienceBatch() call - a full BEGIN..COMMIT transaction that
    // holds a dedicated MySQL connection for its whole duration. A burst of state changes
    // (e.g. a match starting/ending and many members joining/leaving at once) used to fire
    // all of these concurrently, each grabbing its own connection slot from the shared pool -
    // this is what was producing "MySQL-kapcsolatra varakozas idotullepest ert el" warnings
    // and, under the watchdog's MySQL-queue-pressure restart policy, could escalate into a
    // full self-restart. Routing every such transaction through this single FIFO queue makes
    // them run one at a time instead of bursting, without changing what XP is awarded or when
    // it's computed (prepareSessionProgress still runs eagerly; only the DB commit + the
    // resulting session.lastTick update are deferred to their turn in the queue).
    this.voiceXpTaskQueue = Promise.resolve();
  }

  queueVoiceXpTask(task) {
    const next = this.voiceXpTaskQueue.catch(() => {}).then(task);
    this.voiceXpTaskQueue = next.catch(() => {});
    return next;
  }

  start() {
    if (this.tickInterval) {
      return;
    }

    this.tickInterval = setInterval(() => {
      this.runTick();
    }, 60_000);
  }

  stop() {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }

  sessionKey(guildId, userId) {
    return `${guildId}:${userId}`;
  }

  getOrCreateSession(guildId, userId, defaults = {}) {
    const key = this.sessionKey(guildId, userId);
    if (!this.sessions.has(key)) {
      this.sessions.set(key, {
        guildId,
        userId,
        channelId: defaults.channelId ?? null,
        eligible: false,
        lastTick: Date.now(),
      });
    }

    return this.sessions.get(key);
  }

  async handleVoiceStateUpdate(oldState, newState) {
    const member = newState.member ?? oldState.member;
    if (!member || member.user.bot) {
      return;
    }

    const guildId = member.guild.id;
    const userId = member.id;
    const now = Date.now();
    const key = this.sessionKey(guildId, userId);

    let session = this.sessions.get(key);

    if (!newState.channel) {
      // User left voice completely
      if (session) {
        await this.commitSessionProgress(session, now);
        this.sessions.delete(key);
      }
    } else {
      session = this.getOrCreateSession(guildId, userId, {
        channelId: newState.channelId,
      });
      session.channelId = newState.channelId;
      await this.updateSessionEligibility(session, newState, now);
    }

    if (oldState.channel && oldState.channel.id !== newState.channelId) {
      await this.syncChannel(oldState.channel, now);
    }
    if (newState.channel) {
      await this.syncChannel(newState.channel, now);
    }
  }

  async syncChannel(channel, now = Date.now()) {
    if (!channel || !channel.isVoiceBased()) {
      return;
    }

    const nonBotMembers = channel.members.filter((member) => !member.user.bot);

    for (const member of nonBotMembers.values()) {
      const key = this.sessionKey(member.guild.id, member.id);
      const session = this.getOrCreateSession(member.guild.id, member.id, {
        channelId: channel.id,
      });
      session.channelId = channel.id;
      const voiceState = member.voice;
      await this.updateSessionEligibility(session, voiceState, now);
    }
  }

  async updateSessionEligibility(session, voiceState, now = Date.now()) {
    const eligible = this.isStateEligible(voiceState);

    if (eligible && !session.eligible) {
      session.eligible = true;
      session.lastTick = now;
    } else if (!eligible && session.eligible) {
      await this.commitSessionProgress(session, now);
      session.eligible = false;
      session.lastTick = now;
    }
  }

  isStateEligible(voiceState) {
    const channel = voiceState?.channel;
    if (!channel || !channel.isVoiceBased()) {
      return false;
    }

    if (this.afkChannelIds.has(channel.id)) {
      return false;
    }

    const nonBotMembers = channel.members.filter((member) => !member.user.bot);
    if (nonBotMembers.size < 2) {
      return false;
    }

    if (voiceState.selfMute || voiceState.selfDeaf || voiceState.serverMute || voiceState.serverDeaf) {
      return false;
    }

    const activePartnerExists = nonBotMembers.some((member) => {
      if (member.id === voiceState.id) {
        return false;
      }
      const partnerState = member.voice;
      if (!partnerState?.channelId || partnerState.channelId !== channel.id) {
        return false;
      }
      return !partnerState.selfMute
        && !partnerState.selfDeaf
        && !partnerState.serverMute
        && !partnerState.serverDeaf;
    });

    if (!activePartnerExists) {
      return false;
    }

    return true;
  }

  async runTick() {
    if (this.tickRunning) {
      return;
    }

    this.tickRunning = true;
    try {
      await this.processTick();
    } catch (error) {
      // A MySQL-szerver kiesését az adatbázis-modul jelzi összesítve.
      if (!isDatabaseUnavailableError(error)) {
        this.client.emit('warn', `VoiceTracker tick error: ${error.message}`);
      }
    } finally {
      this.tickRunning = false;
    }
  }

  getChannelMultiplier(channelId) {
    if (!channelId) {
      return 1;
    }
    const raw = this.channelMultipliers instanceof Map
      ? this.channelMultipliers.get(channelId)
      : this.channelMultipliers[channelId];
    return Number.isFinite(raw) ? raw : 1;
  }

  async resolveVoiceMultiplier(session) {
    const baseMultiplier = this.getChannelMultiplier(session.channelId);
    const fallbackMultiplier = Math.min(this.maxAwardMultiplier, Math.max(0.5, baseMultiplier));
    const channel = await this.resolveSessionChannel(session.channelId);
    if (!channel || !channel.isVoiceBased()) {
      return {
        multiplier: fallbackMultiplier,
        channel: null,
        eligible: false,
        missingChannel: true,
      };
    }

    const member = channel.members?.get(session.userId) ?? null;
    if (!member || !this.isStateEligible(member.voice)) {
      return {
        multiplier: fallbackMultiplier,
        channel,
        eligible: false,
        missingChannel: false,
      };
    }

    const participantCount = channel.members.filter((memberItem) => !memberItem.user.bot).size;
    const participationBonus = participantCount >= 4
      ? this.groupBonusFourPlus
      : participantCount >= 3
        ? this.groupBonusThree
        : 0;

    return {
      multiplier: Math.min(this.maxAwardMultiplier, Math.max(0.5, baseMultiplier + participationBonus)),
      channel,
      eligible: true,
      missingChannel: false,
    };
  }

  async resolveSessionChannel(channelId) {
    if (!channelId) {
      return null;
    }

    const now = Date.now();
    const cached = this.client.channels.cache.get(channelId) ?? null;
    if (cached) {
      this.channelResolveState.set(channelId, {
        channel: cached,
        fetchedAt: now,
        pending: null,
      });
      return cached;
    }

    const state = this.channelResolveState.get(channelId);
    if (state?.pending) {
      return state.pending;
    }

    if (state && now - state.fetchedAt < this.channelResolveTtlMs) {
      return state.channel ?? null;
    }

    const pending = this.client.channels.fetch(channelId)
      .then((channel) => {
        const resolved = channel ?? null;
        this.channelResolveState.set(channelId, {
          channel: resolved,
          fetchedAt: Date.now(),
          pending: null,
        });
        return resolved;
      })
      .catch(() => {
        this.channelResolveState.set(channelId, {
          channel: null,
          fetchedAt: Date.now(),
          pending: null,
        });
        return null;
      });

    this.channelResolveState.set(channelId, {
      channel: state?.channel ?? null,
      fetchedAt: state?.fetchedAt ?? 0,
      pending,
    });

    return pending;
  }

  async prepareSessionProgress(session, now = Date.now()) {
    if (!session.eligible) {
      session.lastTick = now;
      return null;
    }

    const elapsedMs = now - session.lastTick;
    const minutesElapsed = elapsedMs / 60_000;
    const units = Math.floor(elapsedMs / this.minimumEligibleMs);
    if (minutesElapsed < 0.5 || units <= 0) {
      return null;
    }

    const secondsAwarded = (units * this.minimumEligibleMs) / 1000;
    const minutesAwarded = secondsAwarded / 60;
    const voiceContext = await this.resolveVoiceMultiplier(session);
    if (voiceContext.missingChannel) {
      this.sessions.delete(this.sessionKey(session.guildId, session.userId));
      return null;
    }

    if (!voiceContext.eligible) {
      session.eligible = false;
      session.lastTick = now;
      return null;
    }

    const multiplier = voiceContext.multiplier;
    const boostEffect = await getActiveEffect(session.guildId, session.userId, EFFECT_TYPES.XP_BOOST);
    const boostMultiplier = boostEffect ? 1 + boostEffect.magnitude : 1;
    const amount = Math.max(1, Math.round(minutesAwarded * this.xpPerMinute * multiplier * boostMultiplier));

    return {
      session,
      guildId: session.guildId,
      userId: session.userId,
      amount,
      seconds: secondsAwarded,
      minutes: minutesAwarded,
      multiplier,
      units,
    };
  }

  finishSessionProgress(award, result) {
    if (!result) {
      return;
    }

    const { session } = award;
    session.lastTick += award.units * this.minimumEligibleMs;

    this.onXpAward({
      guildId: award.guildId,
      userId: award.userId,
      amount: award.amount,
      minutes: award.minutes,
      multiplier: award.multiplier,
    });

    if (result.profileLeveledUp) {
      this.onLevelUp({
        guildId: session.guildId,
        userId: session.userId,
        newLevel: result.newLevel,
        type: XP_TYPES.VOICE,
        xpForNextLevel: result.xpForNextLevel,
        profileLevel: result.profileLevel,
        profileLeveledUp: result.profileLeveledUp,
      });
    }
  }

  async commitSessionProgress(session, now = Date.now()) {
    const award = await this.prepareSessionProgress(session, now);
    if (!award) {
      return;
    }

    await this.queueVoiceXpTask(async () => {
      const results = await applyVoiceExperienceBatch(award.guildId, [award]);
      this.finishSessionProgress(award, results.get(award.userId));
    });
  }

  async processTick() {
    const now = Date.now();
    const awardsByGuild = new Map();
    for (const session of this.sessions.values()) {
      const award = await this.prepareSessionProgress(session, now);
      if (!award) {
        continue;
      }

      const awards = awardsByGuild.get(award.guildId) ?? [];
      awards.push(award);
      awardsByGuild.set(award.guildId, awards);
    }

    for (const [guildId, awards] of awardsByGuild) {
      await this.queueVoiceXpTask(async () => {
        const results = await applyVoiceExperienceBatch(guildId, awards);
        for (const award of awards) {
          this.finishSessionProgress(award, results.get(award.userId));
        }
      });
    }
  }
}

module.exports = VoiceTracker;

