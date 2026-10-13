// Parancs-korlátozás és bemenet-ellenőrzés (az index.js-ből kiemelve, szó szerint): felhasználónkénti interakció-
// gyakoriság, parancsonkénti várakozási idő (felülírásokkal és söpréssel), parancs-időkorlát és lassúsági határ, az
// egyidejű futás kulcsa, valamint a szöveges opciók szűrése (hossz, magányos surrogate, rejtett karakter, emoji).
const { ApplicationCommandOptionType, PermissionFlagsBits } = require('discord.js');
const { memberHasAnyRole, ADMIN_ROLE_IDS } = require('./commandAccess');
const {
  SLOW_COMMAND_WARN_MS,
  COMMAND_EXECUTION_TIMEOUT_MS,
  INTERACTION_RATE_LIMIT_ENABLED,
  INTERACTION_RATE_LIMIT_WINDOW_MS,
  INTERACTION_RATE_LIMIT_MAX,
  COMMAND_RATE_LIMIT_ENABLED,
  COMMAND_RATE_LIMIT_DEFAULT_MS,
  COMMAND_RATE_LIMIT_OVERRIDES,
  COMMAND_RATE_LIMIT_SWEEP_MS,
  COMMAND_RATE_LIMIT_MAX_AGE_MS,
  COMMAND_INPUT_FILTER_ENABLED,
  COMMAND_INPUT_BLOCK_EMOJI,
  COMMAND_INPUT_BLOCK_ZERO_WIDTH,
  COMMAND_INPUT_MAX_LEN,
  COMMAND_INPUT_MAX_MARKS,
} = require('./botConfig');

const interactionRateBuckets = new Map(); // userId -> { count, windowStart }
const commandRateLimitState = new Map(); // key -> lastUsed
let commandRateLimitLastSweep = 0;

function shouldRateLimitInteraction(interaction) {
  if (!INTERACTION_RATE_LIMIT_ENABLED) {
    return false;
  }
  if (!interaction?.user?.id) {
    return false;
  }
  if (interaction.isAutocomplete?.()) {
    return false;
  }

  const isAdmin = Boolean(
    interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    || interaction?.member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || memberHasAnyRole(interaction?.member, ADMIN_ROLE_IDS),
  );
  if (isAdmin) {
    return false;
  }

  const windowMs = Number.isFinite(INTERACTION_RATE_LIMIT_WINDOW_MS)
    ? Math.max(1000, INTERACTION_RATE_LIMIT_WINDOW_MS)
    : 10000;
  const maxCount = Number.isFinite(INTERACTION_RATE_LIMIT_MAX)
    ? Math.max(1, INTERACTION_RATE_LIMIT_MAX)
    : 8;

  const now = Date.now();
  const bucket = interactionRateBuckets.get(interaction.user.id) ?? { count: 0, windowStart: now };
  if (now - bucket.windowStart > windowMs) {
    bucket.count = 0;
    bucket.windowStart = now;
  }
  bucket.count += 1;
  interactionRateBuckets.set(interaction.user.id, bucket);

  return bucket.count > maxCount;
}

function getCommandRateLimitMs(commandName, command) {
  const normalized = typeof commandName === 'string' ? commandName.trim().toLowerCase() : '';
  const overrideFromCommand = Number.isFinite(command?.rateLimitMs) ? command.rateLimitMs : null;
  if (overrideFromCommand !== null) {
    return Math.max(0, overrideFromCommand);
  }
  if (normalized && COMMAND_RATE_LIMIT_OVERRIDES.has(normalized)) {
    return Math.max(0, COMMAND_RATE_LIMIT_OVERRIDES.get(normalized));
  }
  return Number.isFinite(COMMAND_RATE_LIMIT_DEFAULT_MS)
    ? Math.max(0, COMMAND_RATE_LIMIT_DEFAULT_MS)
    : 0;
}

function sweepCommandRateLimits(now = Date.now()) {
  if (COMMAND_RATE_LIMIT_SWEEP_MS <= 0) {
    return;
  }
  if (now - commandRateLimitLastSweep < COMMAND_RATE_LIMIT_SWEEP_MS) {
    return;
  }
  commandRateLimitLastSweep = now;
  for (const [key, lastUsed] of commandRateLimitState.entries()) {
    if (now - lastUsed > COMMAND_RATE_LIMIT_MAX_AGE_MS) {
      commandRateLimitState.delete(key);
    }
  }
}

function getCommandRateLimitRemaining(interaction, commandName, command) {
  if (!COMMAND_RATE_LIMIT_ENABLED) {
    return 0;
  }
  if (!interaction?.user?.id) {
    return 0;
  }

  const isAdmin = Boolean(
    interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator)
    || interaction?.member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || memberHasAnyRole(interaction?.member, ADMIN_ROLE_IDS),
  );
  if (isAdmin) {
    return 0;
  }

  const cooldownMs = getCommandRateLimitMs(commandName, command);
  if (cooldownMs <= 0) {
    return 0;
  }

  const now = Date.now();
  sweepCommandRateLimits(now);
  const guildPart = interaction.guildId ?? 'dm';
  const normalizedCommand = typeof commandName === 'string' ? commandName.trim().toLowerCase() : 'unknown';
  const key = `${interaction.user.id}:${guildPart}:${normalizedCommand}`;
  const lastUsed = commandRateLimitState.get(key) ?? 0;
  const elapsed = now - lastUsed;
  if (elapsed < cooldownMs) {
    return cooldownMs - elapsed;
  }
  commandRateLimitState.set(key, now);
  return 0;
}

function getCommandExecutionTimeoutMs(command, interaction = null) {
  // Egy parancs (pl. az /admin egy hosszú előnézete) az adott interakcióhoz saját időkorlátot adhat.
  const resolved = typeof command?.resolveTimeoutMs === 'function' ? command.resolveTimeoutMs(interaction) : null;
  const override = Number.isFinite(resolved)
    ? Math.floor(resolved)
    : (Number.isFinite(command?.timeoutMs) ? Math.floor(command.timeoutMs) : null);
  if (override !== null) {
    return Math.max(5000, override);
  }
  return COMMAND_EXECUTION_TIMEOUT_MS;
}

// A várhatóan hosszú (deferelt) parancsok ne számítsanak "lassúnak": se konzolsor, se önvédelmi restart.
function getSlowCommandWarnMs(command, interaction = null) {
  const resolved = typeof command?.resolveSlowWarnMs === 'function' ? command.resolveSlowWarnMs(interaction) : null;
  return Number.isFinite(resolved) ? Math.max(SLOW_COMMAND_WARN_MS, resolved) : SLOW_COMMAND_WARN_MS;
}

function getConcurrentCommandExecutionKey(interaction, commandName, command) {
  if (!command?.preventConcurrentUsage || !interaction?.user?.id) {
    return null;
  }

  const scope = typeof command.concurrentScope === 'string'
    ? command.concurrentScope.trim().toLowerCase()
    : 'user';
  const normalizedCommand = typeof commandName === 'string' && commandName.trim()
    ? commandName.trim().toLowerCase()
    : 'unknown';

  if (scope === 'global') {
    return `global:${normalizedCommand}`;
  }

  if (scope === 'guild') {
    return `guild:${interaction.guildId ?? 'dm'}:${normalizedCommand}`;
  }

  return `user:${interaction.user.id}:${interaction.guildId ?? 'dm'}:${normalizedCommand}`;
}

function hasLoneSurrogate(input) {
  if (typeof input !== 'string') {
    return false;
  }
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function collectStringOptions(options) {
  if (!Array.isArray(options) || options.length === 0) {
    return [];
  }
  const results = [];
  for (const option of options) {
    if (option?.type === ApplicationCommandOptionType.String && typeof option.value === 'string') {
      results.push({ name: option.name ?? 'opció', value: option.value });
    }
    if (Array.isArray(option?.options) && option.options.length > 0) {
      results.push(...collectStringOptions(option.options));
    }
  }
  return results;
}

const COMMAND_INPUT_RGI_EMOJI_REGEX = (() => {
  try {
    return new RegExp('\\p{RGI_Emoji}', 'v');
  } catch {
    return null;
  }
})();
const COMMAND_INPUT_EMOJI_PRESENTATION_FALLBACK_REGEX = /\p{Emoji_Presentation}/u;
const COMMAND_INPUT_EMOJI_SEQUENCE_FALLBACK_REGEX = /[#*0-9]\uFE0F?\u20E3|[\u{1F1E6}-\u{1F1FF}]{2}|(?:[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u21AA\u231A-\u231B\u2328\u23CF\u23E9-\u23FA\u24C2\u25AA-\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u27BF])\uFE0F/u;

function containsBlockedEmoji(input) {
  if (typeof input !== 'string' || !input) {
    return false;
  }
  if (COMMAND_INPUT_RGI_EMOJI_REGEX) {
    return COMMAND_INPUT_RGI_EMOJI_REGEX.test(input);
  }
  return COMMAND_INPUT_EMOJI_PRESENTATION_FALLBACK_REGEX.test(input)
    || COMMAND_INPUT_EMOJI_SEQUENCE_FALLBACK_REGEX.test(input);
}

function validateCommandInput(interaction) {
  if (!COMMAND_INPUT_FILTER_ENABLED) {
    return null;
  }

  const options = collectStringOptions(interaction?.options?.data ?? []);
  if (options.length === 0) {
    return null;
  }

  const maxLen = Number.isFinite(COMMAND_INPUT_MAX_LEN) ? Math.max(1, COMMAND_INPUT_MAX_LEN) : 600;
  const maxMarks = Number.isFinite(COMMAND_INPUT_MAX_MARKS) ? Math.max(0, COMMAND_INPUT_MAX_MARKS) : 32;
  const blockEmoji = COMMAND_INPUT_BLOCK_EMOJI;
  const blockZeroWidth = COMMAND_INPUT_BLOCK_ZERO_WIDTH;
  const customEmojiRegex = blockEmoji ? /<a?:[\w]{2,32}:\d{17,20}>/ : null;
  const controlRegex = /[\x00-\x1F\x7F]/;
  const zeroWidthRegex = /[\u200B-\u200F\uFEFF]/;
  const markRegex = /\p{Mark}/gu;

  for (const option of options) {
    const value = option.value ?? '';
    if (value.length > maxLen) {
      return `A(z) \`${option.name}\` túl hosszú (max. ${maxLen} karakter).`;
    }
    if (hasLoneSurrogate(value)) {
      return `A(z) \`${option.name}\` érvénytelen karaktert tartalmaz.`;
    }
    if (controlRegex.test(value)) {
      return `A(z) \`${option.name}\` tiltott vezérlő karaktert tartalmaz.`;
    }
    if (blockZeroWidth && zeroWidthRegex.test(value)) {
      return `A(z) \`${option.name}\` tiltott rejtett karaktert tartalmaz.`;
    }
    if (blockEmoji && (containsBlockedEmoji(value) || customEmojiRegex?.test(value))) {
      return `A(z) \`${option.name}\` nem tartalmazhat emojit.`;
    }
    const marks = value.match(markRegex)?.length ?? 0;
    if (marks > maxMarks) {
      return `A(z) \`${option.name}\` túl sok speciális/összevont karaktert tartalmaz.`;
    }
  }

  return null;
}

module.exports = {
  shouldRateLimitInteraction,
  getCommandRateLimitRemaining,
  getCommandExecutionTimeoutMs,
  getSlowCommandWarnMs,
  getConcurrentCommandExecutionKey,
  validateCommandInput,
};
