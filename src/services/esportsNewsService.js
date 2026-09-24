const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { runWithRetry, parseRetryAfterMs, defaultShouldRetry } = require('./networkRetry');
const {
  activeMajorCities,
  activeMajorTeams,
  classifyNews,
  learnMajorCities,
  learnMajorTeams,
  parseHltvRss,
  translateSummary,
} = require('./esportsNewsText');

const DEFAULT_CHANNEL_ID = '1552323400247021668';
const DEFAULT_FEED_URL = 'https://www.hltv.org/rss/news';
const DEFAULT_POLL_INTERVAL_MS = 10 * 60 * 1000;
const STATE_KEY = 'esports_news_state';
// A HLTV hírfolyama Cloudflare mögött van: böngészőnek álcázott kérést blokkol,
// egy őszintén bemutatkozó hírolvasót viszont kiszolgál. Ezért NE legyen itt böngésző User-Agent.
const FEED_USER_AGENT = 'CS2-HUN-DC-BOT/1.0 (Discord news reader)';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_SEEN_GUIDS = 300;
const MAX_POSTS_PER_POLL = 5;
// Leállás vagy kimaradás után ennél régebbi hírt már nem posztolunk, csak láttamoznak jelöljük.
const MAX_ITEM_AGE_MS = 72 * 60 * 60 * 1000;
// Első indításkor ennyi friss hírt teszünk ki, hogy a csatorna ne maradjon üresen.
const INITIAL_BACKFILL_COUNT = 2;
const INITIAL_BACKFILL_MAX_AGE_MS = 48 * 60 * 60 * 1000;
// A Major-városok és -csapatok ennyi ideig maradnak az állapotban (az aktivitást a szövegmodul dönti el).
const MAJOR_STATE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const FAILURE_WARN_THRESHOLD = 3;
const FAILURE_REWARN_MS = 3 * 60 * 60 * 1000;

// A korábbi posztokon még ez a fejléc és "Forrás: HLTV.org" lábléc volt; ezeket egyszer utólag eltávolítjuk.
const LEGACY_AUTHOR_NAME = 'Counter-Strike 2 Hungary • E-sport';
const LEGACY_FOOTER_PREFIX = 'Forrás: HLTV.org';

function parseSnowflake(value) {
  const trimmed = String(value ?? '').trim();
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

function isTransientFetchError(error) {
  const status = Number(error?.status ?? 0);
  if (status === 429 || status >= 500) {
    return true;
  }
  if (error?.code === 'ESPORTS_FEED_TIMEOUT') {
    return true;
  }
  if (error?.name === 'TypeError' && /fetch failed/i.test(String(error?.message ?? ''))) {
    return true;
  }
  return defaultShouldRetry(error);
}

function truncate(value, maxLength) {
  const text = String(value ?? '').trim();
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

class EsportsNewsService {
  constructor(client, options = {}) {
    this.client = client;
    this.enabled = options.enabled !== false;
    this.channelId = parseSnowflake(options.channelId) ?? DEFAULT_CHANNEL_ID;
    this.feedUrl = options.feedUrl || DEFAULT_FEED_URL;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs)
      ? Math.max(2 * 60 * 1000, options.pollIntervalMs)
      : DEFAULT_POLL_INTERVAL_MS;
    this.includeInterviews = options.includeInterviews === true;
    this.translate = options.translate ?? translateSummary;
    this.state = { initialized: false, seenGuids: [] };
    this.seen = new Set();
    this.timer = null;
    this.isRunning = false;
    this.isPolling = false;
    this.sendFailures = new Map();
    this.consecutiveFetchFailures = 0;
    this.fetchFailureWarnedAt = 0;
  }

  async init() {
    if (!this.enabled || !this.channelId) {
      return;
    }
    await this.loadState();
    await this.cleanupLegacyPosts().catch((error) => {
      console.warn(`EsportsNewsService: a régi posztok frissítése sikertelen: ${error.message}`);
    });
    this.isRunning = true;
    await this.poll();
  }

  // Egyszeri átállás: a már kiküldött posztokról leveszi a fejlécet, a láblécet és az időbélyeget.
  async cleanupLegacyPosts() {
    if (!this.state.initialized || this.state.legacyHeaderCleanupDone) {
      return;
    }
    const channel = await this.ensureChannel();
    if (!channel?.messages?.fetch) {
      return;
    }
    const botId = this.client.user?.id ?? null;
    const messages = await channel.messages.fetch({ limit: 50 });
    let edited = 0;
    for (const message of messages.values()) {
      if (botId && message.author?.id !== botId) {
        continue;
      }
      const [embed] = message.embeds ?? [];
      const isLegacy = embed
        && (embed.author?.name === LEGACY_AUTHOR_NAME || String(embed.footer?.text ?? '').startsWith(LEGACY_FOOTER_PREFIX));
      if (!isLegacy) {
        continue;
      }
      const source = typeof embed.toJSON === 'function' ? embed.toJSON() : { ...embed };
      // Csak a megtartandó mezőket küldjük vissza; a fejléc, a lábléc és az időbélyeg kimarad.
      const data = {
        title: source.title,
        url: source.url,
        description: source.description,
        color: source.color,
        fields: source.fields ?? [],
        ...(source.image?.url ? { image: { url: source.image.url } } : {}),
      };
      await message.edit({ embeds: [data] });
      edited += 1;
    }
    this.state.legacyHeaderCleanupDone = true;
    await this.saveState();
    if (edited > 0) {
      console.log(`E-sport hírolvasó: ${edited} korábbi poszt fejléce és lábléce eltávolítva`);
    }
  }

  stop() {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  scheduleNext() {
    if (!this.isRunning) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.poll().catch((error) => {
        console.error(`EsportsNewsService poll hiba: ${error.message}`);
      });
    }, this.pollIntervalMs);
  }

  async loadState() {
    try {
      const stored = await getJsonState(STATE_KEY);
      if (stored && typeof stored === 'object') {
        const seenGuids = Array.isArray(stored.seenGuids) ? stored.seenGuids.map(String) : [];
        this.state = { ...stored, initialized: stored.initialized === true, seenGuids };
        this.seen = new Set(seenGuids);
      }
    } catch (error) {
      console.warn(`EsportsNewsService állapot betöltési hiba: ${error.message}`);
      throw error;
    }
  }

  async saveState() {
    this.state.seenGuids = [...this.seen].slice(-MAX_SEEN_GUIDS);
    this.seen = new Set(this.state.seenGuids);
    try {
      await setJsonState(STATE_KEY, this.state);
    } catch (error) {
      console.warn(`EsportsNewsService állapot mentési hiba: ${error.message}`);
    }
  }

  markSeen(guid) {
    this.seen.delete(guid);
    this.seen.add(guid);
  }

  async fetchFeed() {
    const response = await runWithRetry(
      async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          const result = await fetch(this.feedUrl, {
            headers: {
              'User-Agent': FEED_USER_AGENT,
              Accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.5',
            },
            signal: controller.signal,
          });
          if (!result.ok) {
            const requestError = new Error(`HLTV hírfolyam lekérése sikertelen: ${result.status}`);
            requestError.status = result.status;
            requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
            throw requestError;
          }
          return result;
        } catch (error) {
          if (error?.name === 'AbortError') {
            const timeoutError = new Error('HLTV hírfolyam lekérés timeout');
            timeoutError.code = 'ESPORTS_FEED_TIMEOUT';
            throw timeoutError;
          }
          throw error;
        } finally {
          clearTimeout(timeout);
        }
      },
      {
        maxAttempts: 3,
        baseDelayMs: 1500,
        maxDelayMs: 12_000,
        shouldRetry: (error) => isTransientFetchError(error),
      },
    );

    const xml = await response.text();
    if (!/<rss[\s>]/i.test(xml)) {
      const formatError = new Error('A HLTV nem RSS-t adott vissza (valószínűleg Cloudflare-ellenőrzés)');
      formatError.status = 403;
      throw formatError;
    }
    return parseHltvRss(xml);
  }

  noteFetchFailure(error) {
    this.consecutiveFetchFailures += 1;
    const failures = this.consecutiveFetchFailures;
    const now = Date.now();
    const transient = isTransientFetchError(error);
    if (transient && failures < FAILURE_WARN_THRESHOLD) {
      return;
    }
    if (this.fetchFailureWarnedAt && now - this.fetchFailureWarnedAt < FAILURE_REWARN_MS) {
      return;
    }
    this.fetchFailureWarnedAt = now;
    if (!transient) {
      console.error(`EsportsNewsService: ${error.message}`);
      return;
    }
    console.warn(
      `EsportsNewsService: a HLTV hírfolyam lekérése egymás után ${failures} alkalommal sikertelen (utolsó hiba: ${error.message}). `
      + 'A bot tovább próbálkozik, a kimaradt híreket az első sikeres lekérés pótolja.',
    );
  }

  noteFetchSuccess() {
    const failures = this.consecutiveFetchFailures;
    const wasReported = this.fetchFailureWarnedAt > 0;
    this.consecutiveFetchFailures = 0;
    this.fetchFailureWarnedAt = 0;
    if (wasReported) {
      console.log(`EsportsNewsService: a HLTV hírfolyam újra elérhető (${failures} sikertelen lekérés után).`);
    }
  }

  async ensureChannel() {
    const channel = this.client.channels.cache.get(this.channelId)
      ?? await this.client.channels.fetch(this.channelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
  }

  // Eldönti, mely új hírek menjenek ki. Minden más új hír "láttamozva" lesz, hogy később se jöjjön elő.
  selectItemsToPublish(items, now = Date.now()) {
    const fresh = this.classifyItems(items.filter((item) => !this.seen.has(item.guid)), now);

    const publishable = fresh.filter(({ item, classification }) => {
      if (classification.skip) {
        return false;
      }
      const age = item.publishedAt ? now - item.publishedAt : 0;
      const maxAge = this.state.initialized ? MAX_ITEM_AGE_MS : INITIAL_BACKFILL_MAX_AGE_MS;
      return age <= maxAge;
    });

    const selected = this.state.initialized
      ? publishable.slice(0, MAX_POSTS_PER_POLL)
      : publishable.slice(-INITIAL_BACKFILL_COUNT);
    const selectedGuids = new Set(selected.map(({ item }) => item.guid));
    const toMarkOnly = fresh
      .filter(({ item }) => !selectedGuids.has(item.guid))
      // Ha egy körben túl sok friss hír jött, a maradék a következő körre marad.
      .filter(({ item, classification }) => !(this.state.initialized
        && !classification.skip
        && publishable.some((entry) => entry.item.guid === item.guid)))
      .map(({ item }) => item.guid);

    return { selected, toMarkOnly };
  }

  // A teljes hírfolyamból megtanulja, melyik Major fut épp (város + név), a régi adatokat eldobja.
  learnMajors(items, now = Date.now()) {
    const cities = learnMajorCities(items, this.state.majorCities ?? {});
    for (const [city, info] of Object.entries(cities)) {
      if (now - Number(info?.lastSeenAt ?? 0) > MAJOR_STATE_RETENTION_MS) {
        delete cities[city];
      }
    }
    this.state.majorCities = cities;
    const teams = { ...(this.state.majorTeams ?? {}) };
    for (const [token, seenAt] of Object.entries(teams)) {
      if (now - Number(seenAt) > MAJOR_STATE_RETENTION_MS) {
        delete teams[token];
      }
    }
    this.state.majorTeams = teams;
  }

  // Időrendben osztályoz: a Major-meccsnek felismert hírek csapatait megjegyzi, így a később jövő,
  // városnév nélküli Major-meccsek is felismerhetők ("MOUZ beat PARIVISION ...").
  classifyItems(items, now = Date.now()) {
    const activeCities = activeMajorCities(this.state.majorCities ?? {}, now);
    const sorted = [...items].sort((a, b) => (a.publishedAt ?? 0) - (b.publishedAt ?? 0));
    return sorted.map((item) => {
      const classification = classifyNews(item, {
        includeInterviews: this.includeInterviews,
        activeCities,
        activeTeams: activeMajorTeams(this.state.majorTeams ?? {}, now),
      });
      if (classification.major?.isMajor && !classification.skip) {
        this.state.majorTeams = learnMajorTeams(
          item.title,
          this.state.majorTeams ?? {},
          item.publishedAt ?? now,
          Object.keys(this.state.majorCities ?? {}),
        );
      }
      return { item, classification };
    });
  }

  async buildPayload(item, classification) {
    const summary = await this.translate(item.description, { title: item.title });
    const { category, flags, major } = classification;

    const badges = [`**${category.emoji} ${category.label}**`];
    if (flags.major) {
      badges.push(`🌟 ${major?.name ?? 'Major'}`);
      if (major?.stage) {
        badges.push(`🎯 ${major.stage}`);
      }
    } else if (category.key === 'title' && flags.tierOne) {
      badges.push('🌟 Kiemelt torna');
    }
    if (flags.hungarian) {
      badges.push('🇭🇺 Magyar vonatkozás');
    }

    const descriptionParts = [badges.join('  ·  ')];
    if (summary.text) {
      descriptionParts.push(`> ${truncate(summary.text, 900)}`);
    }

    // Szándékosan nincs fejléc (author), lábléc és időbélyeg: a megjelenés ideje a "Megjelent" mezőben látszik.
    const embed = new EmbedBuilder()
      .setColor(category.color)
      .setTitle(truncate(item.title, 256))
      .setDescription(descriptionParts.join('\n\n'));

    if (item.link) {
      embed.setURL(item.link);
    }
    if (item.publishedAt) {
      embed.addFields(
        { name: 'Forrás', value: item.link ? `[HLTV.org](${item.link})` : 'HLTV.org', inline: true },
        { name: 'Megjelent', value: `<t:${Math.floor(item.publishedAt / 1000)}:R>`, inline: true },
      );
    }
    if (item.imageUrl) {
      embed.setImage(item.imageUrl);
    }

    const components = item.link
      ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('Teljes cikk a HLTV-n')
          .setEmoji('📰')
          .setStyle(ButtonStyle.Link)
          .setURL(item.link),
      )]
      : [];

    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  async poll() {
    if (this.isPolling) {
      return;
    }
    this.isPolling = true;
    try {
      let items;
      try {
        items = await this.fetchFeed();
      } catch (error) {
        this.noteFetchFailure(error);
        return;
      }
      this.noteFetchSuccess();

      this.learnMajors(items);
      const { selected, toMarkOnly } = this.selectItemsToPublish(items);
      // A Major-tudás minden körben frissülhet, ezért mindig mentünk.
      let changed = true;
      let postedCount = 0;
      toMarkOnly.forEach((guid) => this.markSeen(guid));

      if (selected.length > 0) {
        const channel = await this.ensureChannel();
        if (!channel) {
          console.warn(`EsportsNewsService: nem található az e-sport csatorna (${this.channelId}).`);
          return;
        }
        for (const { item, classification } of selected) {
          try {
            const payload = await this.buildPayload(item, classification);
            await channel.send(payload);
            this.markSeen(item.guid);
            this.state.lastPostedAt = Date.now();
            postedCount += 1;
            changed = true;
          } catch (error) {
            const failures = (this.sendFailures.get(item.guid) ?? 0) + 1;
            this.sendFailures.set(item.guid, failures);
            console.error(`EsportsNewsService: nem sikerült hírt küldeni (${item.guid}, ${failures}. próba): ${error.message}`);
            if (failures >= 3) {
              // Egy tartósan küldhetetlen hír ne akassza meg a többit.
              this.markSeen(item.guid);
              this.sendFailures.delete(item.guid);
              changed = true;
            }
            break;
          }
        }
      }

      if (!this.state.initialized) {
        // Első futás: a nem kiposztolt régebbi hírek is láttamozva lesznek.
        items.forEach((item) => this.markSeen(item.guid));
        this.state.initialized = true;
        console.log(`✅ E-sport hírolvasó elindult: ${items.length} HLTV hír beolvasva, ${postedCount} friss hír kiküldve`);
      }
      if (changed) {
        await this.saveState();
      }
    } catch (error) {
      console.error(`EsportsNewsService poll hiba: ${error.message}`);
    } finally {
      this.isPolling = false;
      this.scheduleNext();
    }
  }
}

module.exports = EsportsNewsService;
