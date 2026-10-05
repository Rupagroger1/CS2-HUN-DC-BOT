// A hero és a záró szekció háttere: valós idejű shader (WebGL). Balra lobogó tűz, jobbra elektromos plazma, középen
// lilás füst, ahol a kettő összeér. Programból rajzolódik, ezért bármilyen felbontáson (4K-n is) éles, és nincs
// benne raszteres kép hibája. A belső felbontást a képkockaidő szerint automatikusan igazítja, hogy gyenge
// gépen is folyamatos maradjon.
//
// Az app.js eseményekkel szól hozzá: `cs2:bolt` (villám), `cs2:shot` (lövés, detail: {x, y, side, power}; x és y
// a böngészőablak pixeleiben).
(() => {
  'use strict';

  const canvases = Array.from(document.querySelectorAll('[data-gl]'));
  if (!canvases.length) return;

  const VERTEX = `
    attribute vec2 aPos;
    void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
  `;

  const FRAGMENT = `
    precision highp float;
    uniform vec2 uRes;
    uniform float uTime;
    uniform vec2 uMouse;     // a mutató helye p-térben (aspektus-korrigált, közép = 0)
    uniform float uMouseOn;
    uniform float uIntro;    // 0 → 1: a tűz és az energia „begyullad”
    uniform vec4 uClick;     // xy: hely, z: eltelt idő, w: aktív
    uniform vec4 uFlash;     // xy: hely, z: erősség, w: oldal (-1 tűz, +1 energia)
    uniform float uBolt;     // villámfény 0..1
    uniform float uVariant;  // 0: hero, 1: záró szekció (más idő-eltolás, tükrözve)

    // Saját smoothstep: a beépítettnek fordított élekkel (edge0 > edge1) nem definiált az eredménye.
    float sstep(float a, float b, float x) {
      float t = clamp((x - a) / (b - a), 0.0, 1.0);
      return t * t * (3.0 - 2.0 * t);
    }

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
      for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = m * p;
        a *= 0.5;
      }
      return v;
    }

    vec3 fireColor(float t) {
      vec3 c = mix(vec3(0.03, 0.0, 0.04), vec3(0.62, 0.05, 0.07), sstep(0.0, 0.35, t));
      c = mix(c, vec3(1.0, 0.36, 0.04), sstep(0.3, 0.66, t));
      c = mix(c, vec3(1.0, 0.8, 0.32), sstep(0.6, 0.92, t));
      return mix(c, vec3(1.0, 0.95, 0.8), sstep(1.0, 1.25, t));
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / uRes;
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
      float aspect = uRes.x / uRes.y;
      float nx = p.x / (aspect * 0.5);
      // A záró szekcióban a két oldal helyet cserél, és kicsit visszafogottabb a fény.
      nx *= 1.0 - 2.0 * uVariant;
      float t = uTime + uVariant * 37.0;

      // A mutató enyhén elhajlítja a lángokat és a plazmát.
      vec2 pm = p - uMouse * 0.035 * uMouseOn;

      float fireSide = sstep(0.2, -0.85, nx) * uIntro;
      float energySide = sstep(-0.2, 0.85, nx) * uIntro;

      // --- Tűz: egymásba csavart zaj, felfelé tolva; alul forró, felül elszíneződik és füstbe vész.
      vec2 s = vec2(pm.x * 2.3, pm.y * 1.7 - t * 0.8);
      float a = fbm(s);
      float b = fbm(s * 1.7 + vec2(a * 1.5, -t * 0.4) + 4.0);
      float flame = mix(a, b, 0.7);
      float rise = clamp(1.0 - uv.y * 1.2, 0.0, 1.0);
      float heat = fireSide * clamp((flame - 0.3) * 2.1 + rise * 1.05 - 0.3, 0.0, 1.0);
      vec3 col = fireColor(heat) * sstep(0.04, 0.34, heat);
      col += vec3(0.14, 0.025, 0.04) * fireSide * fbm(s * 0.6 + 9.0);

      // --- Plazma: lassú kék köd és éles, kígyózó erek (ridged zaj).
      vec2 e = pm * 2.0;
      float n1 = fbm(e * 1.2 + vec2(t * 0.08, -t * 0.05));
      float n2 = fbm(e * 2.1 + n1 * 2.2 + vec2(-t * 0.13, t * 0.1));
      float ridge = 1.0 - abs(n2 * 2.0 - 1.0);
      float veins = pow(max(ridge, 0.0), 10.0);
      float haze = fbm(e * 0.9 + vec2(0.0, t * 0.05));
      float energy = energySide * (0.22 + haze * 0.85 * (0.45 + 0.55 * uv.y));
      vec3 ecol = mix(vec3(0.02, 0.05, 0.22), vec3(0.1, 0.36, 1.0), clamp(energy, 0.0, 1.0));
      ecol += vec3(0.42, 0.88, 1.0) * veins * energySide * 1.5;
      col += ecol * energySide;

      // --- Középen lilás füst, ahol a két oldal találkozik; lassan lüktet.
      float mid = (1.0 - fireSide) * (1.0 - energySide);
      float smoke = fbm(pm * 1.4 + vec2(t * 0.04, t * 0.03));
      col += vec3(0.46, 0.12, 0.78) * smoke * (0.26 + 0.42 * mid) * (0.7 + 0.3 * sin(t * 0.6));
      col += vec3(0.1, 0.055, 0.22) * (1.0 - uv.y * 0.5);

      // --- Lövés fénye: a torkolattól színes felvillanás a füstben.
      float fd = length(p - uFlash.xy);
      vec3 flashTint = mix(vec3(1.0, 0.55, 0.15), vec3(0.45, 0.8, 1.0), step(0.0, uFlash.w));
      col += flashTint * uFlash.z * exp(-fd * fd * 9.0) * 0.9;

      // --- Villám fénye (a vonalat az app.js rajzolja, ez a környezet megvilágítása).
      col += vec3(0.28, 0.45, 1.0) * uBolt * (0.1 + 0.5 * energySide) * (0.6 + haze);

      // --- Mutató: színes fény a kurzor alatt (tűz a bal, energia a jobb oldalon).
      float md = length(p - uMouse);
      vec3 cursorTint = mix(vec3(1.0, 0.45, 0.12), vec3(0.3, 0.7, 1.0), sstep(-0.1, 0.1, uMouse.x));
      col += cursorTint * exp(-md * md * 11.0) * 0.28 * uMouseOn;

      // --- Kattintás: táguló lökéshullám.
      float cr = length(p - uClick.xy);
      float rk = (cr - uClick.z * 0.85) * 13.0;
      float ring = exp(-rk * rk) * exp(-uClick.z * 2.4) * uClick.w;
      col += vec3(1.0, 0.82, 0.95) * ring * 0.75;

      // Színleképezés, vignetta és dither (a 4K-s színátmenetek csíkosodása ellen).
      col = 1.0 - exp(-col * mix(1.6, 1.3, uVariant));
      // Kicsit telítettebb színek (a nagy fényerő ne mosson pasztellre).
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma), col, 1.3);
      float vignette = sstep(1.45, 0.3, length(vec2(nx * 0.95, (uv.y - 0.5) * 1.25)));
      col *= mix(0.72, 1.0, vignette);
      col += (hash(gl_FragCoord.xy + fract(uTime) * 91.0) - 0.5) * (1.6 / 255.0);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const root = document.documentElement;
  const motionOn = () => root.dataset.motion !== 'off';

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('[gl] shader hiba:', gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  function createScene(canvas) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return null;
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const u = {};
    for (const name of ['uRes', 'uTime', 'uMouse', 'uMouseOn', 'uIntro', 'uClick', 'uFlash', 'uBolt', 'uVariant']) {
      u[name] = gl.getUniformLocation(program, name);
    }
    return { gl, u };
  }

  for (const canvas of canvases) {
    const scene = createScene(canvas);
    const host = canvas.closest('[data-gl-host]') ?? canvas.parentElement;
    if (!scene) {
      host.classList.add('no-gl');
      continue;
    }
    host.classList.add('has-gl');

    const { gl, u } = scene;
    const variant = canvas.dataset.gl === 'finale' ? 1 : 0;
    const maxPixels = 2.6e6;
    let quality = 0.85;
    let width = 0;
    let height = 0;
    let visible = true;
    let running = false;
    let last = 0;
    let time = 4;
    let intro = 0;
    let introStart = null;
    const introDelay = Number.parseFloat(canvas.dataset.glDelay ?? '0') || 0;
    let slow = 0;
    let fast = 0;
    const mouse = { x: 0, y: 0, tx: 0, ty: 0, on: 0, ton: 0 };
    const click = { x: 0, y: 0, age: 9, active: 0 };
    const flash = { x: 0, y: 0, v: 0, side: -1 };
    let bolt = 0;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let scale = dpr * quality;
      const pixels = rect.width * rect.height * scale * scale;
      if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
      width = Math.max(2, Math.round(rect.width * scale));
      height = Math.max(2, Math.round(rect.height * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
    }

    // Egy kép: a shader uniformjainak beállítása és kirajzolás.
    function draw() {
      gl.uniform2f(u.uRes, width, height);
      gl.uniform1f(u.uTime, time);
      gl.uniform2f(u.uMouse, mouse.x, mouse.y);
      gl.uniform1f(u.uMouseOn, mouse.on);
      gl.uniform1f(u.uIntro, intro);
      gl.uniform4f(u.uClick, click.x, click.y, click.age, click.active);
      gl.uniform4f(u.uFlash, flash.x, flash.y, flash.v, flash.side);
      gl.uniform1f(u.uBolt, bolt);
      gl.uniform1f(u.uVariant, variant);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function frame(now) {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      time += dt;
      // Az „begyulladás” falióra szerint telik (lassú gépen, kis fps-nél is 2,4 mp), nem a képkockák számával.
      // A hero-ban a belépő animáció késlelteti (data-gl-delay mp): a tűz/energia akkor gyullad be, amikor a két karakter szétnyílik.
      introStart ??= now + introDelay * 1000;
      intro = Math.max(0, Math.min(1, (now - introStart) / 2400));
      mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 6);
      mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 6);
      mouse.on += (mouse.ton - mouse.on) * Math.min(1, dt * 4);
      click.age += dt;
      flash.v *= Math.exp(-dt * 14);
      bolt *= Math.exp(-dt * 7);

      // Automatikus minőségállítás: lassú képkockáknál kisebb belső felbontás, gyors gépen fokozatos visszaemelés.
      const ms = dt * 1000;
      slow = ms > 26 ? slow + 1 : Math.max(0, slow - 1);
      fast = ms < 14 ? fast + 1 : 0;
      if (slow > 12 && quality > 0.4) {
        quality = Math.max(0.4, quality * 0.85);
        slow = 0;
        resize();
      } else if (fast > 240 && quality < 1) {
        quality = Math.min(1, quality * 1.1);
        fast = 0;
        resize();
      }

      draw();
      requestAnimationFrame(frame);
    }

    function setRunning(next) {
      if (next === running) return;
      running = next;
      if (running) {
        last = performance.now();
        requestAnimationFrame(frame);
      }
    }

    const update = () => {
      if (!motionOn()) {
        // Kikapcsolt mozgásnál egyetlen, kész kép.
        intro = 1;
        resize();
        draw();
        setRunning(false);
        return;
      }
      setRunning(visible && document.visibilityState === 'visible');
    };

    resize();
    window.addEventListener('resize', () => {
      resize();
      if (!running) draw();
    });
    document.addEventListener('visibilitychange', update);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        update();
      }, { rootMargin: '80px' }).observe(canvas);
    }

    // Mutató, kattintás és az app.js eseményei.
    const area = canvas.closest('[data-gl-host]') ?? canvas.parentElement;
    const toP = (event) => {
      const rect = canvas.getBoundingClientRect();
      const aspect = rect.width / rect.height;
      return {
        x: ((event.clientX - rect.left) / rect.width - 0.5) * aspect,
        y: 0.5 - (event.clientY - rect.top) / rect.height,
      };
    };
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      area.addEventListener('pointermove', (event) => {
        const p = toP(event);
        mouse.tx = p.x;
        mouse.ty = p.y;
        mouse.ton = 1;
      });
      area.addEventListener('pointerleave', () => {
        mouse.ton = 0;
      });
    }
    area.addEventListener('pointerdown', (event) => {
      if (event.target.closest('a, button')) return;
      const p = toP(event);
      click.x = p.x;
      click.y = p.y;
      click.age = 0;
      click.active = 1;
    });
    if (variant === 0) {
      window.addEventListener('cs2:bolt', () => {
        bolt = 1;
      });
      window.addEventListener('cs2:shot', (event) => {
        const { x, y, side, power } = event.detail;
        const rect = canvas.getBoundingClientRect();
        const aspect = rect.width / rect.height;
        flash.x = ((x - rect.left) / rect.width - 0.5) * aspect;
        flash.y = 0.5 - (y - rect.top) / rect.height;
        flash.v = Math.min(1.2, 0.5 + power * 0.7);
        flash.side = side;
      });
    }

    update();
  }
})();
