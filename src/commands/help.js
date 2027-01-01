const {
  SlashCommandBuilder,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ThumbnailBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ApplicationCommandOptionType,
} = require('discord.js');

// A /help nem saját súgót épít, hanem a weboldal parancsoldalára irányít, ahol minden parancs részletesen le van írva
// (website/data/commands.json). Egy konkrét parancsnál a megfelelő kártyára ugrik: a horgony a parancs ékezet nélküli neve.
const WEBSITE_COMMANDS_URL = 'https://cs2hun.hu/parancsok';
const ACCENT_COLOR = 0xffb41f;
// A bot profilképe a weboldalról, ha a Discordról nem érhető el.
const FALLBACK_AVATAR_URL = 'https://cs2hun.hu/img/bot/robot-224.webp';

// Adminoknak (és a Támogatóknak) szóló parancsok: ezek szándékosan nincsenek a weboldalon, nekik nincs link.
const STAFF_COMMANDS = new Map([
  ['admin', 'Admin parancs, csak az adminok használhatják, ezért nincs a weboldalon.'],
  ['csapatkereso', 'Admin parancs, csak az adminok használhatják, ezért nincs a weboldalon.'],
  ['nyeremenyjatek', 'Csak a Támogatók és az adminok használhatják, ezért nincs a weboldalon. A poszt a nyereményjáték-szobába kerül.'],
]);

const COMMAND_NAME_ALIASES = new Map([
  ['inventar', 'lada-nyitas'],
  ['inventory', 'lada-nyitas'],
  // A 2026-11-18-i szűrés: a megszűnt parancsok nevére keresve az jön fel, ahová beolvadtak.
  ['raktar', 'lada-nyitas'],
  ['kredit-rangsor', 'toplista'],
  ['meghivo-toplista', 'toplista'],
  ['invites-top', 'toplista'],
  ['event-toplista', 'toplista'],
  // 2026-11-18: az /aktivitás és a /szerver-infó a /szerver füleire került.
  ['szerver-info', 'szerver'],
  ['aktivitas', 'szerver'],
  ['statisztika', 'szerver'],
  // 2026-11-18: a /rank és a /kredit a /profil lett (egy kártyán).
  ['rank', 'profil'],
  ['kredit', 'profil'],
  ['ping', 'admin'],
  // 2026-11-18: az /1v1 megszűnt (állapot, toplista, profil a cs2hun.hu/1v1 oldalon); a párbaj kreditre a /kihívás.
  ['1v1', 'kihivas'],
  ['lootbox', 'lada-nyitas'],
  ['kredit-info', 'profil'],
  // A korábbi önálló admin parancsok nevére keresve is az /admin jön fel.
  ['penzmod', 'admin'],
  ['torles', 'admin'],
  ['ticket-panel', 'admin'],
  ['ticket-torles', 'admin'],
  ['felfuggesztes-felold', 'admin'],
  ['resetxp', 'admin'],
  ['addxp', 'admin'],
  ['nyeremenyjatek-uj', 'admin'],
  ['nyeremenyjatek-ujrasorsol', 'admin'],
  ['nyeremenyjatek-jelentkezok', 'admin'],
  ['cs2-frissites-teszt', 'admin'],
  // 2026-10-03 óta újra /invites; a korábbi magyar nevével is megtalálható.
  ['meghivok', 'invites'],
  // A /támogatás a gyakori angol és magyar szavakra is előjön.
  ['patreon', 'tamogatas'],
  ['donate', 'tamogatas'],
  ['adomany', 'tamogatas'],
  // A /skinkvíz a „kvíz” szóra is előjön.
  ['kviz', 'skinkviz'],
  ['skinquiz', 'skinkviz'],
  // A /párosítás (Steam-összekötés) a „steam”, „összekötés”, „link” szavakra is előjön.
  ['steam', 'parositas'],
  ['osszekotes', 'parositas'],
  ['link', 'parositas'],
  // A /rep (csapattárs dicsérete) a magyar és az ismert angol szavakra is előjön.
  ['dicseret', 'rep'],
  ['dicser', 'rep'],
  ['karma', 'rep'],
  ['reputacio', 'rep'],
]);

function normalizeText(value, fallback = '') {
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : fallback;
}

function truncateText(value, maxLength) {
  if (typeof value !== 'string') {
    return '';
  }
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function foldText(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, "").toLowerCase();
}

function normalizeCommandLookup(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return foldText(value.trim().replace(/^\//, ''))
    .replace(/[–—]+/g, '-')
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-');
}

// Alparancs vagy opció magyar neve (ha van), különben a belső neve.
function localizedName(entry) {
  return entry?.name_localizations?.hu ?? entry?.name;
}

function hasSubcommands(options) {
  return options.some((option) => (
    option.type === ApplicationCommandOptionType.Subcommand
    || option.type === ApplicationCommandOptionType.SubcommandGroup
    || option.type === 1
    || option.type === 2
  ));
}

function buildUsage(command) {
  const options = command.options ?? [];
  if (!options.length) {
    return `/${command.displayName}`;
  }
  if (hasSubcommands(options)) {
    return `/${command.displayName} <parancs>`;
  }
  const parts = options.map((option) => (option.required ? `<${localizedName(option)}>` : `[${localizedName(option)}]`));
  return `/${command.displayName} ${parts.join(' ')}`.trim();
}

function getWebsiteCommandUrl(command) {
  const slug = foldText(command?.displayName).replace(/[^a-z0-9-]+/g, '-');
  return slug ? `${WEBSITE_COMMANDS_URL}#${slug}` : WEBSITE_COMMANDS_URL;
}

function getCommandsFromClient(client) {
  const entries = [];

  for (const command of client.commands?.values?.() ?? []) {
    try {
      if (!command?.data || typeof command.data.toJSON !== 'function') {
        continue;
      }

      const raw = command.data.toJSON();
      const baseName = normalizeText(raw?.name);
      if (!baseName) {
        continue;
      }

      const localizedHu = raw?.name_localizations?.hu
        ?? raw?.nameLocalizations?.hu
        ?? raw?.nameLocalizations?.get?.('hu');
      const displayName = normalizeText(localizedHu ?? baseName);
      const lookupKeys = new Set([
        normalizeCommandLookup(baseName),
        normalizeCommandLookup(displayName),
      ]);

      for (const [alias, target] of COMMAND_NAME_ALIASES.entries()) {
        if (target === baseName) {
          lookupKeys.add(normalizeCommandLookup(alias));
        }
      }

      entries.push({
        name: baseName,
        displayName,
        description: normalizeText(raw?.description, 'Nincs leírás.'),
        options: Array.isArray(raw?.options) ? raw.options : [],
        staffNote: STAFF_COMMANDS.get(baseName) ?? null,
        lookupKeys: [...lookupKeys].filter(Boolean),
      });
    } catch {
      // skip malformed command export
    }
  }

  return entries.sort((a, b) => a.displayName.localeCompare(b.displayName, 'hu'));
}

function findCommandByLookup(commands, lookupValue) {
  return commands.find((command) => command.lookupKeys.includes(lookupValue)) ?? null;
}

function getBotAvatarUrl(client) {
  return client?.user?.displayAvatarURL?.({ size: 128 }) ?? client?.user?.displayAvatarURL?.() ?? FALLBACK_AVATAR_URL;
}

function buildHeader(client, title, body) {
  return new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(title),
      new TextDisplayBuilder().setContent(body),
    )
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(getBotAvatarUrl(client)).setDescription('CS2 HUN'));
}

function buildLinkRow(label, url) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label),
  );
}

function separator() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
}

function buildOverviewPayload(client) {
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  container.addSectionComponents(buildHeader(
    client,
    '## 📖 A bot parancsai a weboldalon',
    'Minden parancs használata, példák, szabályok és árak egy helyen: kereshető és kategóriákra bontott.',
  ));
  container.addSeparatorComponents(separator());
  container.addActionRowComponents(buildLinkRow('Összes parancs megnyitása', WEBSITE_COMMANDS_URL));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    '-# Egy konkrét parancsra: `/help parancs:rank` – a hozzá tartozó leírást nyitja meg.',
  ));
  return container;
}

function buildCommandPayload(command, client) {
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  container.addSectionComponents(buildHeader(
    client,
    `## 📖 /${command.displayName}`,
    truncateText(command.description, 300),
  ));
  container.addSeparatorComponents(separator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `**Használat**\n\`${truncateText(buildUsage(command), 180)}\``,
  ));
  container.addSeparatorComponents(separator());
  if (command.staffNote) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${command.staffNote}`));
  } else {
    container.addActionRowComponents(buildLinkRow('Részletes leírás a weboldalon', getWebsiteCommandUrl(command)));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '-# Használat, példák és szabályok a weboldalon.',
    ));
  }
  return container;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('A bot parancsai részletesen a weboldalon: használat, példák, szabályok.')
    .addStringOption((option) => option
      .setName('parancs')
      .setDescription('Ugrás egy adott parancs leírására, például: rank')
      .setAutocomplete(true)
      .setRequired(false)),

  async autocomplete(interaction) {
    const commands = getCommandsFromClient(interaction.client);
    const focused = normalizeCommandLookup(interaction.options.getFocused() ?? '');

    const choices = commands
      .map((command) => {
        const startsWith = command.lookupKeys.some((key) => key.startsWith(focused));
        const includes = command.lookupKeys.some((key) => key.includes(focused));
        return { command, score: startsWith ? 2 : includes ? 1 : 0 };
      })
      .filter((entry) => !focused || entry.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return a.command.displayName.localeCompare(b.command.displayName, 'hu');
      })
      .slice(0, 25)
      .map((entry) => ({
        name: truncateText(`/${entry.command.displayName} • ${entry.command.description}`, 100),
        value: entry.command.name,
      }));

    await interaction.respond(choices);
  },

  async execute(interaction) {
    const commands = getCommandsFromClient(interaction.client);
    const requested = normalizeCommandLookup(interaction.options.getString('parancs') ?? '');

    if (requested) {
      const match = findCommandByLookup(commands, requested);
      if (!match) {
        await interaction.reply({
          content: 'Ismeretlen parancs. A pontos névhez használd a `/help parancs` mező automatikus kiegészítését.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      // A válasz nyilvános, így a link másoknak is megmutatható; csak a hibaüzenet marad privát.
      await interaction.reply({
        components: [buildCommandPayload(match, interaction.client)],
        flags: MessageFlags.IsComponentsV2,
      });
      return;
    }

    await interaction.reply({
      components: [buildOverviewPayload(interaction.client)],
      flags: MessageFlags.IsComponentsV2,
    });
  },
};
