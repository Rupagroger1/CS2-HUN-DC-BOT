// A hero háttere: „Itt mindig megvan az ötödik.” Halvány pontok (játékosok) sodródnak a háttérben. Időnként négyen
// összeállnak egy csapatba, odaér az ötödik, és a csapat egy pillanatra a saját oldala színére vált (bal oldalt T = tűz,
// jobb oldalt CT = jég) egy „5/5” jelzéssel, aztán szétszélednek. A pontok száma az élő online-számot követi.
// Csak akkor rajzol, ha a hero látszik és a lap előtérben van; kikapcsolt mozgásnál (lábléc gomb) és a csökkentett
// mozgás rendszerbeállításnál el sem indul. Egy 2D vászon, kevés pont: telefonon is könnyű.
(() => {
  'use strict';

  const root = document.documentElement;
  if (root.dataset.motion === 'off' || root.dataset.calm === 'on') return;

  const INK = '20, 23, 42';
  const SIDE_RGB = { t: '200, 56, 10', ct: '10, 98, 201' };
  const TAU = Math.PI * 2;
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp01 = (value) => Math.max(0, Math.min(1, value));

  function start() {
    const canvas = document.querySelector('[data-squads]');
    const hero = canvas?.closest('[data-hero]');
    const ctx = canvas?.getContext?.('2d');
    if (!canvas || !hero || !ctx) return;

    const narrow = window.matchMedia('(max-width: 860px)');
    const onlineNode = document.querySelector('[data-stat="online"]');
    const dots = [];
    let width = 0;
    let height = 0;
    let squad = null;
    let clock = 0;
    let nextSquadAt = 1.6;
    let nextCountAt = 0;
    let last = 0;
    let frame = 0;
    let inView = true;

    // Annyi pont, amennyi az online-számhoz illik (keretek között), hogy a háttér élő maradjon, de ne legyen zsúfolt.
    const targetCount = () => {
      const base = narrow.matches ? 22 : 44;
      const online = Number(onlineNode?.dataset.value);
      if (!Number.isFinite(online) || online <= 0) return base;
      return Math.round(Math.min(base * 1.3, Math.max(base * 0.6, online / (narrow.matches ? 70 : 40))));
    };

    const makeDot = (fadeIn) => ({
      x: rand(0, width),
      y: rand(0, height),
      angle: rand(0, TAU),
      speed: rand(7, 15),
      r: rand(1.8, 2.8) * (narrow.matches ? 0.9 : 1),
      alpha: fadeIn ? 0 : 1,
      heat: 0,
      side: null,
      role: null, // null = sodródik, 'join' = a helyére tart, 'scatter' = szétszéled
      tx: 0,
      ty: 0,
      dying: false,
    });

    const resize = () => {
      width = hero.clientWidth;
      height = hero.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, narrow.matches ? 1.5 : 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const dot of dots) {
        dot.x = Math.min(dot.x, width);
        dot.y = Math.min(dot.y, height);
      }
    };

    // Ami előtt nem állhat össze csapat: a menüsor, a szövegek (szorosan a betűk körül), a gombok, a módválasztó,
    // a két ügynök (a ténylegesen kirajzolt kép) és a számok. Téglalapok a hero saját koordinátáiban.
    const obstacles = () => {
      const origin = hero.getBoundingClientRect();
      const rects = [];
      const add = (rect) => {
        if (rect.width && rect.height) {
          rects.push({ left: rect.left - origin.left, top: rect.top - origin.top, right: rect.right - origin.left, bottom: rect.bottom - origin.top });
        }
      };
      rects.push({ left: -Infinity, top: -Infinity, right: Infinity, bottom: (document.querySelector('.topbar')?.offsetHeight ?? 64) - origin.top });
      for (const node of hero.querySelectorAll('.hero__eyebrow, .hero__sub, .modepick__label, .modepick__note')) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) add(rect);
      }
      for (const node of hero.querySelectorAll('.hero__live, .hero__line > span, .hero__actions > *, .modepick__list, .agent__tag, .hero__stats')) {
        add(node.getBoundingClientRect());
      }
      // Az ügynök képe „contain” módban van a dobozában: csak a ténylegesen kirajzolt részt vesszük akadálynak.
      for (const img of hero.querySelectorAll('.agent__img')) {
        const box = img.getBoundingClientRect();
        if (!img.naturalWidth || !box.width) continue;
        const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        const [px, py] = getComputedStyle(img).objectPosition.split(' ').map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : 0.5));
        const left = box.left + (box.width - w) * px;
        const top = box.top + (box.height - h) * py;
        add({ left, top, right: left + w, bottom: top + h, width: w, height: h });
      }
      return rects;
    };

    // A csapat helye: véletlen pont a hero éppen látható részén, az egyik felén, ahol a csapat (a „5/5” jelzéssel
    // együtt) nem takar semmit. A bal oldali csapat T (tűz), a jobb oldali CT (jég). Ha nincs szabad hely, most kimarad.
    const pickRally = (radius) => {
      const blocked = obstacles();
      const view = hero.getBoundingClientRect();
      const top = Math.max(0, -view.top);
      const bottom = Math.min(height, window.innerHeight - view.top);
      const pad = narrow.matches ? 8 : 22;
      const side = Math.random() < 0.5 ? 't' : 'ct';
      for (let tries = 0; tries < 60; tries += 1) {
        const x = side === 't' ? rand(0.03, 0.5) * width : rand(0.5, 0.97) * width;
        const y = rand(top, bottom);
        const box = { left: x - radius - pad, right: x + radius + pad, top: y - radius - 26, bottom: y + radius + pad };
        if (box.left < 6 || box.right > width - 6 || box.top < top + 6 || box.bottom > bottom - 6) continue;
        if (blocked.some((r) => box.left < r.right && box.right > r.left && box.top < r.bottom && box.bottom > r.top)) continue;
        return { x, y, side };
      }
      return null;
    };

    const freeDots = () => dots.filter((dot) => dot.role === null && !dot.dying && dot.alpha > 0.9);
    const distance = (dot, x, y) => Math.hypot(dot.x - x, dot.y - y);

    const formSquad = () => {
      const free = freeDots();
      if (free.length < 6) return false;
      const radius = narrow.matches ? 16 : 24;
      const rally = pickRally(radius);
      if (!rally) return false;
      const slots = Array.from({ length: 5 }, (_, i) => {
        const a = -Math.PI / 2 + (i * TAU) / 5;
        return { x: rally.x + Math.cos(a) * radius, y: rally.y + Math.sin(a) * radius };
      });
      free.sort((a, b) => distance(a, rally.x, rally.y) - distance(b, rally.x, rally.y));
      const members = free.slice(0, 4);
      members.forEach((dot, i) => {
        dot.role = 'join';
        dot.tx = slots[i].x;
        dot.ty = slots[i].y;
        dot.side = rally.side;
      });
      // Az ötödik messzebbről érkezik, hogy látszódjon az útja.
      const rest = free.slice(4);
      const fifth = rest.find((dot) => distance(dot, rally.x, rally.y) > (narrow.matches ? 110 : 170)) ?? rest[0];
      squad = { ...rally, radius, slots, members, fifth, phase: 'gather', t: 0 };
      return true;
    };

    const updateSquad = (dt) => {
      if (!squad) {
        if (clock >= nextSquadAt && !formSquad()) nextSquadAt = clock + 2;
        return;
      }
      squad.t += dt;
      const all = [...squad.members, squad.fifth];
      if (squad.phase === 'gather') {
        const settled = squad.members.every((dot) => distance(dot, dot.tx, dot.ty) < 1.5);
        if (settled || squad.t > 2.8) {
          const fifth = squad.fifth;
          fifth.role = 'join';
          fifth.tx = squad.slots[4].x;
          fifth.ty = squad.slots[4].y;
          fifth.side = squad.side;
          squad.phase = 'arrive';
          squad.t = 0;
        }
      } else if (squad.phase === 'arrive') {
        if (distance(squad.fifth, squad.fifth.tx, squad.fifth.ty) < 1.5 || squad.t > 3.2) {
          squad.phase = 'lock';
          squad.t = 0;
        }
      } else if (squad.phase === 'lock') {
        const heat = clamp01(squad.t / 0.25);
        for (const dot of all) dot.heat = heat;
        if (squad.t > 2) {
          for (const dot of all) {
            dot.role = 'scatter';
            dot.angle = Math.atan2(dot.y - squad.y, dot.x - squad.x) + rand(-0.5, 0.5);
            dot.boost = 2.4;
          }
          squad.phase = 'scatter';
          squad.t = 0;
        }
      } else if (squad.phase === 'scatter') {
        const heat = 1 - clamp01(squad.t / 1.2);
        for (const dot of all) dot.heat = heat;
        if (squad.t > 1.2) {
          for (const dot of all) {
            dot.role = null;
            dot.heat = 0;
            dot.side = null;
            dot.boost = 0;
          }
          squad = null;
          nextSquadAt = clock + rand(2.2, 4.5);
        }
      }
    };

    const updateDots = (dt) => {
      for (let i = dots.length - 1; i >= 0; i -= 1) {
        const dot = dots[i];
        if (dot.dying) {
          dot.alpha -= dt * 0.6;
          if (dot.alpha <= 0) {
            dots.splice(i, 1);
            continue;
          }
        } else if (dot.alpha < 1) {
          dot.alpha = Math.min(1, dot.alpha + dt * 0.5);
        }
        if (dot.role === 'join') {
          // Lassuló odaérés, de a végén sem araszol: legalább 30 px/s, és pontosan a helyén áll meg.
          const gap = distance(dot, dot.tx, dot.ty);
          const step = Math.min(gap, Math.max(gap * (dot === squad?.fifth ? 1.6 : 2.2), 30) * dt);
          if (gap > 0) {
            dot.x += ((dot.tx - dot.x) / gap) * step;
            dot.y += ((dot.ty - dot.y) / gap) * step;
          }
          continue;
        }
        dot.angle += (Math.random() - 0.5) * 1.6 * dt;
        const boost = dot.boost ? 1 + dot.boost : 1;
        if (dot.boost) dot.boost = Math.max(0, dot.boost - dt * 2);
        dot.x += Math.cos(dot.angle) * dot.speed * boost * dt;
        dot.y += Math.sin(dot.angle) * dot.speed * boost * dt;
        if (dot.x < -12) dot.x = width + 12;
        else if (dot.x > width + 12) dot.x = -12;
        if (dot.y < -12) dot.y = height + 12;
        else if (dot.y > height + 12) dot.y = -12;
      }
    };

    // A pontok számát lassan igazítjuk az online-számhoz: az újak beúsznak, a fölöslegesek elhalványulnak.
    const updateCount = () => {
      if (clock < nextCountAt) return;
      nextCountAt = clock + 8;
      const target = targetCount();
      const alive = dots.filter((dot) => !dot.dying);
      if (alive.length < target) {
        for (let i = alive.length; i < target; i += 1) dots.push(makeDot(true));
      } else if (alive.length > target) {
        alive
          .filter((dot) => dot.role === null && dot !== squad?.fifth)
          .slice(0, alive.length - target)
          .forEach((dot) => { dot.dying = true; });
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const mobileDim = narrow.matches ? 0.8 : 1;

      if (squad && squad.phase !== 'scatter') {
        const rgb = SIDE_RGB[squad.side];
        const members = squad.members;
        const locked = squad.phase === 'lock';
        const heat = locked ? clamp01(squad.t / 0.25) : 0;
        // A csapat „vonalai”: a már ott lévő tagokat összekötjük, záráskor a teljes ötszög kigyullad.
        ctx.lineWidth = 1;
        ctx.strokeStyle = locked ? `rgba(${rgb}, ${0.4 * heat * mobileDim})` : `rgba(${INK}, 0.1)`;
        ctx.beginPath();
        const ring = locked ? [...members, squad.fifth] : members;
        ring.forEach((dot, i) => (i ? ctx.lineTo(dot.x, dot.y) : ctx.moveTo(dot.x, dot.y)));
        if (locked) ctx.closePath();
        ctx.stroke();
        if (squad.phase === 'arrive') {
          const fifth = squad.fifth;
          const near = members.reduce((best, dot) => (distance(dot, fifth.x, fifth.y) < distance(best, fifth.x, fifth.y) ? dot : best));
          ctx.setLineDash([3, 5]);
          ctx.strokeStyle = `rgba(${rgb}, ${0.32 * mobileDim})`;
          ctx.beginPath();
          ctx.moveTo(fifth.x, fifth.y);
          ctx.lineTo(near.x, near.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (locked) {
          // Táguló kör a záráskor, és egy rövid „5/5” jelzés a csapat fölött.
          const p = clamp01(squad.t / 1.1);
          ctx.strokeStyle = `rgba(${rgb}, ${0.3 * (1 - p) * mobileDim})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(squad.x, squad.y, squad.radius + 6 + p * 44, 0, TAU);
          ctx.stroke();
          const labelAlpha = Math.min(clamp01(squad.t / 0.25), clamp01((2 - squad.t) / 0.35));
          ctx.fillStyle = `rgba(${rgb}, ${0.75 * labelAlpha * mobileDim})`;
          ctx.font = '900 13px "Saira Condensed", "Arial Narrow", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('5/5', squad.x, squad.y - squad.radius - 12);
        }
      }

      for (const dot of dots) {
        const radius = dot.r * (1 + 0.45 * dot.heat);
        if (dot.heat < 1) {
          ctx.fillStyle = `rgba(${INK}, ${0.2 * dot.alpha * (1 - dot.heat)})`;
          ctx.beginPath();
          ctx.arc(dot.x, dot.y, radius, 0, TAU);
          ctx.fill();
        }
        if (dot.heat > 0 && dot.side) {
          ctx.fillStyle = `rgba(${SIDE_RGB[dot.side]}, ${0.72 * dot.heat * dot.alpha * mobileDim})`;
          ctx.beginPath();
          ctx.arc(dot.x, dot.y, radius, 0, TAU);
          ctx.fill();
        }
      }
    };

    const tick = (now) => {
      frame = 0;
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      clock += dt;
      updateCount();
      updateSquad(dt);
      updateDots(dt);
      draw();
      schedule();
    };

    const schedule = () => {
      if (!frame && inView && !document.hidden) frame = requestAnimationFrame(tick);
    };

    const resume = () => {
      last = performance.now();
      schedule();
    };

    resize();
    for (let i = 0, n = targetCount(); i < n; i += 1) dots.push(makeDot(false));
    nextCountAt = 8;
    if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(hero);
    else window.addEventListener('resize', resize);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        inView = entries.some((entry) => entry.isIntersecting);
        if (inView) resume();
      }).observe(hero);
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
    resume();
    // A hero beúszása után jelenik meg (CSS-átmenettel).
    setTimeout(() => canvas.classList.add('is-on'), 900);
    if (new URLSearchParams(location.search).has('debug')) window.__squads = { dots, get squad() { return squad; } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
