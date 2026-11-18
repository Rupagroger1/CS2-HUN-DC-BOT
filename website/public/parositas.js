// Discord–Steam párosítás (/parositas). A személyes link (…/parositas#<kód>) a Discordos /párosítás parancsból jön; a
// kód a böngészőfülben marad (sessionStorage), a címsorból pedig azonnal eltűnik. A „Bejelentkezés Steammel” gomb egy
// egyszer használható belépési kísérletet kér (/api/link/start), és a Steam hivatalos oldalára visz; onnan a
// /api/link/callback hoz vissza ide (#steam=ok vagy #error=…). Utána az oldal addig kérdez, amíg a bot el nem menti az
// összekötést (linked), vagy hibát nem jelez (failed).
(() => {
  'use strict';

  const root = document.querySelector('[data-pair]');
  if (!root) return;

  const STORE_KEY = 'cs2hun-link-code';
  const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
  const POLL_MS = 1500;
  const WAIT_LIMIT_MS = 60_000;
  const ERRORS = {
    cancel: 'Megszakítottad a Steam-belépést. Ha mégis összekötnéd, lépj be újra.',
    login: 'A Steam válasza hibás volt. Próbáld újra.',
    steam: 'A Steam nem igazolta a belépést. Próbáld újra pár másodperc múlva.',
    expired: 'A belépés túl sokáig tartott, vagy a link közben lejárt.',
    config: 'A párosítás most nincs beállítva. Szólj egy adminisztrátornak a Discordon.',
    storage: 'A párosítás most nem menthető. Próbáld újra pár perc múlva.',
  };

  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => Array.from(root.querySelectorAll(selector));

  function store(value) {
    try {
      if (value) sessionStorage.setItem(STORE_KEY, value);
      else sessionStorage.removeItem(STORE_KEY);
    } catch {
      // Tiltott tároló: a link ettől még működik, csak a Steamről visszatérve nem tudjuk, melyik párosítás volt.
    }
  }

  function stored() {
    try {
      return sessionStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  }

  // A címsor # utáni része: a kód (a Discord-linkből), vagy a Steamről visszatérve steam=ok / error=…
  function readHash() {
    const raw = location.hash.slice(1);
    if (raw) history.replaceState(null, '', location.pathname + location.search);
    if (CODE_PATTERN.test(raw)) {
      store(raw);
      return { code: raw };
    }
    const params = new URLSearchParams(raw);
    return { code: stored(), returned: params.has('steam') || params.has('error'), error: params.get('error') };
  }

  function show(view) {
    for (const node of $$('[data-view]')) node.hidden = node.dataset.view !== view;
    root.dataset.state = view;
  }

  function setAvatar(img, url) {
    if (!url) return false;
    img.src = url;
    img.hidden = false;
    return true;
  }

  function renderPeople(data) {
    $('[data-discord-name]').textContent = data.discord?.name || 'Discord-tag';
    if (setAvatar($('[data-discord-avatar]'), data.discord?.avatar)) $('[data-discord-face]').hidden = true;
    if (data.steam) {
      $('[data-steam-name]').textContent = data.steam.name || 'Steam-fiókod';
      if (setAvatar($('[data-steam-avatar]'), data.steam.avatar)) $('[data-steam-face]').hidden = true;
    }
  }

  let code = null;
  let clockOffset = 0;
  let expiresAt = 0;
  let timer = null;
  let waitingSince = 0;

  function tick() {
    const left = Math.max(0, expiresAt - (Date.now() + clockOffset));
    const minutes = Math.floor(left / 60_000);
    const seconds = Math.floor((left % 60_000) / 1000);
    $('[data-timer-text]').textContent = left > 0
      ? `Még ${minutes}:${String(seconds).padStart(2, '0')} percig érvényes`
      : 'A link lejárt';
    if (left <= 0) {
      clearInterval(timer);
      timer = null;
      store(null);
      show('expired');
    }
  }

  function showAlert(text) {
    const node = $('[data-alert]');
    node.hidden = !text;
    $('[data-alert-text]').textContent = text ?? '';
  }

  async function fetchSession() {
    const response = await fetch('/api/link/session', { headers: { 'x-link-code': code }, cache: 'no-store' });
    const data = await response.json().catch(() => null);
    if (response.status === 404) return { expired: true };
    if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
    return data;
  }

  function render(data) {
    renderPeople(data);
    if (Number.isFinite(data.now)) clockOffset = data.now - Date.now();
    if (data.status === 'pending') {
      expiresAt = data.expiresAt;
      show('ready');
      tick();
      timer ??= setInterval(tick, 1000);
      return;
    }
    clearInterval(timer);
    timer = null;
    if (data.status === 'linked') {
      store(null);
      if (data.message) $('[data-done-text]').textContent = data.message;
      show('done');
      return;
    }
    if (data.status === 'failed') {
      store(null);
      if (data.message) $('[data-failed-text]').textContent = data.message;
      show('failed');
      return;
    }
    // verified: a Steam igazolta, a bot még ment.
    show('working');
    waitingSince ||= Date.now();
    if (Date.now() - waitingSince > WAIT_LIMIT_MS) {
      $('[data-working-text]').textContent = 'A Steam igazolta a fiókodat. A bot hamarosan menti: a Discordon a /párosítás üzenete frissül, ha kész.';
      return;
    }
    setTimeout(load, POLL_MS);
  }

  async function load() {
    try {
      const data = await fetchSession();
      if (data.expired) {
        store(null);
        show('expired');
        return;
      }
      render(data);
    } catch {
      show('error');
    }
  }

  async function start(button) {
    button.disabled = true;
    $('[data-start-label]').textContent = 'Átirányítás a Steamre…';
    showAlert(null);
    try {
      const response = await fetch('/api/link/start', { method: 'POST', headers: { 'x-link-code': code } });
      const data = await response.json().catch(() => null);
      if (response.status === 404) {
        store(null);
        show('expired');
        return;
      }
      if (!response.ok || !data?.url) throw new Error(data?.error || `HTTP ${response.status}`);
      location.assign(data.url);
    } catch {
      button.disabled = false;
      $('[data-start-label]').textContent = 'Bejelentkezés Steammel';
      showAlert('A Steam-belépés most nem indítható. Próbáld újra pár másodperc múlva.');
    }
  }

  const hash = readHash();
  code = hash.code;
  if (!code || !CODE_PATTERN.test(code)) {
    if (hash.returned) {
      // Steamről jöttünk vissza, de a böngészőfül nem őrizte meg a kódot (pl. másik fülben nyílt meg).
      $('[data-error-text]').textContent = hash.error
        ? `${ERRORS[hash.error] ?? ERRORS.login} Nyisd meg újra a Discordon kapott linket.`
        : 'A Steam-belépés megtörtént. Nézd meg a Discordon a /párosítás üzenetét: ha kész, ott is látszik.';
      show('error');
    } else {
      show('missing');
    }
    return;
  }
  if (hash.error) showAlert(ERRORS[hash.error] ?? ERRORS.login);
  $('[data-start]').addEventListener('click', (event) => start(event.currentTarget));
  load();
})();
