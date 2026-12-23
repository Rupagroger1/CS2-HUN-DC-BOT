// A TAB (játékoslista) saját rajzai: a 18 rang jelvénye, a státuszok jele, a lapok és a babérkoszorú. Mindegyik kódból készül,
// egy közös alakból (a szerver hatszög-jelvénye), így egy kéztől valók, és bármelyik szín vagy forma egy helyen állítható.
//
//   node scripts/hud/build-ranks.js      → game-server/workshop/cs2hun_vote/panorama/images/custom_game/cs2hun/*.svg
//
// Miért saját rajz: a rang jelentése marad (Silver I … Global Elite, ugyanazok az ELO-határok), de a kinézete a miénk. A
// családokat a fém és a jel különbözteti meg, a családon belüli lépcsőt a jelek száma: színek nélkül is megkülönböztethető.
//   Silver I–IV           acél, 1–4 sávval;            Silver Elite (Master): fényes ezüst, csillaggal (szárnnyal)
//   Gold Nova I–III       arany, 1–3 csillaggal;       Gold Nova Master: csillag babérban
//   Master Guardian I–II  kék acél, 1–2 karddal;       Elite: karok koszorúban;  Distinguished: pajzs csillaggal
//   Legendary Eagle       lila, turullal;              Master: aranykeretes turul koronával
//   Supreme               bíbor és arany, korona keresztbe tett kardokkal
//   Global Elite          a CS2 HUN jelvény maga: piros–fehér–zöld perem, arany csillaggal
//
// A CS2 a saját SVG-rajzolójával teszi képpé: csak path (és a lapokon egyenes színátmenet), ahogy a játék saját rajzai is
// (szöveg, szűrő, maszk, stílusblokk nélkül); ezt a scripts/hud/check.js nézi. A méret 120×96: a listán 40–80 képpont magas, ennél nagyobbra nem kell.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '../../game-server/workshop/cs2hun_vote/panorama/images/custom_game/cs2hun');
const W = 120;
const H = 96;
const CX = 60;
const CY = 48;

// --- Alapok -----------------------------------------------------------------------------------------------------------
const n = (v) => String(Math.round(v * 100) / 100);
const pt = ([x, y]) => `${n(x)} ${n(y)}`;
const shape = (points) => `M${points.map(pt).join('L')}Z`;
const fill = (points, color, opacity) => `<path fill="${color}"${opacity != null ? ` fill-opacity="${opacity}"` : ''} d="${typeof points === 'string' ? points : shape(points)}"/>`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
const light = (c, t) => mix(c, '#ffffff', t);
const dark = (c, t) => mix(c, '#050807', t);
const move = (points, dx, dy) => points.map(([x, y]) => [x + dx, y + dy]);
const spin = (points, deg, cx = CX, cy = CY) => {
	const [s, c] = [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
	return points.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
};
const flip = (points) => points.map(([x, y]) => [2 * CX - x, y]);
const both = (points, left, right) => fill(points, left) + fill(flip(points), right);

// --- A hatszög ----------------------------------------------------------------------------------------------------------
const hex = (r, cx = CX, cy = CY) => [-90, -30, 30, 90, 150, 210].map((a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)]);

// A perem hat ferde lapja: a fény balról fentről jön, ettől lesz térbeli. tones: jobb felső, jobb, jobb alsó, bal alsó, bal, bal felső.
function rim(outer, inner, tones) {
	const [o, i] = [hex(outer), hex(inner)];
	return tones.map((tone, k) => fill([o[k], o[(k + 1) % 6], i[(k + 1) % 6], i[k]], tone)).join('');
}
const metal = (c) => [light(c, 0.28), c, dark(c, 0.45), dark(c, 0.58), dark(c, 0.12), light(c, 0.52)];

// Az alap: sötét körvonal, fém perem, vékony belső él, kétosztatú lap.
function base(metalColor, face, { r = 44, width = 7, tones = metal(metalColor) } = {}) {
	const inner = hex(r - width - 1.6);
	return [
		fill(hex(r + 2.4), '#060a08'),
		rim(r, r - width, tones),
		fill(hex(r - width), dark(face, 0.55)),
		fill(inner, face),
		// A lap jobb fele árnyékban.
		fill([inner[0], inner[1], inner[2], inner[3]], dark(face, 0.32)),
	].join('');
}

// --- Jelek --------------------------------------------------------------------------------------------------------------
// Csillag, tíz lappal (minden csúcs egyik fele világos, a másik sötét).
function star(cx, cy, r, color, { inner = 0.42, outline = true } = {}) {
	const p = [];
	for (let k = 0; k < 10; k += 1) {
		const a = ((-90 + k * 36) * Math.PI) / 180;
		const rr = k % 2 === 0 ? r : r * inner;
		p.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
	}
	const edge = p.map(([x, y]) => [cx + (x - cx) * 1.24, cy + (y - cy) * 1.24]);
	const faces = p.map((q, k) => fill([[cx, cy], q, p[(k + 1) % 10]], k % 2 === 0 ? dark(color, 0.3) : light(color, 0.42)));
	return (outline ? fill(edge, '#060a08', 0.75) : '') + faces.join('');
}

// Sáv (chevron), felfelé mutat: a felső éle világos, a teste a szín, a jobb szára árnyékos.
function chevron(cy, w, t, rise, color) {
	const left = [[CX - w, cy + rise], [CX, cy], [CX, cy + t], [CX - w, cy + rise + t]];
	const cap = [[CX - w, cy + rise], [CX, cy], [CX, cy + t * 0.3], [CX - w, cy + rise + t * 0.3]];
	const grow = [[CX - w - 1.4, cy + rise - 0.8], [CX, cy - 1.8], [CX + w + 1.4, cy + rise - 0.8], [CX + w + 1.4, cy + rise + t + 1.8], [CX, cy + t + 1.8], [CX - w - 1.4, cy + rise + t + 1.8]];
	return fill(grow, '#060a08', 0.6) + both(left, light(color, 0.12), dark(color, 0.25)) + both(cap, light(color, 0.62), light(color, 0.25));
}

// Kard, hegyével felfelé; deg: elforgatva a közép körül.
function sword(deg, blade, hilt, { cy = CY, scale = 1 } = {}) {
	const at = (points) => spin(points.map(([x, y]) => [CX + x * scale, cy + y * scale]), deg, CX, cy);
	return [
		fill(at([[0, -31], [4.6, -24], [4.6, 10], [11, 10], [11, 17], [3.4, 17], [3.4, 27], [0, 29], [-3.4, 27], [-3.4, 17], [-11, 17], [-11, 10], [-4.6, 10], [-4.6, -24]]), '#060a08', 0.75),
		fill(at([[0, -28.5], [-3.2, -23], [-3.2, 11], [0, 11]]), light(blade, 0.55)),
		fill(at([[0, -28.5], [3.2, -23], [3.2, 11], [0, 11]]), dark(blade, 0.22)),
		fill(at([[-9.6, 11.2], [9.6, 11.2], [9.6, 15.4], [-9.6, 15.4]]), hilt),
		fill(at([[-9.6, 11.2], [9.6, 11.2], [9.6, 12.7], [-9.6, 12.7]]), light(hilt, 0.45)),
		fill(at([[-2, 15.4], [2, 15.4], [2, 24], [-2, 24]]), dark(hilt, 0.45)),
		fill(at([[-3.2, 23.4], [0, 22], [3.2, 23.4], [2.4, 27], [0, 28], [-2.4, 27]]), hilt),
	].join('');
}

// Babérág: levelek egy ív mentén, a bal oldalon; a jobb a tükörképe.
function laurel(r, color, { cx = CX, cy = CY, from = 118, to = 242, count = 7, size = 8.4 } = {}) {
	const out = [];
	for (let k = 0; k < count; k += 1) {
		const a = from + ((to - from) * k) / (count - 1);
		const [x, y] = [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
		const s = size * (1 - 0.28 * (k / (count - 1)));
		const tilt = a + 90 + 26;
		const leaf = (half) => spin([[x, y - s], [x + half * s * 0.36, y - s * 0.2], [x + half * s * 0.26, y + s * 0.5], [x, y + s * 0.75]], tilt, x, y);
		const outline = spin([[x, y - s * 1.25], [x + s * 0.55, y - s * 0.2], [x + s * 0.4, y + s * 0.7], [x, y + s], [x - s * 0.4, y + s * 0.7], [x - s * 0.55, y - s * 0.2]], tilt, x, y);
		out.push(both(outline, dark(color, 0.88), dark(color, 0.88)));
		out.push(both(leaf(-1), light(color, 0.4), light(color, 0.18)) + both(leaf(1), dark(color, 0.12), dark(color, 0.34)));
	}
	return out.join('');
}

// Korona öt ággal, kővel.
function crown(cy, w, color, gem, { h = 15 } = {}) {
	const l = CX - w;
	const half = [[l, cy - h * 0.62], [CX - w * 0.66, cy - h * 0.02], [CX - w * 0.4, cy - h * 0.82], [CX - w * 0.2, cy - h * 0.12], [CX, cy - h * 1.05], [CX, cy + h * 0.42], [l + w * 0.12, cy + h * 0.42]];
	const outline = [[l - 2.6, cy - h * 0.86], [CX - w * 0.66, cy - h * 0.32], [CX - w * 0.4, cy - h * 1.08], [CX - w * 0.18, cy - h * 0.45], [CX, cy - h * 1.34], [CX, cy + h * 0.62], [l + w * 0.02, cy + h * 0.62]];
	const band = [[l + w * 0.07, cy + h * 0.14], [CX, cy + h * 0.14], [CX, cy + h * 0.42], [l + w * 0.12, cy + h * 0.42]];
	return both(outline, '#060a08', '#060a08') + both(half, light(color, 0.35), dark(color, 0.12)) + both(band, dark(color, 0.12), dark(color, 0.42))
		+ fill([[CX, cy + h * 0.06], [CX + 3, cy + h * 0.28], [CX, cy + h * 0.5], [CX - 3, cy + h * 0.28]], gem);
}

// Turul: felcsapott szárny, a szárnycsontról lelógó, külön tollakkal, középen a test, a fej balra néz, kampós csőrrel.
function turul(cy, s, color, { beak = '#f0c75e' } = {}) {
	const at = (points) => points.map(([x, y]) => [CX + x * s, cy + y * s]);
	const bone = [[-4, -4], [-10, -11], [-16, -17], [-22, -21.5], [-28, -24], [-33.5, -24.5]];
	const tips = [[-7.5, 14], [-14, 13.5], [-21, 11], [-27.5, 6], [-32.5, -1.5]];
	const outline = [[0, -22], [-5, -9], [-11, -15.5], [-22, -24.5], [-36.5, -28], [-36, -1], [-30, 9], [-22, 15], [-13, 17.5], [-9.5, 25], [0, 32]];
	const feathers = tips.map((tip, k) => {
		const [a, b] = [bone[k], bone[k + 1]];
		const left = [a, b, [tip[0] - 2.4, tip[1] - 4], tip];
		const right = [a, tip, [tip[0] + 2.6, tip[1] - 3.4]];
		const t = k / 5;
		return both(at(left), light(color, 0.14 + t * 0.36), dark(color, 0.16 - t * 0.1)) + both(at(right), dark(color, 0.3 - t * 0.2), dark(color, 0.44 - t * 0.2));
	}).reverse().join('');
	const arm = [bone[0], bone[1], bone[2], bone[3], bone[4], bone[5], [-29, -18.6], [-22, -15.6], [-15.4, -10], [-9, -3], [-5, 2]];
	return both(at(outline), '#060a08', '#060a08')
		+ feathers
		+ both(at(arm), light(color, 0.62), light(color, 0.22))
		+ both(at([[0, 12], [-7, 23], [-3.6, 23.4], [0, 29]]), light(color, 0.3), dark(color, 0.2))
		+ both(at([[0, -12], [-6.4, -4], [-5.6, 9], [0, 17]]), light(color, 0.72), light(color, 0.3))
		+ fill(at([[-5.4, -8], [-5.6, -14.6], [-2, -19.6], [3, -19.8], [6, -15.4], [5.4, -8], [0, -3]]), light(color, 0.86))
		+ fill(at([[1, -19.7], [3, -19.8], [6, -15.4], [5.4, -8], [0, -3], [2.4, -11]]), light(color, 0.5))
		+ fill(at([[-4.8, -16.6], [-10.6, -15.2], [-12, -10.2], [-9, -11.6], [-5.4, -11.2]]), beak)
		+ fill(at([[-2.8, -16.4], [0.6, -15.4], [-0.4, -13.8], [-2.4, -14.2]]), '#060a08');
}

// Pajzs (a hatszög alján ívelt), közepén jelnek hely.
function shield(cy, w, h, color) {
	const half = [[CX, cy - h], [CX - w, cy - h * 0.72], [CX - w, cy + h * 0.1], [CX - w * 0.62, cy + h * 0.64], [CX, cy + h]];
	const small = half.map(([x, y]) => [CX + (x - CX) * 0.74, cy + (y - cy) * 0.76]);
	const big = half.map(([x, y]) => [CX + (x - CX) * 1.16, cy + (y - cy) * 1.13]);
	return both(big, '#060a08', '#060a08') + both(half, light(color, 0.45), dark(color, 0.15)) + both(small, dark(color, 0.5), dark(color, 0.68));
}

// Szárny a hatszög két oldalán: a magasabb rang messziről is szélesebb.
function wings(count, color) {
	const out = [];
	for (let k = count - 1; k >= 0; k -= 1) {
		const y = 31 + k * 11.5;
		const reach = 17 - k * 3.6;
		const feather = [[23.5, y], [22 - reach, y - 9 + k * 2.4], [23.5 - reach * 0.72, y + 3.6], [23.5, y + 9.4]];
		out.push(both(feather.map(([x, yy]) => [x + (x < 23 ? -1.6 : 1), yy + (yy < y ? -2 : 2)]), '#060a08', '#060a08'));
		out.push(both(feather, light(color, 0.45 - k * 0.12), dark(color, 0.05 + k * 0.12)));
		out.push(both([feather[0], feather[1], [23.5, y + 3]], light(color, 0.72 - k * 0.12), light(color, 0.2)));
	}
	return out.join('');
}

// --- A 18 rang ----------------------------------------------------------------------------------------------------------
const STEEL = '#8d9aa3';
const SILVER = '#c9d5dc';
const GOLD = '#e8b43c';
const BLUE = '#4f93d8';
const SKY = '#8fc4f5';
const VIOLET = '#9a5fe6';
const LILAC = '#c79bff';
const CRIMSON = '#d8354a';
const RED = '#d32a3c';
const GREEN = '#1f8a50';
const BONE = '#eef1ea';

// Minél kevesebb a sáv, annál vastagabb: az egysávos is kitölti a jelvényt.
const chevrons = (count, color) => {
	const [thick, gap] = [[12, 0], [9.4, 15.5], [7.4, 12.4], [6.2, 10.4]][count - 1];
	const rise = 11;
	const total = (count - 1) * gap + rise + thick;
	return Array.from({ length: count }, (_, k) => chevron(CY - total / 2 + k * gap, 20 - count * 0.6, thick, rise, color)).join('');
};
const silverFace = '#26313a';
const goldFace = '#4a3410';
const blueFace = '#14304f';
const violetFace = '#33175c';

const RANKS = [
	base(STEEL, silverFace) + chevrons(1, STEEL),
	base(STEEL, silverFace) + chevrons(2, STEEL),
	base(STEEL, silverFace) + chevrons(3, STEEL),
	base(STEEL, silverFace) + chevrons(4, STEEL),
	base(SILVER, '#33424d') + chevron(52, 17, 6, 9, SILVER) + chevron(62, 17, 6, 9, SILVER) + star(CX, 36, 13, '#f4f8fa'),
	wings(2, SILVER) + base(SILVER, '#33424d') + chevron(54, 17, 6, 9, SILVER) + chevron(64, 15, 6, 8, SILVER) + star(CX, 37, 15.5, '#ffffff'),

	base(GOLD, goldFace) + star(CX, 49.5, 20, GOLD),
	base(GOLD, goldFace) + star(46.5, 48.5, 14, GOLD) + star(73.5, 48.5, 14, GOLD),
	base(GOLD, goldFace) + star(CX, 35.5, 13.4, GOLD) + star(45.5, 58, 13.4, GOLD) + star(74.5, 58, 13.4, GOLD),
	wings(2, GOLD) + base(GOLD, goldFace) + laurel(24.5, GOLD, { cy: 48, from: 108, to: 226, size: 9 }) + star(CX, 46, 16, '#ffd76a'),

	base(BLUE, blueFace) + sword(0, SKY, '#d7e6f3'),
	base(BLUE, blueFace) + sword(-42, SKY, '#d7e6f3') + sword(42, SKY, '#d7e6f3'),
	base(BLUE, blueFace) + laurel(28, SKY, { from: 106, to: 214, size: 8, count: 6 }) + sword(-36, '#d9ecff', GOLD, { scale: 0.86, cy: 45 }) + sword(36, '#d9ecff', GOLD, { scale: 0.86, cy: 45 }),
	wings(3, SKY) + base(SKY, blueFace) + shield(48, 22, 26, SKY) + star(CX, 46, 14, '#ffd76a'),

	wings(3, LILAC) + base(LILAC, violetFace) + turul(48, 0.86, LILAC),
	wings(3, GOLD) + base(GOLD, violetFace) + turul(54, 0.8, LILAC) + crown(26, 11, '#ffd76a', CRIMSON, { h: 10 }),

	wings(3, '#ffcf5a') + base('#f2bb45', '#6a0f20') + sword(-48, '#ffe3e6', '#ffd76a', { cy: 53, scale: 0.92 }) + sword(48, '#ffe3e6', '#ffd76a', { cy: 53, scale: 0.92 })
		+ crown(43, 19, '#ffd76a', CRIMSON, { h: 18 }),

	wings(3, '#ffd76a') + base(BONE, '#101a15', { width: 9, tones: [RED, BONE, GREEN, dark(GREEN, 0.25), dark(BONE, 0.14), light(RED, 0.16)] })
		+ laurel(24.5, '#ffd76a', { from: 104, to: 222, size: 8.4 }) + star(CX, 45, 18.5, '#ffd76a', { inner: 0.46 }),
];

// Még nincs rangja (új játékos), és a bot.
const unranked = base('#66736c', '#1a231e', { width: 5 }) + fill([[48, 44], [72, 44], [72, 50.5], [48, 50.5]], '#98a69e') + fill([[48, 50.5], [72, 50.5], [72, 52], [48, 52]], '#4d5a53');
const bot = base('#5b6761', '#1a231e', { width: 5 })
	+ fill([[44, 38], [76, 38], [76, 62], [44, 62]], '#98a69e') + fill([[44, 55], [76, 55], [76, 62], [44, 62]], '#77847d')
	+ fill([[50, 45], [56, 45], [56, 51], [50, 51]], '#0e1512') + fill([[64, 45], [70, 45], [70, 51], [64, 51]], '#0e1512')
	+ fill([[58.6, 31], [61.4, 31], [61.4, 38], [58.6, 38]], '#98a69e') + fill([[57, 27], [63, 27], [63, 32], [57, 32]], '#58d493');

// A természetes méret a rajz duplája: a CS2 ekkorában teszi képpé, így 1440p-n és 4K-n is éles.
const svg = (w, h, body, defs = '', extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="0 0 ${w} ${h}"${extra}>\n${defs}${body.replace(/\/></g, '/>\n<')}\n</svg>\n`;

// --- Státuszok ----------------------------------------------------------------------------------------------------------
// A jelek a név mellett, 48×48-as mezőben (a fenti rajzok a 60, 48 középpontra készülnek: innen tolva).
const small = (body, scale) => ({ body, scale });
// Egy 120×96-os rajz a közepe körül kicsinyítve a 48×48-as mezőbe.
const shrink = ({ body, scale }) => body.replace(/ d="([^"]+)"/g, (_, d) => ` d="${d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (__, x, y) => `${n(24 + (Number(x) - CX) * scale)} ${n(24 + (Number(y) - CY) * scale)}`)}"`);
const gem = (color) => {
	const [t, m, b] = [32, 42, 70];
	return fill([[CX - 14, t - 4], [CX + 14, t - 4], [CX + 29, m], [CX, b + 5], [CX - 29, m]], '#060a08')
		+ fill([[CX - 12, t], [CX - 24, m], [CX - 9, m]], light(color, 0.35)) + fill([[CX - 12, t], [CX - 9, m], [CX, t]], light(color, 0.75))
		+ fill([[CX, t], [CX - 9, m], [CX + 9, m]], light(color, 0.5)) + fill([[CX, t], [CX + 9, m], [CX + 12, t]], light(color, 0.2))
		+ fill([[CX + 12, t], [CX + 9, m], [CX + 24, m]], dark(color, 0.1)) + fill([[CX - 24, m], [CX - 9, m], [CX, b]], light(color, 0.1))
		+ fill([[CX - 9, m], [CX + 9, m], [CX, b]], light(color, 0.32)) + fill([[CX + 9, m], [CX + 24, m], [CX, b]], dark(color, 0.32));
};
const flame = [
	fill('M60 14C64 28 82 34 82 56C82 72 72 82 60 82C48 82 38 72 38 57C38 46 45 41 47 30C52 33 54 38 55 43C59 36 61 26 60 14Z', '#060a08'),
	fill('M61 21C64 32 78 38 78 56C78 70 70 78 60 78C50 78 42 70 42 58C42 48 48 44 50 36C53 40 54.5 45 55 51C60 43 62 32 61 21Z', '#ff7a2e'),
	fill('M61 21C64 32 78 38 78 56C78 70 70 78 60 78C68 68 68 52 60 42C62 34 62 28 61 21Z', '#e4531c'),
	fill('M60 48C62 55 69 58 69 67C69 74 65 77 60 77C55 77 51 73 51 67C51 60 58 57 60 48Z', '#ffd76a'),
].join('');
const signal = [[40, 62, 10], [55, 52, 20], [70, 38, 34]].map(([x, y, h], k) => fill([[x - 2, y - 2], [x + 12, y - 2], [x + 12, y + h + 2], [x - 2, y + h + 2]], '#060a08')
	+ fill([[x, y], [x + 10, y], [x + 10, y + h], [x, y + h]], k === 0 ? '#ff6473' : '#74505a')).join('');
// Érem a ranglista első három helyezettjének (a szám felirat, rajta).
const medal = (color) => fill(hex(24), '#060a08') + rim(21.5, 16.5, metal(color)) + fill(hex(16.5), dark(color, 0.62));

// --- Lapok --------------------------------------------------------------------------------------------------------------
// Egy játékos lapja a sorban: a belső vége ferde (a két fél között fut a ferde rés). A képet a stílus nyújtja a sorra.
const PW = 560;
const PH = 72;
const SLANT = 26;
const plate = (side, inset = 0) => (side === 'l'
	? [[inset, inset], [PW - inset * 1.4, inset], [PW - SLANT - inset * 1.4, PH - inset], [inset, PH - inset]]
	: [[SLANT + inset * 1.4, inset], [PW - inset, inset], [PW - inset, PH - inset], [inset * 1.4, PH - inset]]);
// Balról jobbra (a jobb lapon jobbról balra) halványuló szín: a jelvény felől a legerősebb.
const fade = (side, id, stops) => `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${side === 'l' ? 0 : PW}" y1="0" x2="${side === 'l' ? PW : 0}" y2="0">${stops
	.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join('')}</linearGradient></defs>\n`;
// Méhsejt a különleges lapokon, a belső vég felé (csak a státusz lapjain van: ettől más, mint a többi).
const comb = (side, color) => {
	const out = [];
	const r = 13;
	for (let row = -1; row < 5; row += 1) {
		for (let col = 0; col < 9; col += 1) {
			const x = 300 + col * r * 1.86 + (row % 2 ? r * 0.93 : 0);
			const y = 4 + row * r * 1.62;
			if (y - r < 1 || y + r > PH - 1 || x + r > PW - SLANT - 4) continue;
			const cx = side === 'l' ? x : PW - x;
			const [o, i] = [hex(r - 1, cx, y), hex(r - 2.6, cx, y)];
			const strength = 0.03 + 0.014 * col;
			out.push(o.map((_, k) => fill([o[k], o[(k + 1) % 6], i[(k + 1) % 6], i[k]], color, strength)).join(''));
		}
	}
	return out.join('');
};
const edge = (side, color) => (side === 'l' ? fill([[0, 0], [5, 0], [5, PH], [0, PH]], color) : fill([[PW - 5, 0], [PW, 0], [PW, PH], [PW - 5, PH]], color));
const frame = (side, color, t = 2.4) => {
	const [o, i] = [plate(side), plate(side, t)];
	return o.map((_, k) => fill([o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]], color)).join('');
};
// A lap a sor magasságához nyúlik (nem arányosan).
const plateSvg = (body, defs = '') => svg(PW, PH, body, defs, ' preserveAspectRatio="none"');
const PLATES = {
	plain: (side) => plateSvg(fill(plate(side), 'url(#a)'), fade(side, 'a', [[0, '#222c27'], [0.55, '#1a231e'], [1, '#161e1a']])),
	owner: (side) => plateSvg(fill(plate(side), 'url(#a)') + comb(side, '#ffd76a') + frame(side, '#8a6a22', 1.4) + edge(side, '#f0c75e'), fade(side, 'a', [[0, '#7a5a16'], [0.45, '#3d2f10'], [1, '#231d0f']])),
	admin: (side) => plateSvg(fill(plate(side), 'url(#a)') + comb(side, '#ff8d99') + frame(side, '#7a2632', 1.4) + edge(side, '#ff6473'), fade(side, 'a', [[0, '#74202e'], [0.45, '#3a161d'], [1, '#221215']])),
	vip: (side) => plateSvg(fill(plate(side), 'url(#a)') + comb(side, '#9fd8ff') + frame(side, '#27597a', 1.4) + edge(side, '#6cc3ff'), fade(side, 'a', [[0, '#1b5478'], [0.45, '#14303f'], [1, '#111d22']])),
	empty: (side) => plateSvg(frame(side, '#26302b', 2)),
	me: (side) => plateSvg(fill(plate(side), '#eff4f0', 0.07) + frame(side, '#eff4f0', 3)),
	won: (side) => plateSvg(fill(plate(side), 'url(#a)'), fade(side, 'a', [[0, '#1a231e'], [0.4, '#1b3a2a'], [1, '#1f8a50']])),
};

const FILES = {};
RANKS.forEach((body, k) => { FILES[`rank_${String(k).padStart(2, '0')}`] = svg(W, H, body); });
FILES.rank_new = svg(W, H, unranked);
FILES.rank_bot = svg(W, H, bot);
FILES.mark_owner = svg(48, 48, shrink(small(crown(52, 30, '#ffd76a', CRIMSON, { h: 30 }), 0.72)));
FILES.mark_admin = svg(48, 48, shrink(small(shield(48, 24, 28, '#ff6473') + star(CX, 46, 15, '#ffe3e6', { outline: false }), 0.78)));
FILES.mark_vip = svg(48, 48, shrink(small(gem('#4bb3f5'), 0.8)));
FILES.mark_streak = svg(48, 48, shrink(small(flame, 0.68)));
FILES.mark_ping = svg(48, 48, shrink(small(signal, 0.95)));
['#e8b43c', '#c9d5dc', '#c07a45'].forEach((color, k) => { FILES[`medal_${k + 1}`] = svg(48, 48, shrink(small(medal(color), 0.95))); });
FILES.mark_pause = svg(48, 48, fill([[13, 8], [20, 8], [20, 40], [13, 40]], '#bcc8c1') + fill([[28, 8], [35, 8], [35, 40], [28, 40]], '#bcc8c1'));
// A szerver logója a TAB fejlécében és a menüben: a 3D-s 1V1 (scripts/render-1v1-logo.py) lapokból rajzolva, ugyanazzal a
// betűkészlettel (Saira Condensed Black körvonala). A betűk oldala a kép közepe felé fut, mint a 3D-s képen; a fény balról
// fentről jön. Széle: sötét körvonal, hogy a menü zöldjén és a pályán is elváljon.
const LOGO = { w: 84, h: 50 };
const GLYPHS = {
	1: [[7, 0], [18.6, 0], [28.2, 44.7], [19.6, 44.7], [9, 39.8], [6.9, 29.9], [13.8, 32.4]],
	V: [[7.8, 0], [24.6, 0], [41.6, 44.7], [30, 44.7], [19.3, 12], [18.6, 12], [21.7, 44.7], [9.8, 44.7]],
};
// A körvonal párhuzamos eltolása befelé (d > 0) vagy kifelé (d < 0); a pontok az óramutatóval ellentétesen jönnek.
function offset(points, d) {
	const edges = points.map((a, k) => {
		const b = points[(k + 1) % points.length];
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
		return { nx, ny, c: nx * a[0] + ny * a[1] + d };
	});
	return edges.map((e, k) => {
		const p = edges[(k + edges.length - 1) % edges.length];
		const det = p.nx * e.ny - p.ny * e.nx;
		const at = [(p.c * e.ny - p.ny * e.c) / det, (p.nx * e.c - p.c * e.nx) / det];
		// Hegyes saroknál a csúcs nem szaladhat el.
		const gap = Math.hypot(at[0] - points[k][0], at[1] - points[k][1]);
		const most = Math.abs(d) * 1.9;
		return gap <= most ? at : [points[k][0] + ((at[0] - points[k][0]) * most) / gap, points[k][1] + ((at[1] - points[k][1]) * most) / gap];
	});
}
function logo1v1() {
	const letters = [['1', RED, -1.2], ['V', '#eef1f6', 24.4], ['1', GREEN, 57.4]].map(([glyph, color, x]) => ({ color, at: move(GLYPHS[glyph], x, 0) }));
	const [mx, my] = [45, 22.35];
	const place = (points) => points.map(([x, y]) => [LOGO.w / 2 + (x - mx) * 0.98, LOGO.h / 2 - (y - my) * 0.98]);
	const back = (points) => points.map(([x, y]) => [mx + (x - mx) * 0.86, my + (y - my) * 0.86]);
	const outline = [];
	const sides = [];
	const fronts = [];
	for (const { at, color } of letters) {
		const inner = offset(at, 1.7);
		const deep = back(at);
		fronts.push(fill(place(at), color));
		outline.push(fill(place(offset(at, -1.6)), '#060a08'), fill(place(offset(deep, -1.6)), '#060a08'));
		at.forEach((a, k) => {
			const m = (k + 1) % at.length;
			const [b, len] = [at[m], Math.hypot(at[m][0] - a[0], at[m][1] - a[1])];
			sides.push(fill(place([a, b, deep[m], deep[k]]), dark(color, 0.72)));
			// A lap kifelé néző iránya a fényhez (balról fentről) képest.
			const lit = (-(b[1] - a[1]) * 0.45 - (b[0] - a[0]) * 0.9) / len;
			fronts.push(fill(place([a, b, inner[m], inner[k]]), lit > 0 ? light(color, lit * 0.5) : dark(color, -lit * 0.42)));
		});
		fronts.push(fill(place(inner), color));
	}
	return outline.join('') + sides.join('') + fronts.join('');
}
FILES.brand = svg(LOGO.w, LOGO.h, logo1v1());
// Az aréna száma mögött: a saját arénádé világos.
FILES.hex_plain = svg(48, 48, shrink(small(rim(44, 40.5, metal('#5b6761')) + fill(hex(40.5), '#1a231e'), 0.53)));
FILES.hex_mine = svg(48, 48, shrink(small(fill(hex(44), '#eff4f0'), 0.53)));
for (const [name, draw] of Object.entries(PLATES)) for (const side of ['l', 'r']) FILES[`plate_${name}_${side}`] = draw(side);

module.exports = { OUT, FILES, RANKS };
if (require.main === module) {
	fs.mkdirSync(OUT, { recursive: true });
	for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(OUT, `${name}.svg`), text);
	console.log(`Kész: ${Object.keys(FILES).length} rajz (${Object.values(FILES).reduce((sum, t) => sum + t.length, 0)} bájt) → ${path.relative(process.cwd(), OUT)}`);
}
