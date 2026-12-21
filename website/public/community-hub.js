// A Community oldal központja (/kozosseg, 2026-12-09: a tulajdonos kérésére az 1v1 oldal mintájára újratervezve).
//
// Adat: a site.js egyetlen /api/stats-lekéréséből (30 mp-enként, csak látható fülön), a cs2hun:stats eseményen át; ez a
// szkript maga nem kér le semmit. A taglétszám, az online és a hangban lévők száma (data-stat), az élő csapatkeresések
// teljes listája (data-lfg-live) és a toplista (data-board) rajzolása a site.js-é; ez a fájl a többit rajzolja:
//   * az élő kártya: hány szobában vannak a hangban, csatornacsoportonként hányan (stats.voiceGroups), a mai üzenetek
//     változása és az új tagok (activity.today);
//   * a hét dobogója (weekly.top első három) és a hét hang- és chatkirályai (weekly.voice, weekly.chat);
//   * a csapatkeresések kártyája: módonként a nyitott keresések, a legfrissebb három (lfg);
//   * a Számok: a mai nap óránként és az elmúlt 7 nap naponként (activity.today, activity.week), két oszlopdiagrammal;
//   * a bot fejlécében a mai parancsok száma.
// Minden szám valódi: ha egy adat hiányzik (pl. régi pillanatkép), „–” látszik vagy a rész rejtve marad, kitalált érték sosem.
//
// Animáció (README, Akadásmentesség): csak transform és opacity – a dobogó és a diagramok egyszer felnőnek (scaleY), a
// hangsávok kitöltése scaleX. Semmi nem fut folyamatosan; a html[data-motion="off"] mellett nincs animáció.
(() => {
  'use strict';

  const hub = document.querySelector('[data-chub]');
  if (!hub) return;

  const root = document.documentElement;
  const reduced = root.dataset.motion === 'off';
  const TIME_ZONE = 'Europe/Budapest';
  const MODES = ['premier', 'versengo', 'szarnyseged', 'rush', 'faceit'];
  const MODE_LABELS = { premier: 'Premier', versengo: 'Versengő', szarnyseged: 'Szárnysegéd', rush: 'Roham', faceit: 'Faceit' };
  const DISCORD_LINK_RE = /^https:\/\/discord\.com\/channels\/\d{5,25}\/\d{5,25}\/\d{5,25}$/;
  const LFG_SHOWN = 3;
  const WHERE_SHOWN = 4;
  const MINUS = '−';
  const clock = new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });
  const dateShort = new Intl.DateTimeFormat('hu-HU', { month: 'short', day: 'numeric', timeZone: TIME_ZONE });
  // A napkulcs (ÉÉÉÉ-HH-NN) a budapesti nap: UTC-ként értelmezve és UTC-ben kiírva ugyanaz a nap marad.
  const dayKeyShort = new Intl.DateTimeFormat('hu-HU', { weekday: 'short', timeZone: 'UTC' });
  const dayKeyLong = new Intl.DateTimeFormat('hu-HU', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  let api = null;
  const state = { range: 'today', activity: null, stale: false, hadData: false, keys: {} };

  // --- Segédek -------------------------------------------------------------------------------------------------

  const isNum = (value) => api.isNum(value);
  const num = (value) => (isNum(value) ? api.formatNumber(value) : '–');
  const text = (value, max = 40) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

  // Csak akkor rajzol újra, ha az adat változott (a 30 mp-es frissítés többnyire ugyanazt hozza).
  function changed(name, value) {
    const key = JSON.stringify(value);
    if (state.keys[name] === key) return false;
    state.keys[name] = key;
    return true;
  }

  // Óra: egy óra alatt percben, fölötte egész órában.
  function hoursText(seconds) {
    if (!isNum(seconds) || seconds < 0) return '–';
    if (seconds < 3600) return `${Math.round(seconds / 60)} perc`;
    return `${api.formatNumber(Math.round(seconds / 3600))} óra`;
  }

  function remaining(ms) {
    const minutes = Math.max(1, Math.ceil(ms / 60_000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 1) return hours % 24 ? `${days} nap ${hours % 24} óra` : `${days} nap`;
    if (hours >= 1) return `${hours} óra`;
    return `${minutes} perc`;
  }

  // Változás százalékban: ▲ 12% / ▼ 8% / ± 0%; a jel és a szöveg is mondja, nem csak a szín.
  function setDelta(node, percent, compare) {
    if (!node) return;
    if (!isNum(percent)) {
      node.replaceChildren();
      node.removeAttribute('data-dir');
      return;
    }
    const dir = percent > 0 ? 'up' : percent < 0 ? 'down' : 'flat';
    const mark = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '±';
    node.dataset.dir = dir;
    node.replaceChildren(`${mark} ${Math.abs(percent)}%`, api.el('span', 'sr-only', ` ${compare}`));
    node.title = `${dir === 'down' ? `${MINUS}${Math.abs(percent)}` : `+${Math.abs(percent)}`}% ${compare}`;
  }

  // Egyszeri felnövés: ha a rajz látszik, azonnal; ha nem, amikor a képernyőre ér.
  let growObserver = null;
  function grow(node) {
    if (reduced || node.dataset.grown) return;
    node.dataset.grown = '1';
    node.classList.add('is-new');
    const release = () => requestAnimationFrame(() => requestAnimationFrame(() => node.classList.remove('is-new')));
    if (!('IntersectionObserver' in window)) {
      release();
      return;
    }
    growObserver ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        growObserver.unobserve(entry.target);
        requestAnimationFrame(() => requestAnimationFrame(() => entry.target.classList.remove('is-new')));
      }
    }, { threshold: 0.2 });
    growObserver.observe(node);
  }

  function regrow(node) {
    if (reduced) return;
    delete node.dataset.grown;
    grow(node);
  }

  function validPerson(entry) {
    return entry && typeof entry === 'object' && typeof entry.name === 'string' && entry.name.trim();
  }

  // --- Élő kártya --------------------------------------------------------------------------------------------

  function renderLive(data, now, liveStale, failed = false) {
    const card = $('[data-cx-live]');
    if (!card) return;
    const stats = data?.stats ?? {};
    const live = Boolean(data) && !liveStale && isNum(stats.online);
    card.dataset.state = data ? (live ? 'live' : 'stale') : 'off';
    const pill = $('[data-cx-pill-label]', card);
    if (pill) pill.textContent = live ? 'Élőben' : data ? 'Nem friss' : 'Nem elérhető';

    const rooms = $('[data-cx-rooms]', card);
    if (rooms) rooms.textContent = live && isNum(stats.voiceRooms) && stats.voiceRooms > 0 ? `${num(stats.voiceRooms)} szobában` : '';

    const today = data?.activity?.today ?? null;
    setDelta($('[data-cx-msg-delta]', card), today?.change?.messages ?? null, 'a tegnapihoz képest, ugyaneddig');
    const joins = $('[data-cx-joins]', card);
    if (joins) joins.textContent = num(today?.joins);

    renderWhere(live ? stats : null, Boolean(data) || failed);

    const updated = $('[data-cx-updated]', card);
    if (updated) {
      const at = isNum(data?.liveAt) ? data.liveAt : data?.generatedAt;
      updated.textContent = isNum(at) ? `Frissítve: ${api.ago(at, now)}` : '';
    }
  }

  // A fejléc ábrája: egy pont egy üzenet az elmúlt 7 napból, naponként egy oszlop, a mai kiemelve (dots.js: columns). Ha a hét
  // üzenetei 5000 fölé mennek, egy pont többet jelent, és a felirat ezt mondja.
  function renderWeekDots(activity) {
    const slot = $('[data-cx-week]');
    const days = (Array.isArray(activity?.week?.series) ? activity.week.series : [])
      .filter((day) => typeof day?.day === 'string' && isNum(day.m)).slice(-7);
    const total = days.reduce((sum, day) => sum + day.m, 0);
    if (!slot || days.length < 7 || total < 100) return;
    if (!changed('week-dots', days)) return;
    const per = Math.ceil(total / 5000);
    const values = days.map((day) => Math.round(day.m / per));
    slot.dataset.values = values.join(',');
    slot.dataset.dots = 'columns';
    slot.closest('[data-field]').dataset.count = String(values.reduce((sum, value) => sum + value, 0));
    const axis = $('[data-cx-week-axis]');
    if (axis) {
      axis.replaceChildren(...days.map((day, i) => api.el('span', '', i === days.length - 1
        ? 'ma'
        : dayKeyShort.format(new Date(`${day.day}T12:00:00Z`)).replace('.', ''))));
    }
    const note = $('[data-cx-week-note]');
    if (note) note.textContent = `${num(total)} üzenet az elmúlt 7 napban. Egy pont ${per === 1 ? 'egy' : num(per)} üzenet.`;
  }

  // Hol vannak most a hangban: a legnépesebb csatornacsoportok, a többi „Egyéb” (a hangban lévők összesen mínusz a listázottak).
  function renderWhere(stats, hasData) {
    const host = $('[data-cx-where]');
    if (!host) return;
    const groups = (Array.isArray(stats?.voiceGroups) ? stats.voiceGroups : [])
      .filter((group) => group && typeof group.name === 'string' && group.name.trim() && isNum(group.people) && group.people > 0)
      .slice(0, WHERE_SHOWN);
    const total = isNum(stats?.voiceNow) ? stats.voiceNow : null;
    const listed = groups.reduce((sum, group) => sum + group.people, 0);
    const other = total !== null && Array.isArray(stats?.voiceGroups) ? Math.max(0, total - listed) : 0;
    if (!changed('where', [groups, other, total, hasData])) return;

    if (!stats || total === null) {
      host.replaceChildren(api.el('li', 'cx-empty', hasData ? 'A hangcsatornák élő adata most nem érhető el.' : 'Betöltés…'));
      return;
    }
    if (total === 0) {
      host.replaceChildren(api.el('li', 'cx-empty', 'Most senki sincs a hangban.'));
      return;
    }
    if (!groups.length) {
      host.replaceChildren(api.el('li', 'cx-empty', `${num(total)} tag beszélget most a hangcsatornákban.`));
      return;
    }
    const rows = groups.map((group) => ({ name: api.sentenceCase(text(group.name, 32)), people: group.people, rooms: group.rooms }));
    if (other > 0) rows.push({ name: 'Egyéb csatornák', people: other, rooms: null, other: true });
    const max = Math.max(...rows.map((row) => row.people));
    const first = !host.querySelector('.cx-where__row');
    host.replaceChildren(...rows.map((row) => {
      const li = api.el('li', `cx-where__row${row.other ? ' cx-where__row--other' : ''}`);
      const count = api.el('span', 'cx-where__n', num(row.people));
      count.append(api.el('small', '', 'fő'));
      const track = api.el('span', 'cx-where__track');
      const fill = api.el('i', 'cx-where__fill');
      fill.style.setProperty('--r', String(Math.max(0.04, row.people / max).toFixed(3)));
      track.append(fill);
      li.append(api.el('span', 'cx-where__name', row.name), count, track);
      if (isNum(row.rooms) && row.rooms > 1) li.title = `${row.rooms} szobában`;
      return li;
    }));
    if (first && !reduced) {
      host.classList.add('is-new');
      requestAnimationFrame(() => requestAnimationFrame(() => host.classList.remove('is-new')));
    }
  }

  // --- A hét dobogója és királyai ------------------------------------------------------------------------------

  function weekPeriod(weekly) {
    return weekly && isNum(weekly.start) && isNum(weekly.end) ? weekly : null;
  }

  function renderPodium(weekly, now) {
    const host = $('[data-cx-podium]');
    if (!host) return;
    const top = (Array.isArray(weekly?.top) ? weekly.top : []).filter((entry) => validPerson(entry) && isNum(entry.xp)).slice(0, 3);

    const left = $('[data-cx-week-left]');
    const period = weekPeriod(weekly);
    if (left) left.textContent = period && period.end > now ? `Heti XP · zárás ${remaining(period.end - now)} múlva` : 'Heti XP';

    if (!changed('podium', top.map((entry) => [entry.name, entry.avatarUrl, entry.xp, entry.messages, entry.voiceSeconds]))) return;
    const first = !host.querySelector('.pod__who');
    const best = top[0]?.xp || 1;
    for (const place of [1, 2, 3]) {
      const step = $(`.pod__step--${place}`, host);
      if (!step) continue;
      const entry = top[place - 1];
      $('.pod__who', step)?.remove();
      step.classList.toggle('is-empty', !entry);
      if (!entry) {
        step.style.removeProperty('--r');
        continue;
      }
      step.style.setProperty('--r', String(Math.max(0.28, Math.min(1, entry.xp / best)).toFixed(3)));
      const who = api.el('div', 'pod__who');
      const face = api.el('span', 'pod__face');
      face.append(api.avatarNode(entry));
      const xp = api.el('span', 'pod__xp', `+${num(entry.xp)}`);
      xp.append(api.el('small', '', 'XP'));
      const meta = [isNum(entry.messages) ? `${num(entry.messages)} üzenet` : '', isNum(entry.voiceSeconds) ? hoursText(entry.voiceSeconds) : '']
        .filter(Boolean).join(' · ');
      who.append(face, api.el('span', 'pod__name', entry.name), xp);
      if (meta) who.append(api.el('span', 'pod__meta', meta));
      step.prepend(who);
    }
    if (first && top.length && !reduced) {
      host.classList.add('is-new');
      requestAnimationFrame(() => requestAnimationFrame(() => host.classList.remove('is-new')));
    }

    const lead = $('[data-cx-pod-lead]');
    if (lead) {
      if (!period) lead.textContent = ' ';
      else if (!top.length) lead.textContent = 'Ezen a héten még senki nem szerzett XP-t.';
      else if (top.length === 1) lead.replaceChildren(api.el('b', '', top[0].name), ' vezet a héten.');
      else {
        const gap = top[0].xp - top[1].xp;
        lead.replaceChildren(api.el('b', '', top[0].name), gap > 0 ? ` ${num(gap)} XP-vel vezet ` : ' holtversenyben ', api.el('b', '', top[1].name), gap > 0 ? ' előtt.' : ' tagtársával.');
      }
    }
  }

  function renderKings(weekly) {
    for (const host of $$('[data-cx-king]')) {
      const kind = host.dataset.cxKing;
      const field = kind === 'voice' ? 'voiceSeconds' : 'messages';
      const list = Array.isArray(weekly?.[kind]) ? weekly[kind].filter((entry) => validPerson(entry) && isNum(entry[field])).slice(0, 3) : null;
      if (!changed(`king-${kind}`, list?.map((entry) => [entry.name, entry.avatarUrl, entry[field]]) ?? null)) continue;
      if (!list) {
        host.replaceChildren(api.el('li', 'cx-empty', 'Hamarosan.'));
        continue;
      }
      if (!list.length) {
        host.replaceChildren(api.el('li', 'cx-empty', kind === 'voice' ? 'Ezen a héten még senki nem volt a hangban.' : 'Ezen a héten még senki nem írt.'));
        continue;
      }
      host.replaceChildren(...list.map((entry, index) => {
        const li = api.el('li', 'cx-king__row');
        const value = api.el('span', 'cx-king__value');
        if (kind === 'voice') {
          const hours = entry.voiceSeconds / 3600;
          if (hours >= 1) value.append(api.formatNumber(Math.floor(hours)), api.el('small', '', 'óra'));
          else value.append(api.formatNumber(Math.round(entry.voiceSeconds / 60)), api.el('small', '', 'perc'));
        } else {
          value.append(num(entry.messages), api.el('small', '', 'üzenet'));
        }
        li.append(api.el('span', 'cx-king__rank', String(index + 1)), api.avatarNode(entry), api.el('span', 'cx-king__name', entry.name), value);
        return li;
      }));
    }
  }

  // --- Csapatot keresnek ----------------------------------------------------------------------------------------

  function renderLfg(list, now, stale) {
    const card = $('[data-cx-lfg]');
    if (!card) return;
    const posts = !stale && Array.isArray(list) ? list.filter((post) => post && typeof post === 'object') : null;
    card.dataset.state = posts === null ? 'off' : posts.length ? 'on' : 'empty';
    const total = $('[data-cx-lfg-total]', card);
    if (total) total.textContent = posts === null ? '–' : String(posts.length);
    for (const node of $$('[data-cx-mode]', card)) {
      const count = posts === null ? null : posts.filter((post) => post.mode === node.dataset.cxMode).length;
      const value = $('b', node);
      if (value) value.textContent = count === null ? '–' : String(count);
      node.classList.toggle('is-zero', count === 0);
    }
    const host = $('[data-cx-lfg-list]', card);
    if (!host) return;
    const newest = (posts ?? [])
      .slice()
      .sort((left, right) => (isNum(right.createdAt) ? right.createdAt : 0) - (isNum(left.createdAt) ? left.createdAt : 0))
      .slice(0, LFG_SHOWN);
    const minute = Math.floor(now / 60_000);
    if (!changed('lfg', [posts === null, newest, minute])) return;
    if (posts === null) {
      host.replaceChildren(api.el('li', 'cx-empty', 'Az élő keresések most nem érhetők el. Nézz be kicsit később.'));
      return;
    }
    if (!posts.length) {
      const empty = api.el('li', 'cx-empty', 'Most épp nincs nyitott keresés. Indíts egyet a ');
      empty.append(api.el('code', 'code', '/csapattárs'), ' paranccsal: a bot értesíti a hozzád hasonló rangúakat.');
      host.replaceChildren(empty);
      return;
    }
    const rows = newest.map((post) => {
      const li = document.createElement('li');
      const mode = MODES.includes(post.mode) ? post.mode : 'premier';
      const url = typeof post.url === 'string' && DISCORD_LINK_RE.test(post.url) ? post.url : null;
      const row = api.el(url ? 'a' : 'div', `cx-post cx-post--${mode}`);
      if (url) {
        row.href = url;
        row.rel = 'noopener';
      }
      const owner = (Array.isArray(post.slots) ? post.slots : []).find((slot) => slot?.kind === 'owner');
      const ownerName = text(owner?.name, 40) || 'Játékos';
      const face = api.avatarNode({ name: ownerName, avatarUrl: owner?.avatar });
      face.title = ownerName;
      const main = api.el('span', 'cx-post__main');
      const line = api.el('span', 'cx-post__line');
      line.append(
        api.el('span', 'cx-post__mode', text(post.modeLabel, 24) || MODE_LABELS[mode]),
        api.el('span', 'cx-post__need', isNum(post.need) && post.need > 0 ? `Még ${post.need} kell` : 'Megvan a csapat'),
      );
      const facts = [];
      if (post.ranked !== false && text(post.range, 40)) facts.push(text(post.range, 40));
      if (isNum(post.startsAt)) facts.push(clock.format(new Date(post.startsAt)));
      else if (text(post.when, 24)) facts.push(text(post.when, 24));
      if (isNum(post.createdAt)) facts.push(`kiírva ${api.ago(post.createdAt, now)}`);
      main.append(line, api.el('span', 'cx-post__facts', facts.join(' · ')));
      const count = api.el('span', 'cx-post__count', `${isNum(post.filled) ? post.filled : '?'}/${isNum(post.size) ? post.size : '?'}`);
      row.append(face, main, count);
      li.append(row);
      return li;
    });
    // Ha több keresés van, mint amennyi itt látszik: link a teljes listára (lent, a Csapatkeresés részben).
    if (posts.length > newest.length) {
      const more = api.el('a', 'textlink cx-lfg__more', `+${posts.length - newest.length} további keresés`);
      more.href = '#csapatkereses';
      const li = api.el('li', '');
      li.append(more);
      rows.push(li);
    }
    host.replaceChildren(...rows);
  }

  // --- Számok: ma és az elmúlt 7 nap --------------------------------------------------------------------------

  const RANGES = {
    today: {
      title: 'ma',
      compare: 'a tegnapihoz képest, ugyaneddig',
      note: 'A mai nap éjféltől, magyar idő szerint. A változás a tegnapihoz képest, ugyaneddig az időpontig.',
      sub: { m: 'óránként', v: 'a legtöbb egyszerre, óránként' },
    },
    week: {
      title: 'az elmúlt 7 napban',
      compare: 'az előző 7 naphoz képest',
      note: 'Az elmúlt 7 nap a maival együtt, magyar idő szerint. A változás az előző 7 naphoz képest.',
      sub: { m: 'naponként', v: 'a legtöbb egyszerre, naponként' },
    },
  };

  function validPeriod(period) {
    return period && typeof period === 'object' && Array.isArray(period.series);
  }

  // A diagram oszlopai: ma 24 óra (a még el nem kezdett órák üresen), 7 napnál a 7 nap. Az utolsó oszlop még tart (halvány).
  function slotsFor(range, period) {
    if (range === 'today') {
      const byHour = new Map(period.series.filter((slot) => isNum(slot?.h)).map((slot) => [slot.h, slot]));
      const last = Math.max(-1, ...byHour.keys());
      return Array.from({ length: 24 }, (_, hour) => {
        const slot = byHour.get(hour);
        return {
          label: hour % 3 === 0 ? String(hour) : '',
          title: `${String(hour).padStart(2, '0')}:00–${String((hour + 1) % 24).padStart(2, '0')}:00`,
          m: slot && isNum(slot.m) ? slot.m : null,
          v: slot && isNum(slot.v) ? slot.v : null,
          empty: !slot,
          partial: hour === last,
        };
      });
    }
    const days = period.series.filter((slot) => typeof slot?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(slot.day)).slice(-7);
    return days.map((slot, index) => {
      const date = new Date(`${slot.day}T12:00:00Z`);
      return {
        label: dayKeyShort.format(date).replace('.', ''),
        title: dayKeyLong.format(date),
        m: isNum(slot.m) ? slot.m : null,
        v: isNum(slot.v) ? slot.v : null,
        empty: false,
        partial: index === days.length - 1,
      };
    });
  }

  function drawChart(series, slots, unit) {
    const plot = $(`[data-cx-chart="${series}"]`);
    const axis = $(`[data-cx-axis="${series}"]`);
    const table = $(`[data-cx-table="${series}"]`);
    if (!plot) return;
    const values = slots.map((slot) => slot[series]).filter(isNum);
    const max = Math.max(1, ...values);
    const peak = values.length ? Math.max(...values) : null;
    plot.replaceChildren(...slots.map((slot, index) => {
      const value = slot[series];
      const col = api.el('span', 'cx-col');
      col.dataset.i = String(index);
      if (slot.empty || value === null) col.classList.add('is-empty');
      if (slot.partial) col.classList.add('is-partial');
      if (value !== null && value === peak && peak > 0) col.classList.add('is-peak');
      const bar = api.el('i', 'cx-bar');
      bar.style.setProperty('--h', String(value === null ? 0 : (value / max).toFixed(4)));
      col.append(bar);
      col.dataset.value = value === null ? '' : String(value);
      col.dataset.title = slot.title;
      col.dataset.unit = unit;
      return col;
    }));
    if (peak > 0) {
      const ref = api.el('span', 'cx-chart__ref');
      ref.append(api.el('span', '', `${num(peak)} ${unit}`));
      plot.append(ref);
    }
    if (axis) axis.replaceChildren(...slots.map((slot) => api.el('span', '', slot.label)));
    if (table) {
      const caption = api.el('caption', '', series === 'm' ? 'Üzenetek' : 'A hangban egyszerre, a legtöbb');
      const rows = slots.filter((slot) => !slot.empty).map((slot) => {
        const tr = document.createElement('tr');
        tr.append(api.el('th', '', slot.title), api.el('td', '', slot[series] === null ? 'nincs adat' : `${num(slot[series])} ${unit}`));
        return tr;
      });
      table.replaceChildren(caption, ...rows);
    }
  }

  function setKpi(name, value) {
    const node = $(`[data-cx-kpi="${name}"]`);
    if (node) node.textContent = value;
  }

  function renderNumbers() {
    const activity = state.activity;
    const tabs = $('[data-cx-range-tabs]');
    const hasWeek = validPeriod(activity?.week);
    if (tabs) tabs.hidden = !hasWeek || !validPeriod(activity?.today);
    if (state.range === 'week' && !hasWeek) state.range = 'today';
    if (state.range === 'today' && !validPeriod(activity?.today) && hasWeek) state.range = 'week';
    const range = state.range;
    const period = activity?.[range] ?? null;
    const meta = RANGES[range];

    for (const tab of $$('[data-cx-range]')) {
      const selected = tab.dataset.cxRange === range;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    const panel = $('[data-cx-range-panel]');
    if (panel && tabs && !tabs.hidden) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', `range-tab-${range}`);
    }
    const title = $('[data-cx-range-title]');
    if (title) title.textContent = meta.title;

    if (!changed('numbers', [range, period, state.stale])) return;
    const ok = validPeriod(period);
    setKpi('messages', num(ok ? period.messages : null));
    setKpi('chatters', num(ok ? period.chatters : null));
    const hoursNode = $('[data-cx-kpi="voiceHours"]');
    if (hoursNode) {
      const minutes = ok && isNum(period.voiceMinutes) ? period.voiceMinutes : null;
      if (minutes === null) hoursNode.textContent = '–';
      else if (minutes < 60) hoursNode.replaceChildren(num(minutes), api.el('small', '', 'perc'));
      else hoursNode.replaceChildren(num(Math.round(minutes / 60)), api.el('small', '', 'óra'));
    }
    setKpi('voiceUsers', num(ok ? period.voiceUsers : null));
    setKpi('peak', num(ok ? period.peak : null));
    setKpi('joins', num(ok ? period.joins : null));
    setDelta($('[data-cx-kpi-delta="messages"]'), ok ? period.change?.messages ?? null : null, meta.compare);
    setDelta($('[data-cx-kpi-delta="voice"]'), ok ? period.change?.voice ?? null : null, meta.compare);
    const peakNote = $('[data-cx-kpi-note="peak"]');
    if (peakNote) {
      const at = ok && isNum(period.peakAt) && period.peak > 0 ? period.peakAt : null;
      peakNote.textContent = at === null ? 'fő egyszerre' : `fő, ${range === 'today' ? clock.format(new Date(at)) : dateShort.format(new Date(at))}`;
    }
    for (const series of ['m', 'v']) {
      const sub = $(`[data-cx-chart-sub="${series}"]`);
      if (sub) sub.textContent = meta.sub[series];
    }
    const slots = ok ? slotsFor(range, period) : [];
    const charts = $('.cx-charts');
    if (charts) charts.hidden = !ok;
    drawChart('m', slots, 'üzenet');
    drawChart('v', slots, 'fő');
    const note = $('[data-cx-range-note]');
    if (note) {
      const parts = [meta.note];
      if (ok && period.partial) parts.push('A mérés ebben az időszakban indult, ezért a számok kisebbek a valósnál.');
      if (state.stale) parts.push('Most nem frissül: ez a bot legutóbbi adata.');
      if (!ok) parts.splice(0, parts.length, 'A számok a bot következő frissítésével jelennek meg.');
      note.textContent = parts.join(' ');
    }
  }

  function setupRange() {
    const tabs = $('[data-cx-range-tabs]');
    if (!tabs) return;
    const select = (range, focus = false) => {
      if (range === state.range) return;
      state.range = range;
      renderNumbers();
      for (const plot of $$('[data-cx-chart]')) regrow(plot);
      if (focus) $(`[data-cx-range="${range}"]`)?.focus();
    };
    tabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-cx-range]');
      if (tab) select(tab.dataset.cxRange);
    });
    tabs.addEventListener('keydown', (event) => {
      const list = $$('[data-cx-range]', tabs);
      const current = list.indexOf(document.activeElement);
      if (current < 0) return;
      const moves = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: list.length - 1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      select(list[(moves[event.key] + list.length) % list.length].dataset.cxRange, true);
    });
  }

  // Buborék az oszlop fölött (egér vagy érintés): az érték és az időszak. A pozíció transform, nincs elrendezés-számolás
  // görgetéskor; a buborék csak a mutató mozgására frissül.
  function setupTips() {
    const tip = $('[data-cx-tip]');
    const box = tip?.parentElement;
    if (!tip || !box) return;
    let active = null;
    const hide = () => {
      tip.classList.remove('is-on');
      active?.classList.remove('is-hover');
      active = null;
    };
    const show = (col) => {
      if (col === active) return;
      active?.classList.remove('is-hover');
      active = col;
      if (!col || col.classList.contains('is-empty') || col.dataset.value === '') {
        hide();
        return;
      }
      col.classList.add('is-hover');
      tip.replaceChildren(api.el('b', '', num(Number(col.dataset.value))), `${col.dataset.unit} · ${col.dataset.title}`);
      tip.hidden = false;
      const boxRect = box.getBoundingClientRect();
      const colRect = col.getBoundingClientRect();
      const bar = col.firstElementChild?.getBoundingClientRect() ?? colRect;
      const width = tip.offsetWidth;
      const x = Math.min(Math.max(0, colRect.left - boxRect.left + colRect.width / 2 - width / 2), boxRect.width - width);
      const y = Math.max(0, bar.top - boxRect.top - tip.offsetHeight - 8);
      tip.style.setProperty('--tx', `${Math.round(x)}px`);
      tip.style.setProperty('--ty', `${Math.round(y)}px`);
      tip.classList.add('is-on');
    };
    for (const plot of $$('[data-cx-chart]')) {
      plot.addEventListener('pointermove', (event) => show(event.target.closest('.cx-col')));
      plot.addEventListener('pointerdown', (event) => show(event.target.closest('.cx-col')));
      plot.addEventListener('pointerleave', hide);
    }
    document.addEventListener('pointerdown', (event) => {
      if (active && !event.target.closest('[data-cx-chart]')) hide();
    });
  }

  // --- A bot fejléce: a mai parancsok ---------------------------------------------------------------------------

  function renderCommands(today) {
    const box = $('[data-cx-commands]');
    if (!box) return;
    const count = today?.commands;
    box.hidden = !isNum(count) || count <= 0;
    const value = $('[data-cx-commands-n]', box);
    if (value) value.textContent = num(count);
  }

  // --- Indítás ------------------------------------------------------------------------------------------------

  function render(detail) {
    if (!detail || detail.error) {
      // Hálózati hiba: a már látszó adat marad; ha még nem volt, „nem elérhető”.
      if (!state.hadData) {
        renderLive(null, Date.now(), true, true);
        renderLfg(null, Date.now(), true);
      }
      return;
    }
    const { data, now = Date.now(), stale = false, liveStale = true } = detail;
    state.hadData = true;
    state.stale = Boolean(stale);
    renderLive(data, now, liveStale);
    renderPodium(data?.weekly ?? null, now);
    renderKings(data?.weekly ?? null);
    renderLfg(data?.lfg, now, liveStale);
    const activity = data?.activity && typeof data.activity === 'object' ? data.activity : null;
    if (activity || !state.activity) state.activity = activity;
    renderNumbers();
    for (const plot of $$('[data-cx-chart]')) if (plot.childElementCount) grow(plot);
    renderCommands(stale ? null : activity?.today ?? null);
    renderWeekDots(activity);
  }

  function start() {
    api = window.cs2hun;
    if (!api || start.done) return;
    start.done = true;
    for (const step of [setupRange, setupTips]) {
      try {
        step();
      } catch (error) {
        console.error(`community-hub.js: ${step.name}`, error);
      }
    }
    document.addEventListener('cs2hun:stats', (event) => render(event.detail));
    if (api.stats) render(api.stats);
  }

  if (window.cs2hun) start();
  else document.addEventListener('cs2hun:ready', start, { once: true });
})();
