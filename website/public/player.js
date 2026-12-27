// A játékosprofil oldala (cs2hun.hu/jatekos/<slug>; sablon: jatekos.html). Az adatokat a functions/jatekos/[slug].js
// írja a main data-profile attribútumába (a CSP miatt nincs beágyazott szkript): név, kép, ELO, legjobb ELO, párbajok
// száma, a 90 napos ELO-görbe napi záróértékei és a legutóbbi párbajok. 2026-12-07 óta (a tulajdonos kérése, a korábbi
// döntést felülírva) a szezon győzelem–vereség mérlege, győzelmi és fejlövés-aránya, kedvenc fegyvere és játékideje is.
// Állapotok: data-profile="" (a /jatekos kezdőoldal), "missing" (nincs ilyen játékos), egyébként JSON (a profil).
// A saját profilon (Steammel belépve, a fiók slugja egyezik) a rangkártya-szerkesztő gombja: a bot a /párosítás paranccsal
// összekötött Discord-tagnak küldi el privát üzenetben a linket (a böngésző a linket nem kapja meg).
// 2026-12-22 óta (a tulajdonos kérése) az ellenfelek elleni mérleg és két játékos összevetése is itt van (profile.rivals;
// setupRivals). Az összevetéshez a másik játékos adatlapja külön kérés (/api/arena/profile), csak ha a látogató kéri; a
// választás a címbe kerül (?vs=<slug>), így elküldhető.
// 2026-12-24 óta (a tulajdonos kérése) a teljes párbajnapló is itt van, kérésre töltve és szűrhetően (setupLog, duel-log.js).
// Minden név és szöveg textContent-ként kerül be; a görbe SVG, animáció nélkül.
(() => {
  'use strict';

  const main = document.querySelector('main[data-profile]');
  if (!main) return;

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DAY_MS = 24 * 60 * 60_000;
  const HOUR_MS = 60 * 60_000;
  // A párbajnapló ennyi soronként jelenik meg.
  const LOG_STEP = 50;
  const POLL_MS = 3000;
  const POLL_LIMIT_MS = 90_000;
  const dayFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' });
  const fullFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' });

  const dateFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const clockFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });
  const exactFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'medium', timeStyle: 'medium' });

  function parse() {
    const raw = main.dataset.profile ?? '';
    if (raw === '') return { state: 'index' };
    if (raw === 'missing') return { state: 'missing' };
    try {
      const profile = JSON.parse(raw);
      if (profile && typeof profile.name === 'string' && Number.isFinite(profile.elo)) return { state: 'profile', profile };
    } catch {
      // Hibás adat: a „nincs ilyen” állapot.
    }
    return { state: 'missing' };
  }

  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  }

  // Az ELO 4 óta (2026-12-15) a pont tizedesre pontos: magyar tizedesvesszővel (a site.js formatPoints-a; régi site.js-nél
  // a szám maga).
  const points = (value) => (typeof window.cs2hun?.formatPoints === 'function' ? window.cs2hun.formatPoints(value) : String(Math.abs(value)));
  const signed = (value) => (value > 0 ? `+${points(value)}` : value < 0 ? `−${points(value)}` : '±0');

  // --- Fejléc -------------------------------------------------------------------------------------------------

  function renderHead(h, profile) {
    const avatar = $('[data-p-avatar]');
    if (avatar) avatar.replaceChildren(h.avatarNode({ name: profile.name, avatarUrl: profile.avatarUrl }));
    $('[data-p-name]').textContent = profile.name;
    const tier = h.tierOf(profile.elo, profile.tier);
    const tierLine = $('[data-p-tier]');
    if (tierLine) {
      const chip = h.el('span', `tier tier--${tier.group}`, tier.name);
      tierLine.replaceChildren(chip);
      // VIP: a közösség támogatója (a bot küldi; régi gyorsítótárazott profilban nincs, akkor nincs jelvény).
      if (profile.vip === true && typeof h.vipBadge === 'function') tierLine.append(h.vipBadge());
      if (!profile.linked) tierLine.append(h.el('span', 'phead__alias', 'játékbeli név'));
      const steam = typeof h.steamLink === 'function' ? h.steamLink(profile.steam) : null;
      if (steam) tierLine.append(steam);
    }
    $('[data-p-elo]').textContent = h.formatNumber(profile.elo);
    const rank = $('[data-p-rank]');
    if (h.isNum(profile.rank)) {
      rank.replaceChildren(document.createTextNode(`#${profile.rank}`));
      if (h.isNum(profile.total)) rank.append(h.el('small', '', ` / ${h.formatNumber(profile.total)}`));
    } else {
      rank.textContent = '–';
    }
    $('[data-p-best]').textContent = h.isNum(profile.bestElo) ? h.formatNumber(profile.bestElo) : '–';
    $('[data-p-duels]').textContent = h.isNum(profile.duels) ? h.formatNumber(profile.duels) : '–';
    $('[data-p-numbers]').hidden = false;
    renderDots(h, profile);

    const now = Date.now();
    const meta = [];
    // A futó ELO-szezon (az ELO, a helyezés és a párbajok erre vonatkoznak).
    if (typeof profile.season === 'string' && profile.season.trim()) meta.push(profile.season.trim().slice(0, 40));
    if (h.isNum(profile.lastDuelAt)) meta.push(`Utolsó párbaj: ${h.ago(profile.lastDuelAt, now)}`);
    if (h.isNum(profile.updatedAt)) meta.push(`frissítve ${h.ago(profile.updatedAt, now)}`);
    $('[data-p-meta]').textContent = meta.join(' · ');
    $('[data-p-actions]').hidden = false;
  }

  // A fejléc pontjai az ELO-t írják ki, egy pont egy párbaj. Kevés párbajnál a szám nem lenne olvasható, ezért ott több pont
  // van, és a felirat elmarad (ahogy a nagyon sok párbajnál is, ahol már kevesebb pont rajzolja ki).
  const DOTS_MIN = 320;
  const DOTS_MAX = 5000;

  function renderDots(h, profile) {
    const slot = $('[data-p-dots]');
    const field = slot?.closest('[data-field]');
    if (!field) return;
    const duels = h.isNum(profile.duels) ? profile.duels : 0;
    slot.dataset.text = String(profile.elo);
    slot.dataset.dots = 'text';
    field.dataset.count = String(Math.min(DOTS_MAX, Math.max(DOTS_MIN, duels)));
    const note = $('[data-p-dots-note]');
    if (note && duels >= DOTS_MIN && duels <= DOTS_MAX) note.textContent = '. Egy pont egy párbaj.';
  }

  // --- A szezon számai (győzelem, vereség, arány, fejlövés, kedvenc fegyver, játékidő) -----------------------------
  // A bot 2026-12-07 óta küldi őket; régi (még nem frissült) profilnál a sor rejtve marad, kitalált érték nincs.

  function playtimeText(h, seconds) {
    if (!h.isNum(seconds) || seconds < 0) return '–';
    if (seconds < 3600) return `${Math.round(seconds / 60)} perc`;
    const hours = seconds / 3600;
    return hours < 10 ? `${hours.toFixed(1).replace('.', ',')} óra` : `${h.formatNumber(hours)} óra`;
  }

  function renderStats(h, profile) {
    const box = $('[data-p-stats]');
    if (!box || !h.isNum(profile.wins) || !h.isNum(profile.losses)) return;
    const total = profile.wins + profile.losses;
    const rate = total > 0 ? profile.wins / total : null;
    const values = {
      wins: h.formatNumber(profile.wins),
      losses: h.formatNumber(profile.losses),
      rate: rate === null ? '–' : `${Math.round(rate * 100)}%`,
      hs: h.isNum(profile.hs) ? `${profile.hs}%` : '–',
      weapon: h.weaponName(profile.weapon) ?? '–',
      playtime: playtimeText(h, profile.playtime),
    };
    for (const node of main.querySelectorAll('[data-p-stat]')) node.textContent = values[node.dataset.pStat] ?? '–';
    const bar = $('[data-p-rate]', box);
    if (bar) bar.style.setProperty('--rate', rate === null ? '0' : rate.toFixed(3));
    // Várható pont (ELO 4, 2026-12-15): egyenlő erős ellenféllel most mennyit érne a győzelem és mennyibe kerülne a vereség.
    const even = $('[data-p-even]', box);
    if (even) {
      const ok = profile.even && h.isNum(profile.even.win) && h.isNum(profile.even.loss);
      even.hidden = !ok;
      if (ok) {
        even.replaceChildren(
          h.el('span', 'pstats__even-label', 'Egyenlő erős ellenféllel most'),
          h.el('span', 'pstats__even-win', `győzelem ${signed(profile.even.win)}`),
          h.el('span', 'pstats__even-loss', `vereség ${signed(-profile.even.loss)}`),
        );
        if (profile.even.calibrating === true) even.append(h.el('span', 'pstats__even-note', 'még kalibrálódsz: nagyobbakat lépsz'));
        // A magyarázó oldal (2026-12-16): miért annyi a pont.
        const how = h.el('a', 'pstats__even-how', 'Hogyan számol?');
        how.href = '/1v1-elo#pontok';
        even.append(how);
      }
    }
    box.hidden = false;
  }

  // --- ELO-görbe (napi záróértékek; egy vonal, rámutatásra függőleges jelölő és érték) ---------------------------

  // A rajz a doboz valódi szélességében készül (1 egység = 1 képpont), így telefonon is olvasható; méretváltáskor újra.
  const PAD = { top: 18, right: 14, bottom: 30, left: 46 };

  function chartPoints(h, profile) {
    const points = (Array.isArray(profile.history) ? profile.history : [])
      .filter((point) => Array.isArray(point) && h.isNum(point[0]) && h.isNum(point[1]))
      .map(([at, elo]) => ({ at, elo }));
    const last = points.at(-1);
    if (!last) return points;
    // A görbe a mai napig tart: az utolsó párbaj óta az ELO nem változott (különben a profil is frissült volna). Így
    // annál is olvasható, aki csak egy napja játszik (a pontjai nem nyomódnak egy függőleges vonallá).
    const now = Math.max(Date.now(), h.isNum(profile.updatedAt) ? profile.updatedAt : 0);
    if (now - last.at >= HOUR_MS) points.push({ at: now, elo: profile.elo });
    else if (last.elo !== profile.elo) points.push({ at: Math.max(now, last.at + 1), elo: profile.elo });
    return points;
  }

  function renderChart(h, profile) {
    const host = $('[data-p-chart]');
    const range = $('[data-p-range]');
    const points = chartPoints(h, profile);
    if (points.length < 2) {
      host.replaceChildren(h.el('p', 'pchart__empty', 'Ehhez még kevés a párbaj: a görbe néhány nap játék után rajzolódik ki.'));
      range.textContent = '';
      return;
    }
    const first = points[0];
    const last = points.at(-1);
    const change = last.elo - first.elo;
    range.textContent = `${dayFormat.format(first.at)} – ${dayFormat.format(last.at)} · ${signed(change)} ELO`;
    const frame = h.el('div', 'pchart__slot');
    host.replaceChildren(frame, chartTable(h, points));
    let width = 0;
    const draw = () => {
      const next = Math.round(frame.clientWidth);
      if (!next || Math.abs(next - width) < 2) return;
      width = next;
      drawChart(h, frame, points, Math.max(260, width));
    };
    draw();
    if (typeof ResizeObserver === 'function') {
      let queued = false;
      new ResizeObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          draw();
        });
      }).observe(frame);
    }
  }

  function drawChart(h, frame, points, W) {
    const H = W < 520 ? 220 : 260;
    const first = points[0];
    const last = points.at(-1);

    let min = Math.min(...points.map((p) => p.elo));
    let max = Math.max(...points.map((p) => p.elo));
    const span = Math.max(50, max - min);
    min = Math.floor((min - span * 0.12) / 10) * 10;
    max = Math.ceil((max + span * 0.12) / 10) * 10;
    const t0 = first.at;
    const t1 = Math.max(last.at, t0 + DAY_MS);
    const x = (at) => PAD.left + ((at - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (elo) => PAD.top + (1 - (elo - min) / (max - min)) * (H - PAD.top - PAD.bottom);

    const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'pchart__svg', role: 'img' });
    chart.setAttribute('aria-label', `ELO-görbe: ${dayFormat.format(first.at)} ${first.elo}, ${dayFormat.format(last.at)} ${last.elo}.`);

    // Rácsvonalak: a rangok határai a látható tartományban (legfeljebb 5), különben kerek értékek.
    const grid = svg('g', { class: 'pchart__grid' });
    const tiers = svg('g', { class: 'pchart__tiers' });
    let limits = h.TIER_LIMITS.filter((limit) => limit > min && limit < max);
    if (limits.length > 5) limits = limits.filter((_, index) => index % Math.ceil(limits.length / 5) === 0);
    const lines = limits.length ? limits : [min + (max - min) / 2].map((v) => Math.round(v / 10) * 10);
    for (const value of lines) {
      const gy = y(value);
      grid.append(svg('line', { x1: PAD.left, x2: W - PAD.right, y1: gy, y2: gy }));
      const label = svg('text', { x: PAD.left - 8, y: gy + 4, class: 'pchart__ylabel', 'text-anchor': 'end' });
      label.textContent = String(value);
      grid.append(label);
      if (limits.length) {
        const tier = svg('text', { x: W - PAD.right, y: gy - 6, class: 'pchart__tier', 'text-anchor': 'end' });
        tier.textContent = h.tierOf(value).short;
        tiers.append(tier);
      }
    }
    grid.append(svg('line', { x1: PAD.left, x2: W - PAD.right, y1: H - PAD.bottom, y2: H - PAD.bottom, class: 'pchart__base' }));
    // A kezdő és a záró nap; ha ugyanaz a nap, vagy nem fér el egymás mellett, csak a záró.
    const sameDay = dayFormat.format(first.at) === dayFormat.format(last.at) || x(last.at) - x(first.at) < 90;
    const ends = sameDay ? [[last.at, 'end']] : [[first.at, 'start'], [last.at, 'end']];
    for (const [at, anchor] of ends) {
      const label = svg('text', { x: x(at), y: H - 8, class: 'pchart__xlabel', 'text-anchor': anchor });
      label.textContent = dayFormat.format(at);
      grid.append(label);
    }
    chart.append(grid);

    const path = points.map((p, index) => `${index ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.elo).toFixed(1)}`).join(' ');
    const bottom = (H - PAD.bottom).toFixed(1);
    chart.append(svg('path', { d: `${path} L${x(last.at).toFixed(1)} ${bottom} L${x(first.at).toFixed(1)} ${bottom} Z`, class: 'pchart__area' }));
    // A rangnevek a kitöltés fölött, a vonal alatt (a vonal átfuthat rajtuk; a háttérszínű körvonal olvashatóvá teszi).
    chart.append(tiers);
    chart.append(svg('path', { d: path, class: 'pchart__line' }));
    chart.append(svg('circle', { cx: x(last.at), cy: y(last.elo), r: 5, class: 'pchart__end' }));

    // Rámutatás: a legközelebbi nap (egér, érintés, billentyűzet).
    const cursor = svg('g', { class: 'pchart__cursor' });
    const hair = svg('line', { y1: PAD.top, y2: H - PAD.bottom });
    const dot = svg('circle', { r: 5 });
    cursor.append(hair, dot);
    cursor.setAttribute('visibility', 'hidden');
    chart.append(cursor);

    const tip = h.el('div', 'pchart__tip');
    tip.hidden = true;
    const tipValue = h.el('strong', '');
    const tipDay = h.el('span', '');
    tip.append(tipValue, tipDay);

    const plot = h.el('div', 'pchart__frame');
    plot.tabIndex = 0;
    plot.setAttribute('aria-label', 'ELO-görbe: a nyilakkal napról napra léphetsz');
    plot.append(chart, tip);
    frame.replaceChildren(plot);

    let current = -1;
    const show = (index) => {
      current = Math.max(0, Math.min(points.length - 1, index));
      const point = points[current];
      const px = x(point.at);
      const py = y(point.elo);
      hair.setAttribute('x1', px);
      hair.setAttribute('x2', px);
      dot.setAttribute('cx', px);
      dot.setAttribute('cy', py);
      cursor.setAttribute('visibility', 'visible');
      tipValue.textContent = `${h.formatNumber(point.elo)} ELO`;
      tipDay.textContent = fullFormat.format(point.at);
      tip.hidden = false;
      const box = plot.getBoundingClientRect();
      const left = (px / W) * box.width;
      const top = (py / H) * box.height;
      const flip = left > box.width - 150;
      tip.style.transform = `translate(${Math.round(flip ? left - 12 : left + 12)}px, ${Math.round(top - 18)}px) translateX(${flip ? '-100%' : '0'})`;
    };
    const hide = () => {
      cursor.setAttribute('visibility', 'hidden');
      tip.hidden = true;
      current = -1;
    };
    const nearest = (clientX) => {
      const box = plot.getBoundingClientRect();
      const vx = ((clientX - box.left) / box.width) * W;
      let best = 0;
      for (let i = 1; i < points.length; i += 1) {
        if (Math.abs(x(points[i].at) - vx) < Math.abs(x(points[best].at) - vx)) best = i;
      }
      return best;
    };
    plot.addEventListener('pointermove', (event) => show(nearest(event.clientX)));
    plot.addEventListener('pointerdown', (event) => show(nearest(event.clientX)));
    plot.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') hide(); });
    plot.addEventListener('blur', hide);
    plot.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        show(current < 0 ? points.length - 1 : current + (event.key === 'ArrowRight' ? 1 : -1));
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        show(event.key === 'Home' ? 0 : points.length - 1);
      } else if (event.key === 'Escape') {
        hide();
      }
    });
  }

  // Táblázatos nézet (a görbe értékei felolvasóval és rámutatás nélkül is elérhetők).
  function chartTable(h, points) {
    const details = h.el('details', 'pchart__table');
    details.append(h.el('summary', '', 'Napi értékek táblázatban'));
    const table = h.el('table', '');
    const head = h.el('tr', '');
    head.append(h.el('th', '', 'Nap'), h.el('th', '', 'ELO'));
    const thead = h.el('thead', '');
    thead.append(head);
    const body = h.el('tbody', '');
    for (const point of [...points].reverse()) {
      const row = h.el('tr', '');
      row.append(h.el('td', '', fullFormat.format(point.at)), h.el('td', '', h.formatNumber(point.elo)));
      body.append(row);
    }
    table.append(thead, body);
    details.append(table);
    return details;
  }

  // A rang-sáv: mennyi hiányzik a következő rangig.
  function renderTrack(h, profile) {
    const track = $('[data-p-track]');
    const next = $('[data-p-next]');
    const tier = h.tierOf(profile.elo, profile.tier);
    const limits = h.TIER_LIMITS;
    if (tier.index >= limits.length) {
      track.replaceChildren(h.el('span', 'ptrack__fill ptrack__fill--full'));
      next.textContent = 'Global Elite: ez a legmagasabb rang.';
      return;
    }
    const from = tier.index ? limits[tier.index - 1] : limits[0] - 50;
    const to = limits[tier.index];
    const share = Math.max(0.02, Math.min(1, (profile.elo - from) / (to - from)));
    const fill = h.el('span', 'ptrack__fill');
    fill.style.transform = `scaleX(${share.toFixed(3)})`;
    track.replaceChildren(fill);
    const nextTier = h.tierOf(to);
    next.replaceChildren(
      document.createTextNode(`Még ${h.formatNumber(to - profile.elo)} ELO: `),
      h.el('span', `tier tier--${nextTier.group}`, nextTier.name),
    );
  }

  // --- Legutóbbi párbajok -------------------------------------------------------------------------------------------

  function renderRecent(h, profile) {
    const host = $('[data-p-recent]');
    const items = (Array.isArray(profile.recent) ? profile.recent : []).filter((item) => item && item.opponent);
    if (!items.length) {
      host.replaceChildren(h.el('li', 'feed__empty', 'Még nincs párbaj a listában.'));
      return;
    }
    const now = Date.now();
    host.replaceChildren(...items.map((item) => duelRow(h, {
      ...item,
      // A bot a pont nagyságát küldi; a vereségnél ennyit veszített.
      change: item.rated === false || !h.isNum(item.change) ? null : item.change,
    }, h.isNum(item.at) ? h.ago(item.at, now) : '')));
  }

  // Egy párbaj sora (a legutóbbiaknál és a párbajnaplóban): eredmény, ellenfél, fegyver, pont, időpont.
  function duelRow(h, duel, when) {
    const li = h.el('li', `pduel ${duel.won ? 'pduel--win' : 'pduel--loss'}`);
    li.append(h.el('span', 'pduel__res', duel.won ? 'Győzelem' : 'Vereség'));
    const who = h.el('span', 'pduel__who');
    who.append(h.el('span', 'pduel__vs', 'ellen'), h.playerName(duel.opponent.name ?? '?', duel.opponent.slug, 'pduel__name'));
    li.append(who);
    const how = h.el('span', 'pduel__how');
    const weapon = h.weaponName(duel.weapon);
    if (weapon) how.append(h.el('span', 'kf__weapon', weapon));
    if (duel.hs) {
      const hs = h.el('span', 'kf__hs', 'HS');
      hs.title = 'Fejlövés';
      how.append(hs);
    }
    li.append(how);
    const change = h.el('span', 'pduel__elo');
    if (duel.change === null) {
      change.textContent = 'nem számított';
      change.classList.add('pduel__elo--off');
    } else {
      change.textContent = signed(duel.won ? duel.change : -duel.change);
    }
    const time = h.el('time', 'pduel__ago', when);
    if (h.isNum(duel.at)) {
      time.dateTime = new Date(duel.at).toISOString();
      time.title = exactFormat.format(new Date(duel.at));
    }
    li.append(change, time);
    return li;
  }

  // --- Párbajnapló (2026-12-24, a tulajdonos kérése): a teljes elérhető mérkőzéstörténet ------------------------------
  // Csak az „Összes párbaj” gombra (vagy a ?parbajok=… linkre) töltődik le, és LOG_STEP soronként jelenik meg, hogy több ezer
  // párbajnál se lassuljon az oldal. A szűrés a böngészőben megy; a kiválasztott ellenfél a címbe kerül, így elküldhető
  // (?parbajok=<slug>, mindenkinél ?parbajok=mind). Az oldal csak a tényeket mutatja, nem minősít.

  async function loadDuels(slug) {
    const days = [];
    let before = null;
    do {
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(`/api/arena/duels?slug=${slug}${before === null ? '' : `&before=${before}`}`, { headers: { accept: 'application/json' } });
      // eslint-disable-next-line no-await-in-loop
      const data = await response.json();
      if (!response.ok || !data?.ok || !Array.isArray(data.days)) throw new Error(data?.error ?? String(response.status));
      days.push(...data.days);
      before = Number.isInteger(data.before) && (before === null || data.before < before) ? data.before : null;
    } while (before !== null);
    return window.cs2hunDuels.unpack(days);
  }

  function setupLog(h, profile) {
    const { filter, summarize, group } = window.cs2hunDuels;
    const section = $('#parbajok');
    const more = $('[data-p-log-more]', section);
    const status = $('[data-p-log-status]', section);
    const list = $('[data-p-recent]', section);
    const who = $('#log-who', section);
    const result = $('#log-result', section);
    const when = $('#log-when', section);
    const seasonSince = h.isNum(profile.seasonSince) ? profile.seasonSince : 0;
    let duels = null;
    let loading = false;
    let rivals = [];
    let rival = null;
    let shown = [];
    let days = new Map();
    let drawn = 0;

    const setAddress = () => {
      const url = new URL(location.href);
      url.searchParams.set('parbajok', SLUG_RE.test(rival ?? '') ? rival : 'mind');
      history.replaceState(history.state, '', url);
    };

    // A nap fejléce: dátum, és a nap (szűrt) párbajainak mérlege.
    function dayRow(duel) {
      const sum = days.get(duel.day);
      const li = h.el('li', 'plog__day');
      li.append(h.el('h3', 'plog__date', dateFormat.format(new Date(duel.at))),
        h.el('p', 'plog__daysum', `${h.formatNumber(sum.count)} párbaj, ${score(sum.wins, sum.losses)}, ${signed(sum.points)} ELO`));
      return li;
    }

    function drawMore() {
      const rows = [];
      for (let i = drawn; i < Math.min(drawn + LOG_STEP, shown.length); i += 1) {
        if (i === 0 || shown[i].day !== shown[i - 1].day) rows.push(dayRow(shown[i]));
        rows.push(duelRow(h, shown[i], clockFormat.format(new Date(shown[i].at))));
      }
      list.append(...rows);
      drawn = Math.min(drawn + LOG_STEP, shown.length);
      const left = shown.length - drawn;
      more.hidden = left === 0;
      more.textContent = left > LOG_STEP ? `További ${LOG_STEP} párbaj (még ${h.formatNumber(left)})` : `További ${left} párbaj`;
    }

    function render() {
      const [kind, value] = when.value.split(':');
      shown = filter(duels, {
        rival,
        result: result.value || null,
        day: kind === 'day' ? value : null,
        since: kind === 'season' ? seasonSince : null,
        until: kind === 'earlier' ? seasonSince : null,
      });
      days = new Map(group(shown, 'day').map(({ id, items }) => [id, summarize(items)]));
      const sum = summarize(shown);
      const cells = [
        ['Párbaj', h.formatNumber(sum.count)],
        ['Győzelem–vereség', score(sum.wins, sum.losses)],
        ['ELO összesen', signed(sum.points)],
        ['Nem számított', h.formatNumber(sum.off)],
      ];
      $('[data-p-log-sum]', section).replaceChildren(...cells.map(([label, text]) => {
        const cell = h.el('div');
        cell.append(h.el('dt', '', label), h.el('dd', '', text));
        return cell;
      }));
      drawn = 0;
      list.replaceChildren();
      if (shown.length) {
        drawMore();
      } else {
        more.hidden = true;
        list.append(h.el('li', 'feed__empty', 'Nincs ilyen párbaj. Válassz másik ellenfelet, eredményt vagy időszakot.'));
      }
    }

    function fillPeriods() {
      const option = (value, label) => {
        const node = h.el('option', '', label);
        node.value = value;
        return node;
      };
      const hasEarlier = duels.some((duel) => duel.at < seasonSince);
      const byDay = h.el('optgroup');
      byDay.label = 'Egy nap';
      byDay.append(...group(duels, 'day').map(({ id, items }) => option(`day:${id}`, `${dayFormat.format(new Date(items[0].at))} (${items.length})`)));
      when.replaceChildren(option('', 'Bármikor'),
        ...(hasEarlier ? [option('season', profile.season || 'Ez a szezon'), option('earlier', 'Korábbi szezon')] : []), byDay);
      // A profil többi része a futó szezonról szól: ha van korábbi párbaj is, elsőre itt is az látszik.
      if (hasEarlier && duels[0].at >= seasonSince) when.value = 'season';
    }

    const pick = (id) => {
      rival = rivals.some((row) => row.id === id) ? id : null;
      who.value = rivals.find((row) => row.id === rival)?.name ?? '';
      setAddress();
      render();
    };

    async function open({ against = null, reveal = false } = {}) {
      const scroll = () => {
        if (reveal) section.scrollIntoView({ behavior: document.documentElement.dataset.motion === 'off' ? 'auto' : 'smooth', block: 'start' });
      };
      if (loading) return;
      if (!duels) {
        loading = true;
        more.disabled = true;
        status.textContent = 'Betöltés…';
        try {
          duels = await loadDuels(profile.slug);
        } catch {
          status.textContent = 'A párbajok most nem érhetők el, próbáld újra kicsit később.';
          return;
        } finally {
          loading = false;
          more.disabled = false;
        }
        status.textContent = '';
        if (!duels.length) {
          duels = null;
          status.textContent = 'A teljes lista még készül, nézz vissza pár perc múlva.';
          return;
        }
        rivals = group(duels, 'rival').map(({ id, items }) => ({
          id, name: items[0].opponent.name, key: fold(items[0].opponent.name), note: `${h.formatNumber(items.length)} párbaj`,
        }));
        fillPeriods();
        $('[data-p-log-title]', section).textContent = 'Párbajok';
        $('[data-p-log]', section).hidden = false;
      }
      pick(against);
      scroll();
    }

    more.hidden = !(profile.duels > 0);
    if (profile.duels > 0) more.textContent = `Összes párbaj (${h.formatNumber(profile.duels)})`;
    more.addEventListener('click', () => {
      if (duels) drawMore();
      else open();
    });
    result.addEventListener('change', render);
    when.addEventListener('change', render);
    // Ellenfél: üresen a leggyakoribbak, gépelésre a névre illők; a kiürített mező újra mindenkit mutat.
    setupPicker(h, {
      form: $('[data-p-log-form]', section),
      box: $('.plog__field--who', section),
      input: who,
      found: $('[data-p-log-found]', section),
      search: (query) => (query ? searchPlayers(rivals, query) : rivals).slice(0, VS_FOUND),
      onPick: (row) => pick(row.id),
    });
    who.addEventListener('input', () => {
      if (!who.value.trim() && rival) pick(null);
    });
    // Másik ellenfélhez elég rákattintani és gépelni.
    who.addEventListener('focus', () => who.select());

    // Az „Egymás ellen” összevetéséből: a két játékos párbajai.
    main.addEventListener('cs2hun:duels', (event) => open({ against: event.detail, reveal: true }));
    const wanted = new URL(location.href).searchParams.get('parbajok') ?? '';
    if (wanted === 'mind' || SLUG_RE.test(wanted)) open({ against: wanted, reveal: true });
  }

  // --- Korábbi szezonok (a bot a lezárt szezonok végeredményét küldi; pl. „Tesztszezon: 1182 ELO, 1. hely / 34”) ----

  function renderSeasons(h, profile) {
    const box = $('[data-p-seasons]');
    const list = $('[data-p-seasons-list]');
    if (!box || !list) return;
    const seasons = (Array.isArray(profile.seasons) ? profile.seasons : [])
      .filter((item) => item && typeof item.label === 'string' && h.isNum(item.elo))
      .slice(0, 12);
    box.hidden = !seasons.length;
    list.replaceChildren(...seasons.map((item) => {
      const li = h.el('li', 'pseason');
      li.append(h.el('span', 'pseason__label', item.label.slice(0, 40)));
      li.append(h.el('span', 'pseason__elo', `${h.formatNumber(item.elo)} ELO`));
      const place = h.isNum(item.rank)
        ? `${item.rank}. hely${h.isNum(item.total) ? ` / ${h.formatNumber(item.total)}` : ''}`
        : 'nem került a toplistára';
      li.append(h.el('span', 'pseason__rank', place));
      if (h.isNum(item.bestElo)) li.append(h.el('span', 'pseason__best', `legjobb: ${h.formatNumber(item.bestElo)}`));
      return li;
    }));
  }

  // --- Egymás ellen: a szezon mérlege az ellenfelek ellen, és két játékos összevetése --------------------------------
  // profile.rivals (a bot arenaWebsite.buildRivals-a): { count, top, best, worst, all } – top/best/worst: { slug, name,
  // wins, losses } a profil gazdájának szemszögéből, all: slug → [győzelem, vereség].

  const SLUG_RE = /^[0-9a-f]{10}$/;
  const VS_FOUND = 8;
  const isCount = (value) => Number.isInteger(value) && value >= 0;
  const validRival = (row) => Boolean(row) && SLUG_RE.test(row.slug) && typeof row.name === 'string' && isCount(row.wins) && isCount(row.losses);

  // „12–8”, a győzelem elöl.
  const score = (wins, losses) => `${wins}–${losses}`;

  // A mérleg két játékos között [győzelem, vereség] az „a” szemszögéből. Mindkét profilban benne van; a frissebb (amelyikben
  // több a párbaj) számít. null: egyik profil sem tudja (régi profil), [0, 0]: még nem párbajoztak.
  function headToHead(a, b) {
    const own = a.rivals?.all ? a.rivals.all[b.slug] ?? [0, 0] : null;
    const other = b.rivals?.all ? [...(b.rivals.all[a.slug] ?? [0, 0])].reverse() : null;
    const valid = [own, other].filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isCount));
    return valid.sort((x, y) => (y[0] + y[1]) - (x[0] + x[1]))[0] ?? null;
  }

  function balanceBar(h, wins, losses) {
    const bar = h.el('span', 'pbalance');
    bar.setAttribute('aria-hidden', 'true');
    bar.style.setProperty('--rate', wins + losses ? (wins / (wins + losses)).toFixed(3) : '0.5');
    return bar;
  }

  function setupRivals(h, profile) {
    const box = $('[data-p-rivals]');
    const rivals = profile.rivals;
    if (!box || !rivals || !isCount(rivals.count) || !rivals.count || typeof rivals.all !== 'object') return;
    const top = (Array.isArray(rivals.top) ? rivals.top : []).filter(validRival);
    if (!top.length) return;
    box.hidden = false;
    $('[data-p-rivals-count]').textContent = `${h.formatNumber(rivals.count)} ellenfél ebben a szezonban`;

    // A három kiemelt ellenfél.
    const tops = [
      ['Legnagyobb rivális', 'a legtöbb közös párbaj', top[0]],
      ['Kedvenc ellenfél', 'a legjobb mérleg', rivals.best],
      ['Legnehezebb ellenfél', 'a legrosszabb mérleg', rivals.worst],
    ];
    $('[data-p-rival-tops]').replaceChildren(...tops.map(([label, note, row]) => {
      const item = h.el('div', 'ptop');
      const dt = h.el('dt', '', label);
      dt.append(h.el('small', '', note));
      const dd = h.el('dd');
      if (validRival(row)) dd.append(h.el('b', 'ptop__score', score(row.wins, row.losses)), h.playerName(row.name, row.slug, 'ptop__name'));
      else dd.append(h.el('span', 'ptop__none', 'Még nincs: legalább 5 közös párbaj kell hozzá.'));
      item.append(dt, dd);
      return item;
    }));

    const result = $('[data-p-vs-result]');
    const status = $('[data-p-vs-status]');
    const buttons = new Map();
    let asked = 0;

    $('[data-p-rival-list]').replaceChildren(...top.map((row) => {
      const li = h.el('li', 'prival');
      const button = h.el('button', 'prival__vs', 'Összevetés');
      button.type = 'button';
      button.setAttribute('aria-label', `Összevetés: ${row.name}`);
      button.addEventListener('click', () => compare(row.slug, { reveal: true }));
      buttons.set(row.slug, button);
      const scoreNode = h.el('span', 'prival__score', score(row.wins, row.losses));
      scoreNode.setAttribute('aria-label', `${row.wins} győzelem, ${row.losses} vereség`);
      li.append(h.playerName(row.name, row.slug, 'prival__name'), balanceBar(h, row.wins, row.losses), scoreNode, button);
      return li;
    }));

    const setAddress = (slug) => {
      const url = new URL(location.href);
      url.searchParams.set('vs', slug);
      history.replaceState(history.state, '', url);
    };

    // A két játékos egymás mellett. A jobbik érték vastag; a párbajok számánál és a játékidőnél nincs „jobbik”.
    function drawComparison(other) {
      const rateOf = (p) => (h.isNum(p.wins) && h.isNum(p.losses) && p.wins + p.losses > 0 ? p.wins / (p.wins + p.losses) : null);
      const number = (value) => (h.isNum(value) ? h.formatNumber(value) : '–');
      const rows = [
        ['ELO', (p) => p.elo, number, 1],
        ['Helyezés', (p) => p.rank, (value) => (h.isNum(value) ? `#${value}` : '–'), -1],
        ['Legjobb ELO', (p) => p.bestElo, number, 1],
        ['Győzelmi arány', rateOf, (value) => (h.isNum(value) ? `${Math.round(value * 100)}%` : '–'), 1],
        ['Fejlövés', (p) => p.hs, (value) => (h.isNum(value) ? `${value}%` : '–'), 1],
        ['Párbaj', (p) => p.duels, number, 0],
        ['Játékidő', (p) => p.playtime, (value) => playtimeText(h, value), 0],
      ];
      const pair = headToHead(profile, other);
      const head = h.el('div', 'pvs__head');
      const side = (p) => {
        const node = h.el('div', 'pvs__side');
        const name = h.playerName(p.name, p.slug, 'pvs__name');
        node.append(h.avatarNode({ name: p.name, avatarUrl: p.avatarUrl }), name);
        return node;
      };
      const middle = h.el('p', 'pvs__score', pair ? score(pair[0], pair[1]) : '–');
      if (pair) middle.setAttribute('aria-label', `${profile.name} ${pair[0]} győzelem, ${other.name} ${pair[1]} győzelem`);
      head.append(side(profile), middle, side(other));

      const table = h.el('table', 'pvs__table');
      const thead = h.el('thead', 'sr-only');
      const headRow = h.el('tr');
      for (const label of [profile.name, 'Adat', other.name]) {
        const th = h.el('th', '', label);
        th.scope = 'col';
        headRow.append(th);
      }
      thead.append(headRow);
      const body = h.el('tbody');
      for (const [label, get, format, better] of rows) {
        const [a, b] = [get(profile), get(other)];
        const winner = better && h.isNum(a) && h.isNum(b) && format(a) !== format(b) ? Math.sign(a - b) * better : 0;
        const tr = h.el('tr');
        const middleCell = h.el('th', '', label);
        middleCell.scope = 'row';
        tr.append(h.el('td', winner > 0 ? 'is-better' : '', format(a)), middleCell, h.el('td', winner < 0 ? 'is-better' : '', format(b)));
        body.append(tr);
      }
      table.append(thead, body);
      const parts = [head];
      if (pair && pair[0] + pair[1] > 0) parts.push(balanceBar(h, pair[0], pair[1]));
      else if (pair) parts.push(h.el('p', 'pvs__none', 'Még nem párbajoztak egymással ebben a szezonban.'));
      parts.push(table);
      if (pair && pair[0] + pair[1] > 0) {
        const duels = h.el('button', 'prival__vs', 'Egymás elleni párbajaik');
        duels.type = 'button';
        duels.addEventListener('click', () => main.dispatchEvent(new CustomEvent('cs2hun:duels', { detail: other.slug })));
        parts.push(duels);
      }
      result.replaceChildren(...parts);
      result.hidden = false;
    }

    async function compare(slug, { reveal = false } = {}) {
      if (!SLUG_RE.test(slug) || slug === profile.slug) return;
      asked += 1;
      const mine = asked;
      for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === slug));
      status.textContent = 'Betöltés…';
      const panel = $('[data-p-vs]');
      if (reveal) {
        const area = panel.getBoundingClientRect();
        if (area.top < 80 || area.top > window.innerHeight * 0.6) {
          panel.scrollIntoView({ behavior: document.documentElement.dataset.motion === 'off' ? 'auto' : 'smooth', block: 'start' });
        }
      }
      let message = '';
      try {
        const response = await fetch(`/api/arena/profile?slug=${slug}`, { headers: { accept: 'application/json' } });
        const data = await response.json().catch(() => null);
        if (mine !== asked) return;
        if (response.ok && data?.ok && typeof data.profile?.name === 'string' && h.isNum(data.profile.elo)) {
          drawComparison({ ...data.profile, slug, rank: data.rank ?? null, total: data.total ?? null });
          setAddress(slug);
        } else {
          message = response.status === 404 ? 'Ennek a játékosnak nincs profilja.' : 'Most nem érhető el, próbáld újra kicsit később.';
        }
      } catch {
        if (mine !== asked) return;
        message = 'Most nem érhető el, próbáld újra kicsit később.';
      }
      if (message) result.hidden = true;
      status.textContent = message;
    }

    // Kereső: ugyanaz a játékoslista, mint a kezdőoldalon, csak az első kattintáskor töltődik le.
    const form = $('[data-p-vs-form]');
    let players = null;
    const picker = setupPicker(h, {
      form,
      input: $('input', form),
      found: $('[data-p-vs-found]'),
      search: (query) => (players && query
        ? searchPlayers(players.filter((p) => p.slug !== profile.slug), query).slice(0, VS_FOUND)
          .map((p) => ({ name: p.name, note: `${h.formatNumber(p.elo)} ELO`, slug: p.slug }))
        : null),
      onPick: (row) => compare(row.slug),
      load: async () => {
        if (players) return;
        try {
          players = await loadPlayers(h);
          picker.show();
        } catch {
          status.textContent = 'A játékoslista most nem érhető el, próbáld újra kicsit később.';
        }
      },
    });

    // Steammel belépve, más profilján: „Velem”.
    const me = $('[data-p-vs-me]');
    const sync = (info) => {
      me.hidden = !(h.account.token && SLUG_RE.test(info?.slug ?? '') && info.slug !== profile.slug);
    };
    h.account.onChange(sync);
    sync(h.account.info);
    me.addEventListener('click', () => compare(h.account.info?.slug ?? ''));

    // Elküldött összevetés linkje (?vs=<slug>): azonnal betölt, és odagörget.
    const wanted = new URL(location.href).searchParams.get('vs') ?? '';
    if (SLUG_RE.test(wanted) && wanted !== profile.slug) compare(wanted, { reveal: true });
  }

  // Névválasztó lista egy szövegmezőhöz (az összevetésnél és a párbajnaplónál): search(query) a találatokat adja
  // ({ name, note }), vagy null-t, ha nincs mit mutatni. Nyilakkal és Enterrel is használható, Esc bezárja.
  function setupPicker(h, { form, box = form, input, found, search, onPick, load = null }) {
    const close = () => {
      found.hidden = true;
      found.replaceChildren();
    };
    const show = () => {
      const hits = search(fold(input.value));
      if (!hits) {
        close();
        return;
      }
      found.replaceChildren(...(hits.length ? hits.map((row) => {
        const li = h.el('li');
        const button = h.el('button', '');
        button.type = 'button';
        button.append(h.el('span', 'pvs__found-name', row.name), h.el('span', 'pvs__found-elo', row.note));
        button.addEventListener('click', () => {
          input.value = row.name;
          close();
          onPick(row);
        });
        li.append(button);
        return li;
      }) : [h.el('li', 'pvs__found-none', 'Nincs ilyen nevű játékos.')]));
      found.hidden = false;
    };
    const refresh = () => {
      load?.();
      show();
    };
    input.addEventListener('focus', refresh);
    input.addEventListener('input', refresh);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      $('button', found)?.click();
    });
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !found.hidden) {
        event.preventDefault();
        input.focus();
        close();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = Array.from(found.querySelectorAll('button'));
      if (!items.length) return;
      event.preventDefault();
      const next = items.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1);
      (items[next] ?? (next < 0 ? input : items[items.length - 1])).focus();
    });
    document.addEventListener('click', (event) => {
      if (!box.contains(event.target)) close();
    });
    return { show };
  }

  // --- Megosztás ----------------------------------------------------------------------------------------------------

  function setupShare(h, profile) {
    const button = $('[data-p-share]');
    const label = $('[data-p-share-label]');
    if (!button) return;
    const url = `${location.origin}/jatekos/${profile.slug}`;
    let timer = null;
    const flash = (text) => {
      label.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = 'Profil linkje'; }, 2200);
    };
    button.addEventListener('click', async () => {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        try {
          await navigator.share({ title: `${profile.name} · CS2 HUN | 1v1 Aréna`, url });
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url);
        flash('Link másolva');
      } catch {
        flash(url.replace(/^https?:\/\//, ''));
      }
    });
  }

  // --- Saját profil: rangkártya-szerkesztő a Discordon ---------------------------------------------------------------

  const CARD_MESSAGES = {
    pending: 'A kérés elment, a bot mindjárt üzen a Discordon…',
    sent: 'Kész: a bot privát üzenetben elküldte a szerkesztő linkjét a Discordon.',
    unlinked: 'A Steam-fiókod még nincs Discord-taghoz kötve. A Discordon a /párosítás paranccsal kösd össze, utána próbáld újra.',
    ambiguous: 'A Steam-fiókod több Discord-taghoz is hozzá van kötve, ezért nem tudjuk, kinek küldjük. A Discordon a /profil parancs „Rangkártya szerkesztése” gombjával nyithatod meg.',
    dm_closed: 'A bot nem tud privát üzenetet küldeni neked. A Discordon engedélyezd a szerver tagjaitól érkező üzeneteket, és próbáld újra.',
    error: 'Most nem sikerült elküldeni. Próbáld újra pár perc múlva.',
    expired: 'A bot most nem válaszolt. Próbáld újra pár perc múlva, vagy a Discordon a /profil parancs gombjával.',
    too_fast: 'Két percenként egy kérés küldhető. Nézd meg a Discordos privát üzeneteidet.',
    unauthorized: 'A belépésed lejárt. Lépj be újra Steammel a felső sáv fiókgombjával.',
    offline: 'Most nem érjük el a szervert. Próbáld újra kicsit később.',
  };

  function setupOwn(h, profile) {
    const section = $('[data-p-own]');
    const button = $('[data-p-card]');
    const label = $('[data-p-card-label]');
    const text = $('[data-p-own-text]');
    if (!section || !button) return;
    const defaultText = text.textContent;
    let busy = false;

    const sync = (info) => {
      const own = Boolean(h.account.token && info?.slug && info.slug === profile.slug);
      section.hidden = !own;
      main.classList.toggle('is-own', own);
      if (!own && !busy) text.textContent = defaultText;
    };
    h.account.onChange(sync);
    sync(h.account.info);

    const say = (key) => {
      text.textContent = CARD_MESSAGES[key] ?? CARD_MESSAGES.error;
      section.dataset.status = key;
    };
    const finish = () => {
      busy = false;
      button.disabled = false;
      label.textContent = 'Rangkártya szerkesztése';
    };

    button.addEventListener('click', async () => {
      if (busy || !h.account.token) return;
      busy = true;
      button.disabled = true;
      label.textContent = 'Küldés…';
      const headers = { 'x-skins-session': h.account.token };
      let id = null;
      try {
        const response = await fetch('/api/card/request', { method: 'POST', headers });
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
          say('unauthorized');
          h.account.refresh();
          finish();
          return;
        }
        if (!data.ok) {
          say(data.error === 'too_fast' ? 'too_fast' : 'offline');
          finish();
          return;
        }
        id = data.requestId;
      } catch {
        say('offline');
        finish();
        return;
      }
      say('pending');
      const started = Date.now();
      const poll = async () => {
        if (Date.now() - started > POLL_LIMIT_MS) {
          say('expired');
          finish();
          return;
        }
        try {
          const response = await fetch(`/api/card/request?id=${encodeURIComponent(id)}`, { headers, cache: 'no-store' });
          const data = await response.json().catch(() => ({}));
          if (data.ok && data.status !== 'pending') {
            say(data.status);
            finish();
            return;
          }
        } catch {
          // Hálózati hiba: a következő körben újra.
        }
        setTimeout(poll, POLL_MS);
      };
      setTimeout(poll, POLL_MS);
    });
  }

  // --- Kezdőoldal és „nincs ilyen játékos” ---------------------------------------------------------------------------

  function renderIndex(h, missing) {
    const title = $('[data-p-index-title]');
    const text = $('[data-p-index-text]');
    const actions = $('.pindex__actions');
    if (missing) {
      $('[data-p-name]').textContent = 'Nincs ilyen játékos';
      title.textContent = 'Ezt a profilt nem találjuk';
      text.textContent = 'Lehet, hogy elírás van a linkben, a játékos elrejtette a profilját, vagy még nem párbajozott a szerveren.';
    }
    const ownLink = h.el('a', 'btn btn--ghost', 'Profilom');
    ownLink.hidden = true;
    actions.append(ownLink);
    const login = $('[data-account-login]', actions);
    const note = h.el('p', 'pindex__note');
    note.hidden = true;
    actions.after(note);
    const sync = (info) => {
      const signedIn = Boolean(h.account.token);
      if (login) login.hidden = signedIn;
      ownLink.hidden = !(signedIn && info?.slug);
      if (info?.slug) ownLink.href = `/jatekos/${info.slug}`;
      note.hidden = !(signedIn && info && !info.slug);
      note.textContent = 'A Steam-fiókodhoz még nincs profil: az 1v1 szerveren az első párbajod után jön létre (5 percen belül).';
    };
    h.account.onChange(sync);
    sync(h.account.info);
  }

  // --- Játékoskereső (a kezdőoldalon és a „nincs ilyen” oldalon) ----------------------------------------------------
  // A lista (/api/arena/players: név, helyezés, ELO, VIP) csak az első kattintáskor töltődik le, utána a böngészőben
  // keres: ékezet és kis-nagybetű nélkül, a név elején kezdődő találatok előbb, utána helyezés szerint.

  const SEARCH_LIMIT = 12;
  const fold = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  let playersRequest = null;
  function loadPlayers(h) {
    playersRequest ??= fetch('/api/arena/players', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((data) => (Array.isArray(data?.players) ? data.players : [])
        .filter((p) => p && typeof p.slug === 'string' && /^[0-9a-f]{10}$/.test(p.slug) && typeof p.name === 'string' && h.isNum(p.elo))
        .map((p) => ({ ...p, key: fold(p.name) })))
      .catch((error) => {
        // A hiba ne maradjon meg: a következő próbálkozás újra lekéri.
        playersRequest = null;
        throw error;
      });
    return playersRequest;
  }

  const searchPlayers = (players, query) => players
    .filter((p) => p.key.includes(query))
    .sort((a, b) => Number(!a.key.startsWith(query)) - Number(!b.key.startsWith(query)));

  function setupSearch(h) {
    const form = $('[data-player-search]');
    if (!form) return;
    const input = $('input', form);
    const status = $('[data-player-status]', form);
    const results = $('[data-player-results]', form);
    let players = null;
    let loading = null;
    form.hidden = false;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      // Enterre az első találat.
      const first = $('a', results);
      if (first) window.location.href = first.href;
    });

    const load = () => {
      if (players || loading) return loading;
      status.textContent = 'A játékosok betöltése…';
      loading = loadPlayers(h)
        .then((list) => {
          players = list;
          render();
        })
        .catch(() => {
          status.textContent = 'A játékoslista most nem érhető el. Próbáld újra kicsit később, vagy nézd meg a toplistát.';
        })
        .finally(() => {
          loading = null;
        });
      return loading;
    };

    const row = (p) => {
      const item = h.el('li');
      const link = h.el('a', 'psearch__row');
      link.href = `/jatekos/${p.slug}`;
      link.append(h.el('span', 'psearch__rank', p.rank ? `#${p.rank}` : '–'));
      const who = h.el('span', 'psearch__who');
      who.append(h.el('span', 'psearch__name', p.name));
      if (p.vip === true && typeof h.vipBadge === 'function') who.append(h.vipBadge());
      link.append(who);
      const tier = h.tierOf(p.elo, p.tier);
      link.append(h.el('span', `tier tier--${tier.group} psearch__tier`, tier.name));
      link.append(h.el('span', 'psearch__elo', h.formatNumber(p.elo)));
      item.append(link);
      return item;
    };

    function render() {
      if (!players) return;
      const query = fold(input.value);
      if (!query) {
        results.replaceChildren();
        status.textContent = players.length ? `${h.formatNumber(players.length)} játékos közül keresel.` : 'Még nincs játékosprofil.';
        return;
      }
      const found = searchPlayers(players, query);
      results.replaceChildren(...found.slice(0, SEARCH_LIMIT).map(row));
      if (!found.length) status.textContent = 'Nincs ilyen nevű játékos. Profilja annak van, aki már párbajozott a szerveren.';
      else if (found.length > SEARCH_LIMIT) status.textContent = `${found.length} találat, az első ${SEARCH_LIMIT} látszik: írj be többet a névből.`;
      else status.textContent = `${found.length} találat.`;
    }

    input.addEventListener('focus', load, { once: true });
    input.addEventListener('input', () => {
      if (players) render();
      else load();
    });
  }

  // --- Indítás ------------------------------------------------------------------------------------------------------

  function start() {
    const h = window.cs2hun;
    if (!h) return;
    const { state, profile } = parse();
    main.dataset.state = state;
    if (state !== 'profile') {
      renderIndex(h, state === 'missing');
      try {
        setupSearch(h);
      } catch (error) {
        console.error('player.js: setupSearch', error);
      }
      return;
    }
    $('[data-p-index]').hidden = true;
    $('[data-p-body]').hidden = false;
    const steps = [renderHead, renderStats, renderChart, renderTrack, setupRivals, renderRecent, setupLog, renderSeasons, setupShare, setupOwn];
    for (const step of steps) {
      try {
        step(h, profile);
      } catch (error) {
        console.error(`player.js: ${step.name}`, error);
      }
    }
  }

  if (window.cs2hun) start();
  else document.addEventListener('cs2hun:ready', start, { once: true });
})();
