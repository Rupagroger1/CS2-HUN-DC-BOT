// A játékbeli rajzok közös ecsetje: a hatszög, a ferde vágás, a fém perem és a jelek (kard, csillag, korona, turul, babér).
// Ebből készül a 18 rangjelvény (build-ranks.js) és minden más rajz (build-shapes.js: lapok, állapotjelek, ikonok), így az
// összes felület egy kéztől való. A rajzokat a build-images.js írja ki.
//
// A közös alak a „vágás”: az 1v1 két felét elválasztó ferde vonal. Mindenhol ugyanaz a dőlés (SLOPE): a lapok vége, a
// jelvények lapjának két fele, a menü gombjai és a szavazás sorai.
//
// A CS2 a saját SVG-rajzolójával teszi képpé: csak path és egyenes színátmenet (szöveg, szűrő, maszk, stílusblokk nélkül);
// ezt a scripts/hud/check.js nézi. A jelvények mezője 120×96, a jeleké 48×48.
'use strict';

// Egy képpont magasságra ennyi vízszintes elmozdulás.
const SLOPE = 26 / 72;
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

// Egy alakzat a vágás bal vagy jobb felén (a közepén átmenő ferde vonal mentén elvágva).
const side = ([x, y], cx, cy) => x - cx + SLOPE * (y - cy);
function cut(points, right, cx = CX, cy = CY, shift = 0) {
	const at = (p) => (side(p, cx, cy) - shift) * (right ? 1 : -1);
	return points.flatMap((p, k) => {
		const q = points[(k + 1) % points.length];
		const [a, b] = [at(p), at(q)];
		const cross = [p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)];
		return [...(a >= 0 ? [p] : []), ...((a >= 0) !== (b >= 0) ? [cross] : [])];
	});
}

// Az alap: sötét körvonal, fém perem, vékony belső él, és a vágással kettéosztott lap (a jobb fele árnyékban).
function base(metalColor, face, { r = 44, width = 7, tones = metal(metalColor) } = {}) {
	const inner = hex(r - width - 1.6);
	return [
		fill(hex(r + 2.4), '#060a08'),
		rim(r, r - width, tones),
		fill(hex(r - width), dark(face, 0.62)),
		fill(cut(inner, false), light(face, 0.05)),
		fill(cut(inner, true), dark(face, 0.4)),
		// A vágás éle.
		fill(cut(cut(inner, true), false, CX, CY, 1.1), light(face, 0.3), 0.55),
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

// A természetes méret a rajz duplája: a CS2 ekkorában teszi képpé, így 1440p-n és 4K-n is éles.
const svg = (w, h, body, defs = '', extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="0 0 ${w} ${h}"${extra}>\n${defs}${body.replace(/\/></g, '/>\n<')}\n</svg>\n`;
const badge = (body) => svg(W, H, body);
// Egy 120×96-os rajz a közepe körül kicsinyítve a 48×48-as mezőbe (a jelek a nevek mellett).
const mark = (body, scale) => svg(48, 48, body.replace(/ d="([^"]+)"/g, (_, d) => ` d="${d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (__, x, y) => `${n(24 + (Number(x) - CX) * scale)} ${n(24 + (Number(y) - CY) * scale)}`)}"`));

// A család színei: a zászlóé, a rangoké és a fémeké.
const COLORS = {
	STEEL: '#8d9aa3', SILVER: '#c9d5dc', GOLD: '#e8b43c', BLUE: '#4f93d8', SKY: '#8fc4f5', VIOLET: '#9a5fe6', LILAC: '#c79bff',
	CRIMSON: '#d8354a', RED: '#d32a3c', GREEN: '#1f8a50', BONE: '#eef1ea', LEMON: '#ffd76a', INK: '#060a08',
};

module.exports = { SLOPE, W, H, CX, CY, COLORS, n, fill, light, dark, mix, move, spin, flip, both, hex, rim, metal, cut, base, star, chevron, sword, laurel, crown, turul, shield, wings, svg, badge, mark };
