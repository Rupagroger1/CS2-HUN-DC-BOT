const {
  SlashCommandBuilder,
  EmbedBuilder,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { withTimeout } = require('../services/asyncUtils');

const SERVER_INFO_BAN_FETCH_TIMEOUT_MS = Number.parseInt(process.env.SERVER_INFO_BAN_FETCH_TIMEOUT_MS ?? '1500', 10);

function formatDate(timestamp) {
  if (!timestamp) return 'Ismeretlen';
  return `<t:${Math.floor(timestamp / 1000)}:F>`;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function countChannels(guild) {
  let text = 0;
  let voice = 0;
  let category = 0;
  for (const channel of guild.channels.cache.values()) {
    switch (channel.type) {
      case ChannelType.GuildText:
      case ChannelType.GuildAnnouncement:
        text += 1;
        break;
      case ChannelType.GuildVoice:
        voice += 1;
        break;
      case ChannelType.GuildCategory:
        category += 1;
        break;
      default:
        break;
    }
  }
  return { text, voice, category };
}

function formatVerificationLevel(level) {
  switch (level) {
    case 0: return 'Nincs (gyors belepes)';
    case 1: return 'Alacsony - e-mail szukseges';
    case 2: return 'Kozepes';
    case 3: return 'Magas - 10 perc elofeltetel';
    case 4: return 'Nagyon magas - telefonszam szukseges';
    default: return 'Ismeretlen';
  }
}

function formatLocale(locale) {
  const map = {
    hu: 'magyar',
    en: 'angol',
    en_US: 'angol (US)',
    en_GB: 'angol (UK)',
    de: 'nemet',
  };
  return map[locale] ?? locale ?? 'ismeretlen';
}

function formatAfkTimeout(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'nincs';
  const minutes = Math.round(seconds / 60);
  return `${minutes} perc`;
}

async function resolveBanCount(guild) {
  const canReadBans = guild.members.me?.permissions?.has?.(PermissionFlagsBits.BanMembers) ?? false;
  if (!canReadBans) {
    return 'nincs jogosultsag';
  }

  if (guild.bans?.cache?.size > 0) {
    return formatNumber(guild.bans.cache.size);
  }

  const bans = await withTimeout(
    guild.bans.fetch().catch(() => null),
    SERVER_INFO_BAN_FETCH_TIMEOUT_MS,
    `Szerver-info ban fetch (${guild.id})`,
  ).catch(() => null);

  return bans ? formatNumber(bans.size) : 'nem elerheto';
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('szerver-info')
    .setNameLocalization('hu', 'szerver-info')
    .setDescription('Szerver informaciok lekerese.'),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren hasznalhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const { text, voice, category } = countChannels(guild);
    const approxMembers = guild.approximateMemberCount ?? guild.memberCount ?? 0;
    const memberCount = guild.memberCount ?? approxMembers;
    const emojisStatic = guild.emojis.cache.filter((emoji) => !emoji.animated).size;
    const emojisAnimated = guild.emojis.cache.filter((emoji) => emoji.animated).size;
    const afkChannel = guild.afkChannel ?? null;
    const iconUrl = guild.iconURL({ size: 1024 }) ?? null;
    const bannerUrl = guild.bannerURL({ size: 2048 }) ?? null;
    const ownerText = guild.ownerId ? `<@${guild.ownerId}>` : 'ismeretlen';
    const banCount = await resolveBanCount(guild);

    const usefulInfo = [
      `Tulaj: ${ownerText}`,
      `AFK csatorna: ${afkChannel ? afkChannel.toString() : 'nincs'}`,
      `AFK idozites: ${formatAfkTimeout(guild.afkTimeout)}`,
      guild.description ? `Leiras: ${guild.description}` : null,
    ].filter(Boolean).join('\n') || 'Nincs tovabbi adat.';

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`Szerver infok: ${guild.name}`)
      .addFields(
        {
          name: 'Alapadatok',
          value: [
            `Szerver ID: \`${guild.id}\``,
            `Letrehozva: ${formatDate(guild.createdTimestamp)}`,
            `Verifikacio: ${formatVerificationLevel(guild.verificationLevel)}`,
            `Regio / nyelv: ${formatLocale(guild.preferredLocale)}`,
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Kozosseg',
          value: [
            `Osszesen: **${formatNumber(approxMembers)}**`,
            `Tagok: **${formatNumber(memberCount)}**`,
            `Kitiltva: ${banCount}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Csatornak es rangok',
          value: [
            `Szoveg: ${formatNumber(text)}`,
            `Hang: ${formatNumber(voice)}`,
            `Kategoria: ${formatNumber(category)}`,
            `Szerepek: ${formatNumber(guild.roles.cache.size)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Nitro es biztonsag',
          value: [
            `Boost szint: ${guild.premiumTier ?? 'N/A'}`,
            `Boostok szama: ${formatNumber(guild.premiumSubscriptionCount ?? 0)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Reakciok',
          value: [
            `Emojik: ${formatNumber(emojisStatic)} (Animalt: ${formatNumber(emojisAnimated)})`,
            `Sticker: ${formatNumber(guild.stickers.cache.size)}`,
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Hasznos infok',
          value: usefulInfo,
          inline: false,
        },
      )
      .setFooter({
        text: `Informaciot kerte: ${interaction.user.tag}`,
        iconURL: interaction.user.displayAvatarURL({ size: 64 }) ?? undefined,
      })
      .setTimestamp();

    if (iconUrl) embed.setThumbnail(iconUrl);
    if (bannerUrl) embed.setImage(bannerUrl);

    await interaction.editReply({
      embeds: [embed],
      components: [],
    });
  },
};
