// Az 1v1 aréna nyitásának és a decemberi versenynek a bannere (src/services/arenaLaunchAnnouncement.js; a tulajdonos kérése,
// 2026-12-05: „Ennek kéne egy komoly kiírást, illetve grafikát … csinálni”).
// `node scripts/render-arena-banner.js [kimenet.png]` – alapból src/assets/event/arena-verseny-banner.png (a bot ezt küldi).
//
// Fejlesztői gépen futtatandó, nem a szerveren (a kész képet a bot csak elküldi). A kimenet determinisztikus.
//
// Kép: éjszakai, havas, jeges kék háttér; balra a cím („1V1 ARÉNA”, alatta „VERSENY”), a dátum és a CS2HUN.HU; jobbra a
// három nyeremény dobogón: középen, kiemelve az 1. hely (★ Paracord Knife | Marble Fade), balra a 2. (★ Specialist
// Gloves | Marble Fade), jobbra a 3. (AWP | Duality). A skinek a Steam hivatalos 1024×768-as képei
// (assets/event/arena-verseny/), hátterük átlátszó.
//
// 1536×600-as logikai koordinátában, 2,5-szeres felbontásban (3840×1500), veszteségmentes PNG.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const FONT_DIR = path.join(ROOT, 'assets', 'fonts');
const SKIN_DIR = path.join(ROOT, 'assets', 'event', 'arena-verseny');
const OUTPUT_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ROOT, 'src', 'assets', 'event', 'arena-verseny-banner.png');

GlobalFonts.registerFromPath(path.join(FONT_DIR, 'SairaCondensed-Black.ttf'), 'Saira Condensed');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-Bold.ttf'), 'Inter Bold');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-SemiBold.ttf'), 'Inter SemiBold');

const W = 1536;
const H = 600;
const SCALE = 2.5;

// A dobogó: a helyezés, a kép, a felirat, a szín és a hely (a kártya középpontja, szélessége és magassága).
const PRIZES = [
  { place: 2, file: 'specialist-gloves-marble-fade.png', star: true, name: 'Specialist Gloves', finish: 'Marble Fade', color: '#cfd8e6', cx: 868, w: 234, h: 330 },
  { place: 1, file: 'paracord-marble-fade.png', star: true, name: 'Paracord Knife', finish: 'Marble Fade', color: '#ffc94a', cx: 1130, w: 272, h: 400 },
  { place: 3, file: 'awp-duality.png', name: 'AWP', finish: 'Duality', color: '#e0975a', cx: 1392, w: 226, h: 300 },
];
const CARD_BOTTOM = 548;

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function linear(ctx, x0, y0, x1, y1, stops) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function radial(ctx, x, y, r, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Éjszakai, jeges háttér: sötétkék színátmenet, jobbra fent hideg fény, lent a havas talaj párája, hópelyhek.
function drawBackground(ctx) {
  ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#060b16'], [0.55, '#0b1a2e'], [1, '#10243a']]);
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = radial(ctx, 1180, 170, 620, [[0, 'rgba(90,160,255,0.30)'], [0.5, 'rgba(60,110,200,0.10)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = radial(ctx, 260, 640, 520, [[0, 'rgba(120,180,255,0.16)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, 0, W, H);
  // Finom átlós csíkok (a CS2 menük hangulata).
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = '#9cc4ff';
  ctx.lineWidth = 1;
  for (let x = -H; x < W; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();
  // Hópelyhek: kicsik és elmosottak, a mélység kedvéért kétféle méretben.
  const random = seeded(2612);
  for (let i = 0; i < 260; i += 1) {
    const x = random() * W;
    const y = random() * H;
    const near = random() < 0.18;
    const r = near ? 1.4 + random() * 1.6 : 0.5 + random() * 0.9;
    ctx.save();
    ctx.globalAlpha = near ? 0.35 + random() * 0.3 : 0.25 + random() * 0.35;
    if (near) ctx.filter = 'blur(1px)';
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Alul a talaj párája.
  ctx.fillStyle = linear(ctx, 0, H - 140, 0, H, [[0, 'rgba(180,215,255,0)'], [1, 'rgba(180,215,255,0.10)']]);
  ctx.fillRect(0, H - 140, W, 140);
}

// A cím: dőlt, krómos, keskeny betű; alatta a VERSENY a 1. hely aranyával, aztán a dátum és a CS2HUN.HU.
function drawTitle(ctx) {
  const x = 70;
  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // Kis fejléc: CS2 HUN · KÖZÖSSÉGI SZERVER
  ctx.font = '22px "Inter Bold"';
  ctx.fillStyle = '#8fb6ff';
  ctx.letterSpacing = '6px';
  ctx.fillText('CS2 HUN  —  SAJÁT SZERVER', x + 4, 118);
  ctx.letterSpacing = '0px';

  const title = (text, y, size, fillStops, glow) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.transform(1, 0, -0.14, 1, 0, 0);
    ctx.font = `${size}px "Saira Condensed"`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 28;
    ctx.fillStyle = linear(ctx, 0, -size * 0.8, 0, 0, fillStops);
    ctx.fillText(text, 0, 0);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeText(text, 0, 0);
    ctx.restore();
  };
  title('1V1 ARÉNA', 250, 150, [[0, '#ffffff'], [0.55, '#dbe8ff'], [1, '#8fb0e0']], 'rgba(120,170,255,0.55)');
  title('VERSENY', 372, 128, [[0, '#fff1b8'], [0.5, '#ffc94a'], [1, '#e08a12']], 'rgba(255,180,40,0.45)');

  // Arany vonal és a dátum.
  ctx.fillStyle = linear(ctx, x, 0, x + 420, 0, [[0, '#ffc94a'], [1, 'rgba(255,201,74,0)']]);
  ctx.fillRect(x + 4, 404, 420, 3);
  ctx.font = '34px "Saira Condensed"';
  ctx.fillStyle = '#ffffff';
  ctx.letterSpacing = '2px';
  ctx.fillText('TOP 3 NYER  ·  DECEMBER 26-IG', x + 4, 452);
  ctx.letterSpacing = '0px';
  ctx.font = '22px "Inter SemiBold"';
  ctx.fillStyle = '#9fb3cf';
  ctx.fillText('A toplista első három helyezettje viheti a skineket', x + 4, 490);
  ctx.font = '24px "Inter Bold"';
  ctx.fillStyle = '#8fb6ff';
  ctx.letterSpacing = '4px';
  ctx.fillText('CS2HUN.HU', x + 4, 548);
  ctx.letterSpacing = '0px';
  ctx.restore();
}

// Egy nyeremény kártyája: üveghatású, a helyezés színében izzó keret, fent a helyezés, középen a skin, lent a neve.
function drawPrize(ctx, prize, image) {
  const { cx, w, h, color } = prize;
  const x = cx - w / 2;
  const y = CARD_BOTTOM - h;
  const first = prize.place === 1;
  ctx.save();
  // Fény a kártya mögött.
  ctx.fillStyle = radial(ctx, cx, y + h * 0.45, w * (first ? 1.05 : 0.8), [[0, hexAlpha(color, first ? 0.32 : 0.18)], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(cx - w * 1.2, y - 80, w * 2.4, h + 160);
  // Kártya.
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = linear(ctx, 0, y, 0, y + h, [[0, 'rgba(255,255,255,0.10)'], [0.6, 'rgba(255,255,255,0.04)'], [1, 'rgba(0,0,0,0.30)']]);
  ctx.fill();
  ctx.shadowColor = hexAlpha(color, 0.8);
  ctx.shadowBlur = first ? 22 : 12;
  ctx.lineWidth = first ? 2.4 : 1.6;
  ctx.strokeStyle = hexAlpha(color, first ? 0.95 : 0.75);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // A helyezés: nagy szám a kártya tetején.
  ctx.textAlign = 'center';
  ctx.font = `${first ? 64 : 52}px "Saira Condensed"`;
  ctx.fillStyle = linear(ctx, 0, y + 8, 0, y + 70, [[0, '#ffffff'], [1, color]]);
  ctx.fillText(`${prize.place}.`, cx, y + (first ? 70 : 60));
  ctx.font = `${first ? 16 : 14}px "Inter Bold"`;
  ctx.fillStyle = hexAlpha(color, 0.9);
  ctx.letterSpacing = '4px';
  ctx.fillText('HELYEZETT', cx + 2, y + (first ? 94 : 82));
  ctx.letterSpacing = '0px';
  // A skin: a kártyánál szélesebb is lehet (kilóg a keretből), alatta árnyék.
  const imgW = w * (first ? 1.4 : 1.36);
  const imgH = imgW * (image.height / image.width);
  const imgY = y + h * 0.5 - imgH / 2 + (first ? 6 : 4);
  ctx.save();
  ctx.translate(cx, imgY + imgH * 0.78);
  ctx.scale(1, 0.22);
  ctx.fillStyle = radial(ctx, 0, 0, w * 0.48, [[0, 'rgba(0,0,0,0.5)'], [1, 'rgba(0,0,0,0)']]);
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  ctx.drawImage(image, cx - imgW / 2, imgY, imgW, imgH);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  // A neve: a fegyver fehéren, a minta a helyezés színében.
  ctx.font = `${first ? 30 : 26}px "Saira Condensed"`;
  ctx.fillStyle = '#ffffff';
  const label = prize.name.toUpperCase();
  const nameY = y + h - (first ? 50 : 44);
  if (prize.star) {
    // A ★ (kés, kesztyű) rajzolva: a betűtípusban nincs ilyen jel.
    const starR = first ? 10 : 8.5;
    const textW = ctx.measureText(label).width;
    const gap = starR * 0.9;
    const startX = cx - (textW + starR * 2 + gap) / 2;
    drawStar(ctx, startX + starR, nameY - starR * 1.05, starR, color);
    ctx.textAlign = 'left';
    ctx.fillText(label, startX + starR * 2 + gap, nameY);
    ctx.textAlign = 'center';
  } else {
    ctx.fillText(label, cx, nameY);
  }
  ctx.font = `${first ? 22 : 19}px "Inter Bold"`;
  ctx.fillStyle = color;
  ctx.fillText(prize.finish, cx, y + h - (first ? 22 : 19));
  ctx.restore();
}

function drawStar(ctx, x, y, r, color) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function hexAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

async function main() {
  const canvas = createCanvas(Math.round(W * SCALE), Math.round(H * SCALE));
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  drawBackground(ctx);
  drawTitle(ctx);
  const images = new Map();
  for (const prize of PRIZES) images.set(prize.place, await loadImage(path.join(SKIN_DIR, prize.file)));
  // Előbb a két oldalsó, utoljára a középső (az 1. hely kerül felülre).
  for (const prize of [...PRIZES].sort((a, b) => b.place - a.place)) drawPrize(ctx, prize, images.get(prize.place));
  // Vékony keret a kép szélén.
  ctx.strokeStyle = 'rgba(143,182,255,0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, canvas.toBuffer('image/png'));
  console.log(`Kész: ${path.relative(ROOT, OUTPUT_PATH)} (${canvas.width}×${canvas.height})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
