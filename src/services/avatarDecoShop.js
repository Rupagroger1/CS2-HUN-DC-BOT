const { initDatabase, withTransaction } = require('../database');

class ShopError extends Error {
  constructor(message, code = 'shop_error', details = null) {
    super(message);
    this.name = 'ShopError';
    this.code = code;
    this.details = details ?? null;
  }
}

const ITEM_PREFIX = 'avatar-deco:';

// A megjelenites (szinek/gradiensek) a rankCard.js AVATAR_*_REGISTRY-ejeben el - ez a katalogus
// csak az arazas/bolti szoveg, az itemId-nak egyeznie kell a ket helyen. Harom fuggetlen slot,
// mindegyik kulon oszlopban van tarolva/felszerelve (user_stats.equipped_avatar_*_id).
const SLOT_COLUMNS = {
  frame: 'equipped_avatar_frame_id',
  glow: 'equipped_avatar_glow_id',
  crown: 'equipped_avatar_crown_id',
};

const CATALOG = [
  { slot: 'frame', itemId: 'bronz', name: 'Bronz keret', price: 5_000 },
  { slot: 'frame', itemId: 'ezust', name: 'Ezüst keret', price: 20_000 },
  { slot: 'frame', itemId: 'arany', name: 'Arany keret', price: 60_000 },
  { slot: 'frame', itemId: 'gyemant', name: 'Gyémánt keret', price: 120_000 },
  { slot: 'frame', itemId: 'neon', name: 'Neon keret', price: 200_000 },
  { slot: 'glow', itemId: 'kek', name: 'Kék fény', price: 15_000 },
  { slot: 'glow', itemId: 'lila', name: 'Lila fény', price: 15_000 },
  { slot: 'glow', itemId: 'piros', name: 'Piros fény', price: 15_000 },
  { slot: 'glow', itemId: 'arany', name: 'Arany fény', price: 80_000 },
  { slot: 'crown', itemId: 'korona', name: 'Korona', price: 150_000 },
];

const SLOT_LABELS = {
  frame: 'Keret',
  glow: 'Fény',
  crown: 'Korona',
};

const purchaseLocks = new Set();

function formatNumber(value) {
  return Math.max(0, Math.floor(Number(value ?? 0))).toLocaleString('hu-HU');
}

function isValidSlot(slot) {
  return Object.prototype.hasOwnProperty.call(SLOT_COLUMNS, slot);
}

function toItemId(slot, itemId) {
  return `${ITEM_PREFIX}${slot}:${itemId}`;
}

function getCatalogEntry(slot, itemId) {
  return CATALOG.find((entry) => entry.slot === slot && entry.itemId === itemId) ?? null;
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

async function getOwnedItemIdSet(db, guildId, userId, slot) {
  const rows = await db.all(
    `
      SELECT shop_item_id as shopItemId
      FROM shop_purchases
      WHERE guild_id = ? AND user_id = ? AND status = 'completed' AND shop_item_id LIKE ?
    `,
    guildId,
    userId,
    `${ITEM_PREFIX}${slot}:%`,
  );
  const prefix = `${ITEM_PREFIX}${slot}:`;
  return new Set((rows ?? []).map((row) => row.shopItemId.slice(prefix.length)));
}

async function getAvatarDecoShopState({ guildId, userId }) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const accountRow = await db.get(
    `
      SELECT credit_balance as balance,
             equipped_avatar_frame_id as equippedFrameId,
             equipped_avatar_glow_id as equippedGlowId,
             equipped_avatar_crown_id as equippedCrownId
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const balance = Number(accountRow?.balance ?? 0);
  const equipped = {
    frame: accountRow?.equippedFrameId ?? null,
    glow: accountRow?.equippedGlowId ?? null,
    crown: accountRow?.equippedCrownId ?? null,
  };

  const ownedBySlot = {};
  for (const slot of Object.keys(SLOT_COLUMNS)) {
    ownedBySlot[slot] = await getOwnedItemIdSet(db, guildId, userId, slot);
  }

  const catalog = CATALOG.map((entry) => ({
    ...entry,
    slotLabel: SLOT_LABELS[entry.slot],
    owned: ownedBySlot[entry.slot].has(entry.itemId),
    equipped: equipped[entry.slot] === entry.itemId,
    canAfford: balance >= entry.price,
  }));

  return {
    balance,
    equipped,
    catalog,
  };
}

async function purchaseAvatarDeco({ guildId, userId, slot, itemId }) {
  if (!isValidSlot(slot)) {
    throw new ShopError('Ismeretlen dísz-kategória.', 'unknown_slot');
  }
  const entry = getCatalogEntry(slot, itemId);
  if (!entry) {
    throw new ShopError('Ismeretlen avatar-dísz.', 'unknown_item');
  }

  const lockKey = `${guildId}:${userId}`;
  if (purchaseLocks.has(lockKey)) {
    throw new ShopError('Már folyamatban van egy vásárlásod.', 'pending_purchase');
  }
  purchaseLocks.add(lockKey);

  try {
    const db = await initDatabase();
    const shopItemId = toItemId(slot, itemId);
    const equippedColumn = SLOT_COLUMNS[slot];
    let balanceAfter;
    let purchaseId;

    await withTransaction('purchaseAvatarDeco', async () => {
      await ensureUserRow(db, guildId, userId);

      const [accountRow, existingPurchase] = await Promise.all([
        db.get(`SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`, guildId, userId),
        db.get(
          `
            SELECT id FROM shop_purchases
            WHERE guild_id = ? AND user_id = ? AND shop_item_id = ? AND status = 'completed'
            LIMIT 1
          `,
          guildId,
          userId,
          shopItemId,
        ),
      ]);

      if (existingPurchase) {
        throw new ShopError('Ezt a díszt már megvetted.', 'already_owned');
      }

      const balance = Number(accountRow?.balance ?? 0);
      if (balance < entry.price) {
        throw new ShopError(
          `Még ${formatNumber(entry.price - balance)} kredit hiányzik ehhez a díszhez.`,
          'insufficient_credits',
        );
      }

      const debit = await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance - ?
          WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
        `,
        entry.price,
        guildId,
        userId,
        entry.price,
      );
      if (!debit?.changes) {
        throw new ShopError('Nincs elég kredited ehhez a díszhez.', 'insufficient_credits');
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
        shopItemId,
        JSON.stringify({ slot, itemId: entry.itemId, name: entry.name, price: entry.price }),
        entry.price,
        JSON.stringify({ type: 'avatar_deco', slot, itemId: entry.itemId }),
        now,
        now,
      );
      purchaseId = insertResult?.lastID ?? null;

      // Vasarlaskor automatikus felszereles (csak az erintett slotra), ugyanugy mint a
      // rangkartya-temaknal/regi jelvenyeknel.
      await db.run(
        `UPDATE user_stats SET ${equippedColumn} = ? WHERE guild_id = ? AND user_id = ?`,
        entry.itemId,
        guildId,
        userId,
      );

      const balanceRow = await db.get(
        `SELECT credit_balance as balance FROM user_stats WHERE guild_id = ? AND user_id = ?`,
        guildId,
        userId,
      );
      balanceAfter = Number(balanceRow?.balance ?? 0);
    });

    return {
      purchaseId,
      slot,
      itemId: entry.itemId,
      balanceAfter,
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

async function equipAvatarDeco({ guildId, userId, slot, itemId }) {
  if (!isValidSlot(slot)) {
    throw new ShopError('Ismeretlen dísz-kategória.', 'unknown_slot');
  }
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const equippedColumn = SLOT_COLUMNS[slot];

  if (itemId === null) {
    await db.run(
      `UPDATE user_stats SET ${equippedColumn} = NULL WHERE guild_id = ? AND user_id = ?`,
      guildId,
      userId,
    );
    return { slot, itemId: null };
  }

  const entry = getCatalogEntry(slot, itemId);
  if (!entry) {
    throw new ShopError('Ismeretlen avatar-dísz.', 'unknown_item');
  }

  const owned = await db.get(
    `
      SELECT id FROM shop_purchases
      WHERE guild_id = ? AND user_id = ? AND shop_item_id = ? AND status = 'completed'
      LIMIT 1
    `,
    guildId,
    userId,
    toItemId(slot, itemId),
  );
  if (!owned) {
    throw new ShopError('Ezt a díszt még nem vetted meg.', 'not_owned');
  }

  await db.run(
    `UPDATE user_stats SET ${equippedColumn} = ? WHERE guild_id = ? AND user_id = ?`,
    itemId,
    guildId,
    userId,
  );

  return { slot, itemId };
}

module.exports = {
  CATALOG,
  SLOT_LABELS,
  getAvatarDecoShopState,
  purchaseAvatarDeco,
  equipAvatarDeco,
  ShopError,
};
