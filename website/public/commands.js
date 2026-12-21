// A /parancsok oldal keresője és kategóriaszűrője. A tartalom a szkript nélkül is teljes; ez csak szűr és rendez.
(() => {
  'use strict';

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
  const fold = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function init() {
    const input = $('[data-search-input]');
    const status = $('[data-status]');
    const empty = $('[data-empty]');
    const chips = $$('[data-filter]');
    const cards = $$('[data-card]');
    if (!input || !cards.length) return;

    // A ragadós kereső-sáv alá ne kerüljön a billentyűvel fókuszált vagy horgonnyal megnyitott elem: a görgetési térköz a
    // felső sáv és a kereső-sáv mért magassága (a kártyák saját, becsült scroll-margin-ja helyett).
    const tools = $('[data-tools]');
    if (tools && typeof ResizeObserver === 'function') {
      const root = document.documentElement;
      const pad = () => {
        const nav = parseFloat(getComputedStyle(root).getPropertyValue('--nav-h')) || 72;
        root.style.scrollPaddingTop = `${Math.round(nav + tools.offsetHeight + 12)}px`;
      };
      for (const card of cards) card.style.scrollMarginTop = '0px';
      pad();
      new ResizeObserver(pad).observe(tools);
    }

    const sections = $$('.cmdsec');
    const indexGroups = $$('.cmdindex__group');
    const indexLinks = $$('.cmdindex a');
    let filter = 'all';

    function apply() {
      // A / jel a Discord-parancsok előtagja; a keresésnél nem számít.
      const terms = fold(input.value).replace(/\//g, ' ').split(/\s+/).filter(Boolean);
      let visible = 0;
      for (const card of cards) {
        const inCategory = filter === 'all' || card.dataset.cat === filter;
        const haystack = card.dataset.search ?? '';
        const show = inCategory && terms.every((term) => haystack.includes(term));
        card.hidden = !show;
        if (show) visible += 1;
      }
      for (const section of sections) section.hidden = !$$('[data-card]', section).some((card) => !card.hidden);
      for (const link of indexLinks) {
        const target = document.getElementById(link.getAttribute('href').slice(1));
        link.parentElement.hidden = Boolean(target?.hidden);
      }
      for (const group of indexGroups) group.hidden = !$$('li', group).some((item) => !item.hidden);

      const filtering = terms.length > 0 || filter !== 'all';
      if (empty) empty.hidden = visible > 0;
      if (status) status.textContent = filtering ? (visible ? `${visible} találat` : 'Nincs találat') : '';
    }

    function setFilter(value) {
      filter = value;
      for (const chip of chips) {
        const active = chip.dataset.filter === value;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', String(active));
      }
      apply();
    }

    function clearFilters() {
      input.value = '';
      setFilter('all');
    }

    input.addEventListener('input', apply);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && input.value) {
        event.preventDefault();
        input.value = '';
        apply();
      }
    });
    for (const chip of chips) chip.addEventListener('click', () => setFilter(chip.dataset.filter));

    // „/” = ugrás a keresőbe (mint a Discordon a parancsok kezdete); gépelés közben nem avatkozik be.
    document.addEventListener('keydown', (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
      event.preventDefault();
      input.focus();
      input.select();
    });

    // Ha egy horgonnyal (#rank) érkezik valaki, a szűrők ne rejtsék el a célkártyát.
    function revealHash() {
      let id = '';
      try {
        id = decodeURIComponent(location.hash.slice(1));
      } catch {
        return; // hibás %-kódolású horgony: nincs ilyen cél
      }
      const target = id ? document.getElementById(id) : null;
      if (target?.hidden || target?.closest('[hidden]')) {
        clearFilters();
        target.scrollIntoView({ block: 'start' });
      }
    }
    window.addEventListener('hashchange', revealHash);

    const query = new URLSearchParams(location.search).get('q');
    if (query) {
      input.value = query.slice(0, 60);
      apply();
    }
    revealHash();

    // Széles képernyőn a bal oldali listában az éppen olvasott parancs van kiemelve.
    if (typeof IntersectionObserver === 'function') {
      const linkOf = new Map(indexLinks.map((link) => [link.getAttribute('href').slice(1), link]));
      const list = $('[data-index]');
      let current = null;
      const seen = new Set();
      const mark = () => {
        const card = cards.find((item) => seen.has(item) && !item.hidden);
        const link = card ? linkOf.get(card.id) : null;
        if (!link || link === current) return;
        current?.removeAttribute('aria-current');
        link.setAttribute('aria-current', 'true');
        current = link;
        // Ha a lista maga is görgethető (alacsony képernyő), a kiemelt sor maradjon benne látható.
        if (list && list.scrollHeight > list.clientHeight + 4) {
          const top = link.offsetTop - list.offsetTop;
          if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - 40) list.scrollTop = top - list.clientHeight / 2;
        }
      };
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) seen.add(entry.target);
          else seen.delete(entry.target);
        }
        mark();
      }, { rootMargin: '-180px 0px -55% 0px' });
      for (const card of cards) observer.observe(card);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
