// A weboldal (website/) hero-képeinek előállítása: `node scripts/render-web-art.js [og]`
// Az „og” argumentummal csak a megosztási kép (og.jpg) íródik ki, a hero rétegei nem.
// Fejlesztői gépen futtatandó, nem a szerveren. Forrásai az assets/branding/cs2/web mappában vannak
// (scripts/prepare-web-agents.py készíti a hivatalos CS2 Steam-képernyőképekből). A kimenet determinisztikus
// (rögzített véletlenmagok).
//
// „Tűz kontra energia”: tükrözött Inferno-fal két rácsos ablakkal, lila köd középen, balra valódi tűz (a robbanás
// lángjai színkulccsal kiemelve), jobbra ugyanez kékre forgatva villámokkal és fénycsíkokkal. Az ügynökök külön
// rétegek, hogy az oldalon térhatással (parallax) mozoghassanak; a megosztási kép mindent egyben mutat, középen a
// „COUNTER-STRIKE 2 HUNGARY” felirattal.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'branding', 'cs2', 'web');
const OUT = path.join(ROOT, 'website', 'public', 'img');
const FONT = 'Saira Condensed';
const ONLY = process.argv[2] ?? null;

const W = 2560;
const H = 1280;
const PAGE_BG = '#0b0816';

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function canvas(width, height) {
  const c = createCanvas(width, height);
  return [c, c.getContext('2d')];
}

function linear(ctx, x0, y0, x1, y1, stops) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function radial(ctx, x, y, r, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function paint(ctx, style, mode = 'source-over', alpha = 1) {
  ctx.save();
  ctx.globalCompositeOperation = mode;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = style;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

// Simított értékzaj több oktávban (0..1), kis felbontáson; a köd textúrájához.
function noiseField(width, height, seed, octaves = 5) {
  const random = seeded(seed);
  const field = new Float32Array(width * height);
  let amplitude = 1;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const cells = 3 * 2 ** octave;
    const gw = cells + 2;
    const gh = Math.ceil(cells * height / width) + 2;
    const grid = Float32Array.from({ length: gw * gh }, () => random());
    for (let y = 0; y < height; y += 1) {
      const gy = (y / height) * (gh - 2);
      const y0 = Math.floor(gy);
      const ty = gy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < width; x += 1) {
        const gx = (x / width) * (gw - 2);
        const x0 = Math.floor(gx);
        const tx = gx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = grid[y0 * gw + x0];
        const b = grid[y0 * gw + x0 + 1];
        const c = grid[(y0 + 1) * gw + x0];
        const d = grid[(y0 + 1) * gw + x0 + 1];
        field[y * width + x] += amplitude * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
    total += amplitude;
    amplitude *= 0.55;
  }
  for (let i = 0; i < field.length; i += 1) field[i] /= total;
  return field;
}

// Ködréteg a megadott színnel: a zaj kontrasztosítva, csak a sűrűbb részek látszanak.
function smokeLayer(color, seed, threshold = 0.45) {
  const nw = 640;
  const nh = 320;
  const field = noiseField(nw, nh, seed);
  const [small, sctx] = canvas(nw, nh);
  const image = sctx.createImageData(nw, nh);
  const [r, g, b] = color;
  for (let i = 0; i < field.length; i += 1) {
    const v = Math.max(0, Math.min(1, (field[i] - threshold) / (1 - threshold)));
    image.data[i * 4] = r;
    image.data[i * 4 + 1] = g;
    image.data[i * 4 + 2] = b;
    image.data[i * 4 + 3] = Math.round(255 * v ** 1.4);
  }
  sctx.putImageData(image, 0, 0);
  const [layer, lctx] = canvas(W, H);
  lctx.imageSmoothingQuality = 'high';
  lctx.filter = 'blur(6px)';
  lctx.drawImage(small, 0, 0, W, H);
  return layer;
}

// A robbanás lángjai átlátszó háttéren: ami narancs/sárga és világos, az marad; az ég (kék) és a beton (szürke) eltűnik.
async function keyedFire() {
  const image = await loadImage(fs.readFileSync(path.join(SRC, 'robbanas-tuz.jpg')));
  const [c, ctx] = canvas(image.width, image.height);
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  const smoothstep = (a, b, v) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < c.height; y += 1) {
    // A forrásképen a láng a kép tetejéig ér, alul beton van: mindkét szélen lágyan elfogy.
    const vertical = smoothstep(0, c.height * 0.2, y) * (1 - smoothstep(c.height * 0.72, c.height * 0.9, y));
    for (let x = 0; x < c.width; x += 1) {
      const i = (y * c.width + x) * 4;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const warm = Math.max(0, Math.min(1, (r - b - 35) / 90));
      const lit = Math.max(0, Math.min(1, (g - 70) / 70));
      // Lágy ellipszis-maszk, hogy a láng széle ne legyen egyenes.
      const dx = (x - c.width * 0.52) / (c.width * 0.5);
      const dy = (y - c.height * 0.48) / (c.height * 0.52);
      const edge = 1 - smoothstep(0.62, 1, Math.hypot(dx, dy));
      px[i + 3] = Math.round(255 * warm * lit * vertical * edge);
    }
  }
  // A „TENUTA” felirat (vörös tábla) a láng mellett: ki kell maradnia. Lágy széllel, különben a kivágás helye
  // éles sötét téglalapként látszana a lángban.
  const sign = { x0: 200, x1: 440, y0: 520, y1: 610, feather: 50 };
  for (let y = sign.y0 - sign.feather; y < sign.y1 + sign.feather; y += 1) {
    for (let x = sign.x0 - sign.feather; x < sign.x1 + sign.feather; x += 1) {
      const dx = Math.max(sign.x0 - x, 0, x - sign.x1);
      const dy = Math.max(sign.y0 - y, 0, y - sign.y1);
      const keep = smoothstep(0, sign.feather, Math.hypot(dx, dy));
      const i = (y * c.width + x) * 4 + 3;
      px[i] = Math.round(px[i] * keep);
    }
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

// A tűz átszínezése: kék-cián energia (R és B csere, a zöld kicsit vissza).
function recolorFire(source, mapper) {
  const [c, ctx] = canvas(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = mapper(px[i], px[i + 1], px[i + 2]);
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

// Villám középpont-eltolásos felbontással, ágakkal; fényes mag, kék ragyogás.
function drawBolt(ctx, x0, y0, x1, y1, random, { width = 3, color = '#7fd4ff', depth = 0 } = {}) {
  const points = [[x0, y0], [x1, y1]];
  let displacement = Math.hypot(x1 - x0, y1 - y0) * 0.18;
  for (let pass = 0; pass < 7; pass += 1) {
    for (let i = points.length - 1; i > 0; i -= 1) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const offset = (random() - 0.5) * displacement;
      points.splice(i, 0, [(ax + bx) / 2 + (-(by - ay) / len) * offset, (ay + by) / 2 + ((bx - ax) / len) * offset]);
    }
    displacement *= 0.55;
  }
  const stroke = (lineWidth, style, blurPx, alpha) => {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = style;
    if (blurPx) ctx.filter = `blur(${blurPx}px)`;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.restore();
  };
  stroke(width * 9, color, 18, 0.45);
  stroke(width * 3, color, 4, 0.8);
  stroke(width, '#ffffff', 0, 1);
  if (depth < 2) {
    for (let i = 0; i < 3; i += 1) {
      const [sx, sy] = points[Math.floor(points.length * (0.2 + random() * 0.6))];
      const angle = Math.atan2(y1 - y0, x1 - x0) + (random() - 0.5) * 1.6;
      const length = Math.hypot(x1 - x0, y1 - y0) * (0.25 + random() * 0.3);
      drawBolt(ctx, sx, sy, sx + Math.cos(angle) * length, sy + Math.sin(angle) * length, random, {
        width: width * 0.55, color, depth: depth + 1,
      });
    }
  }
}

// Szikrák és parázs: rövid, elmosott csíkok és pontok saját fénnyel.
function drawSparks(ctx, { count, area, colors, seed, streak = 0.5 }) {
  const random = seeded(seed);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i += 1) {
    const x = area.x + random() * area.w;
    const y = area.y + random() * area.h;
    const size = 1 + random() ** 3 * 4;
    const color = colors[Math.floor(random() * colors.length)];
    ctx.globalAlpha = 0.35 + random() * 0.65;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10 + size * 3;
    if (random() < streak) {
      const angle = -Math.PI / 2 + (random() - 0.5) * 1.4;
      const length = 10 + random() * 40;
      ctx.lineWidth = size * 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// A tükrözött fal: a bal fél az eredeti, a jobb a tükörképe, így két rácsos ablak kerül szimmetrikusan két oldalra.
async function drawWall(ctx) {
  const wall = await loadImage(fs.readFileSync(path.join(SRC, 'inferno-fal.jpg')));
  // A kivágat jobb széle (ereszcső maradványa) és alja (a nekidöntött deszka teteje) nem kell: a tükörtengely a
  // tiszta vakolatra esik.
  const usable = wall.width - 24;
  const rows = 420;
  const scale = H / rows;
  const ww = usable * scale;
  const [full, fctx] = canvas(W, H);
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(wall, 0, 0, usable, rows, W / 2 - ww, 0, ww, H);
  fctx.translate(W, 0);
  fctx.scale(-1, 1);
  fctx.drawImage(wall, 0, 0, usable, rows, W / 2 - ww, 0, ww, H);
  // A szűrő az egész, már összeillesztett falra hat, így a tengelyen nem keletkezik elmosott sötét vonal.
  ctx.save();
  ctx.filter = 'saturate(0.55) brightness(0.6) contrast(1.05) blur(6px)';
  ctx.drawImage(full, 0, 0);
  ctx.restore();
}

async function renderBackground(fire) {
  const [bg, ctx] = canvas(W, H);
  ctx.fillStyle = PAGE_BG;
  ctx.fillRect(0, 0, W, H);
  await drawWall(ctx);

  // Színvilág: balra izzó narancs-vörös, középen lila-bíbor, jobbra kék (mint a szerver bannerén).
  paint(ctx, linear(ctx, 0, 0, W, 0, [
    [0, '#ff4d1a'], [0.28, '#c2185b'], [0.5, '#6a1b9a'], [0.72, '#3949ab'], [1, '#1e88e5'],
  ]), 'color', 0.85);
  paint(ctx, linear(ctx, 0, 0, W, 0, [
    [0, 'rgba(255,90,30,0.55)'], [0.5, 'rgba(120,40,200,0.35)'], [1, 'rgba(30,140,255,0.55)'],
  ]), 'soft-light');
  // Felül és alul sötétedés (a felső menü és az alsó átmenet miatt).
  paint(ctx, linear(ctx, 0, 0, 0, H, [[0, 'rgba(11,8,22,0.85)'], [0.22, 'rgba(11,8,22,0.15)'], [0.6, 'rgba(11,8,22,0)'], [1, 'rgba(11,8,22,0.55)']]));

  // Lila-bíbor köd középen és alul.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.55;
  ctx.drawImage(smokeLayer([170, 60, 220], 11, 0.42), 0, 0);
  ctx.globalAlpha = 0.35;
  ctx.drawImage(smokeLayer([255, 70, 150], 23, 0.5), 0, 0);
  ctx.restore();

  // Tűz balra: a robbanás lángjai nagyban, alul és oldalt, erős meleg fénnyel.
  paint(ctx, radial(ctx, 360, 1000, 1000, [[0, 'rgba(255,120,30,0.9)'], [0.4, 'rgba(255,60,20,0.35)'], [1, 'rgba(255,40,0,0)']]), 'screen');
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(fire, -260, 260, 1250, 1225);
  ctx.globalAlpha = 0.85;
  ctx.drawImage(fire, 300, 620, 760, 745);
  ctx.translate(560, 0);
  ctx.scale(-1, 1);
  ctx.globalAlpha = 0.7;
  ctx.drawImage(fire, -300, 760, 620, 610);
  ctx.restore();

  // Energia jobbra: ugyanez a láng kékre forgatva, villámokkal.
  const energy = recolorFire(fire, (r, g, b) => [Math.round(b * 0.55), Math.round(g * 0.85 + 25), Math.min(255, Math.round(r * 1.05 + 20))]);
  paint(ctx, radial(ctx, W - 360, 980, 1000, [[0, 'rgba(40,150,255,0.85)'], [0.45, 'rgba(60,90,255,0.3)'], [1, 'rgba(40,60,255,0)']]), 'screen');
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(energy, -260, 260, 1250, 1225);
  ctx.globalAlpha = 0.8;
  ctx.drawImage(energy, 320, 640, 720, 705);
  ctx.restore();
  const random = seeded(77);
  drawBolt(ctx, W - 260, 140, W - 620, 760, random, { width: 3 });
  drawBolt(ctx, W - 40, 420, W - 420, 1080, random, { width: 2.5 });
  drawBolt(ctx, W - 520, 0, W - 760, 420, random, { width: 2, color: '#b78cff' });

  // Átlós fénycsíkok jobbra fent (rózsaszín-kék), mint egy lövés nyoma.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const streaks = [[W - 900, 330, W - 300, 60, '#ff4fd8'], [W - 760, 420, W - 120, 150, '#4fc3ff'], [W - 1100, 260, W - 640, 50, '#ffffff']];
  for (const [x0, y0, x1, y1, color] of streaks) {
    ctx.strokeStyle = linear(ctx, x0, y0, x1, y1, [[0, 'rgba(255,255,255,0)'], [0.7, color], [1, 'rgba(255,255,255,0)']]);
    ctx.lineCap = 'round';
    ctx.filter = 'blur(6px)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.filter = 'none';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();

  // Szikrák: balra parázs, jobbra kék szikrák, középen néhány rózsaszín.
  drawSparks(ctx, { count: 260, area: { x: 0, y: 120, w: 1100, h: 1160 }, colors: ['#ffb347', '#ff7a1a', '#ffd27f'], seed: 5 });
  drawSparks(ctx, { count: 220, area: { x: 1460, y: 80, w: 1100, h: 1200 }, colors: ['#7fd4ff', '#4fa8ff', '#e1f5ff'], seed: 6 });
  drawSparks(ctx, { count: 70, area: { x: 900, y: 200, w: 760, h: 1000 }, colors: ['#ff6ad5', '#c792ff'], seed: 7, streak: 0.2 });

  // Alul beolvad az oldal hátterébe.
  paint(ctx, linear(ctx, 0, H * 0.72, 0, H, [[0, 'rgba(11,8,22,0)'], [1, PAGE_BG]]));
  return bg;
}

// Ügynök színes peremfénnyel: a tűz/energia felőli oldal kivilágosodik, mögötte elmosott fényudvar; alul elhalványul.
async function renderAgent(file, { flip, light, side }) {
  const image = await loadImage(fs.readFileSync(path.join(SRC, file)));
  const pad = 80;
  const width = image.width + pad * 2;
  const height = image.height + pad;
  const [agent, actx] = canvas(width, height);
  actx.save();
  if (flip) {
    actx.translate(width, 0);
    actx.scale(-1, 1);
  }
  actx.filter = 'contrast(1.12) saturate(1.15) brightness(1.02)';
  actx.drawImage(image, pad, pad);
  actx.restore();

  // A fény felőli oldal kivilágosítása csak az alakon belül.
  const lightX = side === 'left' ? 0 : width;
  actx.save();
  actx.globalCompositeOperation = 'source-atop';
  actx.fillStyle = linear(actx, lightX, 0, width - lightX, 0, [[0, light.replace('ALPHA', '0.75')], [0.45, light.replace('ALPHA', '0.18')], [1, light.replace('ALPHA', '0')]]);
  actx.globalAlpha = 0.9;
  actx.fillRect(0, 0, width, height);
  actx.restore();

  const [out, octx] = canvas(width, height);
  // Fényudvar az alak mögött.
  const [halo, hctx] = canvas(width, height);
  hctx.drawImage(agent, 0, 0);
  hctx.globalCompositeOperation = 'source-in';
  hctx.fillStyle = light.replace('ALPHA', '1');
  hctx.fillRect(0, 0, width, height);
  octx.save();
  octx.filter = 'blur(26px)';
  octx.globalAlpha = 0.85;
  octx.drawImage(halo, side === 'left' ? -10 : 10, -6);
  octx.filter = 'blur(6px)';
  octx.globalAlpha = 0.7;
  octx.drawImage(halo, side === 'left' ? -4 : 4, -2);
  octx.restore();
  octx.drawImage(agent, 0, 0);

  // Alul elhalványul (a kivágás combmagasságban ér véget).
  octx.save();
  octx.globalCompositeOperation = 'destination-in';
  octx.fillStyle = linear(octx, 0, 0, 0, height, [[0, '#000'], [0.68, '#000'], [1, 'rgba(0,0,0,0)']]);
  octx.fillRect(0, 0, width, height);
  octx.restore();
  return out;
}

function resized(source, width) {
  const height = Math.round(source.height * width / source.width);
  const [c, ctx] = canvas(width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return c;
}

async function save(c, name, quality = 82) {
  if (ONLY && !name.startsWith(ONLY)) return;
  const ext = path.extname(name);
  const data = ext === '.jpg' ? await c.encode('jpeg', quality) : ext === '.png' ? await c.encode('png') : await c.encode('webp', quality);
  fs.writeFileSync(path.join(OUT, name), data);
  console.log(`Kész: ${name} (${c.width}×${c.height}, ${Math.round(data.length / 1024)} KB)`);
}

// Dőlt Saira-sor függőleges színátmenettel, alatta sötét „kiemelt” árnyékkal és mély vetett árnyékkal.
function drawSkewedLine(ctx, text, cx, baseline, size, stops) {
  const skew = 0.16;
  ctx.save();
  ctx.font = `900 ${size}px "${FONT}"`;
  ctx.textAlign = 'center';
  ctx.translate(cx, baseline);
  ctx.transform(1, 0, -skew, 1, 0, 0);
  const ascent = ctx.measureText(text).actualBoundingBoxAscent;
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = 'rgba(70,8,48,0.95)';
  ctx.fillText(text, 0, 5);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = linear(ctx, 0, -ascent, 0, 0, stops);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// A „COUNTER-STRIKE 2 HUNGARY” felirat: felül tűz-, alul energiaszínben, alatta a zászló színeivel egy ferde sáv.
function drawOgWordmark(ctx, cx, cy, maxWidth) {
  const fit = (text, size) => {
    let s = size;
    for (; s > 30; s -= 2) {
      ctx.font = `900 ${s}px "${FONT}"`;
      if (ctx.measureText(text).width <= maxWidth) break;
    }
    ctx.font = `900 ${s}px "${FONT}"`;
    return { size: s, width: ctx.measureText(text).width, cap: ctx.measureText(text).actualBoundingBoxAscent };
  };
  const top = fit('COUNTER-STRIKE 2', 100);
  const bottom = fit('HUNGARY', 168);
  const gap = 16;
  const barGap = 18;
  const barHeight = 9;
  const total = top.cap + gap + bottom.cap + barGap + barHeight;
  const topBaseline = cy - total / 2 + top.cap;
  const bottomBaseline = topBaseline + gap + bottom.cap;
  drawSkewedLine(ctx, 'COUNTER-STRIKE 2', cx, topBaseline, top.size, [[0, '#fff1c4'], [0.24, '#ffc35a'], [0.55, '#ff7a18'], [1, '#ff2d75']]);
  drawSkewedLine(ctx, 'HUNGARY', cx, bottomBaseline, bottom.size, [[0, '#e8f9ff'], [0.26, '#67e8f9'], [0.56, '#38bdf8'], [1, '#3b82f6']]);

  const barWidth = Math.max(top.width, bottom.width);
  const barTop = bottomBaseline + barGap;
  ctx.save();
  ctx.translate(cx - barWidth / 2, barTop);
  ctx.transform(1, 0, -0.16, 1, 0, 0);
  ctx.shadowColor = 'rgba(255,255,255,0.35)';
  ctx.shadowBlur = 18;
  ['#ff4d5e', '#ffffff', '#3fd06f'].forEach((color, index) => {
    ctx.fillStyle = color;
    ctx.fillRect((barWidth / 3) * index, 0, barWidth / 3 + 0.5, barHeight);
  });
  ctx.restore();
}

// Megosztási előnézet (og:image, 1200×630): háttér, két ügynök, középen a felirat.
function renderOg(bg, agentT, agentCt) {
  const ow = 1200;
  const oh = 630;
  const [og, ctx] = canvas(ow, oh);
  const scale = oh / H;
  const bw = W * scale;
  ctx.drawImage(bg, (ow - bw) / 2, 0, bw, oh);
  const place = (agent, left) => {
    const ah = oh * 0.98;
    const aw = agent.width * ah / agent.height;
    ctx.drawImage(agent, left ? -40 : ow - aw + 40, oh - ah + 30, aw, ah);
  };
  place(agentT, true);
  place(agentCt, false);
  // A felirat mögött sötétebb ellipszis, hogy az ügynökök előtt is olvasható maradjon.
  paint(ctx, radial(ctx, ow / 2, oh / 2, 380, [[0, 'rgba(12,8,24,0.55)'], [1, 'rgba(12,8,24,0)']]));
  drawOgWordmark(ctx, ow / 2, oh / 2 - 6, 600);
  return og;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  GlobalFonts.registerFromPath(path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf'), FONT);
  const fire = await keyedFire();
  const bg = await renderBackground(fire);
  await save(bg, 'hero-bg.webp', 80);
  await save(resized(bg, 1280), 'hero-bg-1280.webp', 80);

  const agentT = await renderAgent('ugynok-t.png', { flip: true, light: 'rgba(255,120,30,ALPHA)', side: 'left' });
  const agentCt = await renderAgent('ugynok-ct.png', { flip: false, light: 'rgba(60,160,255,ALPHA)', side: 'right' });
  await save(agentT, 'agent-t.webp', 84);
  await save(agentCt, 'agent-ct.webp', 84);

  await save(renderOg(bg, agentT, agentCt), 'og.jpg', 86);
})().catch((error) => {
  console.error(`A weboldal-képek renderelése sikertelen: ${error.message}`);
  process.exitCode = 1;
});
