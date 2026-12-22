const { initDatabase, withTransaction } = require('../database');
const { resolvePrice } = require('./shopDeals');

class ShopError extends Error {
  constructor(message, code = 'shop_error', details = null) {
    super(message);
    this.name = 'ShopError';
    this.code = code;
    this.details = details ?? null;
  }
}

const ITEM_PREFIX = 'card-theme:';

// Kurált válogatás a rankCard.js-ben már meglévő, de alapból kikapcsolt 50 dinamikus témából
// (lásd rankCard.js PURCHASABLE_THEME_REGISTRY) - a 10 karácsonyi témát szándékosan kihagyjuk,
// azok egy jövőbeli szezonális dobásra vannak tartalékolva.
const CARD_THEME_CATALOG = [
  { themeId: 'starter-soft-blue', tier: 'blue', tierLabel: 'Kék', emoji: '🔹', name: 'Halvány Azúr', price: 6_000 },
  { themeId: 'dynamic-5', tier: 'blue', tierLabel: 'Kék', emoji: '🔹', name: 'Óceánkék', price: 10_000 },
  { themeId: 'dynamic-10', tier: 'blue', tierLabel: 'Kék', emoji: '🔹', name: 'Mélytenger', price: 15_000 },
  { themeId: 'dynamic-15', tier: 'purple', tierLabel: 'Lila', emoji: '🟣', name: 'Alkonylila', price: 25_000 },
  { themeId: 'dynamic-20', tier: 'purple', tierLabel: 'Lila', emoji: '🟣', name: 'Ametiszt', price: 35_000 },
  { themeId: 'dynamic-25', tier: 'purple', tierLabel: 'Lila', emoji: '🟣', name: 'Neonlila', price: 50_000 },
  { themeId: 'dynamic-30', tier: 'pink', tierLabel: 'Pink', emoji: '🌸', name: 'Pink Impulzus', price: 70_000 },
  { themeId: 'dynamic-35', tier: 'pink', tierLabel: 'Pink', emoji: '🌸', name: 'Bíborfény', price: 95_000 },
  { themeId: 'dynamic-40', tier: 'red', tierLabel: 'Piros', emoji: '🔴', name: 'Vörös Pulzus', price: 130_000 },
  { themeId: 'dynamic-45', tier: 'red', tierLabel: 'Piros', emoji: '🔴', name: 'Tűzvörös', price: 175_000 },
  { themeId: 'dynamic-50', tier: 'gold', tierLabel: 'Epikus', emoji: '⭐', name: 'Legendás Zsarátnok', price: 300_000 },
];

const purchaseLocks = new Set();
// A napi ajánlat (shopDeals.js) sorsolásához: a katalógus állandó sorrendben.
const DEAL_LIST = CARD_THEME_CATALOG.map((entry) => ({ itemKey: entry.themeId, price: entry.price }));

function formatNumber(value) {
  return Math.max(0, Math.floor(Number(value ?? 0))).toLocaleString('hu-HU');
}

function toItemId(themeId) {
  return `${ITEM_PREFIX}${themeId}`;
}

function getCatalogEntry(themeId) {
  return CARD_THEME_CATALOG.find((entry) => entry.themeId === themeId) ?? null;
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

async function getOwnedThemeIdSet(db, guildId, userId) {
  const rows = await db.all(
    `
      SELECT shop_item_id as shopItemId
      FROM shop_purchases
      WHERE guild_id = ? AND user_id = ? AND status = 'completed' AND shop_item_id LIKE ?
    `,
    guildId,
    userId,
    `${ITEM_PREFIX}%`,
  );
  return new Set((rows ?? []).map((row) => row.shopItemId.slice(ITEM_PREFIX.length)));
}

async function getCardThemeShopState({ guildId, userId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const [accountRow, ownedThemeIds] = await Promise.all([
    db.get(
      `
        SELECT credit_balance as balance, equipped_card_theme_id as equippedThemeId
        FROM user_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    ),
    getOwnedThemeIdSet(db, guildId, userId),
  ]);

  const balance = Number(accountRow?.balance ?? 0);
  const equippedThemeId = accountRow?.equippedThemeId ?? null;

  const catalog = CARD_THEME_CATALOG.map((entry) => ({
    ...entry,
    owned: ownedThemeIds.has(entry.themeId),
    equipped: equippedThemeId === entry.themeId,
    canAfford: balance >= entry.price,
  }));

  return {
    balance,
    equippedThemeId,
    ownedThemeIds: [...ownedThemeIds],
    catalog,
  };
}

async function purchaseCardTheme({ guildId, userId, themeId, expectedPrice = null }) {
  const entry = getCatalogEntry(themeId);
  if (!entry) {
    throw new ShopError('Ismeretlen rangkártya-téma.', 'unknown_theme');
  }

  // Az ár a vásárlás pillanatában: a napi ajánlat (shopDeals.js) akciós ára, ha ma ez a tétel van akcióban. Ha a felület
  // más árat mutatott (pl. éjfélkor lejárt az ajánlat), nem vonunk le semmit.
  const pricing = resolvePrice('theme', DEAL_LIST, entry.themeId, entry.price);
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
    const itemId = toItemId(themeId);
    let purchaseId = null;
    let purchasedAt = null;

    // Egyetlen tranzakció (withTransaction): ha bármelyik lépés elakad, a levonás is visszagördül. A korábbi, kézzel kiadott
    // BEGIN/COMMIT a MySQL-en nem fogta össze a lépéseket, és vásárlásonként egy adatbázis-kapcsolatot is lefoglalt.
    await withTransaction('purchaseCardTheme', async () => {
      await ensureUserRow(db, guildId, userId);

      const [accountRow, existingPurchase] = await Promise.all([
        db.get(
          `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
          guildId,
          userId,
        ),
        db.get(
          `
            SELECT id FROM shop_purchases
            WHERE guild_id = ? AND user_id = ? AND shop_item_id = ? AND status = 'completed'
            LIMIT 1
          `,
          guildId,
          userId,
          itemId,
        ),
      ]);

      if (existingPurchase) {
        throw new ShopError('Ezt a témát már megvetted.', 'already_owned');
      }

      const balance = Number(accountRow?.balance ?? 0);
      if (balance < pricing.price) {
        throw new ShopError(
          `Még ${formatNumber(pricing.price - balance)} kredit hiányzik ehhez a témához.`,
          'insufficient_credits',
        );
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
        throw new ShopError('Nincs elég kredited ehhez a témához.', 'insufficient_credits');
      }

      const now = Date.now();
      const insertResult = await db.run(
        `
          INSERT INTO shop_purchases (
            guild_id, user_id, shop_item_id, item_snapshot_json, price_paid,
            status, reward_state_json, fulfillment_error,
            purchased_at, fulfilled_at, expires_at, refunded_at
          )
          VALUES (?, ?, ?, ?, ?, 'completed', ?, NULL, ?, ?, NULL, NULL)
        `,
        guildId,
        userId,
        itemId,
        JSON.stringify({ themeId: entry.themeId, name: entry.name, price: pricing.price, basePrice: pricing.basePrice, dealPercent: pricing.percent }),
        pricing.price,
        JSON.stringify({ type: 'card_theme', themeId: entry.themeId }),
        now,
        now,
      );

      // Vásárláskor automatikus felszerelés - nincs külön kötelező lépés a megvett téma
      // viseléséhez, de bármikor válthat máshogy az equipCardTheme()-mel.
      await db.run(
        `
          UPDATE user_stats
          SET equipped_card_theme_id = ?
          WHERE guild_id = ? AND user_id = ?
        `,
        entry.themeId,
        guildId,
        userId,
      );

      purchaseId = insertResult?.lastID ?? null;
      purchasedAt = now;
    });

    const balanceRow = await db.get(
      `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
      guildId,
      userId,
    );

    return {
      purchaseId,
      themeId: entry.themeId,
      equippedThemeId: entry.themeId,
      balanceAfter: Number(balanceRow?.balance ?? 0),
      pricePaid: pricing.price,
      basePrice: pricing.basePrice,
      dealPercent: pricing.percent,
      purchasedAt,
    };
  } catch (error) {
    if (error instanceof ShopError) {
      throw error;
    }
    throw new ShopError(error.message ?? 'A vásárlás sikertelen.', 'purchase_failed');
  } finally {
    purchaseLocks.delete(lockKey);
  }
}

async function equipCardTheme({ guildId, userId, themeId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  if (themeId === null) {
    await db.run(
      `UPDATE user_stats SET equipped_card_theme_id = NULL WHERE guild_id = ? AND user_id = ?`,
      guildId,
      userId,
    );
    return { equippedThemeId: null };
  }

  const entry = getCatalogEntry(themeId);
  if (!entry) {
    throw new ShopError('Ismeretlen rangkártya-téma.', 'unknown_theme');
  }

  const owned = await db.get(
    `
      SELECT id FROM shop_purchases
      WHERE guild_id = ? AND user_id = ? AND shop_item_id = ? AND status = 'completed'
      LIMIT 1
    `,
    guildId,
    userId,
    toItemId(themeId),
  );
  if (!owned) {
    throw new ShopError('Ezt a témát még nem vetted meg.', 'not_owned');
  }

  await db.run(
    `UPDATE user_stats SET equipped_card_theme_id = ? WHERE guild_id = ? AND user_id = ?`,
    themeId,
    guildId,
    userId,
  );

  return { equippedThemeId: themeId };
}

module.exports = {
  DEAL_LIST,
  CARD_THEME_CATALOG,
  getCardThemeShopState,
  purchaseCardTheme,
  equipCardTheme,
  ShopError,
};
