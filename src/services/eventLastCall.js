// „Utolsó hívás” a Community Event vége előtt (a tulajdonos kérése, 2026-11-07): sokaknak megvan a jelentkezéshez kellő
// pont, de nem nyomták meg a gombot, ezért nincsenek bent a sorsolásban. A kiírás nekik szól: @everyone, alatta V2-es
// kártya a képpel (services/eventLastCallCard.js: kik ők, hány pontjuk van), a címmel és hogy hányan vannak, és a
// nyereményjáték gombjaival (bárki megnyomhatja: aki jogosult, egy kattintással bekerül). A teendő, a sorsolás ideje, a
// jegyek és a nevek listája a tulajdonos kérésére kimaradt (2026-11-07: felesleges).
// A nyeremény felajánlói szándékosan nem jelentkeztek, ők nem szerepelnek benne (EXCLUDED_USERNAMES).
//
// Kiküldés:
// - A bot induláskor egyszer, előnézetként a config szobába küldi, ping nélkül (az @everyone ott csak felirat). Hogy
//   kiment-e, az app_state „event_last_call_preview:<változat>” kulcsa jegyzi meg, így újraindításkor nem megy ki újra.
//   Ha induláskor nem fut event, azt is feljegyzi, így egy későbbi eventnél sem küldi ki magától.
// - /admin teszt event-utolsó-hívás [csatorna] [everyone]: előnézet csak a parancs kiadójának, vagy kiküldés a megadott
//   szobába; az everyone opcióval az @everyone tényleg pingel.
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
} = require('discord.js');
const database = require('../database');
const { buildSnapshot, loadDecorations, resolveIdentity } = require('./eventLeaderboard');
const { MAX_ROWS, daysUntil, renderEventLastCallCard } = require('./eventLastCallCard');
const { withTimeout } = require('./asyncUtils');

const CONFIG_CHANNEL_ID = '1112092321673121792';
// ursus-2: a felajánlók nélkül, @everyone-nal, a teendő, a sorsolás és a névlista nélkül (a tulajdonos kérése, 2026-11-07).
const VERSION = 'ursus-2';
const PREVIEW_STATE_KEY = `event_last_call_preview:${VERSION}`;
const IMAGE_NAME = 'event-utolso-hivas.png';
const ACCENT_COLOR = 0xf97316;
const RENDER_TIMEOUT_MS = 20_000;
const USER_FETCH_TIMEOUT_MS = 5000;
// A nyeremény felajánlói (Discord-felhasználónév): ők szándékosan nem jelentkeztek, a felhívás nem nekik szól.
const EXCLUDED_USERNAMES = new Set(['k0py_', 'ronin_002']);

const text = (content) => new TextDisplayBuilder().setContent(content);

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

// A kártya szövege. waiting: hány tagnak van meg a pontja úgy, hogy még nincs bent (a felajánlók nélkül).
function buildTexts({ giveaway, state, waiting, now = Date.now() }) {
  const prize = String(giveaway.prize ?? '').replace(/^★\s*/, '');
  if (!waiting) {
    const voiceMinutes = Math.round(state.voiceSecondsPerPoint / 60);
    return {
      intro: [
        headline(state.endTime, now),
        `Mindenki bent van a sorsolásban, akinek megvan a **${state.minPoints} pont** a **★ ${prize}** nyereményjátékhoz. 🎉 `
          + `Akinek még hiányzik, az a sorsolásig gyűjthet: 💬 1 üzenet = 1 pont · 🎙️ ${voiceMinutes} perc voice = 1 pont.`,
      ].join('\n'),
    };
  }
  return {
    intro: [
      headline(state.endTime, now),
      `**${waiting} tagnak** már megvan a jelentkezéshez kellő **${state.minPoints} pont** a **★ ${prize}** nyereményjátékban, `
        + 'de még **nincs bent a sorsolásban**. A pont magától nem visz be: a gombot is meg kell nyomni, különben kimaradsz!',
    ].join('\n'),
  };
}

// A kiírás üzenete: legfelül az @everyone, alatta a kártya. image: a kártya képe (Buffer) vagy null (ha nem készült el,
// kép nélkül megy ki). everyone: az @everyone tényleg pingel (a config szobás előnézetnél soha).
function buildPayload({ giveaway, state, waiting, image = null, everyone = false, now = Date.now() }) {
  const texts = buildTexts({ giveaway, state, waiting, now });
  const prize = String(giveaway.prize ?? '').replace(/^★\s*/, '');
  const description = `Megvan a pontja, de még nincs bent a sorsolásban: ${waiting} tag – ★ ${prize}`;
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  if (image) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription(description),
    ));
  }
  container.addTextDisplayComponents(text(texts.intro));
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
  return {
    components: [text('@everyone'), container],
    files: image ? [new AttachmentBuilder(image, { name: IMAGE_NAME, description })] : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: everyone ? ['everyone'] : [] },
  };
}

// A tag Discord-felhasználóneve kisbetűvel (a felajánlók kiszűréséhez), vagy '' ha nem kérhető le.
async function usernameOf(guild, userId) {
  const user = guild.members.cache.get(userId)?.user
    ?? guild.client.users.cache.get(userId)
    ?? await withTimeout(() => guild.client.users.fetch(userId), USER_FETCH_TIMEOUT_MS, `Utolsó hívás user fetch (${userId})`)
      .catch(() => null);
  return String(user?.username ?? '').toLowerCase();
}

// A futó event friss állásából a kiírás: { payload, giveaway, state, waiting, image }, vagy null, ha most nem fut
// (nyitott) aktivitási event.
async function buildLastCall(manager, guild, { everyone = false, now = Date.now() } = {}) {
  if (!manager?.activity || !guild) return null;
  const current = await manager.findActiveActivityGiveaway(guild.id);
  if (!current || !manager.activity.isOpen(current.activity, now)) return null;
  const { giveaway, activity: state } = current;
  const snapshot = await buildSnapshot(manager, guild, giveaway, state, null);
  const eligible = snapshot.rows.filter((row) => row.status === 'eligible');
  const usernames = await Promise.all(eligible.map((row) => usernameOf(guild, row.userId)));
  const waitingRows = eligible.filter((row, index) => !EXCLUDED_USERNAMES.has(usernames[index]));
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
  return {
    payload: buildPayload({ giveaway, state, waiting: waitingRows.length, image, everyone, now }),
    giveaway,
    state,
    waiting: waitingRows.length,
    image,
  };
}

// Egyszeri előnézet a config szobába, ping nélkül (az @everyone ott csak felirat). Ha a szoba nem érhető el, vagy az
// állapot nem olvasható, nem küld (és nem jegyez fel semmit), a következő indításkor újra próbálja. Ha nem fut event,
// feljegyzi, és többé nem próbálja.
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
  EXCLUDED_USERNAMES,
  PREVIEW_STATE_KEY,
  buildLastCall,
  buildPayload,
  buildTexts,
  postPreviewOnce,
};
