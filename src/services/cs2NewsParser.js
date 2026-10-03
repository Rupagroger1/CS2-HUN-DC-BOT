// A Valve CS2-posztjainak (Steam közösségi bejelentések) BBCode-értelmezője.
// A nyers BBCode-ból blokkokat épít: címsor, bekezdés, lista (beágyazva is), kategória ("[ GAMEPLAY ]"),
// táblázat, elválasztó és média (kép, videó-előnézet, YouTube). A szöveg Discord-Markdown:
// a félkövér/dőlt/áthúzott/link megmarad, a konzolparancsok (sv_valami_ertek) `kód` formát kapnak,
// minden más Markdown-jel escape-elve van.

const STEAM_APP_ID = 730;
const STEAM_CLAN_IMAGE_BASE = 'https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/clans';

const INLINE_TAGS = new Set(['b', 'i', 'u', 's', 'strike', 'url', 'spoiler', 'code', 'noparse', 'color', 'size', 'center']);
const MEDIA_TAGS = new Set(['img', 'video', 'previewyoutube', 'youtube']);
const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'list', 'olist', '*', 'hr', 'carousel', 'quote',
  'table', 'tr', 'th', 'td', 'expand',
]);
const KNOWN_TAGS = new Set([...INLINE_TAGS, ...MEDIA_TAGS, ...BLOCK_TAGS]);

// [tag], [/tag], [tag=érték], [tag attr="x" ...]. A "\[" escape-elt zárójel nem tag (pl. "\[ MISC ]").
const TAG_RE = /(?<!\\)\[(\/?)([a-z][a-z0-9]*|\*)(?:=("[^"]*"|'[^']*'|[^\]\s]*))?((?:\s+[a-z_][\w-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s\]]+))*)\s*\]/gi;
const ATTR_RE = /([a-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))/gi;
// Konzolváltozók, parancsok, entitásnevek: sv_clantags_enabled, custom_hud_layout, HUD_BUYMENU_VISIBLE.
const CODE_TOKEN_RE = /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g;
const CATEGORY_RE = /^\[\s*([^[\]]{2,60}?)\s*\]$/;
const BULLET_LINE_RE = /^[-–•]\s+/;
const HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', trade: '™', reg: '®', copy: '©',
};

function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function unquote(value) {
  if (value == null) {
    return null;
  }
  const trimmed = String(value).trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseAttributes(rawAttributes) {
  const attributes = {};
  for (const match of String(rawAttributes || '').matchAll(ATTR_RE)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function resolveSteamAssetUrl(rawValue) {
  if (!rawValue) {
    return null;
  }
  const value = decodeEntities(String(rawValue).trim()).replace(/\{STEAM_CLAN_IMAGE\}/gi, STEAM_CLAN_IMAGE_BASE);
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// --- BBCode -> fa ---

function parseBbcodeTree(source) {
  const root = { tag: 'root', value: null, attrs: {}, children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  let cursor = 0;

  const pushText = (text) => {
    if (text) {
      top().children.push({ text });
    }
  };
  const popTo = (index) => {
    stack.length = Math.max(1, index);
  };
  const findOpen = (predicate) => {
    for (let index = stack.length - 1; index > 0; index -= 1) {
      if (predicate(stack[index].tag)) {
        return index;
      }
    }
    return -1;
  };

  for (const match of source.matchAll(TAG_RE)) {
    const [raw, closing, rawName, rawValue, rawAttributes] = match;
    const name = rawName.toLowerCase();
    if (!KNOWN_TAGS.has(name)) {
      continue;
    }
    pushText(source.slice(cursor, match.index));
    cursor = match.index + raw.length;

    if (closing) {
      if (name === 'hr') {
        continue;
      }
      const isList = name === 'list' || name === 'olist';
      // A [/list] a nyitva maradt [*]-okat is lezárja; a [/*] csak a legközelebbi listaelemet.
      const index = findOpen((tag) => tag === name || (isList && (tag === 'list' || tag === 'olist')));
      if (index > 0) {
        popTo(index);
      }
      continue;
    }

    if (name === '*') {
      // Új listaelem: az előző (le nem zárt) elemet és a benne nyitva maradt tageket lezárjuk.
      const listIndex = findOpen((tag) => tag === 'list' || tag === 'olist');
      if (listIndex > 0) {
        popTo(listIndex + 1);
      }
    }

    const node = {
      tag: name,
      value: unquote(rawValue),
      attrs: parseAttributes(rawAttributes),
      children: [],
    };
    top().children.push(node);
    if (name !== 'hr') {
      stack.push(node);
    }
  }
  pushText(source.slice(cursor));
  return root;
}

// --- Szöveg -> Discord-Markdown ---

function escapePlain(text) {
  return text.replace(/([\\*_~|`])/g, '\\$1');
}

function escapeMarkdownText(rawText) {
  const text = decodeEntities(rawText).replace(/\\([[\]])/g, '$1');
  let output = '';
  let last = 0;
  for (const match of text.matchAll(CODE_TOKEN_RE)) {
    output += `${escapePlain(text.slice(last, match.index))}\`${match[0]}\``;
    last = match.index + match[0].length;
  }
  return output + escapePlain(text.slice(last));
}

function wrapMarkdown(marker, inner) {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  if (!match[2]) {
    return inner;
  }
  return `${match[1]}${marker}${match[2]}${marker}${match[3]}`;
}

function collapseInline(text) {
  return String(text ?? '')
    .replace(/[ \t   ]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function plainChildText(node) {
  return (node.children ?? []).map((child) => (child.text != null ? child.text : plainChildText(child))).join('');
}

function mediaFromNode(node) {
  if (node.tag === 'img') {
    const imageUrl = resolveSteamAssetUrl(node.attrs.src || plainChildText(node));
    return imageUrl ? { kind: 'image', imageUrl, videoUrl: null } : null;
  }
  if (node.tag === 'video') {
    const videoUrl = resolveSteamAssetUrl(node.attrs.mp4 || node.attrs.webm || node.attrs.src);
    const imageUrl = resolveSteamAssetUrl(node.attrs.poster);
    return imageUrl || videoUrl ? { kind: 'video', imageUrl, videoUrl } : null;
  }
  if (node.tag === 'previewyoutube' || node.tag === 'youtube') {
    const raw = node.tag === 'previewyoutube' ? String(node.value || '').split(';')[0] : plainChildText(node);
    const youtubeId = extractYoutubeId(raw);
    if (!youtubeId) {
      return null;
    }
    return {
      kind: 'video',
      imageUrl: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
      videoUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
    };
  }
  return null;
}

function extractYoutubeId(value) {
  const raw = String(value || '').trim();
  if (/^[\w-]{6,}$/.test(raw)) {
    return raw;
  }
  const match = raw.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i);
  return match ? match[1] : null;
}

// Egy tag-részfa inline Markdown-ja. A közben talált médiát (pl. linkbe csomagolt kép) a sink gyűjti.
function inlineOf(nodes, sink) {
  let output = '';
  for (const node of nodes) {
    if (node.text != null) {
      output += escapeMarkdownText(node.text);
      continue;
    }
    if (MEDIA_TAGS.has(node.tag)) {
      const media = mediaFromNode(node);
      if (media) {
        sink.push(media);
      }
      continue;
    }
    switch (node.tag) {
      case 'b':
        output += wrapMarkdown('**', inlineOf(node.children, sink));
        break;
      case 'i':
        output += wrapMarkdown('*', inlineOf(node.children, sink));
        break;
      case 's':
      case 'strike':
        output += wrapMarkdown('~~', inlineOf(node.children, sink));
        break;
      case 'spoiler':
        output += wrapMarkdown('||', inlineOf(node.children, sink));
        break;
      case 'code':
      case 'noparse':
        output += plainChildText(node) ? `\`${plainChildText(node).replace(/`/g, "'")}\`` : '';
        break;
      case 'url': {
        const label = collapseInline(inlineOf(node.children, sink));
        const href = resolveSteamAssetUrl(node.value || node.attrs.url || plainChildText(node));
        if (!href) {
          output += label;
        } else if (!label || label.replace(/\\/g, '') === href) {
          output += href;
        } else {
          output += `[${label.replace(/[[\]]/g, '')}](${href.replace(/\)/g, '%29')})`;
        }
        break;
      }
      case 'p':
        output += `${inlineOf(node.children, sink)} `;
        break;
      case 'hr':
        break;
      default:
        output += inlineOf(node.children, sink);
    }
  }
  return output;
}

// --- Fa -> blokkok ---

function buildListBlock(node, sink) {
  const items = [];
  for (const child of node.children) {
    if (child.tag === '*') {
      items.push(buildListItem(child, sink));
    } else if (child.tag === 'list' || child.tag === 'olist') {
      const nested = buildListBlock(child, sink).items;
      if (items.length) {
        items[items.length - 1].children.push(...nested);
      } else {
        items.push(...nested);
      }
    } else {
      const text = collapseInline(inlineOf([child], sink)).replace(/\n+/g, ' ');
      if (text) {
        items.push({ text, children: [] });
      }
    }
  }
  return { type: 'list', ordered: node.tag === 'olist', items: items.filter((item) => item.text || item.children.length) };
}

function buildListItem(node, sink) {
  let buffer = '';
  const children = [];
  for (const child of node.children) {
    if (child.tag === 'list' || child.tag === 'olist') {
      children.push(...buildListBlock(child, sink).items);
      continue;
    }
    buffer += inlineOf([child], sink);
  }
  return { text: collapseInline(buffer).replace(/\n+/g, ' '), children };
}

function buildTableBlock(node, sink) {
  const rows = [];
  const visit = (current) => {
    for (const child of current.children ?? []) {
      if (child.tag === 'tr') {
        const cells = child.children
          .filter((cell) => cell.tag === 'td' || cell.tag === 'th')
          .map((cell) => ({ text: collapseInline(inlineOf(cell.children, sink)).replace(/\n+/g, ' '), header: cell.tag === 'th' }));
        if (cells.some((cell) => cell.text)) {
          rows.push(cells);
        }
      } else if (child.children) {
        visit(child);
      }
    }
  };
  visit(node);
  return { type: 'table', rows };
}

function treeToBlocks(root) {
  const blocks = [];
  let inline = '';

  const pushMedia = (items) => {
    for (const media of items) {
      blocks.push({ type: 'media', media });
    }
  };
  const flush = () => {
    const lines = collapseInline(inline).split('\n').map((line) => line.trim()).filter(Boolean);
    inline = '';
    for (const line of lines) {
      if (BULLET_LINE_RE.test(line)) {
        const item = { text: line.replace(BULLET_LINE_RE, '').trim(), children: [] };
        const last = blocks[blocks.length - 1];
        if (last?.type === 'list' && last.fromText) {
          last.items.push(item);
        } else {
          blocks.push({ type: 'list', ordered: false, items: [item], fromText: true });
        }
        continue;
      }
      blocks.push({ type: 'paragraph', text: line });
    }
  };

  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.text != null) {
        inline += escapeMarkdownText(node.text);
        continue;
      }
      const sink = [];
      if (MEDIA_TAGS.has(node.tag)) {
        flush();
        pushMedia([mediaFromNode(node)].filter(Boolean));
        continue;
      }
      if (INLINE_TAGS.has(node.tag)) {
        inline += inlineOf([node], sink);
        if (sink.length) {
          flush();
          pushMedia(sink);
        }
        continue;
      }
      switch (node.tag) {
        case 'p':
        case 'quote':
        case 'expand':
        case 'carousel':
          flush();
          walk(node.children);
          flush();
          break;
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6': {
          flush();
          const text = collapseInline(inlineOf(node.children, sink)).replace(/\n+/g, ' ');
          if (text) {
            blocks.push({ type: 'heading', level: Number(node.tag[1]), text });
          }
          pushMedia(sink);
          break;
        }
        case 'list':
        case 'olist':
        case '*': {
          flush();
          const list = node.tag === '*'
            ? { type: 'list', ordered: false, items: [buildListItem(node, sink)] }
            : buildListBlock(node, sink);
          if (list.items.length) {
            blocks.push(list);
          }
          pushMedia(sink);
          break;
        }
        case 'table':
        case 'tr': {
          flush();
          const table = buildTableBlock(node.tag === 'tr' ? { children: [node] } : node, sink);
          if (table.rows.length) {
            blocks.push(table);
          }
          pushMedia(sink);
          break;
        }
        case 'hr':
          flush();
          blocks.push({ type: 'rule' });
          break;
        default:
          walk(node.children);
      }
    }
  };

  walk(root.children);
  flush();
  return blocks;
}

// A "[ GAMEPLAY ]" bekezdésekből kategória lesz, az egymást követő elválasztók összevonódnak.
function finalizeBlocks(blocks) {
  const output = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      const match = CATEGORY_RE.exec(block.text.replace(/\\/g, ''));
      if (match && /\p{L}{2}/u.test(match[1])) {
        output.push({ type: 'category', raw: match[1].trim() });
        continue;
      }
    }
    if (block.type === 'rule' && (!output.length || output[output.length - 1].type === 'rule')) {
      continue;
    }
    if (block.type === 'list') {
      delete block.fromText;
    }
    output.push(block);
  }
  while (output.length && output[output.length - 1].type === 'rule') {
    output.pop();
  }
  return output;
}

function parseSteamPost(contents) {
  const source = String(contents || '').replace(/\r\n?/g, '\n');
  const blocks = finalizeBlocks(treeToBlocks(parseBbcodeTree(source)));
  return {
    blocks,
    media: blocks.filter((block) => block.type === 'media').map((block) => block.media),
  };
}

function listItemsText(items) {
  return items.map((item) => `${item.text}\n${listItemsText(item.children)}`).join('\n');
}

// A blokkok olvasható szövege (hosszméréshez, összefoglaló-döntéshez).
function blocksPlainText(blocks) {
  return blocks.map((block) => {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        return block.text;
      case 'category':
        return block.raw;
      case 'list':
        return listItemsText(block.items);
      case 'table':
        return block.rows.map((row) => row.map((cell) => cell.text).join(' ')).join('\n');
      default:
        return '';
    }
  }).filter(Boolean).join('\n').replace(/\\/g, '');
}

function countListItems(blocks) {
  const count = (items) => items.reduce((sum, item) => sum + 1 + count(item.children), 0);
  return blocks.reduce((sum, block) => sum + (block.type === 'list' ? count(block.items) : 0), 0);
}

// Egy Steam-posztnak három azonosítója van: a News API "gid"-je, a bejelentésé (announcement) és az eseményé
// (partner event). A store hírnézete csak az esemény azonosítójával tölt be, a másik kettővel a végtelenségig
// "Betöltés…" marad (böngészőben ellenőrizve, 2026-10-03).
function canonicalPostUrl(eventGid) {
  return eventGid ? `https://store.steampowered.com/news/app/${STEAM_APP_ID}/view/${eventGid}` : null;
}

// A közösségi bejelentés-oldal szerveroldalon renderel; tartalék, ha az esemény azonosítója nem kérhető le.
function communityAnnouncementUrl(announcementGid) {
  return announcementGid ? `https://steamcommunity.com/games/CSGO/announcements/detail/${announcementGid}` : null;
}

// A bejelentés azonosítója a Steam saját poszt-linkjének átirányításából olvasható ki
// (…/announcements/detail/<azonosító>).
function announcementGidFromUrl(url) {
  const match = String(url ?? '').match(/\/announcements\/detail\/(\d{6,25})(?:[/?#]|$)/);
  return match ? match[1] : null;
}

module.exports = {
  STEAM_APP_ID,
  announcementGidFromUrl,
  blocksPlainText,
  canonicalPostUrl,
  communityAnnouncementUrl,
  countListItems,
  decodeEntities,
  escapeMarkdownText,
  extractYoutubeId,
  parseBbcodeTree,
  parseSteamPost,
  resolveSteamAssetUrl,
};
