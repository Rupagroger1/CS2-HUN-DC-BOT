const { initDatabase, withTransaction } = require('../database');
const { resolvePrice } = require('./shopDeals');
const { EFFECT_TYPES, setActiveEffect } = require('./activeEffects');

class ShopError extends Error {
  constructor(message, code = 'shop_error', details = null) {
    super(message);
    this.name = 'ShopError';
    this.code = code;
    this.details = details ?? null;
  }
}

function intEnv(name, fallback) {
  const raw = Number.parseInt(process.env[name] ?? String(fallback), 10);
  return Number.isFinite(raw) ? raw : fallback;
}

function numEnv(name, fallback) {
  const raw = Number.parseFloat(process.env[name] ?? String(fallback));
  return Number.isFinite(raw) ? raw : fallback;
}

const ITEM_PREFIX = 'effect:';

const EFFECT_CATALOG = [
  {
    itemId: 'xp-adrenaline-small',
    effectType: EFFECT_TYPES.XP_BOOST,
    emoji: '💉',
    name: 'Adrenalin-injekció',
    description: '+50% szöveges és hang XP 1 órán át.',
    price: intEnv('BOOSTER_XP_SMALL_PRICE', 1500),
    magnitude: numEnv('BOOSTER_XP_SMALL_MULTIPLIER', 0.5),
    durationMs: intEnv('BOOSTER_XP_SMALL_DURATION_MS', 3600000),
  },
  {
    itemId: 'xp-adrenaline-large',
    effectType: EFFECT_TYPES.XP_BOOST,
    emoji: '🧪',
    name: 'Taktikai Adrenalin',
    description: '+100% (dupla) szöveges és hang XP 2 órán át.',
    price: intEnv('BOOSTER_XP_LARGE_PRICE', 3500),
    magnitude: numEnv('BOOSTER_XP_LARGE_MULTIPLIER', 1),
    durationMs: intEnv('BOOSTER_XP_LARGE_DURATION_MS', 7200000),
  },
  {
    itemId: 'credit-sponsor-small',
    effectType: EFFECT_TYPES.CREDIT_BOOST,
    emoji: '📈',
    name: 'Szponzori szerződés',
    description: '+25% az óránkénti kredit-kifizetésedből 6 órán át.',
    price: intEnv('BOOSTER_CREDIT_SMALL_PRICE', 2500),
    magnitude: numEnv('BOOSTER_CREDIT_SMALL_MULTIPLIER', 0.25),
    durationMs: intEnv('BOOSTER_CREDIT_SMALL_DURATION_MS', 21600000),
  },
  {
    itemId: 'credit-sponsor-large',
    effectType: EFFECT_TYPES.CREDIT_BOOST,
    emoji: '💼',
    name: 'Főszponzori szerződés',
    description: '+50% az óránkénti kredit-kifizetésedből 3 órán át.',
    price: intEnv('BOOSTER_CREDIT_LARGE_PRICE', 5000),
    magnitude: numEnv('BOOSTER_CREDIT_LARGE_MULTIPLIER', 0.5),
    durationMs: intEnv('BOOSTER_CREDIT_LARGE_DURATION_MS', 10800000),
  },
  {
    itemId: 'rob-kevlar-helmet',
    effectType: EFFECT_TYPES.ROB_SHIELD,
    emoji: '🛡️',
    name: 'Kevlár + Sisak',
    description: 'Védettséget ad /rablás ellen 90 percig.',
    price: intEnv('ROB_SHIELD_PRICE', 2000),
    magnitude: 1,
    durationMs: intEnv('ROB_SHIELD_DURATION_MS', 5400000),
  },
  {
    itemId: 'rob-zeus',
    effectType: EFFECT_TYPES.ROB_KIT,
    emoji: '⚡',
    name: 'Zeus x27',
    description: 'A következő 45 percben megnövelt zsákmány-arány és felezett bukási büntetés a /rablás-nál.',
    price: intEnv('ROB_KIT_PRICE', 1800),
    magnitude: numEnv('ROB_KIT_PERCENT_BONUS', 0.05),
    durationMs: intEnv('ROB_KIT_DURATION_MS', 2700000),
  },
];

const purchaseLocks = new Set();
// A napi ajánlat (shopDeals.js) sorsolásához: a katalógus állandó sorrendben.
const DEAL_LIST = EFFECT_CATALOG.map((entry) => ({ itemKey: entry.itemId, price: entry.price }));

function formatNumber(value) {
  return Math.max(0, Math.floor(Number(value ?? 0))).toLocaleString('hu-HU');
}

function toItemId(itemId) {
  return `${ITEM_PREFIX}${itemId}`;
}

function getCatalogEntry(itemId) {
  return EFFECT_CATALOG.find((entry) => entry.itemId === itemId) ?? null;
}

async function ensureUserRow(db, guildId, userId) {
  await db.run(
    `
      INSERT INTO user_stats (guild_id, user_id)
      VALUES (?, ?)
      ON CONFLICT(guild_id, user_id) DO NOTHING
    `,
    guildId,
    userId,
  );
}

async function getActiveEffectsSummary(db, guildId, userId) {
  const now = Date.now();
  const rows = await db.all(
    `
      SELECT effect_type as effectType, magnitude, expires_at as expiresAt
      FROM user_active_effects
      WHERE guild_id = ? AND user_id = ? AND expires_at > ?
    `,
    guildId,
    userId,
    now,
  );

  const map = new Map();
  for (const row of rows ?? []) {
    map.set(row.effectType, { magnitude: Number(row.magnitude ?? 0), expiresAt: Number(row.expiresAt) });
  }
  return map;
}

async function getEffectShopState({ guildId, userId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const [accountRow, activeEffects] = await Promise.all([
    db.get(`SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`, guildId, userId),
    getActiveEffectsSummary(db, guildId, userId),
  ]);

  const balance = Number(accountRow?.balance ?? 0);
  const catalog = EFFECT_CATALOG.map((entry) => ({
    ...entry,
    canAfford: balance >= entry.price,
  }));

  return { balance, catalog, activeEffects };
}

async function purchaseEffectItem({ guildId, userId, itemId, expectedPrice = null }) {
  const entry = getCatalogEntry(itemId);
  if (!entry) {
    throw new ShopError('Ismeretlen item.', 'unknown_item');
  }

  // Az ár a vásárlás pillanatában: a napi ajánlat (shopDeals.js) akciós ára, ha ma ez a tétel van akcióban. Ha a felület
  // más árat mutatott (pl. éjfélkor lejárt az ajánlat), nem vonunk le semmit.
  const pricing = resolvePrice('effect', DEAL_LIST, entry.itemId, entry.price);
  if (expectedPrice !== null && expectedPrice !== undefined && Number(expectedPrice) !== pricing.price) {
    throw new ShopError(
      `Közben változott az ár: most ${formatNumber(pricing.price)} kredit. Nézd meg újra, és ha így is kell, vedd meg.`,
      'price_changed',
      { price: pricing.price },
    );
  }

  const lockKey = `${guildId}:${userId}`;
  if (purchaseLocks.has(lockKey)) {
    throw new ShopError('Már folyamatban van egy vásárlásod.', 'pending_purchase');
  }
  purchaseLocks.add(lockKey);

  try {
    const db = await initDatabase();
    let expiresAt;
    let balanceAfter;
    let purchaseId;
    let purchasedAt;

    await withTransaction('purchaseEffectItem', async () => {
      await ensureUserRow(db, guildId, userId);

      const accountRow = await db.get(
        `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
        guildId,
        userId,
      );
      const balance = Number(accountRow?.balance ?? 0);
      if (balance < pricing.price) {
        throw new ShopError(`Még ${formatNumber(pricing.price - balance)} kredit hiányzik ehhez.`, 'insufficient_credits');
      }

      const debit = await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance - ?
          WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
        `,
        pricing.price,
        guildId,
        userId,
        pricing.price,
      );
      if (!debit?.changes) {
        throw new ShopError('Nincs elég kredited ehhez.', 'insufficient_credits');
      }

      expiresAt = await setActiveEffect(db, guildId, userId, entry.effectType, entry.magnitude, entry.durationMs);

      const now = Date.now();
      purchasedAt = now;
      const insertResult = await db.run(
        `
          INSERT INTO shop_purchases (
            guild_id, user_id, shop_item_id, item_snapshot_json, price_paid,
            status, reward_state_json, fulfillment_error,
            purchased_at, fulfilled_at, expires_at, refunded_at
          )
          VALUES (?, ?, ?, ?, ?, 'completed', ?, NULL, ?, ?, ?, NULL)
        `,
        guildId,
        userId,
        toItemId(entry.itemId),
        JSON.stringify({ itemId: entry.itemId, name: entry.name, price: pricing.price, basePrice: pricing.basePrice, dealPercent: pricing.percent }),
        pricing.price,
        JSON.stringify({ type: 'active_effect', effectType: entry.effectType, magnitude: entry.magnitude }),
        now,
        now,
        expiresAt,
      );
      purchaseId = insertResult?.lastID ?? null;

      const balanceRow = await db.get(
        `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
        guildId,
        userId,
      );
      balanceAfter = Number(balanceRow?.balance ?? 0);
    });

    return { purchaseId, itemId: entry.itemId, effectType: entry.effectType, expiresAt, balanceAfter, pricePaid: pricing.price, basePrice: pricing.basePrice, dealPercent: pricing.percent, purchasedAt };
  } catch (error) {
    if (error instanceof ShopError) {
      throw error;
    }
    throw new ShopError(error.message ?? 'A vásárlás sikertelen.', 'purchase_failed');
  } finally {
    purchaseLocks.delete(lockKey);
  }
}

module.exports = {
  DEAL_LIST,
  EFFECT_CATALOG,
  getEffectShopState,
  purchaseEffectItem,
  ShopError,
};
