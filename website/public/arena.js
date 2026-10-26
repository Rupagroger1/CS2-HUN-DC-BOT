// Az 1v1 aréna oldal (/1v1) élő állapota: a bot pillanatképéből (/api/stats → arena) mutatja, hogy online-e a szerver,
// melyik pályán megy, hányan játszanak, és mi a címe. A „Csatlakozás” gomb a Steamet nyitja (steam://connect/…).
// A Discord „Csatlakozás” gombja a /1v1#csatlakozas címre visz: ilyenkor, ha a szerver online, az oldal magától is
// megnyitja a Steamet. Minden szöveg textContent-ként kerül be.
(() => {
  'use strict';

  // A bot 5 percenként küld friss adatot, ezért 2 percenként elég újra kérni.
  const REFRESH_MS = 120_000;
  const STALE_AFTER_MS = 15 * 60_000;
  // Csak ilyen alakú cím kerülhet a steam:// linkbe: host:port, IPv6 szögletes zárójelben.
  const ADDRESS_RE = /^(?:\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):\d{1,5}$/i;

  const box = document.querySelector('[data-arena]');
  if (!box) return;
  const part = (name) => box.querySelector(`[data-arena-${name}]`);
  const badge = part('badge');
  const map = part('map');
  const players = part('players');
  const address = part('address');
  const note = part('note');
  const connect = part('connect');
  const connectLabel = part('connect-label');
  const connectIcon = part('connect-icon');
  const copy = part('copy');
  const updated = part('updated');
  const topWrap = document.querySelector('[data-arena-top-wrap]');
  const topBody = document.querySelector('[data-arena-top]');
  const topNote = document.querySelector('[data-arena-top-note]');
  const wantsConnect = location.hash === '#csatlakozas';
  let launched = false;
  let currentAddress = null;
  let lastKey = null;

  const LABELS = { soon: 'Hamarosan', online: 'Online', offline: 'Offline', unknown: 'Ismeretlen' };
  const NOTES = {
    soon: 'A szerver hamarosan indul. A Discordon szólunk, amint lehet csatlakozni.',
    online: 'Kattints a Csatlakozás gombra: a Steam megnyitja a játékot, és egyből a szerverre visz.',
    offline: 'A szerver most nem válaszol (újraindul vagy karbantartás van). Nézz vissza kicsit később.',
    unknown: 'Most nem tudjuk lekérdezni a szerver állapotát. A csatlakozás ettől még működhet.',
  };

  function ago(timestamp, now) {
    const minutes = Math.max(0, Math.round((now - timestamp) / 60_000));
    if (minutes < 1) return 'az imént';
    if (minutes < 60) return `${minutes} perce`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} órája`;
    return `${Math.round(hours / 24)} napja`;
  }

  function setState(state) {
    box.dataset.state = state;
    badge.textContent = LABELS[state];
    note.textContent = NOTES[state];
  }

  // A toplista: a nevek textContent-ként kerülnek be.
  function renderTop(top) {
    if (!topWrap || !topBody || !topNote) return;
    const rows = Array.isArray(top) ? top.slice(0, 10) : [];
    topBody.replaceChildren();
    if (!rows.length) {
      topWrap.hidden = true;
      topNote.hidden = false;
      return;
    }
    for (const row of rows) {
      const tr = document.createElement('tr');
      const wins = Number(row.wins) || 0;
      const losses = Number(row.losses) || 0;
      for (const text of [`${Number(row.rank) || ''}.`, String(row.name ?? ''), String(Number(row.elo) || 0), `${wins}–${losses}`]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      topBody.append(tr);
    }
    topWrap.hidden = false;
    topNote.hidden = true;
  }

  function renderSoon() {
    setState('soon');
    map.textContent = '–';
    players.textContent = '–';
    address.textContent = '–';
    currentAddress = null;
    connect.href = '/discord';
    connect.setAttribute('rel', 'noopener');
    connectLabel.textContent = 'Csatlakozom a Discordhoz';
    connectIcon.removeAttribute('hidden');
    copy.hidden = true;
    updated.textContent = '';
    renderTop(null);
    if (topNote) topNote.textContent = 'A toplista a szerver indulása után jelenik meg. A listára az kerül, akinek legalább 10 párbaja van.';
  }

  function render(arena, now, stale) {
    if (!arena || typeof arena.address !== 'string' || !ADDRESS_RE.test(arena.address)) {
      renderSoon();
      return;
    }
    const state = stale ? 'unknown' : ({ online: 'online', offline: 'offline' }[arena.state] ?? 'unknown');
    setState(state);
    const online = state === 'online';
    map.textContent = online && arena.map ? arena.map : '–';
    players.textContent = online && Number.isFinite(arena.players) && Number.isFinite(arena.maxPlayers)
      ? `${arena.players} / ${arena.maxPlayers}`
      : '–';
    currentAddress = arena.address;
    address.textContent = `connect ${arena.address}`;
    connect.href = `steam://connect/${arena.address}`;
    connect.removeAttribute('rel');
    connectLabel.textContent = 'Csatlakozás a szerverhez';
    connectIcon.setAttribute('hidden', '');
    copy.hidden = false;
    if (state === 'offline' && typeof arena.lastOnlineAt === 'number') {
      updated.textContent = `Utoljára elérhető: ${ago(arena.lastOnlineAt, now)}.`;
    } else if (typeof arena.checkedAt === 'number') {
      updated.textContent = `Frissítve: ${ago(arena.checkedAt, now)}.`;
    } else {
      updated.textContent = '';
    }
    renderTop(arena.top);
    if (topNote && !(Array.isArray(arena.top) && arena.top.length)) {
      topNote.textContent = 'Még senki sincs a toplistán: a listára az kerül, akinek legalább 10 párbaja van.';
    }
    // A Discord gombjáról érkezve egyszer magától is megnyitjuk a Steamet (csak ha a szerver biztosan elérhető).
    if (wantsConnect && online && !launched) {
      launched = true;
      window.location.href = connect.href;
    }
  }

  async function load() {
    try {
      const response = await fetch('/api/stats', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || data.empty) {
        renderSoon();
        return;
      }
      const now = Date.parse(response.headers.get('date') ?? '') || Date.now();
      const generatedAt = typeof data.generatedAt === 'number' ? data.generatedAt : Date.parse(data.generatedAt);
      const stale = Number.isFinite(generatedAt) && now - generatedAt > STALE_AFTER_MS;
      const key = `${data.generatedAt}|${stale}`;
      if (key === lastKey) return;
      lastKey = key;
      render(data.arena ?? null, now, stale);
    } catch {
      // Hálózati hiba: marad a korábbi állapot, a következő körben újra próbáljuk.
    }
  }

  copy.addEventListener('click', async () => {
    if (!currentAddress) return;
    const text = `connect ${currentAddress}`;
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Másolva!';
    } catch {
      copy.textContent = text;
    }
    setTimeout(() => { copy.textContent = 'Konzolparancs másolása'; }, 2500);
  });

  load();
  setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load();
  });
})();
