// A gazdasági próbák közös környezete: a valódi parancsok és a valódi gazdasági SQL egy memóriában futó SQLite-on,
// kamu Discord-világgal és virtuális órával. Futtatás a tároló gyökeréből: `node scripts/economy-test/run-all.js`.
//
// A `data/` mappába a próba nem ír és onnan adatbázist sem olvas: a `data/levels.sqlite` helyett mindig üres, memóriás
// adatbázissal indul, és ha bármelyik modul írni próbálna a mappába, az hibaként jelenik meg.
//
// Az adatbázis-tranzakciókat a próba egymás után futtatja (az élő MySQL sorzárainak megfelelően), a tranzakción kívüli
// lekérdezések pedig megvárják a futó tranzakció végét. Így a gombnyomások, időkorlátok és hálózati hibák közti
// versenyhelyzetek kipróbálhatók, és nem keveredik össze két tranzakció az egyetlen SQLite-kapcsolaton.
const path = require('path');
const fs = require('fs');
const fsp = require('node:fs/promises');
const { AsyncLocalStorage } = require('async_hooks');
const { VirtualClock } = require('./clock.js');
const { World } = require('./fakes.js');

const SRC_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(SRC_ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'levels.sqlite');

process.env.DATABASE_PROVIDER = 'sqlite';
process.env.TZ = process.env.TZ || 'Europe/Budapest';

function src(relative) { return path.join(SRC_ROOT, 'src', relative); }

// --- A data/ mappa védelme ---

const dataWrites = [];
const insideData = (target) => {
  if (target == null || typeof target === 'number' || typeof target === 'object' && !(target instanceof URL)) return false;
  const resolved = path.resolve(String(target instanceof URL ? target.pathname : target));
  return resolved === DATA_DIR || resolved.startsWith(DATA_DIR + path.sep);
};

function installDataGuard() {
  const enoent = (target) => Object.assign(new Error(`ENOENT: no such file or directory, open '${target}'`), { code: 'ENOENT' });
  const originalReadFile = fsp.readFile;
  fsp.readFile = async (target, ...rest) => {
    if (path.resolve(String(target)) === DB_FILE) throw enoent(target);
    return originalReadFile(target, ...rest);
  };
  const blockAsync = (name) => {
    const original = fsp[name];
    fsp[name] = async (target, ...rest) => {
      if (insideData(target)) {
        if (path.resolve(String(target)) !== DB_FILE && name !== 'mkdir') dataWrites.push(`${name} ${target}`);
        return undefined;
      }
      return original(target, ...rest);
    };
  };
  for (const name of ['writeFile', 'appendFile', 'mkdir', 'rename', 'unlink', 'rm', 'copyFile']) blockAsync(name);
  const blockSync = (name) => {
    const original = fs[name];
    fs[name] = (target, ...rest) => {
      if (insideData(target)) {
        if (name !== 'mkdirSync') dataWrites.push(`${name} ${target}`);
        return undefined;
      }
      return original(target, ...rest);
    };
  };
  for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'unlinkSync', 'rmSync', 'copyFileSync']) blockSync(name);
}

// --- Adatbázis: tranzakció-sorrend, késleltetés, hibák ---

function patchDatabase(clock) {
  // Az sql.js export() hívása (a fájlba mentés) bezárja és újranyitja az adatbázist, ami egy épp futó tranzakciót
  // megszakítana. Fájlba úgysem mentünk, ezért a próbában az export üres eredményt ad.
  const sqlJsPath = require.resolve('sql.js', { paths: [SRC_ROOT] });
  const initSqlJs = require(sqlJsPath);
  require.cache[sqlJsPath].exports = async (...args) => {
    const SQL = await initSqlJs(...args);
    SQL.Database.prototype.export = () => new Uint8Array(0);
    return SQL;
  };
  const database = require(src('database.js'));
  const originalInit = database.initDatabase;
  const originalTx = database.withTransaction;
  const txStorage = new AsyncLocalStorage();
  const control = {
    latencyMs: 0,
    rules: [],
    raw: null,
    statements: 0,
    fail({ match, times = 1, message = 'Connection lost: The server closed the connection.', code = 'PROTOCOL_CONNECTION_LOST' }) {
      const rule = { match, remaining: times, hits: 0, message, code };
      control.rules.push(rule);
      return rule;
    },
    clearFaults() { control.rules = []; },
  };
  let txQueue = Promise.resolve();
  let activeTx = null;

  const gate = async () => {
    while (activeTx && !txStorage.getStore()) {
      // eslint-disable-next-line no-await-in-loop
      await activeTx;
    }
  };
  const injectFault = (sql) => {
    for (const rule of control.rules) {
      if (rule.remaining <= 0) continue;
      if (typeof rule.match === 'function' ? !rule.match(sql) : !rule.match.test(sql)) continue;
      rule.remaining -= 1;
      rule.hits += 1;
      throw Object.assign(new Error(rule.message), { code: rule.code });
    }
  };
  const wrapMethod = (raw, name) => async (sql, ...params) => {
    await gate();
    if (control.latencyMs > 0) {
      await clock.sleep(control.latencyMs);
      await gate();
    }
    injectFault(String(sql));
    control.statements += 1;
    return raw[name](sql, ...params);
  };

  let wrapped = null;
  database.initDatabase = async () => {
    const raw = await originalInit();
    if (!wrapped) {
      control.raw = raw;
      wrapped = { run: wrapMethod(raw, 'run'), get: wrapMethod(raw, 'get'), all: wrapMethod(raw, 'all') };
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
  return { database, control };
}

// --- Determinisztikus véletlen ---

function installRandom(seed) {
  let state = seed >>> 0;
  const forced = [];
  const mulberry32 = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = () => (forced.length ? forced.shift() : mulberry32());
  // A nyerőgép a crypto.randomInt-et használja: ez is a magérték szerinti sorból kap számot.
  const crypto = require('node:crypto');
  crypto.randomInt = (min, max) => {
    const [low, high] = max === undefined ? [0, min] : [min, max];
    return low + Math.floor(Math.random() * (high - low));
  };
  return {
    seed(value) { state = value >>> 0; forced.length = 0; },
    // A következő Math.random() hívások ezeket az értékeket adják (utána folytatódik a magérték szerinti sor).
    force(...values) { forced.push(...values); },
  };
}

// --- Indítás ---

async function boot({ seed = 1, start = Date.UTC(2026, 9, 12, 10, 0, 0) } = {}) {
  installDataGuard();
  const random = installRandom(seed);
  const clock = new VirtualClock(start);
  const { database, control } = patchDatabase(clock);
  // Az SQLite (WebAssembly) betöltése valódi időben, a virtuális óra előtt.
  await database.initDatabase();
  clock.install();

  const world = new World(clock);
  const consoleLines = [];
  const original = { error: console.error, warn: console.warn, log: console.log, info: console.info };
  console.error = (...args) => consoleLines.push({ level: 'error', text: args.join(' ') });
  console.warn = (...args) => consoleLines.push({ level: 'warn', text: args.join(' ') });
  console.log = () => {};
  console.info = () => {};
  const unhandled = [];
  process.on('unhandledRejection', (reason) => unhandled.push(String(reason?.stack ?? reason)));
  process.on('uncaughtException', (error) => unhandled.push(String(error?.stack ?? error)));

  const raw = () => control.raw;
  let userCounter = 0;
  const env = {
    world,
    clock,
    random,
    db: control,
    database,
    consoleLines,
    unhandled,
    print: (...args) => original.log(...args),
    load: (name) => require(src(`commands/${name}.js`)),
    // Egy modul helyettesítése a betöltése előtt (pl. a képrajzoló, hogy a próba gyors és determinisztikus legyen).
    stubModule(relative, exports) {
      const Module = require('module');
      const filename = require.resolve(src(relative));
      const stub = new Module(filename, null);
      stub.filename = filename;
      stub.loaded = true;
      stub.exports = exports;
      require.cache[filename] = stub;
      return exports;
    },
    advance: (ms) => clock.advance(ms),
    // Új tag a megadott egyenleggel (minden szakasz saját tagokkal dolgozik, így nem zavarják egymást).
    async user(name, balance = 0) {
      userCounter += 1;
      const user = world.addUser(`${name}${userCounter}`);
      await raw().run(
        `INSERT INTO user_stats (guild_id, user_id, credit_balance) VALUES (?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET credit_balance = excluded.credit_balance`,
        world.guild.id, user.id, balance,
      );
      return user;
    },
    async balance(user) {
      const row = await raw().get('SELECT credit_balance AS balance FROM user_stats WHERE guild_id = ? AND user_id = ?', world.guild.id, user.id);
      return Number(row?.balance ?? 0);
    },
    async setBalance(user, balance) {
      await raw().run('UPDATE user_stats SET credit_balance = ? WHERE guild_id = ? AND user_id = ?', balance, world.guild.id, user.id);
    },
    async negativeBalances() {
      return raw().all('SELECT user_id AS userId, credit_balance AS balance FROM user_stats WHERE credit_balance < 0');
    },
    // Az idő tekerése kis lépésekben, amíg a feltétel nem teljesül (vagy le nem jár a korlát).
    async until(predicate, { maxMs = 60_000, stepMs = 50 } = {}) {
      const deadline = clock.now + maxMs;
      while (clock.now < deadline) {
        // eslint-disable-next-line no-await-in-loop
        if (await predicate()) return true;
        // eslint-disable-next-line no-await-in-loop
        await clock.advance(stepMs);
      }
      return Boolean(await predicate());
    },
    restore() {
      clock.uninstall();
      Object.assign(console, original);
    },
  };
  return env;
}

// --- Próbafuttató (ugyanaz a kimenet, mint a csapatkereső-próbáé) ---

function createRunner(env) {
  const results = [];
  let allowedConsole = [];
  let finished = false;
  const log = (text) => env.print(text);
  // Ha egy várakozás elakad (pl. a virtuális órára váró ígéret, amit már senki nem teker), a Node üres eseménysorral, 0-s
  // kóddal kilépne, és a próba sikeresnek látszana. Ilyenkor hibával lépünk ki.
  process.on('beforeExit', () => {
    if (finished) return;
    log('FAIL  a próba idő előtt leállt: egy várakozás elakadt (a finish() nem futott le)');
    process.exitCode = 3;
  });

  function check(name, condition, detail = '') {
    results.push({ name, ok: Boolean(condition) });
    log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}`);
  }

  // Egy szakaszban várt konzol-üzenetek (pl. a szándékosan előidézett jóváírási hiba naplója).
  function expectConsole(...patterns) { allowedConsole.push(...patterns); }

  async function section(title, fn) {
    log(`\n--- ${title} ---`);
    const { world } = env;
    const marks = {
      problems: world.problems.length,
      late: world.late.length,
      unanswered: world.unanswered.length,
      console: env.consoleLines.length,
      unhandled: env.unhandled.length,
      clock: env.clock.errors.length,
    };
    allowedConsole = [];
    try {
      await fn();
    } catch (error) {
      check(`${title}: kivétel`, false, String(error?.stack ?? error).split('\n').slice(0, 6).join(' | '));
    }
    world.clearApiFaults();
    env.db.clearFaults();
    env.db.latencyMs = 0;
    world.api.latencyMs = 0;
    const fresh = (list, mark) => list.slice(mark);
    const problems = fresh(world.problems, marks.problems);
    check(`${title}: a Discord minden kérést elfogadott volna`, problems.length === 0, problems.join(' | '));
    const unhandled = [...fresh(env.unhandled, marks.unhandled), ...fresh(env.clock.errors, marks.clock).map((e) => String(e?.stack ?? e))];
    check(`${title}: nincs kezeletlen hiba`, unhandled.length === 0, unhandled.map((t) => t.split('\n').slice(0, 3).join(' ')).join(' | '));
    const consoleErrors = fresh(env.consoleLines, marks.console)
      .filter((line) => line.level === 'error')
      .filter((line) => !allowedConsole.some((pattern) => pattern.test(line.text)));
    check(`${title}: nincs váratlan konzol-hiba`, consoleErrors.length === 0, consoleErrors.map((line) => line.text).join(' | '));
    const negative = await env.negativeBalances();
    check(`${title}: senki egyenlege nem negatív`, negative.length === 0, JSON.stringify(negative));
  }

  function finish() {
    finished = true;
    if (dataWrites.length) check('a próba nem írt a data/ mappába', false, dataWrites.join(' | '));
    const failed = results.filter((result) => !result.ok);
    log(`\n${results.length - failed.length}/${results.length} rendben`);
    env.restore();
    process.exit(failed.length ? 2 : 0);
  }

  return { check, section, expectConsole, finish, log };
}

// A kamu interakció összes (privát és nyilvános) válaszszövege.
function allTexts(interaction) {
  const texts = [];
  if (interaction.replyMessage && !interaction.replyMessage.loading) texts.push(interaction.replyMessage.text());
  for (const message of interaction.followUps) texts.push(message.text());
  return texts.join('\n');
}

function parseNumber(text) {
  const match = String(text ?? '').replace(/\s| /g, '').match(/-?\d+/);
  return match ? Number(match[0]) : null;
}

module.exports = { SRC_ROOT, allTexts, boot, createRunner, parseNumber, src };
