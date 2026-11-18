// /párosítás (a tulajdonos kérése, 2026-11-18): a Discord–Steam összekötés Steam-bejelentkezéssel. Végigjátszás kamu
// Discorddal és a weboldal VALÓDI függvényeivel (website/functions/api/link/*, memóriás D1-gyel), kamu Steammel.
// Hálózat nincs; az idő virtuális.
//
// Végigjárja: az új összekötést (link, Steam-belépés, a panel magától frissül, a weboldal is „kész”), a megosztást,
// a másik fiókra cserét és a visszalépést, a törlést megerősítéssel, a régi (kézzel beírt) összekötés megerősítését,
// a Steammel igazolt gazda elsőbbségét (a korábbi tag értesítést kap), a lejáratot és az új linket, az újabb
// /párosítás hatását a régi panelre, a weboldal kiesését, a túl gyors ismétlést, a mentési hibát, az újraindulás utáni
// feldolgozást (privát üzenet), a beállítás nélküli botot, a panel lejártát, és hogy a /stat már nem köt össze.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { boot, createRunner, src, SRC_ROOT } = require('./harness.js');
const { real } = require('./clock.js');

(async () => {
  // --- A weboldal: a valódi függvények, memóriás D1 ---------------------------------------------------------------
  // A betöltés a keret indítása (és a konzol figyelése) előtt: a Node a csomagtípus nélküli ESM-fájlokra és a
  // node:sqlite-ra figyelmeztetést ír, ami nem a bot konzolhibája.
  const website = (relative) => import(pathToFileURL(path.join(SRC_ROOT, 'website', relative)).href);
  const site = {
    session: await website('functions/api/link/session.js'),
    start: await website('functions/api/link/start.js'),
    callback: await website('functions/api/link/callback.js'),
    poll: await website('functions/api/link/poll.js'),
    result: await website('functions/api/link/result.js'),
  };
  const { FakeD1 } = await import(pathToFileURL(path.join(SRC_ROOT, 'scripts/website-test/fakeD1.mjs')).href);
  const d1 = new FakeD1();

  const env = await boot({ seed: 1118, start: Date.UTC(2026, 10, 18, 12, 0, 0) });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const raw = () => env.db.raw;
  const SITE = 'https://cs2hun.test';
  const siteEnv = { CARD_DB: d1, SYNC_TOKEN: 'teszt-szinkron-kulcs' };
  const net = { siteDown: false, botCalls: [] };
  const steamProfiles = new Map();

  global.fetch = async (url, init = {}) => {
    const target = new URL(String(url));
    if (target.origin === SITE) {
      net.botCalls.push(target.pathname);
      if (net.siteDown) throw new TypeError('fetch failed');
      const handler = site[target.pathname.replace('/api/link/', '')];
      if (!handler) return new Response('nincs ilyen', { status: 404 });
      const request = new Request(target, init);
      return (init.method ?? 'GET') === 'POST'
        ? handler.onRequestPost({ request, env: siteEnv })
        : handler.onRequestGet({ request, env: siteEnv });
    }
    if (target.href === 'https://steamcommunity.com/openid/login' && init.method === 'POST') {
      const body = new URLSearchParams(String(init.body));
      return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${body.get('openid.sig') === 'alairas'}\n`);
    }
    const profile = /^\/profiles\/(\d+)\/$/.exec(target.pathname);
    if (target.hostname === 'steamcommunity.com' && profile) {
      const name = steamProfiles.get(profile[1]) ?? 'Steamező';
      return new Response(`<?xml version="1.0"?><profile><steamID><![CDATA[${name}]]></steamID>`
        + '<avatarMedium><![CDATA[https://avatars.fastly.steamstatic.com/c5d56249ee5d28a07db4ac9f7f60af961fab5426_medium.jpg]]></avatarMedium></profile>');
    }
    // Profilképek (Discord, Steam): a próbában nincsenek, a kártya a kezdőbetűket rajzolja.
    return new Response('', { status: 404 });
  };

  // A böngésző (a tag) a linkkel: megnyitja az oldalt, rányom a gombra, és belép a Steammel.
  const codeOf = (url) => new URL(url).hash.slice(1);
  async function browserSession(code) {
    const response = await site.session.onRequestGet({ request: new Request(`${SITE}/api/link/session`, { headers: { 'x-link-code': code } }), env: siteEnv });
    return { status: response.status, body: await response.json().catch(() => null) };
  }
  async function steamLogin(url, steamId, { name = 'Steamező' } = {}) {
    steamProfiles.set(steamId, name);
    const code = codeOf(url);
    const started = await site.start.onRequestPost({ request: new Request(`${SITE}/api/link/start`, { method: 'POST', headers: { 'x-link-code': code } }), env: siteEnv });
    const startBody = await started.json().catch(() => null);
    if (!startBody?.url) return { ok: false, status: started.status };
    const returnTo = new URL(startBody.url).searchParams.get('openid.return_to');
    const params = new URL(returnTo).searchParams;
    params.set('openid.ns', 'http://specs.openid.net/auth/2.0');
    params.set('openid.mode', 'id_res');
    params.set('openid.op_endpoint', 'https://steamcommunity.com/openid/login');
    params.set('openid.claimed_id', `https://steamcommunity.com/openid/id/${steamId}`);
    params.set('openid.identity', `https://steamcommunity.com/openid/id/${steamId}`);
    params.set('openid.return_to', returnTo);
    params.set('openid.response_nonce', `${new Date(Date.now()).toISOString().slice(0, 19)}Zxyz`);
    params.set('openid.signed', 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce');
    params.set('openid.sig', 'alairas');
    const back = await site.callback.onRequestGet({ request: new Request(`${SITE}/api/link/callback?${params}`), env: siteEnv });
    return { ok: (back.headers.get('location') ?? '').endsWith('#steam=ok'), location: back.headers.get('location') };
  }

  // --- A bot ---------------------------------------------------------------------------------------------------
  const { SteamLinkRelay } = require(src('services/steamLinkRelay.js'));
  const links = require(src('services/steamLinkService.js'));
  const relay = new SteamLinkRelay(world.client, { syncUrl: `${SITE}/api/push`, token: siteEnv.SYNC_TOKEN, pageUrl: `${SITE}/parositas` });
  world.client.steamLinkRelay = relay;
  const command = env.load('parositas');
  const stat = env.load('stat');

  const message = (interaction) => interaction.replyMessage;
  const alt = (msg) => [...(msg?.attachments?.values() ?? [])].map((file) => file.description ?? '').join(' ');
  const labels = (msg) => (msg?.buttons() ?? []).map((button) => button.label);
  const linkButton = (msg, label) => msg?.buttons().find((button) => button.label === label && button.url);
  const linkOf = async (user) => raw().get('SELECT steam_id64 AS steamId FROM user_steam_links WHERE discord_id = ?', user.id);
  const dmsTo = (user) => world.dms.filter((dm) => dm.to === user.id).map((dm) => dm.message.text());
  let steamCounter = 0;
  const newSteamId = () => `7656119800000${String(1000 + (steamCounter += 1)).padStart(4, '0')}`;

  // A kártya rajzolása valódi időt kér (a virtuális óra nem siettetheti), ezért valódi időben várunk; a virtuális órát
  // csak ott tekerjük (tick), ahol a bot időzített lekérdezésére várunk.
  const sleepReal = (ms) => new Promise((resolve) => { real.setTimeout(resolve, ms); });
  async function waitFor(fn, { tick = 0, maxRealMs = 20_000 } = {}) {
    const deadline = real.dateNow() + maxRealMs;
    while (real.dateNow() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      if (await fn()) return true;
      // eslint-disable-next-line no-await-in-loop
      await sleepReal(15);
      // eslint-disable-next-line no-await-in-loop
      if (tick) await env.advance(tick);
    }
    return Boolean(await fn());
  }
  const POLL = { tick: 250 };
  async function openPanel(user) {
    const interaction = world.command(command, user, {});
    await waitFor(() => message(interaction) && !message(interaction).loading && (message(interaction).attachments.size > 0 || /nem érhető el/.test(message(interaction).text())));
    return interaction;
  }

  let PA1;
  await section('PA1 új összekötés: link, Steam-belépés, a panel magától frissül', async () => {
    const user = await env.user('Uj');
    const steamId = newSteamId();
    const interaction = await openPanel(user);
    const msg = message(interaction);
    check('privát (csak a tag látja)', msg.ephemeral === true);
    check('a kártya a párosítást mutatja', /Állapot: Párosítás/.test(alt(msg)) && /Discord: Uj/.test(alt(msg)), alt(msg));
    const button = linkButton(msg, 'Bejelentkezés Steammel');
    check('„Bejelentkezés Steammel” link a weboldalra, a személyes kóddal', button && /^https:\/\/cs2hun\.test\/parositas#[A-Za-z0-9_-]{43}$/.test(button.url), JSON.stringify(msg.buttons()));
    check('a szöveg elmondja: hivatalos Steam-oldal, a jelszót senki nem látja, 10 perc, ne add tovább',
      /hivatalos oldalán/.test(msg.text()) && /jelszavadat senki nem látja/.test(msg.text()) && /10 percig/.test(msg.text()) && /ne add tovább/.test(msg.text()));
    const page = await browserSession(codeOf(button.url));
    check('a weboldal a tag Discord-nevét mutatja', page.status === 200 && page.body.status === 'pending' && /^Uj/.test(page.body.discord.name), JSON.stringify(page.body));

    const login = await steamLogin(button.url, steamId, { name: 'UjSteam' });
    check('a Steam-belépés sikerül', login.ok, login.location);
    check('a panel magától „Összekötve” lesz', await waitFor(() => /Állapot: Összekötve/.test(alt(message(interaction))), POLL), alt(message(interaction)));
    check('a kártyán a Steam-név, a SteamID, igazolva', /Steam: UjSteam/.test(alt(message(interaction))) && alt(message(interaction)).includes(`SteamID: ${steamId}`)
      && /Igazolva: igen/.test(alt(message(interaction))));
    check('a szöveg: Kész, igazolva', /Kész!/.test(message(interaction).text()) && /igazolva/.test(message(interaction).text()));
    check('elmentve a bot adatbázisába', (await linkOf(user))?.steamId === steamId);
    const info = await links.getSteamLinkInfo(user.id);
    check('igazoltként, a Steam-névvel; a megosztás alapból ki', info?.verified === true && info.steamName === 'UjSteam' && info.shared === false, JSON.stringify(info));
    check('a gombok: Steam-profil, Megosztás, Másik fiók, Törlés', JSON.stringify(labels(message(interaction))) === JSON.stringify(['Steam-profil', 'Megosztás bekapcsolása', 'Másik fiók összekötése', 'Törlés'])
      && linkButton(message(interaction), 'Steam-profil')?.url === `https://steamcommunity.com/profiles/${steamId}`, JSON.stringify(labels(message(interaction))));
    const done = await browserSession(codeOf(button.url));
    check('a weboldal is „kész”, a bot üzenetével', done.body?.status === 'linked' && /össze van kötve/.test(done.body.message ?? ''), JSON.stringify(done.body));
    check('a link másodszor már nem használható', !(await steamLogin(button.url, newSteamId())).ok);
    PA1 = { user, interaction, steamId };
  });

  await section('PA2 megosztás be és ki', async () => {
    const { user, interaction } = PA1;
    const msg = message(interaction);
    world.click(user, msg, 'Megosztás bekapcsolása');
    check('bekapcsolva', await waitFor(async () => (await links.isLinkShared(user.id)) === true && /Megosztás: be/.test(alt(msg))));
    check('a szöveg is mondja', /Megosztás: be/.test(msg.text()) && labels(msg).includes('Megosztás kikapcsolása'));
    world.click(user, msg, 'Megosztás kikapcsolása');
    check('kikapcsolva', await waitFor(async () => (await links.isLinkShared(user.id)) === false && /Megosztás: ki/.test(alt(msg))));
  });

  await section('PA3 másik fiók összekötése, „Mégse”, majd tényleges csere', async () => {
    const { user, interaction, steamId } = PA1;
    const msg = message(interaction);
    await env.advance(5000);
    world.click(user, msg, 'Másik fiók összekötése');
    check('új link, „Mégse” gombbal', await waitFor(() => Boolean(linkButton(msg, 'Bejelentkezés Steammel')) && labels(msg).includes('Mégse')), JSON.stringify(labels(msg)));
    const firstUrl = linkButton(msg, 'Bejelentkezés Steammel').url;
    world.click(user, msg, 'Mégse');
    check('Mégse: vissza a meglévő összekötéshez', await waitFor(() => /Állapot: Összekötve/.test(alt(msg)) && alt(msg).includes(steamId)));
    await env.advance(5000);
    world.click(user, msg, 'Másik fiók összekötése');
    await waitFor(() => Boolean(linkButton(msg, 'Bejelentkezés Steammel')) && linkButton(msg, 'Bejelentkezés Steammel').url !== firstUrl);
    const second = newSteamId();
    await links.setLinkShared(user.id, true);
    const login = await steamLogin(linkButton(msg, 'Bejelentkezés Steammel').url, second, { name: 'Masodik' });
    check('a belépés sikerül', login.ok);
    check('a panel az új fiókot mutatja', await waitFor(() => alt(msg).includes(`SteamID: ${second}`) && /Steam: Masodik/.test(alt(msg)), POLL), alt(msg));
    check('az adatbázisban az új fiók', (await linkOf(user))?.steamId === second);
    check('másik fiókra cserénél a megosztás kikapcsol', (await links.isLinkShared(user.id)) === false);
    PA1.steamId = second;
  });

  await section('PA4 törlés megerősítéssel', async () => {
    const { user, interaction } = PA1;
    const msg = message(interaction);
    world.click(user, msg, 'Törlés');
    check('megerősítést kér', await waitFor(() => /Biztosan törlöd/.test(msg.text()) && labels(msg).join(',') === 'Igen, törlöm,Mégse'), JSON.stringify(labels(msg)));
    world.click(user, msg, 'Mégse');
    check('Mégse: nem törölt', await waitFor(() => /Állapot: Összekötve/.test(alt(msg))) && Boolean(await linkOf(user)));
    world.click(user, msg, 'Törlés');
    await waitFor(() => labels(msg).includes('Igen, törlöm'));
    world.click(user, msg, 'Igen, törlöm');
    check('törölve: a kártya és a szöveg is mondja', await waitFor(() => /Állapot: Törölve/.test(alt(msg)) && /Az összekötés törölve/.test(msg.text())), alt(msg));
    check('az adatbázisból is', !(await linkOf(user)) && (await links.getSteamLinkInfo(user.id)) === null);
    check('„Új link kérése” gomb', labels(msg).includes('Új link kérése'));
    await env.advance(5000);
    world.click(user, msg, 'Új link kérése');
    check('az új link már összekötés nélküli párosítás (nincs „Mégse” a törölt fiókhoz)', await waitFor(() => Boolean(linkButton(msg, 'Bejelentkezés Steammel')))
      && !labels(msg).includes('Mégse') && /Állapot: Párosítás/.test(alt(msg)), JSON.stringify(labels(msg)));
  });

  await section('PA5 régi (kézzel beírt) összekötés megerősítése', async () => {
    const user = await env.user('Regi');
    const steamId = newSteamId();
    await links.setLinkedSteamId(user.id, steamId);
    const interaction = await openPanel(user);
    const msg = message(interaction);
    check('„Megerősítés kell”, nem igazolt', /Állapot: Megerősítés kell/.test(alt(msg)) && /Igazolva: nem/.test(alt(msg)) && alt(msg).includes(steamId), alt(msg));
    check('gombok: Megerősítés Steammel, Összekötés törlése', Boolean(linkButton(msg, 'Megerősítés Steammel')) && labels(msg).includes('Összekötés törlése'));
    check('a szöveg elmagyarázza', /korábban kézzel írtad be/.test(msg.text()));
    const login = await steamLogin(linkButton(msg, 'Megerősítés Steammel').url, steamId, { name: 'RegiSteam' });
    check('a belépés sikerül', login.ok);
    check('igazolva, ugyanazzal a fiókkal', await waitFor(() => /Igazolva: igen/.test(alt(msg)), POLL) && (await linkOf(user))?.steamId === steamId);
    check('a szöveg: eddig is hozzád tartozott', /eddig is hozzád tartozott/.test(msg.text()), msg.text());
  });

  await section('PA6 a Steammel igazolt gazda elsőbbsége: a korábbi tag értesítést kap', async () => {
    const owner = await env.user('Gazda');
    const squatter = await env.user('Foglalo');
    const steamId = newSteamId();
    await links.setLinkedSteamId(squatter.id, steamId);
    await links.setLinkShared(squatter.id, true);
    const interaction = await openPanel(owner);
    const login = await steamLogin(linkButton(message(interaction), 'Bejelentkezés Steammel').url, steamId);
    check('a belépés sikerül', login.ok);
    check('a gazdáé lett', await waitFor(async () => (await linkOf(owner))?.steamId === steamId, POLL));
    check('a korábbi tagé megszűnt (a megosztással együtt)', !(await linkOf(squatter)) && (await links.isLinkShared(squatter.id)) === false);
    check('a korábbi tag privát üzenetet kapott', await waitFor(() => dmsTo(squatter).some((text) => /Steam-összekötésed megszűnt/.test(text) && /\/párosítás/.test(text)), POLL), JSON.stringify(dmsTo(squatter)));
    check('az üzenet nem árulja el, ki a gazda', !dmsTo(squatter).some((text) => text.includes(owner.id) || text.includes('Gazda')));
  });

  await section('PA7 lejárat és új link', async () => {
    const user = await env.user('Lejaro');
    const interaction = await openPanel(user);
    const msg = message(interaction);
    const oldUrl = linkButton(msg, 'Bejelentkezés Steammel').url;
    await env.advance(10 * 60_000 + 3000);
    check('10 perc után: „Lejárt”, új link gombbal', await waitFor(() => /Állapot: Lejárt/.test(alt(msg)) && labels(msg).includes('Új link kérése'), POLL), alt(msg));
    check('a régi link a weboldalon sem működik', (await browserSession(codeOf(oldUrl))).status === 404);
    world.click(user, msg, 'Új link kérése');
    check('új link', await waitFor(() => linkButton(msg, 'Bejelentkezés Steammel') && linkButton(msg, 'Bejelentkezés Steammel').url !== oldUrl));
    check('a friss linkkel be lehet lépni', (await steamLogin(linkButton(msg, 'Bejelentkezés Steammel').url, newSteamId())).ok
      && await waitFor(() => /Állapot: Összekötve/.test(alt(msg)), POLL));
  });

  await section('PA8 újabb /párosítás: a régi panel linkje érvénytelen', async () => {
    const user = await env.user('Ketszer');
    const first = await openPanel(user);
    await env.advance(5000);
    const second = await openPanel(user);
    check('a régi panel „Lejárt”, és elmondja, miért', await waitFor(() => /Állapot: Lejárt/.test(alt(message(first))) && /újat kértél/.test(message(first).text())), message(first).text());
    check('az új panel linkje él', (await browserSession(codeOf(linkButton(message(second), 'Bejelentkezés Steammel').url))).status === 200);
  });

  await section('PA9 túl gyors ismétlés: várakozás, majd új link', async () => {
    const user = await env.user('Gyors');
    await openPanel(user);
    const second = await openPanel(user);
    check('a második panel várakozást kér, link nélkül', /Várj \d másodpercet/.test(message(second).text()) && !linkButton(message(second), 'Bejelentkezés Steammel'), message(second).text());
    await env.advance(5000);
    world.click(user, message(second), 'Új link kérése');
    check('kicsit később a gombbal kap linket', await waitFor(() => Boolean(linkButton(message(second), 'Bejelentkezés Steammel'))));
  });

  await section('PA10 a weboldal nem érhető el', async () => {
    const user = await env.user('Kieses');
    net.siteDown = true;
    const interaction = await openPanel(user);
    check('a panel elmondja, és újrapróbálható', /most nem készíthető el/.test(message(interaction).text()) && labels(message(interaction)).includes('Új link kérése'), message(interaction).text());
    net.siteDown = false;
    await env.advance(5000);
    world.click(user, message(interaction), 'Új link kérése');
    check('helyreállás után a gombbal megy', await waitFor(() => Boolean(linkButton(message(interaction), 'Bejelentkezés Steammel'))));
  });

  await section('PA11 a mentés nem sikerül: a panel és a weboldal is hibát mutat', async () => {
    const user = await env.user('Hibas');
    const interaction = await openPanel(user);
    const url = linkButton(message(interaction), 'Bejelentkezés Steammel').url;
    env.db.fail({ match: /user_steam_links/, times: 50 });
    await steamLogin(url, newSteamId());
    check('a panel „Sikertelen”, új link gombbal', await waitFor(() => /Állapot: Sikertelen/.test(alt(message(interaction))) && labels(message(interaction)).includes('Új link kérése'), POLL), alt(message(interaction)));
    check('a weboldal a bot magyarázatát mutatja', (await browserSession(codeOf(url))).body?.status === 'failed');
    env.db.clearFaults();
    check('nem lett összekötve', !(await linkOf(user)));
  });

  await section('PA12 újraindulás közben igazolt párosítás: privát üzenet', async () => {
    const user = await env.user('Ujrainditas');
    const steamId = newSteamId();
    const interaction = await openPanel(user);
    const url = linkButton(message(interaction), 'Bejelentkezés Steammel').url;
    relay.sessions.clear(); // a bot újraindult: a nyitott panelekről nem tud
    await steamLogin(url, steamId, { name: 'Restart' });
    await relay.poll();
    check('elmentve', await waitFor(async () => (await linkOf(user))?.steamId === steamId, POLL));
    check('privát üzenetet kap', await waitFor(() => dmsTo(user).some((text) => /Steam-párosítás kész/.test(text) && /Restart/.test(text)), POLL), JSON.stringify(dmsTo(user)));
  });

  await section('PA13 beállítás nélküli bot', async () => {
    const user = await env.user('Beallitatlan');
    world.client.steamLinkRelay = null;
    const interaction = await openPanel(user);
    world.client.steamLinkRelay = relay;
    check('a panel elmondja, hogy most nem érhető el', /nincs beállítva/.test(message(interaction).text()), message(interaction).text());
  });

  await section('PA14 a panel 14 perc után lezárul', async () => {
    const user = await env.user('Lezaro');
    await links.setLinkedSteamId(user.id, newSteamId());
    await links.linkVerifiedSteamId(user.id, (await linkOf(user)).steamId, { name: 'Lezaro' });
    const interaction = await openPanel(user);
    const msg = message(interaction);
    check('összekötve, kezelőgombokkal', /Állapot: Összekötve/.test(alt(msg)) && labels(msg).includes('Törlés'));
    await env.advance(14 * 60_000 + 1000);
    check('lejárt panel: csak a Steam-profil link marad', await waitFor(() => JSON.stringify(labels(msg)) === JSON.stringify(['Steam-profil'])), JSON.stringify(labels(msg)));
  });

  await section('PA15 a /stat már nem köt össze, a /párosítást ajánlja', async () => {
    const options = stat.data.toJSON().options.map((option) => option.name);
    check('a /stat opciói: csak steam és felhasználó', JSON.stringify(options) === JSON.stringify(['steam', 'felhasznalo']), JSON.stringify(options));
    const user = await env.user('Statos');
    const previous = process.env.STEAM_WEB_API_KEY;
    process.env.STEAM_WEB_API_KEY = 'kamu';
    const interaction = world.command(stat, user, {});
    await env.until(() => interaction.replied || interaction.deferred, { maxMs: 5000 });
    if (previous === undefined) delete process.env.STEAM_WEB_API_KEY; else process.env.STEAM_WEB_API_KEY = previous;
    check('összekötés nélkül a /párosítást ajánlja', /\/párosítás/.test(message(interaction)?.text() ?? ''), message(interaction)?.text());
    const json = command.data.toJSON();
    check('a parancs neve magyarul /párosítás', json.name === 'parositas' && json.name_localizations?.hu === 'párosítás');
  });

  expectConsole(/Steam-párosítás/);
  finish();
})();
