// Az óránkénti kreditosztás időzítése (src/services/creditAllocator.js): a kredit XP-gyűjtésért jár, óránként egy keretből.
//
//   node scripts/economy-test/credit-payout.js
//
// Amit ellenőriz: egy órán belül hiába indul újra a bot akárhányszor, plusz keretet nem oszt; ha a bot az osztás idején nem
// futott, induláskor 90 mp múlva pótolja; az első osztás után óránként jön a következő.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

const HOUR = 60 * 60 * 1000;
const POOL = 1000;

(async () => {
  const env = await boot({ seed: 5 });
  const { check, section, finish } = createRunner(env);
  const CreditAllocator = require(path.join(__dirname, '..', '..', 'src', 'services', 'creditAllocator.js'));
  const GUILD_ID = '1111997202513006613';
  const { raw } = env.db;

  for (const userId of ['7001', '7002']) {
    // eslint-disable-next-line no-await-in-loop
    await raw.run(
      'INSERT INTO user_stats (guild_id, user_id, text_xp, voice_xp, credit_last_text_snapshot, credit_last_voice_snapshot) VALUES (?, ?, 0, 0, 0, 0)',
      GUILD_ID,
      userId,
    );
  }
  // Folyamatos aktivitás: mindenki percenként kap XP-t.
  const activity = setInterval(() => {
    void raw.run('UPDATE user_stats SET text_xp = text_xp + 10 WHERE guild_id = ?', GUILD_ID);
  }, 60_000);

  let current = null;
  async function restart() {
    current?.stop();
    current = new CreditAllocator({ guildId: GUILD_ID, poolPerHour: POOL, intervalMs: HOUR, initialDelayMs: 90_000 });
    await current.init();
  }
  const total = async () => Number((await raw.get('SELECT SUM(credit_balance) AS total FROM user_stats WHERE guild_id = ?', GUILD_ID)).total ?? 0);
  const runs = async () => Number((await raw.get('SELECT COUNT(*) AS count FROM credit_payout_runs WHERE guild_id = ?', GUILD_ID)).count ?? 0);

  await section('KO1 első indulás, majd óránként', async () => {
    await restart();
    await env.advance(80_000);
    check('80 mp után még nincs osztás', await runs() === 0);
    await env.advance(20_000);
    check('90 mp után az első keret kiosztva', await runs() === 1 && await total() === POOL, `${await runs()} / ${await total()}`);
    await env.advance(2 * HOUR);
    check('utána óránként egy', await runs() === 3 && await total() === 3 * POOL, `${await runs()} / ${await total()}`);
  });

  await section('KO2 sok újraindulás egy órán belül: nincs plusz keret', async () => {
    const before = await total();
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await env.advance(8 * 60_000);
      // eslint-disable-next-line no-await-in-loop
      await restart();
    }
    check('48 perc és 6 újraindulás: semmi plusz', await total() === before, `${await total() - before} kredit`);
    await env.advance(15 * 60_000);
    check('az óra leteltekor megjön az esedékes keret', await total() === before + POOL, `${await total() - before} kredit`);
    await env.advance(HOUR);
    check('és onnantól újra óránként', await total() === before + 2 * POOL, `${await total() - before} kredit`);
  });

  await section('KO3 a bot az osztás idején állt: induláskor pótolja', async () => {
    const before = await total();
    current.stop();
    await env.advance(5 * HOUR);
    check('amíg áll, nincs osztás', await total() === before);
    await restart();
    await env.advance(100_000);
    check('90 mp múlva egy keret jön', await total() === before + POOL, `${await total() - before} kredit`);
  });

  current.stop();
  clearInterval(activity);
  finish();
})();
