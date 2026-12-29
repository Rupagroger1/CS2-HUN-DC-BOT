// A csapatkereső privát nézetei (csak az adott tag látja): a saját keresés kezelése, a létrehozás és a jelentkezés visszajelzése,
// a megerősítések. Csak megjelenítés: a döntéseket és az adatbázist az lfgManager.js intézi, a nyilvános hirdetés az lfgCard.js-ben van.
//
// Szabályok, hogy a nézetek tiszták és hibamentesek legyenek:
//   - a tagok nevei sima, escape-elt szövegként állnak (az embedben lévő <@azonosító> említés sok kliensen nyers számként látszik);
//   - egy sor (rövid, egyértelmű mondat) egy információ; díszítő emoji nincs, a gombokon a saját ikonkészlet van (lfgIcons.js).
// Menü, lista és kitett panel nincs: a keresést a `/csapattárs mód:…` indítja, a továbbiak a hirdetés gombjain történnek.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
} = require('discord.js');
const {
  MODES,
  PREFIX,
  STATUS,
  clip,
  expiryText,
  isRanked,
  messageUrlFor,
  roomUrlFor,
  stillNeeded,
} = require('./lfgModes');
const { slotBar, withIcon } = require('./lfgIcons');

// Egy lekérdezés alapértelmezett és legfeljebb ennyi hirdetést ad vissza (lásd LfgManager.listPosts).
const MAX_LIST_ENTRIES = 15;

function plainName(value, fallback = 'ismeretlen') {
  const name = String(value ?? '').trim();
  return escapeMarkdown(clip(name || fallback, 32));
}

// --- A saját keresés kezelése ---

// `notice`: az előző művelet eredménye (a panel felett, pl. „✅ Meghosszabbítva”); `bumps`: { used, max }.
function buildManageView(post, { notice = null, bumps = { used: 0, max: 3 } } = {}) {
  const mode = MODES[post.mode];
  const open = post.status === STATUS.OPEN;
  const roomUrl = roomUrlFor(post);
  const adUrl = messageUrlFor(post);
  const room = roomUrl ? post.roomChannelId : (open ? post.meta?.ownerRoomId : null);
  const embed = new EmbedBuilder()
    .setColor(mode.color)
    .setTitle(`Keresés #${post.id}`)
    .setDescription(`${mode.emoji} **${mode.label}**\n${slotBar(post)}${adUrl ? `\n[A hirdetés megnyitása](${adUrl})` : ''}`)
    .addFields({ name: 'Állapot', value: open ? `Nyitott, ${expiryText(post)}` : 'Megvan a csapat', inline: true });
  if (room || !open) embed.addFields({ name: 'Hangszoba', value: room ? `<#${room}>` : 'Jelenleg nincs', inline: true });
  if (open) embed.addFields({ name: 'Újra értesítés', value: `${bumps.used}/${bumps.max} felhasználva`, inline: true });

  const components = [];
  if (open) {
    components.push(new ActionRowBuilder().addComponents(
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}edit:${post.id}`).setLabel('Szerkesztés').setStyle(ButtonStyle.Primary), 'edit', '✏️'),
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}extend:${post.id}`).setLabel('+1 óra').setStyle(ButtonStyle.Secondary), 'clock', '⏱️'),
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}bump:${post.id}`).setLabel('Újra értesít').setStyle(ButtonStyle.Secondary), 'bell', '🔔'),
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}close:${post.id}`).setLabel('Lezárás').setStyle(ButtonStyle.Danger), 'close', '⛔'),
    ));
    // Gombos csapatkereső: az üresen törlődött szoba helyett a kereső bármikor nyithat újat.
    if (post.meta?.roomOpened) {
      components.push(new ActionRowBuilder().addComponents(
        roomUrl
          ? withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(roomUrl), 'voice', '🔊')
          : withIcon(new ButtonBuilder().setCustomId(`${PREFIX}room:${post.id}`).setLabel('Hangszoba nyitása').setStyle(ButtonStyle.Secondary), 'voice', '🔊'),
      ));
    }
    const joiners = post.members.filter((member) => member.id !== post.ownerId);
    if (joiners.length) {
      components.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${PREFIX}kick:${post.id}`)
          .setPlaceholder('Jelentkező eltávolítása')
          .addOptions(joiners.slice(0, 25).map((member) => ({
            label: clip(member.name ?? member.id, 100),
            description: clip(member.rankLabel ?? 'nincs megadott rang', 100),
            value: member.id,
          }))),
      ));
    }
  } else {
    components.push(new ActionRowBuilder().addComponents(
      roomUrl
        ? withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(roomUrl), 'voice', '🔊')
        : withIcon(new ButtonBuilder().setCustomId(`${PREFIX}room:${post.id}`).setLabel('Hangszoba nyitása').setStyle(ButtonStyle.Primary), 'voice', '🔊'),
    ));
  }
  return { content: notice ?? '', embeds: [embed], components };
}

// --- Létrehozás és jelentkezés visszajelzése ---

// A keresés létrejött. `pings`: { allowed, suppressed } (kik kaptak értesítést), `replaced`: a lecserélt régi keresés,
// `notes`: további, rövid megjegyzések (rang beállítása, hangszoba).
// `roomUrl`: a kereséssel együtt nyílt hangszoba linkje (gombos csapatkereső).
// `alerted`: hány feliratkozó kap privát üzenetet; `parallel`: ping nélküli kiírásnál a mód többi nyitott keresésének száma.
function buildCreatedView({ post, pings, replaced = null, notes = [], formatWait, alerted = 0, parallel = null, roomUrl = null }) {
  const mode = MODES[post.mode];
  const lines = [`${mode.emoji} **${mode.label}** · még ${stillNeeded(post)} játékos kell · ${expiryText(post, { self: true })}`];
  if (pings.allowed.length) lines.push(`Értesítve: ${pings.allowed.map((id) => `<@&${id}>`).join(' ')}`);
  const waiting = pings.suppressed.filter((item) => item.reason === 'cooldown');
  if (!pings.allowed.length && waiting.length) {
    // Csendes csatorna: az elmúlt percekben már szóltunk ezeknek a rangoknak, ezért most ping nélkül ment ki.
    const wait = Math.min(...waiting.map((item) => item.remaining));
    const others = parallel ? ` Most még ${parallel} másik ${mode.label}-keresés fut.` : '';
    lines.push(`Ping nélkül ment ki, mert az elmúlt percekben már szóltunk nekik: ${waiting.map((item) => `<@&${item.roleId}>`).join(' ')}.${others} ${formatWait(wait)} múlva a **Kezelés → Újra értesít** gombbal szólhatsz.`);
  }
  if (alerted > 0) lines.push(`${alerted} tag privát üzenetet kap, aki feliratkozott a „Szólj, ha keresnek” értesítésre.`);
  for (const item of pings.allowed.length ? pings.suppressed : pings.suppressed.filter((entry) => entry.reason !== 'cooldown')) {
    const why = item.reason === 'cooldown'
      ? `nemrég már volt pingelve (${formatWait(item.remaining)} múlva lehet újra)`
      : 'a bot nem pingelheti';
    lines.push(`<@&${item.roleId}> nem kapott értesítést: ${why}.`);
  }
  if (!pings.allowed.length && !pings.suppressed.length && !alerted) {
    lines.push('Rang szerinti értesítést nem tudtam küldeni, a hirdetés a csatornában látható.');
  }
  if (replaced) lines.push(`A korábbi keresésedet (#${replaced.id}) lezártam.`);
  lines.push(...notes);

  const embed = new EmbedBuilder().setColor(mode.color).setTitle('Kint van a keresésed').setDescription(lines.join('\n'));
  const buttons = new ActionRowBuilder();
  if (roomUrl) buttons.addComponents(withIcon(new ButtonBuilder().setLabel('Belépés a hangszobába').setStyle(ButtonStyle.Link).setURL(roomUrl), 'voice'));
  const url = messageUrlFor(post);
  if (url) buttons.addComponents(new ButtonBuilder().setLabel('Hirdetés megnyitása').setStyle(ButtonStyle.Link).setURL(url));
  buttons.addComponents(withIcon(new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setStyle(ButtonStyle.Secondary), 'manage', '⚙️'));
  return { content: '', embeds: [embed], components: [buttons] };
}

// --- Megerősítések ---

function buildCloseConfirmView(post, joiners) {
  return {
    content: `A keresésen már **${joiners}** jelentkező van. Biztosan lezárod?`,
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}closeok:${post.id}`).setLabel('Igen, lezárom').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
    )],
  };
}

// `switching`: a tag egy másik keresésből jelentkezik át (a megerősítés után onnan kilép).
function buildJoinConfirmView(post, range, rank, { switching = false } = {}) {
  return {
    content: `Ez a keresés **${range.label}** rangúaknak szól, te viszont **${rank.label}** vagy. Biztosan jelentkezel?`,
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}${switching ? 'switchok' : 'joinok'}:${post.id}`).setLabel('Igen, csatlakozom').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}cancel`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
    )],
  };
}

// A tag már jelentkezett egy másik keresésre: egy kattintással átjelentkezhet (a régiből kilép). `otherRef`: a másik keresés
// azonosítója a hirdetésére mutató linkkel.
function buildSwitchConfirmView(post, otherRef) {
  const mode = MODES[post.mode];
  return {
    content: `Már jelentkeztél egy másik keresésre (${otherRef}). Átjelentkezel ide (${mode.emoji} **${mode.label}**, még ${stillNeeded(post)} játékos kell)? A régiből kilépsz.`,
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      withIcon(new ButtonBuilder().setCustomId(`${PREFIX}switch:${post.id}`).setLabel('Átjelentkezem').setStyle(ButtonStyle.Primary), 'join', '↪️'),
      new ButtonBuilder().setCustomId(`${PREFIX}cancel`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
    )],
  };
}

// --- „Szólj, ha keresnek” ---

// A feliratkozás beállítása (a hirdetés 🔔 gombja). `modes`: a feliratkozott módok, `ranks`: mód -> a tag felismert rangja
// (vagy null), `suggestedMode`: a hirdetés módja (a gyors „Kérem” gombhoz), `notice`: az előző művelet eredménye.
function buildAlertSettingsView({ modes = [], ranks = {}, suggestedMode = null, notice = null, rankHint = 'a rangválasztónál' }) {
  const subscribed = modes.length > 0;
  const lines = [
    'Privát üzenetet küldök, ha a kiválasztott játékmódban **a rangodhoz illő** keresés indul, és épp nem vagy másik keresésben.',
    '-# Legfeljebb 20 percenként egy üzenet, éjjel (0–8 óra) nem jön. Ha a rangodat pingeli a hirdetés, külön üzenet nem jön.',
    '',
    subscribed
      ? `**Most be van kapcsolva:** ${modes.map((mode) => `${MODES[mode].emoji} ${MODES[mode].label}`).join(', ')}`
      : '**Most ki van kapcsolva.**',
  ];
  const missingRank = Object.keys(MODES).filter((mode) => (subscribed ? modes.includes(mode) : mode === suggestedMode) && !ranks[mode] && isRanked(mode));
  if (missingRank.length) {
    lines.push(`${missingRank.map((mode) => MODES[mode].label).join(', ')}: nincs rangod beállítva, így csak a „Bármilyet” keresésekről szólok. Add meg ${rankHint}.`);
  }
  const embed = new EmbedBuilder().setColor(suggestedMode && MODES[suggestedMode] ? MODES[suggestedMode].color : 0x2db56e).setTitle('Szólj, ha keresnek').setDescription(lines.join('\n'));
  const components = [];
  const row = new ActionRowBuilder();
  if (suggestedMode && MODES[suggestedMode] && !modes.includes(suggestedMode)) {
    row.addComponents(withIcon(new ButtonBuilder().setCustomId(`${PREFIX}alerton:${suggestedMode}`).setLabel(`Kérem: ${MODES[suggestedMode].label}`).setStyle(ButtonStyle.Primary), 'bell', '🔔'));
  }
  if (subscribed) {
    row.addComponents(withIcon(new ButtonBuilder().setCustomId(`${PREFIX}alertsoff`).setLabel('Kikapcsolom').setStyle(ButtonStyle.Secondary), 'belloff', '🔕'));
  }
  components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`${PREFIX}alertset`)
    .setPlaceholder('Melyik módokról szóljak?')
    .setMinValues(0)
    .setMaxValues(Object.keys(MODES).length)
    .addOptions(Object.entries(MODES).map(([key, mode]) => ({
      label: mode.label,
      value: key,
      description: clip(!isRanked(key) ? 'Rang nélküli mód: minden keresésről szólok' : ranks[key] ? `Rangod: ${ranks[key].label}` : 'Nincs rangod beállítva: csak a „Bármilyet” keresések', 100),
      default: modes.includes(key),
    })))));
  if (row.components.length) components.unshift(row);
  return { content: notice ?? '', embeds: [embed], components };
}

// A feliratkozónak küldött privát üzenet egy új keresésről (a szerveren kívül, ezért a nevek sima szövegként állnak).
function buildAlertMessage(post) {
  const mode = MODES[post.mode];
  const owner = post.members.find((member) => member.id === post.ownerId) ?? {};
  const ownerName = plainName(post.meta?.ownerName ?? owner.name, 'Egy tag');
  const details = [
    owner.rankLabel ? `Rangja: ${owner.rankLabel}` : null,
    post.meta?.range?.label && !post.meta.range.isEverything ? `Keresett rang: ${post.meta.range.label}` : 'Bármilyen rangot vár',
    post.whenLabel ? `Mikor: ${post.whenLabel}` : null,
  ].filter(Boolean).join(' · ');
  const lines = [
    `**${mode.label}**: ${ownerName} csapattársat keres, még **${stillNeeded(post)}** játékos kell.`,
    details,
  ];
  if (post.note) lines.push(`> ${clip(post.note, 200)}`);
  lines.push('-# Azért kaptad, mert feliratkoztál a „Szólj, ha keresnek” értesítésre. Kikapcsolni bármelyik hirdetés „Szólj, ha keresnek” gombjával tudod.');
  const url = messageUrlFor(post);
  return {
    content: lines.join('\n'),
    components: url ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('Hirdetés megnyitása').setStyle(ButtonStyle.Link).setURL(url),
    )] : [],
  };
}

module.exports = {
  MAX_LIST_ENTRIES,
  buildAlertMessage,
  buildAlertSettingsView,
  buildCloseConfirmView,
  buildCreatedView,
  buildJoinConfirmView,
  buildManageView,
  buildSwitchConfirmView,
  plainName,
};
