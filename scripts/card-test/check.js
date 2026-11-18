// A kártyamérő (probe.js) feljegyzéseinek értékelése. A Discord a kártyákat legfeljebb 550 px szélesen mutatja (az 1100 px
// széles kártyát a felére kicsinyíti), ezért:
//   1. betűméret: a chatben legalább 9 px (1100 px-es kártyán legalább 18 px; a szokásos alsó határ 22 px, a 18–21 px
//      csak a szűk helyre igazított szövegeknek jár);
//   2. kontraszt: a világos szöveg a sötét kártyaalapon (#0e1428) legalább 6:1, ha a chatben 14 px-nél kisebb
//      (a halvány, 50–60%-os szürke szöveg a kicsinyített képen olvashatatlan);
//   3. fényfolt: a teljes szélességű (vagy magasságú) sávra festett sugárirányú fény nem érhet véget a kártyán belül,
//      mert ott éles vízszintes (függőleges) vonal marad (2026-11-17: az aknamező, a blackjack és a nyerőgép hibája).
//
//   node scripts/card-test/check.js /tmp/kartyak.jsonl [legalább ennyi különböző kártyarajzoló]
// (a CI 15-öt kér: ha a mérő valamiért nem futna a próbák alatt, az is hiba legyen)
const fs = require('fs');

const file = process.argv[2] ?? process.env.CARD_PROBE_OUT;
const minModules = Number.parseInt(process.argv[3] ?? '1', 10) || 1;
if (!file || !fs.existsSync(file)) {
  console.error(`Nincs mérési fájl: ${file ?? '(nincs megadva)'}. Futtasd előbb a próbákat a probe.js-sel (lásd a fájl elejét).`);
  process.exit(1);
}

const BACKGROUND = [14, 20, 40];
const MIN_DISPLAY_PX = 9;
const MIN_CONTRAST = 6;

// Díszítés, nem olvasandó szöveg (vagy szándékos szélsőség), ezért kimarad:
const DECORATIVE = [
  { module: 'blackjackCard.js', test: (r) => r.text === 'HUN' }, // a kártyalap hátoldalának logója
  { module: 'blackjackCard.js', test: (r) => r.text.length === 1 && r.px <= 18 }, // a zseton peremfelirata
  { module: 'rankCard.js', test: (r) => /kredit$/.test(r.text) && r.px >= 16 }, // a kreditkártya 9 jegyű próbaértéke
  { module: '*', test: (r) => /^[\s·•|]+$/.test(r.text) }, // elválasztó pontok
  { module: 'coinflipCard.js', test: (r) => r.color === '#7a4c06' }, // az érme gravírozása (a kis érmeikonon is)
];

function parseColor(value) {
  const rgb = /rgba?\(([^)]*)\)/i.exec(value);
  if (rgb) {
    const parts = rgb[1].split(',').map((part) => Number.parseFloat(part));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1 };
  }
  return { r: 255, g: 255, b: 255, a: 1 }; // színátmenet vagy ismeretlen: világosnak vesszük
}

function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastOnCard(record) {
  const { r, g, b, a } = parseColor(record.color);
  const alpha = a * (record.globalAlpha ?? 1);
  const mixed = [r, g, b].map((c, i) => alpha * c + (1 - alpha) * BACKGROUND[i]);
  const l1 = luminance(mixed);
  const l2 = luminance(BACKGROUND);
  // Világos (sötét alapra szánt) szöveg: ennél sötétebb szöveg a saját világos alapján van (címke, érme, zseton).
  return { ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), light: luminance([r, g, b]) > 0.2 };
}

const records = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const texts = records.filter((r) => r.kind === 'text');
const glows = records.filter((r) => r.kind === 'glow');
const problems = new Map();
const note = (key, message) => { if (!problems.has(key)) problems.set(key, message); };

for (const record of texts) {
  const module = record.at.split(':')[0];
  if (DECORATIVE.some((rule) => (rule.module === '*' || rule.module === module) && rule.test(record))) continue;
  const display = record.px * Math.min(1, 550 / record.width);
  if (display < MIN_DISPLAY_PX) {
    note(`size ${record.at} ${record.px}`, `túl kicsi szöveg: ${record.at}, ${record.px} px (a chatben ${display.toFixed(1)} px): „${record.text}”`);
  }
  const { ratio, light } = contrastOnCard(record);
  // Sötét szöveg (pl. aranyszínű címkén, érmén) a saját világos alapján van, azt itt nem lehet megítélni.
  if (light && display < 14 && ratio < MIN_CONTRAST) {
    note(`contrast ${record.at} ${record.color}`, `túl halvány szöveg: ${record.at}, kontraszt ${ratio.toFixed(1)}:1 (${record.color}): „${record.text}”`);
  }
}

for (const glow of glows) {
  const { rect, spot, W, H } = glow;
  const visible = {
    top: Math.max(0, spot.y - spot.r), bottom: Math.min(H, spot.y + spot.r),
    left: Math.max(0, spot.x - spot.r), right: Math.min(W, spot.x + spot.r),
  };
  const fullWidth = rect.x <= 1 && rect.x + rect.w >= W - 1;
  const fullHeight = rect.y <= 1 && rect.y + rect.h >= H - 1;
  const cutBelow = rect.y + rect.h < visible.bottom - 1;
  const cutAbove = rect.y > visible.top + 1;
  const cutRight = rect.x + rect.w < visible.right - 1;
  const cutLeft = rect.x > visible.left + 1;
  if ((fullWidth && (cutBelow || cutAbove)) || (fullHeight && (cutLeft || cutRight))) {
    note(`glow ${glow.at}`, `félbevágott fényfolt (éles vonal a háttérben): ${glow.at}, a folt ${Math.round(spot.r)} px sugarú, a festett sáv ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.w)}×${Math.round(rect.h)}, a kártya ${W}×${H}`);
  }
}

const modules = new Set(texts.map((r) => r.at.split(':')[0]));
console.log(`Kártyamérés: ${texts.length} szöveg és ${glows.length} fényfolt, ${modules.size} rajzoló: ${[...modules].sort().join(', ')}`);
if (modules.size < minModules) {
  console.log(`FAIL  csak ${modules.size} kártyarajzoló futott (legalább ${minModules} kell) – a mérő nem futott a próbák alatt?`);
  process.exit(1);
}
if (problems.size) {
  for (const message of problems.values()) console.log(`FAIL  ${message}`);
  console.log(`${problems.size} hiba`);
  process.exit(1);
}
console.log('PASS  minden kártyaszöveg elég nagy és elég világos, nincs félbevágott fényfolt');
