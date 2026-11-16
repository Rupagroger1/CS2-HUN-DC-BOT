// GENERÁLT FÁJL, ne szerkeszd kézzel: node website/scripts/build-card-renderer.mjs
// A bot rangkártya-rajzolója (src/rankCard.js, src/services/asyncUtils.js, src/services/cardAccent.js, src/services/levelUpCard.js, src/services/seasonDecor.js, src/services/leaderboardCard.js) a böngészőben. Forrás-ujjlenyomat: 40b2c2db89ce
(function () {
  var defs = {
  "src/rankCard.js": function (module, exports, require, __filename, __dirname, process) {
const canvasLib = require("shim:canvas");
const { createCanvas, loadImage, GlobalFonts } = canvasLib;
const fs = require("shim:fs");
const path = require("shim:path");
const { fetchWithTimeout } = require("src/services/asyncUtils.js");
const { normalizeAccentColor, isReadableAccentColor } = require("src/services/cardAccent.js");
// A /rank kártya a szintlépés-kártya vázára épül.
const {
  WIDTH: LEVEL_CARD_WIDTH,
  DEFAULT_ACCENT,
  DISPLAY_FONT,
  ensureDisplayFont,
  rgba: levelCardRgba,
  drawSpacedText,
  drawName: drawLevelCardName,
  drawLevelCardFrame,
} = require("src/services/levelUpCard.js");

const CARD_INLINE_SIZE = 1000;
const CARD_RADIUS = 26;
const CARD_PADDING = 26;
const IMAGE_FETCH_TIMEOUT_MS = Number.parseInt(process.env.IMAGE_FETCH_TIMEOUT_MS ?? '10000', 10);
const REMOTE_IMAGE_CACHE_TTL_MS = Number.parseInt(process.env.REMOTE_IMAGE_CACHE_TTL_MS ?? '300000', 10);
const REMOTE_IMAGE_CACHE_MAX = Number.parseInt(process.env.REMOTE_IMAGE_CACHE_MAX ?? '200', 10);

const AVATAR_SIZE = 144;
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

const AVATAR_VERTICAL_SHIFT = 104;
const CARD_BOTTOM_MARGIN = 25;
const CARD_BLOCK_SIZE = CARD_PADDING + AVATAR_SIZE + CARD_BOTTOM_MARGIN + AVATAR_VERTICAL_SHIFT;
const PRIMARY_FONT_STACK = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const HEADING_FONT_STACK = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';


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

// A megvásárolható kártyatémák a lenti kollapszus ELŐTT itt mentődnek el pillanatképként. A kollapszus
// (DYNAMIC_BACKGROUND_THEMES.length = 0 stb.) a régi, szint szerint váltakozó háttereket kapcsolja ki: alapból mindenki
// a modern témát kapja, a többi téma csak a boltban megvéve jelenik meg. Ez a regisztry csak megkerüli, nem állítja vissza.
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
// egyeznie kell a ket helyen. Ket fuggetlen "slot": keret (frame) es feny (glow). (A korona 2026-10-03
// ota nincs: a tulajdonos keresere kikerult a boltbol es a kartyakrol.)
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

function getAvatarFrameById(frameId) {
  if (!frameId) return null;
  return AVATAR_FRAME_REGISTRY.get(frameId) ?? null;
}

function getAvatarGlowById(glowId) {
  if (!glowId) return null;
  return AVATAR_GLOW_REGISTRY.get(glowId) ?? null;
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


// Kényelmi wrapper olyan hivóknak (pl. toplista.js), akik nem transzformáltak mar az avatar
// közepére - abszolút (centerX, centerY) koordinátát várnak, es maguk vegzik a translate-et.
function drawAvatarDecorations(ctx, centerX, centerY, avatarRadius, decorations = {}, phase = 'front') {
  ctx.save();
  ctx.translate(centerX, centerY);
  // A fény az avatar MÖGÉ, a keret az avatar ELÉ kerül.
  if (phase === 'behind') {
    drawAvatarGlowLayer(ctx, avatarRadius, decorations.glowId);
  } else {
    drawAvatarFrameRing(ctx, avatarRadius, decorations.frameId);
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
    // Profilszint = chatszint + hangszint (18 + 27 = 45), az XP-k a valódi görbéből.
    profileStats: { level: 45, totalXP: 267_200 },
    textStats: { ...level(18, 6_200, 9_700), totalXP: 66_800, rank: 7 },
    voiceStats: { ...level(27, 12_300, 20_500), totalXP: 200_400, rank: 7 },
    extraStats: { totalMessages: 6_070, voiceMinutes: 50_100, joinDate: '2024-03-15T12:00:00.000Z' },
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
    || (slot === 'glow' && getAvatarGlowById(itemId));
  if (!isValidItem) {
    return null;
  }

  const decorations = {
    frameId: slot === 'frame' ? itemId : null,
    glowId: slot === 'glow' ? itemId : null,
  };
  const canvas = renderAvatarPreviewScene(decorations);
  const buffer = await canvas.encode('png');
  avatarDecoPreviewCache.set(cacheKey, buffer);
  return buffer;
}

// A felszerelt diszeket (keret + feny) egyutt mutato osszevont preview a shop katalogus-nezethez.
async function renderAvatarDecoCombinedPreviewBuffer(frameId, glowId) {
  if (!frameId && !glowId) {
    return null;
  }
  const cacheKey = `combo:${frameId ?? '-'}|${glowId ?? '-'}`;
  if (avatarDecoPreviewCache.has(cacheKey)) {
    return avatarDecoPreviewCache.get(cacheKey);
  }

  const canvas = renderAvatarPreviewScene({ frameId, glowId });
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

// --- /rank kártya ---
// Ugyanaz a váz, mint a szintlépés-kártyán (levelUpCard.drawLevelCardFrame): bal oldalt az avatar, jobb
// oldalt „SZINT” és a nagy profilszint, a kiemelőszín a tag SZINT-rangjáé. Középen felül a helyezés és a név,
// alatta az üzenetszám és a beszédidő, legalul a chat- és a hangszint sávja. A megvásárolt kártyatéma a
// háttérbe kerül, egyébként a szintlépés-kártya sötét háttere.
const RANK_CARD = {
  height: 350,
  avatarSize: 196,
  numberCaption: 92,
  numberMid: 202,
  numberSize: 200,
  glow: 0.18,
  glowRadius: 260,
  label: 61,
  name: 111,
  nameSize: 46,
  stats: 159,
  // A szintsorok feliratának függőleges közepe; a sáv teteje ennyivel lejjebb van.
  sectionLabels: [209, 271],
  barOffset: 18,
  barHeight: 12,
};
const RANK_CARD_MUTED = '#b7c7e8';
const RANK_CARD_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';

// A témák az eredeti 1000 px-es kártyára készültek, abszolút koordinátákkal: egyenletes nagyítással, középre
// igazítva rajzoljuk őket a nagyobb vászonra (vektorosan, torzítás nélkül).
function drawThemeBackground(ctx, theme, width, height) {
  const scale = Math.max(width / CARD_INLINE_SIZE, height / CARD_BLOCK_SIZE);
  ctx.save();
  ctx.translate((width - CARD_INLINE_SIZE * scale) / 2, (height - CARD_BLOCK_SIZE * scale) / 2);
  ctx.scale(scale, scale);
  applyBackgroundTheme(ctx, theme);
  applyNoiseOverlay(ctx);
  ctx.restore();
}

// „1 213 üzenet · 27 nap 21 óra hangban”: a számok fehéren, a szavak halványan. Ha nem fér ki, kisebb betűvel
// (legfeljebb 20 px-ig) íródik.
function drawRankStats(ctx, x, midY, maxWidth, parts) {
  const separator = '  ·  ';
  const pieces = [];
  parts.forEach(({ value, unit }, index) => {
    if (index > 0) pieces.push({ text: separator, weight: 400, color: 'rgba(183, 199, 232, 0.6)' });
    pieces.push({ text: value, weight: 700, color: '#ffffff' });
    pieces.push({ text: unit, weight: 400, color: RANK_CARD_MUTED });
  });
  ctx.save();
  ctx.textBaseline = 'middle';
  const measure = (size) => pieces.reduce((sum, piece) => {
    ctx.font = `${piece.weight} ${size}px ${RANK_CARD_FONT}`;
    return sum + ctx.measureText(piece.text).width;
  }, 0);
  let size = 24;
  while (size > 20 && measure(size) > maxWidth) size -= 1;
  let cursor = x;
  for (const piece of pieces) {
    ctx.font = `${piece.weight} ${size}px ${RANK_CARD_FONT}`;
    ctx.fillStyle = piece.color;
    ctx.fillText(piece.text, cursor, midY);
    cursor += ctx.measureText(piece.text).width;
  }
  ctx.restore();
}

const RANK_SECTION_CAPTION = { font: `900 28px ${DISPLAY_FONT}`, spacing: 5 };

// A szintsorok „SZINT N” szövege egy oszlopban indul: a hosszabbik felirat (CHAT/HANG) után.
function rankSectionLevelOffset(ctx, labels) {
  ctx.save();
  ctx.font = RANK_SECTION_CAPTION.font;
  const widths = labels.map((label) => {
    const chars = Array.from(label);
    return chars.reduce((sum, char) => sum + ctx.measureText(char).width, 0)
      + RANK_SECTION_CAPTION.spacing * (chars.length - 1);
  });
  ctx.restore();
  return Math.max(...widths) + 14;
}

// Egy szintsor: balra „CHAT” (a „SZINT” felirat stílusában) és „SZINT 11”, jobbra az XP, alatta a sáv a rang
// színével. Ha az XP nem férne el, kisebb betűvel íródik.
function drawRankSection(ctx, x, labelY, width, levelOffset, label, stats, accent) {
  const { barOffset, barHeight } = RANK_CARD;
  drawSpacedText(ctx, label, x, labelY, { ...RANK_SECTION_CAPTION, color: 'rgba(255, 255, 255, 0.72)' });
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `700 24px ${RANK_CARD_FONT}`;
  ctx.fillStyle = '#ffffff';
  const levelText = `SZINT ${formatNumber(stats.level ?? 0)}`;
  ctx.fillText(levelText, x + levelOffset, labelY);
  const xpRoom = width - levelOffset - ctx.measureText(levelText).width - 20;
  const xpText = `${formatTotalXpLabel(stats.xpIntoLevel, stats.nextLevelTotalXP ?? stats.xpForNextLevel)} XP`;
  let xpSize = 22;
  ctx.font = `400 ${xpSize}px ${RANK_CARD_FONT}`;
  while (xpSize > 18 && ctx.measureText(xpText).width > xpRoom) {
    xpSize -= 1;
    ctx.font = `400 ${xpSize}px ${RANK_CARD_FONT}`;
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = RANK_CARD_MUTED;
  ctx.fillText(xpText, x + width, labelY);
  ctx.restore();

  const barY = labelY + barOffset;
  fillRoundedRect(ctx, x, barY, width, barHeight, barHeight / 2, 'rgba(255, 255, 255, 0.10)');
  const progress = stats.xpForNextLevel > 0 ? stats.xpIntoLevel / stats.xpForNextLevel : 1;
  const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  if (clamped > 0) {
    ctx.save();
    ctx.shadowColor = levelCardRgba(accent, 0.45);
    ctx.shadowBlur = 12;
    fillRoundedRect(ctx, x, barY, Math.max(barHeight, width * clamped), barHeight, barHeight / 2, accent);
    ctx.restore();
  }
}

// A /rank kártya kirajzolása egy kész vászonra (LEVEL_CARD_WIDTH × RANK_CARD.height). Nincs benne letöltés vagy
// fájlművelet: a weboldal rangkártya-szerkesztője ugyanezt a függvényt futtatja a böngészőben az élő előnézethez.
function drawRankCard(ctx, {
  username,
  userId = null,
  avatarImage = null,
  overallRank,
  profileStats,
  textStats,
  voiceStats,
  extraStats = {},
  levelTier = null,
  equippedThemeId = null,
  equippedAvatarFrameId = null,
  equippedAvatarGlowId = null,
  accentColor = null,
}) {
  const level = profileStats?.level ?? ((textStats?.level ?? 0) + (voiceStats?.level ?? 0));
  const customAccent = isReadableAccentColor(accentColor) ? normalizeAccentColor(accentColor) : null;
  const accent = customAccent || levelTier?.color || DEFAULT_ACCENT;
  const displayName = normalizeDisplayText(username ?? '');
  const theme = equippedThemeId ? getThemeById(equippedThemeId) : null;

  ctx.save();
  drawRoundedRect(ctx, 0, 0, LEVEL_CARD_WIDTH, RANK_CARD.height, CARD_RADIUS);
  ctx.clip();
  const { textX, textWidth } = drawLevelCardFrame(ctx, {
    layout: RANK_CARD,
    level,
    accent,
    avatarImage,
    displayName,
    userId: userId ?? displayName,
    decorations: {
      frameId: equippedAvatarFrameId,
      glowId: equippedAvatarGlowId,
    },
    ...(theme ? { drawBackground: (context, width, height) => drawThemeBackground(context, theme, width, height) } : {}),
  });

  // Helyezés ezres tagolás nélkül: a „#1 240” úgy olvasható, mintha „#1” és „240” lenne.
  const rank = Number.isFinite(overallRank) ? Math.max(1, Math.floor(overallRank)) : null;
  drawSpacedText(ctx, rank ? `#${rank} A TOPLISTÁN` : 'PROFIL', textX, RANK_CARD.label, {
    font: `900 32px ${DISPLAY_FONT}`,
    color: accent,
    spacing: 4,
  });
  drawLevelCardName(ctx, displayName, textX, RANK_CARD.name, textWidth, RANK_CARD.nameSize);
  drawRankStats(ctx, textX, RANK_CARD.stats, textWidth, [
    { value: formatNumber(extraStats.totalMessages ?? 0), unit: ' üzenet' },
    { value: formatExtraStatsDuration(extraStats.voiceMinutes ?? 0), unit: ' hangban' },
  ]);
  const [textLabelY, voiceLabelY] = RANK_CARD.sectionLabels;
  const levelOffset = rankSectionLevelOffset(ctx, ['CHAT', 'HANG']);
  drawRankSection(ctx, textX, textLabelY, textWidth, levelOffset, 'CHAT', textStats ?? {}, accent);
  drawRankSection(ctx, textX, voiceLabelY, textWidth, levelOffset, 'HANG', voiceStats ?? {}, accent);

  ctx.restore();
}

async function generateRankCard({ avatarUrl, ...options }) {
  ensureFontsRegistered();
  ensureDisplayFont();
  const avatarImage = await fetchImage(avatarUrl);
  const canvas = createCanvas(LEVEL_CARD_WIDTH, RANK_CARD.height);
  drawRankCard(canvas.getContext('2d'), { ...options, avatarImage });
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
}) {
  const avatarDecorations = {
    frameId: equippedAvatarFrameId,
    glowId: equippedAvatarGlowId,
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
  drawRankCard,
  drawThemeBackground,
  normalizeAccentColor,
  isReadableAccentColor,
  RANK_CARD_HEIGHT: RANK_CARD.height,
  RANK_CARD_WIDTH: LEVEL_CARD_WIDTH,
  generateCreditCard,
  getThemeById,
  renderThemePreviewBuffer,
  getAvatarFrameById,
  getAvatarGlowById,
  renderAvatarDecoPreviewBuffer,
  renderAvatarDecoCombinedPreviewBuffer,
  drawAvatarDecorations,
};


  },
  "src/services/asyncUtils.js": function (module, exports, require, __filename, __dirname, process) {
const DEFAULT_ASYNC_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.ASYNC_OPERATION_TIMEOUT_MS ?? '12000', 10);
  return Number.isFinite(raw) ? Math.max(1000, raw) : 12000;
})();

function resolveTimeoutMs(timeoutMs) {
  if (!Number.isFinite(timeoutMs)) {
    return DEFAULT_ASYNC_TIMEOUT_MS;
  }
  return Math.max(1000, Math.floor(timeoutMs));
}

function createTimeoutError(label, timeoutMs) {
  const error = new Error(`${label} timeout (${timeoutMs}ms)`);
  error.code = 'ASYNC_OPERATION_TIMEOUT';
  error.timeoutMs = timeoutMs;
  return error;
}

function withTimeout(input, timeoutMs = DEFAULT_ASYNC_TIMEOUT_MS, label = 'Művelet') {
  const safeTimeoutMs = resolveTimeoutMs(timeoutMs);
  const promise = typeof input === 'function'
    ? Promise.resolve().then(input)
    : Promise.resolve(input);

  let timeoutHandle = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(createTimeoutError(label, safeTimeoutMs));
    }, safeTimeoutMs);
  });

  return Promise.race([promise, timeoutPromise])
    .finally(() => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_ASYNC_TIMEOUT_MS, label = 'HTTP request') {
  const safeTimeoutMs = resolveTimeoutMs(timeoutMs);
  const controller = new AbortController();
  let timeoutHandle = null;

  try {
    timeoutHandle = setTimeout(() => controller.abort(), safeTimeoutMs);
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw createTimeoutError(label, safeTimeoutMs);
    }
    throw error;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

module.exports = {
  DEFAULT_ASYNC_TIMEOUT_MS,
  fetchWithTimeout,
  withTimeout,
};

  },
  "src/services/cardAccent.js": function (module, exports, require, __filename, __dirname, process) {
// A rangkártya saját kiemelőszíne (#rrggbb). Csak olyan szín érvényes, ami a sötét kártyán olvasható marad: a relatív
// fénysűrűség legalább 0,12 (kb. 3:1 kontraszt a sötétített háttérrel). A bot rajzolója, a szerkesztő mentése és a
// weboldal szerkesztője (a böngészős csomagban) ugyanezt a szabályt használja.
const MIN_ACCENT_LUMINANCE = 0.12;

function normalizeAccentColor(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function accentLuminance(hex) {
  const value = Number.parseInt(String(hex).slice(1), 16);
  const channel = (shift) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function isReadableAccentColor(value) {
  const hex = normalizeAccentColor(value);
  return Boolean(hex) && accentLuminance(hex) >= MIN_ACCENT_LUMINANCE;
}

module.exports = {
  MIN_ACCENT_LUMINANCE,
  normalizeAccentColor,
  accentLuminance,
  isReadableAccentColor,
};

  },
  "src/services/levelUpCard.js": function (module, exports, require, __filename, __dirname, process) {
// Szintlépés-kártyák a #szintlépés csatornába. Egy elrendezés, két fokozat:
// - normál szint: avatar, név, jutalom, haladás a következő SZINT-rangig, jobb oldalt a nagy szintszám;
// - mérföldkő (5., 10., 15. …): nagyobb kártya, erősebb fény; ha a szinthez rang tartozik, „ÚJ RANG”.
// A kiemelőszín a tag SZINT-rangjának színe (5 fehér, 10 türkiz, 15 zöld …), a szám a rangikonok stílusában
// (keskeny, vastag Saira Condensed), így a kártya és a rangikon egy családot alkot.
const path = require("shim:path");
const { createCanvas, GlobalFonts } = require("shim:canvas");
const { drawSeasonDecor } = require("src/services/seasonDecor.js");
const {
  IMAGE_FONT,
  IMAGE_NAME_FONT,
  IMAGE_MUTED,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawAvatar,
  drawAmbientBackground,
  fitTextToWidth,
  truncateToWidth,
  formatNumber,
} = require("src/services/leaderboardCard.js");

const WIDTH = 1100;
const PADDING = 40;
const DISPLAY_FAMILY = 'Saira Condensed Black';
const DISPLAY_FONT_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'SairaCondensed-Black.ttf');
const DISPLAY_FONT = `"${DISPLAY_FAMILY}", ${IMAGE_FONT}`;
// Ha a tagnak még nincs SZINT-rangja (vagy a rangnak nincs színe), ez a kiemelőszín.
const DEFAULT_ACCENT = '#9cc8ff';
const REWARD_COLOR = '#ffd166';

const LAYOUTS = {
  normal: {
    height: 300,
    avatarSize: 176,
    label: 74,
    name: 124,
    nameSize: 46,
    reward: 174,
    next: 218,
    track: 238,
    numberCaption: 82,
    numberMid: 176,
    numberSize: 176,
    glow: 0.16,
    glowRadius: 240,
  },
  milestone: {
    height: 360,
    avatarSize: 208,
    label: 92,
    name: 148,
    nameSize: 52,
    reward: 206,
    next: 262,
    track: null,
    numberCaption: 98,
    numberMid: 210,
    numberSize: 210,
    glow: 0.26,
    glowRadius: 300,
  },
};

let displayFontReady = null;
function ensureDisplayFont() {
  if (displayFontReady === null) {
    try {
      displayFontReady = Boolean(GlobalFonts.registerFromPath(DISPLAY_FONT_PATH, DISPLAY_FAMILY))
        || GlobalFonts.has(DISPLAY_FAMILY);
    } catch {
      displayFontReady = false;
    }
  }
  return displayFontReady;
}

function rgba(hex, alpha) {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

// Nagybetűs címke ritkított betűközzel (a canvas betűköz-támogatására nem hagyatkozunk).
function drawSpacedText(ctx, text, x, midY, { font, color, spacing, align = 'left' }) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * (chars.length - 1);
  let cursor = align === 'center' ? x - total / 2 : x;
  chars.forEach((char, index) => {
    ctx.fillText(char, cursor, midY);
    cursor += widths[index] + spacing;
  });
  ctx.restore();
  return total;
}

function drawGlow(ctx, cx, cy, radius, color, alpha, width, height) {
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  glow.addColorStop(0, rgba(color, alpha));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

// Avatar: vásárolt fény mögé, keret elé; keret nélkül a rang színű gyűrű.
function drawDecoratedAvatar(ctx, cx, cy, size, {
  avatarImage, displayName, userId, decorations, accent,
}) {
  const radius = size / 2;
  if (decorations?.glowId) {
    require("src/rankCard.js").drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'behind');
  }
  drawAvatar(ctx, cx - radius, cy - radius, size, avatarImage, displayName, userId);
  if (!decorations?.frameId) {
    ctx.save();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accent;
    ctx.shadowColor = rgba(accent, 0.55);
    ctx.shadowBlur = 18;
    drawCirclePath(ctx, cx, cy, radius + 7);
    ctx.stroke();
    ctx.restore();
  }
  if (decorations?.frameId) {
    require("src/rankCard.js").drawAvatarDecorations(ctx, cx, cy, radius, decorations, 'front');
  }
}

function drawName(ctx, displayName, x, midY, maxWidth, baseSize) {
  const fit = fitTextToWidth(ctx, displayName, {
    maxWidth,
    baseSize,
    minSize: 30,
    weight: 700,
    fontFamily: IMAGE_NAME_FONT,
  });
  ctx.save();
  ctx.font = fit.font;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(4, 8, 20, 0.55)';
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 8;
  ctx.fillText(truncateToWidth(ctx, displayName, maxWidth), x, midY);
  ctx.restore();
}

// „+360 kredit”, sikertelen jóváírásnál halvány figyelmeztetés.
function drawReward(ctx, reward, x, midY) {
  if (!reward || reward.amount <= 0) return;
  ctx.save();
  ctx.textBaseline = 'middle';
  if (reward.granted) {
    ctx.font = `700 30px ${IMAGE_FONT}`;
    ctx.fillStyle = REWARD_COLOR;
    const amount = `+${formatNumber(reward.amount)}`;
    ctx.fillText(amount, x, midY);
    const amountWidth = ctx.measureText(amount).width;
    ctx.font = `400 26px ${IMAGE_FONT}`;
    ctx.fillStyle = rgba(REWARD_COLOR, 0.8);
    ctx.fillText(' kredit', x + amountWidth, midY + 1);
  } else {
    ctx.font = `600 24px ${IMAGE_FONT}`;
    ctx.fillStyle = '#ffb4a8';
    ctx.fillText('A kreditjutalom jóváírása nem sikerült', x, midY);
  }
  ctx.restore();
}

// Balra „Következő rang: SZINT 10” (a rang a saját színével), jobbra – a sáv végéhez igazítva – „még 3 szint”.
function drawNextGoal(ctx, next, x, midY, width, { showRemaining }) {
  if (!next) return;
  const parts = next.tier
    ? [
      { text: 'Következő rang: ', color: IMAGE_MUTED, weight: 400 },
      { text: `SZINT ${formatNumber(next.tier.level)}`, color: next.tier.color || DEFAULT_ACCENT, weight: 700 },
    ]
    : [
      { text: 'Következő cél: ', color: IMAGE_MUTED, weight: 400 },
      { text: `${formatNumber(next.level)}. szint`, color: '#ffffff', weight: 700 },
    ];

  ctx.save();
  ctx.textBaseline = 'middle';
  let rightEdge = x + width;
  if (showRemaining && next.remaining > 0) {
    ctx.font = `400 24px ${IMAGE_FONT}`;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'right';
    const remaining = `még ${formatNumber(next.remaining)} szint`;
    ctx.fillText(remaining, rightEdge, midY);
    rightEdge -= ctx.measureText(remaining).width + 24;
    ctx.textAlign = 'left';
  }
  let cursor = x;
  for (const part of parts) {
    ctx.font = `${part.weight} 24px ${IMAGE_FONT}`;
    const text = truncateToWidth(ctx, part.text, Math.max(0, rightEdge - cursor));
    ctx.fillStyle = part.color;
    ctx.fillText(text, cursor, midY);
    cursor += ctx.measureText(text).width;
  }
  ctx.restore();
}

// Rekeszek a mérföldkő-blokkban (pl. 6–10): az elért szintek a rang színével kitöltve, a cél rekesze
// a következő rang színével körberajzolva.
function drawTrack(ctx, x, y, width, { level, blockStart, goal }, accent, goalColor) {
  const count = goal - blockStart;
  if (count <= 0) return;
  const gap = 10;
  const height = 12;
  const segmentWidth = (width - gap * (count - 1)) / count;
  for (let index = 0; index < count; index += 1) {
    const segmentLevel = blockStart + index + 1;
    const segmentX = x + index * (segmentWidth + gap);
    if (segmentLevel <= level) {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, accent);
    } else if (segmentLevel === goal) {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, rgba(goalColor, 0.14), rgba(goalColor, 0.85));
    } else {
      fillRoundedRect(ctx, segmentX, y, segmentWidth, height, height / 2, 'rgba(255, 255, 255, 0.10)');
    }
  }
}

// Jobb oldali blokk: „SZINT” felirat, alatta a nagy szám a rang színével és halvány fénnyel.
function drawLevelNumber(ctx, level, centerX, layout, accent, maxWidth) {
  drawSpacedText(ctx, 'SZINT', centerX, layout.numberCaption, {
    font: `900 30px ${DISPLAY_FONT}`,
    color: 'rgba(255, 255, 255, 0.72)',
    spacing: 8,
    align: 'center',
  });
  const text = formatNumber(level);
  const fit = fitTextToWidth(ctx, text, {
    maxWidth,
    baseSize: layout.numberSize,
    minSize: 90,
    weight: 900,
    fontFamily: DISPLAY_FONT,
  });
  ctx.save();
  ctx.font = fit.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText(text);
  const baseline = layout.numberMid + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  ctx.shadowColor = rgba(accent, 0.55);
  ctx.shadowBlur = 36;
  ctx.fillStyle = accent;
  ctx.fillText(text, centerX, baseline);
  ctx.shadowBlur = 0;
  ctx.fillText(text, centerX, baseline);
  ctx.restore();
}

// A szintlépés- és a /rank kártya közös váza (a hívó vágja le a lekerekített sarkokat): háttér és sötétítés,
// a rang színű fények, bal oldalt az avatar, jobb oldalt elválasztó, „SZINT” és a nagy szám. A háttér
// alapból a közös sötét hangulat; a /rank a megvásárolt kártyatémát rajzolja ide. Visszaadja a középső
// szövegoszlop bal szélét és szélességét.
function drawLevelCardFrame(ctx, {
  layout, level, accent, avatarImage, displayName, userId, decorations, drawBackground = drawAmbientBackground,
  seasonDecor = false,
}) {
  const { height } = layout;
  drawBackground(ctx, WIDTH, height);
  // Sötétítés: a háttér csak hangulat, a kiemelőszín a rangé.
  ctx.fillStyle = 'rgba(6, 10, 22, 0.48)';
  ctx.fillRect(0, 0, WIDTH, height);
  // Télen halvány hópelyhek a háttérben (seasonDecor.js); a /rank saját témája ezt nem kéri.
  if (seasonDecor) drawSeasonDecor(ctx, WIDTH, height);

  const numberWidth = 220;
  const numberCenterX = WIDTH - PADDING - numberWidth / 2;
  const avatarCx = PADDING + 10 + layout.avatarSize / 2;
  const avatarCy = height / 2;
  drawGlow(ctx, numberCenterX, layout.numberMid, layout.glowRadius, accent, layout.glow, WIDTH, height);
  drawGlow(ctx, avatarCx, avatarCy, 220, accent, layout.glow * 0.7, WIDTH, height);

  drawDecoratedAvatar(ctx, avatarCx, avatarCy, layout.avatarSize, {
    avatarImage, displayName, userId, decorations, accent,
  });

  // Vékony elválasztó a szöveg és a szám között.
  const dividerX = WIDTH - PADDING - numberWidth - 24;
  const divider = ctx.createLinearGradient(0, 40, 0, height - 40);
  divider.addColorStop(0, 'rgba(255, 255, 255, 0)');
  divider.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
  divider.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = divider;
  ctx.fillRect(dividerX, 40, 2, height - 80);
  drawLevelNumber(ctx, level, numberCenterX, layout, accent, numberWidth - 20);

  const textX = avatarCx + layout.avatarSize / 2 + 48;
  return { textX, textWidth: dividerX - 36 - textX };
}

async function renderLevelUpCard({
  level,
  displayName,
  userId,
  avatarImage = null,
  decorations = null,
  milestone = false,
  newRank = false,
  reward = null,
  tier = null,
  next = null,
}) {
  ensureDisplayFont();
  const layout = milestone ? LAYOUTS.milestone : LAYOUTS.normal;
  const { height } = layout;
  const accent = tier?.color || DEFAULT_ACCENT;

  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  ctx.save();
  drawRoundedRect(ctx, 0, 0, WIDTH, height, 26);
  ctx.clip();
  const { textX, textWidth } = drawLevelCardFrame(ctx, {
    layout, level, accent, avatarImage, displayName, userId, decorations, seasonDecor: true,
  });

  if (milestone) {
    // Mérföldkőnél a rang színe a kártya alján is végigfut.
    const bar = ctx.createLinearGradient(0, 0, WIDTH, 0);
    bar.addColorStop(0, rgba(accent, 0));
    bar.addColorStop(0.5, rgba(accent, 0.95));
    bar.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = bar;
    ctx.fillRect(0, height - 5, WIDTH, 5);
  }

  const label = milestone ? (newRank ? 'ÚJ RANG' : 'MÉRFÖLDKŐ') : 'SZINTLÉPÉS';
  drawSpacedText(ctx, label, textX, layout.label, {
    font: `900 ${milestone ? 34 : 32}px ${DISPLAY_FONT}`,
    color: accent,
    spacing: 4,
  });
  drawName(ctx, displayName, textX, layout.name, textWidth, layout.nameSize);
  drawReward(ctx, reward, textX, layout.reward);
  // Mérföldkő után a következő cél mindig 5 szintre van, ezt nem írjuk ki külön.
  drawNextGoal(ctx, next, textX, layout.next, textWidth, { showRemaining: !milestone });
  if (layout.track && next) {
    drawTrack(ctx, textX, layout.track, textWidth, {
      level,
      blockStart: next.blockStart,
      goal: next.level,
    }, accent, next.tier?.color || '#ffffff');
  }

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  renderLevelUpCard,
  // A /rank kártya ugyanebből az alapból épül.
  WIDTH,
  DEFAULT_ACCENT,
  DISPLAY_FONT,
  ensureDisplayFont,
  rgba,
  drawSpacedText,
  drawName,
  drawLevelCardFrame,
};

  },
  "src/services/seasonDecor.js": function (module, exports, require, __filename, __dirname, process) {
// Téli-karácsonyi hangulat a boton (a tulajdonos kérése, 2026-11-16: „A cs2hun discord botra is ráférne egy ilyen”), a
// weboldallal (website/public/boot.js) és a CS2 szerverrel (game-server/plugin/CS2HUN/SeasonCalendar.cs) azonos napokon:
// november 15. és január 6. között, magyar idő szerint, három szakaszban (novemberben tél, december 1-től karácsony,
// dec. 27-től új év). Igényes, nem zsúfolt: a bot állapotsora és a nyilvános képes kártyák háttere kap egy halvány
// hópehely-mintát és jégkék fényt; a szöveg ugyanolyan olvasható marad. A /rank kártya (saját téma, saját szín) nem változik.
//
// SEASON_THEME: auto (a naptár szerint; alap), on (mindig, kipróbáláshoz), off (soha).

// A modul a weboldal kártyaszerkesztőjének böngészős csomagjába is bekerül (website/public/card-renderer.js): ott nincs
// process, a beállítás ilyenkor üres (auto).
function envMode() {
  return typeof process !== 'undefined' && process.env ? process.env.SEASON_THEME : undefined;
}

// A weboldal jégkékje (website/public/season.css: --frost, --frost-2).
const FROST = '#d9edff';
const FROST_2 = '#a9d3ff';

function hungaryDate(date) {
  // Magyar naptári nap (nyári időszámítással is helyes), az Intl időzóna-adatbázisával.
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', month: 'numeric', day: 'numeric' })
    .formatToParts(date);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { month: pick('month'), day: pick('day') };
}

// null (nincs téli hangulat), 'winter' (nov. 15–30.), 'xmas' (dec. 1–26.) vagy 'newyear' (dec. 27. – jan. 6.).
function seasonPhase(date = new Date(), mode = envMode()) {
  const setting = String(mode ?? '').trim().toLowerCase();
  if (setting === 'off') return null;
  const { month, day } = hungaryDate(date);
  let phase = null;
  if (month === 11 && day >= 15) phase = 'winter';
  else if (month === 12 && day <= 26) phase = 'xmas';
  else if ((month === 12 && day >= 27) || (month === 1 && day <= 6)) phase = 'newyear';
  if (!phase && (setting === 'on' || setting === 'xmas')) phase = 'winter';
  return phase;
}

// A bot állapotsora szakaszonként. Csak az alap állapotszöveget cseréli: ha a BOT_STATUS_TEXT-ben saját szöveg van, az marad.
const STATUS_TEXT = Object.freeze({
  winter: '❄️ Téli szezon · cs2hun.hu',
  xmas: '🎄 Boldog karácsonyt! · cs2hun.hu',
  newyear: '🎆 Boldog új évet! · cs2hun.hu',
});

function seasonalStatusText(baseText, defaultText, date = new Date(), mode = envMode()) {
  if (!baseText || baseText !== defaultText) return baseText;
  const phase = seasonPhase(date, mode);
  return phase ? STATUS_TEXT[phase] : baseText;
}

// Determinisztikus álvéletlen (mindig ugyanaz a minta ugyanarra a méretre: a kártyák nem „villognak”, a próbák stabilak).
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Hatágú hópehely vonalakból (a nagyobbaknak kis ágai is vannak), mint a weboldal hópehely-jele. Az ágak egyetlen útvonal,
// egyszerre húzva: így a középpontban az átfedések nem világosodnak ki (egy-egy ág külön húzva ott fényes pöttyöt adna).
function drawFlake(ctx, x, y, radius, alpha) {
  ctx.save();
  ctx.strokeStyle = `rgba(217, 237, 255, ${alpha})`;
  // Legalább 1,25 képpont: az 1 képpontos vonalakat a rajzoló vékony vonalként húzza, és a metszéspontjukban halmozza a
  // fényt (a pehely közepe kivilágosodna); a vastagabb vonal egyetlen, egyenletes folt.
  ctx.lineWidth = Math.max(1.25, radius / 6);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx * radius, y + dy * radius);
    if (radius >= 7) {
      // Két kis ág az ág kétharmadánál, ±45°-ban kifelé.
      const bx = x + dx * radius * 0.58;
      const by = y + dy * radius * 0.58;
      const branch = radius * 0.3;
      for (const turn of [-Math.PI / 4, Math.PI / 4]) {
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(angle + turn) * branch, by + Math.sin(angle + turn) * branch);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

// A kártya hátterére (a háttér után, a tartalom előtt): felül halvány jégkék dér, és szórt, kis hópelyhek és pöttyök. A
// sűrűség a területtel arányos, a pelyhek halványak, így a szöveg alatt sem zavarnak.
function drawWinterOverlay(ctx, width, height, { strength = 1 } = {}) {
  ctx.save();
  const frost = ctx.createLinearGradient(0, 0, 0, Math.min(height, 260));
  frost.addColorStop(0, `rgba(169, 211, 255, ${0.13 * strength})`);
  frost.addColorStop(1, 'rgba(169, 211, 255, 0)');
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, Math.min(height, 260));

  const random = mulberry32(width * 7919 + height * 104729);
  const flakes = Math.max(10, Math.round((width * height) / 26000));
  const placed = [];
  for (let i = 0; i < flakes; i += 1) {
    const big = random() < 0.28;
    const radius = big ? 6 + random() * 6 : 2.5 + random() * 3;
    const alpha = (big ? 0.10 + random() * 0.12 : 0.12 + random() * 0.16) * strength;
    // A pelyhek nem fedik egymást (az egymásra eső pelyhek fényes csomót adnának): néhány próbálkozásból az első szabad hely.
    let spot = null;
    for (let attempt = 0; attempt < 8 && !spot; attempt += 1) {
      const x = random() * width;
      // Felül sűrűbb (mintha onnan hullana), lefelé ritkul.
      const y = (random() ** 1.6) * height;
      if (placed.every((other) => Math.hypot(other.x - x, other.y - y) > other.radius + radius + 6)) spot = { x, y };
    }
    if (!spot) continue;
    placed.push({ ...spot, radius });
    const { x, y } = spot;
    if (radius < 3.4) {
      ctx.fillStyle = `rgba(217, 237, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawFlake(ctx, x, y, radius, alpha);
    }
  }
  ctx.restore();
}

// A hívók ezt használják: ha most nincs téli hangulat, nem rajzol semmit.
function drawSeasonDecor(ctx, width, height, options = {}) {
  const phase = options.phase === undefined ? seasonPhase(options.date) : options.phase;
  if (!phase) return false;
  drawWinterOverlay(ctx, width, height, options);
  return true;
}

module.exports = {
  FROST,
  FROST_2,
  STATUS_TEXT,
  seasonPhase,
  seasonalStatusText,
  drawWinterOverlay,
  drawSeasonDecor,
};

  },
  "src/services/leaderboardCard.js": function (module, exports, require, __filename, __dirname, process) {
const { createCanvas, loadImage } = require("shim:canvas");
const { fetchWithTimeout } = require("src/services/asyncUtils.js");
const { drawSeasonDecor } = require("src/services/seasonDecor.js");

const IMAGE_FONT = '"DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const IMAGE_HEADING_FONT = '"DejaVu Sans", "Arial Black", "Arial", sans-serif';
const IMAGE_NAME_FONT = '"Noto Sans", "DejaVu Sans", "Arial", sans-serif';
const IMAGE_TEXT = '#eef4ff';
const IMAGE_MUTED = '#b7c7e8';
const IMAGE_ROW_FILL = 'rgba(18, 31, 55, 0.84)';
const IMAGE_ROW_STROKE = 'rgba(172, 206, 255, 0.13)';

const avatarCache = new Map();

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, width, height, radius, fill, stroke = null) {
  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawGlowText(ctx, text, x, y, options = {}) {
  if (!text) return;
  ctx.save();
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.font = options.font ?? `700 20px ${IMAGE_HEADING_FONT}`;

  if (options.shadowColor) {
    ctx.fillStyle = options.shadowColor;
    ctx.fillText(text, x + (options.shadowOffsetX ?? 1), y + (options.shadowOffsetY ?? 2));
  }

  if (options.glowColor) {
    ctx.fillStyle = options.glowColor;
    ctx.globalAlpha = options.glowAlpha ?? 0.9;
    ctx.filter = `blur(${options.glowBlur ?? 2}px)`;
    ctx.fillText(text, x, y);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = options.fillStyle ?? IMAGE_TEXT;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// A hu-HU alapból csak 5 jegytől tagol („1320”, de „12 840”), ami egy kártyán belül
// következetlen; az 'always' minden ezres csoportot szóközzel választ el.
const NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { useGrouping: 'always' });

function formatNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return NUMBER_FORMAT.format(value);
}

function normalizeDisplayName(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFKC')
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁯﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeDisplayCandidate(value) {
  const normalized = normalizeDisplayName(value);
  if (!normalized) {
    return '';
  }

  const withoutDecorativeGlyphs = normalized
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}️]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (/[\p{L}\p{N}]/u.test(withoutDecorativeGlyphs)) {
    return withoutDecorativeGlyphs;
  }

  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}

function pickCompactDisplayName(...candidates) {
  const valid = candidates
    .map((candidate) => sanitizeDisplayCandidate(candidate))
    .filter(Boolean);
  if (!valid.length) return '';
  return valid.reduce((shortest, current) => {
    const shortestLen = Array.from(shortest).length;
    const currentLen = Array.from(current).length;
    return currentLen < shortestLen ? current : shortest;
  });
}

function pickDisplayName(...candidates) {
  return pickCompactDisplayName(...candidates);
}

function truncateToWidth(ctx, text, maxWidth, options = {}) {
  if (!text) return '';

  const restoreFont = ctx.font;
  if (options.font) {
    ctx.font = options.font;
  }

  if (ctx.measureText(text).width <= maxWidth) {
    if (options.font) {
      ctx.font = restoreFont;
    }
    return text;
  }

  let characters = Array.from(String(text));
  while (characters.length > 1 && ctx.measureText(`${characters.join('').trimEnd()}…`).width > maxWidth) {
    characters.pop();
  }

  if (options.font) {
    ctx.font = restoreFont;
  }
  return `${characters.join('').trimEnd()}…`;
}

function fitTextToWidth(ctx, text, options = {}) {
  const {
    maxWidth,
    baseSize = 18,
    minSize = 12,
    weight = 700,
    fontFamily = IMAGE_FONT,
  } = options;
  const content = String(text ?? '');
  let fontSize = baseSize;
  let font = `${weight} ${fontSize}px ${fontFamily}`;
  ctx.font = font;
  let width = ctx.measureText(content).width;

  while (fontSize > minSize && width > maxWidth) {
    fontSize -= 1;
    font = `${weight} ${fontSize}px ${fontFamily}`;
    ctx.font = font;
    width = ctx.measureText(content).width;
  }

  return {
    text: content,
    font,
    fontSize,
    width,
  };
}

function hashString(value) {
  const text = String(value ?? '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash) + text.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function getInitials(label) {
  const words = String(label ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return '?';
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  }
  return `${Array.from(words[0])[0] ?? ''}${Array.from(words[1])[0] ?? ''}`.toUpperCase();
}

function formatFallbackUserLabel(userId) {
  if (!userId) return 'Ismeretlen felhasználó';
  const trimmed = String(userId).trim();
  if (trimmed.length <= 8) return `Felhasználó | ${trimmed}`;
  return `Felhasználó | ${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function chunkArray(list, size) {
  const chunks = [];
  for (let index = 0; index < list.length; index += size) {
    chunks.push(list.slice(index, index + size));
  }
  return chunks;
}

async function fetchImage(url, timeoutMs) {
  if (!url) return null;
  const response = await fetchWithTimeout(
    url,
    {},
    timeoutMs,
    `Leaderboard avatar letoltes: ${url}`,
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return loadImage(buffer);
}

async function loadAvatarImage(url, timeoutMs = 10000) {
  if (!url) return null;
  const cached = avatarCache.get(url);
  if (cached) {
    return cached instanceof Promise ? cached : Promise.resolve(cached);
  }

  const promise = fetchImage(url, timeoutMs)
    .catch(() => null)
    .then((image) => {
      // Sikertelen letöltést nem jegyzünk meg, különben egy átmeneti hiba után a kép sosem jelenne meg.
      if (image) {
        avatarCache.set(url, image);
      } else {
        avatarCache.delete(url);
      }
      return image;
    });

  avatarCache.set(url, promise);
  return promise;
}

function drawCapsule(ctx, x, y, width, height, colors, label, options = {}) {
  const radius = height / 2;
  const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(1, colors[1]);
  if (options.shadowColor) {
    ctx.save();
    ctx.shadowColor = options.shadowColor;
    ctx.shadowBlur = options.shadowBlur ?? 16;
    ctx.shadowOffsetY = options.shadowOffsetY ?? 4;
    fillRoundedRect(ctx, x, y, width, height, radius, gradient, options.stroke ?? 'rgba(255,255,255,0.1)');
    ctx.restore();
  } else {
    fillRoundedRect(ctx, x, y, width, height, radius, gradient, options.stroke ?? 'rgba(255,255,255,0.1)');
  }

  ctx.save();
  drawRoundedRect(ctx, x, y, width, height, radius);
  ctx.clip();
  const highlightHeight = Math.max(12, Math.round(height * 0.5));
  const highlight = ctx.createLinearGradient(x, y, x, y + highlightHeight);
  highlight.addColorStop(0, 'rgba(255,255,255,0.22)');
  highlight.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = highlight;
  ctx.fillRect(x + 1, y + 1, width - 2, highlightHeight);
  ctx.restore();

  ctx.save();
  ctx.font = `${options.weight ?? 700} ${options.fontSize ?? 15}px ${IMAGE_HEADING_FONT}`;
  ctx.fillStyle = options.color ?? '#07111f';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, y + height / 2 + 0.5);
  ctx.restore();
}

function getAvatarPalette(seed) {
  const palettes = [
    ['#5eead4', '#2563eb'],
    ['#93c5fd', '#7c3aed'],
    ['#67e8f9', '#1d4ed8'],
    ['#a5b4fc', '#2563eb'],
    ['#f0abfc', '#7c3aed'],
  ];
  return palettes[hashString(seed) % palettes.length];
}

// Valódi kör: a drawRoundedRect quadratic sarkai size/2 sugárnál nem kört, hanem „squircle”-t adnak.
function drawCirclePath(ctx, centerX, centerY, radius) {
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.closePath();
}

function drawAvatar(ctx, x, y, size, image, fallbackLabel, seed) {
  const radius = size / 2;
  const [from, to] = getAvatarPalette(seed);
  const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);

  ctx.save();
  ctx.shadowColor = 'rgba(5, 10, 20, 0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  drawCirclePath(ctx, x + radius, y + radius, radius);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  if (image) {
    ctx.save();
    drawCirclePath(ctx, x + radius, y + radius, radius);
    ctx.clip();
    ctx.drawImage(image, x, y, size, size);
    ctx.restore();
  } else {
    ctx.save();
    ctx.font = `700 ${Math.round(size * 0.34)}px ${IMAGE_HEADING_FONT}`;
    ctx.fillStyle = '#f8fbff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(fallbackLabel), x + radius, y + radius + 1);
    ctx.restore();
  }
}

function drawAmbientBackground(ctx, width, height) {
  const gradient = ctx.createLinearGradient(-width * 0.15, -height * 0.2, width * 1.05, height * 1.15);
  gradient.addColorStop(0, '#0a1220');
  gradient.addColorStop(0.28, '#0f223a');
  gradient.addColorStop(0.55, '#1a3a5a');
  gradient.addColorStop(0.78, '#2d2d6b');
  gradient.addColorStop(1, '#3f1f5d');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const horizon = ctx.createLinearGradient(0, height * 0.48, 0, height * 0.9);
  horizon.addColorStop(0, 'rgba(0, 0, 0, 0)');
  horizon.addColorStop(0.5, 'rgba(100, 180, 255, 0.12)');
  horizon.addColorStop(1, 'rgba(140, 110, 255, 0.20)');
  ctx.fillStyle = horizon;
  ctx.fillRect(0, height * 0.35, width, height * 0.65);

  const auroraLeft = ctx.createRadialGradient(width * 0.22, height * 0.2, 20, width * 0.22, height * 0.2, 320);
  auroraLeft.addColorStop(0, 'rgba(100, 220, 255, 0.16)');
  auroraLeft.addColorStop(0.6, 'rgba(120, 160, 255, 0.10)');
  auroraLeft.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = auroraLeft;
  ctx.fillRect(0, 0, width, height);

  const auroraRight = ctx.createRadialGradient(width * 0.78, height * 0.14, 24, width * 0.78, height * 0.14, 280);
  auroraRight.addColorStop(0, 'rgba(170, 120, 255, 0.15)');
  auroraRight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = auroraRight;
  ctx.fillRect(0, 0, width, height);

  const bokehColors = [
    'rgba(143, 211, 255, 0.08)',
    'rgba(181, 155, 255, 0.07)',
    'rgba(95, 240, 209, 0.06)',
  ];
  const bokehSeeds = [
    [width * 0.18, height * 0.16, 78],
    [width * 0.56, height * 0.12, 64],
    [width * 0.84, height * 0.28, 86],
    [width * 0.34, height * 0.76, 92],
  ];
  bokehSeeds.forEach(([cx, cy, radius], index) => {
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    glow.addColorStop(0, bokehColors[index % bokehColors.length]);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  });

  ctx.save();
  ctx.strokeStyle = 'rgba(120, 190, 255, 0.06)';
  ctx.lineWidth = 1;
  for (let line = -height; line < width; line += 56) {
    ctx.beginPath();
    ctx.moveTo(line, 0);
    ctx.lineTo(line + height, height);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  for (let y = 0; y < height; y += 6) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();
}

function getRankPalette(rank) {
  if (rank === 1) {
    return {
      card: ['#6b5017', '#cfa43c'],
      accent: '#ffe39a',
      badge: ['#fff2bf', '#d6a52e'],
    };
  }
  if (rank === 2) {
    return {
      card: ['#33455f', '#93a8c6'],
      accent: '#eff6ff',
      badge: ['#eef3fb', '#a9b8cc'],
    };
  }
  if (rank === 3) {
    return {
      card: ['#63362a', '#cb815d'],
      accent: '#ffe4d6',
      badge: ['#ffd8c7', '#d17a52'],
    };
  }
  return {
    card: ['#142844', '#27497c'],
    accent: '#dbeafe',
    badge: ['#c7ddff', '#4f7bff'],
  };
}

// --- Közös rangsor-kártya (toplista, kredit rangsor, heti XP, meghívó toplista) ---------------
// A Discord a képet kb. 550 px szélesre kicsinyíti, ezért a kártya 1100 px széles (pontosan fele),
// legfeljebb ~700 px magas, és minden felirat legalább 22 px-es (a képernyőn ~11 px).

const LIST_IMAGE_WIDTH = 1100;
const LIST_PADDING = 28;
const LIST_OUTER_RADIUS = 26;
const LIST_HEADER_HEIGHT = 84;
const LIST_HEADER_GAP = 16;
const LIST_ROW_HEIGHT = 98;
const LIST_ROW_GAP = 12;
const LIST_COLUMN_GAP = 18;
const LIST_ROW_RADIUS = 20;
const LIST_EMPTY_HEIGHT = 220;
const LIST_AVATAR_SIZE = 60;
const RANK_CHIP_FONT = `800 26px ${IMAGE_HEADING_FONT}`;
const HEADER_PILL_FONT = `700 24px ${IMAGE_FONT}`;
const HEADER_PILL_HEIGHT = 46;

// A számokat millió felett rövidítjük („355,8 Mrd”), különben egy sorba nem férnek ki olvashatóan.
const COMPACT_NUMBER_FORMAT = new Intl.NumberFormat('hu-HU', { notation: 'compact', maximumFractionDigits: 1 });

function formatCompactNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return Math.abs(value) >= 1_000_000 ? COMPACT_NUMBER_FORMAT.format(value) : formatNumber(Math.round(value));
}

// Egy oldalon minden chip egyforma széles (a leghosszabb helyezéshez igazítva), különben a
// „#10” sorában az avatar és a név elcsúszna a többihez képest.
function measureRankChipWidth(ctx, ranks) {
  ctx.font = RANK_CHIP_FONT;
  const widest = Math.max(0, ...ranks.map((rank) => ctx.measureText(`#${rank}`).width));
  return Math.max(64, Math.round(widest) + 26);
}

function drawRankChip(ctx, x, midY, rank, podiumPalette, width) {
  const label = `#${rank}`;
  const height = 42;
  if (podiumPalette) {
    drawCapsule(ctx, x, midY - height / 2, width, height, podiumPalette.badge, label, {
      color: '#08111f',
      fontSize: 26,
      weight: 800,
      stroke: 'rgba(255,255,255,0.22)',
    });
    return;
  }
  // A 4. helytől visszafogott, sötét chip: ne versenyezzen a dobogósokkal.
  fillRoundedRect(ctx, x, midY - height / 2, width, height, height / 2, 'rgba(59, 130, 246, 0.14)', 'rgba(147, 197, 253, 0.30)');
  ctx.save();
  ctx.font = RANK_CHIP_FONT;
  ctx.fillStyle = '#cfe0ff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, midY + 1);
  ctx.restore();
}

function drawRankedRow(ctx, entry, x, y, width, avatarImage, chipWidth) {
  const podiumPalette = entry.rank <= 3 ? getRankPalette(entry.rank) : null;
  const midY = y + LIST_ROW_HEIGHT / 2;
  const hasSub = Boolean(entry.subText);
  const topLineY = hasSub ? y + 36 : midY;
  const bottomLineY = y + 70;

  ctx.save();
  ctx.shadowColor = 'rgba(6, 10, 26, 0.22)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  fillRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS, IMAGE_ROW_FILL, podiumPalette ? null : IMAGE_ROW_STROKE);
  ctx.restore();

  const rowGloss = ctx.createLinearGradient(x, y, x, y + LIST_ROW_HEIGHT);
  rowGloss.addColorStop(0, 'rgba(255,255,255,0.06)');
  rowGloss.addColorStop(0.45, 'rgba(255,255,255,0.02)');
  rowGloss.addColorStop(1, 'rgba(255,255,255,0)');
  fillRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS, rowGloss);

  if (podiumPalette) {
    // Dobogós sor: halvány színezés és érem-színű keret, a sor saját lekerekítésén belül.
    ctx.save();
    drawRoundedRect(ctx, x, y, width, LIST_ROW_HEIGHT, LIST_ROW_RADIUS);
    ctx.clip();
    const rowOverlay = ctx.createLinearGradient(x, y, x + width, y);
    rowOverlay.addColorStop(0, `${podiumPalette.card[1]}26`);
    rowOverlay.addColorStop(0.6, `${podiumPalette.card[1]}08`);
    rowOverlay.addColorStop(1, `${podiumPalette.card[1]}00`);
    ctx.fillStyle = rowOverlay;
    ctx.fillRect(x, y, width, LIST_ROW_HEIGHT);
    ctx.restore();

    const rowStroke = ctx.createLinearGradient(x, y, x + width, y);
    rowStroke.addColorStop(0, `${podiumPalette.badge[0]}bb`);
    rowStroke.addColorStop(1, `${podiumPalette.badge[1]}55`);
    ctx.save();
    drawRoundedRect(ctx, x + 0.75, y + 0.75, width - 1.5, LIST_ROW_HEIGHT - 1.5, LIST_ROW_RADIUS);
    ctx.strokeStyle = rowStroke;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  const chipX = x + 16;
  drawRankChip(ctx, chipX, midY, entry.rank, podiumPalette, chipWidth);

  // Avatar: a vásárolt fény mögé, a keret elé kerül; keret nélkül a dobogósok érem-gyűrűt kapnak.
  const avatarSize = LIST_AVATAR_SIZE;
  const avatarRadius = avatarSize / 2;
  const avatarX = chipX + chipWidth + 14;
  const avatarY = midY - avatarRadius;
  const avatarCenterX = avatarX + avatarRadius;
  const decorations = entry.decorations ?? null;
  if (decorations?.glowId) {
    // Késleltetett require: a rankCard nagy modul, és csak díszes avatarnál kell.
    require("src/rankCard.js").drawAvatarDecorations(ctx, avatarCenterX, midY, avatarRadius, decorations, 'behind');
  }
  drawAvatar(ctx, avatarX, avatarY, avatarSize, avatarImage, entry.name, entry.userId);
  if (podiumPalette && !decorations?.frameId) {
    const ring = ctx.createLinearGradient(avatarX, avatarY, avatarX + avatarSize, avatarY + avatarSize);
    ring.addColorStop(0, podiumPalette.badge[0]);
    ring.addColorStop(1, podiumPalette.badge[1]);
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = ring;
    drawCirclePath(ctx, avatarCenterX, midY, avatarRadius + 4);
    ctx.stroke();
    ctx.restore();
  }
  if (decorations?.frameId) {
    require("src/rankCard.js").drawAvatarDecorations(ctx, avatarCenterX, midY, avatarRadius, decorations, 'front');
  }

  // Jobb oldali érték nagyban; ha van soronként eltérő címke, alatta kisebben.
  const rightX = x + width - 18;
  const valueFont = `800 32px ${IMAGE_HEADING_FONT}`;
  const labelFont = `600 22px ${IMAGE_FONT}`;
  ctx.font = valueFont;
  const valueWidth = ctx.measureText(entry.valueText).width;
  ctx.font = labelFont;
  const labelWidth = entry.valueLabel ? ctx.measureText(entry.valueLabel).width : 0;
  const rightBlockWidth = Math.max(valueWidth, labelWidth);
  const valueY = entry.valueLabel ? y + 36 : midY;

  drawGlowText(ctx, entry.valueText, rightX, valueY, {
    font: valueFont,
    fillStyle: entry.valueColor ?? (podiumPalette ? podiumPalette.accent : IMAGE_TEXT),
    shadowColor: 'rgba(6, 10, 26, 0.4)',
    shadowOffsetX: 1,
    shadowOffsetY: 2,
    align: 'right',
    baseline: 'middle',
  });
  if (entry.valueLabel) {
    ctx.save();
    ctx.font = labelFont;
    ctx.fillStyle = IMAGE_MUTED;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(entry.valueLabel, rightX, bottomLineY);
    ctx.restore();
  }

  // Név és alcím: annyi helyet kapnak, amennyi a jobb blokk előtt marad; előbb kisebb betű, aztán „…”.
  const textX = avatarX + avatarSize + 14;
  const textMaxWidth = Math.max(80, rightX - rightBlockWidth - 16 - textX);
  const nameFit = fitTextToWidth(ctx, entry.name, {
    maxWidth: textMaxWidth,
    baseSize: 30,
    minSize: 25,
    weight: 800,
    fontFamily: IMAGE_NAME_FONT,
  });
  const nameText = truncateToWidth(ctx, entry.name, textMaxWidth, { font: nameFit.font });
  drawGlowText(ctx, nameText, textX, topLineY, {
    font: nameFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.42)',
    shadowOffsetX: 0.8,
    shadowOffsetY: 1.5,
    align: 'left',
    baseline: 'middle',
  });

  if (hasSub) {
    ctx.save();
    ctx.font = `600 22px ${IMAGE_FONT}`;
    ctx.fillStyle = entry.subColor ?? IMAGE_MUTED;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateToWidth(ctx, entry.subText, textMaxWidth), textX, bottomLineY);
    ctx.restore();
  }
}

// Az a y, ahová 'middle' alapvonallal rajzolva a szöveg tényleges tintája (ékezettől a g/p száráig)
// pont midY köré esik; a betűtípus 'middle'-je az em-dobozt középre igazítja, nem a látható betűket.
function inkMiddleY(ctx, text, font, midY) {
  ctx.save();
  ctx.font = font;
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(text);
  ctx.restore();
  return midY + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
}

function drawHeaderPill(ctx, label, x, midY, align = 'left') {
  ctx.save();
  ctx.font = HEADER_PILL_FONT;
  const width = Math.round(ctx.measureText(label).width) + 36;
  const pillX = align === 'right' ? x - width : x;
  fillRoundedRect(ctx, pillX, midY - HEADER_PILL_HEIGHT / 2, width, HEADER_PILL_HEIGHT, HEADER_PILL_HEIGHT / 2, 'rgba(12, 21, 38, 0.66)', 'rgba(180, 210, 255, 0.22)');
  ctx.fillStyle = IMAGE_TEXT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + width / 2, inkMiddleY(ctx, label, HEADER_PILL_FONT, midY));
  ctx.restore();
  return { x: pillX, width };
}

// Közös kártyafejléc: középen nagy cím, balra és jobbra egy-egy opcionális címke. A cím kisebb betűre
// vált (majd „…”), ha a címkék mellett nem férne el. A cím és a címkék látható szövege egy középvonalon ül.
function drawCardHeader(ctx, {
  title,
  leftLabel = null,
  rightLabel = null,
  contentX,
  contentWidth,
  midY,
  baseSize = 52,
  minSize = 36,
}) {
  const contentRight = contentX + contentWidth;
  const left = leftLabel ? drawHeaderPill(ctx, leftLabel, contentX, midY, 'left') : { width: 0 };
  const right = rightLabel ? drawHeaderPill(ctx, rightLabel, contentRight, midY, 'right') : { width: 0 };
  const sideSpace = Math.max(left.width, right.width) + 20;
  const maxWidth = contentWidth - sideSpace * 2;
  const titleFit = fitTextToWidth(ctx, title, {
    maxWidth,
    baseSize,
    minSize,
    weight: 800,
    fontFamily: IMAGE_HEADING_FONT,
  });
  const titleText = truncateToWidth(ctx, title, maxWidth, { font: titleFit.font });
  drawGlowText(ctx, titleText, contentX + contentWidth / 2, inkMiddleY(ctx, titleText, titleFit.font, midY), {
    font: titleFit.font,
    fillStyle: IMAGE_TEXT,
    shadowColor: 'rgba(6, 10, 26, 0.6)',
    shadowOffsetX: 1,
    shadowOffsetY: 3,
    glowColor: 'rgba(120, 210, 255, 0.16)',
    glowBlur: 2,
    align: 'center',
    baseline: 'middle',
  });
}

// Egységes rangsor-kártya: középen nagy cím, jobbra az oldalszám (vagy időszak),
// alatta két oszlopos sorlista (4 bejegyzésig egy oszlop). Bejegyzés: { rank, userId, name, avatarUrl,
// avatarImage?, decorations?, subText?, subColor?, valueText, valueLabel?, valueColor? }.
async function renderRankedListCard({
  title,
  pillLabel = null,
  entries = [],
  emptyText = 'Még nincs megjeleníthető adat.',
  emptyHint = null,
}) {
  const contentX = LIST_PADDING;
  const contentWidth = LIST_IMAGE_WIDTH - LIST_PADDING * 2;
  const contentRight = contentX + contentWidth;
  const listColumnCount = entries.length > 4 ? 2 : 1;
  const listRows = Math.ceil(entries.length / listColumnCount);
  const listHeight = entries.length
    ? listRows * LIST_ROW_HEIGHT + Math.max(0, listRows - 1) * LIST_ROW_GAP
    : LIST_EMPTY_HEIGHT;
  const listColumnWidth = listColumnCount > 1
    ? Math.floor((contentWidth - LIST_COLUMN_GAP) / 2)
    : contentWidth;
  const imageHeight = LIST_PADDING * 2 + LIST_HEADER_HEIGHT + LIST_HEADER_GAP + listHeight;

  const canvas = createCanvas(LIST_IMAGE_WIDTH, imageHeight);
  const ctx = canvas.getContext('2d');

  ctx.save();
  drawRoundedRect(ctx, 0, 0, LIST_IMAGE_WIDTH, imageHeight, LIST_OUTER_RADIUS);
  ctx.clip();

  drawAmbientBackground(ctx, LIST_IMAGE_WIDTH, imageHeight);
  const ambientSpot = ctx.createRadialGradient(LIST_IMAGE_WIDTH / 2, 40, 30, LIST_IMAGE_WIDTH / 2, 40, 360);
  ambientSpot.addColorStop(0, 'rgba(111, 216, 255, 0.10)');
  ambientSpot.addColorStop(1, 'rgba(111, 216, 255, 0)');
  ctx.fillStyle = ambientSpot;
  ctx.fillRect(0, 0, LIST_IMAGE_WIDTH, imageHeight);
  // Télen halvány hópelyhek a háttérben (seasonDecor.js).
  drawSeasonDecor(ctx, LIST_IMAGE_WIDTH, imageHeight);

  // --- Fejléc: középen cím, jobbra oldalszám ---
  const headerMidY = LIST_PADDING + LIST_HEADER_HEIGHT / 2;
  drawCardHeader(ctx, {
    title,
    rightLabel: pillLabel,
    contentX,
    contentWidth,
    midY: headerMidY,
  });

  const listTop = LIST_PADDING + LIST_HEADER_HEIGHT + LIST_HEADER_GAP;

  if (!entries.length) {
    fillRoundedRect(ctx, contentX, listTop, contentWidth, LIST_EMPTY_HEIGHT, LIST_ROW_RADIUS, IMAGE_ROW_FILL, IMAGE_ROW_STROKE);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const emptyMid = listTop + LIST_EMPTY_HEIGHT / 2;
    const emptyFit = fitTextToWidth(ctx, emptyText, {
      maxWidth: contentWidth - 80,
      baseSize: 34,
      minSize: 26,
      weight: 800,
      fontFamily: IMAGE_HEADING_FONT,
    });
    ctx.font = emptyFit.font;
    ctx.fillStyle = IMAGE_TEXT;
    ctx.fillText(truncateToWidth(ctx, emptyText, contentWidth - 80), contentX + contentWidth / 2, emptyHint ? emptyMid - 22 : emptyMid);
    if (emptyHint) {
      ctx.font = `600 24px ${IMAGE_FONT}`;
      ctx.fillStyle = IMAGE_MUTED;
      ctx.fillText(truncateToWidth(ctx, emptyHint, contentWidth - 80), contentX + contentWidth / 2, emptyMid + 28);
    }
    ctx.restore();
    ctx.restore();
    return canvas.encode('png');
  }

  const avatarUrls = [...new Set(entries.filter((entry) => !entry.avatarImage).map((entry) => entry.avatarUrl).filter(Boolean))];
  const avatarMap = new Map(await Promise.all(avatarUrls.map(async (url) => [url, await loadAvatarImage(url)])));

  const chipWidth = measureRankChipWidth(ctx, entries.map((entry) => entry.rank));
  entries.forEach((entry, index) => {
    const columnIndex = listColumnCount > 1 ? index % listColumnCount : 0;
    const rowIndex = listColumnCount > 1 ? Math.floor(index / listColumnCount) : index;
    // A jobb oszlop a maradék pixelt is megkapja, hogy a jobb szél pontosan a fejléccel egy vonalban legyen.
    const rowX = contentX + columnIndex * (listColumnWidth + LIST_COLUMN_GAP);
    const rowWidth = columnIndex === listColumnCount - 1 ? contentRight - rowX : listColumnWidth;
    const rowY = listTop + rowIndex * (LIST_ROW_HEIGHT + LIST_ROW_GAP);
    const avatarImage = entry.avatarImage ?? avatarMap.get(entry.avatarUrl) ?? null;
    drawRankedRow(ctx, entry, rowX, rowY, rowWidth, avatarImage, chipWidth);
  });

  ctx.restore();
  return canvas.encode('png');
}

module.exports = {
  IMAGE_FONT,
  IMAGE_HEADING_FONT,
  IMAGE_NAME_FONT,
  IMAGE_TEXT,
  IMAGE_MUTED,
  IMAGE_ROW_FILL,
  IMAGE_ROW_STROKE,
  drawRoundedRect,
  fillRoundedRect,
  drawCirclePath,
  drawGlowText,
  formatNumber,
  normalizeDisplayName,
  sanitizeDisplayCandidate,
  pickDisplayName,
  pickCompactDisplayName,
  truncateToWidth,
  fitTextToWidth,
  hashString,
  getInitials,
  formatFallbackUserLabel,
  chunkArray,
  loadAvatarImage,
  drawCapsule,
  drawAvatar,
  drawAmbientBackground,
  drawCardHeader,
  renderRankedListCard,
  drawRankedRow,
  measureRankChipWidth,
  LIST_ROW_HEIGHT,
  LIST_ROW_GAP,
  LIST_COLUMN_GAP,
  LIST_ROW_RADIUS,
  formatCompactNumber,
  getAvatarPalette,
  getRankPalette,
};

  }
  };

  var process = { env: {}, cwd: function () { return '/'; }, platform: 'browser' };
  function dirnameOf(id) { var i = id.lastIndexOf('/'); return i > 0 ? id.slice(0, i) : '.'; }
  var shims = {
    'shim:canvas': {
      createCanvas: function (w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
      loadImage: function (src) {
        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.decoding = 'async';
          img.onload = function () { resolve(img); };
          img.onerror = function () { reject(new Error('A kép nem tölthető be.')); };
          img.src = src;
        });
      },
      GlobalFonts: {
        has: function () { return true; },
        registerFromPath: function () { return false; },
        register: function () { return null; },
        loadFontsFromDir: function () { return 0; }
      }
    },
    'shim:fs': {
      existsSync: function () { return false; },
      readFileSync: function () { throw new Error('Fájlrendszer nincs a böngészőben.'); }
    },
    'shim:path': {
      join: function () { return Array.prototype.join.call(arguments, '/'); },
      resolve: function () { return Array.prototype.join.call(arguments, '/'); },
      dirname: dirnameOf,
      basename: function (p) { return String(p).split('/').pop(); },
      sep: '/'
    }
  };
  var cache = {};
  function req(id) {
    if (shims[id]) return shims[id];
    if (cache[id]) return cache[id].exports;
    var module = { exports: {} };
    cache[id] = module;
    defs[id].call(module.exports, module, module.exports, req, id, dirnameOf(id), process);
    return module.exports;
  }

  var card = req("src/rankCard.js");
  var accent = req('src/services/cardAccent.js');
  var base = req('src/services/leaderboardCard.js');
  window.CS2RankCard = {
    version: "40b2c2db89ce",
    width: card.RANK_CARD_WIDTH,
    height: card.RANK_CARD_HEIGHT,
    drawRankCard: card.drawRankCard,
    drawThemeBackground: card.drawThemeBackground,
    drawDefaultBackground: base.drawAmbientBackground,
    drawAvatar: base.drawAvatar,
    getThemeById: card.getThemeById,
    drawAvatarDecorations: card.drawAvatarDecorations,
    normalizeAccentColor: accent.normalizeAccentColor,
    isReadableAccentColor: accent.isReadableAccentColor
  };
})();
