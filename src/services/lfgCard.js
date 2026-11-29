// A csapatkereső nyilvános kártyája Components V2 formában (ugyanaz a megjelenés, mint a ticket- és hírkártyáknál): a hirdetés.
// Csak megjelenítés: a működés az lfgManager.js-ben van, a privát nézetek (kezelés, megerősítések) az lfgViews.js-ben.
//
// A hirdetés felépítése (nyitott állapotban):
//   [ping-sor: a keresett rangok]            (csak amíg nyitott)
//   ┃ ## Mód · még N játékos kell     [kereső avatarja]
//   ┃ kereső · rang
//   ┃ > megjegyzés
//   ┃ ────────
//   ┃ Keresett rang · Mikor · Steam · Hangszoba (ahol a kereső épp ül)
//   ┃ ────────
//   ┃ Csapat · 🟩🟩🟩🟩⬛ 4/5, a jelentkezők rangokkal
//   ┃ -# Keresés #12 · lejár … (amíg a kereső hangcsatornában ül: „nem jár le”)
//   ┃ [Csatlakozom] [Kilépek] [Kezelés]
//
// Lezárás után (kész csapat, lejárt / lezárt / lecserélt keresés) a kártya archívum: aki visszagörget, lássa, mit kerestek, kik
// csatlakoztak (és kik léptek ki közben), mennyi idő alatt állt össze a csapat, és egy kattintható /csapattárs hívja a
// következő keresőt. A kész csapat kártyáján: „N perc alatt összeállt a csapat”.
//
// Díszítő (alap) emoji nincs a kártyán, a címkék magukért beszélnek; csak az informatív ikonok maradnak: a mód és a rangok egyedi
// emojija, a létszámsáv és a ping-sor 🔔-je.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const {
  CLOSE_REASONS,
  MODES,
  PREFIX,
  STATUS,
  STATUS_COLORS,
  clip,
  expiryText,
  joinerCount,
  memberRankText,
  rangeText,
  roomUrlFor,
  slotBar,
  stillNeeded,
  whenText,
} = require('./lfgModes');

const HEADLINES = {
  [STATUS.FULL]: 'megvan a csapat!',
  [STATUS.CLOSED]: 'lezárva',
  [STATUS.EXPIRED]: 'lejárt',
  [STATUS.REPLACED]: 'lecserélve',
};

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function divider() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);
}

const MAX_LEFT_SHOWN = 5;

// Időtartam magyarul („3 perc”, „1 óra 5 perc”); egy percen belül null.
function durationText(ms) {
  const minutes = Math.round(Math.max(0, Number(ms) || 0) / 60000);
  if (minutes < 1) return null;
  if (minutes < 60) return `${minutes} perc`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} óra ${rest} perc` : `${hours} óra`;
}

// A keresés ideje a kiírástól a lezárásig (vagy null, ha nem ismert).
function lifetimeMs(post) {
  const created = Number(post.createdAt);
  const closed = Number(post.closedAt);
  return Number.isFinite(created) && created > 0 && Number.isFinite(closed) && closed >= created ? closed - created : null;
}

// Akik jelentkeztek, de a lezárás előtt kiléptek (a kereső által eltávolítottak és a visszatértek nem).
function leftJoiners(post) {
  const present = new Set(post.members.map((member) => member.id));
  const removed = new Set(post.meta?.removed ?? []);
  return Object.keys(post.meta?.leftAt ?? {}).filter((id) => id !== post.ownerId && !present.has(id) && !removed.has(id));
}

// A csapat: létszámsáv, a jelentkezők rangokkal, a keresővel lévő haverok; lezárt keresésnél a közben kilépők is.
function teamBlock(post) {
  const lines = [`**Csapat** · ${slotBar(post)}`];
  for (const member of post.members.filter((item) => item.id !== post.ownerId)) {
    lines.push(`<@${member.id}> · ${memberRankText(member)}`);
  }
  const friends = Math.max(0, post.teamSize - post.wanted - 1);
  if (friends > 0) lines.push(`+${friends} fő már a keresővel van`);
  if (post.status === STATUS.OPEN && joinerCount(post) === 0) lines.push('-# Még senki nem jelentkezett.');
  if (isEnded(post)) {
    const left = leftJoiners(post);
    if (left.length) {
      const shown = left.slice(0, MAX_LEFT_SHOWN).map((id) => `<@${id}>`).join(', ');
      const more = left.length > MAX_LEFT_SHOWN ? ` és még ${left.length - MAX_LEFT_SHOWN} fő` : '';
      lines.push(`-# Közben jelentkezett, de kilépett: ${shown}${more}`);
    }
  }
  return lines.join('\n');
}

// Lezárt (nem nyitott és nem kész) keresés: lejárt, lezárt, lecserélt.
function isEnded(post) {
  return post.status !== STATUS.OPEN && post.status !== STATUS.FULL;
}

// A lezárt kártya lábléce: mi történt és mennyi ideig volt kint; kész csapatnál, mennyi idő alatt állt össze.
function closedFooter(post) {
  const duration = durationText(lifetimeMs(post));
  if (post.status === STATUS.FULL) {
    if (lifetimeMs(post) === null) return `Keresés #${post.id}`;
    return `Keresés #${post.id} · ${duration ? `${duration} alatt` : 'egy percen belül'} összeállt a csapat`;
  }
  const reason = (CLOSE_REASONS[post.meta?.closeReason] ?? 'Lezárva.').replace(/\.$/, '');
  // „35 perc” -> „35 percig”, „2 óra” -> „2 óráig”.
  const until = duration ? duration.replace(/óra$/, 'órá').concat('ig') : null;
  return `Keresés #${post.id} · ${reason}${until ? ` · ${until} volt kint` : ''}`;
}

// A hangszoba, ahol a csapat (vagy a kereső) megtalálható: a csapat szobája, nyitott keresésnél a kereső pillanatnyi szobája.
function voiceRoomId(post) {
  if (post.roomChannelId && !post.roomDeletedAt) return post.roomChannelId;
  return post.status === STATUS.OPEN ? (post.meta?.ownerRoomId ?? null) : null;
}

function detailLines(post) {
  const meta = post.meta ?? {};
  const lines = [];
  const range = rangeText(post);
  if (range) lines.push(`**Keresett rang:** ${range}`);
  lines.push(`**Mikor:** ${whenText(post)}`);
  if (meta.verified) lines.push(`**Steam-fiók szerint:** Faceit ${meta.verified.level}. szint · ${meta.verified.elo} ELO *(nem igazolt)*`);
  const room = voiceRoomId(post);
  if (room) lines.push(`**Hangszoba:** <#${room}>`);
  return lines;
}

// A hirdetés kártyája. Visszaad: { components, flags } (küldéshez és szerkesztéshez is). A `withAvatar: false` a kereső
// avatarja nélküli változat (tartalék, ha a Discord a bélyegképet nem fogadná el). A `commandMention` a /csapattárs parancs
// említése (kattintható `</csapattars:azonosító>`, ha a bot ismeri az azonosítót).
function buildAdCard(post, { withAvatar = true, commandMention = '`/csapattárs`' } = {}) {
  const mode = MODES[post.mode];
  const meta = post.meta ?? {};
  const open = post.status === STATUS.OPEN;
  const full = post.status === STATUS.FULL;
  const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
  const roomUrl = roomUrlFor(post);

  const headline = open ? `még ${stillNeeded(post)} játékos kell` : (HEADLINES[post.status] ?? '');
  const headerLines = [
    `## ${mode.emoji} ${mode.label} · ${headline}`,
    `<@${post.ownerId}> · ${memberRankText(owner)}`,
  ];
  if (post.note) headerLines.push(`> ${post.note}`);

  const container = new ContainerBuilder().setAccentColor(open ? mode.color : (STATUS_COLORS[post.status] ?? STATUS_COLORS[STATUS.CLOSED]));

  if (meta.ownerAvatar && withAvatar) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(text(headerLines.join('\n')))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(meta.ownerAvatar).setDescription(clip(meta.ownerName ?? 'A kereső', 100))));
  } else {
    container.addTextDisplayComponents(text(headerLines.join('\n')));
  }

  if (open) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(detailLines(post).join('\n')));
  } else if (!full && rangeText(post)) {
    // Az archívumban is látszik, kiket vártak.
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(`**Keresett rang:** ${rangeText(post)}`));
  }

  if (open || full || joinerCount(post) > 0 || (isEnded(post) && leftJoiners(post).length > 0)) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(teamBlock(post)));
  }
  if (full && roomUrl) container.addTextDisplayComponents(text(`**Hangszoba:** <#${post.roomChannelId}>`));

  container.addSeparatorComponents(divider());
  const footer = open ? `Keresés #${post.id} · ${expiryText(post)}` : closedFooter(post);
  // A lezárt kártya a következő keresőt is hívja: a parancs-említés egy kattintással elindítja a /csapattárs parancsot.
  const invite = open ? '' : `\n-# Te is csapattársat keresel? Használd: ${commandMention}`;
  container.addTextDisplayComponents(text(`-# ${footer}${invite}`));

  if (open) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}join:${post.id}`).setLabel('Csatlakozom').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary),
      // „Szólj, ha keresnek” (lfgAlerts.js): feliratkozás a privát értesítésekre.
      new ButtonBuilder().setCustomId(`${PREFIX}alerts:${post.id}`).setLabel('Szólj, ha keresnek').setEmoji('🔔').setStyle(ButtonStyle.Secondary),
    ));
  } else if (full) {
    // Kész csapatnál: hangszoba-link; ha nincs (nem jött létre vagy már törlődött), a Kezelés gomb (a kereső ott nyithat újat).
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      roomUrl
        ? new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(roomUrl)
        : new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary),
    ));
  }

  const components = [];
  // A ping-sor csak amíg a keresés nyitott; utána a kártya egyedül marad (tisztább archívum).
  if (open && meta.pinged?.length) {
    components.push(text(`🔔 ${meta.pinged.map((id) => `<@&${id}>`).join(' ')}`));
  }
  components.push(container);
  return { components, flags: MessageFlags.IsComponentsV2 };
}

module.exports = { buildAdCard, durationText, leftJoiners, voiceRoomId };
