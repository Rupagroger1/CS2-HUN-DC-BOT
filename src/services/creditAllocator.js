const { initDatabase, isDatabaseUnavailableError, withTransaction } = require('../database');
const { getActiveEffectMap, EFFECT_TYPES } = require('./activeEffects');

const CREDIT_PAYOUT_UPDATE_CHUNK_SIZE = 100;

function chunkItems(items, size = CREDIT_PAYOUT_UPDATE_CHUNK_SIZE) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function applyPayoutChunk(db, guildId, chunk, payouts, runAt) {
  if (!chunk.length) {
    return;
  }

  const caseParts = chunk.map(() => 'WHEN ? THEN ?').join(' ');
  const idPlaceholders = chunk.map(() => '?').join(',');
  const payoutCaseParams = [];
  const userIds = [];

  for (const item of chunk) {
    const payout = payouts.get(item.userId) ?? 0;
    payoutCaseParams.push(item.userId, payout);
    userIds.push(item.userId);
  }

  await db.run(
    `
      UPDATE user_stats
      SET credit_balance = credit_balance + CASE user_id ${caseParts} ELSE 0 END,
          credit_lifetime_earned = credit_lifetime_earned + CASE user_id ${caseParts} ELSE 0 END,
          credit_last_text_snapshot = text_xp,
          credit_last_voice_snapshot = voice_xp,
          credit_last_payout_at = ?
      WHERE guild_id = ?
        AND user_id IN (${idPlaceholders})
    `,
    ...payoutCaseParams,
    ...payoutCaseParams,
    runAt,
    guildId,
    ...userIds,
  );
}

class CreditAllocator {
  constructor(options = {}) {
    this.guildId = options.guildId ?? null;
    this.poolPerHour = Number.isFinite(options.poolPerHour) && options.poolPerHour > 0
      ? options.poolPerHour
      : 50_000;
    this.textWeight = Number.isFinite(options.textWeight) ? options.textWeight : 1;
    this.voiceWeight = Number.isFinite(options.voiceWeight) ? options.voiceWeight : 0.6;
    this.weightCap = Number.isFinite(options.weightCap) && options.weightCap > 0
      ? options.weightCap
      : 5_000;
    this.intervalMs = Number.isFinite(options.intervalMs) && options.intervalMs > 0
      ? options.intervalMs
      : 60 * 60 * 1000;
    this.initialDelayMs = Number.isFinite(options.initialDelayMs)
      ? Math.max(0, Math.floor(options.initialDelayMs))
      : 90_000;
    this.timer = null;
    this.initialTimer = null;
    this.running = false;
  }

  async init() {
    if (!this.guildId) {
      return;
    }
    await initDatabase();
    await this.ensureSnapshots();
    if (this.intervalMs > 0) {
      this.start(await this.firstRunDelay());
    }
  }

  // Az első osztás ideje induláskor: az előző osztás után egy teljes időköz. Újrainduláskor (naponta többször is van) nem
  // indulhat azonnal, mert az minden alkalommal egy plusz teljes keretet osztana ki.
  async firstRunDelay(now = Date.now()) {
    const db = await initDatabase();
    const row = await db.get('SELECT MAX(run_at) AS lastRunAt FROM credit_payout_runs WHERE guild_id = ?', this.guildId);
    const lastRunAt = Number(row?.lastRunAt ?? 0);
    const remaining = lastRunAt > 0 ? lastRunAt + this.intervalMs - now : 0;
    return Math.min(Math.max(this.initialDelayMs, remaining), Math.max(this.intervalMs, this.initialDelayMs));
  }

  start(firstDelayMs = this.initialDelayMs) {
    if (this.timer || this.initialTimer || !this.guildId) {
      return;
    }
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      this.timer = setInterval(() => {
        void this.runSafe();
      }, this.intervalMs);
      this.timer.unref?.();
      void this.runSafe();
    }, firstDelayMs);
    this.initialTimer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
  }

  async runSafe() {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      await this.allocate();
    } catch (error) {
      // Adatbázis-kiesésnél az adatbázis-modul egyszer, összesítve jelez; a következő körben újra próbáljuk.
      if (!isDatabaseUnavailableError(error)) {
        console.error(`CreditAllocator hiba: ${error.message}`);
      }
    } finally {
      this.running = false;
    }
  }

  async ensureSnapshots() {
    if (!this.guildId) {
      return;
    }
    const db = await initDatabase();
    await db.run(
      `
        UPDATE user_stats
        SET credit_last_text_snapshot = text_xp,
            credit_last_voice_snapshot = voice_xp
        WHERE guild_id = ?
          AND (credit_last_text_snapshot IS NULL OR credit_last_voice_snapshot IS NULL)
      `,
      this.guildId,
    );
  }

  computeWeight({ textGain, voiceGain }) {
    const weighted = (textGain * this.textWeight) + (voiceGain * this.voiceWeight);
    const nonNegative = Number.isFinite(weighted) ? Math.max(0, weighted) : 0;
    if (this.weightCap > 0) {
      return Math.min(nonNegative, this.weightCap);
    }
    return nonNegative;
  }

  async fetchWeightSnapshot(guildId = this.guildId) {
    if (!guildId) {
      return { items: [], totalWeight: 0 };
    }
    const db = await initDatabase();
    const rows = await db.all(
      `
        SELECT user_id as userId,
               text_xp as textXP,
               voice_xp as voiceXP,
               credit_last_text_snapshot as textSnapshot,
               credit_last_voice_snapshot as voiceSnapshot
        FROM user_stats
        WHERE guild_id = ?
      `,
      guildId,
    );

    const items = [];
    for (const row of rows ?? []) {
      const textSnapshot = Number.isFinite(row.textSnapshot) ? row.textSnapshot : row.textXP ?? 0;
      const voiceSnapshot = Number.isFinite(row.voiceSnapshot) ? row.voiceSnapshot : row.voiceXP ?? 0;
      const textGain = Math.max(0, (row.textXP ?? 0) - textSnapshot);
      const voiceGain = Math.max(0, (row.voiceXP ?? 0) - voiceSnapshot);
      const weight = this.computeWeight({ textGain, voiceGain });
      if (weight > 0) {
        items.push({
          userId: row.userId,
          textGain,
          voiceGain,
          weight,
        });
      }
    }

    const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
    return { items, totalWeight };
  }

  async allocate(guildId = this.guildId) {
    if (!guildId) {
      return null;
    }

    const start = Date.now();
    const snapshot = await this.fetchWeightSnapshot(guildId);
    if (snapshot.totalWeight <= 0 || snapshot.items.length === 0) {
      return {
        success: false,
        totalWeight: snapshot.totalWeight,
        distributed: 0,
        userCount: snapshot.items.length,
      };
    }

    const payouts = new Map();
    let distributed = 0;
    for (const item of snapshot.items) {
      const share = Math.floor((this.poolPerHour * item.weight) / snapshot.totalWeight);
      payouts.set(item.userId, share);
      distributed += share;
    }

    let remaining = this.poolPerHour - distributed;
    if (remaining > 0 && snapshot.items.length > 0) {
      const sorted = [...snapshot.items].sort((a, b) => b.weight - a.weight);
      let index = 0;
      while (remaining > 0) {
        const target = sorted[index];
        payouts.set(target.userId, (payouts.get(target.userId) ?? 0) + 1);
        remaining -= 1;
        index += 1;
        if (index >= sorted.length) {
          index = 0;
        }
      }
      distributed = this.poolPerHour;
    }

    const db = await initDatabase();

    // Kredit-booster (services/activeEffectShop.js) alkalmazasa a vegleges payouts terkepen,
    // AZUTAN hogy a pool marad-ek szetosztasa (fentebb) mar lezajlott - igy a boost sose
    // torzitja el, ki kapja a kerekitesi maradekot, csak a sajat vegso összeget noveli.
    // A `distributed` innentol mar nem egyezik meg poolPerHour-ral, de tovabbra is pontosan
    // annyi, amennyi tenyleg jovairasra kerul - ez az, amit a credit_payout_runs auditnak tudnia kell.
    const creditBoosts = await getActiveEffectMap(db, guildId, EFFECT_TYPES.CREDIT_BOOST);
    for (const [boostedUserId, magnitude] of creditBoosts) {
      const baseShare = payouts.get(boostedUserId);
      if (!Number.isFinite(baseShare) || baseShare <= 0) {
        continue;
      }
      const boosted = Math.floor(baseShare * (1 + magnitude));
      if (boosted > baseShare) {
        distributed += boosted - baseShare;
        payouts.set(boostedUserId, boosted);
      }
    }

    const runAt = Date.now();
    await withTransaction('CreditAllocator.allocate', async () => {
      for (const chunk of chunkItems(snapshot.items)) {
        await applyPayoutChunk(db, guildId, chunk, payouts, runAt);
      }

      await db.run(
        `
          INSERT INTO credit_payout_runs (guild_id, run_at, pool_size, total_weight, distributed_amount, user_count, duration_ms)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        guildId,
        runAt,
        this.poolPerHour,
        snapshot.totalWeight,
        distributed,
        snapshot.items.length,
        Date.now() - start,
      );
    });

    return {
      success: true,
      distributed,
      totalWeight: snapshot.totalWeight,
      userCount: snapshot.items.length,
      runAt,
    };
  }

  async getUserPreview(userId, guildId = this.guildId) {
    if (!guildId || !userId) {
      return null;
    }
    const db = await initDatabase();
    const balanceRow = await db.get(
      `
        SELECT credit_balance as balance,
               credit_last_payout_at as lastPayoutAt
        FROM user_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );

    const snapshot = await this.fetchWeightSnapshot(guildId);
    const entry = snapshot.items.find((item) => item.userId === userId);
    const expectedPayout = snapshot.totalWeight > 0 && entry
      ? Math.floor((this.poolPerHour * entry.weight) / snapshot.totalWeight)
      : 0;

    return {
      balance: balanceRow?.balance ?? 0,
      lastPayoutAt: balanceRow?.lastPayoutAt ?? null,
      weight: entry?.weight ?? 0,
      textGain: entry?.textGain ?? 0,
      voiceGain: entry?.voiceGain ?? 0,
      totalWeight: snapshot.totalWeight,
      poolSize: this.poolPerHour,
      expectedPayout,
    };
  }
}

module.exports = CreditAllocator;
