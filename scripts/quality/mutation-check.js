// Elrontott változatok (Stryker) egy szolgáltatásra: megfogják-e a próbák, ha valaki elrontja a kódot?
//
//   node scripts/quality/mutation-check.js crashGame        (egy fájl; a lista: SERVICES)
//
// A Stryker egyesével elrontja a src/services/<név>.js egy-egy részét (pl. > helyett >=), és mindegyik változaton lefuttatja az
// alábbi próbákat. Az „elrontott, mégis zöld” (Survived) sorok mutatják, hol hiányzik egy próba. Az első hibás próbánál megáll.
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const SERVICES = {
  crashGame: ['quality/property.js', 'economy-test/crash.js'],
  minesGame: ['quality/property.js', 'economy-test/mines.js'],
  rouletteGame: ['quality/property.js', 'economy-test/roulette.js'],
  slotGame: ['quality/property.js', 'economy-test/slot.js'],
  stakeLedger: ['quality/property.js', 'economy-test/stakes.js', 'economy-test/crash.js'],
  creditAllocator: ['quality/property.js', 'economy-test/credit-payout.js', 'economy-test/transfer.js'],
  economy: ['quality/property.js', 'economy-test/stakes.js', 'economy-test/credit-payout.js', 'economy-test/transfer.js', 'economy-test/lootbox.js'],
  arenaSkill: ['quality/property.js', 'arena-test/elo.js'],
};

const [service, step] = process.argv.slice(2);
if (!SERVICES[service]) {
  console.error(`Add meg a szolgáltatást: ${Object.keys(SERVICES).join(', ')}`);
  process.exit(1);
}

if (step === 'tests') {
  // Ezt a Stryker hívja, minden elrontott változatra.
  for (const test of SERVICES[service]) {
    const { status } = spawnSync(process.execPath, [path.join(root, test)], { stdio: 'ignore', env: { ...process.env, FC_RUNS: '60' } });
    if (status !== 0) {
      console.log(`Elkapta: ${test}`);
      process.exit(1);
    }
  }
} else {
  const { status } = spawnSync(path.join(__dirname, 'node_modules', '.bin', 'stryker'), ['run', 'scripts/quality/stryker.config.json', '--mutate', `src/services/${service}.js`], {
    cwd: path.join(root, '..'),
    stdio: 'inherit',
    env: { ...process.env, MUTATION_SERVICE: service },
  });
  process.exit(status ?? 1);
}
