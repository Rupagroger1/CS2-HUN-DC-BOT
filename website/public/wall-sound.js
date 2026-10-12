// Lövéshangok a főoldal falához. Nincs hangfájl: minden hang a böngészőben készül (Web Audio, szintézis), így semmi nem terheli
// a letöltést, és a CSP-vel sem akad össze. A hangokat az oldal betöltése után, szabad időben, apró szeletekben állítjuk elő
// (AudioBuffer, még hangmotor nélkül), így az első kattintáskor már csak a hangmotor indítása marad hátra. A böngésző csak
// felhasználói művelet után enged hangot, ezért a bevezető (automatikus) sorozat néma; az első kattintás a falra kapcsolja be
// a hangot. A HUD-ban egy gomb némítja.
(() => {
  'use strict';

  const KEY = 'cs2hun-sound';
  const SR = 44100; // a hangokat fix mintavétellel készítjük, a hangmotor szükség szerint átmintavételezi
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const toggle = document.querySelector('[data-sound-toggle]');

  // Alapból egérrel be van kapcsolva, érintőképernyőn (nyilvános helyen is használt telefon) ki; a választást megjegyezzük.
  let enabled = !window.matchMedia('(hover: none), (pointer: coarse)').matches;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'on') enabled = true;
    else if (saved === 'off') enabled = false;
  } catch {
    // Tiltott tárhely: marad az alapértelmezett.
  }

  let ctx = null;
  let master = null;
  let voices = 0;
  const bank = { shots: [], impacts: [] };

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // --- Hangok előállítása ------------------------------------------------------------------------------
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
  }

  function make(seconds, fill) {
    const n = Math.max(1, Math.floor(SR * seconds));
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: SR });
    const data = buffer.getChannelData(0);
    fill(data, n, SR);
    // normalizálás és 15 ms-os lecsengetés, hogy ne legyen kattanás a végén
    let peak = 0;
    for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(data[i]));
    const k = peak > 0 ? 0.92 / peak : 1;
    const fade = Math.floor(SR * 0.015);
    for (let i = 0; i < n; i += 1) data[i] *= k * (i > n - fade ? (n - i) / fade : 1);
    return buffer;
  }

  // AK-szerű lövés: éles csattanás, „harapós” középtartomány, mély dörrenés, rövid teremvisszhang.
  function shotBuffer(seed) {
    const r = rng(seed);
    const f0 = 150 + r() * 30;
    const boomDecay = 12 + r() * 4;
    return make(0.62, (d, n, sr) => {
      let lp1 = 0;
      let lp2 = 0;
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const w = r() * 2 - 1;
        const crack = w * Math.exp(-t * 120);
        const fc = 600 + 3900 * Math.exp(-t * 38);
        lp1 += (1 - Math.exp((-2 * Math.PI * fc) / sr)) * (w - lp1);
        const bark = lp1 * Math.exp(-t * 22) * 1.9;
        phase += (2 * Math.PI * (46 + (f0 - 46) * Math.exp(-t * 26))) / sr;
        const boom = Math.sin(phase) * Math.exp(-t * boomDecay) * 1.05;
        lp2 += 0.05 * ((r() * 2 - 1) - lp2);
        const room = lp2 * Math.exp(-t * 6.5) * 0.8;
        d[i] = Math.tanh((crack * 0.9 + bark + boom + room) * Math.min(1, t / 0.0006) * 1.5);
      }
    });
  }

  // Becsapódás a betonfalba: apró csattanás, tompa puffanás és pár lepattanó törmelék.
  function impactBuffer(seed) {
    const r = rng(seed);
    const clicks = [[0.012 + r() * 0.01, 0.5], [0.04 + r() * 0.03, 0.35], [0.085 + r() * 0.04, 0.25]];
    return make(0.22, (d, n, sr) => {
      let prev = 0;
      let lp = 0;
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const w = r() * 2 - 1;
        lp += 0.55 * ((w - prev) - lp);
        prev = w;
        const chip = lp * Math.exp(-t * 150);
        phase += (2 * Math.PI * (58 + 56 * Math.exp(-t * 40))) / sr;
        const thud = Math.sin(phase) * Math.exp(-t * 38) * 0.9;
        let debris = 0;
        for (const [at, amp] of clicks) if (t >= at && t < at + 0.004) debris += w * (1 - (t - at) / 0.004) * amp;
        d[i] = Math.tanh((chip * 1.2 + thud + debris) * Math.min(1, t / 0.0004) * 1.4);
      }
    });
  }

  // Rövid fémes kattanás (tárcsere, závár, üres kattanás, találatjelző): zajlöket + lecsengő hang.
  function clackBuffer({ freq, cutoff, seconds, decay, tone = 1, noise = 1 }) {
    const r = rng(Math.floor(freq * 7 + cutoff));
    return make(seconds, (d, n, sr) => {
      let lp = 0;
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        lp += (1 - Math.exp((-2 * Math.PI * cutoff) / sr)) * ((r() * 2 - 1) - lp);
        phase += (2 * Math.PI * freq) / sr;
        d[i] = (lp * noise * Math.exp(-t * decay * 1.4) + Math.sin(phase) * tone * Math.exp(-t * decay)) * Math.min(1, t / 0.0004);
      }
    });
  }

  // Egyenként, szabad időben készülnek el (egy-egy szelet pár ms), nehogy a főszálon bármi is megakadjon.
  const jobs = [
    () => { bank.shots.push(shotBuffer(11)); },
    () => { bank.impacts.push(impactBuffer(5)); },
    () => { bank.shots.push(shotBuffer(23)); },
    () => { bank.impacts.push(impactBuffer(17)); },
    () => { bank.empty = clackBuffer({ freq: 760, cutoff: 3200, seconds: 0.06, decay: 90, tone: 0.5 }); },
    () => { bank.hit = clackBuffer({ freq: 1900, cutoff: 6000, seconds: 0.12, decay: 45, tone: 1, noise: 0.35 }); },
    () => { bank.shots.push(shotBuffer(37)); },
    () => { bank.impacts.push(impactBuffer(29)); },
    () => { bank.magOut = clackBuffer({ freq: 430, cutoff: 2600, seconds: 0.12, decay: 55, tone: 0.8 }); },
    () => { bank.magIn = clackBuffer({ freq: 300, cutoff: 1800, seconds: 0.16, decay: 38, tone: 1.1 }); },
    () => { bank.bolt = clackBuffer({ freq: 920, cutoff: 3800, seconds: 0.14, decay: 70, tone: 0.9 }); },
  ];
  let nextJob = 0;
  let warming = false;
  const idle = window.requestIdleCallback ? (cb) => window.requestIdleCallback(cb, { timeout: 1500 }) : (cb) => setTimeout(cb, 40);

  function warm() {
    if (warming || nextJob >= jobs.length || typeof AudioBuffer !== 'function') return;
    warming = true;
    const slice = () => {
      if (nextJob >= jobs.length) { warming = false; return; }
      jobs[nextJob]();
      nextJob += 1;
      warming = false;
      if (nextJob < jobs.length) {
        warming = true;
        idle(slice);
      }
    };
    idle(slice);
  }

  // Ha a kattintás hamarabb jön, mint hogy minden elkészült volna, a maradékot azonnal pótoljuk.
  function finishWarmup() {
    while (nextJob < jobs.length && typeof AudioBuffer === 'function') {
      jobs[nextJob]();
      nextJob += 1;
    }
  }

  // --- Lejátszás ---------------------------------------------------------------------------------------
  function ready() {
    // A frissen létrehozott hangmotor állapota egy pillanatig még suspended lehet: a beütemezett hangok ilyenkor is megszólalnak.
    return enabled && ctx && ctx.state !== 'closed' && bank.shots.length > 0 && bank.impacts.length > 0;
  }

  function play(buffer, { gain = 1, rate = 1, pan = 0, when = 0 } = {}) {
    if (!buffer || !ready() || voices > 28) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const level = ctx.createGain();
    level.gain.value = gain;
    source.connect(level);
    let tail = level;
    if (pan && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      level.connect(panner);
      tail = panner;
    }
    tail.connect(master);
    voices += 1;
    source.onended = () => { voices -= 1; };
    source.start(ctx.currentTime + when);
  }

  // Igaz, ha ez a hívás hozta létre a hangmotort (az első kattintásnál ~100 ms-ba kerül).
  function unlock() {
    if (!enabled || !AudioCtx) return false;
    let created = false;
    if (!ctx) {
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      } catch {
        ctx = null;
        return false;
      }
      created = true;
      master = ctx.createGain();
      master.gain.value = 0.5;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -16;
      limiter.knee.value = 12;
      limiter.ratio.value = 5;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.14;
      master.connect(limiter);
      limiter.connect(ctx.destination);
      finishWarmup();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return created;
  }

  const api = {
    unlock,
    shot(pan = 0) {
      if (!ready()) return;
      play(pick(bank.shots), { gain: 0.95, rate: rand(0.95, 1.05), pan: pan * 0.5 });
      play(pick(bank.impacts), { gain: 0.55, rate: rand(0.9, 1.12), pan, when: rand(0.012, 0.026) });
    },
    hit(pan = 0) {
      if (ready()) play(bank.hit, { gain: 0.6, rate: rand(0.95, 1.08), pan, when: 0.02 });
    },
    empty() {
      if (ready()) play(bank.empty, { gain: 0.8, rate: rand(0.96, 1.04) });
    },
    // Töltés: tár ki, tár be, závár – a 1,5 mp-es töltési idő alatt.
    reload() {
      if (!ready()) return;
      play(bank.magOut, { gain: 0.7, when: 0.3 });
      play(bank.magIn, { gain: 0.85, when: 0.95 });
      play(bank.bolt, { gain: 0.8, when: 1.28 });
      play(bank.bolt, { gain: 0.6, rate: 1.12, when: 1.38 });
    },
    isOn: () => enabled,
  };
  window.WallSound = api;

  // --- Némító gomb ---------------------------------------------------------------------------------------
  function paint() {
    toggle?.setAttribute('aria-pressed', String(enabled));
  }
  paint();
  toggle?.addEventListener('click', () => {
    enabled = !enabled;
    try {
      localStorage.setItem(KEY, enabled ? 'on' : 'off');
    } catch {
      // Tiltott tárhely: a választás csak az oldal bezártáig él.
    }
    paint();
    if (enabled) {
      warm();
      unlock();
      // A bekapcsolás visszajelzése: egy halk kattanás (a kattintás felhasználói művelet, ezért szólhat).
      setTimeout(() => api.empty(), 60);
    }
  });

  // Háttérben lévő lapnál a hangmotor megáll.
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else if (enabled) ctx.resume().catch(() => {});
  });

  // A hangok előállítása a betöltés után, szabad időben indul (csak ha a hang be van kapcsolva).
  const startWarmup = () => { if (enabled) setTimeout(warm, 2500); };
  if (document.readyState === 'complete') startWarmup();
  else window.addEventListener('load', startWarmup, { once: true });
})();
