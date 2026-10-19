const fs = require('node:fs');
const path = require('node:path');
const {
  ComponentType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

// A 6.000. tag elérésekor kiküldendő bejelentés: a bot teljes körű frissítésének kiemelt újdonságai egy V2-es
// kártyán, a ticketpanel stílusában (fejléckép felül, rövid bevezető, a pontok közé ékelt képek, apró lábléc).
// A képek előre renderelt PNG-k az assets mappában. Ebből dolgozik az /admin bejelentés-6000 és a
// scripts/announce-6000.js is, így a szöveg egy helyen van.

const ASSET_DIR = path.join(__dirname, '..', '..', 'assets');
const BANNER = {
  name: 'announce-6000.png',
  path: path.join(ASSET_DIR, 'announce-6000-banner.png'),
  description: 'Megvan a 6.000',
  hint: 'node scripts/render-banner.js bejelentes',
};
// A kiemelt pontok közé ékelt képek: mindegyik a megnevezett pont után kerül a kártyába.
const INLINE_IMAGES = [
  {
    after: 'SZINT-rangok',
    name: 'szint-skala.png',
    path: path.join(ASSET_DIR, 'szint-skala.png'),
    description: 'SZINT-skála: a SZINT-rangok és a kreditjutalmuk',
    hint: 'node scripts/render-szint-skala.js',
  },
  {
    after: 'Új /bolt',
    name: 'bolt-kinalat.png',
    path: path.join(ASSET_DIR, 'bolt-kinalat.png'),
    description: 'A bolt kínálata: rangkártya-témák, avatárdíszek és gyorsítók árakkal',
    hint: 'a bolt-kép a bot katalógusaiból és kártyarajzolóival készült',
  },
  {
    after: 'Megújult kártyák',
    name: 'kartyak-bemutato.png',
    path: path.join(ASSET_DIR, 'kartyak-bemutato.png'),
    description: 'A megújult kártyák: toplista, rang, kredit, meghívók, szintlépés és bolti témák',
    hint: 'a bemutatókép a bot kártyarajzolóival készült',
  },
];
// Tűznarancs: a szerver bannereinek és a szabályzat/rangválasztó panelnek a kiemelőszíne (selfRoles.js).
const ACCENT_COLOR = 0xf26b1d;

const INTRO = [
  '## Megvan a 6.000!',
  'Köszönjük, hogy itt vagytok! Ennek örömére a bot **teljes körű frissítést** kapott: gyorsabb és biztonságosabb lett, '
    + 'a fejlesztéseknél pedig azt tartottuk szem előtt, ami a legjobban érint titeket.',
].join('\n');

const HIGHLIGHTS = [
  ['⚡', 'Gyorsabb működés', 'A parancsok gyorsabban válaszolnak, az ideiglenes hangcsatornák gyorsabban jönnek létre és tűnnek el.'],
  ['📈', 'Újragondolt XP- és kreditrendszer', 'A chat és a hang együtt adja a profilszinted, és minden szintlépés kreditet ér.'],
  ['🏆', 'SZINT-rangok', 'Minden 5. szinten új SZINT-rang és kiemelt kreditjutalom vár rád.'],
  ['🛒', 'Új /bolt', 'Rangkártya-témák, XP- és kreditgyorsítók, avatárdíszek: a kreditednek mostantól igazi értéke van.'],
  ['🎨', 'Megújult kártyák', 'A /rank, a /toplista, a /kredit, az /invites és a szintlépés-kártyák teljesen új, jobban olvasható dizájnt kaptak.'],
  ['🛡️', 'Biztonság', 'A bot kiszűri a csaló és adathalász linkeket, azonnal lefogja a feltört fiókokat, '
    + 'az új tagok pedig az első napon nem küldhetnek képet vagy linket.'],
];

const CLOSING = 'A célunk, hogy a szerveren töltött időtök minél értékesebb legyen. A fejlesztés nem áll meg!';

// A V2-es üzenet szöveges részeinek együttes korlátja és a komponensek maximális száma.
const LIMITS = { text: 4000, components: 40 };

const text = (content) => new TextDisplayBuilder().setContent(content);
const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large);
const gallery = (image) => new MediaGalleryBuilder().addItems(
  new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription(image.description),
);

// A kiemelt pontok szakaszokra bontva: minden szakasz végén jöhet egy beékelt kép.
function buildSections() {
  const sections = [];
  let lines = [];
  for (const [emoji, label, detail] of HIGHLIGHTS) {
    lines.push(`${emoji} **${label}**\n-# ${detail}`);
    const image = INLINE_IMAGES.find((entry) => entry.after === label) ?? null;
    if (image) {
      sections.push({ text: lines.join('\n'), image });
      lines = [];
    }
  }
  if (lines.length) sections.push({ text: lines.join('\n'), image: null });
  return sections;
}

// A kész üzenet (API-formátumú komponensek + a csatolandó képek), a Discord-limitek ellenőrzésével.
// ping: @everyone sor a kártya fölött (a küldőnek az allowed_mentions-ben is engedélyeznie kell).
function buildAnnouncement({ botName, helpCommand = '/help', timestamp = Date.now(), ping = false }) {
  const sections = buildSections();
  const closing = `${CLOSING}\n-# ${botName} · Minden parancs: ${helpCommand} · <t:${Math.floor(timestamp / 1000)}:D>`;

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addMediaGalleryComponents(gallery(BANNER))
    .addTextDisplayComponents(text(INTRO))
    .addSeparatorComponents(separator());
  for (const section of sections) {
    container.addTextDisplayComponents(text(section.text));
    if (section.image) container.addMediaGalleryComponents(gallery(section.image));
  }
  container.addSeparatorComponents(separator()).addTextDisplayComponents(text(closing));

  const components = [...(ping ? [text('@everyone').toJSON()] : []), container.toJSON()];
  const images = [BANNER, ...sections.filter((section) => section.image).map((section) => section.image)];

  const textLength = (ping ? '@everyone'.length : 0) + INTRO.length + closing.length
    + sections.reduce((sum, section) => sum + section.text.length, 0);
  // A konténer maga is komponens, ahogy a benne lévő minden elem is.
  const componentCount = components.length + container.components.length;
  const problems = [];
  if (textLength > LIMITS.text) problems.push(`Szöveg: ${textLength} > ${LIMITS.text} karakter`);
  if (componentCount > LIMITS.components) problems.push(`Komponensek: ${componentCount} > ${LIMITS.components}`);
  for (const image of images) {
    if (!fs.existsSync(image.path)) problems.push(`Hiányzik a kép: assets/${path.basename(image.path)} (${image.hint})`);
  }
  for (const image of INLINE_IMAGES) {
    if (!HIGHLIGHTS.some(([, label]) => label === image.after)) problems.push(`A(z) ${image.name} képhez nincs „${image.after}” pont.`);
  }

  return { components, images, intro: INTRO, sections, closing, textLength, componentCount, problems };
}

// A bot korábbi bejelentése: V2-es üzenetben a fejléckép nem a csatolmányok között van, hanem a kártya
// képgalériájában, ezért ott keressük. Nyers API-üzenettel és discord.js Message-dzsel is működik.
function isAnnouncementMessage(message, botId) {
  if (message?.author?.id !== botId) return false;
  return (message.components ?? []).some((rawContainer) => {
    const container = typeof rawContainer?.toJSON === 'function' ? rawContainer.toJSON() : rawContainer;
    return (container?.components ?? []).some((child) => (
      child.type === ComponentType.MediaGallery
      && child.items?.some((item) => item.media?.url?.split('?')[0].endsWith(`/${BANNER.name}`))
    ));
  });
}

module.exports = {
  buildAnnouncement,
  isAnnouncementMessage,
};
