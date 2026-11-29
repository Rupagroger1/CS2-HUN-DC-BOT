// Weboldalas rangkártya-szerkesztő (cardEditor.js + cardEditorRelay.js): a mentés egyben veszi meg a hiányzó elemeket és
// szereli fel a kért állapotot. Fedezethiány, ismételt mentés, saját kiemelőszín, ismeretlen elemek, két mentés egyszerre,
// adatbázis-hiba, és a weboldal felől érkező mentés feldolgozása (kamu weboldallal).
const { boot, createRunner, src } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 77 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const editor = require(src('services/cardEditor.js'));
  const { CardEditorRelay } = require(src('services/cardEditorRelay.js'));
  const { purchaseAvatarDeco } = require(src('services/avatarDecoShop.js'));
  const { applyCardEditorSelection: apply, getCardEditorState: state, CardEditorError, ACCENT_PRICE } = editor;
  const guildId = world.guild.id;
  const raw = () => env.db.raw;

  const purchases = async (user) => raw().all(
    'SELECT shop_item_id AS id, price_paid AS price, item_snapshot_json AS snap FROM shop_purchases WHERE guild_id = ? AND user_id = ? ORDER BY id',
    guildId, user.id,
  );
  const equipped = async (user) => (await state({ guildId, userId: user.id })).equipped;
  const tryApply = async (user, selection) => {
    try {
      return { result: await apply({ guildId, userId: user.id, selection }) };
    } catch (error) {
      return { error };
    }
  };

  await section('CE1 egy mentésben három elem: téma, keret, fény', async () => {
    const user = await env.user('Vasarlo', 200_000);
    const { result, error } = await tryApply(user, { theme: 'dynamic-15', frame: 'arany', glow: 'kek', accent: null });
    check('a mentés sikeres', Boolean(result), error?.message);
    check('pontosan 25 000 + 60 000 + 15 000 kredit fogyott', (await env.balance(user)) === 100_000, `${await env.balance(user)}`);
    check('a válasz is 100 000 levonást jelez', result?.spent === 100_000);
    const rows = await purchases(user);
    check('három vásárlási sor, a weboldal forrásával', rows.length === 3 && rows.every((row) => JSON.parse(row.snap).source === 'web-editor'), JSON.stringify(rows));
    const now = await equipped(user);
    check('mindhárom fel van szerelve', now.theme === 'dynamic-15' && now.frame === 'arany' && now.glow === 'kek', JSON.stringify(now));
    check('a visszaadott állapot az új egyenleget és tulajdont mutatja', result?.state.balance === 100_000 && result.state.owned.themes.includes('dynamic-15') && result.state.owned.frames.includes('arany'));
  });

  await section('CE2 ugyanaz a mentés még egyszer: nem fizet újra', async () => {
    const user = await env.user('Ismetlo', 100_000);
    await apply({ guildId, userId: user.id, selection: { theme: 'dynamic-5', frame: 'bronz', glow: null } });
    const after = await env.balance(user);
    const second = await tryApply(user, { theme: 'dynamic-5', frame: 'bronz', glow: null });
    check('a második mentés sikeres', Boolean(second.result), second.error?.message);
    check('a második mentés nem vont le kreditet', (await env.balance(user)) === after && second.result?.spent === 0);
    check('nem lett új vásárlási sor', (await purchases(user)).length === 2);
  });

  await section('CE3 váltás megvett elemek között és vissza az alapra', async () => {
    const user = await env.user('Valto', 50_000);
    await apply({ guildId, userId: user.id, selection: { theme: 'dynamic-5', frame: null, glow: null } });
    await apply({ guildId, userId: user.id, selection: { theme: 'starter-soft-blue', frame: null, glow: null } });
    const balance = await env.balance(user);
    const back = await tryApply(user, { theme: 'dynamic-5', frame: null, glow: null });
    check('a már megvett témára váltás ingyenes', Boolean(back.result) && (await env.balance(user)) === balance);
    await apply({ guildId, userId: user.id, selection: { theme: null, frame: null, glow: null } });
    const now = await equipped(user);
    check('az alapértelmezett (null) visszaállítható', now.theme === null && now.frame === null && now.glow === null, JSON.stringify(now));
    check('a megvett témák megmaradtak', (await state({ guildId, userId: user.id })).owned.themes.length === 2);
  });

  await section('CE4 fedezethiány: semmi nem változik', async () => {
    const user = await env.user('Szegeny', 30_000);
    await apply({ guildId, userId: user.id, selection: { theme: 'starter-soft-blue', frame: null, glow: null } });
    const before = await env.balance(user);
    const { error } = await tryApply(user, { theme: 'dynamic-50', frame: 'bronz', glow: null });
    check('fedezethiány hiba, érthető üzenettel', error instanceof CardEditorError && error.code === 'insufficient_credits' && /hiányzik/.test(error.message), error?.message);
    check('az egyenleg nem változott', (await env.balance(user)) === before);
    const now = await equipped(user);
    check('a felszerelés sem változott (a bronz keret sem került fel)', now.theme === 'starter-soft-blue' && now.frame === null, JSON.stringify(now));
    check('nem lett új vásárlási sor', (await purchases(user)).length === 1);
  });

  await section('CE5 saját kiemelőszín: egyszer fizetős, utána ingyen cserélhető', async () => {
    const user = await env.user('Szines', ACCENT_PRICE + 10_000);
    const first = await tryApply(user, { theme: null, frame: null, glow: null, accent: '#FF6FB5' });
    check('az első szín feloldja (az ár levonódik)', Boolean(first.result) && (await env.balance(user)) === 10_000, first.error?.message);
    check('a szín kisbetűsen, # jellel tárolódik', (await equipped(user)).accent === '#ff6fb5');
    const second = await tryApply(user, { theme: null, frame: null, glow: null, accent: '2fd5b5' });
    check('másik szín: ingyenes', Boolean(second.result) && (await env.balance(user)) === 10_000 && (await equipped(user)).accent === '#2fd5b5');
    const dark = await tryApply(user, { theme: null, frame: null, glow: null, accent: '#101010' });
    check('túl sötét szín elutasítva', dark.error?.code === 'accent_too_dark' && (await equipped(user)).accent === '#2fd5b5', dark.error?.message);
    const invalid = await tryApply(user, { theme: null, frame: null, glow: null, accent: 'piros' });
    check('érvénytelen szín elutasítva', invalid.error?.code === 'invalid_accent');
    await apply({ guildId, userId: user.id, selection: { theme: null, frame: null, glow: null, accent: null } });
    check('a rang színe visszaállítható (null)', (await equipped(user)).accent === null && (await env.balance(user)) === 10_000);
    check('egyetlen feloldási sor', (await purchases(user)).filter((row) => row.id === 'card-accent:custom').length === 1);
  });

  await section('CE6 ismeretlen vagy hibás elemek: nincs levonás', async () => {
    const user = await env.user('Csalo', 500_000);
    const cases = [
      [{ theme: 'dynamic-49' }, 'unknown_item'],
      [{ theme: null, frame: 'korona' }, 'unknown_item'],
      [{ theme: null, glow: 'szivarvany' }, 'unknown_item'],
      [{ theme: 5 }, 'invalid_selection'],
      [null, 'invalid_selection'],
      [{ theme: 'x'.repeat(200) }, 'invalid_selection'],
    ];
    let wrong = 0;
    for (const [selection, code] of cases) {
      // eslint-disable-next-line no-await-in-loop
      const { error } = await tryApply(user, selection);
      if (error?.code !== code) wrong += 1;
    }
    check('minden hibás kérés a várt hibát adta', wrong === 0, `${wrong} eltérés`);
    check('az egyenleg érintetlen', (await env.balance(user)) === 500_000);
    check('nincs vásárlási sor', (await purchases(user)).length === 0);
  });

  await section('CE7 a /boltban vett elem a szerkesztőben is megvan', async () => {
    const user = await env.user('Boltos', 30_000);
    await purchaseAvatarDeco({ guildId, userId: user.id, slot: 'frame', itemId: 'ezust' });
    const balance = await env.balance(user);
    const { result } = await tryApply(user, { theme: null, frame: 'ezust', glow: null });
    check('a már megvett keret felszerelése ingyenes', Boolean(result) && result.spent === 0 && (await env.balance(user)) === balance);
    check('a szerkesztő állapota is tud róla', (await state({ guildId, userId: user.id })).owned.frames.includes('ezust'));
  });

  await section('CE8 két mentés egyszerre, fedezet csak az egyikre', async () => {
    const user = await env.user('Duplazo', 70_000);
    const [a, b] = await Promise.all([
      tryApply(user, { theme: 'dynamic-25', frame: null, glow: null }),
      tryApply(user, { theme: null, frame: 'arany', glow: null }),
    ]);
    const succeeded = [a, b].filter((r) => r.result).length;
    check('pontosan egy mentés sikerült', succeeded === 1, `${succeeded}`);
    const spent = 70_000 - (await env.balance(user));
    check('csak az egyik ára vonódott le', spent === 50_000 || spent === 60_000, `${spent}`);
    const sequential = await tryApply(user, { theme: 'dynamic-25', frame: 'arany', glow: null });
    check('utána a kettő együtt már fedezethiány', sequential.error?.code === 'insufficient_credits', sequential.error?.message);
  });

  await section('CE9 adatbázis-hiba vásárlás közben: minden visszagörgetve', async () => {
    const user = await env.user('Szerencsetlen', 100_000);
    env.db.fail({ match: /INSERT INTO shop_purchases/ });
    const { error } = await tryApply(user, { theme: 'dynamic-10', frame: 'bronz', glow: null });
    check('a mentés hibát adott', Boolean(error));
    check('a kredit nem vonódott le', (await env.balance(user)) === 100_000, `${await env.balance(user)}`);
    check('semmi nem került a tulajdonába', (await purchases(user)).length === 0);
    check('a felszerelés nem változott', (await equipped(user)).theme === null);
    const retry = await tryApply(user, { theme: 'dynamic-10', frame: 'bronz', glow: null });
    check('a hiba után újra menthető', Boolean(retry.result) && (await env.balance(user)) === 100_000 - 15_000 - 5000);
  });

  await section('CE10 a weboldal felől: a bot feldolgozza a mentést és visszaküldi az eredményt', async () => {
    const rich = await env.user('Webes', 80_000);
    const poor = await env.user('Webesszegeny', 1000);
    const posted = [];
    let failResultOnce = true;
    let pending = [
      { orderId: 'o1', sid: 's1', userId: rich.id, selection: { theme: 'dynamic-20', frame: null, glow: 'lila', accent: null } },
      { orderId: 'o2', sid: 's2', userId: poor.id, selection: { theme: 'dynamic-20', frame: null, glow: null, accent: null } },
      { orderId: 'o3', sid: 's3', userId: 'nem-szam', selection: { theme: null } },
    ];
    const originalFetch = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (init.headers.authorization !== 'Bearer titok') return new Response('unauthorized', { status: 401 });
      if (url.endsWith('/api/card/poll')) return Response.json({ ok: true, active: pending.length, orders: pending });
      if (url.endsWith('/api/card/result')) {
        // Az első eredmény-feltöltés elakad: a mentés függőben marad, a következő lekérdezés újra hozza.
        if (failResultOnce) {
          failResultOnce = false;
          return new Response('hiba', { status: 503 });
        }
        posted.push(body);
        pending = pending.filter((order) => order.orderId !== body.orderId);
        return Response.json({ ok: true });
      }
      return new Response('not found', { status: 404 });
    };
    try {
      const relay = new CardEditorRelay(world.client ?? null, {
        guildId,
        syncUrl: 'https://cs2hun.pages.dev/api/push',
        token: 'titok',
        editorUrl: 'https://cs2hun.hu/kartya',
      });
      check('be van állítva', relay.enabled);
      await relay.poll();
      await relay.poll();
      relay.stop();
      const ok = posted.find((item) => item.orderId === 'o1');
      check('a fizetőképes tag mentése sikeres, az új állapottal', ok?.ok === true && ok.state?.equipped.theme === 'dynamic-20' && ok.state.balance === 80_000 - 35_000 - 15_000, JSON.stringify(ok));
      check('egyszer fizetett, pedig a mentés kétszer futott le', (await env.balance(rich)) === 30_000, `${await env.balance(rich)}`);
      const fail = posted.find((item) => item.orderId === 'o2');
      check('a fedezethiányos tag érthető hibaüzenetet kap', fail?.ok === false && /hiányzik/.test(fail.message) && fail.state?.balance === 1000, JSON.stringify(fail));
      check('a hibás tag-azonosítójú mentést nem dolgozta fel', !posted.some((item) => item.orderId === 'o3'));
      check('a szegény tag egyenlege érintetlen', (await env.balance(poor)) === 1000);
    } finally {
      global.fetch = originalFetch;
    }
    expectConsole(/Rangkártya-szerkesztő/);
  });

  await section('CE11 Discord: gomb a /rank és a /bolt alatt, privát link, a weboldal ugyanazokat az adatokat kapja', async () => {
    // A kép helyett egy apró PNG (a rajzolás a képpontos összevetésben és a weboldalon van kipróbálva).
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    env.stubModule('rankCard.js', {
      generateRankCard: async () => png,
      renderThemePreviewBuffer: async () => png,
      renderAvatarDecoPreviewBuffer: async () => png,
      renderAvatarDecoCombinedPreviewBuffer: async () => png,
    });
    const { Collection } = require('discord.js');
    world.guild.roles = { cache: new Collection() };
    // A valódi discord.js-ben minden szerverobjektum ismeri a klienst (guild.client); a /bolt ezen át látja a szerkesztőt.
    world.guild.client = world.client;
    const rank = env.load('profil');
    const shop = env.load('shop');

    const posted = [];
    let siteDown = false;
    const originalFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (siteDown) return new Response('hiba', { status: 503 });
      posted.push({ url, body: JSON.parse(init.body) });
      return Response.json({ ok: true, active: 1, orders: [] });
    };
    const relay = new CardEditorRelay(world.client, {
      guildId,
      syncUrl: 'https://cs2hun.pages.dev/api/push',
      token: 'titok',
      editorUrl: 'https://cs2hun.hu/kartya',
      collectCardData: (guild, user, member) => rank.collectRankCardData(guild, user, member),
    });
    world.client.cardEditor = relay;
    try {
      const user = await env.user('Kartyas', 42_000);
      await apply({ guildId, userId: user.id, selection: { theme: 'dynamic-5', frame: null, glow: null } });

      const command = world.command(rank, user);
      await env.advance(6000);
      const reply = command.replyMessage;
      const button = reply?.buttons().find((b) => b.customId === 'card-editor:open');
      check('a /rank kártya alatt ott a „Rangkártya szerkesztése” gomb', Boolean(button) && /Rangkártya szerkesztése/.test(button.label), JSON.stringify(reply?.buttons()));

      const press = world.press(user, reply, 'card-editor:open');
      await relay.handleButton(press);
      await env.advance(1000);
      const session = posted.find((item) => item.url.endsWith('/api/card/session'))?.body;
      const link = press.replyMessage?.buttons().find((b) => b.url)?.url ?? '';
      check('a link privát üzenetben jön', press.replyMessage?.ephemeral === true && /15 percig/.test(press.replyMessage.text()), press.replyMessage?.text());
      check('a link a munkamenet azonosítójára mutat', Boolean(session) && link === `https://cs2hun.hu/kartya#${session.sid}` && session.sid.length >= 40, link);
      check('a weboldal a tag kártya-adatait kapja (név, téma, egyenleg)', session?.profile.card.username === user.username
        && session.profile.card.equippedThemeId === 'dynamic-5'
        && session.state.balance === 32_000
        && session.state.owned.themes.includes('dynamic-5'), JSON.stringify(session?.profile.card));
      check('és a katalógust a valódi árakkal', session?.catalog.themes.length === 11 && session.catalog.accent.price === ACCENT_PRICE);

      const again = world.press(user, reply, 'card-editor:open');
      await relay.handleButton(again);
      check('gyors második nyomásra nem nyit új munkamenetet', /Várj pár másodpercet/.test(again.replyMessage?.text() ?? '') && posted.filter((item) => item.url.endsWith('/api/card/session')).length === 1);

      await env.advance(6000);
      siteDown = true;
      const down = world.press(user, reply, 'card-editor:open');
      await relay.handleButton(down);
      await env.advance(1000);
      check('ha a weboldal nem érhető el, érthető üzenet jön', /nem érhető el/.test(down.replyMessage?.text() ?? ''), down.replyMessage?.text());
      siteDown = false;

      // A /bolt (2026-11-29-től új): a Kártyatémák nézetben is ott a szerkesztő gombja. A bolt képei valódi időben készülnek.
      const { real } = require('./clock.js');
      const waitReal = async (predicate) => {
        const deadline = real.dateNow() + 30_000;
        while (real.dateNow() < deadline && !predicate()) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => { real.setTimeout(resolve, 20); });
        }
      };
      const panel = world.command(shop, user);
      await waitReal(() => panel.replyMessage && !panel.replyMessage.loading && panel.replyMessage.buttons().length > 0);
      const panelMessage = panel.replyMessage;
      const before = panelMessage.history.length;
      world.press(user, panelMessage, panelMessage.buttons().find((b) => /:cat:theme$/.test(b.customId))?.customId ?? panelMessage.buttons()[0].customId);
      await waitReal(() => panelMessage.history.length > before);
      check('a /bolt rangkártya-témáinál is ott a szerkesztő gombja', panelMessage.buttons().some((b) => b.customId === 'card-editor:open'), panelMessage.buttons().map((b) => b.customId).join(', '));
    } finally {
      global.fetch = originalFetch;
      relay.stop();
    }
    expectConsole(/Rangkártya-szerkesztő/);
  });

  await section('CE12 lekérdezési ritmus: gyorsan csak mentés körül, nyitott szerkesztőnél 4 mp, egyébként percenként', async () => {
    // A bot minden lekérdezése a weboldal napi függvénykeretéből fogy: nyitott szerkesztő mellett sem kérdezhet folyamatosan 1,5 mp-enként.
    const user = await env.user('Ritmus', 5000);
    let reply = { ok: true, active: 0, orders: [] };
    const originalFetch = global.fetch;
    global.fetch = async (url) => {
      if (url.endsWith('/api/card/poll')) return Response.json(reply);
      if (url.endsWith('/api/card/result')) return Response.json({ ok: true });
      return new Response('not found', { status: 404 });
    };
    const relay = new CardEditorRelay(null, {
      guildId,
      syncUrl: 'https://cs2hun.pages.dev/api/push',
      token: 'titok',
      editorUrl: 'https://cs2hun.hu/kartya',
    });
    const pollOnce = async () => { await relay.poll(); relay.stop(); return relay.nextDelay; };
    try {
      check('nyitott szerkesztő nélkül percenként kérdez', (await pollOnce()) === 60_000, `${relay.nextDelay}`);
      reply = { ok: true, active: 2, orders: [] };
      check('nyitott szerkesztőnél 4 mp-enként kérdez (nem 1,5)', (await pollOnce()) === 4000, `${relay.nextDelay}`);
      reply = { ok: true, active: 1, orders: [{ orderId: 'r1', sid: 'x', userId: user.id, selection: { theme: null, frame: null, glow: null, accent: null } }] };
      check('egy mentés után gyorsan (1,5 mp) kérdez', (await pollOnce()) === 1500, `${relay.nextDelay}`);
      reply = { ok: true, active: 1, orders: [] };
      check('a mentés utáni percben is gyors marad', (await pollOnce()) === 1500, `${relay.nextDelay}`);
      relay.fastUntil = Date.now() - 1;
      check('a gyors szakasz után visszaáll 4 mp-re', (await pollOnce()) === 4000, `${relay.nextDelay}`);
      reply = { ok: true, active: 0, orders: [] };
      check('ha már nincs nyitott szerkesztő, újra percenként', (await pollOnce()) === 60_000, `${relay.nextDelay}`);
    } finally {
      global.fetch = originalFetch;
      relay.stop();
    }
  });

  await section('CE13 a weboldali profilból kért szerkesztő: a link privát üzenetben megy az összekötött tagnak', async () => {
    // A weboldal (Steam-belépéssel) csak a kérést és a Steam-fiókot adja át; a linket a böngésző sosem kapja meg.
    const { ArenaRatings } = require(src('services/arenaRatings.js'));
    const rank = env.load('profil');
    world.client.guilds ??= { cache: new Map([[guildId, world.guild]]) };
    const link = (user, steam) => raw().run(
      'INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)',
      user.id, steam, Date.now(), Date.now(),
    );
    const owner = await env.user('Profilgazda', 20_000);
    const twinA = await env.user('IkerA');
    const twinB = await env.user('IkerB');
    const closed = await env.user('Zartdm');
    closed.dmClosed = true;
    await link(owner, '76561197960280001');
    await link(twinA, '76561197960280002');
    await link(twinB, '76561197960280002');
    await link(closed, '76561197960280004');
    const id = (n) => `kerelem${String(n).padStart(17, '0')}`;
    let requests = [
      { requestId: id(1), steamid: '76561197960280001' },
      { requestId: id(2), steamid: '76561197960280002' },
      { requestId: id(3), steamid: '76561197960280003' },
      { requestId: id(4), steamid: '76561197960280004' },
      { requestId: 'rossz', steamid: '76561197960280001' },
    ];
    const results = [];
    const sessions = [];
    const originalFetch = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.endsWith('/api/card/poll')) return Response.json({ ok: true, active: 0, orders: [], requests });
      if (url.endsWith('/api/card/session')) {
        sessions.push(body);
        return Response.json({ ok: true });
      }
      if (url.endsWith('/api/card/request-result')) {
        results.push(body);
        requests = requests.filter((item) => item.requestId !== body.requestId);
        return Response.json({ ok: true });
      }
      return new Response('not found', { status: 404 });
    };
    const relay = new CardEditorRelay(world.client, {
      guildId,
      syncUrl: 'https://cs2hun.pages.dev/api/push',
      token: 'titok',
      editorUrl: 'https://cs2hun.hu/kartya',
      collectCardData: (guild, user, member) => rank.collectRankCardData(guild, user, member),
      ratings: new ArenaRatings({ guildId }),
    });
    try {
      const dmsBefore = world.dms.length;
      await relay.poll();
      relay.stop();
      const status = (n) => results.find((item) => item.requestId === id(n))?.status;
      check('az egyetlen összekötött tag kapja: sent', status(1) === 'sent', JSON.stringify(results));
      const dm = world.dms.slice(dmsBefore).find((item) => item.to === owner.id);
      const url = dm?.message.buttons().find((button) => button.url)?.url ?? '';
      const ownSession = sessions.find((item) => item.userId === owner.id);
      check('privát üzenetben, a szerkesztő linkjével', Boolean(dm) && url === `https://cs2hun.hu/kartya#${ownSession?.sid}`, url);
      check('a munkamenet a tag saját adataival nyílt', ownSession?.state.balance === 20_000, JSON.stringify(ownSession?.state));
      check('a kétes Steam-fiókhoz nem nyílt munkamenet', !sessions.some((item) => [twinA.id, twinB.id].includes(item.userId)));
      check('az üzenet megmondja, honnan jött a kérés', /weboldalon/.test(dm?.message.text() ?? ''), dm?.message.text());
      check('ha ketten kötötték ugyanahhoz a Steam-fiókhoz: ambiguous, nincs link', status(2) === 'ambiguous'
        && !world.dms.slice(dmsBefore).some((item) => [twinA.id, twinB.id].includes(item.to)));
      check('összekötés nélkül: unlinked', status(3) === 'unlinked');
      check('zárt privát üzenetnél: dm_closed', status(4) === 'dm_closed');
      check('a hibás azonosítójú kérést nem dolgozta fel', !results.some((item) => item.requestId === 'rossz'));
      check('a weboldal az eredményben csak az állapotot kapja, linket nem', results.every((item) => Object.keys(item).sort().join() === 'requestId,status'));
      check('senkitől nem vont le kreditet', (await env.balance(owner)) === 20_000);
      let called = 0;
      relay.schedule = (delay) => { called += 1; relay.nextDelay = delay; };
      relay.pollSoon();
      check('pollSoon: azonnali lekérdezés', called === 1 && relay.nextDelay === 0);
    } finally {
      global.fetch = originalFetch;
      relay.stop();
    }
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
