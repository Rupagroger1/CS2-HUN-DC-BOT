const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const ROLE_CHANNEL_MAP = new Map([
  ['1113153371721957397', '1112063360679293018'], // Premier
  ['1392158515346280459', '1268164921795809352'], // Versengo
  ['1392158592286855301', '1268165013596672023'], // Szarnyseged
  ['1392158697333194833', '1268262074597773372'], // Faceit
]);

const MESSAGE_DELETE_MS = 10000;
const NOTICE_DELETE_MS = 10000;
const ALERT_EMOJI = '<:alert1:1459858014873063484>';
const ROLE_PING_COOLDOWN_MS = 30 * 60 * 1000;
const ROLE_PING_MUTE_MS = Number.isFinite(Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  ? Math.max(60_000, Number.parseInt(process.env.ROLE_PING_MUTE_MS ?? '3600000', 10))
  : 60 * 60 * 1000;
const ROLE_PING_WARN_WINDOW_MS = Number.isFinite(Number.parseInt(process.env.ROLE_PING_WARN_WINDOW_MS ?? `${ROLE_PING_COOLDOWN_MS}`, 10))
  ? Math.max(60_000, Number.parseInt(process.env.ROLE_PING_WARN_WINDOW_MS ?? `${ROLE_PING_COOLDOWN_MS}`, 10))
  : ROLE_PING_COOLDOWN_MS;
const WRONG_SEARCH_TIMEOUT_THRESHOLD = 3;

const rolePingCooldown = new Map(); // `${guildId}:${roleId}:${userId}` -> timestamp
const wrongSearchViolations = new Map(); // `${guildId}:${userId}` -> number[]

function scheduleDelete(messageLike, delayMs, logReason = null) {
  if (!messageLike) {
    return;
  }

  setTimeout(() => {
    // A naplóban a törölt üzenet mellett a törlés oka is látszik.
    if (logReason) messageLike.client?.logManager?.noteBotDeletion?.(messageLike.id, logReason);
    messageLike.delete().catch(() => {});
  }, delayMs);
}

function getRolePingRemainingMs(guildId, roleId, userId) {
  const key = `${guildId}:${roleId}:${userId}`;
  const last = rolePingCooldown.get(key) ?? 0;
  const diff = Date.now() - last;
  if (diff >= ROLE_PING_COOLDOWN_MS) {
    return 0;
  }
  return ROLE_PING_COOLDOWN_MS - diff;
}

function formatRemainingMs(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}p ${seconds}mp`;
}

function markRolePing(guildId, roleIds, userId) {
  const now = Date.now();
  for (const roleId of roleIds) {
    rolePingCooldown.set(`${guildId}:${roleId}:${userId}`, now);
  }
}

function recordWrongSearchViolation(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  const existing = wrongSearchViolations.get(key) ?? [];
  const recent = existing.filter((timestamp) => now - timestamp < ROLE_PING_WARN_WINDOW_MS);
  recent.push(now);
  wrongSearchViolations.set(key, recent);
  return recent.length;
}

function clearWrongSearchViolations(guildId, userId) {
  wrongSearchViolations.delete(`${guildId}:${userId}`);
}

function buildRedirectMessage(authorId, targetChannelIds) {
  const channelMentions = targetChannelIds.map((id) => `<#${id}>`).join(', ');
  if (targetChannelIds.length === 1) {
    return `**<@${authorId}>, használd a megfelelő csatornát a csapattárs keresésre: ${channelMentions}.**`;
  }

  return `**<@${authorId}>, több keresési módot jelöltél. Kérlek válassz egyet, és a megfelelő csatornába írj: ${channelMentions}.**`;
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
  const embed = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle('1 órás timeout a csapattárs-kereső spam miatt')
    .setDescription([
      `A(z) **${guildName}** szerveren ideiglenesen némítva lettél.`,
      '',
      `**Indok:** ${reason}`,
    ].join('\n'))
    .addFields(
      { name: 'Időtartam', value: '1 óra', inline: true },
      { name: 'Szabályszegések', value: `${offenseCount} / ${WRONG_SEARCH_TIMEOUT_THRESHOLD}`, inline: true },
      { name: 'Helyes használat', value: 'A megfelelő csapattárs-kereső csatornában írj, és ne spameld a rangokat.', inline: false },
    );

  try {
    await member.send({ embeds: [embed] });
    return true;
  } catch {
    return false;
  }
}

async function applyRolePingTimeout(member, offenseCount, reason) {
  if (!member?.guild || !member?.user) {
    return { applied: false, dmSent: false, alreadyMuted: false };
  }

  const botMember = member.guild.members.me ?? await member.guild.members.fetch(member.guild.client.user.id).catch(() => null);
  if (!botMember?.permissions?.has?.(PermissionFlagsBits.ModerateMembers)) {
    return { applied: false, dmSent: false, alreadyMuted: false };
  }

  const now = Date.now();
  const alreadyMuted = Number.isFinite(member.communicationDisabledUntilTimestamp)
    && member.communicationDisabledUntilTimestamp > now;
  const dmSent = await sendTimeoutDm(member, reason, offenseCount);
  if (alreadyMuted) {
    return { applied: false, dmSent, alreadyMuted: true };
  }

  try {
    await member.timeout(ROLE_PING_MUTE_MS, 'Túl gyors csapattárs-kereső spam.');
    return { applied: true, dmSent, alreadyMuted: false };
  } catch {
    return { applied: false, dmSent, alreadyMuted: false };
  }
}

async function handleTimeoutEscalation(message, reason) {
  const offenseCount = recordWrongSearchViolation(message.guild.id, message.author.id);
  if (offenseCount < WRONG_SEARCH_TIMEOUT_THRESHOLD) {
    return { offenseCount, timedOut: false, dmSent: false, alreadyMuted: false };
  }

  const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
  const result = await applyRolePingTimeout(member, offenseCount, reason);
  clearWrongSearchViolations(message.guild.id, message.author.id);
  return {
    offenseCount,
    timedOut: result.applied,
    dmSent: result.dmSent,
    alreadyMuted: result.alreadyMuted,
  };
}

function buildWarningSuffix(offenseCount) {
  const remaining = Math.max(0, WRONG_SEARCH_TIMEOUT_THRESHOLD - offenseCount);
  if (remaining <= 0) {
    return 'A következő lépés már timeout.';
  }
  if (remaining === 1) {
    return 'Még 1 ilyen szabályszegés, és 1 órás timeout jár.';
  }
  return `Még ${remaining} szabályszegés után 1 órás timeout jár.`;
}

async function handleTeammateSearchMessage(message) {
  try {
    if (!message?.guild || message.author?.bot) {
      return false;
    }

    const wrongTargets = new Set();
    const mentionedRoles = message.mentions?.roles?.filter((role) => ROLE_CHANNEL_MAP.has(role.id));
    if (mentionedRoles && mentionedRoles.size > 0) {
      const roleIds = [...mentionedRoles.keys()];
      const blocked = roleIds
        .map((roleId) => ({ roleId, remaining: getRolePingRemainingMs(message.guild.id, roleId, message.author.id) }))
        .filter((entry) => entry.remaining > 0);

      if (blocked.length > 0) {
        scheduleDelete(message, MESSAGE_DELETE_MS, 'csapattárs-kereső: túl gyakori rang-ping');

        const maxRemaining = Math.max(...blocked.map((entry) => entry.remaining));
        const waitText = formatRemainingMs(maxRemaining);
        const escalation = await handleTimeoutEscalation(
          message,
          'Többször, túl gyorsan pingelted a csapattárs-kereső rangokat.',
        );

        if (escalation.timedOut || escalation.alreadyMuted) {
          await sendTemporaryNotice(message.channel, {
            content: `${ALERT_EMOJI} **<@${message.author.id}>, a 3. szabályszegés után 1 órás timeoutot kaptál a csapattárs-kereső spam miatt.${escalation.dmSent ? ' Részletek privát üzenetben.' : ''}**`,
            allowedMentions: { users: [message.author.id], roles: [] },
          });
          return true;
        }

        await sendTemporaryNotice(message.channel, {
          content: `${ALERT_EMOJI} **<@${message.author.id}>, várj még ${waitText} mielőtt újra megpingelnéd ezt a rangot. ${buildWarningSuffix(escalation.offenseCount)}**`,
          allowedMentions: { users: [message.author.id], roles: [] },
        });
        return true;
      }

      markRolePing(message.guild.id, roleIds, message.author.id);
      for (const role of mentionedRoles.values()) {
        const targetChannelId = ROLE_CHANNEL_MAP.get(role.id);
        if (targetChannelId && message.channel.id !== targetChannelId) {
          wrongTargets.add(targetChannelId);
        }
      }
    }

    if (wrongTargets.size === 0) {
      return false;
    }

    scheduleDelete(message, MESSAGE_DELETE_MS, 'csapattárs-kereső: rossz csatorna');

    const escalation = await handleTimeoutEscalation(
      message,
      'Többször rossz csatornában használtad a csapattárs-kereső rangokat.',
    );

    if (escalation.timedOut || escalation.alreadyMuted) {
      await sendTemporaryNotice(message.channel, {
        content: `${ALERT_EMOJI} **<@${message.author.id}>, a 3. rossz csapattárs-kereső üzenet után 1 órás timeoutot kaptál.${escalation.dmSent ? ' Részletek privát üzenetben.' : ''}**`,
        allowedMentions: { users: [message.author.id], roles: [] },
      });
      return true;
    }

    const replyContent = buildRedirectMessage(message.author.id, [...wrongTargets]);
    await sendTemporaryNotice(message.channel, {
      content: `${ALERT_EMOJI} ${replyContent} ${buildWarningSuffix(escalation.offenseCount)}`,
      allowedMentions: { users: [message.author.id], roles: [] },
    });

    return true;
  } catch (error) {
    console.warn(`Teammate search redirect failed: ${error.message}`);
    return false;
  }
}

module.exports = {
  handleTeammateSearchMessage,
};
