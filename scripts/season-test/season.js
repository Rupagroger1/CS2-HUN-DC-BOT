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
// A legnagyobb világosodás (bármelyik színcsatornán) a [fromY, toY) sorokban.
function maxLiftIn(data, base, fromY = 0, toY = 200) {
  let lift = 0;
  for (let y = fromY; y < toY; y += 1) {
    for (let x = 0; x < 600; x += 1) {
      const i = (y * 600 + x) * 4;
      for (let c = 0; c < 3; c += 1) lift = Math.max(lift, data[i + c] - base[i + c]);
    }
  }
  return lift;
}
// A 2026-11-16-i második kérés („a fényfüzér elég gagyi”, legyen letisztult, komoly, profi): fényvonal, kristály, hóesés.
const overlay = pixels((ctx) => { season.drawWinterOverlay(ctx, 600, 200); return true; });
// A kártyák felső margója legalább 24 képpont: a fényvonal és a dér legerősebb része ott van, a tartalom alatt már nem.
const bodyLift = maxLiftIn(overlay.data, plain.data, 24, 200);
check('díszítés: a felső margó alatt a dér, a kristály és a hóesés halvány (legfeljebb 100-at világosít a 255-ös skálán), a szöveg olvasható',
  bodyLift > 0 && bodyLift <= 100, `legnagyobb világosodás: ${bodyLift}`);
const onLift = maxLiftIn(on.data, plain.data, 24, 200);
check('díszítés: a bal alsó piros ünnepi fénnyel együtt is legfeljebb 110 (a piros csatornán)', onLift <= 110, `legnagyobb világosodás: ${onLift}`);
const edge = pixels((ctx) => { season.drawFrostEdge(ctx, 600, 200); return true; });
const liftAt = (data, x, y) => data[(y * 600 + x) * 4] - plain.data[(y * 600 + x) * 4];
check('fényvonal: a kártya legtetején, középen erős, a széleken elhalványul',
  liftAt(edge.data, 300, 0) - Math.max(liftAt(edge.data, 5, 0), liftAt(edge.data, 595, 0)) > 80,
  `közép: ${liftAt(edge.data, 300, 0)}, szélek: ${liftAt(edge.data, 5, 0)}/${liftAt(edge.data, 595, 0)}`);
const crystals = pixels((ctx) => { season.drawCrystals(ctx, 600, 200); return true; });
check('kristály: a nagy jégkristály a jobb felső negyedben van, a bal felsőben nincs',
  maxLiftIn(crystals.data, plain.data, 0, 100) > 20
    && (() => { let lift = 0; for (let y = 0; y < 60; y += 1) for (let x = 0; x < 200; x += 1) lift = Math.max(lift, liftAt(crystals.data, x, y)); return lift; })() === 0);
const snow = pixels((ctx) => { season.drawSnowfall(ctx, 600, 200); return true; });
const snowAgain = pixels((ctx) => { season.drawSnowfall(ctx, 600, 200); return true; });
check('hóesés: van, és mindig ugyanaz a minta', !snow.data.equals(plain.data) && snow.data.equals(snowAgain.data));
const noGlow = pixels((ctx) => season.drawSeasonDecor(ctx, 600, 200, { phase: 'winter', glow: false }));
check('díszítés: glow: false mellett csak a téli réteg (ünnepi fény nélkül)', noGlow.data.equals(overlay.data));
const ring = pixels((ctx) => { season.drawFrostRing(ctx, 300, 100, 60); return true; });
check('jégkék gyűrű: a kör mentén rajzol, a közepén nem', liftAt(ring.data, 300, 40) > 60 && liftAt(ring.data, 300, 100) === 0,
  `kör: ${liftAt(ring.data, 300, 40)}, közép: ${liftAt(ring.data, 300, 100)}`);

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

  // A felújított kártyák (2026-11-16): mind a közös téli-karácsonyi díszt kapják; a megvásárolt kártyatémát nem díszítjük.
  const { generateRankCard, generateCreditCard, getThemeById } = require(src('rankCard.js'));
  const rankInput = {
    avatarUrl: null, username: 'Próba', userId: '1', overallRank: 3, profileStats: { level: 12 },
    textStats: { level: 7, xpIntoLevel: 50, xpForNextLevel: 100 }, voiceStats: { level: 5, xpIntoLevel: 10, xpForNextLevel: 100 },
    extraStats: { totalMessages: 1200, voiceMinutes: 300 },
  };
  const rankOn = await render('on', () => generateRankCard(rankInput));
  const rankOff = await render('off', () => generateRankCard(rankInput));
  check('/rank kártya: alap témával télen díszítve, kikapcsolva a régi kép', !rankOn.equals(rankOff));
  const themeId = require(src('services/cardThemeShop.js')).CARD_THEME_CATALOG
    .map((entry) => entry.themeId).find((id) => getThemeById(id));
  if (themeId && getThemeById(themeId)) {
    // A témák zajrétege Math.random-ot használ: a két rajzolás csak rögzített véletlenforrással vethető össze.
    const realRandom = Math.random;
    const seeded = (fn) => async () => {
      let state = 12345;
      Math.random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
      try { return await fn(); } finally { Math.random = realRandom; }
    };
    const themedOn = await render('on', seeded(() => generateRankCard({ ...rankInput, equippedThemeId: themeId })));
    const themedOff = await render('off', seeded(() => generateRankCard({ ...rankInput, equippedThemeId: themeId })));
    check(`/rank kártya: a megvásárolt témát (${themeId}) télen sem díszítjük`, themedOn.equals(themedOff));
  } else {
    check('/rank kártya: van megvásárolható téma a próbához', false, 'nem találtam témát');
  }
  const creditInput = { username: 'Próba', avatarUrl: null, balance: 128450, nextLevelReward: 2500, lastPayoutAt: Date.now() - 3 * 864e5,
    totalMessages: 1200, voiceSeconds: 18000, profileLevel: 12 };
  const creditOn = await render('on', () => generateCreditCard(creditInput));
  const creditOff = await render('off', () => generateCreditCard(creditInput));
  const { loadImage } = require('@napi-rs/canvas');
  const creditImage = await loadImage(creditOn);
  check('/kredit kártya: a /rank kártya családján (1100 px széles), télen díszítve',
    creditImage.width === 1100 && creditImage.height === require(src('rankCard.js')).CREDIT_CARD_HEIGHT && !creditOn.equals(creditOff),
    `${creditImage.width}×${creditImage.height}`);
  const hugeCredit = await render('off', () => generateCreditCard({ ...creditInput, balance: 987654321, nextLevelReward: 123456789, username: 'Nagyon hosszú nevű játékos a szerveren' }));
  check('/kredit kártya: kilencjegyű egyenleggel és hosszú névvel is elkészül', hugeCredit.length > 10_000);

  const day = (offset) => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10);
  const { renderActivityCard } = require(src('services/activityCard.js'));
  const series = [6, 5, 4, 3, 2, 1, 0].map((offset, index) => ({ day: day(offset), messages: 100 + index * 10, voice: 300 + index * 20 }));
  const activity = {
    summary: {
      period: { label: 'Elmúlt 7 nap', dayKeys: series.map((point) => point.day) }, series, messages: 900, voiceMinutes: 4000, chatters: 40,
      voiceUsers: 20, commands: 120, joins: 14, leaves: 6, peak: { at: Date.now(), count: 30 }, deltas: { messagesPercent: 5 },
      compareLabel: 'előző 7 naphoz képest', generatedAt: Date.now(), trackingStartedAt: Date.now() - 60 * 864e5, partialCoverage: false,
    },
    rows: { chatters: [{ name: 'Anna', value: 100 }], voiceUsers: [{ name: 'Béla', value: 200 }], channels: [{ name: 'általános', value: 300 }] },
  };
  const activityOn = await render('on', () => renderActivityCard(activity));
  const activityOff = await render('off', () => renderActivityCard(activity));
  check('/aktivitás kártya: télen díszítve, kikapcsolva a régi kép (egyszer díszít, nem kétszer)', !activityOn.equals(activityOff));

  const { renderCrateCard } = require(src('services/crateCard.js'));
  const strip = Array.from({ length: 9 }, (_, index) => ({ name: `AK-47 | Próba ${index}`, color: ['blue', 'purple', 'pink'][index % 3], image: null }));
  const crate = { phase: 'final', crateName: 'Próba láda', priceText: '2 500 kredit', crateImage: null, strip, winnerIndex: 4,
    result: { name: strip[4].name, color: strip[4].color, chanceText: '1%', sellValueText: '100 kredit', balanceText: '1 000 kredit' } };
  const crateOn = await render('on', () => renderCrateCard(crate));
  const crateOff = await render('off', () => renderCrateCard(crate));
  check('/láda kártya: télen díszítve, kikapcsolva a régi kép', !crateOn.equals(crateOff));

  const { renderServerInfoCard } = require(src('services/serverInfoCard.js'));
  const server = { name: 'Próba szerver', description: 'Leírás.', kpis: [{ label: 'Tagok', value: '10', sub: 'összesen' }],
    facts: [[{ label: 'Alapítva', value: '2023' }]], bannerImage: null, iconImage: null };
  const serverOn = await render('on', () => renderServerInfoCard(server));
  const serverOff = await render('off', () => renderServerInfoCard(server));
  check('/szerver-info kártya: télen díszítve (jégkék gyűrű az ikonon), kikapcsolva a régi kép', !serverOn.equals(serverOff));

  const { renderSlotCard } = require(src('services/slotCard.js'));
  const { spin } = require(src('services/slotGame.js'));
  const slotResult = spin(500);
  const slotInput = { grid: slotResult.grid, stake: 500, balance: 1000, seed: 3, stopped: 3, result: slotResult, session: { spins: 1, net: 0 } };
  const slotOn = await render('on', () => renderSlotCard(slotInput));
  const slotOff = await render('off', () => renderSlotCard(slotInput));
  check('/nyerőgép kártya: télen díszítve, kikapcsolva a régi kép', !slotOn.equals(slotOff));

  const { renderBlackjackTable } = require(src('services/blackjackCard.js'));
  const card = (label, suit) => ({ label, suit, value: 10 });
  const table = {
    title: 'NYERTÉL', tone: 'win', player: 'Próba', info: '1. kör', feltText: 'BLACKJACK',
    top: { label: 'OSZTÓ', hands: [{ cards: [card('K', '♠'), card('7', '♥')], valueText: '17' }] },
    bottom: { label: 'TE', hands: [{ cards: [card('Q', '♦'), card('9', '♣')], valueText: '19', chips: { amount: 500, count: 1 } }] },
    tiles: [{ label: 'TÉT', value: '500' }, { label: 'KIFIZETÉS', value: '+1 025' }, { label: 'EGYENLEG', value: '1 525' }],
  };
  const tableOn = await render('on', () => renderBlackjackTable(table));
  const tableOff = await render('off', () => renderBlackjackTable(table));
  check('/blackjack asztal: télen díszítve, kikapcsolva a régi kép', !tableOn.equals(tableOff));

  delete process.env.SEASON_THEME;
  console.log(`\n${passes}/${passes + failures} rendben`);
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
