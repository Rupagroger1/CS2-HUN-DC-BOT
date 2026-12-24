// A játékbeli felületek közös rajzai a rangjelvényeken kívül (build-ranks.js): a ferde végű lapok, a párbaj állapotjelei, a
// menü ikonjai. A képeket a build-images.js írja ki; a színek és a jelek a draw.js-ből jönnek.
//
//   lapok (plate_, slab_…)   a két vége ferde vagy egyenes; a vágásnál világosabb, és ott fut a lap színes éle
//   jelek (sign_…)           hatszögben: győzelem = ép kard, vereség = a vágásnál kettétört kard, döntetlen = két ellentétes kard,
//                            keresés = a visszavont célkeresztes logó (a plugin nem mutatja, helyette a kihívásé látszik), szünet = két ferde
//                            sáv, kihívás = keresztbe tett kardok
//   ikonok (icon_…)          egyszínű fehérek, a stílus festi át őket (wash-color)
'use strict';
const { SLOPE, CX, CY, COLORS, n, fill, light, dark, spin, hex, rim, metal, cut, base, star, sword, crown, shield, svg, badge, mark } = require('./draw.js');

const { STEEL, GREEN, RED, BONE, GOLD, LEMON, CRIMSON, INK } = COLORS;
const FILES = {};

// --- Lapok ------------------------------------------------------------------------------------------------------------
// A vízszintes behúzás, amitől a ferde oldal is ugyanannyival kerül beljebb, mint az egyenes.
const LEAN = Math.sqrt(1 + SLOPE ** 2);
// Egy lap sarkai t képponttal beljebb. l, r: 'cut' (ferde) vagy 'flat'.
function slab(w, h, l, r, t = 0) {
	const left = (y) => (l === 'cut' ? SLOPE * (h - y) + t * LEAN : t);
	const right = (y) => (r === 'cut' ? w - SLOPE * y - t * LEAN : w - t);
	return [[left(t), t], [right(t), t], [right(h - t), h - t], [left(h - t), h - t]];
}
// Egy sáv a lap ferde (vagy egyenes) végén: from és to képpontnyira a szélétől.
function strip(w, h, l, r, end, from, to, t) {
	const p = slab(w, h, l, r, t);
	return end === 'r'
		? [[p[1][0] - to, p[1][1]], [p[1][0] - from, p[1][1]], [p[2][0] - from, p[2][1]], [p[2][0] - to, p[2][1]]]
		: [[p[0][0] + from, p[0][1]], [p[0][0] + to, p[0][1]], [p[3][0] + to, p[3][1]], [p[3][0] + from, p[3][1]]];
}
// Méhsejt a különleges lapokon, a vágás felé erősödve: csak a státusz és a ranglépés lapján van.
function comb(w, h, l, r, end, color, reach = 240) {
	const out = [];
	const size = 13;
	for (let row = 0; row * size * 1.62 < h + size; row += 1) {
		for (let col = 0; col * size * 1.86 < reach; col += 1) {
			const y = 4 + row * size * 1.62;
			const away = SLOPE * h * 0.5 + 18 + col * size * 1.86 + (row % 2 ? size * 0.93 : 0);
			const x = end === 'r' ? w - away + SLOPE * (h / 2 - y) : away + SLOPE * (h / 2 - y);
			if (y - size < 2 || y + size > h - 2) continue;
			const [o, i] = [hex(size - 1, x, y), hex(size - 2.6, x, y)];
			const strength = 0.17 * (1 - away / (reach + 60));
			if (strength > 0.01) out.push(o.map((_, k) => fill([o[k], o[(k + 1) % 6], i[(k + 1) % 6], i[k]], color, n(strength))).join(''));
		}
	}
	return out.join('');
}
const fade = (from, to, stops) => `<defs><linearGradient id="a" gradientUnits="userSpaceOnUse" x1="${n(from)}" y1="0" x2="${n(to)}" y2="0">${stops
	.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join('')}</linearGradient></defs>\n`;

// Egy lap. from: melyik végén van a vágás (onnan sötétedik kifelé); tones: a színe a vágásnál, középen és a túlsó végén;
// edge: a vágás élének színe; facet: a vágás melletti két világosabb sáv (ettől pengeszerű).
function plate(w, h, { l = 'cut', r = 'cut', from = 'r', tones, edge = null, edgeWidth = 4, facet = true, texture = null, frame = null, alpha = null, stretch = false }) {
	const t = 2;
	const body = [
		fill(slab(w, h, l, r), '#050807', 0.5),
		fill(slab(w, h, l, r, t), 'url(#a)', alpha),
		facet ? fill(strip(w, h, l, r, from, 0, h * 1.05, t), '#ffffff', 0.035) + fill(strip(w, h, l, r, from, 0, h * 0.42, t), '#ffffff', 0.05) : '',
		texture ? comb(w, h, l, r, from, texture) : '',
	];
	if (frame) {
		const [o, i] = [slab(w, h, l, r, t), slab(w, h, l, r, t + 1.4)];
		body.push(o.map((_, k) => fill([o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]], frame)).join(''));
	}
	if (edge) body.push(fill(strip(w, h, l, r, from, 0, edgeWidth, t), edge));
	return svg(w, h, body.join(''), fade(from === 'r' ? w : 0, from === 'r' ? 0 : w, tones.map((tone, k) => [k / (tones.length - 1), tone])), stretch ? ' preserveAspectRatio="none"' : '');
}
// Csak a körvonala (kikapcsolt gomb, üres hely, a saját lap kerete).
function outline(w, h, color, { l = 'cut', r = 'cut', width = 2, body = null, stretch = false } = {}) {
	const [o, i] = [slab(w, h, l, r, 1), slab(w, h, l, r, 1 + width)];
	return svg(w, h, (body ? fill(i, body[0], body[1]) : '') + o.map((_, k) => fill([o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]], color)).join(''), '', stretch ? ' preserveAspectRatio="none"' : '');
}
// Egyszínű fehér lap: a stílus festi.
const blank = (w, h, l = 'cut', r = 'cut') => svg(w, h, fill(slab(w, h, l, r), '#ffffff'));

const NEUTRAL = ['#24322b', '#1a241f', '#111814'];
const TONES = {
	dark: { tones: NEUTRAL, edge: null },
	green: { tones: ['#239a5a', '#1b7746', '#114a2d'], edge: '#7df0b3' },
	red: { tones: ['#d7344a', '#a92034', '#5e1220'], edge: '#ff9aa6' },
	gold: { tones: ['#77591a', '#43340f', '#1d190e'], edge: LEMON, texture: LEMON, frame: '#8a6a22' },
	white: { tones: ['#f6f9f7', '#e6ece8', '#ccd6d0'], edge: null, facet: false },
};

// A párbaj kártyája: két fél, középen a hatszög (HudIds, build-layout.js: card, rank). A bal fél színe mondja el, miről van szó.
const HALF = [461, 88];
FILES.half_l_dark = plate(...HALF, { ...TONES.dark, from: 'r', edge: '#58d493' });
FILES.half_l_quiet = plate(...HALF, { ...TONES.dark, from: 'r', edge: '#98a69e' });
FILES.half_l_green = plate(...HALF, { ...TONES.green, from: 'r' });
FILES.half_l_red = plate(...HALF, { ...TONES.red, from: 'r' });
FILES.half_l_gold = plate(...HALF, { ...TONES.gold, from: 'r' });
FILES.half_r_dark = plate(...HALF, { ...TONES.dark, from: 'l', edge: '#eff4f0' });
FILES.half_r_gold = plate(...HALF, { ...TONES.gold, from: 'l' });
// Az előző párbaj pontja: ugyanaz, kicsiben.
const THIN = [326, 58];
FILES.thin_l_green = plate(...THIN, { ...TONES.dark, from: 'r', edge: '#58d493' });
FILES.thin_l_red = plate(...THIN, { ...TONES.dark, from: 'r', edge: '#ff6473' });
FILES.thin_r = plate(...THIN, { ...TONES.dark, from: 'l', edge: '#eff4f0' });
// A pálya végi mérleg darabjai.
FILES.tally_head = plate(330, 92, { ...TONES.dark, from: 'r', edge: LEMON });
FILES.tally_part = plate(206, 92, { ...TONES.dark, from: 'l', facet: false });
// Ami válaszra vár: a jobb szélhez illeszkedik; az olvasnivaló: a balhoz.
FILES.note_plate = plate(460, 92, { ...TONES.dark, r: 'flat', from: 'l', edge: '#58d493' });
FILES.hello_plate = plate(660, 236, { ...TONES.dark, l: 'flat', from: 'r', edge: '#58d493', edgeWidth: 5 });
// A belépési választó: a kártya nagy testvére. Balra a játék (zöld), jobbra a nézés (sötét), középen a logó hatszöge.
const ENTRY = [640, 168];
FILES.entry_play = plate(...ENTRY, { ...TONES.green, from: 'r', edgeWidth: 6 });
FILES.entry_watch = plate(...ENTRY, { ...TONES.dark, tones: ['#2c3b34', '#1e2924', '#141c18'], from: 'l', edge: '#eff4f0', edgeWidth: 6 });
FILES.entry_hover_l = outline(...ENTRY, '#dff7ea', { width: 3, body: ['#ffffff', 0.1] });
FILES.entry_hover_r = outline(...ENTRY, '#eff4f0', { width: 3, body: ['#ffffff', 0.07] });
FILES.entry_hex = badge(base('#7d8a83', '#1a241f', { width: 4.5 }));
// Fénycsík: győzelemnél és ranglépésnél egyszer végigfut a lapon.
const GLINT = SLOPE * 88;
FILES.glint = svg(120, 88, [[0, 88, 0.05], [18, 74, 0.08], [38, 60, 0.16]].map(([x1, x2, o]) => fill([[x1 + GLINT, 0], [x2 + GLINT, 0], [x2, 88], [x1, 88]], '#ffffff', o)).join(''));

// --- A menü -----------------------------------------------------------------------------------------------------------
// A menü lapjai rugalmasak (a képernyő arányától függ a szélességük): egyszínű közép, és a két végén a vágás háromszöge.
// Minden rajz fehér, a stílus festi. A háromszögek minden méretben ugyanazok, mert a vágás dőlése állandó.
FILES.cut_end = svg(26, 72, fill([[0, 0], [26, 0], [0, 72]], '#ffffff'));
FILES.cut_start = svg(26, 72, fill([[26, 0], [26, 72], [0, 72]], '#ffffff'));
// A nagy lap jobb vége: széles képernyőn a teljes magasságú vágás, keskenyebben csak a sarka.
const TALL = 490;
const DEEP = 177;
FILES.menu_cut = svg(DEEP, TALL, fill([[0, 0], [DEEP, 0], [0, TALL]], '#ffffff'));
// Az él hat képponttal a lap széle elől indul, hogy a sarkoknál is végig egyforma vastag legyen.
const EDGE = 6;
FILES.menu_line = svg(DEEP + EDGE, TALL, fill([[DEEP + EDGE - 5, 0], [DEEP + EDGE, 0], [EDGE, TALL], [EDGE - 5, TALL]], '#ffffff'));
const TRIM = [22, 60];
FILES.menu_corner = svg(TRIM[0], TALL, fill([[0, 0], [TRIM[0], 0], [TRIM[0], TALL - TRIM[1]], [0, TALL]], '#ffffff'));
FILES.menu_corner_line = svg(TRIM[0] + EDGE, TALL, fill([[TRIM[0] + EDGE - 4, 0], [TRIM[0] + EDGE, 0], [TRIM[0] + EDGE, TALL - TRIM[1]], [EDGE, TALL], [EDGE - 4, TALL], [TRIM[0] + EDGE - 4, TALL - TRIM[1] - 1]], '#ffffff'));
// A csempe jobb széle levágott sarokkal.
FILES.tile_edge = svg(14, 118, fill([[0, 0], [14, 0], [14, 80], [0, 118]], '#ffffff'));
// Haladás a következő rangig: a sáv is ferde végű; a kitöltés ugyanekkora, és balról csúszik be.
FILES.track_small = blank(96, 12);
FILES.track_large = blank(320, 14);

// --- Pályaszavazás ----------------------------------------------------------------------------------------------------
const VOTE = [520, 50];
FILES.vote_row = plate(...VOTE, { ...TONES.dark, tones: ['#1d2923', '#182119', '#151d19'], r: 'flat', from: 'l', facet: false, stretch: true });
FILES.vote_key = plate(76, 50, { tones: ['#33443b', '#2a3932', '#25332c'], from: 'l', facet: false, stretch: true });
FILES.vote_fill = plate(480, 50, { tones: ['#239a5a', '#1b7746', '#17603a'], l: 'flat', from: 'r', edge: '#7df0b3', facet: false, stretch: true });
FILES.vote_mine = outline(...VOTE, '#eff4f0', { r: 'flat', width: 2.5, stretch: true });
FILES.vote_win = plate(...VOTE, { tones: ['#ffdf85', '#f0c75e', '#d9a93a'], r: 'flat', from: 'l', facet: false, stretch: true });
FILES.vote_hover = outline(...VOTE, '#aebbb3', { r: 'flat', body: ['#ffffff', 0.08], stretch: true });
// A fejléc: a sötét lapon egy világosabb csúszik jobbra, ahogy fogy az idő; a ferde éle az óra mutatója.
FILES.vote_head = plate(520, 60, { ...TONES.dark, tones: ['#19231e', '#141c18', '#111814'], r: 'flat', from: 'l', facet: false });
FILES.vote_time = plate(520, 60, { tones: ['#3a4c43', '#2c3b34', '#25322c'], r: 'flat', from: 'l', edge: '#8fa399', edgeWidth: 3, facet: false });

// --- Jelek hatszögben -------------------------------------------------------------------------------------------------
const STATE = { width: 6 };
FILES.sign_win = badge(base('#35b872', '#125a37', STATE) + sword(0, '#dff7ea', LEMON, { scale: 1.16, cy: 49 }));
// A penge a vágásnál tört ketté: a hegye elmozdult és elfordult. A törés vonala mindkét darabon ugyanaz.
const crack = (x) => 41 - (x - CX) * 1.1;
const pieces = (() => {
	const [w, tone, shadow] = [5.6, '#f7e6e8', '#bd949b'];
	const half = (points, right) => points.map(([x, y]) => [right ? Math.max(x, CX) : Math.min(x, CX), y]);
	const draw = (points, place) => {
		const [mx, my] = [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
		const rimmed = points.map(([x, y]) => [mx + (x - mx) * 1.5, my + (y - my) * 1.16]);
		return fill(place(rimmed), INK, 0.8) + fill(place(half(points, false)), tone) + fill(place(half(points, true)), shadow);
	};
	const tip = [[CX, 9], [CX + w, 17], [CX + w, crack(CX + w)], [CX, crack(CX)], [CX - w, crack(CX - w)], [CX - w, 17]];
	const stump = [[CX - w, crack(CX - w) + 1], [CX, crack(CX) + 1], [CX + w, crack(CX + w) + 1], [CX + w, 64], [CX - w, 64]];
	const hilt = [
		fill([[CX - 16, 60], [CX + 16, 60], [CX + 16, 70], [CX - 16, 70]], INK, 0.8), fill([[CX - 5, 69], [CX + 5, 69], [CX + 5, 85], [CX - 5, 85]], INK, 0.8),
		fill([[CX - 14, 62], [CX + 14, 62], [CX + 14, 68], [CX - 14, 68]], '#c79aa1'), fill([[CX - 14, 62], [CX + 14, 62], [CX + 14, 64], [CX - 14, 64]], tone),
		fill([[CX - 2.8, 68], [CX + 2.8, 68], [CX + 2.8, 78], [CX - 2.8, 78]], '#7d4c55'), fill([[CX - 4, 78], [CX + 4, 78], [CX + 3, 83], [CX - 3, 83]], '#c79aa1'),
	].join('');
	return draw(stump, (p) => p) + hilt + draw(tip, (p) => spin(p, 32, CX, 38).map(([x, y]) => [x + 7.5, y + 1]));
})();
FILES.sign_loss = badge(base('#e4465a', '#5a1420', STATE) + pieces);
const shift = (body, dx, dy) => body.replace(/ d="([^"]+)"/g, (_, d) => ` d="${d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (__, x, y) => `${n(Number(x) + dx)} ${n(Number(y) + dy)}`)}"`);
FILES.sign_draw = badge(base(STEEL, '#26313a', STATE) + shift(sword(0, '#dfe8ee', '#aebac2', { scale: 0.92 }), -12, 0) + shift(sword(180, '#dfe8ee', '#aebac2', { scale: 0.92 }), 12, 0));
const arms = (inner, outer, half) => [[-90, RED], [90, '#2ea567'], [0, BONE], [180, BONE]].map(([deg, color]) =>
	fill(spin([[CX + inner - 1.6, CY - half - 1.6], [CX + outer + 1.6, CY - half - 1.6], [CX + outer + 1.6, CY + half + 1.6], [CX + inner - 1.6, CY + half + 1.6]], deg), INK, 0.7)
	+ fill(spin([[CX + inner, CY - half], [CX + outer, CY - half], [CX + outer, CY + half], [CX + inner, CY + half]], deg), color)).join('');
FILES.sign_search = badge(base('#7d8a83', '#1a241f', STATE) + arms(8, 27, 3.6) + fill(hex(4), BONE));
// Két sáv, a vágás dőlésével.
const bar = (x, w, top, bottom, color) => fill([[x + SLOPE * (CY - top), top], [x + w + SLOPE * (CY - top), top], [x + w + SLOPE * (CY - bottom), bottom], [x + SLOPE * (CY - bottom), bottom]], color);
FILES.sign_pause = badge(base('#7d8a83', '#1a241f', STATE) + bar(CX - 17, 14, 27, 69, INK) + bar(CX + 3, 14, 27, 69, INK) + bar(CX - 15, 10, 29, 67, '#e6ece8') + bar(CX + 5, 10, 29, 67, '#b9c5be'));
FILES.sign_duel = badge(base('#35b872', '#125a37', STATE) + sword(-42, '#dff7ea', LEMON, { scale: 1.02 }) + sword(42, '#dff7ea', LEMON, { scale: 1.02 }));
// Szem: a néző jele. A két íve egy-egy körszelet.
const lens = (cx, cy, half, high) => {
	const d = (half ** 2 - high ** 2) / (2 * high);
	const [r, a] = [high + d, (Math.asin(d / (high + d)) * 180) / Math.PI];
	const curve = (from, to, y) => Array.from({ length: 13 }, (_, k) => {
		const t = ((from + ((to - from) * k) / 12) * Math.PI) / 180;
		return [cx + r * Math.cos(t), y + r * Math.sin(t)];
	});
	return [...curve(180 + a, 360 - a, cy + d), ...curve(a, 180 - a, cy - d)];
};
FILES.sign_watch = badge(base('#7d8a83', '#1a241f', STATE) + fill(lens(CX, CY, 31, 20), INK) + fill(lens(CX, CY, 28, 17), '#e6ece8') + fill(cut(lens(CX, CY, 28, 17), true), '#c3cec8')
	+ fill(hex(12.5), INK) + fill(cut(hex(10.5), false), '#4a5b52') + fill(cut(hex(10.5), true), '#33413a') + fill(hex(3.4, CX - 3.4, CY - 4.4), '#ffffff'));
FILES.sign_menu = badge(base('#7d8a83', '#1a241f', STATE) + [31, 45, 59].map((y, k) => {
	const w = [30, 22, 26][k];
	return fill([[CX - 17 + SLOPE * (CY - y), y], [CX - 17 + w + SLOPE * (CY - y), y], [CX - 17 + w + SLOPE * (CY - y - 7), y + 7], [CX - 17 + SLOPE * (CY - y - 7), y + 7]], k === 0 ? '#58d493' : '#e6ece8');
}).join(''));

// --- Ikonok (egyszínű) ------------------------------------------------------------------------------------------------
const WHITE = '#ffffff';
const icon = (...shapes) => svg(48, 48, shapes.map((s) => fill(s, WHITE)).join(''));
// Egy ív pontjai (köríves formákhoz, görbe nélkül).
const arc = (cx, cy, r, from, to, steps = 10) => Array.from({ length: steps + 1 }, (_, k) => {
	const a = ((from + ((to - from) * k) / steps) * Math.PI) / 180;
	return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
// Töltények: a lövedék íves, a hüvely peremes.
const cartridge = (x, top) => [
	[[x, top + 11], ...arc(x + 4.5, top + 9, 9, 200, 270, 5).map(([px, py]) => [Math.max(x, px), py]), ...arc(x + 4.5, top + 9, 9, 270, 340, 5).map(([px, py]) => [Math.min(x + 9, px), py]), [x + 9, top + 11]],
	[[x, top + 13.5], [x + 9, top + 13.5], [x + 9, 37], [x, 37]],
	[[x - 1, 39.5], [x + 10, 39.5], [x + 10, 43], [x - 1, 43]],
];
FILES.icon_guns = icon(...cartridge(6, 11), ...cartridge(19.5, 5), ...cartridge(33, 11));
// Festékszóró: a skinek.
FILES.icon_skins = icon([[15, 20], [33, 20], [33, 44], [15, 44]], [[17, 17.5], [20, 12], [28, 12], [31, 17.5]], [[21, 5], [27, 5], [27, 10], [21, 10]],
	[[12, 5], [16, 4], [16, 9], [12, 8]], [[5, 2], [9, 1], [9, 5], [5, 5]], [[5, 8], [9, 8], [9, 12], [5, 11]]);
// Keresztbe tett kardok; a felső mellett rés választja el az alsót (egyszínű rajzon ettől látszik, melyik van felül).
const flatSword = (deg) => [
	[[24, -2], [27.4, 4], [27.4, 30], [20.6, 30], [20.6, 4]], [[14.5, 32], [33.5, 32], [33.5, 36.5], [14.5, 36.5]], [[21.6, 38], [26.4, 38], [26.4, 48], [21.6, 48]],
].map((points) => spin(points, deg, 24, 24));
const crossed = (() => {
	const over = flatSword(45);
	// Az alsó kard pengéje a felső helyén megszakad.
	const under = [[[24, -2], [27.4, 4], [27.4, 18.2], [20.6, 18.2], [20.6, 4]], [[14.5, 32], [33.5, 32], [33.5, 36.5], [14.5, 36.5]], [[21.6, 38], [26.4, 38], [26.4, 48], [21.6, 48]]]
		.map((points) => spin(points, -45, 24, 24));
	return [...over, ...under];
})();
FILES.icon_duel = icon(...crossed);
const wideHex = hex(22, 24, 24);
const innerHex = hex(17.6, 24, 24);
FILES.icon_me = icon(...wideHex.map((_, k) => [wideHex[k], wideHex[(k + 1) % 6], innerHex[(k + 1) % 6], innerHex[k]]),
	...[15, 24.5].map((y) => [[13.5, y + 8], [24, y], [34.5, y + 8], [34.5, y + 13.5], [24, y + 5.5], [13.5, y + 13.5]]));
// Beszédbuborék felkiáltójellel: a segítség a chatparancsokat sorolja fel.
FILES.icon_help = svg(48, 48, `<path fill="${WHITE}" d="M4 6L44 6L44 34L25 34L14 44L14 34L4 34ZM21 10.5L22.4 23L25.6 23L27 10.5ZM21.4 25.5L21.4 30L26.6 30L26.6 25.5Z" fill-rule="evenodd"/>`);
const ring = (outer, inner) => `${[outer, inner].map((points) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`).join('')}`;
const eye = (color) => `<path fill="${color}" fill-rule="evenodd" d="${ring(lens(24, 24, 22, 14.5), lens(24, 24, 16.6, 9.8))}"/>${fill(hex(6.6, 24, 24), color)}`;
FILES.icon_watch = svg(48, 48, eye(WHITE));
FILES.icon_play = icon([[13, 5], [41, 24], [13, 43]]);
FILES.icon_close = icon(...[-45, 45].map((deg) => spin([[21, 3], [27, 3], [27, 45], [21, 45]], deg, 24, 24)));
FILES.icon_prev = icon([[30, 5], [38, 5], [20, 24], [38, 43], [30, 43], [12, 24]]);
FILES.icon_next = icon([[18, 5], [10, 5], [28, 24], [10, 43], [18, 43], [36, 24]]);
// A menü oldalai és az adminpanel műveletei.
const holed = (outer, ...holes) => svg(48, 48, `<path fill="${WHITE}" fill-rule="evenodd" d="${ring(outer, holes[0])}${holes.slice(1).map((h) => ring(h, h).slice(0, ring(h, h).length / 2)).join('')}"/>`);
// Áthúzás: a jel fölött ferde sáv, körülötte réssel.
const slash = (shapes) => icon(...shapes, [[7, 4], [11, 1], [43, 43], [39, 46]]);
const bust = (cx, cy, r, wide, foot) => [arc(cx, cy, r, 0, 360, 16), [[cx - wide, foot], [cx - wide, cy + r + 9], [cx - wide + 5, cy + r + 3], [cx + wide - 5, cy + r + 3], [cx + wide, cy + r + 9], [cx + wide, foot]]];
FILES.icon_home = icon([[24, 4], [46, 23], [40, 23], [40, 43], [28.5, 43], [28.5, 30], [19.5, 30], [19.5, 43], [8, 43], [8, 23], [2, 23]]);
FILES.icon_players = icon(...bust(17, 15, 8, 14, 42), arc(35, 17, 6, 0, 360, 14), [[34, 42], [34, 33], [31.5, 27.5], [41, 27.5], [46, 33], [46, 42]]);
FILES.icon_report = icon([[7, 4], [12, 4], [12, 45], [7, 45]], [[15, 6], [43, 6], [36, 16.5], [43, 27], [15, 27]]);
FILES.icon_admin = holed([[24, 2], [43, 9], [43, 25], [36, 37], [24, 46], [12, 37], [5, 25], [5, 9]], [[24, 11], [27.6, 19.6], [37, 20.4], [30, 26.4], [32, 35.6], [24, 30.8], [16, 35.6], [18, 26.4], [11, 20.4], [20.4, 19.6]]);
FILES.icon_warn = holed([[24, 3], [47, 44], [1, 44]], [[21, 17], [27, 17], [25.8, 31], [22.2, 31]], [[21.4, 34], [26.6, 34], [26.6, 39], [21.4, 39]]);
const cross = (cx, cy, r, w) => [[cx - r, cy - r + w], [cx - r + w, cy - r], [cx, cy - w], [cx + r - w, cy - r], [cx + r, cy - r + w], [cx + w, cy], [cx + r, cy + r - w], [cx + r - w, cy + r], [cx, cy + w], [cx - r + w, cy + r], [cx - r, cy + r - w], [cx - w, cy]];
FILES.icon_gag = holed([[4, 5], [44, 5], [44, 34], [25, 34], [14, 44], [14, 34], [4, 34]], cross(24, 19.5, 9.5, 3.6));
FILES.icon_mute = slash([[...arc(24, 11, 7, 180, 360, 10), [31, 23], [31, 25], [17, 7]], [[17, 15], [27.5, 29.6], [17, 24]], [[21.4, 37], [26.6, 37], [26.6, 42], [33, 42], [33, 46], [15, 46], [15, 42], [21.4, 42]],
	[[10, 20], [14, 20], [14, 25], [18, 31], [24, 33.6], [30, 33.2], [32.6, 36.8], [24, 38], [15.5, 34.6], [10, 27]], [[34, 20], [38, 20], [38, 27], [35.6, 31.4], [33, 27.8], [34, 25]]]);
FILES.icon_silence = holed([[7, 21], [12, 21], [12, 15], [16, 7], [24, 3], [32, 7], [36, 15], [36, 21], [41, 21], [41, 45], [7, 45]], [[17.5, 21], [17.5, 15.6], [20, 11], [24, 9], [28, 11], [30.5, 15.6], [30.5, 21]], [[21.5, 28], [26.5, 28], [26.5, 38], [21.5, 38]]);
FILES.icon_kick = icon([[5, 4], [27, 4], [27, 14], [22, 14], [22, 9], [10, 9], [10, 39], [22, 39], [22, 34], [27, 34], [27, 44], [5, 44]], [[17, 21], [33, 21], [33, 13], [46, 24], [33, 35], [33, 27], [17, 27]]);
const wideRing = [hex(22, 24, 24), hex(16, 24, 24)];
FILES.icon_ban = icon(...wideRing[0].map((_, k) => [wideRing[0][k], wideRing[0][(k + 1) % 6], wideRing[1][(k + 1) % 6], wideRing[1][k]]), [[13, 16.5], [17, 12.5], [35, 31.5], [31, 35.5]]);
FILES.icon_slay = svg(48, 48, `<path fill="${WHITE}" fill-rule="evenodd" d="${ring([...arc(24, 21, 18, 160, 380, 18), [38, 33], [34, 35], [34, 44], [14, 44], [14, 35], [10, 33]], arc(17, 23, 5, 0, 360, 12))}${ring(arc(31, 23, 5, 0, 360, 12), [[24, 28], [27, 34], [21, 34]])}"/>`);
FILES.icon_map = icon([[3, 9], [15, 4], [15, 39], [3, 44]], [[18, 4], [30, 9], [30, 44], [18, 39]], [[33, 9], [45, 4], [45, 39], [33, 44]]);
FILES.icon_check = icon([[5, 26], [11, 20], [20, 29], [38, 9], [44, 15], [20, 41]]);

// --- Logó és hatszög ---------------------------------------------------------------------------------------------------
// A szerver logója: a 3D-s 1V1, lapokból rajzolva.
FILES.brand = require('./logo-1v1.js').brand;
// Szám mögé: a hátralévő idő a szavazáson.
FILES.hex_plain = mark(rim(44, 40.5, metal('#5b6761')) + fill(cut(hex(40.5), false), '#1f2a24') + fill(cut(hex(40.5), true), '#151d19'), 0.53);

module.exports = { FILES };
