const fs = require('node:fs/promises');
const path = require('node:path');
const { initDatabase, getDatabaseProvider } = require('../database');
const CRATE_CACHE_REFRESH_MS = Number.isFinite(Number.parseInt(process.env.CRATE_CACHE_REFRESH_MS ?? '30000', 10))
  ? Math.max(0, Number.parseInt(process.env.CRATE_CACHE_REFRESH_MS ?? '30000', 10))
  : 30000;

// Egy tárgy eladási értéke a láda árához mérten, ritkaság (szín) szerint. Mint a játékban, a ládát általában
// veszteséggel nyitod: a kék, lila és rózsaszín tárgy kevesebbet ér a ládánál, nyereséget csak a piros és a
// kés/kesztyű hoz. A crates.json esélyeivel a nyitások kb. 8%-a nyereséges, és átlagosan az ár ~77%-a jön vissza.
// Ez a sáv a döntő: a crates.json régi sellMin/sellMax értékei (a láda ára fölött) csak szín nélküli tárgynál számítanak.
const CRATE_VALUE_RANGES = {
  blue: [0.3, 0.5],
  purple: [0.5, 0.8],
  pink: [0.8, 0.98],
  red: [1.6, 3],
  gold: [6, 12],
};

function normalizeCrateLootItem(item, cratePrice) {
  if (!item || typeof item !== 'object') {
    return null;
  }

  const toRounded = (value) => Math.max(50, Math.round(value / 50) * 50);
  const color = typeof item.color === 'string' ? item.color.trim().toLowerCase() : '';
  const range = CRATE_VALUE_RANGES[color] ?? null;
  const normalized = { ...item };

  if (range && Number.isFinite(cratePrice) && cratePrice > 0) {
    normalized.sellMin = toRounded(cratePrice * range[0]);
    normalized.sellMax = Math.max(normalized.sellMin, toRounded(cratePrice * range[1]));
    return normalized;
  }

  const explicitSellMin = Number.parseInt(item.sellMin, 10);
  const explicitSellMax = Number.parseInt(item.sellMax, 10);
  if (Number.isFinite(explicitSellMin) && explicitSellMin > 0) {
    normalized.sellMin = explicitSellMin;
    normalized.sellMax = Number.isFinite(explicitSellMax) && explicitSellMax >= explicitSellMin
      ? explicitSellMax
      : explicitSellMin;
  }
  return normalized;
}

function normalizeCrate(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const price = Number.parseInt(raw.price, 10);
  const enabled = raw.enabled !== false;
  const loot = Array.isArray(raw.loot) ? raw.loot : [];

  if (!id || !name || !Number.isFinite(price) || price <= 0 || loot.length === 0) {
    return null;
  }

  return {
    id,
    name,
    price,
    enabled,
    loot: loot.map((item) => normalizeCrateLootItem(item, price)).filter(Boolean),
  };
}

class CrateService {
  constructor(options = {}) {
    this.configPath = options.configPath
      ? path.resolve(options.configPath)
      : path.join(__dirname, '..', '..', 'data', 'crates.json');
    this.crates = new Map();
    this.lastRefreshAt = 0;
    this.refreshPromise = null;
  }

  async init() {
    await initDatabase();
    const syncedFromFile = await this.syncFromFile();
    if (!syncedFromFile) {
      await this.loadFromDatabase();
    }
  }

  async loadFromDatabase() {
    try {
      const db = await initDatabase();
      const rows = await db.all(`
        SELECT
          id,
          name,
          price,
          loot_table AS lootTable,
          enabled
        FROM crate_defs
      `);

      this.crates.clear();
      if (!Array.isArray(rows) || rows.length === 0) {
        return false;
      }

      for (const row of rows) {
        let loot = [];
        try {
          loot = JSON.parse(row.lootTable ?? '[]');
        } catch {
          loot = [];
        }

        const crate = normalizeCrate({
          id: row.id,
          name: row.name,
          price: row.price,
          enabled: Boolean(row.enabled),
          loot,
        });
        if (crate) {
          this.crates.set(crate.id, crate);
        }
      }

      this.lastRefreshAt = Date.now();
      return this.crates.size > 0;
    } catch (error) {
      console.error(`CrateService: nem sikerült adatbázisból betölteni a ládákat: ${error.message}`);
      return false;
    }
  }

  async syncFromFile() {
    try {
      const content = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(content);
      const crates = Array.isArray(parsed) ? parsed.map(normalizeCrate).filter(Boolean) : [];
      if (crates.length === 0) {
        console.warn(`CrateService: üres vagy érvénytelen láda lista a fájlban: ${this.configPath}`);
        return false;
      }

      const db = await initDatabase();
      const databaseProvider = getDatabaseProvider();
      const now = Date.now();
      const crateIds = [];
      this.crates.clear();

      for (const crate of crates) {
        const lootTable = JSON.stringify(crate.loot);
        const params = [
          crate.id,
          crate.name,
          crate.price,
          lootTable,
          crate.enabled ? 1 : 0,
          now,
        ];
        if (databaseProvider === 'mysql') {
          await db.run(
            `
              INSERT INTO crate_defs (id, name, price, loot_table, enabled, created_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE
                name = VALUES(name),
                price = VALUES(price),
                loot_table = VALUES(loot_table),
                enabled = VALUES(enabled)
            `,
            ...params,
          );
        } else {
          await db.run(
            `
              INSERT INTO crate_defs (id, name, price, loot_table, enabled, created_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                price = excluded.price,
                loot_table = excluded.loot_table,
                enabled = excluded.enabled
            `,
            ...params,
          );
        }
        crateIds.push(crate.id);
        this.crates.set(crate.id, { ...crate, loot: crate.loot });
      }

      const placeholders = crateIds.map(() => '?').join(', ');
      await db.run(
        `
          UPDATE crate_defs
          SET enabled = 0
          WHERE id NOT IN (${placeholders})
        `,
        ...crateIds,
      );

      this.lastRefreshAt = Date.now();
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.warn(`CrateService: nem található a config fájl: ${this.configPath}`);
      } else {
        console.error(`CrateService: nem sikerült betölteni a ládákat: ${error.message}`);
      }
      return false;
    }
  }

  async refreshRuntime(options = {}) {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      const force = options?.force === true;
      const preferFile = options?.preferFile === true;
      const ageMs = Date.now() - this.lastRefreshAt;
      if (!force && this.crates.size > 0 && ageMs >= 0 && ageMs < CRATE_CACHE_REFRESH_MS) {
        return true;
      }

      if (preferFile) {
        const syncedFromFile = await this.syncFromFile();
        if (syncedFromFile) {
          return true;
        }
      }

      const loadedFromDb = await this.loadFromDatabase();
      if (loadedFromDb) {
        return true;
      }

      return this.syncFromFile();
    })().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  getEnabledCrates() {
    return [...this.crates.values()].filter((crate) => crate.enabled);
  }

  getCrateById(crateId) {
    if (!crateId) return null;
    const crate = this.crates.get(crateId);
    if (!crate || crate.enabled === false) {
      return null;
    }
    return crate;
  }
}

module.exports = CrateService;
// A gazdasági próba ugyanígy számolja az értékeket, mint élesben.
module.exports.normalizeCrate = normalizeCrate;
