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

const MESSAGE_DELETE_MS = 10000;
const NOTICE_DELETE_MS = 15000;
const ALERT_EMOJI = '<:alert1:1459858014873063484>';
const STRIKE_THRESHOLD = 3;
const MAX_ROLES_PER_MESSAGE = 3;
const MAX_ROLES_LISTED = 3;
const ROLE_PING_MUTE_MS = Number.isFinite(Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  ? Math.max(60_000, Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  : 60 * 60 * 1000;

const DELETE_REASONS = {
  wrong_channel: 'csapattárs-kereső: rossz csatorna',
  too_many: 'csapattárs-kereső: túl sok rang egy üzenetben',
  personal: 'csapattárs-kereső: túl gyakori rang-ping',
  shared: 'csapattárs-kereső: a rangot épp most pingelték',
};

const TIMEOUT_REASONS = {
  wrong_channel: 'Többször rossz csatornában használtad a csapattárs-kereső rangokat.',
  too_many: 'Többször, túl gyorsan pingelted a csapattárs-kereső rangokat.',
  personal: 'Többször, túl gyorsan pingelted a csapattárs-kereső rangokat.',
  shared: 'Többször, túl gyorsan pingelted a csapattárs-kereső rangokat.',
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

function formatRemainingMs(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}p ${seconds}mp`;
}

// A timeout hossza környezeti beállításból jön, ezért a szövegekbe számolva kerül: „1 órás” / „1 óra”, „30 perces” / „30 perc”.
function describeMute(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes % 60 === 0) return { adjective: `${minutes / 60} órás`, noun: `${minutes / 60} óra` };
  return { adjective: `${minutes} perces`, noun: `${minutes} perc` };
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
      console.warn(`Csapattárs-kereső szűrő: a rang-útvonal lekérdezése sikertelen: ${error.message}`);
    }
  } else if (!warnedFallbackRouting) {
    warnedFallbackRouting = true;
    console.warn('Csapattárs-kereső szűrő: a csapatkereső nem ad rang-útvonalat (régebbi verzió?), tartalék rangokkal védek.');
  }
  return fallbackRoleRouting();
}

function isStaff(member) {
  return Boolean(member) && resolveMemberStaffLevel(member) >= STAFF_LEVELS.PROBAIDOS_ADMIN;
}

function isInRightChannel(message, target) {
  return target.channelIds.has(message.channelId) || target.channelIds.has(message.channel?.parentId);
}

function buildWarningSuffix(offenseCount) {
  const remaining = Math.max(0, STRIKE_THRESHOLD - offenseCount);
  if (remaining <= 0) {
    return 'A következő lépés már timeout.';
  }
  if (remaining === 1) {
    return `Még 1 ilyen szabályszegés, és ${describeMute(ROLE_PING_MUTE_MS).adjective} timeout jár.`;
  }
  return `Még ${remaining} szabályszegés után ${describeMute(ROLE_PING_MUTE_MS).adjective} timeout jár.`;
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
    return { kind: 'too_many', soft: false };
  }

  const personal = Math.max(0, ...targets.map((target) => ledger.userCooldownRemaining(target.roleId, userId)));
  if (personal > 0) {
    return { kind: 'personal', soft: false, remainingMs: personal };
  }

  // Más pingelte épp a rangot: ez az első esetben még nem a tag hibája, ezért nem számít bele a timeoutba.
  const shared = Math.max(0, ...targets.map((target) => ledger.roleCooldownRemaining(target.roleId)));
  if (shared > 0) {
    return { kind: 'shared', soft: true, remainingMs: shared };
  }

  return null;
}

function buildNotice(authorId, verdict, suffix) {
  const tail = suffix ? ` ${suffix}` : '';
  switch (verdict.kind) {
    case 'wrong_channel': {
      const listed = verdict.roleIds.slice(0, MAX_ROLES_LISTED).map((id) => `<@&${id}>`).join(' ');
      const rolesText = `${listed}${verdict.roleIds.length > MAX_ROLES_LISTED ? ' …' : ''} ${verdict.roleIds.length > 1 ? 'rangokat' : 'rangot'}`;
      const channels = verdict.channelIds.map((id) => `<#${id}>`).join(', ');
      const where = verdict.channelIds.length === 1
        ? `a ${channels} csatornában pingelheted`
        : `a saját játékmódjuk csatornájában pingelheted (${channels}), egy üzenetben csak egy játékmódét`;
      return `**<@${authorId}>, ${rolesText} ${where}. A \`/csapattárs keresés\` parancs bárhonnan működik.${tail}**`;
    }
    case 'too_many':
      return `**<@${authorId}>, egy üzenetben legfeljebb ${MAX_ROLES_PER_MESSAGE} rangot pingelhetsz.${tail}**`;
    case 'shared':
      return `**<@${authorId}>, ezt a rangot épp most pingelték, ${formatRemainingMs(verdict.remainingMs)} múlva pingelheted újra. Addig is feladhatsz hirdetést a \`/csapattárs keresés\` paranccsal.${tail}**`;
    default:
      return `**<@${authorId}>, várj még ${formatRemainingMs(verdict.remainingMs)} mielőtt újra megpingelnéd ezt a rangot.${tail}**`;
  }
}

async function sendTemporaryNotice(channel, payload) {
  const reply = await channel.send(payload).catch(() => null);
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
  const duration = describeMute(ROLE_PING_MUTE_MS);
  const title = `${duration.adjective[0].toUpperCase()}${duration.adjective.slice(1)} timeout a csapattárs-kereső spam miatt`;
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
      { name: 'Helyes használat', value: 'A rangot a játékmódja csatornájában pingeld, vagy használd a `/csapattárs keresés` parancsot (bárhonnan működik). Ne spameld a rangokat.', inline: false },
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
    console.warn('Csapattárs-kereső szűrő: a bot nem némíthat (hiányzik a Tagok moderálása jog).');
    return none;
  }

  if (Number.isFinite(member.communicationDisabledUntilTimestamp) && member.communicationDisabledUntilTimestamp > now) {
    return { ...none, alreadyMuted: true };
  }

  if (member.moderatable === false) {
    console.warn(`Csapattárs-kereső szűrő: ${member.user.username} nem némítható (a bot rangja nem elég magas).`);
    return none;
  }

  try {
    await member.timeout(ROLE_PING_MUTE_MS, 'Túl gyors csapattárs-kereső spam.');
  } catch (error) {
    console.warn(`Csapattárs-kereső szűrő: a némítás sikertelen: ${error.message}`);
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

  if (timeout?.applied) {
    await sendTemporaryNotice(message.channel, {
      content: `${ALERT_EMOJI} **<@${authorId}>, a ${strike.count}. szabályszegés után ${describeMute(ROLE_PING_MUTE_MS).adjective} timeoutot kaptál a csapattárs-kereső spam miatt.${timeout.dmSent ? ' Részletek privát üzenetben.' : ''}**`,
      allowedMentions: { users: [authorId], roles: [] },
    });
    return true;
  }

  await sendTemporaryNotice(message.channel, {
    content: `${ALERT_EMOJI} ${buildNotice(authorId, verdict, strike.soft ? '' : buildWarningSuffix(strike.count))}`,
    allowedMentions: { users: [authorId], roles: [] },
  });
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
