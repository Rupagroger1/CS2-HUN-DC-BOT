const PROFILE_VOICE_XP_WEIGHT = (() => {
  const raw = Number.parseFloat(process.env.PROFILE_VOICE_XP_WEIGHT ?? '0.8');
  return Number.isFinite(raw) ? Math.max(0, raw) : 0.8;
})();

const PROFILE_LEVEL_BASE_COST = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_BASE_COST ?? '250', 10);
  return Number.isFinite(raw) ? Math.max(1, raw) : 250;
})();

const PROFILE_LEVEL_LINEAR_COST = (() => {
  const raw = Number.parseInt(process.env.PROFILE_LEVEL_LINEAR_COST ?? '75', 10);
  return Number.isFinite(raw) ? Math.max(0, raw) : 75;
})();

const PROFILE_LEVEL_QUADRATIC_COST = (() => {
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

function sanitizeXp(value) {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Math.floor(numeric);
}

function calculateProfileXP(textXP, voiceXP) {
  const safeTextXp = sanitizeXp(textXP);
  const safeVoiceXp = sanitizeXp(voiceXP);
  return safeTextXp + Math.floor(safeVoiceXp * PROFILE_VOICE_XP_WEIGHT);
}

function nextProfileLevelCost(level) {
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  return PROFILE_LEVEL_BASE_COST
    + (PROFILE_LEVEL_LINEAR_COST * safeLevel)
    + (PROFILE_LEVEL_QUADRATIC_COST * safeLevel * safeLevel);
}

function computeProfileLevel(totalProfileXp) {
  const totalXp = sanitizeXp(totalProfileXp);
  let level = 0;
  let remainingXp = totalXp;
  let cost = nextProfileLevelCost(level);

  while (remainingXp >= cost && cost > 0) {
    remainingXp -= cost;
    level += 1;
    cost = nextProfileLevelCost(level);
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

function calculateProfileLevelReward(level) {
  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  let reward = PROFILE_LEVEL_REWARD_BASE + (safeLevel * PROFILE_LEVEL_REWARD_STEP);
  if (PROFILE_LEVEL_MILESTONE_EVERY > 0 && safeLevel > 0 && safeLevel % PROFILE_LEVEL_MILESTONE_EVERY === 0) {
    reward += PROFILE_LEVEL_MILESTONE_BASE + (safeLevel * PROFILE_LEVEL_MILESTONE_STEP);
  }
  return Math.max(0, Math.floor(reward));
}

module.exports = {
  PROFILE_VOICE_XP_WEIGHT,
  PROFILE_LEVEL_BASE_COST,
  PROFILE_LEVEL_LINEAR_COST,
  PROFILE_LEVEL_QUADRATIC_COST,
  PROFILE_LEVEL_REWARD_BASE,
  PROFILE_LEVEL_REWARD_STEP,
  PROFILE_LEVEL_MILESTONE_EVERY,
  PROFILE_LEVEL_MILESTONE_BASE,
  PROFILE_LEVEL_MILESTONE_STEP,
  calculateProfileXP,
  nextProfileLevelCost,
  computeProfileLevel,
  calculateProfileLevelReward,
};
