// Rangkártya-szerkesztő (/kartya). A személyes link (…/kartya#<azonosító>) a Discordos „Rangkártya szerkesztése”
// gombból jön; az azonosító a böngészőfülben marad (sessionStorage), a címsorból pedig azonnal eltűnik.
//
// Az élő előnézetet a bot SAJÁT rajzolója készíti (card-renderer.js), ezért pontosan az lesz Discordon, amit itt
// látsz. A mentés csak kérés: a bot ellenőrzi az árat és az egyenleget, ő vonja le a kreditet, és visszaküldi az új
// állapotot. A kártya témáiban véletlen elemek (csillagok, zaj) vannak; itt rögzített magértékkel rajzolunk, hogy
// a kép ne „ugráljon” minden kattintásnál.
(() => {
  'use strict';

  const root = document.querySelector('[data-editor]');
  if (!root) return;

  const STORE_KEY = 'cs2hun-card-session';
  const SID_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;
  const POLL_MS = 1000;
  const SAVE_TIMEOUT_MS = 45_000;
  const DRAW_SEED = 20261013;
  const ACCENT_PRESETS = [
    ['Borostyán', '#ffb41f'],
    ['Narancs', '#ff7a2e'],
    ['Piros', '#ff5a5f'],
    ['Pink', '#ff6fb5'],
    ['Lila', '#b18cff'],
    ['Kék', '#4cb8ff'],
    ['Türkiz', '#2fd5b5'],
    ['Zöld', '#5be37d'],
    ['Citrom', '#e8f25c'],
    ['Fehér', '#f2f5fa'],
  ];

  const $ = (selector, scope = root) => scope.querySelector(selector);
  const $$ = (selector, scope = root) => Array.from(scope.querySelectorAll(selector));
  const R = window.CS2RankCard;

  // Szóközös ezres tagolás, törhetetlen szóközzel (mint a bot kártyáin).
  const fmt = (value) => String(Math.max(0, Math.round(Number(value) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const credits = (value) => `${fmt(value)} kredit`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function withSeed(seed, fn) {
    const original = Math.random;
    let state = seed >>> 0;
    Math.random = () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    try {
      return fn();
    } finally {
      Math.random = original;
    }
  }

  // --- Nézetek -------------------------------------------------------------------------------------------

  function show(view) {
    $$('[data-view]').forEach((node) => {
      node.hidden = node.dataset.view !== view;
    });
  }

  function storeSid(value) {
    try {
      if (value) sessionStorage.setItem(STORE_KEY, value);
      else sessionStorage.removeItem(STORE_KEY);
    } catch {
      // Tiltott tárhely: a link ilyenkor csak ebben a betöltésben él.
    }
  }

  function readSid() {
    // Az azonosító csak [A-Za-z0-9_-] lehet, ezért dekódolni sem kell (egy hibás %-os horgony így nem dob hibát).
    const fromHash = location.hash.slice(1);
    if (SID_PATTERN.test(fromHash)) {
      storeSid(fromHash);
      history.replaceState(null, '', location.pathname + location.search);
      return fromHash;
    }
    try {
      const stored = sessionStorage.getItem(STORE_KEY);
      return stored && SID_PATTERN.test(stored) ? stored : null;
    } catch {
      return null;
    }
  }

  const sid = readSid();
  if (!R) {
    show('error');
    return;
  }
  if (!sid) {
    show('missing');
    return;
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      cache: 'no-store',
      headers: { 'x-card-session': sid, 'content-type': 'application/json', ...(options.headers ?? {}) },
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  }

  // Ha mentés közben jár le a link, a bot a mentést még feldolgozhatja: ezt a lejárt nézet ki is mondja.
  function expire({ duringSave = false } = {}) {
    storeSid(null);
    clearInterval(timerHandle);
    if (duringSave) {
      const note = $('[data-view="expired"] p');
      if (note) {
        note.textContent = 'A link lejárt, miközben a mentésed feldolgozás alatt volt. Pár perc múlva nézd meg a /profil kártyádat: '
          + 'ha a mentés lefutott, már az új kártyád látszik. Új szerkesztéshez nyomd meg újra a Rangkártya szerkesztése gombot.';
      }
    }
    show('expired');
  }

  // Ha a tag ugyanabba a fülbe illeszt be egy friss linket, csak a horgony változik: újratöltve az új link érvényes.
  window.addEventListener('hashchange', () => {
    if (SID_PATTERN.test(location.hash.slice(1))) location.reload();
  });

  // --- Állapot -------------------------------------------------------------------------------------------

  let data = null;
  let selection = null;
  let busy = false;
  let clockOffset = 0;
  let timerHandle = 0;
  let avatarImage = null;
  const thumbQueue = [];
  const avatarThumbs = [];

  const catalogMap = (list) => new Map((list ?? []).map((item) => [item.id, item]));
  let themes = new Map();
  let frames = new Map();
  let glows = new Map();

  const owned = (kind, id) => {
    if (id === null) return true;
    const list = { theme: data.state.owned.themes, frame: data.state.owned.frames, glow: data.state.owned.glows }[kind];
    return list.includes(id);
  };

  function cart() {
    const items = [];
    const add = (label, price) => items.push({ label, price });
    const theme = selection.theme ? themes.get(selection.theme) : null;
    if (theme && !owned('theme', theme.id)) add(`${theme.name} téma`, theme.price);
    const frame = selection.frame ? frames.get(selection.frame) : null;
    if (frame && !owned('frame', frame.id)) add(frame.name, frame.price);
    const glow = selection.glow ? glows.get(selection.glow) : null;
    if (glow && !owned('glow', glow.id)) add(glow.name, glow.price);
    if (selection.accent && !data.state.owned.accent) add('Saját kiemelőszín (egyszeri)', data.catalog.accent.price);
    return items;
  }

  const changed = () => ['theme', 'frame', 'glow', 'accent'].some((key) => (selection[key] ?? null) !== (data.state.equipped[key] ?? null));

  // --- Rajzolás ------------------------------------------------------------------------------------------

  const preview = $('[data-preview]');
  let drawQueued = false;

  function cardOptions(overrides = {}) {
    return {
      ...data.profile.card,
      avatarImage,
      equippedThemeId: selection.theme,
      equippedAvatarFrameId: selection.frame,
      equippedAvatarGlowId: selection.glow,
      accentColor: selection.accent,
      ...overrides,
    };
  }

  function drawPreview() {
    drawQueued = false;
    const ctx = preview.getContext('2d');
    ctx.clearRect(0, 0, preview.width, preview.height);
    try {
      withSeed(DRAW_SEED, () => R.drawRankCard(ctx, cardOptions()));
    } catch (error) {
      $('[data-preview-note]').textContent = 'Az előnézet most nem rajzolható ki, de a mentés ettől még működik.';
    }
  }

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(drawPreview);
  }

  function drawThemeThumb(canvas, themeId) {
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / R.width;
    ctx.save();
    ctx.scale(scale, canvas.height / R.height);
    withSeed(DRAW_SEED, () => {
      if (themeId) R.drawThemeBackground(ctx, R.getThemeById(themeId), R.width, R.height);
      else R.drawDefaultBackground(ctx, R.width, R.height);
    });
    // A kártyán a háttér erősebben sötétített (0,42); a csempén enyhébben, hogy a témák jobban megkülönböztethetők legyenek.
    ctx.fillStyle = 'rgba(6, 10, 22, 0.22)';
    ctx.fillRect(0, 0, R.width, R.height);
    ctx.restore();
  }

  function drawAvatarThumb(canvas, decorations) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const radius = size * 0.3;
    const center = size / 2;
    ctx.clearRect(0, 0, size, size);
    withSeed(DRAW_SEED, () => {
      if (decorations.glowId) R.drawAvatarDecorations(ctx, center, center, radius, decorations, 'behind');
      R.drawAvatar(ctx, center - radius, center - radius, radius * 2, avatarImage, data.profile.card.username, data.profile.card.userId);
      if (decorations.frameId) R.drawAvatarDecorations(ctx, center, center, radius, decorations, 'front');
    });
  }

  // A csempék képei egyenként, a böngésző szabad idejében rajzolódnak (a lap közben is reagál).
  function pumpThumbs() {
    const job = thumbQueue.shift();
    if (!job) return;
    try {
      job();
    } catch {
      // Egy hibás csempekép nem állítja meg a többit.
    }
    const next = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 16));
    next(pumpThumbs);
  }

  function queueThumb(job) {
    thumbQueue.push(job);
    if (thumbQueue.length === 1) pumpThumbs();
  }

  // --- Csempék -------------------------------------------------------------------------------------------

  function priceLabel(kind, item) {
    const isOwned = item.id === null || owned(kind, item.id);
    const worn = (data.state.equipped[kind] ?? null) === item.id;
    if (isOwned && worn) return { text: 'Rajtad van', className: 'is-worn' };
    if (isOwned) return { text: item.id === null ? 'Ingyenes' : 'Megvan', className: 'is-owned' };
    return { text: credits(item.price), className: '' };
  }

  function buildTile(kind, item, thumb) {
    const button = el('button', 'editor__tile');
    button.type = 'button';
    button.dataset.kind = kind;
    button.dataset.id = item.id ?? '';
    button.title = item.name;
    button.append(thumb, el('span', 'editor__tile-name', item.name), el('span', 'editor__tile-price'));
    button.addEventListener('click', () => {
      selection[kind] = item.id;
      clearStatus();
      update();
    });
    return button;
  }

  function buildTiles() {
    const themeBox = $('[data-themes]');
    const frameBox = $('[data-frames]');
    const glowBox = $('[data-glows]');
    themeBox.replaceChildren();
    frameBox.replaceChildren();
    glowBox.replaceChildren();
    thumbQueue.length = 0;
    avatarThumbs.length = 0;

    const themeItems = [{ id: null, name: 'Alapértelmezett', price: 0 }, ...data.catalog.themes];
    const worn = data.state.equipped.theme;
    if (worn && !themes.has(worn)) themeItems.splice(1, 0, { id: worn, name: 'Jelenlegi témád', price: 0 });
    for (const item of themeItems) {
      const canvas = el('canvas', 'editor__thumb');
      canvas.width = 330;
      canvas.height = 129;
      canvas.setAttribute('aria-hidden', 'true');
      themeBox.append(buildTile('theme', item, canvas));
      queueThumb(() => drawThemeThumb(canvas, item.id));
    }
    for (const [kind, box, list] of [['frame', frameBox, data.catalog.frames], ['glow', glowBox, data.catalog.glows]]) {
      for (const item of [{ id: null, name: 'Nincs', price: 0 }, ...list]) {
        const canvas = el('canvas', 'editor__thumb');
        canvas.width = 128;
        canvas.height = 128;
        canvas.setAttribute('aria-hidden', 'true');
        box.append(buildTile(kind, item, canvas));
        const decorations = kind === 'frame' ? { frameId: item.id } : { glowId: item.id };
        avatarThumbs.push({ canvas, decorations });
        queueThumb(() => drawAvatarThumb(canvas, decorations));
      }
    }
  }

  function refreshTiles() {
    $$('.editor__tile').forEach((tile) => {
      const kind = tile.dataset.kind;
      const id = tile.dataset.id || null;
      const catalog = { theme: themes, frame: frames, glow: glows }[kind];
      const item = id === null ? { id: null, price: 0 } : (catalog.get(id) ?? { id, price: 0 });
      const label = priceLabel(kind, item);
      const price = tile.querySelector('.editor__tile-price');
      price.textContent = label.text;
      price.className = `editor__tile-price ${label.className}`.trim();
      tile.setAttribute('aria-pressed', String((selection[kind] ?? null) === id));
    });
  }

  // --- Kiemelőszín ---------------------------------------------------------------------------------------

  const tierColor = () => data.profile.card.levelTier?.color || '#9cc8ff';

  function buildAccents() {
    const box = $('[data-accents]');
    box.replaceChildren();
    const options = [['A rangod színe', null], ...ACCENT_PRESETS];
    for (const [name, value] of options) {
      const button = el('button', 'editor__swatch');
      button.type = 'button';
      button.dataset.accent = value ?? '';
      const dot = el('span', 'editor__dot');
      dot.style.background = value ?? tierColor();
      dot.style.color = value ?? tierColor();
      button.append(dot, el('span', '', name));
      button.addEventListener('click', () => setAccent(value));
      box.append(button);
    }
    const picker = $('[data-accent-picker]');
    const hex = $('[data-accent-hex]');
    picker.addEventListener('input', () => setAccent(picker.value, { fromPicker: true }));
    hex.addEventListener('change', () => setAccent(hex.value));
    hex.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        setAccent(hex.value);
      }
    });
  }

  function setAccent(value, { fromPicker = false } = {}) {
    const warn = $('[data-accent-warn]');
    if (value === null) {
      warn.hidden = true;
      selection.accent = null;
    } else {
      const normalized = R.normalizeAccentColor(value);
      if (!normalized || !R.isReadableAccentColor(normalized)) {
        warn.textContent = normalized
          ? 'Ez a szín túl sötét, nem látszana a kártyán. Válassz világosabbat.'
          : 'Ez nem érvényes szín. Így add meg: #ffb41f.';
        warn.hidden = false;
        return;
      }
      warn.hidden = true;
      selection.accent = normalized;
    }
    clearStatus();
    update({ keepPicker: fromPicker });
  }

  function refreshAccents({ keepPicker = false } = {}) {
    const current = selection.accent;
    $$('.editor__swatch').forEach((button) => {
      const value = button.dataset.accent || null;
      button.setAttribute('aria-pressed', String(value === current));
    });
    const shown = current ?? tierColor();
    if (!keepPicker) $('[data-accent-picker]').value = R.normalizeAccentColor(shown) ?? '#ffb41f';
    const hex = $('[data-accent-hex]');
    if (document.activeElement !== hex) hex.value = current ?? '';
    hex.placeholder = R.normalizeAccentColor(tierColor()) ?? '#9cc8ff';
    $('[data-accent-note]').textContent = data.state.owned.accent
      ? 'A saját kiemelőszín fel van oldva: bármikor ingyen cserélheted, vagy visszaállhatsz a rangod színére.'
      : `Saját kiemelőszín a szintedhez, a sávhoz és az avatarod gyűrűjéhez. Egyszeri ${credits(data.catalog.accent.price)}, utána bármikor ingyen cserélheted. A rangod színe ingyenes.`;
  }

  // --- Kosár, mentés -------------------------------------------------------------------------------------

  const statusEl = $('[data-status]');
  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = `editor__status ${kind ? `is-${kind}` : ''}`.trim();
  }
  function clearStatus() {
    if (!busy) setStatus('', null);
  }

  function refreshCart() {
    const items = cart();
    const total = items.reduce((sum, item) => sum + item.price, 0);
    const after = data.state.balance - total;
    const list = $('[data-cart]');
    list.replaceChildren(...items.map((item) => {
      const li = el('li');
      li.append(el('span', '', item.label), el('b', '', credits(item.price)));
      return li;
    }));
    $('[data-cart-empty]').hidden = items.length > 0;
    $('[data-total]').textContent = credits(total);
    const afterEl = $('[data-after]');
    afterEl.textContent = after < 0 ? `még ${credits(-after)} kell` : credits(after);
    afterEl.classList.toggle('is-short', after < 0);
    $('[data-balance]').textContent = fmt(data.state.balance);

    const save = $('[data-save]');
    const dirty = changed();
    save.disabled = busy || !dirty || after < 0;
    save.textContent = busy
      ? 'Mentés…'
      : !dirty
        ? 'Nincs változás'
        : after < 0
          ? 'Nincs elég kredited'
          : total > 0 ? `Megveszem és mentem · ${credits(total)}` : 'Mentés';
    $('[data-reset]').disabled = busy || !dirty;
  }

  function update(options = {}) {
    refreshTiles();
    refreshAccents(options);
    refreshCart();
    queueDraw();
  }

  async function save() {
    if (busy || !changed()) return;
    busy = true;
    setStatus('Mentés… a bot most dolgozik rajta.', 'busy');
    refreshCart();
    try {
      const { status, body } = await api('/api/card/order', { method: 'POST', body: JSON.stringify({ selection }) });
      if (status === 404) {
        expire();
        return;
      }
      if (!body?.ok) {
        const messages = {
          pending: 'Egy előző mentésed még folyamatban van. Várj pár másodpercet.',
          too_many: 'Ebben a munkamenetben már nagyon sokszor mentettél. Kérj új linket a Discordon a Rangkártya szerkesztése gombbal.',
        };
        setStatus(messages[body?.error] ?? 'A mentés most nem sikerült. Próbáld újra.', 'error');
        return;
      }
      const result = await waitForResult(body.orderId);
      if (!result) {
        setStatus('A bot most nem válaszol. Lehet, hogy a mentés később még lefut: nézd meg a /profil kártyádat pár perc múlva.', 'error');
        return;
      }
      if (result.state) data.state = result.state;
      if (result.order.status === 'done') {
        selection = { ...blankSelection(), ...data.state.equipped };
        setStatus(result.order.message || 'Kész: a kártyád frissült.', 'ok');
      } else {
        setStatus(result.order.message || 'A mentés nem sikerült.', 'error');
      }
    } catch {
      setStatus('A mentés most nem sikerült (hálózati hiba). Próbáld újra.', 'error');
    } finally {
      busy = false;
      update();
    }
  }

  async function waitForResult(orderId) {
    const deadline = Date.now() + SAVE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      // eslint-disable-next-line no-await-in-loop
      const { status, body } = await api('/api/card/session').catch(() => ({ status: 0, body: null }));
      if (status === 404) {
        expire({ duringSave: true });
        return null;
      }
      if (body?.ok && body.order?.orderId === orderId && body.order.status !== 'pending') {
        return { order: body.order, state: body.state };
      }
    }
    return null;
  }

  // --- Lejárat -------------------------------------------------------------------------------------------

  function tickTimer() {
    const left = data.expiresAt - (Date.now() + clockOffset);
    if (left <= 0) {
      if (!busy) expire();
      return;
    }
    const minutes = Math.floor(left / 60_000);
    const text = minutes >= 1 ? `Még ${minutes} percig érvényes` : `Még ${Math.ceil(left / 1000)} mp-ig érvényes`;
    $('[data-timer-text]').textContent = text;
    $('[data-timer]').classList.toggle('is-low', left < 2 * 60_000);
  }

  // --- Indulás -------------------------------------------------------------------------------------------

  const blankSelection = () => ({ theme: null, frame: null, glow: null, accent: null });

  function setupTabs() {
    const tabs = $$('[data-tab]');
    const select = (tab, focus = false) => {
      tabs.forEach((other) => {
        const on = other === tab;
        other.setAttribute('aria-selected', String(on));
        other.tabIndex = on ? 0 : -1;
        $(`[data-pane="${other.dataset.tab}"]`).hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', (event) => {
        const delta = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!delta) return;
        event.preventDefault();
        select(tabs[(index + delta + tabs.length) % tabs.length], true);
      });
    });
  }

  function loadAvatar(url) {
    if (!url || !/^https:\/\/cdn\.discordapp\.com\//.test(url)) return;
    const image = new Image();
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      avatarImage = image;
      for (const { canvas, decorations } of avatarThumbs) queueThumb(() => drawAvatarThumb(canvas, decorations));
      queueDraw();
    };
    image.src = url;
    const small = $('[data-user-avatar]');
    small.referrerPolicy = 'no-referrer';
    small.src = url;
  }

  async function loadFonts() {
    if (!document.fonts?.load) return;
    const fonts = [
      '400 24px "DejaVu Sans"',
      '700 24px "DejaVu Sans"',
      '700 46px "Noto Sans"',
      '900 30px "Saira Condensed Black"',
    ];
    await Promise.race([
      Promise.all(fonts.map((font) => document.fonts.load(font))),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).catch(() => {});
  }

  async function start() {
    let response;
    try {
      [response] = await Promise.all([api('/api/card/session'), loadFonts()]);
    } catch {
      show('error');
      return;
    }
    if (response.status === 404 && response.body?.error === 'expired') {
      expire();
      return;
    }
    if (!response.body?.ok) {
      show('error');
      return;
    }
    data = response.body;
    clockOffset = (data.now ?? Date.now()) - Date.now();
    themes = catalogMap(data.catalog.themes);
    frames = catalogMap(data.catalog.frames);
    glows = catalogMap(data.catalog.glows);
    selection = { ...blankSelection(), ...data.state.equipped };

    $('[data-user-name]').textContent = data.profile.card.username ?? '';
    setupTabs();
    buildTiles();
    buildAccents();
    $('[data-save]').addEventListener('click', () => void save());
    $('[data-reset]').addEventListener('click', () => {
      selection = { ...blankSelection(), ...data.state.equipped };
      $('[data-accent-warn]').hidden = true;
      clearStatus();
      update();
    });
    show('ready');
    update();
    tickTimer();
    timerHandle = setInterval(tickTimer, 1000);
    loadAvatar(data.profile.avatarUrl);

    // Ha egy korábbi mentés még a bot sorában van (pl. újratöltött oldal), megvárjuk az eredményét.
    if (data.order?.status === 'pending') {
      busy = true;
      setStatus('Egy korábbi mentésed még folyamatban van…', 'busy');
      refreshCart();
      const result = await waitForResult(data.order.orderId);
      busy = false;
      if (result?.state) {
        data.state = result.state;
        selection = { ...blankSelection(), ...data.state.equipped };
        setStatus(result.order.message || '', result.order.status === 'done' ? 'ok' : 'error');
      } else {
        clearStatus();
      }
      update();
    }
  }

  void start();
})();
