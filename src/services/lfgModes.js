// A csapatkereső közös adatai és segédfüggvényei (módok, állapotok, névsor-számítás): a működés (lfgManager) és a
// megjelenés (lfgCard) is ebből dolgozik.
const PREFIX = 'lfg2:';
// A legelső (régi) csapatkereső gombjainak azonosító-előtagja.
const LEGACY_PREFIX = 'lfg:';

const STATUS = Object.freeze({
  OPEN: 'open',
  FULL: 'full',
  CLOSED: 'closed',
  EXPIRED: 'expired',
  REPLACED: 'replaced',
});

const CLOSE_REASONS = {
  owner: 'A kereső lezárta a keresést.',
  staff: 'Adminisztrátor lezárta a keresést.',
  expired: 'A keresés lejárt.',
  replaced: 'A kereső új keresést indított.',
  owner_left: 'A kereső elhagyta a szervert.',
  message_deleted: 'A hirdetés törlődött.',
  joined_other: 'A kereső csatlakozott egy másik kereséshez.',
};

const MODES = {
  premier: {
    label: 'Premier',
    emoji: '<:Premier:1470112246456652088>',
    channelId: '1112063360679293018',
    teamSize: 5,
    color: 0xd4a72c,
  },
  versengo: {
    label: 'Versengő',
    emoji: '<:CS2:1444731345006755860>',
    channelId: '1268164921795809352',
    teamSize: 5,
    color: 0x4f8ef7,
  },
  szarnyseged: {
    label: 'Szárnysegéd',
    emoji: '<:wingman:1470119816105824352>',
    channelId: '1268165013596672023',
    teamSize: 2,
    color: 0xa06cd5,
  },
  // A CS2 Rush (2026. szeptember): 3v3, tornyok elfoglalása. Saját rangja nincs (a tulajdonos döntése, 2026-11-29: rang nélkül),
  // ezért az űrlapon nincs rangválasztás, és a keresés a @Rush rangot pingeli. A csatornát és a módrangot az
  // `/admin rush-beallitas` hozza létre, és az app_state `lfg_config:<szerver>` kulcsára menti (channels.rush, modeRoles.rush).
  // A magyar neve Roham (a tulajdonos átnevezte, 2026-11-30), és a Szárnysegéd után áll (a parancs választói, a hirdetés
  // feliratkozós menüje és a weboldal is ebben a sorrendben mutatja a módokat).
  rush: {
    label: 'Roham',
    emoji: '🏰',
    channelId: null,
    teamSize: 3,
    color: 0xe5484d,
    ranked: false,
  },
  faceit: {
    label: 'Faceit',
    emoji: '<:faceit:1470112700163035300>',
    channelId: '1268262074597773372',
    teamSize: 5,
    color: 0xff5500,
  },
};

// Van-e a módnak rangja (rangválasztás az űrlapon, rang a hirdetésen és a lobbi-képen).
function isRanked(modeKey) {
  return MODES[modeKey]?.ranked !== false;
}

const STATUS_COLORS = {
  [STATUS.FULL]: 0x22c55e,
  [STATUS.CLOSED]: 0x64748b,
  [STATUS.EXPIRED]: 0x64748b,
  [STATUS.REPLACED]: 0x64748b,
};

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function joinerCount(post) {
  return post.members.filter((member) => member.id !== post.ownerId).length;
}

function stillNeeded(post) {
  return Math.max(0, post.wanted - joinerCount(post));
}

function isActive(post) {
  return post.status === STATUS.OPEN || post.status === STATUS.FULL;
}

function memberRankText(member) {
  if (!member?.rankLabel) return 'nincs megadott rang';
  return `${member.rankEmoji ? `${member.rankEmoji} ` : ''}${member.rankLabel}`;
}

// Hány hely van már betöltve (a keresővel lévő haverokkal együtt).
function filledSeats(post) {
  return Math.max(0, Math.min(post.teamSize, post.teamSize - post.wanted + joinerCount(post)));
}

function slotSquares(post) {
  const filled = filledSeats(post);
  return `${'🟩'.repeat(filled)}${'⬛'.repeat(post.teamSize - filled)}`;
}

function slotBar(post) {
  return `${slotSquares(post)}  **${filledSeats(post)}/${post.teamSize}**`;
}

function roomUrlFor(post) {
  return post.roomChannelId && !post.roomDeletedAt
    ? `https://discord.com/channels/${post.guildId}/${post.roomChannelId}`
    : null;
}

function messageUrlFor(post) {
  return post.messageId ? `https://discord.com/channels/${post.guildId}/${post.channelId}/${post.messageId}` : null;
}

// „Mikor” szöveg: időponthoz kötött keresésnél pontos idő és visszaszámlálás, különben a választott felirat.
function whenText(post) {
  const startsAt = post.meta?.startsAt;
  if (startsAt && post.meta?.whenKind === 'at') {
    const seconds = Math.floor(startsAt / 1000);
    return `<t:${seconds}:t> · <t:${seconds}:R>`;
  }
  return post.whenLabel ?? 'Megbeszéljük';
}

// A nyitott keresés lejárata: amíg a kereső hangcsatornában ül, a keresés nem jár le (lásd lfgManager: voiceHold), különben
// visszaszámlálás. `self`: a keresőnek szóló (tegező) változat.
function expiryText(post, { self = false } = {}) {
  if (post.meta?.voiceHold) return self ? 'amíg hangcsatornában vagy, nem jár le' : 'amíg a kereső hangcsatornában van, nem jár le';
  return `lejár <t:${Math.floor(post.expiresAt / 1000)}:R>`;
}

// A keresett rang szövege (a tartomány két végének emojijával), vagy null, ha nincs rang szerinti szűrés.
function rangeText(post) {
  const range = post.meta?.range;
  if (!range) return null;
  const everything = range.isEverything || range.scope === 'any';
  const emojis = everything ? [] : [range.firstEmoji, range.lastEmoji].filter(Boolean);
  return `${emojis.length ? `${emojis.join(' ')} ` : ''}${range.label ?? 'Bármilyen rang'}`;
}

module.exports = {
  CLOSE_REASONS,
  isRanked,
  LEGACY_PREFIX,
  MODES,
  PREFIX,
  STATUS,
  STATUS_COLORS,
  clip,
  expiryText,
  filledSeats,
  isActive,
  joinerCount,
  memberRankText,
  messageUrlFor,
  roomUrlFor,
  slotBar,
  slotSquares,
  stillNeeded,
  rangeText,
  whenText,
};
