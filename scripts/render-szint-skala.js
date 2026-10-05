// A SZINT-skála képe a bejelentéshez: `node scripts/render-szint-skala.js [kimenet.png]`
// Alapértelmezett kimenet: assets/szint-skala.png.
//
// Tíz lépcsőzetesen emelkedő oszlop: tetején a SZINT-rang száma a rang saját színében (mint a szerver
// rangikonjain), benne a mérföldkő-jutalom kreditben (progression.js, így mindig a valódi összeg). A háttér és a
// cím az „Éjszakai bevetés” bannerek családjából való.
//
// Fejlesztői gépen futtatandó, nem a szerveren. 1536×640-es logikai koordinátában készül, SCALE-szeres
// felbontásban, determinisztikusan; a szemcse csak a hátteret éri.
const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

dotenv.config({ path: path.join(__dirname, '..', '.env') });
const { calculateProfileLevelReward } = require('../src/progression');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OUTPUT_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ASSET_DIR, 'szint-skala.png');
const FONT = 'Saira Condensed';
const W = 1536;
const H = 640;
const SCALE = 2;

// A SZINT-rangok színe a szerveren (levelRoles.js rang-ID-i alapján lekérve, 2026-10-03).
const TIERS = [
  [5, '#ffffff'],
  [10, '#1abc9c'],
  [15, '#2ecc71'],
  [20, '#3498db'],
  [25, '#9b59b6'],
  [30, '#e91e63'],
  [35, '#f1c40f'],
  [40, '#e67e22'],
  [45, '#e74c3c'],
  [50, '#ff0004'],
];

const LAYOUT = {
  marginX: 64,
  gap: 16,
  floor: 600,
  minBar: 118,
  maxBar: 372,
  titleX: 66,
  titleBaseline: 108,
  titleSize: 84,
  skew: 0.16,
  numberSize: 84,
  labelSize: 30,
  rewardSize: 38,
  unitSize: 24,
};

const px = (value) => value * SCALE;
const blur = (value) => `blur(${px(value)}px)`;
const saira = (size) => `900 ${size}px "${FONT}"`;
// Szóközzel tagolva, mint a bot kártyáin (a 4 jegyűeket is: 5 620).
const formatCredits = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function layer() {
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  return [canvas, ctx];
}

function put(ctx, canvas) {
  ctx.drawImage(canvas, 0, 0, canvas.width / SCALE, canvas.height / SCALE);
}

function linear(ctx, x0, y0, x1, y1, stops) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function radial(ctx, x, y, r, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function rgba(hex, alpha) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function roundedTopRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

function drawBackground(ctx) {
  ctx.fillStyle = linear(ctx, 0, 0, W, H, [[0, '#07080d'], [0.6, '#0b0a0d'], [1, '#160b06']]);
  ctx.fillRect(0, 0, W, H);
  // Halvány ferde csíkok, mint a bannereken.
  const random = seeded(9);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 12; i += 1) {
    const x = 380 + random() * 1300;
    const w = 2 + random() * 20;
    ctx.fillStyle = `rgba(255,${110 + Math.floor(random() * 60)},30,${0.025 + random() * 0.06})`;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + w, 0);
    ctx.lineTo(x + w - 0.42 * H, H);
    ctx.lineTo(x - 0.42 * H, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // Meleg derengés a legmagasabb szintek mögött.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = radial(ctx, 1320, 260, 620, [[0, 'rgba(255,90,30,0.30)'], [0.5, 'rgba(255,70,20,0.10)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawGrain(ctx) {
  const random = seeded(3);
  const [grain, gctx] = layer();
  const image = gctx.createImageData(W * SCALE, H * SCALE);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = Math.floor(random() * 255);
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = 255;
  }
  gctx.putImageData(image, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.04;
  put(ctx, grain);
  ctx.restore();
}

// Krómhatású, dőlt cím (a bannerek címének kisebb változata).
function drawTitle(ctx, text) {
  const { titleX: x, titleBaseline: baseline, titleSize: size, skew } = LAYOUT;
  const [title, tctx] = layer();
  tctx.font = saira(size);
  tctx.letterSpacing = '2px';
  const metrics = tctx.measureText(text);
  const top = baseline - metrics.actualBoundingBoxAscent;
  tctx.save();
  tctx.translate(x, 0);
  tctx.transform(1, 0, -skew, 1, skew * baseline, 0);
  tctx.fillStyle = linear(tctx, 0, top, 0, baseline, [[0, '#ffffff'], [0.5, '#ffffff'], [0.58, '#eef2f8'], [1, '#cfd8e6']]);
  tctx.fillText(text, 0, baseline);
  tctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = px(24);
  ctx.shadowOffsetY = px(8);
  put(ctx, title);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = blur(22);
  ctx.globalAlpha = 0.5;
  const [glow, gctx] = layer();
  put(gctx, title);
  gctx.globalCompositeOperation = 'source-in';
  gctx.fillStyle = '#ff7a1a';
  gctx.fillRect(0, 0, W, H);
  put(ctx, glow);
  ctx.restore();
  put(ctx, title);
}

function columns() {
  const { marginX, gap, floor, minBar, maxBar } = LAYOUT;
  const width = (W - 2 * marginX - gap * (TIERS.length - 1)) / TIERS.length;
  return TIERS.map(([level, color], index) => {
    const t = index / (TIERS.length - 1);
    const height = minBar + (maxBar - minBar) * t;
    return {
      level,
      color,
      reward: calculateProfileLevelReward(level),
      x: marginX + index * (width + gap),
      y: floor - height,
      w: width,
      h: height,
    };
  });
}

function fitFont(ctx, text, size, maxWidth) {
  let fontSize = size;
  ctx.font = saira(fontSize);
  while (ctx.measureText(text).width > maxWidth && fontSize > 20) {
    fontSize -= 1;
    ctx.font = saira(fontSize);
  }
  return fontSize;
}

function drawBars(ctx, cols) {
  for (const col of cols) {
    const { x, y, w, h, color } = col;
    // Oszlop: sötét üveg a rang színével átfuttatva, felül a legerősebben.
    ctx.save();
    roundedTopRect(ctx, x, y, w, h, 10);
    ctx.fillStyle = '#0f1118';
    ctx.fill();
    ctx.fillStyle = linear(ctx, 0, y, 0, y + h, [[0, rgba(color, 0.34)], [0.55, rgba(color, 0.12)], [1, rgba(color, 0.03)]]);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(color, 0.35);
    ctx.stroke();
    ctx.restore();
    // Izzó felső él.
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = px(16);
    ctx.fillStyle = color;
    roundedTopRect(ctx, x, y, w, 6, 3);
    ctx.fill();
    ctx.restore();
  }
}

function drawLabels(ctx, cols) {
  const { numberSize, labelSize, rewardSize, unitSize } = LAYOUT;
  ctx.save();
  ctx.textAlign = 'center';
  for (const col of cols) {
    const cx = col.x + col.w / 2;
    // A rang száma a rang színében, finom saját fénnyel; alatta a „SZINT” felirat.
    ctx.font = saira(numberSize);
    ctx.letterSpacing = '0px';
    ctx.shadowColor = rgba(col.color, 0.55);
    ctx.shadowBlur = px(14);
    ctx.fillStyle = col.color;
    ctx.fillText(String(col.level), cx, col.y - 48);
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = px(6);
    ctx.font = saira(labelSize);
    ctx.letterSpacing = '4px';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillText('SZINT', cx + 2, col.y - 16);

    // A jutalom az oszlop tetején.
    const reward = `+${formatCredits(col.reward)}`;
    ctx.letterSpacing = '0px';
    fitFont(ctx, reward, rewardSize, col.w - 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(reward, cx, col.y + 52);
    ctx.font = saira(unitSize);
    ctx.letterSpacing = '3px';
    ctx.fillStyle = rgba(col.color === '#ffffff' ? '#cfd8e6' : col.color, 0.9);
    ctx.fillText('KREDIT', cx + 1.5, col.y + 84);
  }
  ctx.restore();
}

async function render() {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), FONT);
  const [canvas, ctx] = layer();
  drawBackground(ctx);
  const cols = columns();
  drawBars(ctx, cols);
  // Padlóvonal és keretezés, majd szemcse – mindez csak a háttérre.
  ctx.fillStyle = linear(ctx, 0, 0, W, 0, [[0, 'rgba(255,255,255,0)'], [0.5, 'rgba(255,255,255,0.18)'], [1, 'rgba(255,255,255,0)']]);
  ctx.fillRect(0, LAYOUT.floor, W, 1.5);
  ctx.fillStyle = radial(ctx, W / 2, H / 2, 950, [[0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.55)']]);
  ctx.fillRect(0, 0, W, H);
  drawGrain(ctx);
  drawTitle(ctx, 'SZINT-SKÁLA');
  drawLabels(ctx, cols);
  return canvas.encode('png');
}

render()
  .then((png) => {
    fs.writeFileSync(OUTPUT_PATH, png);
    console.log(`Kész: ${path.relative(process.cwd(), OUTPUT_PATH)} (${Math.round(png.length / 1024)} KB)`);
  })
  .catch((error) => {
    console.error(`A SZINT-skála renderelése sikertelen: ${error.message}`);
    process.exitCode = 1;
  });
