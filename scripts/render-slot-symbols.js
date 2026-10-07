// A /nyerőgép szimbólumai: `node scripts/render-slot-symbols.js [kimeneti-mappa]`
// Alapértelmezett kimenet: assets/slot/<kulcs>.png (256×256, átlátszó háttér, beépített lágy árnyékkal).
//
// Fejlesztői gépen futtatandó, nem a szerveren: a bot csak a kész PNG-ket tölti be (a futásidejű SVG/Path2D
// a szerveren összeomlást okozott, lásd a prod_canvas_svg_crash feljegyzést). Minden szimbólum sima
// canvas-parancsokkal (ív, bezier, színátmenet) készül, 512×512-ben, majd 256-ra kicsinyítve (simított él).
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const OUT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'assets', 'slot');
const FONT_PATH = path.join(__dirname, '..', 'assets', 'fonts', 'SairaCondensed-Black.ttf');
const SIZE = 512;
const OUT_SIZE = 256;

GlobalFonts.registerFromPath(FONT_PATH, 'Saira Condensed Black');

// Determinisztikus „véletlen” (a pöttyök és magok minden futásnál ugyanott legyenek).
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function radial(ctx, x, y, r0, r1, stops) {
  const gradient = ctx.createRadialGradient(x, y, r0, x, y, r1);
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
  return gradient;
}

function linear(ctx, x0, y0, x1, y1, stops) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
  return gradient;
}

function ellipse(ctx, x, y, rx, ry, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
}

// Fényes pont: lágy fehér folt, amitől a gyümölcs „nedves” lesz.
function specular(ctx, x, y, rx, ry, rotation, alpha = 0.75) {
  ctx.save();
  ctx.fillStyle = radial(ctx, x, y, 0, Math.max(rx, ry), [
    [0, `rgba(255,255,255,${alpha})`],
    [0.55, `rgba(255,255,255,${alpha * 0.45})`],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
  ctx.translate(-x, -y);
  ctx.beginPath();
  ctx.arc(x, y, Math.max(rx, ry), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Levél: két bezier-ív, színátmenet és középső ér. (x, y) a levél töve, `angle` az iránya, `length` a hossza.
function leaf(ctx, x, y, angle, length, width, colors = ['#8be36b', '#2f9e44', '#1c6b2c']) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(length * 0.25, -width * 1.05, length * 0.75, -width * 0.8, length, 0);
  ctx.bezierCurveTo(length * 0.75, width * 0.8, length * 0.25, width * 1.05, 0, 0);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, 0, -width, 0, width, [[0, colors[0]], [0.55, colors[1]], [1, colors[2]]]);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(10, 60, 20, 0.45)';
  ctx.stroke();
  // Közép-ér és a fényes oldal.
  ctx.beginPath();
  ctx.moveTo(length * 0.04, 0);
  ctx.quadraticCurveTo(length * 0.5, -width * 0.1, length * 0.92, 0);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(220, 255, 200, 0.55)';
  ctx.stroke();
  ctx.restore();
}

// --- Cseresznye ---------------------------------------------------------------------------------

function drawCherry(ctx, cx, cy, r) {
  ctx.save();
  // Alap: sötét szél, fényes közép.
  ctx.fillStyle = radial(ctx, cx - r * 0.32, cy - r * 0.4, r * 0.05, r * 1.15, [
    [0, '#ff8f8f'],
    [0.32, '#f0283c'],
    [0.75, '#b50a22'],
    [1, '#6b0014'],
  ]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // A szár melletti bemélyedés.
  ctx.fillStyle = radial(ctx, cx, cy - r * 0.86, 0, r * 0.42, [
    [0, 'rgba(70, 0, 12, 0.75)'],
    [1, 'rgba(70, 0, 12, 0)'],
  ]);
  ellipse(ctx, cx, cy - r * 0.84, r * 0.46, r * 0.26);
  ctx.fill();
  // Visszfény alul (a környezet fénye) és a fő csillanás felül.
  ctx.fillStyle = radial(ctx, cx + r * 0.3, cy + r * 0.72, 0, r * 0.7, [
    [0, 'rgba(255, 120, 130, 0.35)'],
    [1, 'rgba(255, 120, 130, 0)'],
  ]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  specular(ctx, cx - r * 0.38, cy - r * 0.42, r * 0.34, r * 0.22, -0.7, 0.9);
  specular(ctx, cx + r * 0.42, cy + r * 0.38, r * 0.14, r * 0.1, -0.7, 0.35);
  ctx.restore();
}

function drawCherries(ctx) {
  const junction = { x: 300, y: 84 };
  const left = { x: 168, y: 350, r: 104 };
  const right = { x: 350, y: 384, r: 98 };

  // Szárak a gyümölcsök mögött.
  ctx.save();
  ctx.lineCap = 'round';
  const stem = (target) => {
    ctx.beginPath();
    ctx.moveTo(junction.x, junction.y);
    ctx.bezierCurveTo(junction.x - 30, junction.y + 70, target.x + 22, target.y - target.r - 120, target.x, target.y - target.r + 14);
  };
  [left, right].forEach((cherry) => {
    stem(cherry);
    ctx.lineWidth = 22;
    ctx.strokeStyle = '#1d5a2a';
    ctx.stroke();
    stem(cherry);
    ctx.lineWidth = 13;
    ctx.strokeStyle = linear(ctx, 0, 60, 0, 330, [[0, '#9be26b'], [1, '#3d9a3f']]);
    ctx.stroke();
  });
  ctx.restore();

  leaf(ctx, junction.x - 2, junction.y + 2, -0.42, 196, 52);
  // A szárak találkozásánál kis csomó.
  ctx.fillStyle = '#2f8a3a';
  ctx.beginPath();
  ctx.arc(junction.x, junction.y, 15, 0, Math.PI * 2);
  ctx.fill();

  drawCherry(ctx, left.x, left.y, left.r);
  drawCherry(ctx, right.x, right.y, right.r);
}

// --- Citrom ---------------------------------------------------------------------------------------

function lemonPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(-214, 6);
  ctx.bezierCurveTo(-204, -22, -180, -34, -150, -56);
  ctx.bezierCurveTo(-110, -112, -50, -138, 0, -138);
  ctx.bezierCurveTo(50, -138, 110, -112, 150, -56);
  ctx.bezierCurveTo(180, -34, 204, -22, 214, 6);
  ctx.bezierCurveTo(204, 34, 180, 46, 150, 68);
  ctx.bezierCurveTo(110, 122, 50, 142, 0, 142);
  ctx.bezierCurveTo(-50, 142, -110, 122, -150, 68);
  ctx.bezierCurveTo(-180, 46, -204, 34, -214, 6);
  ctx.closePath();
}

function drawLemon(ctx) {
  const random = rng(7);
  ctx.save();
  ctx.translate(256, 268);
  ctx.rotate(-0.34);
  lemonPath(ctx);
  ctx.fillStyle = linear(ctx, 0, -140, 0, 150, [
    [0, '#fff68a'],
    [0.45, '#ffe02e'],
    [0.85, '#f2b500'],
    [1, '#c98a00'],
  ]);
  ctx.fill();

  ctx.save();
  lemonPath(ctx);
  ctx.clip();
  // Oldalsó sötétedés + a bőr pórusai.
  ctx.fillStyle = radial(ctx, -40, -50, 40, 260, [
    [0, 'rgba(255, 255, 220, 0.35)'],
    [0.5, 'rgba(255, 255, 220, 0)'],
    [1, 'rgba(150, 90, 0, 0.35)'],
  ]);
  ctx.fillRect(-260, -180, 520, 360);
  ctx.fillStyle = 'rgba(160, 100, 0, 0.16)';
  for (let i = 0; i < 90; i += 1) {
    const x = (random() - 0.5) * 400;
    const y = (random() - 0.5) * 270;
    ellipse(ctx, x, y, 2.2 + random() * 2.2, 2 + random() * 1.8);
    ctx.fill();
  }
  ctx.restore();

  lemonPath(ctx);
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(150, 95, 0, 0.55)';
  ctx.stroke();
  ctx.restore();

  // Csúcsok („bimbók”) a két végén, majd a csillanás a gyümölcs alakjára vágva.
  ctx.save();
  ctx.translate(256, 268);
  ctx.rotate(-0.34);
  [[-214, 6], [214, 6]].forEach(([x, y]) => {
    ctx.fillStyle = radial(ctx, x - 4, y - 4, 0, 16, [[0, '#ffe96a'], [1, '#c98a00']]);
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fill();
  });
  lemonPath(ctx);
  ctx.clip();
  specular(ctx, -72, -78, 100, 34, -0.1, 0.8);
  specular(ctx, 110, 64, 42, 14, -0.1, 0.28);
  ctx.restore();

  leaf(ctx, 372, 150, -1.12, 150, 40);
}

// --- Narancs --------------------------------------------------------------------------------------

function drawOrange(ctx) {
  const random = rng(11);
  const cx = 256;
  const cy = 286;
  const r = 178;
  ctx.save();
  ctx.fillStyle = radial(ctx, cx - 62, cy - 74, 10, r * 1.18, [
    [0, '#ffc566'],
    [0.38, '#ff9410'],
    [0.8, '#e05a00'],
    [1, '#a63a00'],
  ]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  // A héj apró gödrei.
  for (let i = 0; i < 150; i += 1) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * (r - 6);
    const x = cx + Math.cos(angle) * distance;
    const y = cy + Math.sin(angle) * distance;
    const edge = distance / r;
    ctx.fillStyle = `rgba(140, 50, 0, ${0.1 + edge * 0.12})`;
    ellipse(ctx, x, y, 2.4 + random() * 2.6, 2.1 + random() * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 215, 150, 0.16)';
    ellipse(ctx, x - 1.5, y - 1.5, 1.4, 1.2);
    ctx.fill();
  }
  // Alsó visszfény.
  ctx.fillStyle = radial(ctx, cx + 60, cy + 150, 0, 150, [
    [0, 'rgba(255, 170, 60, 0.4)'],
    [1, 'rgba(255, 170, 60, 0)'],
  ]);
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(120, 40, 0, 0.5)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  specular(ctx, cx - 92, cy - 96, 74, 44, -0.75, 0.85);
  specular(ctx, cx + 100, cy + 92, 26, 16, -0.75, 0.28);

  // Csészelevelek és kocsány a tetején, mellette egy levél.
  leaf(ctx, cx + 6, cy - r + 8, -0.28, 170, 48);
  ctx.save();
  ctx.translate(cx, cy - r + 6);
  for (let i = 0; i < 5; i += 1) {
    ctx.save();
    ctx.rotate(-Math.PI / 2 + (i - 2) * 0.62);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(26, -17, 50, 0);
    ctx.quadraticCurveTo(26, 17, 0, 0);
    ctx.fillStyle = i % 2 ? '#3aa63f' : '#53bf4a';
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#2a7a31';
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#6a4a1e';
  ctx.fillRect(-6, -34, 12, 30);
  ctx.restore();
}

// --- Szőlő ----------------------------------------------------------------------------------------

function drawGrape(ctx, cx, cy, r) {
  ctx.save();
  ctx.fillStyle = radial(ctx, cx - r * 0.34, cy - r * 0.4, r * 0.05, r * 1.18, [
    [0, '#e4b9ff'],
    [0.3, '#a652ec'],
    [0.75, '#5b1fa8'],
    [1, '#331069'],
  ]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(30, 5, 70, 0.55)';
  ctx.stroke();
  // Viaszos hamvasság az alsó részen.
  ctx.fillStyle = radial(ctx, cx + r * 0.25, cy + r * 0.7, 0, r * 0.8, [
    [0, 'rgba(190, 140, 255, 0.28)'],
    [1, 'rgba(190, 140, 255, 0)'],
  ]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  specular(ctx, cx - r * 0.4, cy - r * 0.44, r * 0.3, r * 0.2, -0.7, 0.85);
  ctx.restore();
}

function drawGrapes(ctx) {
  const radius = 52;
  const rows = [
    { y: 424, xs: [256] },
    { y: 344, xs: [210, 302] },
    { y: 264, xs: [164, 256, 348] },
    { y: 184, xs: [118, 210, 302, 394] },
  ];

  // Kocsány és levél a fürt mögött.
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(262, 150);
  ctx.bezierCurveTo(266, 110, 280, 84, 300, 58);
  ctx.lineWidth = 24;
  ctx.strokeStyle = '#4a3a14';
  ctx.stroke();
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#8a6a2a';
  ctx.stroke();
  ctx.restore();
  leaf(ctx, 286, 92, -0.2, 190, 66, ['#8be36b', '#2f9e44', '#17602a']);
  leaf(ctx, 280, 100, -2.5, 128, 40, ['#7fd95f', '#2a9140', '#17602a']);

  rows.forEach(({ y, xs }) => xs.forEach((x) => drawGrape(ctx, x, y, radius)));
}

// --- Görögdinnye ----------------------------------------------------------------------------------

function slicePath(ctx, cx, cy, rx, ry) {
  // Lapos felső él, lekerekített sarkokkal; az alsó ív egy fél ellipszis.
  const corner = 22;
  ctx.beginPath();
  ctx.moveTo(cx - rx + corner, cy);
  ctx.lineTo(cx + rx - corner, cy);
  ctx.quadraticCurveTo(cx + rx, cy, cx + rx - 2, cy + corner * 1.3);
  ctx.ellipse(cx, cy, rx, ry, 0, 0.02, Math.PI - 0.02);
  ctx.quadraticCurveTo(cx - rx, cy, cx - rx + corner, cy);
  ctx.closePath();
}

function drawWatermelon(ctx) {
  const random = rng(5);
  ctx.save();
  ctx.translate(256, 250);
  ctx.rotate(-0.12);
  const cx = 0;
  const cy = -122;
  const rx = 232;
  const ry = 292;

  // Héj: sötétzöld, világos csíkos zöld, krémfehér réteg, majd a hús.
  slicePath(ctx, cx, cy, rx, ry);
  ctx.fillStyle = linear(ctx, 0, cy, 0, cy + ry, [[0, '#2a8f3f'], [1, '#12602a']]);
  ctx.fill();

  slicePath(ctx, cx, cy - 4, rx - 14, ry - 14);
  ctx.fillStyle = '#7bd36a';
  ctx.fill();
  // Csíkok a héjon.
  ctx.save();
  slicePath(ctx, cx, cy - 4, rx - 14, ry - 14);
  ctx.clip();
  ctx.strokeStyle = 'rgba(30, 130, 50, 0.55)';
  ctx.lineWidth = 12;
  for (let i = 0; i < 7; i += 1) {
    const angle = Math.PI * (0.12 + i * 0.126);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * (rx - 70), cy + Math.sin(angle) * (ry - 70));
    ctx.lineTo(cx + Math.cos(angle) * (rx + 20), cy + Math.sin(angle) * (ry + 20));
    ctx.stroke();
  }
  ctx.restore();

  slicePath(ctx, cx, cy - 6, rx - 36, ry - 38);
  ctx.fillStyle = '#f4f7da';
  ctx.fill();

  slicePath(ctx, cx, cy - 8, rx - 56, ry - 60);
  ctx.fillStyle = radial(ctx, cx, cy + 10, 10, ry, [
    [0, '#ff6b72'],
    [0.55, '#f5253a'],
    [1, '#c70f27'],
  ]);
  ctx.fill();

  // Magok.
  ctx.save();
  slicePath(ctx, cx, cy - 8, rx - 56, ry - 60);
  ctx.clip();
  const seeds = [
    [-128, 40, 0.35], [-62, 96, 0.15], [0, 138, 0], [62, 96, -0.15], [128, 40, -0.35],
    [-92, 130, 0.5], [92, 130, -0.5], [-40, 34, 0.2], [44, 34, -0.2],
  ];
  seeds.forEach(([sx, sy, tilt]) => {
    ctx.save();
    ctx.translate(cx + sx, cy + sy + 10);
    ctx.rotate(tilt + (random() - 0.5) * 0.2);
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.bezierCurveTo(13, -6, 11, 12, 0, 20);
    ctx.bezierCurveTo(-11, 12, -13, -6, 0, -17);
    ctx.fillStyle = '#23161a';
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ellipse(ctx, -3, -6, 2.5, 6);
    ctx.fill();
    ctx.restore();
  });
  // Lédús csillanás a húson.
  specular(ctx, cx - 120, cy + 52, 80, 24, 0.2, 0.32);
  ctx.restore();

  // A lapos felső él enyhe fényes pereme.
  ctx.beginPath();
  ctx.moveTo(cx - rx + 26, cy + 1);
  ctx.lineTo(cx + rx - 26, cy + 1);
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(255, 190, 190, 0.55)';
  ctx.stroke();
  ctx.restore();
}

// --- Hetes ----------------------------------------------------------------------------------------

function drawSeven(ctx) {
  const glyphTarget = 352;
  const centerY = 262;
  ctx.save();
  ctx.font = '900 560px "Saira Condensed Black"';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // A betűméretet úgy választjuk, hogy a (vastagított) 7-es a vászon magasságát kitöltse.
  const probe = ctx.measureText('7');
  const probeHeight = probe.actualBoundingBoxAscent + probe.actualBoundingBoxDescent;
  const fontSize = Math.round(560 * (glyphTarget / probeHeight));
  ctx.font = `900 ${fontSize}px "Saira Condensed Black"`;
  const metrics = ctx.measureText('7');
  const glyphHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;

  ctx.translate(256, centerY);
  ctx.transform(1, 0, -0.2, 1, 0, 0);
  // A Saira Condensed keskeny; a hetes legyen testesebb, ezért vízszintesen kissé széthúzzuk.
  ctx.scale(1.26, 1);
  const baseline = glyphHeight / 2 - metrics.actualBoundingBoxDescent;
  const top = baseline - metrics.actualBoundingBoxAscent;
  const bodyGradient = linear(ctx, 0, top, 0, top + glyphHeight, [
    [0, '#ff7f7f'],
    [0.36, '#ee1c32'],
    [0.7, '#c10a22'],
    [1, '#8a0016'],
  ]);

  ctx.lineJoin = 'round';
  // Kívülről befelé: sötét kontúr, arany gyűrű, vékony barna vonal, majd a megvastagított piros test.
  ctx.lineWidth = 84;
  ctx.strokeStyle = '#3c0008';
  ctx.strokeText('7', 0, baseline);
  ctx.lineWidth = 68;
  ctx.strokeStyle = linear(ctx, 0, top, 0, top + glyphHeight, [
    [0, '#fff3b0'],
    [0.5, '#f7c23a'],
    [1, '#b97508'],
  ]);
  ctx.strokeText('7', 0, baseline);
  ctx.lineWidth = 40;
  ctx.strokeStyle = '#7a3d00';
  ctx.strokeText('7', 0, baseline);
  ctx.lineWidth = 32;
  ctx.strokeStyle = bodyGradient;
  ctx.strokeText('7', 0, baseline);
  ctx.fillStyle = bodyGradient;
  ctx.fillText('7', 0, baseline);
  ctx.restore();

  // Csillanás a felső felén: a már megrajzolt pixelekre (source-atop), így nem lóg ki a betűből.
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const glossTop = centerY - glyphHeight / 2 - 30;
  ctx.fillStyle = linear(ctx, 0, glossTop, 0, glossTop + glyphHeight * 0.55, [
    [0, 'rgba(255,255,255,0.4)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.fillRect(0, glossTop, SIZE, glyphHeight * 0.55);
  ctx.restore();
}

// --- Közös kimenet --------------------------------------------------------------------------------

const SYMBOL_DRAWERS = {
  cherries: drawCherries,
  lemon: drawLemon,
  orange: drawOrange,
  grape: drawGrapes,
  watermelon: drawWatermelon,
  seven: drawSeven,
};

function renderSymbol(draw) {
  const raw = createCanvas(SIZE, SIZE);
  draw(raw.getContext('2d'));

  // Lágy, beépített árnyék: a teljes szimbólum körvonaláról, egyszer.
  const out = createCanvas(SIZE, SIZE);
  const ctx = out.getContext('2d');
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 12;
  ctx.drawImage(raw, 0, 0);

  const small = createCanvas(OUT_SIZE, OUT_SIZE);
  const smallCtx = small.getContext('2d');
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(out, 0, 0, OUT_SIZE, OUT_SIZE);
  return small;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [key, draw] of Object.entries(SYMBOL_DRAWERS)) {
    const canvas = renderSymbol(draw);
    fs.writeFileSync(path.join(OUT_DIR, `${key}.png`), canvas.toBuffer('image/png'));
  }
}

main();
