// Csapattárs-kereső: a játékos a panelen módot választ, egy űrlapon megadja a részleteket, a bot pedig
// kiírja a keresést a mód csatornájába. A hirdetés követi a jelentkezőket (létszámsáv + névsor), a
// "Csatlakozom" / "Kilépek" / "Lezárom" gombok működnek, és ha betelt a csapat, a bot privát (csak a
// csapattagoknak belépős) ideiglenes hangszobát nyit, majd a hirdetést "Megvan a csapat!" állapotba teszi.
//
// Minden hirdetés az adatbázisban él (lfg_posts), így újraindítás után is helyesen jár le, és a hangszobák
// is megtisztulnak. A rang-pingelések kézi írását a teammateSearchRouter figyeli, az nem része ennek.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { initDatabase, getJsonState, setJsonState } = require('../database');

const PREFIX = 'lfg2:';
const LEGACY_PREFIX = 'lfg:';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const SWEEP_INTERVAL_MS = MINUTE_MS;
const NEW_SEARCH_COOLDOWN_MS = 2 * MINUTE_MS;
const ROOM_EMPTY_GRACE_MS = 3 * MINUTE_MS;
const KEEP_FINISHED_POSTS_MS = 7 * 24 * HOUR_MS;
const NOTE_MAX_LENGTH = 300;

const STATUS = Object.freeze({
  OPEN: 'open',
  FULL: 'full',
  CLOSED: 'closed',
  EXPIRED: 'expired',
  REPLACED: 'replaced',
});

const MODES = {
  premier: {
    label: 'Premier',
    emoji: '<:Premier:1470112246456652088>',
    channelId: '1112063360679293018',
    roleId: '1113153371721957397',
    teamSize: 5,
    blurb: 'Rangsorolt 5v5, CS Ratinggel.',
  },
  versengo: {
    label: 'Versengő',
    emoji: '<:CS2:1444731345006755860>',
    channelId: '1268164921795809352',
    roleId: '1392158515346280459',
    teamSize: 5,
    blurb: 'Klasszikus 5v5 rangokkal.',
  },
  szarnyseged: {
    label: 'Szárnysegéd',
    emoji: '<:wingman:1470119816105824352>',
    channelId: '1268165013596672023',
    roleId: '1392158592286855301',
    teamSize: 2,
    blurb: '2v2, elég egyetlen társ.',
  },
  faceit: {
    label: 'Faceit',
    emoji: '<:faceit:1470112700163035300>',
    channelId: '1268262074597773372',
    roleId: '1392158697333194833',
    teamSize: 5,
    blurb: 'Külön platform, szintekkel és ELO-val.',
  },
};

// Premier: minden sávhoz tartozik egy kiemelt rang, azt a hirdetés megpingeli (mint eddig).
const PREMIER_RANKS = [
  { value: 'p1', label: '1 000 – 4 999', roleId: '1150393142042960042' },
  { value: 'p2', label: '5 000 – 9 999', roleId: '1150394065649668128' },
  { value: 'p3', label: '10 000 – 14 999', roleId: '1150394213494698044' },
  { value: 'p4', label: '15 000 – 19 999', roleId: '1150394592638795898' },
  { value: 'p5', label: '20 000 – 24 999', roleId: '1150394663958741122' },
  { value: 'p6', label: '25 000 – 29 999', roleId: '1150395181187739690' },
  { value: 'p7', label: '30 000 – 35 000', roleId: '1150394847149170749' },
].map((rank) => ({ ...rank, text: `Premier ${rank.label}` }));

const FACEIT_RANKS = [
  ['1', '100 – 500'],
  ['2', '501 – 750'],
  ['3', '751 – 900'],
  ['4', '901 – 1 050'],
  ['5', '1 051 – 1 200'],
  ['6', '1 201 – 1 350'],
  ['7', '1 351 – 1 530'],
  ['8', '1 531 – 1 750'],
  ['9', '1 751 – 2 000'],
  ['10', '2 001+'],
].map(([level, elo]) => ({
  value: `f${level}`,
  label: `${level}. szint (${elo} ELO)`,
  text: `Faceit ${level}. szint (${elo} ELO)`,
  roleId: null,
}));

const CS_RANKS = ['Silver', 'Gold Nova', 'Master Guardian', 'Legendary Eagle', 'Supreme', 'Global Elite']
  .map((name, index) => ({ value: `c${index}`, label: name, text: name, roleId: null }));

const RANKS_BY_MODE = {
  premier: PREMIER_RANKS,
  faceit: FACEIT_RANKS,
  versengo: CS_RANKS,
  szarnyseged: CS_RANKS,
};

const WHEN_OPTIONS = [
  { value: 'now', label: 'Most azonnal', ttlMs: 20 * MINUTE_MS },
  { value: 'tonight', label: 'Ma este', ttlMs: 3 * HOUR_MS },
  { value: 'later', label: 'Később, megbeszéljük', ttlMs: 3 * HOUR_MS },
];

const COLORS = {
  open: 0x1565c0,
  full: 0x22c55e,
  closed: 0x64748b,
  expired: 0x64748b,
  panel: 0x22c55e,
};

function formatDuration(ms) {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes} perc ${seconds} mp` : `${seconds} mp`;
}

function slotBar(teamSize, filled) {
  const safeFilled = Math.max(0, Math.min(teamSize, filled));
  return `${'🟩'.repeat(safeFilled)}${'⬛'.repeat(teamSize - safeFilled)}  **${safeFilled}/${teamSize}**`;
}

function parseMembers(raw) {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function toPost(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    messageId: row.message_id ? String(row.message_id) : null,
    ownerId: String(row.owner_id),
    mode: String(row.mode),
    teamSize: Number(row.team_size),
    missing: Number(row.missing),
    members: parseMembers(row.members_json),
    rankText: row.rank_text ?? null,
    rankRoleId: row.rank_role_id ? String(row.rank_role_id) : null,
    whenLabel: row.when_label ?? null,
    note: row.note ?? null,
    status: String(row.status),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    closedAt: row.closed_at != null ? Number(row.closed_at) : null,
    roomChannelId: row.room_channel_id ? String(row.room_channel_id) : null,
    roomCreatedAt: row.room_created_at != null ? Number(row.room_created_at) : null,
    roomDeletedAt: row.room_deleted_at != null ? Number(row.room_deleted_at) : null,
  };
}

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

class LfgManager {
  constructor(client, options = {}) {
    this.client = client;
    this.guildId = options.guildId ?? null;
    this.getDb = options.getDb ?? initDatabase;
    this.sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
    this.sweepTimer = null;
    this.sweeping = false;
    this.locks = new Map(); // postId -> Promise lánc (egy hirdetésen egyszerre egy művelet)
    this.panelInflight = null;
  }

  // --- Életciklus ---

  async init() {
    await this.sweep().catch((error) => console.error(`Csapatkereső: indulási takarítás sikertelen: ${error.message}`));
    this.sweepTimer = setInterval(() => {
      this.sweep().catch((error) => console.error(`Csapatkereső: takarítás sikertelen: ${error.message}`));
    }, this.sweepIntervalMs);
    this.sweepTimer.unref?.();
    await this.ensurePanel().catch((error) => console.error(`Csapatkereső: panel ellenőrzése sikertelen: ${error.message}`));
  }

  stop() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  // --- Adatbázis ---

  async getPost(postId) {
    const db = await this.getDb();
    return toPost(await db.get('SELECT * FROM lfg_posts WHERE id = ?', postId));
  }

  async savePost(post) {
    const db = await this.getDb();
    await db.run(
      `UPDATE lfg_posts
       SET message_id = ?, members_json = ?, status = ?, closed_at = ?,
           room_channel_id = ?, room_created_at = ?, room_deleted_at = ?
       WHERE id = ?`,
      post.messageId,
      JSON.stringify(post.members),
      post.status,
      post.closedAt,
      post.roomChannelId,
      post.roomCreatedAt,
      post.roomDeletedAt,
      post.id,
    );
  }

  async withPostLock(postId, task) {
    const previous = this.locks.get(postId) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const tail = run.catch(() => {});
    this.locks.set(postId, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(postId) === tail) this.locks.delete(postId);
    }
  }

  // --- Megjelenítés ---

  buildPanelPayload() {
    const embed = new EmbedBuilder()
      .setTitle('Csapattárs kereső')
      .setColor(COLORS.panel)
      .setDescription([
        'Válaszd ki a játékmódot, töltsd ki az űrlapot (hányan hiányoztok, rang, mikor), és a bot kiírja a keresést a mód csatornájába.',
        'Aki jelentkezik, felkerül a hirdetésre. Ha megvan a csapat, a bot **privát hangszobát** nyit nektek.',
      ].join('\n\n'))
      .addFields(Object.values(MODES).map((mode) => ({
        name: `${mode.emoji} ${mode.label}`,
        value: mode.blurb,
        inline: true,
      })))
      .setFooter({ text: 'Egyszerre egy aktív kereséssel lehet jelen.' });

    const row = new ActionRowBuilder().addComponents(
      ...Object.entries(MODES).map(([key, mode]) => new ButtonBuilder()
        .setCustomId(`${PREFIX}start:${key}`)
        .setLabel(mode.label)
        .setEmoji(mode.emoji)
        .setStyle(ButtonStyle.Primary)),
    );
    return { embeds: [embed], components: [row] };
  }

  buildPostPayload(post, { roomUrl = null } = {}) {
    const mode = MODES[post.mode];
    const others = post.members.filter((id) => id !== post.ownerId);
    const isOpen = post.status === STATUS.OPEN;

    const titleSuffix = {
      [STATUS.FULL]: ' – Megvan a csapat!',
      [STATUS.CLOSED]: ' – lezárva',
      [STATUS.EXPIRED]: ' – lejárt',
      [STATUS.REPLACED]: ' – lecserélve',
    }[post.status] ?? '';

    const embed = new EmbedBuilder()
      .setColor(COLORS[post.status] ?? COLORS.closed)
      .setTitle(`${mode.emoji} ${mode.label} csapattárs keresés${titleSuffix}`)
      .setDescription(`Kereső: <@${post.ownerId}>`)
      .addFields(
        { name: 'Csapat', value: slotBar(post.teamSize, post.members.length), inline: false },
        {
          name: 'Jelentkezők',
          value: others.length ? others.map((id) => `<@${id}>`).join('\n') : 'Még senki.',
          inline: true,
        },
        {
          name: 'Rang / ELO',
          value: [post.rankRoleId ? `<@&${post.rankRoleId}>` : null, post.rankText ?? 'Mindegy'].filter(Boolean).join('\n'),
          inline: true,
        },
        { name: 'Mikor', value: post.whenLabel ?? 'Megbeszéljük', inline: true },
      );
    if (post.note) {
      embed.addFields({ name: 'Megjegyzés', value: post.note.slice(0, NOTE_MAX_LENGTH), inline: false });
    }
    if (isOpen) {
      embed.addFields({ name: 'Lejár', value: `<t:${Math.floor(post.expiresAt / 1000)}:R>`, inline: true });
      embed.setFooter({ text: 'Jelentkezz a Csatlakozom gombbal.' });
    }

    let components = [];
    if (isOpen) {
      components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}join:${post.id}`).setLabel('Csatlakozom').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${PREFIX}leave:${post.id}`).setLabel('Kilépek').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`${PREFIX}close:${post.id}`).setLabel('Lezárom').setStyle(ButtonStyle.Danger),
      )];
    } else if (post.status === STATUS.FULL && roomUrl) {
      components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Hangszoba').setEmoji('🔊').setStyle(ButtonStyle.Link).setURL(roomUrl),
      )];
    }
    return { embeds: [embed], components };
  }

  roomUrlFor(post) {
    return post.roomChannelId && !post.roomDeletedAt
      ? `https://discord.com/channels/${post.guildId}/${post.roomChannelId}`
      : null;
  }

  // --- Panel ---

  async ensurePanel({ force = false, channelId = null } = {}) {
    if (this.panelInflight) return this.panelInflight;
    this.panelInflight = this.ensurePanelInternal({ force, channelId }).finally(() => {
      this.panelInflight = null;
    });
    return this.panelInflight;
  }

  async ensurePanelInternal({ force, channelId }) {
    const guild = this.client.guilds.cache.get(this.guildId ?? '') ?? this.client.guilds.cache.first();
    if (!guild) return { status: 'missing_guild' };
    const stateKey = `lfg_panel:${guild.id}`;
    const state = await getJsonState(stateKey).catch(() => null);

    const targetId = channelId ?? state?.channelId ?? null;
    if (!targetId) return { status: 'no_channel' };
    const channel = guild.channels.cache.get(targetId) ?? await guild.channels.fetch(targetId).catch(() => null);
    if (!channel?.isTextBased?.()) return { status: 'missing_channel' };

    const payload = this.buildPanelPayload();
    const hash = JSON.stringify(payload.embeds.map((embed) => embed.toJSON())) + JSON.stringify(payload.components.map((row) => row.toJSON()));

    if (!force && state?.messageId && state.channelId === channel.id && state.hash === hash) {
      const existing = await channel.messages.fetch(state.messageId).catch(() => null);
      if (existing) return { status: 'unchanged', messageId: existing.id };
    }

    // Előbb az új panel megy ki, utána törlődik a régi (így nincs "módosítva" jelölés, és sosem marad panel nélkül).
    const message = await channel.send({ ...payload, allowedMentions: { parse: [] } });
    await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, hash, updatedAt: Date.now() });

    if (state?.messageId && state.channelId) {
      const oldChannel = guild.channels.cache.get(state.channelId);
      await oldChannel?.messages?.delete(state.messageId).catch(() => {});
    }
    await this.deleteLegacyPanels(channel, message.id);
    return { status: 'posted', messageId: message.id, channelId: channel.id };
  }

  // A korábbi (régi rendszerű) panelek ugyanebben a csatornában.
  async deleteLegacyPanels(channel, keepId) {
    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!recent) return;
    for (const message of recent.values()) {
      if (message.id === keepId || message.author?.id !== this.client.user?.id) continue;
      const serialized = JSON.stringify(message.components?.map((component) => component.toJSON?.() ?? component) ?? []);
      if (serialized.includes(`"custom_id":"${LEGACY_PREFIX}start:`)) {
        await message.delete().catch(() => {});
      }
    }
  }

  // --- Interakciók ---

  isLfgInteraction(interaction) {
    const customId = interaction?.customId;
    return typeof customId === 'string' && (customId.startsWith(PREFIX) || customId.startsWith(LEGACY_PREFIX));
  }

  async handleInteraction(interaction) {
    const { customId } = interaction;

    if (!customId.startsWith(PREFIX)) {
      // A régi rendszer kitett panelje: a gombok már nem működnek.
      await interaction.reply(ephemeral('Ez a csapatkereső panel elavult. Használd az új panelt, vagy kérd meg az adminokat, hogy tegyék ki újra.'));
      return true;
    }

    const [action, arg] = customId.slice(PREFIX.length).split(':');
    if (interaction.isModalSubmit?.()) {
      if (action === 'form') await this.submitForm(interaction, arg);
      return true;
    }
    if (action === 'start') await this.openForm(interaction, arg);
    else if (action === 'join') await this.join(interaction, Number(arg));
    else if (action === 'leave') await this.leave(interaction, Number(arg));
    else if (action === 'close') await this.close(interaction, Number(arg));
    return true;
  }

  buildModal(modeKey) {
    const mode = MODES[modeKey];
    const modal = new ModalBuilder()
      .setCustomId(`${PREFIX}form:${modeKey}`)
      .setTitle(`Csapattárs keresés – ${mode.label}`);

    const maxMissing = mode.teamSize - 1;
    if (maxMissing > 1) {
      modal.addLabelComponents(new LabelBuilder()
        .setLabel('Hányan hiányoztok?')
        .setStringSelectMenuComponent(new StringSelectMenuBuilder()
          .setCustomId('missing')
          .setPlaceholder('Válassz')
          .setRequired(true)
          .addOptions(Array.from({ length: maxMissing }, (_, index) => ({
            label: `${index + 1} játékos`,
            value: String(index + 1),
            default: index + 1 === Math.min(2, maxMissing),
          })))));
    }

    modal.addLabelComponents(new LabelBuilder()
      .setLabel(modeKey === 'premier' ? 'CS Rating sáv' : 'Rang / szint')
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId('rank')
        .setPlaceholder('Mindegy / nem adom meg')
        .setRequired(false)
        .addOptions(RANKS_BY_MODE[modeKey].map((rank) => ({ label: rank.label, value: rank.value })))));

    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Mikor játszanátok?')
      .setStringSelectMenuComponent(new StringSelectMenuBuilder()
        .setCustomId('when')
        .setPlaceholder('Válassz')
        .setRequired(true)
        .addOptions(WHEN_OPTIONS.map((option, index) => ({ label: option.label, value: option.value, default: index === 0 })))));

    modal.addLabelComponents(new LabelBuilder()
      .setLabel('Megjegyzés (nyelv, mikrofon, extra)')
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId('note')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(NOTE_MAX_LENGTH)));
    return modal;
  }

  async openForm(interaction, modeKey) {
    if (!MODES[modeKey]) {
      await interaction.reply(ephemeral('Ismeretlen játékmód.'));
      return;
    }
    await interaction.showModal(this.buildModal(modeKey));
  }

  async submitForm(interaction, modeKey) {
    const mode = MODES[modeKey];
    if (!mode || !interaction.guild) {
      await interaction.reply(ephemeral('Ismeretlen játékmód.'));
      return;
    }

    const fields = interaction.fields;
    const missingRaw = mode.teamSize - 1 > 1 ? Number(fields.getStringSelectValues('missing')?.[0]) : 1;
    const missing = Number.isInteger(missingRaw) ? Math.max(1, Math.min(mode.teamSize - 1, missingRaw)) : 1;
    const rank = RANKS_BY_MODE[modeKey].find((item) => item.value === fields.getStringSelectValues('rank')?.[0]) ?? null;
    const when = WHEN_OPTIONS.find((item) => item.value === fields.getStringSelectValues('when')?.[0]) ?? WHEN_OPTIONS[0];
    const note = fields.getTextInputValue('note')?.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX_LENGTH) || null;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const channel = await this.client.channels.fetch(mode.channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) {
      await interaction.editReply({ content: 'Nem található a célcsatorna. Kérlek jelezd az adminoknak.' });
      return;
    }

    const db = await this.getDb();
    const now = Date.now();
    const recent = await db.get(
      'SELECT MAX(created_at) AS last_created FROM lfg_posts WHERE guild_id = ? AND owner_id = ?',
      interaction.guild.id,
      interaction.user.id,
    );
    const lastCreated = Number(recent?.last_created ?? 0);
    if (lastCreated && now - lastCreated < NEW_SEARCH_COOLDOWN_MS) {
      await interaction.editReply({
        content: `Új keresést ${formatDuration(NEW_SEARCH_COOLDOWN_MS - (now - lastCreated))} múlva indíthatsz. (Ez védi a csatornát a spamtől.)`,
      });
      return;
    }

    // Egyszerre egy aktív keresés: a korábbi lezárul.
    const previous = await db.all(
      'SELECT id FROM lfg_posts WHERE guild_id = ? AND owner_id = ? AND status = ?',
      interaction.guild.id,
      interaction.user.id,
      STATUS.OPEN,
    );
    for (const row of previous) {
      await this.finish(Number(row.id), STATUS.REPLACED).catch(() => {});
    }

    const insert = await db.run(
      `INSERT INTO lfg_posts
         (guild_id, channel_id, owner_id, mode, team_size, missing, members_json, rank_text, rank_role_id,
          when_label, note, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      interaction.guild.id,
      channel.id,
      interaction.user.id,
      modeKey,
      mode.teamSize,
      missing,
      JSON.stringify([interaction.user.id]),
      rank?.text ?? null,
      rank?.roleId ?? null,
      when.label,
      note,
      STATUS.OPEN,
      now,
      now + when.ttlMs,
    );
    const postId = Number(insert?.lastID);
    const post = await this.getPost(postId);
    if (!post) {
      await interaction.editReply({ content: 'A keresést nem sikerült elmenteni. Próbáld meg újra kicsit később.' });
      return;
    }

    const roleIds = [...new Set([mode.roleId, post.rankRoleId].filter(Boolean))];
    try {
      const message = await channel.send({
        content: roleIds.map((id) => `<@&${id}>`).join(' ') || undefined,
        ...this.buildPostPayload(post),
        allowedMentions: { users: [interaction.user.id], roles: roleIds },
      });
      post.messageId = message.id;
      await this.savePost(post);
    } catch (error) {
      console.error(`Csapatkereső: a hirdetés kiírása sikertelen: ${error.message}`);
      post.status = STATUS.CLOSED;
      post.closedAt = Date.now();
      await this.savePost(post).catch(() => {});
      await interaction.editReply({ content: 'A hirdetést nem sikerült kiírni. Jelezd az adminoknak.' });
      return;
    }

    await interaction.editReply({
      content: `✅ A keresésed kint van: <#${channel.id}>. Ha valaki jelentkezik, értesítést kapsz.`,
    });
  }

  async join(interaction, postId) {
    await interaction.deferUpdate();
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post) return { error: 'Ez a keresés már nem elérhető.' };
      if (post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.', post };
      if (Date.now() >= post.expiresAt) {
        await this.finishLocked(post, STATUS.EXPIRED);
        return { error: 'Ez a keresés lejárt.' };
      }
      if (post.ownerId === interaction.user.id) return { error: 'Te vagy a kereső.' };
      if (post.members.includes(interaction.user.id)) return { error: 'Már jelentkeztél erre a keresésre.' };

      post.members.push(interaction.user.id);
      let room = null;
      const becameFull = post.members.length >= post.teamSize;
      if (becameFull) {
        post.status = STATUS.FULL;
        post.closedAt = Date.now();
        room = await this.createRoom(post, interaction.guild);
      }
      await this.savePost(post);
      await interaction.editReply(this.buildPostPayload(post, { roomUrl: this.roomUrlFor(post) }));
      return { post, becameFull, room };
    });

    if (outcome.error) {
      await interaction.followUp(ephemeral(outcome.error)).catch(() => {});
      return;
    }

    const { post, becameFull, room } = outcome;
    if (becameFull) {
      await interaction.followUp(ephemeral(room
        ? `🎉 Megvan a csapat! A privát hangszoba: <#${room.id}>`
        : '🎉 Megvan a csapat! (A hangszobát nem sikerült létrehozni, egyeztessetek privátban.)')).catch(() => {});
      await this.announceFull(interaction, post, room);
      return;
    }

    await interaction.followUp(ephemeral(`✅ Csatlakoztál (${post.members.length}/${post.teamSize}). A kereső értesítést kapott.`)).catch(() => {});
    await this.notifyOwner(interaction, post);
  }

  async leave(interaction, postId) {
    await interaction.deferUpdate();
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.' };
      if (post.ownerId === interaction.user.id) return { error: 'Te vagy a kereső, a hirdetést a Lezárom gombbal zárhatod le.' };
      if (!post.members.includes(interaction.user.id)) return { error: 'Nem jelentkeztél erre a keresésre.' };

      post.members = post.members.filter((id) => id !== interaction.user.id);
      await this.savePost(post);
      await interaction.editReply(this.buildPostPayload(post));
      return { post };
    });
    await interaction.followUp(ephemeral(outcome.error ?? 'Kiléptél a keresésből.')).catch(() => {});
  }

  async close(interaction, postId) {
    await interaction.deferUpdate();
    const outcome = await this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN) return { error: 'Ez a keresés már lezárult.' };
      const isStaff = Boolean(interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageMessages));
      if (post.ownerId !== interaction.user.id && !isStaff) {
        return { error: 'A keresést csak a kereső (vagy egy moderátor) zárhatja le.' };
      }
      await this.finishLocked(post, STATUS.CLOSED);
      await interaction.editReply(this.buildPostPayload(post));
      return { post };
    });
    if (outcome.error) await interaction.followUp(ephemeral(outcome.error)).catch(() => {});
  }

  // --- Állapotváltások ---

  // Zárolt környezetben hívandó; elmenti az új állapotot, és frissíti a kiírt üzenetet.
  async finishLocked(post, status) {
    post.status = status;
    post.closedAt = Date.now();
    await this.savePost(post);
    await this.editPostMessage(post);
  }

  async finish(postId, status) {
    return this.withPostLock(postId, async () => {
      const post = await this.getPost(postId);
      if (!post || post.status !== STATUS.OPEN) return null;
      await this.finishLocked(post, status);
      return post;
    });
  }

  async editPostMessage(post) {
    if (!post.messageId) return;
    const channel = this.client.channels.cache.get(post.channelId) ?? await this.client.channels.fetch(post.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(post.messageId).catch(() => null);
    await message?.edit(this.buildPostPayload(post, { roomUrl: this.roomUrlFor(post) })).catch(() => {});
  }

  async createRoom(post, guild) {
    const mode = MODES[post.mode];
    const channel = this.client.channels.cache.get(post.channelId);
    const owner = guild.members?.cache?.get(post.ownerId);
    const ownerName = owner?.displayName ?? 'csapat';
    const name = `${mode.label} · ${ownerName}`.slice(0, 100);
    const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];

    const baseOptions = {
      name,
      type: ChannelType.GuildVoice,
      parent: channel?.parentId ?? undefined,
      userLimit: post.teamSize,
      reason: `Csapattárs-kereső #${post.id}: megvan a csapat`,
    };
    try {
      const room = await guild.channels.create({
        ...baseOptions,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] },
          ...post.members.map((id) => ({ id, allow })),
        ],
      });
      post.roomChannelId = room.id;
      post.roomCreatedAt = Date.now();
      return room;
    } catch (error) {
      console.error(`Csapatkereső: a hangszoba létrehozása sikertelen (#${post.id}): ${error.message}`);
      return null;
    }
  }

  async notifyOwner(interaction, post) {
    const link = interaction.message?.url ?? '';
    const text = `<@${interaction.user.id}> csatlakozott a keresésedhez (${post.members.length}/${post.teamSize}).\n${link}`.trim();
    const owner = this.client.users.cache.get(post.ownerId) ?? await this.client.users.fetch(post.ownerId).catch(() => null);
    const sent = await owner?.send({ content: text }).then(() => true).catch(() => false);
    if (!sent) {
      // Ha a kereső tiltja a privát üzeneteket, a csatornában szólunk neki.
      await interaction.channel?.send({
        content: `<@${post.ownerId}> ${interaction.user.username} csatlakozott a keresésedhez (${post.members.length}/${post.teamSize}).`,
        allowedMentions: { users: [post.ownerId] },
      }).catch(() => {});
    }
  }

  async announceFull(interaction, post, room) {
    const mentions = post.members.map((id) => `<@${id}>`).join(' ');
    const roomText = room ? ` Hangszoba: <#${room.id}>` : '';
    const content = `🎉 **Megvan a csapat!** ${mentions}.${roomText}`;
    const payload = { content, allowedMentions: { users: post.members } };
    const reply = interaction.message?.reply
      ? await interaction.message.reply(payload).then(() => true).catch(() => false)
      : false;
    if (!reply) await interaction.channel?.send(payload).catch(() => {});
  }

  // --- Időzített takarítás ---

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const db = await this.getDb();
      const now = Date.now();

      const due = await db.all(
        'SELECT id FROM lfg_posts WHERE status = ? AND expires_at <= ?',
        STATUS.OPEN,
        now,
      );
      for (const row of due) {
        await this.finish(Number(row.id), STATUS.EXPIRED).catch((error) => {
          console.error(`Csapatkereső: a lejárt hirdetés lezárása sikertelen (#${row.id}): ${error.message}`);
        });
      }

      const rooms = await db.all(
        'SELECT * FROM lfg_posts WHERE room_channel_id IS NOT NULL AND room_deleted_at IS NULL',
      );
      for (const row of rooms) {
        await this.sweepRoom(toPost(row)).catch((error) => {
          console.error(`Csapatkereső: a hangszoba takarítása sikertelen (#${row.id}): ${error.message}`);
        });
      }

      await db.run(
        `DELETE FROM lfg_posts
         WHERE status <> ? AND closed_at IS NOT NULL AND closed_at < ?
           AND (room_channel_id IS NULL OR room_deleted_at IS NOT NULL)`,
        STATUS.OPEN,
        now - KEEP_FINISHED_POSTS_MS,
      );
    } finally {
      this.sweeping = false;
    }
  }

  async sweepRoom(post) {
    const guild = this.client.guilds.cache.get(post.guildId);
    if (!guild) return;
    const room = guild.channels.cache.get(post.roomChannelId) ?? await guild.channels.fetch(post.roomChannelId).catch(() => null);
    const markDeleted = async () => {
      post.roomDeletedAt = Date.now();
      await this.savePost(post);
      await this.editPostMessage(post);
    };

    if (!room) {
      await markDeleted();
      return;
    }
    const age = Date.now() - (post.roomCreatedAt ?? 0);
    if (room.members?.size === 0 && age >= ROOM_EMPTY_GRACE_MS) {
      await room.delete('Csapattárs-kereső: a hangszoba kiürült').catch(() => {});
      await markDeleted();
    }
  }
}

module.exports = LfgManager;
module.exports.MODES = MODES;
module.exports.STATUS = STATUS;
