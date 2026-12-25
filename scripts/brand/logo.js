// A CS2 HUN logója (2026-12-25): a Discord-szerverikon katonája, egyedül, a magyar zászló színeiben. Itt áll össze a logó egyetlen
// példánya; az alakzat: scripts/brand/logo-alak.json (készítője: scripts/brand/logo_alak.py). A képeket a scripts/render-brand.js
// készíti belőle (web és logo cél). Leírás: docs/arculat.md.
const { keret: [LEFT, TOP, RIGHT, BOTTOM], utvonal: SOLDIER } = require('./logo-alak.json');

const FLAG = ['#e5334a', '#f7f8f6', '#27a463'];
const BACKGROUND = '#0b110e'; // a weboldal háttere (styles.css: --bg)
const round = (v) => Math.round(v * 100) / 100;

const file = (x, y, width, height, body) => ({
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[x, y, width, height].map(round).join(' ')}">${body}</svg>\n`,
  width,
  height,
});

// A három, egyenlő magas sáv: egyetlen alakzat színátmenettel, éles határokkal, így nincs rajta illesztés.
const [red, white, green] = FLAG;
const STRIPES = `<linearGradient id="z" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${TOP}" y2="${BOTTOM}">`
  + `<stop offset=".34" stop-color="${red}"/><stop offset=".34" stop-color="${white}"/><stop offset=".66" stop-color="${white}"/><stop offset=".66" stop-color="${green}"/>`
  + '</linearGradient>';

// A katona átlátszó háttérrel. mono: egyetlen színnel; outline: vékony körvonal (világos háttéren, hogy a fehér sáv látsszon).
function logo({ mono = null, outline = null } = {}) {
  const pad = outline ? 3 : 0;
  const line = outline ? `<path fill="none" stroke="${outline}" stroke-width="5" stroke-linejoin="round" d="${SOLDIER}"/>` : '';
  return file(LEFT - pad, TOP - pad, RIGHT - LEFT + 2 * pad, BOTTOM - TOP + 2 * pad,
    mono ? `<path fill="${mono}" d="${SOLDIER}"/>` : `${STRIPES}${line}<path fill="url(#z)" d="${SOLDIER}"/>`);
}

// Négyzetes ikon (512×512): a katona az oldal sötét hátterén. A Google és a Discord kör alakúra vágja: a rajz azon belül marad.
// radius: a sarkok sugara.
function icon({ radius = 0, scale = 2.2 } = {}) {
  const at = [256 - ((LEFT + RIGHT) / 2) * scale, 256 - ((TOP + BOTTOM) / 2) * scale].map(round).join(' ');
  return file(0, 0, 512, 512, `<rect width="512" height="512"${radius ? ` rx="${radius}"` : ''} fill="${BACKGROUND}"/>${STRIPES}`
    + `<path fill="url(#z)" transform="translate(${at}) scale(${scale})" d="${SOLDIER}"/>`);
}

module.exports = { logo, icon, BACKGROUND };
