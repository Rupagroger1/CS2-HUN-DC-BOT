// A weboldal közös szkriptje (minden oldal betölti): felső sáv és teljes képernyős menü, egyszeri beúszások,
// animációkapcsoló, a főoldal kettéválásának billentyűi, a Community oldal bot-bemutatójának fülei, és ahol van mit
// kirajzolni, az élő adatok a bot pillanatképéből (/api/stats): a Discord számai, az 1v1 szerver állapota, címe és
// ELO-toplistája, valamint a Discord aktivitási toplistája. Minden név és szöveg textContent-ként kerül be.
// Akadásmentesség: görgetéskor csak egy osztály vált a felső sávon; animáció csak CSS-ből megy (transform/opacity).
(() => {
  'use strict';

  // A bot 5 percenként tölti fel a pillanatképet, ezért 2 percenként bőven elég frissíteni (a Cloudflare napi keretét
  // így a sok látogató is kevésbé fogyasztja). Fülváltáskor legfeljebb percenként kérünk újra.
  const REFRESH_MS = 120_000;
  const RETURN_REFRESH_MS = 60_000;
  // Ennél régebbi pillanatképnél nem „élő” a szám (pl. a bot épp újraindul).
  const STALE_AFTER_MS = 15 * 60_000;
  const AVATAR_ORIGIN = 'https://cdn.discordapp.com/';
  const MOTION_KEY = 'cs2hun-motion';
  // Csak ilyen alakú cím kerülhet a steam:// linkbe: host:port, IPv6 szögletes zárójelben.
  const ADDRESS_RE = /^(?:\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):\d{1,5}$/i;

  const root = document.documentElement;
  const reduced = root.dataset.motion === 'off';
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  // --- Segédfüggvények ------------------------------------------------------------------------------------

  // Szóközös ezres tagolás, törhetetlen szóközzel (a szám sosem szakad két sorba).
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

  function ago(timestamp, now) {
    const minutes = Math.max(0, Math.round((now - timestamp) / 60_000));
    if (minutes < 1) return 'az imént';
    if (minutes < 60) return `${minutes} perce`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} órája`;
    return `${Math.round(hours / 24)} napja`;
  }

  const isNum = (value) => typeof value === 'number' && Number.isFinite(value);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // --- Rangok (ugyanazok a határok, mint a játékszerver pluginjában: SkillGroupElo) ------------------------

  const TIER_LIMITS = [700, 750, 800, 850, 900, 950, 1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500];
  const TIERS = [
    ['Silver I', 'silver'], ['Silver II', 'silver'], ['Silver III', 'silver'], ['Silver IV', 'silver'],
    ['Silver Elite', 'silver'], ['Silver Elite Master', 'silver'],
    ['Gold Nova I', 'gold'], ['Gold Nova II', 'gold'], ['Gold Nova III', 'gold'], ['Gold Nova Master', 'gold'],
    ['Master Guardian I', 'mg'], ['Master Guardian II', 'mg'], ['Master Guardian Elite', 'mg'],
    ['Distinguished Master Guardian', 'mg'],
    ['Legendary Eagle', 'eagle'], ['Legendary Eagle Master', 'eagle'],
    ['Supreme Master First Class', 'smfc'], ['Global Elite', 'ge'],
  ];
  // Rövidebb nevek a szűk helyekre (toplista, kártya); a teljes név a title-ben.
  const SHORT = {
    'Distinguished Master Guardian': 'Distinguished MG',
    'Master Guardian Elite': 'MG Elite',
    'Master Guardian I': 'MG I',
    'Master Guardian II': 'MG II',
    'Legendary Eagle Master': 'LE Master',
    'Supreme Master First Class': 'Supreme',
  };

  function tierOf(elo) {
    const index = TIER_LIMITS.filter((limit) => elo >= limit).length;
    const [name, group] = TIERS[index];
    return { index, name, group, short: SHORT[name] ?? name };
  }

  function tierNode(elo, { short = true } = {}) {
    const tier = tierOf(elo);
    const node = el('span', `tier tier--${tier.group}`, short ? tier.short : tier.name);
    node.title = tier.name;
    return node;
  }

  // --- Felső sáv, menü --------------------------------------------------------------------------------------

  function setupTopbar() {
    const bar = $('[data-topbar]');
    if (!bar) return;
    let scrolled = null;
    const update = () => {
      const next = window.scrollY > 8;
      if (next === scrolled) return;
      scrolled = next;
      bar.classList.toggle('is-scrolled', next);
    };
    window.addEventListener('scroll', update, { passive: true });
    update();

    // Telefonon és tableten a menü teljes képernyős panel: nyitva a lap többi része nem érhető el (inert), a lap nem
    // görög, és a fókusz a menüben marad; Escape vagy egy link bezárja.
    const button = $('[data-menu]', bar);
    const nav = $('#site-nav');
    if (!button || !nav) return;
    const behind = [$('main'), $('.footer')].filter(Boolean);
    const setOpen = (open) => {
      bar.classList.toggle('is-open', open);
      root.classList.toggle('menu-open', open);
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', open ? 'Menü bezárása' : 'Menü');
      for (const node of behind) node.inert = open;
      if (open) $('a', nav)?.focus({ preventScroll: true });
    };
    button.addEventListener('click', () => setOpen(!bar.classList.contains('is-open')));
    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && bar.classList.contains('is-open')) {
        setOpen(false);
        button.focus();
      }
    });
    window.matchMedia('(min-width: 1024px)').addEventListener('change', (event) => {
      if (event.matches && bar.classList.contains('is-open')) setOpen(false);
    });
  }

  // A főoldal kettéválása. Az aktív oldalt (egérrel rámutatva vagy billentyűzetes fókusznál) a .split data-active
  // jelölése mondja meg a CSS-nek: ettől tolódik el a penge, és sötétül el a másik oldal. (Nem :has(:hover): az a penge
  // mozgása alatt minden képkockánál újraszámoltatta a stílust.) A ← és → billentyű a Community, illetve az 1v1 Arena
  // oldalra viszi a fókuszt; Enter nyitja meg.
  function setupSplit() {
    const split = $('[data-split]');
    if (!split) return;
    const setActive = (name) => {
      if (name) split.dataset.active = name;
      else delete split.dataset.active;
    };
    for (const side of $$('[data-side]', split)) {
      const name = side.dataset.side;
      side.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'touch') setActive(name);
      });
      side.addEventListener('pointerleave', () => {
        if (split.dataset.active === name) setActive(split.dataset.focus);
      });
      side.addEventListener('focus', () => {
        if (!side.matches(':focus-visible')) return;
        split.dataset.focus = name;
        setActive(name);
      });
      side.addEventListener('blur', () => {
        delete split.dataset.focus;
        if (split.dataset.active === name) setActive(null);
      });
    }
    const sides = { ArrowLeft: $('[data-side="community"]', split), ArrowRight: $('[data-side="arena"]', split) };
    document.addEventListener('keydown', (event) => {
      if (!(event.key in sides) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const active = document.activeElement;
      const free = !active || active === document.body || split.contains(active);
      if (!free || root.classList.contains('menu-open')) return;
      if (window.scrollY > split.offsetHeight / 2) return;
      event.preventDefault();
      sides[event.key]?.focus();
    });
  }

  // A logó a főoldalon újratöltés nélkül a lap tetejére visz, és a címsorból is eltűnik a #horgony.
  function setupBrandLinks() {
    const onHome = location.pathname === '/' || location.pathname === '/index.html';
    if (!onHome) return;
    for (const link of $$('a.brand')) {
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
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

  // Ha a cím #horgonnyal nyílik (pl. /#toplista), a később betöltődő tartalom (toplisták) elcsúsztatná a célt: amíg a
  // látogató nem görget, a célt a helyén tartjuk (legfeljebb 4 mp-ig).
  function setupHashGuard() {
    let id = '';
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    const target = id ? document.getElementById(id) : null;
    if (!target || typeof ResizeObserver === 'undefined') return;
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

  // --- Beúszás ------------------------------------------------------------------------------------------------
  // Egyszer, amikor az elem a képernyőre ér. Az egymás melletti elemek kis késéssel követik egymást (legfeljebb 4 lépés).

  let revealObserver = null;

  function observeReveal(nodes) {
    if (reduced || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('is-in'));
      return;
    }
    revealObserver ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        revealObserver.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    nodes.forEach((node) => revealObserver.observe(node));
  }

  function setupReveal() {
    const nodes = $$('[data-reveal]');
    const counters = new Map();
    for (const node of nodes) {
      const parent = node.parentElement;
      const index = counters.get(parent) ?? 0;
      counters.set(parent, index + 1);
      if (index) node.style.setProperty('--d', `${Math.min(index, 4) * 0.07}s`);
    }
    observeReveal(nodes);
  }

  // --- Animációkapcsoló (a láblécben; a választás a böngészőmunkamenetre szól) -------------------------------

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
  }

  // Évszakos díszítés (karácsony, a boot.js jelzi): üdvözlet a láblécben; a sapka a logón a season.css-ben van.
  function setupSeason() {
    if (root.dataset.season !== 'xmas') return;
    const bottom = $('.footer__bottom');
    if (bottom) bottom.before(el('p', 'footer__season', 'Boldog karácsonyt és sikeres új évet kíván a CS2 Hungary csapata!'));
  }

  // --- Discord számai -------------------------------------------------------------------------------------------

  function membersPhrase(members) {
    const nextThousand = Math.ceil(members / 1000) * 1000;
    if (nextThousand > members && nextThousand - members <= 250) return `közel ${formatNumber(nextThousand)}`;
    return `több mint ${formatNumber(Math.floor((members - 1) / 100) * 100)}`;
  }

  function renderStats(stats) {
    for (const node of $$('[data-stat]')) {
      const value = stats?.[node.dataset.stat];
      node.textContent = isNum(value) ? formatNumber(value) : '–';
    }
    if (isNum(stats?.members) && stats.members >= 100) {
      $$('[data-members-round]').forEach((node) => { node.textContent = membersPhrase(stats.members); });
    }
    // A főoldal Community-oldalán az óriás, körvonalas háttérszám (csak valódi adattal).
    for (const node of $$('[data-ghost-members]')) node.textContent = isNum(stats?.members) ? formatNumber(stats.members) : '';
  }

  // --- 1v1 szerver ---------------------------------------------------------------------------------------------

  const STATE_LABELS = { loading: 'Betöltés', soon: 'Hamarosan', online: 'Online', offline: 'Offline', unknown: 'Ismeretlen' };
  const STATE_NOTES = {
    soon: 'A szerver hamarosan indul. A Discordon szólunk, amint lehet csatlakozni.',
    online: 'Kattints a Csatlakozás gombra: a Steam megnyitja a játékot, és egyből a szerverre visz.',
    offline: 'A szerver most nem válaszol (újraindul vagy karbantartás van). Nézz vissza kicsit később.',
    unknown: 'Most nem tudjuk lekérdezni a szerver állapotát. A csatlakozás ettől még működhet.',
  };
  const wantsConnect = location.hash === '#csatlakozas';
  let arenaAddress = null;
  let launched = false;

  function renderSlots(host, players, max) {
    const total = isNum(max) && max > 0 ? Math.min(64, max) : 20;
    const filled = isNum(players) ? Math.max(0, Math.min(total, players)) : 0;
    if (host.children.length !== total) {
      host.replaceChildren(...Array.from({ length: total }, (_, index) => {
        const slot = el('i', 'slot');
        slot.style.setProperty('--n', `${(index * 0.025).toFixed(3)}s`);
        return slot;
      }));
      host.style.setProperty('--slots', String(total));
    }
    Array.from(host.children).forEach((slot, index) => slot.classList.toggle('is-on', index < filled));
  }

  function validTop(top) {
    return (Array.isArray(top) ? top : [])
      .filter((row) => row && typeof row.name === 'string' && isNum(row.rank) && isNum(row.elo))
      .slice(0, 10);
  }

  // Az első három a szerverkártyán.
  function renderTop3(host, rows) {
    if (!rows.length) {
      host.replaceChildren(el('li', 'mini-top__empty', 'Még senki sincs a toplistán: az kerül fel, akinek legalább 10 párbaja van.'));
      return;
    }
    host.replaceChildren(...rows.slice(0, 3).map((row) => {
      const li = el('li');
      li.append(
        el('span', 'mini-top__rank', String(row.rank)),
        el('span', 'mini-top__name', row.name),
        tierNode(row.elo),
        el('span', 'mini-top__elo', String(row.elo)),
      );
      return li;
    }));
  }

  // A teljes toplista (legfeljebb 10 sor): helyezés, név, rang, ELO – győzelem–vereség nélkül (a tulajdonos döntése).
  function renderBoardRows(host, rows, { short = true } = {}) {
    if (!rows.length) {
      host.replaceChildren(el('li', 'lb__empty', 'Még senki sincs a toplistán: az kerül fel, akinek legalább 10 párbaja van.'));
      return;
    }
    host.replaceChildren(...rows.map((row) => {
      const li = el('li', `lb-row lb-row--${row.rank}`);
      li.append(
        el('span', 'lb-row__rank', String(row.rank)),
        el('span', 'lb-row__name', row.name),
        tierNode(row.elo, { short }),
        el('span', 'lb-row__elo', String(row.elo)),
      );
      return li;
    }));
  }

  // A rangsávon az első helyezett jelölője.
  function renderLeaderPin(rows) {
    const pin = $('[data-tier-leader]');
    if (!pin) return;
    const leader = rows[0];
    if (!leader) {
      pin.hidden = true;
      return;
    }
    const tier = tierOf(leader.elo);
    pin.textContent = `1. ${leader.name} · ${leader.elo}`;
    pin.title = `${leader.name}: ${tier.name}`;
    pin.style.setProperty('--at', String(tier.index + 0.5));
    pin.hidden = false;
  }

  function setConnectLinks(address) {
    for (const link of $$('[data-connect]')) {
      if (address) {
        link.href = `steam://connect/${address}`;
        link.removeAttribute('rel');
      }
    }
  }

  function renderArena(arena, now, stale) {
    const boxes = $$('[data-arena]');
    const hasAddress = arena && typeof arena.address === 'string' && ADDRESS_RE.test(arena.address);
    let state = 'soon';
    if (hasAddress) state = stale ? 'unknown' : ({ online: 'online', offline: 'offline' }[arena.state] ?? 'unknown');
    const online = state === 'online';
    arenaAddress = hasAddress ? arena.address : null;
    const rows = hasAddress ? validTop(arena.top) : [];
    const players = online && isNum(arena.players) ? arena.players : null;
    const max = online && isNum(arena.maxPlayers) ? arena.maxPlayers : null;

    for (const box of boxes) {
      box.dataset.state = state;
      const part = (name) => $(`[data-arena-${name}]`, box);
      const badge = part('badge');
      if (badge) badge.textContent = STATE_LABELS[state];
      const name = part('name');
      if (name && online && arena.name) name.textContent = arena.name;
      const map = part('map');
      if (map) map.textContent = online && arena.map ? arena.map : '–';
      const count = part('players');
      if (count) count.textContent = players !== null && max !== null ? `${players} / ${max}` : '– / –';
      const slots = part('slots');
      if (slots) renderSlots(slots, players, max);
      const note = part('note');
      if (note) note.textContent = STATE_NOTES[state];
      const updated = part('updated');
      if (updated) {
        if (state === 'offline' && isNum(arena?.lastOnlineAt)) updated.textContent = `Utoljára elérhető: ${ago(arena.lastOnlineAt, now)}`;
        else if (hasAddress && isNum(arena.checkedAt)) updated.textContent = `Frissítve: ${ago(arena.checkedAt, now)}`;
        else updated.textContent = '';
      }
    }

    for (const node of $$('[data-arena-address]')) node.textContent = arenaAddress ? `connect ${arenaAddress}` : '–';
    for (const node of $$('[data-arena-ip]')) node.textContent = arenaAddress ?? 'Még nincs beállítva';
    for (const button of $$('[data-arena-copy]')) button.hidden = !arenaAddress;
    for (const link of $$('[data-connect-optional]')) link.hidden = !hasAddress;
    for (const node of $$('[data-arena-now]')) node.textContent = players !== null && max !== null ? `${players} / ${max}` : '–';
    for (const host of $$('[data-arena-top3]')) renderTop3(host, rows);
    for (const host of $$('[data-arena-rows]')) renderBoardRows(host, rows, { short: host.dataset.arenaRows !== 'full' });
    renderLeaderPin(rows);

    // Amíg a szerver nincs beállítva, a „Csatlakozás” a Discordra visz.
    if (hasAddress) setConnectLinks(arenaAddress);
    else for (const link of $$('[data-connect]')) link.href = '/discord';
    for (const label of $$('[data-arena-connect-label]')) {
      label.textContent = hasAddress ? 'Csatlakozás a szerverhez' : 'Csatlakozom a Discordhoz';
    }

    // A Discord „Csatlakozás” gombjáról érkezve (/1v1#csatlakozas) egyszer magától is megnyitjuk a Steamet, de csak ha a
    // szerver biztosan elérhető.
    if (wantsConnect && online && !launched) {
      launched = true;
      window.location.href = `steam://connect/${arenaAddress}`;
    }
  }

  // Ha a pillanatkép nem érhető el (pl. a Cloudflare épp nem futtatja a függvényeket), a dobozok ne maradjanak
  // „Betöltés” állapotban.
  function markArenaUnavailable() {
    for (const box of $$('[data-arena]')) {
      if (box.dataset.state !== 'loading') continue;
      box.dataset.state = 'unknown';
      const badge = $('[data-arena-badge]', box);
      if (badge) badge.textContent = STATE_LABELS.unknown;
      const note = $('[data-arena-note]', box);
      if (note) note.textContent = STATE_NOTES.unknown;
    }
    for (const host of $$('[data-arena-top3]')) {
      if ($('.mini-top__empty', host)) host.replaceChildren(el('li', 'mini-top__empty', 'A toplista most nem érhető el.'));
    }
    for (const node of $$('[data-arena-ip]')) {
      if (node.textContent === '–') node.textContent = 'Most nem érhető el';
    }
    for (const host of $$('[data-arena-rows]')) {
      if ($('.lb__empty', host)) host.replaceChildren(el('li', 'lb__empty', 'A toplista most nem érhető el, nézz vissza kicsit később.'));
    }
  }

  // Másolás egy kattintással: data-arena-copy="ip" a szerver címét (IP:port), az üres data-arena-copy a konzolparancsot
  // („connect IP:port”) másolja.
  function setupCopy() {
    for (const button of $$('[data-arena-copy]')) {
      const label = $('[data-arena-copy-label]', button);
      const original = label?.textContent ?? '';
      const ipOnly = button.dataset.arenaCopy === 'ip';
      let timer = 0;
      button.addEventListener('click', async () => {
        if (!arenaAddress) return;
        const text = ipOnly ? arenaAddress : `connect ${arenaAddress}`;
        let ok = true;
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          ok = false;
        }
        button.classList.toggle('is-copied', ok);
        if (label) label.textContent = ok ? 'Másolva!' : 'Jelöld ki';
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove('is-copied');
          if (label) label.textContent = original;
        }, 2500);
      });
    }
  }

  // --- Aktivitási toplista (Discord): összesített, ez a hét, múlt hét --------------------------------------------
  // A heti listát a bot a hét eleje (hétfő 00:00, magyar idő) óta szerzett XP szerint küldi. A fülek csak akkor
  // látszanak, ha a bot már küld heti adatot. A #heti-toplista cím a heti nézetet nyitja meg.

  const WEEK_HASH = '#heti-toplista';
  const TIME_ZONE = 'Europe/Budapest';
  const dayFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: TIME_ZONE, month: 'short', day: 'numeric' });
  const momentFormat = new Intl.DateTimeFormat('hu-HU', {
    timeZone: TIME_ZONE, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const board = { all: [], week: null, last: null, view: location.hash === WEEK_HASH ? 'week' : 'all', key: '' };

  function avatarNode(entry) {
    const url = typeof entry.avatarUrl === 'string' && entry.avatarUrl.startsWith(AVATAR_ORIGIN) ? entry.avatarUrl : null;
    const monogram = () => {
      // Az első látható karakter (a láthatatlan és formázó jeleket kihagyjuk, az összetett emojit nem vágjuk ketté).
      const clean = (entry.name || '').replace(/[\p{Cf}\p{Z}\p{M}]/gu, '');
      const first = (typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('hu', { granularity: 'grapheme' }).segment(clean)[Symbol.iterator]().next().value?.segment
        : Array.from(clean)[0]) ?? '?';
      const node = el('span', 'avatar monogram', first.toUpperCase());
      node.setAttribute('aria-hidden', 'true');
      return node;
    };
    if (!url) return monogram();
    const img = el('img', 'avatar');
    img.src = url;
    img.alt = '';
    img.width = 36;
    img.height = 36;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(monogram()), { once: true });
    return img;
  }

  function validEntry(entry, field) {
    return entry && typeof entry.name === 'string' && isNum(entry.rank) && isNum(entry[field]);
  }

  function parsePeriod(period) {
    if (!period || !isNum(period.start) || !isNum(period.end) || !Array.isArray(period.top)) return null;
    return {
      start: period.start,
      end: period.end,
      measuredFrom: isNum(period.measuredFrom) ? period.measuredFrom : period.start,
      top: period.top.filter((entry) => validEntry(entry, 'xp')).slice(0, 10),
    };
  }

  function boardRow(entry, weekly) {
    const li = el('li', `board-row board-row--${entry.rank}`);
    li.append(el('span', 'board-row__rank', String(entry.rank)));
    const player = el('div', 'board-row__player');
    const who = el('div', 'board-row__who');
    who.append(el('span', 'board-row__name', entry.name));
    const messages = isNum(entry.messages) ? `${formatNumber(entry.messages)} üzenet` : null;
    const voice = isNum(entry.voiceSeconds) ? formatDuration(entry.voiceSeconds) : null;
    const meta = [messages, voice].filter(Boolean).join(' · ');
    if (meta) who.append(el('span', 'board-row__meta', meta));
    player.append(avatarNode(entry), who);
    li.append(player);
    li.append(el('span', 'metric', messages ? formatNumber(entry.messages) : '–'));
    li.append(el('span', 'metric', voice ?? '–'));
    const value = el('span', 'board-row__value');
    if (weekly) value.append(document.createTextNode(`+${formatNumber(entry.xp)}`), el('small', '', 'XP'));
    else value.append(el('small', '', 'Szint'), document.createTextNode(` ${entry.level}`));
    li.append(value);
    return li;
  }

  function syncBoardTabs() {
    const tabs = $('[data-board-tabs]');
    const panel = $('[data-board]');
    if (!tabs || !panel) return;
    const enabled = Boolean(board.week);
    tabs.hidden = !enabled;
    const last = $('[data-board-view="last"]');
    if (last) last.hidden = !board.last;
    if (board.view !== 'all' && !board[board.view]) board.view = 'all';
    for (const tab of $$('[data-board-view]')) {
      const selected = tab.dataset.boardView === board.view;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    if (enabled) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', `board-tab-${board.view}`);
      panel.tabIndex = 0;
    }
  }

  function drawBoard() {
    const host = $('[data-board-rows]');
    if (!host) return;
    const weekly = board.view !== 'all';
    const entries = weekly ? board[board.view]?.top ?? [] : board.all;
    if (!weekly && !entries.length) return;
    const key = JSON.stringify([board.view, entries.map((e) => [e.rank, e.name, e.level, e.xp, e.messages, e.voiceSeconds, e.avatarUrl])]);
    if (key === board.key) return;
    board.key = key;
    const metric = $('[data-board-metric]');
    if (metric) metric.textContent = weekly ? 'Heti XP' : 'Szint';
    if (!entries.length) {
      host.replaceChildren(el('li', 'board__empty', board.view === 'last' ? 'A múlt héten senki nem szerzett XP-t.' : 'Ezen a héten még senki nem szerzett XP-t.'));
      return;
    }
    host.replaceChildren(...entries.map((entry) => boardRow(entry, weekly)));
  }

  function formatRemaining(ms) {
    const minutes = Math.max(1, Math.ceil(ms / 60_000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 1) return hours % 24 ? `${days} nap ${hours % 24} óra` : `${days} nap`;
    if (hours >= 1) return minutes % 60 ? `${hours} óra ${minutes % 60} perc` : `${hours} óra`;
    return `${minutes} perc`;
  }

  // Az időszak sora a fülek alatt: „okt. 19. – okt. 25. · zárás 4 nap 6 óra múlva” / „… · végeredmény”.
  function renderBoardPeriod() {
    const node = $('[data-board-period]');
    if (!node) return;
    const period = board.view === 'all' ? null : board[board.view];
    node.hidden = !period;
    if (!period) return;
    const parts = [`${dayFormat.format(period.start)} – ${dayFormat.format(period.end - 1)}`];
    if (period.measuredFrom - period.start > 60_000) parts.push(`a mérés ${momentFormat.format(period.measuredFrom)}-kor indult`);
    const left = period.end - Date.now();
    if (board.view === 'last') parts.push('végeredmény');
    else if (left > 0) parts.push(`zárás ${formatRemaining(left)} múlva`);
    else parts.push('a hét lezárult, az új hamarosan indul');
    node.textContent = parts.join(' · ');
  }

  function renderBoard(list, weekly) {
    const all = (Array.isArray(list) ? list : []).filter((entry) => validEntry(entry, 'level')).slice(0, 10);
    if (all.length) board.all = all;
    const week = parsePeriod(weekly);
    if (week) {
      board.week = week;
      board.last = parsePeriod(weekly.lastWeek);
    }
    syncBoardTabs();
    drawBoard();
    renderBoardPeriod();
    renderFaces();
  }

  // A Community oldal Discord-kártyáján a legaktívabb tagok profilképei (a heti lista, ha van, különben az összesített).
  let facesKey = '';
  function renderFaces() {
    const host = $('[data-faces]');
    const box = $('[data-faces-box]');
    if (!host || !box) return;
    const weekly = Boolean(board.week?.top.length);
    const entries = (weekly ? board.week.top : board.all).slice(0, 8);
    box.hidden = !entries.length;
    const key = JSON.stringify([weekly, entries.map((entry) => [entry.name, entry.avatarUrl])]);
    if (!entries.length || key === facesKey) return;
    facesKey = key;
    const label = $('[data-faces-label]', box);
    if (label) label.textContent = weekly ? 'A hét legaktívabbjai' : 'A legaktívabbak';
    host.replaceChildren(...entries.map((entry) => {
      const node = avatarNode(entry);
      node.title = entry.name;
      return node;
    }));
  }

  function selectBoardView(view, { focus = false } = {}) {
    if (view === board.view || (view !== 'all' && !board[view])) return;
    board.view = view;
    syncBoardTabs();
    drawBoard();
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
    // Nyilakkal a fülek között, Home/End az elsőre/utolsóra.
    tabs.addEventListener('keydown', (event) => {
      const list = $$('[data-board-view]').filter((tab) => !tab.hidden);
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
    setInterval(() => { if (!document.hidden) renderBoardPeriod(); }, 30_000);
  }

  // --- A CS2 HUN bot bemutatója (Community oldal): fülekkel váltható jelenetek ------------------------------------
  // JS nélkül a jelenetek egymás alatt látszanak. A kiválasztott jelenet egyszer animál (.is-active), a többi rejtve.

  function setupShowcase() {
    const box = $('[data-showcase]');
    const tabs = $('[data-showcase-tabs]', box ?? document);
    if (!box || !tabs) return;
    const list = $$('[role="tab"]', tabs);
    const scenes = list.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));
    if (!list.length || scenes.some((scene) => !scene)) return;
    const select = (index, { focus = false } = {}) => {
      list.forEach((tab, i) => {
        const on = i === index;
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        scenes[i].hidden = !on;
        scenes[i].classList.toggle('is-active', on);
      });
      if (focus) {
        list[index].focus();
        list[index].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      }
    };
    tabs.hidden = false;
    box.classList.add('is-ready');
    select(Math.max(0, list.findIndex((tab) => tab.getAttribute('aria-selected') === 'true')));
    tabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (tab) select(list.indexOf(tab));
    });
    tabs.addEventListener('keydown', (event) => {
      const current = list.indexOf(document.activeElement);
      if (current < 0) return;
      const moves = {
        ArrowDown: current + 1, ArrowRight: current + 1, ArrowUp: current - 1, ArrowLeft: current - 1, Home: 0, End: list.length - 1,
      };
      if (!(event.key in moves)) return;
      event.preventDefault();
      select((moves[event.key] + list.length) % list.length, { focus: true });
    });
    // A #modok horgony (régi rövid link) a csapatkereső jelenetre visz.
    if (location.hash === '#modok') select(0);
  }

  // --- Adatok -------------------------------------------------------------------------------------------------

  let lastKey = null;
  let lastLoadAt = 0;

  async function load() {
    lastLoadAt = Date.now();
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) {
        markArenaUnavailable();
        return;
      }
      const data = await response.json();
      const now = Date.parse(response.headers.get('date') ?? '') || Date.now();
      if (!data || data.empty) {
        renderArena(null, now, false);
        return;
      }
      const generatedAt = typeof data.generatedAt === 'number' ? data.generatedAt : Date.parse(data.generatedAt);
      const stale = Number.isFinite(generatedAt) && now - generatedAt > STALE_AFTER_MS;
      const key = `${data.generatedAt}|${stale}`;
      if (key === lastKey) return;
      lastKey = key;
      // Régi pillanatképnél az „online most” és a hangcsatorna száma nem élő; a taglétszám és a toplista igaz marad.
      renderStats(stale ? { ...data.stats, online: null, voiceNow: null } : data.stats);
      renderBoard(data.topLevels, data.weekly);
      renderArena(data.arena ?? null, now, stale);
    } catch {
      // Hálózati hiba: marad a korábbi állapot (ha még nem volt, „Ismeretlen”), a következő körben újra próbáljuk.
      markArenaUnavailable();
    }
  }

  // --- Indítás ------------------------------------------------------------------------------------------------

  function init() {
    const steps = [
      setupHashGuard, setupReveal, setupTopbar, setupSplit, setupBrandLinks, setupShowcase, setupBoardTabs, setupCopy,
      setupMotionToggle, setupSeason,
    ];
    for (const step of steps) {
      // Egy hibás lépés ne vigye magával a többit (és a tartalom se maradjon láthatatlan).
      try {
        step();
      } catch (error) {
        console.error(`site.js: ${step.name}`, error);
      }
    }
    root.dataset.ready = '1';
    // Élő adat csak ott kell, ahol van mit kirajzolni.
    if ($('main [data-stat], [data-board-rows], [data-members-round], [data-arena], [data-arena-rows], [data-faces]')) {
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
