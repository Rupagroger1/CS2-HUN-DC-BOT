// Az adatbázis visszaállítása egy mentésből (databaseBackupService.js), a bot indulásakor, a Discord-belépés előtt: ilyenkor
// még semmi más nem ír az adatbázisba. Leírás a tulajdonosnak: docs/visszaallitas.md.
//
// Beállítások (.env, az „Env config” munkafolyamattal adhatók meg; titok nincs bennük):
//   DATABASE_RESTORE=lista | legutobbi | 20261223-120000 (a mentés ideje a fájlnevéből) | <mentésfájl neve>
//   DATABASE_RESTORE_TABLES=arena_players,arena_duels   (elhagyható: csak ezek a táblák)
//   DATABASE_RESTORE_CONFIRM=igen                       (enélkül csak kiírja, mi történne)
//
// Biztosítékok:
//   - megerősítés nélkül semmit nem módosít;
//   - előtte biztonsági mentés készül a mostani állapotról; ha az nem sikerül, nincs visszaállítás;
//   - egy tranzakcióban fut, és a véglegesítés előtt visszaolvassa a táblákat: ha bármi eltér a mentéstől vagy hiba van,
//     minden a régiben marad;
//   - egy beállítás egyszer fut le (jelölőfájl a mentések mappájában), egy későbbi újraindítás nem ismétli meg. A beállítás
//     törlésével a jelölő is törlődik.
const fs = require('node:fs/promises');
const path = require('node:path');
const { initDatabase, withTransaction } = require('../database');
const { backupTime, hashRows, readBackup } = require('./backupFile');
const { DEFAULT_BACKUP_TABLES } = require('./databaseBackupService');

const MARKER = 'visszaallitas.json';
const MAX_ROWS_PER_INSERT = 100;
const MAX_BYTES_PER_INSERT = 500_000;
// Idegen kulcs: a szülő tábla ürítése a gyerekét is törli vagy átírja, ezért csak együtt állíthatók vissza.
const CHILD_TABLES = { giveaways: ['giveaway_entries'], crate_defs: ['user_inventory'] };

const HUNGARIAN_TIME = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'medium', timeStyle: 'short' });

const isYes = (value) => ['igen', 'yes', 'true', '1', 'on'].includes(String(value ?? '').trim().toLowerCase());
const parseList = (value) => [...new Set(String(value ?? '').split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean))];

async function listBackups(backupDir) {
  const names = await fs.readdir(backupDir).catch(() => []);
  return names
    .map((name) => ({ name, time: backupTime(name) }))
    .filter((entry) => entry.time !== null)
    .sort((a, b) => b.time - a.time);
}

// Előbb a helyi mentések között keres; ami ott nincs (például új tárhelyen), azt a külső tárolóból tölti le.
async function resolveBackup(backupDir, wanted, offsite = null) {
  const backups = await listBackups(backupDir);
  if (['legutobbi', 'legutóbbi', 'latest'].includes(wanted.toLowerCase())) {
    if (backups.length) return path.join(backupDir, backups[0].name);
    const remote = offsite?.enabled ? (await offsite.list())[0] : null;
    if (!remote) throw new Error('még nincs egyetlen mentés sem');
    return offsite.download(remote.name, backupDir);
  }
  // Csak a mentések mappájában lévő, mentés nevű fájl adható meg, útvonal nem.
  const matches = (entry) => entry.name === wanted || entry.name === `db-backup-${wanted}.json.gz`;
  const found = backups.find(matches);
  if (found) return path.join(backupDir, found.name);
  const remote = offsite?.enabled ? (await offsite.list()).find(matches) : null;
  if (!remote) throw new Error(`nincs ilyen mentés: ${wanted}`);
  return offsite.download(remote.name, backupDir);
}

// A visszaállítandó táblák és oszlopok. Csak ismert tábla és a mostani adatbázisban létező oszlop kerülhet az SQL-be.
async function planRestore(db, data, wantedTables = []) {
  const unknown = wantedTables.filter((name) => !DEFAULT_BACKUP_TABLES.includes(name) || !data.tables[name]);
  if (unknown.length) throw new Error(`ez a tábla nincs a mentésben: ${unknown.join(', ')}`);
  const wanted = new Set(wantedTables.length ? wantedTables : Object.keys(data.tables));
  for (const [parent, children] of Object.entries(CHILD_TABLES)) {
    if (wanted.has(parent)) children.filter((child) => data.tables[child]).forEach((child) => wanted.add(child));
  }
  const plan = [];
  // A lista sorrendjében a szülő tábla mindig a gyereke előtt áll.
  for (const name of DEFAULT_BACKUP_TABLES) {
    if (!wanted.has(name)) continue;
    const rows = data.tables[name];
    // eslint-disable-next-line no-await-in-loop
    const existing = (await db.all(`PRAGMA table_info(${name})`)).map((column) => column.name);
    if (!existing.length) throw new Error(`a(z) ${name} tábla nincs meg az adatbázisban`);
    const saved = rows.length ? Object.keys(rows[0]) : existing;
    // eslint-disable-next-line no-await-in-loop
    const current = await db.get(`SELECT COUNT(*) AS n FROM ${name}`);
    plan.push({
      name,
      rows,
      columns: saved.filter((column) => existing.includes(column)),
      lost: saved.filter((column) => !existing.includes(column)),
      now: Number(current?.n ?? 0),
    });
  }
  for (const [parent, children] of Object.entries(CHILD_TABLES)) {
    if (wanted.has(parent) && !children.every((child) => data.tables[child])) {
      throw new Error(`a(z) ${parent} tábla nem állítható vissza a hozzá tartozó ${children.join(', ')} nélkül`);
    }
  }
  if (!plan.length) throw new Error('a mentésben nincs visszaállítható tábla');
  return plan;
}

// Sorrendtől független lenyomat a megadott oszlopokról.
function contentHash(rows, columns) {
  return hashRows(rows.map((row) => JSON.stringify(columns.map((column) => row[column] ?? null))).sort());
}

function* insertBatches(rows, columns) {
  let batch = [];
  let bytes = 0;
  for (const row of rows) {
    const values = columns.map((column) => row[column] ?? null);
    batch.push(values);
    bytes += JSON.stringify(values).length;
    if (batch.length >= MAX_ROWS_PER_INSERT || bytes >= MAX_BYTES_PER_INSERT) {
      yield batch;
      batch = [];
      bytes = 0;
    }
  }
  if (batch.length) yield batch;
}

/* eslint-disable no-await-in-loop */
async function applyRestore(db, plan) {
  await withTransaction('Adatbázis visszaállítása', async () => {
    for (const { name } of [...plan].reverse()) await db.run(`DELETE FROM ${name}`);
    for (const { name, rows, columns } of plan) {
      const placeholders = `(${columns.map(() => '?').join(', ')})`;
      for (const batch of insertBatches(rows, columns)) {
        await db.run(
          `INSERT INTO ${name} (${columns.map((column) => `\`${column}\``).join(', ')}) VALUES ${batch.map(() => placeholders).join(', ')}`,
          ...batch.flat(),
        );
      }
    }
    for (const { name, rows, columns } of plan) {
      const restored = await db.all(`SELECT * FROM ${name}`);
      if (restored.length !== rows.length || contentHash(restored, columns) !== contentHash(rows, columns)) {
        throw new Error(`a(z) ${name} tábla a visszaolvasáskor eltért a mentéstől`);
      }
    }
  });
}
/* eslint-enable no-await-in-loop */

const describe = (plan) => plan
  .map(({ name, rows, now, lost }) => `  ${name}: ${now} sor -> ${rows.length} sor${lost.length ? ` (megszűnt oszlop kimarad: ${lost.join(', ')})` : ''}`)
  .join('\n');

// Induláskor, a Discord-belépés előtt. Hibát nem dob: visszaállítás nélkül is elindul a bot, a mostani adatokkal.
// Eredmény: 'none' | 'list' | 'preview' | 'done' | 'repeated' | 'failed'.
async function runRequestedRestore({ env = process.env, backupDir, backupService, offsite = null, log = console } = {}) {
  const markerPath = path.join(backupDir, MARKER);
  const wanted = String(env.DATABASE_RESTORE ?? '').trim();
  if (!wanted) {
    await fs.rm(markerPath, { force: true }).catch(() => {});
    return 'none';
  }
  try {
    const wantedTables = parseList(env.DATABASE_RESTORE_TABLES);
    if (wanted.toLowerCase() === 'lista') {
      const line = (entry) => `  ${/\d{8}-\d{6}/.exec(entry.name)[0]}  (${HUNGARIAN_TIME.format(entry.time)}, magyar idő)`;
      const local = await listBackups(backupDir);
      log.log(`Visszaállítás: ${local.length} mentés van:\n${local.map(line).join('\n')}`);
      if (offsite?.enabled) {
        const known = new Set(local.map((entry) => entry.name));
        const remote = (await offsite.list()).filter((entry) => !known.has(entry.name));
        log.log(`Visszaállítás: további ${remote.length} mentés csak a külső tárolóban:\n${remote.map(line).join('\n')}`);
      }
      return 'list';
    }
    const confirmed = isYes(env.DATABASE_RESTORE_CONFIRM);
    const request = JSON.stringify([wanted, wantedTables]);
    const marker = await fs.readFile(markerPath, 'utf8').then(JSON.parse).catch(() => null);
    if (confirmed && marker?.request === request) {
      log.warn(`Visszaállítás: ez a kérés már lefutott (${marker.at}, ${marker.result}), nem ismétlem. `
        + 'Töröld a DATABASE_RESTORE beállítást.');
      return 'repeated';
    }

    const file = await resolveBackup(backupDir, wanted, offsite);
    const { data } = await readBackup(file);
    const db = await initDatabase();
    const plan = await planRestore(db, data, wantedTables);
    const label = `${path.basename(file)} (készült: ${data.createdAt})`;
    if (!confirmed) {
      log.warn(`Visszaállítás, csak előnézet: ${label}\n${describe(plan)}\n`
        + 'Semmi nem változott. A végrehajtáshoz: DATABASE_RESTORE_CONFIRM=igen.');
      return 'preview';
    }

    // A jelölő a munka ELŐTT készül: egy félbeszakadt kísérletet egy későbbi újraindítás se ismételjen meg magától.
    const mark = (result) => fs.writeFile(markerPath, JSON.stringify({ request, at: new Date().toISOString(), result }));
    await mark('elkezdődött');
    try {
      const safety = await backupService.runBackup('before-restore');
      if (!safety.ok) throw new Error(`a mostani állapot mentése nem sikerült (${safety.error ?? safety.reason})`);
      await applyRestore(db, plan);
      await mark('kész');
      log.warn(`Visszaállítás kész: ${label}\n${describe(plan)}\n`
        + `Az előző állapot mentése: ${path.basename(safety.path)}. Töröld a DATABASE_RESTORE beállítást.`);
      return 'done';
    } catch (error) {
      await mark('nem sikerült').catch(() => {});
      throw error;
    }
  } catch (error) {
    log.error(`Visszaállítás: nem sikerült, az adatbázis a régi maradt: ${error?.message ?? error}`);
    return 'failed';
  }
}

module.exports = { applyRestore, listBackups, planRestore, runRequestedRestore };
