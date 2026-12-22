// „Mikor érdemes jönni?” az /1v1 oldalon (2026-12-22, a tulajdonos kérése): a hét napjai és órái szerint átlagosan hányan
// párbajoztak az elmúlt hetekben (arena.rhythm, a bot arenaSiteStats.rhythm-ja óránként számolja). Egy pont egy óra: minél
// nagyobb és világosabb, annál többen játszottak olyankor. Rámutatva, koppintva vagy a nyilakkal egy óra adata olvasható.
// Ha senki sincs bent, a „Most az arénákban” doboz a következő forgalmas idősávot írja ki.
//
// Külön kérése nincs: a site.js cs2hun:stats eseményéből rajzol, és csak ha az adat vagy az óra változott. Amíg a botnak
// nincs egy hétnyi mérése (rhythm: null), a blokk rejtve marad. Minden idő budapesti, a látogató órájától függetlenül.
(() => {
  'use strict';

  const HOURS = 24;
  const WEEK = 7 * HOURS;
  // A forgalmas idősáv: a csúcs körüli órák, amelyek elérik a csúcs ennyi részét, legfeljebb ennyi órán át.
  const BUSY_RATIO = 0.6;
  const BUSY_MAX_HOURS = 6;
  // Ennél kisebb átlagnál (tizedekben: 10 = 1 játékos) nem ígérünk forgalmas időt.
  const BUSY_MIN = 10;
  const DAYS = ['Hétfő', 'Kedd', 'Szerda', 'Csütörtök', 'Péntek', 'Szombat', 'Vasárnap'];
  const DAYS_ON = ['hétfőn', 'kedden', 'szerdán', 'csütörtökön', 'pénteken', 'szombaton', 'vasárnap'];
  const DAYS_SHORT = ['H', 'K', 'Sze', 'Cs', 'P', 'Szo', 'V'];

  // --- Számolás (tiszta függvények; próba: scripts/website-test/arena-site.mjs) --------------------------------------------

  // A hét 168 órája egy sorban (0 = hétfő 0 óra), tizedes egészekben; hibás vagy hiányzó adatnál null.
  function flatten(rhythm) {
    const days = rhythm?.days;
    if (!Array.isArray(days) || days.length !== 7) return null;
    if (!days.every((row) => Array.isArray(row) && row.length === HOURS && row.every((n) => Number.isFinite(n) && n >= 0))) return null;
    const hours = days.flat();
    return Math.max(...hours) > 0 ? hours : null;
  }

  // Hányadik óra van most a héten, budapesti idő szerint.
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
  function slotOf(now) {
    const parts = Object.fromEntries(clock.formatToParts(now).map((part) => [part.type, part.value]));
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
    return day * HOURS + Number(parts.hour);
  }

  // A csúcs körüli idősáv: { start, end, average } – az end már nincs benne. A „values” egy tetszőleges órasor.
  function around(values, peak, wrap) {
    const at = (index) => (wrap ? values[(index + values.length) % values.length] : values[index]);
    const limit = values[peak] * BUSY_RATIO;
    let start = peak;
    let end = peak + 1;
    while (end - start < BUSY_MAX_HOURS) {
      const before = at(start - 1) ?? -1;
      const after = at(end) ?? -1;
      if (Math.max(before, after) < limit) break;
      if (after >= before) end += 1;
      else start -= 1;
    }
    let sum = 0;
    for (let index = start; index < end; index += 1) sum += at(index);
    return { start, end, average: sum / (end - start) };
  }

  const peakOf = (values) => values.indexOf(Math.max(...values));

  // A hét legforgalmasabb idősávja.
  function busiest(hours) {
    const span = around(hours, peakOf(hours), true);
    return span.average >= BUSY_MIN ? span : null;
  }

  // A következő 24 óra legforgalmasabb idősávja, a mostani órától számolva: { start, end } – a start 0, ha már benne vagyunk.
  function upcoming(hours, slot) {
    const next = Array.from({ length: HOURS }, (_, index) => hours[(slot + index) % WEEK]);
    const span = around(next, peakOf(next), false);
    return span.average >= BUSY_MIN ? span : null;
  }

  // „18 és 22 óra között”, éjfélnél szóval.
  function between(start, end) {
    const from = ((start % HOURS) + HOURS) % HOURS;
    const to = ((end % HOURS) + HOURS) % HOURS;
    if (to === 0) return `${from} óra és éjfél között`;
    return from === 0 ? `éjfél és ${to} óra között` : `${from} és ${to} óra között`;
  }

  const until = (end) => (end % HOURS === 0 ? 'éjfélig' : `${end % HOURS} óráig`);

  // Az üres aréna mellé: mikor jön a következő forgalmas idősáv.
  function hintText(hours, slot) {
    const span = upcoming(hours, slot);
    if (!span) return null;
    const now = slot % HOURS;
    if (span.start === 0) return `Ilyenkor szoktak a legtöbben játszani, ${until(now + span.end)}.`;
    const start = now + span.start;
    return `${start < HOURS ? 'Ma' : 'Holnap'} ${between(start, now + span.end)} szoktak a legtöbben játszani.`;
  }

  // A budapesti nap a sáv kezdete szerint; a hétfő 0 óra elé nyúló sáv (vasárnap este) is jó napra esik.
  const dayOf = (index) => Math.floor((((index % WEEK) + WEEK) % WEEK) / HOURS);

  const players = (tenths) => (tenths / 10).toLocaleString('hu-HU', { maximumFractionDigits: tenths < 100 ? 1 : 0 });

  function slotText(hours, index) {
    const hour = index % HOURS;
    const value = hours[index];
    return { when: `${DAYS[dayOf(index)]} ${hour}–${hour + 1} óra`, what: value ? `átlagosan ${players(value)} játékos` : 'nem szoktak játszani' };
  }

  window.cs2hunRhythm = { flatten, slotOf, busiest, upcoming, between, hintText, slotText };

  // --- Megjelenítés ----------------------------------------------------------------------------------------------------------

  const block = document.querySelector('[data-rhythm]');
  if (!block) return;
  const $ = (selector) => document.querySelector(selector);
  const plot = $('[data-rhythm-plot]');
  const readout = $('[data-rhythm-readout]');
  const hint = $('[data-rhythm-hint]');
  const state = { key: '', hours: null, slot: 0, picked: null, cells: [], labels: [] };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // A kiválasztott (vagy ha nincs, a mostani) óra a felirat sorában és kiemelve a rajzon.
  function pick(index) {
    state.cells[state.picked ?? state.slot]?.classList.remove('is-picked');
    state.labels[dayOf(state.picked ?? state.slot)]?.classList.remove('is-picked');
    state.picked = index;
    const shown = index ?? state.slot;
    if (index !== null) {
      state.cells[shown].classList.add('is-picked');
      state.labels[dayOf(shown)].classList.add('is-picked');
    }
    const { when, what } = slotText(state.hours, shown);
    const strong = el('b', null, what);
    readout.replaceChildren(el('span', null, shown === state.slot ? `Most (${when.toLowerCase()})` : when), strong);
  }

  // A pontrács: fölül az órák (háromóránként), soronként egy nap. A pont területe arányos a játékosok számával.
  function drawPlot() {
    const max = Math.max(...state.hours);
    const nodes = [el('span', 'rh__corner')];
    for (let hour = 0; hour < HOURS; hour += 3) nodes.push(el('span', 'rh__hour', String(hour)));
    state.cells = [];
    state.labels = DAYS_SHORT.map((label) => el('span', 'rh__day', label));
    for (let day = 0; day < 7; day += 1) {
      nodes.push(state.labels[day]);
      for (let hour = 0; hour < HOURS; hour += 1) {
        const index = day * HOURS + hour;
        const share = state.hours[index] / max;
        const cell = el('i', state.hours[index] ? 'rh__c' : 'rh__c rh__c--none');
        cell.dataset.slot = String(index);
        if (share > 0) {
          cell.style.setProperty('--s', Math.max(0.24, Math.sqrt(share)).toFixed(3));
          cell.style.setProperty('--o', (0.5 + share * 0.5).toFixed(3));
        }
        if (index === state.slot) cell.classList.add('is-now');
        state.cells.push(cell);
        nodes.push(cell);
      }
    }
    plot.replaceChildren(...nodes);
  }

  // Ugyanaz szövegben, a képernyőolvasónak: naponként a legforgalmasabb idősáv.
  function drawTable() {
    const body = $('[data-rhythm-table]');
    if (!body) return;
    body.replaceChildren(...DAYS.map((name, day) => {
      const row = state.hours.slice(day * HOURS, (day + 1) * HOURS);
      const tr = el('tr');
      const head = el('th', null, name);
      head.scope = 'row';
      if (Math.max(...row) === 0) {
        tr.append(head, el('td', null, '–'), el('td', null, '0'));
        return tr;
      }
      const span = around(row, peakOf(row), false);
      tr.append(head, el('td', null, between(span.start, span.end)), el('td', null, players(span.average)));
      return tr;
    }));
  }

  function render(detail) {
    if (!detail || detail.error) return;
    const arena = detail.data?.arena ?? null;
    const hours = flatten(arena?.rhythm);
    const slot = slotOf(Number.isFinite(detail.now) ? detail.now : Date.now());
    const online = arena?.state === 'online' && !detail.stale;

    // Csak akkor szól a következő forgalmas időről, ha a szerver megy, de üres.
    const text = hours && online && arena.players === 0 ? hintText(hours, slot) : null;
    if (hint) {
      if (text) $('[data-rhythm-hint-text]').textContent = text;
      hint.hidden = !text;
    }

    const key = hours ? `${slot}|${hours.join()}` : '';
    if (key === state.key) return;
    state.key = key;
    block.hidden = !hours;
    if (!hours) return;
    Object.assign(state, { hours, slot, picked: null });
    const span = busiest(hours);
    $('[data-rhythm-peak]').textContent = span
      ? `A legtöbben ${DAYS_ON[dayOf(span.start)]} ${between(span.start, span.end)} játszanak: óránként átlagosan ${players(span.average)} játékos.`
      : 'Még kevés a párbaj ahhoz, hogy látszódjon, mikor vannak a legtöbben.';
    $('[data-rhythm-weeks]').textContent = arena.rhythm.weeks > 1 ? `az elmúlt ${arena.rhythm.weeks} hét átlaga` : 'az elmúlt hét átlaga';
    drawPlot();
    drawTable();
    pick(null);
  }

  // Egy óra kiválasztása: egérrel rámutatva, ujjal koppintva vagy végighúzva, billentyűzettel a nyilakkal.
  function pickAt(event) {
    const slot = event.target.closest?.('[data-slot]')?.dataset.slot
      ?? document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-slot]')?.dataset.slot;
    if (slot !== undefined && Number(slot) !== state.picked) pick(Number(slot));
  }
  plot.addEventListener('pointermove', pickAt);
  plot.addEventListener('pointerdown', pickAt);
  plot.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse' && state.hours && document.activeElement !== plot) pick(null);
  });
  plot.addEventListener('blur', () => {
    if (state.hours) pick(null);
  });
  plot.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -HOURS, ArrowDown: HOURS }[event.key];
    if (event.key === 'Escape' && state.hours) pick(null);
    if (!step || !state.hours) return;
    event.preventDefault();
    pick(((state.picked ?? state.slot) + step + WEEK) % WEEK);
  });

  document.addEventListener('cs2hun:stats', (event) => render(event.detail));
  if (window.cs2hun?.stats) render(window.cs2hun.stats);
})();
