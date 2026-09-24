const { translateToHungarianDetailed } = require('./translate');

// ---------------------------------------------------------------------------
// RSS feldolgozás
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

function readTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!match) {
    return '';
  }
  const raw = match[1].trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1');
  return decodeEntities(raw).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function parseHltvRss(xml) {
  const blocks = String(xml ?? '').split(/<item[\s>]/i).slice(1);
  const items = [];
  for (const block of blocks) {
    const title = readTag(block, 'title');
    const link = readTag(block, 'link');
    const guid = readTag(block, 'guid') || link;
    if (!title || !guid) {
      continue;
    }
    const pubDate = Date.parse(readTag(block, 'pubDate'));
    const imageMatch = block.match(/<media:content[^>]*\surl="([^"]*)"/i);
    const imageUrl = imageMatch ? decodeEntities(imageMatch[1]).trim() : '';
    items.push({
      guid,
      title,
      description: readTag(block, 'description'),
      link,
      publishedAt: Number.isFinite(pubDate) ? pubDate : null,
      imageUrl: /^https:\/\//i.test(imageUrl) ? imageUrl : null,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Szűrés és kategorizálás
// ---------------------------------------------------------------------------

// Ezek nem "komoly" hírek: összefoglalók, élő blogok, Fantasy, szavazások, rovatok, és a
// játékfrissítések (azokat a CS2 frissítések csatorna a Steamről már hozza).
const SKIP_RULES = [
  { reason: 'heti rövidhírek', pattern: /^short news\b/i },
  // Csak a videós összeállítások; "gets highlight of the year contender as TYLOO storm past..." meccsjelentés.
  { reason: 'highlights', pattern: /\bbest highlights\b|\bhighlights from\b|^highlights\b|\bhighlight reel\b/i },
  { reason: 'élő közvetítés', pattern: /^live updates?\b|\bas (?:they|it) happened\b|^on the ground\b/i },
  { reason: 'fantasy / pick\'em', pattern: /\bfantasy\b|\bpick'?em\b/i },
  { reason: 'podcast', pattern: /^confirmed\b|\bhltv confirmed\b/i },
  { reason: 'interjú', pattern: /\binterview\b/i },
  { reason: 'szavazás', pattern: /\bvoting\b|\bvote\b/i },
  { reason: 'EVP / All-Stars lista', pattern: /\bEVPs?\b|\ball-stars?\b/i },
  { reason: 'rovat / elemzés', pattern: /^stat check\b|^rostermania\b|^meet the\b|^free agents\b|^the good and the bad\b|^where does\b|^how\b|^what\b|^why\b|^visuali[sz]ed:|^infographic:|^community reacts\b|^best photos\b|\bin pictures\b|\bstory so far\b|\bcheck-in\b|\?$/i },
  // Major idején ezek is kimennek, "Major-párosítások" kategóriában (lásd classifyNews).
  { reason: 'párosítások / előzetes', preview: true, pattern: /\b(?:match-?ups?|matches) set\b|\bset\b.*\bmatch-?ups?\b|\bheadlines?\b|\bto headline\b|\bmatches of\b.*\bset$/i },
  { reason: 'játékfrissítés', pattern: /\bin (?:the )?(?:new |latest )?(?:cs2? |counter-strike(?: 2)? )?update\b|\b(?:cs2?|counter-strike(?: 2)?) update\b|\bpremier season\b/i },
];

const QUOTE_TITLE_RE = /:\s*["“”]|^[^:]{1,60} on [^:]{1,80}:\s|^\S{1,30}\s["“]/i;
// Idézetes címnél csak egy valódi keretváltozást jelentő ige teszi a hírt átigazolássá
// ("Lucaozy benches himself on MIBR: ..."), a puszta "roster" szó nem ("fear on fnatic's Major roster: ...").
const ROSTER_STRONG_RE = /\b(?:sign(?:s|ed)?|bench(?:es|ed)?|joins?|part(?:s)? ways|retire[sd]?|release[sd]?|depart(?:s|ed)?|leaves?|replace[sd]?)\b/i;
const SCORE_RE = /\b\d{1,2}-\d{1,2}\b/;
const SIGN_UP_RE = /\bsign(?:s|ed)? up\b/i;
const ROSTER_RE = /^official:|^sources:|\b(?:sign|signs|signed|signing|adds?|added|bench|benches|benched|benching|part(?:s)? ways|release[sd]?|releasing|joins?|joined|depart(?:s|ed|ing)?|leaves?|replace[sd]?|replacement|retire[sd]?|retirement|retiring|stand-?in|loan(?:ed)?|buyout|transfer|transfer-listed|free agency|promote[sd]?|coach(?:ing)?|core|roster|line-?up|recruit(?:s)?|acquires?|withdraws?|disbands?|pause|steps? (?:in|down)|brings? in|farewell|stint|renew(?:s|ed)?|extend(?:s|ed)?|extension|contract|deal|targets?|trial(?:s|ling)?|(?:returns?|returning) to)\b/i;
const TITLE_WIN_RE = /\bto win\b|\bwins? (?:the )?(?=[A-Z0-9])|\bwins? (?:their |his |a )?(?:first|second|third|maiden|back-to-back|consecutive)\b|\b(?:title|trophy|trophies|champions?|crowned|triumph)\b/;
const NOT_A_TITLE_RE = /\b(?:opener|decider|semi-?finals?|quarter-?finals?|playoffs?|berth|spot|group|stage|round|pool)\b/i;
const RESULT_RE = /\b(?:beat|beats|defeat(?:s|ed)?|eliminat(?:e|es|ed)|oust(?:s)?|stun(?:s)?|upset(?:s)?|edge(?:s)?(?: out)?|sweep(?:s|ing)?|dismantle(?:s)?|overrun(?:s)?|overcome(?:s)?|squeeze(?:s)?|survive(?:s)?|advance(?:s)?|qualify|qualifies|secure(?:s)?|reach(?:es)?|knock(?:s)?|crush(?:es)?|demolish(?:es)?|pulveri[sz]e(?:s)?|topple(?:s)?|rout(?:s)?|embarrass(?:es)?|consign(?:s)?|cruise(?:s)?|march(?:es)?|sail(?:s)?|fend(?:s)? off|move(?:s)? (?:past|into)|head(?:s)? to|crashing|snatch(?:es)?|roll(?:s)? over|flog(?:s)?|take(?:s)? down|victory|victories|win over|wins over|comebacks|streak|playoffs?|semi-?finals?|quarter-?finals?|semi|grand final|finals?|lower bracket|upper bracket|berth|opener|decider|deny|denies|denied|wraps? up|draws? to a close|makes? it (?:out|through)|through to|securing|secured|stars as|dominat(?:e|es|ed)|decimat(?:e|es|ed)|hammer(?:s|ed)?|thrash(?:es|ed)?|outclass(?:es|ed)?|overpower(?:s|ed)?|dispatch(?:es|ed)?|spoil(?:s|ed)?|stop(?:s|ped)?|elimination|consecutive wins?|(?:inch|inches|slips?|scrapes?|eases?|breezes?|powers?|storms?|surges?) (?:past|into|through)|sends? \S+ home|semis|sees? off|crash(?:es)? out|shuts? down|sends? \S+ packing|rall(?:y|ies)|withstands?|outlasts?|grinds? out|romps?|obliterates?|trounces?|rebounds?|relegates?|books?|clinch(?:es)?|punch(?:es)? ticket|exits?|falls? to|keeps? .{1,30} alive|ends? \S+ run|makes? (?:the )?(?:Stage \d|playoffs?|semi|final))\b|\b\d{1,2}-\d{1,2}\b/i;
// "Vitality best The MongolZ", "power Spirit past Liquid": csak nagybetűs csapatnév előtt eredmény.
const BEST_VERB_RE = /\bbests? (?=[A-Z0-9])|\bpast (?:the )?(?=[A-Z0-9])/;
const EVENT_RE = /\b(?:Majors?|invites?|invited|qualifiers?|announce[sd]?|announcement|reveal(?:s|ed)?|confirm(?:s|ed)?|schedule[sd]?|format|prize pool|dates?|venue|cancel(?:s|led)?|circuit|tournament|event|draw|seeding|team list|attendees|ban(?:s|ned)?|rules?|integrity|return(?:s)? with|held|host(?:s|ed|ing)?|moved to|relocat\w*|compete|in place of)\b/;
const RANKING_RE = /\b(?:ranking|rankings|VRS|No\.\s?\d+|rating|race)\b/i;
const AWARD_RE = /^Top 20 players\b|\b(?:MVP|Hall of Fame|Player of the (?:Year|Month)|awards?)\b/i;

const TIER_ONE_RE = /\b(?:Major|IEM|BLAST|ESL Pro League|EPL|PGL|Esports World Cup|EWC|StarSeries|Cologne|Katowice)\b/i;
const HUNGARIAN_RE = /\b(?:torzsi|hungar(?:y|ian)|budapest|magyar)\b/i;

const CATEGORIES = {
  majorTitle: { key: 'majorTitle', label: 'Major-bajnok', emoji: '🏆', color: 0xffd700 },
  majorMatch: { key: 'majorMatch', label: 'Major-meccs', emoji: '⚔️', color: 0xffa500 },
  majorPreview: { key: 'majorPreview', label: 'Major-párosítások', emoji: '📋', color: 0xfbbf24 },
  title: { key: 'title', label: 'Tornagyőzelem', emoji: '🏆', color: 0xf5b301 },
  roster: { key: 'roster', label: 'Átigazolás / keret', emoji: '🔁', color: 0x3b82f6 },
  result: { key: 'result', label: 'Meccseredmény', emoji: '⚔️', color: 0xf97316 },
  award: { key: 'award', label: 'Díj / MVP', emoji: '⭐', color: 0xeab308 },
  ranking: { key: 'ranking', label: 'Ranglista', emoji: '📊', color: 0x8b5cf6 },
  event: { key: 'event', label: 'Torna / bejelentés', emoji: '📅', color: 0x22c55e },
  interview: { key: 'interview', label: 'Interjú', emoji: '🎙️', color: 0x14b8a6 },
  general: { key: 'general', label: 'E-sport hír', emoji: '📰', color: 0xe11d48 },
};

// --- Major felismerés ---

// "BLAST.tv Austin Major", "StarLadder Budapest Major", "IEM Cologne Major", "Austin Major".
const MAJOR_NAME_RE = /\b((?:(?:BLAST\.tv|BLAST|StarLadder|PGL|IEM|ESL|Perfect World)\s)?([A-Z][a-z]+(?:-[A-Z][a-z]+)?)\sMajor)\b(?!s)/;
const MAJOR_NAME_STOPWORDS = new Set(['The', 'A', 'This', 'First', 'Next', 'Last', 'Final', 'Every', 'Each', 'Their', 'His']);
// Egy Major akkor számít "épp futónak", ha az utóbbi napokban legalább kétszer szerepelt címben.
// (A szakaszok között legfeljebb néhány nap szünet van; egy puszta bejelentés nem aktiválja.)
const MAJOR_ACTIVE_WINDOW_MS = 5 * 24 * 60 * 60 * 1000;
const MAJOR_MIN_MENTIONS = 2;
const MAX_TRACKED_MENTIONS = 40;

// Egy cím alapján kiolvassa a Major nevét és városát ("BLAST.tv Austin Major" -> Austin).
function extractMajorName(text) {
  const match = String(text ?? '').match(MAJOR_NAME_RE);
  if (!match || MAJOR_NAME_STOPWORDS.has(match[2])) {
    return null;
  }
  return { name: match[1], city: match[2] };
}

// A friss címekből megtanulja, melyik Major fut épp: a meccsjelentések címében gyakran csak a város
// áll ("Nemiga see off M80 in Austin"), ezért kell tudni, hogy "Austin" most Major-helyszín.
function learnMajorCities(items, known = {}) {
  const cities = { ...known };
  for (const item of items) {
    const title = String(item?.title ?? '');
    if (QUOTE_TITLE_RE.test(title)) {
      continue;
    }
    const found = extractMajorName(title);
    const seenAt = item?.publishedAt ?? Date.now();
    // A már ismert város puszta említése is számít ("The Huns eliminate Lynn Vision in Budapest").
    const cityKeys = found ? [found.city] : Object.keys(cities).filter((city) => new RegExp(`\\b${city}\\b`).test(title));
    for (const city of cityKeys) {
      const previous = cities[city] ?? { name: found?.name ?? `${city} Major`, mentions: [] };
      const mentions = [...new Set([...(previous.mentions ?? []), seenAt])].sort((a, b) => a - b).slice(-MAX_TRACKED_MENTIONS);
      cities[city] = {
        // A hosszabb, szervezős nevet tartjuk meg ("BLAST.tv Austin Major" > "Austin Major").
        name: found && found.city === city && found.name.length > previous.name.length ? found.name : previous.name,
        mentions,
        lastSeenAt: mentions[mentions.length - 1],
      };
    }
  }
  return cities;
}

function activeMajorCities(cities, now = Date.now()) {
  return Object.entries(cities ?? {})
    .map(([city, info]) => {
      const recent = (info?.mentions ?? []).filter((ts) => ts <= now && now - ts <= MAJOR_ACTIVE_WINDOW_MS);
      return { city, name: info?.name ?? `${city} Major`, recentMentions: recent.length };
    })
    .filter((entry) => entry.recentMentions >= MAJOR_MIN_MENTIONS)
    // A legtöbbet emlegetett Major áll elöl: ha a cím csak "Major"-t ír, valószínűleg arról van szó.
    .sort((a, b) => b.recentMentions - a.recentMentions);
}

// --- A Majoron szereplő csapatok ---
// Sok Major-meccs címében se város, se "Major" nincs ("MOUZ beat PARIVISION and Imperial take down
// The MongolZ"). Ha egy eredményhírben két, a Major-hírekből ismert csapat szerepel, az Major-meccs.
const TEAM_TOKEN_STOPWORDS = new Set([
  'the', 'stage', 'major', 'majors', 'round', 'final', 'finals', 'semi', 'semis', 'playoffs', 'playoff', 'day', 'matchups',
  'match-ups', 'community', 'overtime', 'swiss', 'blast', 'blast.tv', 'starladder', 'iem', 'pgl', 'esl', 'bo1', 'bo3', 'ct',
  'ot', 'mvp', 'inferno', 'dust2', 'nuke', 'mirage', 'ancient', 'anubis', 'overpass', 'train', 'vertigo', 'official',
  'sources', 'media', 'final', 'group', 'favorites', 'favourites', 'hltv', 'vrs', 'no', 'top',
]);
const MAJOR_TEAM_WINDOW_MS = MAJOR_ACTIVE_WINDOW_MS;

function extractTeamTokens(title) {
  const tokens = new Set();
  for (const raw of String(title ?? '').match(TOKEN_RE) ?? []) {
    const token = raw.replace(/['’]s$/, '');
    const lower = token.toLowerCase();
    if (TEAM_TOKEN_STOPWORDS.has(lower) || TITLE_START_STOPWORDS.has(lower) || TRANSLATABLE_CAPITALIZED.has(lower)) {
      continue;
    }
    if (/^\d+(?:-\d+)?$/.test(token)) {
      continue;
    }
    if (looksLikeName(token) || /^[A-Z]/.test(token)) {
      tokens.add(token);
    }
  }
  return tokens;
}

function learnMajorTeams(title, known = {}, seenAt = Date.now(), cityNames = []) {
  const teams = { ...known };
  for (const token of extractTeamTokens(title)) {
    if (cityNames.includes(token)) {
      continue;
    }
    teams[token] = Math.max(Number(teams[token] ?? 0), seenAt);
  }
  return teams;
}

function activeMajorTeams(teams, now = Date.now()) {
  return new Set(Object.entries(teams ?? {})
    .filter(([, seenAt]) => seenAt <= now && now - seenAt <= MAJOR_TEAM_WINDOW_MS)
    .map(([token]) => token));
}

// A szakaszt csak a címből olvassuk: az összefoglalók gyakran korábbi szakaszokra utalnak vissza.
// "from Stage 1 into playoffs": a "from Stage N" nem a hír szakasza.
const STAGE_RULES = [
  { label: 'Nagydöntő', pattern: /\bgrand final\b/i },
  { label: 'Elődöntő', pattern: /\bsemi-?finals?\b|\bsemis\b|\bsemi\b/i },
  { label: 'Negyeddöntő', pattern: /\bquarter-?finals?\b|\bQF\b/ },
  { label: 'Stage 1', pattern: /(?<!from )\bStage 1\b/i },
  { label: 'Stage 2', pattern: /(?<!from )\bStage 2\b/i },
  { label: 'Stage 3', pattern: /(?<!from )\bStage 3\b/i },
  { label: 'Svájci csoportkör', pattern: /\b\d-\d pool\b|\bbest-of-ones?\b|\bBO1s?\b|\bgroup stage\b/i },
  { label: 'Rájátszás', pattern: /\bplayoffs?\b/i },
  { label: 'Döntő', pattern: /\bfinals\b|\bfinal\b(?! (?:round|group|stage|matches|match-?ups|days?|standings|Stage|playoff))/i },
  { label: 'Selejtező', pattern: /\bMRQs?\b|\bqualif(?:ier|iers|ying)\b/i },
];

function detectStage(title) {
  const rule = STAGE_RULES.find((entry) => entry.pattern.test(String(title ?? '')));
  return rule ? rule.label : null;
}

// Svájci rendszerű Major-szakaszra utaló kifejezések a címben ("Stage 2", "0-2 pool", "best-of-ones").
const SWISS_STAGE_RE = /\bStage [123]\b|\b\d-\d pool\b|\bbest-of-ones?\b|\bBO1s?\b/i;

function detectMajor(item, activeCities = [], { useDescription = false, activeTeams = null } = {}) {
  const title = String(item?.title ?? '');
  const description = String(item?.description ?? '');
  const stage = detectStage(title);
  const named = extractMajorName(title);
  if (named) {
    const known = activeCities.find((entry) => entry.city === named.city);
    return { isMajor: true, name: known?.name ?? named.name, stage };
  }
  const cityIn = (text) => activeCities.find((entry) => new RegExp(`\\b${entry.city}\\b`).test(text));
  const byCity = cityIn(title);
  if (byCity) {
    return { isMajor: true, name: byCity.name, stage };
  }
  if (/\bMajor\b(?!s)/.test(title)) {
    return { isMajor: true, name: activeCities[0]?.name ?? 'Major', stage };
  }
  // Meccshíreknél, ha épp fut egy Major: az összefoglaló a Majorra / a városra utal, a cím svájci
  // Major-szakaszt emleget, vagy két, a Major-hírekből ismert csapat szerepel benne.
  if (useDescription && activeCities.length > 0) {
    const descCity = cityIn(description);
    const knownTeams = activeTeams
      ? [...extractTeamTokens(title)].filter((token) => activeTeams.has(token)).length
      : 0;
    if (descCity || /\bMajor\b(?!s)/.test(description) || SWISS_STAGE_RE.test(title) || knownTeams >= 2) {
      return { isMajor: true, name: (descCity ?? activeCities[0]).name, stage };
    }
  }
  return { isMajor: false, name: null, stage: null };
}

function classifyNews(item, { includeInterviews = false, activeCities = [], activeTeams = null } = {}) {
  const title = String(item?.title ?? '').trim();
  // baseMajor: csak a cím alapján. matchMajor: meccshíreknél az összefoglaló is számít.
  const baseMajor = detectMajor(item, activeCities);
  const matchMajor = detectMajor(item, activeCities, { useDescription: true, activeTeams });
  const buildFlags = (major) => ({
    major: major.isMajor,
    tierOne: TIER_ONE_RE.test(title),
    hungarian: HUNGARIAN_RE.test(`${title} ${item?.description ?? ''} ${major.name ?? ''}`),
  });
  const result = (category, major = baseMajor) => ({
    skip: false, skipReason: null, category, flags: buildFlags(major), major,
  });

  const skipRule = SKIP_RULES.find((rule) => rule.pattern.test(title));
  if (skipRule) {
    // A Major-párosítások a meccsek előzetesei: Major idején ezek is fontosak.
    if (skipRule.preview && matchMajor.isMajor) {
      return result(CATEGORIES.majorPreview, matchMajor);
    }
    return { skip: true, skipReason: skipRule.reason, category: CATEGORIES.general, flags: buildFlags(baseMajor), major: baseMajor };
  }

  const signUp = SIGN_UP_RE.test(title);
  const isQuote = QUOTE_TITLE_RE.test(title);
  const rosterMatch = !signUp
    && !SCORE_RE.test(title)
    && (isQuote ? ROSTER_STRONG_RE.test(title) : ROSTER_RE.test(title));
  if (isQuote && !rosterMatch) {
    return {
      skip: !includeInterviews,
      skipReason: includeInterviews ? null : 'interjú / idézet',
      category: CATEGORIES.interview,
      flags: buildFlags(baseMajor),
      major: baseMajor,
    };
  }

  const isOfficial = /^official:/i.test(title);
  // "reigning Major champions Spirit": a címvédő említése nem bajnoki cím.
  const winTitle = title.replace(/\b(?:reigning|defending|former)\s+(?:[\w.]+\s+){0,2}champions?\b/gi, '');
  const titleWin = !isOfficial
    && TITLE_WIN_RE.test(winTitle)
    && (!NOT_A_TITLE_RE.test(winTitle) || /\b(?:title|trophy|champions?)\b/.test(winTitle));
  const isResult = RESULT_RE.test(title) || BEST_VERB_RE.test(title);

  if (AWARD_RE.test(title)) {
    return result(CATEGORIES.award);
  }
  if (titleWin) {
    return result(baseMajor.isMajor ? CATEGORIES.majorTitle : CATEGORIES.title);
  }
  if (rosterMatch) {
    return result(CATEGORIES.roster);
  }
  if (signUp) {
    return result(CATEGORIES.event);
  }
  if (isResult) {
    return matchMajor.isMajor ? result(CATEGORIES.majorMatch, matchMajor) : result(CATEGORIES.result);
  }
  if (RANKING_RE.test(title)) {
    return result(CATEGORIES.ranking);
  }
  if (EVENT_RE.test(title)) {
    return result(CATEGORIES.event);
  }
  return result(CATEGORIES.general);
}

// ---------------------------------------------------------------------------
// Fordítás névvédelemmel: a csapat-, játékos- és tornanevek angolul maradnak
// ---------------------------------------------------------------------------

// Nevek, amelyeket a gépi fordító szótári szónak venne (pl. "asap" -> "mielőbb", "paiN" -> "fájdalom"),
// vagy mondat elején állva nem ismerhetők fel névként.
const KNOWN_NAMES = [
  'The MongolZ', 'Natus Vincere', 'Ninjas in Pyjamas', 'Eternal Fire', 'Passion UA', 'Lynn Vision', 'Rare Atom',
  'Gaimin Gladiators', 'Inner Circle', 'Spirit Academy', 'FlyQuest RED', 'The Huns', 'Team Spirit', 'Team Vitality',
  'Team Liquid', 'Team Falcons', 'BetBoom Team', 'paiN Gaming', 'MOUZ NXT', 'G2 Esports', 'Virtus.pro', 'BC.Game',
  'Vitality', 'Spirit', 'Liquid', 'Falcons', 'Aurora', 'Astralis', 'Heroic', 'HEROIC', 'Legacy', 'Complexity',
  'Imperial', 'Wildcard', 'Monte', 'Apeks', 'Alliance', 'Rebels', 'Partizan', 'Sangal', 'Nexus', 'Sharks', 'Fluxo',
  'Venom', 'Endpoint', 'Astrum', 'Sashi', 'Metizport', 'Nemiga', 'GamerLegion', 'BetBoom', 'PARIVISION', 'ECSTATIC',
  'Intel Grand Slam', 'Esports World Cup', 'ESL Pro League', 'Hall of Fame',
  'asap', 'rain', 'frozen', 'device', 'ultimate', 'chopper', 'floppy', 'fear', 'grim', 'Grim', 'Lucky', 'lucky',
  'Techno', 'Hobbit', 'Perfecto', 'Magisk', 'broky', 'jabbi', 'npl', 'reck', 'hades', 'zonic', 'spooke', 'donk',
  'ropz', 'torzsi', 'karrigan', 'stavn', 'bodyy', 'misutaaa', 'dupreeh', 'marie', 'decenty', 'stanislaw',
];

// Nagybetűs, de nem név: nemzetiségek, régiók jelzői, hónapok, napok. Ezeket le kell fordítani.
const TRANSLATABLE_CAPITALIZED = new Set([
  'french', 'danish', 'swedish', 'brazilian', 'russian', 'ukrainian', 'polish', 'finnish', 'norwegian', 'estonian',
  'latvian', 'lithuanian', 'kazakh', 'kazakhstani', 'mongolian', 'chinese', 'asian', 'european', 'american', 'australian',
  'oceanic', 'turkish', 'israeli', 'bosnian', 'serbian', 'slovak', 'slovakian', 'czech', 'hungarian', 'romanian',
  'bulgarian', 'portuguese', 'spanish', 'italian', 'german', 'british', 'english', 'argentinian', 'argentine', 'chilean',
  'mexican', 'canadian', 'dutch', 'belgian', 'swiss', 'austrian', 'latin', 'nordic', 'scandinavian', 'balkan', 'baltic',
  'arab', 'arabian', 'saudi', 'indian', 'japanese', 'korean', 'vietnamese', 'thai', 'indonesian', 'filipino', 'malaysian',
  'georgian', 'armenian', 'belarusian', 'uzbek', 'kyrgyz', 'croatian', 'slovenian', 'greek', 'irish', 'scottish',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'i', 'majors',
  // népnevek főnévként
  'dane', 'danes', 'swede', 'swedes', 'brazilians', 'frenchman', 'finn', 'finns', 'pole', 'poles', 'russians',
  'ukrainians', 'kazakhs', 'mongolians', 'americans', 'europeans', 'turks', 'israelis', 'bosnians', 'serbs', 'brits',
  'norwegians', 'estonians', 'latvians', 'lithuanians', 'germans', 'czechs', 'slovaks', 'hungarians', 'romanians',
  'bulgarians', 'spaniards', 'italians', 'australians', 'canadians', 'argentinians', 'chileans', 'mexicans',
  // országok, kontinensek, égtájak
  'denmark', 'sweden', 'brazil', 'france', 'finland', 'poland', 'russia', 'ukraine', 'kazakhstan', 'mongolia', 'china',
  'europe', 'asia', 'america', 'oceania', 'africa', 'germany', 'turkey', 'israel', 'bosnia', 'herzegovina', 'serbia',
  'slovakia', 'czechia', 'hungary', 'romania', 'bulgaria', 'portugal', 'spain', 'italy', 'australia', 'canada',
  'argentina', 'chile', 'mexico', 'netherlands', 'belgium', 'switzerland', 'austria', 'norway', 'estonia', 'latvia',
  'lithuania', 'belarus', 'japan', 'korea', 'india', 'qatar', 'united', 'states', 'kingdom', 'north', 'south', 'east',
  'west', 'eastern', 'western', 'northern', 'southern', 'central',
]);

// Egy HLTV-cím elején álló, de nem név szavak.
const TITLE_START_STOPWORDS = new Set([
  'the', 'a', 'an', 'new', 'new-look', 'live', 'round', 'matches', 'media', 'official', 'short', 'where', 'what', 'who',
  'how', 'why', 'when', 'after', 'before', 'with', 'in', 'on', 'stomps', 'overtime', 'stat', 'top', 'team', 'best',
  'first', 'last', 'day', 'week', 'ex', 'former', 'report', 'sources', 'valve',
]);

// Egy "X bench/sign ..." cím után álló, de nem név szavak.
const ROSTER_OBJECT_STOPWORDS = new Set([
  'a', 'an', 'the', 'their', 'his', 'two', 'three', 'four', 'five', 'trio', 'duo', 'academy', 'roster', 'core', 'coach',
  'player', 'players', 'entire', 'new', 'whole', 'star', 'veteran', 'captain', 'igl', 'awper', 'rifler', 'youngster',
  'prospect', 'talent', 'ex', 'former', 'up', 'for', 'with', 'in', 'on', 'to', 'and', 'of', 'himself',
]);

const TOKEN_RE = /[A-Za-z0-9][A-Za-z0-9.'’&-]*[A-Za-z0-9]|[A-Za-z0-9]/g;
const ROSTER_VERB_RE = /\b(?:sign|signs|add|adds|bench|benches|release|releases|replace|replaces|part ways with|parts ways with|promote|promotes|loan|loans|recruit|recruits)\s+([A-Za-z0-9][\w.'-]*)(?:\s+and\s+([A-Za-z0-9][\w.'-]*))?/gi;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function looksLikeName(token) {
  // Sorszámok és mértékes összetételek nem nevek: "10th", "1.67-rated", "30-hour", "28-year-old".
  if (/^\d[\d.,]*(?:st|nd|rd|th|s)?$/i.test(token) || /^\d[\d.,]*-[a-z-]+$/i.test(token)) {
    return false;
  }
  if (/\d/.test(token) && /[a-z]/i.test(token)) {
    return true;
  }
  if (/[A-Z]{2,}/.test(token) && !/[a-z]/.test(token)) {
    return true;
  }
  return /[A-Z]/.test(token.slice(1)) && /[a-z]/.test(token);
}

function stripPossessive(value) {
  return value.replace(/['’]s$/, '');
}

function collectTitleNames(title) {
  const names = new Set();
  const text = String(title ?? '').replace(/^official:\s*/i, '');
  const firstToken = text.match(TOKEN_RE)?.[0];
  if (firstToken && /^[a-z]/.test(firstToken) && !TITLE_START_STOPWORDS.has(firstToken.toLowerCase())) {
    names.add(stripPossessive(firstToken));
  }
  for (const match of text.matchAll(ROSTER_VERB_RE)) {
    for (const candidate of [match[1], match[2]]) {
      const cleaned = candidate ? stripPossessive(candidate.replace(/[.,;:]+$/, '')) : '';
      if (cleaned && !ROSTER_OBJECT_STOPWORDS.has(cleaned.toLowerCase())) {
        names.add(cleaned);
      }
    }
  }
  for (const token of text.match(TOKEN_RE) ?? []) {
    const cleaned = stripPossessive(token);
    const lower = cleaned.toLowerCase();
    if (TITLE_START_STOPWORDS.has(lower) || TRANSLATABLE_CAPITALIZED.has(lower)) {
      continue;
    }
    if (looksLikeName(cleaned) || /^[A-Z]/.test(cleaned)) {
      names.add(cleaned);
    }
  }
  return names;
}

function findProtectedSpans(text, title) {
  const spans = [];
  const taken = new Array(text.length).fill(false);
  const claim = (start, end) => {
    if (end <= start) {
      return;
    }
    for (let i = start; i < end; i += 1) {
      if (taken[i]) {
        return;
      }
    }
    for (let i = start; i < end; i += 1) {
      taken[i] = true;
    }
    spans.push({ start, end });
  };
  const claimAll = (name) => {
    // Kötőjeles összetételben ("Vitality-FaZe") nem vágjuk ki a nevet: az egészet a 3. lépés védi.
    const re = new RegExp(`(?<![\\w.-])${escapeRegExp(name)}(?![\\w]|-\\w)`, 'g');
    for (const match of text.matchAll(re)) {
      claim(match.index, match.index + match[0].length);
    }
  };

  // 1) Ismert nevek, a hosszabbak elsőként, hogy pl. a "Team Spirit" ne essen szét.
  [...new Set(KNOWN_NAMES)].sort((a, b) => b.length - a.length).forEach(claimAll);

  // 2) A címben névként szereplő szavak (pl. kisbetűs játékosnevek: "spooke joins OG").
  [...collectTitleNames(title)].sort((a, b) => b.length - a.length).forEach(claimAll);

  // 3) Heurisztika: vegyes kis-nagybetűs vagy számot tartalmazó tokenek, rövidítések,
  //    és mondat közbeni nagybetűs szavak sorozatai (pl. "PGL Singapore Major").
  const tokens = [...text.matchAll(TOKEN_RE)].map((match) => {
    const value = stripPossessive(match[0]);
    return { value, start: match.index, end: match.index + value.length };
  });
  let runStart = null;
  let runEnd = null;
  const flushRun = () => {
    if (runStart !== null) {
      claim(runStart, runEnd);
    }
    runStart = null;
    runEnd = null;
  };
  for (const token of tokens) {
    const before = text.slice(0, token.start);
    const isSentenceStart = token.start === 0 || /[.!?:;]\s+["“]?$/.test(before) || /^["“]$/.test(before);
    const lower = token.value.toLowerCase();
    const capitalized = /^[A-Z]/.test(token.value);
    const nameLike = looksLikeName(token.value)
      || (capitalized && !isSentenceStart && !TRANSLATABLE_CAPITALIZED.has(lower));
    const gapIsSpace = runEnd !== null && text.slice(runEnd, token.start) === ' ';
    if (nameLike) {
      if (runStart !== null && gapIsSpace) {
        runEnd = token.end;
      } else {
        flushRun();
        runStart = token.start;
        runEnd = token.end;
      }
    } else if (runStart !== null && gapIsSpace && /^\d+$/.test(token.value)) {
      // Számra végződő nevek egyben maradnak: "Stage 2", "Top 20".
      runEnd = token.end;
    } else {
      flushRun();
    }
  }
  flushRun();

  return spans.sort((a, b) => a.start - b.start);
}

function placeholderFor(index) {
  const letters = 'abcdefghijklmnopqrstuvwyz';
  const first = letters[index % letters.length];
  const second = index >= letters.length ? letters[Math.floor(index / letters.length) - 1] : '';
  return `Zq${second}${first}x`;
}

function protectNames(text, title) {
  const spans = findProtectedSpans(text, title);
  const entries = [];
  const byName = new Map();
  let masked = '';
  let cursor = 0;
  for (const span of spans) {
    const name = text.slice(span.start, span.end);
    let token = byName.get(name);
    if (!token) {
      token = placeholderFor(entries.length);
      byName.set(name, token);
      entries.push({ token, name });
    }
    masked += text.slice(cursor, span.start) + token;
    cursor = span.end;
  }
  masked += text.slice(cursor);
  return { masked, entries };
}

// --- Magyar toldalékolás a visszaírt nevekhez ---

const BACK_VOWELS = 'aáoóuú';
const FRONT_ROUNDED_VOWELS = 'öőüű';
const NEUTRAL_VOWELS = 'eéiíy';
const ALL_VOWELS = `${BACK_VOWELS}${FRONT_ROUNDED_VOWELS}${NEUTRAL_VOWELS}`;

// A számra végződő neveket magyarul a számnév szerint ragozzuk ("G2" = "gé-kettő").
const DIGIT_ENDINGS = {
  0: { vowelFinal: true, harmony: 'back', consonant: '' },
  1: { vowelFinal: false, harmony: 'front', consonant: 'gy' },
  2: { vowelFinal: true, harmony: 'frontRounded', consonant: '' },
  3: { vowelFinal: false, harmony: 'back', consonant: 'm' },
  4: { vowelFinal: false, harmony: 'front', consonant: 'gy' },
  5: { vowelFinal: false, harmony: 'frontRounded', consonant: 't' },
  6: { vowelFinal: false, harmony: 'back', consonant: 't' },
  7: { vowelFinal: false, harmony: 'front', consonant: 't' },
  8: { vowelFinal: false, harmony: 'back', consonant: 'c' },
  9: { vowelFinal: false, harmony: 'front', consonant: 'c' },
};

function describeNameEnding(name) {
  const lastChar = name.slice(-1);
  if (/\d/.test(lastChar)) {
    return DIGIT_ENDINGS[lastChar];
  }
  const letters = name.toLowerCase().replace(/[^a-záéíóöőúüűy]/g, '');
  let harmony = 'front';
  for (let i = letters.length - 1; i >= 0; i -= 1) {
    const ch = letters[i];
    if (BACK_VOWELS.includes(ch)) {
      harmony = 'back';
      break;
    }
    if (FRONT_ROUNDED_VOWELS.includes(ch)) {
      harmony = 'frontRounded';
      break;
    }
  }
  const last = lastChar.toLowerCase();
  return {
    vowelFinal: ALL_VOWELS.includes(last),
    harmony,
    consonant: /[a-z]/.test(last) ? last : '',
  };
}

// [hátul képzett, elöl képzett, ajakkerekítéses elöl képzett]
const SUFFIX_CLASSES = [
  ['nak', 'nek', 'nek'],
  ['ban', 'ben', 'ben'],
  ['ba', 'be', 'be'],
  ['ból', 'ből', 'ből'],
  ['ra', 're', 're'],
  ['ról', 'ről', 'ről'],
  ['nál', 'nél', 'nél'],
  ['hoz', 'hez', 'höz'],
  ['tól', 'től', 'től'],
  ['on', 'en', 'ön'],
];
const ACCUSATIVE_FORMS = new Set(['t', 'ot', 'et', 'öt', 'at']);
const INSTRUMENTAL_RE = /^(?:[a-z]{0,2}al|[a-z]{0,2}el)$/;

function fixSuffix(name, suffix) {
  const lowerSuffix = suffix.toLowerCase();
  if (!lowerSuffix) {
    return '';
  }
  const ending = describeNameEnding(name);
  const harmonyIndex = ending.harmony === 'back' ? 0 : ending.harmony === 'frontRounded' ? 2 : 1;

  if (ACCUSATIVE_FORMS.has(lowerSuffix)) {
    if (ending.vowelFinal || ['s', 'z', 'n', 'l', 'r', 'j'].includes(ending.consonant)) {
      return 't';
    }
    return ['ot', 'et', 'öt'][harmonyIndex];
  }

  if (INSTRUMENTAL_RE.test(lowerSuffix)) {
    const vowel = ending.harmony === 'back' ? 'al' : 'el';
    if (ending.vowelFinal || !ending.consonant) {
      return `v${vowel}`;
    }
    // Hasonulás: "MOUZ-zal", "asap-pal", "S21-gyel", "3DMAX-szal" (az x kiejtése "iksz").
    const doubled = ending.consonant === 'x' ? 'sz' : ending.consonant;
    return `${doubled}${vowel}`;
  }

  for (const variants of SUFFIX_CLASSES) {
    if (variants.includes(lowerSuffix)) {
      return variants[harmonyIndex];
    }
  }
  return lowerSuffix;
}

function restoreNames(translated, entries) {
  if (!entries.length) {
    return { text: translated, complete: true };
  }
  const byToken = new Map(entries.map((entry) => [entry.token.toLowerCase(), entry.name]));
  const seen = new Set();
  const pattern = /(^|[\s("“„])([Aa]z?\s+)?(zq[a-z]{1,2}x)(?:-?([a-záéíóöőúüű]+))?/gi;
  const text = translated.replace(pattern, (match, lead, article, token, suffix) => {
    const name = byToken.get(token.toLowerCase());
    if (!name) {
      return match;
    }
    seen.add(token.toLowerCase());
    let prefix = '';
    if (article) {
      const firstLetter = name[0].toLowerCase();
      // Magánhangzóval kezdődő név, vagy 1-gyel / 5-tel kezdődő ("egy", "öt"): "az".
      const startsWithVowel = 'aáeéiíoóöőuúüű15'.includes(firstLetter);
      prefix = `${article[0] === 'A' ? 'A' : 'a'}${startsWithVowel ? 'z' : ''} `;
    }
    const fixed = suffix ? fixSuffix(name, suffix) : '';
    return `${lead}${prefix}${name}${fixed ? `-${fixed}` : ''}`;
  });
  const complete = seen.size === byToken.size && !/zq[a-z]{1,2}x/i.test(text);
  return { text, complete };
}

function tidyTranslation(text) {
  return String(text ?? '')
    // A fordító az angol többes számot hagyja meg ("Majors-t"); magyarul "Majorokat".
    .replace(/\bMajors-(?:t|ot|et)\b/g, 'Majorokat')
    .replace(/\bMajors\b/g, 'Majorok')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function translateSummary(description, { title = '', translate = translateToHungarianDetailed } = {}) {
  const source = String(description ?? '').trim();
  if (!source) {
    return { text: '', translated: false };
  }

  const { masked, entries } = protectNames(source, title);
  let result;
  try {
    result = await translate(masked, { allowSourceFallback: false });
  } catch {
    return { text: source, translated: false };
  }
  if (!result?.ok || !result.text) {
    return { text: source, translated: false };
  }

  const restored = restoreNames(result.text, entries);
  if (!restored.complete) {
    return { text: source, translated: false };
  }
  return { text: tidyTranslation(restored.text), translated: true };
}

module.exports = {
  CATEGORIES,
  activeMajorCities,
  activeMajorTeams,
  classifyNews,
  detectMajor,
  learnMajorCities,
  learnMajorTeams,
  decodeEntities,
  parseHltvRss,
  protectNames,
  restoreNames,
  translateSummary,
};
