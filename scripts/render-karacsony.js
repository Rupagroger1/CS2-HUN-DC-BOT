// Karácsonyi GIF a bejelentésekhez: assets/branding/winter/karacsony-bejelentes.gif (960×540, 8 mp, végtelenített).
// A fa a CS2 HUN tulipán jeléből épül (fejjel lefelé fordított markolatok), a tetején a rendes jel világít. A fa alatti,
// szalaggal átkötött C4-be beíródik a 7355608, és minden számjegy egy emeletet gyújt fel. Az első kocka a teljesen
// kivilágított kép, így ott is jól néz ki, ahol a GIF nem játszódik le magától.
//
// Futtatás: node scripts/render-karacsony.js [csak-ez-a-másodperc]   (Playwright és ffmpeg kell hozzá)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets/branding/winter/karacsony-bejelentes.gif');
const FPS = 20;
const SECONDS = 8;
const read = (file, enc) => fs.readFileSync(path.join(ROOT, 'assets', file), enc);
const svgPaths = (file) => [...read(file, 'utf8').matchAll(/<path[^>]*>/g)].map(([tag]) => ({
  fill: tag.match(/fill="([^"]+)"/)[1], d: tag.match(/ d="([^"]+)"/)[1],
}));

function scene({ mark, word, T }) {
  const W = 1920, H = 1080;
  const cv = document.querySelector('canvas');
  const c = cv.getContext('2d');
  const layer = (draw) => {
    const el = document.createElement('canvas'); el.width = W; el.height = H;
    const x = el.getContext('2d'); draw(x, el); return el;
  };
  let seed = 24;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const smooth = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };

  // A jel részei és befoglaló méretük
  const box = (d) => {
    const n = d.match(/-?\d+(\.\d+)?/g).map(Number); let a = [1e9, 1e9, -1e9, -1e9];
    for (let i = 0; i + 1 < n.length; i += 2) a = [Math.min(a[0], n[i]), Math.min(a[1], n[i + 1]), Math.max(a[2], n[i]), Math.max(a[3], n[i + 1])];
    return a;
  };
  const parts = mark.map((m) => ({ ...m, p: new Path2D(m.d), b: box(m.d) })).sort((a, b) => a.b[0] - b.b[0]);
  const mb = [Math.min(...parts.map((p) => p.b[0])), Math.min(...parts.map((p) => p.b[1])), Math.max(...parts.map((p) => p.b[2])), Math.max(...parts.map((p) => p.b[3]))];
  const mw = mb[2] - mb[0], mh = mb[3] - mb[1], mcx = (mb[0] + mb[2]) / 2;
  const outer = (part) => new Path2D(part.d.split(/(?=M)/)[0]);

  // --- Fa: 6 emelet, alulról felfelé gyullad ---
  const CX = 1480;
  const TIERS = 6;
  const tiers = Array.from({ length: TIERS }, (_, i) => {
    const w = 610 - i * 82; // i = 0 a legalsó
    return { w, h: w * 0.56, top: 566 - i * 74 };
  });
  const drawTier = (x, i, lit) => {
    const { w, h, top } = tiers[i];
    x.save();
    x.translate(CX, top); x.scale(w / mw, -h / mh); x.translate(-mcx, -mb[3]);
    for (const k of [1, 0, 2]) {
      const part = parts[k];
      const g = x.createLinearGradient(0, mb[3], 0, mb[1]);
      if (lit) { g.addColorStop(0, '#0a5a38'); g.addColorStop(1, k === 1 ? '#0d7a4a' : '#16a865'); }
      else { g.addColorStop(0, '#08251f'); g.addColorStop(1, k === 1 ? '#0b362b' : '#0f4a38'); }
      x.shadowColor = 'rgba(0,8,10,.6)'; x.shadowBlur = 22; x.shadowOffsetY = 8;
      x.fillStyle = g; x.fill(outer(part));
      x.shadowColor = 'transparent';
      if (k !== 1) {
        // A markolat kivágásai a fa lámpái
        const holes = part.d.split(/(?=M)/).slice(1);
        holes.forEach((d, j) => {
          const color = ['#ffd27a', '#ff4b5f', '#fff4dc'][(j + i + (k === 2 ? 1 : 0)) % 3];
          x.fillStyle = lit ? color : '#061512';
          if (lit) { x.shadowColor = color; x.shadowBlur = 34; }
          const p = new Path2D(d); x.fill(p); if (lit) { x.fill(p); }
          x.shadowColor = 'transparent';
        });
      }
    }
    x.restore();
  };
  const tierLayers = tiers.map((_, i) => [false, true].map((lit) => layer((x) => drawTier(x, i, lit))));
  // Hó az ágakon: a felfelé néző élek
  const snowOn = (src, depth, color, dx = 0) => layer((x) => {
    x.drawImage(src, 0, 0); x.globalCompositeOperation = 'destination-out'; x.drawImage(src, dx, depth);
    x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, W, H);
  });
  const tierShape = tiers.map((t) => layer((x) => {
    x.translate(CX, t.top); x.scale(t.w / mw, -t.h / mh); x.translate(-mcx, -mb[3]);
    parts.forEach((p) => x.fill(outer(p)));
  }));
  const tierSnow = tierShape.map((s) => snowOn(s, 9, '#eaf4ff'));
  const trunk = layer((x) => { x.fillStyle = '#2a1c18'; x.fillRect(CX - 28, 780, 56, 160); });

  const TOP = { w: 178, y: 28 };
  const topper = [false, true].map((lit) => layer((x) => {
    const s = TOP.w / mw;
    x.translate(CX, TOP.y); x.scale(s, s); x.translate(-mcx, -mb[1]);
    for (const p of parts) {
      if (lit) { x.shadowColor = p.fill; x.shadowBlur = 40; }
      x.globalAlpha = lit ? 1 : 0.35; x.fillStyle = p.fill; x.fill(p.p, 'evenodd');
    }
  }));

  // --- Háttér ---
  const sky = layer((x) => {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#070b16'); g.addColorStop(0.75, '#14233d'); g.addColorStop(1, '#1b2f4e');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    [['#13233b', 850, 150, 74], ['#0d192c', 905, 210, 104]].forEach(([col, base, hh, step]) => {
      x.fillStyle = col;
      for (let px = -40; px < W + 60; px += step * (0.6 + rnd() * 0.5)) {
        const h = hh * (0.55 + rnd() * 0.6), w = h * 0.42;
        for (let k = 0; k < 3; k++) {
          x.beginPath(); x.moveTo(px, base - h + k * h * 0.2);
          x.lineTo(px + w * (0.55 + k * 0.22), base - h * (0.5 - k * 0.22)); x.lineTo(px - w * (0.55 + k * 0.22), base - h * (0.5 - k * 0.22)); x.fill();
        }
        x.fillRect(px - 5, base - h * 0.2, 10, h);
      }
      x.fillRect(0, base - 34, W, H - base + 34);
    });
  });
  const ground = layer((x) => {
    const g = x.createLinearGradient(0, 860, 0, H); g.addColorStop(0, '#c9dcf2'); g.addColorStop(1, '#6f8db4');
    x.fillStyle = g; x.beginPath(); x.moveTo(0, 975);
    x.bezierCurveTo(420, 915, 760, 985, 1080, 925); x.bezierCurveTo(1330, 880, 1600, 890, W, 960);
    x.lineTo(W, H); x.lineTo(0, H); x.fill();
  });
  const glow = layer((x) => {
    let g = x.createRadialGradient(CX, 470, 40, CX, 470, 760);
    g.addColorStop(0, 'rgba(255,190,105,.42)'); g.addColorStop(0.45, 'rgba(255,140,80,.14)'); g.addColorStop(1, 'rgba(255,120,80,0)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  });
  const groundGlow = layer((x) => {
    x.drawImage(ground, 0, 0); x.globalCompositeOperation = 'source-in';
    x.setTransform(1, 0, 0, 0.2, 0, 940 * 0.8);
    const g = x.createRadialGradient(CX, 940, 20, CX, 940, 620);
    g.addColorStop(0, 'rgba(255,196,110,.85)'); g.addColorStop(1, 'rgba(255,170,90,0)');
    x.fillStyle = g; x.fillRect(0, -4000, W, 9000);
  });

  // --- Felirat ---
  const WB = { x: 112, y: 188, w: 560 };
  const wordLayer = layer((x) => {
    x.translate(WB.x, WB.y); x.scale(WB.w / 441, WB.w / 441);
    for (const p of word) { x.fillStyle = p.fill; x.fill(new Path2D(p.d), 'evenodd'); }
  });
  const SLANT = 0.2;
  const textShape = layer((x) => {
    x.font = '900 192px Saira'; x.textBaseline = 'alphabetic';
    for (const [str, y, col] of [['BOLDOG', 530, '#f3f6fb'], ['KARÁCSONYT!', 736, '#e3223f']]) {
      x.setTransform(1, 0, -SLANT, 1, 104, y); x.fillStyle = col; x.fillText(str, 0, 0);
    }
  });
  const textSnow = snowOn(textShape, 14, '#ffffff', -14 * SLANT);
  const text = layer((x) => {
    x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 26; x.shadowOffsetY = 10; x.drawImage(textShape, 0, 0);
    x.shadowColor = 'transparent';
    // Lefelé sötétedő árnyalat, hogy a hósapka a fehér soron is látszódjon
    const shade = layer((s) => {
      s.drawImage(textShape, 0, 0); s.globalCompositeOperation = 'source-in';
      for (const [a, b] of [[380, 535], [570, 740]]) {
        const g = s.createLinearGradient(0, a, 0, b); g.addColorStop(0, 'rgba(40,70,120,.34)'); g.addColorStop(1, 'rgba(20,30,70,.12)');
        s.fillStyle = g; s.save(); s.beginPath(); s.rect(0, a - 20, W, b - a + 40); s.clip(); s.globalCompositeOperation = 'source-atop'; s.fillRect(0, a - 20, W, b - a + 40); s.restore();
      }
      s.globalCompositeOperation = 'destination-in'; s.drawImage(textShape, 0, 0);
    });
    x.drawImage(shade, 0, 0);
    x.shadowColor = 'rgba(20,40,80,.45)'; x.shadowBlur = 5; x.shadowOffsetY = 4; x.drawImage(textSnow, 0, -4);
  });
  const textMask = layer((x) => { x.drawImage(textShape, 0, 0); x.drawImage(wordLayer, 0, 0); });

  // --- C4 ajándék ---
  const B = { x: 1010, y: 800, w: 330, h: 190 };
  const rr = (x, a, b, w, h, r, f) => { x.fillStyle = f; x.beginPath(); x.roundRect(a, b, w, h, r); x.fill(); };
  const bomb = layer((x) => {
    const { x: bx, y: by, w, h } = B;
    x.shadowColor = 'rgba(10,25,55,.7)'; x.shadowBlur = 30; x.shadowOffsetY = 12;
    rr(x, bx, by, w, h, 16, '#39352c'); x.shadowColor = 'transparent';
    for (let i = 0; i < 4; i++) { // robbanórudak
      const g = x.createLinearGradient(0, by + 8 + i * 44, 0, by + 50 + i * 44);
      g.addColorStop(0, '#d8c08e'); g.addColorStop(1, '#8d7446'); rr(x, bx + 8, by + 9 + i * 44, w - 16, 40, 12, g);
    }
    rr(x, bx + 26, by + 18, w - 52, h - 36, 12, '#1b1f27'); rr(x, bx + 38, by + 30, w - 76, 74, 8, '#07130c');
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) if (i < 2 || i > 3) rr(x, bx + 42 + i * 42, by + 116 + j * 26, 32, 19, 4, '#4b5362');
    rr(x, bx + w / 2 - 17, by + 104, 34, h - 104, 0, '#e3223f'); // szalag
    rr(x, bx + w / 2 - 17, by, 34, 30, 0, '#e3223f');
    x.fillStyle = '#e3223f'; x.strokeStyle = '#8d1026'; x.lineWidth = 6;
    for (const s of [-1, 1]) {
      x.beginPath(); x.moveTo(bx + w / 2, by + 2);
      x.bezierCurveTo(bx + w / 2 + s * 30, by - 74, bx + w / 2 + s * 122, by - 66, bx + w / 2 + s * 96, by - 14);
      x.bezierCurveTo(bx + w / 2 + s * 84, by + 12, bx + w / 2 + s * 40, by + 8, bx + w / 2, by + 2); x.fill(); x.stroke();
    }
    rr(x, bx + w / 2 - 21, by - 22, 42, 38, 11, '#ff4059');
    // Hókupac a doboz előtt, hogy ne lebegjen
    x.filter = 'blur(5px)'; x.fillStyle = '#b3cae6'; x.beginPath(); x.ellipse(bx + w / 2, by + h + 12, w / 2 + 34, 20, 0, 0, 7); x.fill(); x.filter = 'none';
  });

  // --- Hó: egész számú körbefordulás a hurok alatt ---
  const flakes = Array.from({ length: 120 }, (_, i) => ({
    x: rnd() * W, y: rnd() * (H + 40), r: i < 92 ? 2.4 + rnd() * 2.8 : 5.5 + rnd() * 4, k: i < 92 ? 1 : 2, a: 0.45 + rnd() * 0.5,
    s: 12 + rnd() * 26, n: 1 + Math.floor(rnd() * 2), p: rnd() * 6.28,
  }));

  const CODE = '7355608', OFF = 3.4, T0 = 3.95, STEP = 0.3, BOOM = T0 + 6 * STEP;
  // Egy lámpacsoport fényereje: a hurok elején ég, 3,4 mp-nél kialszik, aztán a saját számjegyénél felgyullad
  const level = (t, i) => {
    const on = T0 + i * STEP;
    if (t < OFF) return 1;
    if (t < on) return t < OFF + 0.1 ? 0.25 : t < OFF + 0.2 ? 0.7 : 0;
    return smooth((t - on) / 0.15);
  };
  window.frame = (t) => {
    const lv = Array.from({ length: 7 }, (_, i) => level(t, i));
    const all = lv.reduce((a, b) => a + b) / 7;
    const full = lv[6];
    const flash = t >= BOOM ? Math.exp(-(t - BOOM) * 3.2) : 0;
    const put = (img, a = 1) => { if (a > 0.004) { c.globalAlpha = Math.min(1, a); c.drawImage(img, 0, 0); c.globalAlpha = 1; } };
    put(sky); c.globalCompositeOperation = 'lighter'; put(glow, all * 0.85 + flash * 0.6); c.globalCompositeOperation = 'source-over';
    put(ground); put(groundGlow, all * 0.8); put(trunk);
    for (let i = 0; i < TIERS; i++) {
      const tw = lv[i] * (0.9 + 0.1 * Math.cos((t / T) * 6.2832 * 4 + i * 2.1));
      put(tierLayers[i][0]); put(tierLayers[i][1], tw); put(tierSnow[i], 0.5 + 0.45 * lv[i]);
    }
    put(topper[0]); put(topper[1], full);
    if (t >= BOOM && t < BOOM + 0.9) { // lökéshullám a csúcsdíszből
      const q = (t - BOOM) / 0.9; c.strokeStyle = `rgba(255,226,170,${0.55 * (1 - q)})`; c.lineWidth = 14 * (1 - q) + 2;
      c.beginPath(); c.arc(CX, 130, 60 + 900 * smooth(q), 0, 7); c.stroke();
    }
    // felirat: lekapcsolt fényeknél halványabb, de végig olvasható
    c.filter = `brightness(${0.55 + 0.45 * full + flash * 0.25})`; put(wordLayer); put(text); c.filter = 'none';
    const sw = t >= BOOM ? (t - BOOM) / 1.1 : -1; // csillanás a feliraton
    if (sw > 0 && sw < 1) {
      put(layer((x) => {
        x.drawImage(textMask, 0, 0); x.globalCompositeOperation = 'source-in';
        const px = -200 + sw * 1500, g = x.createLinearGradient(px - 130, 0, px + 130, 50);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,250,225,.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      }));
    }
    put(bomb);
    const typed = t < OFF ? 7 : t < T0 ? 0 : Math.min(7, Math.floor((t - T0) / STEP + 1e-6) + 1);
    const done = typed === 7;
    c.font = '900 68px Saira'; c.textAlign = 'left'; c.textBaseline = 'middle';
    const lcd = done ? '#6dff9c' : '#ff5a4d';
    c.fillStyle = lcd; c.shadowColor = lcd; c.shadowBlur = 16;
    [...CODE].forEach((ch, i) => { c.textAlign = 'center'; c.globalAlpha = i < typed ? 1 : 0.22; c.fillText(i < typed ? ch : '*', B.x + 63 + i * 34, B.y + (i < typed ? 70 : 82)); });
    c.globalAlpha = 1; c.shadowBlur = 0; c.textAlign = 'left';
    for (const f of flakes) {
      const y = ((f.y + (f.k * (H + 40) * t) / T) % (H + 40)) - 20;
      c.fillStyle = `rgba(240,247,255,${f.a})`;
      c.beginPath(); c.arc(f.x + Math.sin((t / T) * 6.2832 * f.n + f.p) * f.s, y, f.r, 0, 7); c.fill();
    }
  };
}

(async () => {
  const only = process.argv.slice(2).map(Number);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'karacsony-'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(`<style>@font-face{font-family:Saira;font-weight:900;src:url(data:font/ttf;base64,${read('fonts/SairaCondensed-Black.ttf', 'base64')})}
    body{margin:0}canvas{display:block}</style><canvas width="1920" height="1080"></canvas>`);
  await page.evaluate(() => document.fonts.load('900 72px Saira'));
  await page.evaluate(scene, { mark: svgPaths('branding/tulipan/logo/jel.svg'), word: svgPaths('branding/tulipan/logo/felirat.svg'), T: SECONDS });
  const times = only.length ? only : Array.from({ length: FPS * SECONDS }, (_, i) => i / FPS);
  for (const [i, t] of times.entries()) {
    const url = await page.evaluate((s) => { window.frame(s); return document.querySelector('canvas').toDataURL('image/png'); }, t);
    fs.writeFileSync(path.join(tmp, `${String(i).padStart(3, '0')}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  await browser.close();
  if (only.length) { console.log(tmp); return; }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(tmp, '%03d.png'), '-filter_complex',
    '[0]scale=960:540:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
    '-loop', '0', OUT]);
  fs.rmSync(tmp, { recursive: true });
  console.log(OUT, `${(fs.statSync(OUT).size / 1048576).toFixed(1)} MB`);
})();
