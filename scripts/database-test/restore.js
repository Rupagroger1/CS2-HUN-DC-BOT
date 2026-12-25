// Az adatbázis-mentés és a visszaállítás próbája valódi adatbázison (src/services/backupFile.js, databaseBackupService.js,
// databaseRestore.js): minden táblát feltölt különleges értékekkel, menti, megrongálja, visszaállítja, és soronként összeveti.
//
//   node scripts/database-test/restore.js            – SQLite (egy ideiglenes mappában)
//   PROBA_MYSQL_PORT=33306 node …/restore.js mysql   – MySQL / MariaDB a saját gépen (127.0.0.1; PROBA_MYSQL_USER, _PASSWORD)
//
// A saját data/ mappába nem ír, és csak a 127.0.0.1 címen lévő, általa létrehozott cs2hun_proba adatbázist használja.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const REPO = path.join(__dirname, '..', '..');
const MYSQL = process.argv[2] === 'mysql';
const ROWS = 230; // több INSERT-adagot kitesz
const EXCLUDED = ['audit_log_archive', 'command_usage', 'message_snapshots'];

let passed = 0;
let failed = 0;
let tempRoot = null;
function check(name, ok, detail = '') {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  -> ${String(detail).slice(0, 600)}`}`);
}

async function prepareMysql() {
  const mysql = require(path.join(REPO, 'node_modules', 'mysql2', 'promise'));
  const settings = {
    host: '127.0.0.1',
    port: Number(process.env.PROBA_MYSQL_PORT ?? 3306),
    user: process.env.PROBA_MYSQL_USER ?? 'proba',
    password: process.env.PROBA_MYSQL_PASSWORD ?? 'proba',
  };
  // Titkosított kapcsolat: a MySQL 8 a jelszót titkosítás nélkül nem fogadja el. (A próbaszerver tanúsítványa önaláírt.)
  const connection = await mysql.createConnection({ ...settings, ssl: { rejectUnauthorized: false } });
  await connection.query('DROP DATABASE IF EXISTS cs2hun_proba');
  await connection.query('CREATE DATABASE cs2hun_proba CHARACTER SET utf8mb4');
  await connection.end();
  Object.assign(process.env, {
    DATABASE_PROVIDER: 'mysql',
    MYSQL_HOST: settings.host,
    MYSQL_PORT: String(settings.port),
    MYSQL_USER: settings.user,
    MYSQL_PASSWORD: settings.password,
    MYSQL_DATABASE: 'cs2hun_proba',
    MYSQL_SSL_MODE: 'require',
  });
}

const TEXTS = [
  'árvíztűrő tükörfúrógép', "O'Neil \\ \"idéző\"", '🇭🇺 emoji 👨‍👩‍👧 é', 'két\nsor\tés tab', '%_? ; -- DROP TABLE user_stats', ' szóköz elöl és hátul ', '',
];

// Minden oszlopba típus szerinti, különleges érték; az azonosítók soronként egyediek.
function valueFor(column, row) {
  const type = String(column.type).toUpperCase();
  if (/TINYINT/.test(type)) return row % 2;
  if (/INT/.test(type)) {
    if (column.name === 'id') return row + 1;
    if (!column.pk && !column.notnull && row % 7 === 3) return null;
    if (/BIGINT/.test(type) && row === 5) return '9007199254740993123'; // a JS egész-pontosságán túl
    return row % 5 === 4 && !/_id$/.test(column.name) ? -row : row * 1009 + 1; // az azonosítók előjel nélküliek
  }
  if (/DOUBLE|REAL|FLOAT/.test(type)) return [0.1 + 0.2, -1 / 3, 1e-9, 123456789.123, 0][row % 5];
  if (/VARCHAR|TEXT/.test(type)) {
    if (column.pk || /_id$|_key$|^id$|kulcs/.test(column.name)) return `k${row}`;
    if (!column.notnull && row % 6 === 2) return null;
    if (/LONGTEXT|MEDIUMTEXT/.test(type) && row === 1) return 'á'.repeat(120_000);
    return [...TEXTS[row % TEXTS.length]].slice(0, Math.min(column.size ?? 60, 60)).join('');
  }
  return null;
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-visszaallitas-'));
  tempRoot = root;
  fs.cpSync(path.join(REPO, 'src'), path.join(root, 'src'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'));
  const backupDir = path.join(root, 'mentesek');
  if (MYSQL) await prepareMysql();
  else process.env.DATABASE_PROVIDER = 'sqlite';

  const src = (file) => require(path.join(root, 'src', file));
  const database = src('database.js');
  const Service = src('services/databaseBackupService.js');
  const { readBackup, verifyBackup } = src('services/backupFile.js');
  const { runRequestedRestore } = src('services/databaseRestore.js');
  const TABLES = Service.DEFAULT_BACKUP_TABLES;
  const db = await database.initDatabase();
  const log = { lines: [] };
  for (const level of ['log', 'warn', 'error']) log[level] = (text) => log.lines.push(`${level}: ${text}`);
  const newService = (options = {}) => new Service({ backupDir, ...options });
  const restore = (env, options = {}) => {
    log.lines = [];
    return runRequestedRestore({ env, backupDir, backupService: options.service ?? newService(), log });
  };
  const nextSecond = () => new Promise((resolve) => { setTimeout(resolve, 1050); }); // a fájlnév másodperces

  // A teljes adatbázis táblánkénti lenyomata (sorrendtől függetlenül).
  const fingerprint = async () => {
    const result = {};
    for (const name of TABLES) {
      const rows = await db.all(`SELECT * FROM ${name}`);
      result[name] = `${rows.length}:${crypto.createHash('sha256').update(rows.map((row) => JSON.stringify(row)).sort().join('\n')).digest('hex')}`;
    }
    return result;
  };
  const differing = (a, b) => TABLES.filter((name) => a[name] !== b[name]);

  // --- Minden tábla benne van-e ---
  const all = MYSQL
    ? (await db.all('SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()')).map((row) => row.name)
    : (await db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((row) => row.name);
  const missing = all.filter((name) => !TABLES.includes(name) && !EXCLUDED.includes(name));
  check('minden tábla a mentésben van (a három napló kivételével)', missing.length === 0 && all.length === TABLES.length + EXCLUDED.length, missing.join(', '));

  // --- Feltöltés ---
  const columnsOf = {};
  for (const name of TABLES) {
    await db.run(`DELETE FROM ${name}`);
    columnsOf[name] = await db.all(`PRAGMA table_info(${name})`);
    const columns = columnsOf[name];
    if (MYSQL) {
      const sizes = await db.all('SELECT COLUMN_NAME AS name, CHARACTER_MAXIMUM_LENGTH AS size FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', name);
      columns.forEach((column) => { column.size = Number(sizes.find((entry) => entry.name === column.name)?.size) || undefined; });
    }
    const insert = `INSERT INTO ${name} (${columns.map((column) => `\`${column.name}\``).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    await database.withTransaction('feltöltés', async () => {
      for (let row = 0; row < ROWS; row += 1) {
        const values = columns.map((column) => {
          if (name === 'giveaway_entries' && column.name === 'giveaway_id') return (row % 50) + 1;
          if (name === 'user_inventory' && column.name === 'crate_id') return row % 3 ? (row % 50) + 1 : null;
          return valueFor(column, row);
        });
        await db.run(insert, ...values).catch((error) => { throw new Error(`${name}: ${error.message}`); });
      }
    });
  }
  const original = await fingerprint();
  check(`${TABLES.length} tábla feltöltve, egyenként ${ROWS} sorral`, TABLES.every((name) => original[name].startsWith(`${ROWS}:`)));

  // --- Mentés ---
  const service = newService();
  const backup = await service.runBackup('proba');
  check('a mentés elkészül', backup.ok && backup.skippedTables.length === 0, JSON.stringify(backup));
  const file = path.basename(backup.path);
  const stamp = file.slice('db-backup-'.length, -'.json.gz'.length); // ezt írja be a tulajdonos (docs/visszaallitas.md)
  const { data, summary } = await readBackup(backup.path);
  check('a mentésben minden tábla minden sora benne van', TABLES.every((name) => summary[name]?.rows === ROWS));
  check('a mentésfájlt csak a tulajdonosa olvashatja', process.platform === 'win32' || (fs.statSync(backup.path).mode & 0o077) === 0);
  check('nem marad félkész fájl', fs.readdirSync(backupDir).every((name) => !name.endsWith('.tmp')));

  // --- Sérült mentés felismerése ---
  const broken = path.join(root, 'serult.json.gz');
  const rejects = (task) => task.then(() => null, (error) => error.message);
  const raw = fs.readFileSync(backup.path);
  fs.writeFileSync(broken, raw.subarray(0, raw.length - 2000));
  check('csonka fájl: hiba', await rejects(verifyBackup(broken)));
  const flipped = Buffer.from(raw);
  flipped[Math.floor(raw.length / 2)] ^= 0xff;
  fs.writeFileSync(broken, flipped);
  check('megsérült bájt: hiba', await rejects(verifyBackup(broken)));
  const tampered = structuredClone(data);
  tampered.tables.arena_players[3].elo = 9999;
  fs.writeFileSync(broken, gzipSync(JSON.stringify(tampered)));
  check('átírt érték: a lenyomat nem egyezik', /lenyomat/.test(await rejects(verifyBackup(broken)) ?? ''));
  const badDisk = newService({ verify: async () => { throw new Error('kamu lemezhiba'); }, backupDir: path.join(root, 'rossz') });
  const badResult = await badDisk.runBackup('proba');
  check('ha a visszaolvasás hibázik, a mentés hibás, és a fájl nem marad meg', !badResult.ok && /kamu lemezhiba/.test(badDisk.getStatus().lastBackupError)
    && fs.readdirSync(path.join(root, 'rossz')).length === 0, JSON.stringify(badResult));

  // --- Egységes pillanat: mentés közben folyamatos átutalás két tábla között (csak MySQL-en van párhuzamos írás) ---
  // Nem az óra dönti el, hogy fut-e közben átutalás: a mentés a két tábla közül a másodikat csak akkor olvashatja, ha az első
  // olvasása óta legalább egy átutalás elindult és be is fejeződött. Ha a mentés nem egy pillanatból olvas, az összeg így
  // mindig elcsúszik, lassú gépen is.
  if (MYSQL) {
    const WAIT_MS = 30_000; // a bot a 60 mp-nél hosszabb tranzakciót megszakítja (src/database.js), ennek alatta kell maradni
    let running = true;
    let started = 0;
    let finished = 0;
    let moverError = null;
    await db.run('UPDATE arena_players SET wins = 1000');
    await db.run('UPDATE arena_playtime SET seconds = 1000');
    const mover = (async () => {
      while (running) {
        started += 1;
        await database.withTransaction('átutalás', async () => {
          await db.run('UPDATE arena_players SET wins = wins - 1');
          await db.run('UPDATE arena_playtime SET seconds = seconds + 1');
        });
        finished += 1;
      }
    })().catch((error) => { moverError = error; });
    const waitForFinished = async (count) => {
      const deadline = Date.now() + WAIT_MS;
      while (finished < count && !moverError && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 5); });
    };
    await waitForFinished(1);
    const before = finished;

    let startedAtFirstRead = null; // az első tábla kiolvasásáig elindult átutalások
    let between = 0; // a két olvasás között elindult és be is fejeződött átutalások
    const readAll = db.all;
    db.all = async (sql, ...params) => {
      const watched = /\bFROM `?(?:arena_players|arena_playtime)\b/.test(sql);
      if (watched && startedAtFirstRead !== null) {
        await waitForFinished(startedAtFirstRead + 1);
        between = Math.max(0, finished - startedAtFirstRead);
      }
      const rows = await readAll.call(db, sql, ...params);
      if (watched && startedAtFirstRead === null) startedAtFirstRead = started;
      return rows;
    };
    const during = await newService({ backupDir: path.join(root, 'parhuzamos') }).runBackup('proba');
    db.all = readAll;
    running = false;
    await mover;
    const counts = `${before} átutalás a mentés előtt, ${between} a két tábla olvasása között`;
    check('a mentés közben valóban lezajlik legalább egy átutalás', before >= 1 && between >= 1 && !moverError, `${counts} ${moverError?.message ?? ''}`);
    const snapshot = (await readBackup(during.path)).data.tables;
    const total = Number(snapshot.arena_players[0].wins) + Number(snapshot.arena_playtime[0].seconds);
    check('a mentés közben futó tranzakciókból sem lesz félkész állapot a mentésben', total === 2000, `${counts}, összeg ${total}`);
  }

  // --- Rongálás és visszaállítás ---
  const damage = async () => {
    await db.run('DELETE FROM arena_players');
    await db.run('DELETE FROM giveaways WHERE id <= 40');
    await db.run('DELETE FROM crate_defs');
    await db.run('UPDATE user_stats SET credit_balance = 0');
    await db.run("UPDATE app_state SET state_json = '{}'");
    await db.run('DELETE FROM moderation_cases WHERE id > 10');
  };
  await damage();
  const damaged = await fingerprint();
  check('a rongálás látszik a lenyomaton', differing(original, damaged).length >= 6, differing(original, damaged).join(', '));

  check('lista: kiírja a mentéseket', await restore({ DATABASE_RESTORE: 'lista' }) === 'list' && log.lines[0].includes(`  ${stamp}  (`), log.lines.join('\n'));
  check('megerősítés nélkül: csak előnézet, semmi nem változik', await restore({ DATABASE_RESTORE: stamp }) === 'preview'
    && differing(damaged, await fingerprint()).length === 0 && log.lines[0].includes(`arena_players: 0 sor -> ${ROWS} sor`), log.lines.join('\n'));
  check('mappán kívüli vagy nem létező fájl: elutasítva', await restore({ DATABASE_RESTORE: '../serult.json.gz', DATABASE_RESTORE_CONFIRM: 'igen' }) === 'failed'
    && differing(damaged, await fingerprint()).length === 0, log.lines.join('\n'));
  await restore({});
  check('ha a mostani állapot nem menthető: nincs visszaállítás', await restore({ DATABASE_RESTORE: file, DATABASE_RESTORE_CONFIRM: 'igen' }, { service: badDisk }) === 'failed'
    && differing(damaged, await fingerprint()).length === 0, log.lines.join('\n'));
  await restore({});

  await nextSecond();
  const request = { DATABASE_RESTORE: stamp, DATABASE_RESTORE_CONFIRM: 'igen' };
  const done = await restore(request);
  let diff = differing(original, await fingerprint());
  check('visszaállítás: minden tábla soronként azonos az eredetivel', done === 'done' && diff.length === 0, `${diff.join(', ')} ${log.lines.join('\n')}`);
  const safety = fs.readdirSync(backupDir).filter((name) => name.endsWith('.gz') && name !== file);
  check('előtte elkészült a rongált állapot mentése', safety.length === 1 && (await readBackup(path.join(backupDir, safety[0]))).data.reason === 'before-restore');

  await db.run('UPDATE user_stats SET credit_balance = 77');
  const later = await fingerprint();
  check('újraindításkor nem ismétli meg (a későbbi adat marad)', await restore(request) === 'repeated' && differing(later, await fingerprint()).length === 0, log.lines.join('\n'));
  await restore({});
  await nextSecond();
  check('a beállítás törlése után újra kérhető', await restore({ ...request, DATABASE_RESTORE_TABLES: 'user_stats' }) === 'done'
    && differing(original, await fingerprint()).length === 0, log.lines.join('\n'));
  await restore({});

  // --- Csak egyes táblák ---
  await damage();
  await nextSecond();
  await restore({ ...request, DATABASE_RESTORE_TABLES: 'arena_players, giveaways' });
  diff = differing(original, await fingerprint());
  check('csak a kért táblák (és a hozzájuk tartozó gyerek) állnak vissza', !diff.includes('arena_players') && !diff.includes('giveaways') && !diff.includes('giveaway_entries')
    && diff.includes('user_stats') && diff.includes('moderation_cases'), diff.join(', '));
  await restore({});

  // --- Hiba menet közben: minden a régiben marad ---
  const before = await fingerprint();
  const conflicting = { ...data, checksums: undefined, tables: structuredClone(data.tables) };
  conflicting.tables.credit_transfer_daily_totals[ROWS - 1] = conflicting.tables.credit_transfer_daily_totals[0]; // ismétlődő kulcs a legutolsó táblában
  const conflictName = 'db-backup-20200101-000000.json.gz';
  fs.writeFileSync(path.join(backupDir, conflictName), gzipSync(JSON.stringify(conflicting)));
  await nextSecond();
  const conflictResult = await restore({ DATABASE_RESTORE: conflictName, DATABASE_RESTORE_CONFIRM: 'igen' });
  check('menet közbeni hiba: a teljes visszaállítás visszagördül', conflictResult === 'failed' && differing(before, await fingerprint()).length === 0,
    `${conflictResult} ${log.lines.join('\n')}`);
  check('a hibás kísérletet sem ismétli meg magától', await restore({ DATABASE_RESTORE: conflictName, DATABASE_RESTORE_CONFIRM: 'igen' }) === 'repeated');
  await restore({});

  // --- Régi formájú mentés, azóta megszűnt és azóta hozzáadott oszloppal ---
  const old = { ...data, format: undefined, checksums: undefined, tables: structuredClone(data.tables) };
  const added = columnsOf.arena_players.find((column) => !column.pk && column.name === 'losses').name;
  old.tables.arena_players.forEach((row) => { delete row[added]; row.regi_oszlop = 1; });
  const oldName = 'db-backup-20200102-000000.json.gz';
  fs.writeFileSync(path.join(backupDir, oldName), gzipSync(JSON.stringify(old, null, 2)));
  await nextSecond();
  const oldResult = await restore({ DATABASE_RESTORE: oldName, DATABASE_RESTORE_CONFIRM: 'igen' });
  diff = differing(original, await fingerprint());
  check('régi formájú mentés: visszaáll, a megszűnt oszlop kimarad, az új az alapértékét kapja', oldResult === 'done' && diff.join() === 'arena_players'
    && Number((await db.get('SELECT COUNT(*) AS n FROM arena_players')).n) === ROWS && log.lines[0].includes('regi_oszlop'), `${oldResult} ${diff.join()} ${log.lines.join('\n')}`);
  await restore({});

  // --- Megőrzés ---
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 11, 23, 12);
  const every6h = Array.from({ length: 400 }, (_, i) => ({ time: now - i * DAY / 4, size: 1000 }));
  const kept = [...Service.backupsToKeep(every6h, 12)];
  const ages = kept.map((entry) => (now - entry.time) / DAY);
  check('megőrzés: a legutóbbi 12, 14 napig napi egy, 8 hétig heti egy', kept.length > 24 && kept.length <= 34
    && [1, 5, 10, 13].every((day) => ages.some((age) => Math.floor(age) === day)) && Math.max(...ages) > 45 && Math.max(...ages) < 57, JSON.stringify(ages));
  const restarts = [...Array.from({ length: 30 }, (_, i) => ({ time: now - i * 60_000, size: 1000 })), ...every6h.slice(1)];
  check('sűrű újraindítás nem tolja ki a régebbi mentéseket', Math.max(...[...Service.backupsToKeep(restarts, 12)].map((entry) => (now - entry.time) / DAY)) > 45);
  check('helykorlát: a legrégebbiek mennek, három mindig marad', Service.backupsToKeep(every6h, 12, { maxTotalBytes: 5000 }).size === 5
    && Service.backupsToKeep(every6h, 12, { maxTotalBytes: 10 }).size === 3);

  // --- Nagy adatbázis: a mentés közben a bot nem akad meg ---
  const bigTables = { arena_duels: Array.from({ length: 80_000 }, (_, i) => ({ ...data.tables.arena_duels[i % ROWS], id: i })) };
  const big = newService({ backupDir: path.join(root, 'nagy') });
  const delay = monitorEventLoopDelay({ resolution: 5 });
  fs.mkdirSync(path.join(root, 'nagy'));
  delay.enable();
  const startedAt = Date.now();
  await big.writeSnapshot({ createdAt: new Date().toISOString(), reason: 'proba', tableCounts: { arena_duels: 80_000 }, skippedTables: [], tables: bigTables }, path.join(root, 'nagy', 'db-backup-20260101-000000.json.gz'));
  delay.disable();
  const newMs = Date.now() - startedAt;
  const oldStart = process.hrtime.bigint();
  gzipSync(Buffer.from(JSON.stringify({ tables: bigTables }, null, 2)), { level: 9 });
  const oldMs = Number(process.hrtime.bigint() - oldStart) / 1e6;
  const longest = delay.max / 1e6;
  console.log(`      80 000 sor: ${newMs} ms alatt mentve és visszaolvasva; a leghosszabb megállás ${longest.toFixed(0)} ms (a korábbi módszerrel ${oldMs.toFixed(0)} ms)`);
  check('80 000 soros tábla: a bot a mentés közben 200 ms-nál tovább nem áll meg', longest < 200, `${longest} ms`);

}

main().catch((error) => {
  failed += 1;
  console.error('A próba elszállt:', error);
}).finally(() => {
  if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(`${passed}/${passed + failed} rendben`);
  process.exit(failed ? 1 : 0);
});
