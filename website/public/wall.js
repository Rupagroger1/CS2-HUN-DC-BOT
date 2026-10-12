// A fal – a főoldal háttere. Valós időben megvilágított beton (WebGL): zseblámpa követi az egeret, a lövések
// lyukat vernek a falba (a lyukak a GPU-n, egy külön textúrában gyűlnek), a torkolattűz és a becsapódások fényt
// vetnek a felületre. Fölötte egy 2D réteg a szikráknak, a pornak és a nyomjelzőknek. Indításkor egy AK-s sorozat
// „rajzolja” ki a jellegzetes szórásképet. Ha nincs WebGL, egy egyszerű 2D-s fal marad ugyanezekkel a lövésekkel.
(() => {
  'use strict';

  const root = document.documentElement;
  const canvas = document.querySelector('[data-wall]');
  if (!canvas) return;
  const host = canvas.closest('[data-wall-host]');
  const fxCanvas = host.querySelector('[data-wall-fx]');
  const fx = fxCanvas.getContext('2d');
  const crosshair = host.querySelector('[data-crosshair]');
  const motionOff = root.dataset.motion === 'off';
  const calm = root.dataset.calm === 'on';
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // A fal „világkoordinátái”: 1920×1080 képpont, y lefelé. A képernyő ebből a 16:9-es falból vág ki egy „cover” darabot.
  const WALL_W = 1920;
  const WALL_H = 1080;
  const WALL_AR = WALL_W / WALL_H;
  const NOISE_SIZE = 512;
  const MAX_IMPACTS = 6;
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
  let cover = [1, 1];
  let running = false;
  let visible = true;
  let tabVisible = !document.hidden;
  let now = performance.now();
  let startedAt = performance.now();

  // --- Állapot --------------------------------------------------------------------------------------
  const light = { x: 0, y: 0, tx: 0, ty: 0, pointerAt: -1e9, px: -1, py: -1, inside: false };
  const weapon = { mag: MAG_SIZE, reloadUntil: 0, holding: false, nextShot: 0, patternIndex: 0, lastShot: -1e9, spread: 0 };
  // A torkolattűz fénye: egy lövés felvillantja, de sorozatnál nem „strobózik” (a fényérzékeny látogatók miatt kicsi a hullámzás).
  const flash = { value: 0, lightOn: 0 };
  const shakeLast = { x: 0, y: 0 };
  const shake = { x: 0, y: 0, power: 0 };
  const impacts = []; // {x, y (fal px), born (s)}
  let introSprayDone = false;
  let sprayPlan = null;

  // --- Segédek --------------------------------------------------------------------------------------
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;

  function cssToWall(x, y) {
    return [((x / W - 0.5) * cover[0] + 0.5) * WALL_W, ((y / H - 0.5) * cover[1] + 0.5) * WALL_H];
  }
  function wallToCss(px, py) {
    return [((px / WALL_W - 0.5) / cover[0] + 0.5) * W, ((py / WALL_H - 0.5) / cover[1] + 0.5) * H];
  }
  // Hány CSS-képpont egy fal-képpont a képernyőn (a fal „cover” módban van a képernyőn).
  function cssPerWall() {
    return W / (WALL_W * cover[0]);
  }

  // --- WebGL ----------------------------------------------------------------------------------------
  let gl = null;
  let glReady = false;
  let prog = {};
  let tex = {};
  let fbo = {};
  let quadBuf = null; // a bélyeg négyszöge (TRIANGLE_STRIP)
  let triBuf = null; // a teljes képernyős háromszög
  let rafHandle = 0;
  let scale = 1;
  let lastFade = 0;
  let frameEma = 16;
  let slowSince = 0;
  let fastSince = 0;

  const VERT_FULL = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

  // Csempézhető zaj-textúra (R: finom szemcse, G: pórusok, B: nagy foltok, A: függőleges szivárgás-csíkok).
  const FRAG_NOISE = `
    precision highp float;
    varying vec2 vUv;
    float hash(vec2 p) {
      p = fract(p * vec2(0.1031, 0.1030));
      p += dot(p, p.yx + 33.33);
      return fract((p.x + p.y) * p.x);
    }
    float vnoise(vec2 p, vec2 per) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash(mod(i, per));
      float b = hash(mod(i + vec2(1.0, 0.0), per));
      float c = hash(mod(i + vec2(0.0, 1.0), per));
      float d = hash(mod(i + vec2(1.0, 1.0), per));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 uv, float base) {
      float s = 0.0;
      float a = 0.5;
      float per = base;
      for (int i = 0; i < 6; i++) {
        s += a * vnoise(uv * per, vec2(per));
        per *= 2.0;
        a *= 0.5;
      }
      return s;
    }
    void main() {
      vec2 uv = vUv;
      float grain = fbm(uv, 8.0);
      float pit = smoothstep(0.80, 0.97, vnoise(uv * 120.0, vec2(120.0)));
      float pit2 = smoothstep(0.84, 0.98, vnoise(uv * 47.0 + 7.3, vec2(47.0)));
      float macro = fbm(uv + 0.31, 3.0);
      float streak = vnoise(vec2(uv.x * 40.0, uv.y * 3.0), vec2(40.0, 3.0)) * 0.65 + vnoise(vec2(uv.x * 90.0, uv.y * 6.0) + 3.1, vec2(90.0, 6.0)) * 0.35;
      gl_FragColor = vec4(grain, max(pit, pit2 * 0.8), macro, streak);
    }`;

  // Egy lövésnyom bélyege a „lyuk-textúrába”: R = mélység, G = korom, B = világos betontörmelék.
  const VERT_STAMP = `
    attribute vec2 aPos;
    uniform vec4 uRect;
    uniform vec2 uWall;
    varying vec2 vLocal;
    void main() {
      vLocal = aPos;
      vec2 p = uRect.xy + aPos * uRect.z;
      gl_Position = vec4(p.x / uWall.x * 2.0 - 1.0, p.y / uWall.y * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const FRAG_STAMP = `
    precision highp float;
    varying vec2 vLocal;
    uniform float uSeed;
    uniform float uPower;
    void main() {
      vec2 q = vLocal;
      float r = length(q);
      if (r > 1.0) discard;
      float ang = atan(q.y, q.x);
      float wob = 0.20 * sin(ang * 3.0 + uSeed * 6.283) + 0.11 * sin(ang * 7.0 + uSeed * 11.7) + 0.07 * sin(ang * 13.0 + uSeed * 3.1);
      float rr = r / (1.0 + wob);
      float core = 1.0 - smoothstep(0.05, 0.10, rr);
      float spall = 1.0 - smoothstep(0.16, 0.42, rr);
      float cone = 1.0 - smoothstep(0.0, 0.42, rr);
      float depth = clamp(core + spall * 0.45 + cone * 0.3, 0.0, 1.0);
      float crack = pow(abs(sin(ang * 5.0 + uSeed * 20.0)), 30.0) * (1.0 - smoothstep(0.12, 0.98, r)) * step(0.12, r);
      float crack2 = pow(abs(sin(ang * 3.0 + uSeed * 9.0 + 1.3)), 44.0) * (1.0 - smoothstep(0.12, 0.8, r)) * step(0.12, r);
      depth += (crack * 0.16 + crack2 * 0.12);
      // sötét mag + enyhe korom, világos, csillag alakú betontörmelék körülötte
      float soot = core + (1.0 - smoothstep(0.06, 0.85, rr)) * 0.22;
      float star = 0.50 + 0.30 * pow(abs(sin(ang * 3.5 + uSeed * 13.0)), 2.0) + 0.20 * pow(abs(sin(ang * 6.0 + uSeed * 5.0)), 3.0);
      float splash = 1.0 - smoothstep(star * 0.45, star * 0.98, r + wob * 0.12);
      float streak = pow(abs(sin(ang * 9.0 + uSeed * 31.0)), 18.0) * (1.0 - smoothstep(0.3, 1.0, r)) * 0.75;
      float pale = clamp(splash * 0.95 + streak, 0.0, 1.0);
      gl_FragColor = vec4(depth * uPower, soot * uPower, pale * uPower, 0.0);
    }`;

  const FRAG_FADE = `
    precision mediump float;
    void main() { gl_FragColor = vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); }`;

  const FRAG_WALL = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uNoise;
    uniform sampler2D uDecal;
    uniform sampler2D uPaint;
    uniform vec2 uCover;
    uniform float uTime;
    uniform float uStep;
    uniform vec2 uLight;
    uniform float uLightOn;
    uniform float uAmb;
    uniform float uFlash;
    uniform vec2 uMuzzle;
    uniform vec4 uImp[${MAX_IMPACTS}];
    uniform float uAspect;
    const vec2 WALL = vec2(${WALL_W}.0, ${WALL_H}.0);

    float hash(vec2 p) {
      p = fract(p * vec2(0.1031, 0.1030));
      p += dot(p, p.yx + 33.33);
      return fract((p.x + p.y) * p.x);
    }

    // Panelhézagok, kötőlyukak.
    void panels(vec2 p, out float groove, out float hole, out float level) {
      vec2 sl = vec2(540.0, 405.0);
      vec2 id = floor(p / sl);
      vec2 f = p - id * sl;
      float edge = min(min(f.x, sl.x - f.x), min(f.y, sl.y - f.y));
      groove = exp(-edge * edge / 7.0);
      level = (hash(id + 3.7) - 0.5) * 2.2;
      vec2 hp = abs(f - 0.5 * sl) - sl * vec2(0.27, 0.285);
      float d = length(hp);
      hole = 1.0 - smoothstep(4.5, 7.5, d);
    }

    float height(vec2 p, out float pits) {
      vec4 a = texture2D(uNoise, p / 640.0);
      vec4 b = texture2D(uNoise, p / 233.0 + vec2(0.31, 0.77));
      float groove, hole, level;
      panels(p, groove, hole, level);
      pits = max(a.g, b.g * 0.7);
      float h = (a.r - 0.5) * 7.0 + (b.r - 0.5) * 3.0 - pits * 2.6;
      h += level - groove * 4.2 - hole * 5.5;
      vec3 dec = texture2D(uDecal, p / WALL).rgb;
      h -= dec.r * 11.0;
      return h;
    }

    void main() {
      vec2 su = vec2(vUv.x, 1.0 - vUv.y);
      vec2 wuv = (su - 0.5) * uCover + 0.5;
      vec2 p = wuv * WALL;
      float st = max(uStep, 1.0);

      float pits;
      float pitsB;
      float h0 = height(p, pits);
      float hx = height(p + vec2(st, 0.0), pitsB);
      float hy = height(p + vec2(0.0, st), pitsB);

      vec4 pt = texture2D(uPaint, wuv);
      vec3 dec = texture2D(uDecal, wuv).rgb;
      float chip = clamp(dec.r * 2.6 + dec.b * 0.35, 0.0, 1.0);
      pt *= (1.0 - chip);
      float relief = 1.0 - 0.5 * pt.a;
      vec2 g = vec2(h0 - hx, h0 - hy) / st * 0.62 * relief;
      vec3 N = normalize(vec3(g, 1.0));

      vec4 n1 = texture2D(uNoise, p / 1100.0 + 0.2);
      vec4 n2 = texture2D(uNoise, vec2(p.x / 170.0, p.y / 2600.0));
      float groove, hole, level;
      panels(p, groove, hole, level);

      vec3 conc = vec3(0.285, 0.298, 0.322);
      conc *= 0.70 + 0.62 * n1.b;
      conc *= 1.0 - 0.42 * pits;
      conc *= 1.0 - 0.34 * smoothstep(0.52, 0.92, n2.a);
      conc *= 1.0 - 0.55 * groove - 0.7 * hole;
      conc = mix(conc, vec3(0.74, 0.72, 0.68), clamp(dec.b, 0.0, 1.0) * 0.78);
      conc *= 1.0 - 0.92 * clamp(dec.g, 0.0, 1.0);
      vec3 alb = conc * (1.0 - pt.a) + pt.rgb;
      float shiny = 0.22 + 0.9 * pt.a;

      // --- fények ---
      vec3 col = alb * uAmb * vec3(0.078, 0.094, 0.128) * (0.65 + 0.7 * (1.0 - su.y));
      vec3 spec = vec3(0.0);

      // zseblámpa
      vec3 Lv = vec3(uLight - p, 205.0);
      float d = length(Lv);
      vec3 Ld = Lv / d;
      float att = 1.0 / (1.0 + d * d / (500.0 * 500.0));
      att *= att * 1.4;
      float diff = max(dot(N, Ld), 0.0);
      vec3 lc = vec3(1.0, 0.93, 0.80);
      col += alb * lc * diff * att * uLightOn * 3.1;
      float sp = pow(max(dot(N, normalize(Ld + vec3(0.0, 0.0, 1.0))), 0.0), 36.0);
      spec += lc * sp * att * uLightOn * shiny * 0.9;

      // torkolattűz: alacsonyan, jobbról-lentről érkező, erős oldalfény
      vec3 Mv = vec3(uMuzzle - p, 380.0);
      float md = length(Mv);
      vec3 Md = Mv / md;
      float matt = 1.0 / (1.0 + md * md / (1500.0 * 1500.0));
      vec3 mc = vec3(1.0, 0.66, 0.30);
      col += alb * mc * max(dot(N, Md), 0.0) * matt * uFlash * 2.9;
      spec += mc * pow(max(dot(N, normalize(Md + vec3(0.0, 0.0, 1.0))), 0.0), 28.0) * matt * uFlash * shiny * 0.9;

      // becsapódások
      for (int i = 0; i < ${MAX_IMPACTS}; i++) {
        vec4 im = uImp[i];
        float life = exp(-im.z * 9.0) * im.w;
        vec3 Iv = vec3(im.xy - p, 26.0);
        float idist = length(Iv);
        float ia = 1.0 / (1.0 + idist * idist / (150.0 * 150.0));
        vec3 ic = vec3(1.0, 0.56, 0.18);
        col += alb * ic * max(dot(N, Iv / idist), 0.0) * ia * life * 2.4;
        spec += ic * pow(max(dot(N, normalize(Iv / idist + vec3(0.0, 0.0, 1.0))), 0.0), 20.0) * ia * life * 0.5;
      }

      col += spec;

      // por a levegőben, a fényben látszik
      vec4 hz = texture2D(uNoise, p / 900.0 + vec2(uTime * 0.004, uTime * 0.0027));
      float haze = (hz.b * 0.7 + hz.r * 0.3);
      col += lc * haze * att * uLightOn * 0.075 + mc * haze * matt * uFlash * 0.05;

      // tónus, vignetta, szemcse
      col = 1.0 - exp(-col * 1.55);
      col = pow(col, vec3(0.92));
      vec2 vq = (su - 0.5) * vec2(uAspect, 1.0);
      col *= 1.0 - 0.62 * smoothstep(0.35, 1.05, length(vq) * 1.15);
      col += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.028;
      gl_FragColor = vec4(col, 1.0);
    }`;

  // A shaderek fordítását nem várjuk meg azonnal: a fordítás a háttérben fut (KHR_parallel_shader_compile, ahol van), és
  // csak akkor kérdezzük le az eredményt (finishProgram), amikor kész – így a lassú fordítás nem fagyasztja le az oldalt.
  let parallelCompile = null;

  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    return shader;
  }

  function program(vs, fs, uniforms) {
    const p = gl.createProgram();
    const shaders = [compile(gl.VERTEX_SHADER, vs), compile(gl.FRAGMENT_SHADER, fs)];
    for (const shader of shaders) gl.attachShader(p, shader);
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    return { p, shaders, uniforms, u: {} };
  }

  // A fordítás lezárása: hiba esetén kivétel (a hívó a 2D-s tartalékra vált), siker esetén a uniform-helyek lekérdezése.
  function finishProgram(entry) {
    if (!gl.getProgramParameter(entry.p, gl.LINK_STATUS)) {
      const logs = entry.shaders.map((shader) => gl.getShaderInfoLog(shader)).filter(Boolean).join(' | ');
      throw new Error(logs || gl.getProgramInfoLog(entry.p) || 'link');
    }
    for (const name of entry.uniforms) entry.u[name] = gl.getUniformLocation(entry.p, name);
  }

  // Megvárja, hogy az összes shader leforduljon (legfeljebb 4 mp-ig), a fő szál blokkolása nélkül.
  function waitForCompile() {
    if (!parallelCompile) return Promise.resolve();
    const started = performance.now();
    return new Promise((resolve) => {
      const tick = () => {
        const done = Object.values(prog).every((entry) => gl.getProgramParameter(entry.p, parallelCompile.COMPLETION_STATUS_KHR));
        if (done || performance.now() - started > 4000) resolve();
        else requestAnimationFrame(tick);
      };
      tick();
    });
  }

  function makeTexture(w, h, { repeat = false, mips = false, source = null } = {}) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (source) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return t;
  }

  function makeTarget(texture) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok ? f : null;
  }

  function bindGeometry(buffer) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  // --- A festék (graffiti) rétege: 2D vászonra rajzoljuk, egyszer ------------------------------------
  function gauss() {
    return (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 2;
  }

  function makePaint() {
    const c = document.createElement('canvas');
    c.width = WALL_W;
    c.height = WALL_H;
    const g = c.getContext('2d');

    // Determinisztikus „véletlen”, hogy minden betöltésnél ugyanaz a fal legyen.
    let seed = 20261006;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const speckle = (x, y, w, h, count, alpha) => {
      g.save();
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < count; i += 1) {
        g.globalAlpha = alpha * (0.4 + rnd() * 0.6);
        const r = 0.6 + rnd() * 1.8;
        g.beginPath();
        g.arc(x + rnd() * w, y + rnd() * h, r, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    };

    const drips = (x, y, w, color, n) => {
      for (let i = 0; i < n; i += 1) {
        const dx = x + rnd() * w;
        const len = 26 + rnd() * rnd() * 190;
        const wd = 2.4 + rnd() * 3.2;
        g.fillStyle = color;
        g.beginPath();
        g.rect(dx - wd / 2, y - 3, wd, len);
        g.arc(dx, y - 3 + len, wd * 0.72, 0, Math.PI * 2);
        g.fill();
      }
    };

    // A magyar trikolor, spray-vel a falra fújva (enyhén dőlve, kopott színekkel).
    const band = (x, y, len, rot) => {
      const colors = ['#c93a44', '#e6e0d2', '#3f8f5f'];
      const sh = 80;
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      colors.forEach((color, i) => {
        const y0 = i * sh;
        g.save();
        g.shadowColor = color;
        g.shadowBlur = 26;
        g.globalAlpha = 0.5;
        g.fillStyle = color;
        g.fillRect(8, y0 + 6, len - 16, sh - 10);
        g.restore();
        g.globalAlpha = 0.97;
        g.fillStyle = color;
        // egyenetlen szélű sáv
        g.beginPath();
        g.moveTo(0, y0 + 4);
        for (let xx = 0; xx <= len; xx += 14) g.lineTo(xx, y0 + 3 + rnd() * 3.2);
        for (let xx = len; xx >= 0; xx -= 14) g.lineTo(xx, y0 + sh - 3 - rnd() * 3.2);
        g.closePath();
        g.fill();
        speckle(0, y0, len, sh, 900, 0.5);
        drips(10, y0 + sh - 2, len - 20, color, i === 2 ? 11 : 6);
      });
      g.restore();
    };

    // Négy függőleges és egy átlós vonás: az ötödik.
    const tally = (x, y, color) => {
      const stroke = (x0, y0, x1, y1, w) => {
        g.save();
        g.lineCap = 'round';
        g.strokeStyle = color;
        g.shadowColor = color;
        g.shadowBlur = 14;
        g.globalAlpha = 0.5;
        g.lineWidth = w + 6;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
        g.restore();
        g.save();
        g.lineCap = 'round';
        g.strokeStyle = color;
        g.globalAlpha = 0.95;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(x0 + (rnd() - 0.5) * 3, y0);
        g.quadraticCurveTo((x0 + x1) / 2 + (rnd() - 0.5) * 6, (y0 + y1) / 2, x1 + (rnd() - 0.5) * 3, y1);
        g.stroke();
        g.restore();
        speckle(Math.min(x0, x1) - 8, Math.min(y0, y1), Math.abs(x1 - x0) + 16, Math.abs(y1 - y0), 260, 0.5);
      };
      for (let i = 0; i < 4; i += 1) stroke(x + i * 54, y, x + i * 54 + (rnd() - 0.5) * 6, y + 190, 16);
      stroke(x - 34, y + 150, x + 4 * 54 - 20, y + 36, 16);
      for (let i = 0; i < 4; i += 1) drips(x + i * 54 - 6, y + 188, 12, color, 1);
    };

    // Stencil nyíl és feliratok (kopott sárga festék).
    const stencilArrow = (x, y, color) => {
      g.save();
      g.globalAlpha = 0.88;
      g.fillStyle = color;
      g.shadowColor = color;
      g.shadowBlur = 6;
      g.beginPath();
      g.moveTo(x, y + 18);
      g.lineTo(x + 108, y + 18);
      g.lineTo(x + 108, y);
      g.lineTo(x + 158, y + 38);
      g.lineTo(x + 108, y + 76);
      g.lineTo(x + 108, y + 58);
      g.lineTo(x, y + 58);
      g.closePath();
      g.fill();
      g.restore();
      speckle(x, y, 170, 80, 340, 0.6);
    };

    band(1180, 742, 760, -0.05);
    tally(1380, 168, '#ece6d6');
    stencilArrow(230, 812, '#d8a521');
    speckle(0, 0, WALL_W, WALL_H, 1400, 0.16);
    return c;
  }

  // --- Lövések ---------------------------------------------------------------------------------------
  function addImpactLight(px, py) {
    impacts.push({ x: px, y: py, born: now / 1000 });
    if (impacts.length > MAX_IMPACTS) impacts.shift();
  }

  function stampHole(px, py, radius, power = 1) {
    if (glReady && fbo.decal) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.decal);
      gl.viewport(0, 0, WALL_W, WALL_H);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(prog.stamp.p);
      gl.uniform4f(prog.stamp.u.uRect, px, py, radius, 0);
      gl.uniform2f(prog.stamp.u.uWall, WALL_W, WALL_H);
      gl.uniform1f(prog.stamp.u.uSeed, Math.random());
      gl.uniform1f(prog.stamp.u.uPower, power);
      bindGeometry(quadBuf);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      stamp2d(px, py, radius);
    }
  }

  // --- 2D tartalék fal + lyukak (ha nincs WebGL) -----------------------------------------------------
  let holes2d = null;
  let holes2dCtx = null;
  function ensureHoles2d() {
    if (holes2d) return;
    holes2d = document.createElement('canvas');
    holes2d.width = Math.round(W * 1);
    holes2d.height = Math.round(H * 1);
    holes2dCtx = holes2d.getContext('2d');
  }
  function stamp2d(px, py, radius) {
    ensureHoles2d();
    const [cx, cy] = wallToCss(px, py);
    const r = radius * (W / (WALL_W * cover[0]));
    const g = holes2dCtx;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, 'rgba(0,0,0,0.95)');
    grad.addColorStop(0.18, 'rgba(0,0,0,0.9)');
    grad.addColorStop(0.5, 'rgba(10,8,6,0.4)');
    grad.addColorStop(1, 'rgba(10,8,6,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
  }

  // --- FX: szikra, por, nyomjelző, torkolatfény --------------------------------------------------------
  const sparks = [];
  const puffs = [];
  const tracers = [];
  const motes = [];
  let fxScale = 1;
  const muzzleCss = { x: 0, y: 0 };

  function initMotes() {
    motes.length = 0;
    const count = W < 700 ? 34 : 70;
    for (let i = 0; i < count; i += 1) {
      motes.push({ x: Math.random() * W, y: Math.random() * H, vx: rand(-4, 4), vy: rand(-9, -2), r: rand(0.6, 1.7), ph: Math.random() * 6.28 });
    }
  }

  // Karácsonyi hóesés (csak az évszakos módban): a pelyhek a zseblámpa fényében erősebben csillognak.
  const snowing = root.dataset.season === 'xmas';
  const flakes = [];

  function initFlakes() {
    flakes.length = 0;
    if (!snowing) return;
    const count = W < 700 ? 44 : 96;
    for (let i = 0; i < count; i += 1) {
      const r = rand(0.8, 2.7);
      flakes.push({ x: Math.random() * W, y: Math.random() * H, r, vy: 16 + r * 15 + rand(0, 14), sway: rand(8, 26), ph: Math.random() * 6.28 });
    }
  }

  function drawSnow(dt, t) {
    const fall = calm ? 0.55 : 1;
    for (const f of flakes) {
      f.y += f.vy * dt * fall;
      f.x += Math.sin(t * 0.7 + f.ph) * f.sway * dt;
      if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; }
      if (f.x < -6) f.x = W + 6;
      if (f.x > W + 6) f.x = -6;
      const dx = f.x - light.x;
      const dy = f.y - light.y;
      const near = 1 / (1 + (dx * dx + dy * dy) / (260 * 260));
      const a = Math.min(0.95, 0.24 + f.r * 0.1 + near * 0.55 * flash.lightOn);
      fx.fillStyle = `rgba(232,242,255,${a})`;
      fx.beginPath();
      fx.arc(f.x, f.y, f.r, 0, 6.283);
      fx.fill();
    }
  }

  function spawnSparks(x, y, count) {
    for (let i = 0; i < count; i += 1) {
      const a = rand(-Math.PI * 1.0, Math.PI * 0.15) + (Math.random() < 0.3 ? Math.PI : 0);
      const sp = rand(120, 620);
      sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rand(0, 140), life: rand(0.25, 0.7), age: 0, w: rand(0.8, 2.0) });
    }
    if (sparks.length > 260) sparks.splice(0, sparks.length - 260);
  }

  function spawnPuff(x, y) {
    puffs.push({ x, y, r: rand(8, 14), grow: rand(40, 78), life: rand(0.7, 1.2), age: 0, vx: rand(-14, 14), vy: rand(-26, -8) });
    if (puffs.length > 40) puffs.shift();
  }

  function drawFx(dt, t) {
    fx.setTransform(fxScale, 0, 0, fxScale, 0, 0);
    fx.clearRect(0, 0, W, H);
    if (holes2d && !glReady) {
      fx.globalCompositeOperation = 'source-over';
      fx.drawImage(holes2d, 0, 0, W, H);
    }
    fx.globalCompositeOperation = 'lighter';

    // zseblámpa-fényfolt (a „bloom” érzete)
    const glowA = flash.lightOn * 0.075;
    if (glowA > 0.002) {
      const gr = fx.createRadialGradient(light.x, light.y, 0, light.x, light.y, 220);
      gr.addColorStop(0, `rgba(255,236,200,${glowA * 1.6})`);
      gr.addColorStop(0.35, `rgba(255,222,170,${glowA * 0.5})`);
      gr.addColorStop(1, 'rgba(255,210,150,0)');
      fx.fillStyle = gr;
      fx.fillRect(light.x - 220, light.y - 220, 440, 440);
    }

    // torkolattűz-fény a sarokban
    if (flash.value > 0.02 && !calm) {
      const a = clamp(flash.value, 0, 1.4);
      const R = Math.max(W, H) * 0.55;
      const gr = fx.createRadialGradient(muzzleCss.x, muzzleCss.y, 0, muzzleCss.x, muzzleCss.y, R);
      gr.addColorStop(0, `rgba(255,170,70,${0.34 * a})`);
      gr.addColorStop(0.25, `rgba(255,120,40,${0.12 * a})`);
      gr.addColorStop(1, 'rgba(255,100,30,0)');
      fx.fillStyle = gr;
      fx.fillRect(0, 0, W, H);
    }

    if (snowing) drawSnow(dt, t);

    // por a levegőben: a fényben felizzik
    for (const m of motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y < -8) { m.y = H + 8; m.x = Math.random() * W; }
      if (m.x < -8) m.x = W + 8;
      if (m.x > W + 8) m.x = -8;
      const dx = m.x - light.x;
      const dy = m.y - light.y;
      const near = 1 / (1 + (dx * dx + dy * dy) / (240 * 240));
      const tw = 0.55 + 0.45 * Math.sin(t * 1.3 + m.ph);
      const a = (0.05 + near * 0.55 * flash.lightOn + flash.value * 0.18) * tw;
      if (a < 0.02) continue;
      fx.fillStyle = `rgba(255,236,208,${Math.min(a, 0.8)})`;
      fx.beginPath();
      fx.arc(m.x, m.y, m.r, 0, 6.283);
      fx.fill();
    }

    // porfelhők a becsapódásnál
    for (let i = puffs.length - 1; i >= 0; i -= 1) {
      const p = puffs[i];
      p.age += dt;
      if (p.age >= p.life) { puffs.splice(i, 1); continue; }
      const k = p.age / p.life;
      p.r += p.grow * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const a = (1 - k) * (1 - k) * 0.16;
      const gr = fx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      gr.addColorStop(0, `rgba(200,190,175,${a})`);
      gr.addColorStop(1, 'rgba(200,190,175,0)');
      fx.fillStyle = gr;
      fx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }

    // nyomjelzők
    for (let i = tracers.length - 1; i >= 0; i -= 1) {
      const tr = tracers[i];
      tr.age += dt;
      if (tr.age >= tr.life) { tracers.splice(i, 1); continue; }
      const k = tr.age / tr.life;
      const head = clamp(k * 2.4, 0, 1);
      const tail = clamp(k * 2.4 - 0.5, 0, 1);
      const x0 = lerp(tr.x0, tr.x1, tail);
      const y0 = lerp(tr.y0, tr.y1, tail);
      const x1 = lerp(tr.x0, tr.x1, head);
      const y1 = lerp(tr.y0, tr.y1, head);
      const gr = fx.createLinearGradient(x0, y0, x1, y1);
      gr.addColorStop(0, 'rgba(255,170,70,0)');
      gr.addColorStop(1, `rgba(255,226,170,${0.85 * (1 - k)})`);
      fx.strokeStyle = gr;
      fx.lineWidth = 1.6;
      fx.beginPath();
      fx.moveTo(x0, y0);
      fx.lineTo(x1, y1);
      fx.stroke();
    }

    // szikrák
    fx.lineCap = 'round';
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const s = sparks[i];
      s.age += dt;
      if (s.age >= s.life) { sparks.splice(i, 1); continue; }
      const k = s.age / s.life;
      s.vy += 980 * dt;
      s.vx *= 1 - 1.3 * dt;
      s.vy *= 1 - 0.6 * dt;
      const px = s.x;
      const py = s.y;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      fx.strokeStyle = `rgba(255,${Math.round(lerp(236, 120, k))},${Math.round(lerp(190, 40, k))},${1 - k})`;
      fx.lineWidth = s.w * (1 - k * 0.6);
      fx.beginPath();
      fx.moveTo(px - s.vx * 0.012, py - s.vy * 0.012);
      fx.lineTo(s.x, s.y);
      fx.stroke();
    }
    fx.globalCompositeOperation = 'source-over';
  }

  // --- Fegyver ---------------------------------------------------------------------------------------
  function emitAmmo() {
    window.dispatchEvent(new CustomEvent('cs2:ammo', {
      detail: { mag: weapon.mag, size: MAG_SIZE, reloading: now < weapon.reloadUntil },
    }));
  }

  // Ha a lövés eltalál egy betűt a címben, az megrezzen és felvillan.
  const titleLetters = Array.from(host.querySelectorAll('.hero__big span'));
  function hitLetters(x, y) {
    if (!titleLetters.length || calm || typeof titleLetters[0].animate !== 'function') return;
    const origin = host.getBoundingClientRect();
    for (const letter of titleLetters) {
      const r = letter.getBoundingClientRect();
      if (x < r.left - origin.left || x > r.right - origin.left || y < r.top - origin.top || y > r.bottom - origin.top) continue;
      letter.animate([
        { translate: '0 0', filter: 'brightness(1)' },
        { translate: `${rand(-3, 3)}px ${rand(-8, -4)}px`, filter: 'brightness(2.1) saturate(0.7)', offset: 0.25 },
        { translate: '0 0', filter: 'brightness(1)' },
      ], { duration: 280, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
    }
  }

  const debugHits = new URLSearchParams(location.search).has('debug') ? [] : null;

  function fireAt(cssX, cssY, { silent = false } = {}) {
    if (debugHits) debugHits.push({ x: Math.round(cssX), y: Math.round(cssY), px: Math.round(light.px), py: Math.round(light.py) });
    hitLetters(cssX, cssY);
    // A találat helye (a hero-hoz képest) – az évszakos díszek (égősor) ebből tudják, mit lőttek le.
    window.dispatchEvent(new CustomEvent('cs2:hit', { detail: { x: cssX, y: cssY } }));
    const [wx, wy] = cssToWall(cssX, cssY);
    stampHole(wx, wy, rand(23, 28), rand(0.9, 1.0));
    addImpactLight(wx, wy);
    spawnSparks(cssX, cssY, silent ? 4 : 9);
    spawnPuff(cssX, cssY);
    tracers.push({ x0: muzzleCss.x, y0: muzzleCss.y, x1: cssX, y1: cssY, age: 0, life: 0.09 });
    if (!calm) {
      flash.value = Math.min(1, flash.value + 0.42);
      shake.power = Math.min(1, shake.power + 0.5);
    }
    weapon.spread = Math.min(1, weapon.spread + 0.35);
    weapon.lastShot = now;
  }

  function shootAtPointer() {
    if (now < weapon.reloadUntil) return;
    if (weapon.mag <= 0) {
      weapon.reloadUntil = now + 1500;
      emitAmmo();
      return;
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
    fireAt(clamp(x, 4, W - 4), clamp(y, 4, H - 4));
    emitAmmo();
    if (weapon.mag <= 0) {
      weapon.reloadUntil = now + 1500;
      weapon.holding = false;
      emitAmmo();
    }
  }

  function refillCheck() {
    if (weapon.mag <= 0 && now >= weapon.reloadUntil) {
      weapon.mag = MAG_SIZE;
      emitAmmo();
    }
  }

  // --- Bevezető jelenet: fényvillanás, majd az AK szórásképe ------------------------------------------
  // A zseblámpa felkapcsolása: egy lágy „bizonytalan” gyújtás (másodpercenként legfeljebb egy felvillanás, csökkentett
  // mozgásnál csak sima felfutás), a fényérzékeny látogatók miatt.
  const FLICKER = calm
    ? [[0.2, 0], [1.0, 1]]
    : [[0.25, 0], [0.5, 0.6], [0.68, 0.32], [0.95, 1]];
  function lightCurve(t) {
    if (t <= FLICKER[0][0]) return 0;
    for (let i = 1; i < FLICKER.length; i += 1) {
      if (t <= FLICKER[i][0]) {
        const [t0, v0] = FLICKER[i - 1];
        const [t1, v1] = FLICKER[i];
        return lerp(v0, v1, (t - t0) / (t1 - t0));
      }
    }
    return 1;
  }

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
    if (!introSprayDone && sprayPlan.every((s) => s.done)) {
      introSprayDone = true;
      weapon.mag = 0;
      weapon.reloadUntil = now + 1500;
      emitAmmo();
    }
  }

  function instantHoles() {
    planSpray();
    for (const shot of sprayPlan) {
      const [wx, wy] = cssToWall(shot.x, shot.y);
      stampHole(wx, wy, rand(23, 28), rand(0.9, 1.0));
    }
    introSprayDone = true;
  }

  // --- Méretezés -------------------------------------------------------------------------------------
  function resize() {
    const rect = host.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width));
    H = Math.max(1, Math.round(rect.height));
    const aspect = W / H;
    cover = [Math.min(1, aspect / WALL_AR), Math.min(1, WALL_AR / aspect)];
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    fxScale = Math.min(dpr, 1.5);
    fxCanvas.width = Math.round(W * fxScale);
    fxCanvas.height = Math.round(H * fxScale);
    if (glReady) {
      canvas.width = Math.max(2, Math.round(W * dpr * scale));
      canvas.height = Math.max(2, Math.round(H * dpr * scale));
    }
    muzzleCss.x = W * 1.03;
    muzzleCss.y = H * 1.05;
    initMotes();
    initFlakes();
    if (holes2d) {
      holes2d.width = W;
      holes2d.height = H;
    }
    if (!light.inside && light.x === 0) {
      light.x = light.tx = W * 0.62;
      light.y = light.ty = H * 0.5;
    }
    if (!running) renderFrame(0, true);
  }

  // --- Képkocka --------------------------------------------------------------------------------------
  const impactData = new Float32Array(MAX_IMPACTS * 4);

  function renderFrame(dt, still = false) {
    const t = (now - startedAt) / 1000;

    // idle zseblámpa-pálya, ha nincs egér
    const idle = (now - light.pointerAt) > 2600;
    if (idle) {
      light.tx = W * (0.56 + 0.26 * Math.sin(t * 0.37)) + Math.sin(t * 1.1) * 18;
      light.ty = H * (0.48 + 0.2 * Math.sin(t * 0.53 + 1.0)) + Math.cos(t * 0.9) * 14;
    }
    const follow = 1 - Math.exp(-dt * (idle ? 2.2 : 14));
    light.x += (light.tx - light.x) * follow;
    light.y += (light.ty - light.y) * follow;
    if (still) {
      light.x = light.tx;
      light.y = light.ty;
    }

    flash.lightOn = motionOff ? 1 : lightCurve(t);
    flash.value *= Math.exp(-dt * 6.5);
    weapon.spread = Math.max(0, weapon.spread - dt * 2.6);
    shake.power = Math.max(0, shake.power - dt * 5.5);

    if (!still && !motionOff) {
      if (!introSprayDone) runIntro(t);
      if (weapon.holding) {
        while (now >= weapon.nextShot && weapon.holding) {
          shootAtPointer();
          weapon.nextShot += FIRE_INTERVAL * 1000;
          if (weapon.nextShot < now - 200) weapon.nextShot = now;
        }
      }
      refillCheck();
    }

    // képernyőrázkódás: csak a falon
    if (!calm && shake.power > 0.01) {
      shake.x = (Math.random() - 0.5) * 5 * shake.power;
      shake.y = (Math.random() - 0.5) * 5 * shake.power;
    } else {
      shake.x = 0;
      shake.y = 0;
    }
    if (shake.x !== shakeLast.x || shake.y !== shakeLast.y) {
      shakeLast.x = shake.x;
      shakeLast.y = shake.y;
      host.style.setProperty('--shake-x', `${shake.x.toFixed(2)}px`);
      host.style.setProperty('--shake-y', `${shake.y.toFixed(2)}px`);
    }

    // célkereszt
    if (crosshair) {
      crosshair.style.setProperty('--cx', `${light.px}px`);
      crosshair.style.setProperty('--cy', `${light.py}px`);
      crosshair.style.setProperty('--spread', (weapon.spread * 14).toFixed(2));
    }

    if (glReady) {
      const tNow = now / 1000;
      for (let i = 0; i < MAX_IMPACTS; i += 1) {
        const im = impacts[impacts.length - 1 - i];
        if (im) {
          impactData[i * 4] = im.x;
          impactData[i * 4 + 1] = im.y;
          impactData[i * 4 + 2] = Math.max(0, tNow - im.born);
          impactData[i * 4 + 3] = 1;
        } else {
          impactData[i * 4 + 3] = 0;
        }
      }
      const [lx, ly] = cssToWall(light.x, light.y);
      const [mx, my] = cssToWall(muzzleCss.x, muzzleCss.y);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog.wall.p);
      const u = prog.wall.u;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex.noise);
      gl.uniform1i(u.uNoise, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tex.decal);
      gl.uniform1i(u.uDecal, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, tex.paint);
      gl.uniform1i(u.uPaint, 2);
      gl.uniform2f(u.uCover, cover[0], cover[1]);
      gl.uniform1f(u.uTime, t);
      gl.uniform1f(u.uStep, (WALL_W * cover[0]) / canvas.width);
      gl.uniform2f(u.uLight, lx, ly);
      gl.uniform1f(u.uLightOn, flash.lightOn);
      gl.uniform1f(u.uAmb, motionOff ? 1 : clamp(0.2 + t * 0.8, 0.2, 1));
      gl.uniform1f(u.uFlash, calm ? 0 : Math.min(flash.value, 1.2));
      gl.uniform2f(u.uMuzzle, mx, my);
      gl.uniform4fv(u.uImp, impactData);
      gl.uniform1f(u.uAspect, W / H);
      bindGeometry(triBuf);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // a lyukak lassan „beforrnak”, hogy a fal ne tömődjön el
      if (!still && now - lastFade > 2600) {
        lastFade = now;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.decal);
        gl.viewport(0, 0, WALL_W, WALL_H);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(prog.fade.p);
        bindGeometry(triBuf);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
    }
    drawFx(dt, t);
    if (!firstFrameDone) {
      firstFrameDone = true;
      host.classList.add('wall-ready');
    }
  }

  let firstFrameDone = false;
  let lastTs = 0;
  function loop(ts) {
    if (!running) return;
    rafHandle = requestAnimationFrame(loop);
    now = ts;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    renderFrame(dt);
    adapt(dt * 1000);
  }

  // Ha a gép nem bírja, csökkentjük a felbontást; ha bírja, visszanöveljük.
  function adapt(ms) {
    if (!glReady) return;
    frameEma = frameEma * 0.9 + ms * 0.1;
    const t = performance.now();
    if (frameEma > 24) {
      if (!slowSince) slowSince = t;
      fastSince = 0;
      if (t - slowSince > 900 && scale > 0.5) {
        scale = Math.max(0.5, scale * 0.85);
        slowSince = 0;
        frameEma = 16;
        resizeCanvasOnly();
      }
    } else if (frameEma < 15) {
      if (!fastSince) fastSince = t;
      slowSince = 0;
      if (t - fastSince > 3500 && scale < 1) {
        scale = Math.min(1, scale * 1.12);
        fastSince = 0;
        resizeCanvasOnly();
      }
    } else {
      slowSince = 0;
      fastSince = 0;
    }
  }

  function resizeCanvasOnly() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(2, Math.round(W * dpr * scale));
    canvas.height = Math.max(2, Math.round(H * dpr * scale));
  }

  function start() {
    if (running || motionOff) return;
    if (!visible || !tabVisible) return;
    running = true;
    lastTs = 0;
    rafHandle = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(rafHandle);
  }

  // --- Bemenet ---------------------------------------------------------------------------------------
  function isInteractive(target) {
    return target instanceof Element && !!target.closest('a, button, input, summary, select, textarea, label, [data-no-fire]');
  }

  function setupInput() {
    const toLocal = (e) => {
      const r = host.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    // Érintésnél a lövés csak rövid tartás után indul, és ha az ujj elmozdul (görgetés), el sem kezdődik: így a hero-n át való
    // görgetés nem lövöldözik. Egy rövid koppintás egy lövést ad.
    const HOLD_MS = 170;
    const MOVE_SLOP = 10;
    let touchTimer = 0;
    let touchOrigin = null;
    const startFiring = () => {
      weapon.holding = true;
      weapon.nextShot = performance.now();
      host.classList.add('has-fired');
    };
    const cancelTouch = () => {
      clearTimeout(touchTimer);
      touchTimer = 0;
      touchOrigin = null;
    };

    host.addEventListener('pointermove', (e) => {
      const [x, y] = toLocal(e);
      light.px = x;
      light.py = y;
      light.tx = x;
      light.ty = y;
      light.pointerAt = performance.now();
      light.inside = true;
      const over = isInteractive(e.target);
      host.classList.toggle('is-aiming', e.pointerType === 'mouse' && !over);
      if (touchOrigin && Math.hypot(x - touchOrigin[0], y - touchOrigin[1]) > MOVE_SLOP) cancelTouch();
    });
    host.addEventListener('pointerleave', () => {
      light.inside = false;
      host.classList.remove('is-aiming');
      weapon.holding = false;
      cancelTouch();
    });
    host.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || isInteractive(e.target) || motionOff) return;
      const [x, y] = toLocal(e);
      light.px = x;
      light.py = y;
      light.tx = x;
      light.ty = y;
      light.pointerAt = performance.now();
      host.classList.toggle('is-aiming', e.pointerType === 'mouse');
      if (e.pointerType === 'touch') {
        cancelTouch();
        touchOrigin = [x, y];
        touchTimer = setTimeout(() => { touchTimer = 0; startFiring(); }, HOLD_MS);
        return;
      }
      startFiring();
    });
    const release = () => {
      // Koppintás (a tartás letelte előtt felengedve, mozgás nélkül): egyetlen lövés.
      if (touchTimer && touchOrigin) {
        cancelTouch();
        light.pointerAt = performance.now();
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
  // Hibakereső időmérés (csak ?debug címmel): melyik indítási lépés mennyi ideig tart.
  const laps = [];
  const lap = (name) => { if (debugHits) laps.push([name, Math.round(performance.now())]); };

  // 1. szakasz: környezet, geometria, shaderek elküldése fordításra (nem várunk rájuk).
  function initGLStart() {
    lap('initGL start');
    gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    lap('getContext');
    if (!gl) return false;
    try {
      parallelCompile = gl.getExtension('KHR_parallel_shader_compile');
      quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      triBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

      prog.noise = program(VERT_FULL, FRAG_NOISE, []);
      prog.stamp = program(VERT_STAMP, FRAG_STAMP, ['uRect', 'uWall', 'uSeed', 'uPower']);
      prog.fade = program(VERT_FULL, FRAG_FADE, []);
      prog.wall = program(VERT_FULL, FRAG_WALL, ['uNoise', 'uDecal', 'uPaint', 'uCover', 'uTime', 'uStep', 'uLight', 'uLightOn', 'uAmb', 'uFlash', 'uMuzzle', 'uImp', 'uAspect']);
      lap('programs submitted');
    } catch (error) {
      gl = null;
      return false;
    }
    return true;
  }

  // 2. szakasz (a fordítás után): shaderek lezárása, textúrák, a zaj kirajzolása, a festett réteg feltöltése.
  function initGLFinish() {
    try {
      Object.values(prog).forEach(finishProgram);
      lap('programs linked');

      tex.noise = makeTexture(NOISE_SIZE, NOISE_SIZE, { repeat: true, mips: true });
      fbo.noise = makeTarget(tex.noise);
      tex.decal = makeTexture(WALL_W, WALL_H);
      fbo.decal = makeTarget(tex.decal);
      if (!fbo.noise || !fbo.decal) throw new Error('fbo');

      // zaj kirajzolása egyszer a GPU-n
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.noise);
      gl.viewport(0, 0, NOISE_SIZE, NOISE_SIZE);
      gl.useProgram(prog.noise.p);
      bindGeometry(triBuf);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, tex.noise);
      gl.generateMipmap(gl.TEXTURE_2D);
      lap('noise drawn');

      // a lyuk-textúra kezdetben üres
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.decal);
      gl.viewport(0, 0, WALL_W, WALL_H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      const paintCanvas = makePaint();
      lap('makePaint (2D)');
      tex.paint = makeTexture(WALL_W, WALL_H, { source: paintCanvas });
      lap('paint upload');
      gl.colorMask(true, true, true, false);
    } catch (error) {
      gl = null;
      return false;
    }
    glReady = true;
    return true;
  }

  // A szakaszok között átadjuk a vezérlést a böngészőnek, hogy a nehéz lépések ne egyetlen hosszú feladatban fussanak.
  const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

  async function setupGL() {
    if (!initGLStart()) return false;
    await yieldToMain();
    await waitForCompile();
    const ok = initGLFinish();
    await yieldToMain();
    return ok;
  }
  function useFallback() {
    glReady = false;
    canvas.hidden = true;
    host.classList.add('no-gl');
  }

  async function boot() {
    // Gyengébb készüléken (kevés memória/mag) eleve kisebb felbontásról indulunk, utána úgyis hangolódik.
    const weak = (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2);
    scale = weak ? 0.7 : 1;
    lap('boot start');
    if (!(await setupGL())) useFallback();
    lap('GL ready');
    resize();
    lap('resize');
    setupInput();

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      stop();
      glReady = false;
      host.classList.add('no-gl');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      host.classList.remove('no-gl');
      prog = {};
      tex = {};
      fbo = {};
      setupGL().then((ok) => {
        if (!ok) { useFallback(); return; }
        resize();
        if (motionOff) instantHoles();
        start();
      });
    });

    new ResizeObserver(() => resize()).observe(host);
    new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) start(); else stop();
    }, { threshold: 0 }).observe(host);
    document.addEventListener('visibilitychange', () => {
      tabVisible = !document.hidden;
      if (tabVisible) { startedAt += performance.now() - (now || performance.now()); start(); } else stop();
    });

    startedAt = performance.now();
    now = startedAt;
    if (motionOff) {
      instantHoles();
      flash.lightOn = 1;
      renderFrame(0, true);
    } else {
      emitAmmo();
      start();
    }

    if (new URLSearchParams(location.search).has('debug')) {
      window.__wall = { fireAt, resize, laps, get hits() { return debugHits; }, get state() { return { W, H, cover, scale, glReady, frameEma, impacts: impacts.length }; } };
    }
  }

  // Az indítás a lap első megjelenése után történik, hogy a WebGL-környezet létrehozása ne késleltesse a szöveg megjelenését.
  const afterPaint = () => requestAnimationFrame(() => setTimeout(boot, 0));
  if (document.readyState === 'complete') afterPaint();
  else window.addEventListener('load', afterPaint, { once: true });
})();
