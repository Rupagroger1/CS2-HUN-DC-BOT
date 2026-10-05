// Egyszeri bejelentés a 6.000. tag elérésekor: a bot legfontosabb fejlesztései egy V2-es kártyán, a ticketpanel
// stílusában (fejléckép felül, rövid szöveg, kiemelt fejlesztések, apró lábléc). Élesben csak akkor megy ki,
// amikor a szerver tényleg elérte a 6.000 tagot.
//
// Futtatás:
//   node scripts/announce-6000.js                          -> csak előnézet + Discord-limitek ellenőrzése, nem küld semmit
//   node scripts/announce-6000.js --send                   -> elküldi a kártyát a config szobába (teszt), majd kilép
//   node scripts/announce-6000.js --send --channel <id>    -> elküldi a megadott csatornába (éles)
//
// A fejlécképet előbb le kell renderelni: `node scripts/render-banner.js bejelentes`.
// Küldés csak akkor történik, ha ez a kártya még nincs kint a csatornában (--force: mégis).
//
// Csak REST API (POST /channels/{id}/messages), gateway-kapcsolat nincs, így nem indul második botpéldány.
// A token a helyi .env DISCORD_TOKEN kulcsából jön; ha ott nincs, a Cybrancee panelen futó bot .env-jéből
// olvassa ki, csak memóriába. A tokent semmi nem írja fájlba vagy a konzolra.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dotenv = require('dotenv');
const {
  ComponentType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  REST,
  Routes,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

// Alapból a config szoba (teszt); élesben a --channel adja meg a csatornát.
const TEST_CHANNEL_ID = '1112092321673121792';
const ASSET_DIR = path.join(__dirname, '..', 'assets');
const BANNER_PATH = path.join(ASSET_DIR, 'announce-6000-banner.png');
const BANNER_NAME = 'announce-6000.png';
// A kiemelt pontok közé ékelt képek: mindegyik a megnevezett pont után kerül a kártyába.
const INLINE_IMAGES = [
  {
    after: 'SZINT-rangok',
    path: path.join(ASSET_DIR, 'szint-skala.png'),
    name: 'szint-skala.png',
    description: 'SZINT-skála: a SZINT-rangok és a kreditjutalmuk',
    hint: 'node scripts/render-szint-skala.js',
  },
  {
    after: 'Új /bolt',
    path: path.join(ASSET_DIR, 'bolt-kinalat.png'),
    name: 'bolt-kinalat.png',
    description: 'A bolt kínálata: rangkártya-témák, avatárdíszek és gyorsítók árakkal',
    hint: 'a bolt-kép a bot katalógusaiból és kártyarajzolóival készült',
  },
  {
    after: 'Megújult kártyák',
    path: path.join(ASSET_DIR, 'kartyak-bemutato.png'),
    name: 'kartyak-bemutato.png',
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

// A kiemelt pontok szakaszokra bontva: minden szakasz végén jöhet egy beékelt kép.
function buildTexts({ botName, helpCommand, timestamp }) {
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
  const footer = `-# ${botName} · Minden parancs: ${helpCommand} · <t:${Math.floor(timestamp / 1000)}:D>`;
  return { intro: INTRO, sections, closing: `${CLOSING}\n${footer}` };
}

const textLengthOf = (texts) => texts.intro.length + texts.closing.length
  + texts.sections.reduce((sum, section) => sum + section.text.length, 0);

const gallery = (name, description) => new MediaGalleryBuilder().addItems(
  new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(description),
);

function buildContainer(texts) {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addMediaGalleryComponents(gallery(BANNER_NAME, 'Megvan a 6.000'))
    .addTextDisplayComponents(text(texts.intro))
    .addSeparatorComponents(separator());
  for (const section of texts.sections) {
    container.addTextDisplayComponents(text(section.text));
    if (section.image) container.addMediaGalleryComponents(gallery(section.image.name, section.image.description));
  }
  return container
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.closing))
    .toJSON();
}

// A kártyához csatolt képek, a kártyabeli sorrendben.
function attachedImages(texts) {
  return [
    { name: BANNER_NAME, path: BANNER_PATH, hint: 'node scripts/render-banner.js bejelentes' },
    ...texts.sections.filter((section) => section.image).map((section) => section.image),
  ];
}

function validate(container, texts) {
  const problems = [];
  const textLength = textLengthOf(texts);
  // A konténer maga is komponens, ahogy a benne lévő minden elem is.
  const components = 1 + container.components.length;
  if (textLength > LIMITS.text) problems.push(`Szöveg: ${textLength} > ${LIMITS.text} karakter`);
  if (components > LIMITS.components) problems.push(`Komponensek: ${components} > ${LIMITS.components}`);
  for (const image of attachedImages(texts)) {
    if (!fs.existsSync(image.path)) {
      problems.push(`Hiányzik a kép (${path.relative(process.cwd(), image.path)}): ${image.hint}`);
    }
  }
  const unplaced = INLINE_IMAGES.filter((image) => !HIGHLIGHTS.some(([, label]) => label === image.after));
  for (const image of unplaced) problems.push(`A(z) ${image.name} képhez nincs „${image.after}” pont.`);
  return { problems, textLength, components };
}

// A panelen futó bot .env-jéből olvassa ki a tokent, csak memóriába.
async function readTokenFromPanel() {
  const configDir = path.join(os.homedir(), '.cybrancee');
  const apiKey = fs.readFileSync(path.join(configDir, 'api-key.txt'), 'utf8').trim();
  const config = JSON.parse(fs.readFileSync(path.join(configDir, 'config.json'), 'utf8'));
  const baseUrl = String(config.panelBaseUrl ?? 'https://panel.cybrancee.com').replace(/\/+$/, '');
  const serverId = config.serverId ?? 'ba9c897c';
  const response = await fetch(`${baseUrl}/api/client/servers/${serverId}/files/contents?file=${encodeURIComponent('/.env')}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'text/plain' },
  });
  if (!response.ok) {
    throw new Error(`A panelről nem sikerült beolvasni a .env-et (HTTP ${response.status}).`);
  }
  const token = dotenv.parse(await response.text()).DISCORD_TOKEN?.trim();
  if (!token) {
    throw new Error('A panel .env-jében sincs DISCORD_TOKEN.');
  }
  return token;
}

async function resolveToken() {
  const local = process.env.DISCORD_TOKEN?.trim();
  if (local) return local;
  return readTokenFromPanel();
}

// Kattintható /help a láblécben; ha nem található a parancs, sima szöveg marad.
async function resolveHelpCommand(rest, applicationId, guildId) {
  const routes = [Routes.applicationGuildCommands(applicationId, guildId), Routes.applicationCommands(applicationId)];
  for (const route of routes) {
    const commands = await rest.get(route).catch(() => []);
    const help = commands.find((command) => command.name === 'help');
    if (help) return `</help:${help.id}>`;
  }
  return '/help';
}

// A bot korábbi bejelentése: V2-es üzenetben a fejléckép nem a csatolmányok között van, hanem a kártya
// képgalériájában, ezért ott keressük.
function isAnnouncementMessage(message, botId) {
  if (message.author?.id !== botId) return false;
  return (message.components ?? []).some((container) => (container.components ?? []).some((child) => (
    child.type === ComponentType.MediaGallery
    && child.items?.some((item) => item.media?.url?.split('?')[0].endsWith(`/${BANNER_NAME}`))
  )));
}

function targetChannelId() {
  const index = process.argv.indexOf('--channel');
  if (index === -1) return TEST_CHANNEL_ID;
  const value = process.argv[index + 1]?.trim() ?? '';
  if (!/^\d{17,20}$/.test(value)) {
    throw new Error('A --channel után egy csatorna-azonosító kell.');
  }
  return value;
}

async function send() {
  const channelId = targetChannelId();
  const token = await resolveToken();
  const rest = new REST({ version: '10' }).setToken(token);

  const [bot, channel] = await Promise.all([
    rest.get(Routes.user('@me')),
    rest.get(Routes.channel(channelId)),
  ]);

  const guildId = process.env.GUILD_ID?.trim();
  if (guildId && channel.guild_id !== guildId) {
    throw new Error('A csatorna nem a CS2 HUN szerveren van, nem küldtem el.');
  }

  // Véletlen dupla futtatás ellen: ha a bot már kitette ezt a kártyát, nem küldjük újra.
  const recent = await rest.get(Routes.channelMessages(channelId), { query: new URLSearchParams({ limit: '25' }) });
  const alreadySent = recent.find((message) => isAnnouncementMessage(message, bot.id));
  if (alreadySent && !process.argv.includes('--force')) {
    console.log(`A bejelentés már kint van: https://discord.com/channels/${channel.guild_id}/${channelId}/${alreadySent.id}`);
    console.log('Nem küldtem újra (--force kapcsolóval mégis elküldhető).');
    return;
  }

  const applicationId = process.env.APPLICATION_ID?.trim() || bot.id;
  const helpCommand = await resolveHelpCommand(rest, applicationId, channel.guild_id);
  const texts = buildTexts({ botName: bot.global_name ?? bot.username, helpCommand, timestamp: Date.now() });
  const container = buildContainer(texts);
  const { problems } = validate(container, texts);
  if (problems.length) {
    throw new Error(`Nem küldhető:\n${problems.join('\n')}`);
  }

  const images = attachedImages(texts);
  const message = await rest.post(Routes.channelMessages(channelId), {
    body: {
      flags: MessageFlags.IsComponentsV2,
      components: [container],
      attachments: images.map((image, id) => ({ id, filename: image.name })),
      allowed_mentions: { parse: [] },
    },
    files: images.map((image) => ({ name: image.name, data: fs.readFileSync(image.path), contentType: 'image/png' })),
  });
  console.log(`Elküldve a #${channel.name} csatornába: https://discord.com/channels/${channel.guild_id}/${channelId}/${message.id}`);
}

function preview() {
  const texts = buildTexts({ botName: '(a bot neve)', helpCommand: '/help', timestamp: Date.now() });
  const container = buildContainer(texts);
  const { problems, textLength, components } = validate(container, texts);
  const body = texts.sections
    .map((section) => (section.image ? `${section.text}\n[kép: ${path.relative(process.cwd(), section.image.path)}]` : section.text))
    .join('\n');
  console.log(`[fejléckép: ${path.relative(process.cwd(), BANNER_PATH)}]\n`);
  console.log(`${texts.intro}\n\n───\n${body}\n\n───\n${texts.closing}\n`);
  console.log(`-- limitek: ${textLength}/${LIMITS.text} karakter, ${components}/${LIMITS.components} komponens`);
  if (problems.length) {
    console.error(`\nNem küldhető:\n${problems.join('\n')}`);
    process.exitCode = 1;
  }
}

async function main() {
  if (process.argv.includes('--send')) {
    await send();
    return;
  }
  preview();
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Hiba: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { isAnnouncementMessage };
