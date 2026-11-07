// „Utolsó hívás” a Community Event vége előtt (a tulajdonos kérése, 2026-11-07): sokaknak megvan a jelentkezéshez kellő
// pont, de nem nyomták meg a gombot, ezért nincsenek bent a sorsolásban. A kiírás nekik szól: V2-es kártya a képpel
// (services/eventLastCallCard.js: kik ők, hány pontjuk van, hány jegy járna), alatta hogy mikor a sorsolás, mi a teendő,
// a nevük, és a nyereményjáték gombja (bárki megnyomhatja: aki jogosult, egy kattintással bekerül).
//
// Kiküldés:
// - A bot induláskor egyszer, előnézetként a config szobába küldi, ping nélkül. Hogy kiment-e, az app_state
//   „event_last_call_preview:<változat>” kulcsa jegyzi meg, így újraindításkor nem megy ki újra. Ha induláskor nem fut
//   event, azt is feljegyzi, így egy későbbi eventnél sem küldi ki magától.
// - /admin teszt event-utolsó-hívás [csatorna] [megjelölés]: előnézet csak a parancs kiadójának, vagy kiküldés a megadott
//   szobába; a megjelöléssel a még nem jelentkezett tagok értesítést is kapnak.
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
const { buildSnapshot, loadDecorations, resolveIdentity } = require('./eventLeaderboard');
const { MAX_ROWS, daysUntil, renderEventLastCallCard } = require('./eventLastCallCard');
const { withTimeout } = require('./asyncUtils');

const CONFIG_CHANNEL_ID = '1112092321673121792';
const VERSION = 'ursus-1';
const PREVIEW_STATE_KEY = `event_last_call_preview:${VERSION}`;
const IMAGE_NAME = 'event-utolso-hivas.png';
const ACCENT_COLOR = 0xf97316;
const RENDER_TIMEOUT_MS = 20_000;
// A szövegben legfeljebb ennyi név (a Discord egy üzenetben 100 tagot jelölhet meg, és a kártya se legyen végtelen).
const MAX_MENTIONS = 50;

const text = (content) => new TextDisplayBuilder().setContent(content);
const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large);
const unix = (ms) => Math.floor(ms / 1000);

function postUrl(giveaway) {
  return giveaway?.message_id
    ? `https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`
    : null;
}

// A cím: „Holnap sorsolás!”, ha a sorsolás (budapesti idő szerint) holnap van, „Ma sorsolás!”, ha ma.
function headline(endTime, now) {
  const days = daysUntil(endTime, now);
  const when = days <= 0 ? 'Ma sorsolás!' : days === 1 ? 'Holnap sorsolás!' : 'Közeleg a sorsolás!';
  return `## ⏰ ${when} Megvan a pontod, de még nem vagy bent?`;
}

// A kártya szövegei. waitingIds: a még nem jelentkezett, de jogosult tagok (a legtöbb ponttal kezdve).
function buildTexts({ giveaway, state, waitingIds, now = Date.now() }) {
  const prize = String(giveaway.prize ?? '').replace(/^★\s*/, '');
  const waiting = waitingIds.length;
  const tiers = [];
  for (let tickets = 1; tickets <= state.maxTickets; tickets += 1) tiers.push(`${tickets * state.minPoints} pont = ${tickets} jegy`);
  const voiceMinutes = Math.round(state.voiceSecondsPerPoint / 60);
  const draw = `⏰ **Sorsolás:** <t:${unix(state.endTime)}:F> (<t:${unix(state.endTime)}:R>). Utána már nem lehet jelentkezni!`;

  if (!waiting) {
    return {
      intro: [
        headline(state.endTime, now),
        `Mindenki bent van a sorsolásban, akinek megvan a **${state.minPoints} pont** a **★ ${prize}** nyereményjátékhoz. 🎉 `
          + `Akinek még hiányzik, az a sorsolásig gyűjthet: 💬 1 üzenet = 1 pont · 🎙️ ${voiceMinutes} perc voice = 1 pont.`,
      ].join('\n'),
      how: [draw, '🎟️ Ha összejött a pontod, nyomd meg lent a **Jelentkezés / állásom** gombot.'].join('\n'),
      names: null,
      small: '-# Az állásod: /event · a teljes toplista: /event-toplista',
    };
  }

  const shown = waitingIds.slice(0, MAX_MENTIONS);
  const rest = waiting - shown.length;
  return {
    intro: [
      headline(state.endTime, now),
      `**${waiting} tagnak** már megvan a jelentkezéshez kellő **${state.minPoints} pont** a **★ ${prize}** nyereményjátékban, `
        + 'de még **nincs bent a sorsolásban**. A pont magától nem visz be: a gombot is meg kell nyomni, különben kimaradsz!',
    ].join('\n'),
    how: [
      '**Így kerülsz be – egy kattintás:**',
      '🎟️ Nyomd meg lent a **Jelentkezés / állásom** gombot, és már bent is vagy.',
      draw,
      `🎯 ${tiers.join(' · ')}: a sorsoláskori pontod számít, úgyhogy jelentkezés után is gyűjts tovább!`,
    ].join('\n'),
    names: [
      `**Még nem jelentkeztek (${waiting}):**`,
      shown.map((userId) => `<@${userId}>`).join(' · ') + (rest > 0 ? ` és még ${rest} tag` : ''),
    ].join('\n'),
    small: '-# Ha már jelentkeztél, nincs több teendőd. Az állásod: /event · a teljes toplista: /event-toplista',
  };
}

// A kiírás üzenete. image: a kártya képe (Buffer) vagy null (ha nem készült el, kép nélkül megy ki).
// ping: a felsorolt tagok értesítést is kapnak (a config szobás előnézetnél soha).
function buildPayload({ giveaway, state, waitingIds, image = null, ping = false, now = Date.now() }) {
  const texts = buildTexts({ giveaway, state, waitingIds, now });
  const prize = String(giveaway.prize ?? '').replace(/^★\s*/, '');
  const description = `Megvan a pontja, de még nincs bent a sorsolásban: ${waitingIds.length} tag – ★ ${prize}`;
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  if (image) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription(description),
    ));
  }
  container
    .addTextDisplayComponents(text(texts.intro))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.how));
  if (texts.names) container.addTextDisplayComponents(text(texts.names));
  container.addTextDisplayComponents(text(texts.small));
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway:join:${giveaway.id}`)
      .setLabel('Jelentkezés / állásom')
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🎟️'),
  );
  const url = postUrl(giveaway);
  if (url) {
    buttons.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Nyereményjáték').setEmoji('🎁').setURL(url));
  }
  container.addActionRowComponents(buttons);
  const mentioned = waitingIds.slice(0, MAX_MENTIONS);
  return {
    components: [container],
    files: image ? [new AttachmentBuilder(image, { name: IMAGE_NAME, description })] : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: ping ? { parse: [], users: mentioned } : { parse: [] },
  };
}

// A futó event friss állásából a kiírás: { payload, giveaway, state, waiting, mentioned, image }, vagy null, ha most
// nem fut (nyitott) aktivitási event.
async function buildLastCall(manager, guild, { ping = false, now = Date.now() } = {}) {
  if (!manager?.activity || !guild) return null;
  const current = await manager.findActiveActivityGiveaway(guild.id);
  if (!current || !manager.activity.isOpen(current.activity, now)) return null;
  const { giveaway, activity: state } = current;
  const snapshot = await buildSnapshot(manager, guild, giveaway, state, null);
  const waitingRows = snapshot.rows.filter((row) => row.status === 'eligible');
  const shown = waitingRows.slice(0, MAX_ROWS);
  const [identities, decorations] = await Promise.all([
    Promise.all(shown.map((row) => resolveIdentity(guild, row.userId))),
    loadDecorations(guild.id, shown.map((row) => row.userId)).catch(() => new Map()),
  ]);
  const rows = shown.map((row, index) => ({ ...row, ...identities[index], decorations: decorations.get(row.userId) ?? null }));
  let image = null;
  try {
    image = await withTimeout(() => renderEventLastCallCard({
      prize: String(giveaway.prize ?? '').replace(/^★\s*/, ''),
      endTime: state.endTime,
      rows,
      waiting: waitingRows.length,
      minPoints: state.minPoints,
      now,
    }), RENDER_TIMEOUT_MS, 'Event utolsó hívás kép');
  } catch (error) {
    console.error(`Event utolsó hívás: a kép nem készült el, kép nélkül megy ki: ${error.message}`);
  }
  const waitingIds = waitingRows.map((row) => row.userId);
  return {
    payload: buildPayload({ giveaway, state, waitingIds, image, ping, now }),
    giveaway,
    state,
    waiting: waitingIds.length,
    mentioned: ping ? Math.min(waitingIds.length, MAX_MENTIONS) : 0,
    image,
  };
}

// Egyszeri előnézet a config szobába, ping nélkül. Ha a szoba nem érhető el, vagy az állapot nem olvasható, nem küld (és
// nem jegyez fel semmit), a következő indításkor újra próbálja. Ha nem fut event, feljegyzi, és többé nem próbálja.
async function postPreviewOnce(client, guildId) {
  const already = await database.getJsonState(PREVIEW_STATE_KEY);
  if (already?.messageId || already?.skipped) return { status: 'already', messageId: already.messageId ?? null };
  const manager = client?.giveawayManager;
  if (!manager?.activity) return { status: 'no_manager' };
  const guild = client.guilds?.cache?.get(guildId) ?? null;
  const channel = guild?.channels?.cache?.get(CONFIG_CHANNEL_ID)
    ?? await guild?.channels?.fetch?.(CONFIG_CHANNEL_ID).catch(() => null)
    ?? null;
  if (!channel?.isTextBased?.()) return { status: 'no_channel' };
  const built = await buildLastCall(manager, guild);
  if (!built) {
    await database.setJsonState(PREVIEW_STATE_KEY, { skipped: 'no_event', at: Date.now(), version: VERSION });
    return { status: 'no_event' };
  }
  const message = await channel.send(built.payload);
  await database.setJsonState(PREVIEW_STATE_KEY, {
    messageId: message.id,
    channelId: channel.id,
    giveawayId: built.giveaway.id,
    waiting: built.waiting,
    at: Date.now(),
    version: VERSION,
  });
  return { status: 'sent', messageId: message.id, waiting: built.waiting };
}

module.exports = {
  CONFIG_CHANNEL_ID,
  PREVIEW_STATE_KEY,
  buildLastCall,
  buildPayload,
  buildTexts,
  postPreviewOnce,
};
