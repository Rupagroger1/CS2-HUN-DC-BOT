// A játékosprofil oldala (cs2hun.hu/jatekos/<slug>; sablon: jatekos.html). Az adatokat a functions/jatekos/[slug].js
// írja a main data-profile attribútumába (a CSP miatt nincs beágyazott szkript): név, kép, ELO, legjobb ELO, párbajok
// száma, a 90 napos ELO-görbe napi záróértékei és a legutóbbi párbajok. 2026-12-07 óta (a tulajdonos kérése, a korábbi
// döntést felülírva) a szezon győzelem–vereség mérlege, győzelmi és fejlövés-aránya, kedvenc fegyvere és játékideje is.
// Állapotok: data-profile="" (a /jatekos kezdőoldal), "missing" (nincs ilyen játékos), egyébként JSON (a profil).
// A saját profilon (Steammel belépve, a fiók slugja egyezik) a rangkártya-szerkesztő gombja: a bot a /párosítás paranccsal
// összekötött Discord-tagnak küldi el privát üzenetben a linket (a böngésző a linket nem kapja meg).
// Minden név és szöveg textContent-ként kerül be; a görbe SVG, animáció nélkül.
(() => {
  'use strict';

  const main = document.querySelector('main[data-profile]');
  if (!main) return;

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DAY_MS = 24 * 60 * 60_000;
  const HOUR_MS = 60 * 60_000;
  const POLL_MS = 3000;
  const POLL_LIMIT_MS = 90_000;
  const dayFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' });
  const fullFormat = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' });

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
    host.replaceChildren(...items.map((item) => {
      const li = h.el('li', `pduel ${item.won ? 'pduel--win' : 'pduel--loss'}`);
      li.append(h.el('span', 'pduel__res', item.won ? 'Győzelem' : 'Vereség'));
      const who = h.el('span', 'pduel__who');
      who.append(h.el('span', 'pduel__vs', 'ellen'), h.playerName(item.opponent.name ?? '?', item.opponent.slug, 'pduel__name'));
      li.append(who);
      const how = h.el('span', 'pduel__how');
      const weapon = h.weaponName(item.weapon);
      if (weapon) how.append(h.el('span', 'kf__weapon', weapon));
      if (item.hs) {
        const hs = h.el('span', 'kf__hs', 'HS');
        hs.title = 'Fejlövés';
        how.append(hs);
      }
      li.append(how);
      const change = h.el('span', 'pduel__elo');
      if (item.rated === false || !h.isNum(item.change)) {
        change.textContent = 'nem számított';
        change.classList.add('pduel__elo--off');
      } else {
        // A bot a pont nagyságát küldi; a vereségnél ennyit veszített.
        change.textContent = signed(item.won ? item.change : -item.change);
      }
      li.append(change, h.el('span', 'pduel__ago', h.isNum(item.at) ? h.ago(item.at, now) : ''));
      return li;
    }));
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
      loading = fetch('/api/arena/players', { headers: { accept: 'application/json' } })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then((data) => {
          players = (Array.isArray(data?.players) ? data.players : [])
            .filter((p) => p && typeof p.slug === 'string' && /^[0-9a-f]{10}$/.test(p.slug) && typeof p.name === 'string' && h.isNum(p.elo))
            .map((p) => ({ ...p, key: fold(p.name) }));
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
      const found = players
        .filter((p) => p.key.includes(query))
        .sort((a, b) => Number(!a.key.startsWith(query)) - Number(!b.key.startsWith(query)));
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
    const steps = [renderHead, renderStats, renderChart, renderTrack, renderRecent, renderSeasons, setupShare, setupOwn];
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
