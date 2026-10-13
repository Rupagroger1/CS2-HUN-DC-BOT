// A csapatkereső rangjainak „ping-zárja”.
//
// A játékmódok (@Premier, @Versengő, @Szárnysegéd, @Faceit) és a rangsávok szerepkörei csak a `/csapattárs` hirdetésével
// pingelhetők. Két üzemmód van, hogy ezt hogyan érjük el:
//   soft (alapállapot)  a rangok pingelhetők (kiválaszthatók az említés-listából), mert a tagoknak meg kell próbálniuk, hogy
//                       megkapják a figyelmeztetést: az AutoMod az ilyen üzenetet küldés előtt blokkolja, és csak a tagnak
//                       mutat rövid tájékoztatást a `/csapattárs` parancsról (lfgAutoMod.js); ami átjut, azt a szűrő törli;
//   lock                a rangok nem említhetők (a tagok az említés-listában sem látják őket): a legerősebb védelem, de
//                       a tagok nem is próbálkoznak, ezért nem kapják meg a figyelmeztetést. A bot Administrator joggal
//                       nem említhető rangot is tud pingelni, ahogy az adminisztrátorok is (Mindenki-említés jog).
//
// Az LFG_ROLE_MENTION_LOCK környezeti változó vezérli:
//   (üres), soft    puha mód (alapállapot): a bot induláskor és 30 percenként pingelhetővé teszi a rangokat + AutoMod-szabály;
//   1, on, lock     zárolva: a bot nem említhetővé teszi a rangokat + AutoMod-szabály;
//   0, off          a bot nem módosít semmit (a szűrő a kézi pingek üzenetét ilyenkor is törli és figyelmeztet);
//   unlock          visszaállítja az említhetőséget, és törli az AutoMod-szabályt.
const { PermissionFlagsBits } = require('discord.js');

// A Discord a szerepkör-szerkesztést szigorúan korlátozza, ezért a módosítások között várunk.
const EDIT_DELAY_MS = 1500;

function parseLockMode(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (['0', 'off', 'false', 'ki', 'no'].includes(value)) return 'off';
  if (['unlock', 'feloldas', 'feloldás'].includes(value)) return 'unlock';
  if (['1', 'on', 'true', 'lock', 'zar', 'zár'].includes(value)) return 'lock';
  return 'soft';
}

// Mit kell a rangok említhetőségével tenni az üzemmódban: 'lock' (nem említhető), 'unlock' (említhető) vagy null (semmit).
function roleEditMode(mode) {
  if (mode === 'lock') return 'lock';
  if (mode === 'soft' || mode === 'unlock') return 'unlock';
  return null;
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
  roleEditMode,
};
