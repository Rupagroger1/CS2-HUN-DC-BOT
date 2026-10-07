const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} = require('discord.js');

const AVATAR_COLOR = 0x00e7ff;
const DISPLAY_SIZE = 1024;
const DOWNLOAD_SIZE = 4096;

const KINDS = {
  avatar: 'Profilkép',
  server: 'Szerveren beállított profilkép',
  banner: 'Profilháttér',
};

function displayName(user, member) {
  return member?.displayName ?? user.globalName ?? user.username;
}

// Az egyes formátumok letöltőlinkjei; animált képnél a GIF is megjelenik.
// `source` egy discord.js User/GuildMember, `method` a kép URL-jét adó függvény neve.
function buildFormatButtons(source, method, hash) {
  const isAnimated = typeof hash === 'string' && hash.startsWith('a_');
  const formats = ['png', 'jpg', 'webp', ...(isAnimated ? ['gif'] : [])];
  return formats.map((extension) => new ButtonBuilder()
    .setLabel(extension.toUpperCase())
    .setStyle(ButtonStyle.Link)
    .setURL(source[method]({ size: DOWNLOAD_SIZE, extension, forceStatic: extension !== 'gif' })));
}

async function resolveImage(interaction, targetUser, member, kind) {
  if (kind === 'banner') {
    // A banner nem része a gyorsítótárazott felhasználónak, ezért külön, frissen kérjük le.
    const fresh = await interaction.client.users.fetch(targetUser.id, { force: true }).catch(() => null);
    if (!fresh?.banner) return null;
    return {
      url: fresh.bannerURL({ size: DISPLAY_SIZE, forceStatic: false }),
      buttons: buildFormatButtons(fresh, 'bannerURL', fresh.banner),
      accent: fresh.accentColor ?? null,
    };
  }

  if (kind === 'server') {
    if (!member?.avatar) return null;
    return {
      url: member.displayAvatarURL({ size: DISPLAY_SIZE, forceStatic: false }),
      buttons: buildFormatButtons(member, 'displayAvatarURL', member.avatar),
      accent: null,
    };
  }

  return {
    url: targetUser.displayAvatarURL({ size: DISPLAY_SIZE, forceStatic: false }),
    buttons: buildFormatButtons(targetUser, 'displayAvatarURL', targetUser.avatar),
    accent: null,
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('avatar')
    .setNameLocalization('hu', 'avatár')
    .setDescription('Megmutatja egy felhasználó profilképét, szerver-profilképét vagy hátterét.')
    .addUserOption((option) =>
      option
        .setName('felhasznalo')
        .setNameLocalization('hu', 'felhasználó')
        .setDescription('Kinek a képét nézed meg? Ha üres, a sajátodét.')
        .setRequired(false))
    .addStringOption((option) =>
      option
        .setName('tipus')
        .setNameLocalization('hu', 'típus')
        .setDescription('Melyik képet kéred? (alapból a profilkép)')
        .addChoices(
          { name: 'Profilkép', value: 'avatar' },
          { name: 'Szerveren beállított profilkép', value: 'server' },
          { name: 'Profilháttér (banner)', value: 'banner' },
        )
        .setRequired(false)),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('felhasznalo') ?? interaction.user;
    const kind = interaction.options.getString('tipus') ?? 'avatar';

    if (!targetUser) {
      await interaction.reply({
        content: 'Nem találtam a megadott felhasználót.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Gyors választ nem tudunk garantálni (tag- és banner-lekérés), ezért előbb nyugtázunk.
    await interaction.deferReply();

    // A szerver-specifikus kép a tag adataiban van; ha nincs a szerveren, nincs is ilyen kép.
    let member = interaction.guild
      ? (interaction.options.getMember('felhasznalo')
        ?? (targetUser.id === interaction.user.id ? interaction.member : null))
      : null;
    if (!member && kind === 'server' && interaction.guild) {
      member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    }

    const image = await resolveImage(interaction, targetUser, member, kind);
    if (!image) {
      await interaction.editReply({
        content: kind === 'banner'
          ? `${displayName(targetUser, member)} nem állított be profilhátteret.`
          : `${displayName(targetUser, member)} nem állított be külön profilképet ezen a szerveren.`,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(image.accent ?? AVATAR_COLOR)
      .setAuthor({
        name: displayName(targetUser, member),
        iconURL: targetUser.displayAvatarURL({ size: 128, extension: 'png', forceStatic: true }),
      })
      .setTitle(KINDS[kind])
      .setImage(image.url)
      .setFooter({ text: `Lekérte: ${displayName(interaction.user, interaction.member)}` })
      .setTimestamp();

    const payload = {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(...image.buttons)],
    };
    await interaction.editReply(payload);
  },
};
