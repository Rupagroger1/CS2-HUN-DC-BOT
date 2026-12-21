// A téli (karácsonyi) kiadás képei: `node scripts/render-winter.js [kimeneti-mappa]`
// Kimenet (alapból assets/branding/winter/):
//   ikon-hoeses.gif, ikon-sapka.gif, ikon-fenyfuzer.gif, ikon-csillogas.gif – az animált szerverikon négy téli
//   változata (512×512, 3 mp-es hurok), mind a scripts/render-logo.js derengő H-jára építve;
//   banner-tel.png – a szerverbanner (scripts/render-brand.js, server-banner) téli változata hóeséssel és
//   hósapkás felirattal (1920×1080); banner-tel.gif – ugyanez animálva, eső hóval (960×540, 3. szintű boost kell).
// 2026-12-21, a tulajdonos kérése: „mivel tél van meg karácsony, legyen kissé téli meg karácsonyos a banner meg az
// animált ikon is”. Az alap (sötét háttér, derengő trikolór) marad, a téli elemek csak rákerülnek.
//
// Fejlesztői gépen futtatandó, nem a szerveren; a GIF-eket az ImageMagick (`convert`) fűzi össze. Determinisztikus.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createCanvas } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, POLYGONS, drawMark, registerFonts } = require('./brand/brand');

const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding', 'winter');
const FRAMES = 60;
const DELAY_CS = 5; // 3 mp-es hurok
const GOLD = '#f2c35b';

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// --- Hó --------------------------------------------------------------------------------------------------------

// Hópelyhek egy w×h-s képre. A hurok végén minden pehely pontosan a kezdőhelyén van: függőlegesen speed·(h+2m)-et
// tesz meg (speed egész), oldalra sin-nel ring, egész számú periódussal.
function makeFlakes(count, w, h, seed, { minR = 1, maxR = 3.5 } = {}) {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const r = minR + (maxR - minR) * random() ** 2;
    return {
      x: random() * w,
      y: random() * h,
      r,
      // A nagyobb (közelebbi) pelyhek gyorsabban esnek.
      speed: r > (minR + maxR) / 2 ? 2 : 1,
      sway: 3 + random() * 8,
      phase: random(),
      alpha: 0.45 + 0.5 * random(),
    };
  });
}

function drawFlakes(ctx, flakes, w, h, t) {
  const margin = 12;
  ctx.save();
  for (const f of flakes) {
    const span = h + 2 * margin;
    const y = ((f.y + t * f.speed * span) % span) - margin;
    const x = f.x + f.sway * Math.sin(2 * Math.PI * (t + f.phase));
    const g = ctx.createRadialGradient(x, y, 0, x, y, f.r * 1.8);
    g.addColorStop(0, `rgba(255,255,255,${f.alpha})`);
    g.addColorStop(0.55, `rgba(240,246,255,${f.alpha * 0.6})`);
    g.addColorStop(1, 'rgba(240,246,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, f.r * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Hósapka egy vízszintes felület tetején, x0-tól x1-ig, y magasságban: hullámos teteje, kicsit túllóg a széleken,
// alján halvány kékes árnyék.
function snowCap(ctx, x0, x1, y, height, seed) {
  const random = seeded(seed);
  const over = height * 0.45;
  const a = x0 - over;
  const b = x1 + over;
  const steps = Math.max(6, Math.round((b - a) / 7));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(a, y + height * 0.35);
  for (let i = 0; i <= steps; i++) {
    const x = a + ((b - a) * i) / steps;
    // A szélek felé elvékonyodik.
    const edge = Math.sin((Math.PI * i) / steps);
    const top = y - height * (0.35 + 0.65 * edge) - random() * height * 0.25 * edge;
    ctx.lineTo(x, top);
  }
  ctx.lineTo(b, y + height * 0.35);
  // Alul enyhén ívelt, a felületre simul.
  ctx.quadraticCurveTo((a + b) / 2, y + height * 0.7, a, y + height * 0.35);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, y - height, 0, y + height * 0.6);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.7, '#f1f5fb');
  g.addColorStop(1, '#c9d6e8');
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

// --- Az ikon alapja (a scripts/render-logo.js derengő H-ja) ---------------------------------------------------

const S = 512;
const MARK = 430;
const MX = (S - MARK) / 2;
const K = MARK / 200;
// A jel egy pontja a 200-as négyzetből a 512-es képre.
const at = ([x, y]) => [MX + x * K, MX + y * K];

function iconBackground(ctx) {
  const g = ctx.createRadialGradient(S / 2, S * 0.46, 0, S / 2, S / 2, S * 0.7);
  g.addColorStop(0, '#15151a');
  g.addColorStop(1, '#040405');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
}

function glowingMark(ctx, glow) {
  for (const key of ['white', 'red', 'green']) {
    const only = { red: 0, white: 0, green: 0, [key]: 1 };
    ctx.save();
    ctx.shadowColor = COLORS[key];
    ctx.shadowBlur = 46 * glow;
    drawMark(ctx, MX, MX, MARK, { parts: only });
    ctx.shadowBlur = 18 * glow;
    drawMark(ctx, MX, MX, MARK, { parts: only });
    ctx.restore();
  }
  drawMark(ctx, MX, MX, MARK);
}

// A két szár teteje a képen: [bal x, jobb x, y].
function stemTop(key) {
  const [l, r] = [at(POLYGONS[key][0]), at(POLYGONS[key][1])];
  return [l[0], r[0], l[1]];
}

const breathe = (t) => 0.8 + 0.2 * Math.cos(2 * Math.PI * t);

// --- Az ikon változatai ------------------------------------------------------------------------------------------

const ICON_FLAKES = makeFlakes(46, S, S, 21, { minR: 1.2, maxR: 4.2 });

// 1 · Hóesés: hó esik, a szárak tetején és a keresztlécen hósapka.
function iconSnow(ctx, t) {
  iconBackground(ctx);
  drawFlakes(ctx, ICON_FLAKES.filter((f) => f.r < 2.4), S, S, t); // a távoli pelyhek a H mögött
  glowingMark(ctx, breathe(t));
  for (const [key, seed] of [['red', 3], ['green', 5]]) {
    const [x0, x1, y] = stemTop(key);
    snowCap(ctx, x0, x1, y + 1, 15, seed);
  }
  const bar = POLYGONS.white;
  const [bx0, by] = at(bar[0]);
  const [bx1] = at(bar[1]);
  snowCap(ctx, bx0 + 6, bx1 - 6, by + 1, 9, 9);
  drawFlakes(ctx, ICON_FLAKES.filter((f) => f.r >= 2.4), S, S, t); // a közeliek előtte
}

// Mikulássapka: a talpa (a szőrme) középen cx, y magasságban, w széles; a csúcsa jobbra lelóg, a bojt himbálózik.
function santaHat(ctx, cx, y, w, t) {
  const swing = 0.06 * Math.sin(2 * Math.PI * t);
  ctx.save();
  ctx.translate(cx, y);
  ctx.rotate(-0.12);
  // A süveg.
  const tipX = w * 0.62 + Math.cos(swing) * 8;
  const tipY = -w * 0.62 + Math.sin(swing) * 20;
  ctx.beginPath();
  ctx.moveTo(-w * 0.46, -8);
  ctx.bezierCurveTo(-w * 0.36, -w * 0.62, w * 0.08, -w * 0.86, tipX, tipY);
  ctx.bezierCurveTo(w * 0.2, -w * 0.5, w * 0.42, -w * 0.3, w * 0.46, -8);
  ctx.closePath();
  const g = ctx.createLinearGradient(-w / 2, -w * 0.8, w / 2, 0);
  g.addColorStop(0, '#ff5566');
  g.addColorStop(1, '#b8182b');
  ctx.shadowColor = 'rgba(229,57,74,0.55)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  // Szőrme a talpán.
  ctx.beginPath();
  const h = w * 0.2;
  ctx.moveTo(-w / 2 + h / 2, -h / 2 - 6);
  ctx.arcTo(w / 2, -h / 2 - 6, w / 2, h / 2 - 6, h / 2);
  ctx.arcTo(w / 2, h / 2 - 6, -w / 2, h / 2 - 6, h / 2);
  ctx.arcTo(-w / 2, h / 2 - 6, -w / 2, -h / 2 - 6, h / 2);
  ctx.arcTo(-w / 2, -h / 2 - 6, w / 2, -h / 2 - 6, h / 2);
  ctx.closePath();
  const fur = ctx.createLinearGradient(0, -h - 6, 0, h);
  fur.addColorStop(0, '#ffffff');
  fur.addColorStop(1, '#d9e2ee');
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = fur;
  ctx.fill();
  // Bojt.
  ctx.beginPath();
  ctx.arc(tipX, tipY, w * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// 2 · Mikulássapka: a jobb (zöld) szár tetején sapka, közben hó esik.
function iconHat(ctx, t) {
  iconBackground(ctx);
  drawFlakes(ctx, ICON_FLAKES.filter((f) => f.r < 2.4), S, S, t);
  glowingMark(ctx, breathe(t));
  const [x0, x1, y] = stemTop('green');
  santaHat(ctx, (x0 + x1) / 2 - 2, y + 4, (x1 - x0) * 1.5, t);
  const [r0, r1, ry] = stemTop('red');
  snowCap(ctx, r0, r1, ry + 1, 13, 3);
  drawFlakes(ctx, ICON_FLAKES.filter((f) => f.r >= 2.4), S, S, t);
}

// 3 · Fényfüzér: a két szár teteje között belógó égősor, az égők felváltva, hullámban villognak.
function iconLights(ctx, t) {
  iconBackground(ctx);
  glowingMark(ctx, 0.75 + 0.1 * Math.cos(2 * Math.PI * t));
  const [, rx1, ry] = stemTop('red');
  const [gx0, gx1] = stemTop('green');
  const a = [60, ry - 18];
  const b = [S - 54, ry - 18];
  const sag = 92;
  const point = (u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + sag * 4 * u * (1 - u)];
  // A vezeték.
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const [x, y] = point(i / 40);
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.strokeStyle = '#1d2a22';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
  const colors = [COLORS.red, GOLD, COLORS.green, '#ffffff'];
  const bulbs = 11;
  for (let i = 0; i < bulbs; i++) {
    const u = (i + 0.5) / bulbs;
    const [x, y] = point(u);
    const color = colors[i % colors.length];
    // Hullámban fut végig a fény (2 kör a hurok alatt), mindig egész periódus.
    const on = 0.5 + 0.5 * Math.cos(2 * Math.PI * (2 * t - i / 4));
    const lit = 0.35 + 0.65 * on;
    ctx.save();
    ctx.translate(x, y);
    // Foglalat.
    ctx.fillStyle = '#2a332d';
    ctx.fillRect(-4, 0, 8, 6);
    // Az égő (lefelé lógó csepp).
    ctx.shadowColor = color;
    ctx.shadowBlur = 26 * lit;
    ctx.globalAlpha = 0.45 + 0.55 * lit;
    ctx.beginPath();
    ctx.ellipse(0, 15, 7.5, 11, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.6 * lit;
    ctx.beginPath();
    ctx.ellipse(-2.5, 11, 2.2, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }
  // A szárak tetején egy kis hó.
  snowCap(ctx, stemTop('red')[0], rx1, ry + 1, 11, 3);
  snowCap(ctx, gx0, gx1, ry + 1, 11, 5);
}

// Négyágú csillag (szikra) középen x, y; r a sugara.
function sparkle(ctx, x, y, r, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = r * 1.2;
  ctx.fillStyle = '#fff4d6';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (Math.PI / 4) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.18 : r;
    ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const SPARKLES = (() => {
  const random = seeded(77);
  const spots = [[118, 140], [402, 108], [430, 300], [96, 360], [250, 70], [300, 448], [160, 450], [455, 420],
    [70, 230], [370, 200], [205, 300], [330, 330]];
  return spots.map(([x, y]) => ({ x, y, r: 8 + random() * 14, phase: random() }));
})();

// 4 · Csillogás: arany szikrák csillannak fel a H körül, egymás után, közben finom hó szitál.
function iconSparkle(ctx, t) {
  iconBackground(ctx);
  drawFlakes(ctx, ICON_FLAKES.filter((f) => f.r < 2), S, S, t);
  glowingMark(ctx, breathe(t));
  for (const s of SPARKLES) {
    const v = Math.max(0, Math.sin(2 * Math.PI * (t + s.phase)));
    const a = v ** 3;
    if (a < 0.02) continue;
    sparkle(ctx, s.x, s.y, s.r * (0.6 + 0.4 * a), a);
  }
}

const ICONS = {
  'ikon-hoeses': iconSnow,
  'ikon-sapka': iconHat,
  'ikon-fenyfuzer': iconLights,
  'ikon-csillogas': iconSparkle,
};

// --- Banner --------------------------------------------------------------------------------------------------

const BW = 960;
const BH = 540;
const BANNER_FLAKES = makeFlakes(170, BW, BH, 5, { minR: 0.8, maxR: 5.5 });

function spaced(ctx, text, x, y, sp) {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + sp;
  }
}

// Hó a felirat betűinek tetején: a kirajzolt felirat minden oszlopában megkeressük a legfelső pontot, és ahol a
// betű teteje vízszintes (a szomszéd oszlopoké is ott van), oda hóréteg kerül.
function snowOnText(ctx, drawText, scale, seed) {
  const w = BW * scale;
  const h = BH * scale;
  const layer = createCanvas(w, h);
  const lctx = layer.getContext('2d');
  lctx.scale(scale, scale);
  drawText(lctx);
  const data = lctx.getImageData(0, 0, w, h).data;
  const top = new Array(w).fill(-1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (data[(y * w + x) * 4 + 3] > 140) {
        top[x] = y;
        break;
      }
    }
  }
  const random = seeded(seed);
  const flat = (x) => top[x] >= 0 && [-4, -2, 2, 4].every((d) => top[x + d] >= 0 && Math.abs(top[x + d] - top[x]) <= 2 * scale);
  // Összefüggő vízszintes szakaszok.
  const runs = [];
  let start = -1;
  for (let x = 4; x < w - 4; x++) {
    if (flat(x)) {
      if (start < 0) start = x;
    } else if (start >= 0) {
      if (x - start > 6 * scale) runs.push([start, x - 1]);
      start = -1;
    }
  }
  for (const [x0, x1] of runs) {
    const y = top[Math.round((x0 + x1) / 2)];
    snowCap(ctx, x0 / scale, x1 / scale, y / scale + 1, 7 + random() * 3, Math.floor(random() * 1e6));
  }
}

function drawBannerBase(ctx) {
  const center = BW * 0.7;
  const bg = ctx.createRadialGradient(center, BH / 2, 0, center, BH / 2, BW * 0.9);
  bg.addColorStop(0, '#121219');
  bg.addColorStop(1, '#040406');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, BW, BH);
  const bandW = 46;
  const step = 70;
  const x0 = BW * 0.6;
  ['red', 'white', 'green'].forEach((key, i) => {
    const x = x0 + i * step;
    ctx.save();
    ctx.shadowColor = COLORS[key];
    ctx.shadowBlur = 60;
    const fade = ctx.createLinearGradient(0, 0, 0, BH);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(0.25, COLORS[key]);
    fade.addColorStop(0.8, COLORS[key]);
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.beginPath();
    ctx.moveTo(x + SLANT * BH, 0);
    ctx.lineTo(x + bandW + SLANT * BH, 0);
    ctx.lineTo(x + bandW, BH);
    ctx.lineTo(x, BH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
  const vig = ctx.createRadialGradient(center, BH / 2, 80, center, BH / 2, BW * 0.7);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, BW, BH);
  // Alul, a sávok tövében halvány, hideg dér.
  const frost = ctx.createLinearGradient(0, BH - 120, 0, BH);
  frost.addColorStop(0, 'rgba(200,220,255,0)');
  frost.addColorStop(1, 'rgba(200,220,255,0.10)');
  ctx.fillStyle = frost;
  ctx.fillRect(0, BH - 120, BW, 120);
}

function drawBannerText(ctx) {
  const left = 64;
  ctx.font = '900 104px "Saira Condensed"';
  ctx.fillStyle = COLORS.text;
  ctx.fillText('CS2HUN', left, 300);
  const nameWidth = ctx.measureText('CS2HUN').width;
  ctx.fillStyle = COLORS.red;
  ctx.fillText('.HU', left + nameWidth, 300);
}

function drawBanner(ctx, t, scale, withText = true) {
  drawBannerBase(ctx);
  drawFlakes(ctx, BANNER_FLAKES.filter((f) => f.r < 2.6), BW, BH, t);
  if (withText) {
    drawBannerText(ctx);
    snowOnText(ctx, drawBannerText, scale, 31);
    ctx.font = '600 15px "Inter"';
    ctx.fillStyle = 'rgba(238,242,247,0.62)';
    spaced(ctx, 'BOLDOG KARÁCSONYT', 68, 336, 4);
    ctx.fillStyle = 'rgba(238,242,247,0.38)';
    ctx.font = '600 13px "Inter"';
    spaced(ctx, 'MAGYARORSZÁG CS2-KÖZÖSSÉGE', 68, 360, 3.4);
  }
  drawFlakes(ctx, BANNER_FLAKES.filter((f) => f.r >= 2.6), BW, BH, t);
}

// --- Kimenet -----------------------------------------------------------------------------------------------------

function frame(w, h, scale, paint, t) {
  const canvas = createCanvas(w * scale, h * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  paint(ctx, t, scale);
  return canvas;
}

function writeGif(file, w, h, paint, { dither = 'FloydSteinberg' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-winter-'));
  try {
    const frames = [];
    for (let i = 0; i < FRAMES; i++) {
      const f = path.join(tmp, `f${String(i).padStart(3, '0')}.png`);
      fs.writeFileSync(f, frame(w, h, 1, paint, i / FRAMES).toBuffer('image/png'));
      frames.push(f);
    }
    const palette = path.join(tmp, 'palette.png');
    execFileSync('convert', [...frames, '-append', '-colors', '256', '-unique-colors', palette]);
    execFileSync('convert', [
      '-delay', String(DELAY_CS), '-loop', '0', ...frames,
      '-dither', dither, '-remap', palette,
      '-fuzz', '1.5%', '-layers', 'OptimizeTransparency', file,
    ]);
    console.log(`Kész: ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

(function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  for (const [name, paint] of Object.entries(ICONS)) {
    if (only && !only.includes(name)) continue;
    writeGif(path.join(OUT_DIR, `${name}.gif`), S, S, paint);
  }
  if (!only || only.includes('banner')) {
    const png = path.join(OUT_DIR, 'banner-tel.png');
    fs.writeFileSync(png, frame(BW, BH, 2, (ctx, t, scale) => drawBanner(ctx, t, scale), 0.37).toBuffer('image/png'));
    console.log(`Kész: ${path.relative(process.cwd(), png)}`);
    // Az animált banner: a hó esik, minden más áll. Szórás (dither) nélkül, hogy a kockák közti különbség csak a hó
    // legyen (így kisebb a fájl).
    writeGif(path.join(OUT_DIR, 'banner-tel.gif'), BW, BH, (ctx, t) => drawBanner(ctx, t, 1), { dither: 'None' });
  }
})();
