// A weboldal működése: élő adatok a botról (/api/stats), a hero görgetési áttűnése, a beúszások, a
// módválasztó és az apró animációk. A tagok nevei mindig textContent-ként kerülnek be. Az animációk alapból mindenkinél futnak; a „csökkentett
// mozgás” rendszerbeállításnál a villogás és a rázkódás kimarad, a láblécben pedig egy gombbal az összes animáció
// kikapcsolható (a választás a böngészőmunkamenetre szól). A mozgás-módot a boot.js állítja be a html elemen.
(() => {
  'use strict';

  // A bot 5 percenként tölti fel a pillanatképet, ezért 2 percenként bőven elég frissíteni: így fele annyi kérés megy a
  // szerverre (a Cloudflare ingyenes csomagjának napi keretét a sok egyidejű látogató is kevésbé fogyasztja).
  const REFRESH_MS = 120_000;
  // Visszatéréskor (fül váltás) csak akkor kérünk újra, ha az előző kérés óta legalább ennyi idő eltelt.
  const RETURN_REFRESH_MS = 60_000;
  const STALE_AFTER_MS = 15 * 60_000; // ennél régebbi adatnál nem „élő” a szám (pl. a bot épp újraindul)
  const MILESTONE_STEP = 500;
  const AVATAR_ORIGIN = 'https://cdn.discordapp.com/';
  const MOTION_KEY = 'cs2hun-motion';

  const root = document.documentElement;
  const reduced = root.dataset.motion === 'off';
  const calm = root.dataset.calm === 'on';

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  // --- Formázás ---------------------------------------------------------------------------------------

  // Szóközös ezres tagolás minden számnál (a hu-HU formázó a 4 jegyű számokat nem tagolja).
  // Törhetetlen szóközzel (U+00A0), hogy a szám sosem szakad két sorba („5 / 914”).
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

  // Névelő egy szám elé: „az”, ha a kiolvasása magánhangzóval kezdődik (öt…, ötven…, egy, ezer…), különben „a”.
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

  const easeOut = (t) => 1 - (1 - t) ** 4;

  // Szám animálása a megadott értékről a célra; visszaadja a leállító függvényt. A done a végén fut le (leállításkor nem).
  function tween(from, to, duration, apply, done) {
    if (reduced || from === to) {
      apply(to);
      done?.();
      return () => {};
    }
    let frame = 0;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      apply(from + (to - from) * easeOut(t));
      if (t < 1) frame = requestAnimationFrame(step);
      else done?.();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }

  // Egy szám a megadott érték szélességét foglalja el, bármi áll is benne. Kell, ha a szám sortördelődő szövegben áll:
  // a mérföldkő nagy címében széles képernyőn a „Még 95 tag” még egy sorba fért, a „Még 232” után a „tag” már a második
  // sorba került, így a szekció számolás közben 100 px-t nőtt, és a sáv meg az alatta lévő tartalom ugrott.
  // em-ben, hogy ablakméretezéskor a betűmérettel együtt változzon.
  function holdWidth(node, value) {
    releaseWidth(node);
    const shown = node.textContent;
    node.textContent = formatNumber(value);
    const width = node.getBoundingClientRect().width;
    const fontSize = parseFloat(getComputedStyle(node).fontSize);
    node.textContent = shown;
    if (!(width > 0 && fontSize > 0)) return;
    node.style.display = 'inline-block';
    node.style.width = `${width / fontSize}em`;
  }

  function releaseWidth(node) {
    node.style.width = '';
    node.style.display = '';
  }

  const countStops = new WeakMap();

  // Számláló-animáció egy elemen: az előző értéktől az újig (első alkalommal nulláról). Egy újabb érték leállítja a még
  // futó számolást (különben a régi a végén visszaírhatná a saját, elavult célértékét).
  // keepWidth: számolás közben a szám végig a végső értéke szélességét foglalja el (lásd holdWidth).
  function countTo(node, value, { keepWidth = false } = {}) {
    countStops.get(node)?.();
    if (keepWidth) releaseWidth(node);
    if (!isFiniteNumber(value)) {
      node.textContent = '–';
      return;
    }
    const from = Number(node.dataset.value ?? 0);
    node.dataset.value = String(value);
    if (keepWidth) holdWidth(node, value);
    const stop = tween(from, value, from === 0 ? 1600 : 700, (v) => {
      node.textContent = formatNumber(v);
    }, () => {
      if (keepWidth) releaseWidth(node);
    });
    countStops.set(node, () => {
      stop();
      if (keepWidth) releaseWidth(node);
    });
  }

  // --- Beúszás görgetésre ------------------------------------------------------------------------------

  const revealObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver((items) => {
      for (const item of items) {
        if (!item.isIntersecting) continue;
        item.target.classList.add('is-visible');
        revealObserver.unobserve(item.target);
      }
    }, { threshold: 0.14, rootMargin: '0px 0px -6% 0px' })
    : null;

  function observeReveal(nodes) {
    for (const node of nodes) {
      if (!revealObserver || reduced) node.classList.add('is-visible');
      else revealObserver.observe(node);
    }
  }

  function onceVisible(node, callback, threshold = 0.3) {
    if (!('IntersectionObserver' in window)) {
      callback();
      return;
    }
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) {
        observer.disconnect();
        callback();
      }
    }, { threshold });
    observer.observe(node);
  }

  // A címek szavanként „felcsúsznak”: a szavakat egy-egy maszkolt dobozba tesszük (a beágyazott elemeket megtartva).
  function splitWords(node, counter = { i: 0 }) {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const fragment = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            fragment.append(document.createTextNode(part));
            continue;
          }
          const outer = el('span', 'w');
          const inner = el('span', 'w__i', part);
          inner.style.setProperty('--wi', String(counter.i));
          counter.i += 1;
          outer.append(inner);
          fragment.append(outer);
        }
        child.replaceWith(fragment);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        splitWords(child, counter);
      }
    }
  }

  function setupReveal() {
    $$('[data-split]').forEach((node) => splitWords(node));
    // Egy rácson belül a testvérek egymás után érkeznek.
    for (const group of $$('.bento, .rules')) {
      $$('[data-reveal]', group).forEach((node, index) => node.style.setProperty('--d', `${(index % 3) * 0.09}s`));
    }
    observeReveal($$('[data-reveal]'));
  }

  // --- Adatok -----------------------------------------------------------------------------------------

  let lastKey = null;

  function renderStats(data) {
    const stats = data?.stats ?? {};
    for (const node of $$('[data-stat]')) {
      countTo(node, stats[node.dataset.stat]);
    }
    // A hero „N játékos online most” jelzése csak friss, valós számmal látszik (nem „– játékos online most”).
    root.classList.toggle('has-live', isFiniteNumber(stats.online));
    // A bemutatkozó szövegben a taglétszám kerekítve, de mindig igazat mondva: a következő ezres előtt „közel 6 000”,
    // egyébként lefelé kerekítve „több mint 6 100” (pontosan 6 100 tagnál is „több mint 6 000”).
    if (isFiniteNumber(stats.members) && stats.members >= 100) {
      $$('[data-members-round]').forEach((node) => { node.textContent = membersPhrase(stats.members); });
    }
  }

  function membersPhrase(members) {
    const nextThousand = Math.ceil(members / 1000) * 1000;
    if (nextThousand > members && nextThousand - members <= 250) return `közel ${formatNumber(nextThousand)}`;
    return `több mint ${formatNumber(Math.floor((members - 1) / 100) * 100)}`;
  }

  function render(data) {
    renderStats(data);
    renderMilestone(data?.stats?.members);
    renderBoard(data?.topLevels, data?.weekly);
  }

  let lastLoadAt = 0;

  async function load() {
    lastLoadAt = Date.now();
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || data.empty) return;
      // Ha a bot régóta nem küldött friss adatot (leállt, újraindul), az „online most” és a hangcsatorna száma nem
      // jelenik meg élőként; a taglétszám és a toplista régi adatból is igaz marad. A kort a szerver órájával mérjük.
      const generatedAt = typeof data.generatedAt === 'number' ? data.generatedAt : Date.parse(data.generatedAt);
      const serverNow = Date.parse(response.headers.get('date') ?? '') || Date.now();
      const stale = Number.isFinite(generatedAt) && serverNow - generatedAt > STALE_AFTER_MS;
      const key = `${data.generatedAt}|${stale}`;
      if (key === lastKey) return;
      lastKey = key;
      render(stale ? { ...data, stats: { ...data.stats, online: null, voiceNow: null } } : data);
    } catch {
      // Hálózati hiba: marad a korábbi állapot, a következő körben újra próbáljuk.
    }
  }

  // --- Felső sáv, szekció-követés, parallax --------------------------------------------------------------

  function setupTopbar() {
    const bar = $('[data-topbar]');
    const progress = $('[data-progress]');
    const heads = $$('.section__head[data-n]');
    const lastPar = new WeakMap();
    let ticking = false;
    const update = () => {
      ticking = false;
      // Előbb olvasunk, utána írunk: így képkockánként legfeljebb egy kényszerített elrendezés lesz (nem szekciónként egy).
      const y = window.scrollY;
      const vh = window.innerHeight;
      const max = document.documentElement.scrollHeight - vh;
      const pars = [];
      if (!reduced) {
        for (const head of heads) {
          const rect = head.getBoundingClientRect();
          if (rect.bottom < -200 || rect.top > vh + 200) continue;
          pars.push([head, Math.max(-1, Math.min(1, (rect.top + rect.height / 2 - vh / 2) / vh)).toFixed(3)]);
        }
      }
      bar?.classList.toggle('is-scrolled', y > 24);
      progress?.style.setProperty('--p', max > 0 ? Math.min(1, y / max).toFixed(4) : '0');
      for (const [head, value] of pars) {
        if (lastPar.get(head) === value) continue;
        lastPar.set(head, value);
        head.style.setProperty('--par', value);
      }
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  // A logó a főoldal tiszta címére (/) visz: a főoldalon belül újratöltés nélkül simán felgörget a tetejére,
  // és a címsorból is eltűnik az esetleges #horgony (pl. /#modok).
  function setupBrandLinks() {
    const onHome = location.pathname === '/' || location.pathname === '/index.html';
    if (!onHome) return;
    for (const link of $$('a.brand')) {
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
        // A fókusz is a lap elejére kerül, különben a következő Tab visszaugrana a láblécbe.
        const main = document.getElementById('top');
        if (main) {
          main.setAttribute('tabindex', '-1');
          main.focus({ preventScroll: true });
        }
        try {
          history.replaceState(null, '', `/${location.search}`);
        } catch {
          // Korlátozott környezet: a görgetés így is megtörtént.
        }
      });
    }
  }

  // A hero görgetéskor: a cím finoman felfelé úszik és elhalványul, az alsó sáv (szöveg, gombok, számok) is elhalványul;
  // a füst (hero-smoke.js) a helyén marad. A tulajdonságokat közvetlenül az elemeken állítjuk (nem öröklődő változóval),
  // így görgetéskor nem számolódik újra a hero minden eleme.
  function setupHero() {
    const hero = $('[data-hero]');
    if (!hero || reduced) return;
    const stage = $('[data-hero-stage]', hero);
    const ui = $('[data-hero-ui]', hero);
    let height = hero.offsetHeight;
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { height = hero.offsetHeight; }).observe(hero);
    let frame = 0;
    let last = -1;
    const render = () => {
      frame = 0;
      const p = Math.max(0, Math.min(1, window.scrollY / Math.max(1, height * 0.8)));
      if (p === last) return;
      last = p;
      if (stage) {
        stage.style.translate = `0 ${(p * -60).toFixed(1)}px`;
        stage.style.opacity = Math.max(0, 1 - p * 1.15).toFixed(3);
      }
      if (ui) ui.style.opacity = Math.max(0, 1 - p * 1.4).toFixed(3);
      const garland = hero.querySelector('.garland');
      if (garland) garland.style.opacity = Math.max(0, 1 - p * 1.4).toFixed(3);
    };
    window.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(render); }, { passive: true });
    render();
  }

  // A cím fénye: amikor az utolsó sor is beúszott, a cím megkapja az .is-lit osztályt (a maszk feloldódik, a betűk körül
  // fény gyúl; lásd styles.css). Kikapcsolt animációknál azonnal; tartalékként legkésőbb 2,5 mp múlva.
  function setupTitleLight() {
    const title = $('[data-smoke-title]');
    if (!title) return;
    const lines = $$('.hero__line > span', title);
    const last = lines[lines.length - 1];
    const light = () => title.classList.add('is-lit');
    if (reduced || !last) {
      light();
      return;
    }
    last.addEventListener('animationend', light, { once: true });
    setTimeout(light, 2500);
  }

  // A mágneses gombok kicsit a kurzor felé húzódnak.
  function setupMagnet() {
    if (reduced || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    for (const button of $$('.btn--lg, .btn--xl')) {
      button.addEventListener('pointermove', (event) => {
        const rect = button.getBoundingClientRect();
        const dx = (event.clientX - rect.left - rect.width / 2) / rect.width;
        const dy = (event.clientY - rect.top - rect.height / 2) / rect.height;
        button.style.translate = `${(dx * 8).toFixed(1)}px ${(dy * 6).toFixed(1)}px`;
      });
      button.addEventListener('pointerleave', () => { button.style.translate = ''; });
    }
  }

  // A szalag a görgetés sebességével felgyorsul, majd lassan visszaáll. Az animáció-objektumokat görgetési sorozatonként
  // egyszer kérjük le (a getAnimations() stílusfrissítést kényszerít, képkockánként hívva az egész oldalt újraszámoltatná).
  function setupTapeSpeed() {
    const tracks = $$('.tape__track');
    if (!tracks.length || reduced || typeof tracks[0].getAnimations !== 'function') return;
    let lastY = window.scrollY;
    let rate = 1;
    let target = 1;
    let frame = 0;
    let animations = null;
    let applied = 1;
    const apply = () => {
      if (!animations) animations = tracks.flatMap((track) => track.getAnimations());
      for (const animation of animations) animation.updatePlaybackRate(rate);
      applied = rate;
    };
    const step = () => {
      rate += (target - rate) * 0.14;
      target += (1 - target) * 0.05;
      if (Math.abs(rate - 1) < 0.02 && Math.abs(target - 1) < 0.02) {
        rate = 1;
        target = 1;
        apply();
        animations = null;
        frame = 0;
        return;
      }
      if (Math.abs(rate - applied) > 0.01) apply();
      frame = requestAnimationFrame(step);
    };
    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      const speed = Math.abs(y - lastY);
      lastY = y;
      target = Math.max(target, 1 + Math.min(8, speed / 12));
      if (!frame) frame = requestAnimationFrame(step);
    }, { passive: true });
  }

  function setupNavSpy() {
    if (!('IntersectionObserver' in window)) return;
    const links = new Map($$('.nav a[href^="#"]').map((a) => [a.getAttribute('href').slice(1), a]));
    const observer = new IntersectionObserver((items) => {
      for (const item of items) {
        const link = links.get(item.target.id);
        if (link) link.classList.toggle('is-current', item.isIntersecting);
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    for (const id of links.keys()) {
      const section = document.getElementById(id);
      if (section) observer.observe(section);
    }
  }

  // --- Szalag --------------------------------------------------------------------------------------------

  // Minden példány a saját szélességével csúszik balra, ezért a futó példány mögötti másolatoknak együtt legalább
  // a szalag szélességét ki kell tölteniük, különben a kör végén üres rés nyílik. A képernyő teljes szélességével
  // (és ráhagyással a még be nem töltött betűtípus miatt) számolunk, így az ablak felnagyításakor sem lesz rés.
  function setupTape() {
    for (const track of $$('[data-tape]')) {
      const band = track.parentElement;
      const width = track.offsetWidth;
      const need = Math.max(band.offsetWidth, (window.screen && window.screen.width || 0) * 1.12) * 1.25;
      const copies = width > 0 ? Math.min(6, Math.max(1, Math.ceil(need / width))) : 2;
      for (let i = 0; i < copies; i++) {
        const clone = track.cloneNode(true);
        clone.removeAttribute('data-tape');
        band.append(clone);
      }
      // A másolatok animációja később indulhat, mint az eredetié, így elcsúsznának tőle (rés vagy átfedés lenne
      // köztük). Ezért ha mind elindult, mindegyiket az eredeti ütemére állítjuk.
      if (typeof track.getAnimations === 'function') {
        const animations = $$('.tape__track', band).flatMap((item) => item.getAnimations());
        Promise.all(animations.map((animation) => animation.ready)).then(() => {
          const start = animations[0] && animations[0].startTime;
          if (start === null || start === undefined) return;
          for (const animation of animations) animation.startTime = start;
        }).catch(() => {});
      }
    }
  }

  // --- Mini-jelenetek: csak a látható kártyák animálnak ---------------------------------------------------

  const sceneTimers = new WeakMap();

  function startSceneExtras(scene) {
    const counter = $('[data-loop-count]', scene);
    if (!counter || reduced) return;
    const base = Number(counter.dataset.loopCount);
    const timers = [];
    let stop = () => {};
    const run = () => {
      counter.textContent = formatNumber(base);
      timers.push(setTimeout(() => {
        stop();
        stop = tween(base, base + 2500, 900, (v) => { counter.textContent = formatNumber(v); });
      }, 3100));
    };
    run();
    timers.push(setInterval(run, 6000));
    sceneTimers.set(scene, () => {
      timers.forEach((id) => { clearTimeout(id); clearInterval(id); });
      stop();
      counter.textContent = formatNumber(base);
    });
  }

  function setupScenes() {
    const nodes = $$('[data-scene], [data-modes]');
    if (!('IntersectionObserver' in window) || reduced) return;
    const observer = new IntersectionObserver((items) => {
      for (const item of items) {
        const target = item.target;
        if (item.isIntersecting) {
          target.classList.add('is-inview');
          if (target.hasAttribute('data-scene')) startSceneExtras(target);
        } else {
          target.classList.remove('is-inview');
          sceneTimers.get(target)?.();
          sceneTimers.delete(target);
        }
      }
    }, { threshold: 0.3 });
    nodes.forEach((node) => observer.observe(node));
  }

  function setupSpotlight() {
    if (!window.matchMedia('(hover: hover)').matches) return;
    document.addEventListener('pointermove', (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-spot]') : null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      target.style.setProperty('--my', `${event.clientY - rect.top}px`);
    }, { passive: true });
  }

  // --- Közös háttér a részek mögött -------------------------------------------------------------------------

  // A rögzített háttér (halvány füst + tűz- és jégfény) a hero kifutásával fokozatosan erősödik (így a hero alja és a
  // következő rész között nincs éles határ), görgetéskor pedig lassan úszik: a füst kicsit felfelé, a fények körbe. Csak
  // transform és opacity változik (nincs újrarajzolás); a méreteket csak átméretezéskor méri újra.
  function setupAmbient() {
    const ambient = $('[data-ambient]');
    if (!ambient || reduced) return;
    const [smoke, glow] = ambient.children;
    const hero = $('[data-hero]');
    const sway = calm ? 0.4 : 1;
    let heroEnd = 0;
    let maxScroll = 1;
    let viewport = window.innerHeight;
    let frame = 0;

    function measure() {
      viewport = window.innerHeight;
      heroEnd = hero ? hero.offsetTop + hero.offsetHeight : 0;
      maxScroll = Math.max(1, document.documentElement.scrollHeight - viewport);
    }

    function update() {
      frame = 0;
      const y = window.scrollY;
      // 0, amíg a hero alja a képernyő aljáig nem ér; teljes, mire a hero majdnem teljesen kifutott.
      const fade = Math.min(1, Math.max(0, (y - (heroEnd - viewport)) / (viewport * 0.85)));
      const p = y / maxScroll;
      ambient.style.opacity = fade.toFixed(3);
      smoke.style.transform = `translate3d(0, ${(-p * 7 * sway).toFixed(2)}%, 0) scale(1.06)`;
      glow.style.transform = `translate3d(${(Math.sin(p * Math.PI * 2) * 9 * sway).toFixed(2)}%, ${(Math.cos(p * Math.PI * 3) * 6 * sway).toFixed(2)}%, 0)`;
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    measure();
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', () => { measure(); schedule(); }, { passive: true });
    // Az oldal magassága a betöltés után is változhat (betűk, toplista, mérföldkő): ilyenkor újramérünk.
    if ('ResizeObserver' in window) new ResizeObserver(() => { measure(); schedule(); }).observe(document.body);
  }

  // --- Frissítések: telefonon oldalra húzható sor, lapozóval -------------------------------------------

  // Széles képernyőn a kártyák rácsban állnak (nincs mit lapozni, a lapozó rejtve marad); keskenyen egy sorban,
  // ott a lapozó mutatja, hányadik kártyánál tartasz, és a nyilakkal is léptethetsz.
  function setupUpdates() {
    const track = $('[data-upd-track]');
    const nav = $('[data-upd-nav]');
    if (!track || !nav) return;
    const cards = Array.from(track.children);
    const now = $('[data-upd-now]', nav);
    const bar = $('[data-upd-bar]', nav);
    const prev = $('[data-upd-prev]', nav);
    const next = $('[data-upd-next]', nav);
    const pad = (value) => String(value).padStart(2, '0');
    $('[data-upd-total]', nav).textContent = pad(cards.length);
    let index = 0;
    let frame = 0;

    const startEdge = () => track.getBoundingClientRect().left + (parseFloat(getComputedStyle(track).scrollPaddingLeft) || 0);

    function update() {
      frame = 0;
      const max = track.scrollWidth - track.clientWidth;
      const scrollable = max > 4;
      nav.hidden = !scrollable;
      if (!scrollable) return;
      // Az aktuális kártya az, amelyiknek a bal széle a legközelebb van a sor elejéhez (a sor végén az utolsó).
      const start = startEdge();
      let best = 0;
      let bestDistance = Infinity;
      cards.forEach((card, i) => {
        const distance = Math.abs(card.getBoundingClientRect().left - start);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      });
      if (track.scrollLeft >= max - 4) best = cards.length - 1;
      index = best;
      now.textContent = pad(index + 1);
      bar.style.transform = `scaleX(${(index + 1) / cards.length})`;
      prev.disabled = track.scrollLeft <= 4;
      next.disabled = track.scrollLeft >= max - 4;
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    function go(step) {
      const target = cards[Math.max(0, Math.min(cards.length - 1, index + step))];
      const left = track.scrollLeft + target.getBoundingClientRect().left - startEdge();
      track.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' });
    }

    prev.addEventListener('click', () => go(-1));
    next.addEventListener('click', () => go(1));
    track.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    update();
  }

  // --- Módválasztó ---------------------------------------------------------------------------------------

  const RATINGS = [3820, 7340, 12480, 17050, 22610, 27300, 31240];
  const FACEIT_ELO = [300, 640, 840, 980, 1120, 1280, 1440, 1640, 1880, 2250];
  const FACEIT_COLORS = ['#eeeeee', '#1ce400', '#1ce400', '#ffc800', '#ffc800', '#ffc800', '#ffc800', '#ff6309', '#ff6309', '#fe1f00'];

  function setupModes() {
    const modes = $('[data-modes]');
    if (!modes) return;
    const tabs = $$('.mode-tab', modes);
    const panels = $$('.mode-panel', modes);
    let index = 0;
    let demoTimer = 0;
    let stopTween = () => {};

    const stopDemo = () => {
      clearInterval(demoTimer);
      stopTween();
      demoTimer = 0;
    };

    const startDemo = (mode) => {
      stopDemo();
      if (reduced) return;
      if (mode === 'premier') {
        const chip = $('[data-rating]', modes);
        const value = $('[data-rating-value]', modes);
        const dots = $$('.rating__tiers i', modes);
        let step = 3;
        let current = RATINGS[step];
        const show = (v) => {
          const tier = Math.min(6, Math.floor(v / 5000));
          chip.className = `rating tier-${tier}`;
          value.textContent = formatNumber(v);
          dots.forEach((dot, i) => dot.classList.toggle('is-on', i <= tier));
        };
        show(current);
        demoTimer = setInterval(() => {
          step = (step + 1) % RATINGS.length;
          const target = RATINGS[step];
          stopTween();
          stopTween = tween(current, target, 1000, (v) => { show(v); current = v; });
        }, 1700);
      } else if (mode === 'faceit') {
        const wrap = $('[data-faceit]', modes);
        const level = $('[data-faceit-level]', modes);
        const elo = $('[data-faceit-elo]', modes);
        const fill = $('.fl__fill', modes);
        let lvl = 6;
        const show = (n) => {
          level.textContent = String(n + 1);
          elo.textContent = formatNumber(FACEIT_ELO[n]);
          wrap.style.setProperty('--lvl', FACEIT_COLORS[n]);
          fill.style.strokeDashoffset = String(100 - (n + 1) * 10);
        };
        show(lvl);
        demoTimer = setInterval(() => {
          lvl = (lvl + 1) % 10;
          show(lvl);
        }, 1300);
      }
    };

    const select = (next, { user = false } = {}) => {
      index = (next + tabs.length) % tabs.length;
      tabs.forEach((tab, i) => {
        const on = i === index;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
      });
      panels.forEach((panel, i) => {
        const on = i === index;
        panel.hidden = !on;
        panel.classList.toggle('is-active', on);
      });
      if (user) modes.classList.add('is-paused');
      startDemo(tabs[index].dataset.mode);
    };

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => select(i, { user: true }));
      tab.addEventListener('keydown', (event) => {
        const delta = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        if (delta === undefined) return;
        event.preventDefault();
        select(i + delta, { user: true });
        tabs[index].focus();
      });
    });

    // Magától is lapoz (a tab alatti sáv telik fel), amíg a látogató nem választ.
    modes.addEventListener('animationend', (event) => {
      if (event.animationName === 'mode-progress' && !modes.classList.contains('is-paused')) select(index + 1);
    });
    if (reduced) modes.classList.add('is-paused');

    new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) startDemo(tabs[index].dataset.mode);
      else stopDemo();
    }, { threshold: 0.2 }).observe(modes);
  }

  // --- Toplista (scoreboard) ------------------------------------------------------------------------------

  function iconNode(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  }

  function avatarNode(entry) {
    const url = typeof entry.avatarUrl === 'string' && entry.avatarUrl.startsWith(AVATAR_ORIGIN) ? entry.avatarUrl : null;
    const monogram = () => {
      // Az első látható karakter: a láthatatlan és formázó jeleket (pl. U+200B, U+202E) kihagyjuk, az emojit pedig nem vágjuk
      // ketté (a zászlókat és az összetett emojikat sem, ahol a böngésző tud karakterfürtöt bontani).
      const clean = (entry.name || '').replace(/[\p{Cf}\p{Z}\p{M}]/gu, '');
      const first = (typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('hu', { granularity: 'grapheme' }).segment(clean)[Symbol.iterator]().next().value?.segment
        : Array.from(clean)[0]) ?? '?';
      const fallback = el('span', 'avatar monogram', first.toUpperCase());
      fallback.setAttribute('aria-hidden', 'true');
      return fallback;
    };
    if (!url) return monogram();
    const img = el('img', 'avatar');
    img.src = url;
    img.alt = '';
    img.width = 42;
    img.height = 42;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(monogram()), { once: true });
    return img;
  }

  // Ikon + szám; a szó („üzenet”, „hangcsatornában”) képernyőolvasónak szól, a látható felirat a címkében (title) van.
  function metricNode(icon, text, label, className) {
    const node = el('span', className);
    if (text === null) return node;
    node.title = label;
    node.append(iconNode(icon), el('b', '', text), el('span', 'sr-only', label.slice(text.length)));
    return node;
  }

  // Egy sor. Az összesített nézetben a szint, a heti nézetekben a heti XP áll a jobb oldalon; a sáv a legjobbhoz mért.
  function renderRow(entry, index, max, view) {
    const weekly = view !== 'all';
    const row = el('div', `board-row board-row--${entry.rank}`);
    row.setAttribute('data-reveal', '');
    row.style.setProperty('--d', `${index * 0.06}s`);
    row.style.setProperty('--ri', String(index));

    row.append(el('span', 'board-row__rank', String(entry.rank)));

    const player = el('div', 'board-row__player');
    player.append(avatarNode(entry));
    const who = el('div', 'board-row__who');
    const top = el('div', 'board-row__top');
    top.append(el('span', 'board-row__name', entry.name));
    if (entry.rank === 1) {
      const mvp = el('span', 'mvp');
      mvp.append(iconNode('i-star'), el('span', 'mvp__text', view === 'last' ? 'Győztes' : 'MVP'));
      top.append(mvp);
    }
    who.append(top);

    const messages = isFiniteNumber(entry.messages) ? formatNumber(entry.messages) : null;
    const voice = isFiniteNumber(entry.voiceSeconds) ? formatDuration(entry.voiceSeconds) : null;
    if (messages !== null || voice !== null) {
      const meta = el('span', 'board-row__meta');
      if (messages !== null) meta.append(el('span', '', `${messages} üzenet`));
      if (voice !== null) meta.append(el('span', '', voice));
      who.append(meta);
    }
    player.append(who);
    row.append(player);

    row.append(
      metricNode('i-message', messages, `${messages} üzenet`, 'metric c-msg'),
      metricNode('i-headphones', voice, `${voice} hangcsatornában`, 'metric c-voice'),
    );

    const value = weekly ? entry.xp : entry.level;
    const level = el('div', weekly ? 'lvl lvl--xp c-level' : 'lvl c-level');
    const number = el('b');
    if (weekly) number.append(document.createTextNode(`+${formatNumber(entry.xp)}`), el('small', '', 'XP'));
    else number.append(el('small', '', 'SZINT'), document.createTextNode(String(entry.level)));
    const bar = el('i');
    bar.style.setProperty('--w', `${Math.max(6, (value / max) * 100).toFixed(1)}%`);
    level.append(number, bar);
    row.append(level);
    return row;
  }

  // --- Toplista: összesített, ez a hét, múlt hét ----------------------------------------------------------
  // A heti listát a bot a hét eleje (hétfő 00:00, magyar idő) óta szerzett XP szerint küldi. A fülek csak akkor jelennek
  // meg, ha a bot már küld heti adatot. A #heti-toplista címmel a heti nézet nyílik meg (eseményekhez megosztható link).

  const WEEK_HASH = '#heti-toplista';
  const BOARD_TIME_ZONE = 'Europe/Budapest';
  const boardDay = new Intl.DateTimeFormat('hu-HU', { timeZone: BOARD_TIME_ZONE, month: 'short', day: 'numeric' });
  const boardMoment = new Intl.DateTimeFormat('hu-HU', {
    timeZone: BOARD_TIME_ZONE, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const boardData = { all: [], week: null, last: null };
  let boardView = location.hash === WEEK_HASH ? 'week' : 'all';
  let boardKey = '';

  function validEntry(entry, field) {
    return entry && typeof entry.name === 'string' && isFiniteNumber(entry.rank) && isFiniteNumber(entry[field]);
  }

  function parsePeriod(period) {
    if (!period || !isFiniteNumber(period.start) || !isFiniteNumber(period.end) || !Array.isArray(period.top)) return null;
    return {
      start: period.start,
      end: period.end,
      measuredFrom: isFiniteNumber(period.measuredFrom) ? period.measuredFrom : period.start,
      top: period.top.filter((entry) => validEntry(entry, 'xp')).slice(0, 10),
    };
  }

  function renderBoard(list, weekly) {
    const all = (Array.isArray(list) ? list : []).filter((entry) => validEntry(entry, 'level')).slice(0, 10);
    if (all.length) boardData.all = all;
    const week = parsePeriod(weekly);
    if (week) {
      boardData.week = week;
      boardData.last = parsePeriod(weekly.lastWeek);
    }
    syncBoardTabs();
    drawBoard(false);
    renderBoardPeriod();
  }

  function boardTabs() {
    return $$('[data-board-view]').filter((tab) => !tab.hidden);
  }

  // A fülek láthatósága és kijelölése az adatok szerint (a „Múlt hét” csak lezárt hét után látszik).
  function syncBoardTabs() {
    const tabs = $('[data-board-tabs]');
    const board = $('[data-board]');
    if (!tabs || !board) return;
    const enabled = Boolean(boardData.week);
    tabs.hidden = !enabled;
    $('[data-board-bar]')?.classList.toggle('is-ready', enabled);
    $('[data-board-view="last"]').hidden = !boardData.last;
    if (boardView !== 'all' && !boardData[boardView]) boardView = 'all';
    for (const tab of $$('[data-board-view]')) {
      const selected = tab.dataset.boardView === boardView;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    if (enabled) {
      board.setAttribute('role', 'tabpanel');
      board.setAttribute('aria-labelledby', `board-tab-${boardView}`);
      board.tabIndex = 0;
    }
  }

  // A kiválasztott nézet sorai. Ha a lista nem változott, nem építjük újra (különben a sorok újra beúsznának);
  // fülváltáskor (animate) viszont az új sorok beúsznak.
  function drawBoard(animate) {
    const rowsHost = $('[data-board-rows]');
    if (!rowsHost) return;
    const view = boardView;
    const weekly = view !== 'all';
    const entries = weekly ? boardData[view]?.top ?? [] : boardData.all;
    if (!weekly && !entries.length) return;
    const key = JSON.stringify([view, entries.map((e) => [e.rank, e.name, e.level, e.xp, e.messages, e.voiceSeconds, e.avatarUrl])]);
    if (key === boardKey) return;
    const firstRender = boardKey === '';
    boardKey = key;
    $('[data-board]').classList.toggle('board--xp', weekly);
    const metric = $('[data-board-metric]');
    if (metric) metric.textContent = weekly ? 'Heti XP' : 'Szint';
    if (!entries.length) {
      rowsHost.replaceChildren(el('p', 'board__empty', view === 'last' ? 'A múlt héten senki nem szerzett XP-t.' : 'Ezen a héten még senki nem szerzett XP-t.'));
      return;
    }
    const max = Math.max(...entries.map((entry) => (weekly ? entry.xp : entry.level)), 1);
    const rows = entries.map((entry, index) => renderRow(entry, index, max, view));
    rowsHost.replaceChildren(...rows);
    if (firstRender) observeReveal(rows);
    else if (animate && !reduced) {
      void rowsHost.offsetWidth; // a kiinduló (beúszás előtti) állapot rögzítése, hogy legyen átmenet
      rows.forEach((row) => row.classList.add('is-visible'));
    } else rows.forEach((row) => row.classList.add('is-visible'));
  }

  function formatRemaining(ms) {
    const minutes = Math.max(1, Math.ceil(ms / 60_000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 1) return hours % 24 ? `${days} nap ${hours % 24} óra` : `${days} nap`;
    if (hours >= 1) return minutes % 60 ? `${hours} óra ${minutes % 60} perc` : `${hours} óra`;
    return `${minutes} perc`;
  }

  // Az időszak sora a fülek mellett: „okt. 19. – okt. 25. · zárás 4 nap 6 óra múlva” / „… · végeredmény”.
  function renderBoardPeriod() {
    const node = $('[data-board-period]');
    if (!node) return;
    const period = boardView === 'all' ? null : boardData[boardView];
    node.hidden = !period;
    if (!period) return;
    const parts = [`${boardDay.format(period.start)} – ${boardDay.format(period.end - 1)}`];
    // Az első héten (vagy hosszabb szünet után) a mérés a hét közben indult: ezt jelezzük.
    if (period.measuredFrom - period.start > 60_000) parts.push(`a mérés ${boardMoment.format(period.measuredFrom)}-kor indult`);
    const left = period.end - Date.now();
    if (boardView === 'last') parts.push('végeredmény');
    else if (left > 0) parts.push(`zárás ${formatRemaining(left)} múlva`);
    else parts.push('a hét lezárult, az új hamarosan indul');
    node.textContent = parts.join(' · ');
  }

  function selectBoardView(view, { focus = false } = {}) {
    if (view === boardView || (view !== 'all' && !boardData[view])) return;
    boardView = view;
    syncBoardTabs();
    drawBoard(true);
    renderBoardPeriod();
    if (focus) $(`[data-board-view="${view}"]`)?.focus();
    // A heti nézet címe megosztható; a görgetési helyzet nem változik.
    if (view === 'week' && location.hash !== WEEK_HASH) history.replaceState(null, '', WEEK_HASH);
    else if (view !== 'week' && location.hash === WEEK_HASH) history.replaceState(null, '', '#toplista');
  }

  function setupBoardTabs() {
    const tabs = $('[data-board-tabs]');
    if (!tabs) return;
    tabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-board-view]');
      if (tab) selectBoardView(tab.dataset.boardView);
    });
    // Nyilakkal a fülek között (a kijelölés a fókusszal együtt mozog), Home/End az elsőre/utolsóra.
    tabs.addEventListener('keydown', (event) => {
      const list = boardTabs();
      const current = list.indexOf(document.activeElement);
      if (current < 0) return;
      const moves = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: list.length - 1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      const next = list[(moves[event.key] + list.length) % list.length];
      selectBoardView(next.dataset.boardView, { focus: true });
    });
    window.addEventListener('hashchange', () => {
      if (location.hash === WEEK_HASH) selectBoardView('week');
    });
    // A hátralévő idő akkor is frissüljön, ha közben nem jön új adat.
    setInterval(() => { if (!document.hidden) renderBoardPeriod(); }, 30_000);
  }

  // --- Mérföldkő ------------------------------------------------------------------------------------------

  const SEGMENTS = 40;
  let milestoneLatest = null;
  let milestoneShown = false;
  let milestoneScheduled = false;

  function renderMilestone(members) {
    const section = $('[data-milestone]');
    if (!section || !isFiniteNumber(members) || members <= 0) return;
    // A cél a következő 500-as lépcső (5 982 tagnál a 6 000).
    const target = (Math.floor(members / MILESTONE_STEP) + 1) * MILESTONE_STEP;
    const missing = target - members;
    const percent = Math.min(100, (members / target) * 100);
    $$('[data-target-phrase]').forEach((node) => {
      node.textContent = `${huArticle(target)} ${formatNumber(target)}`;
    });
    const bar = $('[data-milestone-bar]');
    if (!bar.children.length) {
      for (let i = 0; i < SEGMENTS; i += 1) {
        const seg = el('i');
        seg.style.setProperty('--si', String(i));
        bar.append(seg);
      }
    }
    bar.setAttribute('aria-valuenow', String(Math.round(percent)));
    $('[data-milestone-now]').textContent = `${formatNumber(members)} tag`;
    $('[data-milestone-percent]').textContent = `${Math.round(percent)}%`;
    $('[data-milestone-goal]').textContent = formatNumber(target);
    const on = Math.max(1, Math.round((percent / 100) * SEGMENTS));
    const wasHidden = section.hidden;
    // A szekció az adatok megérkezésekor jelenik meg. Ha a látogató már lejjebb görgetett (vagy #horgonnyal érkezett), a
    // megjelenő blokk ne tolja el az olvasott tartalmat: a görgetést a blokk magasságával kiigazítjuk.
    const reference = section.nextElementSibling;
    const refBefore = wasHidden && reference ? reference.getBoundingClientRect().top : null;
    section.hidden = false;
    // Amíg a számlálás el nem indul, a helyén álló „–” is a végső szám helyét foglalja el: a cím már most úgy törik, ahogy a
    // végén, így a számlálás indulásakor sem ugrik. A betűtípus betöltődése után újramérjük (más betűvel más a szélesség).
    const missingNode = $('[data-milestone-missing]');
    if (!milestoneShown) {
      holdWidth(missingNode, missing);
      document.fonts?.ready.then(() => {
        if (!milestoneShown) holdWidth(missingNode, milestoneLatest.missing);
      });
    }
    if (refBefore !== null) {
      const shift = reference.getBoundingClientRect().top - refBefore;
      // Csak akkor, ha az olvasott tartalom (a következő szekció) a beszúrás alatt van, a látótér tetején vagy fölötte.
      if (shift > 0 && refBefore <= 120) window.scrollBy({ top: shift, behavior: 'instant' });
    }
    // A sáv csak odagörgetéskor töltődik fel; addig érkezhet frissebb adat is, ezért mindig a legutóbbit rajzoljuk ki.
    milestoneLatest = { missing, on };
    const apply = () => {
      milestoneShown = true;
      countTo(missingNode, milestoneLatest.missing, { keepWidth: true });
      $$('i', bar).forEach((seg, i) => seg.classList.toggle('is-on', i < milestoneLatest.on));
    };
    if (milestoneShown) apply();
    else if (!milestoneScheduled) {
      milestoneScheduled = true;
      onceVisible(section, apply, 0.35);
    }
  }

  // --- Meghívó másolása -------------------------------------------------------------------------------------

  function setupCopy() {
    for (const button of $$('[data-copy]')) {
      const label = $('[data-copy-label]', button);
      const icon = $('[data-copy-icon] use', button);
      let timer = 0;
      button.addEventListener('click', async () => {
        const text = button.dataset.copy;
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch {
          const area = el('textarea');
          area.value = text;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.append(area);
          area.select();
          try { ok = document.execCommand('copy'); } catch { ok = false; }
          area.remove();
        }
        if (label) label.textContent = ok ? 'Másolva!' : 'Nem sikerült';
        if (ok && icon) icon.setAttribute('href', '#i-check');
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (label) label.textContent = 'Link másolása';
          icon?.setAttribute('href', '#i-copy');
        }, 2200);
      });
    }
  }

  // --- Finálé: konfetti az ötödik helyen ----------------------------------------------------------------------

  function setupFinale() {
    const canvas = $('[data-confetti]');
    const join = $('[data-join]');
    if (!canvas || !join || reduced || calm) return;
    const ctx = canvas.getContext('2d');
    const colors = ['#ce3a46', '#ece6d6', '#3f8f5f', '#ffb41f', '#ffd25a'];
    const pieces = [];
    let frame = 0;
    let last = 0;
    let lastBurst = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
    };

    const tick = (now) => {
      const dt = Math.min(0.04, (now - last) / 1000 || 0.016);
      last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      for (let i = pieces.length - 1; i >= 0; i -= 1) {
        const p = pieces[i];
        p.age += dt;
        if (p.age > p.life) { pieces.splice(i, 1); continue; }
        p.vy += 900 * dt;
        p.vx *= 1 - 0.8 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, (p.life - p.age) * 2);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.age * 9 + p.spin)));
        ctx.restore();
      }
      frame = pieces.length ? requestAnimationFrame(tick) : 0;
    };

    const burst = () => {
      const now = performance.now();
      if (now - lastBurst < 1400) return;
      lastBurst = now;
      resize();
      const box = join.getBoundingClientRect();
      const host = canvas.getBoundingClientRect();
      const x = box.left - host.left + box.width / 2;
      const y = box.top - host.top + box.height / 2;
      for (let i = 0; i < 90; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 260 + Math.random() * 520;
        pieces.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 360,
          w: 6 + Math.random() * 7, h: 9 + Math.random() * 9, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 16,
          color: colors[(Math.random() * colors.length) | 0], age: 0, life: 1.3 + Math.random() * 1.1,
        });
      }
      if (!frame) { last = now; frame = requestAnimationFrame(tick); }
    };

    join.addEventListener('pointerenter', burst);
    join.addEventListener('focus', burst);
    window.addEventListener('resize', resize);
    resize();
  }

  // --- Animációk ki-/bekapcsolása ------------------------------------------------------------------------------

  function setupMotionToggle() {
    const button = $('[data-motion-toggle]');
    if (!button) return;
    const label = $('[data-motion-label]', button);
    if (label) label.textContent = reduced ? 'Animációk bekapcsolása' : 'Animációk kikapcsolása';
    button.addEventListener('click', () => {
      try {
        if (reduced) sessionStorage.removeItem(MOTION_KEY);
        else sessionStorage.setItem(MOTION_KEY, 'off');
      } catch {
        // Tiltott tárhely: az oldal újratöltése után is a mostani mód marad.
      }
      location.reload();
    });
    // Az SVG-s (SMIL) animációkat a CSS nem állítja le, ezért külön megállítjuk őket.
    if (reduced) {
      for (const svg of $$('svg')) {
        try { svg.pauseAnimations(); } catch { /* nem minden SVG támogatja */ }
      }
    }
  }

  // --- A bot bemutatója: a csevegőablakban a parancsok begépelődnek, és a bot válaszol ---------------------------

  function setupBotChat() {
    const chat = $('[data-chat]');
    if (!chat) return;
    const scenes = $$('.chat__reply', chat);
    const typed = $('[data-chat-typed]', chat);
    if (!scenes.length || !typed) return;
    const show = (index) => scenes.forEach((scene, i) => scene.classList.toggle('is-shown', i === index));
    // Kikapcsolt mozgásnál (és JS nélkül) az első válasz áll, nincs váltakozás.
    if (reduced || typeof IntersectionObserver === 'undefined') {
      show(0);
      typed.textContent = scenes[0].dataset.cmd ?? '';
      return;
    }

    let run = 0;
    let index = 0;
    // Igaz, ha a várakozás végén ugyanaz a futás van érvényben (különben megszakadt: a lap elhagyta a képernyőt).
    const wait = (ms, id) => new Promise((resolve) => setTimeout(() => resolve(id === run), ms));

    async function loop(id) {
      while (id === run) {
        const scene = scenes[index];
        show(-1);
        typed.textContent = '';
        if (!(await wait(450, id))) return;
        for (const char of scene.dataset.cmd ?? '') {
          typed.textContent += char;
          if (!(await wait(90, id))) return;
        }
        if (!(await wait(420, id))) return;
        typed.textContent = '';
        show(index);
        if (!(await wait(5400, id))) return;
        index = (index + 1) % scenes.length;
      }
    }

    new IntersectionObserver((items) => {
      run += 1;
      if (items.some((item) => item.isIntersecting)) loop(run);
    }, { threshold: 0.35 }).observe(chat);
  }

  // --- #Horgony a betöltés alatt ---------------------------------------------------------------------------
  // Ha a lapot #horgonnyal nyitják (pl. /#szabalyzat), a böngésző a betöltéskor a helyére görget, de az élő adatok (a
  // toplista sorai, a mérföldkő-blokk) utána érkeznek, és lejjebb tolják a célt. A cél a betöltés első pár másodpercében
  // a helyén marad; a guard azonnal leáll, ha a látogató görget, kattint vagy billentyűt nyom.
  function setupHashGuard() {
    let id = '';
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return; // hibás %-kódolású horgony (pl. /#100%): nincs ilyen cél
    }
    const target = id ? document.getElementById(id) : null;
    if (!target || typeof ResizeObserver === 'undefined') return;
    // Ahol a böngésző a célt megállítja: a gyökér scroll-padding-top-ja (a felső sáv alatt) + a cél scroll-margin-top-ja.
    const margin = (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(target).scrollMarginTop) || 0);
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'hashchange'];
    let observer = null;
    const stop = () => {
      observer?.disconnect();
      for (const type of inputs) window.removeEventListener(type, stop, true);
    };
    const realign = () => {
      const delta = target.getBoundingClientRect().top - margin;
      if (Math.abs(delta) > 2) window.scrollBy({ top: delta, behavior: 'instant' });
    };
    for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
    observer = new ResizeObserver(realign);
    observer.observe(document.body);
    setTimeout(stop, 4000);
  }

  // --- Évszakos díszítés (karácsony) ---------------------------------------------------------------------
  // A boot.js állítja be a html[data-season="xmas"] jelzőt (dec. 1. – jan. 6., vagy a ?xmas címmel). A sapkák és a színek
  // a season.css-ben vannak; itt az égősor és a feliratok készülnek.

  function setupSeason() {
    if (root.dataset.season !== 'xmas') return;

    // A finálé felett csak az évszakban jelenik meg egy rövid üdvözlet (egyébként nincs felirat a cím felett).
    const finaleTitle = $('#finale-title');
    if (finaleTitle) finaleTitle.before(el('p', 'kicker kicker--center', 'Boldog karácsonyt!'));
    const footerBottom = $('.footer__bottom');
    if (footerBottom) footerBottom.before(el('p', 'footer__season', 'Boldog karácsonyt és sikeres új évet kíván a CS2 Hungary csapata!'));

    const hero = $('[data-hero]');
    if (!hero) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const garland = el('div', 'garland');
    garland.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'garland__wire');
    const wire = document.createElementNS(SVG_NS, 'path');
    svg.append(wire);
    garland.append(svg);
    hero.append(garland);

    let bulbs = [];
    let builtFor = 0;

    const build = () => {
      const width = hero.clientWidth;
      if (!width || width === builtFor) return;
      builtFor = width;
      for (const bulb of bulbs) clearTimeout(bulb.timer);
      bulbs = [];
      $$('.bulb', garland).forEach((node) => node.remove());
      const swags = Math.max(2, Math.round(width / 300));
      const step = width / swags;
      const sag = Math.min(34, step * 0.13);
      const perSwag = Math.max(3, Math.round(step / 58));
      let path = '';
      let index = 0;
      for (let s = 0; s < swags; s += 1) {
        const x0 = s * step;
        const x1 = (s + 1) * step;
        path += `M${(x0 - 2).toFixed(1)} 2Q${((x0 + x1) / 2).toFixed(1)} ${(2 + sag * 2).toFixed(1)} ${(x1 + 2).toFixed(1)} 2`;
        for (let i = 0; i < perSwag; i += 1) {
          const t = (i + 0.5) / perSwag;
          const x = x0 + (x1 - x0) * t;
          const y = 2 + 4 * sag * t * (1 - t);
          const node = el('i', `bulb c${index % 4}`);
          node.style.left = `${x.toFixed(1)}px`;
          node.style.top = `${(y + 2).toFixed(1)}px`;
          node.style.setProperty('--d', `${(-((index * 0.83) % 3.4)).toFixed(2)}s`);
          node.style.setProperty('--t', `${(2.8 + (index % 5) * 0.45).toFixed(2)}s`);
          garland.append(node);
          bulbs.push({ node, x, y: y + 11, timer: 0 });
          index += 1;
        }
      }
      wire.setAttribute('d', path);
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(Math.ceil(sag + 6)));
      svg.setAttribute('viewBox', `0 0 ${width} ${Math.ceil(sag + 6)}`);
    };

    build();
    new ResizeObserver(build).observe(hero);
  }

  // --- Indítás -----------------------------------------------------------------------------------------

  function init() {
    // Hibakereső időmérés (csak ?debug címmel): melyik indítási lépés mennyi ideig tart.
    const timings = new URLSearchParams(location.search).has('debug') ? [] : null;
    const steps = [
      ['hashGuard', setupHashGuard], ['reveal', setupReveal], ['topbar', setupTopbar],
      ['brand', setupBrandLinks], ['hero', setupHero], ['ambient', setupAmbient], ['titleLight', setupTitleLight], ['magnet', setupMagnet], ['navSpy', setupNavSpy],
      ['tape', setupTape], ['tapeSpeed', setupTapeSpeed], ['scenes', setupScenes], ['updates', setupUpdates], ['spotlight', setupSpotlight],
      ['modes', setupModes], ['board', setupBoardTabs], ['copy', setupCopy], ['finale', setupFinale], ['motionToggle', setupMotionToggle],
      ['botChat', setupBotChat], ['season', setupSeason],
    ];
    for (const [name, step] of steps) {
      const started = performance.now();
      // Egy hibás lépés ne vigye magával a többit (és a tartalom se maradjon láthatatlan).
      try {
        step();
      } catch (error) {
        console.error(`app.js: ${name}`, error);
      }
      if (timings) timings.push([name, Math.round((performance.now() - started) * 10) / 10]);
    }
    if (timings) window.__initTimes = timings;
    root.dataset.ready = '1';
    // Élő adat csak ott kell, ahol van mit kirajzolni (a főoldalon); visszatéréskor azonnal frissül.
    if ($('[data-stat], [data-board-rows], [data-milestone], [data-members-round]')) {
      load();
      setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastLoadAt >= RETURN_REFRESH_MS) load();
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
