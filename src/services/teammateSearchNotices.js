// A csapatkereső ping-szűrő üzenetei (teammateSearchRouter.js): Components V2 kártya, ugyanazzal a hanggal és megjelenéssel,
// mint a többi moderációs üzenet (⚠️ cím, félkövér címkék, a szín a súlyt jelzi). Csak megjelenítés, a döntés a szűrőé.
//
//   ┃ ### ⚠️ Nem megfelelő csatorna
//   ┃ @tag, az üzeneted törlésre kerül.
//   ┃ ────────
//   ┃ **Indok:** ez a rang nem ebben a csatornában pingelhető.
//   ┃ **Rang:** @rang
//   ┃ **Engedélyezett csatorna:** #csatorna
//   ┃ **Helyes eljárás:** …
//   ┃ ────────
//   ┃ -# Szabályszegések (30 percen belül): ●●○ 2/3 · a 3. szabályszegésnél 1 órás timeout jár.
//
// Ha a Discord elutasítja a kártyát, ugyanez a tartalom sima szövegként megy ki (a figyelmeztetés nem maradhat el).
const {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');
const {
  ROLE_PING_COOLDOWN_MS,
  STRIKE_WINDOW_MS,
  USER_PING_COOLDOWN_MS,
} = require('./rolePingLedger');

// Ugyanaz a paletta, mint a moderációs kártyáknál (admin/ui.js): sárga a figyelmeztetés, piros a szankció.
const COLORS = {
  info: 0x64748b,
  warning: 0xfacc15,
  final: 0xf97316,
  sanction: 0xf43f5e,
};

const MAX_ROLES_LISTED = 3;

// Időtartam magyar szövegben, a ragokkal: „5 perc” / „30 percenként” / „1 órán belül” / „az elmúlt 5 percben”.
function span(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return {
      adjective: `${hours} órás`,
      noun: `${hours} óra`,
      every: `${hours} óránként`,
      within: `${hours} órán belül`,
      during: `${hours} órában`,
    };
  }
  return {
    adjective: `${minutes} perces`,
    noun: `${minutes} perc`,
    every: `${minutes} percenként`,
    within: `${minutes} percen belül`,
    during: `${minutes} percben`,
  };
}

function roleList(roleIds) {
  const listed = roleIds.slice(0, MAX_ROLES_LISTED).map((id) => `<@&${id}>`).join(' ');
  const rest = roleIds.length - MAX_ROLES_LISTED;
  return rest > 0 ? `${listed} +${rest}` : listed;
}

function readyAt(now, remainingMs) {
  return `<t:${Math.floor((now + remainingMs) / 1000)}:R>`;
}

// A számláló: tele pontok a szabályszegések, üres pontok a hátralévők.
function strikeFooter(count, { threshold, muteMs }) {
  const filled = Math.min(count, threshold);
  const dots = `${'●'.repeat(filled)}${'○'.repeat(threshold - filled)}`;
  const consequence = count >= threshold
    ? 'a következő szabályszegés timeoutot von maga után'
    : `a ${threshold}. szabályszegésnél ${span(muteMs).adjective} timeout jár`;
  return `Szabályszegések (${span(STRIKE_WINDOW_MS).within}): ${dots} ${Math.min(count, threshold)}/${threshold} · ${consequence}.`;
}

function strikeColor(count, threshold) {
  return count >= threshold - 1 ? COLORS.final : COLORS.warning;
}

// A szabályszegés értesítése. `verdict`: a szűrő döntése, `strike`: { count, soft }.
function violationNotice({ authorId, verdict, strike, now, config }) {
  const lead = `<@${authorId}>, az üzeneted törlésre kerül.`;
  const notice = {
    icon: strike.soft ? 'ℹ️' : '⚠️',
    color: strike.soft ? COLORS.info : strikeColor(strike.count, config.threshold),
    lead,
    lines: [],
    footer: strike.soft ? null : strikeFooter(strike.count, config),
  };
  const roles = verdict.roleIds ?? [];
  const many = roles.length > 1;

  switch (verdict.kind) {
    case 'wrong_channel': {
      const split = verdict.channelIds.length > 1;
      const channels = verdict.channelIds.map((id) => `<#${id}>`).join(', ');
      notice.title = 'Nem megfelelő csatorna';
      notice.lines = [
        `**Indok:** ${split
          ? 'a rangok különböző játékmódokhoz tartoznak, és csak a saját csatornájukban pingelhetők'
          : `${many ? 'ezek a rangok nem ebben a csatornában pingelhetők' : 'ez a rang nem ebben a csatornában pingelhető'}`}.`,
        `**${many ? 'Rangok' : 'Rang'}:** ${roleList(roles)}`,
        `**${split ? 'Engedélyezett csatornák' : 'Engedélyezett csatorna'}:** ${channels}`,
        `**Helyes eljárás:** ${split
          ? 'egy üzenetben csak egy játékmód rangját pingeld, a saját csatornájában; hirdetést a `/csapattárs keresés` paranccsal bárhonnan feladhatsz'
          : 'írj a megfelelő csatornába, vagy használd a `/csapattárs keresés` parancsot, amely bárhonnan működik'}.`,
      ];
      break;
    }
    case 'too_many':
      notice.title = 'Túl sok rang egy üzenetben';
      notice.lines = [
        `**Indok:** egy üzenetben legfeljebb ${config.maxRoles} csapatkereső rang pingelhető.`,
        `**Rangok:** ${roleList(roles)}`,
        '**Helyes eljárás:** csak a keresett rangot pingeld, vagy használd a `/csapattárs keresés` parancsot: az magától értesíti a megfelelő rangokat.',
      ];
      break;
    case 'shared':
      notice.title = 'A rang nemrég értesítést kapott';
      notice.lines = [
        `**Indok:** a rangot az elmúlt ${span(ROLE_PING_COOLDOWN_MS).during} már pingelték (a csapatkereső hirdetései is számítanak).`,
        `**${many ? 'Rangok' : 'Rang'}:** ${roleList(roles)}`,
        `**Újra pingelhető:** ${readyAt(now, verdict.remainingMs)}`,
        '**Helyes eljárás:** hirdetést a `/csapattárs keresés` paranccsal adhatsz fel.',
      ];
      break;
    default:
      notice.title = 'Túl gyakori rang-ping';
      notice.lines = [
        `**Indok:** ugyanazt a rangot legfeljebb ${span(USER_PING_COOLDOWN_MS).every} pingelheted.`,
        `**${many ? 'Rangok' : 'Rang'}:** ${roleList(roles)}`,
        `**Újra pingelhető:** ${readyAt(now, verdict.remainingMs)}`,
      ];
  }
  return notice;
}

// A timeout értesítése (a szabályszegés-számláló betelt).
function timeoutNotice({ authorId, dmSent, config }) {
  const mute = span(config.muteMs);
  return {
    icon: '🔇',
    title: 'Timeout',
    color: COLORS.sanction,
    lead: `<@${authorId}>, a csapatkereső szabályainak ismételt megszegése miatt **${mute.adjective} timeoutot** kaptál.`,
    lines: [
      `**Indok:** ${config.threshold} szabályszegés ${span(STRIKE_WINDOW_MS).within}.`,
      `**Időtartam:** ${mute.noun}`,
    ],
    footer: dmSent ? 'A részleteket privát üzenetben elküldtük.' : null,
  };
}

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function divider() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);
}

// Components V2 kártya. Csak a szabályszegő tag kap értesítést; a rangok említése nem pingel.
function toCardPayload(notice, authorId) {
  const container = new ContainerBuilder().setAccentColor(notice.color);
  container.addTextDisplayComponents(text(`### ${notice.icon} ${notice.title}\n${notice.lead}`));
  if (notice.lines.length) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(notice.lines.join('\n')));
  }
  if (notice.footer) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(`-# ${notice.footer}`));
  }
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [authorId], roles: [] },
  };
}

// Tartalék: ugyanaz a tartalom sima szövegként.
function toPlainPayload(notice, authorId) {
  const content = [
    `**${notice.icon} ${notice.title}**`,
    notice.lead,
    ...notice.lines,
    notice.footer ? `-# ${notice.footer}` : null,
  ].filter(Boolean).join('\n');
  return { content, allowedMentions: { users: [authorId], roles: [] } };
}

module.exports = {
  COLORS,
  span,
  timeoutNotice,
  toCardPayload,
  toPlainPayload,
  violationNotice,
};
