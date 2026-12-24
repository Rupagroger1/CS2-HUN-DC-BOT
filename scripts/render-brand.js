// A 2026. decemberi arculat képei egy helyről (a logó, a pajzs-H: scripts/brand/crest.js, a paletta: scripts/brand/brand.js):
//   node scripts/render-brand.js [cél …]
// Cél nélkül mindet elkészíti. A célok:
//   panels         – a panelek fejlécei (1920×425) a src/assets/panels/ mappába: ticket-banner.png,
//                    rangvalaszto-banner.png, szabalyzat-banner.png (ezeket küldi a bot a ticket-, a rangválasztó- és
//                    a szabályzatpanel tetején; a src/ alatt vannak, mert a telepítés csak azt viszi fel)
//   server-banner  – a Discord-szerver bannere (1920×1080, 16:9): assets/branding/server-banner.png
//   web            – a weboldal logója és ikonjai (website/public/img/): logo.svg (jel és felirat), logo-jel.svg (csak a jel),
//                    favicon-64.png és apple-touch-icon.png
//   logo           – ugyanez a logó letölthető, nagy fájlokban: assets/branding/pajzs/ (SVG és PNG)
// A szerverikon, a bannerek és a korábbi logó (célkereszt) rajzolója a scripts/render-crosshair.js,
// a bot profilképét (robotfej, 2026-12-22) a scripts/render-bot-robot.py.
//
// Fejlesztői gépen futtatandó, nem a szerveren. A kimenet determinisztikus.
//
// A panelbanner sablonja mindhárom panelen ugyanaz, csak a cím és az alcím változik: sötét alap halvány ráccsal,
// három ferde sáv a zászló színeiben (a weboldal pengéjének −12°-os dőlésével), jobbra a ferdén levágott panelen a panel témájának ikonja (könyv, jegy, rangjelzés),
// balra a „CS2 HUN” felső sor, a cím (Saira Condensed) és az alcím. Hivatalos CS2-kép
// (ügynök, logó) nincs rajta.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, Path2D } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, roundRect, registerFonts } = require('./brand/brand');
const { drawCrest, logoSvg, markSvg, LOGO_BOX, MARK_BOX } = require('./brand/crest');

const WEB_IMG = path.join(__dirname, '..', 'website', 'public', 'img');
const WEB_BG = '#0b110e'; // a weboldal háttere (styles.css: --bg)
// A bot által küldött képek a src/ alá kerülnek: a telepítés csak a src/ mappát viszi fel a szerverre.
const PANEL_DIR = path.join(__dirname, '..', 'src', 'assets', 'panels');

const PANELS = {
  ticket: { title: 'TICKETNYITÁS', words: ['KÉRDÉS', 'JELENTÉS', 'ÖTLET', 'PARTNERSÉG'], icon: 'ticket', output: 'ticket-banner.png' },
  rangvalaszto: { title: 'RANGVÁLASZTÓ', words: ['JÁTÉKMÓDOK', 'RANGOK', 'ÉRTESÍTÉSEK'], icon: 'rank', output: 'rangvalaszto-banner.png' },
  szabalyzat: { title: 'SZABÁLYZAT', words: ['ÁLTALÁNOS', 'HANGSZOBÁK', 'FELTÉTELEK'], icon: 'book', output: 'szabalyzat-banner.png' },
};

// A panelek jobb oldalán a tulajdonos kérésére (2026-12-21) nem a logó, hanem a panel témájának ikonja áll, a logó
// stílusában: tömör, egyszerű formák a zászló színeiben, vékony fekete körvonallal (mint a korábbi célkereszt). Mindegyik a
// (cx, cy) középpel, kb. 300×300-as helyen.
const INK = '#0b0b0e';
const LINE = '#aab2c0';

// Kitöltés körvonallal: előbb a fekete körvonal, rá a kitöltés (a körvonal fele látszik, mint a célkereszten).
function solid(ctx, path, fill, outline = 9) {
  ctx.lineJoin = 'round';
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke(path);
  ctx.fillStyle = fill;
  ctx.fill(path);
}

function poly(points) {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

// Szabályzat: nyitott könyv; a borító bal fele piros, jobb fele zöld, a lapok fehérek, rajtuk szövegsorok.
function drawBook(ctx, cx, cy) {
  const y = cy - 10;
  solid(ctx, poly([[cx, y - 78], [cx - 158, y - 98], [cx - 158, y + 112], [cx, y + 136]]), COLORS.red);
  solid(ctx, poly([[cx, y - 78], [cx + 158, y - 98], [cx + 158, y + 112], [cx, y + 136]]), COLORS.green);
  solid(ctx, poly([[cx - 6, y - 92], [cx - 140, y - 112], [cx - 140, y + 92], [cx - 6, y + 114]]), COLORS.white);
  solid(ctx, poly([[cx + 6, y - 92], [cx + 140, y - 112], [cx + 140, y + 92], [cx + 6, y + 114]]), COLORS.white);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const t = -64 + i * 34;
      const short = i === 4 ? 40 : 0;
      ctx.beginPath();
      ctx.moveTo(cx + side * 28, y + t + 3);
      ctx.lineTo(cx + side * (118 - short), y + t - 13 + (short ? 4 : 0));
      ctx.stroke();
    }
  }
}

// Ticket: belépőjegy a két oldalán félkör alakú bevágással; a törzse fehér (rajta szövegsorok), a letéphető vége
// piros (rajta fehér csillag), köztük szaggatott perforáció. Kicsit megdöntve, a penge irányába.
function drawTicket(ctx, cx, cy) {
  const w = 300;
  const h = 176;
  const r = 24;
  const x0 = -w / 2;
  const y0 = -h / 2;
  const cut = x0 + w * 0.68;
  const p = new Path2D();
  p.moveTo(x0, y0);
  p.lineTo(-x0, y0);
  p.lineTo(-x0, -r);
  p.arc(-x0, 0, r, -Math.PI / 2, Math.PI / 2, true);
  p.lineTo(-x0, -y0);
  p.lineTo(x0, -y0);
  p.lineTo(x0, r);
  p.arc(x0, 0, r, Math.PI / 2, -Math.PI / 2, true);
  p.closePath();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.21);
  solid(ctx, p, COLORS.white);
  ctx.save();
  ctx.clip(p);
  ctx.fillStyle = COLORS.red;
  ctx.fillRect(cut, y0, -x0 - cut, h);
  ctx.restore();
  ctx.lineWidth = 9;
  ctx.strokeStyle = INK;
  ctx.stroke(p);
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.moveTo(cut, y0 + 14);
  ctx.lineTo(cut, -y0 - 14);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 12;
  [[-40, 150], [0, 110], [40, 130]].forEach(([dy, len]) => {
    ctx.beginPath();
    ctx.moveTo(x0 + 40, dy);
    ctx.lineTo(x0 + 40 + len, dy);
    ctx.stroke();
  });
  const star = (sx, sy, R) => poly([...Array(10)].map((_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? R * 0.45 : R;
    return [sx + rr * Math.cos(a), sy + rr * Math.sin(a)];
  }));
  solid(ctx, star((cut + -x0) / 2, 0, 34), COLORS.white, 7);
  ctx.restore();
}

// Rangválasztó: rangjelzés, három egymás fölötti csúcsos sáv (fentről lefelé piros, fehér, zöld, mint a zászló).
function drawRank(ctx, cx, cy) {
  const half = 132;
  const rise = 74;
  const t = 50;
  const step = 82;
  const top = cy - (rise + t + 2 * step) / 2;
  ['red', 'white', 'green'].forEach((key, i) => {
    const y = top + i * step;
    solid(ctx, poly([[cx - half, y + rise], [cx, y], [cx + half, y + rise], [cx + half, y + rise + t], [cx, y + t],
      [cx - half, y + rise + t]]), COLORS[key]);
  });
}

const PANEL_ICONS = { book: drawBook, ticket: drawTicket, rank: drawRank };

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
  // 2026-12-21: a tulajdonos kérésére alacsonyabb csík (600 helyett 340), kisebb kép (1920×425), a lenti „cs2hun.hu ·
  // discord.gg/cs2hun” sor nélkül; a felirat és az ikon függőlegesen középen.
  const H = 340;
  const SCALE = 1.25;
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  grid(ctx, W, H, 48);
  vignette(ctx, W, H);
  bands(ctx, 900, H, 46, 64);
  // Az ikon mögött halvány fénymag, hogy a sötét panelen kiváljon.
  const glow = ctx.createRadialGradient(1345, H / 2, 0, 1345, H / 2, 210);
  glow.addColorStop(0, 'rgba(220,228,245,0.10)');
  glow.addColorStop(1, 'rgba(220,228,245,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(1085, 0, W - 1085, H);
  ctx.save();
  ctx.translate(1345, H / 2);
  ctx.scale(0.8, 0.8);
  PANEL_ICONS[preset.icon](ctx, 0, 0);
  ctx.restore();

  const left = 96;
  ctx.textBaseline = 'alphabetic';
  // Felső sor: rövid trikolór csík és „CS2 HUN”.
  ['red', 'white', 'green'].forEach((key, i) => {
    const x0 = left + i * 34;
    ctx.beginPath();
    ctx.moveTo(x0 + SLANT * 7, 57);
    ctx.lineTo(x0 + 28 + SLANT * 7, 57);
    ctx.lineTo(x0 + 28, 64);
    ctx.lineTo(x0, 64);
    ctx.closePath();
    ctx.fillStyle = COLORS[key];
    ctx.fill();
  });
  ctx.fillStyle = COLORS.muted;
  ctx.font = inter(700, 21);
  spaced(ctx, 'CS2 HUN', left + 118, 65, 5);

  const size = fitFont(ctx, preset.title, 150, 760);
  ctx.fillStyle = COLORS.text;
  ctx.font = saira(size);
  const titleBase = 227;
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

// Kis ikon a weboldalnak: az oldal hátterének színében (lekerekített) négyzet, benne a jel. A böngészőfülnek azért kell a
// sötét alap, mert világos fülön a pajzs fehér sávja eltűnne.
function renderWebIcon(size, { rounded = true, fill = 0.8 } = {}) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = WEB_BG;
  if (rounded) {
    roundRect(ctx, 0, 0, size, size, size * 0.2);
    ctx.fill();
  } else {
    ctx.fillRect(0, 0, size, size);
  }
  drawCrest(ctx, Path2D, size / 2, size / 2, size * fill);
  return canvas;
}

function writeText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  console.log(`Kész: ${path.relative(process.cwd(), file)} (${content.length} bájt)`);
}

// SVG → átlátszó hátterű PNG a megadott magassággal.
async function rasterize(svg, box, height) {
  const width = Math.round((height * box.width) / box.height);
  const image = await loadImage(Buffer.from(svg.replace('<svg ', `<svg width="${width}" height="${height}" `)));
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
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
  web: () => {
    writeText(path.join(WEB_IMG, 'logo.svg'), logoSvg());
    writeText(path.join(WEB_IMG, 'logo-jel.svg'), markSvg());
    write(path.join(WEB_IMG, 'favicon-64.png'), renderWebIcon(64, { fill: 0.84 }));
    // Az Apple-ikonnál a lekerekítést a rendszer adja, ezért teli négyzet.
    write(path.join(WEB_IMG, 'apple-touch-icon.png'), renderWebIcon(180, { rounded: false, fill: 0.7 }));
  },
  logo: async () => {
    const dir = path.join(ASSET_DIR, 'branding', 'pajzs');
    const files = {
      logo: [logoSvg(), LOGO_BOX],
      'logo-vilagos-hatterre': [logoSvg({ word: WEB_BG }), LOGO_BOX],
      'logo-feher': [logoSvg({ mono: '#ffffff' }), LOGO_BOX],
      jel: [markSvg(), MARK_BOX],
      'jel-feher': [markSvg({ mono: '#ffffff' }), MARK_BOX],
    };
    for (const [name, [svg, box]] of Object.entries(files)) {
      writeText(path.join(dir, `${name}.svg`), svg);
      write(path.join(dir, `${name}.png`), await rasterize(svg, box, 800));
    }
    write(path.join(dir, 'ikon.png'), renderWebIcon(1024, { rounded: false, fill: 0.7 }));
  },
};

(async function main() {
  registerFonts();
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((name) => !TARGETS[name]);
  if (unknown.length) {
    console.error(`Ismeretlen cél: ${unknown.join(', ')}. Lehetséges: ${Object.keys(TARGETS).join(', ')}`);
    process.exit(1);
  }
  for (const name of wanted.length ? wanted : Object.keys(TARGETS)) await TARGETS[name]();
})();
