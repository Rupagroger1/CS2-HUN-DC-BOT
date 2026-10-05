// A bot 5 percenként feltölti a szerver pillanatképét (/api/stats); ebből jönnek az élő számok, a mérföldkő és a
// toplista. Mellette az oldal mozgásai: térhatás, parázs- és szikraeffekt villámokkal, forgó szó, beúszó elemek,
// dönthető kártyák. A tagok nevei mindig textContent-ként kerülnek be. Az animációk alapból
// mindenkinél futnak; „csökkentett mozgás” rendszerbeállításnál a rázkódás és a teljes képernyős felvillanás kimarad,
// és egy gombbal (bal alul) az összes animáció kikapcsolható; a választás megmarad.
(() => {
  'use strict';

  const REFRESH_MS = 60_000;
  // Ennél régebbi adatnál nem mondjuk „élő”-nek a számokat (pl. ha a bot épp újraindul).
  const STALE_AFTER_MS = 15 * 60_000;
  const MILESTONE_STEP = 1000;
  const AVATAR_ORIGIN = 'https://cdn.discordapp.com/';
  const MOTION_KEY = 'cs2hun-motion';
  const systemReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let motionChoice = null;
  try {
    // Csak a böngészőmunkamenetre szól: egy véletlen kattintás ne kapcsolja ki végleg az animációkat (új látogatáskor újra futnak).
    motionChoice = sessionStorage.getItem(MOTION_KEY);
    localStorage.removeItem(MOTION_KEY); // a korábbi, tartósan elmentett választás törlése
  } catch {
    // Tiltott tárhely: marad az alapértelmezett (bekapcsolt) mozgás.
  }
  const motionOn = motionChoice !== 'off';
  const reducedMotion = !motionOn;
  // Rendszer szinten csökkentett mozgást kérőknél nincs képernyőrázás és teljes képernyős felvillanás.
  const calm = systemReduced;
  // A CSS ebből tudja, hogy a mozgás ki van-e kapcsolva (a látogató a gombbal kapcsolhatja).
  document.documentElement.dataset.motion = motionOn ? 'on' : 'off';
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  // --- Formázás ------------------------------------------------------------------------------------

  // Szóközös ezres tagolás minden számnál (a hu-HU formázó a 4 jegyű számokat nem tagolja).
  function formatNumber(value) {
    return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 1) {
      const rest = hours % 24;
      return rest ? `${formatNumber(days)} nap ${rest} óra` : `${formatNumber(days)} nap`;
    }
    if (hours >= 1) return `${hours} óra`;
    return `${minutes} perc`;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  // Névelő egy szám elé: „az”, ha a kiolvasása magánhangzóval kezdődik (öt…, ötven…, ötszáz…, egy, ezer…),
  // különben „a”. Az első számjegy és az első hármas csoport hossza dönt: 5 915 → „az”, 6 000 → „a”,
  // 1 427 → „az” (ezer…), 15 000 → „a” (tizenöt…).
  function huArticle(value) {
    const digits = String(Math.round(Math.abs(value)));
    const lead = Number(digits[0]);
    const leadGroupLength = digits.length % 3 || 3;
    return lead === 5 || (lead === 1 && leadGroupLength === 1) ? 'az' : 'a';
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Számláló-animáció: az előző értéktől az újig (első alkalommal nulláról).
  function countTo(node, value) {
    if (!isFiniteNumber(value)) {
      node.textContent = '–';
      return;
    }
    const from = Number(node.dataset.value ?? 0);
    node.dataset.value = String(value);
    if (reducedMotion || from === value) {
      node.textContent = formatNumber(value);
      return;
    }
    const start = performance.now();
    const duration = from === 0 ? 1400 : 700;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 4;
      node.textContent = formatNumber(from + (value - from) * eased);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // --- Toplista ------------------------------------------------------------------------------------

  function iconNode(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  }

  function avatarNode(entry, className) {
    const url = typeof entry.avatarUrl === 'string' && entry.avatarUrl.startsWith(AVATAR_ORIGIN) ? entry.avatarUrl : null;
    const monogram = () => {
      const fallback = el('span', `${className} monogram`, (entry.name || '?').trim().charAt(0).toUpperCase() || '?');
      fallback.setAttribute('aria-hidden', 'true');
      return fallback;
    };
    if (!url) return monogram();
    const img = el('img', className);
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(monogram()), { once: true });
    return img;
  }

  function metricNode(icon, value, label, className) {
    const node = el('span', className);
    if (value === null) return node;
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(iconNode(icon), el('b', '', value));
    return node;
  }

  // Üzenetszám és hangidő ikonnal; hiányzó adatnál üres elem jön vissza, így a sorok oszlopai a helyükön maradnak.
  function metricNodes(entry, className = 'metric') {
    const messages = isFiniteNumber(entry.messages) ? formatNumber(entry.messages) : null;
    const voice = isFiniteNumber(entry.voiceSeconds) ? formatDuration(entry.voiceSeconds) : null;
    return {
      messages: metricNode('i-message', messages, `${messages} üzenet`, className),
      voice: metricNode('i-headphones', voice, `${voice} hangcsatornában`, `${className} metric--voice`),
      hasAny: messages !== null || voice !== null,
    };
  }

  function renderPodium(entries) {
    const podium = el('div', 'podium');
    for (const entry of entries) {
      const card = el('article', 'podium__card');
      card.dataset.rank = String(entry.rank);
      card.append(el('span', 'podium__rank', `#${entry.rank}`));
      card.append(avatarNode(entry, 'podium__avatar'));
      const body = el('div', 'podium__body');
      body.append(el('h3', 'podium__name', entry.name));
      body.append(el('div', 'podium__level', `SZINT ${entry.level}`));
      const metrics = metricNodes(entry);
      if (metrics.hasAny) {
        const meta = el('div', 'podium__meta');
        meta.append(metrics.messages, metrics.voice);
        body.append(meta);
      }
      card.append(body);
      podium.append(card);
    }
    return podium;
  }

  function renderRow(entry) {
    const row = el('div', 'row');
    row.append(el('span', 'row__rank', String(entry.rank)));
    row.append(avatarNode(entry, 'row__avatar'));
    row.append(el('span', 'row__name', entry.name));
    const metrics = metricNodes(entry, 'metric row__metric');
    row.append(metrics.messages, metrics.voice);
    row.append(el('span', 'row__level', `SZINT ${entry.level}`));
    return row;
  }

  function renderBoard(list) {
    const board = $('[data-board]');
    const entries = (Array.isArray(list) ? list : [])
      .filter((entry) => entry && typeof entry.name === 'string' && isFiniteNumber(entry.rank) && isFiniteNumber(entry.level))
      .slice(0, 10);
    if (!entries.length) return;
    const podium = renderPodium(entries.slice(0, 3));
    const rows = entries.slice(3).map(renderRow);
    // Beúszás: a dobogó és a sorok egymás után érkeznek.
    [podium, ...rows].forEach((node, index) => {
      node.setAttribute('data-reveal', '');
      node.style.setProperty('--i', String(index));
    });
    board.replaceChildren(podium, ...rows);
    observeReveal([podium, ...rows]);
  }

  // --- Élő számok és mérföldkő ----------------------------------------------------------------------

  function renderMilestone(members) {
    const section = $('[data-milestone]');
    if (!isFiniteNumber(members) || members <= 0) return;
    const target = (Math.floor(members / MILESTONE_STEP) + 1) * MILESTONE_STEP;
    const missing = target - members;
    const percent = Math.min(100, (members / target) * 100);
    $$('[data-target-phrase]').forEach((node) => {
      node.textContent = `${huArticle(target)} ${formatNumber(target)}`;
    });
    const missingNode = $('[data-milestone-missing]');
    const bar = $('[data-milestone-bar]');
    const fill = $('[data-milestone-fill]');
    bar.setAttribute('aria-valuenow', String(Math.round(percent)));
    fill.style.setProperty('--bar-full', `${(100 / percent) * 100}%`);
    const wasHidden = section.hidden;
    section.hidden = false;
    const apply = () => {
      countTo(missingNode, missing);
      fill.style.width = `${percent}%`;
    };
    if (wasHidden) {
      // Akkor töltődik fel, amikor a látogató odagörget.
      onceVisible(section, apply);
    } else {
      apply();
    }
  }

  function renderLive(generatedAt) {
    const badge = $('[data-live]');
    const live = isFiniteNumber(generatedAt) && Date.now() - generatedAt < STALE_AFTER_MS;
    badge.hidden = !live;
  }

  let lastGeneratedAt = null;

  function render(data) {
    const stats = data?.stats ?? {};
    for (const node of $$('[data-stat]')) {
      countTo(node, stats[node.dataset.stat]);
    }
    const phrase = $('[data-members-phrase]');
    if (phrase && isFiniteNumber(stats.members)) {
      phrase.replaceChildren(document.createTextNode(`${huArticle(stats.members)} `), el('b', '', formatNumber(stats.members)));
    }
    renderLive(data?.generatedAt);
    renderMilestone(stats.members);
    renderBoard(data?.topLevels);
  }

  async function load() {
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || data.empty) return;
      if (data.generatedAt === lastGeneratedAt) {
        renderLive(data.generatedAt);
        return;
      }
      lastGeneratedAt = data.generatedAt;
      render(data);
    } catch {
      // Hálózati hiba: marad a korábbi állapot, a következő körben újra próbáljuk.
    }
  }

  // --- Beúszás görgetésre -----------------------------------------------------------------------------

  const revealObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver((items) => {
      for (const item of items) {
        if (!item.isIntersecting) continue;
        item.target.classList.add('is-visible');
        revealObserver.unobserve(item.target);
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' })
    : null;

  function observeReveal(nodes) {
    for (const node of nodes) {
      if (!revealObserver || reducedMotion) {
        node.classList.add('is-visible');
      } else {
        revealObserver.observe(node);
      }
    }
  }

  function onceVisible(node, callback) {
    if (!('IntersectionObserver' in window)) {
      callback();
      return;
    }
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) {
        observer.disconnect();
        callback();
      }
    }, { threshold: 0.3 });
    observer.observe(node);
  }

  function setupReveal() {
    // Egy rácson belül a testvérek egymás után (kis késleltetéssel) érkeznek.
    for (const node of $$('[data-reveal]')) {
      const siblings = Array.from(node.parentElement.children).filter((child) => child.hasAttribute('data-reveal'));
      node.style.setProperty('--i', String(Math.max(0, siblings.indexOf(node))));
    }
    observeReveal($$('[data-reveal]'));
  }

  // --- Hero: térhatás, görgetés ---------------------------------------------------------------------

  function setupParallax() {
    const hero = $('[data-hero]');
    const scene = $('.hero__scene', hero);
    const content = $('.hero__content', hero);
    for (const layer of $$('[data-depth]', hero)) {
      layer.style.setProperty('--d', layer.dataset.depth);
    }
    if (reducedMotion) return;

    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let frame = null;
    const tick = () => {
      x += (targetX - x) * 0.08;
      y += (targetY - y) * 0.08;
      hero.style.setProperty('--px', x.toFixed(4));
      hero.style.setProperty('--py', y.toFixed(4));
      frame = Math.abs(targetX - x) + Math.abs(targetY - y) > 0.001 ? requestAnimationFrame(tick) : null;
    };
    if (finePointer) {
      hero.addEventListener('pointermove', (event) => {
        const rect = hero.getBoundingClientRect();
        targetX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        targetY = ((event.clientY - rect.top) / rect.height) * 2 - 1;
        frame ??= requestAnimationFrame(tick);
      });
      hero.addEventListener('pointerleave', () => {
        targetX = 0;
        targetY = 0;
        frame ??= requestAnimationFrame(tick);
      });
    }

    // Görgetéskor a jelenet lassabban mozdul; széles kijelzőn a szöveg is lemarad és elhalványul. Mobilon a szöveg
    // a jelenet alatt van, ott olvasás közben nem tűnhet el.
    const wide = window.matchMedia('(min-width: 761px)');
    let scrollFrame = null;
    const onScroll = () => {
      scrollFrame = null;
      const offset = Math.min(window.scrollY, hero.offsetHeight);
      scene.style.transform = `translate3d(0, ${offset * 0.3}px, 0)`;
      content.style.transform = wide.matches ? `translate3d(0, ${offset * 0.18}px, 0)` : '';
      content.style.opacity = wide.matches ? String(Math.max(0, 1 - offset / (hero.offsetHeight * 0.7))) : '';
    };
    window.addEventListener('scroll', () => {
      scrollFrame ??= requestAnimationFrame(onScroll);
    }, { passive: true });
  }

  // --- Hero: parázs, szikrák, villámok ----------------------------------------------------------------

  function setupEffects() {
    const canvas = $('[data-fx]');
    const hero = $('[data-hero]');
    const flash = $('.hero__flash');
    if (!canvas || reducedMotion) return;
    const ctx = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    let dpr = 1;
    let running = false;
    let visible = true;
    let last = 0;
    let nextBolt = 2500;
    let bolt = null;
    const particles = [];

    // Lövöldözés: a T mesterlövész ritkán, nagyot lő; a CT rövid sorozatokat. A torkolat helyét az ügynök képéből
    // számoljuk (a kép arányai: fx, fy), így a parallax és a lebegés közben is a csőnél villan.
    const scene = $('.hero__scene', hero);
    const AGENTS = { t: $('.hero__agent--t', hero), ct: $('.hero__agent--ct', hero) };
    const GUNS = {
      // A torkolat helye és a cső iránya a saját SVG-rajzokból számolva (a CT tükrözve áll, ezért fx = 1 - 0.867).
      t: { fx: 0.907, fy: 0.468, angle: (-40 * Math.PI) / 180, color: '#ffc36b', glow: '#ff7a18', power: 1 },
      ct: { fx: 0.133, fy: 0.493, angle: (-140 * Math.PI) / 180, color: '#bfe6ff', glow: '#4fa8ff', power: 0.6 },
    };
    const flashes = [];
    const tracers = [];
    const sparks = [];
    let nextTShot = 3600;
    let nextCtBurst = 5400;
    let ctShotsLeft = 0;
    let ctShotGap = 0;
    let shake = 0;

    // Előre rajzolt, elmosott fénypöttyök színenként (gyorsabb, mint képkockánként árnyékot számolni).
    const sprites = new Map();
    function sprite(color) {
      if (sprites.has(color)) return sprites.get(color);
      const size = 64;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      gradient.addColorStop(0, '#ffffff');
      gradient.addColorStop(0.18, color);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gradient;
      g.fillRect(0, 0, size, size);
      sprites.set(color, c);
      return c;
    }

    // Apró, éles részecskék (nem elmosott „bokeh” pöttyök): a parázs pislákol, a szikra rövid fénycsík.
    const KINDS = {
      ember: { colors: ['#ffb347', '#ff7a18', '#ffd27f', '#ff5a1f'], speed: [40, 110], size: [1.1, 2.6], life: [2.5, 5], sway: 30 },
      spark: { colors: ['#7fd4ff', '#4fa8ff', '#d6f0ff', '#a78bfa'], speed: [90, 190], size: [1, 2.2], life: [1, 2.4], sway: 70 },
      mote: { colors: ['#ff6ad5', '#c792ff'], speed: [15, 35], size: [1, 2], life: [4, 7], sway: 18 },
    };
    const rand = (min, max) => min + Math.random() * (max - min);

    function spawn(kind) {
      const def = KINDS[kind];
      let x;
      if (kind === 'ember') x = rand(0, width * 0.42);
      else if (kind === 'spark') x = rand(width * 0.58, width);
      else x = rand(width * 0.3, width * 0.7);
      const life = rand(...def.life);
      particles.push({
        kind,
        x,
        y: rand(height * 0.55, height * 1.05),
        vy: -rand(...def.speed),
        vx: rand(-15, 15),
        size: rand(...def.size),
        color: def.colors[Math.floor(Math.random() * def.colors.length)],
        life,
        age: 0,
        phase: rand(0, Math.PI * 2),
        sway: def.sway,
      });
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // Villám a jobb (energia) oldalon: középpont-eltolásos vonal ágakkal, néhány képkockán át villogva.
    function makeBolt() {
      const startX = rand(width * 0.68, width * 0.95);
      const endX = startX + rand(-width * 0.15, width * 0.05);
      const build = (x0, y0, x1, y1, spread) => {
        let points = [[x0, y0], [x1, y1]];
        let displacement = spread;
        for (let pass = 0; pass < 6; pass += 1) {
          const next = [points[0]];
          for (let i = 1; i < points.length; i += 1) {
            const [ax, ay] = points[i - 1];
            const [bx, by] = points[i];
            next.push([(ax + bx) / 2 + rand(-displacement, displacement), (ay + by) / 2], [bx, by]);
          }
          points = next;
          displacement *= 0.55;
        }
        return points;
      };
      const main = build(startX, -10, endX, rand(height * 0.45, height * 0.8), width * 0.05);
      const branches = [];
      for (let i = 0; i < 2; i += 1) {
        const [bx, by] = main[Math.floor(rand(0.3, 0.7) * main.length)];
        branches.push(build(bx, by, bx + rand(-120, 80), by + rand(60, 180), 30));
      }
      return { paths: [main, ...branches], age: 0, duration: 0.42 };
    }

    function drawBolt(paths, alpha) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      paths.forEach((points, index) => {
        const widthScale = index === 0 ? 1 : 0.55;
        for (const [lineWidth, color, blur] of [[8, 'rgba(90,170,255,0.35)', 18], [3, 'rgba(160,210,255,0.8)', 6], [1.4, '#ffffff', 0]]) {
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lineWidth * widthScale;
          ctx.strokeStyle = color;
          ctx.shadowColor = '#6cc4ff';
          ctx.shadowBlur = blur;
          ctx.beginPath();
          points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
          ctx.stroke();
        }
      });
      ctx.restore();
    }

    function fire(key) {
      const gun = GUNS[key];
      const agent = AGENTS[key];
      if (!agent) return;
      const a = agent.getBoundingClientRect();
      const c = canvas.getBoundingClientRect();
      const x = a.left - c.left + a.width * gun.fx;
      const y = a.top - c.top + a.height * gun.fy;
      // Ha a cső kilóg a képből (keskeny kijelző), nincs mit villantani.
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) return;
      const dx = Math.cos(gun.angle);
      const dy = Math.sin(gun.angle);
      flashes.push({
        x, y, gun, age: 0, duration: 0.1,
        spikes: Array.from({ length: 6 }, () => ({ angle: gun.angle + rand(-0.9, 0.9), length: rand(40, 110) * gun.power + 26 })),
      });
      tracers.push({ x0: x, y0: y, dx, dy, gun, travelled: 0, hit: false, dist: Math.min(width * 0.3, 440) * rand(0.8, 1.1) });
      if (!calm) shake = Math.max(shake, 7 * gun.power);
      window.dispatchEvent(new CustomEvent('cs2:shot', { detail: { x: c.left + x, y: c.top + y, side: key === 't' ? -1 : 1, power: gun.power } }));
      if (key === 'ct') {
        // Kidobott hüvely a závár tájáról.
        sparks.push({
          kind: 'casing', x: a.left - c.left + a.width * 0.69, y: a.top - c.top + a.height * 0.8,
          vx: rand(70, 150), vy: rand(-240, -140), g: 760, age: 0, life: rand(0.5, 0.8), color: '#e8c166',
        });
      }
    }

    function impact(tracer) {
      const x = tracer.x0 + tracer.dx * tracer.dist;
      const y = tracer.y0 + tracer.dy * tracer.dist;
      flashes.push({ x, y, gun: tracer.gun, hit: true, age: 0, duration: 0.16 });
      const back = Math.atan2(-tracer.dy, -tracer.dx);
      for (let i = 0; i < 12; i += 1) {
        const angle = back + rand(-1.1, 1.1);
        const speed = rand(160, 460);
        sparks.push({
          kind: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, g: 520,
          age: 0, life: rand(0.25, 0.55), color: i % 3 ? tracer.gun.color : '#ffffff',
        });
      }
    }

    // Lövések időzítése, rezgés és minden lövéssel kapcsolatos rajz. A canvas itt még „lighter” módban van.
    function updateShooting(dt) {
      nextTShot -= dt * 1000;
      if (nextTShot <= 0) {
        fire('t');
        nextTShot = rand(6500, 10500);
      }
      if (ctShotsLeft > 0) {
        ctShotGap -= dt * 1000;
        if (ctShotGap <= 0) {
          fire('ct');
          ctShotsLeft -= 1;
          ctShotGap = rand(80, 115);
        }
      } else {
        nextCtBurst -= dt * 1000;
        if (nextCtBurst <= 0) {
          ctShotsLeft = Math.floor(rand(3, 6));
          ctShotGap = 0;
          nextCtBurst = rand(5000, 9000);
        }
      }

      if (shake > 0.2) {
        scene.style.translate = `${rand(-shake, shake).toFixed(1)}px ${rand(-shake, shake).toFixed(1)}px`;
        shake *= 1e-5 ** dt;
      } else if (shake !== 0) {
        shake = 0;
        scene.style.translate = '';
      }

      ctx.lineCap = 'round';
      for (let i = tracers.length - 1; i >= 0; i -= 1) {
        const t = tracers[i];
        t.travelled += 2600 * dt;
        const head = Math.min(t.travelled, t.dist);
        const tail = Math.max(0, t.travelled - 170);
        if (!t.hit && t.travelled >= t.dist) {
          t.hit = true;
          impact(t);
        }
        if (tail >= t.dist) {
          tracers.splice(i, 1);
          continue;
        }
        const hx = t.x0 + t.dx * head;
        const hy = t.y0 + t.dy * head;
        const tx = t.x0 + t.dx * Math.min(tail, head);
        const ty = t.y0 + t.dy * Math.min(tail, head);
        const gradient = ctx.createLinearGradient(tx, ty, hx, hy);
        gradient.addColorStop(0, 'rgba(255,255,255,0)');
        gradient.addColorStop(1, t.gun.color);
        ctx.strokeStyle = gradient;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(hx, hy);
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      for (let i = flashes.length - 1; i >= 0; i -= 1) {
        const f = flashes[i];
        f.age += dt;
        const t = f.age / f.duration;
        if (t >= 1) {
          flashes.splice(i, 1);
          continue;
        }
        const alpha = 1 - t;
        if (f.hit) {
          const size = 60 + 70 * t;
          ctx.globalAlpha = alpha * 0.85;
          ctx.drawImage(sprite(f.gun.glow), f.x - size / 2, f.y - size / 2, size, size);
          ctx.drawImage(sprite('#ffffff'), f.x - size / 5, f.y - size / 5, size / 2.5, size / 2.5);
          continue;
        }
        // Torkolattűz: nagy lágy fény, éles csillag a cső irányában és fehér mag.
        const glow = 300 * f.gun.power + 120;
        ctx.globalAlpha = alpha * 0.55;
        ctx.drawImage(sprite(f.gun.glow), f.x - glow / 2, f.y - glow / 2, glow, glow);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#fff4cf';
        for (const spike of f.spikes) {
          const length = spike.length * (1 - t * 0.4);
          const nx = Math.cos(spike.angle + Math.PI / 2) * 5;
          const ny = Math.sin(spike.angle + Math.PI / 2) * 5;
          ctx.beginPath();
          ctx.moveTo(f.x + nx, f.y + ny);
          ctx.lineTo(f.x + Math.cos(spike.angle) * length, f.y + Math.sin(spike.angle) * length);
          ctx.lineTo(f.x - nx, f.y - ny);
          ctx.fill();
        }
        const core = 100 * (1 - t * 0.5) * (0.6 + f.gun.power * 0.4);
        ctx.drawImage(sprite('#ffffff'), f.x - core / 2, f.y - core / 2, core, core);
      }

      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const p = sparks[i];
        p.age += dt;
        if (p.age >= p.life) {
          sparks.splice(i, 1);
          continue;
        }
        p.vy += p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
        if (p.kind === 'casing') {
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - 1.5, p.y - 2.5, 3, 5);
        } else {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function frame(now) {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      ctx.clearRect(0, 0, width, height);

      // Utánpótlás a terület arányában (kis kijelzőn kevesebb részecske).
      const budget = Math.min(170, Math.round((width * height) / 8500));
      while (particles.length < budget) {
        const roll = Math.random();
        spawn(roll < 0.5 ? 'ember' : roll < 0.88 ? 'spark' : 'mote');
      }

      ctx.globalCompositeOperation = 'lighter';
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life || p.y < -20) {
          particles.splice(i, 1);
          continue;
        }
        const t = p.age / p.life;
        // Parázs: lassú, kígyózó emelkedés; szikra: gyors, cikázó.
        const sway = Math.sin(p.phase + p.age * (p.kind === 'spark' ? 9 : 2.2)) * p.sway;
        const vx = p.vx + sway;
        p.x += vx * dt;
        p.y += p.vy * dt;
        const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
        const twinkle = p.kind === 'ember' ? 0.65 + 0.35 * Math.sin(p.age * 18 + p.phase) : 1;
        ctx.globalAlpha = Math.max(0, fade * twinkle);
        if (p.kind === 'spark') {
          // Csík a mozgás irányában (az elmúlt ~50 ms útja), a fején kis fénypont.
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - vx * 0.05, p.y - p.vy * 0.05);
          ctx.stroke();
        }
        const s = p.size * 3.6;
        ctx.drawImage(sprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;

      updateShooting(dt);

      nextBolt -= dt * 1000;
      if (!bolt && nextBolt <= 0) {
        bolt = makeBolt();
        nextBolt = rand(3500, 8000);
        window.dispatchEvent(new Event('cs2:bolt'));
        if (!calm) {
          flash.classList.remove('is-on');
          void flash.offsetWidth;
          flash.classList.add('is-on');
        }
      }
      if (bolt) {
        bolt.age += dt;
        const t = bolt.age / bolt.duration;
        // Kettős felvillanás, mint egy igazi villámnál.
        const alpha = t < 0.25 ? 1 : t < 0.4 ? 0.25 : t < 0.55 ? 0.9 : Math.max(0, 1 - (t - 0.55) / 0.45);
        drawBolt(bolt.paths, alpha);
        if (bolt.age >= bolt.duration) bolt = null;
      }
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

    const update = () => setRunning(visible && document.visibilityState === 'visible');
    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', update);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((items) => {
        visible = items[0].isIntersecting;
        update();
      }).observe(hero);
    }
    update();
  }

  // --- Apróságok ------------------------------------------------------------------------------------

  function setupRotator() {
    const rotator = $('[data-rotator]');
    if (!rotator) return;
    const words = $$('.rotator__word', rotator);
    let index = 0;
    // A doboz mindig az aktuális szó szélességére áll (különben a leghosszabb szó helyét tartaná) – mozgás nélkül is.
    const fit = () => {
      rotator.style.width = `${words[index].getBoundingClientRect().width}px`;
    };
    document.fonts?.ready.then(fit);
    fit();
    window.addEventListener('resize', fit);
    if (reducedMotion) return;
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const current = words[index];
      index = (index + 1) % words.length;
      const next = words[index];
      current.classList.remove('is-active');
      current.classList.add('is-leaving');
      next.classList.remove('is-leaving');
      next.classList.add('is-active');
      fit();
      setTimeout(() => current.classList.remove('is-leaving'), 600);
    }, 2400);
  }

  function setupTicker() {
    // A szalag kétszer tartalmazza a szavakat, így a -50%-os eltolás után észrevétlenül újrakezdődik.
    for (const track of $$('[data-ticker]')) {
      const items = Array.from(track.children);
      for (let copy = 0; copy < 3; copy += 1) {
        for (const item of items) track.append(item.cloneNode(true));
      }
    }
  }

  function setupTilt() {
    if (!finePointer || reducedMotion) return;
    for (const card of $$('[data-tilt]')) {
      card.addEventListener('pointermove', (event) => {
        const rect = card.getBoundingClientRect();
        const px = (event.clientX - rect.left) / rect.width;
        const py = (event.clientY - rect.top) / rect.height;
        card.style.setProperty('--gx', `${px * 100}%`);
        card.style.setProperty('--gy', `${py * 100}%`);
        card.style.transform = `perspective(900px) rotateX(${(0.5 - py) * 7}deg) rotateY(${(px - 0.5) * 9}deg) translateY(-4px)`;
      });
      card.addEventListener('pointerleave', () => {
        card.style.transform = '';
      });
    }
  }

  function setupCopy() {
    for (const button of $$('[data-copy]')) {
      const label = $('[data-copy-label]', button);
      const icon = $('[data-copy-icon] use', button);
      const original = label.textContent;
      let timer = null;
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
        } catch {
          return;
        }
        button.classList.add('is-copied');
        label.textContent = 'Kimásolva!';
        icon.setAttribute('href', '#i-check');
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove('is-copied');
          label.textContent = original;
          icon.setAttribute('href', '#i-copy');
        }, 2000);
      });
    }
  }

  function setupTopbar() {
    const topbar = $('.topbar');
    const logo = $('.hero__logo');
    const update = () => {
      topbar.classList.toggle('is-scrolled', window.scrollY > 24);
      topbar.classList.toggle('is-past-hero', !logo || logo.getBoundingClientRect().bottom < topbar.offsetHeight);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
  }

  // Módok: a panelek közül mindig egy nyitott; rámutatásra, fókuszra vagy koppintásra vált. Amíg a látogató nem nyúl
  // hozzá, magától is lépked a következőre.
  function setupModes() {
    const root = $('[data-modes]');
    if (!root) return;
    const panels = $$('.mode', root);
    let index = 0;
    let touched = false;
    let timer = null;
    const open = (next) => {
      index = next;
      panels.forEach((panel, i) => panel.classList.toggle('is-active', i === next));
    };
    panels.forEach((panel, i) => {
      const take = () => {
        touched = true;
        clearInterval(timer);
        open(i);
      };
      panel.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse') take();
      });
      panel.addEventListener('focus', take);
      panel.addEventListener('click', take);
    });
    if (reducedMotion) return;
    let inView = false;
    new IntersectionObserver((entries) => {
      inView = entries[0].isIntersecting;
    }).observe(root);
    timer = setInterval(() => {
      if (!touched && inView && document.visibilityState === 'visible') open((index + 1) % panels.length);
    }, 4200);
  }

  // Vékony előrehaladás-sáv az oldal tetején.
  function setupProgress() {
    const bar = $('[data-progress]');
    if (!bar) return;
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.setProperty('--p', max > 0 ? String(Math.min(1, window.scrollY / max)) : '0');
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
  }

  // Mutatót követő, színváltó fény (tűz a bal, energia a jobb oldalon) – csak egérrel.
  function setupCursorGlow() {
    const glow = $('[data-cursor]');
    if (!glow || !finePointer || reducedMotion) return;
    let x = 0;
    let y = 0;
    let tx = 0;
    let ty = 0;
    let frame = null;
    const tick = () => {
      x += (tx - x) * 0.14;
      y += (ty - y) * 0.14;
      glow.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : null;
    };
    window.addEventListener('pointermove', (event) => {
      tx = event.clientX;
      ty = event.clientY;
      glow.classList.add('is-on');
      glow.style.setProperty('--glow', tx < window.innerWidth / 2 ? 'rgba(255, 130, 50, 0.16)' : 'rgba(70, 150, 255, 0.17)');
      frame ??= requestAnimationFrame(tick);
    }, { passive: true });
    document.addEventListener('pointerleave', () => glow.classList.remove('is-on'));
  }

  // Mágneses gombok: a nagy gombok finoman a mutató felé húzódnak.
  function setupMagnet() {
    if (!finePointer || reducedMotion) return;
    for (const button of $$('.btn--big')) {
      button.addEventListener('pointermove', (event) => {
        const rect = button.getBoundingClientRect();
        const dx = (event.clientX - (rect.left + rect.width / 2)) / rect.width;
        const dy = (event.clientY - (rect.top + rect.height / 2)) / rect.height;
        button.style.translate = `${(dx * 12).toFixed(1)}px ${(dy * 8).toFixed(1)}px`;
      });
      button.addEventListener('pointerleave', () => {
        button.style.translate = '';
      });
    }
  }

  // Csökkentett mozgást kérő rendszeren a gomb megmutatja, hogy az animációk miért állnak, és bekapcsolja őket.
  function setupMotionToggle() {
    const button = $('[data-motion-toggle]');
    if (!button || !systemReduced) return;
    button.hidden = false;
    $('[data-motion-label]', button).textContent = motionOn ? 'Animációk kikapcsolása' : 'Animációk bekapcsolása';
    button.addEventListener('click', () => {
      try {
        sessionStorage.setItem(MOTION_KEY, motionOn ? 'off' : 'on');
      } catch {
        return;
      }
      window.location.reload();
    });
  }

  setupTicker();
  setupTopbar();
  setupMotionToggle();
  setupModes();
  setupProgress();
  setupCursorGlow();
  setupMagnet();
  setupReveal();
  setupParallax();
  setupEffects();
  setupRotator();
  setupTilt();
  setupCopy();
  load();
  // Csak látható fülön frissítünk; visszatéréskor azonnal.
  setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load();
  });
})();
