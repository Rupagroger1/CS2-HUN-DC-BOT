// A játékbeli felületek közös rajzai a rangjelvényeken kívül (build-ranks.js): a ferde végű lapok, a párbaj állapotjelei, a
// menü ikonjai, a státuszok és érmek jele. A képeket a build-images.js írja ki; a színek és a jelek a draw.js-ből jönnek.
//
//   lapok (plate_, slab_…)   a két vége ferde vagy egyenes; a vágásnál világosabb, és ott fut a lap színes éle
//   jelek (sign_…)           hatszögben: győzelem = ép kard, vereség = a vágásnál kettétört kard, döntetlen = két ellentétes kard,
//                            keresés = a CS2 HUN célkeresztje, szünet = két ferde sáv, kihívás = keresztbe tett kardok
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
// A fülek és a gombok fehér lapok (a stílus festi); az oldal lapjának jobb alsó sarka a vágással levágva.
FILES.menu_tab = blank(160, 54);
const BODY = [1096, 412];
const corner = (t) => {
	const [w, h] = BODY;
	const c = 72;
	return [[t, t], [w - t, t], [w - t, h - c], [w - t - SLOPE * c, h - t], [t, h - t]];
};
// A lapon két széles, alig látható ferde sáv: ugyanaz a pengeszerű fény, mint a kártyákon.
FILES.menu_body = svg(...BODY, fill(corner(0), '#050807', 0.5) + fill(corner(2), 'url(#a)', 0.975)
	+ fill([[620, 2], [900, 2], [900 - SLOPE * 408, 410], [620 - SLOPE * 408, 410]], '#ffffff', 0.012) + fill([[900, 2], [1094, 2], [1094, 340], [1094 - SLOPE * 70, 410], [900 - SLOPE * 408, 410]], '#ffffff', 0.024),
fade(0, BODY[0], [[0, '#0f1613'], [0.6, '#121b17'], [1, '#17211c']]));
FILES.tile_on = plate(174, 92, { tones: ['#239a5a', '#1b7746', '#135433'], edge: '#7df0b3', edgeWidth: 3 });
FILES.tile_link = plate(174, 92, { tones: ['#2a3932', '#212d27', '#1a241f'] });
FILES.tile_off = outline(174, 92, '#2f3d36', { body: ['#0c1210', 0.7] });
FILES.tile_hover = outline(174, 92, '#eff4f0', { width: 2.5, body: ['#ffffff', 0.09] });
FILES.row_plate = plate(514, 44, { tones: ['#25332c', '#1d2822', '#1d2822'], l: 'flat', facet: false });
FILES.row_on = plate(514, 44, { tones: ['#239a5a', '#1b7746', '#1b7746'], l: 'flat', edge: '#7df0b3', edgeWidth: 3, facet: false });
FILES.row_hover = outline(514, 44, '#eff4f0', { l: 'flat', body: ['#ffffff', 0.08] });
FILES.help_plate = plate(514, 68, { tones: ['#25332c', '#1d2822', '#1d2822'], l: 'flat', facet: false });
FILES.button_plate = blank(194, 44);
FILES.button_small = blank(66, 44);
// Haladás a következő rangig: a sáv is ferde végű; a kitöltés ugyanekkora, és balról csúszik be.
FILES.track_small = blank(96, 12);
FILES.track_large = blank(520, 14);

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
const slantBar = (x, w) => [[x + SLOPE * 17, 7], [x + w + SLOPE * 17, 7], [x + w - SLOPE * 17, 41], [x - SLOPE * 17, 41]];
FILES.icon_pause = icon(slantBar(13, 8), slantBar(27, 8));
const ring = (outer, inner) => `${[outer, inner].map((points) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`).join('')}`;
const eye = (color) => `<path fill="${color}" fill-rule="evenodd" d="${ring(lens(24, 24, 22, 14.5), lens(24, 24, 16.6, 9.8))}"/>${fill(hex(6.6, 24, 24), color)}`;
FILES.icon_watch = svg(48, 48, eye(WHITE));
FILES.icon_play = icon([[13, 5], [41, 24], [13, 43]]);
FILES.icon_close = icon(...[-45, 45].map((deg) => spin([[21, 3], [27, 3], [27, 45], [21, 45]], deg, 24, 24)));
FILES.icon_prev = icon([[30, 5], [38, 5], [20, 24], [38, 43], [30, 43], [12, 24]]);
FILES.icon_next = icon([[18, 5], [10, 5], [28, 24], [10, 43], [18, 43], [36, 24]]);
FILES.icon_check = icon([[5, 26], [11, 20], [20, 29], [38, 9], [44, 15], [20, 41]]);

// --- Státuszok és érmek (a nevek mellett) -----------------------------------------------------------------------------
const gem = (color) => {
	const [t, m, b] = [32, 42, 70];
	return fill([[CX - 14, t - 4], [CX + 14, t - 4], [CX + 29, m], [CX, b + 5], [CX - 29, m]], INK)
		+ fill([[CX - 12, t], [CX - 24, m], [CX - 9, m]], light(color, 0.35)) + fill([[CX - 12, t], [CX - 9, m], [CX, t]], light(color, 0.75))
		+ fill([[CX, t], [CX - 9, m], [CX + 9, m]], light(color, 0.5)) + fill([[CX, t], [CX + 9, m], [CX + 12, t]], light(color, 0.2))
		+ fill([[CX + 12, t], [CX + 9, m], [CX + 24, m]], dark(color, 0.1)) + fill([[CX - 24, m], [CX - 9, m], [CX, b]], light(color, 0.1))
		+ fill([[CX - 9, m], [CX + 9, m], [CX, b]], light(color, 0.32)) + fill([[CX + 9, m], [CX + 24, m], [CX, b]], dark(color, 0.32));
};
const flame = [
	fill('M60 14C64 28 82 34 82 56C82 72 72 82 60 82C48 82 38 72 38 57C38 46 45 41 47 30C52 33 54 38 55 43C59 36 61 26 60 14Z', INK),
	fill('M61 21C64 32 78 38 78 56C78 70 70 78 60 78C50 78 42 70 42 58C42 48 48 44 50 36C53 40 54.5 45 55 51C60 43 62 32 61 21Z', '#ff7a2e'),
	fill('M61 21C64 32 78 38 78 56C78 70 70 78 60 78C68 68 68 52 60 42C62 34 62 28 61 21Z', '#e4531c'),
	fill('M60 48C62 55 69 58 69 67C69 74 65 77 60 77C55 77 51 73 51 67C51 60 58 57 60 48Z', LEMON),
].join('');
const signal = [[40, 62, 10], [55, 52, 20], [70, 38, 34]].map(([x, y, h], k) => fill([[x - 2, y - 2], [x + 12, y - 2], [x + 12, y + h + 2], [x - 2, y + h + 2]], INK)
	+ fill([[x, y], [x + 10, y], [x + 10, y + h], [x, y + h]], k === 0 ? '#ff6473' : '#74505a')).join('');
FILES.mark_owner = mark(crown(52, 30, LEMON, CRIMSON, { h: 30 }), 0.72);
FILES.mark_admin = mark(shield(48, 24, 28, '#ff6473') + star(CX, 46, 15, '#ffe3e6', { outline: false }), 0.78);
FILES.mark_vip = mark(gem('#4bb3f5'), 0.8);
FILES.mark_streak = mark(flame, 0.68);
FILES.mark_ping = mark(signal, 0.95);
// Érem a ranglista első három helyezettjének (a szám felirat, rajta).
[GOLD, '#c9d5dc', '#c07a45'].forEach((color, k) => { FILES[`medal_${k + 1}`] = mark(fill(hex(24), INK) + rim(21.5, 16.5, metal(color)) + fill(hex(16.5), dark(color, 0.62)), 0.95); });
// A szerver logója: a 3D-s 1V1, lapokból rajzolva.
FILES.brand = require('./logo-1v1.js').brand;
// Szám mögé: az aréna száma a listán (a saját arénádé világos), a hátralévő idő a szavazáson.
FILES.hex_plain = mark(rim(44, 40.5, metal('#5b6761')) + fill(cut(hex(40.5), false), '#1f2a24') + fill(cut(hex(40.5), true), '#151d19'), 0.53);
FILES.hex_mine = mark(fill(hex(44), '#eff4f0'), 0.53);

// --- A játékoslista lapjai --------------------------------------------------------------------------------------------
// Egy játékos sora: a belső vége ferde (a két fél között fut a vágás). A képet a stílus nyújtja a sorra.
const ROW = [560, 72];
const listed = { stretch: true, facet: true };
for (const side of ['l', 'r']) {
	const ends = side === 'l' ? { l: 'flat', r: 'cut' } : { l: 'cut', r: 'flat' };
	const outer = side === 'l' ? 'l' : 'r';
	const row = (tones, options = {}) => {
		// A státusz színe a jelvénynél (a külső szélen) a legerősebb, és a vágás felé halványul.
		const w = ROW[0];
		const h = ROW[1];
		const [x1, x2] = side === 'l' ? [0, w] : [w, 0];
		const body = [fill(slab(...ROW, ends.l, ends.r), 'url(#a)'),
			fill(strip(...ROW, ends.l, ends.r, side === 'l' ? 'r' : 'l', 0, 74, 0), WHITE, 0.022), fill(strip(...ROW, ends.l, ends.r, side === 'l' ? 'r' : 'l', 0, 30, 0), WHITE, 0.03)];
		if (options.texture) body.push(comb(w, h, ends.l, ends.r, side === 'l' ? 'r' : 'l', options.texture, 250));
		if (options.frame) {
			const [o, i] = [slab(...ROW, ends.l, ends.r), slab(...ROW, ends.l, ends.r, 1.4)];
			body.push(o.map((_, k) => fill([o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]], options.frame)).join(''));
		}
		if (options.edge) body.push(fill(strip(...ROW, ends.l, ends.r, outer, 0, 5, 0), options.edge));
		if (options.cutEdge) body.push(fill(strip(...ROW, ends.l, ends.r, side === 'l' ? 'r' : 'l', 0, options.cutWidth ?? 3, 0), options.cutEdge));
		return svg(w, h, body.join(''), fade(x1, x2, tones), ' preserveAspectRatio="none"');
	};
	FILES[`plate_plain_${side}`] = row([[0, '#24302a'], [0.55, '#1a231e'], [1, '#18211c']], { cutEdge: '#33423a', cutWidth: 2 });
	FILES[`plate_owner_${side}`] = row([[0, '#7a5a16'], [0.45, '#3d2f10'], [1, '#231d0f']], { texture: LEMON, frame: '#8a6a22', edge: '#f0c75e', cutEdge: '#f0c75e' });
	FILES[`plate_admin_${side}`] = row([[0, '#74202e'], [0.45, '#3a161d'], [1, '#221215']], { texture: '#ff8d99', frame: '#7a2632', edge: '#ff6473', cutEdge: '#ff6473' });
	FILES[`plate_vip_${side}`] = row([[0, '#1b5478'], [0.45, '#14303f'], [1, '#111d22']], { texture: '#9fd8ff', frame: '#27597a', edge: '#6cc3ff', cutEdge: '#6cc3ff' });
	FILES[`plate_empty_${side}`] = outline(...ROW, '#26302b', { ...ends, stretch: true });
	FILES[`plate_me_${side}`] = outline(...ROW, '#eff4f0', { ...ends, width: 3, body: ['#eff4f0', 0.07], stretch: true });
	FILES[`plate_won_${side}`] = row([[0, '#1a231e'], [0.4, '#1b3a2a'], [1, '#1f8a50']], { cutEdge: '#7df0b3' });
}
FILES.mark_watch = svg(48, 48, eye('#bcc8c1'));
FILES.mark_pause = svg(48, 48, fill(slantBar(13, 8), '#bcc8c1') + fill(slantBar(27, 8), '#bcc8c1'));

module.exports = { FILES };
