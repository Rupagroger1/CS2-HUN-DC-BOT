// A CS2 HUN logója (2026-12-24): a „pajzs-H”. Egy hajtott pajzs, amely egyben a HUN H betűje, a zászló három sávjával;
// az alsó bevágása lövedék alakú. A bal fele világosabb, a jobb sötétebb, mintha egy középen meghajtott lemez lenne.
// Itt van a rajz és a felirat egyetlen példánya, 100×100-as rácson; a képeket a scripts/render-brand.js készíti belőle
// (web cél), a weboldal fejléce és lábléce az így készült SVG-ket használja. Leírás: docs/arculat.md.
//
// A hat felület hat önálló, egymásra nem vágott alakzat (nem vágómaszk): így kis méretben sincs a széleken idegen színű
// szegély, és ugyanaz az útvonal megy a vászonra (Path2D) és az SVG-be.
const CREST_COLORS = {
  light: { red: '#e8374b', white: '#f5f8f3', green: '#26a063' },
  dark: { red: '#b31e32', white: '#cdd5cf', green: '#17693f' },
};

// A bal fél méretei; a jobb fél a tükörképe. Az a–b vonalak a hajtás felé 9 egységet lejtenek.
const FOLD = 9;
const OUT = 6; // a pajzs külső széle
const IN = 38.5; // a szár belső széle
const TOP = 3;
const RED_END = 29; // a piros és a fehér határa a rács szélén (x = 0)
const WHITE_END = 57; // a fehér és a zöld határa a rács szélén (x = 0)
const slope = (y, x) => y + (FOLD * x) / 50;

// Harmadfokú Bézier-görbe pontja és kettévágása ott, ahol egy lejtő vonalat metsz.
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function split([p0, p1, p2, p3], t) {
  const a = lerp(p0, p1, t);
  const b = lerp(p1, p2, t);
  const c = lerp(p2, p3, t);
  const d = lerp(a, b, t);
  const e = lerp(b, c, t);
  const m = lerp(d, e, t);
  return [[p0, a, d, m], [m, e, c, p3]];
}
function cutAt(curve, line) {
  const side = (t) => { const [x, y] = split(curve, t)[0][3]; return y - slope(line, x); };
  let lo = 0;
  let hi = 1;
  const sign = Math.sign(side(1e-6));
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(side(mid)) === sign) lo = mid; else hi = mid;
  }
  return split(curve, (lo + hi) / 2);
}

const num = (v) => String(Math.round(v * 100) / 100);
const pt = ([x, y], mirror) => `${num(mirror ? 100 - x : x)} ${num(y)}`;

const OUTER = [[OUT, 52], [OUT, 72], [17, 88], [IN, 98]]; // a pajzs alsó íve
const NOSE = [[49, 60.4], [44, 66.5], [IN, 75], [IN, 86]]; // a lövedék orra a csúcstól a hüvelyig
const LAP = 0.4; // ennyivel nyúlik a fehér a szomszéd felület alá, hogy a határukon ne látsszon hajszálrés

// Egy félpajzs három felülete SVG-útvonalként (a fehéret kell előbb rajzolni). A bal fehér a hajtásnál a jobb alá nyúlik.
function half(mirror) {
  const p = (q) => pt(q, mirror);
  const forth = ([, a, b, d]) => `C${p(a)} ${p(b)} ${p(d)}`;
  const back = ([a, b, d]) => `C${p(d)} ${p(b)} ${p(a)}`;
  const outWhite = cutAt(OUTER, WHITE_END + LAP)[0];
  const noseWhite = cutAt(NOSE, WHITE_END + LAP)[0];
  const outGreen = cutAt(OUTER, WHITE_END)[1];
  const noseGreen = cutAt(NOSE, WHITE_END)[1];
  const mid = mirror ? 50 : 50 + LAP;
  return {
    white: `M${p([OUT, slope(RED_END - LAP, OUT)])}L${p([IN, slope(RED_END - LAP, IN)])}V${num(slope(RED_END, IN))}L${p([50, slope(RED_END, 50)])}H${num(mid)}V59.6`
      + `H${num(50)}Q${p([49.4, 59.8])} ${p(NOSE[0])}${forth(noseWhite)}L${p(outWhite[3])}${back(outWhite)}Z`,
    red: `M${p([OUT, slope(TOP, 0)])}L${p([IN, slope(TOP, IN - OUT)])}V${num(slope(RED_END, IN))}L${p([OUT, slope(RED_END, OUT)])}Z`,
    green: `M${p(outGreen[0])}L${p(noseGreen[0])}${forth(noseGreen)}V98${back(outGreen)}Z`,
  };
}

// A teljes körvonal egy darabban, az egyszínű változathoz.
function outline() {
  const l = (q) => pt(q, false);
  const r = (q) => pt(q, true);
  return `M${l([OUT, TOP])}L${l([IN, slope(TOP, IN - OUT)])}V${num(slope(RED_END, IN))}L50 ${num(slope(RED_END, 50))}L${r([IN, slope(RED_END, IN)])}`
    + `V${num(slope(TOP, IN - OUT))}L${r([OUT, TOP])}V52C${r(OUTER[1])} ${r(OUTER[2])} ${r(OUTER[3])}V86C${r(NOSE[2])} ${r(NOSE[1])} ${r(NOSE[0])}`
    + `Q50 58.8 ${l(NOSE[0])}C${l(NOSE[1])} ${l(NOSE[2])} ${l(NOSE[3])}V98C${l(OUTER[2])} ${l(OUTER[1])} ${l(OUTER[0])}Z`;
}

const CREST = { light: half(false), dark: half(true) };

// A jel felületei rajzolási sorrendben: { d, fill }. mono: egyetlen színnel, egy alakzatként (bélyegző, egyszínű nyomat).
function crestShapes({ mono = null } = {}) {
  if (mono) return [{ d: outline(), fill: mono }];
  return ['white', 'red', 'green'].flatMap((band) => ['light', 'dark'].map((side) => ({
    d: CREST[side][band],
    fill: CREST_COLORS[side][band],
  })));
}

const crestSvg = (opts) => crestShapes(opts).map((s) => `<path fill="${s.fill}" d="${s.d}"/>`).join('');

// --- Felirat ---------------------------------------------------------------------------------------------------------
// A weboldal címbetűjének (Archivo Wide, 800; website/public/fonts/archivo-wide.woff2, OFL) körvonalai: így az SVG-hez nem
// kell betűkészlet. w: a betű szélessége, x0–x1: a látható része, 1000 egységes emben, az alapvonaltól fölfelé.
const LETTERS = {
  C: { w: 942, x0: 55, x1: 888, d: 'M487 -12Q343 -12 247 28Q151 69 103 148Q55 227 55 344Q55 515 166 608Q276 700 488 700Q606 700 696 664Q786 629 836 564Q887 500 887 412H689Q689 455 664 486Q638 516 592 532Q546 549 485 549Q413 549 364 524Q315 500 290 457Q264 414 264 357V332Q264 275 290 232Q315 188 364 164Q412 139 482 139Q548 139 596 154Q643 170 668 200Q694 230 694 272H888Q888 187 839 123Q790 59 700 24Q611 -12 487 -12Z' },
  S: { w: 867, x0: 50, x1: 823, d: 'M452 -12Q368 -12 295 -2Q222 8 167 33Q112 58 81 103Q50 148 50 217Q50 219 50 222Q50 225 51 228H251Q250 224 250 220Q249 216 249 211Q249 180 272 162Q296 145 338 138Q380 131 437 131Q460 131 484 132Q509 134 532 138Q555 141 574 148Q592 155 602 166Q613 176 613 192Q613 213 590 226Q568 238 528 246Q489 253 440 259Q392 265 340 274Q288 282 239 296Q190 311 151 335Q112 359 89 397Q66 435 66 489Q66 544 94 584Q121 623 171 649Q221 675 289 688Q357 700 437 700Q519 700 586 687Q652 674 700 648Q747 623 772 584Q798 546 798 494V480H601V488Q601 509 583 526Q565 542 530 552Q496 561 447 561Q388 561 350 554Q312 546 294 534Q276 521 276 505Q276 485 299 474Q322 462 361 455Q400 448 448 442Q497 436 550 428Q602 420 650 406Q699 392 738 368Q777 345 800 308Q823 272 823 219Q823 136 775 85Q727 34 644 11Q560 -12 452 -12Z' },
  '2': { w: 783, x0: 51, x1: 731, d: 'M51 0V44Q51 94 75 134Q99 174 138 208Q178 241 226 270Q273 299 320 326Q374 357 421 382Q468 408 498 434Q528 461 528 492Q528 516 513 534Q498 552 468 562Q438 572 389 572Q340 572 306 558Q273 544 256 521Q240 498 240 470V446H57Q56 453 56 458Q55 464 55 471Q55 543 96 594Q138 644 217 672Q296 700 409 700Q480 700 538 687Q595 674 637 649Q679 624 701 586Q723 548 723 497Q723 448 698 408Q674 368 634 336Q593 303 544 277Q496 251 448 229Q420 216 392 204Q364 191 342 179Q319 167 305 154H731V0Z' },
  H: { w: 989, x0: 85, x1: 904, d: 'M85 0V688H288V432H701V688H904V0H701V268H288V0Z' },
  U: { w: 968, x0: 82, x1: 887, d: 'M484 -12Q348 -12 259 28Q170 67 126 142Q82 218 82 324V688H285V333Q285 241 337 190Q389 139 484 139Q579 139 631 190Q683 241 683 333V688H887V324Q887 218 843 142Q799 67 710 28Q620 -12 484 -12Z' },
  N: { w: 988, x0: 85, x1: 903, d: 'M85 0V688H267L623 367Q632 359 646 345Q661 331 676 316Q692 301 703 288H712Q712 306 712 333Q711 360 711 381V688H903V0H724L376 314Q352 335 326 361Q300 387 284 402H276Q276 389 276 360Q277 331 277 298V0Z' },
};
const TRACK = -8;
const WORD_COLOR = '#eff4f0';

// Két sor, egy tömbbe zárva: a CS2 és a HUN ugyanattól a függőlegestől ugyanaddig tart (a CS2 ezért kicsit nagyobb).
const WORD = { x: 113, width: 121.5, lines: [{ text: 'CS2', base: 47.6 }, { text: 'HUN', base: 86.8 }] };

function wordShapes({ x = WORD.x, color = WORD_COLOR } = {}) {
  return WORD.lines.flatMap(({ text, base }) => {
    const glyphs = [...text].map((ch) => LETTERS[ch]);
    const ink = glyphs.reduce((sum, g) => sum + g.w + TRACK, -TRACK) - glyphs[0].x0 - (glyphs.at(-1).w - glyphs.at(-1).x1);
    const k = WORD.width / ink;
    let pen = x - glyphs[0].x0 * k;
    return glyphs.map((g) => {
      const at = pen;
      pen += (g.w + TRACK) * k;
      return { d: g.d, x: at, y: base, k, fill: color };
    });
  });
}

const round = (v) => String(Math.round(v * 1e4) / 1e4);
const wordSvg = (opts) => wordShapes(opts)
  .map((s) => `<path fill="${s.fill}" transform="translate(${round(s.x)} ${s.y}) scale(${round(s.k)} -${round(s.k)})" d="${s.d}"/>`).join('');

// A teljes logó (jel + felirat) a rajz széléig vágva. word: a felirat színe (világos háttérre sötét kell).
const LOGO_BOX = { x: OUT, y: TOP, width: WORD.x + WORD.width - OUT, height: 98 - TOP };
const MARK_BOX = { x: OUT, y: TOP, width: 100 - 2 * OUT, height: 98 - TOP };
const svgFile = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">${body}</svg>\n`;
const logoSvg = ({ word, mono } = {}) => svgFile(LOGO_BOX, crestSvg({ mono }) + wordSvg({ color: mono || word }));
const markSvg = ({ mono } = {}) => svgFile(MARK_BOX, crestSvg({ mono }));

// Ugyanez vászonra: a jel a (cx, cy) középpel, size magasan. Path2D: a hívó vásznának Path2D-je (böngésző vagy @napi-rs/canvas).
function drawCrest(ctx, Path2D, cx, cy, size, opts) {
  const k = size / MARK_BOX.height;
  ctx.save();
  ctx.translate(cx - 50 * k, cy - (TOP + MARK_BOX.height / 2) * k);
  ctx.scale(k, k);
  for (const shape of crestShapes(opts)) {
    ctx.fillStyle = shape.fill;
    ctx.fill(new Path2D(shape.d));
  }
  ctx.restore();
}

module.exports = { CREST, CREST_COLORS, LOGO_BOX, MARK_BOX, crestShapes, drawCrest, logoSvg, markSvg };
