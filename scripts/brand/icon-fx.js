// Az animált szerverikonok közös része (scripts/render-logo.js, scripts/render-winter.js): a háttér, a logó helye a
// képen, a hármas sorozat (torkolattűz, hátrarúgás, kirepülő hüvelyek) és a fénycsík.
//
// Az időt a hurok t értéke adja (0–1, FRAMES kocka). A Discord a szerverlistán az első kockát mutatja, ezért t = 0-n
// nincs se tűz, se hüvely, se fénycsík: a logó nyugalomban.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createCanvas } = require('@napi-rs/canvas');
const { COLORS, SLANT } = require('./brand');
const { drawSoldier, POINTS } = require('./soldier');

const S = 512; // az ikon logikai mérete
const FRAMES = 60;
const DELAY_CS = 5; // 3 mp-es hurok
// A logó 200-as négyzete a képen: minden (a torkolattűz és a hátsó lábfej is) a 512-es körön belül marad, mert a
// Discord az ikont körbe vágja.
const MARK = 420;
const OFFSET = (S - MARK) / 2;
const K = MARK / 200;
const toIcon = ([x, y]) => [OFFSET + x * K, OFFSET + y * K];

const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2);
const ramp = (t, a, b) => ease(clamp((t - a) / (b - a)));

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Az alap a szerverbanneré: mélyfekete, középen alig világosabb.
function background(ctx) {
  const g = ctx.createRadialGradient(S / 2, S * 0.46, 0, S / 2, S / 2, S * 0.7);
  g.addColorStop(0, '#15151a');
  g.addColorStop(1, '#040405');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
}

// --- Hármas sorozat ----------------------------------------------------------------------------------------------

// A lövések kockái (0,15 mp-enként), a hurok első felében.
const SHOTS = [18, 21, 24];

// A sorozat állapota a t pillanatban: a hátrarúgás (a négyzet egységeiben) és hogy épp melyik lövés villan.
function burst(t) {
  const frame = t * FRAMES;
  let recoil = 0;
  let flash = null;
  SHOTS.forEach((shot, i) => {
    const age = frame - shot;
    if (age < 0) return;
    if (age < 8) recoil -= 2.4 * Math.exp(-age / 1.3);
    if (age < 1) flash = { shot: i, size: 1 };
    else if (age < 2 && !flash) flash = { shot: i, size: 0.5 };
  });
  return { recoil, flash };
}

// Torkolattűz: lapos, csillag alakú villanás a cső előtt (arany, fehér maggal), a cső irányában megnyújtva.
function drawFlash(ctx, flash, dx) {
  if (!flash) return;
  const random = seeded(7 + flash.shot * 31);
  const [mx, my] = toIcon([POINTS.muzzle[0] + dx, POINTS.muzzle[1]]);
  const r = 15 * K * flash.size;
  const star = (outer, inner, spikes, rot) => {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = rot + (Math.PI * i) / spikes;
      const len = i % 2 ? inner : outer * (0.7 + 0.3 * random());
      // Előre (a cső irányába) hosszabb.
      const stretch = 1 + 0.7 * Math.max(0, Math.cos(a));
      ctx.lineTo(mx + r * 0.55 + Math.cos(a) * len * stretch, my + Math.sin(a) * len);
    }
    ctx.closePath();
  };
  const rot = random() * Math.PI;
  ctx.save();
  ctx.fillStyle = COLORS.gold;
  star(r, r * 0.32, 7, rot);
  ctx.fill();
  ctx.fillStyle = '#fff6dc';
  star(r * 0.55, r * 0.2, 7, rot + 0.2);
  ctx.fill();
  ctx.restore();
}

// Kirepülő hüvelyek: a hüvelykivetőtől fel, aztán le a földig, forogva.
function drawCasings(ctx, t, dx) {
  const frame = t * FRAMES;
  ctx.save();
  ctx.fillStyle = COLORS.gold;
  SHOTS.forEach((shot, i) => {
    const age = frame - shot;
    if (age < 0) return;
    const x = POINTS.ejection[0] + dx + (0.7 + 0.15 * i) * age;
    const y = POINTS.ejection[1] - 3.4 * age + 0.3 * age * age;
    if (y > 182) return;
    const [ix, iy] = toIcon([x, y]);
    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(0.9 * age + i);
    ctx.fillRect(-2.6 * K, -1 * K, 5.2 * K, 2 * K);
    ctx.restore();
  });
  ctx.restore();
}

// Fénycsík a logón (a sziluetten belül): a penge dőlésével halad át balról jobbra, a [a, b] szakaszban.
function sweepPaint(t, a = 0.64, b = 0.94) {
  const p = ramp(t, a, b);
  if (p <= 0 || p >= 1) return null;
  return (lctx) => {
    const x = -30 + p * 260;
    lctx.save();
    lctx.transform(1, 0, -SLANT, 1, SLANT * 100, 0);
    const g = lctx.createLinearGradient(x - 26, 0, x + 26, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = g;
    lctx.fillRect(x - 26, -50, 52, 300);
    lctx.restore();
  };
}

// A logó az ikonon. opts: drawSoldier opciói (dx, extra, paint), scale: a vászon nagyítása.
function soldier(ctx, scale, opts = {}) {
  drawSoldier(ctx, OFFSET, OFFSET, MARK, { pixelRatio: scale, ...opts });
}

// Egy kocka: w×h-s vászon scale-szeres felbontásban, a paint(ctx, t) rajzolja.
function frame(w, h, scale, paint, t) {
  const canvas = createCanvas(Math.round(w * scale), Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  paint(ctx, t, scale);
  return canvas;
}

// Végtelenített GIF FRAMES kockából. Közös paletta (+map) a villódzás ellen, enyhe fuzz és rétegoptimalizálás a kisebb
// fájlért. Az ImageMagick (`convert`) kell hozzá.
function writeGif(file, w, h, paint, { dither = 'FloydSteinberg' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2hun-gif-'));
  try {
    const frames = [];
    for (let i = 0; i < FRAMES; i++) {
      const f = path.join(tmp, `f${String(i).padStart(3, '0')}.png`);
      fs.writeFileSync(f, frame(w, h, 1, paint, i / FRAMES).toBuffer('image/png'));
      frames.push(f);
    }
    const palette = path.join(tmp, 'palette.png');
    // A palettához a kockák egymás alá kerülnek; az ImageMagick magasságkorlátja (16 000 px) miatt nagy képnél csak
    // minden n-edik.
    const step = Math.ceil((FRAMES * h) / 15000);
    const sample = frames.filter((_, i) => i % step === 0);
    execFileSync('convert', [...sample, '-append', '-colors', '256', '-unique-colors', palette]);
    execFileSync('convert', [
      '-delay', String(DELAY_CS), '-loop', '0', ...frames,
      '-dither', dither, '-remap', palette,
      '-fuzz', '1.5%', '-layers', 'OptimizeTransparency', file,
    ]);
    console.log(`Kész: ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = {
  frame, writeGif,
  S, FRAMES, DELAY_CS, MARK, OFFSET, K, SHOTS, toIcon, seeded, ramp,
  background, burst, drawFlash, drawCasings, sweepPaint, soldier,
};
