// A parancs-interakciók válaszkezelése (az index.js-ből kiemelve, szó szerint): a hibaüzenetek és az automatikusan
// privát válaszok átirányítása (a wrapCommandInteraction Proxyja), az interakció állapotától függő küldés
// (sendInteractionPayload), és a figyelmen kívül hagyható Discord-hibák felismerése.
const { MessageFlags } = require('discord.js');

function isIgnorableInteractionError(error) {
  const code = Number(error?.code ?? error?.rawError?.code ?? 0);
  if (code === 10062 || code === 40060) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('unknown interaction')
    || message.includes('interaction has already been acknowledged')
    || message.includes('invalid webhook token');
}

const COMMAND_INTERACTION_CONTROL = Symbol('commandInteractionControl');

function createEditReplyPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }

  const editPayload = { ...payload };
  delete editPayload.flags;
  delete editPayload.ephemeral;
  return editPayload;
}

function hasExplicitInteractionVisibility(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return Object.prototype.hasOwnProperty.call(payload, 'flags')
    || Object.prototype.hasOwnProperty.call(payload, 'ephemeral');
}

function wantsEphemeralResponse(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return payload.flags === MessageFlags.Ephemeral || payload.ephemeral === true;
}

function targetIsEphemeralReply(interaction) {
  return interaction?.ephemeral === true;
}

function getEmbedText(embed) {
  const data = embed?.data && typeof embed.data === 'object' ? embed.data : embed;
  if (!data || typeof data !== 'object') {
    return '';
  }

  const parts = [
    data.title,
    data.description,
    data.footer?.text,
    ...(Array.isArray(data.fields)
      ? data.fields.flatMap((field) => [field?.name, field?.value])
      : []),
  ];

  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .join('\n');
}

function getInteractionPayloadText(payload) {
  if (typeof payload === 'string') {
    return payload;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return '';
  }

  const parts = [];
  if (typeof payload.content === 'string') {
    parts.push(payload.content);
  }
  if (Array.isArray(payload.embeds)) {
    for (const embed of payload.embeds) {
      const text = getEmbedText(embed);
      if (text) {
        parts.push(text);
      }
    }
  }

  return parts.join('\n');
}

function shouldForcePrivateInteractionPayload(payload) {
  const text = getInteractionPayloadText(payload).trim();
  if (!text) {
    return false;
  }

  return [
    /\bhiba\b/iu,
    /\bhib[aá]s\b/iu,
    /nem siker[uü]lt/iu,
    /t[uú]l sok[aá]ig/iu,
    /id[oő]t[uú]ll[eé]p/iu,
    /\btimeout\b/iu,
    /pr[oó]b[aá]ld(?: meg)?(?: [uú]jra| k[eé]s[oő]bb| kicsit k[eé]s[oő]bb)/iu,
    /[eé]rv[eé]nytelen/iu,
    /nincs (?:ilyen|enged[eé]lyezett|[eé]rv[eé]nyes|akt[ií]v|el[eé]rhet[oő])/iu,
    /nincs .*inicializ[aá]lva/iu,
    /nem tal[aá]lhat[oó]|nem tal[aá]ltam/iu,
    /csak .*haszn[aá]lhatod/iu,
    /m[aá]r .*folyamatban/iu,
    /v[aá]rd meg,? am[ií]g/iu,
    /nem el[eé]g magas/iu,
  ].some((pattern) => pattern.test(text));
}

function isLikelyPublicInteractionPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }

  return (Array.isArray(payload.embeds) && payload.embeds.length > 0)
    || (Array.isArray(payload.files) && payload.files.length > 0)
    || (Array.isArray(payload.components) && payload.components.length > 0)
    || (Array.isArray(payload.attachments) && payload.attachments.length > 0)
    || payload.poll != null;
}

function shouldDefaultToPrivateInteractionPayload(payload) {
  if (shouldForcePrivateInteractionPayload(payload)) {
    return true;
  }

  if (hasExplicitInteractionVisibility(payload)) {
    return false;
  }

  return !isLikelyPublicInteractionPayload(payload);
}

function createPrivateInteractionPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      content: typeof payload === 'string' ? payload : String(payload ?? ''),
      flags: MessageFlags.Ephemeral,
    };
  }

  if (wantsEphemeralResponse(payload)) {
    return payload;
  }

  const privatePayload = {
    ...payload,
    flags: MessageFlags.Ephemeral,
  };
  delete privatePayload.ephemeral;
  return privatePayload;
}

function shouldUseAutomaticPrivateReplyTransport(interaction, command) {
  if (command?.disableAutoPrivateReplyTransport === true) {
    return false;
  }

  if (command?.enableAutoPrivateReplyTransport !== true) {
    return false;
  }

  const commandName = typeof interaction?.commandName === 'string'
    ? interaction.commandName.trim().toLowerCase()
    : '';

  if (!interaction?.isChatInputCommand?.() || !interaction?.inGuild?.() || !commandName) {
    return false;
  }

  return commandName !== 'admin';
}

function shouldUsePrivateErrorTransport(interaction, command) {
  if (command?.disablePrivateErrorTransport === true) {
    return false;
  }
  return Boolean(interaction?.isChatInputCommand?.() && interaction?.inGuild?.());
}

function wrapCommandInteraction(interaction, command) {
  const useAutoPrivateReplyTransport = shouldUseAutomaticPrivateReplyTransport(interaction, command);
  const usePrivateErrorTransport = shouldUsePrivateErrorTransport(interaction, command);

  if (!useAutoPrivateReplyTransport && !usePrivateErrorTransport) {
    return interaction;
  }

  const state = {
    autoPrivateOriginalReply: false,
    privateOriginalDeleted: false,
    publicOriginalReplyTouched: false,
    publicReplyMessage: null,
    suppressFurtherReplies: false,
  };

  const ensurePrivateOriginalDeleted = async () => {
    if (!state.autoPrivateOriginalReply || state.privateOriginalDeleted) {
      return;
    }

    await interaction.deleteReply().catch(() => {});
    state.privateOriginalDeleted = true;
  };

  const methodCache = new Map();

  const routePayloadAsPrivateNotice = async (payload) => {
    const privatePayload = createPrivateInteractionPayload(payload);

    if (targetIsEphemeralReply(interaction)) {
      return interaction.editReply(createEditReplyPayload(privatePayload));
    }

    if (interaction.deferred && !state.publicOriginalReplyTouched) {
      await interaction.deleteReply().catch(() => {});
      state.privateOriginalDeleted = true;
      return interaction.followUp(privatePayload);
    }

    if (interaction.deferred || interaction.replied) {
      return interaction.followUp(privatePayload);
    }

    state.autoPrivateOriginalReply = true;
    state.privateOriginalDeleted = false;
    return interaction.reply(privatePayload);
  };

  return new Proxy(interaction, {
    get(target, prop) {
      if (prop === COMMAND_INTERACTION_CONTROL) {
        return {
          suppressReplies: () => {
            state.suppressFurtherReplies = true;
          },
        };
      }

      if (prop === 'reply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (useAutoPrivateReplyTransport && !state.autoPrivateOriginalReply && shouldDefaultToPrivateInteractionPayload(payload)) {
              state.autoPrivateOriginalReply = true;
              state.privateOriginalDeleted = false;
              return target.reply(createPrivateInteractionPayload(payload));
            }

            return target.reply(payload);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'deferReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (options) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            // Ha a parancs maga kér privát (vagy nyilvános) választ, az úgy is marad: a privát válasz szerkesztése
            // privát marad. (Korábban a privát defer bekapcsolta az automatikus módot, és az embedes/gombos
            // szerkesztés nyilvános üzenetként ment ki – így látszott mindenkinek a /raktár.)
            if (state.autoPrivateOriginalReply || hasExplicitInteractionVisibility(options) || !useAutoPrivateReplyTransport) {
              return target.deferReply(options);
            }

            state.autoPrivateOriginalReply = true;
            state.privateOriginalDeleted = false;
            const nextOptions = options && typeof options === 'object' && !Array.isArray(options)
              ? { ...options, flags: MessageFlags.Ephemeral }
              : { flags: MessageFlags.Ephemeral };
            return target.deferReply(nextOptions);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'editReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (!state.autoPrivateOriginalReply) {
              const result = await target.editReply(createEditReplyPayload(payload));
              state.publicOriginalReplyTouched = true;
              return result;
            }

            const routePrivately = wantsEphemeralResponse(payload)
              || shouldForcePrivateInteractionPayload(payload)
              || shouldDefaultToPrivateInteractionPayload(payload);

            if (routePrivately) {
              if (!state.privateOriginalDeleted) {
                return target.editReply(createEditReplyPayload(payload));
              }

              return target.followUp(createPrivateInteractionPayload(payload));
            }

            const publicPayload = createEditReplyPayload(payload);
            if (state.publicReplyMessage) {
              return state.publicReplyMessage.edit(publicPayload);
            }

            await ensurePrivateOriginalDeleted();
            const sentMessage = await target.followUp(publicPayload);
            state.publicReplyMessage = sentMessage ?? null;
            return sentMessage;
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'followUp') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (payload) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (usePrivateErrorTransport && shouldForcePrivateInteractionPayload(payload)) {
              return routePayloadAsPrivateNotice(payload);
            }
            if (!state.autoPrivateOriginalReply) {
              return target.followUp(payload);
            }

            const routePrivately = wantsEphemeralResponse(payload)
              || shouldForcePrivateInteractionPayload(payload)
              || shouldDefaultToPrivateInteractionPayload(payload);

            if (routePrivately) {
              return target.followUp(createPrivateInteractionPayload(payload));
            }

            await ensurePrivateOriginalDeleted();
            const sentMessage = await target.followUp(createEditReplyPayload(payload));
            if (!state.publicReplyMessage && sentMessage) {
              state.publicReplyMessage = sentMessage;
            }
            return sentMessage;
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'fetchReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (...args) => {
            if (args.length === 0 && state.publicReplyMessage) {
              return state.publicReplyMessage;
            }

            return target.fetchReply(...args);
          });
        }

        return methodCache.get(prop);
      }

      if (prop === 'deleteReply') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, async (...args) => {
            if (state.suppressFurtherReplies) {
              return null;
            }
            if (args.length === 0 && state.publicReplyMessage) {
              const replyMessage = state.publicReplyMessage;
              state.publicReplyMessage = null;
              return replyMessage.delete();
            }

            if (args.length === 0) {
              state.privateOriginalDeleted = true;
            }

            return target.deleteReply(...args);
          });
        }

        return methodCache.get(prop);
      }

      const value = target[prop];
      if (typeof value === 'function') {
        if (!methodCache.has(prop)) {
          methodCache.set(prop, value.bind(target));
        }
        return methodCache.get(prop);
      }

      return value;
    },
  });
}

async function sendInteractionPayload(interaction, payload) {
  if (!interaction?.isRepliable?.()) {
    return;
  }

  const wantsEphemeral = wantsEphemeralResponse(payload);
  const initialReplyIsEphemeral = interaction.ephemeral === true;

  if (interaction.deferred) {
    if (wantsEphemeral && !initialReplyIsEphemeral) {
      await interaction.deleteReply().catch(() => {});
      await interaction.followUp(payload).catch(() => {});
      return;
    }

    await interaction.editReply(createEditReplyPayload(payload))
      .catch(() => interaction.followUp(payload).catch(() => {}));
    return;
  }

  if (interaction.replied) {
    await interaction.followUp(payload).catch(() => {});
    return;
  }

  await interaction.reply(payload).catch(() => {});
}

module.exports = {
  isIgnorableInteractionError,
  COMMAND_INTERACTION_CONTROL,
  wrapCommandInteraction,
  sendInteractionPayload,
};
