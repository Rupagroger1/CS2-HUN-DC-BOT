// A bot 5 percenként feltölti a szerver pillanatképét (/api/stats); ez az oldal ebből rajzolja ki az élő
// számokat, a következő mérföldkövet és a toplistát. A tagok nevei mindig textContent-ként kerülnek be.
(() => {
  'use strict';

  const REFRESH_MS = 60_000;
  // Ennél régebbi adatnál nem mondjuk „élő”-nek az oldalt (pl. ha a bot épp újraindul).
  const STALE_AFTER_MS = 15 * 60_000;
  const MILESTONE_STEP = 1000;
  const AVATAR_ORIGIN = 'https://cdn.discordapp.com/';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const $ = (selector, root = document) => root.querySelector(selector);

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

  function formatAgo(timestamp) {
    const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
    if (minutes < 1) return 'épp most';
    if (minutes < 60) return `${minutes} perce`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} órája`;
    return `${Math.round(hours / 24)} napja`;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Számláló-animáció az első betöltéskor; később (frissítéskor) csak átírjuk az értéket.
  function setNumber(node, value, animate) {
    if (!isFiniteNumber(value)) {
      node.textContent = '–';
      return;
    }
    if (!animate || reducedMotion) {
      node.textContent = formatNumber(value);
      return;
    }
    const start = performance.now();
    const duration = 1100;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      node.textContent = formatNumber(value * eased);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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

  function iconNode(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  }

  function metricNode(icon, value, label, className) {
    const node = el('span', className);
    if (value === null) return node;
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(iconNode(icon), el('b', '', value));
    return node;
  }

  // Üzenetszám és hangidő ikonnal (buborék, fejhallgató); a teljes jelentés a title-ben és a felolvasóknak.
  // Hiányzó adatnál üres elem jön vissza, így a toplista-sorok oszlopai a helyükön maradnak.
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
    board.replaceChildren(renderPodium(entries.slice(0, 3)), ...entries.slice(3).map(renderRow));
  }

  function renderMilestone(members) {
    const section = $('[data-milestone]');
    if (!isFiniteNumber(members) || members <= 0) return;
    const target = (Math.floor(members / MILESTONE_STEP) + 1) * MILESTONE_STEP;
    const missing = target - members;
    const percent = Math.min(100, (members / target) * 100);
    $('[data-milestone-target]').textContent = formatNumber(target);
    const sub = $('[data-milestone-sub]');
    sub.replaceChildren(
      el('strong', '', formatNumber(members)),
      document.createTextNode(' tag már velünk van, még '),
      el('strong', '', formatNumber(missing)),
      document.createTextNode(' hiányzik.'),
    );
    const bar = $('[data-milestone-bar]');
    bar.setAttribute('aria-valuenow', String(Math.round(percent)));
    const fill = $('[data-milestone-fill]');
    fill.style.setProperty('--bar-full', `${(100 / percent) * 100}%`);
    section.hidden = false;
    // A sáv az első kirajzolás után nő fel a helyére (átmenettel).
    requestAnimationFrame(() => requestAnimationFrame(() => {
      fill.style.width = `${percent}%`;
    }));
  }

  function renderStatus(generatedAt) {
    const status = $('[data-live-status]');
    if (!isFiniteNumber(generatedAt)) return;
    const live = Date.now() - generatedAt < STALE_AFTER_MS;
    status.classList.toggle('is-live', live);
    $('[data-live-text]', status).textContent = live
      ? `Élő adatok · frissítve ${formatAgo(generatedAt)}`
      : `Utolsó frissítés ${formatAgo(generatedAt)}`;
    status.hidden = false;
  }

  let firstRender = true;
  let lastGeneratedAt = null;

  function render(data) {
    const stats = data?.stats ?? {};
    for (const node of document.querySelectorAll('[data-stat]')) {
      setNumber(node, stats[node.dataset.stat], firstRender);
    }
    renderStatus(data?.generatedAt);
    renderMilestone(stats.members);
    renderBoard(data?.topLevels);
    firstRender = false;
  }

  async function load() {
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || data.empty) return;
      if (data.generatedAt === lastGeneratedAt && !firstRender) {
        renderStatus(data.generatedAt);
        return;
      }
      lastGeneratedAt = data.generatedAt;
      render(data);
    } catch {
      // Hálózati hiba: marad a korábbi állapot, a következő körben újra próbáljuk.
    }
  }

  function setupCopy() {
    for (const button of document.querySelectorAll('[data-copy]')) {
      const label = $('[data-copy-label]', button);
      const icon = $('[data-copy-icon] use', button);
      let timer = null;
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
        } catch {
          return;
        }
        button.classList.add('is-copied');
        label.textContent = 'Kimásolva';
        icon.setAttribute('href', '#i-check');
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove('is-copied');
          label.textContent = 'Másolás';
          icon.setAttribute('href', '#i-copy');
        }, 2000);
      });
    }
  }

  function setupTopbar() {
    const topbar = $('.topbar');
    const heroTitle = $('.hero__title');
    topbar.classList.toggle('has-hero', Boolean(heroTitle));
    const update = () => {
      topbar.classList.toggle('is-scrolled', window.scrollY > 24);
      if (heroTitle) {
        topbar.classList.toggle('is-past-hero', heroTitle.getBoundingClientRect().bottom < topbar.offsetHeight);
      }
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
  }

  setupTopbar();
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
