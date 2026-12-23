const STEAM_API_BASE_URL = 'https://api.steampowered.com';
const { runWithRetry, parseRetryAfterMs } = require('./networkRetry');

const CS2_APP_ID = 730;
const REQUEST_TIMEOUT_MS = 8000;
const REQUEST_MAX_ATTEMPTS = Number.isFinite(Number.parseInt(process.env.STEAM_REQUEST_MAX_ATTEMPTS ?? '3', 10))
  ? Math.max(1, Math.min(6, Number.parseInt(process.env.STEAM_REQUEST_MAX_ATTEMPTS ?? '3', 10)))
  : 3;
const REQUEST_RETRY_BASE_DELAY_MS = Number.isFinite(Number.parseInt(process.env.STEAM_REQUEST_RETRY_BASE_DELAY_MS ?? '600', 10))
  ? Math.max(100, Number.parseInt(process.env.STEAM_REQUEST_RETRY_BASE_DELAY_MS ?? '600', 10))
  : 600;
const REQUEST_RETRY_MAX_DELAY_MS = Number.isFinite(Number.parseInt(process.env.STEAM_REQUEST_RETRY_MAX_DELAY_MS ?? '10000', 10))
  ? Math.max(500, Number.parseInt(process.env.STEAM_REQUEST_RETRY_MAX_DELAY_MS ?? '10000', 10))
  : 10000;
const CACHE_TTL_MS = 60_000;
const STEAM_ID64_OFFSET = BigInt('76561197960265728');
const STEAM_ID64_REGEX = /^\d{16,20}$/;
const STEAM_ID2_REGEX = /^steam_[0-5]:([01]):(\d+)$/i;
const STEAM_ID3_REGEX = /^\[?U:([0-5]):(\d+)(?::\d+)?\]?$/i;

const cache = new Map();

class SteamServiceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'SteamServiceError';
    this.cause = options.cause;
    this.status = options.status ?? null;
    this.code = options.code ?? 'STEAM_ERROR';
  }
}

function ensureSteamKey() {
  const apiKey = process.env.STEAM_WEB_API_KEY;
  if (!apiKey) {
    throw new SteamServiceError('A STEAM_WEB_API_KEY nincs beállítva.', {
      code: 'STEAM_API_KEY_MISSING',
    });
  }
  return apiKey.trim();
}

async function steamFetch(path, params = {}) {
  const apiKey = ensureSteamKey();
  const searchParams = new URLSearchParams({ key: apiKey, ...params });

  return runWithRetry(
    async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const response = await fetch(`${STEAM_API_BASE_URL}${path}?${searchParams.toString()}`, {
          method: 'GET',
          signal: controller.signal,
        });

        const text = await response.text();
        let data = null;
        if (text && text.length) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }

        if (!response.ok) {
          const message = data?.message ?? text ?? `Steam API hiba (${response.status})`;
          const code = data?.error
            ?? ((response.status === 401 || response.status === 403) ? 'STEAM_FORBIDDEN' : 'STEAM_HTTP_ERROR');
          const serviceError = new SteamServiceError(message, {
            status: response.status,
            code,
          });
          serviceError.retryAfterMs = parseRetryAfterMs(response.headers?.get('retry-after'));
          throw serviceError;
        }

        return data;
      } catch (error) {
        if (error.name === 'AbortError') {
          throw new SteamServiceError('A Steam API nem válaszolt időben.', {
            code: 'STEAM_TIMEOUT',
            cause: error,
          });
        }
        if (error instanceof SteamServiceError) {
          throw error;
        }
        throw new SteamServiceError('Ismeretlen Steam API hiba történt.', {
          code: 'STEAM_UNKNOWN',
          cause: error,
          status: error?.status ?? null,
        });
      } finally {
        clearTimeout(timeout);
      }
    },
    {
      maxAttempts: REQUEST_MAX_ATTEMPTS,
      baseDelayMs: REQUEST_RETRY_BASE_DELAY_MS,
      maxDelayMs: REQUEST_RETRY_MAX_DELAY_MS,
      shouldRetry: (error) => {
        const status = Number(error?.status ?? 0);
        if (status === 429 || status >= 500) {
          return true;
        }
        return error?.code === 'STEAM_TIMEOUT' || error?.name === 'AbortError';
      },
      onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
        const nextAttempt = Math.min(maxAttempts, attempt + 1);
        const status = Number(error?.status ?? 0) || 'n/a';
        console.warn(`Steam API retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
      },
    },
  );
}
function getCached(key) {
  const cached = cache.get(key);
  if (!cached) {
    return null;
  }
  if (Date.now() > cached.expiresAt) {
    cache.delete(key);
    return null;
  }
  return cached.value;
}

function setCache(key, value, ttl = CACHE_TTL_MS) {
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttl,
  });
}

function normalizeSteamId64(rawSteamId) {
  const candidate = String(rawSteamId ?? '').trim();
  if (!STEAM_ID64_REGEX.test(candidate)) {
    throw new SteamServiceError(
      'Érvénytelen Steam ID. Használj Steam64 azonosítót, Steam profil linket vagy SteamID2/SteamID3 formátumot.',
      { code: 'STEAM_ID_INVALID' },
    );
  }
  return candidate;
}

function steamId2ToSteam64(rawSteamId) {
  const match = STEAM_ID2_REGEX.exec(String(rawSteamId ?? '').trim());
  if (!match) {
    return null;
  }

  try {
    const authServer = BigInt(match[1]);
    const accountNumber = BigInt(match[2]);
    const accountId = accountNumber * 2n + authServer;
    return (STEAM_ID64_OFFSET + accountId).toString();
  } catch {
    return null;
  }
}

function steamId3ToSteam64(rawSteamId) {
  const match = STEAM_ID3_REGEX.exec(String(rawSteamId ?? '').trim());
  if (!match) {
    return null;
  }

  try {
    const accountId = BigInt(match[2]);
    return (STEAM_ID64_OFFSET + accountId).toString();
  } catch {
    return null;
  }
}

function parseSteamInput(rawSteamId) {
  if (rawSteamId == null) {
    return { type: 'missing' };
  }

  let input = String(rawSteamId).trim();
  if (!input) {
    return { type: 'missing' };
  }

  const steamId2 = steamId2ToSteam64(input);
  if (steamId2) {
    return { type: 'steam64', value: steamId2 };
  }

  const steamId3 = steamId3ToSteam64(input);
  if (steamId3) {
    return { type: 'steam64', value: steamId3 };
  }

  if (!/^https?:\/\//i.test(input) && input.includes('steamcommunity.com')) {
    return parseSteamInput(`https://${input}`);
  }

  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length >= 2 && segments[0].toLowerCase() === 'profiles') {
        return { type: 'steam64', value: segments[1] };
      }
      if (segments.length >= 2 && segments[0].toLowerCase() === 'id') {
        return { type: 'vanity', value: segments[1] };
      }
      if (segments.length) {
        const lastSegment = segments[segments.length - 1];
        if (STEAM_ID64_REGEX.test(lastSegment)) {
          return { type: 'steam64', value: lastSegment };
        }
        return { type: 'vanity', value: lastSegment };
      }
    } catch {
    // Ha nem sikerül URL-ként értelmezni, essünk vissza a szöveg feldolgozására.
    }
  }

  const digitsOnly = input.replace(/\D+/g, '');
  if (STEAM_ID64_REGEX.test(digitsOnly)) {
    return { type: 'steam64', value: digitsOnly };
  }

  const vanityCandidate = input.split(/[/?#]/)[0];
  if (vanityCandidate) {
    return { type: 'vanity', value: vanityCandidate };
  }

  return { type: 'invalid' };
}

async function resolveVanityUrl(vanity) {
  const candidate = String(vanity ?? '').trim();
  if (!candidate) {
    return null;
  }

  const data = await steamFetch('/ISteamUser/ResolveVanityURL/v1/', {
    vanityurl: candidate,
  });

  const response = data?.response;
  if (!response || Number(response.success) !== 1 || !response.steamid) {
    return null;
  }

  return response.steamid;
}

async function resolveSteamId64(rawSteamId) {
  const parsed = parseSteamInput(rawSteamId);

  if (parsed.type === 'missing') {
    throw new SteamServiceError('Nem adtál meg Steam azonosítót.', {
      code: 'STEAM_ID_MISSING',
    });
  }

  if (parsed.type === 'steam64') {
    return normalizeSteamId64(parsed.value);
  }

  if (parsed.type === 'vanity') {
    const resolved = await resolveVanityUrl(parsed.value);
    if (!resolved) {
      throw new SteamServiceError(
        'Nem találtam Steam profilt ezzel a névvel. Ellenőrizd, hogy helyes-e az egyedi URL vagy a felhasználónév.',
        { code: 'STEAM_VANITY_NOT_FOUND' },
      );
    }
    return normalizeSteamId64(resolved);
  }

  throw new SteamServiceError(
    'Érvénytelen Steam azonosító. Adj meg Steam64 ID-t, Steam profil linket, SteamID2-t vagy SteamID3-at.',
    { code: 'STEAM_ID_INVALID' },
  );
}

async function fetchPlayerSummary(steamId) {
  const data = await steamFetch('/ISteamUser/GetPlayerSummaries/v2/', {
    steamids: steamId,
  });
  return data?.response?.players?.[0] ?? null;
}

// A Steam-név és a profilkép (a /párosítás panelje a régi, nem igazolt összekötésnél mutatja). Kulcs nélkül null.
async function getPlayerSummary(steamId64) {
  if (!isSteamConfigured() || !/^7656119\d{10}$/.test(String(steamId64 ?? ''))) return null;
  const key = `summary:${steamId64}`;
  const cached = getCached(key);
  if (cached) return cached;
  const player = await fetchPlayerSummary(String(steamId64));
  if (!player) return null;
  const summary = {
    name: typeof player.personaname === 'string' ? player.personaname.slice(0, 64) : null,
    avatarUrl: player.avatarfull ?? player.avatarmedium ?? null,
  };
  setCache(key, summary);
  return summary;
}

// Amit egy Steam-fiók elárul magáról (az admin-jelentések kártyájához, arenaReports.js): mikor készült, mennyit játszott a
// CS2-vel (csak nyilvános profilnál), és van-e kitiltása. Ami nem kérdezhető le, az null; kulcs nélkül minden null.
async function getAccountFacts(steamId64) {
  const empty = { avatarUrl: null, createdAt: null, cs2Hours: null, vacBans: null, gameBans: null, daysSinceLastBan: null };
  if (!isSteamConfigured() || !/^7656119\d{10}$/.test(String(steamId64 ?? ''))) return empty;
  const id = String(steamId64);
  const quietly = (task) => task.catch(() => null);
  const [player, bans, games] = await Promise.all([
    quietly(fetchPlayerSummary(id)), quietly(fetchPlayerBans(id)), quietly(fetchOwnedGames(id)),
  ]);
  const minutes = Number(games?.find((game) => game?.appid === CS2_APP_ID)?.playtime_forever);
  const count = (value) => (bans && Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : null);
  return {
    avatarUrl: player?.avatarfull ?? player?.avatarmedium ?? null,
    createdAt: Number(player?.timecreated) > 0 ? Number(player.timecreated) * 1000 : null,
    cs2Hours: minutes > 0 ? Math.floor(minutes / 60) : null,
    vacBans: count(bans?.NumberOfVACBans),
    gameBans: count(bans?.NumberOfGameBans),
    daysSinceLastBan: count(bans?.DaysSinceLastBan),
  };
}

async function fetchCs2Stats(steamId) {
  return steamFetch('/ISteamUserStats/GetUserStatsForGame/v2/', {
    steamid: steamId,
    appid: CS2_APP_ID,
  });
}

async function fetchPlayerBans(steamId) {
  const data = await steamFetch('/ISteamUser/GetPlayerBans/v1/', {
    steamids: steamId,
  });
  return data?.players?.[0] ?? null;
}

async function fetchSteamLevel(steamId) {
  const data = await steamFetch('/IPlayerService/GetSteamLevel/v1/', {
    steamid: steamId,
  });
  return data?.response?.player_level ?? null;
}

async function fetchOwnedGames(steamId) {
  const data = await steamFetch('/IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId,
    include_appinfo: 'false',
    include_played_free_games: 'true',
  });
  return data?.response?.games ?? [];
}

function parseStatValue(statsMap, key) {
  if (!statsMap.has(key)) {
    return null;
  }
  const value = Number.parseFloat(statsMap.get(key));
  return Number.isFinite(value) ? value : null;
}

function statsArrayToMap(statsArray = []) {
  const map = new Map();
  for (const entry of statsArray) {
    if (entry?.name) {
      map.set(entry.name, entry.value);
    }
  }
  return map;
}

function computeDerivedStats(statsMap) {
  const profileRank = parseStatValue(statsMap, 'player_profile_rank');

  const commendFriendly = parseStatValue(statsMap, 'commend_friendly');
  const commendTeaching = parseStatValue(statsMap, 'commend_teaching');
  const commendLeadership = parseStatValue(statsMap, 'commend_leader');

  const kills = parseStatValue(statsMap, 'total_kills');
  const deaths = parseStatValue(statsMap, 'total_deaths');
  const matchWins = parseStatValue(statsMap, 'total_matches_won');
  const roundWins = parseStatValue(statsMap, 'total_wins');
  const wins = matchWins ?? roundWins;
  const matches = parseStatValue(statsMap, 'total_matches_played');
  const mvps = parseStatValue(statsMap, 'total_mvps');
  const shotsHit = parseStatValue(statsMap, 'total_shots_hit');
  const shotsFired = parseStatValue(statsMap, 'total_shots_fired');
  const headshotKills = parseStatValue(statsMap, 'total_kills_headshot');
  const damage = parseStatValue(statsMap, 'total_damage_done');
  const knifeKills = parseStatValue(statsMap, 'total_kills_knife');
  const timePlayedSeconds = parseStatValue(statsMap, 'total_time_played');

  const kd = kills != null && deaths != null && deaths > 0
    ? kills / deaths
    : null;
  const winRate = matchWins != null && matches != null && matches > 0
    ? (matchWins / matches) * 100
    : (roundWins != null && matches != null && matches > 0 && roundWins <= matches
      ? (roundWins / matches) * 100
      : null);
  const acc = shotsHit != null && shotsFired != null && shotsFired > 0
    ? (shotsHit / shotsFired) * 100
    : null;
  const hsPercent = headshotKills != null && kills != null && kills > 0
    ? (headshotKills / kills) * 100
    : null;

  return {
    kills,
    deaths,
    wins,
    matches,
    mvps,
    damage,
    knifeKills,
    shotsHit,
    shotsFired,
    headshotKills,
    timePlayedSeconds,
    kd,
    winRate,
    accuracy: acc,
    headshotPercent: hsPercent,
    profileRank,
    commendations: {
      friendly: commendFriendly,
      teaching: commendTeaching,
      leadership: commendLeadership,
    },
  };
}

function steam64ToSteam32(steamId) {
  try {
    const value = BigInt(steamId);
    const converted = value - STEAM_ID64_OFFSET;
    if (converted < 0) {
      return null;
    }
    return converted.toString();
  } catch {
    return null;
  }
}

async function getCs2StatsBySteamId(rawSteamId) {
  const steamId = await resolveSteamId64(rawSteamId);
  const cacheKey = `cs2:stats:${steamId}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  const summary = await fetchPlayerSummary(steamId);
  const [statsResponse, banInfo, level, ownedGames] = await Promise.all([
    fetchCs2Stats(steamId).catch((error) => {
      if (error instanceof SteamServiceError && error.status === 403) {
        throw new SteamServiceError('A profil statisztikái privátok vagy nem érhetők el.', {
          code: 'STEAM_PROFILE_PRIVATE',
          status: error.status,
        });
      }
      if (error instanceof SteamServiceError && error.status === 404) {
        throw new SteamServiceError('Nem találtam CS2 statisztikát ehhez a Steam ID-hoz.', {
          code: 'STEAM_STATS_NOT_FOUND',
          status: error.status,
        });
      }
      throw error;
    }),
    fetchPlayerBans(steamId).catch(() => null),
    fetchSteamLevel(steamId).catch(() => null),
    fetchOwnedGames(steamId).catch(() => null),
  ]);

  const statsArray = statsResponse?.playerstats?.stats;
  if (!Array.isArray(statsArray) || !statsArray.length) {
    throw new SteamServiceError('Nem találtam statisztikát a megadott felhasználónál.', {
      code: 'STEAM_STATS_EMPTY',
    });
  }

  const statsMap = statsArrayToMap(statsArray);
  const derived = computeDerivedStats(statsMap);
  const {
    commendations,
    profileRank,
    ...coreTotals
  } = derived;

  const csGame = Array.isArray(ownedGames)
    ? ownedGames.find((game) => game?.appid === CS2_APP_ID)
    : null;
  const steamPlaytimeMinutes = csGame?.playtime_forever ?? null;
  const steamPlaytimeMinutesNumber = steamPlaytimeMinutes == null
    ? null
    : Number(steamPlaytimeMinutes);
  const steamPlaytimeSeconds = Number.isFinite(steamPlaytimeMinutesNumber)
    ? steamPlaytimeMinutesNumber * 60
    : null;
  const totals = {
    ...coreTotals,
    timePlayedSeconds: steamPlaytimeSeconds,
  };

  const result = {
    steamId,
    steamId32: steam64ToSteam32(steamId),
    displayName: summary?.personaname ?? 'Ismeretlen',
    avatar: summary?.avatarfull ?? summary?.avatar ?? null,
    profileUrl: summary?.profileurl ?? null,
    countryCode: summary?.loccountrycode ?? null,
    level: level ?? null,
    accountCreatedAt: summary?.timecreated ? Number(summary.timecreated) : null,
    bans: banInfo
      ? {
        communityBanned: Boolean(banInfo.CommunityBanned),
        economyBan: banInfo.EconomyBan ?? 'none',
        vacBans: Number.parseInt(banInfo.NumberOfVACBans ?? 0, 10),
        gameBans: Number.parseInt(banInfo.NumberOfGameBans ?? 0, 10),
        daysSinceLastBan: Number.parseInt(banInfo.DaysSinceLastBan ?? 0, 10),
      }
      : null,
    statsFetchedAt: new Date().toISOString(),
    totals,
    commendations,
    profileRank,
  };

  setCache(cacheKey, result);
  return result;
}

function isSteamConfigured() {
  return Boolean(process.env.STEAM_WEB_API_KEY?.trim());
}

module.exports = {
  getAccountFacts,
  getCs2StatsBySteamId,
  getPlayerSummary,
  isSteamConfigured,
  resolveSteamId64,
  SteamServiceError,
};

