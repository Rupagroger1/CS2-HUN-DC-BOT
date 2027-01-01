// A kereső csapatszobájában ülők a hirdetésen (a tulajdonos kérése, 2027-01-01): a valódi képük és nevük látszik, és beleszámítanak
// a létszámba akkor is, ha nem nyomták meg a Csatlakozom gombot. Itt csak a hirdetés adatai változnak (post.meta), a mentés és a
// kártya frissítése a hívóé (lfgManager.js).
//
//   meta.mates      – a szobában ülők: [{ id, name, avatar, rankKey, rankLabel, rankEmoji, rankIndex }], érkezési sorrendben
//   meta.friendIds  – akik már a kiíráskor a keresővel ültek: ha jelentkeznek, a saját (foglalt) helyükön maradnak
//   meta.declined   – bent ülnek, de nem számítanak: kiléptek a keresésből, vagy a kereső szerint még kell játékos
//   meta.roomFullAt – mióta teli a csapat a szobában ülőkkel (ennyi után zárul le a keresés, lásd ROOM_FULL_CONFIRM_MS)
const { detectRank } = require('./lfgRanks');
const { STATUS, clip, friendSeats, isFriendJoiner, joinersFull, seatedMates, stillNeeded } = require('./lfgModes');

// A szobában ülőkkel betelt csapat ennyi idő után végleges: aki csak benéz a szobába, ne zárja le a keresést.
const ROOM_FULL_CONFIRM_MS = 2 * 60 * 1000;

// A szobában ülő tagok, akik a csapathoz számítanak: a már ismertek a helyükön maradnak, az újak a végére kerülnek.
function presentMates(post, channel) {
  const members = new Set(post.members.map((member) => member.id));
  const excluded = new Set([...(post.meta.removed ?? []), ...(post.meta.declined ?? [])]);
  const present = new Map();
  for (const member of channel?.members?.values?.() ?? []) {
    if (!member.user?.bot && !members.has(member.id) && !excluded.has(member.id)) present.set(member.id, member);
  }
  const known = (post.meta.mates ?? []).filter((mate) => present.has(mate.id)).map((mate) => present.get(mate.id));
  return [...new Set([...known, ...present.values()])];
}

function matesChanged(post, channel) {
  const before = (post.meta.mates ?? []).map((mate) => mate.id).join();
  return before !== presentMates(post, channel).map((member) => member.id).join();
}

function roomFullDue(post, now = Date.now()) {
  return post.status === STATUS.OPEN && Number(post.meta.roomFullAt) > 0 && now - post.meta.roomFullAt >= ROOM_FULL_CONFIRM_MS;
}

// Minden mentés előtt (lfgManager.js savePost): mióta teli a nyitott keresés.
function noteRoomFull(post, now = Date.now()) {
  if (post.status !== STATUS.OPEN) return;
  if (stillNeeded(post) > 0) delete post.meta.roomFullAt;
  else post.meta.roomFullAt ??= now;
}

// A szobában ülők átvétele a hirdetésbe. `channel`: a kereső csapatszobája, vagy null. Visszaad: igaz, ha változott valami.
function applyMates(post, channel, ladder) {
  const snapshot = () => JSON.stringify([post.meta.mates ?? [], post.meta.declined ?? []]);
  const before = snapshot();
  // Aki kiment a szobából, annak a kizárása is lejár: ha visszajön, újra számít.
  if (post.meta.declined) post.meta.declined = post.meta.declined.filter((id) => channel?.members?.has?.(id));
  const known = new Map((post.meta.mates ?? []).map((mate) => [mate.id, mate]));
  post.meta.mates = presentMates(post, channel).map((member) => {
    const rank = detectRank(member, ladder);
    const old = known.get(member.id);
    return {
      id: member.id,
      name: clip(member.displayName ?? member.user?.username ?? 'Tag', 40),
      avatar: member.user?.displayAvatarURL?.({ size: 128, extension: 'png', forceStatic: true }) ?? null,
      rankKey: rank?.key ?? old?.rankKey ?? null,
      rankLabel: rank?.label ?? old?.rankLabel ?? null,
      rankEmoji: rank?.emoji ?? old?.rankEmoji ?? null,
      rankIndex: rank?.index ?? old?.rankIndex ?? null,
    };
  });
  return snapshot() !== before;
}

// Bent ül, de (amíg ki nem megy) nem számít a csapathoz.
function declineMate(post, userId) {
  post.meta.mates = (post.meta.mates ?? []).filter((mate) => mate.id !== userId);
  post.meta.declined = [...new Set([...(post.meta.declined ?? []), userId])];
}

// A kereső most adta meg, hány játékost keres: a szavánál fogjuk, tehát legalább egy hely szabad marad, akárhányan ülnek bent.
function keepOneSeatOpen(post) {
  while (stillNeeded(post) === 0 && !joinersFull(post) && post.meta.mates?.length) declineMate(post, post.meta.mates.at(-1).id);
}

// Összeállt a csapat: a szobában ülők is a csapat tagjai lesznek (így egymást is megdicsérhetik).
function absorbMates(post, now = Date.now()) {
  let friends = friendSeats(post) - post.members.filter(isFriendJoiner).length;
  for (const mate of seatedMates(post)) {
    post.members.push({ ...mate, joinedAt: now, ...(friends > 0 ? { seat: 'friend' } : {}) });
    friends -= 1;
  }
  for (const key of ['mates', 'friendIds', 'declined', 'roomFullAt']) delete post.meta[key];
}

module.exports = { ROOM_FULL_CONFIRM_MS, absorbMates, applyMates, declineMate, keepOneSeatOpen, matesChanged, noteRoomFull, roomFullDue };
