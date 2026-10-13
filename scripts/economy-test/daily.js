// /napi: napi jutalom, sorozat (20 napig nő), kihagyott nap, budapesti éjfél, óraátállítás, dupla kérés.
const { boot, createRunner, parseNumber } = require('./harness.js');

const BASE = 2000;
const BONUS = 150;
const CAP = 20;
const reward = (streak) => BASE + (Math.min(streak, CAP) - 1) * BONUS;

(async () => {
  // 2026. október 20., 10:00 budapesti idő (a téli óraátállítás október 25-én van).
  const env = await boot({ seed: 51, start: Date.UTC(2026, 9, 20, 8, 0, 0) });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const daily = env.load('napi');
  const DAY = 24 * 60 * 60 * 1000;

  const budapest = (ms) => new Intl.DateTimeFormat('hu-HU', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(ms));

  async function claim(user) {
    const command = world.command(daily, user);
    await env.advance(1500);
    return command;
  }

  await section('DA1 első felvétel, majd újra ugyanazon a napon', async () => {
    const user = await env.user('Napi', 0);
    const first = await claim(user);
    check('első nap 2000 kredit', (await env.balance(user)) === BASE && /2[\s  ]?000/.test(first.replyMessage.text()), first.replyMessage?.text());
    check('a válasz privát', first.replyMessage.ephemeral === true);
    const second = await claim(user);
    check('ugyanazon a napon nem adható újra', (await env.balance(user)) === BASE && /Ma már/.test(second.replyMessage.text()), second.replyMessage?.text());
  });

  await section('DA2 sorozat 25 napon át: 150-nel nő, 20 napnál megáll', async () => {
    const user = await env.user('Hűseges', 0);
    let expected = 0;
    let wrong = 0;
    for (let day = 1; day <= 25; day += 1) {
      const command = await claim(user); // eslint-disable-line no-await-in-loop
      expected += reward(day);
      // eslint-disable-next-line no-await-in-loop
      if ((await env.balance(user)) !== expected) wrong += 1;
      const streakText = command.replyMessage.field('Sorozat') ?? '';
      if (parseNumber(streakText.split('\n')[1]) !== day) wrong += 1;
      await env.advance(DAY - 1500); // eslint-disable-line no-await-in-loop
    }
    check('25 napból minden jutalom és sorozat pontos (benne a téli óraátállítás)', wrong === 0, `${wrong} eltérés`);
    check('a 25. napon is a 20 napos maximum jár', reward(25) === reward(20));
  });

  await section('DA3 kihagyott nap után a sorozat újraindul', async () => {
    const user = await env.user('Kihagyo', 0);
    await claim(user);
    await env.advance(DAY);
    await claim(user);
    await env.advance(2 * DAY);
    const after = await claim(user);
    check('a kihagyás után újra 1 napos sorozat (2000)', (await env.balance(user)) === reward(1) + reward(2) + reward(1), `${await env.balance(user)}`);
    check('a sorozat kiírása 1 nap', parseNumber((after.replyMessage.field('Sorozat') ?? '').split('\n')[1]) === 1, after.replyMessage.field('Sorozat'));
  });

  await section('DA4 a nap budapesti éjfélkor vált (23:59 → 00:01)', async () => {
    // Előre a következő budapesti 23:59-re.
    let guard = 0;
    while (!budapest(Date.now()).endsWith('23:59') && guard < 2000) {
      await env.advance(60_000); // eslint-disable-line no-await-in-loop
      guard += 1;
    }
    const user = await env.user('Ejfeli', 0);
    await claim(user);
    await env.advance(2 * 60_000);
    const next = await claim(user);
    check('éjfél után két perccel már az új nap jutalma jár', (await env.balance(user)) === reward(1) + reward(2), `${budapest(Date.now())}: ${next.replyMessage?.text()}`);
  });

  await section('DA5 két /napi egyszerre: csak egy jutalom', async () => {
    const user = await env.user('Ketszer', 0);
    const a = world.command(daily, user);
    const b = world.command(daily, user);
    await env.advance(2000);
    check('csak egyszer kapott jutalmat', (await env.balance(user)) === BASE, `${await env.balance(user)}`);
    check('a másik kérés „Ma már” választ kapott', [a, b].some((c) => /Ma már/.test(c.replyMessage?.text() ?? '')));
  });

  await section('DA6 lassú adatbázis: a jutalom nem vész el és a tag választ kap', async () => {
    const user = await env.user('Turelmes', 0);
    env.db.latencyMs = 700;
    const command = world.command(daily, user);
    await env.advance(20_000);
    env.db.latencyMs = 0;
    check('a jutalom jóváírva', (await env.balance(user)) === BASE);
    check('a tag látja a választ (nem „Az interakció sikertelen”)', /2[\s  ]?000/.test(command.replyMessage?.text() ?? ''), command.replyMessage?.text() ?? '(nincs válasz)');
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
