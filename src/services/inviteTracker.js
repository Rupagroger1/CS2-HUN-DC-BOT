const { initDatabase } = require('../database');

const DEFAULT_FETCH_COOLDOWN_MS = 1500;
const DEFAULT_RECENT_DELETE_WINDOW_MS = 15000;
const DEFAULT_DISBOARD_BOT_ID = '302050872383242240';
const DEPARTED_SOURCE_TTL_MS = 60_000;
// A Discord és a szerver órája közti megengedett eltérés, amikor a belépés idejét a lekérdezés idejéhez mérjük.
const PENDING_CLOCK_SKEW_MS = 3_000;

function parseIdList(rawValue) {
  if (!rawValue) {
    return [];
  }

  return String(rawValue)
    .split(',')
    .map((value) => value.trim())
    .filter((value) => /^\d{17,20}$/.test(value));
}

function parseCodeList(rawValue) {
  if (!rawValue) {
    return [];
  }

  return String(rawValue)
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function parsePositiveInt(rawValue, fallback) {
  const parsed = Number.parseInt(rawValue ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function toSafeInt(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : fallback;
}

function cloneInviteSnapshot(snapshot) {
  if (!snapshot?.code) {
    return null;
  }

  return {
    code: snapshot.code,
    uses: toSafeInt(snapshot.uses),
    inviterId: snapshot.inviterId ?? null,
    inviterTag: snapshot.inviterTag ?? null,
    maxUses: toSafeInt(snapshot.maxUses),
    temporary: Boolean(snapshot.temporary),
    createdTimestamp: Number.isFinite(snapshot.createdTimestamp) ? snapshot.createdTimestamp : null,
  };
}

class InviteTracker {
  constructor(client) {
    this.client = client;
    this.cache = new Map(); // guildId -> { invites, vanity, updatedAt }
    this.lastFetchAt = new Map(); // guildId -> timestamp
    this.pendingAttributions = new Map(); // guildId -> { sources, detectedAt }
    this.recentDeletedInvites = new Map(); // guildId -> Map(code -> { snapshot, deletedAt })
    this.memberQueues = new Map(); // guildId -> Promise
    this.memberSourceLookups = new Map(); // guildId:memberId -> Promise
    this.departedSources = new Map(); // guildId:memberId -> { at, source }
    this.cooldownMs = Math.max(
      500,
      parsePositiveInt(process.env.INVITE_TRACKER_COOLDOWN_MS, DEFAULT_FETCH_COOLDOWN_MS),
    );
    this.recentDeleteWindowMs = Math.max(
      1000,
      parsePositiveInt(process.env.INVITE_RECENT_DELETE_WINDOW_MS, DEFAULT_RECENT_DELETE_WINDOW_MS),
    );

    this.disboardInviteCodes = new Set(parseCodeList(process.env.DISBOARD_INVITE_CODES));
    this.disboardInviterIds = new Set(parseIdList(process.env.DISBOARD_INVITER_IDS));

    const disboardBotId = String(process.env.DISBOARD_BOT_ID ?? DEFAULT_DISBOARD_BOT_ID).trim();
    if (/^\d{17,20}$/.test(disboardBotId)) {
      this.disboardInviterIds.add(disboardBotId);
    }
  }

  getGuildState(guildId) {
    const existing = this.cache.get(guildId);
    if (existing) {
      return existing;
    }

    const initial = {
      invites: new Map(),
      vanity: null,
      updatedAt: 0,
    };
    this.cache.set(guildId, initial);
    return initial;
  }

  cloneState(state) {
    return {
      invites: new Map(state?.invites ?? []),
      vanity: state?.vanity
        ? {
          code: state.vanity.code ?? null,
          uses: Number.isFinite(state.vanity.uses) ? Number(state.vanity.uses) : null,
        }
        : null,
      updatedAt: Number.isFinite(state?.updatedAt) ? Number(state.updatedAt) : Date.now(),
    };
  }

  buildInviteSnapshot(invite) {
    if (!invite?.code) {
      return null;
    }

    return {
      code: String(invite.code),
      uses: toSafeInt(invite.uses),
      inviterId: invite.inviter?.id ?? null,
      inviterTag: invite.inviter?.tag ?? invite.inviter?.globalName ?? invite.inviter?.username ?? null,
      maxUses: toSafeInt(invite.maxUses),
      temporary: Boolean(invite.temporary),
      createdTimestamp: Number.isFinite(invite.createdTimestamp) ? invite.createdTimestamp : null,
    };
  }

  buildInviteMap(invites) {
    const map = new Map();
    if (!invites?.values) {
      return map;
    }

    for (const invite of invites.values()) {
      const snapshot = this.buildInviteSnapshot(invite);
      if (snapshot?.code) {
        map.set(snapshot.code, snapshot);
      }
    }

    return map;
  }

  async fetchInvites(guild, { force = false } = {}) {
    if (!guild) {
      return null;
    }

    const now = Date.now();
    const last = this.lastFetchAt.get(guild.id) ?? 0;
    if (!force && now - last < this.cooldownMs) {
      return null;
    }

    try {
      const invites = await guild.invites.fetch();
      this.lastFetchAt.set(guild.id, now);
      return invites;
    } catch (error) {
      const retryAfter = error?.rawError?.retry_after ?? error?.retry_after ?? null;
      if (error?.status === 429 || error?.code === 429 || retryAfter) {
        this.lastFetchAt.set(guild.id, now + Math.ceil(Number(retryAfter) * 1000 || this.cooldownMs));
      } else {
        this.lastFetchAt.set(guild.id, now);
      }
      return null;
    }
  }

  async fetchVanitySnapshot(guild) {
    if (!guild || typeof guild.fetchVanityData !== 'function') {
      return null;
    }

    try {
      const vanity = await guild.fetchVanityData();
      const code = String(vanity?.code ?? guild.vanityURLCode ?? '').trim();
      if (!code) {
        return null;
      }

      return {
        code,
        uses: Number.isFinite(Number(vanity?.uses)) ? Number(vanity.uses) : null,
      };
    } catch {
      const fallbackCode = String(guild.vanityURLCode ?? '').trim();
      if (!fallbackCode) {
        return null;
      }

      return {
        code: fallbackCode,
        uses: null,
      };
    }
  }

  async fetchGuildState(guild, { force = false } = {}) {
    if (!guild) {
      return null;
    }

    const previous = this.getGuildState(guild.id);
    const invites = await this.fetchInvites(guild, { force }).catch(() => null);
    const vanity = await this.fetchVanitySnapshot(guild).catch(() => previous.vanity ?? null);

    return {
      invites: invites ? this.buildInviteMap(invites) : new Map(previous.invites),
      vanity: vanity ?? previous.vanity ?? null,
      updatedAt: Date.now(),
    };
  }

  async init() {
    const guilds = this.client.guilds.cache.values();
    for (const guild of guilds) {
      await this.syncGuildInvites(guild).catch(() => {});
    }
  }

  async syncGuildInvites(guild) {
    if (!guild) {
      return;
    }

    const state = await this.fetchGuildState(guild, { force: true });
    if (!state) {
      return;
    }

    this.cache.set(guild.id, state);
    await this.backfillFromInvites(guild.id, state.invites).catch(() => {});
  }

  async handleInviteCreate(invite) {
    if (!invite?.guild) {
      return;
    }

    await this.queueGuildTask(invite.guild.id, async () => {
      const state = this.cloneState(this.getGuildState(invite.guild.id));
      const snapshot = this.buildInviteSnapshot(invite);
      if (snapshot?.code) {
        state.invites.set(snapshot.code, snapshot);
      }
      state.updatedAt = Date.now();
      this.cache.set(invite.guild.id, state);
    });
  }

  rememberDeletedInvite(guildId, snapshot) {
    if (!guildId || !snapshot?.code) {
      return;
    }

    const bucket = this.recentDeletedInvites.get(guildId) ?? new Map();
    bucket.set(snapshot.code, {
      snapshot: cloneInviteSnapshot(snapshot),
      deletedAt: Date.now(),
    });
    this.recentDeletedInvites.set(guildId, bucket);
    this.pruneRecentDeletedInvites(guildId);
  }

  pruneRecentDeletedInvites(guildId) {
    const bucket = this.recentDeletedInvites.get(guildId);
    if (!bucket) {
      return;
    }

    const cutoff = Date.now() - this.recentDeleteWindowMs;
    for (const [code, entry] of bucket.entries()) {
      if (!entry || entry.deletedAt < cutoff) {
        bucket.delete(code);
      }
    }

    if (!bucket.size) {
      this.recentDeletedInvites.delete(guildId);
    }
  }

  async handleInviteDelete(invite) {
    if (!invite?.guild) {
      return;
    }

    await this.queueGuildTask(invite.guild.id, async () => {
      const state = this.cloneState(this.getGuildState(invite.guild.id));
      const cachedSnapshot = state.invites.get(invite.code) ?? this.buildInviteSnapshot(invite);
      if (cachedSnapshot?.code) {
        this.rememberDeletedInvite(invite.guild.id, cachedSnapshot);
        state.invites.delete(cachedSnapshot.code);
      }
      state.updatedAt = Date.now();
      this.cache.set(invite.guild.id, state);
    });
  }

  async backfillFromInvites(guildId, invites) {
    const totalsByInviter = new Map();
    const inviteValues = invites instanceof Map ? invites.values() : invites?.values?.() ?? [];

    for (const invite of inviteValues) {
      const snapshot = invite?.code ? invite : this.buildInviteSnapshot(invite);
      const inviterId = snapshot?.inviterId;
      if (!inviterId) {
        continue;
      }

      const classified = this.classifySource(snapshot, null, { sourceType: 'normal' });
      if (classified.sourceType !== 'normal') {
        continue;
      }

      const current = totalsByInviter.get(inviterId) ?? 0;
      totalsByInviter.set(inviterId, current + toSafeInt(snapshot.uses));
    }

    if (!totalsByInviter.size) {
      return;
    }

    const db = await initDatabase();
    for (const [inviterId, uses] of totalsByInviter.entries()) {
      await db.run(
        `
          INSERT INTO invite_stats (guild_id, inviter_id, joins, leaves, fake, bonus)
          VALUES (?, ?, ?, 0, 0, 0)
          ON CONFLICT(guild_id, inviter_id)
          DO UPDATE SET joins = CASE WHEN invite_stats.joins < excluded.joins THEN excluded.joins ELSE invite_stats.joins END
        `,
        guildId,
        inviterId,
        uses,
      );
    }
  }

  classifySource(snapshot, vanitySnapshot = null, options = {}) {
    const sourceType = options.sourceType ?? 'normal';
    const inviteCode = snapshot?.code ?? vanitySnapshot?.code ?? null;
    const inviteCodeLower = inviteCode ? inviteCode.toLowerCase() : null;
    const inviterId = snapshot?.inviterId ?? null;

    let resolvedType = sourceType;
    if (resolvedType === 'normal') {
      if (inviteCodeLower && this.disboardInviteCodes.has(inviteCodeLower)) {
        resolvedType = 'disboard';
      } else if (inviterId && this.disboardInviterIds.has(inviterId)) {
        resolvedType = 'disboard';
      }
    }

    let sourceLabel = options.sourceLabel ?? null;
    if (!sourceLabel) {
      switch (resolvedType) {
        case 'vanity':
          sourceLabel = inviteCode ? `discord.gg/${inviteCode} (vanity link)` : 'Vanity link';
          break;
        case 'disboard':
          sourceLabel = inviteCode ? `Disboard - discord.gg/${inviteCode}` : 'Disboard';
          break;
        case 'expired':
          sourceLabel = inviteCode
            ? `Egyszer használatos meghívó - discord.gg/${inviteCode}`
            : 'Egyszer használatos meghívó';
          break;
        case 'normal':
          sourceLabel = inviteCode ? `discord.gg/${inviteCode}` : 'Egyéni meghívó';
          break;
        default:
          sourceLabel = 'Nem sikerült egyértelműen beazonosítani';
          break;
      }
    }

    return {
      sourceType: resolvedType,
      sourceLabel,
      inviteCode,
      inviterId,
      inviterTag: snapshot?.inviterTag ?? null,
    };
  }

  buildPendingAttributions(previousState, currentState) {
    const attributions = [];

    for (const [code, snapshot] of currentState.invites.entries()) {
      const previousUses = toSafeInt(previousState.invites.get(code)?.uses);
      const currentUses = toSafeInt(snapshot.uses);
      const diff = currentUses - previousUses;
      if (diff <= 0) {
        continue;
      }

      const classified = this.classifySource(snapshot, currentState.vanity, { sourceType: 'normal' });
      for (let index = 0; index < diff; index += 1) {
        attributions.push({ ...classified });
      }
    }

    const previousVanityUses = Number(previousState.vanity?.uses);
    const currentVanityUses = Number(currentState.vanity?.uses);
    if (Number.isFinite(previousVanityUses) && Number.isFinite(currentVanityUses) && currentVanityUses > previousVanityUses) {
      const diff = currentVanityUses - previousVanityUses;
      const classified = this.classifySource(null, currentState.vanity, { sourceType: 'vanity' });
      for (let index = 0; index < diff; index += 1) {
        attributions.push({ ...classified });
      }
    }

    return attributions;
  }

  resolveDeletedInviteAttribution(guildId, previousState, currentState) {
    this.pruneRecentDeletedInvites(guildId);
    const recentDeleted = this.recentDeletedInvites.get(guildId);
    if (!recentDeleted?.size) {
      return null;
    }

    const candidates = [];
    for (const [code, snapshot] of previousState.invites.entries()) {
      if (currentState.invites.has(code)) {
        continue;
      }

      const deletedEntry = recentDeleted.get(code);
      if (!deletedEntry?.snapshot) {
        continue;
      }

      const maxUses = toSafeInt(snapshot.maxUses);
      const likelyConsumed = (maxUses > 0 && toSafeInt(snapshot.uses) + 1 >= maxUses) || snapshot.temporary;
      if (!likelyConsumed) {
        continue;
      }

      candidates.push(deletedEntry.snapshot);
    }

    if (candidates.length !== 1) {
      return null;
    }

    recentDeleted.delete(candidates[0].code);
    if (!recentDeleted.size) {
      this.recentDeletedInvites.delete(guildId);
    }

    return this.classifySource(candidates[0], currentState.vanity, { sourceType: 'expired' });
  }

  // Egy lekérdezés több új belépőt is mutathat (egyszerre érkeztek); a többi forrás a következő belépőkre vár. Aki már a
  // lekérdezés után lépett be, annak a meghívója nem lehetett benne: a maradék ilyenkor elavult, és eldobjuk. (Enélkül egy
  // sikertelen lekérdezés után minden további belépő az előtte lévő forrását kapta volna, a következő újraindulásig.)
  takePendingAttribution(member) {
    const guildId = member.guild.id;
    const pending = this.pendingAttributions.get(guildId);
    if (!pending) return null;
    const joinedAt = member.joinedTimestamp ?? Date.now();
    if (joinedAt > pending.detectedAt + PENDING_CLOCK_SKEW_MS) {
      this.pendingAttributions.delete(guildId);
      return null;
    }
    const source = pending.sources.shift();
    if (!pending.sources.length) this.pendingAttributions.delete(guildId);
    return source;
  }

  setPendingAttributions(guildId, sources, detectedAt) {
    if (sources.length > 0) {
      this.pendingAttributions.set(guildId, { sources, detectedAt });
    } else {
      this.pendingAttributions.delete(guildId);
    }
  }

  async saveMemberSource(member, source) {
    if (!member?.guild?.id || !member?.id || !source) {
      return;
    }

    const db = await initDatabase();
    const now = Date.now();
    const trackedSourceType = String(source.sourceType ?? 'unknown').trim().toLowerCase() || 'unknown';
    const inviterId = source.inviterId ?? null;
    const shouldCountInviterStats = trackedSourceType === 'normal' && Boolean(inviterId);

    await db.run(
      `
        INSERT INTO invite_member_sources (guild_id, member_id, source_type, source_label, invite_code, inviter_id, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, member_id)
        DO UPDATE SET
          source_type = excluded.source_type,
          source_label = excluded.source_label,
          invite_code = excluded.invite_code,
          inviter_id = excluded.inviter_id,
          joined_at = excluded.joined_at
      `,
      member.guild.id,
      member.id,
      trackedSourceType,
      source.sourceLabel ?? null,
      source.inviteCode ?? null,
      inviterId,
      now,
    );

    if (!shouldCountInviterStats) {
      await db.run(
        `
          DELETE FROM invite_members
          WHERE guild_id = ? AND member_id = ?
        `,
        member.guild.id,
        member.id,
      );
      return;
    }

    await db.run(
      `
        INSERT INTO invite_stats (guild_id, inviter_id, joins, leaves, fake, bonus)
        VALUES (?, ?, 1, 0, 0, 0)
        ON CONFLICT(guild_id, inviter_id)
        DO UPDATE SET joins = joins + 1
      `,
      member.guild.id,
      inviterId,
    );

    await db.run(
      `
        INSERT INTO invite_members (guild_id, member_id, inviter_id, joined_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(guild_id, member_id)
        DO UPDATE SET inviter_id = excluded.inviter_id, joined_at = excluded.joined_at
      `,
      member.guild.id,
      member.id,
      inviterId,
      now,
    );
  }

  // Serializes any per-guild task (member-join lookups, invite create/delete cache updates)
  // against this.cache mutations for that guild. handleInviteCreate/handleInviteDelete used to
  // run outside this queue: each read-modify-wrote this.cache independently, so an invite
  // create/delete landing while a member-join lookup's slow fetchGuildState() await was still
  // in flight could get silently discarded when that lookup's own (now-stale) currentState was
  // written back afterward. Routing every guild-cache mutation through one queue means each
  // task always starts from the state the previous one actually left behind.
  async queueGuildTask(guildId, task) {
    if (!guildId) {
      return null;
    }

    const previous = this.memberQueues.get(guildId) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(task);

    this.memberQueues.set(guildId, next);

    try {
      return await next;
    } finally {
      if (this.memberQueues.get(guildId) === next) {
        this.memberQueues.delete(guildId);
      }
    }
  }

  async queueMemberJoin(member, task) {
    const guildId = member?.guild?.id;
    if (!guildId) {
      return null;
    }

    return this.queueGuildTask(guildId, task);
  }

  getMemberLookupKey(guildId, memberId) {
    if (!guildId || !memberId) {
      return null;
    }
    return `${guildId}:${memberId}`;
  }

  trackMemberSourceLookup(guildId, memberId, promise) {
    const key = this.getMemberLookupKey(guildId, memberId);
    if (!key || !promise || typeof promise.finally !== 'function') {
      return promise;
    }

    this.memberSourceLookups.set(key, promise);
    // A finally() új láncot ad: ha a keresés hibával zárul (pl. lassú adatbázis), ez a lánc is hibás lenne, és mivel senki
    // nem várja meg, „Unhandled rejection” lenne belőle. A hibát a hívó kezeli (a visszaadott promise-on), itt csak takarítunk.
    promise
      .finally(() => {
        if (this.memberSourceLookups.get(key) === promise) {
          this.memberSourceLookups.delete(key);
        }
      })
      .catch(() => {});
    return promise;
  }

  async waitForMemberSource(guildId, memberId, timeoutMs = 6000) {
    const key = this.getMemberLookupKey(guildId, memberId);
    if (!key) {
      return null;
    }

    const pending = this.memberSourceLookups.get(key);
    if (!pending) {
      return null;
    }

    const safeTimeout = Number.isFinite(timeoutMs) ? Math.max(250, Math.trunc(timeoutMs)) : 6000;
    const timeoutPromise = new Promise((resolve) => {
      setTimeout(() => resolve(null), safeTimeout);
    });

    return Promise.race([
      pending.catch(() => null),
      timeoutPromise,
    ]);
  }

  async handleMemberAdd(member) {
    if (!member?.guild) {
      return null;
    }

    const lookupPromise = this.queueMemberJoin(member, async () => {
      const guildId = member.guild.id;
      const waiting = this.takePendingAttribution(member);
      if (waiting) {
        await this.saveMemberSource(member, waiting);
        return waiting;
      }

      const previousState = this.cloneState(this.getGuildState(guildId));
      const currentState = await this.fetchGuildState(member.guild, { force: true });
      if (!currentState) {
        const unknownSource = this.classifySource(null, previousState.vanity, { sourceType: 'unknown' });
        await this.saveMemberSource(member, unknownSource);
        return unknownSource;
      }

      this.cache.set(guildId, currentState);

      const detected = this.buildPendingAttributions(previousState, currentState);
      if (!detected.length) {
        const deletedInviteSource = this.resolveDeletedInviteAttribution(guildId, previousState, currentState);
        if (deletedInviteSource) {
          detected.push(deletedInviteSource);
        }
      }

      if (!detected.length) {
        const unknownSource = this.classifySource(null, currentState.vanity, { sourceType: 'unknown' });
        await this.saveMemberSource(member, unknownSource);
        return unknownSource;
      }

      const source = detected.shift();
      this.setPendingAttributions(guildId, detected, currentState.updatedAt);
      await this.saveMemberSource(member, source);
      return source;
    });

    return this.trackMemberSourceLookup(member.guild.id, member.id, lookupPromise);
  }

  // A kilépési napló ebből olvas, ha a forrás sorát már töröltük, mire odaér.
  rememberDepartedSource(guildId, memberId, row) {
    const now = Date.now();
    for (const [key, entry] of this.departedSources) {
      if (now - entry.at > DEPARTED_SOURCE_TTL_MS) this.departedSources.delete(key);
    }
    this.departedSources.set(`${guildId}:${memberId}`, {
      at: now,
      source: {
        sourceType: row.sourceType ?? null,
        inviteCode: row.inviteCode ?? null,
        inviterId: row.inviterId ?? null,
      },
    });
  }

  getDepartedSource(guildId, memberId) {
    const entry = this.departedSources.get(`${guildId}:${memberId}`);
    return entry && Date.now() - entry.at <= DEPARTED_SOURCE_TTL_MS ? entry.source : null;
  }

  // Egy meghívó összes élő kódjának használata (ugyanaz a szám, amit a /invites mutat).
  getInviterUses(guildId, inviterId) {
    const invites = this.cache.get(guildId)?.invites;
    if (!invites || !inviterId) return null;
    let uses = 0;
    let found = false;
    for (const snapshot of invites.values()) {
      if (snapshot.inviterId !== inviterId) continue;
      uses += toSafeInt(snapshot.uses);
      found = true;
    }
    return found ? uses : null;
  }

  async handleMemberRemove(member) {
    const guild = member.guild;
    if (!guild) {
      return;
    }

    const db = await initDatabase();
    const sourceRow = await db.get(
      `
        SELECT source_type AS sourceType,
               invite_code AS inviteCode,
               inviter_id AS inviterId
        FROM invite_member_sources
        WHERE guild_id = ? AND member_id = ?
      `,
      guild.id,
      member.id,
    );
    if (sourceRow) {
      this.rememberDepartedSource(guild.id, member.id, sourceRow);
    }

    let inviterId = sourceRow?.inviterId ?? null;
    let shouldCountLeave = sourceRow?.sourceType === 'normal' && Boolean(inviterId);

    if (!inviterId) {
      const legacyRow = await db.get(
        `
          SELECT inviter_id AS inviterId
          FROM invite_members
          WHERE guild_id = ? AND member_id = ?
        `,
        guild.id,
        member.id,
      );
      inviterId = legacyRow?.inviterId ?? null;
      shouldCountLeave = Boolean(inviterId);
    }

    if (shouldCountLeave && inviterId) {
      await db.run(
        `
          INSERT INTO invite_stats (guild_id, inviter_id, joins, leaves, fake, bonus)
          VALUES (?, ?, 0, 1, 0, 0)
          ON CONFLICT(guild_id, inviter_id)
          DO UPDATE SET leaves = leaves + 1
        `,
        guild.id,
        inviterId,
      );
    }

    await db.run(
      `
        DELETE FROM invite_members
        WHERE guild_id = ? AND member_id = ?
      `,
      guild.id,
      member.id,
    );

    await db.run(
      `
        DELETE FROM invite_member_sources
        WHERE guild_id = ? AND member_id = ?
      `,
      guild.id,
      member.id,
    );
  }
}

module.exports = InviteTracker;
