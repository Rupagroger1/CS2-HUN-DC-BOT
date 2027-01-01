// A csapatkereső nyilvános kártyája Components V2 formában (ugyanaz a megjelenés, mint a ticket- és hírkártyáknál): a hirdetés.
// Csak megjelenítés: a működés az lfgManager.js-ben van, a privát nézetek (kezelés, megerősítések) az lfgViews.js-ben.
//
// A hirdetés felépítése (2026-12-29, a tulajdonos kérése: egységes, letisztult, prémium megjelenés):
//   [ping-sor: a keresett rangok]            (csak amíg nyitott)
//   ┃ [a csapat felállása: a mód neve, a létszám, a helyek avatarral, névvel, ranggal]   (kép, lfgLobbyCard.js)
//   ┃ ### Még N játékos kell
//   ┃ > megjegyzés
//   ┃ Csapat (kattintható nevek) · Keresett rang · Mikor · Steam · Hangszoba
//   ┃ -# Keresés #12 · lejár … (amíg a kereső hangcsatornában ül: „nem jár le”)
//   ┃ [Csatlakozom] [Belépés a hangszobába]      (amiért a kártya van)
//   ┃ [Kilépek] [Kezelés] [Szólj, ha keresnek]   (a többi)
// A kész csapat kártyáján (a tömör változaton is, a kártya törléséig): [Dicséret] (praiseFlow.js).
// Ami a képen látszik (mód, létszám, rangok, ki a kereső), azt a szöveg nem ismétli. Ha a kép nem készül el, a szöveges változat
// jelenik meg: fejléc a móddal és a kereső rangjával, alatta a részletek és a létszámsáv.
//
// Lezárás után (kész csapat, lejárt / lezárt / lecserélt keresés) a kártya archívum: aki visszagörget, lássa, mit kerestek, kik
// csatlakoztak (és kik léptek ki közben), mennyi idő alatt állt össze a csapat, és egy kattintható /csapattárs hívja a
// következő keresőt. A kész csapat kártyáján: „N perc alatt összeállt a csapat”.
//
// Díszítő (alap) emoji nincs a kártyán, a címkék magukért beszélnek; a gombokon a saját ikonkészlet van (lfgIcons.js).
//
// A lezárt kártya (lejárt, lezárt, lecserélt; a kész csapaté a szobája törlése után) tömör összefoglaló, hogy a csatornában az
// élő keresések legyenek elöl (2026-11-29): keskeny képcsík, alatta a kereső vagy a csapat, és mennyi ideig volt kint. A nevek a mentett adatból jönnek (a kilépett tag sem „ismeretlen”).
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
  PRAISE_WINDOW_MS,
  PREFIX,
  STATUS,
  STATUS_COLORS,
  clip,
  expiryText,
  filledSeats,
  friendSeats,
  isFriendJoiner,
  joinerCount,
  isRanked,
  memberRankText,
  rangeText,
  roomUrlFor,
  seatedMates,
  stillNeeded,
  whenText,
} = require('./lfgModes');
const { slotBar, withIcon } = require('./lfgIcons');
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

// A kereső által foglalt helyek, amelyeken még nem tudjuk, ki ül (nincs a csapat szobájában, és nem is jelentkezett).
function absentFriends(post) {
  return Math.max(0, friendSeats(post) - seatedMates(post).length - post.members.filter(isFriendJoiner).length);
}

// A csapat: létszámsáv, a jelentkezők rangokkal, a keresővel lévő haverok; lezárt keresésnél a közben kilépők is.
function teamBlock(post) {
  const lines = [`**Csapat** · ${slotBar(post)}`];
  for (const member of post.members.filter((item) => item.id !== post.ownerId)) {
    lines.push(isRanked(post.mode) ? `<@${member.id}> · ${memberRankText(member)}` : `<@${member.id}>`);
  }
  const mates = seatedMates(post);
  if (mates.length) lines.push(`A szobában vannak: ${mates.map((mate) => `<@${mate.id}>`).join(', ')}`);
  const friends = absentFriends(post);
  if (friends > 0) lines.push(`+${friends} fő már a keresővel van`);
  if (post.status === STATUS.OPEN && joinerCount(post) === 0 && stillNeeded(post) > 0) lines.push('-# Még senki nem jelentkezett.');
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
// `praiseFor(id)`: a tag dicséreteinek száma (praiseStore.js), a felállás képére.
function lobbyData(post, { avatarFor = () => null, praiseFor = () => 0 } = {}) {
  const mode = MODES[post.mode];
  const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
  const slots = [{
    kind: 'owner',
    name: post.meta?.ownerName ?? owner.name ?? 'Kereső',
    avatarUrl: post.meta?.ownerAvatar ?? null,
    rankLabel: owner.rankLabel ?? null,
    ranked: isRanked(post.mode),
    praises: praiseFor(post.ownerId),
  }];
  // Elöl, akik a keresővel vannak (a jelentkezett társak, a szobában ülők, majd a még ismeretlen foglalt helyek), utánuk a
  // jelentkezők, végül akik szabad helyre ültek be a szobába.
  const seat = (kind, member) => ({
    kind,
    name: member.name ?? 'Jelentkező',
    avatarUrl: member.avatar ?? avatarFor(member.id) ?? null,
    rankLabel: member.rankLabel ?? null,
    ranked: isRanked(post.mode),
    praises: praiseFor(member.id),
  });
  const joiners = post.members.filter((item) => item.id !== post.ownerId);
  const friendJoiners = joiners.filter(isFriendJoiner);
  const mates = seatedMates(post);
  const reserved = Math.max(0, friendSeats(post) - friendJoiners.length);
  slots.push(
    ...friendJoiners.map((member) => seat('member', member)),
    ...mates.slice(0, reserved).map((mate) => seat('mate', mate)),
    ...Array.from({ length: absentFriends(post) }, () => ({ kind: 'friend' })),
    ...joiners.filter((member) => !isFriendJoiner(member)).map((member) => seat('member', member)),
    ...mates.slice(reserved).map((mate) => seat('mate', mate)),
  );
  while (slots.length < post.teamSize) slots.push({ kind: 'empty' });
  return {
    mode: post.mode,
    modeLabel: mode.label,
    full: post.status !== STATUS.OPEN || stillNeeded(post) === 0,
    filled: filledSeats(post),
    size: post.teamSize,
    slots: slots.slice(0, post.teamSize),
  };
}

// A kártya képének adatai: nyitott keresésnél és élő szobájú kész csapatnál a felállás, utána a keskeny csík (lfgLobbyCard.js).
function imageData(post, options) {
  // A keskeny csíkon a dicséretek nem látszanak: ott nem is kellenek (a kép így gyorsítótárból jöhet).
  const data = lobbyData(post, isCompact(post) ? { ...options, praiseFor: undefined } : options);
  if (!isCompact(post)) return data;
  const headline = HEADLINES[post.status] ?? 'lezárva';
  return { ...data, archived: true, done: post.status === STATUS.FULL, headline: headline.charAt(0).toLocaleUpperCase('hu-HU') + headline.slice(1) };
}

// Tömör archív kártya: lezárt keresés, vagy kész csapat a szobája törlése után.
function isCompact(post) {
  return isEnded(post) || (post.status === STATUS.FULL && Boolean(post.roomDeletedAt));
}

// A kész csapat kártyáján addig van „Dicséret” gomb, ameddig dicséretet lehet adni (praiseFlow.js).
function canPraise(post) {
  return post.status === STATUS.FULL && post.members.length > 1 && Date.now() - Number(post.closedAt ?? 0) < PRAISE_WINDOW_MS;
}

function praiseButton(post) {
  return withIcon(new ButtonBuilder().setCustomId(`${PREFIX}praise:${post.id}`).setLabel('Dicséret').setStyle(ButtonStyle.Success), 'praise', '👍');
}

function plain(name, fallback) {
  return escapeMarkdown(clip(String(name ?? '').trim() || fallback, 32));
}

function compactCard(post, commandMention, imageUrl) {
  const mode = MODES[post.mode];
  const owner = post.members.find((member) => member.id === post.ownerId) ?? {};
  const ownerName = plain(post.meta?.ownerName ?? owner.name, 'Egy tag');
  const headline = HEADLINES[post.status] ?? 'lezárva';
  // A csíkon látszik a mód és az, hogy mi lett a kereséssel: a szöveg ezeket csak kép nélkül írja ki.
  const intro = imageUrl ? '' : `${mode.emoji} **${mode.label}** · ${headline} · `;
  let first;
  if (post.status === STATUS.FULL) {
    const names = post.members.map((member) => plain(member.id === post.ownerId ? (post.meta?.ownerName ?? member.name) : member.name, 'tag'));
    first = `${intro}${filledSeats(post)}/${post.teamSize} · ${names.join(', ')}`;
  } else {
    const range = rangeText(post);
    const joined = joinerCount(post);
    first = `${intro}${imageUrl ? `**${ownerName} keresése**` : `${ownerName} keresése`}${range ? ` (${range})` : ''}${joined ? ` · ${joined} jelentkezővel` : ''}`;
  }
  const container = new ContainerBuilder().setAccentColor(STATUS_COLORS[post.status] ?? STATUS_COLORS[STATUS.CLOSED]);
  if (imageUrl) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(imageUrl).setDescription(clip(`${mode.label}: ${headline}`, 100)),
    ));
  }
  const praise = canPraise(post);
  const hint = praise ? '\nJó csapattársaid voltak? A **Dicséret** gombbal megdicsérheted őket, később pedig a `/rep` paranccsal.' : '';
  container.addTextDisplayComponents(text(`${first}${hint}\n-# ${closedFooter(post)}\n-# Te is csapattársat keresel? Használd: ${commandMention}`));
  if (praise) container.addActionRowComponents(new ActionRowBuilder().addComponents(praiseButton(post)));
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
    // Aki csak a hangszobában ül, annak a neve és a képe nem kerül ki a weboldalra: ott „A kereső társa”.
    slots: lobby.slots.map((slot) => ({
      kind: slot.kind === 'mate' ? 'friend' : slot.kind,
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

// A kártya gombjai: elöl a csatlakozás és a hangszoba, külön sorban a ritkábban kellők.
function addButtons(container, post) {
  if (post.status === STATUS.OPEN) {
    const primary = new ActionRowBuilder().addComponents(
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}join:${post.id}`).setLabel('Csatlakozom').setStyle(ButtonStyle.Success)
        .setDisabled(stillNeeded(post) === 0), 'join'),
    );
    // Gombos csapatkereső: a nyitott hirdetésről is egy kattintás a hangszoba.
    const room = voiceRoomId(post);
    if (post.meta?.roomButton && room) {
      primary.addComponents(withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link)
        .setURL(`https://discord.com/channels/${post.guildId}/${room}`), 'voice'));
    }
    container.addActionRowComponents(primary, new ActionRowBuilder().addComponents(
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary), 'leave'),
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary), 'manage'),
      // „Szólj, ha keresnek” (lfgAlerts.js): feliratkozás a privát értesítésekre.
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}alerts:${post.id}`).setLabel('Szólj, ha keresnek').setStyle(ButtonStyle.Secondary), 'bell', '🔔'),
    ));
  } else if (post.status === STATUS.FULL) {
    // Kész csapatnál: hangszoba-link; ha nincs (nem jött létre vagy már törlődött), a Kezelés gomb (a kereső ott nyithat újat).
    const roomUrl = roomUrlFor(post);
    const row = new ActionRowBuilder().addComponents(
      roomUrl
        ? withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(roomUrl), 'voice')
        : withIcon(new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary), 'manage'),
    );
    if (canPraise(post)) row.addComponents(praiseButton(post));
    container.addActionRowComponents(row);
  }
}

// A kártya főcíme. A szobában ülőkkel betelt csapat még nem végleges (lfgRoomMates.js).
function needText(post) {
  if (post.status !== STATUS.OPEN) return 'Megvan a csapat!';
  const need = stillNeeded(post);
  return need > 0 ? `Még ${need} játékos kell` : 'Most teli a csapat';
}

// A kép fölé-alá kerülő szöveg: csak az, ami a képen nem látszik.
function addPictured(container, post, lobbyImageUrl) {
  const open = post.status === STATUS.OPEN;
  container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(lobbyImageUrl).setDescription(clip(`${MODES[post.mode].label} csapat: ${filledSeats(post)}/${post.teamSize}`, 100)),
  ));
  const heading = [`### ${needText(post)}`];
  if (open && stillNeeded(post) === 0) heading.push('-# Ha valaki kilép a szobából, újra lehet csatlakozni.');
  if (post.note) heading.push(`> ${post.note}`);
  container.addTextDisplayComponents(text(heading.join('\n')));
  const team = [...new Set([post.ownerId, ...[...post.members, ...seatedMates(post)].map((member) => member.id)])];
  const lines = [`**Csapat:** ${team.map((id) => `<@${id}>`).join(', ')}`];
  if (open) lines.push(...detailLines(post));
  else if (roomUrlFor(post)) lines.push(`**Hangszoba:** <#${post.roomChannelId}>`);
  container.addTextDisplayComponents(text(lines.join('\n')));
}

// A szöveges változat (tartalék, ha a felállás képe nem készült el).
function addPlain(container, post, withAvatar) {
  const mode = MODES[post.mode];
  const meta = post.meta ?? {};
  const open = post.status === STATUS.OPEN;
  const owner = post.members.find((member) => member.id === post.ownerId) ?? { id: post.ownerId };
  const headerLines = [
    `## ${mode.emoji} ${mode.label} · ${open ? needText(post).toLocaleLowerCase('hu-HU') : (HEADLINES[post.status] ?? '')}`,
    isRanked(post.mode) ? `<@${post.ownerId}> · ${memberRankText(owner)}` : `<@${post.ownerId}>`,
  ];
  if (post.note) headerLines.push(`> ${post.note}`);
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
  container.addSeparatorComponents(divider());
  container.addTextDisplayComponents(text(teamBlock(post)));
  if (!open && roomUrlFor(post)) container.addTextDisplayComponents(text(`**Hangszoba:** <#${post.roomChannelId}>`));
  container.addSeparatorComponents(divider());
}

// A hirdetés kártyája. Visszaad: { components, flags } (küldéshez és szerkesztéshez is). A `withAvatar: false` a kereső
// avatarja nélküli változat (tartalék, ha a Discord a bélyegképet nem fogadná el). A `commandMention` a /csapattárs parancs
// említése (kattintható `</csapattars:azonosító>`, ha a bot ismeri az azonosítót).
// `lobbyImageUrl`: a felállás képének címe (attachment://…); ha nincs, a szöveges változat készül.
function buildAdCard(post, { withAvatar = true, commandMention = '`/csapattárs`', lobbyImageUrl = null } = {}) {
  if (isCompact(post)) return compactCard(post, commandMention, lobbyImageUrl);
  const meta = post.meta ?? {};
  const open = post.status === STATUS.OPEN;
  const container = new ContainerBuilder().setAccentColor(open ? MODES[post.mode].color : STATUS_COLORS[post.status]);
  if (lobbyImageUrl) addPictured(container, post, lobbyImageUrl);
  else addPlain(container, post, withAvatar);

  const footer = open ? `Keresés #${post.id} · ${expiryText(post)}` : closedFooter(post);
  // A kész csapat kártyája a következő keresőt is hívja: a parancs-említés egy kattintással elindítja a /csapattárs parancsot.
  const invite = open ? '' : `\n-# Te is csapattársat keresel? Használd: ${commandMention}`;
  container.addTextDisplayComponents(text(`-# ${footer}${invite}`));
  addButtons(container, post);

  const components = [];
  // A ping-sor csak amíg a keresés nyitott; utána a kártya egyedül marad (tisztább archívum).
  if (open && meta.pinged?.length) {
    components.push(text(`🔔 ${meta.pinged.map((id) => `<@&${id}>`).join(' ')}`));
  }
  components.push(container);
  return { components, flags: MessageFlags.IsComponentsV2 };
}

module.exports = { buildAdCard, durationText, imageData, isCompact, leftJoiners, lobbyData, publicPost, voiceRoomId };
