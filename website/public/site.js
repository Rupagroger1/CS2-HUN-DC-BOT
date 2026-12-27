// A weboldal közös szkriptje (minden oldal betölti): felső sáv és teljes képernyős menü, a Steam-fiók gombja (közös
// belépés: profil, skinek, rangkártya), egyszeri beúszások, animációkapcsoló, a főoldal élő kártyái (renderHome), a
// Community oldal bot-bemutatójának fülei, és ahol van mit kirajzolni, az élő adatok (/api/stats, 30 mp-enként): a Discord
// számai, az 1v1 szerver állapota, címe, ELO-toplistája (a nevek a játékosprofilra mutatnak) és a párbajfolyam, valamint a
// Discord aktivitási toplistája. Minden név és szöveg textContent-ként kerül be. A profiloldal (player.js) a
// window.cs2hun segédeit használja.
// Akadásmentesség: görgetéskor csak egy osztály vált a felső sávon; animáció csak CSS-ből megy (transform/opacity).
(() => {
  'use strict';

  // A bot az élő adatot (online, hangban, a szerver, a párbajok) 30 mp-enként küldi, a toplistákat 5 percenként; a
  // válasz 20 mp-ig gyorsítótárazott. Csak a látható fülön kérdezünk, fülváltáskor legfeljebb 30 mp-enként.
  const REFRESH_MS = 30_000;
  const RETURN_REFRESH_MS = 30_000;
  const SLUG_RE = /^[0-9a-f]{10}$/;
  const TOKEN_KEY = 'cs2hun-skins-session';
  const STATE_KEY = 'cs2hun-skins-state';
  const ACCOUNT_KEY = 'cs2hun-account';
  const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
  const ACCOUNT_REFRESH_MS = 12 * 60 * 60_000;
  // Ennél régebbi pillanatképnél nem „élő” a szám (pl. a bot épp újraindul).
  const STALE_AFTER_MS = 15 * 60_000;
  // Az élő csapatkeresések csak ennél frissebb élő adatból (a bot 30 mp-enként küldi).
  const STALE_LIVE_MS = 3 * 60_000;
  const AVATAR_ORIGIN = 'https://cdn.discordapp.com/';
  const MOTION_KEY = 'cs2hun-motion';
  // Google Analytics 4 mérési azonosító (G-…). Üresen nincs se sütisáv, se mérés. A mérés csak a sütisáv „Elfogadom”
  // gombja után indul; a választás 12 hónapig él (localStorage), a láblécben a „Sütik” gombbal bármikor módosítható.
  const GA_ID = 'G-QKBNJV0S8V';
  const CONSENT_KEY = 'cs2hun-consent';
  const CONSENT_MAX_AGE_MS = 365 * 24 * 60 * 60_000;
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

  // ELO-pont (az ELO 4 óta, 2026-12-15, tizedesre pontos) magyar tizedesvesszővel, a felesleges ,0 nélkül, előjel nélkül:
  // 7,6; 8; 1 234,5.
  function formatPoints(value) {
    const tenths = Math.round(Math.abs(Number(value) || 0) * 10);
    const rest = tenths % 10;
    return `${formatNumber(Math.floor(tenths / 10))}${rest ? `,${rest}` : ''}`;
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

  // A Discord csatornacsoportjai csupa nagybetűsek („PREMIER”): a weboldalon rendes írásmóddal („Premier”).
  function sentenceCase(value) {
    return value === value.toLocaleUpperCase('hu') ? value.charAt(0) + value.slice(1).toLocaleLowerCase('hu') : value;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // --- Rangok (ugyanazok a határok, mint a játékszerver pluginjában: SkillGroupElo) ------------------------
  // A határokról és a történetükről: src/services/arenaTiers.js (2026-12-15 óta Global Elite 1000-től). A bot a megszerzett (védett) rangot is küldi (tier, rangvédelem: 25 ponttal a határ
  // alatt esik csak vissza; src/services/arenaTiers.js): ha megvan, az számít, különben az ELO.

  const TIER_LIMITS = [40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 740, 810, 870, 920, 960, 1000];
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

  function tierOf(elo, tier) {
    const index = Number.isInteger(tier) && tier >= 0 && tier < TIERS.length
      ? tier
      : TIER_LIMITS.filter((limit) => elo >= limit).length;
    const [name, group] = TIERS[index];
    return { index, name, group, short: SHORT[name] ?? name };
  }

  function tierNode(elo, { short = true, tier: index } = {}) {
    const tier = tierOf(elo, index);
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
    // Az első képkockában olvas görgetést, nem betöltés közben (az kényszerített elrendezés-számolás lenne).
    requestAnimationFrame(update);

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
    // A főoldalon a menü egy keskeny, jobbról becsúszó panel: a mellette lévő sötétített részre kattintva bezárul.
    document.addEventListener('click', (event) => {
      if (bar.classList.contains('is-open') && !bar.contains(event.target)) setOpen(false);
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

  // A bot mozgó képe (kb. 1,4 MB): csak akkor töltődik le, ha a képernyő közelébe ér, a mozgás be van kapcsolva, és a látogató
  // nem kért adattakarékos módot. Addig, és minden más esetben, az állókép látszik (ugyanaz, mint az első kocka).
  function setupBotAnimation() {
    const image = $('[data-bot-anim]');
    if (!image || reduced || root.dataset.calm === 'on' || navigator.connection?.saveData || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      const moving = new Image();
      moving.src = image.dataset.botAnim;
      moving.decode().then(() => { image.src = moving.src; }).catch(() => {});
    }, { rootMargin: '200px 0px' });
    observer.observe(image);
  }

  // Ugrósáv (1v1): az aktív rész linkje aria-current-et kap. IntersectionObserver jelzi, melyik rész van a képernyő
  // felső részén – görgetéshez kötött számolás nincs. Telefonon az aktív link a sáv látható részébe kerül (azonnal).
  function setupJumpNav() {
    const nav = $('[data-jumpnav]');
    if (!nav || !('IntersectionObserver' in window)) return;
    const inner = $('.jumpnav__inner', nav);
    const links = $$('a[href^="#"]', nav);
    const byId = new Map(links.map((link) => [link.getAttribute('href').slice(1), link]));
    const sections = [...byId.keys()].map((id) => document.getElementById(id)).filter(Boolean);
    const visible = new Set();
    let current = null;
    const mark = () => {
      // A legfelső látható rész az aktív.
      const top = sections.find((section) => visible.has(section)) ?? null;
      const link = top ? byId.get(top.id) : null;
      if (link === current) return;
      if (current) current.removeAttribute('aria-current');
      current = link;
      if (!link) return;
      link.setAttribute('aria-current', 'true');
      const start = link.offsetLeft - 8;
      const end = link.offsetLeft + link.offsetWidth + 8;
      if (start < inner.scrollLeft) inner.scrollLeft = start;
      else if (end > inner.scrollLeft + inner.clientWidth) inner.scrollLeft = end - inner.clientWidth;
    };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      mark();
    }, { rootMargin: '-140px 0px -55% 0px' });
    for (const section of sections) observer.observe(section);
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

  // --- Süti-hozzájárulás és látogatottságmérés (Google Analytics 4) ----------------------------------------------
  // A gtag.js csak elfogadás után töltődik be (előtte a Google felé semmi nem megy). Hirdetési célra nem használjuk:
  // a hirdetési hozzájárulások mindig „denied”, a Google Signals ki van kapcsolva. Visszavonáskor a _ga sütiket töröljük.

  const consent = { banner: null, loaded: false };

  function readConsent() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
      if (!saved || (saved.choice !== 'granted' && saved.choice !== 'denied')) return null;
      if (!Number.isFinite(saved.at) || Date.now() - saved.at > CONSENT_MAX_AGE_MS) return null;
      return saved.choice;
    } catch {
      return null;
    }
  }

  function saveConsent(choice) {
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify({ choice, at: Date.now() }));
    } catch {
      // Tiltott tárhely: a választás csak erre az oldalbetöltésre szól.
    }
  }

  function loadAnalytics() {
    if (consent.loaded) return;
    consent.loaded = true;
    window[`ga-disable-${GA_ID}`] = false;
    window.dataLayer = window.dataLayer || [];
    // A gtag.js az arguments objektumot várja, nem tömböt.
    window.gtag = function gtag() { window.dataLayer.push(arguments); }; // eslint-disable-line prefer-rest-params
    window.gtag('consent', 'default', {
      analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
    });
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, { allow_google_signals: false, allow_ad_personalization_signals: false });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
    document.head.append(script);
  }

  // A GA a sütit a fő domainre (.cs2hun.hu) teszi: minden lehetséges domainen töröljük.
  function clearAnalyticsCookies() {
    const host = location.hostname;
    const parts = host.split('.');
    const domains = ['', host, `.${host}`];
    for (let i = 1; i < parts.length - 1; i += 1) domains.push(`.${parts.slice(i).join('.')}`);
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0].trim();
      if (!/^_ga(_|$)|^_gid$|^_gat/.test(name)) continue;
      for (const domain of domains) {
        document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ''}`;
      }
    }
  }

  // A főoldal nyitóképe visszakapja a sáv helyét (home.css), különben a következő szakasz csíkja kilátszana alul. Ha a
  // nyitókép látszik, a sáv lecsúszásával együtt nő; ha már lejjebb görgettél, azonnal, és az olvasott rész a helyén marad.
  function releaseConsentSpace() {
    const hero = root.dataset.consent ? $('.hero') : null;
    const before = hero?.getBoundingClientRect().bottom;
    if (hero && !reduced && before > 0) hero.classList.add('is-growing');
    delete root.dataset.consent;
    if (!hero || before > 0) return;
    const delta = hero.getBoundingClientRect().bottom - before;
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
  }

  function hideConsentBanner() {
    const banner = consent.banner;
    if (!banner) return;
    consent.banner = null;
    releaseConsentSpace();
    if (reduced) {
      banner.remove();
      return;
    }
    banner.classList.remove('is-in');
    banner.addEventListener('transitionend', () => banner.remove(), { once: true });
    setTimeout(() => banner.remove(), 600);
  }

  function choose(choice) {
    const before = readConsent();
    saveConsent(choice);
    hideConsentBanner();
    if (choice === 'granted') {
      loadAnalytics();
      return;
    }
    window[`ga-disable-${GA_ID}`] = true;
    if (window.gtag) window.gtag('consent', 'update', { analytics_storage: 'denied' });
    clearAnalyticsCookies();
    // Ha már futott a mérés, újratöltve a gtag.js sem marad az oldalon.
    if (before === 'granted' || consent.loaded) location.reload();
  }

  function showConsentBanner() {
    if (consent.banner) {
      $('button', consent.banner)?.focus();
      return;
    }
    const banner = el('section', 'consent');
    banner.setAttribute('aria-label', 'Sütik');
    const text = el('p', 'consent__text', 'Google Analytics-sütik a látogatottság méréséhez, csak ha elfogadod. ');
    const more = el('a', 'consent__more', 'Részletek');
    more.href = '/biztonsag#adatkezeles';
    text.append(more);
    const actions = el('div', 'consent__actions');
    const accept = el('button', 'btn btn--sm btn--primary', 'Elfogadom');
    const reject = el('button', 'btn btn--sm btn--ghost', 'Elutasítom');
    accept.type = 'button';
    reject.type = 'button';
    accept.addEventListener('click', () => choose('granted'));
    reject.addEventListener('click', () => choose('denied'));
    actions.append(accept, reject);
    banner.append(text, actions);
    document.body.append(banner);
    consent.banner = banner;
    if (reduced) banner.classList.add('is-in');
    // Betöltéskor előbb a nyitókép áll össze, a sáv csak utána csúszik be; a lábléc „Sütik” gombjára azonnal.
    else setTimeout(() => { if (consent.banner === banner) banner.classList.add('is-in'); }, root.dataset.consent ? 1100 : 30);
  }

  function setupConsent() {
    if (!/^G-[A-Z0-9]{4,16}$/.test(GA_ID)) {
      delete root.dataset.consent;
      return;
    }
    for (const button of $$('[data-consent-open]')) {
      button.hidden = false;
      button.addEventListener('click', () => showConsentBanner());
    }
    const choice = readConsent();
    if (choice === 'granted') loadAnalytics();
    else if (choice === null) showConsentBanner();
  }

  // --- Discord számai -------------------------------------------------------------------------------------------

  function renderStats(stats) {
    for (const node of $$('[data-stat]')) {
      const value = stats?.[node.dataset.stat];
      node.textContent = isNum(value) ? formatNumber(value) : '–';
    }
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
      host.replaceChildren(...Array.from({ length: total }, () => el('i', 'seat')));
      host.style.setProperty('--seats', String(total));
    }
    Array.from(host.children).forEach((seat, index) => seat.classList.toggle('is-on', index < filled));
  }

  // Létszám a foglalt helyekkel: a szerver a nyilvános helyek számát adja maximumnak, a VIP-ek és az adminok e fölött,
  // foglalt helyen is beléphetnek. Ilyenkor nem „21 / 20”, hanem „20 / 20 +1 foglalt”.
  function playersText(players, max) {
    if (players === null || max === null) return null;
    return max > 0 && players > max ? `${max} / ${max} +${players - max} foglalt` : `${players} / ${max}`;
  }

  // A név: ha van profilja (slug), a profilra mutató link.
  function playerName(name, slug, className) {
    if (typeof slug === 'string' && SLUG_RE.test(slug)) {
      const link = el('a', className, name);
      link.href = `/jatekos/${slug}`;
      return link;
    }
    return el('span', className, name);
  }

  // VIP jelvény: a VIP a közösség támogatóinak köszönete (a bot küldi a vip mezőt). A felirat a képernyőolvasónak is szól.
  // A játékos Steam-profiljának linkje. Régi, gyorsítótárazott profilban nincs SteamID: akkor null.
  function steamLink(steamId) {
    if (typeof steamId !== 'string' || !/^7656119\d{10}$/.test(steamId)) return null;
    const link = el('a', 'textlink steamlink');
    link.href = `https://steamcommunity.com/profiles/${steamId}`;
    link.target = '_blank';
    link.rel = 'noopener nofollow';
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('class', 'icon icon--fill');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#i-steam');
    icon.append(use);
    link.append(icon, el('span', null, 'Steam-profil'));
    return link;
  }

  function vipBadge() {
    const badge = el('span', 'vip-badge', 'VIP');
    badge.title = 'VIP – a CS2 Hungary támogatója. Köszönjük!';
    badge.setAttribute('aria-label', 'VIP, a közösség támogatója');
    return badge;
  }

  // A név a toplistán: ha VIP, a jelvény a név után, a név túl hosszan is levágódik, a jelvény nem.
  function rowName(row, className) {
    const name = playerName(row.name, row.slug, className);
    if (row.vip !== true) return name;
    const wrap = el('span', `${className}-wrap`);
    wrap.append(name, vipBadge());
    return wrap;
  }

  // --- Párbajfolyam (mint a játék killfeedje): a bot élő adatának feed mezője -----------------------------------------

  const WEAPONS = {
    ak47: 'AK-47', m4a1: 'M4A4', m4a1_silencer: 'M4A1-S', awp: 'AWP', ssg08: 'SSG 08', deagle: 'Desert Eagle', usp_silencer: 'USP-S',
    glock: 'Glock-18', p250: 'P250', hkp2000: 'P2000', fiveseven: 'Five-SeveN', tec9: 'Tec-9', cz75a: 'CZ75', revolver: 'R8',
    elite: 'Dual Berettas', galilar: 'Galil AR', famas: 'FAMAS', sg556: 'SG 553', aug: 'AUG', mp9: 'MP9', mac10: 'MAC-10',
    hegrenade: 'Gránát', feladta: 'Feladta',
  };

  function weaponName(weapon) {
    if (typeof weapon !== 'string' || !weapon) return null;
    const key = weapon.toLowerCase().replace(/^weapon_/, '');
    if (key.startsWith('knife') || key === 'bayonet') return 'Kés';
    return WEAPONS[key] ?? key.toUpperCase().slice(0, 14);
  }

  // plain: linkek nélkül (a főoldalon a folyam maga is egy link belsejében van).
  function feedLine(item, now, { you = null, plain = false } = {}) {
    const li = el('li', 'kf');
    if (item.hs) li.classList.add('kf--hs');
    if (you && (item.winner?.slug === you || item.loser?.slug === you)) li.classList.add('kf--you');
    const weapon = weaponName(item.weapon);
    const slugOf = (side) => (plain ? null : side?.slug);
    li.append(playerName(item.winner?.name ?? '?', slugOf(item.winner), 'kf__name kf__name--win'));
    const mid = el('span', 'kf__mid');
    if (weapon) mid.append(el('span', 'kf__weapon', weapon));
    if (item.hs) {
      const hs = el('span', 'kf__hs', 'HS');
      hs.title = 'Fejlövés';
      mid.append(hs);
    }
    li.append(mid, playerName(item.loser?.name ?? '?', slugOf(item.loser), 'kf__name kf__name--lose'));
    const delta = el('span', 'kf__delta', item.rated === false ? 'nem számított' : `+${formatPoints(item.gain)}`);
    if (item.rated === false) delta.classList.add('kf__delta--off');
    li.append(delta, el('span', 'kf__ago', isNum(item.at) ? ago(item.at, now) : ''));
    return li;
  }

  // --- Élő csapatkeresések (csapattárs-oldal) -------------------------------------------------------------------
  // A bot 30 mp-enként küldi a nyitott kereséseket (a /csapattárs hirdetései): mód, létszám, a helyek (név, avatar, rang,
  // Premiernél a rangtábla sávja), keresett rang, időpont és a hirdetés linkje. Régi (nem élő) adatnál nem mutatunk semmit.

  const LFG_TIERS = new Set(['grey', 'lightblue', 'blue', 'purple', 'pink', 'red', 'gold']);
  const LFG_MODES = new Set(['premier', 'versengo', 'szarnyseged', 'rush', 'faceit']);
  const DISCORD_LINK_RE = /^https:\/\/discord\.com\/channels\/\d{5,25}\/\d{5,25}\/\d{5,25}$/;
  const clockFormat = new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Budapest' });

  function lfgSlot(slot, ranked = true) {
    const kind = ['owner', 'member', 'friend', 'empty'].includes(slot?.kind) ? slot.kind : 'empty';
    const item = el('li', `lfg-slot lfg-slot--${kind}`);
    if (kind === 'empty') {
      item.append(el('span', 'lfg-slot__plus', '+'), el('span', 'lfg-slot__name lfg-slot__name--muted', 'Szabad hely'));
      return item;
    }
    if (kind === 'friend') {
      item.append(el('span', 'lfg-slot__plus lfg-slot__plus--friend', '+1'), el('span', 'lfg-slot__tag lfg-slot__tag--friend', 'Társ'),
        el('span', 'lfg-slot__name', 'A kereső társa'));
      return item;
    }
    const name = typeof slot.name === 'string' && slot.name.trim() ? slot.name.trim() : 'Játékos';
    item.append(avatarNode({ name, avatarUrl: slot.avatar }));
    if (kind === 'owner') item.append(el('span', 'lfg-slot__tag', 'Kereső'));
    item.append(el('span', 'lfg-slot__name', name));
    // Rang nélküli módnál (Rush) nincs rang-címke.
    if (!ranked) return item;
    const tier = LFG_TIERS.has(slot.tier) ? slot.tier : null;
    item.append(el('span', `lfg-rank${tier ? ` lfg-rank--${tier}` : ''}`, typeof slot.rank === 'string' && slot.rank ? slot.rank : 'rang nélkül'));
    return item;
  }

  function lfgCard(post, now) {
    const mode = LFG_MODES.has(post.mode) ? post.mode : 'premier';
    const card = el('article', `lfg-card panel lfg-card--${mode}`);
    const head = el('header', 'lfg-card__head');
    head.append(
      el('span', 'lfg-card__mode', String(post.modeLabel ?? '')),
      el('strong', 'lfg-card__need', isNum(post.need) && post.need > 0 ? `Még ${post.need} játékos kell` : 'Megvan a csapat'),
      el('span', 'lfg-card__count', `${isNum(post.filled) ? post.filled : '?'}/${isNum(post.size) ? post.size : '?'}`),
    );
    const slots = el('ul', 'lfg-card__slots');
    slots.setAttribute('aria-label', 'A csapat helyei');
    for (const slot of (Array.isArray(post.slots) ? post.slots : []).slice(0, 5)) slots.append(lfgSlot(slot, post.ranked !== false));
    const facts = el('p', 'lfg-card__facts');
    const parts = [];
    if (typeof post.range === 'string' && post.range) parts.push(`Keresett rang: ${post.range}`);
    if (isNum(post.startsAt)) parts.push(`Mikor: ${clockFormat.format(new Date(post.startsAt))}`);
    else if (typeof post.when === 'string' && post.when) parts.push(`Mikor: ${post.when}`);
    if (isNum(post.createdAt)) parts.push(`kiírva ${ago(post.createdAt, now)}`);
    facts.textContent = parts.join(' · ');
    const foot = el('footer', 'lfg-card__foot');
    foot.append(facts);
    if (typeof post.url === 'string' && DISCORD_LINK_RE.test(post.url)) {
      const link = el('a', 'btn btn--primary btn--sm lfg-card__join', 'Megnyitom a Discordon');
      link.href = post.url;
      link.rel = 'noopener';
      foot.append(link);
    }
    card.append(head, slots, foot);
    return card;
  }

  // Hálózati hiba: ha még nem volt adat, „nem érhető el”; a már látszó kereséseket egy átmeneti hiba nem törli.
  function markLfgUnavailable() {
    const box = $('[data-lfg-live]');
    if (box && !box.dataset.state) renderLfg(null, Date.now(), true);
  }

  function renderLfg(list, now, stale) {
    const box = $('[data-lfg-live]');
    if (!box) return;
    const target = $('[data-lfg-list]', box);
    const status = $('[data-lfg-status]', box);
    target.replaceChildren();
    // A csapattárs-oldal fejlécében a pontokból álló csapat a legfrissebb keresést mutatja.
    const squad = $('[data-lfg-squad]');
    if (squad) renderSquad(squad, $('[data-lfg-squad-note]'), stale || !Array.isArray(list) ? null : list);
    if (stale || !Array.isArray(list)) {
      status.textContent = 'Az élő keresések most nem érhetők el. Nézz be kicsit később, vagy indíts egyet a Discordon a /csapattárs paranccsal.';
      box.dataset.state = 'off';
      return;
    }
    const posts = list.filter((post) => post && typeof post === 'object');
    box.dataset.state = posts.length ? 'on' : 'empty';
    if (!posts.length) {
      status.textContent = 'Most épp nincs nyitott keresés. Indíts egyet a Discordon a /csapattárs paranccsal: a bot értesíti a hozzád hasonló rangúakat.';
      return;
    }
    status.textContent = `${posts.length} nyitott keresés · 30 másodpercenként frissül`;
    for (const post of posts) target.append(lfgCard(post, now));
  }

  function renderFeed(feed, now) {
    const items = (Array.isArray(feed) ? feed : []).filter((item) => item && item.winner && item.loser);
    for (const host of $$('[data-feed]')) {
      const limit = Number(host.dataset.feed) || 8;
      const plain = 'feedPlain' in host.dataset;
      // A kompakt (főoldali) folyam üresen nem látszik.
      host.hidden = plain && !items.length;
      if (!items.length) {
        if (plain) host.replaceChildren();
        else host.replaceChildren(el('li', 'feed__empty', 'Az elmúlt órákban nem volt párbaj.'));
        continue;
      }
      const you = account.info?.slug ?? null;
      host.replaceChildren(...items.slice(0, limit).map((item) => feedLine(item, now, { you, plain })));
    }
  }

  // A név elején/végén álló szóköz és láthatatlan formázójel (Unicode Cf, pl. a „tag” karakterek).
  const EDGE_BLANK = /^[\s\p{Cf}]+|[\s\p{Cf}]+$/gu;

  function validTop(top) {
    return (Array.isArray(top) ? top : [])
      .filter((row) => row && typeof row.name === 'string' && row.name.replace(EDGE_BLANK, '') && isNum(row.rank) && isNum(row.elo))
      // A név eleji/végi szóköze és láthatatlan jele (pl. „\u{E0073} brownie666”) elcsúsztatná a sort.
      .map((row) => ({ ...row, name: row.name.replace(EDGE_BLANK, '') }))
      .slice(0, 50);
  }

  // A teljes toplista (legfeljebb 10 sor): helyezés, név, rang, ELO – győzelem–vereség nélkül (a tulajdonos döntése).
  function renderBoardRows(host, rows, { short = true } = {}) {
    if (!rows.length) {
      host.replaceChildren(el('li', 'lb__empty', 'Még senki sincs a toplistán: az első párbaj után bárki felkerül.'));
      return;
    }
    host.replaceChildren(...rows.map((row) => {
      const li = el('li', `lb-row lb-row--${row.rank}`);
      li.append(
        el('span', 'lb-row__rank', String(row.rank)),
        rowName(row, 'lb-row__name'),
        tierNode(row.elo, { short, tier: row.tier }),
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
    const tier = tierOf(leader.elo, leader.tier);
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
      // Az olvasható pályanév (a bot adja, pl. „Forgotten Yard”), ha nincs, a belső név.
      const mapText = typeof arena?.mapLabel === 'string' && arena.mapLabel.trim() ? arena.mapLabel.trim() : arena?.map;
      if (map) map.textContent = online && mapText ? mapText : '–';
      const count = part('players');
      if (count) count.textContent = playersText(players, max) ?? '– / –';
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
    // A bot az első 50-et küldi: a külön toplista-oldal (/1v1-toplista, data-arena-limit="50") mindet mutatja, a többi
    // oldal az első 10-et.
    for (const host of $$('[data-arena-rows]')) {
      const limit = Number(host.dataset.arenaLimit) || 10;
      renderBoardRows(host, rows.slice(0, limit), { short: host.dataset.arenaRows !== 'full' });
    }
    // Hányan vannak a toplistán (a bot küldi; régi pillanatképben nincs, ilyenkor a sorok száma).
    const ranked = isNum(arena?.ranked) ? Math.max(arena.ranked, rows.length) : rows.length;
    for (const node of $$('[data-arena-ranked]')) {
      node.textContent = ranked ? `${ranked} játékos a toplistán` : '';
      node.hidden = !ranked;
    }
    // A futó ELO-szezon (pl. „1. szezon”) a toplista fejlécében.
    const season = typeof arena?.season === 'string' ? arena.season.trim().slice(0, 40) : '';
    for (const node of $$('[data-arena-season]')) node.textContent = season ? `ELO-toplista · ${season}` : 'ELO-toplista';
    renderLeaderPin(rows);
    renderNextSeason(hasAddress ? arena.nextSeason : null, season, now);
    const nowLabel = online && typeof arena?.mapLabel === 'string' ? arena.mapLabel.trim() : '';
    renderMaps(hasAddress ? arena.maps : null, nowLabel, now, arena.mapsFromRotation === true);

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
  // --- A főoldal élő részei ([data-home-*]) -----------------------------------------------------------------------
  // Közösség: a hangszobák (stats.voiceGroups) sávval a legnépesebbhez arányítva, és a legfrissebb nyitott csapatkeresés
  // (lfg), ami szerint a pontokból álló csapat helyei betöltődnek (dots.js: data-filled, data-size). Aréna: ha van játékos,
  // „12 / 30” játékos most; ha üres (vagy nem elérhető), az elmúlt nap párbajai. Alatta a toplista első három helye.
  // Minden szám valódi, ha hiányzik: „–”.
  const HOME_VOICE_SHOWN = 4;

  function renderHomeVoice(host, stats, live) {
    if (!live) {
      host.replaceChildren(el('li', 'live__empty', 'A hangszobák élő adata most nem érhető el.'));
      return;
    }
    const groups = (Array.isArray(stats?.voiceGroups) ? stats.voiceGroups : [])
      .filter((group) => group && typeof group.name === 'string' && group.name.trim() && isNum(group.people) && group.people > 0)
      .slice(0, HOME_VOICE_SHOWN);
    if (!groups.length) {
      const total = isNum(stats?.voiceNow) ? stats.voiceNow : 0;
      host.replaceChildren(el('li', 'live__empty', total > 0
        ? `${formatNumber(total)} tag beszélget most a hangcsatornákban.`
        : 'Most senki sincs a hangban.'));
      return;
    }
    const max = Math.max(...groups.map((group) => group.people));
    host.replaceChildren(...groups.map((group) => {
      const li = el('li', 'hvoice__row');
      const name = el('span', 'hvoice__name', sentenceCase(group.name.trim().slice(0, 40)));
      name.title = name.textContent;
      const track = el('span', 'hvoice__track');
      const fill = el('i', 'hvoice__fill');
      fill.style.width = `${Math.max(4, Math.round((group.people / max) * 100))}%`;
      track.append(fill);
      li.append(name, el('span', 'hvoice__n', `${formatNumber(group.people)} fő`), track);
      return li;
    }));
  }

  // A legfrissebb nyitott keresés: hányan vannak meg az öt (vagy két, három) helyből.
  function renderSquad(slot, caption, posts) {
    const post = posts?.find((item) => item && isNum(item.size) && item.size >= 2 && item.size <= 5 && isNum(item.filled) && item.filled < item.size);
    if (!post) {
      slot.dataset.size = '5';
      slot.dataset.filled = '4';
      caption.textContent = posts ? 'Most nincs nyitott csapatkeresés.' : 'Egy csapat öt helye.';
      return;
    }
    slot.dataset.size = String(post.size);
    slot.dataset.filled = String(Math.max(1, post.filled));
    const need = post.size - post.filled;
    const more = posts.length > 1 ? ` · összesen ${formatNumber(posts.length)} csapat keres most` : '';
    caption.replaceChildren(el('b', '', `${String(post.modeLabel ?? 'Csapat')}: még ${need} játékos kell`), document.createTextNode(more));
  }

  function renderHomeTop(host, rows, failed) {
    if (!rows.length) {
      host.replaceChildren(el('li', 'live__empty', failed
        ? 'A toplista most nem érhető el.'
        : 'Még senki sincs a toplistán: az első párbaj után bárki felkerül.'));
      return;
    }
    host.replaceChildren(...rows.slice(0, 3).map((row) => {
      const li = el('li', 'htop__row');
      const who = el('span', 'htop__who');
      const tier = tierOf(row.elo, row.tier);
      const tierText = el('span', 'htop__tier', tier.short);
      tierText.title = tier.name;
      who.append(playerName(row.name, row.slug, 'htop__name'), tierText);
      const elo = el('span', 'htop__elo', formatPoints(row.elo));
      elo.append(el('small', '', 'ELO'));
      li.append(el('span', 'htop__rank', String(row.rank)), who, elo);
      return li;
    }));
  }

  function renderHome(data, { stale = false, liveStale = true, failed = false } = {}) {
    const community = $('[data-home-community]');
    const arenaBox = $('[data-home-arena]');
    if (!community && !arenaBox) return;
    const stats = data?.stats ?? null;
    const arena = data?.arena ?? null;

    if (community) {
      const live = Boolean(data) && !stale && isNum(stats?.online);
      community.dataset.state = live ? 'live' : data ? 'stale' : 'off';
      const voice = $('[data-home-voice]', community);
      if (voice) renderHomeVoice(voice, stats, live);
      const slot = $('[data-home-squad]', community);
      const caption = $('[data-home-lfg]', community);
      if (slot && caption) renderSquad(slot, caption, Array.isArray(data?.lfg) && !liveStale ? data.lfg : null);
    }

    if (arenaBox) {
      // Párbajok az elmúlt napban: az élő adat (arena.activity.day), ha nincs, a pillanatkép összesítője (arena.stats.day).
      const liveDay = !liveStale && isNum(arena?.activity?.day) ? arena.activity.day : null;
      const duels = liveDay ?? (isNum(arena?.stats?.day) ? arena.stats.day : null);
      const hasAddress = arena && typeof arena.address === 'string' && ADDRESS_RE.test(arena.address);
      const online = Boolean(hasAddress) && !stale && arena.state === 'online';
      const players = online && isNum(arena.players) ? arena.players : null;
      const max = online && isNum(arena.maxPlayers) ? arena.maxPlayers : null;
      const busy = players !== null && players > 0;
      arenaBox.dataset.state = !data ? 'off' : busy ? 'busy' : online ? 'empty' : 'offline';
      const big = $('[data-home-arena-big]', arenaBox);
      const unit = $('[data-home-arena-unit]', arenaBox);
      if (busy) {
        if (big) big.textContent = playersText(players, max) ?? formatNumber(players);
        if (unit) unit.textContent = 'játékos most az arénákban';
      } else {
        if (big) big.textContent = duels === null ? '–' : formatNumber(duels);
        if (unit) unit.textContent = hasAddress && !online && data && !stale ? 'párbaj az elmúlt napban · a szerver most nem elérhető' : 'párbaj az elmúlt napban';
      }
      const top = $('[data-home-top]', arenaBox);
      if (top && (data || failed)) renderHomeTop(top, hasAddress ? validTop(arena.top) : [], failed && !data);
    }
  }

  // --- Visszaszámlálás a következő ELO-szezonig ([data-season-countdown]; a bot küldi: arena.nextSeason) ---------

  const SEASON_DATE = new Intl.DateTimeFormat('hu-HU', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Europe/Budapest',
  });
  const countdown = { startsAt: null, skew: 0, timer: null };

  // „15 nap 4 óra”, „4 óra 12 perc”, „12 perc”; az utolsó percben „pár pillanat”.
  function timeLeft(ms) {
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return 'pár pillanat';
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours > 0 ? `${days} nap ${hours} óra` : `${days} nap`;
    if (hours > 0) return mins > 0 ? `${hours} óra ${mins} perc` : `${hours} óra`;
    return `${mins} perc`;
  }

  function tickCountdown() {
    const left = countdown.startsAt === null ? -1 : countdown.startsAt - (Date.now() + countdown.skew);
    if (left <= 0) {
      for (const box of $$('[data-season-countdown]')) box.hidden = true;
      clearInterval(countdown.timer);
      countdown.timer = null;
      // A kezdés után az új szezon adata (új név, üres toplista) a következő lekérésben jön.
      if (countdown.startsAt !== null) {
        countdown.startsAt = null;
        setTimeout(() => load(), 5_000);
      }
      return;
    }
    for (const node of $$('[data-season-left]')) node.textContent = timeLeft(left);
  }

  function renderNextSeason(next, currentLabel, now) {
    const boxes = $$('[data-season-countdown]');
    if (!boxes.length) return;
    const startsAt = next && isNum(next.startsAt) ? next.startsAt : null;
    const label = next && typeof next.label === 'string' ? next.label.trim().slice(0, 40) : '';
    if (startsAt === null || !label || startsAt <= now) {
      countdown.startsAt = null;
      for (const box of boxes) box.hidden = true;
      return;
    }
    countdown.startsAt = startsAt;
    // A böngésző órája tévedhet: a szerver idejéhez (a válasz Date fejlécéhez) igazítunk.
    countdown.skew = now - Date.now();
    for (const node of $$('[data-season-next]')) node.textContent = label;
    for (const node of $$('[data-season-current]')) node.textContent = currentLabel || 'mostani szezon';
    for (const node of $$('[data-season-start]')) {
      node.textContent = SEASON_DATE.format(new Date(startsAt));
      node.dateTime = new Date(startsAt).toISOString();
    }
    for (const box of boxes) box.hidden = false;
    tickCountdown();
    // Félpercenként elég (csak a szöveg változik, animáció nincs), és csak látható fülön.
    if (!countdown.timer) countdown.timer = setInterval(() => { if (!document.hidden) tickCountdown(); }, 30_000);
  }

  // --- A szerver pályái ([data-arena-maps]; a bot küldi: arena.maps) ----------------------------------------------
  // fromRotation: a lista a szerver mostani pályalistája (a Workshop-gyűjtemény), ilyenkor a még nem futott pályáé
  // lastSeenAt: null; különben (régebbi bot) az elmúlt 30 napban látott pályák.

  function renderMaps(maps, currentLabel, now, fromRotation) {
    const box = $('[data-arena-maps]');
    if (!box) return;
    const list = (Array.isArray(maps) ? maps : [])
      .filter((entry) => entry && typeof entry.label === 'string' && entry.label.trim() && (isNum(entry.lastSeenAt) || (fromRotation && entry.lastSeenAt == null)))
      .slice(0, 40);
    box.hidden = list.length === 0;
    if (!list.length) return;
    const title = $('[data-arena-maps-title]', box);
    if (title) title.textContent = fromRotation ? 'Pályák a szerveren' : 'Pályák az elmúlt 30 napból';
    const host = $('[data-arena-maps-list]', box);
    host.replaceChildren(...list.map((entry) => {
      const label = entry.label.trim().slice(0, 40);
      const isNow = Boolean(currentLabel) && label === currentLabel;
      const item = el('li', isNow ? 'maptile is-now' : 'maptile');
      item.append(el('span', 'maptile__name', label));
      const meta = isNow ? 'Most fut' : (isNum(entry.lastSeenAt) ? `Utoljára: ${ago(entry.lastSeenAt, now)}` : 'Új a listán');
      item.append(el('span', 'maptile__meta', meta));
      return item;
    }));
    const count = $('[data-arena-maps-count]', box);
    if (count) count.textContent = `· ${list.length} pálya`;
  }

  function markArenaUnavailable() {
    for (const box of $$('[data-arena]')) {
      if (box.dataset.state !== 'loading') continue;
      box.dataset.state = 'unknown';
      const badge = $('[data-arena-badge]', box);
      if (badge) badge.textContent = STATE_LABELS.unknown;
      const note = $('[data-arena-note]', box);
      if (note) note.textContent = STATE_NOTES.unknown;
    }
    for (const node of $$('[data-arena-ip]')) {
      if (node.textContent === '–') node.textContent = 'Most nem érhető el';
    }
    for (const host of $$('[data-arena-rows]')) {
      if ($('.lb__empty', host)) host.replaceChildren(el('li', 'lb__empty', 'A toplista most nem érhető el, nézz vissza kicsit később.'));
    }
    for (const host of $$('[data-feed]')) {
      if ($('.feed__empty', host) && /betöltése/.test(host.textContent)) {
        host.replaceChildren(el('li', 'feed__empty', 'A párbajfolyam most nem érhető el.'));
      }
    }
  }

  // Másolás egy kattintással: data-arena-copy="ip" a szerver címét (IP:port), az üres data-arena-copy a konzolparancsot
  // („connect IP:port”) másolja.
  function setupCopy() {
    for (const button of $$('[data-arena-copy]')) {
      const label = $('[data-arena-copy-label]', button);
      const original = label?.textContent ?? '';
      const ipOnly = button.dataset.arenaCopy === 'ip';
      const holdMs = Number(button.dataset.copyMs) || 2500;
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
        }, holdMs);
      });
    }
  }

  // Általános másolás gomb: data-copy="szöveg" (pl. a Támogatás oldalon a Steam-cserelink); a felirata
  // (data-copy-label) 2,5 másodpercre „Másolva!”-ra vált. Ha a böngésző nem engedi, a feliratból „Nem sikerült” lesz.
  function setupCopyText() {
    for (const button of $$('[data-copy]')) {
      const label = $('[data-copy-label]', button);
      const original = label?.textContent ?? '';
      let timer = 0;
      button.addEventListener('click', async () => {
        let ok = true;
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
        } catch {
          ok = false;
        }
        button.classList.toggle('is-copied', ok);
        if (label) label.textContent = ok ? 'Másolva!' : 'Nem sikerült';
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
  // Alapból az összesített nézet; a Community oldalon (data-board-default="week") a heti, ha a bot már küld heti adatot.
  const boardDefault = document.querySelector('[data-board]')?.dataset.boardDefault === 'week' ? 'week' : 'all';
  const board = { all: [], week: null, last: null, view: location.hash === WEEK_HASH ? 'week' : boardDefault, key: '' };

  function avatarNode(entry) {
    const url = typeof entry.avatarUrl === 'string' && entry.avatarUrl.startsWith(AVATAR_ORIGIN) ? entry.avatarUrl : null;
    const monogram = () => {
      // Az első látható karakter (a láthatatlan és formázó jeleket kihagyjuk, az összetett emojit nem vágjuk ketté).
      // Az első betű vagy szám jön (a fonetikus jeleket, pl. „ʖ”, kihagyjuk); ha egy sincs, és a név írásjellel
      // kezdődik (pl. „( ͡° ͜ʖ ͡°)”), egy semleges „?” – így nem egy magányos zárójel áll a körben.
      const raw = (entry.name || '').replace(/[\p{Cf}\p{Z}\p{M}]/gu, '');
      const letter = raw.search(/(?![\u0250-\u02ff])[\p{L}\p{N}]/u);
      const clean = letter >= 0 ? raw.slice(letter) : /^[\p{P}\p{S}]/u.test(raw) && !/^\p{Extended_Pictographic}/u.test(raw) ? '?' : raw;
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

  // --- Fiók: közös Steam-belépés (ugyanaz, mint a skinválasztóé) ---------------------------------------------------
  // A belépési kulcs a böngészőben marad (localStorage), az x-skins-session fejlécben megy; süti nincs. A név, a kép és
  // a saját profil címe (slug) csak megjelenítéshez van eltéve: minden művelet a kulccsal, a szerveren ellenőrződik.

  const RETURN_PATHS = /^\/(?:|kozosseg|1v1|1v1-toplista|1v1-elo|toplista|skins|kartya|parancsok|biztonsag|tamogatas|csapattars-keresese|jatekos(?:\/[0-9a-f]{10})?)$/;
  const storage = {
    get(area, key) {
      try { return window[area].getItem(key); } catch { return null; }
    },
    set(area, key, value) {
      try {
        if (value === null) window[area].removeItem(key);
        else window[area].setItem(key, value);
      } catch {
        // Tiltott tárhely: a belépés csak erre az oldalbetöltésre él.
      }
    },
  };
  const account = {
    token: null,
    info: null,
    listeners: new Set(),
    notify() { for (const listener of this.listeners) listener(this.info); },
  };

  function readAccount() {
    const token = storage.get('localStorage', TOKEN_KEY);
    account.token = token && TOKEN_RE.test(token) ? token : null;
    try {
      account.info = account.token ? JSON.parse(storage.get('localStorage', ACCOUNT_KEY) ?? 'null') : null;
    } catch {
      account.info = null;
    }
    // Az eltett adat csak ahhoz a belépéshez tartozik, amelyikkel lekértük (pl. a skinválasztón más fiókkal léptek be).
    if (account.info && account.info.key !== account.token.slice(0, 8)) account.info = null;
  }

  function randomState() {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function startLogin() {
    const state = randomState();
    storage.set('sessionStorage', STATE_KEY, state);
    const here = location.pathname.replace(/\/$/, '') || '/';
    const to = RETURN_PATHS.test(here) ? here : '/';
    location.assign(`/api/skins/login?state=${encodeURIComponent(state)}&to=${encodeURIComponent(to)}`);
  }

  async function refreshAccount() {
    if (!account.token) return;
    try {
      const response = await fetch('/api/account', { headers: { 'x-skins-session': account.token }, cache: 'no-store' });
      if (response.status === 401) {
        signOut(false);
        return;
      }
      const data = await response.json();
      if (!data.ok) return;
      account.info = { ...data.user, slug: data.profile?.slug ?? null, at: Date.now(), key: account.token.slice(0, 8) };
      storage.set('localStorage', ACCOUNT_KEY, JSON.stringify(account.info));
      account.notify();
    } catch {
      // Hálózati hiba: marad az eltett név és kép.
    }
  }

  function signOut(remote = true) {
    if (remote && account.token) {
      fetch('/api/skins/me', { method: 'DELETE', headers: { 'x-skins-session': account.token } }).catch(() => {});
    }
    account.token = null;
    account.info = null;
    storage.set('localStorage', TOKEN_KEY, null);
    storage.set('localStorage', ACCOUNT_KEY, null);
    account.notify();
  }

  // A Steamről visszatérve (a skinválasztón kívül): #login=<kulcs>&state=<…> vagy #error=<ok>.
  function readLoginReturn() {
    if ($('[data-skins]') || !location.hash) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const login = params.get('login');
    if (!login && !params.get('error')) return;
    history.replaceState(null, '', location.pathname + location.search);
    const expected = storage.get('sessionStorage', STATE_KEY);
    storage.set('sessionStorage', STATE_KEY, null);
    if (login && TOKEN_RE.test(login) && expected && params.get('state') === expected) {
      storage.set('localStorage', TOKEN_KEY, login);
      storage.set('localStorage', ACCOUNT_KEY, null);
    }
  }

  function renderAccountButton() {
    const button = $('[data-account]');
    if (!button) return;
    const info = account.info;
    const slot = $('[data-account-face]', button);
    const label = $('[data-account-label]', button);
    if (account.token && info) {
      button.setAttribute('aria-label', `Fiók: ${info.name ?? 'Steam-fiók'}`);
      button.title = info.name ?? 'Fiókom';
      button.classList.add('is-in');
      if (label) label.textContent = info.name ?? 'Fiókom';
      if (slot) {
        if (typeof info.avatar === 'string' && info.avatar.startsWith('https://avatars.fastly.steamstatic.com/')) {
          const img = el('img', 'account-btn__img');
          img.src = info.avatar;
          img.alt = '';
          img.width = 28;
          img.height = 28;
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.replaceWith(el('span', 'account-btn__mono', (info.name ?? '?').slice(0, 1).toUpperCase())), { once: true });
          slot.replaceChildren(img);
        } else {
          slot.replaceChildren(el('span', 'account-btn__mono', (info.name ?? '?').slice(0, 1).toUpperCase()));
        }
      }
    } else {
      button.setAttribute('aria-label', 'Belépés Steammel');
      button.title = 'Belépés Steammel';
      button.classList.remove('is-in');
      if (label) label.textContent = 'Belépés';
      slot?.replaceChildren();
    }
  }

  function setupAccount() {
    readLoginReturn();
    readAccount();
    const button = $('[data-account]');
    const menu = $('[data-account-menu]');
    const close = () => {
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      button?.setAttribute('aria-expanded', 'false');
    };
    const buildMenu = () => {
      if (!menu) return;
      const info = account.info;
      const items = [];
      const head = el('p', 'account-menu__who', info?.name ?? 'Steam-fiók');
      items.push(head);
      const link = (href, text) => {
        const a = el('a', 'account-menu__item', text);
        a.href = href;
        return a;
      };
      if (info?.slug) items.push(link(`/jatekos/${info.slug}`, 'Profilom'));
      else items.push(el('p', 'account-menu__note', 'Profilod az első 1v1 párbajod után lesz (5 percen belül).'));
      items.push(link('/skins', 'Skinjeim'));
      const out = el('button', 'account-menu__item account-menu__item--out', 'Kilépés');
      out.type = 'button';
      out.addEventListener('click', () => {
        close();
        signOut();
      });
      items.push(out);
      menu.replaceChildren(...items);
    };
    button?.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!account.token) {
        startLogin();
        return;
      }
      if (!menu) return;
      if (!menu.hidden) {
        close();
        return;
      }
      buildMenu();
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      $('a, button', menu)?.focus();
    });
    document.addEventListener('click', (event) => {
      if (menu && !menu.hidden && !menu.contains(event.target)) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menu && !menu.hidden) {
        close();
        button?.focus();
      }
    });
    for (const other of $$('[data-account-login]')) other.addEventListener('click', () => startLogin());
    account.listeners.add(renderAccountButton);
    renderAccountButton();
    const stale = !account.info || !isNum(account.info.at) || Date.now() - account.info.at > ACCOUNT_REFRESH_MS;
    if (account.token && stale) refreshAccount();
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

  // Az oldalak saját szkriptjei (pl. az 1v1 központ: arena-hub.js) ugyanebből az egy lekérésből dolgoznak: minden új adatnál
  // egy cs2hun:stats esemény megy ki ({ data, now, stale } vagy { error: true }), és a legutóbbi a window.cs2hun.stats-ban
  // is megvan (ha a szkript később indul). Így nincs második /api/stats-hívás.
  function announce(detail) {
    if (window.cs2hun) window.cs2hun.stats = detail;
    document.dispatchEvent(new CustomEvent('cs2hun:stats', { detail }));
  }

  async function load() {
    lastLoadAt = Date.now();
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) {
        markArenaUnavailable();
        markLfgUnavailable();
        if (!lastKey) renderHome(null, { failed: true });
        announce({ error: true });
        return;
      }
      const data = await response.json();
      const now = Date.parse(response.headers.get('date') ?? '') || Date.now();
      if (!data || data.empty) {
        renderArena(null, now, false);
        renderLfg(null, now, true);
        renderHome(null, { failed: true });
        announce({ data: null, now, stale: false });
        return;
      }
      const generatedAt = typeof data.generatedAt === 'number' ? data.generatedAt : Date.parse(data.generatedAt);
      const stale = Number.isFinite(generatedAt) && now - generatedAt > STALE_AFTER_MS;
      const key = `${data.generatedAt}|${data.liveAt ?? ''}|${stale}`;
      if (key === lastKey) return;
      lastKey = key;
      // Régi pillanatképnél az „online most” és a hangcsatorna száma nem élő; a taglétszám és a toplista igaz marad.
      renderStats(stale ? { ...data.stats, online: null, voiceNow: null } : data.stats);
      renderBoard(data.topLevels, data.weekly);
      renderArena(data.arena ?? null, now, stale);
      renderFeed(data.feed, now);
      renderLfg(data.lfg, now, stale || !data.liveAt || now - data.liveAt > STALE_LIVE_MS);
      renderHome(data, { stale, liveStale: stale || !data.liveAt || now - data.liveAt > STALE_LIVE_MS });
      // Az élő rész (aki fent van, párbajok száma) csak friss élő adatnál számít élőnek.
      announce({ data, now, stale, liveStale: stale || !data.liveAt || now - data.liveAt > STALE_LIVE_MS });
    } catch {
      // Hálózati hiba: marad a korábbi állapot (ha még nem volt, „Ismeretlen”), a következő körben újra próbáljuk.
      markArenaUnavailable();
      markLfgUnavailable();
      if (!lastKey) renderHome(null, { failed: true });
      announce({ error: true });
    }
  }

  // --- Indítás ------------------------------------------------------------------------------------------------

  function init() {
    const steps = [
      setupHashGuard, setupReveal, setupTopbar, setupAccount, setupBrandLinks, setupShowcase, setupBoardTabs, setupCopy, setupCopyText,
      setupMotionToggle, setupJumpNav, setupBotAnimation, setupConsent,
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
    // A profiloldal (player.js) segédei.
    window.cs2hun = {
      tierOf, TIER_LIMITS, TIERS, formatNumber, formatPoints, formatDuration, ago, el, isNum, weaponName, playerName, avatarNode, steamLink, vipBadge,
      tierNode, rowName, observeReveal, sentenceCase, stats: null,
      account: {
        get token() { return account.token; },
        get info() { return account.info; },
        onChange: (listener) => account.listeners.add(listener),
        refresh: refreshAccount,
        // A skinválasztó (skins.js) be- és kilépés után hívja: újraolvassa a tárolt kulcsot.
        reload() {
          readAccount();
          account.notify();
          if (account.token && !account.info) refreshAccount();
        },
        startLogin,
      },
    };
    document.dispatchEvent(new Event('cs2hun:ready'));
    // Élő adat csak ott kell, ahol van mit kirajzolni.
    if ($('main [data-stat], [data-home-arena], [data-board-rows], [data-arena], [data-arena-rows], [data-feed], [data-lfg-live], [data-hub]')) {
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
