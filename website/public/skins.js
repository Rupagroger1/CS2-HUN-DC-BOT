// Skinválasztó (/skins). A katalógus (skin-data/catalog.json) a szerveren futó WeaponPaints saját adataiból készül
// (website/scripts/build-skin-catalog.mjs), így itt pontosan az választható, amit a szerver ismer.
//
// Belépés Steammel: a /api/skins/login a Steamre visz, a visszatérés után a címsor # utáni részében jön a belépési kulcs.
// A kulcsot csak akkor fogadjuk el, ha vele jön az a véletlen „state” is, amelyet indulás előtt ez a fül tett el
// (sessionStorage) – így más nem léptethet be valakit a saját fiókjába. A kulcs a böngészőben marad (localStorage),
// és az x-skins-session fejlécben megy a szervernek; süti nincs.
//
// A választás (loadout) oldalanként: { t: {...}, ct: {...} }, mezői: skins (fegyverenként p = festés, w = kopás,
// s = minta, st = StatTrak), knife, glove, agent, music, pin. Ami nincs benne, azt a weboldal nem állítja: a szerveren
// a játékban választott marad. 2026-12-10 óta csak az aréna fegyverei látszanak, zenekészlet nélkül (a katalógusban
// sincsenek benne); a korábban mentett zenekészlet vagy más fegyver skinje változatlanul megmarad. A mentés előtti választás is megmarad a böngészőben (pl. belépés közben).
(() => {
  'use strict';

  const root = document.querySelector('[data-skins]');
  if (!root) return;

  const TOKEN_KEY = 'cs2hun-skins-session';
  const STATE_KEY = 'cs2hun-skins-state';
  const DRAFT_KEY = 'cs2hun-skins-draft';
  const VIEW_KEY = 'cs2hun-skins-view';
  const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
  const DEFAULT_KNIFE = 'weapon_knife';
  // A gyári kés képe a katalógus képtárából (a gyári kesztyűnek ott nincs képe: helyette „Gyári” felirat).
  const DEFAULT_KNIFE_IMG = 'weapon_knife.png';
  const NEW_SKIN = { w: 0.01, s: 0, st: false };
  const WEAR_PRESETS = [['Gyári új', 0.01], ['Alig használt', 0.1], ['Terepen tesztelt', 0.25], ['Kopott', 0.41], ['Harcedzett', 0.6]];
  const WEAR_NAMES = [[0.07, 'Gyári új'], [0.15, 'Alig használt'], [0.38, 'Terepen tesztelt'], [0.45, 'Kopott'], [Infinity, 'Harcedzett']];
  const SEARCH_LIMIT = 96;
  const PAGE_SIZE = 120;
  const SIDE_LABEL = { t: 'T', ct: 'CT' };
  const ERRORS = {
    cancel: 'A belépést megszakítottad. Bármikor újrapróbálhatod.',
    steam: 'A Steam most nem igazolta a belépést. Próbáld újra pár perc múlva.',
    state: 'A belépés lejárt vagy egy másik fülön indult. Kattints újra a „Belépés Steammel” gombra.',
    expired: 'A belépés lejárt (a Steam-oldalon 5 percen belül kell végezni). Kattints újra a „Belépés Steammel” gombra.',
  };

  const $ = (selector) => root.querySelector(selector);
  const ui = {
    login: $('[data-login]'),
    user: $('[data-user]'),
    userName: $('[data-user-name]'),
    userId: $('[data-user-id]'),
    userAvatar: $('[data-user-avatar]'),
    logout: $('[data-logout]'),
    alert: $('[data-alert]'),
    sides: [...root.querySelectorAll('[data-side]')],
    search: $('[data-search]'),
    nav: $('[data-nav]'),
    mainHead: $('[data-main-head]'),
    detail: $('[data-detail]'),
    grid: $('[data-grid]'),
    saveText: $('[data-save-text]'),
    save: $('[data-save]'),
    discard: $('[data-discard]'),
  };

  const store = {
    get(area, key) {
      try { return window[area].getItem(key); } catch { return null; }
    },
    set(area, key, value) {
      try {
        if (value === null) window[area].removeItem(key);
        else window[area].setItem(key, value);
      } catch { /* privát mód: a böngésző nem enged tárolni, az oldal enélkül is működik */ }
    },
  };

  const empty = () => ({ t: {}, ct: {} });
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const fold = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  let catalog = null;
  const index = { weapons: new Map(), byDef: new Map(), knives: new Map(), gloves: new Map(), agents: new Map(), music: new Map(), pins: new Map(), search: [] };
  let token = null;
  let user = null;
  let saved = empty();
  let savedAt = null;
  let draft = empty();
  let side = 'both';
  let view = { type: 'weapon', key: 'weapon_ak47' };
  let query = '';
  let shown = PAGE_SIZE;
  let busy = false;
  let notice = '';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function picture(file, label) {
    if (!file) return el('span', 'sk__noimg', label ?? 'Gyári');
    const img = el('img');
    img.src = catalog.img + file;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.width = 256;
    img.height = 192;
    img.addEventListener('error', () => img.replaceWith(el('span', 'sk__noimg', label ?? 'Nincs kép')), { once: true });
    return img;
  }

  function showAlert(text, ok = false) {
    ui.alert.textContent = text;
    ui.alert.classList.toggle('sk__alert--ok', ok);
    ui.alert.hidden = !text;
  }

  // ---- Katalógus -----------------------------------------------------------------------------------------------

  function buildIndex() {
    for (const group of catalog.groups) {
      for (const weapon of group.weapons) {
        index.weapons.set(weapon.n, { ...weapon, group: group.id });
        index.byDef.set(weapon.d, weapon);
      }
    }
    for (const knife of catalog.knives) {
      index.knives.set(knife.n, knife);
      index.byDef.set(knife.d, knife);
    }
    for (const glove of catalog.gloves) index.gloves.set(glove.d, glove);
    for (const team of ['t', 'ct']) for (const agent of catalog.agents[team]) index.agents.set(agent[0], agent);
    for (const kit of catalog.music ?? []) index.music.set(kit[0], kit);
    for (const pin of catalog.pins) index.pins.set(pin[0], pin);

    const add = (kind, owner, skin) => index.search.push({
      kind, owner, skin, text: fold(`${owner.l} ${owner.le ?? ''} ${skin[1]} ${skin[3] ?? ''}`),
    });
    for (const weapon of index.weapons.values()) for (const skin of weapon.skins) add('weapon', weapon, skin);
    for (const knife of catalog.knives) for (const skin of knife.skins) add('knife', knife, skin);
    for (const glove of catalog.gloves) for (const skin of glove.skins) add('glove', glove, skin);
  }

  function skinOf(owner, paint) {
    return owner?.skins.find((skin) => skin[0] === paint) ?? null;
  }

  function wearName(wear) {
    return WEAR_NAMES.find(([limit]) => wear < limit)[1];
  }

  // ---- Állapot -------------------------------------------------------------------------------------------------

  // Az aktuális oldal(ak): „Mindkét oldal” módban minden módosítás a T-re és a CT-re is vonatkozik.
  const activeSides = () => (side === 'both' ? ['t', 'ct'] : [side]);
  const primary = () => (side === 'both' ? 't' : side);

  function get(sideKey, field) {
    return draft[sideKey]?.[field];
  }

  function getSkin(sideKey, defindex) {
    return draft[sideKey]?.skins?.[defindex];
  }

  // Mindkét oldal módban jelezzük, ha a T és a CT választása eltér (pl. korábban oldalanként állították).
  function differs(read) {
    return side === 'both' && JSON.stringify(read('t') ?? null) !== JSON.stringify(read('ct') ?? null);
  }

  function update(mutate) {
    for (const key of activeSides()) {
      draft[key] ??= {};
      mutate(draft[key], key);
    }
    changed();
  }

  function setPaint(defindex, paint) {
    update((target) => {
      target.skins ??= {};
      const previous = target.skins[defindex];
      target.skins[defindex] = paint === 0 ? { p: 0, w: 0.01, s: 0, st: false } : { ...NEW_SKIN, ...previous, p: paint };
    });
  }

  function setSkinField(defindex, field, value) {
    update((target) => {
      const skin = target.skins?.[defindex];
      if (skin && skin.p > 0) skin[field] = value;
    });
  }

  function setField(field, value) {
    update((target) => { target[field] = value; });
  }

  function setGlove(defindex, paint) {
    update((target) => {
      target.glove = defindex;
      if (defindex > 0) {
        target.skins ??= {};
        const previous = target.skins[defindex];
        target.skins[defindex] = { ...NEW_SKIN, ...previous, p: paint, st: false };
      }
    });
  }

  function setAgent(team, model) {
    draft[team] ??= {};
    draft[team].agent = model;
    changed();
  }

  // Hány tárgy változott a mentett állapothoz képest (a két oldal ugyanazon tárgya egynek számít).
  function changes() {
    const keys = new Set();
    for (const key of ['t', 'ct']) {
      const a = draft[key] ?? {};
      const b = saved[key] ?? {};
      for (const field of ['knife', 'glove', 'agent', 'music', 'pin']) {
        if (a[field] !== b[field]) keys.add(field === 'agent' ? `agent:${key}` : field);
      }
      const defs = new Set([...Object.keys(a.skins ?? {}), ...Object.keys(b.skins ?? {})]);
      for (const def of defs) {
        if (JSON.stringify(a.skins?.[def] ?? null) !== JSON.stringify(b.skins?.[def] ?? null)) keys.add(`skin:${def}`);
      }
    }
    return keys.size;
  }

  function persistDraft() {
    const dirty = changes() > 0;
    store.set('localStorage', DRAFT_KEY, dirty ? JSON.stringify({ owner: user?.steamid ?? null, loadout: draft }) : null);
  }

  // A belépés előtt (név nélkül) összeállított választás a mentettre kerül rá: amihez nem nyúlt, az marad.
  function mergeOnto(base, extra) {
    const result = clone(base);
    for (const key of ['t', 'ct']) {
      const add = extra[key] ?? {};
      result[key] = { ...result[key], ...add, skins: { ...result[key]?.skins, ...add.skins } };
    }
    return result;
  }

  function restoreDraft() {
    try {
      const stored = JSON.parse(store.get('localStorage', DRAFT_KEY) ?? 'null');
      if (!stored?.loadout?.t || !stored?.loadout?.ct) return null;
      if (stored.owner === (user?.steamid ?? null)) return stored.loadout;
      if (stored.owner === null) return mergeOnto(saved, stored.loadout);
    } catch { /* sérült piszkozat: nem használjuk */ }
    return null;
  }

  function changed() {
    persistDraft();
    notice = '';
    renderNav();
    renderMain();
    renderSaveBar();
  }

  // ---- Belépés -------------------------------------------------------------------------------------------------

  function randomState() {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function startLogin() {
    const state = randomState();
    store.set('sessionStorage', STATE_KEY, state);
    persistDraft();
    location.assign(`/api/skins/login?state=${encodeURIComponent(state)}`);
  }

  // A Steamről visszatérve a címsorban: #login=<kulcs>&state=<…> vagy #error=<ok>. Azonnal eltávolítjuk.
  function readReturn() {
    if (!location.hash) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const login = params.get('login');
    const error = params.get('error');
    if (!login && !error) return;
    history.replaceState(null, '', location.pathname + location.search);
    const expected = store.get('sessionStorage', STATE_KEY);
    store.set('sessionStorage', STATE_KEY, null);
    if (error) {
      showAlert(ERRORS[error] ?? 'A belépés nem sikerült. Próbáld újra, és ha nem megy, szólj egy adminnak a Discordon.');
      return;
    }
    if (!TOKEN_PATTERN.test(login) || !expected || params.get('state') !== expected) {
      showAlert(ERRORS.state);
      return;
    }
    store.set('localStorage', TOKEN_KEY, login);
  }

  async function api(method, body) {
    const response = await fetch('/api/skins/me', {
      method,
      headers: { 'x-skins-session': token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) signedOut();
    return { status: response.status, data };
  }

  function signedOut() {
    token = null;
    user = null;
    saved = empty();
    savedAt = null;
    store.set('localStorage', TOKEN_KEY, null);
    renderAccount();
  }

  async function loadAccount() {
    token = store.get('localStorage', TOKEN_KEY);
    if (!token || !TOKEN_PATTERN.test(token)) {
      token = null;
      return;
    }
    try {
      const { status, data } = await api('GET');
      if (status === 401) {
        showAlert('A belépésed lejárt. Lépj be újra Steammel.');
        return;
      }
      if (!data.ok) throw new Error(data.error ?? 'error');
      user = data.user;
      saved = { t: data.loadout?.t ?? {}, ct: data.loadout?.ct ?? {} };
      savedAt = data.updatedAt;
    } catch {
      showAlert('A mentett választásodat most nem sikerült betölteni. Frissítsd az oldalt pár perc múlva.');
    }
  }

  async function logout() {
    if (token) await api('DELETE').catch(() => null);
    signedOut();
    draft = empty();
    store.set('localStorage', DRAFT_KEY, null);
    showAlert('Kiléptél. A választásaid a szerveren megmaradnak.', true);
    changed();
  }

  async function save() {
    if (!user) {
      startLogin();
      return;
    }
    if (busy || changes() === 0) return;
    busy = true;
    renderSaveBar();
    try {
      const { status, data } = await api('PUT', { loadout: draft });
      if (data.ok) {
        saved = clone(data.loadout);
        draft = clone(data.loadout);
        savedAt = data.updatedAt;
        notice = 'Mentve. Ha fent vagy a szerveren, a következő körtől a tiéd; ha nem, a következő belépéskor.';
      } else if (status === 401) {
        notice = 'A belépésed lejárt: lépj be újra, a választásod megmaradt.';
      } else if (status === 429) {
        notice = 'Túl gyorsan mentettél egymás után. Várj egy pillanatot, és próbáld újra.';
      } else {
        notice = 'A mentés nem sikerült. Próbáld újra; ha nem megy, szólj egy adminnak a Discordon.';
      }
    } catch {
      notice = 'Nincs kapcsolat a weboldallal. Ellenőrizd az internetet, és próbáld újra.';
    } finally {
      busy = false;
      persistDraft();
      renderNav();
      renderMain();
      renderSaveBar();
    }
  }

  // ---- Megjelenítés --------------------------------------------------------------------------------------------

  function renderAccount() {
    ui.login.hidden = Boolean(user);
    ui.user.hidden = !user;
    if (!user) return;
    ui.userName.textContent = user.name || 'Steam-játékos';
    ui.userId.textContent = `SteamID: ${user.steamid}`;
    if (user.avatar) ui.userAvatar.src = user.avatar;
  }

  function renderSaveBar() {
    const count = changes();
    // Amíg nincs mit menteni, a sáv nem ragad a képernyő aljára.
    $('[data-savebar]').classList.toggle('is-idle', count === 0 && !busy && !notice);
    ui.discard.hidden = count === 0 || busy;
    ui.save.disabled = busy || count === 0;
    if (busy) {
      ui.save.textContent = 'Mentés…';
      ui.saveText.textContent = 'Mentés folyamatban…';
      return;
    }
    if (count === 0) {
      ui.save.textContent = 'Nincs változás';
      ui.saveText.textContent = notice || (user
        ? (savedAt ? 'Minden mentve.' : 'Válassz skineket, majd mentsd el őket.')
        : 'Válassz skineket: a mentéshez Steammel kell belépned.');
      return;
    }
    const what = `${count} módosítás`;
    ui.save.textContent = user ? 'Mentés' : 'Belépés és mentés';
    ui.saveText.replaceChildren(el('b', '', what), document.createTextNode(user
      ? ' még nincs mentve.'
      : ' még nincs mentve. A mentéshez lépj be Steammel, a választásod megmarad.'));
    if (notice) ui.saveText.append(document.createTextNode(` ${notice}`));
  }

  function navItem(label, sub, file, isSet, target) {
    const button = el('button', `sk__item${isSet ? ' sk__item--set' : ''}`);
    button.type = 'button';
    const current = view.type === target.type && (target.key === undefined || view.key === target.key);
    button.setAttribute('aria-current', String(current && !query));
    const text = el('span', 'sk__item-text');
    text.append(el('b', '', label), el('span', '', sub));
    button.append(picture(file, 'Gyári'), text);
    button.addEventListener('click', () => {
      query = '';
      ui.search.value = '';
      view = target;
      shown = PAGE_SIZE;
      store.set('sessionStorage', VIEW_KEY, JSON.stringify(view));
      renderNav();
      renderMain();
      ui.mainHead.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return button;
  }

  function skinSummary(owner, entry) {
    if (!entry || entry.p === 0) return ['Gyári', owner?.img ?? '', false];
    const skin = skinOf(owner, entry.p);
    return [skin ? skin[1] : `Festés #${entry.p}`, skin ? skin[2] : owner?.img ?? '', true];
  }

  function renderNav() {
    const key = primary();
    const nodes = [];

    nodes.push(el('p', 'sk__group', 'Kés és kesztyű'));
    const knifeName = get(key, 'knife');
    const knife = knifeName && knifeName !== DEFAULT_KNIFE ? index.knives.get(knifeName) : null;
    const [knifeSkin, knifeFile] = skinSummary(knife, knife ? getSkin(key, knife.d) : null);
    nodes.push(navItem('Kés', knife ? `${knife.l.replace('★ ', '')} · ${knifeSkin}` : 'Gyári kés', knife ? knifeFile : DEFAULT_KNIFE_IMG, Boolean(knife), { type: 'knife' }));
    const gloveDef = get(key, 'glove');
    const glove = gloveDef ? index.gloves.get(gloveDef) : null;
    const [gloveSkin, gloveFile] = skinSummary(glove, glove ? getSkin(key, glove.d) : null);
    nodes.push(navItem('Kesztyű', glove ? gloveSkin : 'Gyári kesztyű', glove ? gloveFile : '', Boolean(glove), { type: 'gloves' }));

    for (const group of catalog.groups) {
      nodes.push(el('p', 'sk__group', group.l));
      for (const weapon of group.weapons) {
        const [name, file, isSet] = skinSummary(weapon, getSkin(key, weapon.d));
        nodes.push(navItem(weapon.l, name, file || weapon.img, isSet, { type: 'weapon', key: weapon.n }));
      }
    }

    nodes.push(el('p', 'sk__group', 'Egyéb'));
    const agentT = index.agents.get(get('t', 'agent'));
    const agentCT = index.agents.get(get('ct', 'agent'));
    nodes.push(navItem('Ügynök', `T: ${agentT ? agentT[1].split(' | ')[0] : 'gyári'} · CT: ${agentCT ? agentCT[1].split(' | ')[0] : 'gyári'}`,
      (agentT ?? agentCT)?.[2] ?? '', Boolean(agentT || agentCT), { type: 'agents' }));
    const pin = index.pins.get(get(key, 'pin'));
    nodes.push(navItem('Kitűző', pin ? pin[1] : 'Nincs', pin?.[2] ?? '', Boolean(pin), { type: 'pins' }));

    ui.nav.replaceChildren(...nodes);
  }

  function card({ file, title, sub, english, pressed, onSelect, imgLabel }) {
    const button = el('button', 'sk__card');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(Boolean(pressed)));
    button.append(picture(file, imgLabel), el('b', '', title));
    if (sub) button.append(el('small', '', sub));
    if (english) button.title = english;
    button.addEventListener('click', onSelect);
    return button;
  }

  // A színpad: a megnyitott fegyver neve, a kiválasztott skin nagyban. Új képnél a kép egyszer beúszik.
  let stageFile = null;

  function head(title, { chosen = '', note = '', diff = false, file = '' } = {}) {
    const box = el('div', 'sk__stage-text');
    const h2 = el('h2', '', title);
    if (chosen) box.append(h2, el('p', 'sk__chosen', chosen));
    else box.append(h2);
    if (diff) box.append(el('p', 'sk__diff', 'A T és a CT oldalon más van kiválasztva'));
    if (note) box.append(el('p', 'sk__note', note));
    ui.mainHead.classList.toggle('sk__main-head--plain', !file);
    if (!file) {
      stageFile = null;
      ui.mainHead.replaceChildren(box);
      return;
    }
    let img = ui.mainHead.querySelector('.sk__stage-img');
    if (!img || stageFile !== file) {
      img = picture(file, 'Nincs kép');
      img.classList.add('sk__stage-img');
      img.loading = 'eager';
      stageFile = file;
    }
    ui.mainHead.replaceChildren(box, img);
  }

  function sideNote() {
    return side === 'both' ? 'A választás mindkét oldalra (T és CT) érvényes.' : `A választás csak a ${SIDE_LABEL[side]} oldalra érvényes.`;
  }

  // Kopás, minta, StatTrak a kiválasztott (nem gyári) skinhez.
  function renderDetail(defindex, { statTrak = true } = {}) {
    const entry = getSkin(primary(), defindex);
    if (!entry || entry.p === 0) {
      ui.detail.hidden = true;
      ui.detail.replaceChildren();
      return;
    }
    ui.detail.hidden = false;

    const wearField = el('div', 'sk__field');
    const wearLabel = el('label', 'sk__label');
    const wearOut = el('output', '', `${wearName(entry.w)} · ${entry.w.toFixed(3)}`);
    wearLabel.append(el('span', '', 'Kopás'), wearOut);
    const range = el('input', 'sk__range');
    Object.assign(range, { type: 'range', min: '0', max: '1', step: '0.001', value: String(entry.w) });
    range.id = 'sk-wear';
    wearLabel.htmlFor = range.id;
    const chips = el('div', 'sk__chips');
    const presetButtons = WEAR_PRESETS.map(([label, value]) => {
      const chip = el('button', 'sk__chip', label);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(wearName(entry.w) === label));
      chip.addEventListener('click', () => setSkinField(defindex, 'w', value));
      return chip;
    });
    chips.append(...presetButtons);
    range.addEventListener('input', () => {
      const value = Number(range.value);
      for (const key of activeSides()) {
        const skin = draft[key]?.skins?.[defindex];
        if (skin && skin.p > 0) skin.w = value;
      }
      wearOut.textContent = `${wearName(value)} · ${value.toFixed(3)}`;
      presetButtons.forEach((chip) => chip.setAttribute('aria-pressed', String(chip.textContent === wearName(value))));
    });
    range.addEventListener('change', () => changed());
    wearField.append(wearLabel, range, chips);

    const seedField = el('div', 'sk__field');
    const seedLabel = el('label', 'sk__label');
    seedLabel.append(el('span', '', 'Minta (seed)'));
    const seedRow = el('div', 'sk__seed');
    const seed = el('input');
    Object.assign(seed, { type: 'number', min: '0', max: '1000', step: '1', inputMode: 'numeric', value: String(entry.s) });
    seed.id = 'sk-seed';
    seedLabel.htmlFor = seed.id;
    seed.addEventListener('change', () => {
      const value = Math.min(1000, Math.max(0, Math.round(Number(seed.value) || 0)));
      setSkinField(defindex, 's', value);
    });
    const dice = el('button', 'sk__chip');
    dice.type = 'button';
    dice.title = 'Véletlen minta';
    dice.setAttribute('aria-label', 'Véletlen minta');
    dice.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-dice"/></svg>';
    dice.addEventListener('click', () => setSkinField(defindex, 's', Math.floor(Math.random() * 1001)));
    seedRow.append(seed, dice);
    seedField.append(seedLabel, seedRow);

    const nodes = [wearField, seedField];
    if (statTrak) {
      const toggle = el('label', 'sk__toggle');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = Boolean(entry.st);
      box.addEventListener('change', () => setSkinField(defindex, 'st', box.checked));
      toggle.append(box, document.createTextNode('StatTrak™'));
      nodes.push(toggle);
    }
    ui.detail.replaceChildren(...nodes);
  }

  function skinGrid(owner, onPick, { defaultLabel = 'Gyári', defaultFile = owner.img } = {}) {
    const current = getSkin(primary(), owner.d)?.p ?? 0;
    const cards = [card({
      file: defaultFile,
      title: defaultLabel,
      sub: 'alapértelmezett',
      pressed: current === 0,
      onSelect: () => onPick(0),
    })];
    for (const skin of owner.skins) {
      cards.push(card({
        file: skin[2],
        title: skin[1],
        sub: skin[3],
        english: skin[3],
        pressed: current === skin[0],
        onSelect: () => onPick(skin[0]),
      }));
    }
    return cards;
  }

  function renderWeapon(weapon) {
    const entry = getSkin(primary(), weapon.d);
    const [name, file] = skinSummary(weapon, entry);
    head(weapon.l, { chosen: name, note: sideNote(), diff: differs((key) => getSkin(key, weapon.d)), file: file || weapon.img });
    renderDetail(weapon.d);
    ui.grid.replaceChildren(...skinGrid(weapon, (paint) => setPaint(weapon.d, paint)));
  }

  function renderKnife() {
    const key = primary();
    const chosen = get(key, 'knife');
    const knife = chosen && chosen !== DEFAULT_KNIFE ? index.knives.get(chosen) : null;
    const [knifeSkin, knifeFile] = skinSummary(knife, knife ? getSkin(key, knife.d) : null);
    head(knife ? knife.l.replace('★ ', '') : 'Kés', {
      chosen: knife ? knifeSkin : 'Gyári kés',
      note: sideNote(),
      diff: differs((sideKey) => [get(sideKey, 'knife'), knife ? getSkin(sideKey, knife.d) : null]),
      file: knife ? knifeFile : DEFAULT_KNIFE_IMG,
    });
    const nodes = [el('h3', 'sk__sub', 'Késtípus')];
    nodes.push(card({ file: DEFAULT_KNIFE_IMG, imgLabel: 'Gyári', title: 'Gyári kés', sub: 'alapértelmezett', pressed: !knife, onSelect: () => setField('knife', DEFAULT_KNIFE) }));
    for (const item of catalog.knives) {
      nodes.push(card({
        file: item.img,
        title: item.l.replace('★ ', ''),
        sub: item.le?.replace('★ ', ''),
        pressed: knife?.n === item.n,
        onSelect: () => setField('knife', item.n),
      }));
    }
    if (knife) {
      nodes.push(el('h3', 'sk__sub', `${knife.l.replace('★ ', '')} – skinek`));
      nodes.push(...skinGrid(knife, (paint) => setPaint(knife.d, paint), { defaultLabel: 'Alap (festetlen)' }));
      renderDetail(knife.d);
    } else {
      renderDetail(-1);
    }
    ui.grid.replaceChildren(...nodes);
  }

  function renderGloves() {
    const key = primary();
    const chosenDef = get(key, 'glove') ?? 0;
    const glove = index.gloves.get(chosenDef);
    const paint = glove ? getSkin(key, glove.d)?.p : 0;
    const [gloveSkin, gloveFile] = skinSummary(glove, glove ? getSkin(key, glove.d) : null);
    head(glove ? glove.l.replace('★ ', '') : 'Kesztyű', {
      chosen: glove ? gloveSkin : 'Gyári kesztyű',
      note: sideNote(),
      diff: differs((sideKey) => [get(sideKey, 'glove') ?? 0, glove ? getSkin(sideKey, glove.d) : null]),
      file: glove ? gloveFile : '',
    });
    const nodes = [card({ file: '', imgLabel: 'Gyári', title: 'Gyári kesztyű', sub: 'alapértelmezett', pressed: !glove, onSelect: () => setGlove(0, 0) })];
    for (const item of catalog.gloves) {
      nodes.push(el('h3', 'sk__sub', item.l.replace('★ ', '')));
      for (const skin of item.skins) {
        nodes.push(card({
          file: skin[2],
          title: skin[1],
          sub: skin[3],
          english: skin[3],
          pressed: glove?.d === item.d && paint === skin[0],
          onSelect: () => setGlove(item.d, skin[0]),
        }));
      }
    }
    if (glove && paint > 0) renderDetail(glove.d, { statTrak: false });
    else renderDetail(-1);
    ui.grid.replaceChildren(...nodes);
  }

  function renderAgents() {
    head('Ügynök', { note: 'A T és a CT oldal ügynöke külön választható.' });
    renderDetail(-1);
    const nodes = [];
    for (const team of ['t', 'ct']) {
      const current = get(team, 'agent') ?? '';
      nodes.push(el('h3', 'sk__sub', `${SIDE_LABEL[team]} oldal`));
      nodes.push(card({ file: '', imgLabel: 'Gyári', title: 'Gyári ügynök', sub: 'alapértelmezett', pressed: !current, onSelect: () => setAgent(team, '') }));
      for (const agent of catalog.agents[team]) {
        nodes.push(card({ file: agent[2], title: agent[1], sub: agent[3], english: agent[3], pressed: current === agent[0], onSelect: () => setAgent(team, agent[0]) }));
      }
    }
    ui.grid.replaceChildren(...nodes);
  }

  function renderList(field, list, title, defaultLabel) {
    const current = get(primary(), field) ?? 0;
    const chosen = list.find((item) => item[0] === current);
    head(title, { chosen: chosen ? chosen[1] : defaultLabel, note: sideNote(), diff: differs((key) => get(key, field) ?? 0), file: chosen?.[2] ?? '' });
    renderDetail(-1);
    const nodes = [card({ file: '', imgLabel: 'Nincs', title: defaultLabel, sub: 'alapértelmezett', pressed: !chosen, onSelect: () => setField(field, 0) })];
    // A kiválasztott mindig látszik, a többi lapozva (a kitűzőkből több száz van).
    const visible = list.slice(0, shown);
    if (chosen && !visible.includes(chosen)) visible.unshift(chosen);
    for (const item of visible) {
      nodes.push(card({ file: item[2], title: item[1], sub: item[3], english: item[3], pressed: item === chosen, onSelect: () => setField(field, item[0]) }));
    }
    if (list.length > shown) {
      const more = el('button', 'btn btn--ghost btn--sm sk__more', `Továbbiak (${list.length - shown})`);
      more.type = 'button';
      more.addEventListener('click', () => {
        shown += PAGE_SIZE;
        renderMain();
      });
      nodes.push(more);
    }
    ui.grid.replaceChildren(...nodes);
  }

  function renderSearch() {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const hits = index.search.filter((entry) => words.every((word) => entry.text.includes(word)));
    head('Keresés', {
      chosen: hits.length ? `${hits.length} találat${hits.length > SEARCH_LIMIT ? `, az első ${SEARCH_LIMIT} látszik` : ''}` : 'Nincs találat',
      note: hits.length ? sideNote() : '',
    });
    renderDetail(-1);
    const key = primary();
    const nodes = hits.slice(0, SEARCH_LIMIT).map(({ kind, owner, skin }) => {
      const pressed = kind === 'glove'
        ? get(key, 'glove') === owner.d && getSkin(key, owner.d)?.p === skin[0]
        : getSkin(key, owner.d)?.p === skin[0] && (kind !== 'knife' || get(key, 'knife') === owner.n);
      return card({
        file: skin[2],
        title: skin[1],
        sub: owner.l.replace('★ ', ''),
        english: skin[3],
        pressed,
        onSelect: () => {
          if (kind === 'glove') {
            setGlove(owner.d, skin[0]);
            view = { type: 'gloves' };
          } else {
            if (kind === 'knife') setField('knife', owner.n);
            setPaint(owner.d, skin[0]);
            view = kind === 'knife' ? { type: 'knife' } : { type: 'weapon', key: owner.n };
          }
          query = '';
          ui.search.value = '';
          renderNav();
          renderMain();
        },
      });
    });
    if (!nodes.length) nodes.push(el('p', 'sk__empty', 'Próbáld magyarul vagy angolul is (pl. „Redline” vagy „Vörös Vonal”).'));
    ui.grid.replaceChildren(...nodes);
  }

  function renderMain() {
    if (!catalog) return;
    if (query.trim()) return renderSearch();
    switch (view.type) {
      case 'knife': return renderKnife();
      case 'gloves': return renderGloves();
      case 'agents': return renderAgents();
      case 'pins': return renderList('pin', catalog.pins, 'Kitűző', 'Nincs kitűző');
      default: return renderWeapon(index.weapons.get(view.key) ?? index.weapons.get('weapon_ak47'));
    }
  }

  // ---- Indulás -------------------------------------------------------------------------------------------------

  ui.login.addEventListener('click', startLogin);
  ui.logout.addEventListener('click', logout);
  ui.save.addEventListener('click', save);
  ui.discard.addEventListener('click', () => {
    draft = clone(saved);
    changed();
  });
  for (const button of ui.sides) {
    button.addEventListener('click', () => {
      side = button.dataset.side;
      ui.sides.forEach((other) => other.setAttribute('aria-checked', String(other === button)));
      renderNav();
      renderMain();
    });
  }
  let searchTimer = 0;
  ui.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = ui.search.value;
      renderNav();
      renderMain();
    }, 120);
  });
  window.addEventListener('beforeunload', (event) => {
    if (busy) event.preventDefault();
  });

  (async () => {
    readReturn();
    try {
      const stored = JSON.parse(store.get('sessionStorage', VIEW_KEY) ?? 'null');
      if (stored && typeof stored.type === 'string') view = stored;
    } catch { /* nincs mentett nézet */ }

    const [catalogResult] = await Promise.allSettled([
      fetch('/skin-data/catalog.json').then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      }),
      loadAccount(),
    ]);
    if (catalogResult.status !== 'fulfilled') {
      ui.nav.replaceChildren(el('p', 'sk__loading', 'A skinek listája most nem tölthető be. Frissítsd az oldalt pár perc múlva.'));
      return;
    }
    catalog = catalogResult.value;
    buildIndex();
    draft = restoreDraft() ?? clone(saved);
    renderAccount();
    renderNav();
    renderMain();
    renderSaveBar();
  })();
})();
