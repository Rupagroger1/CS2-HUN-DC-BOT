// A szerver animált logójának (Discord-szerverikon) előállítása:
//   node scripts/render-logo.js [kimeneti-mappa]
// Kimenet (alapból assets/branding/): cs2hun-logo.gif (animált, 512×512, végtelenített) és cs2hun-logo.png
// (állókép 1024×1024-ben, a nyugalmi képkocka; boost nélküli szervernek és máshová).
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képkockákat a @napi-rs/canvas rajzolja, a GIF-et az ImageMagick
// (`convert`) fűzi össze, ennek telepítve kell lennie. A kimenet determinisztikus.
//
// A jel: célkereszt-gyűrű (négy réssel, a résekben befelé mutató jelölőkkel), benne krómhatású „CS2” felirat, alatta
// ferde piros–fehér–zöld sáv és „HUN”. Minden a 512 px-es körön belül van, mert a Discord az ikont körbe vágja.
//
// Az animáció egy hurok (LOOP_FRAMES kocka), a végén pontosan a kezdőállapotba ér vissza:
//   - a gyűrűn egy fénycsóva fut körbe, a külső szaggatott kör negyed fordulatot tesz (négyszeres szimmetria);
//   - a jelölők a hurok közepén „ráközelítenek” (befelé húzódnak), a középpont pirosan felvillan;
//   - a CS2 feliratán fénycsík söpör át.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding');
const FONT = 'Saira Condensed';
const S = 512; // logikai méret
const C = S / 2;
const LOOP_FRAMES = 60;
const FRAME_DELAY_CS = 5; // századmásodperc / kocka → 3 mp-es hurok

const RED = '#d8283c';
const WHITE = '#f3f5f9';
const GREEN = '#1f9a4f';

const RING_R = 192;
const RING_W = 15;
const GAP = 0.30; // a gyűrű réseinek fél szélessége (radián)

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// 0→1→0 a hurok [a, b] szakaszán, simán.
function pulse(t, a, b) {
  if (t <= a || t >= b) return 0;
  const u = (t - a) / (b - a);
  return Math.sin(Math.PI * u) ** 2;
}

function metal(ctx, y0, y1) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.45, '#dfe3ea');
  g.addColorStop(0.5, '#9aa3b2');
  g.addColorStop(0.62, '#c9ced8');
  g.addColorStop(1, '#f1f3f7');
  return g;
}

function background(ctx) {
  const bg = ctx.createRadialGradient(C, C - 30, 10, C, C, 360);
  bg.addColorStop(0, '#182030');
  bg.addColorStop(0.6, '#0b0f17');
  bg.addColorStop(1, '#040508');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);
}

function outerDashes(ctx, t) {
  ctx.save();
  ctx.translate(C, C);
  ctx.rotate(t * Math.PI / 2);
  ctx.strokeStyle = 'rgba(200,210,230,0.22)';
  ctx.lineWidth = 3;
  // 4 × 6 szaggatás: negyed fordulat után ugyanaz a kép.
  for (let q = 0; q < 4; q++) {
    for (let i = 0; i < 6; i++) {
      const a0 = q * Math.PI / 2 + 0.28 + i * 0.17;
      ctx.beginPath();
      ctx.arc(0, 0, 226, a0, a0 + 0.09);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function ring(ctx, t) {
  ctx.save();
  ctx.translate(C, C);
  ctx.lineCap = 'butt';
  // Árnyék és alap.
  ctx.shadowColor = 'rgba(0,0,0,0.8)';
  ctx.shadowBlur = 14;
  ctx.lineWidth = RING_W;
  ctx.strokeStyle = metal(ctx, -RING_R, RING_R);
  for (let q = 0; q < 4; q++) {
    const mid = q * Math.PI / 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(0, 0, RING_R, mid - Math.PI / 4 + GAP, mid + Math.PI / 4 - GAP);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  // Belső vékony vonal.
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(0, 0, RING_R - 22, 0, Math.PI * 2);
  ctx.stroke();
  // Körbefutó fénycsóva a gyűrűn (a rések felett nem látszik, mert a gyűrűre vágjuk).
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, RING_R + RING_W / 2, 0, Math.PI * 2);
  ctx.arc(0, 0, RING_R - RING_W / 2, 0, Math.PI * 2, true);
  ctx.clip();
  const head = -Math.PI / 2 + t * Math.PI * 2;
  const tail = 1.3;
  for (let i = 0; i < 26; i++) {
    const u = i / 26;
    ctx.strokeStyle = `rgba(255,255,255,${(0.75 * (1 - u) ** 2).toFixed(3)})`;
    ctx.lineWidth = RING_W + 2;
    ctx.beginPath();
    ctx.arc(0, 0, RING_R, head - (u + 1 / 26) * tail, head - u * tail + 0.002);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function markers(ctx, t) {
  const lock = ease(pulse(t, 0.38, 0.78) > 0 ? Math.min(1, pulse(t, 0.38, 0.78) * 1.4) : 0);
  ctx.save();
  ctx.translate(C, C);
  for (let q = 0; q < 4; q++) {
    ctx.save();
    ctx.rotate(q * Math.PI / 2);
    const inner = RING_R - 10 - lock * 14;
    const outer = RING_R + 34 - lock * 14;
    ctx.fillStyle = q === 0 ? RED : WHITE;
    if (q === 2) ctx.fillStyle = GREEN;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 6 + lock * 10;
    // Hegyes jelölő: kívül széles, befelé keskenyedik.
    ctx.beginPath();
    ctx.moveTo(-7, -outer);
    ctx.lineTo(7, -outer);
    ctx.lineTo(2.2, -inner);
    ctx.lineTo(-2.2, -inner);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  return lock;
}

function slantFill(ctx, text, x, baseline, size, skew, draw) {
  ctx.save();
  ctx.font = `${size}px "${FONT}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(x, baseline);
  ctx.transform(1, 0, skew, 1, 0, 0);
  draw(ctx);
  ctx.restore();
}

function wordmark(ctx, t, lock) {
  const size = 176;
  const base = 292;
  const skew = -0.14;
  // Mélységet adó sötét kontúr és árnyék.
  slantFill(ctx, 'CS2', C, base, size, skew, (c) => {
    c.shadowColor = 'rgba(0,0,0,0.9)';
    c.shadowBlur = 18;
    c.shadowOffsetY = 5;
    c.lineJoin = 'round';
    c.lineWidth = 8;
    c.strokeStyle = '#05070b';
    c.strokeText('CS2', 0, 0);
    c.shadowColor = 'transparent';
    c.fillStyle = metal(c, -size * 0.72, 0);
    c.fillText('CS2', 0, 0);
  });
  // Fénycsík: a felirat alakjára vágva, balról jobbra (a hurok első harmadában).
  const sweep = Math.min(1, Math.max(0, (t - 0.02) / 0.34));
  if (sweep > 0 && sweep < 1) {
    const layer = createCanvas(S * 2, S * 2);
    const lx = layer.getContext('2d');
    lx.scale(2, 2);
    slantFill(lx, 'CS2', C, base, size, skew, (c) => { c.fillStyle = '#fff'; c.fillText('CS2', 0, 0); });
    lx.globalCompositeOperation = 'source-in';
    const cx = -60 + sweep * (S + 120);
    const g = lx.createLinearGradient(cx - 50, 0, cx + 50, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lx.save();
    lx.translate(cx, C);
    lx.transform(1, 0, -0.45, 1, 0, 0);
    lx.translate(-cx, -C);
    lx.fillStyle = g;
    lx.fillRect(0, 0, S, S);
    lx.restore();
    ctx.drawImage(layer, 0, 0, S, S);
  }
  // Trikolór sáv: három ferde paralelogramma.
  const barY = 314, barH = 13, segW = 56, gap = 6, slant = 7;
  const total = segW * 3 + gap * 2;
  let x = C - total / 2;
  for (const col of [RED, WHITE, GREEN]) {
    ctx.save();
    ctx.fillStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 4 + lock * 8;
    ctx.beginPath();
    ctx.moveTo(x + slant, barY);
    ctx.lineTo(x + segW + slant, barY);
    ctx.lineTo(x + segW, barY + barH);
    ctx.lineTo(x, barY + barH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    x += segW + gap;
  }
  // HUN.
  slantFill(ctx, 'HUN', C, 386, 64, skew, (c) => {
    c.letterSpacing = '14px';
    c.shadowColor = 'rgba(0,0,0,0.85)';
    c.shadowBlur = 10;
    c.fillStyle = WHITE;
    // A betűköz a jobb oldalra is kerül: fél közzel balra tolva lesz középen.
    c.fillText('HUN', 7, 0);
  });
}

function centerFlash(ctx, lock) {
  if (lock <= 0.01) return;
  // Felvillanás a gyűrű belsejében: piros fényudvar a HUN és a sáv mögött nem zavar, mert halvány.
  const g = ctx.createRadialGradient(C, C, 0, C, C, RING_R - 20);
  g.addColorStop(0, `rgba(216,40,60,${(0.22 * lock).toFixed(3)})`);
  g.addColorStop(1, 'rgba(216,40,60,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
}

function drawFrame(scale, t) {
  const canvas = createCanvas(S * scale, S * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  background(ctx);
  outerDashes(ctx, t);
  const lockPreview = pulse(t, 0.38, 0.78) > 0 ? ease(Math.min(1, pulse(t, 0.38, 0.78) * 1.4)) : 0;
  centerFlash(ctx, lockPreview);
  ring(ctx, t);
  const lock = markers(ctx, t);
  wordmark(ctx, t, lock);
  return canvas;
}

(function main() {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), FONT);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Állókép: nyugalmi állapot (a fénycsóva a bal felső negyedben, felvillanás nélkül).
  const still = drawFrame(2, 0.9);
  fs.writeFileSync(path.join(OUT_DIR, 'cs2hun-logo.png'), still.toBuffer('image/png'));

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
    console.log(`Kész: ${path.relative(process.cwd(), gif)} (${kb} KB, ${LOOP_FRAMES} kocka), ${path.relative(process.cwd(), path.join(OUT_DIR, 'cs2hun-logo.png'))}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
