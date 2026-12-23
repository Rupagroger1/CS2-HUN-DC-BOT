// A 18 rang jelvénye, az új játékosé és a boté. Mindegyik ugyanabból az alakból készül (a szerver hatszög-jelvénye, a vágással
// kettéosztva; draw.js), így egy kéztől valók. A képeket a build-images.js írja ki.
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
// A jelek nagyok és világosak: a legkisebb listán a jelvény csak 38 képpont magas, ott is ezeknek kell látszaniuk.
'use strict';
const { CX, CY, COLORS, fill, light, dark, base, star, chevron, sword, laurel, crown, turul, shield, wings, badge } = require('./draw.js');

const { STEEL, SILVER, GOLD, BLUE, SKY, LILAC, CRIMSON, RED, GREEN, BONE, LEMON } = COLORS;

// Minél kevesebb a sáv, annál vastagabb: az egysávos is kitölti a jelvényt.
const chevrons = (count, color) => {
	const [thick, gap] = [[15, 0], [11, 17.5], [8.6, 14], [7, 11.6]][count - 1];
	const rise = 12;
	const total = (count - 1) * gap + rise + thick;
	return Array.from({ length: count }, (_, k) => chevron(CY - total / 2 + k * gap, 23 - count * 0.8, thick, rise, color)).join('');
};
const silverFace = '#2a3640';
const goldFace = '#4c340e';
const blueFace = '#173a60';
const violetFace = '#3c1c6c';
const MARK = light(STEEL, 0.3);

const RANKS = [
	base(STEEL, silverFace) + chevrons(1, MARK),
	base(STEEL, silverFace) + chevrons(2, MARK),
	base(STEEL, silverFace) + chevrons(3, MARK),
	base(STEEL, silverFace) + chevrons(4, MARK),
	base(SILVER, '#33424d') + chevron(52, 17, 6, 9, SILVER) + chevron(62, 17, 6, 9, SILVER) + star(CX, 36, 13, '#f4f8fa'),
	wings(2, SILVER) + base(SILVER, '#33424d') + chevron(54, 17, 6, 9, SILVER) + chevron(64, 15, 6, 8, SILVER) + star(CX, 37, 15.5, '#ffffff'),

	base(GOLD, goldFace) + star(CX, 50, 23, LEMON),
	base(GOLD, goldFace) + star(45.4, 49, 15.4, LEMON) + star(74.6, 49, 15.4, LEMON),
	base(GOLD, goldFace) + star(CX, 34, 14.4, LEMON) + star(45, 59, 14.4, LEMON) + star(75, 59, 14.4, LEMON),
	wings(2, GOLD) + base(GOLD, goldFace) + laurel(24.5, GOLD, { cy: 48, from: 108, to: 226, size: 9 }) + star(CX, 46, 16, LEMON),

	base(BLUE, blueFace) + sword(0, SKY, '#d7e6f3', { scale: 1.12 }),
	base(BLUE, blueFace) + sword(-42, SKY, '#d7e6f3', { scale: 1.08 }) + sword(42, SKY, '#d7e6f3', { scale: 1.08 }),
	base(BLUE, blueFace) + laurel(28, SKY, { from: 106, to: 214, size: 8, count: 6 }) + sword(-36, '#d9ecff', GOLD, { scale: 0.86, cy: 45 }) + sword(36, '#d9ecff', GOLD, { scale: 0.86, cy: 45 }),
	wings(3, SKY) + base(SKY, blueFace) + shield(48, 22, 26, SKY) + star(CX, 46, 14, LEMON),

	wings(3, LILAC) + base(LILAC, violetFace) + turul(48, 0.86, LILAC),
	wings(3, GOLD) + base(GOLD, violetFace) + turul(54, 0.8, LILAC) + crown(26, 11, LEMON, CRIMSON, { h: 10 }),

	wings(3, '#ffcf5a') + base('#f2bb45', '#6a0f20') + sword(-48, '#ffe3e6', LEMON, { cy: 53, scale: 0.92 }) + sword(48, '#ffe3e6', LEMON, { cy: 53, scale: 0.92 })
		+ crown(43, 19, LEMON, CRIMSON, { h: 18 }),

	wings(3, LEMON) + base(BONE, '#101a15', { width: 9, tones: [RED, BONE, GREEN, dark(GREEN, 0.25), dark(BONE, 0.14), light(RED, 0.16)] })
		+ laurel(24.5, LEMON, { from: 104, to: 222, size: 8.4 }) + star(CX, 45, 18.5, LEMON, { inner: 0.46 }),
];

// Még nincs rangja (új játékos), és a bot.
const unranked = base('#66736c', '#1a231e', { width: 5 }) + fill([[48, 44], [72, 44], [72, 50.5], [48, 50.5]], '#98a69e') + fill([[48, 50.5], [72, 50.5], [72, 52], [48, 52]], '#4d5a53');
const bot = base('#5b6761', '#1a231e', { width: 5 })
	+ fill([[44, 38], [76, 38], [76, 62], [44, 62]], '#98a69e') + fill([[44, 55], [76, 55], [76, 62], [44, 62]], '#77847d')
	+ fill([[50, 45], [56, 45], [56, 51], [50, 51]], '#0e1512') + fill([[64, 45], [70, 45], [70, 51], [64, 51]], '#0e1512')
	+ fill([[58.6, 31], [61.4, 31], [61.4, 38], [58.6, 38]], '#98a69e') + fill([[57, 27], [63, 27], [63, 32], [57, 32]], '#58d493');

const FILES = {};
RANKS.forEach((body, k) => { FILES[`rank_${String(k).padStart(2, '0')}`] = badge(body); });
FILES.rank_new = badge(unranked);
FILES.rank_bot = badge(bot);

module.exports = { FILES };
