// SVG-k tömörítése (SVGO), a kinézet ellenőrzésével: csak akkor írja felül a fájlt, ha a kisebb változat ugyanúgy néz ki.
//
//   node scripts/quality/svg.mjs logo.svg jelveny.svg            (csak kiírja, mennyit nyerne)
//   node scripts/quality/svg.mjs --write logo.svg jelveny.svg
//
// PNG, PDF vagy EPS készítése SVG-ből: Inkscape (inkscape logo.svg -o logo.png -w 1024), vagy a claude.ai Inkscape-csatlakozója.
// A CS2 játékbeli paneljeinek SVG-ihez (game-server/workshop) ne használd: a játék rajzolója kevesebbet tud a böngészőnél.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { optimize } from 'svgo';

const { createCanvas, loadImage } = createRequire(import.meta.url)('@napi-rs/canvas');
const args = process.argv.slice(2);
const write = args.includes('--write');
const files = args.filter((arg) => arg !== '--write');
const SIZE = 512;

async function pixels(svg) {
  const canvas = createCanvas(SIZE, SIZE);
  const context = canvas.getContext('2d');
  // Középszürke alapon a fehér és a fekete rajz is látszik.
  context.fillStyle = 'rgb(128, 128, 128)';
  context.fillRect(0, 0, SIZE, SIZE);
  if (svg) context.drawImage(await loadImage(Buffer.from(svg)), 0, 0, SIZE, SIZE);
  return context.getImageData(0, 0, SIZE, SIZE).data;
}

// A legnagyobb eltérés egy képponton (0–255); üres rajznál végtelen, mert akkor nincs mit összevetni.
async function difference(before, after) {
  const [a, b, blank] = [await pixels(before), await pixels(after), await pixels('')];
  if (a.every((value, i) => value === blank[i])) return Infinity;
  return a.reduce((worst, value, i) => Math.max(worst, Math.abs(value - b[i])), 0);
}

if (!files.length) {
  console.error('Add meg az SVG-fájlokat: node scripts/quality/svg.mjs [--write] fájl.svg …');
  process.exit(1);
}
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  // Az azonosítók maradnak (CSS és <use> hivatkozhat rájuk); a viewBox-ot az SVGO 4 alapból nem törli.
  const { data } = optimize(source, { path: file, multipass: true, plugins: [{ name: 'preset-default', params: { overrides: { cleanupIds: false } } }] });
  const [from, to] = [Buffer.byteLength(source), Buffer.byteLength(data)];
  const diff = await difference(source, data);
  const good = to < from && diff <= 24;
  if (good && write) writeFileSync(file, data);
  console.log(`${file}: ${from} → ${to} bájt, ${diff === Infinity ? 'nem rajzolható ki, nem írom át' : `legnagyobb eltérés ${diff}/255${good ? '' : ', nem írom át'}`}`);
}
