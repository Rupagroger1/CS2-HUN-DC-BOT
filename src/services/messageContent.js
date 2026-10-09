// Üzenet-tartalom közös segédei a védelemhez (biztonsági őr, régi spamszűrő, meghívó-szűrő): a linkek felismerése séma
// nélkül is, az üzenet minden szöveges része (embed, továbbított üzenet, szavazás), a csatolmányok és a meghívó-kódok.
// A Discord a séma nélküli címeket (pelda.ru/x) is kattinthatóvá teszi, ezért a védelem sem nézheti csak a https://-t.

// Magabiztosan linknek számító végződések: ezekkel a séma nélküli cím is link (a hétköznapi szövegben ritkán fordul elő).
const STRONG_TLDS = [
  'com', 'net', 'org', 'info', 'biz', 'xyz', 'top', 'site', 'online', 'store', 'shop', 'live', 'fun', 'gift', 'club', 'vip',
  'link', 'click', 'app', 'dev', 'io', 'gg', 'cc', 'ru', 'su', 'cn', 'tk', 'ml', 'ga', 'cf', 'gq', 'ws', 'icu', 'work', 'win',
  'bid', 'stream', 'download', 'lol', 'wtf', 'buzz', 'pw', 'one', 'ink', 'lat', 'today', 'world', 'space', 'website', 'tech',
  'host', 'trade', 'party', 'loan', 'date', 'racing', 'cam', 'rest', 'cloud', 'page', 'pro', 'mobi', 'hu',
  // A gyakran visszaélt új végződések (a teljes IANA-lista a jobb megoldás):
  'sbs', 'cfd', 'cyou', 'support', 'help', 'life', 'bond', 'monster', 'quest', 'autos', 'boats', 'beauty', 'hair',
  'makeup', 'skin', 'yachts', 'xxx', 'sex', 'porn', 'adult', 'bet', 'casino', 'poker', 'digital', 'network', 'codes', 'exchange',
  'finance', 'wiki', 'fans', 'moe', 'guru', 'ninja', 'rocks', 'social', 'jobs', 'gifts', 'deals', 'sale',
];
// Rövid, országkódos végződések, amelyek szavakkal is egyeznek (to, me, it, no, at...): csak www. előtaggal vagy elérési úttal
// számítanak linknek, hogy a sima szöveg („ez.is”, „ok.no”) ne legyen téves találat.
const WEAK_TLDS = ['co', 'tv', 'ly', 'me', 'to', 'it', 'no', 'at', 'us', 'de', 'es', 'se', 'fi', 'ro', 'sk', 'cz', 'ua', 'eu', 'uk', 'ch', 'fr', 'nl', 'pl',
  'in', 'is', 'id', 'im', 'ai', 'la', 'so', 'tw', 'hk', 'sg', 'ph', 'th', 'tr', 'ir', 'ae', 'sa', 'il', 'za', 'ng', 'ke', 'eg', 'vn', 'kr', 'jp',
  'br', 'mx', 'ar', 'nz', 'au', 'ca', 'nu', 'ac', 'fm', 'gl', 'gs', 'md', 'mn', 'ms', 'mu', 'pm', 'sc', 'st', 'tf', 'vg', 'yt', 'by', 'kz',
  'lv', 'lt', 'ee', 'bg', 'rs', 'si', 'hr', 'dk', 'li', 'lu', 'be', 'pt', 'gr', 'sh',
  // Fájlnévnek is kinéző végződések (setup.zip, kep.mov): csak www. előtaggal vagy elérési úttal számítanak linknek.
  'zip', 'mov'];

const TLD_ALTERNATION = [...STRONG_TLDS, ...WEAK_TLDS].join('|');
const STRONG_TLD_SET = new Set(STRONG_TLDS);
// Szó- és csevegő-rövidítésnek nem kinéző végződések: ezek útvonal és www. nélkül is linknek számítanak. A többi erős végződés
// (gg, lol, top, one, pro, live...) szavakkal is egyezik („ennyi volt.gg”, „Szia.Top”, a „peti.gg” Discord-név), ezért ott a
// séma és útvonal nélküli cím csak kötőjellel / számjeggyel („discord-nitro.top”, „cs2-skins.shop”) számít linknek.
// Az utánzó / listás címeket az adathalász-ellenőrzés ettől függetlenül, laza kinyeréssel is megtalálja.
const UNMISTAKABLE_TLD_SET = new Set(['com', 'xyz', 'ru', 'su', 'cn', 'tk', 'ml', 'ga', 'cf', 'gq', 'ws', 'icu', 'pw', 'biz', 'hu']);

// A Discord a címet a következő szóközig / '<'-ig számítja (a zárójel és a '>' a cím része), ezért mindkét értelmezést nézzük.
const SCHEME_LOOSE_RE = /(?:https?|ftp):\/\/[^\s<]+/giu;
const SCHEME_URL_RE = /(?:https?|ftp):\/\/[^\s<>()]+/giu;
// host.tld[:port][/út]: előtte nem állhat betű, szám, @ (e-mail), pont, perjel (a séma nélküli cím közepe) vagy kötőjel.
const BARE_URL_RE = new RegExp(
  `(?<![\\p{L}\\p{N}@./:_-])((?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?\\.)+(${TLD_ALTERNATION}))(?![\\p{L}\\p{N}@-])(:\\d{1,5})?(\\/[^\\s<>()]*|[?#][^\\s<>()]+)?`,
  'giu',
);

// A link végén a Markdown-lezárók és az írásjelek nem a cím részei (**https://pelda.ru**, ||pelda.ru||, `pelda.ru`).
const TRAILING_NOISE_RE = /[\s)\]}>.,;:!?'"*_~|`\\]+$/u;

const NOISE_CHARS = new Set(')]}>.,;:!?\'"*_~|`\\');
function cleanTrailing(raw) {
  const value = String(raw ?? '');
  let end = value.length;
  while (end > 0 && (NOISE_CHARS.has(value[end - 1]) || /\s/u.test(value[end - 1]))) end -= 1;
  return value.slice(0, end);
}

// A szövegben lévő linkek (séma nélküliek is, https:// előtaggal kiegészítve), a Markdown-zaj nélkül.
// Alapból a szigorú értelmezés: a szavakkal egyező végződésű, útvonal nélküli „valami.vég” alak (Szia.Top, peti.gg) nem link,
// és a kód-részletek (`java.net`) sem. { loose: true } (csak az adathalász-ellenőrzés használja): ezeket is megtartja.
function extractUrls(text, { loose = false } = {}) {
  const source = String(text ?? '');
  if (!source) return [];
  const urls = [];
  const seen = new Set();
  const add = (url) => {
    const cleaned = cleanTrailing(url);
    if (cleaned && !seen.has(cleaned)) { seen.add(cleaned); urls.push(cleaned); }
  };
  for (const match of source.matchAll(SCHEME_LOOSE_RE)) add(match[0]);
  for (const match of source.matchAll(SCHEME_URL_RE)) add(match[0]);
  let rest = source.replace(SCHEME_URL_RE, ' ');
  if (!loose) rest = rest.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  for (const match of rest.matchAll(BARE_URL_RE)) {
    const host = match[1].toLowerCase();
    const tld = match[2].toLowerCase();
    const path = match[4] ?? '';
    if (!STRONG_TLD_SET.has(tld) && !path && !host.startsWith('www.')) continue;
    if (!loose && !path && !host.startsWith('www.')) {
      // „Szia.Top”: mondatvég + nagy kezdőbetűs szó nem cím.
      if (match[2][0] !== match[2][0].toLowerCase() && match[2] !== match[2].toUpperCase()) continue;
      if (!UNMISTAKABLE_TLD_SET.has(tld) && !/[-\d]/.test(host.slice(0, -(tld.length + 1)))) continue;
    }
    add(`https://${cleanTrailing(`${match[1]}${match[3] ?? ''}${path}`)}`);
  }
  return urls;
}

// Csak az adathalász-ellenőrzéshez: bármilyen végződésű „valami.vég” alakú név (a link-felismerés szűkebb, hogy a sima szöveg
// ne legyen link), mert az utánzó / listás név attól még veszélyes, hogy a végződés (.sbs, .co, .zip...) nincs a listában.
const LOOSE_HOST_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_.-])((?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?\\.)+(?:${TLD_ALTERNATION}|xn--[a-z0-9-]{2,59}))(?![\\p{L}\\p{N}-])`,
  'giu',
);

function safeDecode(text) {
  return String(text ?? '').replace(/(?:%[0-9a-f]{2})+/gi, (chunk) => {
    try { return decodeURIComponent(chunk); } catch { return chunk; }
  });
}

// Minden állomásnév-jelölt: a linkek, a laza „név.vég” alakok, és a százalék-kódolt (átirányítóba csomagolt) belső linkek is.
function extractHostCandidates(text) {
  const source = String(text ?? '');
  const decoded = safeDecode(source);
  const hosts = new Set();
  for (const url of extractUrls(decoded === source ? source : `${source} ${decoded}`, { loose: true })) {
    const host = hostnameOf(url);
    if (host) hosts.add(host);
  }
  for (const match of decoded.matchAll(LOOSE_HOST_RE)) hosts.add(normalizeHost(match[1]));
  return [...hosts];
}

function normalizeHost(host) {
  return String(host ?? '').toLowerCase().replace(/[*_~|`\\]+$/u, '').replace(/^www\./, '').replace(/\.$/, '');
}

// A cím állomásneve; hibás cím esetén is megpróbálja kinyerni (a támadó ne tudjon „értelmezhetetlen” címmel kibújni).
function hostnameOf(rawUrl) {
  const cleaned = cleanTrailing(rawUrl);
  if (!cleaned) return null;
  try {
    const host = normalizeHost(new URL(cleaned).hostname);
    return host || null;
  } catch {
    const match = cleaned.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^\s/?#@]*@)?([^\s/?#:]+)/iu);
    const host = match ? normalizeHost(match[1]) : '';
    return host || null;
  }
}

// Az üzenet minden szöveges része: tartalom, embedek (a késve érkező link-előnézet is), továbbított üzenetek és a szavazás.
// Komponensek (link-gombok, Components V2 szöveg / szakasz / konténer / galéria): rekurzívan minden szöveg és cím.
function componentText(components, parts, depth = 0) {
  if (depth > 6) return;
  for (const component of components ?? []) {
    if (!component) continue;
    // discord.js: a levélmezők a component.data-ban, a gyerekek (components, accessory, items) a példány mezőiben vannak.
    const data = component.data ?? component;
    for (const key of ['content', 'url', 'label', 'description', 'placeholder']) {
      if (typeof data[key] === 'string' && data[key]) parts.push(data[key]);
    }
    const media = component.media ?? data.media;
    if (media?.url) parts.push(media.url);
    const file = component.file ?? data.file;
    if (file?.url) parts.push(file.url);
    for (const item of Array.isArray(component.items ?? data.items) ? (component.items ?? data.items) : []) {
      const itemMedia = item?.media ?? item?.data?.media;
      if (itemMedia?.url) parts.push(itemMedia.url);
      if (item?.description ?? item?.data?.description) parts.push(item.description ?? item.data.description);
    }
    const accessory = component.accessory ?? data.accessory;
    if (accessory) componentText([accessory], parts, depth + 1);
    componentText(component.components ?? data.components, parts, depth + 1);
  }
}

// Az embed szövegét (cím, leírás, mezők) csak akkor vesszük a küldő szövegének, ha az embedet maga a küldő (bot, webhook) írta.
// Embedet tag nem küldhet: az övé a Discord által a linkből generált előnézet, aminek a szövegét harmadik fél írta (egy
// figyelmeztető cikk leírásában szerepelhet „steamcomrnunity.com”), így az embedből csak a címek (url) számítanak.
function collectMessageText(message, { embedText = Boolean(message?.author?.bot || message?.webhookId) } = {}) {
  const parts = [];
  const pushEmbeds = (embeds) => {
    for (const embed of embeds ?? []) {
      if (embed.url) parts.push(embed.url);
      if (embed.author?.url) parts.push(embed.author.url);
      if (!embedText) continue;
      if (embed.title) parts.push(embed.title);
      if (embed.description) parts.push(embed.description);
      if (embed.author?.name) parts.push(embed.author.name);
      if (embed.footer?.text) parts.push(embed.footer.text);
      for (const field of Array.isArray(embed.fields) ? embed.fields : []) {
        if (field?.name) parts.push(field.name);
        if (field?.value) parts.push(field.value);
      }
    }
  };

  if (message?.content) parts.push(message.content);
  pushEmbeds(message?.embeds);
  componentText(message?.components, parts);

  // Továbbított üzenet: a szöveg és a csatolmány a pillanatképben van, a külső üzenet tartalma üres.
  for (const snapshot of message?.messageSnapshots?.values?.() ?? []) {
    if (snapshot?.content) parts.push(snapshot.content);
    pushEmbeds(snapshot?.embeds);
    componentText(snapshot?.components, parts);
  }

  // Szavazás: a kérdés és a válaszok szabad szöveg, amit szintén a bot nevében senki nem ellenőriz.
  const poll = message?.poll;
  if (poll) {
    if (poll.question?.text) parts.push(poll.question.text);
    for (const answer of poll.answers?.values?.() ?? []) {
      if (answer?.text) parts.push(answer.text);
    }
  }
  return parts.join(' ');
}

// A csatolmányok száma a továbbított üzenetekkel együtt.
function attachmentCount(message) {
  let count = message?.attachments?.size ?? 0;
  for (const snapshot of message?.messageSnapshots?.values?.() ?? []) count += snapshot?.attachments?.size ?? 0;
  return count;
}

// Discord-meghívó: discord.gg/kód, discord.com/invite/kód, discordapp.com/invite/kód (séma és www. nélkül is).
const INVITE_SOURCE = '(?:https?:\\/\\/)?(?:www\\.)?(?:discord\\.gg|discord(?:app)?\\.com\\/invite)\\/([\\w-]+)';

// A cím szerint (a böngésző értelmezésében) meghívó-e: a port, a Unicode-pont, a fordított perjel, a „/./”, a „/../” és a
// láthatatlan karakterek mind kiesnek az URL-értelmezésnél, így a reguláris kifejezés által elmulasztott alakok is látszanak.
function inviteCodesFromUrl(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return []; }
  const host = url.hostname.replace(/\.$/, '').replace(/^(?:www|ptb|canary)\./, '');
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => safeDecode(segment));
  if (host === 'discord.gg') return segments[0] === 'invite' && segments[1] ? [segments[1], segments[0]] : segments.slice(0, 1);
  if (host === 'discord.com' || host === 'discordapp.com') {
    return segments[0]?.toLowerCase() === 'invite' && segments[1] ? [segments[1]] : [];
  }
  return [];
}

// Az üzenetben lévő összes meghívó-kód (nem csak az első): egy engedélyezett meghívó mellett elbújtatott idegen is látszik.
function extractInviteCodes(text) {
  const source = String(text ?? '');
  const decoded = safeDecode(source);
  const codes = [];
  const add = (code) => { if (code && !codes.includes(code)) codes.push(code); };
  for (const match of decoded.matchAll(new RegExp(INVITE_SOURCE, 'gi'))) add(match[1]);
  for (const match of source.matchAll(new RegExp(INVITE_SOURCE, 'gi'))) add(match[1]);
  for (const url of extractUrls(decoded === source ? source : `${source} ${decoded}`)) {
    for (const code of inviteCodesFromUrl(url)) add(code);
  }
  return codes;
}

// Kép, GIF, fájl vagy link van az üzenetben? (A Discord-meghívókat a meghívó-szűrő kezeli, azokat itt nem nézzük.)
function hasMediaOrLink(message) {
  if (attachmentCount(message) > 0) return true;
  return extractUrls(collectMessageText(message)).some((url) => inviteCodesFromUrl(url).length === 0);
}

module.exports = {
  attachmentCount,
  cleanTrailing,
  collectMessageText,
  extractHostCandidates,
  extractInviteCodes,
  inviteCodesFromUrl,
  extractUrls,
  hasMediaOrLink,
  hostnameOf,
};
