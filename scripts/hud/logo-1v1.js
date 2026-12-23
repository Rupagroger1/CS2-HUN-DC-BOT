// A szerver logója a játékbeli felületeken (brand.svg): a menü tetején, az üdvözlőn és a TAB fejlécében (docs/arculat.md, „Az 1v1
// Aréna logója”). A képet a build-images.js írja ki.
'use strict';
const { COLORS, fill, light, dark, move, svg } = require('./draw.js');

const { RED, GREEN } = COLORS;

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

module.exports = { LOGO, brand: svg(LOGO.w, LOGO.h, logo1v1()) };
