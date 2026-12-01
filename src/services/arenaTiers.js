// Az 1v1 szerver rangjai az ELO-ból: ugyanazok a határok, mint a játékszerver pluginjában (SkillGroupElo) és a weboldalon
// (website/public/site.js: TIER_LIMITS; a szerverre a game-server/configs/arena.json viszi fel). Ha a határok változnak,
// mind a négyet frissíteni kell. 2026-12-01 óta 0-tól, 35 pontonként (a tulajdonos döntése: mindenki 0 ELO-ról, Silver I-ről
// indul); korábban 700–1500, 50 pontonként, 1000-es kezdéssel.
const TIER_LIMITS = [35, 70, 105, 140, 175, 210, 245, 280, 315, 350, 385, 420, 455, 490, 525, 560, 595];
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

function tierOf(elo) {
  const value = Number(elo) || 0;
  const index = TIER_LIMITS.filter((limit) => value >= limit).length;
  const [name, group] = TIERS[index];
  return { index, name, group, color: TIER_COLORS[group] };
}

module.exports = { TIER_LIMITS, TIERS, TIER_COLORS, tierOf };
