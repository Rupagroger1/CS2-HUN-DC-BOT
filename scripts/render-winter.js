// A téli (karácsonyi) kiadás képei: `node scripts/render-winter.js [kimeneti-mappa]`
// Kimenet (alapból assets/branding/winter/):
//   ikon-hoeses.gif, ikon-csillagszoro.gif, ikon-sorozat.gif – az animált szerverikon (scripts/render-logo.js) három
//   karácsonyi változata: a térdelő lövész Mikulás-sapkában, hóesésben, a lábánál hókupac (512×512, 3 mp-es hurok);
//     hóesés:        csak a hó esik és a sapka bojtja leng;
//     csillagszóró:  a puskacsövön csillagszóró sziporkázik;
//     sorozat:       a logó hármas sorozata (torkolattűz, hüvelyek, fénycsík), karácsonyi kiadásban;
//   banner-tel.png – a szerverbanner (scripts/render-brand.js, server-banner) téli változata hóeséssel és hósapkás
//   felirattal (1920×1080); banner-tel.gif – ugyanez animálva, eső hóval (960×540, 3. szintű boost kell).
// 2026-12-21, a tulajdonos kérése: „mivel tél van meg karácsony, legyen kissé téli meg karácsonyos a banner meg az
// animált ikon is, az animált ikonból készíts több változatot is”.
//
// Fejlesztői gépen futtatandó, nem a szerveren; a GIF-eket az ImageMagick (`convert`) fűzi össze. Determinisztikus.
// A Discord a szerverlistán az első kockát mutatja: azon a teljes alak látszik, sapkával.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, registerFonts } = require('./brand/brand');
const fx = require('./brand/icon-fx');
const { POINTS } = require('./brand/soldier');

const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding', 'winter');
const { S, FRAMES, seeded } = fx;
const SNOW = '#f4f7fb';
const SNOW_SHADE = '#c9d6e8';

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
    ctx.globalAlpha = f.alpha;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Hósapka egy vízszintes felület tetején, x0-tól x1-ig, y magasságban: hullámos teteje, kicsit túllóg a széleken.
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
    const edge = Math.sin((Math.PI * i) / steps);
    ctx.lineTo(x, y - height * (0.35 + 0.65 * edge) - random() * height * 0.25 * edge);
  }
  ctx.lineTo(b, y + height * 0.35);
  ctx.quadraticCurveTo((a + b) / 2, y + height * 0.7, a, y + height * 0.35);
  ctx.closePath();
  ctx.fillStyle = SNOW;
  ctx.fill();
  ctx.restore();
}

// --- A karácsonyi logó ---------------------------------------------------------------------------------------------

// A sapka a logó 200-as négyzetében: a sisakot borító rész és a hátrafelé lelógó csúcs (ezek a sziluetthez tartoznak,
// így a trikolór piros sávjába esnek), valamint a fehér szőrmeszegély és a bojt (ezek a kitöltés fölé kerülnek).
const HAT_PIVOT = [86, 14];
const swayAngle = (t) => 0.12 * Math.sin(2 * Math.PI * t);
// A csúcs vége (a bojt helye), az elforgatás előtt.
const TIP = [57, 37];

function hatShape(t) {
  return (ctx) => {
    ctx.beginPath();
    ctx.moveTo(73, 37);
    ctx.bezierCurveTo(71, 21, 81, 9, 96, 8);
    ctx.bezierCurveTo(109, 7, 118, 16, 118, 30);
    ctx.lineTo(119, 37);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.translate(...HAT_PIVOT);
    ctx.rotate(swayAngle(t));
    ctx.translate(-HAT_PIVOT[0], -HAT_PIVOT[1]);
    ctx.beginPath();
    ctx.moveTo(92, 10);
    ctx.bezierCurveTo(76, 7, 62, 16, 55, 33);
    ctx.lineTo(61, 37);
    ctx.bezierCurveTo(66, 28, 74, 22, 88, 21);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
}

// A logó négyzetébe rajzol (eltolással a hátrarúgáshoz).
function inMark(ctx, dx, draw) {
  ctx.save();
  ctx.translate(fx.OFFSET, fx.OFFSET);
  ctx.scale(fx.K, fx.K);
  ctx.translate(dx, 0);
  draw(ctx);
  ctx.restore();
}

function hatTrim(ctx, t, dx) {
  inMark(ctx, dx, (c) => {
    // Szőrmeszegély a sisak pereme fölött.
    c.beginPath();
    c.moveTo(71, 30);
    c.lineTo(120, 28);
    c.quadraticCurveTo(124, 33, 120, 38);
    c.lineTo(72, 41);
    c.quadraticCurveTo(67, 36, 71, 30);
    c.closePath();
    c.fillStyle = SNOW;
    c.fill();
    c.beginPath();
    c.moveTo(72, 41);
    c.lineTo(120, 38);
    c.lineTo(120, 36.4);
    c.lineTo(72, 39.4);
    c.closePath();
    c.fillStyle = SNOW_SHADE;
    c.fill();
    // Bojt a csúcs végén (a csúccsal együtt leng).
    c.save();
    c.translate(...HAT_PIVOT);
    c.rotate(swayAngle(t));
    c.translate(-HAT_PIVOT[0], -HAT_PIVOT[1]);
    c.beginPath();
    c.arc(TIP[0], TIP[1], 6.5, 0, Math.PI * 2);
    c.fillStyle = SNOW;
    c.fill();
    c.restore();
  });
}

// Hókupac a talajon: a térd és a lábfejek kicsit belesüppednek (a hátrarúgás nem mozdítja).
function drift(ctx) {
  inMark(ctx, 0, (c) => {
    c.beginPath();
    c.moveTo(4, 204);
    c.bezierCurveTo(12, 190, 30, 180, 52, 180);
    c.bezierCurveTo(72, 180, 82, 177, 100, 178);
    c.bezierCurveTo(118, 179, 128, 182, 146, 179);
    c.bezierCurveTo(168, 177, 188, 188, 196, 204);
    c.closePath();
    c.fillStyle = SNOW;
    c.fill();
    c.beginPath();
    c.moveTo(4, 204);
    c.bezierCurveTo(8, 197, 14, 193, 22, 192);
    c.bezierCurveTo(70, 188, 140, 190, 180, 193);
    c.bezierCurveTo(188, 195, 193, 199, 196, 204);
    c.closePath();
    c.fillStyle = SNOW_SHADE;
    c.fill();
  });
}

// Csillagszóró a csövön: szikrák minden irányba, kockánként újrasorsolva (a sziporkázás amúgy is vibrál).
function sparkler(ctx, t) {
  const random = seeded(1000 + Math.round(t * FRAMES));
  inMark(ctx, 0, (c) => {
    const [x0, y0] = POINTS.muzzle;
    const cx = x0 + 3;
    c.lineCap = 'round';
    for (let i = 0; i < 34; i++) {
      const a = random() * Math.PI * 2;
      const r0 = 2 + random() * 16;
      const len = 2 + random() * 5;
      c.strokeStyle = random() < 0.6 ? COLORS.gold : '#ffffff';
      c.lineWidth = 0.9;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, y0 + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * (r0 + len), y0 + Math.sin(a) * (r0 + len));
      c.stroke();
    }
    c.fillStyle = COLORS.gold;
    c.beginPath();
    c.arc(cx, y0, 4.2, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#fff8e6';
    c.beginPath();
    c.arc(cx, y0, 2.4, 0, Math.PI * 2);
    c.fill();
  });
}

const ICON_FLAKES = makeFlakes(54, S, S, 21, { minR: 1.4, maxR: 4.6 });
const BACK = ICON_FLAKES.filter((f) => f.r < 2.6);
const FRONT = ICON_FLAKES.filter((f) => f.r >= 2.6);

function xmasIcon({ shots = false, spark = false } = {}) {
  return (ctx, t, scale) => {
    fx.background(ctx);
    drawFlakes(ctx, BACK, S, S, t);
    const { recoil, flash } = shots ? fx.burst(t) : { recoil: 0, flash: null };
    fx.soldier(ctx, scale, { dx: recoil, extra: hatShape(t), paint: shots ? fx.sweepPaint(t) : null });
    hatTrim(ctx, t, recoil);
    drift(ctx);
    if (shots) {
      fx.drawFlash(ctx, flash, recoil);
      fx.drawCasings(ctx, t, recoil);
    }
    if (spark) sparkler(ctx, t);
    drawFlakes(ctx, FRONT, S, S, t);
  };
}

const ICONS = {
  'ikon-hoeses': xmasIcon(),
  'ikon-csillagszoro': xmasIcon({ spark: true }),
  'ikon-sorozat': xmasIcon({ shots: true }),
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

(function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  for (const [name, paint] of Object.entries(ICONS)) {
    if (only && !only.includes(name)) continue;
    fx.writeGif(path.join(OUT_DIR, `${name}.gif`), S, S, paint);
  }
  if (!only || only.includes('banner')) {
    const png = path.join(OUT_DIR, 'banner-tel.png');
    fs.writeFileSync(png, fx.frame(BW, BH, 2, (ctx, t, scale) => drawBanner(ctx, t, scale), 0.37).toBuffer('image/png'));
    console.log(`Kész: ${path.relative(process.cwd(), png)}`);
    // Az animált banner: a hó esik, minden más áll. Szórás (dither) nélkül, hogy a kockák közti különbség csak a hó
    // legyen (így kisebb a fájl).
    fx.writeGif(path.join(OUT_DIR, 'banner-tel.gif'), BW, BH, (ctx, t) => drawBanner(ctx, t, 1), { dither: 'None' });
  }
})();
