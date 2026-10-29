// Szöveges XP a teljes boton (src/index.js): lefuttatja az indítási próbát (boot.js), és az adatbázis végállapotán
// ellenőrzi, hogy a válasz-üzenet (reply) XP-t ér és számít az üzenetek közé, a rendszerüzenet pedig nem.
//
//   node scripts/boot-test/message-xp.js
//
// Azért külön fájl, és nem a boot.js része, mert a compare.js a boot.js-t a régi változaton is lefuttatja: ott ezek az
// ellenőrzések nem teljesülnek, az összevetésnek viszont akkor is végig kell futnia, és meg kell mutatnia az eltérést.
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
// A boot.js eseménysorának szereplői.
const USERS = {
  jatekos: '1100000000000000011', // sima üzenet
  valaszolo: '1100000000000000031', // válasz-üzenet
  rovidValasz: '1100000000000000032', // túl rövid válasz-üzenet („ok”)
  szalnyito: '1100000000000000033', // rendszerüzenet: szál létrehozása, a szál nevével
};

let failed = 0;
function check(name, condition, detail = '') {
  if (!condition) failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}`);
}

const out = path.join(os.tmpdir(), `boot-uzenet-xp-${process.pid}.json`);
const run = spawnSync(process.execPath, [path.join(__dirname, 'boot.js'), ROOT, out], {
  encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
});
process.stdout.write(run.stdout || '');
if (run.stderr) process.stdout.write(run.stderr);
if (run.status !== 0 || !fs.existsSync(out)) {
  console.log(`FAIL  az indítási próba nem futott le (kód: ${run.status ?? run.signal})`);
  process.exit(1);
}
const { db } = JSON.parse(fs.readFileSync(out, 'utf8'));
fs.rmSync(out, { force: true });

const rows = (table) => (db[table] ?? []).map((row) => JSON.parse(row));
const stats = (userId) => rows('user_stats').find((row) => row.user_id === userId) ?? null;
const channelCount = (userId) => rows('user_channel_stats')
  .filter((row) => row.user_id === userId)
  .reduce((sum, row) => sum + Number(row.message_count), 0);
const show = (userId) => JSON.stringify(stats(userId));

const jatekos = stats(USERS.jatekos);
check('sima üzenet: XP-t ér', Number(jatekos?.text_xp) > 0, show(USERS.jatekos));
check('sima üzenet: az ismétlése nem számít (1 üzenet)', Number(jatekos?.total_messages) === 1, show(USERS.jatekos));

const valaszolo = stats(USERS.valaszolo);
check('válasz-üzenet: XP-t ér', Number(valaszolo?.text_xp) > 0, show(USERS.valaszolo));
check('válasz-üzenet: számít az üzenetek közé', Number(valaszolo?.total_messages) === 1, show(USERS.valaszolo));
check('válasz-üzenet: a csatorna-statisztikában is', channelCount(USERS.valaszolo) === 1, `${channelCount(USERS.valaszolo)}`);
check('válasz-üzenet: a szöveges XP után kredit is jár', Number(valaszolo?.credit_lifetime_earned) > 0, show(USERS.valaszolo));

const rovid = stats(USERS.rovidValasz);
check('rövid válasz-üzenet: számít az üzenetek közé', Number(rovid?.total_messages) === 1, show(USERS.rovidValasz));
check('rövid válasz-üzenet: XP-t nem ér (legalább 8 karakter kell)', rovid !== null && Number(rovid.text_xp) === 0, show(USERS.rovidValasz));

const szal = stats(USERS.szalnyito);
check('rendszerüzenet: XP-t nem ér', !szal || Number(szal.text_xp) === 0, show(USERS.szalnyito));
check('rendszerüzenet: nem számít az üzenetek közé', (!szal || Number(szal.total_messages) === 0) && channelCount(USERS.szalnyito) === 0, show(USERS.szalnyito));

console.log(failed ? `\n${failed} ellenőrzés hibás.` : '\nSzöveges XP: minden ellenőrzés rendben.');
process.exit(failed ? 1 : 0);
