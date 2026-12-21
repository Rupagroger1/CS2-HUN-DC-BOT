// A CS2 HUN arculatának közös része a képelőállító szkripteknek: a paletta, a dőlés (SLANT), a betűk és a korábbi jel.
// Az új jel (2026-12-21, a tulajdonos választása) a trikolór célkereszt: scripts/brand/crosshair.js, a képei
// scripts/render-crosshair.js; a bot profilképe, a panelbannerek és a weboldal ikonjai is ezzel készülnek
// (scripts/render-brand.js). A korábbi logó, a térdelő lövész (scripts/brand/soldier.js) már csak a régi
// szerverikonokon (scripts/render-logo.js, a karácsonyi és a zászlós ikonok) van.
// Ha egy szín változik, itt kell, utána a képelőállító szkripteket újra kell futtatni.
//
// A korábbi jel (2026-12-18, „trikolór H”; ma egyik kép sem használja, a drawMark megmaradt): két ferde szár (bal piros, jobb zöld) és köztük a fehér keresztléc, mind a weboldal „pengéjének” dőlésével
// (−12°, website/public/styles.css: --blade), így a H és a penge egy rendszer. A H a 200×200-as négyzet közepén ül.
const path = require('node:path');
const { GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', '..', 'assets');

// A paletta. A háttér és a panel a weboldal alapjai (website/public/styles.css: --bg, --panel), a három jelszín a
// zászlóé, sötét háttéren jól látható árnyalatban.
const COLORS = {
  bg: '#08080a',
  panel: '#111114',
  line: '#26262e',
  text: '#eef2f7',
  muted: '#9a9aa3',
  red: '#e5394a',
  white: '#eef2f7',
  green: '#2db56e',
  gold: '#f2b84b',
  blue: '#5b8cff',
};

// A dőlés: tan(12°) ≈ 0,2126.
const SLANT = Math.tan((12 * Math.PI) / 180);

// A jel sokszögei a 200×200-as négyzetben. Szárak: y 40–160 (120 magas), 28 széles, a felső végük SLANT·120-szal
// jobbra; a keresztléc y 86–114, a két szár belső élei közt, kicsit beléjük nyúlva (nincs rés a találkozásnál).
function markPolygons() {
  const top = 40;
  const bottom = 160;
  const width = 32;
  const gap = 30;
  const shift = SLANT * (bottom - top);
  // A teljes jel (bal szár alja → jobb szár teteje) vízszintesen középre.
  const span = 2 * width + gap + shift;
  const left = 100 - span / 2;
  const xAt = (xBottom, y) => xBottom + SLANT * (bottom - y);
  const stem = (xBottom) => [
    [xAt(xBottom, top), top],
    [xAt(xBottom, top) + width, top],
    [xBottom + width, bottom],
    [xBottom, bottom],
  ];
  const leftStem = stem(left);
  const rightStem = stem(left + width + gap);
  const barTop = 86;
  const barBottom = 114;
  const innerL = (y) => xAt(left, y) + width - 3;
  const innerR = (y) => xAt(left + width + gap, y) + 3;
  const bar = [
    [innerL(barTop), barTop],
    [innerR(barTop), barTop],
    [innerR(barBottom), barBottom],
    [innerL(barBottom), barBottom],
  ];
  return { red: leftStem, white: bar, green: rightStem };
}

const POLYGONS = markPolygons();

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

// A H rárajzolása: (x, y) a 200-as négyzet bal felső sarka, size a négyzet mérete. A colors felülírhatja a három
// színt (pl. egyszínű, sötét H a piros profilképen). parts: melyik rész mennyire látszik (0–1, az animációhoz):
// a szárak felülről/alulról nőnek be, a keresztléc balról jobbra.
function drawMark(ctx, x, y, size, { colors = {}, parts = {} } = {}) {
  const k = size / 200;
  const fills = { red: COLORS.red, white: COLORS.white, green: COLORS.green, ...colors };
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  // A keresztléc kerül alulra: a szárakba nyúló vége így nem látszik.
  for (const key of ['white', 'red', 'green']) {
    const amount = parts[key] ?? 1;
    if (amount <= 0) continue;
    ctx.save();
    if (amount < 1) {
      ctx.beginPath();
      if (key === 'red') ctx.rect(0, 0, 200, 40 + 120 * amount);
      else if (key === 'green') ctx.rect(0, 160 - 120 * amount, 200, 200);
      else ctx.rect(0, 0, 70 + 70 * amount, 200);
      ctx.clip();
    }
    polygon(ctx, POLYGONS[key]);
    ctx.fillStyle = fills[key];
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// A jel SVG-ben (a weboldal faviconjához és a dokumentációhoz), 200×200-as nézetben.
function markSvg({ background = null, radius = 44 } = {}) {
  const pts = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const bg = background ? `<rect width="200" height="200" rx="${radius}" fill="${background}"/>` : '';
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">',
    bg,
    `<polygon points="${pts(POLYGONS.white)}" fill="${COLORS.white}"/>`,
    `<polygon points="${pts(POLYGONS.red)}" fill="${COLORS.red}"/>`,
    `<polygon points="${pts(POLYGONS.green)}" fill="${COLORS.green}"/>`,
    '</svg>',
  ].join('');
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), 'Saira Condensed');
  // Az Inter-*.ttf egy és ugyanaz a változó betűkészlet: a vastagságot a font-weight adja.
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'Inter-Bold.ttf'), 'Inter');
  fontsReady = true;
}

module.exports = { ASSET_DIR, COLORS, SLANT, POLYGONS, drawMark, markSvg, roundRect, registerFonts };
