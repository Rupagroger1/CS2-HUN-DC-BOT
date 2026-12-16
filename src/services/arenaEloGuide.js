// Az 1v1 aréna ELO-rendszerének magyarázata a Discordon (a tulajdonos kérése, 2026-12-16: „Tedd ki a Discordra is az
// ELO-magyarázatot”). A weboldal cs2hun.hu/1v1-elo oldalának rövid változata egy Components V2-es kártyán: fejléckép
// (src/assets/arena/elo-guide-banner.jpg, ugyanaz, mint az oldal megosztási képe: website/scripts/render-og.mjs elo),
// mennyit ér egy párbaj, a szabályok, a bónuszok, mikor nem mozdul az ELO, a chat sora, a rangok, két gomb.
//
// A számok nem kézzel írottak: a táblázat az arenaSkill.duelPoints valódi kimenete (két beállt játékos a saját szintjén,
// bónusz nélkül), a rangok az arenaTiers határai. Ha a pontozás vagy a rangok változnak, a kártya szövege is változik.
//
// Kiküldés:
//   - magától, egyszer: a bot indulásakor a #1v1-szerver csatornába (ARENA_STATUS_CHANNEL_ID; másik csatorna:
//     ARENA_ELO_GUIDE_CHANNEL_ID, „off”: nincs). Az üzenet azonosítója az app_state `arena_elo_guide:<szerver>` kulcsában
//     van; ha a kártya tartalma (vagy a kép) később változik, a bot a kint lévő üzenetet szerkeszti, nem küld újat. Ha
//     valaki törli az üzenetet, a bot nem teszi ki újra (a jelző megmarad); kézzel: /admin aréna elo-magyarázat.
//   - kézzel: /admin aréna elo-magyarázat [csatorna] [ping] (src/admin/arenaTools.js): csatorna nélkül csak a kiadója
//     látja (előnézet), csatornával oda megy ki, @everyone csak a ping bepipálásával. Ezt a bot nem frissíti magától.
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
const LEADERBOARD_PATH = '/1v1-toplista';
// A táblázat sorai: a két játékos tudásértékének különbsége.
const TABLE_GAPS = Object.freeze([0, 100, 200, 300, 400]);
// A rangcsoportok első rangjának sorszáma (TIER_LIMITS indexe; Silver a 0-ról indul).
const GROUP_STARTS = Object.freeze([
  ['Silver', null],
  ['Gold Nova', 5],
  ['Master Guardian', 9],
  ['Legendary Eagle', 13],
  ['Supreme', 15],
  ['Global Elite', 16],
]);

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
  return {
    guideUrl: new URL(GUIDE_PATH, pageUrl).toString(),
    leaderboardUrl: arenaServer?.leaderboardUrl || new URL(LEADERBOARD_PATH, pageUrl).toString(),
  };
}

function buildTexts({ guideUrl = new URL(GUIDE_PATH, DEFAULT_PAGE_URL).toString(), now = Date.now() } = {}) {
  const rows = TABLE_GAPS.map((gap) => pointsRow(gap, now));
  const even = rows[0];
  const intro = [
    '## Miért annyi a pont?',
    'Minden pont mögött egy kérdés áll: **mekkora esélyed volt a párbaj előtt?** A váratlan győzelem sokat ér, a várt '
      + 'keveset, és a vereségnél ugyanez fordítva.',
  ].join('\n');
  const table = [
    '### 📊 Mennyit ér egy párbaj',
    '-# Két beállt játékos a saját szintjén, bónusz nélkül: a győztes annyit kap, amennyit a vesztes veszít.',
    `**Egyenlő erő** · esély ${even.chance}% → **±${points(even.favorite)}**`,
    ...rows.slice(1).map((row) => `**${row.gap}** különbség · esély ${row.chance}% → favorit nyer **±${points(row.favorite)}** · `
      + `meglepetés **±${points(row.upset)}**`),
  ].join('\n');
  const rules = [
    '### 🧠 A szabályok',
    '**Két szám.** A rangod a látható ELO-ból jön, de az esélyt és az ellenfeleidet egy rejtett tudásérték adja: nem a '
      + 'rangotok különbsége számít, hanem a tudásotoké.',
    '**Tizedre pontos.** Egy könnyű győzelem is ér valamit (például +0,6). Az ELO egész számként látszik, a tizedek a '
      + 'háttérben gyűlnek.',
    '**Felzárkózás.** Ha az ELO-d a tudásod alatt van (például szezon elején), a győzelem akár +8-cal többet ér, a vereség '
      + 'kevesebbe kerül, amíg a helyedre nem érsz. Ha fölötte vagy, fordítva.',
    '**Új ellenfél.** Amíg kalibrálódik, főleg az ő értéke mozdul: ha legyőzöd, +0,1 és +1 között kapsz, ha kikapsz tőle, '
      + 'legfeljebb 1 pont körül veszítesz.',
    `**Nagy különbség.** ${Math.round(arenaSkill.MISMATCH_SHARE * 100)}% fölötti esélynél a párbaj kis ponttal számít, `
      + 'bónusz nélkül, és a győzelmi sorozatba nem.',
  ].join('\n');
  const bonuses = [
    '### ✨ Bónuszok, a vesztes fizeti',
    `🔪 Késes ölés **+${arenaSkill.KNIFE_BONUS}** · 🎯 Noscope **+${arenaSkill.NOSCOPE_BONUS}** · `
      + `💥 Fejlövés **+${arenaSkill.HEADSHOT_BONUS}** · 🛡️ Tiszta győzelem **+${arenaSkill.FLAWLESS_BONUS}**`,
    '-# A késes ölés a késkörben, a noscope a noscope körben nem jár. Csak egészben: ha a vesztesnek nincs rá elég pontja, '
      + 'kimarad. A chatben látott végösszeg már tartalmazza.',
  ].join('\n');
  const off = [
    '### ⏸️ Amikor nem mozdul',
    '**AFK:** ha a vesztes meg sem mozdult, a párbaj nem számít, senkinek.',
    `**Egyoldalú pár:** ha ugyanaz a két játékos 24 óra (vagy 7 nap) alatt legalább ${arenaSkill.ONE_SIDED_DUELS} párbajt `
      + `játszott, és valamelyikük legalább ${Math.round(arenaSkill.ONE_SIDED_SHARE * 100)}%-ot nyert, a további `
      + 'párbajaik nem érnek pontot.',
    '**0-s padló:** senki nem megy 0 alá.',
  ].join('\n');
  const total = even.favorite + arenaSkill.HEADSHOT_BONUS;
  const chat = [
    '### 💬 Így olvasd a chatet',
    `> Győzelem Ronin ellen · **+${points(total)}** ELO · fejlövés +${arenaSkill.HEADSHOT_BONUS} · esély ${even.chance}% · ELO-d: 1008`,
    `-# +${points(total)} = ${points(even.favorite)} alap + ${arenaSkill.HEADSHOT_BONUS} fejlövés. Az esély a te esélyed volt `
      + 'a párbaj előtt; ha az ellenfeled új, a sor végén ez áll: „ellenfeled még kalibrálódik”.',
  ].join('\n');
  const groups = GROUP_STARTS.map(([name, index]) => `${name} **${index === null ? 0 : TIER_LIMITS[index]}**`).join(' · ');
  const ranks = [
    '### 🏅 Rangok',
    `${groups}`,
    `**Rangvédelem:** a megszerzett rangodból csak akkor esel vissza, ha ${RANK_PROTECTION} pontnál többel a határa alá kerülsz. `
      + 'Új szezonban mindenki 0-ról indul, de a tudásérték megmarad: a felzárkózás gyorsan visszavisz.',
  ].join('\n');
  const small = `-# Részletesen, példákkal: ${guideUrl.replace(/^https?:\/\//, '')} · a saját állásod a játékban: \`!elo\``;
  return { intro, table, rules, bonuses, off, chat, ranks, small, rows };
}

// A kártya (Components V2). ping: @everyone a kártya elején (csak ha a parancs kiadója kéri). existing: a szerkesztett
// üzenet; ha már rajta van ugyanez a kép, megtartjuk (attachments: [{ id }]), különben feltöltjük.
function buildGuide({ arenaServer = null, ping = false, existing = null, now = Date.now() } = {}) {
  const { guideUrl, leaderboardUrl } = urls(arenaServer);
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
    .addTextDisplayComponents(text(texts.rules))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.bonuses))
    .addTextDisplayComponents(text(texts.off))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(texts.chat))
    .addTextDisplayComponents(text(texts.ranks))
    .addTextDisplayComponents(text(texts.small))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Részletesen').setEmoji('📖').setURL(guideUrl),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Toplista').setEmoji('🏆').setURL(leaderboardUrl),
    ));
  const kept = existing?.attachments?.find?.((attachment) => attachment.name === image.name);
  return {
    components: [container],
    files: kept ? [] : [new AttachmentBuilder(image.bytes, { name: image.name, description: 'CS2 HUN | Így működik az ELO' })],
    attachments: kept ? [{ id: kept.id }] : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: ping ? { parse: ['everyone'] } : { parse: [] },
  };
}

// A kártya „változata”: a szöveg és a kép ujjlenyomata. Ha változik, a kint lévő üzenet szerkesztődik.
function guideVersion({ arenaServer = null, now = Date.now() } = {}) {
  const { guideUrl, leaderboardUrl } = urls(arenaServer);
  const { rows, ...texts } = buildTexts({ guideUrl, now });
  return crypto.createHash('sha1').update(JSON.stringify({ texts, leaderboardUrl, banner: banner().hash })).digest('hex').slice(0, 16);
}

// A csatorna: ARENA_ELO_GUIDE_CHANNEL_ID, ha meg van adva („off”: nincs kiküldés), különben az állapotkártyáé.
function guideChannelId(client, env = process.env) {
  const raw = String(env.ARENA_ELO_GUIDE_CHANNEL_ID ?? '').trim();
  if (/^(off|0|false|ki)$/i.test(raw)) return null;
  if (/^\d{5,25}$/.test(raw)) return raw;
  return client?.arenaServer?.statusChannelId ?? null;
}

// Egyszeri kiküldés és frissítés a bot indulásakor. { status: 'posted' | 'updated' | 'unchanged' | 'removed' | 'disabled'
// | 'missing_guild' }; Discord- vagy adatbázishibánál kivételt dob (a következő induláskor újra próbálja).
async function ensureGuide(client, { env = process.env, now = Date.now() } = {}) {
  const channelId = guideChannelId(client, env);
  const guildId = client?.arenaServer?.guildId ?? client?.arenaRatings?.guildId ?? null;
  if (!channelId || !guildId) return { status: 'disabled' };
  const guild = client.guilds?.cache?.get(guildId);
  if (!guild) return { status: 'missing_guild' };
  const channel = guild.channels.cache.get(channelId)
    ?? await Promise.resolve(guild.channels.fetch?.(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error(`az ELO-magyarázat csatornája (${channelId}) nem található vagy nem szöveges.`);

  const stateKey = `${STATE_KEY}:${guildId}`;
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
    await message.edit(buildGuide({ arenaServer: client.arenaServer, existing: message, now }));
    await setJsonState(stateKey, { ...state, version, updatedAt: now });
    return { status: 'updated', messageId: message.id };
  }

  const message = await channel.send(buildGuide({ arenaServer: client.arenaServer, now }));
  try {
    await setJsonState(stateKey, { channelId: channel.id, messageId: message.id, version, postedAt: now });
  } catch (error) {
    // Ha az azonosító nem menthető, ne maradjon kint egy példány, amit a következő indulás újra kiküldene.
    await message.delete().catch(() => {});
    throw error;
  }
  // Ha a csatorna megváltozott, a régi példány ne maradjon ott.
  if (state?.messageId && state.channelId && state.channelId !== channel.id) {
    const oldChannel = guild.channels.cache.get(state.channelId);
    const old = await Promise.resolve(oldChannel?.messages?.fetch?.(state.messageId)).catch(() => null);
    await old?.delete?.().catch(() => {});
  }
  return { status: 'posted', messageId: message.id };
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
};
