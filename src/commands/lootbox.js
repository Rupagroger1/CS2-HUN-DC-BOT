const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { openCrate, sellItem } = require('../services/economy');
const { withTimeout } = require('../services/asyncUtils');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KNIFE_CHANCE_MULTIPLIER = Number.parseFloat(process.env.KNIFE_CHANCE_MULTIPLIER ?? '1');
const EDIT_RETRY_DELAY_MS = 250;
const EDIT_MAX_RETRY = 3;
const LOOTBOX_ANIMATION_STEPS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_ANIMATION_STEPS ?? '4', 10);
  return Number.isFinite(raw) ? Math.max(2, Math.min(10, raw)) : 4;
})();
const LOOTBOX_ANIMATION_BASE_DELAY_MS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_ANIMATION_BASE_DELAY_MS ?? '60', 10);
  return Number.isFinite(raw) ? Math.max(20, Math.min(300, raw)) : 60;
})();
const LOOTBOX_ANIMATION_EXTRA_DELAY_MS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_ANIMATION_EXTRA_DELAY_MS ?? '90', 10);
  return Number.isFinite(raw) ? Math.max(0, Math.min(400, raw)) : 90;
})();
const LOOTBOX_OPERATION_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_OPERATION_TIMEOUT_MS ?? '15000', 10);
  return Number.isFinite(raw) ? Math.max(5000, raw) : 15000;
})();
const LOOTBOX_REPLY_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_REPLY_TIMEOUT_MS ?? '8000', 10);
  return Number.isFinite(raw) ? Math.max(3000, raw) : 8000;
})();
const LOOTBOX_MAX_CONCURRENT_ANIMATIONS = (() => {
  const raw = Number.parseInt(process.env.LOOTBOX_MAX_CONCURRENT_ANIMATIONS ?? '2', 10);
  return Number.isFinite(raw) ? Math.max(0, Math.min(5, raw)) : 2;
})();
let activeLootboxAnimations = 0;

const rarityColors = {
  blue: '#4b69ff',
  purple: '#8847ff',
  pink: '#d32ce6',
  red: '#eb4b4b',
  gold: '#d6b400',
};

const rarityEmojis = {
  blue: '🔹',
  purple: '🟣',
  pink: '🌸',
  red: '🔴',
  gold: '⭐',
  default: '▫️',
};

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function isKnifeLike(item) {
  const name = String(item?.name ?? '').toLowerCase();
  const color = String(item?.color ?? '').toLowerCase();
  return color === 'gold'
    || name.includes('knife')
    || name.includes('glove')
    || name.startsWith('*')
    || name.startsWith('★');
}

function colorFromTag(tag) {
  if (!tag) return null;
  const normalized = String(tag).toLowerCase();
  return rarityColors[normalized] ?? null;
}

function fallbackColorByValue(item) {
  const max = Number(item?.sellMax) || Number(item?.sellMin) || 0;
  if (max >= 50_000) return rarityColors.gold;
  if (max >= 8_000) return rarityColors.red;
  if (max >= 4_000) return rarityColors.pink;
  if (max >= 1_500) return rarityColors.purple;
  return rarityColors.blue;
}

function pickWeightedLoot(loot) {
  const normalized = Array.isArray(loot) ? loot : [];
  if (normalized.length === 0) {
    return null;
  }

  const boost = Number.isFinite(KNIFE_CHANCE_MULTIPLIER) && KNIFE_CHANCE_MULTIPLIER > 0
    ? KNIFE_CHANCE_MULTIPLIER
    : 1;

  const weighted = normalized.map((item) => {
    const baseChance = Number(item?.chance) || 0;
    const weight = isKnifeLike(item) ? baseChance * boost : baseChance;
    return { item, weight };
  });

  const totalChance = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalChance <= 0) {
    return null;
  }

  const roll = Math.random() * totalChance;
  let acc = 0;
  let picked = weighted[weighted.length - 1]?.item ?? normalized[normalized.length - 1];
  for (const entry of weighted) {
    acc += entry.weight;
    if (roll <= acc) {
      picked = entry.item;
      break;
    }
  }

  const explicitColor = colorFromTag(picked.color);
  const finalColor = explicitColor ?? fallbackColorByValue(picked);

  return {
    name: picked.name ?? 'Ismeretlen',
    rarity: picked.rarity ?? 'unknown',
    color: finalColor,
    colorTag: picked.color ?? null,
  };
}

function formatProgressFrame(currentItem, stepIndex, totalSteps, crateName) {
  const progress = Math.min(1, (stepIndex + 1) / totalSteps);
  const filled = Math.max(1, Math.round(progress * 14));
  const bar = '▰'.repeat(filled) + '▱'.repeat(Math.max(0, 14 - filled));

  return new EmbedBuilder()
    .setTitle(`Láda nyitása: ${crateName}`)
    .setDescription([
      '🎰 Forgatás...',
      bar,
      `• ${currentItem.name}`,
    ].join('\n'))
    .setColor(currentItem.color ?? '#9ea7b8');
}

async function editWithBackoff(message, payload) {
  let attempt = 0;
  while (attempt < EDIT_MAX_RETRY) {
    try {
      await message.edit(payload);
      return;
    } catch (error) {
      const status = Number(error?.status ?? error?.httpStatus ?? 0);
      if (status === 429) {
        await sleep(EDIT_RETRY_DELAY_MS * (attempt + 1));
        attempt += 1;
        continue;
      }
      throw error;
    }
  }
}

function buildErrorEmbed(message) {
  return new EmbedBuilder()
    .setTitle('Hiba')
    .setDescription(message ?? 'Ismeretlen hiba.')
    .setColor('#ff4b4b');
}

function formatLootboxErrorMessage(error) {
  if (error?.code === 'ASYNC_OPERATION_TIMEOUT') {
    return 'A ládanyitás túl sokáig tartott, ezért leállítottam. Próbáld meg újra kicsit később.';
  }

  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  if (
    code.startsWith('MYSQL_')
    || code === 'ETIMEDOUT'
    || code === 'ETIMEOUT'
    || /mysql|adatb[aá]zis|timeout|id[oő]t[uú]ll[eé]p/i.test(message)
  ) {
    return 'A ládanyitás adatbázis-várakozás miatt megszakadt. Próbáld meg újra kicsit később.';
  }

  return 'Hiba történt a ládanyitás közben. Próbáld meg újra később.';
}

async function fetchReplySafely(interaction) {
  return withTimeout(
    () => interaction.fetchReply(),
    LOOTBOX_REPLY_TIMEOUT_MS,
    'Lootbox fetchReply',
  ).catch(() => null);
}

async function updateReplyTarget(interaction, message, payload, label = 'Lootbox editReply') {
  if (interaction?.deferred || interaction?.replied) {
    try {
      return await withTimeout(
        () => interaction.editReply(payload),
        LOOTBOX_REPLY_TIMEOUT_MS,
        label,
      );
    } catch (error) {
      if (!message?.edit) {
        throw error;
      }
    }
  }

  if (message?.edit) {
    return withTimeout(
      () => editWithBackoff(message, payload),
      LOOTBOX_REPLY_TIMEOUT_MS,
      `${label} fallback`,
    );
  }

  return null;
}

function tryAcquireAnimationSlot() {
  if (LOOTBOX_MAX_CONCURRENT_ANIMATIONS <= 0) {
    return false;
  }
  if (activeLootboxAnimations >= LOOTBOX_MAX_CONCURRENT_ANIMATIONS) {
    return false;
  }

  activeLootboxAnimations += 1;
  return true;
}

function releaseAnimationSlot() {
  activeLootboxAnimations = Math.max(0, activeLootboxAnimations - 1);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lada-nyitas')
    .setNameLocalization('hu', 'láda-nyitás')
    .setDescription('Kinyit egy ládát szerverpénzért cserébe.')
    .addStringOption((option) => option
      .setName('lada')
      .setNameLocalization('hu', 'láda')
      .setDescription('Láda azonosítója.')
      .setRequired(false)
      .setAutocomplete(true)),
  rateLimitMs: 4500,
  timeoutMs: 20000,
  preventConcurrentUsage: true,
  concurrentScope: 'user',
  busyMessage: 'Már folyamatban van egy ládanyitásod. Várd meg, amíg befejeződik.',

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
      });
      return;
    }

    const crateService = interaction.client.crateService;
    if (!crateService) {
      await interaction.reply({
        content: 'A ládarendszer nincs inicializálva.',
      });
      return;
    }

    await interaction.deferReply();
    let message = await fetchReplySafely(interaction);

    if (typeof crateService.refreshRuntime === 'function') {
      try {
        await withTimeout(
          () => crateService.refreshRuntime({ preferFile: true }),
          LOOTBOX_OPERATION_TIMEOUT_MS,
          'Lootbox crate refresh',
        );
      } catch {
        await updateReplyTarget(
          interaction,
          message,
          { embeds: [buildErrorEmbed('A ládalista betöltése túl sokáig tartott. Próbáld meg újra később.')] },
          'Lootbox refresh error',
        );
        return;
      }
    }

    const requestedId = interaction.options.getString('lada') ?? null;
    const crates = crateService.getEnabledCrates();
    if (!crates.length) {
      await updateReplyTarget(interaction, message, {
        content: 'Nincs engedélyezett láda.',
        embeds: [],
        components: [],
      }, 'Lootbox no crates');
      return;
    }
    const crate = requestedId
      ? crateService.getCrateById(requestedId)
      : crates[0];

    if (!crate) {
      await updateReplyTarget(interaction, message, {
        content: 'Nincs ilyen láda, vagy nincs engedélyezve.',
        embeds: [],
        components: [],
      }, 'Lootbox invalid crate');
      return;
    }

    let openResult;
    try {
      openResult = await withTimeout(
        () => openCrate({
          guildId: interaction.guildId,
          userId: interaction.user.id,
          crate,
        }),
        LOOTBOX_OPERATION_TIMEOUT_MS,
        'Lootbox openCrate',
      );
    } catch (error) {
      await updateReplyTarget(
        interaction,
        message,
        { embeds: [buildErrorEmbed(formatLootboxErrorMessage(error))], components: [] },
        'Lootbox open error',
      );
      return;
    }

    const shouldAnimate = tryAcquireAnimationSlot();
    if (shouldAnimate) {
      try {
        message = await updateReplyTarget(
          interaction,
          message,
          {
            embeds: [
              new EmbedBuilder()
                .setTitle(`Láda nyitása: ${crate.name}`)
                .setDescription(`Ár: **${formatNumber(crate.price)}** kredit\n🎰 Forgatás kezdődik...`)
                .setColor('#9ea7b8'),
            ],
            components: [],
          },
          'Lootbox animation start',
        );

        const steps = LOOTBOX_ANIMATION_STEPS;
        for (let i = 0; i < steps; i += 1) {
          const sample = pickWeightedLoot(crate.loot) ?? { name: 'Forog...', color: '#9ea7b8' };
          const frame = formatProgressFrame(sample, i, steps, crate.name);
          message = await updateReplyTarget(
            interaction,
            message,
            { embeds: [frame], components: [] },
            `Lootbox animation step ${i + 1}`,
          );

          const t = steps === 1 ? 1 : i / (steps - 1);
          const delay = LOOTBOX_ANIMATION_BASE_DELAY_MS + Math.pow(t, 1.5) * LOOTBOX_ANIMATION_EXTRA_DELAY_MS;
          await sleep(delay);
        }
      } finally {
        releaseAnimationSlot();
      }
    }

    const displayColor = colorFromTag(openResult.item?.color)
      ?? fallbackColorByValue(openResult.item)
      ?? '#9ea7b8';

    const finalEmbed = new EmbedBuilder()
      .setTitle('🎉 Megkaptad!')
      .setDescription([
        `Láda: **${crate.name}** (-${formatNumber(crate.price)} kredit)`,
        `Nyeremény: **${openResult.item.name}**`,
        `Eladási érték: **${formatNumber(openResult.item.sellValue)}** kredit`,
        `Item ID: ${openResult.itemId ?? 'ismeretlen'}`,
        `Új egyenleg: **${formatNumber(openResult.balance)}** kredit`,
      ].join('\n'))
      .setColor(displayColor);

    const components = [];
    if (openResult.itemId) {
      components.push(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`loot:sell:${openResult.itemId}:${interaction.user.id}`)
            .setLabel('ELADÁS')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`loot:keep:${openResult.itemId}:${interaction.user.id}`)
            .setLabel('Raktárban hagyom')
            .setStyle(ButtonStyle.Secondary),
        ),
      );
    }

    message = await updateReplyTarget(
      interaction,
      message,
      { embeds: [finalEmbed], components },
      'Lootbox final reply',
    );
    message = message ?? await fetchReplySafely(interaction);

    if (!openResult.itemId || components.length === 0 || !message) {
      return;
    }

    const filter = (i) => i.message.id === message.id;
    const collector = message.createMessageComponentCollector({ time: 60_000, filter });

    collector.on('collect', async (btn) => {
      if (btn.user.id !== interaction.user.id) {
        await btn.reply({ content: 'Ez nem a te nyereményed.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (btn.customId.startsWith('loot:keep')) {
        await btn.update({ content: 'A tárgyat megtartottad, bekerült a raktáradba.', components: [], embeds: [finalEmbed] }).catch(() => {});
        collector.stop('kept');
        return;
      }

      if (btn.customId.startsWith('loot:sell:')) {
        const [, , idStr, ownerId] = btn.customId.split(':');
        if (ownerId && ownerId !== interaction.user.id) {
          await btn.reply({ content: 'Ez nem a te nyereményed.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        const itemId = Number(idStr);
        if (!Number.isInteger(itemId)) {
          await btn.reply({ content: 'Érvénytelen tárgyazonosító.', flags: MessageFlags.Ephemeral }).catch(() => {});
          collector.stop('invalid');
          return;
        }

        try {
          const result = await sellItem({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            itemId,
          });

          const soldEmbed = new EmbedBuilder()
            .setTitle('💰 Eladva')
            .setColor(0x22c55e)
            .setDescription([
              `ID: **${itemId}**`,
              `Bevétel: **${formatNumber(result.sellValue)}** kredit`,
              `Új egyenleg: **${formatNumber(result.balance)}** kredit`,
            ].join('\n'));

          await btn.update({ embeds: [soldEmbed], components: [] }).catch(() => {});
        } catch (error) {
          await btn.reply({
            content: 'Hiba történt az eladás közben. Próbáld meg újra kicsit később.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }
        collector.stop('sold');
      }
    });

    collector.on('end', async (_c, reason) => {
      if (reason === 'sold' || reason === 'kept') return;
      await message.edit({ components: [] }).catch(() => {});
    });
  },

  async autocomplete(interaction) {
    const crateService = interaction.client.crateService;
    if (!crateService) {
      await interaction.respond([]);
      return;
    }
    if (typeof crateService.refreshRuntime === 'function') {
      try {
        await withTimeout(
          () => crateService.refreshRuntime({ preferFile: true }),
          LOOTBOX_OPERATION_TIMEOUT_MS,
          'Lootbox autocomplete refresh',
        );
      } catch {
        await interaction.respond([]).catch(() => {});
        return;
      }
    }
    const focused = interaction.options.getFocused(true);
    const search = (focused?.value ?? '').toLowerCase();
    const crates = crateService.getEnabledCrates();
    const choices = crates
      .filter((c) => c.id.toLowerCase().includes(search) || c.name.toLowerCase().includes(search))
      .slice(0, 25)
      .map((crate) => ({
        name: crate.name,
        value: crate.id,
      }));
    await interaction.respond(choices);
  },
};
