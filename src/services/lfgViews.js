// A csapatkereső privát nézetei (csak az adott tag látja): főmenü, nyitott keresések, a saját keresés kezelése, a létrehozás és a
// jelentkezés visszajelzése. Csak megjelenítés: a döntéseket és az adatbázist az lfgManager.js intézi, a nyilvános kártyák az
// lfgCard.js-ben vannak.
//
// Szabályok, hogy a nézetek tiszták és hibamentesek legyenek:
//   - a tagok nevei sima, escape-elt szövegként állnak (az embedben lévő <@azonosító> említés sok kliensen nyers számként látszik);
//   - minden nézetből van út vissza a menübe, nincs „zsákutca” üzenet;
//   - egy sor (rövid, egyértelmű mondat) egy információ.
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
  messageUrlFor,
  roomUrlFor,
  slotBar,
  stillNeeded,
  whenText,
} = require('./lfgModes');

const ACCENT = 0x22c55e;
const MAX_LIST_ENTRIES = 15;
// Az embed leírása legfeljebb 4096 karakter lehet: a lista ennél rövidebbre vágódik (a többi a szűrővel elérhető).
const MAX_LIST_TEXT = 3800;

function plainName(value, fallback = 'ismeretlen') {
  const name = String(value ?? '').trim();
  return escapeMarkdown(clip(name || fallback, 32));
}

// A kereső neve a hirdetésből (a létrehozáskor tárolt név).
function ownerName(post) {
  const owner = post.members?.find((member) => member.id === post.ownerId);
  return plainName(post.meta?.ownerName ?? owner?.name);
}

function link(post) {
  const url = messageUrlFor(post);
  return url ? ` · [ugrás](${url})` : '';
}

function backButton(label = 'Menü') {
  return new ButtonBuilder().setCustomId(`${PREFIX}hub`).setLabel(label).setEmoji('⬅️').setStyle(ButtonStyle.Secondary);
}

function backRow(label) {
  return new ActionRowBuilder().addComponents(backButton(label));
}

function modeButtons() {
  return new ActionRowBuilder().addComponents(
    ...Object.entries(MODES).map(([key, mode]) => new ButtonBuilder()
      .setCustomId(`${PREFIX}start:${key}`)
      .setLabel(mode.label)
      .setEmoji(mode.emoji)
      .setStyle(ButtonStyle.Primary)),
  );
}

// --- Főmenü ---

// `openByMode`: módonként a nyitott keresések száma; `own`: a tag saját (nyitott vagy kész) keresése; `joined`: a keresés,
// amelyre jelentkezett; `tip`: rövid segítség (pl. a rang beállítása); `staff`: adminisztrátornak megjelenik a panel gombja.
function buildHubView({ openByMode, openTotal, own = null, joined = null, tip = null, staff = false }) {
  const active = Object.entries(MODES).filter(([key]) => (openByMode[key] ?? 0) > 0);
  const lines = [
    'Melyik játékmódhoz keresel csapattársat? A bot kiírja a keresésedet, és értesíti a hozzád hasonló rangú tagokat.',
    '',
    active.length
      ? `Nyitott keresések: ${active.map(([key, mode]) => `${mode.emoji} ${mode.label} **${openByMode[key]}**`).join(' · ')}`
      : 'Most nincs nyitott keresés.',
  ];
  if (tip) lines.push('', tip);

  const embed = new EmbedBuilder().setColor(ACCENT).setTitle('🎮 Csapatkereső').setDescription(lines.join('\n'));
  if (own) {
    const state = own.status === STATUS.OPEN
      ? `még ${stillNeeded(own)} játékos kell · lejár <t:${Math.floor(own.expiresAt / 1000)}:R>`
      : 'megvan a csapat';
    embed.addFields({ name: 'A keresésed', value: `${MODES[own.mode].emoji} **${MODES[own.mode].label}** · ${state}${link(own)}` });
  } else if (joined) {
    embed.addFields({
      name: 'Jelentkeztél',
      value: `${MODES[joined.mode].emoji} **${MODES[joined.mode].label}** · ${ownerName(joined)} keresésére${link(joined)}`,
    });
  }

  const viewRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}list`).setLabel(`Nyitott keresések (${openTotal})`).setEmoji('📋').setStyle(ButtonStyle.Secondary),
  );
  if (own || joined) {
    viewRow.addComponents(new ButtonBuilder().setCustomId(`${PREFIX}mine`).setLabel('A keresésem').setEmoji('⚙️').setStyle(ButtonStyle.Secondary));
  }
  const components = [modeButtons(), viewRow];
  if (staff) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}panel`).setLabel('Panel kitétele ebbe a csatornába').setEmoji('📌').setStyle(ButtonStyle.Secondary),
    ));
  }
  return { embeds: [embed], components };
}

// --- Nyitott keresések ---

// A lista szűrőjének állapota a gombok azonosítójában: „mód.0/1” (a mód kulcsa vagy „all”, majd hogy csak a rangnak
// megfelelők látszanak-e).
function listStateArg({ mode, onlyCompatible }) {
  return `${mode ?? 'all'}.${onlyCompatible ? 1 : 0}`;
}

function parseListState(arg) {
  const [modeRaw, flag] = String(arg ?? '').split('.');
  return { mode: Object.hasOwn(MODES, modeRaw) ? modeRaw : null, onlyCompatible: flag === '1' };
}

function listControls({ mode, onlyCompatible }) {
  const filter = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${PREFIX}lfmode:${onlyCompatible ? 1 : 0}`)
      .setPlaceholder('Szűrés játékmódra')
      .addOptions(
        { label: 'Minden játékmód', value: 'all', default: !mode },
        ...Object.entries(MODES).map(([key, item]) => ({ label: item.label, value: key, default: mode === key })),
      ),
  );
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${PREFIX}lfcompat:${listStateArg({ mode, onlyCompatible })}`)
      .setLabel(onlyCompatible ? 'Mind mutatása' : 'Csak a rangomnak megfelelők')
      .setEmoji(onlyCompatible ? '📋' : '🎯')
      .setStyle(onlyCompatible ? ButtonStyle.Success : ButtonStyle.Secondary),
    backButton(),
  );
  return [filter, buttons];
}

// `posts`: a megjelenítendő (már szűrt) nyitott keresések, legfeljebb MAX_LIST_ENTRIES.
function buildListView({ posts, mode, onlyCompatible, viewerId }) {
  const title = `📋 Nyitott keresések${mode ? ` · ${MODES[mode].label}` : ''}${onlyCompatible ? ' · neked való' : ''}`;
  const embed = new EmbedBuilder().setColor(ACCENT).setTitle(title);
  const controls = listControls({ mode, onlyCompatible });

  if (!posts.length) {
    embed.setDescription(onlyCompatible
      ? 'Most nincs a rangodnak megfelelő nyitott keresés. Indíts egyet a menüben.'
      : 'Most nincs nyitott keresés. Légy te az első: indíts egyet a menüben.');
    return { embeds: [embed], components: controls };
  }

  const entries = [];
  let used = 0;
  for (const post of posts) {
    const range = post.meta?.range;
    const rank = range && !range.isEverything && range.scope !== 'any' ? `${range.label} · ` : '';
    const entry = [
      `${MODES[post.mode].emoji} **${MODES[post.mode].label}** · **${ownerName(post)}** · ${slotBar(post)}`,
      `└ ${rank}${whenText(post)}${link(post)}`,
    ].join('\n');
    if (used + entry.length + 1 > MAX_LIST_TEXT) break;
    entries.push({ post, entry });
    used += entry.length + 1;
  }
  const hidden = posts.length - entries.length;
  embed.setDescription(entries.map((item) => item.entry).join('\n'));
  embed.setFooter({
    text: hidden > 0
      ? `Még ${hidden} keresés nem fér ide: szűrj játékmódra. A listából közvetlenül is jelentkezhetsz.`
      : 'A listából közvetlenül is jelentkezhetsz.',
  });

  const joinable = entries.map((item) => item.post).filter((post) => post.ownerId !== viewerId).slice(0, 25);
  const pickRows = joinable.length
    ? [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}pick`)
        .setPlaceholder('Csatlakozás egy kereséshez')
        .addOptions(joinable.map((post) => ({
          label: clip(`${MODES[post.mode].label} · ${post.members.find((m) => m.id === post.ownerId)?.rankLabel ?? 'rang nélkül'} · ${stillNeeded(post)} kell`, 100),
          description: clip(`Kereső: ${String(post.meta?.ownerName ?? 'ismeretlen')}`, 100),
          value: String(post.id),
        }))),
    )]
    : [];
  return { embeds: [embed], components: [...pickRows, ...controls] };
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
    open ? `Állapot: nyitott · lejár <t:${Math.floor(post.expiresAt / 1000)}:R>` : 'Állapot: megvan a csapat',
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
  components.push(backRow());
  return { content: notice ?? '', embeds: [embed], components };
}

// A jelentkezőnek: azon a kereséseken, amelyre jelentkezett (kilépés lehetősége).
function buildJoinedView(post) {
  const embed = new EmbedBuilder()
    .setColor(MODES[post.mode].color)
    .setTitle('Jelentkeztél')
    .setDescription([
      `${MODES[post.mode].emoji} **${MODES[post.mode].label}** · ${ownerName(post)} keresésére · ${slotBar(post)}`,
      post.status === STATUS.OPEN ? `Lejár <t:${Math.floor(post.expiresAt / 1000)}:R>` : 'Megvan a csapat.',
      messageUrlFor(post) ? `[A hirdetés megnyitása](${messageUrlFor(post)})` : null,
    ].filter(Boolean).join('\n'));
  const buttons = new ActionRowBuilder();
  if (post.status === STATUS.OPEN) {
    buttons.addComponents(new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary));
  }
  buttons.addComponents(backButton());
  return { content: '', embeds: [embed], components: [buttons] };
}

// --- Létrehozás és jelentkezés visszajelzése ---

// A keresés létrejött. `pings`: { allowed, suppressed } (kik kaptak értesítést), `replaced`: a lecserélt régi keresés,
// `notes`: további, rövid megjegyzések (rang beállítása, hangszoba).
function buildCreatedView({ post, pings, replaced = null, notes = [], formatWait }) {
  const mode = MODES[post.mode];
  const lines = [`${mode.emoji} **${mode.label}** · még ${stillNeeded(post)} játékos kell · lejár <t:${Math.floor(post.expiresAt / 1000)}:R>`];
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

function buildJoinConfirmView(post, range, rank) {
  return {
    content: `⚠️ Ez a keresés **${range.label}** rangúaknak szól, te viszont **${rank.label}** vagy. Biztosan jelentkezel?`,
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}joinok:${post.id}`).setLabel('Igen, csatlakozom').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}hub`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
    )],
  };
}

module.exports = {
  MAX_LIST_ENTRIES,
  backRow,
  buildCloseConfirmView,
  buildCreatedView,
  buildHubView,
  buildJoinConfirmView,
  buildJoinedView,
  buildListView,
  buildManageView,
  listStateArg,
  modeButtons,
  parseListState,
  plainName,
};
