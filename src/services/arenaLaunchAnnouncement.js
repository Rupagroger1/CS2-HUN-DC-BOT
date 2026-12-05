// Az 1v1 aréna nyilvános nyitásának és a decemberi versenynek a bejelentése (a tulajdonos kérése, 2026-12-05: „mostmár itt
// az idő, hogy droppoljuk a szervert … vele egyhuzamban menni fog egy verseny is: dec. 26-ig aki a top 3 lesz … Ennek kéne
// egy komoly kiírást, illetve grafikát … Az elején legyen egy összefoglaló felhívás, hogy végre így Mikulásra elkészült a
// saját CS2 1v1 ARÉNA szerverünk … röviden a szerver előnyeit, … ne untass senkit, csak a fontos és izgalmas dolgok”).
//
// Egy Components V2-es kártya: a banner (src/assets/event/arena-verseny-banner.png, a scripts/render-arena-banner.js
// készíti), a nyitás pár sorban, a szerver legjobb részei röviden, a verseny (a három nyeremény, a határidő Discord-
// időbélyeggel), a csatlakozás (konzolparancs) és két gomb (Csatlakozás, Toplista).
//
// Kiküldés: /admin arena verseny-felhivas [csatorna] [ping]. Csatorna nélkül csak a parancs kiadója látja (előnézet);
// csatornával oda megy ki. A ping (@everyone) csak akkor, ha bepipálod (a config szobás próbánál ne pingeljen).
const path = require('node:path');
const fs = require('node:fs');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

const BANNER_PATH = path.join(__dirname, '..', 'assets', 'event', 'arena-verseny-banner.png');
const BANNER_NAME = 'arena-verseny.png';
const ACCENT_COLOR = 0xffc94a;
// A verseny vége: 2026. december 26. 23:59, magyar idő (a tulajdonos döntése).
const CONTEST_END_MS = Date.parse('2026-12-26T23:59:00+01:00');
const END_LABEL = 'december 26., szombat 23:59';
const PRIZES = Object.freeze([
  { medal: '🥇', place: '1.', prize: '★ Paracord Knife | Marble Fade' },
  { medal: '🥈', place: '2.', prize: '★ Specialist Gloves | Marble Fade' },
  { medal: '🥉', place: '3.', prize: 'AWP | Duality' },
]);
const DEFAULT_PAGE_URL = 'https://cs2hun.hu/1v1';
const DEFAULT_CONNECT_URL = 'https://cs2hun.hu/1v1#csatlakozas';
const DEFAULT_LEADERBOARD_URL = 'https://cs2hun.hu/1v1-toplista';

const text = (content) => new TextDisplayBuilder().setContent(content);
const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large);
const unix = (ms) => Math.floor(ms / 1000);

// A szerver címe és a linkek a futó állapotkártyából (src/services/arenaServer.js), ha van; különben az alapok.
function serverInfo(arenaServer = null) {
  let address = '';
  try {
    address = String(arenaServer?.displayAddress ?? '').trim();
  } catch {
    address = '';
  }
  return {
    address,
    pageUrl: arenaServer?.pageUrl || DEFAULT_PAGE_URL,
    connectUrl: arenaServer?.connectUrl || DEFAULT_CONNECT_URL,
    leaderboardUrl: arenaServer?.leaderboardUrl || DEFAULT_LEADERBOARD_URL,
  };
}

function buildTexts({ address, pageUrl } = {}, { endMs = CONTEST_END_MS } = {}) {
  const intro = [
    '# 🎅 HO HO HO, elkészült a saját CS2 1v1 ARÉNÁNK!',
    'Megnyitott a **CS2 HUN saját fejlesztésű 1v1 szervere**: itt minden a gyors, pörgős párbajokról szól, '
      + 'és a legjobbak most skint is visznek haza.',
  ].join('\n');
  const features = [
    '### Miért lesz a kedvenced',
    '⚡ **Nincs várakozás:** a párbaj végén azonnal jön a következő ellenfél, nincs körvége, nincs halott idő.',
    '📈 **Saját ELO és rangok** Silver I-től Global Elite-ig, ranglépés-animációval és élő toplistával.',
    '🎯 **Különleges körök:** noscope, csak fejlövés, kés, Zeus és R8 – sosem ugyanaz.',
    '🔫 **A te fegyvereid:** `!guns`-szal választod ki, mivel játszol, a skinjeid (`!ws`) pedig veled vannak.',
    '⚔️ **Kihívás:** a `/kihívás` paranccsal bárkit kihívhatsz egy párbajsorozatra.',
    '❄️ **Téli pályák** és karácsonyi hangulat az egész szerveren.',
  ].join('\n');
  const prizes = PRIZES.map(({ medal, place, prize }) => `${medal} **${place} hely:** ${prize}`).join('\n');
  const contest = [
    '## 🏆 1v1 ARÉNA VERSENY',
    'A nyitás alkalmából mindenki **0 ELO-ról indul**. Akik a verseny végén az ELO-toplista első három helyén állnak, '
      + 'ezeket a skineket viszik haza:',
    prizes,
    // A határidő fix szöveggel (magyar idő): a Discord-időbélyeg <t:…:F> mindenkinek a saját gépe időzónájában
    // jelenik meg, ezért egy rosszul beállított gépen (2026-12-05, a tulajdonos képernyőjén) december 27. 0:59 lett belőle.
    `⏰ **Vége:** ${END_LABEL} (magyar idő), <t:${unix(endMs)}:R>`,
  ].join('\n');
  const join = [
    '### Csatlakozás',
    address ? `CS2 konzol (~): \`connect ${address}\`` : null,
    `Vagy kattints a **Csatlakozás** gombra, az állás pedig élőben: ${pageUrl.replace(/^https?:\/\//, '')}`,
    '🔗 Kösd össze a Steam-fiókod a `/párosítás` paranccsal, és a Discord-neveddel szerepelsz a toplistán.',
  ].filter(Boolean).join('\n');
  const small = '-# A végeredmény a toplista ELO-sorrendje a verseny végén. Csalás, több fiók vagy megbeszélt párbajok '
    + 'kizárással járnak. Jó játékot, és boldog Mikulást! 🎄';
  return { intro, features, contest, join, small };
}

// A kártya (Components V2). ping: @everyone a kártya elején (csak a bejelentés csatornába, ha a tulajdonos kéri).
function buildAnnouncement({ arenaServer = null, ping = false, endMs = CONTEST_END_MS } = {}) {
  const info = serverInfo(arenaServer);
  const texts = buildTexts(info, { endMs });
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  if (ping) container.addTextDisplayComponents(text('@everyone'));
  container
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_NAME}`).setDescription('1v1 Aréna verseny: Paracord Knife, Specialist Gloves, AWP Duality'),
    ))
    .addTextDisplayComponents(text(texts.intro))
    .addTextDisplayComponents(text(texts.features))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.contest))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.join))
    .addTextDisplayComponents(text(texts.small))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Csatlakozás').setEmoji('🎮').setURL(info.connectUrl),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Toplista').setEmoji('🏆').setURL(info.leaderboardUrl),
    ));
  return {
    components: [container],
    files: [new AttachmentBuilder(fs.readFileSync(BANNER_PATH), { name: BANNER_NAME, description: '1v1 Aréna verseny' })],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: ping ? { parse: ['everyone'] } : { parse: [] },
  };
}

module.exports = {
  BANNER_PATH,
  CONTEST_END_MS,
  PRIZES,
  buildAnnouncement,
  buildTexts,
  serverInfo,
};
