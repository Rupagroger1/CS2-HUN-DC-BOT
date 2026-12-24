const {
  STAFF_LEVELS,
  getStaffLevelLabel,
  resolveMemberStaffLevel,
} = require('../services/commandAccess');

// Ki mit használhat. Kulcs: az alparancs (csoportnál "csoport alparancs"). A Discord-oldali jogot
// (pl. Kirúgás, Kitiltás) a művelet maga is ellenőrzi, ez a mátrix a bot saját admin-szintjeire vonatkozik.
const LEVELS = Object.freeze({
  warn: STAFF_LEVELS.PROBAIDOS_ADMIN,
  warnok: STAFF_LEVELS.PROBAIDOS_ADMIN,
  'warnok-szerver': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'warn-torles': STAFF_LEVELS.ADMIN,
  timeout: STAFF_LEVELS.PROBAIDOS_ADMIN,
  'timeout-felold': STAFF_LEVELS.PROBAIDOS_ADMIN,
  kirugas: STAFF_LEVELS.PROBAIDOS_ADMIN,
  kitiltas: STAFF_LEVELS.ADMIN,
  'kitiltas-felold': STAFF_LEVELS.ADMIN,
  taginfo: STAFF_LEVELS.PROBAIDOS_ADMIN,
  jegyzet: STAFF_LEVELS.PROBAIDOS_ADMIN,
  szabalyzat: STAFF_LEVELS.PROBAIDOS_ADMIN,
  torles: STAFF_LEVELS.PROBAIDOS_ADMIN,
  'felfuggesztes-felold': STAFF_LEVELS.ADMIN,
  kredit: STAFF_LEVELS.ADMIN,
  'xp hozzaadas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'xp elvetel': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'xp nullazas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csatorna lassitas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csatorna zarolas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csatorna feloldas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  // 'csatorna atvizsgalas' (jogosultsági gyengeségeket is mutat): főadmin (alapértelmezés).
  'ticket panel': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csapatkereso panel': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csapatkereso csatorna': STAFF_LEVELS.ADMIN,
  'csapatkereso hangszoba': STAFF_LEVELS.ADMIN,
  'csapatkereso allapot': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csapatkereso statisztika': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'csapatkereso lezaras': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'ticket lezaras': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek befejezes': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek ujrasorsolas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek jelentkezok': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'teszt cs2-frissites': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'teszt heti-xp': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'teszt event-felhivas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'teszt event-utolso-hivas': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'arena verseny-felhivas': STAFF_LEVELS.ADMIN,
  'arena elo-magyarazat': STAFF_LEVELS.ADMIN,
  // Egy játékos nullázása (csalás miatt): admin is (a tulajdonos kérése, 2026-12-21).
  'arena jatekos-nullazas': STAFF_LEVELS.ADMIN,
  'arena gyanus-parok': STAFF_LEVELS.ADMIN,
  // 'arena elo-nullazas' (mindenkié): főadmin (alapértelmezés).
  weboldal: STAFF_LEVELS.ADMIN,
  parancshasznalat: STAFF_LEVELS.ADMIN,
  ping: STAFF_LEVELS.PROBAIDOS_ADMIN,
});

function requiredLevel(key) {
  return LEVELS[key] ?? STAFF_LEVELS.FOADMIN;
}

function canUse(member, key) {
  return resolveMemberStaffLevel(member) >= requiredLevel(key);
}

// null, ha használhatja; különben a magyarázó szöveg.
function denialText(member, key) {
  if (canUse(member, key)) return null;
  const needed = requiredLevel(key);
  return `Ehhez legalább **${getStaffLevelLabel(needed)}** szint kell (a tiéd: ${getStaffLevelLabel(resolveMemberStaffLevel(member))}).`;
}

module.exports = {
  LEVELS,
  STAFF_LEVELS,
  canUse,
  denialText,
  requiredLevel,
};
