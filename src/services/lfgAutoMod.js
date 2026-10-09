// A csapatkereső rangjainak pingelését a Discord AutoMod-ja blokkolja KÜLDÉS ELŐTT: a begépelt „@Premier” és a kiválasztott
// (<@&azonosító>) rangemlítést is, így az értesítés ki sem megy, a tag pedig megkapja a figyelmeztetést.
//
// Miért AutoMod: a botok sima üzenetre nem küldhetnek „csak te látod” üzenetet (ilyen csak parancsra vagy gombra adott
// válasz lehet). Az AutoMod blokkoló üzenete viszont pontosan ez: a tag a szobában, közvetlenül küldés közben látja, csak ő,
// és az üzenet el sem megy, így törölni sem kell. A szűrő (teammateSearchRouter.js) tartalék marad arra, amit az AutoMod nem fog meg.
//
// Egy szabályt kezelünk (név alapján), a bot tartja rendben. A minták: a játékmódok nevei „@Név” alakban (kis- és nagybetűre és az
// ékezetek hiányára/keverésére érzéketlenül), valamint az összes védett rang nyers említése (<@&azonosító>). Az adminisztrátori szerepkörök
// mentesek (az Administrator / Szerver kezelése joggal bírókra az AutoMod amúgy sem vonatkozik). Az LFG_ROLE_MENTION_LOCK mód
// követi a ping-zárat (lfgRoleLock.js): soft és lock: a szabály létrejön és frissül; unlock: a szabály törlődik; off: nem nyúl semmihez.
const { AutoModerationActionType, AutoModerationRuleEventType, AutoModerationRuleTriggerType, PermissionFlagsBits } = require('discord.js');
const commandAccess = require('./commandAccess');

const RULE_NAME = 'Csapatkereső: rangok pingelése (a bot kezeli)';
// A Discord a blokkoló üzenetet legfeljebb 150 karakterre engedi.
const BLOCK_MESSAGE = 'A játékmódokat és a rangokat csak a /csapattárs paranccsal pingelheted: írd be, és válaszd ki a módot. Az üzeneted nem lett elküldve.';
const MAX_PATTERNS = 10;
const MAX_PATTERN_LENGTH = 260;
const MAX_EXEMPT_ROLES = 20;
const MIN_ROLE_NAME_LENGTH = 3;

// Rust-regex és JS közös, biztonságos escape (csak olyan karaktereket kell, amelyeket mindkettő megkövetel).
function escapeRegex(text) {
  return text.replace(/[\\.+*?()|[\]{}^$]/g, '\\$&');
}

function fold(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Az ékezetes magánhangzók csoportjai: a tagok gyakran félig ékezetesen írnak („@szarnysegéd”, „@versengö”), ezért az
// ékezetes nevekben minden magánhangzó a csoportjának bármelyik alakját elfogadja (a kis/nagybetűt a (?i) jelző kezeli).
const ACCENT_GROUPS = { a: 'aá', e: 'eé', i: 'ií', o: 'oóöő', u: 'uúüű' };

// Egy rangnév mintája. Csak az ékezetes nevekben (Versengő, Szárnysegéd) bővíti a magánhangzókat csoportokká.
function namePattern(name) {
  const plain = String(name).trim();
  if (plain.length < MIN_ROLE_NAME_LENGTH) return null;
  if (fold(plain) === plain) return escapeRegex(plain);
  return [...plain].map((char) => {
    const group = ACCENT_GROUPS[fold(char).toLowerCase()];
    return group ? `[${group}]` : escapeRegex(char);
  }).join('');
}

// A „@Név” minták: a név előtt nem lehet betű/szám (a „valaki@premier.hu” ne találjon), utána sem (a „@Premierleague” se).
// A Rust regex nem ismer lookaroundot, ezért a határ „fogyasztó” csoport; a felismeréshez ez elég.
const NAME_PREFIX = '(?i)(?:^|[^\\p{L}\\p{N}_])@(?:';
const NAME_SUFFIX = ')(?:$|[^\\p{L}\\p{N}])';
// A nyers rangemlítés: <@&azonosító>.
const ID_PREFIX = '<@&(?:';
const ID_SUFFIX = ')>';

// A váltakozó részeket mintákba csomagolja (egy minta legfeljebb 260 karakter). Visszaadja a mintákat darabszámmal és a kimaradtakat.
function pack(alternatives, prefix, suffix) {
  const base = prefix.length + suffix.length;
  const chunks = [];
  let current = [];
  let size = base;
  let dropped = 0;
  const flush = () => {
    if (current.length) chunks.push({ pattern: `${prefix}${current.join('|')}${suffix}`, count: current.length });
    current = [];
    size = base;
  };
  for (const alternative of alternatives) {
    if (base + alternative.length > MAX_PATTERN_LENGTH) {
      dropped += 1;
      continue;
    }
    if (current.length && size + 1 + alternative.length > MAX_PATTERN_LENGTH) flush();
    size += alternative.length + (current.length ? 1 : 0);
    current.push(alternative);
  }
  flush();
  return { chunks, dropped };
}

// `names`: a begépelhető „@Név” minták nevei (a játékmódok), `roleIds`: a védett rangok azonosítói (nyers említés).
// A nevek mintái vannak elöl; ha a 10 minta nem elég, a végéről marad ki. Visszaadja a mintákat és a kimaradt tételek számát.
function buildPatterns(names, roleIds = []) {
  const nameAlternatives = [];
  const seen = new Set();
  for (const name of names) {
    const pattern = namePattern(name);
    const key = fold(String(name).trim()).toLowerCase();
    if (pattern && !seen.has(key)) {
      seen.add(key);
      nameAlternatives.push(pattern);
    }
  }
  const idAlternatives = [...new Set(roleIds.map(String).filter((id) => /^\d+$/.test(id)))];

  const named = pack(nameAlternatives, NAME_PREFIX, NAME_SUFFIX);
  const ids = pack(idAlternatives, ID_PREFIX, ID_SUFFIX);
  const chunks = [...named.chunks, ...ids.chunks];
  const kept = chunks.slice(0, MAX_PATTERNS);
  const dropped = named.dropped + ids.dropped + chunks.slice(MAX_PATTERNS).reduce((sum, chunk) => sum + chunk.count, 0);
  return { patterns: kept.map((chunk) => chunk.pattern), dropped };
}

// Az adminisztrátori szerepkörök (a bot saját jogosultsági szintjei), amelyek mentesek a szabály alól.
function staffRoleIds(guild) {
  const sets = [
    commandAccess.STAFF_ROLE_IDS,
    commandAccess.ADMIN_ROLE_IDS,
    commandAccess.ADMIN_LEVEL_ROLE_IDS,
    commandAccess.FOADMIN_ROLE_IDS,
    commandAccess.PROBAIDOS_ADMIN_ROLE_IDS,
    commandAccess.OWNER_ONLY_ROLE_IDS,
    commandAccess.RENDSZERGAZDA_ROLE_IDS,
  ].filter(Boolean);
  const ids = new Set(sets.flatMap((set) => [...set]));
  return [...ids].filter((id) => guild.roles.cache.has(id)).slice(0, MAX_EXEMPT_ROLES);
}

function sameSet(a, b) {
  return a.length === b.length && a.every((value) => b.includes(value));
}

function isUpToDate(rule, desired) {
  const action = rule.actions?.[0];
  return rule.enabled === true
    && rule.actions?.length === 1
    && action?.type === AutoModerationActionType.BlockMessage
    && action?.metadata?.customMessage === BLOCK_MESSAGE
    && sameSet([...(rule.triggerMetadata?.regexPatterns ?? [])], desired.patterns)
    && sameSet([...(rule.exemptRoles?.keys?.() ?? [])], desired.exemptRoles);
}

// Rendben tartja a szabályt. Visszaad: { action, dropped }.
//   action: 'created' | 'updated' | 'unchanged' | 'deleted' | 'none' | 'skipped' | 'failed'
async function syncAutoModRule({ guild, roleNames, roleIds = [], mode }) {
  if (mode === 'off') return { action: 'none', dropped: 0 };

  const permissions = guild.members?.me?.permissions;
  if (!permissions?.has?.(PermissionFlagsBits.ManageGuild)) {
    return { action: 'skipped', dropped: 0, reason: 'a botnak „Szerver kezelése” jog kell az AutoMod-szabályhoz' };
  }

  try {
    const rules = await guild.autoModerationRules.fetch();
    const existing = rules.find((rule) => rule.name === RULE_NAME);

    if (mode === 'unlock') {
      if (!existing) return { action: 'none', dropped: 0 };
      await existing.delete('Csapatkereső: a rangok újra mindenkinek pingelhetők.');
      return { action: 'deleted', dropped: 0 };
    }

    const { patterns, dropped } = buildPatterns(roleNames, roleIds);
    if (!patterns.length) return { action: 'skipped', dropped, reason: 'nincs védett rang' };
    const desired = { patterns, exemptRoles: staffRoleIds(guild) };
    const options = {
      triggerMetadata: { regexPatterns: patterns },
      actions: [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: BLOCK_MESSAGE } }],
      enabled: true,
      exemptRoles: desired.exemptRoles,
      reason: 'Csapatkereső: a rangokat csak a /csapattárs paranccsal lehet pingelni.',
    };

    if (!existing) {
      await guild.autoModerationRules.create({
        name: RULE_NAME,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Keyword,
        ...options,
      });
      return { action: 'created', dropped };
    }
    if (isUpToDate(existing, desired)) return { action: 'unchanged', dropped };
    await existing.edit(options);
    return { action: 'updated', dropped };
  } catch (error) {
    return { action: 'failed', dropped: 0, reason: error.message };
  }
}

// Az `állapot` jelentéshez: létezik-e a szabály, be van-e kapcsolva, hány mintával.
async function describeAutoModRule(guild) {
  try {
    const rules = await guild.autoModerationRules.fetch();
    const rule = rules.find((item) => item.name === RULE_NAME);
    if (!rule) return { exists: false, enabled: false, patterns: 0 };
    return { exists: true, enabled: rule.enabled === true, patterns: rule.triggerMetadata?.regexPatterns?.length ?? 0 };
  } catch {
    return { exists: false, enabled: false, patterns: 0, unknown: true };
  }
}

module.exports = {
  BLOCK_MESSAGE,
  RULE_NAME,
  buildPatterns,
  describeAutoModRule,
  namePattern,
  staffRoleIds,
  syncAutoModRule,
};
