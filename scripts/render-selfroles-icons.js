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
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OUTPUT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ASSET_DIR, 'emojis');
const SIZE = 128;
// A hivatalos 32×32-es ikon méretei 4-szeresen: külső keret 0,58-tól, belső lap 1,87-től.
const TILE = { outerInset: 2.3, outerRadius: 7, innerInset: 7.5, innerRadius: 3.7, frame: '#f1efef' };
// fire: a panel csíkjának tűznarancsa.
const COLORS = { green: '#2e9e4f', fire: '#f26b1d', rush: '#d8333f', premier: '#7a3df0', wingman: '#f2b705' };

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

// Rush (2026-11-29, a CS2 3v3 módja: a tornyok elfoglalása): vastag fehér bástyatorony a Rush pirosán. `scale`: a 256 px-es
// változat a rang ikonjához (a Discord a rangikont legfeljebb 64 px-en mutatja, de nagyobb forrásból élesebb).
async function renderRush(scale = 1) {
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawTile(ctx, COLORS.rush, (c) => {
    c.shadowColor = 'rgba(70,0,8,0.5)';
    c.shadowBlur = 5;
    c.shadowOffsetY = 3;
    c.fillStyle = '#ffffff';
    // Pártázat: három fog, alatta a mellvéd.
    for (const x of [35, 57, 79]) {
      c.beginPath();
      c.roundRect(x, 27, 14, 15, 2);
      c.fill();
    }
    c.beginPath();
    c.roundRect(33, 40, 62, 13, 2);
    c.fill();
    // A torony teste (lefelé kicsit szélesedik) és a talapzat.
    c.beginPath();
    c.moveTo(40, 52);
    c.lineTo(88, 52);
    c.lineTo(91, 96);
    c.lineTo(37, 96);
    c.closePath();
    c.fill();
    c.beginPath();
    c.roundRect(30, 93, 68, 11, 3);
    c.fill();
    // Kapu: a csempe színével kivágva, íves tetővel.
    c.shadowColor = 'transparent';
    c.fillStyle = COLORS.rush;
    c.beginPath();
    c.moveTo(56, 96);
    c.lineTo(56, 80);
    c.arc(64, 80, 8, Math.PI, 0);
    c.lineTo(72, 96);
    c.closePath();
    c.fill();
  });
  return canvas;
}

// Premier (2026-11-30, a tulajdonos kérése: komoly, éles, de a CS2-től ne térjen el): a játék Premier-értékelésének táblája
// (ferde lap, bal oldalt két átlós csíkkal) fehéren, a régi Premier-ikon lilájának mélyebb, élénkebb változatán.
async function renderPremier(scale = 1) {
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  // Ferde lap: `left` az alsó bal sarok, `width` a vízszintes vastagsága; a teteje `slant`-tal jobbra tolva.
  const slant = 18;
  const plate = (c, left, width) => {
    c.beginPath();
    c.moveTo(left + slant, 38);
    c.lineTo(left + slant + width, 38);
    c.lineTo(left + width, 90);
    c.lineTo(left, 90);
    c.closePath();
    c.fill();
  };
  drawTile(ctx, COLORS.premier, (c) => {
    c.shadowColor = 'rgba(25,0,60,0.55)';
    c.shadowBlur = 5;
    c.shadowOffsetY = 3;
    c.fillStyle = '#ffffff';
    // Két keskeny csík, utánuk a széles tábla – ugyanazzal a dőléssel.
    plate(c, 15, 8);
    plate(c, 28, 8);
    plate(c, 41, 56);
  });
  return canvas;
}

// Szárnysegéd (2026-11-30, a tulajdonos kérése: a régi nem tetszett, de a CS2-től ne térjen el): a játék Szárnysegéd-ikonjának két
// katonája (a régi emoji képéből kivágva, élsimítva: assets/emojis/source/wingman-figures.png) feketén a Szárnysegéd sárgáján.
async function renderWingman(scale = 1) {
  const figures = await loadImage(path.join(ASSET_DIR, 'emojis', 'source', 'wingman-figures.png'));
  const tinted = createCanvas(figures.width, figures.height);
  const tctx = tinted.getContext('2d');
  tctx.drawImage(figures, 0, 0);
  tctx.globalCompositeOperation = 'source-in';
  tctx.fillStyle = '#111111';
  tctx.fillRect(0, 0, tinted.width, tinted.height);
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawTile(ctx, COLORS.wingman, (c) => {
    const box = { x: 10, y: 17, width: 108, height: 94 };
    const fit = Math.min(box.width / figures.width, box.height / figures.height);
    const width = figures.width * fit;
    const height = figures.height * fit;
    c.imageSmoothingQuality = 'high';
    c.drawImage(tinted, box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
  });
  return canvas;
}

const ICONS = {
  'rangok-prime': renderPrime,
  'rangok-frissitesek': renderUpdates,
  'rangok-rush': renderRush,
  'rangok-premier': renderPremier,
  'rangok-wingman': renderWingman,
};

// A Rush 256 px-es ikonja (szerver-emoji és rangikon, services/lfgModeSetup.js) az src/ alatt van, mert a telepítés csak az src/
// mappát tölti fel a szerverre. Csak alapértelmezett kimenetnél íródik oda.
const SRC_ICONS = {
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'rush-icon-256.png')]: () => renderRush(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'premier-icon-256.png')]: () => renderPremier(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'wingman-icon-256.png')]: () => renderWingman(2),
};

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const [name, render] of Object.entries(ICONS)) {
    const canvas = await render();
    const png = await canvas.encode('png');
    fs.writeFileSync(path.join(OUTPUT_DIR, `${name}.png`), png);
    console.log(`Kész: ${name}.png (${Math.round(png.length / 1024)} KB)`);
  }
  for (const [file, render] of Object.entries(SRC_ICONS)) {
    const target = process.argv[2] ? path.join(OUTPUT_DIR, path.basename(file)) : file;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const png = await (await render()).encode('png');
    fs.writeFileSync(target, png);
    console.log(`Kész: ${path.basename(target)} (${Math.round(png.length / 1024)} KB)`);
  }
}

main().catch((error) => {
  console.error(`Az ikonok renderelése sikertelen: ${error.message}`);
  process.exitCode = 1;
});
