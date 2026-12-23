// Az adatbázis-mentés fájlja (data/backups/database/db-backup-ÉÉÉÉHHNN-ÓÓPPMM.json.gz): írás, olvasás, ellenőrzés.
//
// Írás: a sorok kis adagokban kerülnek a tömörítőbe, és az adagok között a bot más dolga is sorra kerül (egy nagy tábla egyben
// kiírva másodpercekre megállítaná a botot, közben a játékszerver jelzései is várnának). A tömörítés a Node háttérszálán fut.
//
// Ellenőrzés: minden táblának lenyomata van (SHA-256 a sorok JSON-jából). A kész fájlt egy külön szál olvassa vissza
// (backupVerifyWorker.js), és a lenyomatokat az íráskor számoltakhoz méri: így nemcsak az derül ki, hogy a fájl létrejött,
// hanem az is, hogy pontosan az van benne, ami az adatbázisban volt.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { createGzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');

const ROWS_PER_CHUNK = 500;
const VERIFY_TIMEOUT_MS = 2 * 60_000;
const FILE_PATTERN = /^db-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json\.gz$/;

const nextTurn = () => new Promise((resolve) => { setImmediate(resolve); });

function hashRows(rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

// A mentés ideje a fájlnévből (UTC); null, ha nem mentésfájl.
function backupTime(fileName) {
  const match = FILE_PATTERN.exec(path.basename(String(fileName ?? '')));
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

class BackupWriter {
  constructor(filePath) {
    this.filePath = filePath;
    this.tempPath = `${filePath}.tmp`;
    this.gzip = createGzip({ level: 6 });
    this.file = fs.createWriteStream(this.tempPath, { mode: 0o600 });
    this.done = new Promise((resolve, reject) => {
      this.file.on('finish', resolve);
      this.file.on('error', reject);
      this.gzip.on('error', reject);
    });
    this.done.catch(() => {}); // a hibát a write/finish adja tovább
    this.gzip.pipe(this.file);
    this.tables = {};
    this.first = true;
  }

  async write(text) {
    if (!this.gzip.write(text)) {
      await Promise.race([new Promise((resolve) => { this.gzip.once('drain', resolve); }), this.done]);
    }
  }

  async start(header) {
    await this.write(`{"format":2,${JSON.stringify(header).slice(1, -1)},"tables":{`);
  }

  async table(name, rows) {
    const hash = crypto.createHash('sha256').update('[');
    await this.write(`${this.first ? '' : ','}${JSON.stringify(name)}:[`);
    this.first = false;
    for (let i = 0; i < rows.length; i += ROWS_PER_CHUNK) {
      const text = `${i ? ',' : ''}${JSON.stringify(rows.slice(i, i + ROWS_PER_CHUNK)).slice(1, -1)}`;
      hash.update(text);
      // eslint-disable-next-line no-await-in-loop
      await this.write(text);
      // eslint-disable-next-line no-await-in-loop
      await nextTurn();
    }
    await this.write(']');
    this.tables[name] = { rows: rows.length, sha256: hash.update(']').digest('hex') };
  }

  async finish(footer) {
    const checksums = Object.fromEntries(Object.entries(this.tables).map(([name, info]) => [name, info.sha256]));
    await this.write(`},${JSON.stringify({ ...footer, checksums }).slice(1, -1)}}`);
    this.gzip.end();
    await this.done;
    await fsp.rename(this.tempPath, this.filePath);
  }

  async abort() {
    this.gzip.destroy();
    this.file.destroy();
    await fsp.rm(this.tempPath, { force: true }).catch(() => {});
  }
}

// Beolvassa és átnézi a mentést. A régi (format nélküli) mentésben nincs lenyomat, ott a sorok száma az ellenőrzés.
async function readBackup(filePath) {
  const text = (await promisify(gunzip)(await fsp.readFile(filePath))).toString('utf8');
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !data.tables || typeof data.tables !== 'object' || Array.isArray(data.tables)) {
    throw new Error('ez nem adatbázis-mentés');
  }
  const summary = {};
  for (const [name, rows] of Object.entries(data.tables)) {
    if (!Array.isArray(rows)) throw new Error(`a(z) ${name} tábla sérült a mentésben`);
    const expected = data.tableCounts?.[name];
    if (expected !== undefined && Number(expected) !== rows.length) {
      throw new Error(`a(z) ${name} tábla hiányos: ${expected} sor helyett ${rows.length}`);
    }
    const sha256 = data.checksums ? hashRows(rows) : null;
    if (data.checksums && data.checksums[name] !== sha256) throw new Error(`a(z) ${name} tábla lenyomata nem egyezik`);
    summary[name] = { rows: rows.length, sha256 };
  }
  return { data, summary };
}

// A kész mentés visszaolvasása külön szálon. expected: az íráskor számolt { tábla: { rows, sha256 } }. Hibát dob, ha eltér.
function verifyBackup(filePath, expected = null) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'backupVerifyWorker.js'), { workerData: { filePath } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('a visszaolvasás túl sokáig tartott'));
    }, VERIFY_TIMEOUT_MS);
    timer.unref?.();
    worker.once('message', ({ error, summary }) => {
      clearTimeout(timer);
      if (error) {
        reject(new Error(error));
        return;
      }
      for (const [name, info] of Object.entries(expected ?? {})) {
        if (summary[name]?.rows !== info.rows || summary[name]?.sha256 !== info.sha256) {
          reject(new Error(`a(z) ${name} tábla a fájlban nem azonos az adatbázisból olvasottal`));
          return;
        }
      }
      resolve(summary);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

module.exports = {
  BackupWriter,
  backupTime,
  hashRows,
  readBackup,
  verifyBackup,
};
