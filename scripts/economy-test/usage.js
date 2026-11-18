// /admin parancshasználat és a parancsnapló összesítője (a tulajdonos kérése, 2026-11-18: „csak hasznos parancsok
// legyenek, amik ki vannak használva”). Kreditet nem mozgat, de ugyanebben a keretben fut (kamu Discord, memóriás SQLite,
// virtuális óra).
//
// Végigjárja: a hívások rögzítését és mentését, a 7 és 30 napos és a teljes összesítést (hívás, különböző tag), hogy a
// sosem használt parancsok is szerepelnek 0-val, a sorrendet, a régi hívások kezelését, az óránkénti frissítést és a
// runtime-state-nek szóló jelzést, a /admin parancshasználat kártyáját (jogosultsággal és anélkül), a /admin pinget, és
// hogy a megszűnt parancsok régi hívásai külön sorba kerülnek (nem tűnnek élő, de nem használt parancsnak).
const { boot, createRunner, src } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 1811, start: Date.UTC(2026, 10, 18, 12, 0, 0) });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const { CommandUsageLog } = require(src('services/commandUsageLog.js'));
  const admin = env.load('admin');
  const DAY = 24 * 60 * 60 * 1000;
  const ADMIN_ROLE = '1112155595475271791';

  let interactionId = 900000000000000000n;
  const fakeCall = (user, commandName, usedAt) => ({
    id: String(interactionId += 1n),
    guildId: world.guild.id,
    user,
    commandName,
    createdTimestamp: usedAt,
    options: { getSubcommandGroup: () => null, getSubcommand: () => null },
  });

  const log = new CommandUsageLog();
  world.client.commandUsageLog = log;
  world.client.commands = new Map([
    ['rank', admin], ['stat', admin], ['ping', admin], ['parositas', { data: { toJSON: () => ({ name: 'parositas', name_localizations: { hu: 'párosítás' } }) } }],
  ]);
  // Mint az index.js-ben: a betöltött parancsok neve (a sosem használtakhoz). Az időzítőket a végén leállítjuk.
  log.init({ commandNames: () => [...world.client.commands.keys()] });
  const users = [];
  for (let i = 0; i < 4; i += 1) users.push(await env.user(`Tag${i}`));

  await section('U1 rögzítés, mentés és összesítés', async () => {
    const now = Date.now();
    // rank: 6 hívás 3 tagtól (ebből 2 régebbi 7 napnál), stat: 2 hívás 1 tagtól 40 napja, ping: semmi.
    for (const [user, ago] of [[users[0], 1], [users[0], 2], [users[1], 3], [users[2], 10], [users[2], 12], [users[1], 20]]) {
      log.record(fakeCall(user, 'rank', now - ago * DAY));
    }
    log.record(fakeCall(users[3], 'stat', now - 40 * DAY));
    log.record(fakeCall(users[3], 'stat', now - 41 * DAY));
    log.record(fakeCall(users[3], 'parositas', now - 1000));
    log.record({ ...fakeCall(users[0], 'rank', now), user: { id: '1', bot: true } });
    check('a bot hívása nem kerül a pufferbe', log.pending.length === 9, log.pending.length);
    const summary = await log.summarize({ now });
    check('a pufferben lévő hívások is benne vannak (mentés előtte)', log.pending.length === 0 && summary.total === 9, JSON.stringify(summary));
    const byName = Object.fromEntries(summary.commands.map((entry) => [entry.name, entry]));
    check('rank: 6 hívás, 3 tag (30 nap); 3 hívás az utolsó 7 napban', byName.rank?.uses30 === 6 && byName.rank.users30 === 3 && byName.rank.uses7 === 3 && byName.rank.uses === 6, JSON.stringify(byName.rank));
    check('stat: 30 napja nem használták, de összesen 2', byName.stat?.uses30 === 0 && byName.stat.uses === 2 && byName.stat.users === 1, JSON.stringify(byName.stat));
    check('ping: sosem használt parancs is szerepel, 0-val', byName.ping?.uses === 0 && byName.ping.uses30 === 0 && byName.ping.lastAt === null, JSON.stringify(byName.ping));
    check('sorrend: a 30 napos használat szerint csökkenő', summary.commands[0].name === 'rank' && summary.commands[1].name === 'parositas', summary.commands.map((entry) => entry.name).join(','));
    check('a napló kezdete és a különböző tagok száma', summary.firstAt === new Date(now - 41 * DAY).toISOString() && summary.users === 4, JSON.stringify(summary));
    const again = await log.summarize({ now });
    check('ugyanaz a hívás kétszer nem számít (a mentés ismétlése sem)', again.total === 9);
  });

  await section('U2 az óránkénti összesítő és a runtime-state jelzése', async () => {
    const fresh = new CommandUsageLog();
    let notified = 0;
    fresh.init({ commandNames: () => ['rank', 'ping'], onSummary: () => { notified += 1; } });
    check('indulás után még nincs összesítő', fresh.getCachedSummary() === null);
    await env.until(() => fresh.getCachedSummary() !== null, { maxMs: 40_000, stepMs: 1000 });
    check('fél perc után elkészül, és jelez (a runtime-state rögtön írja)', fresh.getCachedSummary()?.total >= 9 && notified === 1, String(notified));
    await env.advance(60 * 60 * 1000 + 1000);
    await env.until(() => notified >= 2, { maxMs: 5000, stepMs: 500 });
    check('óránként frissül', notified >= 2, String(notified));
    fresh.stop();
  });

  await section('U3 /admin parancshasználat', async () => {
    const owner = await env.user('Admin');
    world.guild.members.cache.get(owner.id).roles.cache.set(ADMIN_ROLE, { id: ADMIN_ROLE });
    const interaction = world.command(admin, owner, { subcommand: 'parancshasznalat' });
    await env.until(() => /Parancshasználat/.test(interaction.replyMessage?.text() ?? '') && !/Parancshasználat…/.test(interaction.replyMessage?.text() ?? ''), { maxMs: 10_000 });
    const text = interaction.replyMessage?.text() ?? '';
    check('a kártya: cím, a napló kezdete, összesítés', /📊 Parancshasználat/.test(text) && /óta fut/.test(text) && /összesen \*\*\d+\*\* hívás/.test(text), text);
    check('a használt parancsok a 30 napos számmal', /\/rank/.test(text) && /6 · +3 fő\` \/rank/.test(text), text);
    check('a magyar név látszik (/párosítás)', /\/párosítás/.test(text), text);
    check('a 30 napja nem használtak külön listában, a teljes számmal', /30 napja senki nem használta/.test(text) && /\/stat \(összesen 2\)/.test(text) && /\/ping \(összesen 0\)/.test(text), text);
    check('csak az adminnak látszik', interaction.replyMessage?.ephemeral === true);
    const stranger = await env.user('Tag');
    const denied = world.command(admin, stranger, { subcommand: 'parancshasznalat' });
    await env.until(() => Boolean(denied.replyMessage?.text()), { maxMs: 5000 });
    check('admin rang nélkül: nincs hozzáférés', /csak adminisztrátorok/.test(denied.replyMessage?.text() ?? ''), denied.replyMessage?.text());
  });

  await section('U4 /admin ping: a régi /ping kinézete (a tulajdonos kérése, 2026-11-18)', async () => {
    const owner = await env.user('PingAdmin');
    world.guild.members.cache.get(owner.id).roles.cache.set(ADMIN_ROLE, { id: ADMIN_ROLE });
    world.client.ws = { ping: 87 };
    const interaction = world.command(admin, owner, { subcommand: 'ping' });
    await env.until(() => interaction.replyMessage?.title?.() === 'Ping eredmények', { maxMs: 10_000 });
    const message = interaction.replyMessage;
    const embed = message?.embedJson?.[0] ?? {};
    const latency = message?.field('Válaszidők') ?? '';
    check('a régi embed: cím, állapotszöveg, Válaszidők mező, üzemidő a láblécben, időbélyeg',
      embed.title === 'Ping eredmények' && embed.description === 'Minden rendben, a bot gyorsan reagál.'
      && /^Üzemidő: /.test(embed.footer?.text ?? '') && Boolean(embed.timestamp) && !message.v2, JSON.stringify(embed));
    check('a régi sorok: jelerősség-emoji, a szám kódként (WS, oda-vissza, adatbázis)',
      /^<:pinggood:\d+> Élő kapcsolat \(WS\): `87 ms`$/m.test(latency)
      && /^<:ping(good|mid|bad):\d+> Üzenet oda-vissza: `\d+ ms`$/m.test(latency)
      && /^<:ping(good|mid|bad):\d+> Adatbázis: `\d+ ms`$/m.test(latency), latency);
    check('a régi zöld szín, ha minden gyors', embed.color === 0x16a34a, String(embed.color));
    check('mint régen: a csatornában mindenki látja, a „Pingelés...” helyén az eredmény', message.ephemeral === false && !message.content, message.content);
    check('Újramérés gomb', message.activeButtons().some((button) => button.customId === 'ping:refresh' && button.label === 'Újramérés'), JSON.stringify(message.buttons()));

    world.client.ws = { ping: 220 };
    await env.advance(4000);
    const press = world.press(owner, message, 'ping:refresh');
    await env.until(() => /`220 ms`/.test(message.field('Válaszidők') ?? ''), { maxMs: 5000 });
    check('az újramérés frissíti a kártyát (közepes WS → sárga)', /<:pingmid:\d+> Élő kapcsolat \(WS\): `220 ms`/.test(message.field('Válaszidők') ?? '')
      && message.embedJson[0]?.color === 0xf59e0b && message.embedJson[0]?.description === 'A bot működik, de egy kicsit lassabb a szokásosnál.', message.text());
    check('a gombnyomás nyugtázva (deferUpdate)', press.calls.includes('deferUpdate'), JSON.stringify(press.calls));
    await env.advance(61_000);
    await env.until(() => message.buttons().length === 0, { maxMs: 5000 });
    check('egy perc után a gomb eltűnik, az eredmény marad', message.buttons().length === 0 && message.title() === 'Ping eredmények');

    const member = await env.user('PingTag');
    const denied = world.command(admin, member, { subcommand: 'ping' });
    await env.until(() => Boolean(denied.replyMessage?.text()), { maxMs: 5000 });
    check('rang nélkül: nincs hozzáférés (csak a hívó látja)', /csak adminisztrátorok/.test(denied.replyMessage?.text() ?? '') && denied.replyMessage?.ephemeral === true);
  });

  await section('U5 megszűnt parancsok (a 2026-11-18-i szűrés után a régi nevek még a naplóban vannak)', async () => {
    const now = Date.now();
    // A /fej-vagy-írás (coinflip) megszűnt: a betöltött parancsok között nincs, de a régi hívásai a naplóban maradnak.
    log.record(fakeCall(users[0], 'coinflip', now - 2 * DAY));
    log.record(fakeCall(users[1], 'coinflip', now - 3 * DAY));
    const summary = await log.summarize({ now });
    const byName = Object.fromEntries(summary.commands.map((entry) => [entry.name, entry]));
    check('a megszűnt parancs active: false, a hívásai megmaradnak', byName.coinflip?.active === false && byName.coinflip.uses30 === 2, JSON.stringify(byName.coinflip));
    check('a betöltött parancsok active: true (a sosem használt is)', byName.rank?.active === true && byName.ping?.active === true && byName.parositas?.active === true, JSON.stringify(summary.commands.map((entry) => [entry.name, entry.active])));
    const unknown = new CommandUsageLog();
    const loose = await unknown.summarize({ now });
    check('ha a betöltött parancsok listája nem ismert, mindegyik élőnek számít', loose.commands.length > 0 && loose.commands.every((entry) => entry.active === true), JSON.stringify(loose.commands.map((entry) => [entry.name, entry.active])));

    const owner = await env.user('Admin2');
    world.guild.members.cache.get(owner.id).roles.cache.set(ADMIN_ROLE, { id: ADMIN_ROLE });
    const interaction = world.command(admin, owner, { subcommand: 'parancshasznalat' });
    await env.until(() => /Parancshasználat/.test(interaction.replyMessage?.text() ?? '') && !/Parancshasználat…/.test(interaction.replyMessage?.text() ?? ''), { maxMs: 10_000 });
    const text = interaction.replyMessage?.text() ?? '';
    const [main, removedPart = ''] = text.split('Megszűnt parancsok');
    check('a kártyán külön sorban: Megszűnt parancsok, a 30 napos számmal', /\/coinflip \(2\)/.test(removedPart), text);
    check('a megszűnt parancs nincs az élő listákban', !/coinflip/.test(main), main);
    check('az élő parancsok listája változatlan', /6 · +3 fő\` \/rank/.test(main) && /\/ping \(összesen 0\)/.test(main), main);
  });

  log.stop();
  finish();
})();
