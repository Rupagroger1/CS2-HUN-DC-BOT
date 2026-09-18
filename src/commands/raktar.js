const {
  SlashCommandBuilder,
  EmbedBuilder,
  StringSelectMenuBuilder,
  ActionRowBuilder,
  ComponentType,
  MessageFlags,
} = require('discord.js');
const { listInventory, sellItem } = require('../services/economy');

const formatNumber = (value) => Number(value ?? 0).toLocaleString('hu-HU');
const shorten = (text, max = 75) => {
  const str = String(text ?? '');
  return str.length <= max ? str : `${str.slice(0, max - 1)}...`;
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('raktar')
    .setNameLocalization('hu', 'raktár')
    .setDescription('Virtuális raktár: meglévő skinek listája és eladás.')
    .setDescriptionLocalization('hu', 'Virtuális raktár: meglévő skinek listája és eladás.')
    .addIntegerOption((option) => option
      .setName('oldal')
      .setDescription('Oldal (1...)')
      .setMinValue(1)
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const page = interaction.options.getInteger('oldal') ?? 1;
    const limit = 25;
    const offset = (page - 1) * limit;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const { items, balance, totalCount, totalValue } = await listInventory({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        limit,
        offset,
        crateId: null,
      });

      if (!items.length) {
        await interaction.editReply({
          content: totalCount
            ? `Erre az oldalra nincs item (oldal: ${page}, osszesen: ${totalCount} db). Egyenleg: **${formatNumber(balance)}** kredit.`
            : 'Nincs meg elerheto skined. Nyiss ladat a gyujteshez!',
        });
        return;
      }

      const totalPages = Math.max(1, Math.ceil(totalCount / limit));
      const lines = items.map((item) => {
        const created = Math.floor((item.createdAt ?? Date.now()) / 1000);
        const crateTag = item.crateId ? ` • Lada: ${item.crateId}` : '';
        return `ID ${item.id} - ${item.name}${crateTag} • ${formatNumber(item.sellValue)} kredit • Nyitva: <t:${created}:R>`;
      });

      const select = new StringSelectMenuBuilder()
        .setCustomId('raktar:sell')
        .setPlaceholder('Valassz egy itemet eladashoz')
        .addOptions(items.map((item) => ({
          label: shorten(item.name),
          description: `ID ${item.id} • ${formatNumber(item.sellValue)} kredit`,
          value: String(item.id),
        })));

      const embed = new EmbedBuilder()
        .setTitle('📦 Virtuális raktár')
        .setDescription(lines.join('\n'))
        .addFields(
          { name: 'Oldal', value: `${page}/${totalPages}`, inline: true },
          { name: 'Összes item', value: `${formatNumber(totalCount)} db`, inline: true },
          { name: 'Összérték', value: `${formatNumber(totalValue)} kredit`, inline: true },
          { name: 'Egyenleg', value: `${formatNumber(balance)} kredit`, inline: true },
        );

      const reply = await interaction.editReply({
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(select)],
      });

      const filter = (componentInteraction) => (
        componentInteraction.user.id === interaction.user.id
        && componentInteraction.message.id === reply.id
      );

      // A komponens-varakozast levajuk a slash parancs idejerol,
      // kulonben a logger a user kattintasi idejet is "lassu parancsnak" meri.
      void (async () => {
        try {
          const comp = await reply.awaitMessageComponent({ filter, time: 60_000 });
          if (comp.componentType !== ComponentType.StringSelect) {
            await comp.update({ content: 'Érvénytelen komponens.', embeds: [], components: [] });
            return;
          }

          const selectedId = Number(comp.values?.[0]);
          if (!Number.isInteger(selectedId)) {
            await comp.update({ content: 'Érvénytelen item ID.', embeds: [], components: [] });
            return;
          }

          try {
            const result = await sellItem({
              guildId: interaction.guildId,
              userId: interaction.user.id,
              itemId: selectedId,
            });

            await comp.update({
              embeds: [
                new EmbedBuilder()
                  .setTitle('💰 Eladva')
                  .setColor(0x22c55e)
                  .setDescription([
                    `ID: **${selectedId}**`,
                    `Bevétel: **${formatNumber(result.sellValue)}** kredit`,
                    `Új egyenleg: **${formatNumber(result.balance)}** kredit`,
                  ].join('\n')),
              ],
              components: [],
            });
          } catch (error) {
            console.error(`Raktar eladas hiba (itemId=${selectedId}, userId=${interaction.user.id}):`, error);
            // Ezt a masodik update-et is sajat catch-csel vedjuk: ha ez is elhasal, ne a kulso
            // (idokorlat) ag fusson le - az felreveztetne a felhasznalot egy meg nem is
            // idokapcsolatos hibanal, es elnyomna a fenti console.error-t a sellItem hibajarol.
            await comp.update({
              content: 'Hiba történt az eladás közben. Próbáld meg újra kicsit később.',
              embeds: [],
              components: [],
            }).catch((updateError) => {
              console.error('Raktar hiba-uzenet frissitese sikertelen:', updateError);
            });
          }
        } catch {
          await interaction.editReply({
            content: 'Időkorlát: 60 másodperc után a raktármenü bezárult.',
            components: [],
          }).catch(() => {});
        }
      })();
    } catch (error) {
      await interaction.editReply({ content: 'Hiba történt a raktár megnyitása közben. Próbáld meg újra később.' });
    }
  },
};
