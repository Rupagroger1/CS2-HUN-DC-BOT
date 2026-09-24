const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_SUMMARY_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_LOG_PATH = path.join(__dirname, '..', '..', 'data', 'restMonitor.log');
const DEFAULT_TOP_ROUTES = 5;
const DEFAULT_MAX_LOG_SIZE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_LOG_BACKUPS = 3;

function createStatsWindow(startedAt = Date.now()) {
  return {
    startedAt,
    totalResponses: 0,
    status429: 0,
    methodCounts: new Map(),
    routeCounts: new Map(),
    statusCounts: new Map(),
    rateLimitedEvents: 0,
    rateLimitedGlobalEvents: 0,
    invalidRequestWarnings: 0,
  };
}

function normalizeRoute(route, pathValue) {
  const base = String(route || pathValue || 'unknown').split('?')[0];
  return base.replace(/\b\d{17,20}\b/g, ':id');
}

function incrementMap(map, key, amount = 1) {
  const current = map.get(key) ?? 0;
  map.set(key, current + amount);
}

function mapToSortedEntries(map, limit = DEFAULT_TOP_ROUTES) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(1, limit))
    .map(([key, count]) => ({ key, count }));
}

class RestMonitor {
  constructor(client, options = {}) {
    this.client = client;
    this.summaryIntervalMs = Number.isFinite(options.summaryIntervalMs)
      ? Math.max(30_000, options.summaryIntervalMs)
      : DEFAULT_SUMMARY_INTERVAL_MS;
    this.topRoutes = Number.isFinite(options.topRoutes)
      ? Math.max(1, Math.min(20, options.topRoutes))
      : DEFAULT_TOP_ROUTES;
    this.writeFile = options.writeFile !== false;
    this.logPath = options.logPath || DEFAULT_LOG_PATH;
    this.consoleLogging = options.consoleLogging !== false;
    this.consoleRateLimit = options.consoleRateLimit !== false;
    this.consoleInvalidWarning = options.consoleInvalidWarning !== false;
    this.consoleSummary = options.consoleSummary !== false;
    this.maxLogSizeBytes = Number.isFinite(options.maxLogSizeBytes)
      ? Math.max(256 * 1024, options.maxLogSizeBytes)
      : DEFAULT_MAX_LOG_SIZE_BYTES;
    this.maxLogBackups = Number.isFinite(options.maxLogBackups)
      ? Math.max(1, Math.min(10, Math.floor(options.maxLogBackups)))
      : DEFAULT_MAX_LOG_BACKUPS;

    this.startedAt = Date.now();
    this.lifetime = createStatsWindow(this.startedAt);
    this.window = createStatsWindow(Date.now());
    this.timer = null;
    this.fileReadyPromise = null;
    this.writeQueue = Promise.resolve();
    this.started = false;
    this.lastRotateCheckAt = 0;

    this.lastRateLimit = null;
    this.lastInvalidWarning = null;
    this.paths429 = new Map();

    this.onResponse = this.onResponse.bind(this);
    this.onRateLimited = this.onRateLimited.bind(this);
    this.onInvalidRequestWarning = this.onInvalidRequestWarning.bind(this);
  }

  async ensureLogPath() {
    if (!this.writeFile || !this.logPath) {
      return;
    }
    if (!this.fileReadyPromise) {
      this.fileReadyPromise = fs.mkdir(path.dirname(this.logPath), { recursive: true })
        .catch((error) => {
          this.fileReadyPromise = null;
          throw error;
        });
    }
    await this.fileReadyPromise;
  }

  appendLog(record) {
    if (!this.writeFile || !this.logPath) {
      return;
    }

    const line = `${JSON.stringify(record)}\n`;
    this.writeQueue = this.writeQueue
      .then(async () => {
        await this.ensureLogPath();
        await this.maybeRotateLog();
        await fs.appendFile(this.logPath, line, 'utf8');
      })
      .catch((error) => {
        console.warn(`REST monitor log hiba: ${error.message}`);
      });
  }

  async maybeRotateLog() {
    if (!this.writeFile || !this.logPath || this.maxLogSizeBytes <= 0) {
      return;
    }

    const now = Date.now();
    if (now - this.lastRotateCheckAt < 10_000) {
      return;
    }
    this.lastRotateCheckAt = now;

    let stat = null;
    try {
      stat = await fs.stat(this.logPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
    }

    if (!stat || stat.size < this.maxLogSizeBytes) {
      return;
    }

    for (let index = this.maxLogBackups; index >= 1; index -= 1) {
      const source = `${this.logPath}.${index}`;
      const target = `${this.logPath}.${index + 1}`;
      try {
        if (index === this.maxLogBackups) {
          await fs.rm(source, { force: true });
        } else {
          await fs.rename(source, target);
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          throw error;
        }
      }
    }

    await fs.rename(this.logPath, `${this.logPath}.1`);
  }

  incrementResponseCounters(window, { method, route, status }) {
    window.totalResponses += 1;
    incrementMap(window.methodCounts, method);
    incrementMap(window.routeCounts, `${method} ${route}`);
    incrementMap(window.statusCounts, String(status));
    if (status === 429) {
      window.status429 += 1;
    }
  }

  // Diagnosztika: melyik konkrét üzenet/csatorna kap 429-et. (A discord.js a váratlan 429-eknél nem küld
  // 'rateLimited' eseményt, csak csendben újrapróbál, így e nélkül nem látszana, mi okozza őket.)
  record429(request, response, method) {
    const pathValue = String(request?.path || request?.route || 'unknown').split('?')[0];
    const channelId = (pathValue.match(/\/channels\/(\d{17,20})/) ?? [])[1] ?? null;
    const channel = channelId ? this.client?.channels?.cache?.get(channelId) : null;
    const header = (name) => {
      try {
        return response?.headers?.get?.(name) ?? null;
      } catch {
        return null;
      }
    };
    const key = `${method} ${pathValue}`;
    const messageId = (pathValue.match(/\/messages\/(\d{17,20})/) ?? [])[1] ?? null;
    const cachedMessage = messageId ? channel?.messages?.cache?.get(messageId) : null;
    const entry = this.paths429.get(key) ?? {
      method,
      path: pathValue,
      channelName: channel?.name ?? null,
      channelType: channel?.type ?? null,
      messageFlags: cachedMessage?.flags?.toArray?.() ?? null,
      count: 0,
      firstAt: Date.now(),
    };
    entry.count += 1;
    entry.lastAt = Date.now();
    entry.retryAfter = header('retry-after');
    entry.scope = header('x-ratelimit-scope');
    entry.bucket = header('x-ratelimit-bucket');
    this.paths429.set(key, entry);
    if (entry.count === 1 || entry.count % 500 === 0) {
      this.appendLog({ type: 'status_429', timestamp: Date.now(), ...entry });
    }
  }

  onResponse(request, response) {
    const method = String(request?.method || 'GET').toUpperCase();
    const route = normalizeRoute(request?.route, request?.path);
    const status = Number(response?.status) || 0;
    if (status === 429) {
      this.record429(request, response, method);
    }

    const payload = {
      timestamp: Date.now(),
      method,
      route,
      status,
      retries: Number(request?.retries) || 0,
    };

    this.incrementResponseCounters(this.lifetime, payload);
    this.incrementResponseCounters(this.window, payload);
  }

  onRateLimited(info) {
    const timestamp = Date.now();
    const method = String(info?.method || 'GET').toUpperCase();
    const route = normalizeRoute(info?.route, null);
    const globalRateLimit = Boolean(info?.global);
    const timeoutMs = Number(info?.timeToReset ?? info?.timeout ?? 0) || 0;

    this.lifetime.rateLimitedEvents += 1;
    this.window.rateLimitedEvents += 1;
    if (globalRateLimit) {
      this.lifetime.rateLimitedGlobalEvents += 1;
      this.window.rateLimitedGlobalEvents += 1;
    }

    this.lastRateLimit = {
      timestamp,
      method,
      route,
      global: globalRateLimit,
      timeoutMs,
      limit: Number(info?.limit) || null,
      hash: info?.hash ?? null,
    };

    if (this.consoleLogging && this.consoleRateLimit) {
      console.warn(
        `Discord rate limit: ${method} ${route} | global=${globalRateLimit} | timeout=${timeoutMs}ms`,
      );
    }

    this.appendLog({
      type: 'rate_limited',
      ...this.lastRateLimit,
    });
  }

  onInvalidRequestWarning(info) {
    const timestamp = Date.now();
    this.lifetime.invalidRequestWarnings += 1;
    this.window.invalidRequestWarnings += 1;
    this.lastInvalidWarning = {
      timestamp,
      count: Number(info?.count) || 0,
      remainingTimeMs: Number(info?.remainingTime) || 0,
    };

    if (this.consoleLogging && this.consoleInvalidWarning) {
      console.warn(
        `Discord invalid request warning: count=${this.lastInvalidWarning.count}, reset in ${this.lastInvalidWarning.remainingTimeMs}ms`,
      );
    }

    this.appendLog({
      type: 'invalid_request_warning',
      ...this.lastInvalidWarning,
    });
  }

  buildSnapshot(stats) {
    const elapsedMs = Math.max(1, Date.now() - stats.startedAt);
    const elapsedMinutes = elapsedMs / 60_000;
    const requestsPerMinute = Number((stats.totalResponses / elapsedMinutes).toFixed(2));
    const topRoutes = mapToSortedEntries(stats.routeCounts, this.topRoutes);
    const statusCounts = Object.fromEntries(stats.statusCounts.entries());
    const methodCounts = Object.fromEntries(stats.methodCounts.entries());

    return {
      startedAt: stats.startedAt,
      elapsedMs,
      totalResponses: stats.totalResponses,
      status429: stats.status429,
      requestsPerMinute,
      rateLimitedEvents: stats.rateLimitedEvents,
      rateLimitedGlobalEvents: stats.rateLimitedGlobalEvents,
      invalidRequestWarnings: stats.invalidRequestWarnings,
      topRoutes,
      statusCounts,
      methodCounts,
    };
  }

  getSnapshot() {
    return {
      startedAt: this.startedAt,
      lifetime: this.buildSnapshot(this.lifetime),
      window: this.buildSnapshot(this.window),
      lastRateLimit: this.lastRateLimit,
      lastInvalidWarning: this.lastInvalidWarning,
      top429Paths: [...this.paths429.values()].sort((a, b) => b.count - a.count).slice(0, 5),
      logPath: this.writeFile ? this.logPath : null,
    };
  }

  flushWindowSummary() {
    const snapshot = this.buildSnapshot(this.window);
    const windowMinutes = Number((snapshot.elapsedMs / 60_000).toFixed(1));
    const summaryLine = [
      `REST summary (${windowMinutes} min)`,
      `req=${snapshot.totalResponses}`,
      `rpm=${snapshot.requestsPerMinute}`,
      `429=${snapshot.status429}`,
      `rateLimited=${snapshot.rateLimitedEvents}`,
      `invalidWarnings=${snapshot.invalidRequestWarnings}`,
    ].join(' | ');
    if (this.consoleLogging && this.consoleSummary) {
      console.log(summaryLine);
    }

    this.appendLog({
      type: 'summary',
      timestamp: Date.now(),
      snapshot,
    });

    this.window = createStatsWindow(Date.now());
  }

  start() {
    if (this.started) {
      return;
    }
    this.started = true;

    this.client.rest.on('response', this.onResponse);
    this.client.rest.on('rateLimited', this.onRateLimited);
    this.client.rest.on('invalidRequestWarning', this.onInvalidRequestWarning);

    this.timer = setInterval(() => {
      this.flushWindowSummary();
    }, this.summaryIntervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop() {
    if (!this.started) {
      return;
    }
    this.started = false;

    this.client.rest.off('response', this.onResponse);
    this.client.rest.off('rateLimited', this.onRateLimited);
    this.client.rest.off('invalidRequestWarning', this.onInvalidRequestWarning);

    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = RestMonitor;
