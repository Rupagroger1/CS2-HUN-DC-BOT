// A Workshop-csomag (game-server/workshop/cs2hun_vote) előnézeti képe, 1024 × 1024 (a Steam 1 MB alatti képet fogad el): az 1v1
// Aréna 3D-s logója (docs/arculat.md), alatta a név és pár rangjelvény a csomagból.
// Kicsiben is olvasható: a Steam listáiban kb. 200 képpontos. Futtatás: node scripts/render-vote-preview.js
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { FILES } = require('./hud/build-images.js');

const ROOT = path.join(__dirname, '..');
const LOGO = path.join(ROOT, 'assets', 'branding', '1v1', '1v1-logo-szeles.png');
const OUT = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', 'preview.png');
const LIMIT = 1024 * 1024;

GlobalFonts.registerFromPath(path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf'), 'Saira Condensed');

const SIZE = 1024;
const MIDDLE = SIZE / 2;

// A háttér: balra a piros, jobbra a zöld ellenfél sötét színe, vonal nélkül egymásba futva (a tulajdonos kérése), lent egyszínű,
// hogy a név és a jelvények nyugodt alapon álljanak. Képpontonként számolva, a kerekítés előtt egy fokozatnál kisebb zajjal:
// nélküle a sötét átmenet lépcsőkre esne szét. A zaj minden futásnál ugyanaz.
function background(ctx) {
	const [RED, CENTER, GREEN, BASE] = [[34, 12, 17], [15, 18, 15], [10, 37, 24], [11, 17, 14]];
	const smooth = (t) => t * t * (3 - 2 * t);
	const clamp = (t) => Math.min(1, Math.max(0, t));
	const image = ctx.createImageData(SIZE, SIZE);
	let seed = 20261223;
	for (let y = 0; y < SIZE; y += 1) {
		const down = smooth(clamp((y - 340) / 270));
		for (let x = 0; x < SIZE; x += 1) {
			const across = (x - MIDDLE) / MIDDLE;
			const side = across < 0 ? RED : GREEN;
			const strength = smooth(Math.abs(across)) * (1 - down);
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const noise = down < 1 ? seed / 2 ** 32 : 0.5;
			const at = (y * SIZE + x) * 4;
			for (let c = 0; c < 3; c += 1) {
				const center = CENTER[c] + (BASE[c] - CENTER[c]) * down;
				image.data[at + c] = Math.floor(center + (side[c] - CENTER[c]) * strength + noise);
			}
			image.data[at + 3] = 255;
		}
	}
	ctx.putImageData(image, 0, 0);
}

async function main() {
	const canvas = createCanvas(SIZE, SIZE);
	const ctx = canvas.getContext('2d');
	ctx.imageSmoothingQuality = 'high';
	const art = async (name, x, y, w, h) => {
		const sized = FILES[name].replace(/ width="[^"]*" height="[^"]*"/, ` width="${Math.round(w)}" height="${Math.round(h)}"`);
		ctx.drawImage(await loadImage(Buffer.from(sized)), x, y, w, h);
	};
	background(ctx);

	const logo = await loadImage(LOGO);
	const logoWidth = 850;
	ctx.save();
	Object.assign(ctx, { shadowColor: 'rgba(0, 0, 0, 0.65)', shadowBlur: 40, shadowOffsetY: 18 });
	ctx.drawImage(logo, MIDDLE - logoWidth / 2, 92, logoWidth, (logoWidth * logo.height) / logo.width);
	ctx.restore();

	Object.assign(ctx, { font: '150px "Saira Condensed"', fillStyle: '#eff4f0', textAlign: 'center', textBaseline: 'alphabetic' });
	ctx.fillText('CS2 HUN ARÉNA', MIDDLE, 768);

	// Pár a 18 rangjelvényből, a sávostól a zászlósig.
	const ranks = ['rank_03', 'rank_09', 'rank_12', 'rank_15', 'rank_17'];
	const [step, width] = [178, 170];
	for (const [i, rank] of ranks.entries()) await art(rank, MIDDLE + (i - (ranks.length - 1) / 2) * step - width / 2, 822, width, width * 0.8);

	const image = canvas.toBuffer('image/png');
	if (image.length >= LIMIT) throw new Error(`A kép ${image.length} bájt, a Steam 1 MB alattit fogad el.`);
	fs.writeFileSync(OUT, image);
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${image.length} bájt)`);
}

main();
