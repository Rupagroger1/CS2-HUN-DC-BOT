// A decemberi 1v1 aréna verseny nyerteseinek kihirdetése a #1v1-aréna csatornában (a tulajdonos kérése, 2026-12-27:
// „ebbe a szobába ki tudsz küldeni egy üzenetet, hogy gratulálunk a nyerteseknek, és a top 3-at említsd meg valami képpel”).
//
// - A bot indulásakor egyszer megy ki, az állapotkártya csatornájába (arenaServer.statusChannelId). Előbb foglalja le az
//   app_state-ben, és csak sikertelen küldésnél engedi vissza: újraindításkor sosem megy ki kétszer.
// - A végeredmény a verseny végi (2026. december 26. 23:59) állás: a későbbi párbajok nem írhatják át. A profilokat a
//   weboldali címük (slug) jelöli, így név és SteamID nem kerül a nyilvános kódba.
// - Akinek a Steam-fiókja össze van kötve, említést (értesítést) kap; a többiek neve kiírva. @everyone nincs.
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
  escapeMarkdown,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { PRIZES, serverInfo } = require('./arenaLaunchAnnouncement');
const { profileSlug } = require('./arenaProfileSlug');
const { renderContestResult } = require('./arenaContestResultCard');
const { renderableName } = require('./cardText');

const STATE_KEY = 'arena_contest_result_202612';
const IMAGE_NAME = '1v1-arena-gyoztesek.png';
const ACCENT_COLOR = 0xffc94a;
const RESULT = Object.freeze([
  Object.freeze({ place: 1, slug: '1e3c95a880', elo: 1074 }),
  Object.freeze({ place: 2, slug: 'f04119b7ae', elo: 882 }),
  Object.freeze({ place: 3, slug: '6159bc35cf', elo: 807 }),
]);

const text = (content) => new TextDisplayBuilder().setContent(content);

// A nyertesek neve és (ha van) Discord-fiókja a mostani adatbázisból. Ha bármelyik hiányzik, null.
async function resolveWinners(client, guild, result = RESULT) {
  const token = client.arenaWebsite.token;
  const players = await client.arenaRatings.getRankedPlayers();
  const bySlug = new Map(players.map((player) => [profileSlug(token, player.steamId64), player]));
  const winners = [];
  for (const { place, slug, elo } of result) {
    const player = bySlug.get(slug);
    if (!player) return null;
    // Csak azt említjük, aki tényleg a szerveren van (különben nyers azonosító látszana).
    // eslint-disable-next-line no-await-in-loop
    const member = player.discordId ? await guild.members.fetch(String(player.discordId)).catch(() => null) : null;
    winners.push({ place, elo, name: renderableName(player.name) || `${place}. helyezett`, discordId: member?.id ?? null });
  }
  return winners;
}

async function buildResultMessage(winners, { arenaServer = null } = {}) {
  const image = await renderContestResult(winners);
  const lines = winners.map(({ place, elo, name, discordId }) => {
    const { medal, prize } = PRIZES[place - 1];
    const who = discordId ? `<@${discordId}>` : `**${escapeMarkdown(name)}**`;
    return `${medal} ${who} · **${elo} ELO**\n-# ${prize}`;
  });
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription('1v1 Aréna: a verseny győztesei'),
    ))
    .addTextDisplayComponents(text('# 🏆 Gratulálunk a nyerteseknek!'))
    .addTextDisplayComponents(text(lines.join('\n')))
    .addTextDisplayComponents(text('Köszönjük mindenkinek, aki beszállt a versenybe. Az aréna megy tovább, várunk vissza! ⚔️'))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Toplista').setEmoji('🏆').setURL(serverInfo(arenaServer).leaderboardUrl),
    ));
  return {
    components: [container],
    files: [new AttachmentBuilder(image, { name: IMAGE_NAME, description: '1v1 Aréna: a verseny győztesei' })],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: winners.map(({ discordId }) => discordId).filter(Boolean) },
  };
}

// { status: 'idle' | 'already' | 'not-found' | 'done', mentioned? }; küldési hibánál kivételt dob (a következő indulás újra próbálja).
async function announceContestResult(client, { result = RESULT, now = Date.now() } = {}) {
  const guildId = client?.arenaRatings?.guildId;
  const channelId = client?.arenaServer?.statusChannelId;
  const guild = guildId ? client.guilds?.cache?.get(guildId) : null;
  if (!guild || !channelId || !client.arenaWebsite?.token) return { status: 'idle' };
  const key = `${STATE_KEY}:${guildId}`;
  if (await getJsonState(key)) return { status: 'already' };

  const winners = await resolveWinners(client, guild, result);
  if (!winners) {
    console.warn('1v1 verseny: az egyik nyertes profilja nem található, a kihirdetés nem ment ki.');
    return { status: 'not-found' };
  }
  const channel = guild.channels.cache.get(channelId) ?? await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error('az 1v1-csatorna nem található vagy nem szöveges.');
  const payload = await buildResultMessage(winners, { arenaServer: client.arenaServer });

  await setJsonState(key, { at: now, messageId: null });
  let message;
  try {
    message = await channel.send(payload);
  } catch (error) {
    await setJsonState(key, null);
    throw error;
  }
  await setJsonState(key, { at: now, channelId: channel.id, messageId: message.id })
    .catch((error) => console.warn(`1v1 verseny: a kihirdetés azonosítója nem menthető (${error.message}).`));
  const mentioned = winners.filter(({ discordId }) => discordId).length;
  console.log(`1v1 verseny: a nyertesek kihirdetve (említve: ${mentioned}/${winners.length}).`);
  return { status: 'done', mentioned };
}

module.exports = { RESULT, STATE_KEY, announceContestResult, buildResultMessage };
