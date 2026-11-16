// Téli-karácsonyi hangulat a boton (a tulajdonos kérése, 2026-11-16: „A cs2hun discord botra is ráférne egy ilyen”), a
// weboldallal (website/public/boot.js) és a CS2 szerverrel (game-server/plugin/CS2HUN/SeasonCalendar.cs) azonos napokon:
// november 15. és január 6. között, magyar idő szerint, három szakaszban (novemberben tél, december 1-től karácsony,
// dec. 27-től új év). Igényes, nem zsúfolt: a bot állapotsora és a nyilvános képes kártyák háttere kap egy halvány
// hópehely-mintát és jégkék fényt; a szöveg ugyanolyan olvasható marad. A /rank kártya (saját téma, saját szín) nem változik.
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

// Hatágú hópehely vonalakból (a nagyobbaknak kis ágai is vannak), mint a weboldal hópehely-jele. Az ágak egyetlen útvonal,
// egyszerre húzva: így a középpontban az átfedések nem világosodnak ki (egy-egy ág külön húzva ott fényes pöttyöt adna).
function drawFlake(ctx, x, y, radius, alpha) {
  ctx.save();
  ctx.strokeStyle = `rgba(217, 237, 255, ${alpha})`;
  // Legalább 1,25 képpont: az 1 képpontos vonalakat a rajzoló vékony vonalként húzza, és a metszéspontjukban halmozza a
  // fényt (a pehely közepe kivilágosodna); a vastagabb vonal egyetlen, egyenletes folt.
  ctx.lineWidth = Math.max(1.25, radius / 6);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx * radius, y + dy * radius);
    if (radius >= 7) {
      // Két kis ág az ág kétharmadánál, ±45°-ban kifelé.
      const bx = x + dx * radius * 0.58;
      const by = y + dy * radius * 0.58;
      const branch = radius * 0.3;
      for (const turn of [-Math.PI / 4, Math.PI / 4]) {
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(angle + turn) * branch, by + Math.sin(angle + turn) * branch);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

// A kártya hátterére (a háttér után, a tartalom előtt): felül halvány jégkék dér, és szórt, kis hópelyhek és pöttyök. A
// sűrűség a területtel arányos, a pelyhek halványak, így a szöveg alatt sem zavarnak.
function drawWinterOverlay(ctx, width, height, { strength = 1 } = {}) {
  ctx.save();
  const frost = ctx.createLinearGradient(0, 0, 0, Math.min(height, 260));
  frost.addColorStop(0, `rgba(169, 211, 255, ${0.13 * strength})`);
  frost.addColorStop(1, 'rgba(169, 211, 255, 0)');
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, Math.min(height, 260));

  const random = mulberry32(width * 7919 + height * 104729);
  const flakes = Math.max(10, Math.round((width * height) / 26000));
  const placed = [];
  for (let i = 0; i < flakes; i += 1) {
    const big = random() < 0.28;
    const radius = big ? 6 + random() * 6 : 2.5 + random() * 3;
    const alpha = (big ? 0.10 + random() * 0.12 : 0.12 + random() * 0.16) * strength;
    // A pelyhek nem fedik egymást (az egymásra eső pelyhek fényes csomót adnának): néhány próbálkozásból az első szabad hely.
    let spot = null;
    for (let attempt = 0; attempt < 8 && !spot; attempt += 1) {
      const x = random() * width;
      // Felül sűrűbb (mintha onnan hullana), lefelé ritkul.
      const y = (random() ** 1.6) * height;
      if (placed.every((other) => Math.hypot(other.x - x, other.y - y) > other.radius + radius + 6)) spot = { x, y };
    }
    if (!spot) continue;
    placed.push({ ...spot, radius });
    const { x, y } = spot;
    if (radius < 3.4) {
      ctx.fillStyle = `rgba(217, 237, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawFlake(ctx, x, y, radius, alpha);
    }
  }
  ctx.restore();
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
  frost.addColorStop(0, `rgba(160, 205, 255, ${0.13 * strength})`);
  frost.addColorStop(1, 'rgba(160, 205, 255, 0)');
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

// A fényfüzér izzói: piros (a márka karácsonyi pirosa), meleg arany és jégkék, ebben a sorrendben ismétlődve.
const LIGHT_COLORS = Object.freeze([[255, 90, 103], [255, 210, 122], [169, 211, 255]]);
// A füzér (az izzók fénykörével együtt) legfeljebb ennyi képpontra lóg le a kártya tetejéről (a próba is ezt
// ellenőrzi); maguk az izzók 27 képpontig érnek, így a kártyák felső margójában (legalább 28 képpont) maradnak.
const LIGHT_STRING_DEPTH = 40;

function drawBulb(ctx, x, y, [r, g, b], strength) {
  // Fénykör az izzó körül, alatta a foglalat, majd maga az izzó egy kis csillanással. A Discord a kártyát kb. fele
  // akkorának mutatja, ezért az izzó 10×14 képpontos: így ott is kivehető.
  const glow = ctx.createRadialGradient(x, y + 11, 0, x, y + 11, 20);
  glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${0.42 * strength})`);
  glow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(x - 20, y - 9, 40, 40);
  ctx.fillStyle = `rgba(22, 30, 48, ${0.95 * strength})`;
  ctx.fillRect(x - 3, y - 1, 6, 5);
  ctx.beginPath();
  ctx.ellipse(x, y + 11, 5, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.95 * strength})`;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - 1.6, y + 8.6, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 255, 255, ${0.7 * strength})`;
  ctx.fill();
}

// Fényfüzér a kártya tetején: vékony, ívesen belógó drót, ívenként három izzóval. Determinisztikus (a méretből számol),
// így ugyanaz a kártya mindig ugyanúgy néz ki.
function drawLightString(ctx, width, { strength = 1, span = 150 } = {}) {
  const spans = Math.max(2, Math.round(width / span));
  const step = width / spans;
  const hookY = 0;
  const sag = 9;
  const at = (x0, x1, t) => ({
    x: x0 + (x1 - x0) * t,
    // Másodfokú Bézier-ív, a kontrollpont 2×sag mélyen: az ív közepe sag mélyen lóg.
    y: hookY + 4 * sag * t * (1 - t),
  });
  ctx.save();
  ctx.strokeStyle = `rgba(200, 222, 255, ${0.3 * strength})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let index = 0; index < spans; index += 1) {
    const x0 = index * step;
    ctx.moveTo(x0, hookY);
    ctx.quadraticCurveTo(x0 + step / 2, hookY + sag * 2, x0 + step, hookY);
  }
  ctx.stroke();
  let bulb = 0;
  for (let index = 0; index < spans; index += 1) {
    const x0 = index * step;
    for (const t of [0.22, 0.5, 0.78]) {
      const point = at(x0, x0 + step, t);
      drawBulb(ctx, point.x, point.y, LIGHT_COLORS[bulb % LIGHT_COLORS.length], strength);
      bulb += 1;
    }
  }
  ctx.restore();
}

// Mikulássapka, mint a weboldal logóján (website/public/season.css, --santa-hat: ugyanaz a 64×48-as rajz és színek). A
// (x, y) pont a karima közepe, width a sapka szélessége, angle az elforgatás (radián). Csak téli szakaszban hívandó.
function drawSantaHat(ctx, x, y, width, angle = 0) {
  const scale = width / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.translate(-31, -38.5);
  ctx.shadowColor = 'rgba(4, 8, 18, 0.45)';
  ctx.shadowBlur = 8 / scale;
  ctx.shadowOffsetY = 2 / scale;
  // A sapka teste (M9 36 C12 16 26 6 43 9 c4 1 8 4 10 8 l5 19 z), felül világosabb pirossal.
  const body = ctx.createLinearGradient(0, 8, 0, 36);
  body.addColorStop(0, '#e8323f');
  body.addColorStop(1, '#b81824');
  ctx.beginPath();
  ctx.moveTo(9, 36);
  ctx.bezierCurveTo(12, 16, 26, 6, 43, 9);
  ctx.bezierCurveTo(47, 10, 51, 13, 53, 17);
  ctx.lineTo(58, 36);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  // Karima és bojt: a weboldal törtfehérje.
  ctx.fillStyle = '#f4f1ea';
  ctx.beginPath();
  ctx.roundRect(3, 33, 56, 11, 5.5);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(52, 9, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// A hívók ezt használják: ha most nincs téli hangulat, nem rajzol semmit. A háttér után, a tartalom előtt hívandó.
// options.lights: false, ha a kártya tetején nincs hely a fényfüzérnek; options.glow: false, ha a kártyának saját
// fényei vannak, amelyekkel ütközne.
function drawSeasonDecor(ctx, width, height, options = {}) {
  const phase = options.phase === undefined ? seasonPhase(options.date) : options.phase;
  if (!phase) return false;
  if (options.glow !== false) drawHolidayGlow(ctx, width, height, options);
  drawWinterOverlay(ctx, width, height, options);
  if (options.lights !== false) drawLightString(ctx, width, options);
  return true;
}

module.exports = {
  FROST,
  FROST_2,
  STATUS_TEXT,
  LIGHT_STRING_DEPTH,
  seasonPhase,
  seasonalStatusText,
  drawWinterOverlay,
  drawHolidayGlow,
  drawLightString,
  drawSantaHat,
  drawSeasonDecor,
};
