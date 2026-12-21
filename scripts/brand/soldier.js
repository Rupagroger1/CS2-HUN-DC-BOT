// A CS2 HUN logója (2026-12-21, a tulajdonos választása): térdelő lövész AK-val, piros–fehér–zöld kitöltéssel.
// Saját rajz, nem a hivatalos Counter-Strike-logó katonája (az a Valve védjegye): térdelő céllövő-tartás, az első
// könyök a térden, AK ívelt tárral. A sávok az arculat 12°-os dőlésével futnak (brand.js: SLANT).
//
// Az alak egy 200×200-as négyzetben van, csontvázból felépítve: az ízületek közti végtagok elvékonyodó „kapszulák”, a
// törzs, a sisak és a fegyver sokszög. Az előtérben lévő részeket (első láb, első kar) vékony rés választja el a
// mögöttük lévőktől, ettől olvasható a sziluett. Rajzolás: drawSoldier(ctx, x, y, size, opciók).
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { COLORS, SLANT } = require('./brand');

// Az AK oldalnézetben (cső jobbra, a 0,0 a tus hátsó felső sarka; 190 egység hosszú).
const AK =
  'M0 2 L46 -3 L48 -8 L104 -8 L107 -12 L114 -12 L116 -7 L166 -7 L167 -12 L171 -12 L172 -5 L190 -5 L190 1 ' +
  'L170 1 L168 3 L122 3 L119 7 L108 7 C110 24 116 38 127 48 L114 56 C103 44 96 28 94 8 ' +
  'L84 8 L77 34 L66 34 L70 9 L48 9 L8 27 L0 27 Z';
// Az AK a csontváz koordinátáiban: eltolás, elforgatás (fok), nagyítás.
const RIFLE = { x: 92, y: 60, rotate: -3, scale: 0.56 };
// Az egész alak eltolása, hogy a négyzet közepén legyen.
const SHIFT = { x: -20, y: -1 };

// Csontváz (jobbra céloz, a talaj y≈182).
const J = {
  hip: [68, 128],
  shoulder: [98, 64],
  rearKnee: [104, 174],
  rearAnkle: [62, 172],
  rearToe: [44, 180],
  frontKnee: [130, 110],
  frontAnkle: [138, 170],
  grip: [118, 70],
  fore: [150, 62],
};

// Elvékonyodó végtag a-tól b-ig: két különböző sugarú kör és a közös érintőik.
function limb([x1, y1], [x2, y2], ra, rb, n = 18) {
  const d = Math.hypot(x2 - x1, y2 - y1);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const phi = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / d)));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = ang - phi + (2 * phi * i) / n;
    pts.push([x2 + rb * Math.cos(t), y2 + rb * Math.sin(t)]);
  }
  for (let i = 0; i <= n; i++) {
    const t = ang + phi + ((2 * Math.PI - 2 * phi) * i) / n;
    pts.push([x1 + ra * Math.cos(t), y1 + ra * Math.sin(t)]);
  }
  return pts;
}

const chain = (points, radii) => points.slice(1).map((p, i) => limb(points[i], p, radii[i], radii[i + 1]));

// Az alak részei rétegenként (hátulról előre). Egy rész sokszögek listája ([x, y] pontokból) vagy SVG-útvonal.
const [ax, ay] = J.rearAnkle;
const [tx, ty] = J.rearToe;
const [fx, fy] = J.frontAnkle;
const PARTS = {
  rearLeg: [
    ...chain([J.hip, J.rearKnee, J.rearAnkle], [15, 10, 7]),
    [[ax - 6, ay - 16], [ax + 6, ay - 10], [tx + 4, ty + 3], [tx - 6, ty + 2]],
  ],
  rearArm: chain([[J.shoulder[0] - 6, J.shoulder[1] + 2], [82, 86], J.grip], [8, 6.5, 5.5]),
  frontLeg: [
    ...chain([[J.hip[0] + 8, J.hip[1] - 4], J.frontKnee, J.frontAnkle], [14, 9.5, 6.5]),
    [[fx - 7, fy - 6], [fx + 6, fy - 4], [fx + 22, fy + 5], [fx + 22, fy + 12], [fx - 8, fy + 12]],
  ],
  torso: [
    'M86 54 C97 51 107 55 110 64 C111 78 102 100 90 126 C86 135 77 140 68 138 C58 135 56 124 59 112 C63 94 68 76 74 63 C77 58 81 55 86 54 Z',
    'M80 58 C71 61 65 67 63 77 C60 90 59 100 60 110 L68 112 Z',
  ],
  neck: [limb([102, 58], [110, 46], 7, 6)],
  head: [
    'M96 40 C95 26 104 18 115 18 C126 18 133 26 133 36 L136 40 L134 43 L118 44 L100 45 Z',
    'M111 42 L127 43 L129 48 L133 52 L129 54 L130 58 L124 61 L114 60 Z',
  ],
  frontArm: chain(
    [[J.shoulder[0] + 4, J.shoulder[1] + 4], [J.frontKnee[0] - 4, J.frontKnee[1] - 9], J.fore],
    [8.5, 7, 6],
  ),
};

// Pontok a csontváz koordinátáiból a négyzetbe (az alak eltolásával).
const place = ([x, y]) => [x + SHIFT.x, y + SHIFT.y];
// Az AK egy pontja (a saját koordinátáiban) a négyzetben.
function rifleAt([x, y]) {
  const a = (RIFLE.rotate * Math.PI) / 180;
  const sx = x * RIFLE.scale;
  const sy = y * RIFLE.scale;
  return place([RIFLE.x + sx * Math.cos(a) - sy * Math.sin(a), RIFLE.y + sx * Math.sin(a) + sy * Math.cos(a)]);
}
// Nevezetes pontok az animációkhoz: a csőtorkolat, a hüvelykivető nyílás, a sisak teteje.
const POINTS = {
  muzzle: rifleAt([190, -2]),
  ejection: rifleAt([86, -6]),
  helmetTop: place([115, 18]),
};

function addShape(ctx, shape) {
  if (typeof shape === 'string') return new Path2D(shape);
  const p = new Path2D();
  shape.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

function fillPart(ctx, name) {
  for (const shape of PARTS[name]) ctx.fill(addShape(ctx, shape));
}

// Előtérrész: előbb kivágja maga körül a rést (w egység), aztán kitölti magát.
function cutPart(ctx, name, w, extra) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = 2 * w;
  ctx.lineJoin = 'round';
  for (const shape of PARTS[name]) {
    const p = addShape(ctx, shape);
    ctx.fill(p);
    ctx.stroke(p);
  }
  if (extra) {
    extra(ctx);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  fillPart(ctx, name);
  if (extra) {
    extra(ctx);
    ctx.fill();
  }
}

// A kéz az előaggyal (elforgatott ellipszis).
function foreHand(ctx) {
  const [x, y] = J.fore;
  ctx.beginPath();
  ctx.ellipse(x + 2, y + 3, 8, 6, (-20 * Math.PI) / 180, 0, 2 * Math.PI);
}

// A sziluett fehérrel a 200-as négyzetben. extra(ctx): a sziluetthez adott további formák (pl. a sapka), a
// négyzet koordinátáiban, a kitöltés előtt.
function silhouette(ctx, { extra } = {}) {
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.save();
  ctx.translate(SHIFT.x, SHIFT.y);
  fillPart(ctx, 'rearLeg');
  fillPart(ctx, 'rearArm');
  cutPart(ctx, 'frontLeg', 3.2);
  fillPart(ctx, 'torso');
  fillPart(ctx, 'neck');
  fillPart(ctx, 'head');
  ctx.save();
  ctx.translate(RIFLE.x, RIFLE.y);
  ctx.rotate((RIFLE.rotate * Math.PI) / 180);
  ctx.scale(RIFLE.scale, RIFLE.scale);
  ctx.fill(new Path2D(AK));
  ctx.restore();
  cutPart(ctx, 'frontArm', 2, foreHand);
  ctx.restore();
  if (extra) extra(ctx);
  // A sisak alsó éle (rés a sisak és az arc között).
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(80, 44);
  ctx.lineTo(114, 42);
  ctx.stroke();
  ctx.restore();
}

// A trikolór: három egyforma sáv a sziluett magasságában (y 16–184), 12°-ban jobbra emelkedve.
function tricolor(ctx, colors = {}) {
  const fills = { red: COLORS.red, white: COLORS.white, green: COLORS.green, ...colors };
  const top = 16;
  const h = (184 - top) / 3;
  ctx.save();
  ctx.transform(1, -SLANT, 0, 1, 0, SLANT * 100);
  [fills.red, fills.white, fills.green].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(-100, i === 0 ? -200 : top + i * h, 400, i === 2 ? 400 : i === 0 ? 200 + top + h : h);
  });
  ctx.restore();
}

// A logó rárajzolása: (x, y) a 200-as négyzet bal felső sarka a célon, size a mérete. pixelRatio: a cél vászon
// nagyítása (a köztes réteg ekkora felbontású). fill: 'tricolor' vagy egy szín; colors: a trikolór színei felülírva
// (pl. sötét alak fehér sávval a piros profilképen). dx, dy: az egész alak eltolása a
// négyzet egységeiben (hátrarúgás). extra: a sziluetthez adott formák (lásd silhouette). paint(lctx): a kitöltött
// alakra rajzol, csak a sziluetten belül (pl. fénycsík).
function drawSoldier(ctx, x, y, size, { pixelRatio = 1, fill = 'tricolor', colors, dx = 0, dy = 0, extra, paint } = {}) {
  const px = Math.ceil(size * pixelRatio);
  const shape = createCanvas(px, px);
  const sctx = shape.getContext('2d');
  sctx.scale(px / 200, px / 200);
  sctx.translate(dx, dy);
  silhouette(sctx, { extra });
  // A kitöltés külön rétegen, a sziluettel kivágva (a source-in minden rajzolásnál törölné a korábbi sávokat).
  const layer = createCanvas(px, px);
  const lctx = layer.getContext('2d');
  lctx.scale(px / 200, px / 200);
  if (fill === 'tricolor') tricolor(lctx, colors);
  else {
    lctx.fillStyle = fill;
    lctx.fillRect(0, 0, 200, 200);
  }
  lctx.save();
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.globalCompositeOperation = 'destination-in';
  lctx.drawImage(shape, 0, 0);
  lctx.restore();
  if (paint) {
    lctx.globalCompositeOperation = 'source-atop';
    paint(lctx);
  }
  ctx.drawImage(layer, x, y, size, size);
}

module.exports = { drawSoldier, POINTS, SHIFT, GEOMETRY: { J, PARTS, AK, RIFLE } };
