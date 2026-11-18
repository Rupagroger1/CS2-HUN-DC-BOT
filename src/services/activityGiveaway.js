// Aktivitási nyereményjáték: jelentkezni csak az tud, aki a kihirdetés óta összegyűjtötte a megadott aktivitási pontot.
//
// Pont: 1 üzenet = 1 pont, 3 perc voice = 1 pont.
// - Üzenet: az XP szabályai szerint érvényes üzenet (legalább 8 karakter, 10 percen belül nem ismétlés, 20 mp-enként
//   csak egy számít). A válasz-üzenet (reply) is számít. A számlálás memóriában megy, percenként mentjük az app_state-be;
//   egy újraindítás legfeljebb az utolsó perc üzeneteit veszítheti el.
// - Voice: a user_stats.voice_seconds növekedése a kihirdetés óta. Ez csak az XP-t érő voice-időt tartalmazza (nem
//   némítva, nem egyedül, nem AFK-ban). A kihirdetéskor mindenki állását elmentjük (külön app_state kulcs).
// Jegyek: a küszöb minden többszöröse egy jegy (100 pont = 1, 200 = 2, 300 = 3), legfeljebb 3. A jegyeket a sorsoláskor
// számoljuk; a végső állás bekerül az állapotba, az újrasorsolás és a jelentkezőlista ezt használja.
// Feltétel még: legalább 30 napos Discord-fiók. A sorsoláskor a szerverről kilépett jelentkező kimarad.
// Meghívás: aki már bent van (megvan a 100 pontja), minden érvényes meghívottjáért +1 jegyet kap, legfeljebb +2-t.
// Érvényes a meghívott, ha az event alatt lépett be a meghívó linkjén (invite_members, az inviteTracker írja), még a
// szerveren van, a fiókja a belépésekor legalább 30 napos, nem visszatérő tag (nem volt a szerveren és nem voice-ozott
// korábban), és maga is legalább 20 pontot gyűjtött az event alatt. Így a kamu fiókokkal való „meghívás” nem éri meg.
//
// Az adatbázis szerkezete nem változik: minden az app_state táblában van (giveaway_activity:<id>, giveaway_activity_base:<id>).
const crypto = require('node:crypto');
const { MessageType, SnowflakeUtil } = require('discord.js');
// A modulon át hívjuk (nem kicsomagolva), hogy a próba adatbázis-hibát tudjon szimulálni.
const database = require('../database');

const STATE_VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_VOICE_SECONDS_PER_POINT = 180;
const DEFAULT_MAX_TICKETS = 3;
const DEFAULT_MIN_ACCOUNT_AGE_MS = 30 * DAY_MS;
const DEFAULT_FLUSH_INTERVAL_MS = 60_000;
const DEFAULT_INVITE_BONUS_MAX = 2;
const DEFAULT_INVITE_MIN_POINTS = 20;
const IN_CHUNK = 200;
const DEFAULT_RULES = { minLength: 8, cooldownMs: 20_000, duplicateWindowMs: 600_000 };
const COUNTED_MESSAGE_TYPES = new Set([MessageType.Default, MessageType.Reply]);
const USER_ID = /^\d{15,22}$/;

const stateKey = (giveawayId) => `giveaway_activity:${giveawayId}`;
const baseKey = (giveawayId) => `giveaway_activity_base:${giveawayId}`;

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function positiveOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function normalizeUserCounts(raw) {
  const counts = {};
  if (!raw || typeof raw !== 'object') return counts;
  for (const [userId, value] of Object.entries(raw)) {
    if (USER_ID.test(userId) && toCount(value) > 0) counts[userId] = toCount(value);
  }
  return counts;
}

function normalizeFinal(raw) {
  if (!raw || typeof raw !== 'object' || !raw.standings || typeof raw.standings !== 'object') return null;
  const standings = {};
  for (const [userId, entry] of Object.entries(raw.standings)) {
    if (!USER_ID.test(userId)) continue;
    standings[userId] = {
      points: toCount(entry?.points),
      messages: toCount(entry?.messages),
      voiceSeconds: toCount(entry?.voiceSeconds),
      tickets: toCount(entry?.tickets),
      activityTickets: toCount(entry?.activityTickets ?? entry?.tickets),
      inviteTickets: toCount(entry?.inviteTickets),
      invitees: Array.isArray(entry?.invitees) ? entry.invitees.map(String).filter((id) => USER_ID.test(id)) : [],
    };
  }
  return { at: toCount(raw.at), standings };
}

// Tárolt állapotból teljes állapot. Ha a kulcs létezik, mindig aktivitási nyereményjátéknak tekintjük (egy sérült érték
// se tegye feltétel nélkülivé), a hiányzó beállítások az alapértéket kapják.
function normalizeState(raw, giveawayId) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    v: STATE_VERSION,
    giveawayId: Number(giveawayId),
    guildId: String(raw.guildId ?? ''),
    startedAt: toCount(raw.startedAt),
    endTime: positiveOr(raw.endTime, Number.MAX_SAFE_INTEGER),
    minPoints: positiveOr(raw.minPoints, 100),
    voiceSecondsPerPoint: positiveOr(raw.voiceSecondsPerPoint, DEFAULT_VOICE_SECONDS_PER_POINT),
    maxTickets: positiveOr(raw.maxTickets, DEFAULT_MAX_TICKETS),
    minAccountAgeMs: toCount(raw.minAccountAgeMs ?? DEFAULT_MIN_ACCOUNT_AGE_MS),
    inviteBonusMax: raw.inviteBonusMax === undefined ? DEFAULT_INVITE_BONUS_MAX : toCount(raw.inviteBonusMax),
    inviteMinPoints: positiveOr(raw.inviteMinPoints, DEFAULT_INVITE_MIN_POINTS),
    messages: normalizeUserCounts(raw.messages),
    final: normalizeFinal(raw.final),
    // A nyereményjátékot visszavonták (törölték a posztját): a számlálás leáll, sorsolás nincs.
    cancelledAt: toCount(raw.cancelledAt) || null,
    // Kik kaptak már privát emlékeztetőt, hogy megvan a pontjuk (userId -> mikor); services/eventJoinReminder.js.
    joinReminders: normalizeUserCounts(raw.joinReminders),
  };
}

// A pontokért járó jegyek (a meghívásért járók nélkül).
function ticketsFor(state, points) {
  if (points < state.minPoints) return 0;
  return Math.min(state.maxTickets, Math.floor(points / state.minPoints));
}

function chunks(list, size = IN_CHUNK) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const INVITE_REASONS = {
  young: (state) => `túl friss fiók (${Math.round(state.minAccountAgeMs / DAY_MS)} napnál fiatalabb volt a belépésekor)`,
  returning: () => 'korábban már tag volt',
  inactive: (state, invite) => `még csak ${invite.points} / ${state.inviteMinPoints} pontja van`,
};

// Pl. 6480 mp -> „1 óra 48 perc”, 300 mp -> „5 perc”.
function formatVoice(seconds) {
  const totalMinutes = Math.floor(toCount(seconds) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours && minutes) return `${hours} óra ${minutes} perc`;
  if (hours) return `${hours} óra`;
  return `${minutes} perc`;
}

function accountCreatedAt(user) {
  const created = Number(user?.createdTimestamp);
  if (Number.isFinite(created) && created > 0) return created;
  try {
    return Number(SnowflakeUtil.timestampFrom(String(user?.id ?? '')));
  } catch {
    return 0;
  }
}

const unix = (ms) => Math.floor(ms / 1000);

class ActivityGiveaways {
  constructor({ rules = {}, flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS, warn = (text) => console.warn(text) } = {}) {
    this.rules = {
      minLength: positiveOr(rules.minLength, DEFAULT_RULES.minLength),
      cooldownMs: Number.isFinite(Number(rules.cooldownMs)) ? Math.max(0, Number(rules.cooldownMs)) : DEFAULT_RULES.cooldownMs,
      duplicateWindowMs: Number.isFinite(Number(rules.duplicateWindowMs))
        ? Math.max(0, Number(rules.duplicateWindowMs))
        : DEFAULT_RULES.duplicateWindowMs,
    };
    this.flushIntervalMs = flushIntervalMs;
    this.warn = warn;
    this.states = new Map(); // giveawayId -> állapot (csak a sikeresen betöltött vagy most létrehozott)
    this.plain = new Set(); // feltétel nélküli nyereményjátékok azonosítói
    this.loading = new Map();
    this.bases = new Map(); // giveawayId -> { userId: voice_seconds a kihirdetéskor }
    this.dirty = new Set();
    this.retryIds = new Set();
    this.lastSeen = new Map(); // `${guildId}:${userId}` -> { text, at }
    this.lastCountedAt = new Map();
    this.timer = null;
    this.flushInflight = null;
    this.summaries = new Map(); // giveawayId -> a jelentkezők jegyei (a /event esélyszámításához, 1 percig)
    this.rankings = new Map(); // giveawayId -> mindenki pontja (a /event helyezéséhez, 1 percig)
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, this.flushIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    for (const giveawayId of [...this.retryIds]) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await this.resolve(giveawayId).then(() => true, () => false);
      if (ok) this.retryIds.delete(giveawayId);
    }
    this.pruneMessageMemory();
    await this.flush();
  }

  // Induláskor: ha a betöltés nem sikerül (adatbázis-kiesés), a percenkénti körben újrapróbáljuk.
  async load(giveawayId) {
    try {
      await this.resolve(giveawayId);
    } catch (error) {
      this.retryIds.add(Number(giveawayId));
      this.warn(`giveaway: az aktivitási feltétel betöltése sikertelen (${giveawayId}), újrapróbálom: ${error.message}`);
    }
  }

  peek(giveawayId) {
    return this.states.get(Number(giveawayId)) ?? null;
  }

  // Az aktivitási állapot, vagy null, ha a nyereményjátéknak nincs feltétele. Adatbázis-hibánál kivételt dob: ilyenkor
  // nem szabad feltétel nélküli nyereményjátéknak tekinteni.
  async resolve(giveawayId) {
    const id = Number(giveawayId);
    if (this.states.has(id)) return this.states.get(id);
    if (this.plain.has(id)) return null;
    if (!this.loading.has(id)) {
      const pending = database.getJsonState(stateKey(id))
        .then((raw) => {
          const state = normalizeState(raw, id);
          if (state) this.states.set(id, state);
          else this.plain.add(id);
          return state;
        })
        .finally(() => this.loading.delete(id));
      this.loading.set(id, pending);
    }
    return this.loading.get(id);
  }

  // Új aktivitási nyereményjáték: mindenki mostani voice-állása a kiindulópont. Előbb a kiindulópont kerül mentésre,
  // így ha az állapot létezik, a kiindulópont is.
  async create(giveaway, { minPoints, now = Date.now() } = {}) {
    const id = Number(giveaway.id);
    const db = await database.initDatabase();
    const rows = await db.all(
      `
        SELECT user_id AS userId, voice_seconds AS voiceSeconds
        FROM user_stats
        WHERE guild_id = ? AND voice_seconds > 0
      `,
      giveaway.guild_id,
    );
    const voice = {};
    for (const row of rows ?? []) {
      const userId = String(row?.userId ?? '');
      if (USER_ID.test(userId) && toCount(row.voiceSeconds) > 0) voice[userId] = toCount(row.voiceSeconds);
    }
    await database.setJsonState(baseKey(id), { v: STATE_VERSION, voice });
    const state = normalizeState({
      guildId: giveaway.guild_id,
      startedAt: now,
      endTime: Number(giveaway.end_time),
      minPoints,
      voiceSecondsPerPoint: DEFAULT_VOICE_SECONDS_PER_POINT,
      maxTickets: DEFAULT_MAX_TICKETS,
      minAccountAgeMs: DEFAULT_MIN_ACCOUNT_AGE_MS,
      inviteBonusMax: DEFAULT_INVITE_BONUS_MAX,
      inviteMinPoints: DEFAULT_INVITE_MIN_POINTS,
      messages: {},
      final: null,
      joinReminders: {},
    }, id);
    await database.setJsonState(stateKey(id), state);
    this.bases.set(id, voice);
    this.states.set(id, state);
    this.plain.delete(id);
    return state;
  }

  async getBase(giveawayId) {
    const id = Number(giveawayId);
    if (this.bases.has(id)) return this.bases.get(id);
    const raw = await database.getJsonState(baseKey(id));
    if (!raw || typeof raw !== 'object') {
      throw new Error(`hiányzik az aktivitási nyereményjáték kiindulópontja (#${id})`);
    }
    const voice = normalizeUserCounts(raw.voice);
    this.bases.set(id, voice);
    return voice;
  }

  isOpen(state, now = Date.now()) {
    return Boolean(state) && !state.final && !state.cancelledAt && now >= state.startedAt && now < state.endTime;
  }

  // Egy átengedett (spam- és meghívószűrőn túljutott) üzenet. Igaz, ha legalább egy nyereményjátékban pontot ért.
  noteMessage(message, now = Date.now()) {
    if (!this.states.size) return false;
    const guildId = message?.guild?.id ?? message?.guildId ?? null;
    const userId = message?.author?.id ?? null;
    if (!guildId || !userId || message.author.bot) return false;
    const open = [...this.states.values()].filter((state) => state.guildId === String(guildId) && this.isOpen(state, now));
    if (!open.length) return false;
    if (message.mentions?.everyone || !COUNTED_MESSAGE_TYPES.has(message.type)) return false;

    const text = String(message.content ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (text.length < this.rules.minLength) return false;
    const key = `${guildId}:${userId}`;
    const previous = this.lastSeen.get(key);
    if (previous && previous.text === text && now - previous.at < this.rules.duplicateWindowMs) return false;
    this.lastSeen.set(key, { text, at: now });
    const lastCounted = this.lastCountedAt.get(key);
    if (Number.isFinite(lastCounted) && now - lastCounted < this.rules.cooldownMs) return false;
    this.lastCountedAt.set(key, now);

    for (const state of open) {
      state.messages[String(userId)] = toCount(state.messages[String(userId)]) + 1;
      this.dirty.add(state.giveawayId);
    }
    return true;
  }

  pruneMessageMemory(now = Date.now()) {
    const keepMs = Math.max(this.rules.duplicateWindowMs, this.rules.cooldownMs);
    for (const [key, entry] of this.lastSeen) {
      if (now - entry.at >= keepMs) this.lastSeen.delete(key);
    }
    for (const [key, at] of this.lastCountedAt) {
      if (now - at >= keepMs) this.lastCountedAt.delete(key);
    }
  }

  // Csak a saját aktivitás (üzenet + voice) pontjai.
  buildPoints(state, base, userId, currentVoiceSeconds) {
    const id = String(userId);
    const voiceSeconds = Math.max(0, toCount(currentVoiceSeconds) - toCount(base[id]));
    const voicePoints = Math.floor(voiceSeconds / state.voiceSecondsPerPoint);
    const messages = toCount(state.messages[id]);
    return { userId: id, messages, voiceSeconds, voicePoints, points: messages + voicePoints };
  }

  // Teljes állás: pontok, a pontokért és a meghívásért járó jegyek, a meghívottak (érvényesek és a még nem érvényesek okkal).
  buildStanding(state, base, userId, currentVoiceSeconds, invites = []) {
    const standing = this.buildPoints(state, base, userId, currentVoiceSeconds);
    const valid = invites.filter((invite) => invite.valid);
    const activityTickets = ticketsFor(state, standing.points);
    const inviteTickets = activityTickets > 0 ? Math.min(state.inviteBonusMax, valid.length) : 0;
    return {
      ...standing,
      activityTickets,
      inviteTickets,
      tickets: activityTickets + inviteTickets,
      invitees: valid.map((invite) => invite.userId),
      invites,
    };
  }

  // Az event alatt meghívott, még a szerveren lévő tagok meghívónként: Map(inviterId -> [meghívott]). Minden meghívottnál:
  // érvényes-e, és ha nem, miért (fiatal fiók, visszatérő tag, kevés pont).
  async loadInvites(state, base, inviterIds = null) {
    const db = await database.initDatabase();
    const params = [state.guildId, state.startedAt, state.endTime];
    let sql = `
      SELECT inviter_id AS inviterId, member_id AS memberId, joined_at AS joinedAt
      FROM invite_members
      WHERE guild_id = ? AND joined_at >= ? AND joined_at < ?`;
    if (inviterIds && inviterIds.length === 1) {
      sql += ' AND inviter_id = ?';
      params.push(String(inviterIds[0]));
    }
    const wanted = inviterIds ? new Set(inviterIds.map(String)) : null;
    const rows = (await db.all(sql, ...params) ?? [])
      .filter((row) => USER_ID.test(String(row.memberId)) && String(row.memberId) !== String(row.inviterId))
      .filter((row) => !wanted || wanted.has(String(row.inviterId)));
    const byInviter = new Map();
    if (!rows.length || state.inviteBonusMax <= 0) return byInviter;

    const memberIds = [...new Set(rows.map((row) => String(row.memberId)))];
    const firstJoined = new Map();
    const voice = new Map();
    for (const chunk of chunks(memberIds)) {
      const marks = chunk.map(() => '?').join(', ');
      // eslint-disable-next-line no-await-in-loop
      const lifecycle = await db.all(
        `SELECT user_id AS userId, first_joined_at AS firstJoinedAt FROM member_lifecycle WHERE guild_id = ? AND user_id IN (${marks})`,
        state.guildId,
        ...chunk,
      );
      for (const row of lifecycle ?? []) firstJoined.set(String(row.userId), Number(row.firstJoinedAt) || null);
      // eslint-disable-next-line no-await-in-loop
      const stats = await db.all(
        `SELECT user_id AS userId, voice_seconds AS voiceSeconds FROM user_stats WHERE guild_id = ? AND user_id IN (${marks})`,
        state.guildId,
        ...chunk,
      );
      for (const row of stats ?? []) voice.set(String(row.userId), row.voiceSeconds);
    }

    for (const row of rows) {
      const memberId = String(row.memberId);
      const joinedAt = Number(row.joinedAt);
      const points = this.buildPoints(state, base, memberId, voice.get(memberId)).points;
      let reason = null;
      if (accountCreatedAt({ id: memberId }) + state.minAccountAgeMs > joinedAt) reason = 'young';
      else if (toCount(base[memberId]) > 0 || (firstJoined.get(memberId) && firstJoined.get(memberId) < state.startedAt)) reason = 'returning';
      else if (points < state.inviteMinPoints) reason = 'inactive';
      const list = byInviter.get(String(row.inviterId)) ?? [];
      list.push({ userId: memberId, joinedAt, points, valid: !reason, reason });
      byInviter.set(String(row.inviterId), list);
    }
    return byInviter;
  }

  async standingOf(state, userId) {
    const base = await this.getBase(state.giveawayId);
    const db = await database.initDatabase();
    const row = await db.get(
      'SELECT voice_seconds AS voiceSeconds FROM user_stats WHERE guild_id = ? AND user_id = ?',
      state.guildId,
      String(userId),
    );
    const invites = await this.loadInvites(state, base, [String(userId)]);
    return this.buildStanding(state, base, userId, row?.voiceSeconds, invites.get(String(userId)) ?? []);
  }

  // Több tag állása egyszerre: { userId: állás }.
  async standingsOf(state, userIds) {
    const base = await this.getBase(state.giveawayId);
    const db = await database.initDatabase();
    const rows = await db.all(
      'SELECT user_id AS userId, voice_seconds AS voiceSeconds FROM user_stats WHERE guild_id = ? AND voice_seconds > 0',
      state.guildId,
    );
    const voice = new Map((rows ?? []).map((row) => [String(row.userId), row.voiceSeconds]));
    const invites = await this.loadInvites(state, base);
    const standings = {};
    for (const userId of userIds) {
      standings[String(userId)] = this.buildStanding(state, base, userId, voice.get(String(userId)), invites.get(String(userId)) ?? []);
    }
    return standings;
  }

  // A jelentkezők száma és jegyei (a /event esélyszámításához). Egy percig gyorsítótárazva, hogy a parancs sűrű
  // használata ne számolja újra minden alkalommal mindenki állását.
  async summary(state, entries, now = Date.now()) {
    const cached = this.summaries.get(state.giveawayId);
    if (cached && now - cached.at < 60_000 && cached.count === entries.length) return cached;
    const standings = await this.currentStandings(state, entries.map((entry) => String(entry.userId)));
    const tickets = {};
    let total = 0;
    for (const entry of entries) {
      const userId = String(entry.userId);
      tickets[userId] = Math.max(1, toCount(standings[userId]?.tickets));
      total += tickets[userId];
    }
    const result = { at: now, count: entries.length, total, tickets };
    this.summaries.set(state.giveawayId, result);
    return result;
  }

  // Mindenki pontja az event alatt (aki legalább 1 pontot gyűjtött), csökkenő sorrendben. Egy percig gyorsítótárazva.
  async ranking(state, now = Date.now()) {
    const cached = this.rankings.get(state.giveawayId);
    if (cached && now - cached.at < 60_000) return cached;
    const base = await this.getBase(state.giveawayId);
    const db = await database.initDatabase();
    const rows = await db.all(
      'SELECT user_id AS userId, voice_seconds AS voiceSeconds FROM user_stats WHERE guild_id = ? AND voice_seconds > 0',
      state.guildId,
    );
    const voice = new Map((rows ?? []).map((row) => [String(row.userId), row.voiceSeconds]));
    const candidates = new Set([...voice.keys(), ...Object.keys(state.messages)]);
    const list = [];
    for (const userId of candidates) {
      const { points } = this.buildPoints(state, base, userId, voice.get(userId));
      if (points > 0) list.push({ userId, points });
    }
    list.sort((left, right) => right.points - left.points || left.userId.localeCompare(right.userId));
    const result = { at: now, list };
    this.rankings.set(state.giveawayId, result);
    return result;
  }

  // Egy tag helyezése a pontgyűjtők között a friss pontszámával (a lista legfeljebb egy perces lehet).
  rankOf(ranking, userId, points) {
    if (!(points > 0)) return { rank: null, collectors: ranking.list.length };
    const others = ranking.list.filter((entry) => entry.userId !== String(userId));
    return {
      rank: 1 + others.filter((entry) => entry.points > points).length,
      collectors: others.length + 1,
    };
  }

  describeInviteReason(state, invite) {
    return INVITE_REASONS[invite.reason]?.(state, invite) ?? '';
  }

  // A tárolt végeredmény, vagy (még futó nyereményjátéknál) az élő állás a megadott tagokra.
  async currentStandings(state, userIds) {
    if (state.final) return state.final.standings;
    return this.standingsOf(state, userIds);
  }

  // Jelentkezés előtti ellenőrzés: { allowed, message, standing }. A már bent lévőt mindig átengedi.
  async checkJoin(state, user, { isEntered = async () => false, now = Date.now() } = {}) {
    const standing = await this.standingOf(state, user.id);
    const readyAt = accountCreatedAt(user) + state.minAccountAgeMs;
    const oldEnough = readyAt <= now;
    if (oldEnough && standing.points >= state.minPoints) return { allowed: true, standing };
    if (await isEntered()) return { allowed: true, standing };
    if (!oldEnough) {
      const days = Math.round(state.minAccountAgeMs / DAY_MS);
      const when = readyAt < state.endTime
        ? `A fiókod <t:${unix(readyAt)}:R> lesz elég régi, akkor már jelentkezhetsz (ha megvan a pontod).`
        : 'A fiókod a nyereményjáték végéig sajnos nem lesz elég régi.';
      return { allowed: false, standing, message: `⛔ Ehhez a nyereményjátékhoz legalább ${days} napos Discord-fiók kell. ${when}` };
    }
    return { allowed: false, standing, message: this.progressText(state, standing) };
  }

  progressText(state, standing) {
    const missing = Math.max(0, state.minPoints - standing.points);
    return [
      '🎯 **Még nem vagy bent a sorsolásban.**',
      `Pontjaid: **${standing.points} / ${state.minPoints}** (üzenet: ${standing.messages} pont · voice: ${standing.voicePoints} pont)`,
      `Még **${missing} pont** kell: pl. ${missing} üzenet vagy kb. ${formatVoice(missing * state.voiceSecondsPerPoint)} voice, vagy a kettő keverve.`,
      `A gyűjtés vége: <t:${unix(state.endTime)}:f> (<t:${unix(state.endTime)}:R>). Ha összejött, nyomd meg újra a gombot!`,
      `-# 1 pont = 1 üzenet (legalább ${this.rules.minLength} karakter, ${Math.round(this.rules.cooldownMs / 1000)} mp-enként egy számít) vagy ${Math.round(state.voiceSecondsPerPoint / 60)} perc voice (nem némítva, nem egyedül, nem AFK-ban).`,
    ].join('\n');
  }

  // Pl. „**3 jegy** (2 a pontokért + 1 meghívásért) · 300 pontnál +1 jegy”.
  ticketText(state, standing) {
    const activity = Math.max(1, toCount(standing.activityTickets ?? standing.tickets));
    const invite = toCount(standing.inviteTickets);
    const total = activity + invite;
    const parts = invite ? ` (${activity} a pontokért + ${invite} meghívásért)` : '';
    const hints = [];
    if (activity < state.maxTickets) hints.push(`${(activity + 1) * state.minPoints} pontnál +1 jegy`);
    if (state.inviteBonusMax > invite) hints.push(`minden aktív meghívott barátod +1 jegy (még ${state.inviteBonusMax - invite})`);
    if (!hints.length) return `**${total} jegy**${parts} (ez a maximum)`;
    return `**${total} jegy**${parts} · ${hints.join(', ')}`;
  }

  joinedText(state, standing) {
    return [
      '✅ **Bent vagy a sorsolásban!** 🎉',
      `Pontjaid most: **${standing.points}** → ${this.ticketText(state, standing)}.`,
      state.maxTickets > 1 ? '-# A jegyeket a sorsoláskor számolja a bot, úgyhogy érdemes tovább gyűjteni.' : null,
    ].filter(Boolean).join('\n');
  }

  alreadyInText(state, standing) {
    return [
      '✅ Már bent vagy a sorsolásban.',
      `Pontjaid most: **${standing.points}** → ${this.ticketText(state, standing)}.`,
    ].join('\n');
  }

  // A poszton megjelenő feltétel.
  ruleText(state) {
    const lines = [
      `**${state.minPoints} aktivitási pont** a kihirdetés óta`,
      `1 üzenet = 1 pont · ${Math.round(state.voiceSecondsPerPoint / 60)} perc voice = 1 pont`,
    ];
    if (state.maxTickets > 1) {
      const tiers = [];
      for (let tickets = 2; tickets <= state.maxTickets; tickets += 1) tiers.push(`${tickets * state.minPoints} pont = ${tickets} jegy`);
      lines.push(tiers.join(' · '));
    }
    if (state.inviteBonusMax > 0) {
      lines.push(`Meghívott barát, aki aktív lesz (min. ${state.inviteMinPoints} pont): +1 jegy (max. +${state.inviteBonusMax})`);
    }
    if (state.minAccountAgeMs > 0) lines.push(`Legalább ${Math.round(state.minAccountAgeMs / DAY_MS)} napos Discord-fiók`);
    lines.push('Az állásod és a toplista: **/event** (vagy **/toplista** → Event toplista)');
    return lines.join('\n');
  }

  shortRuleText(state) {
    const invite = state.inviteBonusMax > 0 ? ` · meghívás: +1 jegy/fő (max. +${state.inviteBonusMax})` : '';
    return `${state.minPoints} aktivitási pont · legfeljebb ${state.maxTickets} jegy${invite} · legalább ${Math.round(state.minAccountAgeMs / DAY_MS)} napos fiók`;
  }

  // A jelentkezési emlékeztető (privát üzenet) nyilvántartása: egy tag eventenként egyszer kapja meg.
  wasReminded(state, userId) {
    return toCount(state?.joinReminders?.[String(userId)]) > 0;
  }

  async markReminded(state, userIds, now = Date.now()) {
    for (const userId of userIds) state.joinReminders[String(userId)] = Math.max(1, Math.floor(now));
    this.dirty.add(state.giveawayId);
    await this.flushOne(state.giveawayId);
  }

  // Visszavonáskor (a poszt törlésekor): a számlálás leáll; a már gyűjtött pontok megmaradnak az állapotban.
  async cancel(giveawayId, now = Date.now()) {
    const state = await this.resolve(giveawayId);
    if (!state || state.final || state.cancelledAt) return;
    state.cancelledAt = now;
    this.dirty.add(state.giveawayId);
    await this.flushOne(state.giveawayId);
  }

  // Lezáráskor: a jelentkezők végső állása bekerül az állapotba (újrapróbálásnál a már kiszámolt marad).
  async close(giveawayId, entries, now = Date.now()) {
    const state = await this.resolve(giveawayId);
    if (!state) return null;
    if (!state.final) {
      const standings = await this.standingsOf(state, (entries ?? []).map((entry) => String(entry.userId)));
      state.final = { at: now, standings };
    }
    this.dirty.add(state.giveawayId);
    await this.flushOne(state.giveawayId);
    return state.final;
  }

  // Súlyozott sorsolás visszatevés nélkül: mindenki a jegyei arányában, egy tag legfeljebb egyszer nyerhet.
  pickWinners(final, entries, winnersCount = 1) {
    const pool = (entries ?? []).map((entry) => {
      const userId = String(entry.userId);
      return { userId, tickets: Math.max(1, toCount(final?.standings?.[userId]?.tickets)) };
    });
    const winners = [];
    const total = Math.max(1, Math.floor(winnersCount));
    while (winners.length < total && pool.length) {
      const sum = pool.reduce((acc, entry) => acc + entry.tickets, 0);
      let roll = crypto.randomInt(sum);
      let index = 0;
      for (; index < pool.length - 1; index += 1) {
        roll -= pool[index].tickets;
        if (roll < 0) break;
      }
      winners.push(pool[index].userId);
      pool.splice(index, 1);
    }
    return winners;
  }

  ticketTotal(final, entries) {
    return (entries ?? []).reduce((acc, entry) => acc + Math.max(1, toCount(final?.standings?.[String(entry.userId)]?.tickets)), 0);
  }

  describeStanding(standing) {
    if (!standing) return '-';
    const invited = toCount(standing.inviteTickets) ? ` · ${standing.invitees?.length ?? 0} meghívott (+${standing.inviteTickets} jegy)` : '';
    return `${standing.points} pont (${standing.messages} üzenet, ${formatVoice(standing.voiceSeconds)} voice)${invited} · ${Math.max(1, standing.tickets)} jegy`;
  }

  async flushOne(giveawayId) {
    const state = this.states.get(Number(giveawayId));
    if (!state) return;
    this.dirty.delete(state.giveawayId);
    try {
      await database.setJsonState(stateKey(state.giveawayId), state);
    } catch (error) {
      this.dirty.add(state.giveawayId);
      throw error;
    }
  }

  async flush() {
    if (this.flushInflight) return this.flushInflight;
    this.flushInflight = (async () => {
      for (const giveawayId of [...this.dirty]) {
        // eslint-disable-next-line no-await-in-loop
        await this.flushOne(giveawayId).catch((error) => {
          this.warn(`giveaway: az aktivitási pontok mentése sikertelen (${giveawayId}): ${error.message}`);
        });
      }
    })().finally(() => {
      this.flushInflight = null;
    });
    return this.flushInflight;
  }
}

module.exports = {
  ActivityGiveaways,
  DEFAULT_INVITE_BONUS_MAX,
  DEFAULT_INVITE_MIN_POINTS,
  formatVoice,
  ticketsFor,
  accountCreatedAt,
  DEFAULT_MIN_ACCOUNT_AGE_MS,
  DEFAULT_MAX_TICKETS,
  DEFAULT_VOICE_SECONDS_PER_POINT,
};
