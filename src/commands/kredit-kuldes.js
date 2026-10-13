const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} = require('discord.js');
const { transferCredits } = require('../services/economy');

const CREDIT_TRANSFER_COMMAND_TIMEOUT_MS = 45000;
const CONFIRM_TIMEOUT_MS = 30000;
const NOTE_MAX_LENGTH = 100;
// Ennél nagyobb (vagy ezzel egyenlő) összegnél a küldés előtt megerősítést kér a bot, hogy egy
// elgépelt összeg ne menjen el azonnal. Kisebb összegnél nincs plusz kattintás.
const CONFIRM_THRESHOLD = (() => {
  const raw = Number.parseInt(process.env.CREDIT_TRANSFER_CONFIRM_THRESHOLD ?? '10000', 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : 10000;
})();

const SEND_COLOR = 0x16a34a;
const CONFIRM_COLOR = 0xf59e0b;
const CANCEL_COLOR = 0x475569;

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function displayName(user) {
  return user.globalName ?? user.username ?? `Felhasználó ${user.id}`;
}

function normalizeNote(raw) {
  const note = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return note ? note.slice(0, NOTE_MAX_LENGTH) : null;
}

function errorText(error) {
  // transferCredits() már felhasználóbarát, magyar hibaüzenetekkel dob (pl. napi limit
  // elérve, nincs elég kredit) - ezeket mutatjuk, nem egy generikus szöveget.
  return typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : 'Hiba történt a kreditküldés közben. Próbáld meg újra kicsit később.';
}

async function performTransfer(interaction, targetUser, amount, note) {
  const result = await transferCredits(
    interaction.guildId,
    interaction.user.id,
    targetUser.id,
    amount,
  );

  // A küldő egyenlege nem tartozik a csatornára: a nyilvános kártyán csak az átutalás és a
  // címzett napi limitje látszik, az új egyenleg a küldőnek szóló privát üzenetben.
  const publicEmbed = new EmbedBuilder()
    .setColor(SEND_COLOR)
    .setTitle('💸 Kreditküldés')
    .setDescription(`${interaction.user} **${formatNumber(result.amount)}** kreditet küldött ${targetUser} felhasználónak.`)
    .addFields({
      name: 'Címzett mai fogadása',
      value: `${formatNumber(result.receivedToday)} / ${formatNumber(result.dailyLimit)} kredit`,
      inline: true,
    });
  if (note) {
    publicEmbed.addFields({ name: 'Megjegyzés', value: note, inline: false });
  }

  const dmEmbed = new EmbedBuilder()
    .setColor(SEND_COLOR)
    .setTitle('💸 Kreditet kaptál')
    .setDescription(`**${displayName(interaction.user)}** küldött neked **${formatNumber(result.amount)}** kreditet a(z) **${interaction.guild?.name ?? 'szerveren'}**.`)
    .addFields(
      { name: 'Új egyenleged', value: `**${formatNumber(result.toBalance)}** kredit`, inline: true },
      { name: 'Mai fogadott kredit', value: `${formatNumber(result.receivedToday)} / ${formatNumber(result.dailyLimit)}`, inline: true },
    );
  if (note) {
    dmEmbed.addFields({ name: 'Megjegyzés', value: note, inline: false });
  }
  await targetUser.send({ embeds: [dmEmbed] }).catch(() => {});

  return { result, publicEmbed };
}

module.exports = {
  timeoutMs: CREDIT_TRANSFER_COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: true,
  busyMessage: 'A kreditküldésed még fut. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('kredit-kuldes')
    .setNameLocalization('hu', 'kredit-küldés')
    .setDescription('Kredit küldése egy másik felhasználónak, napi fogadási limittel.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Kinek szeretnél kreditet küldeni?')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('osszeg')
      .setNameLocalization('hu', 'összeg')
      .setDescription('Az összeg kreditben (pozitív egész).')
      .setRequired(true)
      .setMinValue(1))
    .addStringOption((option) => option
      .setName('megjegyzes')
      .setNameLocalization('hu', 'megjegyzés')
      .setDescription('Rövid üzenet a címzettnek (nem kötelező).')
      .setMaxLength(NOTE_MAX_LENGTH)
      .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser('tag', true);
    const amount = interaction.options.getInteger('osszeg', true);
    const note = normalizeNote(interaction.options.getString('megjegyzes'));

    if (targetUser.id === interaction.user.id) {
      await interaction.reply({
        content: 'Saját magadnak nem küldhetsz kreditet.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (targetUser.bot) {
      await interaction.reply({
        content: 'Botoknak nem küldhetsz kreditet.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const needsConfirm = amount >= CONFIRM_THRESHOLD;
    await interaction.deferReply(needsConfirm ? { flags: MessageFlags.Ephemeral } : {});

    const member = interaction.options.getMember('tag')
      ?? interaction.guild.members.cache.get(targetUser.id)
      ?? await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!member) {
      await interaction.editReply({
        content: 'A megadott felhasználó nincs a szerveren.',
      });
      return;
    }

    const allowedMentions = { users: [targetUser.id] };

    if (!needsConfirm) {
      try {
        const { publicEmbed } = await performTransfer(interaction, targetUser, amount, note);
        await interaction.editReply({ content: `${targetUser}`, embeds: [publicEmbed], allowedMentions });
      } catch (error) {
        await interaction.editReply({ content: errorText(error) });
      }
      return;
    }

    const confirmEmbed = new EmbedBuilder()
      .setColor(CONFIRM_COLOR)
      .setTitle('⚠️ Biztosan elküldöd?')
      .setDescription(`**${formatNumber(amount)}** kredit megy ${targetUser} felhasználónak. Ez nem vonható vissza.`);
    if (note) {
      confirmEmbed.addFields({ name: 'Megjegyzés', value: note, inline: false });
    }

    const reply = await interaction.editReply({
      embeds: [confirmEmbed],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('kredit-kuldes:confirm').setLabel('Küldés').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('kredit-kuldes:cancel').setLabel('Mégsem').setStyle(ButtonStyle.Secondary),
      )],
    });

    // A megerősítésre várást levájuk a parancs idejéről (különben "lassú parancsnak" számítana).
    const collector = reply.createMessageComponentCollector({
      filter: (component) => component.user.id === interaction.user.id,
      max: 1,
      time: CONFIRM_TIMEOUT_MS,
    });

    // A `max: 1` csak akkor véd, ha a két kattintás külön érkezik: ha a bot épp foglalt volt, és a két
    // gombnyomás egyszerre ér be, mindkettő átjutna. Ez a jelző minden várakozás előtt lezárja a kört.
    let handled = false;
    collector.on('collect', async (component) => {
      if (handled) {
        await component.deferUpdate().catch(() => {});
        return;
      }
      handled = true;
      await component.deferUpdate().catch(() => {});

      if (component.customId !== 'kredit-kuldes:confirm') {
        await interaction.editReply({
          embeds: [new EmbedBuilder().setColor(CANCEL_COLOR).setTitle('Kreditküldés megszakítva')],
          components: [],
        }).catch(() => {});
        return;
      }

      try {
        const { result, publicEmbed } = await performTransfer(interaction, targetUser, amount, note);
        await interaction.editReply({
          embeds: [new EmbedBuilder()
            .setColor(SEND_COLOR)
            .setTitle('✅ Elküldve')
            .setDescription(`**${formatNumber(result.amount)}** kredit megérkezett ${targetUser} felhasználónak.\nÚj egyenleged: **${formatNumber(result.fromBalance)}** kredit.`)],
          components: [],
        });
        await interaction.followUp({ content: `${targetUser}`, embeds: [publicEmbed], allowedMentions }).catch((error) => {
          console.error(`Kreditküldés nyilvános üzenete sikertelen: ${error.message}`);
        });
      } catch (error) {
        await interaction.editReply({ content: errorText(error), embeds: [], components: [] }).catch(() => {});
      }
    });

    collector.on('end', async (collected) => {
      if (collected.size === 0) {
        await interaction.editReply({
          content: 'A megerősítés lejárt, a kredit nem lett elküldve.',
          embeds: [],
          components: [],
        }).catch(() => {});
      }
    });
  },
};
