// A szerver logójának (Discord-szerverikon) előállítása:
//   node scripts/render-logo.js [kimeneti-mappa]
// Kimenet (alapból assets/branding/): cs2hun-logo.gif (animált, 512×512, végtelenített), cs2hun-logo.png (állókép
// 1024×1024-ben, boost nélküli szervernek és máshová) és cs2hun-icon-512.png (ugyanez 512-ben, a partnerbannerek
// márkasorához: scripts/render-banner.js, ursus-partner).
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képkockákat a @napi-rs/canvas rajzolja, a GIF-et az ImageMagick
// (`convert`) fűzi össze, ennek telepítve kell lennie. A kimenet determinisztikus.
//
// A jel a 2026. decemberi arculat „trikolór H”-ja (scripts/brand/brand.js): sötét alapon a ferde piros–fehér–zöld H.
// Minden a 512 px-es körön belül van, mert a Discord az ikont körbe vágja.
//
// Az animáció egy hurok (LOOP_FRAMES kocka). A Discord a szerverlistán az első kockát mutatja, ezért az első és az
// utolsó kocka a teljes H:
//   - az elején egy fénycsík fut át a H-n a penge dőlésével;
//   - a közepén a három sáv egymás után kiúszik, majd ugyanabban a sorrendben visszaúszik (piros felülről, fehér
//     balról, zöld alulról), és a H visszaáll.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createCanvas } = require('@napi-rs/canvas');
const { ASSET_DIR, COLORS, SLANT, drawMark, registerFonts } = require('./brand/brand');

const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding');
const S = 512; // logikai méret
const LOOP_FRAMES = 60;
const FRAME_DELAY_CS = 5; // századmásodperc / kocka → 3 mp-es hurok
const MARK = 430; // a jel 200-as négyzetének mérete a 512-es képen (a H kb. 260 px magas)

const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2);
// 0 → 1 a [a, b] szakaszon, simítva.
const ramp = (t, a, b) => ease(clamp((t - a) / (b - a)));

function background(ctx) {
  const g = ctx.createRadialGradient(S / 2, S * 0.45, 0, S / 2, S / 2, S * 0.62);
  g.addColorStop(0, '#1b1b21');
  g.addColorStop(1, COLORS.bg);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  // Halvány pontrács, ahogy a weboldal Community-felén.
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let y = 16; y < S; y += 32) for (let x = 16; x < S; x += 32) ctx.fillRect(x - 1, y - 1, 2, 2);
}

// Egy sáv láthatósága a hurok t pillanatában: kiúszás 0,50–0,62, visszaúszás 0,66–0,90, egymás után.
function part(t, index) {
  const out = ramp(t, 0.5 + index * 0.03, 0.56 + index * 0.03);
  const back = ramp(t, 0.66 + index * 0.07, 0.8 + index * 0.07);
  return t < 0.63 ? 1 - out : back;
}

function sweep(ctx, t, scale) {
  const p = ramp(t, 0.08, 0.36);
  if (p <= 0 || p >= 1) return;
  // A fénycsík csak a H-ra kerül: külön rétegen a H, rajta a csík source-atop módban.
  const layer = createCanvas(S * scale, S * scale);
  const lctx = layer.getContext('2d');
  lctx.scale(scale, scale);
  drawMark(lctx, (S - MARK) / 2, (S - MARK) / 2, MARK, { colors: { red: '#fff', white: '#fff', green: '#fff' } });
  lctx.globalCompositeOperation = 'source-in';
  const x = -80 + p * (S + 160);
  const g = lctx.createLinearGradient(x - 60, 0, x + 60, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  lctx.setTransform(scale, 0, -SLANT * scale, scale, SLANT * scale * S, 0);
  lctx.fillStyle = g;
  lctx.fillRect(-S, 0, S * 3, S);
  ctx.drawImage(layer, 0, 0, S, S);
}

function drawFrame(scale, t) {
  const canvas = createCanvas(S * scale, S * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  background(ctx);
  const parts = { red: part(t, 0), white: part(t, 1), green: part(t, 2) };
  drawMark(ctx, (S - MARK) / 2, (S - MARK) / 2, MARK, { parts });
  sweep(ctx, t, scale);
  return canvas;
}

(function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Állókép: a teljes H, fénycsík nélkül.
  fs.writeFileSync(path.join(OUT_DIR, 'cs2hun-logo.png'), drawFrame(2, 0).toBuffer('image/png'));
  fs.writeFileSync(path.join(OUT_DIR, 'cs2hun-icon-512.png'), drawFrame(1, 0).toBuffer('image/png'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-logo-'));
  try {
    const frames = [];
    for (let i = 0; i < LOOP_FRAMES; i++) {
      const f = path.join(tmp, `f${String(i).padStart(3, '0')}.png`);
      fs.writeFileSync(f, drawFrame(1, i / LOOP_FRAMES).toBuffer('image/png'));
      frames.push(f);
    }
    const gif = path.join(OUT_DIR, 'cs2hun-logo.gif');
    // Közös paletta (+map) a villódzás ellen, enyhe fuzz és rétegoptimalizálás a kisebb fájlért.
    const palette = path.join(tmp, 'palette.png');
    execFileSync('convert', [...frames, '-append', '-colors', '256', '-unique-colors', palette]);
    execFileSync('convert', [
      '-delay', String(FRAME_DELAY_CS), '-loop', '0', ...frames,
      '-dither', 'FloydSteinberg', '-remap', palette,
      '-fuzz', '1.5%', '-layers', 'OptimizeTransparency', gif,
    ]);
    const kb = Math.round(fs.statSync(gif).size / 1024);
    console.log(`Kész: ${path.relative(process.cwd(), gif)} (${kb} KB, ${LOOP_FRAMES} kocka), cs2hun-logo.png, cs2hun-icon-512.png`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
