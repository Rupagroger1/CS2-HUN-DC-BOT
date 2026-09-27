// A rangválasztó panel fejlécképének előállítása: `node scripts/render-selfroles-banner.js [kimenet.png]`
// Alapértelmezett kimenet: assets/selfroles-banner.png, a bot ezt a kész képet küldi a panelbe.
//
// Fejlesztői gépen futtatandó, nem a szerveren: az SVG-k futásidejű rajzolása az éles (Linux) szerveren
// natív összeomlást okozott (2026-09-27), a statikus képnek pedig amúgy sincs változó tartalma.
//
// A kép a szerver saját bannerére épül (assets/branding/server-banner.png, a Discord-szerver bannere
// 2026-09-27-i állapotában), így a panel ugyanazt az arculatot viszi: Dust2, balra a T-ügynök tűzben, jobbra
// a CT-ügynök kék energiában. A banner középső „DISCORD.GG CS2HUN” feliratát erős, lágy szélű elmosással és
// sötétítéssel a háttérbe olvasztjuk, a helyére a banner stílusában kerül a cím (dőlt Exo 2, piros–fehér–zöld
// kitöltés, mint a „CS2HUN”), az alcím és a vektoros rangjelvények sora (Silver → Gold Nova → Legendary
// Eagle → Global Elite, assets/ranks: a játékból kinyert SVG-k).
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const SOURCE_PATH = path.join(ASSET_DIR, 'branding', 'server-banner.png');
const RANK_DIR = path.join(ASSET_DIR, 'ranks');
const OUTPUT_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ASSET_DIR, 'selfroles-banner.png');
const FONT = '"Exo 2 Italic", "DejaVu Sans", "Arial Black", sans-serif';
const LADDER_FILES = ['skillgroup1.svg', 'skillgroup7.svg', 'skillgroup15.svg', 'skillgroup18.svg'];

// Kivágás a forrásbannerből (1536×864): a teljes szélesség, a fejek fölött kezdve.
const CROP_Y = 120;
const HEIGHT = 600;
// A forrásbanner régi feliratát fedő terület (a kivágáson belül), az elmosás és a sötétítés ereje.
const OLD_TEXT_BOX = { x: 290, y: 150, w: 960, h: 390, radius: 60 };
const CLEANUP = { blur: 90, feather: 55, darken: 0.55 };
const LAYOUT = {
  centerX: 768,
  titleSize: 124,
  titleBaseline: 300,
  subtitleSize: 44,
  subtitleBaseline: 372,
  emblemWidth: 144,
  emblemGap: 18,
  emblemTop: 410,
};

function registerFonts() {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'Exo2-Italic.ttf'), 'Exo 2 Italic');
}

// A betűfájl változtatható vastagságú: a vastagságot a „wght” tengely adja meg.
function setFont(ctx, weight, size) {
  ctx.fontVariationSettings = `"wght" ${weight}`;
  ctx.font = `${weight} ${size}px ${FONT}`;
}

// Az SVG a gyökérelem width/height értékével raszterizálódik: átírjuk a kívánt pixelméretre, így a vektor
// eleve a végső felbontásban rajzolódik ki (nagyítás és elmosódás nélkül).
async function loadSvgAtWidth(file, pixelWidth) {
  const source = fs.readFileSync(path.join(RANK_DIR, file), 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(source)[1].trim().split(/[\s,]+/).map(Number);
  const pixelHeight = Math.round(pixelWidth * (viewBox[3] / viewBox[2]));
  const sized = source
    .replace(/(<svg\b[^>]*?)\swidth="[^"]*"/, '$1')
    .replace(/(<svg\b[^>]*?)\sheight="[^"]*"/, '$1')
    .replace(/<svg\b/, `<svg width="${pixelWidth}" height="${pixelHeight}"`);
  return loadImage(Buffer.from(sized));
}

// Lágy szélű maszk a régi felirat területére (egy lekerekített téglalap, maga is elmosva).
function createOldTextMask(width, height) {
  const mask = createCanvas(width, height);
  const mctx = mask.getContext('2d');
  mctx.filter = `blur(${CLEANUP.feather}px)`;
  mctx.fillStyle = '#000';
  mctx.beginPath();
  mctx.roundRect(OLD_TEXT_BOX.x, OLD_TEXT_BOX.y, OLD_TEXT_BOX.w, OLD_TEXT_BOX.h, OLD_TEXT_BOX.radius);
  mctx.fill();
  return mask;
}

// A régi felirat helyén a kép erősen elmosott és sötétített változata: a betűformák eltűnnek, csak lágy
// színes derengés marad, amely előtt az új cím jól olvasható.
function hideOldText(ctx, canvas) {
  const mask = createOldTextMask(canvas.width, canvas.height);

  const blurred = createCanvas(canvas.width, canvas.height);
  const bctx = blurred.getContext('2d');
  bctx.filter = `blur(${CLEANUP.blur}px)`;
  bctx.drawImage(canvas, 0, 0);
  bctx.filter = 'none';
  bctx.globalCompositeOperation = 'destination-in';
  bctx.drawImage(mask, 0, 0);
  ctx.drawImage(blurred, 0, 0);

  const shade = createCanvas(canvas.width, canvas.height);
  const sctx = shade.getContext('2d');
  sctx.fillStyle = `rgba(8, 10, 20, ${CLEANUP.darken})`;
  sctx.fillRect(0, 0, canvas.width, canvas.height);
  sctx.globalCompositeOperation = 'destination-in';
  sctx.drawImage(mask, 0, 0);
  ctx.drawImage(shade, 0, 0);
}

// A cím a banner „CS2HUN” feliratának stílusában: dőlt, piros–fehér–zöld kitöltés, fényes felső csillanás,
// sötét körvonal és mély árnyék.
function drawTitle(ctx, width, height) {
  const title = 'RANGVÁLASZTÓ';
  const { centerX, titleSize: size, titleBaseline: baseline } = LAYOUT;
  const capTop = baseline - size * 0.72;

  ctx.save();
  setFont(ctx, 900, size);
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 8;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#0b0d14';
  ctx.strokeText(title, centerX, baseline);
  ctx.restore();

  const layer = createCanvas(width, height);
  const lctx = layer.getContext('2d');
  setFont(lctx, 900, size);
  lctx.textAlign = 'center';
  const tricolor = lctx.createLinearGradient(0, capTop, 0, baseline);
  tricolor.addColorStop(0, '#ff3b4a');
  tricolor.addColorStop(0.3, '#e8243a');
  tricolor.addColorStop(0.36, '#ffffff');
  tricolor.addColorStop(0.64, '#f2f2f2');
  tricolor.addColorStop(0.7, '#3fcf5f');
  tricolor.addColorStop(1, '#17913a');
  lctx.fillStyle = tricolor;
  lctx.fillText(title, centerX, baseline);
  // A csillanás és az alsó árnyalás csak a betűkre kerül (source-atop).
  lctx.globalCompositeOperation = 'source-atop';
  const gloss = lctx.createLinearGradient(0, capTop, 0, capTop + size * 0.3);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  lctx.fillStyle = gloss;
  lctx.fillRect(0, capTop - 10, width, size * 0.3 + 10);
  const base = lctx.createLinearGradient(0, baseline - size * 0.2, 0, baseline + 4);
  base.addColorStop(0, 'rgba(0, 0, 0, 0)');
  base.addColorStop(1, 'rgba(0, 40, 10, 0.35)');
  lctx.fillStyle = base;
  lctx.fillRect(0, baseline - size * 0.2, width, size * 0.2 + 6);
  ctx.drawImage(layer, 0, 0);
}

function drawSubtitle(ctx) {
  const subtitle = 'JÁTÉKMÓDOK · RANGOK · ÉRTESÍTÉSEK';
  ctx.save();
  setFont(ctx, 800, LAYOUT.subtitleSize);
  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 16;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#0b0d14';
  ctx.strokeText(subtitle, LAYOUT.centerX, LAYOUT.subtitleBaseline);
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(subtitle, LAYOUT.centerX, LAYOUT.subtitleBaseline);
  ctx.restore();
}

async function drawRankRow(ctx) {
  const { emblemWidth, emblemGap, emblemTop, centerX } = LAYOUT;
  const images = await Promise.all(LADDER_FILES.map((file) => loadSvgAtWidth(file, emblemWidth)));
  const total = images.length * emblemWidth + (images.length - 1) * emblemGap;
  images.forEach((image, index) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(image, centerX - total / 2 + index * (emblemWidth + emblemGap), emblemTop);
    ctx.restore();
  });
}

async function renderSelfRolesBanner() {
  registerFonts();
  const source = await loadImage(fs.readFileSync(SOURCE_PATH));
  const width = source.width;
  const canvas = createCanvas(width, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, CROP_Y, width, HEIGHT, 0, 0, width, HEIGHT);
  hideOldText(ctx, canvas);
  drawTitle(ctx, width, HEIGHT);
  drawSubtitle(ctx);
  await drawRankRow(ctx);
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
