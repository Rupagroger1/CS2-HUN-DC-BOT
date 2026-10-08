// A csapatkereső ping-szűrő üzenete (teammateSearchRouter.js): Components V2 kártya, ugyanazzal a hanggal és megjelenéssel,
// mint a többi moderációs üzenet (félkövér címkék, a szín a jelleget mutatja). Csak megjelenítés, a döntés a szűrőé.
//
// Két kézbesítési forma ugyanabból a tartalomból:
//   'dm'      privát üzenet a tagnak (ez az első): a kiszolgáló neve, a csatorna linkje, a törölt üzenet szövege idézve,
//             hogy a megfelelő helyre át tudja másolni. A DM-ben nem működnek a szerepkör-említések, ezért névvel írjuk.
//   'channel' tartalék, ha a privát üzenet nem megy ki (zárt DM): rövid ideig látszó kártya a csatornában, a tag említésével.
//
//   ┃ ### ℹ️ Játékmódok és rangok pingelése
//   ┃ **Kiszolgáló neve**
//   ┃ ────────
//   ┃ Az üzeneted törlésre került, mert játékmód- vagy rangpinget tartalmazott (#csatorna).
//   ┃ **Indok:** a játékmódok és a rangok kézzel nem pingelhetők, csak a `/csapattárs` paranccsal.
//   ┃ **Érintett rang:** @Premier
//   ┃ **Helyes eljárás:** …
//   ┃ **Gyorsan:** `/csapattárs mód:Premier`
//   ┃ ────────
//   ┃ **Az üzeneted:** > idézet
//
// Ha a Discord elutasítja a kártyát, ugyanez a tartalom sima szövegként megy ki (a figyelmeztetés nem maradhat el).
const {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

// Ugyanaz a paletta, mint a moderációs kártyáknál (admin/ui.js).
const COLORS = {
  info: 0x3b82f6,
};

const MAX_ROLES_LISTED = 3;
const MAX_QUOTE_LENGTH = 300;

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

// A törölt üzenet szövege idézetként (a sortörések megmaradnak), hogy a tag át tudja másolni.
function quoteBlock(text) {
  const clean = String(text ?? '').replace(/\r/g, '').trim();
  if (!clean) return null;
  const clipped = clean.length > MAX_QUOTE_LENGTH ? `${clean.slice(0, MAX_QUOTE_LENGTH - 1)}…` : clean;
  return ['**Az üzeneted:**', ...clipped.split('\n').map((row) => `> ${row}`)].join('\n');
}

// Az emlékeztető: a játékmódok és a rangok csak a `/csapattárs` paranccsal pingelhetők.
// `roleIds`: a pingelni próbált rangok, `modeLabels`: az érintett játékmódok nevei (egy mód esetén gyors parancsot is mutat).
function reminderNotice({ authorId, roleIds, modeLabels = [], delivery = 'channel', ctx = {} }) {
  const dm = delivery === 'dm';
  const many = roleIds.length > 1;
  const lines = [
    '**Indok:** a játékmódok és a rangok kézzel nem pingelhetők, csak a `/csapattárs` paranccsal.',
    `**${many ? 'Érintett rangok' : 'Érintett rang'}:** ${roleList(roleIds, delivery, ctx)}`,
    '**Helyes eljárás:** használd a `/csapattárs` parancsot (bárhol működik): megadod, mit keresel, a bot pedig kiírja a hirdetésedet a megfelelő csatornába, és értesíti a megfelelő tagokat.',
  ];
  if (modeLabels.length === 1) lines.push(`**Gyorsan:** \`/csapattárs mód:${modeLabels[0]}\``);

  const reason = 'üzeneted törlésre került, mert játékmód- vagy rangpinget tartalmazott';
  return {
    icon: 'ℹ️',
    title: 'Játékmódok és rangok pingelése',
    color: COLORS.info,
    subtitle: dm && ctx.guildName ? `**${ctx.guildName}**` : null,
    lead: dm
      ? `Az ${reason}${ctx.channelId ? ` (${channelLabel(ctx.channelId, delivery, ctx)})` : ''}.`
      : `<@${authorId}>, az ${reason}.`,
    leadInBody: dm,
    lines,
    quote: dm ? quoteBlock(ctx.quote) : null,
  };
}

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function divider() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);
}

// Components V2 kártya. Csatornában csak a tag kap értesítést; a rangok említése nem pingel.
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
  ].filter(Boolean).join('\n');
  return { content, allowedMentions: { users: authorId ? [authorId] : [], roles: [] } };
}

module.exports = {
  COLORS,
  reminderNotice,
  toCardPayload,
  toPlainPayload,
};
