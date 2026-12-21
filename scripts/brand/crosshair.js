// A CS2 HUN jele 2026-12-21 óta: a trikolór célkereszt. A játék célkeresztje (négy szár középső réssel, pont, vékony
// sötét körvonal), a felső szár piros, az oldalsók és a pont fehér, az alsó zöld: fentről lefelé olvasva a zászló.
// Mellette a felirat: „CS2 // HUN” a Saira Condensed Black körvonalaiból (scripts/brand/glyphs.js), a weboldal
// pengéjének dőlésével (12°), a két szó között trikolór hármas perjellel.
//
// Minden méret egy 512-es négyzetben értendő (a közepe 256, 256); a rajzolók ezt nagyítják a kért méretre. A vásznas
// (PNG/GIF) és az SVG-s változat ugyanazokból a számokból készül. A képek: scripts/render-crosshair.js.
const { Path2D } = require('@napi-rs/canvas');
const { COLORS, SLANT } = require('./brand');
const { glyph } = require('./glyphs');

// A célkereszt: T a szár vastagsága, L a hossza, G a középpont és a szár közti távolság, D a pont mérete, O a
// körvonal teljes vastagsága (a fele látszik kívül, a másik felét a kitöltés takarja, mint SVG-ben a paint-order).
const CROSS = { T: 46, L: 132, G: 40, D: 46, O: 8 };
// A szárak legkülső pontja a középtől (a körvonallal): 176. Ezzel lehet a jelet egy adott helyre méretezni.
const CROSS_REACH = CROSS.G + CROSS.L + CROSS.O / 2;

const MARK_COLORS = { top: COLORS.red, bottom: COLORS.green, side: COLORS.white, dot: COLORS.white };

// A négy szár és a pont téglalapjai az 512-es négyzetben. spread: a szárak kitolása (a lövés szétnyílása).
function crossRects(spread = 0) {
  const { T, L, D } = CROSS;
  const G = CROSS.G + spread;
  const c = 256;
  return [
    { key: 'top', x: c - T / 2, y: c - G - L, w: T, h: L },
    { key: 'bottom', x: c - T / 2, y: c + G, w: T, h: L },
    { key: 'side', x: c - G - L, y: c - T / 2, w: L, h: T },
    { key: 'side', x: c + G, y: c - T / 2, w: L, h: T },
    { key: 'dot', x: c - D / 2, y: c - D / 2, w: D, h: D },
  ];
}

// A célkereszt a vásznon: (cx, cy) a közepe, size az 512-es négyzet mérete pixelben. colors: a négy rész színe
// (felülírható), outline: a körvonal színe (null: nincs), spread/kick: a lövés (a kick felfelé tolja, 512-es
// egységben). paint(ctx, rects): ha meg van adva, a kitöltés után ez fut a szárak vágásában (pl. csillanás).
function drawCrosshair(ctx, cx, cy, size, { colors = {}, outline = '#000000', spread = 0, kick = 0, paint = null } = {}) {
  const fills = { ...MARK_COLORS, ...colors };
  const k = size / 512;
  const rects = crossRects(spread);
  ctx.save();
  ctx.translate(cx, cy - kick * k);
  ctx.scale(k, k);
  ctx.translate(-256, -256);
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = CROSS.O;
    ctx.lineJoin = 'miter';
    for (const r of rects) ctx.strokeRect(r.x, r.y, r.w, r.h);
  }
  for (const r of rects) {
    ctx.fillStyle = fills[r.key];
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  if (paint) {
    ctx.beginPath();
    for (const r of rects) ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    paint(ctx);
  }
  ctx.restore();
}

// A célkereszt SVG-elemei (az 512-es nézetben, eltolás és nagyítás nélkül).
function crosshairSvg({ colors = {}, outline = '#000000' } = {}) {
  const fills = { ...MARK_COLORS, ...colors };
  const stroke = outline ? ` stroke="${outline}" stroke-width="${CROSS.O}" paint-order="stroke"` : '';
  return crossRects()
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${fills[r.key]}"${stroke}/>`)
    .join('');
}

// --- Felirat ---------------------------------------------------------------------------------------------------

// A felirat részei: szöveg vagy a hármas perjel. A perjel a betűknél meredekebb (a dőlt csoporton belül még
// slashLean·SLANT-tal dől), így elválik tőlük. Emiatt a perjel és a betűk közti rés nem egyenletes: a „2” felé alul,
// a „H” felé felül a legkeskenyebb; a slashBefore és a slashAfter úgy van beállítva, hogy ez a legkeskenyebb rés
// mindkét oldalon a nagybetű-magasság ~7%-a legyen (a „2” jobb és a „H” bal oldali betűszélével együtt).
const WORDMARK = [
  { text: 'CS2', key: 'text' },
  { slash: true },
  { text: 'HUN', key: 'text' },
];
const WORD = { tracking: -14, slashW: 0.12, slashGap: 0.055, slashLean: 0.8, slashBefore: 0.025, slashAfter: 0.182 };

// A weboldal címe ugyanezzel a betűvel: a bannereken a tulajdonos kérésére csak ez szerepel. Három része a lövés-
// sorozat három villanása (a „.HU” piros, mint a weboldal címében mindenhol).
const SITEMARK = [
  { text: 'CS2', key: 'text' },
  { text: 'HUN', key: 'text' },
  { text: '.HU', key: 'red' },
];

// A felirat alakzatai dőlés előtt: (0, 0) az alapvonal bal vége, cap a nagybetű-magasság. A dőlést a rajzoló adja
// hozzá (x' = x − SLANT·y). Visszaad: { shapes: [{ d, key, pts? }], width }. A key: 'text', 'red', 'white', 'green';
// a perjeleknél a pts a négy sarokpont (dőlés előtt). parts: a felirat részei (alapból a CS2//HUN); a betűk a
// részük sorszámát (part) és a vízszintes helyüket (x0…x1, a betű előrelépésével) is megkapják.
function wordmarkShapes(cap, parts = WORDMARK) {
  const shapes = [];
  let x = 0;
  for (const [pi, part] of parts.entries()) {
    if (part.slash) {
      const w = cap * WORD.slashW;
      const g = cap * WORD.slashGap;
      x += cap * WORD.slashBefore;
      ['red', 'white', 'green'].forEach((key, i) => {
        const x0 = x + i * (w + g);
        const top = WORD.slashLean * SLANT * cap;
        const pts = [[x0, 0], [x0 + w, 0], [x0 + w + top, -cap], [x0 + top, -cap]];
        shapes.push({ key, pts, d: `M${pts.map((pt) => pt.join(' ')).join('L')}Z` });
      });
      x += 3 * w + 2 * g + cap * WORD.slashAfter;
      continue;
    }
    for (const ch of part.text) {
      const g = glyph(ch, x, 0, cap);
      shapes.push({ key: part.key, d: g.d, part: pi, x0: x, x1: x + g.advance });
      x += g.advance + (WORD.tracking * cap) / 688;
    }
  }
  return { shapes, width: x - (WORD.tracking * cap) / 688 };
}

// A felirat szélessége a dőléssel együtt (a jobb felső sarok a dőlés miatt cap·SLANT-tal kijjebb van).
function wordmarkWidth(cap, parts = WORDMARK) {
  return wordmarkShapes(cap, parts).width + SLANT * cap;
}

const WORD_COLORS = { text: COLORS.white, red: COLORS.red, white: COLORS.white, green: COLORS.green };

// A felirat a vásznon: (x, baseline) a bal alsó sarok. colors: a négy szín felülírása; a text lehet színátmenet is
// (CanvasGradient, a felirat saját koordinátáiban: 0…width, −cap…0). paint(ctx, width): a kitöltés után, a betűk
// vágásában fut (csillanás). parts: mint a wordmarkShapes-nél.
function drawWordmark(ctx, x, baseline, cap, { colors = {}, paint = null, parts = WORDMARK } = {}) {
  const fills = { ...WORD_COLORS, ...colors };
  const { shapes, width } = wordmarkShapes(cap, parts);
  ctx.save();
  ctx.translate(x, baseline);
  ctx.transform(1, 0, -SLANT, 1, 0, 0);
  const all = new Path2D();
  for (const s of shapes) {
    const p = new Path2D(s.d);
    ctx.fillStyle = typeof fills[s.key] === 'function' ? fills[s.key](ctx, width) : fills[s.key];
    ctx.fill(p);
    all.addPath(p);
  }
  if (paint) {
    ctx.clip(all);
    paint(ctx, width);
  }
  ctx.restore();
  return width;
}

function wordmarkSvg(cap, { colors = {} } = {}) {
  const fills = { ...WORD_COLORS, ...colors };
  const { shapes } = wordmarkShapes(cap);
  const byColor = new Map();
  for (const s of shapes) {
    const fill = fills[s.key];
    byColor.set(fill, (byColor.get(fill) || '') + s.d);
  }
  const paths = [...byColor].map(([fill, d]) => `<path d="${d}" fill="${fill}"/>`).join('');
  return `<g transform="matrix(1 0 ${-SLANT} 1 0 0)">${paths}</g>`;
}

// --- Elrendezések --------------------------------------------------------------------------------------------------

// Vízszintes elrendezés (jel balra, felirat jobbra): a célkereszt szárai a felirat magasságának LOCKUP.reach-szorosáig
// érnek, a jel közepe a nagybetűk közepével egy vonalban. cap: a felirat nagybetű-magassága.
const LOCKUP = { reach: 0.8, gap: 0.42 };

function lockupLayout(cap) {
  const reach = cap * LOCKUP.reach; // a szárak vége a középtől
  const markSize = (512 * reach) / CROSS_REACH;
  const markW = 2 * reach;
  const gap = cap * LOCKUP.gap;
  const wordW = wordmarkWidth(cap);
  return {
    markSize,
    width: markW + gap + wordW,
    height: Math.max(2 * reach, cap),
    // a kezdőponthoz (bal szél, a nagybetűk függőleges közepe) képest:
    mark: { cx: reach, cy: 0 },
    word: { x: markW + gap, baseline: cap / 2 },
  };
}

module.exports = {
  CROSS, CROSS_REACH, MARK_COLORS, crossRects, drawCrosshair, crosshairSvg,
  WORDMARK, SITEMARK, wordmarkShapes, wordmarkWidth, drawWordmark, wordmarkSvg,
  LOCKUP, lockupLayout,
};
