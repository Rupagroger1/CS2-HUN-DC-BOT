// Az 1v1 Aréna központja (/1v1, 2026-12-07: a tulajdonos kérésére teljesen újratervezve).
//
// Adat: a site.js egyetlen /api/stats-lekéréséből (30 mp-enként, csak látható fülön), a cs2hun:stats eseményen át; ez a
// szkript maga nem kér le élő adatot. Külön kérés csak akkor megy ki, ha a látogató kéri: egy játékos adatlapja
// (/api/arena/profile, 2 percig gyorsítótárazva) és a kereső listája (/api/arena/players, az első kattintáskor).
// Minden szám valódi: ha egy adat hiányzik (pl. régi pillanatkép), „–” látszik, kitalált érték sosem.
//
// Animáció (README, Akadásmentesség): csak transform és opacity – a dobogó egyszer felnő, az adatlap beúszik, a győzelmi
// sávok kitöltése scaleX. Semmi nem fut folyamatosan.
(() => {
  'use strict';

  const hub = document.querySelector('[data-hub]');
  if (!hub) return;

  const root = document.documentElement;
  const reduced = root.dataset.motion === 'off';
  const SLUG_RE = /^[0-9a-f]{10}$/;
  const PROFILE_TTL_MS = 120_000;
  const PLAYERS_TTL_MS = 5 * 60_000;
  const TOP_SHORT = 10;
  const WHO_LIMIT = 5;
  const RECENT_LIMIT = 6;
  const SEARCH_LIMIT = 8;
  const MINUS = '−';
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  let api = null;
  const state = {
    now: Date.now(),
    top: [],
    // A külön toplista-oldalon (data-hub-rows="all") alapból mind az 50 sor látszik.
    showAll: Boolean(document.querySelector('[data-hub-rows="all"]')),
    rowsKey: '',
    podiumKey: '',
    loaded: false,
    profiles: new Map(),
    players: null,
    meKey: '',
  };

  // --- Segédek -------------------------------------------------------------------------------------------------

  const num = (value) => (api.isNum(value) ? api.formatNumber(value) : '–');
  // Az ELO 4 óta (2026-12-15) a pont tizedesre pontos: magyar tizedesvesszővel (site.js: formatPoints).
  const points = (value) => (typeof api?.formatPoints === 'function' ? api.formatPoints(value) : String(Math.abs(value)));
  const signed = (value) => (value > 0 ? `+${points(value)}` : value < 0 ? `${MINUS}${points(value)}` : '0');
  // A határozott névelő egy szám előtt: „az 1”, „az 5”, „az 50”, de „a 10”, „a 12”, „a 30” (a kiejtés első hangja szerint).
  const articleFor = (n) => {
    const digits = String(Math.trunc(Math.abs(n)));
    const vowel = digits[0] === '5' || (digits[0] === '1' && (digits.length === 1 || digits.length === 4));
    return vowel ? 'az' : 'a';
  };

  function winRate(wins, losses) {
    if (!api.isNum(wins) || !api.isNum(losses) || wins + losses <= 0) return null;
    return wins / (wins + losses);
  }

  const percent = (ratio) => (ratio === null ? '–' : `${Math.round(ratio * 100)}%`);

  // Játékidő: egy óra alatt percben, tíz óra alatt egy tizedessel, fölötte egész órában.
  function hoursText(seconds) {
    if (!api.isNum(seconds) || seconds < 0) return '–';
    if (seconds < 3600) return `${Math.round(seconds / 60)} perc`;
    const hours = seconds / 3600;
    return hours < 10 ? `${hours.toFixed(1).replace('.', ',')} óra` : `${api.formatNumber(hours)} óra`;
  }

  const text = (value, max = 40) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

  // A név: ha van profilja, link a profilra (data-player: egy sima kattintás az adatlapot nyitja, a középső vagy
  // Ctrl-kattintás a teljes profilt új lapon).
  function nameNode(name, slug, className) {
    if (typeof slug === 'string' && SLUG_RE.test(slug)) {
      const link = api.el('a', className, name);
      link.href = `/jatekos/${slug}`;
      link.dataset.player = slug;
      return link;
    }
    return api.el('span', className, name);
  }

  function nameWithVip(row, className, wrapClass) {
    const wrap = api.el('span', wrapClass);
    wrap.append(nameNode(text(row.name) || 'Névtelen játékos', row.slug, className));
    if (row.vip === true) wrap.append(api.vipBadge());
    return wrap;
  }

  function tierOf(row) {
    return api.tierNode(row.elo, { tier: Number.isInteger(row.tier) ? row.tier : undefined });
  }

  // Helyezés-változás 24 óra alatt (a bot küldi: prevRank; régi pillanatképben nincs).
  function moveNode(row) {
    if (!('prevRank' in row)) return null;
    if (row.prevRank === null) {
      const node = api.el('span', 'mv mv--new', 'ÚJ');
      node.title = 'Az elmúlt 24 órában került fel a toplistára';
      return node;
    }
    if (!api.isNum(row.prevRank)) return null;
    const diff = row.prevRank - row.rank;
    if (diff > 0) {
      const node = api.el('span', 'mv mv--up', `▲${diff}`);
      node.title = `${diff} helyet lépett előre 24 óra alatt`;
      return node;
    }
    if (diff < 0) {
      const node = api.el('span', 'mv mv--down', `▼${-diff}`);
      node.title = `${-diff} helyet esett vissza 24 óra alatt`;
      return node;
    }
    const node = api.el('span', 'mv mv--same', '–');
    node.title = 'Nem mozdult 24 óra alatt';
    return node;
  }

  // A név elején/végén álló szóköz és láthatatlan formázójel (Unicode Cf, pl. a „tag” karakterek).
  const EDGE_BLANK = /^[\s\p{Cf}]+|[\s\p{Cf}]+$/gu;

  function validTop(top) {
    return (Array.isArray(top) ? top : [])
      .filter((row) => row && typeof row.name === 'string' && row.name.replace(EDGE_BLANK, '') && api.isNum(row.rank) && api.isNum(row.elo))
      .map((row) => ({ ...row, name: row.name.replace(EDGE_BLANK, '') }))
      .slice(0, 50);
  }

  const youSlug = () => api.account.info?.slug ?? null;

  // --- Megjelenítés ------------------------------------------------------------------------------------------

  function render(detail) {
    if (!detail || detail.error) {
      markUnavailable();
      return;
    }
    state.loaded = true;
    state.now = api.isNum(detail.now) ? detail.now : Date.now();
    const arena = detail.data?.arena ?? null;
    const online = Boolean(arena) && arena.state === 'online' && !detail.stale;
    const live = online && !detail.liveStale;
    state.top = validTop(arena?.top);
    renderLive(arena, online, live);
    renderPodium(state.top);
    renderRows();
    renderBoards(arena?.boards ?? null);
    renderArenas(arena, online, live);
    renderTiles(arena?.stats ?? null, arena);
    renderDuelDots(arena?.stats ?? null);
    renderYou();
  }

  function markUnavailable() {
    if (state.loaded) return;
    const rows = $('[data-hub-rows]');
    if (rows) rows.replaceChildren(api.el('li', 'hub-empty', 'A toplista most nem érhető el, nézz vissza kicsit később.'));
    const lead = $('[data-hub-lead]');
    if (lead) lead.textContent = 'A toplista most nem érhető el.';
    const who = $('[data-hub-who]');
    if (who) who.replaceChildren(api.el('li', 'hub-empty', 'Most nem érhető el.'));
    const arenas = $('[data-hub-arenas]');
    if (arenas) arenas.replaceChildren(api.el('p', 'hub-empty', 'Az arénák állapota most nem érhető el.'));
  }

  // A fejléc pontjai: egy pont egy párbaj az elmúlt 24 órából (arena.stats.day; a „week” hétfőn nulláról indul). A dots.js a data-count változását figyeli;
  // túl sok pontnál (gyenge gép) egy pont több párbajt jelent, és ezt a felirat is kiírja.
  const DUEL_DOTS_MAX = 5000;
  // Ennél kevesebb pontból a felirat (1V1) már nem olvasható: olyankor az alap pontszám marad, felirat nélkül.
  const DUEL_DOTS_MIN = 400;

  function renderDuelDots(stats) {
    const slot = $('[data-hub-duels]');
    if (!slot || !api.isNum(stats?.day) || stats.day < DUEL_DOTS_MIN) return;
    const per = Math.ceil(stats.day / DUEL_DOTS_MAX);
    const count = String(Math.round(stats.day / per));
    const field = slot.closest('[data-field]');
    if (field && field.dataset.count !== count) field.dataset.count = count;
    const note = $('[data-hub-duels-note]');
    if (note) note.textContent = `${num(stats.day)} párbaj az elmúlt 24 órában. Egy pont ${per === 1 ? 'egy' : num(per)} párbaj.`;
  }

  // A) Élő állapot: létszám, telítettség, párbajok az elmúlt órában és 24 órában, és kik vannak fent.
  const LOAD_LABELS = ['üres', 'csendes', 'élénk', 'pörgős', 'telt ház'];

  function renderLive(arena, online, live) {
    const players = online && api.isNum(arena.players) ? arena.players : null;
    const max = online && api.isNum(arena.maxPlayers) ? arena.maxPlayers : null;
    for (const node of $$('[data-hub-now]')) node.textContent = players === null ? '–' : String(players);
    for (const node of $$('[data-hub-max]')) node.textContent = max === null ? '–' : String(max);
    const load = $('[data-hub-load]');
    if (load) {
      if (players === null || !max) {
        load.hidden = true;
      } else {
        const ratio = players / max;
        const level = players === 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.6 ? 2 : ratio < 0.9 ? 3 : 4;
        load.textContent = `· ${LOAD_LABELS[level]}`;
        load.title = `Telítettség: ${Math.round(Math.min(1, ratio) * 100)}%`;
        load.hidden = false;
      }
    }
    const activity = live && arena.activity && typeof arena.activity === 'object' ? arena.activity : null;
    for (const node of $$('[data-hub-act]')) {
      const value = activity?.[node.dataset.hubAct];
      node.textContent = api.isNum(value) ? api.formatNumber(value) : '–';
    }

    const host = $('[data-hub-who]');
    if (!host) return;
    const more = $('[data-hub-who-more]');
    const roster = live && Array.isArray(arena.roster) ? arena.roster.filter((entry) => entry && typeof entry.name === 'string') : null;
    if (more) more.hidden = !roster || roster.length <= WHO_LIMIT;
    if (!online) {
      host.replaceChildren(api.el('li', 'hub-empty', arena?.state === 'offline' ? 'A szerver most nem elérhető.' : 'Most nem tudjuk, ki van fent.'));
      return;
    }
    if (!roster) {
      host.replaceChildren(api.el('li', 'hub-empty', 'A névsor most nem érhető el.'));
      return;
    }
    // A létszám (fent) a szerver lekérdezéséből jön: minden csatlakozott ember, a még betöltő, a néző és az !afk is.
    // A névsor csak a T/CT-ben, arénában lévőket mutatja (a plugin jelzéséből), ezért a kettő eltérhet; a különbséget
    // kiírjuk, hogy ne tűnjön hibának (a tulajdonos, 2026-12-21: „5/3 játékost mutat … miért van csak 3?”).
    const outside = players === null ? 0 : Math.max(0, players - roster.length);
    const outsideNote = () => api.el('li', 'hub-empty hub-who__outside', roster.length
      ? `+${outside} játékos most lép be, vagy nézőként / AFK-ban van fent.`
      : `${outside} játékos most lép be, vagy nézőként / AFK-ban van fent.`);
    if (!roster.length) {
      host.replaceChildren(outside
        ? outsideNote()
        : api.el('li', 'hub-empty', 'Most senki sincs bent.'));
      return;
    }
    // Az előnézetben a legerősebbek (ELO szerint); a teljes névsor arénánként lent, az Arénák részben.
    const best = [...roster].sort((a, b) => (b.elo ?? -1) - (a.elo ?? -1)).slice(0, WHO_LIMIT);
    const rows = best.map((entry) => {
      const li = api.el('li');
      const arenaNo = api.isNum(entry.arena) ? `#${entry.arena}` : '–';
      const tag = api.el('span', 'hub-who__arena', arenaNo);
      tag.title = api.isNum(entry.arena) ? `${entry.arena}. aréna` : 'Várakozik';
      li.append(tag, nameNode(text(entry.name), entry.slug, 'hub-who__name'), api.el('span', 'hub-who__elo', api.isNum(entry.elo) ? String(entry.elo) : ''));
      return li;
    });
    if (outside) rows.push(outsideNote());
    host.replaceChildren(...rows);
  }

  // B) A dobogó: 2–1–3 sorrendben. Csak akkor rajzolódik újra, ha változott.
  function podiumStep(place, row) {
    const li = api.el('li', `pod__step pod__step--${place}`);
    if (!row) {
      li.classList.add('is-empty');
      const bar = api.el('div', 'pod__bar');
      bar.append(api.el('span', 'pod__place', String(place)));
      li.append(bar);
      return li;
    }
    const who = api.el('div', 'pod__who');
    const face = api.el('span', 'pod__face');
    face.append(api.avatarNode({ name: row.name, avatarUrl: row.avatarUrl }));
    const elo = api.el('span', 'pod__elo', String(row.elo));
    elo.append(api.el('small', null, 'ELO'));
    const meta = api.el('span', 'pod__meta');
    const rate = winRate(row.wins, row.losses);
    if (rate !== null) meta.append(api.el('span', null, `${percent(rate)} győzelem`));
    const trend = api.el('span', 'pod__trend');
    if (api.isNum(row.delta24) && row.delta24 !== 0) {
      trend.append(api.el('span', row.delta24 > 0 ? 'mv mv--up' : 'mv mv--down', `${signed(row.delta24)} ma`));
    }
    const move = moveNode(row);
    if (move && !move.classList.contains('mv--same')) trend.append(move);
    if (trend.childNodes.length) meta.append(trend);
    who.append(face, nameNode(text(row.name), row.slug, 'pod__name'), tierOf(row), elo, meta);
    const bar = api.el('div', 'pod__bar');
    bar.append(api.el('span', 'pod__place', String(place)));
    li.append(who, bar);
    return li;
  }

  function renderPodium(top) {
    const host = $('[data-hub-podium]');
    if (!host) return;
    const three = top.slice(0, 3);
    const key = JSON.stringify(three.map((row) => [row.rank, row.name, row.elo, row.tier, row.slug, row.vip, row.avatarUrl, row.wins, row.losses, row.delta24, row.prevRank]));
    if (key !== state.podiumKey) {
      const first = state.podiumKey === '';
      state.podiumKey = key;
      const byRank = new Map(three.map((row) => [row.rank, row]));
      if (first && !reduced && three.length) host.classList.add('is-new');
      host.replaceChildren(podiumStep(2, byRank.get(2)), podiumStep(1, byRank.get(1)), podiumStep(3, byRank.get(3)));
      // Az első rajzolás után egy képkockával indul az átmenet (a tömbök felnőnek, a nevek beúsznak).
      if (host.classList.contains('is-new')) requestAnimationFrame(() => requestAnimationFrame(() => host.classList.remove('is-new')));
    }
    const lead = $('[data-hub-lead]');
    if (!lead) return;
    const [one, two] = top;
    if (!one) {
      lead.textContent = 'Még senki sincs a toplistán: az első párbaj után felkerülsz.';
      return;
    }
    const name = api.el('b', null, text(one.name));
    if (!two) {
      lead.replaceChildren(name, ' vezet.');
      return;
    }
    const gap = one.elo - two.elo;
    if (gap > 0) lead.replaceChildren(name, ` ${gap} ponttal vezet ${text(two.name)} előtt.`);
    else lead.replaceChildren('Fej fej mellett: ', name, ` és ${text(two.name)} azonos ELO-n áll.`);
  }

  // A toplista sorai (az első 10, vagy kérésre mind az 50).
  function boardRow(row, you) {
    const li = api.el('li', `lbx__row${row.rank <= 3 ? ` lbx__row--${row.rank}` : ''}`);
    if (row.slug && SLUG_RE.test(row.slug)) {
      li.classList.add('is-link');
      li.dataset.slug = row.slug;
    }
    if (you && row.slug === you) li.classList.add('is-you');

    const rank = api.el('span', 'lbx__rank');
    rank.append(api.el('span', 'lbx__pos', String(row.rank)));
    const move = moveNode(row);
    if (move) rank.append(move);

    const who = api.el('div', 'lbx__who');
    who.append(nameWithVip(row, 'lbx__name', 'lbx__name-wrap'));
    const sub = api.el('div', 'lbx__sub');
    sub.append(tierOf(row));
    const rate = winRate(row.wins, row.losses);
    if (rate !== null) sub.append(api.el('span', 'lbx__mob', `${percent(rate)} · ${row.wins}–${row.losses}`));
    who.append(sub);

    const elo = api.el('div', 'lbx__elo');
    elo.append(api.el('b', null, String(row.elo)));
    if (api.isNum(row.delta24)) {
      const delta = api.el('span', `lbx__d lbx__d--${row.delta24 > 0 ? 'up' : row.delta24 < 0 ? 'down' : 'zero'}`, row.delta24 ? signed(row.delta24) : '±0');
      delta.title = 'ELO-változás az elmúlt 24 órában';
      elo.append(delta);
    }

    const wl = api.el('span', 'lbx__wl');
    if (api.isNum(row.wins) && api.isNum(row.losses)) wl.append(String(row.wins), api.el('i', null, '–'), String(row.losses));
    else wl.textContent = '–';

    const wr = api.el('div', `wr${rate !== null && rate >= 0.5 ? ' wr--good' : ''}`);
    const bar = api.el('span', 'wr__bar');
    bar.style.setProperty('--wr', rate === null ? '0' : rate.toFixed(3));
    wr.append(bar, api.el('span', 'wr__n', percent(rate)));

    const hs = api.el('span', 'lbx__hs', api.isNum(row.hs) ? `${row.hs}%` : '–');
    hs.title = 'A győzelmek közül fejlövéssel (a szezonban)';
    const time = api.el('span', 'lbx__time', hoursText(row.playtime));
    li.append(rank, who, elo, wl, wr, hs, time);
    return li;
  }

  function renderRows() {
    const host = $('[data-hub-rows]');
    if (!host) return;
    const you = youSlug();
    const rows = state.top.slice(0, state.showAll ? 50 : TOP_SHORT);
    const key = JSON.stringify([rows, you]);
    const more = $('[data-hub-more]');
    if (more) {
      more.hidden = state.top.length <= TOP_SHORT;
      more.setAttribute('aria-expanded', String(state.showAll));
      more.replaceChildren(state.showAll ? 'Csak az első 10' : `Mind ${articleFor(state.top.length)} ${state.top.length}`);
    }
    if (key === state.rowsKey) return;
    state.rowsKey = key;
    if (!rows.length) {
      host.replaceChildren(api.el('li', 'hub-empty', 'Még senki sincs a toplistán: az első párbaj után bárki felkerül.'));
      return;
    }
    host.replaceChildren(...rows.map((row) => boardRow(row, you)));
  }

  // A mellékes listák: a hét formája, a heti sorozat- és fejlövéskirály, a legaktívabbak (7 nap), a legtöbb játékidő.
  const BOARD_EMPTY = {
    week: 'Ezen a héten még nincs pontszerző.',
    streak: 'Ezen a héten még nincs legalább 3 győzelmes sorozat.',
    headshot: 'Ezen a héten még nincs fejlövéses győzelem.',
    active: 'Az elmúlt 7 napban nem volt párbaj.',
    playtime: 'Még nincs mért játékidő.',
  };
  const weekStartFormat = new Intl.DateTimeFormat('hu-HU', { month: 'short', day: 'numeric', timeZone: 'Europe/Budapest' });

  function boardValue(kind, entry) {
    if (kind === 'week') {
      const node = api.el('span', 'mini__val mini__val--up', signed(entry.delta));
      if (api.isNum(entry.wins) && api.isNum(entry.losses)) node.title = `${entry.wins} győzelem, ${entry.losses} vereség a héten`;
      return node;
    }
    if (kind === 'active') return api.el('span', 'mini__val', `${num(entry.duels)} párbaj`);
    if (kind === 'streak') return api.el('span', 'mini__val mini__val--up', `${num(entry.streak)} győzelem`);
    if (kind === 'headshot') {
      const node = api.el('span', 'mini__val', `${num(entry.headshots)} HS`);
      if (api.isNum(entry.wins) && entry.wins > 0) {
        node.title = `${entry.headshots} fejlövéses győzelem ${entry.wins} pontot érő győzelemből (${Math.round((entry.headshots / entry.wins) * 100)}%)`;
      }
      return node;
    }
    return api.el('span', 'mini__val', hoursText(entry.seconds));
  }

  // A múlt hét királya a lista alatt (hétfőn hirdeti ki a bot a Discordon).
  function renderLastKings(last) {
    for (const host of $$('[data-hub-last-king]')) {
      const king = last && last[host.dataset.hubLastKing];
      if (!king || typeof king.name !== 'string') {
        host.hidden = true;
        continue;
      }
      const value = host.dataset.hubLastKing === 'streak' ? `${num(king.streak)} győzelem` : `${num(king.headshots)} fejlövés`;
      host.textContent = `Múlt heti király: ${king.name} (${value})`;
      host.hidden = false;
    }
  }

  function renderBoards(boards) {
    for (const host of $$('[data-hub-board]')) {
      const kind = host.dataset.hubBoard;
      const list = boards && Array.isArray(boards[kind]) ? boards[kind].filter((entry) => entry && typeof entry.name === 'string') : null;
      if (!list) {
        host.replaceChildren(api.el('li', 'hub-empty', 'Hamarosan.'));
        continue;
      }
      if (!list.length) {
        host.replaceChildren(api.el('li', 'hub-empty', BOARD_EMPTY[kind] ?? '–'));
        continue;
      }
      host.replaceChildren(...list.slice(0, 5).map((entry, index) => {
        const li = api.el('li', 'mini__row');
        li.append(api.el('span', 'mini__pos', String(index + 1)), nameWithVip(entry, null, 'mini__name'), boardValue(kind, entry));
        return li;
      }));
    }
    renderLastKings(boards ? boards.lastKings : null);
    const since = $('[data-hub-week-since]');
    if (since && boards && api.isNum(boards.weekStart)) since.textContent = `${weekStartFormat.format(new Date(boards.weekStart))} óta szerzett ELO`;
  }

  // Arénák élőben: arénánként a pár, alattuk a várakozók. Az aréna száma a játékbeli táblázatból jön (azonos nevű
  // játékosoknál nem tudjuk, ki melyik arénában van: ők a várakozók között látszanak).
  function arenaPlayer(entry) {
    const p = api.el('div', 'arena__p');
    p.append(nameWithVip(entry, null, 'arena__name'));
    p.append(api.isNum(entry.elo) ? tierOf(entry) : api.el('span', 'tier', 'új'));
    return p;
  }

  function renderArenas(arena, online, live) {
    const host = $('[data-hub-arenas]');
    if (!host) return;
    const note = $('[data-hub-arenas-note]');
    const roster = live && Array.isArray(arena.roster) ? arena.roster.filter((entry) => entry && typeof entry.name === 'string') : null;
    if (!roster) {
      if (note) note.textContent = '';
      const message = !online
        ? (arena?.state === 'offline' ? 'A szerver most nem elérhető (újraindul vagy karbantartás van).' : 'A szerver állapota most nem ismert.')
        : 'Az élő névsor most nem érhető el, nézz vissza kicsit később.';
      host.replaceChildren(api.el('p', 'hub-empty', message));
      return;
    }
    if (!roster.length) {
      if (note) note.textContent = '0 játékos';
      host.replaceChildren(api.el('p', 'hub-empty', 'Most senki sincs az arénákban.'));
      return;
    }
    const byArena = new Map();
    const waiting = [];
    for (const entry of roster) {
      if (api.isNum(entry.arena)) {
        if (!byArena.has(entry.arena)) byArena.set(entry.arena, []);
        byArena.get(entry.arena).push(entry);
      } else {
        waiting.push(entry);
      }
    }
    const cards = [...byArena].sort(([a], [b]) => a - b).map(([no, list]) => {
      const card = api.el('article', 'arena');
      const head = api.el('p', 'arena__n', 'Aréna ');
      head.append(api.el('b', null, String(no)));
      card.append(head, arenaPlayer(list[0]), api.el('span', 'arena__vs', 'VS'));
      if (list[1]) {
        card.append(arenaPlayer(list[1]));
      } else {
        const ghost = api.el('div', 'arena__p arena__p--ghost');
        const label = api.el('span', 'arena__name');
        label.append(api.el('span', null, 'bot vagy új ellenfél'));
        ghost.append(label);
        card.append(ghost);
      }
      for (const extra of list.slice(2)) card.append(arenaPlayer(extra));
      return card;
    });
    if (waiting.length) {
      const card = api.el('article', 'arena arena--wait');
      const head = api.el('p', 'arena__n', 'Várakozik ');
      head.append(api.el('b', null, String(waiting.length)));
      card.append(head, ...waiting.map(arenaPlayer));
      cards.push(card);
    }
    // Ha most nem fut párbaj (mindenki vár), a széles hasáb ne maradjon üres: egy sor elmondja, mi a helyzet.
    if (!byArena.size) cards.unshift(api.el('p', 'hub-empty', `Most nem fut párbaj: ${waiting.length} játékos vár ellenfélre.`));
    host.replaceChildren(...cards);
    if (note) note.textContent = `${roster.length} játékos · ${byArena.size} aréna`;
  }

  // Számok: a szezon és az elmúlt napok összesítői.
  function renderTiles(stats, arena) {
    const values = {
      duels: num(stats?.duels),
      day: num(stats?.day),
      week: num(stats?.week),
      players7: num(stats?.players7),
      players24: num(stats?.players24),
      ranked: num(api.isNum(arena?.ranked) ? Math.max(arena.ranked, state.top.length) : (state.top.length || null)),
      headshots: api.isNum(stats?.headshots) ? `${stats.headshots}%` : '–',
      playtime: api.isNum(stats?.playtimeSeconds) ? `${api.formatNumber(stats.playtimeSeconds / 3600)} óra` : '–',
    };
    for (const node of $$('[data-hub-stat]')) node.textContent = values[node.dataset.hubStat] ?? '–';
  }

  // --- C) A te számaid ---------------------------------------------------------------------------------------

  async function fetchProfile(slug) {
    const cached = state.profiles.get(slug);
    if (cached && Date.now() - cached.at < PROFILE_TTL_MS) return cached.value;
    const value = (async () => {
      try {
        const response = await fetch(`/api/arena/profile?slug=${slug}`, { headers: { accept: 'application/json' } });
        const body = await response.json().catch(() => null);
        if (response.ok && body?.ok && body.profile) return { ok: true, rank: body.rank ?? null, total: body.total ?? null, profile: body.profile };
        return { ok: false, missing: response.status === 404 };
      } catch {
        return { ok: false, missing: false };
      }
    })();
    state.profiles.set(slug, { at: Date.now(), value });
    const result = await value;
    // A hiba ne maradjon 2 percig a tárban (a következő kattintás próbálja újra).
    if (!result.ok && !result.missing) state.profiles.delete(slug);
    return result;
  }

  function statCell(label, value) {
    const div = api.el('div');
    div.append(api.el('dt', null, label), api.el('dd', null, value));
    return div;
  }

  async function renderYou() {
    const box = $('[data-hub-you]');
    if (!box) return;
    const rankNode = $('[data-hub-you-rank]', box);
    const info = api.account.token ? api.account.info : null;
    const slug = info?.slug && SLUG_RE.test(info.slug) ? info.slug : null;
    if (!info) {
      box.dataset.view = 'guest';
      rankNode.textContent = '';
      state.meKey = '';
      return;
    }
    if (!slug) {
      box.dataset.view = 'nolink';
      rankNode.textContent = '';
      state.meKey = '';
      return;
    }
    const result = await fetchProfile(slug);
    if (!result.ok) {
      box.dataset.view = result.missing ? 'nolink' : 'guest';
      rankNode.textContent = '';
      return;
    }
    const { profile: p } = result;
    // A toplista élő helyezése (ha rajta van), különben a profilé.
    const live = state.top.find((row) => row.slug === slug);
    const rank = live?.rank ?? result.rank;
    const key = JSON.stringify([slug, rank, p.elo, p.wins, p.losses, p.playtime, p.hs, p.updatedAt]);
    box.dataset.view = 'me';
    rankNode.textContent = api.isNum(rank) ? `#${rank}` : '';
    if (key === state.meKey) return;
    state.meKey = key;
    const me = $('[data-hub-me]', box);
    const head = api.el('div', 'me__head');
    const who = api.el('div');
    const name = api.el('span', 'me__name', text(p.name) || info.name || 'Te');
    who.append(name, api.tierNode(p.elo, { tier: Number.isInteger(p.tier) ? p.tier : undefined }));
    head.append(api.avatarNode({ name: p.name, avatarUrl: p.avatarUrl }), who);
    const grid = api.el('dl', 'me__grid');
    const rate = winRate(p.wins, p.losses);
    grid.append(
      statCell('ELO', num(p.elo)),
      statCell('Helyezés', api.isNum(rank) ? `${rank}.` : '–'),
      statCell('Győzelem', percent(rate)),
      statCell('Gy–V', api.isNum(p.wins) && api.isNum(p.losses) ? `${p.wins}–${p.losses}` : '–'),
      statCell('Párbaj', num(p.duels)),
      statCell('Játékidő', hoursText(p.playtime)),
    );
    const actions = api.el('div', 'me__actions');
    const open = api.el('button', 'btn btn--dark btn--sm', 'Adatlap');
    open.type = 'button';
    open.addEventListener('click', () => openPlayer(slug));
    const full = api.el('a', 'btn btn--ghost btn--sm', 'Teljes profil');
    full.href = `/jatekos/${slug}`;
    actions.append(open, full);
    me.replaceChildren(head, grid, actions);
  }

  // --- Kereső ------------------------------------------------------------------------------------------------

  const fold = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  async function loadPlayers() {
    if (state.players && Date.now() - state.players.at < PLAYERS_TTL_MS) return state.players.list;
    try {
      const response = await fetch('/api/arena/players', { headers: { accept: 'application/json' } });
      const body = response.ok ? await response.json() : null;
      const list = (Array.isArray(body?.players) ? body.players : [])
        .filter((row) => row && SLUG_RE.test(row.slug) && typeof row.name === 'string')
        .map((row) => ({ ...row, key: fold(row.name) }));
      state.players = { at: Date.now(), list };
      return list;
    } catch {
      return null;
    }
  }

  // A toplista-oldal fejléce: egy pont egy játékos, rangonként egy oszlop, a jobb szélső a Global Elite.
  async function setupRankDots() {
    const slot = $('[data-hub-ranks]');
    if (!slot) return;
    const players = await loadPlayers();
    const elos = (players ?? []).map((row) => row.elo).filter(api.isNum);
    if (elos.length < 20) return;
    const values = new Array(api.TIERS.length).fill(0);
    for (const elo of elos) values[api.tierOf(elo).index] += 1;
    slot.dataset.values = values.join(',');
    slot.dataset.dots = 'columns';
    slot.closest('[data-field]').dataset.count = String(elos.length);
    const note = $('[data-hub-ranks-note]');
    if (note) note.textContent = `${num(elos.length)} játékos rang szerint. Egy pont egy játékos.`;
  }

  function setupSearch() {
    const form = $('[data-hub-search]');
    if (!form) return;
    const input = $('[data-hub-q]', form);
    const list = $('[data-hub-results]', form);
    let matches = [];
    const hide = () => {
      list.hidden = true;
    };
    const show = async () => {
      const query = fold(input.value.trim());
      if (!query) {
        hide();
        return;
      }
      const players = await loadPlayers();
      if (fold(input.value.trim()) !== query) return;
      if (!players) {
        list.replaceChildren(api.el('li', 'hub-empty', 'A játékoslista most nem érhető el.'));
        list.hidden = false;
        return;
      }
      matches = players.filter((row) => row.key.includes(query)).slice(0, SEARCH_LIMIT);
      if (!matches.length) {
        list.replaceChildren(api.el('li', 'hub-empty', 'Nincs ilyen nevű játékos.'));
      } else {
        list.replaceChildren(...matches.map((row) => {
          const li = api.el('li');
          const button = api.el('button');
          button.type = 'button';
          button.append(
            api.el('span', 's-rank', api.isNum(row.rank) ? `#${row.rank}` : '–'),
            api.el('span', 's-name', row.name),
            api.el('span', 's-elo', api.isNum(row.elo) ? `${row.elo}` : ''),
          );
          button.addEventListener('click', () => {
            hide();
            openPlayer(row.slug, row);
          });
          li.append(button);
          return li;
        }));
      }
      list.hidden = false;
    };
    input.addEventListener('focus', () => {
      loadPlayers();
      if (input.value.trim()) show();
    });
    input.addEventListener('input', show);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
      if (event.key === 'ArrowDown' && !list.hidden) {
        event.preventDefault();
        $('button', list)?.focus();
      }
    });
    list.addEventListener('keydown', (event) => {
      const buttons = $$('button', list);
      const index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' && index >= 0) {
        event.preventDefault();
        buttons[Math.min(buttons.length - 1, index + 1)].focus();
      } else if (event.key === 'ArrowUp' && index >= 0) {
        event.preventDefault();
        if (index === 0) input.focus();
        else buttons[index - 1].focus();
      } else if (event.key === 'Escape') {
        hide();
        input.focus();
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (matches[0]) {
        hide();
        openPlayer(matches[0].slug, matches[0]);
      }
    });
    document.addEventListener('click', (event) => {
      if (!form.contains(event.target)) hide();
    });
  }

  // --- A játékos adatlapja -----------------------------------------------------------------------------------

  const drawer = { dialog: null, body: null, opener: null, slug: null, timer: 0 };

  function sparkline(history) {
    const points = (Array.isArray(history) ? history : []).filter((point) => Array.isArray(point) && api.isNum(point[0]) && api.isNum(point[1]));
    if (points.length < 2) return null;
    const ns = 'http://www.w3.org/2000/svg';
    const elos = points.map((point) => point[1]);
    const min = Math.min(...elos);
    const max = Math.max(...elos);
    const span = Math.max(1, max - min);
    const coords = points.map((point, index) => [
      ((index / (points.length - 1)) * 100).toFixed(2),
      (28 - ((point[1] - min) / span) * 26).toFixed(2),
    ]);
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'spark');
    svg.setAttribute('viewBox', '0 0 100 30');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `ELO-görbe: ${elos[0]}-ról ${elos[elos.length - 1]}-ra, legalacsonyabb ${min}, legmagasabb ${max}`);
    const area = document.createElementNS(ns, 'path');
    area.setAttribute('class', 'spark__area');
    area.setAttribute('d', `M0 30 L${coords.map((c) => c.join(' ')).join(' L')} L100 30 Z`);
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('class', 'spark__line');
    line.setAttribute('points', coords.map((c) => c.join(',')).join(' '));
    svg.append(area, line);
    return svg;
  }

  function duelLine(duel) {
    const won = duel.won === true;
    const li = api.el('li', `dr__duel ${won ? 'dr__duel--won' : 'dr__duel--lost'}`);
    const mark = api.el('span', 'dr__wl', won ? 'GY' : 'V');
    mark.title = won ? 'Győzelem' : 'Vereség';
    const opp = api.el('span', 'dr__opp', text(duel.opponent?.name) || '?');
    const weapon = api.weaponName(duel.weapon);
    if (weapon || duel.hs) opp.append(api.el('em', null, [weapon, duel.hs ? 'HS' : null].filter(Boolean).join(' · ')));
    // A bot a változás nagyságát küldi (arenaRatings.getRecentDuels); az előjel a kimenetelből jön.
    const change = duel.rated === false || !api.isNum(duel.change) ? '–' : signed(won ? duel.change : -duel.change);
    li.append(mark, opp, api.el('span', 'dr__chg', change), api.el('span', 'dr__ago', api.isNum(duel.at) ? api.ago(duel.at, state.now) : ''));
    return li;
  }

  function renderDrawer(slug, result, hint) {
    const body = drawer.body;
    if (!result) {
      const head = api.el('div', 'dr__head');
      const who = api.el('div');
      who.append(api.el('h2', 'dr__name', text(hint?.name) || 'Játékos'));
      head.append(api.avatarNode({ name: hint?.name ?? '?', avatarUrl: hint?.avatarUrl }), who);
      body.replaceChildren(head, api.el('p', 'dr__msg', 'Betöltés…'));
      return;
    }
    if (!result.ok) {
      body.replaceChildren(api.el('p', 'dr__msg', result.missing
        ? 'Ennek a játékosnak még nincs nyilvános profilja.'
        : 'Az adatlap most nem érhető el. Próbáld újra kicsit később.'));
      return;
    }
    const p = result.profile;
    const head = api.el('div', 'dr__head');
    const who = api.el('div');
    const name = api.el('h2', 'dr__name');
    name.id = 'drawer-name';
    name.append(api.el('span', null, text(p.name) || 'Játékos'));
    if (p.vip === true) name.append(api.vipBadge());
    const rankLine = api.el('p', 'dr__rank');
    const live = state.top.find((row) => row.slug === slug);
    const rank = live?.rank ?? result.rank;
    if (api.isNum(rank)) {
      const total = api.isNum(result.total) ? ` / ${result.total}` : '';
      rankLine.append(api.el('b', null, `#${rank}`), `${total}`);
    }
    rankLine.append(api.tierNode(p.elo, { short: false, tier: Number.isInteger(p.tier) ? p.tier : undefined }));
    if (text(p.season)) rankLine.append(api.el('span', null, text(p.season)));
    who.append(name, rankLine);
    const steam = api.steamLink(p.steam);
    if (steam) who.append(steam);
    head.append(api.avatarNode({ name: p.name, avatarUrl: p.avatarUrl }), who);

    const hero = api.el('div', 'dr__hero');
    const left = api.el('div');
    const elo = api.el('p', 'dr__elo', String(p.elo ?? '–'));
    elo.append(api.el('small', null, 'ELO'));
    left.append(elo);
    const bestParts = [];
    if (api.isNum(p.bestElo)) bestParts.push(`Csúcs: ${p.bestElo}`);
    if (live && api.isNum(live.delta24)) bestParts.push(`24 óra: ${live.delta24 ? signed(live.delta24) : '±0'}`);
    if (bestParts.length) left.append(api.el('p', 'dr__best', bestParts.join(' · ')));
    const rate = winRate(p.wins, p.losses);
    const ring = api.el('div', 'ring');
    ring.style.setProperty('--p', rate === null ? '0' : rate.toFixed(3));
    const inner = api.el('span', 'ring__in');
    inner.append(api.el('b', null, percent(rate)), api.el('span', null, 'győzelem'));
    ring.append(inner);
    hero.append(left, ring);

    const grid = api.el('dl', 'dr__grid');
    grid.append(
      statCell('Párbaj', num(p.duels)),
      statCell('Győzelem', num(p.wins)),
      statCell('Vereség', num(p.losses)),
      statCell('Fejlövés', api.isNum(p.hs) ? `${p.hs}%` : '–'),
      statCell('Kedvenc', api.weaponName(p.weapon) ?? '–'),
      statCell('Játékidő', hoursText(p.playtime)),
    );

    const parts = [head, hero, grid];
    const spark = sparkline(p.history);
    if (spark) parts.push(api.el('h3', 'dr__h', 'ELO az elmúlt napokban'), spark);
    const recent = (Array.isArray(p.recent) ? p.recent : []).filter((duel) => duel && typeof duel === 'object').slice(0, RECENT_LIMIT);
    if (recent.length) {
      const list = api.el('ol', 'dr__duels');
      list.append(...recent.map(duelLine));
      parts.push(api.el('h3', 'dr__h', 'Legutóbbi párbajok'), list);
    }
    const actions = api.el('div', 'dr__actions');
    const full = api.el('a', 'btn btn--primary btn--sm', 'Teljes profil');
    full.href = `/jatekos/${slug}`;
    actions.append(full);
    if (api.isNum(p.lastDuelAt)) actions.append(api.el('span', 'dr__best', `Utolsó párbaj: ${api.ago(p.lastDuelAt, state.now)}`));
    parts.push(actions);
    body.replaceChildren(...parts);
  }

  async function openPlayer(slug, hint = null) {
    if (!drawer.dialog || !SLUG_RE.test(slug)) {
      location.assign(`/jatekos/${slug}`);
      return;
    }
    const dialog = drawer.dialog;
    drawer.slug = slug;
    clearTimeout(drawer.timer);
    if (!dialog.open) {
      drawer.opener = document.activeElement;
      dialog.showModal();
      if (reduced) dialog.classList.add('is-open');
      else requestAnimationFrame(() => requestAnimationFrame(() => dialog.classList.add('is-open')));
    }
    const row = hint ?? state.top.find((entry) => entry.slug === slug) ?? null;
    renderDrawer(slug, null, row);
    const result = await fetchProfile(slug);
    if (drawer.slug === slug && dialog.open) renderDrawer(slug, result, row);
  }

  function closeDrawer() {
    const dialog = drawer.dialog;
    if (!dialog?.open) return;
    dialog.classList.remove('is-open');
    const finish = () => {
      dialog.close();
      drawer.slug = null;
      if (drawer.opener && document.contains(drawer.opener)) drawer.opener.focus?.();
    };
    if (reduced) finish();
    else drawer.timer = setTimeout(finish, 220);
  }

  function setupDrawer() {
    const dialog = $('[data-hub-drawer]');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    drawer.dialog = dialog;
    drawer.body = $('[data-hub-drawer-body]', dialog);
    $('[data-hub-close]', dialog)?.addEventListener('click', closeDrawer);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeDrawer();
    });
    // A háttérre (a dialógus saját területére a panelen kívül) kattintva bezárul.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDrawer();
    });
  }

  // Egy névre (data-player) vagy egy toplista-sorra kattintva az adatlap nyílik; a módosítóbillentyűs vagy középső
  // kattintás a teljes profilt nyitja (a link maga).
  function setupPlayerClicks() {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a[data-player]');
      if (link && hub.contains(link)) {
        event.preventDefault();
        openPlayer(link.dataset.player);
        return;
      }
      const row = event.target.closest?.('.lbx__row.is-link');
      if (row && !event.target.closest('a, button')) openPlayer(row.dataset.slug);
    });
  }

  function setupMore() {
    const button = $('[data-hub-more]');
    if (!button) return;
    button.addEventListener('click', () => {
      state.showAll = !state.showAll;
      renderRows();
      if (!state.showAll) $('#toplista')?.scrollIntoView({ block: 'start' });
    });
  }

  function setupLogin() {
    $('[data-hub-login]')?.addEventListener('click', () => api.account.startLogin());
  }

  // --- Indítás ------------------------------------------------------------------------------------------------

  function start() {
    api = window.cs2hun;
    if (!api || start.done) return;
    start.done = true;
    for (const step of [setupDrawer, setupPlayerClicks, setupMore, setupRankDots, setupSearch, setupLogin]) {
      try {
        step();
      } catch (error) {
        console.error(`arena-hub.js: ${step.name}`, error);
      }
    }
    document.addEventListener('cs2hun:stats', (event) => render(event.detail));
    api.account.onChange(() => {
      state.rowsKey = '';
      renderRows();
      renderYou();
    });
    if (api.stats) render(api.stats);
    else renderYou();
  }

  if (window.cs2hun) start();
  else document.addEventListener('cs2hun:ready', start, { once: true });
})();
