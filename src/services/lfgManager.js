const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} = require('discord.js');

const LFG_MODES = {
  premier: {
    label: 'Premier',
    emoji: '<:Premier:1470112246456652088>',
    channelId: '1112063360679293018',
    roleId: '1113153371721957397',
  },
  versengo: {
    label: 'Versengő',
    emoji: '<:CS2:1444731345006755860>',
    channelId: '1268164921795809352',
    roleId: '1392158515346280459',
  },
  szarnyseged: {
    label: 'Szárnysegéd',
    emoji: '<:wingman:1470119816105824352>',
    channelId: '1268165013596672023',
    roleId: '1392158592286855301',
  },
  faceit: {
    label: 'Faceit',
    emoji: '<:faceit:1470112700163035300>',
    channelId: '1268262074597773372',
    roleId: '1392158697333194833',
  },
};

const PANEL_ID_PREFIX = 'lfg:start:';
const MODAL_ID_PREFIX = 'lfg:modal:';
const RANK_SELECT_PREFIX = 'lfg:rankselect:';
const JOIN_ID_PREFIX = 'lfg:join:';
const LFG_EXPIRE_MS = 20 * 60 * 1000;
const LFG_ROLE_FETCH_COOLDOWN_MS = Number.isFinite(Number.parseInt(process.env.LFG_ROLE_FETCH_COOLDOWN_MS ?? '120000', 10))
  ? Math.max(1000, Number.parseInt(process.env.LFG_ROLE_FETCH_COOLDOWN_MS ?? '120000', 10))
  : 120000;
const LFG_CHANNEL_CACHE_TTL_MS = Number.isFinite(Number.parseInt(process.env.LFG_CHANNEL_CACHE_TTL_MS ?? '300000', 10))
  ? Math.max(5000, Number.parseInt(process.env.LFG_CHANNEL_CACHE_TTL_MS ?? '300000', 10))
  : 300000;

const roleFetchStateByGuild = new Map(); // guildId -> { fetchedAt, pending }
const channelFetchStateById = new Map(); // channelId -> { channel, fetchedAt, pending }

const RANK_CHOICES = [
  {
    label: 'Premier: 1,000-4,999',
    value: 'premier_1_4',
    text: 'Premier 1,000-4,999',
    roleId: '1150393142042960042',
  },
  {
    label: 'Premier: 5,000-9,999',
    value: 'premier_5_9',
    text: 'Premier 5,000-9,999',
    roleId: '1150394065649668128',
  },
  {
    label: 'Premier: 10,000-14,999',
    value: 'premier_10_14',
    text: 'Premier 10,000-14,999',
    roleId: '1150394213494698044',
  },
  {
    label: 'Premier: 15,000-19,999',
    value: 'premier_15_19',
    text: 'Premier 15,000-19,999',
    roleId: '1150394592638795898',
  },
  {
    label: 'Premier: 20,000-24,999',
    value: 'premier_20_24',
    text: 'Premier 20,000-24,999',
    roleId: '1150394663958741122',
  },
  {
    label: 'Premier: 25,000-29,999',
    value: 'premier_25_29',
    text: 'Premier 25,000-29,999',
    roleId: '1150395181187739690',
  },
  {
    label: 'Premier: 30,000-35,000',
    value: 'premier_30_35',
    text: 'Premier 30,000-35,000',
    roleId: '1150394847149170749',
  },
];

function buildPanelEmbed() {
  return new EmbedBuilder()
    .setTitle('Csapattárs kereső')
    .setColor(0x22c55e)
    .setDescription(
      'Válaszd ki a játékmódot, töltsd ki röviden a részleteket, és a bot a megfelelő csatornába küldi a keresést.',
    )
    .addFields(
      { name: 'Premier', value: 'Gyors keresés Premier módhoz.', inline: true },
      { name: 'Versengő', value: 'MM / ranked csapattárs keresés.', inline: true },
      { name: 'Szárnysegéd', value: 'Wingman csapattárs keresés.', inline: true },
      { name: 'Faceit', value: 'Faceit csapattárs keresés.', inline: true },
    );
}

function buildPanelButtons() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PANEL_ID_PREFIX}premier`)
        .setLabel('Premier')
        .setEmoji('<:Premier:1470112246456652088>')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${PANEL_ID_PREFIX}versengo`)
        .setLabel('Versengő')
        .setEmoji('<:CS2:1444731345006755860>')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${PANEL_ID_PREFIX}szarnyseged`)
        .setLabel('Szárnysegéd')
        .setEmoji('<:wingman:1470119816105824352>')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`${PANEL_ID_PREFIX}faceit`)
        .setLabel('Faceit')
        .setEmoji('<:faceit:1470112700163035300>')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

function buildModalId(mode, userId, roleId = 'none') {
  return `${MODAL_ID_PREFIX}${mode}:${userId}:${roleId}:${Date.now().toString(36)}`;
}

function buildModal(modeKey, prefillRank = null) {
  const mode = LFG_MODES[modeKey];
  const modal = new ModalBuilder()
    .setCustomId(buildModalId(modeKey, 'user', 'none'))
    .setTitle(`Csapattárs keresés – ${mode?.label ?? 'LFG'}`);

  const playersInput = new TextInputBuilder()
    .setCustomId('lfg_players')
    .setLabel('Hány játékos kell még? (pl. 2)')
    .setStyle(TextInputStyle.Short)
    .setRequired(false);

  const eloInput = new TextInputBuilder()
    .setCustomId('lfg_rank')
    .setLabel('ELO / rang (pl. 3000+, MG2)')
    .setStyle(TextInputStyle.Short)
    .setRequired(false);
  if (prefillRank) {
    eloInput.setValue(prefillRank);
  }

  const noteInput = new TextInputBuilder()
    .setCustomId('lfg_note')
    .setLabel('Megjegyzés (nyelv, időpont, extra)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false);

  modal.addComponents(
    new ActionRowBuilder().addComponents(playersInput),
    new ActionRowBuilder().addComponents(eloInput),
    new ActionRowBuilder().addComponents(noteInput),
  );

  return modal;
}

function buildRankSelectRow(modeKey, guild) {
  const choices = RANK_CHOICES.map((choice, index) => {
    const role = choice.roleId ? guild?.roles?.cache?.get(choice.roleId) : null;
    return {
      choice,
      index,
      roleName: role?.name ?? null,
      position: role?.position ?? -1,
    };
  }).sort((a, b) => (b.position - a.position) || (a.index - b.index));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${RANK_SELECT_PREFIX}${modeKey}`)
      .setPlaceholder('Válassz rangot / ELO-t (opcionális)')
      .addOptions(
        choices.map(({ choice, roleName }) => {
          const label = roleName ? `@${roleName}` : choice.label;
          return {
            label,
            value: choice.value,
          };
        }),
      ),
  );
}

function buildJoinRow(authorId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${JOIN_ID_PREFIX}${authorId}`)
      .setLabel('Csatlakozom')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
  );
}

async function ensureGuildRolesCached(guild) {
  if (!guild?.id || !guild.roles?.fetch) {
    return;
  }

  const now = Date.now();
  const state = roleFetchStateByGuild.get(guild.id);
  if (state?.pending) {
    await state.pending;
    return;
  }

  if (state && now - state.fetchedAt < LFG_ROLE_FETCH_COOLDOWN_MS) {
    return;
  }

  const pending = guild.roles.fetch()
    .then(() => {
      roleFetchStateByGuild.set(guild.id, {
        fetchedAt: Date.now(),
        pending: null,
      });
    })
    .catch(() => {
      roleFetchStateByGuild.set(guild.id, {
        fetchedAt: Date.now(),
        pending: null,
      });
    });

  roleFetchStateByGuild.set(guild.id, {
    fetchedAt: state?.fetchedAt ?? 0,
    pending,
  });

  await pending;
}

async function fetchChannelCached(client, channelId) {
  if (!client || !channelId) {
    return null;
  }

  const now = Date.now();
  const cached = client.channels?.cache?.get(channelId) ?? null;
  if (cached) {
    channelFetchStateById.set(channelId, {
      channel: cached,
      fetchedAt: now,
      pending: null,
    });
    return cached;
  }

  const state = channelFetchStateById.get(channelId);
  if (state?.pending) {
    return state.pending;
  }

  if (state?.channel && now - state.fetchedAt < LFG_CHANNEL_CACHE_TTL_MS) {
    return state.channel;
  }

  const pending = client.channels.fetch(channelId)
    .then((channel) => {
      const resolved = channel ?? null;
      channelFetchStateById.set(channelId, {
        channel: resolved,
        fetchedAt: Date.now(),
        pending: null,
      });
      return resolved;
    })
    .catch(() => {
      channelFetchStateById.set(channelId, {
        channel: state?.channel ?? null,
        fetchedAt: Date.now(),
        pending: null,
      });
      return state?.channel ?? null;
    });

  channelFetchStateById.set(channelId, {
    channel: state?.channel ?? null,
    fetchedAt: state?.fetchedAt ?? 0,
    pending,
  });

  return pending;
}

async function deployPanel({ channel }) {
  const embed = buildPanelEmbed();
  const components = buildPanelButtons();
  const message = await channel.send({ embeds: [embed], components });
  return message;
}

function getModeFromCustomId(customId, prefix) {
  if (!customId?.startsWith(prefix)) return null;
  return customId.slice(prefix.length);
}

async function handleButton(interaction) {
  if (interaction.customId?.startsWith(JOIN_ID_PREFIX)) {
    const authorId = interaction.customId.slice(JOIN_ID_PREFIX.length);
    if (authorId === interaction.user.id) {
      await interaction.reply({
        content: 'Te vagy a kereső.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    await interaction.reply({
      content: '✅ A csatlakozási kérés elküldve a keresőnek.',
      flags: MessageFlags.Ephemeral,
    });

    const jumpLink = interaction.message?.url ?? 'A keresés linkje nem elérhető.';
    const dmText = `<@${interaction.user.id}> csatlakozna a keresésedhez.\n${jumpLink}`;
    const author = interaction.client.users.cache.get(authorId)
      ?? await interaction.client.users.fetch(authorId).catch(() => null);
    const dmSent = await author?.send({ content: dmText }).then(() => true).catch(() => false);
    if (!dmSent) {
      await interaction.channel?.send({
        content: `<@${authorId}> ${interaction.user.username} csatlakozna a keresésedhez.`,
        allowedMentions: { users: [authorId] },
      }).catch(() => {});
    }
    return true;
  }

  if (!interaction.customId?.startsWith(PANEL_ID_PREFIX)) {
    return false;
  }

  const modeKey = getModeFromCustomId(interaction.customId, PANEL_ID_PREFIX);
  const mode = LFG_MODES[modeKey];
  if (!mode) {
    await interaction.reply({
      content: 'Ismeretlen játékmód.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  if (modeKey === 'premier') {
    await ensureGuildRolesCached(interaction.guild);
    await interaction.reply({
      content: 'Válassz rangot / ELO-t. (A mezőt később szerkesztheted is.)',
      components: [buildRankSelectRow(modeKey, interaction.guild)],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const modal = buildModal(modeKey);
  modal.setCustomId(buildModalId(modeKey, interaction.user.id, 'none'));
  await interaction.showModal(modal);
  return true;
}

async function handleSelectMenu(interaction) {
  if (!interaction.customId?.startsWith(RANK_SELECT_PREFIX)) {
    return false;
  }

  await ensureGuildRolesCached(interaction.guild);
  const modeKey = interaction.customId.slice(RANK_SELECT_PREFIX.length);
  const selected = interaction.values?.[0];
  const choice = RANK_CHOICES.find((item) => item.value === selected);
  const rankRoleId = choice?.roleId || null;
  const roleName = rankRoleId ? interaction.guild?.roles?.cache?.get(rankRoleId)?.name : null;
  const prefillRank = roleName || choice?.text || '';

  const modal = buildModal(modeKey, prefillRank);
  modal.setCustomId(buildModalId(modeKey, interaction.user.id, rankRoleId || 'none'));
  await interaction.showModal(modal);
  return true;
}

async function handleModal(interaction) {
  if (!interaction.customId?.startsWith(MODAL_ID_PREFIX)) {
    return false;
  }

  const modalParts = interaction.customId
    .slice(MODAL_ID_PREFIX.length)
    .split(':');
  const modeKey = modalParts[0];
  const userId = modalParts[1];
  const rankRoleId = modalParts[2] && modalParts[2] !== 'none' ? modalParts[2] : null;
  if (userId && userId !== interaction.user.id) {
    await interaction.reply({
      content: 'Ez az űrlap nem a tiéd.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const mode = LFG_MODES[modeKey];
  if (!mode) {
    await interaction.reply({
      content: 'Ismeretlen játékmód.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const players = interaction.fields.getTextInputValue('lfg_players')?.trim() || 'Nincs megadva';
  const rank = interaction.fields.getTextInputValue('lfg_rank')?.trim() || 'Nincs megadva';
  const note = interaction.fields.getTextInputValue('lfg_note')?.trim() || 'Nincs megadva';
  const timestamp = Math.floor(Date.now() / 1000);

  const rankRoleMention = rankRoleId ? `<@&${rankRoleId}>` : '';
  const rankValue = rankRoleMention ? `${rankRoleMention}\n${rank}` : rank;

  const channel = await fetchChannelCached(interaction.client, mode.channelId);
  if (!channel || channel.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: 'Nem található a célcsatorna. Kérlek jelezd az adminoknak.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const embed = new EmbedBuilder()
    .setColor(0x1565c0)
    .setTitle(`${mode.emoji} ${mode.label} csapattárs keresés`)
    .setDescription(`Kereső: <@${interaction.user.id}>`)
    .addFields(
      { name: 'Hiányzó játékosok', value: players, inline: true },
      { name: 'ELO / rang', value: rankValue, inline: true },
      { name: 'Idő', value: `<t:${timestamp}:R>`, inline: true },
      { name: 'Megjegyzés', value: note, inline: false },
    )
    .setFooter({ text: 'Írj a keresőnek, ha csatlakoznál.' });

  const roleIds = [mode.roleId, rankRoleId].filter(Boolean);
  const uniqueRoleIds = [...new Set(roleIds)];
  const roleMention = uniqueRoleIds.length
    ? uniqueRoleIds.map((id) => `<@&${id}>`).join(' ')
    : '';
  const message = await channel.send({
    content: roleMention || undefined,
    embeds: [embed],
    components: [buildJoinRow(interaction.user.id, false)],
    allowedMentions: {
      users: [interaction.user.id],
      roles: uniqueRoleIds,
    },
  });

  await interaction.reply({
    content: `✅ Csapattárs keresés elküldve ide: <#${mode.channelId}>`,
    flags: MessageFlags.Ephemeral,
  });

  setTimeout(async () => {
    const expiredEmbed = EmbedBuilder.from(embed).setFooter({ text: 'A keresés lejárt.' });
    await message.edit({
      embeds: [expiredEmbed],
      components: [buildJoinRow(interaction.user.id, true)],
    }).catch(() => {});
  }, LFG_EXPIRE_MS);

  return true;
}

module.exports = {
  deployPanel,
  handleButton,
  handleSelectMenu,
  handleModal,
};
