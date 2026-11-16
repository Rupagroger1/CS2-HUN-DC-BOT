// Privát üzenet annak az új tagnak, akit a bot biztonsági okból ideiglenesen felfüggesztett (2026-11-16, a tulajdonos
// kérése: „komolyabb, szebb, profibb formátum”). Két eset:
//   * 'young': a Discord-fiókja fiatalabb a beállított napoknál (index.js admitNewMember) – a korlátozás a fiók X. napján
//     magától feloldódik;
//   * 'raid': a szerver épp szokatlanul sok belépőt fogad (raidGuard.js) – pár perc múlva magától feloldódik.
// Egy kártyás (embed) üzenet: mi történt és miért, mikor oldódik fel (pontos idő és visszaszámlálás), mi a teendő
// (semmi), és ha tévedés: ticket vagy admin. Gombok: a szerver, és ha van beállítva, a ticketnyitó szoba.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');

const AMBER = 0xf59e0b;

function unix(ms) {
  return Math.floor(ms / 1000);
}

function channelUrl(guildId, channelId) {
  return channelId ? `https://discord.com/channels/${guildId}/${channelId}` : `https://discord.com/channels/${guildId}`;
}

// options: { guild, member, kind: 'young' | 'raid', releaseAt (ms) | null, minAgeDays, ticketChannelId, now }
function buildSecurityHoldMessage({
  guild, member, kind = 'young', releaseAt = null, minAgeDays = 7, ticketChannelId = null, now = Date.now(),
}) {
  const guildName = guild?.name ?? 'CS2 HUN';
  const name = member?.displayName ?? member?.user?.globalName ?? member?.user?.username ?? null;
  const createdAt = member?.user?.createdTimestamp ?? null;
  const ageDays = Number.isFinite(createdAt) ? Math.max(0, Math.floor((now - createdAt) / 86_400_000)) : null;

  const intro = kind === 'raid'
    ? [
      `Üdv a **${guildName}** szerveren${name ? `, **${name}**` : ''}! 👋`,
      '',
      'A szerver épp **szokatlanul sok új belépőt** fogad. A spam- és robotfiókok kiszűrése miatt most minden új tag '
        + '**rövid időre korlátozott hozzáféréssel** lép be – ez nem büntetés, és nem csak téged érint.',
    ]
    : [
      `Üdv a **${guildName}** szerveren${name ? `, **${name}**` : ''}! 👋`,
      '',
      `A Discord-fiókod még ${ageDays === null ? `nem ${minAgeDays} napos` : (ageDays < 1 ? '**egy napos sincs**' : `csak **${ageDays} napos**`)}. A spam- és csalófiókok kiszűrése miatt `
        + `a ${minAgeDays} napnál fiatalabb fiókok **egyelőre korlátozott hozzáféréssel** lépnek be – ez nem büntetés, hanem a közösség védelme.`,
    ];

  const releaseText = Number.isFinite(releaseAt) && releaseAt > now
    ? `**Magától feloldódik:** <t:${unix(releaseAt)}:F> (<t:${unix(releaseAt)}:R>).\nNincs semmi teendőd, a teljes hozzáférést automatikusan megkapod.`
    : 'A korlátozás **magától feloldódik**, nincs semmi teendőd.';

  // Privát üzenetben a #szoba hivatkozás néha „ismeretlen” csatornaként jelenik meg, ezért a gombra mutatunk.
  const help = ticketChannelId
    ? 'Nyiss ticketet a lenti **🎫 Ticket nyitása** gombbal, vagy írj egy adminnak – hamar rendezzük.'
    : 'Nyiss ticketet a szerveren, vagy írj egy adminnak – hamar rendezzük.';

  const embed = new EmbedBuilder()
    .setColor(AMBER)
    .setAuthor({ name: `${guildName} · Biztonsági rendszer`, iconURL: guild?.iconURL?.({ size: 128 }) ?? undefined })
    .setTitle('🛡️ Ideiglenes korlátozás')
    .setDescription(intro.join('\n'))
    .addFields(
      { name: '⏳ Mikor oldódik fel?', value: releaseText, inline: false },
      { name: '❓ Tévedés történt?', value: help, inline: false },
    )
    .setFooter({ text: 'Köszönjük a türelmed! · Ez egy automatikus üzenet' })
    .setTimestamp(now);
  if (guild?.iconURL) {
    const icon = guild.iconURL({ size: 256 });
    if (icon) embed.setThumbnail(icon);
  }

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ugrás a szerverre').setEmoji('🏠').setURL(channelUrl(guild?.id ?? member?.guild?.id, null)),
  );
  if (ticketChannelId) {
    buttons.addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ticket nyitása').setEmoji('🎫').setURL(channelUrl(guild?.id ?? member?.guild?.id, ticketChannelId)),
    );
  }

  return { embeds: [embed], components: [buttons] };
}

module.exports = {
  buildSecurityHoldMessage,
};
