// A gazdasági parancsok összes próbájának lefuttatása egymás után, külön folyamatban (mindegyik tiszta, memóriás
// adatbázissal és saját virtuális órával).
//
//   node scripts/economy-test/run-all.js
//
// Minden pénzt mozgató parancs módosítása előtt és után érdemes lefuttatni (a kamu adatokkal való kipróbálás része).
// A GitHub Actions (Tesztek) minden, az audit ágba nyitott PR-on lefuttatja: ha egy próba hibás, a PR piros lesz.
const path = require('path');
const { spawnSync } = require('child_process');

const FILES = [
  ['blackjack.js', '/blackjack (bot ellen és párbaj)'],
  ['slot.js', '/nyerőgép'],
  ['mines.js', '/aknamező'],
  ['crash.js', '/crash'],
  ['reflex.js', '/reflex'],
  ['stakes.js', 'bent lévő tétek: újraindulás kör közben, elveszett válaszú véglegesítés'],
  ['credit-payout.js', 'óránkénti kreditosztás (újraindulások, kiesés)'],
  ['skinquiz.js', '/skinkvíz'],
  ['roulette.js', '/rulett'],
  ['level-up.js', 'csendes szintlépés (kredit, SZINT-rang, nincs üzenet)'],
  ['profile.js', '/profil kártya'],
  ['shop.js', '/bolt (kirakat, napi ajánlat, vásárlás, nyugta, felpróbálás, Gyűjteményem)'],
  ['challenge.js', '/kihívás'],
  ['arena-streak.js', '1v1 győzelmi sorozat kreditje és a heti királyok'],
  ['parositas.js', '/párosítás'],
  ['usage.js', '/admin parancshasználat és ping'],
  ['server.js', '/szerver (aktivitás, csúcsok, CS2 szerver, adatlap)'],
  ['transfer.js', '/kredit-küldés'],
  ['rob.js', '/rablás'],
  ['lootbox.js', '/láda-nyitás és a raktár'],
  ['card-editor.js', 'weboldalas rangkártya-szerkesztő'],
];

let failed = 0;
for (const [file, label] of FILES) {
  process.stdout.write(`\n######## ${file}: ${label}\n`);
  const startedAt = Date.now();
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10 * 60 * 1000,
  });
  const lines = (result.stdout ?? '').split('\n');
  for (const line of lines) {
    if (/^FAIL|rendben$/.test(line)) process.stdout.write(`${line}\n`);
  }
  if (result.stderr) process.stdout.write(result.stderr);
  process.stdout.write(`(${((Date.now() - startedAt) / 1000).toFixed(1)} mp)\n`);
  if (result.status !== 0) {
    failed += 1;
    process.stdout.write(`-> ${file}: HIBA (kilépési kód: ${result.status ?? result.signal})\n`);
  }
}

process.stdout.write(failed ? `\n${failed} próba hibás.\n` : '\nMinden próba rendben.\n');
process.exit(failed ? 1 : 0);
