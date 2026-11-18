// /láda-nyitás: egy láda kinyitása kreditért. A pénz és a tárgy a nyitás elején, egy tranzakcióban mozdul
// (economy.openCrate); utána jön a kép: pörgő szalag, lassuló szalag, végül a nyeremény középen.
// A végeredmény alatt két gomb: azonnali eladás vagy megtartás (a tárgy alapból a raktárban marad).
const {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { openCrate, sellItem } = require('../services/economy');
const { withTimeout } = require('../services/asyncUtils');
const { formatNumber } = require('../services/leaderboardCard');
const { renderCrateCard, loadCardImages, isSpecialItem } = require('../services/crateCard');
const { INVENTORY_BUTTON_ID, inventoryButton, openInventory } = require('../services/inventoryPanel');

// A láda-választó „Raktáram” eleme (a crates.json-ban nincs ilyen azonosítójú láda).
const INVENTORY_CHOICE = 'raktar';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readIntEnv(name, fallback, min, max) {
  const raw = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(raw) ? Math.max(min, Math.min(max, raw)) : fallback;
}

const KNIFE_CHANCE_MULTIPLIER = Number.parseFloat(process.env.KNIFE_CHANCE_MULTIPLIER ?? '1');
const LOOTBOX_OPERATION_TIMEOUT_MS = readIntEnv('LOOTBOX_OPERATION_TIMEOUT_MS', 15000, 5000, 120000);
const LOOTBOX_REPLY_TIMEOUT_MS = readIntEnv('LOOTBOX_REPLY_TIMEOUT_MS', 8000, 3000, 60000);
const LOOTBOX_MAX_CONCURRENT_ANIMATIONS = readIntEnv('LOOTBOX_MAX_CONCURRENT_ANIMATIONS', 4, 0, 10);
// Két mozgó képkocka (pörgés, lassulás) ennyi idő alatt követi egymást, mint a /nyerőgép hengerei.
const FRAME_MS = 900;
const IMAGE_LOAD_TIMEOUT_MS = 3000;
const RENDER_TIMEOUT_MS = 10000;
const FINAL_VERIFY_DELAY_MS = 4000;
const DECISION_WINDOW_MS = 60_000;
// A szalag 13 tárgy; a nyeremény a 10. helyen áll, így pörgés közben még a jelzőtől jobbra van.
const STRIP_LENGTH = 13;
const WINNER_INDEX = 9;

let activeLootboxAnimations = 0;

// --- Esélyek és szalag (ugyanazzal a súlyozással, ahogy az economy.openCrate sorsol) ---

function knifeBoost() {
  return Number.isFinite(KNIFE_CHANCE_MULTIPLIER) && KNIFE_CHANCE_MULTIPLIER > 0 ? KNIFE_CHANCE_MULTIPLIER : 1;
}

function lootWeight(item) {
  const base = Number(item?.chance) || 0;
  return isSpecialItem(item) ? base * knifeBoost() : base;
}

function pickWeighted(loot) {
  const items = Array.isArray(loot) ? loot : [];
  const total = items.reduce((sum, item) => sum + lootWeight(item), 0);
  if (!(total > 0)) return items[0] ?? null;
  let roll = Math.random() * total;
  for (const item of items) {
    roll -= lootWeight(item);
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

// A nyert tárgy esélye a ládán belül, olvasható formában: „5,8% esély”, „0,58% esély”.
function chanceText(crate, itemName) {
  const loot = Array.isArray(crate?.loot) ? crate.loot : [];
  const total = loot.reduce((sum, item) => sum + lootWeight(item), 0);
  const entry = loot.find((item) => item.name === itemName);
  if (!entry || !(total > 0)) return null;
  const percent = (lootWeight(entry) / total) * 100;
  const digits = percent >= 10 ? 0 : percent >= 1 ? 1 : 2;
  return `${new Intl.NumberFormat('hu-HU', { maximumFractionDigits: digits }).format(percent)}% esély`;
}

function buildStrip(crate, wonItem) {
  const strip = Array.from({ length: STRIP_LENGTH }, () => pickWeighted(crate.loot)).filter(Boolean);
  while (strip.length < STRIP_LENGTH) strip.push(wonItem);
  strip[WINNER_INDEX] = {
    name: wonItem.name,
    color: wonItem.color ?? crate.loot.find((item) => item.name === wonItem.name)?.color ?? null,
  };
  return strip.map((item) => ({ name: item.name, color: item.color ?? null }));
}

function credits(value) {
  return `${formatNumber(Number(value) || 0)} kredit`;
}

// --- Válaszok ---

function buildErrorEmbed(message) {
  return new EmbedBuilder()
    .setTitle('Hiba')
    .setDescription(message ?? 'Ismeretlen hiba.')
    .setColor('#ff4b4b');
}

function formatLootboxErrorMessage(error, crate) {
  if (error?.code === 'ASYNC_OPERATION_TIMEOUT') {
    return 'A ládanyitás túl sokáig tartott, ezért leállítottam. Próbáld meg újra kicsit később.';
  }

  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  if (/nincs elég/i.test(message)) {
    return crate
      ? `Nincs elég kredited ehhez a ládához. A(z) ${crate.name} ára ${credits(crate.price)}.`
      : 'Nincs elég kredited a ládanyitáshoz.';
  }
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

function decisionRow(itemId, userId, sellValue) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`loot:sell:${itemId}:${userId}`)
      .setLabel(`Eladás · ${credits(sellValue)}`)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`loot:keep:${itemId}:${userId}`)
      .setLabel('Megtartom')
      .setStyle(ButtonStyle.Secondary),
  );
}

// A döntés után egyetlen, letiltott gomb mutatja, mi lett a tárggyal.
// A döntés utáni sor: a letiltott állapotgomb és a „Raktárom” (2026-11-18 óta a /raktár helyett; bárki megnyomhatja,
// a saját raktárát kapja privátban, index.js → services/inventoryPanel.js).
function outcomeRow(itemId, label, style) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`loot:done:${itemId}`)
      .setLabel(label)
      .setStyle(style)
      .setDisabled(true),
    inventoryButton(),
  );
}

// Ha a kép nem készül el: ugyanaz az eredmény szövegként.
function buildResultEmbed(crate, openResult) {
  return new EmbedBuilder()
    .setTitle(String(openResult.item.name).replace(/^\*\s*/, '★ '))
    .setDescription([
      `Láda: **${crate.name}** (−${credits(crate.price)})`,
      `Eladási érték: **${formatNumber(openResult.item.sellValue)}** kredit`,
      `Új egyenleg: **${formatNumber(openResult.balance)}** kredit`,
    ].join('\n'))
    .setColor('#5865f2');
}

function altText(crate, openResult, phase) {
  if (phase !== 'final') return `${crate.name}: nyitás folyamatban.`;
  const name = String(openResult.item.name).replace(/^\*\s*/, '★ ');
  return `${crate.name}: ${name}. Eladási érték: ${credits(openResult.item.sellValue)}. Új egyenleg: ${credits(openResult.balance)}.`;
}

// Egy képkocka csomagja. Szerkesztésnél a régi képet le kell cserélni (`attachments: []`); a discord.js ezt a
// tömböt módosítja, ezért minden hívás friss csomagot kap.
async function buildFrame(base, crate, openResult, phase, components) {
  const name = `lada-${openResult.itemId ?? 'nyitas'}-${phase}.png`;
  try {
    const image = await withTimeout(() => renderCrateCard({ ...base, phase }), RENDER_TIMEOUT_MS, 'Ládakártya render');
    return {
      name,
      payload: () => ({
        files: [new AttachmentBuilder(image, { name, description: altText(crate, openResult, phase) })],
        attachments: [],
        embeds: [],
        components,
        allowedMentions: { parse: [] },
      }),
    };
  } catch (error) {
    if (phase !== 'final') return null;
    console.error(`Ládanyitás: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    return {
      name: null,
      payload: () => ({ files: [], attachments: [], embeds: [buildResultEmbed(crate, openResult)], components, allowedMentions: { parse: [] } }),
    };
  }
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
    return withTimeout(() => message.edit(payload), LOOTBOX_REPLY_TIMEOUT_MS, `${label} fallback`);
  }

  return null;
}

// Ha pár másodperc múlva nem a végeredmény látszik (egy késve érkező mozgó képkocka felülírta), újra kiírjuk.
function verifyFinalLater(interaction, built, isDecided) {
  if (!built.name) return;
  const timer = setTimeout(async () => {
    if (isDecided()) return;
    const current = await fetchReplySafely(interaction);
    if (!current || current.attachments?.first?.()?.name === built.name) return;
    console.warn(`Ládanyitás: a végeredmény helyett másik kép látszik (${current.id}), újra kiírom.`);
    await interaction.editReply(built.payload()).catch((error) => {
      console.error(`Ládanyitás: a végeredmény újbóli kiírása nem sikerült (${current.id}): ${error.message}`);
    });
  }, FINAL_VERIFY_DELAY_MS);
  timer.unref?.();
}

function tryAcquireAnimationSlot() {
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
    .setDescription('Kinyit egy ládát kreditért. A választóban a „Raktáram” elem a skinjeidet mutatja (eladás).')
    .addStringOption((option) => option
      .setName('lada')
      .setNameLocalization('hu', 'láda')
      .setDescription('Melyik ládát nyitod ki? (Vagy „Raktáram”: a skinjeid, láda nyitása nélkül.)')
      .setRequired(false)
      .setAutocomplete(true)),
  rateLimitMs: 4500,
  timeoutMs: 30000,
  // A pörgő animáció miatt a parancs pár másodpercig fut: ez nem lassúság.
  resolveSlowWarnMs: () => 15000,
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

    // A láda-választó „Raktáram” eleme: nem nyit ládát, a saját raktárat nyitja meg (privátban).
    if (interaction.options.getString('lada') === INVENTORY_CHOICE) {
      await openInventory(interaction);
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
        { embeds: [buildErrorEmbed(formatLootboxErrorMessage(error, crate))], components: [] },
        'Lootbox open error',
      );
      return;
    }

    // A kép adatai. A képek a Steam képtárából jönnek; ami nem érkezik meg időben, annak a helyén a fegyver neve áll.
    const strip = buildStrip(crate, openResult.item);
    const images = await withTimeout(
      () => loadCardImages(crate.name, strip.map((item) => item.name)),
      IMAGE_LOAD_TIMEOUT_MS,
      'Ládakártya képek',
    ).catch(() => ({ crateImage: null, itemImages: new Map() }));
    const base = {
      crateName: crate.name,
      priceText: credits(crate.price),
      crateImage: images.crateImage,
      strip: strip.map((item) => ({ ...item, image: images.itemImages.get(item.name) ?? null })),
      winnerIndex: WINNER_INDEX,
      result: {
        name: openResult.item.name,
        color: openResult.item.color ?? strip[WINNER_INDEX].color,
        chanceText: chanceText(crate, openResult.item.name),
        sellValueText: credits(openResult.item.sellValue),
        balanceText: credits(openResult.balance),
      },
    };

    if (tryAcquireAnimationSlot()) {
      try {
        for (const phase of ['spin', 'slow']) {
          // A képkocka a várakozás alatt készül el.
          // eslint-disable-next-line no-await-in-loop
          const [frame] = await Promise.all([
            buildFrame(base, crate, openResult, phase, []),
            phase === 'spin' ? Promise.resolve() : sleep(FRAME_MS),
          ]);
          if (frame) {
            // eslint-disable-next-line no-await-in-loop
            message = await updateReplyTarget(interaction, message, frame.payload(), `Lootbox ${phase}`)
              .catch(() => message) ?? message;
          }
        }
        await sleep(FRAME_MS);
      } finally {
        releaseAnimationSlot();
      }
    }

    const hasItem = Boolean(openResult.itemId);
    const components = hasItem ? [decisionRow(openResult.itemId, interaction.user.id, openResult.item.sellValue)] : [];
    const final = await buildFrame(base, crate, openResult, 'final', components);
    message = await updateReplyTarget(interaction, message, final.payload(), 'Lootbox final reply');
    message = message ?? await fetchReplySafely(interaction);

    let decided = false;
    verifyFinalLater(interaction, final, () => decided);

    if (!hasItem || !message?.createMessageComponentCollector) {
      return;
    }

    // A „Raktárom” gombot az index.js kezeli (bárkié), nem ez a gyűjtő.
    const filter = (i) => i.message.id === message.id && i.customId !== INVENTORY_BUTTON_ID;
    const collector = message.createMessageComponentCollector({ time: DECISION_WINDOW_MS, filter });

    collector.on('collect', async (btn) => {
      if (btn.user.id !== interaction.user.id) {
        await btn.reply({ content: 'Ez nem a te nyereményed.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      if (btn.customId.startsWith('loot:keep')) {
        decided = true;
        collector.stop('kept');
        await btn.update({ components: [outcomeRow(openResult.itemId, 'A raktárba került', ButtonStyle.Secondary)] }).catch(() => {});
        return;
      }

      if (btn.customId.startsWith('loot:sell:')) {
        const [, , idStr] = btn.customId.split(':');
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
          decided = true;
          await btn.update({
            components: [outcomeRow(itemId, `Eladva · +${credits(result.sellValue)} · egyenleg: ${credits(result.balance)}`, ButtonStyle.Success)],
          }).catch(() => {});
        } catch {
          await btn.reply({
            content: 'Hiba történt az eladás közben. Próbáld meg újra kicsit később.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }
        collector.stop('sold');
      }
    });

    collector.on('end', async (_collected, reason) => {
      if (reason === 'sold' || reason === 'kept') return;
      decided = true;
      // A tárgy döntés nélkül is a raktárban marad: ezt mutatja a letiltott gomb.
      await message.edit({ components: [outcomeRow(openResult.itemId, 'A raktárba került', ButtonStyle.Secondary)] }).catch(() => {});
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
    const inventoryChoice = !search || 'raktáram raktaram inventory'.includes(search)
      ? [{ name: '📦 Raktáram – a skinjeid böngészése és eladása (nem nyit ládát)', value: INVENTORY_CHOICE }]
      : [];
    const choices = crates
      .filter((c) => c.id.toLowerCase().includes(search) || c.name.toLowerCase().includes(search))
      .map((crate) => ({
        name: `${crate.name} · ${credits(crate.price)}`,
        value: crate.id,
      }));
    await interaction.respond([...inventoryChoice, ...choices].slice(0, 25));
  },
};
