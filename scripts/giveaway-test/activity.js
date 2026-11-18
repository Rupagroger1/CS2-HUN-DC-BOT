// Aktivitási nyereményjáték próbája: a valódi /nyereményjáték parancs, a valódi nyereményjáték-kezelő és SQL egy kamu
// Discord-szerveren, memóriás adatbázissal és virtuális órával (a gazdasági próbák kerete, scripts/economy-test/).
// Futtatás a tároló gyökeréből: `node scripts/giveaway-test/activity.js`
//
// A forgatókönyv: szombat 18:00-kor indul egy egyhetes nyereményjáték 100 pontos küszöbbel. Pont: 1 érvényes üzenet = 1,
// 3 perc voice = 1. A gomb csak a teljesítőket veszi fel, a többieknek az állásukat mutatja; a sorsolás jegyek szerint
// súlyozott (200 pont = 2 jegy, 300 = 3, több nem; minden aktív, új meghívott +1 jegy, legfeljebb +2), a kilépett tag
// kimarad. Közben a /event (saját állás), a /event-toplista (a pontgyűjtők rangsora), az event felhívása (config szoba,
// /admin teszt event-felhívás) és az utolsó hívás (megvan a pontja, de még nincs bent; config szoba, /admin teszt
// event-utolsó-hívás, a nyeremény felajánlói nélkül, ping nélkül) is.
const path = require('path');
const { Collection, MessageFlags, SnowflakeUtil } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');
const { DiscordLikeError, FakeInteraction, FakeMessage, nextId } = require('../economy-test/fakes.js');
const { toJson, validatePayload } = require('../lfg-test/validate.js');

// A gazdasági próbák kamu üzenete szerkesztéskor elfelejti a Components V2 jelzőt; a Discord megtartja (az admin kártyák
// V2-esek, és a válaszkezelő szerkesztéskor nem küldi újra a jelzőt). Ugyanígy működik a csapatkereső-próba kamu üzenete is.
FakeMessage.prototype.apply = function apply(payload, { initial = false } = {}) {
  const body = typeof payload === 'string' ? { content: payload } : (payload ?? {});
  const bits = Number(body.flags?.bitfield ?? body.flags ?? 0);
  if (initial) this.v2 = (bits & MessageFlags.IsComponentsV2) !== 0;
  if (initial || 'content' in body) this.content = body.content ?? '';
  if (initial || 'embeds' in body) this.embedJson = toJson(body.embeds ?? []);
  if (initial || 'components' in body) this.components = toJson(body.components ?? []);
  if (initial || Array.isArray(body.attachments)) this.attachments = new Collection();
  for (const file of body.files ?? []) {
    const id = nextId();
    this.attachments.set(id, { id, name: file?.name ?? file?.data?.name ?? 'fajl', description: file?.description ?? null });
  }
  this.loading = false;
  const merged = {
    content: this.content || undefined,
    embeds: this.embedJson,
    components: this.components,
    files: [...this.attachments.values()],
    flags: (this.ephemeral ? MessageFlags.Ephemeral : 0) | (this.v2 ? MessageFlags.IsComponentsV2 : 0),
  };
  const result = validatePayload(merged, `üzenet #${this.id}`);
  if (!result.ok) for (const problem of result.problems) this.world.problem(problem);
  this.history.push({ at: Date.now(), text: this.text() });
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GIVEAWAY_CHANNEL_ID = '1112090826349236314';
const LOG_CHANNEL_ID = '1112156294053376081';
const HOST_ROLE_ID = '1119268525236817942';
const CONFIG_CHANNEL_ID = '1112092321673121792';

// A Components V2 kártyák szövege (a kamu üzenet text() csak a tartalmat és az embedeket olvassa).
function cardText(message) {
  if (!message) return '';
  const parts = [message.text()];
  const walk = (node) => {
    if (!node) return;
    if (typeof node.content === 'string') parts.push(node.content);
    for (const child of node.components ?? []) walk(child);
    if (node.accessory) walk(node.accessory);
  };
  for (const row of message.components ?? []) walk(row);
  return parts.join('\n');
}

(async () => {
  // 2026. október 31., szombat 18:00 budapesti idő (téli időszámítás: UTC+1).
  const env = await boot({ seed: 77, start: Date.UTC(2026, 9, 31, 17, 0, 0) });
  const { world } = env;
  const { check, section, finish, expectConsole } = createRunner(env);
  const raw = () => env.db.raw;

  // --- A kamu világ bővítése a nyereményjátékhoz ---
  const { guild, client } = world;
  guild.client = client;
  client.guilds = {
    cache: new Collection([[guild.id, guild]]),
    fetch: async (id) => (id === guild.id ? guild : null),
  };
  client.rest = {
    // A kezelő a posztot közvetlen REST-hívással szerkeszti (Routes.channelMessage).
    patch: async (route, { body }) => {
      await world.apiCall('edit', { route });
      const [, channelId, messageId] = String(route).match(/channels\/(\d+)\/messages\/(\d+)/) ?? [];
      const message = guild.channels.cache.get(channelId)?.messages.cache.get(messageId);
      if (!message) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      message.apply(body);
      return {};
    },
  };
  // Csatorna a szerver valódi azonosítójával (a kód ezekre hivatkozik).
  function channelWithId(name, id) {
    const channel = world.addChannel(name);
    guild.channels.cache.delete(channel.id);
    client.channels.cache.delete(channel.id);
    channel.id = id;
    guild.channels.cache.set(id, channel);
    client.channels.cache.set(id, channel);
    return channel;
  }
  const giveawayChannel = channelWithId('nyeremenyjatekok', GIVEAWAY_CHANNEL_ID);
  const logChannel = channelWithId('log', LOG_CHANNEL_ID);
  for (const channel of [giveawayChannel, world.channel]) {
    channel.permissionsFor = () => ({ has: () => true });
  }
  Object.defineProperty(FakeMessage.prototype, 'url', {
    configurable: true,
    get() { return `https://discord.com/channels/${this.guildId}/${this.channelId}/${this.id}`; },
  });
  guild.members.me = { id: client.user.id, user: client.user };
  // A teljes taglista (guild.members.fetch() azonosító nélkül), amivel a /event és a /event-toplista a kilépetteket szűri.
  const fetchMember = guild.members.fetch;
  guild.members.fetch = async (arg) => (arg === undefined ? guild.members.cache : fetchMember(arg));
  // A kamu parancsopciókból a csatolmány hiányzik (a /nyereményjáték opcionális képe).
  const optionsProto = Object.getPrototypeOf(new FakeInteraction(world, { kind: 'command', user: client.user, channel: world.channel }).options);
  optionsProto.getAttachment = function getAttachment(name) { return this.values[name] ?? null; };
  optionsProto.getChannel = function getChannel(name) { return this.values[name] ?? null; };

  // A próbában nincs hálózat: a nyeremény Steam-adatainak keresése (eventPrize.lookupPrizeInfo) azonnal hibát kap, így a
  // plakát és a nyertes-kártya a hálózat nélküli úton készül (ismert nyereménynél a repóban tárolt képpel).
  const steamRequests = [];
  global.fetch = async (url) => { steamRequests.push(String(url)); throw new Error('a próbában nincs hálózat'); };
  // A nyereményjáték plakátja és nyertes-kártyája: a folyamat-próbákban gyors helyettesítő (a valódi rajzolás alatt a
  // virtuális óra továbbfutna), a megkapott adatokat megjegyzi; a valódi rajzolót az AG16 próbálja ki.
  const giveawayCardModule = require(src('services/giveawayCard.js'));
  const posterCalls = [];
  const winnerCardCalls = [];
  env.stubModule('services/giveawayCard.js', {
    ...giveawayCardModule,
    async renderGiveawayPoster(data) { posterCalls.push(data); return Buffer.from('kamu-plakat'); },
    async renderGiveawayWinners(data) { winnerCardCalls.push(data); return Buffer.from('kamu-nyertes'); },
  });
  const GiveawayManager = require(src('giveawayManager.js'));
  const giveawayTools = require(src('admin/giveawayTools.js'));
  const ui = require(src('admin/ui.js'));
  const { wrapCommandInteraction } = require(src('services/interactionReplies.js'));
  const { ActivityGiveaways } = require(src('services/activityGiveaway.js'));
  const { isQuietTime } = require(src('services/eventJoinReminder.js'));
  // Az utolsó hívás kártyarajzolója: a valódi fut, a próba megjegyzi az adatait (előbb kell, mint a previewTools, mert az
  // tölti be az eventLastCall-t). CARD_PREVIEW_DIR=<mappa>: a képe oda is kimentődik.
  const lastCallCardModule = require(src('services/eventLastCallCard.js'));
  const lastCallCalls = [];
  env.stubModule('services/eventLastCallCard.js', {
    ...lastCallCardModule,
    async renderEventLastCallCard(cardData) {
      const buffer = await lastCallCardModule.renderEventLastCallCard(cardData);
      lastCallCalls.push({ data: cardData, buffer });
      if (process.env.CARD_PREVIEW_DIR) {
        require('fs').writeFileSync(path.join(process.env.CARD_PREVIEW_DIR, `event-utolso-hivas-${lastCallCalls.length}.png`), buffer);
      }
      return buffer;
    },
  });
  const eventAnnouncement = require(src('services/eventAnnouncement.js'));
  const eventLastCall = require(src('services/eventLastCall.js'));
  const eventLeaderboard = require(src('services/eventLeaderboard.js'));
  const previewTools = require(src('admin/previewTools.js'));
  const giveaways = require(src('giveaways.js'));
  const command = env.load('nyeremenyjatek');
  // A /event kártyarajzolója: a próba a valódit futtatja, de megjegyzi, milyen adatokkal (a kép tartalma így ellenőrizhető).
  // CARD_PREVIEW_DIR=<mappa>: a kártyák képe oda is kimentődik (átnézéshez).
  const eventCardModule = require(src('services/eventCard.js'));
  const cardCalls = [];
  env.stubModule('services/eventCard.js', {
    ...eventCardModule,
    async renderEventCard(cardData) {
      const buffer = await eventCardModule.renderEventCard(cardData);
      cardCalls.push({ data: cardData, buffer });
      if (process.env.CARD_PREVIEW_DIR) {
        require('fs').writeFileSync(path.join(process.env.CARD_PREVIEW_DIR, `event-card-${cardCalls.length}-${cardData.status}.png`), buffer);
      }
      return buffer;
    },
  });
  const eventCommand = env.load('event');
  // A /event-toplista kártyarajzolója ugyanígy; failNextList: a következő rajzolás hibát dob (az embed-tartalék próbája).
  const listCardModule = require(src('services/eventLeaderboardCard.js'));
  const listCalls = [];
  let failNextList = false;
  env.stubModule('services/eventLeaderboardCard.js', {
    ...listCardModule,
    async renderEventLeaderboardCard(listData) {
      if (failNextList) {
        failNextList = false;
        throw new Error('szimulált rajzolási hiba');
      }
      const buffer = await listCardModule.renderEventLeaderboardCard(listData);
      listCalls.push({ data: listData, buffer });
      if (process.env.CARD_PREVIEW_DIR) {
        require('fs').writeFileSync(path.join(process.env.CARD_PREVIEW_DIR, `event-toplista-${listCalls.length}-oldal${listData.page}.png`), buffer);
      }
      return buffer;
    },
  });
  // 2026-11-18 óta nincs önálló /event-toplista: a /toplista „Event” kategóriája (és az /event Toplista gombja).
  const toplistaCommand = env.load('toplista');
  const toplistCommand = {
    ...toplistaCommand,
    data: { name: 'toplista', toJSON: () => toplistaCommand.data.toJSON() },
  };
  const pngSize = (buffer) => [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];

  let manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
  client.giveawayManager = manager;
  await manager.init();

  let userCounter = 0;
  async function member(name, { voiceSeconds = 0, ageDays = 400 } = {}) {
    userCounter += 1;
    const user = world.addUser(`${name}${userCounter}`);
    user.createdTimestamp = Date.now() - ageDays * DAY;
    await raw().run(
      'INSERT INTO user_stats (guild_id, user_id, voice_seconds) VALUES (?, ?, ?)',
      guild.id, user.id, voiceSeconds,
    );
    return user;
  }
  async function addVoice(user, seconds) {
    await raw().run('UPDATE user_stats SET voice_seconds = voice_seconds + ? WHERE guild_id = ? AND user_id = ?', seconds, guild.id, user.id);
  }
  // Egy üzenet a szerveren (a spamszűrőn már átjutott üzenet, ahogy az index.js továbbítja).
  function say(user, content, { type = 0, everyone = false } = {}) {
    return manager.activity.noteMessage({
      guild, guildId: guild.id, author: user, content, type, mentions: { everyone },
    });
  }
  // n érvényes üzenet 25 másodpercenként (a 20 mp-es várakozás felett).
  async function chat(user, n, prefix = 'üzenet') {
    let counted = 0;
    for (let i = 0; i < n; i += 1) {
      if (say(user, `${prefix} szám ${i} – jó volt a meccs`)) counted += 1;
      await env.advance(25_000); // eslint-disable-line no-await-in-loop
    }
    return counted;
  }
  async function click(user, message) {
    const interaction = world.click(user, message, 'giveaway:join');
    // Élesben az index.js adja át a gombot a kezelőnek.
    await manager.handleButton(interaction);
    await env.advance(500);
    return interaction;
  }
  const replyOf = (interaction) => interaction.replyMessage?.text() ?? '';
  // SHOW_TEXTS=1: a fontosabb üzenetek szövege is kiíródik (átnézéshez).
  const show = (title, text) => { if (process.env.SHOW_TEXTS) env.print(`\n[${title}]\n${text}`); };
  async function adminCall(key, user, options, handlers = giveawayTools.handlers) {
    const interaction = new FakeInteraction(world, { kind: 'command', user, channel: world.channel, commandName: 'admin', options });
    world.watchFirstResponse(interaction);
    const wrapped = wrapCommandInteraction(interaction, { data: { name: 'admin' } });
    await handlers[key](wrapped, ui.createResponder(wrapped));
    await env.advance(500);
    return interaction;
  }
  async function runEvent(user, options = {}) {
    const interaction = world.command(eventCommand, user, options);
    await env.advance(1500);
    await interaction.done;
    return interaction;
  }
  async function runToplist(user, options = {}) {
    const interaction = world.command(toplistCommand, user, { kategoria: 'event', ...options });
    await env.advance(1500);
    await interaction.done;
    return interaction;
  }
  // A kártyák avatarja ne a hálózatról jöjjön (a próba offline): a kamu tagoknak nincs avatar-címe.
  Object.getPrototypeOf(client.user).displayAvatarURL = () => '';
  // Meghívott tag: a fiókja a megadott korú (a Discord-azonosítóból számít), a meghívó linkjén lépett be (invite_members,
  // ahogy az inviteTracker írja), és a belépését a member_lifecycle is jegyzi.
  async function invitee(name, inviter, { ageDays = 400, joinedAt = Date.now(), firstJoinedAt = joinedAt } = {}) {
    const id = String(SnowflakeUtil.generate({ timestamp: Date.now() - ageDays * DAY }));
    const user = new (client.user.constructor)(world, { id, username: name });
    client.users.cache.set(id, user);
    const MemberClass = guild.members.cache.first().constructor;
    guild.members.cache.set(id, new MemberClass(world, user));
    await raw().run('INSERT INTO user_stats (guild_id, user_id, voice_seconds) VALUES (?, ?, 0)', guild.id, id);
    await raw().run('INSERT INTO invite_members (guild_id, member_id, inviter_id, joined_at) VALUES (?, ?, ?, ?)', guild.id, id, inviter.id, joinedAt);
    await raw().run(
      'INSERT INTO member_lifecycle (guild_id, user_id, join_count, leave_count, first_joined_at, last_joined_at) VALUES (?, ?, 1, 0, ?, ?)',
      guild.id, id, firstJoinedAt, joinedAt,
    );
    return user;
  }
  // Egy kezelő leállítása (mint egy újraindításkor a régi folyamaté): az időzítői már nem futnak.
  function shutdown(old) {
    old.stopPoller();
    old.activity.stop();
    old.joinReminder?.stop();
    for (const timer of old.finishTimers.values()) clearTimeout(timer);
    for (const entry of old.refreshTimers.values()) clearTimeout(entry.timer);
    old.finishTimers.clear();
    old.refreshTimers.clear();
  }
  const entriesOf = async (id) => (await giveaways.listEntries(id)).map((entry) => String(entry.userId));

  const host = await member('Ronin');
  guild.members.cache.get(host.id).roles.cache.set(HOST_ROLE_ID, { id: HOST_ROLE_ID });
  // Már a kihirdetés előtt is sokat voice-ozott: a régi ideje nem számít.
  const veteran = await member('Veteran', { voiceSeconds: 200_000 });
  const chatter = await member('Iro');
  const voicer = await member('Voiceos', { voiceSeconds: 50_000 });
  const mixed = await member('Vegyes');
  const lurker = await member('Lurker');
  const young = await member('Friss', { ageDays: 5 });
  const almostOld = await member('Majdnem', { ageDays: 25 });
  const grinder = await member('Porgeto');
  const leaver = await member('Kilepo');
  const late = await member('Kesei');

  let giveaway = null;
  let post = null;

  await section('AG1 indítás: /nyereményjáték 100 pontos küszöbbel, 1 hét', async () => {
    const started = world.command(command, host, { nyeremeny: 'Ursus Knife | Vanilla', idotartam: '1 hét', pontkuszob: 100 });
    await env.advance(2000);
    await started.done;
    const text = cardText(started.replyMessage);
    check('a válasz privát', started.replyMessage?.ephemeral === true);
    check('a válaszban szerepel a feltétel', /100 aktivitási pont/.test(text) && /legfeljebb 3 jegy/.test(text), text);
    // A poszt címe a nyeremény (2026-11-16 óta), a fejléc jelzi a fajtáját; a jelentkezés gombjáról ismerhető fel.
    post = giveawayChannel.messages.cache.find((message) => message.buttons().some((button) => button.customId?.startsWith('giveaway:join:'))
      && /AKTIVITÁSI NYEREMÉNYJÁTÉK/.test(message.embedJson[0]?.author?.name ?? '')) ?? null;
    check('a poszt kint van a nyereményjáték-szobában', Boolean(post));
    const rule = post?.field('Feltétel') ?? '';
    check('a poszton a feltétel: 100 pont, 1 üzenet = 1, 3 perc voice = 1, jegyek, 30 napos fiók',
      /100 aktivitási pont/.test(rule) && /1 üzenet = 1 pont · 3 perc voice = 1 pont/.test(rule)
      && /200 pont = 2 jegy · 300 pont = 3 jegy/.test(rule) && /30 napos/.test(rule), rule);
    check('a poszton a meghívás szabálya, a /event és a /toplista (a megszűnt /event-toplista helyett)', /Meghívott barát, aki aktív lesz \(min\. 20 pont\): \+1 jegy \(max\. \+2\)/.test(rule)
      && /\/event\*\*/.test(rule) && /\/toplista\*\* → Event/.test(rule) && !/event-toplista/.test(rule), rule);
    check('a gomb felirata: Jelentkezés / állásom', post?.buttons()[0]?.label === 'Jelentkezés / állásom', JSON.stringify(post?.buttons()));
    const all = await giveaways.listRecentGiveaways(guild.id);
    giveaway = await giveaways.getGiveawayById(all[0].id);
    check('a lejárat 7 nap múlva (november 7., 18:00)', Math.abs(Number(giveaway.end_time) - Date.UTC(2026, 10, 7, 17, 0, 0)) < 5000,
      new Date(Number(giveaway.end_time)).toISOString());
    const stored = await env.database.getJsonState(`giveaway_activity:${giveaway.id}`);
    const base = await env.database.getJsonState(`giveaway_activity_base:${giveaway.id}`);
    check('az állapot és a kiindulópont elmentve', stored?.minPoints === 100 && base?.voice?.[veteran.id] === 200_000, JSON.stringify({ stored, base }));
    const log = logChannel.messages.cache.find((message) => message.title() === 'Nyereményjáték indítva');
    check('a #log-ba is bekerült a feltétellel', /100 aktivitási pont/.test(log?.field('Feltétel') ?? ''), log?.text());
  });

  await section('AG2 pont nélkül: a gomb csak az állást mutatja, nem vesz fel', async () => {
    show('a poszt', post.text());
    const interaction = await click(lurker, post);
    const text = replyOf(interaction);
    show('állás pont nélkül', text);
    check('privát válasz', interaction.replyMessage?.ephemeral === true);
    check('0 / 100 pont és mennyi hiányzik', /0 \/ 100/.test(text) && /Még \*\*100 pont\*\* kell/.test(text) && /5 óra voice/.test(text), text);
    check('nem került be', !(await entriesOf(giveaway.id)).includes(lurker.id));
    const vet = await click(veteran, post);
    check('a kihirdetés előtti voice-idő nem számít (0 pont)', /0 \/ 100/.test(replyOf(vet)), replyOf(vet));
  });

  await section('AG3 üzenetek: csak az érvényes számít (8+ karakter, nem ismétlés, 20 mp-enként egy, reply is)', async () => {
    check('rövid üzenet („xd”) nem számít', say(chatter, 'xd') === false);
    check('érvényes üzenet számít', say(chatter, 'na ki jön egy meccsre este?') === true);
    check('20 mp-en belüli második nem számít', say(chatter, 'mindjárt indulok, gyertek') === false);
    await env.advance(25_000);
    check('ugyanaz az üzenet 10 percen belül nem számít', say(chatter, 'mindjárt indulok, gyertek') === false);
    await env.advance(25_000);
    check('válasz-üzenet (reply) számít', say(chatter, 'jó, öt perc és megyek', { type: 19 }) === true);
    await env.advance(25_000);
    check('@everyone üzenet nem számít', say(chatter, 'mindenki jöjjön a meccsre', { everyone: true }) === false);
    await env.advance(25_000);
    check('rendszerüzenet (pl. kitűzés) nem számít', say(chatter, 'valaki kitűzött egy üzenetet', { type: 6 }) === false);
    check('bot üzenete nem számít', say({ id: client.user.id, bot: true }, 'automatikus bot üzenet szövege') === false);
    const counted = await chat(chatter, 97);
    check('97 érvényes üzenet mind számít', counted === 97, String(counted));
    const almost = await click(chatter, post);
    check('99 ponttal még nincs bent, 1 hiányzik', /99 \/ 100/.test(replyOf(almost)) && /Még \*\*1 pont\*\*/.test(replyOf(almost)), replyOf(almost));
    await chat(chatter, 1, 'utolsó');
    const joined = await click(chatter, post);
    show('bekerült', replyOf(joined));
    check('100 ponttal bekerült: 1 jegy', /Bent vagy a sorsolásban/.test(replyOf(joined)) && /\*\*1 jegy\*\*/.test(replyOf(joined)) && /200 pontnál \+1 jegy/.test(replyOf(joined)), replyOf(joined));
    check('a jelentkezők között van', (await entriesOf(giveaway.id)).includes(chatter.id));
  });

  await section('AG4 voice és vegyes: 5 óra voice = 100 pont; 40 üzenet + 3 óra voice = 100 pont', async () => {
    await addVoice(voicer, 5 * 3600 - 60);
    const short = await click(voicer, post);
    check('4 óra 59 perc voice még csak 99 pont', /99 \/ 100/.test(replyOf(short)), replyOf(short));
    await addVoice(voicer, 60);
    await env.advance(2000);
    const ok = await click(voicer, post);
    check('5 óra voice-szal bekerült', /Bent vagy a sorsolásban/.test(replyOf(ok)), replyOf(ok));
    await chat(mixed, 40);
    await addVoice(mixed, 3 * 3600);
    const both = await click(mixed, post);
    check('40 üzenet + 3 óra voice = 100 pont, bekerült', /Bent vagy a sorsolásban/.test(replyOf(both)) && /\*\*100\*\*/.test(replyOf(both)), replyOf(both));
  });

  await section('AG5 fiatal fiók: 30 napnál fiatalabb fiók nem jelentkezhet', async () => {
    await addVoice(young, 6 * 3600);
    const refused = await click(young, post);
    show('fiatal fiók', replyOf(refused));
    check('5 napos fiók: elutasítva, a vége előtt sem lesz elég régi', /30 napos Discord-fiók/.test(replyOf(refused)) && /végéig/.test(replyOf(refused)), replyOf(refused));
    check('nem került be', !(await entriesOf(giveaway.id)).includes(young.id));
    await addVoice(almostOld, 6 * 3600);
    const soon = await click(almostOld, post);
    check('25 napos fiók: megírja, mikor lesz elég régi', /lesz elég régi/.test(replyOf(soon)) && /<t:\d+:R>/.test(replyOf(soon)), replyOf(soon));
  });

  await section('AG6 a poszt számlálója és az ismételt kattintás', async () => {
    await env.advance(10_000);
    check('a poszton 3 tag van bent', post.field('Bent a sorsolásban') === '3', post.field('Bent a sorsolásban'));
    const again = await click(chatter, post);
    check('ismételt kattintás: „Már bent vagy”, a mostani pontokkal', /Már bent vagy/.test(replyOf(again)) && /\*\*100\*\*/.test(replyOf(again)), replyOf(again));
    check('nem lett kétszer felvéve', (await entriesOf(giveaway.id)).filter((id) => id === chatter.id).length === 1);
  });

  await section('AG7 újraindítás: a pontok megmaradnak, a számlálás folytatódik', async () => {
    await chat(grinder, 30);
    await manager.activity.flush();
    shutdown(manager);
    // Új kezelő, mint egy újraindítás után (a memóriában gyűlt pontok csak az adatbázisból jöhetnek vissza).
    manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
    client.giveawayManager = manager;
    await manager.init();
    await chat(grinder, 20);
    const check50 = await click(grinder, post);
    check('30 + 20 üzenet = 50 pont az újraindítás után is', /50 \/ 100/.test(replyOf(check50)), replyOf(check50));
  });

  await section('AG8 adatbázis-hiba: feltétel nélkül senki nem kerül be', async () => {
    await manager.activity.flush();
    shutdown(manager);
    manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
    client.giveawayManager = manager;
    // Az induló betöltés és a kattintás is elbukik (az app_state olvasása kétszer egymás után).
    const originalGet = env.database.getJsonState;
    let failures = 2;
    env.database.getJsonState = async (key) => {
      if (String(key).startsWith('giveaway_activity') && failures > 0) {
        failures -= 1;
        throw Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' });
      }
      return originalGet(key);
    };
    await manager.init();
    await addVoice(lurker, 10 * 3600);
    const failed = await click(lurker, post);
    check('a tag hibaüzenetet kap', /Hiba történt/.test(replyOf(failed)), replyOf(failed));
    check('nem került be ellenőrzés nélkül', !(await entriesOf(giveaway.id)).includes(lurker.id));
    check('mindkét szimulált hiba bekövetkezett', failures === 0, String(failures));
    env.database.getJsonState = originalGet;
    await env.advance(61_000);
    const retried = await click(lurker, post);
    check('a hiba elmúltával rendben bekerül', /Bent vagy a sorsolásban/.test(replyOf(retried)), replyOf(retried));
  });

  await section('AG8b induláskori adatbázis-kiesés: a 30 mp-es ellenőrzés pótolja a betöltést', async () => {
    await manager.activity.flush();
    shutdown(manager);
    // A futó nyereményjátékok listája induláskor 5-ször (és a közben futó ellenőrzéskor háromszor) nem kérhető le.
    const fault = env.db.fail({ match: /status IN \('pending', 'active'\)/, times: 8 });
    manager = new GiveawayManager(client, { pollIntervalMs: 10_000 });
    client.giveawayManager = manager;
    const initDone = manager.init().then(() => null, (error) => error);
    await env.advance(35_000);
    check('az induló betöltés feladta', (await initDone) instanceof Error && fault.hits === 8, `${fault.hits}`);
    check('ekkor még nincs betöltve a feltétel', manager.activity.peek(giveaway.id) === null);
    await env.advance(10_000);
    check('a következő ellenőrzés betöltötte', manager.activity.peek(giveaway.id) !== null);
    check('az üzenetek újra számítanak', say(late, 'visszajött az adatbázis, írok egyet') === true);
    await manager.activity.flush();
    shutdown(manager);
    manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
    client.giveawayManager = manager;
    await manager.init();
  });

  await section('AG9 jegyek: 250 pont = 2 jegy, 400 pont = 3 jegy (a pontokért járó maximum)', async () => {
    await chat(grinder, 50);
    await addVoice(grinder, 150 * 180);
    const two = await click(grinder, post);
    check('250 pont: 2 jegy', /\*\*250\*\*/.test(replyOf(two)) && /\*\*2 jegy\*\*/.test(replyOf(two)) && /300 pontnál \+1 jegy/.test(replyOf(two)), replyOf(two));
    await addVoice(voicer, 15 * 3600);
    const three = await click(voicer, post);
    check('20 óra voice (400 pont): 3 jegy, több pontért már nem jár, meghívásért még igen',
      /\*\*3 jegy\*\* · minden aktív meghívott barátod \+1 jegy \(még 2\)/.test(replyOf(three)) && !/pontnál/.test(replyOf(three)), replyOf(three));
  });

  await section('AG9b meghívások: az aktív, új meghívott +1 jegy (max. +2), csak ha a meghívó már bent van', async () => {
    const state = manager.activity.peek(giveaway.id);
    const friend = await invitee('Barat', mixed);
    const voiceFriend = await invitee('Masik', mixed);
    const lazy = await invitee('Lusta', mixed);
    const fake = await invitee('Kamu', mixed, { ageDays: 3 });
    const returning = await invitee('Visszatero', mixed, { firstJoinedAt: state.startedAt - 30 * DAY });
    const early = await invitee('Korai', mixed, { joinedAt: state.startedAt - HOUR });
    const third = await invitee('Harmadik', mixed);
    await chat(friend, 20);
    await addVoice(voiceFriend, 3600);
    await chat(lazy, 5);
    await addVoice(fake, 2 * 3600);
    await addVoice(returning, 2 * 3600);
    await addVoice(early, 2 * 3600);
    const two = await click(mixed, post);
    show('meghívással', replyOf(two));
    check('két érvényes meghívott: +2 jegy', /\*\*3 jegy\*\* \(1 a pontokért \+ 2 meghívásért\)/.test(replyOf(two)), replyOf(two));
    await addVoice(third, 2 * 3600);
    await env.advance(2000);
    const capped = await click(mixed, post);
    check('a harmadik érvényes meghívott már nem ad több jegyet (max. +2)', /\*\*3 jegy\*\* \(1 a pontokért \+ 2 meghívásért\)/.test(replyOf(capped)), replyOf(capped));
    const standing = await manager.activity.standingOf(state, mixed.id);
    const byId = Object.fromEntries(standing.invites.map((invite) => [invite.userId, invite]));
    check('érvényes: aktív új tag (20 üzenet, 1 óra voice, 2 óra voice)', byId[friend.id]?.valid && byId[voiceFriend.id]?.valid && byId[third.id]?.valid, JSON.stringify(standing.invites));
    check('nem érvényes: kevés pont (5 / 20)', byId[lazy.id]?.reason === 'inactive' && byId[lazy.id]?.points === 5);
    check('nem érvényes: 30 napnál fiatalabb fiók', byId[fake.id]?.reason === 'young');
    check('nem érvényes: visszatérő tag', byId[returning.id]?.reason === 'returning');
    check('az event előtt belépett meghívott nem számít bele', !byId[early.id]);
    // Kilépéskor az inviteTracker törli a meghívott sorát.
    await raw().run('DELETE FROM invite_members WHERE guild_id = ? AND member_id = ?', guild.id, friend.id);
    guild.members.cache.delete(friend.id);
    const afterLeave = await manager.activity.standingOf(state, mixed.id);
    check('a kilépett meghívott kiesik, a harmadik pótolja (+2 marad)', !afterLeave.invites.some((invite) => invite.userId === friend.id) && afterLeave.inviteTickets === 2);
    const pal = await invitee('Haver', late);
    await addVoice(pal, 2 * 3600);
    const lateStanding = await manager.activity.standingOf(state, late.id);
    check('a még nem jelentkezett (pont nélküli) meghívónak a meghívás nem ad jegyet',
      lateStanding.tickets === 0 && lateStanding.invites.length === 1 && lateStanding.invites[0].valid, JSON.stringify(lateStanding));
  });

  await section('AG9c /event: nyilvános kártya (pontok, jegyek, meghívottak, helyezés, esély) és a gombjai', async () => {
    const lastCard = () => cardCalls[cardCalls.length - 1];
    const mine = await runEvent(mixed);
    const card = lastCard();
    check('nyilvános válasz (mindenki látja), képpel', mine.replyMessage?.ephemeral === false
      && [...(mine.replyMessage?.attachments?.values() ?? [])].some((file) => file.name === `event-${mixed.id}.png`), JSON.stringify([...(mine.replyMessage?.attachments?.values() ?? [])]));
    check('a kép 1100 px széles PNG', card && pngSize(card.buffer)[0] === 1100, card ? String(pngSize(card.buffer)) : 'nincs kép');
    check('a kártyán: bent van, 100 pont, 3 jegy (1 pontért + 2 meghívásért), 2 érvényes meghívott',
      card?.data.status === 'entered' && card.data.standing.points === 100 && card.data.standing.tickets === 3
      && card.data.standing.activityTickets === 1 && card.data.standing.inviteTickets === 2
      && card.data.standing.invites.filter((invite) => invite.valid).length === 2, JSON.stringify(card?.data));
    check('a kártyán: helyezés, pontgyűjtők, jelentkezők, jegyek, esély, nyeremény, sorsolás',
      card.data.rank >= 1 && card.data.collectors >= card.data.rank && card.data.entrants >= 4 && card.data.totalTickets >= card.data.chanceTickets
      && card.data.chanceTickets === 3 && card.data.prize === 'Ursus Knife | Vanilla' && card.data.endTime === Number(giveaway.end_time), JSON.stringify(card.data));
    const buttons = mine.replyMessage.buttons();
    check('gombok: Jelentkezés / állásom (a nyereményjátéké) és a posztra mutató',
      buttons.some((button) => button.customId === `giveaway:join:${giveaway.id}` && button.label === 'Jelentkezés / állásom') && buttons.some((button) => button.url?.includes(post.id)),
      JSON.stringify(buttons));
    // A „Toplista” gomb (a megszűnt /event-toplista helyett): az index.js kezeli, a kattintó privátban kapja a toplistát.
    check('gomb: Toplista', buttons.some((button) => button.customId === 'event:toplista' && button.label === 'Toplista'), JSON.stringify(buttons));
    const listsBefore = listCalls.length;
    const toplistPress = world.press(chatter, mine.replyMessage, 'event:toplista');
    const eventBoard = require(src('leaderboards/event.js'));
    const pressed = eventBoard.run(toplistPress, { ephemeral: true });
    await env.advance(1500);
    await pressed;
    check('a Toplista gomb privátban mutatja az event toplistáját', toplistPress.replyMessage?.ephemeral === true && listCalls.length === listsBefore + 1,
      `${toplistPress.replyMessage?.ephemeral} ${listCalls.length - listsBefore}`);

    await runEvent(voicer);
    check('helyezés: a legtöbb pont (20 óra voice = 400) az első hely', lastCard().data.rank === 1 && lastCard().data.standing.points === 400, JSON.stringify(lastCard().data.rank));

    const other = await runEvent(chatter, { tag: mixed });
    check('tag opcióval más állása is megnézhető', lastCard().data.userId === mixed.id && other.replyMessage?.ephemeral === false);

    await runEvent(late);
    check('pont nélküli meghívó: még gyűjt, 0 jegy, nincs esély, a meghívottja látszik',
      lastCard().data.status === 'collecting' && lastCard().data.chanceTickets === 0 && lastCard().data.standing.tickets === 0
      && lastCard().data.standing.invites.length === 1, JSON.stringify(lastCard().data));

    await runEvent(young);
    check('fiatal fiók: „túl friss fiók” állapot', lastCard().data.status === 'young', lastCard().data.status);

    const ready = await member('Jogosult');
    await addVoice(ready, 6 * 3600);
    const eligible = await runEvent(ready);
    check('megvan a pont, de nem jelentkezett: „jelentkezhet” állapot', lastCard().data.status === 'eligible', lastCard().data.status);
    const press = world.click(ready, eligible.replyMessage, 'giveaway:join');
    await manager.handleButton(press);
    await env.advance(500);
    check('a kártya gombjával bekerült (a válasz csak neki szól)', /Bent vagy a sorsolásban/.test(replyOf(press)) && press.replyMessage?.ephemeral === true
      && (await entriesOf(giveaway.id)).includes(ready.id), replyOf(press));
    const lurkerPress = world.click(veteran, mine.replyMessage, 'giveaway:join');
    await manager.handleButton(lurkerPress);
    await env.advance(500);
    check('más kártyáján a gomb a megnyomó saját állását mutatja', /Még nem vagy bent/.test(replyOf(lurkerPress)) && lurkerPress.replyMessage?.ephemeral === true, replyOf(lurkerPress));

  });

  await section('AG9c2 /event-toplista: a pontgyűjtők rangsora állapotokkal, lapozással és a jelentkezés gombjával', async () => {
    const lastList = () => listCalls[listCalls.length - 1];
    // Megvan a pontja (6 óra voice = 120 pont), de nem jelentkezett; egy kilépett pontgyűjtő; és pár kisebb gyűjtő,
    // hogy legyen több oldal.
    const waiter = await member('Halogato');
    await addVoice(waiter, 6 * 3600);
    const gone = await member('Elment');
    await addVoice(gone, 10 * 3600);
    guild.members.cache.delete(gone.id);
    for (let i = 1; i <= 6; i += 1) {
      const filler = await member('Gyujto'); // eslint-disable-line no-await-in-loop
      await addVoice(filler, i * 7 * 180); // eslint-disable-line no-await-in-loop
    }
    await env.advance(61_000); // a pontok rangsora egy percig gyorsítótárazott

    const first = await runToplist(late);
    const card = lastList();
    const files = [...(first.replyMessage?.attachments?.values() ?? [])];
    check('nyilvános válasz, képpel (1100 px széles PNG)', first.replyMessage?.ephemeral === false
      && files.some((file) => file.name === 'event-toplista-1.png') && card && pngSize(card.buffer)[0] === 1100, JSON.stringify(files));
    // 2026-11-18 óta a kártya a többi toplistáéval azonos; az event adatai a kártya fölötti szövegben.
    const summary = first.replyMessage?.content ?? '';
    check('a kártya fölött: nyeremény, sorsolás, bent lévők, a kiadó helye', /🎁 \*\*.*Ursus Knife \| Vanilla\*\*/.test(summary)
      && /sorsolás <t:\d+:R>/.test(summary) && /tag bent, \d+ jegy/.test(summary) && /📍 Te: #\d+/.test(summary), summary);
    const rows = card?.data.rows ?? [];
    check('az első oldalon 10 sor, csökkenő pontsorrendben, a legtöbb ponttal az első',
      rows.length === 10 && rows.every((row, index) => index === 0 || rows[index - 1].points >= row.points)
      && rows[0].userId === voicer.id && rows[0].rank === 1 && rows[0].points === 400, JSON.stringify(rows.map((row) => [row.rank, row.points])));
    check('azonos pontnál azonos helyezés', rows.every((row, index) => index === 0
      || (row.points === rows[index - 1].points ? row.rank === rows[index - 1].rank : row.rank === index + 1)), JSON.stringify(rows.map((row) => [row.rank, row.points])));
    check('a kilépett pontgyűjtő (200 pont) nem szerepel', !rows.some((row) => row.userId === gone.id), JSON.stringify(rows.map((row) => row.userId)));
    const byId = Object.fromEntries(rows.map((row) => [row.userId, row]));
    check('állapotok: bent (jegyekkel), jelentkezhet, túl friss fiók',
      byId[voicer.id]?.status === 'entered' && byId[voicer.id]?.tickets === 3 && byId[grinder.id]?.tickets === 2
      && byId[waiter.id]?.status === 'eligible' && byId[young.id]?.status === 'young', JSON.stringify(rows.map((row) => [row.name, row.status, row.tickets])));
    check('a nevek és a nyeremény a kártyán', byId[voicer.id]?.name?.startsWith('Voiceos') && card.data.prize === 'Ursus Knife | Vanilla'
      && card.data.endTime === Number(giveaway.end_time), JSON.stringify(card.data.prize));
    check('összesítő: 1 tagnak megvan a pontja, de nincs bent; a jelentkezők és a jegyek száma',
      card.data.waiting === 1 && card.data.entrants === (await entriesOf(giveaway.id)).length && card.data.totalTickets >= card.data.entrants,
      JSON.stringify({ waiting: card.data.waiting, entrants: card.data.entrants, totalTickets: card.data.totalTickets }));
    const viewer = card.data.viewer;
    check('a kiadó állása: helyezés, oldal, még gyűjt', viewer?.userId === late.id && viewer.rank > 10 && viewer.page === card.data.totalPages
      && viewer.status === 'collecting' && viewer.missing === 100 - viewer.points, JSON.stringify(viewer));
    const buttons = first.replyMessage.buttons();
    check('gombok: Jelentkezés / állásom, a poszt, Előző (tiltva), Következő, Az én helyem',
      buttons.some((button) => button.customId === `giveaway:join:${giveaway.id}`) && buttons.some((button) => button.url?.includes(post.id))
      && buttons.find((button) => button.label === 'Előző')?.disabled === true && buttons.find((button) => button.label === 'Következő')?.disabled === false
      && buttons.find((button) => button.label === 'Az én helyem')?.disabled === false, JSON.stringify(buttons));

    const eventCard = await runEvent(grinder);
    check('a /event ugyanazt a helyezést és pontgyűjtő-számot mutatja', eventCard && cardCalls[cardCalls.length - 1].data.rank === byId[grinder.id]?.rank
      && cardCalls[cardCalls.length - 1].data.collectors === card.data.collectors, JSON.stringify([cardCalls[cardCalls.length - 1].data.rank, byId[grinder.id]?.rank]));

    // Lapozáskor a kép valódi időben készül (a rajzoló nem a virtuális órán fut): valódi időben várunk az új rajzolásra
    // (a node:timers/promises időzítőjét a virtuális óra nem cseréli le).
    const realSleep = require('node:timers/promises').setTimeout;
    const pageTurn = async (user, label) => {
      const before = listCalls.length;
      const interaction = world.click(user, first.replyMessage, label);
      await interaction.delivered;
      for (let i = 0; i < 250 && listCalls.length === before; i += 1) {
        await env.advance(20); // eslint-disable-line no-await-in-loop
        await realSleep(20); // eslint-disable-line no-await-in-loop
      }
      await env.advance(500);
      return interaction;
    };
    const next = await pageTurn(late, 'Következő');
    check('Következő: a 2. oldal, a helyezések folytatódnak', next.acknowledged && lastList().data.page === 2 && lastList().data.rows[0]?.rank >= 10
      && [...first.replyMessage.attachments.values()].some((file) => file.name === 'event-toplista-2.png'), JSON.stringify(lastList().data.rows.map((row) => row.rank)));
    const stranger = world.click(chatter, first.replyMessage, 'Következő');
    await stranger.delivered;
    await env.advance(500);
    check('más nem lapozhatja: privát útbaigazítást kap, az oldal marad', /csak az lapozhatja/.test(replyOf(stranger)) && stranger.replyMessage?.ephemeral === true
      && lastList().data.page === 2, replyOf(stranger));
    await pageTurn(late, 'Az én helyem');
    check('Az én helyem: a kiadó oldala, ott a gomb tiltva', lastList().data.page === viewer.page && lastList().data.rows.some((row) => row.userId === late.id)
      && first.replyMessage.buttons().find((button) => button.label === 'Az én helyem')?.disabled === true, String(lastList().data.page));

    const press = world.click(waiter, first.replyMessage, 'giveaway:join');
    await manager.handleButton(press);
    await env.advance(500);
    check('a toplista gombjával a jelentkezhető tag bekerült', /Bent vagy a sorsolásban/.test(replyOf(press)) && (await entriesOf(giveaway.id)).includes(waiter.id), replyOf(press));
    await runToplist(waiter);
    check('utána a sora „bent”, és senki nem vár jelentkezésre', lastList().data.viewer.status === 'entered' && lastList().data.waiting === 0
      && lastList().data.rows.find((row) => row.userId === waiter.id)?.status === 'entered', JSON.stringify(lastList().data.viewer));

    expectConsole(/Event-toplista kép renderelése sikertelen/);
    failNextList = true;
    const fallback = await runToplist(chatter, { oldal: 2 });
    const embedText = fallback.replyMessage?.text() ?? '';
    check('ha a kép nem készül el: embed a 2. oldallal, állapotokkal, a kiadó állásával', /Community Event toplista/.test(embedText)
      && /Oldal 2\/\d+/.test(embedText) && /pont ·/.test(embedText) && /Te: #\d+/.test(embedText) && !fallback.replyMessage?.attachments?.size, embedText);
    const tooFar = await runToplist(chatter, { oldal: 99 });
    check('túl nagy oldalszám: az utolsó oldal', lastList().data.page === lastList().data.totalPages && tooFar.replyMessage?.attachments?.size === 1, String(lastList().data.page));

    await env.advance(121_000);
    const after = first.replyMessage.buttons();
    check('2 perc után a lapozó eltűnik, a jelentkezés gombja marad', !after.some((button) => button.label === 'Következő')
      && after.some((button) => button.customId === `giveaway:join:${giveaway.id}`), JSON.stringify(after));
  });

  await section('AG9c3 jelentkezési emlékeztető: egyszer privát üzenet annak, akinek megvan a pontja, de nem jelentkezett', async () => {
    // A 2 perces időzítőt a próba idejére leállítjuk, és kézzel futtatjuk a köröket (a végén az időzítőt is kipróbáljuk).
    manager.joinReminder.stop();
    if (manager.joinReminder.running) await manager.joinReminder.running;
    const dmsTo = (user) => world.dms.filter((dm) => dm.to === user.id);
    // A kör ideje csak az éjszakai csendhez számít; a 2 mp-es szünetek miatt közben tekerjük az órát.
    const DAYTIME = Date.UTC(2026, 10, 1, 13, 0, 0); // 14:00 Budapesten
    const NIGHT = Date.UTC(2026, 10, 2, 2, 0, 0); // 03:00 Budapesten
    const remindRun = async (now = DAYTIME) => {
      const pending = manager.joinReminder.run(now);
      await env.advance(30_000);
      return pending;
    };

    const forgot = await member('Elfelejtette');
    await addVoice(forgot, 8 * 3600); // 160 pont
    const shy = await member('ZartDM');
    await addVoice(shy, 7 * 3600); // 140 pont
    shy.dmClosed = true;
    // A legtöbb ponttal, de a Discord szerint nincs közös szerverük a bottal (élesben 2026-11-07-én: korábban ez minden
    // kört megállított, így a sorban utána következők nem kapták meg az emlékeztetőt).
    const ghost = await member('NincsKozos');
    await addVoice(ghost, 9 * 3600); // 180 pont
    let ghostSends = 0;
    ghost.send = async () => {
      ghostSends += 1;
      throw new DiscordLikeError('Cannot send messages to this user due to having no mutual guilds', 50278, 403);
    };
    const newbie = await member('Ujfiok', { ageDays: 5 });
    await addVoice(newbie, 7 * 3600);
    const away = await member('Kilepett');
    await addVoice(away, 7 * 3600);
    guild.members.cache.delete(away.id);
    const batch = [];
    for (let i = 0; i < 7; i += 1) {
      const user = await member('Sorban'); // eslint-disable-line no-await-in-loop
      await addVoice(user, 6 * 3600); // eslint-disable-line no-await-in-loop
      batch.push(user);
    }
    await env.advance(61_000); // a pontok rangsora egy percig gyorsítótárazott

    check('az éjszakai csend (0–8 óra) jól számol', isQuietTime(NIGHT) && !isQuietTime(DAYTIME) && isQuietTime(Date.UTC(2026, 10, 1, 23, 30)) && !isQuietTime(Date.UTC(2026, 10, 2, 7, 5)));
    const night = await remindRun(NIGHT);
    check('éjjel (03:00) nem megy ki emlékeztető', night.length === 0 && dmsTo(forgot).length === 0, JSON.stringify(night));

    const entrantsBefore = await entriesOf(giveaway.id);
    const first = await remindRun();
    const firstSent = first.flatMap((result) => result.sent);
    const firstClosed = first.flatMap((result) => result.closed);
    check('egy körben legfeljebb 5 tag, a legtöbb ponttal kezdve', firstSent.length + firstClosed.length === 5
      && firstSent[0] === forgot.id && firstClosed.includes(shy.id), JSON.stringify(first));
    const dm = dmsTo(forgot)[0]?.message;
    const dmText = dm?.text() ?? '';
    show('emlékeztető', dmText);
    check('a privát üzenet: cím, 100 pont kell, 160 pontja van, nincs bent, a nyeremény, a teendő, a sorsolás',
      dm?.title() === '🎟️ Megvan a pontod a Community Eventhez!' && /\*\*100 aktivitási pontot\*\*/.test(dmText) && /most \*\*160 pont\*\*/.test(dmText)
      && /nem vagy bent a sorsolásban/.test(dmText) && /★ Ursus Knife \| Vanilla/.test(dmText) && /Jelentkezés \/ állásom/.test(dmText)
      && /\*\*1 jegy\*\* · 200 pontnál \+1 jegy/.test(dmText) && /Sorsolás: <t:\d+:F>/.test(dmText) && /csak egyszer/.test(dmText), dmText);
    check('a gomb a nyereményjáték posztjára visz (link, nem jelentkezés-gomb)', dm?.buttons().length === 1 && dm.buttons()[0].url?.endsWith(`/${post.channelId}/${post.id}`)
      && !dm.buttons()[0].customId, JSON.stringify(dm?.buttons()));
    check('zárt privát üzenetnél nem ment ki, de megjegyezte (nem próbálja újra)', dmsTo(shy).length === 0 && manager.activity.wasReminded(manager.activity.peek(giveaway.id), shy.id));
    check('nincs közös szerver: nem állítja meg a kört, megjegyzi (nem próbálja újra)', ghostSends === 1 && firstClosed[0] === ghost.id
      && firstSent.length === 3 && manager.activity.wasReminded(manager.activity.peek(giveaway.id), ghost.id), JSON.stringify(first));
    check('aki már bent van, nem kap emlékeztetőt', !firstSent.some((id) => entrantsBefore.includes(id)), JSON.stringify(firstSent));

    const second = await remindRun();
    const third = await remindRun();
    const everyone = [...first, ...second, ...third].flatMap((result) => result.sent);
    check('a második kör a maradékot küldi, a harmadik már senkit', batch.every((user) => dmsTo(user).length === 1) && third.length === 0,
      JSON.stringify({ second, third }));
    check('mindenki csak egyszer kapta meg', dmsTo(forgot).length === 1 && new Set(everyone).size === everyone.length && ghostSends === 1, JSON.stringify(everyone));
    check('a túl friss fiók és a kilépett tag nem kap', dmsTo(newbie).length === 0 && dmsTo(away).length === 0 && !everyone.includes(newbie.id) && !everyone.includes(away.id));
    const logs = [...logChannel.messages.cache.values()].filter((message) => message.title() === 'Event-emlékeztető kiküldve');
    check('#log: körönként egy sor, kik kapták meg és kinek zárt a privát üzenete', logs.length >= 2
      && logs.some((message) => (message.field('Megkapta') ?? '').includes(`<@${forgot.id}>`) && (message.field('Zárt') ?? '').includes(`<@${shy.id}>`)
        && (message.field('Zárt') ?? '').includes(`<@${ghost.id}>`)),
      logs.map((message) => message.text()).join(' || '));
    const stored = await env.database.getJsonState(`giveaway_activity:${giveaway.id}`);
    check('a nyilvántartás elmentve', stored?.joinReminders?.[forgot.id] > 0 && stored?.joinReminders?.[shy.id] > 0, JSON.stringify(stored?.joinReminders));

    // Újraindítás után sem megy ki újra.
    await manager.activity.flush();
    shutdown(manager);
    manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
    client.giveawayManager = manager;
    await manager.init();
    manager.joinReminder.stop();
    const afterRestart = await remindRun();
    check('újraindítás után senki nem kapja meg újra', afterRestart.length === 0 && dmsTo(forgot).length === 1, JSON.stringify(afterRestart));

    // Az időzítő: 2 percenként fut, nappal (ha most éjszaka van, reggelig tekerünk).
    manager.joinReminder.start();
    while (isQuietTime(Date.now())) await env.advance(HOUR); // eslint-disable-line no-await-in-loop
    const later = await member('Kesobb');
    await addVoice(later, 6 * 3600);
    await env.advance(61_000);
    await env.until(() => dmsTo(later).length > 0, { maxMs: 5 * 60_000, stepMs: 10_000 });
    check('az időzítő magától is kiküldi', dmsTo(later).length === 1, String(dmsTo(later).length));
  });

  await section('AG9d felhívás: egyszer a config szobába, /admin teszt event-felhívás', async () => {
    const configChannel = channelWithId('config', CONFIG_CHANNEL_ID);
    const first = await eventAnnouncement.postPreviewOnce(client, guild.id);
    const message = [...configChannel.messages.cache.values()][0];
    const text = cardText(message);
    show('felhívás (fut az event)', text);
    check('kiment a config szobába', first.status === 'sent' && Boolean(message), JSON.stringify(first));
    check('a kép csatolva', message?.attachments?.size === 1 && [...message.attachments.values()][0].name === 'community-event.png');
    check('a szöveg: cím, 100 pont, jegyek, meghívás, /event, sorsolás ideje, felajánló',
      /## Community Event: ★ Ursus Knife \| Vanilla/.test(text) && !/🔪/.test(text) && /100 pontnál\*\* jelentkezhetsz a <#\d+> szobában\.$/m.test(text) && /200 pont = 2 jegy · 300 pont = 3 jegy/.test(text)
      && /\+1 jegy\*\* \(max\. \+2\)/.test(text) && /\/event/.test(text) && /Sorsolás:\*\* <t:\d+:F>/.test(text) && /RØNIN/.test(text), text);
    check('gomb a nyereményjáték posztjára', message?.buttons().some((button) => button.url?.includes(post.id)), JSON.stringify(message?.buttons()));
    const second = await eventAnnouncement.postPreviewOnce(client, guild.id);
    check('másodszor (újraindítás után) nem megy ki újra', second.status === 'already' && configChannel.messages.cache.size === 1);
    const generic = await world.channel.send(eventAnnouncement.buildAnnouncement(null));
    check('event nélkül: „egy hétig”, dátum és poszt-gomb nélkül', /egy hétig/.test(cardText(generic)) && !/Sorsolás:/.test(cardText(generic)) && !generic.buttons().length, cardText(generic));

    const preview = await adminCall('teszt event-felhivas', host, {}, previewTools.handlers);
    check('előnézet csak a kiadónak, képpel', preview.followUps[0]?.ephemeral === true && preview.followUps[0]?.attachments?.size === 1);
    const before = world.channel.messages.cache.size;
    await adminCall('teszt event-felhivas', host, { csatorna: world.channel }, previewTools.handlers);
    const sent = [...world.channel.messages.cache.values()].slice(before);
    check('kiküldés a megadott szobába', sent.some((entry) => /Community Event/.test(cardText(entry)) && entry.attachments.size === 1));
  });

  await section('AG9e utolsó hívás: egyszer a config szobába a még nem jelentkezettekkel, /admin teszt event-utolsó-hívás', async () => {
    const configChannel = guild.channels.cache.get(CONFIG_CHANNEL_ID);
    // A kiküldött üzenetek nyers adata (a pingek ellenőrzéséhez: a kamu üzenet nem jegyzi meg).
    const capture = (channel) => {
      const payloads = [];
      const send = channel.send.bind(channel);
      channel.send = async (payload) => { payloads.push(payload); return send(payload); };
      return payloads;
    };
    const configPayloads = capture(configChannel);
    const roomPayloads = capture(world.channel);
    // Még két tag, akinek megvan a pontja, de nem jelentkezett (az egyik 300 felett: 3 jegy járna neki).
    const keen = await member('Lemarad');
    await addVoice(keen, 16 * 3600); // 320 pont
    const slow = await member('Kesik');
    await addVoice(slow, 5 * 3600); // 100 pont
    // A nyeremény felajánlói (a felhasználónevük alapján): nekik is megvan a pontjuk, de szándékosan nem jelentkeztek.
    const sponsors = [];
    for (const [username, hours] of [['ronin_002', 18], ['k0py_', 7]]) {
      const user = world.addUser(username);
      user.createdTimestamp = Date.now() - 400 * DAY;
      await raw().run('INSERT INTO user_stats (guild_id, user_id, voice_seconds) VALUES (?, ?, 0)', guild.id, user.id); // eslint-disable-line no-await-in-loop
      await addVoice(user, hours * 3600); // eslint-disable-line no-await-in-loop
      sponsors.push(user.id);
    }
    await env.advance(61_000); // a pontok rangsora egy percig gyorsítótárazott

    const current = await manager.findActiveActivityGiveaway(guild.id);
    const snapshot = await eventLeaderboard.buildSnapshot(manager, guild, current.giveaway, current.activity, null);
    const eligible = snapshot.rows.filter((row) => row.status === 'eligible');
    const expected = eligible.filter((row) => !sponsors.includes(row.userId));
    const entrants = await entriesOf(giveaway.id);
    check('a próbában többeknek megvan a pontja, de nincs bent (a felajánlóknak is)', expected.length >= 5 && expected.some((row) => row.userId === keen.id)
      && expected.some((row) => row.userId === slow.id) && sponsors.every((id) => eligible.some((row) => row.userId === id)), String(expected.length));

    const before = configChannel.messages.cache.size;
    const callsBefore = lastCallCalls.length;
    const first = await eventLastCall.postPreviewOnce(client, guild.id);
    const message = [...configChannel.messages.cache.values()].slice(before)[0];
    const text = cardText(message);
    show('utolsó hívás (config szoba)', text);
    check('kiment a config szobába', first.status === 'sent' && Boolean(message) && first.waiting === expected.length, JSON.stringify(first));
    const card = lastCallCalls[callsBefore];
    check('a kép csatolva (1100 px széles PNG)', message?.attachments?.size === 1 && [...message.attachments.values()][0].name === 'event-utolso-hivas.png'
      && card && pngSize(card.buffer)[0] === 1100, JSON.stringify([...(message?.attachments?.values() ?? [])]));
    const shownIds = card?.data.rows.map((row) => row.userId) ?? [];
    check('a képen a még nem jelentkezettek a legtöbb ponttal kezdve, a toplista-helyezésükkel és a nevükkel',
      card?.data.waiting === expected.length && JSON.stringify(shownIds) === JSON.stringify(expected.slice(0, 20).map((row) => row.userId))
      && card.data.rows.every((row, index) => row.rank === expected[index].rank && row.points === expected[index].points && row.name)
      && card.data.rows[0].userId === keen.id && card.data.rows[0].tickets === 3 && card.data.prize === 'Ursus Knife | Vanilla'
      && card.data.endTime === Number(giveaway.end_time), JSON.stringify(card?.data.rows.map((row) => [row.rank, row.points, row.name])));
    check('a felajánlók, a bent lévők és a friss fiókúak nincsenek a képen', !shownIds.some((id) => sponsors.includes(id))
      && !shownIds.some((id) => entrants.includes(id)) && !shownIds.includes(young.id), JSON.stringify(shownIds));
    check('csak a kártya, @everyone nélkül (a tulajdonos maga pingel)', message?.components?.length === 1 && message.components[0]?.type === 17
      && !/@everyone/.test(text), JSON.stringify(message?.components?.map((component) => component.type)));
    check('a szöveg: cím, és hány tagnak van meg a pontja (a felajánlók nélkül)',
      /^## ⏰ (Ma|Holnap|Közeleg a) sorsolás! Megvan a pontod, de még nem vagy bent\?$/m.test(text)
      && new RegExp(`\\*\\*${expected.length} tagnak\\*\\* már megvan a jelentkezéshez kellő \\*\\*100 pont\\*\\*`).test(text)
      && /★ Ursus Knife \| Vanilla/.test(text) && /a gombot is meg kell nyomni/.test(text), text);
    check('kimaradt: a teendő, a sorsolás ideje, a jegyek, a névlista és az alsó sor', !/Így kerülsz be/.test(text) && !/Sorsolás:/.test(text)
      && !/= 1 jegy/.test(text) && !/Még nem jelentkeztek/.test(text) && !/<@\d+>/.test(text) && !/Ha már jelentkeztél/.test(text), text);
    const sentPayload = configPayloads[configPayloads.length - 1];
    check('a config szobában senki nem kap értesítést', JSON.stringify(sentPayload?.allowedMentions) === '{"parse":[]}',
      JSON.stringify(sentPayload?.allowedMentions));
    const buttons = message?.buttons() ?? [];
    check('gombok: Jelentkezés / állásom és a nyereményjáték posztja', buttons.some((button) => button.customId === `giveaway:join:${giveaway.id}`
      && button.label === 'Jelentkezés / állásom') && buttons.some((button) => button.url?.includes(post.id)), JSON.stringify(buttons));

    const press = await click(keen, message);
    check('a kiírás gombjával a jogosult tag bekerült', /Bent vagy a sorsolásban/.test(replyOf(press)) && (await entriesOf(giveaway.id)).includes(keen.id), replyOf(press));
    const second = await eventLastCall.postPreviewOnce(client, guild.id);
    check('másodszor (újraindítás után) nem megy ki újra', second.status === 'already' && configPayloads.length === 1, JSON.stringify(second));

    // A cím és a kép a sorsolás napja szerint (budapesti idő): ma, holnap, később.
    const end = Date.UTC(2026, 10, 8, 16, 56); // november 8. 17:56 Budapesten
    const title = (now) => eventLastCall.buildTexts({ giveaway: current.giveaway, state: { ...current.activity, endTime: end }, waiting: 3, now }).intro.split('\n')[0];
    check('a cím: „Holnap sorsolás!” előző nap, „Ma sorsolás!” aznap (éjfél után is), különben „Közeleg”',
      /Holnap sorsolás!/.test(title(Date.UTC(2026, 10, 7, 12, 0))) && /Ma sorsolás!/.test(title(Date.UTC(2026, 10, 8, 9, 0)))
      && /Ma sorsolás!/.test(title(Date.UTC(2026, 10, 7, 23, 30))) && /Közeleg a sorsolás!/.test(title(Date.UTC(2026, 10, 5, 12, 0))), title(Date.UTC(2026, 10, 7, 12, 0)));
    check('a képen: „Holnap 17:56-kor sorsolás”, aznap „Ma”, messzebb a dátum', lastCallCardModule.whenText(end, Date.UTC(2026, 10, 7, 12, 0)) === 'Holnap 17:56-kor sorsolás'
      && lastCallCardModule.whenText(end, Date.UTC(2026, 10, 8, 9, 0)) === 'Ma 17:56-kor sorsolás'
      && lastCallCardModule.whenText(end, Date.UTC(2026, 10, 5, 12, 0)) === 'Sorsolás: november 8. 17:56', lastCallCardModule.whenText(end, Date.UTC(2026, 10, 5, 12, 0)));
    const nobody = eventLastCall.buildPayload({ giveaway: current.giveaway, state: current.activity, waiting: 0 });
    const nobodyText = JSON.stringify(nobody.components.map((component) => component.toJSON()));
    check('ha senki nem vár: „mindenki bent van”, kép nélkül is működik', /Mindenki bent van a sorsolásban/.test(nobodyText)
      && nobody.files.length === 0 && !/attachment:\/\//.test(nobodyText), nobodyText);

    const preview = await adminCall('teszt event-utolso-hivas', host, {}, previewTools.handlers);
    check('/admin teszt event-utolsó-hívás: előnézet csak a kiadónak, képpel', preview.followUps[0]?.ephemeral === true && preview.followUps[0]?.attachments?.size === 1
      && /Megvan a pontod, de még nem vagy bent/.test(cardText(preview.followUps[0])), cardText(preview.followUps[0]));
    const sent = await adminCall('teszt event-utolso-hivas', host, { csatorna: world.channel }, previewTools.handlers);
    const quiet = roomPayloads[roomPayloads.length - 1];
    check('kiküldés a megadott szobába, ping nélkül', roomPayloads.length === 1 && JSON.stringify(quiet?.allowedMentions) === '{"parse":[]}'
      && quiet.files?.length === 1, JSON.stringify(quiet?.allowedMentions));
    check('a válaszkártya: hova ment, ping nélkül', /kiküldve ide: <#\d+> \(ping nélkül\)/.test(cardText(sent.replyMessage ?? sent.followUps[0])),
      cardText(sent.replyMessage));
  });

  await section('AG10 lezárás: a vége után az üzenet nem számít, a kilépett kimarad, a nyertes kihirdetve', async () => {
    await addVoice(leaver, 6 * 3600);
    const left = await click(leaver, post);
    check('a később kilépő tag bekerült', /Bent vagy/.test(replyOf(left)), replyOf(left));
    guild.members.cache.delete(leaver.id);
    // A vége előtt egy perccel még számít, utána már nem.
    await env.advance(Number(giveaway.end_time) - Date.now() - 60_000);
    check('a vége előtt még számít az üzenet', say(late, 'utolsó pillanatban is írok valamit') === true);
    await env.advance(2 * 60_000);
    check('a vége után már nem számít', say(late, 'már lejárt, de azért írok még') === false);
    await env.advance(2000);
    // A kihirdetéshez a nyertes-kártya is elkészül (valódi rajzolás): megvárjuk a kihirdetést és a #log bejegyzést.
    await env.until(() => giveawayChannel.messages.cache.some((message) => /véget ért/.test(message.content))
      && logChannel.messages.cache.some((message) => message.title() === 'Nyereményjáték lezárva'), { maxMs: 60_000, stepMs: 100 });
    await env.until(() => post.buttons()[0]?.disabled === true, { maxMs: 60_000, stepMs: 100 });
    const finished = await giveaways.getGiveawayById(giveaway.id);
    check('a nyereményjáték lezárult', finished.status === 'completed', finished.status);
    const winners = JSON.parse(finished.winner_ids ?? '[]');
    check('egy nyertes, nem a kilépett tag', winners.length === 1 && winners[0] !== leaver.id, finished.winner_ids);
    const announce = giveawayChannel.messages.cache.find((message) => /véget ért/.test(message.content));
    show('kihirdetés', announce?.content);
    show('lezárt poszt', post.text());
    // 8 jogosult: a /event-toplista próbájában a toplista gombjával jelentkezett tag (120 pont, 1 jegy) és az utolsó hívás
    // gombjával jelentkezett tag (320 pont, 3 jegy) is.
    check('kihirdetés a szobában a jogosultak és jegyek számával', /8 jogosult jelentkező · 16 jegy/.test(announce?.content ?? ''), announce?.content);
    const log = logChannel.messages.cache.find((message) => message.title() === 'Nyereményjáték lezárva');
    check('a #log-ban a nyertes állása (pont, üzenet, voice, jegy)', /pont \(\d+ üzenet, .* voice\) · \d jegy/.test(log?.field('Nyertes állása') ?? ''), log?.text());
    check('a #log-ban: 8 jogosult, 16 jegy, 1 kilépett', /8 jogosult · 16 jegy · 1 kilépett/.test(log?.field('Sorsoláson') ?? ''), log?.field('Sorsoláson'));
    check('a poszt gombja letiltva, a nyertes kiírva', post.buttons()[0]?.disabled === true && Boolean(post.field('Nyertes')), post.text());
    const stored = await env.database.getJsonState(`giveaway_activity:${giveaway.id}`);
    check('a végső állás elmentve', stored?.final?.standings?.[grinder.id]?.tickets === 2 && stored?.final?.standings?.[voicer.id]?.tickets === 3, JSON.stringify(stored?.final));
    const mixedFinal = stored?.final?.standings?.[mixed.id];
    check('a végső állásban a meghívásért járó jegyek is', mixedFinal?.tickets === 3 && mixedFinal?.inviteTickets === 2 && mixedFinal?.invitees?.length === 2, JSON.stringify(mixedFinal));
    const after = await click(late, post).catch(() => null);
    check('a lezárt játék gombja nem nyomható', after === null);
    const noEvent = await runEvent(chatter);
    check('/event a vége után: most nem fut event (kép nélkül)', /Most nem fut Community Event/.test(noEvent.replyMessage?.text() ?? '') && !noEvent.replyMessage?.attachments?.size, noEvent.replyMessage?.text());
    const noList = await runToplist(chatter);
    check('/event-toplista a vége után: most nem fut event (kép nélkül)', /Most nem fut Community Event/.test(noList.replyMessage?.text() ?? '') && !noList.replyMessage?.attachments?.size, noList.replyMessage?.text());
  });

  await section('AG10b utolsó hívás event nélkül: nem küld, és egy későbbi eventnél sem magától', async () => {
    await raw().run('DELETE FROM app_state WHERE state_key = ?', eventLastCall.PREVIEW_STATE_KEY);
    const configChannel = guild.channels.cache.get(CONFIG_CHANNEL_ID);
    const before = configChannel.messages.cache.size;
    const none = await eventLastCall.postPreviewOnce(client, guild.id);
    check('lezárt event után nem megy ki', none.status === 'no_event' && configChannel.messages.cache.size === before, JSON.stringify(none));
    const again = await eventLastCall.postPreviewOnce(client, guild.id);
    check('feljegyezte: egy későbbi indításkor (új eventnél) sem küldi ki magától', again.status === 'already'
      && (await env.database.getJsonState(eventLastCall.PREVIEW_STATE_KEY))?.skipped === 'no_event', JSON.stringify(again));
    const failed = await adminCall('teszt event-utolso-hivas', host, {}, previewTools.handlers).then(() => null, (error) => error);
    check('/admin teszt event-utolsó-hívás event nélkül: hibát jelez', /nem fut Community Event/.test(failed?.message ?? ''), String(failed?.message));
  });

  await section('AG11 újrasorsolás és jelentkezőlista (/admin nyereményjáték)', async () => {
    const admin = host;
    const before = JSON.parse((await giveaways.getGiveawayById(giveaway.id)).winner_ids);
    const reroll = await adminCall('nyeremenyjatek ujrasorsolas', admin, { nyeremenyjatek: String(giveaway.id) });
    const after = JSON.parse((await giveaways.getGiveawayById(giveaway.id)).winner_ids);
    check('új nyertes, nem a korábbi és nem a kilépett', after.length === 1 && after[0] !== before[0] && after[0] !== leaver.id, `${before} -> ${after}`);
    check('az admin válasza privát', reroll.replyMessage?.ephemeral === true);
    const list = await adminCall('nyeremenyjatek jelentkezok', admin, { nyeremenyjatek: String(giveaway.id) });
    const text = cardText(list.replyMessage);
    check('a jelentkezőlistán pont és jegy is látszik (meghívással együtt)', /250 pont, 2 jegy/.test(text) && /100 pont, 3 jegy/.test(text) && /feltétel: 100 aktivitási pont/.test(text), text);
    const file = list.followUps[0]?.attachments?.size === 1;
    check('a teljes lista TXT-ben is megjön', file);
  });

  await section('AG12 súlyozás: 3 jegy háromszor akkora esély, mint 1 (6000 sorsolás)', async () => {
    const tools = new ActivityGiveaways();
    const final = { standings: { a: { tickets: 1 }, b: { tickets: 3 }, c: { tickets: 2 } } };
    const entries = [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }];
    const wins = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 6000; i += 1) wins[tools.pickWinners(final, entries, 1)[0]] += 1;
    const ratio = wins.b / wins.a;
    check('3 jegy ~3×, 2 jegy ~2× esély', ratio > 2.6 && ratio < 3.4 && wins.c / wins.a > 1.7 && wins.c / wins.a < 2.3, JSON.stringify(wins));
    const two = tools.pickWinners(final, entries, 2);
    check('2 nyertesnél két különböző tag', two.length === 2 && two[0] !== two[1], JSON.stringify(two));
    check('több nyertes, mint jelentkező: mindenki nyer, ismétlés nélkül', tools.pickWinners(final, entries, 5).length === 3);
    check('üres jelentkezőlista: nincs nyertes', tools.pickWinners(final, [], 1).length === 0);
  });

  await section('AG13 feltétel nélküli nyereményjáték: minden a régiben', async () => {
    const started = world.command(command, host, { nyeremeny: 'Kredit csomag', idotartam: '1n' });
    await env.advance(2000);
    await started.done;
    const plain = [...giveawayChannel.messages.cache.values()].reverse().find((message) => message.buttons()[0]?.label === 'Jelentkezem') ?? null;
    check('sima poszt, „Jelentkezem” gombbal, feltétel nélkül', plain?.buttons()[0]?.label === 'Jelentkezem' && !plain?.field('Feltétel'), plain?.text());
    const fresh = await member('Uj', { ageDays: 1 });
    const joined = await click(fresh, plain);
    check('pont és fiókkor nélkül is jelentkezhet', /Sikeresen jelentkeztél/.test(replyOf(joined)), replyOf(joined));
    check('a válasz megmutatja a jelentkezők számát és az esélyt', /Most \*\*1\*\* jelentkező van, az esélyed kb\. \*\*100%\*\*/.test(replyOf(joined))
      && /Sorsolás: <t:\d+:R>/.test(replyOf(joined)), replyOf(joined));
    const second = await member('Masodik', { ageDays: 400 });
    const secondJoin = await click(second, plain);
    check('a második jelentkező 50%-os esélyt lát', /\*\*2\*\* jelentkező van, az esélyed kb\. \*\*50%\*\*/.test(replyOf(secondJoin)), replyOf(secondJoin));
    await env.advance(5000);
    check('a poszt címe a nyeremény, a fejléc a fajtája, és látszanak a legutóbb csatlakozottak', plain.title() === 'Kredit csomag'
      && /🎁 NYEREMÉNYJÁTÉK/.test(plain.embedJson[0]?.author?.name ?? '')
      && (plain.field('Legutóbb csatlakozott') ?? '').startsWith(`<@${second.id}>`) && plain.field('Résztvevők') === '2', plain.text());
    check('a poszt tetején a plakát', [...plain.attachments.values()].some((file) => /^nyeremenyjatek-\d+\.png$/.test(file.name)), JSON.stringify([...plain.attachments.values()]));
    const plainPoster = posterCalls[posterCalls.length - 1];
    check('a plakát adatai: nyeremény, fajta, feltétel nélkül, szervező, 1 nyertes', plainPoster?.prizeLabel === 'Kredit csomag'
      && plainPoster.kicker === 'NYEREMÉNYJÁTÉK' && plainPoster.requirement === null && plainPoster.winners === 1 && Boolean(plainPoster.host), JSON.stringify(plainPoster));
    // Az utolsó nap (1 napos játéknál az utolsó negyed): más fejléc és szín.
    await env.advance(DAY * 0.8);
    await env.until(() => /UTOLSÓ ESÉLY/.test(plain.embedJson[0]?.author?.name ?? ''), { maxMs: 30_000 });
    check('az utolsó szakaszban „Utolsó esély” a poszton', /⏰ UTOLSÓ ESÉLY/.test(plain.embedJson[0]?.author?.name ?? '') && plain.embedJson[0]?.color === 0xff6b3d, JSON.stringify(plain.embedJson[0]?.author));
    const dmsBefore = world.dms.length;
    const winnerCardsBefore = winnerCardCalls.length;
    await env.advance(DAY * 0.2 + 60_000);
    const all = await giveaways.listRecentGiveaways(guild.id);
    const done = await giveaways.getGiveawayById(all[0].id);
    const winnerId = JSON.parse(done.winner_ids ?? '[]')[0];
    check('lezárult, az egyik jelentkező nyert', done.status === 'completed' && [fresh.id, second.id].includes(winnerId), JSON.stringify(done));
    await env.until(() => giveawayChannel.messages.cache.some((message) => /véget ért/.test(message.content) && /Kredit csomag/.test(message.content)), { maxMs: 30_000 });
    const announce = [...giveawayChannel.messages.cache.values()].reverse().find((message) => /véget ért/.test(message.content));
    check('kihirdetés: a nyertes megemlítve, gratuláció, a nyeremény, és a nyertes-kártya', announce?.content.includes(`<@${winnerId}>`)
      && /Gratulálunk/.test(announce.content) && /Kredit csomag/.test(announce.content)
      && [...announce.attachments.values()].some((file) => /^nyertes-\d+\.png$/.test(file.name)), announce?.content);
    const card = winnerCardCalls[winnerCardsBefore];
    check('a nyertes-kártya adatai: a nyertes neve, 2 jelentkező', card?.winners?.[0]?.id === winnerId && Boolean(card.winners[0].name)
      && card.stats.some((stat) => stat.label === 'JELENTKEZŐ' && stat.value === '2'), JSON.stringify(card));
    const winnerUser = [fresh, second].find((user) => user.id === winnerId);
    const dm = world.dms.slice(dmsBefore).find((entry) => entry.to === winnerId)?.message;
    check('a nyertes privátban gratulációt kap, a poszt linkjével', dm?.title() === '🏆 Nyertél!' && /Kredit csomag/.test(dm.text())
      && dm.buttons().some((button) => button.url?.includes(plain.id)), dm?.text());
    check('a vesztes nem kap ilyen üzenetet', !world.dms.slice(dmsBefore).some((entry) => entry.to !== winnerUser.id && entry.message?.title() === '🏆 Nyertél!'));
    check('a lezárt poszt: „Lezárult” fejléc, a nyertes kiírva, nincs „Legutóbb csatlakozott”', /LEZÁRULT/.test(plain.embedJson[0]?.author?.name ?? '')
      && (plain.field('Nyertes') ?? '').includes(`<@${winnerId}>`) && !plain.field('Legutóbb csatlakozott') && plain.buttons()[0]?.disabled === true, plain.text());
  });

  await section('AG14 a poszt törlése visszavonja a nyereményjátékot (sorsolás és kihirdetés nélkül)', async () => {
    const endedCount = () => [...giveawayChannel.messages.cache.values()].filter((message) => /véget ért/.test(message.content)).length;
    const startEvent = async (nyeremeny, extra = {}) => {
      const started = world.command(command, host, { nyeremeny, idotartam: '1 hét', ...extra });
      await env.advance(2000);
      await started.done;
      const giveawayRow = (await giveaways.listRecentGiveaways(guild.id))[0];
      const postMessage = giveawayChannel.messages.cache.get(giveawayRow.message_id);
      return { id: giveawayRow.id, postMessage };
    };

    const accidental = await startEvent('Véletlen teszt', { pontkuszob: 100 });
    check('elindult', (await giveaways.getGiveawayById(accidental.id)).status === 'active' && Boolean(accidental.postMessage));
    const endedBefore = endedCount();
    accidental.postMessage.markDeleted();
    const cancelled = await manager.handlePostsDeleted(guild.id, [accidental.postMessage.id]);
    check('a poszt törlése visszavonta', cancelled === 1 && (await giveaways.getGiveawayById(accidental.id)).status === 'cancelled');
    check('más üzenet törlése nem érinti', (await manager.handlePostsDeleted(guild.id, ['1300000000000000001'])) === 0);
    check('ismételt törlés-esemény nem csinál semmit', (await manager.handlePostsDeleted(guild.id, [accidental.postMessage.id])) === 0);
    const log = [...logChannel.messages.cache.values()].reverse().find((message) => message.title() === 'Nyereményjáték törölve');
    check('#log: „Nyereményjáték törölve”', /Véletlen teszt/.test(log?.field('Nyeremény') ?? '') && /törölték/.test(log?.text() ?? ''), log?.text());
    const state = manager.activity.peek(accidental.id);
    const stored = await env.database.getJsonState(`giveaway_activity:${accidental.id}`);
    check('az aktivitási számlálás leállt (mentve is)', state && !manager.activity.isOpen(state) && Boolean(stored?.cancelledAt));
    const noEvent = await runEvent(chatter);
    check('/event: nem fut event', /Most nem fut Community Event/.test(noEvent.replyMessage?.text() ?? ''), noEvent.replyMessage?.text());
    const oldButton = world.press(lurker, accidental.postMessage, `giveaway:join:${accidental.id}`);
    await manager.handleButton(oldButton);
    await env.advance(500);
    check('egy régi gomb (pl. a /event kártyáján): „már nem aktív”', /már nem aktív/.test(replyOf(oldButton)), replyOf(oldButton));
    // Az /admin a kezelő hibáját (actions.fail) hibakártyaként mutatja; itt a kezelőt közvetlenül hívjuk.
    const finishError = await adminCall('nyeremenyjatek befejezes', host, { nyeremenyjatek: String(accidental.id) }).then(() => null, (error) => error);
    check('az admin lezárás jelzi, hogy törölve lett', /törölve lett/.test(finishError?.message ?? ''), String(finishError?.message));
    await env.advance(8 * DAY);
    check('a lejárat után sincs sorsolás és kihirdetés', endedCount() === endedBefore && (await giveaways.getGiveawayById(accidental.id)).status === 'cancelled' && !(await giveaways.getGiveawayById(accidental.id)).winner_ids);

    const plain = await startEvent('Sima véletlen');
    plain.postMessage.markDeleted();
    check('feltétel nélküli nyereményjáték posztjának törlése is visszavonja', (await manager.handlePostsDeleted(guild.id, [plain.postMessage.id])) === 1
      && (await giveaways.getGiveawayById(plain.id)).status === 'cancelled');

    // A poszt a bot leállása alatt tűnt el: induláskor a poszt frissítése észreveszi („ismeretlen üzenet”) és visszavonja.
    const offline = await startEvent('Leállás alatt törölt', { pontkuszob: 100 });
    await manager.activity.flush();
    shutdown(manager);
    offline.postMessage.markDeleted();
    manager = new GiveawayManager(client, { pollIntervalMs: HOUR });
    client.giveawayManager = manager;
    await manager.init();
    await env.advance(6000);
    check('induláskor észreveszi a törölt posztot és visszavonja', (await giveaways.getGiveawayById(offline.id)).status === 'cancelled');
    const offlineLog = [...logChannel.messages.cache.values()].reverse().find((message) => message.title() === 'Nyereményjáték törölve');
    check('#log: a poszt a leállás alatt tűnt el', /Leállás alatt törölt/.test(offlineLog?.field('Nyeremény') ?? '') && /eltűnt/.test(offlineLog?.text() ?? ''), offlineLog?.text());
    check('a lista „törölve” jelzést mutat', (await giveawayTools.autocomplete({ guildId: guild.id, options: { getFocused: () => ({ name: 'nyeremenyjatek', value: '' }) } }, 'nyeremenyjatek jelentkezok'))
      .some((choice) => /Leállás alatt törölt · 🗑️ törölve/.test(choice.name)));
  });

  expectConsole();
  await section('AG16 a valódi plakát- és nyertes-kártya-rajzoló érvényes képet ad', async () => {
    const png = (buffer) => Buffer.isBuffer(buffer) && buffer.subarray(1, 4).toString() === 'PNG' && buffer.length > 20_000;
    const activityPoster = posterCalls.find((data) => /AKTIVITÁSI/.test(data.kicker));
    check('az aktivitási plakát adatai: ★ Ursus kés, 100 pont, jegyek és meghívás', activityPoster?.prizeLabel === '★ Ursus Knife | Vanilla'
      && activityPoster.requirement === '100 pont' && /200 pont = 2 jegy · 300 pont = 3 jegy · meghívás: \+1 jegy/.test(activityPoster.requirementSub ?? '')
      && Boolean(activityPoster.prizeImage?.image), JSON.stringify({ ...activityPoster, prizeImage: Boolean(activityPoster?.prizeImage) }));
    let bad = 0;
    for (const data of posterCalls.slice(0, 3)) {
      if (!png(await giveawayCardModule.renderGiveawayPoster(data))) bad += 1; // eslint-disable-line no-await-in-loop
    }
    for (const data of winnerCardCalls.slice(0, 3)) {
      if (!png(await giveawayCardModule.renderGiveawayWinners(data))) bad += 1; // eslint-disable-line no-await-in-loop
    }
    const many = await giveawayCardModule.renderGiveawayWinners({
      prizeLabel: 'AK-47 | Redline', prizeImage: null, winners: [1, 2, 3, 4, 5].map((n) => ({ id: String(n), name: `Nyertes${n}`, avatar: null })), stats: [],
    });
    check('a valódi rajzoló minden képe érvényes PNG (plakát, nyertes-kártya, 5 nyertes, kép nélkül)', bad === 0 && png(many)
      && posterCalls.length >= 2 && winnerCardCalls.length >= 1, `${bad} hibás`);
    check('a nyeremény Steam-adatait a próbában (hálózat nélkül) próbálta lekérni, de a hiba nem állította meg', steamRequests.length > 0);
  });

  await section('AG15 a nyeremény a futó eventből jön: kép és ★ (Ursus kés helyett Desert Eagle | Printstream)', async () => {
    const prizeModule = require(src('services/eventPrize.js'));
    check('kés ★ jellel, pisztoly nélküle', prizeModule.prizeLabel('Ursus Knife | Vanilla') === '★ Ursus Knife | Vanilla'
      && prizeModule.prizeLabel('★ Ursus Knife | Vanilla') === '★ Ursus Knife | Vanilla'
      && prizeModule.prizeLabel('Desert Eagle | Printstream') === 'Desert Eagle | Printstream'
      && prizeModule.prizeLabel('Sport Gloves | Vice') === '★ Sport Gloves | Vice'
      && prizeModule.prizeLabel('AK-47 | Redline') === 'AK-47 | Redline');
    // Ismert nyereménynél nincs hálózati kérés: a kép a repóból jön.
    const realFetch = global.fetch;
    let fetches = 0;
    global.fetch = async () => { fetches += 1; throw new Error('a próbában nincs hálózat'); };
    try {
      const ursus = await prizeModule.loadPrizeImage('Ursus Knife | Vanilla');
      const deagle = await prizeModule.loadPrizeImage('Desert Eagle | Printstream');
      const deagleNoPipe = await prizeModule.loadPrizeImage('Desert Eagle Printstream');
      check('az ismert nyeremények képe betölt (a „|” nélküli névvel is), hálózat nélkül', Boolean(ursus?.image && deagle?.image && deagleNoPipe?.image) && fetches === 0, `fetch: ${fetches}`);
      check('a két kép különbözik (nem a kés marad)', ursus.image.width !== deagle.image.width || ursus.image.height !== deagle.image.height);
      const base = cardCalls[cardCalls.length - 1].data;
      const knifeCard = await eventCardModule.renderEventCard({ ...base, prize: 'Ursus Knife | Vanilla' });
      const deagleCard = await eventCardModule.renderEventCard({ ...base, prize: 'Desert Eagle | Printstream' });
      check('a /event kártya fejléce a nyereménytől függ', Buffer.isBuffer(deagleCard) && !deagleCard.equals(knifeCard));
      // Ismeretlen nyeremény, a Steam nem érhető el: a kártya kép nélkül is elkészül.
      const unknownCard = await eventCardModule.renderEventCard({ ...base, prize: 'AK-47 | Próbanyeremény' });
      check('ismeretlen nyereménynél, Steam nélkül is elkészül a kártya', Buffer.isBuffer(unknownCard) && unknownCard.length > 10_000);
    } finally {
      global.fetch = realFetch;
    }
    const text = eventAnnouncement.buildAnnouncement({ giveaway: { prize: 'Desert Eagle | Printstream' } }).components[0].toJSON();
    const flat = JSON.stringify(text);
    check('a felhívás nem ígér kést, nincs ★, és nincs Ursus-banner', /Desert Eagle \| Printstream/.test(flat) && !/★/.test(flat) && !/kést/.test(flat)
      && eventAnnouncement.buildAnnouncement({ giveaway: { prize: 'Desert Eagle | Printstream' } }).files.length === 0
      && eventAnnouncement.buildAnnouncement(null).files.length === 1, flat.slice(0, 300));
  });

  await section('AG17 egy indító parancs: a /nyereményjáték; más szobát csak admin választhat', async () => {
    const postsIn = (channel) => [...channel.messages.cache.values()].filter((message) => message.buttons().some((button) => button.customId?.startsWith('giveaway:join:')));
    const supporterBefore = postsIn(world.channel).length;
    const denied = world.command(command, host, { nyeremeny: 'Támogatói próba', idotartam: '1n', csatorna: world.channel });
    await env.advance(2000);
    await denied.done;
    check('Támogató nem választhat szobát: privát hibaüzenet, nincs poszt', /Más szobát csak admin választhat/.test(cardText(denied.replyMessage))
      && denied.replyMessage?.ephemeral === true && postsIn(world.channel).length === supporterBefore, cardText(denied.replyMessage));
    const boss = await member('Fonok', { ageDays: 900 });
    guild.members.cache.get(boss.id).permissions = { has: () => true };
    const chosen = world.command(command, boss, { nyeremeny: 'Admin próba', idotartam: '1n', csatorna: world.channel });
    await env.advance(2000);
    await chosen.done;
    const adminPost = postsIn(world.channel).find((message) => message.title() === 'Admin próba');
    check('admin a választott szobába indít', Boolean(adminPost) && chosen.replyMessage?.ephemeral === true, cardText(chosen.replyMessage));
    const plainCount = postsIn(giveawayChannel).length;
    const normal = world.command(command, boss, { nyeremeny: 'Admin alapból', idotartam: '1n' });
    await env.advance(2000);
    await normal.done;
    check('csatorna nélkül az adminnál is a nyereményjáték-szobába', postsIn(giveawayChannel).length === plainCount + 1
      && postsIn(giveawayChannel).some((message) => message.title() === 'Admin alapból'));
    const adminData = require(src('commands/admin.js')).data.toJSON();
    const group = adminData.options.find((option) => option.name === 'nyeremenyjatek');
    const subs = (group?.options ?? []).map((option) => option.name);
    check('az /admin nyereményjáték alatt nincs külön indítás (befejezés, újrasorsolás, jelentkezők marad)',
      !subs.includes('inditas') && ['befejezes', 'ujrasorsolas', 'jelentkezok'].every((name) => subs.includes(name)), subs.join(', '));
    const commandOptions = command.data.toJSON().options.map((option) => option.name);
    check('a /nyereményjáték-nak van csatorna opciója', commandOptions.includes('csatorna'), commandOptions.join(', '));
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
