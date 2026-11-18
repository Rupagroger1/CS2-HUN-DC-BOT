const {
  EmbedBuilder,
  StringSelectMenuBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
} = require('discord.js');
const {
  listInventory,
  sellItem,
  sellItemsBatch,
} = require('./economy');

const PAGE_SIZE = 10;
const IDLE_TIMEOUT_MS = 120_000;
const MAX_SESSION_MS = 14 * 60_000;
const EMBED_COLOR = 0x4b69ff;
const WARN_COLOR = 0xf59e0b;

const ORDER_LABELS = {
  newest: 'legújabb elöl',
  expensive: 'legdrágább elöl',
  cheap: 'legolcsóbb elöl',
};

const formatNumber = (value) => Number(value ?? 0).toLocaleString('hu-HU');
const shorten = (text, max = 75) => {
  const str = String(text ?? '');
  return str.length <= max ? str : `${str.slice(0, max - 1)}…`;
};

// A ritkaság nincs eltárolva az itemhez, ezért az eladási értékből következtetünk
// (ugyanazok a sávok, mint a láda-nyitás kártyáin).
function tierEmoji(sellValue) {
  const value = Number(sellValue) || 0;
  if (value >= 50_000) return '⭐';
  if (value >= 8_000) return '🔴';
  if (value >= 4_000) return '🌸';
  if (value >= 1_500) return '🟣';
  return '🔹';
}

function crateLabel(interaction, crateId) {
  if (!crateId) return null;
  const crate = interaction.client?.crateService?.getCrateById?.(crateId);
  return crate?.name ?? crateId;
}

async function loadPage(interaction, state) {
  const requestedPage = Math.max(1, state.page);
  let data = await listInventory({
    guildId: interaction.guildId,
    userId: interaction.user.id,
    limit: PAGE_SIZE,
    offset: (requestedPage - 1) * PAGE_SIZE,
    crateId: state.crateId,
    orderBy: state.orderBy,
  });

  const totalPages = Math.max(1, Math.ceil(data.totalCount / PAGE_SIZE));
  if (requestedPage > totalPages) {
    data = await listInventory({
      guildId: interaction.guildId,
      userId: interaction.user.id,
      limit: PAGE_SIZE,
      offset: (totalPages - 1) * PAGE_SIZE,
      crateId: state.crateId,
      orderBy: state.orderBy,
    });
  }

  state.page = Math.min(requestedPage, totalPages);
  return { ...data, totalPages };
}

function buildInventoryView(interaction, state, data) {
  const { items, balance, totalCount, totalValue, totalPages } = data;
  const filterLabel = crateLabel(interaction, state.crateId);

  const descriptionParts = [];
  if (state.notice) {
    descriptionParts.push(state.notice, '');
  }

  if (!items.length) {
    descriptionParts.push(filterLabel
      ? `Ebből a ládából nincs elérhető skined. (${filterLabel})`
      : 'Nincs még elérhető skined. Nyiss ládát a gyűjtéshez: `/láda-nyitás`!');
  } else {
    descriptionParts.push(...items.map((item) => {
      const created = Math.floor((item.createdAt ?? Date.now()) / 1000);
      return `${tierEmoji(item.sellValue)} **${item.name}**\n└ \`#${item.id}\` · ${formatNumber(item.sellValue)} kredit · <t:${created}:R>`;
    }));
  }

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle('📦 Virtuális raktár')
    .setDescription(descriptionParts.join('\n'))
    .addFields(
      { name: 'Itemek', value: `${formatNumber(totalCount)} db`, inline: true },
      { name: 'Összérték', value: `${formatNumber(totalValue)} kredit`, inline: true },
      { name: 'Egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
    )
    .setFooter({
      text: [
        `Oldal ${state.page}/${totalPages}`,
        ORDER_LABELS[state.orderBy],
        filterLabel ? `Láda: ${filterLabel}` : null,
      ].filter(Boolean).join(' · '),
    });

  const components = [];

  if (items.length) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('raktar:sell')
      .setPlaceholder('Válassz egy itemet eladáshoz')
      .addOptions(items.map((item) => ({
        label: shorten(item.name, 90),
        description: `#${item.id} · ${formatNumber(item.sellValue)} kredit`,
        value: String(item.id),
        emoji: tierEmoji(item.sellValue),
      })));
    components.push(new ActionRowBuilder().addComponents(select));
  }

  const pageValue = items.reduce((sum, item) => sum + (Number(item.sellValue) || 0), 0);
  components.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('raktar:prev')
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.page <= 1),
    new ButtonBuilder()
      .setCustomId('raktar:next')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.page >= totalPages),
    new ButtonBuilder()
      .setCustomId('raktar:ask-page')
      .setLabel(`Oldal eladása (${formatNumber(pageValue)})`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!items.length),
    new ButtonBuilder()
      .setCustomId('raktar:ask-all')
      .setLabel(state.crateId ? 'Szűrt lista eladása' : 'Összes eladása')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!totalCount),
  ));

  return { embeds: [embed], components };
}

function buildConfirmView(kind, data, state, interaction) {
  const isPage = kind === 'page';
  const count = isPage ? data.items.length : data.totalCount;
  const value = isPage
    ? data.items.reduce((sum, item) => sum + (Number(item.sellValue) || 0), 0)
    : data.totalValue;
  const scope = isPage
    ? `az aktuális oldal **${formatNumber(count)}** itemjét`
    : state.crateId
      ? `a(z) **${crateLabel(interaction, state.crateId)}** láda összes (**${formatNumber(count)}**) itemjét`
      : `az **összes** (**${formatNumber(count)}**) itemedet`;

  const embed = new EmbedBuilder()
    .setColor(WARN_COLOR)
    .setTitle('⚠️ Biztosan eladod?')
    .setDescription(`Eladod ${scope} **${formatNumber(value)}** kreditért. Ez nem vonható vissza.`);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`raktar:confirm:${kind}`).setLabel('Igen, eladom').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('raktar:cancel').setLabel('Mégsem').setStyle(ButtonStyle.Secondary),
    )],
  };
}

// A virtuális raktár (2026-11-18-ig önálló /raktár parancs; a tulajdonos döntése: a /láda-nyitás alá került). Megnyitás:
// a láda eredménye alatti „Raktárom” gomb (bárki megnyomhatja, a sajátját látja), vagy a /láda-nyitás láda-választójában
// a „Raktáram” elem (nem nyit ládát). Csak a megnyitó látja (privát), a skinjeit böngészheti és eladhatja.
const INVENTORY_BUTTON_ID = 'lada:raktar';

function inventoryButton() {
  return new ButtonBuilder()
    .setCustomId(INVENTORY_BUTTON_ID)
    .setLabel('Raktárom')
    .setEmoji('📦')
    .setStyle(ButtonStyle.Secondary);
}

async function openInventory(interaction, { page = 1, crateId = null, orderBy = 'newest' } = {}) {
  if (!interaction.guildId) {
    await interaction.reply({
      content: 'Ezt a parancsot csak szerveren használhatod.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const state = {
    page: Math.max(1, Number(page) || 1),
    crateId: crateId || null,
    orderBy: orderBy ?? 'newest',
    notice: null,
  };

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let reply;
  try {
    const data = await loadPage(interaction, state);
    reply = await interaction.editReply(buildInventoryView(interaction, state, data));
  } catch (error) {
    console.error(`Raktár megnyitási hiba (userId=${interaction.user.id}):`, error);
    await interaction.editReply({ content: 'Hiba történt a raktár megnyitása közben. Próbáld meg újra később.' });
    return;
  }

  // A komponens-várakozást levájuk a slash parancs idejéről,
  // különben a logger a user kattintási idejét is "lassú parancsnak" méri.
  const collector = reply.createMessageComponentCollector({
    filter: (component) => component.user.id === interaction.user.id,
    idle: IDLE_TIMEOUT_MS,
    time: MAX_SESSION_MS,
  });

  let busy = false;

  const showList = async (notice = null) => {
    state.notice = notice;
    const data = await loadPage(interaction, state);
    await interaction.editReply(buildInventoryView(interaction, state, data));
  };

  collector.on('collect', async (component) => {
    if (busy) {
      await component.deferUpdate().catch(() => {});
      return;
    }
    busy = true;

    try {
      await component.deferUpdate();
      const { customId } = component;

      if (customId === 'raktar:prev' || customId === 'raktar:next') {
        state.page += customId === 'raktar:prev' ? -1 : 1;
        await showList();
      } else if (customId === 'raktar:sell' && component.componentType === ComponentType.StringSelect) {
        const itemId = Number(component.values?.[0]);
        if (!Number.isInteger(itemId)) {
          await showList('❌ Érvénytelen item azonosító.');
        } else {
          const result = await sellItem({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            itemId,
          });
          await showList(`💰 Eladva: **${result.itemName}** → **+${formatNumber(result.sellValue)}** kredit`);
        }
      } else if (customId === 'raktar:ask-page' || customId === 'raktar:ask-all') {
        const kind = customId === 'raktar:ask-page' ? 'page' : 'all';
        const data = await loadPage(interaction, state);
        // A megerősítés pontosan a most megmutatott tárgyakra szól: ami közben érkezik (pl. egy
        // ládanyitásból), azt az eladás nem viheti el.
        const items = kind === 'page'
          ? data.items
          : (await listInventory({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            limit: Math.max(1, data.totalCount),
            offset: 0,
            crateId: state.crateId,
          })).items;
        state.pendingSale = { kind, itemIds: items.map((item) => item.id) };
        await interaction.editReply(buildConfirmView(kind, data, state, interaction));
      } else if (customId === 'raktar:cancel') {
        state.pendingSale = null;
        await showList();
      } else if (customId === 'raktar:confirm:page' || customId === 'raktar:confirm:all') {
        const pending = state.pendingSale;
        state.pendingSale = null;
        if (!pending || customId !== `raktar:confirm:${pending.kind}` || !pending.itemIds.length) {
          await showList();
        } else {
          const result = await sellItemsBatch({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            itemIds: pending.itemIds,
          });
          await showList(`💰 Eladva **${formatNumber(result.soldCount)}** item → **+${formatNumber(result.totalValue)}** kredit`);
        }
      }
    } catch (error) {
      console.error(`Raktár művelet hiba (userId=${interaction.user.id}):`, error);
      // A szolgáltatás felhasználóbarát magyar üzenettel dob (pl. „Ezt az itemet már eladtad.").
      const message = typeof error?.message === 'string' && error.message.trim()
        ? error.message
        : 'Hiba történt a művelet közben. Próbáld meg újra kicsit később.';
      await showList(`❌ ${message}`).catch((refreshError) => {
        console.error('Raktár lista frissítése sikertelen:', refreshError);
      });
    } finally {
      busy = false;
    }
  });

  collector.on('end', async () => {
    await interaction.editReply({ components: [] }).catch(() => {});
  });
}

module.exports = {
  INVENTORY_BUTTON_ID,
  inventoryButton,
  openInventory,
};
