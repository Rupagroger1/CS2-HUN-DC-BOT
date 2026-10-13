// A rangkártya saját kiemelőszíne (#rrggbb). Csak olyan szín érvényes, ami a sötét kártyán olvasható marad: a relatív
// fénysűrűség legalább 0,12 (kb. 3:1 kontraszt a sötétített háttérrel). A bot rajzolója, a szerkesztő mentése és a
// weboldal szerkesztője (a böngészős csomagban) ugyanezt a szabályt használja.
const MIN_ACCENT_LUMINANCE = 0.12;

function normalizeAccentColor(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function accentLuminance(hex) {
  const value = Number.parseInt(String(hex).slice(1), 16);
  const channel = (shift) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function isReadableAccentColor(value) {
  const hex = normalizeAccentColor(value);
  return Boolean(hex) && accentLuminance(hex) >= MIN_ACCENT_LUMINANCE;
}

module.exports = {
  MIN_ACCENT_LUMINANCE,
  normalizeAccentColor,
  accentLuminance,
  isReadableAccentColor,
};
