const {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const {
  ensureMinimumStaffLevel,
  ensureRoleAccess,
  ADMIN_ROLE_IDS,
  STAFF_LEVELS,
  getStaffLevelLabel,
  resolveMemberStaffLevel,
} = require('../services/commandAccess');
const {
  MAX_TIMEOUT_MS,
  MAX_WARN_EXPIRY_DAYS,
  closeActiveCases,
  clearTimeoutCases,
  clearWarnCase,
  createTimeoutCase,
  createWarnCase,
  describeWarnPolicy,
  formatDurationHuman,
  getActionLabel,
  getMemberModerationOverview,
  getWarnPolicyForCount,
  listGuildActiveWarns,
  recordModerationAction,
} = require('../services/moderationService');
const {
  getCombinedRankPosition,
  getMostActiveTextChannel,
  getUserStats,
} = require('../leveling');
const { initDatabase } = require('../database');
const { withTimeout } = require('../services/asyncUtils');
const addXpCommand = require('./addxp');
const resetXpCommand = require('./resetxp');
const creditModCommand = require('./penzmod');
const deleteMessagesCommand = require('./torles');
const suspensionReleaseCommand = require('./felfuggesztes-felold');
const ticketPanelCommand = require('./ticket-panel');
const ticketDeleteCommand = require('./ticket-torles');
const giveawayCreateCommand = require('./nyeremenyjatek-uj');
const giveawayRerollCommand = require('./nyeremenyjatek-ujrasorsol');
const giveawayEntriesCommand = require('./nyeremenyjatek-jelentkezok');
const cs2NewsTestCommand = require('./cs2-frissites-teszt');
const esportsNewsTestCommand = require('./esport-teszt');
const weeklyXpTestCommand = require('./heti-xp-teszt');

const MODERATION_EMBED_COLOR = 0xef4444;
const INFO_EMBED_COLOR = 0x3b82f6;
const SUCCESS_EMBED_COLOR = 0x16a34a;
const MAX_REASON_LENGTH = 500;
const MAX_EVIDENCE_LENGTH = 1000;
const MAX_TIMEOUT_MINUTES = Math.floor(MAX_TIMEOUT_MS / 60000);
const ADMIN_FETCH_TIMEOUT_MS = Number.parseInt(process.env.ADMIN_FETCH_TIMEOUT_MS ?? '12000', 10);
const ADMIN_READ_TIMEOUT_MS = Number.parseInt(process.env.ADMIN_READ_TIMEOUT_MS ?? '20000', 10);
const ADMIN_WARN_SERVER_MEMBER_RESOLVE_LIMIT = Number.parseInt(process.env.ADMIN_WARN_SERVER_MEMBER_RESOLVE_LIMIT ?? '150', 10);
const ADMIN_WARN_SERVER_MEMBER_BATCH_SIZE = Number.parseInt(process.env.ADMIN_WARN_SERVER_MEMBER_BATCH_SIZE ?? '50', 10);
const WARN_SERVER_DETAIL_EMBED_SIZE = 4;
const ADMIN_COMMAND_TIMEOUT_MS = Math.max(
  30000,
  ADMIN_FETCH_TIMEOUT_MS + 15000,
  ADMIN_READ_TIMEOUT_MS + 15000,
);
const HUMAN_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const ADMIN_SUBCOMMAND_LEVELS = Object.freeze({
  warn: STAFF_LEVELS.PROBAIDOS_ADMIN,
  warnok: STAFF_LEVELS.PROBAIDOS_ADMIN,
  'warnok-szerver': STAFF_LEVELS.PROBAIDOS_ADMIN,
  taginfo: STAFF_LEVELS.PROBAIDOS_ADMIN,
  szabalyzat: STAFF_LEVELS.PROBAIDOS_ADMIN,
  torles: STAFF_LEVELS.PROBAIDOS_ADMIN,
  addxp: STAFF_LEVELS.PROBAIDOS_ADMIN,
  resetxp: STAFF_LEVELS.PROBAIDOS_ADMIN,
  kredit: STAFF_LEVELS.ADMIN,
  'felfuggesztes-felold': STAFF_LEVELS.ADMIN,
  'ticket-panel': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'ticket-torles': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek-uj': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek-ujrasorsol': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'nyeremenyjatek-jelentkezok': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'cs2-frissites-teszt': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'esport-teszt': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'heti-xp-teszt': STAFF_LEVELS.PROBAIDOS_ADMIN,
  timeout: STAFF_LEVELS.PROBAIDOS_ADMIN,
  'timeout-felold': STAFF_LEVELS.PROBAIDOS_ADMIN,
  'warn-torles': STAFF_LEVELS.ADMIN,
  kitiltas: STAFF_LEVELS.ADMIN,
  kirugas: STAFF_LEVELS.PROBAIDOS_ADMIN,
});
const DELEGATED_ADMIN_SUBCOMMANDS = new Map([
  ['torles', deleteMessagesCommand],
  ['addxp', addXpCommand],
  ['resetxp', resetXpCommand],
  ['kredit', creditModCommand],
  ['felfuggesztes-felold', suspensionReleaseCommand],
  ['ticket-panel', ticketPanelCommand],
  ['ticket-torles', ticketDeleteCommand],
  ['nyeremenyjatek-uj', giveawayCreateCommand],
  ['nyeremenyjatek-ujrasorsol', giveawayRerollCommand],
  ['nyeremenyjatek-jelentkezok', giveawayEntriesCommand],
  ['cs2-frissites-teszt', cs2NewsTestCommand],
  ['esport-teszt', esportsNewsTestCommand],
  ['heti-xp-teszt', weeklyXpTestCommand],
]);

function truncate(value, maxLength = 120) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    return 'nincs';
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function formatTimestamp(timestampMs, style = 'f') {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'ismeretlen';
  }
  return `<t:${Math.floor(timestampMs / 1000)}:${style}>`;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatTimestampIso(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'ismeretlen';
  }
  return new Date(timestampMs).toISOString().replace('.000Z', 'Z');
}

function formatHumanDateTime(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'ismeretlen';
  }
  return HUMAN_DATE_TIME_FORMATTER.format(new Date(timestampMs));
}

function formatDurationFromSeconds(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(totalSeconds ?? 0)));
  if (safeSeconds === 0) {
    return '0 perc';
  }

  const totalMinutes = Math.floor(safeSeconds / 60);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];

  if (days > 0) {
    parts.push(`${days} nap`);
  }
  if (hours > 0) {
    parts.push(`${hours} óra`);
  }
  if (minutes > 0 || parts.length === 0) {
    parts.push(`${minutes} perc`);
  }

  return parts.join(' ');
}

function sanitizeReason(value, fallback) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    return fallback;
  }
  return normalized.slice(0, MAX_REASON_LENGTH);
}

function sanitizeEvidence(value) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    return null;
  }
  return normalized.slice(0, MAX_EVIDENCE_LENGTH);
}

function getWarnConsequenceLabel(policy) {
  if (!policy || policy.actionType === 'none') {
    return 'nincs automatikus következmény';
  }
  if (policy.actionType === 'ban') {
    return 'végleges kitiltás';
  }
  if (policy.actionType === 'timeout' && policy.durationMs) {
    return `${formatDurationHuman(policy.durationMs)} timeout`;
  }
  return 'ismeretlen';
}

function getNextWarnExpiry(activeWarns = []) {
  return activeWarns
    .map((warnCase) => Number(warnCase?.expiresAt ?? 0))
    .filter((expiresAt) => Number.isFinite(expiresAt) && expiresAt > 0)
    .reduce((earliest, expiresAt) => (earliest === null || expiresAt < earliest ? expiresAt : earliest), null);
}

function groupWarnsByUser(activeWarns = []) {
  const grouped = new Map();
  for (const warnCase of activeWarns) {
    if (!grouped.has(warnCase.userId)) {
      grouped.set(warnCase.userId, []);
    }
    grouped.get(warnCase.userId).push(warnCase);
  }

  return [...grouped.entries()]
    .map(([userId, warns]) => ({
      userId,
      warns: warns.sort((left, right) => left.createdAt - right.createdAt),
      warnCount: warns.length,
      nextExpiryAt: getNextWarnExpiry(warns),
    }))
    .sort((left, right) => {
      if (right.warnCount !== left.warnCount) {
        return right.warnCount - left.warnCount;
      }
      return (left.nextExpiryAt ?? Number.MAX_SAFE_INTEGER) - (right.nextExpiryAt ?? Number.MAX_SAFE_INTEGER);
    });
}

function buildGuildWarnExport(guild, groupedWarns) {
  const lines = [
    `Szerver: ${guild.name}`,
    `Aktív warnok összesen: ${groupedWarns.reduce((sum, entry) => sum + entry.warnCount, 0)}`,
    `Érintett tagok: ${groupedWarns.length}`,
    '',
  ];

  for (const entry of groupedWarns) {
    const member = guild.members.cache.get(entry.userId);
    const displayName = member?.displayName ?? member?.user?.tag ?? entry.userId;
    lines.push(`${displayName} | ${entry.userId} | aktív warnok: ${entry.warnCount}`);

    for (const warnCase of entry.warns) {
      lines.push(
        `  #${warnCase.id} | kiadva: ${formatTimestampIso(warnCase.createdAt)} | lejár: ${formatTimestampIso(warnCase.expiresAt)} | indok: ${warnCase.reason}`,
      );
      if (warnCase.evidence) {
        lines.push(`    bizonyíték: ${warnCase.evidence}`);
      }
    }

    lines.push('');
  }

  return Buffer.from(lines.join('\n'), 'utf8');
}

function getWarnDisplayName(member, userId) {
  return member?.displayName
    ?? member?.user?.globalName
    ?? member?.user?.username
    ?? `Felhasználó ${String(userId).slice(-4)}`;
}

async function resolveWarnMemberMap(guild, groupedWarns) {
  const memberMap = new Map();
  const missingIds = [];

  for (const entry of groupedWarns) {
    const cachedMember = guild.members.cache.get(entry.userId);
    if (cachedMember) {
      memberMap.set(entry.userId, cachedMember);
    } else {
      missingIds.push(entry.userId);
    }
  }

  if (missingIds.length > 0) {
    const limit = Number.isFinite(ADMIN_WARN_SERVER_MEMBER_RESOLVE_LIMIT)
      ? Math.max(0, ADMIN_WARN_SERVER_MEMBER_RESOLVE_LIMIT)
      : 150;
    const batchSize = Number.isFinite(ADMIN_WARN_SERVER_MEMBER_BATCH_SIZE)
      ? Math.max(10, ADMIN_WARN_SERVER_MEMBER_BATCH_SIZE)
      : 50;
    const idsToResolve = limit > 0 ? missingIds.slice(0, limit) : [];

    for (let index = 0; index < idsToResolve.length; index += batchSize) {
      const chunk = idsToResolve.slice(index, index + batchSize);
      const fetchedMembers = await withTimeout(
        () => guild.members.fetch({ user: chunk }).catch(() => null),
        ADMIN_FETCH_TIMEOUT_MS,
        `Warn szerver member batch fetch (${chunk.length})`,
      ).catch(() => null);

      if (fetchedMembers?.forEach) {
        fetchedMembers.forEach((member, userId) => memberMap.set(userId, member));
      }
    }
  }

  return memberMap;
}

function buildWarnServerOverviewEmbed(guild, activeWarns, groupedWarns, memberMap) {
  const topEntry = groupedWarns[0] ?? null;
  const earliestEntry = [...groupedWarns]
    .filter((entry) => Number.isFinite(entry.nextExpiryAt))
    .sort((left, right) => (left.nextExpiryAt ?? Number.MAX_SAFE_INTEGER) - (right.nextExpiryAt ?? Number.MAX_SAFE_INTEGER))[0] ?? null;
  const highRiskCount = groupedWarns.filter((entry) => entry.warnCount >= 4).length;
  const topEntryName = topEntry ? getWarnDisplayName(memberMap.get(topEntry.userId), topEntry.userId) : 'nincs';
  const earliestEntryName = earliestEntry ? getWarnDisplayName(memberMap.get(earliestEntry.userId), earliestEntry.userId) : 'nincs';

  return new EmbedBuilder()
    .setColor(MODERATION_EMBED_COLOR)
    .setTitle('Aktív warn dashboard')
    .setDescription(`Szerver: **${guild.name}**`)
    .addFields(
      {
        name: 'Szerver szintű összegzés',
        value: [
          `Aktív warnok: **${formatNumber(activeWarns.length)}**`,
          `Érintett tagok: **${formatNumber(groupedWarns.length)}**`,
          `4+ aktív warnnal: **${formatNumber(highRiskCount)}**`,
        ].join('\n'),
        inline: true,
      },
      {
        name: 'Legtöbb warn',
        value: topEntry
          ? `**${topEntryName}**\n${topEntry.warnCount} aktív warn`
          : 'nincs adat',
        inline: true,
      },
      {
        name: 'Leghamarabb lejáró',
        value: earliestEntry
          ? `**${earliestEntryName}**\n${formatHumanDateTime(earliestEntry.nextExpiryAt)} • ${formatTimestamp(earliestEntry.nextExpiryAt, 'R')}`
          : 'nincs aktív lejárat',
        inline: true,
      },
    )
    .setFooter({
      text: 'A teljes TXT-export opcionális: /admin warnok-szerver txt-export: True',
    });
}

function buildWarnServerToplistEmbed(groupedWarns, memberMap) {
  const topLines = groupedWarns
    .slice(0, 5)
    .map((entry, index) => {
      const member = memberMap.get(entry.userId);
      const displayName = getWarnDisplayName(member, entry.userId);
      const consequence = getWarnConsequenceLabel(getWarnPolicyForCount(entry.warnCount));
      const nextExpiryText = entry.nextExpiryAt
        ? `${formatHumanDateTime(entry.nextExpiryAt)} • ${formatTimestamp(entry.nextExpiryAt, 'R')}`
        : 'nincs aktív lejárat';
      return [
        `**${index + 1}. ${displayName}**`,
        `${entry.warnCount} aktív warn • Következő lejárat: ${nextExpiryText}`,
        `Jelenlegi lépcső: ${consequence}`,
      ].join('\n');
    })
    .join('\n\n');

  return new EmbedBuilder()
    .setColor(INFO_EMBED_COLOR)
    .setTitle('Rövid felhasználói toplista')
    .setDescription(topLines || 'Nincs megjeleníthető adat.');
}

function buildWarnServerDetailEmbeds(groupedWarns, memberMap) {
  const detailEmbeds = [];

  for (let index = 0; index < groupedWarns.length; index += WARN_SERVER_DETAIL_EMBED_SIZE) {
    const chunk = groupedWarns.slice(index, index + WARN_SERVER_DETAIL_EMBED_SIZE);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(detailEmbeds.length === 0 ? 'Tagonkénti részletes bontás' : 'Tagonkénti részletes bontás • folytatás');

    embed.addFields(
      chunk.map((entry, chunkIndex) => {
        const member = memberMap.get(entry.userId);
        const displayName = getWarnDisplayName(member, entry.userId);
        const consequence = getWarnConsequenceLabel(getWarnPolicyForCount(entry.warnCount));
        const warnLines = entry.warns
          .map((warnCase) => {
            const evidenceText = warnCase.evidence ? `\nBizonyíték: ${truncate(warnCase.evidence, 80)}` : '';
            return `#${warnCase.id} • ${truncate(warnCase.reason, 72)}\nLejár: ${formatHumanDateTime(warnCase.expiresAt)} • ${formatTimestamp(warnCase.expiresAt, 'R')}${evidenceText}`;
          })
          .join('\n\n');

        return {
          name: `${index + chunkIndex + 1}. ${displayName} • ${entry.warnCount} aktív warn`,
          value: truncate([
            `Következő lejárat: ${entry.nextExpiryAt ? `${formatHumanDateTime(entry.nextExpiryAt)} • ${formatTimestamp(entry.nextExpiryAt, 'R')}` : 'nincs'}`,
            `Jelenlegi lépcső: ${consequence}`,
            `Azonosító: \`${entry.userId}\``,
            '',
            warnLines,
          ].join('\n'), 1024),
          inline: false,
        };
      }),
    );

    detailEmbeds.push(embed);
  }

  return detailEmbeds;
}

function getVisibleRoles(member) {
  if (!member?.roles?.cache) {
    return [];
  }

  return [...member.roles.cache.values()]
    .filter((role) => role.id !== member.guild.id)
    .sort((left, right) => right.position - left.position);
}

function formatRoleList(member, limit = 5) {
  const roles = getVisibleRoles(member);
  if (roles.length === 0) {
    return 'nincs külön szerepe';
  }

  const visible = roles.slice(0, limit).map((role) => role.toString());
  const extraCount = roles.length - visible.length;
  if (extraCount > 0) {
    visible.push(`+${extraCount} további`);
  }
  return visible.join(', ');
}

function canActorModerateTarget(actorMember, targetMember) {
  if (!actorMember || !targetMember) {
    return false;
  }
  if (actorMember.id === targetMember.guild.ownerId) {
    return true;
  }
  return actorMember.roles.highest.comparePositionTo(targetMember.roles.highest) > 0;
}

function canBotModerateTarget(guild, targetMember) {
  const botMember = guild?.members?.me;
  if (!botMember || !targetMember) {
    return false;
  }
  return botMember.roles.highest.comparePositionTo(targetMember.roles.highest) > 0;
}

async function resolveTargetMember(interaction, optionName = 'tag') {
  const targetUser = interaction.options.getUser(optionName, true);
  const resolvedMember = interaction.options.getMember(optionName)
    ?? (interaction.user?.id === targetUser.id ? interaction.member : null);
  const member = resolvedMember
    ?? interaction.guild.members.cache.get(targetUser.id)
    ?? await withTimeout(
      () => interaction.guild.members.fetch(targetUser.id).catch(() => null),
      ADMIN_FETCH_TIMEOUT_MS,
      `Admin member fetch (${targetUser.id})`,
    );
  return { targetUser, member };
}

async function getMemberAdminSnapshot(guild, member) {
  const db = await initDatabase();
  const [stats, combinedRank, mostActiveChannel, ticketStats] = await Promise.all([
    getUserStats(guild.id, member.id),
    getCombinedRankPosition(guild.id, member.id),
    getMostActiveTextChannel(guild.id, member.id),
    db.get(
      `
        SELECT
          SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS openTickets,
          COUNT(*) AS totalTickets
        FROM tickets
        WHERE guild_id = ? AND user_id = ?
      `,
      guild.id,
      member.id,
    ),
  ]);

  const favoriteChannel = mostActiveChannel?.channelId
    ? (guild.channels.cache.get(mostActiveChannel.channelId)
      ?? await withTimeout(
        () => guild.channels.fetch(mostActiveChannel.channelId).catch(() => null),
        ADMIN_FETCH_TIMEOUT_MS,
        `Admin channel fetch (${mostActiveChannel.channelId})`,
      ))
    : null;

  return {
    stats,
    combinedRank,
    favoriteChannel,
    favoriteChannelCount: Number(mostActiveChannel?.messageCount ?? 0),
    ticketStats: {
      openTickets: Number(ticketStats?.openTickets ?? 0),
      totalTickets: Number(ticketStats?.totalTickets ?? 0),
    },
  };
}

function buildModerationOverviewEmbed(member, overview, snapshot) {
  const activeTimeoutUntil = member.communicationDisabledUntilTimestamp
    ?? overview.activeTimeout?.expiresAt
    ?? null;
  const stats = snapshot?.stats ?? {};
  const nickname = member.nickname ? member.nickname : 'nincs külön nick';
  const favoriteChannelText = snapshot?.favoriteChannel
    ? `${snapshot.favoriteChannel} (${formatNumber(snapshot.favoriteChannelCount)} üzenet)`
    : 'nincs adat';
  const nextWarnExpiryAt = getNextWarnExpiry(overview.activeWarns);

  const warnLines = overview.activeWarns.length > 0
    ? overview.activeWarns
      .slice(0, 5)
      .map((warnCase) => `#${warnCase.id} • ${truncate(warnCase.reason, 80)} • lejár: ${formatTimestamp(warnCase.expiresAt, 'R')}`)
      .join('\n')
    : 'Nincs aktív warn.';

  const recentLines = overview.recentCases.length > 0
    ? overview.recentCases
      .slice(0, 6)
      .map((entry) => {
        const moderatorText = entry.moderatorId ? ` • <@${entry.moderatorId}>` : '';
        return `#${entry.id} • ${getActionLabel(entry.actionType)} • ${formatTimestamp(entry.createdAt, 'R')}${moderatorText}\n${truncate(entry.reason, 90)}`;
      })
      .join('\n')
    : 'Nincs rögzített admin előzmény.';

  return new EmbedBuilder()
    .setColor(INFO_EMBED_COLOR)
    .setTitle(`Admin taginformáció: ${member.user.tag}`)
    .setDescription([
      `Felhasználó: ${member}`,
      `Discord ID: \`${member.id}\``,
      `Nicknév: ${truncate(nickname, 80)}`,
      `Fiók létrehozva: ${formatTimestamp(member.user.createdTimestamp, 'f')}`,
      `Szerverre csatlakozott: ${formatTimestamp(member.joinedTimestamp, 'f')}`,
    ].join('\n'))
    .addFields(
      {
        name: 'Aktív warnok',
        value: overview.warnCount > 0
          ? `${overview.warnCount} db aktív\nKövetkező lejárat: ${formatTimestamp(nextWarnExpiryAt, 'R')}`
          : 'Nincs aktív warn',
        inline: true,
      },
      {
        name: 'Jelenlegi timeout',
        value: activeTimeoutUntil
          ? `Aktív, lejár: ${formatTimestamp(activeTimeoutUntil, 'R')}`
          : 'Nincs aktív timeout',
        inline: true,
      },
      {
        name: 'Profil szint',
        value: `Lv. ${formatNumber(stats.profileLevel ?? 0)} • #${formatNumber(snapshot?.combinedRank ?? 1)}`,
        inline: true,
      },
      {
        name: 'Szöveg / Hang szint',
        value: `Szöveg: Lv. ${formatNumber(stats.textLevel ?? 0)}\nHang: Lv. ${formatNumber(stats.voiceLevel ?? 0)}`,
        inline: true,
      },
      {
        name: 'Üzenetek / Voice',
        value: `${formatNumber(stats.totalMessages ?? 0)} üzenet\n${formatDurationFromSeconds(stats.voiceSeconds ?? 0)} voice`,
        inline: true,
      },
      {
        name: 'Kredit / aktivitás',
        value: `${formatNumber(stats.creditBalance ?? 0)} kredit\nUtolsó üzenet: ${formatTimestamp(stats.lastMessageAt, 'R')}`,
        inline: true,
      },
      {
        name: 'Top csatorna',
        value: favoriteChannelText,
        inline: true,
      },
      {
        name: 'Ticketek',
        value: `Nyitott: ${formatNumber(snapshot?.ticketStats?.openTickets ?? 0)}\nÖsszes: ${formatNumber(snapshot?.ticketStats?.totalTickets ?? 0)}`,
        inline: true,
      },
      {
        name: 'Szerepek',
        value: truncate(formatRoleList(member, 8), 1024),
      },
      {
        name: 'Aktív warn lista',
        value: truncate(warnLines, 1024),
      },
      {
        name: 'Utolsó admin események',
        value: truncate(recentLines, 1024),
      },
    );
}

function buildWarnListEmbed(member, overview) {
  const warnLines = overview.activeWarns.length > 0
    ? overview.activeWarns.map((warnCase) => {
      const evidenceText = warnCase.evidence ? `\nBizonyíték: ${truncate(warnCase.evidence, 120)}` : '';
      return `#${warnCase.id} • ${formatTimestamp(warnCase.createdAt, 'f')}\nIndok: ${truncate(warnCase.reason, 150)}${evidenceText}\nLejár: ${formatTimestamp(warnCase.expiresAt, 'R')}`;
    }).join('\n\n')
    : 'Nincs aktív warn ennél a tagnál.';

  return new EmbedBuilder()
    .setColor(MODERATION_EMBED_COLOR)
    .setTitle(`Warn lista: ${member.user.tag}`)
    .setDescription([
      `Tag: ${member}`,
      `Aktív warnok: **${overview.warnCount} db**`,
      'A warnok külön lejárattal futnak, a lista minden tételnél külön mutatja a lejáratot.',
    ].join('\n'))
    .addFields({
      name: 'Aktív warnok',
      value: truncate(warnLines, 1024),
    });
}

function buildPolicyEmbed() {
  const lines = describeWarnPolicy()
    .map((entry) => `**${entry.minimumWarns}. warn** • lejárat: ${entry.warnExpiresAfterLabel} • következmény: ${getWarnConsequenceLabel(entry)}`)
    .join('\n');

  return new EmbedBuilder()
    .setColor(INFO_EMBED_COLOR)
    .setTitle('Warn szabályzat')
    .setDescription([
      `A warnok nem egységesen járnak le, a rendszer legfeljebb ${MAX_WARN_EXPIRY_DAYS} napig tartja őket aktívan.`,
      'A következmény és az új warn lejárata mindig az aktuális aktív warnszám alapján dől el.',
      '',
      lines || 'Nincs konfigurált warn timeout szabály.',
    ].join('\n'));
}

async function replyMissingGuild(interaction) {
  await interaction.reply({
    content: 'Ezt a parancsot csak szerveren használhatod.',
  });
}

async function ensureAdminAccess(interaction) {
  return ensureRoleAccess(
    interaction,
    ADMIN_ROLE_IDS,
    'Ehhez a parancshoz a kijelölt admin rang szükséges.',
  );
}

function getRequiredStaffLevelForSubcommand(subcommand) {
  return ADMIN_SUBCOMMAND_LEVELS[subcommand] ?? STAFF_LEVELS.FOADMIN;
}

async function ensureSubcommandAccess(interaction, subcommand) {
  const requiredLevel = getRequiredStaffLevelForSubcommand(subcommand);
  const currentLevel = resolveMemberStaffLevel(interaction.member);
  return ensureMinimumStaffLevel(
    interaction,
    requiredLevel,
    `Ehhez az admin művelethez legalább ${getStaffLevelLabel(requiredLevel)} szint kell. A jelenlegi szinted: ${getStaffLevelLabel(currentLevel)}.`,
  );
}

async function ensureMemberPermission(interaction, permission, errorMessage) {
  if (interaction.memberPermissions?.has(permission)) {
    return true;
  }

  await interaction.editReply({ content: errorMessage });
  return false;
}

async function ensureBotPermission(interaction, permission, errorMessage) {
  const me = interaction.guild.members.me;
  if (me?.permissions?.has(permission)) {
    return true;
  }

  await interaction.editReply({ content: errorMessage });
  return false;
}

async function ensureTargetCanBeModerated(interaction, targetMember, options = {}) {
  if (!targetMember) {
    await interaction.editReply({ content: 'A megadott tag nem található a szerveren.' });
    return false;
  }

  if (!options.allowSelf && targetMember.id === interaction.user.id) {
    await interaction.editReply({ content: 'Saját magadon ezt a műveletet nem használhatod.' });
    return false;
  }

  if (targetMember.id === interaction.guild.ownerId) {
    await interaction.editReply({ content: 'A szerver tulajdonosán ez a művelet nem hajtható végre.' });
    return false;
  }

  if (!canActorModerateTarget(interaction.member, targetMember)) {
    await interaction.editReply({ content: 'Ehhez a taghoz képest nincs elég magas szereped.' });
    return false;
  }

  if (!canBotModerateTarget(interaction.guild, targetMember)) {
    await interaction.editReply({ content: 'A bot szerepe nem elég magas ehhez a művelethez.' });
    return false;
  }

  return true;
}

async function notifyMember(member, lines) {
  const text = Array.isArray(lines) ? lines.filter(Boolean).join('\n') : String(lines ?? '').trim();
  if (!text) {
    return false;
  }

  try {
    await member.send(text);
    return true;
  } catch {
    return false;
  }
}

// Ezekről nem kell admin-bejegyzés: a betekintések nem változtatnak semmin, a timeout/kirúgás/kitiltás pedig
// a saját naplókártyáján jelenik meg (a moderátorral, lásd noteModerator).
const UNLOGGED_SUBCOMMANDS = new Set([
  'szabalyzat', 'warnok', 'warnok-szerver', 'taginfo', 'timeout', 'timeout-felold', 'kirugas', 'kitiltas',
]);

// A bot hajtja végre, de a naplóban a parancsot kiadó moderátor látszódjon végrehajtóként.
function noteModerator(interaction, targetId) {
  interaction?.client?.logManager?.noteModeratorAction?.(targetId, interaction.user.id);
}

async function logAdminCommand(interaction, subcommand, options = {}) {
  if (!interaction?.client?.logManager || UNLOGGED_SUBCOMMANDS.has(subcommand)) {
    return;
  }

  const target = options.targetId ? interaction.guild?.members?.cache?.get(options.targetId) : null;
  const metadata = {
    command: '/admin',
    subcommand,
    userTag: target?.displayName ?? null,
    username: target?.user?.username ?? null,
    avatarUrl: target?.displayAvatarURL?.({ size: 128 }) ?? null,
    ...(options.metadata ?? {}),
  };

  await interaction.client.logManager.log('admin', 'admin_command', {
    guildId: interaction.guildId,
    executorId: interaction.user.id,
    targetId: options.targetId ?? null,
    reason: options.reason ?? null,
    metadata,
  }).catch(() => {});
}

async function applyMemberTimeout(member, durationMs, reason, options = {}) {
  const now = Date.now();
  const targetUntil = now + durationMs;
  const existingUntil = member.communicationDisabledUntilTimestamp ?? 0;

  if (options.respectLongerExisting && existingUntil > (targetUntil + 15000)) {
    return {
      changed: false,
      preservedLongerTimeout: true,
      untilMs: existingUntil,
      durationMs: Math.max(0, existingUntil - now),
    };
  }

  await member.timeout(durationMs, reason);
  const refreshed = await member.guild.members.fetch(member.id).catch(() => member);
  const untilMs = refreshed.communicationDisabledUntilTimestamp ?? targetUntil;
  return {
    changed: true,
    preservedLongerTimeout: false,
    untilMs,
    durationMs: Math.max(0, untilMs - now),
  };
}

function getDelegatedSubcommand(interaction) {
  const subcommand = interaction?.options?.getSubcommand?.(false);
  return subcommand ? DELEGATED_ADMIN_SUBCOMMANDS.get(subcommand) ?? null : null;
}

module.exports = {
  timeoutMs: ADMIN_COMMAND_TIMEOUT_MS,
  // A hosszú előnézetek (CS2- és e-sport-fordítás) saját időkorlátot és "lassú" határt adnak.
  resolveTimeoutMs: (interaction) => getDelegatedSubcommand(interaction)?.timeoutMs ?? ADMIN_COMMAND_TIMEOUT_MS,
  resolveSlowWarnMs: (interaction) => getDelegatedSubcommand(interaction)?.slowWarnMs ?? null,
  data: new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Központi admin és moderációs parancsok.')
    .setDMPermission(false)
    .addSubcommand((subcommand) => subcommand
      .setName('warn')
      .setDescription('Figyelmeztetés (warn) rögzítése, automatikus timeout-ellenőrzéssel.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A figyelmeztetett tag.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('Miért kap warnot?')
        .setRequired(true)
        .setMaxLength(MAX_REASON_LENGTH))
      .addStringOption((option) => option
        .setName('bizonyitek')
        .setNameLocalization('hu', 'bizonyíték')
        .setDescription('Opcionális: rövid hivatkozás vagy a bizonyíték leírása.')
        .setRequired(false)
        .setMaxLength(MAX_EVIDENCE_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('warnok')
      .setDescription('Aktív warnok listázása egy tagnál.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A vizsgált tag.')
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('warnok-szerver')
      .setDescription('Az összes aktív warn listázása a teljes szerveren.')
      .addBooleanOption((option) => option
        .setName('txt_export')
        .setNameLocalization('hu', 'txt-export')
        .setDescription('Csatolmányként a teljes TXT-exportot is küldje?')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('warn-torles')
      .setNameLocalization('hu', 'warn-törlés')
      .setDescription('Korábban kiosztott warn lezárása azonosító alapján.')
      .addIntegerOption((option) => option
        .setName('azonosito')
        .setNameLocalization('hu', 'azonosító')
        .setDescription('A warn azonosítója.')
        .setRequired(true)
        .setMinValue(1))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('Miért kerül törlésre?')
        .setRequired(false)
        .setMaxLength(MAX_REASON_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('timeout')
      .setDescription('Kézi timeout beállítása.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A timeoutolt tag.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('percek')
        .setDescription('Időtartam percben.')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_TIMEOUT_MINUTES))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('A timeout indoka.')
        .setRequired(true)
        .setMaxLength(MAX_REASON_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('timeout-felold')
      .setNameLocalization('hu', 'timeout-feloldás')
      .setDescription('Aktív timeout kézi feloldása.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A tag, akiről lekerül a timeout.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('A feloldás indoka.')
        .setRequired(false)
        .setMaxLength(MAX_REASON_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('kirugas')
      .setNameLocalization('hu', 'kirúgás')
      .setDescription('Tag kirúgása a szerverről.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A kirúgandó tag.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('A kirúgás indoka.')
        .setRequired(true)
        .setMaxLength(MAX_REASON_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('kitiltas')
      .setNameLocalization('hu', 'kitiltás')
      .setDescription('Tag végleges kitiltása a szerverről.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A kitiltandó tag.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('indok')
        .setDescription('A kitiltás indoka.')
        .setRequired(true)
        .setMaxLength(MAX_REASON_LENGTH)))
    .addSubcommand((subcommand) => subcommand
      .setName('taginfo')
      .setNameLocalization('hu', 'taginfó')
      .setDescription('Adminisztrátori összefoglaló egy tagról.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A vizsgált tag.')
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('szabalyzat')
      .setNameLocalization('hu', 'szabályzat')
      .setDescription('A warnrendszer jelenlegi timeout-lépcsői.'))
    .addSubcommand((subcommand) => subcommand
      .setName('torles')
      .setNameLocalization('hu', 'törlés')
      .setDescription('Üzenetek törlése a csatornában.')
      .addIntegerOption((option) => option
        .setName('mennyiseg')
        .setNameLocalization('hu', 'mennyiség')
        .setDescription('Hány üzenetet töröljünk? (max. 100)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100)))
    .addSubcommand((subcommand) => subcommand
      .setName('addxp')
      .setNameLocalization('hu', 'xp-adás')
      .setDescription('XP hozzáadása egy felhasználónak.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A felhasználó, akinek XP-t adnál.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('mennyiseg')
        .setNameLocalization('hu', 'mennyiség')
        .setDescription('Mennyit adjunk hozzá?')
        .setRequired(true)
        .setMinValue(1))
      .addStringOption((option) => option
        .setName('tipus')
        .setNameLocalization('hu', 'típus')
        .setDescription('Szöveg- vagy hang-XP?')
        .setRequired(true)
        .addChoices(
          { name: 'Szöveg', value: 'text' },
          { name: 'Hang', value: 'voice' },
        )))
    .addSubcommand((subcommand) => subcommand
      .setName('resetxp')
      .setNameLocalization('hu', 'xp-nullázás')
      .setDescription('Egy felhasználó XP-jének nullázása.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('Akinek nulláznád az XP-jét.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('tipus')
        .setNameLocalization('hu', 'típus')
        .setDescription('Mit nullázzunk?')
        .setRequired(true)
        .addChoices(
          { name: 'Szöveg', value: 'text' },
          { name: 'Hang', value: 'voice' },
          { name: 'Minden XP', value: 'all' },
        )))
    .addSubcommand((subcommand) => subcommand
      .setName('kredit')
      .setDescription('Szerverpénz hozzáadása vagy levonása egy felhasználónál.')
      .addUserOption((option) => option
        .setName('cel')
        .setNameLocalization('hu', 'cél')
        .setDescription('A felhasználó, akinél módosítasz.')
        .setRequired(true))
      .addStringOption((option) => option
        .setName('muvelet')
        .setNameLocalization('hu', 'művelet')
        .setDescription('Hozzáadás vagy levonás.')
        .setRequired(true)
        .addChoices(
          { name: 'Hozzáadás', value: 'add' },
          { name: 'Levonás', value: 'remove' },
        ))
      .addIntegerOption((option) => option
        .setName('osszeg')
        .setNameLocalization('hu', 'összeg')
        .setDescription('Összeg kreditben (pozitív egész).')
        .setRequired(true)
        .setMinValue(1)))
    .addSubcommand((subcommand) => subcommand
      .setName('felfuggesztes-felold')
      .setNameLocalization('hu', 'felfüggesztés-feloldás')
      .setDescription('A felfüggesztés kézi feloldása egy tagnál.')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('A tag, akiről leveszed a felfüggesztést.')
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('ticket-panel')
      .setDescription('Ticketnyitó panel kihelyezése egy csatornába.')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik csatornába küldjük a panelt? (alapból az aktuális)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('ticket-torles')
      .setNameLocalization('hu', 'ticket-törlés')
      .setDescription('Egy ticketcsatorna törlése, opcionális indokkal.')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik ticketet töröljük? (alapból az aktuális csatorna)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false))
      .addStringOption((option) => option
        .setName('ok')
        .setDescription('A törlés indoka.')
        .setRequired(false)
        .setMaxLength(500)))
    .addSubcommand((subcommand) => subcommand
      .setName('nyeremenyjatek-uj')
      .setNameLocalization('hu', 'nyereményjáték-indítás')
      .setDescription('Új nyereményjáték indítása a szerveren.')
      .addStringOption((option) => option
        .setName('nyeremeny')
        .setNameLocalization('hu', 'nyeremény')
        .setDescription('Mit lehet nyerni?')
        .setRequired(true)
        .setMaxLength(120))
      .addStringOption((option) => option
        .setName('idotartam')
        .setNameLocalization('hu', 'időtartam')
        .setDescription('Időtartam, pl. 2d4h, 30m, 90s')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('nyertesek')
        .setDescription('A nyertesek száma (1–10).')
        .setMinValue(1)
        .setMaxValue(10))
      .addStringOption((option) => option
        .setName('leiras')
        .setNameLocalization('hu', 'leírás')
        .setDescription('Rövid leírás vagy feltételek.')
        .setMaxLength(500))
      .addAttachmentOption((option) => option
        .setName('kep')
        .setNameLocalization('hu', 'kép')
        .setDescription('Kép a nyereményhez.')
        .setRequired(false))
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik csatornába kerüljön a nyereményjáték?')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((subcommand) => subcommand
      .setName('nyeremenyjatek-ujrasorsol')
      .setNameLocalization('hu', 'nyereményjáték-újrasorsolás')
      .setDescription('Nyereményjáték újrasorsolása azonosító vagy üzenetlink alapján.')
      .addIntegerOption((option) => option
        .setName('azonosito')
        .setNameLocalization('hu', 'azonosító')
        .setDescription('A nyereményjáték azonosítója (ID).')
        .setRequired(false))
      .addStringOption((option) => option
        .setName('uzenet_link')
        .setNameLocalization('hu', 'üzenet-link')
        .setDescription('A nyereményjáték üzenetének linkje.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('nyeremenyjatek-jelentkezok')
      .setNameLocalization('hu', 'nyereményjáték-jelentkezők')
      .setDescription('Egy nyereményjáték összes jelentkezőjének listázása.')
      .addIntegerOption((option) => option
        .setName('azonosito')
        .setNameLocalization('hu', 'azonosító')
        .setDescription('A nyereményjáték azonosítója (ID).')
        .setRequired(false))
      .addStringOption((option) => option
        .setName('uzenet_link')
        .setNameLocalization('hu', 'üzenet-link')
        .setDescription('A nyereményjáték üzenetének linkje.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('cs2-frissites-teszt')
      .setNameLocalization('hu', 'cs2-frissítés-teszt')
      .setDescription('CS2-frissítés előnézete (alapból csak te látod), kimaradt poszt kézi kiküldése.')
      .addIntegerOption((option) => option
        .setName('sorszam')
        .setNameLocalization('hu', 'sorszám')
        .setDescription('Hányadik legutóbbi Steam-poszt legyen (1 = a legfrissebb).')
        .setMinValue(1)
        .setMaxValue(10)
        .setRequired(false))
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Ha megadod, ide küldi ki az előnézetet (ping nélkül). Alapból csak te látod.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false))
      .addBooleanOption((option) => option
        .setName('eles')
        .setNameLocalization('hu', 'éles')
        .setDescription('Kiküldés élesben a hírcsatornába (pinggel, közzététellel), pl. egy kimaradt poszthoz.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('esport-teszt')
      .setNameLocalization('hu', 'e-sport-teszt')
      .setDescription('E-sport-hírek előnézete (alapból csak te látod).')
      .addStringOption((option) => option
        .setName('forras')
        .setNameLocalization('hu', 'forrás')
        .setDescription('Milyen hírekből készüljön az előnézet?')
        .addChoices(
          { name: 'Major-minta (2025-ös Budapest Major valódi hírei)', value: 'major' },
          { name: 'Friss HLTV-hírek', value: 'friss' },
        )
        .setRequired(false))
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Ha megadod, ide küldi ki nyilvánosan. Alapból csak te látod.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('heti-xp-teszt')
      .setDescription('A heti XP toplista előnézete a mostani állásból (alapból csak te látod).')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Ha megadod, ide küldi ki nyilvánosan. Alapból csak te látod.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false))),

  async execute(interaction) {
    if (!interaction.guild) {
      await replyMissingGuild(interaction);
      return;
    }

    const hasAccess = await ensureAdminAccess(interaction);
    if (!hasAccess) {
      return;
    }

    const subcommand = interaction.options.getSubcommand(true);
    const hasSubcommandAccess = await ensureSubcommandAccess(interaction, subcommand);
    if (!hasSubcommandAccess) {
      return;
    }

    const delegatedSubcommand = DELEGATED_ADMIN_SUBCOMMANDS.get(subcommand);
    if (delegatedSubcommand?.execute) {
      await delegatedSubcommand.execute(interaction);
      return;
    }

    await interaction.deferReply();

    if (subcommand === 'szabalyzat') {
      await logAdminCommand(interaction, subcommand, {
        metadata: {
          viewedPolicy: true,
        },
      });
      await interaction.editReply({
        embeds: [buildPolicyEmbed()],
      });
      return;
    }

    if (subcommand === 'warn') {
      const { member } = await resolveTargetMember(interaction);
      if (!await ensureTargetCanBeModerated(interaction, member)) {
        return;
      }

      const reason = sanitizeReason(interaction.options.getString('indok', true), 'Warn');
      const evidence = sanitizeEvidence(interaction.options.getString('bizonyitek'));
      noteModerator(interaction, member.id);
      const warnResult = await createWarnCase({
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        reason,
        evidence,
        metadata: {
          moderatorTag: interaction.user.tag,
        },
      });

      let automaticActionText = 'Nincs automatikus következmény.';
      const dmLines = [
        `Figyelmeztetést kaptál a(z) **${interaction.guild.name}** szerveren.`,
        `Indok: ${reason}`,
        `Aktív warnjaid száma: ${warnResult.warnCount}`,
        `Warn lejárata: ${formatTimestamp(warnResult.warnCase.expiresAt, 'f')}`,
      ];

      if (evidence) {
        dmLines.push(`Bizonyíték / hivatkozás: ${evidence}`);
      }

      if (warnResult.policy?.actionType === 'timeout' && warnResult.policy.durationMs) {
        const timeoutReason = `Automatikus timeout (${warnResult.warnCount} aktív warn): ${reason}`;
        try {
          const appliedTimeout = await applyMemberTimeout(
            member,
            warnResult.policy.durationMs,
            timeoutReason,
            { respectLongerExisting: true },
          );

          if (appliedTimeout.changed) {
            await createTimeoutCase({
              guildId: interaction.guildId,
              userId: member.id,
              moderatorId: interaction.user.id,
              reason: timeoutReason,
              durationMs: warnResult.policy.durationMs,
              metadata: {
                source: 'warn_policy',
                warnCaseId: warnResult.warnCase.id,
                warnCount: warnResult.warnCount,
              },
            });
            automaticActionText = `Automatikus timeout: **${formatDurationHuman(warnResult.policy.durationMs)}**, lejár: ${formatTimestamp(appliedTimeout.untilMs, 'R')}`;
            dmLines.push(`Automatikus timeout: ${formatDurationHuman(warnResult.policy.durationMs)}.`);
          } else if (appliedTimeout.preservedLongerTimeout) {
            automaticActionText = `Már volt hosszabb aktív timeout, ezért az maradt érvényben (${formatTimestamp(appliedTimeout.untilMs, 'R')}).`;
            dmLines.push('Már volt hosszabb aktív timeoutod, ezért a rendszer azt hagyta érvényben.');
          }
        } catch (error) {
          automaticActionText = `A warn rögzítve lett, de az automatikus timeout nem sikerült: ${truncate(error.message, 120)}`;
        }
      } else if (warnResult.policy?.actionType === 'ban') {
        const banReason = `Automatikus végleges kitiltás (${warnResult.warnCount} aktív warn): ${reason}`;
        try {
          if (!interaction.guild.members.me?.permissions?.has(PermissionFlagsBits.BanMembers)) {
            throw new Error('A botnak nincs Ban Members jogosultsága.');
          }

          await member.ban({ reason: banReason, deleteMessageSeconds: 0 });
          await recordModerationAction({
            guildId: interaction.guildId,
            userId: member.id,
            moderatorId: interaction.user.id,
            actionType: 'ban',
            reason: banReason,
            metadata: {
              source: 'warn_policy',
              warnCaseId: warnResult.warnCase.id,
              warnCount: warnResult.warnCount,
            },
          });
          await closeActiveCases({
            guildId: interaction.guildId,
            userId: member.id,
            actionType: 'warn',
            moderatorId: interaction.user.id,
            resolutionNote: 'Lezárva automatikus végleges kitiltás miatt',
          });
          await closeActiveCases({
            guildId: interaction.guildId,
            userId: member.id,
            actionType: 'timeout',
            moderatorId: interaction.user.id,
            resolutionNote: 'Lezárva automatikus végleges kitiltás miatt',
          });

          automaticActionText = 'Automatikus végleges kitiltás végrehajtva.';
          dmLines.push('A rendszer a felhalmozott aktív warnok miatt végleges kitiltást alkalmazott.');
        } catch (error) {
          automaticActionText = `A warn rögzítve lett, de az automatikus végleges kitiltás nem sikerült: ${truncate(error.message, 120)}`;
        }
      }

      const dmSent = await notifyMember(member, dmLines);
      const warnCountLabel = warnResult.policy?.actionType === 'ban'
        && automaticActionText === 'Automatikus végleges kitiltás végrehajtva.'
        ? `${warnResult.warnCount} db a szankció előtt, majd lezárva a kitiltás miatt`
        : `${warnResult.warnCount} db aktív`;
      await logAdminCommand(interaction, subcommand, {
        targetId: member.id,
        reason,
        metadata: {
          warnCaseId: warnResult.warnCase.id,
          evidence,
          activeWarnCount: warnResult.warnCount,
          expiresAt: warnResult.warnCase.expiresAt,
          dmSent,
          autoResult: automaticActionText,
          autoPolicy: warnResult.policy
            ? {
              minimumWarns: warnResult.policy.minimumWarns,
              actionType: warnResult.policy.actionType,
              durationMs: warnResult.policy.durationMs ?? null,
              warnExpiresAfterMs: warnResult.policy.warnExpiresAfterMs,
            }
            : null,
        },
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Warn rögzítve')
            .setDescription([
              `Tag: ${member}`,
              `Warn azonosító: **#${warnResult.warnCase.id}**`,
              `Indok: ${reason}`,
              evidence ? `Bizonyíték: ${evidence}` : null,
            ].filter(Boolean).join('\n'))
            .addFields(
              {
                name: 'Aktív warnok',
                value: warnCountLabel,
                inline: true,
              },
              {
                name: 'Warn lejárata',
                value: formatTimestamp(warnResult.warnCase.expiresAt, 'R'),
                inline: true,
              },
              {
                name: 'Automatikus következmény',
                value: automaticActionText,
              },
              {
                name: 'DM értesítés',
                value: dmSent ? 'Elküldve' : 'Nem sikerült elküldeni',
                inline: true,
              },
            ),
        ],
      });
      return;
    }

    if (subcommand === 'warnok') {
      const { member } = await resolveTargetMember(interaction);
      if (!member) {
        await interaction.editReply({ content: 'A megadott tag nem található a szerveren.' });
        return;
      }

      const overview = await withTimeout(
        () => getMemberModerationOverview(interaction.guildId, member.id, { recentLimit: 6 }),
        ADMIN_READ_TIMEOUT_MS,
        `Admin warnok lekeres (${member.id})`,
      );
      await logAdminCommand(interaction, subcommand, {
        targetId: member.id,
        metadata: {
          activeWarnCount: overview.warnCount,
        },
      });
      await interaction.editReply({
        embeds: [buildWarnListEmbed(member, overview)],
      });
      return;
    }

    if (subcommand === 'warnok-szerver') {
      const includeTxtExport = interaction.options.getBoolean('txt_export') === true;
      const activeWarns = await withTimeout(
        () => listGuildActiveWarns(interaction.guildId),
        ADMIN_READ_TIMEOUT_MS,
        `Admin teljes warn lista (${interaction.guildId})`,
      );
      const groupedWarns = groupWarnsByUser(activeWarns);
      const memberMap = await resolveWarnMemberMap(interaction.guild, groupedWarns);

      await logAdminCommand(interaction, subcommand, {
        metadata: {
          activeWarnCount: activeWarns.length,
          affectedMembers: groupedWarns.length,
          txtExport: includeTxtExport,
        },
      });

      if (groupedWarns.length === 0) {
        await interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_EMBED_COLOR)
              .setTitle('Nincs aktív warn a szerveren')
              .setDescription('Jelenleg egyetlen aktív warn sincs nyilvántartva.'),
          ],
        });
        return;
      }

      const embeds = [
        buildWarnServerOverviewEmbed(interaction.guild, activeWarns, groupedWarns, memberMap),
        buildWarnServerToplistEmbed(groupedWarns, memberMap),
        ...buildWarnServerDetailEmbeds(groupedWarns, memberMap),
      ];
      const primaryEmbeds = embeds.slice(0, 10);
      const overflowEmbeds = [];
      for (let index = 10; index < embeds.length; index += 10) {
        overflowEmbeds.push(embeds.slice(index, index + 10));
      }

      await interaction.editReply({
        embeds: primaryEmbeds,
        ...(includeTxtExport
          ? {
            files: [
              {
                attachment: buildGuildWarnExport(interaction.guild, groupedWarns),
                name: `aktiv-warnok-${interaction.guildId}.txt`,
              },
            ],
          }
          : {}),
      });

      for (const embedChunk of overflowEmbeds) {
        await interaction.followUp({
          embeds: embedChunk,
        });
      }
      return;
    }

    if (subcommand === 'warn-torles') {
      const caseId = interaction.options.getInteger('azonosito', true);
      const reason = sanitizeReason(interaction.options.getString('indok'), 'Warn admin által törölve');
      const result = await clearWarnCase({
        guildId: interaction.guildId,
        caseId,
        moderatorId: interaction.user.id,
        reason,
      });

      if (!result.ok) {
        const message = result.code === 'inactive'
          ? 'Ez a warn már nem aktív, ezért nem törölhető újra.'
          : 'Nem találtam ilyen aktív warn azonosítót.';
        await interaction.editReply({ content: message });
        return;
      }

      await logAdminCommand(interaction, subcommand, {
        targetId: result.warnCase.userId,
        reason,
        metadata: {
          warnCaseId: caseId,
          remainingWarnCount: result.warnCount,
        },
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Warn törölve')
            .setDescription([
              `Warn azonosító: **#${caseId}**`,
              `Érintett felhasználó ID: \`${result.warnCase.userId}\``,
              `Törlési indok: ${reason}`,
              `Megmaradt aktív warnok: **${result.warnCount} db**`,
            ].join('\n')),
        ],
      });
      return;
    }

    if (subcommand === 'timeout') {
      const { member } = await resolveTargetMember(interaction);
      if (!await ensureTargetCanBeModerated(interaction, member)) {
        return;
      }
      if (!await ensureMemberPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Neked nincs `Moderate Members` jogosultságod ehhez.')) {
        return;
      }
      if (!await ensureBotPermission(interaction, PermissionFlagsBits.ModerateMembers, 'A botnak nincs `Moderate Members` joga ehhez.')) {
        return;
      }

      const durationMinutes = interaction.options.getInteger('percek', true);
      const durationMs = durationMinutes * 60000;
      const reason = sanitizeReason(interaction.options.getString('indok', true), 'Kézi timeout');
      noteModerator(interaction, member.id);
      const timeoutResult = await applyMemberTimeout(member, durationMs, reason, { respectLongerExisting: false });

      await createTimeoutCase({
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        reason,
        durationMs,
        metadata: {
          source: 'manual',
        },
      });

      const dmSent = await notifyMember(member, [
        `Timeoutot kaptál a(z) **${interaction.guild.name}** szerveren.`,
        `Indok: ${reason}`,
        `Időtartam: ${formatDurationHuman(durationMs)}`,
        `Lejárat: ${formatTimestamp(timeoutResult.untilMs, 'f')}`,
      ]);

      await logAdminCommand(interaction, subcommand, {
        targetId: member.id,
        reason,
        metadata: {
          durationMs,
          untilMs: timeoutResult.untilMs,
          dmSent,
        },
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Timeout beállítva')
            .setDescription([
              `Tag: ${member}`,
              `Időtartam: **${formatDurationHuman(durationMs)}**`,
              `Lejárat: ${formatTimestamp(timeoutResult.untilMs, 'R')}`,
              `Indok: ${reason}`,
              `DM értesítés: ${dmSent ? 'Elküldve' : 'Nem sikerült elküldeni'}`,
            ].join('\n')),
        ],
      });
      return;
    }

    if (subcommand === 'timeout-felold') {
      const { member } = await resolveTargetMember(interaction);
      if (!await ensureTargetCanBeModerated(interaction, member)) {
        return;
      }
      if (!await ensureMemberPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Neked nincs `Moderate Members` jogosultságod ehhez.')) {
        return;
      }
      if (!await ensureBotPermission(interaction, PermissionFlagsBits.ModerateMembers, 'A botnak nincs `Moderate Members` joga ehhez.')) {
        return;
      }

      const reason = sanitizeReason(interaction.options.getString('indok'), 'Timeout admin által feloldva');
      if (!member.isCommunicationDisabled()) {
        await interaction.editReply({
          content: 'Ennél a tagnál nincs aktív Discord timeout.',
        });
        return;
      }

      noteModerator(interaction, member.id);
      await member.timeout(null, reason);
      await clearTimeoutCases({
        guildId: interaction.guildId,
        userId: member.id,
        moderatorId: interaction.user.id,
        reason,
      });
      await notifyMember(member, [
        `A timeoutod feloldásra került a(z) **${interaction.guild.name}** szerveren.`,
        `Indok: ${reason}`,
      ]);

      await logAdminCommand(interaction, subcommand, {
        targetId: member.id,
        reason,
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Timeout feloldva')
            .setDescription([
              `Tag: ${member}`,
              `Indok: ${reason}`,
            ].join('\n')),
        ],
      });
      return;
    }

    if (subcommand === 'kirugas') {
      const { member } = await resolveTargetMember(interaction);
      if (!await ensureTargetCanBeModerated(interaction, member)) {
        return;
      }
      if (!await ensureMemberPermission(interaction, PermissionFlagsBits.KickMembers, 'Neked nincs `Kick Members` jogosultságod ehhez.')) {
        return;
      }
      if (!await ensureBotPermission(interaction, PermissionFlagsBits.KickMembers, 'A botnak nincs `Kick Members` joga ehhez.')) {
        return;
      }

      const reason = sanitizeReason(interaction.options.getString('indok', true), 'Kirúgás');
      const dmSent = await notifyMember(member, [
        `Kirúgtak a(z) **${interaction.guild.name}** szerverről.`,
        `Indok: ${reason}`,
      ]);

      const userId = member.id;
      const userTag = member.user.tag;
      noteModerator(interaction, userId);
      await member.kick(reason);
      await recordModerationAction({
        guildId: interaction.guildId,
        userId,
        moderatorId: interaction.user.id,
        actionType: 'kick',
        reason,
        metadata: {
          dmSent,
          userTag,
        },
      });

      await logAdminCommand(interaction, subcommand, {
        targetId: userId,
        reason,
        metadata: {
          dmSent,
          userTag,
        },
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Tag kirúgva')
            .setDescription([
              `Felhasználó: **${userTag}**`,
              `Felhasználó ID: \`${userId}\``,
              `Indok: ${reason}`,
              `DM értesítés: ${dmSent ? 'Elküldve' : 'Nem sikerült elküldeni'}`,
            ].join('\n')),
        ],
      });
      return;
    }

    if (subcommand === 'kitiltas') {
      const { member } = await resolveTargetMember(interaction);
      if (!await ensureTargetCanBeModerated(interaction, member)) {
        return;
      }
      if (!await ensureMemberPermission(interaction, PermissionFlagsBits.BanMembers, 'Neked nincs `Ban Members` jogosultságod ehhez.')) {
        return;
      }
      if (!await ensureBotPermission(interaction, PermissionFlagsBits.BanMembers, 'A botnak nincs `Ban Members` joga ehhez.')) {
        return;
      }

      const reason = sanitizeReason(interaction.options.getString('indok', true), 'Kitiltás');
      const dmSent = await notifyMember(member, [
        `Végleg kitiltottak a(z) **${interaction.guild.name}** szerverről.`,
        `Indok: ${reason}`,
      ]);

      const userId = member.id;
      const userTag = member.user.tag;
      noteModerator(interaction, userId);
      await member.ban({ reason, deleteMessageSeconds: 0 });

      await Promise.all([
        closeActiveCases({
          guildId: interaction.guildId,
          userId,
          actionType: 'warn',
          moderatorId: interaction.user.id,
          resolutionNote: 'Lezárva kézi kitiltás miatt',
        }),
        closeActiveCases({
          guildId: interaction.guildId,
          userId,
          actionType: 'timeout',
          moderatorId: interaction.user.id,
          resolutionNote: 'Lezárva kézi kitiltás miatt',
        }),
      ]);

      await recordModerationAction({
        guildId: interaction.guildId,
        userId,
        moderatorId: interaction.user.id,
        actionType: 'ban',
        reason,
        metadata: {
          dmSent,
          userTag,
          source: 'manual',
        },
      });

      await logAdminCommand(interaction, subcommand, {
        targetId: userId,
        reason,
        metadata: {
          dmSent,
          userTag,
        },
      });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_EMBED_COLOR)
            .setTitle('Tag kitiltva')
            .setDescription([
              `Felhasználó: **${userTag}**`,
              `Felhasználó ID: \`${userId}\``,
              `Indok: ${reason}`,
              `DM értesítés: ${dmSent ? 'Elküldve' : 'Nem sikerült elküldeni'}`,
            ].join('\n')),
        ],
      });
      return;
    }

    if (subcommand === 'taginfo') {
      const { member } = await resolveTargetMember(interaction);
      if (!member) {
        await interaction.editReply({ content: 'A megadott tag nem található a szerveren.' });
        return;
      }

      const [overview, snapshot] = await Promise.all([
        withTimeout(
          () => getMemberModerationOverview(interaction.guildId, member.id, { recentLimit: 8 }),
          ADMIN_READ_TIMEOUT_MS,
          `Admin taginfo moderation overview (${member.id})`,
        ),
        withTimeout(
          () => getMemberAdminSnapshot(interaction.guild, member),
          ADMIN_READ_TIMEOUT_MS,
          `Admin taginfo snapshot (${member.id})`,
        ),
      ]);
      await logAdminCommand(interaction, subcommand, {
        targetId: member.id,
        metadata: {
          activeWarnCount: overview.warnCount,
          hasActiveTimeout: Boolean(member.communicationDisabledUntilTimestamp ?? overview.activeTimeout?.expiresAt),
          profileLevel: snapshot?.stats?.profileLevel ?? 0,
        },
      });
      await interaction.editReply({
        embeds: [buildModerationOverviewEmbed(member, overview, snapshot)],
      });
      return;
    }

    await interaction.editReply({
      content: 'Ismeretlen admin alparancs.',
    });
  },
};
