// Ticketrendszer.
// - Panel a ticketnyitó csatornában: V2 panel fejlécképpel, kategóriánként egy sor „Megnyitás” gombbal.
//   A bot tartja karban (indításkor és 6 óránként): ha a tartalma változik vagy eltűnik, újat küld, a régit törli.
// - Nyitás: kategóriánként rövid űrlap, utána privát csatorna (a nyitó + az adminisztrátorok), benne a nyitókártya az
//   űrlap válaszaival, „Lezárás” és „Átveszem” gombbal.
// - Lezárás megerősítéssel (az adminisztrátor indokot is adhat): a napló-csatornába összegző, a teljes átirat és a
//   csatolmányok kerülnek, a csatorna pár másodperc múlva törlődik. Ha az átirat vagy egy csatolmány nem menthető, a csatorna
//   megmarad, és a „Lezárás” gomb újra megpróbálja. Ha más zárta le, a nyitó privát üzenetben megkapja az eredményt.
// - Emlékeztető: 24 óra után a stábnak, 48 óra után a tagnak, ha rajtuk a sor.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ModalBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { getJsonState, setJsonState } = require('./database');
const {
  createTicketRecord,
  closeTicketRecord,
  claimTicketRecord,
  releaseTicketRecord,
  listOpenTickets,
  peekNextTicketNumber,
  getTicketByChannel,
  getOpenTicketByUser,
  countOpenTicketsForUser,
} = require('./tickets');
const { archiveAttachments, planAttachments, withRetry } = require('./services/ticketArchive');

// Az emoji csak a csatorna nevében és a stáb naplójában látszik: a panel, az űrlap és a kártyák a tulajdonos kérésére
// (2026-12-22) emoji nélküliek.
const DEFAULT_CATEGORIES = [
  {
    id: 'general',
    label: 'Általános kérdés',
    emoji: '❔',
    button: { label: 'Kérdezek', style: ButtonStyle.Primary },
    accent: 0x3b82f6,
    description: 'Segítség, információ vagy technikai gond a szerverrel kapcsolatban.',
    hint: 'Ha képernyőkép segít, küldd el ide. Az adminisztrátorok ebben a csatornában válaszolnak.',
    formFields: [
      {
        key: 'topic',
        label: 'Miben segíthetünk?',
        placeholder: 'Pl.: nem kaptam meg a rangomat',
        style: 'short',
        maxLength: 100,
      },
      {
        key: 'details',
        label: 'Írd le részletesen',
        placeholder: 'Mi történt, mikor, és mit próbáltál már?',
        style: 'paragraph',
        maxLength: 1000,
      },
    ],
    summaryLabels: { topic: 'Téma', details: 'Részletek' },
    primaryFieldKey: 'topic',
  },
  {
    id: 'cheater-report',
    label: 'Játékos jelentése',
    emoji: '🚨',
    button: { label: 'Jelentek', style: ButtonStyle.Danger },
    accent: 0xef4444,
    description: 'Csalás, szabálysértés vagy provokáció bejelentése, bizonyítékkal.',
    hint: 'A bizonyítékot (videót, képet, üzenetlinket) ide töltsd fel. Bizonyíték nélkül nem tudunk eljárni.',
    formFields: [
      {
        key: 'reportedPlayer',
        label: 'Kit jelentesz?',
        placeholder: 'Discord-név, ID vagy Steam-profil link',
        style: 'short',
        maxLength: 100,
      },
      {
        key: 'incident',
        label: 'Mi történt?',
        placeholder: 'Röviden: mi, mikor és hol történt (meccs, csatorna)',
        style: 'paragraph',
        maxLength: 1000,
      },
      {
        key: 'evidence',
        label: 'Bizonyíték linkje (ha van)',
        placeholder: 'Videó vagy üzenet linkje. Képet, videófájlt a megnyíló csatornába tölthetsz fel.',
        style: 'paragraph',
        maxLength: 500,
        required: false,
      },
    ],
    summaryLabels: { reportedPlayer: 'Jelentett játékos', incident: 'Mi történt', evidence: 'Bizonyíték' },
    primaryFieldKey: 'reportedPlayer',
  },
  // Az #ötletek szoba helyett (2026-12-22, a tulajdonos kérése).
  {
    id: 'idea',
    label: 'Ötlet, javaslat',
    emoji: '💡',
    button: { label: 'Ötletem van', style: ButtonStyle.Success },
    accent: 0x22c55e,
    description: 'Új funkció, event, csatorna vagy bármi, amitől jobb lenne a szerver.',
    hint: 'Képet, példát ide küldhetsz. A döntést lezáráskor privát üzenetben is megkapod.',
    closePlaceholder: 'Pl.: megvalósítjuk januárban / most nem fér bele, mert…',
    formFields: [
      {
        key: 'idea',
        label: 'Mi az ötleted?',
        placeholder: 'Egy mondatban, pl.: havi 2v2 kupa',
        style: 'short',
        maxLength: 100,
      },
      {
        key: 'details',
        label: 'Hogyan működne?',
        placeholder: 'Írd le, hogyan képzeled el',
        style: 'paragraph',
        maxLength: 1000,
      },
      {
        key: 'benefit',
        label: 'Miért lenne jó a közösségnek?',
        placeholder: 'Kinek segítene, mit oldana meg? (nem kötelező)',
        style: 'paragraph',
        maxLength: 500,
        required: false,
      },
    ],
    summaryLabels: { idea: 'Ötlet', details: 'Hogyan működne', benefit: 'Miért lenne jó' },
    primaryFieldKey: 'idea',
  },
  {
    id: 'partnership',
    label: 'Partnerség',
    emoji: '🤝',
    button: { label: 'Ajánlatom van', style: ButtonStyle.Secondary },
    accent: 0x94a3b8,
    description: 'Szponzoráció, közös projekt vagy médiaajánlat.',
    hint: 'Ajánlati anyagot vagy médiakitet ide csatolhatsz.',
    formFields: [
      {
        key: 'brand',
        label: 'Ki keres minket?',
        placeholder: 'Cég, csapat, szerver vagy projekt neve',
        style: 'short',
        maxLength: 100,
      },
      {
        key: 'proposal',
        label: 'Mi az ajánlat lényege?',
        placeholder: 'Cél, tartalom, várható megjelenés',
        style: 'paragraph',
        maxLength: 1000,
      },
      {
        key: 'contact',
        label: 'Elérhetőség',
        placeholder: 'Discord, e-mail vagy weboldal',
        style: 'short',
        maxLength: 200,
      },
    ],
    summaryLabels: { brand: 'Ki keres', proposal: 'Ajánlat', contact: 'Elérhetőség' },
    primaryFieldKey: 'brand',
  },
  // Rejtett kategória (2026-11-17, a tulajdonos kérése): a nyilvános panelen nem látszik, csak a biztonsági
  // felfüggesztésről szóló privát üzenet „Feloldás kérése” gombjáról nyitható (services/securityNotice.js), privát
  // üzenetből is: a ticket a szerveren nyílik, és csak a tag meg az adminok látják.
  {
    id: 'suspension',
    label: 'Felfüggesztés feloldása',
    emoji: '🛡️',
    accent: 0xf59e0b,
    panel: false,
    allowFromDm: true,
    description: 'A friss fiók vagy a raid-mód miatti ideiglenes korlátozás feloldásának kérése.',
    hint: 'Egy admin hamarosan átnézi a kérésed. Feloldás: /admin felfüggesztés-feloldás (vagy a korlátozás magától lejár).',
    formFields: [
      {
        key: 'reason',
        label: 'Miért kéred a feloldást?',
        placeholder: 'Pl.: a régi fiókom elveszett, ez az új; egy barátom hívott meg és vele játszanék',
        style: 'paragraph',
        maxLength: 500,
      },
      {
        key: 'source',
        label: 'Ki hívott meg, vagy honnan ismersz minket?',
        placeholder: 'Pl.: Discord-név, CS2 szerver, YouTube (nem kötelező)',
        style: 'short',
        maxLength: 100,
        required: false,
      },
    ],
    summaryLabels: { reason: 'Indoklás', source: 'Honnan ismer minket' },
    primaryFieldKey: 'reason',
  },
];

const PREFIX = 'ticket:';
const CREATE_PREFIX = `${PREFIX}create:`;
const CLOSE_ID = `${PREFIX}close`;
const CLOSE_CONFIRM_ID = `${PREFIX}close:confirm`;
const CLOSE_CANCEL_ID = `${PREFIX}close:cancel`;
const CLAIM_ID = `${PREFIX}claim`;
const RELEASE_ID = `${PREFIX}release`;
// A régi nyitókártyák „Lezárás” gombja: ugyanúgy a megerősítő lépéshez visz.
const LEGACY_DELETE_ID = `${PREFIX}delete`;
const CREATE_MODAL_PREFIX = `${PREFIX}modal:create:`;
const CLOSE_MODAL_ID = `${PREFIX}modal:close`;
// A felfüggesztési DM gombja (securityNotice.js): privát üzenetből is nyitható ticket.
const SUSPENSION_TICKET_BUTTON_ID = `${CREATE_PREFIX}suspension`;

const DEFAULT_PANEL_CHANNEL_ID = '1420889443518251068';
// A banner trikolórjának zöldje.
const PANEL_ACCENT = 0x2bae66;
const PANEL_VERSION = 3;
const PANEL_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PANEL_INTRO = '### Miben segíthetünk?\nVálaszd ki a témát, és töltsd ki a rövid űrlapot. Nyílik egy privát csatorna, amelyet csak te és az adminisztrátorok láttok.';
const PANEL_FOOTER = 'Egyszerre egy nyitott ticketed lehet · Lezáráskor privát üzenetben megkapod az eredményt';
// Előre renderelt fejléckép (scripts/render-brand.js panels); a src/ alatt van, hogy a telepítés felvigye.
const BANNER_PATH = path.join(__dirname, 'assets', 'panels', 'ticket-banner.png');
const CLOSED_ACCENT = 0x64748b;
const CLOSE_DELETE_DELAY_MS = 8000;
// Elfelejtett ticketek: óránként megnézzük, ki van soron. Ha a tag vár válaszra, a stáb kap jelzést a naplóban, ha a stáb
// vár a tagra, ő kap a ticketben. Egy várakozásról egyszer szólunk; magától a bot nem zár le ticketet.
const REMINDER_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const STAFF_REMINDER_AFTER_MS = 24 * 60 * 60 * 1000;
const MEMBER_REMINDER_AFTER_MS = 48 * 60 * 60 * 1000;
const MAX_MODAL_TITLE_LENGTH = 45;
const MAX_CARD_VALUE_LENGTH = 1000;
const MAX_LOG_VALUE_LENGTH = 300;
const MAX_TRANSCRIPT_BATCHES = 30;

const TIME_FORMATTER = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  hour: '2-digit',
  minute: '2-digit',
});
const DATE_FORMATTER = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function truncate(value, maxLength) {
  const text = String(value ?? '');
  return text.length <= maxLength ? text : `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function formatTicketId(ticketNumber) {
  return `#${String(ticketNumber ?? '????').padStart(4, '0')}`;
}

function toUnixSeconds(timestampMs) {
  const value = Number(timestampMs);
  return Number.isFinite(value) && value > 0 ? Math.floor(value / 1000) : null;
}

function formatDateTime(timestampMs) {
  const date = new Date(Number(timestampMs) || Date.now());
  return `${DATE_FORMATTER.format(date)} ${TIME_FORMATTER.format(date)}`;
}

function formatDuration(durationMs) {
  const minutes = Math.max(1, Math.round(Number(durationMs) / 60000) || 1);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const parts = [];
  if (days) parts.push(`${days} nap`);
  if (hours) parts.push(`${hours} óra`);
  if (rest && parts.length < 2) parts.push(`${rest} perc`);
  return parts.slice(0, 2).join(' ');
}

// Űrlapválasz: a sortöréseket megtartjuk (legfeljebb egy üres sorral), a széleket levágjuk.
function cleanFieldValue(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Idézetblokk: minden sor „> ” előtaggal, így a válasz vizuálisan elválik a címkétől.
function quote(value, maxLength) {
  return truncate(value, maxLength)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function channelSlug(username) {
  return String(username ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12);
}

function buildChannelName(category, ticketNumber, username) {
  const slug = channelSlug(username);
  return `${category?.emoji ?? '🎫'}┃${String(ticketNumber).padStart(4, '0')}${slug ? `-${slug}` : ''}`;
}

function parseTicketMetadata(rawValue) {
  if (!rawValue) return null;
  if (typeof rawValue === 'object') return rawValue;
  try {
    return JSON.parse(rawValue);
  } catch {
    return null;
  }
}

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function separator(size = SeparatorSpacingSize.Small) {
  return new SeparatorBuilder().setSpacing(size);
}

class TicketManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.panelChannelId = options.panelChannelId ?? DEFAULT_PANEL_CHANNEL_ID;
    this.categories = options.categories ?? DEFAULT_CATEGORIES;
    this.categoryMap = new Map(this.categories.map((category) => [category.id, category]));
    this.categoryId = options.categoryId ?? null;
    const rawSupportRoles = Array.isArray(options.supportRoleIds)
      ? options.supportRoleIds
      : options.supportRoleId
        ? [options.supportRoleId]
        : [];
    this.supportRoleIds = new Set(rawSupportRoles.filter(Boolean));
    this.logChannelId = options.logChannelId ?? null;
    this.maxOpenTicketsPerUser = options.maxOpenTicketsPerUser ?? Number.POSITIVE_INFINITY;
    // Tagonként sorba állítja a nyitásokat, hogy két szinte egyszerre elküldött űrlap ne tudjon mindkettő
    // átjutni a nyitott-ticket ellenőrzésen, mielőtt bármelyik bekerül az adatbázisba.
    this.ticketCreationLocks = new Map();
    this.panelTimer = null;
    this.reminderTimer = null;
    this.panelInflight = null;
    // Az éppen lezáruló ticketcsatornák: a második lezárás (pl. két admin egyszerre) nem törölheti a csatornát mentés közben.
    this.closing = new Set();
  }

  isTicketButton(customId) {
    return typeof customId === 'string' && customId.startsWith(PREFIX) && !customId.startsWith(`${PREFIX}modal:`);
  }

  isTicketModal(customId) {
    return typeof customId === 'string' && customId.startsWith(`${PREFIX}modal:`);
  }

  // Privát üzenetből érkező gombnyomás / űrlap, amit a ticketkezelő fogad (csak a DM-ből nyitható kategóriáké).
  isDmTicketInteraction(customId) {
    if (typeof customId !== 'string') return false;
    const categoryId = customId.startsWith(CREATE_MODAL_PREFIX)
      ? customId.slice(CREATE_MODAL_PREFIX.length)
      : (customId.startsWith(CREATE_PREFIX) ? customId.slice(CREATE_PREFIX.length) : null);
    return Boolean(categoryId && this.categoryMap.get(categoryId)?.allowFromDm);
  }

  // A ticket szervere: a gombnyomás szervere, privát üzenetből a beállított szerver.
  async resolveTicketGuild(interaction) {
    if (interaction.guild) return interaction.guild;
    if (!this.guildId) return null;
    return this.client.guilds.cache.get(this.guildId)
      ?? await this.client.guilds.fetch(this.guildId).catch(() => null);
  }

  async resolveGuildChannel(guild, channelId) {
    if (!guild || !channelId) return null;
    return guild.channels.cache.get(channelId)
      ?? await guild.channels.fetch(channelId).catch(() => null);
  }

  isStaff(interaction) {
    const hasSupportRole = interaction.member?.roles?.cache?.some?.((role) => this.supportRoleIds.has(role.id));
    return Boolean(
      hasSupportRole
      || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
      || interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels),
    );
  }

  // --- Panel ---

  async init() {
    if (!this.guildId || !this.panelChannelId) return;
    // A ticketek saját kategóriája, ha az /admin csatorna átrendezés létrehozta (services/serverLayout.js).
    const saved = await getJsonState(`ticket_category:${this.guildId}`).catch(() => null);
    if (saved?.categoryId) this.categoryId = saved.categoryId;
    await this.ensurePanel();
    this.panelTimer = setInterval(() => {
      this.ensurePanel().catch((error) => console.warn(`Ticketpanel frissítése sikertelen: ${error.message}`));
    }, PANEL_CHECK_INTERVAL_MS);
    this.panelTimer.unref?.();
    this.reminderTimer = setInterval(() => {
      this.remindWaitingTickets().catch((error) => console.warn(`Ticket-emlékeztetők ellenőrzése sikertelen: ${error.message}`));
    }, REMINDER_CHECK_INTERVAL_MS);
    this.reminderTimer.unref?.();
  }

  stop() {
    if (this.panelTimer) clearInterval(this.panelTimer);
    this.panelTimer = null;
    if (this.reminderTimer) clearInterval(this.reminderTimer);
    this.reminderTimer = null;
  }

  buildPanelModel(banner) {
    return {
      version: PANEL_VERSION,
      banner: crypto.createHash('sha1').update(banner).digest('hex'),
      intro: PANEL_INTRO,
      footer: PANEL_FOOTER,
      categories: this.categories.filter((category) => category.panel !== false).map((category) => ({
        id: category.id,
        label: category.label,
        description: category.description,
        button: category.button,
      })),
    };
  }

  buildPanelPayload(model) {
    const container = new ContainerBuilder().setAccentColor(PANEL_ACCENT);
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://ticket.png').setDescription('Ticketnyitás'),
    ));
    container.addTextDisplayComponents(text(model.intro));
    container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));
    for (const [index, category] of model.categories.entries()) {
      // Vonal nélküli térköz: emojik nélkül ez választja el a témákat.
      if (index) container.addSeparatorComponents(separator().setDivider(false));
      container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text(`**${category.label}**\n-# ${category.description}`))
        .setButtonAccessory(new ButtonBuilder()
          .setCustomId(`${CREATE_PREFIX}${category.id}`)
          .setStyle(category.button?.style ?? ButtonStyle.Primary)
          .setLabel(category.button?.label ?? 'Megnyitás')));
    }
    container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));
    container.addTextDisplayComponents(text(`-# ${model.footer}`));
    return container;
  }

  async ensurePanel({ force = false } = {}) {
    if (this.panelInflight) return this.panelInflight;
    this.panelInflight = this.ensurePanelInternal({ force }).finally(() => {
      this.panelInflight = null;
    });
    return this.panelInflight;
  }

  async ensurePanelInternal({ force }) {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) return { status: 'missing_guild' };
    const channel = await this.resolveGuildChannel(guild, this.panelChannelId);
    if (!channel?.isTextBased?.()) return { status: 'missing_channel' };

    const banner = fs.readFileSync(BANNER_PATH);
    const model = this.buildPanelModel(banner);
    const hash = crypto.createHash('sha1').update(JSON.stringify(model)).digest('hex');
    const stateKey = `ticket_panel:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);

    if (state?.messageId && state.channelId === channel.id && state.hash === hash && !force) {
      const existing = await channel.messages.fetch(state.messageId).catch(() => null);
      if (existing) return { status: 'unchanged', messageId: existing.id };
    }

    // Előbb az új panel megy ki, utána törlődik a régi (szerkesztéskor „(módosítva)” jelölés maradna rajta).
    const message = await channel.send({
      components: [this.buildPanelPayload(model)],
      files: [new AttachmentBuilder(banner, { name: 'ticket.png' })],
      allowedMentions: { parse: [] },
      flags: MessageFlags.IsComponentsV2,
    });
    await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, hash, updatedAt: Date.now() });
    if (state?.messageId && state.channelId) {
      const oldChannel = guild.channels.cache.get(state.channelId);
      await oldChannel?.messages?.delete(state.messageId).catch(() => {});
    }
    await this.deleteLegacyPanels(channel, message.id);
    return { status: 'posted', messageId: message.id };
  }

  // A bot korábbi (kézzel kihelyezett) ticketpaneljei ugyanebben a csatornában.
  async deleteLegacyPanels(channel, keepId) {
    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!recent) return;
    for (const message of recent.values()) {
      if (message.id === keepId || message.author?.id !== this.client.user?.id) continue;
      const components = JSON.stringify(message.components?.map((component) => component.toJSON?.() ?? component) ?? []);
      if (components.includes(`"custom_id":"${CREATE_PREFIX}`)) {
        await message.delete().catch(() => {});
      }
    }
  }

  // --- Interakciók ---

  async handleButton(interaction) {
    const { customId } = interaction;
    if (customId.startsWith(CREATE_PREFIX)) {
      await this.presentCreateModal(interaction, customId.slice(CREATE_PREFIX.length));
      return;
    }
    if (customId === CLOSE_ID || customId === LEGACY_DELETE_ID) {
      await this.handleCloseRequest(interaction);
      return;
    }
    if (customId === CLOSE_CONFIRM_ID) {
      await this.handleCloseConfirm(interaction);
      return;
    }
    if (customId === CLOSE_CANCEL_ID) {
      await interaction.update({ content: 'Rendben, a ticket nyitva marad.', components: [] }).catch(() => {});
      return;
    }
    if (customId === CLAIM_ID) {
      await this.handleClaim(interaction);
      return;
    }
    if (customId === RELEASE_ID) {
      await this.handleRelease(interaction);
    }
  }

  async handleModal(interaction) {
    const { customId } = interaction;
    if (customId.startsWith(CREATE_MODAL_PREFIX)) {
      await this.handleCreateModal(interaction);
      return;
    }
    if (customId === CLOSE_MODAL_ID) {
      await this.handleCloseModal(interaction);
    }
  }

  async presentCreateModal(interaction, categoryId) {
    const category = this.categoryMap.get(categoryId);
    if (!category) {
      await interaction.reply({ content: 'Ismeretlen ticketkategória, próbáld újra.', flags: MessageFlags.Ephemeral });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(`${CREATE_MODAL_PREFIX}${category.id}`)
      .setTitle(truncate(category.label, MAX_MODAL_TITLE_LENGTH));
    modal.addComponents(...category.formFields.map((field) => new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(`ticket_${field.key}`)
        .setLabel(field.label)
        .setPlaceholder(field.placeholder)
        .setStyle(field.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setMaxLength(field.maxLength)
        .setRequired(field.required !== false),
    )));
    await interaction.showModal(modal);
  }

  async runTicketCreationSerial(guildId, userId, task) {
    const key = `${guildId}:${userId}`;
    const previous = this.ticketCreationLocks.get(key) ?? Promise.resolve();
    let releaseCurrent;
    const current = new Promise((resolve) => {
      releaseCurrent = resolve;
    });
    const queued = previous.finally(() => current);
    this.ticketCreationLocks.set(key, queued);

    await previous.catch(() => {});
    try {
      return await task();
    } finally {
      releaseCurrent();
      setTimeout(() => {
        if (this.ticketCreationLocks.get(key) === queued) this.ticketCreationLocks.delete(key);
      }, 0);
    }
  }

  async handleCreateModal(interaction) {
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const category = this.categoryMap.get(interaction.customId.slice(CREATE_MODAL_PREFIX.length));
      const fromDm = !interaction.guild;
      const guild = category && (!fromDm || category.allowFromDm) ? await this.resolveTicketGuild(interaction) : null;
      if (!guild || !category) {
        await interaction.editReply({ content: 'Ez az űrlap elavult, nyisd meg újra a panelről.' });
        return;
      }

      const requester = interaction.user;
      if (fromDm) {
        const member = guild.members.cache.get(requester.id) ?? await guild.members.fetch(requester.id).catch(() => null);
        if (!member) {
          await interaction.editReply({ content: `Ehhez tagja kell legyél a **${guild.name}** szervernek. Lépj be újra, és próbáld meg ismét.` });
          return;
        }
      }
      const fieldEntries = category.formFields.map((field) => ({
        key: field.key,
        label: category.summaryLabels?.[field.key] ?? field.label,
        value: cleanFieldValue(interaction.fields.getTextInputValue(`ticket_${field.key}`)),
      }));

      const created = await this.runTicketCreationSerial(guild.id, requester.id, async () => {
        const { openTicket, openCount } = await this.getCleanTicketState(guild, requester.id);
        if (openTicket || openCount >= this.maxOpenTicketsPerUser) {
          return { blocked: true, openTicket };
        }
        return this.createTicketChannel({ guild, requester, category, fieldEntries });
      });

      if (created?.blocked) {
        await interaction.editReply({
          content: created.openTicket
            ? `Már van egy nyitott ticketed: <#${created.openTicket.channel_id}> (https://discord.com/channels/${guild.id}/${created.openTicket.channel_id}). Ha az ügy lezárult, zárd le, és nyithatsz újat.`
            : 'Elérted a nyitott ticketek maximális számát.',
        });
        return;
      }
      if (!created) {
        await interaction.editReply({ content: 'Nem sikerült létrehozni a ticketet, próbáld újra pár perc múlva.' });
        return;
      }
      // Privát üzenetben a #csatorna hivatkozás néha „ismeretlen”, ezért gomb is visz a tickethez.
      await interaction.editReply({
        content: `A ticketed elkészült: <#${created.channel.id}>${fromDm ? '\nAz admin ott fog válaszolni, a lenti gombbal tudod megnyitni.' : ''}`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel('Ugrás a tickethez')
            .setURL(`https://discord.com/channels/${guild.id}/${created.channel.id}`),
        )],
      });
    } catch (error) {
      console.error(`Ticket létrehozása sikertelen: ${error.message}`);
      const payload = { content: 'Hiba történt a ticket létrehozásakor, próbáld újra pár perc múlva.' };
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(payload).catch(() => {});
      } else {
        await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  }

  async createTicketChannel({ guild, requester, category, fieldEntries }) {
    try {
      const primary = fieldEntries.find((entry) => entry.key === category.primaryFieldKey) ?? fieldEntries[0];
      const parent = this.categoryId ? await this.resolveGuildChannel(guild, this.categoryId) : null;
      const botId = guild.members.me?.id ?? this.client.user?.id;
      const memberAccess = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ];
      const expectedNumber = await peekNextTicketNumber(guild.id).catch(() => null);

      const channel = await guild.channels.create({
        name: buildChannelName(category, expectedNumber ?? 0, requester.username),
        type: ChannelType.GuildText,
        parent: parent?.type === ChannelType.GuildCategory ? parent.id : undefined,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...(botId ? [{ id: botId, allow: [...memberAccess, PermissionFlagsBits.ManageChannels] }] : []),
          { id: requester.id, allow: memberAccess },
          ...[...this.supportRoleIds].map((roleId) => ({ id: roleId, allow: memberAccess })),
        ],
      });

      let record;
      try {
        record = await createTicketRecord({
          guildId: guild.id,
          userId: requester.id,
          channelId: channel.id,
          category: category.id,
          subject: primary?.value ?? null,
          metadata: {
            requesterTag: requester.tag ?? requester.username ?? null,
            categoryLabel: category.label,
            fieldEntries,
          },
        });
      } catch (error) {
        await channel.delete('Ticket létrehozása meghiúsult (adatbázishiba)').catch(() => {});
        throw error;
      }

      // Innentől a csatorna és a rekord is létezik: a további lépések hibája nem teheti sikertelenné a nyitást,
      // különben a tag egy valóban létező, de általa nem látott ticketet kapna, ami blokkolná az újrapróbálást.
      if (record.ticketNumber !== expectedNumber) {
        await channel.setName(buildChannelName(category, record.ticketNumber, requester.username)).catch(() => {});
      }
      const ticket = {
        ticket_number: record.ticketNumber,
        user_id: requester.id,
        category: category.id,
        created_at: record.createdAt,
        claimed_by: null,
      };
      await channel.send({
        components: this.buildTicketCard(ticket, fieldEntries),
        allowedMentions: { users: [requester.id], roles: [], parse: [] },
        flags: MessageFlags.IsComponentsV2,
      }).catch((error) => console.error(`Ticket nyitókártya küldése sikertelen (${formatTicketId(record.ticketNumber)}): ${error.message}`));
      await this.logTicketOpened({ guild, channel, ticket, category, fieldEntries })
        .catch((error) => console.error(`Ticket nyitás naplózása sikertelen (${formatTicketId(record.ticketNumber)}): ${error.message}`));

      return { channel, record };
    } catch (error) {
      console.error(`Ticket csatorna létrehozása sikertelen: ${error.message}`);
      return null;
    }
  }

  // A ticket csatornájának nyitókártyája: kategória, szám, nyitó, időpont, kezelő, az űrlap válaszai és a gombok.
  buildTicketCard(ticket, fieldEntries) {
    const category = this.categoryMap.get(ticket.category);
    const openedAt = toUnixSeconds(ticket.created_at);
    const meta = [
      formatTicketId(ticket.ticket_number),
      `<@${ticket.user_id}>`,
      openedAt ? `<t:${openedAt}:f>` : null,
    ].filter(Boolean).join(' · ');

    const container = new ContainerBuilder().setAccentColor(category?.accent ?? PANEL_ACCENT);
    container.addTextDisplayComponents(text(`## ${category?.label ?? 'Ticket'}\n-# ${meta}`));
    container.addTextDisplayComponents(text(ticket.claimed_by
      ? `**Folyamatban** · kezeli: <@${ticket.claimed_by}>`
      : '**Adminisztrátorra vár**'));
    container.addSeparatorComponents(separator());
    const answered = (fieldEntries ?? []).filter((entry) => entry.value && entry.value !== 'Nincs megadva');
    container.addTextDisplayComponents(answered.length
      ? answered.map((entry) => text(`**${entry.label}**\n${quote(entry.value, MAX_CARD_VALUE_LENGTH)}`))
      : [text('-# Az űrlap nem tartalmazott részleteket.')]);
    container.addSeparatorComponents(separator());
    if (category?.hint) container.addTextDisplayComponents(text(`-# ${category.hint}`));

    const buttons = [
      new ButtonBuilder().setCustomId(CLOSE_ID).setStyle(ButtonStyle.Danger).setLabel('Lezárás'),
    ];
    buttons.push(ticket.claimed_by
      ? new ButtonBuilder().setCustomId(RELEASE_ID).setStyle(ButtonStyle.Secondary).setLabel('Leadom')
      : new ButtonBuilder().setCustomId(CLAIM_ID).setStyle(ButtonStyle.Secondary).setLabel('Átveszem'));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
    return [container];
  }

  async handleClaim(interaction) {
    if (!interaction.guild) return;
    if (!this.isStaff(interaction)) {
      await interaction.reply({ content: 'A ticketet csak adminisztrátor veheti át.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guild, channelId, user } = interaction;
    const result = await claimTicketRecord({ guildId: guild.id, channelId, userId: user.id });
    const ticket = await getTicketByChannel(guild.id, channelId);
    if (!result.changes) {
      const reason = !ticket
        ? 'Ehhez a csatornához nem tartozik ticket.'
        : ticket.status !== 'open'
          ? 'Ez a ticket már lezárult.'
          : `Ezt a ticketet már <@${ticket.claimed_by}> kezeli.`;
      await interaction.reply({ content: reason, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    const metadata = parseTicketMetadata(ticket.metadata_json);
    await interaction.update({
      components: this.buildTicketCard(ticket, metadata?.fieldEntries),
      allowedMentions: { parse: [] },
    }).catch(() => {});
    const staffName = interaction.member?.displayName ?? user.globalName ?? user.username;
    await interaction.channel?.send({
      content: `<@${ticket.user_id}>, **${staffName}** átvette az ügyedet, hamarosan válaszol.`,
      allowedMentions: { users: [ticket.user_id], parse: [] },
    }).catch(() => {});
  }

  // Az átvett ticket visszaadása (pl. ha a kezelője nem ér rá): bármelyik adminisztrátor megteheti.
  async handleRelease(interaction) {
    if (!interaction.guild) return;
    if (!this.isStaff(interaction)) {
      await interaction.reply({ content: 'A ticketet csak adminisztrátor adhatja le.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guild, channelId } = interaction;
    const result = await releaseTicketRecord({ guildId: guild.id, channelId });
    const ticket = await getTicketByChannel(guild.id, channelId);
    if (!result.changes || !ticket) {
      await interaction.reply({ content: 'Ezt a ticketet most senki nem kezeli, vagy már lezárult.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.update({
      components: this.buildTicketCard(ticket, parseTicketMetadata(ticket.metadata_json)?.fieldEntries),
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }

  // --- Emlékeztetők ---

  async remindWaitingTickets(now = Date.now()) {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild) return { staff: 0, members: 0 };
    const stateKey = `ticket_reminders:${guild.id}`;
    const previous = (await getJsonState(stateKey)) ?? {};
    const next = {};
    const result = { staff: 0, members: 0 };
    for (const ticket of await listOpenTickets(guild.id)) {
      const reminded = previous[ticket.channel_id];
      if (reminded) next[ticket.channel_id] = reminded;
      // eslint-disable-next-line no-await-in-loop
      const channel = await this.resolveGuildChannel(guild, ticket.channel_id);
      // eslint-disable-next-line no-await-in-loop
      const recent = await channel?.messages?.fetch({ limit: 50 }).catch(() => null);
      if (!recent) continue;
      const last = [...recent.values()]
        .filter((message) => !message.author?.bot)
        .sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
      const waitsForStaff = !last || last.author.id === ticket.user_id;
      const waitingSince = last?.createdTimestamp ?? Number(ticket.created_at);
      const key = last?.id ?? 'nyitas';
      if (reminded === key || now - waitingSince < (waitsForStaff ? STAFF_REMINDER_AFTER_MS : MEMBER_REMINDER_AFTER_MS)) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        const sent = waitsForStaff
          ? await this.remindStaff({ guild, channel, ticket, waitingSince })
          : await channel.send({
            content: `<@${ticket.user_id}>, itt válaszra várunk tőled. Ha már nincs szükséged segítségre, a fenti **Lezárás** gombbal zárd le a ticketet.`,
            allowedMentions: { users: [ticket.user_id], parse: [] },
          });
        if (!sent) continue;
        next[ticket.channel_id] = key;
        result[waitsForStaff ? 'staff' : 'members'] += 1;
      } catch (error) {
        console.warn(`Ticket-emlékeztető nem küldhető (${formatTicketId(ticket.ticket_number)}): ${error.message}`);
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(previous)) await setJsonState(stateKey, next);
    return result;
  }

  async remindStaff({ guild, channel, ticket, waitingSince }) {
    const logChannel = await this.resolveLogChannel(guild);
    if (!logChannel) return null;
    const category = this.categoryMap.get(ticket.category);
    const mention = ticket.claimed_by ? `<@${ticket.claimed_by}>` : [...this.supportRoleIds].map((id) => `<@&${id}>`).join(' ');
    return logChannel.send({
      components: [
        ...(mention ? [text(mention)] : []),
        new ContainerBuilder().setAccentColor(0xf59e0b).addTextDisplayComponents(text([
          `### ⏰ Válaszra vár · ${formatTicketId(ticket.ticket_number)}`,
          `${category?.emoji ?? '🎫'} ${category?.label ?? ticket.category} · <#${channel.id}> · <@${ticket.user_id}>`,
          `-# Utolsó üzenete: <t:${toUnixSeconds(waitingSince)}:R>`,
        ].join('\n'))),
      ],
      allowedMentions: ticket.claimed_by ? { users: [ticket.claimed_by], parse: [] } : { roles: [...this.supportRoleIds], parse: [] },
      flags: MessageFlags.IsComponentsV2,
    });
  }

  async handleCloseRequest(interaction) {
    const guild = interaction.guild;
    if (!guild) return;
    const ticket = await getTicketByChannel(guild.id, interaction.channelId);
    const isOwner = ticket?.user_id === interaction.user.id;
    if (!isOwner && !this.isStaff(interaction)) {
      await interaction.reply({ content: 'Ezt a ticketet csak a nyitója vagy egy adminisztrátor zárhatja le.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (ticket && ticket.status !== 'open') {
      if (this.closing.has(interaction.channelId) || !this.isStaff(interaction)) {
        await interaction.reply({ content: 'Ez a ticket már lezárult, a csatorna hamarosan törlődik.', flags: MessageFlags.Ephemeral });
        return;
      }
      // Lezárt ticket megmaradt csatornája (sikertelen mentés, vagy közben újraindult a bot): újra mentjük, és törlődik.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
      const result = await this.closeTicket({ guild, channelId: interaction.channelId, closedBy: interaction.user });
      await interaction.editReply({
        content: result.archiveError ? this.archiveErrorText(result.archiveError) : 'Az átirat mentve, a csatorna pár másodperc múlva törlődik.',
      }).catch(() => {});
      return;
    }
    await interaction.reply({
      content: 'Biztosan lezárod a ticketet? A csatorna pár másodperc múlva törlődik, a beszélgetés átirata az adminisztrátorokhoz kerül.',
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(CLOSE_CONFIRM_ID).setStyle(ButtonStyle.Danger).setLabel('Lezárás'),
        new ButtonBuilder().setCustomId(CLOSE_CANCEL_ID).setStyle(ButtonStyle.Secondary).setLabel('Mégse'),
      )],
      flags: MessageFlags.Ephemeral,
    });
  }

  // Az adminisztrátor indokot is adhat (a naplóba kerül); a nyitó egy kattintással zár.
  async handleCloseConfirm(interaction) {
    if (this.isStaff(interaction)) {
      const ticket = await getTicketByChannel(interaction.guild.id, interaction.channelId).catch(() => null);
      const placeholder = this.categoryMap.get(ticket?.category)?.closePlaceholder ?? 'Pl.: megoldva, a jelentett játékos kitiltva';
      await interaction.showModal(new ModalBuilder()
        .setCustomId(CLOSE_MODAL_ID)
        .setTitle('Ticket lezárása')
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
          .setCustomId('ticket_close_reason')
          .setLabel('Eredmény (a tag is megkapja, nem kötelező)')
          .setPlaceholder(placeholder)
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(500)
          .setRequired(false))));
      return;
    }
    await interaction.update({ content: 'A ticket lezárása folyamatban…', components: [] }).catch(() => {});
    await this.finishClose(interaction, 'A nyitó lezárta.');
  }

  async handleCloseModal(interaction) {
    const reason = cleanFieldValue(interaction.fields.getTextInputValue('ticket_close_reason')) || null;
    if (interaction.isFromMessage?.()) {
      await interaction.update({ content: 'A ticket lezárása folyamatban…', components: [] }).catch(() => {});
    } else {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    await this.finishClose(interaction, reason);
  }

  async finishClose(interaction, reason) {
    const result = await this.closeTicket({
      guild: interaction.guild,
      channelId: interaction.channelId,
      closedBy: interaction.user,
      reason,
    });
    if (result.archiveError) {
      await interaction.editReply({ content: this.archiveErrorText(result.archiveError) }).catch(() => {});
    } else if (!result.success && result.code !== 'already_closed') {
      await interaction.editReply({ content: result.message ?? 'Nem sikerült lezárni a ticketet.' }).catch(() => {});
    }
  }

  // --- Lezárás ---

  async closeTicket({ guild, channelId, closedBy, reason = null, deleteDelayMs = CLOSE_DELETE_DELAY_MS }) {
    const ticket = await getTicketByChannel(guild.id, channelId);
    const channel = await this.resolveGuildChannel(guild, channelId);
    if (!ticket) {
      return { success: false, code: 'not_found', message: 'Ehhez a csatornához nem tartozik ticket.', ticket: null, channel };
    }
    const alreadyClosed = { success: false, code: 'already_closed', message: 'Ez a ticket már lezárult.', ticket, channel };
    if (this.closing.has(channelId)) return alreadyClosed;

    this.closing.add(channelId);
    let deleting = false;
    try {
      if (ticket.status !== 'open') {
        // Egy korábbi lezárásból itt maradt csatorna: a naplózást megismételjük, csak utána törlődhet.
        if (!channel) return alreadyClosed;
        const archiveError = await this.archiveTicket({ guild, channel, ticket });
        if (!archiveError) deleting = this.scheduleDelete(channel, Date.now() + deleteDelayMs);
        return { ...alreadyClosed, archiveError, deleted: deleting };
      }

      const updateResult = await closeTicketRecord({ guildId: guild.id, channelId, closedBy: closedBy?.id, reason });
      if (!updateResult.changes) return alreadyClosed;
      const closed = { ...ticket, status: 'closed', closed_at: updateResult.closedAt, closed_by: closedBy?.id ?? null, close_reason: reason };

      const deleteAt = Date.now() + deleteDelayMs;
      let archiveError = null;
      if (channel) {
        await channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: false, AttachFiles: false }).catch(() => {});
        const lines = [
          '### Ticket lezárva',
          closedBy ? `Lezárta: <@${closedBy.id}>` : null,
          reason ? `Eredmény: ${truncate(reason, 500)}` : null,
          '-# A beszélgetés mentése után a csatorna törlődik.',
        ].filter(Boolean);
        await channel.send({
          components: [new ContainerBuilder().setAccentColor(CLOSED_ACCENT).addTextDisplayComponents(text(lines.join('\n')))],
          allowedMentions: { parse: [] },
          flags: MessageFlags.IsComponentsV2,
        }).catch(() => {});
        archiveError = await this.archiveTicket({ guild, channel, ticket: closed });
        if (archiveError) {
          await channel.send({ content: `⚠️ ${this.archiveErrorText(archiveError)}`, allowedMentions: { parse: [] } }).catch(() => {});
        } else {
          deleting = this.scheduleDelete(channel, deleteAt);
        }
      }
      await this.notifyRequester({ guild, ticket: closed, closedBy });
      return { success: true, code: 'closed', ticket: closed, channel, deleted: false, deleteAt: deleting ? deleteAt : null, archiveError };
    } finally {
      if (!deleting) this.closing.delete(channelId);
    }
  }

  // A csatorna pár másodperc múlva eltűnik, ezért a nyitó privát üzenetben is megkapja az eredményt. Ha ő maga zárta le, nem
  // kell; ha zárva vannak a privát üzenetei, csendben kimarad.
  async notifyRequester({ guild, ticket, closedBy }) {
    if (!closedBy || closedBy.id === ticket.user_id) return false;
    try {
      const user = await this.client.users.fetch(ticket.user_id);
      const category = this.categoryMap.get(ticket.category);
      const container = new ContainerBuilder().setAccentColor(category?.accent ?? PANEL_ACCENT);
      container.addTextDisplayComponents(text([
        '### A ticketed lezárult',
        `${category?.label ?? 'Ticket'} · ${formatTicketId(ticket.ticket_number)} · ${guild.name}`,
      ].join('\n')));
      if (ticket.subject) container.addTextDisplayComponents(text(`**Az ügyed**\n${quote(ticket.subject, MAX_LOG_VALUE_LENGTH)}`));
      if (ticket.close_reason) container.addTextDisplayComponents(text(`**Eredmény**\n${quote(ticket.close_reason, 500)}`));
      container.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel('Új ticket nyitása')
        .setURL(`https://discord.com/channels/${guild.id}/${this.panelChannelId}`)));
      await user.send({ components: [container], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 });
      return true;
    } catch {
      return false;
    }
  }

  // Az összegző, az átirat és a csatolmányok a naplóba. Hibánál a hibát adja vissza (nem dobja), a csatorna ilyenkor marad.
  async archiveTicket({ guild, channel, ticket }) {
    try {
      await this.logTicketClosed({ guild, channel, ticket });
      return null;
    } catch (error) {
      console.error(`Ticket lezárás naplózása sikertelen (${formatTicketId(ticket.ticket_number)}), a csatorna megmarad: ${error.message}`);
      return error;
    }
  }

  archiveErrorText(error) {
    return `A ticket lezárult, de a beszélgetést nem sikerült a naplóba menteni (${truncate(error.message, 200)}), ezért a csatorna megmarad. Egy adminisztrátor a „Lezárás” gombbal újra megpróbálhatja.`;
  }

  scheduleDelete(channel, deleteAt) {
    if (!channel?.deletable) return false;
    setTimeout(() => {
      channel.delete('Ticket lezárva').catch(() => {}).finally(() => this.closing.delete(channel.id));
    }, Math.max(0, deleteAt - Date.now()));
    return true;
  }

  async getCleanTicketState(guild, userId) {
    if (!guild) return { openTicket: null, openCount: 0 };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const [openTicket, openCount] = await Promise.all([
        getOpenTicketByUser(guild.id, userId),
        countOpenTicketsForUser(guild.id, userId),
      ]);
      if (!openTicket || openCount === 0) return { openTicket: null, openCount: 0 };

      const channel = await this.resolveGuildChannel(guild, openTicket.channel_id);
      if (channel) return { openTicket, openCount };

      // A csatornát kézzel törölték: a rekordot lezárjuk, hogy ne blokkolja az új ticketet.
      await closeTicketRecord({
        guildId: guild.id,
        channelId: openTicket.channel_id,
        closedBy: this.client.user?.id,
        reason: 'Automatikus lezárás: a ticket csatornája hiányzik.',
      }).catch(() => {});
    }

    console.warn(`Ticketrendszer: nem sikerült rendezni ${userId} nyitott ticketjeit (${guild.id}).`);
    return { openTicket: null, openCount: 0 };
  }

  // --- Napló ---

  async resolveLogChannel(guild) {
    const channel = await this.resolveGuildChannel(guild, this.logChannelId);
    return channel?.isTextBased?.() ? channel : null;
  }

  async logTicketOpened({ guild, channel, ticket, category, fieldEntries }) {
    const logChannel = await this.resolveLogChannel(guild);
    if (!logChannel) return;

    const openedAt = toUnixSeconds(ticket.created_at);
    const container = new ContainerBuilder().setAccentColor(category.accent ?? PANEL_ACCENT);
    container.addTextDisplayComponents(text([
      `### ${category.emoji} Új ticket · ${formatTicketId(ticket.ticket_number)}`,
      `${category.label} · <#${channel.id}> · nyitotta <@${ticket.user_id}>`,
    ].join('\n')));
    const answered = fieldEntries.filter((entry) => entry.value);
    if (answered.length) {
      container.addSeparatorComponents(separator());
      container.addTextDisplayComponents(answered.map((entry) => text(`**${entry.label}**\n${quote(entry.value, MAX_LOG_VALUE_LENGTH)}`)));
    }
    if (openedAt) container.addTextDisplayComponents(text(`-# <t:${openedAt}:f>`));

    // Az adminisztrátori rangok pingje a kártya fölött (V2 üzenetben nincs külön szövegmező).
    const components = [];
    if (this.supportRoleIds.size) {
      components.push(text([...this.supportRoleIds].map((id) => `<@&${id}>`).join(' ')));
    }
    components.push(container);
    await logChannel.send({
      components,
      allowedMentions: { parse: [], roles: [...this.supportRoleIds] },
      flags: MessageFlags.IsComponentsV2,
    });
  }

  async logTicketClosed({ guild, channel, ticket }) {
    if (!this.logChannelId) return;
    const logChannel = await this.resolveLogChannel(guild);
    if (!logChannel) throw new Error('a napló-csatorna nem érhető el');

    const category = this.categoryMap.get(ticket.category);
    const transcript = await this.buildTranscript({ channel, ticket, category });
    const fileName = `ticket-${String(ticket.ticket_number).padStart(4, '0')}.txt`;
    const openedAt = toUnixSeconds(ticket.created_at);
    const closedAt = toUnixSeconds(ticket.closed_at);

    const people = [`Nyitotta <@${ticket.user_id}>`];
    if (ticket.claimed_by) people.push(`kezelte <@${ticket.claimed_by}>`);
    if (ticket.closed_by) people.push(`lezárta <@${ticket.closed_by}>`);
    const stats = [
      `Időtartam: ${formatDuration(Number(ticket.closed_at) - Number(ticket.created_at))}`,
      `${transcript.messageCount} üzenet`,
    ];
    const lines = [
      `### 🔒 Lezárt ticket · ${formatTicketId(ticket.ticket_number)}`,
      `${category?.emoji ?? '🎫'} ${category?.label ?? ticket.category} · ${people.join(', ')}`,
      stats.join(' · '),
      ticket.close_reason ? `Indok: ${truncate(ticket.close_reason, 500)}` : null,
      transcript.tooLarge ? `⚠️ ${transcript.tooLarge} túl nagy csatolmány nem fért fel a naplóba (a nevük az átiratban).` : null,
      openedAt && closedAt ? `-# Megnyitva <t:${openedAt}:f> · lezárva <t:${closedAt}:f>` : null,
    ].filter(Boolean);

    const container = new ContainerBuilder().setAccentColor(CLOSED_ACCENT);
    container.addTextDisplayComponents(text(lines.join('\n')));
    container.addFileComponents(new FileBuilder().setURL(`attachment://${fileName}`));
    // Előbb a csatolmányok: ha valamelyik nem menthető, a lezárás nem kerül készként a naplóba.
    const label = `ticket ${formatTicketId(ticket.ticket_number)}`;
    await archiveAttachments({ logChannel, label, plan: transcript.attachments });
    await withRetry(() => logChannel.send({
      components: [container],
      files: [new AttachmentBuilder(Buffer.from(transcript.text, 'utf8'), { name: fileName })],
      allowedMentions: { parse: [] },
      flags: MessageFlags.IsComponentsV2,
    }));
  }

  // Olvasható átirat: fejléc a ticket adataival, az űrlap válaszai, majd az üzenetek magyar idővel
  // (dátum csak napváltáskor), a többsoros üzenetek behúzva, a csatolmányok nevével (a fájlok a naplóba kerülnek).
  async buildTranscript({ channel, ticket, category }) {
    const messages = [];
    let before;
    for (let batch = 0; batch < MAX_TRANSCRIPT_BATCHES; batch += 1) {
      // Sikertelen lekérésnél hiba: egy csonka átirat után nem törlődhet a csatorna.
      const page = await withRetry(() => channel.messages.fetch({ limit: 100, before }));
      if (!page?.size) break;
      messages.push(...page.values());
      before = page.last()?.id;
      if (page.size < 100) break;
    }
    messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

    const attachmentPlan = planAttachments(
      messages.filter((message) => message.author?.id !== this.client.user?.id),
      { premiumTier: channel.guild?.premiumTier },
    );
    const metadata = parseTicketMetadata(ticket.metadata_json);
    const names = new Map();
    const nameOf = (userId, fallback) => names.get(userId) ?? fallback ?? userId ?? 'ismeretlen';
    for (const message of messages) {
      if (message.author) names.set(message.author.id, message.member?.displayName ?? message.author.globalName ?? message.author.username);
      for (const user of message.mentions?.users?.values?.() ?? []) {
        if (!names.has(user.id)) names.set(user.id, user.globalName ?? user.username);
      }
    }
    // Az említések az átiratban névvel szerepelnek, nem nyers azonosítóval.
    const guild = channel.guild;
    const readable = (content) => content
      .replace(/<@!?(\d+)>/g, (match, id) => `@${nameOf(id)}`)
      .replace(/<@&(\d+)>/g, (match, id) => `@${guild?.roles?.cache?.get(id)?.name ?? 'rang'}`)
      .replace(/<#(\d+)>/g, (match, id) => `#${guild?.channels?.cache?.get(id)?.name ?? 'csatorna'}`);

    const header = [
      `Ticket ${formatTicketId(ticket.ticket_number)} · ${category?.label ?? ticket.category}`,
      `Nyitotta:  ${nameOf(ticket.user_id, metadata?.requesterTag)} (${ticket.user_id})`,
      `Megnyitva: ${formatDateTime(ticket.created_at)}`,
      `Lezárva:   ${formatDateTime(ticket.closed_at)}${ticket.closed_by ? ` · ${nameOf(ticket.closed_by)}` : ''}`,
      ticket.claimed_by ? `Kezelte:   ${nameOf(ticket.claimed_by)}` : null,
      ticket.close_reason ? `Indok:     ${ticket.close_reason}` : null,
    ].filter(Boolean);

    const body = [];
    const fieldEntries = (metadata?.fieldEntries ?? []).filter((entry) => entry?.value && entry.value !== 'Nincs megadva');
    if (fieldEntries.length) {
      body.push('Űrlap', '');
      for (const entry of fieldEntries) {
        body.push(`${entry.label}:`, ...String(entry.value).split('\n').map((line) => `  ${line}`), '');
      }
      body.push('─'.repeat(48), '');
    }

    let lastDay = null;
    let messageCount = 0;
    for (const message of messages) {
      // A bot saját üzenetei (kártyák, értesítések) nem részei a beszélgetésnek; a lényegük a fejlécben van.
      if (message.author?.id === this.client.user?.id) continue;
      const content = readable((message.content ?? '').trim());
      const attachments = [...message.attachments.values()].map((attachment) => {
        const file = attachmentPlan.get(attachment.id ?? attachment.url);
        return file.tooLarge ? `${file.name} (túl nagy, ${Math.round(file.size / 1024 / 1024)} MB: nincs elmentve)` : file.name;
      });
      if (!content && !attachments.length) continue;

      const day = DATE_FORMATTER.format(new Date(message.createdTimestamp));
      if (day !== lastDay) {
        body.push(`— ${day} —`);
        lastDay = day;
      }
      const time = TIME_FORMATTER.format(new Date(message.createdTimestamp));
      const author = nameOf(message.author?.id, message.author?.username);
      const [first = '', ...rest] = content.split('\n');
      body.push(`[${time}] ${author}: ${first}`.trimEnd());
      for (const line of rest) body.push(`        ${line}`);
      for (const name of attachments) body.push(`        📎 ${name}`);
      messageCount += 1;
    }
    if (!messageCount) body.push('(A ticketben nem volt üzenet.)');

    return {
      text: [...header, '═'.repeat(48), '', ...body].join('\n'),
      messageCount,
      attachments: attachmentPlan,
      tooLarge: [...attachmentPlan.values()].filter((file) => file.tooLarge).length,
    };
  }
}

module.exports = TicketManager;
module.exports.SUSPENSION_TICKET_BUTTON_ID = SUSPENSION_TICKET_BUTTON_ID;
