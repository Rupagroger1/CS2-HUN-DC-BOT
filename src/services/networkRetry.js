const RETRIABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const RETRIABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value) {
  if (value == null) {
    return null;
  }

  const raw = String(value).trim();
  if (!raw) {
    return null;
  }

  const asNumber = Number(raw);
  if (Number.isFinite(asNumber)) {
    return Math.max(0, Math.ceil(asNumber * 1000));
  }

  const asDate = Date.parse(raw);
  if (Number.isFinite(asDate)) {
    return Math.max(0, asDate - Date.now());
  }

  return null;
}

function toSafePositiveInt(value, fallback, min = 1) {
  if (Number.isFinite(value)) {
    return Math.max(min, Math.floor(value));
  }
  const parsed = Number.parseInt(value, 10);
  if (Number.isFinite(parsed)) {
    return Math.max(min, parsed);
  }
  return fallback;
}

function computeBackoffMs(attempt, options = {}) {
  const baseDelayMs = toSafePositiveInt(options.baseDelayMs, 500);
  const maxDelayMs = toSafePositiveInt(options.maxDelayMs, 10_000);
  const jitterMs = toSafePositiveInt(options.jitterMs, 250, 0);

  const exponent = Math.max(0, attempt - 1);
  const backoff = Math.min(maxDelayMs, baseDelayMs * (2 ** exponent));
  const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
  return backoff + jitter;
}

function defaultShouldRetry(error) {
  if (!error) {
    return false;
  }

  const status = Number(error.status ?? error.responseStatus ?? 0);
  if (Number.isFinite(status) && RETRIABLE_STATUSES.has(status)) {
    return true;
  }

  if (error.name === 'AbortError') {
    return true;
  }

  const code = String(error.code ?? error.cause?.code ?? '').trim();
  if (code && RETRIABLE_CODES.has(code)) {
    return true;
  }

  return false;
}

function getRetryDelayFromError(error) {
  if (!error) {
    return null;
  }

  if (Number.isFinite(error.retryAfterMs)) {
    return Math.max(0, Math.ceil(error.retryAfterMs));
  }

  const retryAfterRaw = Number(error.retry_after ?? error.rawError?.retry_after);
  if (Number.isFinite(retryAfterRaw) && retryAfterRaw > 0) {
    return Math.ceil(retryAfterRaw * 1000);
  }

  return parseRetryAfterMs(error.retryAfterHeader ?? error.retryAfter);
}

async function runWithRetry(operation, options = {}) {
  const maxAttempts = toSafePositiveInt(options.maxAttempts, 3);
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation({ attempt, maxAttempts });
    } catch (error) {
      lastError = error;
      const shouldRetry = typeof options.shouldRetry === 'function'
        ? options.shouldRetry(error, attempt, maxAttempts)
        : defaultShouldRetry(error);
      if (!shouldRetry || attempt >= maxAttempts) {
        throw error;
      }

      const delayMs = getRetryDelayFromError(error)
        ?? computeBackoffMs(attempt, options);
      if (typeof options.onRetry === 'function') {
        options.onRetry({
          attempt,
          maxAttempts,
          delayMs,
          error,
        });
      }
      await sleep(delayMs);
    }
  }

  throw lastError ?? new Error('Retry operation failed');
}

module.exports = {
  runWithRetry,
  parseRetryAfterMs,
  computeBackoffMs,
  defaultShouldRetry,
  sleep,
};
