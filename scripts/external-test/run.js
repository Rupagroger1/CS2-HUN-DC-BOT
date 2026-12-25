// A külső szolgáltatások próbája kamu kiszolgálókkal (docs/kulso-szolgaltatasok.md): titkosított külső mentés és visszaállítás
// belőle, életjel, hibajelentés. Hálózatot és a saját data/ mappát nem használja.
//   node scripts/external-test/run.js
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-kulso-'));
const REPO = path.join(__dirname, '..', '..');
fs.cpSync(path.join(REPO, 'src'), path.join(root, 'src'), { recursive: true });
fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'));
process.env.DATABASE_PROVIDER = 'sqlite';
process.chdir(root);
const src = (file) => require(path.join(root, 'src', file));

const { OffsiteBackup, sign } = src('services/offsiteBackup.js');
const { Heartbeat } = src('services/heartbeat.js');
const { ErrorReporter, parseDsn } = src('services/errorReporter.js');
const { BackupHealthMonitor } = src('services/backupHealth.js');
const { runRequestedRestore } = src('services/databaseRestore.js');
const Service = src('services/databaseBackupService.js');
const database = src('database.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  -> ${String(detail).slice(0, 600)}`}`);
}
const quiet = () => {
  const lines = [];
  const push = (text) => lines.push(text);
  return { lines, log: push, warn: push, error: push };
};
const rejects = (task) => task.then(() => null, (error) => error.message);

// Kamu S3-tároló: a kapott kérést újra aláírja a saját kulcsával, és csak az egyező aláírást fogadja el.
class FakeStore {
  constructor(secretKey) {
    this.secretKey = secretKey;
    this.objects = new Map();
    this.pageSize = 2;
    this.broken = 0; // ennyi kérésre ad 503-at
    this.calls = 0;
  }

  fetch = async (url, { method, headers, body }) => {
    this.calls += 1;
    if (this.broken > 0) {
      this.broken -= 1;
      return new Response('<Error><Code>SlowDown</Code></Error>', { status: 503 });
    }
    const stamp = headers['x-amz-date'].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
    const payloadHash = require('node:crypto').createHash('sha256').update(body ?? '').digest('hex');
    const own = sign({ method, url, headers: {}, payloadHash, accessKey: 'KULCS', secretKey: this.secretKey, date: new Date(stamp) });
    if (own.authorization !== headers.authorization) return new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 });
    const name = url.pathname.split('/')[2];
    if (method === 'PUT') {
      this.objects.set(name, Buffer.from(body));
      return new Response('');
    }
    if (name) return this.objects.has(name) ? new Response(this.objects.get(name)) : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
    const rest = [...this.objects.keys()].sort().filter((key) => key > (url.searchParams.get('start-after') ?? ''));
    const page = rest.slice(0, this.pageSize);
    return new Response(`<ListBucketResult><IsTruncated>${rest.length > page.length}</IsTruncated>${page.map((key) => `<Contents><Key>${key}</Key></Contents>`).join('')}</ListBucketResult>`);
  };
}

async function offsite() {
  // Az AWS hivatalos mintapéldája (Signature Version 4, GET Object): az aláírás nemcsak önmagával egyezik.
  const example = sign({
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKey: 'AKIAIOSFODNN7EXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    date: new Date('2013-05-24T00:00:00Z'),
    region: 'us-east-1',
  });
  check('aláírás: egyezik az AWS mintapéldájával', example.authorization.endsWith('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'), example.authorization);

  const store = new FakeStore('TITOK');
  const options = {
    url: 'https://fiok.eu.r2.cloudflarestorage.com/cs2hun-mentes', accessKey: 'KULCS', secretKey: 'TITOK', passphrase: 'próba jelszó, elég hosszú 1', fetch: store.fetch, wait: async () => {},
  };
  const remote = new OffsiteBackup(options);
  check('beállítás nélkül ki van kapcsolva, hiba nélkül', !new OffsiteBackup().requested && !new OffsiteBackup().configError);
  check('hiányos beállítás, rövid jelszó, hiányzó tárolónév: érthető hiba', ['secretKey', 'passphrase', 'url'].every((key) => {
    const bad = new OffsiteBackup({ ...options, [key]: { secretKey: '', passphrase: 'rovid', url: 'https://fiok.r2.cloudflarestorage.com' }[key] });
    return !bad.enabled && bad.configError;
  }));

  const db = await database.initDatabase();
  const oldDir = path.join(root, 'regi-tarhely');
  const newDir = path.join(root, 'uj-tarhely');
  const finished = [];
  const issues = [];
  const service = new Service({
    backupDir: oldDir, offsite: remote, onFinished: async (ok) => finished.push(ok), diagnosticReporter: (level, category) => issues.push(`${level}:${category}`),
  });
  const setElo = (value) => db.run('INSERT OR REPLACE INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)', 'proba', JSON.stringify({ value }), 1);
  const getElo = async () => JSON.parse((await db.get('SELECT state_json FROM app_state WHERE state_key = ?', 'proba')).state_json).value;
  await setElo('eredeti-árvíztűrő');

  store.broken = 2;
  const backup = await service.runBackup('proba');
  await service.offsiteTask;
  const name = path.basename(backup.path);
  const stored = store.objects.get(`${name}.enc`);
  check('a mentés felkerül a külső tárolóba (két átmeneti hiba után is)', backup.ok && stored && finished.join() === 'true' && service.getStatus().offsite.lastAt, JSON.stringify(service.getStatus().offsite));
  check('a feltöltött fájl titkosított', stored.subarray(0, 8).toString() === 'CS2HUNB1' && !stored.includes(fs.readFileSync(backup.path).subarray(0, 64)));
  check('rossz jelszóval nem nyitható ki', /jelszó/.test(await rejects(new OffsiteBackup({ ...options, passphrase: 'másik jelszó, elég hosszú' }).download(name, newDir)) ?? ''));
  const flipped = Buffer.from(stored);
  flipped[200] ^= 1;
  store.objects.set('db-backup-20200101-000000.json.gz.enc', flipped);
  check('sérült fájl: hiba, és nem marad belőle semmi', await rejects(remote.download('db-backup-20200101-000000.json.gz', newDir)) && !fs.existsSync(path.join(newDir, 'db-backup-20200101-000000.json.gz')));
  store.objects.set('db-backup-20190101-000000.json.gz.enc', flipped);
  store.objects.set('idegen.txt', Buffer.from('x'));
  const listed = await remote.list();
  check('lista: több oldalon át, a legfrissebb elöl, idegen fájl nélkül', listed.length === 3 && listed[0].name === name, JSON.stringify(listed));

  // Elveszett tárhely: üres mentésmappa, elrontott adat.
  await setElo('elrontott');
  const stamp = /\d{8}-\d{6}/.exec(name)[0];
  const newService = new Service({ backupDir: newDir });
  const log = quiet();
  const restore = (env, offsiteBackup = remote) => runRequestedRestore({ env, backupDir: newDir, backupService: newService, offsite: offsiteBackup, log });
  check('visszaállítás: a lista a külső mentéseket is mutatja', await restore({ DATABASE_RESTORE: 'lista' }) === 'list' && log.lines.join().includes(stamp), log.lines.join('\n'));
  check('külső tároló nélkül: nincs ilyen mentés', await restore({ DATABASE_RESTORE: stamp }, null) === 'failed');
  check('előnézet: semmi nem változik', await restore({ DATABASE_RESTORE: 'legutobbi' }) === 'preview' && await getElo() === 'elrontott', log.lines.join('\n'));
  fs.rmSync(newDir, { recursive: true });
  fs.mkdirSync(newDir);
  check('új, üres tárhelyen a külső másolatból minden visszaáll', await restore({ DATABASE_RESTORE: stamp, DATABASE_RESTORE_CONFIRM: 'igen' }) === 'done' && await getElo() === 'eredeti-árvíztűrő', log.lines.join('\n'));

  // Hibás külső tároló: a helyi mentés ettől még kész, de riasztás jár érte.
  const monitor = (target) => new BackupHealthMonitor({ service: target }).evaluate().map((issue) => issue.key).join();
  check('működő külső mentésnél nincs riasztás', monitor(service) === '', monitor(service));
  store.secretKey = 'megváltozott';
  store.calls = 0;
  const local = await service.runBackup('proba');
  await service.offsiteTask;
  check('elutasított feltöltés: a helyi mentés jó, a hiba riaszt, és nem próbálkozik újra fölöslegesen', local.ok && finished.at(-1) === false && monitor(service) === 'offsite'
    && issues.includes('error:database_backup_offsite') && store.calls === 1, `${monitor(service)} ${issues} ${store.calls}`);
  check('hibás beállítás: riasztás', monitor(new Service({ offsite: new OffsiteBackup({ ...options, passphrase: 'rovid' }) })) === 'offsite');
}

async function heartbeat() {
  const calls = [];
  let status = 200;
  const log = quiet();
  let alive = false;
  const beat = new Heartbeat({
    botUrl: 'https://hc-ping.com/bot/', backupUrl: 'https://hc-ping.com/mentes', isAlive: () => alive, log, fetch: async (url) => { calls.push(url); return new Response('', { status }); },
  });
  beat.start();
  check('életjel: Discord-kapcsolat nélkül nem küld', calls.length === 0);
  beat.stop();
  alive = true;
  beat.start();
  beat.stop();
  await beat.backupFinished(true);
  await beat.backupFinished(false);
  check('életjel: bot, sikeres és hibás mentés', calls.join() === 'https://hc-ping.com/bot,https://hc-ping.com/mentes,https://hc-ping.com/mentes/fail', calls.join());
  status = 500;
  await beat.backupFinished(true);
  await beat.backupFinished(true);
  check('életjel: ha a szolgáltatás nem elérhető, egyszer szól, és nem dob hibát', log.lines.length === 1, log.lines.join());
  const off = new Heartbeat({ fetch: async () => { throw new Error('nem szabadna'); } });
  off.start();
  await off.backupFinished(true);
  check('életjel: beállítás nélkül semmit nem küld', off.timer === null);
}

async function errors() {
  check('DSN: a hibás elutasítva', parseDsn('https://kulcs@o1.ingest.de.sentry.io/42').url === 'https://o1.ingest.de.sentry.io/api/42/envelope/' && !parseDsn('http://a@b/1') && !parseDsn('valami'));
  const sent = [];
  let now = Date.UTC(2026, 11, 25);
  let response = () => new Response('{}');
  const log = quiet();
  const reporter = new ErrorReporter({
    dsn: 'https://kulcs@o1.ingest.de.sentry.io/42', release: 'abc', log, now: () => now, fetch: async (url, init) => { sent.push({ url, ...init, event: JSON.parse(init.body.split('\n')[2]) }); return response(); },
  });
  const token = ['MTEwMDAwMDAwMDAwMDAwMDA5OQ', 'GhIjKl', 'abcdefghijklmnopqrstuvwxyz0123'].join('.');
  const message = `Hiba 123456789012345678 1.2.3.4 valaki@example.com https://discord.com/api/webhooks/1/titok ${token} Duplicate entry 'Pista' for key 'nev'`;
  const error = new TypeError(message);
  error.stack = `TypeError: ${message}\n    at futtat (${path.join(root, 'src', 'index.js')}:12:5)\n    at async node:internal/x:1:2`;
  reporter.capture({ level: 'error', category: 'command_execution', message, stack: error.stack, commandName: 'napi' });
  await reporter.flush();
  const { event, headers, body } = sent[0];
  check('hibajelentés: a helyes kulccsal, a hívási lánccal és a parancs nevével megy ki', headers['X-Sentry-Auth'].includes('sentry_key=kulcs') && event.tags.parancs === 'napi'
    && event.exception.values[0].type === 'TypeError' && event.exception.values[0].stacktrace.frames.at(-1).filename === 'src/index.js' && event.exception.values[0].stacktrace.frames.at(-1).lineno === 12, JSON.stringify(event));
  check('hibajelentés: azonosító, IP, e-mail, webhook, token, felhasználói érték kitakarva', !/123456789012345678|1\.2\.3\.4|valaki@|titok|MTEw|abcdefghijkl|Pista/.test(body), event.exception.values[0].value);

  for (let i = 0; i < 5; i += 1) reporter.capture({ category: 'command_execution', message });
  reporter.capture({ level: 'warn', category: 'x', message: 'figyelmeztetés' });
  await reporter.flush();
  check('hibajelentés: az ismétlődés és a figyelmeztetés nem megy ki', sent.length === 1, sent.length);
  now += 11 * 60_000;
  reporter.capture({ category: 'command_execution', message });
  await reporter.flush();
  check('hibajelentés: 10 perc után újra kimegy, az ismétlések számával', sent.length === 2 && sent[1].event.extra.ismetlodott === 5);
  for (let i = 0; i < 300; i += 1) reporter.capture({ category: `hiba${i}`, message: 'x' });
  await reporter.flush();
  check('hibajelentés: naponta legfeljebb 100', sent.length === 100, sent.length);
  now += 24 * 60 * 60_000;
  response = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
  reporter.capture({ category: 'a', message: 'a' });
  await reporter.flush();
  reporter.capture({ category: 'b', message: 'b' });
  await reporter.flush();
  check('hibajelentés: ha a Sentry megállásra kér, vár', sent.length === 101);
  now += 61_000;
  response = () => { throw new Error('nincs hálózat'); };
  reporter.capture({ category: 'c', message: 'c' });
  reporter.capture({ category: 'd', message: 'd' });
  await reporter.flush();
  check('hibajelentés: hálózati hibánál egyszer szól, és nem dob hibát', log.lines.length === 1, log.lines.join());
  const off = new ErrorReporter({ fetch: async () => { throw new Error('nem szabadna'); }, log });
  off.capture({ message: 'x' });
  check('hibajelentés: beállítás nélkül semmit nem küld', !off.enabled && off.pending.size === 0);
}

(async () => {
  await offsite();
  await heartbeat();
  await errors();
})().catch((error) => {
  failed += 1;
  console.error('A próba elszállt:', error);
}).finally(() => {
  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`${passed}/${passed + failed} rendben`);
  process.exit(failed ? 1 : 0);
});
