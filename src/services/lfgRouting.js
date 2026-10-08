// Mely szerepkörök tartoznak a csapatkeresőhöz (a játékmódok rangjai és a rangsávok szerepkörei), és melyik csatornában
// pingelhetők: a játékmód csatornájában. A kézi ping szűrő (teammateSearchRouter) ebből dolgozik.
// Eredmény: rangazonosító -> { roleId, modeKeys: Set, channelIds: Set, primary } (primary: a játékmód rangja).
const { MODES } = require('./lfgModes');
const { buildFallbackDirectory } = require('./lfgRanks');

// `channelIdOf(modeKey)`: a játékmód keresési csatornájának azonosítója.
function buildRoleRouting(directory, channelIdOf) {
  const routing = new Map();
  for (const modeKey of Object.keys(MODES)) {
    const data = directory?.modes?.[modeKey];
    const channelId = channelIdOf(modeKey);
    if (!data || !channelId) continue;
    const roleIds = [data.modeRoleId, ...(data.ladder ?? []).flatMap((entry) => entry.roleIds ?? [])].filter(Boolean);
    for (const roleId of roleIds) {
      const entry = routing.get(roleId) ?? { roleId, modeKeys: new Set(), channelIds: new Set(), primary: false };
      entry.primary = entry.primary || roleId === data.modeRoleId;
      entry.modeKeys.add(modeKey);
      entry.channelIds.add(channelId);
      routing.set(roleId, entry);
    }
  }
  return routing;
}

// Tartalék, ha a csapatkereső nem tud útvonalat adni: a beégetett játékmód-rangok (és a tartalék Premier-sávok) az
// alapértelmezett csatornákkal.
function fallbackRoleRouting() {
  return buildRoleRouting(buildFallbackDirectory(), (modeKey) => MODES[modeKey].channelId);
}

module.exports = {
  buildRoleRouting,
  fallbackRoleRouting,
};
