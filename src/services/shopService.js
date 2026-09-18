const { PermissionFlagsBits } = require('discord.js');
const { initDatabase } = require('../database');

const VIP_ITEM_ID = 'vip-rang';
const VIP_ROLE_ID = process.env.VIP_ROLE_ID ?? '1113267230549999666';
const VIP_PRICE = 1_000_000;

const PURCHASE_STATUS = Object.freeze({
  PENDING: 'pending_fulfillment',
  COMPLETED: 'completed',
  FAILED: 'failed',
});

class ShopError extends Error {
  constructor(message, code = 'shop_error', details = null) {
    super(message);
    this.name = 'ShopError';
    this.code = code;
    this.details = details ?? null;
  }
}

function formatNumber(value) {
  return Math.max(0, Math.floor(Number(value ?? 0))).toLocaleString('hu-HU');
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

function buildAvailability(status, reason) {
  switch (status) {
    case 'available':
      return {
        canPurchase: true,
        status,
        icon: '✅',
        label: 'Megvehető',
        reason,
      };
    case 'insufficient_credits':
      return {
        canPurchase: false,
        status,
        icon: '❌',
        label: 'Nincs elég kredited',
        reason,
      };
    case 'already_owned':
      return {
        canPurchase: false,
        status,
        icon: '⚠️',
        label: 'Már megvan',
        reason,
      };
    case 'pending':
      return {
        canPurchase: false,
        status,
        icon: '⚠️',
        label: 'Vásárlás folyamatban',
        reason,
      };
    default:
      return {
        canPurchase: false,
        status,
        icon: '⚠️',
        label: 'Most nem tudod megvenni',
        reason,
      };
  }
}

function buildVipSnapshot() {
  return {
    itemId: VIP_ITEM_ID,
    name: 'VIP rang',
    description: 'Állandó VIP szerep a szerveren kreditért.',
    price: VIP_PRICE,
    type: 'Állandó rang',
    roleId: VIP_ROLE_ID,
    limitText: '1 alkalom / felhasználó',
  };
}

function buildPurchaseSnapshot() {
  const item = buildVipSnapshot();
  return {
    itemId: item.itemId,
    name: item.name,
    description: item.description,
    price: item.price,
    type: item.type,
    roleId: item.roleId,
  };
}

class ShopService {
  constructor(options = {}) {
    this.client = options.client ?? null;
    this.purchaseLocks = new Set();
  }

  async init() {
    await initDatabase();
  }

  stop() {}

  getPurchaseLockKey(guildId, userId) {
    return `${guildId}:${userId}:${VIP_ITEM_ID}`;
  }

  async resolveBotMember(guild) {
    const botUserId = guild?.client?.user?.id ?? this.client?.user?.id ?? null;
    if (!botUserId) {
      return guild?.members?.me ?? null;
    }

    return guild.members.me
      ?? await guild.members.fetch(botUserId).catch(() => null);
  }

  async getCatalogForUser({ guild, member }) {
    if (!guild?.id || !member?.id) {
      throw new ShopError('Hiányzik a guild vagy a member adat a shophoz.', 'missing_context');
    }

    const db = await initDatabase();
    await ensureUserRow(db, guild.id, member.id);

    const [accountRow, purchaseRow] = await Promise.all([
      db.get(
        `
          SELECT
            credit_balance AS balance,
            profile_level AS profileLevel
          FROM user_stats
          WHERE guild_id = ? AND user_id = ?
        `,
        guild.id,
        member.id,
      ),
      db.get(
        `
          SELECT
            status,
            purchased_at AS purchasedAt
          FROM shop_purchases
          WHERE guild_id = ?
            AND user_id = ?
            AND shop_item_id = ?
            AND status IN (?, ?)
          ORDER BY purchased_at DESC
          LIMIT 1
        `,
        guild.id,
        member.id,
        VIP_ITEM_ID,
        PURCHASE_STATUS.PENDING,
        PURCHASE_STATUS.COMPLETED,
      ),
    ]);

    const balance = Number(accountRow?.balance ?? 0);
    const profileLevel = Number(accountRow?.profileLevel ?? 0);
    const item = await this.buildVipItemState({
      guild,
      member,
      balance,
      purchaseRow,
    });

    return {
      balance,
      profileLevel,
      item,
      motivationText: 'A kredit itt tényleg elkölthető: most 1.000.000 kreditért megveheted a VIP rangot.',
    };
  }

  async buildVipItemState({ guild, member, balance, purchaseRow = null }) {
    const baseItem = buildVipSnapshot();
    const availability = await this.evaluateVipAvailability({
      guild,
      member,
      balance,
      purchaseRow,
    });

    return {
      ...baseItem,
      purchasedAt: Number.isFinite(Number(purchaseRow?.purchasedAt))
        ? Number(purchaseRow.purchasedAt)
        : null,
      purchaseStatus: purchaseRow?.status ?? null,
      availability,
    };
  }

  async evaluateVipAvailability({ guild, member, balance, purchaseRow = null }) {
    const role = guild.roles.cache.get(VIP_ROLE_ID)
      ?? await guild.roles.fetch(VIP_ROLE_ID).catch(() => null);
    if (!role) {
      return buildAvailability('unavailable', 'A VIP szerep nincs meg a szerveren.');
    }

    const botMember = await this.resolveBotMember(guild);
    if (!botMember) {
      return buildAvailability('unavailable', 'A bot tagságát nem sikerült betölteni.');
    }

    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return buildAvailability('unavailable', 'A botnak nincs Manage Roles jogosultsága.');
    }

    if (role.position >= botMember.roles.highest.position) {
      return buildAvailability('unavailable', 'A VIP szerep magasabban van, mint a bot legmagasabb szerepe.');
    }

    if (member.roles.cache.has(VIP_ROLE_ID)) {
      return buildAvailability('already_owned', 'Ez a VIP rang már rajtad van.');
    }

    if (purchaseRow?.status === PURCHASE_STATUS.PENDING) {
      return buildAvailability('pending', 'Már folyamatban van egy VIP vásárlásod.');
    }

    if (purchaseRow?.status === PURCHASE_STATUS.COMPLETED) {
      return buildAvailability('already_owned', 'Ezt a VIP rangot már megvetted.');
    }

    if (balance < VIP_PRICE) {
      const missing = VIP_PRICE - balance;
      return buildAvailability(
        'insufficient_credits',
        `Még ${formatNumber(missing)} kredit hiányzik a VIP ranghoz.`,
      );
    }

    return buildAvailability('available', 'Minden feltétel teljesült a VIP vásárláshoz.');
  }

  async purchaseVip({ guild, member }) {
    const guildId = guild?.id;
    const userId = member?.id;
    if (!guildId || !userId) {
      throw new ShopError('Hiányzik a guild vagy a member adat a vásárláshoz.', 'missing_context');
    }

    const lockKey = this.getPurchaseLockKey(guildId, userId);
    if (this.purchaseLocks.has(lockKey)) {
      throw new ShopError('Már folyamatban van egy VIP vásárlásod.', 'pending_purchase');
    }

    this.purchaseLocks.add(lockKey);

    try {
      const liveMember = guild.members.cache.get(userId)
        ?? await guild.members.fetch(userId).catch(() => null);
      if (!liveMember) {
        throw new ShopError('Nem sikerült betölteni a tagságodat a VIP vásárláshoz.', 'member_not_found');
      }

      const role = guild.roles.cache.get(VIP_ROLE_ID)
        ?? await guild.roles.fetch(VIP_ROLE_ID).catch(() => null);
      if (!role) {
        throw new ShopError('A VIP szerep nem található a szerveren.', 'missing_role');
      }

      const botMember = await this.resolveBotMember(guild);
      if (!botMember?.permissions?.has?.(PermissionFlagsBits.ManageRoles)) {
        throw new ShopError('A botnak nincs Manage Roles jogosultsága.', 'missing_manage_roles');
      }
      if (role.position >= botMember.roles.highest.position) {
        throw new ShopError('A VIP szerep magasabban van, mint a bot legmagasabb szerepe.', 'role_hierarchy');
      }

      const db = await initDatabase();
      let purchaseId = null;

      await db.run('BEGIN');
      try {
        await ensureUserRow(db, guildId, userId);

        const [accountRow, purchaseRow] = await Promise.all([
          db.get(
            `
              SELECT
                credit_balance AS balance,
                profile_level AS profileLevel
              FROM user_stats
              WHERE guild_id = ? AND user_id = ?
            `,
            guildId,
            userId,
          ),
          db.get(
            `
              SELECT
                status,
                purchased_at AS purchasedAt
              FROM shop_purchases
              WHERE guild_id = ?
                AND user_id = ?
                AND shop_item_id = ?
                AND status IN (?, ?)
              ORDER BY purchased_at DESC
              LIMIT 1
            `,
            guildId,
            userId,
            VIP_ITEM_ID,
            PURCHASE_STATUS.PENDING,
            PURCHASE_STATUS.COMPLETED,
          ),
        ]);

        const availability = await this.evaluateVipAvailability({
          guild,
          member: liveMember,
          balance: Number(accountRow?.balance ?? 0),
          purchaseRow,
        });

        if (!availability.canPurchase) {
          throw new ShopError(availability.reason, availability.status, availability);
        }

        const debitResult = await db.run(
          `
            UPDATE user_stats
            SET credit_balance = credit_balance - ?
            WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
          `,
          VIP_PRICE,
          guildId,
          userId,
          VIP_PRICE,
        );

        if (!debitResult?.changes) {
          throw new ShopError('Nincs elég kredited a VIP ranghoz.', 'insufficient_credits');
        }

        const now = Date.now();
        const insertResult = await db.run(
          `
            INSERT INTO shop_purchases (
              guild_id,
              user_id,
              shop_item_id,
              item_snapshot_json,
              price_paid,
              status,
              reward_state_json,
              fulfillment_error,
              purchased_at,
              fulfilled_at,
              expires_at,
              refunded_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          guildId,
          userId,
          VIP_ITEM_ID,
          JSON.stringify(buildPurchaseSnapshot()),
          VIP_PRICE,
          PURCHASE_STATUS.PENDING,
          null,
          null,
          now,
          null,
          null,
          null,
        );

        purchaseId = insertResult?.lastID ?? null;
        await db.run('COMMIT');
      } catch (error) {
        await db.run('ROLLBACK').catch(() => {});
        if (error instanceof ShopError) {
          throw error;
        }
        throw new ShopError(error.message ?? 'A VIP vásárlás előkészítése sikertelen.', 'purchase_prepare_failed');
      }

      try {
        await liveMember.roles.add(role, `VIP shop vásárlás #${purchaseId ?? 'n/a'}`);
      } catch (error) {
        await this.refundFailedPurchase({
          guildId,
          userId,
          purchaseId,
          amount: VIP_PRICE,
          errorMessage: error.message ?? 'A VIP szerep kiosztása sikertelen.',
        });
        throw new ShopError(
          'A VIP rang kiosztása nem sikerült. A levont kreditet visszaadtam.',
          'fulfillment_failed',
        );
      }

      await db.run(
        `
          UPDATE shop_purchases
          SET status = ?,
              reward_state_json = ?,
              fulfillment_error = NULL,
              fulfilled_at = ?
          WHERE id = ?
        `,
        PURCHASE_STATUS.COMPLETED,
        JSON.stringify({
          type: 'role',
          roleId: role.id,
          roleName: role.name,
        }),
        Date.now(),
        purchaseId,
      ).catch((error) => {
        console.error(`Shop purchase completion update hiba (#${purchaseId}): ${error.message}`);
      });

      const balanceRow = await db.get(
        `
          SELECT credit_balance AS balance
          FROM user_stats
          WHERE guild_id = ? AND user_id = ?
        `,
        guildId,
        userId,
      );

      return {
        purchaseId,
        roleId: role.id,
        roleName: role.name,
        balanceAfter: Number(balanceRow?.balance ?? 0),
      };
    } finally {
      this.purchaseLocks.delete(lockKey);
    }
  }

  async refundFailedPurchase({ guildId, userId, purchaseId, amount, errorMessage }) {
    const db = await initDatabase();

    await db.run('BEGIN');
    try {
      if (purchaseId != null) {
        await db.run(
          `
            UPDATE shop_purchases
            SET status = ?,
                fulfillment_error = ?,
                refunded_at = ?
            WHERE id = ?
          `,
          PURCHASE_STATUS.FAILED,
          errorMessage ?? 'Ismeretlen fulfillment hiba',
          Date.now(),
          purchaseId,
        );
      }

      await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance + ?
          WHERE guild_id = ? AND user_id = ?
        `,
        Math.max(0, Math.floor(Number(amount ?? 0))),
        guildId,
        userId,
      );

      await db.run('COMMIT');
    } catch (error) {
      await db.run('ROLLBACK').catch(() => {});
      console.error(`Shop refund hiba (#${purchaseId ?? 'n/a'}): ${error.message}`);
    }
  }
}

module.exports = {
  ShopError,
  ShopService,
  VIP_ITEM_ID,
  VIP_ROLE_ID,
  VIP_PRICE,
};
