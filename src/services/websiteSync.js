// Weboldal-szinkron: néhány percenként feltölti a szerver pillanatképét a weboldalra (Cloudflare Pages,
// /api/push), ahonnan az oldal az élő számokat és a toplistát mutatja. Az adatbázis így nem kerül ki a netre:
// a weboldal csak ezt a kis JSON-t látja. Amíg a WEBSITE_SYNC_URL és a WEBSITE_SYNC_TOKEN nincs megadva, nem fut.
//
// Induláskor egy sorban kiírja, be van-e kapcsolva (és ha nincs, melyik beállítás hiányzik), az első feltöltés hibáját
// pedig azonnal. Utána csendes: egy-egy elakadt feltöltés nem ír a konzolra, csak WARN_AFTER_FAILURES egymás utáni hiba
// után egy figyelmeztetést, és ha utána helyreáll, arról egy sort. A titkot (tokent) sosem írja ki.
const { getMemberProfileRanking } = require('./memberRankings');
const { withTimeout } = require('./asyncUtils');
const { isDatabaseUnavailableError } = require('../database');

const DEFAULT_INTERVAL_MS = 5 * 60_000;
const MIN_INTERVAL_MS = 60_000;
// Az első feltöltés előtt kivárjuk, hogy a teljes taglista betöltődjön (a rangsor szűréséhez kell).
const FIRST_RUN_DELAY_MS = 45_000;
const TOP_LIMIT = 10;
const STEP_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 15_000;
const WARN_AFTER_FAILURES = 3;
const HIDDEN_NAME = 'Rejtett tag';
const USER_AGENT = 'CS2HUN-Bot (website-sync)';

function parseIdList(value) {
  return new Set(String(value ?? '').split(/[\s,;]+/).map((id) => id.trim()).filter((id) => /^\d{5,25}$/.test(id)));
}

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

class WebsiteSyncService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.url = String(options.url ?? '').trim();
    this.token = String(options.token ?? '').trim();
    const interval = Number.parseInt(options.intervalMs ?? '', 10);
    this.intervalMs = Number.isFinite(interval) ? Math.max(MIN_INTERVAL_MS, interval) : DEFAULT_INTERVAL_MS;
    this.afkChannelIds = new Set(options.afkChannelIds ?? []);
    this.hiddenUserIds = parseIdList(options.hiddenUserIds);
    this.runtimeState = options.runtimeState ?? null;
    this.timer = null;
    this.firstRunTimer = null;
    this.inflight = null;
    this.failures = 0;
    this.warned = false;
    this.everSucceeded = false;
    this.lastStepError = null;
    // Ha a rangsor egyszer nem tölthető be (pl. adatbázis-kiesés), az előzőt küldjük tovább.
    this.lastTopLevels = [];
  }

  get enabled() {
    return Boolean(this.guildId && /^https:\/\//.test(this.url) && this.token);
  }

  init() {
    if (this.timer || this.firstRunTimer) {
      return;
    }
    if (!this.enabled) {
      const missing = [];
      if (!this.guildId) missing.push('GUILD_ID');
      if (!this.url) missing.push('WEBSITE_SYNC_URL');
      else if (!/^https:\/\//.test(this.url)) missing.push('WEBSITE_SYNC_URL (nem https:// kezdetű)');
      if (!this.token) missing.push('WEBSITE_SYNC_TOKEN');
      console.warn(`Weboldal-szinkron: kikapcsolva, hiányzik: ${missing.join(', ')}. A weboldal élő számai így nem frissülnek.`);
      return;
    }
    let host = this.url;
    try {
      host = new URL(this.url).host;
    } catch {
      // A cím formája a feltöltésnél derül ki (hibaüzenettel).
    }
    console.log(`Weboldal-szinkron: bekapcsolva (${host}, ${Math.round(this.intervalMs / 60_000)} percenként).`);
    this.firstRunTimer = setTimeout(() => {
      this.firstRunTimer = null;
      void this.runOnce();
      this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
      this.timer.unref?.();
    }, FIRST_RUN_DELAY_MS);
    this.firstRunTimer.unref?.();
  }

  stop() {
    clearTimeout(this.firstRunTimer);
    clearInterval(this.timer);
    this.firstRunTimer = null;
    this.timer = null;
  }

  runOnce() {
    if (!this.inflight) {
      this.inflight = this.syncInternal().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async syncInternal() {
    try {
      const guild = this.client.guilds.cache.get(this.guildId);
      if (!guild) {
        throw new Error('A szerver nincs a bot cache-ében.');
      }
      const snapshot = await this.buildSnapshot(guild);
      await this.push(snapshot);
      this.noteSuccess();
      return snapshot;
    } catch (error) {
      this.noteFailure(error);
      return null;
    }
  }

  // Egy-egy részadat hibája nem állítja meg a feltöltést: az a mező üres (null) marad.
  async step(label, fn, fallback = null) {
    try {
      return await withTimeout(fn, STEP_TIMEOUT_MS, `Weboldal-szinkron: ${label}`);
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) {
        this.lastStepError = `${label}: ${error.message}`;
      }
      return fallback;
    }
  }

  async buildSnapshot(guild) {
    this.lastStepError = null;
    const [online, messagesToday, topLevels] = await Promise.all([
      this.step('online létszám', async () => {
        const fetched = await guild.client.guilds.fetch({ guild: guild.id, force: true, withCounts: true });
        return toCount(fetched?.approximatePresenceCount);
      }),
      this.step('mai üzenetek', async () => toCount((await this.client.activityStats?.getSummary('ma'))?.messages)),
      this.step('toplista', () => this.buildTopLevels(guild), null),
    ]);
    if (topLevels) {
      this.lastTopLevels = topLevels;
    }
    return {
      v: 1,
      generatedAt: Date.now(),
      guild: {
        name: guild.name,
        inviteUrl: guild.vanityURLCode ? `https://discord.gg/${guild.vanityURLCode}` : null,
      },
      stats: {
        members: toCount(guild.memberCount),
        online,
        voiceNow: this.countVoiceNow(guild),
        messagesToday,
      },
      topLevels: this.lastTopLevels,
    };
  }

  // Élő voice-létszám: botok és az AFK-csatornák nélkül.
  countVoiceNow(guild) {
    let people = 0;
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || state.channelId === guild.afkChannelId || this.afkChannelIds.has(state.channelId)) continue;
      if (state.member?.user?.bot) continue;
      people += 1;
    }
    return people;
  }

  // A /toplista első helyezettjei (ugyanaz a szűrt rangsor). Aki kérte, hogy ne szerepeljen a weboldalon
  // (WEBSITE_HIDDEN_USER_IDS), név és kép nélkül jelenik meg, így a helyezések egyeznek a Discorddal.
  async buildTopLevels(guild) {
    const ranking = await getMemberProfileRanking(guild);
    const top = ranking.slice(0, TOP_LIMIT);
    return Promise.all(top.map(async (row) => {
      const base = {
        rank: row.rank,
        level: toCount(row.profileLevel) ?? 0,
        messages: toCount(row.totalMessages),
        voiceSeconds: toCount(row.voiceSeconds),
      };
      if (this.hiddenUserIds.has(row.userId)) {
        return { ...base, name: HIDDEN_NAME, avatarUrl: null };
      }
      const member = guild.members.cache.get(row.userId)
        ?? await guild.members.fetch(row.userId).catch(() => null);
      const user = member?.user ?? await this.client.users.fetch(row.userId).catch(() => null);
      const size = row.rank <= 3 ? 256 : 128;
      return {
        ...base,
        name: member?.displayName ?? user?.globalName ?? user?.username ?? 'Ismeretlen tag',
        avatarUrl: (member ?? user)?.displayAvatarURL?.({ extension: 'webp', size }) ?? null,
      };
    }));
  }

  async push(snapshot) {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${body ? ` – ${body.slice(0, 200)}` : ''}`);
    }
  }

  noteSuccess() {
    if (this.warned) {
      console.warn(`Weboldal-szinkron helyreállt ${this.failures} sikertelen próbálkozás után.`);
    }
    this.failures = 0;
    this.warned = false;
    this.everSucceeded = true;
  }

  noteFailure(error) {
    this.failures += 1;
    if (!this.everSucceeded && this.failures === 1) {
      console.warn(`Weboldal-szinkron: az első feltöltés sikertelen: ${error.message}`);
    }
    if (this.failures < WARN_AFTER_FAILURES || this.warned) {
      return;
    }
    this.warned = true;
    const message = `Weboldal-szinkron sikertelen (${this.failures}× egymás után): ${error.message}`;
    console.warn(message);
    this.runtimeState?.noteIssue('warn', 'website_sync', message, {
      stack: error?.stack ?? null,
      lastStepError: this.lastStepError ?? null,
    });
  }
}

module.exports = {
  WebsiteSyncService,
};
