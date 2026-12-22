const { Collection } = require('discord.js');
const {
  XP_TYPES,
  applyVoiceExperienceBatch,
} = require('./leveling');
const { getActiveEffect, getActiveEffectMap, EFFECT_TYPES } = require('./services/activeEffects');
const { initDatabase, isDatabaseUnavailableError } = require('./database');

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
    // it's computed (prepareSessionProgress still runs eagerly and reserves the elapsed time;
    // only the DB commit is deferred to its turn in the queue).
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
        // Az elszámolt idő maradéka (30 mp alatti rész), vagy egy sikertelen mentés visszatett ideje.
        carryMs: 0,
        // Az utolsó ismert szorzó: kilépéskor, némításkor a szoba állása már más, ezzel számolunk.
        multiplier: 1,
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
        // Előbb kikerül a nyilvántartásból: ha a mentés közben visszalép, új munkamenete indul, és azt nem törli ki ez a kilépés.
        this.sessions.delete(key);
        await this.endSession(session, now);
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

  // Induláskor: akik már a hangszobákban ülnek, azoknak is számít az idő. (Állapotváltozás nélkül róluk nem jön esemény,
  // ezért egy újraindulás után a csendben bent ülők nem kaptak hang-XP-t, amíg valaki be nem lépett vagy ki nem lépett.)
  async syncGuild(guild) {
    for (const channel of guild?.channels?.cache?.values?.() ?? []) {
      if (channel?.isVoiceBased?.()) await this.syncChannel(channel);
    }
  }

  async syncChannel(channel, now = Date.now()) {
    if (!channel || !channel.isVoiceBased()) {
      return;
    }

    const nonBotMembers = channel.members.filter((member) => !member.user.bot);

    for (const member of nonBotMembers.values()) {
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
      session.multiplier = this.multiplierFor(voiceState.channel, session.channelId);
    } else if (!eligible && session.eligible) {
      await this.endSession(session, now);
    }
  }

  // Vége a jogosult időnek (kilépés, némítás, egyedül maradt): az addig bent töltött idő még jár. Az idő lefoglalása és a
  // jelző átállítása szinkron, így a közben lefutó percenkénti kör nem számolja el kétszer.
  async endSession(session, now = Date.now()) {
    const committing = this.commitSessionProgress(session, now, { ended: true });
    session.eligible = false;
    session.lastTick = now;
    await committing;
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

  // A szoba szorzója: a csatorna beállított szorzója, plusz a társaság mérete szerinti bónusz.
  multiplierFor(channel, channelId = channel?.id ?? null) {
    const participantCount = channel?.members?.filter?.((member) => !member.user.bot).size ?? 0;
    const participationBonus = participantCount >= 4
      ? this.groupBonusFourPlus
      : participantCount >= 3
        ? this.groupBonusThree
        : 0;
    return Math.min(this.maxAwardMultiplier, Math.max(0.5, this.getChannelMultiplier(channelId) + participationBonus));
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

  // A legutóbbi elszámolás óta jogosultan bent töltött idő jutalma (egész 30 mp-es egységekben). Az idő rögtön, az első
  // várakozás előtt lefoglalódik; ha a mentés nem sikerül, a releaseAward visszateszi.
  // ended: a munkamenet most ér véget (a szoba mostani állása már nem számít); boosts: a kör előre betöltött XP-boosterei.
  async prepareSessionProgress(session, now = Date.now(), { ended = false, boosts = null } = {}) {
    if (!session.eligible) {
      session.lastTick = now;
      return null;
    }

    const elapsedMs = Math.max(0, now - session.lastTick) + session.carryMs;
    const units = Math.floor(elapsedMs / this.minimumEligibleMs);
    if (elapsedMs < 30_000 || units <= 0) {
      if (ended) session.carryMs = 0;
      return null;
    }
    const reservedMs = units * this.minimumEligibleMs;
    session.lastTick = now;
    session.carryMs = ended ? 0 : elapsedMs - reservedMs;

    try {
      if (!ended) {
        const channel = await this.resolveSessionChannel(session.channelId);
        const member = channel?.isVoiceBased() ? channel.members?.get(session.userId) ?? null : null;
        if (member && this.isStateEligible(member.voice)) {
          session.multiplier = this.multiplierFor(channel, session.channelId);
        } else {
          // Közben kilépett, némította magát vagy megszűnt a szoba: a lefoglalt idő még jár, a munkamenet véget ér.
          session.eligible = false;
          session.carryMs = 0;
          if (!channel) this.sessions.delete(this.sessionKey(session.guildId, session.userId));
        }
      }
      const boost = boosts
        ? boosts.get(session.userId) ?? 0
        : (await getActiveEffect(session.guildId, session.userId, EFFECT_TYPES.XP_BOOST))?.magnitude ?? 0;
      const minutes = reservedMs / 60_000;
      const { multiplier } = session;
      return {
        session,
        guildId: session.guildId,
        userId: session.userId,
        amount: Math.max(1, Math.round(minutes * this.xpPerMinute * multiplier * (1 + boost))),
        seconds: reservedMs / 1000,
        minutes,
        multiplier,
        reservedMs,
      };
    } catch (error) {
      session.carryMs += reservedMs;
      throw error;
    }
  }

  // Sikertelen mentés: a lefoglalt idő visszakerül, a következő körben újra megpróbáljuk.
  releaseAward(award) {
    award.session.carryMs += award.reservedMs;
  }

  async saveAwards(guildId, awards) {
    let results;
    try {
      results = await applyVoiceExperienceBatch(guildId, awards);
    } catch (error) {
      awards.forEach((award) => this.releaseAward(award));
      throw error;
    }
    for (const award of awards) {
      this.finishSessionProgress(award, results.get(award.userId));
    }
  }

  finishSessionProgress(award, result) {
    if (!result) {
      return;
    }

    const { session } = award;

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

  async commitSessionProgress(session, now = Date.now(), options = {}) {
    const award = await this.prepareSessionProgress(session, now, options);
    if (!award) {
      return;
    }

    await this.queueVoiceXpTask(() => this.saveAwards(award.guildId, [award]));
  }

  async processTick() {
    const now = Date.now();
    const sessions = [...this.sessions.values()].filter((session) => session.eligible);
    if (!sessions.length) {
      return;
    }
    // Az aktív XP-boosterek szerverenként egy lekérdezéssel (nem tagonként egyel).
    const db = await initDatabase();
    const boostsByGuild = new Map();
    for (const guildId of new Set(sessions.map((session) => session.guildId))) {
      boostsByGuild.set(guildId, await getActiveEffectMap(db, guildId, EFFECT_TYPES.XP_BOOST));
    }

    const awardsByGuild = new Map();
    for (const session of sessions) {
      const award = await this.prepareSessionProgress(session, now, { boosts: boostsByGuild.get(session.guildId) });
      if (!award) {
        continue;
      }

      const awards = awardsByGuild.get(award.guildId) ?? [];
      awards.push(award);
      awardsByGuild.set(award.guildId, awards);
    }

    for (const [guildId, awards] of awardsByGuild) {
      await this.queueVoiceXpTask(() => this.saveAwards(guildId, awards));
    }
  }
}

module.exports = VoiceTracker;

