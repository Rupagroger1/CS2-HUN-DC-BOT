// A szerver logójának (ikonjának) előállítása: `node scripts/render-logo.js [embléma|zaszlo] [kimenet.png]`
// Alapértelmezett változat az „embléma”, kimenete assets/branding/cs2hun-logo-1024.png (a zászlósé
// assets/branding/cs2hun-logo-zaszlo-1024.png).
//
// Fejlesztői gépen futtatandó, nem a szerveren. A régi logó (assets/branding/cs2hun-icon-512.png) katonájának
// sziluettjét veszi át: kivágja, simítva felnagyítja, és a panelbannerek „Éjszakai bevetés” stílusában (sötét
// háttér, narancs ellenfény, krómhatású, balra dőlt Saira Condensed felirat, a HUN a zászló színeiben) rakja össze.
//
// A Discord a szerverikont körbe vágja, ezért minden fontos elem a 512 sugarú körön belül marad.
// Minden 512×512-es logikai koordinátában készül, SCALE-szeres felbontásban (1024×1024).
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OLD_LOGO = path.join(ASSET_DIR, 'branding', 'cs2hun-icon-512.png');
const FONT = 'Saira Condensed';
const S = 512;
const SCALE = 2;
const PX = S * SCALE;

const RED = '#e8394a';
const WHITE = '#f4f6fa';
const GREEN = '#2fbf5f';

const VARIANTS = {
  embléma: { output: 'cs2hun-logo-1024.png' },
  zaszlo: { output: 'cs2hun-logo-zaszlo-1024.png' },
};
VARIANTS.emblema = VARIANTS['embléma'];
const variantName = process.argv[2] || 'embléma';
const VARIANT = VARIANTS[variantName];
if (!VARIANT) {
  console.error('Használat: node scripts/render-logo.js [embléma|zaszlo] [kimenet.png]');
  process.exit(1);
}
const OUTPUT = process.argv[3] || path.join(ASSET_DIR, 'branding', VARIANT.output);

// A régi logó katonája: a fejéből induló elárasztással kivágott sötét folt (a C és az S betűt nem éri),
// élsimítással együtt. Visszaad egy átlátszó hátterű, csak alfát hordozó, felnagyított maszkot.
async function soldierMask(targetHeight) {
  const img = await loadImage(OLD_LOGO);
  const src = createCanvas(512, 512);
  const sx = src.getContext('2d');
  sx.drawImage(img, 0, 0);
  const d = sx.getImageData(0, 0, 512, 512).data;
  const lum = (i, j) => {
    const k = (j * 512 + i) * 4;
    return (d[k] + d[k + 1] + d[k + 2]) / 3;
  };
  const seen = new Uint8Array(512 * 512);
  const stack = [[265, 170]];
  let x0 = 512, x1 = 0, y0 = 512, y1 = 0;
  while (stack.length) {
    const [i, j] = stack.pop();
    if (i < 0 || j < 0 || i >= 512 || j >= 512) continue;
    const k = j * 512 + i;
    if (seen[k] || lum(i, j) > 160) continue;
    seen[k] = 1;
    x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j);
    stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  // Az élsimított szegély: a folt 2 képpontos környezete.
  const near = (i, j) => {
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const a = i + di, b = j + dj;
      if (a >= 0 && b >= 0 && a < 512 && b < 512 && seen[b * 512 + a]) return true;
    }
    return false;
  };
  const pad = 3;
  const w = x1 - x0 + 1 + pad * 2;
  const h = y1 - y0 + 1 + pad * 2;
  const m = createCanvas(w, h);
  const mx = m.getContext('2d');
  const md = mx.createImageData(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = i + x0 - pad, b = j + y0 - pad;
    if (a < 0 || b < 0 || a >= 512 || b >= 512 || !near(a, b)) continue;
    const k = (j * w + i) * 4;
    md.data[k + 3] = Math.max(0, Math.min(255, Math.round((255 - lum(a, b)) * 1.05)));
  }
  mx.putImageData(md, 0, 0);
  // Felnagyítás lépésenként (kétszeresével), simítással, majd az alfa élesítése: így a lépcsős él lekerekedik.
  let cur = m;
  const factor = (targetHeight * SCALE) / h;
  let f = 1;
  while (f * 2 < factor) {
    f *= 2;
    const n = createCanvas(Math.round(w * f), Math.round(h * f));
    const nx = n.getContext('2d');
    nx.imageSmoothingEnabled = true;
    nx.imageSmoothingQuality = 'high';
    nx.drawImage(cur, 0, 0, n.width, n.height);
    cur = n;
  }
  const out = createCanvas(Math.round(w * factor), Math.round(h * factor));
  const ox = out.getContext('2d');
  ox.imageSmoothingEnabled = true;
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(cur, 0, 0, out.width, out.height);
  const od = ox.getImageData(0, 0, out.width, out.height);
  for (let k = 3; k < od.data.length; k += 4) {
    const t = Math.max(0, Math.min(1, (od.data[k] / 255 - 0.38) / 0.24));
    od.data[k] = Math.round(255 * t * t * (3 - 2 * t));
  }
  ox.putImageData(od, 0, 0);
  // Logikai méret: a magasság targetHeight, a pad nélküli doboz arányában.
  return { canvas: out, w: out.width / SCALE, h: out.height / SCALE, pad: pad * factor / SCALE };
}

// A maszk kiszínezve (a maszk alakjában bármilyen kitöltés).
function tinted(mask, fill) {
  const c = createCanvas(mask.canvas.width, mask.canvas.height);
  const x = c.getContext('2d');
  x.drawImage(mask.canvas, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = fill;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

// Balra dőlt (italic) szöveg, a megadott középponttal és alapvonallal.
function slantText(ctx, text, cx, baseline, size, fillFn, opts = {}) {
  const skew = opts.skew ?? -0.2;
  ctx.save();
  ctx.font = `${size}px "${FONT}"`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  if (opts.letterSpacing) ctx.letterSpacing = `${opts.letterSpacing}px`;
  ctx.translate(cx, baseline);
  ctx.transform(1, 0, skew, 1, 0, 0);
  fillFn(ctx, size);
  ctx.restore();
}

function chrome(ctx, size) {
  const g = ctx.createLinearGradient(0, -size * 0.72, 0, 0);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.48, '#eef1f6');
  g.addColorStop(0.52, '#c3c9d4');
  g.addColorStop(1, '#e3e7ee');
  return g;
}

// A HUN három betűje a zászló színeiben, egymás mellett, középre igazítva.
function tricolorWord(ctx, cx, baseline, size, spacing) {
  const letters = [['H', RED], ['U', WHITE], ['N', GREEN]];
  ctx.save();
  ctx.font = `${size}px "${FONT}"`;
  const widths = letters.map(([l]) => ctx.measureText(l).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (letters.length - 1);
  let x = cx - total / 2;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  letters.forEach(([l, col], i) => {
    ctx.save();
    ctx.translate(x, baseline);
    ctx.transform(1, 0, -0.2, 1, 0, 0);
    ctx.shadowColor = col;
    ctx.shadowBlur = 14 * SCALE;
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.55;
    ctx.fillText(l, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.fillText(l, 0, 0);
    ctx.restore();
    x += widths[i] + spacing;
  });
  ctx.restore();
}

function diagonalStripes(ctx, color, alpha, from, to, step, width) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  for (let x = from; x < to; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, S + 20);
    ctx.lineTo(x + 300, -20);
    ctx.stroke();
  }
  ctx.restore();
}

function grain(ctx, amount) {
  // Determinisztikus szemcse (rögzített mag), hogy a kép minden futtatáskor ugyanaz legyen.
  let seed = 1337;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const img = ctx.getImageData(0, 0, PX, PX);
  for (let k = 0; k < img.data.length; k += 4) {
    const n = (rnd() - 0.5) * amount;
    img.data[k] += n; img.data[k + 1] += n; img.data[k + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

async function renderEmblem(ctx) {
  // Háttér: sötét, középen kissé világosabb.
  const bg = ctx.createRadialGradient(256, 200, 20, 256, 256, 380);
  bg.addColorStop(0, '#1d222c');
  bg.addColorStop(1, '#06070a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);
  // A bannerek izzó ferde csíkjai, a katona mögött.
  diagonalStripes(ctx, '#ff8a1f', 0.10, -120, 520, 9, 1.4);
  // Narancs ellenfény a katona mögött.
  const glow = ctx.createRadialGradient(262, 178, 10, 262, 190, 210);
  glow.addColorStop(0, 'rgba(255,150,40,0.85)');
  glow.addColorStop(0.35, 'rgba(255,110,20,0.38)');
  glow.addColorStop(1, 'rgba(255,90,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, S, S);
  grain(ctx, 7);

  // Katona: narancs peremfény + fekete test.
  const mask = await soldierMask(252);
  const sx = 256 - mask.w / 2 + 8;
  const sy = 28;
  const rim = tinted(mask, '#ffb15a');
  ctx.save();
  ctx.shadowColor = 'rgba(255,140,30,0.95)';
  ctx.shadowBlur = 18 * SCALE;
  ctx.drawImage(rim, sx, sy, mask.w, mask.h);
  ctx.restore();
  ctx.drawImage(rim, sx - 1.6, sy - 1.2, mask.w, mask.h);
  ctx.drawImage(tinted(mask, '#07080b'), sx, sy, mask.w, mask.h);

  // Felirat alatti sötétítés, hogy a CS2 elváljon a lábaktól.
  const fade = ctx.createLinearGradient(0, 270, 0, 420);
  fade.addColorStop(0, 'rgba(6,7,10,0)');
  fade.addColorStop(1, 'rgba(6,7,10,0.92)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 270, S, S - 270);

  // CS2 – krómhatású, ragyogással és árnyékkal.
  slantText(ctx, 'CS2', 252, 394, 160, (c, size) => {
    c.shadowColor = 'rgba(0,0,0,0.85)';
    c.shadowBlur = 16 * SCALE;
    c.shadowOffsetY = 4 * SCALE;
    c.fillStyle = '#0a0b0e';
    c.fillText('CS2', 0, 0);
    c.shadowOffsetY = 0;
    c.shadowColor = 'rgba(255,255,255,0.45)';
    c.shadowBlur = 12 * SCALE;
    c.fillStyle = chrome(c, size);
    c.fillText('CS2', 0, 0);
  });
  tricolorWord(ctx, 256, 474, 84, 8);
}

async function renderFlag(ctx) {
  // Ferde, mély tónusú zászlósávok, sötét vignettával.
  ctx.fillStyle = '#07080b';
  ctx.fillRect(0, 0, S, S);
  const bands = [['#c8243a', 0], ['#eceff4', 1], ['#23894a', 2]];
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-0.32);
  for (const [col, i] of bands) {
    ctx.fillStyle = col;
    ctx.fillRect(-420, -150 + i * 100, 840, 100);
  }
  ctx.restore();
  const vig = ctx.createRadialGradient(256, 256, 120, 256, 256, 380);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, S, S);
  grain(ctx, 6);

  const mask = await soldierMask(222);
  const sx = 256 - mask.w / 2 + 8;
  const sy = 48;
  const white = tinted(mask, '#ffffff');
  // Fehér körvonal: a maszk eltolt példányai.
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
    ctx.drawImage(white, sx + Math.cos(a) * 5, sy + Math.sin(a) * 5, mask.w, mask.h);
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 10 * SCALE;
  ctx.drawImage(tinted(mask, '#07080b'), sx, sy, mask.w, mask.h);
  ctx.restore();

  slantText(ctx, 'CS2 HUN', 256, 422, 104, (c) => {
    c.lineJoin = 'round';
    c.lineWidth = 12;
    c.strokeStyle = '#ffffff';
    c.strokeText('CS2 HUN', 0, 0);
    c.shadowColor = 'rgba(0,0,0,0.5)';
    c.shadowBlur = 8 * SCALE;
    c.fillStyle = '#07080b';
    c.fillText('CS2 HUN', 0, 0);
  });
}

(async () => {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), FONT);
  const canvas = createCanvas(PX, PX);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  if (VARIANT === VARIANTS.zaszlo) await renderFlag(ctx);
  else await renderEmblem(ctx);
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, canvas.toBuffer('image/png'));
  console.log(`Kész: ${path.relative(process.cwd(), OUTPUT)}`);
})();
