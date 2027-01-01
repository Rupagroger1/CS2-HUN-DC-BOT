// A dicséretek zöld, dőlt jele a /profil kártyán (ugyanaz a jel, mint a csapatkereső hirdetésének képén). Külön fájl, mert a
// rangkártya rajzolója a weboldal szerkesztőjében is fut (website/scripts/build-card-renderer.mjs): csak a vásznat használja.
const { Path2D } = require('@napi-rs/canvas');

// Felfelé mutató hüvelykujj, 24×24-es rácson (a csapatkereső ikonkészletében is ez a „praise” jel).
const THUMB_PATH = 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.700l1.400-9a2 2 0 0 0-2-2.300z M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3';
const SLANT = Math.tan((12 * Math.PI) / 180);
const COLOR = '#2db56e';
const HEIGHT = 40;
const ICON = 24;

// A jobb széle az `right`, a függőleges közepe a `middle` vonalon. `count`: a kiírt szám; a „dicséret” szó csak akkor kerül mellé,
// ha a `maxWidth` szélességbe belefér.
function drawPraiseBadge(ctx, { right, middle, count, maxWidth, font }) {
  ctx.save();
  ctx.font = `900 27px ${font}`;
  const shift = SLANT * HEIGHT;
  const widthOf = (text) => shift + 14 + ICON + 8 + ctx.measureText(text).width + 14;
  const text = widthOf(`${count} dicséret`) <= maxWidth ? `${count} dicséret` : String(count);
  const width = widthOf(text);
  const left = right - width;
  const top = middle - HEIGHT / 2;
  ctx.beginPath();
  ctx.moveTo(left + shift, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right - shift, top + HEIGHT);
  ctx.lineTo(left, top + HEIGHT);
  ctx.closePath();
  ctx.fillStyle = COLOR;
  ctx.fill();

  const contentLeft = left + shift / 2 + 14;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, contentLeft + ICON + 8, middle + 27 * 0.35);
  ctx.translate(contentLeft, middle - ICON / 2 - 1);
  ctx.scale(ICON / 24, ICON / 24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke(new Path2D(THUMB_PATH));
  ctx.restore();
}

module.exports = { THUMB_PATH, drawPraiseBadge };
