// A csapatkereső összes próbájának lefuttatása egymás után, külön folyamatban (mindegyik tiszta adatbázissal).
//
//   node scripts/lfg-test/run-all.js
//
// A véletlenszerű terhelési próba (soak.js) magértéke és hossza környezeti változóval állítható: SEED=3 STEPS=500.
// Minden csapatkereső-módosítás előtt érdemes lefuttatni (a kamu adatokkal való kipróbálás része).
const path = require('path');
const { spawnSync } = require('child_process');

const FILES = [
  ['main.js', 'élő út, szélsőséges esetek, hangszoba-követés, panel'],
  ['design.js', 'arculat: a felállás képe, a rangtáblák és a gombok ikonjai mind az öt módban'],
  ['stress.js', 'méret- és szélsőérték-ellenőrzés'],
  ['router.js', 'ping-szűrő és AutoMod-minták'],
  ['soak.js', 'véletlenszerű terhelés'],
  ['buttons.js', 'gombos csapatkereső a valódi szobakezelővel'],
  ['room-mates.js', 'a kereső szobájában ülők a hirdetésen: valódi kép és név, a betelt szoba'],
  ['praise.js', 'dicséretek: a kész csapat gombja és a /rep parancs, a szabályok, a képek'],
  ['mode-setup.js', 'a Rush mód egykattintásos beállítása (/admin rush-beallitas)'],
];

let failed = 0;
for (const [file, label] of FILES) {
  process.stdout.write(`\n######## ${file}: ${label}\n`);
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10 * 60 * 1000,
  });
  const lines = (result.stdout ?? '').split('\n');
  for (const line of lines) {
    if (/^FAIL|^HIBÁK|^  - |^  FAIL|rendben$|^Minden invariáns|^SEED=/.test(line)) process.stdout.write(`${line}\n`);
  }
  if (result.stderr) process.stdout.write(result.stderr);
  if (result.status !== 0) {
    failed += 1;
    process.stdout.write(`-> ${file}: HIBA (kilépési kód: ${result.status})\n`);
  }
}

process.stdout.write(failed ? `\n${failed} próba hibás.\n` : '\nMinden próba rendben.\n');
process.exit(failed ? 1 : 0);
