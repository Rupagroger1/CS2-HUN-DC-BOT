// Indítási próba: a teljes bot (src/index.js) betöltése kamu Discorddal, virtuális órával, memóriás adatbázissal, majd egy
// rögzített eseménysor (ready, üzenetek, parancsok, gombok, belépők, hangszobák, gateway-események, 3 óra futás, leállítás).
// Minden kifelé irányuló hatás (Discord-hívás, REST, konzol, fájlírás, adatbázis-tartalom, regisztrált eseménykezelők)
// naplóba kerül. Két változat naplójának egyezése igazolja, hogy a viselkedés nem változott (lásd compare.js).
//
//   node scripts/boot-test/boot.js [forrás-gyökér] [kimeneti.json]
//
// A forrás-gyökér alapból ez a tároló; a compare.js egy régi változat munkapéldányát is megadhatja. Hálózat, Discord-token
// és éles adatbázis nem kell; a próba sehová nem ír (minden fájlírás csak a naplóba kerül).
'use strict';

const path = require('path');
const fs = require('fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { VirtualClock } = require('../economy-test/clock.js');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const OUT = process.argv[3] || null;
const START = Date.UTC(2026, 9, 13, 8, 0, 0);
const GUILD_ID = '1100000000000000001';
const BOT_ID = '1100000000000000099';

// --- Napló és egységesítés ---

const trace = [];
const rec = (...entry) => trace.push(entry);
const realLog = console.log.bind(console);
const realWriteFileSync = fs.writeFileSync;

// Egységesítés: a gyökér-útvonal helyett <GYOKER>, és a hibaverem sorai (a JSON-ba ágyazottak is) nélkül, mert azok
// fájl- és sorszámot tartalmaznak, ami egy kód-áthelyezéstől természetesen megváltozik.
// Windowson a JSON-ba írt útvonalban a \ duplán (\\) szerepel, és a meghajtó betűjele hol nagy, hol kis betű (E: / e:):
// ezeket is egységesíteni kell, különben két, más mappában futó változat összevetése csak az útvonal miatt eltérne.
const jsonEscaped = (dir) => JSON.stringify(dir).slice(1, -1);
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ROOT_RE = new RegExp(
  [...new Set([ROOT, path.resolve(__dirname, '..', '..')])]
    .flatMap((dir) => [jsonEscaped(dir), dir])
    .map(escapeRegExp)
    .join('|'),
  process.platform === 'win32' ? 'gi' : 'g',
);
function norm(text) {
  return String(text)
    .replace(ROOT_RE, '<GYOKER>')
    // A JSON-ba ágyazott veremsor („\n    at …”) a Windowsos útvonal \\ párjain is átível.
    .replace(/\\n\s*at (?:[^\\"]|\\\\)*/g, '')
    .split('\n')
    .filter((line) => !/^\s+at /.test(line))
    .join('\n');
}

const MOCK = Symbol('kamu');
const MOCK_NAME = Symbol('kamu-név');

function describe(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return norm(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'symbol') return String(value);
  if (typeof value === 'function') {
    if (value[MOCK]) return `[${value[MOCK_NAME]}]`;
    return '[fn]';
  }
  if (depth > 5) return '[…]';
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length}]`;
  if (value instanceof Error) return `[Error ${norm(value.message)}]`;
  if (value instanceof Date) return `[Date ${Number.isFinite(value.getTime()) ? value.toISOString() : 'Invalid'}]`;
  if (value instanceof Map || value instanceof Set) return `[${value.constructor.name} ${value.size}]`;
  if (typeof value.toJSON === 'function' && !Array.isArray(value)) {
    try { return describe(value.toJSON(), depth + 1); } catch { return '[toJSON hiba]'; }
  }
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => describe(item, depth + 1));
  const out = {};
  for (const key of Object.keys(value).slice(0, 40)) out[key] = describe(value[key], depth + 1);
  return out;
}

// --- Determinisztikus környezet ---

Object.assign(process.env, {
  DISCORD_TOKEN: 'proba-token',
  APPLICATION_ID: '1100000000000000098',
  GUILD_ID,
  DATABASE_PROVIDER: 'sqlite',
  TZ: 'Europe/Budapest',
  RESTRICT_GUILD_ID: GUILD_ID,
});

const clock = new VirtualClock(START);
const RealDate = Date;
class VirtualDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(clock.now);
    else super(...args);
  }
}
global.Date = VirtualDate;
clock.install();
// Az időzítők késleltetései (fajtánként és késleltetésenként megszámolva): egy megváltozott időköz is kiderül.
const timerHistogram = {};
for (const kind of ['setTimeout', 'setInterval']) {
  const scheduled = global[kind];
  global[kind] = (fn, ms, ...args) => {
    const key = `${kind}:${Number.isFinite(Number(ms)) ? Math.floor(Number(ms)) : String(ms)}`;
    timerHistogram[key] = (timerHistogram[key] ?? 0) + 1;
    return scheduled(fn, ms, ...args);
  };
}

let seed = 20261013;
Math.random = () => {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
crypto.randomInt = (min, max) => {
  const [low, high] = max === undefined ? [0, min] : [min, max];
  return low + Math.floor(Math.random() * (high - low));
};
crypto.randomBytes = (size, callback) => {
  const buffer = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) buffer[i] = Math.floor(Math.random() * 256);
  if (typeof callback === 'function') { callback(null, buffer); return undefined; }
  return buffer;
};
crypto.randomUUID = () => crypto.randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
process.uptime = () => 30 + (clock.now - START) / 1000;
// A folyamat-azonosító futásonként más: a próbában rögzített.
Object.defineProperty(process, 'pid', { value: 4242, configurable: true });
Object.defineProperty(process, 'ppid', { value: 4241, configurable: true });
const hrtime = (previous) => {
  const ns = BigInt(clock.now - START) * 1000000n;
  const now = [Number(ns / 1000000000n), Number(ns % 1000000000n)];
  if (!previous) return now;
  let s = now[0] - previous[0];
  let n = now[1] - previous[1];
  if (n < 0) { s -= 1; n += 1e9; }
  return [s, n];
};
hrtime.bigint = () => BigInt(clock.now - START) * 1000000n;
process.hrtime = hrtime;
Object.defineProperty(globalThis.performance, 'now', { value: () => clock.now - START, configurable: true, writable: true });
process.memoryUsage = Object.assign(() => ({ rss: 210e6, heapTotal: 120e6, heapUsed: 90e6, external: 12e6, arrayBuffers: 2e6 }), { rss: () => 210e6 });

// Folyamat: kilépés, jelzések (a próba nem lép ki, csak naplóz).
process.exit = (code) => { rec('process.exit', code ?? 0); };
process.kill = (pid, signal) => { rec('process.kill', signal ?? null); return true; };

// Konzol: minden kimenet a naplóba.
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => rec('console', level, args.map((arg) => (typeof arg === 'string' ? norm(arg) : describe(arg))));
}

// --- Fájlrendszer: írás sehol, olvasás szinkron alapon (determinisztikus sorrend) ---

const rel = (target) => norm(path.resolve(String(target)));
const DB_FILE = path.join(ROOT, 'data', 'levels.sqlite');
const enoent = (target) => Object.assign(new Error(`ENOENT: no such file or directory, open '${rel(target)}'`), { code: 'ENOENT' });
// A fájlidők (mtime stb.) a munkapéldánytól függenek: a próbában rögzítettek.
const realStatSync = fs.statSync;
const realLstatSync = fs.lstatSync;
const fixStat = (stats) => {
  if (!stats || typeof stats !== 'object') return stats;
  for (const key of ['atime', 'mtime', 'ctime', 'birthtime']) {
    Object.defineProperty(stats, `${key}Ms`, { value: START, configurable: true, writable: true });
    Object.defineProperty(stats, key, { value: new RealDate(START), configurable: true, writable: true });
  }
  return stats;
};
fs.statSync = (...args) => fixStat(realStatSync(...args));
fs.lstatSync = (...args) => fixStat(realLstatSync(...args));
const syncRead = {
  readFile: (target, ...rest) => {
    if (path.resolve(String(target)) === DB_FILE) throw enoent(target);
    return fs.readFileSync(target, ...rest);
  },
  readdir: (target, ...rest) => fs.readdirSync(target, ...rest),
  stat: (target, ...rest) => fs.statSync(target, ...rest),
  lstat: (target, ...rest) => fs.lstatSync(target, ...rest),
  access: (target, ...rest) => fs.accessSync(target, ...rest),
};
for (const [name, impl] of Object.entries(syncRead)) {
  fsp[name] = async (...args) => impl(...args);
}
// A kiírt tartalom ujjlenyomata (az elérési utak egységesítése után, hogy a munkakönyvtár helye ne számítson).
const sizeOf = (data) => {
  if (data == null) return 0;
  if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
    // A tömörített (gzip) tartalmat kicsomagolva, egységesítve hasonlítjuk (pl. az adatbázis-mentés).
    if (data.length > 2 && data[0] === 0x1f && data[1] === 0x8b) {
      try {
        const text = require('zlib').gunzipSync(data).toString('utf8');
        return `gzip:${crypto.createHash('sha1').update(norm(text)).digest('hex').slice(0, 12)}`;
      } catch { /* nem kicsomagolható: a hossza számít */ }
    }
    return `bájtok:${data.length}`;
  }
  return `szöveg:${crypto.createHash('sha1').update(norm(String(data))).digest('hex').slice(0, 12)}`;
};
// Hibakereséshez: BOOT_TEST_DUMP_DIR=<mappa> esetén a kiírt szövegek (egységesítve) oda is mentődnek.
const DUMP_DIR = process.env.BOOT_TEST_DUMP_DIR || null;
let dumpSeq = 0;
const dump = (target, data) => {
  if (!DUMP_DIR || data == null || Buffer.isBuffer(data) || data instanceof Uint8Array) return;
  dumpSeq += 1;
  realWriteFileSync(path.join(DUMP_DIR, `${String(dumpSeq).padStart(4, '0')}-${path.basename(String(target))}`), norm(String(data)));
};
for (const name of ['writeFile', 'appendFile', 'rename', 'unlink', 'rm', 'rmdir', 'copyFile', 'truncate']) {
  fsp[name] = async (target, data) => {
    rec('fs', name, rel(target), name.includes('ile') ? sizeOf(data) : null);
    if (name.includes('ile')) dump(target, data);
  };
}
fsp.mkdir = async () => undefined;
for (const name of ['writeFileSync', 'appendFileSync', 'renameSync', 'unlinkSync', 'rmSync', 'copyFileSync', 'truncateSync']) {
  fs[name] = (target, data) => { rec('fs', name, rel(target), name.includes('ile') ? sizeOf(data) : null); };
}
fs.mkdirSync = () => undefined;
fs.createWriteStream = (target) => {
  rec('fs', 'createWriteStream', rel(target));
  const { Writable } = require('stream');
  return new Writable({ write(chunk, encoding, callback) { callback(); } });
};

// Az adatbázis-mentés valódi fájllal és külön szálon dolgozik (a saját próbája: scripts/database-test/restore.js), a befejezése
// futásonként máskorra esne: itt azonnal kész, és csak a tartalma kerül a naplóba.
{
  const backupFile = path.join(ROOT, 'src', 'services', 'backupFile.js');
  if (fs.existsSync(backupFile)) {
    const module_ = require(backupFile);
    module_.BackupWriter = class {
      constructor(target) { this.target = target; this.tables = {}; }

      async start(header) { this.reason = header.reason; }

      async table(name, rows) { this.tables[name] = rows.length; }

      async finish() { rec('mentés', rel(this.target), this.reason, describe(this.tables)); }

      async abort() {}
    };
    module_.verifyBackup = async () => ({});
  }
}

// --- Hálózat: nincs ---

globalThis.fetch = async (url) => {
  rec('fetch', norm(String(url?.url ?? url)));
  throw new TypeError('fetch failed (próba: nincs hálózat)');
};

// --- Natív, szálkészleten futó munka szinkronra cserélve (canvas) ---

const requireFromRoot = (id) => require(require.resolve(id, { paths: [ROOT] }));
{
  const canvas = requireFromRoot('@napi-rs/canvas');
  canvas.CanvasElement.prototype.encode = function encode(format, quality) {
    return Promise.resolve(this.encodeSync(format, quality));
  };
  canvas.loadImage = async (source) => {
    let data = source;
    if (typeof source === 'string') {
      if (/^https?:/i.test(source)) throw new Error('kép letöltése nem lehetséges (próba)');
      data = fs.readFileSync(source);
    }
    if (source instanceof URL) throw new Error('kép letöltése nem lehetséges (próba)');
    const image = new canvas.Image();
    image.src = data;
    if (!image.complete || !image.width) throw new Error('a kép nem olvasható (próba)');
    return image;
  };
}

// --- Adatbázis: memóriás SQLite, a tranzakciók egymás után (mint a MySQL sorzárai) ---

{
  const sqlJsPath = require.resolve('sql.js', { paths: [ROOT] });
  const initSqlJs = require(sqlJsPath);
  require.cache[sqlJsPath].exports = async (...args) => {
    const SQL = await initSqlJs(...args);
    SQL.Database.prototype.export = () => new Uint8Array(0);
    return SQL;
  };
}
const database = require(path.join(ROOT, 'src', 'database.js'));
{
  const originalInit = database.initDatabase;
  const originalTx = database.withTransaction;
  const txStorage = new AsyncLocalStorage();
  let txQueue = Promise.resolve();
  let activeTx = null;
  const gate = async () => {
    while (activeTx && !txStorage.getStore()) {
      // eslint-disable-next-line no-await-in-loop
      await activeTx;
    }
  };
  let wrapped = null;
  database.initDatabase = async () => {
    const raw = await originalInit();
    if (!wrapped) {
      const wrap = (name) => async (sql, ...params) => { await gate(); return raw[name](sql, ...params); };
      wrapped = { run: wrap('run'), get: wrap('get'), all: wrap('all'), raw };
    }
    return wrapped;
  };
  database.withTransaction = async (label, callback) => {
    if (txStorage.getStore()) throw new Error(`Beágyazott tranzakció: ${label}`);
    const previous = txQueue;
    let release;
    const done = new Promise((resolve) => { release = resolve; });
    txQueue = previous.then(() => done);
    await previous;
    activeTx = done;
    try {
      return await txStorage.run({ label }, () => originalTx(label, callback));
    } finally {
      activeTx = null;
      release();
    }
  };
}

// --- discord.js: bejelentkezés és REST hálózat nélkül ---

const djs = requireFromRoot('discord.js');
{
  const restPath = require.resolve('@discordjs/rest', { paths: [path.dirname(require.resolve('discord.js', { paths: [ROOT] }))] });
  const { REST } = require(restPath);
  REST.prototype.queueRequest = async function queueRequest(request) {
    rec('rest', request.method, request.fullRoute);
    throw Object.assign(new Error('Unknown (próba: nincs Discord-kapcsolat)'), { name: 'DiscordAPIError', code: 10003, status: 404, method: request.method, url: request.fullRoute });
  };
  djs.Client.prototype.login = async function login(token) {
    rec('login', token === process.env.DISCORD_TOKEN);
    this.token = token;
    return token;
  };
  djs.Client.prototype.destroy = async function destroy() { rec('client.destroy'); };
}

// --- Kamu objektumok: minden nem megadott mező és hívás naplózott, automatikus kamu ---

class AutoCollection extends djs.Collection {
  constructor(name, make) {
    super();
    this.autoName = name;
    this.make = make;
  }

  get(key) {
    if (!super.has(key) && typeof key === 'string' && /^\d{15,21}$/.test(key) && this.make) {
      super.set(key, this.make(key));
    }
    return super.get(key);
  }
}

function mock(name, overrides = {}, depth = 0) {
  const children = new Map();
  const target = function kamu() {};
  const proxy = new Proxy(target, {
    get(_t, prop) {
      if (prop === MOCK) return true;
      if (prop === MOCK_NAME) return name;
      if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop];
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return (hint) => (hint === 'number' ? 0 : `[${name}]`);
      if (prop === Symbol.iterator) return function* empty() {};
      if (prop === 'toString' || prop === 'toJSON') return () => `[${name}]`;
      if (prop === Symbol.for('nodejs.util.inspect.custom')) return () => `[${name}]`;
      if (typeof prop === 'symbol') return undefined;
      if (depth >= 8) return undefined;
      if (!children.has(prop)) children.set(prop, mock(`${name}.${prop}`, {}, depth + 1));
      return children.get(prop);
    },
    set(_t, prop, value) {
      overrides[prop] = value;
      if (typeof prop === 'string') rec('set', name, prop, describe(value));
      return true;
    },
    has(_t, prop) { return Object.prototype.hasOwnProperty.call(overrides, prop); },
    apply(_t, _this, args) {
      rec('call', name, args.map((arg) => describe(arg)));
      return callResult(`${name}()`, depth + 1);
    },
    construct(_t, args) {
      rec('new', name, args.map((arg) => describe(arg)));
      return mock(`new ${name}`, {}, depth + 1);
    },
  });
  return proxy;
}

// Egy hívás eredménye: await-tel / .then-nel egy (nem „thenable”) kamura oldódik fel, közvetlenül is használható.
function callResult(name, depth) {
  const settled = mock(name, {}, depth);
  return mock(name, { then: (resolve) => resolve(settled), catch: () => settled, finally: (fn) => { fn?.(); return settled; } }, depth);
}

const world = {};
function makeRole(id, roleName = `rang-${id.slice(-4)}`) {
  return mock(`rang:${roleName}`, { id, name: roleName, position: 1, managed: false, members: new djs.Collection(), toString: () => `<@&${id}>` });
}
function makeChannel(id, channelName = `csatorna-${id.slice(-4)}`, type = djs.ChannelType.GuildText) {
  const channel = mock(`csatorna:${channelName}`, {
    id,
    name: channelName,
    type,
    get guild() { return world.guild; },
    guildId: GUILD_ID,
    parentId: null,
    nsfw: false,
    isTextBased: () => type === djs.ChannelType.GuildText,
    isVoiceBased: () => type === djs.ChannelType.GuildVoice,
    isThread: () => false,
    isDMBased: () => false,
    toString: () => `<#${id}>`,
  });
  return channel;
}
function makeUser(id, username, { createdDaysAgo = 400, bot = false } = {}) {
  const createdTimestamp = START - createdDaysAgo * 86_400_000;
  return mock(`tag:${username}`, {
    id,
    username,
    globalName: username,
    tag: username,
    bot,
    system: false,
    createdTimestamp,
    createdAt: new RealDate(createdTimestamp),
    partial: false,
    avatar: null,
    displayAvatarURL: () => `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(id) % 5n)}.png`,
    avatarURL: () => null,
    toString: () => `<@${id}>`,
  });
}
function makeMember(user, { roleIds = [], pending = false, joinedMinutesAgo = 60 * 24 * 30, admin = false } = {}) {
  const roles = new djs.Collection(roleIds.map((id) => [id, world.guild.roles.cache.get(id)]));
  const member = mock(`tagság:${user.username}`, {
    id: user.id,
    user,
    guild: world.guild,
    displayName: user.username,
    nickname: null,
    pending,
    partial: false,
    joinedTimestamp: START - joinedMinutesAgo * 60_000,
    joinedAt: new RealDate(START - joinedMinutesAgo * 60_000),
    communicationDisabledUntilTimestamp: null,
    premiumSinceTimestamp: null,
    permissions: new djs.PermissionsBitField(admin ? djs.PermissionsBitField.All : 0n),
    roles: mock(`tagság:${user.username}.roles`, { cache: roles, highest: { position: admin ? 100 : 1, id: GUILD_ID } }),
    toString: () => `<@${user.id}>`,
  });
  return member;
}

function buildGuild() {
  const roles = new AutoCollection('roles', (id) => makeRole(id));
  const channels = new AutoCollection('channels', (id) => makeChannel(id));
  const members = new AutoCollection('members', null);
  const guild = mock('szerver', {
    id: GUILD_ID,
    name: 'CS2 HUN (próba)',
    memberCount: 6500,
    ownerId: '1100000000000000002',
    available: true,
    roles: mock('szerver.roles', { cache: roles, everyone: makeRole(GUILD_ID, '@everyone') }),
    channels: mock('szerver.channels', { cache: channels }),
    members: mock('szerver.members', { cache: members, me: null }),
    toString: () => 'CS2 HUN (próba)',
  });
  world.guild = guild;
  world.channels = channels;
  world.members = members;
  const general = makeChannel('2000000000000000001', 'altalanos');
  channels.set(general.id, general);
  const voice = makeChannel('2000000000000000002', 'hang-1', djs.ChannelType.GuildVoice);
  channels.set(voice.id, voice);
  world.general = general;
  world.voice = voice;
  return guild;
}

function addMember(id, username, options = {}) {
  const user = makeUser(id, username, options);
  const member = makeMember(user, options);
  world.members.set(id, member);
  return member;
}

// --- Események ---

let messageSeq = 3000000000000000000n;
const nextId = () => String((messageSeq += 7919n));

function makeMessage(member, content, {
  channel = world.general, bot = false, undeletable = false, type = djs.MessageType.Default, replyTo = null,
} = {}) {
  const id = nextId();
  const extra = undeletable
    ? { delete: async () => { rec('call', `üzenet:${id.slice(-5)}.delete`, []); throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); } }
    : {};
  return mock(`üzenet:${id.slice(-5)}`, {
    ...extra,
    poll: null,
    id,
    content,
    cleanContent: content,
    author: bot ? makeUser(nextId(), 'masikbot', { bot: true }) : member.user,
    member: bot ? null : member,
    guild: world.guild,
    guildId: GUILD_ID,
    channel,
    channelId: channel.id,
    createdTimestamp: clock.now,
    editedTimestamp: null,
    webhookId: null,
    // Mint a discord.js-ben: a rendszerüzenet (pl. szál létrehozása) system jelzőt kap, a sima és a válasz-üzenet nem.
    system: !djs.Constants.NonSystemMessageTypes.includes(type),
    partial: false,
    type,
    pinned: false,
    tts: false,
    reference: replyTo ? { messageId: replyTo.id, channelId: replyTo.channelId, guildId: GUILD_ID, type: 0 } : null,
    messageSnapshots: new djs.Collection(),
    attachments: new djs.Collection(),
    stickers: new djs.Collection(),
    embeds: [],
    components: [],
    flags: new djs.MessageFlagsBitField(0),
    mentions: mock('említések', { everyone: false, users: new djs.Collection(), roles: new djs.Collection(), members: new djs.Collection(), channels: new djs.Collection() }),
    inGuild: () => true,
    toString: () => content,
  });
}

function makeChatInput(member, commandName, options = [], { subcommand = null } = {}) {
  const id = nextId();
  const optionMap = new Map(options.map((option) => [option.name, option]));
  const resolver = mock('opciók', {
    data: options,
    get: (name) => optionMap.get(name) ?? null,
    getString: (name) => optionMap.get(name)?.value ?? null,
    getInteger: (name) => optionMap.get(name)?.value ?? null,
    getNumber: (name) => optionMap.get(name)?.value ?? null,
    getBoolean: (name) => optionMap.get(name)?.value ?? null,
    getUser: (name) => optionMap.get(name)?.user ?? null,
    getMember: (name) => optionMap.get(name)?.member ?? null,
    getChannel: (name) => optionMap.get(name)?.channel ?? null,
    getRole: () => null,
    getAttachment: () => null,
    getSubcommand: () => subcommand,
    getSubcommandGroup: () => null,
    getFocused: () => '',
  });
  return mock(`parancs:/${commandName}`, {
    id,
    type: djs.InteractionType.ApplicationCommand,
    commandName,
    commandType: 1,
    user: member.user,
    member,
    guild: world.guild,
    guildId: GUILD_ID,
    channel: world.general,
    channelId: world.general.id,
    createdTimestamp: clock.now,
    memberPermissions: member.permissions,
    appPermissions: new djs.PermissionsBitField(djs.PermissionsBitField.All),
    options: resolver,
    replied: false,
    deferred: false,
    ephemeral: null,
    locale: 'hu',
    inGuild: () => true,
    isChatInputCommand: () => true,
    isCommand: () => true,
    isAutocomplete: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
    isMessageComponent: () => false,
    isUserContextMenuCommand: () => false,
    isMessageContextMenuCommand: () => false,
    isContextMenuCommand: () => false,
    isRepliable: () => true,
  });
}

function makeButton(member, customId) {
  const message = makeMessage(member, '');
  return mock(`gomb:${customId}`, {
    id: nextId(),
    type: djs.InteractionType.MessageComponent,
    componentType: djs.ComponentType.Button,
    customId,
    user: member.user,
    member,
    guild: world.guild,
    guildId: GUILD_ID,
    channel: world.general,
    channelId: world.general.id,
    message,
    createdTimestamp: clock.now,
    memberPermissions: member.permissions,
    appPermissions: new djs.PermissionsBitField(djs.PermissionsBitField.All),
    replied: false,
    deferred: false,
    values: [],
    inGuild: () => true,
    isChatInputCommand: () => false,
    isCommand: () => false,
    isAutocomplete: () => false,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
    isMessageComponent: () => true,
    isUserContextMenuCommand: () => false,
    isMessageContextMenuCommand: () => false,
    isContextMenuCommand: () => false,
    isRepliable: () => true,
  });
}

function makeVoiceState(member, channelId) {
  return mock(`hangállapot:${member.user.username}`, {
    id: member.id,
    guild: world.guild,
    member,
    channelId,
    channel: channelId ? world.channels.get(channelId) : null,
    selfMute: false,
    selfDeaf: false,
    serverMute: false,
    serverDeaf: false,
    streaming: false,
    selfVideo: false,
    suppress: false,
  });
}

// --- A próba menete ---

function listenerSummary(emitter) {
  return emitter.eventNames().map((event) => [
    String(event),
    emitter.listeners(event).map((listener) => crypto.createHash('sha1').update(listener.toString().replace(/\s+/g, ' ')).digest('hex').slice(0, 12)),
  ]);
}

async function step(label, fn, advanceMs = 2000) {
  rec('lépés', label);
  try {
    await fn();
  } catch (error) {
    rec('lépés-hiba', label, describe(error));
  }
  await clock.advance(advanceMs);
}

async function main() {
  // Az SQLite (WebAssembly) betöltése: valódi aszinkron munka, virtuális időzítő nélkül.
  await database.initDatabase();

  const processBefore = Object.fromEntries(['SIGTERM', 'SIGINT', 'unhandledRejection', 'uncaughtException', 'warning', 'exit', 'beforeExit']
    .map((event) => [event, process.listenerCount(event)]));

  // Betöltés: az első létrehozott Discord-kliens a bot kliense.
  const constructed = [];
  const originalOn = djs.Client.prototype.on;
  djs.Client.prototype.on = function on(...args) {
    if (!constructed.includes(this)) constructed.push(this);
    return originalOn.apply(this, args);
  };
  rec('lépés', 'index.js betöltése');
  try {
    require(path.join(ROOT, 'src', 'index.js'));
  } catch (error) {
    rec('betöltési-hiba', describe(error));
  }
  djs.Client.prototype.on = originalOn;
  const client = constructed[0];
  if (!client) throw new Error('A bot nem hozott létre Discord-klienst.');
  await clock.advance(1000);

  const listeners = listenerSummary(client);
  const processListeners = Object.fromEntries(Object.keys(processBefore).map((event) => [
    event,
    process.listeners(event).slice(processBefore[event]).map((listener) => crypto.createHash('sha1').update(listener.toString().replace(/\s+/g, ' ')).digest('hex').slice(0, 12)),
  ]));

  // Ready
  const guild = buildGuild();
  const owner = addMember('1100000000000000002', 'Tulajdonos', { createdDaysAgo: 2000, admin: true });
  const veteran = addMember('1100000000000000010', 'Veteran', { createdDaysAgo: 1500 });
  const regular = addMember('1100000000000000011', 'Jatekos', { createdDaysAgo: 700 });
  const botMember = addMember(BOT_ID, 'CS2 HUN', { bot: true, admin: true });
  guild.members.me = botMember;
  client.user = mock('bot', {
    id: BOT_ID, username: 'CS2 HUN', tag: 'CS2 HUN#0000', bot: true, toString: () => `<@${BOT_ID}>`,
    displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
  });
  client.application = mock('alkalmazás', { id: process.env.APPLICATION_ID });
  client.guilds.cache.set(GUILD_ID, guild);
  // Meghívó-feloldás: a saját szerver meghívója engedélyezett, az idegené nem.
  client.fetchInvite = async (code) => {
    rec('fetchInvite', code);
    if (code === 'sajat1234') return { code, guild: { id: GUILD_ID } };
    if (code === 'idegen999') return { code, guild: { id: '1999999999999999999' } };
    throw Object.assign(new Error('Unknown Invite'), { code: 10006 });
  };

  await step('ready', () => client.emit(djs.Events.ClientReady, client), 20_000);

  // Üzenetek
  await step('sima üzenet (XP)', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'Sziasztok! Ki jön ma este egy Premier meccsre?')));
  await step('ismételt üzenet', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'Sziasztok! Ki jön ma este egy Premier meccsre?')), 25_000);
  await step('idegen meghívó', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'gyertek ide: https://discord.gg/abcdef12')));
  await step('saját szerver meghívója', () => client.emit(djs.Events.MessageCreate, makeMessage(veteran, 'a mi szerverünk: discord.gg/sajat1234')));
  await step('idegen meghívó (feloldva)', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'discord.gg/idegen999 gyertek')), 30_000);
  await step('idegen meghívó újra (gyorsítótárból)', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'még egyszer discord.gg/idegen999')), 30_000);
  await step('idegen meghívó, törlési jog nélkül', () => client.emit(djs.Events.MessageCreate, makeMessage(veteran, 'discord.gg/idegen999 itt is', { undeletable: true })), 30_000);
  await step('tiltott link', () => client.emit(djs.Events.MessageCreate, makeMessage(veteran, 'nézd: https://dsc.gg/valami ingyen skin')));
  await step('bot üzenete', () => client.emit(djs.Events.MessageCreate, makeMessage(regular, 'bot vagyok', { bot: true })));
  await step('szerkesztett üzenet', () => {
    const before = makeMessage(veteran, 'régi szöveg');
    const after = makeMessage(veteran, 'új szöveg discord.gg/xyz98765');
    client.emit(djs.Events.MessageUpdate, before, after);
  });

  // Parancsok és gombok
  await step('/avatár', () => client.emit(djs.Events.InteractionCreate, makeChatInput(regular, 'avatar')), 1000);
  await step('/avatár túl gyorsan', () => client.emit(djs.Events.InteractionCreate, makeChatInput(regular, 'avatar')), 5000);
  await step('ismeretlen parancs', () => client.emit(djs.Events.InteractionCreate, makeChatInput(regular, 'nincsilyen')));
  await step('emojis bemenet', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'kredit-kuldes', [
    { name: 'tag', type: 6, value: regular.id, user: regular.user, member: regular },
    { name: 'osszeg', type: 4, value: 100 },
    { name: 'megjegyzes', type: 3, value: 'köszi 😀😀 ​' },
  ])));
  await step('csak emojis bemenet', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'kredit-kuldes', [
    { name: 'tag', type: 6, value: regular.id, user: regular.user, member: regular },
    { name: 'osszeg', type: 4, value: 100 },
    { name: 'megjegyzes', type: 3, value: '😀 szia' },
  ])), 5000);
  await step('/támogatás', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'tamogatas')), 5000);
  await step('/help', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'help')), 5000);
  await step('gyors kattintássorozat', async () => {
    for (let i = 0; i < 10; i += 1) client.emit(djs.Events.InteractionCreate, makeButton(regular, `proba:gomb:${i}`));
  }, 5000);
  for (const customId of ['ticket:open', 'raid:release', 'nuke:planned:1', 'giveaway:join:1', 'selfrole:premier', 'lfg:join:1', 'event:toplista', 'lada:raktar', 'profil:open:1']) {
    // eslint-disable-next-line no-await-in-loop
    await step(`gomb ${customId}`, () => client.emit(djs.Events.InteractionCreate, makeButton(veteran, customId)), 3000);
  }

  // Próbaparancsok: privát válasz-szállítás, lassú és elakadó parancs.
  const probaParancs = (name, extra) => ({ data: { name, toJSON: () => ({ name, description: 'próba' }) }, ...extra });
  client.commands.set('proba-privat', probaParancs('proba-privat', {
    enableAutoPrivateReplyTransport: true,
    async execute(interaction) {
      await interaction.reply({ content: 'Sikeresen elküldve.' });
      await interaction.followUp({ embeds: [{ title: 'Hiba', description: 'Nem sikerült a művelet.' }] });
    },
  }));
  client.commands.set('proba-hibas', probaParancs('proba-hibas', {
    async execute(interaction) {
      await interaction.reply({ content: 'Nincs jogosultságod ehhez a parancshoz.' });
      throw new Error('próba parancshiba');
    },
  }));
  client.commands.set('proba-lassu', probaParancs('proba-lassu', {
    async execute(interaction) {
      await interaction.deferReply();
      await new Promise((resolve) => setTimeout(resolve, 6000));
      await interaction.editReply({ content: 'Kész.' });
    },
  }));
  client.commands.set('proba-akad', probaParancs('proba-akad', {
    async execute() { await new Promise((resolve) => setTimeout(resolve, 60_000)); },
  }));
  await step('/proba-privat', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'proba-privat')), 5000);
  await step('/proba-hibas', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'proba-hibas')), 5000);
  await step('/proba-lassu', () => client.emit(djs.Events.InteractionCreate, makeChatInput(veteran, 'proba-lassu')), 10_000);

  // Szorgalmas tag: sok különböző üzenet, a szintlépésig.
  const szorgalmas = addMember('1100000000000000030', 'Szorgalmas', { createdDaysAgo: 300 });
  await step('sok üzenet (szintlépés)', async () => {
    for (let i = 0; i < 40; i += 1) {
      client.emit(djs.Events.MessageCreate, makeMessage(szorgalmas, `Ez a(z) ${i + 1}. üzenetem a mai meccsről, nagyon jó volt a csapat!`));
      // eslint-disable-next-line no-await-in-loop
      await clock.advance(25_000);
    }
  }, 5000);

  // Válasz-üzenet (reply) és rendszerüzenet: a válasz XP-t ér és számít az üzenetek közé (a túl rövid csak számít), a
  // rendszerüzenet (itt: szál létrehozása, a szál nevével) egyiket sem. Az eredményt a message-xp.js ellenőrzi.
  const valaszolo = addMember('1100000000000000031', 'Valaszolo', { createdDaysAgo: 400 });
  const rovidValasz = addMember('1100000000000000032', 'RovidValasz', { createdDaysAgo: 400 });
  const szalnyito = addMember('1100000000000000033', 'Szalnyito', { createdDaysAgo: 400 });
  const eredeti = makeMessage(szorgalmas, 'Holnap este is játszunk egyet?');
  await step('válasz-üzenet (XP)', () => client.emit(djs.Events.MessageCreate, makeMessage(valaszolo, 'Én biztosan jövök, nyolc után ráérek!', { type: djs.MessageType.Reply, replyTo: eredeti })));
  await step('rövid válasz-üzenet', () => client.emit(djs.Events.MessageCreate, makeMessage(rovidValasz, 'ok', { type: djs.MessageType.Reply, replyTo: eredeti })));
  await step('rendszerüzenet (szál létrehozása)', () => client.emit(djs.Events.MessageCreate, makeMessage(szalnyito, 'Esti Premier csapatkeresés', { type: djs.MessageType.ThreadCreated })), 5000);

  // Tagok
  await step('új tag (friss fiók)', () => client.emit(djs.Events.GuildMemberAdd, addMember('1100000000000000020', 'Ujonc', { createdDaysAgo: 1, joinedMinutesAgo: 0 })), 5000);
  await step('új tag (régi fiók, szabályzatra vár)', () => client.emit(djs.Events.GuildMemberAdd, addMember('1100000000000000021', 'Visszatero', { createdDaysAgo: 900, joinedMinutesAgo: 0, pending: true })), 5000);
  await step('szabályzat elfogadva', () => {
    const before = world.members.get('1100000000000000021');
    const after = makeMember(before.user, { pending: false, joinedMinutesAgo: 1 });
    world.members.set(after.id, after);
    client.emit(djs.Events.GuildMemberUpdate, before, after);
  }, 5000);
  await step('tag kilép', () => client.emit(djs.Events.GuildMemberRemove, world.members.get('1100000000000000020')), 5000);

  // Hangszobák
  await step('belép a hangszobába', () => client.emit(djs.Events.VoiceStateUpdate, makeVoiceState(regular, null), makeVoiceState(regular, world.voice.id)), 60_000);
  await step('kilép a hangszobából', () => client.emit(djs.Events.VoiceStateUpdate, makeVoiceState(regular, world.voice.id), makeVoiceState(regular, null)), 5000);

  // Meghívók, csatornák, más szerver
  await step('meghívó létrehozva', () => client.emit(djs.Events.InviteCreate, mock('meghívó', { code: 'abc123', guild, inviter: veteran.user, uses: 0, maxUses: 0 })));
  await step('csatorna törölve', () => client.emit(djs.Events.ChannelDelete, makeChannel('2000000000000000077', 'torolt')));
  await step('naplócsatorna törölve', () => client.emit(djs.Events.ChannelDelete, makeChannel('1112156294053376081', 'log')), 5000);
  await step('idegen szerver', () => client.emit(djs.Events.GuildCreate, mock('idegen-szerver', { id: '1999999999999999999', name: 'Idegen' })));

  // Gateway
  await step('gateway debug', () => {
    client.emit(djs.Events.Debug, '[WS => Shard 0] Heartbeat acknowledged, latency of 42ms.');
    client.emit(djs.Events.Debug, '[WS => Shard 0] Received an invalid session, retrying.');
  });
  await step('shard szétkapcsol', () => client.emit(djs.Events.ShardDisconnect, { code: 1006, reason: '', wasClean: false }, 0), 3000);
  await step('shard újracsatlakozik', () => client.emit(djs.Events.ShardReconnecting, 0), 3000);
  await step('shard folytat', () => client.emit(djs.Events.ShardResume, 0, 12), 3000);
  await step('figyelmeztetés és hiba', () => {
    client.emit(djs.Events.Warn, 'próba figyelmeztetés');
    client.emit(djs.Events.Error, new Error('próba kliens-hiba'));
  });

  // Hosszabb futás: időzítők, felügyelő, kifizetések
  rec('lépés', '3 óra futás');
  for (let minute = 0; minute < 180; minute += 1) {
    // eslint-disable-next-line no-await-in-loop
    await clock.advance(60_000);
  }

  // Három elakadó parancs: a felügyelő újraindítást kér (a próba nem lép ki, csak naplóz).
  await step('elakadó parancsok', async () => {
    for (let i = 0; i < 3; i += 1) {
      client.emit(djs.Events.InteractionCreate, makeChatInput(owner, 'proba-akad'));
      // eslint-disable-next-line no-await-in-loop
      await clock.advance(25_000);
    }
  }, 30_000);

  // A bot saját folyamat-szintű kezelői (a próba saját figyelője nélkül hívva).
  const botListeners = (event) => process.listeners(event).slice(processBefore[event]);
  await step('kezeletlen elutasítás', () => { for (const listener of botListeners('unhandledRejection')) listener(new Error('próba: kezeletlen elutasítás'), Promise.resolve()); }, 5000);
  await step('el nem kapott kivétel', () => { for (const listener of botListeners('uncaughtException')) listener(new Error('próba: el nem kapott kivétel'), 'uncaughtException'); }, 5000);
  await step('SIGINT', () => { for (const listener of botListeners('SIGINT')) listener('SIGINT'); }, 5000);
  await step('beforeExit', () => { for (const listener of botListeners('beforeExit')) listener(0); }, 5000);

  // Leállítás
  await step('SIGTERM', () => { process.emit('SIGTERM', 'SIGTERM'); }, 15_000);

  // Az adatbázis végállapota
  const raw = (await database.initDatabase()).raw;
  const tables = await raw.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const db = {};
  for (const { name } of tables) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await raw.all(`SELECT * FROM "${name}"`);
    db[name] = rows.map((row) => JSON.stringify(describe(row))).sort();
  }

  return {
    listeners,
    processListeners,
    timersPending: clock.timers.size,
    timers: Object.fromEntries(Object.entries(timerHistogram).sort(([a], [b]) => a.localeCompare(b))),
    events: trace.map((entry) => entry),
    db,
    clockErrors: clock.errors.map((error) => describe(error)),
  };
}

let unhandled = 0;
process.on('unhandledRejection', (reason) => { unhandled += 1; rec('kezeletlen', describe(reason)); });

main()
  .then((result) => {
    result.unhandled = unhandled;
    const json = JSON.stringify(result, null, 1);
    if (OUT) realWriteFileSync(OUT, json);
    realLog(`Napló: ${result.events.length} bejegyzés, ${result.listeners.length} eseménytípus, ${Object.keys(result.db).length} tábla.`);
    // Füstpróba: a bot betöltődik, a ready lefut, és nem marad kezeletlen hiba.
    const fatal = result.events.filter((entry) => entry[0] === 'betöltési-hiba' || (entry[0] === 'lépés-hiba' && entry[1] === 'ready'));
    if (fatal.length || result.unhandled || result.clockErrors.length) {
      realLog(`HIBA: ${JSON.stringify({ fatal, unhandled: result.unhandled, clockErrors: result.clockErrors }).slice(0, 2000)}`);
      process.exitCode = 1;
    }
  })
  .catch((error) => {
    realLog(`PRÓBA HIBA ${error?.stack ?? error}`);
    process.exitCode = 1;
  });
