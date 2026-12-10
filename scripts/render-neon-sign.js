// A pályákon lévő neon CS2HUN.HU tábla (a tulajdonos választása, 2026-12-10: „3 · Neon”, alsó sor nélkül) textúrája és
// lapja a Workshop-csomagba (game-server/workshop/cs2hun_vote):
//   materials/cs2hun/neon_sign.png  2048 × 512, sötét táblán az izzó CS2HUN.HU, alatta piros, fehér és zöld neoncső
//   models/cs2hun/neon_sign.smd     a lap (a tábla): 160 × 40 egység, a közepe az origó, +X felé néz
// A tábla nem átlátszó, saját fényű anyagon van (neon_sign.vmat). 2026-12-10-ig fekete háttérrel, additív anyagon volt:
// világos falon (homok, hó, ég) alig látszott, mert a fehér izzás a világos falhoz adódva nem üt el (a tulajdonos
// képei). A sötét tábla minden falon ugyanúgy olvasható. A lap mindkét körüljárási iránnyal benne van (kétoldalú), így
// biztosan látszik elölről; hátulról a fal takarja.
//
// Futtatás (fejlesztői gépen): node scripts/render-neon-sign.js
// A plugin a tábla méretét a ModelWidth × ModelHeight-ból tudja (ArenaConfig.cs): ha itt változik a méret, ott is kell.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const PKG = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote');
const PNG_OUT = path.join(PKG, 'materials', 'cs2hun', 'neon_sign.png');
const SMD_OUT = path.join(PKG, 'models', 'cs2hun', 'neon_sign.smd');

const W = 2048;
const H = 512;
// A tábla 160 × 40 egység (a plugin ModelWidth × ModelHeight-ja, ArenaConfig.cs): ekkora sík fal kell mögé.
const BOARD_UNITS = 160;
const UNITS_PER_PX = BOARD_UNITS / W;
// A felirat 124 egység széles (a tábla 160), a betűméret ebből számolódik.
const TEXT_UNITS = 124;
const TEXT = 'CS2HUN.HU';
const LETTER_SPACING = 26;
const PX = 1 / (UNITS_PER_PX * 10); // a régi 0,1 egység/képponthoz mért méretek szorzója
const TUBE_W = Math.round(330 * PX);
const TUBE_H = Math.round(22 * PX);
const TUBE_GAP = Math.round(40 * PX);
const TEXT_TUBE_GAP = Math.round(44 * PX);
// A tábla: majdnem fekete, kékes, alig látható keret (a széle) és egy halvány belső vonal.
const BOARD_TOP = '#111720';
const BOARD_BOTTOM = '#080b10';
const BOARD_EDGE = '#2a3442';
const BOARD_EDGE_W = 10;
const BOARD_INNER = 'rgba(120,140,170,0.16)';
const BOARD_INNER_INSET = 26;

// Az izzás rétegei (szórás képpontban, szín), belülről kifelé; a mag fehér.
const WHITE_GLOW = [[4, '#ffffff'], [10, 'rgba(240,246,255,0.95)'], [24, 'rgba(200,220,255,0.7)'], [48, 'rgba(150,185,255,0.45)']];
const tubeGlow = (rgb, core) => [[6, core], [16, `rgb(${rgb})`], [36, `rgb(${rgb})`], [70, `rgba(${rgb},0.75)`]];
const TUBES = [
  { fill: '#ffd0d6', glow: tubeGlow('255,42,68', '#ff6577') },
  { fill: '#ffffff', glow: [[6, '#ffffff'], [16, '#ffffff'], [36, 'rgba(235,242,255,0.95)'], [70, 'rgba(215,228,255,0.7)']] },
  { fill: '#cff7dc', glow: tubeGlow('34,197,94', '#5be38a') },
];

GlobalFonts.registerFromPath(path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf'), 'Saira Condensed');

function renderTexture() {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, BOARD_TOP);
  bg.addColorStop(1, BOARD_BOTTOM);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = BOARD_EDGE;
  ctx.lineWidth = BOARD_EDGE_W;
  ctx.strokeRect(BOARD_EDGE_W / 2, BOARD_EDGE_W / 2, W - BOARD_EDGE_W, H - BOARD_EDGE_W);
  ctx.strokeStyle = BOARD_INNER;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(BOARD_INNER_INSET, BOARD_INNER_INSET, W - 2 * BOARD_INNER_INSET, H - 2 * BOARD_INNER_INSET, 18);
  ctx.stroke();

  // A betűméret: a felirat (a végi betűköz nélkül) TEXT_UNITS széles legyen.
  ctx.letterSpacing = `${LETTER_SPACING}px`;
  ctx.textBaseline = 'alphabetic';
  const targetW = TEXT_UNITS / UNITS_PER_PX;
  let fontSize = 300;
  for (let i = 0; i < 6; i++) {
    ctx.font = `${fontSize}px "Saira Condensed"`;
    const glyphs = ctx.measureText(TEXT).width - LETTER_SPACING * TEXT.length; // a betűköz nem nő a mérettel
    fontSize = Math.round((fontSize * (targetW - LETTER_SPACING * (TEXT.length - 1))) / glyphs);
  }
  ctx.font = `${fontSize}px "Saira Condensed"`;
  const m = ctx.measureText(TEXT);
  // A betűköz a szöveg végére is kerül: azt levonva lesz középen.
  const textW = m.width - LETTER_SPACING;
  const ascent = m.actualBoundingBoxAscent;
  const descent = m.actualBoundingBoxDescent;
  const blockH = ascent + descent + TEXT_TUBE_GAP + TUBE_H;
  const top = (H - blockH) / 2;
  const baseline = top + ascent;
  const x = (W - textW) / 2;

  const glowPass = (layers, draw) => {
    for (const [blur, color] of [...layers].reverse()) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = blur; // mint a CSS text-shadow elmosási sugara (a szórás ennek a fele)
      draw();
      ctx.restore();
    }
    draw();
  };

  ctx.fillStyle = '#ffffff';
  glowPass(WHITE_GLOW, () => ctx.fillText(TEXT, x, baseline));

  const tubesW = TUBE_W * 3 + TUBE_GAP * 2;
  const tubeY = baseline + descent + TEXT_TUBE_GAP;
  TUBES.forEach((tube, i) => {
    const tx = (W - tubesW) / 2 + i * (TUBE_W + TUBE_GAP);
    ctx.fillStyle = tube.fill;
    glowPass(tube.glow, () => {
      ctx.beginPath();
      ctx.roundRect(tx, tubeY, TUBE_W, TUBE_H, TUBE_H / 2);
      ctx.fill();
    });
  });

  return {
    png: canvas.toBuffer('image/png'),
    // A felirat (a betűk és a csövek, izzás nélkül) egységben; a plugin a teljes táblához keres sík falat.
    core: { width: Math.max(textW, tubesW) * UNITS_PER_PX, height: blockH * UNITS_PER_PX },
  };
}

// Studiomdl-szöveg (SMD): egy csont, egy lap két háromszöggel, majd ugyanaz fordított körüljárással (kétoldalú).
// A szöveg balról jobbra +Y felé fut (aki a lapra néz, az -X felé néz), a v a kép alja felől nő (SMD-szokás).
function renderSmd() {
  const hw = (W * UNITS_PER_PX) / 2;
  const hh = (H * UNITS_PER_PX) / 2;
  const f = (n) => n.toFixed(6);
  const corner = (y, z, u, v) => `0 ${f(0)} ${f(y)} ${f(z)} ${f(1)} ${f(0)} ${f(0)} ${f(u)} ${f(v)} 0`;
  const bl = corner(-hw, -hh, 0, 0);
  const br = corner(hw, -hh, 1, 0);
  const tr = corner(hw, hh, 1, 1);
  const tl = corner(-hw, hh, 0, 1);
  const tri = (a, b, c) => ['neon_sign', a, b, c].join('\n');
  return [
    'version 1',
    'nodes',
    '0 "root" -1',
    'end',
    'skeleton',
    'time 0',
    '0 0.000000 0.000000 0.000000 0.000000 0.000000 0.000000',
    'end',
    'triangles',
    tri(bl, br, tr),
    tri(bl, tr, tl),
    tri(bl, tr, br),
    tri(bl, tl, tr),
    'end',
    '',
  ].join('\n');
}

const { png, core } = renderTexture();
fs.mkdirSync(path.dirname(PNG_OUT), { recursive: true });
fs.mkdirSync(path.dirname(SMD_OUT), { recursive: true });
fs.writeFileSync(PNG_OUT, png);
fs.writeFileSync(SMD_OUT, renderSmd());
console.log(`Kész: ${path.relative(ROOT, PNG_OUT)} (${Math.round(png.length / 1024)} KB), ${path.relative(ROOT, SMD_OUT)}`);
console.log(`A tábla: ${(W * UNITS_PER_PX).toFixed(1)} × ${(H * UNITS_PER_PX).toFixed(1)} egység; a felirat (betűk + csövek): `
  + `${core.width.toFixed(1)} × ${core.height.toFixed(1)} egység`);
