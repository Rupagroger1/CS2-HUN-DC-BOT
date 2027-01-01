// A gombos csapatkereső mozgó bannerei (src/assets/lfg/panel-<mód>.gif), módonként egy: `node scripts/render-lfg-panels.js [mappa]`
//
// A banner a mód felállása: annyi dőlt hely, ahány fős a csapat. Az első kocka a kész csapat (ezt látja, akinél a GIF nem indul el
// magától), ott áll 3,5 másodpercig, elhalványul, majd a helyek balról jobbra egyenként megtelnek. Más nem mozog rajta.
// Az arculat (színek, betű, dőlés) közös a hirdetés képével: src/services/lfgTheme.js. Fejlesztői gépen futtatandó (ffmpeg kell hozzá).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createCanvas } = require('@napi-rs/canvas');
const { MODES } = require('../src/services/lfgModes');
const { COLORS, SLANT, displayFont, drawFigure, drawTricolor, ensureFonts, modeColor, slantPath } = require('../src/services/lfgTheme');

const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'src', 'assets', 'lfg');
const WIDTH = 1100;
const HEIGHT = 220;
const FPS = 20;
const HOLD = 70; // a kész csapat állóképe (3,5 mp)
const FADE = 10;
const PAUSE = 6;
const STEP = 7; // két hely megtelése között
const RISE = 8; // egy hely megtelése

const ease = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

// Mennyire telt a hely az adott kockán (0–1).
function levelAt(frame, index) {
  if (frame < HOLD) return 1;
  const out = frame - HOLD;
  if (out < FADE) return 1 - ease(out / FADE);
  return ease((out - FADE - PAUSE - index * STEP) / RISE);
}

function mix(from, to, amount) {
  const parse = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const [a, b] = [parse(from), parse(to)];
  return `rgb(${a.map((value, i) => Math.round(value + (b[i] - value) * amount)).join(',')})`;
}

function drawFrame(ctx, modeKey, frame) {
  const mode = MODES[modeKey];
  const accent = modeColor(modeKey);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.text;
  ctx.font = displayFont(84);
  // Csak a mód neve, függőlegesen középen: az „5 az 5 ellen” sort a tulajdonos levetette (2027-01-01), mindenki tudja.
  ctx.fillText(mode.label.toLocaleUpperCase('hu-HU'), 36, HEIGHT / 2 + 84 * 0.35);

  drawTricolor(ctx, 490, 0, HEIGHT, 22, 12);

  // A helyek a trikolórtól a jobb szélig: minden módban ugyanakkora magasságúak.
  const top = 26;
  const height = HEIGHT - top * 2;
  const left = 628;
  const gap = 10;
  const total = WIDTH - 36 - left - SLANT * height;
  const width = (total - gap * (mode.teamSize - 1)) / mode.teamSize;
  for (let index = 0; index < mode.teamSize; index += 1) {
    const x = left + index * (width + gap);
    const level = levelAt(frame, index);
    ctx.save();
    slantPath(ctx, x, top, width, height, 6);
    ctx.fillStyle = COLORS.tile;
    ctx.fill();
    ctx.clip();
    // A szín alulról tölti fel a helyet.
    ctx.fillStyle = accent;
    ctx.fillRect(x, top + height * (1 - level), width + SLANT * height, height * level);
    ctx.restore();
    // Az alak vágása hajszálnyival tágabb, különben a hely széléből halvány csík maradna a válla körül.
    ctx.save();
    slantPath(ctx, x - 1.5, top, width + 3, height + 1.5, 6);
    ctx.clip();
    const figure = Math.min(112, width * 1.05);
    drawFigure(ctx, x + width / 2 + SLANT * figure * 0.3, top + height, figure, mix('#3a3a45', COLORS.bg, level));
    ctx.restore();
  }
}

ensureFonts();
fs.mkdirSync(OUT, { recursive: true });
for (const [modeKey, mode] of Object.entries(MODES)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lfg-panel-'));
  const frames = HOLD + FADE + PAUSE + (mode.teamSize - 1) * STEP + RISE;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  for (let frame = 0; frame < frames; frame += 1) {
    drawFrame(ctx, modeKey, frame);
    fs.writeFileSync(path.join(dir, `${String(frame).padStart(3, '0')}.png`), canvas.toBuffer('image/png'));
  }
  const output = path.join(OUT, `panel-${modeKey}.gif`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%03d.png'),
    '-filter_complex', 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', output]);
  fs.rmSync(dir, { recursive: true });
  process.stdout.write(`${path.basename(output)}: ${frames} kocka, ${Math.round(fs.statSync(output).size / 1024)} kB\n`);
}
