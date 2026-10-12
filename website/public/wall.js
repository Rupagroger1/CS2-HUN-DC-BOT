// A főoldal „fala” – vezérlő: bevitel, fegyver (tár, szórás, sorozat), a bevezető AK-szórás, a címbetűk találata, a célkereszt
// és a lövéshangok. A fal rajzolását a wall-render.js végzi egy külön szálon (Worker + OffscreenCanvas), így a görgetés, a
// szöveganimációk és a bevitel sosem várnak rá; ha a böngésző ezt nem tudja, ugyanaz a kód a főszálon fut (tartalék).
(() => {
  'use strict';

  const root = document.documentElement;
  let canvas = document.querySelector('[data-wall]');
  if (!canvas) return;
  const host = canvas.closest('[data-wall-host]');
  let fxCanvas = host.querySelector('[data-wall-fx]');
  const crosshair = host.querySelector('[data-crosshair]');
  const motionOff = root.dataset.motion === 'off';
  const calm = root.dataset.calm === 'on';
  const params = new URLSearchParams(location.search);
  const debug = params.has('debug');
  const sound = () => window.WallSound;

  // A fal „világkoordinátái”: 1920×1080 képpont. A képernyő ebből a 16:9-es falból vág ki egy „cover” darabot.
  const WALL_W = 1920;
  const WALL_H = 1080;
  const WALL_AR = WALL_W / WALL_H;
  const MAG_SIZE = 30;
  const FIRE_INTERVAL = 0.098; // ~ 10 lövés/mp, mint egy AK-nál

  // Az AK-47 jellegzetes szórásképe (a kezdőponthoz képest, fal-képpontban): felfelé kúszik, balra, majd jobbra kanyarodik.
  const AK_PATTERN = [
    [0, 0], [0, -6], [1, -16], [-2, -32], [3, -54], [5, -82], [2, -114], [-4, -148], [-12, -184], [-18, -220],
    [-12, -254], [4, -284], [26, -310], [50, -332], [70, -350], [74, -370], [56, -390], [24, -406], [-14, -420], [-48, -432],
    [-74, -442], [-84, -452], [-64, -462], [-26, -470], [20, -476], [58, -480], [80, -484], [72, -492], [38, -496], [4, -498],
  ];

  let W = 1;
  let H = 1;
  let dpr = 1;
  let cover = [1, 1];
  let hostLeft = 0; // a hero bal/felső széle a dokumentumban (a bevitel ebből számol, így mozgatáskor nincs elrendezés-lekérdezés)
  let hostTop = 0;
  let now = performance.now();
  let visible = true;
  let tabVisible = !document.hidden;

  const light = { px: -1, py: -1 }; // az egér helye a hero-hoz képest
  const weapon = { mag: MAG_SIZE, reloadUntil: 0, holding: false, nextShot: 0, patternIndex: 0, lastShot: -1e9, spread: 0 };
  let introDone = false;
  let sprayPlan = null;
  let startedAt = now;
  let hitAt = -1e9; // a címbetű-találat jelzésének (hitmarker) ideje
  let pausedAt = 0; // mióta nem látható a fal (a bevezető jelenet ideje addig áll)

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const debugHits = debug ? [] : null;

  function wallToCss(px, py) {
    return [((px / WALL_W - 0.5) / cover[0] + 0.5) * W, ((py / WALL_H - 0.5) / cover[1] + 0.5) * H];
  }
  // Hány CSS-képpont egy fal-képpont a képernyőn (a fal „cover” módban van a képernyőn).
  function cssPerWall() {
    return W / (WALL_W * cover[0]);
  }

  function measure() {
    const rect = host.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width));
    H = Math.max(1, Math.round(rect.height));
    const aspect = W / H;
    cover = [Math.min(1, aspect / WALL_AR), Math.min(1, WALL_AR / aspect)];
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    hostLeft = rect.left + window.scrollX;
    hostTop = rect.top + window.scrollY;
  }

  // --- A renderelő (Worker vagy főszál) -----------------------------------------------------------------
  let worker = null;
  let local = null;
  let ready = false;
  let watchdog = 0;
  let stats = null;
  let laps = [];

  function send(message, transfer) {
    if (worker) worker.postMessage(message, transfer || []);
    else if (local) local.handle(message);
  }

  function onRenderer(m) {
    switch (m.t) {
      case 'first':
        host.classList.add('wall-ready');
        break;
      case 'nogl':
        canvas.hidden = true;
        host.classList.add('no-gl');
        break;
      case 'glok':
        canvas.hidden = false;
        host.classList.remove('no-gl');
        if (motionOff) instantHoles();
        break;
      case 'stats':
        stats = m.state;
        break;
      case 'unavailable':
        runOnMainThread();
        break;
      case 'ready':
        ready = true;
        clearTimeout(watchdog);
        if (m.laps) laps = laps.concat(m.laps);
        startedAt = performance.now();
        if (pausedAt) pausedAt = startedAt;
        if (motionOff) {
          instantHoles();
        } else {
          emitAmmo();
          ensureLoop();
        }
        break;
      default:
        break;
    }
  }

  function config(inWorker) {
    // Gyengébb készüléken (kevés memória/mag) eleve kisebb felbontásról indulunk, utána úgyis hangolódik.
    const weak = (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2);
    return { motionOff, calm, snowing: root.dataset.season === 'xmas', debug, weak: Boolean(weak), inWorker, pin: debug && params.has('pin') };
  }

  // A vászon az OffscreenCanvas-nak átadva már nem vehető vissza: ha a Worker nem indul, friss vásznakat teszünk a helyükre.
  function freshCanvases() {
    const replace = (old) => {
      const clone = old.cloneNode(false);
      old.replaceWith(clone);
      return clone;
    };
    canvas = replace(canvas);
    fxCanvas = replace(fxCanvas);
    canvas.hidden = false;
    host.classList.remove('no-gl');
  }

  function runOnMainThread() {
    clearTimeout(watchdog);
    if (worker) {
      worker.terminate();
      worker = null;
      freshCanvases();
    }
    ready = false;
    if (typeof window.createWallRenderer !== 'function') {
      onRenderer({ t: 'nogl' });
      return;
    }
    local = window.createWallRenderer(canvas, fxCanvas, config(false), onRenderer);
    local.handle({ t: 'init', W, H, dpr });
    local.handle({ t: 'active', on: visible && tabVisible });
  }

  function startRenderer() {
    const script = document.querySelector('script[src*="wall-render.js"]');
    const canWorker = params.get('worker') !== '0' && script && typeof Worker === 'function' && typeof OffscreenCanvas === 'function'
      && typeof canvas.transferControlToOffscreen === 'function';
    if (!canWorker) {
      runOnMainThread();
      return;
    }
    try {
      worker = new Worker(script.src);
    } catch (error) {
      worker = null;
      runOnMainThread();
      return;
    }
    worker.onmessage = (event) => onRenderer(event.data);
    worker.onerror = () => { if (!ready) runOnMainThread(); };
    // Ha a Worker valamiért nem jelentkezik, a főszál veszi át (a shader-fordításnak is van ideje: legfeljebb 4 mp).
    watchdog = setTimeout(() => { if (!ready) runOnMainThread(); }, 12000);
    const gl = canvas.transferControlToOffscreen();
    const fx = fxCanvas.transferControlToOffscreen();
    worker.postMessage({ t: 'init', canvas: gl, fx, cfg: config(true), W, H, dpr }, [gl, fx]);
    worker.postMessage({ t: 'active', on: visible && tabVisible });
  }

  // --- Célkereszt: egy apró 2D vászon, eszközképpontra igazítva (éles), a helyét közvetlenül az egéresemény állítja -------
  const XH = { ctx: null, cw: 0, d: 1, key: '' };

  function sizeCrosshair() {
    if (!crosshair) return;
    const d = window.devicePixelRatio || 1;
    const cw = 2 * Math.round((88 * d) / 2); // páros képpontszám: a közepe egész képpontra esik, a vonalak élesek
    crosshair.width = cw;
    crosshair.height = cw;
    crosshair.style.width = `${cw / d}px`;
    crosshair.style.height = `${cw / d}px`;
    crosshair.style.margin = `${-cw / d / 2}px 0 0 ${-cw / d / 2}px`;
    XH.ctx = crosshair.getContext('2d');
    XH.cw = cw;
    XH.d = d;
    XH.key = '';
    drawCrosshair();
  }

  function placeCrosshair(x, y) {
    if (!crosshair) return;
    const d = XH.d;
    crosshair.style.transform = `translate3d(${Math.round(x * d) / d}px, ${Math.round(y * d) / d}px, 0)`;
  }

  function drawCrosshair() {
    const { ctx, cw, d } = XH;
    if (!ctx) return;
    const spread = Math.round(weapon.spread * 14 * d); // lövéskor szétnyílik, mint a játékban
    const hit = Math.max(0, 1 - (now - hitAt) / 170);
    const hitQ = Math.round(hit * 8);
    const key = `${spread}:${hitQ}`;
    if (key === XH.key) return;
    XH.key = key;
    ctx.clearRect(0, 0, cw, cw);

    const c = cw / 2;
    const t = 2 * Math.max(1, Math.round(0.75 * d)); // a szár vastagsága: páros eszközképpont
    const len = Math.round(10 * d);
    const gap = Math.round(5 * d) + spread;
    const o = Math.max(1, Math.round(d)); // fekete körvonal, hogy a világos falon és a fényben is látszódjon
    const arms = [
      [c - t / 2, c - gap - len, t, len],
      [c - t / 2, c + gap, t, len],
      [c - gap - len, c - t / 2, len, t],
      [c + gap, c - t / 2, len, t],
    ];
    const dot = [c - t / 2, c - t / 2, t, t];

    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    for (const [x, y, w, h] of [...arms, dot]) ctx.fillRect(x - o, y - o, w + o * 2, h + o * 2);
    ctx.fillStyle = '#5dffb0';
    for (const [x, y, w, h] of [...arms, dot]) ctx.fillRect(x, y, w, h);

    if (hitQ > 0) {
      // találatjelző (hitmarker): négy rövid átlós vonás, ami gyorsan elhalványul
      const a = Math.round(7 * d) + spread * 0.5;
      const b = a + Math.round(7 * d);
      const stroke = (width, style) => {
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        ctx.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          ctx.moveTo(c + sx * a, c + sy * a);
          ctx.lineTo(c + sx * b, c + sy * b);
        }
        ctx.stroke();
      };
      stroke(t + o * 2, `rgba(0, 0, 0, ${0.7 * hit})`);
      stroke(t, `rgba(255, 255, 255, ${hit})`);
    }
  }

  // --- Játékciklus: csak akkor fut, ha van mit csinálni (sorozat, szóródás, bevezető, töltés) --------------------
  let loopHandle = 0;
  let lastTick = 0;

  function needsLoop() {
    return weapon.holding || weapon.spread > 0 || weapon.mag <= 0 || now - hitAt < 170 || (ready && !introDone && !motionOff && visible);
  }

  function ensureLoop() {
    if (!loopHandle && tabVisible) loopHandle = requestAnimationFrame(tick);
  }

  function tick(ts) {
    loopHandle = 0;
    const dt = lastTick ? Math.min(0.05, (ts - lastTick) / 1000) : 0.016;
    lastTick = ts;
    now = ts;
    weapon.spread = Math.max(0, weapon.spread - dt * 2.6);
    if (!motionOff) {
      if (ready && !introDone && visible) runIntro((ts - startedAt) / 1000);
      if (weapon.holding) {
        while (now >= weapon.nextShot && weapon.holding) {
          shootAtPointer();
          weapon.nextShot += FIRE_INTERVAL * 1000;
          if (weapon.nextShot < now - 200) weapon.nextShot = now;
        }
      }
      refillCheck();
    }
    drawCrosshair();
    if (needsLoop()) loopHandle = requestAnimationFrame(tick);
    else lastTick = 0;
  }

  // --- Fegyver ---------------------------------------------------------------------------------------
  function emitAmmo() {
    window.dispatchEvent(new CustomEvent('cs2:ammo', {
      detail: { mag: weapon.mag, size: MAG_SIZE, reloading: now < weapon.reloadUntil },
    }));
  }

  // Ha a lövés eltalál egy betűt a címben, az megrezzen és felvillan. A betűk helyét egyszer mérjük meg (a belépő animáció
  // után, ill. átméretezéskor), így lövésenként nincs elrendezés-lekérdezés.
  const titleLetters = Array.from(host.querySelectorAll('.hero__big span'));
  let letterRects = null;
  let lettersSettled = false;
  function lettersReady() {
    if (lettersSettled) return true;
    const last = titleLetters[titleLetters.length - 1];
    if (!last || typeof last.getAnimations !== 'function' || last.getAnimations().every((a) => a.playState === 'finished')) lettersSettled = true;
    return lettersSettled;
  }
  function measureLetters() {
    const origin = host.getBoundingClientRect();
    letterRects = titleLetters.map((letter) => {
      const r = letter.getBoundingClientRect();
      return { l: r.left - origin.left, r: r.right - origin.left, t: r.top - origin.top, b: r.bottom - origin.top };
    });
  }
  function hitLetters(x, y) {
    if (!titleLetters.length || calm || typeof titleLetters[0].animate !== 'function' || !lettersReady()) return false;
    if (!letterRects) measureLetters();
    let hit = false;
    titleLetters.forEach((letter, i) => {
      const r = letterRects[i];
      if (x < r.l || x > r.r || y < r.t || y > r.b) return;
      hit = true;
      letter.animate([
        { translate: '0 0', filter: 'brightness(1)' },
        { translate: `${rand(-3, 3)}px ${rand(-8, -4)}px`, filter: 'brightness(2.1) saturate(0.7)', offset: 0.25 },
        { translate: '0 0', filter: 'brightness(1)' },
      ], { duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
    });
    return hit;
  }

  function fireAt(cssX, cssY, { silent = false } = {}) {
    now = performance.now();
    if (debugHits) debugHits.push({ x: Math.round(cssX), y: Math.round(cssY), px: Math.round(light.px), py: Math.round(light.py) });
    const letterHit = hitLetters(cssX, cssY);
    // A találat helye (a hero-hoz képest) – az évszakos díszek (égősor) ebből tudják, mit lőttek le.
    window.dispatchEvent(new CustomEvent('cs2:hit', { detail: { x: cssX, y: cssY } }));
    send({ t: 'shot', x: cssX, y: cssY, silent });
    if (!silent) {
      const pan = clamp((cssX / W - 0.5) * 1.1, -0.7, 0.7);
      sound()?.shot(pan);
      if (letterHit) {
        hitAt = now;
        sound()?.hit(pan);
      }
    }
    weapon.spread = Math.min(1, weapon.spread + 0.35);
    weapon.lastShot = now;
    ensureLoop();
    return clamp((cssX / W - 0.5) * 1.1, -0.7, 0.7);
  }

  function shootAtPointer() {
    now = performance.now();
    if (now < weapon.reloadUntil) return null;
    if (weapon.mag <= 0) {
      weapon.reloadUntil = now + 1500;
      emitAmmo();
      return null;
    }
    // Minden lövés oda megy, ahol a kurzor éppen van (a célkereszt követi az egeret). A visszarúgás ráadódik: a
    // sorozat az AK szórásképe szerint kúszik felfelé, de az egér lehúzásával ez ellensúlyozható, mint a játékban.
    const sinceLast = (now - weapon.lastShot) / 1000;
    if (sinceLast > 0.45) weapon.patternIndex = 0;
    const kick = AK_PATTERN[Math.min(weapon.patternIndex, AK_PATTERN.length - 1)];
    const k = cssPerWall();
    const spread = 2 + weapon.spread * 7;
    const x = light.px + kick[0] * k * 0.9 + rand(-spread, spread);
    const y = light.py + kick[1] * k * 0.9 + rand(-spread, spread);
    weapon.patternIndex += 1;
    weapon.mag -= 1;
    const pan = fireAt(clamp(x, 4, W - 4), clamp(y, 4, H - 4));
    emitAmmo();
    if (weapon.mag <= 0) {
      weapon.reloadUntil = now + 1500;
      weapon.holding = false;
      sound()?.reload();
      emitAmmo();
    }
    return pan;
  }

  function refillCheck() {
    if (weapon.mag <= 0 && now >= weapon.reloadUntil) {
      weapon.mag = MAG_SIZE;
      emitAmmo();
    }
  }

  // --- Bevezető jelenet: fényvillanás, majd az AK szórásképe ------------------------------------------
  function planSpray() {
    // A szórás a jobb oldalon indul lent, és felfelé kúszik – a szöveg mellett, nem rajta.
    const startWall = [1500, 930];
    const [sx, sy] = wallToCss(startWall[0], startWall[1]);
    const k = cssPerWall();
    const portrait = W / H < 1;
    const ax = portrait ? W * 0.66 : sx;
    const ay = portrait ? H * 0.9 - 30 : sy;
    sprayPlan = AK_PATTERN.map((kick, i) => ({
      at: 1.05 + i * FIRE_INTERVAL,
      x: clamp(ax + kick[0] * k * (portrait ? 0.62 : 1.05) + rand(-3, 3), 6, W - 6),
      y: clamp(ay + kick[1] * k * (portrait ? 0.9 : 1.05) + rand(-3, 3), 6, H - 6),
      done: false,
    }));
  }

  function runIntro(t) {
    if (!sprayPlan) planSpray();
    sprayPlan.forEach((shot, index) => {
      if (!shot.done && t >= shot.at) {
        shot.done = true;
        fireAt(shot.x, shot.y, { silent: true });
        weapon.mag = Math.max(0, MAG_SIZE - (index + 1));
        emitAmmo();
      }
    });
    if (!introDone && sprayPlan.every((s) => s.done)) {
      introDone = true;
      weapon.mag = 0;
      weapon.reloadUntil = now + 1500;
      emitAmmo();
    }
  }

  function instantHoles() {
    planSpray();
    send({ t: 'holes', pts: sprayPlan.map((shot) => [shot.x, shot.y]) });
    introDone = true;
  }

  // --- Bemenet ---------------------------------------------------------------------------------------
  function isInteractive(target) {
    return target instanceof Element && !!target.closest('a, button, input, summary, select, textarea, label, [data-no-fire]');
  }

  function setupInput() {
    // A hero helyét egyszer mérjük meg, így az egérmozgás nem kényszerít elrendezés-számítást.
    const toLocal = (e) => [e.clientX + window.scrollX - hostLeft, e.clientY + window.scrollY - hostTop];
    const aim = (x, y) => {
      light.px = x;
      light.py = y;
      placeCrosshair(x, y);
      send({ t: 'ptr', x, y });
    };
    // Érintésnél a lövés csak rövid tartás után indul, és ha az ujj elmozdul (görgetés), el sem kezdődik: így a hero-n át való
    // görgetés nem lövöldözik. Egy rövid koppintás egy lövést ad.
    const HOLD_MS = 170;
    const MOVE_SLOP = 10;
    let touchTimer = 0;
    let touchOrigin = null;
    const startFiring = () => {
      now = performance.now();
      weapon.holding = true;
      weapon.nextShot = now;
      host.classList.add('has-fired');
      ensureLoop();
    };
    const cancelTouch = () => {
      clearTimeout(touchTimer);
      touchTimer = 0;
      touchOrigin = null;
    };

    host.addEventListener('pointermove', (e) => {
      const [x, y] = toLocal(e);
      aim(x, y);
      const over = isInteractive(e.target);
      host.classList.toggle('is-aiming', e.pointerType === 'mouse' && !over);
      if (touchOrigin && Math.hypot(x - touchOrigin[0], y - touchOrigin[1]) > MOVE_SLOP) cancelTouch();
    });
    host.addEventListener('pointerleave', () => {
      host.classList.remove('is-aiming');
      weapon.holding = false;
      cancelTouch();
    });
    host.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || isInteractive(e.target) || motionOff) return;
      const [x, y] = toLocal(e);
      aim(x, y);
      host.classList.toggle('is-aiming', e.pointerType === 'mouse');
      now = performance.now();
      const dry = weapon.mag <= 0 || now < weapon.reloadUntil;
      if (e.pointerType === 'touch') {
        sound()?.unlock();
        if (dry) sound()?.empty();
        cancelTouch();
        touchOrigin = [x, y];
        touchTimer = setTimeout(() => { touchTimer = 0; startFiring(); }, HOLD_MS);
        return;
      }
      startFiring();
      // Az első golyó azonnal kimegy, még a hangmotor indítása előtt: a fal külön szálon rajzol, így a hangmotor első
      // indítása (~100 ms) nem késlelteti a lövést; a legelső lövés hangja ilyenkor egy kicsit később szólal meg.
      const pan = shootAtPointer();
      weapon.nextShot = performance.now() + FIRE_INTERVAL * 1000;
      // Az első kattintás (felhasználói művelet) kapcsolja be a hangot: addig a böngésző nem engedi.
      const created = sound()?.unlock();
      if (created && pan !== null) sound()?.shot(pan);
      if (dry) sound()?.empty();
    });
    const release = () => {
      // Koppintás (a tartás letelte előtt felengedve, mozgás nélkül): egyetlen lövés.
      if (touchTimer && touchOrigin) {
        cancelTouch();
        send({ t: 'ptr', x: light.px, y: light.py });
        shootAtPointer();
        host.classList.add('has-fired');
      }
      weapon.holding = false;
    };
    const abort = () => { cancelTouch(); weapon.holding = false; };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', abort);
    window.addEventListener('blur', abort);
    // Érintésnél a hosszú nyomás ne nyisson helyi menüt.
    host.addEventListener('contextmenu', (e) => { if (!isInteractive(e.target)) e.preventDefault(); });
  }

  // --- Indítás ---------------------------------------------------------------------------------------
  function boot() {
    measure();
    sizeCrosshair();
    setupInput();

    let resizeTimer = 0;
    new ResizeObserver(() => {
      const prevDpr = XH.d;
      measure();
      letterRects = null;
      if (prevDpr !== (window.devicePixelRatio || 1)) sizeCrosshair();
      // Átméretezéskor a rajzoló is megkapja az új méretet (összevonva, hogy húzás közben ne záporozzanak az üzenetek).
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => send({ t: 'resize', W, H, dpr }), 40);
    }).observe(host);

    const syncActive = () => {
      const on = visible && tabVisible;
      if (!on && !pausedAt) pausedAt = performance.now();
      else if (on && pausedAt) {
        startedAt += performance.now() - pausedAt;
        pausedAt = 0;
      }
      send({ t: 'active', on });
      if (on) ensureLoop();
    };
    new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      syncActive();
    }, { threshold: 0 }).observe(host);
    document.addEventListener('visibilitychange', () => {
      tabVisible = !document.hidden;
      syncActive();
    });

    startRenderer();

    if (debug) {
      window.__wall = {
        fireAt,
        resize: () => { measure(); send({ t: 'resize', W, H, dpr }); },
        get laps() { return laps; },
        get hits() { return debugHits; },
        get engine() { return worker ? 'worker' : 'main'; },
        get state() { return { ...(stats || {}), W, H, cover, engine: worker ? 'worker' : 'main', ready }; },
      };
    }
  }

  // Az indítás a lap első megjelenése után történik, hogy a WebGL-környezet létrehozása ne késleltesse a szöveg megjelenését.
  const afterPaint = () => requestAnimationFrame(() => setTimeout(boot, 0));
  if (document.readyState === 'complete') afterPaint();
  else window.addEventListener('load', afterPaint, { once: true });
})();
