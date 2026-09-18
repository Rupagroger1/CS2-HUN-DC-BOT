const DEFAULT_ASYNC_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.ASYNC_OPERATION_TIMEOUT_MS ?? '12000', 10);
  return Number.isFinite(raw) ? Math.max(1000, raw) : 12000;
})();

function resolveTimeoutMs(timeoutMs) {
  if (!Number.isFinite(timeoutMs)) {
    return DEFAULT_ASYNC_TIMEOUT_MS;
  }
  return Math.max(1000, Math.floor(timeoutMs));
}

function createTimeoutError(label, timeoutMs) {
  const error = new Error(`${label} timeout (${timeoutMs}ms)`);
  error.code = 'ASYNC_OPERATION_TIMEOUT';
  error.timeoutMs = timeoutMs;
  return error;
}

function withTimeout(input, timeoutMs = DEFAULT_ASYNC_TIMEOUT_MS, label = 'Művelet') {
  const safeTimeoutMs = resolveTimeoutMs(timeoutMs);
  const promise = typeof input === 'function'
    ? Promise.resolve().then(input)
    : Promise.resolve(input);

  let timeoutHandle = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(createTimeoutError(label, safeTimeoutMs));
    }, safeTimeoutMs);
  });

  return Promise.race([promise, timeoutPromise])
    .finally(() => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_ASYNC_TIMEOUT_MS, label = 'HTTP request') {
  const safeTimeoutMs = resolveTimeoutMs(timeoutMs);
  const controller = new AbortController();
  let timeoutHandle = null;

  try {
    timeoutHandle = setTimeout(() => controller.abort(), safeTimeoutMs);
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw createTimeoutError(label, safeTimeoutMs);
    }
    throw error;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

module.exports = {
  DEFAULT_ASYNC_TIMEOUT_MS,
  fetchWithTimeout,
  withTimeout,
};
