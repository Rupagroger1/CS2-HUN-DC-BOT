// A szerver AutoMod-szabályainak alapbeállítása: egy helyen, átláthatóan, ellenőrizhetően.
//
// Használat:
//   node scripts/automod-baseline.js                       szárazfutás: kiírja, mi változna (nem ír semmit)
//   node scripts/automod-baseline.js --apply               alkalmazza (előtte mentést készít a mostani állapotról), majd visszaellenőrzi
//   node scripts/automod-baseline.js --restore <fájl>      visszaállítja a megadott mentést
//
// A bot saját szabályát („Csapatkereső: rangok pingelése (a bot kezeli)”, lfgAutoMod.js) nem bántja. A moderátor-szerepkörök
// (FőAdmin, Admin, Próbaidős Admin) mentesek a szabályok alól; a riasztások a szerver biztonsági riasztás-csatornájába mennek.
// A szkript többször is futtatható: ami már megegyezik, azt nem módosítja; a kézzel hozzáadott mentes csatornákat megtartja.
//
// A Discord korlátai (ezeket a szkript futás előtt ellenőrzi): kulcsszó-szabályból legfeljebb 6, kulcsszavanként legfeljebb 60 karakter
// és 1000 szó, 10 regex egyenként 260 karakterig (Rust-szintaxis, nincs lookaround), 150 karakteres blokkoló üzenet, 20 mentes rang.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const API = 'https://discord.com/api/v10';
const BOT_RULE_PREFIX = 'Csapatkereső:';
const STAFF_ROLE_NAMES = ['FőAdmin', 'Admin', 'Próbaidős Admin'];

const TRIGGER = { KEYWORD: 1, SPAM: 3, KEYWORD_PRESET: 4, MENTION_SPAM: 5, MEMBER_PROFILE: 6 };
const ACTION = { BLOCK_MESSAGE: 1, ALERT: 2, TIMEOUT: 3, BLOCK_MEMBER_INTERACTION: 4 };
const EVENT = { MESSAGE_SEND: 1, MEMBER_UPDATE: 2 };
const PRESET = { PROFANITY: 1, SEXUAL_CONTENT: 2, SLURS: 3 };

const LIMITS = { keyword: 60, keywords: 1000, regex: 260, regexes: 10, allow: 100, message: 150, exemptRoles: 20 };
const MENTION_LIMIT = 5;
const MENTION_TIMEOUT_SECONDS = 10 * 60;

// --- Egyéni szavak: csak az egyértelmű, súlyos esetek (gyermekbántalmazás, nácizmus, súlyos sértések, öngyilkosságra buzdítás).
// A hétköznapi káromkodást a szerver szándékosan nem tiltja. A wildcard (*) a szó végét/elejét engedi; ékezetes és ékezet nélküli alak is kell.
const BLOCKED_WORDS = [
  'childporn', 'childporno', 'child porn', 'cp', 'gyerekporesz', 'gyermekporno', 'gyerekporno', 'gyerekporn*', 'gyermekporn*',
  'hitler*', 'náci', 'nazi', 'neonáci', 'neonazi', 'sieg heil',
  'kurva anyád*', 'kurva anyad*', 'kurvaanyád*', 'kurvaanyad*', 'kurva anyátok*', 'kurva anyatok*', 'kurvaanyátok*', 'kurvaanyatok*',
  'buzi', 'buzik',
  'kys', 'kill yourself', 'öld meg magad', 'old meg magad',
];

// --- Tagprofilok (név, becenév, bemutatkozás): gyűlölet, súlyos sértés, a vezetők megszemélyesítése, átverés-kifejezések.
// A találat a tag interakcióit tiltja, amíg át nem írja a profilját.
const PROFILE_WORDS = [
  'hitler*', 'náci', 'nazi', 'neonáci', 'neonazi', 'sieg heil', '1488', 'kurva', 'buzi', 'cigany', 'cigány', 'pedofil', 'pedo', 'childporn',
  'nigger', 'nigga', 'faggot',
  'tulajdonos', 'főadmin', 'foadmin', 'fõadmin', 'moderátor', 'moderator', 'discord staff', 'cs2hun admin', 'cs2 hun admin',
  'free nitro', 'nitro gift', 'airdrop', 'onlyfans',
];

// --- Átverések és gyanús linkek. A Steam-/Discord-/FACEIT-utánzó címeket a bot biztonsági őre (securityGuard.js) is felismeri, de csak az
// üzenet után; az AutoMod küldés előtt blokkol. A Steam csereajánlat-linkek (steamcommunity.com/tradeoffer) szándékosan NINCSenek tiltva
// (a #csereajánlatok csatorna ezekből él), és a steamgifts.com is létező, jogos oldal.
const SCAM_KEYWORDS = [
  // IP-naplózók (a link megnyitójának címét lopják)
  '*grabify*', '*iplogger*', '*ipgrabber*', '*2no.co*', '*yip.su*', '*blasze*', '*ps3cfw.com*', '*bmwforum.co*', '*quickmessage.io*',
  '*spottyfly.com*', '*stopify.co*', '*leancoding.co*', '*freegiftcards.co*', '*joinmy.site*', '*curiouscat.club*', '*catsnthings.fun*',
  // utánzó címek (elgépelt Steam / Discord / Nitro)
  '*steamcommunnity*', '*steamcomrnunity*', '*steamcommunlty*', '*steamcornmunity*', '*steamcommuniity*', '*steamcomunity*',
  '*stearncommunity*', '*steamcommunitly*', '*steamcommuntiy*', '*steam-community*',
  '*discordnitro*', '*discord-nitro*', '*discordgift*', '*discord-gift*', '*nitrogift*', '*nitro-gift*',
  '*dlscord*', '*discorcl*', '*disc0rd*', '*d1scord*', '*discorrd*',
];
const SCAM_REGEXES = [
  String.raw`(?i)\b(?:free|ingyen(?:es)?)\W+(?:discord\W+)?nitro\b`,
  String.raw`(?i)\bnitro\W+(?:gift|giveaway|ingyen\w*)\b`,
  String.raw`(?i)\bclaim\W+(?:your\W+)?(?:gift|reward|prize|nitro|skins?)\b`,
  String.raw`(?i)\b(?:airdrop|seed\W+phrase|metamask|wallet\W*connect)\b`,
  String.raw`(?i)\b(?:only\W*fans|nudes)\b`,
  // URL-rövidítők: a csalók a valódi címet rejtik el velük
  String.raw`(?i)\b(?:bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|t\.ly|rb\.gy|shorturl\.at|tiny\.cc|ow\.ly|buff\.ly|rebrand\.ly|goo\.gl|v\.gd|clck\.ru)/`,
];

// A szabályok leírása. `match`: hogyan találjuk meg a már meglévő szabályt (név vagy az egyedi típus), `body`: a kívánt állapot.
function buildBaseline({ staffRoleIds, alertChannelId }) {
  const block = (message) => ({ type: ACTION.BLOCK_MESSAGE, metadata: { custom_message: message } });
  const alert = () => ({ type: ACTION.ALERT, metadata: { channel_id: alertChannelId } });
  const exempt = [...staffRoleIds];
  return [
    {
      key: 'spam',
      match: { triggerType: TRIGGER.SPAM, singleton: true },
      create: { event_type: EVENT.MESSAGE_SEND, trigger_type: TRIGGER.SPAM },
      body: {
        name: 'Kéretlennek tűnő tartalmak letiltása',
        trigger_metadata: {},
        actions: [block('Az üzeneted spamnek tűnik, ezért nem lett elküldve.')],
        exempt_roles: exempt,
      },
    },
    {
      key: 'preset',
      match: { triggerType: TRIGGER.KEYWORD_PRESET, singleton: true },
      create: { event_type: EVENT.MESSAGE_SEND, trigger_type: TRIGGER.KEYWORD_PRESET },
      body: {
        name: 'Gyakran megjelölt szavak letiltása',
        trigger_metadata: { presets: [PRESET.PROFANITY, PRESET.SEXUAL_CONTENT, PRESET.SLURS], allow_list: [] },
        actions: [block('Az üzenet tiltott szavakat tartalmaz, ezért nem lett elküldve.')],
        exempt_roles: exempt,
      },
    },
    {
      key: 'words',
      match: { triggerType: TRIGGER.KEYWORD, names: ['Egyéni szavak letiltása'] },
      create: { event_type: EVENT.MESSAGE_SEND, trigger_type: TRIGGER.KEYWORD },
      body: {
        name: 'Egyéni szavak letiltása',
        trigger_metadata: { keyword_filter: BLOCKED_WORDS, regex_patterns: [], allow_list: [] },
        actions: [block('Ez a kifejezés nem engedélyezett a szerveren, ezért az üzeneted nem lett elküldve.')],
        exempt_roles: exempt,
      },
    },
    {
      key: 'scam',
      match: { triggerType: TRIGGER.KEYWORD, names: ['Átverések és gyanús linkek'] },
      create: { event_type: EVENT.MESSAGE_SEND, trigger_type: TRIGGER.KEYWORD },
      body: {
        name: 'Átverések és gyanús linkek',
        trigger_metadata: { keyword_filter: SCAM_KEYWORDS, regex_patterns: SCAM_REGEXES, allow_list: [] },
        actions: [block('Gyanús vagy tiltott link/tartalom, az üzeneted nem lett elküldve. Ha tévedés, nyiss ticketet.'), alert()],
        exempt_roles: exempt,
      },
    },
    {
      key: 'mentions',
      match: { triggerType: TRIGGER.MENTION_SPAM, singleton: true },
      create: { event_type: EVENT.MESSAGE_SEND, trigger_type: TRIGGER.MENTION_SPAM },
      body: {
        name: 'Tömeges említések letiltása',
        trigger_metadata: { mention_total_limit: MENTION_LIMIT, mention_raid_protection_enabled: true },
        actions: [
          block(`Túl sok említés egy üzenetben (legfeljebb ${MENTION_LIMIT}), ezért nem lett elküldve.`),
          alert(),
          { type: ACTION.TIMEOUT, metadata: { duration_seconds: MENTION_TIMEOUT_SECONDS } },
        ],
        exempt_roles: exempt,
      },
    },
    {
      key: 'profile',
      match: { triggerType: TRIGGER.MEMBER_PROFILE, singleton: true },
      create: { event_type: EVENT.MEMBER_UPDATE, trigger_type: TRIGGER.MEMBER_PROFILE },
      body: {
        name: 'Szavak letiltása a tagprofilokban',
        trigger_metadata: { keyword_filter: PROFILE_WORDS, regex_patterns: [], allow_list: [] },
        actions: [{ type: ACTION.BLOCK_MEMBER_INTERACTION, metadata: {} }, alert()],
        exempt_roles: exempt,
      },
    },
  ];
}

// A Discord korlátainak ellenőrzése: hibás beállítás ne jusson el az API-ig.
function validateBaseline(baseline) {
  const problems = [];
  for (const spec of baseline) {
    const { body } = spec;
    const label = body.name;
    const meta = body.trigger_metadata ?? {};
    const keywords = meta.keyword_filter ?? [];
    if (keywords.length > LIMITS.keywords) problems.push(`${label}: ${keywords.length} kulcsszó (legfeljebb ${LIMITS.keywords})`);
    for (const word of keywords) if (word.length > LIMITS.keyword) problems.push(`${label}: túl hosszú kulcsszó: ${word}`);
    if (new Set(keywords.map((word) => word.toLowerCase())).size !== keywords.length) problems.push(`${label}: ismétlődő kulcsszó`);
    const regexes = meta.regex_patterns ?? [];
    if (regexes.length > LIMITS.regexes) problems.push(`${label}: ${regexes.length} regex (legfeljebb ${LIMITS.regexes})`);
    for (const pattern of regexes) if (pattern.length > LIMITS.regex) problems.push(`${label}: túl hosszú regex (${pattern.length})`);
    if ((meta.allow_list ?? []).length > LIMITS.allow && spec.match.triggerType === TRIGGER.KEYWORD) problems.push(`${label}: túl sok engedélyezett szó`);
    for (const action of body.actions) {
      const message = action.metadata?.custom_message;
      if (message && message.length > LIMITS.message) problems.push(`${label}: a blokkoló üzenet ${message.length} karakter (legfeljebb ${LIMITS.message})`);
    }
    if (body.exempt_roles.length > LIMITS.exemptRoles) problems.push(`${label}: túl sok mentes rang`);
  }
  const keywordRules = baseline.filter((spec) => spec.match.triggerType === TRIGGER.KEYWORD).length;
  if (keywordRules > 5) problems.push(`túl sok kulcsszó-szabály (${keywordRules}); a Discord legfeljebb 6-ot enged, ebből 1-et a bot használ`);
  return problems;
}

const sorted = (list) => [...(list ?? [])].map(String).sort();

// Összehasonlítható alak: csak az számít, amit a szkript beállít.
function normalize(rule, triggerType = rule.trigger_type) {
  const meta = rule.trigger_metadata ?? {};
  const trigger = {};
  if (triggerType === TRIGGER.KEYWORD || triggerType === TRIGGER.MEMBER_PROFILE) {
    trigger.keyword_filter = sorted(meta.keyword_filter);
    trigger.regex_patterns = sorted(meta.regex_patterns);
    trigger.allow_list = sorted(meta.allow_list);
  } else if (triggerType === TRIGGER.KEYWORD_PRESET) {
    trigger.presets = [...(meta.presets ?? [])].sort((a, b) => a - b);
    trigger.allow_list = sorted(meta.allow_list);
  } else if (triggerType === TRIGGER.MENTION_SPAM) {
    trigger.mention_total_limit = meta.mention_total_limit ?? null;
    trigger.mention_raid_protection_enabled = Boolean(meta.mention_raid_protection_enabled);
  }
  const actions = (rule.actions ?? []).map((action) => ({
    type: action.type,
    custom_message: action.metadata?.custom_message ?? null,
    channel_id: action.metadata?.channel_id ?? null,
    duration_seconds: action.metadata?.duration_seconds ?? null,
  })).sort((a, b) => a.type - b.type);
  return {
    name: rule.name,
    enabled: rule.enabled !== false,
    trigger,
    actions,
    exempt_roles: sorted(rule.exempt_roles),
    exempt_channels: sorted(rule.exempt_channels),
  };
}

function findExisting(rules, spec) {
  const own = rules.filter((rule) => !rule.name.startsWith(BOT_RULE_PREFIX) && rule.trigger_type === spec.match.triggerType);
  if (spec.match.names) {
    const byName = own.find((rule) => spec.match.names.includes(rule.name));
    if (byName) return byName;
  }
  return spec.match.singleton ? own[0] ?? null : null;
}

// Mi változna: [{ key, action: 'create' | 'update' | 'unchanged', existing, body, changes: [szöveg] }]
function planChanges(existingRules, baseline) {
  return baseline.map((spec) => {
    const existing = findExisting(existingRules, spec);
    // A kézzel hozzáadott mentes csatornákat és rangokat megtartjuk.
    const body = {
      ...spec.body,
      enabled: true,
      exempt_roles: [...new Set([...(existing?.exempt_roles ?? []), ...spec.body.exempt_roles])],
      exempt_channels: [...(existing?.exempt_channels ?? [])],
    };
    if (!existing) return { key: spec.key, action: 'create', existing: null, body, create: spec.create, changes: ['új szabály'] };

    const before = normalize(existing);
    const after = normalize({ ...body, trigger_type: spec.match.triggerType }, spec.match.triggerType);
    const changes = [];
    if (before.name !== after.name) changes.push(`név: „${before.name}” → „${after.name}”`);
    if (!before.enabled) changes.push('bekapcsolás');
    for (const key of Object.keys(after.trigger)) {
      const a = JSON.stringify(before.trigger[key]);
      const b = JSON.stringify(after.trigger[key]);
      if (a !== b) changes.push(describeTriggerChange(key, before.trigger[key], after.trigger[key]));
    }
    if (JSON.stringify(before.actions) !== JSON.stringify(after.actions)) changes.push(`akciók: ${describeActions(before.actions)} → ${describeActions(after.actions)}`);
    if (JSON.stringify(before.exempt_roles) !== JSON.stringify(after.exempt_roles)) changes.push(`mentes rangok: ${before.exempt_roles.length} → ${after.exempt_roles.length}`);
    return { key: spec.key, action: changes.length ? 'update' : 'unchanged', existing, body, create: spec.create, changes };
  });
}

function describeTriggerChange(key, before, after) {
  if (Array.isArray(before) && Array.isArray(after) && typeof (after[0] ?? before[0] ?? '') === 'string') {
    const added = after.filter((item) => !before.includes(item));
    const removed = before.filter((item) => !after.includes(item));
    const parts = [];
    if (added.length) parts.push(`+${added.length}`);
    if (removed.length) parts.push(`-${removed.length}`);
    return `${key}: ${before.length} → ${after.length} (${parts.join(', ')})`;
  }
  return `${key}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`;
}

function describeActions(actions) {
  const names = { 1: 'blokkolás', 2: 'riasztás', 3: 'timeout', 4: 'interakció-tiltás' };
  return actions.map((action) => `${names[action.type] ?? action.type}${action.duration_seconds ? ` ${action.duration_seconds / 60} perc` : ''}`).join(' + ') || '(nincs)';
}

// --- Discord és a panel ---

async function readTokenFromPanel() {
  const dotenv = require('dotenv');
  const configDir = path.join(os.homedir(), '.cybrancee');
  const apiKey = fs.readFileSync(path.join(configDir, 'api-key.txt'), 'utf8').trim();
  const config = JSON.parse(fs.readFileSync(path.join(configDir, 'config.json'), 'utf8'));
  const baseUrl = String(config.panelBaseUrl ?? 'https://panel.cybrancee.com').replace(/\/+$/, '');
  const serverId = config.serverId ?? 'ba9c897c';
  const response = await fetch(`${baseUrl}/api/client/servers/${serverId}/files/contents?file=${encodeURIComponent('/.env')}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'text/plain' },
  });
  if (!response.ok) throw new Error(`A panelről nem sikerült beolvasni a .env-et (HTTP ${response.status}).`);
  const env = dotenv.parse(await response.text());
  if (!env.DISCORD_TOKEN?.trim() || !env.GUILD_ID?.trim()) throw new Error('A panel .env-jében hiányzik a DISCORD_TOKEN vagy a GUILD_ID.');
  return { token: env.DISCORD_TOKEN.trim(), guildId: env.GUILD_ID.trim() };
}

function createClient(token) {
  return async function discord(method, route, body) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await fetch(`${API}${route}`, {
        method,
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (cs2hun-automod, 1)' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 429) {
        const wait = Number((await response.json().catch(() => ({}))).retry_after ?? 1);
        await new Promise((resolve) => setTimeout(resolve, Math.ceil(wait * 1000) + 100));
        continue;
      }
      if (response.status === 204) return null;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`${method} ${route}: HTTP ${response.status} ${JSON.stringify(data).slice(0, 400)}`);
      return data;
    }
    throw new Error(`${method} ${route}: túl sok újrapróbálkozás (429)`);
  };
}

function saveBackup(rules) {
  const dir = path.join(os.homedir(), '.cybrancee');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `automod-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(rules, null, 2));
  return file;
}

async function loadContext(discord, guildId) {
  const [rules, roles, guild] = await Promise.all([
    discord('GET', `/guilds/${guildId}/auto-moderation/rules`),
    discord('GET', `/guilds/${guildId}/roles`),
    discord('GET', `/guilds/${guildId}`),
  ]);
  const staffRoleIds = STAFF_ROLE_NAMES.map((name) => {
    const role = roles.find((item) => item.name === name);
    if (!role) console.warn(`Figyelem: nincs „${name}” nevű rang, a mentességből kimarad.`);
    return role?.id;
  }).filter(Boolean);
  if (!guild.safety_alerts_channel_id) throw new Error('A szerveren nincs beállítva biztonsági riasztás-csatorna (Szerverbeállítások → Biztonság).');
  return { rules, staffRoleIds, alertChannelId: guild.safety_alerts_channel_id };
}

function printPlan(plan) {
  for (const item of plan) {
    const mark = { create: '+ ÚJ     ', update: '~ MÓDOSUL', unchanged: '= rendben ' }[item.action];
    console.log(`${mark} ${item.body.name}`);
    for (const change of item.changes) if (item.action !== 'unchanged') console.log(`             - ${change}`);
  }
}

async function applyPlan(discord, guildId, plan) {
  for (const item of plan) {
    if (item.action === 'unchanged') continue;
    const route = `/guilds/${guildId}/auto-moderation/rules`;
    if (item.action === 'create') await discord('POST', route, { ...item.create, ...item.body });
    else await discord('PATCH', `${route}/${item.existing.id}`, item.body);
    console.log(`  kész: ${item.body.name}`);
  }
}

async function restoreBackup(discord, guildId, file) {
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  const current = await discord('GET', `/guilds/${guildId}/auto-moderation/rules`);
  const baseline = buildBaseline({ staffRoleIds: [], alertChannelId: '0' });
  const createdByBaseline = new Set(baseline.filter((spec) => spec.match.names).flatMap((spec) => spec.match.names));
  for (const rule of backup) {
    if (rule.name.startsWith(BOT_RULE_PREFIX)) continue;
    const existing = current.find((item) => item.id === rule.id);
    if (!existing) { console.warn(`  kihagyva (már nem létezik): ${rule.name}`); continue; }
    await discord('PATCH', `/guilds/${guildId}/auto-moderation/rules/${rule.id}`, {
      name: rule.name,
      enabled: rule.enabled,
      trigger_metadata: rule.trigger_metadata,
      actions: rule.actions,
      exempt_roles: rule.exempt_roles,
      exempt_channels: rule.exempt_channels,
    });
    console.log(`  visszaállítva: ${rule.name}`);
  }
  const backedUpIds = new Set(backup.map((rule) => rule.id));
  for (const rule of current) {
    if (!backedUpIds.has(rule.id) && createdByBaseline.has(rule.name) && !rule.name.startsWith(BOT_RULE_PREFIX)) {
      await discord('DELETE', `/guilds/${guildId}/auto-moderation/rules/${rule.id}`);
      console.log(`  törölve (a mentés után jött létre): ${rule.name}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const { token, guildId } = await readTokenFromPanel();
  const discord = createClient(token);

  const restoreIndex = args.indexOf('--restore');
  if (restoreIndex !== -1) {
    const file = args[restoreIndex + 1];
    if (!file) throw new Error('Add meg a mentés fájlját: --restore <fájl>');
    await restoreBackup(discord, guildId, file);
    return;
  }

  const context = await loadContext(discord, guildId);
  const baseline = buildBaseline(context);
  const problems = validateBaseline(baseline);
  if (problems.length) throw new Error(`A beállítás sérti a Discord korlátait:\n- ${problems.join('\n- ')}`);

  const plan = planChanges(context.rules, baseline);
  printPlan(plan);
  if (!args.includes('--apply')) {
    console.log('\nSzárazfutás volt, semmi nem változott. Alkalmazás: --apply');
    return;
  }
  if (plan.every((item) => item.action === 'unchanged')) {
    console.log('\nMinden rendben, nincs teendő.');
    return;
  }

  console.log(`\nMentés a mostani állapotról: ${saveBackup(context.rules)}`);
  await applyPlan(discord, guildId, plan);

  const verify = planChanges(await discord('GET', `/guilds/${guildId}/auto-moderation/rules`), baseline);
  const left = verify.filter((item) => item.action !== 'unchanged');
  console.log(left.length ? `\nFIGYELEM: ${left.length} szabály nem egyezik a visszaolvasás után: ${left.map((item) => item.body.name).join(', ')}` : '\nVisszaellenőrzés: minden szabály egyezik a kívánt beállítással.');
  if (left.length) process.exitCode = 1;
}

module.exports = {
  ACTION,
  BLOCKED_WORDS,
  PROFILE_WORDS,
  SCAM_KEYWORDS,
  SCAM_REGEXES,
  TRIGGER,
  buildBaseline,
  normalize,
  planChanges,
  validateBaseline,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`HIBA: ${error.message}`);
    process.exit(1);
  });
}
