// Betűkörvonalak közvetlenül a TrueType-fájlból (assets/fonts/SairaCondensed-Black.ttf), külső csomag nélkül.
// A célkeresztes felirat („CS2 // HUN”) ebből készül: ugyanazok a körvonalak kerülnek a vászonra (Path2D) és az
// SVG-be, így a PNG, a GIF és a nyomdai SVG betűre pontosan egyforma.
//
// Csak az egyszerű (nem összetett) glifákat ismeri: a feliratban ékezetes betű nincs. A kerninget (GPOS) nem nézi, a
// betűközt a felirat maga állítja.
const fs = require('node:fs');
const path = require('node:path');

const FONT_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'SairaCondensed-Black.ttf');

function readFont(file) {
  const buf = fs.readFileSync(file);
  const tables = {};
  const count = buf.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const rec = 12 + i * 16;
    tables[buf.toString('latin1', rec, rec + 4)] = { offset: buf.readUInt32BE(rec + 8), length: buf.readUInt32BE(rec + 12) };
  }
  const need = (tag) => {
    if (!tables[tag]) throw new Error(`Hiányzó tábla a betűkészletben: ${tag}`);
    return tables[tag].offset;
  };
  const head = need('head');
  const unitsPerEm = buf.readUInt16BE(head + 18);
  const longLoca = buf.readInt16BE(head + 50) === 1;
  const numGlyphs = buf.readUInt16BE(need('maxp') + 4);
  const numHMetrics = buf.readUInt16BE(need('hhea') + 34);
  const capHeight = buf.readInt16BE(need('OS/2') + 88);

  // cmap: a 4-es formátumú (Unicode BMP) altábla.
  const cmapOffset = need('cmap');
  let sub = null;
  for (let i = 0; i < buf.readUInt16BE(cmapOffset + 2); i++) {
    const rec = cmapOffset + 4 + i * 8;
    const offset = cmapOffset + buf.readUInt32BE(rec + 4);
    if (buf.readUInt16BE(offset) === 4) { sub = offset; break; }
  }
  if (sub === null) throw new Error('Nincs 4-es formátumú cmap a betűkészletben');
  const segX2 = buf.readUInt16BE(sub + 6);
  const ends = sub + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const ranges = deltas + segX2;
  function glyphIndex(code) {
    for (let i = 0; i < segX2 / 2; i++) {
      const end = buf.readUInt16BE(ends + i * 2);
      if (code > end) continue;
      const start = buf.readUInt16BE(starts + i * 2);
      if (code < start) return 0;
      const delta = buf.readInt16BE(deltas + i * 2);
      const rangeAt = ranges + i * 2;
      const range = buf.readUInt16BE(rangeAt);
      if (range === 0) return (code + delta) & 0xffff;
      const g = buf.readUInt16BE(rangeAt + range + (code - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  }

  const hmtx = need('hmtx');
  const advance = (g) => buf.readUInt16BE(hmtx + Math.min(g, numHMetrics - 1) * 4);
  const loca = need('loca');
  const glyfStart = need('glyf');
  const glyphOffset = (g) => (longLoca ? buf.readUInt32BE(loca + g * 4) : buf.readUInt16BE(loca + g * 2) * 2);

  // Egy glifa kontúrjai: [{x, y, on}] pontlisták, betűegységben (y felfelé nő).
  function contours(g) {
    if (g >= numGlyphs) throw new Error(`Érvénytelen glifa: ${g}`);
    const start = glyphOffset(g);
    if (glyphOffset(g + 1) === start) return [];
    let p = glyfStart + start;
    const n = buf.readInt16BE(p);
    if (n < 0) throw new Error(`Összetett glifa (${g}): ezt az olvasó nem ismeri`);
    p += 10;
    const endPts = [];
    for (let i = 0; i < n; i++, p += 2) endPts.push(buf.readUInt16BE(p));
    const total = endPts.length ? endPts[endPts.length - 1] + 1 : 0;
    p += 2 + buf.readUInt16BE(p); // utasítások átugrása
    const flags = [];
    while (flags.length < total) {
      const f = buf[p++];
      flags.push(f);
      if (f & 8) for (let r = buf[p++]; r > 0; r--) flags.push(f);
    }
    const coords = (shortBit, sameBit) => {
      const out = [];
      let v = 0;
      for (const f of flags) {
        if (f & shortBit) { const d = buf[p++]; v += f & sameBit ? d : -d; }
        else if (!(f & sameBit)) { v += buf.readInt16BE(p); p += 2; }
        out.push(v);
      }
      return out;
    };
    const xs = coords(2, 16);
    const ys = coords(4, 32);
    const result = [];
    let first = 0;
    for (const end of endPts) {
      const pts = [];
      for (let i = first; i <= end; i++) pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
      result.push(pts);
      first = end + 1;
    }
    return result;
  }
  return { unitsPerEm, capHeight, glyphIndex, advance, contours };
}

// Kvadratikus TrueType-kontúrból SVG-útvonal, (ox, oy) eltolással és s nagyítással; az y tükrözve (lefelé nő).
function contourPath(pts, ox, oy, s) {
  const X = (pt) => +(ox + pt.x * s).toFixed(2);
  const Y = (pt) => +(oy - pt.y * s).toFixed(2);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const n = pts.length;
  if (!n) return '';
  // Kezdőpont: egy pontos (on-curve) pont, vagy ha nincs, az első két vezérlőpont közepe.
  let startIdx = pts.findIndex((pt) => pt.on);
  let start;
  if (startIdx === -1) { start = mid(pts[0], pts[1]); startIdx = 0; } else start = pts[startIdx];
  let d = `M${X(start)} ${Y(start)}`;
  let control = null;
  for (let k = 1; k <= n; k++) {
    const pt = pts[(startIdx + k) % n];
    if (pt.on) {
      d += control ? `Q${X(control)} ${Y(control)} ${X(pt)} ${Y(pt)}` : `L${X(pt)} ${Y(pt)}`;
      control = null;
    } else if (control) {
      const m = mid(control, pt);
      d += `Q${X(control)} ${Y(control)} ${X(m)} ${Y(m)}`;
      control = pt;
    } else control = pt;
  }
  if (control) d += `Q${X(control)} ${Y(control)} ${X(start)} ${Y(start)}`;
  return `${d}Z`;
}

let saira = null;
function font() {
  if (!saira) saira = readFont(FONT_PATH);
  return saira;
}

// Egy karakter útvonala: (x, baseline) az alapvonal bal vége, cap a nagybetű-magasság pixelben.
// Visszaad: { d, advance } (advance pixelben).
function glyph(ch, x, baseline, cap) {
  const f = font();
  const g = f.glyphIndex(ch.codePointAt(0));
  if (!g) throw new Error(`A betűkészletben nincs ilyen karakter: ${ch}`);
  const s = cap / f.capHeight;
  const d = f.contours(g).map((c) => contourPath(c, x, baseline, s)).join('');
  return { d, advance: f.advance(g) * s };
}

module.exports = { glyph, font, readFont };
