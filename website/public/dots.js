// CS2 HUN – a pontmező (2026-12-21, a teljes megújítás): az oldalak jele.
//
// Egy pont = egy tag. A főoldalon annyi pont van, ahány tagja a Discordnak, és ezekből áll össze Magyarország térképe; a
// világos pontok az online tagok, a pirosak a hangszobákban beszélgetők. Görgetéskor ugyanezek a pontok a következő rész
// ábrájává rendeződnek. Az aloldalak fejlécében kevesebb pont rajzol egy-egy jelet (dobogó, pajzs, kés …).
//
// Használat (a stílus a styles.css-ben: .field, .slot):
//   <section data-field data-band="green">           a mező; a vászon ennek a hátterére kerül
//     <div class="slot" data-dots="shield"></div>     egy ábra helye (ebből több is lehet, a képernyő közepéhez közelebbi él)
//   </section>
//   data-band: red | paper | green | dark – milyen színű sáv fölött mennek a pontok (több is lehet egy mezőben)
//   data-count: hány pont legyen (a főoldalon az élő taglétszám: data-field="members"); az élő adat átírhatja
//   data-dots="columns" data-values="171,174,…": oszlopdiagram, pontosan annyi ponttal, amennyi az értékek összege
//
// Teljesítmény: a pontok egyetlen WebGL-hívással rajzolódnak, képkockánként kb. fél ms processzoridővel. A mező csak akkor
// számol, ha a képernyőn van és mozog valami; amint a pontok megállnak, a rajzolás is leáll (nem vesz el FPS-t a játéktól).
// Csökkentett vagy kikapcsolt mozgásnál, illetve WebGL nélkül állókép készül. Külső könyvtár nincs.
(() => {
  const root = document.documentElement;
  const still = root.dataset.motion === 'off' || root.dataset.calm === 'on';
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  // --- Színek ----------------------------------------------------------------------------------------------------
  // Hat árnyalat sávonként: halvány, világos, kiemelt, és a zászló három színe. A pont színe attól függ, melyik sáv fölött
  // jár épp, ezért a sávhatáron átrepülő pont ott vált színt.
  const DIM = 0;
  const LIT = 1;
  const HOT = 2;
  const RED = 3;
  const WHITE = 4;
  const GREEN = 5;
  const KINDS = ['dark', 'red', 'paper', 'green'];
  const PALETTE = {
    dark: [[186, 206, 196, 0.36], [240, 245, 241, 1], [255, 70, 88, 1], [226, 48, 66, 1], [243, 246, 242, 1], [46, 160, 100, 1]],
    red: [[255, 255, 255, 0.36], [255, 255, 255, 1], [11, 17, 14, 1], [11, 17, 14, 1], [255, 255, 255, 1], [255, 255, 255, 0.6]],
    paper: [[14, 21, 18, 0.26], [14, 21, 18, 1], [211, 42, 60, 1], [211, 42, 60, 1], [14, 21, 18, 0.4], [23, 105, 63, 1]],
    green: [[255, 255, 255, 0.32], [255, 255, 255, 1], [11, 17, 14, 1], [255, 255, 255, 0.6], [255, 255, 255, 1], [11, 17, 14, 1]],
  };
  const PALETTE_FLAT = new Float32Array(KINDS.flatMap((kind) => PALETTE[kind].flatMap(([r, g, b, a]) => [r / 255, g / 255, b / 255, a])));

  // --- Ábrák -----------------------------------------------------------------------------------------------------
  // Minden ábra egy kis vászonra rajzolódik, a pontok ebből kapnak helyet. A rajz színe adja az árnyalatot:
  const INK = { lit: '#ffffff', dim: '#000000', hot: '#ff0000', red: '#ff00ff', white: '#00ffff', green: '#00ff00' };
  const TONE_BY_BITS = { 7: LIT, 0: DIM, 4: HOT, 5: RED, 3: WHITE, 2: GREEN };

  // Magyarország körvonala, a Balaton, a Duna és a Tisza (Natural Earth, közkincs), 1000 × 613 egységre egyszerűsítve.
  const MAP = {
    border: '1000 135 994 145 983 151 981 161 974 163 965 173 954 176 938 170 933 171 929 181 911 183 901 194 895 213 885 216 872 228 869 233 871 255 868 261 859 264 850 276 844 303 836 317 817 335 822 342 819 353 810 360 809 373 802 376 797 382 793 396 798 400 797 404 788 411 782 421 768 426 766 438 759 454 765 467 752 471 745 495 738 497 731 506 694 499 685 506 686 515 681 516 679 523 674 527 664 529 645 519 641 525 618 526 612 534 604 527 596 527 590 523 581 526 565 522 545 529 527 519 509 521 500 528 502 533 495 540 484 550 474 551 467 561 450 560 441 553 436 559 436 565 426 568 426 574 412 572 403 577 400 576 395 582 378 577 366 597 359 602 352 602 342 613 335 609 328 612 312 604 293 607 265 602 260 607 253 597 230 591 229 580 221 571 209 567 196 566 193 569 191 565 184 567 183 560 182 563 176 560 180 558 174 554 170 540 164 532 151 530 141 524 117 494 115 483 110 474 108 476 100 471 97 474 83 456 74 452 71 455 62 448 60 439 42 421 40 418 47 412 46 408 39 405 30 389 35 376 28 371 0 370 19 353 27 339 43 340 47 343 58 341 55 336 49 335 59 330 53 322 61 310 59 308 50 309 51 302 47 300 48 287 56 280 49 265 50 254 53 251 57 255 73 248 81 242 80 233 88 227 79 205 46 197 51 191 53 192 62 187 64 179 70 177 88 182 94 192 104 194 111 186 114 191 119 192 145 187 141 182 140 167 142 164 134 153 144 149 146 130 161 119 183 124 218 160 223 159 233 169 255 178 298 175 316 177 362 168 383 172 394 162 401 160 391 151 391 130 398 125 405 115 428 109 461 110 472 104 492 105 499 99 504 79 520 74 530 81 540 80 543 91 550 89 559 95 565 95 591 79 596 70 601 71 610 65 616 69 624 63 638 30 647 20 647 9 694 0 715 11 729 12 739 17 756 11 762 14 771 5 786 2 797 7 800 15 810 17 814 28 823 43 835 51 860 43 882 42 900 33 911 36 908 46 915 48 916 60 923 71 942 71 953 85 960 102 981 98 989 104 997 113 993 128',
    balaton: '262 370 258 373 217 391 203 402 179 400 172 401 170 398 172 391 184 393 187 392 190 386 196 383 207 387 218 379 228 376 234 368 255 361 257 358 265 363 266 357 261 352 280 340 288 327 297 330 306 337 306 340 298 352 293 356 269 363',
    duna: '188 127 203 147 211 151 218 160 223 159 233 169 255 178 298 175 316 177 332 172 362 168 383 172 397 161 413 162 421 166 434 160 444 166 447 190 436 223 438 237 435 248 421 263 411 299 413 321 424 333 422 339 423 358 418 367 417 376 426 389 429 403 421 415 407 424 417 449 413 475 416 485 416 515 414 519 410 517 384 547 383 553 404 580',
    tisza: '960 102 956 103 952 108 939 110 933 107 919 95 919 88 912 82 912 70 906 66 911 36 900 33 891 40 882 56 878 58 872 57 860 71 848 73 825 87 811 84 791 87 786 95 787 112 783 116 767 118 758 113 756 117 750 118 742 124 739 137 732 147 731 158 728 162 728 171 720 173 715 184 707 192 690 194 686 201 680 204 677 215 651 232 647 241 632 249 631 253 640 257 641 269 644 271 642 282 633 285 628 281 617 295 601 309 600 315 604 317 605 332 614 329 618 333 609 335 592 349 592 352 599 355 592 364 582 368 581 376 589 393 595 397 595 401 604 403 607 409 596 433 602 450 605 452 604 468 610 494 606 499 597 502 584 528',
  };

  // Az AK-47 csöve merre néz a képen (-1: balra).
  const RIFLE = { side: -1 };

  // A logó (C – katona – S) egyszerű körvonala az 512-es rácsán, az assets/branding/logo/logo.png rajzáról.
  const LOGO = 'M73 326L146 326L154 326L159 323L168 302L168 300L167 299L95 299L88 298L108 246L108 242L105 239L108 238L182 237L190 236L195 231L201 217L203 213L202 210L137 210L138 212L137 212L134 212L134 210L126 210L124 210L125 212L124 212L122 211L123 210L118 210L117 212L106 214L100 216L94 219L87 226L85 225L80 235L59 287L54 305L56 314L63 322ZM185 350L197 349L198 336L200 333L220 309L237 280L242 278L256 295L251 308L251 314L248 320L249 326L245 347L248 349L265 350L273 349L276 348L276 346L275 343L266 338L263 334L263 330L267 326L277 294L277 289L268 267L260 256L261 250L265 246L270 235L271 231L270 228L273 225L286 228L291 228L300 223L311 220L310 213L315 208L326 202L335 200L337 201L346 198L361 198L362 197L362 194L343 194L342 192L341 186L335 192L333 191L312 192L309 187L290 185L284 192L282 188L285 184L284 182L286 177L285 172L283 170L278 165L271 163L265 163L259 166L255 172L254 183L251 186L247 186L241 188L236 195L234 194L234 194L231 198L227 211L222 214L218 231L223 237L221 238L217 239L215 244L214 250L216 255L215 259L214 261L210 259L207 263L209 267L207 281L208 285L207 292L196 305L192 315L188 320L188 325L180 346L181 349ZM290 327L387 327L399 323L406 319L412 312L417 305L425 283L426 272L423 264L419 259L411 255L347 254L350 244L346 239L438 238L444 233L453 211L353 211L345 213L335 219L326 229L315 256L315 266L319 275L324 280L331 283L386 283L392 284L393 286L389 297L387 300L301 301L298 303L294 309L288 326Z';

  function trace(c, data) {
    const n = data.split(' ');
    c.beginPath();
    for (let i = 0; i < n.length; i += 2) c.lineTo(Number(n[i]), Number(n[i + 1]));
  }

  // A rajz arányosan, középre igazítva fér a helyére.
  function fit(c, w, h, width, height) {
    const scale = Math.min(w / width, h / height);
    c.translate((w - width * scale) / 2, (h - height * scale) / 2);
    c.scale(scale, scale);
  }

  function box(c, x, y, w, h, r = 0) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }

  function disc(c, x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }

  function cut(c, draw) {
    c.save();
    c.globalCompositeOperation = 'destination-out';
    draw();
    c.restore();
  }

  // Egy alak: fej és váll.
  function person(c, x, y, size, ink) {
    c.fillStyle = ink;
    disc(c, x, y + size * 0.24, size * 0.2);
    c.beginPath();
    c.moveTo(x - size * 0.36, y + size);
    c.lineTo(x - size * 0.36, y + size * 0.86);
    c.bezierCurveTo(x - size * 0.36, y + size * 0.42, x + size * 0.36, y + size * 0.42, x + size * 0.36, y + size * 0.86);
    c.lineTo(x + size * 0.36, y + size);
    c.closePath();
    c.fill();
  }

  function text(c, w, h, value, { stretch = 1 } = {}) {
    c.fillStyle = INK.lit;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.font = '800 200px "Archivo Wide", "Archivo", sans-serif';
    const m = c.measureText(value);
    const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const scale = Math.min((w * stretch) / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight), h / height);
    c.translate(w / 2, h / 2);
    c.scale(scale, scale);
    c.fillText(value, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, height / 2 - m.actualBoundingBoxDescent);
  }

  const IMAGES = {
    rifle: '/img/arena/skin-ak47.webp',
    awp: '/img/arena/skin-awp.webp',
    knife: '/img/arena/skin-kes.webp',
  };

  // Az 1v1 ábra mérete és a lövés adatai a rajz egységeiben: honnan indul a lövedék, hol a V közepe, és mekkora a sebesség.
  const DUEL = { w: 400, h: 170, y: 88, muzzle: 92, target: 352, middle: 200, speed: 560, first: 2.6, every: 6.5 };

  const SHAPES = {
    hungary(c, w, h) {
      fit(c, w, h, 1000, 613);
      c.fillStyle = INK.lit;
      trace(c, MAP.border);
      c.fill();
      cut(c, () => {
        c.lineWidth = 11;
        c.lineJoin = 'round';
        trace(c, MAP.duna);
        c.stroke();
        c.lineWidth = 8;
        trace(c, MAP.tisza);
        c.stroke();
        trace(c, MAP.balaton);
        c.fill();
        c.lineWidth = 5;
        c.stroke();
      });
    },
    // Öt hely egy csapatban: a betöltöttek világosak, a szabadok halványak (data-filled, data-size; élő csapatkeresésből).
    squad(c, w, h, slot) {
      const size = clamp(Number(slot.dataset.size) || 5, 2, 5);
      const filled = clamp(Number(slot.dataset.filled) || size - 1, 0, size);
      fit(c, w, h, size * 88 - 14, 226);
      for (let i = 0; i < size; i += 1) {
        const x = 37 + i * 88;
        c.fillStyle = i < filled ? INK.lit : INK.dim;
        disc(c, x, 30, 28);
        c.beginPath();
        c.roundRect(x - 37, 68, 74, 158, [37, 37, 0, 0]);
        c.fill();
      }
    },
    // A logó: a C, a katona és az S a zászló három sávjával.
    logo(c, w, h) {
      fit(c, w, h, 400, 188);
      c.translate(-54, -162.5);
      // Minden jel (C, katona, S) külön kap zászlósávokat: a katona magasabb a betűknél, közös sávokkal a betűkön alig jutna
      // hely a pirosnak. A határokkal a három szín pontjainak száma egyforma (a tulajdonos kérése, 2026-12-26).
      LOGO.split(/(?=M)/).forEach((part, n) => {
        const [white, green] = n === 1 ? [228, 288] : [240, 288];
        c.save();
        c.clip(new Path2D(part));
        for (const [band, from, to] of [['red', 160, white], ['white', white, green], ['green', green, 352]]) {
          c.fillStyle = INK[band];
          c.fillRect(54, from, 400, to - from);
        }
        c.restore();
      });
    },
    podium(c, w, h) {
      fit(c, w, h, 300, 240);
      c.fillStyle = INK.lit;
      box(c, 104, 98, 92, 142);
      c.fillStyle = INK.dim;
      box(c, 6, 142, 92, 98);
      box(c, 202, 166, 92, 74);
      person(c, 150, 4, 88, INK.lit);
      person(c, 52, 48, 88, INK.dim);
      person(c, 248, 72, 88, INK.dim);
    },
    // Az ELO-esély görbéje: minél nagyobb a különbség, annál laposabb.
    curve(c, w, h) {
      fit(c, w, h, 420, 230);
      const y = (x) => 214 - 198 / (1 + Math.exp(-(x - 210) / 42));
      c.fillStyle = INK.dim;
      c.beginPath();
      c.moveTo(0, 230);
      for (let x = 0; x <= 420; x += 6) c.lineTo(x, y(x) + 16);
      c.lineTo(420, 230);
      c.fill();
      c.lineWidth = 17;
      c.lineCap = 'round';
      c.strokeStyle = INK.lit;
      c.beginPath();
      for (let x = 9; x <= 411; x += 6) c.lineTo(x, y(x));
      c.stroke();
    },
    heart(c, w, h) {
      fit(c, w, h, 200, 180);
      c.fillStyle = INK.lit;
      c.beginPath();
      c.moveTo(100, 176);
      c.bezierCurveTo(40, 130, 4, 98, 4, 54);
      c.bezierCurveTo(4, 24, 27, 4, 53, 4);
      c.bezierCurveTo(74, 4, 91, 15, 100, 33);
      c.bezierCurveTo(109, 15, 126, 4, 147, 4);
      c.bezierCurveTo(173, 4, 196, 24, 196, 54);
      c.bezierCurveTo(196, 98, 160, 130, 100, 176);
      c.fill();
    },
    shield(c, w, h) {
      fit(c, w, h, 180, 210);
      c.fillStyle = INK.lit;
      c.beginPath();
      c.moveTo(90, 4);
      c.bezierCurveTo(62, 26, 34, 32, 8, 34);
      c.lineTo(8, 104);
      c.bezierCurveTo(8, 158, 42, 190, 90, 206);
      c.bezierCurveTo(138, 190, 172, 158, 172, 104);
      c.lineTo(172, 34);
      c.bezierCurveTo(146, 32, 118, 26, 90, 4);
      c.fill();
      cut(c, () => {
        c.lineWidth = 19;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(54, 106);
        c.lineTo(80, 132);
        c.lineTo(128, 78);
        c.stroke();
      });
    },
    // Két összekapcsolt gyűrű: Discord és Steam.
    link(c, w, h) {
      fit(c, w, h, 300, 180);
      c.lineWidth = 26;
      c.strokeStyle = INK.lit;
      c.beginPath();
      c.arc(100, 90, 72, 0, Math.PI * 2);
      c.stroke();
      cut(c, () => {
        c.lineWidth = 44;
        c.beginPath();
        c.arc(200, 90, 72, Math.PI * 0.62, Math.PI * 1.1);
        c.stroke();
      });
      c.strokeStyle = INK.hot;
      c.beginPath();
      c.arc(200, 90, 72, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = INK.lit;
      cut(c, () => {
        c.lineWidth = 44;
        c.beginPath();
        c.arc(100, 90, 72, -Math.PI * 0.4, Math.PI * 0.02);
        c.stroke();
      });
      c.beginPath();
      c.arc(100, 90, 72, -Math.PI * 0.46, Math.PI * 0.08);
      c.stroke();
    },
    // Profilkártya: arckép, név, számok.
    card(c, w, h) {
      fit(c, w, h, 320, 190);
      c.fillStyle = INK.dim;
      box(c, 0, 0, 320, 190, 14);
      cut(c, () => {
        box(c, 20, 22, 92, 146, 6);
        box(c, 130, 28, 168, 24);
        box(c, 130, 66, 110, 14);
        box(c, 130, 104, 168, 62);
      });
      person(c, 66, 46, 112, INK.lit);
      c.fillStyle = INK.lit;
      box(c, 133, 31, 150, 18);
      box(c, 133, 110, 44, 50);
      box(c, 193, 124, 44, 36);
      box(c, 253, 140, 44, 20);
    },
    person(c, w, h) {
      fit(c, w, h, 80, 104);
      person(c, 40, 2, 100, INK.lit);
    },
    // Beszélgetés: két buborék.
    chat(c, w, h) {
      fit(c, w, h, 300, 200);
      c.fillStyle = INK.lit;
      box(c, 0, 0, 200, 104, 26);
      c.beginPath();
      c.moveTo(28, 92);
      c.lineTo(28, 136);
      c.lineTo(74, 98);
      c.fill();
      c.fillStyle = INK.dim;
      box(c, 112, 116, 188, 60, 22);
      c.beginPath();
      c.moveTo(262, 166);
      c.lineTo(272, 200);
      c.lineTo(226, 170);
      c.fill();
    },
    // Két fél, egymással szemben, köztük az 1v1 szerver felirata: 1V1. A két ellenfél időnként átlő rajta (Field.shoot); az
    // ottani számítás ugyanezzel a 400×170-es rajzzal dolgozik (DUEL).
    duel(c, w, h) {
      fit(c, w, h, DUEL.w, DUEL.h);
      person(c, 48, 30, 122, INK.lit);
      person(c, 352, 30, 122, INK.lit);
      // Dőlt betűk, mint a logón: a két 1-es a két ellenfél, köztük a világos V.
      c.transform(1, 0, -0.2, 1, 18, 0);
      const poly = (ink, ...at) => {
        c.fillStyle = ink;
        c.beginPath();
        for (let i = 0; i < at.length; i += 2) c.lineTo(at[i], at[i + 1]);
        c.fill();
      };
      const one = (x) => poly(INK.hot, x, 58, x + 25, 36, x + 48, 36, x + 48, 148, x + 20, 148, x + 20, 72, x, 84);
      one(98);
      one(250);
      poly(INK.lit, 154, 36, 184, 36, 201, 104, 218, 36, 248, 36, 217, 148, 185, 148);
    },
    // Szöveg vagy szám.
    text(c, w, h, slot) {
      text(c, w, h, slot.dataset.text || '/');
    },
    // A fegyverek a képükből: a világosabb rész nagyobb pont (raszter, mint a nyomtatásban).
    image(c, w, h, slot, image) {
      const scale = Math.min(w / image.naturalWidth, h / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      c.drawImage(image, (w - width) / 2, (h - height) / 2, width, height);
    },
  };

  // Oszlopdiagram: minden érték egy oszlop, alulról töltve; az utolsó (a mai nap) kiemelve.
  function columns(slot, count, ratio) {
    const values = slot.dataset.values.split(',').map((value) => Math.max(0, Math.round(Number(value) || 0)));
    const max = Math.max(1, ...values);
    const col = 1 / values.length;
    const height = 1 / ratio;
    let across = 1;
    while (across < 40 && Math.ceil(max / across) * ((col * 0.82) / across) > height) across += 1;
    const step = (col * 0.82) / across;
    const out = { x: new Float32Array(count), y: new Float32Array(count), size: new Float32Array(count).fill(1.16), tone: new Uint8Array(count), step };
    let i = 0;
    values.forEach((value, n) => {
      for (let k = 0; k < value && i < count; k += 1, i += 1) {
        out.x[i] = n * col + col * 0.09 + ((k % across) + 0.5) * step;
        out.y[i] = 1 - ((Math.floor(k / across) + 0.5) * step) / height;
        out.tone[i] = n === values.length - 1 ? HOT : LIT;
      }
    });
    for (const total = i; i < count && total; i += 1) for (const key of ['x', 'y', 'tone']) out[key][i] = out[key][i % total];
    return out;
  }

  // Az ábra pontjai: háromszögrács az ábrán belül. Visszaad: x, y (0…1), méret, árnyalat.
  // A térképen pontosan annyi hely van, ahány tag; a többi ábrán egy helyre több pont is kerülhet (data-stack), így a raszter
  // ott is szellős marad.
  function sample(slot, count, ratio, image) {
    if (slot.dataset.dots === 'columns') return columns(slot, count, ratio);
    const exact = slot.dataset.dots === 'hungary';
    const places = exact ? count : Math.round(count / (Number(slot.dataset.stack) || 1));
    const w = 420;
    const h = Math.max(40, Math.round(w / ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    const name = slot.dataset.dots;
    c.save();
    (image ? SHAPES.image : SHAPES[name] ?? SHAPES.logo)(c, w, h, slot, image);
    c.restore();
    const { data } = c.getImageData(0, 0, w, h);
    let area = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 127) area += 1;
    if (!area) return null;

    const inside = (x, y) => {
      const i = ((y | 0) * w + (x | 0)) * 4;
      return data[i + 3] > 127 ? i : -1;
    };
    let step = Math.sqrt((area * 2) / (Math.sqrt(3) * places)) * (exact ? 1.04 : 0.97);
    let points = [];
    for (let round = 0; round < 60; round += 1) {
      points = [];
      const rowH = (step * Math.sqrt(3)) / 2;
      for (let y = rowH / 2, row = 0; y < h; y += rowH, row += 1) {
        for (let x = step / 2 + (row % 2 ? step / 2 : 0), col = 0; x < w; x += step, col += 1) {
          const at = inside(x, y);
          if (at >= 0) points.push([x, y, at, row, col]);
        }
      }
      if (exact ? points.length >= count : points.length && points.length <= places) break;
      step *= exact ? 0.994 : 1.006;
    }
    // Egy ívelt él legalján vagy tetején egyedül maradó pont hibának látszik: ami a saját sorában magányos, és csak az egyik
    // oldalán van szomszéd sor, az kimarad.
    if (!exact && !image) {
      const taken = new Set(points.map((point) => point[3] * 1000 + point[4]));
      const has = (row, col) => taken.has(row * 1000 + col);
      const kept = points.filter(([, , , row, col]) => {
        const shift = row % 2;
        return has(row, col - 1) || has(row, col + 1)
          || ((has(row - 1, col - 1 + shift) || has(row - 1, col + shift)) && (has(row + 1, col - 1 + shift) || has(row + 1, col + shift)));
      });
      if (kept.length > points.length * 0.8) points = kept;
    }
    // A térképen a pár fölösleges helyet véletlenszerűen hagyjuk el; máshol a maradék pont a meglévő helyekre kerül.
    while (points.length > count) points.splice((Math.random() * points.length) | 0, 1);
    for (let i = 0, base = points.length; points.length < count; i += 1) points.push([...points[i % base]]);
    points.sort((a, b) => a[0] - b[0]);

    const out = { x: new Float32Array(count), y: new Float32Array(count), size: new Float32Array(count), tone: new Uint8Array(count), step: step / w };
    points.forEach(([x, y, at], i) => {
      out.x[i] = x / w;
      out.y[i] = y / h;
      if (image) {
        const light = (data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11) / 255;
        out.size[i] = 0.42 + Math.sqrt(light) * 1.05;
        out.tone[i] = LIT;
      } else {
        const bits = (data[at] > 127 ? 4 : 0) | (data[at + 1] > 127 ? 2 : 0) | (data[at + 2] > 127 ? 1 : 0);
        out.tone[i] = TONE_BY_BITS[bits] ?? LIT;
        out.size[i] = 1;
      }
    });
    return out;
  }

  const imageCache = new Map();
  function loadImage(src) {
    if (!imageCache.has(src)) {
      imageCache.set(src, new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = src;
      }));
    }
    return imageCache.get(src);
  }

  // --- Rajzolás --------------------------------------------------------------------------------------------------

  const VERTEX = `
    attribute vec4 a_dot;
    attribute vec2 a_look;
    uniform vec2 u_view, u_origin, u_shift;
    uniform float u_dpr, u_edges[8], u_kinds[8], u_gain[6];
    uniform vec4 u_palette[24];
    varying vec4 v_color;
    varying float v_size;
    void main() {
      vec2 p = a_dot.xy - u_origin + u_shift * a_look.y;
      gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
      v_size = a_dot.z * u_dpr + 1.0;
      gl_PointSize = v_size;
      float kind = u_kinds[7];
      for (int i = 7; i >= 0; i--) { if (a_dot.y < u_edges[i]) kind = u_kinds[i]; }
      int tone = int(a_look.x + 0.5);
      v_color = u_palette[int(kind * 6.0 + a_look.x + 0.5)];
      v_color.a *= a_dot.w * u_gain[tone];
    }`;
  const FRAGMENT = `
    precision mediump float;
    varying vec4 v_color;
    varying float v_size;
    void main() {
      float d = length(gl_PointCoord - 0.5) * v_size;
      float a = clamp(v_size * 0.5 - d, 0.0, 1.0) * v_color.a;
      gl_FragColor = vec4(v_color.rgb * a, a);
    }`;

  function createRenderer(canvas) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    // A rajzoló kész, ha a shaderek lefordultak. A KHR_parallel_shader_compile-lal a fordítás a háttérben fut (Windowson,
    // ANGLE/D3D alatt ez akár 50–100 ms), és az oldal közben nem áll meg; nélküle a ready azonnal eldől.
    let draw = null;
    const finish = () => {
      if (gl.isContextLost() || !gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      draw = setup();
      return true;
    };
    const render = (scene, data, changed) => {
      if (draw) draw(scene, data, changed);
    };
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    render.ready = new Promise((resolve) => {
      if (!parallel) {
        resolve(finish());
        return;
      }
      const poll = () => {
        if (gl.isContextLost()) resolve(false);
        else if (gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) resolve(finish());
        else setTimeout(poll, 16);
      };
      poll();
    });
    return render;

    function setup() {
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      const look = gl.getAttribLocation(program, 'a_look');
      const dot = gl.getAttribLocation(program, 'a_dot');
      gl.enableVertexAttribArray(dot);
      gl.enableVertexAttribArray(look);
      gl.vertexAttribPointer(dot, 4, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(look, 2, gl.FLOAT, false, 24, 16);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      const at = (name) => gl.getUniformLocation(program, name);
      const u = { view: at('u_view'), origin: at('u_origin'), shift: at('u_shift'), dpr: at('u_dpr'), edges: at('u_edges'), kinds: at('u_kinds'), gain: at('u_gain') };
      gl.uniform4fv(at('u_palette'), PALETTE_FLAT);
      return (scene, data, changed) => {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (changed) gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gl.uniform2f(u.view, scene.width, scene.height);
        gl.uniform2f(u.origin, scene.x, scene.y);
        gl.uniform2f(u.shift, scene.shiftX, scene.shiftY);
        gl.uniform1f(u.dpr, scene.dpr);
        gl.uniform1fv(u.edges, scene.edges);
        gl.uniform1fv(u.kinds, scene.kinds);
        gl.uniform1fv(u.gain, scene.gain);
        gl.drawArrays(gl.POINTS, 0, data.length / 6);
      };
    }
  }

  // WebGL nélkül: ugyanaz a kép sima vászonra (állókép, mozgás nélkül).
  function createFlatRenderer(canvas) {
    const c = canvas.getContext('2d');
    if (!c) return null;
    return (scene, data) => {
      c.setTransform(scene.dpr, 0, 0, scene.dpr, 0, 0);
      c.clearRect(0, 0, scene.width, scene.height);
      for (let i = 0; i < data.length; i += 6) {
        const y = data[i + 1];
        const band = scene.edges.findIndex((edge) => y < edge);
        const [r, g, b, a] = PALETTE[KINDS[scene.kinds[band < 0 ? 7 : band]]][data[i + 4]];
        c.fillStyle = `rgba(${r},${g},${b},${a * scene.gain[data[i + 4]]})`;
        c.beginPath();
        c.arc(data[i] - scene.x, y - scene.y, data[i + 2] / 2, 0, Math.PI * 2);
        c.fill();
      }
    };
  }

  // --- Rajzolófelületek -----------------------------------------------------------------------------------------
  // A mező ezeken át rajzol: size(szélesség, magasság eszközpixelben), place(y): a vándorló vászon új helye a mezőben,
  // draw(scene, data, changed). A ready ígéret dönti el, sikerült-e elindulni.
  //
  // Elsőként külön szálon (dots-worker.js): a WebGL első képkockája a fő szálon 50–200 ms-ra megállította az oldalt minden
  // oldalváltáskor; a szálon ez nem érinti az oldalt. Ahol ez nem megy (régebbi böngésző), ugyanaz a rajzoló a fő szálon,
  // végső esetben sima vászon (állókép).

  const offset = (y) => `translate3d(0, ${y}px, 0)`;

  function workerSurface(layer, canvas) {
    const url = document.querySelector('link[data-dots-worker]')?.href;
    if (!url || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || !canvas.transferControlToOffscreen) return null;
    // A második vászon a vándorló vászon (főoldal) cseréjéhez kell: az új helyén előbb ez rajzolódik meg, utána látszik.
    const back = document.createElement('canvas');
    back.style.visibility = 'hidden';
    layer.append(back);
    const canvases = [canvas, back];
    let worker;
    let offscreen;
    try {
      worker = new Worker(url);
      offscreen = canvases.map((item) => item.transferControlToOffscreen());
    } catch {
      worker?.terminate();
      back.remove();
      return null;
    }
    const spare = [];
    let front = 0;
    let y = 0;
    let shown = false;
    let pending = null;
    let serial = 0;
    let settle;
    const ready = new Promise((resolve) => { settle = resolve; });
    worker.onmessage = ({ data: message }) => {
      if (message.type === 'ready') settle(message.ok);
      else if (message.type === 'buffer') spare.push(message.data);
      else if (message.type === 'drawn' && pending?.id === message.id) {
        // A rejtett vászon már az új helyén, kész képpel áll: most cserélünk.
        canvases[pending.target].style.visibility = '';
        canvases[front].style.visibility = 'hidden';
        front = pending.target;
        y = pending.y;
        pending = null;
      }
    };
    worker.onerror = () => settle(false);
    worker.postMessage({ type: 'init', canvases: offscreen, vertex: VERTEX, fragment: FRAGMENT, palette: PALETTE_FLAT }, offscreen);
    setTimeout(() => settle(false), 5000);
    const sceneAt = (scene, at) => ({ ...scene, y: at });
    return {
      ready,
      worker,
      canvases,
      size(width, height) {
        worker.postMessage({ type: 'size', width, height });
      },
      place(next) {
        if (!shown) {
          y = next;
          canvas.style.transform = offset(next);
          return;
        }
        if (next === (pending ? pending.y : y)) return;
        const target = 1 - front;
        canvases[target].style.transform = offset(next);
        serial += 1;
        pending = { target, y: next, id: serial, sent: false };
      },
      draw(scene, data, changed) {
        let copy = null;
        if (changed) {
          copy = spare.pop();
          if (!copy || copy.length !== data.length) copy = new Float32Array(data.length);
          copy.set(data);
        }
        worker.postMessage({ type: 'draw', target: front, scene: sceneAt(scene, y), data: copy }, copy ? [copy.buffer] : []);
        shown = true;
        if (pending && !pending.sent) {
          pending.sent = true;
          worker.postMessage({ type: 'draw', target: pending.target, scene: sceneAt(scene, pending.y), reveal: true, id: pending.id });
        }
      },
    };
  }

  // A fő szálon rajzoló felület (WebGL vagy sima vászon).
  function directSurface(canvas, render) {
    let y = 0;
    return {
      ready: render.ready,
      size(width, height) {
        canvas.width = width;
        canvas.height = height;
      },
      place(next) {
        y = next;
        canvas.style.transform = offset(next);
      },
      draw(scene, data, changed) {
        scene.y = y;
        render(scene, data, changed);
      },
    };
  }

  // --- A mező ----------------------------------------------------------------------------------------------------

  class Field {
    constructor(host) {
      this.host = host;
      this.slots = [...host.querySelectorAll('[data-dots]')];
      this.live = host.dataset.field === 'members';
      this.layer = document.createElement('div');
      this.layer.className = 'field';
      this.layer.setAttribute('aria-hidden', 'true');
      this.canvas = document.createElement('canvas');
      this.layer.append(this.canvas);
      host.prepend(this.layer);
      this.surface = workerSurface(this.layer, this.canvas) ?? this.direct();
      this.frozen = still;
      if (!this.surface) this.flat();
      if (!this.surface) return;
      this.scene = {
        width: 1, height: 1, x: 0, y: 0, dpr: 1, shiftX: 0, shiftY: 0,
        edges: new Float32Array(8).fill(1e9), kinds: new Float32Array(8), gain: new Float32Array(6).fill(1),
      };
      this.gainTo = new Float32Array(6).fill(1);
      this.waves = [];
      // Az első hullámig hátralévő idő (mp); 0: a térkép már felkapcsolt.
      this.asleep = 0;
      this.pointer = { x: 0, y: 0, on: false, shiftX: 0, shiftY: 0 };
      this.active = -1;
      this.cache = new Map();
      this.visible = false;
      this.raf = 0;
      this.last = 0;
      // Csak akkor kell pontonként számolni, ha valami tényleg mozog; görgetéskor elég újrarajzolni (a vászon eltolva).
      this.animating = false;
      this.scrollY = window.scrollY;
      this.frame = this.frame.bind(this);
    }

    // Egy vászon csak egyféle rajzolót adhat (és a külön szálnak átadott vászon már a fő szálon sem használható): minden
    // tartalék rajzoló új vásznat kap.
    newCanvas() {
      const canvas = document.createElement('canvas');
      this.layer.replaceChildren(canvas);
      this.canvas = canvas;
      return canvas;
    }

    // A fő szálon rajzoló WebGL (ha a külön szál nem indul).
    direct() {
      const render = createRenderer(this.canvas);
      return render ? directSurface(this.canvas, render) : null;
    }

    // WebGL nélkül (vagy ha a shader nem fordult le) állókép sima vászonra.
    flat() {
      const render = createFlatRenderer(this.newCanvas());
      this.surface = render ? directSurface(this.canvas, render) : null;
      this.frozen = true;
    }

    // Ha a választott rajzoló nem indult el: előbb a fő szálon próbál WebGL-t, végül állókép.
    async fallback() {
      this.surface.worker?.terminate();
      if (this.surface.worker) {
        this.newCanvas();
        this.surface = this.direct();
        if (this.surface && (await this.surface.ready ?? true)) return;
      }
      this.flat();
    }

    // Az élő létszámok (a főoldalon): hány pont legyen, és ebből mennyi világos (online), mennyi piros (hangban).
    // Ha semmi sem változott (a 30 másodperces frissítések többsége), nem nyúl a pontokhoz.
    setCrowd({ members, online, voice }) {
      const crowd = { online: clamp(online ?? 0, 0, members), voice: clamp(voice ?? 0, 0, members) };
      const count = clamp(Math.round(members), 200, 20000);
      const same = count === this.count && crowd.online === this.crowd?.online && crowd.voice === this.crowd?.voice;
      const was = this.crowd;
      this.crowd = crowd;
      if (same) return;
      const joined = count === this.count && was && crowd.voice > was.voice ? [was.voice, crowd.voice] : null;
      if (count !== this.count) this.allocate(count);
      if (this.active >= 0) this.assign(this.active, { move: false });
      // Valaki most lépett be egy hangszobába: a pontjából kis hullám indul (egyszerre legfeljebb három).
      if (joined && this.slots[this.active]?.dataset.dots === 'hungary') {
        for (let n = joined[0]; n < Math.min(joined[1], joined[0] + 3); n += 1) {
          const i = this.dots.order[n];
          this.ping(this.dots.tx[i], this.dots.ty[i], 150);
        }
      }
    }

    // Hullám a térképen a zászló három színével, mint egy jelzés a játékban. far: meddig ér (alapból az egész országon át).
    ping(x, y, far = 0) {
      if (this.frozen || !this.dots) return;
      const place = this.places[this.active];
      this.waves.push({ x, y, r: 0, far: far || Math.hypot(place.w, place.h), speed: Math.max(far ? 260 : 420, far ? 0 : place.w * 0.62) });
      if (this.waves.length > 5) this.waves.splice(this.asleep ? 1 : 0, 1);
      this.wake(true);
    }

    // A hullámok egy lépése: a gyűrűben álló pontok nagyobbak és színesek, és kicsit kifelé lendülnek. Az első hullám
    // (Budapestről, az oldal megnyitásakor) kapcsolja fel az online tagok pontjait: előtte az egész ország halvány.
    ripple(dt) {
      const { dots, count, waves } = this;
      if (this.asleep && !waves.length) {
        this.asleep -= dt;
        if (this.asleep <= 0) {
          const place = this.places[this.active];
          this.asleep = 1e9;
          this.ping(place.x + place.w * 0.431, place.y + place.h * 0.382);
        }
      }
      const width = clamp(this.places[this.active].w * 0.032, 12, 30);
      for (const wave of waves) wave.r += wave.speed * dt;
      const first = this.asleep ? waves[0] : null;
      for (let i = 0; i < count; i += 1) {
        if (this.asleep && (!first || Math.hypot(dots.tx[i] - first.x, dots.ty[i] - first.y) > first.r)) dots.tone[i] = DIM;
        for (const wave of waves) {
          const dx = dots.tx[i] - wave.x;
          const dy = dots.ty[i] - wave.y;
          const d = Math.hypot(dx, dy) || 1;
          const back = (wave.r - d) / width;
          if (back < 0 || back >= 3 || d > wave.far) continue;
          const fade = 1 - 0.6 * (d / wave.far);
          dots.tone[i] = back < 1 ? RED : back < 2 ? WHITE : GREEN;
          dots.size[i] += (dots.toSize[i] * (1 + 0.75 * fade) - dots.size[i]) * Math.min(1, dt * 22);
          if (back < 1) {
            dots.vx[i] += (dx / d) * 620 * fade * dt;
            dots.vy[i] += (dy / d) * 620 * fade * dt;
          }
        }
      }
      if (first && first.r > first.far) this.asleep = 0;
      this.waves = waves.filter((wave) => wave.r < wave.far + width * 3);
      return Boolean(this.asleep || waves.length);
    }

    // --- Az AK-47 tüzel (a főoldal aréna része): lenyomva tartva másodpercenként tíz lövés, 30-as tár, utána újratölt. Minden
    // lövésnél a csőnél álló pontok kirepülnek, a fegyver hátrarúg és felkap; a pontok maguktól rendeződnek vissza.
    trigger() {
      const slot = this.slots[this.active];
      if (this.frozen || this.firing || this.reloading) return;
      const counter = document.querySelector('[data-ammo]');
      this.ammo ??= 30;
      const show = () => { if (counter) counter.textContent = String(this.ammo); };
      const round = () => {
        if (this.slots[this.active] !== slot || !this.visible || document.hidden) {
          this.release();
          return;
        }
        this.recoil();
        this.ammo -= 1;
        show();
        if (this.ammo > 0) return;
        this.release();
        this.reloading = setTimeout(() => {
          this.reloading = 0;
          this.ammo = 30;
          show();
        }, 1400);
      };
      this.firing = setInterval(round, 100);
      round();
    }

    release() {
      clearInterval(this.firing);
      this.firing = 0;
    }

    recoil() {
      const { dots, count } = this;
      const place = this.places[this.active];
      let left = Infinity;
      let right = -Infinity;
      for (let i = 0; i < count; i += 1) {
        left = Math.min(left, dots.tx[i]);
        right = Math.max(right, dots.tx[i]);
      }
      const { side } = RIFLE;
      const muzzle = side < 0 ? left : right;
      const span = right - left;
      let shell = 0;
      for (let i = 0; i < count; i += 1) {
        if (dots.loose[i] > 0) continue;
        const along = Math.abs(dots.tx[i] - muzzle) / span;
        if (along < 0.07 && shell < 16 && Math.random() < 0.35) {
          shell += 1;
          dots.vx[i] = side * place.w * (1.5 + Math.random() * 1.6);
          dots.vy[i] = (Math.random() - 0.5) * place.w * 0.22;
          dots.loose[i] = 0.16 + Math.random() * 0.2;
          dots.tone[i] = HOT;
          continue;
        }
        dots.vx[i] -= side * place.w * 0.16;
        dots.vy[i] -= place.w * 0.17 * (1 - along) ** 1.4;
      }
      this.wake(true);
    }

    allocate(count) {
      const old = this.dots;
      const dots = {};
      for (const key of ['x', 'y', 'vx', 'vy', 'tx', 'ty', 'jx', 'jy', 'size', 'toSize', 'wait', 'loose', 'stiff', 'depth', 'alpha']) dots[key] = new Float32Array(count);
      dots.tone = new Uint8Array(count);
      dots.toTone = new Uint8Array(count);
      dots.held = new Uint8Array(count);
      this.shot = null;
      // Véletlen, de állandó sorrend: ebből kerül ki, melyik pont az online és melyik a hangban lévő tag.
      dots.order = Uint32Array.from({ length: count }, (_, i) => i);
      for (let i = count - 1; i > 0; i -= 1) {
        const j = (Math.random() * (i + 1)) | 0;
        [dots.order[i], dots.order[j]] = [dots.order[j], dots.order[i]];
      }
      for (let i = 0; i < count; i += 1) {
        const from = old ? i % this.count : -1;
        if (from >= 0) for (const key of ['x', 'y', 'size', 'alpha', 'tone']) dots[key][i] = old[key][from];
        dots.stiff[i] = 26 + Math.random() * 30;
        dots.depth[i] = Math.random();
        // Pontonként állandó kis eltérés a rácstól: így egy újraigazítás (move: false) ugyanoda teszi a pontot, nem rezzen meg.
        dots.jx[i] = Math.random() - 0.5;
        dots.jy[i] = Math.random() - 0.5;
      }
      this.count = count;
      this.dots = dots;
      this.data = new Float32Array(count * 6);
      this.cache.clear();
      this.fresh = !old;
    }

    // A mező, a sávok és az ábrák helye a mező bal felső sarkához képest. Csak átméretezéskor olvas elrendezést.
    measure() {
      const host = this.host.getBoundingClientRect();
      const layer = this.layer.getBoundingClientRect();
      const { scene } = this;
      this.top = host.top + window.scrollY;
      this.hostHeight = host.height;
      // Vándorló vászon (a főoldal): a mezőnél alacsonyabb, a tartalommal együtt görög, és csak akkor ugrik arrébb, amikor a
      // képernyő a széléhez ér. Így görgetéskor nem kell képkockánként újrarajzolni, és a pontok nem késnek a szöveg mögött.
      this.roam = layer.height < host.height - 1;
      this.anchor = null;
      const dpr = Math.min(window.devicePixelRatio || 1, this.roam ? 1.5 : 2);
      const width = Math.round(layer.width);
      const height = Math.round(layer.height);
      if (width !== scene.width || height !== scene.height || dpr !== scene.dpr) {
        Object.assign(scene, { width, height, dpr });
        this.surface.size(Math.round(width * dpr), Math.round(height * dpr));
      }
      const bands = this.host.matches('[data-band]') ? [this.host] : [...this.host.querySelectorAll('[data-band]')];
      scene.edges.fill(1e9);
      const kinds = bands.map((band) => Math.max(0, KINDS.indexOf(band.dataset.band)));
      bands.slice(0, 8).forEach((band, i) => {
        scene.edges[i] = band.getBoundingClientRect().bottom - host.top;
        scene.kinds[i] = kinds[i];
      });
      for (let i = bands.length; i < 8; i += 1) scene.kinds[i] = kinds.at(-1) ?? 0;
      this.places = this.slots.map((slot) => {
        const rect = slot.getBoundingClientRect();
        return { x: rect.left - host.left, y: rect.top - host.top, w: rect.width, h: rect.height };
      });
    }

    shapeOf(index) {
      const slot = this.slots[index];
      const place = this.places[index];
      const key = `${index}:${this.count}:${(place.w / place.h).toFixed(2)}:${slot.dataset.filled ?? ''}:${slot.dataset.text ?? ''}:${slot.dataset.dots}:${slot.dataset.values ?? ''}`;
      if (!this.cache.has(key)) {
        for (const old of this.cache.keys()) if (old.startsWith(`${index}:`)) this.cache.delete(old);
        this.cache.set(key, sample(slot, this.count, place.w / place.h, this.images?.get(slot.dataset.dots)));
      }
      return this.cache.get(key);
    }

    // A pontok új helyet kapnak. move: az új ábrába rendeződnek (különben csak a helyük igazodik, például átméretezéskor).
    assign(index, { move = true } = {}) {
      const place = this.places?.[index];
      if (!place || place.w < 8 || place.h < 8) return;
      const shape = this.shapeOf(index);
      if (!shape) return;
      const { dots, count } = this;
      const slot = this.slots[index];
      const crowd = slot.dataset.dots === 'hungary' ? this.crowd : null;
      const base = shape.step * place.w * (Number(slot.dataset.dotSize) || 0.62);
      const jitter = shape.step * place.w * 0.05;
      // Balról jobbra kapnak helyet, így a mozgás hullámként fut végig, nem kuszán.
      if (move || !this.line) {
        this.line = Array.from({ length: count }, (_, i) => i);
        const key = Float32Array.from(this.line, (i) => dots.x[i] + (Math.random() - 0.5) * 60);
        this.line.sort((a, b) => key[a] - key[b]);
      } else if (this.line.length !== count) {
        this.line = Array.from({ length: count }, (_, i) => i);
      }
      const before = move ? null : { tx: dots.tx.slice(), ty: dots.ty.slice(), size: dots.toSize.slice(), tone: dots.toTone.slice() };
      for (let n = 0; n < count; n += 1) {
        const i = this.line[n];
        dots.tx[i] = place.x + shape.x[n] * place.w + dots.jx[i] * jitter;
        dots.ty[i] = place.y + shape.y[n] * place.h + dots.jy[i] * jitter;
        dots.toSize[i] = base * shape.size[n];
        dots.toTone[i] = shape.tone[n];
        dots.wait[i] = move ? Math.random() * 0.12 + (n / count) * 0.22 : 0;
      }
      if (crowd) {
        for (let n = 0; n < count; n += 1) {
          const i = dots.order[n];
          const voice = n < crowd.voice;
          dots.toTone[i] = voice ? HOT : n < crowd.online ? LIT : DIM;
          if (voice) dots.toSize[i] = Math.max(base * 2.3, 6);
          else if (n >= crowd.online) dots.toSize[i] = base * 0.86;
        }
      }
      if (before) {
        // Igazításnál csak a ténylegesen változó pontok mozdulnak (kis késéssel, hogy ne egyszerre); ha egy sem, nincs animáció.
        let changed = 0;
        for (let i = 0; i < count; i += 1) {
          if (dots.tx[i] !== before.tx[i] || dots.ty[i] !== before.ty[i] || dots.toSize[i] !== before.size[i] || dots.toTone[i] !== before.tone[i]) {
            dots.wait[i] = Math.random() * 0.4;
            changed += 1;
          }
        }
        if (!changed && !this.frozen) return;
      }
      if (this.frozen) this.snap();
      this.wake(true);
    }

    snap() {
      const { dots } = this;
      dots.x.set(dots.tx);
      dots.y.set(dots.ty);
      dots.size.set(dots.toSize);
      dots.tone.set(dots.toTone);
      dots.alpha.fill(1);
      this.dirty = true;
    }

    // Az első összeállás: télen hóesésként fentről, máskor a kép közepéből szétrobbanva.
    enter() {
      const { dots, count } = this;
      const place = this.places[this.active];
      const snow = root.dataset.season === 'xmas' && this.live;
      for (let i = 0; i < count; i += 1) {
        if (snow) {
          dots.x[i] = dots.tx[i] + (Math.random() - 0.5) * 160;
          dots.y[i] = dots.ty[i] - place.h * (0.5 + Math.random() * 1.1);
          dots.stiff[i] = 5 + Math.random() * 9;
          dots.wait[i] = Math.random() * 0.5;
        } else {
          const angle = Math.random() * Math.PI * 2;
          const far = Math.random() * 26;
          dots.x[i] = place.x + place.w / 2 + Math.cos(angle) * far;
          dots.y[i] = place.y + place.h / 2 + Math.sin(angle) * far;
          dots.wait[i] = Math.random() * 0.18;
        }
        dots.size[i] = dots.toSize[i];
        dots.tone[i] = dots.toTone[i];
        dots.alpha[i] = 0;
      }
      this.settle = snow;
      if (this.live && this.slots[this.active].dataset.dots === 'hungary') this.asleep = snow ? 1.7 : 1;
    }

    // Lövés: a pontok szétugranak a becsapódás körül.
    blast(x, y) {
      if (this.frozen) return;
      const { dots, count } = this;
      for (let i = 0; i < count; i += 1) {
        const dx = dots.x[i] - x;
        const dy = dots.y[i] - y;
        const d = Math.hypot(dx, dy) || 1;
        if (d > 420) continue;
        const push = 1500 * Math.exp(-d / 95) * (0.7 + dots.depth[i] * 0.6);
        dots.vx[i] += (dx / d) * push;
        dots.vy[i] += (dy / d) * push;
      }
      this.wake(true);
    }

    // --- Párbaj (az 1v1 ábrája): az egyik fél lő, a lövedék lassítva átüti a V-t, és eltalálja a másikat; a szétrepült
    // pontok aztán maguktól visszarendeződnek. Felváltva lőnek. A két lövés között nem mozog semmi, a rajzolás is áll.
    duelAt() {
      const place = this.places[this.active];
      const unit = Math.min(place.w / DUEL.w, place.h / DUEL.h);
      return { unit, x: place.x + (place.w - DUEL.w * unit) / 2, y: place.y + (place.h - DUEL.h * unit) / 2 };
    }

    plan(delay) {
      clearTimeout(this.timer);
      if (this.frozen || !this.slots.some((slot) => slot.dataset.dots === 'duel')) return;
      this.timer = setTimeout(() => {
        if (this.visible && !document.hidden && !this.shot && this.slots[this.active]?.dataset.dots === 'duel') this.shoot();
        else this.plan(DUEL.first);
      }, delay * 1000);
    }

    shoot() {
      const { dots, count } = this;
      const at = this.duelAt();
      this.side = -(this.side ?? -1);
      const side = this.side;
      // A lövedék a lövő saját pontjaiból áll össze: hegyes orrú alak, a rács sűrűségével.
      const gap = Math.max(this.shapeOf(this.active).step * this.places[this.active].w / at.unit, 2.6);
      const form = [];
      const rows = Math.max(1, Math.floor(10 / (gap * 0.87)));
      for (let row = -rows; row <= rows; row += 1) {
        const y = row * gap * 0.87;
        // Ívelt orr, elöl középen a csúccsal.
        const nose = 30 - 26 * (Math.abs(y) / 10) ** 1.7;
        for (let x = nose; x > -24; x -= gap) form.push([x, y]);
      }
      const own = [];
      for (let i = 0; i < count; i += 1) {
        const x = (dots.tx[i] - at.x) / at.unit;
        if (side > 0 ? x < 90 : x > DUEL.w - 90) own.push([Math.abs(x - DUEL.middle) + dots.depth[i] * 60, i]);
      }
      own.sort((a, b) => a[0] - b[0]);
      const bullet = form.slice(0, Math.min(form.length, own.length >> 1)).map(([x, y], n) => {
        const i = own[n][1];
        dots.held[i] = 1;
        dots.tone[i] = HOT;
        dots.size[i] = dots.toSize[i] * 1.2;
        return { i, x, y, fromX: dots.x[i], fromY: dots.y[i] };
      });
      this.shot = { bullet, side, time: 0, x: DUEL.muzzle, broken: false };
      this.wake(true);
    }

    // Az adott oldalon álló pontok szétrepülnek (loose: ennyi ideig nem húzza vissza őket a helyük).
    shatter(at, x, y, side, inside, power) {
      const { dots, count } = this;
      for (let i = 0; i < count; i += 1) {
        if (dots.held[i] || !inside((dots.tx[i] - at.x) / at.unit, dots.toTone[i])) continue;
        const dx = (dots.x[i] - at.x) / at.unit - x;
        const dy = (dots.y[i] - at.y) / at.unit - y;
        const d = Math.hypot(dx, dy) || 1;
        const push = power * (0.45 + Math.random() * 0.75) * at.unit;
        dots.vx[i] = (dx / d) * push + side * push * 0.5;
        dots.vy[i] = (dy / d) * push;
        dots.loose[i] = 0.42 + Math.random() * 0.5;
      }
    }

    // A lövés egy képkockája. Visszaadja, milyen gyorsan telik az idő (a V-nél lassított felvétel).
    fire(dt) {
      const { shot, dots, count } = this;
      const { side } = shot;
      const at = this.duelAt();
      const gather = 0.42;
      shot.time += dt;
      let pace = 1;
      if (shot.time > gather) {
        const slow = clamp((shot.x - 172) / 14, 0, 1) * clamp((262 - shot.x) / 26, 0, 1);
        pace = 1 - 0.86 * slow * slow * (3 - 2 * slow);
        shot.x += DUEL.speed * dt * pace;
      }
      const place = (x) => (side > 0 ? x : DUEL.w - x);
      const centre = place(shot.x);
      const p = Math.min(1, shot.time / gather);
      const ease = p * p * (3 - 2 * p);
      for (const { i, x, y, fromX, fromY } of shot.bullet) {
        const toX = at.x + (centre + x * side) * at.unit;
        const toY = at.y + (DUEL.y + y) * at.unit;
        dots.x[i] = fromX + (toX - fromX) * ease;
        dots.y[i] = fromY + (toY - fromY) * ease;
        dots.vx[i] = 0;
        dots.vy[i] = 0;
      }
      if (p < 1) return pace;
      // A lövedék maga előtt és mellett félretolja a pontokat (az 1-esek is megnyílnak).
      const reach = 25 * at.unit;
      const bx = at.x + centre * at.unit;
      const by = at.y + DUEL.y * at.unit;
      for (let i = 0; i < count; i += 1) {
        if (dots.held[i]) continue;
        const dx = (dots.x[i] - bx) * 0.7;
        const dy = dots.y[i] - by;
        const d = Math.hypot(dx, dy) || 1;
        if (d > reach) continue;
        dots.vy[i] += (dy / d) * 5200 * at.unit * (1 - d / reach) * dt * pace;
        dots.vx[i] += side * 1500 * at.unit * (1 - d / reach) * dt * pace;
      }
      if (!shot.broken && shot.x > DUEL.middle - 26) {
        shot.broken = true;
        this.shatter(at, centre, DUEL.y, side, (x, tone) => tone === LIT && x > 110 && x < DUEL.w - 110, 330);
      }
      if (shot.x >= DUEL.target - 18) {
        this.shatter(at, centre, DUEL.y, side, (x) => (side > 0 ? x > DUEL.w - 96 : x < 96), 150);
        for (const { i } of shot.bullet) {
          dots.held[i] = 0;
          dots.vx[i] = side * (60 + Math.random() * 160) * at.unit;
          dots.vy[i] = (Math.random() - 0.5) * 260 * at.unit;
          dots.loose[i] = 0.3 + Math.random() * 0.4;
        }
        this.shot = null;
        this.plan(DUEL.every);
      }
      return pace;
    }

    step(dt) {
      const { dots, count, pointer } = this;
      const reach = 88;
      let moving = false;
      for (let i = 0; i < count; i += 1) {
        if (dots.alpha[i] < 1) {
          dots.alpha[i] = Math.min(1, dots.alpha[i] + dt * 3.2);
          moving = true;
        }
        if (dots.held[i]) {
          moving = true;
          continue;
        }
        if (dots.loose[i] > 0) {
          dots.loose[i] -= dt;
          const drag = Math.exp(-3.4 * dt);
          dots.vx[i] *= drag;
          dots.vy[i] *= drag;
          dots.x[i] += dots.vx[i] * dt;
          dots.y[i] += dots.vy[i] * dt;
          moving = true;
          continue;
        }
        if (dots.wait[i] > 0) {
          dots.wait[i] -= dt;
          moving = true;
          continue;
        }
        if (dots.tone[i] !== dots.toTone[i]) dots.tone[i] = dots.toTone[i];
        const k = dots.stiff[i];
        const damp = 1.72 * Math.sqrt(k);
        let ax = (dots.tx[i] - dots.x[i]) * k - dots.vx[i] * damp;
        let ay = (dots.ty[i] - dots.y[i]) * k - dots.vy[i] * damp;
        if (pointer.on) {
          const dx = dots.x[i] - pointer.x;
          const dy = dots.y[i] - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < reach * reach) {
            const d = Math.sqrt(d2) || 1;
            const force = (1 - d / reach) ** 2 * 3400;
            ax += (dx / d) * force;
            ay += (dy / d) * force;
          }
        }
        dots.vx[i] += ax * dt;
        dots.vy[i] += ay * dt;
        dots.x[i] += dots.vx[i] * dt;
        dots.y[i] += dots.vy[i] * dt;
        dots.size[i] += (dots.toSize[i] - dots.size[i]) * Math.min(1, dt * 7);
        if (Math.abs(dots.vx[i]) + Math.abs(dots.vy[i]) > 1.2 || Math.abs(ax) + Math.abs(ay) > 14) moving = true;
      }
      return moving;
    }

    pack() {
      const { dots, count, data } = this;
      for (let i = 0, o = 0; i < count; i += 1, o += 6) {
        data[o] = dots.x[i];
        data[o + 1] = dots.y[i];
        data[o + 2] = dots.size[i];
        data[o + 3] = dots.alpha[i];
        data[o + 4] = dots.tone[i];
        data[o + 5] = dots.depth[i];
      }
    }

    // Melyik ábra van a képernyő közepéhez legközelebb.
    nearest() {
      const middle = this.scrollY + window.innerHeight * 0.5 - this.top;
      let best = 0;
      let distance = Infinity;
      this.places.forEach((place, i) => {
        const d = Math.abs(place.y + place.h / 2 - middle);
        if (d < distance) [best, distance] = [i, d];
      });
      return best;
    }

    // A vándorló vászon új helye, ha a képernyő a széléhez közel ért (különben null: marad, ahol van).
    nextAnchor() {
      if (!this.roam) return null;
      const height = this.scene.height;
      const view = window.innerHeight;
      const top = this.scrollY - this.top;
      const pad = Math.max(0, (height - view) / 2);
      const max = Math.max(0, this.hostHeight - height);
      const at = this.anchor;
      if (at !== null) {
        // A görgetés irányában mindig maradjon tartalék: a csere (dots-worker.js) pár képkockát vesz igénybe.
        const above = top - at;
        const below = at + height - (top + view);
        const ahead = this.up ? above : below;
        const behind = this.up ? below : above;
        const end = this.up ? at <= 0 : at >= max;
        if ((ahead >= pad * 0.8 || end) && behind >= 0) return null;
      }
      // A tartalék nagyobbik része a görgetés irányába kerül.
      const next = clamp(Math.round(top - pad * 2 * (this.up ? 0.75 : 0.25)), 0, max);
      return next === at ? null : next;
    }

    place() {
      const { scene } = this;
      scene.x = 0;
      const next = this.nextAnchor();
      if (next !== null) {
        this.anchor = next;
        this.surface.place(next);
      }
    }

    frame(now) {
      this.raf = 0;
      if (!this.visible || !this.dots || document.hidden) return;
      const dt = Math.min(0.032, Math.max(0.001, (now - this.last) / 1000 || 0.016));
      this.last = now;
      if (this.slots.length > 1) {
        const next = this.nearest();
        if (next !== this.active) {
          this.active = next;
          if (this.settle) for (let i = 0; i < this.count; i += 1) this.dots.stiff[i] = 26 + Math.random() * 30;
          this.settle = false;
          this.waves = [];
          this.asleep = 0;
          this.release();
          this.assign(next);
        }
      }
      let moving = false;
      if (!this.frozen && this.animating) {
        moving = this.step(dt * (this.shot ? this.fire(dt) : 1));
        if ((this.asleep || this.waves.length) && this.ripple(dt)) moving = true;
        const { scene, pointer, gainTo } = this;
        const ease = Math.min(1, dt * 6);
        for (const [key, to] of [['shiftX', pointer.shiftX], ['shiftY', pointer.shiftY]]) {
          scene[key] += (to - scene[key]) * ease;
          if (Math.abs(to - scene[key]) > 0.05) moving = true;
        }
        for (let i = 0; i < 6; i += 1) {
          scene.gain[i] += (gainTo[i] - scene.gain[i]) * Math.min(1, dt * 9);
          if (Math.abs(gainTo[i] - scene.gain[i]) > 0.01) moving = true;
        }
        this.dirty = true;
      }
      if (this.dirty) this.pack();
      this.place();
      this.surface.draw(this.scene, this.data, this.dirty);
      this.dirty = false;
      if (moving) this.wake(true);
      else {
        this.animating = false;
        this.last = 0;
      }
    }

    // animate: pontonként is számolni kell (új ábra, lövés, egér). Nélküle (görgetés) csak újrarajzol, ha a vászon arrébb kerül.
    wake(animate = false) {
      if (animate) this.animating = true;
      if (this.raf || !this.visible) return;
      if (!this.last) this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }

    // Egy árnyalat kiemelése (a jelmagyarázatból): a többi elhalványul.
    focus(tone) {
      for (let i = 0; i < 6; i += 1) this.gainTo[i] = tone === null || i === tone ? 1 : 0.16;
      if (this.frozen) this.scene.gain.set(this.gainTo);
      this.wake(true);
    }

    // A pontok csak akkor készülnek el, ha a betűk és a képek is megvannak.
    async prepare() {
      const names = [...new Set(this.slots.map((slot) => slot.dataset.dots))].filter((name) => IMAGES[name]);
      const loaded = await Promise.all(names.map(async (name) => [name, await loadImage(IMAGES[name])]));
      this.images = new Map(loaded.filter(([, image]) => image));
      if (this.slots.some((slot) => slot.dataset.dots === 'text')) {
        await Promise.race([document.fonts.load('800 200px "Archivo Wide"'), new Promise((resolve) => { setTimeout(resolve, 1500); })]);
      }
    }

    start() {
      // Az élő adat oldalváltás közben, még a figyelés (lent) előtt átírhatta a pontok számát.
      const wanted = clamp(Number(this.host.dataset.count) || this.count, 100, 8000);
      if (!this.live && wanted !== this.count) this.allocate(wanted);
      this.scrollY = window.scrollY;
      this.measure();
      this.active = this.nearest();
      const intro = this.fresh && !this.frozen;
      this.assign(this.active);
      if (intro) this.enter();
      this.fresh = false;
      this.plan(DUEL.first);

      new IntersectionObserver((entries) => {
        this.visible = entries.at(-1).isIntersecting;
        if (this.visible) this.wake();
      }, { rootMargin: '80px 0px' }).observe(this.host);
      window.addEventListener('scroll', () => {
        const y = window.scrollY;
        if (y === this.scrollY) return;
        this.up = y < this.scrollY;
        this.scrollY = y;
        // Képkocka csak akkor kell, ha új ábra jön (a főoldal fejezetei), vagy a vándorló vászonnak arrébb kell ugrania.
        if ((this.slots.length > 1 && this.nearest() !== this.active) || this.nextAnchor() !== null) this.wake();
      }, { passive: true });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });

      let pending = 0;
      const resize = () => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(() => {
          const before = JSON.stringify(this.places);
          this.scrollY = window.scrollY;
          this.measure();
          if (JSON.stringify(this.places) !== before) this.assign(this.active, { move: false });
          this.wake();
        });
      };
      const observer = new ResizeObserver(resize);
      observer.observe(this.host);
      observer.observe(this.layer);
      this.slots.forEach((slot) => {
        observer.observe(slot);
        // Az élő adat átírhatja az ábrát (például hány hely van betöltve).
        // Az élő adat 30 másodpercenként ugyanazt az értéket is visszaírja: csak valódi változásra rendeződnek át a pontok.
        new MutationObserver((records) => {
          if (this.slots[this.active] !== slot) return;
          if (records.some((record) => record.oldValue !== slot.getAttribute(record.attributeName))) this.assign(this.active);
        }).observe(slot, { attributes: true, attributeOldValue: true, attributeFilter: ['data-dots', 'data-values', 'data-filled', 'data-size', 'data-text'] });
      });
      new MutationObserver(() => {
        const count = clamp(Number(this.host.dataset.count) || this.count, 100, 8000);
        if (count === this.count) return;
        this.allocate(count);
        this.assign(this.active);
        this.plan(DUEL.first);
      }).observe(this.host, { attributes: true, attributeFilter: ['data-count'] });
      if (!this.frozen) this.listen();
    }

    listen() {
      const { host, pointer } = this;
      const at = (event) => {
        const rect = host.getBoundingClientRect();
        pointer.x = event.clientX - rect.left;
        pointer.y = event.clientY - rect.top;
        pointer.shiftX = -(event.clientX / window.innerWidth - 0.5) * 14;
        pointer.shiftY = -(event.clientY / window.innerHeight - 0.5) * 10;
      };
      if (finePointer) {
        host.addEventListener('pointermove', (event) => {
          at(event);
          pointer.on = true;
          this.wake(true);
        }, { passive: true });
        host.addEventListener('pointerleave', () => {
          Object.assign(pointer, { on: false, shiftX: 0, shiftY: 0 });
          this.wake(true);
        });
      }
      host.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !event.target.closest('[data-dots]')) return;
        const rect = host.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const kind = event.target.closest('[data-dots]').dataset.dots;
        if (this.slots[this.active]?.dataset.dots !== kind) return;
        if (kind === 'hungary') {
          if (!this.asleep) this.ping(x, y);
        } else if (kind === 'rifle') this.trigger();
        else this.blast(x, y);
      }, { passive: true });
      for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => this.release());
    }
  }

  // --- Célkereszt az egér helyén (csak az ábrák fölött) -------------------------------------------------------------
  // Mozgás közben szétnyílik, megállva összezár, lövéskor kiugrik, mint a játékban.

  function setupCrosshair() {
    if (!finePointer || still) return;
    const cross = document.createElement('div');
    cross.className = 'xhair';
    cross.setAttribute('aria-hidden', 'true');
    cross.append(...Array.from({ length: 4 }, () => document.createElement('i')));
    document.body.append(cross);
    let spread = 0;
    let x = 0;
    let y = 0;
    let raf = 0;
    const draw = () => {
      raf = 0;
      spread *= 0.86;
      cross.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      cross.style.setProperty('--gap', `${(5 + Math.min(16, spread)).toFixed(1)}px`);
      if (spread > 0.2) raf = requestAnimationFrame(draw);
    };
    const show = (event) => {
      const on = Boolean(event.target.closest?.('[data-dots]')) && event.pointerType !== 'touch';
      cross.classList.toggle('is-on', on);
      if (!on) return;
      spread = Math.min(18, spread + Math.hypot(event.clientX - x, event.clientY - y) * 0.12);
      x = event.clientX;
      y = event.clientY;
      raf ||= requestAnimationFrame(draw);
    };
    document.addEventListener('pointermove', show, { passive: true });
    document.addEventListener('pointerdown', (event) => {
      if (!cross.classList.contains('is-on') || event.button !== 0) return;
      spread = 22;
      raf ||= requestAnimationFrame(draw);
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => cross.classList.remove('is-on'));
  }

  // --- Indítás ----------------------------------------------------------------------------------------------------

  const CROWD_KEY = 'cs2hun-crowd';

  function readCrowd() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CROWD_KEY));
      return saved && saved.members > 0 ? saved : null;
    } catch {
      return null;
    }
  }

  function crowdFrom(detail) {
    const stats = detail?.data?.stats;
    if (!stats || !(stats.members > 0)) return null;
    const crowd = { members: stats.members, online: detail.stale ? 0 : stats.online ?? 0, voice: detail.stale ? 0 : stats.voiceNow ?? 0 };
    try {
      sessionStorage.setItem(CROWD_KEY, JSON.stringify(crowd));
    } catch {
      // Tiltott tárhely: a következő oldal az élő adatra vár.
    }
    return crowd;
  }

  // Ha az oldal oldalváltással (View Transitions) érkezett, megvárja a végét (legfeljebb 1 mp-ig). A pagereveal az első
  // képkocka előtt fut le, ezért egy képkockányi várakozás után már biztosan tudni, volt-e átúszás (boot.js).
  async function transitionDone() {
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
    if (!window.cs2hunTransition) return;
    await Promise.race([window.cs2hunTransition, new Promise((resolve) => { setTimeout(resolve, 1000); })]);
  }

  async function setupField(host) {
    const field = new Field(host);
    if (!field.surface || !field.slots.length) return;
    const ready = field.prepare();
    if (field.live) {
      // A nyitókép az élő létszámmal rajzol; ha az nem ér ide időben, az előző oldalon látottal, végső esetben 6000 ponttal.
      const first = new Promise((resolve) => {
        const known = crowdFrom(window.cs2hun?.stats);
        if (known) resolve(known);
        document.addEventListener('cs2hun:stats', (event) => {
          const crowd = crowdFrom(event.detail);
          if (!crowd) return;
          resolve(crowd);
          if (field.dots) field.setCrowd(crowd);
        });
        setTimeout(() => resolve(readCrowd() ?? { members: 6000, online: 0, voice: 0 }), 900);
      });
      const [crowd] = await Promise.all([first, ready]);
      field.crowd = { online: Math.min(crowd.online, crowd.members), voice: Math.min(crowd.voice, crowd.members) };
      field.allocate(clamp(crowd.members, 200, 20000));
      document.addEventListener('focusin', (event) => tone(event, field));
      host.addEventListener('pointerover', (event) => tone(event, field), { passive: true });
    } else {
      await ready;
      field.allocate(clamp(Number(host.dataset.count) || 1500, 100, 8000));
    }
    await transitionDone();
    if (!(await field.surface.ready ?? true)) {
      await field.fallback();
      if (!field.surface) return;
    }
    field.start();
    host.classList.add('has-field');
  }

  // A jelmagyarázat egy sorára állva csak a hozzá tartozó pontok maradnak fényesek.
  const TONES = { members: null, online: LIT, voice: HOT };
  function tone(event, field) {
    const key = event.target.closest?.('[data-tone-key]')?.dataset.toneKey;
    const next = key ? TONES[key] ?? null : null;
    if (next === field.focused) return;
    field.focused = next;
    field.focus(next);
  }

  function start() {
    document.querySelectorAll('[data-field]').forEach((host) => setupField(host));
    if (document.querySelector('[data-dots]')) setupCrosshair();
  }

  start();
})();
