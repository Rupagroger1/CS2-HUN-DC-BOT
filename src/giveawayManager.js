const {
  AttachmentBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  Routes,
} = require('discord.js');
const crypto = require('node:crypto');
const {
  createGiveaway,
  setGiveawayMessage,
  getGiveawayById,
  getActiveGiveaways,
  getDueGiveaways,
  markGiveawayCompleted,
  markGiveawayCancelled,
  getGiveawayByMessage,
  addEntry,
  hasEntry,
  getEntryCount,
  listEntries,
  listRecentEntries,
} = require('./giveaways');
const { isDatabaseUnavailableError } = require('./database');
const { ActivityGiveaways } = require('./services/activityGiveaway');
const { EventJoinReminder } = require('./services/eventJoinReminder');
const {
  prizeLabel,
  lookupPrizeInfo,
  loadPrizeImage,
  formatPrice,
} = require('./services/eventPrize');
const { renderGiveawayPoster, renderGiveawayWinners } = require('./services/giveawayCard');
const { loadAvatarImage } = require('./services/leaderboardCard');

const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_REFRESH_DELAY_MS = 4_000;
// Az egyszerre érkező jelentkezések egyetlen szerkesztésbe kerülnek.
const FAST_REFRESH_DELAY_MS = 300;
// A poszt szerkesztése: egy közzétett (crossposted) üzenet szerkesztését a Discord hosszan 429-cel
// utasítja el, amit a discord.js a végtelenségig újrapróbálna. Ezért egy próbát legfeljebb ennyi ideig
// engedünk, utána szünet, és a következő próba már a friss résztvevőszámmal megy.
const DEFAULT_EDIT_ATTEMPT_TIMEOUT_MS = 25_000;
const IMAGE_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_EDIT_RETRY_PAUSE_MS = 35_000;
const EDIT_MIN_GAP_MS = 1_200;
const MAX_FAILED_EDIT_ROUNDS = 400;
const DEFAULT_JOIN_COOLDOWN_MS = 1_500;
const DEFAULT_COOLDOWN_RETENTION_MS = 5 * 60 * 1000;
const DEFAULT_TRANSIENT_POLL_WARN_COOLDOWN_MS = 15 * 60 * 1000;
const DEFAULT_JOIN_RETRY_COUNT = 3;
const DEFAULT_JOIN_RETRY_DELAY_MS = 400;
const INIT_LOAD_MAX_ATTEMPTS = 5;
const INIT_LOAD_RETRY_DELAY_MS = 3_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const DEFAULT_GIVEAWAY_LOG_CHANNEL_ID = '1112156294053376081';
// „Utolsó esély”: a sorsolás előtti utolsó nap (rövid nyereményjátéknál az idő utolsó negyede) más színű, kiemelt poszt.
const LAST_CHANCE_WINDOW_MS = 24 * 60 * 60 * 1000;
const CARD_IMAGE_TIMEOUT_MS = 4_000;
const MAX_WINNER_CARD_AVATARS = 5;
const POSTER_DATE_FORMAT = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const PERCENT_FORMAT = new Intl.NumberFormat('hu-HU', { style: 'percent', maximumFractionDigits: 1 });

function hexToInt(color, fallback) {
  const value = Number.parseInt(String(color ?? '').replace('#', ''), 16);
  return Number.isFinite(value) ? value : fallback;
}

function formatChance(share) {
  if (!Number.isFinite(share) || share <= 0) return '0%';
  return PERCENT_FORMAT.format(Math.min(1, share));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

const GIVEAWAY_LOG_CHANNEL_ID = parseSnowflake(process.env.GIVEAWAY_LOG_CHANNEL_ID)
  ?? parseSnowflake(process.env.LOG_CHANNEL_ID)
  ?? DEFAULT_GIVEAWAY_LOG_CHANNEL_ID;
const CONFIGURED_JOIN_RETRY_COUNT = Number.parseInt(process.env.GIVEAWAY_JOIN_RETRY_COUNT ?? '', 10);
const CONFIGURED_JOIN_RETRY_DELAY_MS = Number.parseInt(process.env.GIVEAWAY_JOIN_RETRY_DELAY_MS ?? '', 10);

function formatGiveawayLink(guildId, channelId, messageId) {
  if (!guildId || !channelId || !messageId) {
    return null;
  }
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

function joinMentions(ids, emptyFallback) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return emptyFallback;
  }
  const mentionText = ids.map((id) => `<@${id}>`).join(', ');
  if (mentionText.length > 900) {
    return `${ids.length} felhasználó`;
  }
  return mentionText;
}

function resolveImageExtension(contentType, imageUrl) {
  const typeMatch = String(contentType ?? '').match(/image\/([a-z0-9.+-]+)/i);
  let ext = typeMatch ? typeMatch[1].toLowerCase() : '';
  if (ext === 'jpeg') {
    ext = 'jpg';
  } else if (ext === 'svg+xml') {
    ext = 'svg';
  }
  ext = ext.replace(/[^a-z0-9]/g, '');
  if (!ext) {
    try {
      const parsed = new URL(String(imageUrl ?? ''));
      const fileName = parsed.pathname.split('/').pop() ?? '';
      const urlMatch = fileName.match(/\.([a-z0-9]+)$/i);
      if (urlMatch) {
        ext = urlMatch[1].toLowerCase();
      }
    } catch {
      ext = '';
    }
  }
  return ext || 'png';
}

function isTransientDatabaseError(error) {
  const code = String(error?.code ?? '').trim().toUpperCase();
  if ([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EPIPE',
    'PROTOCOL_CONNECTION_LOST',
    'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
    'PROTOCOL_ENQUEUE_AFTER_QUIT',
    'PROTOCOL_SEQUENCE_TIMEOUT',
    'ER_SERVER_SHUTDOWN',
    'ER_CLIENT_INTERACTION_TIMEOUT',
    'PROTOCOL_PACKETS_OUT_OF_ORDER',
    'MYSQL_QUEUE_FULL',
    'MYSQL_QUEUE_TIMEOUT',
  ].includes(code)) {
    return true;
  }

  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('connect econnrefused')
    || message.includes('connection refused')
    || message.includes('connection lost')
    || message.includes('server shutdown')
    || message.includes('client was disconnected by the server because of inactivity')
    || message.includes('packets out of order')
    || message.includes('timed out')
    || message.includes('timeout')
    || message.includes('várakozási sor');
}

class GiveawayManager {
  constructor(client, options = {}) {
    this.client = client;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs)
      ? Math.max(10_000, Math.floor(options.pollIntervalMs))
      : DEFAULT_POLL_INTERVAL_MS;
    this.refreshDelayMs = Number.isFinite(options.refreshDelayMs)
      ? Math.max(1000, Math.floor(options.refreshDelayMs))
      : DEFAULT_REFRESH_DELAY_MS;
    this.joinCooldownMs = Number.isFinite(options.joinCooldownMs)
      ? Math.max(300, Math.floor(options.joinCooldownMs))
      : DEFAULT_JOIN_COOLDOWN_MS;
    this.cooldownRetentionMs = Number.isFinite(options.cooldownRetentionMs)
      ? Math.max(10_000, Math.floor(options.cooldownRetentionMs))
      : DEFAULT_COOLDOWN_RETENTION_MS;
    this.transientPollWarnCooldownMs = Number.isFinite(options.transientPollWarnCooldownMs)
      ? Math.max(30_000, Math.floor(options.transientPollWarnCooldownMs))
      : DEFAULT_TRANSIENT_POLL_WARN_COOLDOWN_MS;
    this.joinRetryCount = Number.isFinite(options.joinRetryCount)
      ? Math.max(0, Math.floor(options.joinRetryCount))
      : Number.isFinite(CONFIGURED_JOIN_RETRY_COUNT)
        ? Math.max(0, CONFIGURED_JOIN_RETRY_COUNT)
        : DEFAULT_JOIN_RETRY_COUNT;
    this.joinRetryDelayMs = Number.isFinite(options.joinRetryDelayMs)
      ? Math.max(100, Math.floor(options.joinRetryDelayMs))
      : Number.isFinite(CONFIGURED_JOIN_RETRY_DELAY_MS)
        ? Math.max(100, CONFIGURED_JOIN_RETRY_DELAY_MS)
        : DEFAULT_JOIN_RETRY_DELAY_MS;

    this.editAttemptTimeoutMs = Number.isFinite(options.editAttemptTimeoutMs)
      ? Math.max(50, Math.floor(options.editAttemptTimeoutMs))
      : DEFAULT_EDIT_ATTEMPT_TIMEOUT_MS;
    this.editRetryPauseMs = Number.isFinite(options.editRetryPauseMs)
      ? Math.max(50, Math.floor(options.editRetryPauseMs))
      : DEFAULT_EDIT_RETRY_PAUSE_MS;

    this.pollTimer = null;
    this.giveawayLocks = new Map();
    this.refreshTimers = new Map();
    this.refreshLoops = new Map();
    this.finishTimers = new Map();
    this.userCooldowns = new Map();
    this.entryCounts = new Map();
    this.lastTransientPollWarnAt = 0;
    this.suppressedTransientPollWarnings = 0;
    this.activityStatesLoaded = false;
    // A nyeremény Steam-adatai (kép, ritkaság, ár) nyereményjátékonként egyszer; a próbák egy kamu keresőt adhatnak.
    this.prizeLookup = typeof options.prizeLookup === 'function' ? options.prizeLookup : lookupPrizeInfo;
    this.prizeInfos = new Map();
    this.lastChanceTimers = new Map();
    // Aktivitási nyereményjáték: a jelentkezéshez a kihirdetés óta gyűjtött pont kell (services/activityGiveaway.js).
    this.activity = options.activity ?? new ActivityGiveaways({
      rules: options.activityRules,
      warn: (message) => this.emitWarn(message),
    });
    // Privát emlékeztető annak, akinek megvan a pontja, de még nem jelentkezett (services/eventJoinReminder.js).
    this.joinReminder = options.joinReminders === false ? null : new EventJoinReminder(this, {
      intervalMs: Number.isFinite(options.joinReminderIntervalMs) ? Math.max(10_000, options.joinReminderIntervalMs) : undefined,
      warn: (message) => this.emitWarn(message),
    });
  }

  async init() {
    // A 30 mp-es ellenőrzés indul elsőként. Ha a kezdeti betöltés adatbázis-hibára fut,
    // a lejárt nyereményjátékokat ez akkor is lezárja, így a sorsolás nem maradhat el.
    this.startPoller();
    this.activity.start();
    this.joinReminder?.start();
    await this.restoreActiveGiveaways();

    await this.processDueGiveaways().catch((error) => {
      this.handlePollError(error, 'due check');
    });
  }

  async restoreActiveGiveaways() {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const active = await getActiveGiveaways();
        await this.loadActivityStates(active);
        for (const giveaway of active) {
          if (giveaway.status !== 'active') {
            continue;
          }
          const endTime = Number(giveaway.end_time);
          if (Number.isFinite(endTime)) {
            this.scheduleCompletion(giveaway.id, endTime);
            this.scheduleLastChance(giveaway);
          }
          if (giveaway.message_id) {
            this.scheduleRefresh(giveaway.id, this.refreshDelayMs);
          }
        }

        // A résztvevőszám csak gyorsítótár: ha a lekérés elbukik, a gombkezelő később maga számolja újra.
        for (const giveaway of active) {
          const count = await getEntryCount(giveaway.id).catch(() => null);
          if (count !== null) {
            this.entryCounts.set(giveaway.id, count);
          }
        }
        return;
      } catch (error) {
        if (!isTransientDatabaseError(error) || attempt >= INIT_LOAD_MAX_ATTEMPTS) {
          throw error;
        }
        const delayMs = INIT_LOAD_RETRY_DELAY_MS * attempt;
        this.emitWarn(`giveaway: az aktív nyereményjátékok betöltése sikertelen (${attempt}/${INIT_LOAD_MAX_ATTEMPTS}), újra ${delayMs} ms múlva: ${error.message}`);
        await sleep(delayMs);
      }
    }
  }

  startPoller() {
    if (this.pollTimer) {
      return;
    }

    this.pollTimer = setInterval(() => {
      this.processDueGiveaways().catch((error) => {
        this.handlePollError(error, 'poll');
      });
    }, this.pollIntervalMs);

    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stopPoller() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  // Az aktivitási feltételt a számlálás miatt rögtön betöltjük (egy-egy sikertelen betöltést a modul percenként
  // újrapróbál). Ha már a lista lekérése sem sikerült induláskor, a 30 mp-es ellenőrzés pótolja.
  async loadActivityStates(active) {
    for (const giveaway of active) {
      if (giveaway.status === 'active') {
        await this.activity.load(giveaway.id);
      }
    }
    this.activityStatesLoaded = true;
  }

  async processDueGiveaways() {
    const due = await getDueGiveaways(Date.now());
    this.notePollSuccess();
    if (!this.activityStatesLoaded) {
      await this.loadActivityStates(await getActiveGiveaways()).catch(() => {});
    }
    for (const giveaway of due) {
      await this.finalizeGiveaway(giveaway.id).catch((error) => {
        this.emitWarn(`giveaway: finalize failed (${giveaway.id}): ${error.message}`);
      });
    }

    this.pruneCooldowns();
  }

  async create(options) {
    return createGiveaway(options);
  }

  async publish(giveaway, channel) {
    const entriesCount = 0;
    const imageUrl = giveaway.image_url ?? giveaway.imageUrl ?? null;
    const activity = this.activity.peek(giveaway.id);
    const prizeInfo = await this.resolvePrizeInfo(giveaway);
    // A poszt teteje a rajzolt plakát (a feltöltött kép ebbe kerül, ha a nyeremény nincs a Steamen); ha a plakát nem
    // készül el, a régi módon a feltöltött kép.
    const poster = await this.buildPoster(giveaway, { activity, prizeInfo, uploadedImageUrl: imageUrl });
    const attachment = !poster && imageUrl ? await this.fetchImageAttachment(imageUrl, giveaway.id) : null;
    const files = poster
      ? [poster]
      : (attachment ? [{ attachment: attachment.buffer, name: attachment.name }] : null);
    const embed = this.buildEmbed(giveaway, {
      entriesCount,
      imageUrlOverride: (poster || attachment) ? null : imageUrl,
      suppressImage: Boolean(poster || attachment),
      activity,
      prizeInfo,
    });
    const components = this.buildComponents(giveaway.id, false, activity);

    const message = await channel.send({
      embeds: [embed],
      components,
      ...(files ? { files } : {}),
    });

    const persistedImageUrl = message.attachments.first()?.url ?? null;

    const updated = await setGiveawayMessage(giveaway.id, {
      channelId: channel.id,
      messageId: message.id,
      imageUrl: persistedImageUrl ?? null,
    });

    const messageLink = formatGiveawayLink(giveaway.guild_id, channel.id, message.id);
    await this.logGiveawayEvent({
      guildId: giveaway.guild_id,
      title: 'Nyereményjáték indítva',
      description: giveaway.description ?? null,
      color: 0x22c55e,
      fields: [
        { name: 'ID', value: String(giveaway.id), inline: true },
        { name: 'Nyeremény', value: giveaway.prize || '-', inline: false },
        { name: 'Nyertesek száma', value: String(this.resolveWinnersCount(giveaway)), inline: true },
        activity ? { name: 'Feltétel', value: this.activity.shortRuleText(activity), inline: false } : null,
        {
          name: 'Lejár',
          value: giveaway.end_time ? `<t:${Math.floor(giveaway.end_time / 1000)}:R>` : 'n/a',
          inline: true,
        },
        { name: 'Csatorna', value: channel?.id ? `<#${channel.id}>` : '-', inline: true },
        { name: 'Üzenet', value: messageLink ?? '-', inline: false },
        { name: 'Szervezte', value: giveaway.created_by ? `<@${giveaway.created_by}>` : '-', inline: true },
      ],
    });

    this.entryCounts.set(giveaway.id, entriesCount);
    this.scheduleRefresh(giveaway.id, this.refreshDelayMs);
    this.scheduleLastChance(updated ?? giveaway);
    if (updated?.status === 'active' && Number.isFinite(Number(updated.end_time))) {
      this.scheduleCompletion(updated.id, Number(updated.end_time));
    } else if (Number.isFinite(Number(giveaway.end_time))) {
      this.scheduleCompletion(giveaway.id, Number(giveaway.end_time));
    }
    return message;
  }

  // A poszt (2026-11-16-i frissítés): a nyeremény a címben, a ritkaság színe a keretben, a sorsolás ideje kiemelve,
  // a legutóbb csatlakozottak (mások is jelentkeznek), az utolsó napon „Utolsó esély!”, a végén a nyertes.
  buildEmbed(giveaway, {
    entriesCount = 0,
    winners = null,
    imageUrlOverride = null,
    suppressImage = false,
    activity = null,
    prizeInfo = null,
    recent = [],
    now = Date.now(),
  } = {}) {
    const completed = giveaway.status === 'completed';
    const lastChance = !completed && this.isLastChance(giveaway, now);
    const endUnix = giveaway.end_time ? Math.floor(Number(giveaway.end_time) / 1000) : null;
    const defaultDescription = activity
      ? 'Nyomd meg a gombot: megmutatja, hol tartasz, és ha megvan a pontod, bekerülsz a sorsolásba.'
      : '**Nyomd meg a 🎉 Jelentkezem gombot, és már bent is vagy a sorsolásban!**';
    const lines = [giveaway.description || defaultDescription];
    if (!completed && endUnix) {
      lines.push('', `⏰ **Sorsolás:** <t:${endUnix}:F> (<t:${endUnix}:R>)`);
    }
    if (lastChance) {
      lines.push('🔥 **Már csak kevés idő van hátra – most jelentkezz!**');
    }
    if (completed) {
      lines.push('', '🏆 **A sorsolás megtörtént, gratulálunk a nyertesnek!**');
    }

    const kind = activity ? 'AKTIVITÁSI NYEREMÉNYJÁTÉK' : 'NYEREMÉNYJÁTÉK';
    const author = completed ? `🏆 LEZÁRULT ${kind}` : (lastChance ? `⏰ UTOLSÓ ESÉLY · ${kind}` : `🎁 ${kind}`);
    const color = completed ? 0xfbbf24 : (lastChance ? 0xff6b3d : hexToInt(prizeInfo?.color, 0xffb547));
    const label = prizeLabel(giveaway.prize) || 'Nyeremény';
    const prizeDetails = [prizeInfo?.rarity, formatPrice(prizeInfo?.priceCents) ? `${formatPrice(prizeInfo.priceCents)} a Steam piacon` : null]
      .filter(Boolean)
      .join(' · ');

    const embed = new EmbedBuilder()
      .setAuthor({ name: author })
      .setTitle(label.slice(0, 256))
      .setColor(color)
      .setDescription(lines.join('\n').slice(0, 4096))
      .addFields({ name: 'Nyeremény', value: `**${label}**${prizeDetails ? `\n*${prizeDetails}*` : ''}`.slice(0, 1024), inline: false });
    if (activity) {
      embed.addFields({ name: 'Feltétel', value: this.activity.ruleText(activity), inline: false });
    }
    embed.addFields(
      { name: activity ? 'Bent a sorsolásban' : 'Résztvevők', value: String(entriesCount), inline: true },
      { name: 'Szervezte', value: giveaway.created_by ? `<@${giveaway.created_by}>` : '-', inline: true },
    );

    const winnersCount = this.resolveWinnersCount(giveaway);
    if (winnersCount > 1) {
      embed.addFields({ name: 'Nyertesek száma', value: String(winnersCount), inline: true });
    }

    if (giveaway.end_time) {
      embed.addFields({
        name: 'Lejár',
        value: `<t:${endUnix}:R>`,
        inline: true,
      });
    }

    if (!completed && recent.length) {
      embed.addFields({
        name: 'Legutóbb csatlakozott',
        value: recent.map((entry) => `<@${entry.userId}>`).join(' · ').slice(0, 1024),
        inline: false,
      });
    }

    if (completed) {
      const resolvedWinners = winners || this.parseWinnerIds(giveaway.winner_ids);
      const winnerText = resolvedWinners.length
        ? resolvedWinners.map((id) => `🏆 <@${id}>`).join('\n')
        : 'Nem érkezett érvényes jelentkezés.';
      embed.addFields({ name: 'Nyertes', value: winnerText, inline: false });
    }

    embed.setFooter({ text: completed ? 'Köszönjük, hogy játszottál! Figyeld a következőt.' : 'Sok szerencsét! 🍀 · CS2 HUN' });

    const imageUrl = suppressImage
      ? null
      : imageUrlOverride ?? giveaway.image_url ?? giveaway.imageUrl ?? null;
    if (imageUrl) {
      embed.setImage(imageUrl);
    }

    return embed;
  }

  // Az utolsó nap (rövid nyereményjátéknál az idő utolsó negyede) kezdete.
  lastChanceStart(giveaway) {
    const end = Number(giveaway?.end_time);
    if (!Number.isFinite(end)) return null;
    const created = Number(giveaway?.created_at);
    const total = Number.isFinite(created) && created < end ? end - created : Infinity;
    return end - Math.min(LAST_CHANCE_WINDOW_MS, total / 4);
  }

  isLastChance(giveaway, now = Date.now()) {
    if (giveaway?.status !== 'active') return false;
    const start = this.lastChanceStart(giveaway);
    return start !== null && now >= start && now < Number(giveaway.end_time);
  }

  // Az „utolsó esély” kezdetekor a poszt egyszer frissül (más szín és felirat).
  scheduleLastChance(giveaway) {
    if (!giveaway?.id || giveaway.status !== 'active') return;
    this.clearLastChance(giveaway.id);
    const start = this.lastChanceStart(giveaway);
    const delay = start === null ? -1 : start - Date.now();
    if (delay <= 0 || delay > MAX_TIMEOUT_MS) return;
    const timer = setTimeout(() => {
      this.lastChanceTimers.delete(giveaway.id);
      this.scheduleRefresh(giveaway.id, 0);
    }, delay);
    timer.unref?.();
    this.lastChanceTimers.set(giveaway.id, timer);
  }

  clearLastChance(giveawayId) {
    const timer = this.lastChanceTimers.get(giveawayId);
    if (timer) clearTimeout(timer);
    this.lastChanceTimers.delete(giveawayId);
  }

  // A nyeremény Steam-adatai (kép, ritkaság, ár); hiba esetén null, a poszt ettől még kimegy.
  async resolvePrizeInfo(giveaway) {
    if (this.prizeInfos.has(giveaway.id)) return this.prizeInfos.get(giveaway.id);
    const info = await Promise.resolve()
      .then(() => this.prizeLookup(giveaway.prize))
      .catch((error) => {
        this.emitWarn(`giveaway: a nyeremény adatai nem kérhetők le (${giveaway.id}): ${error.message}`);
        return null;
      });
    this.prizeInfos.set(giveaway.id, info ?? null);
    return info ?? null;
  }

  async resolvePrizeImage(giveaway, prizeInfo, uploadedImageUrl = null) {
    const fromSteam = await loadPrizeImage(giveaway.prize, { info: prizeInfo }).catch(() => null);
    if (fromSteam) return fromSteam;
    if (!uploadedImageUrl) return null;
    const uploaded = await loadAvatarImage(uploadedImageUrl, CARD_IMAGE_TIMEOUT_MS).catch(() => null);
    return uploaded ? { image: uploaded, rotation: 0 } : null;
  }

  async resolveMemberName(guildId, userId) {
    if (!userId) return null;
    const guild = this.client.guilds?.cache?.get(guildId) ?? null;
    const member = guild
      ? (guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null))
      : null;
    if (member) return { name: member.displayName ?? member.user?.username ?? null, member };
    const user = await this.client.users?.fetch?.(userId).catch(() => null);
    return user ? { name: user.globalName ?? user.username ?? null, user } : null;
  }

  // A plakát a poszt tetejére. Hiba esetén null (a poszt a régi módon, a feltöltött képpel megy ki).
  async buildPoster(giveaway, { activity = null, prizeInfo = null, uploadedImageUrl = null } = {}) {
    try {
      const [prizeImage, host] = await Promise.all([
        this.resolvePrizeImage(giveaway, prizeInfo, uploadedImageUrl),
        this.resolveMemberName(giveaway.guild_id, giveaway.created_by),
      ]);
      let requirementSub = null;
      if (activity) {
        const tiers = [];
        for (let tickets = 2; tickets <= (activity.maxTickets ?? 1); tickets += 1) {
          tiers.push(`${tickets * activity.minPoints} pont = ${tickets} jegy`);
        }
        requirementSub = ['aktivitásért', ...tiers, activity.inviteBonusMax > 0 ? 'meghívás: +1 jegy' : null].filter(Boolean).join(' · ');
      }
      const label = prizeLabel(giveaway.prize);
      const buffer = await renderGiveawayPoster({
        prizeLabel: label,
        prizeImage,
        rarity: prizeInfo?.rarity ?? null,
        rarityColor: prizeInfo?.color ?? null,
        priceText: formatPrice(prizeInfo?.priceCents),
        kicker: activity ? 'AKTIVITÁSI NYEREMÉNYJÁTÉK' : 'NYEREMÉNYJÁTÉK',
        endText: giveaway.end_time ? POSTER_DATE_FORMAT.format(new Date(Number(giveaway.end_time))) : null,
        winners: this.resolveWinnersCount(giveaway),
        requirement: activity ? `${activity.minPoints} pont` : null,
        requirementSub,
        host: host?.name ?? null,
      });
      return new AttachmentBuilder(buffer, {
        name: `nyeremenyjatek-${giveaway.id}.png`,
        description: `${label} – nyereményjáték`.slice(0, 1000),
      });
    } catch (error) {
      this.emitWarn(`giveaway: a plakát nem rajzolható (${giveaway.id}): ${error.message}`);
      return null;
    }
  }

  // A nyertes-kártya a kihirdetéshez. Hiba esetén null (a kihirdetés kép nélkül megy ki).
  async buildWinnerCard(giveaway, winnerIds, { entries = [], draw = null } = {}) {
    try {
      const prizeInfo = await this.resolvePrizeInfo(giveaway);
      const [prizeImage, host, winners] = await Promise.all([
        this.resolvePrizeImage(giveaway, prizeInfo, giveaway.image_url ?? null),
        this.resolveMemberName(giveaway.guild_id, giveaway.created_by),
        Promise.all(winnerIds.slice(0, MAX_WINNER_CARD_AVATARS).map(async (id) => {
          const resolved = await this.resolveMemberName(giveaway.guild_id, id);
          const holder = resolved?.member ?? resolved?.user ?? null;
          const avatarUrl = holder?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 256 }) ?? null;
          const avatar = avatarUrl ? await loadAvatarImage(avatarUrl, CARD_IMAGE_TIMEOUT_MS).catch(() => null) : null;
          let sub = entries.length ? `${entries.length} jelentkezőből` : null;
          const tickets = draw?.final?.standings?.[String(id)]?.tickets;
          if (draw && Number.isFinite(tickets) && draw.tickets > 0) {
            sub = `${tickets} jegy · ${formatChance(tickets / draw.tickets)} esély volt`;
          }
          return { id: String(id), name: resolved?.name ?? 'Ismeretlen tag', avatar, sub };
        })),
      ]);
      const stats = [{ label: 'JELENTKEZŐ', value: String(entries.length) }];
      if (draw) stats.push({ label: 'JEGY A SORSOLÁSON', value: String(draw.tickets) });
      else if (winnerIds.length > 1) stats.push({ label: 'NYERTES', value: String(winnerIds.length) });
      if (host?.name) stats.push({ label: 'FELAJÁNLOTTA', value: host.name });
      const label = prizeLabel(giveaway.prize);
      const buffer = await renderGiveawayWinners({
        prizeLabel: label,
        prizeImage,
        rarity: prizeInfo?.rarity ?? null,
        rarityColor: prizeInfo?.color ?? null,
        winners,
        stats,
      });
      return new AttachmentBuilder(buffer, {
        name: `nyertes-${giveaway.id}.png`,
        description: `Gratulálunk! ${winners.map((winner) => winner.name).join(', ')} nyerte: ${label}`.slice(0, 1000),
      });
    } catch (error) {
      this.emitWarn(`giveaway: a nyertes-kártya nem rajzolható (${giveaway.id}): ${error.message}`);
      return null;
    }
  }

  // Privát gratuláció a nyertes(ek)nek, a poszt linkjével. Ha a DM zárva, csendben kimarad (a kihirdetés így is kint van).
  async notifyWinners(giveaway, winnerIds, messageLink) {
    const label = prizeLabel(giveaway.prize);
    const guildName = this.client.guilds?.cache?.get(giveaway.guild_id)?.name ?? 'CS2 HUN';
    const contact = giveaway.created_by ? `<@${giveaway.created_by}>` : 'egy adminnak';
    for (const id of winnerIds) {
      // eslint-disable-next-line no-await-in-loop
      const user = await this.client.users?.fetch?.(id).catch(() => null);
      if (!user?.send) continue;
      const embed = new EmbedBuilder()
        .setColor(0xfbbf24)
        .setTitle('🏆 Nyertél!')
        .setDescription([
          `Gratulálunk! Megnyerted a **${label}** nyereményt a **${guildName}** nyereményjátékán! 🎉`,
          '',
          `A nyereményed átvételéhez írj ${contact} üzenetet a szerveren.`,
        ].join('\n'));
      const components = messageLink
        ? [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ugrás a nyereményjátékhoz').setEmoji('🎁').setURL(messageLink),
        )]
        : [];
      // eslint-disable-next-line no-await-in-loop
      await user.send({ embeds: [embed], components }).catch(() => {});
    }
  }

  buildComponents(giveawayId, disabled = false, activity = null) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`giveaway:join:${giveawayId}`)
        .setLabel(activity ? 'Jelentkezés / állásom' : 'Jelentkezem')
        .setEmoji(activity ? '🎟️' : '🎉')
        .setStyle(disabled ? ButtonStyle.Secondary : ButtonStyle.Success)
        .setDisabled(Boolean(disabled)),
    );
    return [row];
  }

  async resolveGiveawayLogChannel(guildId) {
    if (!guildId || !GIVEAWAY_LOG_CHANNEL_ID) {
      return null;
    }
    const guild = this.client.guilds.cache.get(guildId)
      ?? await this.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      return null;
    }
    const channel = guild.channels.cache.get(GIVEAWAY_LOG_CHANNEL_ID)
      ?? await guild.channels.fetch(GIVEAWAY_LOG_CHANNEL_ID).catch(() => null);
    return channel?.isTextBased() ? channel : null;
  }

  async logGiveawayEvent({ guildId, title, description = null, color = 0x94a3b8, fields = [] }) {
    const channel = await this.resolveGiveawayLogChannel(guildId);
    if (!channel) {
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(title)
      .setTimestamp();
    if (description) {
      embed.setDescription(description);
    }
    const normalizedFields = Array.isArray(fields)
      ? fields.filter((field) => field && field.name && field.value)
      : [];
    if (normalizedFields.length > 0) {
      embed.addFields(...normalizedFields);
    }

    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }

  async fetchImageAttachment(imageUrl, giveawayId) {
    if (!imageUrl || typeof globalThis.fetch !== 'function') {
      return null;
    }

    try {
      const response = await globalThis.fetch(imageUrl, { signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS) });
      if (!response.ok) {
        return null;
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.startsWith('image/')) {
        return null;
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) {
        return null;
      }

      const ext = resolveImageExtension(contentType, imageUrl);
      const name = `giveaway-${giveawayId}.${ext}`;
      return { buffer, name };
    } catch (error) {
      this.emitWarn(`giveaway: image fetch failed (${giveawayId}): ${error.message}`);
      return null;
    }
  }

  async handleButton(interaction) {
    const giveawayId = this.parseGiveawayId(interaction.customId);
    if (!giveawayId) {
      await this.replyEphemeral(interaction, 'Ismeretlen nyereményjáték.');
      return;
    }

    const acknowledged = await this.deferEphemeral(interaction);
    if (!acknowledged) {
      return;
    }

    const interactionMessage = interaction.message ?? null;
    const cooldownKey = `${giveawayId}:${interaction.user.id}`;
    const remaining = this.applyCooldown(cooldownKey, this.joinCooldownMs);
    if (remaining > 0) {
      const seconds = Math.max(1, Math.ceil(remaining / 1000));
      await this.finishEphemeral(interaction, `Lassíts egy kicsit, próbáld újra ${seconds} mp múlva.`);
      return;
    }

    // Aktivitási nyereményjáték: csak az kerül be, akinek már megvan a pontja (a többiek az állásukat látják).
    let activity = null;
    let standing = null;
    try {
      activity = await this.activity.resolve(giveawayId);
      if (activity && this.activity.isOpen(activity)) {
        const gate = await this.activity.checkJoin(activity, interaction.user, {
          isEntered: () => hasEntry(giveawayId, interaction.user.id),
        });
        if (!gate.allowed) {
          await this.finishEphemeral(interaction, gate.message);
          return;
        }
        standing = gate.standing;
      }
    } catch (error) {
      this.emitWarn(`giveaway: az aktivitási feltétel ellenőrzése sikertelen (${giveawayId}): ${error.message}`);
      await this.finishEphemeral(interaction, 'Hiba történt, próbáld újra később.');
      return;
    }

    try {
      const result = await this.runJoinDatabaseTask(giveawayId, async () => {
        const giveaway = await getGiveawayById(giveawayId);
        if (!giveaway || giveaway.status !== 'active') {
          return { status: 'inactive' };
        }

        // Csak akkor kötjük a nyereményjátékot a kattintott üzenethez, ha még nincs üzenete. (Áthelyezés után
        // egy régi, közzétett példányra kattintás ne kösse vissza a lassan szerkeszthető üzenetre.)
        if (!giveaway.message_id && interactionMessage?.id && interaction.channelId) {
          await setGiveawayMessage(giveawayId, {
            channelId: interaction.channelId,
            messageId: interactionMessage.id,
          }).catch(() => {});
          giveaway.message_id = interactionMessage.id;
          giveaway.channel_id = interaction.channelId;
        }

        if (giveaway.end_time && giveaway.end_time <= Date.now()) {
          return { status: 'expired' };
        }

        const insert = await addEntry(giveawayId, interaction.user.id);
        let count = this.entryCounts.get(giveawayId);
        let usedFallback = false;
        if (!Number.isFinite(count)) {
          count = await getEntryCount(giveawayId);
          usedFallback = true;
        } else if (insert.added) {
          count += 1;
        }
        this.entryCounts.set(giveawayId, count);
        return {
          status: insert.added ? 'joined' : 'duplicate',
          added: insert.added,
          count,
          usedFallback,
        };
      });

      if (result.status === 'inactive') {
        await this.finishEphemeral(interaction, 'Ez a nyereményjáték már nem aktív.');
        return;
      }

      if (result.status === 'expired') {
        await this.finishEphemeral(interaction, 'A nyereményjáték már lejárt.');
        this.finalizeGiveaway(giveawayId).catch((error) => {
          this.emitWarn(`giveaway: finalize failed after expired join (${giveawayId}): ${error.message}`);
        });
        return;
      }

      let replyText = result.status === 'joined'
        ? 'Sikeresen jelentkeztél a nyereményjátékra! 🎉'
        : 'Már jelentkeztél erre a nyereményjátékra.';
      if (Number.isFinite(result.count) && result.count > 0) {
        const giveawayRow = await getGiveawayById(giveawayId).catch(() => null);
        const winnersCount = giveawayRow ? this.resolveWinnersCount(giveawayRow) : 1;
        const end = giveawayRow?.end_time ? ` Sorsolás: <t:${Math.floor(Number(giveawayRow.end_time) / 1000)}:R>.` : '';
        replyText += `\nMost **${result.count}** jelentkező van, az esélyed kb. **${formatChance(winnersCount / result.count)}**.${end} Sok szerencsét! 🍀`;
      }
      if (activity && standing) {
        replyText = result.status === 'joined'
          ? this.activity.joinedText(activity, standing)
          : this.activity.alreadyInText(activity, standing);
      }
      await this.finishEphemeral(interaction, replyText);

      if (result.status === 'joined') {
        this.scheduleRefresh(giveawayId, FAST_REFRESH_DELAY_MS);
      } else if (result.usedFallback) {
        this.scheduleRefresh(giveawayId, this.refreshDelayMs);
      }
    } catch (error) {
      this.emitWarn(`giveaway: join failed (${giveawayId}): ${error.message}`);
      await this.finishEphemeral(interaction, 'Hiba történt, próbáld újra később.');
    }
  }

  // A posztot mindig a friss adatbázis-állapotból építi újra. Visszatérés: 'ok' | 'rate_limited' | 'gone' | 'error'.
  async refreshMessage(giveawayId) {
    const giveaway = await getGiveawayById(giveawayId);
    if (!giveaway || !giveaway.message_id) {
      return 'gone';
    }

    const channel = await this.fetchChannel(giveaway.guild_id, giveaway.channel_id);
    if (!channel) {
      return 'gone';
    }

    let fetchError = null;
    const message = await channel.messages.fetch(giveaway.message_id).catch((error) => {
      fetchError = error;
      return null;
    });
    if (!message) {
      // A posztot törölték (pl. amíg a bot nem futott): a futó nyereményjáték ilyenkor sorsolás nélkül lezárul.
      // Csak a biztos „ismeretlen üzenet” hibánál; jogosultsági vagy hálózati hibánál nem.
      if (fetchError?.code === 10008 && giveaway.status === 'active') {
        await this.cancelGiveaway(giveawayId, { reason: 'missing' });
      }
      return 'gone';
    }

    const entriesCount = await getEntryCount(giveawayId);
    this.entryCounts.set(giveawayId, entriesCount);
    const activity = await this.activity.resolve(giveawayId);

    const hasAttachment = message.attachments?.size > 0;
    const [prizeInfo, recent] = await Promise.all([
      this.resolvePrizeInfo(giveaway),
      giveaway.status === 'active' ? listRecentEntries(giveawayId, 3).catch(() => []) : Promise.resolve([]),
    ]);
    const embed = this.buildEmbed(giveaway, {
      entriesCount, suppressImage: hasAttachment, activity, prizeInfo, recent,
    });
    const components = this.buildComponents(giveaway.id, giveaway.status !== 'active', activity);

    return this.editMessageBounded(channel.id, message.id, { embeds: [embed], components });
  }

  // Időkorlátos szerkesztés: a discord.js 429 esetén magától újrapróbál, de legfeljebb eddig.
  async editMessageBounded(channelId, messageId, { embeds, components }) {
    const signal = AbortSignal.timeout(this.editAttemptTimeoutMs);
    try {
      await this.client.rest.patch(Routes.channelMessage(channelId, messageId), {
        body: {
          embeds: embeds.map((embed) => (typeof embed.toJSON === 'function' ? embed.toJSON() : embed)),
          components: components.map((row) => (typeof row.toJSON === 'function' ? row.toJSON() : row)),
        },
        signal,
      });
      return 'ok';
    } catch (error) {
      if (signal.aborted) {
        return 'rate_limited';
      }
      if (error?.code === 10008 || error?.code === 10003) {
        return 'gone';
      }
      this.emitWarn(`giveaway: a poszt frissítése sikertelen (${messageId}): ${error.message}`);
      return 'error';
    }
  }

  // Egy nyereményjátékra egyszerre csak egy frissítés fut. Ha közben új jelentkezés jön, a futó kör után
  // még egy frissítés megy ki, mindig a legfrissebb számmal (nem épül sor a Discord felé).
  async runRefreshLoop(giveawayId) {
    const current = this.refreshLoops.get(giveawayId);
    if (current) {
      current.dirty = true;
      return;
    }
    const loop = { dirty: true };
    this.refreshLoops.set(giveawayId, loop);
    let failedRounds = 0;
    try {
      while (loop.dirty) {
        loop.dirty = false;
        const outcome = await this.refreshMessage(giveawayId).catch((error) => {
          this.emitWarn(`giveaway: frissítési hiba (${giveawayId}): ${error.message}`);
          return 'error';
        });
        if (outcome === 'rate_limited') {
          failedRounds += 1;
          if (failedRounds >= MAX_FAILED_EDIT_ROUNDS) {
            this.emitWarn(`giveaway: a poszt frissítését a Discord tartósan elutasítja (${giveawayId}), feladva.`);
            break;
          }
          loop.dirty = true;
          await sleep(this.editRetryPauseMs);
        } else if (loop.dirty) {
          failedRounds = 0;
          await sleep(EDIT_MIN_GAP_MS);
        }
      }
    } finally {
      this.refreshLoops.delete(giveawayId);
    }
  }

  async finalizeGiveaway(giveawayId) {
    return this.queueGiveawayTask(giveawayId, async () => {
      this.clearCompletion(giveawayId);
      const giveaway = await getGiveawayById(giveawayId);
      if (!giveaway || giveaway.status !== 'active') {
        return;
      }

      if (giveaway.end_time && giveaway.end_time > Date.now()) {
        return;
      }

      const entries = await listEntries(giveawayId);
      // Aktivitási nyereményjátéknál a jegyek súlyozzák a sorsolást, és a szerverről kilépettek kimaradnak.
      // (Ha a feltétel nem tölthető be, a lezárás hibával áll le, és a 30 mp-es ellenőrzés újrapróbálja.)
      const activity = await this.activity.resolve(giveawayId);
      let winnerIds;
      let draw = null;
      if (activity) {
        const final = await this.activity.close(giveawayId, entries);
        const present = await this.filterPresentEntries(giveaway.guild_id, entries);
        winnerIds = this.activity.pickWinners(final, present, this.resolveWinnersCount(giveaway));
        draw = { final, present, tickets: this.activity.ticketTotal(final, present) };
      } else {
        const winners = this.selectWinners(entries, this.resolveWinnersCount(giveaway));
        winnerIds = winners.map((entry) => entry.userId);
      }

      const update = await markGiveawayCompleted(giveawayId, {
        completedAt: Date.now(),
        winnerIds: winnerIds.length ? JSON.stringify(winnerIds) : null,
      });

      if (!update.changes) {
        return;
      }

      this.entryCounts.set(giveawayId, entries.length);
      this.clearRefresh(giveawayId);

      // A nyertest azonnal kihirdetjük. A poszt frissítése (gomb letiltása, nyertes kiírása) a háttérben
      // fut: egy közzétett üzenet szerkesztését a Discord percekig is visszatarthatja, erre nem várunk.
      const announceChannel = await this.fetchChannel(giveaway.guild_id, giveaway.channel_id);
      if (announceChannel) {
        const announcedWinners = winnerIds.length
          ? winnerIds.map((id) => `<@${id}>`).join(', ')
          : 'senki (nincs érvényes jelentkezés)';
        const drawNote = draw ? `\n-# ${draw.present.length} jogosult jelentkező · ${draw.tickets} jegy a sorsoláson` : '';
        const winnerCard = winnerIds.length ? await this.buildWinnerCard(giveaway, winnerIds, { entries, draw }) : null;
        const cheer = winnerIds.length ? ' Gratulálunk! 🎉' : '';
        await announceChannel.send({
          content: `🏆 **A nyereményjáték véget ért! Nyertes:** ${announcedWinners}${cheer}\n🎁 ${prizeLabel(giveaway.prize)}${drawNote}`,
          files: winnerCard ? [winnerCard] : [],
          allowedMentions: { users: winnerIds, roles: [], parse: [] },
        }).catch((error) => {
          this.emitWarn(`giveaway: nyertes kihirdetése sikertelen (${giveawayId}): ${error.message}`);
        });
      }
      this.scheduleRefresh(giveawayId, 0);

      const messageLink = formatGiveawayLink(giveaway.guild_id, giveaway.channel_id, giveaway.message_id);
      await this.notifyWinners(giveaway, winnerIds, messageLink).catch((error) => {
        this.emitWarn(`giveaway: a nyertes értesítése sikertelen (${giveawayId}): ${error.message}`);
      });
      const winnerLogText = joinMentions(
        winnerIds,
        'senki (nincs érvényes jelentkezés)',
      );
      await this.logGiveawayEvent({
        guildId: giveaway.guild_id,
        title: 'Nyereményjáték lezárva',
        color: 0xfbbf24,
        fields: [
          { name: 'ID', value: String(giveaway.id), inline: true },
          { name: 'Nyeremény', value: giveaway.prize || '-', inline: false },
          { name: 'Résztvevők', value: String(entries.length), inline: true },
          draw ? { name: 'Sorsoláson', value: `${draw.present.length} jogosult · ${draw.tickets} jegy${entries.length > draw.present.length ? ` · ${entries.length - draw.present.length} kilépett` : ''}`, inline: true } : null,
          { name: 'Nyertesek', value: winnerLogText, inline: false },
          draw && winnerIds.length
            ? { name: 'Nyertes állása', value: winnerIds.map((id) => `<@${id}>: ${this.activity.describeStanding(draw.final.standings[String(id)])}`).join('\n').slice(0, 1024), inline: false }
            : null,
          { name: 'Üzenet', value: messageLink ?? '-', inline: false },
        ],
      });
    });
  }

  // Üzenettörlés: ha egy futó nyereményjáték posztját törölték, a nyereményjáték azonnal, sorsolás és kihirdetés nélkül
  // lezárul (a tulajdonos kérése, 2026-11-01: a véletlenül elindított nyereményjáték így egyszerűen törölhető).
  async handlePostsDeleted(guildId, messageIds) {
    let cancelled = 0;
    for (const messageId of messageIds ?? []) {
      // eslint-disable-next-line no-await-in-loop
      const giveaway = await getGiveawayByMessage(String(guildId), String(messageId));
      if (!giveaway || !['active', 'pending'].includes(giveaway.status)) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      if (await this.cancelGiveaway(giveaway.id, { reason: 'deleted' })) {
        cancelled += 1;
      }
    }
    return cancelled;
  }

  // Visszavonás: 'cancelled' állapot, nincs sorsolás és kihirdetés, az időzítők leállnak, az aktivitási számlálás
  // megáll, és a #log-ba bekerül. Igaz, ha most vonta vissza.
  async cancelGiveaway(giveawayId, { reason = 'deleted' } = {}) {
    return this.queueGiveawayTask(giveawayId, async () => {
      const giveaway = await getGiveawayById(giveawayId);
      if (!giveaway || !['active', 'pending'].includes(giveaway.status)) {
        return false;
      }
      const update = await markGiveawayCancelled(giveawayId, Date.now());
      if (!update.changes) {
        return false;
      }
      this.clearCompletion(giveawayId);
      this.clearRefresh(giveawayId);
      await this.activity.cancel(giveawayId).catch((error) => {
        this.emitWarn(`giveaway: az aktivitási számlálás leállítása sikertelen (${giveawayId}): ${error.message}`);
      });
      const entries = await getEntryCount(giveawayId).catch(() => null);
      await this.logGiveawayEvent({
        guildId: giveaway.guild_id,
        title: 'Nyereményjáték törölve',
        description: reason === 'missing'
          ? 'A nyereményjáték posztja eltűnt (a bot leállása alatt törölték), ezért a bot sorsolás és kihirdetés nélkül lezárta.'
          : 'A nyereményjáték posztját törölték, ezért a bot sorsolás és kihirdetés nélkül lezárta.',
        color: 0x94a3b8,
        fields: [
          { name: 'ID', value: String(giveaway.id), inline: true },
          { name: 'Nyeremény', value: giveaway.prize || '-', inline: false },
          { name: 'Jelentkezők', value: entries === null ? '-' : String(entries), inline: true },
          { name: 'Szervezte', value: giveaway.created_by ? `<@${giveaway.created_by}>` : '-', inline: true },
        ],
      });
      return true;
    });
  }

  // A szerveren most futó aktivitási nyereményjáték (ha több is fut, a legutóbb indított), vagy null. A /event ezt mutatja.
  async findActiveActivityGiveaway(guildId) {
    const active = (await getActiveGiveaways())
      .filter((giveaway) => giveaway.status === 'active' && String(giveaway.guild_id) === String(guildId))
      .sort((left, right) => Number(right.id) - Number(left.id));
    for (const giveaway of active) {
      const activity = await this.activity.resolve(giveaway.id);
      if (activity && !activity.final) {
        return { giveaway, activity };
      }
    }
    return null;
  }

  // Újrasorsoláshoz: aktivitási nyereményjátéknál a jegyek szerint és csak a szerveren lévők közül.
  async drawWinners(giveaway, entries, winnersCount) {
    const activity = await this.activity.resolve(giveaway.id);
    if (!activity) {
      return this.selectWinners(entries, winnersCount).map((entry) => String(entry.userId));
    }
    const final = activity.final ?? await this.activity.close(giveaway.id, await listEntries(giveaway.id));
    const present = await this.filterPresentEntries(giveaway.guild_id, entries);
    return this.activity.pickWinners(final, present, winnersCount);
  }

  // A még a szerveren lévő jelentkezők. Ha a tag nem kérhető le (nem „ismeretlen tag” hiba), benne marad.
  async filterPresentEntries(guildId, entries) {
    const guild = this.client.guilds?.cache?.get(guildId)
      ?? await this.client.guilds?.fetch?.(guildId).catch(() => null)
      ?? null;
    if (!guild) {
      return entries;
    }
    const present = [];
    for (const entry of entries) {
      const userId = String(entry.userId);
      if (guild.members.cache.has(userId)) {
        present.push(entry);
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const member = await guild.members.fetch(userId).catch((error) => (error?.code === 10007 || error?.code === 10013 ? null : 'unknown'));
      if (member) {
        present.push(entry);
      }
    }
    return present;
  }

  selectWinners(entries, winnersCount = 1) {
    if (!entries || entries.length === 0) {
      return [];
    }

    const total = Math.max(1, Math.floor(winnersCount));
    const pool = entries.map((entry) => entry.userId);
    const shuffled = [...pool];

    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = crypto.randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const count = Math.min(total, shuffled.length);
    const winners = new Set(shuffled.slice(0, count));
    return entries.filter((entry) => winners.has(entry.userId));
  }

  resolveWinnersCount(giveaway) {
    const raw = giveaway?.winners_count ?? giveaway?.winnersCount ?? 1;
    return Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
  }

  parseGiveawayId(customId) {
    if (!customId || typeof customId !== 'string') {
      return null;
    }
    const parts = customId.split(':');
    if (parts.length < 3) {
      return null;
    }
    const id = Number.parseInt(parts[2], 10);
    return Number.isFinite(id) ? id : null;
  }

  parseWinnerIds(raw) {
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  scheduleRefresh(giveawayId, delayMs = this.refreshDelayMs) {
    // Ha épp fut egy frissítés, csak megjelöljük, hogy utána még egy kell.
    const loop = this.refreshLoops.get(giveawayId);
    if (loop) {
      loop.dirty = true;
      return;
    }

    const safeDelay = Number.isFinite(delayMs)
      ? Math.max(0, Math.floor(delayMs))
      : this.refreshDelayMs;
    const dueAt = Date.now() + safeDelay;
    const existing = this.refreshTimers.get(giveawayId);
    if (existing) {
      // A már ütemezett frissítést nem toljuk ki (sűrű jelentkezésnél különben sosem futna le),
      // csak előbbre hozzuk, ha a mostani kérés sürgősebb.
      if (existing.dueAt <= dueAt) {
        return;
      }
      clearTimeout(existing.timer);
    }

    const timer = setTimeout(() => {
      this.refreshTimers.delete(giveawayId);
      this.runRefreshLoop(giveawayId).catch(() => {});
    }, safeDelay);

    this.refreshTimers.set(giveawayId, { timer, dueAt });
  }

  clearRefresh(giveawayId) {
    const entry = this.refreshTimers.get(giveawayId);
    if (entry) {
      clearTimeout(entry.timer);
    }
    this.refreshTimers.delete(giveawayId);
  }

  scheduleCompletion(giveawayId, endTime) {
    if (!Number.isFinite(endTime)) {
      return;
    }

    // Csak a lejárati időzítőt cseréljük (az „utolsó esély” időzítője marad).
    const previous = this.finishTimers.get(giveawayId);
    if (previous) clearTimeout(previous);
    this.finishTimers.delete(giveawayId);
    const remaining = endTime - Date.now();
    if (remaining <= 0) {
      this.finalizeGiveaway(giveawayId).catch((error) => {
        this.emitWarn(`giveaway: finalize failed (${giveawayId}): ${error.message}`);
      });
      return;
    }

    const needsReschedule = remaining > MAX_TIMEOUT_MS;
    const delay = Math.min(remaining, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      this.finishTimers.delete(giveawayId);
      if (needsReschedule) {
        this.scheduleCompletion(giveawayId, endTime);
        return;
      }
      this.finalizeGiveaway(giveawayId).catch((error) => {
        this.emitWarn(`giveaway: finalize failed (${giveawayId}): ${error.message}`);
      });
    }, delay);

    this.finishTimers.set(giveawayId, timer);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  clearCompletion(giveawayId) {
    const timer = this.finishTimers.get(giveawayId);
    if (timer) {
      clearTimeout(timer);
    }
    this.finishTimers.delete(giveawayId);
    this.clearLastChance(giveawayId);
  }

  async queueGiveawayTask(giveawayId, task) {
    const key = String(giveawayId);
    const previous = this.giveawayLocks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    let stored = null;

    stored = next.finally(() => {
      if (this.giveawayLocks.get(key) === stored) {
        this.giveawayLocks.delete(key);
      }
    });
    this.giveawayLocks.set(key, stored);

    return next;
  }

  async runJoinDatabaseTask(giveawayId, task) {
    let attempt = 0;
    while (true) {
      try {
        return await this.queueGiveawayTask(giveawayId, task);
      } catch (error) {
        if (!isTransientDatabaseError(error) || attempt >= this.joinRetryCount) {
          throw error;
        }

        attempt += 1;
        const delayMs = this.joinRetryDelayMs * attempt;
        this.emitWarn(`giveaway: join retry (${giveawayId}) ${attempt}/${this.joinRetryCount}: ${error.message}`);
        await sleep(delayMs);
      }
    }
  }

  applyCooldown(key, cooldownMs) {
    const now = Date.now();
    const last = this.userCooldowns.get(key) ?? 0;
    if (now - last < cooldownMs) {
      return cooldownMs - (now - last);
    }
    this.userCooldowns.set(key, now);
    return 0;
  }

  pruneCooldowns() {
    const now = Date.now();
    for (const [key, last] of this.userCooldowns.entries()) {
      if (now - last > this.cooldownRetentionMs) {
        this.userCooldowns.delete(key);
      }
    }
  }

  async fetchChannel(guildId, channelId) {
    try {
      const guild = this.client.guilds.cache.get(guildId)
        ?? await this.client.guilds.fetch(guildId);
      return guild.channels.cache.get(channelId)
        ?? await guild.channels.fetch(channelId);
    } catch (error) {
      this.emitWarn(`giveaway: channel fetch failed (${channelId}): ${error.message}`);
      return null;
    }
  }

  async deferEphemeral(interaction) {
    if (interaction.deferred || interaction.replied) {
      return true;
    }
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return true;
    } catch (error) {
      this.emitWarn(`giveaway: interaction defer failed (${interaction?.customId ?? 'unknown'}): ${error.message}`);
      return false;
    }
  }

  async finishEphemeral(interaction, content) {
    const payload = { content, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content })
        .catch(() => interaction.followUp(payload).catch(() => {}));
      return;
    }
    await interaction.reply(payload).catch(() => {});
  }

  async replyEphemeral(interaction, content) {
    const payload = { content, flags: MessageFlags.Ephemeral };
    if (interaction.deferred) {
      await interaction.editReply({ content })
        .catch(() => interaction.followUp(payload).catch(() => {}));
      return;
    }
    if (interaction.replied) {
      await interaction.followUp(payload).catch(() => {});
      return;
    }
    await interaction.reply(payload).catch(() => {});
  }

  emitWarn(message) {
    if (this.client?.emit) {
      this.client.emit('warn', message);
    } else {
      console.warn(message);
    }
  }

  notePollSuccess() {
    this.lastTransientPollWarnAt = 0;
    this.suppressedTransientPollWarnings = 0;
  }

  handlePollError(error, phase = 'poll') {
    if (!isTransientDatabaseError(error)) {
      this.emitWarn(`giveaway: ${phase} error: ${error.message}`);
      return;
    }
    // A MySQL-szerver kiesését az adatbázis-modul jelzi összesítve; a következő lekérdezés úgyis újrapróbálja.
    if (isDatabaseUnavailableError(error)) {
      return;
    }

    const now = Date.now();
    if (this.lastTransientPollWarnAt && (now - this.lastTransientPollWarnAt) < this.transientPollWarnCooldownMs) {
      this.suppressedTransientPollWarnings += 1;
      return;
    }

    const suppressed = this.suppressedTransientPollWarnings;
    this.lastTransientPollWarnAt = now;
    this.suppressedTransientPollWarnings = 0;
    const suffix = suppressed > 0
      ? ` (az előző figyelmeztetés óta ${suppressed} hasonló hiba el lett nyomva)`
      : '';
    this.emitWarn(`giveaway: átmeneti adatbázis-kapcsolati hiba a(z) ${phase} közben: ${error.message}${suffix}`);
  }
}

module.exports = GiveawayManager;
