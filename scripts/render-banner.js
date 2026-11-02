// A panelek fejlécképeinek előállítása: `node scripts/render-banner.js <ticket|rangvalaszto|szabalyzat|bejelentes|ursus|ursus-partner> [kimenet.png]`
// Alapértelmezett kimenet a preset képe az assets mappában; a bot ezt a kész képet küldi a panelbe.
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képösszeállítás nehéz (pixelenkénti kivágás, elmosások), a
// statikus képnek pedig amúgy sincs változó tartalma. A kimenet determinisztikus (rögzített véletlenmag).
//
// „Éjszakai bevetés”: a hivatalos CS2-kulcsgrafika két ügynöke sziluettként, sötét háttér előtt, narancs
// ellenfénnyel, izzó szemüveggel és a grafika izzó ferde csíkjaival. Balra dőlt, krómhatású cím, alatta az alcím
// három szava a magyar zászló színeiben.
//
// Minden 1536×600-as logikai koordinátában készül, de SCALE-szeres felbontásban (3072×1200): a Discord a
// nagyított és a teljes méretű nézetben is éles képet mutat. A szemcse és a keretezés csak a hátteret éri, a
// felirat utoljára, tisztán kerül rá.
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const ASSET_DIR = path.join(__dirname, '..', 'assets');
const KEY_ART_PATH = path.join(ASSET_DIR, 'branding', 'cs2', 'cs2-kulcsgrafika.jpg');
const FONT = 'Saira Condensed';
const W = 1536;
const H = 600;
// A felbontás szorzója presetenként (alapból 2: 3072×1200); a PRESET kiválasztása után áll be.
let SCALE = 2;
let PW = W * SCALE;
let PH = H * SCALE;

const PRESETS = {
  ticket: {
    title: 'TICKETNYITÁS',
    words: ['KÉRDÉS', 'JELENTÉS', 'PARTNERSÉG'],
    output: 'ticket-banner.png',
  },
  rangvalaszto: {
    title: 'RANGVÁLASZTÓ',
    words: ['JÁTÉKMÓDOK', 'RANGOK', 'ÉRTESÍTÉSEK'],
    output: 'selfroles-banner.png',
  },
  // A #szabályzat panel fejléce (src/services/rulesMessages.js).
  szabalyzat: {
    title: 'SZABÁLYZAT',
    words: ['ÁLTALÁNOS', 'HANGSZOBÁK', 'FELTÉTELEK'],
    output: path.join('rules', 'szabalyzat-banner.png'),
  },
  // A 6.000 tagos bejelentés (scripts/announce-6000.js) fejléce: csak a szám és egy pipa, alcím nélkül.
  bejelentes: {
    title: '6.000',
    words: [],
    check: true,
    titleSize: 250,
    output: 'announce-6000-banner.png',
  },
  // Az aktivitási event felhívása (src/services/eventAnnouncement.js): az ügynökök helyén a nyeremény, a kés.
  // Felirat csak ennyi (a tulajdonos kérése): „Community Event”, két sorban, az EVENT a COMMUNITY közepe alatt.
  // 4K (3840×1500), veszteségmentes PNG. A kés a Steam 512×384-es képének 4×-es, EDSR-rel felnagyított és enyhén
  // élesített változata (assets/event/ursus-knife-vanilla-4x.png), így a banneren nem kell tovább nagyítani.
  // A bot küldi, ezért a src/ alá kerül (a telepítés csak a src/ mappát viszi fel).
  ursus: {
    title: 'COMMUNITY EVENT',
    lines: ['COMMUNITY', 'EVENT'],
    words: [],
    knife: path.join('event', 'ursus-knife-vanilla-4x.png'),
    scale: 2.5,
    // A cím ragyogása keskenyebb és halványabb: kis méretben (Discord) így élesebb a felirat.
    titleGlow: 0.55,
    output: path.join('..', 'src', 'assets', 'event', 'community-event-banner.png'),
  },
};
// A partnerszervereknek (pl. HUNESZ) küldött változat: ugyanaz a kép, a cím alatt a CS2 HUN logójával (a szerver
// ikonja, assets/branding/cs2hun-icon-512.png) és a meghívólinkkel, hogy náluk is látsszon, kié az event. A bot nem
// használja, ezért az assets/ alá kerül (nem a src/ alá).
PRESETS['ursus-partner'] = {
  ...PRESETS.ursus,
  brand: { icon: path.join('branding', 'cs2hun-icon-512.png'), name: 'CS2 HUN', link: 'DISCORD.GG/CS2HUN' },
  output: path.join('event', 'community-event-partner.png'),
};
const PRESET = PRESETS[process.argv[2]];
if (!PRESET) {
  console.error(`Használat: node scripts/render-banner.js <${Object.keys(PRESETS).join('|')}> [kimenet.png]`);
  process.exit(1);
}
const OUTPUT_PATH = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ASSET_DIR, PRESET.output);
SCALE = PRESET.scale ?? 2;
PW = Math.round(W * SCALE);
PH = Math.round(H * SCALE);
const TITLE_GLOW = PRESET.titleGlow ?? 1;

const LAYOUT = {
  // Az ügynökök a kulcsgrafika jobb oldali kivágásából, a banner jobb szélére igazítva.
  keyArtCrop: { x: 2140, y: 150, w: 1560, h: 1090 },
  agentsHeight: 640,
  agentsRight: 1620,
  // A két ügynök feje a kulcsgrafika koordinátáiban (a szemüveg-fényhez).
  heads: [[2600, 250, 2960, 470], [3260, 290, 3520, 470]],
  titleX: 76,
  titleSize: 158,
  titleMaxWidth: 660,
  skew: 0.16,
  subtitleSize: 44,
  subtitleMinWidth: 560,
  gap: 28,
};
// A zászló színei, sötét háttéren jól olvasható árnyalatban.
const FLAG_WORD_COLORS = ['#ff4d5e', '#ffffff', '#3fd06f'];
// A cím utáni pipa méretei a cím nagybetű-magasságának arányában.
const CHECK = { gap: 0.3, width: 1.15, stroke: 0.24 };

// Elmosás és árnyék mérete: ezekre a transzformáció nem hat, ezért a felbontással szorozzuk.
const px = (value) => value * SCALE;
const blur = (value) => `blur(${px(value)}px)`;

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Réteg logikai méretben: a vászon SCALE-szeres, a rajzolás logikai koordinátában történik.
function layer(width = W, height = H) {
  const canvas = createCanvas(Math.round(width * SCALE), Math.round(height * SCALE));
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  return [canvas, ctx];
}

// Egy réteg rárajzolása (logikai eltolással), a teljes felbontását megtartva.
function put(ctx, canvas, dx = 0, dy = 0) {
  ctx.drawImage(canvas, dx, dy, canvas.width / SCALE, canvas.height / SCALE);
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

function fill(ctx, style, mode = 'source-over') {
  ctx.save();
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = style;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function recolor(source, color) {
  const [canvas, ctx] = layer();
  put(ctx, source);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  return canvas;
}

const saira = (size) => `900 ${size}px "${FONT}"`;

// Az ügynökök kivágása a kulcsgrafikából (eredeti felbontásban): a sötét alakok maradnak, a narancs háttér
// eltűnik. A narancs szemüvegek és a háttér sötétebb ferde mintacsíkjai is átjutnak – ez utóbbiak adják a
// sziluettek körüli izzó csíkokat.
async function keyedAgents() {
  const image = await loadImage(fs.readFileSync(KEY_ART_PATH));
  const crop = LAYOUT.keyArtCrop;
  const canvas = createCanvas(crop.w, crop.h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  const data = ctx.getImageData(0, 0, crop.w, crop.h);
  const pixels = data.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const dark = Math.min(1, Math.max(0, (120 - lum) / 45));
    const orange = r > 180 && g < 110 && b < 90 ? Math.min(1, (130 - g) / 50) : 0;
    pixels[i + 3] = Math.round(255 * Math.max(dark, orange));
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

function drawBackground(ctx) {
  ctx.fillStyle = linear(ctx, 0, 0, W, H, [[0, '#07080d'], [0.6, '#0d0a0a'], [1, '#1a0d05']]);
  ctx.fillRect(0, 0, W, H);
  // Ferde, izzó csíkok (a hivatalos grafika csíkjai, éjszakai változatban).
  const random = seeded(9);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 14; i += 1) {
    const x = 520 + random() * 1100;
    const w = 2 + random() * 22;
    ctx.fillStyle = `rgba(255,${110 + Math.floor(random() * 60)},30,${0.04 + random() * 0.1})`;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + w, 0);
    ctx.lineTo(x + w - 0.42 * H, H);
    ctx.lineTo(x - 0.42 * H, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // Narancs ellenfény a sziluettek mögött.
  fill(ctx, radial(ctx, 1130, 300, 520, [[0, 'rgba(255,120,30,0.75)'], [0.45, 'rgba(255,90,20,0.25)'], [1, 'rgba(0,0,0,0)']]), 'screen');
}

// Az ügynökök élfénnyel, a szemüvegek és a mintacsíkok izzásával; visszaadja a szemüvegek középpontját.
async function drawAgents(ctx) {
  const agents = await keyedAgents();
  const ah = LAYOUT.agentsHeight;
  const aw = agents.width * ah / agents.height;
  const ax = LAYOUT.agentsRight - aw;
  const ay = H - ah + 40;
  const scale = ah / agents.height;
  const toBanner = (x, y) => [ax + (x - LAYOUT.keyArtCrop.x) * scale, ay + (y - LAYOUT.keyArtCrop.y) * scale];

  const [placed, pctx] = layer();
  pctx.imageSmoothingQuality = 'high';
  pctx.drawImage(agents, ax, ay, aw, ah);
  ctx.save();
  ctx.filter = blur(10);
  ctx.globalAlpha = 0.8;
  put(ctx, recolor(placed, '#ff8a2a'), -6, -4);
  ctx.restore();
  ctx.save();
  ctx.filter = 'brightness(0.55)';
  put(ctx, placed);
  ctx.restore();

  // Izzás: a narancs pixelek (szemüvegek és mintacsíkok) elmosott, erős fénye.
  const glowData = pctx.getImageData(0, 0, PW, PH);
  for (let i = 0; i < glowData.data.length; i += 4) {
    const r = glowData.data[i];
    const g = glowData.data[i + 1];
    if (!(r > 170 && g < 120 && glowData.data[i + 3] > 100)) glowData.data[i + 3] = 0;
  }
  const [glowLayer, gctx] = layer();
  gctx.putImageData(glowData, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.filter = blur(14);
  put(ctx, glowLayer);
  ctx.filter = blur(4);
  put(ctx, glowLayer);
  ctx.filter = 'none';
  put(ctx, glowLayer);
  ctx.restore();

  // A szemüvegek középpontja: a fejterületeken belüli, tiszta narancs lencsepixelek súlypontja (logikai koordinátában).
  return LAYOUT.heads.map(([x0, y0, x1, y1]) => {
    const [bx0, by0] = toBanner(x0, y0).map((value) => Math.floor(value * SCALE));
    const [bx1, by1] = toBanner(x1, y1).map((value) => Math.ceil(value * SCALE));
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let y = Math.max(0, by0); y <= Math.min(PH - 1, by1); y += 1) {
      for (let x = Math.max(0, bx0); x <= Math.min(PW - 1, bx1); x += 1) {
        const i = (y * PW + x) * 4;
        if (glowData.data[i + 3] > 0 && glowData.data[i + 1] < 85) {
          sx += x;
          sy += y;
          n += 1;
        }
      }
    }
    return n ? { x: sx / n / SCALE, y: sy / n / SCALE } : null;
  }).filter(Boolean);
}

// A kés (a nyeremény képe) a banner jobb oldalán: átlátszó hátterű kép, a nem átlátszó részére vágva. Mögötte
// narancs ellenfény és keskeny élfény, alatta árnyék. Magát a kést nem világosítjuk: a penge így nem ég ki (a Discord
// világosabban mutatja a képet, egy fényes csík a pengén ott tiszta fehér lett).
const KNIFE = { centerX: 1150, centerY: 292, height: 500, rotate: -0.06 };

async function drawKnife(ctx) {
  const image = await loadImage(fs.readFileSync(path.join(ASSET_DIR, PRESET.knife)));
  const probe = createCanvas(image.width, image.height);
  const pctx = probe.getContext('2d');
  pctx.drawImage(image, 0, 0);
  const { data } = pctx.getImageData(0, 0, image.width, image.height);
  let [minX, minY, maxX, maxY] = [image.width, image.height, 0, 0];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if (data[(y * image.width + x) * 4 + 3] > 16) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const kh = KNIFE.height;
  const kw = cw * kh / ch;

  const [placed, kctx] = layer();
  kctx.imageSmoothingQuality = 'high';
  kctx.translate(KNIFE.centerX, KNIFE.centerY);
  kctx.rotate(KNIFE.rotate);
  kctx.drawImage(image, minX, minY, cw, ch, -kw / 2, -kh / 2, kw, kh);
  kctx.setTransform(1, 0, 0, 1, 0, 0);

  // Erősebb ellenfény közvetlenül a kés mögött.
  fill(ctx, radial(ctx, KNIFE.centerX, KNIFE.centerY, 430, [[0, 'rgba(255,150,50,0.55)'], [0.5, 'rgba(255,100,20,0.18)'], [1, 'rgba(0,0,0,0)']]), 'screen');
  // Árnyék és narancs élfény a kés körvonalából.
  ctx.save();
  ctx.filter = blur(18);
  ctx.globalAlpha = 0.85;
  put(ctx, recolor(placed, '#000000'), 14, 22);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = blur(14);
  ctx.globalAlpha = 0.75;
  put(ctx, recolor(placed, '#ff8a2a'));
  ctx.filter = blur(3);
  ctx.globalAlpha = 0.35;
  put(ctx, recolor(placed, '#ffb45a'));
  ctx.restore();

  // A kés maga: enyhe kontraszt, a csúcsfények kissé visszafogva, és egy leheletnyi meleg szín a háttér fényéből.
  const [toned, tctx] = layer();
  tctx.filter = 'contrast(1.06) brightness(0.93) saturate(1.05)';
  put(tctx, placed);
  tctx.filter = 'none';
  tctx.globalCompositeOperation = 'source-atop';
  tctx.fillStyle = 'rgba(255,140,60,0.06)';
  tctx.fillRect(0, 0, W, H);
  put(ctx, toned);
}

// Vékony, vízszintes fényvillanás a szemüvegeken (mint egy kamera lencséjén).
function drawGoggleFlares(ctx, centers) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y } of centers) {
    ctx.fillStyle = linear(ctx, x - 150, 0, x + 150, 0, [
      [0, 'rgba(255,140,40,0)'], [0.5, 'rgba(255,220,170,0.9)'], [1, 'rgba(255,140,40,0)'],
    ]);
    ctx.filter = blur(3);
    ctx.fillRect(x - 150, y - 2, 300, 4);
    ctx.filter = blur(10);
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x - 110, y - 6, 220, 12);
    ctx.globalAlpha = 1;
  }
  ctx.filter = 'none';
  ctx.restore();
}

function drawEmbers(ctx) {
  const random = seeded(21);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 90; i += 1) {
    const x = 600 + random() * 930;
    const y = random() * H;
    const size = 0.6 + random() ** 3 * 2;
    ctx.globalAlpha = 0.3 + random() * 0.7;
    ctx.fillStyle = ['#ffb45a', '#ff8a2a', '#ffe0a0'][Math.floor(random() * 3)];
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = px(6);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Finom filmszemcse (fizikai pixelenként), csak a háttéren.
function drawGrain(ctx) {
  const random = seeded(3);
  const [grain, gctx] = layer();
  const image = gctx.createImageData(PW, PH);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = Math.floor(random() * 255);
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = 255;
  }
  gctx.putImageData(image, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.04;
  put(ctx, grain);
  ctx.restore();
}

function measure(font, text, spacing) {
  const [, ctx] = layer(10, 10);
  ctx.font = font;
  ctx.letterSpacing = spacing;
  return ctx.measureText(text);
}

// Fényes, krómhatású cím külön rétegen: felül tiszta fehér, alul enyhén hűvös, ferde csillanás és felső fényél;
// alatta mély árnyék, körülötte fehér ragyogás és meleg derengés.
function drawTitle(ctx, text, x, baseline, size) {
  const { skew } = LAYOUT;
  const [title, tctx] = layer();
  tctx.letterSpacing = '2px';
  tctx.font = saira(size);
  const metrics = tctx.measureText(text);
  const top = baseline - metrics.actualBoundingBoxAscent;
  tctx.save();
  tctx.translate(x, 0);
  tctx.transform(1, 0, -skew, 1, skew * baseline, 0);
  tctx.fillStyle = linear(tctx, 0, top, 0, baseline, [[0, '#ffffff'], [0.48, '#ffffff'], [0.56, '#eef2f8'], [1, '#cfd8e6']]);
  tctx.fillText(text, 0, baseline);
  tctx.restore();
  tctx.save();
  tctx.globalCompositeOperation = 'source-atop';
  tctx.fillStyle = linear(tctx, x + metrics.width * 0.18, top, x + metrics.width * 0.32, baseline, [
    [0, 'rgba(255,255,255,0)'], [0.5, 'rgba(255,255,255,0.9)'], [1, 'rgba(255,255,255,0)'],
  ]);
  tctx.fillRect(0, 0, W, H);
  tctx.fillStyle = linear(tctx, 0, top, 0, top + 6, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]);
  tctx.fillRect(0, 0, W, H);
  tctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = px(34);
  ctx.shadowOffsetY = px(12);
  put(ctx, title);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = blur(30 * TITLE_GLOW);
  ctx.globalAlpha = 0.55 * TITLE_GLOW;
  put(ctx, recolor(title, '#ff7a1a'));
  ctx.filter = blur(12 * TITLE_GLOW);
  ctx.globalAlpha = 0.45 * TITLE_GLOW;
  put(ctx, title);
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = px(3);
  put(ctx, title);
  ctx.restore();
}

// Alcím a cím alatt, a cím dőlésével és szélességével: a három szó a zászló színeiben, finom saját fénnyel,
// köztük halvány pontok. Ha a szöveg a legszűkebb betűközzel sem fér ki, kisebb betűméretet kap.
function drawSubtitle(ctx, words, x, baseline, width, size) {
  const { skew } = LAYOUT;
  const sep = '  ·  ';
  const plain = words.join(sep);
  let fontSize = size;
  while (measure(saira(fontSize), plain, '2px').width > width && fontSize > 26) fontSize -= 1;
  const natural = measure(saira(fontSize), plain, '0px').width;
  const glyphs = Array.from(plain).length;
  const spacing = Math.max(2, Math.min(16, (width - natural) / (glyphs - 1)));

  const drawWords = (context, colorFor) => {
    context.save();
    context.font = saira(fontSize);
    context.letterSpacing = `${spacing}px`;
    context.translate(x, 0);
    context.transform(1, 0, -skew, 1, skew * baseline, 0);
    let cursor = 0;
    words.forEach((word, index) => {
      context.fillStyle = colorFor(index, false);
      context.fillText(word, cursor, baseline);
      cursor += context.measureText(word).width;
      if (index < words.length - 1) {
        context.fillStyle = colorFor(index, true);
        context.fillText(sep, cursor, baseline);
        cursor += context.measureText(sep).width;
      }
    });
    context.restore();
  };

  const [glowLayer, gctx] = layer();
  drawWords(gctx, (index, isSep) => (isSep ? 'rgba(0,0,0,0)' : FLAG_WORD_COLORS[index % 3]));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = blur(10);
  ctx.globalAlpha = 0.45;
  put(ctx, glowLayer);
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = px(14);
  ctx.shadowOffsetY = px(3);
  drawWords(ctx, (index, isSep) => (isSep ? 'rgba(255,255,255,0.5)' : FLAG_WORD_COLORS[index % 3]));
  ctx.restore();
}

// Zöld pipa a cím után, a cím dőlésével és magasságával, saját zöld fénnyel (mint egy „kész” jelzés).
function drawCheck(ctx, x, baseline, height) {
  const { skew } = LAYOUT;
  const width = height * CHECK.width;
  const stroke = height * CHECK.stroke;
  const top = baseline - height;
  const [check, cctx] = layer();
  cctx.save();
  cctx.translate(x, 0);
  cctx.transform(1, 0, -skew, 1, skew * baseline, 0);
  cctx.lineWidth = stroke;
  cctx.lineCap = 'round';
  cctx.lineJoin = 'round';
  cctx.strokeStyle = linear(cctx, 0, top, 0, baseline, [[0, '#9dffc0'], [0.5, '#3fd06f'], [1, '#1f9e50']]);
  cctx.beginPath();
  cctx.moveTo(stroke / 2, top + height * 0.56);
  cctx.lineTo(width * 0.38, baseline - stroke / 2);
  cctx.lineTo(width - stroke / 2, top + stroke / 2);
  cctx.stroke();
  cctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = px(34);
  ctx.shadowOffsetY = px(12);
  put(ctx, check);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = blur(28);
  ctx.globalAlpha = 0.7;
  put(ctx, recolor(check, '#3fd06f'));
  ctx.filter = blur(10);
  ctx.globalAlpha = 0.45;
  put(ctx, check);
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = px(3);
  put(ctx, check);
  ctx.restore();
}

// Többsoros cím (alcím nélkül): a sorok egymás alatt, a legszélesebb sorhoz képest középre igazítva (a rövidebb sor
// pontosan a hosszabb közepe alatt), függőlegesen középen. A betűméret akkora, hogy a legszélesebb sor is beleférjen a
// megengedett szélességbe.
// A márkasáv (partner-változat): kerek szerverikon fehér gyűrűvel, mellette a szerver neve és a meghívólink, egy halvány,
// narancs szegélyű kapszulában, a cím alatt középen.
const BRAND = { icon: 92, gap: 22, name: 50, link: 30, padX: 22, padY: 12, spacing: 30 };

function brandRowHeight() {
  return BRAND.icon + BRAND.padY * 2;
}

function drawBrandRow(ctx, brand, icon, centerX, top) {
  const nameWidth = measure(saira(BRAND.name), brand.name, '3px').width;
  const linkWidth = measure(saira(BRAND.link), brand.link, '4px').width;
  const rowWidth = BRAND.icon + BRAND.gap + Math.max(nameWidth, linkWidth);
  const height = brandRowHeight();
  const x0 = centerX - rowWidth / 2;
  const pillX = x0 - BRAND.padX;
  const pillW = rowWidth + BRAND.padX * 2 + 10;
  const radius = height / 2;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pillX, top, pillW, height, radius);
  ctx.fillStyle = 'rgba(8, 8, 12, 0.62)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = px(18);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 140, 50, 0.65)';
  ctx.stroke();
  ctx.restore();

  const cx = x0 + BRAND.icon / 2;
  const cy = top + height / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, BRAND.icon / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(icon, cx - BRAND.icon / 2, cy - BRAND.icon / 2, BRAND.icon, BRAND.icon);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, BRAND.icon / 2, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.shadowColor = 'rgba(255, 140, 50, 0.8)';
  ctx.shadowBlur = px(10);
  ctx.stroke();
  ctx.restore();

  const textX = x0 + BRAND.icon + BRAND.gap;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.font = saira(BRAND.name);
  ctx.letterSpacing = '3px';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = px(6);
  ctx.fillText(brand.name, textX, cy + 2);
  ctx.font = saira(BRAND.link);
  ctx.letterSpacing = '4px';
  ctx.fillStyle = '#ffb45a';
  ctx.fillText(brand.link, textX, cy + 2 + BRAND.link + 4);
  ctx.restore();
}

function drawTitleLines(ctx, lines, brandIcon = null) {
  let size = PRESET.titleSize ?? 190;
  const widest = (fontSize) => Math.max(...lines.map((entry) => measure(saira(fontSize), entry, '2px').width));
  while (widest(size) > LAYOUT.titleMaxWidth && size > 60) size -= 2;
  const cap = measure(saira(size), 'K', '2px').actualBoundingBoxAscent;
  const gap = cap * 0.24;
  const titleHeight = lines.length * cap + (lines.length - 1) * gap;
  const brandHeight = brandIcon ? BRAND.spacing + brandRowHeight() : 0;
  const firstBaseline = H / 2 - (titleHeight + brandHeight) / 2 + cap;
  const maxWidth = widest(size);
  lines.forEach((entry, index) => {
    const baseline = firstBaseline + index * (cap + gap);
    const width = measure(saira(size), entry, '2px').width;
    drawTitle(ctx, entry, LAYOUT.titleX + (maxWidth - width) / 2, baseline, size);
  });
  if (brandIcon) {
    const lastBaseline = firstBaseline + (lines.length - 1) * (cap + gap);
    drawBrandRow(ctx, PRESET.brand, brandIcon, LAYOUT.titleX + maxWidth / 2, lastBaseline + BRAND.spacing);
  }
}

function drawTextBlock(ctx, brandIcon = null) {
  if (PRESET.lines?.length) {
    drawTitleLines(ctx, PRESET.lines, brandIcon);
    return;
  }
  const words = PRESET.words ?? [];
  // A cím (és az utána álló pipa) együtt fér bele a megengedett szélességbe.
  const blockWidth = (fontSize) => {
    const metrics = measure(saira(fontSize), PRESET.title, '2px');
    return metrics.width + (PRESET.check ? metrics.actualBoundingBoxAscent * (CHECK.gap + CHECK.width) : 0);
  };
  let size = PRESET.titleSize ?? LAYOUT.titleSize;
  while (blockWidth(size) > LAYOUT.titleMaxWidth && size > 60) size -= 2;
  const titleMetrics = measure(saira(size), PRESET.title, '2px');
  const titleCap = titleMetrics.actualBoundingBoxAscent;
  if (!words.length) {
    // Alcím nélkül a cím egymagában kerül függőlegesen középre.
    const baseline = H / 2 + titleCap / 2;
    drawTitle(ctx, PRESET.title, LAYOUT.titleX, baseline, size);
    if (PRESET.check) drawCheck(ctx, LAYOUT.titleX + titleMetrics.width + titleCap * CHECK.gap, baseline, titleCap);
    return;
  }
  const subtitleCap = measure(saira(LAYOUT.subtitleSize), 'K', '0px').actualBoundingBoxAscent;
  // Cím és alcím egy blokkban, függőlegesen középen.
  const baselineTitle = H / 2 - (titleCap + LAYOUT.gap + subtitleCap) / 2 + titleCap;
  const baselineSubtitle = baselineTitle + LAYOUT.gap + subtitleCap;
  drawTitle(ctx, PRESET.title, LAYOUT.titleX, baselineTitle, size);
  // Az alcím bal széle a cím dőlt tengelyén (lejjebb kicsit balrább), a jobb széle a címével egy vonalban.
  const subtitleX = LAYOUT.titleX - LAYOUT.skew * (baselineSubtitle - baselineTitle);
  const subtitleWidth = Math.max(titleMetrics.width - 4, LAYOUT.subtitleMinWidth);
  drawSubtitle(ctx, PRESET.words, subtitleX, baselineSubtitle, subtitleWidth, LAYOUT.subtitleSize);
}

async function renderBanner() {
  GlobalFonts.registerFromPath(path.join(ASSET_DIR, 'fonts', 'SairaCondensed-Black.ttf'), FONT);
  const [canvas, ctx] = layer();
  drawBackground(ctx);
  if (PRESET.knife) {
    await drawKnife(ctx);
  } else {
    const goggles = await drawAgents(ctx);
    drawGoggleFlares(ctx, goggles);
  }
  drawEmbers(ctx);
  fill(ctx, radial(ctx, W / 2, H / 2, 950, [[0.45, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]));
  drawGrain(ctx);
  const brandIcon = PRESET.brand ? await loadImage(fs.readFileSync(path.join(ASSET_DIR, PRESET.brand.icon))) : null;
  drawTextBlock(ctx, brandIcon);
  return /\.jpe?g$/i.test(OUTPUT_PATH) ? canvas.encode('jpeg', 88) : canvas.encode('png');
}

renderBanner()
  .then((png) => {
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, png);
    console.log(`Kész: ${path.relative(process.cwd(), OUTPUT_PATH)} (${Math.round(png.length / 1024)} KB)`);
  })
  .catch((error) => {
    console.error(`A banner renderelése sikertelen: ${error.message}`);
    process.exitCode = 1;
  });
