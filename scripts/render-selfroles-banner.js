// A rangválasztó panel fejlécképének előállítása: `node scripts/render-selfroles-banner.js [kimenet.png]`
// Alapértelmezett kimenet: assets/selfroles-banner.png, a bot ezt a kész képet küldi a panelbe.
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képösszeállítás nehéz (elmosások, pixelenkénti
// színkulcsolás), a statikus képnek pedig amúgy sincs változó tartalma.
//
// A szerverbanner stílusát követi, de saját összeállítás hivatalos CS2-képekből (Steam-áruházi képek,
// assets/branding/cs2): középen Dust2 A, balra a T-csapat lángokban, jobbra a CT-csapat kék energiában,
// körben szikrák. A láng a játék egyik robbanásképéből színkulccsal kivágott valódi tűz, a kék energia
// ugyanez átszínezve. A cím dőlt, fehér Saira Condensed Black, meleg–hideg derengéssel és trikolór csíkkal.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const ART_DIR = path.join(ASSET_DIR, 'branding', 'cs2');
const OUTPUT_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ASSET_DIR, 'selfroles-banner.png');
const FONT = 'Saira Condensed';
const WIDTH = 1536;
const HEIGHT = 600;

const TITLE = 'RANGVÁLASZTÓ';
const SUBTITLE = 'JÁTÉKMÓDOK  ·  RANGOK  ·  ÉRTESÍTÉSEK';
const LAYOUT = {
  titleSize: 170,
  titleMaxWidth: 1010,
  titleBaseline: 322,
  titleSkew: 0.16,
  subtitleSize: 42,
  subtitleBaseline: 404,
  barWidth: 240,
  barHeight: 10,
};

function registerFonts() {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), FONT);
}

function loadArt(file) {
  return loadImage(fs.readFileSync(path.join(ART_DIR, file)));
}

// A játékképek csapatszín-címkéi (ikon + „CS2”/„Green”/„Blue” felirat) a fejek fölött vannak. Ahol a kivágásba
// belelógnak, a mellettük lévő falrészletet másoljuk rájuk lágy széllel (mint egy klónozó ecset).
const TAG_PATCHES = {
  't-csapat.jpg': [
    { x: 498, y: 150, w: 70, h: 112, dx: -64, dy: 0 },
    { x: 678, y: 212, w: 76, h: 44, dx: 0, dy: 20 },
  ],
  'ct-csapat.jpg': [
    { x: 1112, y: 150, w: 84, h: 60, dx: -80, dy: 0 },
    { x: 1398, y: 155, w: 72, h: 58, dx: -70, dy: 0 },
  ],
};

async function loadCleanArt(file) {
  const image = await loadArt(file);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const feather = 8;
  for (const patch of TAG_PATCHES[file] ?? []) {
    const pad = feather * 2;
    const piece = createCanvas(patch.w + pad * 2, patch.h + pad * 2);
    const pctx = piece.getContext('2d');
    pctx.drawImage(image, patch.x + patch.dx - pad, patch.y + patch.dy - pad, piece.width, piece.height, 0, 0, piece.width, piece.height);
    const mask = createCanvas(piece.width, piece.height);
    const mctx = mask.getContext('2d');
    mctx.filter = `blur(${feather / 2}px)`;
    mctx.fillStyle = '#000';
    mctx.fillRect(pad - feather / 2, pad - feather / 2, patch.w + feather, patch.h + feather);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.drawImage(mask, 0, 0);
    ctx.drawImage(piece, patch.x - pad, patch.y - pad);
  }
  return canvas;
}

// Determinisztikus véletlen, hogy minden futás ugyanazt a képet adja (és a panel ne frissüljön feleslegesen).
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function createLayer(width = WIDTH, height = HEIGHT) {
  const canvas = createCanvas(width, height);
  return [canvas, canvas.getContext('2d')];
}

function drawCrop(ctx, image, crop, dest, filter = 'none') {
  ctx.save();
  ctx.filter = filter;
  ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, dest.x, dest.y, dest.w, dest.h);
  ctx.restore();
}

// Vízszintes átúsztatás: a réteg x0 és x1 között fokozatosan eltűnik (fadeIn esetén előtűnik).
function fadeHorizontally(ctx, x0, x1, fadeIn) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const gradient = ctx.createLinearGradient(x0, 0, x1, 0);
  gradient.addColorStop(0, fadeIn ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
  gradient.addColorStop(1, fadeIn ? 'rgba(0,0,0,1)' : 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();
}

function tint(ctx, color, mode, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = mode;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();
}

function glow(ctx, x, y, radius, color, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = alpha;
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();
}

// A robbanás lángjai: a telítettebbre húzott képből csak a narancs pixelek maradnak (R jóval nagyobb, mint B),
// az ég és a falak eltűnnek; a kivágás széle lágyan elhalványul.
async function extractFire() {
  const source = await loadArt('robbanas.jpg');
  const crop = { x: 620, y: 0, w: 960, h: 640 };
  const [canvas, ctx] = createLayer(crop.w, crop.h);
  ctx.filter = 'contrast(1.7) saturate(2) brightness(0.85)';
  ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  ctx.filter = 'none';

  const imageData = ctx.getImageData(0, 0, crop.w, crop.h);
  const pixels = imageData.data;
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index];
    const blue = pixels[index + 2];
    const warmth = Math.min(1, Math.max(0, (red - blue - 90) / 90));
    const brightness = Math.min(1, Math.max(0, (red - 140) / 60));
    pixels[index + 3] = Math.round(255 * warmth * brightness);
  }
  ctx.putImageData(imageData, 0, 0);

  const short = Math.min(crop.w, crop.h);
  const edge = ctx.createRadialGradient(crop.w / 2, crop.h / 2, short * 0.25, crop.w / 2, crop.h / 2, short * 0.62);
  edge.addColorStop(0, 'rgba(0,0,0,1)');
  edge.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, crop.w, crop.h);
  return canvas;
}

function recolor(source, filter) {
  const [canvas, ctx] = createLayer(source.width, source.height);
  ctx.filter = filter;
  ctx.drawImage(source, 0, 0);
  return canvas;
}

// Szikrák és parázs: sűrűbben a kép szélén, befelé ritkulva; néhány nagyobb, elmosott pötty a mélységért.
function drawEmbers(ctx, { seed, count, x0, x1, colors, maxRadius, fromLeft }) {
  const random = seededRandom(seed);
  const pickX = (exponent) => {
    const t = random() ** exponent;
    return fromLeft ? x0 + (x1 - x0) * t : x1 - (x1 - x0) * t;
  };
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let index = 0; index < count; index += 1) {
    const x = pickX(1.8);
    const y = random() * HEIGHT;
    const radius = 0.7 + random() ** 4 * maxRadius;
    const color = colors[Math.floor(random() * colors.length)];
    ctx.globalAlpha = 0.45 + random() * 0.55;
    ctx.shadowColor = color;
    ctx.shadowBlur = 6 + radius * 3;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (random() < 0.25) {
      const length = radius * (2 + random() * 4);
      const angle = -Math.PI / 2 + (random() - 0.5) * 2.2;
      ctx.lineWidth = radius * 1.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let index = 0; index < 14; index += 1) {
    const x = pickX(1.5);
    const y = random() * HEIGHT;
    const radius = 6 + random() * 10;
    const color = colors[Math.floor(random() * colors.length)];
    ctx.globalAlpha = 0.18 + random() * 0.2;
    ctx.shadowBlur = radius * 2;
    ctx.shadowColor = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

async function drawBackground(ctx) {
  const [dust2, tTeam, ctTeam, fire] = await Promise.all([
    loadArt('dust2-a.jpg'),
    loadCleanArt('t-csapat.jpg'),
    loadCleanArt('ct-csapat.jpg'),
    extractFire(),
  ]);
  const energy = recolor(fire, 'hue-rotate(195deg) saturate(1.6) brightness(1.15)');

  // Közép: Dust2 A (az ablakkeret belseje), enyhe mélységélesség és meleg tónus.
  ctx.fillStyle = '#0a0b10';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawCrop(ctx, dust2, { x: 370, y: 222, w: 1180, h: 685 }, { x: 206, y: 0, w: 1124, h: 653 }, 'blur(2.5px) contrast(1.12) saturate(1.2) brightness(0.8)');
  tint(ctx, '#ff9a40', 'soft-light', 0.35);

  // Bal: két T-ügynök meleg fényben, a fejük fölött kb. 30 px levegővel (a jobb alsó logó kívül esik).
  const [tLayer, tCtx] = createLayer();
  drawCrop(tCtx, tTeam, { x: 300, y: 238, w: 600, h: 668 }, { x: -40, y: 0, w: 539, h: HEIGHT }, 'contrast(1.25) saturate(1.2) brightness(1.02)');
  tint(tCtx, '#ff6a10', 'overlay', 0.5);
  tint(tCtx, '#2a0a00', 'multiply', 0.25);
  fadeHorizontally(tCtx, 300, 490, false);
  ctx.drawImage(tLayer, 0, 0);

  // Jobb: két CT-ügynök hideg fényben.
  const [ctLayer, ctCtx] = createLayer();
  drawCrop(ctCtx, ctTeam, { x: 1040, y: 184, w: 780, h: 720 }, { x: 886, y: 0, w: 650, h: HEIGHT }, 'contrast(1.25) saturate(1.15) brightness(1.02)');
  tint(ctCtx, '#2a6bff', 'overlay', 0.55);
  tint(ctCtx, '#000a30', 'multiply', 0.25);
  fadeHorizontally(ctCtx, 896, 1060, true);
  ctx.drawImage(ctLayer, 0, 0);

  // Lángok a bal szélen, kék energia (tükrözve) a jobb szélen.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 1;
  ctx.drawImage(fire, -520, 230, 840, 560);
  ctx.globalAlpha = 0.75;
  ctx.drawImage(fire, -470, -210, 700, 466);
  ctx.translate(WIDTH, 0);
  ctx.scale(-1, 1);
  ctx.globalAlpha = 0.9;
  ctx.drawImage(energy, -520, 230, 840, 560);
  ctx.globalAlpha = 0.7;
  ctx.drawImage(energy, -470, -210, 700, 466);
  ctx.restore();

  glow(ctx, 40, 560, 420, 'rgba(255,120,30,1)', 0.45);
  glow(ctx, 1500, 40, 460, 'rgba(50,130,255,1)', 0.45);
  drawEmbers(ctx, { seed: 7, count: 170, x0: 0, x1: 760, colors: ['#ffb347', '#ff8a2a', '#ffd88a', '#ff5a10'], maxRadius: 3, fromLeft: true });
  drawEmbers(ctx, { seed: 11, count: 150, x0: 776, x1: WIDTH, colors: ['#8fd3ff', '#5ab0ff', '#d2eeff', '#4a78ff'], maxRadius: 2.6, fromLeft: false });

  // Lágy, széles sötétítés a cím mögött, és vignetta a széleken.
  ctx.save();
  ctx.translate(WIDTH / 2, 300);
  ctx.scale(1.9, 1);
  const scrim = ctx.createRadialGradient(0, 0, 20, 0, 0, 330);
  scrim.addColorStop(0, 'rgba(6,7,12,0.66)');
  scrim.addColorStop(0.6, 'rgba(6,7,12,0.42)');
  scrim.addColorStop(1, 'rgba(6,7,12,0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(-WIDTH, -HEIGHT, WIDTH * 2, HEIGHT * 2);
  ctx.restore();
  const vignette = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 380, WIDTH / 2, HEIGHT / 2, 950);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

// Dőlt, fehér cím: mély árnyék, mögötte balra narancs, jobbra kék elmosott derengés, a kitöltés lefelé
// enyhén ezüstös.
function drawTitle(ctx) {
  const { titleSize, titleMaxWidth, titleBaseline: baseline, titleSkew: skew } = LAYOUT;
  ctx.save();
  ctx.letterSpacing = '2px';
  let size = titleSize;
  ctx.font = `900 ${size}px "${FONT}"`;
  while (ctx.measureText(TITLE).width > titleMaxWidth && size > 60) {
    size -= 2;
    ctx.font = `900 ${size}px "${FONT}"`;
  }
  ctx.textAlign = 'center';
  const metrics = ctx.measureText(TITLE);
  const top = baseline - metrics.actualBoundingBoxAscent;
  ctx.translate(WIDTH / 2, 0);
  ctx.transform(1, 0, -skew, 1, skew * baseline, 0);

  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#000';
  ctx.fillText(TITLE, 0, baseline);
  ctx.shadowColor = 'transparent';

  const rim = ctx.createLinearGradient(-metrics.width / 2, 0, metrics.width / 2, 0);
  rim.addColorStop(0, 'rgba(255,125,35,1)');
  rim.addColorStop(0.5, 'rgba(255,255,255,0.25)');
  rim.addColorStop(1, 'rgba(70,150,255,1)');
  ctx.filter = 'blur(12px)';
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = rim;
  ctx.fillText(TITLE, 0, baseline);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;

  const fill = ctx.createLinearGradient(0, top, 0, baseline);
  fill.addColorStop(0, '#ffffff');
  fill.addColorStop(0.6, '#f3f5f9');
  fill.addColorStop(1, '#c8d0dc');
  ctx.fillStyle = fill;
  ctx.fillText(TITLE, 0, baseline);
  ctx.restore();
}

// Keskeny, dőlt piros–fehér–zöld csík a cím alatt.
function drawTricolorBar(ctx) {
  const { barWidth, barHeight, titleBaseline } = LAYOUT;
  const y = titleBaseline + 20;
  const gap = 6;
  const slant = 6;
  const segment = (barWidth - gap * 2) / 3;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 10;
  ['#e4263a', '#ffffff', '#2fa84f'].forEach((color, index) => {
    const x = WIDTH / 2 - barWidth / 2 + index * (segment + gap);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + slant, y);
    ctx.lineTo(x + segment + slant, y);
    ctx.lineTo(x + segment, y + barHeight);
    ctx.lineTo(x, y + barHeight);
    ctx.closePath();
    ctx.fill();
  });
  ctx.restore();
}

function drawSubtitle(ctx) {
  ctx.save();
  ctx.font = `900 ${LAYOUT.subtitleSize}px "${FONT}"`;
  ctx.letterSpacing = '8px';
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,1)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#ffffff';
  // Kétszer rajzolva az árnyék sűrűbb, így a világos háttérrészek előtt is olvasható.
  ctx.fillText(SUBTITLE, WIDTH / 2, LAYOUT.subtitleBaseline);
  ctx.fillText(SUBTITLE, WIDTH / 2, LAYOUT.subtitleBaseline);
  ctx.restore();
}

async function renderSelfRolesBanner() {
  registerFonts();
  const [canvas, ctx] = createLayer();
  await drawBackground(ctx);
  drawTitle(ctx);
  drawTricolorBar(ctx);
  drawSubtitle(ctx);
  return canvas.encode('png');
}

renderSelfRolesBanner()
  .then((png) => {
    fs.writeFileSync(OUTPUT_PATH, png);
    console.log(`Kész: ${path.relative(process.cwd(), OUTPUT_PATH)} (${Math.round(png.length / 1024)} KB)`);
  })
  .catch((error) => {
    console.error(`A banner renderelése sikertelen: ${error.message}`);
    process.exitCode = 1;
  });
