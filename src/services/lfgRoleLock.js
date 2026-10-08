// A csapatkereső rangjainak „ping-zárja”.
//
// Egy szerepkör pingelésének értesítése az üzenet elküldésekor kimegy, a szűrő utólagos törlése ezt már nem hívhatja vissza.
// Az egyetlen igazi védelem, ha a rang nem említhető: a tagok kézzel nem tudják pingelni (nincs értesítés), a bot viszont
// a saját hirdetéseivel tovább pingel (Administrator / „Mindenki és minden rang említése” joggal), a moderátorok is.
//
// Az LFG_ROLE_MENTION_LOCK környezeti változó vezérli:
//   (üres), 0, off   kikapcsolva: a bot nem módosít semmit (alapállapot);
//   1, on, true      a csapatkereső rangjai nem említhetők;
//   unlock           visszaállítja az említhetőséget (a rangok újra mindenkinek pingelhetők).
const { PermissionFlagsBits } = require('discord.js');

function parseLockMode(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (['1', 'on', 'true', 'lock'].includes(value)) return 'lock';
  if (['unlock', 'feloldas', 'feloldás'].includes(value)) return 'unlock';
  return 'off';
}

// Beállítja a megadott rangok említhetőségét. Csak azt módosítja, ami eltér a kívántól, és sorban dolgozik (a
// Discord szerepkör-szerkesztése korlátozott). Visszaadja, hány rangot módosított / hánynál sikertelen.
async function applyRoleMentionLock({ guild, roleIds, mode }) {
  const result = { changed: 0, failed: 0, skippedReason: null };
  if (mode !== 'lock' && mode !== 'unlock') return result;

  // Zárolás csak akkor, ha a bot a zárolt rangot is tudja pingelni; különben a saját hirdetései is elnémulnának.
  const permissions = guild.members?.me?.permissions;
  if (mode === 'lock' && !permissions?.has?.(PermissionFlagsBits.MentionEveryone)) {
    result.skippedReason = 'a bot nem pingelhet nem említhető rangot (hiányzik a „Mindenki és minden rang említése” jog)';
    return result;
  }

  const mentionable = mode === 'unlock';
  const reason = mentionable
    ? 'Csapatkereső: a rangok újra mindenkinek pingelhetők.'
    : 'Csapatkereső: a rangot csak a bot hirdetése pingeli (nincs kézi spam).';
  for (const roleId of roleIds) {
    const role = guild.roles.cache.get(roleId);
    if (!role || role.managed || role.mentionable === mentionable) continue;
    if (role.editable === false) {
      result.failed += 1;
      continue;
    }
    try {
      await role.setMentionable(mentionable, reason);
      result.changed += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

module.exports = {
  applyRoleMentionLock,
  parseLockMode,
};
