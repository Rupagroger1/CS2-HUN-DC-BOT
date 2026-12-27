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
//
// 2026-11-29 óta (a tulajdonos kérése, dizájn):
//   - a nyitott és a kész (még élő szobás) kártyán a létszámsáv helyett lobbi-kép (lfgLobbyCard.js: a helyek avatarral, névvel,
//     ranggal), alatta a jelentkezők kattintható listája; ha a kép nem készül el, marad a szöveges sáv;
//   - a lezárt kártya (lejárt, lezárt, lecserélt; a kész csapaté a szobája törlése után) egy tömör, kétsoros összefoglaló, hogy a
//     csatornában az élő keresések legyenek elöl. A nevek a mentett adatból jönnek (a kilépett tag sem „ismeretlen”).
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  escapeMarkdown,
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
  filledSeats,
  joinerCount,
  isRanked,
  memberRankText,
  rangeText,
  roomUrlFor,
  slotBar,
  stillNeeded,
  whenText,
} = require('./lfgModes');
const { premierTier } = require('./premierTiers');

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
    lines.push(isRanked(post.mode) ? `<@${member.id}> · ${memberRankText(member)}` : `<@${member.id}>`);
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
  // A kereséssel együtt nyílt szoba (gombos csapatkereső): ha a kereső közben máshol ül, a hirdetés őt mutatja.
  if (post.status === STATUS.OPEN && post.meta?.roomOpened && post.meta.ownerRoomId) return post.meta.ownerRoomId;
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

// --- Lobbi-kép és tömör archív kártya (2026-11-29) ---

// A lobbi-kép adatai (lfgLobbyCard.renderLobbyCard bemenete). `avatarFor(id)`: a jelentkező avatarjának címe, ha a mentett
// adatban nincs (a régebbi jelentkezéseknél).
function lobbyData(post, { avatarFor = () => null } = {}) {
  const mode = MODES[post.mode];
  const premier = post.mode === 'premier';
  const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
  const slots = [{
    kind: 'owner',
    name: post.meta?.ownerName ?? owner.name ?? 'Kereső',
    avatarUrl: post.meta?.ownerAvatar ?? null,
    rankLabel: owner.rankLabel ?? null,
    premier,
    ranked: isRanked(post.mode),
  }];
  const friends = Math.max(0, post.teamSize - post.wanted - 1);
  for (let index = 0; index < friends; index += 1) slots.push({ kind: 'friend' });
  for (const member of post.members.filter((item) => item.id !== post.ownerId)) {
    slots.push({
      kind: 'member',
      name: member.name ?? 'Jelentkező',
      avatarUrl: member.avatar ?? avatarFor(member.id) ?? null,
      rankLabel: member.rankLabel ?? null,
      premier,
      ranked: isRanked(post.mode),
    });
  }
  while (slots.length < post.teamSize) slots.push({ kind: 'empty' });
  const open = post.status === STATUS.OPEN;
  const need = stillNeeded(post);
  return {
    modeLabel: mode.label,
    headline: open ? `Még ${need} játékos kell` : 'Megvan a csapat!',
    filled: filledSeats(post),
    size: post.teamSize,
    slots: slots.slice(0, post.teamSize),
  };
}

// Kell-e lobbi-kép a kártyára: nyitott keresés, vagy kész csapat, amíg a szobája él (illetve ha nem jött létre: a Kezelés gomb
// miatt a teljes kártya marad).
function wantsLobby(post) {
  return post.status === STATUS.OPEN || (post.status === STATUS.FULL && !post.roomDeletedAt);
}

// Tömör archív kártya: lezárt keresés, vagy kész csapat a szobája törlése után.
function isCompact(post) {
  return isEnded(post) || (post.status === STATUS.FULL && Boolean(post.roomDeletedAt));
}

function plain(name, fallback) {
  return escapeMarkdown(clip(String(name ?? '').trim() || fallback, 32));
}

function compactCard(post, commandMention) {
  const mode = MODES[post.mode];
  const owner = post.members.find((member) => member.id === post.ownerId) ?? {};
  const ownerName = plain(post.meta?.ownerName ?? owner.name, 'Egy tag');
  const headline = HEADLINES[post.status] ?? 'lezárva';
  let first;
  if (post.status === STATUS.FULL) {
    const names = post.members.map((member) => plain(member.id === post.ownerId ? (post.meta?.ownerName ?? member.name) : member.name, 'tag'));
    first = `${mode.emoji} **${mode.label}** · ${headline} · ${filledSeats(post)}/${post.teamSize} · ${names.join(', ')}`;
  } else {
    const range = rangeText(post);
    const joined = joinerCount(post);
    first = `${mode.emoji} **${mode.label}** · ${headline} · ${ownerName} keresése${range ? ` (${range})` : ''}${joined ? ` · ${joined} jelentkezővel` : ''}`;
  }
  const container = new ContainerBuilder().setAccentColor(STATUS_COLORS[post.status] ?? STATUS_COLORS[STATUS.CLOSED]);
  container.addTextDisplayComponents(text(`${first}\n-# ${closedFooter(post)} · Te is csapattársat keresel? Használd: ${commandMention}`));
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

// --- A weboldal „Élő csapatkeresések” része (2026-11-29) ---

// Egy nyitott keresés nyilvános adatai a weboldalra (a /api/live-on át): csak az, ami a nyilvános csatornában is látszik – a
// mód, a létszám, a helyek (név, Discord-avatar, rang, Premiernél a rangtábla sávja), a keresett rang, az időpont és a
// hirdetés linkje. A megjegyzés nem kerül ki (szabad szöveg, a weboldalon nem moderáljuk).
function publicPost(post, { avatarFor = () => null } = {}) {
  const mode = MODES[post.mode];
  const lobby = lobbyData(post, { avatarFor });
  const premier = post.mode === 'premier';
  const avatar = (url) => (typeof url === 'string' && url.startsWith('https://cdn.discordapp.com/') ? url : null);
  const range = post.meta?.range;
  return {
    id: post.id,
    mode: post.mode,
    modeLabel: mode.label,
    ranked: isRanked(post.mode),
    need: stillNeeded(post),
    filled: lobby.filled,
    size: lobby.size,
    slots: lobby.slots.map((slot) => ({
      kind: slot.kind,
      ...(slot.kind === 'owner' || slot.kind === 'member' ? {
        name: clip(String(slot.name ?? ''), 32),
        avatar: avatar(slot.avatarUrl),
        rank: slot.rankLabel ? clip(slot.rankLabel, 40) : null,
        tier: premier && slot.rankLabel ? premierTier(slot.rankLabel)?.key ?? null : null,
      } : {}),
    })),
    range: range && !range.isEverything && range.scope !== 'any' ? clip(String(range.label ?? ''), 40) : null,
    startsAt: post.meta?.whenKind === 'at' && Number(post.meta?.startsAt) ? Number(post.meta.startsAt) : null,
    when: clip(String(post.whenLabel ?? ''), 40) || null,
    createdAt: post.createdAt,
    url: post.messageId ? `https://discord.com/channels/${post.guildId}/${post.channelId}/${post.messageId}` : null,
  };
}

// A hirdetés kártyája. Visszaad: { components, flags } (küldéshez és szerkesztéshez is). A `withAvatar: false` a kereső
// avatarja nélküli változat (tartalék, ha a Discord a bélyegképet nem fogadná el). A `commandMention` a /csapattárs parancs
// említése (kattintható `</csapattars:azonosító>`, ha a bot ismeri az azonosítót).
// `lobbyImageUrl`: a lobbi-kép csatolmányának címe (attachment://…); ha nincs, a szöveges létszámsáv marad.
function buildAdCard(post, { withAvatar = true, commandMention = '`/csapattárs`', lobbyImageUrl = null } = {}) {
  if (isCompact(post)) return compactCard(post, commandMention);
  const mode = MODES[post.mode];
  const meta = post.meta ?? {};
  const open = post.status === STATUS.OPEN;
  const full = post.status === STATUS.FULL;
  const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
  const roomUrl = roomUrlFor(post);

  const headline = open ? `még ${stillNeeded(post)} játékos kell` : (HEADLINES[post.status] ?? '');
  const headerLines = [
    `## ${mode.emoji} ${mode.label} · ${headline}`,
    isRanked(post.mode) ? `<@${post.ownerId}> · ${memberRankText(owner)}` : `<@${post.ownerId}>`,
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

  if (lobbyImageUrl && (open || full)) {
    // A lobbi-kép a létszámot és a helyeket mutatja; alatta a jelentkezők kattintható listája.
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(lobbyImageUrl).setDescription(clip(`${mode.label} csapat: ${filledSeats(post)}/${post.teamSize}`, 100)),
    ));
    const joiners = post.members.filter((item) => item.id !== post.ownerId);
    container.addTextDisplayComponents(text(joiners.length
      ? `**Csapat** · ${filledSeats(post)}/${post.teamSize} · ${joiners.map((member) => `<@${member.id}>`).join(', ')}`
      : `**Csapat** · ${filledSeats(post)}/${post.teamSize}\n-# Még senki nem jelentkezett.`));
  } else if (open || full || joinerCount(post) > 0 || (isEnded(post) && leftJoiners(post).length > 0)) {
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
      // Gombos csapatkereső: a nyitott hirdetésről is egy kattintás a hangszoba.
      ...(post.meta?.roomButton && voiceRoomId(post)
        ? [new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${post.guildId}/${voiceRoomId(post)}`)]
        : []),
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

module.exports = { buildAdCard, durationText, isCompact, leftJoiners, lobbyData, publicPost, voiceRoomId, wantsLobby };
