const { initDatabase, withTransaction } = require('../database');

const MAX_STAKE = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
const EDGE_BP = Number.parseInt(process.env.CASINO_EDGE_BP ?? '400', 10); // basis points, 400 = 4%
const MIN_STAKE = 1;
const KNIFE_CHANCE_MULTIPLIER = Number.parseFloat(process.env.KNIFE_CHANCE_MULTIPLIER ?? '1');
const DEFAULT_CREDIT_TRANSFER_DAILY_LIMIT = 50000;
const CREDIT_TRANSFER_DAILY_LIMIT = (() => {
  const raw = Number.parseInt(
    process.env.CREDIT_TRANSFER_DAILY_LIMIT ?? String(DEFAULT_CREDIT_TRANSFER_DAILY_LIMIT),
    10,
  );
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CREDIT_TRANSFER_DAILY_LIMIT;
})();
const CREDIT_TRANSFER_DAILY_TIMEZONE = (() => {
  const raw = String(process.env.CREDIT_TRANSFER_DAILY_TIMEZONE ?? 'Europe/Budapest').trim();
  return raw || 'Europe/Budapest';
})();

function createCreditTransferDayKeyFormatter(timeZone) {
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };

  try {
    return new Intl.DateTimeFormat('en-CA', {
      ...options,
      timeZone,
    });
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      ...options,
      timeZone: 'UTC',
    });
  }
}

const CREDIT_TRANSFER_DAY_KEY_FORMATTER = createCreditTransferDayKeyFormatter(CREDIT_TRANSFER_DAILY_TIMEZONE);
const CREDIT_TRANSFER_DAY_KEY_TIMEZONE = CREDIT_TRANSFER_DAY_KEY_FORMATTER.resolvedOptions().timeZone;

function edgeMultiplier() {
  const edge = Number.isFinite(EDGE_BP) ? Math.max(0, EDGE_BP) / 10_000 : 0.04;
  return Math.max(0, 1 - edge);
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

async function getBalance(db, guildId, userId) {
  await ensureUserRow(db, guildId, userId);
  const row = await db.get(
    `
      SELECT credit_balance as balance
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );
  return row?.balance ?? 0;
}

function getCreditTransferDayKey(timestampMs = Date.now()) {
  const parts = CREDIT_TRANSFER_DAY_KEY_FORMATTER.formatToParts(new Date(timestampMs));
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return CREDIT_TRANSFER_DAY_KEY_FORMATTER.format(new Date(timestampMs));
}

async function ensureCreditTransferDailyTotalRow(db, guildId, targetUserId, dayKey, timestampMs) {
  await db.run(
    `
      INSERT INTO credit_transfer_daily_totals (guild_id, target_user_id, day_key, received_amount, updated_at)
      VALUES (?, ?, ?, 0, ?)
      ON CONFLICT(guild_id, target_user_id, day_key) DO NOTHING
    `,
    guildId,
    targetUserId,
    dayKey,
    timestampMs,
  );
}

async function getCreditTransferDailyReceived(db, guildId, targetUserId, dayKey) {
  const row = await db.get(
    `
      SELECT received_amount as receivedAmount
      FROM credit_transfer_daily_totals
      WHERE guild_id = ? AND target_user_id = ? AND day_key = ?
    `,
    guildId,
    targetUserId,
    dayKey,
  );
  return Number(row?.receivedAmount ?? 0);
}

function createCreditTransferLimitError(receivedToday) {
  const normalizedReceivedToday = Math.max(0, Math.floor(Number(receivedToday ?? 0)));
  const remainingDailyLimit = Math.max(0, CREDIT_TRANSFER_DAILY_LIMIT - normalizedReceivedToday);
  const message = remainingDailyLimit > 0
    ? `Ennek a felhasználónak ma már csak ${remainingDailyLimit} kredit küldhető. A napi fogadási limit ${CREDIT_TRANSFER_DAILY_LIMIT} kredit.`
    : `Ez a felhasználó ma már elérte a ${CREDIT_TRANSFER_DAILY_LIMIT} kredites fogadási limitet.`;
  const error = new Error(message);
  error.code = 'CREDIT_TRANSFER_DAILY_LIMIT_REACHED';
  error.dailyLimit = CREDIT_TRANSFER_DAILY_LIMIT;
  error.receivedToday = normalizedReceivedToday;
  error.remainingDailyLimit = remainingDailyLimit;
  error.timeZone = CREDIT_TRANSFER_DAY_KEY_TIMEZONE;
  return error;
}

function pickLoot(lootTable) {
  const normalized = Array.isArray(lootTable) ? lootTable : [];
  if (normalized.length === 0) {
    return null;
  }

  const boost = Number.isFinite(KNIFE_CHANCE_MULTIPLIER) && KNIFE_CHANCE_MULTIPLIER > 0
    ? KNIFE_CHANCE_MULTIPLIER
    : 1;

  const isKnifeLike = (item) => {
    const name = String(item?.name ?? '').toLowerCase();
    const color = String(item?.color ?? '').toLowerCase();
    return color === 'gold'
      || name.includes('knife')
      || name.includes('glove')
      || name.startsWith('*')
      || name.startsWith('★');
  };

  const weighted = normalized.map((item) => {
    const baseChance = Number(item?.chance) || 0;
    const weight = isKnifeLike(item) ? baseChance * boost : baseChance;
    return { item, weight };
  });

  const totalChance = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalChance <= 0) {
    return null;
  }

  const roll = Math.random() * totalChance;
  let acc = 0;
  let picked = weighted[weighted.length - 1]?.item ?? normalized[normalized.length - 1];

  for (const entry of weighted) {
    acc += entry.weight;
    if (roll <= acc) {
      picked = entry.item;
      break;
    }
  }

  const min = Math.max(0, Math.floor(Number(picked.sellMin) || 0));
  const max = Math.max(min, Math.floor(Number(picked.sellMax) || min));
  const sellValue = min === max
    ? min
    : Math.floor(Math.random() * (max - min + 1)) + min;

  return {
    name: picked.name ?? 'Ismeretlen item',
    rarity: picked.rarity ?? 'unknown',
    sellValue,
    color: picked.color ?? null,
  };
}

async function openCrate({ guildId, userId, crate }) {
  if (!crate || !crate.id) {
    throw new Error('Ismeretlen láda.');
  }
  if (!Number.isFinite(crate.price) || crate.price <= 0) {
    throw new Error('Érvénytelen láda ár.');
  }
  const db = await initDatabase();
  const prize = pickLoot(crate.loot);
  if (!prize) {
    throw new Error('Nem sikerült kiválasztani a nyereményt.');
  }

  let balance;
  let insertResult;
  await withTransaction('openCrate', async () => {
    await ensureUserRow(db, guildId, userId);
    const row = await db.get(
      `
        SELECT credit_balance as balance
        FROM user_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );
    balance = row?.balance ?? 0;
    if (balance < crate.price) {
      throw new Error('Nincs elég szerverpénzed a ládanyitáshoz.');
    }

    const debit = await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance - ?
        WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
      `,
      crate.price,
      guildId,
      userId,
      crate.price,
    );

    if (!debit?.changes) {
      throw new Error('Nincs elég szerverpénzed a ládanyitáshoz.');
    }

    const now = Date.now();
    insertResult = await db.run(
      `
        INSERT INTO user_inventory (guild_id, user_id, crate_id, item_name, rarity, sell_value, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      guildId,
      userId,
      crate.id,
      prize.name,
      prize.rarity,
      prize.sellValue,
      now,
    );
  });

  const newBalance = balance - crate.price;
  return {
    balance: newBalance,
    itemId: insertResult?.lastID ?? null,
    item: prize,
    crate,
  };
}

// Fehérlistás rendezések: az ORDER BY-ba csak ezek a fix szövegek kerülhetnek.
const INVENTORY_ORDERINGS = {
  newest: 'id DESC',
  expensive: 'sell_value DESC, id DESC',
  cheap: 'sell_value ASC, id DESC',
};

async function listInventory({
  guildId,
  userId,
  limit = 10,
  offset = 0,
  crateId = null,
  orderBy = 'newest',
}) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const orderClause = INVENTORY_ORDERINGS[orderBy] ?? INVENTORY_ORDERINGS.newest;
  const hasCrateFilter = typeof crateId === 'string' && crateId.trim().length > 0;
  const whereCrate = hasCrateFilter ? 'AND crate_id = ?' : '';
  const filterParams = hasCrateFilter ? [crateId.trim()] : [];

  const totals = await db.get(
    `
      SELECT COUNT(*) AS totalCount, COALESCE(SUM(sell_value), 0) AS totalValue
      FROM user_inventory
      WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL ${whereCrate}
    `,
    guildId,
    userId,
    ...filterParams,
  );
  const rows = await db.all(
    `
      SELECT id, crate_id as crateId, item_name as name, rarity, sell_value as sellValue, created_at as createdAt
      FROM user_inventory
      WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL ${whereCrate}
      ORDER BY ${orderClause}
      LIMIT ?
      OFFSET ?
    `,
    guildId,
    userId,
    ...filterParams,
    limit,
    offset,
  );
  const balance = await getBalance(db, guildId, userId);
  return {
    items: rows ?? [],
    balance,
    totalCount: totals?.totalCount ?? 0,
    totalValue: totals?.totalValue ?? 0,
  };
}

async function listInventoryForSale({
  guildId,
  userId,
  limit = 25,
  crateId = null,
  minValue = null,
  maxValue = null,
}) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const clauses = ['guild_id = ?', 'user_id = ?', 'sold_at IS NULL'];
  const params = [guildId, userId];

  if (typeof crateId === 'string' && crateId.trim().length > 0) {
    clauses.push('crate_id = ?');
    params.push(crateId.trim());
  }
  if (Number.isFinite(minValue)) {
    clauses.push('sell_value >= ?');
    params.push(Math.max(0, Math.floor(minValue)));
  }
  if (Number.isFinite(maxValue)) {
    clauses.push('sell_value <= ?');
    params.push(Math.max(0, Math.floor(maxValue)));
  }

  const where = clauses.join(' AND ');

  const totals = await db.get(
    `
      SELECT COUNT(*) AS totalCount, COALESCE(SUM(sell_value), 0) AS totalValue
      FROM user_inventory
      WHERE ${where}
    `,
    ...params,
  );

  const rows = await db.all(
    `
      SELECT id, crate_id as crateId, item_name as name, rarity, sell_value as sellValue, created_at as createdAt
      FROM user_inventory
      WHERE ${where}
      ORDER BY sell_value DESC, id DESC
      LIMIT ?
    `,
    ...params,
    limit,
  );

  const balance = await getBalance(db, guildId, userId);

  return {
    items: rows ?? [],
    balance,
    totalCount: totals?.totalCount ?? 0,
    totalValue: totals?.totalValue ?? 0,
  };
}

async function sellItem({ guildId, userId, itemId }) {
  const db = await initDatabase();
  let item;
  await withTransaction('sellItem', async () => {
    await ensureUserRow(db, guildId, userId);
    item = await db.get(
      `
        SELECT id, item_name as itemName, sell_value as sellValue, sold_at as soldAt
        FROM user_inventory
        WHERE id = ? AND guild_id = ? AND user_id = ?
      `,
      itemId,
      guildId,
      userId,
    );
    if (!item) {
      throw new Error('Nem találom ezt az itemet.');
    }
    if (item.soldAt) {
      throw new Error('Ezt az itemet már eladtad.');
    }

    const now = Date.now();
    const updated = await db.run(
      `
        UPDATE user_inventory
        SET sold_at = ?
        WHERE id = ? AND guild_id = ? AND user_id = ? AND sold_at IS NULL
      `,
      now,
      itemId,
      guildId,
      userId,
    );
    if (!updated?.changes) {
      throw new Error('Nem sikerült eladni az itemet (valószínűleg már eladtad).');
    }

    await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance + ?
        WHERE guild_id = ? AND user_id = ?
      `,
      item.sellValue,
      guildId,
      userId,
    );
  });

  const balance = await getBalance(db, guildId, userId);
  return { sellValue: item.sellValue, balance, itemName: item.itemName ?? 'Ismeretlen', itemId: item.id };
}

async function sellAllItems({ guildId, userId }) {
  const db = await initDatabase();
  let itemCount;
  let totalValue;
  await withTransaction('sellAllItems', async () => {
    await ensureUserRow(db, guildId, userId);
    const totals = await db.get(
      `
        SELECT COUNT(*) AS count, COALESCE(SUM(sell_value), 0) AS totalValue
        FROM user_inventory
        WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL
      `,
      guildId,
      userId,
    );

    itemCount = totals?.count ?? 0;
    totalValue = totals?.totalValue ?? 0;
    if (!itemCount || totalValue <= 0) {
      throw new Error('Nincs eladható item.');
    }

    const now = Date.now();
    const updated = await db.run(
      `
        UPDATE user_inventory
        SET sold_at = ?
        WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL
      `,
      now,
      guildId,
      userId,
    );

    if (!updated?.changes) {
      throw new Error('Nem sikerült eladni az itemeket.');
    }

    await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance + ?
        WHERE guild_id = ? AND user_id = ?
      `,
      totalValue,
      guildId,
      userId,
    );
  });

  const balance = await getBalance(db, guildId, userId);
  return {
    soldCount: itemCount,
    totalValue,
    balance,
  };
}

function clampStake(rawStake) {
  const stake = Math.floor(rawStake);
  const upper = Number.isFinite(MAX_STAKE) && MAX_STAKE > 0 ? MAX_STAKE : Infinity;
  return Math.max(MIN_STAKE, Math.min(upper, stake));
}

async function debitStake(db, guildId, userId, stake) {
  const updated = await db.run(
    `
      UPDATE user_stats
      SET credit_balance = credit_balance - ?
      WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
    `,
    stake,
    guildId,
    userId,
    stake,
  );
  if (!updated?.changes) {
    throw new Error('Nincs elég szerverpénzed a téthez.');
  }
}

async function playCoinflip({ guildId, userId, stake }) {
  const db = await initDatabase();
  const normalizedStake = clampStake(stake);
  if (!Number.isFinite(normalizedStake) || normalizedStake < MIN_STAKE) {
    throw new Error('Adj meg egy érvényes tétet.');
  }

  const win = Math.random() < 0.5;
  const multiplier = edgeMultiplier();
  const payout = win ? Math.floor(normalizedStake * 2 * multiplier) : 0;
  const now = Date.now();

  await withTransaction('playCoinflip', async () => {
    await ensureUserRow(db, guildId, userId);
    await debitStake(db, guildId, userId, normalizedStake);

    if (payout > 0) {
      await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance + ?
          WHERE guild_id = ? AND user_id = ?
        `,
        payout,
        guildId,
        userId,
      );
    }

    await db.run(
      `
        INSERT INTO casino_bets (guild_id, user_id, game, stake, result, payout, state, metadata, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, 'resolved', ?, ?, ?)
      `,
      guildId,
      userId,
      'coinflip',
      normalizedStake,
      win ? 'win' : 'lose',
      payout,
      null,
      now,
      now,
    );
  });

  const balance = await getBalance(db, guildId, userId);
  return { win, payout, stake: normalizedStake, balance };
}

function drawCard() {
  const ranks = [
    { label: 'A', value: 11 },
    { label: '2', value: 2 },
    { label: '3', value: 3 },
    { label: '4', value: 4 },
    { label: '5', value: 5 },
    { label: '6', value: 6 },
    { label: '7', value: 7 },
    { label: '8', value: 8 },
    { label: '9', value: 9 },
    { label: '10', value: 10 },
    { label: 'J', value: 10 },
    { label: 'Q', value: 10 },
    { label: 'K', value: 10 },
  ];
  const picked = ranks[Math.floor(Math.random() * ranks.length)];
  return { label: picked.label, value: picked.value };
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    total += card.value;
    if (card.label === 'A') {
      aces += 1;
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function autoplayHand() {
  const cards = [drawCard(), drawCard()];
  while (handValue(cards) < 16) {
    cards.push(drawCard());
  }
  return cards;
}

async function playBlackjack({ guildId, userId, stake }) {
  const db = await initDatabase();
  const normalizedStake = clampStake(stake);
  if (!Number.isFinite(normalizedStake) || normalizedStake < MIN_STAKE) {
    throw new Error('Adj meg egy érvényes tétet.');
  }

  const playerCards = autoplayHand();
  const dealerCards = autoplayHand();
  const playerValue = handValue(playerCards);
  const dealerValue = handValue(dealerCards);

  let result = 'lose';
  let payout = 0;
  if (playerValue > 21) {
    result = 'bust';
  } else if (dealerValue > 21 || playerValue > dealerValue) {
    result = 'win';
    payout = Math.floor(normalizedStake * 2 * edgeMultiplier());
  } else if (playerValue === dealerValue) {
    result = 'push';
    payout = normalizedStake;
  } else {
    result = 'lose';
  }

  const now = Date.now();

  await withTransaction('playBlackjack', async () => {
    await ensureUserRow(db, guildId, userId);
    await debitStake(db, guildId, userId, normalizedStake);

    if (payout > 0) {
      await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance + ?
          WHERE guild_id = ? AND user_id = ?
        `,
        payout,
        guildId,
        userId,
      );
    }

    const metadata = JSON.stringify({
      player: playerCards,
      dealer: dealerCards,
      playerValue,
      dealerValue,
    });

    await db.run(
      `
        INSERT INTO casino_bets (guild_id, user_id, game, stake, result, payout, state, metadata, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, 'resolved', ?, ?, ?)
      `,
      guildId,
      userId,
      'blackjack',
      normalizedStake,
      result,
      payout,
      metadata,
      now,
      now,
    );
  });

  const balance = await getBalance(db, guildId, userId);
  return {
    result,
    payout,
    stake: normalizedStake,
    balance,
    playerCards,
    dealerCards,
    playerValue,
    dealerValue,
  };
}

async function getCreditBalance(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  return getBalance(db, guildId, userId);
}

async function getCreditTopUsers(guildId, limit = 10, offset = 0) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT user_id as userId,
             credit_balance as creditBalance,
             credit_lifetime_earned as creditLifetimeEarned
      FROM user_stats
      WHERE guild_id = ?
      ORDER BY credit_balance DESC, user_id ASC
      LIMIT ? OFFSET ?
    `,
    guildId,
    limit,
    offset,
  );
}

async function getCreditRankPosition(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const currentBalance = await getBalance(db, guildId, userId);

  const row = await db.get(
    `
      SELECT COUNT(*) + 1 AS rank_position
      FROM user_stats
      WHERE guild_id = ?
        AND credit_balance > ?
    `,
    guildId,
    currentBalance,
  );

  return row?.rank_position ?? 1;
}

async function addCredits(guildId, userId, amount) {
  const value = Math.max(0, Math.floor(amount));
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  await db.run(
    `
      UPDATE user_stats
      SET credit_balance = credit_balance + ?
      WHERE guild_id = ? AND user_id = ?
    `,
    value,
    guildId,
    userId,
  );
  return getBalance(db, guildId, userId);
}

async function removeCredits(guildId, userId, amount) {
  const value = Math.max(0, Math.floor(amount));
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const updated = await db.run(
    `
      UPDATE user_stats
      SET credit_balance = credit_balance - ?
      WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
    `,
    value,
    guildId,
    userId,
    value,
  );
  if (!updated?.changes) {
    throw new Error('Nincs elég szerverpénz az elvonásra.');
  }
  return getBalance(db, guildId, userId);
}

// Admin-korrekció: az egyenleg pontos értékre állítása. Visszaadja a korábbi és az új egyenleget.
async function setCredits(guildId, userId, amount) {
  const value = Math.max(0, Math.floor(Number(amount) || 0));
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const before = await getBalance(db, guildId, userId);
  await db.run(
    `
      UPDATE user_stats
      SET credit_balance = ?
      WHERE guild_id = ? AND user_id = ?
    `,
    value,
    guildId,
    userId,
  );
  return { before, after: await getBalance(db, guildId, userId) };
}

async function transferCredits(guildId, fromUserId, toUserId, amount) {
  const value = Math.max(0, Math.floor(amount));
  if (!guildId || !fromUserId || !toUserId) {
    throw new Error('Hiányzó felhasználó adat.');
  }
  if (fromUserId === toUserId) {
    throw new Error('Saját magadnak nem küldhetsz kreditet.');
  }
  if (value <= 0) {
    throw new Error('Az összeg legalább 1 kredit legyen.');
  }

  const db = await initDatabase();
  const now = Date.now();
  const dayKey = getCreditTransferDayKey(now);
  await withTransaction('transferCredits', async () => {
    await ensureUserRow(db, guildId, fromUserId);
    await ensureUserRow(db, guildId, toUserId);
    await ensureCreditTransferDailyTotalRow(db, guildId, toUserId, dayKey, now);

    const quotaReserved = await db.run(
      `
        UPDATE credit_transfer_daily_totals
        SET received_amount = received_amount + ?,
            updated_at = ?
        WHERE guild_id = ?
          AND target_user_id = ?
          AND day_key = ?
          AND received_amount + ? <= ?
      `,
      value,
      now,
      guildId,
      toUserId,
      dayKey,
      value,
      CREDIT_TRANSFER_DAILY_LIMIT,
    );
    if (!quotaReserved?.changes) {
      const receivedToday = await getCreditTransferDailyReceived(db, guildId, toUserId, dayKey);
      throw createCreditTransferLimitError(receivedToday);
    }

    const updated = await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance - ?
        WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
      `,
      value,
      guildId,
      fromUserId,
      value,
    );
    if (!updated?.changes) {
      throw new Error('Nincs elég szerverpénzed a küldéshez.');
    }

    await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance + ?
        WHERE guild_id = ? AND user_id = ?
      `,
      value,
      guildId,
      toUserId,
    );

  });

  const fromBalance = await getBalance(db, guildId, fromUserId);
  const toBalance = await getBalance(db, guildId, toUserId);
  const receivedToday = await getCreditTransferDailyReceived(db, guildId, toUserId, dayKey);
  return {
    amount: value,
    fromBalance,
    toBalance,
    receivedToday,
    remainingDailyLimit: Math.max(0, CREDIT_TRANSFER_DAILY_LIMIT - receivedToday),
    dailyLimit: CREDIT_TRANSFER_DAILY_LIMIT,
    dayKey,
    timeZone: CREDIT_TRANSFER_DAY_KEY_TIMEZONE,
  };
}

async function sellItemsBatch({ guildId, userId, itemIds }) {
  const normalizedIds = Array.isArray(itemIds)
    ? [...new Set(itemIds.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0))]
    : [];

  if (!normalizedIds.length) {
    throw new Error('Nincs eladható item a listában.');
  }

  const db = await initDatabase();
  let rows;
  let totalValue;
  await withTransaction('sellItemsBatch', async () => {
    await ensureUserRow(db, guildId, userId);

    const placeholders = normalizedIds.map(() => '?').join(',');
    const params = [guildId, userId, ...normalizedIds];

    rows = await db.all(
      `
        SELECT id, sell_value as sellValue
        FROM user_inventory
        WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL AND id IN (${placeholders})
      `,
      ...params,
    );

    if (!rows.length) {
      throw new Error('Ezek az itemek már eladva vagy nem találhatók.');
    }

    const now = Date.now();
    await db.run(
      `
        UPDATE user_inventory
        SET sold_at = ?
        WHERE guild_id = ? AND user_id = ? AND sold_at IS NULL AND id IN (${placeholders})
      `,
      now,
      ...params,
    );

    totalValue = rows.reduce((sum, row) => sum + (Number(row.sellValue) || 0), 0);

    await db.run(
      `
        UPDATE user_stats
        SET credit_balance = credit_balance + ?
        WHERE guild_id = ? AND user_id = ?
      `,
      totalValue,
      guildId,
      userId,
    );
  });

  const balance = await getBalance(db, guildId, userId);
  return {
    soldCount: rows.length,
    totalValue,
    balance,
  };
}

module.exports = {
  openCrate,
  listInventory,
  listInventoryForSale,
  sellItem,
  sellItemsBatch,
  sellAllItems,
  playCoinflip,
  playBlackjack,
  getCreditBalance,
  getCreditTopUsers,
  getCreditRankPosition,
  addCredits,
  removeCredits,
  setCredits,
  transferCredits,
};
