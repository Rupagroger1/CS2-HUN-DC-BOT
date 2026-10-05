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

// Szintlépési jutalom: 500 + 75·szint + 2,5·szint² kredit (tízesre kerekítve). Mérföldkőnél (a SZINT-rangot adó
// szinteken) ennek háromszorosa, majd 2026-10-03 óta ennek is a kétszerese: a SZINT-rang jutalma pontosan a
// korábbi duplája (5. szint 5 620, 10. szint 9 000, 30. szint 30 000, 50. szint 63 000).
// A szintek ára négyzetesen nő, ezért a jutalom is: egy normál szintlépés nagyjából egy /napi-t ér.
const PROFILE_LEVEL_REWARD_BASE = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_REWARD_BASE ?? '500', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 500;
})();

const PROFILE_LEVEL_REWARD_STEP = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_REWARD_STEP ?? '75', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 75;
})();

const PROFILE_LEVEL_REWARD_QUADRATIC = (() => {
  const raw = Number.parseFloat(process.env.PROFILE_LEVEL_REWARD_QUADRATIC ?? '2.5');
  return Number.isFinite(raw) ? Math.max(0, raw) : 2.5;
})();

const PROFILE_LEVEL_MILESTONE_EVERY = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_MILESTONE_EVERY ?? '5', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 5;
})();

const PROFILE_LEVEL_MILESTONE_MULTIPLIER = (() => {
  const raw = Number.parseFloat(process.env.PROFILE_LEVEL_MILESTONE_MULTIPLIER ?? '3');
  return Number.isFinite(raw) ? Math.max(1, raw) : 3;
})();

// A kerekített mérföldkő-jutalom szorzója (egész, hogy az összeg tízesre kerek maradjon).
const PROFILE_LEVEL_MILESTONE_BONUS = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_MILESTONE_BONUS ?? '2', 10);
  return Number.isFinite(raw) ? Math.max(1, raw) : 2;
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
  const isMilestone = PROFILE_LEVEL_MILESTONE_EVERY > 0 && safeLevel > 0 && safeLevel % PROFILE_LEVEL_MILESTONE_EVERY === 0;
  let reward = PROFILE_LEVEL_REWARD_BASE
    + (safeLevel * PROFILE_LEVEL_REWARD_STEP)
    + (safeLevel * safeLevel * PROFILE_LEVEL_REWARD_QUADRATIC);
  if (isMilestone) {
    reward *= PROFILE_LEVEL_MILESTONE_MULTIPLIER;
  }
  const rounded = Math.max(0, Math.round(reward / 10) * 10);
  return isMilestone ? rounded * PROFILE_LEVEL_MILESTONE_BONUS : rounded;
}

module.exports = {
  PROFILE_LEVEL_REWARD_BASE,
  PROFILE_LEVEL_REWARD_STEP,
  PROFILE_LEVEL_REWARD_QUADRATIC,
  PROFILE_LEVEL_MILESTONE_EVERY,
  PROFILE_LEVEL_MILESTONE_MULTIPLIER,
  PROFILE_LEVEL_MILESTONE_BONUS,
  sanitizeXp,
  nextLevelCost,
  computeLevel,
  calculateProfileXP,
  computeProfileProgress,
  calculateProfileLevelReward,
};
