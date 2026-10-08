// A csapatkereső ping-szűrő üzenetei (teammateSearchRouter.js): Components V2 kártya, ugyanazzal a hanggal és megjelenéssel,
// mint a többi moderációs üzenet (⚠️ cím, félkövér címkék, a szín a súlyt jelzi). Csak megjelenítés, a döntés a szűrőé.
//
// Két kézbesítési forma ugyanabból a tartalomból:
//   'dm'      privát üzenet a tagnak (ez az első): a kiszolgáló neve, a csatorna linkje, a törölt üzenet szövege idézve,
//             hogy a megfelelő csatornába át tudja másolni. A DM-ben nem működnek a szerepkör-említések, ezért névvel írjuk.
//   'channel' tartalék, ha a privát üzenet nem megy ki (zárt DM): rövid ideig látszó kártya a csatornában, a tag említésével.
//
//   ┃ ### ⚠️ Nem megfelelő csatorna
//   ┃ **Kiszolgáló neve**
//   ┃ ────────
//   ┃ Az üzeneted törlésre került a csapatkereső szabályai miatt (#csatorna).
//   ┃ **Indok:** ez a rang nem ebben a csatornában pingelhető.
//   ┃ **Rang:** @rang
//   ┃ **Engedélyezett csatorna:** #csatorna
//   ┃ **Helyes eljárás:** …
//   ┃ ────────
//   ┃ **Az üzeneted:** > idézet
//   ┃ ────────
//   ┃ -# Szabályszegések (30 percen belül): ●○○ 1/3 · a 3. szabályszegésnél 1 órás timeout jár.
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
const MAX_QUOTE_LENGTH = 300;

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

// Szerepkör és csatorna a kézbesítéshez illő formában. A DM-ben a <@&id> nem oldódik fel, ott név és hivatkozás van.
function roleLabel(id, delivery, ctx) {
  if (delivery === 'dm') return `**@${ctx.roleName?.(id) ?? 'ismeretlen rang'}**`;
  return `<@&${id}>`;
}

function channelLabel(id, delivery, ctx) {
  if (delivery === 'dm') return `[#${ctx.channelName?.(id) ?? 'csatorna'}](https://discord.com/channels/${ctx.guildId}/${id})`;
  return `<#${id}>`;
}

function roleList(roleIds, delivery, ctx) {
  const listed = roleIds.slice(0, MAX_ROLES_LISTED).map((id) => roleLabel(id, delivery, ctx)).join(' ');
  const rest = roleIds.length - MAX_ROLES_LISTED;
  return rest > 0 ? `${listed} +${rest}` : listed;
}

function readyAt(now, remainingMs) {
  return `<t:${Math.floor((now + remainingMs) / 1000)}:R>`;
}

// A törölt üzenet szövege idézetként (a sortörések megmaradnak), hogy a tag át tudja másolni.
function quoteBlock(text) {
  const clean = String(text ?? '').replace(/\r/g, '').trim();
  if (!clean) return null;
  const clipped = clean.length > MAX_QUOTE_LENGTH ? `${clean.slice(0, MAX_QUOTE_LENGTH - 1)}…` : clean;
  return ['**Az üzeneted:**', ...clipped.split('\n').map((row) => `> ${row}`)].join('\n');
}

// A számláló: tele pontok a szabályszegések, üres pontok a hátralévők.
function strikeFooter(count, { threshold, muteMs }) {
  const filled = Math.min(count, threshold);
  const dots = `${'●'.repeat(filled)}${'○'.repeat(threshold - filled)}`;
  const consequence = count >= threshold
    ? 'a következő szabályszegés timeoutot von maga után'
    : `a ${threshold}. szabályszegésnél ${span(muteMs).adjective} timeout jár`;
  return `Szabályszegések (${span(STRIKE_WINDOW_MS).within}): ${dots} ${filled}/${threshold} · ${consequence}.`;
}

function strikeColor(count, threshold) {
  return count >= threshold - 1 ? COLORS.final : COLORS.warning;
}

// Közös váz: DM-ben a kiszolgáló neve a cím alatt, a bevezető mondat a törzsben; a csatornában a tag említése a fejlécben.
function baseNotice({ icon, color, title, delivery, ctx, authorId, leadDm, leadChannel }) {
  const dm = delivery === 'dm';
  return {
    icon,
    title,
    color,
    subtitle: dm && ctx.guildName ? `**${ctx.guildName}**` : null,
    lead: dm ? leadDm : leadChannel(authorId),
    leadInBody: dm,
    lines: [],
    quote: null,
    footer: null,
  };
}

// A szabályszegés értesítése. `verdict`: a szűrő döntése, `strike`: { count, soft }.
function violationNotice({ authorId, verdict, strike, now, config, delivery = 'channel', ctx = {} }) {
  const notice = baseNotice({
    icon: strike.soft ? 'ℹ️' : '⚠️',
    color: strike.soft ? COLORS.info : strikeColor(strike.count, config.threshold),
    title: '',
    delivery,
    ctx,
    authorId,
    leadDm: `Az üzeneted törlésre került a csapatkereső szabályai miatt${ctx.channelId ? ` (${channelLabel(ctx.channelId, delivery, ctx)})` : ''}.`,
    leadChannel: (id) => `<@${id}>, az üzeneted törlésre került.`,
  });
  notice.footer = strike.soft ? null : strikeFooter(strike.count, config);
  if (delivery === 'dm') notice.quote = quoteBlock(ctx.quote);

  const roles = verdict.roleIds ?? [];
  const many = roles.length > 1;
  const rolesLine = (label) => `**${label}:** ${roleList(roles, delivery, ctx)}`;

  switch (verdict.kind) {
    case 'wrong_channel': {
      const split = verdict.channelIds.length > 1;
      const channels = verdict.channelIds.map((id) => channelLabel(id, delivery, ctx)).join(', ');
      notice.title = 'Nem megfelelő csatorna';
      notice.lines = [
        `**Indok:** ${split
          ? 'a rangok különböző játékmódokhoz tartoznak, és csak a saját csatornájukban pingelhetők'
          : (many ? 'ezek a rangok nem ebben a csatornában pingelhetők' : 'ez a rang nem ebben a csatornában pingelhető')}.`,
        rolesLine(many ? 'Rangok' : 'Rang'),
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
        rolesLine('Rangok'),
        '**Helyes eljárás:** csak a keresett rangot pingeld, vagy használd a `/csapattárs keresés` parancsot: az magától értesíti a megfelelő rangokat.',
      ];
      break;
    case 'shared':
      notice.title = 'A rang nemrég értesítést kapott';
      notice.lines = [
        `**Indok:** a rangot az elmúlt ${span(ROLE_PING_COOLDOWN_MS).during} már pingelték (a csapatkereső hirdetései is számítanak).`,
        rolesLine(many ? 'Rangok' : 'Rang'),
        `**Újra pingelhető:** ${readyAt(now, verdict.remainingMs)}`,
        '**Helyes eljárás:** hirdetést a `/csapattárs keresés` paranccsal adhatsz fel.',
      ];
      break;
    default:
      notice.title = 'Túl gyakori rang-ping';
      notice.lines = [
        `**Indok:** ugyanazt a rangot legfeljebb ${span(USER_PING_COOLDOWN_MS).every} pingelheted.`,
        rolesLine(many ? 'Rangok' : 'Rang'),
        `**Újra pingelhető:** ${readyAt(now, verdict.remainingMs)}`,
      ];
  }
  return notice;
}

// A timeout értesítése (a szabályszegés-számláló betelt). `reason`: a legutóbbi szabályszegés indoka.
function timeoutNotice({ authorId, now, config, reason, delivery = 'channel', ctx = {} }) {
  const mute = span(config.muteMs);
  const notice = baseNotice({
    icon: '🔇',
    color: COLORS.sanction,
    title: 'Timeout',
    delivery,
    ctx,
    authorId,
    leadDm: `A csapatkereső szabályainak ismételt megszegése miatt **${mute.adjective} timeoutot** kaptál.`,
    leadChannel: (id) => `<@${id}>, a csapatkereső szabályainak ismételt megszegése miatt **${mute.adjective} timeoutot** kaptál.`,
  });
  notice.lines = [
    `**Indok:** ${reason ?? `${config.threshold} szabályszegés ${span(STRIKE_WINDOW_MS).within}`}.`,
    `**Időtartam:** ${mute.noun} (lejár ${readyAt(now, config.muteMs)})`,
    `**Szabályszegések:** ${config.threshold}/${config.threshold} (${span(STRIKE_WINDOW_MS).within})`,
  ];
  if (delivery === 'dm') {
    notice.lines.push('**Helyes eljárás:** a rangot a játékmódja csatornájában pingeld, vagy használd a `/csapattárs keresés` parancsot. A szabályok ismételt megszegése további intézkedést vonhat maga után.');
  }
  return notice;
}

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function divider() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);
}

// Components V2 kártya. Csatornában csak a szabályszegő tag kap értesítést; a rangok említése nem pingel.
function toCardPayload(notice, authorId) {
  const container = new ContainerBuilder().setAccentColor(notice.color);
  const header = [`### ${notice.icon} ${notice.title}`];
  if (notice.subtitle) header.push(notice.subtitle);
  if (!notice.leadInBody) header.push(notice.lead);
  container.addTextDisplayComponents(text(header.join('\n')));

  const body = notice.leadInBody ? [notice.lead, '', ...notice.lines] : notice.lines;
  if (body.length) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(body.join('\n')));
  }
  if (notice.quote) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(notice.quote));
  }
  if (notice.footer) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(`-# ${notice.footer}`));
  }
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: authorId ? [authorId] : [], roles: [] },
  };
}

// Tartalék: ugyanaz a tartalom sima szövegként.
function toPlainPayload(notice, authorId) {
  const content = [
    `**${notice.icon} ${notice.title}**`,
    notice.subtitle,
    notice.lead,
    ...notice.lines,
    notice.quote,
    notice.footer ? `-# ${notice.footer}` : null,
  ].filter(Boolean).join('\n');
  return { content, allowedMentions: { users: authorId ? [authorId] : [], roles: [] } };
}

module.exports = {
  COLORS,
  span,
  timeoutNotice,
  toCardPayload,
  toPlainPayload,
  violationNotice,
};
