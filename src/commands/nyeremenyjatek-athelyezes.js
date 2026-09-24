const {
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');
const { getGiveawayById, getGiveawayByMessage } = require('../giveaways');

function parseMessageLink(raw) {
  const match = String(raw ?? '').match(/discord(?:app)?\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})/i);
  return match ? { guildId: match[1], channelId: match[2], messageId: match[3] } : null;
}

// Futó nyereményjáték áthelyezése új üzenetbe. Akkor kell, ha a nyereményjáték posztját közzétették
// egy hirdetménycsatornából: az ilyen üzenet szerkesztését a Discord erősen korlátozza, ezért a
// résztvevőszám csak nagy késéssel frissül rajta. Az új üzenetet NE tegyétek közzé.
module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('nyeremenyjatek-athelyezes')
    .setDescription('Futó nyereményjáték áthelyezése új üzenetbe (pl. közzétett poszt helyett).'),

  async execute(interaction) {
    const manager = interaction.client?.giveawayManager;
    if (!manager?.repostGiveaway) {
      await interaction.reply({ content: 'A nyereményjáték-kezelő nem érhető el.', flags: MessageFlags.Ephemeral });
      return;
    }

    const idInput = interaction.options.getInteger('azonosito');
    const linkInput = interaction.options.getString('uzenet_link');
    const targetChannel = interaction.options.getChannel('csatorna');
    const deleteOld = interaction.options.getBoolean('regi_torlese') ?? true;
    if (!idInput && !linkInput) {
      await interaction.reply({ content: 'Adj meg nyereményjáték azonosítót vagy üzenet linket.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (targetChannel && !targetChannel.isTextBased?.()) {
      await interaction.reply({ content: 'A célcsatornának szöveges csatornának kell lennie.', flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let giveaway = null;
    if (idInput) {
      giveaway = await getGiveawayById(idInput);
    } else {
      const parsed = parseMessageLink(linkInput);
      if (!parsed) {
        await interaction.editReply({ content: 'Az üzenet link formátuma érvénytelen.' });
        return;
      }
      giveaway = await getGiveawayByMessage(parsed.guildId, parsed.messageId);
    }
    if (!giveaway || (interaction.guildId && giveaway.guild_id && giveaway.guild_id !== interaction.guildId)) {
      await interaction.editReply({ content: 'Nem található ilyen nyereményjáték ezen a szerveren.' });
      return;
    }

    let result;
    try {
      result = await manager.repostGiveaway(giveaway.id, targetChannel ?? null, {
        deleteOld,
        movedBy: interaction.user.id,
      });
    } catch (error) {
      await interaction.editReply({ content: `Nem sikerült áthelyezni: ${error.message}` });
      return;
    }

    const lines = [
      `✅ A nyereményjáték átkerült ide: ${result.link}`,
      `Résztvevők: **${result.entriesCount}** (a jelentkezések megmaradtak).`,
      result.oldDeleted ? 'A régi üzenetet töröltem.' : 'A régi üzenet megmaradt (azon a gomb továbbra is működik).',
      '⚠️ Az új üzenetet **ne tegyétek közzé** (Közzététel), különben a résztvevőszám megint csak késve frissül.',
    ];

    // Ha valami (pl. automatikus közzétevő bot) közben közzétette, szólunk.
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const fresh = await result.channel.messages.fetch({ message: result.message.id, force: true }).catch(() => null);
    if (fresh?.flags?.has?.(MessageFlags.Crossposted)) {
      lines.push('❗ Az új üzenetet már közzétette valami (lehet, hogy egy automatikus közzétevő). Érdemes sima szöveges csatornába áthelyezni.');
    }

    await interaction.editReply({ content: lines.join('\n') });
  },
};
