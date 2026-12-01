// A rangválasztó panel saját kategória-ikonjainak előállítása: `node scripts/render-selfroles-icons.js [mappa]`
// Alapértelmezett kimenet: assets/emojis/*.png (128×128). A bot ezeket saját (alkalmazás-) emojiként tölti fel.
//
// A panelen az emojik kb. 20 px-esek: minden jel vastag, egyszerű forma, amely a csempét kitölti.
//
// Minden ikon ugyanaz a csempe (a játék Versengő-ikonjának hivatalos SVG-je szerinti arányokkal): törtfehér keret, enyhén
// lekerekített sarkok, lapos kitöltés, a jel a közepén, alatta puha árnyék. 2026-12-01 óta a játékmódok mind ebben a családban
// vannak (Premier, Versengő, Szárnysegéd, Roham, Faceit), hogy a bevezetőben és a csapatkeresőben egységesek legyenek.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, Path2D } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OUTPUT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ASSET_DIR, 'emojis');
const SIZE = 128;
// A hivatalos 32×32-es ikon méretei 4-szeresen: külső keret 0,58-tól, belső lap 1,87-től.
const TILE = { outerInset: 2.3, outerRadius: 7, innerInset: 7.5, innerRadius: 3.7, frame: '#f1efef' };
// fire: a panel csíkjának tűznarancsa.
// versengoOrange/versengoNavy: a játék Versengő-ikonjának két színe; faceit: a Faceit narancsa (a felső él világosabb), faceitTile: a
// régi Faceit-ikon szinte fekete alapja.
const COLORS = {
  green: '#2e9e4f',
  fire: '#f26b1d',
  rush: '#d8333f',
  premier: '#7a3df0',
  wingman: '#f2b705',
  versengoOrange: '#fbac18',
  versengoNavy: '#28397f',
  faceit: '#ff5500',
  faceitLight: '#ff7a1f',
  faceitTile: '#171717',
};

function roundedSquare(ctx, inset, radius) {
  ctx.beginPath();
  ctx.roundRect(inset, inset, SIZE - inset * 2, SIZE - inset * 2, radius);
}

// Csempe: törtfehér keretlap, rajta a színes belső lap; a jel a belső lapra vágva kerül rá. 2026-12-01 óta (a tulajdonos kérése:
// élesebbek, csillogjanak egy kicsit) a keret felül fényesebb, alul árnyaltabb, a belső lap felül világosabb, alul mélyebb, a jel
// fölött üvegszerű fényív fut, a belső lap szélét pedig vékony sötét él választja el a kerettől (kicsiben is éles marad).
function drawTile(ctx, color, drawMark) {
  ctx.save();
  roundedSquare(ctx, TILE.outerInset, TILE.outerRadius);
  const frame = ctx.createLinearGradient(0, TILE.outerInset, 0, SIZE - TILE.outerInset);
  frame.addColorStop(0, '#ffffff');
  frame.addColorStop(0.5, TILE.frame);
  frame.addColorStop(1, '#d3cfcf');
  ctx.fillStyle = frame;
  ctx.fill();
  roundedSquare(ctx, TILE.innerInset, TILE.innerRadius);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.clip();
  const inner = { top: TILE.innerInset, bottom: SIZE - TILE.innerInset, left: TILE.innerInset, right: SIZE - TILE.innerInset };
  const depth = ctx.createLinearGradient(0, inner.top, 0, inner.bottom);
  depth.addColorStop(0, 'rgba(255,255,255,0.16)');
  depth.addColorStop(0.5, 'rgba(255,255,255,0)');
  depth.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.save();
  drawMark(ctx);
  ctx.restore();
  // A mélység a lapra és a jelre egyaránt (source-atop: csak ott, ahol már van rajz).
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = depth;
  ctx.fillRect(inner.left, inner.top, inner.right - inner.left, inner.bottom - inner.top);
  ctx.restore();
  // Fényív: a felső rész, alul enyhén domború ívvel lezárva.
  const sheen = ctx.createLinearGradient(0, inner.top, 0, 60);
  sheen.addColorStop(0, 'rgba(255,255,255,0.24)');
  sheen.addColorStop(1, 'rgba(255,255,255,0.04)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.moveTo(inner.left, inner.top);
  ctx.lineTo(inner.right, inner.top);
  ctx.lineTo(inner.right, 44);
  ctx.quadraticCurveTo(64, 66, inner.left, 56);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // A belső lap éle.
  ctx.save();
  roundedSquare(ctx, TILE.innerInset, TILE.innerRadius);
  ctx.strokeStyle = 'rgba(0,0,0,0.32)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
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

// Egy SVG-fájl `id`-vel jelölt alakzatainak útvonala (a rajz a 128×128-as csempe koordinátáiban van).
function svgPaths(file) {
  const svg = fs.readFileSync(file, 'utf8');
  const paths = {};
  for (const match of svg.matchAll(/<path id="([^"]+)"[^>]*?\sd="([^"]+)"/g)) paths[match[1]] = new Path2D(match[2]);
  return paths;
}

// Versengő (2026-12-01, a tulajdonos kérése: maradjon a jel, de a Premier és a Roham csempéjének stílusában): a játék Versengő-
// ikonja (narancs–kék háttér, fehér katona; a régi CS2 szerver-emojiból vektorizálva: assets/emojis/source/versengo.svg) a
// belső lapra illesztve, a katona alatt ugyanazzal a puha árnyékkal, mint a többi csempe jele.
async function renderVersengo(scale = 1) {
  const art = svgPaths(path.join(ASSET_DIR, 'emojis', 'source', 'versengo.svg'));
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawTile(ctx, COLORS.versengoNavy, (c) => {
    // A 128-as rajz a belső lapra kicsinyítve: a katona feje és lába a lap széléig ér, mint az eredetin.
    const inner = SIZE - TILE.innerInset * 2;
    c.translate(TILE.innerInset, TILE.innerInset);
    c.scale(inner / SIZE, inner / SIZE);
    c.fillStyle = COLORS.versengoOrange;
    c.fill(art.orange);
    c.shadowColor = 'rgba(8,14,48,0.55)';
    c.shadowBlur = 5;
    c.shadowOffsetY = 3;
    c.fillStyle = '#ffffff';
    c.fill(art.figure, 'evenodd');
  });
  return canvas;
}

// Faceit (2026-12-01, ugyanaz a kérés): a Faceit nyila (a régi emoji arányai szerint újrarajzolva, éles élekkel) a régi ikon szinte
// fekete alapján; a nyíl felső, hegyes része világosabb narancs, mint az eredetin.
async function renderFaceit(scale = 1) {
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  // A régi emoji 128-as koordinátái: bal csúcs, a törés, a felső csúcs, a jobb alsó csúcs.
  const tip = [15, 64];
  const notch = [85.5, 63.5];
  const top = [110, 26];
  const bottom = [110, 101.5];
  drawTile(ctx, COLORS.faceitTile, (c) => {
    // A jel a többi jel méretére kicsinyítve; a súlya jobb oldalt van, ezért a közepétől kicsit balra (optikai közép).
    const fit = 0.88;
    c.translate(62, 64);
    c.scale(fit, fit);
    c.translate(-(tip[0] + top[0]) / 2, -(top[1] + bottom[1]) / 2);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.7)';
    c.shadowBlur = 6;
    c.shadowOffsetY = 3;
    c.fillStyle = COLORS.faceit;
    c.beginPath();
    c.moveTo(...tip);
    c.lineTo(...notch);
    c.lineTo(...top);
    c.lineTo(...bottom);
    c.closePath();
    c.fill();
    c.restore();
    c.fillStyle = COLORS.faceitLight;
    c.beginPath();
    c.moveTo(...notch);
    c.lineTo(...top);
    c.lineTo(top[0], notch[1]);
    c.closePath();
    c.fill();
  });
  return canvas;
}

// Szárnysegéd (2026-12-01, második változat; a tulajdonos kérése: a pajzsos, apró katonás ikon kicsiben pixeles, semmi sem vehető ki
// belőle): két rohamsisakos katona mellképe vastag, egyszerű sziluettként, feketén a Szárnysegéd sárgáján – a 2v2 párosa. Az elöl
// álló (jobb) katonát a csempe sárgájával körbevágott rés választja el a mögötte állótól, így 20 px-en is két alak látszik.
function soldierBust(cx, top, scale) {
  // A sisak kupolája (szélesebb a fejnél, kiálló peremmel), alatta az arc, a nyak és a vállak; a 0,0 pont a sisak teteje közepén.
  const p = new Path2D();
  const s = (x, y) => [cx + x * scale, top + y * scale];
  p.moveTo(...s(-21, 22));
  p.bezierCurveTo(...s(-21, 7), ...s(-12, 0), ...s(0, 0));
  p.bezierCurveTo(...s(12, 0), ...s(21, 7), ...s(21, 22));
  p.lineTo(...s(24, 25));
  p.lineTo(...s(14, 25));
  // Arc és áll.
  p.lineTo(...s(14, 33));
  p.bezierCurveTo(...s(14, 41), ...s(8, 46), ...s(5, 47));
  p.lineTo(...s(5, 51));
  // Vállak és mellkas (a csempe aljáig).
  p.bezierCurveTo(...s(18, 53), ...s(31, 57), ...s(34, 70));
  p.lineTo(...s(36, 90));
  p.lineTo(...s(-36, 90));
  p.lineTo(...s(-34, 70));
  p.bezierCurveTo(...s(-31, 57), ...s(-18, 53), ...s(-5, 51));
  p.lineTo(...s(-5, 47));
  p.bezierCurveTo(...s(-8, 46), ...s(-14, 41), ...s(-14, 33));
  p.lineTo(...s(-14, 25));
  p.lineTo(...s(-24, 25));
  p.closePath();
  return p;
}

async function renderWingman(scale = 1) {
  const canvas = createCanvas(SIZE * scale, SIZE * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const back = soldierBust(45, 26, 0.92);
  const front = soldierBust(79, 36, 1.04);
  drawTile(ctx, COLORS.wingman, (c) => {
    c.shadowColor = 'rgba(70,45,0,0.5)';
    c.shadowBlur = 5;
    c.shadowOffsetY = 3;
    c.fillStyle = '#141414';
    c.fill(back);
    // Rés a két alak között: az elöl álló körvonala a csempe sárgájával.
    c.shadowColor = 'transparent';
    c.strokeStyle = COLORS.wingman;
    c.lineWidth = 9;
    c.lineJoin = 'round';
    c.stroke(front);
    c.shadowColor = 'rgba(70,45,0,0.5)';
    c.fillStyle = '#141414';
    c.fill(front);
  });
  return canvas;
}

const ICONS = {
  'rangok-prime': renderPrime,
  'rangok-frissitesek': renderUpdates,
  'rangok-rush': renderRush,
  'rangok-premier': renderPremier,
  'rangok-wingman': renderWingman,
  'rangok-versengo': renderVersengo,
  'rangok-faceit': renderFaceit,
};

// A Rush 256 px-es ikonja (szerver-emoji és rangikon, services/lfgModeSetup.js) az src/ alatt van, mert a telepítés csak az src/
// mappát tölti fel a szerverre. Csak alapértelmezett kimenetnél íródik oda.
const SRC_ICONS = {
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'rush-icon-256.png')]: () => renderRush(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'premier-icon-256.png')]: () => renderPremier(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'wingman-icon-256.png')]: () => renderWingman(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'versengo-icon-256.png')]: () => renderVersengo(2),
  [path.join(__dirname, '..', 'src', 'assets', 'lfg', 'faceit-icon-256.png')]: () => renderFaceit(2),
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
