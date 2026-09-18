const { resolveSteamId64, SteamServiceError } = require('./steam');

const { runWithRetry, parseRetryAfterMs } = require('./networkRetry');

const FACEIT_API_BASE_URL = 'https://open.faceit.com/data/v4';
const REQUEST_TIMEOUT_MS = 8000;
const REQUEST_MAX_ATTEMPTS = Number.isFinite(Number.parseInt(process.env.FACEIT_REQUEST_MAX_ATTEMPTS ?? '3', 10))
  ? Math.max(1, Math.min(6, Number.parseInt(process.env.FACEIT_REQUEST_MAX_ATTEMPTS ?? '3', 10)))
  : 3;
const REQUEST_RETRY_BASE_DELAY_MS = Number.isFinite(Number.parseInt(process.env.FACEIT_REQUEST_RETRY_BASE_DELAY_MS ?? '600', 10))
  ? Math.max(100, Number.parseInt(process.env.FACEIT_REQUEST_RETRY_BASE_DELAY_MS ?? '600', 10))
  : 600;
const REQUEST_RETRY_MAX_DELAY_MS = Number.isFinite(Number.parseInt(process.env.FACEIT_REQUEST_RETRY_MAX_DELAY_MS ?? '10000', 10))
  ? Math.max(500, Number.parseInt(process.env.FACEIT_REQUEST_RETRY_MAX_DELAY_MS ?? '10000', 10))
  : 10000;
const CACHE_TTL_MS = 60_000;

const cache = new Map();

class FaceitServiceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'FaceitServiceError';
    this.cause = options.cause;
    this.status = options.status ?? null;
    this.code = options.code ?? 'FACEIT_ERROR';
  }
}

function ensureApiKey() {
  const apiKey = process.env.FACEIT_API_KEY;
  if (!apiKey) {
    throw new FaceitServiceError(
      'A FACEIT_API_KEY környezeti változó nincs beállítva.',
      { code: 'FACEIT_API_KEY_MISSING' },
    );
  }
  return apiKey.trim();
}

async function faceitFetch(path, options = {}) {
  const apiKey = ensureApiKey();

  return runWithRetry(
    async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const response = await fetch(`${FACEIT_API_BASE_URL}${path}`, {
          ...options,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
            ...(options.headers ?? {}),
          },
          signal: controller.signal,
        });

        const text = await response.text();
        const data = text.length ? JSON.parse(text) : null;

        if (!response.ok) {
          const message = data?.message ?? `FACEIT API hiba (${response.status})`;
          const serviceError = new FaceitServiceError(message, {
            status: response.status,
            code: data?.error ?? 'FACEIT_HTTP_ERROR',
          });
          serviceError.retryAfterMs = parseRetryAfterMs(response.headers?.get('retry-after'));
          throw serviceError;
        }

        return data;
      } catch (error) {
        if (error.name === 'AbortError') {
          throw new FaceitServiceError('A FACEIT API nem válaszolt időben.', {
            code: 'FACEIT_TIMEOUT',
            cause: error,
          });
        }
        if (error instanceof FaceitServiceError) {
          throw error;
        }
        throw new FaceitServiceError('Ismeretlen hiba történt a FACEIT lekérés közben.', {
          code: 'FACEIT_UNKNOWN',
          cause: error,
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
        return error?.code === 'FACEIT_TIMEOUT' || error?.name === 'AbortError';
      },
      onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
        const nextAttempt = Math.min(maxAttempts, attempt + 1);
        const status = Number(error?.status ?? 0) || 'n/a';
        console.warn(`FACEIT API retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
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

function parseNumberField(value) {
  if (value == null) {
    return null;
  }

  const cleaned = String(value).replace(/[^\d.,-]/g, '').replace(',', '.');
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePercentField(value) {
  const parsed = parseNumberField(value);
  return parsed == null ? null : Math.max(0, Math.min(100, parsed));
}

function buildRecentResultString(results) {
  if (!Array.isArray(results) || !results.length) {
    return 'Nincs adat';
  }

  return results
    .slice(-10)
    .map((entry) => (entry === '1' || entry === 1 ? '?' : '?'))
    .join(' ');
}

function extractBestMap(segments = []) {
  if (!Array.isArray(segments) || !segments.length) {
    return null;
  }

  const mapSegments = segments.filter((segment) => {
    const mode = segment?.mode ?? segment?.segment_type ?? segment?.type;
    return typeof mode === 'string' && mode.toLowerCase().includes('map');
  });

  if (!mapSegments.length) {
    return null;
  }

  mapSegments.sort((a, b) => {
    const winA = parsePercentField(a?.stats?.['Win Rate %'] ?? a?.stats?.winRate);
    const winB = parsePercentField(b?.stats?.['Win Rate %'] ?? b?.stats?.winRate);
    return (winB ?? 0) - (winA ?? 0);
  });

  const top = mapSegments[0];
  const name = top?.segment ?? top?.label ?? 'Ismeretlen pálya';
  const winRate = parsePercentField(top?.stats?.['Win Rate %'] ?? top?.stats?.winRate);
  const matches = parseNumberField(top?.stats?.Matches ?? top?.stats?.matches);

  return {
    name,
    winRate,
    matches,
  };
}

async function fetchFaceitPlayerBySteamId(steamId) {
  return faceitFetch(`/players?game=cs2&game_player_id=${encodeURIComponent(steamId)}`);
}

async function fetchFaceitStatsByPlayerId(playerId) {
  return faceitFetch(`/players/${encodeURIComponent(playerId)}/stats/cs2`);
}

async function getFaceitStatsBySteamId(rawSteamId) {
  let steamId;
  try {
    steamId = await resolveSteamId64(rawSteamId);
  } catch (error) {
    if (error instanceof SteamServiceError) {
      throw new FaceitServiceError(error.message, {
        code: error.code?.replace('STEAM_', 'FACEIT_') ?? 'FACEIT_STEAM_ERROR',
        status: error.status ?? null,
        cause: error,
      });
    }
    throw error;
  }
  const cacheKey = `faceit:stats:${steamId}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  const player = await fetchFaceitPlayerBySteamId(steamId);
  if (!player?.player_id) {
    throw new FaceitServiceError('Nem találtam FACEIT profilt ehhez a Steam ID-hoz.', {
      code: 'FACEIT_PLAYER_NOT_FOUND',
      status: 404,
    });
  }

  const stats = await fetchFaceitStatsByPlayerId(player.player_id).catch((error) => {
    if (error instanceof FaceitServiceError && error.status === 404) {
      return null;
    }
    throw error;
  });

  const lifetime = stats?.lifetime ?? {};

  const result = {
    steamId,
    playerId: player.player_id,
    nickname: player.nickname ?? 'Ismeretlen',
    avatar: player.avatar ?? null,
    country: player.country ?? null,
    membership: player.membership ?? 'free',
    region: player.region ?? null,
    faceitElo: player.games?.cs2?.faceit_elo ?? null,
    skillLevel: player.games?.cs2?.skill_level ?? null,
    skillLabel: player.games?.cs2?.skill_level_label ?? null,
    skillImage: player.games?.cs2?.faceit_skill_image ?? player.games?.cs2?.skill_level_image ?? null,
    statsFetchedAt: new Date().toISOString(),
    lifetime: {
      matches: parseNumberField(lifetime.Matches ?? lifetime.matches),
      winRate: parsePercentField(lifetime['Win Rate %'] ?? lifetime.winRate),
      kdRatio: parseNumberField(lifetime['Average K/D Ratio'] ?? lifetime['Average K/D'] ?? lifetime.kd),
      headshotPercent: parsePercentField(lifetime['Average Headshots %'] ?? lifetime.headshot),
      tripleKills: parseNumberField(lifetime['Triple Kills']),
      quadKills: parseNumberField(lifetime['Quadro Kills'] ?? lifetime['Quadra Kills']),
      pentaKills: parseNumberField(lifetime['Penta Kills']),
      recentResults: Array.isArray(lifetime['Recent Results']) ? lifetime['Recent Results'] : [],
      averageKills: parseNumberField(lifetime['Average Kills']),
      averageDeaths: parseNumberField(lifetime['Average Deaths']),
      averageAssists: parseNumberField(lifetime['Average Assists']),
    },
    bestMap: extractBestMap(stats?.segments),
  };

  setCache(cacheKey, result);
  return result;
}

function isFaceitConfigured() {
  return Boolean(process.env.FACEIT_API_KEY?.trim());
}

module.exports = {
  getFaceitStatsBySteamId,
  isFaceitConfigured,
  FaceitServiceError,
};
