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

// A hívók ezt használják: ha most nincs téli hangulat, nem rajzol semmit.
function drawSeasonDecor(ctx, width, height, options = {}) {
  const phase = options.phase === undefined ? seasonPhase(options.date) : options.phase;
  if (!phase) return false;
  drawWinterOverlay(ctx, width, height, options);
  return true;
}

module.exports = {
  FROST,
  FROST_2,
  STATUS_TEXT,
  seasonPhase,
  seasonalStatusText,
  drawWinterOverlay,
  drawSeasonDecor,
};
