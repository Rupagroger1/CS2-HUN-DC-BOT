// A CS2 HUN logója (2026-12-25): a szerverikon felépítése (magyar zászló, a fehér sávon C – katona – S) térben, fekete fémből.
// A kész rajz: assets/branding/logo/logo.png (1024×1024) és logo-nagy.jpg (2048×2048); keletkezése: docs/arculat.md.
// Itt csak a kisebb méretek készülnek belőle; a hívó: scripts/render-brand.js (web cél).
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ASSET_DIR } = require('./brand');

const SOURCE = path.join(ASSET_DIR, 'branding', 'logo', 'logo.png');

// Négyzetes logó a megadott méretben. radius: a sarkok sugara a méret arányában (0 = teli négyzet).
async function logo(size, { radius = 0 } = {}) {
  let image = await loadImage(SOURCE);
  // Felezve kicsinyít, hogy a vékony élek kis méretben se töredezzenek.
  for (let side = image.width / 2; side > size; side /= 2) image = scaled(image, side);
  if (!radius) return scaled(image, size);
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, size * radius);
  ctx.clip();
  ctx.drawImage(scaled(image, size), 0, 0);
  return canvas;
}

function scaled(image, side) {
  const canvas = createCanvas(side, side);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, side, side);
  return canvas;
}

module.exports = { logo };
