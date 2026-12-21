// A szerver logójának (Discord-szerverikon) előállítása:
//   node scripts/render-logo.js [kimeneti-mappa]
// Kimenet (alapból assets/branding/): cs2hun-logo.gif (animált, 512×512, végtelenített), cs2hun-logo.png (állókép
// 1024×1024-ben, boost nélküli szervernek és máshová) és cs2hun-icon-512.png (ugyanez 512-ben, a partnerbannerek
// márkasorához: scripts/render-banner.js, ursus-partner).
//
// Fejlesztői gépen futtatandó, nem a szerveren: a képkockákat a @napi-rs/canvas rajzolja, a GIF-et az ImageMagick
// (`convert`) fűzi össze, ennek telepítve kell lennie. A kimenet determinisztikus.
//
// A logó a térdelő lövész (scripts/brand/soldier.js, 2026-12-21, a tulajdonos választása) a szerverbanner mélyfekete
// alapján. Az animáció egy 3 mp-es hurok (scripts/brand/icon-fx.js). A Discord a szerverlistán az első kockát
// mutatja, ezért az első kocka a nyugalomban lévő logó:
//   - a hurok harmadánál egy hármas sorozat: torkolattűz, kis hátrarúgás, kirepülő és lehulló hüvelyek;
//   - a végén egy fénycsík fut át a trikolóron a penge dőlésével.
const path = require('node:path');
const fs = require('node:fs');
const { ASSET_DIR, registerFonts } = require('./brand/brand');
const fx = require('./brand/icon-fx');

const OUT_DIR = process.argv[2] || path.join(ASSET_DIR, 'branding');

function paint(ctx, t, scale) {
  fx.background(ctx);
  const { recoil, flash } = fx.burst(t);
  fx.soldier(ctx, scale, { dx: recoil, paint: fx.sweepPaint(t) });
  fx.drawFlash(ctx, flash, recoil);
  fx.drawCasings(ctx, t, recoil);
}

(function main() {
  registerFonts();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Állókép: a nyugalomban lévő logó (a hurok első kockája).
  fs.writeFileSync(path.join(OUT_DIR, 'cs2hun-logo.png'), fx.frame(fx.S, fx.S, 2, paint, 0).toBuffer('image/png'));
  fs.writeFileSync(path.join(OUT_DIR, 'cs2hun-icon-512.png'), fx.frame(fx.S, fx.S, 1, paint, 0).toBuffer('image/png'));
  fx.writeGif(path.join(OUT_DIR, 'cs2hun-logo.gif'), fx.S, fx.S, paint);
})();
