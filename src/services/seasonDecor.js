// Téli-karácsonyi hangulat a boton (a tulajdonos kérése, 2026-11-16: „A cs2hun discord botra is ráférne egy ilyen”), a
// weboldallal (website/public/boot.js) és a CS2 szerverrel (game-server/plugin/CS2HUN/SeasonCalendar.cs) azonos napokon:
// november 15. és január 6. között, magyar idő szerint, három szakaszban (novemberben tél, december 1-től karácsony,
// dec. 27-től új év). Letisztult, nem zsúfolt: a bot állapotsora és a képes kártyák háttere kap jégkék dért, egy nagy
// jégkristályt és finom hóesést (lásd lent); a szöveg ugyanolyan olvasható marad. A megvásárolt kártyatémát nem díszítjük.
//
// SEASON_THEME: auto (a naptár szerint; alap), on (mindig, kipróbáláshoz), off (soha).

// A modul a weboldal kártyaszerkesztőjének böngészős csomagjába is bekerül (website/public/card-renderer.js): ott nincs
// process, a beállítás ilyenkor üres (auto).
function envMode() {
  return typeof process !== 'undefined' && process.env ? process.env.SEASON_THEME : undefined;
}

// A weboldal jégkékje (website/public/season.css: --frost, --frost-2).
const FROST = '#d9edff';
const FROST_2 = '#a9d3ff';

function hungaryDate(date) {
  // Magyar naptári nap (nyári időszámítással is helyes), az Intl időzóna-adatbázisával.
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', month: 'numeric', day: 'numeric' })
    .formatToParts(date);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { month: pick('month'), day: pick('day') };
}

// null (nincs téli hangulat), 'winter' (nov. 15–30.), 'xmas' (dec. 1–26.) vagy 'newyear' (dec. 27. – jan. 6.).
function seasonPhase(date = new Date(), mode = envMode()) {
  const setting = String(mode ?? '').trim().toLowerCase();
  if (setting === 'off') return null;
  const { month, day } = hungaryDate(date);
  let phase = null;
  if (month === 11 && day >= 15) phase = 'winter';
  else if (month === 12 && day <= 26) phase = 'xmas';
  else if ((month === 12 && day >= 27) || (month === 1 && day <= 6)) phase = 'newyear';
  if (!phase && (setting === 'on' || setting === 'xmas')) phase = 'winter';
  return phase;
}

// A bot állapotsora szakaszonként. Csak az alap állapotszöveget cseréli: ha a BOT_STATUS_TEXT-ben saját szöveg van, az marad.
const STATUS_TEXT = Object.freeze({
  winter: '❄️ Téli szezon · cs2hun.hu',
  xmas: '🎄 Boldog karácsonyt! · cs2hun.hu',
  newyear: '🎆 Boldog új évet! · cs2hun.hu',
});

function seasonalStatusText(baseText, defaultText, date = new Date(), mode = envMode()) {
  if (!baseText || baseText !== defaultText) return baseText;
  const phase = seasonPhase(date, mode);
  return phase ? STATUS_TEXT[phase] : baseText;
}

// Determinisztikus álvéletlen (mindig ugyanaz a minta ugyanarra a méretre: a kártyák nem „villognak”, a próbák stabilak).
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- A téli dísz ------------------------------------------------------------------------------------------------------
// 2026-11-16, a tulajdonos második kérése: a fényfüzér „elég gagyi”, legyen „letisztult, komoly, profi”, lehet erősebb is.
// Ezért a dísz három, visszafogott, de jól látható rétegből áll, ugyanazokkal a jégkék színekkel, mint a weboldalon:
//   1. dér: felül halvány jégkék derengés, a legtetején egy vékony, középen erősebb fényvonal (mint egy prémium felület
//      kiemelővonala);
//   2. kristály: egy nagy, hatágú, éles hópehely vízjelként a jobb felső sarokban (félig kilógva a kártyáról) és egy
//      kisebb a bal alsóban;
//   3. hóesés: kevés, mélységélesség-szerű pehely – apró, éles pöttyök és néhány lágy, elmosódott folt –, felül sűrűbben.
// Mindhárom a háttér után, a tartalom alá kerül, így a szöveg és a számok olvashatósága nem változik.

const FROST_RGB = '217, 237, 255';
const FROST_2_RGB = '169, 211, 255';

// Hatágú, ágas hópehely-kristály (mint egy makrofotón): minden ágon két pár, kifelé 60°-ban nyíló mellékág és egy kis villa
// a csúcsnál, középen hatszög. Egyetlen útvonal, egyszerre húzva: az átfedések nem világosodnak ki.
function crystalPath(ctx, cx, cy, radius) {
  ctx.beginPath();
  const inner = radius * 0.16;
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    ctx.moveTo(cx + dx * inner, cy + dy * inner);
    ctx.lineTo(cx + dx * radius, cy + dy * radius);
    for (const [at, length] of [[0.34, 0.17], [0.58, 0.15], [0.8, 0.09]]) {
      const bx = cx + dx * radius * at;
      const by = cy + dy * radius * at;
      for (const turn of [-Math.PI / 3, Math.PI / 3]) {
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(angle + turn) * radius * length, by + Math.sin(angle + turn) * radius * length);
      }
    }
  }
  for (let i = 0; i <= 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const x = cx + Math.cos(angle) * inner;
    const y = cy + Math.sin(angle) * inner;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function drawCrystal(ctx, cx, cy, radius, alpha) {
  ctx.save();
  // Halvány fény a kristály mögött: így nem rajz, hanem fénylő jégkristály hatása van.
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 1.15);
  glow.addColorStop(0, `rgba(${FROST_2_RGB}, ${alpha * 0.9})`);
  glow.addColorStop(1, `rgba(${FROST_2_RGB}, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(cx - radius * 1.2, cy - radius * 1.2, radius * 2.4, radius * 2.4);
  crystalPath(ctx, cx, cy, radius);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, radius / 42);
  ctx.strokeStyle = `rgba(${FROST_RGB}, ${alpha})`;
  ctx.shadowColor = `rgba(${FROST_2_RGB}, ${Math.min(1, alpha * 4)})`;
  ctx.shadowBlur = Math.max(6, radius / 12);
  ctx.stroke();
  ctx.restore();
}

// 1. Dér: felül jégkék derengés, a legtetején a fényvonal (a kártya lekerekített széle levágja a két végét).
function drawFrostEdge(ctx, width, height, { strength = 1 } = {}) {
  ctx.save();
  const depth = Math.min(height, 240);
  const frost = ctx.createLinearGradient(0, 0, 0, depth);
  frost.addColorStop(0, `rgba(${FROST_2_RGB}, ${0.14 * strength})`);
  frost.addColorStop(1, `rgba(${FROST_2_RGB}, 0)`);
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, depth);
  // A fényvonal alatt egy lapos, ovális derengés középen.
  ctx.save();
  ctx.translate(width / 2, 0);
  ctx.scale(1, 0.16);
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.42);
  halo.addColorStop(0, `rgba(${FROST_RGB}, ${0.22 * strength})`);
  halo.addColorStop(1, `rgba(${FROST_RGB}, 0)`);
  ctx.fillStyle = halo;
  ctx.fillRect(-width / 2, 0, width, width * 0.42);
  ctx.restore();
  const line = ctx.createLinearGradient(0, 0, width, 0);
  line.addColorStop(0, `rgba(${FROST_RGB}, 0)`);
  line.addColorStop(0.5, `rgba(${FROST_RGB}, ${0.62 * strength})`);
  line.addColorStop(1, `rgba(${FROST_RGB}, 0)`);
  ctx.fillStyle = line;
  ctx.fillRect(0, 0, width, 2);
  ctx.restore();
}

// 2. Kristályok: a nagy a jobb felső sarokban, a kicsi a bal alsóban, mindkettő részben a kártyán kívül.
function drawCrystals(ctx, width, height, { strength = 1 } = {}) {
  const big = Math.max(100, Math.min(200, height * 0.5));
  drawCrystal(ctx, width - big * 0.62, big * 0.52, big, 0.13 * strength);
  const small = big * 0.46;
  drawCrystal(ctx, small * 0.7, height - small * 0.62, small, 0.1 * strength);
}

// 3. Hóesés: apró, éles pöttyök (a fókuszban lévő pelyhek) és néhány lágy, elmosódott folt (a közeli, életlen pelyhek).
function drawSnowfall(ctx, width, height, { strength = 1 } = {}) {
  ctx.save();
  const random = mulberry32(width * 7919 + height * 104729);
  const count = Math.max(14, Math.round((width * height) / 9000));
  for (let i = 0; i < count; i += 1) {
    const x = random() * width;
    // Felül sűrűbb (mintha onnan hullana), lefelé ritkul.
    const y = (random() ** 1.7) * height;
    const kind = random();
    if (kind < 0.72) {
      const radius = 0.9 + random() * 1.3;
      ctx.fillStyle = `rgba(${FROST_RGB}, ${(0.2 + random() * 0.16) * strength})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const radius = kind < 0.93 ? 3 + random() * 4 : 8 + random() * 7;
      const alpha = (kind < 0.93 ? 0.16 + random() * 0.1 : 0.07 + random() * 0.05) * strength;
      const soft = ctx.createRadialGradient(x, y, 0, x, y, radius);
      soft.addColorStop(0, `rgba(${FROST_RGB}, ${alpha})`);
      soft.addColorStop(0.55, `rgba(${FROST_RGB}, ${alpha * 0.7})`);
      soft.addColorStop(1, `rgba(${FROST_RGB}, 0)`);
      ctx.fillStyle = soft;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
  }
  ctx.restore();
}

// A dér, a kristályok és a hóesés együtt (a háttér után, a tartalom előtt).
function drawWinterOverlay(ctx, width, height, options = {}) {
  drawFrostEdge(ctx, width, height, options);
  drawCrystals(ctx, width, height, options);
  drawSnowfall(ctx, width, height, options);
}

// Ünnepi fény (a tulajdonos kérése, 2026-11-16: „az egésznek legyen téli karácsonyi hangulata”): a weboldal záró
// felhívásának piros–jégkék fénye (website/public/season.css, .cta__box) a kártyán is. Bal alul meleg, piros derengés,
// jobb fent jégkék; mindkettő a kártya szélén, a tartalom alatt alig érezhető.
function drawHolidayGlow(ctx, width, height, { strength = 1 } = {}) {
  ctx.save();
  const reach = Math.max(width, height) * 0.5;
  const red = ctx.createRadialGradient(width * 0.04, height * 1.04, 0, width * 0.04, height * 1.04, reach);
  red.addColorStop(0, `rgba(214, 32, 46, ${0.2 * strength})`);
  red.addColorStop(0.55, `rgba(214, 32, 46, ${0.07 * strength})`);
  red.addColorStop(1, 'rgba(214, 32, 46, 0)');
  ctx.fillStyle = red;
  ctx.fillRect(0, 0, width, height);
  const frost = ctx.createRadialGradient(width * 0.94, -height * 0.04, 0, width * 0.94, -height * 0.04, reach * 0.8);
  frost.addColorStop(0, `rgba(${FROST_2_RGB}, ${0.13 * strength})`);
  frost.addColorStop(1, `rgba(${FROST_2_RGB}, 0)`);
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

// Jégkék gyűrű egy kerek kép (pl. a szerver ikonja) köré: a téli dísz egyetlen, a tartalomhoz tartozó eleme.
function drawFrostRing(ctx, cx, cy, radius, { width = 3 } = {}) {
  ctx.save();
  const ring = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  ring.addColorStop(0, `rgba(${FROST_RGB}, 0.95)`);
  ring.addColorStop(0.5, `rgba(${FROST_2_RGB}, 0.75)`);
  ring.addColorStop(1, `rgba(${FROST_RGB}, 0.35)`);
  ctx.strokeStyle = ring;
  ctx.lineWidth = width;
  ctx.shadowColor = `rgba(${FROST_2_RGB}, 0.6)`;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// A hívók ezt használják: ha most nincs téli hangulat, nem rajzol semmit. A háttér után, a tartalom előtt hívandó.
// options.glow: false, ha a kártyának saját fényei vannak, amelyekkel ütközne.
function drawSeasonDecor(ctx, width, height, options = {}) {
  const phase = options.phase === undefined ? seasonPhase(options.date) : options.phase;
  if (!phase) return false;
  if (options.glow !== false) drawHolidayGlow(ctx, width, height, options);
  drawWinterOverlay(ctx, width, height, options);
  return true;
}

module.exports = {
  FROST,
  FROST_2,
  STATUS_TEXT,
  seasonPhase,
  seasonalStatusText,
  drawFrostEdge,
  drawCrystals,
  drawSnowfall,
  drawWinterOverlay,
  drawHolidayGlow,
  drawFrostRing,
  drawSeasonDecor,
};
