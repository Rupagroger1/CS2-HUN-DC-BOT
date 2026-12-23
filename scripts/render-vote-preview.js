// A Workshop-csomag (game-server/workshop/cs2hun_vote) előnézeti képe, 512 × 512 (a Steam 1 MB alatti képet fogad el): a
// szerver saját felülete, ahogy a játékban kinéz. A lapok és a jelvények a csomag saját rajzai (scripts/hud/build-images.js),
// a színek a cs2hun_vote.css színei. Futtatás: node scripts/render-vote-preview.js
const path = require('node:path');
const fs = require('node:fs');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { FILES } = require('./hud/build-images.js');

const ROOT = path.join(__dirname, '..');
const FONT_DIR = path.join(ROOT, 'assets', 'fonts');
const OUT = path.join(ROOT, 'game-server', 'workshop', 'cs2hun_vote', 'preview.png');

GlobalFonts.registerFromPath(path.join(FONT_DIR, 'SairaCondensed-Black.ttf'), 'Saira Condensed');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-Bold.ttf'), 'Inter Bold');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Inter-SemiBold.ttf'), 'Inter SemiBold');

const SIZE = 512;
// Nagyobb felbontásban rajzol, és a végén kicsinyít: a ferde élek így simák.
const SCALE = 2;
const MARGIN = 32;

async function main() {
	const canvas = createCanvas(SIZE * SCALE, SIZE * SCALE);
	const ctx = canvas.getContext('2d');
	ctx.scale(SCALE, SCALE);
	const art = async (name, x, y, w, h) => {
		const sized = FILES[name].replace(/ width="[^"]*" height="[^"]*"/, ` width="${Math.round(w * SCALE)}" height="${Math.round(h * SCALE)}"`);
		ctx.drawImage(await loadImage(Buffer.from(sized)), x, y, w, h);
	};
	const text = (value, x, y, font, color, align = 'left') => {
		Object.assign(ctx, { font, fillStyle: color, textAlign: align, textBaseline: 'middle' });
		ctx.fillText(value, x, y);
	};

	ctx.fillStyle = '#0b110e';
	ctx.fillRect(0, 0, SIZE, SIZE);

	await art('brand', MARGIN - 4, 30, 126, 75);
	text('CS2 HUN', MARGIN + 140, 60, '62px "Saira Condensed"', '#eff4f0');
	text('A szerver saját felülete', MARGIN + 142, 98, '18px "Inter SemiBold"', '#a9b7af');

	// A pályaszavazás négy sora: a vezető zölddel, a saját szavazat fehér kerettel, a nyertes aranyban.
	const [left, width, height] = [MARGIN, SIZE - MARGIN * 2, 48];
	const rows = [['redline', 5, 'win'], ['am_mirage', 3, 'mine'], ['am_banana_kat', 1], ['am_winterbound', 0]];
	for (const [i, [name, votes, state]] of rows.entries()) {
		const y = 138 + i * (height + 5);
		await art('vote_row', left, y, width, height);
		if (votes > 0 && state !== 'win') {
			ctx.save();
			ctx.beginPath();
			ctx.rect(left + 40, y, width, height);
			ctx.clip();
			await art('vote_fill', left + 40 - (width - 40) * (1 - votes / 9), y, width - 40, height);
			ctx.restore();
		}
		if (state === 'win') await art('vote_win', left, y, width, height);
		else await art('vote_key', left, y, 70, height);
		if (state === 'mine') await art('vote_mine', left, y, width, height);
		const color = state === 'win' ? '#14100a' : '#eff4f0';
		text(String(i + 1), left + 35, y + height / 2, '19px "Inter Bold"', state === 'win' ? '#3a2c08' : '#bcc8c1', 'center');
		text(name, left + 88, y + height / 2, '20px "Inter SemiBold"', color);
		text(String(votes), left + width - 32, y + height / 2, '24px "Inter Bold"', votes === 0 ? '#7d8b83' : color, 'center');
	}

	// Pár a 18 rangjelvényből, a sávostól a zászlósig.
	const ranks = ['rank_03', 'rank_09', 'rank_12', 'rank_15', 'rank_17'];
	const step = (SIZE - MARGIN * 2) / ranks.length;
	for (const [i, rank] of ranks.entries()) await art(rank, MARGIN + step * i + (step - 95) / 2, 382, 95, 76);

	const out = createCanvas(SIZE, SIZE);
	const small = out.getContext('2d');
	small.imageSmoothingQuality = 'high';
	small.drawImage(canvas, 0, 0, SIZE, SIZE);
	fs.writeFileSync(OUT, out.toBuffer('image/png'));
	console.log(`Kész: ${path.relative(process.cwd(), OUT)} (${fs.statSync(OUT).size} bájt)`);
}

main();
