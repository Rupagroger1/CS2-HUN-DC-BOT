const { initDatabase, getJsonState, setJsonState, withTransaction } = require('./database');
const { computeLevel, computeProfileProgress } = require('./progression');

const XP_TYPES = {
  TEXT: 'text',
  VOICE: 'voice',
};

const VOICE_XP_PER_MINUTE = Number.isFinite(Number.parseInt(process.env.VOICE_XP_PER_MINUTE ?? '4', 10))
  ? Math.max(1, Number.parseInt(process.env.VOICE_XP_PER_MINUTE ?? '4', 10))
  : 4;
const VOICE_AWARD_MAX_MULTIPLIER = Number.isFinite(Number.parseFloat(process.env.VOICE_AWARD_MAX_MULTIPLIER ?? '1.2'))
  ? Math.max(0.5, Number.parseFloat(process.env.VOICE_AWARD_MAX_MULTIPLIER ?? '1.2'))
  : 1.2;
const GLOBAL_PROGRESS_RESET_STATE_KEY = 'global_progress_reset';
const GLOBAL_RESET_SANITY_WINDOW_MS = Number.isFinite(Number.parseInt(process.env.GLOBAL_RESET_SANITY_WINDOW_MS ?? `${14 * 24 * 60 * 60 * 1000}`, 10))
  ? Math.max(60_000, Number.parseInt(process.env.GLOBAL_RESET_SANITY_WINDOW_MS ?? `${14 * 24 * 60 * 60 * 1000}`, 10))
  : 14 * 24 * 60 * 60 * 1000;
const GLOBAL_RESET_SANITY_GRACE_SECONDS = Number.isFinite(Number.parseInt(process.env.GLOBAL_RESET_SANITY_GRACE_SECONDS ?? '600', 10))
  ? Math.max(0, Number.parseInt(process.env.GLOBAL_RESET_SANITY_GRACE_SECONDS ?? '600', 10))
  : 600;
const VOICE_XP_BATCH_SIZE = 75;

// Chat- vagy hangszint az adott XP-ből (a görbe a progression.js-ben).
function computeLevelFromXP(totalXp) {
  return computeLevel(totalXp);
}

// Single round trip instead of an INSERT..DO NOTHING followed by a separate backfill UPDATE.
// On a genuinely new row this inserts the snapshot columns already at 0 (matching text_xp/
// voice_xp's own DEFAULT 0, exactly what the old two-query path used to backfill them to). On
// an existing row, DO UPDATE SET's COALESCE reads that row's own current text_xp/voice_xp,
// identical to what the old second UPDATE did - this is called on every XP gain, so cutting it
// from 2 DB round trips to 1 matters for command/message responsiveness.
async function ensureUserRow(db, guildId, userId) {
  await db.run(
    `
      INSERT INTO user_stats (guild_id, user_id, credit_last_text_snapshot, credit_last_voice_snapshot)
      VALUES (?, ?, 0, 0)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET
        credit_last_text_snapshot = COALESCE(credit_last_text_snapshot, text_xp),
        credit_last_voice_snapshot = COALESCE(credit_last_voice_snapshot, voice_xp)
    `,
    guildId,
    userId,
  );
}

async function getUserStats(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  return db.get(
    `
      SELECT guild_id as guildId,
             user_id as userId,
             text_xp as textXP,
             voice_xp as voiceXP,
             profile_xp as profileXP,
             text_level as textLevel,
             voice_level as voiceLevel,
             profile_level as profileLevel,
             last_message_at as lastMessageAt,
             total_messages as totalMessages,
             voice_seconds as voiceSeconds,
             credit_balance as creditBalance,
             credit_last_payout_at as creditLastPayoutAt,
             equipped_card_theme_id as equippedCardThemeId,
             equipped_avatar_frame_id as equippedAvatarFrameId,
             equipped_avatar_glow_id as equippedAvatarGlowId,
             card_accent_color as cardAccentColor
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );
}

// Atomically claims the text-XP cooldown slot: the UPDATE only takes effect (changes > 0)
// if no other concurrent message from the same user already claimed it first. This closes a
// TOCTOU race where two messages arriving close together could both read the same stale
// last_message_at via getUserStats() and both pass the cooldown check before either write lands.
async function tryClaimTextXpCooldown(guildId, userId, timestampMs, cooldownMs) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const safeCooldown = Number.isFinite(cooldownMs) ? Math.max(0, cooldownMs) : 0;

  const result = await db.run(
    `
      UPDATE user_stats
      SET last_message_at = ?
      WHERE guild_id = ? AND user_id = ?
        AND (last_message_at IS NULL OR ? - last_message_at >= ?)
    `,
    timestampMs,
    guildId,
    userId,
    timestampMs,
    safeCooldown,
  );

  return (result?.changes ?? 0) > 0;
}

async function addExperience(guildId, userId, amount, type) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const safeAmount = Math.max(0, Math.floor(Number(amount ?? 0)));
  if (safeAmount <= 0) {
    const existing = await getUserStats(guildId, userId);
    const currentXp = type === XP_TYPES.TEXT ? existing.textXP ?? 0 : existing.voiceXP ?? 0;
    const progress = computeProfileProgress(existing.textXP, existing.voiceXP);
    const currentLevelData = type === XP_TYPES.TEXT ? progress.text : progress.voice;
    return {
      leveledUp: false,
      newLevel: currentLevelData.level,
      levelsGained: 0,
      totalXP: currentXp,
      xpIntoLevel: currentLevelData.xpIntoLevel,
      xpForNextLevel: currentLevelData.xpForNextLevel,
      profileXP: progress.profileXP,
      profileLevel: progress.level,
      profileLeveledUp: false,
      profileLevelsGained: 0,
    };
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const columnXp = type === XP_TYPES.TEXT ? 'text_xp' : 'voice_xp';

  await db.run(
    `
      UPDATE user_stats
      SET ${columnXp} = ${columnXp} + ?
      WHERE guild_id = ? AND user_id = ?
    `,
    safeAmount,
    guildId,
    userId,
  );

  const updated = await db.get(
    `
      SELECT text_xp as textXP,
             voice_xp as voiceXP,
             profile_xp as profileXP,
             text_level as textLevel,
             voice_level as voiceLevel,
             profile_level as profileLevel
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const currentXp = type === XP_TYPES.TEXT ? updated.textXP : updated.voiceXP;
  const progress = computeProfileProgress(updated.textXP, updated.voiceXP);
  const levelData = type === XP_TYPES.TEXT ? progress.text : progress.voice;
  const nextTypeLevel = levelData.level;
  const previousTypeLevel = type === XP_TYPES.TEXT ? updated.textLevel ?? 0 : updated.voiceLevel ?? 0;
  const levelsGained = nextTypeLevel - previousTypeLevel;
  const leveledUp = levelsGained > 0;

  const previousProfileLevel = updated.profileLevel ?? 0;
  const profileLevelsGained = progress.level - previousProfileLevel;
  const profileLeveledUp = profileLevelsGained > 0;

  // Mindkét részszint íródik, így egy régi, elavult oszlop sem ragadhat be.
  await db.run(
    `
      UPDATE user_stats
      SET text_level = ?,
          voice_level = ?,
          profile_xp = ?,
          profile_level = ?
      WHERE guild_id = ? AND user_id = ?
    `,
    progress.text.level,
    progress.voice.level,
    progress.profileXP,
    progress.level,
    guildId,
    userId,
  );

  return {
    leveledUp,
    newLevel: nextTypeLevel,
    levelsGained,
    totalXP: currentXp,
    xpIntoLevel: levelData.xpIntoLevel,
    xpForNextLevel: levelData.xpForNextLevel,
    profileXP: progress.profileXP,
    profileLevel: progress.level,
    profileLeveledUp,
    profileLevelsGained,
  };
}

async function recordMessageActivity(guildId, userId, channelId, timestampMs) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  await db.run(
    `
      UPDATE user_stats
      SET total_messages = total_messages + 1
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  await db.run(
    `
      INSERT INTO user_channel_stats (guild_id, user_id, channel_id, message_count, last_message_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(guild_id, user_id, channel_id) DO UPDATE SET
        message_count = message_count + 1,
        last_message_at = excluded.last_message_at
    `,
    guildId,
    userId,
    channelId,
    timestampMs,
  );
}

async function recordVoiceActivity(guildId, userId, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return;
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  await db.run(
    `
      UPDATE user_stats
      SET voice_seconds = voice_seconds + ?
      WHERE guild_id = ? AND user_id = ?
    `,
    Math.round(seconds),
    guildId,
    userId,
  );
}

async function applyVoiceExperienceBatch(guildId, awards) {
  const normalizedAwards = new Map();
  for (const award of awards ?? []) {
    const userId = String(award?.userId ?? '').trim();
    const amount = Math.max(0, Math.floor(Number(award?.amount ?? 0)));
    const seconds = Math.max(0, Math.round(Number(award?.seconds ?? 0)));
    if (!userId || (amount <= 0 && seconds <= 0)) {
      continue;
    }

    const existing = normalizedAwards.get(userId) ?? { userId, amount: 0, seconds: 0 };
    existing.amount += amount;
    existing.seconds += seconds;
    normalizedAwards.set(userId, existing);
  }

  if (!normalizedAwards.size) {
    return new Map();
  }

  const db = await initDatabase();
  const results = new Map();
  const entries = [...normalizedAwards.values()];
  await withTransaction('Voice XP batch', async () => {
    for (let offset = 0; offset < entries.length; offset += VOICE_XP_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + VOICE_XP_BATCH_SIZE);
      const valuePlaceholders = chunk.map(() => '(?, ?, 0, 0)').join(', ');
      const insertParams = chunk.flatMap((entry) => [guildId, entry.userId]);
      await db.run(
        `
          INSERT OR IGNORE INTO user_stats (
            guild_id,
            user_id,
            credit_last_text_snapshot,
            credit_last_voice_snapshot
          )
          VALUES ${valuePlaceholders}
        `,
        ...insertParams,
      );

      const userIds = chunk.map((entry) => entry.userId);
      const idPlaceholders = userIds.map(() => '?').join(', ');
      const rows = await db.all(
        `
          SELECT user_id AS userId,
                 text_xp AS textXP,
                 voice_xp AS voiceXP,
                 voice_level AS voiceLevel,
                 profile_level AS profileLevel,
                 credit_last_text_snapshot AS creditLastTextSnapshot,
                 credit_last_voice_snapshot AS creditLastVoiceSnapshot
          FROM user_stats
          WHERE guild_id = ?
            AND user_id IN (${idPlaceholders})
        `,
        guildId,
        ...userIds,
      );
      const rowsByUserId = new Map(rows.map((row) => [row.userId, row]));
      const updates = [];

      for (const entry of chunk) {
        const row = rowsByUserId.get(entry.userId);
        if (!row) {
          throw new Error(`Voice XP batch: felhasználó nem található (${entry.userId}).`);
        }

        const textXP = Number(row.textXP ?? 0);
        const previousVoiceXP = Number(row.voiceXP ?? 0);
        const nextVoiceXP = previousVoiceXP + entry.amount;
        const progress = computeProfileProgress(textXP, nextVoiceXP);
        const levelData = progress.voice;
        const previousVoiceLevel = Number(row.voiceLevel ?? 0);
        const previousProfileLevel = Number(row.profileLevel ?? 0);
        updates.push({
          userId: entry.userId,
          voiceXP: nextVoiceXP,
          voiceSeconds: entry.seconds,
          textLevel: progress.text.level,
          voiceLevel: levelData.level,
          profileXP: progress.profileXP,
          profileLevel: progress.level,
          creditLastTextSnapshot: Number.isFinite(Number(row.creditLastTextSnapshot))
            ? Number(row.creditLastTextSnapshot)
            : textXP,
          creditLastVoiceSnapshot: Number.isFinite(Number(row.creditLastVoiceSnapshot))
            ? Number(row.creditLastVoiceSnapshot)
            : previousVoiceXP,
          result: {
            leveledUp: levelData.level > previousVoiceLevel,
            newLevel: levelData.level,
            levelsGained: levelData.level - previousVoiceLevel,
            totalXP: nextVoiceXP,
            xpIntoLevel: levelData.xpIntoLevel,
            xpForNextLevel: levelData.xpForNextLevel,
            profileXP: progress.profileXP,
            profileLevel: progress.level,
            profileLeveledUp: progress.level > previousProfileLevel,
            profileLevelsGained: progress.level - previousProfileLevel,
          },
        });
      }

      const caseParts = updates.map(() => 'WHEN ? THEN ?').join(' ');
      const caseParams = (key) => updates.flatMap((update) => [update.userId, update[key]]);
      await db.run(
        `
          UPDATE user_stats
          SET voice_xp = CASE user_id ${caseParts} ELSE voice_xp END,
              voice_seconds = voice_seconds + CASE user_id ${caseParts} ELSE 0 END,
              text_level = CASE user_id ${caseParts} ELSE text_level END,
              voice_level = CASE user_id ${caseParts} ELSE voice_level END,
              profile_xp = CASE user_id ${caseParts} ELSE profile_xp END,
              profile_level = CASE user_id ${caseParts} ELSE profile_level END,
              credit_last_text_snapshot = CASE user_id ${caseParts} ELSE credit_last_text_snapshot END,
              credit_last_voice_snapshot = CASE user_id ${caseParts} ELSE credit_last_voice_snapshot END
          WHERE guild_id = ?
            AND user_id IN (${idPlaceholders})
        `,
        ...caseParams('voiceXP'),
        ...caseParams('voiceSeconds'),
        ...caseParams('textLevel'),
        ...caseParams('voiceLevel'),
        ...caseParams('profileXP'),
        ...caseParams('profileLevel'),
        ...caseParams('creditLastTextSnapshot'),
        ...caseParams('creditLastVoiceSnapshot'),
        guildId,
        ...userIds,
      );

      for (const update of updates) {
        results.set(update.userId, update.result);
      }
    }
  });

  return results;
}

async function getMostActiveTextChannel(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const row = await db.get(
    `
      SELECT channel_id as channelId,
             message_count as messageCount
      FROM user_channel_stats
      WHERE guild_id = ? AND user_id = ?
      ORDER BY message_count DESC
      LIMIT 1
    `,
    guildId,
    userId,
  );

  return row ?? null;
}

async function setUserLevel(guildId, userId, level, type) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const columnLevel = type === XP_TYPES.TEXT ? 'text_level' : 'voice_level';

  await db.run(
    `
      UPDATE user_stats
      SET ${columnLevel} = ?
      WHERE guild_id = ? AND user_id = ?
    `,
    level,
    guildId,
    userId,
  );
}

async function getTopUsers(guildId, type, limit = 10, offset = 0) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const db = await initDatabase();
  const columnXp = type === XP_TYPES.TEXT ? 'text_xp' : 'voice_xp';
  const columnLevel = type === XP_TYPES.TEXT ? 'text_level' : 'voice_level';
  const extraColumns = type === XP_TYPES.TEXT
    ? 'total_messages AS totalMessages'
    : 'voice_seconds AS voiceSeconds';

  return db.all(
    `
      SELECT user_id as userId,
             ${columnXp} as xp,
             ${columnLevel} as level,
             ${extraColumns}
      FROM user_stats
      WHERE guild_id = ?
      ORDER BY ${columnXp} DESC
      LIMIT ?
      OFFSET ?
    `,
    guildId,
    limit,
    offset,
  );
}

async function getProfileTopUsers(guildId, limit = 10, offset = 0) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT user_id as userId,
             profile_xp as profileXP,
             profile_level as profileLevel,
             text_xp as textXP,
             voice_xp as voiceXP,
             total_messages as totalMessages,
             voice_seconds as voiceSeconds,
             equipped_avatar_frame_id as equippedAvatarFrameId,
             equipped_avatar_glow_id as equippedAvatarGlowId
      FROM user_stats
      WHERE guild_id = ?
      ORDER BY profile_level DESC, profile_xp DESC, user_id ASC
      LIMIT ?
      OFFSET ?
    `,
    guildId,
    limit,
    offset,
  );
}

async function getAllProfileProgress(guildId) {
  const db = await initDatabase();
  return db.all(
    `
      SELECT user_id as userId,
             profile_xp as profileXP,
             profile_level as profileLevel
      FROM user_stats
      WHERE guild_id = ?
        AND (
          COALESCE(profile_xp, 0) > 0
          OR COALESCE(profile_level, 0) > 0
        )
      ORDER BY profile_level DESC, profile_xp DESC, user_id ASC
    `,
    guildId,
  );
}

// Csak olvas: a getUserStats-szel ellentétben nem hoz létre üres sort (pl. egy most belépő tagnak).
async function getProfileLevel(guildId, userId) {
  const db = await initDatabase();
  const row = await db.get(
    'SELECT profile_level as profileLevel FROM user_stats WHERE guild_id = ? AND user_id = ?',
    guildId,
    userId,
  );
  return Math.max(0, Number(row?.profileLevel ?? 0) || 0);
}

async function getUserRankPosition(guildId, userId, type) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const columnXp = type === XP_TYPES.TEXT ? 'text_xp' : 'voice_xp';
  const current = await db.get(
    `
      SELECT ${columnXp} as xp
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const currentXp = current?.xp ?? 0;

  const row = await db.get(
    `
      SELECT COUNT(*) + 1 AS rank_position
      FROM user_stats
      WHERE guild_id = ?
        AND ${columnXp} > ?
    `,
    guildId,
    currentXp,
  );

  return row?.rank_position ?? 1;
}

async function getCombinedRankPosition(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const current = await db.get(
    `
      SELECT COALESCE(profile_level, 0) as level,
             COALESCE(profile_xp, 0) as xp
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const currentLevel = current?.level ?? 0;
  const currentXp = current?.xp ?? 0;

  // Ugyanaz a sorrend, mint a toplistán: előbb a profilszint, egyenlőségnél az összes XP.
  const row = await db.get(
    `
      SELECT COUNT(*) + 1 AS rank_position
      FROM user_stats
      WHERE guild_id = ?
        AND (
          COALESCE(profile_level, 0) > ?
          OR (COALESCE(profile_level, 0) = ? AND COALESCE(profile_xp, 0) > ?)
        )
    `,
    guildId,
    currentLevel,
    currentLevel,
    currentXp,
  );

  return row?.rank_position ?? 1;
}

async function getProfileRankPosition(guildId, userId) {
  return getCombinedRankPosition(guildId, userId);
}

async function recalculateProfileProgress(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const row = await db.get(
    `
      SELECT text_xp as textXP,
             voice_xp as voiceXP
      FROM user_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  const progress = computeProfileProgress(row?.textXP ?? 0, row?.voiceXP ?? 0);
  const profileLevel = progress.level;
  await db.run(
    `
      UPDATE user_stats
      SET text_level = ?,
          voice_level = ?,
          profile_xp = ?,
          profile_level = ?,
          profile_level_notified = CASE
            WHEN COALESCE(profile_level_notified, 0) > ? THEN ?
            ELSE COALESCE(profile_level_notified, 0)
          END
      WHERE guild_id = ? AND user_id = ?
    `,
    progress.text.level,
    progress.voice.level,
    progress.profileXP,
    profileLevel,
    profileLevel,
    profileLevel,
    guildId,
    userId,
  );
}

async function claimProfileLevelNotification(guildId, userId, profileLevel) {
  const safeProfileLevel = Number.isFinite(profileLevel) ? Math.max(0, Math.floor(profileLevel)) : 0;
  if (safeProfileLevel <= 0) {
    return false;
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const result = await db.run(
    `
      UPDATE user_stats
      SET profile_level_notified = ?
      WHERE guild_id = ? AND user_id = ?
        AND COALESCE(profile_level, 0) = ?
        AND COALESCE(profile_level_notified, 0) < ?
    `,
    safeProfileLevel,
    guildId,
    userId,
    safeProfileLevel,
    safeProfileLevel,
  );

  return (result?.changes ?? 0) > 0;
}

async function resetExperience(guildId, userId, type) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  const columnXp = type === XP_TYPES.TEXT ? 'text_xp' : 'voice_xp';
  const columnLevel = type === XP_TYPES.TEXT ? 'text_level' : 'voice_level';
  const extraColumns = [];

  if (type === XP_TYPES.TEXT) {
    extraColumns.push('total_messages = 0');
  } else {
    extraColumns.push('voice_seconds = 0');
  }

  const setFragments = [
    `${columnXp} = 0`,
    `${columnLevel} = 0`,
    type === XP_TYPES.TEXT ? 'credit_last_text_snapshot = 0' : 'credit_last_voice_snapshot = 0',
    ...extraColumns,
  ];

  await db.run(
    `
      UPDATE user_stats
      SET ${setFragments.join(',\n          ')}
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  if (type === XP_TYPES.TEXT) {
    await db.run(
      `
        DELETE FROM user_channel_stats
        WHERE guild_id = ? AND user_id = ?
      `,
      guildId,
      userId,
    );
  }

  await recalculateProfileProgress(guildId, userId);
  return { xpColumn: columnXp };
}

// Admin-korrekció: XP elvétele (legfeljebb a meglévőig). A kreditelosztó pillanatképe ugyanennyivel csökken,
// így az utolsó kiosztás óta szerzett aktivitás megmarad, és a következő kiosztás sem akad el.
async function removeExperience(guildId, userId, amount, type) {
  if (!Object.values(XP_TYPES).includes(type)) {
    throw new Error(`Unsupported XP type: ${type}`);
  }

  const safeAmount = Math.max(0, Math.floor(Number(amount ?? 0)));
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);
  const columnXp = type === XP_TYPES.TEXT ? 'text_xp' : 'voice_xp';
  const columnSnapshot = type === XP_TYPES.TEXT ? 'credit_last_text_snapshot' : 'credit_last_voice_snapshot';

  await db.run(
    `
      UPDATE user_stats
      SET ${columnXp} = CASE WHEN ${columnXp} > ? THEN ${columnXp} - ? ELSE 0 END,
          ${columnSnapshot} = CASE WHEN COALESCE(${columnSnapshot}, 0) > ? THEN ${columnSnapshot} - ? ELSE 0 END
      WHERE guild_id = ? AND user_id = ?
    `,
    safeAmount,
    safeAmount,
    safeAmount,
    safeAmount,
    guildId,
    userId,
  );

  await recalculateProfileProgress(guildId, userId);
  return getUserStats(guildId, userId);
}

async function resetUserProgress(guildId, userId) {
  const db = await initDatabase();
  await ensureUserRow(db, guildId, userId);

  await db.run(
    `
      UPDATE user_stats
      SET text_xp = 0,
          voice_xp = 0,
          profile_xp = 0,
          text_level = 0,
          voice_level = 0,
          profile_level = 0,
          profile_level_notified = 0,
          total_messages = 0,
          voice_seconds = 0,
          last_message_at = NULL,
          credit_last_text_snapshot = 0,
          credit_last_voice_snapshot = 0
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  await db.run(
    `
      DELETE FROM user_channel_stats
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );

  return getUserStats(guildId, userId);
}

async function resetAllExperience(guildId) {
  const db = await initDatabase();

  const userStatsResult = await db.run(
    `
      UPDATE user_stats
      SET text_xp = 0,
          voice_xp = 0,
          profile_xp = 0,
          text_level = 0,
          voice_level = 0,
          profile_level = 0,
          profile_level_notified = 0,
          total_messages = 0,
          voice_seconds = 0,
          last_message_at = NULL,
          credit_last_text_snapshot = 0,
          credit_last_voice_snapshot = 0,
          credit_last_payout_at = NULL
      WHERE guild_id = ?
    `,
    guildId,
  );

  const channelStatsResult = await db.run(
    `
      DELETE FROM user_channel_stats
      WHERE guild_id = ?
    `,
    guildId,
  );

  return {
    usersReset: userStatsResult?.changes ?? 0,
    channelStatsCleared: channelStatsResult?.changes ?? 0,
  };
}

async function resetAllProgress(guildId) {
  const db = await initDatabase();
  const now = Date.now();
  const userStatsResult = await db.run(
    `
      UPDATE user_stats
      SET text_xp = 0,
          voice_xp = 0,
          profile_xp = 0,
          text_level = 0,
          voice_level = 0,
          profile_level = 0,
          profile_level_notified = 0,
          total_messages = 0,
          voice_seconds = 0,
          last_message_at = NULL,
          credit_balance = 0,
          credit_lifetime_earned = 0,
          credit_last_text_snapshot = 0,
          credit_last_voice_snapshot = 0,
          credit_last_payout_at = NULL
      WHERE guild_id = ?
    `,
    guildId,
  );

  const channelStatsResult = await db.run(
    `
      DELETE FROM user_channel_stats
      WHERE guild_id = ?
    `,
    guildId,
  );

  const inventoryResult = await db.run(
    `
      DELETE FROM user_inventory
      WHERE guild_id = ?
    `,
    guildId,
  );

  const casinoBetsResult = await db.run(
    `
      DELETE FROM casino_bets
      WHERE guild_id = ?
    `,
    guildId,
  );

  const robberyStateResult = await db.run(
    `
      DELETE FROM credit_robbery_state
      WHERE guild_id = ?
    `,
    guildId,
  );

  const payoutRunsResult = await db.run(
    `
      DELETE FROM credit_payout_runs
      WHERE guild_id = ?
    `,
    guildId,
  );

  await setJsonState(GLOBAL_PROGRESS_RESET_STATE_KEY, {
    guildId,
    resetAt: now,
    resetAtIso: new Date(now).toISOString(),
    version: 1,
  });

  return {
    resetAt: now,
    usersReset: userStatsResult?.changes ?? 0,
    channelStatsCleared: channelStatsResult?.changes ?? 0,
    inventoryCleared: inventoryResult?.changes ?? 0,
    casinoBetsCleared: casinoBetsResult?.changes ?? 0,
    robberyStateCleared: robberyStateResult?.changes ?? 0,
    payoutRunsCleared: payoutRunsResult?.changes ?? 0,
  };
}

async function getGlobalProgressResetState() {
  return getJsonState(GLOBAL_PROGRESS_RESET_STATE_KEY);
}

async function sanitizeVoiceProgressSinceGlobalReset(guildId) {
  const resetState = await getGlobalProgressResetState();
  if (!resetState || resetState.guildId !== guildId || !Number.isFinite(resetState.resetAt)) {
    return { checked: false, reason: 'missing_reset_state', sanitizedUsers: [] };
  }

  const elapsedMs = Date.now() - resetState.resetAt;
  if (elapsedMs <= 0) {
    return { checked: false, reason: 'reset_in_future', sanitizedUsers: [] };
  }

  if (elapsedMs > GLOBAL_RESET_SANITY_WINDOW_MS) {
    return { checked: false, reason: 'outside_sanity_window', sanitizedUsers: [] };
  }

  const maxVoiceSeconds = Math.floor(elapsedMs / 1000) + GLOBAL_RESET_SANITY_GRACE_SECONDS;
  const maxAwardableVoiceXp = Math.ceil((maxVoiceSeconds / 60) * VOICE_XP_PER_MINUTE * VOICE_AWARD_MAX_MULTIPLIER) + 50;

  const db = await initDatabase();
  const candidates = await db.all(
    `
      SELECT user_id AS userId,
             text_xp AS textXP,
             voice_xp AS voiceXP,
             profile_xp AS profileXP,
             profile_level AS profileLevel,
             voice_seconds AS voiceSeconds
      FROM user_stats
      WHERE guild_id = ?
        AND (
          COALESCE(voice_seconds, 0) > ?
          OR COALESCE(voice_xp, 0) > ?
        )
    `,
    guildId,
    maxVoiceSeconds,
    maxAwardableVoiceXp,
  );

  if (!Array.isArray(candidates) || candidates.length === 0) {
    return {
      checked: true,
      reason: 'ok',
      elapsedMs,
      maxVoiceSeconds,
      maxAwardableVoiceXp,
      sanitizedUsers: [],
    };
  }

  const sanitizedUsers = [];
  await withTransaction('Voice progress sanitize', async () => {
    for (const row of candidates) {
      const nextProgress = computeProfileProgress(row.textXP ?? 0, 0);
      const nextProfileXp = nextProgress.profileXP;
      const nextProfileLevel = nextProgress.level;
      await db.run(
        `
          UPDATE user_stats
          SET voice_xp = 0,
              voice_level = 0,
              voice_seconds = 0,
              profile_xp = ?,
              profile_level = ?,
              profile_level_notified = ?,
              credit_last_voice_snapshot = 0
          WHERE guild_id = ? AND user_id = ?
        `,
        nextProfileXp,
        nextProfileLevel,
        nextProfileLevel,
        guildId,
        row.userId,
      );

      sanitizedUsers.push({
        userId: row.userId,
        previousVoiceXP: row.voiceXP ?? 0,
        previousVoiceSeconds: row.voiceSeconds ?? 0,
        previousProfileXP: row.profileXP ?? 0,
        previousProfileLevel: row.profileLevel ?? 0,
        nextProfileXp,
        nextProfileLevel,
      });
    }
  });

  return {
    checked: true,
    reason: 'sanitized',
    elapsedMs,
    maxVoiceSeconds,
    maxAwardableVoiceXp,
    sanitizedUsers,
  };
}

module.exports = {
  XP_TYPES,
  addExperience,
  applyVoiceExperienceBatch,
  getAllProfileProgress,
  getProfileLevel,
  computeLevelFromXP,
  getProfileTopUsers,
  getProfileRankPosition,
  getTopUsers,
  getUserRankPosition,
  getCombinedRankPosition,
  getUserStats,
  claimProfileLevelNotification,
  getMostActiveTextChannel,
  removeExperience,
  resetExperience,
  resetUserProgress,
  recordMessageActivity,
  recordVoiceActivity,
  setUserLevel,
  tryClaimTextXpCooldown,
  resetAllExperience,
  resetAllProgress,
  getGlobalProgressResetState,
  sanitizeVoiceProgressSinceGlobalReset,
};
