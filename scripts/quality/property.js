// Véletlen esetekkel kereső próbák (fast-check): kreditduplázás, eltűnő kredit, negatív egyenleg, hibás kifizetés.
//
// A sima próbák előre kitalált eseteket néznek; ez több száz véletlen műveletsort futtat a valódi gazdasági kódon (memóriás
// adatbázis, egyszerre érkező műveletek, elveszett adatbázis-válaszok), és szabályokat ellenőriz, amelyeknek mindig igaznak
// kell lenniük. Hibánál a legrövidebb hibás esetet írja ki, és a magot (seed), amellyel újra lefuttatható:
//
//   node scripts/quality/property.js
//   FC_SEED=123 FC_RUNS=2000 node scripts/quality/property.js     (FC_SEED=random: minden futás más eseteket próbál)
const fc = require('fast-check');
const { boot, createRunner, src } = require('../economy-test/harness.js');

const SEED = process.env.FC_SEED === 'random' ? Date.now() % 2 ** 31 : Number(process.env.FC_SEED ?? 20261225);
const RUNS = Number(process.env.FC_RUNS ?? 200);

(async () => {
  const env = await boot({ seed: SEED });
  const { check, section, finish, log } = createRunner(env);
  const guild = env.world.guild.id;
  const economy = require(src('services/economy.js'));
  const { openPot, recoverOpenStakes } = require(src('services/stakeLedger.js'));
  const CreditAllocator = require(src('services/creditAllocator.js'));
  const crash = require(src('services/crashGame.js'));
  const mines = require(src('services/minesGame.js'));
  const roulette = require(src('services/rouletteGame.js'));
  const slot = require(src('services/slotGame.js'));
  const skill = require(src('services/arenaSkill.js'));
  log(`Mag (seed): ${SEED}, esetek szabályonként: ${RUNS}`);

  async function property(name, prop, scale = 1) {
    try {
      await fc.assert(prop, { seed: SEED, numRuns: Math.max(20, Math.round(RUNS * scale)) });
      check(name, true);
    } catch (error) {
      check(name, false, `${error.message}${error.cause ? `\n${error.cause.message}` : ''}`);
    }
  }
  const must = (condition, message) => { if (!condition) throw new Error(message); };

  // --- Kreditmozgások ---------------------------------------------------------------------------------------------------
  const amount = fc.oneof(fc.integer({ min: 1, max: 3000 }), fc.integer({ min: 1, max: 60_000 }));
  const who = fc.integer({ min: 0, max: 2 });
  const crate = { id: 'proba', price: 500, loot: [{ name: 'Olcsó', chance: 9, sellMin: 1, sellMax: 400 }, { name: 'Kés', chance: 1, sellMin: 900, sellMax: 9000 }] };
  const operation = fc.oneof(
    fc.record({ type: fc.constant('transfer'), a: who, b: who, amount }),
    fc.record({ type: fc.constant('crate'), a: who }),
    fc.record({ type: fc.constant('sellAll'), a: who }),
    fc.record({ type: fc.constant('sellOne'), a: who, times: fc.integer({ min: 1, max: 3 }) }),
    fc.record({ type: fc.constant('sellBatch'), a: who, repeat: fc.boolean() }),
    fc.record({ type: fc.constant('game'), a: who, amount, win: fc.integer({ min: 0, max: 5 }), end: fc.constantFrom('settle', 'refund', 'double') }),
    fc.record({ type: fc.constant('remove'), a: who, amount }),
    fc.record({ type: fc.constant('add'), a: who, amount }),
  );
  const balances = async (users) => Promise.all(users.map((user) => env.balance(user)));
  const sum = (values) => values.reduce((total, value) => total + value, 0);

  // Egy művelet; a visszaadott szám: mennyivel változott ettől a játékosok pénze összesen (a művelet saját eredménye szerint).
  async function perform(op, users) {
    const userId = users[op.a].id;
    const ignore = () => null;
    if (op.type === 'transfer') {
      await economy.transferCredits(guild, userId, users[op.b].id, op.amount).catch(ignore);
      return 0;
    }
    if (op.type === 'crate') return (await economy.openCrate({ guildId: guild, userId, crate }).catch(ignore)) ? -crate.price : 0;
    if (op.type === 'sellAll') return (await economy.sellAllItems({ guildId: guild, userId }).catch(ignore))?.totalValue ?? 0;
    if (op.type === 'sellOne') {
      const [item] = (await economy.listInventory({ guildId: guild, userId, limit: 1 })).items;
      if (!item) return 0;
      const sold = await Promise.all(Array.from({ length: op.times }, () => economy.sellItem({ guildId: guild, userId, itemId: item.id }).catch(ignore)));
      must(sold.filter(Boolean).length <= 1, 'ugyanaz a tárgy többször kelt el');
      return sum(sold.map((entry) => entry?.sellValue ?? 0));
    }
    if (op.type === 'sellBatch') {
      const { items } = await economy.listInventory({ guildId: guild, userId, limit: 5 });
      if (!items.length) return 0;
      const ids = items.map((item) => item.id);
      const result = await economy.sellItemsBatch({ guildId: guild, userId, itemIds: op.repeat ? [...ids, ...ids] : ids }).catch(ignore);
      return result?.totalValue ?? 0;
    }
    if (op.type === 'game') {
      const pot = openPot({ guildId: guild, game: 'próba' });
      if ((await pot.stake(userId, op.amount).catch(ignore)) === null) return 0;
      if (op.end === 'refund') {
        await pot.refund('próba');
        return 0;
      }
      const payout = [{ userId, amount: op.amount * op.win }];
      if (op.end === 'double') await Promise.all([pot.settle(payout, 'próba'), pot.settle(payout, 'próba')]);
      else await pot.settle(payout, 'próba');
      return op.amount * (op.win - 1);
    }
    if (op.type === 'remove') return (await economy.removeCredits(guild, userId, op.amount).catch(ignore)) === null ? 0 : -op.amount;
    return (await economy.addCredits(guild, userId, op.amount).catch(ignore)) === null ? 0 : op.amount;
  }

  await section('Kreditmozgások: véletlen, részben egyszerre érkező műveletek', async () => {
    await property('nem keletkezik és nem tűnik el kredit, senki nem megy mínuszba', fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: 80_000 }), { minLength: 3, maxLength: 3 }),
      fc.array(fc.array(operation, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 6 }),
      async (start, batches) => {
        const users = [];
        for (const balance of start) users.push(await env.user('Veletlen', balance)); // eslint-disable-line no-await-in-loop
        let expected = sum(start);
        for (const batch of batches) {
          // eslint-disable-next-line no-await-in-loop
          expected += sum(await Promise.all(batch.map((op) => perform(op, users))));
          const now = await balances(users); // eslint-disable-line no-await-in-loop
          must(now.every((value) => Number.isInteger(value) && value >= 0), `hibás egyenleg: ${now}`);
          must(sum(now) === expected, `összesen ${sum(now)} kredit van, ${expected} helyett`);
        }
      },
    ));

    await property('küldés: pontosan az összeg megy át, vagy semmi; a napi fogadási limit nem léphető át', fc.asyncProperty(
      fc.array(amount, { minLength: 1, maxLength: 8 }),
      async (amounts) => {
        const [from, to] = [await env.user('Kuldo', 200_000), await env.user('Cimzett', 0)];
        const sent = await Promise.all(amounts.map((value) => economy.transferCredits(guild, from.id, to.id, value).then(() => value, () => 0)));
        const [left, got] = await balances([from, to]);
        must(got === sum(sent) && left === 200_000 - got, `elküldve ${sum(sent)}, megérkezett ${got}, maradt ${left}`);
        must(got <= 50_000, `a napi limit fölött: ${got}`);
      },
    ));
  });

  await section('Bent lévő tétek: újraindulás és elveszett adatbázis-válasz', async () => {
    await property('a félbemaradt tét induláskor pontosan egyszer jár vissza', fc.asyncProperty(
      fc.array(fc.tuple(who, fc.integer({ min: 1, max: 4000 }), fc.boolean()), { minLength: 1, maxLength: 8 }),
      async (stakes) => {
        const users = [await env.user('Bent', 10_000), await env.user('Bent', 10_000), await env.user('Bent', 10_000)];
        const before = await balances(users);
        const lost = [0, 0, 0];
        for (const [index, value, finished] of stakes) {
          const pot = openPot({ guildId: guild, game: 'próba' });
          const taken = await pot.stake(users[index].id, value).catch(() => null); // eslint-disable-line no-await-in-loop
          if (taken !== null && finished) {
            await pot.settle([], 'próba'); // eslint-disable-line no-await-in-loop
            lost[index] += value;
          }
        }
        await Promise.all([recoverOpenStakes({ bootId: 'uj-indulas' }), recoverOpenStakes({ bootId: 'uj-indulas' })]);
        const after = await balances(users);
        must(after.every((value, i) => value === before[i] - lost[i]), `${before} -> ${after}, elveszett: ${lost}`);
      },
    ), 0.5);

    await property('elszámolás közben megszakadó kapcsolat: a nyeremény egyszer jár, a tét nem vész el', fc.asyncProperty(
      fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 0, max: 5 }), fc.constantFrom(/DELETE FROM app_state/, /UPDATE user_stats/, /INSERT INTO app_state/),
      async (value, win, match) => {
        const user = await env.user('Szakadas', 10_000);
        const pot = openPot({ guildId: guild, game: 'próba' });
        await pot.stake(user.id, value);
        env.db.fail({ match, times: 1 });
        const settling = pot.settle([{ userId: user.id, amount: value * win }], 'próba');
        await env.advance(2000);
        const { ok } = await settling;
        env.db.clearFaults();
        must(ok, 'a második próbálkozás sem számolt el');
        must((await env.balance(user)) === 10_000 - value + value * win, `egyenleg: ${await env.balance(user)}`);
      },
    ), 0.5);
  });

  await section('Óránkénti kreditosztás', async () => {
    const payoutGuild = `${guild}1`;
    await property('a keret pontosan kiosztva, a második osztás ugyanazért nem fizet újra', fc.asyncProperty(
      fc.array(fc.tuple(fc.integer({ min: 0, max: 20_000 }), fc.integer({ min: 0, max: 20_000 })), { minLength: 1, maxLength: 12 }),
      fc.integer({ min: 1, max: 100_000 }),
      async (gains, pool) => {
        await env.db.raw.run('DELETE FROM user_stats WHERE guild_id = ?', payoutGuild);
        for (const [index, [text, voice]] of gains.entries()) {
          // eslint-disable-next-line no-await-in-loop
          await env.db.raw.run(
            'INSERT INTO user_stats (guild_id, user_id, text_xp, voice_xp, credit_last_text_snapshot, credit_last_voice_snapshot) VALUES (?, ?, ?, ?, 0, 0)',
            payoutGuild, `u${index}`, text, voice,
          );
        }
        const total = async () => Number((await env.db.raw.get('SELECT SUM(credit_balance) AS total FROM user_stats WHERE guild_id = ?', payoutGuild)).total);
        const allocator = new CreditAllocator({ guildId: payoutGuild, poolPerHour: pool });
        await allocator.allocate();
        const active = gains.some(([text, voice]) => text + voice > 0);
        must((await total()) === (active ? pool : 0), `kiosztva ${await total()}, a keret ${pool}`);
        await allocator.allocate();
        must((await total()) === (active ? pool : 0), 'a második osztás is fizetett');
      },
    ), 0.5);
  });

  // --- Játékszabályok -----------------------------------------------------------------------------------------------------
  await section('Kaszinójátékok: kifizetések', async () => {
    const stake = fc.integer({ min: 1, max: 1_000_000 });
    const unit = fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true });
    await property('crash: 1× és 25× között zuhan, kiszállni csak előtte lehet, a kifizetés egész és nem több a szorzónál', fc.property(
      unit, fc.integer({ min: 0, max: 60_000 }), stake,
      (u, elapsed, value) => {
        const point = crash.rollCrashPoint(() => u);
        must(point >= 1 && point <= 25, `lezuhanási pont: ${point}`);
        const out = crash.cashOutAt(elapsed, point);
        must(out === null ? crash.multiplierAt(elapsed) >= point : out >= 1 && out < point, `kiszállás: ${out} / ${point}`);
        const payout = crash.payoutFor(value, out ?? 0);
        must(Number.isInteger(payout) && payout <= value * (out ?? 0) + 1e-6, `kifizetés: ${payout}`);
      },
    ), 5);
    await property('crash: a lezuhanási pont a házelőnnyel számolt (u × pont ≤ 0,96, 1× felett)', fc.property(unit, (u) => {
      const point = crash.rollCrashPoint(() => u);
      must(point === 1 || point * (1 - u) <= 0.96 + 1e-9, `${point}`);
      must(point === 25 || point >= Math.floor((0.96 / (1 - u)) * 100) / 100 - 1e-9, `túl kicsi: ${point}`);
    }), 5);
    await property('crash: az idő és a szorzó összetartozik', fc.property(fc.integer({ min: 100, max: 2500 }), (cents) => {
      const at = crash.timeToReach(cents / 100);
      must(crash.multiplierAt(at) >= cents / 100 - 1e-9 && (at < 2 || crash.multiplierAt(at - 2) < cents / 100), `${cents / 100}× ideje: ${at}`);
    }), 5);

    await property('aknamező: egy mező egyszer fedhető fel, a szorzó nő, a várható visszatérítés sosem több 96%-nál', fc.property(
      fc.integer({ min: 1, max: 24 }), fc.array(unit, { minLength: 24, maxLength: 24 }), fc.array(fc.integer({ min: -1, max: 25 }), { maxLength: 40 }), stake,
      (bombs, rolls, picks, value) => {
        const next = rolls.values();
        const round = mines.createRound({ stake: value, bombs, random: () => next.next().value });
        must(round.bombCells.size === bombs, `C4-ek: ${round.bombCells.size}`);
        for (const cell of picks) {
          const previous = mines.currentMultiplier(round);
          const known = round.revealed.has(cell) || round.status !== 'playing' || cell < 0 || cell > 24;
          const { result, autoCashOut } = mines.reveal(round, cell);
          must((result === 'ignored') === known, `${cell}: ${result}`);
          if (result === 'bomb') must(round.bombCells.has(cell) && round.status === 'busted', 'C4 után is él a kör');
          if (result === 'safe') {
            const current = mines.currentMultiplier(round);
            const survive = 1 / mines.fairMultiplier(round.revealed.size, bombs);
            must((current > previous || current === 25 || round.revealed.size === 1) && current <= 25, `szorzó: ${previous} -> ${current}`);
            must(survive * current <= 0.96 + 1e-9, `várható visszatérítés: ${survive * current}`);
            must(autoCashOut === (current >= 25 || round.revealed.size === 25 - bombs), `automatikus kiszállás: ${autoCashOut}`);
          }
        }
      },
    ), 2);

    await property('rulett: a kifizetés a 37 mezőn összesen pont 36 tét (egy nulla a ház előnye)', fc.property(
      fc.constantFrom(...Object.keys(roulette.OUTSIDE_BETS), ...Array.from({ length: 37 }, (_, n) => `n:${n}`)), stake,
      (key, value) => {
        const total = sum(Array.from({ length: 37 }, (_, pocket) => roulette.payoutFor(key, value, pocket)));
        must(total === 36 * value, `${key}: ${total / value}`);
      },
    ));
    await property('rulett: hibás tétkulcs nem fizet, a pörgetés mindig 0–36', fc.property(fc.string(), unit, (key, u) => {
      const pocket = roulette.rollPocket(() => u);
      must(Number.isInteger(pocket) && pocket >= 0 && pocket <= 36, `${pocket}`);
      if (!roulette.betInfo(key)) must(roulette.payoutFor(key, 100, pocket) === 0, key);
    }));

    const symbol = fc.constantFrom(...slot.SYMBOLS);
    await property('nyerőgép: a kifizetés a vonalak összege, lefelé kerekítve', fc.property(
      fc.array(fc.array(symbol, { minLength: 3, maxLength: 3 }), { minLength: 3, maxLength: 3 }), stake,
      (grid, value) => {
        let half = 0;
        for (const { cells } of slot.PAYLINES) {
          const [a, b, c] = cells.map(([row, column]) => grid[row][column]);
          if (a === b) half += a.tripleMult * (b === c ? 2 : 1);
        }
        const { payout, multiple } = slot.evaluateGrid(grid, value);
        must(payout === Math.floor((value * half) / 10) && multiple === half / 10, `${payout}, várt: ${(value * half) / 10}`);
      },
    ), 5);
    check('nyerőgép: a visszatérítési arány 100% alatt', slot.getTheoreticalRtp() < 1, slot.getTheoreticalRtp());
  });

  await section('1v1 ELO: egy párbaj pontjai', async () => {
    const now = Date.UTC(2026, 11, 25);
    const player = fc.record({
      elo: fc.integer({ min: 0, max: 30_000 }).map((value) => value / 10),
      skill: fc.option(fc.double({ min: 0, max: 3000, noNaN: true })),
      skillRd: fc.double({ min: skill.RD_MIN, max: skill.RD_MAX, noNaN: true }),
      skillVol: fc.constant(skill.VOL_START),
      skillAt: fc.integer({ min: 0, max: 200 }).map((days) => now - days * 86_400_000),
      duels: fc.integer({ min: 0, max: 500 }),
    });
    const style = fc.record({ knife: fc.boolean(), noscope: fc.boolean(), flawless: fc.boolean() });
    const tenth = (value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-6;
    await property('a győztes sosem veszít, a vesztes sosem nyer és nem megy 0 alá, minden pont tizedre kerek', fc.property(
      player, player, fc.boolean(), style, fc.integer({ min: 0, max: 20 }),
      (winner, loser, headshotBonus, how, pairRated) => {
        const result = skill.duelPoints({ winner, loser, headshotBonus, style: how, now, pairRated });
        must(result.gain >= 0 && result.loss >= 0 && result.loss <= loser.elo, `+${result.gain} / -${result.loss} (${loser.elo})`);
        must(tenth(result.gain) && tenth(result.loss), `${result.gain} / ${result.loss}`);
        must(result.gain <= skill.STEP_MAX * 2 + result.bonus + 0.1, `túl nagy nyereség: ${result.gain}`);
        must(!result.far || result.bonus === 0, 'távoli párbajban bónusz járt');
        must(result.winnerSkill.skill >= skill.skillOf(winner, now).skill - 1e-6 && result.loserSkill.skill <= skill.skillOf(loser, now).skill + 1e-6, 'a tudásérték rossz irányba mozdult');
      },
    ), 5);
    await property('a két fél esélye együtt 100%', fc.property(player, player, (a, b) => {
      const [x, y] = [skill.skillOf(a, now), skill.skillOf(b, now)];
      must(Math.abs(skill.expectedScore(x, y) + skill.expectedScore(y, x) - 1) < 1e-9, 'nem 100%');
    }), 5);
  });

  finish();
})();
