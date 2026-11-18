// Szerveraktivitás-statisztika (a /szerver Aktivitás és Csúcsok füle): napi bontású, óránkénti adatok az üzenetekről, a voice
// forgalomról (egyidejű létszám, voice-percek), a tagforgalomról és a parancshasználatról.
//
// Gyűjtés: minden esemény egy memóriabeli „delta” rekordba kerül (napkulcs szerint), amit percenként
// egyetlen olvasás+írással összefésülünk az app_state-ben tárolt napi rekorddal. Így egy újraindítás
// legfeljebb az utolsó percet veszítheti el, és a MySQL-t sem terheli eseményenkénti írás.
// A voice-létszámot percenként mintavételezzük (ebből jön a voice-idő), a csúcsot pedig minden
// voice-állapotváltozásnál is frissítjük, hogy egy rövid csúcs se csússzon ki két minta között.
const { initDatabase, getJsonState, setJsonState, isDatabaseUnavailableError } = require('../database');

const TIME_ZONE = 'Europe/Budapest';
const STATE_VERSION = 1;
const DAY_KEY_PREFIX = 'activity_day';
const META_KEY_PREFIX = 'activity_meta';
const FLUSH_INTERVAL_MS = 60_000;
const VOICE_SAMPLE_INTERVAL_MS = 60_000;
const RETENTION_DAYS = 120;
const CLEANUP_INTERVAL_MS = 12 * 60 * 60 * 1000;

const ZONED_PARTS_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function getZonedParts(timestamp) {
  const parts = {};
  for (const part of ZONED_PARTS_FORMAT.formatToParts(new Date(timestamp))) {
    parts[part.type] = part.value;
  }
  return {
    dayKey: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

function parseDayKey(dayKey) {
  const [year, month, day] = String(dayKey).split('-').map(Number);
  return { year, month, day };
}

function shiftDayKey(dayKey, deltaDays) {
  const { year, month, day } = parseDayKey(dayKey);
  const date = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return date.toISOString().slice(0, 10);
}

// A napkulcs hét napja (0 = vasárnap), időzónától függetlenül.
function dayKeyWeekday(dayKey) {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

// A budapesti nap kezdete (éjfél) epoch ms-ban, nyári/téli időszámítással együtt.
function dayStartTimestamp(dayKey) {
  const { year, month, day } = parseDayKey(dayKey);
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = getZonedParts(guess);
    const shown = parseDayKey(parts.dayKey);
    const diff = Date.UTC(shown.year, shown.month - 1, shown.day, parts.hour, parts.minute) - target;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

function createHourBucket() {
  return { m: 0, vp: 0, vs: 0, vn: 0 };
}

function createDayRecord(dayKey) {
  return {
    v: STATE_VERSION,
    day: dayKey,
    firstAt: null,
    lastAt: null,
    hours: Array.from({ length: 24 }, createHourBucket),
    users: {},
    channels: {},
    peak: { count: 0, at: null },
    joins: 0,
    leaves: 0,
    commands: 0,
    memberCount: null,
  };
}

function toCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

// Tárolt (vagy sérült) rekordból mindig teljes, számokkal kitöltött rekordot csinál.
function normalizeDayRecord(raw, dayKey) {
  const record = createDayRecord(dayKey);
  if (!raw || typeof raw !== 'object') {
    return record;
  }

  record.firstAt = Number.isFinite(Number(raw.firstAt)) && raw.firstAt !== null ? Number(raw.firstAt) : null;
  record.lastAt = Number.isFinite(Number(raw.lastAt)) && raw.lastAt !== null ? Number(raw.lastAt) : null;
  if (Array.isArray(raw.hours)) {
    raw.hours.slice(0, 24).forEach((bucket, index) => {
      record.hours[index] = {
        m: toCount(bucket?.m),
        vp: toCount(bucket?.vp),
        vs: toCount(bucket?.vs),
        vn: toCount(bucket?.vn),
      };
    });
  }
  if (raw.users && typeof raw.users === 'object') {
    for (const [userId, entry] of Object.entries(raw.users)) {
      if (!/^\d{15,22}$/.test(userId)) continue;
      const m = toCount(entry?.m);
      const v = toCount(entry?.v);
      const j = toCount(entry?.j);
      if (m || v || j) record.users[userId] = { m, v, j };
    }
  }
  if (raw.channels && typeof raw.channels === 'object') {
    for (const [channelId, count] of Object.entries(raw.channels)) {
      if (!/^\d{15,22}$/.test(channelId)) continue;
      const value = toCount(count);
      if (value) record.channels[channelId] = value;
    }
  }
  record.peak = {
    count: toCount(raw.peak?.count),
    at: Number.isFinite(Number(raw.peak?.at)) && raw.peak?.at !== null ? Number(raw.peak.at) : null,
  };
  record.joins = toCount(raw.joins);
  record.leaves = toCount(raw.leaves);
  record.commands = toCount(raw.commands);
  record.memberCount = Number.isFinite(Number(raw.memberCount)) && raw.memberCount !== null
    ? toCount(raw.memberCount)
    : null;
  return record;
}

function minDefined(left, right) {
  if (left === null || left === undefined) return right ?? null;
  if (right === null || right === undefined) return left;
  return Math.min(left, right);
}

function maxDefined(left, right) {
  if (left === null || left === undefined) return right ?? null;
  if (right === null || right === undefined) return left;
  return Math.max(left, right);
}

// A delta hozzáadása a célrekordhoz (a célt módosítja). Számlálók összeadódnak, csúcsok maximumot vesznek.
function mergeDayRecord(target, delta) {
  target.firstAt = minDefined(target.firstAt, delta.firstAt);
  target.lastAt = maxDefined(target.lastAt, delta.lastAt);
  delta.hours.forEach((bucket, index) => {
    const into = target.hours[index];
    into.m += bucket.m;
    into.vp = Math.max(into.vp, bucket.vp);
    into.vs += bucket.vs;
    into.vn += bucket.vn;
  });
  for (const [userId, entry] of Object.entries(delta.users)) {
    const into = target.users[userId] ?? (target.users[userId] = { m: 0, v: 0, j: 0 });
    into.m += entry.m;
    into.v += entry.v;
    into.j += entry.j;
  }
  for (const [channelId, count] of Object.entries(delta.channels)) {
    target.channels[channelId] = (target.channels[channelId] ?? 0) + count;
  }
  // Holtversenynél a korábbi időpont marad: az volt az első alkalom, hogy ennyien voltak bent.
  if (delta.peak.count > target.peak.count
    || (delta.peak.count === target.peak.count && delta.peak.count > 0
      && delta.peak.at !== null && (target.peak.at === null || delta.peak.at < target.peak.at))) {
    target.peak = { ...delta.peak };
  }
  target.joins += delta.joins;
  target.leaves += delta.leaves;
  target.commands += delta.commands;
  if (delta.memberCount !== null) {
    target.memberCount = delta.memberCount;
  }
  return target;
}

function buildDayStateKey(guildId, dayKey) {
  return `${DAY_KEY_PREFIX}:${guildId}:${dayKey}`;
}

function buildMetaStateKey(guildId) {
  return `${META_KEY_PREFIX}:${guildId}`;
}

class ActivityStatsService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.afkChannelIds = new Set(options.afkChannelIds ?? []);
    this.pending = new Map();
    this.flushTimer = null;
    this.sampleTimer = null;
    this.cleanupTimer = null;
    this.flushInflight = null;
    this.trackingStartedAt = null;
    this.initialized = false;
    this.initializing = false;
    this.retryTimer = null;
  }

  isTrackedGuild(guildId) {
    return Boolean(this.guildId) && guildId === this.guildId;
  }

  // Az események az indulás előtt is gyűlnek (memóriában); mentés és voice-mintavétel csak utána.
  // Ha az adatbázis épp nem érhető el, percenként újrapróbálja, nem áll le végleg.
  async init() {
    if (!this.guildId || this.initialized || this.initializing) {
      return;
    }
    this.initializing = true;
    try {
      await initDatabase();
      const meta = await getJsonState(buildMetaStateKey(this.guildId));
      const storedStart = Number(meta?.trackingStartedAt);
      if (Number.isFinite(storedStart) && storedStart > 0) {
        this.trackingStartedAt = storedStart;
      } else {
        this.trackingStartedAt = Date.now();
        await setJsonState(buildMetaStateKey(this.guildId), {
          v: STATE_VERSION,
          trackingStartedAt: this.trackingStartedAt,
        });
      }
    } catch (error) {
      console.warn(`Aktivitás-statisztika indítása sikertelen, 1 perc múlva újrapróbálom: ${error.message}`);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.init();
      }, 60_000);
      this.retryTimer.unref?.();
      return;
    } finally {
      this.initializing = false;
    }
    this.initialized = true;

    this.sampleVoice();
    this.sampleTimer = setInterval(() => this.sampleVoice(), VOICE_SAMPLE_INTERVAL_MS);
    this.flushTimer = setInterval(() => {
      this.flush().catch((error) => {
        // Adatbázis-kiesésnél az adat a memóriában marad és a következő körben mentődik; azt az adatbázis-modul jelzi.
        if (!isDatabaseUnavailableError(error)) {
          console.warn(`Aktivitás-statisztika mentése sikertelen: ${error.message}`);
        }
      });
    }, FLUSH_INTERVAL_MS);
    this.cleanupTimer = setInterval(() => {
      this.cleanup().catch(() => {});
    }, CLEANUP_INTERVAL_MS);
    for (const timer of [this.sampleTimer, this.flushTimer, this.cleanupTimer]) {
      timer.unref?.();
    }
    this.cleanup().catch(() => {});
  }

  stop() {
    for (const timer of [this.sampleTimer, this.flushTimer, this.cleanupTimer]) {
      if (timer) clearInterval(timer);
    }
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.sampleTimer = null;
    this.flushTimer = null;
    this.cleanupTimer = null;
  }

  getDelta(dayKey) {
    let delta = this.pending.get(dayKey);
    if (!delta) {
      delta = createDayRecord(dayKey);
      this.pending.set(dayKey, delta);
    }
    return delta;
  }

  touch(timestamp) {
    const { dayKey, hour } = getZonedParts(timestamp);
    const delta = this.getDelta(dayKey);
    delta.firstAt = minDefined(delta.firstAt, timestamp);
    delta.lastAt = maxDefined(delta.lastAt, timestamp);
    return { delta, hour };
  }

  getUserEntry(delta, userId) {
    return delta.users[userId] ?? (delta.users[userId] = { m: 0, v: 0, j: 0 });
  }

  recordMessage(message) {
    if (!message?.guild || message.author?.bot || !this.isTrackedGuild(message.guild.id)) {
      return;
    }
    const { delta, hour } = this.touch(message.createdTimestamp ?? Date.now());
    delta.hours[hour].m += 1;
    this.getUserEntry(delta, message.author.id).m += 1;
    // Szálak üzenetei a szülőcsatornához számítanak: a csatornalistán úgy értelmezhetőbb.
    const channelId = message.channel?.isThread?.() ? message.channel.parentId : message.channelId;
    if (channelId) {
      delta.channels[channelId] = (delta.channels[channelId] ?? 0) + 1;
    }
  }

  recordCommand(interaction) {
    if (!this.isTrackedGuild(interaction?.guildId) || interaction.user?.bot) {
      return;
    }
    const { delta } = this.touch(Date.now());
    delta.commands += 1;
  }

  recordMemberJoin(member) {
    if (!member?.guild || member.user?.bot || !this.isTrackedGuild(member.guild.id)) {
      return;
    }
    const { delta } = this.touch(Date.now());
    delta.joins += 1;
    delta.memberCount = toCount(member.guild.memberCount) || delta.memberCount;
  }

  recordMemberLeave(member) {
    if (!member?.guild || member.user?.bot || !this.isTrackedGuild(member.guild.id)) {
      return;
    }
    const { delta } = this.touch(Date.now());
    delta.leaves += 1;
    delta.memberCount = toCount(member.guild.memberCount) || delta.memberCount;
  }

  isCountedVoiceChannel(guild, channelId) {
    return Boolean(channelId) && channelId !== guild.afkChannelId && !this.afkChannelIds.has(channelId);
  }

  // Jelenleg voice-ban lévő valódi (nem bot) felhasználók, az AFK-csatorna(ák) nélkül.
  collectVoiceUsers(guild) {
    const userIds = [];
    for (const voiceState of guild.voiceStates.cache.values()) {
      if (!this.isCountedVoiceChannel(guild, voiceState.channelId)) continue;
      const user = voiceState.member?.user ?? this.client.users.cache.get(voiceState.id) ?? null;
      if (user?.bot) continue;
      userIds.push(voiceState.id);
    }
    return userIds;
  }

  notePeak(delta, hour, count, timestamp) {
    const bucket = delta.hours[hour];
    bucket.vp = Math.max(bucket.vp, count);
    if (count > delta.peak.count) {
      delta.peak = { count, at: timestamp };
    }
  }

  handleVoiceStateUpdate(oldState, newState) {
    const guild = newState?.guild ?? oldState?.guild ?? null;
    if (!guild || !this.isTrackedGuild(guild.id)) {
      return;
    }
    if (oldState?.channelId === newState?.channelId) {
      return;
    }

    const now = Date.now();
    const { delta, hour } = this.touch(now);
    const user = newState?.member?.user ?? oldState?.member?.user ?? null;
    if (!user?.bot && this.isCountedVoiceChannel(guild, newState?.channelId)) {
      this.getUserEntry(delta, newState.id).j += 1;
    }
    this.notePeak(delta, hour, this.collectVoiceUsers(guild).length, now);
  }

  sampleVoice() {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) {
      return;
    }
    const now = Date.now();
    const userIds = this.collectVoiceUsers(guild);
    const { delta, hour } = this.touch(now);
    const bucket = delta.hours[hour];
    bucket.vs += userIds.length;
    bucket.vn += 1;
    this.notePeak(delta, hour, userIds.length, now);
    for (const userId of userIds) {
      this.getUserEntry(delta, userId).v += 1;
    }
    if (guild.memberCount) {
      delta.memberCount = toCount(guild.memberCount);
    }
  }

  async flush() {
    if (this.flushInflight) {
      return this.flushInflight;
    }
    this.flushInflight = this.flushInternal().finally(() => {
      this.flushInflight = null;
    });
    return this.flushInflight;
  }

  async flushInternal() {
    const dayKeys = [...this.pending.keys()].sort();
    for (const dayKey of dayKeys) {
      const delta = this.pending.get(dayKey);
      if (!delta) continue;
      // Kivesszük a deltát, mielőtt awaitelünk: a közben érkező események már egy új deltába mennek.
      this.pending.delete(dayKey);
      try {
        const stateKey = buildDayStateKey(this.guildId, dayKey);
        const stored = normalizeDayRecord(await getJsonState(stateKey), dayKey);
        await setJsonState(stateKey, mergeDayRecord(stored, delta));
      } catch (error) {
        // Sikertelen mentésnél visszafésüljük, hogy a következő körben újra próbálkozzunk.
        const current = this.pending.get(dayKey);
        this.pending.set(dayKey, current ? mergeDayRecord(delta, current) : delta);
        throw error;
      }
    }
  }

  async cleanup() {
    const db = await initDatabase();
    await db.run(
      `
        DELETE FROM app_state
        WHERE state_key LIKE ? AND updated_at < ?
      `,
      `${DAY_KEY_PREFIX}:${this.guildId}:%`,
      Date.now() - (RETENTION_DAYS + 2) * 24 * 60 * 60 * 1000,
    );
  }

  // A megadott napok rekordjai (tárolt + még nem mentett delta), napkulcs szerint.
  async loadDays(dayKeys) {
    const result = new Map(dayKeys.map((dayKey) => [dayKey, createDayRecord(dayKey)]));
    if (!dayKeys.length) {
      return result;
    }

    const db = await initDatabase();
    const stateKeys = dayKeys.map((dayKey) => buildDayStateKey(this.guildId, dayKey));
    const rows = await db.all(
      `
        SELECT state_key AS stateKey, state_json AS stateJson
        FROM app_state
        WHERE state_key IN (${stateKeys.map(() => '?').join(', ')})
      `,
      ...stateKeys,
    );
    for (const row of rows ?? []) {
      const dayKey = String(row.stateKey).split(':').pop();
      if (!result.has(dayKey)) continue;
      try {
        result.set(dayKey, normalizeDayRecord(JSON.parse(row.stateJson), dayKey));
      } catch {
        // Sérült rekord: üres napnak tekintjük.
      }
    }

    for (const dayKey of dayKeys) {
      const delta = this.pending.get(dayKey);
      if (delta) {
        mergeDayRecord(result.get(dayKey), delta);
      }
    }
    return result;
  }

  // Egy lekérdezéssel az időszak és az előtte lévő, ugyanilyen hosszú összehasonlító időszak.
  async getSummary(periodKey, now = Date.now()) {
    const period = resolvePeriod(periodKey, now);
    const records = await this.loadDays([...period.previousDayKeys, ...period.dayKeys]);
    return summarizeActivity({
      period,
      records,
      previousRecords: records,
      now,
      trackingStartedAt: this.trackingStartedAt,
    });
  }

  // A /szerver „Csúcsok” füle: a megőrzött (legfeljebb RETENTION_DAYS) napok rekordjai és átlagai.
  async getRecords(now = Date.now()) {
    const today = getZonedParts(now).dayKey;
    const dayKeys = Array.from({ length: RETENTION_DAYS }, (_, index) => shiftDayKey(today, index - RETENTION_DAYS + 1));
    const records = await this.loadDays(dayKeys);
    return summarizeRecords({ records, today, now, trackingStartedAt: this.trackingStartedAt });
  }
}

// Rekordok és átlagok a napi rekordokból (csak a mért napok; a mai, még tartó nap a rekordokban számít, az átlagokban
// nem). best: a legjobb nap üzenetben, voice-időben és új tagban, és a legnagyobb egyidejű voice-létszám (időponttal);
// weekdayMessages: hétköznaponkénti átlagos üzenetszám (0 = vasárnap); hourVoice: óránkénti átlagos voice-létszám.
function summarizeRecords({ records, today, now = Date.now(), trackingStartedAt = null }) {
  const trackedFrom = Number.isFinite(trackingStartedAt) ? getZonedParts(trackingStartedAt).dayKey : null;
  const days = [...records.values()]
    .filter((record) => record.firstAt !== null || record.peak.count > 0 || record.joins > 0)
    .filter((record) => !trackedFrom || record.day >= trackedFrom)
    .sort((a, b) => a.day.localeCompare(b.day));
  const total = createDayRecord('total');
  days.forEach((record) => mergeDayRecord(total, record));

  const messagesOf = (record) => record.hours.reduce((sum, bucket) => sum + bucket.m, 0);
  const voiceMinutesOf = (record) => record.hours.reduce((sum, bucket) => sum + bucket.vs, 0);
  const bestBy = (valueOf) => days.reduce((best, record) => {
    const value = valueOf(record);
    return value > (best?.value ?? 0) ? { day: record.day, value } : best;
  }, null);

  // Átlagok csak a lezárt, teljes napokból (a mérés első napja is kimarad, ha nem éjféltől mértünk).
  const complete = days.filter((record) => record.day !== today
    && !(Number.isFinite(trackingStartedAt) && dayStartTimestamp(record.day) < trackingStartedAt));
  const weekdaySums = Array(7).fill(0);
  const weekdayCounts = Array(7).fill(0);
  const hourVoice = Array(24).fill(0);
  const hourMessages = Array(24).fill(0);
  for (const record of complete) {
    const weekday = dayKeyWeekday(record.day);
    weekdaySums[weekday] += messagesOf(record);
    weekdayCounts[weekday] += 1;
    record.hours.forEach((bucket, hour) => {
      hourVoice[hour] += bucket.vs / 60;
      hourMessages[hour] += bucket.m;
    });
  }
  const divide = (value, count) => (count > 0 ? value / count : null);

  return {
    fromDay: days[0]?.day ?? null,
    toDay: today,
    dayCount: days.length,
    completeDays: complete.length,
    trackingStartedAt,
    generatedAt: now,
    best: {
      messages: bestBy(messagesOf),
      voiceMinutes: bestBy(voiceMinutesOf),
      joins: bestBy((record) => record.joins),
      peak: total.peak.count > 0 ? { ...total.peak } : null,
    },
    totals: {
      messages: messagesOf(total),
      voiceMinutes: voiceMinutesOf(total),
      joins: total.joins,
      leaves: total.leaves,
      commands: total.commands,
    },
    weekdayMessages: weekdaySums.map((sum, weekday) => divide(sum, weekdayCounts[weekday])),
    hourVoice: hourVoice.map((sum) => divide(sum, complete.length)),
    hourMessages: hourMessages.map((sum) => divide(sum, complete.length)),
    topChatters: sortedEntries(total.users, (entry) => entry.m),
    topVoice: sortedEntries(total.users, (entry) => entry.v),
    topChannels: sortedEntries(total.channels, (count) => count),
  };
}

// --- Időszakok és összesítés -------------------------------------------------------------------

const PERIODS = {
  ma: { label: 'Ma', days: 1, offset: 0, compareLabel: 'változás a tegnapihoz képest, ugyaneddig az időpontig' },
  tegnap: { label: 'Tegnap', days: 1, offset: 1, compareLabel: 'változás az előző naphoz képest' },
  '7nap': { label: 'Elmúlt 7 nap', days: 7, offset: 0, compareLabel: 'változás az előző 7 naphoz képest' },
  '30nap': { label: 'Elmúlt 30 nap', days: 30, offset: 0, compareLabel: 'változás az előző 30 naphoz képest' },
};

function resolvePeriod(periodKey, now = Date.now()) {
  const key = Object.hasOwn(PERIODS, periodKey) ? periodKey : 'ma';
  const period = PERIODS[key];
  const today = getZonedParts(now).dayKey;
  const endDay = shiftDayKey(today, -period.offset);
  const dayKeys = Array.from({ length: period.days }, (_, index) => shiftDayKey(endDay, index - period.days + 1));
  return {
    key,
    label: period.label,
    compareLabel: period.compareLabel,
    dayKeys,
    previousDayKeys: dayKeys.map((dayKey) => shiftDayKey(dayKey, -period.days)),
    includesToday: period.offset === 0,
  };
}

function sortedEntries(object, valueOf) {
  return Object.entries(object)
    .map(([id, entry]) => ({ id, value: valueOf(entry), entry }))
    .filter((item) => item.value > 0)
    .sort((left, right) => right.value - left.value || left.id.localeCompare(right.id));
}

// Összehasonlítható mennyiségek egy napsorozatra. Ha a mai nap is benne van, mindkét oldalt ugyanannál
// az időpontnál vágjuk el (a még folyó óra arányosan), különben egy félnapot vetnénk össze egy egész nappal.
function comparableTotals(records, cutoff) {
  let messages = 0;
  let voiceMinutes = 0;
  let peak = 0;
  records.forEach((record, index) => {
    const isLast = index === records.length - 1;
    record.hours.forEach((bucket, hour) => {
      let weight = 1;
      if (isLast && cutoff) {
        if (hour > cutoff.hour) weight = 0;
        else if (hour === cutoff.hour) weight = cutoff.fraction;
      }
      messages += bucket.m * weight;
      voiceMinutes += bucket.vs * weight;
      if (weight > 0) peak = Math.max(peak, bucket.vp);
    });
  });
  return { messages, voiceMinutes, peak };
}

function percentChange(current, previous) {
  if (!(previous > 0)) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function summarizeActivity({
  period,
  records,
  previousRecords = null,
  now = Date.now(),
  trackingStartedAt = null,
}) {
  const days = period.dayKeys.map((dayKey) => records.get(dayKey) ?? createDayRecord(dayKey));
  const total = createDayRecord('total');
  days.forEach((record) => mergeDayRecord(total, record));

  const nowParts = getZonedParts(now);
  const currentHour = period.includesToday ? nowParts.hour : 23;
  const single = days.length === 1;
  // A mérés indulása előtt véget ért órák/napok „nincs adat”-ként jelennek meg, nem nullaként.
  const endedBeforeTracking = (slotEnd) => Number.isFinite(trackingStartedAt) && slotEnd <= trackingStartedAt;
  const firstDayStart = dayStartTimestamp(period.dayKeys[0]);
  const series = single
    ? days[0].hours.map((bucket, hour) => ({
      key: String(hour),
      hour,
      messages: bucket.m,
      voice: bucket.vp,
      future: period.includesToday && hour > currentHour,
      // A még tartó óra (vagy több napnál a mai nap) értéke még nőhet.
      partial: period.includesToday && hour === currentHour,
      untracked: endedBeforeTracking(firstDayStart + (hour + 1) * 3_600_000),
    }))
    : days.map((record, index) => ({
      key: record.day,
      day: record.day,
      messages: record.hours.reduce((sum, bucket) => sum + bucket.m, 0),
      voice: record.peak.count,
      future: false,
      partial: period.includesToday && index === days.length - 1,
      untracked: endedBeforeTracking(dayStartTimestamp(shiftDayKey(record.day, 1))),
    }));

  const summary = {
    period,
    messages: total.hours.reduce((sum, bucket) => sum + bucket.m, 0),
    chatters: Object.values(total.users).filter((entry) => entry.m > 0).length,
    voiceMinutes: total.hours.reduce((sum, bucket) => sum + bucket.vs, 0),
    voiceUsers: Object.values(total.users).filter((entry) => entry.v > 0 || entry.j > 0).length,
    peak: { ...total.peak },
    joins: total.joins,
    leaves: total.leaves,
    commands: total.commands,
    memberCount: [...days].reverse().find((record) => record.memberCount !== null)?.memberCount ?? null,
    series,
    topChatters: sortedEntries(total.users, (entry) => entry.m),
    topVoice: sortedEntries(total.users, (entry) => entry.v),
    topChannels: sortedEntries(total.channels, (count) => count),
    periodStartAt: dayStartTimestamp(period.dayKeys[0]),
    trackingStartedAt,
    partialCoverage: Number.isFinite(trackingStartedAt) && trackingStartedAt > dayStartTimestamp(period.dayKeys[0]),
    deltas: null,
    compareLabel: period.compareLabel,
    generatedAt: now,
  };

  // Változás csak akkor, ha az előző időszakra is teljes a mérés, különben félrevezető lenne.
  const previousStart = dayStartTimestamp(period.previousDayKeys[0]);
  if (previousRecords && Number.isFinite(trackingStartedAt) && trackingStartedAt <= previousStart) {
    const cutoff = period.includesToday ? { hour: nowParts.hour, fraction: nowParts.minute / 60 } : null;
    const previousDays = period.previousDayKeys.map((dayKey) => previousRecords.get(dayKey) ?? createDayRecord(dayKey));
    const current = comparableTotals(days, null);
    const previous = comparableTotals(previousDays, cutoff);
    summary.deltas = {
      messagesPercent: percentChange(current.messages, previous.messages),
      voiceMinutesPercent: percentChange(current.voiceMinutes, previous.voiceMinutes),
      peakDiff: previous.peak > 0 || current.peak > 0 ? current.peak - previous.peak : null,
    };
  }

  return summary;
}

module.exports = {
  ActivityStatsService,
  PERIODS,
  resolvePeriod,
  summarizeActivity,
  summarizeRecords,
  RETENTION_DAYS,
  TIME_ZONE,
  createDayRecord,
  mergeDayRecord,
  normalizeDayRecord,
  getZonedParts,
  shiftDayKey,
  dayKeyWeekday,
  dayStartTimestamp,
};
