const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { getJsonState, setJsonState } = require('../database');
const { translateToHungarianDetailed } = require('./translate');
const { runWithRetry, parseRetryAfterMs } = require('./networkRetry');

const STEAM_APP_ID = 730;
const DEFAULT_NEWS_CHANNEL_ID = '1442123484271607879';
const DEFAULT_POLL_INTERVAL_MS = 15 * 60 * 1000;
const NEWS_REQUEST_TIMEOUT_MS = Number.isFinite(Number.parseInt(process.env.CS2_NEWS_REQUEST_TIMEOUT_MS ?? '10000', 10))
  ? Math.max(1000, Number.parseInt(process.env.CS2_NEWS_REQUEST_TIMEOUT_MS ?? '10000', 10))
  : 10000;
const NEWS_REQUEST_MAX_ATTEMPTS = Number.isFinite(Number.parseInt(process.env.CS2_NEWS_REQUEST_MAX_ATTEMPTS ?? '3', 10))
  ? Math.max(1, Math.min(6, Number.parseInt(process.env.CS2_NEWS_REQUEST_MAX_ATTEMPTS ?? '3', 10)))
  : 3;
const NEWS_RETRY_BASE_DELAY_MS = Number.isFinite(Number.parseInt(process.env.CS2_NEWS_RETRY_BASE_DELAY_MS ?? '700', 10))
  ? Math.max(100, Number.parseInt(process.env.CS2_NEWS_RETRY_BASE_DELAY_MS ?? '700', 10))
  : 700;
const NEWS_RETRY_MAX_DELAY_MS = Number.isFinite(Number.parseInt(process.env.CS2_NEWS_RETRY_MAX_DELAY_MS ?? '12000', 10))
  ? Math.max(500, Number.parseInt(process.env.CS2_NEWS_RETRY_MAX_DELAY_MS ?? '12000', 10))
  : 12000;
const MAX_DESCRIPTION_LENGTH = 3800;
const STATE_FILE = path.join(__dirname, '..', '..', 'data', 'cs2NewsState.json');
const LEGACY_STATE_FILE = path.join(__dirname, '..', 'data', 'cs2NewsState.json');
const STEAM_CLAN_IMAGE_BASE = 'https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/clans';
const DEFAULT_AUTHOR_NAME = 'Counter-Strike 2 Hungary';
const DEFAULT_AUTHOR_ICON = 'https://cdn.steamstatic.com/steam/apps/730/header.jpg';
const DEFAULT_FOOTER_TEXT = 'Forrás: Steam';
const DEFAULT_EMBED_COLOR = 0xf8b400;
const DEFAULT_FALLBACK_NEWS_HOST = 'https://store.steampowered.com';
const DEFAULT_NEWS_PING_ROLE_ID = String(process.env.CS2_NEWS_PING_ROLE_ID || '1489337852444541090').trim() || null;
const OFFICIAL_FEED_NAMES = new Set(['steam_community_announcements']);
const OFFICIAL_FEED_LABELS = new Set(['community announcements']);
const OFFICIAL_DIRECT_UPDATE_TITLE_PATTERNS = [
  /\bcounter-strike 2 update\b/i,
  /\bcounter-strike 2 pre-release update\b/i,
  /\bcs2 workshop update\b/i,
  /\brelease notes\b/i,
  /\bpatch notes\b/i,
];
const REGULAR_UPDATE_PAIR_WINDOW_MS = 10 * 60 * 1000;
const ANNOUNCEMENT_TYPE_PRESENTATION = {
  regular: {
    label: 'Rendszeres frissítés',
    color: 0xf59e0b,
    emphasized: true,
  },
  small: {
    label: 'Kisebb frissítés / Frissítésjegyzék',
    color: 0x4f7cff,
    emphasized: false,
  },
  official: {
    label: 'Hivatalos CS2 hír / esemény',
    color: 0x16a34a,
    emphasized: false,
  },
};
const MAX_TRANSLATED_BODY_LENGTH_BY_TYPE = {
  small: 3200,
  regular: 1600,
  official: 1400,
};
const DEFAULT_POLL_FETCH_COUNT = Number.isFinite(Number.parseInt(process.env.CS2_NEWS_POLL_FETCH_COUNT ?? '30', 10))
  ? Math.max(10, Math.min(80, Number.parseInt(process.env.CS2_NEWS_POLL_FETCH_COUNT ?? '30', 10)))
  : 30;
const MAX_TRACKED_GIDS_PER_TIMESTAMP = 25;
const MAX_RECENT_PUBLISHED_GIDS = 250;
const MAX_TRANSLATED_LINES_BY_TYPE = {
  small: 12,
  regular: 6,
  official: 5,
};
const MAX_TRANSLATED_LINE_LENGTH = 550;
const MAX_DESCRIPTION_CHUNK_LENGTH = 3800;
const STATE_KEY = 'cs2_news_state';
const TRANSLATION_ISSUE_LABELS = {
  'empty-result': 'ures forditasi eredmeny',
  'unchanged-result': 'a forditas valtozatlan maradt',
  'no-words': 'nem jott vissza ertelmezheto szoveg',
  'too-english': 'a szoveg tovabbra is angolos',
  'english-heavy': 'a szoveg tul sok angol kifejezest tartalmaz',
  'high-source-overlap': 'a forditas tul kozel maradt a forrasszoveghez',
  'translation-failed': 'a forditas nem eleg megbizhato',
};
const ANNOUNCEMENT_TYPE_PRIORITY = {
  regular: 0,
  small: 1,
  official: 2,
};

function isIgnoredHeading(value) {
  if (!value) {
    return false;
  }
  const normalized = value
    .replace(/[\s.:_\-\[\]()]+/g, '')
    .toUpperCase();
  return normalized === 'EGYEB' || normalized === 'EGYÉB' || normalized === 'VEGYES';
}

function resolveSteamAssetUrl(rawValue) {
  if (rawValue == null) {
    return null;
  }
  return String(rawValue).replace(/\{STEAM_CLAN_IMAGE\}/gi, STEAM_CLAN_IMAGE_BASE);
}

function sanitizeUrl(rawValue, { fallbackGid = null } = {}) {
  if (!rawValue && fallbackGid) {
    return `${DEFAULT_FALLBACK_NEWS_HOST}/news/app/${STEAM_APP_ID}/view/${fallbackGid}`;
  }
  if (!rawValue) {
    return null;
  }

  try {
    const url = new URL(rawValue);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.toString();
    }
  } catch (_) {
    // ignore
  }

  if (fallbackGid) {
    return `${DEFAULT_FALLBACK_NEWS_HOST}/news/app/${STEAM_APP_ID}/view/${fallbackGid}`;
  }
  return null;
}

function normalizeNewsText(value) {
  return String(value || '').trim().toLowerCase();
}

function isOfficialSteamAnnouncement(item) {
  const feedName = normalizeNewsText(item?.feedname);
  const feedLabel = normalizeNewsText(item?.feedlabel);
  const url = normalizeNewsText(item?.url);

  return OFFICIAL_FEED_NAMES.has(feedName)
    || OFFICIAL_FEED_LABELS.has(feedLabel)
    || url.includes('/steam_community_announcements/');
}

function isOfficialCs2UpdateItem(item) {
  if (!isOfficialSteamAnnouncement(item)) {
    return false;
  }

  return true;
}

function isDirectUpdateTitle(title) {
  const text = String(title || '');
  return OFFICIAL_DIRECT_UPDATE_TITLE_PATTERNS.some((pattern) => pattern.test(text));
}

function classifyOfficialAnnouncement(item, officialItems = []) {
  if (isDirectUpdateTitle(item?.title)) {
    return 'small';
  }

  const hasNearbyDirectUpdate = officialItems.some((candidate) => (
    candidate?.gid !== item?.gid
    && isDirectUpdateTitle(candidate?.title)
    && Math.abs(Number(candidate?.date ?? 0) - Number(item?.date ?? 0)) <= REGULAR_UPDATE_PAIR_WINDOW_MS
  ));

  if (hasNearbyDirectUpdate) {
    return 'regular';
  }

  return 'official';
}

function getAnnouncementPresentation(announcementType) {
  return ANNOUNCEMENT_TYPE_PRESENTATION[announcementType] ?? ANNOUNCEMENT_TYPE_PRESENTATION.official;
}

function getExcerptLimitForAnnouncementType(announcementType) {
  return MAX_TRANSLATED_BODY_LENGTH_BY_TYPE[announcementType] ?? MAX_TRANSLATED_BODY_LENGTH_BY_TYPE.official;
}

function getMaxLinesForAnnouncementType(announcementType) {
  return MAX_TRANSLATED_LINES_BY_TYPE[announcementType] ?? MAX_TRANSLATED_LINES_BY_TYPE.official;
}

function describeTranslationIssue(reason) {
  return TRANSLATION_ISSUE_LABELS[reason] ?? reason ?? 'ismeretlen ok';
}

function normalizeTrackedGids(rawGids, fallbackGid = null) {
  const values = Array.isArray(rawGids) ? rawGids : [];
  const normalized = values
    .map((value) => String(value ?? '').trim())
    .filter(Boolean);

  if (fallbackGid != null) {
    const fallback = String(fallbackGid).trim();
    if (fallback) {
      normalized.push(fallback);
    }
  }

  return [...new Set(normalized)].slice(-MAX_TRACKED_GIDS_PER_TIMESTAMP);
}

function normalizeRecentPublishedGids(rawGids) {
  const values = Array.isArray(rawGids) ? rawGids : [];
  return [...new Set(
    values
      .map((value) => String(value ?? '').trim())
      .filter(Boolean),
  )].slice(-MAX_RECENT_PUBLISHED_GIDS);
}

function getAnnouncementPriority(announcementType) {
  return ANNOUNCEMENT_TYPE_PRIORITY[String(announcementType || 'official')] ?? ANNOUNCEMENT_TYPE_PRIORITY.official;
}

function shouldPublishAnnouncementType(announcementType) {
  return String(announcementType || '') === 'regular';
}

function isStructuralOnlyBlock(block) {
  const stripped = String(block || '')
    .replace(/\[(?:\/?(?:p|list|carousel|h[1-6])|\/\*|\*)]/gi, '')
    .replace(/<\/?(?:p|ul|ol|li|h[1-6])[^>]*>/gi, '')
    .trim();
  return !stripped;
}

function splitRawContentBlocks(content) {
  const normalized = String(content || '')
    .replace(/\r\n/g, '\n')
    .replace(/(\[\/p]|\[\/h[1-6]]|\[\/\*]|<\/p>|<\/h[1-6]>|<\/li>)/gi, '$1\n\n')
    .replace(/(\[\*]|<h[1-6][^>]*>|<p[^>]*>|<li[^>]*>)/gi, '\n\n$1')
    .replace(/\n{3,}/g, '\n\n');

  return normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block && !isStructuralOnlyBlock(block));
}

function parseTagAttributes(rawAttributes) {
  const attributes = {};
  const pattern = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match = pattern.exec(String(rawAttributes || ''));
  while (match) {
    const key = String(match[1] || '').trim().toLowerCase();
    const value = match[2] ?? match[3] ?? '';
    if (key) {
      attributes[key] = value;
    }
    match = pattern.exec(String(rawAttributes || ''));
  }
  return attributes;
}

function extractYoutubeId(value) {
  const rawValue = String(value || '').trim();
  if (!rawValue) {
    return null;
  }

  const directMatch = rawValue.match(/^[a-zA-Z0-9_-]{6,}$/);
  if (directMatch) {
    return directMatch[0];
  }

  const patterns = [
    /youtube\.com\/watch\?v=([a-zA-Z0-9_-]{6,})/i,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{6,})/i,
    /youtube-nocookie\.com\/embed\/([a-zA-Z0-9_-]{6,})/i,
    /youtu\.be\/([a-zA-Z0-9_-]{6,})/i,
  ];

  for (const pattern of patterns) {
    const match = rawValue.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

function isDirectDiscordVideoUrl(value) {
  return /\.(mp4|webm|mov)(?:$|[?#])/i.test(String(value || '').trim());
}

function createImageMedia(url, index) {
  const imageUrl = resolveSteamAssetUrl(url);
  if (!imageUrl) {
    return null;
  }
  return {
    kind: 'image',
    index,
    imageUrl,
    videoUrl: null,
    directVideoUrl: null,
    directSendable: false,
  };
}

function createVideoMedia({ index, posterUrl = null, videoUrl = null, directVideoUrl = null }) {
  const resolvedPosterUrl = resolveSteamAssetUrl(posterUrl);
  const resolvedVideoUrl = resolveSteamAssetUrl(videoUrl);
  const resolvedDirectVideoUrl = resolveSteamAssetUrl(directVideoUrl || videoUrl);
  const directSendable = isDirectDiscordVideoUrl(resolvedDirectVideoUrl);

  return {
    kind: 'video',
    index,
    imageUrl: resolvedPosterUrl || null,
    videoUrl: resolvedVideoUrl || resolvedDirectVideoUrl || null,
    directVideoUrl: directSendable ? resolvedDirectVideoUrl : null,
    directSendable,
  };
}

function createYoutubeMedia({ index, youtubeId = null, fallbackUrl = null }) {
  const resolvedYoutubeId = extractYoutubeId(youtubeId || fallbackUrl);
  const watchUrl = resolvedYoutubeId
    ? `https://www.youtube.com/watch?v=${resolvedYoutubeId}`
    : resolveSteamAssetUrl(fallbackUrl);
  const thumbnailUrl = resolvedYoutubeId
    ? `https://i.ytimg.com/vi/${resolvedYoutubeId}/hqdefault.jpg`
    : null;

  if (!watchUrl) {
    return null;
  }

  return {
    kind: 'video',
    index,
    imageUrl: thumbnailUrl,
    videoUrl: watchUrl,
    directVideoUrl: null,
    directSendable: false,
  };
}

function resolveFirstMediaFromBlock(block) {
  const rawBlock = String(block || '');
  if (!rawBlock) {
    return null;
  }

  const videoMatch = /\[video([^\]]*)]/i.exec(rawBlock);
  const imageMatch = /\[img\](.*?)\[\/img]/i.exec(rawBlock);
  const previewYoutubeMatch = /\[previewyoutube=([^;\]]+)(?:;[^\]]*)?]/i.exec(rawBlock);
  const bbYoutubeMatch = /\[youtube](.*?)\[\/youtube]/i.exec(rawBlock);
  const htmlVideoMatch = /<video([^>]*)>([\s\S]*?)<\/video>/i.exec(rawBlock);
  const htmlImageMatch = /<img[^>]*src="([^"]+)"[^>]*>/i.exec(rawBlock);
  const iframeMatch = /<iframe([^>]*)>([\s\S]*?)<\/iframe>/i.exec(rawBlock);

  const candidates = [];

  if (videoMatch) {
    const attrs = parseTagAttributes(videoMatch[1]);
    const media = createVideoMedia({
      index: rawBlock.indexOf(videoMatch[0]),
      posterUrl: attrs.poster,
      videoUrl: attrs.mp4 || attrs.webm || null,
      directVideoUrl: attrs.mp4 || attrs.webm || null,
    });
    if (media) {
      candidates.push(media);
    }
  }

  if (imageMatch) {
    const media = createImageMedia(imageMatch[1], rawBlock.indexOf(imageMatch[0]));
    if (media) {
      candidates.push(media);
    }
  }

  if (previewYoutubeMatch) {
    const media = createYoutubeMedia({
      index: rawBlock.indexOf(previewYoutubeMatch[0]),
      youtubeId: previewYoutubeMatch[1],
    });
    if (media) {
      candidates.push(media);
    }
  }

  if (bbYoutubeMatch) {
    const media = createYoutubeMedia({
      index: rawBlock.indexOf(bbYoutubeMatch[0]),
      fallbackUrl: bbYoutubeMatch[1],
    });
    if (media) {
      candidates.push(media);
    }
  }

  if (htmlVideoMatch) {
    const videoAttrs = parseTagAttributes(htmlVideoMatch[1]);
    const sourceMatch = /<source([^>]*)>/i.exec(htmlVideoMatch[2] || '');
    const sourceAttrs = sourceMatch ? parseTagAttributes(sourceMatch[1]) : {};
    const media = createVideoMedia({
      index: rawBlock.indexOf(htmlVideoMatch[0]),
      posterUrl: videoAttrs.poster,
      videoUrl: videoAttrs.src || sourceAttrs.src || null,
      directVideoUrl: videoAttrs.src || sourceAttrs.src || null,
    });
    if (media) {
      candidates.push(media);
    }
  }

  if (htmlImageMatch) {
    const media = createImageMedia(htmlImageMatch[1], rawBlock.indexOf(htmlImageMatch[0]));
    if (media) {
      candidates.push(media);
    }
  }

  if (iframeMatch) {
    const iframeAttrs = parseTagAttributes(iframeMatch[1]);
    const media = createYoutubeMedia({
      index: rawBlock.indexOf(iframeMatch[0]),
      fallbackUrl: iframeAttrs.src,
    }) || createVideoMedia({
      index: rawBlock.indexOf(iframeMatch[0]),
      videoUrl: iframeAttrs.src,
      directVideoUrl: null,
    });
    if (media) {
      candidates.push(media);
    }
  }

  if (candidates.length > 0) {
    candidates.sort((left, right) => left.index - right.index);
    return candidates[0];
  }
  return null;
}

function extractSectionTitleFromBlock(block) {
  const rawBlock = String(block || '').trim();
  if (!rawBlock) {
    return null;
  }

  const htmlHeadingMatch = rawBlock.match(/^\s*<h([1-6])[^>]*>([\s\S]*?)<\/h\1>\s*/i);
  if (htmlHeadingMatch) {
    const title = cleanSteamMarkup(htmlHeadingMatch[2])
      .replace(/\n+/g, ' ')
      .trim();
    return title || null;
  }

  const bbCodeHeadingMatch = rawBlock.match(/^\s*\[(h[1-6])\]([\s\S]*?)\[\/\1\]\s*/i);
  if (bbCodeHeadingMatch) {
    const title = cleanSteamMarkup(bbCodeHeadingMatch[2])
      .replace(/\n+/g, ' ')
      .trim();
    return title || null;
  }

  const lines = rawBlock.split('\n').map((line) => line.trim()).filter(Boolean);
  const firstLine = lines[0] ?? '';
  if (isBracketHeadingLine(firstLine)) {
    const rawHeading = firstLine.slice(1, -1).trim();
    if (!rawHeading || isStructuralTagName(rawHeading)) {
      return null;
    }
    return rawHeading || null;
  }

  return null;
}

function removeLeadingSectionTitleFromBlock(block) {
  let output = String(block || '');
  output = output.replace(/^\s*<h([1-6])[^>]*>[\s\S]*?<\/h\1>\s*/i, '');
  output = output.replace(/^\s*\[(h[1-6])\][\s\S]*?\[\/\1\]\s*/i, '');

  const lines = output.split('\n');
  const firstNonEmptyIndex = lines.findIndex((line) => line.trim());
  if (firstNonEmptyIndex >= 0 && isBracketHeadingLine(lines[firstNonEmptyIndex].trim())) {
    const rawHeading = lines[firstNonEmptyIndex].trim().slice(1, -1).trim();
    if (rawHeading && !isStructuralTagName(rawHeading)) {
      lines.splice(firstNonEmptyIndex, 1);
      output = lines.join('\n');
    }
  }

  return output.trim();
}

function extractMedia(content) {
  if (!content) {
    return {};
  }

  const normalizedContent = String(content || '').replace(/\r\n/g, '\n');
  const blocks = splitRawContentBlocks(normalizedContent);
  const mediaItems = blocks
    .map((block) => resolveFirstMediaFromBlock(block))
    .filter(Boolean);
  const firstMedia = mediaItems[0] || null;
  const images = mediaItems
    .map((media) => media.imageUrl)
    .filter(Boolean);

  return {
    imageUrl: firstMedia?.imageUrl || null,
    videoUrl: firstMedia?.videoUrl || null,
    directVideoUrl: firstMedia?.directVideoUrl || null,
    directSendable: Boolean(firstMedia?.directSendable),
    images,
    mediaItems,
  };
}

function buildContentFlowBlocks(content) {
  const blocks = splitRawContentBlocks(content);
  if (!blocks.length) {
    return [];
  }

  const flowBlocks = [];
  let pendingTitle = null;

  const pushTextItems = (items, title = null) => {
    if (!Array.isArray(items) || items.length === 0) {
      return;
    }

    const lastBlock = flowBlocks[flowBlocks.length - 1];
    if (lastBlock && lastBlock.kind === 'text' && !title && !lastBlock.media) {
      lastBlock.items.push(...items);
      return;
    }

    flowBlocks.push({
      kind: 'text',
      title: title || null,
      items: [...items],
      media: null,
    });
  };

  const pushMediaBlock = (media, title = null) => {
    if (!media) {
      return;
    }
    flowBlocks.push({
      kind: 'media',
      title: title || null,
      items: [],
      media,
    });
  };

  for (const block of blocks) {
    const sectionTitle = extractSectionTitleFromBlock(block);
    const contentWithoutTitle = removeLeadingSectionTitleFromBlock(block);
    const items = parseStructuredLines(cleanSteamMarkup(contentWithoutTitle));
    const media = resolveFirstMediaFromBlock(block);
    if (sectionTitle) {
      if (pendingTitle) {
        flowBlocks.push({
          kind: 'text',
          title: pendingTitle,
          items: [],
          media: null,
        });
      }
      pendingTitle = sectionTitle;
    }

    if (items.length > 0) {
      if (media) {
        flowBlocks.push({
          kind: 'text',
          title: pendingTitle || null,
          items: [...items],
          media,
        });
      } else {
        pushTextItems(items, pendingTitle);
      }
      pendingTitle = null;
    } else if (media) {
      const lastBlock = flowBlocks[flowBlocks.length - 1];
      if (lastBlock && lastBlock.kind === 'text' && !lastBlock.media) {
        lastBlock.media = media;
      } else {
        pushMediaBlock(media, pendingTitle);
      }
      pendingTitle = null;
    }
  }

  if (pendingTitle) {
    flowBlocks.push({
      kind: 'text',
      title: pendingTitle,
      items: [],
      media: null,
    });
  }

  return flowBlocks;
}

function splitStructuredContent(text) {
  if (!text) {
    return { lead: '', bullets: [], paragraphs: [] };
  }

  const blocks = text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  const bullets = [];
  const paragraphs = [];

  for (const block of blocks) {
    const lines = block.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const blockBullets = [];
    const blockText = [];

    for (const line of lines) {
      if (/^[.\-\*\u2022]\s+/.test(line)) {
        blockBullets.push(line.replace(/^[.\-\*\u2022]+\s+/, '').trim());
      } else {
        blockText.push(line);
      }
    }

    if (blockBullets.length) {
      bullets.push(...blockBullets);
    }

    const paragraph = blockText.join(' ').trim();
    if (paragraph && !isIgnoredHeading(paragraph)) {
      paragraphs.push(paragraph);
    }
  }

  const lead = paragraphs.shift() ?? '';

  return {
    lead,
    bullets,
    paragraphs,
  };
}

function isBracketHeadingLine(value) {
  return /^\[\s*[^\]]+?\s*]$/.test(String(value || '').trim());
}

function isStructuralTagName(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return [
    'p',
    '/p',
    'list',
    '/list',
    'carousel',
    '/carousel',
    '*',
    '/*',
    'img',
    '/img',
    'video',
    '/video',
    'youtube',
    '/youtube',
    'previewyoutube',
    '/previewyoutube',
  ].includes(normalized);
}

function parseStructuredLines(text) {
  if (!text) {
    return [];
  }

  const items = [];
  const lines = String(text)
    .split('\n')
    .map((line) => line.trim());

  for (const line of lines) {
    if (!line) {
      continue;
    }

    if (isBracketHeadingLine(line)) {
      const heading = line.trim();
      const rawHeading = heading.slice(1, -1).trim();
      if (!rawHeading || isIgnoredHeading(rawHeading) || isStructuralTagName(rawHeading)) {
        continue;
      }
      items.push({ type: 'heading', text: heading });
      continue;
    }

    if (/^[.\-\*\u2022]\s+/.test(line)) {
      const bullet = line.replace(/^[.\-\*\u2022]+\s+/, '').trim();
      if (bullet) {
        items.push({ type: 'bullet', text: bullet });
      }
      continue;
    }

    const lastItem = items[items.length - 1];
    if (lastItem?.type === 'paragraph') {
      lastItem.text = `${lastItem.text} ${line}`.trim();
    } else {
      items.push({ type: 'paragraph', text: line });
    }
  }

  return items;
}

function limitStructuredLines(items, announcementType) {
  const maxLines = getMaxLinesForAnnouncementType(announcementType);
  const limited = [];
  let consumedLines = 0;
  let truncated = false;

  for (const item of items) {
    if (item.type === 'heading') {
      limited.push(item);
      continue;
    }

    if (consumedLines >= maxLines) {
      truncated = true;
      break;
    }

    const text = String(item.text || '').trim();
    if (!text) {
      continue;
    }

    const normalizedText = text.length > MAX_TRANSLATED_LINE_LENGTH
      ? `${text.slice(0, MAX_TRANSLATED_LINE_LENGTH - 1).trimEnd()}…`
      : text;

    limited.push({
      ...item,
      text: normalizedText,
    });
    consumedLines += 1;
  }

  if (!truncated) {
    const originalContentItems = items.filter((item) => item.type !== 'heading').length;
    truncated = originalContentItems > consumedLines;
  }

  return {
    items: limited,
    truncated,
  };
}

function mergeRenderableBlocks(blocks) {
  const merged = [];

  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block) {
      continue;
    }

    const normalizedBlock = {
      kind: block.kind || 'text',
      title: block.title ?? null,
      description: String(block.description || '').trim(),
      media: block.media || null,
    };

    const current = merged[merged.length - 1];
    if (!current) {
      merged.push(normalizedBlock);
      continue;
    }

    const hasNewSectionTitle = Boolean(normalizedBlock.title);
    const canAttachMediaToCurrent = !hasNewSectionTitle && normalizedBlock.media && !current.media;
    const canAppendDescriptionToCurrent = !hasNewSectionTitle && normalizedBlock.description;

    if (canAppendDescriptionToCurrent || canAttachMediaToCurrent) {
      if (canAppendDescriptionToCurrent) {
        current.description = current.description
          ? `${current.description}\n\n${normalizedBlock.description}`
          : normalizedBlock.description;
      }
      if (canAttachMediaToCurrent) {
        current.media = normalizedBlock.media;
      } else if (normalizedBlock.media && current.media) {
        merged.push(normalizedBlock);
      }
      continue;
    }

    merged.push(normalizedBlock);
  }

  return merged.filter((block) => block.title || block.description || block.media);
}

function isStandaloneHeadingText(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 80) {
    return false;
  }
  if (/[.!?]/.test(text)) {
    return false;
  }
  return true;
}

function stripDiacritics(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

function normalizeDisplayComparisonText(value) {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/\bfrissitesek\b/g, 'frissites')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isRedundantTitle(title, authorName) {
  const normalizedTitle = normalizeDisplayComparisonText(title);
  const normalizedAuthor = normalizeDisplayComparisonText(authorName);

  if (!normalizedTitle) {
    return true;
  }

  if (!normalizedAuthor) {
    return false;
  }

  return normalizedTitle === normalizedAuthor
    || normalizedAuthor.includes(normalizedTitle)
    || normalizedTitle.includes(normalizedAuthor);
}

function cleanSteamMarkup(text) {
  if (!text) {
    return '';
  }

  let output = text;
  output = output.replace(/\r\n/g, '\n');
  output = output.replace(/<br\s*\/?>/gi, '\n');
  output = output.replace(/<\/p>/gi, '\n\n');
  output = output.replace(/<p[^>]*>/gi, '');
  output = output.replace(/<\/li>/gi, '\n');
  output = output.replace(/<li[^>]*>/gi, '• ');
  output = output.replace(/<\/?(ul|ol)[^>]*>/gi, '');
  output = output.replace(/<img[^>]*>/gi, '');
  output = output.replace(/<video[\s\S]*?<\/video>/gi, '');
  output = output.replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
  output = output.replace(/<source[^>]*>/gi, '');
  output = output.replace(/\[\/?(b|i|list|u|h\d|\/li|code|quote)\]/gi, '');
  output = output.replace(/\[\/?p]/gi, '\n\n');
  output = output.replace(/\[img\].*?\[\/img]/gi, '');
  output = output.replace(/\[\/?list\]/gi, '');
  output = output.replace(/\[\/?carousel\]/gi, '\n');
  // [*] -> bullet character
  output = output.replace(/\[\*\]/g, '• ');
  output = output.replace(/\[video[^\]]*](.*?)\[\/video]/gsi, '');
  output = output.replace(/\[previewyoutube=[^\]]*](.*?)\[\/previewyoutube]/gsi, '');
  output = output.replace(/\[youtube](.*?)\[\/youtube]/gsi, '');
  output = resolveSteamAssetUrl(output);
  output = output.replace(/\[url=(.+?)](.*?)\[\/url]/gi, (_, url, label) => {
    if (!url) {
      return label;
    }
    return `${label} (${url})`;
  });
  output = output.replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url, label) => {
    if (!url) {
      return label;
    }
    return `${label} (${url})`;
  });
  output = output.replace(/\[\/?url]/gi, '');
  output = output.replace(/<\/?h[1-6][^>]*>/gi, '');
  output = output.replace(/\[\/]/g, '');
  output = output.replace(/\[\/\*]/g, '');
  output = output.replace(/<[^>]+>/g, '');
  output = output.replace(/\\+/g, '');
  // Távolítsuk el a sima URL-eket
  output = output.replace(/https?:\/\/\S+/gi, '');
  output = output.replace(/\n{3,}/g, '\n\n');
  return output.trim();
}

async function formatDescription(text) {
  if (!text) {
    return '';
  }

  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const formatted = [];
  let lastWasHeading = false;

  for (const line of lines) {
    if (/\[\s*egyéb\s*]/i.test(line)) {
      continue;
    }

    // strip common leading bullet markers (., -, \, •)
    const lineNoBullet = line.replace(/^[.\-\\\u2022]+\s*/, '').trim();
    // Emeljük ki a [CÍM] részeket külön headingként
    const headings = [...lineNoBullet.matchAll(/\[\s*([^\]]+?)\s*]/g)];
    let remaining = lineNoBullet;

    for (const match of headings) {
      const rawHeading = match[1]?.trim() ?? '';
      if (!rawHeading) {
        continue;
      }
      if (isIgnoredHeading(rawHeading)) {
        remaining = remaining.replace(match[0], '').trim();
        continue;
      }
      if (formatted.length && !lastWasHeading) {
        formatted.push('');
      }
      formatted.push(`**${rawHeading}**`);
      lastWasHeading = true;
      remaining = remaining.replace(match[0], '').trim();
    }

    if (!remaining || isIgnoredHeading(remaining)) {
      continue;
    }

    if (/^\[\s*EGYÉB\s*]$/i.test(remaining)) {
      continue;
    }

    const cleanedLine = remaining
      .replace(/^\[\s*[^\]]+?\s*]/, '')
      .replace(/\s*[.\-]\s*$/, '')
      // collapse repeated dots to a single dot instead of destructive regex
      .replace(/\.{2,}/g, '.')
      .replace(/\s{2,}/g, ' ')
      // trim common quote characters
      .replace(/^["'“”„]+/, '')
      .replace(/["'“”„]+$/, '')
      .replace(/^\\+/, '')
      .replace(/\\+$/, '')
      .trim();

    if (cleanedLine === '.' || cleanedLine === '' || isIgnoredHeading(cleanedLine)) {
      continue;
    }

    // use a visible bullet char
    formatted.push(`• ${cleanedLine}`);
    lastWasHeading = false;
  }

  return formatted.join('\n');
}

async function ensureDirectory(filePath) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
}

class Cs2NewsService {
  constructor(client, options = {}) {
    this.client = client;
    this.channelId = options.channelId || DEFAULT_NEWS_CHANNEL_ID;
    this.reviewChannelId = options.reviewChannelId || null;
    this.pollIntervalMs = Number.isFinite(options.pollIntervalMs)
      ? Math.max(60 * 1000, options.pollIntervalMs)
      : DEFAULT_POLL_INTERVAL_MS;
    this.statePath = options.statePath || STATE_FILE;
    this.legacyStatePath = options.legacyStatePath || LEGACY_STATE_FILE;
    this.stateKey = options.stateKey || STATE_KEY;
    this.preferDatabaseState = options.preferDatabaseState !== false;
    this.persistStateToDisk = options.persistStateToDisk === true;
    this.authorName = (options.authorName || DEFAULT_AUTHOR_NAME).trim();
    this.authorIcon = options.authorIcon || DEFAULT_AUTHOR_ICON;
    this.footerText = (options.footerText || DEFAULT_FOOTER_TEXT).trim();
    this.embedColor = Number.isFinite(options.embedColor)
      ? options.embedColor
      : DEFAULT_EMBED_COLOR;
    this.newsPingRoleId = options.newsPingRoleId ?? DEFAULT_NEWS_PING_ROLE_ID;
    this.pollFetchCount = Number.isFinite(options.pollFetchCount)
      ? Math.max(10, Math.min(80, Number(options.pollFetchCount)))
      : DEFAULT_POLL_FETCH_COUNT;
    this.latestTimestamp = null;
    this.latestGid = null;
    this.latestGids = [];
    this.recentPublishedGids = [];
    this.timer = null;
    this.isRunning = false;
  }

  async init() {
    if (!this.channelId) {
      console.warn('CS2NewsService: nincs beállított csatorna ID.');
      return;
    }

    await this.loadState();
    await this.poll();
  }

  async stop() {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  scheduleNext() {
    if (!this.isRunning) {
      return;
    }

    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(() => {
      this.poll().catch((error) => {
        console.error(`CS2NewsService poll hiba: ${error.message}`);
      });
    }, this.pollIntervalMs);
  }

  normalizeStateSnapshot(rawState) {
    if (!rawState || typeof rawState !== 'object') {
      return {
        latestTimestamp: null,
        latestGid: null,
        latestGids: [],
        recentPublishedGids: [],
      };
    }

    const latestTimestamp = Number(rawState.latestTimestamp) || null;
    const latestGids = latestTimestamp
      ? normalizeTrackedGids(rawState.latestGids, rawState.latestGid)
      : [];

    return {
      latestTimestamp,
      latestGid: latestGids[latestGids.length - 1] ?? null,
      latestGids,
      recentPublishedGids: normalizeRecentPublishedGids(rawState.recentPublishedGids),
    };
  }

  applyStateSnapshot(rawState) {
    const normalized = this.normalizeStateSnapshot(rawState);
    this.latestTimestamp = normalized.latestTimestamp;
    this.latestGid = normalized.latestGid;
    this.latestGids = normalized.latestGids;
    this.recentPublishedGids = normalized.recentPublishedGids;
  }

  buildStateSnapshot() {
    return {
      latestTimestamp: this.latestTimestamp,
      latestGid: this.latestGid,
      latestGids: [...this.latestGids],
      recentPublishedGids: [...this.recentPublishedGids],
    };
  }

  markItemAsSeen(item) {
    if (!item) {
      return;
    }

    const itemDate = Number(item.date) || null;
    const itemGid = String(item.gid ?? '').trim() || null;
    if (!itemDate) {
      return;
    }

    if (itemGid) {
      this.recentPublishedGids = normalizeRecentPublishedGids([...this.recentPublishedGids, itemGid]);
    }

    if (!this.latestTimestamp || itemDate > this.latestTimestamp) {
      this.latestTimestamp = itemDate;
      this.latestGids = normalizeTrackedGids(itemGid ? [itemGid] : [], itemGid);
      this.latestGid = this.latestGids[this.latestGids.length - 1] ?? itemGid;
      return;
    }

    if (itemDate === this.latestTimestamp) {
      this.latestGids = normalizeTrackedGids([...this.latestGids, itemGid], itemGid ?? this.latestGid);
      this.latestGid = this.latestGids[this.latestGids.length - 1] ?? this.latestGid;
    }
  }

  markMostRecentItemsAsSeen(items) {
    if (!Array.isArray(items) || items.length === 0) {
      this.latestTimestamp = null;
      this.latestGid = null;
      this.latestGids = [];
      this.recentPublishedGids = [];
      return;
    }

    const mostRecentTimestamp = items.reduce((latest, current) => (
      current.date > latest ? current.date : latest
    ), Number(items[0]?.date ?? 0) || 0);

    const latestItems = items
      .filter((item) => Number(item?.date ?? 0) === mostRecentTimestamp)
      .sort((left, right) => String(left?.gid ?? '').localeCompare(String(right?.gid ?? '')));

    this.latestTimestamp = mostRecentTimestamp || null;
    this.latestGids = normalizeTrackedGids(
      latestItems.map((item) => item?.gid),
      latestItems[latestItems.length - 1]?.gid ?? null,
    );
    this.latestGid = this.latestGids[this.latestGids.length - 1] ?? null;
    this.recentPublishedGids = normalizeRecentPublishedGids(items.map((item) => item?.gid));
  }

  async loadState() {
    if (this.preferDatabaseState && this.stateKey) {
      try {
        const parsed = await getJsonState(this.stateKey);
        if (parsed && typeof parsed === 'object') {
          this.applyStateSnapshot(parsed);
          return;
        }
      } catch (error) {
        console.warn(`CS2NewsService state adatbázis betöltési hiba: ${error.message}`);
      }
    }

    const readStateFromFile = async (filePath, label) => {
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        return JSON.parse(raw);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.warn(`CS2NewsService ${label} betöltési hiba: ${error.message}`);
        }
        return null;
      }
    };

    let parsed = await readStateFromFile(this.statePath, 'state');

    if (!parsed && this.legacyStatePath) {
      const currentPath = path.resolve(this.statePath);
      const legacyPath = path.resolve(this.legacyStatePath);
      if (currentPath !== legacyPath) {
        parsed = await readStateFromFile(this.legacyStatePath, 'legacy state');
        if (parsed && this.persistStateToDisk) {
          try {
            await ensureDirectory(this.statePath);
            await fs.writeFile(this.statePath, JSON.stringify(parsed), 'utf8');
          } catch (error) {
            console.warn(`CS2NewsService state migrációs mentési hiba: ${error.message}`);
          }
        }
      }
    }

    if (parsed && typeof parsed === 'object') {
      this.applyStateSnapshot(parsed);
      if (this.stateKey) {
        await setJsonState(this.stateKey, this.buildStateSnapshot()).catch((error) => {
          console.warn(`CS2NewsService state seed adatbázis hiba: ${error.message}`);
        });
      }
      return;
    }

    this.applyStateSnapshot(null);
  }

  async saveState() {
    const state = this.buildStateSnapshot();

    if (this.stateKey) {
      try {
        await setJsonState(this.stateKey, state);
      } catch (error) {
        console.warn(`CS2NewsService state adatbázis mentési hiba: ${error.message}`);
      }
    }

    if (!this.persistStateToDisk) {
      return;
    }

    const payload = JSON.stringify(state);

    try {
      await ensureDirectory(this.statePath);
      await fs.writeFile(this.statePath, payload, 'utf8');
    } catch (error) {
      console.warn(`CS2NewsService state mentési hiba: ${error.message}`);
    }
  }

  async fetchNewsItems(count = DEFAULT_POLL_FETCH_COUNT) {
    const requestedCount = Math.max(1, Math.min(80, Number(count) || DEFAULT_POLL_FETCH_COUNT));
    const apiCount = Math.max(30, Math.min(100, requestedCount * 4));
    const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${STEAM_APP_ID}&count=${apiCount}&maxlength=0`;
    const response = await runWithRetry(
      async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), NEWS_REQUEST_TIMEOUT_MS);
        try {
          const result = await fetch(url, {
            headers: {
              'User-Agent': 'CS2-HUN-DC-BOT/1.0',
              Accept: 'application/json',
            },
            signal: controller.signal,
          });

          if (!result.ok) {
            const requestError = new Error(`Steam hírek lekérése sikertelen: ${result.status}`);
            requestError.status = result.status;
            requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
            throw requestError;
          }

          return result;
        } catch (error) {
          if (error?.name === 'AbortError') {
            const timeoutError = new Error('Steam hírek lekérés timeout');
            timeoutError.code = 'STEAM_NEWS_TIMEOUT';
            throw timeoutError;
          }
          throw error;
        } finally {
          clearTimeout(timeout);
        }
      },
      {
        maxAttempts: NEWS_REQUEST_MAX_ATTEMPTS,
        baseDelayMs: NEWS_RETRY_BASE_DELAY_MS,
        maxDelayMs: NEWS_RETRY_MAX_DELAY_MS,
        shouldRetry: (error) => {
          const status = Number(error?.status ?? 0);
          if (status === 429 || status >= 500) {
            return true;
          }
          return error?.code === 'STEAM_NEWS_TIMEOUT' || error?.name === 'AbortError';
        },
        onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
          const nextAttempt = Math.min(maxAttempts, attempt + 1);
          const status = Number(error?.status ?? 0) || 'n/a';
          console.warn(`CS2News retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
        },
      },
    );

    const json = await response.json();
    const items = json?.appnews?.newsitems;
    if (!Array.isArray(items)) {
      return [];
    }

    const mappedItems = items.map((item) => ({
      gid: item.gid,
      title: item.title,
      url: item.url,
      date: item.date ? item.date * 1000 : Date.now(),
      contents: item.contents,
      author: item.author ?? 'Steam',
      feedname: item.feedname ?? '',
      feedlabel: item.feedlabel ?? '',
      isExternalUrl: Boolean(item.is_external_url),
    }));

    const officialItems = mappedItems
      .filter((item) => isOfficialCs2UpdateItem(item));

    const classifiedItems = officialItems
      .map((item) => ({
        ...item,
        announcementType: classifyOfficialAnnouncement(item, officialItems),
      }));

    return classifiedItems
      .sort((left, right) => {
        const timeDiff = Number(right?.date ?? 0) - Number(left?.date ?? 0);
        if (timeDiff !== 0) {
          return timeDiff;
        }
        const priorityDiff = getAnnouncementPriority(left?.announcementType) - getAnnouncementPriority(right?.announcementType);
        if (priorityDiff !== 0) {
          return priorityDiff;
        }
        return String(right?.gid ?? '').localeCompare(String(left?.gid ?? ''));
      })
      .slice(0, requestedCount);
  }

  selectNewItems(items) {
    if (!items.length) {
      return [];
    }

    if (!this.latestTimestamp) {
      this.markMostRecentItemsAsSeen(items);
      this.saveState().catch(() => {});
      return [];
    }

    if (this.latestGids.length <= 1) {
      const sameTimestampItems = items.filter((item) => item.date === this.latestTimestamp);
      if (sameTimestampItems.length > this.latestGids.length) {
        this.latestGids = normalizeTrackedGids(
          sameTimestampItems.map((item) => item.gid),
          this.latestGid,
        );
        this.latestGid = this.latestGids[this.latestGids.length - 1] ?? this.latestGid;
        this.saveState().catch(() => {});
      }
    }

    const seenGids = new Set(this.latestGids.map((gid) => String(gid)));
    const recentlyPublishedGids = new Set(this.recentPublishedGids.map((gid) => String(gid)));
    const emittedGids = new Set();
    const newItems = items
      .filter((item) => {
        const gid = String(item.gid ?? '').trim();
        if (!gid || recentlyPublishedGids.has(gid) || emittedGids.has(gid)) {
          return false;
        }

        if (!this.latestTimestamp) {
          emittedGids.add(gid);
          return true;
        }
        if (item.date > this.latestTimestamp) {
          emittedGids.add(gid);
          return true;
        }
        if (item.date === this.latestTimestamp && !seenGids.has(gid)) {
          emittedGids.add(gid);
          return true;
        }
        return false;
      })
      .sort((a, b) => {
        const timeDiff = a.date - b.date;
        if (timeDiff !== 0) {
          return timeDiff;
        }
        const priorityDiff = getAnnouncementPriority(a.announcementType) - getAnnouncementPriority(b.announcementType);
        if (priorityDiff !== 0) {
          return priorityDiff;
        }
        return String(a?.gid ?? '').localeCompare(String(b?.gid ?? ''));
      });

    return newItems;
  }

  async resolveTextChannel(channelId) {
    if (!channelId) {
      return null;
    }

    const cached = this.client.channels.cache.get(channelId);
    if (cached?.isTextBased()) {
      return cached;
    }

    try {
      const fetched = await this.client.channels.fetch(channelId);
      return fetched?.isTextBased() ? fetched : null;
    } catch (error) {
      console.warn(`CS2NewsService csatorna fetch hiba (${channelId}): ${error.message}`);
      return null;
    }
  }

  async ensureChannel() {
    return this.resolveTextChannel(this.channelId);
  }

  async ensureReviewChannel() {
    return this.resolveTextChannel(this.reviewChannelId);
  }

  truncate(text, length) {
    if (!text) {
      return '';
    }
    if (text.length <= length) {
      return text;
    }
    return `${text.slice(0, length - 1).trim()}.`;
  }

  collectTranslationIssues(results = []) {
    return [...new Set(
      results
        .filter((result) => result && result.ok === false)
        .map((result) => describeTranslationIssue(result.reason)),
    )];
  }

  buildReviewPayload(item, {
    translationIssues = [],
    publicTitle = '',
    attemptedDescription = '',
    excerpt = '',
    url = null,
    media = {},
  } = {}) {
    const issueBlock = translationIssues.length
      ? translationIssues.map((issue) => `• ${issue}`).join('\n')
      : '• a forditas nem ment at a minosegi ellenorzesen';

    const embed = new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle('CS2 frissites review szukseges')
      .setDescription([
        'Ez a hir kiment a publikus frissitesi csatornaba, de erdemes atnezni a forditast.',
        '',
        '**Okok**',
        issueBlock,
      ].join('\n'))
      .addFields(
        {
          name: 'Eredeti cim',
          value: this.truncate(item.title || '-', 1024),
        },
        {
          name: 'Publikus cim',
          value: this.truncate(publicTitle || item.title || '-', 1024),
        },
        {
          name: 'Publikus leiras',
          value: this.truncate(attemptedDescription || '-', 1024),
        },
        {
          name: 'Eredeti kivonat',
          value: this.truncate(excerpt || cleanSteamMarkup(item.contents), 1024),
        },
      )
      .setTimestamp(item.date);

    if (url) {
      embed.setURL(url);
    }

    if (this.authorName) {
      embed.setAuthor({
        name: `${this.authorName} review`,
        iconURL: this.authorIcon ?? undefined,
      });
    }

    if (this.footerText) {
      embed.setFooter({
        text: this.footerText,
        iconURL: this.authorIcon ?? undefined,
      });
    }

    const imageUrl = sanitizeUrl(media.imageUrl, {});
    if (imageUrl) {
      embed.setImage(imageUrl);
    }

    return {
      embeds: [embed],
      components: this.buildButtons(url, media),
    };
  }

  buildEmbed({
    originalTitle,
    sectionTitle = null,
    description,
    url,
    date,
    imageUrl,
    announcementType = 'official',
    includeTitle = true,
    includeBranding = true,
    includeTimestamp = true,
  }) {
    const announcementPresentation = getAnnouncementPresentation(announcementType);
    const embed = new EmbedBuilder()
      .setColor(announcementPresentation.color ?? this.embedColor);

    if (description) {
      embed.setDescription(description);
    }

    if (includeTimestamp) {
      embed.setTimestamp(date);
    }

    if (includeTitle) {
      const resolvedTitle = sectionTitle || originalTitle || 'Counter-Strike 2 Update';
      if (!isRedundantTitle(resolvedTitle, this.authorName)) {
        embed.setTitle(resolvedTitle);
      }
    }

    if (url) {
      embed.setURL(url);
    }

    if (includeBranding && this.authorName) {
      embed.setAuthor({
        name: this.authorName,
        iconURL: this.authorIcon ?? undefined,
      });
    }

    if (includeBranding && this.footerText) {
      embed.setFooter({
        text: this.footerText,
      });
    }

    if (includeBranding && this.authorIcon) {
      embed.setThumbnail(this.authorIcon);
    }

    if (imageUrl) {
      embed.setImage(imageUrl);
    }

    return embed;
  }

  async renderStructuredItems(items) {
    const translatedResults = [];
    const renderedLines = [];
    let lastRenderedType = null;

    for (const itemLine of items) {
      if (itemLine.type === 'heading') {
        if (renderedLines.length && lastRenderedType !== 'heading' && renderedLines[renderedLines.length - 1] !== '') {
          renderedLines.push('');
        }
        renderedLines.push(`**${itemLine.text}**`);
        lastRenderedType = 'heading';
        continue;
      }

      if (itemLine.type === 'paragraph' && isStandaloneHeadingText(itemLine.text)) {
        if (renderedLines.length && renderedLines[renderedLines.length - 1] !== '') {
          renderedLines.push('');
        }
        renderedLines.push(`**${itemLine.text}**`);
        lastRenderedType = 'heading';
        continue;
      }

      const translated = await translateToHungarianDetailed(itemLine.text, { allowSourceFallback: false });
      translatedResults.push(translated);

      const translatedText = String(translated.text || '').trim();
      const fallbackText = String(itemLine.text || '').trim();
      const finalText = translated.ok && translatedText
        ? translatedText
        : fallbackText;
      if (!finalText) {
        continue;
      }

      if (itemLine.type === 'paragraph') {
        if (renderedLines.length && renderedLines[renderedLines.length - 1] !== '') {
          renderedLines.push('');
        }
        renderedLines.push(finalText);
        lastRenderedType = 'paragraph';
        continue;
      }

      renderedLines.push(`• ${finalText}`);
      lastRenderedType = 'bullet';
    }

    let description = renderedLines.join('\n');
    description = description
      .replace(/^\.\s*$/gm, '')
      .replace(/^.\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!description) {
      const fallbackLines = items.map((itemLine) => {
        if (itemLine.type === 'heading') {
          return `**${itemLine.text}**`;
        }
        if (itemLine.type === 'paragraph' && isStandaloneHeadingText(itemLine.text)) {
          return `**${itemLine.text}**`;
        }
        if (itemLine.type === 'bullet') {
          return `• ${itemLine.text}`;
        }
        return itemLine.text;
      }).filter(Boolean);
      description = fallbackLines.join('\n').trim();
    }

    return {
      description,
      translationIssues: this.collectTranslationIssues(translatedResults),
    };
  }

  splitDescriptionIntoChunks(text, maxLength = MAX_DESCRIPTION_CHUNK_LENGTH) {
    const normalized = String(text || '').trim();
    if (!normalized) {
      return [];
    }

    const paragraphs = normalized
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);

    const chunks = [];
    let current = '';

    const pushChunk = () => {
      const prepared = current.trim();
      if (prepared) {
        chunks.push(prepared);
      }
      current = '';
    };

    const appendBlock = (block) => {
      if (!block) {
        return;
      }
      const candidate = current ? `${current}\n\n${block}` : block;
      if (candidate.length <= maxLength) {
        current = candidate;
        return;
      }

      if (current) {
        pushChunk();
      }

      if (block.length <= maxLength) {
        current = block;
        return;
      }

      const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
      for (const line of lines) {
        if (line.length <= maxLength) {
          const lineCandidate = current ? `${current}\n${line}` : line;
          if (lineCandidate.length <= maxLength) {
            current = lineCandidate;
          } else {
            pushChunk();
            current = line;
          }
          continue;
        }

        let remaining = line;
        while (remaining.length > maxLength) {
          const slice = remaining.slice(0, maxLength);
          const cutAt = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('•'), slice.lastIndexOf('-'));
          const splitIndex = cutAt > maxLength * 0.6 ? cutAt : maxLength;
          const part = remaining.slice(0, splitIndex).trim();
          if (part) {
            if (current) {
              pushChunk();
            }
            chunks.push(part);
          }
          remaining = remaining.slice(splitIndex).trim();
        }

        if (remaining) {
          current = remaining;
        }
      }
    };

    for (const paragraph of paragraphs) {
      appendBlock(paragraph);
    }
    pushChunk();

    return chunks;
  }

  buildPublicMessagePayloads({
    originalTitle,
    url,
    date,
    announcementType,
    blocks = [],
    media = {},
  }) {
    const payloads = [];
    const normalizedBlocks = Array.isArray(blocks) && blocks.length > 0
      ? blocks
      : [{
        kind: 'media',
        title: null,
        description: '',
        media: media.imageUrl || media.videoUrl
          ? {
            kind: media.videoUrl ? 'video' : 'image',
            imageUrl: media.imageUrl ? sanitizeUrl(media.imageUrl, {}) : null,
            videoUrl: media.videoUrl ? sanitizeUrl(media.videoUrl, {}) : null,
            directVideoUrl: media.directVideoUrl ? sanitizeUrl(media.directVideoUrl, {}) : null,
            directSendable: Boolean(media.directSendable),
          }
          : null,
      }];

    let isFirstPayload = true;
    for (const block of normalizedBlocks) {
      const blockMedia = block.media
        ? {
          ...block.media,
          imageUrl: block.media.imageUrl ? sanitizeUrl(block.media.imageUrl, {}) : null,
          videoUrl: block.media.videoUrl ? sanitizeUrl(block.media.videoUrl, {}) : null,
          directVideoUrl: block.media.directVideoUrl ? sanitizeUrl(block.media.directVideoUrl, {}) : null,
        }
        : null;
      const imageUrl = blockMedia?.imageUrl || null;
      const descriptionChunks = block.description
        ? this.splitDescriptionIntoChunks(block.description)
        : [];

      if (!descriptionChunks.length && !imageUrl && !blockMedia?.directVideoUrl) {
        continue;
      }

      const effectiveChunks = descriptionChunks.length > 0 ? descriptionChunks : [null];
      effectiveChunks.forEach((chunk, index) => {
        const resolvedTitle = index === 0
          ? (block.title ?? (isFirstPayload ? originalTitle : null))
          : null;
        const embed = this.buildEmbed({
          originalTitle,
          sectionTitle: resolvedTitle,
          description: chunk,
          url,
          date,
          announcementType,
          imageUrl: index === 0 ? imageUrl : null,
          includeTitle: Boolean(index === 0 && resolvedTitle),
          includeBranding: isFirstPayload,
          includeTimestamp: isFirstPayload,
        });

        payloads.push({
          content: undefined,
          embeds: [embed],
          components: [],
          __media: index === 0 ? blockMedia : null,
        });
        isFirstPayload = false;
      });
    }

    if (payloads.length > 0) {
      const lastPayloadIndex = payloads.length - 1;
      return payloads.map((payload, index) => {
        const nextPayload = {
          content: payload.content,
          embeds: payload.embeds,
          components: this.buildButtons(url, payload.__media, {
            includeArticleButton: index === lastPayloadIndex,
            includeVideoButton: Boolean(payload.__media?.videoUrl || payload.__media?.directVideoUrl),
          }),
        };
        return nextPayload;
      });
    }

    return [{
        embeds: [this.buildEmbed({
          originalTitle,
          sectionTitle: originalTitle,
          description: null,
          url,
          date,
          announcementType,
          imageUrl: media.imageUrl ? sanitizeUrl(media.imageUrl, {}) : null,
        })],
        components: this.buildButtons(url, media, {
          includeArticleButton: true,
          includeVideoButton: Boolean(media.videoUrl || media.directVideoUrl),
        }),
      }];
  }

  buildButtons(url, media = {}, { includeArticleButton = true, includeVideoButton = true } = {}) {
    const normalizedMedia = media || {};
    const articleUrl = sanitizeUrl(url, {});
    const videoUrl = sanitizeUrl(normalizedMedia.videoUrl || normalizedMedia.directVideoUrl || null, {});

    if ((!includeArticleButton || !articleUrl) && (!includeVideoButton || !videoUrl)) {
      return [];
    }

    const buttons = [];
    if (includeArticleButton && articleUrl) {
      buttons.push(
        new ButtonBuilder()
          .setLabel('Részletek a teljes frissítésről')
          .setStyle(ButtonStyle.Link)
          .setURL(articleUrl),
      );
    }

    if (includeVideoButton && videoUrl) {
      buttons.push(
        new ButtonBuilder()
          .setLabel('Videó megtekintése')
          .setStyle(ButtonStyle.Link)
          .setURL(videoUrl),
      );
    }

    const row = new ActionRowBuilder().addComponents(buttons);

    return [row];
  }

  async buildMessagePayload(item) {
    const media = extractMedia(item.contents);
    const announcementType = String(item?.announcementType || 'official');
    const cleanedBody = cleanSteamMarkup(item.contents);
    const excerpt = this.truncate(cleanedBody, Math.min(MAX_DESCRIPTION_LENGTH, getExcerptLimitForAnnouncementType(announcementType)));
    const baseBlocks = shouldPublishAnnouncementType(announcementType)
      ? buildContentFlowBlocks(item.contents)
      : [{
        kind: 'text',
        title: null,
        items: limitStructuredLines(parseStructuredLines(excerpt), announcementType).items,
        media: media.imageUrl || media.videoUrl
          ? {
            kind: media.videoUrl ? 'video' : 'image',
            imageUrl: media.imageUrl,
            videoUrl: media.videoUrl,
            directVideoUrl: media.directVideoUrl,
            directSendable: media.directSendable,
          }
          : null,
      }];

    const renderedBlocks = [];
    const translationIssues = [];
    for (const block of baseBlocks) {
      let description = '';
      if (block.kind === 'text') {
        const rendered = await this.renderStructuredItems(block.items ?? []);
        description = rendered.description;
        translationIssues.push(...rendered.translationIssues);
      }

      if (!description && !block.media && !block.title) {
        continue;
      }

      renderedBlocks.push({
        kind: block.kind,
        title: block.title ?? null,
        description,
        media: block.media
          ? {
            kind: block.media.kind,
            imageUrl: block.media.imageUrl ? sanitizeUrl(block.media.imageUrl, {}) : null,
            videoUrl: block.media.videoUrl ? sanitizeUrl(block.media.videoUrl, {}) : null,
            directVideoUrl: block.media.directVideoUrl ? sanitizeUrl(block.media.directVideoUrl, {}) : null,
            directSendable: Boolean(block.media.directSendable),
          }
          : null,
      });
    }

    if (!renderedBlocks.length) {
      renderedBlocks.push({
        kind: 'text',
        title: null,
        description: excerpt || 'Részletek a gombon keresztül nyithatók meg.',
        media: media.imageUrl || media.videoUrl
          ? {
            kind: media.videoUrl ? 'video' : 'image',
            imageUrl: media.imageUrl ? sanitizeUrl(media.imageUrl, {}) : null,
            videoUrl: media.videoUrl ? sanitizeUrl(media.videoUrl, {}) : null,
            directVideoUrl: media.directVideoUrl ? sanitizeUrl(media.directVideoUrl, {}) : null,
            directSendable: Boolean(media.directSendable),
          }
          : null,
      });
    }

    const logicalBlocks = mergeRenderableBlocks(renderedBlocks);

    const attemptedDescription = logicalBlocks
      .map((block) => block.description)
      .filter(Boolean)
      .join('\n\n');
    const requiresReview = translationIssues.length > 0;

    const mainUrl = sanitizeUrl(item.url, { fallbackGid: item.gid });
    const videoUrl = sanitizeUrl(media.videoUrl, {});

    const publicPayloads = this.buildPublicMessagePayloads({
      originalTitle: item.title || 'Counter-Strike 2 Update',
      url: mainUrl,
      date: item.date,
      announcementType,
      blocks: logicalBlocks,
      media: { ...media, videoUrl },
    });

    return {
      payloads: publicPayloads,
      requiresReview,
      reviewPayload: requiresReview
        ? this.buildReviewPayload(item, {
          translationIssues,
          publicTitle: item.title,
          attemptedDescription,
          excerpt,
          url: mainUrl,
          media: { ...media, videoUrl, imageUrl: sanitizeUrl(media.imageUrl, {}) },
        })
        : null,
      translationIssues,
    };
  }

  async postNewsItem(item, channel, { updateState = true } = {}) {
    if (!channel?.isTextBased()) {
      throw new Error('A megadott csatorna nem szoveges.');
    }

    const payload = await this.buildMessagePayload(item);
    for (const [index, messagePayload] of payload.payloads.entries()) {
      const outgoingPayload = { ...messagePayload };
      if (index === 0 && this.newsPingRoleId) {
        outgoingPayload.content = `<@&${this.newsPingRoleId}>`;
        outgoingPayload.allowedMentions = {
          parse: [],
          users: [],
          roles: [this.newsPingRoleId],
          repliedUser: false,
        };
      }
      await channel.send(outgoingPayload);
    }

    let reviewChannel = null;
    let deliveryMode = 'public';
    if (payload.requiresReview && this.reviewChannelId) {
      reviewChannel = await this.ensureReviewChannel();
      if (reviewChannel && reviewChannel.id !== channel.id) {
        await reviewChannel.send(payload.reviewPayload);
        deliveryMode = 'public+review';
      }
    }

    if (updateState) {
      this.markItemAsSeen(item);
      await this.saveState();
    }

    return {
      channel,
      reviewChannel,
      deliveryMode,
      translationIssues: payload.translationIssues,
    };
  }

  async getLatestNewsItem() {
    const items = await this.fetchNewsItems(10);
    const publishableItems = items.filter((item) => shouldPublishAnnouncementType(item.announcementType));
    if (!publishableItems.length) {
      return null;
    }
    return publishableItems[0];
  }

  async sendLatestNews({ channelId = null, updateState = true } = {}) {
    const item = await this.getLatestNewsItem();
    if (!item) {
      throw new Error('Nem talaltam friss CS2 hirt.');
    }

    let channel = null;
    if (channelId) {
      channel = this.client.channels.cache.get(channelId);
      if (!channel) {
        channel = await this.client.channels.fetch(channelId).catch(() => null);
      }
    } else {
      channel = await this.ensureChannel();
    }

    if (!channel) {
      throw new Error('Nem sikerült megtalálni a cél csatornát.');
    }

    const delivery = await this.postNewsItem(item, channel, { updateState });
    return { item, channel: delivery.channel, deliveryMode: delivery.deliveryMode };
  }

  async sendLatestNewsBatch({ limit = 10, channelId = null, updateState = true } = {}) {
    const items = await this.fetchNewsItems(limit);
    const latestFirst = items
      .filter((item) => shouldPublishAnnouncementType(item.announcementType))
      .slice(0, limit);
    const sorted = latestFirst.sort((a, b) => {
      const timeDiff = a.date - b.date;
      if (timeDiff !== 0) {
        return timeDiff;
      }
      const priorityDiff = getAnnouncementPriority(a.announcementType) - getAnnouncementPriority(b.announcementType);
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      return String(a?.gid ?? '').localeCompare(String(b?.gid ?? ''));
    });
    if (!sorted.length) {
      throw new Error('Nem találtam friss CS2 hírt.');
    }

    let channel = null;
    if (channelId) {
      channel = this.client.channels.cache.get(channelId);
      if (!channel) {
        channel = await this.client.channels.fetch(channelId).catch(() => null);
      }
    } else {
      channel = await this.ensureChannel();
    }

    if (!channel) {
      throw new Error('Nem sikerült megtalálni a cél csatornát.');
    }

    for (const item of sorted) {
      await this.postNewsItem(item, channel, { updateState: false });
    }

    if (updateState) {
      this.markMostRecentItemsAsSeen(sorted);
      await this.saveState();
    }

    return { items: sorted, channel };
  }

  async poll() {
    this.isRunning = true;
    try {
      const items = await this.fetchNewsItems(this.pollFetchCount);
      const newItems = this.selectNewItems(items);

      if (!newItems.length) {
        return;
      }

      const channel = await this.ensureChannel();
      if (!channel) {
        console.warn('CS2NewsService: nem található a beállított hírcsatorna.');
        return;
      }

      const processedItems = [];
      for (const item of newItems) {
        if (!shouldPublishAnnouncementType(item.announcementType)) {
          processedItems.push(item);
          continue;
        }

        try {
          await this.postNewsItem(item, channel, { updateState: false });
          processedItems.push(item);
        } catch (error) {
          console.error(`CS2NewsService: nem sikerült hírt küldeni: ${error.message}`);
          break;
        }
      }

      if (processedItems.length > 0) {
        for (const item of processedItems) {
          this.markItemAsSeen(item);
        }
        await this.saveState();
      }
    } catch (error) {
      console.error(`CS2NewsService poll hiba: ${error.message}`);
    } finally {
      this.scheduleNext();
    }
  }
}

module.exports = Cs2NewsService;
