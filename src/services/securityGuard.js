// Biztonsági őr: automatikus védelem a csalók, a feltört fiókok és az NSFW-tartalom ellen.
//
// 1. Médiazár: a frissen belépett tagok (alapból az első 24 órában, a SZINT 5 alattiak) nem küldhetnek képet, GIF-et,
//    fájlt vagy linket. A bot törli, és egy magától eltűnő üzenetben elmondja, mikortól lehet.
// 2. Feltört fiók: ha valaki ugyanazt az üzenetet rövid időn belül több csatornába is elküldi, a bot mindet törli,
//    némítja a fiókot, és riasztja a moderátorokat.
// 3. Adathalász-linkek: két frissülő nyilvános lista, és a Steam-, Discord- és FACEIT-utánzó címek felismerése.
// 4. A régi kulcsszavas/linkes szűrő (index.js) döntései is naplózódnak; aki ismétel, rövid némítást kap.
// 5. MI-képellenőrzés (csak ha van ANTHROPIC_API_KEY): az új tagok képeit és GIF-jeit a Claude osztályozza.
//
// A komoly esetekről riasztás megy a moderátori csatornába, Némítás feloldása / Kirúgás / Kitiltás gombokkal; az
// apróbb esetek (médiazár, egyszeri spamtörlés) csak a naplócsatornába kerülnek. A konzolra csak valódi hiba megy.
const { domainToUnicode } = require('node:url');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  escapeMarkdown,
} = require('discord.js');
const { getProfileLevel } = require('../leveling');
const { STAFF_LEVELS, ensureMinimumStaffLevel } = require('./commandAccess');
const {
  clearTimeoutCases,
  closeActiveCases,
  createTimeoutCase,
  recordModerationAction,
} = require('./moderationService');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function envInt(name, fallback, min = 0) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) ? Math.max(min, value) : fallback;
}

function envBool(name, fallback) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return !['0', 'false', 'off', 'no', 'nem'].includes(raw);
}

function envList(name, fallback) {
  const raw = String(process.env[name] ?? '').trim();
  return raw ? raw.split(',').map((item) => item.trim()).filter(Boolean) : fallback;
}

function parseSnowflake(value) {
  const trimmed = String(value ?? '').trim();
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

const ENABLED = envBool('SECURITY_GUARD_ENABLED', true);
// A szerver Discord-beállításaiban megadott biztonsági riasztás-csatorna (config szoba); oda mennek az AutoMod-riasztások is.
const DEFAULT_ALERT_CHANNEL_ID = '1112092321673121792';
const MEDIA_LOCK_MS = envInt('SECURITY_MEDIA_LOCK_HOURS', 24) * HOUR_MS;
const TRUSTED_LEVEL = envInt('SECURITY_TRUSTED_LEVEL', 5, 1);
const SCAM_TIMEOUT_MS = envInt('SECURITY_SCAM_TIMEOUT_HOURS', 24, 1) * HOUR_MS;
const STRIKE_TIMEOUT_MS = envInt('SECURITY_STRIKE_TIMEOUT_MINUTES', 10, 1) * MINUTE_MS;
const STRIKE_WINDOW_MS = 10 * MINUTE_MS;
const SPAM_STRIKES = 3;
const MEDIA_LOCK_STRIKES = 4;
const DUPLICATE_WINDOW_MS = envInt('SECURITY_DUPLICATE_WINDOW_SECONDS', 60, 10) * 1000;
const DUPLICATE_CHANNELS = envInt('SECURITY_DUPLICATE_CHANNELS', 3, 2);
const FLOOD_WINDOW_MS = 30 * 1000;
const FLOOD_COUNT = 5;
const NOTICE_COOLDOWN_MS = 10 * MINUTE_MS;
const NOTICE_LIFETIME_MS = 15 * 1000;
const ACTIONED_GRACE_MS = 2 * MINUTE_MS;

const PHISHING_LIST_URLS = envList('SECURITY_PHISHING_LIST_URLS', [
  'https://phish.sinking.yachts/v2/all',
  'https://raw.githubusercontent.com/Discord-AntiScam/scam-links/main/list.txt',
]);
const PHISHING_REFRESH_MS = 6 * HOUR_MS;
const PHISHING_FETCH_TIMEOUT_MS = 30 * 1000;

const AI_ENABLED = envBool('SECURITY_AI_ENABLED', true);
const AI_MODEL = (process.env.SECURITY_AI_MODEL || 'claude-opus-5-5').trim();
const AI_EFFORT = (process.env.SECURITY_AI_EFFORT || 'low').trim();
const AI_WINDOW_MS = envInt('SECURITY_AI_WINDOW_DAYS', 7, 1) * 24 * HOUR_MS;
const AI_MAX_PER_HOUR = envInt('SECURITY_AI_MAX_PER_HOUR', 60, 1);
const AI_MAX_PER_USER_PER_HOUR = 10;
const AI_TIMEOUT_MS = 30 * 1000;
const AI_AUTH_BACKOFF_MS = HOUR_MS;
const AI_VERDICT_CACHE_MS = 24 * HOUR_MS;
const AI_IMAGE_MAX_SIDE = 1024;
const AI_IMAGES_PER_MESSAGE = 3;

const COLORS = { alert: 0xef4444, warn: 0xf59e0b, log: 0x64748b, resolved: 0x22c55e };
const BUTTON_PREFIX = 'secguard:';

// Valódi oldalak, amelyeket sem az utánzó-felismerés, sem a lista nem jelölhet meg.
const SAFE_HOSTS = [
  'discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.gift', 'discord.new',
  'steamcommunity.com', 'steampowered.com', 'steamstatic.com', 'steamusercontent.com', 'steam-chat.com',
  'faceit.com', 'youtube.com', 'youtu.be', 'twitch.tv', 'tenor.com', 'giphy.com', 'imgur.com', 'reddit.com',
  'x.com', 'twitter.com', 'instagram.com', 'tiktok.com', 'hltv.org', 'liquipedia.net', 'google.com', 'spotify.com',
  'csfloat.com', 'csgostash.com', 'counter-strike.net', 'valvesoftware.com', 'leetify.com', 'csstats.gg',
];

// Az utánzott márkák: a címke (a domain "neve" a végződés nélkül), a valódi domainjeik és a megengedett eltérés.
const PROTECTED_BRANDS = [
  { label: 'steamcommunity', hosts: ['steamcommunity.com'], distance: 2, anyLabel: true },
  { label: 'steampowered', hosts: ['steampowered.com'], distance: 2, anyLabel: true },
  { label: 'discord', hosts: ['discord.com', 'discord.gg', 'discordapp.com', 'discord.gift', 'discord.media', 'discord.new'], distance: 1 },
  { label: 'discordapp', hosts: ['discordapp.com', 'discordapp.net'], distance: 1 },
  { label: 'faceit', hosts: ['faceit.com'], distance: 1 },
];
const SCAM_WORDS = ['gift', 'nitro', 'free', 'promo', 'airdrop', 'claim', 'drop', 'reward', 'bonus', 'trade', 'giveaway', 'skins', 'case'];
const SECOND_LEVEL_SUFFIXES = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac']);

// Gyakori betű-utánzatok (cirill, görög, számjegyek) latin megfelelője.
const CONFUSABLES = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'i', к: 'k', м: 'm', т: 't', н: 'h',
  α: 'a', ο: 'o', ν: 'v', ρ: 'p', τ: 't', ι: 'i', κ: 'k',
  0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', l: 'i', '|': 'i', '!': 'i',
};

function normalizeLabel(label) {
  let value = String(label ?? '').toLowerCase();
  if (value.startsWith('xn--')) value = domainToUnicode(value) || value;
  value = value.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  // Előbb a betűpárok (rn → m, vv → w, cl → d), utána az egyes betűk: különben az l → i csere elrontaná a cl-t.
  value = value.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd');
  value = [...value].map((char) => CONFUSABLES[char] ?? char).join('');
  return value.replace(/[^a-z]/g, '');
}

function damerauLevenshtein(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

function hostMatches(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function registrableLabel(host) {
  const parts = host.split('.').filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  const secondLevel = parts[parts.length - 2];
  if (parts.length >= 3 && SECOND_LEVEL_SUFFIXES.has(secondLevel) && parts[parts.length - 1].length === 2) {
    return parts[parts.length - 3];
  }
  return secondLevel;
}

// Steam-, Discord- vagy FACEIT-utánzó cím? Visszaadja az utánzott márkát, vagy null-t.
function detectLookalike(host) {
  if (!host || hostMatches(host, SAFE_HOSTS)) return null;
  const label = normalizeLabel(registrableLabel(host));
  const allLabels = host.split('.').map(normalizeLabel);
  const hasScamWord = SCAM_WORDS.some((word) => label.includes(word));
  for (const brand of PROTECTED_BRANDS) {
    if (hostMatches(host, brand.hosts)) return null;
    if (label === brand.label) return brand.label;
    if (label.length >= 4 && Math.abs(label.length - brand.label.length) <= brand.distance
      && damerauLevenshtein(label, brand.label) <= brand.distance) {
      return brand.label;
    }
    if (label.includes(brand.label) && (brand.anyLabel || hasScamWord)) return brand.label;
    // steamcommunity.com.valami.ru: a márkanév aldomainként egy idegen domain előtt.
    if (brand.anyLabel && allLabels.slice(0, -2).includes(brand.label)) return brand.label;
  }
  return null;
}

function extractUrls(text) {
  return (String(text ?? '').match(/https?:\/\/[^\s<>()]+/gi) ?? []).map((raw) => raw.replace(/[),.]+$/, ''));
}

function hostnameOf(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return null;
  }
}

function messageText(message) {
  const parts = [message?.content ?? ''];
  for (const embed of message?.embeds ?? []) {
    parts.push(embed.url ?? '', embed.title ?? '', embed.description ?? '');
  }
  return parts.join(' ');
}

const DISCORD_INVITE_RE = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/[\w-]+/gi;

// Kép, GIF, fájl vagy link van az üzenetben? (A Discord-meghívókat a meghívó-szűrő kezeli, azokat itt nem nézzük.)
function hasMedia(message) {
  if ((message.attachments?.size ?? 0) > 0) return true;
  const withoutInvites = String(message.content ?? '').replace(DISCORD_INVITE_RE, '');
  return /https?:\/\//i.test(withoutInvites);
}

// Ugyanannak az üzenetnek a "lenyomata" a feltört-fiók felismeréshez: kisbetűs szöveg említések nélkül + csatolmányok.
function duplicateKey(message) {
  const text = String(message.content ?? '')
    .toLowerCase()
    .replace(/<[@#][!&]?\d+>/g, '')
    .replace(/[​-‏⁠﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const files = [...(message.attachments?.values() ?? [])].map((file) => `${file.name}:${file.size}`).join('|');
  if (!files && text.length < 12 && !/https?:\/\//.test(text)) return null;
  return `${text}#${files}`;
}

// A riasztásban a linkek ne legyenek kattinthatók (hxxp://pelda[.]com).
function defang(text) {
  return String(text ?? '').replace(/\bhttps?:\/\/([^\s/]+)/gi, (match, host) => `hxxp://${host.replace(/\./g, '[.]')}`);
}

function truncate(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function quoteBlock(text) {
  const clean = truncate(defang(text).replace(/```/g, 'ʼʼʼ'), 900).trim();
  return clean ? `\`\`\`\n${clean}\n\`\`\`` : '*(nincs szöveg)*';
}

function formatDuration(ms) {
  const hours = Math.round(ms / HOUR_MS);
  if (hours >= 1 && ms % HOUR_MS === 0) return hours === 24 ? '24 óra' : `${hours} óra`;
  return `${Math.round(ms / MINUTE_MS)} perc`;
}

function userLabel(user) {
  return `${escapeMarkdown(user?.tag ?? user?.username ?? 'ismeretlen')} (\`${user?.id ?? '?'}\`)`;
}

class PhishingList {
  constructor() {
    this.domains = new Set();
    this.loadedAt = 0;
    this.failures = 0;
    this.lastWarnAt = 0;
  }

  has(host) {
    if (!host || this.domains.size === 0) return false;
    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (this.domains.has(parts.slice(i).join('.'))) return true;
    }
    return false;
  }

  async refresh() {
    const next = new Set();
    let anySucceeded = false;
    for (const url of PHISHING_LIST_URLS) {
      try {
        const response = await fetch(url, {
          headers: { 'User-Agent': 'CS2HUN-Discord-Bot (biztonsagi szuro)', 'X-Identity': 'CS2HUN-Discord-Bot' },
          signal: AbortSignal.timeout(PHISHING_FETCH_TIMEOUT_MS),
        });
        if (!response.ok) continue;
        const text = await response.text();
        let entries;
        try {
          const parsed = JSON.parse(text);
          entries = Array.isArray(parsed) ? parsed : (parsed.domains ?? []);
        } catch {
          entries = text.split(/\r?\n/);
        }
        for (const entry of entries) {
          const host = String(entry ?? '').trim().toLowerCase().replace(/^\*\./, '').replace(/^www\./, '');
          if (host && host.includes('.') && !host.startsWith('#') && !hostMatches(host, SAFE_HOSTS)) next.add(host);
        }
        anySucceeded = true;
      } catch {
        // Egy forrás kiesése nem gond, a többi és a korábbi lista megmarad.
      }
    }
    if (anySucceeded && next.size > 0) {
      this.domains = next;
      this.loadedAt = Date.now();
      this.failures = 0;
      return;
    }
    this.failures += 1;
    if (this.failures >= 3 && Date.now() - this.lastWarnAt > PHISHING_REFRESH_MS) {
      this.lastWarnAt = Date.now();
      console.warn(`Biztonsági őr: az adathalász-lista ${this.failures}x egymás után nem frissült (${this.domains.size} cím van betöltve).`);
    }
  }
}

const AI_SYSTEM_PROMPT = `Egy magyar Counter-Strike 2 Discord-szerver képmoderátora vagy. Egy friss tag által küldött képet kapsz (ez lehet egy GIF első képkockája is). Döntsd el, melyik kategóriába tartozik:
- nsfw: pornográf vagy szexuálisan explicit tartalom, meztelenség.
- gore: valódi, véres erőszak, súlyos sérülés, holttest.
- scam: csalás: hamis nyereményjáték, ingyen skin, Nitro vagy kripto ígérete, QR-kód, bejelentkezésre vagy egy linkre csábító kép.
- safe: minden más, beleértve a játékbeli (CS2) erőszakot, a mémeket, a képernyőképeket és a durva, de nem explicit humort.
Ha bizonytalan vagy, a válasz safe. A reason egy rövid magyar mondat legyen, amely nem írja le részletesen a kép tartalmát.`;

const AI_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['safe', 'nsfw', 'gore', 'scam'] },
    reason: { type: 'string' },
  },
  required: ['verdict', 'reason'],
  additionalProperties: false,
};

const AI_VERDICT_LABELS = { nsfw: 'NSFW-tartalom', gore: 'véres, erőszakos tartalom', scam: 'csaló kép' };

class SecurityGuard {
  constructor(client, { guildId = null, isExempt = null, alertChannelId = null } = {}) {
    this.client = client;
    this.guildId = guildId;
    this.isExemptFn = typeof isExempt === 'function' ? isExempt : null;
    this.alertChannelId = parseSnowflake(process.env.SECURITY_ALERT_CHANNEL_ID) ?? alertChannelId ?? DEFAULT_ALERT_CHANNEL_ID;
    this.phishing = new PhishingList();
    this.recent = new Map(); // userId -> [{ key, channelId, messageId, at }]
    this.strikes = new Map(); // `${kind}:${userId}` -> [timestamp]
    this.notices = new Map(); // userId -> utolsó médiazár-figyelmeztetés ideje
    this.actioned = new Map(); // userId -> eddig az időpontig minden további üzenetét töröljük (feltört fiók)
    this.ai = { client: null, loadFailed: false, disabledUntil: 0, calls: [], perUser: new Map(), cache: new Map(), lastWarnAt: 0 };
    this.timers = [];
  }

  start() {
    if (!ENABLED || this.timers.length) return;
    this.phishing.refresh().catch(() => {});
    this.timers.push(setInterval(() => this.phishing.refresh().catch(() => {}), PHISHING_REFRESH_MS));
    this.timers.push(setInterval(() => this.sweep(), MINUTE_MS));
    for (const timer of this.timers) timer.unref?.();
  }

  sweep() {
    const now = Date.now();
    for (const [userId, entries] of this.recent) {
      const fresh = entries.filter((entry) => now - entry.at <= DUPLICATE_WINDOW_MS);
      if (fresh.length) this.recent.set(userId, fresh);
      else this.recent.delete(userId);
    }
    for (const [key, stamps] of this.strikes) {
      const fresh = stamps.filter((at) => now - at <= STRIKE_WINDOW_MS);
      if (fresh.length) this.strikes.set(key, fresh);
      else this.strikes.delete(key);
    }
    for (const [userId, at] of this.notices) if (now - at > NOTICE_COOLDOWN_MS) this.notices.delete(userId);
    for (const [userId, until] of this.actioned) if (now > until) this.actioned.delete(userId);
    for (const [key, entry] of this.ai.cache) if (now - entry.at > AI_VERDICT_CACHE_MS) this.ai.cache.delete(key);
    this.ai.calls = this.ai.calls.filter((at) => now - at <= HOUR_MS);
    for (const [userId, stamps] of this.ai.perUser) {
      const fresh = stamps.filter((at) => now - at <= HOUR_MS);
      if (fresh.length) this.ai.perUser.set(userId, fresh);
      else this.ai.perUser.delete(userId);
    }
  }

  isExempt(message) {
    const member = message.member;
    if (!member) return true;
    if (member.permissions?.has(PermissionFlagsBits.Administrator) || member.permissions?.has(PermissionFlagsBits.ManageMessages)) {
      return true;
    }
    return this.isExemptFn ? Boolean(this.isExemptFn(message)) : false;
  }

  // Új üzenet ellenőrzése. Ha a bot törölte (és nem kell tovább feldolgozni), { handled: true }.
  async inspectMessage(message, { legacyReason = null, isEdit = false } = {}) {
    if (!ENABLED || !message?.guild || message.author?.bot || !message.member) return { handled: false };
    if (this.guildId && message.guild.id !== this.guildId) return { handled: false };
    if (this.isExempt(message)) return { handled: false };

    const userId = message.author.id;
    // Egy már lefogott (feltört) fiók további üzenetei azonnal törlődnek, új riasztás nélkül.
    if ((this.actioned.get(userId) ?? 0) > Date.now()) {
      await this.deleteMessage(message, 'biztonsági őr: már lefogott fiók újabb üzenete');
      return { handled: true };
    }

    const phishingHit = this.findPhishing(message);
    if (phishingHit) {
      await this.handleScam(message, {
        title: 'Adathalász link',
        reason: phishingHit.brand
          ? `${phishingHit.brand}-utánzó cím: ${phishingHit.host}`
          : `ismert adathalász-cím: ${phishingHit.host}`,
        moderationReason: 'Adathalász link (biztonsági őr)',
      });
      return { handled: true };
    }

    if (!isEdit) {
      const duplicate = this.trackDuplicate(message);
      if (duplicate) {
        await this.handleHackedAccount(message, duplicate);
        return { handled: true };
      }
    }

    if (legacyReason) {
      await this.handleLegacySpam(message, legacyReason);
      return { handled: true };
    }

    if (hasMedia(message)) {
      const unlockAt = await this.mediaLockUntil(message.member);
      if (unlockAt) {
        await this.handleMediaLock(message, unlockAt);
        return { handled: true };
      }
      if (await this.isAiCandidate(message.member)) {
        this.scheduleAiCheck(message);
      }
    }
    return { handled: false };
  }

  // Szerkesztett üzenet: utólag beírt link, illetve a késve megérkező link-előnézet (GIF) ellenőrzése.
  async inspectMessageUpdate(oldMessage, newMessage) {
    if (!ENABLED || !newMessage || newMessage.partial || !newMessage.guild || newMessage.author?.bot) return;
    const contentChanged = oldMessage?.partial || (oldMessage?.content ?? '') !== (newMessage.content ?? '');
    if (contentChanged) {
      const result = await this.inspectMessage(newMessage, { isEdit: true });
      if (result.handled) return;
    }
    const embedsArrived = (oldMessage?.embeds?.length ?? 0) === 0 && (newMessage.embeds?.length ?? 0) > 0;
    if (embedsArrived && newMessage.member && !this.isExempt(newMessage) && await this.isAiCandidate(newMessage.member)) {
      this.scheduleAiCheck(newMessage, { embedsOnly: true });
    }
  }

  findPhishing(message) {
    for (const url of extractUrls(messageText(message))) {
      const host = hostnameOf(url);
      if (!host || hostMatches(host, SAFE_HOSTS)) continue;
      const brand = detectLookalike(host);
      if (brand) return { host, brand };
      if (this.phishing.has(host)) return { host, brand: null };
    }
    return null;
  }

  trackDuplicate(message) {
    const key = duplicateKey(message);
    if (!key) return null;
    const now = Date.now();
    const userId = message.author.id;
    const entries = (this.recent.get(userId) ?? []).filter((entry) => now - entry.at <= DUPLICATE_WINDOW_MS);
    entries.push({ key, channelId: message.channelId, messageId: message.id, at: now });
    if (entries.length > 30) entries.splice(0, entries.length - 30);
    this.recent.set(userId, entries);

    const same = entries.filter((entry) => entry.key === key);
    const channels = new Set(same.map((entry) => entry.channelId));
    if (channels.size >= DUPLICATE_CHANNELS) return { kind: 'cross', entries: same, channelCount: channels.size };
    const flood = same.filter((entry) => now - entry.at <= FLOOD_WINDOW_MS);
    if (flood.length >= FLOOD_COUNT) return { kind: 'flood', entries: flood, channelCount: channels.size };
    return null;
  }

  addStrike(kind, userId) {
    const key = `${kind}:${userId}`;
    const now = Date.now();
    const stamps = (this.strikes.get(key) ?? []).filter((at) => now - at <= STRIKE_WINDOW_MS);
    stamps.push(now);
    this.strikes.set(key, stamps);
    return stamps.length;
  }

  async mediaLockUntil(member) {
    if (!MEDIA_LOCK_MS || !member?.joinedTimestamp) return null;
    const unlockAt = member.joinedTimestamp + MEDIA_LOCK_MS;
    if (Date.now() >= unlockAt || member.premiumSinceTimestamp) return null;
    const level = await getProfileLevel(member.guild.id, member.id).catch(() => 0);
    return level >= TRUSTED_LEVEL ? null : unlockAt;
  }

  async isAiCandidate(member) {
    if (!AI_ENABLED || !String(process.env.ANTHROPIC_API_KEY ?? '').trim() || this.ai.loadFailed) return false;
    if (!member?.joinedTimestamp || Date.now() - member.joinedTimestamp > AI_WINDOW_MS || member.premiumSinceTimestamp) return false;
    const level = await getProfileLevel(member.guild.id, member.id).catch(() => 0);
    return level < TRUSTED_LEVEL;
  }

  // --- Intézkedések ---

  async timeoutMember(member, durationMs, reason, kind) {
    if (!member?.moderatable) return false;
    try {
      await member.timeout(durationMs, reason);
    } catch {
      return false;
    }
    await createTimeoutCase({
      guildId: member.guild.id,
      userId: member.id,
      moderatorId: this.client.user?.id ?? 'system',
      reason,
      durationMs,
      metadata: { source: 'security_guard', kind },
    }).catch(() => {});
    return true;
  }

  // Törlés a naplónak szóló indokkal: a log ugyanazt a "törölt üzenet" kártyát mutatja, a bot okával.
  async deleteMessage(message, reason) {
    this.client.logManager?.noteBotDeletion?.(message.id, reason);
    await message.delete().catch(() => {});
  }

  async handleScam(message, { title, reason, moderationReason }) {
    const member = message.member;
    await this.deleteMessage(message, `biztonsági őr: ${title.toLowerCase()} (${reason})`);
    this.actioned.set(message.author.id, Date.now() + ACTIONED_GRACE_MS);
    const muted = await this.timeoutMember(member, SCAM_TIMEOUT_MS, moderationReason, 'scam');
    if (muted) await this.dmCompromisedNotice(member, 'gyanús linket');
    await this.sendAlert({
      title,
      user: message.author,
      member,
      color: COLORS.alert,
      fields: [
        { name: 'Ok', value: reason },
        { name: 'Csatorna', value: `<#${message.channelId}>`, inline: true },
        { name: 'Intézkedés', value: muted ? `Törölve · némítva ${formatDuration(SCAM_TIMEOUT_MS)}` : 'Törölve (némítás nem sikerült)', inline: true },
        { name: 'Üzenet', value: quoteBlock(message.content) },
      ],
      actions: true,
    });
  }

  async handleHackedAccount(message, duplicate) {
    const member = message.member;
    const userId = message.author.id;
    this.actioned.set(userId, Date.now() + ACTIONED_GRACE_MS);
    this.recent.delete(userId);
    let deleted = 0;
    const isCross = duplicate.kind === 'cross';
    this.client.logManager?.noteBotDeletion?.(
      duplicate.entries.map((entry) => entry.messageId),
      isCross ? 'biztonsági őr: feltört fiók gyanúja (ugyanaz több csatornába)' : 'biztonsági őr: üzenet-áradat',
    );
    for (const entry of duplicate.entries) {
      const channel = this.client.channels.cache.get(entry.channelId);
      if (channel?.messages) {
        await channel.messages.delete(entry.messageId).then(() => { deleted += 1; }).catch(() => {});
      }
    }
    const durationMs = isCross ? SCAM_TIMEOUT_MS : STRIKE_TIMEOUT_MS;
    const reason = isCross ? 'Ugyanaz az üzenet több csatornába (feltört fiók gyanúja)' : 'Ismételt, egyforma üzenetek (flood)';
    const muted = await this.timeoutMember(member, durationMs, `${reason} – biztonsági őr`, isCross ? 'hacked' : 'flood');
    if (muted && isCross) await this.dmCompromisedNotice(member, 'ugyanazt az üzenetet több csatornába');
    await this.sendAlert({
      title: isCross ? 'Feltört fiók gyanúja' : 'Üzenet-áradat',
      user: message.author,
      member,
      color: isCross ? COLORS.alert : COLORS.warn,
      fields: [
        { name: 'Ok', value: isCross ? `Ugyanaz az üzenet ${duplicate.channelCount} csatornába, ${Math.round(DUPLICATE_WINDOW_MS / 1000)} másodpercen belül.` : `${duplicate.entries.length} egyforma üzenet fél percen belül.` },
        { name: 'Intézkedés', value: `${deleted} üzenet törölve${muted ? ` · némítva ${formatDuration(durationMs)}` : ' (némítás nem sikerült)'}`, inline: true },
        { name: 'Üzenet', value: quoteBlock(message.content || [...message.attachments.values()].map((file) => file.name).join(', ')) },
      ],
      actions: true,
    });
  }

  async handleLegacySpam(message, legacyReason) {
    const labels = { 'blocked-domain': 'tiltott link', 'keyword-promo': 'csalásra utaló kulcsszó linkkel vagy képpel', 'image-only': 'szöveg nélküli kép' };
    await this.deleteMessage(message, `spamszűrő: ${labels[legacyReason] ?? legacyReason}`);
    const strikes = this.addStrike('spam', message.author.id);
    if (strikes >= SPAM_STRIKES) {
      this.strikes.delete(`spam:${message.author.id}`);
      const muted = await this.timeoutMember(message.member, STRIKE_TIMEOUT_MS, 'Ismételt spam (biztonsági őr)', 'spam');
      await this.sendAlert({
        title: 'Ismételt spam',
        user: message.author,
        member: message.member,
        color: COLORS.warn,
        fields: [
          { name: 'Ok', value: `${SPAM_STRIKES} törölt üzenet ${Math.round(STRIKE_WINDOW_MS / MINUTE_MS)} percen belül (${labels[legacyReason] ?? legacyReason}).` },
          { name: 'Intézkedés', value: muted ? `Törölve · némítva ${formatDuration(STRIKE_TIMEOUT_MS)}` : 'Törölve (némítás nem sikerült)', inline: true },
          { name: 'Utolsó üzenet', value: quoteBlock(message.content) },
        ],
        actions: true,
      });
      return;
    }
  }

  async handleMediaLock(message, unlockAt) {
    const userId = message.author.id;
    await this.deleteMessage(message, `médiazár (friss tag, kép/link csak <t:${Math.floor(unlockAt / 1000)}:R> után)`);
    const strikes = this.addStrike('media', userId);
    if (strikes >= MEDIA_LOCK_STRIKES) {
      this.strikes.delete(`media:${userId}`);
      const muted = await this.timeoutMember(message.member, STRIKE_TIMEOUT_MS, 'Médiazár ismételt megkerülése (biztonsági őr)', 'media_lock');
      await this.sendAlert({
        title: 'Médiazár: ismételt próbálkozás',
        user: message.author,
        member: message.member,
        color: COLORS.warn,
        fields: [
          { name: 'Ok', value: `Friss tag, ${MEDIA_LOCK_STRIKES}x próbált képet, GIF-et vagy linket küldeni ${Math.round(STRIKE_WINDOW_MS / MINUTE_MS)} percen belül.` },
          { name: 'Intézkedés', value: muted ? `Törölve · némítva ${formatDuration(STRIKE_TIMEOUT_MS)}` : 'Törölve (némítás nem sikerült)', inline: true },
        ],
        actions: true,
      });
      return;
    }
    await this.sendMediaLockNotice(message, unlockAt);
  }

  async sendMediaLockNotice(message, unlockAt) {
    const userId = message.author.id;
    if (Date.now() - (this.notices.get(userId) ?? 0) < NOTICE_COOLDOWN_MS) return;
    this.notices.set(userId, Date.now());
    const notice = await message.channel.send({
      content: `${message.author}, az első napodon még nem küldhetsz képet, GIF-et vagy linket, <t:${Math.floor(unlockAt / 1000)}:R> már igen. Addig írj nyugodtan szövegesen! 🙂`,
      allowedMentions: { users: [userId] },
    }).catch(() => null);
    if (notice) setTimeout(() => notice.delete().catch(() => {}), NOTICE_LIFETIME_MS).unref?.();
  }

  async dmCompromisedNotice(member, what) {
    await member?.send([
      `A fiókodról ${what} küldtek a **${member.guild.name}** szerveren, ezért biztonsági okból ideiglenesen némítottunk.`,
      'Ha nem te voltál: változtasd meg a jelszavad, kapcsold be a kétlépcsős azonosítást, és nyiss ticketet a szerveren.',
    ].join('\n')).catch(() => {});
  }

  // --- MI-képellenőrzés ---

  collectImageUrls(message, { embedsOnly = false } = {}) {
    const urls = [];
    const withSize = (url, width, height) => {
      if (!url) return null;
      if (!width || !height || Math.max(width, height) <= AI_IMAGE_MAX_SIDE) return url;
      const scale = AI_IMAGE_MAX_SIDE / Math.max(width, height);
      const separator = url.includes('?') ? '&' : '?';
      return `${url}${separator}width=${Math.round(width * scale)}&height=${Math.round(height * scale)}`;
    };
    if (!embedsOnly) {
      for (const file of message.attachments?.values() ?? []) {
        if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.contentType ?? '')) continue;
        urls.push({ key: `att:${file.id}`, url: withSize(file.proxyURL || file.url, file.width, file.height) });
      }
    }
    for (const embed of message.embeds ?? []) {
      const media = embed.image ?? embed.thumbnail;
      const url = media?.proxyURL || media?.url;
      if (url) urls.push({ key: `emb:${(media.url || url).split('?')[0]}`, url: withSize(url, media.width, media.height) });
    }
    return urls.filter((entry) => entry.url).slice(0, AI_IMAGES_PER_MESSAGE);
  }

  scheduleAiCheck(message, options = {}) {
    const images = this.collectImageUrls(message, options);
    if (!images.length) return;
    this.runAiCheck(message, images).catch((error) => this.warnAi(error.message));
  }

  getAiClient() {
    if (this.ai.client) return this.ai.client;
    try {
      // Csak itt töltődik be, mint a hírfordításnál: ha a csomag hiányzik, a képellenőrzés kikapcsol.
      const sdk = require('@anthropic-ai/sdk');
      const Anthropic = sdk.default ?? sdk;
      this.ai.client = new Anthropic({ apiKey: String(process.env.ANTHROPIC_API_KEY).trim(), timeout: AI_TIMEOUT_MS, maxRetries: 1 });
      return this.ai.client;
    } catch (error) {
      this.ai.loadFailed = true;
      this.warnAi(`az @anthropic-ai/sdk nem tölthető be (${error.message})`);
      return null;
    }
  }

  warnAi(detail) {
    if (Date.now() - this.ai.lastWarnAt < HOUR_MS) return;
    this.ai.lastWarnAt = Date.now();
    console.warn(`Biztonsági őr: az MI-képellenőrzés nem sikerült (${detail}).`);
  }

  canSpendAi(userId) {
    const now = Date.now();
    if (now < this.ai.disabledUntil) return false;
    this.ai.calls = this.ai.calls.filter((at) => now - at <= HOUR_MS);
    const perUser = (this.ai.perUser.get(userId) ?? []).filter((at) => now - at <= HOUR_MS);
    if (this.ai.calls.length >= AI_MAX_PER_HOUR || perUser.length >= AI_MAX_PER_USER_PER_HOUR) return false;
    this.ai.calls.push(now);
    perUser.push(now);
    this.ai.perUser.set(userId, perUser);
    return true;
  }

  async classifyImage(url) {
    const client = this.getAiClient();
    if (!client) return null;
    let message;
    try {
      message = await client.beta.messages.create({
        model: AI_MODEL,
        max_tokens: 2048,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          effort: AI_EFFORT,
          format: { type: 'json_schema', schema: AI_OUTPUT_SCHEMA },
        },
        system: AI_SYSTEM_PROMPT,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'url', url } },
            { type: 'text', text: 'Osztályozd ezt a képet.' },
          ],
        }],
      });
    } catch (error) {
      const status = Number(error?.status ?? 0);
      if (status === 401 || status === 403) this.ai.disabledUntil = Date.now() + AI_AUTH_BACKOFF_MS;
      // Lejárt vagy túl nagy kép (400): nem hiba, egyszerűen kimarad.
      if (status !== 400) this.warnAi(status ? `HTTP ${status}` : error.message);
      return null;
    }
    // Elutasításnál vagy levágott válasznál nem döntünk: ilyenkor nincs automatikus büntetés.
    if (message.stop_reason !== 'end_turn') return null;
    const raw = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
    try {
      const parsed = JSON.parse(raw);
      return AI_OUTPUT_SCHEMA.properties.verdict.enum.includes(parsed.verdict) ? parsed : null;
    } catch {
      return null;
    }
  }

  async runAiCheck(message, images) {
    for (const image of images) {
      let verdict = this.ai.cache.get(image.key)?.verdict;
      if (!verdict) {
        if (!this.canSpendAi(message.author.id)) return;
        const result = await this.classifyImage(image.url);
        if (!result) continue;
        verdict = result;
        this.ai.cache.set(image.key, { verdict, at: Date.now() });
      }
      if (verdict.verdict === 'safe') continue;

      // Ha közben már törölték (pl. moderátor), nem büntetünk.
      const stillThere = await message.channel.messages.fetch(message.id).catch(() => null);
      if (!stillThere) return;
      const label = AI_VERDICT_LABELS[verdict.verdict] ?? verdict.verdict;
      await this.deleteMessage(stillThere, `MI-képellenőrzés: ${label}`);
      const member = message.member;
      const muted = await this.timeoutMember(member, SCAM_TIMEOUT_MS, `MI-képellenőrzés: ${label}`, `ai_${verdict.verdict}`);
      await this.sendAlert({
        title: `MI-képellenőrzés: ${label}`,
        user: message.author,
        member,
        color: COLORS.alert,
        fields: [
          { name: 'Ok', value: truncate(verdict.reason || label, 300) },
          { name: 'Csatorna', value: `<#${message.channelId}>`, inline: true },
          { name: 'Intézkedés', value: muted ? `Törölve · némítva ${formatDuration(SCAM_TIMEOUT_MS)}` : 'Törölve (némítás nem sikerült)', inline: true },
          { name: 'Megjegyzés', value: 'A képet a bot nem teszi ide. Ha tévedés volt, oldd fel a némítást.' },
        ],
        actions: true,
      });
      return;
    }
  }

  // --- Riasztás és napló ---

  async resolveChannel(channelId) {
    if (!channelId) return null;
    const channel = this.client.channels.cache.get(channelId) ?? await this.client.channels.fetch(channelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
  }

  buildActionRow(userId) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}unmute:${userId}`).setLabel('Némítás feloldása').setEmoji('🔊').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}kick:${userId}`).setLabel('Kirúgás').setEmoji('👢').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}ban:${userId}`).setLabel('Kitiltás').setEmoji('🔨').setStyle(ButtonStyle.Danger),
    );
  }

  async sendAlert({ title, user, member, color, fields, actions }) {
    const channel = await this.resolveChannel(this.alertChannelId);
    if (!channel) return;
    const joinedAt = member?.joinedTimestamp;
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`🛡️ ${title}`)
      .setThumbnail(user?.displayAvatarURL?.({ size: 128 }) ?? null)
      .addFields(
        { name: 'Felhasználó', value: userLabel(user), inline: true },
        {
          name: 'Fiók / csatlakozás',
          value: `<t:${Math.floor((user?.createdTimestamp ?? Date.now()) / 1000)}:R>${joinedAt ? ` / <t:${Math.floor(joinedAt / 1000)}:R>` : ''}`,
          inline: true,
        },
        ...fields.map((field) => ({ ...field, value: truncate(field.value, 1024) })),
      )
      .setTimestamp(new Date());
    await channel.send({
      content: `🛡️ **Biztonsági riasztás** · <@${user.id}>`,
      embeds: [embed],
      components: actions ? [this.buildActionRow(user.id)] : [],
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }


  // --- Gombok a riasztáson ---

  isGuardButton(customId) {
    return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
  }

  async handleButton(interaction) {
    const [, action, userId, alertMessageId] = interaction.customId.split(':');
    if (!/^\d{17,20}$/.test(userId ?? '')) return;

    if (action === 'cancel') {
      await interaction.update({ content: 'Megszakítva.', components: [] }).catch(() => {});
      return;
    }

    const needsBan = action === 'ban' || action === 'confirm-ban';
    const allowed = await ensureMinimumStaffLevel(
      interaction,
      needsBan ? STAFF_LEVELS.ADMIN : STAFF_LEVELS.PROBAIDOS_ADMIN,
      needsBan ? 'A kitiltáshoz admin jogosultság kell.' : 'Ehhez a művelethez moderátori jogosultság kell.',
    );
    if (!allowed) return;
    const requiredPermission = {
      unmute: PermissionFlagsBits.ModerateMembers,
      kick: PermissionFlagsBits.KickMembers,
      'confirm-kick': PermissionFlagsBits.KickMembers,
      ban: PermissionFlagsBits.BanMembers,
      'confirm-ban': PermissionFlagsBits.BanMembers,
    }[action];
    if (!requiredPermission) return;
    if (!interaction.memberPermissions?.has(requiredPermission)) {
      await interaction.reply({ content: 'Ehhez nincs meg a szükséges Discord-jogosultságod.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    // Kirúgás és kitiltás előtt megerősítés (csak a kattintó látja).
    if (action === 'kick' || action === 'ban') {
      const verb = action === 'kick' ? 'kirúgod' : 'kitiltod';
      await interaction.reply({
        content: `Biztosan ${verb} <@${userId}> tagot?${action === 'ban' ? ' Az elmúlt 24 óra üzenetei is törlődnek.' : ''}`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`${BUTTON_PREFIX}confirm-${action}:${userId}:${interaction.message.id}`)
            .setLabel(action === 'kick' ? 'Igen, kirúgom' : 'Igen, kitiltom')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}cancel:${userId}`).setLabel('Mégse').setStyle(ButtonStyle.Secondary),
        )],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      }).catch(() => {});
      return;
    }

    const guild = interaction.guild;
    const member = await guild.members.fetch(userId).catch(() => null);
    const moderatorId = interaction.user.id;
    // A naplóban a gombot megnyomó moderátor látszik végrehajtóként, nem a bot.
    this.client.logManager?.noteModeratorAction?.(userId, moderatorId);
    let result;

    if (action === 'unmute') {
      if (!member) result = { ok: false, text: 'A tag már nincs a szerveren.' };
      else if (!member.isCommunicationDisabled()) result = { ok: false, text: 'Ennél a tagnál nincs aktív némítás.' };
      else {
        await member.timeout(null, `Feloldva a biztonsági riasztásról (${interaction.user.tag})`).catch(() => {});
        await clearTimeoutCases({ guildId: guild.id, userId, moderatorId, reason: 'Feloldva a biztonsági riasztásról' }).catch(() => {});
        this.actioned.delete(userId);
        result = { ok: true, text: 'Némítás feloldva', label: '🔊 Némítás feloldva' };
      }
      await interaction.reply({ content: result.ok ? `✅ ${result.text}.` : result.text, flags: MessageFlags.Ephemeral }).catch(() => {});
      if (result.ok) await this.markAlertResolved(interaction.message, result.label, moderatorId);
      return;
    }

    if (action === 'confirm-kick') {
      if (!member) result = { ok: false, text: 'A tag már nincs a szerveren.' };
      else if (!member.kickable) result = { ok: false, text: 'A bot nem tudja kirúgni ezt a tagot (rangsor).' };
      else {
        const reason = `Kirúgva a biztonsági riasztásról (${interaction.user.tag})`;
        await member.send(`Kirúgtak a(z) **${guild.name}** szerverről biztonsági okból.`).catch(() => {});
        result = await member.kick(reason)
          .then(() => ({ ok: true, text: 'Tag kirúgva', label: '👢 Kirúgva' }))
          .catch((error) => ({ ok: false, text: `A kirúgás nem sikerült: ${error.message}` }));
        if (result.ok) {
          await recordModerationAction({ guildId: guild.id, userId, moderatorId, actionType: 'kick', reason, metadata: { source: 'security_guard' } }).catch(() => {});
        }
      }
    } else if (action === 'confirm-ban') {
      if (member && !member.bannable) result = { ok: false, text: 'A bot nem tudja kitiltani ezt a tagot (rangsor).' };
      else {
        const reason = `Kitiltva a biztonsági riasztásról (${interaction.user.tag})`;
        if (member) await member.send(`Kitiltottak a(z) **${guild.name}** szerverről biztonsági okból.`).catch(() => {});
        result = await guild.bans.create(userId, { reason, deleteMessageSeconds: 24 * 60 * 60 })
          .then(() => ({ ok: true, text: 'Tag kitiltva', label: '🔨 Kitiltva' }))
          .catch((error) => ({ ok: false, text: `A kitiltás nem sikerült: ${error.message}` }));
        if (result.ok) {
          await Promise.all(['warn', 'timeout'].map((actionType) => closeActiveCases({
            guildId: guild.id, userId, actionType, moderatorId, resolutionNote: 'Lezárva kitiltás miatt',
          }).catch(() => {})));
          await recordModerationAction({ guildId: guild.id, userId, moderatorId, actionType: 'ban', reason, metadata: { source: 'security_guard' } }).catch(() => {});
        }
      }
    }
    if (!result) return;

    await interaction.update({ content: result.ok ? `✅ ${result.text}.` : result.text, components: [] }).catch(() => {});
    if (result.ok && alertMessageId) {
      const alert = await interaction.channel?.messages?.fetch(alertMessageId).catch(() => null);
      if (alert) await this.markAlertResolved(alert, result.label, moderatorId);
    }
  }

  async markAlertResolved(alertMessage, label, moderatorId) {
    const original = alertMessage?.embeds?.[0];
    if (!original) return;
    const embed = EmbedBuilder.from(original)
      .setColor(COLORS.resolved)
      .addFields({ name: 'Moderátori döntés', value: `${label} · <@${moderatorId}> · <t:${Math.floor(Date.now() / 1000)}:R>` });
    await alertMessage.edit({ embeds: [embed], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

module.exports = {
  SecurityGuard,
  // Teszteléshez.
  detectLookalike,
  duplicateKey,
  hasMedia,
  defang,
  normalizeLabel,
};
