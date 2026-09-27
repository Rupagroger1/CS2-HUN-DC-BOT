// A rangválasztó panel saját kategória-ikonjainak előállítása: `node scripts/render-selfroles-icons.js [mappa]`
// Alapértelmezett kimenet: assets/emojis/*.png (128×128). A bot ezeket saját (alkalmazás-) emojiként tölti fel.
//
// A panelen az emojik kb. 20 px-esek: minden jel vastag, egyszerű forma, amely a csempét kitölti.
//
// Mindkét ikon ugyanaz a csempe, mint a játék Versengő-ikonja (a panel Játékmódok-ikonja): a hivatalos SVG
// arányai szerint törtfehér keret, enyhén lekerekített sarkok, lapos kitöltés, a jel a közepén. (A Versengő
// rang a szerver saját Global Elite emojiját használja.)
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OUTPUT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ASSET_DIR, 'emojis');
const SIZE = 128;
// A hivatalos 32×32-es ikon méretei 4-szeresen: külső keret 0,58-tól, belső lap 1,87-től.
const TILE = { outerInset: 2.3, outerRadius: 7, innerInset: 7.5, innerRadius: 3.7, frame: '#f1efef' };
// fire: a panel csíkjának tűznarancsa.
const COLORS = { green: '#2e9e4f', fire: '#f26b1d' };

function roundedSquare(ctx, inset, radius) {
  ctx.beginPath();
  ctx.roundRect(inset, inset, SIZE - inset * 2, SIZE - inset * 2, radius);
}

// Csempe: törtfehér keretlap, rajta a lapos színes belső lap; a jel a belső lapra vágva kerül rá.
function drawTile(ctx, color, drawMark) {
  ctx.save();
  roundedSquare(ctx, TILE.outerInset, TILE.outerRadius);
  ctx.fillStyle = TILE.frame;
  ctx.fill();
  roundedSquare(ctx, TILE.innerInset, TILE.innerRadius);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.clip();
  drawMark(ctx);
  ctx.restore();
}

// Prime: zöld csempe, vastag, lekerekített fehér pipa.
async function renderPrime() {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  drawTile(ctx, COLORS.green, (c) => {
    c.shadowColor = 'rgba(0,40,10,0.55)';
    c.shadowBlur = 6;
    c.shadowOffsetY = 3;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 17;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(36, 66);
    c.lineTo(56, 86);
    c.lineTo(93, 44);
    c.stroke();
  });
  return canvas;
}

// CS2-frissítések: vastag fehér harang (a kategória lényege a ping) a panel csíkjának tűznarancsán. A széles
// CS-logó 20 px-en olvashatatlanul apró volt, a világosabb hivatalos narancson pedig kevés a fehér kontrasztja.
async function renderUpdates() {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  drawTile(ctx, COLORS.fire, (c) => {
    c.shadowColor = 'rgba(80,20,0,0.5)';
    c.shadowBlur = 4;
    c.shadowOffsetY = 3;
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.moveTo(64, 30);
    c.bezierCurveTo(44, 30, 38, 47, 38, 62);
    c.lineTo(38, 74);
    c.bezierCurveTo(38, 80, 32, 85, 27, 89);
    c.lineTo(101, 89);
    c.bezierCurveTo(96, 85, 90, 80, 90, 74);
    c.lineTo(90, 62);
    c.bezierCurveTo(90, 47, 84, 30, 64, 30);
    c.closePath();
    c.fill();
    c.beginPath();
    c.roundRect(24, 86, 80, 11, 5.5);
    c.fill();
    c.beginPath();
    c.arc(64, 103, 9, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.arc(64, 27, 6.5, 0, Math.PI * 2);
    c.fill();
  });
  return canvas;
}

const ICONS = {
  'rangok-prime': renderPrime,
  'rangok-frissitesek': renderUpdates,
};

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const [name, render] of Object.entries(ICONS)) {
    const canvas = await render();
    const png = await canvas.encode('png');
    fs.writeFileSync(path.join(OUTPUT_DIR, `${name}.png`), png);
    console.log(`Kész: ${name}.png (${Math.round(png.length / 1024)} KB)`);
  }
}

main().catch((error) => {
  console.error(`Az ikonok renderelése sikertelen: ${error.message}`);
  process.exitCode = 1;
});
