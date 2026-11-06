// Az 1v1 szerver rangjai az ELO-ból: ugyanazok a határok, mint a játékszerver pluginjában (SkillGroupElo) és a weboldalon
// (website/public/site.js: TIER_LIMITS). Ha a szerveren a határokat átírják, mindhármat frissíteni kell.
const TIER_LIMITS = [700, 750, 800, 850, 900, 950, 1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500];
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
