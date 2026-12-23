// A Workshop-csomag (game-server/workshop/cs2hun_vote) előnézeti képe, 1024 × 1024 (a Steam 1 MB alatti képet fogad el): az 1v1
// Aréna 3D-s logója (docs/arculat.md), a két ellenfél felét elválasztó vágáson, alatta a név és pár rangjelvény a csomagból.
// Kicsiben is olvasható: a Steam listáiban kb. 200 képpontos. Futtatás: node scripts/render-vote-preview.js
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { FILES } = require('./hud/build-images.js');
const { SLOPE } = require('./hud/draw.js');

const ROOT = path.join(__dirname, '..');
const LOGO = path.join(ROOT, 'assets', 'branding', '1v1', '1v1-logo-szeles.png');
const OUT = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', 'preview.png');
const LIMIT = 1024 * 1024;

GlobalFonts.registerFromPath(path.join(ROOT, 'assets', 'fonts', 'SairaCondensed-Black.ttf'), 'Saira Condensed');

const SIZE = 1024;
const MIDDLE = SIZE / 2;

async function main() {
	const canvas = createCanvas(SIZE, SIZE);
	const ctx = canvas.getContext('2d');
	ctx.imageSmoothingQuality = 'high';
	const art = async (name, x, y, w, h) => {
		const sized = FILES[name].replace(/ width="[^"]*" height="[^"]*"/, ` width="${Math.round(w)}" height="${Math.round(h)}"`);
		ctx.drawImage(await loadImage(Buffer.from(sized)), x, y, w, h);
	};
	// Ferde sáv a közös dőléssel; a két szél a kép közepétől mért távolság.
	const band = (from, to, color) => {
		const at = (x, y) => MIDDLE + x - SLOPE * (y - MIDDLE);
		ctx.fillStyle = color;
		ctx.beginPath();
		for (const [x, y] of [[from, 0], [to, 0], [to, SIZE], [from, SIZE]]) ctx.lineTo(at(x, y), y);
		ctx.fill();
	};

	// A két fél: balra a piros, jobbra a zöld ellenfél, köztük a vágás.
	band(-SIZE * 1.5, 0, '#1c0d11');
	band(0, SIZE * 1.5, '#0b1f15');
	band(-SIZE * 1.5, -330, '#160a0d');
	band(330, SIZE * 1.5, '#08170f');
	band(-3, 3, '#eff4f0');

	// Sötétedés lent, hogy a név és a jelvények nyugodt alapon álljanak; a vágás is ebbe fut bele.
	const shade = ctx.createLinearGradient(0, 380, 0, 610);
	shade.addColorStop(0, 'rgba(11, 17, 14, 0)');
	shade.addColorStop(1, 'rgba(11, 17, 14, 1)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 380, SIZE, SIZE - 380);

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
