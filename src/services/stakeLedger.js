// A játékokban bent lévő tétek nyilvántartása (blackjack, crash, aknamező, rulett, reflex, /kihívás).
//
// A tét a kör elején lejön az egyenlegről, a nyeremény a végén kerül rá. A kör állása csak a memóriában él, ezért ha a bot
// kör közben újraindult (telepítés, összeomlás), a tét korábban nyomtalanul eltűnt. Most a levonással EGY tranzakcióban egy
// sor is készül az app_state táblában (`stake:<kör>:<sorszám>`); az elszámolás ugyanígy egy tranzakcióban törli a sort és
// írja jóvá a nyereményt. Ami egy előző futásból bent maradt, azt a bot induláskor visszatéríti (recoverOpenStakes).
//
// Az elszámolás biztonságosan ismételhető: ha a sorok már nincsenek meg, egy korábbi próbálkozás (amelynek a válasza
// elveszett) már kifizetett, és nem fizet még egyszer.
const crypto = require('crypto');
const { initDatabase, withTransaction } = require('../database');
const { addCredits, removeCredits } = require('./economy');

const KEY_PREFIX = 'stake:';
const BOOT_ID = crypto.randomUUID();
const SETTLE_ATTEMPTS = 2;
const RETRY_DELAY_MS = 400;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// A megadott sorok törlése és a kifizetések egy tranzakcióban. paid = false: a sorok már nem voltak meg (korábban elszámolva).
async function settleRefs(guildId, refs, payouts) {
  const db = await initDatabase();
  return withTransaction('Tét elszámolása', async () => {
    const placeholders = refs.map(() => '?').join(', ');
    const removed = await db.run(`DELETE FROM app_state WHERE state_key IN (${placeholders})`, ...refs);
    const balances = new Map();
    if (!Number(removed?.changes)) return { paid: false, balances };
    for (const { userId, amount } of payouts) {
      // eslint-disable-next-line no-await-in-loop
      balances.set(userId, await addCredits(guildId, userId, amount));
    }
    return { paid: true, balances };
  });
}

class StakePot {
  constructor({ guildId, game }) {
    this.guildId = guildId;
    this.game = game;
    this.id = crypto.randomUUID();
    this.seq = 0;
    // Nyitott tétek: kulcs → { userId, amount }
    this.open = new Map();
  }

  // Tét levonása. Visszaadja az új egyenleget; ha nincs elég kredit, hibát dob, és semmi nem változik.
  async stake(userId, amount) {
    const value = Math.max(0, Math.floor(Number(amount) || 0));
    this.seq += 1;
    const ref = `${KEY_PREFIX}${this.id}:${this.seq}`;
    let balance;
    try {
      balance = await withTransaction('Tét levonása', async () => {
        const db = await initDatabase();
        const after = await removeCredits(this.guildId, userId, value);
        const now = Date.now();
        await db.run(
          'INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
          ref,
          JSON.stringify({ guildId: this.guildId, userId, amount: value, game: this.game, at: now, boot: BOOT_ID }),
          now,
        );
        return after;
      });
    } catch (error) {
      // Ha a véglegesítés válasza veszett el, a tét a szerveren lejöhetett: ilyenkor visszajár. (Ha nem jött le, nincs sora,
      // és nem történik semmi.)
      if (error?.code) {
        settleRefs(this.guildId, [ref], [{ userId, amount: value }]).catch(() => {});
      }
      throw error;
    }
    this.open.set(ref, { userId, amount: value });
    return balance;
  }

  // Egy másik kassza tétjeinek átvétele (a rulettnél minden tét külön jön létre, és csak akkor kerül az asztalra, ha a
  // levonás még a fogadás lezárása előtt megvolt).
  absorb(other) {
    for (const [ref, entry] of other.open) this.open.set(ref, entry);
    other.open.clear();
  }

  // A bent lévő tétek összesítve játékosonként: [{ userId, amount }]
  stakes(userId = null) {
    const totals = new Map();
    for (const entry of this.open.values()) {
      if (userId !== null && entry.userId !== userId) continue;
      totals.set(entry.userId, (totals.get(entry.userId) ?? 0) + entry.amount);
    }
    return [...totals].map(([id, amount]) => ({ userId: id, amount }));
  }

  async close(refs, payouts, context) {
    if (!refs.length) return { ok: true, balance: null, balances: new Map() };
    const list = payouts
      .map(({ userId, amount }) => ({ userId, amount: Math.max(0, Math.floor(Number(amount) || 0)) }))
      .filter((entry) => entry.amount > 0);
    for (let attempt = 1; ; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const { balances } = await settleRefs(this.guildId, refs, list);
        refs.forEach((ref) => this.open.delete(ref));
        return { ok: true, balance: list.length === 1 ? balances.get(list[0].userId) ?? null : null, balances };
      } catch (error) {
        if (attempt >= SETTLE_ATTEMPTS) {
          const what = list.map((entry) => `userId=${entry.userId}: ${entry.amount} kredit`).join('; ') || 'nincs kifizetés';
          console.error(`${this.game}: nem sikerült jóváírni (${context}; ${what}): ${error.message}`);
          return { ok: false, balance: null, balances: new Map() };
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(RETRY_DELAY_MS);
      }
    }
  }

  // A kör vége: a tétek elfogynak, a nyertesek megkapják a kifizetést (payouts üres = mindenki veszített).
  settle(payouts, context) {
    return this.close([...this.open.keys()], payouts, context);
  }

  // Minden bent lévő tét visszajár (userId megadásával csak az övé).
  refund(context, userId = null) {
    const refs = [...this.open].filter(([, entry]) => userId === null || entry.userId === userId).map(([ref]) => ref);
    return this.close(refs, this.stakes(userId), context);
  }
}

function openPot(options) {
  return new StakePot(options);
}

// Az előző futásból bent maradt tétek visszatérítése (induláskor). A mostani futás köreihez nem nyúl.
async function recoverOpenStakes({ bootId = BOOT_ID } = {}) {
  const db = await initDatabase();
  const rows = await db.all('SELECT state_key AS ref, state_json AS json FROM app_state WHERE state_key LIKE ?', `${KEY_PREFIX}%`);
  const summary = { count: 0, amount: 0, users: new Set() };
  for (const row of rows) {
    let record = null;
    try {
      record = JSON.parse(row.json);
    } catch {
      record = null;
    }
    if (!record?.guildId || !record?.userId || !(Number(record.amount) > 0) || record.boot === bootId) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const { paid } = await settleRefs(record.guildId, [row.ref], [{ userId: record.userId, amount: record.amount }]);
      if (paid) {
        summary.count += 1;
        summary.amount += Number(record.amount);
        summary.users.add(record.userId);
      }
    } catch (error) {
      console.error(`Félbemaradt tét visszatérítése sikertelen (${record.game}, userId=${record.userId}, ${record.amount} kredit): ${error.message}`);
    }
  }
  if (summary.count) {
    console.log(`Félbemaradt tétek visszatérítve az újraindulás után: ${summary.count} tét, ${summary.amount} kredit, ${summary.users.size} játékos.`);
  }
  return { count: summary.count, amount: summary.amount, users: summary.users.size };
}

module.exports = { openPot, recoverOpenStakes, STAKE_KEY_PREFIX: KEY_PREFIX };
