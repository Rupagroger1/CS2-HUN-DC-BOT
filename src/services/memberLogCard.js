const {
  formatAgeAdjective,
  formatNumber,
  formatSpan,
  line,
  plainText,
  renderCard,
  stamp,
  toCount,
  toDate,
  userLink,
} = require('./logCardKit');

// Be- és kilépési napló kártyái. Tisztán megjelenítés: minden adatot az esemény pillanatában gyűjt össze a
// memberLogEvents.js, és a log metadata-jában adja át, így a kártya utólag (sorból kiküldve) is ugyanazt mutatja.

const COLORS = {
  join: 0x22c55e,
  leave: 0xef4444,
  kick: 0xf97316,
  ban: 0xbe123c,
  bot: 0x5865f2,
  quarantine: 0xf59e0b,
};

const QUICK_LEAVE_MS = 15 * 60 * 1000;
const NEW_ACCOUNT_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LISTED_ROLES = 8;
const RAID_FLAG_THRESHOLD = 8;

function subjectOf(entry) {
  const meta = entry.metadata ?? {};
  return {
    id: entry.userId,
    name: meta.nickname || meta.globalName || meta.username || null,
    username: meta.username ?? null,
    avatarUrl: meta.avatarUrl ?? null,
  };
}

// A bot által végrehajtott, de adminisztrátor által kért műveletnél az adminisztrátor neve áll itt (memberLogEvents).
function describeExecutor(entry) {
  const meta = entry.metadata ?? {};
  if (meta.automated) return '🤖 automatikus (bot)';
  return entry.executorId ? userLink(entry.executorId, meta.executorName) : 'nem ismert';
}

function describeSource(meta, { withInviterUses }) {
  const code = meta.inviteCode ? `\`discord.gg/${meta.inviteCode}\`` : null;
  const inviter = meta.inviterId ? userLink(meta.inviterId, meta.inviterName) : null;
  const uses = withInviterUses && toCount(meta.inviterUses) > 0
    ? ` · ${formatNumber(meta.inviterUses)} kódhasználat`
    : '';

  switch (meta.joinSourceType) {
    case 'vanity':
      return [line('Forrás', code ? `egyedi link · ${code}` : 'egyedi link')];
    case 'disboard':
      return [line('Forrás', code ? `Disboard szerverlista · ${code}` : 'Disboard szerverlista')];
    case 'expired':
      return [
        line('Meghívó', code ? `${code} (egyszer használatos, azóta lejárt)` : 'egyszer használatos, azóta lejárt'),
        inviter ? line('Meghívta', `${inviter}${uses}`) : null,
      ];
    case 'normal':
      return [
        line('Meghívó', code ?? 'egyéni meghívó'),
        inviter ? line('Meghívta', `${inviter}${uses}`) : null,
      ];
    case 'unknown':
      return [line('Forrás', 'nem azonosítható')];
    default:
      return [];
  }
}

function describeModeration(meta) {
  const total = toCount(meta.modCases);
  if (!total) return null;
  const activeWarns = toCount(meta.modActiveWarns);
  const warns = activeWarns ? ` · ${activeWarns} aktív figyelmeztetés` : '';
  return `📋 **Moderációs előzmény:** ${formatNumber(total)} ügy${warns}`;
}

function describeProfile(meta) {
  const parts = [];
  const level = toCount(meta.profileLevel);
  const messages = toCount(meta.totalMessages);
  const voiceSeconds = toCount(meta.voiceSeconds);
  if (level) parts.push(`${level}. szint`);
  if (messages) parts.push(`${formatNumber(messages)} üzenet`);
  if (voiceSeconds >= 60) parts.push(`${formatSpan(voiceSeconds * 1000)} hangban`);
  return parts.length ? parts.join(' · ') : null;
}

function describeRoles(meta) {
  const roleIds = Array.isArray(meta.roleIds) ? meta.roleIds.filter((id) => /^\d{17,20}$/.test(String(id))) : [];
  if (!roleIds.length) return null;
  const total = Math.max(toCount(meta.roleCount), roleIds.length);
  const shown = roleIds.slice(0, MAX_LISTED_ROLES).map((id) => `<@&${id}>`).join(' ');
  return total > MAX_LISTED_ROLES ? `${shown} +${total - MAX_LISTED_ROLES}` : shown;
}

function buildJoinBody(entry, now) {
  const meta = entry.metadata ?? {};
  const eventAt = toDate(entry.timestamp) ?? new Date(now);
  const createdAt = toDate(meta.accountCreatedAt);

  const details = [
    createdAt ? line('Fiók létrehozva', `${stamp(createdAt, 'D')} (${stamp(createdAt, 'R')})`) : null,
    ...describeSource(meta, { withInviterUses: true }),
    Number.isFinite(meta.memberCount) ? line('Taglétszám', formatNumber(meta.memberCount)) : null,
  ];

  const flags = [];
  const quarantineUntil = toDate(meta.quarantineUntil);
  const accountAgeMs = createdAt ? eventAt.getTime() - createdAt.getTime() : null;
  if (quarantineUntil && accountAgeMs !== null) {
    flags.push(`⚠️ **Friss fiók** – ${formatAgeAdjective(accountAgeMs)}, ezért felfüggesztve; feloldás ${stamp(quarantineUntil, 'R')}`);
  } else if (accountAgeMs !== null && accountAgeMs < NEW_ACCOUNT_MS) {
    flags.push(`🆕 **Új fiók** – ${formatAgeAdjective(accountAgeMs)}`);
  }
  if (meta.spammer) {
    flags.push('🚩 **A Discord spam-gyanúsnak jelölte a fiókot**');
  }
  const previousJoins = toCount(meta.previousJoins);
  if (previousJoins || meta.didRejoin) {
    const parts = [previousJoins ? `${previousJoins + 1}. belépés` : 'korábban már tag volt'];
    const lastLeftAt = toDate(meta.lastLeftAt);
    if (lastLeftAt) parts.push(`legutóbb ${stamp(lastLeftAt, 'R')} lépett ki`);
    const level = toCount(meta.profileLevel);
    if (level) parts.push(`megmaradt ${level}. szint`);
    flags.push(`🔁 **Visszatérő tag** – ${parts.join(' · ')}`);
  }
  const moderation = describeModeration(meta);
  if (moderation) flags.push(moderation);
  if (toCount(meta.raidCount) >= RAID_FLAG_THRESHOLD) {
    flags.push(`🌊 **Tömeges belépés** – ${formatNumber(meta.raidCount)} új tag az elmúlt percben`);
  }

  return { details, flags };
}

function buildLeaveBody(entry, departure) {
  const meta = entry.metadata ?? {};
  const eventAt = toDate(entry.timestamp) ?? new Date();
  const joinedAt = toDate(meta.joinedAt);
  const stayMs = joinedAt ? eventAt.getTime() - joinedAt.getTime() : null;

  const details = [
    joinedAt ? line('Tag volt', `${formatSpan(stayMs)} · ${stamp(joinedAt, 'D')} óta`) : null,
    line('Profil', describeProfile(meta)),
    line('Rangok', describeRoles(meta)),
    ...describeSource(meta, { withInviterUses: false }),
  ];

  if (departure === 'kick' || departure === 'ban') {
    details.push(line(departure === 'kick' ? 'Kirúgta' : 'Kitiltotta', describeExecutor(entry)));
    details.push(line('Indok', plainText(entry.reason) ?? 'nincs megadva'));
  }
  details.push(Number.isFinite(meta.memberCount) ? line('Taglétszám', formatNumber(meta.memberCount)) : null);

  const flags = [];
  if (stayMs !== null && stayMs >= 0 && stayMs < QUICK_LEAVE_MS) {
    flags.push(`⚡ **Gyors távozás** – a belépés utáni ${QUICK_LEAVE_MS / 60_000} percen belül`);
  }
  const boosterSince = toDate(meta.boosterSince);
  if (boosterSince) {
    flags.push(`💎 **Booster volt** – ${stamp(boosterSince, 'D')} óta`);
  }
  const timedOutUntil = toDate(meta.timedOutUntil);
  if (timedOutUntil && timedOutUntil.getTime() > eventAt.getTime()) {
    flags.push(`🔇 **Némítás alatt távozott** – a némítás ${stamp(timedOutUntil, 'R')} járt volna le`);
  }
  const previousLeaves = toCount(meta.previousLeaves);
  if (previousLeaves) {
    flags.push(`🔁 **Ismételt távozás** – ${previousLeaves + 1}. alkalommal ment el`);
  }
  const moderation = describeModeration(meta);
  if (moderation) flags.push(moderation);

  return { details, flags };
}

function buildBanOnlyBody(entry) {
  return {
    details: [
      line('Kitiltotta', describeExecutor(entry)),
      line('Indok', plainText(entry.reason) ?? 'nincs megadva'),
    ],
    flags: entry.metadata?.wasMember ? [] : ['-# Kitiltáskor nem volt a szerveren.'],
  };
}

function buildBotBody(entry, added) {
  const meta = entry.metadata ?? {};
  const label = added ? 'Hozzáadta' : (meta.departure === 'ban' ? 'Kitiltotta' : 'Eltávolította');
  const showExecutor = added || meta.departure === 'kick' || meta.departure === 'ban';
  return {
    details: [
      showExecutor ? line(label, describeExecutor(entry)) : null,
      Number.isFinite(meta.memberCount) ? line('Taglétszám', formatNumber(meta.memberCount)) : null,
    ],
    flags: [],
  };
}

function buildQuarantineBody(entry, now) {
  const meta = entry.metadata ?? {};
  const eventAt = toDate(entry.timestamp) ?? new Date(now);
  const createdAt = toDate(meta.accountCreatedAt);
  const releaseAt = toDate(meta.quarantineUntil);
  return {
    details: [
      createdAt ? line('Fiók kora', `${formatAgeAdjective(eventAt.getTime() - createdAt.getTime())} (${stamp(createdAt, 'D')})`) : null,
      meta.roleId ? line('Kapott rang', `<@&${meta.roleId}>`) : null,
      releaseAt ? line('Automatikus feloldás', `${stamp(releaseAt, 'f')} (${stamp(releaseAt, 'R')})`) : null,
    ],
    flags: [],
  };
}

function resolveCardSpec(entry) {
  const departure = entry.metadata?.departure ?? 'leave';
  switch (entry.action) {
    case 'member_join':
      return { color: COLORS.join, title: '📥 Belépett a szerverre', body: (now) => buildJoinBody(entry, now) };
    case 'member_kick':
      return { color: COLORS.kick, title: '👢 Kirúgták a szerverről', body: () => buildLeaveBody(entry, 'kick') };
    case 'member_leave':
      if (departure === 'kick') return resolveCardSpec({ ...entry, action: 'member_kick' });
      if (departure === 'ban') {
        return { color: COLORS.ban, title: '🔨 Kitiltották a szerverről', body: () => buildLeaveBody(entry, 'ban') };
      }
      return { color: COLORS.leave, title: '📤 Kilépett a szerverről', body: () => buildLeaveBody(entry, 'leave') };
    case 'member_ban':
      // Tag kitiltását a távozási kártya mutatja; ez a nem tag (ID alapján) kitiltottaké.
      return { color: COLORS.ban, title: '🔨 Kitiltva', body: () => buildBanOnlyBody(entry) };
    case 'bot_join':
      return { color: COLORS.bot, title: '🤖 Bot hozzáadva', body: () => buildBotBody(entry, true) };
    case 'bot_leave':
      return { color: COLORS.bot, title: '🤖 Bot eltávolítva', body: () => buildBotBody(entry, false) };
    case 'member_quarantine':
      return { color: COLORS.quarantine, title: '🔒 Felfüggesztve – túl friss fiók', body: (now) => buildQuarantineBody(entry, now) };
    default:
      return null;
  }
}

function buildMemberLogMessage(entry, { now = Date.now() } = {}) {
  if (!entry?.userId) return null;
  const spec = resolveCardSpec(entry);
  if (!spec) return null;
  const { details, flags } = spec.body(now);
  return renderCard({
    color: spec.color,
    title: spec.title,
    subject: subjectOf(entry),
    details,
    flags,
    eventAt: toDate(entry.timestamp),
    now,
  });
}

const MEMBER_CARD_ACTIONS = new Set([
  'member_join', 'member_leave', 'member_kick', 'member_ban', 'bot_join', 'bot_leave', 'member_quarantine',
]);

module.exports = {
  MEMBER_CARD_ACTIONS,
  buildMemberLogMessage,
  formatSpan,
};
