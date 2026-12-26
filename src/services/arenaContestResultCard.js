// A decemberi 1v1 aréna verseny végeredményének képe (services/arenaContestResult.js; a tulajdonos kérése, 2026-12-27:
// „gratulálunk a nyerteseknek és a top3 … profin, prémium hatású legyen”).
//
// Ugyanaz a téli, dobogós világ, mint a felhívás bannere (scripts/render-arena-banner.js), de a dobogón a nyertesek neve és
// ELO-ja a főszereplő, a nyereményük képe fölöttük. A neveket a bot futás közben kapja, a repóban nincsenek benne.
// 1536×864-es logikai koordinátában, kétszeres felbontásban, PNG.
const path = require('node:path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { renderableName } = require('./cardText');

// Csak a src/ mappából olvas: a telepítés (Deploy to Cybrancee) a gyökér assets/ mappáját nem viszi fel a szerverre.
const ASSETS = path.join(__dirname, '..', 'assets');
const SKIN_DIR = path.join(ASSETS, 'event', 'arena-verseny');
const FONTS = [['SairaCondensed-Black.ttf', 'Arena Saira'], ['Inter-Bold.ttf', 'Arena Inter']];
const W = 1536;
const H = 864;
const SCALE = 2;
const BOTTOM = 822;

// A dobogó: a helyezés, a nyeremény képe és neve, a szín, és a kártya középpontja, szélessége, magassága.
const PODIUM = Object.freeze([
  { place: 2, file: 'specialist-gloves-marble-fade.png', prize: 'Specialist Gloves', finish: 'Marble Fade', color: '#e3ebf7', cx: 278, w: 432, h: 530 },
  { place: 3, file: 'm4a4-temukau.png', prize: 'M4A4', finish: 'Temukau', color: '#ffad6b', cx: 1258, w: 432, h: 490 },
  { place: 1, file: 'paracord-marble-fade.png', prize: 'Paracord Knife', finish: 'Marble Fade', color: '#ffd25e', cx: 768, w: 500, h: 616 },
]);

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  for (const [file, family] of FONTS) GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', file), family);
  fontsReady = true;
}

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function hexAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function gradient(base, stops) {
  for (const [offset, color] of stops) base.addColorStop(offset, color);
  return base;
}
const linear = (ctx, x0, y0, x1, y1, stops) => gradient(ctx.createLinearGradient(x0, y0, x1, y1), stops);
const radial = (ctx, x, y, r, stops) => gradient(ctx.createRadialGradient(x, y, 0, x, y, r), stops);

function drawBackground(ctx) {
  ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#0a1528'], [0.55, '#122a47'], [1, '#1a3858']]);
  ctx.fillRect(0, 0, W, H);
  // A győztes mögül induló fénysugarak és arany derengés.
  ctx.save();
  ctx.translate(W / 2, 470);
  for (let i = 0; i < 28; i += 1) {
    const angle = (i / 28) * Math.PI * 2;
    const half = i % 2 ? 0.035 : 0.062;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle - half) * 1200, Math.sin(angle - half) * 1200);
    ctx.lineTo(Math.cos(angle + half) * 1200, Math.sin(angle + half) * 1200);
    ctx.closePath();
    ctx.fillStyle = radial(ctx, 0, 0, 900, [[0, 'rgba(255,214,110,0.20)'], [0.55, 'rgba(255,205,100,0.06)'], [1, 'rgba(255,200,90,0)']]);
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = radial(ctx, W / 2, 470, 620, [[0, 'rgba(255,205,95,0.34)'], [0.5, 'rgba(255,190,80,0.10)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, 0, W, H);
  // Hó és arany konfetti.
  const random = seeded(2612);
  for (let i = 0; i < 170; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${(0.2 + random() * 0.4).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(random() * W, random() * H, 0.6 + random() * 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  const colors = ['#ffd25e', '#fff0b8', '#ffb23a', '#ffffff'];
  for (let i = 0; i < 90; i += 1) {
    const size = 5 + random() * 8;
    ctx.save();
    ctx.translate(random() * W, random() ** 1.5 * 560);
    ctx.rotate(random() * Math.PI);
    ctx.globalAlpha = 0.45 + random() * 0.5;
    ctx.fillStyle = colors[Math.floor(random() * colors.length)];
    ctx.fillRect(-size / 2, -size / 5, size, size / 2.5);
    ctx.restore();
  }
}

// A cím egy sorban, a felhívás betűivel: „1V1 ARÉNA” fehéren, „GYŐZTESEK” arannyal.
function drawTitle(ctx) {
  const size = 124;
  const parts = [
    ['1V1 ARÉNA', [[0, '#ffffff'], [0.55, '#dbe8ff'], [1, '#a9c3ec']], 'rgba(120,170,255,0.55)'],
    ['GYŐZTESEK', [[0, '#fff1b8'], [0.5, '#ffc94a'], [1, '#e08a12']], 'rgba(255,180,40,0.5)'],
  ];
  ctx.save();
  ctx.font = `${size}px "Arena Saira"`;
  const gap = 38;
  const widths = parts.map(([label]) => ctx.measureText(label).width);
  ctx.translate((W - widths[0] - widths[1] - gap) / 2 - 6, 150);
  ctx.transform(1, 0, -0.14, 1, 0, 0);
  let x = 0;
  parts.forEach(([label, stops, glow], index) => {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 50;
    ctx.fillStyle = linear(ctx, 0, -size * 0.8, 0, 0, stops);
    ctx.fillText(label, x, 0);
    ctx.shadowBlur = 0;
    x += widths[index] + gap;
  });
  ctx.restore();
}

function fitFont(ctx, label, family, size, min, maxWidth, weight) {
  let fit = size;
  ctx.font = `${weight} ${fit}px ${family}`;
  while (fit > min && ctx.measureText(label).width > maxWidth) {
    fit -= 1;
    ctx.font = `${weight} ${fit}px ${family}`;
  }
  return fit;
}

function drawWinner(ctx, spot, winner, image) {
  const { cx, w, h, color } = spot;
  const first = spot.place === 1;
  const x = cx - w / 2;
  const y = BOTTOM - h;
  ctx.save();
  // Sötét, áttetsző kártya a helyezés színében izzó kerettel.
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 20);
  ctx.fillStyle = 'rgba(9,20,38,0.86)';
  ctx.fill();
  ctx.fillStyle = linear(ctx, 0, y, 0, y + h, [[0, hexAlpha(color, first ? 0.3 : 0.2)], [0.6, hexAlpha(color, 0.05)], [1, 'rgba(0,0,0,0.22)']]);
  ctx.fill();
  ctx.shadowColor = hexAlpha(color, 0.85);
  ctx.shadowBlur = first ? 60 : 26;
  ctx.lineWidth = first ? 3.5 : 2.2;
  ctx.strokeStyle = hexAlpha(color, first ? 1 : 0.8);
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.textAlign = 'center';
  ctx.font = `${first ? 98 : 80}px "Arena Saira"`;
  ctx.fillStyle = linear(ctx, 0, y + 14, 0, y + 100, [[0, '#ffffff'], [1, color]]);
  ctx.fillText(`${spot.place}.`, cx, y + (first ? 98 : 82));

  // A nyeremény képe, alatta árnyékkal.
  const imgW = w * (first ? 1.42 : 1.3);
  const imgH = imgW * (image.height / image.width);
  const imgCy = y + (first ? 262 : spot.place === 2 ? 222 : 198);
  ctx.fillStyle = radial(ctx, cx, imgCy, w * 0.5, [[0, 'rgba(255,255,255,0.20)'], [0.6, hexAlpha(color, 0.10)], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(x, y + 4, w, h - 8);
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 16;
  ctx.filter = 'brightness(1.15) contrast(1.08) saturate(1.15)';
  ctx.drawImage(image, cx - imgW / 2, imgCy - imgH / 2, imgW, imgH);
  ctx.filter = 'none';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = 'transparent';

  // A nyertes neve és ELO-ja, elválasztó, a nyeremény neve.
  const name = renderableName(winner.name) || `${spot.place}. helyezett`;
  fitFont(ctx, name, '"Arena Inter"', first ? 58 : 48, 22, w - 56, 800);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 12;
  ctx.fillText(name, cx, BOTTOM - 164);
  ctx.shadowBlur = 0;
  ctx.font = `${first ? 50 : 42}px "Arena Saira"`;
  ctx.fillStyle = color;
  ctx.letterSpacing = '1px';
  ctx.fillText(`${winner.elo} ELO`, cx, BOTTOM - 110);
  ctx.letterSpacing = '0px';
  ctx.fillStyle = linear(ctx, x + 40, 0, x + w - 40, 0, [[0, hexAlpha(color, 0)], [0.5, hexAlpha(color, 0.7)], [1, hexAlpha(color, 0)]]);
  ctx.fillRect(x + 40, BOTTOM - 88, w - 80, 2);
  const prize = `${spot.prize} | ${spot.finish}`;
  fitFont(ctx, prize, '"Arena Inter"', first ? 30 : 26, 18, w - 44, 600);
  ctx.fillStyle = '#dfe8f5';
  ctx.fillText(prize, cx, BOTTOM - 38);
  ctx.restore();
}

// winners: [{ place, name, elo }], mindhárom hely. Vissza: PNG Buffer.
async function renderContestResult(winners) {
  registerFonts();
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  drawBackground(ctx);
  drawTitle(ctx);
  for (const spot of PODIUM) {
    // eslint-disable-next-line no-await-in-loop
    const image = await loadImage(path.join(SKIN_DIR, spot.file));
    drawWinner(ctx, spot, winners.find((winner) => winner.place === spot.place), image);
  }
  return canvas.encode('png');
}

module.exports = { renderContestResult };
