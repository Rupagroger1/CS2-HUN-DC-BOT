// A CS2-posztok magyarítása. Elsődlegesen Claude fordít (az egész poszt egyben, szószedettel, tegező
// közösségi hangnemben, a cím és egy rövid összefoglaló is); ha nincs API-kulcs vagy a hívás elbukik,
// szakaszonként a Google-fordító (translate.js) megy, a tulajdonnevek és a formázás védelmével.
const crypto = require('node:crypto');
const { translateToHungarianDetailed } = require('./translate');
const { restoreNames } = require('./translatedNames');

const CLAUDE_MODEL = (process.env.CS2_NEWS_TRANSLATE_MODEL || 'claude-opus-5-5').trim();
const CLAUDE_EFFORT = (process.env.CS2_NEWS_TRANSLATE_EFFORT || 'medium').trim();
const CLAUDE_TIMEOUT_MS = Math.max(30_000, Number.parseInt(process.env.CS2_NEWS_TRANSLATE_TIMEOUT_MS ?? '180000', 10) || 180_000);
const CLAUDE_MAX_TOKENS = 32_000;
const FORCE_GOOGLE = String(process.env.CS2_NEWS_TRANSLATOR || '').trim().toLowerCase() === 'google';
// Hibás kulcs (401/403) után ennyi ideig nem próbálkozunk újra Claude-dal.
const CLAUDE_AUTH_BACKOFF_MS = 60 * 60 * 1000;
const CLAUDE_WARN_INTERVAL_MS = 60 * 60 * 1000;
const GOOGLE_CONCURRENCY = 3;
const CACHE_LIMIT = 20;

// A Valve frissítési jegyzeteinek "[ KATEGÓRIA ]" fejlécei: fix magyar név és ikon, hogy minden posztban
// ugyanúgy nézzenek ki. Az ismeretlen kategóriát a fordító adja vissza, 📌 ikonnal.
const CATEGORY_DEFINITIONS = [
  [['MISC', 'MISCELLANEOUS', 'OTHER', 'GENERAL'], '🧩', 'Egyéb'],
  [['GAMEPLAY'], '🎮', 'Játékmenet'],
  [['MAPS', 'MAP'], '🗺️', 'Pályák'],
  [['PREMIER'], '🏆', 'Premier'],
  [['COMPETITIVE'], '🏆', 'Competitive'],
  [['RANKED'], '🏆', 'Rangsorolt meccsek'],
  [['RUSH'], '⚡', 'Rush'],
  [['RETAKES', 'RETAKE'], '⚡', 'Retake'],
  [['WINGMAN'], '⚡', 'Wingman'],
  [['DEATHMATCH'], '⚡', 'Deathmatch'],
  [['ARMS RACE'], '⚡', 'Arms Race'],
  [['CASUAL'], '⚡', 'Casual'],
  [['CROSSHAIR', 'CROSSHAIRS'], '🎯', 'Célkereszt'],
  [['WEAPONS', 'WEAPON'], '🔫', 'Fegyverek'],
  [['GRENADES', 'UTILITY'], '💣', 'Gránátok'],
  [['MOVEMENT'], '🏃', 'Mozgás'],
  [['ECONOMY'], '💰', 'Gazdaság'],
  [['SETTINGS', 'OPTIONS'], '⚙️', 'Beállítások'],
  [['ENGINE'], '🔧', 'Motor'],
  [['RENDERING', 'GRAPHICS', 'VISUALS'], '🖼️', 'Grafika'],
  [['PERFORMANCE'], '🚀', 'Teljesítmény'],
  [['NETWORK', 'NETWORKING'], '🌐', 'Hálózat'],
  [['SOUND', 'AUDIO'], '🔊', 'Hang'],
  [['ANIMATION', 'ANIMATIONS'], '🏃', 'Animációk'],
  [['ANIMGRAPH 2', 'ANIMGRAPH'], '🏃', 'Animgraph 2'],
  [['UI', 'USER INTERFACE', 'HUD', 'MENU', 'MENUS'], '🖥️', 'Kezelőfelület'],
  [['SPECTATING', 'SPECTATOR', 'OBSERVER'], '👀', 'Nézői mód'],
  [['DEMO', 'DEMOS'], '🎬', 'Demók'],
  [['WORKSHOP', 'COMMUNITY WORKSHOP'], '🛠️', 'Workshop'],
  [['TOOLS', 'WORKSHOP TOOLS', 'CS2 WORKSHOP TOOLS'], '🛠️', 'Eszközök'],
  [['SCRIPTING', 'MAP SCRIPTING'], '📜', 'Pályaszkriptelés'],
  [['CS SCRIPT', 'CS SCRIPTING'], '📜', 'CS Script'],
  [['ITEMS', 'INVENTORY'], '🎒', 'Tárgyak'],
  [['ARMORY'], '🎁', 'Armory'],
  [['STORE', 'SHOP'], '🛒', 'Áruház'],
  [['MUSIC KITS', 'MUSIC KIT'], '🎵', 'Zenekészletek'],
  [['CONTRACTS', 'TRADE UP CONTRACTS', 'TRADE-UP CONTRACTS'], '📄', 'Csereszerződések'],
  [['WEEKLY CARE PACKAGE'], '📦', 'Heti csomag'],
  [['MATCHMAKING'], '🔎', 'Matchmaking'],
  [['ANTI-CHEAT', 'ANTICHEAT', 'VAC'], '🛡️', 'Csalásvédelem'],
  [['SERVERS', 'SERVER', 'DEDICATED SERVERS', 'COMMUNITY SERVERS'], '🗄️', 'Szerverek'],
  [['BOTS', 'BOT'], '🤖', 'Botok'],
  [['INPUT', 'CONTROLS'], '🖱️', 'Irányítás'],
  [['SOCIAL', 'FRIENDS', 'CHAT'], '💬', 'Közösség'],
  [['OVERWATCH'], '👁️', 'Overwatch'],
  [['KNOWN ISSUES'], '🐞', 'Ismert hibák'],
  [['MAJOR'], '🏟️', 'Major'],
  [['LINUX'], '🐧', 'Linux'],
  [['MAC', 'MACOS'], '🍏', 'macOS'],
  [['STEAM DECK'], '🎮', 'Steam Deck'],
];
const CATEGORY_LOOKUP = new Map();
for (const [keys, emoji, label] of CATEGORY_DEFINITIONS) {
  for (const key of keys) {
    CATEGORY_LOOKUP.set(key, { emoji, label });
  }
}
const UNKNOWN_CATEGORY_EMOJI = '📌';

function normalizeCategoryKey(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function describeCategory(raw) {
  const known = CATEGORY_LOOKUP.get(normalizeCategoryKey(raw));
  return known ? { ...known, known: true } : { emoji: UNKNOWN_CATEGORY_EMOJI, label: null, known: false };
}

// "COLOGNE 2026 MAJOR" -> "Cologne 2026 Major": a fordítónak és a Google-tartaléknak is olvashatóbb.
function titleCaseCategory(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (match, lead, letter) => `${lead}${letter.toUpperCase()}`)
    .replace(/\b(Ui|Hud|Vac|Cs2|Cs)\b/g, (word) => word.toUpperCase());
}

// --- Szakaszok: a fordítandó szövegek azonosítóval ---

function buildSegments(blocks) {
  const segments = [];
  let counter = 0;
  const add = (role, text) => {
    const value = String(text || '').trim();
    if (!value || !/\p{L}{2}/u.test(value.replace(/`[^`]*`|\]\([^)]*\)/g, ''))) {
      return null;
    }
    counter += 1;
    const id = `s${counter}`;
    segments.push({ id, role, text: value });
    return id;
  };
  const visitItems = (items) => {
    for (const item of items) {
      item.segmentId = add('list_item', item.text);
      visitItems(item.children);
    }
  };

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        block.segmentId = add('heading', block.text);
        break;
      case 'paragraph':
        block.segmentId = add('paragraph', block.text);
        break;
      case 'category':
        if (!describeCategory(block.raw).known) {
          block.segmentId = add('category', titleCaseCategory(block.raw));
        }
        break;
      case 'list':
        visitItems(block.items);
        break;
      case 'table':
        for (const row of block.rows) {
          for (const cell of row) {
            cell.segmentId = add('table_cell', cell.text);
          }
        }
        break;
      default:
        break;
    }
  }
  return segments;
}

// A fordítást visszaírja a blokkok másolatába (az eredeti blokkok érintetlenek maradnak).
function applyTranslations(blocks, texts) {
  const pick = (segmentId, fallback) => (segmentId && texts.get(segmentId)) || fallback;
  const mapItems = (items) => items.map((item) => ({
    text: pick(item.segmentId, item.text),
    children: mapItems(item.children),
  }));

  return blocks.map((block) => {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        return { ...block, text: pick(block.segmentId, block.text) };
      case 'category': {
        const info = describeCategory(block.raw);
        return { ...block, emoji: info.emoji, label: info.label ?? pick(block.segmentId, titleCaseCategory(block.raw)) };
      }
      case 'list':
        return { ...block, items: mapItems(block.items) };
      case 'table':
        return { ...block, rows: block.rows.map((row) => row.map((cell) => ({ ...cell, text: pick(cell.segmentId, cell.text) }))) };
      default:
        return block;
    }
  });
}

// --- Claude ---

const SYSTEM_PROMPT = `A Counter-Strike 2 Hungary Discord-szerver (magyar CS2-közösség) #cs2-frissítések csatornájába fordítod magyarra a Valve hivatalos CS2-posztjait: frissítési jegyzeteket, nagy frissítések bemutató posztjait és hivatalos híreket.

Hangnem és stílus
- Természetes, gördülékeny magyar szöveget írj, ne tükörfordítást. Úgy fogalmazz, ahogy egy jól író magyar CS-játékos mesélné el a többieknek.
- Az olvasót tegezd. A Valve saját hangját ("bevezetjük", "javítottuk") megtarthatod, ahol az eredeti is így fogalmaz.
- A szójátékokat és poénokat add vissza magyarul is ötletesen; ha nincs jó megfelelő, fogalmazd át semlegesre. Ne hagyj ki tartalmat, és ne tegyél hozzá olyat, ami nincs az eredetiben.
- A frissítési jegyzet pontjai maradjanak tömörek és tárgyilagosak, egy pont egy mondat vagy rövid mondatrész.

Szóhasználat (a magyar CS-közösség bevett kifejezései)
map → pálya · round → kör · match → meccs · crosshair → célkereszt · scope → távcső · unscope → a távcső levétele · reload → újratöltés · silent reload → csendes újratöltés · freeze time → freezetime · warmup → bemelegítés · spawn point → spawnpont · bombsite → bombahely (A site → A bombahely) · wallbang → wallbang · clipping → clipping (játékosütközés) · pixel gap → pixelrés · viewmodel → nézetmodell · player model → játékosmodell · inspect → nézegetés (inspect) · utility → gránátok · flashbang → vakítógránát · smoke → smoke · incendiary → gyújtógránát · economy → gazdaság · buy menu → vásárlómenü · scoreboard → eredményjelző · kill feed / death notices → kill feed · lobby → lobbi · party → parti · leaderboard → ranglista · rating → értékszám · case → láda · capsule → kapszula · sticker → matrica · music kit → zenekészlet · souvenir → szuvenír · viewer pass → nézői bérlet · trade up contract → csereszerződés · clan tag → klántag · Steam group → Steam-csoport · settings → beállítások · known issues → ismert hibák · community server → közösségi szerver.

Ami angolul marad
- Pályák, fegyverek, kések, kesztyűk, ügynökök, tárgyak, kollekciók, kapszulák és zenekészletek neve (pl. Ancient, Mirage, AK-47, Zeus x27, Dual Berettas, Karambit, Dead Hand Collection).
- Játékmódok és funkciók neve (Premier, Competitive, Rush, Retake, Wingman, Deathmatch, Armory, Workshop, Source 2, TrueView, Animgraph, StatTrak™), csapatok, játékosok, tornák (IEM Cologne, Major).
- A \`backtick\` közötti konzolparancsok és -változók.
- A játék menüinek idézett feliratai (pl. "Crosshair/Scopes"): idézőjelben, eredetiben.

Formázás
- A szöveg Discord-Markdown. A **félkövér**, *dőlt*, ~~áthúzott~~ és ||spoiler|| jelölést, a \`kódot\` és a linkeket ([szöveg](url)) őrizd meg; a link szövegét lefordíthatod, az URL-t soha ne változtasd meg. A visszaperjeles escape-eket (pl. \\*) hagyd meg.
- Minden bemeneti szakaszt pontosan egyszer adj vissza, ugyanazzal az "id"-vel. Ne vonj össze és ne bonts szét szakaszokat.
- A "category" szerepű szakasz egy frissítési jegyzet kategóriájának neve: rövid magyar címet adj (pl. "X-Ray Scanner" marad, "Weekly Care Package" → "Heti csomag").

Cím (title)
- A poszt címét fordítsd le, ha leíró cím. Ha egy frissítés, esemény, kollekció vagy tárgy neve, szójáték vagy tulajdonnév (pl. "Rush Hour", "The Dead Hand", "IEM Cologne 2026"), hagyd eredetiben.

Összefoglaló (summary)
- 2–4 rövid pont (pontonként legfeljebb kb. 110 karakter) arról, ami egy játékost a legjobban érdekel: új mód, pálya, fegyver- vagy játékmenet-változás, fontos javítás, új tárgyak. Ne ismételd meg a címet. Ha a poszt rövid, vagy csak apró javítások vannak benne, üres lista is lehet.`;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'array', items: { type: 'string' } },
    segments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['id', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'summary', 'segments'],
  additionalProperties: false,
};

let anthropicClient = null;
let anthropicLoadFailed = false;
let claudeDisabledUntil = 0;
let lastClaudeWarnAt = 0;

function getApiKey() {
  return String(process.env.ANTHROPIC_API_KEY || '').trim();
}

function isClaudeConfigured() {
  return !FORCE_GOOGLE && Boolean(getApiKey()) && !anthropicLoadFailed;
}

function getAnthropicClient() {
  if (anthropicClient) {
    return anthropicClient;
  }
  try {
    // A csomag csak itt töltődik be: ha a szerveren még nincs telepítve, a bot Google-fordítással fut tovább.
    const sdk = require('@anthropic-ai/sdk');
    const Anthropic = sdk.default ?? sdk;
    anthropicClient = new Anthropic({ apiKey: getApiKey(), timeout: CLAUDE_TIMEOUT_MS, maxRetries: 2 });
    return anthropicClient;
  } catch (error) {
    anthropicLoadFailed = true;
    console.warn(`CS2News: az @anthropic-ai/sdk csomag nem tölthető be (${error.message}), Google-fordítás marad.`);
    return null;
  }
}

function warnClaudeFailure(message) {
  const now = Date.now();
  if (now - lastClaudeWarnAt < CLAUDE_WARN_INTERVAL_MS) {
    return;
  }
  lastClaudeWarnAt = now;
  console.warn(`CS2News: a Claude-fordítás nem sikerült (${message}), Google-fordítás ment ki helyette.`);
}

function extractUrls(text) {
  return [...String(text || '').matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
}

async function translateWithClaude({ title, postTypeLabel, segments }) {
  if (Date.now() < claudeDisabledUntil) {
    throw new Error('a Claude-fordítás átmenetileg ki van kapcsolva egy hitelesítési hiba után');
  }
  const client = getAnthropicClient();
  if (!client) {
    throw new Error('az Anthropic SDK nem érhető el');
  }

  const input = {
    post_type: postTypeLabel,
    title,
    segments: segments.map(({ id, role, text }) => ({ id, role, text })),
  };

  let message;
  try {
    const stream = client.beta.messages.stream({
      model: CLAUDE_MODEL,
      max_tokens: CLAUDE_MAX_TOKENS,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: CLAUDE_EFFORT,
        format: { type: 'json_schema', schema: OUTPUT_SCHEMA },
      },
      system: SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: `Fordítsd le ezt a posztot. A bemenet JSON:\n\n${JSON.stringify(input, null, 1)}`,
      }],
    });
    message = await stream.finalMessage();
  } catch (error) {
    const status = Number(error?.status ?? 0);
    if (status === 401 || status === 403) {
      claudeDisabledUntil = Date.now() + CLAUDE_AUTH_BACKOFF_MS;
    }
    const detail = error?.error?.error?.message ?? error.message;
    throw new Error(status ? `HTTP ${status}: ${detail}` : detail);
  }

  if (message.stop_reason === 'refusal') {
    throw new Error(`a modell elutasította a kérést (${message.stop_details?.category ?? 'ismeretlen ok'})`);
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('a válasz túl hosszú lett (max_tokens)');
  }
  const raw = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('a válasz nem érvényes JSON');
  }

  const sourceById = new Map(segments.map((segment) => [segment.id, segment]));
  const texts = new Map();
  for (const entry of Array.isArray(parsed.segments) ? parsed.segments : []) {
    const source = sourceById.get(entry?.id);
    const text = String(entry?.text ?? '').trim();
    if (!source || !text || texts.has(entry.id)) {
      continue;
    }
    // Ha egy link URL-je elveszett vagy megváltozott, azt a szakaszt inkább a Google-tartalék fordítja.
    if (!extractUrls(source.text).every((url) => text.includes(url))) {
      continue;
    }
    texts.set(entry.id, text);
  }

  return {
    title: String(parsed.title || '').trim() || title,
    summary: (Array.isArray(parsed.summary) ? parsed.summary : [])
      .map((line) => String(line || '').trim().replace(/^[-•]\s*/, ''))
      .filter(Boolean)
      .slice(0, 4),
    texts,
    model: message.model ?? CLAUDE_MODEL,
  };
}

// --- Google-tartalék ---

// Tulajdonnevek, amiket a gépi fordító "lefordítana" (Train -> vonat, Major -> őrnagy, Nuke -> atombomba).
const PROTECTED_TERMS = [
  'Counter-Strike 2', 'Counter-Strike', 'CS:GO', 'CS2', 'Source 2', 'Steam Deck', 'Steam',
  'Ancient', 'Anubis', 'Cache', 'Dust II', 'Dust 2', 'Inferno', 'Mirage', 'Nuke', 'Overpass', 'Train', 'Vertigo',
  'Office', 'Italy', 'Agency', 'Baggage', 'Shoots', 'Pool Day', 'Basalt', 'Edin', 'Palais', 'Whistle', 'Brewery',
  'Dogtown', 'Golden', 'Rooftop', 'Thera', 'Mills', 'Memento', 'Assembly', 'Jura', 'Grail', 'Boulder', 'Poseidon',
  'Sanctum', 'Convoy', 'Shortdust',
  'AK-47', 'M4A1-S', 'M4A4', 'AWP', 'Desert Eagle', 'Deagle', 'Zeus x27', 'Dual Berettas', 'Glock-18', 'USP-S',
  'P2000', 'P250', 'Five-SeveN', 'Tec-9', 'CZ75-Auto', 'R8 Revolver', 'MAC-10', 'MP9', 'MP7', 'MP5-SD', 'UMP-45',
  'P90', 'PP-Bizon', 'FAMAS', 'Galil AR', 'SG 553', 'AUG', 'SSG 08', 'SCAR-20', 'G3SG1', 'Nova', 'XM1014', 'MAG-7',
  'Sawed-Off', 'M249', 'Negev', 'Karambit', 'Shadow Daggers', 'Paracord Knife', 'C4',
  'Premier', 'Competitive', 'Rush', 'Retakes', 'Retake', 'Wingman', 'Deathmatch', 'Arms Race', 'Casual',
  'Armory', 'Workshop', 'StatTrak™', 'StatTrak', 'TrueView', 'Animgraph 2', 'Animgraph', 'Overwatch', 'VAC',
  'Viewer Pass', "Pick'Em", 'VRS', 'Major', 'Music Kit', 'X-Ray Scanner',
].sort((a, b) => b.length - a.length);
const PROTECTED_TERMS_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${PROTECTED_TERMS.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`,
  'gu',
);
const PROTECTED_SPAN_RE = /`[^`\n]+`|\[[^\]\n]*\]\([^)\s]+\)|https?:\/\/\S+/g;
// Szkript-API nevek (OnPlayerTeamChanged, SetDialogVariableString, CSRadarPoint): a gépi fordító belefordítana.
const IDENTIFIER_RE = /(?<![\p{L}\p{N}])(?:(?:On|Get|Set|Add|Remove|Is|Has|CS)[A-Z][A-Za-z0-9]+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+){2,})(?![\p{L}\p{N}])/gu;

function placeholderFor(index) {
  const letters = 'abcdefghijklmnopqrstuvwyz';
  const first = letters[index % letters.length];
  const second = index >= letters.length ? letters[Math.floor(index / letters.length) - 1] : '';
  return `Zq${second}${first}x`;
}

function escapePlain(text) {
  return text.replace(/([\\*_~|`])/g, '\\$1');
}

// A szakaszt a gépi fordítóhoz készíti elő: a kódot, linkeket és tulajdonneveket helyőrzőre cseréli,
// a Markdown-jeleket leveszi (a teljesen áthúzott pontot visszaállítjuk).
function maskForMachineTranslation(text) {
  let source = String(text || '');
  const struck = /^~~[\s\S]+~~$/.test(source);
  if (struck) {
    source = source.slice(2, -2);
  }
  const entries = [];
  const byValue = new Map();
  const tokenFor = (value) => {
    let token = byValue.get(value);
    if (!token) {
      token = placeholderFor(entries.length);
      byValue.set(value, token);
      entries.push({ token, name: value });
    }
    return token;
  };
  let masked = source.replace(PROTECTED_SPAN_RE, (span) => tokenFor(span));
  masked = masked
    .replace(/(?<!\\)(\*\*|~~|\|\||\*)/g, '')
    .replace(/\\(.)/g, '$1')
    .replace(PROTECTED_TERMS_RE, (term) => tokenFor(escapePlain(term)))
    .replace(IDENTIFIER_RE, (identifier) => tokenFor(identifier));
  return { masked, entries, struck };
}

// A Google gyakori félrefordításai a CS-szövegekben.
const TERKEP_FORMS = {
  térkép: 'pálya', térképek: 'pályák', térképen: 'pályán', térképet: 'pályát', térképre: 'pályára',
  térképről: 'pályáról', térképnek: 'pályának', térképhez: 'pályához', térképtől: 'pályától', térképből: 'pályából',
  térképeken: 'pályákon', térképeket: 'pályákat', térképekre: 'pályákra', térképekről: 'pályákról',
  térképekhez: 'pályákhoz', térképeknek: 'pályáknak', térképét: 'pályáját', térképei: 'pályái', térképeit: 'pályáit',
  térképbe: 'pályába', térképben: 'pályában', térképpel: 'pályával', térképig: 'pályáig',
  térképekbe: 'pályákba', térképekben: 'pályákban', térképekkel: 'pályákkal', térképeiket: 'pályáikat',
  térképeinek: 'pályáinak',
};
const HUNGARIAN_FIXUPS = [
  [/\b([Tt])érkép\p{L}*/gu, (word) => {
    let replacement = TERKEP_FORMS[word.toLowerCase()];
    // Összetett szó ("térképkiválasztási", "térképváltás"): az előtag cserélhető.
    if (!replacement && /^térkép[bcdfghjklmnrstvz]\p{L}{3,}/u.test(word.toLowerCase())) {
      replacement = `pálya${word.slice(6)}`;
    }
    if (!replacement) {
      return word;
    }
    return word[0] === 'T' ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
  }],
  [/([Ss])zálkereszt/g, (match, letter) => (letter === 'S' ? 'Célkereszt' : 'célkereszt')],
  [/\bCrosshairs\b/g, 'célkeresztek'],
  [/\bCrosshair\b/g, 'célkereszt'],
  [/([Ll])ejátszó ?modell/g, (match, letter) => (letter === 'L' ? 'Játékosmodell' : 'játékosmodell')],
  [/([Ll])efagyási idő/g, 'freezetime'],
  [/\b([Ff])agyás idején/g, 'freezetime alatt'],
  [/\b([Kk])ivágási (javítás|kiigazítás)/g, (match, letter) => `${letter === 'K' ? 'C' : 'c'}lipping-javítás`],
  [/\b([Vv])ágási kiigazítás/g, (match, letter) => `${letter === 'V' ? 'C' : 'c'}lipping-javítás`],
  [/([Vv])ágási beállítás(ok|t|okat)?/g, (match, letter, suffix) => `${letter === 'V' ? 'C' : 'c'}lipping-javítás${suffix ?? ''}`],
  [/([Kk])láncímk(éket|ék|ét|éd|éje|e)/g, (match, letter, ending) => `${letter}lántag${{ e: '', ék: 'ok', ét: 'ot', éket: 'okat', éd: 'od', éje: 'ja' }[ending]}`],
];

function applyHungarianFixups(text) {
  return HUNGARIAN_FIXUPS.reduce((output, [pattern, replacement]) => output.replace(pattern, replacement), text);
}

async function translateSegmentWithGoogle(text) {
  const { masked, entries, struck } = maskForMachineTranslation(text);
  if (!/\p{L}{2}/u.test(masked.replace(/Zq[a-z]{1,2}x/gi, ''))) {
    return { text, ok: true };
  }
  let result;
  try {
    result = await translateToHungarianDetailed(masked, { allowSourceFallback: false });
  } catch (error) {
    return { text, ok: false, reason: error.message };
  }
  if (!result?.ok || !result.text) {
    // Egy rövid, főleg nevekből álló sor ("Starjunk 95", "Pick, Pick Pick, Pick") jogosan marad változatlan.
    const words = masked.match(/\p{L}+/gu) ?? [];
    if (result?.reason === 'unchanged-result' && words.length <= 5) {
      return { text, ok: true };
    }
    return { text, ok: false, reason: result?.reason ?? 'translation-failed' };
  }
  const restored = restoreNames(escapePlain(result.text), entries);
  if (!restored.complete) {
    return { text, ok: false, reason: 'a védett nevek nem maradtak meg' };
  }
  const output = applyHungarianFixups(restored.text).replace(/\s+([,.;:!?])/g, '$1').trim();
  return { text: struck ? `~~${output}~~` : output, ok: true };
}

const ISSUE_LABELS = {
  'empty-result': 'üres fordítási eredmény',
  'unchanged-result': 'a fordítás változatlan maradt',
  'no-words': 'nem jött vissza értelmezhető szöveg',
  'too-english': 'a szöveg angolos maradt',
  'english-heavy': 'túl sok angol kifejezés maradt',
  'high-source-overlap': 'a fordítás túl közel maradt az eredetihez',
  'translation-failed': 'a fordítás nem sikerült',
};

async function translateWithGoogle(segments) {
  const texts = new Map();
  const issues = new Set();
  let failed = 0;
  const unique = new Map();
  for (const segment of segments) {
    if (!unique.has(segment.text)) {
      unique.set(segment.text, []);
    }
    unique.get(segment.text).push(segment.id);
  }
  const queue = [...unique.entries()];
  const worker = async () => {
    while (queue.length) {
      const [text, ids] = queue.shift();
      const result = await translateSegmentWithGoogle(text);
      if (!result.ok) {
        failed += ids.length;
        issues.add(ISSUE_LABELS[result.reason] ?? result.reason);
      }
      for (const id of ids) {
        texts.set(id, result.text);
      }
    }
  };
  await Promise.all(Array.from({ length: GOOGLE_CONCURRENCY }, worker));
  return { texts, issues: [...issues], failed };
}

// --- Belépési pont ---

const cache = new Map();

function cacheKeyFor(payload) {
  return crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex');
}

// Visszaad: { provider: 'claude'|'google', title, summary, texts: Map(id -> szöveg), issues, claudeError }
async function translatePost({ title, translateTitle = true, postTypeLabel, segments }, { useCache = true } = {}) {
  const key = cacheKeyFor({ title, translateTitle, postTypeLabel, segments, claude: isClaudeConfigured() });
  if (useCache && cache.has(key)) {
    return cache.get(key);
  }

  let result = null;
  let claudeError = null;
  if (isClaudeConfigured()) {
    try {
      const claude = await translateWithClaude({ title, postTypeLabel, segments });
      const missing = segments.filter((segment) => !claude.texts.has(segment.id));
      const issues = [];
      if (missing.length) {
        const google = await translateWithGoogle(missing);
        for (const [id, text] of google.texts) {
          claude.texts.set(id, text);
        }
        issues.push(`${missing.length} szakaszt a Claude nem adott vissza, ezeket a Google fordította`, ...google.issues);
      }
      result = {
        provider: 'claude',
        model: claude.model,
        title: translateTitle ? claude.title : title,
        summary: claude.summary,
        texts: claude.texts,
        issues,
        claudeError: null,
      };
    } catch (error) {
      claudeError = error.message;
      warnClaudeFailure(error.message);
    }
  }

  if (!result) {
    // A címet a gépi fordító nem fordítja: a Valve-címek többnyire nevek vagy szójátékok ("Rush Hour").
    const google = await translateWithGoogle(segments);
    result = {
      provider: 'google',
      model: null,
      title,
      summary: [],
      texts: google.texts,
      issues: google.failed
        ? [`${google.failed} szakasz fordítása nem sikerült (${google.issues.join(', ') || 'ismeretlen ok'})`]
        : [],
      claudeError,
    };
  }

  cache.set(key, result);
  while (cache.size > CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
  return result;
}

module.exports = {
  CATEGORY_LOOKUP,
  applyHungarianFixups,
  applyTranslations,
  buildSegments,
  describeCategory,
  isClaudeConfigured,
  maskForMachineTranslation,
  translatePost,
  translateSegmentWithGoogle,
};
