const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const Cs2NewsService = require('../services/cs2NewsService');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

const TEST_BATCH_LIMIT = 10;
const TEST_ITEM_TIMEOUT_MS = 90 * 1000;

function withTimeout(promise, timeoutMs, label) {
  let timeoutHandle = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`${label} timeout (${timeoutMs}ms)`));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise])
    .finally(() => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    });
}

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('cs2-frissites-teszt')
    .setNameLocalization('hu', 'cs2-frissítés-teszt')
    .setDescription('Admin tesztküldés a CS2 frissítés hírszolgáltatóhoz.')
    .setDescriptionLocalization('hu', 'Admin tesztküldés a CS2 frissítés hírszolgáltatóhoz.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Publikus teszt célcsatorna. Alapból az aktuális csatorna.')
      .setDescriptionLocalization('hu', 'Publikus teszt célcsatorna. Alapból az aktuális csatorna.')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false))
    .addChannelOption((option) => option
      .setName('review_csatorna')
      .setNameLocalization('hu', 'review-csatorna')
      .setDescription('Felülírja a review célcsatornát ehhez a teszthez.')
      .setDescriptionLocalization('hu', 'Felülírja a review célcsatornát ehhez a teszthez.')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ehhez a parancshoz a kijelölt admin rang szükséges.',
    );
    if (!hasAccess) {
      return;
    }

    const baseService = interaction.client.cs2NewsService;
    if (!baseService) {
      await interaction.reply({
        content: 'A CS2 hírszolgáltató nincs inicializálva.',
      });
      return;
    }

    const targetChannel = interaction.options.getChannel('csatorna') ?? interaction.channel;
    const reviewOverride = interaction.options.getChannel('review_csatorna');

    if (!targetChannel?.isTextBased()) {
      await interaction.reply({
        content: 'A tesztet csak szöveges csatornába lehet küldeni.',
      });
      return;
    }

    if (reviewOverride && !reviewOverride.isTextBased()) {
      await interaction.reply({
        content: 'A review célcsatornának szöveges csatornának kell lennie.',
      });
      return;
    }

    await interaction.deferReply();

    try {
      const testService = new Cs2NewsService(interaction.client, {
        channelId: targetChannel.id,
        reviewChannelId: reviewOverride?.id ?? baseService.reviewChannelId,
        pollIntervalMs: baseService.pollIntervalMs,
        statePath: baseService.statePath,
        authorName: baseService.authorName,
        authorIcon: baseService.authorIcon,
        footerText: baseService.footerText,
        embedColor: baseService.embedColor,
      });

      await interaction.editReply({
        content: [
          'CS2 frissítés batch teszt előkészítés alatt.',
          `Publikus tesztcsatorna: ${targetChannel}`,
          `Review csatorna: ${testService.reviewChannelId ? `<#${testService.reviewChannelId}>` : 'nincs beállítva'}`,
          'Hivatalos CS2 hírek lekérése folyamatban...',
        ].join('\n'),
      });

      const fetchedItems = await testService.fetchNewsItems(TEST_BATCH_LIMIT * 4);
      const latestFirst = fetchedItems
        .filter((item) => String(item?.announcementType || '') === 'regular')
        .slice(0, TEST_BATCH_LIMIT);
      const items = latestFirst.sort((a, b) => a.date - b.date);
      if (!items.length) {
        throw new Error('Nem találtam rendszeres CS2 frissítést a tesztküldéshez.');
      }

      const configuredReview = testService.reviewChannelId ? `<#${testService.reviewChannelId}>` : 'nincs beállítva';
      let deliveredCount = 0;
      let publicCount = 0;
      let reviewCount = 0;
      let skippedCount = 0;
      const deliveredItems = [];
      const skippedItems = [];

      await interaction.editReply({
        content: [
          'CS2 frissítés batch teszt elindult.',
          `Várható küldés: **${items.length}** hír`,
          `Publikus tesztcsatorna: ${targetChannel}`,
          `Review csatorna: ${configuredReview}`,
          'Ez több perc is lehet, a státusz automatikusan frissül.',
        ].join('\n'),
      });

      for (const item of items) {
        await interaction.editReply({
          content: [
            'CS2 frissítés batch teszt fut...',
            `Állapot: **${deliveredCount}/${items.length}**`,
            `Feldolgozás alatt: **${item.title || 'Ismeretlen cím'}**`,
            `Publikus küldés: **${publicCount}**`,
            `Review küldés: **${reviewCount}**`,
            `Kihagyott hír: **${skippedCount}**`,
            `Publikus tesztcsatorna: ${targetChannel}`,
            `Review csatorna: ${configuredReview}`,
          ].join('\n'),
        });

        try {
          const delivery = await withTimeout(
            testService.postNewsItem(item, targetChannel, { updateState: false }),
            TEST_ITEM_TIMEOUT_MS,
            item.title || 'ismeretlen hír',
          );
          deliveredCount += 1;
          publicCount += 1;
          deliveredItems.push(item);
          if (delivery.deliveryMode === 'public+review') {
            reviewCount += 1;
          }
        } catch (error) {
          skippedCount += 1;
          skippedItems.push({
            title: item.title || 'Ismeretlen cím',
            reason: error?.message || 'ismeretlen hiba',
          });
        }

        await interaction.editReply({
          content: [
            'CS2 frissítés batch teszt fut...',
            `Állapot: **${deliveredCount + skippedCount}/${items.length}**`,
            `Utolsó feldolgozott hír: **${item.title || 'Ismeretlen cím'}**`,
            `Publikus küldés: **${publicCount}**`,
            `Review küldés: **${reviewCount}**`,
            `Kihagyott hír: **${skippedCount}**`,
            `Publikus tesztcsatorna: ${targetChannel}`,
            `Review csatorna: ${configuredReview}`,
          ].join('\n'),
        });
      }

      const deliveredChannel = targetChannel?.toString?.() ?? 'ismeretlen csatorna';
      const newestDeliveredItem = deliveredItems[deliveredItems.length - 1] ?? null;
      const oldestDeliveredItem = deliveredItems[0] ?? null;
      const lastSkippedItem = skippedItems[skippedItems.length - 1] ?? null;

      await interaction.editReply({
        content: [
          'CS2 frissítés batch teszt lefutott.',
          `Kiküldött hírek száma: **${deliveredCount}**`,
          `Publikus küldés: **${publicCount}**`,
          `Review küldés: **${reviewCount}**`,
          `Kihagyott hír: **${skippedCount}**`,
          `Kiküldve ide: ${deliveredChannel}`,
          `Publikus tesztcsatorna: ${targetChannel}`,
          `Review csatorna: ${configuredReview}`,
          oldestDeliveredItem ? `Legrégebbi ténylegesen kiküldött hír: **${oldestDeliveredItem.title || 'Ismeretlen cím'}**` : null,
          newestDeliveredItem ? `Legfrissebb ténylegesen kiküldött hír: **${newestDeliveredItem.title || 'Ismeretlen cím'}**` : null,
          lastSkippedItem ? `Utolsó kihagyott hír: **${lastSkippedItem.title}**` : null,
          lastSkippedItem ? `Kihagyás oka: ${lastSkippedItem.reason}` : null,
          'Az állapotfájl nem frissült, ez csak tesztküldés volt.',
        ].filter(Boolean).join('\n'),
      });
    } catch (error) {
      await interaction.editReply({
        content: `Nem sikerült lefuttatni a CS2 frissítés tesztet: ${error.message}`,
      });
    }
  },
};
