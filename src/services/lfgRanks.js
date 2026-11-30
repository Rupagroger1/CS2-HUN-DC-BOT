// A csapatkereső rangjai: a szerver Discord-bevezetőjéből (Onboarding) olvassuk be a játékmódokat és a hozzájuk
// tartozó rangosztályokat (Premier-sáv, Versengő rang, Szárnysegéd rang, Faceit-szint), ugyanabból a forrásból,
// amelyből a rangválasztó is dolgozik. Így ha az adminok a bevezetőben módosítanak, a csapatkereső is követi.
//
// Mit tud:
// - egy tag rangjának felismerése a rangjai alapján (a legmagasabb talált rang számít),
// - „hasonló rang” tartomány számítása (a kereső rangja körül), és a tartományba eső rangok listája,
// - ha a bevezető nem érhető el, tartalék rangosztályok (a Premier-sávok rangazonosítóival).
const { premierTier } = require('./premierTiers');

const MODE_KEYS = ['premier', 'versengo', 'szarnyseged', 'faceit', 'rush'];
// Rang nélküli módok (a CS2 Rush-nak nincs rangja): üres rangosztály, csak a módrang. A módrang a bevezető „Játékmódok”
// kérdéséből jön, vagy (ha ott még nincs) a beállításból (LfgRankDirectory.setModeRoles).
const UNRANKED_MODES = new Set(['rush']);

// A bevezető kérdéseinek azonosítói (ugyanazok, mint a rangválasztóban).
const PROMPT_IDS = {
  modes: '1113155020473499680',
  premier: '1160574685218607168',
  versengo: '1116691539171758192',
  szarnyseged: '1116691539419201670',
  faceit: '1268259939063955629',
};

// Ha egy kérdést az adminok újra létrehoztak (új azonosító), a címe alapján is megtaláljuk.
const TITLE_PATTERNS = {
  modes: /játékmód|jatekmod|mode/i,
  premier: /premier/i,
  versengo: /versengő|versengo|competitive|matchmaking/i,
  szarnyseged: /szárnysegéd|szarnyseged|wingman/i,
  faceit: /faceit/i,
  rush: /\brush\b/i,
};

// A „Játékmódok” kérdés opcióinak felismerése (melyik opció melyik módhoz tartozik).
const MODE_OPTION_PATTERNS = TITLE_PATTERNS;

const FALLBACK_MODE_ROLE_IDS = {
  premier: '1113153371721957397',
  versengo: '1392158515346280459',
  szarnyseged: '1392158592286855301',
  faceit: '1392158697333194833',
  rush: null,
};

const FALLBACK_PREMIER = [
  ['p1', '1 000 – 4 999', '1150393142042960042'],
  ['p2', '5 000 – 9 999', '1150394065649668128'],
  ['p3', '10 000 – 14 999', '1150394213494698044'],
  ['p4', '15 000 – 19 999', '1150394592638795898'],
  ['p5', '20 000 – 24 999', '1150394663958741122'],
  ['p6', '25 000 – 29 999', '1150395181187739690'],
  ['p7', '30 000 – 35 000', '1150394847149170749'],
];

const CS_RANK_NAMES = ['Silver', 'Gold Nova', 'Master Guardian', 'Legendary Eagle', 'Supreme', 'Global Elite'];

const CS_RANK_PATTERNS = [
  /silver|ezüst/i,
  /gold\s*nova|\bgn\b|arany/i,
  /master\s*guardian|\bmg\b/i,
  /legendary\s*eagle|\ble\b|\blem\b/i,
  /supreme|\bsmfc\b/i,
  /global\s*elite|\bge\b/i,
];

const FALLBACK_FACEIT_ELO = [
  '100 – 500', '501 – 750', '751 – 900', '901 – 1 050', '1 051 – 1 200',
  '1 201 – 1 350', '1 351 – 1 530', '1 531 – 1 750', '1 751 – 2 000', '2 001+',
];

// Hány rangnyira lehet a „hasonló” rang a keresőétől (felfelé és lefelé is).
const RANK_WINDOW = {
  premier: 1,
  versengo: 2,
  szarnyseged: 2,
  faceit: 2,
};

const SCOPES = ['similar', 'same', 'any'];

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').replace(/\s+([?!.,])/g, '$1').trim();
}

// „1,000-4,999” -> „1 000 – 4 999”: egységes, magyar számformátum.
function prettifyLabel(value) {
  return cleanText(value)
    .replace(/(\d),(\d{3})/g, '$1 $2')
    .replace(/(\d)\s*-\s*(\d)/g, '$1 – $2');
}

// A címke első száma: „1 000 – 4 999” -> 1000, „10. szint” -> 10. Nincs szám: null.
function parseLeadingNumber(label) {
  const match = String(label ?? '').match(/\d+(?:[\s ,.]\d{3})*/);
  if (!match) return null;
  const number = Number(match[0].replace(/[\s ,.]/g, ''));
  return Number.isFinite(number) ? number : null;
}

function emojiMarkdown(emoji) {
  if (!emoji) return null;
  if (emoji.id) return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
  return emoji.name ?? null;
}

// A bevezetőben hivatkozott emoji csak akkor használható, ha még létezik a szerveren.
function resolveEmoji(guild, rawEmoji) {
  if (!rawEmoji) return null;
  if (rawEmoji.id) {
    const existing = guild?.emojis?.cache?.get(rawEmoji.id);
    return existing ? { id: existing.id, name: existing.name, animated: Boolean(existing.animated) } : null;
  }
  return rawEmoji.name ? { name: rawEmoji.name } : null;
}

// A rangok sorrendje: számmal kezdődő címkék (Premier-sáv, Faceit-szint) szám szerint, a CS-rangok név szerint
// (Silver -> Global Elite), minden más esetben az adminok által beállított sorrendben.
function orderOptions(modeKey, options) {
  const withIndex = options.map((option, position) => ({ option, position }));

  if (modeKey === 'premier' || modeKey === 'faceit') {
    const numbers = options.map((option) => parseLeadingNumber(option.label));
    if (numbers.every((number) => number !== null)) {
      return withIndex
        .map((entry, i) => ({ ...entry, sortKey: numbers[i] }))
        .sort((a, b) => (a.sortKey - b.sortKey) || (a.position - b.position))
        .map((entry) => entry.option);
    }
  }

  if (modeKey === 'versengo' || modeKey === 'szarnyseged') {
    const ranks = options.map((option) => CS_RANK_PATTERNS.findIndex((pattern) => pattern.test(option.label)));
    if (ranks.every((rank) => rank >= 0)) {
      return withIndex
        .map((entry, i) => ({ ...entry, sortKey: ranks[i] }))
        .sort((a, b) => (a.sortKey - b.sortKey) || (a.position - b.position))
        .map((entry) => entry.option);
    }
  }

  return options;
}

function toLadder(options) {
  return options.map((option, index) => ({ ...option, index }));
}

function findPrompt(prompts, modeKey, usedIds) {
  const byId = prompts.find((prompt) => prompt.id === PROMPT_IDS[modeKey]);
  if (byId) return byId;
  const pattern = TITLE_PATTERNS[modeKey];
  return prompts.find((prompt) => !usedIds.has(prompt.id) && pattern.test(String(prompt.title ?? ''))) ?? null;
}

function buildLadderFromPrompt(guild, modeKey, prompt) {
  const knownRoles = guild?.roles?.cache;
  const options = [];
  for (const option of prompt.options ?? []) {
    const roleIds = (option.role_ids ?? []).map(String)
      .filter((id) => !knownRoles || knownRoles.size === 0 || knownRoles.has(id));
    // Szerepkör nélküli opció nem rang (pl. „Nem játszom”): nincs mit felismerni vagy pingelni.
    if (!roleIds.length) continue;
    const label = prettifyLabel(option.title).slice(0, 100);
    if (!label) continue;
    const emoji = resolveEmoji(guild, option.emoji);
    options.push({
      key: String(option.id),
      label,
      emoji: emojiMarkdown(emoji),
      emojiObject: emoji,
      roleIds,
    });
  }
  return toLadder(orderOptions(modeKey, options));
}

function buildFallbackLadder(modeKey) {
  if (UNRANKED_MODES.has(modeKey)) return [];
  if (modeKey === 'premier') {
    return toLadder(FALLBACK_PREMIER.map(([key, label, roleId]) => ({
      key, label, emoji: null, emojiObject: null, roleIds: [roleId],
    })));
  }
  if (modeKey === 'faceit') {
    return toLadder(FALLBACK_FACEIT_ELO.map((elo, i) => ({
      key: `f${i + 1}`, label: `${i + 1}. szint (${elo} ELO)`, emoji: null, emojiObject: null, roleIds: [],
    })));
  }
  return toLadder(CS_RANK_NAMES.map((name, i) => ({
    key: `c${i}`, label: name, emoji: null, emojiObject: null, roleIds: [],
  })));
}

function buildFallbackDirectory() {
  const modes = {};
  for (const modeKey of MODE_KEYS) {
    modes[modeKey] = {
      modeRoleId: FALLBACK_MODE_ROLE_IDS[modeKey],
      ladder: buildFallbackLadder(modeKey),
      fromOnboarding: false,
    };
  }
  return { source: 'fallback', fetchedAt: Date.now(), modes };
}

// Az Onboarding REST-válaszából épít rangosztályokat. A hiányzó kérdéseknél a tartalék érvényes.
function buildDirectoryFromOnboarding(guild, onboarding) {
  const prompts = Array.isArray(onboarding?.prompts) ? onboarding.prompts : [];
  const usedIds = new Set();
  const modesPrompt = findPrompt(prompts, 'modes', usedIds);
  if (modesPrompt) usedIds.add(modesPrompt.id);

  const modes = {};
  for (const modeKey of MODE_KEYS) {
    const prompt = UNRANKED_MODES.has(modeKey) ? null : findPrompt(prompts, modeKey, usedIds);
    if (prompt) usedIds.add(prompt.id);
    const ladder = prompt ? buildLadderFromPrompt(guild, modeKey, prompt) : [];

    let modeRoleId = FALLBACK_MODE_ROLE_IDS[modeKey];
    const modeOption = (modesPrompt?.options ?? []).find((option) => MODE_OPTION_PATTERNS[modeKey].test(String(option.title ?? '')));
    if (modeOption?.role_ids?.length) modeRoleId = String(modeOption.role_ids[0]);

    modes[modeKey] = {
      modeRoleId,
      ladder: ladder.length ? ladder : buildFallbackLadder(modeKey),
      fromOnboarding: ladder.length > 0,
    };
  }
  return { source: 'onboarding', fetchedAt: Date.now(), modes };
}

// A tag legmagasabb rangja a mód rangosztályában (vagy null). Egy opció akkor „megvan”, ha minden szerepköre rajta van.
function detectRank(member, ladder) {
  const roles = member?.roles?.cache;
  if (!roles || !Array.isArray(ladder)) return null;
  let best = null;
  for (const entry of ladder) {
    if (entry.roleIds.length && entry.roleIds.every((id) => roles.has(id))) best = entry;
  }
  return best;
}

function findEntryByKey(ladder, key) {
  return ladder.find((entry) => entry.key === key) ?? null;
}

// Faceit: a szint számából (1-10) a rangosztály megfelelő opciója.
function findEntryByNumber(ladder, number) {
  return ladder.find((entry) => parseLeadingNumber(entry.label) === Number(number)) ?? null;
}

// „10 000 – 14 999” és „20 000 – 24 999” együtt: „10 000 – 24 999” (a Premier-sávok egybeolvasztva).
const NUMERIC_BAND = /^(\d[\d\s]*)\s*–\s*(\d[\d\s]*\+?)$/;

function describeRange(entries) {
  if (!entries.length) return null;
  if (entries.length === 1) return entries[0].label;
  const first = entries[0].label;
  const last = entries[entries.length - 1].label;
  const firstBand = first.match(NUMERIC_BAND);
  const lastBand = last.match(NUMERIC_BAND);
  if (firstBand && lastBand) return `${firstBand[1].trim()} – ${lastBand[2].trim()}`;
  return `${first} – ${last}`;
}

// A keresett rang tartománya. Ismeretlen rangnál (nincs kiválasztva és nincs rangja) vagy „bármilyen” esetén a
// teljes rangosztály; ilyenkor a keresés nem rang szerint pingel és nem szűr.
function computeRange(modeKey, ladder, rankIndex, scope = 'similar') {
  const hasRank = Number.isInteger(rankIndex) && rankIndex >= 0 && rankIndex < ladder.length;
  const effectiveScope = !hasRank || !SCOPES.includes(scope) ? 'any' : scope;

  let lo = 0;
  let hi = ladder.length - 1;
  if (effectiveScope === 'same') {
    lo = rankIndex;
    hi = rankIndex;
  } else if (effectiveScope === 'similar') {
    const window = RANK_WINDOW[modeKey] ?? 1;
    lo = Math.max(0, rankIndex - window);
    hi = Math.min(ladder.length - 1, rankIndex + window);
  }

  const entries = ladder.slice(lo, hi + 1);
  const isEverything = lo === 0 && hi === ladder.length - 1;
  return {
    scope: effectiveScope,
    lo,
    hi,
    isEverything,
    keys: entries.map((entry) => entry.key),
    roleIds: [...new Set(entries.flatMap((entry) => entry.roleIds))],
    label: effectiveScope === 'any' || isEverything ? 'Bármilyen rang' : describeRange(entries),
    firstEmoji: entries[0]?.emoji ?? null,
    lastEmoji: entries[entries.length - 1]?.emoji ?? null,
  };
}

// A tag rangja benne van-e a keresett tartományban. A kulcsok alapján dönt, hogy a bevezető későbbi módosítása
// (új sorrend) ne rontsa el a már kiírt keresést.
function isRankInRange(range, rank) {
  if (!range || range.scope === 'any' || range.isEverything || !rank) return true;
  return range.keys.includes(rank.key);
}

class LfgRankDirectory {
  constructor(client, options = {}) {
    this.client = client;
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
    this.fallbackTtlMs = options.fallbackTtlMs ?? 60 * 1000;
    this.cache = new Map(); // guildId -> { value, expiresAt }
    this.pending = new Map(); // guildId -> Promise
    // A Premier rangtábla-emojik (premierPlates.js, sáv kulcsa -> { id, name, markdown }): ha megvannak, a Premier rangok
    // emojija ezek lesznek a bevezető egyszínű körei helyett (2026-11-29).
    this.premierPlates = new Map();
    // A bevezetőben (még) nem szereplő módrangok (mód -> rangazonosító), pl. a Rush az /admin rush-beallitas után.
    this.modeRoles = new Map();
  }

  setModeRoles(roles) {
    this.modeRoles = new Map(Object.entries(roles ?? {}).filter(([, roleId]) => /^\d{5,25}$/.test(String(roleId ?? ''))).map(([key, roleId]) => [key, String(roleId)]));
    for (const { value } of this.cache.values()) this.decorate(value);
  }

  setPremierPlates(plates) {
    this.premierPlates = plates instanceof Map ? plates : new Map();
    for (const { value } of this.cache.values()) this.decorate(value);
  }

  // A Premier rangok emojija a rangtábla (a címke első számából számolt sáv szerint), ha van.
  decorate(directory) {
    for (const [modeKey, roleId] of this.modeRoles) {
      const mode = directory?.modes?.[modeKey];
      if (mode && !mode.modeRoleId) mode.modeRoleId = roleId;
    }
    const ladder = directory?.modes?.premier?.ladder;
    if (!this.premierPlates.size || !Array.isArray(ladder)) return directory;
    for (const entry of ladder) {
      const plate = this.premierPlates.get(premierTier(entry.label)?.key);
      if (!plate) continue;
      entry.emoji = plate.markdown;
      entry.emojiObject = { id: plate.id, name: plate.name, animated: false };
    }
    return directory;
  }

  invalidate(guildId = null) {
    if (guildId) this.cache.delete(guildId);
    else this.cache.clear();
  }

  async refresh(guild) {
    if (this.pending.has(guild.id)) return this.pending.get(guild.id);
    const task = (async () => {
      try {
        const onboarding = await this.client.rest.get(`/guilds/${guild.id}/onboarding`);
        const value = this.decorate(buildDirectoryFromOnboarding(guild, onboarding));
        this.cache.set(guild.id, { value, expiresAt: Date.now() + this.ttlMs });
        return value;
      } catch (error) {
        console.warn(`Csapatkereső: a rangok (Onboarding) betöltése sikertelen, tartalék rangok: ${error.message}`);
        const previous = this.cache.get(guild.id)?.value;
        const value = previous ?? this.decorate(buildFallbackDirectory());
        this.cache.set(guild.id, { value, expiresAt: Date.now() + this.fallbackTtlMs });
        return value;
      } finally {
        this.pending.delete(guild.id);
      }
    })();
    this.pending.set(guild.id, task);
    return task;
  }

  // Gyors válasz: friss cache-ből azonnal, régi cache-ből is azonnal (a háttérben frissül), különben vár egy
  // keveset, és ha lassú a Discord, a tartalék rangokkal válaszol (a modal 3 másodpercen belül meg kell nyíljon).
  async get(guild, { waitMs = 1500 } = {}) {
    const cached = this.cache.get(guild.id);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (cached) {
      this.refresh(guild).catch(() => {});
      return cached.value;
    }
    const refreshing = this.refresh(guild);
    const timeout = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), waitMs);
      timer.unref?.();
    });
    return (await Promise.race([refreshing, timeout])) ?? this.decorate(buildFallbackDirectory());
  }
}

module.exports = {
  MODE_KEYS,
  UNRANKED_MODES,
  PROMPT_IDS,
  RANK_WINDOW,
  SCOPES,
  LfgRankDirectory,
  buildDirectoryFromOnboarding,
  buildFallbackDirectory,
  computeRange,
  detectRank,
  describeRange,
  findEntryByKey,
  findEntryByNumber,
  isRankInRange,
  orderOptions,
  parseLeadingNumber,
  prettifyLabel,
};
