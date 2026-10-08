// A csapatkereső rangjainak (játékmód- és rang-szerepkörök) kézi pingelését figyeli.
//
// Szabályok (a számlálókat és a várakozásokat a rolePingLedger tartja nyilván, ugyanazt használja a bot hirdetése is):
//   - A rangot a játékmódja csatornájában lehet pingelni (a csatornákat a csapatkereső beállításából vesszük).
//   - Ugyanazt a rangot egy tag 30 percenként pingelheti; bárki 5 percenként (a bot hirdetésével közösen).
//   - Egy üzenetben legfeljebb 3 csapatkereső rangot lehet pingelni.
//   - A szabályszegő üzenet törlődik és figyelmeztetés jön; 3 szabályszegés az ablakon belül: timeout.
//   - A moderátorokra (admin szintek) a szabályok nem vonatkoznak.
// A rangok szándékosan mindenkinek pingelhetők, ezért a szabályszegő ping értesítése a törlés előtt kimegy: a szűrő
// visszatartó erő (törlés, figyelmeztetés, ismétlésnél timeout), az első ping értesítését nem hívhatja vissza.
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { rolePingLedger } = require('./rolePingLedger');
const { fallbackRoleRouting } = require('./lfgRouting');
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('./commandAccess');
const { span, timeoutNotice, toCardPayload, toPlainPayload, violationNotice } = require('./teammateSearchNotices');

const MESSAGE_DELETE_MS = 10000;
const NOTICE_DELETE_MS = 20000;
const STRIKE_THRESHOLD = 3;
const MAX_ROLES_PER_MESSAGE = 3;
const ROLE_PING_MUTE_MS = Number.isFinite(Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  ? Math.max(60_000, Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  : 60 * 60 * 1000;

// A kártyák szövegeihez: a szűrő küszöbei.
const NOTICE_CONFIG = Object.freeze({ threshold: STRIKE_THRESHOLD, maxRoles: MAX_ROLES_PER_MESSAGE, muteMs: ROLE_PING_MUTE_MS });

const DELETE_REASONS = {
  wrong_channel: 'csapatkereső: rossz csatorna',
  too_many: 'csapatkereső: túl sok rang egy üzenetben',
  personal: 'csapatkereső: túl gyakori rang-ping',
  shared: 'csapatkereső: a rangot épp most pingelték',
};

const TIMEOUT_REASONS = {
  wrong_channel: 'a csapatkereső rangjait ismételten nem a megfelelő csatornában pingelted.',
  too_many: 'a csapatkereső rangjait ismételten a megengedettnél gyakrabban pingelted.',
  personal: 'a csapatkereső rangjait ismételten a megengedettnél gyakrabban pingelted.',
  shared: 'a csapatkereső rangjait ismételten a megengedettnél gyakrabban pingelted.',
};

function scheduleDelete(messageLike, delayMs, logReason = null) {
  if (!messageLike) {
    return;
  }

  setTimeout(() => {
    // A naplóban a törölt üzenet mellett a törlés oka is látszik.
    if (logReason) messageLike.client?.logManager?.noteBotDeletion?.(messageLike.id, logReason);
    messageLike.delete().catch(() => {});
  }, delayMs).unref?.();
}

let warnedFallbackRouting = false;

// A csapatkereső adja meg, mely rangok mely csatornában pingelhetők. Ha ez nem érhető el (pl. régebbi verzió fut mellette),
// a szűrő nem áll le csendben: a beégetett játékmód-rangokkal és az alapértelmezett csatornákkal tovább véd.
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

function isInRightChannel(message, target) {
  return target.channelIds.has(message.channelId) || target.channelIds.has(message.channel?.parentId);
}

// Eldönti, hogy a pingelés szabályos-e. Null: szabályos; különben a szabályszegés leírása.
function judge(message, targets, ledger) {
  const userId = message.author.id;

  const wrong = targets.filter((target) => !isInRightChannel(message, target));
  if (wrong.length > 0) {
    return {
      kind: 'wrong_channel',
      soft: false,
      roleIds: wrong.map((target) => target.roleId),
      channelIds: [...new Set(wrong.flatMap((target) => [...target.channelIds]))],
    };
  }

  if (targets.length > MAX_ROLES_PER_MESSAGE) {
    return { kind: 'too_many', soft: false, roleIds: targets.map((target) => target.roleId) };
  }

  const personalBlocked = targets
    .map((target) => ({ roleId: target.roleId, remaining: ledger.userCooldownRemaining(target.roleId, userId) }))
    .filter((entry) => entry.remaining > 0);
  if (personalBlocked.length > 0) {
    return {
      kind: 'personal',
      soft: false,
      roleIds: personalBlocked.map((entry) => entry.roleId),
      remainingMs: Math.max(...personalBlocked.map((entry) => entry.remaining)),
    };
  }

  // Más pingelte épp a rangot: ez az első esetben még nem a tag hibája, ezért nem számít bele a timeoutba.
  const sharedBlocked = targets
    .map((target) => ({ roleId: target.roleId, remaining: ledger.roleCooldownRemaining(target.roleId) }))
    .filter((entry) => entry.remaining > 0);
  if (sharedBlocked.length > 0) {
    return {
      kind: 'shared',
      soft: true,
      roleIds: sharedBlocked.map((entry) => entry.roleId),
      remainingMs: Math.max(...sharedBlocked.map((entry) => entry.remaining)),
    };
  }

  return null;
}

// Ideiglenes figyelmeztetés a csatornában: kártya, és ha a Discord elutasítja, ugyanaz sima szövegként.
async function sendTemporaryNotice(channel, notice, authorId) {
  const reply = await channel.send(toCardPayload(notice, authorId))
    .catch(() => channel.send(toPlainPayload(notice, authorId)).catch(() => null));
  if (reply) {
    scheduleDelete(reply, NOTICE_DELETE_MS);
  }
  return reply;
}

async function sendTimeoutDm(member, reason, offenseCount) {
  if (!member?.user) {
    return false;
  }

  const guildName = member.guild?.name ?? 'a szerveren';
  const duration = span(ROLE_PING_MUTE_MS);
  const title = `${duration.adjective[0].toUpperCase()}${duration.adjective.slice(1)} timeout a csapatkereső szabályainak megszegése miatt`;
  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle(title)
    .setDescription([
      `A(z) **${guildName}** szerveren ideiglenesen némítva lettél.`,
      '',
      `**Indok:** ${reason}`,
    ].join('\n'))
    .addFields(
      { name: 'Időtartam', value: duration.noun, inline: true },
      { name: 'Szabályszegések', value: `${offenseCount} / ${STRIKE_THRESHOLD}`, inline: true },
      { name: 'Helyes eljárás', value: 'A rangot a játékmódja csatornájában pingeld, vagy használd a `/csapattárs keresés` parancsot (bárhonnan működik). A szabályok ismételt megszegése további intézkedést vonhat maga után.', inline: false },
    );

  try {
    await member.send({ embeds: [embed] });
    return true;
  } catch {
    return false;
  }
}

// Némítás. A privát üzenet csak sikeres némítás után megy ki, hogy sose állítson valótlant.
async function applyTimeout(member, guild, offenseCount, reason, now) {
  const none = { applied: false, alreadyMuted: false, dmSent: false };
  if (!member?.user) {
    return none;
  }

  const botMember = guild.members.me ?? await guild.members.fetch(guild.client.user.id).catch(() => null);
  if (!botMember?.permissions?.has?.(PermissionFlagsBits.ModerateMembers)) {
    console.warn('Csapatkereső szűrő: a bot nem némíthat (hiányzik a Tagok moderálása jog).');
    return none;
  }

  if (Number.isFinite(member.communicationDisabledUntilTimestamp) && member.communicationDisabledUntilTimestamp > now) {
    return { ...none, alreadyMuted: true };
  }

  if (member.moderatable === false) {
    console.warn(`Csapatkereső szűrő: ${member.user.username} nem némítható (a bot rangja nem elég magas).`);
    return none;
  }

  try {
    await member.timeout(ROLE_PING_MUTE_MS, 'A csapatkereső rangjainak ismételt szabálytalan pingelése.');
  } catch (error) {
    console.warn(`Csapatkereső szűrő: a némítás sikertelen: ${error.message}`);
    return none;
  }

  return { applied: true, alreadyMuted: false, dmSent: await sendTimeoutDm(member, reason, offenseCount) };
}

async function enforce(message, member, verdict, ledger) {
  const authorId = message.author.id;
  scheduleDelete(message, MESSAGE_DELETE_MS, DELETE_REASONS[verdict.kind]);

  const strike = ledger.recordStrike(authorId, { soft: verdict.soft });
  let timeout = null;
  if (!strike.soft && strike.count >= STRIKE_THRESHOLD) {
    timeout = await applyTimeout(member, message.guild, strike.count, TIMEOUT_REASONS[verdict.kind], ledger.now());
    // A számláló csak akkor nullázódik, ha a tag tényleg némítva van; sikertelen némításnál marad, hogy a következő
    // szabályszegésnél újra próbálkozzon.
    if (timeout.applied || timeout.alreadyMuted) ledger.clearStrikes(authorId);
  }

  const notice = timeout?.applied
    ? timeoutNotice({ authorId, dmSent: timeout.dmSent, config: NOTICE_CONFIG })
    : violationNotice({ authorId, verdict, strike, now: ledger.now(), config: NOTICE_CONFIG });
  await sendTemporaryNotice(message.channel, notice, authorId);
  return true;
}

async function handleTeammateSearchMessage(message, { ledger = rolePingLedger } = {}) {
  try {
    if (!message?.guild || message.author?.bot) {
      return false;
    }

    // A legtöbb üzenetben nincs rang-említés: ezek a gyors kilépés után nem terhelik a szűrőt.
    const pinged = message.mentions?.roles;
    if (!pinged || pinged.size === 0) {
      return false;
    }

    const routing = await resolveRouting(message);
    const targets = [...pinged.keys()].map((roleId) => routing.get(roleId)).filter(Boolean);
    if (targets.length === 0) {
      return false;
    }

    await ledger.ensureLoaded();
    const roleIds = targets.map((target) => target.roleId);
    const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);

    // A moderátorokat nem korlátozzuk, de a pingjük számít: a következő tagnak a közös várakozás érvényes.
    if (isStaff(member)) {
      ledger.markPinged(roleIds);
      return false;
    }

    const verdict = judge(message, targets, ledger);
    if (!verdict) {
      // Csak a szabályos ping indítja a várakozást; a rossz csatornába írt ping nem égeti el a jó csatornában
      // utána következőt.
      ledger.markPinged(roleIds, message.author.id);
      return false;
    }

    return await enforce(message, member, verdict, ledger);
  } catch (error) {
    console.warn(`Teammate search redirect failed: ${error.message}`);
    return false;
  }
}

module.exports = {
  handleTeammateSearchMessage,
  isStaff,
  judge,
};
