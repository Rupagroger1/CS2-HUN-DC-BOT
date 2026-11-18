// Kamu Cloudflare D1 (és a Workers crypto-bővítése) a weboldal-függvények próbáihoz: memóriás SQLite (node:sqlite), annyi felülettel, amennyit a
// függvények használnak (prepare/bind/first/all/run, batch tranzakcióban). A D1 ?1, ?2 … számozott paramétereit ismeri.
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';

// A Cloudflare Workers crypto.subtle.timingSafeEqual bővítése (a Node-ban nincs; a bot kulcsának ellenőrzése ezt használja).
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(Buffer.from(a), Buffer.from(b));

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.rawSql = sql;
    this.sql = sql.replace(/\?(\d+)/g, '?');
    this.order = [...sql.matchAll(/\?(\d+)/g)].map((match) => Number(match[1]) - 1);
    this.params = params;
  }

  bind(...params) {
    return new Statement(this.db, this.rawSql, params);
  }

  values() { return this.order.length ? this.order.map((i) => this.params[i]) : this.params; }

  first() {
    this.db.check(this.rawSql);
    return Promise.resolve(this.db.raw.prepare(this.sql).get(...this.values()) ?? null);
  }

  all() {
    this.db.check(this.rawSql);
    return Promise.resolve({ results: this.db.raw.prepare(this.sql).all(...this.values()) });
  }

  run() {
    this.db.check(this.rawSql);
    const info = this.db.raw.prepare(this.sql).run(...this.values());
    return Promise.resolve({ meta: { changes: Number(info.changes) } });
  }

  execute() {
    return /^\s*select/i.test(this.sql) ? this.all() : this.run();
  }
}

export class FakeD1 {
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.statements = 0;
    this.failures = [];
  }

  // Beállított hiba: a következő `times` olyan utasítás, amelynek SQL-je illeszkedik a mintára, hibával áll le.
  fail(pattern, times = 1) {
    this.failures.push({ pattern, times });
  }

  check(sql) {
    const rule = this.failures.find((entry) => entry.times > 0 && entry.pattern.test(sql));
    if (!rule) return;
    rule.times -= 1;
    throw new Error('D1_ERROR: kamu adatbázishiba');
  }

  prepare(sql) {
    this.statements += 1;
    return new Statement(this, sql);
  }

  async batch(statements) {
    this.raw.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.execute());
      this.raw.exec('COMMIT');
      return results;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  // Az egész adatbázis szövegként (annak ellenőrzéséhez, hogy egy titok sehol nincs benne).
  dump() {
    const tables = this.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    return JSON.stringify(tables.map((name) => this.raw.prepare(`SELECT * FROM ${name}`).all()));
  }
}
