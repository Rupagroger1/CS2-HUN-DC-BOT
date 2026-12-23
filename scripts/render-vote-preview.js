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
bg.addColorStop(0, '#0a100d');
bg.addColorStop(1, '#121a16');
ctx.fillStyle = bg;
ctx.fillRect(0, 0, SIZE, SIZE);

// Fejléc.
ctx.textBaseline = 'alphabetic';
ctx.fillStyle = '#eff4f0';
ctx.font = '64px "Saira Condensed"';
ctx.fillText('CS2 HUN', 36, 82);
ctx.fillStyle = '#bcc8c1';
ctx.font = '22px "Inter SemiBold"';
ctx.fillText('Pályaszavazás – kattintással', 36, 114);

// A panel (cs2hun_vote.css: #rtv_vote_dialog, .rtv-vote-row, .rtv-row-voted, .rtv-vote-count).
const panel = { x: 36, y: 140, w: 440, h: 332 };
ctx.fillStyle = '#0e1512';
ctx.fillRect(panel.x, panel.y, panel.w, panel.h);

ctx.fillStyle = '#eff4f0';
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
  ctx.fillStyle = voted ? '#17693f' : '#19231e';
  ctx.fillRect(row.x, row.y, row.w, row.h);
  ctx.fillStyle = '#eff4f0';
  ctx.font = '18px "Inter SemiBold"';
  ctx.fillText(label, row.x + 12, row.y + 26);
  // Szavazatszám jobb oldalt.
  const box = { w: 34, h: 26 };
  const bx = row.x + row.w - box.w - 8;
  const by = row.y + (row.h - box.h) / 2;
  ctx.fillStyle = '#0a100d';
  ctx.fillRect(bx, by, box.w, box.h);
  ctx.fillStyle = '#eff4f0';
  ctx.font = '16px "Inter Bold"';
  ctx.textAlign = 'center';
  ctx.fillText(String(count), bx + box.w / 2, by + 19);
  ctx.textAlign = 'left';
  y += row.h + 6;
}

// Visszaszámláló és a „Bezárás” gomb.
ctx.fillStyle = '#bcc8c1';
ctx.font = '18px "Inter Bold"';
ctx.fillText('24', panel.x + 20, panel.y + panel.h - 22);
const close = { w: 100, h: 30 };
const cx = panel.x + panel.w - close.w - 20;
const cy = panel.y + panel.h - close.h - 14;
ctx.fillStyle = '#212d27';
ctx.fillRect(cx, cy, close.w, close.h);
ctx.fillStyle = '#eff4f0';
ctx.font = '15px "Inter SemiBold"';
ctx.textAlign = 'center';
ctx.fillText('Bezárás', cx + close.w / 2, cy + 20);
ctx.textAlign = 'left';

// Lábléc.
ctx.fillStyle = '#98a69e';
ctx.font = '15px "Inter SemiBold"';
ctx.fillText('cs2hun.hu · 1v1 Aréna', 36, 496);

fs.writeFileSync(OUT, canvas.toBuffer('image/png'));
console.log(`${OUT} (${fs.statSync(OUT).size} bájt)`);
