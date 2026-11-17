const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  AttachmentBuilder,
  MessageFlags,
} = require('discord.js');
const { initDatabase, withTransaction } = require('../database');
const { getCreditBalance } = require('../services/economy');
const { getActiveEffect, EFFECT_TYPES } = require('../services/activeEffects');
const { withTimeout } = require('../services/asyncUtils');
const { renderRobberyCard } = require('../services/robberyCard');

const ROB_KIT_PENALTY_MULTIPLIER = Number.parseFloat(process.env.ROB_KIT_PENALTY_MULTIPLIER ?? '0.5');

const ROB_COOLDOWN_MS = Number.parseInt(process.env.ROB_COOLDOWN_MS ?? '1800000', 10); // 30 perc
const ROB_PROTECT_MS = Number.parseInt(process.env.ROB_PROTECT_MS ?? '3600000', 10); // 60 perc
const ROB_MIN_AMOUNT = Number.parseInt(process.env.ROB_MIN_AMOUNT ?? '100', 10);
const ROB_MAX_AMOUNT = Number.parseInt(process.env.ROB_MAX_AMOUNT ?? '15000', 10);
const ROB_MAX_PERCENT = Number.parseFloat(process.env.ROB_MAX_PERCENT ?? '0.1');
const ROB_FAIL_PENALTY_RATE = Number.parseFloat(process.env.ROB_FAIL_PENALTY_RATE ?? '0.5');
const ROB_COMMAND_TIMEOUT_MS = 90000;
const ROB_STARTUP_TIMEOUT_MS = Number.parseInt(process.env.ROB_STARTUP_TIMEOUT_MS ?? '20000', 10);
const ROB_SETTLEMENT_TIMEOUT_MS = Number.parseInt(process.env.ROB_SETTLEMENT_TIMEOUT_MS ?? '15000', 10);
const ROB_MESSAGE_TIMEOUT_MS = Number.parseInt(process.env.ROB_MESSAGE_TIMEOUT_MS ?? '10000', 10);

const ROB_PREVIEW_COLOR = 0x2563eb;
const ROB_ACTIVE_COLOR = 0xf59e0b;
const ROB_SUCCESS_COLOR = 0x16a34a;
const ROB_FAIL_COLOR = 0xdc2626;
const ROB_ERROR_COLOR = 0x7f1d1d;
const ROB_BUTTON_SET = Object.freeze([
  { key: 'blue', emoji: '🟦', label: 'Kék', style: ButtonStyle.Primary },
  { key: 'green', emoji: '🟩', label: 'Zöld', style: ButtonStyle.Success },
  { key: 'red', emoji: '🟥', label: 'Piros', style: ButtonStyle.Danger },
  { key: 'yellow', emoji: '🟨', label: 'Sárga', style: ButtonStyle.Secondary },
]);
const ROB_BUTTON_LOOKUP = new Map(ROB_BUTTON_SET.map((button) => [button.key, button]));
const activeRobberyParticipants = new Map();

function clampRate(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function clampPositive(value, fallback) {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('hu-HU');
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours} ó ${minutes} p`;
  }
  if (minutes > 0) {
    return `${minutes} p ${seconds} mp`;
  }
  return `${seconds} mp`;
}

function getParticipantKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function reserveRobberySession(guildId, attackerId, targetId, sessionId) {
  const attackerKey = getParticipantKey(guildId, attackerId);
  const targetKey = getParticipantKey(guildId, targetId);

  if (activeRobberyParticipants.has(attackerKey)) {
    return {
      ok: false,
      message: 'Már folyamatban van egy rablási köröd. Fejezd be azt előbb.',
    };
  }

  if (activeRobberyParticipants.has(targetKey)) {
    return {
      ok: false,
      message: 'Ez a célpont már benne van egy másik rablási körben. Próbáld újra kicsit később.',
    };
  }

  activeRobberyParticipants.set(attackerKey, sessionId);
  activeRobberyParticipants.set(targetKey, sessionId);
  return {
    ok: true,
    attackerKey,
    targetKey,
  };
}

function releaseRobberySession(reservation, sessionId) {
  if (!reservation?.attackerKey || !reservation?.targetKey) {
    return;
  }

  if (activeRobberyParticipants.get(reservation.attackerKey) === sessionId) {
    activeRobberyParticipants.delete(reservation.attackerKey);
  }
  if (activeRobberyParticipants.get(reservation.targetKey) === sessionId) {
    activeRobberyParticipants.delete(reservation.targetKey);
  }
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

async function ensureRobberyRow(db, guildId, userId) {
  await db.run(
    `
      INSERT INTO credit_robbery_state (guild_id, user_id, last_rob_at, last_robbed_at)
      VALUES (?, ?, NULL, NULL)
      ON CONFLICT(guild_id, user_id) DO NOTHING
    `,
    guildId,
    userId,
  );
}

async function getRobberyState(db, guildId, userId) {
  return db.get(
    `
      SELECT last_rob_at as lastRobAt, last_robbed_at as lastRobbedAt
      FROM credit_robbery_state
      WHERE guild_id = ? AND user_id = ?
    `,
    guildId,
    userId,
  );
}

async function setLastRobAt(db, guildId, userId, timestamp) {
  await db.run(
    `
      INSERT INTO credit_robbery_state (guild_id, user_id, last_rob_at, last_robbed_at)
      VALUES (?, ?, ?, NULL)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET last_rob_at = excluded.last_rob_at
    `,
    guildId,
    userId,
    timestamp,
  );
}

async function setLastRobbedAt(db, guildId, userId, timestamp) {
  await db.run(
    `
      INSERT INTO credit_robbery_state (guild_id, user_id, last_rob_at, last_robbed_at)
      VALUES (?, ?, NULL, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET last_robbed_at = excluded.last_robbed_at
    `,
    guildId,
    userId,
    timestamp,
  );
}

function pickRobberyButton() {
  return ROB_BUTTON_SET[Math.floor(Math.random() * ROB_BUTTON_SET.length)];
}

function buildRobberySequence(stepCount) {
  return Array.from({ length: stepCount }, () => pickRobberyButton().key);
}

function renderSequence(sequence) {
  return sequence
    .map((key) => ROB_BUTTON_LOOKUP.get(key)?.emoji ?? '❔')
    .join(' ');
}

// --- Képes kártya (2026-11-17) -----------------------------------------------------------------------
// A rablás minden szakasza képes kártya (services/robberyCard.js); a gyors bevitel közben a kép nem változik, csak a
// szöveges sor (haladás). A kép alt-szövege a teljes állapotot leírja (képernyőolvasó, próbák). Ha a kép nem
// rajzolható, a régi szöveges kártyák mennek ki.
const ROB_PHASE_TITLES = {
  preview: 'Rablás • Széf feltörése',
  input: 'Rablás • Add meg a széfkódot',
  success: '✅ Sikeres rablás',
  fail: '🚓 Lebuktál',
};

function robberyAlt(view) {
  const parts = [
    ROB_PHASE_TITLES[view.phase],
    `Rabló: ${view.robber}`,
    `Célpont: ${view.target}`,
    `Zsákmány: ${formatNumber(view.amount)}`,
    `Büntetés: ${formatNumber(view.penalty)}`,
    `Lépések: ${view.sequence.length}`,
  ];
  if (view.phase !== 'input') parts.push(`Széfkód: ${renderSequence(view.sequence)}`);
  if (view.phase === 'success' || view.phase === 'fail') {
    parts.push(`Haladás: ${view.progress} / ${view.sequence.length}`);
    parts.push(`Új egyenleged: ${view.balanceAfter == null ? '–' : formatNumber(view.balanceAfter)}`);
  }
  return parts.join(' | ');
}

// Képes csomag (új üzenethez: replace = false; szerkesztéshez a régi képet lecseréli). Hibánál null.
async function robberyImagePayload(view, { replace = true } = {}) {
  try {
    const image = await renderRobberyCard(view);
    const payload = {
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `rablas-${view.phase}.png`, description: robberyAlt(view).slice(0, 1000) })],
      allowedMentions: { parse: [] },
    };
    if (replace) payload.attachments = [];
    return payload;
  } catch (error) {
    console.error(`Rablás: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    return null;
  }
}

function progressLine(progress, stepCount) {
  return `${'✅'.repeat(progress)}${'⬛'.repeat(Math.max(0, stepCount - progress))} **${progress} / ${stepCount}**`;
}

function plainReason(text) {
  return String(text ?? '').replace(/\*\*/g, '');
}

function resolveRobberyStepCount(amount, maxSteal) {
  const ratio = maxSteal > 0 ? amount / maxSteal : 0;
  if (amount >= 10000 || ratio >= 0.8) {
    return 5;
  }
  if (amount >= 4000 || ratio >= 0.45) {
    return 4;
  }
  return 3;
}

function resolvePreviewDurationMs(stepCount) {
  return 2200 + (stepCount * 350);
}

function resolveInputDurationMs(stepCount) {
  return 9000 + (stepCount * 2000);
}

function buildRobberyButtons(sessionId, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      ROB_BUTTON_SET.map((button) => new ButtonBuilder()
        .setCustomId(`rob:${sessionId}:${button.key}`)
        .setLabel(button.label)
        .setStyle(button.style)
        .setDisabled(disabled)),
    ),
  ];
}

function buildPreviewEmbed({ user, target, amount, penalty, sequence, previewDurationMs, stepCount }) {
  return new EmbedBuilder()
    .setTitle('Rablás • Széf feltörése')
    .setColor(ROB_PREVIEW_COLOR)
    .setDescription([
      `${user} elindította a rablást ${target} ellen.`,
      `${target} széfje lezárva. Memorizáld a kombinációt, mert hamar eltűnik.`,
      '',
      'Ha hibázol vagy kifutsz az időből, lebuksz.',
    ].join('\n'))
    .addFields(
      { name: 'Zsákmány', value: `**${formatNumber(amount)} kredit**`, inline: true },
      { name: 'Büntetés', value: `**${formatNumber(penalty)} kredit**`, inline: true },
      { name: 'Lépések', value: `**${stepCount}**`, inline: true },
      { name: 'Széfkód', value: renderSequence(sequence), inline: false },
      { name: 'Előkészítési idő', value: `**${formatDuration(previewDurationMs)}**`, inline: true },
    );
}

function buildInputEmbed({ user, target, amount, penalty, stepCount, progress, inputDurationMs }) {
  return new EmbedBuilder()
    .setTitle('Rablás • Add meg a széfkódot')
    .setColor(ROB_ACTIVE_COLOR)
    .setDescription([
      `Rabló: ${user}`,
      `A kód eltűnt. Nyomd vissza a kombinációt sorrendben, és ne hibázz.`,
      '',
      `Célpont: ${target}`,
    ].join('\n'))
    .addFields(
      { name: 'Zsákmány', value: `**${formatNumber(amount)} kredit**`, inline: true },
      { name: 'Büntetés', value: `**${formatNumber(penalty)} kredit**`, inline: true },
      { name: 'Haladás', value: `**${progress} / ${stepCount}**`, inline: true },
      { name: 'Időkeret', value: `**${formatDuration(inputDurationMs)}**`, inline: true },
      { name: 'Szabály', value: 'Az első rossz gomb azonnali lebukás.', inline: false },
    );
}

function buildSuccessEmbed({ user, target, amount, balanceAfter, sequence, stepCount }) {
  return new EmbedBuilder()
    .setTitle('✅ Sikeres rablás')
    .setColor(ROB_SUCCESS_COLOR)
    .setDescription(`${user} feltörte ${target} széfét, és megszerzett **${formatNumber(amount)}** kreditet.`)
    .addFields(
      { name: 'Széfkód', value: renderSequence(sequence), inline: false },
      { name: 'Teljesítve', value: `**${stepCount} / ${stepCount}**`, inline: true },
      { name: 'Új egyenleged', value: `**${formatNumber(balanceAfter)}** kredit`, inline: true },
    );
}

function buildFailureEmbed({
  user,
  target,
  penalty,
  balanceAfter,
  sequence,
  progress,
  stepCount,
  reasonText,
}) {
  return new EmbedBuilder()
    .setTitle('🚓 Lebuktál')
    .setColor(ROB_FAIL_COLOR)
    .setDescription([
      `${user} lebukott ${target} kifosztása közben.`,
      reasonText,
      `${target} kárpótlásként **${formatNumber(penalty)}** kreditet kapott.`,
    ].join('\n'))
    .addFields(
      { name: 'Széfkód', value: renderSequence(sequence), inline: false },
      { name: 'Haladás', value: `**${progress} / ${stepCount}**`, inline: true },
      { name: 'Új egyenleged', value: `**${formatNumber(balanceAfter)}** kredit`, inline: true },
    );
}

function buildErrorEmbed({
  target,
  amount,
  penalty,
  message,
}) {
  return new EmbedBuilder()
    .setTitle('Rablás megszakadt')
    .setColor(ROB_ERROR_COLOR)
    .setDescription(message)
    .addFields(
      { name: 'Célpont', value: `${target}`, inline: true },
      { name: 'Tervezett zsákmány', value: `**${formatNumber(amount)} kredit**`, inline: true },
      { name: 'Tervezett büntetés', value: `**${formatNumber(penalty)} kredit**`, inline: true },
    );
}

function createReplyPayloadWithoutFlags(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }

  const nextPayload = { ...payload };
  delete nextPayload.flags;
  delete nextPayload.ephemeral;
  return nextPayload;
}

async function updatePrivateReply(interaction, payload) {
  const privatePayload = {
    ...payload,
    flags: MessageFlags.Ephemeral,
  };

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(createReplyPayloadWithoutFlags(privatePayload))
      .catch(() => interaction.followUp(privatePayload).catch(() => {}));
    return;
  }

  await interaction.reply(privatePayload).catch(() => {});
}

async function editMessageWithTimeout(message, payload, label) {
  return withTimeout(
    () => message.edit(payload),
    ROB_MESSAGE_TIMEOUT_MS,
    label,
  );
}

async function deleteMessageWithTimeout(message, label) {
  return withTimeout(
    () => message.delete(),
    ROB_MESSAGE_TIMEOUT_MS,
    label,
  );
}

async function sendChannelMessageWithTimeout(channel, payload, label) {
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
    throw new Error('Nem sikerült létrehozni a publikus rablási üzenetet ebben a csatornában.');
  }

  return withTimeout(
    () => channel.send(payload),
    ROB_MESSAGE_TIMEOUT_MS,
    label,
  );
}

async function resolveRobberyOutcome({
  guildId,
  attackerId,
  targetId,
  amount,
  penalty,
  success,
}) {
  const db = await initDatabase();
  const resolvedAt = Date.now();

  await withTransaction('resolveRobberyOutcome', async () => {
    await ensureUserRow(db, guildId, attackerId);
    await ensureUserRow(db, guildId, targetId);
    await ensureRobberyRow(db, guildId, attackerId);
    await ensureRobberyRow(db, guildId, targetId);

    if (success) {
      const debit = await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance - ?
          WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
        `,
        amount,
        guildId,
        targetId,
        amount,
      );
      if (!debit?.changes) {
        throw new Error('A célpont egyenlege közben megváltozott, ezért a rablást most nem lehetett lezárni.');
      }

      await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance + ?
          WHERE guild_id = ? AND user_id = ?
        `,
        amount,
        guildId,
        attackerId,
      );
    } else {
      const debit = await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance - ?
          WHERE guild_id = ? AND user_id = ? AND credit_balance >= ?
        `,
        penalty,
        guildId,
        attackerId,
        penalty,
      );
      if (!debit?.changes) {
        throw new Error('Közben már nincs elég kredited a rablási büntetés levonásához.');
      }

      await db.run(
        `
          UPDATE user_stats
          SET credit_balance = credit_balance + ?
          WHERE guild_id = ? AND user_id = ?
        `,
        penalty,
        guildId,
        targetId,
      );
    }

    await setLastRobAt(db, guildId, attackerId, resolvedAt);
    await setLastRobbedAt(db, guildId, targetId, resolvedAt);
  });

  const attackerBalance = await getCreditBalance(guildId, attackerId);
  return {
    attackerBalance,
    resolvedAt,
  };
}

module.exports = {
  timeoutMs: ROB_COMMAND_TIMEOUT_MS,
  preventConcurrentUsage: false,
  busyMessage: 'A rablásod még fut. Várd meg, amíg befejeződik.',
  data: new SlashCommandBuilder()
    .setName('rablas')
    .setNameLocalization('hu', 'rablás')
    .setDescription('Kreditrablás egy rövid széfnyitó minijátékkal.')
    .addUserOption((option) => option
      .setName('cel')
      .setNameLocalization('hu', 'cél')
      .setDescription('Kit szeretnél kirabolni?')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('osszeg')
      .setNameLocalization('hu', 'összeg')
      .setDescription('Megcélzott összeg (opcionális).')
      .setRequired(false)
      .setMinValue(1)),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const target = interaction.options.getUser('cel', true);
    const amountInput = interaction.options.getInteger('osszeg');

    if (target.bot) {
      await interaction.reply({
        content: 'Botot nem tudsz kirabolni.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (target.id === interaction.user.id) {
      await interaction.reply({
        content: 'Saját magadat nem rabolhatod ki.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const reservation = reserveRobberySession(
      interaction.guildId,
      interaction.user.id,
      target.id,
      interaction.id,
    );
    if (!reservation.ok) {
      await interaction.editReply({ content: reservation.message });
      return;
    }

    let db = null;
    let previewTimer = null;
    let collector = null;
    let message = null;
    let resolved = false;
    // A kimenetel (hiba vagy kész kód) már eldőlt, csak a lezárás fut még: a további gombnyomások
    // és a lejárat ezt már nem írhatják felül.
    let decided = false;
    let robberyAmount = amountInput ?? 0;
    let robberyPenalty = 0;

    const cleanup = () => {
      if (previewTimer) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
      if (collector) {
        collector.stop('cleanup');
        collector = null;
      }
      releaseRobberySession(reservation, interaction.id);
    };

    try {
      await withTimeout(async () => {
        db = await initDatabase();
      const cooldownMs = Math.max(0, clampPositive(ROB_COOLDOWN_MS, 1800000));
      const protectMs = Math.max(0, clampPositive(ROB_PROTECT_MS, 3600000));
      const minAmount = Math.max(1, clampPositive(ROB_MIN_AMOUNT, 100));
      const maxAmount = Math.max(minAmount, clampPositive(ROB_MAX_AMOUNT, 15000));
      const maxPercent = clampRate(ROB_MAX_PERCENT, 0.1);
      const penaltyRate = clampRate(ROB_FAIL_PENALTY_RATE, 0.5);

      await ensureUserRow(db, interaction.guildId, interaction.user.id);
      await ensureUserRow(db, interaction.guildId, target.id);
      await ensureRobberyRow(db, interaction.guildId, interaction.user.id);
      await ensureRobberyRow(db, interaction.guildId, target.id);

      const now = Date.now();
      const attackerState = await getRobberyState(db, interaction.guildId, interaction.user.id);
      const targetState = await getRobberyState(db, interaction.guildId, target.id);

      if (attackerState?.lastRobAt && cooldownMs > 0) {
        const remaining = attackerState.lastRobAt + cooldownMs - now;
        if (remaining > 0) {
          await interaction.editReply({
            content: `Most túl forró a helyzet. Várj még **${formatDuration(remaining)}** a következő rablásig.`,
          });
          cleanup();
          return;
        }
      }

      if (targetState?.lastRobbedAt && protectMs > 0) {
        const remaining = targetState.lastRobbedAt + protectMs - now;
        if (remaining > 0) {
          await interaction.editReply({
            content: `${target} most védett. Próbáld újra **${formatDuration(remaining)}** múlva.`,
          });
          cleanup();
          return;
        }
      }

      const targetShield = await getActiveEffect(interaction.guildId, target.id, EFFECT_TYPES.ROB_SHIELD);
      if (targetShield) {
        const remaining = targetShield.expiresAt - now;
        await interaction.editReply({
          content: `${target} egy Kevlár + Sisakkal védi magát. Próbáld újra **${formatDuration(Math.max(0, remaining))}** múlva.`,
        });
        cleanup();
        return;
      }

      const attackerKit = await getActiveEffect(interaction.guildId, interaction.user.id, EFFECT_TYPES.ROB_KIT);
      const effectiveMaxPercent = attackerKit ? maxPercent + attackerKit.magnitude : maxPercent;
      const effectivePenaltyRate = attackerKit ? penaltyRate * ROB_KIT_PENALTY_MULTIPLIER : penaltyRate;

      const targetBalance = await getCreditBalance(interaction.guildId, target.id);
      if (targetBalance < minAmount) {
        await interaction.editReply({
          content: `${target} egyenlege túl alacsony a rabláshoz.`,
        });
        cleanup();
        return;
      }

      const maxFromPercent = Math.floor(targetBalance * effectiveMaxPercent);
      const maxSteal = Math.min(maxAmount, maxFromPercent);
      if (maxSteal < minAmount) {
        await interaction.editReply({
          content: `${target} most túl kevés kredittel rendelkezik ehhez a rabláshoz.`,
        });
        cleanup();
        return;
      }

      const requestedAmount = amountInput ? Math.floor(amountInput) : null;
      if (requestedAmount && (requestedAmount < minAmount || requestedAmount > maxSteal)) {
        await interaction.editReply({
          content: `Érvénytelen összeg. Minimum **${formatNumber(minAmount)}**, maximum **${formatNumber(maxSteal)}** kredit rabolható.`,
        });
        cleanup();
        return;
      }

      const amount = requestedAmount
        ? requestedAmount
        : Math.floor(Math.random() * (maxSteal - minAmount + 1)) + minAmount;
      const penalty = Math.max(1, Math.floor(amount * effectivePenaltyRate));
      robberyAmount = amount;
      robberyPenalty = penalty;
      const attackerBalance = await getCreditBalance(interaction.guildId, interaction.user.id);
      if (attackerBalance < penalty) {
        await interaction.editReply({
          content: `Nincs elég egyenleged a rabláshoz szükséges kockázathoz. Kell legalább **${formatNumber(penalty)}** kredit.`,
        });
        cleanup();
        return;
      }

      const stepCount = resolveRobberyStepCount(amount, maxSteal);
      const previewDurationMs = resolvePreviewDurationMs(stepCount);
      const inputDurationMs = resolveInputDurationMs(stepCount);
      const sequence = buildRobberySequence(stepCount);
      let progress = 0;

      const robberName = interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username;
      const targetName = interaction.options.getMember?.('cel')?.displayName ?? target.globalName ?? target.username;
      const baseView = {
        robber: robberName, target: targetName, amount, penalty, sequence,
      };
      const previewImage = await robberyImagePayload(
        { ...baseView, phase: 'preview', seconds: Math.round(previewDurationMs / 1000) },
        { replace: false },
      );
      // A bevitel képe (lezárt billentyűk) a memorizálás alatt elkészül.
      const inputImageReady = previewImage
        ? robberyImagePayload({ ...baseView, phase: 'input', seconds: Math.round(inputDurationMs / 1000) })
        : Promise.resolve(null);
      const unix = (ms) => Math.floor(ms / 1000);
      const previewEnds = Date.now() + previewDurationMs;
      message = await sendChannelMessageWithTimeout(
        interaction.channel,
        previewImage
          ? {
            ...previewImage,
            content: `🔐 ${interaction.user} feltöri ${target} széfét! Jegyezd meg a kódot – <t:${unix(previewEnds)}:R> eltűnik.`,
            components: [],
          }
          : {
            embeds: [
              buildPreviewEmbed({
                user: interaction.user,
                target,
                amount,
                penalty,
                sequence,
                previewDurationMs,
                stepCount,
              }),
            ],
            components: [],
          },
        `Rablas public message (${interaction.user.id})`,
      );
      let inputEndsAt = previewEnds + inputDurationMs;
      const inputContent = () => `⌨️ ${interaction.user}, nyomd vissza a kódot! ${progressLine(progress, stepCount)} · lejár <t:${unix(inputEndsAt)}:R>`;

      await withTimeout(
        () => interaction.deleteReply().catch(() => {}),
        ROB_MESSAGE_TIMEOUT_MS,
        `Rablas private reply torles (${interaction.user.id})`,
      ).catch(() => {});

      collector = message.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: previewDurationMs + inputDurationMs + 3000,
        filter: (componentInteraction) => componentInteraction.customId.startsWith(`rob:${interaction.id}:`),
      });

      const finishSession = async ({ success, reasonText, progressValue }) => {
        if (resolved) {
          return;
        }
        resolved = true;

        try {
          const resolution = await withTimeout(
            () => resolveRobberyOutcome({
              guildId: interaction.guildId,
              attackerId: interaction.user.id,
              targetId: target.id,
              amount,
              penalty,
              success,
            }),
            ROB_SETTLEMENT_TIMEOUT_MS,
            `Rablas lezaras (${interaction.user.id})`,
          );

          const resultImage = await robberyImagePayload({
            ...baseView,
            phase: success ? 'success' : 'fail',
            progress: success ? stepCount : progressValue,
            failedStep: !success && reasonText && /Rossz gombot/.test(reasonText) ? progressValue : null,
            reason: plainReason(reasonText),
            balanceAfter: resolution.attackerBalance,
          });
          const resultContent = success
            ? `✅ ${interaction.user} feltörte ${target} széfét, és megszerzett **${formatNumber(amount)}** kreditet!`
            : `🚓 ${interaction.user} lebukott ${target} kifosztása közben. ${reasonText} ${target} kárpótlásként **${formatNumber(penalty)}** kreditet kapott.`;
          const embed = success
            ? buildSuccessEmbed({
              user: interaction.user,
              target,
              amount,
              balanceAfter: resolution.attackerBalance,
              sequence,
              stepCount,
            })
            : buildFailureEmbed({
              user: interaction.user,
              target,
              penalty,
              balanceAfter: resolution.attackerBalance,
              sequence,
              progress: progressValue,
              stepCount,
              reasonText,
            });

          await editMessageWithTimeout(
            message,
            resultImage
              ? { ...resultImage, content: resultContent, components: [] }
              : {
                content: '', embeds: [embed], files: [], attachments: [], components: [],
              },
            `Rablas eredmeny uzenet (${interaction.user.id})`,
          ).catch(() => {});
        } catch (error) {
          await deleteMessageWithTimeout(
            message,
            `Rablas hibauzenet torles (${interaction.user.id})`,
          ).catch(() => {});

          await updatePrivateReply(interaction, {
            embeds: [
              buildErrorEmbed({
                target,
                amount,
                penalty,
                message: error.message ?? 'Nem sikerült lezárni a rablást.',
              }),
            ],
            components: [],
          });
        } finally {
          cleanup();
        }
      };

      previewTimer = setTimeout(() => {
        if (resolved) {
          return;
        }

        inputEndsAt = Date.now() + inputDurationMs;
        void inputImageReady.then((inputImage) => editMessageWithTimeout(
          message,
          inputImage
            ? { ...inputImage, content: inputContent(), components: buildRobberyButtons(interaction.id) }
            : {
              content: '',
              embeds: [
                buildInputEmbed({
                  user: interaction.user,
                  target,
                  amount,
                  penalty,
                  stepCount,
                  progress,
                  inputDurationMs,
                }),
              ],
              files: [],
              attachments: [],
              components: buildRobberyButtons(interaction.id),
            },
          `Rablas input indul (${interaction.user.id})`,
        )).catch(async () => {
          if (!resolved) {
            resolved = true;
            cleanup();
          }
        });
      }, previewDurationMs);

      collector.on('collect', async (buttonInteraction) => {
        if (resolved) {
          await buttonInteraction.reply({
            content: 'Ez a rablási kör már lezárult.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        if (buttonInteraction.user.id !== interaction.user.id) {
          await buttonInteraction.reply({
            content: 'Ez nem a te rablási köröd.',
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
          return;
        }

        if (decided) {
          await buttonInteraction.deferUpdate().catch(() => {});
          return;
        }

        // A lépést még minden várakozás előtt elszámoljuk: egy gyorsan, jó sorrendben nyomott következő
        // gomb így már a frissített haladáshoz mérődik (különben rossz gombnak számítana).
        const [, , pressedKey] = buttonInteraction.customId.split(':');
        const step = progress;
        const correct = pressedKey === sequence[step];
        if (correct) {
          progress = step + 1;
        }
        if (!correct || progress >= stepCount) {
          decided = true;
        }

        await buttonInteraction.deferUpdate().catch(() => {});

        if (!correct) {
          await finishSession({
            success: false,
            progressValue: step,
            reasonText: `Rossz gombot nyomtál a(z) **${step + 1}.** lépésnél.`,
          });
          return;
        }

        if (progress >= stepCount) {
          await finishSession({
            success: true,
            progressValue: progress,
            reasonText: null,
          });
          return;
        }

        if (decided) {
          return;
        }

        // Képes módban csak a szöveges sor frissül (a kép marad): a gyors bevitel nem vár képrajzolásra.
        await editMessageWithTimeout(
          message,
          previewImage
            ? { content: inputContent(), components: buildRobberyButtons(interaction.id), allowedMentions: { parse: [] } }
            : {
              embeds: [
                buildInputEmbed({
                  user: interaction.user,
                  target,
                  amount,
                  penalty,
                  stepCount,
                  progress,
                  inputDurationMs,
                }),
              ],
              components: buildRobberyButtons(interaction.id),
            },
          `Rablas haladas (${interaction.user.id})`,
        ).catch(() => {});
      });

      collector.on('end', (_collected, reason) => {
        if (resolved || decided || reason === 'cleanup') {
          return;
        }

        void finishSession({
          success: false,
          progressValue: progress,
          reasonText: 'Kifutottál az időből, mielőtt befejezhetted volna a széfkódot.',
        });
      });
      }, ROB_STARTUP_TIMEOUT_MS, `Rablas inditas (${interaction.user.id})`);
    } catch (error) {
      cleanup();
      if (message) {
        await deleteMessageWithTimeout(
          message,
          `Rablas startup torles (${interaction.user.id})`,
        ).catch(() => {});
      }

      await updatePrivateReply(interaction, {
        embeds: [
          buildErrorEmbed({
            target,
            amount: robberyAmount,
            penalty: robberyPenalty,
            message: error.message ?? 'Nem sikerült elindítani a rablást.',
          }),
        ],
        components: [],
      });
    }
  },
};
