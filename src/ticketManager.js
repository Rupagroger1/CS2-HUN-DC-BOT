const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  MessageFlags,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const {
  createTicketRecord,
  closeTicketRecord,
  getTicketByChannel,
  getOpenTicketByUser,
  countOpenTicketsForUser,
} = require('./tickets');

const DEFAULT_CATEGORIES = [
  {
    id: 'general',
    label: 'Általános kérdés',
    shortLabel: 'Kérdés',
    emoji: '❔',
    buttonStyle: ButtonStyle.Primary,
    description: 'Segítség, információ, technikai gond vagy közösségi kérdés a szerverrel kapcsolatban.',
    panelHint: 'Kattintás után egy rövid űrlap indul, ahol leírhatod a problémát és a fontos részleteket.',
    formFields: [
      {
        key: 'topic',
        label: 'Mi a kérdés röviden?',
        placeholder: 'Pl.: nem működik a rang kiosztás',
        style: 'short',
        required: true,
      },
      {
        key: 'details',
        label: 'Írd le a helyzetet részletesen',
        placeholder: 'Mi történt, mikor jelentkezett, mit próbáltál már?',
        style: 'paragraph',
        required: true,
      },
    ],
    primaryFieldKey: 'topic',
    welcomeMessage: {
      description: [
        'A ticketed megnyílt, a staff ebben a csatornában fog válaszolni.',
        'Ha közben új információd van, írd meg ide egy új üzenetben.',
      ],
      fields: [
        { name: 'Téma', key: 'topic' },
        { name: 'Részletek', key: 'details' },
      ],
      nextSteps: 'Ha képernyőkép vagy hibalink segít, küldd el ebbe a ticketbe.',
    },
  },
  {
    id: 'cheater-report',
    label: 'Játékos jelentése',
    emoji: '🚨',
    shortLabel: 'Jelentés',
    buttonStyle: ButtonStyle.Danger,
    description: 'Csalás, szabálysértés, provokáció vagy más játékosi ügy bejelentése.',
    panelHint: 'Jelentéshez bizonyíték kell. A ticket után rögtön add meg a játékost, a történteket és a bizonyítékot.',
    formFields: [
      {
        key: 'reportedPlayer',
        label: 'Kit szeretnél jelenteni?',
        placeholder: 'Felhasználónév, Discord ID vagy profil link',
        style: 'short',
        required: true,
      },
      {
        key: 'incident',
        label: 'Mi történt pontosan?',
        placeholder: 'Röviden írd le a szabálysértést, időpontot és helyszínt',
        style: 'paragraph',
        required: true,
      },
      {
        key: 'evidence',
        label: 'Bizonyíték / link / clip',
        placeholder: 'YouTube, Streamable, Discord üzenet link vagy rövid megjegyzés',
        style: 'paragraph',
        required: true,
      },
    ],
    primaryFieldKey: 'reportedPlayer',
    welcomeMessage: {
      description: [
        'A jelentésed megérkezett, az adminok itt fogják átnézni.',
        'Ha van további bizonyíték, képernyőkép vagy videó, küldd be ebbe a ticketbe.',
      ],
      fields: [
        { name: 'Bejelentett játékos', key: 'reportedPlayer' },
        { name: 'Esemény leírása', key: 'incident' },
        { name: 'Bizonyíték', key: 'evidence' },
      ],
      nextSteps: 'A vizsgálat sebessége a beküldött bizonyíték minőségétől és a staff elérhetőségétől függ.',
    },
  },
  {
    id: 'partnership',
    label: 'Partnerség / együttműködés',
    emoji: '🤝',
    shortLabel: 'Partnerség',
    buttonStyle: ButtonStyle.Success,
    description: 'Szponzoráció, közös projekt, médiaajánlat vagy üzleti megkeresés.',
    panelHint: 'A kattintás után rögtön megadhatod a brandet, az ajánlat lényegét és az elérhetőséget.',
    formFields: [
      {
        key: 'brand',
        label: 'Melyik brand / csapat / projekt keres?',
        placeholder: 'Cégnév, szervernév vagy projekt neve',
        style: 'short',
        required: true,
      },
      {
        key: 'proposal',
        label: 'Mi az ajánlat vagy együttműködés lényege?',
        placeholder: 'Rövid projektleírás, cél, várható megjelenés',
        style: 'paragraph',
        required: true,
      },
      {
        key: 'contact',
        label: 'Kapcsolattartó és elérhetőség',
        placeholder: 'Név, Discord, e-mail vagy más közvetlen elérhetőség',
        style: 'paragraph',
        required: true,
      },
    ],
    primaryFieldKey: 'brand',
    welcomeMessage: {
      description: [
        'Az együttműködési megkeresésed rögzítve lett.',
        'A vezetőség ebben a ticketben fog visszajelezni, ha szükség lesz további részletekre.',
      ],
      fields: [
        { name: 'Brand / projekt', key: 'brand' },
        { name: 'Ajánlat', key: 'proposal' },
        { name: 'Kapcsolat', key: 'contact' },
      ],
      nextSteps: 'Ha van médiaanyag, referencia vagy ajánlati csomag, küldd be ide csatolmányként.',
    },
  },
];

const CREATE_MODAL_PREFIX = 'ticket:modal:create:';
const MAX_MODAL_TITLE_LENGTH = 45;
const MAX_INPUT_LABEL_LENGTH = 45;
const MAX_INPUT_PLACEHOLDER_LENGTH = 100;
const MAX_PANEL_HINT_LENGTH = 180;
const MAX_TICKET_DETAIL_LINES = 4;
const MAX_TICKET_DETAIL_LINE_LENGTH = 140;
const HU_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function clampText(value, maxLength, fallback = '') {
  const text = typeof value === 'string' && value.trim() ? value : fallback;
  if (!text) {
    return '';
  }
  if (!Number.isFinite(maxLength) || maxLength < 1) {
    return text;
  }
  if (text.length <= maxLength) {
    return text;
  }
  const safeLength = Math.max(1, maxLength - 3);
  return `${text.slice(0, safeLength)}...`;
}

function truncate(input, maxLength = 1000) {
  return clampText(typeof input === 'string' ? input : String(input ?? ''), maxLength, '');
}

function normalizeInputStyle(style) {
  return String(style).toLowerCase() === 'paragraph'
    ? TextInputStyle.Paragraph
    : TextInputStyle.Short;
}

function formatTicketId(ticketNumber) {
  return `#${String(ticketNumber ?? '????').padStart(4, '0')}`;
}

function normalizeTimestamp(timestampMs) {
  const value = Number(timestampMs);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function formatHumanDateTime(timestampMs) {
  const normalized = normalizeTimestamp(timestampMs);
  return normalized ? HU_DATE_TIME_FORMATTER.format(new Date(normalized)) : 'Ismeretlen';
}

function formatRelativeAge(timestampMs) {
  const normalized = normalizeTimestamp(timestampMs);
  if (!normalized) {
    return 'Ismeretlen időpont';
  }

  const diff = Math.max(0, Date.now() - normalized);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const month = 30 * day;

  if (diff < minute) return 'épp most';
  if (diff < hour) return `${Math.max(1, Math.round(diff / minute))} perce`;
  if (diff < day) return `${Math.max(1, Math.round(diff / hour))} órája`;
  if (diff < month) return `${Math.max(1, Math.round(diff / day))} napja`;
  return `${Math.max(1, Math.round(diff / month))} hónapja`;
}

function formatTimelineValue(timestampMs) {
  const normalized = normalizeTimestamp(timestampMs);
  if (!normalized) {
    return 'Ismeretlen';
  }
  return `${formatHumanDateTime(normalized)}\n${formatRelativeAge(normalized)}`;
}

function formatDurationParts(durationMs) {
  const normalized = Number(durationMs);
  if (!Number.isFinite(normalized) || normalized <= 0) {
    return [];
  }

  const units = [
    { ms: 24 * 60 * 60 * 1000, label: 'nap' },
    { ms: 60 * 60 * 1000, label: 'óra' },
    { ms: 60 * 1000, label: 'perc' },
  ];

  let remaining = normalized;
  const parts = [];

  for (const unit of units) {
    const count = Math.floor(remaining / unit.ms);
    if (count > 0 || (parts.length === 0 && unit.label === 'perc')) {
      parts.push(`${Math.max(count, parts.length === 0 && unit.label === 'perc' ? 1 : count)} ${unit.label}`);
      remaining -= count * unit.ms;
    }
    if (parts.length >= 2) {
      break;
    }
  }

  return parts;
}

function formatDurationHuman(durationMs) {
  const parts = formatDurationParts(durationMs);
  return parts.length ? parts.join(' ') : 'kevesebb mint 1 perc';
}

function formatTicketUserValue(userId) {
  if (!userId) {
    return 'Ismeretlen';
  }
  return `<@${userId}>\nAzonosító: \`${userId}\``;
}

function sanitizeTicketFieldValue(value) {
  const normalized = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' • ');
  return normalized || 'Nincs megadva';
}

function buildTicketDetailSummary(fields, fieldValues, primaryFieldKey) {
  const lines = [];
  let hiddenCount = 0;

  for (const field of fields ?? []) {
    if (field.key === primaryFieldKey) {
      continue;
    }

    const value = sanitizeTicketFieldValue(fieldValues?.[field.key]);
    if (!value || value === 'Nincs megadva') {
      continue;
    }

    if (lines.length >= MAX_TICKET_DETAIL_LINES) {
      hiddenCount += 1;
      continue;
    }

    lines.push(`• ${field.label}: ${truncate(value, MAX_TICKET_DETAIL_LINE_LENGTH)}`);
  }

  if (hiddenCount > 0) {
    lines.push(`• +${hiddenCount} további mező`);
  }

  return lines.length > 0
    ? truncate(lines.join('\n'), 1024)
    : 'Nincs további adat.';
}

function getCategoryFormFields(category) {
  if (Array.isArray(category?.formFields) && category.formFields.length > 0) {
    return category.formFields.slice(0, 5).map((field, index) => ({
      key: typeof field?.key === 'string' && field.key.trim() ? field.key.trim() : `field_${index + 1}`,
      label: clampText(field?.label, MAX_INPUT_LABEL_LENGTH, `Mező ${index + 1}`),
      placeholder: clampText(field?.placeholder, MAX_INPUT_PLACEHOLDER_LENGTH, ''),
      style: normalizeInputStyle(field?.style),
      required: field?.required !== false,
      summary: field?.summary !== false,
    }));
  }

  const subject = category?.formFields?.subject ?? {};
  const details = category?.formFields?.details ?? {};
  return [
    {
      key: 'subject',
      label: clampText(subject.label, MAX_INPUT_LABEL_LENGTH, 'Tárgy'),
      placeholder: clampText(subject.placeholder, MAX_INPUT_PLACEHOLDER_LENGTH, 'Röviden foglald össze a témát'),
      style: TextInputStyle.Short,
      required: true,
      summary: true,
    },
    {
      key: 'details',
      label: clampText(details.label, MAX_INPUT_LABEL_LENGTH, 'Részletek'),
      placeholder: clampText(details.placeholder, MAX_INPUT_PLACEHOLDER_LENGTH, 'Írj minden fontos részletet'),
      style: TextInputStyle.Paragraph,
      required: false,
      summary: true,
    },
  ];
}

function getFieldValueMap(fields, interaction) {
  const values = {};
  for (const field of fields) {
    const rawValue = interaction.fields.getTextInputValue(`ticket_${field.key}`)?.trim();
    values[field.key] = rawValue || 'Nincs megadva';
  }
  return values;
}

function getPrimaryTicketValue(category, fieldValues, fields) {
  const preferredKey = category?.primaryFieldKey;
  if (preferredKey && fieldValues[preferredKey]) {
    return fieldValues[preferredKey];
  }

  const firstField = fields.find((field) => field.summary !== false);
  return firstField ? fieldValues[firstField.key] ?? 'Nincs megadva' : 'Nincs megadva';
}

function buildTicketMetadata({ requester, category, fields, fieldValues }) {
  return {
    requesterTag: requester?.tag ?? requester?.username ?? null,
    categoryLabel: category?.label ?? null,
    fieldEntries: (fields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      value: sanitizeTicketFieldValue(fieldValues?.[field.key]),
    })),
  };
}

function parseTicketMetadata(rawValue) {
  if (!rawValue) {
    return null;
  }

  if (typeof rawValue === 'object') {
    return rawValue;
  }

  try {
    return JSON.parse(rawValue);
  } catch {
    return null;
  }
}

class TicketManager {
  constructor(client, options = {}) {
    this.client = client;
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
    // Serializes concurrent ticket-creation attempts per guild:user, so two near-simultaneous
    // modal submissions (e.g. clicking two different category buttons back to back) can't both
    // pass the open-ticket/limit check before either INSERT lands, which would otherwise create
    // two open tickets for one user and bypass maxOpenTicketsPerUser.
    this.ticketCreationLocks = new Map();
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
        const active = this.ticketCreationLocks.get(key);
        if (active === queued) {
          this.ticketCreationLocks.delete(key);
        }
      }, 0);
    }
  }

  isTicketButton(customId) {
    return typeof customId === 'string'
      && (customId.startsWith('ticket:create:') || customId === 'ticket:delete');
  }

  isTicketModal(customId) {
    return typeof customId === 'string'
      && customId.startsWith(CREATE_MODAL_PREFIX);
  }

  async resolveGuildChannel(guild, channelId) {
    if (!guild || !channelId) return null;
    return guild.channels.cache.get(channelId)
      ?? await guild.channels.fetch(channelId).catch(() => null);
  }

  buildPanelEmbed(guild) {
    const categoryFields = this.categories.map((category) => ({
      name: `${category.emoji ?? '🎫'} ${category.label}`,
      value: category.description,
      inline: false,
    }));

    return new EmbedBuilder()
      .setColor(0x2563eb)
      .setAuthor({
        name: 'Counter-Strike 2 Hungary – Ticketrendszer',
        iconURL: guild?.iconURL?.({ size: 128 }) ?? undefined,
      })
      .setTitle('Ticket nyitás')
      .setDescription([
        'Válaszd ki a megfelelő kategóriát, majd töltsd ki a rövid űrlapot.',
        'A ticket ezután automatikusan létrejön, és a staff ott fog válaszolni.',
      ].join('\n'))
      .addFields(
        ...categoryFields,
        {
          name: 'Fontos',
          value: [
            '• Egy problémára egy ticketet nyiss.',
            '• Játékos jelentéshez bizonyíték szükséges.',
            '• A válaszidő a staff elérhetőségétől függ.',
          ].join('\n'),
          inline: false,
        },
      )
  }

  buildPanelComponents() {
    const rows = [];
    const buttons = this.categories.map((category) => new ButtonBuilder()
      .setCustomId(`ticket:create:${category.id}`)
      .setStyle(category.buttonStyle ?? ButtonStyle.Primary)
      .setLabel(category.shortLabel ?? category.label)
      .setEmoji(category.emoji ?? undefined));

    for (let i = 0; i < buttons.length; i += 5) {
      rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
    }

    return rows;
  }

  async deployPanel({ channel, executor }) {
    if (!channel?.isTextBased()) {
      throw new Error('A jegypanelt csak szöveges csatornába lehet küldeni.');
    }

    const embed = this.buildPanelEmbed(channel.guild);
    const components = this.buildPanelComponents();

    await channel.send({ embeds: [embed], components });
    return { channelId: channel.id, createdBy: executor?.id ?? null };
  }

  async handleButton(interaction) {
    const { customId } = interaction;

    if (customId === 'ticket:delete') {
      await this.handleDeleteButton(interaction);
      return;
    }

    if (customId.startsWith('ticket:create:')) {
      const categoryId = customId.split(':')[2];
      await this.presentCreateModal(interaction, categoryId);
    }
  }

  async presentCreateModal(interaction, categoryId) {
    const category = this.categoryMap.get(categoryId);
    if (!category) {
      await interaction.reply({
        content: 'Ismeretlen ticket kategória. Kérlek próbáld újra.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const fields = getCategoryFormFields(category);
    const modalTitle = clampText(
      `${category.emoji ?? '🎟️'} ${category.label}`,
      MAX_MODAL_TITLE_LENGTH,
      'Ticket nyitása',
    );

    const modal = new ModalBuilder()
      .setCustomId(`${CREATE_MODAL_PREFIX}${categoryId}`)
      .setTitle(modalTitle);

    modal.addComponents(
      ...fields.map((field) => new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId(`ticket_${field.key}`)
          .setLabel(field.label)
          .setPlaceholder(field.placeholder)
          .setStyle(field.style)
          .setRequired(field.required),
      )),
    );

    await interaction.showModal(modal);
  }

  async handleModal(interaction) {
    const { customId } = interaction;
    if (!this.isTicketModal(customId)) return;

    try {
      if (!interaction.deferred && !interaction.replied) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }

      const guild = interaction.guild;
      if (!guild) {
        await interaction.editReply({ content: 'Csak szerveren működik.' });
        return;
      }

      const categoryId = customId.replace(CREATE_MODAL_PREFIX, '');
      const category = this.categoryMap.get(categoryId);
      if (!category) {
        await interaction.editReply({ content: 'Ismeretlen kategória.' });
        return;
      }

      const requester = interaction.user;
      const fields = getCategoryFormFields(category);
      const fieldValues = getFieldValueMap(fields, interaction);

      const created = await this.runTicketCreationSerial(guild.id, requester.id, async () => {
        const { openTicket, openCount } = await this.getCleanTicketState(guild, requester.id);
        if (openTicket || openCount >= this.maxOpenTicketsPerUser) {
          return { blocked: true, openTicket };
        }

        return this.createTicketChannel({
          guild,
          requester,
          category,
          fields,
          fieldValues,
        });
      });

      if (created?.blocked) {
        await interaction.editReply({
          content: created.openTicket
            ? `Már van egy nyitott ticketed: <#${created.openTicket.channel_id}>. Zárd le, mielőtt újat nyitsz.`
            : 'Elérted a maximális nyitott ticketek számát. Zárj le egyet, hogy újat nyithass.',
        });
        return;
      }

      if (!created) {
        await interaction.editReply({ content: 'Nem sikerült létrehozni a ticketet. Próbáld újra később.' });
        return;
      }

      await interaction.editReply({
        content: `Ticket létrehozva: <#${created.channel.id}>`,
      });
    } catch (error) {
      console.error('Ticket modal hiba:', error);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: 'Hiba történt a ticket létrehozásakor. Próbáld újra később.',
        }).catch(() => {});
      } else {
        await interaction.reply({
          content: 'Hiba történt a ticket létrehozásakor. Próbáld újra később.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
      }
    }
  }

  async createTicketChannel({ guild, requester, category, fields, fieldValues }) {
    try {
      const subject = getPrimaryTicketValue(category, fieldValues, fields);
      const details = fields
        .map((field) => `${field.label}: ${fieldValues[field.key]}`)
        .join('\n');
      const parent = this.categoryId
        ? await this.resolveGuildChannel(guild, this.categoryId)
        : null;
      const botMember = guild.members.me
        ?? await guild.members.fetch(guild.client.user.id).catch(() => null);

      const channel = await guild.channels.create({
        name: `ticket-${requester.username.slice(0, 16).toLowerCase()}`,
        type: ChannelType.GuildText,
        parent: parent?.type === ChannelType.GuildCategory ? parent.id : undefined,
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          ...(botMember ? [{
            id: botMember.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.AttachFiles,
            ],
          }] : []),
          {
            id: requester.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
          },
          ...[...this.supportRoleIds].map((roleId) => ({
            id: roleId,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
          })),
        ],
      });

      let record;
      try {
        record = await createTicketRecord({
          guildId: guild.id,
          userId: requester.id,
          channelId: channel.id,
          category: category.id,
          subject,
          metadata: buildTicketMetadata({ requester, category, fields, fieldValues }),
        });
      } catch (error) {
        if (channel?.deletable) {
          await channel.delete('Ticket létrehozása meghiúsult (adatbázis hiba)').catch(() => {});
        }
        throw error;
      }

      // Innentől a csatorna és a DB rekord is létrejött - egy hiba a lenti, kevésbé kritikus
      // lépésekben (névfrissítés/üdvözlő üzenet/log) nem szabad, hogy a teljes létrehozást
      // sikertelennek jelezze: a felhasználó ekkor egy valóban létező, de "elárvult" nyitott
      // ticketet kapna, ami blokkolná az újrapróbálkozást, miközben a bot hibát mutat neki.
      // Minden lépést külön védünk, és a végén mindig a valós {channel, record} eredményt
      // adjuk vissza.
      await this.updateChannelName(channel, record.ticketNumber, requester.username).catch((error) => {
        console.error(`Ticket csatornanev frissitese sikertelen (ticket #${record.ticketNumber}):`, error);
      });

      try {
        await this.sendTicketWelcomeMessage({
          channel,
          requester,
          category,
          fields,
          fieldValues,
          ticketNumber: record.ticketNumber,
        });
      } catch (error) {
        console.error(`Ticket udvozlo uzenet kuldese sikertelen (ticket #${record.ticketNumber}):`, error);
      }

      try {
        await this.logTicketEvent('create', {
          guild,
          channel,
          requester,
          category,
          subject,
          details,
          fields,
          fieldValues,
          ticketNumber: record.ticketNumber,
          createdAt: record.createdAt,
        });
      } catch (error) {
        console.error(`Ticket letrehozas logolasa sikertelen (ticket #${record.ticketNumber}):`, error);
      }

      return { channel, record };
    } catch (error) {
      console.error('Ticket csatorna létrehozási hiba:', error);
      return null;
    }
  }

  async updateChannelName(channel, ticketNumber, username) {
    const suffix = username
      ? `-${username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`
      : '';
    const padded = String(ticketNumber).padStart(4, '0');
    const targetName = `ticket-${padded}${suffix}`;

    if (channel.name !== targetName) {
      await channel.setName(targetName).catch(() => {});
    }
  }

  async sendTicketWelcomeMessage({
    channel,
    requester,
    category,
    fields,
    fieldValues,
    ticketNumber,
  }) {
    const welcome = category.welcomeMessage ?? {};
    const descriptionLines = Array.isArray(welcome.description) && welcome.description.length > 0
      ? welcome.description
      : [
        'Köszönjük, hogy kitöltötted a ticket űrlapot!',
        'A csapat itt fog reagálni, addig is bátran ossz meg minden kiegészítő információt vagy bizonyítékot.',
      ];

    const fieldsConfig = Array.isArray(welcome.fields) && welcome.fields.length > 0
      ? welcome.fields
      : [
        { name: 'Összefoglaló', key: category.primaryFieldKey ?? fields[0]?.key ?? 'subject' },
        { name: 'Kategória', value: category.label },
      ];

    const embed = new EmbedBuilder()
      .setColor(0x38bdf8)
      .setTitle(`${category.emoji ?? '🎫'} ${category.label} • #${String(ticketNumber).padStart(4, '0')}`)
      .setDescription(descriptionLines.join('\n'))
      .addFields(
        ...fieldsConfig.map((field) => ({
          name: field.name,
          value: truncate(field.value ?? fieldValues?.[field.key] ?? 'N/A', 1024),
        })),
      );

    if (welcome.nextSteps) {
      embed.addFields({
        name: 'Következő lépés',
        value: welcome.nextSteps,
      });
    }

    embed.setTimestamp();

    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket:delete')
        .setLabel('Lezárás')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('🔒'),
    );

    await channel.send({
      content: `<@${requester.id}>`,
      embeds: [embed],
      components: [closeRow],
      allowedMentions: {
        users: [requester.id],
        roles: [],
        parse: [],
      },
    });
  }

  async handleDeleteButton(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({ content: 'Csak szerveren működik.', flags: MessageFlags.Ephemeral });
      return;
    }

    const hasSupportRole = interaction.member?.roles?.cache?.some((role) => this.supportRoleIds.has(role.id));
    const hasAdminPerm = Boolean(
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
      || interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels),
    );
    const ticket = await getTicketByChannel(guild.id, interaction.channelId);
    const isOwner = ticket ? ticket.user_id === interaction.user.id : false;

    if (!isOwner && !hasSupportRole && !hasAdminPerm) {
      await interaction.reply({
        content: 'Ehhez a gombhoz nincs jogosultságod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    if (!ticket) {
      const channel = interaction.channel;
      const canDelete = Boolean(channel?.deletable);
      if (canDelete) {
        await channel.delete('Ticket törlése (nincs DB rekord)').catch(() => {});
        await interaction.editReply({ content: 'Ticket lezárva, csatorna törölve.' }).catch(() => {});
      } else {
        await interaction.editReply({
          content: 'Nem találtam ticket rekordot, és nincs jogosultságom törölni a csatornát.',
        }).catch(() => {});
      }
      return;
    }

    const result = await this.closeTicket({
      guild,
      channelId: interaction.channelId,
      closedBy: interaction.user,
      reason: 'Törlés gomb megnyomva',
      suppressChannelNotice: true,
    });

    if (!result.success && result.code !== 'already_closed') {
      await interaction.editReply({
        content: result.message ?? 'Nem találtam ticketet ehhez a csatornához.',
      });
      return;
    }

    const channel = result.channel ?? interaction.channel;
    const canDelete = Boolean(channel?.deletable);
    const deleted = Boolean(result.deleted);
    await interaction.editReply({
      content: deleted
        ? 'Ticket lezárva, a csatorna törölve.'
        : canDelete
          ? 'Ticket lezárva, csatorna törlése folyamatban.'
          : 'Ticket lezárva, de nincs jogosultságom törölni a csatornát.',
    });
  }

  async closeTicket({
    guild,
    channelId,
    closedBy,
    reason,
    suppressChannelNotice = false,
    deleteChannel = true,
  }) {
    const ticket = await getTicketByChannel(guild.id, channelId);
    if (!ticket) {
      return { success: false, code: 'not_found', message: 'Nem találtam ticketet ehhez a csatornához.', ticket: null };
    }

    const channel = guild.channels.cache.get(channelId)
      ?? await guild.channels.fetch(channelId).catch(() => null);

    if (ticket.status !== 'open') {
      const alreadyResult = {
        success: false,
        code: 'already_closed',
        message: 'Ez a ticket már lezárult.',
        ticket,
        channel,
      };
      if (deleteChannel && channel?.deletable) {
        await channel.delete('Ticket törlése (már lezárva)').catch(() => {});
        return { ...alreadyResult, deleted: true };
      }
      return { ...alreadyResult, deleted: false };
    }

    const updateResult = await closeTicketRecord({
      guildId: guild.id,
      channelId,
      closedBy: closedBy?.id,
      reason,
    });

    if (!updateResult.changes) {
      return { success: false, code: 'already_closed', message: 'Ez a ticket már lezárult.', ticket, channel };
    }

    if (channel) {
      await this.lockChannel(channel, ticket.user_id);
    }

    if (!suppressChannelNotice && channel) {
      const embed = new EmbedBuilder()
        .setColor(0xf97316)
        .setTitle('🔒 Ticket lezárva')
        .addFields(
          { name: 'Ticket', value: `#${String(ticket.ticket_number).padStart(4, '0')}` },
          { name: 'Lezárta', value: closedBy ? `<@${closedBy.id}>` : 'Ismeretlen' },
          { name: 'Indok', value: reason || 'Nincs megadva.' },
        )
        .setTimestamp();
      await channel.send({ embeds: [embed] }).catch(() => {});
    }

    // Lezáráskor teljes napló és összegző megy a log csatornába
    if (channel) {
      await this.sendTicketTranscript({
        guild,
        channel,
        ticketNumber: ticket.ticket_number,
        requesterId: ticket.user_id,
        closedById: closedBy?.id ?? null,
        ticket,
        closedAt: updateResult.closedAt,
      });
    }

    let deleted = false;
    if (deleteChannel && channel?.deletable) {
      await channel.delete('Ticket törlése').catch(() => {});
      deleted = true;
    }

    return { success: true, code: 'closed', ticket, channel, deleted };
  }

  async lockChannel(channel, requesterId) {
    const overwrites = channel.permissionOverwrites.cache.get(requesterId);
    if (overwrites) {
      await channel.permissionOverwrites.edit(requesterId, {
        SendMessages: false,
        AttachFiles: false,
      }).catch(() => {});
    }
  }

  async getCleanTicketState(guild, userId) {
    if (!guild) {
      return { openTicket: null, openCount: 0 };
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const [openTicket, openCount] = await Promise.all([
        getOpenTicketByUser(guild.id, userId),
        countOpenTicketsForUser(guild.id, userId),
      ]);

      if (!openTicket || openCount === 0) {
        return { openTicket: null, openCount: 0 };
      }

      const channel = await this.resolveGuildChannel(guild, openTicket.channel_id);
      if (channel) {
        return { openTicket, openCount };
      }

      await closeTicketRecord({
        guildId: guild.id,
        channelId: openTicket.channel_id,
        closedBy: this.client.user?.id,
        reason: 'Automatikus lezárás: a ticket csatornája hiányzik (manuális törlés?).',
      }).catch(() => {});
    }

    console.warn(`TicketManager: nem sikerült megtisztítani a nyitott ticketeket ${userId} felhasználóhoz (${guild.id}).`);
    return { openTicket: null, openCount: 0 };
  }

  async logTicketEvent(type, payload) {
    if (!this.logChannelId) return;

    if (type !== 'create') {
      return; // csak nyitáskor logolunk; lezáráskor a transcript megy
    }

    const guild = payload.guild ?? this.client.guilds.cache.get(payload.guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(this.logChannelId)
      ?? await guild.channels.fetch(this.logChannelId).catch(() => null);
    if (!logChannel?.isTextBased()) return;

    const openedAt = normalizeTimestamp(payload.createdAt) ?? Date.now();
    const summaryValue = getPrimaryTicketValue(payload.category, payload.fieldValues ?? {}, payload.fields ?? []);
    const compactDetails = buildTicketDetailSummary(
      payload.fields ?? [],
      payload.fieldValues ?? {},
      payload.category?.primaryFieldKey,
    );
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setAuthor({
        name: 'Counter-Strike 2 Hungary – Ticketnapló',
        iconURL: guild.iconURL?.({ size: 128 }) ?? undefined,
      })
      .setTitle('Ticket megnyitva')
      .setDescription('Új ügy érkezett a ticket rendszerből.')
      .addFields(
        { name: 'Ticket ID', value: formatTicketId(payload.ticketNumber), inline: true },
        { name: 'Kategória', value: payload.category.label, inline: true },
        { name: 'Csatorna', value: `<#${payload.channel.id}>`, inline: true },
        { name: 'Nyitó tag', value: formatTicketUserValue(payload.requester.id), inline: true },
        { name: 'Nyitás ideje', value: formatTimelineValue(openedAt), inline: true },
        { name: 'Tárgy', value: truncate(sanitizeTicketFieldValue(summaryValue), 1024), inline: false },
        { name: 'Űrlap összegzés', value: compactDetails, inline: false },
      );

    const roleMentions = this.supportRoleIds.size
      ? [...this.supportRoleIds].map((id) => `<@&${id}>`).join(' ')
      : null;

    await logChannel.send({
      content: roleMentions ?? undefined,
      embeds: [embed],
      allowedMentions: {
        parse: [],
        roles: this.supportRoleIds.size ? [...this.supportRoleIds] : [],
      },
    }).catch((error) => {
      console.error(`Ticket log esemeny kuldese sikertelen (${payload.ticketNumber ?? 'n/a'}):`, error);
    });
  }

  async sendTicketTranscript({
    guild,
    channel,
    ticketNumber,
    requesterId = null,
    closedById = null,
    ticket = null,
    closedAt = null,
  }) {
    if (!this.logChannelId || !channel?.isTextBased()) return;

    const logChannel = guild.channels.cache.get(this.logChannelId)
      ?? await guild.channels.fetch(this.logChannelId).catch(() => null);
    if (!logChannel?.isTextBased()) return;

    const lines = [];
    const ticketMetadata = parseTicketMetadata(ticket?.metadata_json);
    const openerName = ticketMetadata?.requesterTag ?? requesterId ?? 'ismeretlen';
    const openerFields = Array.isArray(ticketMetadata?.fieldEntries)
      ? ticketMetadata.fieldEntries.filter((entry) => entry?.value && entry.value !== 'Nincs megadva')
      : [];
    const openedAt = normalizeTimestamp(ticket?.created_at);

    if (openerFields.length > 0) {
      const ts = new Date(openedAt || Date.now()).toISOString();
      lines.push(`[${ts}] ${openerName}: [Ticket nyitó űrlap]`);
      for (const field of openerFields) {
        lines.push(`[${ts}] ${openerName}: ${field.label}: ${field.value}`);
      }
      lines.push(`[${ts}] ----`);
    }

    let before;
    let messageCount = 0;
    for (let i = 0; i < 10; i += 1) { // max ~1000 üzenet
      const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
      if (!batch || batch.size === 0) break;
      const sorted = [...batch.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
      for (const msg of sorted) {
        const ts = new Date(msg.createdTimestamp || Date.now()).toISOString();
        const author = msg.member?.displayName ?? msg.author?.tag ?? msg.author?.id ?? 'ismeretlen';
        const content = (msg.content ?? '').replace(/\s+/g, ' ').trim();
        const attachments = [...msg.attachments.values()].map((a) => a.url);
        const parts = [];
        if (content) parts.push(content);
        if (attachments.length) parts.push(attachments.join(' '));
        const lineBody = parts.join(' | ') || '(nincs szöveg, csak csatolmány)';
        lines.push(`[${ts}] ${author}: ${lineBody}`);
        messageCount += 1;
      }
      before = sorted[0]?.id;
      if (!before) break;
    }

    const transcriptText = lines.join('\n') || 'Nincs üzenet a ticketben.';
    const ticketTag = `ticket-${String(ticketNumber ?? '????').padStart(4, '0')}`;
    const buffer = Buffer.from(transcriptText, 'utf8');

    const resolvedClosedAt = normalizeTimestamp(closedAt) ?? Date.now();
    const durationMs = openedAt ? Math.max(0, resolvedClosedAt - openedAt) : null;
    const categoryLabel = ticket?.category ? this.categoryMap.get(ticket.category)?.label ?? ticket.category : 'Ismeretlen';
    const subject = ticket?.subject ?? 'Nincs megadva';

    const summaryEmbed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setAuthor({
        name: 'Counter-Strike 2 Hungary – Ticketnapló',
        iconURL: guild.iconURL?.({ size: 128 }) ?? undefined,
      })
      .setTitle('Ticket lezárva')
      .setDescription('A ticket lezárult, a teljes napló külön mellékletben érhető el.')
      .addFields(
        { name: 'Ticket ID', value: formatTicketId(ticketNumber), inline: true },
        { name: 'Kategória', value: categoryLabel, inline: true },
        { name: 'Üzenetek', value: String(messageCount), inline: true },
      );

    if (requesterId) {
      summaryEmbed.addFields({ name: 'Nyitotta', value: formatTicketUserValue(requesterId), inline: true });
    }
    if (closedById) {
      summaryEmbed.addFields({ name: 'Lezárta', value: formatTicketUserValue(closedById), inline: true });
    }
    if (openedAt) {
      summaryEmbed.addFields({ name: 'Nyitva', value: formatTimelineValue(openedAt), inline: true });
    }
    summaryEmbed.addFields({ name: 'Lezárva', value: formatTimelineValue(resolvedClosedAt), inline: true });
    if (durationMs) {
      summaryEmbed.addFields({ name: 'Időtartam', value: formatDurationHuman(durationMs), inline: true });
    }
    summaryEmbed.addFields({ name: 'Tárgy', value: truncate(sanitizeTicketFieldValue(subject), 1024), inline: false });

    await logChannel.send({
      embeds: [summaryEmbed],
      allowedMentions: { parse: [] },
    }).catch((error) => {
      console.error(`Ticket transcript osszegzo kuldese sikertelen (${formatTicketId(ticketNumber)}):`, error);
    });

    await logChannel.send({
      content: `Teljes ticket napló mellékletben • ${formatTicketId(ticketNumber)}`,
      files: [{ attachment: buffer, name: `SPOILER_${ticketTag}-log.txt` }],
      allowedMentions: { parse: [] },
    }).catch((error) => {
      // Ez a teljes ticket-beszelgetes archivuma - ha ez nem megy ki, a bizonyitek/naplo
      // csendben, nyom nelkul elveszik. Mindenkeppen logoljuk.
      console.error(`Ticket transcript melleklet kuldese sikertelen (${formatTicketId(ticketNumber)}):`, error);
    });
  }
}

module.exports = TicketManager;
