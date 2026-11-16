// A bot téli-karácsonyi hangulata (src/services/seasonDecor.js): a naptár (a weboldallal és a CS2 szerverrel azonos napok,
// magyar idő szerint), az állapotsor szövege és a kártyák díszítése. Kamu adatokkal, hálózat nélkül.
//   node scripts/season-test/season.js
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');

const src = (file) => path.join(__dirname, '..', '..', 'src', file);
const season = require(src('services/seasonDecor.js'));

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) { passes += 1; console.log(`PASS  ${name}`); } else { failures += 1; console.log(`FAIL  ${name}${detail ? `  -> ${detail}` : ''}`); }
}
const at = (iso) => new Date(iso);

// --- Naptár ---------------------------------------------------------------------------------------------------------
const cases = [
  ['2026-11-14T22:59:00Z', null], ['2026-11-14T23:00:00Z', 'winter'], ['2026-11-30T22:59:00Z', 'winter'],
  ['2026-11-30T23:00:00Z', 'xmas'], ['2026-12-24T18:00:00Z', 'xmas'], ['2026-12-26T22:59:00Z', 'xmas'],
  ['2026-12-26T23:00:00Z', 'newyear'], ['2027-01-06T22:59:00Z', 'newyear'], ['2027-01-06T23:00:00Z', null],
  ['2027-03-01T12:00:00Z', null], ['2027-07-01T12:00:00Z', null], ['2027-10-31T12:00:00Z', null],
];
const wrong = cases.filter(([iso, expected]) => season.seasonPhase(at(iso), 'auto') !== expected);
check('naptár: nov. 15. – jan. 6. magyar idő szerint, szakaszok: tél (nov.), karácsony (dec. 1–26.), új év (dec. 27-től)',
  wrong.length === 0, JSON.stringify(wrong.map(([iso, expected]) => [iso, expected, season.seasonPhase(at(iso), 'auto')])));
check('naptár: SEASON_THEME=off soha, on mindig (nyáron is téli), üres = a naptár szerint',
  season.seasonPhase(at('2026-12-20T12:00:00Z'), 'off') === null && season.seasonPhase(at('2027-07-01T12:00:00Z'), 'on') === 'winter'
  && season.seasonPhase(at('2026-12-20T12:00:00Z'), 'on') === 'xmas' && season.seasonPhase(at('2026-12-20T12:00:00Z'), '') === 'xmas');

// --- Állapotsor -----------------------------------------------------------------------------------------------------
const DEFAULT = '🌐 cs2hun.hu';
check('állapot: az alap szöveg helyett szakaszonként téli, karácsonyi, újévi; máskor az alap',
  season.seasonalStatusText(DEFAULT, DEFAULT, at('2026-11-20T12:00:00Z'), 'auto') === '❄️ Téli szezon · cs2hun.hu'
  && season.seasonalStatusText(DEFAULT, DEFAULT, at('2026-12-20T12:00:00Z'), 'auto') === '🎄 Boldog karácsonyt! · cs2hun.hu'
  && season.seasonalStatusText(DEFAULT, DEFAULT, at('2026-12-31T12:00:00Z'), 'auto') === '🎆 Boldog új évet! · cs2hun.hu'
  && season.seasonalStatusText(DEFAULT, DEFAULT, at('2027-03-01T12:00:00Z'), 'auto') === DEFAULT);
check('állapot: saját BOT_STATUS_TEXT és kikapcsolt állapot (null) változatlan marad télen is',
  season.seasonalStatusText('Saját szöveg', DEFAULT, at('2026-12-20T12:00:00Z'), 'auto') === 'Saját szöveg'
  && season.seasonalStatusText(null, DEFAULT, at('2026-12-20T12:00:00Z'), 'auto') === null);
check('állapot: SEASON_THEME=off mellett télen is az alap szöveg', season.seasonalStatusText(DEFAULT, DEFAULT, at('2026-12-20T12:00:00Z'), 'off') === DEFAULT);

// --- Díszítés -------------------------------------------------------------------------------------------------------
function pixels(draw) {
  const canvas = createCanvas(600, 200);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101418';
  ctx.fillRect(0, 0, 600, 200);
  const drew = draw(ctx);
  return { drew, data: Buffer.from(ctx.getImageData(0, 0, 600, 200).data) };
}
const off = pixels((ctx) => season.drawSeasonDecor(ctx, 600, 200, { phase: null }));
const on = pixels((ctx) => season.drawSeasonDecor(ctx, 600, 200, { phase: 'winter' }));
const again = pixels((ctx) => season.drawSeasonDecor(ctx, 600, 200, { phase: 'xmas' }));
const plain = pixels(() => false);
check('díszítés: nyáron (nincs szakasz) semmit nem rajzol', off.drew === false && off.data.equals(plain.data));
check('díszítés: télen rajzol, és mindig ugyanazt a mintát (a kártyák nem „villognak”)', on.drew === true && !on.data.equals(plain.data)
  && on.data.equals(again.data));
let maxLift = 0;
for (let i = 0; i < on.data.length; i += 4) maxLift = Math.max(maxLift, on.data[i] - plain.data[i]);
check('díszítés: halvány (egyetlen képpont sem világosodik 110-nél többet a 255-ös skálán), a szöveg olvasható marad',
  maxLift > 0 && maxLift <= 110, `legnagyobb világosodás: ${maxLift}`);

// --- Kártyák --------------------------------------------------------------------------------------------------------
(async () => {
  const { renderLevelUpCard } = require(src('services/levelUpCard.js'));
  const { renderRankedListCard } = require(src('services/leaderboardCard.js'));
  const input = { level: 12, displayName: 'Próba', userId: '123456789012345678', reward: { amount: 500, granted: true }, next: { level: 15, remaining: 3, blockStart: 10 } };
  const render = async (mode, fn) => { process.env.SEASON_THEME = mode; return Buffer.from(await fn()); };
  const levelOn = await render('on', () => renderLevelUpCard(input));
  const levelOff = await render('off', () => renderLevelUpCard(input));
  check('szintlépés-kártya: télen díszítve, kikapcsolva a régi kép', !levelOn.equals(levelOff) && levelOn.length > 10_000);
  const list = { title: 'TOPLISTA', entries: [{ rank: 1, name: 'Anna', userId: '1', valueText: '100', valueLabel: 'XP' }] };
  const listOn = await render('on', () => renderRankedListCard(list));
  const listOff = await render('off', () => renderRankedListCard(list));
  check('toplista-kártya: télen díszítve, kikapcsolva a régi kép', !listOn.equals(listOff));
  delete process.env.SEASON_THEME;
  console.log(`\n${passes}/${passes + failures} rendben`);
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
