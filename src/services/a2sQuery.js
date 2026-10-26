// Steam szerverlekérdezés (A2S) egy CS2 játékszerverhez: név, pálya, létszám (A2S_INFO) és a fent lévő játékosok
// (A2S_PLAYER). Ugyanazt a nyilvános UDP-lekérdezést használja, amit a Steam szerverböngészője: jelszó és plugin nem kell,
// a játékszerveren semmit sem kell hozzá beállítani.
//
// A protokoll leírása: https://developer.valvesoftware.com/wiki/Server_queries
// - A szerver a kérdésre először egy 4 bájtos „challenge”-dzsel válaszolhat (0x41); ekkor a kérdést ezzel együtt újra el
//   kell küldeni. A CS2 az A2S_PLAYER-nél mindig, az A2S_INFO-nál általában kér ilyet.
// - A hosszú válasz több csomagban jöhet (0xFE fejléc): ezeket sorszám szerint összerakjuk.
// Külső csomag nincs, csak a Node beépített UDP-je (node:dgram).
const dgram = require('node:dgram');
const dns = require('node:dns').promises;
const net = require('node:net');

const SIMPLE_HEADER = 0xffffffff | 0; // -1: egy csomagos válasz
const SPLIT_HEADER = 0xfffffffe | 0; // -2: több csomagos válasz
const A2S_INFO = 0x54;
const A2S_PLAYER = 0x55;
const S2C_CHALLENGE = 0x41;
const S2A_INFO = 0x49;
const S2A_PLAYER = 0x44;
const INFO_PAYLOAD = Buffer.from('Source Engine Query\0', 'latin1');
const DEFAULT_PORT = 27015;
const DEFAULT_TIMEOUT_MS = 3000;
// Ennyiszer kérhet új challenge-et a szerver, mielőtt feladjuk (a valódi szerver egyszer kér).
const MAX_CHALLENGE_ROUNDS = 3;
const MAX_SPLIT_PACKETS = 32;

class A2SError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'A2SError';
    this.code = code;
  }
}

// „1.2.3.4:27015”, „szerver.hu”, „[::1]:27016” → { host, port }. Érvénytelen címre null.
function parseServerAddress(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  let host = text;
  let port = DEFAULT_PORT;
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracketed) {
    host = bracketed[1];
    if (bracketed[2]) port = Number(bracketed[2]);
  } else if ((text.match(/:/g) ?? []).length === 1) {
    const [rawHost, rawPort] = text.split(':');
    host = rawHost;
    port = Number(rawPort);
  }
  host = host.trim();
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (!net.isIP(host) && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(host)) return null;
  return { host, port };
}

// A játékosok által a konzolba írható cím (IPv6-nál szögletes zárójellel).
function formatServerAddress({ host, port }) {
  return net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
}

// --- Válaszok olvasása ---

class Reader {
  constructor(buffer, offset = 0) {
    this.buffer = buffer;
    this.offset = offset;
  }

  ensure(size) {
    if (this.offset + size > this.buffer.length) {
      throw new A2SError('malformed', 'A szerver válasza csonka.');
    }
  }

  byte() {
    this.ensure(1);
    return this.buffer.readUInt8(this.offset++);
  }

  short() {
    this.ensure(2);
    const value = this.buffer.readUInt16LE(this.offset);
    this.offset += 2;
    return value;
  }

  long() {
    this.ensure(4);
    const value = this.buffer.readInt32LE(this.offset);
    this.offset += 4;
    return value;
  }

  float() {
    this.ensure(4);
    const value = this.buffer.readFloatLE(this.offset);
    this.offset += 4;
    return value;
  }

  longLong() {
    this.ensure(8);
    const value = this.buffer.readBigUInt64LE(this.offset);
    this.offset += 8;
    return value;
  }

  string() {
    const end = this.buffer.indexOf(0, this.offset);
    if (end < 0) {
      throw new A2SError('malformed', 'A szerver válasza csonka.');
    }
    const value = this.buffer.toString('utf8', this.offset, end);
    this.offset = end + 1;
    return value;
  }

  get remaining() {
    return this.buffer.length - this.offset;
  }
}

function parseInfo(payload) {
  const reader = new Reader(payload);
  const info = {
    protocol: reader.byte(),
    name: reader.string(),
    map: reader.string(),
    folder: reader.string(),
    game: reader.string(),
    appId: reader.short(),
    players: reader.byte(),
    maxPlayers: reader.byte(),
    bots: reader.byte(),
    serverType: String.fromCharCode(reader.byte()),
    environment: String.fromCharCode(reader.byte()),
    passwordProtected: reader.byte() === 1,
    vac: reader.byte() === 1,
    version: reader.string(),
    port: null,
    keywords: null,
  };
  if (reader.remaining > 0) {
    const flags = reader.byte();
    if (flags & 0x80) info.port = reader.short();
    if (flags & 0x10) reader.longLong();
    if (flags & 0x40) {
      reader.short();
      reader.string();
    }
    if (flags & 0x20) info.keywords = reader.string();
  }
  return info;
}

function parsePlayers(payload) {
  const reader = new Reader(payload);
  const count = reader.byte();
  const players = [];
  for (let i = 0; i < count && reader.remaining > 0; i += 1) {
    reader.byte(); // index (a CS2-nél mindig 0)
    const name = reader.string();
    const score = reader.long();
    const duration = reader.float();
    players.push({
      name,
      score,
      durationSeconds: Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 0,
    });
  }
  return players;
}

// Egy csomag fejlécét értelmezi: egyben jött válasz → { type, payload }; több csomagos rész → { split } .
function readPacket(buffer) {
  if (buffer.length < 5) {
    throw new A2SError('malformed', 'A szerver válasza csonka.');
  }
  const header = buffer.readInt32LE(0);
  if (header === SIMPLE_HEADER) {
    return { type: buffer.readUInt8(4), payload: buffer.subarray(5) };
  }
  if (header === SPLIT_HEADER) {
    // Source-formátum: ID (4) · összes (1) · sorszám (1) · méret (2) · adat. A tömörített (ID felső bitje) válasz
    // csak a régi motoroknál fordul elő, azt nem támogatjuk.
    if (buffer.length < 12) {
      throw new A2SError('malformed', 'A szerver válasza csonka.');
    }
    const id = buffer.readUInt32LE(4);
    if (id & 0x80000000) {
      throw new A2SError('unsupported', 'A szerver tömörített választ küldött.');
    }
    return {
      split: {
        id,
        total: buffer.readUInt8(8),
        number: buffer.readUInt8(9),
        data: buffer.subarray(12),
      },
    };
  }
  throw new A2SError('malformed', 'Ismeretlen válaszformátum.');
}

async function resolveHost(host, lookup = dns.lookup) {
  if (net.isIP(host)) {
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  try {
    return await lookup(host);
  } catch (error) {
    throw new A2SError('dns', `A szerver címe nem oldható fel (${host}): ${error.code ?? error.message}`);
  }
}

// Egy kérdés–válasz kör a challenge-dzsel együtt. A visszatérési érték a válasz hasznos része (fejléc nélkül).
async function exchange({ host, port, request, expect, timeoutMs = DEFAULT_TIMEOUT_MS, lookup, createSocket = dgram.createSocket }) {
  const target = await resolveHost(host, lookup);
  const socket = createSocket(target.family === 6 ? 'udp6' : 'udp4');

  return new Promise((resolve, reject) => {
    let settled = false;
    let rounds = 0;
    const parts = new Map();
    let splitId = null;
    let splitTotal = 0;

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners('message');
      socket.removeAllListeners('error');
      // Egy lezárás közben érkező hiba ne állítsa le a botot (a kezeletlen 'error' esemény kivételt dobna).
      socket.on('error', () => {});
      try {
        socket.close();
      } catch {
        // már zárva
      }
      if (error) reject(error);
      else resolve(value);
    };

    const send = (buffer) => {
      socket.send(buffer, port, target.address, (error) => {
        if (error) finish(new A2SError('send', `A kérés nem küldhető el: ${error.message}`));
      });
    };

    const handlePayload = (type, payload) => {
      if (type === S2C_CHALLENGE) {
        rounds += 1;
        if (rounds > MAX_CHALLENGE_ROUNDS || payload.length < 4) {
          finish(new A2SError('challenge', 'A szerver nem fogadta el a lekérdezést.'));
          return;
        }
        send(request(payload.subarray(0, 4)));
        return;
      }
      if (type !== expect) {
        // Késve érkezett, más kérdésre adott válasz: kivárjuk a jót.
        return;
      }
      finish(null, payload);
    };

    const timer = setTimeout(() => {
      finish(new A2SError('timeout', 'A szerver nem válaszolt időben.'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    socket.on('error', (error) => finish(new A2SError('socket', `Hálózati hiba: ${error.message}`)));
    socket.on('message', (message, remote) => {
      if (settled) return;
      if (remote && Number(remote.port) !== Number(port)) return;
      try {
        const packet = readPacket(message);
        if (!packet.split) {
          handlePayload(packet.type, packet.payload);
          return;
        }
        const { id, total, number, data } = packet.split;
        if (total < 1 || total > MAX_SPLIT_PACKETS || number >= total) {
          throw new A2SError('malformed', 'Hibás több csomagos válasz.');
        }
        if (splitId !== id) {
          splitId = id;
          splitTotal = total;
          parts.clear();
        }
        parts.set(number, data);
        if (parts.size < splitTotal) return;
        const whole = Buffer.concat(Array.from({ length: splitTotal }, (_, index) => parts.get(index)));
        parts.clear();
        splitId = null;
        const assembled = readPacket(whole);
        if (assembled.split) {
          throw new A2SError('malformed', 'Hibás több csomagos válasz.');
        }
        handlePayload(assembled.type, assembled.payload);
      } catch (error) {
        finish(error instanceof A2SError ? error : new A2SError('malformed', error.message));
      }
    });

    try {
      send(request(null));
    } catch (error) {
      finish(new A2SError('send', `A kérés nem küldhető el: ${error.message}`));
    }
  });
}

function infoRequest(challenge) {
  const head = Buffer.alloc(5);
  head.writeInt32LE(SIMPLE_HEADER, 0);
  head.writeUInt8(A2S_INFO, 4);
  return Buffer.concat(challenge ? [head, INFO_PAYLOAD, challenge] : [head, INFO_PAYLOAD]);
}

function playerRequest(challenge) {
  const buffer = Buffer.alloc(9);
  buffer.writeInt32LE(SIMPLE_HEADER, 0);
  buffer.writeUInt8(A2S_PLAYER, 4);
  if (challenge) challenge.copy(buffer, 5, 0, 4);
  else buffer.writeInt32LE(SIMPLE_HEADER, 5);
  return buffer;
}

async function queryInfo(address, options = {}) {
  const payload = await exchange({ ...address, ...options, request: infoRequest, expect: S2A_INFO });
  return parseInfo(payload);
}

async function queryPlayers(address, options = {}) {
  const payload = await exchange({ ...address, ...options, request: playerRequest, expect: S2A_PLAYER });
  return parsePlayers(payload);
}

module.exports = {
  A2SError,
  DEFAULT_PORT,
  parseServerAddress,
  formatServerAddress,
  queryInfo,
  queryPlayers,
  // a próbáknak
  _internal: { parseInfo, parsePlayers, readPacket, infoRequest, playerRequest },
};
