// A 2026. decemberi arculat képei egy helyről (a logó: scripts/brand/crosshair.js, a paletta: scripts/brand/brand.js):
//   node scripts/render-brand.js [cél …]
// Cél nélkül mindet elkészíti. A célok:
//   panels         – a panelek fejlécei (3072×1200) a src/assets/panels/ mappába: ticket-banner.png,
//                    rangvalaszto-banner.png, szabalyzat-banner.png (ezeket küldi a bot a ticket-, a rangválasztó- és
//                    a szabályzatpanel tetején; a src/ alatt vannak, mert a telepítés csak azt viszi fel)
//   server-banner  – a Discord-szerver bannere (1920×1080, 16:9): assets/branding/server-banner.png
//   avatar         – a bot profilképe (1024×1024): assets/branding/bot-avatar.png
//   web            – a weboldal ikonjai: website/public/img/favicon-64.png, logo-96.png és apple-touch-icon.png
// A szerverikont, a bannereket és a logófájlokat (a célkereszt, 2026-12-21) a scripts/render-crosshair.js rajzolja.
//
// Fejlesztői gépen futtatandó, nem a szerveren. A kimenet determinisztikus.
//
// A panelbanner sablonja mindhárom panelen ugyanaz, csak a cím és az alcím változik: sötét alap halvány ráccsal,
// három ferde sáv a zászló színeiben (a weboldal pengéjének −12°-os dőlésével), jobbra a ferdén levágott panelen a logó (a célkereszt),
// balra a „CS2 HUN” felső sor, a cím (Saira Condensed) és az alcím, lent a cím és a meghívó. Hivatalos CS2-kép
// (ügynök, logó) nincs rajta.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, roundRect, registerFonts } = require('./brand/brand');
const { drawCrosshair, CROSS_REACH } = require('./brand/crosshair');

const WEB_IMG = path.join(__dirname, '..', 'website', 'public', 'img');
// A bot által küldött képek a src/ alá kerülnek: a telepítés csak a src/ mappát viszi fel a szerverre.
const PANEL_DIR = path.join(__dirname, '..', 'src', 'assets', 'panels');

const PANELS = {
  ticket: { title: 'TICKETNYITÁS', words: ['KÉRDÉS', 'JELENTÉS', 'PARTNERSÉG'], output: 'ticket-banner.png' },
  rangvalaszto: { title: 'RANGVÁLASZTÓ', words: ['JÁTÉKMÓDOK', 'RANGOK', 'ÉRTESÍTÉSEK'], output: 'rangvalaszto-banner.png' },
  szabalyzat: { title: 'SZABÁLYZAT', words: ['ÁLTALÁNOS', 'HANGSZOBÁK', 'FELTÉTELEK'], output: 'szabalyzat-banner.png' },
};

// A logó (a trikolór célkereszt, 2026-12-21 óta; addig a térdelő lövész volt) a (cx, cy) középpel, a szárak vége a
// középtől reach pixelre. opts: a drawCrosshair beállításai (colors, outline).
function markAt(ctx, cx, cy, reach, opts = {}) {
  drawCrosshair(ctx, cx, cy, (512 * reach) / CROSS_REACH, opts);
}

const saira = (size) => `900 ${size}px "Saira Condensed"`;
const inter = (weight, size) => `${weight} ${size}px "Inter"`;

function grid(ctx, w, h, step, alpha = 0.035) {
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step; x < w; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = step; y < h; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();
}

// Egy ferde (a penge dőlésével jobbra dőlő) sáv: az alja x-től indul, w széles, a teteje SLANT·h-val jobbra.
function slantBand(ctx, x, w, h, color, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x + SLANT * h, 0);
  ctx.lineTo(x + SLANT * h + w, 0);
  ctx.lineTo(x + w, h);
  ctx.lineTo(x, h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

// A három sáv és mögöttük a ferdén levágott panel (a kép jobb széléig).
function bands(ctx, x, h, bandW, step) {
  ['red', 'white', 'green'].forEach((key, i) => slantBand(ctx, x + i * step, bandW, h, COLORS[key], 0.95));
  const px = x + 3 * step;
  ctx.beginPath();
  ctx.moveTo(px + SLANT * h, 0);
  ctx.lineTo(99999, 0);
  ctx.lineTo(99999, h);
  ctx.lineTo(px, h);
  ctx.closePath();
  const g = ctx.createLinearGradient(px, 0, px + 600, 0);
  g.addColorStop(0, '#15151b');
  g.addColorStop(1, '#101014');
  ctx.fillStyle = g;
  ctx.fill();
}

function vignette(ctx, w, h) {
  const g = ctx.createRadialGradient(w * 0.35, h / 2, 0, w * 0.35, h / 2, w * 0.75);
  g.addColorStop(0, 'rgba(255,255,255,0.03)');
  g.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function fitFont(ctx, text, size, maxWidth) {
  let s = size;
  ctx.font = saira(s);
  while (ctx.measureText(text).width > maxWidth && s > 40) {
    s -= 2;
    ctx.font = saira(s);
  }
  return s;
}

// Betűköz kézzel (a @napi-rs/canvas letterSpacing-je nem minden változatban van meg).
function spaced(ctx, text, x, y, spacing) {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacing;
  }
  return cx - spacing;
}

function renderPanel(preset) {
  const W = 1536;
  const H = 600;
  const SCALE = 2;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  grid(ctx, W, H, 48);
  vignette(ctx, W, H);
  bands(ctx, 900, H, 46, 64);
  // A célkereszt mögött halvány fénymag, hogy a sötét panelen kiváljon.
  const glow = ctx.createRadialGradient(1345, H / 2, 0, 1345, H / 2, 260);
  glow.addColorStop(0, 'rgba(220,228,245,0.10)');
  glow.addColorStop(1, 'rgba(220,228,245,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(1085, 0, W - 1085, H);
  markAt(ctx, 1345, H / 2, 148);

  const left = 96;
  ctx.textBaseline = 'alphabetic';
  // Felső sor: rövid trikolór csík és „CS2 HUN”.
  ['red', 'white', 'green'].forEach((key, i) => {
    const x0 = left + i * 34;
    ctx.beginPath();
    ctx.moveTo(x0 + SLANT * 7, 190);
    ctx.lineTo(x0 + 28 + SLANT * 7, 190);
    ctx.lineTo(x0 + 28, 197);
    ctx.lineTo(x0, 197);
    ctx.closePath();
    ctx.fillStyle = COLORS[key];
    ctx.fill();
  });
  ctx.fillStyle = COLORS.muted;
  ctx.font = inter(700, 21);
  spaced(ctx, 'CS2 HUN', left + 118, 198, 5);

  const size = fitFont(ctx, preset.title, 150, 760);
  ctx.fillStyle = COLORS.text;
  ctx.font = saira(size);
  const titleBase = 360;
  ctx.fillText(preset.title, left - 4, titleBase);

  ctx.font = inter(600, 30);
  let x = left;
  preset.words.forEach((word, i) => {
    if (i) {
      ctx.fillStyle = COLORS.red;
      ctx.fillText('·', x + 12, titleBase + 62);
      x += 40;
    }
    ctx.fillStyle = '#c9ced8';
    x = spaced(ctx, word, x, titleBase + 62, 2);
  });

  ctx.fillStyle = COLORS.muted;
  ctx.font = inter(600, 20);
  spaced(ctx, 'cs2hun.hu  ·  discord.gg/cs2hun', left, H - 44, 1);
  return canvas;
}

// Determinisztikus álvéletlen (a szemcséhez).
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Finom filmszemcse a teljes képen (overlay módban), hogy a sötét felület ne legyen „sima digitális”.
function grain(ctx, canvas, amount, seed) {
  const noise = createCanvas(canvas.width, canvas.height);
  const nctx = noise.getContext('2d');
  const img = nctx.createImageData(canvas.width, canvas.height);
  const random = seeded(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = random() * 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255 * amount;
  }
  nctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'overlay';
  ctx.drawImage(noise, 0, 0);
  ctx.restore();
}

function renderServerBanner() {
  // A Discord-szerver bannere („Penge”, a tulajdonos választása 2026-12-21-én): sötét alapon a három trikolór sáv
  // fényként vág át, lágy derengéssel; balra nagy „CS2HUN.HU” (a .HU pirossal) és egy alcím. A Discord 960×540-es
  // (16:9) képet kér, kétszeres felbontásban adjuk. A bal felső sarokban gépen a szerver neve, a bal alsóban
  // telefonon a szerverikon van, ezért a felirat középmagasságban áll, ott semmi nem takarja.
  const W = 960;
  const H = 540;
  const SCALE = 2;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);

  const center = W * 0.7;
  const bg = ctx.createRadialGradient(center, H / 2, 0, center, H / 2, W * 0.9);
  bg.addColorStop(0, '#121216');
  bg.addColorStop(1, '#040405');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // A sávok: függőlegesen a két végükön elhalványulnak, és a saját színükben derengenek.
  const bandW = 46;
  const step = 70;
  const x0 = W * 0.6;
  ['red', 'white', 'green'].forEach((key, i) => {
    const x = x0 + i * step;
    ctx.save();
    ctx.shadowColor = COLORS[key];
    ctx.shadowBlur = 60;
    const fade = ctx.createLinearGradient(0, 0, 0, H);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(0.25, COLORS[key]);
    fade.addColorStop(0.8, COLORS[key]);
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.beginPath();
    ctx.moveTo(x + SLANT * H, 0);
    ctx.lineTo(x + bandW + SLANT * H, 0);
    ctx.lineTo(x + bandW, H);
    ctx.lineTo(x, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
  const vig = ctx.createRadialGradient(center, H / 2, 80, center, H / 2, W * 0.7);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  const left = 64;
  ctx.font = saira(104);
  ctx.fillStyle = COLORS.text;
  ctx.fillText('CS2HUN', left, 300);
  const nameWidth = ctx.measureText('CS2HUN').width;
  ctx.fillStyle = COLORS.red;
  ctx.fillText('.HU', left + nameWidth, 300);
  ctx.font = inter(600, 15);
  ctx.fillStyle = 'rgba(238,242,247,0.55)';
  spaced(ctx, 'MAGYARORSZÁG CS2-KÖZÖSSÉGE', left + 4, 336, 4);

  grain(ctx, canvas, 0.07, 11);
  return canvas;
}

function renderAvatar() {
  // A bot profilképe: piros alapon a célkereszt, a függőleges szárak sötéten, a vízszintesek és a pont fehéren, hogy a
  // tagok a szerver ikonjától (sötét alapon a trikolór célkereszt) megkülönböztessék.
  const S = 1024;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S * 0.4, 0, S / 2, S / 2, S * 0.7);
  g.addColorStop(0, '#ef4a5a');
  g.addColorStop(1, '#c42a3a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const dark = '#0e0e12';
  markAt(ctx, S / 2, S / 2, S * 0.4, { colors: { top: dark, bottom: dark, side: '#ffffff', dot: '#ffffff' }, outline: null });
  return canvas;
}

// Kis ikon a weboldalnak: lekerekített sötét négyzet, benne a célkereszt (szinte kitölti, hogy kicsiben is olvasható legyen).
function renderWebIcon(size, { rounded = true } = {}) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (rounded) {
    roundRect(ctx, 0, 0, size, size, size * 0.22);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
  } else {
    ctx.fillStyle = COLORS.panel;
    ctx.fillRect(0, 0, size, size);
  }
  markAt(ctx, size / 2, size / 2, size * 0.42, { outline: null });
  return canvas;
}

function write(file, canvas) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = canvas.toBuffer('image/png');
  fs.writeFileSync(file, buf);
  console.log(`Kész: ${path.relative(process.cwd(), file)} (${Math.round(buf.length / 1024)} KB)`);
}

const TARGETS = {
  panels: () => {
    for (const preset of Object.values(PANELS)) write(path.join(PANEL_DIR, preset.output), renderPanel(preset));
  },
  'server-banner': () => write(path.join(ASSET_DIR, 'branding', 'server-banner.png'), renderServerBanner()),
  avatar: () => write(path.join(ASSET_DIR, 'branding', 'bot-avatar.png'), renderAvatar()),
  web: () => {
    write(path.join(WEB_IMG, 'favicon-64.png'), renderWebIcon(64));
    write(path.join(WEB_IMG, 'logo-96.png'), renderWebIcon(96));
    // Az Apple-ikonnál a lekerekítést a rendszer adja, ezért teli négyzet.
    write(path.join(WEB_IMG, 'apple-touch-icon.png'), renderWebIcon(180, { rounded: false }));
  },
};

(function main() {
  registerFonts();
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((name) => !TARGETS[name]);
  if (unknown.length) {
    console.error(`Ismeretlen cél: ${unknown.join(', ')}. Lehetséges: ${Object.keys(TARGETS).join(', ')}`);
    process.exit(1);
  }
  for (const name of wanted.length ? wanted : Object.keys(TARGETS)) TARGETS[name]();
})();
