// A játékbeli felületek minden saját rajza egy mappába: a rangok jelvényei (build-ranks.js) és a többi (build-shapes.js).
//
//   node scripts/hud/build-images.js      → game-server/workshop/cs2hun_vote/panorama/images/custom_game/cs2hun/*.svg
//
// Módosítás után: node scripts/hud/check.js (a CS2 rajzolójának szabályai, és hogy minden rajz használatban van-e).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/images/custom_game/cs2hun');
const FILES = { ...require('./build-ranks.js').FILES, ...require('./build-shapes.js').FILES };

module.exports = { OUT, FILES };
if (require.main === module) {
	fs.mkdirSync(OUT, { recursive: true });
	for (const old of fs.readdirSync(OUT).filter((f) => f.endsWith('.svg') && !(f.replace(/\.svg$/, '') in FILES))) fs.rmSync(path.join(OUT, old));
	for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(OUT, `${name}.svg`), text);
	console.log(`Kész: ${Object.keys(FILES).length} rajz (${Object.values(FILES).reduce((sum, t) => sum + t.length, 0)} bájt) → ${path.relative(process.cwd(), OUT)}`);
}
