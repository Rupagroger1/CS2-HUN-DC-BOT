// Az 1v1 aréna ELO-rendszerének magyarázata a Discordon (a tulajdonos kérése, 2026-12-16: „Tedd ki a Discordra is az
// ELO-magyarázatot”, majd: „legyen rövidebb, és ez után jöjjön csak a CS2 HUN 1V1 ARÉNA rész”). A weboldal
// cs2hun.hu/1v1-elo oldalának rövid változata egy Components V2-es kártyán: fejléckép (src/assets/arena/elo-guide-banner.jpg,
// ugyanaz, mint az oldal megosztási képe: website/scripts/render-og.mjs elo), mennyit ér egy párbaj, a bónuszok, a
// tudnivalók röviden, a Részletesen gomb (az oldalra).
//
// A számok nem kézzel írottak: a táblázat az arenaSkill.duelPoints valódi kimenete (két beállt játékos a saját szintjén,
// bónusz nélkül), a bónuszok és a határok az arenaSkill és az arenaTiers állandói. Ha ezek változnak, a kártya is.
//
// Kiküldés:
//   - magától, egyszer: a bot indulásakor a #1v1-szerver csatornába (ARENA_STATUS_CHANNEL_ID; másik csatorna:
//     ARENA_ELO_GUIDE_CHANNEL_ID, „off”: nincs). Az üzenet azonosítója az app_state `arena_elo_guide:<szerver>` kulcsában
//     van; ha a kártya tartalma (vagy a kép) később változik, a bot újra kiküldi, és a régit törli: nem szerkeszti, hogy
//     ne legyen rajta „(módosítva)” (a tulajdonos, 2026-12-16). Ha valaki törli az üzenetet, a bot nem teszi ki újra (a
//     jelző megmarad); kézzel: /admin aréna elo-magyarázat.
//   - Az állapotkártya („CS2 HUN 1V1 ARÉNA”) mindig a magyarázat alatt van: ha a magyarázat újabb, a kártya újra kimegy
//     (src/services/arenaServer.js, trackedGuideId).
//   - kézzel: /admin aréna elo-magyarázat [csatorna] [ping] (src/admin/arenaTools.js): csatorna nélkül csak a kiadója
//     látja (előnézet), csatornával oda megy ki, @everyone csak a ping bepipálásával. A #1v1-szerver csatornába küldött
//     példány lesz a magától frissülő (a régi lekerül), máshová küldöttet a bot nem frissíti.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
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
const { getJsonState, setJsonState } = require('../database');
const arenaSkill = require('./arenaSkill');
const { TIER_LIMITS, RANK_PROTECTION } = require('./arenaTiers');

const BANNER_PATH = path.join(__dirname, '..', 'assets', 'arena', 'elo-guide-banner.jpg');
const ACCENT_COLOR = 0xf43f52;
const STATE_KEY = 'arena_elo_guide';
const UNKNOWN_MESSAGE = 10008;
const DEFAULT_PAGE_URL = 'https://cs2hun.hu/1v1';
const GUIDE_PATH = '/1v1-elo';
// A kártya elrendezésének (gombok, blokkok) változata: ha nő, a kint lévő kártya újra kimegy (2: csak a Részletesen gomb,
// a tulajdonos, 2026-12-16: „a Toplistát kiveheted … elég csak a Részletesen rész”).
const GUIDE_LAYOUT = 2;
// A táblázat sorai: a két játékos tudásértékének különbsége.
const TABLE_GAPS = Object.freeze([0, 100, 200, 300]);

const text = (content) => new TextDisplayBuilder().setContent(content);
const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large);
const points = (value) => arenaSkill.formatPoints(value);

// A banner neve a tartalma ujjlenyomatával: ha a kép változik, a Discord új csatolmányt kap (nem a régit mutatja).
let bannerCache = null;
function banner() {
  if (!bannerCache) {
    const bytes = fs.readFileSync(BANNER_PATH);
    const hash = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 10);
    bannerCache = { bytes, hash, name: `elo-magyarazat-${hash}.jpg` };
  }
  return bannerCache;
}

// Két beállt (bizonytalanság 52), a saját szintjén álló játékos egy párbaja, bónusz nélkül: { chance, favorite, upset }.
// favorite: a favorit győzelme (ennyit kap, a másik ennyit veszít), upset: a meglepetés (fordítva).
function pointsRow(gap, now = Date.now()) {
  const base = 600;
  const player = (elo) => ({ elo, skill: elo, skillRd: arenaSkill.RD_MIN, skillVol: arenaSkill.VOL_START, skillAt: now, duels: 100 });
  const strong = player(base + gap);
  const weak = player(base);
  const favorite = arenaSkill.duelPoints({ winner: strong, loser: weak, now });
  const upset = arenaSkill.duelPoints({ winner: weak, loser: strong, now });
  return { gap, chance: Math.round(favorite.expected * 100), favorite: favorite.gain, upset: upset.gain };
}

function urls(arenaServer = null) {
  let pageUrl = DEFAULT_PAGE_URL;
  try {
    if (arenaServer?.pageUrl) pageUrl = new URL(arenaServer.pageUrl).toString();
  } catch {
    pageUrl = DEFAULT_PAGE_URL;
  }
  return { guideUrl: new URL(GUIDE_PATH, pageUrl).toString() };
}

function buildTexts({ guideUrl = new URL(GUIDE_PATH, DEFAULT_PAGE_URL).toString(), now = Date.now() } = {}) {
  const rows = TABLE_GAPS.map((gap) => pointsRow(gap, now));
  const even = rows[0];
  const intro = [
    '## Miért annyi a pont?',
    'Párbaj előtt a bot kiszámolja, **mekkora esélyed van nyerni**. A váratlan győzelem sokat ér, a várt keveset; a '
      + 'vereségnél fordítva.',
  ].join('\n');
  const table = [
    '### 📊 Mennyit ér egy párbaj',
    `**Egyenlő erő** (${even.chance}%) → **±${points(even.favorite)}**`,
    ...rows.slice(1).map((row) => `**${row.gap}** különbség (${row.chance}%) → favorit **±${points(row.favorite)}** · `
      + `meglepetés **±${points(row.upset)}**`),
    '-# Zárójelben a favorit esélye. Két beállt játékos, bónusz nélkül.',
  ].join('\n');
  const bonuses = [
    '### ✨ Bónusz, a vesztes fizeti',
    `🔪 Kés **+${arenaSkill.KNIFE_BONUS}** · 🎯 Noscope **+${arenaSkill.NOSCOPE_BONUS}** · `
      + `💥 Fejlövés **+${arenaSkill.HEADSHOT_BONUS}** · 🛡️ Tiszta győzelem **+${arenaSkill.FLAWLESS_BONUS}**`,
  ].join('\n');
  const rules = [
    '### 🧠 Jó tudni',
    '**Rejtett tudás:** az esélyt nem a rangotok, hanem a tudásotok különbsége adja.',
    '**Felzárkózás:** ha az ELO-d a tudásod alatt van, a győzelem akár +8-cal többet ér, amíg a helyedre nem érsz.',
    '**Új ellenfél:** amíg kalibrálódik, főleg az ő értéke mozdul; ha legyőzöd, +0,1 és +1 között kapsz.',
    `**${Math.round(arenaSkill.MISMATCH_SHARE * 100)}% fölött:** kis pont, bónusz és győzelmi sorozat nélkül.`,
    `**Nem számít:** az AFK-párbaj és az egyoldalú pár (24 óra vagy 7 nap alatt ${arenaSkill.ONE_SIDED_DUELS}+ párbaj, `
      + `${Math.round(arenaSkill.ONE_SIDED_SHARE * 100)}%-ban ugyanaz nyer; a pontot érőkből ${arenaSkill.COUNTED_DUELS}+, ill. ${arenaSkill.COUNTED_LONG_DUELS}+ párbajnál ${Math.round(arenaSkill.COUNTED_SHARE * 100)}%). 0 alá senki nem megy.`,
    `**Rangvédelem:** csak akkor esel vissza, ha ${RANK_PROTECTION} pontnál többel a határ alá kerülsz. `
      + `Global Elite: ${TIER_LIMITS.at(-1)}.`,
  ].join('\n');
  const small = `-# A saját állásod a játékban: \`!elo\` · minden részlet, példákkal: ${guideUrl.replace(/^https?:\/\//, '')}`;
  return { intro, table, bonuses, rules, small, rows };
}

// A kártya (Components V2). ping: @everyone a kártya elején (csak ha a parancs kiadója kéri). Mindig új üzenetként megy ki
// (a bot nem szerkeszti), így a kép is mindig feltöltődik.
function buildGuide({ arenaServer = null, ping = false, now = Date.now() } = {}) {
  const { guideUrl } = urls(arenaServer);
  const texts = buildTexts({ guideUrl, now });
  const image = banner();
  const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
  if (ping) container.addTextDisplayComponents(text('@everyone'));
  container
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('CS2 HUN | Így működik az ELO'),
    ))
    .addTextDisplayComponents(text(texts.intro))
    .addTextDisplayComponents(text(texts.table))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.bonuses))
    .addTextDisplayComponents(text(texts.rules))
    .addTextDisplayComponents(text(texts.small))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Részletesen').setEmoji('📖').setURL(guideUrl),
    ));
  return {
    components: [container],
    files: [new AttachmentBuilder(image.bytes, { name: image.name, description: 'CS2 HUN | Így működik az ELO' })],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: ping ? { parse: ['everyone'] } : { parse: [] },
  };
}

// A kártya „változata”: a szöveg, a link, az elrendezés és a kép ujjlenyomata. Ha változik, a kártya újra kimegy.
function guideVersion({ arenaServer = null, now = Date.now() } = {}) {
  const { guideUrl } = urls(arenaServer);
  const { rows, ...texts } = buildTexts({ guideUrl, now });
  return crypto.createHash('sha1').update(JSON.stringify({ texts, guideUrl, layout: GUIDE_LAYOUT, banner: banner().hash }))
    .digest('hex').slice(0, 16);
}

// A csatorna: ARENA_ELO_GUIDE_CHANNEL_ID, ha meg van adva („off”: nincs kiküldés), különben az állapotkártyáé.
function guideChannelId(client, env = process.env) {
  const raw = String(env.ARENA_ELO_GUIDE_CHANNEL_ID ?? '').trim();
  if (/^(off|0|false|ki)$/i.test(raw)) return null;
  if (/^\d{5,25}$/.test(raw)) return raw;
  return client?.arenaServer?.statusChannelId ?? null;
}

const guildIdOf = (client) => client?.arenaServer?.guildId ?? client?.arenaRatings?.guildId ?? null;
const stateKeyOf = (guildId) => `${STATE_KEY}:${guildId}`;

// A követett (magától frissülő) magyarázat üzenetének azonosítója, ha ebben a csatornában van kint; különben null. Az
// állapotkártya (arenaServer.js) ez alapján kerül mindig a magyarázat alá.
async function trackedGuideId(guildId, channelId) {
  if (!guildId || !channelId) return null;
  const state = await getJsonState(stateKeyOf(guildId));
  return state?.messageId && !state.removed && state.channelId === channelId ? state.messageId : null;
}

// Új követett példány: kiküldi, elmenti, a régi követett példányt (ha még kint van) törli.
async function sendTracked({ client, guild, channel, state, ping = false, now = Date.now() }) {
  const message = await channel.send(buildGuide({ arenaServer: client.arenaServer, ping, now }));
  try {
    await setJsonState(stateKeyOf(guild.id), {
      channelId: channel.id,
      messageId: message.id,
      version: guideVersion({ arenaServer: client.arenaServer, now }),
      postedAt: now,
    });
  } catch (error) {
    // Ha az azonosító nem menthető, ne maradjon kint egy példány, amit a következő indulás újra kiküldene.
    await message.delete().catch(() => {});
    throw error;
  }
  if (state?.messageId && state.channelId && state.messageId !== message.id) {
    const oldChannel = guild.channels.cache.get(state.channelId);
    const old = await Promise.resolve(oldChannel?.messages?.fetch?.(state.messageId)).catch(() => null);
    await old?.delete?.().catch(() => {});
  }
  return message;
}

// Egyszeri kiküldés és frissítés a bot indulásakor. { status: 'posted' | 'reposted' | 'unchanged' | 'removed' | 'disabled'
// | 'missing_guild' }; Discord- vagy adatbázishibánál kivételt dob (a következő induláskor újra próbálja).
async function ensureGuide(client, { env = process.env, now = Date.now() } = {}) {
  const channelId = guideChannelId(client, env);
  const guildId = guildIdOf(client);
  if (!channelId || !guildId) return { status: 'disabled' };
  const guild = client.guilds?.cache?.get(guildId);
  if (!guild) return { status: 'missing_guild' };
  const channel = guild.channels.cache.get(channelId)
    ?? await Promise.resolve(guild.channels.fetch?.(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error(`az ELO-magyarázat csatornája (${channelId}) nem található vagy nem szöveges.`);

  const stateKey = stateKeyOf(guildId);
  const state = await getJsonState(stateKey);
  const version = guideVersion({ arenaServer: client.arenaServer, now });
  if (state?.removed) return { status: 'removed' };

  if (state?.messageId && state.channelId === channel.id) {
    let message = null;
    try {
      message = await channel.messages.fetch(state.messageId);
    } catch (error) {
      if (error?.code !== UNKNOWN_MESSAGE) throw error;
    }
    if (!message) {
      // Valaki törölte: nem tesszük ki újra (kézzel: /admin aréna elo-magyarázat).
      await setJsonState(stateKey, { ...state, removed: true, removedSeenAt: now });
      return { status: 'removed' };
    }
    if (state.version === version) return { status: 'unchanged', messageId: message.id };
    // Változott: nem szerkesztjük (a tulajdonos, 2026-12-16: ne legyen rajta „módosítva”), hanem újra kimegy, a régi
    // lekerül; az állapotkártya utána alá kerül.
    const fresh = await sendTracked({ client, guild, channel, state, now });
    return { status: 'reposted', messageId: fresh.id, previousId: message.id };
  }

  // Ha a csatorna megváltozott, a régi példány ne maradjon ott (sendTracked törli).
  const message = await sendTracked({ client, guild, channel, state, now });
  return { status: 'posted', messageId: message.id };
}

// Kézi kiküldés (/admin aréna elo-magyarázat) a követett csatornába: ez lesz a magától frissülő példány (a korábbi
// lekerül, a „törölve” jelző megszűnik), és az állapotkártya alá kerül. { tracked: true, message } vagy { tracked: false },
// ha a csatorna nem a követett (ott a hívó küldi ki, követés nélkül).
async function postTracked(client, channel, { ping = false, env = process.env, now = Date.now() } = {}) {
  const guildId = guildIdOf(client);
  const guild = guildId ? client.guilds?.cache?.get(guildId) : null;
  if (!guild || guideChannelId(client, env) !== channel.id) return { tracked: false };
  const state = await getJsonState(stateKeyOf(guildId));
  const message = await sendTracked({ client, guild, channel, state, ping, now });
  return { tracked: true, message };
}

module.exports = {
  BANNER_PATH,
  STATE_KEY,
  TABLE_GAPS,
  buildGuide,
  buildTexts,
  ensureGuide,
  guideChannelId,
  guideVersion,
  pointsRow,
  postTracked,
  trackedGuideId,
};
