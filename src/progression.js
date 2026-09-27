// Szintrendszer: a chat- és a hangszint ugyanazt a görbét használja (a következő szint ára
// 250 + 75·szint + 25·szint² XP), a profilszint pedig a kettő összege (pl. chat 6 + hang 8 = 14).
// A profil-XP a chat- és a hang-XP összege; a rangsorban egyenlő profilszintnél ez dönt.
// A költség-környezeti változók neve történeti (PROFILE_LEVEL_*), ma a chat- és a hangszintre vonatkoznak.
const LEVEL_BASE_COST = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_BASE_COST ?? '250', 10);
  return Number.isFinite(raw) ? Math.max(1, raw) : 250;
})();

const LEVEL_LINEAR_COST = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_LINEAR_COST ?? '75', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 75;
})();

const LEVEL_QUADRATIC_COST = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_QUADRATIC_COST ?? '25', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 25;
})();

const PROFILE_LEVEL_REWARD_BASE = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_REWARD_BASE ?? '300', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 300;
})();

const PROFILE_LEVEL_REWARD_STEP = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_REWARD_STEP ?? '60', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 60;
})();

const PROFILE_LEVEL_MILESTONE_EVERY = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_MILESTONE_EVERY ?? '5', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 5;
})();

const PROFILE_LEVEL_MILESTONE_BASE = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_MILESTONE_BASE ?? '1200', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 1200;
})();

const PROFILE_LEVEL_MILESTONE_STEP = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_MILESTONE_STEP ?? '100', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 100;
})();

// A profilszint két részszint összege, így kb. kétszer olyan gyakran jön szintlépés, mint amikor
// egyetlen közös XP-görbén lépett: a jutalom ezért a képlet fele, hogy ne legyen kreditinfláció.
const PROFILE_LEVEL_REWARD_SCALE = (() => {
  const raw = Number.parseFloat(process.env.PROFILE_LEVEL_REWARD_SCALE ?? '0.5');
  return Number.isFinite(raw) ? Math.max(0, raw) : 0.5;
})();

function sanitizeXp(value) {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Math.floor(numeric);
}

function nextLevelCost(level) {
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  return LEVEL_BASE_COST
    + (LEVEL_LINEAR_COST * safeLevel)
    + (LEVEL_QUADRATIC_COST * safeLevel * safeLevel);
}

// Egy részszint (chat vagy hang) az adott XP-ből.
function computeLevel(totalXpInput) {
  const totalXp = sanitizeXp(totalXpInput);
  let level = 0;
  let remainingXp = totalXp;
  let cost = nextLevelCost(level);

  while (remainingXp >= cost && cost > 0) {
    remainingXp -= cost;
    level += 1;
    cost = nextLevelCost(level);
  }

  const xpIntoLevel = remainingXp;
  const xpForNextLevel = cost;
  const totalForCurrentLevel = totalXp - xpIntoLevel;
  const totalForNextLevel = totalForCurrentLevel + xpForNextLevel;

  return {
    level,
    xpIntoLevel,
    xpForNextLevel,
    totalForCurrentLevel,
    totalForNextLevel,
  };
}

function calculateProfileXP(textXP, voiceXP) {
  return sanitizeXp(textXP) + sanitizeXp(voiceXP);
}

// Profil = chatszint + hangszint; a részszintek haladása is visszajön a kártyákhoz.
function computeProfileProgress(textXP, voiceXP) {
  const text = computeLevel(textXP);
  const voice = computeLevel(voiceXP);
  return {
    level: text.level + voice.level,
    profileXP: calculateProfileXP(textXP, voiceXP),
    text,
    voice,
  };
}

function calculateProfileLevelReward(level) {
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  let reward = PROFILE_LEVEL_REWARD_BASE + (safeLevel * PROFILE_LEVEL_REWARD_STEP);
  if (PROFILE_LEVEL_MILESTONE_EVERY > 0 && safeLevel > 0 && safeLevel % PROFILE_LEVEL_MILESTONE_EVERY === 0) {
    reward += PROFILE_LEVEL_MILESTONE_BASE + (safeLevel * PROFILE_LEVEL_MILESTONE_STEP);
  }
  return Math.max(0, Math.round((reward * PROFILE_LEVEL_REWARD_SCALE) / 10) * 10);
}

module.exports = {
  PROFILE_LEVEL_REWARD_BASE,
  PROFILE_LEVEL_REWARD_STEP,
  PROFILE_LEVEL_MILESTONE_EVERY,
  PROFILE_LEVEL_MILESTONE_BASE,
  PROFILE_LEVEL_MILESTONE_STEP,
  sanitizeXp,
  nextLevelCost,
  computeLevel,
  calculateProfileXP,
  computeProfileProgress,
  calculateProfileLevelReward,
};
