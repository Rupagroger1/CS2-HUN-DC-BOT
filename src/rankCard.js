const canvasLib = require('@napi-rs/canvas');
const { createCanvas, loadImage, GlobalFonts } = canvasLib;
const fs = require('fs');
const path = require('path');
const { fetchWithTimeout } = require('./services/asyncUtils');

const CARD_INLINE_SIZE = 1000;
const CARD_RADIUS = 26;
const CARD_PADDING = 26;
const IMAGE_FETCH_TIMEOUT_MS = Number.parseInt(process.env.IMAGE_FETCH_TIMEOUT_MS ?? '10000', 10);
const REMOTE_IMAGE_CACHE_TTL_MS = Number.parseInt(process.env.REMOTE_IMAGE_CACHE_TTL_MS ?? '300000', 10);
const REMOTE_IMAGE_CACHE_MAX = Number.parseInt(process.env.REMOTE_IMAGE_CACHE_MAX ?? '200', 10);

const AVATAR_SIZE = 144;
const ICON_SIZE = 65;
const TEXT_ICON_SIZE = ICON_SIZE - 10;
const VOICE_ICON_SIZE = ICON_SIZE - 10;
const PROGRESS_BLOCK_SIZE = 24;
const HOLO_GRID_CONFIG = {
  columns: 12,
  rows: 8,
  topYFactor: 0.14,
  bottomYFactor: 1.05,
  vanishingXFactor: 0.68,
  lineWidth: 1,
  baseAlpha: 0.22,
  color: 'rgba(120, 210, 255, 0.35)',
  accent: 'rgba(175, 140, 255, 0.25)',
};
const SCANLINE_CONFIG = {
  spacing: 6,
  alpha: 0.05,
  color: 'rgba(255, 255, 255, 0.2)',
};

const AVATAR_CENTER_X = CARD_PADDING + AVATAR_SIZE / 2;
const AVATAR_VERTICAL_SHIFT = 104;
const AVATAR_CENTER_Y = CARD_PADDING + AVATAR_SIZE / 2 + AVATAR_VERTICAL_SHIFT;
const CARD_BOTTOM_MARGIN = 25;
const CARD_BLOCK_SIZE = CARD_PADDING + AVATAR_SIZE + CARD_BOTTOM_MARGIN + AVATAR_VERTICAL_SHIFT;
const STATS_PANEL_X = AVATAR_CENTER_X + AVATAR_SIZE / 2 + 28 + 50;
const RANK_CARD_AVATAR_VISUAL_SIZE = AVATAR_SIZE - 24;
const SECTION_ICON_X = STATS_PANEL_X + 25;
const SECTION_LEVEL_X = SECTION_ICON_X + ICON_SIZE + 16;
// A Discord ~55%-ra kicsinyíti a kártyát: 21 px a képen ≈ 11–12 px a képernyőn.
const XP_LABEL_FONT_SIZE = 21;
const LEVEL_FONT_SIZE = 28;
const LEVEL_COLUMN_SAMPLE_TEXT = 'SZINT 88';
const SECTION_VERTICAL_SHIFT = 10;
const TEXT_ROW_OFFSET = -6;
const TEXT_SECTION_Y = AVATAR_CENTER_Y - 40 + SECTION_VERTICAL_SHIFT + TEXT_ROW_OFFSET;
const CHAT_ICON_Y_OFFSET = 5;
const VOICE_SECTION_Y = AVATAR_CENTER_Y + 40 + SECTION_VERTICAL_SHIFT;
const XP_LABEL_VERTICAL_OFFSET = 17;
const NAME_TOP_MARGIN = 20;
const USERNAME_Y = CARD_PADDING + 63;
const TOP_TRIM = Math.max(0, USERNAME_Y - NAME_TOP_MARGIN);
const EXTRA_STATS_CHIP_SHRINK = 6;
const EXTRA_STATS_CHIP_MIN_SPAN = Math.max(110, 190 - EXTRA_STATS_CHIP_SHRINK);
const EXTRA_STATS_CHIP_MAX_SPAN = 320;
const EXTRA_STATS_CHIP_BASE_BLOCK_SIZE = 42;
const EXTRA_STATS_CHIP_GROWTH = 1;
const EXTRA_STATS_CHIP_BLOCK_SIZE = EXTRA_STATS_CHIP_BASE_BLOCK_SIZE + EXTRA_STATS_CHIP_GROWTH;
const EXTRA_STATS_CHIP_RADIUS = EXTRA_STATS_CHIP_BLOCK_SIZE / 2;
const EXTRA_STATS_CHIP_PADDING = 16;
const EXTRA_STATS_LABEL_FONT_SIZE_BASE = 20;
const EXTRA_STATS_VALUE_FONT_SIZE_BASE = 24;
const EXTRA_STATS_CHIP_GAP = 16;
const EXTRA_STATS_ADDITIONAL_OFFSET = 4;
const MAX_USERNAME_CHARACTERS = 16;
const EXTRA_LONG_USERNAME_THRESHOLD = 24;
const LONG_USERNAME_MAX_WIDTH_REDUCTION = 80;
const USERNAME_BASE_FONT_SIZE = 32;
const USERNAME_SAFE_MARGIN = 12;
// Ez alatt a név Discord-méretben (~55%) olvashatatlan; inkább „…”-val csonkítunk.
const USERNAME_MIN_SIZE_CLAMP = 24;
const USERNAME_MIN_SAFE_WIDTH = 180;
const PRIMARY_FONT_STACK = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const HEADING_FONT_STACK = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';
const LIGHT_FONT_STACK = '"DejaVu Sans", "Arial", sans-serif';

const EXTRA_STATS_ROWS = [
  {
    label: 'Üzenetek',
    valueKey: 'totalMessages',
  },
  {
    label: 'Beszédidő',
    valueKey: 'voiceSummary',
  },
];

const EXTRA_STATS_PANEL_Y = USERNAME_Y - EXTRA_STATS_CHIP_BLOCK_SIZE / 2;
const EXTRA_STATS_VERTICAL_OFFSET = 18;

// A kártya elrendezése itt szabható testre: minden koordináta külön mozgatható.
const LAYOUT = {
  avatar: {
    centerX: AVATAR_CENTER_X + 15,
    centerY: AVATAR_CENTER_Y - 8,
  },
  username: {
    x: AVATAR_CENTER_X + 20,
    y: USERNAME_Y,
    align: 'center',
    baseline: 'top',
  },
  extraStats: {
    anchor: {
      y: EXTRA_STATS_PANEL_Y,
      offset: EXTRA_STATS_VERTICAL_OFFSET,
      offsetX: -6,
    },
    chip: {
      minSpan: EXTRA_STATS_CHIP_MIN_SPAN,
      blockSize: EXTRA_STATS_CHIP_BLOCK_SIZE,
      radius: EXTRA_STATS_CHIP_RADIUS,
      padding: EXTRA_STATS_CHIP_PADDING,
      extraSpan: 4,
      valueGap: 8,
    },
    chipGap: EXTRA_STATS_CHIP_GAP,
    rows: EXTRA_STATS_ROWS,
  },
  sections: {
    text: {
      icon: { x: SECTION_ICON_X - 15, y: TEXT_SECTION_Y + 7 + CHAT_ICON_Y_OFFSET },
      title: {
        x: SECTION_LEVEL_X - 50,
        y: TEXT_SECTION_Y - 14 + CHAT_ICON_Y_OFFSET,
        baseline: 'middle',
        align: 'left',
        fontSize: 14,
      },
      level: {
        x: SECTION_LEVEL_X - 50,
        y: TEXT_SECTION_Y + 7 + CHAT_ICON_Y_OFFSET,
        baseline: 'middle',
        align: 'left',
      },
      levelGap: 14,
      bar: {
        x: SECTION_LEVEL_X + 34,
        y: TEXT_SECTION_Y + 7 + CHAT_ICON_Y_OFFSET - PROGRESS_BLOCK_SIZE / 2,
        padding: 18,
      },
    },
    voice: {
      icon: { x: SECTION_ICON_X - 12, y: VOICE_SECTION_Y },
      title: {
        x: SECTION_LEVEL_X - 50,
        y: VOICE_SECTION_Y - 18,
        baseline: 'middle',
        align: 'left',
        fontSize: 14,
      },
      level: {
        x: SECTION_LEVEL_X - 50,
        y: VOICE_SECTION_Y,
        baseline: 'middle',
        align: 'left',
      },
      levelGap: 14,
      bar: {
        x: SECTION_LEVEL_X + 34,
        y: VOICE_SECTION_Y - PROGRESS_BLOCK_SIZE / 2,
        padding: 18,
      },
    },
  },
  profileBadge: {
    x: AVATAR_CENTER_X + 15,
    y: AVATAR_CENTER_Y + (RANK_CARD_AVATAR_VISUAL_SIZE / 2) + 14,
  },
};

const CUSTOM_ASSETS_DIR = (() => {
  const envDir = process.env.RANK_CARD_ASSETS_DIR ?? process.env.ASSETS_DIR ?? null;
  if (!envDir) {
    return null;
  }
  try {
    return path.resolve(envDir);
  } catch {
    return null;
  }
})();
const ASSET_DIR_CANDIDATES = [
  CUSTOM_ASSETS_DIR,
  path.join(__dirname, '..', 'assets'),
  path.join(process.cwd(), 'assets'),
].filter(Boolean);
const ASSETS_DIR = ASSET_DIR_CANDIDATES.find((dir) => fs.existsSync(dir)) ?? ASSET_DIR_CANDIDATES[0];
const FONT_DIR = path.join(ASSETS_DIR, 'fonts');
const ICON_DIR = path.join(ASSETS_DIR, 'icons');
const FONT_CANDIDATES = [
  { family: 'Inter', weight: '400', path: path.join(FONT_DIR, 'Inter-Regular.ttf') },
  { family: 'Inter', weight: '600', path: path.join(FONT_DIR, 'Inter-SemiBold.ttf') },
  { family: 'Inter', weight: '700', path: path.join(FONT_DIR, 'Inter-Bold.ttf') },
  { family: 'Raleway', weight: '400', path: path.join(FONT_DIR, 'Raleway-Regular.ttf') },
  { family: 'Raleway', weight: '700', path: path.join(FONT_DIR, 'Raleway-Bold.ttf') },
  { family: 'Raleway Black', weight: '900', path: path.join(FONT_DIR, 'Raleway-Black.ttf') },
  {
    family: 'DejaVu Sans',
    weight: '400',
    path: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    optional: true,
  },
  {
    family: 'DejaVu Sans',
    weight: '700',
    path: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    optional: true,
  },
];

const ICON_PATHS = {
  text: path.join(ICON_DIR, 'message.png'),
  voice: path.join(ICON_DIR, 'voice.png'),
  levelUp: path.join(ICON_DIR, 'level-up.png'),
};

const iconCache = new Map();
const remoteImageCache = new Map();
let cachedNoiseCanvas = null;
let fontsRegistered = false;
const registerFontFn = typeof canvasLib.registerFont === 'function' ? canvasLib.registerFont : null;
const hasGlobalFontRegister = Boolean(GlobalFonts && typeof GlobalFonts.registerFromPath === 'function');
const hasGlobalFontBufferRegister = Boolean(GlobalFonts && typeof GlobalFonts.register === 'function');
const canLoadFontDirectories = Boolean(GlobalFonts && typeof GlobalFonts.loadFontsFromDir === 'function');
const canCheckFontAvailability = Boolean(GlobalFonts && typeof GlobalFonts.has === 'function');

function isFontFamilyRegistered(family) {
  if (!canCheckFontAvailability || !family) {
    return false;
  }
  try {
    return GlobalFonts.has(family);
  } catch {
    return false;
  }
}

function ensureFontsRegistered() {
  if (fontsRegistered) {
    return;
  }

  const canRegister = Boolean(registerFontFn)
    || hasGlobalFontRegister
    || hasGlobalFontBufferRegister
    || canLoadFontDirectories;
  if (!canRegister) {
    console.warn('Nem érhető el betűkészlet-regisztrációs API az @napi-rs/canvas csomagban.');
    fontsRegistered = true;
    return;
  }

  for (const candidate of FONT_CANDIDATES) {
    if (!candidate.path || !fs.existsSync(candidate.path)) {
      if (!candidate.optional) {
        console.warn('Hiányzó betűkészlet fájl: ' + (candidate.path ?? '(ismeretlen útvonal)'));
      }
      continue;
    }
    try {
      let success = true;
      let failureReason = null;
      if (registerFontFn) {
        registerFontFn(candidate.path, { family: candidate.family, weight: candidate.weight });
      } else if (hasGlobalFontRegister || hasGlobalFontBufferRegister || canLoadFontDirectories) {
        let registered = false;
        if (hasGlobalFontRegister) {
          try {
            const result = GlobalFonts.registerFromPath(candidate.path, candidate.family);
            registered = Boolean(result) || isFontFamilyRegistered(candidate.family);
            if (!registered) {
              failureReason = 'registerFromPath visszatért false értékkel';
            }
          } catch (regError) {
            failureReason = regError.message;
          }
        }
        if (!registered && hasGlobalFontBufferRegister) {
          try {
            const fontBuffer = fs.readFileSync(candidate.path);
            const fontKey = GlobalFonts.register(fontBuffer, candidate.family);
            registered = Boolean(fontKey) || isFontFamilyRegistered(candidate.family);
            if (!registered) {
              failureReason = 'register visszatért null értékkel';
            }
          } catch (bufferError) {
            failureReason = bufferError.message;
          }
        }
        if (!registered && canLoadFontDirectories) {
          try {
            const loadedCount = GlobalFonts.loadFontsFromDir(path.dirname(candidate.path));
            registered = (Number.isFinite(loadedCount) ? loadedCount > 0 : Boolean(loadedCount))
              || isFontFamilyRegistered(candidate.family);
            if (!registered) {
              failureReason = 'loadFontsFromDir nem töltött be új betűket';
            }
          } catch (dirError) {
            console.warn('Nem sikerült betölteni a(z) ' + candidate.family + ' (' + candidate.weight + ') betűkészlet könyvtárát: ' + dirError.message);
            failureReason = dirError.message;
          }
        }
        success = registered;
      }

      if (success && typeof GlobalFonts?.has === 'function' && candidate.family) {
        try {
          if (!GlobalFonts.has(candidate.family)) {
            success = false;
            failureReason = 'A betűkészlet továbbra sem érhető el globálisan';
          }
        } catch (hasError) {
          success = false;
          failureReason = hasError.message;
        }
      }

      if (!success) {
        const reasonText = failureReason ? ': ' + failureReason : ': ismeretlen hiba';
        console.warn('Nem sikerült regisztrálni a(z) ' + candidate.family + ' (' + candidate.weight + ') betűt' + reasonText);
      }
    } catch (error) {
      console.warn('Nem sikerült regisztrálni a(z) ' + candidate.family + ' (' + candidate.weight + ') betűt: ' + error.message);
    }
  }

  fontsRegistered = true;
}

async function fetchImage(url) {
  if (!url) {
    return null;
  }

  const cached = remoteImageCache.get(url);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.value instanceof Promise ? cached.value : Promise.resolve(cached.value);
    }
    remoteImageCache.delete(url);
  }

  const request = (async () => {
    try {
      const response = await fetchWithTimeout(
        url,
        {},
        IMAGE_FETCH_TIMEOUT_MS,
        `Kep letoltes: ${url}`,
      );
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      const arrayBuffer = await response.arrayBuffer();
      return await loadImage(Buffer.from(arrayBuffer));
    } catch (error) {
      console.warn('Nem sikerült betölteni a képet (' + url + '): ' + error.message);
      return null;
    }
  })();

  if (Number.isFinite(REMOTE_IMAGE_CACHE_TTL_MS) && REMOTE_IMAGE_CACHE_TTL_MS > 0) {
    remoteImageCache.set(url, {
      value: request,
      expiresAt: Date.now() + REMOTE_IMAGE_CACHE_TTL_MS,
    });
  }

  try {
    const image = await request;
    if (Number.isFinite(REMOTE_IMAGE_CACHE_TTL_MS) && REMOTE_IMAGE_CACHE_TTL_MS > 0) {
      remoteImageCache.set(url, {
        value: image,
        expiresAt: Date.now() + REMOTE_IMAGE_CACHE_TTL_MS,
      });
      const max = Number.isFinite(REMOTE_IMAGE_CACHE_MAX) ? Math.max(20, REMOTE_IMAGE_CACHE_MAX) : 200;
      while (remoteImageCache.size > max) {
        const oldestKey = remoteImageCache.keys().next().value;
        if (!oldestKey) break;
        remoteImageCache.delete(oldestKey);
      }
    }
    return image;
  } catch {
    return null;
  }
}

async function loadStaticImage(imagePath) {
  if (!imagePath) {
    return null;
  }

  const isRemote = /^https?:\/\//i.test(imagePath);

  if (iconCache.has(imagePath)) {
    return iconCache.get(imagePath);
  }

  if (isRemote) {
    const fetched = await fetchImage(imagePath);
    if (!fetched) {
      iconCache.set(imagePath, null);
      return null;
    }
    iconCache.set(imagePath, fetched);
    return fetched;
  }

  if (!fs.existsSync(imagePath)) {
    console.warn('Hiányzó ikon fájl: ' + imagePath);
    iconCache.set(imagePath, null);
    return null;
  }

  const image = await loadImage(imagePath);
  iconCache.set(imagePath, image);
  return image;
}
function withAlpha(color, alpha) {
  if (!color) {
    return `rgba(255, 255, 255, ${alpha})`;
  }

  if (color.startsWith('#')) {
    const hex = color.replace('#', '');
    const int = parseInt(hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex, 16);
    const r = (int >> 16) & 0xff;
    const g = (int >> 8) & 0xff;
    const b = int & 0xff;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  return color;
}

function drawGlowText(ctx, text, x, y, options = {}) {
  if (!text) {
    return;
  }
  const {
    shadowColor = 'rgba(6, 10, 26, 0.65)',
    shadowOffsetX = 1.3,
    shadowOffsetY = 2.6,
    glowColor = 'rgba(173, 214, 255, 0.4)',
    glowBlur = 2.6,
    glowAlpha = 0.95,
    fillStyle = 'rgba(255, 255, 255, 0.95)',
  } = options;

  if (shadowColor && (shadowOffsetX !== 0 || shadowOffsetY !== 0)) {
    ctx.save();
    ctx.fillStyle = shadowColor;
    ctx.fillText(text, x + shadowOffsetX, y + shadowOffsetY);
    ctx.restore();
  }

  if (glowColor && glowAlpha > 0) {
    ctx.save();
    ctx.fillStyle = glowColor;
    ctx.globalAlpha = glowAlpha;
    if (glowBlur > 0) {
      ctx.filter = `blur(${glowBlur}px)`;
    }
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
  ctx.restore();
}

const CHIP_TEXT_SHADOW_LAYERS = [
  { offsetX: 0.8, offsetY: 1.1, alpha: 0.38 },
  { offsetX: -0.5, offsetY: 0.9, alpha: 0.22 },
];

function drawChipText(ctx, text, x, y, font, color) {
  if (!text) {
    return;
  }
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  CHIP_TEXT_SHADOW_LAYERS.forEach((layer) => {
    ctx.fillStyle = `rgba(5, 8, 20, ${layer.alpha})`;
    ctx.fillText(text, x + layer.offsetX, y + layer.offsetY);
  });
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawRankBadge(ctx, text, x, y, options = {}) {
  if (!ctx || !text) {
    return;
  }
  const fontSize = options.fontSize ?? 22;
  const paddingX = options.paddingX ?? 10;
  const paddingY = options.paddingY ?? 6;
  const radius = options.radius ?? 10;
  const gradientColors = options.gradientColors ?? ['rgba(120, 210, 255, 0.8)', 'rgba(140, 100, 255, 0.85)'];
  const align = options.align ?? 'left';
  const shadowColor = options.shadowColor ?? 'rgba(10, 18, 40, 0.6)';
  const shadowBlur = options.shadowBlur ?? 12;
  const shadowOffsetY = options.shadowOffsetY ?? 4;
  const borderColor = options.borderColor ?? null;
  const borderWidth = options.borderWidth ?? 1.4;
  const textFillStyle = options.textFillStyle ?? 'rgba(255, 255, 255, 0.96)';
  const textGlowColor = options.textGlowColor ?? 'rgba(210, 240, 255, 0.5)';
  const glossTopAlpha = options.glossTopAlpha ?? 0.35;
  const glossMidAlpha = options.glossMidAlpha ?? 0.12;

  ctx.save();
  ctx.font = buildFont(800, fontSize, HEADING_FONT_STACK);
  const textWidth = ctx.measureText(text).width;
  const badgeWidth = textWidth + paddingX * 2;
  const badgeHeight = fontSize + paddingY * 2;
  const badgeX = align === 'right'
    ? x - badgeWidth
    : align === 'center'
      ? x - badgeWidth / 2
      : x;
  const badgeY = y - badgeHeight / 2;

  const badgeGradient = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeWidth, badgeY + badgeHeight);
  badgeGradient.addColorStop(0, gradientColors[0]);
  badgeGradient.addColorStop(1, gradientColors[1]);
  ctx.shadowColor = shadowColor;
  ctx.shadowBlur = shadowBlur;
  ctx.shadowOffsetY = shadowOffsetY;
  ctx.fillStyle = badgeGradient;
  drawRoundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, radius);
  ctx.fill();

  const gloss = ctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY + badgeHeight);
  gloss.addColorStop(0, `rgba(255, 255, 255, ${glossTopAlpha})`);
  gloss.addColorStop(0.6, `rgba(255, 255, 255, ${glossMidAlpha})`);
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gloss;
  drawRoundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, radius);
  ctx.fill();

  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderWidth;
    drawRoundedRect(ctx, badgeX + borderWidth / 2, badgeY + borderWidth / 2, badgeWidth - borderWidth, badgeHeight - borderWidth, Math.max(0, radius - borderWidth / 2));
    ctx.stroke();
  }

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, text, badgeX + badgeWidth / 2, y, {
    fillStyle: textFillStyle,
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.4,
    glowColor: textGlowColor,
    glowBlur: 2,
    glowAlpha: 0.85,
  });
  ctx.restore();
}

function clampColorChannel(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseColorChannels(color) {
  if (!color || typeof color !== 'string') {
    return { r: 255, g: 255, b: 255 };
  }
  const trimmed = color.trim();
  const hexMatch = trimmed.match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  if (hexMatch) {
    const hex = hexMatch[1];
    const normalized = hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex;
    const intVal = parseInt(normalized, 16);
    const r = (intVal >> 16) & 0xff;
    const g = (intVal >> 8) & 0xff;
    const b = intVal & 0xff;
    return { r, g, b };
  }

  const rgbMatch = trimmed.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbMatch) {
    const parts = rgbMatch[1].split(',').map((part) => part.trim());
    const [rawR, rawG, rawB] = parts;
    return {
      r: clampColorChannel(Number(rawR)),
      g: clampColorChannel(Number(rawG)),
      b: clampColorChannel(Number(rawB)),
    };
  }

  return { r: 255, g: 255, b: 255 };
}

function mixColors(colorA, colorB, amount = 0.5, alpha = 1) {
  const ratio = Math.max(0, Math.min(1, amount ?? 0.5));
  const a = parseColorChannels(colorA);
  const b = parseColorChannels(colorB);
  const r = clampColorChannel(a.r + (b.r - a.r) * ratio);
  const g = clampColorChannel(a.g + (b.g - a.g) * ratio);
  const bChannel = clampColorChannel(a.b + (b.b - a.b) * ratio);
  const resolvedAlpha = Math.max(0, Math.min(1, alpha ?? 1));
  return `rgba(${r}, ${g}, ${bChannel}, ${resolvedAlpha})`;
}

function lightenColor(color, amount = 0.3, alpha = 1) {
  return mixColors(color, '#ffffff', amount, alpha);
}

function deepClone(value) {
  if (value === null || value === undefined) {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

const DEFAULT_HORIZON_CONFIG = {
  startYFactor: 0.6,
  heightFactor: 0.42,
  colors: [
    { offset: 0, color: 'rgba(40, 95, 135, 0)' },
    { offset: 0.6, color: 'rgba(130, 174, 214, 0.2)' },
    { offset: 1, color: 'rgba(255, 255, 255, 0.45)' },
  ],
};

const DEFAULT_AURORA_BANDS = [
  {
    fromYFactor: 0.18,
    heightFactor: 0.22,
    amplitudeFactor: 0.25,
    blur: 20,
    opacity: 1,
    intensity: 1,
    controlPoints: {
      c1: { x: 0.18, y: -1.15 },
      c2: { x: 0.68, y: 0.8 },
      endOffsetFactor: 0.04,
    },
    colors: [
      { offset: 0, color: 'rgba(118, 255, 210, 0.32)' },
      { offset: 1, color: 'rgba(0, 0, 0, 0)' },
    ],
  },
  {
    fromYFactor: 0.23,
    heightFactor: 0.25,
    amplitudeFactor: 0.18,
    blur: 24,
    opacity: 0.9,
    intensity: 1,
    controlPoints: {
      c1: { x: 0.12, y: -0.85 },
      c2: { x: 0.78, y: 0.65 },
      endOffsetFactor: 0.06,
    },
    colors: [
      { offset: 0, color: 'rgba(255, 169, 214, 0.26)' },
      { offset: 1, color: 'rgba(0, 0, 0, 0)' },
    ],
  },
];

const DEFAULT_STARFIELD_CONFIG = {
  count: 110,
  maxYFactor: 0.65,
  sizeRange: [0.4, 1.8],
  alphaRange: [0.3, 0.8],
  colors: ['#ffffff', '#b3e5ff'],
};

const DEFAULT_SNOW_LAYERS = [
  {
    count: 60,
    sizeRange: [0.8, 2.4],
    yStartFactor: 0.45,
    yRangeFactor: 0.55,
    alphaRange: [0.35, 0.5],
    blur: 0.4,
    stretch: 1.2,
  },
  {
    count: 30,
    sizeRange: [0.6, 1.6],
    yStartFactor: 0.35,
    yRangeFactor: 0.6,
    alphaRange: [0.2, 0.35],
    blur: 1.2,
    stretch: 1.5,
  },
];

const DEFAULT_BORDER_CONFIG = {
  colors: [
    { offset: 0, color: 'rgba(255, 255, 255, 0.05)' },
    { offset: 0.5, color: 'rgba(255, 255, 255, 0.08)' },
    { offset: 1, color: 'rgba(0, 0, 0, 0.28)' },
  ],
  width: 2,
};

function createOverlayConfig(overrides = {}) {
  const config = deepClone({
    horizon: DEFAULT_HORIZON_CONFIG,
    auroraBands: DEFAULT_AURORA_BANDS,
    starfield: DEFAULT_STARFIELD_CONFIG,
    snowLayers: DEFAULT_SNOW_LAYERS,
    border: DEFAULT_BORDER_CONFIG,
    bokehLayers: null,
    lightStrings: null,
  });

  if (overrides.horizon) {
    config.horizon = {
      ...config.horizon,
      ...deepClone(overrides.horizon),
    };
  }

  if (overrides.auroraBands) {
    config.auroraBands = overrides.auroraBands.map((band, index) => ({
      ...deepClone(DEFAULT_AURORA_BANDS[index % DEFAULT_AURORA_BANDS.length]),
      ...deepClone(band),
    }));
  }

  if (overrides.starfield) {
    config.starfield = {
      ...config.starfield,
      ...deepClone(overrides.starfield),
    };
  }

  if (overrides.snowLayers) {
    config.snowLayers = overrides.snowLayers.map((layer, index) => ({
      ...deepClone(DEFAULT_SNOW_LAYERS[index % DEFAULT_SNOW_LAYERS.length]),
      ...deepClone(layer),
    }));
  }

  if (overrides.border) {
    config.border = {
      ...config.border,
      ...deepClone(overrides.border),
    };
  }

  if (overrides.bokehLayers) {
    config.bokehLayers = deepClone(overrides.bokehLayers);
  }

  if (overrides.lightStrings) {
    config.lightStrings = deepClone(overrides.lightStrings);
  }

  return config;
}

const DEFAULT_BACKGROUND_GRADIENT = {
  fromX: -CARD_INLINE_SIZE * 0.15,
  fromY: CARD_BLOCK_SIZE * -0.2,
  toX: CARD_INLINE_SIZE * 1.1,
  toY: CARD_BLOCK_SIZE * 1.2,
  stops: [
    { offset: 0, color: '#0a1220' },
    { offset: 0.28, color: '#0f223a' },
    { offset: 0.55, color: '#1a3a5a' },
    { offset: 0.78, color: '#2d2d6b' },
    { offset: 1, color: '#3f1f5d' },
  ],
};

const BACKGROUND_THEMES = [
  {
    id: 'frosted-pines',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.2,
      fromY: CARD_BLOCK_SIZE * -0.1,
      toX: CARD_INLINE_SIZE * 1.1,
      toY: CARD_BLOCK_SIZE * 1.1,
      stops: [
        { offset: 0, color: '#0a0a0e' },
        { offset: 0.22, color: '#16121c' },
        { offset: 0.48, color: '#221027' },
        { offset: 0.72, color: '#2d0d21' },
        { offset: 1, color: '#3a0c19' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(255, 64, 64, 0)' },
          { offset: 0.5, color: 'rgba(255, 64, 64, 0.22)' },
          { offset: 1, color: 'rgba(255, 64, 64, 0.42)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 120, 120, 0.28)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          blur: 24,
        },
        {
          fromYFactor: 0.22,
          colors: [
            { offset: 0, color: 'rgba(255, 120, 120, 0.2)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 80, sizeRange: [1, 2.6], blur: 0.6 },
        { count: 55, sizeRange: [0.8, 1.8], alphaRange: [0.25, 0.42], blur: 1.2 },
        { count: 30, sizeRange: [1.4, 2.8], alphaRange: [0.2, 0.35], blur: 2 },
      ],
      starfield: {
        colors: ['#e8ffff', '#b8f0ff'],
        count: 150,
      },
      bokehLayers: [
        {
          count: 18,
          sizeRange: [26, 56],
          alphaRange: [0.08, 0.2],
          colors: ['#ffcccc', '#d4ffe0'],
          maxYFactor: 0.6,
          blur: 14,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 26,
          amplitude: 10,
          points: 12,
          colors: ['#ff9aa2', '#9cffc9'],
          thickness: 2,
          bulbSize: 4.6,
          glowRadius: 11,
          wireColor: 'rgba(255, 200, 200, 0.25)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 255, 255, 0.12)' },
          { offset: 1, color: 'rgba(5, 35, 44, 0.32)' },
        ],
      },
    }),
  },
  {
    id: 'candy-cane-sky',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.18,
      fromY: CARD_BLOCK_SIZE * -0.14,
      toX: CARD_INLINE_SIZE * 1.18,
      toY: CARD_BLOCK_SIZE * 1.18,
      stops: [
        { offset: 0, color: '#2b0415' },
        { offset: 0.28, color: '#4d0b24' },
        { offset: 0.55, color: '#7f1135' },
        { offset: 0.78, color: '#b71d46' },
        { offset: 1, color: '#ff4567' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(255, 86, 120, 0)' },
          { offset: 0.75, color: 'rgba(255, 178, 195, 0.38)' },
          { offset: 1, color: 'rgba(255, 235, 240, 0.6)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 200, 210, 0.3)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          blur: 22,
          amplitudeFactor: 0.18,
        },
        {
          fromYFactor: 0.24,
          colors: [
            { offset: 0, color: 'rgba(255, 255, 180, 0.22)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 85, sizeRange: [0.8, 2.2], alphaRange: [0.28, 0.48] },
        { count: 50, sizeRange: [0.5, 1.4], blur: 1.5 },
      ],
      starfield: {
        colors: ['#fff2f5', '#ffe3ea'],
        count: 120,
      },
      bokehLayers: [
        {
          count: 22,
          sizeRange: [22, 52],
          alphaRange: [0.1, 0.22],
          colors: ['#ffe0e6', '#ffd8ba', '#ffffff'],
          maxYFactor: 0.58,
          blur: 12,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 30,
          amplitude: 12,
          points: 14,
          colors: ['#ff7d7d', '#fff7b1', '#7fffd0', '#ffffff'],
          thickness: 2.2,
          bulbSize: 5,
          glowRadius: 12,
          wireColor: 'rgba(255, 200, 210, 0.28)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(255, 255, 255, 0.1)' },
          { offset: 1, color: 'rgba(90, 10, 25, 0.35)' },
        ],
      },
    }),
  },
  {
    id: 'aurora-noel',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.24,
      fromY: CARD_BLOCK_SIZE * -0.1,
      toX: CARD_INLINE_SIZE * 1.15,
      toY: CARD_BLOCK_SIZE * 1.28,
      stops: [
        { offset: 0, color: '#050616' },
        { offset: 0.22, color: '#0a1230' },
        { offset: 0.48, color: '#0c244f' },
        { offset: 0.72, color: '#0f3f73' },
        { offset: 1, color: '#1d6e9b' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(30, 105, 158, 0)' },
          { offset: 0.65, color: 'rgba(98, 196, 244, 0.32)' },
          { offset: 1, color: 'rgba(228, 255, 255, 0.62)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(120, 255, 190, 0.34)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          amplitudeFactor: 0.23,
          blur: 26,
        },
        {
          fromYFactor: 0.2,
          colors: [
            { offset: 0, color: 'rgba(255, 160, 255, 0.26)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 100, sizeRange: [0.7, 2.4], alphaRange: [0.28, 0.46] },
      ],
      starfield: {
        count: 170,
        colors: ['#e8ffff', '#c2f9ff', '#fffef5'],
      },
      bokehLayers: [
        {
          count: 18,
          sizeRange: [24, 50],
          alphaRange: [0.1, 0.24],
          colors: ['#b1f7ff', '#cce6ff', '#ffd6ff'],
          maxYFactor: 0.65,
          blur: 14,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 24,
          amplitude: 9,
          points: 12,
          colors: ['#c8ffff', '#f6ddff', '#ffffff'],
          thickness: 2,
          bulbSize: 4.4,
          glowRadius: 10,
          wireColor: 'rgba(180, 230, 255, 0.24)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 255, 255, 0.12)' },
          { offset: 1, color: 'rgba(8, 25, 44, 0.32)' },
        ],
      },
    }),
  },
  {
    id: 'gingerbread-glow',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.22,
      fromY: CARD_BLOCK_SIZE * -0.16,
      toX: CARD_INLINE_SIZE * 1.05,
      toY: CARD_BLOCK_SIZE * 1.25,
      stops: [
        { offset: 0, color: '#1b0d05' },
        { offset: 0.25, color: '#341409' },
        { offset: 0.5, color: '#5a210f' },
        { offset: 0.7, color: '#8a3a18' },
        { offset: 0.9, color: '#c56a2b' },
        { offset: 1, color: '#f5a44a' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(156, 86, 40, 0)' },
          { offset: 0.6, color: 'rgba(255, 192, 140, 0.36)' },
          { offset: 1, color: 'rgba(255, 234, 200, 0.55)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 190, 120, 0.3)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          amplitudeFactor: 0.18,
        },
        {
          fromYFactor: 0.23,
          colors: [
            { offset: 0, color: 'rgba(255, 120, 120, 0.22)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 60, alphaRange: [0.22, 0.36], sizeRange: [0.7, 2.2] },
      ],
      starfield: {
        colors: ['#fff3d4', '#ffe3bd'],
        count: 110,
        maxYFactor: 0.6,
      },
      bokehLayers: [
        {
          count: 16,
          sizeRange: [26, 54],
          alphaRange: [0.12, 0.24],
          colors: ['#ffdeac', '#ffc48a', '#ffe9c7'],
          maxYFactor: 0.62,
          blur: 12,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 32,
          amplitude: 11,
          points: 12,
          colors: ['#ffb347', '#ffd166', '#ff7f6a', '#fff0d5'],
          thickness: 2.2,
          bulbSize: 5.4,
          glowRadius: 12,
          wireColor: 'rgba(255, 200, 140, 0.28)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(255, 210, 160, 0.12)' },
          { offset: 1, color: 'rgba(50, 18, 6, 0.35)' },
        ],
      },
    }),
  },
  {
    id: 'midnight-chapel',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.18,
      fromY: CARD_BLOCK_SIZE * -0.1,
      toX: CARD_INLINE_SIZE * 1.15,
      toY: CARD_BLOCK_SIZE * 1.3,
      stops: [
        { offset: 0, color: '#040714' },
        { offset: 0.25, color: '#0a0e2b' },
        { offset: 0.5, color: '#101a45' },
        { offset: 0.75, color: '#192b65' },
        { offset: 1, color: '#27488f' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(36, 73, 150, 0)' },
          { offset: 0.65, color: 'rgba(140, 180, 255, 0.3)' },
          { offset: 1, color: 'rgba(220, 235, 255, 0.6)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(190, 220, 255, 0.28)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          blur: 20,
          amplitudeFactor: 0.16,
        },
        {
          fromYFactor: 0.21,
          colors: [
            { offset: 0, color: 'rgba(120, 180, 255, 0.24)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 90, sizeRange: [0.8, 2.4], alphaRange: [0.3, 0.45], blur: 0.8 },
        { count: 45, sizeRange: [0.5, 1.6], blur: 1.4 },
      ],
      starfield: {
        colors: ['#fff', '#dce8ff'],
        count: 160,
      },
      bokehLayers: [
        {
          count: 18,
          sizeRange: [22, 48],
          alphaRange: [0.1, 0.22],
          colors: ['#e3f0ff', '#c1d4ff', '#ffd4a3'],
          maxYFactor: 0.6,
          blur: 14,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 28,
          amplitude: 10,
          points: 13,
          colors: ['#ffd36f', '#fff6c7', '#b8d7ff'],
          thickness: 2,
          bulbSize: 5,
          glowRadius: 11,
          wireColor: 'rgba(200, 214, 255, 0.26)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 220, 255, 0.12)' },
          { offset: 1, color: 'rgba(8, 14, 26, 0.3)' },
        ],
      },
    }),
  },
  {
    id: 'frosty-mint',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.12,
      fromY: CARD_BLOCK_SIZE * -0.08,
      toX: CARD_INLINE_SIZE * 1.18,
      toY: CARD_BLOCK_SIZE * 1.18,
      stops: [
        { offset: 0, color: '#04140d' },
        { offset: 0.2, color: '#07261a' },
        { offset: 0.45, color: '#0a3c2a' },
        { offset: 0.7, color: '#0f5a43' },
        { offset: 0.9, color: '#198a6a' },
        { offset: 1, color: '#2dbf9a' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(32, 132, 112, 0)' },
          { offset: 0.65, color: 'rgba(115, 240, 205, 0.3)' },
          { offset: 1, color: 'rgba(210, 255, 235, 0.58)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(160, 255, 220, 0.32)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
        {
          fromYFactor: 0.24,
          colors: [
            { offset: 0, color: 'rgba(255, 245, 200, 0.22)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 75, alphaRange: [0.26, 0.44], sizeRange: [0.8, 2.3] },
        { count: 36, alphaRange: [0.18, 0.3], sizeRange: [0.5, 1.4], blur: 1.2 },
      ],
      starfield: {
        colors: ['#eafff6', '#c8fff0'],
        count: 140,
      },
      bokehLayers: [
        {
          count: 16,
          sizeRange: [24, 50],
          alphaRange: [0.1, 0.22],
          colors: ['#c0ffeb', '#e0fff6', '#ffeedd'],
          maxYFactor: 0.58,
          blur: 12,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 30,
          amplitude: 9,
          points: 12,
          colors: ['#9ffff5', '#ffb7c3', '#ffffff'],
          thickness: 1.9,
          bulbSize: 4.8,
          glowRadius: 11,
          wireColor: 'rgba(170, 240, 215, 0.24)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 255, 235, 0.12)' },
          { offset: 1, color: 'rgba(6, 32, 24, 0.32)' },
        ],
      },
    }),
  },
  {
    id: 'golden-market',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.2,
      fromY: CARD_BLOCK_SIZE * -0.12,
      toX: CARD_INLINE_SIZE * 1.2,
      toY: CARD_BLOCK_SIZE * 1.25,
      stops: [
        { offset: 0, color: '#1b0f04' },
        { offset: 0.22, color: '#341c07' },
        { offset: 0.45, color: '#5a2e0b' },
        { offset: 0.7, color: '#8d4b12' },
        { offset: 0.9, color: '#c87b1b' },
        { offset: 1, color: '#f3bb4a' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(180, 120, 40, 0)' },
          { offset: 0.65, color: 'rgba(255, 198, 120, 0.34)' },
          { offset: 1, color: 'rgba(255, 236, 180, 0.55)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 210, 120, 0.28)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          amplitudeFactor: 0.2,
        },
        {
          fromYFactor: 0.22,
          colors: [
            { offset: 0, color: 'rgba(255, 150, 120, 0.2)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 55, alphaRange: [0.2, 0.32], sizeRange: [0.8, 2.1] },
      ],
      starfield: {
        colors: ['#ffe9c2', '#fff3d8'],
        count: 120,
      },
      bokehLayers: [
        {
          count: 18,
          sizeRange: [28, 56],
          alphaRange: [0.12, 0.24],
          colors: ['#ffd27f', '#ffedc2', '#ffb480'],
          maxYFactor: 0.6,
          blur: 13,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 28,
          amplitude: 11,
          points: 13,
          colors: ['#ffcf6f', '#ffa45c', '#fff2c6'],
          thickness: 2.2,
          bulbSize: 5.2,
          glowRadius: 12,
          wireColor: 'rgba(255, 210, 140, 0.28)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(255, 220, 150, 0.12)' },
          { offset: 1, color: 'rgba(60, 25, 4, 0.32)' },
        ],
      },
    }),
  },
  {
    id: 'toy-factory',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.15,
      fromY: CARD_BLOCK_SIZE * -0.1,
      toX: CARD_INLINE_SIZE * 1.2,
      toY: CARD_BLOCK_SIZE * 1.2,
      stops: [
        { offset: 0, color: '#0b0b1c' },
        { offset: 0.25, color: '#162145' },
        { offset: 0.48, color: '#1f3b7c' },
        { offset: 0.72, color: '#285bb5' },
        { offset: 1, color: '#33a0ff' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(40, 110, 200, 0)' },
          { offset: 0.65, color: 'rgba(130, 200, 255, 0.34)' },
          { offset: 1, color: 'rgba(215, 235, 255, 0.58)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 120, 150, 0.26)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          amplitudeFactor: 0.2,
        },
        {
          fromYFactor: 0.24,
          colors: [
            { offset: 0, color: 'rgba(120, 255, 210, 0.22)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 80, alphaRange: [0.26, 0.42], sizeRange: [0.7, 2.0] },
      ],
      starfield: {
        colors: ['#fff', '#d6ecff'],
        count: 150,
      },
      bokehLayers: [
        {
          count: 22,
          sizeRange: [24, 52],
          alphaRange: [0.12, 0.26],
          colors: ['#ffd3f4', '#c3f1ff', '#ffe4b8', '#c7ffdc'],
          maxYFactor: 0.62,
          blur: 13,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 26,
          amplitude: 12,
          points: 14,
          colors: ['#ff6fb1', '#7bffda', '#ffd166', '#8bb7ff', '#ffffff'],
          thickness: 2.1,
          bulbSize: 5.4,
          glowRadius: 12,
          wireColor: 'rgba(180, 210, 255, 0.26)',
        },
        {
          y: CARD_PADDING + 52,
          amplitude: 8,
          points: 12,
          colors: ['#ff9ad5', '#9fffee', '#ffdba5'],
          thickness: 1.8,
          bulbSize: 4.4,
          glowRadius: 10,
          wireColor: 'rgba(160, 200, 255, 0.22)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 220, 255, 0.12)' },
          { offset: 1, color: 'rgba(8, 16, 36, 0.32)' },
        ],
      },
    }),
  },
  {
    id: 'polar-blizzard',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.25,
      fromY: CARD_BLOCK_SIZE * -0.15,
      toX: CARD_INLINE_SIZE * 1.25,
      toY: CARD_BLOCK_SIZE * 1.3,
      stops: [
        { offset: 0, color: '#04101c' },
        { offset: 0.2, color: '#06273a' },
        { offset: 0.5, color: '#0a4c6a' },
        { offset: 0.75, color: '#0e7396' },
        { offset: 1, color: '#15a8c9' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(45, 155, 195, 0)' },
          { offset: 0.7, color: 'rgba(150, 230, 255, 0.32)' },
          { offset: 1, color: 'rgba(225, 255, 255, 0.62)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(180, 255, 255, 0.3)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          blur: 22,
        },
        {
          fromYFactor: 0.22,
          colors: [
            { offset: 0, color: 'rgba(255, 210, 255, 0.2)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 120, alphaRange: [0.32, 0.52], sizeRange: [0.9, 2.6] },
        { count: 60, alphaRange: [0.2, 0.35], sizeRange: [0.6, 1.6], blur: 1.4 },
      ],
      starfield: {
        colors: ['#e9ffff', '#c8f5ff'],
        count: 180,
      },
      bokehLayers: [
        {
          count: 20,
          sizeRange: [26, 56],
          alphaRange: [0.1, 0.22],
          colors: ['#c8f6ff', '#e8fdff', '#b9e2ff'],
          maxYFactor: 0.58,
          blur: 14,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 30,
          amplitude: 9,
          points: 12,
          colors: ['#c9fbff', '#ffffff'],
          thickness: 1.9,
          bulbSize: 4.6,
          glowRadius: 11,
          wireColor: 'rgba(200, 235, 255, 0.22)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 240, 255, 0.12)' },
          { offset: 1, color: 'rgba(6, 28, 40, 0.3)' },
        ],
      },
    }),
  },
  {
    id: 'holly-lights',
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.22,
      fromY: CARD_BLOCK_SIZE * -0.12,
      toX: CARD_INLINE_SIZE * 1.18,
      toY: CARD_BLOCK_SIZE * 1.28,
      stops: [
        { offset: 0, color: '#021007' },
        { offset: 0.25, color: '#072217' },
        { offset: 0.5, color: '#0d3a2a' },
        { offset: 0.75, color: '#15563f' },
        { offset: 1, color: '#1f7b58' },
      ],
    },
    overlay: createOverlayConfig({
      horizon: {
        colors: [
          { offset: 0, color: 'rgba(35, 130, 90, 0)' },
          { offset: 0.65, color: 'rgba(120, 220, 170, 0.3)' },
          { offset: 1, color: 'rgba(210, 255, 230, 0.55)' },
        ],
      },
      auroraBands: [
        {
          colors: [
            { offset: 0, color: 'rgba(255, 120, 150, 0.26)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
          amplitudeFactor: 0.21,
        },
        {
          fromYFactor: 0.23,
          colors: [
            { offset: 0, color: 'rgba(255, 225, 160, 0.2)' },
            { offset: 1, color: 'rgba(0, 0, 0, 0)' },
          ],
        },
      ],
      snowLayers: [
        { count: 80, alphaRange: [0.24, 0.4], sizeRange: [0.7, 2.0] },
      ],
      starfield: {
        colors: ['#fffef4', '#e4ffd8'],
        count: 140,
      },
      bokehLayers: [
        {
          count: 18,
          sizeRange: [24, 52],
          alphaRange: [0.1, 0.24],
          colors: ['#dcffd8', '#ffefe2', '#ffa0a0', '#b8ffd6'],
          maxYFactor: 0.6,
          blur: 13,
        },
      ],
      lightStrings: [
        {
          y: CARD_PADDING + 28,
          amplitude: 11,
          points: 13,
          colors: ['#ff9090', '#ffd86f', '#9cffc3', '#ffffff'],
          thickness: 2.1,
          bulbSize: 5.2,
          glowRadius: 12,
          wireColor: 'rgba(190, 245, 210, 0.26)',
        },
      ],
      border: {
        colors: [
          { offset: 0, color: 'rgba(200, 255, 215, 0.12)' },
          { offset: 1, color: 'rgba(6, 30, 18, 0.3)' },
        ],
      },
    }),
  },
];

const TOTAL_DYNAMIC_THEMES = 50;

function hslToHex(h, s, l) {
  const ss = s / 100;
  const ll = l / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0; let g = 0; let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v) => {
    const hv = Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return hv;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function buildDynamicTheme(index, total = TOTAL_DYNAMIC_THEMES) {
  const ratio = total > 1 ? index / (total - 1) : 0;
  // Fokozatos átmenet: hűvös kékből meleg lilás-piros gamer árnyalatba
  const startHue = 200; // kékes
  const endHue = 330; // lilás-piros
  const baseHue = startHue + (endHue - startHue) * ratio;
  const accentHue = baseHue + 18;

  const dark1 = hslToHex(baseHue, 35 + ratio * 10, 9 + ratio * 3);
  const dark2 = hslToHex(baseHue, 45 + ratio * 10, 13 + ratio * 4);
  const mid = hslToHex(baseHue, 55 + ratio * 10, 18 + ratio * 5);
  const accent = hslToHex(accentHue, 65 + ratio * 10, 26 + ratio * 6);
  const bright = hslToHex((accentHue + 12) % 360, 72 + ratio * 8, 36 + ratio * 8);

  const isEpic = index === total - 1;
  const gradientStops = isEpic
    ? [
        { offset: 0, color: '#050306' },
        { offset: 0.25, color: '#230311' },
        { offset: 0.55, color: '#3a071c' },
        { offset: 0.78, color: '#5c0b24' },
        { offset: 1, color: '#8f0f2f' },
      ]
    : [
        { offset: 0, color: dark1 },
        { offset: 0.25, color: dark2 },
        { offset: 0.5, color: mid },
        { offset: 0.75, color: accent },
        { offset: 1, color: bright },
      ];

  const overlay = {
    horizon: {
      colors: [
        { offset: 0, color: 'rgba(255, 64, 64, 0)' },
        { offset: 0.5, color: 'rgba(255, 96, 96, 0.18)' },
        { offset: 1, color: 'rgba(255, 120, 120, 0.32)' },
      ],
    },
    auroraBands: [
      {
        colors: [
          { offset: 0, color: `rgba(255, 96, 128, ${isEpic ? 0.34 : 0.22})` },
          { offset: 1, color: 'rgba(0, 0, 0, 0)' },
        ],
        blur: isEpic ? 28 : 20,
      },
    ],
    snowLayers: [
      { count: 70, sizeRange: [0.9, 2.4], blur: 0.6 },
      { count: 45, sizeRange: [0.8, 1.8], alphaRange: [0.22, 0.4], blur: 1.2 },
    ],
    starfield: {
      colors: ['#ffe8e8', '#ffd2d2'],
      count: 120,
    },
    bokehLayers: [
      {
        count: 14,
        sizeRange: [20, 52],
        alphaRange: [0.08, 0.18],
        colors: ['#ff8fa3', '#ffc4d6'],
        maxYFactor: 0.55,
        blur: 12,
      },
    ],
    lightStrings: [],
    border: {
      colors: [
        { offset: 0, color: 'rgba(255, 120, 140, 0.12)' },
        { offset: 1, color: 'rgba(40, 8, 14, 0.28)' },
      ],
    },
  };

  return {
    id: `dynamic-${index + 1}`,
    gradient: {
      fromX: -CARD_INLINE_SIZE * 0.2,
      fromY: CARD_BLOCK_SIZE * -0.1,
      toX: CARD_INLINE_SIZE * 1.1,
      toY: CARD_BLOCK_SIZE * 1.1,
      stops: gradientStops,
    },
    overlay,
  };
}

const DYNAMIC_BACKGROUND_THEMES = Array.from(
  { length: TOTAL_DYNAMIC_THEMES },
  (_, idx) => buildDynamicTheme(idx),
);

// Halvány, visszafogott kezdő háttér (starter)
DYNAMIC_BACKGROUND_THEMES[0] = {
  id: 'starter-soft-blue',
  gradient: {
    fromX: -CARD_INLINE_SIZE * 0.2,
    fromY: CARD_BLOCK_SIZE * -0.1,
    toX: CARD_INLINE_SIZE * 1.1,
    toY: CARD_BLOCK_SIZE * 1.1,
    stops: [
      { offset: 0, color: '#0b1624' },
      { offset: 0.28, color: '#113051' },
      { offset: 0.55, color: '#1b4c74' },
      { offset: 0.78, color: '#25678c' },
      { offset: 1, color: '#2f87a5' },
    ],
  },
  overlay: {
    horizon: {
      colors: [
        { offset: 0, color: 'rgba(120, 190, 220, 0)' },
        { offset: 0.55, color: 'rgba(150, 220, 255, 0.22)' },
        { offset: 1, color: 'rgba(200, 245, 255, 0.38)' },
      ],
    },
    auroraBands: [
      {
        colors: [
          { offset: 0, color: 'rgba(160, 230, 255, 0.24)' },
          { offset: 1, color: 'rgba(0, 0, 0, 0)' },
        ],
        blur: 18,
      },
    ],
    snowLayers: [
      { count: 60, sizeRange: [0.8, 2.2], blur: 0.6 },
      { count: 35, sizeRange: [0.7, 1.6], alphaRange: [0.22, 0.36], blur: 1.0 },
    ],
    starfield: {
      colors: ['#e8ffff', '#cfeeff'],
      count: 120,
    },
    bokehLayers: [],
    lightStrings: [],
    border: {
      colors: [
        { offset: 0, color: 'rgba(180, 230, 255, 0.1)' },
        { offset: 1, color: 'rgba(10, 30, 40, 0.25)' },
      ],
    },
  },
};

// A megvásárolható kártyatémák a lenti kollapszus ELŐTT itt mentődnek el pillanatképként -
// a kollapszus (DYNAMIC_BACKGROUND_THEMES.length = 0 stb.) szándékosan érintetlen marad
// (lásd JELENTES.md), ez a regisztry csak megkerüli, nem törli/állítja vissza azt.
const PURCHASABLE_THEME_REGISTRY = new Map(
  [...DYNAMIC_BACKGROUND_THEMES, ...BACKGROUND_THEMES].map((theme) => [theme.id, theme]),
);

const MODERN_BACKGROUND_THEME = {
  id: 'cs2-holo',
  gradient: {
    fromX: -CARD_INLINE_SIZE * 0.15,
    fromY: CARD_BLOCK_SIZE * -0.2,
    toX: CARD_INLINE_SIZE * 1.1,
    toY: CARD_BLOCK_SIZE * 1.2,
    stops: [
      { offset: 0, color: '#0a1220' },
      { offset: 0.28, color: '#0f223a' },
      { offset: 0.55, color: '#1a3a5a' },
      { offset: 0.78, color: '#2d2d6b' },
      { offset: 1, color: '#3f1f5d' },
    ],
  },
  overlay: createOverlayConfig({
    horizon: {
      startYFactor: 0.55,
      heightFactor: 0.5,
      colors: [
        { offset: 0, color: 'rgba(0, 0, 0, 0)' },
        { offset: 0.5, color: 'rgba(100, 180, 255, 0.18)' },
        { offset: 1, color: 'rgba(140, 110, 255, 0.26)' },
      ],
    },
    auroraBands: [
      {
        fromYFactor: 0.15,
        heightFactor: 0.45,
        amplitudeFactor: 0.22,
        colors: [
          { offset: 0, color: 'rgba(100, 220, 255, 0.22)' },
          { offset: 0.6, color: 'rgba(120, 160, 255, 0.14)' },
          { offset: 1, color: 'rgba(0, 0, 0, 0)' },
        ],
        blur: 22,
        opacity: 0.9,
        controlPoints: {
          c1: { x: 0.15, y: -0.6 },
          c2: { x: 0.7, y: 0.8 },
          endOffsetFactor: 0.06,
        },
      },
      {
        fromYFactor: 0.32,
        heightFactor: 0.5,
        amplitudeFactor: 0.18,
        colors: [
          { offset: 0, color: 'rgba(170, 120, 255, 0.18)' },
          { offset: 1, color: 'rgba(0, 0, 0, 0)' },
        ],
        blur: 26,
        opacity: 0.7,
        controlPoints: {
          c1: { x: 0.25, y: -0.4 },
          c2: { x: 0.75, y: 0.9 },
          endOffsetFactor: 0.04,
        },
      },
    ],
    starfield: {
      colors: ['#d7f1ff', '#c5c8ff'],
      count: 0,
      sizeRange: [0.6, 1.6],
      alphaRange: [0.2, 0.6],
      maxYFactor: 0.7,
    },
    snowLayers: [],
    bokehLayers: [
      {
        count: 18,
        sizeRange: [22, 60],
        alphaRange: [0.06, 0.16],
        colors: ['#8fd3ff', '#b59bff', '#5ff0d1'],
        maxYFactor: 0.75,
        blur: 16,
      },
      {
        count: 10,
        sizeRange: [14, 36],
        alphaRange: [0.08, 0.18],
        colors: ['#ffffff', '#9bd7ff'],
        maxYFactor: 0.55,
        blur: 10,
      },
    ],
    lightStrings: [
      {
        y: CARD_PADDING + 26,
        amplitude: 7,
        points: 12,
        colors: ['#7fd8ff', '#b19bff', '#6cf3d2'],
        thickness: 1.6,
        bulbSize: 3.8,
        glowRadius: 9,
        wireColor: 'rgba(120, 190, 255, 0.2)',
      },
    ],
    border: {
      colors: [
        { offset: 0, color: 'rgba(140, 220, 255, 0.22)' },
        { offset: 0.5, color: 'rgba(120, 150, 255, 0.18)' },
        { offset: 1, color: 'rgba(8, 16, 32, 0.45)' },
      ],
    },
  }),
};

DYNAMIC_BACKGROUND_THEMES.length = 0;
DYNAMIC_BACKGROUND_THEMES.push(MODERN_BACKGROUND_THEME);
BACKGROUND_THEMES.length = 0;
BACKGROUND_THEMES.push(MODERN_BACKGROUND_THEME);

const DEFAULT_BACKGROUND_THEME = DYNAMIC_BACKGROUND_THEMES[0];
const FORCED_BACKGROUND_THEME_ID = (process.env.RANK_CARD_BACKGROUND_THEME ?? '').trim().toLowerCase() || null;

function getThemeById(themeId) {
  if (!themeId) {
    return null;
  }
  return DYNAMIC_BACKGROUND_THEMES.find((theme) => theme.id === themeId)
    ?? BACKGROUND_THEMES.find((theme) => theme.id === themeId)
    ?? PURCHASABLE_THEME_REGISTRY.get(themeId)
    ?? null;
}

// Vizualis definicio a megvasarolhato avatar-diszekhez (lasd services/avatarDecoShop.js az
// arazasert/katalogusert) - itt csak a megjelenites (szinek/gradiensek), az itemId-nak
// egyeznie kell a ket helyen. Harom fuggetlen "slot": keret (frame), feny (glow), korona (crown).
const AVATAR_FRAME_REGISTRY = new Map([
  { frameId: 'bronz', colors: ['#c97b3d', '#8a5223'], glossColor: 'rgba(255, 214, 170, 0.35)' },
  { frameId: 'ezust', colors: ['#e4e9f2', '#9aa5b8'], glossColor: 'rgba(255, 255, 255, 0.45)' },
  { frameId: 'arany', colors: ['#ffe27a', '#c8901c'], glossColor: 'rgba(255, 244, 200, 0.45)' },
  { frameId: 'gyemant', colors: ['#bff4ff', '#4fb8e0', '#a78bfa'], glossColor: 'rgba(220, 250, 255, 0.5)' },
  { frameId: 'neon', colors: ['#ff5fae', '#7c5cff', '#5ef0ff', '#ffd75e'], glossColor: 'rgba(255, 255, 255, 0.4)' },
].map((frame) => [frame.frameId, frame]));

const AVATAR_GLOW_REGISTRY = new Map([
  { glowId: 'kek', colorInner: 'rgba(96, 165, 250, 0.55)', colorMid: 'rgba(59, 130, 246, 0.22)' },
  { glowId: 'lila', colorInner: 'rgba(167, 139, 250, 0.55)', colorMid: 'rgba(124, 58, 237, 0.22)' },
  { glowId: 'piros', colorInner: 'rgba(248, 113, 113, 0.55)', colorMid: 'rgba(220, 38, 38, 0.22)' },
  { glowId: 'arany', colorInner: 'rgba(251, 191, 36, 0.6)', colorMid: 'rgba(217, 119, 6, 0.25)' },
].map((glow) => [glow.glowId, glow]));

const AVATAR_CROWN_REGISTRY = new Map([
  { crownId: 'korona', colorTop: '#fff3b0', colorBottom: '#d97706', gemColor: 'rgba(255,255,255,0.95)' },
].map((crown) => [crown.crownId, crown]));

function getAvatarFrameById(frameId) {
  if (!frameId) return null;
  return AVATAR_FRAME_REGISTRY.get(frameId) ?? null;
}

function getAvatarGlowById(glowId) {
  if (!glowId) return null;
  return AVATAR_GLOW_REGISTRY.get(glowId) ?? null;
}

function getAvatarCrownById(crownId) {
  if (!crownId) return null;
  return AVATAR_CROWN_REGISTRY.get(crownId) ?? null;
}

// Halo/aura az avatar mogott - a hivonak MAR a kor kozepere transzformalt (0,0) ctx-et kell
// atadnia, MIELOTT magat az avatar kepet kirajzolja (hogy a feny valoban "mogotte" legyen).
function drawAvatarGlowLayer(ctx, avatarRadius, glowId) {
  const glow = getAvatarGlowById(glowId);
  if (!glow) {
    return;
  }
  ctx.save();
  const outer = avatarRadius * 1.9;
  const gradient = ctx.createRadialGradient(0, 0, avatarRadius * 0.65, 0, 0, outer);
  gradient.addColorStop(0, glow.colorInner);
  gradient.addColorStop(0.55, glow.colorMid);
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, outer, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawAvatarFrameRing(ctx, avatarRadius, frameId) {
  const frame = getAvatarFrameById(frameId);
  if (!frame) {
    return;
  }
  const ringWidth = Math.max(2.5, avatarRadius * 0.1);
  const ringRadius = avatarRadius + ringWidth / 2 + 1;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
  ctx.shadowBlur = ringWidth * 1.4;
  ctx.lineWidth = ringWidth;
  if (frame.colors.length > 1) {
    const gradient = ctx.createLinearGradient(-ringRadius, -ringRadius, ringRadius, ringRadius);
    const step = 1 / (frame.colors.length - 1);
    frame.colors.forEach((color, index) => gradient.addColorStop(index * step, color));
    ctx.strokeStyle = gradient;
  } else {
    ctx.strokeStyle = frame.colors[0];
  }
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.lineWidth = Math.max(1, ringWidth * 0.22);
  ctx.strokeStyle = frame.glossColor ?? 'rgba(255, 255, 255, 0.35)';
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius - ringWidth * 0.32, -Math.PI * 0.82, -Math.PI * 0.18);
  ctx.stroke();
  ctx.restore();
}

const AVATAR_CROWN_WIDTH_FACTOR = 0.62;
const AVATAR_CROWN_HEIGHT_FACTOR = 0.4;

// Milyen magasra nyúlik a korona teteje az avatar közepe fölé (eltolás nélkül) - a drawAvatarCrown
// geometriájával egyezik: alap -r - 0.32h, csúcs további 0.58h.
function getAvatarCrownTopExtent(avatarRadius) {
  return avatarRadius + avatarRadius * AVATAR_CROWN_HEIGHT_FACTOR * 0.9;
}

function drawAvatarCrown(ctx, avatarRadius, crownId, { offsetY = 0 } = {}) {
  const crown = getAvatarCrownById(crownId);
  if (!crown) {
    return;
  }

  const width = avatarRadius * AVATAR_CROWN_WIDTH_FACTOR;
  const height = avatarRadius * AVATAR_CROWN_HEIGHT_FACTOR;

  ctx.save();
  ctx.translate(0, -avatarRadius - height * 0.32 + offsetY);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = height * 0.3;
  ctx.shadowOffsetY = height * 0.12;

  const gradient = ctx.createLinearGradient(0, -height * 0.55, 0, height * 0.35);
  gradient.addColorStop(0, crown.colorTop);
  gradient.addColorStop(1, crown.colorBottom);
  ctx.fillStyle = gradient;

  ctx.beginPath();
  ctx.moveTo(-width / 2, height * 0.32);
  ctx.lineTo(-width / 2, -height * 0.08);
  ctx.lineTo(-width / 4, height * 0.06);
  ctx.lineTo(-width / 6, -height * 0.58);
  ctx.lineTo(0, height * 0.06);
  ctx.lineTo(width / 6, -height * 0.58);
  ctx.lineTo(width / 4, height * 0.06);
  ctx.lineTo(width / 2, -height * 0.08);
  ctx.lineTo(width / 2, height * 0.32);
  ctx.closePath();
  ctx.fill();

  ctx.lineWidth = Math.max(1, avatarRadius * 0.02);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = crown.gemColor ?? 'rgba(255, 255, 255, 0.95)';
  const gemRadius = Math.max(1.2, avatarRadius * 0.035);
  [[-width / 6, -height * 0.32], [0, -height * 0.38], [width / 6, -height * 0.32]].forEach(([gx, gy]) => {
    ctx.beginPath();
    ctx.arc(gx, gy, gemRadius, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.restore();
}

// Keret + korona az avatar ELE kerul (a hivonak MAR a kor kozepere transzformalt (0,0) ctx-et
// kell atadnia, MIUTAN az avatar kep mar ki lett rajzolva).
function drawAvatarFrameAndCrownLayer(ctx, avatarRadius, frameId, crownId, { crownOffsetY = 0 } = {}) {
  if (frameId) {
    drawAvatarFrameRing(ctx, avatarRadius, frameId);
  }
  if (crownId) {
    drawAvatarCrown(ctx, avatarRadius, crownId, { offsetY: crownOffsetY });
  }
}

// Kényelmi wrapper olyan hivóknak (pl. toplista.js), akik nem transzformáltak mar az avatar
// közepére - abszolút (centerX, centerY) koordinátát várnak, es maguk vegzik a translate-et.
function drawAvatarDecorations(ctx, centerX, centerY, avatarRadius, decorations = {}, phase = 'front') {
  ctx.save();
  ctx.translate(centerX, centerY);
  if (phase === 'behind') {
    drawAvatarGlowLayer(ctx, avatarRadius, decorations.glowId);
  } else {
    drawAvatarFrameAndCrownLayer(ctx, avatarRadius, decorations.frameId, decorations.crownId);
  }
  ctx.restore();
}

function pickBackgroundTheme(combinedLevel = 0) {
  if (FORCED_BACKGROUND_THEME_ID) {
    const forced = getThemeById(FORCED_BACKGROUND_THEME_ID);
    if (forced) {
      return forced;
    }
  }

  if (!Number.isFinite(combinedLevel) || combinedLevel < 0) {
    return DEFAULT_BACKGROUND_THEME;
  }

  // Szintenként 1 szöveg + 1 hang (2 combined) után váltunk; 50 téma áll rendelkezésre.
  const bucket = Math.min(
    DYNAMIC_BACKGROUND_THEMES.length - 1,
    Math.floor(combinedLevel / 2),
  );
  return DYNAMIC_BACKGROUND_THEMES[bucket] ?? DEFAULT_BACKGROUND_THEME;
}

// Ha a felhasználó megvásárolt és felszerelt egy kártyatémát, azt használjuk; egyébként a
// meglévő (jelenleg mindenkinél azonos eredményt adó) pickBackgroundTheme a fallback - ez a
// függvény sosem változtatja meg azok kinézetét, akik nem vásároltak semmit.
function resolveCardTheme(equippedThemeId, fallbackLevel) {
  if (equippedThemeId) {
    const owned = getThemeById(equippedThemeId);
    if (owned) {
      return owned;
    }
  }
  return pickBackgroundTheme(fallbackLevel);
}

// Kis, csak háttér+overlay renderelésű preview a shop katalógushoz - nincs benne avatar/szöveg,
// ezért jóval olcsóbb, mint egy teljes generateRankCard/generateCreditCard hívás. A katalógus
// kicsi (pár tucat téma), ezért egy egyszerű, folyamat-élettartamú memória-cache elég.
const themePreviewCache = new Map();

async function renderThemePreviewBuffer(themeId) {
  if (themePreviewCache.has(themeId)) {
    return themePreviewCache.get(themeId);
  }

  const theme = getThemeById(themeId);
  if (!theme) {
    return null;
  }

  // Üres háttér helyett egy teljes minta-rangkártya az adott témával, hogy a vásárló lássa,
  // hogyan fog kinézni a saját /rank kártyája.
  const buffer = await generateRankCard(buildThemePreviewSample(themeId));
  themePreviewCache.set(themeId, buffer);
  return buffer;
}

function buildThemePreviewSample(themeId) {
  const level = (value, into, next) => ({ level: value, xpIntoLevel: into, xpForNextLevel: next, nextLevelTotalXP: next });
  return {
    username: 'Minta játékos',
    avatarUrl: null,
    overallRank: 7,
    profileStats: { level: 45, xpIntoLevel: 1_840, xpForNextLevel: 4_000, totalXP: 250_000 },
    textStats: { ...level(9, 96_000, 153_600), totalXP: 249_300, rank: 7 },
    voiceStats: { ...level(6, 12_300, 19_200), totalXP: 31_200, rank: 7 },
    extraStats: { totalMessages: 2_480, voiceMinutes: 36 * 60 + 20, joinDate: '2024-03-15T12:00:00.000Z' },
    equippedThemeId: themeId,
  };
}

// Kis, kulon canvasre rajzolt preview egy avatar-diszrol a shop katalogushoz - ugyanazokat a
// draw*Layer fuggvenyeket hasznalja, amivel a diszek a valodi rangkartyara is kerulnek, igy a
// preview pontosan azt mutatja, amit a felhasznalo a /rank kartyajan majd lat.
const avatarDecoPreviewCache = new Map();

function drawAvatarDecoPreviewFill(ctx, radius) {
  const gradient = ctx.createLinearGradient(-radius, -radius, radius, radius);
  gradient.addColorStop(0, '#3a4a6b');
  gradient.addColorStop(1, '#1c2438');
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  // Semleges avatar-sziluett (fej + váll), hogy a kör egyértelműen profilképnek látsszon.
  ctx.clip();
  ctx.fillStyle = 'rgba(203, 216, 240, 0.55)';
  ctx.beginPath();
  ctx.arc(0, -radius * 0.18, radius * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, radius * 0.78, radius * 0.66, radius * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function renderAvatarPreviewScene(decorations) {
  const width = 320;
  const height = 220;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0a1220');
  bg.addColorStop(1, '#151b2e');
  ctx.fillStyle = bg;
  drawRoundedRect(ctx, 0, 0, width, height, 20);
  ctx.fill();

  const centerX = width / 2;
  const centerY = height / 2 - 6;
  const avatarRadius = 58;

  drawAvatarDecorations(ctx, centerX, centerY, avatarRadius, decorations, 'behind');

  ctx.save();
  ctx.translate(centerX, centerY);
  drawAvatarDecoPreviewFill(ctx, avatarRadius);
  ctx.restore();

  drawAvatarDecorations(ctx, centerX, centerY, avatarRadius, decorations, 'front');

  return canvas;
}

async function renderAvatarDecoPreviewBuffer(slot, itemId) {
  const cacheKey = `single:${slot}:${itemId}`;
  if (avatarDecoPreviewCache.has(cacheKey)) {
    return avatarDecoPreviewCache.get(cacheKey);
  }

  const isValidItem = (slot === 'frame' && getAvatarFrameById(itemId))
    || (slot === 'glow' && getAvatarGlowById(itemId))
    || (slot === 'crown' && getAvatarCrownById(itemId));
  if (!isValidItem) {
    return null;
  }

  const decorations = {
    frameId: slot === 'frame' ? itemId : null,
    glowId: slot === 'glow' ? itemId : null,
    crownId: slot === 'crown' ? itemId : null,
  };
  const canvas = renderAvatarPreviewScene(decorations);
  const buffer = await canvas.encode('png');
  avatarDecoPreviewCache.set(cacheKey, buffer);
  return buffer;
}

// Egyszerre mindharom felszerelt diszt mutato osszevont preview a shop katalogus-nezethez.
async function renderAvatarDecoCombinedPreviewBuffer(frameId, glowId, crownId) {
  if (!frameId && !glowId && !crownId) {
    return null;
  }
  const cacheKey = `combo:${frameId ?? '-'}|${glowId ?? '-'}|${crownId ?? '-'}`;
  if (avatarDecoPreviewCache.has(cacheKey)) {
    return avatarDecoPreviewCache.get(cacheKey);
  }

  const canvas = renderAvatarPreviewScene({ frameId, glowId, crownId });
  const buffer = await canvas.encode('png');
  avatarDecoPreviewCache.set(cacheKey, buffer);
  return buffer;
}

function applyBaseGradient(ctx, gradientConfig = DEFAULT_BACKGROUND_GRADIENT) {
  const {
    fromX = DEFAULT_BACKGROUND_GRADIENT.fromX,
    fromY = DEFAULT_BACKGROUND_GRADIENT.fromY,
    toX = DEFAULT_BACKGROUND_GRADIENT.toX,
    toY = DEFAULT_BACKGROUND_GRADIENT.toY,
    stops = DEFAULT_BACKGROUND_GRADIENT.stops,
  } = gradientConfig ?? {};

  const gradient = ctx.createLinearGradient(fromX, fromY, toX, toY);
  (stops ?? DEFAULT_BACKGROUND_GRADIENT.stops).forEach((stop, index, array) => {
    if (!stop) {
      return;
    }
    const offset = typeof stop.offset === 'number'
      ? stop.offset
      : (array.length > 1 ? index / (array.length - 1) : 0);
    gradient.addColorStop(offset, stop.color ?? '#000000');
  });
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
}

function applyBackgroundTheme(ctx, theme = DEFAULT_BACKGROUND_THEME) {
  if (!ctx) {
    return;
  }
  const selectedTheme = theme ?? DEFAULT_BACKGROUND_THEME;
  applyBaseGradient(ctx, selectedTheme.gradient);
  paintBackgroundOverlays(ctx, selectedTheme.overlay);
  drawHoloGrid(ctx, selectedTheme.overlay?.grid ?? HOLO_GRID_CONFIG);
  drawScanlines(ctx, selectedTheme.overlay?.scanlines ?? SCANLINE_CONFIG);
  drawVignette(ctx);
}


function buildFont(weight, size, stack = PRIMARY_FONT_STACK) {
  const resolvedWeight = typeof weight === 'number' ? weight : (weight ?? 400);
  return `${resolvedWeight} ${size}px ${stack}`;
}

function normalizeDisplayText(text) {
  if (typeof text !== 'string') {
    return '';
  }
  try {
    return text.normalize('NFKC');
  } catch {
    return text;
  }
}

// A hu-HU alapból csak 5 jegytől tagol („1840”, de „12 040”); az 'always' egységesen tagol.
const NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { useGrouping: 'always' });
const COMPACT_NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { notation: 'compact', maximumFractionDigits: 1 });
const COMPACT_NUMBER_THRESHOLD = 1_000_000;

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return NUMBER_FORMAT.format(value);
}

// Millió felett rövidítünk („355,8 Mrd”), különben az exponenciális szintgörbénél a
// 12-15 jegyű XP-számok olvashatatlanok lennének a kártyán.
function formatXpAmount(value) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return Math.abs(value) >= COMPACT_NUMBER_THRESHOLD
    ? COMPACT_NUMBER_FORMAT.format(value)
    : NUMBER_FORMAT.format(Math.round(value));
}

function formatExtraStatsDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return '0 perc';
  }

  const totalMinutes = Math.max(0, Math.round(minutes));
  if (totalMinutes < 60) {
    return `${formatNumber(totalMinutes)} perc`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;

  if (totalHours < 24) {
    if (remainingMinutes > 0) {
      return `${formatNumber(totalHours)} óra ${formatNumber(remainingMinutes)} perc`;
    }
    return `${formatNumber(totalHours)} óra`;
  }

  const days = Math.floor(totalHours / 24);
  const remainingHours = totalHours % 24;

  if (remainingHours > 0) {
    return `${formatNumber(days)} nap ${formatNumber(remainingHours)} óra`;
  }
  return `${formatNumber(days)} nap`;
}

function formatExtraStatsJoinDate(isoString) {
  if (!isoString) {
    return 'Ismeretlen';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return 'Ismeretlen';
  }
  return date.toLocaleDateString('hu-HU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function estimateExtraStatsRowSpan(ctx, stats = {}, options = {}) {
  const layout = LAYOUT.extraStats;
  const rows = layout?.rows ?? [];
  if (!rows.length || !ctx) {
    return 0;
  }

  const chipConfig = layout.chip ?? {};
  const chipScale = Number.isFinite(options.chipScale) ? Math.max(0.72, Math.min(1.1, options.chipScale)) : 1;
  const chipBlockSize = (chipConfig.blockSize ?? EXTRA_STATS_CHIP_BLOCK_SIZE) * chipScale;
  const basePadding = (chipConfig.padding ?? EXTRA_STATS_CHIP_PADDING) * chipScale;
  const extraSpan = (chipConfig.extraSpan ?? 4) * chipScale;
  const valueGapDefault = (chipConfig.valueGap ?? 10) * chipScale;
  const chipGap = (layout.chipGap ?? EXTRA_STATS_CHIP_GAP) * chipScale;

  const baseChipSize = EXTRA_STATS_CHIP_BASE_BLOCK_SIZE || chipBlockSize;
  const chipTextScale = baseChipSize > 0 ? Math.max(0.75, chipBlockSize / baseChipSize) : 1;
  const labelFontSize = Math.max(11, EXTRA_STATS_LABEL_FONT_SIZE_BASE * chipTextScale);
  const valueFontSize = Math.max(13, EXTRA_STATS_VALUE_FONT_SIZE_BASE * chipTextScale);
  const labelFont = buildFont(600, labelFontSize);
  const valueFont = buildFont(700, valueFontSize);
  const compactJoinChip = options.compactJoinChip === true;
  const forceSingleRow = options.forceSingleRow === true;
  const joinFontScale = compactJoinChip ? 0.85 : 1;
  const joinPaddingScale = compactJoinChip ? 0.7 : 1;
  const joinValueGapScale = compactJoinChip ? 0.8 : 1;
  const joinExtraSpanScale = compactJoinChip ? 0.7 : 1;
  const singleRowScale = forceSingleRow ? 0.86 : 1;
  const effectiveChipGap = forceSingleRow ? Math.max(6, chipGap * 0.62) : chipGap;

  let totalSpan = 0;
  rows.forEach((row, index) => {
    const labelSuffix = row.labelSuffix ?? ':';
    const labelText = `${row.label ?? ''}${labelSuffix}`;

    let valueText = '-';
    switch (row.valueKey) {
      case 'totalMessages':
        valueText = formatNumber(stats.totalMessages ?? 0);
        break;
      case 'voiceSummary':
        valueText = formatExtraStatsDuration(stats.voiceMinutes ?? 0);
        break;
      case 'joinDate':
        valueText = formatExtraStatsJoinDate(stats.joinDate);
        break;
      default:
        if (row.valueKey && row.valueKey in stats) {
          valueText = String(stats[row.valueKey]);
        }
    }

    const rowPadding = row.padding ?? basePadding;
    const valueGap = row.valueGap ?? valueGapDefault;
    const rowExtraSpan = row.extraSpan ?? extraSpan;

    const isJoinRow = row.valueKey === 'joinDate' && compactJoinChip;
    const labelFontUse = isJoinRow ? buildFont(600, Math.max(10, labelFontSize * joinFontScale)) : labelFont;
    const valueFontUse = isJoinRow ? buildFont(700, Math.max(11, valueFontSize * joinFontScale)) : valueFont;

    const basePaddingResolved = isJoinRow ? rowPadding * joinPaddingScale : rowPadding;
    const baseValueGapResolved = isJoinRow ? valueGap * joinValueGapScale : valueGap;
    const baseExtraSpanResolved = isJoinRow ? rowExtraSpan * joinExtraSpanScale : rowExtraSpan;

    const appliedPadding = basePaddingResolved * singleRowScale;
    const appliedValueGap = baseValueGapResolved * singleRowScale;
    const appliedExtraSpan = baseExtraSpanResolved * singleRowScale;

    ctx.font = labelFontUse;
    const labelSpan = ctx.measureText(labelText).width;
    ctx.font = valueFontUse;
    const valueSpan = ctx.measureText(valueText).width;

    const chipSpan = appliedPadding * 2 + labelSpan + appliedValueGap + valueSpan + appliedExtraSpan;
    totalSpan += chipSpan;
    if (index) {
      totalSpan += effectiveChipGap;
    }
  });

  return totalSpan;
}

function renderExtraStats(ctx, stats = {}, options = {}) {
  const layout = LAYOUT.extraStats;
  const rows = layout?.rows ?? [];
  if (!rows.length) {
    return;
  }

  const chipConfig = layout.chip ?? {};
  const chipScale = Number.isFinite(options.chipScale) ? Math.max(0.72, Math.min(1.1, options.chipScale)) : 1;
  const chipBlockSize = (chipConfig.blockSize ?? EXTRA_STATS_CHIP_BLOCK_SIZE) * chipScale;
  const chipRadius = (chipConfig.radius ?? EXTRA_STATS_CHIP_RADIUS) * chipScale;
  const basePadding = (chipConfig.padding ?? EXTRA_STATS_CHIP_PADDING) * chipScale;
  const minSpan = (chipConfig.minSpan ?? EXTRA_STATS_CHIP_MIN_SPAN) * chipScale;
  const extraSpan = (chipConfig.extraSpan ?? 4) * chipScale;
  const valueGapDefault = (chipConfig.valueGap ?? 10) * chipScale;
  const chipGap = (layout.chipGap ?? EXTRA_STATS_CHIP_GAP) * chipScale;

  const baseChipSize = EXTRA_STATS_CHIP_BASE_BLOCK_SIZE || chipBlockSize;
  const chipTextScale = baseChipSize > 0 ? Math.max(0.75, chipBlockSize / baseChipSize) : 1;
  const labelFontSize = Math.max(11, EXTRA_STATS_LABEL_FONT_SIZE_BASE * chipTextScale);
  const valueFontSize = Math.max(13, EXTRA_STATS_VALUE_FONT_SIZE_BASE * chipTextScale);
  const labelFont = buildFont(600, labelFontSize);
  const valueFont = buildFont(700, valueFontSize);
  const compactJoinChip = options.compactJoinChip === true;
  const forceSingleRow = options.forceSingleRow === true;
  const joinFontScale = compactJoinChip ? 0.85 : 1;
  const joinPaddingScale = compactJoinChip ? 0.7 : 1;
  const joinValueGapScale = compactJoinChip ? 0.8 : 1;
  const joinExtraSpanScale = compactJoinChip ? 0.7 : 1;
  const joinMinSpanScale = compactJoinChip ? 0.75 : 1;

  const metrics = rows.map((row) => {
    const labelSuffix = row.labelSuffix ?? ':';
    const labelText = `${row.label ?? ''}${labelSuffix}`;

    let valueText = '-';
    switch (row.valueKey) {
      case 'totalMessages':
        valueText = formatNumber(stats.totalMessages ?? 0);
        break;
      case 'voiceSummary':
        valueText = formatExtraStatsDuration(stats.voiceMinutes ?? 0);
        break;
      case 'joinDate':
        valueText = formatExtraStatsJoinDate(stats.joinDate);
        break;
      default:
        if (row.valueKey && row.valueKey in stats) {
          valueText = String(stats[row.valueKey]);
        }
    }

    const rowPadding = row.padding ?? basePadding;
    const valueGap = row.valueGap ?? valueGapDefault;
    const rowExtraSpan = row.extraSpan ?? extraSpan;
    const rowMinSpan = row.minSpan ?? minSpan;

    const isJoinRow = row.valueKey === 'joinDate' && compactJoinChip;
    const labelFontUse = isJoinRow ? buildFont(600, Math.max(10, labelFontSize * joinFontScale)) : labelFont;
    const valueFontUse = isJoinRow ? buildFont(700, Math.max(11, valueFontSize * joinFontScale)) : valueFont;

    const basePaddingResolved = isJoinRow ? rowPadding * joinPaddingScale : rowPadding;
    const baseValueGapResolved = isJoinRow ? valueGap * joinValueGapScale : valueGap;
    const baseExtraSpanResolved = isJoinRow ? rowExtraSpan * joinExtraSpanScale : rowExtraSpan;
    const baseMinSpanResolved = isJoinRow ? Math.max(110, rowMinSpan * joinMinSpanScale) : rowMinSpan;

    const singleRowScale = forceSingleRow ? 0.86 : 1;
    const appliedPadding = basePaddingResolved * singleRowScale;
    const appliedValueGap = baseValueGapResolved * singleRowScale;
    const appliedExtraSpan = baseExtraSpanResolved * singleRowScale;
    const appliedMinSpan = Math.max(90, baseMinSpanResolved * singleRowScale);

    ctx.font = labelFontUse;
    const labelSpan = ctx.measureText(labelText).width;
    ctx.font = valueFontUse;
    const valueSpan = ctx.measureText(valueText).width;

    const computedSpan = appliedPadding * 2 + labelSpan + appliedValueGap + valueSpan + appliedExtraSpan;
    const chipSpan = computedSpan;
    const minChipSpan = computedSpan;

    return {
      row,
      labelText,
      valueText,
      labelSpan,
      valueSpan,
      chipSpan,
      minChipSpan,
      padding: appliedPadding,
      valueGap: appliedValueGap,
      labelFontUse,
      valueFontUse,
    };
  });

  const anchorGuardX = Number.isFinite(options.minStartX) ? options.minStartX : CARD_PADDING;
  const maxRowSpanOffsetGuard = Math.min(anchorGuardX, CARD_PADDING + 160);
  const availableSpan = CARD_INLINE_SIZE - CARD_PADDING - anchorGuardX;
  const maxRowSpan = Math.max(
    chipBlockSize,
    Math.min(CARD_INLINE_SIZE - CARD_PADDING - maxRowSpanOffsetGuard, availableSpan),
  );
  const minAnchorX = anchorGuardX;
  const effectiveChipGap = forceSingleRow ? Math.max(6, chipGap * 0.62) : chipGap;
  const chipRowSpacing = chipBlockSize + effectiveChipGap;
  const anchorOffsetX = layout.anchor?.offsetX ?? 0;
  const anchorYBase = (layout.anchor?.y ?? CARD_PADDING) + (layout.anchor?.offset ?? 0);

  // Automatikusan többsorosra törjük a chipeket, ha nem férnek ki egy sorban.
  const rowsLayout = [];
  let currentRow = { metrics: [], span: 0 };
  metrics.forEach((metric) => {
    const spanWithGap = metric.chipSpan + (currentRow.metrics.length ? effectiveChipGap : 0);
    if (currentRow.metrics.length && currentRow.span + spanWithGap > maxRowSpan) {
      rowsLayout.push(currentRow);
      currentRow = { metrics: [], span: 0 };
    }
    currentRow.metrics.push(metric);
    currentRow.span += spanWithGap;
  });
  if (currentRow.metrics.length) {
    rowsLayout.push(currentRow);
  }

  if (forceSingleRow && rowsLayout.length > 1) {
    const totalSpan = metrics.reduce(
      (sum, metric, idx) => sum + metric.chipSpan + (idx ? effectiveChipGap : 0),
      0,
    );
    const available = Math.max(chipBlockSize * rows.length, maxRowSpan);
    const squeeze = Math.max(0.7, Math.min(1, available / totalSpan));
    const squeezedMetrics = metrics.map((metric) => {
      const scaledPadding = metric.padding * squeeze;
      const scaledGap = metric.valueGap * squeeze;
      const scaledSpan = Math.max(metric.minChipSpan, metric.chipSpan * squeeze);
      return {
        ...metric,
        padding: scaledPadding,
        valueGap: scaledGap,
        chipSpan: scaledSpan,
      };
    });
    const squeezedSpan = squeezedMetrics.reduce(
      (sum, metric, idx) => sum + metric.chipSpan + (idx ? effectiveChipGap : 0),
      0,
    );
    rowsLayout.length = 0;
    rowsLayout.push({ metrics: squeezedMetrics, span: squeezedSpan });
  }

  rowsLayout.forEach((rowLayout, rowIndex) => {
    const rowSpan = rowLayout.span;
    const anchorBaseX = layout.anchor?.x
      ?? Math.max(CARD_PADDING, CARD_INLINE_SIZE - CARD_PADDING - rowSpan);
    const maxAnchorX = CARD_INLINE_SIZE - CARD_PADDING - rowSpan;
    const rowAnchorX = Math.min(
      Math.max(anchorBaseX + anchorOffsetX, minAnchorX),
      Math.max(minAnchorX, maxAnchorX),
    );
    const rowY = anchorYBase + rowIndex * chipRowSpacing;

    let cursorX = rowAnchorX;

    rowLayout.metrics.forEach((metric) => {
      const {
      row, labelText, valueText, labelSpan, chipSpan, padding, valueGap, labelFontUse, valueFontUse,
    } = metric;
    const baseX = row.x ?? cursorX;
    const baseY = row.y ?? rowY;
    const textBaseline = baseY + chipBlockSize / 2;
    const labelX = baseX + padding;

      ctx.save();
      ctx.shadowColor = 'rgba(12, 18, 36, 0.5)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      const chipGradient = ctx.createLinearGradient(baseX, baseY, baseX + chipSpan, baseY + chipBlockSize);
      chipGradient.addColorStop(0, 'rgba(80, 128, 230, 0.42)');
      chipGradient.addColorStop(1, 'rgba(148, 74, 188, 0.36)');
      ctx.fillStyle = chipGradient;
      drawRoundedRect(ctx, baseX, baseY, chipSpan, chipBlockSize, chipRadius);
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      const highlight = ctx.createLinearGradient(baseX, baseY, baseX, baseY + chipBlockSize);
      highlight.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
      highlight.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      ctx.fillStyle = highlight;
      drawRoundedRect(ctx, baseX, baseY, chipSpan, chipBlockSize, chipRadius);
      ctx.fill();

    const valueX = row.valueX ?? (labelX + labelSpan + valueGap);
    drawChipText(ctx, labelText, labelX, textBaseline, labelFontUse ?? labelFont, 'rgba(248, 251, 255, 0.95)');
    drawChipText(ctx, valueText, valueX, textBaseline, valueFontUse ?? valueFont, 'rgba(255, 255, 255, 0.99)');

      ctx.restore();

      if (row.x == null) {
        cursorX += chipSpan + effectiveChipGap;
      }
    });
  });
}

function drawRoundedRect(ctx, x, y, rectInlineSize, rectBlockSize, radius) {
  const r = Math.min(radius, rectInlineSize / 2, rectBlockSize / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + rectInlineSize - r, y);
  ctx.quadraticCurveTo(x + rectInlineSize, y, x + rectInlineSize, y + r);
  ctx.lineTo(x + rectInlineSize, y + rectBlockSize - r);
  ctx.quadraticCurveTo(x + rectInlineSize, y + rectBlockSize, x + rectInlineSize - r, y + rectBlockSize);
  ctx.lineTo(x + r, y + rectBlockSize);
  ctx.quadraticCurveTo(x, y + rectBlockSize, x, y + rectBlockSize - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, rectInlineSize, rectBlockSize, radius, fillStyle) {
  ctx.save();
  if (fillStyle != null) {
    ctx.fillStyle = fillStyle;
  }
  drawRoundedRect(ctx, x, y, rectInlineSize, rectBlockSize, radius);
  ctx.fill();
  ctx.restore();
}

function applyRoundedMask(ctx, width, blockSize, radius) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = '#fff';
  drawRoundedRect(ctx, 0, 0, width, blockSize, radius);
  ctx.fill();
  ctx.restore();
}

function paintCardStroke(ctx, width, blockSize, radius) {
  ctx.save();
  ctx.lineWidth = 2;
  const strokeRadius = Math.max(radius - 1, 0);
  const strokeGradient = ctx.createLinearGradient(0, 0, width, blockSize);
  strokeGradient.addColorStop(0, 'rgba(255, 255, 255, 0.25)');
  strokeGradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.12)');
  strokeGradient.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
  ctx.strokeStyle = strokeGradient;
  drawRoundedRect(ctx, 1, 1, width - 2, blockSize - 2, strokeRadius);
  ctx.stroke();
  ctx.restore();
}

function finalizeCardCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  applyRoundedMask(ctx, canvas.width, canvas.height, CARD_RADIUS);
  paintCardStroke(ctx, canvas.width, canvas.height, CARD_RADIUS);
}

function renderSectionDivider(ctx) {
  const dividerX = STATS_PANEL_X - 20;
  const dividerWidth = CARD_INLINE_SIZE - dividerX - CARD_PADDING - 20;
  const dividerY = (TEXT_SECTION_Y + VOICE_SECTION_Y) / 2;

  ctx.save();
  const dividerGradient = ctx.createLinearGradient(dividerX, dividerY, dividerX + dividerWidth, dividerY);
  dividerGradient.addColorStop(0, 'rgba(86, 227, 255, 0.5)');
  dividerGradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.3)');
  dividerGradient.addColorStop(1, 'rgba(255, 145, 198, 0.5)');
  ctx.strokeStyle = dividerGradient;
  ctx.lineWidth = 2;
  ctx.setLineDash([18, 14]);
  ctx.lineDashOffset = -6;
  ctx.beginPath();
  ctx.moveTo(dividerX, dividerY);
  ctx.lineTo(dividerX + dividerWidth, dividerY);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.beginPath();
  ctx.arc(dividerX, dividerY, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dividerX + dividerWidth, dividerY, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintBackgroundOverlays(ctx, config = DEFAULT_BACKGROUND_THEME.overlay) {
  if (!ctx) {
    return;
  }
  const overlayConfig = config ?? DEFAULT_BACKGROUND_THEME.overlay;
  if (overlayConfig.horizon) {
    drawHorizonGlow(ctx, overlayConfig.horizon);
  }
  if (Array.isArray(overlayConfig.auroraBands)) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    overlayConfig.auroraBands.forEach((band) => {
      drawAuroraBand(ctx, band);
    });
    ctx.restore();
  }
  if (Array.isArray(overlayConfig.bokehLayers)) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    overlayConfig.bokehLayers.forEach((layer) => drawBokehLayer(ctx, layer));
    ctx.restore();
  }
  if (overlayConfig.starfield) {
    drawStarfield(ctx, overlayConfig.starfield);
  }
  if (Array.isArray(overlayConfig.lightStrings)) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    overlayConfig.lightStrings.forEach((string) => drawLightString(ctx, string));
    ctx.restore();
  }
  if (Array.isArray(overlayConfig.snowLayers)) {
    overlayConfig.snowLayers.forEach((layer) => drawSnowLayer(ctx, layer));
  }
  if (overlayConfig.border) {
    drawFrostBorder(ctx, overlayConfig.border);
  }
}

function drawHorizonGlow(ctx, horizon) {
  const startY = CARD_BLOCK_SIZE * (horizon.startYFactor ?? 0.6);
  const height = CARD_BLOCK_SIZE * (horizon.heightFactor ?? 0.4);
  const gradient = ctx.createLinearGradient(0, startY, 0, startY + height);
  const stops = Array.isArray(horizon.colors) && horizon.colors.length > 0
    ? horizon.colors
    : DEFAULT_HORIZON_CONFIG.colors;
  stops.forEach((stop, index) => {
    const offset = typeof stop.offset === 'number'
      ? stop.offset
      : (stops.length > 1 ? index / (stops.length - 1) : 0);
    gradient.addColorStop(offset, stop.color ?? 'rgba(255, 255, 255, 0.4)');
  });
  ctx.save();
  ctx.fillStyle = gradient;
  ctx.fillRect(0, startY, CARD_INLINE_SIZE, height + CARD_PADDING);
  ctx.restore();
}

function drawAuroraBand(ctx, band) {
  const startY = CARD_BLOCK_SIZE * (band.fromYFactor ?? 0.2);
  const height = band.height ?? CARD_BLOCK_SIZE * (band.heightFactor ?? 0.2);
  const amplitude = CARD_BLOCK_SIZE * (band.amplitudeFactor ?? 0.25);
  const blur = band.blur ?? 18;
  const opacity = band.opacity ?? 1;
  const startX = band.startX ?? -40;
  const endX = band.endX ?? CARD_INLINE_SIZE + 40;
  const control = band.controlPoints ?? {};
  const c1 = control.c1 ?? { x: 0.2, y: -1 };
  const c2 = control.c2 ?? { x: 0.65, y: 0.75 };
  const endOffsetFactor = control.endOffsetFactor ?? 0.04;
  const tempCanvas = createCanvas(CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  const tempCtx = tempCanvas.getContext('2d');

  tempCtx.beginPath();
  tempCtx.moveTo(startX, startY + 40);
  tempCtx.bezierCurveTo(
    CARD_INLINE_SIZE * c1.x,
    startY + amplitude * c1.y,
    CARD_INLINE_SIZE * c2.x,
    startY + amplitude * c2.y,
    endX,
    startY + CARD_BLOCK_SIZE * endOffsetFactor,
  );
  tempCtx.lineTo(endX, startY + height);
  tempCtx.lineTo(startX, startY + height + 40);
  tempCtx.closePath();

  const gradient = tempCtx.createLinearGradient(0, startY, 0, startY + height);
  const colors = Array.isArray(band.colors) && band.colors.length > 0
    ? band.colors
    : [{ offset: 0, color: 'rgba(255, 255, 255, 0.25)' }, { offset: 1, color: 'rgba(0, 0, 0, 0)' }];
  colors.forEach((stop, index) => {
    if (!stop) {
      return;
    }
    if (typeof stop === 'string') {
      const offsetFallback = colors.length > 1 ? index / (colors.length - 1) : 0;
      gradient.addColorStop(offsetFallback, stop);
      return;
    }
    const offset = typeof stop.offset === 'number'
      ? stop.offset
      : (colors.length > 1 ? index / (colors.length - 1) : 0);
    gradient.addColorStop(offset, stop.color ?? 'rgba(255, 255, 255, 0)');
  });
  tempCtx.fillStyle = gradient;
  if (blur > 0) {
    tempCtx.filter = `blur(${blur}px)`;
  }
  tempCtx.globalAlpha = band.intensity ?? 1;
  tempCtx.fill();

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.drawImage(tempCanvas, 0, 0);
  ctx.restore();
}

function drawStarfield(ctx, config) {
  const count = config.count ?? DEFAULT_STARFIELD_CONFIG.count;
  const maxYFactor = config.maxYFactor ?? DEFAULT_STARFIELD_CONFIG.maxYFactor;
  const sizeRange = config.sizeRange ?? DEFAULT_STARFIELD_CONFIG.sizeRange;
  const alphaRange = config.alphaRange ?? DEFAULT_STARFIELD_CONFIG.alphaRange;
  const colors = Array.isArray(config.colors) && config.colors.length > 0
    ? config.colors
    : DEFAULT_STARFIELD_CONFIG.colors;

  const minSize = sizeRange[0] ?? 0.4;
  const maxSize = sizeRange[1] ?? 1.8;
  const minAlpha = alphaRange[0] ?? 0.3;
  const maxAlpha = alphaRange[1] ?? 0.8;
  const maxY = CARD_BLOCK_SIZE * maxYFactor;

  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const size = minSize + Math.random() * (maxSize - minSize);
    const x = Math.random() * CARD_INLINE_SIZE;
    const y = Math.random() * maxY;
    const alpha = minAlpha + Math.random() * (maxAlpha - minAlpha);
    const color = colors[Math.floor(Math.random() * colors.length)];
    ctx.fillStyle = typeof color === 'string' ? withAlpha(color, alpha) : withAlpha(color.color ?? '#ffffff', alpha);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBokehLayer(ctx, layer) {
  const count = layer.count ?? 24;
  const colors = Array.isArray(layer.colors) && layer.colors.length > 0
    ? layer.colors
    : ['#ffffff'];
  const sizeRange = layer.sizeRange ?? [20, 48];
  const alphaRange = layer.alphaRange ?? [0.12, 0.28];
  const blur = layer.blur ?? 12;
  const maxY = CARD_BLOCK_SIZE * (layer.maxYFactor ?? 0.8);

  ctx.save();
  if (blur > 0) {
    ctx.filter = `blur(${blur}px)`;
  }

  for (let i = 0; i < count; i += 1) {
    const size = sizeRange[0] + Math.random() * ((sizeRange[1] ?? sizeRange[0]) - sizeRange[0]);
    const x = Math.random() * CARD_INLINE_SIZE;
    const y = Math.random() * maxY;
    const alpha = (alphaRange[0] ?? 0.1) + Math.random() * (((alphaRange[1] ?? 0.3) - (alphaRange[0] ?? 0.1)) || 0);
    const color = colors[Math.floor(Math.random() * colors.length)] ?? '#ffffff';
    ctx.fillStyle = withAlpha(color, alpha);
    ctx.beginPath();
    ctx.arc(x, y, size / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawLightString(ctx, string) {
  const fromX = string.fromX ?? CARD_PADDING;
  const toX = string.toX ?? CARD_INLINE_SIZE - CARD_PADDING;
  const baseY = string.y ?? CARD_PADDING + 26;
  const amplitude = string.amplitude ?? 14;
  const points = Math.max(2, Math.round(string.points ?? 14));
  const colors = Array.isArray(string.colors) && string.colors.length > 0
    ? string.colors
    : ['#ffd966', '#ff8fb1', '#9cf6ff', '#9cffac'];
  const thickness = string.thickness ?? 2.2;
  const bulbSize = string.bulbSize ?? 5;
  const glowRadius = string.glowRadius ?? bulbSize * 2.6;
  const wireColor = string.wireColor ?? 'rgba(255, 255, 255, 0.16)';

  const span = toX - fromX;
  const nodes = [];
  for (let i = 0; i < points; i += 1) {
    const t = points > 1 ? i / (points - 1) : 0;
    const x = fromX + span * t;
    const wave = Math.sin(t * Math.PI * 2) * amplitude;
    const y = baseY + wave;
    nodes.push({ x, y });
  }

  ctx.save();
  ctx.lineWidth = thickness;
  ctx.strokeStyle = wireColor;
  ctx.beginPath();
  nodes.forEach((node, index) => {
    if (index === 0) {
      ctx.moveTo(node.x, node.y);
    } else {
      ctx.lineTo(node.x, node.y);
    }
  });
  ctx.stroke();

  nodes.forEach((node, index) => {
    const color = colors[index % colors.length] ?? '#ffd966';
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = withAlpha(color, 0.8);
    ctx.filter = `blur(${glowRadius}px)`;
    ctx.beginPath();
    ctx.arc(node.x, node.y, bulbSize, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(node.x, node.y, bulbSize * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(node.x - bulbSize * 0.1, node.y - bulbSize * 0.25, bulbSize * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  ctx.restore();
}

function drawSnowLayer(ctx, layer) {
  const count = layer.count ?? 50;
  const sizeRange = layer.sizeRange ?? [0.8, 2.4];
  const minSize = sizeRange[0] ?? 0.8;
  const maxSize = sizeRange[1] ?? 2.4;
  const yStart = CARD_BLOCK_SIZE * (layer.yStartFactor ?? 0.45);
  const yRange = CARD_BLOCK_SIZE * (layer.yRangeFactor ?? 0.55);
  const stretch = layer.stretch ?? 1.2;
  const alphaRange = layer.alphaRange ?? [layer.alpha ?? 0.3, (layer.alpha ?? 0.3) + 0.1];
  const minAlpha = alphaRange[0] ?? 0.3;
  const maxAlpha = alphaRange[1] ?? minAlpha;
  const blur = layer.blur ?? 0;

  for (let i = 0; i < count; i += 1) {
    const width = minSize + Math.random() * (maxSize - minSize);
    const height = width * (layer.heightScale ?? 1.2);
    const x = Math.random() * CARD_INLINE_SIZE;
    const y = yStart + Math.random() * yRange;
    const alpha = minAlpha + Math.random() * (maxAlpha - minAlpha);
    ctx.save();
    if (blur > 0) {
      ctx.filter = `blur(${blur}px)`;
    }
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, width, height * stretch, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawFrostBorder(ctx, border) {
  const width = border.width ?? DEFAULT_BORDER_CONFIG.width ?? 2;
  const colors = Array.isArray(border.colors) && border.colors.length > 0
    ? border.colors
    : DEFAULT_BORDER_CONFIG.colors;
  ctx.save();
  const gradient = ctx.createLinearGradient(0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  colors.forEach((stop, index) => {
    const offset = typeof stop.offset === 'number'
      ? stop.offset
      : (colors.length > 1 ? index / (colors.length - 1) : 0);
    gradient.addColorStop(offset, stop.color ?? 'rgba(255, 255, 255, 0.08)');
  });
  ctx.strokeStyle = gradient;
  ctx.lineWidth = width;
  drawRoundedRect(ctx, width / 2, width / 2, CARD_INLINE_SIZE - width, CARD_BLOCK_SIZE - width, CARD_RADIUS - 1);
  ctx.stroke();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const holoGradient = ctx.createLinearGradient(0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  holoGradient.addColorStop(0, 'rgba(120, 210, 255, 0.35)');
  holoGradient.addColorStop(0.45, 'rgba(140, 160, 255, 0.25)');
  holoGradient.addColorStop(1, 'rgba(255, 140, 210, 0.28)');
  ctx.strokeStyle = holoGradient;
  ctx.lineWidth = width + 0.6;
  ctx.shadowColor = 'rgba(120, 210, 255, 0.25)';
  ctx.shadowBlur = 8;
  drawRoundedRect(ctx, width / 2, width / 2, CARD_INLINE_SIZE - width, CARD_BLOCK_SIZE - width, CARD_RADIUS - 1);
  ctx.stroke();

  ctx.restore();
  ctx.restore();
}


function formatTotalXpLabel(total, nextTotal) {
  const currentDisplay = formatXpAmount(Number(total ?? 0));
  const nextValue = Number(nextTotal ?? 0);
  if (!Number.isFinite(nextValue) || nextValue <= 0) {
    return `${currentDisplay}`;
  }
  return `${currentDisplay} / ${formatXpAmount(nextValue)}`;
}


function drawProgressBar(ctx, x, y, barLength, barBlockSize, progress, colors) {
  const clamped = Math.max(0, Math.min(progress, 1));
  const radius = barBlockSize / 2;
  const resolvedColors = Array.isArray(colors) && colors.length ? colors : ['#3fd2ff', '#1380ff'];

  ctx.save();
  const trackGradient = ctx.createLinearGradient(x, y, x, y + barBlockSize);
  trackGradient.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
  trackGradient.addColorStop(0.5, 'rgba(30, 48, 82, 0.35)');
  trackGradient.addColorStop(1, 'rgba(6, 10, 26, 0.5)');
  drawRoundedRect(ctx, x, y, barLength, barBlockSize, radius);
  ctx.fillStyle = trackGradient;
  ctx.fill();

  ctx.save();
  drawRoundedRect(ctx, x, y, barLength, barBlockSize, radius);
  ctx.clip();
  const innerHighlight = ctx.createLinearGradient(x, y, x, y + barBlockSize);
  innerHighlight.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  innerHighlight.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
  innerHighlight.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = innerHighlight;
  ctx.fillRect(x, y, barLength, barBlockSize * 0.55);
  ctx.restore();

  const trackStroke = ctx.createLinearGradient(x, y, x + barLength, y);
  trackStroke.addColorStop(0, 'rgba(140, 210, 255, 0.35)');
  trackStroke.addColorStop(0.5, 'rgba(120, 150, 255, 0.2)');
  trackStroke.addColorStop(1, 'rgba(20, 28, 48, 0.6)');
  ctx.strokeStyle = trackStroke;
  ctx.lineWidth = 1.4;
  drawRoundedRect(ctx, x + 0.7, y + 0.7, barLength - 1.4, barBlockSize - 1.4, radius - 0.7);
  ctx.stroke();
  ctx.restore();

  if (clamped <= 0) {
    return;
  }

  const filledLength = Math.max(barBlockSize * 0.5, barLength * clamped);
  const startColor = resolvedColors[0] ?? '#6fe3ff';
  const endColor = resolvedColors[1] ?? startColor;
  const midColor = mixColors(startColor, endColor, 0.5, 0.55);
  const fillGradient = ctx.createLinearGradient(x, y, x + barLength, y);
  fillGradient.addColorStop(0, startColor);
  fillGradient.addColorStop(0.55, midColor);
  fillGradient.addColorStop(1, endColor);

  ctx.save();
  ctx.shadowColor = withAlpha(lightenColor(endColor, 0.4, 0.9), 0.85);
  ctx.shadowBlur = barBlockSize * (1.4 + clamped * 0.8);
  drawRoundedRect(ctx, x, y, filledLength, barBlockSize, radius);
  ctx.fillStyle = fillGradient;
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, x, y, filledLength, barBlockSize, radius);
  ctx.clip();
  const glassSheen = ctx.createLinearGradient(x, y, x, y + barBlockSize);
  glassSheen.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  glassSheen.addColorStop(0.4, 'rgba(255, 255, 255, 0.18)');
  glassSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glassSheen;
  ctx.fillRect(x, y, filledLength, barBlockSize);
  ctx.restore();

  const tipCenterX = x + filledLength - radius * 0.3;
  const orbRadius = Math.max(6, barBlockSize * 0.55);
  const tipGlow = ctx.createRadialGradient(
    tipCenterX,
    y + barBlockSize / 2,
    orbRadius * 0.15,
    tipCenterX,
    y + barBlockSize / 2,
    orbRadius * 1.2,
  );
  tipGlow.addColorStop(0, lightenColor(endColor, 0.55, 0.95));
  tipGlow.addColorStop(0.45, withAlpha(endColor, 0.5));
  tipGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = tipGlow;
  ctx.beginPath();
  ctx.arc(tipCenterX, y + barBlockSize / 2, orbRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

}



function renderSection(ctx, section, layout) {
  const {
    title,
    level,
    xpLabel,
    progress,
    colors,
    icon,
  } = section;

  if (!layout) {
    throw new Error('Hiányzó szekció layout konfiguráció.');
  }

  const colorConfigRaw = colors ?? {};
  const barColors = Array.isArray(colorConfigRaw)
    ? colorConfigRaw
    : colorConfigRaw.bar ?? ['#3fd2ff', '#1380ff'];
  const iconColorConfig = Array.isArray(colorConfigRaw)
    ? {
      glow: barColors[1] ?? '#1380ff',
      topColor: 'rgba(24, 34, 66, 0.95)',
      bottomColor: 'rgba(10, 16, 36, 0.95)',
      ring: barColors[0] ?? '#3fd2ff',
      highlight: 'rgba(255, 255, 255, 0.26)',
    }
    : {
      glow: colorConfigRaw.icon?.glow ?? barColors[1] ?? '#1380ff',
      topColor: colorConfigRaw.icon?.topColor ?? 'rgba(24, 34, 66, 0.95)',
      bottomColor: colorConfigRaw.icon?.bottomColor ?? 'rgba(10, 16, 36, 0.95)',
      ring: colorConfigRaw.icon?.ring ?? barColors[0] ?? '#3fd2ff',
      highlight: colorConfigRaw.icon?.highlight ?? 'rgba(255, 255, 255, 0.26)',
      label: colorConfigRaw.icon?.label,
    };

  if (icon && layout.icon) {
    const centerX = layout.icon.x;
    const centerY = layout.icon.y;
    const iconSize = section.iconSize ?? ICON_SIZE;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      icon,
      centerX - iconSize / 2,
      centerY - iconSize / 2,
      iconSize,
      iconSize,
    );
    ctx.restore();
  }

  const labelConfig = layout.title ?? {};
  const iconSize = section.iconSize ?? ICON_SIZE;
  const labelX = labelConfig.x ?? (layout.icon ? layout.icon.x + iconSize * 0.7 : 0);
  const labelY = labelConfig.y ?? (layout.icon ? layout.icon.y : 0);
  const labelFontSize = labelConfig.fontSize ?? 20;

  ctx.fillStyle = labelConfig.color ?? 'rgba(240, 247, 255, 0.76)';
  ctx.font = buildFont(600, labelFontSize);
  ctx.textBaseline = labelConfig.baseline ?? 'middle';
  ctx.textAlign = labelConfig.align ?? 'left';
  const titleWidth = title ? ctx.measureText(title).width : 0;
  if (title) {
    ctx.fillText(title, labelX, labelY);
  }

  const levelConfig = layout.level ?? {};
  const levelGap = layout.levelGap ?? 14;
  const levelText = `SZINT ${level}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.font = buildFont(700, LEVEL_FONT_SIZE);
  const levelWidth = ctx.measureText(levelText).width;
  const levelX = levelConfig.x ?? (labelX + titleWidth + levelGap);
  const levelY = levelConfig.y ?? labelY;
  ctx.textBaseline = levelConfig.baseline ?? (labelConfig.baseline ?? 'middle');
  ctx.textAlign = levelConfig.align ?? 'left';
  drawGlowText(ctx, levelText, levelX, levelY, {
    fillStyle: 'rgba(255, 255, 255, 0.94)',
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 0.9,
    shadowOffsetY: 1.8,
    glowColor: withAlpha(barColors[0] ?? '#ffffff', 0.45),
    glowBlur: 1.8,
    glowAlpha: 0.9,
  });

  // A két sor sávja ugyanabban az oszlopban kezdődik (a szélesebb szintfelirat után) és ugyanott
  // ér véget; az XP felirat a sáv fölé, jobbra kerül, így a sáv hossza nem függ a számoktól.
  const barConfig = layout.bar ?? {};
  const barPadding = barConfig.padding ?? 28;
  const levelColumnWidth = Math.max(levelWidth, section.levelColumnWidth ?? 0);
  const barX = Math.max(barConfig.x ?? 0, levelX + levelColumnWidth + barPadding);
  const barY = barConfig.y ?? (labelY - PROGRESS_BLOCK_SIZE / 2);
  const barRight = CARD_INLINE_SIZE - CARD_PADDING - 12;
  const barLength = Math.max(0, barRight - barX);

  drawProgressBar(
    ctx,
    barX,
    barY,
    barLength,
    PROGRESS_BLOCK_SIZE,
    progress,
    barColors,
  );

  const xpText = `${xpLabel} XP`;
  const xpX = barRight - 6;
  const xpY = barY - XP_LABEL_VERTICAL_OFFSET;
  ctx.save();
  const xpLabelColor = iconColorConfig.label ?? withAlpha(barColors[0] ?? '#ffffff', 0.85);
  ctx.fillStyle = xpLabelColor;
  ctx.font = buildFont(600, XP_LABEL_FONT_SIZE, LIGHT_FONT_STACK);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, xpText, xpX, xpY, {
    fillStyle: xpLabelColor,
    shadowColor: 'rgba(5, 10, 26, 0.5)',
    shadowOffsetX: 0.7,
    shadowOffsetY: 1.4,
    glowColor: withAlpha(barColors[0] ?? xpLabelColor, 0.35),
    glowBlur: 1.2,
    glowAlpha: 0.85,
  });
  ctx.restore();
}

function drawSparkle(ctx, x, y, size = 6, color = 'rgba(255, 255, 255, 0.8)') {
  if (!ctx) {
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size * 0.12);
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 1.2;
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.lineTo(x + size, y);
  ctx.moveTo(x, y - size);
  ctx.lineTo(x, y + size);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, size * 0.35, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawHoloGrid(ctx, config = HOLO_GRID_CONFIG) {
  if (!ctx) {
    return;
  }
  const columns = config.columns ?? 12;
  const rows = config.rows ?? 8;
  const topY = CARD_BLOCK_SIZE * (config.topYFactor ?? 0.14);
  const bottomY = CARD_BLOCK_SIZE * (config.bottomYFactor ?? 1.05);
  const vanishX = CARD_INLINE_SIZE * (config.vanishingXFactor ?? 0.68);
  const baseAlpha = config.baseAlpha ?? 0.22;
  const color = config.color ?? 'rgba(120, 210, 255, 0.35)';
  const accent = config.accent ?? 'rgba(175, 140, 255, 0.25)';

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.lineWidth = config.lineWidth ?? 1;

  for (let i = 0; i <= columns; i += 1) {
    const t = columns ? i / columns : 0;
    const bottomX = t * CARD_INLINE_SIZE;
    const topX = bottomX * 0.25 + vanishX * 0.75;
    ctx.globalAlpha = baseAlpha * (0.6 + t * 0.8);
    ctx.strokeStyle = i % 2 === 0 ? color : accent;
    ctx.beginPath();
    ctx.moveTo(bottomX, bottomY);
    ctx.lineTo(topX, topY);
    ctx.stroke();
  }

  for (let j = 0; j <= rows; j += 1) {
    const t = rows ? j / rows : 0;
    const eased = Math.pow(t, 1.35);
    const y = topY + (bottomY - topY) * eased;
    ctx.globalAlpha = baseAlpha * (0.4 + (1 - t) * 0.8);
    ctx.strokeStyle = j % 2 === 0 ? color : accent;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CARD_INLINE_SIZE, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawScanlines(ctx, config = SCANLINE_CONFIG) {
  if (!ctx) {
    return;
  }
  const spacing = config.spacing ?? 6;
  const alpha = config.alpha ?? 0.05;
  const color = config.color ?? 'rgba(255, 255, 255, 0.2)';
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  for (let y = 0; y < CARD_BLOCK_SIZE; y += spacing) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CARD_INLINE_SIZE, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVignette(ctx) {
  if (!ctx) {
    return;
  }
  const gradient = ctx.createRadialGradient(
    CARD_INLINE_SIZE / 2,
    CARD_BLOCK_SIZE / 2,
    CARD_BLOCK_SIZE * 0.2,
    CARD_INLINE_SIZE / 2,
    CARD_BLOCK_SIZE / 2,
    CARD_BLOCK_SIZE * 0.9,
  );
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(0.65, 'rgba(6, 10, 20, 0.18)');
  gradient.addColorStop(1, 'rgba(6, 8, 18, 0.45)');
  ctx.save();
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  ctx.restore();
}

function applyNoiseOverlay(ctx) {
  if (!cachedNoiseCanvas) {
    const noiseCanvas = createCanvas(CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
    const noiseCtx = noiseCanvas.getContext('2d');
    const noiseImage = noiseCtx.createImageData(CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
    const { data } = noiseImage;

    for (let i = 0; i < data.length; i += 4) {
      const value = 200 + Math.random() * 55;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 20 + Math.random() * 24;
    }

    noiseCtx.putImageData(noiseImage, 0, 0);
    cachedNoiseCanvas = noiseCanvas;
  }

  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.14;
  ctx.drawImage(cachedNoiseCanvas, 0, 0);
  ctx.restore();
}

async function generateRankCard({
  username,
  avatarUrl,
  guildIconUrl: _guildIconUrl,
  overallRank,
  profileStats,
  textStats,
  voiceStats,
  extraStats = {},
  equippedThemeId = null,
  equippedAvatarFrameId = null,
  equippedAvatarGlowId = null,
  equippedAvatarCrownId = null,
}) {
  ensureFontsRegistered();
  const publicLevel = profileStats?.level ?? ((textStats?.level ?? 0) + (voiceStats?.level ?? 0));

  const canvas = createCanvas(CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE, CARD_RADIUS);
  ctx.clip();

  const selectedTheme = resolveCardTheme(equippedThemeId, publicLevel);
  applyBackgroundTheme(ctx, selectedTheme);
  applyNoiseOverlay(ctx);
  ctx.restore();

  const [textIcon, voiceIcon, avatarImage] = await Promise.all([
    loadStaticImage(ICON_PATHS.text),
    loadStaticImage(ICON_PATHS.voice),
    fetchImage(avatarUrl),
  ]);

  // Az avatar mögötti fények a név ELŐTT kerülnek a vászonra: utólag rárajzolva
  // áttetsző fátyolként halványították a nevet és a rangjelvényt.
  const { centerX: avatarCenterX, centerY: avatarCenterY } = LAYOUT.avatar;
  const avatarRadius = RANK_CARD_AVATAR_VISUAL_SIZE / 2;
  ctx.save();
  ctx.translate(avatarCenterX, avatarCenterY);

  ctx.save();
  const spotlight = ctx.createRadialGradient(0, 0, avatarRadius * 0.4, 0, 0, avatarRadius * 2.4);
  spotlight.addColorStop(0, 'rgba(120, 210, 255, 0.28)');
  spotlight.addColorStop(0.5, 'rgba(120, 150, 255, 0.18)');
  spotlight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spotlight;
  ctx.beginPath();
  ctx.arc(0, 0, avatarRadius * 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  const splashGradient = ctx.createRadialGradient(
    -avatarRadius * 0.15,
    avatarRadius * 0.15,
    avatarRadius * 0.2,
    -avatarRadius * 0.15,
    avatarRadius * 0.15,
    avatarRadius * 1.4,
  );
  splashGradient.addColorStop(0, 'rgba(140, 220, 255, 0.12)');
  splashGradient.addColorStop(0.6, 'rgba(130, 140, 255, 0.08)');
  splashGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = splashGradient;
  ctx.beginPath();
  ctx.ellipse(0, 0, avatarRadius * 1.5, avatarRadius * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  drawAvatarGlowLayer(ctx, avatarRadius, equippedAvatarGlowId);
  ctx.restore();

  const nameLayout = LAYOUT.username;
  const rawRank = Number.isFinite(overallRank) ? overallRank : textStats?.rank;
  const rankValue = Number.isFinite(rawRank) ? Math.max(1, Math.floor(rawRank)) : null;
  let rankLayout = null;
  let drawnNameTop = nameLayout?.y ?? 0;
  let nameBounds = null;
  if (nameLayout) {
    ctx.save();
    const baseFontFamily = HEADING_FONT_STACK;
    const weight = 800;
    // Helyezésnél nincs ezres tagolás: a „#1 240” úgy olvasható, mintha „#1” és „240” lenne.
    const rankText = rankValue ? `#${rankValue}` : null;
    const rankGap = 10;
    const rankFontSize = 22;
    let rankTextWidth = 0;
    if (rankText) {
      ctx.font = buildFont(weight, rankFontSize, baseFontFamily);
      rankTextWidth = ctx.measureText(rankText).width;
    }
    const appendEllipsis = (text) => `${text.trimEnd()}…`;
    // A név az eredeti kis- és nagybetűivel jelenik meg (mint a toplistán): a csupa nagybetű
    // ~20%-kal szélesebb, és torzítja az olyan neveket, mint a „lilszab”.
    let displayText = normalizeDisplayText(username ?? '');
    const charCount = Array.from(displayText).length;
    const nameAlign = nameLayout.align ?? 'left';
    const resolvedBaseline = 'middle';
    const safeNameX = Number.isFinite(nameLayout.x) ? nameLayout.x : CARD_PADDING;
    const isLongName = charCount > MAX_USERNAME_CHARACTERS;
    const isExtraLongName = charCount > EXTRA_LONG_USERNAME_THRESHOLD;
    const longNamePenalty = isLongName ? 3 : 0;
    const extraLongPenalty = isExtraLongName ? 2 : 0;
    const baseMaxWidth = 380;
    const maxWidthReduction = isExtraLongName
      ? Math.min(LONG_USERNAME_MAX_WIDTH_REDUCTION, (charCount - EXTRA_LONG_USERNAME_THRESHOLD) * 6)
      : 0;
    const maxNameWidthLimit = isExtraLongName ? 260 : (isLongName ? 320 : 360);
    const baseWidthLimit = Math.min(baseMaxWidth - maxWidthReduction, maxNameWidthLimit);
    const safeLeftMargin = CARD_PADDING + USERNAME_SAFE_MARGIN;
    const safeCenterWidth = nameAlign === 'center'
      ? Math.max(USERNAME_MIN_SAFE_WIDTH, (Math.max(70, safeNameX - safeLeftMargin)) * 2)
      : Number.POSITIVE_INFINITY;
    let maxWidth = Math.min(baseWidthLimit, safeCenterWidth);
    let nameRightLimit = CARD_INLINE_SIZE - CARD_PADDING;
    const extraStatsSpan = estimateExtraStatsRowSpan(ctx, extraStats, {
      chipScale: 1,
      compactJoinChip: false,
      forceSingleRow: false,
    });
    if (Number.isFinite(extraStatsSpan) && extraStatsSpan > 0) {
      const nameChipGap = 16;
      const chipStartX = Math.max(CARD_PADDING, CARD_INLINE_SIZE - CARD_PADDING - extraStatsSpan);
      const chipRightLimit = chipStartX - nameChipGap;
      if (Number.isFinite(chipRightLimit)) {
        nameRightLimit = Math.min(nameRightLimit, chipRightLimit);
      }
      let maxWidthByChips = Number.POSITIVE_INFINITY;
      if (nameAlign === 'center') {
        maxWidthByChips = (nameRightLimit - safeNameX) * 2;
      } else if (nameAlign === 'left') {
        maxWidthByChips = nameRightLimit - safeNameX;
      }
      if (Number.isFinite(maxWidthByChips)) {
        maxWidth = Math.min(maxWidth, Math.max(0, maxWidthByChips));
      }
    }
    const minFontSizeBase = 15;
    const minFontSize = Math.max(
      USERNAME_MIN_SIZE_CLAMP,
      minFontSizeBase - longNamePenalty - extraLongPenalty,
    );
    let fontSize = Math.max(minFontSize, USERNAME_BASE_FONT_SIZE - longNamePenalty - extraLongPenalty);

    if (charCount > MAX_USERNAME_CHARACTERS) {
      fontSize = Math.max(minFontSize, fontSize - 1);
    }

    if (isExtraLongName) {
      const overflow = charCount - EXTRA_LONG_USERNAME_THRESHOLD;
      const additionalShrink = Math.ceil(overflow / 2);
      fontSize = Math.max(minFontSize, fontSize - additionalShrink);
    }

    const measureTextWidth = (text, size) => {
      ctx.font = `${weight} ${size}px ${baseFontFamily}`;
      return ctx.measureText(text).width;
    };

    const fitNameToWidth = (text, size, maxAllowedWidth) => {
      let fittedText = text;
      let fittedSize = size;
      let width = measureTextWidth(fittedText, fittedSize);

      while (fittedSize > minFontSize && width > maxAllowedWidth) {
        fittedSize -= 1;
        width = measureTextWidth(fittedText, fittedSize);
      }

      if (fittedSize < minFontSize) {
        fittedSize = minFontSize;
      }

      if (width > maxAllowedWidth) {
        const scaledSize = Math.max(
          minFontSize,
          Math.floor(fittedSize * (maxAllowedWidth / width)),
        );
        if (scaledSize < fittedSize) {
          fittedSize = scaledSize;
          width = measureTextWidth(fittedText, fittedSize);
        }
      }

      if (width > maxAllowedWidth) {
        const coreChars = Array.from(fittedText);
        while (coreChars.length > 1 && measureTextWidth(appendEllipsis(coreChars.join('')), fittedSize) > maxAllowedWidth) {
          coreChars.pop();
        }
        fittedText = appendEllipsis(coreChars.join(''));
        width = measureTextWidth(fittedText, fittedSize);
      }

      return { text: fittedText, fontSize: fittedSize, width };
    };

    let fitResult = fitNameToWidth(displayText, fontSize, maxWidth);
    displayText = fitResult.text;
    fontSize = fitResult.fontSize;
    let measuredWidth = fitResult.width;
    let measuredNameWidth = measuredWidth;
    const anchorConfig = LAYOUT.extraStats;
    const anchor = anchorConfig?.anchor;
    let resolvedNameY = nameLayout.y ?? 0;
    if (anchor) {
      const chipBlockSize = anchorConfig?.chip?.blockSize ?? EXTRA_STATS_CHIP_BLOCK_SIZE;
      const chipsTop = (anchor.y ?? 0) + (anchor.offset ?? 0);
      const chipsCenter = chipsTop + chipBlockSize / 2;
      if (Number.isFinite(chipsCenter)) {
        resolvedNameY = chipsCenter;
      }
    }
    if (!Number.isFinite(resolvedNameY)) {
      resolvedNameY = nameLayout.y ?? 0;
    }
    const nameY = resolvedNameY;
    const baseNameX = nameLayout.x ?? 0;
    let nameX = baseNameX;
    let nameLeft = baseNameX;
    let nameRight = baseNameX;
    if (nameAlign === 'center') {
      nameLeft = baseNameX - measuredNameWidth / 2;
      nameRight = baseNameX + measuredNameWidth / 2;
    } else if (nameAlign === 'right') {
      nameLeft = baseNameX - measuredNameWidth;
      nameRight = baseNameX;
    } else {
      nameRight = baseNameX + measuredNameWidth;
    }

    if (rankText && Number.isFinite(nameRightLimit)) {
      const minRankX = CARD_PADDING + 6;
      const desiredRankX = nameLeft - rankGap - rankTextWidth;
      if (desiredRankX < minRankX) {
        const availableWidthAfterShift = nameRightLimit - minRankX - rankGap - rankTextWidth;
        if (availableWidthAfterShift > 0 && measuredWidth > availableWidthAfterShift) {
          fitResult = fitNameToWidth(displayText, fontSize, availableWidthAfterShift);
          displayText = fitResult.text;
          fontSize = fitResult.fontSize;
          measuredWidth = fitResult.width;
        }
      }
    }

    measuredNameWidth = measuredWidth;
    nameLeft = baseNameX;
    nameRight = baseNameX;
    if (nameAlign === 'center') {
      nameLeft = baseNameX - measuredNameWidth / 2;
      nameRight = baseNameX + measuredNameWidth / 2;
    } else if (nameAlign === 'right') {
      nameLeft = baseNameX - measuredNameWidth;
      nameRight = baseNameX;
    } else {
      nameRight = baseNameX + measuredNameWidth;
    }

    if (rankText) {
      const minRankX = CARD_PADDING + 6;
      const desiredRankX = nameLeft - rankGap - rankTextWidth;
      if (desiredRankX < minRankX) {
        const shift = minRankX - desiredRankX;
        nameX += shift;
        nameLeft += shift;
        nameRight += shift;
      }
    }

    const baseFont = `${weight} ${fontSize}px ${baseFontFamily}`;
    ctx.font = baseFont;
    ctx.textAlign = nameAlign;
    ctx.textBaseline = resolvedBaseline;

    drawGlowText(ctx, displayText, nameX, nameY, {
      fillStyle: 'rgba(255, 255, 255, 0.95)',
      shadowColor: 'rgba(6, 10, 26, 0.7)',
      shadowOffsetX: 1.3,
      shadowOffsetY: 2.6,
      glowColor: 'rgba(173, 214, 255, 0.38)',
      glowBlur: 2.6,
      glowAlpha: 1,
    });

    const gradient = ctx.createRadialGradient(
      nameX,
      nameY - fontSize * 0.4,
      fontSize * 0.1,
      nameX,
      nameY,
      fontSize,
    );
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
    gradient.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.font = `${weight} ${fontSize * 1.04}px ${baseFontFamily}`;
    ctx.fillText(displayText, nameX, nameY);

    nameBounds = {
      left: nameLeft,
      right: nameRight,
      width: measuredNameWidth,
      fontSize,
      y: nameY,
    };
    if (rankText) {
      const rankX = nameLeft - rankGap - rankTextWidth;
      rankLayout = {
        text: rankText,
        x: Math.max(CARD_PADDING + 6, rankX),
        y: nameY,
        fontSize: rankFontSize,
        baseline: resolvedBaseline,
        width: rankTextWidth,
      };
    }
    ctx.restore();

    drawnNameTop = nameY - fontSize / 2;
  }

  if (rankLayout) {
    drawRankBadge(ctx, rankLayout.text, rankLayout.x + (rankLayout.width ?? 0), rankLayout.y, {
      fontSize: rankLayout.fontSize,
      paddingX: 10,
      paddingY: 6,
      radius: 10,
      gradientColors: ['rgba(120, 210, 255, 0.85)', 'rgba(160, 120, 255, 0.9)'],
      align: 'right',
    });
  }

  // A korona ne érjen bele a névbe: ha kell, lejjebb ül, rá a keretre.
  let crownOffsetY = 0;
  if (equippedAvatarCrownId && nameBounds) {
    const crownTop = avatarCenterY - getAvatarCrownTopExtent(avatarRadius);
    const nameBottom = nameBounds.y + nameBounds.fontSize * 0.4;
    crownOffsetY = Math.min(avatarRadius * 0.24, Math.max(0, nameBottom + 6 - crownTop));
  }

  ctx.save();
  ctx.translate(avatarCenterX, avatarCenterY);

  if (!avatarImage) {
    // Ha az avatar letöltése elbukik, ne maradjon üres folt: monogram a kör közepén.
    ctx.save();
    const fallbackGradient = ctx.createLinearGradient(-avatarRadius, -avatarRadius, avatarRadius, avatarRadius);
    fallbackGradient.addColorStop(0, '#67e8f9');
    fallbackGradient.addColorStop(1, '#6366f1');
    ctx.beginPath();
    ctx.arc(0, 0, avatarRadius - 2, 0, Math.PI * 2);
    ctx.fillStyle = fallbackGradient;
    ctx.fill();
    const initials = Array.from(normalizeDisplayText(username ?? '').trim()).slice(0, 2).join('').toUpperCase() || '?';
    ctx.font = buildFont(800, Math.round(avatarRadius * 0.7), HEADING_FONT_STACK);
    ctx.fillStyle = '#f8fbff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, 0, 2);
    ctx.restore();
  }

  if (avatarImage) {
    ctx.save();
    ctx.shadowColor = 'rgba(12, 18, 32, 0.85)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 8;
    const glowGradient = ctx.createRadialGradient(0, 0, avatarRadius * 0.6, 0, 0, avatarRadius * 1.15);
    glowGradient.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
    glowGradient.addColorStop(0.65, 'rgba(90, 140, 255, 0.12)');
    glowGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.beginPath();
    ctx.arc(0, 0, avatarRadius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = glowGradient;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, avatarRadius - 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.shadowColor = 'rgba(12, 18, 32, 0.85)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 8;
    ctx.clip();
    ctx.drawImage(
      avatarImage,
      -avatarRadius,
      -avatarRadius,
      avatarRadius * 2,
      avatarRadius * 2,
    );
    ctx.restore();
  }

  drawAvatarFrameAndCrownLayer(ctx, avatarRadius, equippedAvatarFrameId, equippedAvatarCrownId, { crownOffsetY });
  ctx.restore();

  if (profileStats && Number.isFinite(profileStats.level)) {
    const profileBadgeLayout = LAYOUT.profileBadge ?? {};
    drawRankBadge(
      ctx,
      `PROFIL: ${formatNumber(profileStats.level)}`,
      profileBadgeLayout.x ?? (CARD_INLINE_SIZE / 2),
      profileBadgeLayout.y ?? (USERNAME_Y + 64),
      {
        fontSize: 20,
        paddingX: 16,
        paddingY: 7,
        radius: 17,
        gradientColors: ['rgba(78, 168, 255, 0.88)', 'rgba(137, 106, 255, 0.92)'],
        borderColor: 'rgba(186, 223, 255, 0.34)',
        borderWidth: 1.2,
        shadowColor: 'rgba(12, 18, 40, 0.42)',
        shadowBlur: 10,
        shadowOffsetY: 3,
        glossTopAlpha: 0.22,
        glossMidAlpha: 0.08,
        textFillStyle: 'rgba(242, 248, 255, 0.98)',
        textGlowColor: 'rgba(150, 216, 255, 0.48)',
        align: 'center',
      },
    );
  }

  const hasLongName = (nameBounds?.width ?? 0) > 320;
  const longVoiceMinutes = (extraStats.voiceMinutes ?? 0) >= 24 * 60;
  const compactJoinChip = false;
  renderExtraStats(ctx, extraStats, {
    minStartX: CARD_PADDING,
    compactJoinChip,
    forceSingleRow: false,
    chipScale: 1,
  });

  const textSectionColors = {
    // Hangolva a chat ikon lila árnyalataihoz
    bar: ['#6df1ff', '#4a8bff'],
    icon: {
      glow: '#7fe8ff',
      topColor: 'rgba(95, 180, 255, 0.96)',
      bottomColor: 'rgba(40, 90, 170, 0.96)',
      ring: '#c9f3ff',
      highlight: 'rgba(255, 255, 255, 0.38)',
      label: 'rgba(245, 236, 255, 0.96)',
    },
  };

  const voiceSectionColors = {
    // Élénkebb, izgalmasabb hang sáv színek
    bar: ['#ff9ad6', '#a85bff'],
    icon: {
      glow: '#ff9ad6',
      topColor: 'rgba(255, 170, 220, 0.96)',
      bottomColor: 'rgba(140, 90, 200, 0.96)',
      ring: '#ffd0ee',
      highlight: 'rgba(255, 255, 255, 0.4)',
      label: 'rgba(230, 242, 255, 0.97)',
    },
  };

  // Közös szintoszlop: a két sáv egy vonalban kezdődik, akármilyen hosszú a „SZINT N” felirat.
  ctx.save();
  ctx.font = buildFont(700, LEVEL_FONT_SIZE);
  const levelColumnWidth = Math.max(
    ctx.measureText(LEVEL_COLUMN_SAMPLE_TEXT).width,
    ctx.measureText(`SZINT ${textStats.level}`).width,
    ctx.measureText(`SZINT ${voiceStats.level}`).width,
  );
  ctx.restore();

  renderSection(ctx, {
    title: '',
    level: textStats.level,
    levelColumnWidth,
    xpLabel: formatTotalXpLabel(textStats.xpIntoLevel, textStats.nextLevelTotalXP),
    progress: textStats.xpForNextLevel > 0 ? textStats.xpIntoLevel / textStats.xpForNextLevel : 1,
    colors: textSectionColors,
    icon: textIcon,
    iconSize: TEXT_ICON_SIZE,
  }, LAYOUT.sections.text);

  renderSection(ctx, {
    title: '',
    level: voiceStats.level,
    levelColumnWidth,
    xpLabel: formatTotalXpLabel(voiceStats.xpIntoLevel, voiceStats.nextLevelTotalXP),
    progress: voiceStats.xpForNextLevel > 0 ? voiceStats.xpIntoLevel / voiceStats.xpForNextLevel : 1,
    colors: voiceSectionColors,
    icon: voiceIcon,
    iconSize: VOICE_ICON_SIZE,
  }, LAYOUT.sections.voice);

  const referenceTop = drawnNameTop ?? (LAYOUT.username?.y ?? 0);
  const trimTop = Math.max(0, referenceTop - NAME_TOP_MARGIN);
  if (trimTop > 0 && trimTop < canvas.height) {
    const trimmedHeight = canvas.height - trimTop;
    if (trimmedHeight > 0) {
      const trimmedCanvas = createCanvas(canvas.width, trimmedHeight);
      const trimmedCtx = trimmedCanvas.getContext('2d');
      trimmedCtx.drawImage(canvas, 0, -trimTop);
      finalizeCardCanvas(trimmedCanvas);
      return trimmedCanvas.encode('png');
    }
  }

  finalizeCardCanvas(canvas);
  return canvas.encode('png');
}

async function generateCreditCard({
  username,
  avatarUrl,
  balance,
  nextLevelReward,
  lastPayoutAt,
  totalMessages = 0,
  voiceSeconds = 0,
  profileLevel = 0,
  equippedThemeId = null,
  equippedAvatarFrameId = null,
  equippedAvatarGlowId = null,
  equippedAvatarCrownId = null,
}) {
  const avatarDecorations = {
    frameId: equippedAvatarFrameId,
    glowId: equippedAvatarGlowId,
    crownId: equippedAvatarCrownId,
  };
  ensureFontsRegistered();

  const CREDIT_CARD_HEIGHT = Math.round(CARD_BLOCK_SIZE * 0.9);

  const canvas = createCanvas(CARD_INLINE_SIZE, CARD_BLOCK_SIZE);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_INLINE_SIZE, CARD_BLOCK_SIZE, CARD_RADIUS);
  ctx.clip();

  const selectedTheme = resolveCardTheme(equippedThemeId, 0);
  const creditTheme = {
    ...selectedTheme,
    overlay: {
      ...(selectedTheme?.overlay ?? {}),
      lightStrings: null,
    },
  };
  applyBackgroundTheme(ctx, creditTheme);
  applyNoiseOverlay(ctx);
  ctx.restore();

  const avatarImage = await fetchImage(avatarUrl);

  const cropOffsetY = Math.round((CARD_BLOCK_SIZE - CREDIT_CARD_HEIGHT) / 2);
  const outerMargin = 26;
  const contentGapX = 18;
  const metricColumnGap = 18;
  const metricRowGap = 15;
  const creditAvatarSize = 132;
  const leftCardX = outerMargin;
  const leftCardY = cropOffsetY + outerMargin;
  const leftCardWidth = 390;
  const leftCardHeight = CREDIT_CARD_HEIGHT - (outerMargin * 2);
  const balancePanelX = leftCardX + 18;
  const balancePanelWidth = leftCardWidth - 36;
  const balancePanelHeight = 68;
  const balancePanelY = leftCardY + leftCardHeight - balancePanelHeight - 14;
  const rightGridX = leftCardX + leftCardWidth + contentGapX;
  const rightGridY = leftCardY;
  const rightGridWidth = CARD_INLINE_SIZE - outerMargin - rightGridX;
  const metricWidth = Math.floor((rightGridWidth - metricColumnGap) / 2);
  const metricHeight = Math.floor((leftCardHeight - metricRowGap) / 2);
  const avatarCenterX = leftCardX + 34 + creditAvatarSize / 2;
  const avatarCenterY = leftCardY + 64;
  const avatarRadius = creditAvatarSize / 2;

  const fitTextToWidth = (text, options = {}) => {
    const {
      maxWidth,
      baseSize,
      minSize = 12,
      weight = 700,
      stack = PRIMARY_FONT_STACK,
    } = options;
    const normalizedText = normalizeDisplayText(text ?? '');
    const appendEllipsis = (value) => (value.endsWith('…') ? value : `${value}…`);
    const measure = (value, size) => {
      ctx.font = buildFont(weight, size, stack);
      return ctx.measureText(value).width;
    };

    let fontSize = baseSize;
    let resolvedText = normalizedText;
    let width = measure(resolvedText, fontSize);

    while (fontSize > minSize && width > maxWidth) {
      fontSize -= 1;
      width = measure(resolvedText, fontSize);
    }

    if (width > maxWidth) {
      const chars = Array.from(resolvedText);
      while (chars.length > 1 && measure(appendEllipsis(chars.join('')), fontSize) > maxWidth) {
        chars.pop();
      }
      resolvedText = appendEllipsis(chars.join(''));
      width = measure(resolvedText, fontSize);
    }

    return { text: resolvedText, fontSize, width };
  };

  const drawGlassPanel = (x, y, width, height, options = {}) => {
    const {
      radius = 28,
      accent = null,
      accentWidth = 5,
      showAccent = false,
      gradientStart = 'rgba(15, 34, 62, 0.78)',
      gradientEnd = 'rgba(37, 48, 104, 0.64)',
      borderColor = 'rgba(180, 218, 255, 0.12)',
    } = options;

    ctx.save();
    const panelGradient = ctx.createLinearGradient(x, y, x + width, y + height);
    panelGradient.addColorStop(0, gradientStart);
    panelGradient.addColorStop(1, gradientEnd);
    ctx.fillStyle = panelGradient;
    drawRoundedRect(ctx, x, y, width, height, radius);
    ctx.fill();

    const gloss = ctx.createLinearGradient(x, y, x, y + height);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gloss;
    drawRoundedRect(ctx, x, y, width, height, radius);
    ctx.fill();

    if (accent && showAccent) {
      const accentGradient = ctx.createLinearGradient(x + 18, y + 16, x + 18, y + height - 16);
      accentGradient.addColorStop(0, withAlpha(accent, 0.95));
      accentGradient.addColorStop(1, withAlpha(accent, 0.28));
      fillRoundedRect(ctx, x + 16, y + 16, accentWidth, height - 32, accentWidth / 2, accentGradient);
    }

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, x + 0.6, y + 0.6, width - 1.2, height - 1.2, Math.max(0, radius - 0.6));
    ctx.stroke();
    ctx.restore();
  };

  const drawMetricPanel = ({
    x,
    y,
    width,
    height,
    label,
    value,
    accent,
    valueColor,
    valueSize = 26,
  }) => {
    drawGlassPanel(x, y, width, height, {
      radius: 24,
      accent,
      gradientStart: 'rgba(19, 37, 70, 0.74)',
      gradientEnd: 'rgba(48, 55, 118, 0.58)',
    });

    const labelX = x + 24;
    const labelY = y + 18;
    const valueX = x + 24;
    const valueMaxWidth = width - 48;
    const fit = fitTextToWidth(value, {
      maxWidth: valueMaxWidth,
      baseSize: valueSize,
      minSize: 22,
      weight: 800,
      stack: HEADING_FONT_STACK,
    });

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    // A felirat a csempe szélességéhez igazodik (hosszabb címkénél kicsit kisebb betű, végül „…”).
    const labelFit = fitTextToWidth(label, {
      maxWidth: valueMaxWidth,
      baseSize: 22,
      minSize: 18,
      weight: 600,
      stack: PRIMARY_FONT_STACK,
    });
    ctx.font = buildFont(600, labelFit.fontSize, PRIMARY_FONT_STACK);
    ctx.fillStyle = 'rgba(215, 232, 255, 0.86)';
    ctx.fillText(labelFit.text, labelX, labelY);

    ctx.font = buildFont(800, fit.fontSize, HEADING_FONT_STACK);
    drawGlowText(ctx, fit.text, valueX, y + height - 26, {
      fillStyle: valueColor ?? accent ?? 'rgba(255, 255, 255, 0.96)',
      shadowColor: 'rgba(6, 10, 26, 0.62)',
      shadowOffsetX: 0.8,
      shadowOffsetY: 1.6,
      glowColor: withAlpha(accent ?? 'rgba(160, 220, 255, 0.95)', 0.36),
      glowBlur: 1.8,
      glowAlpha: 0.86,
    });
    ctx.restore();
  };

  drawGlassPanel(leftCardX, leftCardY, leftCardWidth, leftCardHeight, {
    radius: 30,
    accent: 'rgba(120, 210, 255, 0.92)',
    gradientStart: 'rgba(18, 38, 70, 0.82)',
    gradientEnd: 'rgba(34, 46, 96, 0.66)',
  });
  drawGlassPanel(balancePanelX, balancePanelY, balancePanelWidth, balancePanelHeight, {
    radius: 22,
    accent: 'rgba(120, 210, 255, 0.95)',
    gradientStart: 'rgba(14, 30, 55, 0.72)',
    gradientEnd: 'rgba(24, 54, 102, 0.58)',
  });

  drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, avatarDecorations, 'behind');

  ctx.save();
  ctx.translate(avatarCenterX, avatarCenterY);
  const spotlight = ctx.createRadialGradient(0, 0, avatarRadius * 0.35, 0, 0, avatarRadius * 2.25);
  spotlight.addColorStop(0, 'rgba(120, 210, 255, 0.26)');
  spotlight.addColorStop(0.5, 'rgba(120, 150, 255, 0.16)');
  spotlight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spotlight;
  ctx.beginPath();
  ctx.arc(0, 0, avatarRadius * 2.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(avatarCenterX, avatarCenterY);
  ctx.shadowColor = 'rgba(12, 18, 32, 0.85)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = 'rgba(20, 32, 58, 0.9)';
  ctx.beginPath();
  ctx.arc(0, 0, avatarRadius + 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(avatarCenterX, avatarCenterY);
  ctx.beginPath();
  ctx.arc(0, 0, avatarRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (avatarImage) {
    ctx.drawImage(
      avatarImage,
      -avatarRadius,
      -avatarRadius,
      avatarRadius * 2,
      avatarRadius * 2,
    );
  }
  ctx.restore();

  if (!equippedAvatarFrameId) {
    ctx.save();
    const avatarRing = ctx.createLinearGradient(
      avatarCenterX - avatarRadius,
      avatarCenterY - avatarRadius,
      avatarCenterX + avatarRadius,
      avatarCenterY + avatarRadius,
    );
    avatarRing.addColorStop(0, 'rgba(180, 234, 255, 0.92)');
    avatarRing.addColorStop(1, 'rgba(136, 166, 255, 0.82)');
    ctx.strokeStyle = avatarRing;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(avatarCenterX, avatarCenterY, avatarRadius + 1.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawAvatarDecorations(ctx, avatarCenterX, avatarCenterY, avatarRadius, avatarDecorations, 'front');

  const nameX = avatarCenterX + avatarRadius + 24;
  const textBlockOffsetY = 8;
  const nameY = leftCardY + 74 + textBlockOffsetY;
  const textRegionRight = leftCardX + leftCardWidth - 28;
  const textRegionWidth = Math.max(110, textRegionRight - nameX);
  const nameMaxWidth = Math.max(150, textRegionWidth);
  const fittedName = fitTextToWidth(normalizeDisplayText(username ?? ''), {
    maxWidth: nameMaxWidth,
    baseSize: 28,
    minSize: 16,
    weight: 800,
    stack: HEADING_FONT_STACK,
  });

  ctx.save();
  ctx.font = buildFont(800, fittedName.fontSize, HEADING_FONT_STACK);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, fittedName.text, nameX, nameY, {
    fillStyle: 'rgba(255, 255, 255, 0.99)',
    shadowColor: 'rgba(6, 10, 26, 0.55)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.6,
    glowColor: 'rgba(200, 235, 255, 0.55)',
    glowBlur: 2.6,
    glowAlpha: 0.95,
  });
  ctx.restore();

  drawRankBadge(ctx, `SZINT ${formatNumber(profileLevel)}`, nameX, leftCardY + 40 + textBlockOffsetY, {
    fontSize: 20,
    paddingX: 14,
    paddingY: 7,
    radius: 15,
    gradientColors: ['rgba(120, 210, 255, 0.85)', 'rgba(160, 120, 255, 0.9)'],
  });

  // Felirat fent, összeg alatta, köztük és alul is rendes térköz (korábban szinte összeértek).
  const balanceLabelY = balancePanelY + 7;
  const balanceText = `${formatNumber(Math.round(Number(balance) || 0))} kredit`;
  const fittedBalance = fitTextToWidth(balanceText, {
    maxWidth: balancePanelWidth - 42,
    baseSize: 30,
    minSize: 18,
    weight: 800,
    stack: HEADING_FONT_STACK,
  });
  ctx.save();
  ctx.font = buildFont(700, 21, PRIMARY_FONT_STACK);
  ctx.fillStyle = 'rgba(235, 248, 255, 0.98)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const balanceLabelText = 'Kredit egyenleg';
  drawGlowText(ctx, balanceLabelText, balancePanelX + 18, balanceLabelY, {
    fillStyle: 'rgba(235, 248, 255, 0.98)',
    shadowColor: 'rgba(6, 10, 26, 0.65)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(120, 210, 255, 0.55)',
    glowBlur: 2.2,
    glowAlpha: 0.95,
  });
  ctx.font = buildFont(800, fittedBalance.fontSize, HEADING_FONT_STACK);
  ctx.textBaseline = 'middle';
  drawGlowText(ctx, fittedBalance.text, balancePanelX + 18, balancePanelY + 49, {
    fillStyle: 'rgba(255, 255, 255, 0.98)',
    shadowColor: 'rgba(6, 10, 26, 0.7)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    glowColor: 'rgba(150, 210, 255, 0.55)',
    glowBlur: 2.4,
    glowAlpha: 0.95,
  });
  ctx.restore();

  const compactRelativeTime = (() => {
    const timestamp = Number(lastPayoutAt ?? 0);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      return 'Még nem volt';
    }
    const diff = Math.max(0, Date.now() - timestamp);
    if (diff < 60_000) return 'Most';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} perce`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} órája`;
    return `${Math.floor(diff / 86_400_000)} napja`;
  })();
  const creditVoiceMinutes = Math.max(0, Math.round((Number(voiceSeconds) || 0) / 60));

  drawMetricPanel({
    x: rightGridX,
    y: rightGridY,
    width: metricWidth,
    height: metricHeight,
    label: 'Összes üzenet',
    value: formatNumber(totalMessages),
    accent: 'rgba(125, 230, 255, 0.95)',
    valueColor: 'rgba(225, 246, 255, 0.98)',
  });
  drawMetricPanel({
    x: rightGridX + metricWidth + metricColumnGap,
    y: rightGridY,
    width: metricWidth,
    height: metricHeight,
    label: 'Beszédidő',
    value: formatExtraStatsDuration(creditVoiceMinutes),
    accent: 'rgba(180, 150, 255, 0.92)',
    valueColor: 'rgba(214, 196, 255, 0.98)',
    valueSize: 24,
  });
  drawMetricPanel({
    x: rightGridX,
    y: rightGridY + metricHeight + metricRowGap,
    width: metricWidth,
    height: metricHeight,
    label: 'Utolsó kifizetés',
    value: compactRelativeTime,
    accent: 'rgba(155, 200, 255, 0.9)',
    valueColor: 'rgba(240, 248, 255, 0.96)',
    valueSize: 24,
  });
  drawMetricPanel({
    x: rightGridX + metricWidth + metricColumnGap,
    y: rightGridY + metricHeight + metricRowGap,
    width: metricWidth,
    height: metricHeight,
    label: 'Következő jutalom',
    value: `${formatNumber(nextLevelReward)} kredit`,
    accent: 'rgba(255, 160, 220, 0.95)',
    valueColor: 'rgba(255, 180, 228, 0.98)',
  });

  if (CREDIT_CARD_HEIGHT > 0 && CREDIT_CARD_HEIGHT < CARD_BLOCK_SIZE) {
    const offsetY = Math.round((CARD_BLOCK_SIZE - CREDIT_CARD_HEIGHT) / 2);
    const croppedCanvas = createCanvas(CARD_INLINE_SIZE, CREDIT_CARD_HEIGHT);
    const croppedCtx = croppedCanvas.getContext('2d');
    croppedCtx.drawImage(canvas, 0, -offsetY);
    finalizeCardCanvas(croppedCanvas);
    return croppedCanvas.encode('png');
  }

  finalizeCardCanvas(canvas);
  return canvas.encode('png');
}

module.exports = {
  generateRankCard,
  generateCreditCard,
  getThemeById,
  renderThemePreviewBuffer,
  getAvatarFrameById,
  getAvatarGlowById,
  getAvatarCrownById,
  renderAvatarDecoPreviewBuffer,
  renderAvatarDecoCombinedPreviewBuffer,
  drawAvatarDecorations,
  DEFAULT_THEME_ID: DEFAULT_BACKGROUND_THEME.id,
};

