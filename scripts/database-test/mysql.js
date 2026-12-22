// A MySQL-réteg (src/database.js) hibatűrésének próbája hamis mysql2 modullal; hálózat és adatbázis nem kell hozzá.
//
//   node scripts/database-test/mysql.js
//
// Amit ellenőriz:
//   - ha a kapcsolat az utasítás elküldése UTÁN szakad meg, az ismételhető utasítás (lekérdezés, pontos beállítás, törlés)
//     újra fut, a relatív módosítás (egyenleg + X) és a sima INSERT viszont nem: ezeket a szerver már végrehajthatta, az
//     ismétlés duplán írna jóvá;
//   - ha a hiba még a küldés előtt derült ki, a módosítás is megismétlődik;
//   - a tranzakció egy kapcsolaton fut, hibánál visszagördül, és a lefoglalt helyét akkor is elengedi, ha a kapcsolat létre
//     sem jött;
//   - a kézi BEGIN / COMMIT hangosan elhasal (a MySQL-en nem fogná össze a lépéseket).
'use strict';

const Module = require('module');
const path = require('path');

Object.assign(process.env, {
  DATABASE_PROVIDER: 'mysql',
  MYSQL_HOST: 'proba.invalid',
  MYSQL_PORT: '3306',
  MYSQL_USER: 'proba',
  MYSQL_PASSWORD: 'proba',
  MYSQL_DATABASE: 'proba',
  MYSQL_SSL_MODE: 'off',
  MYSQL_CONNECTION_LIMIT: '2',
});

const sent = [];
let plan = [];
let connectError = null;
let connectionSeq = 0;

function failure(code, message = code) {
  return Object.assign(new Error(message), { code });
}

function makeConnection() {
  const id = connectionSeq += 1;
  return {
    id,
    destroyed: false,
    released: false,
    async query({ sql }) {
      const text = String(sql).replace(/\s+/g, ' ').trim();
      sent.push({ id, text });
      const step = plan.length && plan[0].match.test(text) ? plan.shift() : null;
      if (step?.error) throw step.error;
      if (/^(SELECT|SHOW)/i.test(text)) return [[{ ertek: 1 }]];
      return [{ affectedRows: 1, insertId: 7 }];
    },
    release() { this.released = true; },
    destroy() { this.destroyed = true; },
  };
}

const fakeMysql = {
  createPool() {
    return {
      pool: {},
      query: (options) => makeConnection().query(typeof options === 'string' ? { sql: options } : options),
      async getConnection() {
        if (connectError) {
          const error = connectError;
          connectError = null;
          throw error;
        }
        return makeConnection();
      },
      async end() {},
    };
  },
  async createConnection() { return makeConnection(); },
};

const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'mysql2/promise') return fakeMysql;
  return originalLoad.call(this, request, ...rest);
};

const database = require(path.join(__dirname, '..', '..', 'src', 'database.js'));

let failed = 0;
let passed = 0;
function check(label, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`ok   ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label}${detail ? ` – ${detail}` : ''}`);
  }
}

async function attempt(callback) {
  try {
    return { value: await callback(), error: null };
  } catch (error) {
    return { value: null, error };
  }
}

const RELATIVE = 'UPDATE user_stats SET credit_balance = credit_balance + ? WHERE guild_id = ? AND user_id = ?';
const ABSOLUTE = 'UPDATE user_stats SET credit_balance = ? WHERE guild_id = ? AND user_id = ?';
const INSERT = 'INSERT INTO credit_payout_runs (guild_id, run_at) VALUES (?, ?)';
const UPSERT = 'INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(state_key) DO UPDATE SET state_json = excluded.state_json';
const COUNTER = 'INSERT INTO invite_stats (guild_id, joins) VALUES (?, 1) ON CONFLICT(guild_id) DO UPDATE SET joins = joins + 1';

async function main() {
  const db = await database.initDatabase();
  const countOf = (pattern) => sent.filter((entry) => pattern.test(entry.text)).length;

  async function interrupted(label, sql, params, code, { retried }) {
    sent.length = 0;
    plan = [{ match: /./, error: failure(code) }];
    const { error } = await attempt(() => db.run(sql, ...params));
    plan = [];
    check(`${label} (${code}): ${retried ? 'újra fut' : 'nem fut le még egyszer'}`,
      retried ? !error && sent.length === 2 : error?.code === code && sent.length === 1,
      `küldve: ${sent.length}, hiba: ${error?.code ?? 'nincs'}`);
  }

  for (const code of ['PROTOCOL_SEQUENCE_TIMEOUT', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST']) {
    await interrupted('relatív módosítás', RELATIVE, [5, 'g', 'u'], code, { retried: false });
    await interrupted('sima INSERT', INSERT, ['g', 1], code, { retried: false });
    await interrupted('számláló (ütközésnél + 1)', COUNTER, ['g'], code, { retried: false });
    await interrupted('pontos beállítás', ABSOLUTE, [5, 'g', 'u'], code, { retried: true });
    await interrupted('állapot mentése', UPSERT, ['k', '{}', 1], code, { retried: true });
    await interrupted('törlés', 'DELETE FROM app_state WHERE state_key = ?', ['k'], code, { retried: true });
  }
  await interrupted('relatív módosítás, biztosan el sem küldve', RELATIVE, [5, 'g', 'u'], 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR', { retried: true });

  sent.length = 0;
  plan = [{ match: /^SELECT/, error: failure('ECONNRESET') }];
  const read = await attempt(() => db.get('SELECT 1 AS ertek'));
  check('a lekérdezés újra fut', read.value?.ertek === 1 && sent.length === 2);

  sent.length = 0;
  connectError = failure('ECONNRESET');
  const beforeSend = await attempt(() => db.run(RELATIVE, 5, 'g', 'u'));
  check('küldés előtti kapcsolódási hiba: a relatív módosítás egyszer lefut', !beforeSend.error && sent.length === 1, beforeSend.error?.message);

  // Tranzakciók
  sent.length = 0;
  await database.withTransaction('próba', async () => {
    await db.run(RELATIVE, 1, 'g', 'u');
    await db.run(INSERT, 'g', 1);
  });
  check('a tranzakció minden lépése egy kapcsolaton fut, COMMIT a végén',
    new Set(sent.map((entry) => entry.id)).size === 1 && sent[0].text === 'START TRANSACTION' && sent.at(-1).text === 'COMMIT');

  sent.length = 0;
  const rolledBack = await attempt(() => database.withTransaction('próba', async () => {
    await db.run(RELATIVE, 1, 'g', 'u');
    throw new Error('megszakítva');
  }));
  check('hibánál visszagördül', rolledBack.error?.message === 'megszakítva' && sent.at(-1).text === 'ROLLBACK' && countOf(/COMMIT/) === 0);

  // Ötször egymás után nem jön létre a kapcsolat: a 2 hely ettől nem fogyhat el.
  for (let i = 0; i < 5; i += 1) {
    connectError = failure('ECONNREFUSED');
    await attempt(() => database.withTransaction('próba', async () => {}));
  }
  const after = database.getDatabaseRuntimeInfo();
  const active = after?.activeMysqlOperations ?? after?.telemetry?.activeMysqlOperations;
  check('a meghiúsult tranzakciók nem foglalnak helyet', active === 0, `foglalt: ${active}`);
  const works = await attempt(() => database.withTransaction('próba', async () => 'kész'));
  check('utána is működik a tranzakció', works.value === 'kész', works.error?.message);

  const manual = await attempt(() => db.run('BEGIN'));
  check('a kézi BEGIN hangosan elhasal', /withTransaction/.test(manual.error?.message ?? ''));

  console.log(failed ? `\n${failed} ellenőrzés HIBÁS, ${passed} rendben` : `\n${passed} ellenőrzés rendben`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
