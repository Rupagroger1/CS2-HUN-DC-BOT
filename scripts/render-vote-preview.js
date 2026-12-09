// A kattintható pályaszavazó menü (game-server/workshop/cs2hun_vote) Workshop-előnézeti képe, 512 × 512 (a Steam 1 MB
// alatti képet fogad el). A kép a menüt mutatja, ahogy a játékban kinéz: a RockTheVote panorámás panelje (cs2hun_vote.css
// színeivel), fölötte a CS2 HUN felirat. Futtatás: node scripts/render-vote-preview.js
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const FONT_DIR = path.join(ROOT, 'assets', 'fonts');
const OUT = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', 'preview.png');

GlobalFonts.registerFromPath(path.join(FONT_DIR, 'SairaCondensed-Black.ttf'), 'Saira Condensed');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-Bold.ttf'), 'Inter Bold');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-SemiBold.ttf'), 'Inter SemiBold');

const SIZE = 512;
const canvas = createCanvas(SIZE, SIZE);
const ctx = canvas.getContext('2d');

// Háttér: sötét, finom átmenettel (a CS2 HUN kártyák színei).
const bg = ctx.createLinearGradient(0, 0, 0, SIZE);
bg.addColorStop(0, '#0b1118');
bg.addColorStop(1, '#16212c');
ctx.fillStyle = bg;
ctx.fillRect(0, 0, SIZE, SIZE);

// Fejléc.
ctx.textBaseline = 'alphabetic';
ctx.fillStyle = '#9ef01a';
ctx.font = '64px "Saira Condensed"';
ctx.fillText('CS2 HUN', 36, 82);
ctx.fillStyle = '#eaf4f7';
ctx.font = '22px "Inter SemiBold"';
ctx.fillText('Pályaszavazás – kattintással', 36, 114);

// A panel (cs2hun_vote.css: #rtv_vote_dialog, .rtv-vote-row, .rtv-row-voted, .rtv-vote-count).
const panel = { x: 36, y: 140, w: 440, h: 332 };
ctx.fillStyle = 'rgba(16, 22, 29, 0.91)';
ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
ctx.strokeStyle = 'rgba(93, 178, 209, 0.8)';
ctx.lineWidth = 1;
ctx.strokeRect(panel.x + 0.5, panel.y + 0.5, panel.w - 1, panel.h - 1);

ctx.fillStyle = '#e8873a';
ctx.font = '20px "Inter Bold"';
ctx.fillText('Szavazz a következő pályára:', panel.x + 20, panel.y + 36);

const rows = [
  ['1. redline', 3, false],
  ['2. am_mirage', 1, true],
  ['3. am_banana_kat', 0, false],
  ['4. am_winterbound', 2, false],
  ['5. Maradjon ez a pálya (+15 perc)', 0, false],
];
let y = panel.y + 54;
for (const [label, count, voted] of rows) {
  const row = { x: panel.x + 20, y, w: panel.w - 40, h: 40 };
  ctx.fillStyle = voted ? 'rgba(138, 109, 43, 0.88)' : 'rgba(32, 49, 61, 0.6)';
  ctx.fillRect(row.x, row.y, row.w, row.h);
  ctx.strokeStyle = voted ? '#f2d27f' : 'rgba(120, 167, 186, 0.27)';
  ctx.strokeRect(row.x + 0.5, row.y + 0.5, row.w - 1, row.h - 1);
  ctx.fillStyle = '#a9f5a9';
  ctx.font = '18px "Inter SemiBold"';
  ctx.fillText(label, row.x + 12, row.y + 26);
  // Szavazatszám jobb oldalt.
  const box = { w: 34, h: 26 };
  const bx = row.x + row.w - box.w - 8;
  const by = row.y + (row.h - box.h) / 2;
  ctx.fillStyle = 'rgba(16, 22, 29, 0.8)';
  ctx.fillRect(bx, by, box.w, box.h);
  ctx.strokeStyle = 'rgba(120, 167, 186, 0.4)';
  ctx.strokeRect(bx + 0.5, by + 0.5, box.w - 1, box.h - 1);
  ctx.fillStyle = '#eaf4f7';
  ctx.font = '16px "Inter Bold"';
  ctx.textAlign = 'center';
  ctx.fillText(String(count), bx + box.w / 2, by + 19);
  ctx.textAlign = 'left';
  y += row.h + 6;
}

// Visszaszámláló és a „Bezárás” gomb.
ctx.fillStyle = '#d9aa45';
ctx.font = '18px "Inter Bold"';
ctx.fillText('24', panel.x + 20, panel.y + panel.h - 22);
const close = { w: 100, h: 30 };
const cx = panel.x + panel.w - close.w - 20;
const cy = panel.y + panel.h - close.h - 14;
ctx.fillStyle = 'rgba(32, 49, 61, 0.6)';
ctx.fillRect(cx, cy, close.w, close.h);
ctx.strokeStyle = 'rgba(120, 167, 186, 0.4)';
ctx.strokeRect(cx + 0.5, cy + 0.5, close.w - 1, close.h - 1);
ctx.fillStyle = '#eaf4f7';
ctx.font = '15px "Inter SemiBold"';
ctx.textAlign = 'center';
ctx.fillText('Bezárás', cx + close.w / 2, cy + 20);
ctx.textAlign = 'left';

// Lábléc.
ctx.fillStyle = '#7f93a3';
ctx.font = '15px "Inter SemiBold"';
ctx.fillText('cs2hun.hu · 1v1 Aréna', 36, 496);

fs.writeFileSync(OUT, canvas.toBuffer('image/png'));
console.log(`${OUT} (${fs.statSync(OUT).size} bájt)`);
