// A csapatkereső rangjainak „ping-zárja”.
//
// A játékmódok (@Premier, @Versengő, @Szárnysegéd, @Faceit) és a rangsávok szerepkörei nem említhetők: a tagok kézzel nem
// tudják pingelni őket (nincs értesítés, amit a törlés már nem hívhatna vissza). A rangokat csak a `/csapattárs` hirdetése
// pingeli: a bot Administrator joggal nem említhető rangot is tud pingelni, ahogy a moderátorok is (Mindenki-említés jog).
//
// Az LFG_ROLE_MENTION_LOCK környezeti változó vezérli:
//   (üres), 1, on   zárolva (alapállapot): a bot induláskor és 30 percenként nem említhetővé teszi a rangokat;
//   0, off          a bot nem módosít semmit (a szűrő a kézi pingek üzenetét ilyenkor is törli és figyelmeztet);
//   unlock          visszaállítja az említhetőséget (a rangok újra mindenkinek pingelhetők).
const { PermissionFlagsBits } = require('discord.js');

// A Discord a szerepkör-szerkesztést szigorúan korlátozza, ezért a módosítások között várunk.
const EDIT_DELAY_MS = 1500;

function parseLockMode(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (['0', 'off', 'false', 'ki', 'no'].includes(value)) return 'off';
  if (['unlock', 'feloldas', 'feloldás'].includes(value)) return 'unlock';
  return 'lock';
}

const defaultSleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

// Beállítja a megadott rangok említhetőségét. Csak azt módosítja, ami eltér a kívántól, és sorban dolgozik.
// Visszaadja, hány rangot módosított / hánynál sikertelen, illetve miért maradt ki az egész.
async function applyRoleMentionLock({ guild, roleIds, mode, delayMs = EDIT_DELAY_MS, sleep = defaultSleep }) {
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
    : 'Csapatkereső: a rangokat csak a /csapattárs hirdetése pingeli.';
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
    await sleep(delayMs);
  }
  return result;
}

module.exports = {
  applyRoleMentionLock,
  parseLockMode,
};
