const {
  SlashCommandBuilder,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ThumbnailBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ApplicationCommandOptionType,
  PermissionFlagsBits,
} = require('discord.js');

const HOME_KEY = 'home';
const DEFAULT_COLOR = 0x111827;
const MAX_TEXT_BLOCK_LENGTH = 1800;
const MAX_SELECT_OPTIONS = 25;
const COMMANDS_PER_PAGE = 6;
const COLLECTOR_TIMEOUT_MS = 4 * 60 * 1000;
const FALLBACK_AVATAR_URL = 'https://cdn.discordapp.com/embed/avatars/0.png';
// A parancsok részletes leírása a weboldalon van (website/data/commands.json); a horgony a parancs ékezet nélküli neve.
const WEBSITE_COMMANDS_URL = 'https://cs2hun.hu/parancsok';

const CATEGORY_CONFIG = {
  home: {
    emoji: '🏠',
    title: 'Parancsközpont',
    blurb: 'Gyors belépés az összes fontos parancshoz.',
    color: DEFAULT_COLOR,
  },
  info: {
    emoji: '📡',
    title: 'Információ',
    blurb: 'Alapvető információk és szerverkezelési segédparancsok.',
    color: 0x2563eb,
  },
  xp: {
    emoji: '📈',
    title: 'Profil és Kredit',
    blurb: 'Profil, napi jutalom, toplisták, raktár, kredit.',
    color: 0x7c3aed,
  },
  cs2: {
    emoji: '🎯',
    title: 'CS2',
    blurb: 'CS2 piaci árak, statisztikák és gyors lekérdezések.',
    color: 0x16a34a,
  },
  economy: {
    emoji: '🎮',
    title: 'Játékok',
    blurb: 'Kaszinó, minijátékok és nyeremények.',
    color: 0xd97706,
  },
  admin: {
    emoji: '🛠️',
    title: 'Admin',
    blurb: 'Moderáció és üzemeltetés.',
    color: 0xdc2626,
  },
  other: {
    emoji: '✨',
    title: 'Egyéb',
    blurb: 'Az egyéb kategóriába nem sorolt parancsok.',
    color: 0x475569,
  },
};

const CATEGORY_ORDER = ['info', 'xp', 'cs2', 'economy', 'admin', 'other'];

const COMMAND_NAME_ALIASES = new Map([
  ['inventar', 'raktar'],
  ['inventory', 'raktar'],
  ['lootbox', 'lada-nyitas'],
  ['kredit-info', 'kredit'],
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
  ['esport-teszt', 'admin'],
  // 2026-10-03 óta újra /invites; a korábbi magyar nevével is megtalálható.
  ['meghivok', 'invites'],
]);

const EXCLUDED_COMMANDS = new Set();

const COMMAND_CATEGORY_OVERRIDES = new Map([
  ['help', 'info'],
  ['ping', 'info'],
  ['szerver-info', 'info'],
  ['aktivitas', 'info'],
  ['rank', 'xp'],
  ['toplista', 'xp'],
  ['kredit-rangsor', 'xp'],
  ['invites', 'xp'],
  ['invites-top', 'xp'],
  ['avatar', 'xp'],
  ['kredit', 'xp'],
  ['kredit-kuldes', 'xp'],
  ['napi', 'xp'],
  ['raktar', 'xp'],
  ['shop', 'xp'],
  ['inventar', 'xp'],
  ['inventory', 'xp'],
  ['ar', 'cs2'],
  ['stat', 'cs2'],
  ['csapattars', 'cs2'],
  ['csapatkereso', 'admin'],
  ['blackjack', 'economy'],
  ['coinflip', 'economy'],
  ['slot', 'economy'],
  ['rablas', 'economy'],
  ['lada-nyitas', 'economy'],
  ['lootbox', 'economy'],
  ['admin', 'admin'],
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

function normalizeCommandLookup(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .trim()
    .replace(/^\//, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[–—]+/g, '-')
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-');
}

// Alparancs vagy opció magyar neve (ha van), különben a belső neve.
function localizedName(entry) {
  return entry?.name_localizations?.hu ?? entry?.name;
}

function resolveCanonicalCommandName(commandName) {
  return COMMAND_NAME_ALIASES.get(commandName) ?? commandName;
}

function resolveCategory(commandName) {
  return COMMAND_CATEGORY_OVERRIDES.get(resolveCanonicalCommandName(commandName)) ?? 'other';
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

function getPermissionLabel(rawPermissions, category) {
  if (category === 'admin') {
    return 'Admin';
  }
  if (!rawPermissions) {
    return 'Mindenki';
  }
  try {
    const value = BigInt(rawPermissions);
    const adminFlag = BigInt(PermissionFlagsBits.Administrator);
    if ((value & adminFlag) === adminFlag) {
      return 'Admin';
    }
    return 'Korlátozott';
  } catch {
    return 'Korlátozott';
  }
}

function collectOptionLines(options, prefix = '') {
  if (!Array.isArray(options) || options.length === 0) {
    return [];
  }

  const lines = [];
  for (const option of options) {
    if (!option) {
      continue;
    }

    const name = localizedName(option) ?? 'opció';
    const description = normalizeText(option.description, 'Nincs leírás.');
    const required = option.required ? 'kötelező' : 'opcionális';

    if (option.type === ApplicationCommandOptionType.SubcommandGroup || option.type === 2) {
      lines.push(`${prefix}${name} - parancscsoport`);
      lines.push(...collectOptionLines(option.options ?? [], `${prefix}${name} `));
      continue;
    }

    if (option.type === ApplicationCommandOptionType.Subcommand || option.type === 1) {
      lines.push(`${prefix}${name} - ${description}`);
      lines.push(...collectOptionLines(option.options ?? [], `${prefix}${name} `));
      continue;
    }

    lines.push(`${prefix}${name} - ${description} (${required})`);
  }

  return lines;
}

function buildSubcommandLines(options) {
  const lines = [];
  for (const option of options ?? []) {
    if (!option) {
      continue;
    }

    const name = localizedName(option) ?? 'parancs';

    // Csoportonként egy sor (pl. "xp: hozzáadás · elvétel · nullázás"), hogy a hosszú lista ne vágódjon le.
    if (option.type === ApplicationCommandOptionType.SubcommandGroup || option.type === 2) {
      const subNames = (option.options ?? []).map((sub) => localizedName(sub) ?? 'parancs');
      const groupDescription = normalizeText(option.description, '');
      lines.push(`${name}: ${subNames.join(' · ')}${groupDescription ? ` - ${groupDescription}` : ''}`);
      continue;
    }

    if (option.type === ApplicationCommandOptionType.Subcommand || option.type === 1) {
      const description = normalizeText(option.description, 'Nincs leírás.');
      lines.push(`${name} - ${description}`);
    }
  }

  return lines;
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
      if (!baseName || EXCLUDED_COMMANDS.has(baseName)) {
        continue;
      }

      const localizedHu = raw?.name_localizations?.hu
        ?? raw?.nameLocalizations?.hu
        ?? raw?.nameLocalizations?.get?.('hu');
      const displayName = normalizeText(localizedHu ?? baseName);
      const description = normalizeText(raw?.description, 'Nincs leírás.');
      const options = Array.isArray(raw?.options) ? raw.options : [];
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
        description,
        options,
        permissions: raw?.default_member_permissions ?? raw?.defaultMemberPermissions ?? null,
        category: resolveCategory(baseName),
        lookupKeys: [...lookupKeys].filter(Boolean),
      });
    } catch {
      // skip malformed command export
    }
  }

  return entries.sort((a, b) => a.displayName.localeCompare(b.displayName, 'hu'));
}

function getVisibleCategories(commands) {
  return CATEGORY_ORDER.filter((key) => commands.some((command) => command.category === key));
}

function getCategoryCommands(commands, categoryKey) {
  return commands.filter((command) => command.category === categoryKey);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getPageCount(entries) {
  return Math.max(1, Math.ceil(entries.length / COMMANDS_PER_PAGE));
}

function getPageEntries(entries, page) {
  const pageCount = getPageCount(entries);
  const safePage = clamp(page, 0, pageCount - 1);
  const start = safePage * COMMANDS_PER_PAGE;
  return {
    safePage,
    start,
    entries: entries.slice(start, start + COMMANDS_PER_PAGE),
    pageCount,
  };
}

function findCommandByLookup(commands, lookupValue) {
  return commands.find((command) => command.lookupKeys.includes(lookupValue)) ?? null;
}

function syncState(commands, state) {
  const availableCategories = getVisibleCategories(commands);
  const fallbackCategory = availableCategories[0] ?? 'other';

  if (state.view === HOME_KEY) {
    state.category = fallbackCategory;
    state.commandName = null;
    state.page = 0;
    return state;
  }

  if (!availableCategories.includes(state.category)) {
    state.category = fallbackCategory;
  }

  const categoryCommands = getCategoryCommands(commands, state.category);
  if (!categoryCommands.length) {
    state.view = HOME_KEY;
    state.category = fallbackCategory;
    state.commandName = null;
    state.page = 0;
    return state;
  }

  if (state.view === 'command') {
    const commandIndex = categoryCommands.findIndex((command) => command.name === state.commandName);
    if (commandIndex === -1) {
      state.view = 'category';
      state.commandName = null;
      state.page = 0;
      return state;
    }
    state.page = Math.floor(commandIndex / COMMANDS_PER_PAGE);
    return state;
  }

  state.commandName = null;
  state.page = clamp(state.page, 0, getPageCount(categoryCommands) - 1);
  return state;
}

function getBotAvatarUrl(client) {
  return client?.user?.displayAvatarURL?.({ size: 128 }) ?? client?.user?.displayAvatarURL?.() ?? FALLBACK_AVATAR_URL;
}

function buildHeaderSection(client, titleMarkdown, bodyText) {
  const header = new SectionBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(titleMarkdown),
  );
  if (bodyText) {
    header.addTextDisplayComponents(new TextDisplayBuilder().setContent(bodyText));
  }
  header.setThumbnailAccessory(
    new ThumbnailBuilder().setURL(getBotAvatarUrl(client)).setDescription('CS2 HUN'),
  );
  return header;
}

function smallSeparator() {
  return new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
}

function getWebsiteCommandUrl(command) {
  const slug = String(command?.displayName ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-');
  return slug ? `${WEBSITE_COMMANDS_URL}#${slug}` : WEBSITE_COMMANDS_URL;
}

// Szöveg + „Megnyitás” link-gomb a weboldal parancsoldalára (vagy egy konkrét parancs horgonyára).
function buildWebsiteSection(text, url, label = 'Megnyitás') {
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .setButtonAccessory(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setURL(url)
        .setLabel(label),
    );
}

function buildHomeContainer(commands, sessionId, client) {
  const categories = getVisibleCategories(commands);
  const quickStart = ['`/rank`', '`/napi`', '`/bolt`', '`/láda-nyitás`', '`/raktár`', '`/stat`'].join(' • ');

  const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR);

  container.addSectionComponents(
    buildHeaderSection(
      client,
      '## 🏠 Parancsközpont',
      `**A szerver elérhető parancsainak áttekintése kategóriák szerint.**\nParancsok: **${commands.length}** • Kategóriák: **${categories.length}**`,
    ),
  );

  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### 🚀 Gyors indítás\n${quickStart}`));
  container.addSeparatorComponents(smallSeparator());

  for (const categoryKey of categories) {
    const category = CATEGORY_CONFIG[categoryKey] ?? CATEGORY_CONFIG.other;
    const categoryCommands = getCategoryCommands(commands, categoryKey);
    const preview = categoryCommands
      .slice(0, 3)
      .map((command) => `/${command.displayName}`)
      .join(' • ');

    const section = new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `**${category.emoji} ${category.title}** • ${categoryCommands.length} parancs\n${preview || 'Nincs kiemelt parancs.'}`,
        ),
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`${sessionId}:jumpcat:${categoryKey}`)
          .setLabel('Megnyitás')
          .setStyle(ButtonStyle.Secondary),
      );
    container.addSectionComponents(section);
  }

  container.addSeparatorComponents(smallSeparator());
  container.addSectionComponents(buildWebsiteSection(
    '**🌐 Részletes leírás a weboldalon**\nHasználat, példák, szabályok és árak minden parancshoz.',
    WEBSITE_COMMANDS_URL,
  ));
  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    '**🔎 Keresés**\nA `/help parancs:` mező kitöltésekor az automatikus kiegészítés felajánlja a keresett parancsot.',
  ));

  return container;
}

function buildCategoryList(entries, startIndex) {
  if (!entries.length) {
    return 'Nincs elérhető parancs ebben a kategóriában.';
  }

  return entries
    .map((command, index) => `**${startIndex + index + 1}. /${command.displayName}**\n${truncateText(command.description, 80)}`)
    .join('\n\n');
}

function buildCategoryContainer(commands, state, sessionId, client) {
  const category = CATEGORY_CONFIG[state.category] ?? CATEGORY_CONFIG.other;
  const allEntries = getCategoryCommands(commands, state.category);
  const { safePage, start, entries, pageCount } = getPageEntries(allEntries, state.page);
  const highlights = allEntries.slice(0, 5).map((entry) => `/${entry.displayName}`).join(' • ');

  const container = new ContainerBuilder().setAccentColor(category.color ?? DEFAULT_COLOR);

  container.addSectionComponents(
    buildHeaderSection(
      client,
      `## ${category.emoji} ${category.title}`,
      `${category.blurb}\nOldal: **${safePage + 1}/${pageCount}** • Parancsok: **${allEntries.length}**`,
    ),
  );

  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(buildCategoryList(entries, start)));
  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `-# Kiemeltek: ${highlights || 'Nincs kiemelt parancs.'}`,
  ));
  container.addSeparatorComponents(smallSeparator());
  container.addSectionComponents(buildWebsiteSection(
    '**🌐 Az összes parancs részletesen a weboldalon**',
    WEBSITE_COMMANDS_URL,
  ));

  return container;
}

function buildCommandContainer(commands, state, sessionId, client) {
  const category = CATEGORY_CONFIG[state.category] ?? CATEGORY_CONFIG.other;
  const categoryCommands = getCategoryCommands(commands, state.category);
  const commandIndex = categoryCommands.findIndex((command) => command.name === state.commandName);
  const command = categoryCommands[commandIndex];
  const usage = buildUsage(command);
  const usesSubcommands = hasSubcommands(command.options);
  const detailLines = usesSubcommands ? buildSubcommandLines(command.options) : collectOptionLines(command.options);
  const permissionLabel = getPermissionLabel(command.permissions, command.category);
  const related = categoryCommands
    .filter((entry) => entry.name !== command.name)
    .slice(0, 4)
    .map((entry) => `/${entry.displayName}`)
    .join(' • ');

  const container = new ContainerBuilder().setAccentColor(category.color ?? DEFAULT_COLOR);

  container.addSectionComponents(
    buildHeaderSection(
      client,
      `## ${category.emoji} /${command.displayName}`,
      truncateText(command.description, 300),
    ),
  );

  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `**Használat**\n\`${truncateText(usage, 180)}\`\n**Kategória:** ${category.title} · **Jogosultság:** ${permissionLabel}`,
  ));


  if (detailLines.length) {
    container.addSeparatorComponents(smallSeparator());
    const label = usesSubcommands ? `Al-parancsok (${detailLines.length})` : `Opciók (${detailLines.length})`;
    const value = truncateText(detailLines.map((line) => `• ${line}`).join('\n'), MAX_TEXT_BLOCK_LENGTH);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${label}**\n${value}`));
  }

  // A moderátori (admin) parancsok szándékosan nincsenek kint a weboldalon, nekik nincs link.
  if (command.category !== 'admin') {
    container.addSeparatorComponents(smallSeparator());
    container.addSectionComponents(buildWebsiteSection(
      '**🌐 Részletes leírás**\nHasználat, példák és szabályok a weboldalon.',
      getWebsiteCommandUrl(command),
      'Megnyitás',
    ));
  }

  if (related) {
    container.addSeparatorComponents(smallSeparator());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Kapcsolódó: ${related}`));
  }

  container.addSeparatorComponents(smallSeparator());
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `-# ${commandIndex + 1}. / ${categoryCommands.length} parancs ebben a kategóriában`,
  ));

  return container;
}

function buildCategorySelect(commands, sessionId, activeKey) {
  const categories = getVisibleCategories(commands);
  const options = [
    {
      label: CATEGORY_CONFIG.home.title,
      value: HOME_KEY,
      description: truncateText(CATEGORY_CONFIG.home.blurb, 100),
      emoji: CATEGORY_CONFIG.home.emoji,
      default: activeKey === HOME_KEY,
    },
    ...categories.map((key) => {
      const category = CATEGORY_CONFIG[key] ?? CATEGORY_CONFIG.other;
      const count = getCategoryCommands(commands, key).length;
      return {
        label: category.title,
        value: key,
        description: truncateText(`${count} parancs • ${category.blurb}`, 100),
        emoji: category.emoji,
        default: activeKey === key,
      };
    }),
  ].slice(0, MAX_SELECT_OPTIONS);

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${sessionId}:category`)
      .setPlaceholder(activeKey === HOME_KEY ? 'Kategória kiválasztása' : `Kategória: ${CATEGORY_CONFIG[activeKey]?.title ?? 'ismeretlen'}`)
      .addOptions(options),
  );
}

function buildCommandSelect(commands, sessionId, state) {
  if (state.view === HOME_KEY) {
    return null;
  }

  const categoryCommands = getCategoryCommands(commands, state.category);
  if (!categoryCommands.length) {
    return null;
  }

  const { safePage, entries, pageCount } = getPageEntries(categoryCommands, state.page);
  const options = entries.map((command) => ({
    label: `/${command.displayName}`,
    value: command.name,
    description: truncateText(command.description, 100) || 'Parancsrészletek',
    default: state.commandName === command.name,
  }));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${sessionId}:command`)
      .setPlaceholder(`Parancsok • ${safePage + 1}/${pageCount}`)
      .addOptions(options),
  );
}

function buildNavigationRow(commands, sessionId, state) {
  const categoryCommands = state.view === HOME_KEY ? [] : getCategoryCommands(commands, state.category);
  const pageCount = categoryCommands.length ? getPageCount(categoryCommands) : 1;
  const currentIndex = categoryCommands.findIndex((command) => command.name === state.commandName);

  let canPrev = false;
  let canNext = false;

  if (state.view === 'category') {
    canPrev = state.page > 0;
    canNext = state.page < pageCount - 1;
  } else if (state.view === 'command') {
    canPrev = currentIndex > 0;
    canNext = currentIndex >= 0 && currentIndex < categoryCommands.length - 1;
  }

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${sessionId}:nav:home`)
      .setLabel('Központ')
      .setStyle(state.view === HOME_KEY ? ButtonStyle.Secondary : ButtonStyle.Primary)
      .setDisabled(state.view === HOME_KEY),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:nav:category`)
      .setLabel('Lista')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.view !== 'command'),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:nav:prev`)
      .setLabel('Előző')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canPrev),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:nav:next`)
      .setLabel('Következő')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canNext),
    new ButtonBuilder()
      .setCustomId(`${sessionId}:nav:random`)
      .setLabel('Véletlen')
      .setEmoji('🎲')
      .setStyle(ButtonStyle.Success)
      .setDisabled(commands.length === 0),
  );
}

function getViewHint(state) {
  if (state.view === HOME_KEY) {
    return 'Válassz kategóriát az alábbi listából, vagy add meg a parancs nevét a /help parancs mezőben.';
  }
  if (state.view === 'category') {
    return 'Válassz parancsot az alábbi listából, vagy lapozz a gombokkal.';
  }
  return null;
}

function renderView(commands, sessionId, state, client, options = {}) {
  const interactive = options.interactive !== false;
  syncState(commands, state);

  const container = state.view === 'command'
    ? buildCommandContainer(commands, state, sessionId, client)
    : state.view === 'category'
      ? buildCategoryContainer(commands, state, sessionId, client)
      : buildHomeContainer(commands, sessionId, client);

  container.addSeparatorComponents(smallSeparator());

  if (interactive) {
    container.addActionRowComponents(
      buildCategorySelect(commands, sessionId, state.view === HOME_KEY ? HOME_KEY : state.category),
    );

    const commandSelect = buildCommandSelect(commands, sessionId, state);
    if (commandSelect) {
      container.addActionRowComponents(commandSelect);
    }

    container.addActionRowComponents(buildNavigationRow(commands, sessionId, state));

    const hint = getViewHint(state);
    if (hint) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${hint}`));
    }
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '-# A munkamenet lejárt. A folytatáshoz indíts új /help parancsot.',
    ));
  }

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
  };
}

function moveCategoryPage(commands, state, direction) {
  const categoryCommands = getCategoryCommands(commands, state.category);
  if (!categoryCommands.length) {
    return;
  }
  state.page = clamp(state.page + direction, 0, getPageCount(categoryCommands) - 1);
}

function moveCommand(commands, state, direction) {
  const categoryCommands = getCategoryCommands(commands, state.category);
  if (!categoryCommands.length) {
    return;
  }

  const currentIndex = categoryCommands.findIndex((command) => command.name === state.commandName);
  if (currentIndex === -1) {
    state.commandName = categoryCommands[0].name;
    state.page = 0;
    return;
  }

  const nextIndex = clamp(currentIndex + direction, 0, categoryCommands.length - 1);
  state.commandName = categoryCommands[nextIndex].name;
  state.page = Math.floor(nextIndex / COMMANDS_PER_PAGE);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('A szerver parancsainak áttekintése kategóriák szerint csoportosítva.')
    .addStringOption((option) => option
      .setName('parancs')
      .setDescription('Ugrás egy adott parancsra, például: rank')
      .setAutocomplete(true)
      .setRequired(false)),

  async autocomplete(interaction) {
    const commands = getCommandsFromClient(interaction.client);
    const focused = normalizeCommandLookup(interaction.options.getFocused() ?? '');

    const choices = commands
      .map((command) => {
        const startsWith = command.lookupKeys.some((key) => key.startsWith(focused));
        const includes = command.lookupKeys.some((key) => key.includes(focused));
        const category = CATEGORY_CONFIG[command.category]?.title ?? 'Egyéb';
        return {
          command,
          score: startsWith ? 2 : includes ? 1 : 0,
          category,
        };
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
        name: `/${entry.command.displayName} • ${entry.category}`,
        value: entry.command.name,
      }));

    await interaction.respond(choices);
  },

  async execute(interaction) {
    const commands = getCommandsFromClient(interaction.client);
    if (!commands.length) {
      await interaction.reply({
        content: 'Jelenleg nincs elérhető parancs a súgóban.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const requested = normalizeCommandLookup(interaction.options.getString('parancs'));
    const state = {
      view: HOME_KEY,
      category: getVisibleCategories(commands)[0] ?? 'other',
      page: 0,
      commandName: null,
    };

    if (requested) {
      const match = findCommandByLookup(commands, requested);
      if (!match) {
        await interaction.reply({
          content: 'Ismeretlen parancs. A pontos névhez használd a `/help parancs` mező automatikus kiegészítését.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      state.view = 'command';
      state.category = match.category;
      state.commandName = match.name;
    }

    const sessionId = `help:${interaction.id}`;
    await interaction.reply({
      ...renderView(commands, sessionId, state, interaction.client),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });

    const message = await interaction.fetchReply().catch(() => null);
    if (!message) {
      return;
    }

    const collector = message.createMessageComponentCollector({ time: COLLECTOR_TIMEOUT_MS });

    collector.on('collect', async (componentInteraction) => {
      if (componentInteraction.user.id !== interaction.user.id) {
        await componentInteraction.reply({
          content: 'Ezt a menüt csak a parancs indítója használhatja.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        return;
      }

      if (!componentInteraction.customId.startsWith(`${sessionId}:`)) {
        return;
      }

      if (componentInteraction.customId === `${sessionId}:category`) {
        const selectedCategory = componentInteraction.values?.[0] ?? HOME_KEY;
        if (selectedCategory === HOME_KEY) {
          state.view = HOME_KEY;
          state.commandName = null;
          state.page = 0;
        } else {
          state.view = 'category';
          state.category = selectedCategory;
          state.commandName = null;
          state.page = 0;
        }

        await componentInteraction.update(renderView(commands, sessionId, state, interaction.client));
        return;
      }

      if (componentInteraction.customId === `${sessionId}:command`) {
        const selectedCommand = componentInteraction.values?.[0];
        const match = commands.find((command) => command.name === selectedCommand);
        if (!match) {
          await componentInteraction.reply({
            content: 'A kiválasztott parancs már nem érhető el.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        state.view = 'command';
        state.category = match.category;
        state.commandName = match.name;
        await componentInteraction.update(renderView(commands, sessionId, state, interaction.client));
        return;
      }

      if (componentInteraction.customId.startsWith(`${sessionId}:jumpcat:`)) {
        const key = componentInteraction.customId.slice(`${sessionId}:jumpcat:`.length);
        state.view = 'category';
        state.category = key;
        state.commandName = null;
        state.page = 0;
        await componentInteraction.update(renderView(commands, sessionId, state, interaction.client));
        return;
      }

      const action = componentInteraction.customId.split(':').pop();
      if (action === 'home') {
        state.view = HOME_KEY;
        state.commandName = null;
        state.page = 0;
      } else if (action === 'category' && state.view === 'command') {
        state.view = 'category';
      } else if (action === 'prev') {
        if (state.view === 'category') {
          moveCategoryPage(commands, state, -1);
        } else if (state.view === 'command') {
          moveCommand(commands, state, -1);
        }
      } else if (action === 'next') {
        if (state.view === 'category') {
          moveCategoryPage(commands, state, 1);
        } else if (state.view === 'command') {
          moveCommand(commands, state, 1);
        }
      } else if (action === 'random') {
        const randomCommand = commands[Math.floor(Math.random() * commands.length)];
        if (randomCommand) {
          state.view = 'command';
          state.category = randomCommand.category;
          state.commandName = randomCommand.name;
        }
      }

      await componentInteraction.update(renderView(commands, sessionId, state, interaction.client));
    });

    collector.on('end', async () => {
      await message.edit(renderView(commands, sessionId, state, interaction.client, { interactive: false })).catch(() => {});
    });
  },
};
