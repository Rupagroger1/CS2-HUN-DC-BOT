// Kártyára rajzolható szöveg (a tulajdonos jelezte, 2026-11-18: egy díszbetűs név a blackjack-kártyán üres
// négyzetekként jelent meg). A Discord-nevekben gyakoriak a „díszes ábécék” (𝓢𝓬𝓻𝓲𝓹𝓽, 𝐁𝐨𝐥𝐝, 𝔉𝔯𝔞𝔨𝔱𝔲𝔯, Ｆｕｌｌ, Ⓒⓘⓡⓒ),
// a cherokee „hasonmás” betűk és az emojik; ezekhez a szerveren nincs betű, a kép üres négyzetet (tofu) rajzol.
//
// - toRenderableText: a díszes ábécéket egyszerű betűvé alakítja (NFKC, csak ezekre a tartományokra, hogy pl. a „…”
//   megmaradjon), és kihagyja, amit a telepített betűk egyike sem tud kirajzolni. Hogy mi rajzolható, azt egyszer
//   kipróbálja (a jel képét összeveti a „nincs ilyen betű” jel képével), és megjegyzi.
// - cardDisplayName: a kártyára kerülő név: a szerveres becenév, ha a nagyobbik fele kirajzolható, különben a globális
//   név, végül a (mindig sima betűs) Discord-felhasználónév.
const { createCanvas } = require('@napi-rs/canvas');

const PROBE_FONT = '32px "DejaVu Sans", "Noto Sans", "Arial", sans-serif';
const PROBE_SIZE = 44;
// Díszes ábécék: matematikai betűk és számok, széles (fullwidth) betűk, karikás/zárójeles betűk.
const DECORATIVE = /[\u{1D400}-\u{1D7FF}\u{FF01}-\u{FF5E}\u{2460}-\u{24FF}\u{1F100}-\u{1F1FF}]/u;
const ALWAYS_OK = /[ -~ -ɏͰ-ϿЀ-ӿ‐-‧‰-⁞]/u;

const cache = new Map();
let probe = null;

function glyphSignature(char) {
  if (!probe) {
    const canvas = createCanvas(PROBE_SIZE, PROBE_SIZE);
    probe = { canvas, ctx: canvas.getContext('2d'), tofu: null, empty: null };
  }
  const { ctx } = probe;
  ctx.clearRect(0, 0, PROBE_SIZE, PROBE_SIZE);
  ctx.font = PROBE_FONT;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.fillText(char, 4, PROBE_SIZE / 2);
  const { data } = ctx.getImageData(0, 0, PROBE_SIZE, PROBE_SIZE);
  // Az átlátszóság-csatorna összege és egy egyszerű ujjlenyomat elég a „nincs betű” jel felismeréséhez.
  let hash = 2166136261;
  let ink = 0;
  for (let i = 3; i < data.length; i += 4) {
    ink += data[i];
    hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
  }
  return { hash, ink };
}

function isRenderable(char) {
  if (ALWAYS_OK.test(char) || /\s/u.test(char)) return true;
  if (/\p{Cf}|\p{Cc}|\p{Co}|\p{Cn}|\p{Cs}/u.test(char)) return false;
  // Ékezetek és más kapcsolódó jelek: az előttük lévő betűhöz rajzolódnak.
  if (/\p{M}/u.test(char)) return true;
  if (cache.has(char)) return cache.get(char);
  let ok = true;
  try {
    if (!probe?.tofu) {
      glyphSignature(' ');
      probe.tofu = glyphSignature('͸');
    }
    const signature = glyphSignature(char);
    ok = signature.ink > 0 && signature.hash !== probe.tofu.hash;
  } catch {
    ok = true;
  }
  cache.set(char, ok);
  return ok;
}

function toRenderableText(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // Gyors út: a sima szöveg változatlan marad.
  if (Array.from(text).every((char) => ALWAYS_OK.test(char) || /\s/u.test(char))) return text;
  const chars = [];
  for (const char of text) {
    const mapped = DECORATIVE.test(char) ? char.normalize('NFKC') : char;
    for (const part of mapped) {
      if (isRenderable(part)) chars.push(part);
    }
  }
  return chars.join('').replace(/\s{2,}/g, ' ').trim();
}

function letterCount(text) {
  return (String(text ?? '').match(/[\p{L}\p{N}]/gu) ?? []).length;
}

// A név akkor jó a kártyára, ha kirajzolható betűkből áll, és a betűinek legalább a fele megmarad.
function renderableName(candidate) {
  if (!candidate) return '';
  const original = String(candidate).normalize('NFKC');
  const rendered = toRenderableText(candidate);
  const kept = letterCount(rendered);
  if (kept === 0) return '';
  return kept * 2 >= letterCount(original) ? rendered : '';
}

function cardDisplayName(member, user, fallback = 'Ismeretlen') {
  const candidates = [member?.displayName, member?.nickname, user?.globalName, user?.username];
  for (const candidate of candidates) {
    const name = renderableName(candidate);
    if (name) return name;
  }
  return user?.username ?? fallback;
}

module.exports = {
  toRenderableText,
  renderableName,
  cardDisplayName,
  isRenderable,
};
