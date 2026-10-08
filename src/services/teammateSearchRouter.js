// A csapatkereső rangjainak (játékmódok és rangsávok szerepkörei) kézi pingelését figyeli.
//
// A rangok nem említhetők (lfgRoleLock.js): kézzel nem pingelhetők, csak a `/csapattárs` hirdetése pingeli őket.
// Aki mégis megpróbálja (a rangot szövegként begépeli, vagy – ha a zár ki van kapcsolva – ténylegesen megpingeli):
//   - az üzenete azonnal törlődik;
//   - privátban emlékeztetőt kap a `/csapattárs` parancsról (zárt DM esetén rövid ideig a csatornában);
//   - büntetés nincs: se szabályszegés-számláló, se timeout.
// Az üzenet minden esetben törlődik, az emlékeztető viszont felhasználónként percenként egyszer megy ki (nincs DM-áradat).
// A moderátorokra (admin szintek) nem vonatkozik.
const { fallbackRoleRouting } = require('./lfgRouting');
const { MODES } = require('./lfgModes');
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('./commandAccess');
const { reminderNotice, toCardPayload, toPlainPayload } = require('./teammateSearchNotices');

const NOTICE_DELETE_MS = 20000;
const REMINDER_COOLDOWN_MS = 60 * 1000;
const MATCHER_CACHE_MS = 60 * 1000;
const MIN_ROLE_NAME_LENGTH = 3;
const DELETE_REASON = 'csapatkereső: rang- vagy játékmód-ping (csak a /csapattárs paranccsal)';
const RAW_ROLE_MENTION = /<@&(\d+)>/g;

// Felhasználónként percenként egy emlékeztető (a törlés minden üzenetnél megtörténik).
class ReminderLimiter {
  constructor({ now = Date.now, cooldownMs = REMINDER_COOLDOWN_MS } = {}) {
    this.now = now;
    this.cooldownMs = cooldownMs;
    this.last = new Map(); // tagazonosító -> az utolsó emlékeztető ideje
  }

  // Igaz, ha most kell emlékeztetőt küldeni (és rögzíti).
  take(userId) {
    const now = this.now();
    if (this.last.size > 500) {
      for (const [id, at] of this.last) if (now - at >= this.cooldownMs) this.last.delete(id);
    }
    if (now - (this.last.get(userId) ?? 0) < this.cooldownMs) return false;
    this.last.set(userId, now);
    return true;
  }
}

const reminderLimiter = new ReminderLimiter();

// Ékezet- és kisbetű-független összevetéshez: „@szarnysegéd” ugyanaz, mint „@Szárnysegéd”.
function fold(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A védett rangok felismerése egy üzenetben: a nyers említés (<@&id>), a ténylegesen megpingelt rang és a szövegként
// begépelt „@Név” (a zárolt rangok nem jelennek meg a tagoknak az említés-választóban, ezért a tagok általában ezt írják).
function buildMatcher(guild, routing) {
  const ids = new Set(routing.keys());
  const byName = new Map();
  for (const id of ids) {
    const name = guild.roles?.cache?.get(id)?.name;
    if (name && name.length >= MIN_ROLE_NAME_LENGTH) byName.set(fold(name), id);
  }
  // A hosszabb név előbb, hogy a „Level 10” ne „Level 1”-ként találjon.
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const pattern = names.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_<])@(${names.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
    : null;
  return { ids, byName, pattern };
}

const matcherCache = new Map(); // szerverazonosító -> { at, size, matcher }

function matcherFor(guild, routing) {
  const cached = matcherCache.get(guild.id);
  const now = Date.now();
  if (cached && now - cached.at < MATCHER_CACHE_MS && cached.size === routing.size) return cached.matcher;
  const matcher = buildMatcher(guild, routing);
  matcherCache.set(guild.id, { at: now, size: routing.size, matcher });
  return matcher;
}

function findRoleIds(message, matcher) {
  const found = new Set();
  for (const id of message.mentions?.roles?.keys?.() ?? []) {
    if (matcher.ids.has(id)) found.add(id);
  }
  const content = message.content ?? '';
  for (const match of content.matchAll(RAW_ROLE_MENTION)) {
    if (matcher.ids.has(match[1])) found.add(match[1]);
  }
  if (matcher.pattern) {
    for (const match of fold(content).matchAll(matcher.pattern)) {
      const id = matcher.byName.get(match[1]);
      if (id) found.add(id);
    }
  }
  return [...found];
}

// A szabályszegő üzenet azonnal törlődik: ha a rang még említhető, az értesítés a törlés előtt úgyis kimegy, a késleltetés
// csak a csatornát szemetelné.
async function removeMessage(message, logReason) {
  // A naplóban a törölt üzenet mellett a törlés oka is látszik.
  message.client?.logManager?.noteBotDeletion?.(message.id, logReason);
  await message.delete().catch(() => {});
}

function scheduleDelete(messageLike, delayMs) {
  if (!messageLike) {
    return;
  }

  setTimeout(() => {
    messageLike.delete().catch(() => {});
  }, delayMs).unref?.();
}

let warnedFallbackRouting = false;

// A csapatkereső adja meg, mely szerepkörök tartoznak hozzá. Ha ez nem érhető el (pl. régebbi verzió fut mellette), a szűrő
// nem áll le csendben: a beégetett játékmód-rangokkal tovább véd.
async function resolveRouting(message) {
  const manager = message.client?.lfgManager;
  if (typeof manager?.roleRouting === 'function') {
    try {
      return await manager.roleRouting(message.guild);
    } catch (error) {
      console.warn(`Csapatkereső szűrő: a rang-útvonal lekérdezése sikertelen: ${error.message}`);
    }
  } else if (!warnedFallbackRouting) {
    warnedFallbackRouting = true;
    console.warn('Csapatkereső szűrő: a csapatkereső nem ad rang-útvonalat (régebbi verzió?), tartalék rangokkal védek.');
  }
  return fallbackRoleRouting();
}

function isStaff(member) {
  return Boolean(member) && resolveMemberStaffLevel(member) >= STAFF_LEVELS.PROBAIDOS_ADMIN;
}

// Tartalék: rövid ideig látszó kártya a csatornában (ha a Discord elutasítja a kártyát, ugyanaz sima szövegként).
async function sendTemporaryNotice(channel, notice, authorId) {
  const reply = await channel.send(toCardPayload(notice, authorId))
    .catch(() => channel.send(toPlainPayload(notice, authorId)).catch(() => null));
  if (reply) {
    scheduleDelete(reply, NOTICE_DELETE_MS);
  }
  return reply;
}

// Privát üzenet a tagnak. Igaz, ha kiment; zárt DM-nél (50007) hamis, mert ott a sima szöveg sem menne ki.
async function sendPrivateNotice(user, notice) {
  if (typeof user?.send !== 'function') {
    return false;
  }
  try {
    await user.send(toCardPayload(notice, user.id));
    return true;
  } catch (error) {
    if (error?.code === 50007) {
      return false;
    }
  }
  try {
    await user.send(toPlainPayload(notice, user.id));
    return true;
  } catch {
    return false;
  }
}

// Az emlékeztető először privátban megy; ha nem sikerül, a csatornában jelenik meg rövid ideig.
async function deliver(message, quote, makeNotice) {
  const guild = message.guild;
  const ctx = {
    guildId: guild.id,
    guildName: guild.name,
    channelId: message.channelId,
    quote,
    roleName: (id) => guild.roles?.cache?.get(id)?.name,
    channelName: (id) => guild.channels?.cache?.get(id)?.name,
  };
  if (await sendPrivateNotice(message.author, makeNotice('dm', ctx))) {
    return 'dm';
  }
  await sendTemporaryNotice(message.channel, makeNotice('channel', ctx), message.author.id);
  return 'channel';
}

async function enforce(message, routing, roleIds, limiter) {
  const authorId = message.author.id;
  const quote = message.cleanContent ?? message.content ?? '';
  await removeMessage(message, DELETE_REASON);
  if (!limiter.take(authorId)) {
    return true;
  }

  const modeLabels = [...new Set(roleIds.flatMap((id) => [...(routing.get(id)?.modeKeys ?? [])]))]
    .map((key) => MODES[key]?.label)
    .filter(Boolean);
  await deliver(message, quote, (delivery, ctx) => reminderNotice({ authorId, roleIds, modeLabels, delivery, ctx }));
  return true;
}

async function handleTeammateSearchMessage(message, { limiter = reminderLimiter } = {}) {
  try {
    if (!message?.guild || message.author?.bot) {
      return false;
    }

    // A legtöbb üzenetben nincs rang-említés (<@&id> vagy @Név): ezek a gyors kilépés után nem terhelik a szűrőt.
    if (!(message.content ?? '').includes('@') && !(message.mentions?.roles?.size > 0)) {
      return false;
    }

    const routing = await resolveRouting(message);
    const roleIds = findRoleIds(message, matcherFor(message.guild, routing));
    if (roleIds.length === 0) {
      return false;
    }

    const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
    if (isStaff(member)) {
      return false;
    }

    return await enforce(message, routing, roleIds, limiter);
  } catch (error) {
    console.warn(`Csapatkereső szűrő: a feldolgozás sikertelen: ${error.message}`);
    return false;
  }
}

module.exports = {
  ReminderLimiter,
  buildMatcher,
  findRoleIds,
  handleTeammateSearchMessage,
  isStaff,
};
