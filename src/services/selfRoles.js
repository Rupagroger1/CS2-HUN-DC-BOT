// Önkiszolgáló rangválasztó a #szabályzat csatornában, a szabályok alatt.
//
// Forrás: a szerver Discord-bevezetője (Onboarding) – az ott beállított kérdések és rangok, így ha az
// adminok ott módosítanak, a panel is követi. A csatornában egy állandó panel van (fejléckép, kategóriák,
// „Rangjaim beállítása” gomb); a gomb egy csak a tag által látható szerkesztőt nyit, amelyben minden
// kategória menüje a jelenlegi rangjaira van állítva, és minden változás azonnal életbe lép.
// Biztonság: csak kezelhető, veszélyes jogosultság nélküli rangot ad/vesz el a bot.
// A panel egyben a szabályzat is: egyetlen üzenet, felül a CS2-logó és a szabályzat szövege (rulesMessages.js),
// alatta a rangválasztó fejléce, kategóriái és gombja.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { loadRules } = require('./rulesMessages');

const PREFIX = 'selfroles:';
const OPEN_ID = `${PREFIX}open`;
const SET_PREFIX = `${PREFIX}set:`;
const DEFAULT_CHANNEL_ID = '1112058897423933523';
// Tűznarancs, mint a banner bal, lángos oldala, amely mellett a csík fut.
const ACCENT_COLOR = 0xf26b1d;
const CONFIG_TTL_MS = 10 * 60 * 1000;
const PANEL_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PANEL_VERSION = 5;
const AUDIT_REASON = 'Rangválasztó';
const PANEL_INTRO = 'Állítsd be, mit játszol és milyen rangod van: így könnyebben találsz csapattársat, és a profilodon is látszik, hol tartasz.';
// Előre renderelt fejléckép (scripts/render-brand.js panels): a szerveren nem rajzolunk vektorgrafikát. A src/ alatt
// van, hogy a telepítés felvigye.
const BANNER_PATH = path.join(__dirname, '..', 'assets', 'panels', 'rangvalaszto-banner.png');
// Saját kategória-ikonok (scripts/render-selfroles-icons.js). A bot a saját (alkalmazás-) emojijai közé tölti
// fel őket, így a szerver emojihelyeiből nem vesznek el. A név a kép hash-ét is tartalmazza: ha egy ikont
// újrarajzolunk, új emoji kerül fel, a régi változat pedig törlődik.
const EMOJI_DIR = path.join(__dirname, '..', '..', 'assets', 'emojis');
const APP_EMOJI_PREFIX = 'rangok_';
const APP_ICONS = {
  prime: 'rangok-prime.png',
  frissitesek: 'rangok-frissitesek.png',
};

// Ezekkel a jogokkal rendelkező rangot soha nem ad ki a bot, akkor sem, ha a bevezetőben szerepel.
const DANGEROUS_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers,
];

// A panel és a szerkesztő kategóriacímei ikon nélkül, letisztultan jelennek meg; true esetén újra elöl az ikon.
const SHOW_CATEGORY_ICONS = false;

// Megjelenítés a bevezető kérdései szerint (a kérdés-szöveg helyett rövid, egységes címek). Az ikon sorrendje:
// a bot saját emojija (appIcon), a szerver emojija (icon), végül Unicode (unicodeIcon).
const CATEGORY_STYLE = {
  '1113155020473499680': { label: 'Játékmódok', icon: 'CS2' },
  // A Premier és a Szárnysegéd ikonja 2026-11-30 óta az új csempe (`premier`, `szarnyseged` szerver-emoji, az
  // /admin rush-beallitas hozza létre); ha nincs, a régi.
  '1160574685218607168': { label: 'Premier-értékelés', icon: 'premier', fallbackIcon: 'Premier4', summary: '1 000-től 35 000-ig' },
  '1116691539171758192': { label: 'Versengő rang', icon: 'rank_globalelite' },
  '1116691539419201670': { label: 'Szárnysegéd rang', icon: 'szarnyseged', fallbackIcon: 'wingman' },
  '1268259939063955629': { label: 'Faceit-szint', icon: 'faceit' },
  '1209935436152315976': { label: 'Prime státusz', appIcon: 'prime', icon: 'yes' },
  '1489338432563056794': { label: 'CS2-frissítések', appIcon: 'frissitesek', unicodeIcon: '🔔', summary: 'Ping minden új CS2-frissítésnél' },
};

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').replace(/\s+([?!.,])/g, '$1').trim();
}

// „1,000-4,999” -> „1 000 – 4 999”: egységes, magyar számformátum a menükben.
function prettifyLabel(value) {
  return cleanText(value)
    .replace(/(\d),(\d{3})/g, '$1 $2')
    .replace(/(\d)\s*-\s*(\d)/g, '$1 – $2');
}

function emojiMarkdown(emoji) {
  if (!emoji) return '';
  if (emoji.id) return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
  return emoji.name ?? '';
}

function isAssignableRole(guild, role) {
  const botTop = guild.members.me?.roles?.highest?.position ?? 0;
  return Boolean(role)
    && role.id !== guild.id
    && !role.managed
    && role.position < botTop
    && !DANGEROUS_PERMISSIONS.some((permission) => role.permissions.has(permission));
}

// A bevezetőben hivatkozott emoji csak akkor használható, ha még létezik a szerveren.
function resolveEmoji(guild, rawEmoji) {
  if (!rawEmoji) return null;
  if (rawEmoji.id) {
    const existing = guild.emojis.cache.get(rawEmoji.id);
    return existing ? { id: existing.id, name: existing.name, animated: Boolean(existing.animated) } : null;
  }
  return rawEmoji.name ? { name: rawEmoji.name } : null;
}

function findEmojiByName(guild, name) {
  const emoji = guild.emojis.cache.find((item) => item.name === name);
  return emoji ? { id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) } : null;
}

function iconPrefix(category) {
  return SHOW_CATEGORY_ICONS && category.icon ? `${category.icon} ` : '';
}

function describeCategory(category) {
  if (category.summary) return category.summary;
  const labels = category.options.map((option) => option.label);
  if (!category.single || labels.length <= 2) return labels.join(category.single ? ' / ' : ', ');
  return `${labels[0]} – ${labels[labels.length - 1]}`;
}

class SelfRolesService {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.channelId = options.channelId ?? DEFAULT_CHANNEL_ID;
    this.cache = null;
    this.userQueues = new Map();
    this.panelTimer = null;
    this.panelInflight = null;
    this.appEmojis = new Map();
  }

  isSelfRoleInteraction(interaction) {
    return typeof interaction?.customId === 'string' && interaction.customId.startsWith(PREFIX);
  }

  async init() {
    if (!this.guildId || !this.channelId) return;
    // Ha az ikonok feltöltése nem sikerül, a panel a szerver emojijaival így is kimegy.
    await this.ensureAppEmojis().catch((error) => console.warn(`Rangválasztó ikonok feltöltése sikertelen: ${error.message}`));
    await this.ensurePanel();
    this.panelTimer = setInterval(() => {
      this.ensurePanel().catch((error) => console.warn(`Rangválasztó panel frissítése sikertelen: ${error.message}`));
    }, PANEL_CHECK_INTERVAL_MS);
    this.panelTimer.unref?.();
  }

  stop() {
    if (this.panelTimer) clearInterval(this.panelTimer);
    this.panelTimer = null;
  }

  async ensureAppEmojis() {
    const manager = this.client.application?.emojis;
    if (!manager) return;
    const existing = await manager.fetch();
    const wantedNames = new Set();
    for (const [key, file] of Object.entries(APP_ICONS)) {
      const image = fs.readFileSync(path.join(EMOJI_DIR, file));
      const name = `${APP_EMOJI_PREFIX}${key}_${crypto.createHash('sha1').update(image).digest('hex').slice(0, 8)}`;
      wantedNames.add(name);
      const emoji = existing.find((item) => item.name === name) ?? await manager.create({ attachment: image, name });
      this.appEmojis.set(key, { id: emoji.id, name: emoji.name, animated: false });
    }
    for (const emoji of existing.values()) {
      if (emoji.name?.startsWith(APP_EMOJI_PREFIX) && !wantedNames.has(emoji.name)) {
        await emoji.delete().catch(() => {});
      }
    }
  }

  async getCategories(guild, { force = false } = {}) {
    if (!force && this.cache && Date.now() - this.cache.at < CONFIG_TTL_MS) {
      return this.cache.categories;
    }
    const onboarding = await this.client.rest.get(`/guilds/${guild.id}/onboarding`);
    const categories = [];
    for (const prompt of onboarding?.prompts ?? []) {
      const style = CATEGORY_STYLE[prompt.id] ?? {};
      const options = [];
      for (const option of prompt.options ?? []) {
        const roles = (option.role_ids ?? []).map((id) => guild.roles.cache.get(id)).filter(Boolean);
        const assignable = roles.filter((role) => isAssignableRole(guild, role));
        if (!assignable.length || assignable.length !== roles.length) continue;
        const title = cleanText(option.title);
        options.push({
          id: option.id,
          // Az „Igen/Nem” válasz a menüben a rang nevével érthetőbb (pl. Prime / Non-prime).
          label: prettifyLabel(/^(igen|nem)$/i.test(title) ? roles[0].name : title).slice(0, 100),
          emoji: resolveEmoji(guild, option.emoji),
          roleIds: assignable.map((role) => role.id),
        });
      }
      if (!options.length || options.length > 25) continue;
      const iconEmoji = (style.appIcon ? this.appEmojis.get(style.appIcon) : null)
        ?? (style.icon ? findEmojiByName(guild, style.icon) : null)
        ?? (style.fallbackIcon ? findEmojiByName(guild, style.fallbackIcon) : null);
      const category = {
        id: prompt.id,
        label: style.label ?? cleanText(prompt.title),
        icon: iconEmoji ? emojiMarkdown(iconEmoji) : (style.unicodeIcon ?? emojiMarkdown(options[0].emoji)),
        single: Boolean(prompt.single_select),
        summary: style.summary ?? null,
        options,
        roleIds: [...new Set(options.flatMap((option) => option.roleIds))],
      };
      category.description = describeCategory(category);
      categories.push(category);
    }
    this.cache = { at: Date.now(), categories };
    return categories;
  }

  // --- Személyes szerkesztő (csak a tag látja) ---

  selectedOptionIds(member, category) {
    const selected = category.options
      .filter((option) => option.roleIds.every((roleId) => member.roles.cache.has(roleId)))
      .map((option) => option.id);
    return category.single ? selected.slice(0, 1) : selected;
  }

  buildEditor(member, categories, status = null) {
    const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
    const allRoleIds = categories.flatMap((category) => category.roleIds);
    const current = allRoleIds.filter((roleId, index) => member.roles.cache.has(roleId) && allRoleIds.indexOf(roleId) === index);
    const header = ['## Rangjaid'];
    if (status) header.push(status);
    header.push(current.length
      ? `Jelenleg: ${current.map((roleId) => `<@&${roleId}>`).join(' ')}`
      : 'Még nincs választott rangod. Kezdd a játékmódokkal!');
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header.join('\n')));
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));

    for (const category of categories) {
      const selected = new Set(this.selectedOptionIds(member, category));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        `${iconPrefix(category)}**${category.label}**\n-# ${category.single ? 'Egy választható' : 'Több is választható'}`,
      ));
      const select = new StringSelectMenuBuilder()
        .setCustomId(`${SET_PREFIX}${category.id}`)
        .setPlaceholder(category.single ? 'Nincs kiválasztva' : 'Válassz akár többet is')
        .setMinValues(0)
        .setMaxValues(category.single ? 1 : category.options.length)
        .addOptions(category.options.map((option) => ({
          label: option.label,
          value: option.id,
          default: selected.has(option.id),
          ...(option.emoji ? { emoji: option.emoji } : {}),
        })));
      container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
    }
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '-# A változás azonnal életbe lép. Egy menüből mindent kivéve a rang törlődik.',
    ));
    return {
      components: [container],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    };
  }

  async applyCategory(member, category, optionIds) {
    const wanted = new Set(category.options
      .filter((option) => optionIds.includes(option.id))
      .slice(0, category.single ? 1 : undefined)
      .flatMap((option) => option.roleIds));
    const toAdd = [...wanted].filter((roleId) => !member.roles.cache.has(roleId));
    const toRemove = category.roleIds.filter((roleId) => !wanted.has(roleId) && member.roles.cache.has(roleId));
    // Minden rangot a mentés pillanatában újra ellenőrzünk (a bevezető cache-e közben változhatott).
    const safe = (roleId) => isAssignableRole(member.guild, member.guild.roles.cache.get(roleId));
    const removable = toRemove.filter(safe);
    const addable = toAdd.filter(safe);
    if (removable.length) await member.roles.remove(removable, AUDIT_REASON);
    if (addable.length) await member.roles.add(addable, AUDIT_REASON);
    const chosen = category.options.filter((option) => option.roleIds.some((roleId) => wanted.has(roleId)));
    return chosen.map((option) => option.label);
  }

  // Egy tag változtatásai sorban futnak, így a gyors egymás utáni kattintások nem akadnak össze.
  queueForUser(userId, task) {
    const previous = this.userQueues.get(userId) ?? Promise.resolve();
    const next = previous.then(task);
    // A sorban tartott ág sosem utasít el (a hibát a hívó kapja meg a `next`-en), így nincs kezeletlen elutasítás.
    const tracked = next.catch(() => {}).then(() => {
      if (this.userQueues.get(userId) === tracked) this.userQueues.delete(userId);
    });
    this.userQueues.set(userId, tracked);
    return next;
  }

  async handleInteraction(interaction) {
    if (!this.isSelfRoleInteraction(interaction)) return false;
    const guild = interaction.guild;
    if (!guild || guild.id !== this.guildId) {
      await interaction.reply({ content: 'Ez a rangválasztó csak a szerveren használható.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    const member = interaction.member?.roles?.cache
      ? interaction.member
      : await guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member) {
      await interaction.reply({ content: 'Nem találom a tagságodat, próbáld újra.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }

    if (interaction.isButton() && interaction.customId === OPEN_ID) {
      // A kategóriák 10 percig cache-ben vannak, így a válasz bőven belefér a 3 mp-be.
      const categories = await this.getCategories(guild);
      await interaction.reply(this.buildEditor(member, categories));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith(SET_PREFIX)) {
      await interaction.deferUpdate();
      const categoryId = interaction.customId.slice(SET_PREFIX.length);
      await this.queueForUser(member.id, async () => {
        const categories = await this.getCategories(guild);
        const category = categories.find((item) => item.id === categoryId);
        let status;
        if (!category) {
          status = '⚠️ Ez a kategória közben megszűnt, a lista frissült.';
        } else {
          try {
            const chosen = await this.applyCategory(member, category, interaction.values);
            status = chosen.length
              ? `✅ **${category.label}:** ${chosen.join(', ')}`
              : `✅ **${category.label}** törölve.`;
          } catch (error) {
            console.warn(`Rangválasztó mentés sikertelen (${member.id}, ${category.id}): ${error.message}`);
            status = '⚠️ Nem sikerült menteni, próbáld újra egy kicsit később.';
          }
        }
        const payload = this.buildEditor(member, categories, status);
        await interaction.editReply({ components: payload.components, allowedMentions: payload.allowedMentions });
      });
      return true;
    }

    await interaction.reply({ content: `Ez a menü elavult, nyisd meg újra itt: <#${this.channelId}>.`, flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }

  // --- Állandó panel a csatornában ---

  buildPanelModel(categories, banner, rules = null) {
    return {
      version: PANEL_VERSION,
      // A szabályzat (fejléckép + szöveg) is a modell része: ha átírjuk, az egész panel újra kimegy.
      rules: rules ? { banner: crypto.createHash('sha1').update(rules.banner).digest('hex'), text: rules.text } : null,
      // A kép hash-e is a modell része: ha újrageneráljuk a bannert, a panel magától frissül.
      banner: crypto.createHash('sha1').update(banner).digest('hex'),
      // A szöveg is: ha átírjuk, a panel szintén magától frissül.
      intro: PANEL_INTRO,
      // Kategóriánként külön szövegblokk: nagybetűs címsor (mint a banner alcíme) és alatta halvány leírás.
      entries: categories.map((category) => `### ${iconPrefix(category)}${category.label.toLocaleUpperCase('hu-HU')}\n-# ${category.description}`),
    };
  }

  buildPanelPayload(model) {
    const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
    if (model.rules) {
      container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL('attachment://szabalyzat.png').setDescription('Szabályzat'),
      ));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(model.rules.text));
      container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large));
    }
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://rangok.png').setDescription('Rangválasztó'),
    ));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(model.intro));
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large));
    container.addTextDisplayComponents(model.entries.map((entry) => new TextDisplayBuilder().setContent(entry)));
    container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(OPEN_ID)
        .setStyle(ButtonStyle.Success)
        .setLabel('Rangjaim beállítása'),
    ));
    return container;
  }

  async ensurePanel({ force = false } = {}) {
    if (this.panelInflight) return this.panelInflight;
    this.panelInflight = this.ensurePanelInternal({ force }).finally(() => {
      this.panelInflight = null;
    });
    return this.panelInflight;
  }

  // A korábbi, külön szabályzat-üzenetek (logó + szöveg) törlése: a szabályzat már a panel része.
  async retireRulesMessages(guild) {
    const stateKey = `rules_messages:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);
    if (!state?.messageIds?.length) return;
    const channel = guild.channels.cache.get(state.channelId);
    for (const id of state.messageIds) {
      await channel?.messages?.delete(id).catch(() => {});
    }
    await setJsonState(stateKey, { channelId: state.channelId, messageIds: [], retiredAt: Date.now() });
  }

  async ensurePanelInternal({ force }) {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) return { status: 'missing_guild' };
    const channel = guild.channels.cache.get(this.channelId) ?? await guild.channels.fetch(this.channelId).catch(() => null);
    if (!channel?.isTextBased?.()) return { status: 'missing_channel' };

    const categories = await this.getCategories(guild, { force: true });
    if (!categories.length) return { status: 'no_categories' };
    const banner = fs.readFileSync(BANNER_PATH);
    let rules = null;
    try {
      rules = loadRules();
    } catch (error) {
      // Hibás szabályzatfájl esetén a rangválasztó akkor is kimegy, csak a szabályzat nélkül.
      console.warn(`Szabályzat betöltése sikertelen: ${error.message}`);
    }
    const model = this.buildPanelModel(categories, banner, rules);
    const hash = crypto.createHash('sha1').update(JSON.stringify(model)).digest('hex');
    const stateKey = `self_roles_panel:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);

    let message = null;
    if (state?.messageId && state.channelId === channel.id) {
      message = await channel.messages.fetch(state.messageId).catch(() => null);
      if (message && state.hash === hash && !force) {
        await this.retireRulesMessages(guild);
        return { status: 'unchanged', messageId: message.id };
      }
    }

    // Változáskor új panel megy ki, és a régi törlődik: szerkesztéskor a Discord „(módosítva)” jelölést tenne
    // alá. Előbb küldünk, utána törlünk, így hiba esetén sem marad panel nélkül a csatorna. Ez a csatornaváltást
    // is lefedi: a régi példány ott sem marad működő gombbal.
    message = await channel.send({
      components: [this.buildPanelPayload(model)],
      files: [
        ...(rules ? [new AttachmentBuilder(rules.banner, { name: 'szabalyzat.png' })] : []),
        new AttachmentBuilder(banner, { name: 'rangok.png' }),
      ],
      allowedMentions: { parse: [] },
      flags: MessageFlags.IsComponentsV2,
    });
    await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, hash, updatedAt: Date.now() });
    if (state?.messageId && state.channelId) {
      const oldChannel = guild.channels.cache.get(state.channelId);
      await oldChannel?.messages?.delete(state.messageId).catch(() => {});
    }
    await this.retireRulesMessages(guild);
    return { status: 'posted', messageId: message.id };
  }
}

module.exports = {
  SelfRolesService,
  SELF_ROLES_PREFIX: PREFIX,
  isAssignableRole,
};
