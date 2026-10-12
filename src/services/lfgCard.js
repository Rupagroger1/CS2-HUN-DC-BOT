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
//   ┃ -# Keresés #12 · lejár …
//   ┃ [Csatlakozom] [Kilépek] [Kezelés]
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

// A csapat: létszámsáv, a jelentkezők rangokkal, a keresővel lévő haverok.
function teamBlock(post) {
  const lines = [`**Csapat** · ${slotBar(post)}`];
  for (const member of post.members.filter((item) => item.id !== post.ownerId)) {
    lines.push(`<@${member.id}> · ${memberRankText(member)}`);
  }
  const friends = Math.max(0, post.teamSize - post.wanted - 1);
  if (friends > 0) lines.push(`+${friends} fő már a keresővel van`);
  if (post.status === STATUS.OPEN && joinerCount(post) === 0) lines.push('-# Még senki nem jelentkezett.');
  return lines.join('\n');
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
// avatarja nélküli változat (tartalék, ha a Discord a bélyegképet nem fogadná el).
function buildAdCard(post, { withAvatar = true } = {}) {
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
  if ((open || full) && post.note) headerLines.push(`> ${post.note}`);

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
  }

  if (open || full || joinerCount(post) > 0) {
    container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(text(teamBlock(post)));
  }
  if (full && roomUrl) container.addTextDisplayComponents(text(`**Hangszoba:** <#${post.roomChannelId}>`));

  container.addSeparatorComponents(divider());
  const footer = open
    ? `Keresés #${post.id} · lejár <t:${Math.floor(post.expiresAt / 1000)}:R>`
    : `Keresés #${post.id}${full ? '' : ` · ${CLOSE_REASONS[meta.closeReason] ?? 'lezárva'}`}`;
  container.addTextDisplayComponents(text(`-# ${footer}`));

  if (open) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}join:${post.id}`).setLabel('Csatlakozom').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary),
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

module.exports = { buildAdCard, voiceRoomId };
