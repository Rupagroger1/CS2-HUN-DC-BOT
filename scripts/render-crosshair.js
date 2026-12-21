// A célkeresztes arculat képei (2026-12-21): a logó SVG-ben és PNG-ben, az animált Discord-szerverikon és az animált
// szerverbanner (a csatornalista tetejére), ezek GIF-ben és állóképként (PNG) is, a szerverprofil bannere és a meghívó
// háttere (állókép, PNG). A jel és a felirat: scripts/brand/crosshair.js.
//
//   node scripts/render-crosshair.js [kimeneti mappa]     (alapból assets/branding/celkereszt)
//   ONLY=logo,ikon,banner,profil,meghivo node scripts/render-crosshair.js   (csak a felsoroltak)
//
// A GIF-ekhez ffmpeg kell (palettegen/paletteuse: közös, a teljes animációból számolt paletta).
//
// Az animáció egy t = 0…1 hurok. A Discord a listákban az első kockát mutatja, ezért t = 0 nyugodt: nincs lövés,
// nincs csillanás. A hurok közepe táján jön a hármas sorozat: az ikonon a célkereszt szárai szétnyílnak és felrúg,
// mint a játékban; a banneren (ahol a célkereszt nincs rajta, mert a Discord mindenhol mellé teszi az ikont) a felirat
// három perjele villan fel egymás után. A villanások bevilágítják a füstöt; utána egy fémes csillanás fut végig. A füst, a szikrák és a fények
// folyamatosan, varrat nélkül ismétlődnek (a füst két, félfázissal eltolt rétegből áll, amelyek felváltva úsznak be
// és tűnnek el, így a hurok vége pontosan az eleje).
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createCanvas } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, registerFonts } = require('./brand/brand');
const X = require('./brand/crosshair');

const OUT_DIR = path.resolve(process.argv[2] || path.join(ASSET_DIR, 'branding', 'celkereszt'));
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (name) => !ONLY || ONLY.includes(name);

const DELAY_CS = 5; // 20 kocka/mp

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const x = clamp((v - a) / (b - a)); return x * x * (3 - 2 * x); };
const frac = (v) => v - Math.floor(v);
const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// --- Füst: vízszintesen periodikus, örvényes zaj -------------------------------------------------------------------

function hash(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1103515245);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (v) => v * v * v * (v * (v * 6 - 15) + 10);
const mod = (a, n) => ((a % n) + n) % n;

// Értékzaj, x-ben period cellánként ismétlődik.
function vnoise(x, y, period, s) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const xa = mod(x0, period);
  const xb = mod(x0 + 1, period);
  const a = hash(xa, y0, s);
  const b = hash(xb, y0, s);
  const c = hash(xa, y0 + 1, s);
  const d = hash(xb, y0 + 1, s);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbm(x, y, period, s, octaves = 5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x * f, y * f, period * f, s + o * 7919);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// Füsttextúra: fehér, az átlátszóság a sűrűség. w×h pixeles, x-ben varrat nélkül csempézhető; cells: hány zajcella
// fér a szélességre (kisebb = nagyobb gomolyok). profile(y01): a függőleges sűrűség (0–1).
function smokeTexture(w, h, { seed, cells = 5, warp = 1.1, lo = 0.4, hi = 0.82, octaves = 5, profile = () => 1 }) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let py = 0; py < h; py++) {
    const dens = profile(py / h);
    for (let px = 0; px < w; px++) {
      const x = (px / w) * cells;
      const y = (py / w) * cells;
      const qx = fbm(x, y, cells, seed + 11, octaves - 1);
      const qy = fbm(x + 3.1, y + 7.7, cells, seed + 23, octaves - 1);
      const n = fbm(x + warp * (qx - 0.5) * 2, y + warp * (qy - 0.5) * 2, cells, seed, octaves);
      const a = Math.pow(smooth(lo, hi, n), 1.5) * dens;
      const i = (py * w + px) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// A füst egy kockája: két réteg úszik vízszintesen drift pixelt egy fázis alatt; amelyik épp „visszaugrik”, annak a
// súlya ott 0, így a váltás nem látszik, és t = 1 pontosan t = 0.
function smokeFrame(ctx, w, h, textures, t, drift) {
  textures.forEach((tex, i) => {
    const phase = frac(t + i / textures.length);
    const weight = 1 - Math.abs(2 * phase - 1);
    if (!tex || weight <= 0) return;
    const ox = drift * (phase - 0.5) * (i % 2 ? -0.7 : 1);
    ctx.globalAlpha = weight;
    let x = mod(ox, w) - w;
    for (; x < w; x += w) ctx.drawImage(tex, x, 0, w, h);
  });
  ctx.globalAlpha = 1;
}

// A füst ideje: csak minden SMOKE_STEP-edik kockán lép (a lassú, lágy füstön ez nem látszik), így a GIF-ben a
// kockák fele-harmada a füst helyén változatlan, és sokkal kisebb a fájl.
function smokeTime(frame, { FRAMES, SMOKE_STEP }) {
  return (Math.floor(frame / SMOKE_STEP) * SMOKE_STEP) / FRAMES;
}

// --- Szikrák -------------------------------------------------------------------------------------------------------

// Felfelé szálló parázsszemek; mindegyik egész számú kört tesz meg a hurok alatt, az útja elején és végén
// láthatatlan, így varrat nélkül ismétlődik.
function makeEmbers(count, w, h, seed, { rise = 0.55, minR = 0.8, maxR = 2.4 } = {}) {
  const random = seeded(seed);
  const tints = ['#ffe7c7', '#ffd9a8', COLORS.white, COLORS.red, COLORS.green];
  return Array.from({ length: count }, () => ({
    x: random() * w,
    y: h * (0.45 + random() * 0.7),
    rise: h * rise * (0.6 + random() * 0.8),
    sway: 6 + random() * 18,
    swayTurns: 1 + Math.floor(random() * 2),
    drift: (random() - 0.3) * 60,
    turns: 1 + Math.floor(random() * 2),
    phase: random(),
    r: minR + random() * (maxR - minR),
    tint: tints[Math.floor(random() * tints.length)],
    flicker: random(),
  }));
}

function drawEmbers(ctx, embers, t, boost = 0) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const e of embers) {
    const p = frac(e.phase + t * e.turns);
    const x = e.x + e.drift * p + e.sway * Math.sin(2 * Math.PI * (p * e.swayTurns + e.flicker));
    const y = e.y - e.rise * p;
    const a = Math.sin(Math.PI * p) * (0.55 + 0.45 * Math.sin(2 * Math.PI * (t * 3 + e.flicker))) * (1 + boost);
    if (a <= 0.01) continue;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, e.r * 6);
    glow.addColorStop(0, rgba(e.tint, 0.5 * a));
    glow.addColorStop(0.3, rgba(e.tint, 0.16 * a));
    glow.addColorStop(1, rgba(e.tint, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x - e.r * 6, y - e.r * 6, e.r * 12, e.r * 12);
    ctx.fillStyle = rgba('#ffffff', Math.min(1, 0.9 * a));
    ctx.beginPath();
    ctx.arc(x, y, e.r * 0.6, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

// --- Hármas sorozat ------------------------------------------------------------------------------------------------

// A lövések kockái (0,15 mp-enként). spread/kick a célkereszté (512-es egységben), flash a villanás (0–1).
function burst(frame, shots) {
  let spread = 0;
  let kick = 0;
  let flash = 0;
  for (const s of shots) {
    const age = frame - s;
    if (age < 0) continue;
    spread += 26 * Math.exp(-age / 5);
    kick += 10 * Math.exp(-age / 4);
    flash += Math.exp(-age / 1.2);
  }
  return { spread, kick, flash: Math.min(1.4, flash) };
}

// Fémes csillanás: ferde fénysáv, amely a p = 0…1 alatt balról jobbra fut át az x0…x1 sávon.
function sheen(ctx, p, x0, x1, top, bottom, strength = 0.75) {
  if (p <= 0 || p >= 1) return;
  const width = (x1 - x0) * 0.16;
  const cx = x0 - width + p * (x1 - x0 + 2 * width);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.transform(1, 0, -0.45, 1, 0.45 * (top + bottom) / 2, 0);
  const g = ctx.createLinearGradient(cx - width, 0, cx + width, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, `rgba(255,255,255,${strength})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - width, top - 20, 2 * width, bottom - top + 40);
  ctx.restore();
}

// --- Fények --------------------------------------------------------------------------------------------------------

function radial(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(0.45, rgba(color, alpha * 0.42));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// Fénynyaláb: a forrástól (sx, sy) a cél (tx, ty) felé tágul (w0 → w1 szélesség), a forrásnál a legerősebb.
function beam(ctx, { from: [sx, sy], to: [tx, ty], w0, w1, color, a }) {
  const len = Math.hypot(tx - sx, ty - sy);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(ty - sy, tx - sx));
  const g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(0.55, rgba(color, a * 0.45));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  // A nyaláb széle lágy: egymásra rakott, egyre keskenyebb ékek.
  for (const k of [1, 0.7, 0.4]) {
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(0, (-w0 / 2) * k);
    ctx.lineTo(len, (-w1 / 2) * k);
    ctx.lineTo(len, (w1 / 2) * k);
    ctx.lineTo(0, (w0 / 2) * k);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// Fénytérkép: ahol világos, ott látszik a füst (a füstöt ez színezi). lights: [{x, y, r, color, a}] fényfoltok vagy
// [{from, to, w0, w1, color, a}] nyalábok.
function lightMap(w, h, lights) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  // A nyalábok külön rétegen, elmosva: a szélük így lágy, nem látszik az ékek éle.
  const beams = createCanvas(w, h);
  const b = beams.getContext('2d');
  for (const l of lights) {
    if (l.from) beam(b, l);
    else radial(ctx, l.x, l.y, l.r, l.color, l.a);
  }
  ctx.filter = 'blur(26px)';
  ctx.drawImage(beams, 0, 0);
  ctx.filter = 'none';
  return canvas;
}

// A füst megvilágítva: a textúrák sűrűségét a fénytérkép színezi, és hozzáadódik a képhez ('lighter').
function litSmoke(ctx, w, h, scale, textures, t, drift, map, alpha) {
  const layer = createCanvas(Math.round(w * scale), Math.round(h * scale));
  const l = layer.getContext('2d');
  l.scale(scale, scale);
  smokeFrame(l, w, h, textures, t, drift);
  l.globalCompositeOperation = 'source-in';
  l.drawImage(map, 0, 0, w, h);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha;
  ctx.drawImage(layer, 0, 0, w, h);
  ctx.restore();
}

// Vízszintes, anamorf fénycsík (mint egy objektív becsillanása): (cx, cy) a közepe, len a fél hossza.
function streak(ctx, cx, cy, len, thick, color, alpha) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [k, a] of [[6, 0.12], [2.2, 0.35], [1, 1]]) {
    const g = ctx.createLinearGradient(cx - len, 0, cx + len, 0);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.5, rgba(color, alpha * a));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - len, cy - (thick * k) / 2, 2 * len, thick * k);
  }
  ctx.restore();
}

// A logó külön rétegen készül, és egyben kap lágy árnyékot (ha betűnként kapná, a következő betű árnyéka ráesne az
// előzőre).
function withShadow(ctx, w, h, scale, blur, alpha, draw) {
  const layer = createCanvas(Math.round(w * scale), Math.round(h * scale));
  const l = layer.getContext('2d');
  l.scale(scale, scale);
  draw(l);
  ctx.save();
  ctx.shadowColor = `rgba(0,0,0,${alpha})`;
  ctx.shadowBlur = blur * scale;
  ctx.drawImage(layer, 0, 0, w, h);
  ctx.restore();
}

function vignette(ctx, w, h, cx, cy, inner, outer, a) {
  const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

// --- Szerverikon (512×512) -----------------------------------------------------------------------------------------

const ICON = { S: 512, FRAMES: 60, SMOKE_STEP: 2, SHOTS: [24, 27, 30], SHEEN: [40, 54] };

function iconScene() {
  const { S } = ICON;
  const tex = [
    smokeTexture(256, 256, { seed: 101, cells: 3, profile: (y) => 0.55 + 0.45 * y }),
    smokeTexture(256, 256, { seed: 202, cells: 3, profile: (y) => 0.55 + 0.45 * y }),
  ];
  const map = lightMap(S, S, [
    { x: S / 2, y: S * 0.12, r: S * 0.62, color: COLORS.red, a: 0.95 },
    { x: S / 2, y: S * 0.9, r: S * 0.62, color: COLORS.green, a: 0.95 },
    { x: S / 2, y: S / 2, r: S * 0.42, color: '#c8d2e6', a: 0.5 },
  ]);
  const flashMap = lightMap(S, S, [{ x: S / 2, y: S / 2, r: S * 0.6, color: '#ffe2bd', a: 1 }]);
  const embers = makeEmbers(26, S, S, 7, { rise: 0.6, minR: 1, maxR: 2.6 });
  // A jel mérete: a szárak vége a középtől 0,39·S (a lövés szétnyílása is a körön belül marad).
  const size = (512 * S * 0.39) / X.CROSS_REACH;

  return (ctx, t, scale) => {
    const frame = t * ICON.FRAMES;
    const b = burst(frame, ICON.SHOTS);
    const bg = ctx.createRadialGradient(S / 2, S * 0.46, 0, S / 2, S / 2, S * 0.72);
    bg.addColorStop(0, '#16171d');
    bg.addColorStop(1, '#040405');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);
    const ts = smokeTime(frame, ICON);
    litSmoke(ctx, S, S, scale, tex, ts, 60, map, 0.6);
    if (b.flash > 0.02) litSmoke(ctx, S, S, scale, tex, ts, 60, flashMap, 0.55 * b.flash);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    radial(ctx, S / 2, S / 2, S * 0.34, '#ffffff', 0.05 + 0.22 * b.flash);
    ctx.restore();
    drawEmbers(ctx, embers, t, 0.6 * b.flash);
    vignette(ctx, S, S, S / 2, S / 2, S * 0.3, S * 0.75, 0.55);
    const p = (frame - ICON.SHEEN[0]) / (ICON.SHEEN[1] - ICON.SHEEN[0]);
    withShadow(ctx, S, S, scale, 18, 0.65, (l) => X.drawCrosshair(l, S / 2, S / 2, size, {
      spread: b.spread,
      kick: b.kick,
      paint: (c) => sheen(c, p, 0, 512, 0, 512, 0.7),
    }));
  };
}

// --- Szerverbanner (960×540) ---------------------------------------------------------------------------------------

// A Discord a bannert több helyen mást-mást mutat belőle: a profil-előugró ablak a középső sávját, a felfedezés
// kártyáján a bal alsó sarkot az ikon, a jobb felsőt a nagyítás gombja takarja. Ezért minden lényeges a középső
// sávban van, a két sarokban csak háttér. A célkereszt a tulajdonos kérésére nincs a banneren (az ikon mindenhol
// mellette van): csak a „CS2 // HUN” felirat és alatta a weboldal címe. A csatornalista tetején a Discord a szerver
// nevét a banner felső negyedére írja, ezért a felirat a közép alatt van (CENTER_Y: a nagybetűk közepe), a cím
// (SITE) pedig elég nagy, hogy a kis bannerképen is olvasható legyen.
const BANNER = {
  W: 960, H: 540, FRAMES: 80, SMOKE_STEP: 5, SHOTS: [30, 33, 36], SHEEN: [48, 68], CAP: 136, CENTER_Y: 278,
  SITE: { size: 38, spacing: 11, gap: 64 },
};

// A szerverprofil bannere: ugyanaz a jelenet, más elrendezéssel. Ezt a képet a Discord sok helyen, más-más vágással
// mutatja, és mindenhol a bal alsó részre lóg az ikon:
//   - a felfedezés / keresés kártyáján és a szerverkártyán szinte egészben (16:9, 2:1), jobb felül a nagyítás gombja;
//   - a profilkártyán a középső 5:2-es sávot;
//   - a csevegésbe küldött meghívó előnézetén egy kb. 4,2:1-es csíkot (a tulajdonos képernyőképein a 188–419. és a
//     167–385. sor látszott), ahol az ikon a csík alsó felét takarja a szélesség ~28%-áig (a 309. sortól lefelé).
// Ezért a felirat vízszintesen középen van (a kártyákon így nagy és hangsúlyos), a 195–299. sorban, vagyis a meghívó-
// előnézet ikonja fölött; a cím alatta középen, ahol az ikon már nem ér el. A tulajdonos kérésére állókép (nem kell
// animálni), nagy felbontásban és élesen: STILL a kimenet nagyítása (960×540 · 8/3 = 2560×1440), a füst ekkora
// textúrából készül.
const PROFILE = {
  ...BANNER, CAP: 104, CENTER_Y: 247, CENTER_X: 480, STILL: 8 / 3,
  SITE: { size: 28, spacing: 9, gap: 48 },
};

function bannerScene(cfg = BANNER) {
  const { W, H, CAP } = cfg;
  const cy = cfg.CENTER_Y;
  const cx = cfg.CENTER_X ?? W / 2;
  const wordW = X.wordmarkWidth(CAP);
  const word = { x: cx - wordW / 2, baseline: cy + CAP / 2 };
  // A három perjel (piros, fehér, zöld) a felirat saját koordinátáiban és a képen: a sorozat lövésenként egyet villant.
  const slashes = X.wordmarkShapes(CAP).shapes.filter((sh) => sh.pts).map((sh) => {
    const [mx, my] = sh.pts.reduce(([ax, ay], [x, y]) => [ax + x / 4, ay + y / 4], [0, 0]);
    return { key: sh.key, pts: sh.pts, x: word.x + mx - SLANT * my, y: word.baseline + my };
  });
  const flashAt = slashes[1];

  const profile = (y) => 0.55 + 0.45 * smooth(0.05, 0.95, y);
  const tex = [
    // Állóképnél (STILL) csak a t = 0-ban látszó réteg kell, az viszont teljes felbontásban, több zajszinttel: a füst
    // így a nagy képen is éles, nem egy kis textúra felnagyítva.
    cfg.STILL ? null : smokeTexture(480, 270, { seed: 11, cells: 3, lo: 0.34, hi: 0.8, profile }),
    cfg.STILL
      ? smokeTexture(Math.round(W * cfg.STILL), Math.round(H * cfg.STILL), { seed: 37, cells: 3, lo: 0.34, hi: 0.8, octaves: 7, profile })
      : smokeTexture(480, 270, { seed: 37, cells: 3, lo: 0.34, hi: 0.8, profile }),
  ];
  // A fény: bal felülről piros, jobb alulról zöld nyaláb, a kettő a felirat mögött ér össze, ott hideg fehér
  // (átlósan, fentről lefelé olvasva a zászló). A két sarok, amit a Discord kártyáján az ikon és a gomb takar,
  // ezekben a nyalábokban csak füst.
  const center = [cx, cy];
  const lights = [
    { from: [-W * 0.08, -H * 0.25], to: center, w0: 120, w1: 520, color: COLORS.red, a: 1 },
    { from: [W * 1.08, H * 1.25], to: center, w0: 120, w1: 520, color: COLORS.green, a: 1 },
    { x: W * 0.12, y: 0, r: W * 0.4, color: COLORS.red, a: 0.7 },
    { x: W * 0.88, y: H, r: W * 0.4, color: COLORS.green, a: 0.7 },
    { x: W * 0.5, y: cy, r: W * 0.38, color: '#c9d3ea', a: 0.35 },
  ];
  const map = lightMap(W, H, lights);
  // A nyalábok közvetlen fénye (füst nélkül is látszik, halványan).
  const direct = lightMap(W, H, lights.slice(0, 2));
  const flashMap = lightMap(W, H, [{ x: flashAt.x, y: flashAt.y, r: W * 0.38, color: '#ffe0b8', a: 1 }]);
  const embers = makeEmbers(42, W, H, 3, { rise: 0.8, minR: 1.1, maxR: 3.2 });

  return (ctx, t, scale) => {
    const frame = t * cfg.FRAMES;
    // Lövésenként a saját perjele villan (0–1), az összeg világítja be a füstöt.
    const pulses = cfg.SHOTS.map((s) => (frame >= s ? Math.exp(-(frame - s) / 1.2) : 0));
    const flash = Math.min(1.4, pulses.reduce((a, v) => a + v, 0));
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, W * 0.75);
    bg.addColorStop(0, '#121318');
    bg.addColorStop(1, '#030304');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.18;
    ctx.drawImage(direct, 0, 0, W, H);
    ctx.restore();
    const ts = smokeTime(frame, cfg);
    litSmoke(ctx, W, H, scale, tex, ts, 110, map, 0.95);
    if (flash > 0.02) litSmoke(ctx, W, H, scale, tex, ts, 110, flashMap, 0.7 * flash);

    // A felirat mögötti fénymag; lövéskor a villanó perjel mögött a saját színében izzik, és vízszintes becsillanás fut.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    radial(ctx, cx, cy, W * 0.34, '#dfe6f5', 0.07);
    slashes.forEach((sl, i) => {
      if (pulses[i] > 0.01) radial(ctx, sl.x, sl.y, W * 0.2, sl.key === 'white' ? '#ffe6c8' : COLORS[sl.key], 0.55 * pulses[i]);
    });
    ctx.restore();
    slashes.forEach((sl, i) => streak(ctx, sl.x, sl.y, W * 0.42, 1.6, '#e6eeff', 0.6 * pulses[i]));

    drawEmbers(ctx, embers, t, 0.6 * flash);
    vignette(ctx, W, H, cx, cy, W * 0.3, W * 0.75, 0.6);

    // A felirat, alatta lágy árnyék, hogy a fényekből kiváljon; a villanó perjel kifehéredik, utána csillanás.
    const p = (frame - cfg.SHEEN[0]) / (cfg.SHEEN[1] - cfg.SHEEN[0]);
    withShadow(ctx, W, H, scale, 26, 0.75, (l) => {
      X.drawWordmark(l, word.x, word.baseline, CAP, {
        paint: (c, width) => {
          c.save();
          c.globalCompositeOperation = 'source-atop';
          slashes.forEach((sl, i) => {
            if (pulses[i] <= 0.01) return;
            c.fillStyle = `rgba(255,255,255,${0.5 * Math.min(1, pulses[i])})`;
            c.beginPath();
            sl.pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
            c.closePath();
            c.fill();
          });
          c.restore();
          sheen(c, p, 0, width + CAP * 0.3, -CAP, 0, 0.8);
        },
      });
    });

    // Alatta a weboldal címe, ritkított betűkkel.
    const text = 'CS2HUN.HU';
    ctx.save();
    const { size, spacing, gap } = cfg.SITE;
    ctx.font = `800 ${size}px Inter`;
    const widths = [...text].map((ch) => ctx.measureText(ch).width);
    const total = widths.reduce((a, v) => a + v, 0) + spacing * (text.length - 1);
    let x = cx - total / 2;
    const y = word.baseline + gap;
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 12 * scale;
    [...text].forEach((ch, i) => {
      ctx.fillStyle = i >= 6 ? COLORS.red : '#e9edf3';
      ctx.fillText(ch, x, y);
      x += widths[i] + spacing;
    });
    ctx.restore();
  };
}

// --- Meghívó háttere (1920×1080, állókép) --------------------------------------------------------------------------

// A Discord a meghívó hátterét a böngészőben megnyitott meghívó, a megerősítő ablakok és a beléptetés mögött mutatja,
// egész oldalon, középen a meghívókártyával. Ezért ide nem kerül felirat (a kártya kitakarná): a célkereszt van rajta
// nagyban, szétnyílt állásban (mint lövés után), úgy, hogy a kártya a középső résébe essen, és a négy szár keretezze.
// Telefonon a kép közepéből csak egy keskeny álló sáv látszik: ott a piros és a zöld szár marad a kártya fölött és
// alatt. Animálni itt nem lehet, ezért csak PNG.
const INVITE = { W: 1920, H: 1080, ARM: 58, GAP: 290 };

function inviteScene() {
  const { W, H } = INVITE;
  const cx = W / 2;
  const cy = H / 2;
  const k = INVITE.ARM / X.CROSS.T;
  const size = 512 * k;
  const spread = INVITE.GAP / k - X.CROSS.G;

  const profile = (y) => 0.55 + 0.45 * smooth(0.05, 0.95, y);
  const tex = [smokeTexture(960, 540, { seed: 37, cells: 3, lo: 0.3, hi: 0.8, profile })];
  const lights = [
    { from: [-W * 0.08, -H * 0.25], to: [cx, cy], w0: 240, w1: 1040, color: COLORS.red, a: 1 },
    { from: [W * 1.08, H * 1.25], to: [cx, cy], w0: 240, w1: 1040, color: COLORS.green, a: 1 },
    { x: W * 0.12, y: 0, r: W * 0.4, color: COLORS.red, a: 0.7 },
    { x: W * 0.88, y: H, r: W * 0.4, color: COLORS.green, a: 0.7 },
    { x: cx, y: cy, r: W * 0.38, color: '#c9d3ea', a: 0.35 },
  ];
  const map = lightMap(W, H, lights);
  const direct = lightMap(W, H, lights.slice(0, 2));
  const embers = makeEmbers(110, W, H, 5, { rise: 0.8, minR: 1.6, maxR: 4.6 });

  return (ctx, t, scale) => {
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, W * 0.75);
    bg.addColorStop(0, '#121318');
    bg.addColorStop(1, '#030304');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.18;
    ctx.drawImage(direct, 0, 0, W, H);
    ctx.restore();
    // Egy füstréteg elég (nem mozog).
    litSmoke(ctx, W, H, scale, tex, 0.5, 0, map, 1);

    // A szárak mögött a saját színük halvány izzása, középen fénymag.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const mid = INVITE.GAP + (X.CROSS.L * k) / 2;
    radial(ctx, cx, cy - mid, 260, COLORS.red, 0.22);
    radial(ctx, cx, cy + mid, 260, COLORS.green, 0.22);
    radial(ctx, cx - mid, cy, 240, '#dfe6f5', 0.1);
    radial(ctx, cx + mid, cy, 240, '#dfe6f5', 0.1);
    radial(ctx, cx, cy, W * 0.3, '#dfe6f5', 0.08);
    ctx.restore();

    drawEmbers(ctx, embers, t);
    vignette(ctx, W, H, cx, cy, W * 0.3, W * 0.75, 0.6);
    withShadow(ctx, W, H, scale, 40, 0.75, (l) => X.drawCrosshair(l, cx, cy, size, { spread }));
  };
}

// --- Kimenet -------------------------------------------------------------------------------------------------------

function renderFrame(w, h, scale, paint, t) {
  const canvas = createCanvas(Math.round(w * scale), Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  paint(ctx, t, scale);
  return canvas;
}

// GIF ffmpeggel: a teljes animációból számolt közös paletta (a füst színátmenetei így nem villódznak), enyhe
// szórással (sierra2_4a), és csak a változó téglalap kerül a kockákba (diff_mode=rectangle).
function writeGif(file, w, h, frames, paint) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-celkereszt-'));
  try {
    for (let i = 0; i < frames; i++) {
      const f = path.join(tmp, `f${String(i).padStart(3, '0')}.png`);
      fs.writeFileSync(f, renderFrame(w, h, 1, paint, i / frames).toBuffer('image/png'));
    }
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-framerate', String(100 / DELAY_CS), '-i', path.join(tmp, 'f%03d.png'),
      '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle',
      '-loop', '0', file,
    ]);
    console.log(`Kész: ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function writePng(file, canvas) {
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
  console.log(`Kész: ${path.relative(process.cwd(), file)} (${canvas.width}×${canvas.height})`);
}

// A logó állóképei és SVG-i (átlátszó háttér). A „vilagos” változat világos háttérre: sötét felirat, a fehér
// szárak sötét körvonallal (a játékban is így látszik világos falon).
const LIGHT = { text: '#0b0b0e', white: '#cfd4db', outline: '#1a1b20' };

function logoFiles() {
  const svgDoc = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>\n`;
  const save = (name, w, h, body, draw, pngWidth) => {
    fs.writeFileSync(path.join(OUT_DIR, `${name}.svg`), svgDoc(w, h, body));
    console.log(`Kész: ${path.relative(process.cwd(), path.join(OUT_DIR, `${name}.svg`))}`);
    const scale = pngWidth / w;
    writePng(path.join(OUT_DIR, `${name}.png`), renderFrame(w, h, scale, draw, 0));
  };

  // A jel magában.
  save('logo-jel', 512, 512, X.crosshairSvg(), (ctx) => X.drawCrosshair(ctx, 256, 256, 512), 1024);

  // Vízszintes: jel + felirat.
  const cap = 200;
  const lay = X.lockupLayout(cap);
  const pad = 24;
  const w = Math.ceil(lay.width + 2 * pad);
  const h = Math.ceil(lay.height + 2 * pad);
  const cy = h / 2;
  const markX = pad + lay.mark.cx;
  const wordX = pad + lay.word.x;
  const base = cy + lay.word.baseline;
  const k = lay.markSize / 512;
  const lockupSvg = (opts, word) => `<g transform="translate(${markX - 256 * k} ${cy - 256 * k}) scale(${k})">${X.crosshairSvg(opts)}</g>`
    + `<g transform="translate(${wordX} ${base})">${X.wordmarkSvg(cap, word)}</g>`;
  save('logo-vizszintes', w, h, lockupSvg({}, {}), (ctx) => {
    X.drawCrosshair(ctx, markX, cy, lay.markSize);
    X.drawWordmark(ctx, wordX, base, cap);
  }, 2048);
  const lightMark = { colors: { side: '#ffffff', dot: '#ffffff' }, outline: LIGHT.outline };
  const lightWord = { colors: { text: LIGHT.text, white: LIGHT.white } };
  save('logo-vizszintes-vilagos', w, h, lockupSvg(lightMark, lightWord), (ctx) => {
    X.drawCrosshair(ctx, markX, cy, lay.markSize, lightMark);
    X.drawWordmark(ctx, wordX, base, cap, lightWord);
  }, 2048);

  // Álló: a jel felül, alatta a felirat.
  const wordW = X.wordmarkWidth(cap);
  const reach = cap * 1.15;
  const size = (512 * reach) / X.CROSS_REACH;
  const sw = Math.ceil(Math.max(wordW, 2 * reach) + 2 * pad);
  const gap = cap * 0.5;
  const sh = Math.ceil(2 * reach + gap + cap + 2 * pad);
  const mcx = sw / 2;
  const mcy = pad + reach;
  const wx = (sw - wordW) / 2;
  const wb = pad + 2 * reach + gap + cap;
  const sk = size / 512;
  save('logo-allo', sw, sh,
    `<g transform="translate(${mcx - 256 * sk} ${mcy - 256 * sk}) scale(${sk})">${X.crosshairSvg()}</g><g transform="translate(${wx} ${wb})">${X.wordmarkSvg(cap)}</g>`,
    (ctx) => {
      X.drawCrosshair(ctx, mcx, mcy, size);
      X.drawWordmark(ctx, wx, wb, cap);
    }, 1600);

  // Egyszínű (pl. hímzéshez, egyszínű nyomáshoz): minden fehér, körvonal nélkül.
  const mono = { colors: { top: '#ffffff', bottom: '#ffffff', side: '#ffffff', dot: '#ffffff' }, outline: null };
  const monoWord = { colors: { text: '#ffffff', red: '#ffffff', white: '#ffffff', green: '#ffffff' } };
  save('logo-egyszinu', w, h, lockupSvg(mono, monoWord), (ctx) => {
    X.drawCrosshair(ctx, markX, cy, lay.markSize, mono);
    X.drawWordmark(ctx, wordX, base, cap, monoWord);
  }, 2048);
}

function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (want('logo')) logoFiles();
  if (want('ikon')) {
    const paint = iconScene();
    writePng(path.join(OUT_DIR, 'ikon.png'), renderFrame(ICON.S, ICON.S, 2, paint, 0));
    writeGif(path.join(OUT_DIR, 'ikon.gif'), ICON.S, ICON.S, ICON.FRAMES, paint);
  }
  if (want('banner')) {
    const paint = bannerScene();
    writePng(path.join(OUT_DIR, 'banner.png'), renderFrame(BANNER.W, BANNER.H, 1, paint, 0));
    writePng(path.join(OUT_DIR, 'banner-nagy.png'), renderFrame(BANNER.W, BANNER.H, 2, paint, 0));
    writeGif(path.join(OUT_DIR, 'banner.gif'), BANNER.W, BANNER.H, BANNER.FRAMES, paint);
  }
  if (want('profil')) {
    const paint = bannerScene(PROFILE);
    writePng(path.join(OUT_DIR, 'profil-banner.png'), renderFrame(PROFILE.W, PROFILE.H, PROFILE.STILL, paint, 0));
  }
  if (want('meghivo')) {
    writePng(path.join(OUT_DIR, 'meghivo-hatter.png'), renderFrame(INVITE.W, INVITE.H, 1, inviteScene(), 0.37));
  }
}

if (require.main === module) main();

module.exports = { iconScene, bannerScene, inviteScene, renderFrame, ICON, BANNER, PROFILE, INVITE };
