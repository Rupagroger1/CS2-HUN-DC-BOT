// A pályákon lévő neon CS2HUN.HU tábla (a tulajdonos választása, 2026-12-10: „3 · Neon”, alsó sor nélkül) textúrája és
// lapja a Workshop-csomagba (game-server/workshop/cs2hun_vote):
//   materials/cs2hun/neon_sign.png  2048 × 512, fekete háttéren az izzó CS2HUN.HU, alatta piros, fehér és zöld neoncső
//   models/cs2hun/neon_sign.smd     a lap: 204,8 × 51,2 egység (0,1 egység/képpont), a közepe az origó, +X felé néz
// A textúra additív anyagon van (neon_sign.vmat): a fekete semmit nem ad a falhoz, az izzás világosítja. A lap mindkét
// körüljárási iránnyal benne van (kétoldalú), így biztosan látszik elölről; hátulról a fal takarja.
//
// Futtatás (fejlesztői gépen): node scripts/render-neon-sign.js
// A plugin a tábla méretét a NeonSign* értékekből tudja (ArenaConfig.cs): ha itt változik a méret, ott is kell.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const PKG = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote');
const PNG_OUT = path.join(PKG, 'materials', 'cs2hun', 'neon_sign.png');
const SMD_OUT = path.join(PKG, 'models', 'cs2hun', 'neon_sign.smd');

const W = 2048;
const H = 512;
const UNITS_PER_PX = 0.1;
const TEXT = 'CS2HUN.HU';
const FONT_SIZE = 300;
const LETTER_SPACING = 10;
const TUBE_W = 330;
const TUBE_H = 22;
const TUBE_GAP = 40;
const TEXT_TUBE_GAP = 44;

// Az izzás rétegei (szórás képpontban, szín), belülről kifelé; a mag fehér.
const WHITE_GLOW = [[6, '#ffffff'], [14, '#ffffff'], [28, 'rgba(235,242,255,0.95)'], [56, 'rgba(215,228,255,0.75)'], [100, 'rgba(200,218,255,0.5)']];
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
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  ctx.font = `${FONT_SIZE}px "Saira Condensed"`;
  ctx.letterSpacing = `${LETTER_SPACING}px`;
  ctx.textBaseline = 'alphabetic';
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
    // A tábla „magja” (a betűk és a csövek, izzás nélkül) egységben: ehhez keres sík falat a plugin.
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
console.log(`A lap: ${(W * UNITS_PER_PX).toFixed(1)} × ${(H * UNITS_PER_PX).toFixed(1)} egység; a mag (betűk + csövek): `
  + `${core.width.toFixed(1)} × ${core.height.toFixed(1)} egység`);
