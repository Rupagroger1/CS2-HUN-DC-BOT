// A közösségi 1v1 szerver (aréna) próbája kamu adatokkal: egy kamu CS2 játékszerver a gépen (UDP, 127.0.0.1), a valódi
// A2S-lekérdezés (src/services/a2sQuery.js), a valódi állapotfigyelő és kártya (src/services/arenaServer.js)
// és a weboldalnak küldött adat – memóriás adatbázissal, kamu Discorddal és virtuális órával. A data/ mappába nem ír.
//
//   node scripts/arena-test/arena.js
const dgram = require('node:dgram');
const { Collection, MessageFlags } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

// --- Kamu CS2 szerver (A2S) ---

const HEADER = Buffer.from([0xff, 0xff, 0xff, 0xff]);
const cstring = (text) => Buffer.concat([Buffer.from(String(text), 'utf8'), Buffer.from([0])]);
const u8 = (value) => Buffer.from([value & 0xff]);
const u16 = (value) => { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; };
const i32 = (value) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b; };
const f32 = (value) => { const b = Buffer.alloc(4); b.writeFloatLE(value); return b; };

function infoPayload(info) {
  return Buffer.concat([
    HEADER, u8(0x49), u8(17),
    cstring(info.name), cstring(info.map), cstring('cs2'), cstring('Counter-Strike 2'),
    u16(730), u8(info.players), u8(info.maxPlayers), u8(info.bots),
    u8('d'.charCodeAt(0)), u8('l'.charCodeAt(0)), u8(info.password ? 1 : 0), u8(1),
    cstring('1.41.2.3'),
    // EDF: port (0x80) + kulcsszavak (0x20)
    u8(0x80 | 0x20), u16(info.port), cstring('arena,1v1,hun'),
  ]);
}

function playersPayload(players) {
  return Buffer.concat([
    HEADER, u8(0x44), u8(players.length),
    ...players.flatMap((player) => [u8(0), cstring(player.name), i32(player.score), f32(player.seconds)]),
  ]);
}

class FakeCs2Server {
  constructor() {
    this.socket = dgram.createSocket('udp4');
    this.challenge = Buffer.from([0x12, 0x34, 0x56, 0x78]);
    this.info = { name: 'CS2 HUN | 1v1 Aréna', map: 'aim_redline_fp', players: 3, maxPlayers: 20, bots: 1, password: false, port: 27015 };
    this.players = [
      { name: 'Kovács Bence', score: 12, seconds: 1500.5 },
      { name: 'BOT Ringo', score: 0, seconds: 30 },
      { name: '', score: 0, seconds: 2 },
    ];
    this.mode = 'normal'; // normal | silent | garbage
    this.splitPlayers = false;
    this.requests = [];
  }

  start() {
    return new Promise((resolve) => {
      this.socket.on('message', (message, remote) => this.handle(message, remote));
      this.socket.bind(0, '127.0.0.1', () => resolve(this.socket.address().port));
    });
  }

  send(buffer, remote) { this.socket.send(buffer, remote.port, remote.address); }

  handle(message, remote) {
    const type = message.readUInt8(4);
    this.requests.push(type);
    if (this.mode === 'silent') return;
    if (this.mode === 'garbage') { this.send(Buffer.from('nem A2S válasz'), remote); return; }
    const challengeResponse = Buffer.concat([HEADER, u8(0x41), this.challenge]);
    if (type === 0x54) {
      const given = message.subarray(5 + 'Source Engine Query\0'.length);
      if (!given.equals(this.challenge)) { this.send(challengeResponse, remote); return; }
      this.send(infoPayload(this.info), remote);
      return;
    }
    if (type === 0x55) {
      if (!message.subarray(5, 9).equals(this.challenge)) { this.send(challengeResponse, remote); return; }
      const whole = playersPayload(this.players);
      if (!this.splitPlayers) { this.send(whole, remote); return; }
      // Két csomagban, fordított sorrendben (a valódi hálózaton is felcserélődhetnek).
      const half = Math.ceil(whole.length / 2);
      const parts = [whole.subarray(0, half), whole.subarray(half)];
      const packet = (index) => Buffer.concat([Buffer.from([0xfe, 0xff, 0xff, 0xff]), i32(77), u8(2), u8(index), u16(1248), parts[index]]);
      this.send(packet(1), remote);
      this.send(packet(0), remote);
    }
  }

  close() { this.socket.close(); }
}

// Valódi hálózati várakozás a virtuális óra mellett: a UDP-csomagok a valódi eseménysoron jönnek.
// Az állapotkártya képe (2026-12-01) valódi időben rajzolódik: ha épp készül, megvárjuk (a rajzolás nem használ időzítőt).
let cardRendering = () => null;
const tickReal = async () => {
  await new Promise((resolve) => { setImmediate(resolve); });
  const pending = cardRendering();
  if (pending) await Promise.resolve(pending).catch(() => {});
};
async function settle(promise) {
  let done = false;
  let value;
  let error;
  promise.then((result) => { done = true; value = result; }, (failure) => { done = true; error = failure; });
  for (let i = 0; i < 20000 && !done; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await tickReal();
  }
  if (!done) throw new Error('a lekérdezés nem fejeződött be');
  if (error) throw error;
  return value;
}

(async () => {
  const env = await boot({ seed: 7 });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const a2s = require(src('services/a2sQuery.js'));
  const { ArenaServerService } = require(src('services/arenaServer.js'));
  const database = require(src('database.js'));
  world.client.guilds = { cache: new Collection([[world.guild.id, world.guild]]) };
  const statusChannel = world.addChannel('1v1-szerver');
  const warnings = () => env.consoleLines.filter((line) => line.level === 'warn').map((line) => line.text);

  const server = new FakeCs2Server();
  const port = await server.start();
  const address = { host: '127.0.0.1', port };

  await section('A1 a szerver címének értelmezése', async () => {
    const parse = a2s.parseServerAddress;
    check('IP és port', JSON.stringify(parse('1.2.3.4:27016')) === JSON.stringify({ host: '1.2.3.4', port: 27016 }));
    check('port nélkül az alap 27015', parse('1.2.3.4')?.port === 27015);
    check('domainnév', parse('arena.cs2hun.hu:27015')?.host === 'arena.cs2hun.hu');
    check('IPv6 szögletes zárójellel', parse('[2001:db8::1]:27020')?.host === '2001:db8::1' && parse('[2001:db8::1]:27020')?.port === 27020);
    check('hibás port elutasítva', parse('1.2.3.4:99999') === null && parse('1.2.3.4:abc') === null);
    check('üres és szemét elutasítva', parse('') === null && parse('   ') === null && parse('http://valami') === null && parse('a b:1') === null);
    check('a konzolba írható alak', a2s.formatServerAddress({ host: '2001:db8::1', port: 27020 }) === '[2001:db8::1]:27020'
      && a2s.formatServerAddress({ host: '1.2.3.4', port: 27015 }) === '1.2.3.4:27015');
  });

  await section('A2 A2S-lekérdezés a kamu CS2 szervertől (challenge-dzsel)', async () => {
    const info = await settle(a2s.queryInfo(address));
    check('név, pálya, létszám', info.name === 'CS2 HUN | 1v1 Aréna' && info.map === 'aim_redline_fp' && info.players === 3 && info.maxPlayers === 20 && info.bots === 1, JSON.stringify(info));
    check('jelszó, port és kulcsszavak', info.passwordProtected === false && info.port === 27015 && info.keywords === 'arena,1v1,hun', JSON.stringify(info));
    check('a challenge után kétszer kérdezett', server.requests.filter((type) => type === 0x54).length === 2, JSON.stringify(server.requests));
    const players = await settle(a2s.queryPlayers(address));
    check('három játékos jött vissza', players.length === 3, JSON.stringify(players));
    check('név, pont és idő', players[0].name === 'Kovács Bence' && players[0].score === 12 && players[0].durationSeconds === 1500, JSON.stringify(players[0]));
    server.splitPlayers = true;
    const split = await settle(a2s.queryPlayers(address));
    server.splitPlayers = false;
    check('két csomagos (felcserélt sorrendű) válasz összerakva', JSON.stringify(split) === JSON.stringify(players), JSON.stringify(split));
  });

  await section('A3 hibák: nem válaszol, szemét válasz', async () => {
    server.mode = 'silent';
    const pending = a2s.queryInfo(address, { timeoutMs: 3000 }).then(() => null, (error) => error);
    await env.advance(3001);
    const timeoutError = await settle(pending);
    check('időtúllépés A2SError-ral', timeoutError?.name === 'A2SError' && timeoutError.code === 'timeout', String(timeoutError));
    server.mode = 'garbage';
    const garbage = await settle(a2s.queryInfo(address).then(() => null, (error) => error));
    check('szemét válasz: hibás formátum', garbage?.code === 'malformed', String(garbage));
    server.mode = 'normal';
  });

  // Az állapotfigyelő a valódi A2S-lekérdezéssel, a kamu szerverrel.
  const realQueries = { info: 0, players: 0, failNext: 0 };
  const queryInfo = async (target, options) => {
    realQueries.info += 1;
    if (realQueries.failNext > 0) {
      realQueries.failNext -= 1;
      throw new a2s.A2SError('timeout', 'A szerver nem válaszolt időben.');
    }
    return settle(a2s.queryInfo(target, options));
  };
  const queryPlayers = async (target, options) => {
    realQueries.players += 1;
    return settle(a2s.queryPlayers(target, options));
  };

  await section('A4 beállítás nélkül: nincs lekérdezés, a nézet a „hamarosan” kártya', async () => {
    const idle = new ArenaServerService(world.client, { guildId: world.guild.id, address: '', statusChannelId: statusChannel.id, queryInfo, queryPlayers });
    world.client.arenaServer = idle;
    idle.init();
    check('nem indít időzítőt', !idle.timer && !idle.firstRunTimer);
    check('nincs weboldal-adat', idle.toSnapshot() === null);
    const view = idle.buildView();
    const text = view.embeds[0].toJSON().description ?? '';
    check('a hamarosan-szöveg', /hamarosan indul/.test(text), text);
    check('nincs csatlakozás gomb', view.components.length === 0);
    check('a lekérdezés nem futott', realQueries.info === 0);
    const invalid = new ArenaServerService(world.client, { guildId: world.guild.id, address: 'nem egy cím!', queryInfo, queryPlayers });
    invalid.init();
    check('érvénytelen cím: kikapcsolva marad', !invalid.configured && !invalid.timer && !invalid.firstRunTimer);
  });

  await section('A4b induláskor nincs konzolsor, akkor sem, ha a szerver épp nem fut', async () => {
    let up = false;
    const quiet = new ArenaServerService(world.client, {
      guildId: world.guild.id,
      address: `127.0.0.1:${port}`,
      queryInfo: async () => { if (!up) throw new a2s.A2SError('timeout', 'A szerver nem válaszolt időben.'); return { name: 'x', map: null, players: 0, bots: 0, maxPlayers: 10 }; },
      queryPlayers: async () => [],
    });
    const before = env.consoleLines.length;
    quiet.init();
    quiet.stop();
    await quiet.refresh();
    check('a szerver offline', quiet.getStatus().state === 'offline');
    up = true;
    await quiet.refresh();
    check('majd online', quiet.getStatus().state === 'online');
    check('közben semmi nem került a konzolra', env.consoleLines.length === before, JSON.stringify(env.consoleLines.slice(before)));
    up = false;
    await quiet.refresh();
    await quiet.refresh();
    check('a futás közbeni leállás viszont igen', env.consoleLines.slice(before).filter((line) => line.text.includes('nem válaszol')).length === 1);
    env.consoleLines.length = before; // a későbbi szakaszok a saját soraikat számolják
  });

  const arena = new ArenaServerService(world.client, {
    guildId: world.guild.id,
    address: `127.0.0.1:${port}`,
    statusChannelId: statusChannel.id,
    intervalMs: 60_000,
    queryInfo,
    queryPlayers,
  });
  world.client.arenaServer = arena;
  cardRendering = () => arena.cardRendering;
  const card = () => [...statusChannel.messages.cache.values()].filter((message) => !message.deleted);
  // A kártya 2026-12-05 óta Components V2-es doboz: egy „rész” a **Név** sorral kezdődő szövegdoboz, a név utáni sorok.
  const textDisplays = (message) => {
    const found = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === 10 && node.content) found.push(node.content);
      for (const child of node.components ?? []) walk(child);
    };
    for (const node of message?.components ?? []) walk(node);
    return found;
  };
  const cardField = (message, name) => {
    const block = textDisplays(message).find((content) => content.startsWith(`**${name}`));
    return block ? block.split('\n').slice(1).join('\n') : null;
  };
  const mediaUrls = (message) => {
    const found = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === 12) for (const item of node.items ?? []) found.push(item.media?.url);
      for (const child of node.components ?? []) walk(child);
    };
    for (const node of message?.components ?? []) walk(node);
    return found;
  };

  await section('A5 az állapotkártya kikerül és frissül', async () => {
    arena.init();
    check('az első lekérdezés 15 mp-cel az indulás után', Boolean(arena.firstRunTimer));
    await env.advance(15_000);
    await env.until(async () => { await tickReal(); return card().length === 1 && !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const [message] = card();
    const text = message?.text() ?? '';
    check('egy kártya a csatornában', card().length === 1);
    check('online, pálya (olvasható névvel: aim_redline_fp → Redline), létszám (bot nélkül), emoji nélkül', /\*\*Online\*\* · Redline · 2 \/ 20 játékos \(\+1 bot\)/.test(text)
      && !/aim_redline_fp/.test(text) && !/\p{Extended_Pictographic}/u.test(text), text);
    // 2026-12-04: kép nélküli, letisztult kártya (a tulajdonos kérése); 2026-12-05-től egyetlen Components V2-es doboz, mint
    // a bejelentések, a verseny végéig felül a verseny bannerével: ugyanaz a PNG csatolmányként, mint a felhívásban (a weboldalról
    // behúzott JPG a tulajdonos szerint rosszabb minőségű volt).
    const top = (message?.components ?? [])[0] ?? {};
    const files = [...(message?.attachments?.values() ?? [])];
    const bannerName = files[0]?.name ?? '';
    check('egyetlen V2-es doboz embed nélkül: felül a banner csatolt PNG-ként, alatta a cím', message.v2 === true
      && message.embedJson.length === 0 && (message.components ?? []).length === 1 && top.type === 17
      && top.components?.[0]?.type === 12 && files.length === 1 && /^arena-verseny-[0-9a-f]{10}\.png$/.test(bannerName)
      && mediaUrls(message).join() === `attachment://${bannerName}`
      && textDisplays(message)[0]?.startsWith('## CS2 HUN 1V1 ARÉNA'),
      JSON.stringify({ files, components: message?.components }).slice(0, 400));
    {
      const { BANNER_PATH } = require(src('services/arenaLaunchAnnouncement.js'));
      const sent = arena.buildCardPayload();
      const data = sent.files[0]?.attachment;
      check('a csatolt kép a felhívás bannere (3840×1500-as PNG)', Buffer.isBuffer(data) && data.equals(require('node:fs').readFileSync(BANNER_PATH))
        && data.readUInt32BE(16) === 3840 && data.readUInt32BE(20) === 1500);
      const realNow = arena.now;
      arena.now = () => Date.parse('2026-12-27T00:00:00+01:00');
      const after = arena.buildCardPayload(arena.getStatus(), { existing: message });
      arena.now = realNow;
      check('a verseny vége (dec. 26. 23:59) után a banner magától lekerül (a csatolmánnyal együtt)', !JSON.stringify(after.components).includes('attachment://')
        && after.files.length === 0 && after.attachments.length === 0 && arena.contestBanner(Date.parse('2026-12-26T23:58:00+01:00')) !== null);
    }
    const head = top.components?.find((part) => part.type === 10);
    check('a kártyán a cím mellett nincs logó, a /szerver nézetén marad', head?.content?.startsWith('## CS2 HUN 1V1 ARÉNA') && !JSON.stringify(top).includes('logo-512')
      && arena.buildView().embeds[0].toJSON().thumbnail?.url === 'https://cs2hun.hu/img/1v1/logo-512.png'
      && require('node:fs').existsSync(require('node:path').join(__dirname, '../../website/public/img/1v1/logo-512.png')), JSON.stringify(head).slice(0, 300));
    const playing = cardField(message, 'Most a szerveren') ?? '';
    check('a fent lévők pont szerint, a még csatlakozó (üres nevű) nélkül', /^`1\.` Kovács Bence · \*\*12\*\* pont/.test(playing)
      && playing.split('\n').length === 2, playing);
    // 2026-12-05 óta lábléc nélkül (a tulajdonos: „ezt a részt töröld, nem kell”).
    check('csatlakozás mezőben a konzolparancs, lábléc nélkül', /connect 127\.0\.0\.1:\d+/.test(cardField(message, 'Csatlakozás') ?? '')
      && !message.embedJson[0]?.footer && !message.embedJson[0]?.timestamp, JSON.stringify(message.embedJson[0]));
    check('a konzolparancs a címmel', text.includes(`connect 127.0.0.1:${port}`), text);
    const buttons = message?.buttons() ?? [];
    check('két link gomb (Csatlakozás, Toplista: a weboldal külön 1v1-toplistája)', buttons.length === 2
      && buttons[0].url === 'https://cs2hun.hu/1v1#csatlakozas'
      && buttons[1].label === 'Toplista' && buttons[1].url === 'https://cs2hun.hu/1v1-toplista', JSON.stringify(buttons));
    const state = await database.getJsonState(`arena_status_card:${world.guild.id}`);
    check('a kártya azonosítója elmentve', state?.messageId === message?.id && state.channelId === statusChannel.id, JSON.stringify(state));

    const editsBefore = message.history.length;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return realQueries.info >= 2 && !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('változás nélkül nem szerkeszt', message.history.length === editsBefore, String(message.history.length));

    server.players[0].score = 15;
    server.players.push({ name: '**Admin** @everyone `x`', score: 20, seconds: 61 });
    server.info.players = 4;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return message.history.length > editsBefore && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const updated = message.text();
    check('változáskor ugyanaz az üzenet frissül', card().length === 1 && message.history.length === editsBefore + 1, String(message.history.length));
    const keptFiles = [...message.attachments.values()];
    check('szerkesztéskor a banner nem töltődik fel újra: ugyanaz a csatolmány marad', keptFiles.length === 1 && keptFiles[0].id === files[0]?.id
      && mediaUrls(message).join() === `attachment://${bannerName}`, JSON.stringify(keptFiles));
    const updatedPlaying = cardField(message, 'Most a szerveren') ?? '';
    check('az új sorrend és pontszám; a név formázása kikapcsolva, említés nincs', /^`1\.` \\\*\\\*Admin\\\*\\\* @everyone 'x' · \*\*20\*\* pont/.test(updatedPlaying)
      && /`2\.` Kovács Bence · \*\*15\*\* pont/.test(updatedPlaying) && !/\*\*Admin\*\*(?!\\)/.test(updated), updatedPlaying);

    // Ha a Discord a megtartott csatolmányra hivatkozó szerkesztést elutasítaná (Invalid Form Body), egyszer újrafeltölti.
    world.failApi('edit', { times: 1, code: 50035, status: 400, message: 'Invalid Form Body' });
    server.players[0].score = 14;
    const editsMid = message.history.length;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return message.history.length > editsMid && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const reFiles = [...message.attachments.values()];
    check('elutasított megtartásnál újrafeltöltés: egy (új) banner-csatolmány, a kártya frissült', reFiles.length === 1 && reFiles[0].id !== files[0]?.id
      && reFiles[0].name === bannerName && /\*\*14\*\* pont/.test(message.text()) && card().length === 1
      && warnings().some((line) => line.includes('újrafeltöltés')), JSON.stringify({ reFiles, warnings: warnings() }));
  });

  await section('A6 egy elveszett válasz még nem offline, kettő már igen', async () => {
    const [message] = card();
    realQueries.failNext = 1;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('egy hiba után még online', arena.getStatus().state === 'online' && /Online/.test(message.text()));
    realQueries.failNext = 2;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return /Offline/.test(message.text()) && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('két egymás utáni hiba után offline', arena.getStatus().state === 'offline' && /Offline/.test(message.text()), message.text());
    check('az utoljára elérhető ideje', /Utoljára elérhető: <t:\d+:R>/.test(message.text()));
    check('egy figyelmeztetés a konzolon', warnings().filter((line) => line.includes('nem válaszol')).length === 1, JSON.stringify(warnings()));
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return /Online/.test(message.text()) && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('helyreálláskor újra online', arena.getStatus().state === 'online' && /Online/.test(message.text()));
  });

  await section('A7 törölt kártya helyett új, Discord-hiba után helyreáll', async () => {
    const [old] = card();
    old.markDeleted();
    server.players[0].score = 16;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return card().length === 1 && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const [fresh] = card();
    check('új kártya került ki', Boolean(fresh) && fresh.id !== old.id);
    const state = await database.getJsonState(`arena_status_card:${world.guild.id}`);
    check('az új azonosító elmentve', state?.messageId === fresh?.id);

    world.failApi('edit', { times: 1 });
    server.players[0].score = 17;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('a hiba egy figyelmeztetés', warnings().filter((line) => line.includes('állapotkártya nem frissíthető')).length === 1, JSON.stringify(warnings()));
    await env.advance(60_000);
    const historyBefore = fresh.history.length;
    await env.until(async () => { await tickReal(); return fresh.history.length > historyBefore && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('a következő körben frissül', fresh.history.length > historyBefore && /\*\*17\*\* pont/.test(fresh.text()) && card().length === 1);

    // 2026-12-04: egy átmeneti hiba után új kártya ment ki, a régi tovább frissült – két kártya. Most átmeneti hibánál nem
    // küld újat, és indításkor a bot korábbi kártyái lekerülnek.
    world.failApi('fetch', { times: 1 });
    server.players[0].score = 18;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return !arena.inflight && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('átmeneti lekérési hibánál nem küld új kártyát', card().length === 1 && card()[0].id === fresh.id, String(card().length));
    await env.advance(60_000);
    const before18 = fresh.history.length;
    await env.until(async () => { await tickReal(); return /\*\*18\*\* pont/.test(fresh.text()) && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('a hiba után ugyanazt a kártyát frissíti', /\*\*18\*\* pont/.test(fresh.text()) && fresh.history.length > before18 && card().length === 1);
    const stray = await statusChannel.send(arena.buildCardPayload());
    check('(próba) egy ottfelejtett második kártya a csatornában', card().length === 2 && card().some((m) => m.id === stray.id));
    arena.strayChecked = false;
    server.players[0].score = 19;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return card().length === 1 && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('indítás után az ottfelejtett kártya lekerül, a nyilvántartott marad', card().length === 1 && card()[0].id === fresh.id && stray.deleted, String(card().length));

    // 2026-12-04: valaki a „beágyazások eltávolítása” gombbal elrejtette az embedet (csak a gombok látszottak).
    let unsuppressed = null;
    Object.defineProperty(fresh, 'flags', { configurable: true, get: () => ({ has: () => unsuppressed === null }) });
    fresh.suppressEmbeds = async (value) => { unsuppressed = value; };
    server.players[0].score = 21;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return unsuppressed !== null && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('az elrejtett embed a következő frissítésnél visszakapcsol', unsuppressed === false && card().length === 1, String(unsuppressed));
    delete fresh.flags;

    // A régebbi kinézetű (változat nélkül mentett) kártya egyszer lekerül, és egy új, teljes kártya megy ki helyette.
    const { setJsonState } = require(src('database.js'));
    const saved = await database.getJsonState(`arena_status_card:${world.guild.id}`);
    check('(próba) a mentett kártyán ott a kinézet változata', Number.isInteger(saved?.layout), JSON.stringify(saved));
    await setJsonState(`arena_status_card:${world.guild.id}`, { channelId: saved.channelId, messageId: saved.messageId, postedAt: saved.postedAt });
    server.players[0].score = 22;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return fresh.deleted && card().length === 1 && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const reposted = card()[0];
    const savedAgain = await database.getJsonState(`arena_status_card:${world.guild.id}`);
    check('régi kinézetnél a kártya újra kimegy: a régi törölve, egy új van kint', fresh.deleted && card().length === 1 && reposted.id !== fresh.id
      && savedAgain?.messageId === reposted.id && savedAgain?.layout === saved.layout, String(card().length));
    check('az újraküldött kártyán ott a teljes doboz (felül a verseny bannere)', mediaUrls(reposted).length === 1 && /Csatlakozás/.test(reposted.text()) && /Most a szerveren/.test(reposted.text()), String(reposted.embeds?.length));
    server.players[0].score = 23;
    await env.advance(60_000);
    const repostedHistory = reposted.history.length;
    await env.until(async () => { await tickReal(); return reposted.history.length > repostedHistory && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('utána már ugyanazt az új kártyát frissíti', card().length === 1 && card()[0].id === reposted.id && /\*\*23\*\* pont/.test(reposted.text()));

    // 2026-12-16: az ELO-magyarázat (services/arenaEloGuide.js) a kártya fölött áll (a tulajdonos: „ez után jöjjön csak a
    // CS2 HUN 1V1 ARÉNA rész”). Ha a magyarázat újabb (alatta van), a kártya egyszer újra kimegy alá.
    const eloGuide = require(src('services/arenaEloGuide.js'));
    const guideKey = `arena_elo_guide:${world.guild.id}`;
    const guidePosted = await eloGuide.ensureGuide({ guilds: world.client.guilds, arenaServer: arena }, { env: {} });
    const guideMessage = statusChannel.messages.cache.get(guidePosted.messageId);
    const cardsOnly = () => card().filter((m) => m.id !== guideMessage?.id);
    check('(próba) az ELO-magyarázat a kártya alá került ki', guidePosted.status === 'posted' && Boolean(guideMessage)
      && BigInt(guideMessage.id) > BigInt(reposted.id), JSON.stringify(guidePosted));
    server.players[0].score = 24;
    await env.advance(60_000);
    await env.until(async () => { await tickReal(); return reposted.deleted && cardsOnly().length === 1 && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const underGuide = cardsOnly()[0];
    const savedUnder = await database.getJsonState(`arena_status_card:${world.guild.id}`);
    check('ha az ELO-magyarázat alatta van, a kártya újra kimegy alá: a régi törölve, egy kártya, a magyarázat marad fölötte',
      reposted.deleted && cardsOnly().length === 1 && BigInt(underGuide.id) > BigInt(guideMessage.id) && !guideMessage.deleted
      && savedUnder?.messageId === underGuide.id && /\*\*24\*\* pont/.test(underGuide.text()), String(cardsOnly().length));
    server.players[0].score = 25;
    await env.advance(60_000);
    const underHistory = underGuide.history.length;
    await env.until(async () => { await tickReal(); return underGuide.history.length > underHistory && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    check('utána nem küldi újra (nincs körbe-körbe): ugyanazt a kártyát frissíti', cardsOnly().length === 1 && cardsOnly()[0].id === underGuide.id
      && /\*\*25\*\* pont/.test(underGuide.text()) && !guideMessage.deleted);
    // 2026-12-16: „Küld újra mind a kettőt mert nem szeretném hogy azt írja hogy módosítva”: ha a magyarázat változik, nem
    // szerkesztődik, hanem újra kimegy (a régi törlődik), és utána a kártya is újra kimegy alá.
    const savedGuide = await database.getJsonState(guideKey);
    await setJsonState(guideKey, { ...savedGuide, version: 'regi-valtozat' });
    const guideEdits = guideMessage.history.length;
    const resent = await eloGuide.ensureGuide({ guilds: world.client.guilds, arenaServer: arena }, { env: {} });
    const newGuide = statusChannel.messages.cache.get(resent.messageId);
    const cardsNow = () => card().filter((m) => m.id !== newGuide?.id);
    check('változott magyarázat: új üzenetként megy ki (nem „módosítva”), a régi törölve',
      resent.status === 'reposted' && guideMessage.deleted && Boolean(newGuide) && !newGuide.deleted && guideMessage.history.length === guideEdits
      && BigInt(newGuide.id) > BigInt(underGuide.id), JSON.stringify(resent));
    await arena.updateCard({ force: true });
    await env.until(async () => { await tickReal(); return underGuide.deleted && cardsNow().length === 1 && !arena.cardInflight; }, { maxMs: 5_000, stepMs: 10 });
    const finalCard = cardsNow()[0];
    check('utána a kártya is újra kimegy, az új magyarázat alá: sorrendben magyarázat, kártya',
      underGuide.deleted && cardsNow().length === 1 && BigInt(finalCard.id) > BigInt(newGuide.id) && !newGuide.deleted
      && (await database.getJsonState(`arena_status_card:${world.guild.id}`))?.messageId === finalCard.id, String(cardsNow().length));
    // Takarítás a további lépésekhez: a magyarázat le, a jelző „törölve”.
    newGuide.markDeleted();
    await setJsonState(guideKey, { removed: true });
    check('(próba) törölt magyarázatnál a kártya nem mozdul', !(await arena.guideBelow(world.guild.id, statusChannel.id, '1')));
  });

  await section('A8b játékosnevek: link és meghívó nem kerül a kártyára', async () => {
    const { _internal } = require(src('services/arenaServer.js'));
    const masked = 'Játékos (link a névben)';
    check('discord.gg meghívó', _internal.cleanName('Gyere discord.gg/abc') === masked);
    check('https link', _internal.cleanName('https://csalo.example') === masked);
    check('szóközzel trükközve', _internal.cleanName('discord . gg/abc') === masked);
    check('sima név marad', _internal.cleanName('Kovács Bence') === 'Kovács Bence');
    const formatted = _internal.cleanName('**x**\u200b\u202e');
    check('formázás kiemelve, láthatatlan karakter eltávolítva', formatted === '\\*\\*x\\*\\*', formatted);
    check('üres név (még csatlakozik) kimarad', _internal.cleanName(' \u200b ') === '');
  });

  await section('A9 a weboldalnak: létszám és pálya, játékosnevek nélkül', async () => {
    const snapshot = arena.toSnapshot();
    check('cím, állapot, pálya, létszám', snapshot?.address === `127.0.0.1:${port}` && snapshot.state === 'online' && snapshot.map === 'aim_redline_fp' && snapshot.players === 3 && snapshot.maxPlayers === 20, JSON.stringify(snapshot));
    check('olvasható pályanév a weboldalnak', snapshot?.mapLabel === 'Redline', JSON.stringify(snapshot));
    const { mapLabel } = require(src('services/arenaMapNames.js'));
    check('pályanevek: az ismertek saját nevükkel (a trágár belső név helyett is), a többi tisztítva',
      mapLabel('forgottenyard_arenas') === 'Forgotten Yard' && mapLabel('am_minecraft_pierdolnik') === 'Minecraft'
      && mapLabel('am_new_map_p') === 'New Map' && mapLabel('de_dust2') === 'Dust 2' && mapLabel('am_must2_kat') === 'Must 2'
      && mapLabel('') === null && mapLabel('workshop/3148936897/am_winterbound') === 'Winterbound');
    check('játékosnév nincs benne', !JSON.stringify(snapshot).includes('Kovács'));
    const { WebsiteSyncService } = require(src('services/websiteSync.js'));
    const pushes = [];
    global.fetch = async (url, init) => {
      pushes.push(JSON.parse(init.body));
      return { ok: true, status: 200, text: async () => '' };
    };
    const guild = world.guild;
    guild.memberCount = 10;
    guild.vanityURLCode = null;
    guild.afkChannelId = null;
    guild.voiceStates = { cache: new Map() };
    guild.members.fetch = async () => guild.members.cache;
    world.client.guilds.fetch = async () => ({ approximatePresenceCount: 5 });
    const sync = new WebsiteSyncService(world.client, { guildId: guild.id, url: 'https://cs2hun.test/api/push', token: 'kamu-token' });
    await sync.runOnce();
    check('a feltöltésben ott az 1v1 szerver', pushes.at(-1)?.arena?.state === 'online' && pushes.at(-1).arena.players === 3, JSON.stringify(pushes.at(-1)?.arena));
    world.client.arenaServer = null;
    await sync.runOnce();
    check('1v1 szerver nélkül null', pushes.at(-1)?.arena === null);
    world.client.arenaServer = arena;
  });

  await section('A10 foglalt helyek, látott pályák, következő szezon (a weboldalnak)', async () => {
    const { formatPlayerCount, _internal, arenaPromoText } = require(src('services/arenaServer.js'));
    // A bot állapotszövege (2026-12-01, a tulajdonos kérése: az 1v1 Aréna IP-címét kell promózni).
    const promo = (info, state = 'online') => arenaPromoText('136.243.151.176:60500', { state, info });
    check('állapotszöveg: üres, nem elérhető vagy ismeretlen szervernél a név és a cím',
      arenaPromoText('136.243.151.176:60500') === '1v1 Aréna · 136.243.151.176:60500'
      && promo({ players: 1, bots: 1, maxPlayers: 20 }) === '1v1 Aréna · 136.243.151.176:60500'
      && promo(null, 'offline') === '1v1 Aréna · 136.243.151.176:60500');
    check('állapotszöveg: fent lévőknél a létszám is (a bot nem számít), foglalt hellyel sem több a maximumnál',
      promo({ players: 6, bots: 1, maxPlayers: 20 }) === '1v1 · 5/20 · 136.243.151.176:60500'
      && promo({ players: 22, bots: 1, maxPlayers: 20 }) === '1v1 · 20/20 · 136.243.151.176:60500'
      && promo({ players: 5, bots: 0, maxPlayers: 0 }) === '1v1 · 5 online · 136.243.151.176:60500');
    check('állapotszöveg: a leghosszabb is belefér a taglista egy sorába (legfeljebb 35 karakter)',
      promo({ players: 20, bots: 0, maxPlayers: 20 }).length <= 35);
    check('állapotszöveg: cím nélkül vagy hibás címnél nincs (marad az évszakos)', arenaPromoText('') === null && arenaPromoText('nem egy cím!') === null);
    check('létszám: a nyilvános helyeken belül változatlan', formatPlayerCount(14, 20) === '14 / 20' && formatPlayerCount(20, 20) === '20 / 20');
    check('létszám: foglalt helyen „20 / 20 (+1 foglalt helyen)”, nem „21 / 20”', formatPlayerCount(21, 20) === '20 / 20 (+1 foglalt helyen)', formatPlayerCount(21, 20));
    check('létszám: ismeretlen adatnál „– / –”', formatPlayerCount(null, 20) === '– / –');
    // 2026-12-04: a TAB aréna szerint rendezve; a plugin pontszáma 1000 − aréna (ArenaScoreboard.cs).
    check('kártya: az aréna szerinti pontszám „Aréna N” (999 → Aréna 1), a régi pontszám marad, 0-nál semmi',
      _internal.playerScoreLabel(999) === 'Aréna 1' && _internal.playerScoreLabel(988) === 'Aréna 12'
      && _internal.playerScoreLabel(46) === '**46** pont' && _internal.playerScoreLabel(0) === null
      && _internal.arenaOfScore(1000) === null && _internal.arenaOfScore(900) === null && _internal.arenaOfScore(901) === 99);
    check('pályakulcs: Workshop-útvonal nélkül, kisbetűvel; szemét nem', _internal.mapKey('workshop/3148936897/AM_Winterbound') === 'am_winterbound'
      && _internal.mapKey('') === null && _internal.mapKey('<b>x</b>') === null && _internal.mapKey('a b') === null && _internal.mapKey('x'.repeat(65)) === null);

    // A Discord-kártya foglalt helyen.
    server.info = { ...server.info, players: 22, bots: 1, maxPlayers: 20 };
    arena.stop();
    await settle(arena.refresh());
    const view = arena.buildView();
    const text = view.embeds.at(-1).data.description;
    check('a kártyán „20 / 20 (+1 foglalt helyen)”', text.includes('20 / 20 (+1 foglalt helyen)') && !text.includes('21 / 20'), text.split('\n').find((line) => line.includes('Játékosok')));

    // Látott pályák: pályaváltáskor egyszer ír az adatbázisba, a lista név szerint, egy név egyszer.
    await arena.mapNoting;
    const { getJsonState } = require(src('database.js'));
    const stored = await getJsonState('arena_map_history');
    check('a futó pálya bekerült az adatbázisba', Boolean(stored?.maps?.aim_redline_fp), JSON.stringify(stored));
    const start = Date.now();
    for (const [index, map] of ['workshop/3148936897/am_winterbound', 'forgottenyard_arenas', 'am_minecraft_pierdolnik', 'am_minecraft_p', 'am_minecraft_p'].entries()) {
      await env.advance(15 * 60_000 * (index + 1));
      server.info = { ...server.info, map };
      await settle(arena.refresh());
      await arena.mapNoting;
    }
    const maps = arena.recentMaps();
    const labels = maps.map((entry) => entry.label);
    check('a lista: név szerint, a két „Minecraft” egyszer', JSON.stringify(labels) === JSON.stringify(['Forgotten Yard', 'Minecraft', 'Redline', 'Winterbound']), JSON.stringify(labels));
    check('a „Minecraft” a legutóbb látott változat', maps.find((entry) => entry.label === 'Minecraft')?.name === 'am_minecraft_p', JSON.stringify(maps));
    check('a futó pálya utolsó látása a mostani lekérdezés', maps.find((entry) => entry.label === 'Minecraft')?.lastSeenAt === arena.status.checkedAt);
    const again = await getJsonState('arena_map_history');
    check('a mentett lista az összes látott pályát tartalmazza', Object.keys(again?.maps ?? {}).length === 5, JSON.stringify(Object.keys(again?.maps ?? {})));

    // Újraindítás után az adatbázisból tölti vissza.
    const { ArenaServerService } = require(src('services/arenaServer.js'));
    const restarted = new ArenaServerService(world.client, { address: `127.0.0.1:${port}` });
    await settle(restarted.refresh());
    await restarted.mapNoting;
    check('újraindítás után is megvan a lista', restarted.recentMaps().length === 4, JSON.stringify(restarted.recentMaps()));
    restarted.stop();

    // 30 nap után a régóta nem látott pálya kikerül.
    await env.advance(31 * 24 * 3_600_000);
    server.info = { ...server.info, map: 'am_blackline' };
    await settle(arena.refresh());
    await arena.mapNoting;
    check('30 napnál régebben látott pálya kikerül', JSON.stringify(arena.recentMaps().map((entry) => entry.label)) === JSON.stringify(['Blackline']), JSON.stringify(arena.recentMaps()));
    check('(a próba kezdete óta telt idő)', Date.now() > start);
    check('pályalista nélkül a lista a látott pályákból jön', arena.mapsFromRotation() === false);

    // A szerver pályalistája (2026-12-08): ha a plugin elküldte, csak ezek a pályák, az utolsó látással (ha volt).
    check('üres vagy hibás pályalista: elutasítva', await arena.noteRotation([]) === false && await arena.noteRotation('x') === false
      && await arena.noteRotation([{ name: '<b>' }]) === false && arena.mapsFromRotation() === false);
    const rotation = [
      { name: 'AM_Blackline', id: '3100000001' }, { name: 'am_blackline', id: '3100000009' }, { name: 'am_new_map', id: 'nem szám' },
      { name: 'redline', id: '3100000002' }, 'am_szoveg', { name: 'a b', id: '1' },
    ];
    check('pályalista elfogadva', await arena.noteRotation(rotation) === true && arena.mapsFromRotation() === true);
    const cleaned = require(src('services/arenaServer.js'))._internal.cleanRotation(rotation);
    check('a pályalista tisztítva: kisbetű, egy név egyszer, rossz azonosító nélkül, hibás név kihagyva',
      JSON.stringify(cleaned) === JSON.stringify([{ name: 'am_blackline', id: '3100000001' }, { name: 'am_new_map', id: null }, { name: 'redline', id: '3100000002' }, { name: 'am_szoveg', id: null }]),
      JSON.stringify(cleaned));
    const rotated = arena.recentMaps();
    check('a weboldal listája csak a pályalista pályái (név szerint)',
      JSON.stringify(rotated.map((entry) => entry.label)) === JSON.stringify(['Blackline', 'New Map', 'Redline', 'Szoveg']), JSON.stringify(rotated));
    check('a látott pályánál az utolsó látás, a még nem futottnál null',
      rotated.find((entry) => entry.label === 'Blackline')?.lastSeenAt === arena.status.checkedAt && rotated.find((entry) => entry.label === 'New Map')?.lastSeenAt === null,
      JSON.stringify(rotated));
    const storedRotation = await getJsonState('arena_map_rotation');
    check('a pályalista az adatbázisba került', storedRotation?.maps?.length === 4, JSON.stringify(storedRotation));
    check('ugyanaz a lista újra: elfogadva', await arena.noteRotation(rotation) === true);
    const reloaded = new ArenaServerService(world.client, { address: `127.0.0.1:${port}` });
    await settle(reloaded.refresh());
    await reloaded.mapNoting;
    check('újraindítás után az első lekérdezés betölti a pályalistát', reloaded.mapsFromRotation() === true
      && JSON.stringify(reloaded.recentMaps().map((entry) => entry.label)) === JSON.stringify(['Blackline', 'New Map', 'Redline', 'Szoveg']),
      JSON.stringify(reloaded.recentMaps()));
    reloaded.stop();

    // A feltöltésben: a pályák és a következő szezon.
    const { WebsiteSyncService } = require(src('services/websiteSync.js'));
    const pushes = [];
    global.fetch = async (url, init) => {
      pushes.push(JSON.parse(init.body));
      return { ok: true, status: 200, text: async () => '' };
    };
    const seasonStart = Date.now() + 3 * 24 * 3_600_000;
    world.client.arenaRatings = {
      currentSeason: () => ({ key: 'teszt', label: 'Tesztszezon' }),
      nextSeason: () => ({ key: '1', label: '1. szezon', startsAt: seasonStart }),
      getLeaderboard: async () => [],
    };
    const sync = new WebsiteSyncService(world.client, { guildId: world.guild.id, url: 'https://cs2hun.test/api/push', token: 'kamu-token' });
    await sync.runOnce();
    const pushed = pushes.at(-1)?.arena;
    check('a feltöltésben a következő szezon', pushed?.nextSeason?.label === '1. szezon' && pushed.nextSeason.startsAt === seasonStart, JSON.stringify(pushed?.nextSeason));
    check('a feltöltésben a pályák', Array.isArray(pushed?.maps) && pushed.maps[0]?.label === 'Blackline' && typeof pushed.maps[0].lastSeenAt === 'number', JSON.stringify(pushed?.maps));
    world.client.arenaRatings.nextSeason = () => null;
    await sync.runOnce();
    check('a szezon indulása után nincs következő szezon', pushes.at(-1)?.arena?.nextSeason === null);
    delete world.client.arenaRatings;
    server.info = { ...server.info, players: 3, bots: 1, maxPlayers: 20, map: 'aim_redline_fp' };
  });

  arena.stop();
  server.close();
  finish();
})();
