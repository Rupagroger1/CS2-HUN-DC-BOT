const { initDatabase } = require('../database');

const EFFECT_TYPES = {
  XP_BOOST: 'xp_boost',
  CREDIT_BOOST: 'credit_boost',
  ROB_SHIELD: 'rob_shield',
  ROB_KIT: 'rob_kit',
};

async function getActiveEffect(guildId, userId, effectType) {
  const db = await initDatabase();
  const now = Date.now();
  const row = await db.get(
    `
      SELECT magnitude, expires_at as expiresAt
      FROM user_active_effects
      WHERE guild_id = ? AND user_id = ? AND effect_type = ? AND expires_at > ?
    `,
    guildId,
    userId,
    effectType,
    now,
  );
  if (!row) {
    return null;
  }
  return { magnitude: Number(row.magnitude ?? 0), expiresAt: Number(row.expiresAt) };
}

async function getActiveEffectMap(db, guildId, effectType) {
  const now = Date.now();
  const rows = await db.all(
    `
      SELECT user_id as userId, magnitude
      FROM user_active_effects
      WHERE guild_id = ? AND effect_type = ? AND expires_at > ?
    `,
    guildId,
    effectType,
    now,
  );
  return new Map((rows ?? []).map((row) => [row.userId, Number(row.magnitude ?? 0)]));
}

// Egy adott (guild, user, effect_type) hármasból mindig csak egy aktív sor lehet - újravásárlás
// felülírja a régi lejárati időt/erősséget, nem halmozódik. Ez a viselkedés szándékos: a
// boosterek/felszerelések ne legyenek egymásra pakolhatók, így az árazás egyszerű marad.
async function setActiveEffect(db, guildId, userId, effectType, magnitude, durationMs) {
  const now = Date.now();
  const expiresAt = now + Math.max(0, Math.floor(durationMs));

  const existing = await db.get(
    `SELECT id FROM user_active_effects WHERE guild_id = ? AND user_id = ? AND effect_type = ?`,
    guildId,
    userId,
    effectType,
  );

  if (existing) {
    await db.run(
      `UPDATE user_active_effects SET magnitude = ?, expires_at = ?, created_at = ? WHERE id = ?`,
      magnitude,
      expiresAt,
      now,
      existing.id,
    );
  } else {
    await db.run(
      `
        INSERT INTO user_active_effects (guild_id, user_id, effect_type, magnitude, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      guildId,
      userId,
      effectType,
      magnitude,
      expiresAt,
      now,
    );
  }

  return expiresAt;
}

module.exports = {
  EFFECT_TYPES,
  getActiveEffect,
  getActiveEffectMap,
  setActiveEffect,
};
