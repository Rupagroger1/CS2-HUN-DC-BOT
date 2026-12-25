const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_UPDATE_INTERVAL_MS = 60_000;
const DEFAULT_MAX_EVENTS = 250;
const DEFAULT_MAX_ISSUES = 500;
const DEFAULT_MAX_SESSIONS = 30;
const DEFAULT_MAX_SAMPLES = 1440;
const SCHEMA_VERSION = 2;

function truncateItems(items, maxItems) {
  if (!Array.isArray(items)) {
    return [];
  }
  return items.slice(-Math.max(1, maxItems));
}

function toIsoDate(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return new Date(value).toISOString();
}

function safeClone(value) {
  if (value === null || value === undefined) {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function buildEmptyPeaks() {
  return {
    rssMb: 0,
    heapUsedMb: 0,
    externalMb: 0,
    observedAt: null,
  };
}

function buildEmptyCounters() {
  return {
    reconnects: 0,
    disconnects: 0,
    resumes: 0,
    ready: 0,
    invalidated: 0,
    shardErrors: 0,
    clientErrors: 0,
    clientWarnings: 0,
    rateLimits: 0,
    invalidRequestWarnings: 0,
    restartRequests: 0,
    uncaughtExceptions: 0,
    unhandledRejections: 0,
  };
}

function buildInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    firstSeenAt: null,
    currentSession: null,
    history: {
      sessions: [],
      issues: [],
      gatewayEvents: [],
      samples: {
        memory: [],
        rest: [],
      },
      counters: buildEmptyCounters(),
      peaks: buildEmptyPeaks(),
    },
    lastRestart: null,
  };
}

class RuntimeState {
  constructor(client, options = {}) {
    this.client = client;
    this.filePath = options.filePath
      ? path.resolve(options.filePath)
      : path.join(process.cwd(), 'data', 'runtime-state.json');
    this.updateIntervalMs = Number.isFinite(options.updateIntervalMs)
      ? Math.max(10_000, Math.floor(options.updateIntervalMs))
      : DEFAULT_UPDATE_INTERVAL_MS;
    this.maxEvents = Number.isFinite(options.maxEvents)
      ? Math.max(5, Math.floor(options.maxEvents))
      : DEFAULT_MAX_EVENTS;
    this.maxIssues = Number.isFinite(options.maxIssues)
      ? Math.max(20, Math.floor(options.maxIssues))
      : DEFAULT_MAX_ISSUES;
    this.maxSessions = Number.isFinite(options.maxSessions)
      ? Math.max(5, Math.floor(options.maxSessions))
      : DEFAULT_MAX_SESSIONS;
    this.maxSamples = Number.isFinite(options.maxSamples)
      ? Math.max(20, Math.floor(options.maxSamples))
      : DEFAULT_MAX_SAMPLES;
    this.resolveWsStatusName = typeof options.resolveWsStatusName === 'function'
      ? options.resolveWsStatusName
      : ((value) => String(value ?? 'unknown'));
    this.getMemoryUsageSnapshot = typeof options.getMemoryUsageSnapshot === 'function'
      ? options.getMemoryUsageSnapshot
      : (() => null);
    this.getRestSnapshot = typeof options.getRestSnapshot === 'function'
      ? options.getRestSnapshot
      : (() => null);
    this.getDataFiles = typeof options.getDataFiles === 'function'
      ? options.getDataFiles
      : (() => []);
    this.onIssue = typeof options.onIssue === 'function' ? options.onIssue : null;
    this.getExtraState = typeof options.getExtraState === 'function'
      ? options.getExtraState
      : (() => ({}));

    this.timer = null;
    this.writeQueue = Promise.resolve();
    this.started = false;
    this.initialized = false;
    this.initializePromise = null;
    this.lastRestart = null;
    this.sessionId = `${Date.now()}-${process.pid}`;
    this.state = buildInitialState();
    this.lastNotedRateLimitTimestamp = 0;
    this.lastNotedInvalidWarningTimestamp = 0;
    this.pendingIssues = [];
    this.pendingGatewayEvents = [];
    this.pendingRestart = null;
    this.previousSessionSummary = null;
  }

  // Lets a fresh boot announce *why* the previous process ended (clean shutdown vs. a
  // self-triggered restart vs. an unexpected kill), e.g. for a startup notice in Discord.
  async getPreviousSessionSummary() {
    await this.ensureInitialized();
    return this.previousSessionSummary;
  }

  async loadStateFromDisk() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        return buildInitialState();
      }

      // buildState() (the function that produces the JSON actually written to disk) nests
      // firstSeenAt/currentSession/history under a top-level `diagnostics` object, but this
      // function used to read them as if they were top-level fields directly on `parsed` -
      // they never matched, so every boot silently discarded all restart/session history and
      // started from buildInitialState() again, even though the file on disk was perfectly
      // intact. Read from where buildState() actually put them.
      const persistedDiagnostics = (parsed.diagnostics && typeof parsed.diagnostics === 'object')
        ? parsed.diagnostics
        : parsed;
      const persistedHistory = persistedDiagnostics.history ?? parsed.history ?? {};

      return {
        ...buildInitialState(),
        ...parsed,
        firstSeenAt: persistedDiagnostics.firstSeenAt ?? null,
        currentSession: persistedDiagnostics.currentSession ?? null,
        lastRestart: parsed.lastRestart ?? null,
        history: {
          ...buildInitialState().history,
          ...persistedHistory,
          samples: {
            ...buildInitialState().history.samples,
            ...(persistedHistory.samples ?? {}),
          },
          counters: {
            ...buildEmptyCounters(),
            ...(persistedHistory.counters ?? {}),
          },
          peaks: {
            ...buildEmptyPeaks(),
            ...(persistedHistory.peaks ?? {}),
          },
        },
      };
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return buildInitialState();
      }
      throw error;
    }
  }

  async ensureInitialized() {
    if (this.initialized) {
      return;
    }
    if (!this.initializePromise) {
      this.initializePromise = this.initializeInternal()
        .finally(() => {
          this.initializePromise = null;
        });
    }
    await this.initializePromise;
  }

  async initializeInternal() {
    this.state = await this.loadStateFromDisk();
    // this.lastRestart (read by buildState()) is a separate instance field from
    // this.state.lastRestart (the persisted value loaded from disk above) - without this line,
    // a restart reason recorded by noteRestart() just before the process exited was written to
    // disk correctly, but the NEXT process instance never read it back, so lastRestart always
    // reported null after every boot regardless of what actually happened before it.
    if (this.state.lastRestart && !this.lastRestart) {
      this.lastRestart = this.state.lastRestart;
    }

    const now = Date.now();
    if (!this.state.firstSeenAt) {
      this.state.firstSeenAt = toIsoDate(now);
    }

    const previousSession = this.state.currentSession;
    if (previousSession) {
      // Record every previous session into history, not just unclean ones - a clean SIGTERM/
      // SIGINT shutdown (which is what a normal panel "restart" sends) used to be silently
      // discarded here, so history.sessions only ever accumulated crashes, making it look like
      // there was no restart history at all even when restarts were happening regularly.
      const wasClean = Boolean(previousSession.endedAt);
      const recoveredSession = {
        ...previousSession,
        endedAt: previousSession.endedAt ?? toIsoDate(now),
        endReason: previousSession.endReason
          ?? (previousSession.shutdownReason
            ? `unexpected_exit_after_restart_request:${previousSession.shutdownReason}`
            : 'unexpected_exit_or_external_restart'),
        recoveredOnStartupAt: wasClean ? undefined : toIsoDate(now),
      };
      this.state.history.sessions.push(recoveredSession);
      this.state.history.sessions = truncateItems(this.state.history.sessions, this.maxSessions);

      this.previousSessionSummary = {
        shutdownReason: previousSession.shutdownReason ?? null,
        endReason: recoveredSession.endReason,
        wasClean,
        startedAt: previousSession.startedAt ?? null,
        endedAt: recoveredSession.endedAt,
      };

      if (!wasClean) {
        this.state.history.issues.push({
          timestamp: now,
          timestampIso: toIsoDate(now),
          level: 'warn',
          category: 'process',
          message: previousSession.shutdownReason
            ? `Az előző session nem zárt le tisztán a restart-kérés után: ${previousSession.shutdownReason}`
            : 'Az előző session nem zárt le tisztán; külső kill vagy váratlan kilépés történhetett.',
          details: {
            previousSessionId: previousSession.sessionId ?? null,
            previousPid: previousSession.pid ?? null,
            previousStartedAt: previousSession.startedAt ?? null,
          },
        });
        this.state.history.issues = truncateItems(this.state.history.issues, this.maxIssues);
      }
    }

    this.state.currentSession = {
      sessionId: this.sessionId,
      pid: process.pid,
      startedAt: toIsoDate(now),
      readyAt: null,
      endedAt: null,
      endReason: null,
      shutdownReason: null,
      peakMemory: buildEmptyPeaks(),
      issueCounts: {
        error: 0,
        warn: 0,
        info: 0,
      },
      counters: buildEmptyCounters(),
      lastGatewayEventAt: null,
      lastIssueAt: null,
      lastRateLimitAt: null,
      lastInvalidRequestWarningAt: null,
      lastWriteAt: null,
      writeCount: 0,
      lastSnapshotSummary: null,
    };

    this.initialized = true;

    for (const issue of this.pendingIssues) {
      this.noteIssue(issue.level, issue.category, issue.message, issue.details, {
        ...issue.options,
        persist: false,
      });
    }
    this.pendingIssues = [];

    for (const event of this.pendingGatewayEvents) {
      this.noteGatewayEvent(event.type, event.details);
    }
    this.pendingGatewayEvents = [];

    if (this.pendingRestart) {
      const pendingRestart = this.pendingRestart;
      this.pendingRestart = null;
      this.noteRestart(pendingRestart.reason, pendingRestart.memorySnapshot);
    }

    this.state.history.sessions = truncateItems(this.state.history.sessions, this.maxSessions);
    this.state.history.gatewayEvents = truncateItems(this.state.history.gatewayEvents, this.maxEvents * 4);
    this.state.history.issues = truncateItems(this.state.history.issues, this.maxIssues);
    this.state.history.samples.memory = truncateItems(this.state.history.samples.memory, this.maxSamples);
    this.state.history.samples.rest = truncateItems(this.state.history.samples.rest, this.maxSamples);
  }

  updateCounter(counterKey, amount = 1) {
    if (!counterKey) {
      return;
    }
    this.state.history.counters[counterKey] = (this.state.history.counters[counterKey] ?? 0) + amount;
    if (this.state.currentSession?.counters) {
      this.state.currentSession.counters[counterKey] = (this.state.currentSession.counters[counterKey] ?? 0) + amount;
    }
  }

  noteIssue(level, category, message, details = {}, options = {}) {
    this.onIssue?.(level, category, message, details);
    if (!this.initialized) {
      this.pendingIssues.push({
        level,
        category,
        message,
        details: safeClone(details),
        options: safeClone(options),
      });
      void this.writeNow();
      return;
    }

    const timestamp = Date.now();
    const normalizedLevel = typeof level === 'string' ? level : 'info';
    const normalizedCategory = typeof category === 'string' ? category : 'general';
    const normalizedMessage = typeof message === 'string' ? message : String(message ?? 'unknown');
    const persist = options.persist !== false;
    const counterKey = typeof options.counterKey === 'string' ? options.counterKey : null;

    const entry = {
      timestamp,
      timestampIso: toIsoDate(timestamp),
      level: normalizedLevel,
      category: normalizedCategory,
      message: normalizedMessage,
      details: safeClone(details),
    };

    this.state.history.issues.push(entry);
    this.state.history.issues = truncateItems(this.state.history.issues, this.maxIssues);
    if (this.state.currentSession?.issueCounts) {
      this.state.currentSession.issueCounts[normalizedLevel] = (this.state.currentSession.issueCounts[normalizedLevel] ?? 0) + 1;
      this.state.currentSession.lastIssueAt = entry.timestampIso;
    }
    if (counterKey) {
      this.updateCounter(counterKey, 1);
    }

    if (persist) {
      void this.writeNow();
    }
  }

  noteGatewayEvent(type, details = {}) {
    if (!this.initialized) {
      this.pendingGatewayEvents.push({
        type,
        details: safeClone(details),
      });
      void this.writeNow();
      return;
    }

    const timestamp = Date.now();
    const event = {
      timestamp,
      timestampIso: toIsoDate(timestamp),
      type,
      ...safeClone(details),
    };

    this.state.history.gatewayEvents.push(event);
    this.state.history.gatewayEvents = truncateItems(this.state.history.gatewayEvents, this.maxEvents * 4);
    if (this.state.currentSession) {
      this.state.currentSession.lastGatewayEventAt = event.timestampIso;
      if (type === 'shard_ready' && !this.state.currentSession.readyAt) {
        this.state.currentSession.readyAt = event.timestampIso;
      }
    }

    const counters = {
      shard_ready: 'ready',
      shard_resume: 'resumes',
      shard_disconnect: 'disconnects',
      shard_reconnecting: 'reconnects',
      gateway_invalidated: 'invalidated',
    };
    if (counters[type]) {
      this.updateCounter(counters[type], 1);
    }

    void this.writeNow();
  }

  noteRestart(reason, memorySnapshot = null) {
    if (!this.initialized) {
      this.pendingRestart = {
        reason,
        memorySnapshot: safeClone(memorySnapshot),
      };
      return this.writeNow();
    }

    const timestamp = Date.now();
    this.lastRestart = {
      timestamp,
      timestampIso: toIsoDate(timestamp),
      reason: String(reason || 'unknown'),
      memory: safeClone(memorySnapshot),
    };
    if (this.state.currentSession) {
      this.state.currentSession.shutdownReason = this.lastRestart.reason;
    }
    this.noteIssue('error', 'restart', `Újraindítás kérve: ${this.lastRestart.reason}`, {
      memory: memorySnapshot,
    }, {
      persist: false,
      counterKey: 'restartRequests',
    });
    return this.writeNow();
  }

  noteShutdown(reason = 'stop') {
    if (!this.state.currentSession) {
      return;
    }
    this.state.currentSession.endedAt = toIsoDate(Date.now());
    this.state.currentSession.endReason = reason;
  }

  updatePeakMemory(snapshot) {
    if (!snapshot) {
      return;
    }
    const observedAt = toIsoDate(Date.now());
    const updatePeakTarget = (target) => {
      if ((snapshot.rssMb ?? 0) >= (target.rssMb ?? 0)) {
        target.rssMb = snapshot.rssMb ?? target.rssMb ?? 0;
        target.observedAt = observedAt;
      }
      if ((snapshot.heapUsedMb ?? 0) >= (target.heapUsedMb ?? 0)) {
        target.heapUsedMb = snapshot.heapUsedMb ?? target.heapUsedMb ?? 0;
        target.observedAt = observedAt;
      }
      if ((snapshot.externalMb ?? 0) >= (target.externalMb ?? 0)) {
        target.externalMb = snapshot.externalMb ?? target.externalMb ?? 0;
        target.observedAt = observedAt;
      }
    };

    updatePeakTarget(this.state.history.peaks);
    if (this.state.currentSession?.peakMemory) {
      updatePeakTarget(this.state.currentSession.peakMemory);
    }
  }

  noteRestDiagnostics(restSnapshot) {
    if (!restSnapshot || typeof restSnapshot !== 'object') {
      return;
    }

    const lastRateLimitTimestamp = Number(restSnapshot?.lastRateLimit?.timestamp ?? 0);
    if (lastRateLimitTimestamp > this.lastNotedRateLimitTimestamp) {
      this.lastNotedRateLimitTimestamp = lastRateLimitTimestamp;
      if (this.state.currentSession) {
        this.state.currentSession.lastRateLimitAt = toIsoDate(lastRateLimitTimestamp);
      }
      this.noteIssue('warn', 'rest_rate_limit', 'Discord REST rate limit eszlelve.', {
        lastRateLimit: safeClone(restSnapshot.lastRateLimit),
      }, {
        persist: false,
        counterKey: 'rateLimits',
      });
    }

    const lastInvalidTimestamp = Number(restSnapshot?.lastInvalidWarning?.timestamp ?? 0);
    if (lastInvalidTimestamp > this.lastNotedInvalidWarningTimestamp) {
      this.lastNotedInvalidWarningTimestamp = lastInvalidTimestamp;
      if (this.state.currentSession) {
        this.state.currentSession.lastInvalidRequestWarningAt = toIsoDate(lastInvalidTimestamp);
      }
      this.noteIssue('warn', 'rest_invalid_request', 'Discord invalid request warning erkezett.', {
        lastInvalidWarning: safeClone(restSnapshot.lastInvalidWarning),
      }, {
        persist: false,
        counterKey: 'invalidRequestWarnings',
      });
    }
  }

  async resolveDataFiles() {
    const rawEntries = await Promise.resolve(this.getDataFiles());
    if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
      return [];
    }

    const normalizedEntries = rawEntries
      .map((entry) => {
        if (!entry) {
          return null;
        }

        if (typeof entry === 'string') {
          return {
            label: path.basename(entry),
            filePath: path.resolve(entry),
          };
        }

        const filePath = typeof entry.filePath === 'string' && entry.filePath.trim()
          ? path.resolve(entry.filePath)
          : null;
        if (!filePath) {
          return null;
        }

        return {
          label: typeof entry.label === 'string' && entry.label.trim()
            ? entry.label.trim()
            : path.basename(filePath),
          filePath,
        };
      })
      .filter(Boolean);

    const seen = new Set();
    const files = [];
    for (const entry of normalizedEntries) {
      if (seen.has(entry.filePath)) {
        continue;
      }
      seen.add(entry.filePath);

      let stat = null;
      try {
        stat = await fs.stat(entry.filePath);
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          throw error;
        }
      }

      files.push({
        label: entry.label,
        path: entry.filePath,
        exists: Boolean(stat),
        sizeBytes: stat?.size ?? null,
        updatedAt: stat ? toIsoDate(stat.mtimeMs) : null,
      });
    }

    return files;
  }

  createMemorySample(snapshot) {
    if (!snapshot) {
      return null;
    }
    return {
      timestamp: Date.now(),
      timestampIso: toIsoDate(Date.now()),
      rssMb: snapshot.rssMb ?? 0,
      heapUsedMb: snapshot.heapUsedMb ?? 0,
      heapTotalMb: snapshot.heapTotalMb ?? 0,
      externalMb: snapshot.externalMb ?? 0,
      arrayBuffersMb: snapshot.arrayBuffersMb ?? 0,
    };
  }

  createRestSample(restSnapshot) {
    if (!restSnapshot) {
      return null;
    }
    return {
      timestamp: Date.now(),
      timestampIso: toIsoDate(Date.now()),
      requestsPerMinute: Number(restSnapshot?.lifetime?.requestsPerMinute ?? 0),
      totalResponses: Number(restSnapshot?.lifetime?.totalResponses ?? 0),
      rateLimitedEvents: Number(restSnapshot?.lifetime?.rateLimitedEvents ?? 0),
      invalidRequestWarnings: Number(restSnapshot?.lifetime?.invalidRequestWarnings ?? 0),
      status429: Number(restSnapshot?.lifetime?.status429 ?? 0),
    };
  }

  async buildState() {
    const ready = Boolean(this.client?.isReady?.());
    const wsStatusValue = this.client?.ws?.status ?? null;
    const shardCount = Array.isArray(this.client?.ws?.shards)
      ? this.client.ws.shards.length
      : (this.client?.ws?.shards?.size ?? 0);
    const memorySnapshot = this.getMemoryUsageSnapshot();
    const restSnapshot = this.getRestSnapshot();

    this.updatePeakMemory(memorySnapshot);
    this.noteRestDiagnostics(restSnapshot);

    const memorySample = this.createMemorySample(memorySnapshot);
    if (memorySample) {
      this.state.history.samples.memory.push(memorySample);
      this.state.history.samples.memory = truncateItems(this.state.history.samples.memory, this.maxSamples);
    }

    const restSample = this.createRestSample(restSnapshot);
    if (restSample) {
      this.state.history.samples.rest.push(restSample);
      this.state.history.samples.rest = truncateItems(this.state.history.samples.rest, this.maxSamples);
    }

    if (this.state.currentSession) {
      this.state.currentSession.writeCount += 1;
      this.state.currentSession.lastWriteAt = toIsoDate(Date.now());
      this.state.currentSession.lastSnapshotSummary = {
        uptimeSeconds: Math.round(process.uptime()),
        ready,
        wsStatus: {
          value: wsStatusValue,
          name: this.resolveWsStatusName(wsStatusValue),
        },
        memory: safeClone(memorySnapshot),
      };
    }

    return {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      client: {
        ready,
        userTag: this.client?.user?.tag ?? null,
        guildCount: this.client?.guilds?.cache?.size ?? 0,
        commandCount: this.client?.commands?.size ?? 0,
        wsStatus: {
          value: wsStatusValue,
          name: this.resolveWsStatusName(wsStatusValue),
        },
        shardCount,
        readyAt: this.client?.readyAt ? this.client.readyAt.toISOString() : null,
      },
      memory: memorySnapshot,
      rest: restSnapshot,
      lastRestart: this.lastRestart,
      trackedDataFiles: await this.resolveDataFiles(),
      extra: await Promise.resolve(this.getExtraState()),
      diagnostics: {
        firstSeenAt: this.state.firstSeenAt,
        currentSession: safeClone(this.state.currentSession),
        history: {
          sessions: truncateItems(this.state.history.sessions, this.maxSessions).map((session) => safeClone(session)),
          issues: truncateItems(this.state.history.issues, this.maxIssues).map((issue) => safeClone(issue)),
          gatewayEvents: truncateItems(this.state.history.gatewayEvents, this.maxEvents * 4).map((event) => safeClone(event)),
          samples: {
            memory: truncateItems(this.state.history.samples.memory, this.maxSamples).map((sample) => safeClone(sample)),
            rest: truncateItems(this.state.history.samples.rest, this.maxSamples).map((sample) => safeClone(sample)),
          },
          counters: safeClone(this.state.history.counters),
          peaks: safeClone(this.state.history.peaks),
        },
      },
    };
  }

  writeNow() {
    this.writeQueue = this.writeQueue
      .then(async () => {
        await this.ensureInitialized();
        const state = await this.buildState();
        const payload = `${JSON.stringify(state, null, 2)}\n`;
        const tempPath = `${this.filePath}.tmp`;

        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        await fs.writeFile(tempPath, payload, 'utf8');
        await fs.rename(tempPath, this.filePath);
      })
      .catch((error) => {
        console.warn(`Runtime state iras hiba: ${error.message}`);
      });

    return this.writeQueue;
  }

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    void this.writeNow();

    this.timer = setInterval(() => {
      void this.writeNow();
    }, this.updateIntervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop(reason = 'stop') {
    if (!this.started) {
      return;
    }
    this.started = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.noteShutdown(reason);
    void this.writeNow();
  }
}

module.exports = RuntimeState;
