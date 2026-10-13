// A Discord-gateway és a folyamat diagnosztikai segédei (az index.js-ből kiemelve, szó szerint): memória-pillanatkép,
// a websocket-állapot neve, a shard close-kódok és az újracsatlakozási okok leírása, a gateway-debug üzenetek rövid
// nyoma, és a diagnosztikai naplósor. Tiszta függvények; a shardonkénti állapot és az eseménykezelők az index.js-ben vannak.
const { Status } = require('discord.js');

function getMemoryUsageSnapshot() {
  if (typeof process?.memoryUsage !== 'function') {
    return null;
  }
  const usage = process.memoryUsage();
  return {
    rssMb: Math.round((usage.rss ?? 0) / (1024 * 1024)),
    heapUsedMb: Math.round((usage.heapUsed ?? 0) / (1024 * 1024)),
    heapTotalMb: Math.round((usage.heapTotal ?? 0) / (1024 * 1024)),
    externalMb: Math.round((usage.external ?? 0) / (1024 * 1024)),
    arrayBuffersMb: Math.round((usage.arrayBuffers ?? 0) / (1024 * 1024)),
  };
}

function formatMemoryUsageSnapshot(snapshot) {
  if (!snapshot) {
    return 'memória adat nem elérhető';
  }
  return `RSS ${snapshot.rssMb}MB, heap ${snapshot.heapUsedMb}/${snapshot.heapTotalMb}MB, external ${snapshot.externalMb}MB, arrayBuffers ${snapshot.arrayBuffersMb}MB`;
}

function resolveWsStatusName(statusValue) {
  if (!Number.isFinite(statusValue)) {
    return String(statusValue ?? 'unknown');
  }
  return Object.entries(Status).find(([, value]) => value === statusValue)?.[0] ?? String(statusValue);
}

const gatewayDebugTrail = [];

function describeShardCloseCode(code) {
  const numericCode = Number(code);
  switch (numericCode) {
    case 1000:
      return 'normal closure';
    case 1001:
      return 'endpoint going away';
    case 1006:
      return 'abnormal closure / halozati megszakadas';
    case 4000:
      return 'unknown gateway error';
    case 4001:
      return 'unknown opcode';
    case 4002:
      return 'decode error';
    case 4003:
      return 'not authenticated';
    case 4004:
      return 'authentication failed';
    case 4005:
      return 'already authenticated';
    case 4007:
      return 'invalid sequence';
    case 4008:
      return 'gateway rate limited';
    case 4009:
      return 'session timed out';
    case 4010:
      return 'invalid shard';
    case 4011:
      return 'sharding required';
    case 4012:
      return 'invalid API version';
    case 4013:
      return 'invalid intents';
    case 4014:
      return 'disallowed intents';
    case 4200:
      return 'discord altal kert reconnect / resume';
    default:
      return Number.isFinite(numericCode) ? 'ismeretlen close code' : 'n/a';
  }
}

function normalizeDisconnectReason(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return null;
  }
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

function describeReconnectCause(details = {}) {
  if (Number.isFinite(details.code)) {
    switch (Number(details.code)) {
      case 1000:
        return 'gateway normalisan zart, majd ujracsatlakozas indult';
      case 1001:
        return 'a gateway endpoint bezarult vagy valtas tortent';
      case 1006:
        return 'valoszinuleg halozati vagy hoszt oldali megszakadas';
      case 4007:
        return 'érvénytelen sequence, session folytatás nem volt megbízható';
      case 4008:
        return 'gateway rate limit miatt ujracsatlakozas';
      case 4009:
        return 'gateway session timeout';
      case 4200:
        return 'a Discord gateway ujracsatlakozast kert, a session folytathato';
      case 4010:
      case 4011:
      case 4012:
      case 4013:
      case 4014:
        return 'gateway konfiguracios vagy intent problema';
      default:
        return null;
    }
  }
  return null;
}

function recordGatewayDebugMessage(message) {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return;
  }
  gatewayDebugTrail.push({
    at: Date.now(),
    message: text.length > 220 ? `${text.slice(0, 217)}...` : text,
  });
  const maxEntries = 20;
  while (gatewayDebugTrail.length > maxEntries) {
    gatewayDebugTrail.shift();
  }
}

function getRecentGatewayDebugSummary() {
  const now = Date.now();
  const maxAgeMs = 90_000;
  while (gatewayDebugTrail.length && (now - gatewayDebugTrail[0].at) > maxAgeMs) {
    gatewayDebugTrail.shift();
  }
  if (!gatewayDebugTrail.length) {
    return null;
  }
  const recent = gatewayDebugTrail.slice(-3).map((entry) => entry.message);
  return recent.join(' || ');
}

function isDiscordRequestedResumeReconnect(details = {}) {
  const code = Number(details.code);
  if (Number.isFinite(code) && code === 4200) {
    return true;
  }

  const summary = String(details.gatewayDebugSummary ?? '');
  if (!summary) {
    return false;
  }

  return /Told to reconnect by Discord/i.test(summary)
    && /Recover:\s*Resume/i.test(summary);
}

function isLowSignalCurrentStateReconnect(details = {}) {
  if (details.diagnosticSource !== 'current_state_only') {
    return false;
  }

  if (Number.isFinite(Number(details.code))) {
    return false;
  }

  const summary = String(details.gatewayDebugSummary ?? '').trim();
  if (!summary) {
    return true;
  }

  if (/Told to reconnect by Discord|Destroying shard|Recover:\s*Resume|session timed out|invalid sequence|rate limit|disallowed intents|authentication failed/i.test(summary)) {
    return false;
  }

  return /Heartbeat acknowledged/i.test(summary);
}

function formatShardDiagnostics(details = {}) {
  const parts = [];
  if (details.diagnosticSource) {
    parts.push(`source=${details.diagnosticSource}`);
  }
  if (details.code != null) {
    parts.push(`code=${details.code}`);
    const codeDescription = describeShardCloseCode(details.code);
    if (codeDescription && codeDescription !== 'n/a') {
      parts.push(`close=${codeDescription}`);
    }
  }
  if (details.reason) {
    parts.push(`reason="${details.reason}"`);
  }
  if (typeof details.wasClean === 'boolean') {
    parts.push(`clean=${details.wasClean}`);
  }
  if (details.causeHint) {
    parts.push(`cause=${details.causeHint}`);
  }
  if (details.wsStatusName) {
    parts.push(`ws=${details.wsStatusName}`);
  }
  if (details.shardStatus != null) {
    parts.push(`shardStatus=${details.shardStatus}`);
  }
  if (typeof details.shardDestroyed === 'boolean') {
    parts.push(`destroyed=${details.shardDestroyed}`);
  }
  if (Number.isFinite(details.shardSequence)) {
    parts.push(`seq=${details.shardSequence}`);
  }
  if (details.sessionId) {
    parts.push(`session=${details.sessionId}`);
  }
  if (Number.isFinite(details.clientPingMs)) {
    parts.push(`ping=${details.clientPingMs}ms`);
  }
  if (Number.isFinite(details.shardPingMs)) {
    parts.push(`shardPing=${details.shardPingMs}ms`);
  }
  if (Number.isFinite(details.disconnectAgeMs)) {
    parts.push(`disconnectAge=${details.disconnectAgeMs}ms`);
  }
  if (Number.isFinite(details.watchdogDisconnectedMs)) {
    parts.push(`watchdogDisconnected=${details.watchdogDisconnectedMs}ms`);
  }
  if (Number.isFinite(details.uptimeSec)) {
    parts.push(`uptime=${details.uptimeSec}s`);
  }
  if (details.gatewayDebugSummary) {
    parts.push(`gatewayDebug="${details.gatewayDebugSummary}"`);
  }
  if (details.memory) {
    parts.push(formatMemoryUsageSnapshot(details.memory));
  }
  return parts.join(' | ');
}

module.exports = {
  getMemoryUsageSnapshot,
  formatMemoryUsageSnapshot,
  resolveWsStatusName,
  describeShardCloseCode,
  normalizeDisconnectReason,
  describeReconnectCause,
  recordGatewayDebugMessage,
  getRecentGatewayDebugSummary,
  isDiscordRequestedResumeReconnect,
  isLowSignalCurrentStateReconnect,
  formatShardDiagnostics,
};
