// Az 1v1 szerver adminpaneljének naplója (src/services/arenaAdminLog.js) kamu Discorddal: a valódi LogManager és a valódi
// HTTP-végpont. Mi kerül a kártyára, mit utasít vissza, és hogy egy ismételt kérésből nem lesz két bejegyzés.
//
//   node scripts/arena-test/adminlog.js
const http = require('http');
const H = require('../economy-test/harness.js');

const ADMIN = '76561197000000001';
const PLAYER = '76561197000000002';

const settle = (promise) => {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  return (async () => {
    while (!done) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    return promise;
  })();
};

(async () => {
  const env = await H.boot();
  const { check, section, expectConsole, finish } = H.createRunner(env);
  const { world } = env;
  const guildId = world.guild.id;
  const LogManager = require(H.src('services/logManager.js'));
  const { ArenaAdminLog, ACTIONS } = require(H.src('services/arenaAdminLog.js'));
  const channel = world.addChannel('naplo');
  const archived = [];
  const logManager = new LogManager(world.client, { guildId, defaultChannelIds: [channel.id], archive: { record: (entry) => archived.push(entry) } });
  logManager.ready = true;
  const client = { logManager };
  let seq = 0;
  const deed = (over = {}) => {
    seq += 1;
    return {
      id: `muvelet-${String(seq).padStart(6, '0')}`, admin: ADMIN, adminName: 'Rupa', action: 'ban', target: PLAYER, targetName: 'Kovács Bence',
      reason: 'Csalás', minutes: 10_080, newMap: null, map: 'am_mirage_mid_p', outcome: 'done', ...over,
    };
  };
  const cards = () => [...channel.messages.cache.values()].map((message) => message.text());
  const last = () => cards().at(-1) ?? '';

  await section('A kártya', async () => {
    const log = new ArenaAdminLog(client, { guildId });
    check('kitiltás: elfogadva, egy kártya', (await log.accept(deed())).status === 'ok' && cards().length === 1, JSON.stringify(cards()));
    check('rajta: ki, kit, miért, meddig, hol', ['Kitiltás', 'Kovács Bence', PLAYER, 'Csalás', '7 nap', 'Rupa', ADMIN, 'mirage'].every((part) => last().includes(part)), last());
    check('az archívumba is bekerül', archived.length === 1 && archived[0].action === 'arena_deed' && archived[0].category === 'admin' && archived[0].metadata.playerId === PLAYER, JSON.stringify(archived));
    await log.accept(deed({ minutes: 0 }));
    check('a 0 perc: végleges', last().includes('végleges'), last());
    await log.accept(deed({ action: 'kick', minutes: null, reason: 'Tétlenség' }));
    check('kirúgásnál nincs időtartam', last().includes('Kirúgás') && !last().includes('Időtartam'), last());
    await log.accept(deed({ action: 'map', target: null, targetName: null, reason: null, minutes: null, newMap: 'aim_redline' }));
    check('pályaváltásnál az új pálya, játékos nélkül', last().includes('Pályaváltás') && last().includes('aim') && !last().includes('Játékos:'), last());
    await log.accept(deed({ outcome: 'denied', minutes: null, reason: null }));
    check('jog nélküli kísérlet: elutasítva, kimondja, hogy nem történt semmi', last().includes('elutasítva') && last().includes('Megpróbálta') && last().includes('nem történt semmi'), last());
    await log.accept(deed({ outcome: 'unsure' }));
    check('amit a szerver nem tudott igazolni, azt jelzi', last().includes('nem tudta igazolni'), last());
    const before = cards().length;
    for (const action of ACTIONS) {
      // eslint-disable-next-line no-await-in-loop
      await log.accept(deed(action === 'map' ? { action, target: null, newMap: 'x' } : { action }));
    }
    check('minden műveletnek saját címe van', cards().length === before + ACTIONS.size && !cards().slice(before).some((text) => text.includes('Adminművelet')), '');
    await log.accept(deed({ targetName: '[Ingyen skin](https://csalo.example) @everyone <@123>\n# nagy' }));
    check('a névben link, említés, sortörés nem él', !last().includes('](https://csalo') && !last().includes('@everyone') && !last().includes('<@123>') && !last().includes('\n# nagy'), last());
  });

  await section('Amit nem fogad el', async () => {
    const log = new ArenaAdminLog(client, { guildId });
    const before = cards().length;
    const bad = [{}, null, deed({ admin: '1' }), deed({ admin: 'x' }), deed({ target: '' }), deed({ action: 'rcon' }), deed({ action: 'constructor' }), deed({ outcome: 'ok' }), deed({ id: 'x' }),
      deed({ minutes: -1 }), deed({ minutes: 1.5 }), deed({ minutes: 'sok' }), deed({ action: 'map', newMap: '' })];
    const results = [];
    for (const body of bad) {
      // eslint-disable-next-line no-await-in-loop
      results.push((await log.accept(body)).status);
    }
    check('hibás adat: nincs bejegyzés', results.every((status) => status === 'invalid') && cards().length === before, results.join(' '));
    const once = deed();
    await log.accept(once);
    check('ugyanaz a kérés újra: nem lesz két kártya', (await log.accept(once)).status === 'ok' && cards().length === before + 1, '');
    const late = new ArenaAdminLog({}, { guildId });
    let threw = false;
    try { await late.accept(once); } catch { threw = true; }
    check('ha a napló még nem áll készen: hiba, és a következő próbálkozás átmegy', threw && late.seen.size === 0, '');
  });

  await section('A végpont (valódi HTTP)', async () => {
    const { ArenaLogReceiver } = require(H.src('services/arenaLogReceiver.js'));
    const token = 'kamu-kulcs-0123456789abcdef';
    const port = await settle(new Promise((resolve) => {
      const server = http.createServer();
      server.listen(0, '127.0.0.1', () => { const { port: free } = server.address(); server.close(() => resolve(free)); });
    }));
    const receiver = new ArenaLogReceiver({ token, port, allowedIps: '127.0.0.1', ingest: {}, adminLog: new ArenaAdminLog(client, { guildId }) });
    await settle(Promise.resolve(receiver.start()));
    const post = (body, key = token) => settle(new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: `/cs2-api/${key}/admin`, method: 'POST' }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      req.on('error', (error) => resolve({ status: 0, body: error.message }));
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    }));
    const before = cards().length;
    const ok = await post(deed());
    check('helyes kulccsal: 200, és kint a kártya', ok.status === 200 && JSON.parse(ok.body).status === 'ok' && cards().length === before + 1, JSON.stringify(ok));
    check('rossz kulccsal: 404, kártya nélkül', (await post(deed(), 'rossz-kulcs-0123456789abcdef')).status === 404 && cards().length === before + 1);
    check('hibás adat: 400', (await post({ admin: 1 })).status === 400 && (await post('{nem json')).status === 400);
    expectConsole(/naplózása nem sikerült/);
    receiver.adminLog = new ArenaAdminLog({}, { guildId });
    check('ha a napló nem áll készen: 503 (a plugin újra próbálja)', (await post(deed())).status === 503);
    receiver.adminLog = null;
    check('adminnapló nélkül: 404', (await post(deed())).status === 404);
    await settle(Promise.resolve(receiver.stop()));
  });

  await finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
