// A 6.000 tagos bejelentés helyi előnézete és tesztküldése. Élesben az /admin bejelentés-6000 parancs küldi ki;
// a kártya tartalma mindkettőnél a src/services/milestoneAnnouncement.js-ből jön.
//
// Futtatás:
//   node scripts/announce-6000.js                          -> csak előnézet + Discord-limitek ellenőrzése, nem küld semmit
//   node scripts/announce-6000.js --send                   -> elküldi a kártyát a config szobába (teszt), majd kilép
//   node scripts/announce-6000.js --send --channel <id>    -> elküldi a megadott csatornába
//
// Küldés csak akkor történik, ha ez a kártya még nincs kint a csatornában (--force: mégis).
//
// Csak REST API (POST /channels/{id}/messages), gateway-kapcsolat nincs, így nem indul második botpéldány.
// A token a helyi .env DISCORD_TOKEN kulcsából jön; ha ott nincs, a Cybrancee panelen futó bot .env-jéből
// olvassa ki, csak memóriába. A tokent semmi nem írja fájlba vagy a konzolra.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dotenv = require('dotenv');
const { MessageFlags, REST, Routes } = require('discord.js');
const { buildAnnouncement, isAnnouncementMessage } = require('../src/services/milestoneAnnouncement');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

// Alapból a config szoba (teszt); a --channel adja meg a másik csatornát.
const TEST_CHANNEL_ID = '1112092321673121792';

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
  const announcement = buildAnnouncement({ botName: bot.global_name ?? bot.username, helpCommand });
  if (announcement.problems.length) {
    throw new Error(`Nem küldhető:\n${announcement.problems.join('\n')}`);
  }

  const message = await rest.post(Routes.channelMessages(channelId), {
    body: {
      flags: MessageFlags.IsComponentsV2,
      components: announcement.components,
      attachments: announcement.images.map((image, id) => ({ id, filename: image.name })),
      allowed_mentions: { parse: [] },
    },
    files: announcement.images.map((image) => ({ name: image.name, data: fs.readFileSync(image.path), contentType: 'image/png' })),
  });
  console.log(`Elküldve a #${channel.name} csatornába: https://discord.com/channels/${channel.guild_id}/${channelId}/${message.id}`);
}

function preview() {
  const announcement = buildAnnouncement({ botName: '(a bot neve)' });
  const body = announcement.sections
    .map((section) => (section.image ? `${section.text}\n[kép: assets/${path.basename(section.image.path)}]` : section.text))
    .join('\n');
  console.log(`[fejléckép: assets/${path.basename(announcement.images[0].path)}]\n`);
  console.log(`${announcement.intro}\n\n───\n${body}\n\n───\n${announcement.closing}\n`);
  console.log(`-- limitek: ${announcement.textLength}/4000 karakter, ${announcement.componentCount}/40 komponens`);
  if (announcement.problems.length) {
    console.error(`\nNem küldhető:\n${announcement.problems.join('\n')}`);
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

main().catch((error) => {
  console.error(`Hiba: ${error.message}`);
  process.exitCode = 1;
});
