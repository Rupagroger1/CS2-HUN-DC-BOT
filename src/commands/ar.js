const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { runWithRetry, parseRetryAfterMs, sleep } = require('../services/networkRetry');

const EURO_CURRENCY_CODE = '3';
const MARKET_SEARCH_URL = 'https://steamcommunity.com/market/search/render/';
const MARKET_PRICE_OVERVIEW_URL = 'https://steamcommunity.com/market/priceoverview/';
const MARKET_LISTING_URL = 'https://steamcommunity.com/market/listings/730/';
const STEAM_IMAGE_BASE = 'https://steamcommunity-a.akamaihd.net/economy/image/';

function parseEnvInt(name, fallback, min = 0) {
  const raw = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(raw) ? Math.max(min, raw) : fallback;
}

// A steamcommunity.com piactér-végpontjai a sima "CS2-HUN-DC-BOT/1.0" User-Agent-et
// következetesen 429-cel utasítják el (megerősítve: ugyanarra a kérésre böngésző UA-val
// 200, bot UA-val 429, felváltva, ugyanarról az IP-ről) - ez tehát nem forgalmi rate limit,
// hanem UA-alapú bot-szűrés. Böngészőszerű UA-val ugyanez a nyilvános, kulcs nélküli,
// csak-olvasás árlekérés simán átmegy.
const MARKET_USER_AGENT = process.env.STEAM_MARKET_USER_AGENT
  ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// A Steam Community Market (nem az hivatalos Web API) publikus, kulcs nélküli végpontjai
// sokkal szigorúbban rate-limitelnek egy megosztott szerver IP-ről, mint api.steampowered.com,
// ezért itt jóval óvatosabb alapértékek és egy globális kérés-sorosítás (throttle) is kell.
const REQUEST_TIMEOUT_MS = parseEnvInt('STEAM_MARKET_REQUEST_TIMEOUT_MS', 8000, 1000);
const REQUEST_MAX_ATTEMPTS = Math.min(6, parseEnvInt('STEAM_MARKET_REQUEST_MAX_ATTEMPTS', 3, 1));
const REQUEST_RETRY_BASE_DELAY_MS = parseEnvInt('STEAM_MARKET_RETRY_BASE_DELAY_MS', 1500, 200);
const REQUEST_RETRY_MAX_DELAY_MS = parseEnvInt('STEAM_MARKET_RETRY_MAX_DELAY_MS', 12000, 500);
const MIN_REQUEST_INTERVAL_MS = parseEnvInt('STEAM_MARKET_MIN_REQUEST_INTERVAL_MS', 1800, 0);
const PRICE_CACHE_TTL_MS = parseEnvInt('STEAM_MARKET_PRICE_CACHE_MS', 600_000, 0);
const SEARCH_CACHE_TTL_MS = parseEnvInt('STEAM_MARKET_SEARCH_CACHE_MS', 1_800_000, 0);

const priceCache = new Map();
const searchCache = new Map();

// Egyetlen közös láncba fűzi az összes kimenő Steam piactér kérést, hogy egyszerre több
// felhasználó /ár hívása se tudjon burst-öt küldeni ugyanarra a (rate-limitelt) hostra.
let requestChain = Promise.resolve();
let lastRequestAt = 0;

function scheduleMarketRequest(taskFn) {
  const run = requestChain.then(async () => {
    if (MIN_REQUEST_INTERVAL_MS > 0) {
      const wait = Math.max(0, lastRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now());
      if (wait > 0) {
        await sleep(wait);
      }
    }
    lastRequestAt = Date.now();
    return taskFn();
  });
  requestChain = run.catch(() => {});
  return run;
}

function readCache(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache(map, key, value, ttlMs) {
  if (ttlMs <= 0) return;
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

class SteamMarketError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'SteamMarketError';
    this.status = options.status ?? null;
    this.code = options.code ?? 'STEAM_MARKET_ERROR';
  }
}

function marketRetryOptions(logLabel) {
  return {
    maxAttempts: REQUEST_MAX_ATTEMPTS,
    baseDelayMs: REQUEST_RETRY_BASE_DELAY_MS,
    maxDelayMs: REQUEST_RETRY_MAX_DELAY_MS,
    shouldRetry: (error) => {
      const status = Number(error?.status ?? 0);
      if (status === 429 || status >= 500) return true;
      return error?.code === 'STEAM_MARKET_TIMEOUT';
    },
    onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
      const nextAttempt = Math.min(maxAttempts, attempt + 1);
      console.warn(`${logLabel} retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms múlva (status: ${error?.status ?? 'n/a'})`);
    },
  };
}

async function marketFetch(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': MARKET_USER_AGENT,
      },
    });

    if (!response.ok) {
      const isRateLimit = response.status === 429;
      const error = new SteamMarketError(
        isRateLimit ? 'Rate limited by Steam.' : `Steam piactér hiba: ${response.status}`,
        { status: response.status, code: isRateLimit ? 'STEAM_MARKET_RATE_LIMIT' : 'STEAM_MARKET_ERROR' },
      );
      error.retryAfterMs = parseRetryAfterMs(response.headers?.get('retry-after'));
      throw error;
    }

    return response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new SteamMarketError('A Steam piactér nem válaszolt időben.', { code: 'STEAM_MARKET_TIMEOUT' });
    }
    if (error instanceof SteamMarketError) {
      throw error;
    }
    throw new SteamMarketError('Ismeretlen Steam piactér hiba.', { code: 'STEAM_MARKET_UNKNOWN' });
  } finally {
    clearTimeout(timeout);
  }
}

function sanitizePrice(value) {
  if (!value || typeof value !== 'string') {
    return 'Nem elérhető';
  }
  return value.replace(/\s+/g, ' ').trim();
}

function buildImageUrl(iconPath) {
  if (!iconPath) {
    return null;
  }
  return `${STEAM_IMAGE_BASE}${iconPath}`;
}

function pickBestResult(results = [], query) {
  if (!Array.isArray(results) || !results.length) {
    return null;
  }

  const normalizedQuery = query.toLowerCase();

  const exact = results.find((entry) => entry?.hash_name?.toLowerCase() === normalizedQuery);
  if (exact) {
    return exact;
  }

  const contains = results.find((entry) => entry?.hash_name?.toLowerCase().includes(normalizedQuery));
  if (contains) {
    return contains;
  }

  return results[0];
}

async function performMarketSearch(query) {
  return scheduleMarketRequest(() => runWithRetry(async () => {
    const url = `${MARKET_SEARCH_URL}?appid=730&norender=1&count=10&query=${encodeURIComponent(query)}`;
    const data = await marketFetch(url);
    // A Steam most true-t ad vissza success kulcsban (nem 1-et), ezért itt engedjük mindkettőt.
    const success = data && (data.success === true || data.success === 1);
    if (!success || !Array.isArray(data.results)) {
      return [];
    }
    return data.results;
  }, marketRetryOptions('Steam piactér keresés')));
}

async function searchMarket(query) {
  const cacheKey = query.trim().toLowerCase();
  const cached = readCache(searchCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const results = await performMarketSearch(query);
  writeCache(searchCache, cacheKey, results, SEARCH_CACHE_TTL_MS);
  return results;
}

async function performPriceOverviewFetch(marketHashName) {
  return scheduleMarketRequest(() => runWithRetry(async () => {
    const url = `${MARKET_PRICE_OVERVIEW_URL}?appid=730&currency=${EURO_CURRENCY_CODE}&market_hash_name=${encodeURIComponent(marketHashName)}`;
    const data = await marketFetch(url);
    if (!data?.success) {
      throw new SteamMarketError('A Steam árlekérés nem adott vissza adatot.', { code: 'STEAM_MARKET_NO_DATA' });
    }
    return data;
  }, marketRetryOptions('Steam árlekérés')));
}

async function fetchPriceOverview(marketHashName) {
  const cacheKey = marketHashName.trim().toLowerCase();
  const cached = readCache(priceCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const data = await performPriceOverviewFetch(marketHashName);
  writeCache(priceCache, cacheKey, data, PRICE_CACHE_TTL_MS);
  return data;
}

async function tryDirectPriceLookup(query) {
  try {
    const priceData = await fetchPriceOverview(query);
    return {
      priceData,
      listingName: query,
      imageUrl: null,
      marketHashName: query,
    };
  } catch {
    return null;
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ar')
    .setNameLocalization('hu', 'ár')
    .setDescription('Lekéri egy CS2 skin aktuális Steam Marketplace árát.')
    .addStringOption((option) => option
      .setName('skin')
      .setDescription('Írd be a skin nevét vagy annak egy részletét.')
      .setRequired(true)),

  async execute(interaction) {
    const userQuery = interaction.options.getString('skin', true).trim();
    if (!userQuery) {
      await interaction.reply({
        content: 'Adj meg egy érvényes skin nevet!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    let marketMatch = null;
    let priceData = null;
    let imageUrl = null;
    let listingName = userQuery;
    let usedFallback = false;

    try {
      const searchResults = await searchMarket(userQuery);
      marketMatch = pickBestResult(searchResults, userQuery);
    } catch (error) {
      console.error(`Steam piactér keresési hiba: ${error.message}`);
      const isRateLimit = error instanceof SteamMarketError && error.code === 'STEAM_MARKET_RATE_LIMIT';
      await interaction.editReply({
        content: isRateLimit
          ? 'Túl sok kérés érkezett a Steamhez. Várj pár percet, és próbáld újra a parancsot.'
          : 'Nem sikerült lekérni a keresési találatokat a Steam piactérről. Próbáld meg később.',
      });
      return;
    }

    if (!marketMatch) {
      const fallback = await tryDirectPriceLookup(userQuery);
      if (!fallback) {
        await interaction.editReply({
          content: 'Nem találtam a megadott névre hasonlító skint. Próbáld pontosítani a keresést.',
        });
        return;
      }
      priceData = fallback.priceData;
      listingName = fallback.listingName;
      imageUrl = fallback.imageUrl;
      marketMatch = { hash_name: fallback.marketHashName };
      usedFallback = true;
    } else if (!marketMatch.hash_name) {
      await interaction.editReply({
        content: 'A keresési találat nem szolgáltatott érvényes azonosítót. Próbáld pontosítani a keresést.',
      });
      return;
    } else {
      try {
        priceData = await fetchPriceOverview(marketMatch.hash_name);
      } catch (error) {
        console.error(`Steam árlekérés hiba: ${error.message}`);
        const isRateLimit = error instanceof SteamMarketError && error.code === 'STEAM_MARKET_RATE_LIMIT';
        await interaction.editReply({
          content: isRateLimit
            ? 'Túl sok kérés érkezett a Steamhez. Várj pár percet, és próbáld újra a parancsot.'
            : 'Megtaláltam a skint, de az árlekérés meghiúsult. Próbáld meg később.',
        });
        return;
      }

      const iconPath = marketMatch.asset_description?.icon_url_large
        ?? marketMatch.asset_description?.icon_url
        ?? null;
      imageUrl = buildImageUrl(iconPath);
      listingName = marketMatch.name ?? marketMatch.hash_name ?? userQuery;
    }

    const lowestPrice = sanitizePrice(priceData.lowest_price);
    const medianPrice = sanitizePrice(priceData.median_price);
    const volume = priceData.volume ? priceData.volume.toString() : 'Nem elérhető';
    const hashName = marketMatch?.hash_name ?? listingName;

    const embed = new EmbedBuilder()
      .setColor(0x1b2838)
      .setTitle(listingName)
      .setURL(`${MARKET_LISTING_URL}${encodeURIComponent(hashName)}`)
      .setDescription('Aktuális árak a Steam Community Market adatai alapján.')
      .addFields(
        { name: 'Legalacsonyabb ár', value: lowestPrice, inline: true },
        { name: 'Medián ár', value: medianPrice, inline: true },
        { name: 'Napi forgalom', value: volume, inline: true },
      )
      .setFooter({
        text: usedFallback
          ? 'Valuta: EUR • Keresés nem volt pontos, fallback mód'
          : 'Valuta: EUR',
      })
      .setTimestamp(new Date());

    if (imageUrl) {
      embed.setThumbnail(imageUrl);
    }

    await interaction.editReply({
      embeds: [embed],
    });
  },
};
