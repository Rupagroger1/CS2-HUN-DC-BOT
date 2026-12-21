// A szerver logójának (Discord-szerverikon) előállítása:
//   node scripts/render-logo.js [kimeneti-mappa]
// Kimenet (alapból assets/branding/): cs2hun-logo.gif (animált, 512×512, végtelenített), cs2hun-logo.png (állókép
// 1024×1024-ben, boost nélküli szervernek és máshová) és cs2hun-icon-512.png (ugyanez 512-ben, a partnerbannerek
// márkasorához: scripts/render-banner.js, ursus-partner).
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képkockákat a @napi-rs/canvas rajzolja, a GIF-et az ImageMagick
// (`convert`) fűzi össze, ennek telepítve kell lennie. A kimenet determinisztikus.
//
// A jel a 2026. decemberi arculat „trikolór H”-ja (scripts/brand/brand.js): a szerverbanner mélyfekete alapján a ferde
// piros–fehér–zöld H, a banner sávjaihoz hasonlóan a saját színeiben derengve (2026-12-21, a tulajdonos kérése).
// Minden a 512 px-es körön belül van, mert a Discord az ikont körbe vágja.
//
// Az animáció egy hurok (LOOP_FRAMES kocka). A Discord a szerverlistán az első kockát mutatja, ezért az első és az
// utolsó kocka a teljes H:
//   - a derengés lassan erősödik és halványul (a hurok elején a legerősebb);
//   - az elején egy fénycsík fut át a H-n a penge dőlésével;
//   - a második felében a három rész egymás után felragyog (piros, fehér, zöld), mint a banner fényei.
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

// Az alap a szerverbanneré (scripts/render-brand.js, server-banner): mélyfekete, középen alig világosabb.
function background(ctx) {
  const g = ctx.createRadialGradient(S / 2, S * 0.46, 0, S / 2, S / 2, S * 0.7);
  g.addColorStop(0, '#15151a');
  g.addColorStop(1, '#040405');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
}

// A H, mint a banner sávjai: minden rész a saját színében dereng. glows: részenként a derengés ereje (0–1,5).
function glowingMark(ctx, glows) {
  const x = (S - MARK) / 2;
  for (const key of ['white', 'red', 'green']) {
    const only = { red: 0, white: 0, green: 0, [key]: 1 };
    ctx.save();
    ctx.shadowColor = COLORS[key];
    ctx.shadowBlur = 46 * glows[key];
    drawMark(ctx, x, x, MARK, { parts: only });
    ctx.shadowBlur = 18 * glows[key];
    drawMark(ctx, x, x, MARK, { parts: only });
    ctx.restore();
  }
  // A színek tisztán, a derengés fölött (a keresztléc alul, ahogy a jelben).
  drawMark(ctx, x, x, MARK);
  // Felragyogáskor a rész maga is kivilágosodik.
  for (const key of ['white', 'red', 'green']) {
    const extra = glows[key] - 1;
    if (extra <= 0.02) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(0.28, extra * 0.4);
    drawMark(ctx, x, x, MARK, { parts: { red: 0, white: 0, green: 0, [key]: 1 }, colors: { [key]: '#ffffff' } });
    ctx.restore();
  }
}

// Egy rész felragyogása a hurok t pillanatában (0–1): harang alakú dudor a középpontja körül, a részek egymás után
// (piros 0,58, fehér 0,68, zöld 0,78 körül).
function surge(t, index) {
  const d = (t - (0.58 + index * 0.1)) / 0.07;
  return Math.exp(-d * d);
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
  // A derengés lassan „lélegzik” (a hurok elején a legerősebb: az első kockát mutatja a Discord nyugalomban), a hurok
  // második felében pedig a részek egymás után felragyognak.
  const base = 0.75 + 0.25 * Math.cos(2 * Math.PI * t);
  glowingMark(ctx, { red: base + 0.75 * surge(t, 0), white: base + 0.75 * surge(t, 1), green: base + 0.75 * surge(t, 2) });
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
