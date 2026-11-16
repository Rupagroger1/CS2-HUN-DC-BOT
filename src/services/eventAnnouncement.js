// Az aktivitási event (Community Event, nyeremény: Ursus Knife | Vanilla) felhívása: rövid V2-es kártya a kés bannerével
// (src/assets/event/community-event-banner.png, 4K, a scripts/render-banner.js ursus presetje készíti), a szabályokkal és
// a /event paranccsal.
//
// Ha éppen fut aktivitási nyereményjáték, a kártya annak a beállításait (pontküszöb, jegyek, meghívás), a sorsolás idejét
// és a posztjára mutató gombot mutatja; ha még nem fut, az alapértékeket, és azt, hogy a kihirdetéstől egy hétig tart.
//
// Kiküldés:
// - A bot induláskor egyszer, előnézetként a config szobába küldi (a tulajdonos kérése, 2026-11-01). Hogy kiment-e,
//   az app_state „event_announcement_preview:<változat>” kulcsa jegyzi meg, így újraindításkor nem megy ki újra. Ha a
//   felhívás változik (kép, szöveg), a VERSION emelésével a javított előnézet is egyszer kimegy.
// - /admin teszt event-felhívás [csatorna]: előnézet csak a parancs kiadójának, vagy kiküldés a megadott szobába (élesben).
const path = require('node:path');
const fs = require('node:fs');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} = require('discord.js');
const database = require('../database');
const { prizeLabel } = require('./eventPrize');
const {
  DEFAULT_INVITE_BONUS_MAX,
  DEFAULT_INVITE_MIN_POINTS,
  DEFAULT_MAX_TICKETS,
  DEFAULT_MIN_ACCOUNT_AGE_MS,
  DEFAULT_VOICE_SECONDS_PER_POINT,
} = require('./activityGiveaway');

const CONFIG_CHANNEL_ID = '1112092321673121792';
const GIVEAWAY_CHANNEL_ID = '1112090826349236314';
const BANNER_PATH = path.join(__dirname, '..', 'assets', 'event', 'community-event-banner.png');
const BANNER_NAME = 'community-event.png';
// Melyik nyereményhez készült a banner (a scripts/render-banner.js ursus presetje).
const BANNER_PRIZE_PATTERN = /ursus knife/i;
const ACCENT_COLOR = 0xf26b1d;
// ursus-2: 4K kép, cím emoji nélkül, rövidebb jelentkezési sor (a tulajdonos kérése, 2026-11-01).
const VERSION = 'ursus-2';
const PREVIEW_STATE_KEY = `event_announcement_preview:${VERSION}`;
const DEFAULT_PRIZE = 'Ursus Knife | Vanilla';
const DEFAULT_MIN_POINTS = 100;
const SPONSOR = 'RØNIN';
const DAY_MS = 24 * 60 * 60 * 1000;

const text = (content) => new TextDisplayBuilder().setContent(content);
const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large);
const unix = (ms) => Math.floor(ms / 1000);

// A felhívás szabályai: a futó event beállításai, vagy (ha még nem fut) az alapértékek.
function rulesOf(current) {
  const state = current?.activity ?? null;
  return {
    prize: String(current?.giveaway?.prize ?? DEFAULT_PRIZE).replace(/^★\s*/, ''),
    minPoints: state?.minPoints ?? DEFAULT_MIN_POINTS,
    maxTickets: state?.maxTickets ?? DEFAULT_MAX_TICKETS,
    voiceMinutes: Math.round((state?.voiceSecondsPerPoint ?? DEFAULT_VOICE_SECONDS_PER_POINT) / 60),
    inviteBonusMax: state?.inviteBonusMax ?? DEFAULT_INVITE_BONUS_MAX,
    inviteMinPoints: state?.inviteMinPoints ?? DEFAULT_INVITE_MIN_POINTS,
    accountDays: Math.round((state?.minAccountAgeMs ?? DEFAULT_MIN_ACCOUNT_AGE_MS) / DAY_MS),
    endTime: state?.endTime && state.endTime < Number.MAX_SAFE_INTEGER ? state.endTime : null,
    channelId: current?.giveaway?.channel_id ?? GIVEAWAY_CHANNEL_ID,
    postUrl: current?.giveaway?.message_id
      ? `https://discord.com/channels/${current.giveaway.guild_id}/${current.giveaway.channel_id}/${current.giveaway.message_id}`
      : null,
  };
}

function buildTexts(rules, { minLength = 8, cooldownSeconds = 20 } = {}) {
  const tiers = [];
  for (let tickets = 2; tickets <= rules.maxTickets; tickets += 1) tiers.push(`${tickets * rules.minPoints} pont = ${tickets} jegy`);
  const intro = [
    `## Community Event: ${prizeLabel(rules.prize)}`,
    `Egy hétig gyűjtsd az aktivitási pontokat, a végén kisorsoljuk a **${prizeLabel(rules.prize)}** nyereményt!`,
  ].join('\n');
  const how = [
    '**Így vehetsz részt**',
    `💬 1 üzenet = 1 pont · 🎙️ ${rules.voiceMinutes} perc voice = 1 pont`,
    `✅ **${rules.minPoints} pontnál** jelentkezhetsz a <#${rules.channelId}> szobában.`,
  ].join('\n');
  const more = [
    '**Több jegy, nagyobb esély**',
    `🎟️ ${tiers.length ? `${tiers.join(' · ')} (ennél több nem jár)` : 'mindenkinek 1 jegy'}`,
    rules.inviteBonusMax > 0
      ? `👥 Minden meghívott barátod, aki aktív is lesz: **+1 jegy** (max. +${rules.inviteBonusMax})`
      : null,
  ].filter(Boolean).join('\n');
  const when = rules.endTime
    ? `⏰ **Sorsolás:** <t:${unix(rules.endTime)}:F> (<t:${unix(rules.endTime)}:R>)`
    : '⏰ Az event a kihirdetésétől számítva **egy hétig** tart.';
  const status = [`📊 **Hol tartasz?** Írd be: **/event**`, when].join('\n');
  const small = [
    `-# Csak a valódi aktivitás számít: az üzenet legalább ${minLength} karakter, és ${cooldownSeconds} mp-enként egy számít; `
      + 'voice-ban ne legyél némítva, egyedül vagy AFK-ban. '
      + `Legalább ${rules.accountDays} napos Discord-fiók kell.`
      + (rules.inviteBonusMax > 0
        ? ` A meghívott akkor számít, ha az event alatt lép be, új tag, legalább ${rules.accountDays} napos a fiókja, és ő is összegyűjt ${rules.inviteMinPoints} pontot.`
        : ''),
    `-# A nyereményt **${SPONSOR}** ajánlotta fel, köszönjük! 🙏`,
  ].join('\n');
  return { intro, how, more, status, small };
}

// A kártya (Components V2) a bannerrel; a gomb csak akkor, ha a nyereményjáték posztja már kint van.
function buildAnnouncement(current = null, options = {}) {
  const rules = rulesOf(current);
  const texts = buildTexts(rules, options);
  // A banner az Ursus Knife eventhez készült: más nyereménynél (pl. Desert Eagle | Printstream) kép nélkül megy ki,
  // hogy ne a régi kés látsszon (2026-11-16).
  const withBanner = BANNER_PRIZE_PATTERN.test(rules.prize);
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  if (withBanner) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_NAME}`).setDescription(`${prizeLabel(rules.prize)} – aktivitási event`),
    ));
  }
  container
    .addTextDisplayComponents(text(texts.intro))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.how))
    .addTextDisplayComponents(text(texts.more))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.status))
    .addTextDisplayComponents(text(texts.small));
  if (rules.postUrl) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ugrás a nyereményjátékhoz').setEmoji('🎁').setURL(rules.postUrl),
    ));
  }
  return {
    components: [container],
    files: withBanner
      ? [new AttachmentBuilder(fs.readFileSync(BANNER_PATH), { name: BANNER_NAME, description: `${prizeLabel(rules.prize)} – aktivitási event` })]
      : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

async function currentEvent(client, guildId) {
  const manager = client?.giveawayManager;
  if (!manager?.findActiveActivityGiveaway || !guildId) return null;
  return manager.findActiveActivityGiveaway(guildId).catch(() => null);
}

function messageRules(client) {
  const rules = client?.giveawayManager?.activity?.rules;
  return rules ? { minLength: rules.minLength, cooldownSeconds: Math.round(rules.cooldownMs / 1000) } : {};
}

// Egyszeri előnézet a config szobába. Ha a szoba nem érhető el, vagy az állapot nem olvasható, nem küld (és nem jegyez fel
// semmit), a következő indításkor újra próbálja.
async function postPreviewOnce(client, guildId) {
  const already = await database.getJsonState(PREVIEW_STATE_KEY);
  if (already?.messageId) return { status: 'already', messageId: already.messageId };
  const guild = client.guilds?.cache?.get(guildId) ?? null;
  const channel = guild?.channels?.cache?.get(CONFIG_CHANNEL_ID)
    ?? await guild?.channels?.fetch?.(CONFIG_CHANNEL_ID).catch(() => null)
    ?? null;
  if (!channel?.isTextBased?.()) return { status: 'no_channel' };
  const payload = buildAnnouncement(await currentEvent(client, guildId), messageRules(client));
  const message = await channel.send(payload);
  await database.setJsonState(PREVIEW_STATE_KEY, { messageId: message.id, channelId: channel.id, at: Date.now(), version: VERSION });
  return { status: 'sent', messageId: message.id };
}

module.exports = {
  CONFIG_CHANNEL_ID,
  PREVIEW_STATE_KEY,
  buildAnnouncement,
  currentEvent,
  messageRules,
  postPreviewOnce,
};
