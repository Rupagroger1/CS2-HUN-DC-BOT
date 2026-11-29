// A csapatkereső privát nézetei (csak az adott tag látja): a saját keresés kezelése, a létrehozás és a jelentkezés visszajelzése,
// a megerősítések. Csak megjelenítés: a döntéseket és az adatbázist az lfgManager.js intézi, a nyilvános hirdetés az lfgCard.js-ben van.
//
// Szabályok, hogy a nézetek tiszták és hibamentesek legyenek:
//   - a tagok nevei sima, escape-elt szövegként állnak (az embedben lévő <@azonosító> említés sok kliensen nyers számként látszik);
//   - egy sor (rövid, egyértelmű mondat) egy információ.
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
  messageUrlFor,
  roomUrlFor,
  slotBar,
  stillNeeded,
} = require('./lfgModes');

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
  const lines = [
    `${mode.emoji} **${mode.label}** · ${slotBar(post)}`,
    open ? `Állapot: nyitott · ${expiryText(post)}` : 'Állapot: megvan a csapat',
  ];
  const room = roomUrl ? post.roomChannelId : (open ? post.meta?.ownerRoomId : null);
  if (room) lines.push(`Hangszoba: <#${room}>`);
  else if (!open) lines.push('Hangszoba: jelenleg nincs');
  if (open) lines.push(`Újra értesítés: ${bumps.used}/${bumps.max} felhasználva`);
  if (adUrl) lines.push(`[A hirdetés megnyitása](${adUrl})`);

  const embed = new EmbedBuilder().setColor(mode.color).setTitle(`⚙️ Keresés #${post.id}`).setDescription(lines.join('\n'));

  const components = [];
  if (open) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}edit:${post.id}`).setLabel('Szerkesztés').setEmoji('✏️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}extend:${post.id}`).setLabel('+1 óra').setEmoji('⏱️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}bump:${post.id}`).setLabel('Újra értesít').setEmoji('🔔').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}close:${post.id}`).setLabel('Lezárás').setEmoji('⛔').setStyle(ButtonStyle.Danger),
    ));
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
        ? new ButtonBuilder().setLabel('Belépés a hangszobába').setEmoji('🔊').setStyle(ButtonStyle.Link).setURL(roomUrl)
        : new ButtonBuilder().setCustomId(`${PREFIX}room:${post.id}`).setLabel('Hangszoba nyitása').setEmoji('🔊').setStyle(ButtonStyle.Primary),
    ));
  }
  return { content: notice ?? '', embeds: [embed], components };
}

// --- Létrehozás és jelentkezés visszajelzése ---

// A keresés létrejött. `pings`: { allowed, suppressed } (kik kaptak értesítést), `replaced`: a lecserélt régi keresés,
// `notes`: további, rövid megjegyzések (rang beállítása, hangszoba).
function buildCreatedView({ post, pings, replaced = null, notes = [], formatWait }) {
  const mode = MODES[post.mode];
  const lines = [`${mode.emoji} **${mode.label}** · még ${stillNeeded(post)} játékos kell · ${expiryText(post, { self: true })}`];
  if (pings.allowed.length) lines.push(`🔔 Értesítve: ${pings.allowed.map((id) => `<@&${id}>`).join(' ')}`);
  for (const item of pings.suppressed) {
    const why = item.reason === 'cooldown'
      ? `nemrég már volt pingelve (${formatWait(item.remaining)} múlva lehet újra)`
      : 'a bot nem pingelheti';
    lines.push(`ℹ️ <@&${item.roleId}> nem kapott értesítést: ${why}.`);
  }
  if (!pings.allowed.length && !pings.suppressed.length) {
    lines.push('ℹ️ Rang szerinti értesítést nem tudtam küldeni, a hirdetés a csatornában látható.');
  }
  if (replaced) lines.push(`🔁 A korábbi keresésedet (#${replaced.id}) lezártam.`);
  lines.push(...notes);

  const embed = new EmbedBuilder().setColor(mode.color).setTitle('✅ Kint van a keresésed').setDescription(lines.join('\n'));
  const buttons = new ActionRowBuilder();
  const url = messageUrlFor(post);
  if (url) buttons.addComponents(new ButtonBuilder().setLabel('Hirdetés megnyitása').setStyle(ButtonStyle.Link).setURL(url));
  buttons.addComponents(new ButtonBuilder().setCustomId(`${PREFIX}manage:${post.id}`).setLabel('Kezelés').setEmoji('⚙️').setStyle(ButtonStyle.Secondary));
  return { content: '', embeds: [embed], components: [buttons] };
}

// --- Megerősítések ---

function buildCloseConfirmView(post, joiners) {
  return {
    content: `⚠️ A keresésen már **${joiners}** jelentkező van. Biztosan lezárod?`,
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
    content: `⚠️ Ez a keresés **${range.label}** rangúaknak szól, te viszont **${rank.label}** vagy. Biztosan jelentkezel?`,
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
      new ButtonBuilder().setCustomId(`${PREFIX}switch:${post.id}`).setLabel('Átjelentkezem').setEmoji('↪️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}cancel`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
    )],
  };
}

module.exports = {
  MAX_LIST_ENTRIES,
  buildCloseConfirmView,
  buildCreatedView,
  buildJoinConfirmView,
  buildManageView,
  buildSwitchConfirmView,
  plainName,
};
