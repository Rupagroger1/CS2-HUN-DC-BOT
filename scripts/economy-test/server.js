// /szerver (a tulajdonos kérése, 2026-11-18: az /aktivitás és a régi /szerver-infó egy parancsban, négy füllel).
// Kreditet nem mozgat, de ugyanebben a keretben fut (kamu Discord, memóriás SQLite, virtuális óra).
//
// Végigjárja: a rekordok és átlagok számolását (summarizeRecords: legjobb nap, voice-csúcs, a mai nap az átlagban nem
// számít, a hét napjai), a parancsot az időszakkal, a négy fület (Aktivitás, Csúcsok, CS2 szerver, Adatlap) és a köztük
// váltást (a kész nézet nem készül újra), a CS2 fül Csatlakozás gombját, egy hibás fület (üzenet, a nézet marad), és hogy
// 5 perc után a fülek eltűnnek, a látható nézet marad.
const { boot, createRunner, src } = require('./harness.js');
const { real } = require('./clock.js');

// A kártyák rajzolása valódi időt kér, a taglista- és időkorlát-várakozások viszont a virtuális órán futnak: valódi
// időben várunk, közben a virtuális órát is ugyanannyival léptetjük.
let advanceClock = null;
async function realWait(predicate, ms = 30_000) {
  const deadline = real.dateNow() + ms;
  while (real.dateNow() < deadline && !predicate()) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { real.setTimeout(resolve, 20); });
    // eslint-disable-next-line no-await-in-loop
    if (advanceClock) await advanceClock(20);
  }
  return predicate();
}

(async () => {
  const env = await boot({ seed: 1811, start: Date.UTC(2026, 10, 18, 19, 30, 0) });
  const { world } = env;
  const { check, section, finish, expectConsole } = createRunner(env);
  const statsModule = require(src('services/activityStats.js'));
  const { ArenaServerService } = require(src('services/arenaServer.js'));
  const command = env.load('szerver');
  advanceClock = (ms) => env.advance(ms);

  // Kamu napi rekordok: 20 nap, a 12. napon rekord-üzenet, a 15. napon rekord voice-csúcs; ma kevés adat.
  const now = Date.now();
  const today = statsModule.getZonedParts(now).dayKey;
  const records = new Map();
  const users = [];
  for (let i = 0; i < 3; i += 1) users.push(await env.user(`Aktiv${i}`));
  for (let i = 19; i >= 0; i -= 1) {
    const day = statsModule.shiftDayKey(today, -i);
    const record = statsModule.createDayRecord(day);
    record.firstAt = statsModule.dayStartTimestamp(day) + 60_000;
    record.hours.forEach((bucket, hour) => {
      bucket.m = hour === 20 ? 30 : 2;
      bucket.vs = hour === 21 ? 600 : 60;
      bucket.vp = hour === 21 ? 10 : 1;
    });
    record.peak = { count: 10, at: statsModule.dayStartTimestamp(day) + 21 * 3_600_000 };
    record.joins = 2;
    record.users = { [users[0].id]: { m: 40, v: 120, j: 1 }, [users[1].id]: { m: 10, v: 600, j: 1 } };
    record.channels = { [world.channel.id]: 50 };
    records.set(day, record);
  }
  const recordDay = statsModule.shiftDayKey(today, -7);
  records.get(recordDay).hours[20].m = 500;
  const peakDay = statsModule.shiftDayKey(today, -4);
  records.get(peakDay).peak = { count: 37, at: statsModule.dayStartTimestamp(peakDay) + 21 * 3_600_000 + 15 * 60_000 };
  records.get(today).hours[20].m = 2000; // a mai nap: a rekordban számít, az átlagban nem
  const trackingStartedAt = statsModule.dayStartTimestamp(statsModule.shiftDayKey(today, -19)) - 1;

  let summaryCalls = 0;
  let recordCalls = 0;
  let failRecords = false;
  world.client.activityStats = {
    initialized: true,
    async getSummary(periodKey) {
      summaryCalls += 1;
      const period = statsModule.resolvePeriod(periodKey, Date.now());
      return statsModule.summarizeActivity({ period, records, previousRecords: records, now: Date.now(), trackingStartedAt });
    },
    async getRecords() {
      recordCalls += 1;
      if (failRecords) throw new Error('kamu hiba');
      return statsModule.summarizeRecords({ records, today, now: Date.now(), trackingStartedAt });
    },
  };

  await section('S1 rekordok és átlagok (summarizeRecords)', async () => {
    const result = statsModule.summarizeRecords({ records, today, now, trackingStartedAt });
    check('legtöbb üzenet: a mai nap (2000+), mert a rekordban a mai is számít', result.best.messages?.day === today, JSON.stringify(result.best.messages));
    check('voice-csúcs: 37 fő, időponttal', result.best.peak?.count === 37 && result.best.peak.at === records.get(peakDay).peak.at, JSON.stringify(result.best.peak));
    check('20 nap adat, ebből 19 lezárt (a mai nem)', result.dayCount === 20 && result.completeDays === 19, `${result.dayCount}/${result.completeDays}`);
    const maxHourVoice = result.hourVoice.indexOf(Math.max(...result.hourVoice));
    check('az átlagos nap: voice-ban 21 órakor a legtöbb (10 fő)', maxHourVoice === 21 && Math.abs(result.hourVoice[21] - 10) < 1e-9, JSON.stringify(result.hourVoice));
    const recordWeekday = statsModule.dayKeyWeekday(recordDay);
    const avgOthers = result.weekdayMessages.filter((value, weekday) => weekday !== recordWeekday && value !== null);
    check('az átlagos hét: a rekordnap hétköznapja a legerősebb, a mai 2000 üzenet nem torzít',
      result.weekdayMessages[recordWeekday] > Math.max(...avgOthers) && Math.max(...avgOthers) < 200, JSON.stringify(result.weekdayMessages));
    check('összesítő toplista: a legtöbbet író elöl', result.topChatters[0]?.id === users[0].id && result.topVoice[0]?.id === users[1].id);
  });

  const arena = new ArenaServerService(world.client, {
    guildId: world.guild.id,
    address: '127.0.0.1:27015',
    queryInfo: async () => ({ name: 'CS2 HUN 1v1', map: 'aim_redline_fp', players: 5, maxPlayers: 20, bots: 0, passwordProtected: false }),
    queryPlayers: async () => [{ name: 'Cili', score: 3, durationSeconds: 300 }],
  });
  world.client.arenaServer = arena;
  await arena.refresh();

  // Az adatlaphoz a kamu szervernek kell néhány Discord-adat.
  Object.assign(world.guild, {
    createdTimestamp: Date.UTC(2020, 4, 1),
    memberCount: 1234,
    ownerId: users[0].id,
    premiumTier: 2,
    premiumSubscriptionCount: 9,
    features: [],
    description: null,
    bannerURL: () => null,
    splashURL: () => null,
    discoverySplashURL: () => null,
    iconURL: () => null,
    fetchOwner: async () => world.guild.members.cache.get(users[0].id),
  });
  // A csatornalistához: a @everyone látja a kamu csatornát (nyilvános csatorna).
  const everyone = { id: world.guild.id };
  world.guild.roles = { everyone, cache: new Map([[everyone.id, everyone]]) };
  world.channel.permissionsFor = () => ({ has: () => true });
  world.guild.voiceStates = { cache: new Map() };
  world.guild.bans = { cache: new Map(), fetch: async () => new Map() };

  const asker = await env.user('Kivancsi');
  const interaction = world.command(command, asker, { idoszak: '7nap' });
  const message = () => interaction.replyMessage;
  const tabs = () => (message()?.buttons() ?? []).filter((button) => button.customId?.startsWith('szerver:tab:'));
  const fileName = () => [...(message()?.attachments?.values() ?? [])][0]?.name ?? null;

  await section('S2 /szerver: az Aktivitás fül az időszakkal, négy fül', async () => {
    await realWait(() => Boolean(fileName()) || Boolean(message()?.embedJson?.length));
    check('a parancs neve /szerver', command.data.toJSON().name === 'szerver');
    check('az Aktivitás kártyája a választott időszakkal', fileName() === 'aktivitas-7nap.png', fileName());
    check('négy fül: Aktivitás, Csúcsok, CS2 szerver, Adatlap', tabs().map((button) => button.label).join(',') === 'Aktivitás,Csúcsok,CS2 szerver,Adatlap', JSON.stringify(tabs()));
    check('az aktív fül le van tiltva', tabs().find((button) => button.label === 'Aktivitás')?.disabled === true && tabs().filter((button) => button.disabled).length === 1);
    check('a csatornában mindenki látja', message()?.ephemeral === false);
  });

  const press = async (key, done) => {
    const click = world.press(asker, message(), `szerver:tab:${key}`);
    await realWait(() => done(click));
    return click;
  };

  await section('S3 Csúcsok fül', async () => {
    await press('csucsok', () => fileName() === 'szerver-csucsok.png');
    check('a Csúcsok kártyája', fileName() === 'szerver-csucsok.png', fileName());
    check('a Csúcsok fül aktív', tabs().find((button) => button.label === 'Csúcsok')?.disabled === true);
  });

  await section('S4 CS2 szerver fül: az élő állapot, Csatlakozás gombbal', async () => {
    await press('cs2', () => (message()?.embedJson?.length ?? 0) > 0);
    const text = message()?.text() ?? '';
    check('az aréna kártyája: online, pálya, connect sor', /1v1 Aréna/.test(text) && /Online/.test(text) && /connect 127\.0\.0\.1:27015/.test(text), text);
    check('kép nélkül (az előző fül képe lekerült)', fileName() === null);
    const links = (message()?.buttons() ?? []).filter((button) => button.url);
    check('Csatlakozás és Részletek gomb a fülek alatt', links.length === 2 && links[0].url === 'https://cs2hun.hu/1v1#csatlakozas', JSON.stringify(links));
  });

  await section('S5 Adatlap fül, majd vissza az Aktivitásra (nem készül újra)', async () => {
    await press('adatlap', () => fileName() === 'szerver-info.png' || /1234|1 234/.test(message()?.text() ?? ''));
    check('a szerver adatlapja (kép vagy szöveges tartalék)', fileName() === 'szerver-info.png' || /1 234|1234/.test(message()?.text() ?? ''), `${fileName()} ${message()?.text()}`);
    await press('aktivitas', () => fileName() === 'aktivitas-7nap.png');
    check('vissza az Aktivitásra: a kész kép jön, nem kérdez újra', fileName() === 'aktivitas-7nap.png' && summaryCalls === 1, String(summaryCalls));
    await press('csucsok', () => fileName() === 'szerver-csucsok.png');
    check('a Csúcsok is a kész nézetből', recordCalls === 1, String(recordCalls));
  });

  await section('S6 hibás fül: üzenet a megnyomónak, a nézet marad', async () => {
    failRecords = true;
    expectConsole(/\/szerver fülváltás sikertelen \(csucsok\): kamu hiba/);
    const second = world.command(command, asker, {});
    await realWait(() => Boolean([...(second.replyMessage?.attachments?.values() ?? [])][0]?.name));
    const click = world.press(asker, second.replyMessage, 'szerver:tab:csucsok');
    await realWait(() => click.followUps?.length > 0);
    check('a megnyomó üzenetet kap', /nem tölthető be/.test(click.followUps?.[0]?.text() ?? ''), click.followUps?.[0]?.text());
    check('a kép marad az Aktivitáson (alapból: ma)', [...second.replyMessage.attachments.values()][0]?.name === 'aktivitas-ma.png'
      && second.replyMessage.buttons().find((button) => button.label === 'Aktivitás')?.disabled === true);
    failRecords = false;
  });

  await section('S7 5 perc után a fülek eltűnnek, a nézet marad', async () => {
    await env.advance(5 * 60_000 + 1000);
    await realWait(() => tabs().length === 0, 5000);
    check('nincs több fül', tabs().length === 0, JSON.stringify(message()?.buttons()));
    check('a Csúcsok kártyája maradt', fileName() === 'szerver-csucsok.png', fileName());
  });

  finish();
})();
