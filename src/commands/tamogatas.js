const {
  SlashCommandBuilder,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ThumbnailBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');

// /támogatás: a közösség támogatásának három módja egy kártyán (a tulajdonos kérése, 2026-11-17: „csak úgy simán is
// támogathatnának az emberek, ha akarnak, úgy, hogy nem kapnak semmit sem cserébe. Pénzzel vagy akár skinekkel.”).
//   1. havi támogatás a Patreonon – köszönetként VIP (a rangot a Patreon adja, lásd src/services/vipWelcome.js);
//   2. egyszeri támogatás, bármekkora összeggel (Revolut.me: bankkártya, Apple Pay, Google Pay, Revolut-fiók nélkül is);
//   3. skin-adomány Steam-cserével a tulajdonos fiókjára.
// A gombok a weboldal rövid linkjeire mutatnak (website/public/_redirects: /patreon, /revolut, /skin-adomany): ha egy
// cél változik, elég ott átírni. A bot nem kezel pénzt és nem lát cseréket; ez csak tájékoztató kártya.

const SITE = 'https://cs2hun.hu';
const LINKS = Object.freeze({
  patreon: `${SITE}/patreon`,
  oneTime: `${SITE}/revolut`,
  skins: `${SITE}/skin-adomany`,
  page: `${SITE}/tamogatas`,
});
// A skin-adományt fogadó Steam-fiók (a cserelink partner-azonosítójából: 76561197960265728 + 312302684).
const STEAM_RECEIVER = Object.freeze({ name: 'Rupa', steamId64: '76561198272568412' });
// A márka pirosa (website/public/styles.css: --red).
const ACCENT_COLOR = 0xf43f52;
// A bot profilképe a weboldalról, ha a Discordról nem érhető el.
const FALLBACK_AVATAR_URL = 'https://cs2hun.hu/img/bot/robot-224.webp';

function linkButton(label, url, emoji) {
  const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label);
  if (emoji) button.setEmoji(emoji);
  return button;
}

function separator(spacing = SeparatorSpacingSize.Small) {
  return new SeparatorBuilder().setSpacing(spacing);
}

// Egy támogatási mód: cím és rövid leírás, jobbra a gomb.
function optionSection(title, body, button) {
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${title}\n${body}`))
    .setButtonAccessory(button);
}

function buildSupportCard(client) {
  const avatarUrl = client?.user?.displayAvatarURL?.({ size: 128 }) ?? FALLBACK_AVATAR_URL;
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);

  container.addSectionComponents(new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('## ❤️ Támogasd a CS2 Hungaryt'),
      new TextDisplayBuilder().setContent(
        'A közösség ingyenes, és az is marad. A CS2 szerver, a bot és a weboldal viszont havonta pénzbe kerül: '
        + 'ha szeretnéd, háromféleképpen segíthetsz.',
      ),
    )
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl).setDescription('CS2 HUN')));
  container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));

  container.addSectionComponents(optionSection(
    '⭐ Havi támogatás · Patreon',
    'Köszönetként **VIP** jár, játékbeli előny nélkül: kiemelés a CS2 szerveren, foglalt hely telt háznál, '
      + 'jelvény a weboldalon és VIP hangszoba.',
    linkButton('Patreon', LINKS.patreon),
  ));
  container.addSeparatorComponents(separator());
  container.addSectionComponents(optionSection(
    '💳 Egyszeri támogatás · bármekkora összeg',
    'Bankkártyával, Apple Pay-jel vagy Google Pay-jel, Revolut-fiók nélkül is. Önkéntes ajándék: nem jár érte semmi cserébe.',
    linkButton('Egyszeri támogatás', LINKS.oneTime),
  ));
  container.addSeparatorComponents(separator());
  container.addSectionComponents(optionSection(
    '🎁 Skin-adomány · Steam-csere',
    `Bármilyen CS2-tárgy a tulajdonos fiókjára (**${STEAM_RECEIVER.name}**, SteamID64: \`${STEAM_RECEIVER.steamId64}\`). `
      + 'A csere egyirányú: semmit nem kérünk és nem küldünk vissza.',
    linkButton('Skin küldése', LINKS.skins),
  ));
  container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    '-# 🔒 Skint és adatot (jelszót, Steam Guard-kódot) soha nem kérünk privát üzenetben. Aki a nevünkben ilyet kér, '
      + 'csaló: jelentsd egy tickettel.',
  ));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    linkButton('Minden részlet a weboldalon', LINKS.page),
  ));
  return container;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tamogatas')
    .setNameLocalization('hu', 'támogatás')
    .setDescription('Így támogathatod a közösséget: havonta a Patreonon (VIP), egyszer, vagy skinnel.'),

  async execute(interaction) {
    // Nyilvános válasz: a kártya másoknak is megmutatható.
    await interaction.reply({
      components: [buildSupportCard(interaction.client)],
      flags: MessageFlags.IsComponentsV2,
    });
  },

  buildSupportCard,
  LINKS,
  STEAM_RECEIVER,
};
