// Az 1v1 szerver rangjai az ELO-ból: ugyanazok a határok, mint a játékszerver pluginjában (SkillGroupElo) és a weboldalon
// (website/public/site.js: TIER_LIMITS; a szerverre a game-server/configs/arena.json viszi fel). Ha a határok változnak,
// mind a négyet frissíteni kell. 2026-12-15 óta (ELO 4, a tulajdonos jóváhagyásával: „a felső rangok elérhetetlenek”) a felső
// hat határ lejjebb került, a többi változatlan: Master Guardian Elite 740, Distinguished 810, Legendary Eagle 870, Legendary
// Eagle Master 920, Supreme 960, Global Elite 1000-től (a sávok a középen a legszélesebbek, 90, felfelé szűkülnek: 80, 70, 60,
// 50, 40, 40, mert ott egyre kevesebb az ellenfél, és egy pont egyre több győzelembe kerül). A legjobb ELO a 84 játékosból
// 940 volt (a szezon csúcsa 967), így eddig a felső négy rangot senki sem érhette el; csak lejjebb kerültek a határok, ezért
// senki sem esik vissza, legfeljebb feljebb lép. Előtte, 2026-12-05 és 12-15 között fokozatos (a tulajdonos: „az elején könnyen lépjenek rangot az emberek Silver
// Elite Masterig, utána már nehezedjen … szép fokozatosan, mint a játékban”): Silverben 40, Gold Novában 70, Master
// Guardianben 90, Legendary Eagle-ben 110 pontonként, a Supreme 130, a Global Elite 150 ponttal feljebb (Gold Nova I 270-től,
// Global Elite 1340-től); 2026-12-05 és 12-07 között hozzá rangszorzó is volt a pontokra (az ELO 2 megszüntette, arenaRatings.js). 2026-12-04 és 12-05 között: Silver I-től Silver Elite Masterig 50 pontonként (a
// tulajdonos: „az elején hamarabb, könnyebben lehessen rangot lépni, mondjuk Silver Elite Masterig, utána maradhat így”),
// onnan 100 pontonként (Gold Nova I 350-től, Global Elite 1450-től). 2026-12-03 és 12-04 között 0-tól, végig 100
// pontonként (a tulajdonos: „túl hamar lehet rangot lépni és túl hamar lehet lebukni”; a párbaj is lassabb, K = 16);
// 2026-12-01 és 12-03 között 35 pontonként; korábban 700–1500, 50 pontonként, 1000-es kezdéssel.
//
// Rangvédelem (2026-12-03): aki elért egy rangot, csak akkor esik vissza, ha az ELO-ja RANK_PROTECTION ponttal a rang
// határa alá kerül. A megszerzett rangot a bot tárolja (arena_players.rank_tier), és a játékos adataival együtt küldi a
// weboldalnak és a játékszervernek (tier); a tierOf második paramétere ez.
const TIER_LIMITS = [40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 740, 810, 870, 920, 960, 1000];
const RANK_PROTECTION = 25;
const TIERS = [
  ['Silver I', 'silver'], ['Silver II', 'silver'], ['Silver III', 'silver'], ['Silver IV', 'silver'],
  ['Silver Elite', 'silver'], ['Silver Elite Master', 'silver'],
  ['Gold Nova I', 'gold'], ['Gold Nova II', 'gold'], ['Gold Nova III', 'gold'], ['Gold Nova Master', 'gold'],
  ['Master Guardian I', 'mg'], ['Master Guardian II', 'mg'], ['Master Guardian Elite', 'mg'],
  ['Distinguished Master Guardian', 'mg'],
  ['Legendary Eagle', 'eagle'], ['Legendary Eagle Master', 'eagle'],
  ['Supreme Master First Class', 'smfc'], ['Global Elite', 'ge'],
];
// A rangcsoportok színei (a weboldal arena.css --t-… színei).
const TIER_COLORS = {
  silver: '#aab5c5',
  gold: '#e8bd54',
  mg: '#7fa8ff',
  eagle: '#b892ff',
  smfc: '#ff8a7a',
  ge: '#ffd36a',
};

function naturalTierIndex(elo) {
  const value = Number(elo) || 0;
  return TIER_LIMITS.filter((limit) => value >= limit).length;
}

// A rang a védelemmel: az előző (megszerzett) rang marad, amíg az ELO legfeljebb RANK_PROTECTION ponttal van a határa
// alatt; feljebb lépni azonnal lehet. previous < 0 vagy hiányzik: nincs még megszerzett rang (a puszta ELO dönt).
function protectedTierIndex(elo, previous) {
  const natural = naturalTierIndex(elo);
  const prev = Number.isInteger(previous) && previous >= 0 && previous < TIERS.length ? previous : -1;
  if (prev <= natural) return natural;
  // A védelmi sávon belül marad az előző rang; alatta annyit esik, amennyit az ELO + védelem indokol.
  return Math.max(natural, Math.min(prev, naturalTierIndex((Number(elo) || 0) + RANK_PROTECTION)));
}

// tier: a bottól kapott (védett) rang indexe, ha van; különben az ELO-ból.
function tierOf(elo, tier) {
  const index = Number.isInteger(tier) && tier >= 0 && tier < TIERS.length ? tier : naturalTierIndex(elo);
  const [name, group] = TIERS[index];
  return { index, name, group, color: TIER_COLORS[group] };
}

module.exports = { TIER_LIMITS, TIERS, TIER_COLORS, RANK_PROTECTION, tierOf, naturalTierIndex, protectedTierIndex };
