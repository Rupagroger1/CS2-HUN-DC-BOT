// A CS2 HUN logója (2026-12-25): a Discord-szerverikon jele (C, katona, S) a felirat elején, utána a 2 és a HUN ugyanazokból
// a betűkből; a katona a magyar zászló színeiben. Az ikon a Discordéval azonos felépítésű: zászló, a fehér sávon a fekete jel.
// Itt áll össze a logó egyetlen példánya; az alakzatok: scripts/brand/logo-alak.json (készítője: scripts/brand/logo_alak.py).
// A képeket a scripts/render-brand.js készíti belőle (web és logo cél). Leírás: docs/arculat.md.
const SHAPES = require('./logo-alak.json');

const PATHS = SHAPES.utvonal;
const [, SOLDIER_TOP, , SOLDIER_BOTTOM] = SHAPES.keret.katona;
const COLORS = {
  text: '#eff4f0', // a felirat sötét háttéren (styles.css: --text)
  soldier: ['#e5334a', '#f7f8f6', '#27a463'],
  flag: ['#d2293d', '#f7f8f6', '#1f8450'],
  ink: '#0b0f0d', // a jel a zászlón
};

const GAP = 13; // betűköz, ugyanannyi, mint a C, a katona és az S közt
const SPACE = 52; // szóköz a 2 és a HUN közt
const LEFT = SHAPES.keret.C[0];
const TWO_X = 418; // a 2 talpának bal széle, GAP-re az S-től
const HUN_X = TWO_X + SHAPES.szelesseg['2'] + SPACE;
const round = (v) => Math.round(v * 100) / 100;

const glyph = (ch, fill, x = 0) => `<path fill="${fill}"${x ? ` transform="translate(${round(x)} 0)"` : ''} d="${PATHS[ch]}"/>`;

// A HUN betűi az x-től (a H talpának bal széle); vissza: a rajz és a jobb széle.
function hun(x, fill) {
  let pen = x;
  let body = '';
  let right = x;
  for (const ch of 'HUN') {
    body += glyph(ch, fill, pen);
    right = pen + SHAPES.keret[ch][2];
    pen += SHAPES.szelesseg[ch] + GAP;
  }
  return { body, right };
}

// A katona a zászló három, egyenlő magas sávjával: egyetlen alakzat színátmenettel, éles határokkal, így nincs rajta illesztés.
function soldierFill() {
  const [red, white, green] = COLORS.soldier;
  return `<linearGradient id="z" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${SOLDIER_TOP}" y2="${SOLDIER_BOTTOM}">`
    + `<stop offset=".34" stop-color="${red}"/><stop offset=".34" stop-color="${white}"/><stop offset=".66" stop-color="${white}"/><stop offset=".66" stop-color="${green}"/>`
    + '</linearGradient>';
}

// C, katona, S. mono: minden egy színnel. outline: a katona köré húzott vonal színe (világos háttéren, hogy a fehér sávja látsszon).
function mark({ text = COLORS.text, mono = null, outline = null } = {}) {
  const ink = mono || text;
  const soldier = mono
    ? glyph('katona', mono)
    : `${soldierFill()}${outline ? `<path fill="none" stroke="${outline}" stroke-width="5" stroke-linejoin="round" d="${PATHS.katona}"/>` : ''}${glyph('katona', 'url(#z)')}`;
  return glyph('C', ink) + glyph('S', ink) + soldier;
}

// pad: ennyivel nagyobb a kép a rajznál (a világos háttérre szánt változat körvonala a rajz szélén kívülre is kiér).
const grow = (box, pad) => ({ x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad });
const file = (box, body, { outline } = {}) => finish(grow(box, outline ? 3 : 0), body);
const finish = (box, body) => ({
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[box.x, box.y, box.width, box.height].map(round).join(' ')}">${body}</svg>\n`,
  ...box,
});
const boxOf = (right, bottom = SOLDIER_BOTTOM) => ({ x: LEFT, y: SOLDIER_TOP, width: right - LEFT, height: bottom - SOLDIER_TOP });

// Vízszintes logó, egy sorban: CS2 HUN.
function logo(options = {}) {
  const ink = options.mono || options.text || COLORS.text;
  const tail = hun(HUN_X, ink);
  return file(boxOf(tail.right), mark(options) + glyph('2', ink, TWO_X) + tail.body, options);
}

// Kétsoros logó keskeny helyre: a HUN pontosan a CS2 szélességére nagyítva alatta.
function stacked(options = {}) {
  const ink = options.mono || options.text || COLORS.text;
  const right = TWO_X + SHAPES.keret['2'][2];
  const second = hun(0, ink);
  const k = (right - LEFT + 14) / second.right; // a dőlés miatt a H talpa kicsit balra kilóg: így optikailag egy vonalban vannak
  const top = SOLDIER_BOTTOM + 10;
  const { felso, also } = SHAPES.betuk;
  const box = boxOf(right, top + (also - felso) * k);
  box.x -= 14;
  box.width += 14;
  return file(box, `${mark(options)}${glyph('2', ink, TWO_X)}<g transform="translate(${round(box.x)} ${round(top - felso * k)}) scale(${round(k * 100) / 100})">${second.body}</g>`, options);
}

// Csak a jel: C, katona, S.
const sign = (options = {}) => file(boxOf(SHAPES.keret.S[2]), mark(options), options);

// A négyzetes ikon (512×512): a szerverikon síkban. scale: a jel mérete a szerverikonéhoz képest; radius: a sarkok sugara.
function icon({ scale = 1.12, radius = 0 } = {}) {
  const [red, white, green] = COLORS.flag;
  const top = 256 - 106 * scale;
  const bottom = 256 + 106 * scale;
  const centerX = (LEFT + SHAPES.keret.S[2]) / 2;
  const centerY = (SOLDIER_TOP + SOLDIER_BOTTOM) / 2;
  const flag = `<path fill="${white}" d="M0 0H512V512H0Z"/><path fill="${red}" d="M0 0H512V${round(top)}H0Z"/><path fill="${green}" d="M0 ${round(bottom)}H512V512H0Z"/>`;
  const drawn = `${flag}<g transform="translate(${round(256 - centerX * scale)} ${round(256 - centerY * scale)}) scale(${scale})">${mark({ mono: COLORS.ink })}</g>`;
  return file({ x: 0, y: 0, width: 512, height: 512 }, radius
    ? `<clipPath id="k"><rect width="512" height="512" rx="${radius}"/></clipPath><g clip-path="url(#k)">${drawn}</g>` : drawn);
}

module.exports = { logo, stacked, sign, icon };
