// A régi, zászlós szerverikon animálva: `node scripts/render-flag-icon.js [kimeneti-mappa]`
// Kimenet (alapból assets/branding/zaszlos/), 512×512, 3 mp-es hurok:
//   ikon-lobogo.gif – a régi ikon (magyar zászló, rajta a fekete C✕S felirat a katonával) lobogó zászlón;
//   ikon-sotet.gif  – ugyanez a felirat fehéren, sötét alapon, a téli banner izzó, ferde trikolór sávjai előtt.
// Mindkettőn: a katona hármas sorozatot lő (torkolattűz, hátrarúgás, kirepülő hüvelyek), és esik a hó.
// 2026-12-21, a tulajdonos kérése: „ezt csináld meg animálva, és úgy, hogy passzoljon a mostani bannerhez is”.
//
// A felirat a régi ikon képéből jön (assets/branding/zaszlos/regi-ikon-512.png): a fehér sávon fekete, ezért a
// sötétségéből kiolvasható. A katona külön réteg (a felirat összefüggő részei közül az, amelyikben a feje van), hogy
// lövéskor csak ő rúgjon hátra. Az ikon a régi kép natív, 512-es felbontásában készül.
//
// Fejlesztői gépen futtatandó, nem a szerveren; a GIF-et az ImageMagick (`convert`) fűzi össze. Determinisztikus.
// A Discord a szerverlistán az első kockát mutatja: azon nincs se tűz, se hüvely, a felirat teljes.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, registerFonts } = require('./brand/brand');
const fx = require('./brand/icon-fx');

const SOURCE = path.join(ASSET_DIR, 'branding', 'zaszlos', 'regi-ikon-512.png');
const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding', 'zaszlos');
const { S, FRAMES, seeded } = fx;

// A régi kép mértékei: a piros sáv 0–150, a fehér 150–362, a zöld 362–512; a felirat a fehér sávban van.
const BANDS = [150, 362];
const HEAD = [265, 170];
const MUZZLE = [339, 187];
const EJECT = [300, 189];

// --- A felirat kiolvasása ------------------------------------------------------------------------------------------

// Két maszk (512×512, fekete, átlátszósággal): a katona és a betűk (C, S).
async function loadLogo() {
  const img = await loadImage(SOURCE);
  const c = createCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const src = ctx.getImageData(0, 0, S, S).data;
  const alpha = new Float32Array(S * S);
  for (let y = BANDS[0] + 2; y < BANDS[1] - 2; y++) {
    for (let x = 0; x < S; x++) {
      const k = (y * S + x) * 4;
      const lum = (src[k] + src[k + 1] + src[k + 2]) / 3;
      alpha[y * S + x] = Math.max(0, Math.min(1, (247 - lum) / 225));
    }
  }
  // A katona: a fejéből induló összefüggő rész (8 szomszéd, a félig fedett pixelekkel együtt).
  const owner = new Uint8Array(S * S);
  const stack = [HEAD[1] * S + HEAD[0]];
  owner[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop();
    const x = i % S;
    const y = (i - x) / S;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const j = (y + dy) * S + (x + dx);
        if (x + dx < 0 || x + dx >= S || y + dy < 0 || y + dy >= S || owner[j] || alpha[j] < 0.5) continue;
        owner[j] = 1;
        stack.push(j);
      }
    }
  }
  // A szélek félig fedett pixelei ahhoz tartoznak, amelyik részhez a legközelebb vannak (2 px-en belül).
  const near = (i) => {
    const x = i % S;
    const y = (i - x) / S;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const j = (y + dy) * S + (x + dx);
        if (j >= 0 && j < S * S && owner[j]) return true;
      }
    }
    return false;
  };
  const mask = (pick) => {
    const m = createCanvas(S, S);
    const mctx = m.getContext('2d');
    const out = mctx.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      if (!alpha[i] || !pick(i)) continue;
      out.data[i * 4 + 3] = Math.round(alpha[i] * 255);
    }
    mctx.putImageData(out, 0, 0);
    return m;
  };
  const soldier = mask((i) => owner[i] || (alpha[i] < 0.5 && near(i)));
  const letters = mask((i) => !(owner[i] || (alpha[i] < 0.5 && near(i))));
  return { soldier, letters };
}

// Egy maszk adott színnel (külön vásznon, hogy a source-in ne törölje a célt).
function tint(mask, color) {
  const c = createCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, S, S);
  return c;
}

// --- Közös: sorozat, hó -------------------------------------------------------------------------------------------

function flash(ctx, state, dx, dy, { glow = false } = {}) {
  if (!state) return;
  const random = seeded(7 + state.shot * 31);
  const mx = MUZZLE[0] + dx;
  const my = MUZZLE[1] + dy;
  const r = 26 * state.size;
  const star = (outer, inner, spikes, rot) => {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = rot + (Math.PI * i) / spikes;
      const len = i % 2 ? inner : outer * (0.7 + 0.3 * random());
      const stretch = 1 + 0.8 * Math.max(0, Math.cos(a));
      ctx.lineTo(mx + r * 0.2 + Math.cos(a) * len * stretch, my + Math.sin(a) * len);
    }
    ctx.closePath();
  };
  const rot = random() * Math.PI;
  ctx.save();
  if (glow) {
    ctx.shadowColor = COLORS.gold;
    ctx.shadowBlur = 24;
  }
  // A fehér sávon is látsszon: narancs szegély, arany test, világos mag.
  ctx.fillStyle = '#ff7a1a';
  star(r * 1.12, r * 0.4, 7, rot);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = COLORS.gold;
  star(r * 0.85, r * 0.3, 7, rot + 0.1);
  ctx.fill();
  ctx.fillStyle = '#fff6dc';
  star(r * 0.45, r * 0.17, 7, rot + 0.2);
  ctx.fill();
  ctx.restore();
}

// Kirepülő hüvelyek: a hüvelykivetőtől jobbra fel, aztán le, forogva.
function casings(ctx, t, dx, dy) {
  const frameNo = t * FRAMES;
  ctx.save();
  fx.SHOTS.forEach((shot, i) => {
    const age = frameNo - shot;
    if (age < 0) return;
    const x = EJECT[0] + dx + (1.6 + 0.3 * i) * age;
    const y = EJECT[1] + dy - 7 * age + 0.62 * age * age;
    if (y > S + 10) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(0.9 * age + i);
    ctx.fillStyle = '#7a5a12';
    ctx.fillRect(-6.5, -2.8, 13, 5.6);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-5.5, -1.8, 11, 3.6);
    ctx.restore();
  });
  ctx.restore();
}

// Hópelyhek, a hurok végén pontosan a kezdőhelyükön (lásd render-winter.js).
function makeFlakes(count, seed, minR, maxR) {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const r = minR + (maxR - minR) * random() ** 2;
    return { x: random() * S, y: random() * S, r, speed: r > (minR + maxR) / 2 ? 2 : 1, sway: 3 + random() * 8, phase: random(), alpha: 0.55 + 0.45 * random() };
  });
}

function drawFlakes(ctx, flakes, t, { outline = false } = {}) {
  const margin = 12;
  ctx.save();
  for (const f of flakes) {
    const span = S + 2 * margin;
    const y = ((f.y + t * f.speed * span) % span) - margin;
    const x = f.x + f.sway * Math.sin(2 * Math.PI * (t + f.phase));
    ctx.globalAlpha = f.alpha;
    ctx.beginPath();
    ctx.arc(x, y, f.r, 0, Math.PI * 2);
    // A zászló fehér sávján halvány kék peremmel, hogy ott is látsszon.
    if (outline) {
      ctx.fillStyle = 'rgba(120,150,190,0.55)';
      ctx.beginPath();
      ctx.arc(x, y + 0.6, f.r + 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, f.r, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  ctx.restore();
}

const FLAKES = makeFlakes(46, 21, 1.4, 4.6);
const BACK = FLAKES.filter((f) => f.r < 2.6);
const FRONT = FLAKES.filter((f) => f.r >= 2.6);

// --- A: lobogó zászló --------------------------------------------------------------------------------------------

// A zászló hulláma: oszloponként függőleges eltolás; a rúd felőli (bal) szélen kisebb, jobbra nagyobb. Egy hurok alatt
// pontosan egy hullámhossznyit halad, így a vége a kezdete.
const WAVE_AMP = 7;
const WAVE_LEN = 300;
const wave = (x, t) => (0.35 + 0.65 * (x / S)) * WAVE_AMP * Math.sin(2 * Math.PI * (x / WAVE_LEN - t));
const slope = (x, t) => Math.cos(2 * Math.PI * (x / WAVE_LEN - t));

function flagIcon(logo) {
  const PAD = 24;
  const soldierInk = tint(logo.soldier, '#0b0b0e');
  const lettersInk = tint(logo.letters, '#0b0b0e');
  const flat = createCanvas(S, S + 2 * PAD);
  const fctx = flat.getContext('2d');
  return (ctx, t) => {
    const { recoil, flash: shot } = fx.burst(t);
    const kick = recoil * 2.1;
    // A sík (hullám nélküli) zászló, a felirattal; fent és lent túlnyúlik, hogy a hullám ne hagyjon rést.
    fctx.clearRect(0, 0, S, S + 2 * PAD);
    fctx.fillStyle = COLORS.red;
    fctx.fillRect(0, 0, S, PAD + BANDS[0]);
    fctx.fillStyle = COLORS.white;
    fctx.fillRect(0, PAD + BANDS[0], S, BANDS[1] - BANDS[0]);
    fctx.fillStyle = COLORS.green;
    fctx.fillRect(0, PAD + BANDS[1], S, S - BANDS[1] + PAD);
    fctx.drawImage(lettersInk, 0, PAD);
    fctx.drawImage(soldierInk, kick, PAD);
    drawFlakes(fctx, BACK.map((f) => ({ ...f, y: f.y + PAD })), t, { outline: true });
    // Oszloponként eltolva és árnyalva.
    for (let x = 0; x < S; x++) {
      ctx.drawImage(flat, x, 0, 1, S + 2 * PAD, x, wave(x, t) - PAD, 1, S + 2 * PAD);
    }
    ctx.save();
    for (let x = 0; x < S; x++) {
      const s = -slope(x, t) * (0.35 + 0.65 * (x / S));
      ctx.fillStyle = s > 0 ? `rgba(255,255,255,${(0.10 * s).toFixed(3)})` : `rgba(0,0,0,${(-0.16 * s).toFixed(3)})`;
      ctx.fillRect(x, 0, 1, S);
    }
    ctx.restore();
    flash(ctx, shot, kick, wave(MUZZLE[0], t));
    casings(ctx, t, kick, wave(EJECT[0], t));
    drawFlakes(ctx, FRONT, t, { outline: true });
  };
}

// --- B: sötét, a banner sávjaival ---------------------------------------------------------------------------------

function darkIcon(logo) {
  const soldierInk = tint(logo.soldier, COLORS.white);
  const lettersInk = tint(logo.letters, COLORS.white);
  // Sötét körvonal a fehér felirat köré, hogy a fehér sáv előtt is kiváljon.
  const outline = (ink) => {
    const c = createCanvas(S, S);
    const cctx = c.getContext('2d');
    for (let a = 0; a < 16; a++) {
      cctx.drawImage(ink, Math.cos((a * Math.PI) / 8) * 4, Math.sin((a * Math.PI) / 8) * 4);
    }
    cctx.globalCompositeOperation = 'source-in';
    cctx.fillStyle = '#07070a';
    cctx.fillRect(0, 0, S, S);
    return c;
  };
  const soldierEdge = outline(soldierInk);
  const lettersEdge = outline(lettersInk);
  return (ctx, t) => {
    fx.background(ctx);
    // A banner három ferde, izzó sávja (ugyanaz a dőlés, fent és lent elhalványulva).
    const bandW = 44;
    const step = 66;
    const x0 = S / 2 - step - bandW / 2 - (SLANT * S) / 2;
    ['red', 'white', 'green'].forEach((key, i) => {
      const x = x0 + i * step;
      ctx.save();
      ctx.shadowColor = COLORS[key];
      ctx.shadowBlur = 48;
      const fade = ctx.createLinearGradient(0, 0, 0, S);
      fade.addColorStop(0, 'rgba(0,0,0,0)');
      fade.addColorStop(0.22, COLORS[key]);
      fade.addColorStop(0.78, COLORS[key]);
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.beginPath();
      ctx.moveTo(x + SLANT * S, 0);
      ctx.lineTo(x + bandW + SLANT * S, 0);
      ctx.lineTo(x + bandW, S);
      ctx.lineTo(x, S);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
    const vig = ctx.createRadialGradient(S / 2, S / 2, 120, S / 2, S / 2, S * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, S, S);
    drawFlakes(ctx, BACK, t);
    const { recoil, flash: shot } = fx.burst(t);
    const kick = recoil * 2.1;
    ctx.drawImage(lettersEdge, 0, 0);
    ctx.drawImage(soldierEdge, kick, 0);
    // Fénycsík a feliraton (a penge dőlésével), a sorozat után.
    const sweep = fx.ramp(t, 0.62, 0.92);
    const layer = createCanvas(S, S);
    const lctx = layer.getContext('2d');
    lctx.drawImage(lettersInk, 0, 0);
    lctx.drawImage(soldierInk, kick, 0);
    if (sweep > 0 && sweep < 1) {
      lctx.globalCompositeOperation = 'source-atop';
      const x = -60 + sweep * (S + 120);
      lctx.save();
      lctx.transform(1, 0, -SLANT, 1, SLANT * S * 0.5, 0);
      const g = lctx.createLinearGradient(x - 40, 0, x + 40, 0);
      g.addColorStop(0, 'rgba(160,190,230,0)');
      g.addColorStop(0.5, 'rgba(160,190,230,0.85)');
      g.addColorStop(1, 'rgba(160,190,230,0)');
      lctx.fillStyle = g;
      lctx.fillRect(x - 40, 0, 80, S);
      lctx.restore();
    }
    ctx.drawImage(layer, 0, 0);
    flash(ctx, shot, kick, 0, { glow: true });
    casings(ctx, t, kick, 0);
    drawFlakes(ctx, FRONT, t);
  };
}

// --- Kimenet -----------------------------------------------------------------------------------------------------

(async function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const logo = await loadLogo();
  const icons = { 'ikon-lobogo': flagIcon(logo), 'ikon-sotet': darkIcon(logo) };
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  for (const [name, paint] of Object.entries(icons)) {
    if (only && !only.includes(name)) continue;
    // Riemersma-szórás: az átmenetek (a hullám árnyéka, a sávok izzása) sávosodás nélkül, de a Floyd–Steinbergnél jóval
    // kisebb fájllal (az kockáról kockára máshogy szór, így a változatlan részek sem maradnak egyformák).
    fx.writeGif(path.join(OUT_DIR, `${name}.gif`), S, S, paint, { dither: 'Riemersma' });
    const png = path.join(OUT_DIR, `${name}.png`);
    fs.writeFileSync(png, fx.frame(S, S, 1, paint, 0).toBuffer('image/png'));
    console.log(`Kész: ${path.relative(process.cwd(), png)}`);
  }
})();
