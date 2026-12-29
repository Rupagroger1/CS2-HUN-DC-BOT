// A weboldal élő adatának, a játékosprofiloknak és a Discord-kattintásoknak a próbája kamu adatokkal: memóriás SQLite
// (a D1 helyett), kamu KV, kamu peremgyorsítótár, virtuális óra, kamu Steam. Hálózat nincs. Futtatás a tároló gyökeréből:
//   node scripts/website-test/arena-site.mjs
//
// Végigjárja: /api/live (a bot élő adata) és a /api/stats összefésülése, /api/arena/profiles és /api/arena/card (a bot
// feltöltései), a /jatekos/<slug> oldal (címkék, adat, biztonsági fejlécek, „nincs ilyen”), a megosztási kép
// (/og/jatekos/<slug>.jpg), a /api/account, a profilból kért rangkártya-szerkesztő (/api/card/request, request-result,
// poll), a /discord kattintásmérése (/api/discord-clicks), és a Steam-belépés visszatérési címe (to). A végén az /1v1 oldal
// „Mikor érdemes jönni?” blokkjának számolása és mondatai (public/arena-rhythm.js, böngésző nélkül).
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'website');
// A Cloudflare Workers saját bővítése (a Node-ban nincs): időzítésfüggetlen összehasonlítás.
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const load = (file) => import(path.join(root, file));
const live = await load('functions/api/live.js');
const stats = await load('functions/api/stats.js');
const profiles = await load('functions/api/arena/profiles.js');
const card = await load('functions/api/arena/card.js');
const og = await load('functions/og/jatekos/[file].js');
const playersList = await load('functions/api/arena/players.js');
const page = await load('functions/jatekos/[slug].js');
const account = await load('functions/api/account.js');
const cardRequest = await load('functions/api/card/request.js');
const requestResult = await load('functions/api/card/request-result.js');
const poll = await load('functions/api/card/poll.js');
const discord = await load('functions/discord.js');
const clicks = await load('functions/api/discord-clicks.js');
const login = await load('functions/api/skins/login.js');
const callback = await load('functions/api/skins/callback.js');
const skinsApi = await load('lib/skinsApi.js');
const arenaApi = await load('lib/arenaApi.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${String(detail).slice(0, 600)}` : ''}`);
  }
}
const section = (title) => console.log(`\n${title}`);

// --- Kamu D1, KV, gyorsítótár --------------------------------------------------------------------------------------
class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.rawSql = sql;
    this.sql = sql.replace(/\?(\d+)/g, '?');
    this.order = [...sql.matchAll(/\?(\d+)/g)].map((match) => Number(match[1]) - 1);
    this.params = params;
  }
  bind(...params) { return new Statement(this.db, this.rawSql, params); }
  values() { return this.order.length ? this.order.map((i) => this.params[i]) : this.params; }
  first() { return Promise.resolve(this.db.raw.prepare(this.sql).get(...this.values()) ?? null); }
  all() { return Promise.resolve({ results: this.db.raw.prepare(this.sql).all(...this.values()) }); }
  run() {
    const info = this.db.raw.prepare(this.sql).run(...this.values());
    return Promise.resolve({ meta: { changes: Number(info.changes) } });
  }
  execute() { return /^\s*select/i.test(this.sql) ? this.all() : this.run(); }
}
class FakeD1 {
  constructor() { this.raw = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this, sql); }
  async batch(statements) {
    this.raw.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.execute());
      this.raw.exec('COMMIT');
      return results;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }
}
const store = new Map();
globalThis.caches = {
  default: {
    async match(request) { return store.get(String(request.url ?? request))?.clone(); },
    async put(request, response) { store.set(String(request.url ?? request), response); },
  },
};
const clearCache = () => store.clear();

let clock = Date.UTC(2026, 10, 6, 12, 0, 0);
Date.now = () => clock;
const advance = (ms) => { clock += ms; };

const ORIGIN = 'https://cs2hun.hu';
const TOKEN = 'proba-szinkron-kulcs';
// Amíg az 1v1 Aréna fejlesztés alatt van (website/README.md), a public/jatekos.html csak ezt írja ki; a profilok próbája
// addig az eredeti sablonnal fut (website/arena-eredeti/), a kikapcsolt állapoté (P16) a valódi oldallal.
const livePage = readFileSync(path.join(root, 'public', 'jatekos.html'), 'utf8');
const template = livePage.includes('data-arena-off') ? readFileSync(path.join(root, 'arena-eredeti', 'jatekos.html'), 'utf8') : livePage;
let kvSnapshot = null;
const env = {
  SYNC_TOKEN: TOKEN,
  CARD_DB: new FakeD1(),
  SITE_DATA: { get: async (key) => (key === 'snapshot' ? kvSnapshot : null) },
  ASSETS: { fetch: async (url) => new Response(String(url).endsWith('/jatekos') ? template : 'nincs', { headers: { 'content-type': 'text/html' } }) },
};
const pending = [];
const waitUntil = (promise) => { pending.push(promise); };
const settle = async () => { await Promise.all(pending.splice(0)); };
const request = (pathname, init = {}) => new Request(`${ORIGIN}${pathname}`, init);
const bot = (body, extra = {}) => ({
  method: 'POST',
  headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...extra },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const jsonOf = async (response) => ({ status: response.status, data: await response.json() });

const SLUG_A = '0123456789';
const SLUG_B = 'abcdef0123';
const STEAM_A = '76561198000000011';
const STEAM_B = '76561198000000022';
const profileBody = (name, elo, extra = {}) => ({
  v: 1, name, linked: true, avatarUrl: null, level: 12, elo, bestElo: elo + 20, duels: 40, lastDuelAt: clock - 60_000,
  history: [[clock - 10 * 86_400_000, elo - 40], [clock - 86_400_000, elo]],
  recent: [{ at: clock - 60_000, won: true, opponent: { name: 'Ellenfél', slug: null }, change: 12, rated: true, hs: true, weapon: 'ak47' }],
  updatedAt: clock, ...extra,
});

// --- Élő adat ------------------------------------------------------------------------------------------------------
section('Élő adat (/api/live) és a /api/stats');
{
  const liveBody = () => ({
    v: 1, generatedAt: clock,
    stats: { online: 1500, voiceNow: 60, voiceRooms: 14, voiceGroups: [{ name: 'Premier', people: 31, rooms: 7 }] },
    arena: { state: 'online', map: 'am_aim_redline', mapLabel: 'Aim Redline', players: 9, maxPlayers: 20, address: '1.2.3.4:27015' },
    feed: [{ at: clock - 30_000, winner: { name: 'Anna', slug: SLUG_A }, loser: { name: 'Rejtett tag', slug: null }, gain: 12, loss: 12, rated: true, hs: true, weapon: 'awp' }],
    // Az élő csapatkeresések (2026-11-29): a csapattárs-oldal mutatja.
    lfg: [{ id: 7, mode: 'premier', modeLabel: 'Premier', need: 2, filled: 3, size: 5, createdAt: clock - 60_000, startsAt: null, when: 'Most azonnal', range: null,
      url: 'https://discord.com/channels/1/2/3', slots: [{ kind: 'owner', name: 'Anna', avatar: null, rank: '5 000 – 9 999', tier: 'lightblue' }, { kind: 'empty' }] }],
  });
  const noAuth = await live.onRequestPost({ request: request('/api/live', { method: 'POST', body: '{}' }), env });
  check('E1 kulcs nélkül: 401', noAuth.status === 401);
  const wrong = await live.onRequestPost({ request: request('/api/live', bot(liveBody(), { authorization: 'Bearer rossz' })), env });
  check('E2 rossz kulccsal: 401', wrong.status === 401);
  const bad = await jsonOf(await live.onRequestPost({ request: request('/api/live', bot({ v: 2 })), env }));
  check('E3 hibás alak: 400', bad.status === 400 && bad.data.error === 'invalid_live', JSON.stringify(bad));
  const tooMany = await live.onRequestPost({ request: request('/api/live', bot({ ...liveBody(), feed: Array(13).fill(liveBody().feed[0]) })), env });
  check('E4 túl hosszú párbajfolyam: 400', tooMany.status === 400);
  const tooManyLfg = await live.onRequestPost({ request: request('/api/live', bot({ ...liveBody(), lfg: Array(13).fill(liveBody().lfg[0]) })), env });
  check('E4b túl sok csapatkeresés: 400', tooManyLfg.status === 400);
  const ok = await jsonOf(await live.onRequestPost({ request: request('/api/live', bot(liveBody())), env }));
  check('E5 jó élő adat: mentve, nincs függő szerkesztőkérés', ok.status === 200 && ok.data.ok && ok.data.cardRequests === 0, JSON.stringify(ok));

  kvSnapshot = JSON.stringify({
    v: 1, generatedAt: clock - 4 * 60_000,
    stats: { members: 6100, online: 1200, voiceNow: 40 },
    topLevels: [{ rank: 1, name: 'Béla', level: 40, xp: 1, messages: 1, voiceSeconds: 1, avatarUrl: null }],
    arena: { state: 'online', map: 'regi_palya', mapLabel: 'Régi Pálya', players: 2, maxPlayers: 20, top: [{ rank: 1, name: 'Anna', elo: 1300, slug: SLUG_A }] },
  });
  clearCache();
  const merged = await stats.onRequestGet({ request: request('/api/stats'), env, waitUntil });
  await settle();
  const data = await merged.json();
  check('E6 összefésülve: a taglétszám és a toplista a pillanatképből, az online és a pálya az élő adatból',
    data.stats.members === 6100 && data.stats.online === 1500 && data.stats.voiceNow === 60
    && data.arena.map === 'am_aim_redline' && data.arena.players === 9 && data.arena.top?.[0]?.slug === SLUG_A
    && data.topLevels.length === 1, JSON.stringify(data));
  check('E6b az olvasható pályanév is az élő adatból jön (a pályával együtt)', data.arena.mapLabel === 'Aim Redline', JSON.stringify(data.arena));
  check('E6d a hangcsatorna-csoportok és a foglalt szobák száma is az élő adatból (Community oldal)', data.stats.voiceRooms === 14
    && data.stats.voiceGroups?.[0]?.name === 'Premier' && data.stats.voiceGroups[0].people === 31, JSON.stringify(data.stats));
  const { mergeLive } = await load('lib/arenaApi.js');
  const noLabel = mergeLive(JSON.parse(kvSnapshot), { v: 1, generatedAt: clock, stats: {}, arena: { state: 'online', map: 'uj_palya' } }, clock);
  check('E6c új pálya olvasható név nélkül: a régi pálya neve nem marad mellette', noLabel.arena.map === 'uj_palya' && !('mapLabel' in noLabel.arena), JSON.stringify(noLabel.arena));
  check('E7 a párbajfolyam és az élő adat ideje is benne van', data.feed?.length === 1 && data.feed[0].hs === true && data.liveAt === clock);
  check('E7b az élő csapatkeresések is', data.lfg?.length === 1 && data.lfg[0].slots[0].tier === 'lightblue', JSON.stringify(data.lfg));
  check('E8 a válasz 20 mp-ig gyorsítótárazható', merged.headers.get('cache-control') === 'public, max-age=20');

  advance(30 * 60_000);
  clearCache();
  const old = await (await stats.onRequestGet({ request: request('/api/stats'), env, waitUntil })).json();
  await settle();
  check('E9 régi élő adat (a bot leállt): csak a pillanatkép számít', old.stats.online === 1200 && old.arena.map === 'regi_palya' && !old.feed, JSON.stringify(old.stats));
  check('E9b régi élő adatnál nincsenek (elavult) csapatkeresések', !old.lfg, JSON.stringify(old.lfg));

  const emptyEnv = { ...env, CARD_DB: new FakeD1() };
  clearCache();
  const alone = await (await stats.onRequestGet({ request: request('/api/stats'), env: emptyEnv, waitUntil })).json();
  await settle();
  check('E10 még nincs élő adat (nincs tábla): a pillanatkép magában jön', alone.stats.members === 6100 && alone.stats.online === 1200);
}

// --- Profilok --------------------------------------------------------------------------------------------------------
section('Játékosprofilok (/api/arena/profiles, /jatekos/<slug>)');
{
  const upload = (body, extra) => profiles.onRequestPost({ request: request('/api/arena/profiles', bot(body, extra)), env });
  const unauthorized = await upload({ v: 1, profiles: [] }, { authorization: '' });
  check('P1 kulcs nélkül: 401', unauthorized.status === 401);
  const badSlug = await upload({ v: 1, profiles: [{ slug: 'NEM-JO', steamid: STEAM_A, body: profileBody('Anna', 1300) }] });
  check('P2 hibás slug: 400', badSlug.status === 400);
  const badSteam = await upload({ v: 1, profiles: [{ slug: SLUG_A, steamid: '123', body: profileBody('Anna', 1300) }] });
  check('P3 hibás SteamID: 400', badSteam.status === 400);
  const many = Array.from({ length: 26 }, (_, i) => ({ slug: i.toString(16).padStart(10, '0'), steamid: STEAM_A, body: profileBody('X', 1000) }));
  check('P4 egy kérésben legfeljebb 25 profil', (await upload({ v: 1, profiles: many })).status === 400);
  const ok = await jsonOf(await upload({
    v: 1, generatedAt: clock, ranks: { generatedAt: clock, total: 2, ranks: { [SLUG_A]: 1, [SLUG_B]: 2 } },
    profiles: [
      { slug: SLUG_A, steamid: STEAM_A, body: profileBody('Anna <script>alert(1)</script> "x"', 1300) },
      { slug: SLUG_B, steamid: STEAM_B, body: profileBody('Bence', 1180) },
    ],
  }));
  check('P5 feltöltés: két profil mentve, még nincs kép', ok.status === 200 && ok.data.saved === 2 && Object.keys(ok.data.cards).length === 0, JSON.stringify(ok));

  clearCache();
  const response = await page.onRequestGet({ request: request(`/jatekos/${SLUG_A}`), params: { slug: SLUG_A }, env, waitUntil });
  await settle();
  const html = await response.text();
  check('P6 a profiloldal: 200, a cím a név és az ELO', response.status === 200 && html.includes('<title>Anna &lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; – 1\u00a0300 ELO · CS2 HUN | 1v1 Aréna</title>'),
    html.match(/<title>[^<]*<\/title>/)?.[0]);
  check('P7 a név mindenhol kódolva (nincs beinjektált szkript)', !html.includes('<script>alert') && html.includes('id="p-name" data-p-name>Anna &lt;script&gt;'));
  check('P8 saját kanonikus cím és megosztási cím', html.includes(`<link rel="canonical" href="https://cs2hun.hu/jatekos/${SLUG_A}">`)
    && html.includes(`<meta property="og:url" content="https://cs2hun.hu/jatekos/${SLUG_A}">`));
  check('P9 saját kép még nincs: az 1v1 oldal általános képe', html.includes('<meta property="og:image" content="https://cs2hun.hu/img/og-1v1-10.jpg">'));
  check('P10 a leírásban a helyezés', html.includes('#1 / 2 a toplistán'));
  const attr = /data-profile="([^"]*)"/.exec(html)?.[1] ?? '';
  let parsed = null;
  try {
    parsed = JSON.parse(attr.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  } catch (error) {
    parsed = String(error);
  }
  check('P11 a profil adata a data-profile attribútumban (slug, helyezés, görbe, párbajok)', parsed?.slug === SLUG_A && parsed.rank === 1
    && parsed.total === 2 && parsed.history?.length === 2 && parsed.recent?.length === 1, JSON.stringify(parsed).slice(0, 300));
  check('P12 a SteamID nincs az oldalon', !html.includes(STEAM_A));
  check('P13 biztonsági fejlécek: CSP (mint a _headers), noindex, nosniff, 60 mp gyorsítótár',
    response.headers.get('content-security-policy') === arenaApi.FALLBACK_CSP && response.headers.get('x-robots-tag') === 'noindex, follow'
    && response.headers.get('x-content-type-options') === 'nosniff' && response.headers.get('cache-control') === 'public, max-age=60');
  const unknown = await page.onRequestGet({ request: request('/jatekos/ffffffffff'), params: { slug: 'ffffffffff' }, env, waitUntil });
  const unknownHtml = await unknown.text();
  check('P14 ismeretlen játékos: 404, „nincs ilyen” állapot, nem gyorsítótárazva', unknown.status === 404 && unknownHtml.includes('data-profile="missing"')
    && unknown.headers.get('cache-control') === 'no-store');
  const invalid = await page.onRequestGet({ request: request('/jatekos/..%2Fadmin'), params: { slug: '../admin' }, env, waitUntil });
  check('P15 hibás cím: 404 adatbázis nélkül', invalid.status === 404);
  if (livePage.includes('data-arena-off')) {
    const offEnv = { ...env, ASSETS: { fetch: async () => new Response(livePage, { headers: { 'content-type': 'text/html' } }) } };
    const off = await page.onRequestGet({ request: request(`/jatekos/${SLUG_A}`), params: { slug: SLUG_A }, env: offEnv, waitUntil });
    const offHtml = await off.text();
    check('P16 fejlesztés alatt: a profil címén csak a felirat, a játékos adatai nélkül (a gyorsítótárból sem)', off.status === 200
      && offHtml.includes('Fejlesztés alatt, jelenleg nem elérhető!') && !offHtml.includes('Anna') && !offHtml.includes('data-profile'));
  }
}

// --- Játékoskereső ----------------------------------------------------------------------------------------------------
section('Játékoskereső (/api/arena/players)');
{
  const upload = (body) => profiles.onRequestPost({ request: request('/api/arena/profiles', bot(body)), env });
  const SLUG_C = 'c0ffee0000';
  await upload({ v: 1, profiles: [{ slug: SLUG_C, steamid: STEAM_B, body: profileBody('Cili', 1250, { vip: true }) }] });
  clearCache();
  const first = await playersList.onRequestGet({ request: request('/api/arena/players'), env, waitUntil });
  await settle();
  const { status, data } = await jsonOf(first);
  const names = (data.players ?? []).map((p) => p.name);
  check('J1 a lista: 200, minden profil, helyezés szerint, a helyezés nélküli a végén', status === 200 && data.total === 3
    && JSON.stringify(names) === JSON.stringify(['Anna <script>alert(1)</script> "x"', 'Bence', 'Cili']), JSON.stringify(data));
  const cili = data.players?.find((p) => p.slug === SLUG_C);
  check('J2 soronként csak slug, név, ELO, helyezés, VIP (SteamID és görbe nincs)', cili && cili.vip === true && cili.rank === null && cili.elo === 1250
    && Object.keys(cili).sort().join(',') === 'elo,name,rank,slug,vip' && !JSON.stringify(data).includes(STEAM_A) && !JSON.stringify(data).includes('history'),
    JSON.stringify(cili));
  check('J3 a nem VIP-nél vip: false', data.players?.find((p) => p.slug === SLUG_B)?.vip === false);
  check('J4 5 percig gyorsítótárazva (böngésző és perem)', first.headers.get('cache-control') === 'public, max-age=300');
  await upload({ v: 1, remove: [SLUG_C], profiles: [] });
  const cached = await jsonOf(await playersList.onRequestGet({ request: request('/api/arena/players'), env, waitUntil }));
  check('J5 a peremről jön (az új adat 5 percen belül látszik)', cached.data.total === 3);
  clearCache();
  const fresh = await jsonOf(await playersList.onRequestGet({ request: request('/api/arena/players'), env, waitUntil }));
  await settle();
  check('J6 a törölt (pl. elrejtett) profil kikerül a listából', fresh.data.total === 2 && !fresh.data.players.some((p) => p.slug === SLUG_C));
  const noDb = await playersList.onRequestGet({ request: request('/api/arena/players'), env: { ...env, CARD_DB: undefined }, waitUntil });
  check('J7 adatbázis nélkül 503', noDb.status === 503);
  clearCache();
}

// --- Párbajnapló -------------------------------------------------------------------------------------------------------
section('Párbajnapló (/api/arena/duels) és a számolása (public/duel-log.js)');
{
  const duels = await load('functions/api/arena/duels.js');
  const upload = (body, extra) => duels.onRequestPost({ request: request('/api/arena/duels', bot(body, extra)), env });
  const read = async (query) => {
    const response = await duels.onRequestGet({ request: request(`/api/arena/duels?${query}`), env, waitUntil });
    await settle();
    return { ...(await jsonOf(response)), cache: response.headers.get('cache-control') };
  };
  const rows = () => Number(env.CARD_DB.raw.prepare("SELECT COUNT(*) AS n FROM site_live WHERE key LIKE 'duels:%'").get().n);
  const log = (...d) => ({ o: [['Bence', SLUG_B], ['Rejtett tag', null]], w: ['ak47', 'awp'], d });
  const TODAY = Math.floor(clock / 86_400_000);
  check('N1 kulcs nélkül 401', (await upload({ v: 1, days: [] }, { authorization: '' })).status === 401);
  const wrong = [{ slug: 'x', day: TODAY, log: log() }, { slug: SLUG_A, day: 12.5, log: log() }, { slug: SLUG_A, day: TODAY, log: { o: [], w: [] } }, { slug: SLUG_A, day: TODAY }];
  check('N2 hibás játékos, nap vagy csomag: 400, és semmi nem mentődik', (await Promise.all(wrong.map((day) => upload({ v: 1, days: [day] }))))
    .every((response) => response.status === 400) && rows() === 0);
  const saved = await jsonOf(await upload({ v: 1, days: [
    { slug: SLUG_A, day: TODAY, log: log([79_200, 1, 0, 0, 12.4], [79_100, 2, 1, 1, 3.5], [100, 0, 0, -1, null]) },
    { slug: SLUG_A, day: TODAY - 1, log: log([82_800, 3, 0, 0, 5]) },
    { slug: SLUG_B, day: TODAY, log: log([5, 1, 1, 0, 1]) },
    { slug: '9999999999', day: TODAY, log: log([5, 1, 1, 0, 1]) },
  ] }));
  check('N3 feltöltés: minden nap egy sor', saved.status === 200 && saved.data.saved === 4 && rows() === 4, JSON.stringify(saved));
  clearCache();
  const got = await read(`slug=${SLUG_A}`);
  check('N4 a játékos napjai, a legfrissebb elöl, 2 percig gyorsítótárazva', got.status === 200 && got.data.before === null
    && JSON.stringify(got.data.days.map(([day]) => day)) === JSON.stringify([TODAY, TODAY - 1]) && got.cache === 'public, max-age=120', JSON.stringify(got));
  check('N5 akinek nincs profilja, annak a naplója sem látszik; hibás kérés: 400', (await read('slug=9999999999')).status === 404
    && (await read('slug=../x')).status === 400 && (await read(`slug=${SLUG_A}&before=1`)).status === 400);
  const changedAt = () => env.CARD_DB.raw.prepare('SELECT updated_at AS at FROM site_live WHERE key = ?').get(arenaApi.duelKey(SLUG_A, TODAY - 1)).at;
  const before = changedAt();
  advance(1000);
  await upload({ v: 1, days: [{ slug: SLUG_A, day: TODAY - 1, log: log([82_800, 3, 0, 0, 5]) }] });
  check('N6 a változatlan napot nem írja újra', changedAt() === before);
  await upload({ v: 1, days: Array.from({ length: 130 }, (_, i) => ({ slug: SLUG_B, day: TODAY - i, log: log([5, 1, 1, 0, 1]) })) });
  clearCache();
  const first = await read(`slug=${SLUG_B}`);
  const second = await read(`slug=${SLUG_B}&before=${first.data.before}`);
  check('N7 120 napnál több két részletben, kimaradás és ismétlődés nélkül', first.data.days.length === 120 && second.data.days.length === 10
    && second.data.before === null && new Set([...first.data.days, ...second.data.days].map(([day]) => day)).size === 130, JSON.stringify([first.data.before, second.data.days?.length]));
  await upload({ v: 1, days: [], oldestDay: TODAY - 9 });
  check('N8 a bot naplójából kiöregedett napok törlése', rows() === 10 + 2 + 1, String(rows()));
  await profiles.onRequestPost({ request: request('/api/arena/profiles', bot({ v: 1, profiles: [], prune: true, ranks: { generatedAt: clock, total: 2, ranks: { [SLUG_A]: 1, [SLUG_B]: 2 } } })), env });
  check('N9 a teljes szinkron a profil nélküliek naplóját is törli, az élő adat és a helyezések maradnak', rows() === 10 + 2
    && Boolean(await arenaApi.readLive(env.CARD_DB, 'arena_ranks')) && Boolean(await arenaApi.readLive(env.CARD_DB, 'live')), String(rows()));

  const sandbox = { window: {}, Intl, Date, Number, Math, Array, Map, Object, String };
  vm.runInNewContext(readFileSync(path.join(root, 'public', 'duel-log.js'), 'utf8'), sandbox);
  const { unpack, filter, summarize, group } = sandbox.window.cs2hunDuels;
  const list = unpack(got.data.days);
  check('N10 kibontás: eredmény, fejlövés, fegyver, pont, ellenfél', JSON.stringify(list.map((d) => [d.won, d.hs, d.weapon, d.change, d.opponent.name, d.opponent.slug]))
    === JSON.stringify([[true, false, 'ak47', 12.4, 'Bence', SLUG_B], [false, true, 'awp', 3.5, 'Rejtett tag', null], [false, false, null, null, 'Bence', SLUG_B], [true, true, 'ak47', 5, 'Bence', SLUG_B]]),
  JSON.stringify(list));
  check('N11 a nap budapesti idő szerint vált (télen 23:00 UTC-kor)', list[2].day === list[3].day && list[0].day === list[2].day
    && unpack([[TODAY, log([82_799, 1, 0, 0, 1], [82_800, 1, 0, 0, 1])]]).map((d) => d.day).join() === '2026-11-06,2026-11-07', JSON.stringify(list.map((d) => d.day)));
  check('N12 összesítés: a vereség levonva, a nem számított külön', JSON.stringify(summarize(list)) === JSON.stringify({ count: 4, wins: 2, losses: 2, points: 13.9, off: 1 }),
    JSON.stringify(summarize(list)));
  check('N13 szűrés ellenfélre, eredményre, napra, időszakra', filter(list, { rival: SLUG_B }).length === 3 && filter(list, { result: 'win' }).length === 2
    && filter(list, { result: 'loss' }).length === 2 && filter(list, { result: 'off' }).length === 1 && filter(list, { day: '2026-11-05' }).length === 0
    && filter(list, { since: list[1].at }).length === 2 && filter(list, { until: list[1].at }).length === 2 && filter(list).length === 4);
  check('N14 az ellenfelek a párbajok száma szerint', JSON.stringify(group(list, 'rival').map((g) => [g.id, g.items.length])) === JSON.stringify([[SLUG_B, 3], ['~Rejtett tag', 1]]));
  check('N15 hibás csomagnál a jó sorok megmaradnak', unpack([[TODAY, null], [TODAY, { o: [], w: [], d: [[1, 1, 5, 0, 1]] }], [TODAY, log([1, 1, 0, 0, 1])]]).length === 1 && unpack(null).length === 0);
  clearCache();
}

// --- Megosztási kép ----------------------------------------------------------------------------------------------------
// --- Az ellenfelek elleni mérleg (rivals) és a különleges nevek -------------------------------------------------------
section('Egymás elleni mérleg a profilban, és „$” a nevekben');
{
  const decode = (text) => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const readBack = (html) => {
    try {
      return JSON.parse(decode(/<main[^>]* data-profile="([^"]*)"/.exec(html)?.[1] ?? ''));
    } catch {
      return null;
    }
  };
  const rival = (name) => ({ slug: SLUG_B, name, wins: 12, losses: 8 });
  const names = ['ca$h', 'x$"y', '$&', "a$'b", '$$', '$`', '$<b>', '$1'];
  const broken = names.filter((name) => {
    const rivals = { count: 1, top: [rival(name)], best: rival(name), worst: null, all: { [SLUG_B]: [12, 8] } };
    const html = arenaApi.renderProfilePage(template, { slug: SLUG_A, profile: profileBody(name, 500, { rivals }) });
    const parsed = readBack(html);
    const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
    return parsed?.name !== name || JSON.stringify(parsed.rivals) !== JSON.stringify(rivals) || !title.startsWith(`${name} –`);
  });
  check('M1 a név és az ellenfelek neve bármilyen jellel ép marad a lapon', broken.length === 0, broken.join(' | '));

  // A legnagyobb mérleg, amit a bot küldhet (400 ellenfél, 10 névvel), belefér a profilonkénti korlátba.
  const all = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [i.toString(16).padStart(10, '0'), [1234, 1234]]));
  const long = rival('Á'.repeat(40));
  const big = { count: 400, top: new Array(10).fill(long), best: long, worst: long, all };
  const sent = await jsonOf(await profiles.onRequestPost({
    request: request('/api/arena/profiles', bot({ v: 1, generatedAt: clock, profiles: [{ slug: SLUG_B, steamid: STEAM_B, body: profileBody('Bence', 1180, { rivals: big }) }] })),
    env,
  }));
  const kept = JSON.parse((await env.CARD_DB.prepare('SELECT body FROM arena_profiles WHERE slug = ?1').bind(SLUG_B).first())?.body ?? '{}');
  check('M2 a legnagyobb mérleg is belefér a profil korlátjába', sent.status === 200 && Object.keys(kept.rivals?.all ?? {}).length === 400,
    JSON.stringify(sent).slice(0, 300));
}

section('Megosztási kép (/api/arena/card, /og/jatekos/<slug>.jpg)');
{
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]).toString('base64');
  const send = (body) => card.onRequestPost({ request: request('/api/arena/card', bot(body)), env });
  check('K1 nem JPEG: 400', (await send({ slug: SLUG_A, version: 'v1', image: Buffer.from('<svg>').toString('base64') })).status === 400);
  check('K2 nem létező profil képe: 404', (await send({ slug: 'eeeeeeeeee', version: 'v1', image: jpeg })).status === 404);
  const ok = await jsonOf(await send({ slug: SLUG_A, version: '1300-1-abcd', image: jpeg }));
  check('K3 jó kép: mentve', ok.status === 200 && ok.data.ok);
  const list = await jsonOf(await profiles.onRequestPost({ request: request('/api/arena/profiles', bot({ v: 1, profiles: [] })), env }));
  check('K4 a bot visszakapja a képek verzióját', list.data.cards?.[SLUG_A] === '1300-1-abcd', JSON.stringify(list.data));
  clearCache();
  const html = await (await page.onRequestGet({ request: request(`/jatekos/${SLUG_A}`), params: { slug: SLUG_A }, env, waitUntil })).text();
  await settle();
  check('K5 a profiloldal a saját képet adja meg (verzióval, 1200×630)',
    html.includes(`<meta property="og:image" content="https://cs2hun.hu/og/jatekos/${SLUG_A}.jpg?v=1300-1-abcd">`)
    && html.includes('<meta property="og:image:width" content="1200">') && html.includes('<meta property="og:image:height" content="630">'));
  const image = await og.onRequestGet({ request: request(`/og/jatekos/${SLUG_A}.jpg?v=1`), params: { file: `${SLUG_A}.jpg` }, env, waitUntil });
  await settle();
  const bytes = new Uint8Array(await image.arrayBuffer());
  check('K6 a kép: image/jpeg, a feltöltött bájtok', image.status === 200 && image.headers.get('content-type') === 'image/jpeg'
    && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.length === 10);
  const none = await og.onRequestGet({ request: request(`/og/jatekos/${SLUG_B}.jpg`), params: { file: `${SLUG_B}.jpg` }, env, waitUntil });
  check('K7 kép nélküli profil: átirányítás az általános képre', none.status === 302 && none.headers.get('location') === `${ORIGIN}/img/og-1v1-10.jpg`);
  const wrong = await og.onRequestGet({ request: request('/og/jatekos/x.png'), params: { file: 'x.png' }, env, waitUntil });
  check('K8 hibás fájlnév: 404', wrong.status === 404);
}

// --- Saját fiók és a profilból kért szerkesztő ------------------------------------------------------------------------
section('Fiók (/api/account) és rangkártya-szerkesztő a profilból');
{
  await skinsApi.ensureSchema(env.CARD_DB);
  const session = async (token, steamid, name) => {
    await env.CARD_DB.prepare(
      'INSERT INTO skin_sessions (token_hash, steamid, name, avatar, created_at, expires_at) VALUES (?1, ?2, ?3, NULL, ?4, ?5)',
    ).bind(await skinsApi.sha256Hex(token), steamid, name, clock, clock + 86_400_000).run();
  };
  const tokenA = 'A'.repeat(43);
  const tokenC = 'C'.repeat(43);
  await session(tokenA, STEAM_A, 'Anna');
  await session(tokenC, '76561198000000033', 'Csaba');
  const me = (token) => account.onRequestGet({ request: request('/api/account', { headers: token ? { 'x-skins-session': token } : {} }), env });
  check('A1 belépés nélkül: 401', (await me(null)).status === 401);
  const a = await jsonOf(await me(tokenA));
  check('A2 belépve: név és a saját profil címe', a.data.ok && a.data.user.name === 'Anna' && a.data.profile?.slug === SLUG_A, JSON.stringify(a.data));
  const c = await jsonOf(await me(tokenC));
  check('A3 profil nélküli játékos: profile null', c.data.ok && c.data.profile === null);

  const ask = (token) => cardRequest.onRequestPost({ request: request('/api/card/request', { method: 'POST', headers: token ? { 'x-skins-session': token } : {} }), env });
  const status = (token, id) => cardRequest.onRequestGet({ request: request(`/api/card/request?id=${id}`, { headers: { 'x-skins-session': token } }), env });
  check('R1 belépés nélkül: 401', (await ask(null)).status === 401);
  const first = await jsonOf(await ask(tokenA));
  check('R2 kérés: azonosítót kap (a link nem jön vissza)', first.data.ok && arenaApi.REQUEST_ID_PATTERN.test(first.data.requestId) && !JSON.stringify(first.data).includes('http'));
  check('R3 két percen belül újra: 429', (await ask(tokenA)).status === 429);
  const waiting = await jsonOf(await status(tokenA, first.data.requestId));
  check('R4 állapot: pending', waiting.data.status === 'pending');
  check('R5 más fiókkal nem látszik', (await status(tokenC, first.data.requestId)).status === 404);
  const liveNow = await jsonOf(await live.onRequestPost({ request: request('/api/live', bot({ v: 1, generatedAt: clock, stats: {}, arena: null, feed: [] })), env }));
  check('R6 az élő adat válasza jelzi a függő kérést', liveNow.data.cardRequests === 1);

  // A szerkesztő saját táblái (élesben a migrations/0001–0002 hozta létre).
  for (const file of ['0001_card_editor.sql', '0002_card_one_pending_order.sql']) {
    env.CARD_DB.raw.exec(readFileSync(path.join(root, 'migrations', file), 'utf8'));
  }
  let polled = null;
  try {
    polled = await jsonOf(await poll.onRequestPost({ request: request('/api/card/poll', bot('{}')), env }));
  } catch (error) {
    polled = { error: String(error) };
  }
  check('R7 a bot lekérdezésében ott a kérés a SteamID-vel', polled?.data?.requests?.length === 1 && polled.data.requests[0].steamid === STEAM_A, JSON.stringify(polled));
  const result = (body, auth = true) => requestResult.onRequestPost({ request: request('/api/card/request-result', auth ? bot(body) : { method: 'POST', body: JSON.stringify(body) }), env });
  check('R8 eredmény kulcs nélkül: 401', (await result({ requestId: first.data.requestId, status: 'sent' }, false)).status === 401);
  check('R9 eredmény hibás állapottal: 400', (await result({ requestId: first.data.requestId, status: 'pending' })).status === 400);
  check('R10 eredmény: elküldve', (await result({ requestId: first.data.requestId, status: 'sent' })).status === 200);
  const sent = await jsonOf(await status(tokenA, first.data.requestId));
  check('R11 a böngésző a „sent” állapotot látja', sent.data.status === 'sent');
  await result({ requestId: first.data.requestId, status: 'error' });
  check('R12 a kész kérés állapota már nem írható át', (await jsonOf(await status(tokenA, first.data.requestId))).data.status === 'sent');
  const second = await jsonOf(await ask(tokenC));
  advance(11 * 60_000);
  check('R13 a bot 10 percig nem válaszolt: expired', (await jsonOf(await status(tokenC, second.data.requestId))).data.status === 'expired');
  check('R14 két perc után újra kérhet', (await jsonOf(await ask(tokenA))).data.ok === true);
}

// --- Törlés -------------------------------------------------------------------------------------------------------------
section('Profil törlése (remove, prune)');
{
  const upload = (body) => profiles.onRequestPost({ request: request('/api/arena/profiles', bot(body)), env });
  await upload({ v: 1, remove: [SLUG_A], profiles: [] });
  clearCache();
  const gone = await page.onRequestGet({ request: request(`/jatekos/${SLUG_A}`), params: { slug: SLUG_A }, env, waitUntil });
  const image = await env.CARD_DB.prepare('SELECT 1 AS x FROM arena_cards WHERE slug = ?1').bind(SLUG_A).first();
  check('D1 a törölt (pl. elrejtett) profil oldala 404, a képe is törlődik', gone.status === 404 && !image);
  await upload({ v: 1, profiles: [{ slug: SLUG_A, steamid: STEAM_A, body: profileBody('Anna', 1310) }] });
  await upload({ v: 1, ranks: { generatedAt: clock, total: 1, ranks: { [SLUG_A]: 1 } }, profiles: [], prune: true });
  const left = (await env.CARD_DB.prepare('SELECT slug FROM arena_profiles ORDER BY slug').all()).results.map((row) => row.slug);
  check('D2 teljes szinkron végén a listában nem szereplő profil törlődik', left.length === 1 && left[0] === SLUG_A, JSON.stringify(left));
}

// --- Discord-kattintások ---------------------------------------------------------------------------------------------
section('Discord-kattintások (/discord?src=…, /api/discord-clicks)');
{
  kvSnapshot = JSON.stringify({ v: 1, guild: { inviteUrl: 'https://discord.gg/cs2hun' } });
  const click = async (query) => {
    const response = await discord.onRequestGet({ request: request(`/discord${query}`), env, waitUntil });
    await settle();
    return response;
  };
  clearCache();
  const first = await click('?src=home-nav');
  check('C1 az átirányítás a meghívóra megy, nem gyorsítótárazva', first.status === 302 && first.headers.get('location') === 'https://discord.gg/cs2hun'
    && first.headers.get('cache-control') === 'no-store');
  await click('?src=home-nav');
  await click('?src=1v1-footer');
  await click('?src=<script>');
  await click('');
  const report = (auth = true) => clicks.onRequestGet({ request: request('/api/discord-clicks?days=7', auth ? { headers: { authorization: `Bearer ${TOKEN}` } } : {}), env });
  check('C2 a jelentés kulcs nélkül: 401', (await report(false)).status === 401);
  const data = await jsonOf(await report());
  const bySource = Object.fromEntries(data.data.rows.map((row) => [row.source, row.count]));
  check('C3 forrásonként számol (hibás forrás: other, forrás nélkül: direct)', bySource['home-nav'] === 2 && bySource['1v1-footer'] === 1
    && bySource.other === 1 && bySource.direct === 1, JSON.stringify(data.data));
  check('C4 a nap magyar idő szerint', data.data.to === arenaApi.budapestDay(clock) && /^\d{4}-\d{2}-\d{2}$/.test(data.data.from));
  const html = ['index.html', '1v1.html', 'kozosseg.html', 'jatekos.html'].map((file) => readFileSync(path.join(root, 'public', file), 'utf8')).join('\n');
  const sources = [...html.matchAll(/href="\/discord\?src=([^"]+)"/g)].map((match) => match[1]);
  check('C5 az oldalak Discord-linkjei mind érvényes forrásnevet kapnak', sources.length >= 8 && sources.every((source) => arenaApi.clickSource(source) === source)
    && !/href="\/discord"/.test(html), sources.join(', '));
}

// --- Steam-belépés visszatérési címe ---------------------------------------------------------------------------------------
section('Steam-belépés visszatérési címe (to)');
{
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target === 'https://steamcommunity.com/openid/login' && init.method === 'POST') return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
    if (/^https:\/\/steamcommunity\.com\/profiles\/\d+\/\?xml=1$/.test(target)) return new Response('<profile><steamID>Anna</steamID></profile>');
    throw new Error(`váratlan hálózati kérés: ${target}`);
  };
  const state = 'Ab3_dEf-GhIjKlMnOp12';
  const redirect = login.onRequestGet({ request: request(`/api/skins/login?state=${state}&to=${encodeURIComponent(`/jatekos/${SLUG_A}`)}`) });
  const returnTo = new URL(redirect.headers.get('location')).searchParams.get('openid.return_to');
  check('T1 a visszatérési címben ott a profil útvonala', returnTo === `${ORIGIN}/api/skins/callback?state=${state}&to=${encodeURIComponent(`/jatekos/${SLUG_A}`)}`, returnTo);
  const evil = login.onRequestGet({ request: request(`/api/skins/login?state=${state}&to=${encodeURIComponent('https://evil.example/')}`) });
  const evilReturn = new URL(evil.headers.get('location')).searchParams.get('openid.return_to');
  check('T2 idegen cím: figyelmen kívül marad', evilReturn === `${ORIGIN}/api/skins/callback?state=${state}`, evilReturn);
  const to = `/jatekos/${SLUG_A}`;
  const params = new URLSearchParams({
    state, to,
    'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${STEAM_A}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${STEAM_A}`,
    'openid.return_to': `${ORIGIN}/api/skins/callback?state=${state}&to=${encodeURIComponent(to)}`,
    'openid.response_nonce': `${new Date(clock).toISOString().slice(0, 19)}Zabc`,
    'openid.assoc_handle': '1', 'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'alairas',
  });
  const back = await callback.onRequestGet({ request: request(`/api/skins/callback?${params}`), env });
  const location = back.headers.get('location') ?? '';
  check('T3 sikeres belépés után vissza a profilra, a kulcs a # után', location.startsWith(`${ORIGIN}${to}#login=`) && location.includes(`state=${state}`), location);
  params.set('to', '/admin');
  params.set('openid.return_to', `${ORIGIN}/api/skins/callback?state=${state}&to=${encodeURIComponent('/admin')}`);
  const odd = await callback.onRequestGet({ request: request(`/api/skins/callback?${params}`), env });
  check('T4 nem engedélyezett visszatérési útvonal: a skinoldalra megy', (odd.headers.get('location') ?? '').startsWith(`${ORIGIN}/skins#`), odd.headers.get('location'));
}

// --- Egy játékos adatainak törlése (/api/arena/erase; a tulajdonos kérése, 2026-12-16) -------------------------------
section('Egy játékos adatainak törlése (/api/arena/erase)');
{
  const erase = await load('functions/api/arena/erase.js');
  const linkApi = await load('lib/linkApi.js');
  const db = env.CARD_DB;
  await arenaApi.ensureArenaSchema(db);
  await skinsApi.ensureSchema(db);
  await linkApi.ensureLinkSchema(db);
  const ERASED = '76561198000000099';
  const KEPT = '76561198000000098';
  const SLUG_E = 'eeeeee0099';
  const SLUG_K = 'eeeeee0098';
  for (const [steamid, slug] of [[ERASED, SLUG_E], [KEPT, SLUG_K]]) {
    db.raw.prepare('INSERT INTO skin_selections (steamid, loadout, updated_at) VALUES (?, ?, ?)').run(steamid, '{"weapons":{}}', clock);
    db.raw.prepare('INSERT INTO skin_sessions (token_hash, steamid, name, avatar, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`h-${steamid}`, steamid, 'Név', null, clock, clock + 86_400_000);
    db.raw.prepare('INSERT INTO arena_profiles (slug, steamid, body, updated_at) VALUES (?, ?, ?, ?)').run(slug, steamid, '{}', clock);
    db.raw.prepare('INSERT INTO arena_cards (slug, version, image, updated_at) VALUES (?, ?, ?, ?)').run(slug, 'v1', 'kep', clock);
    for (const day of [20_800, 20_801]) {
      db.raw.prepare('INSERT INTO site_live (key, body, updated_at) VALUES (?, ?, ?)').run(arenaApi.duelKey(slug, day), '{"o":[],"w":[],"d":[]}', clock);
    }
    db.raw.prepare('INSERT INTO card_requests (request_id, steamid, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(`r-${steamid}`, steamid, 'sent', clock, clock);
    db.raw.prepare(`INSERT INTO steam_link_sessions (code_hash, user_id, discord_name, status, steamid, created_at, updated_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(`c-${steamid}`, '123456789012345678', 'Tag', 'linked', steamid, clock, clock, clock + 60_000);
  }
  const count = (table, steamid) => Number(db.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE steamid = ?`).get(steamid).n);
  const cardCount = (slug) => Number(db.raw.prepare('SELECT COUNT(*) AS n FROM arena_cards WHERE slug = ?').get(slug).n);
  const duelCount = (slug) => Number(db.raw.prepare('SELECT COUNT(*) AS n FROM site_live WHERE key LIKE ?').get(`duels:${slug}:%`).n);
  const send = (body, extra) => erase.onRequestPost({ request: request('/api/arena/erase', bot(body, extra)), env });

  const noAuth = await erase.onRequestPost({ request: request('/api/arena/erase', { method: 'POST', body: JSON.stringify({ v: 1, steamid: ERASED }) }), env });
  check('E1 kulcs nélkül 401, és semmi nem törlődik', noAuth.status === 401 && count('skin_selections', ERASED) === 1, noAuth.status);
  const wrong = await send({ v: 1, steamid: ERASED }, { authorization: 'Bearer rossz' });
  check('E2 rossz kulccsal 401', wrong.status === 401, wrong.status);
  const bad = await jsonOf(await send({ v: 1, steamid: 'nem-steam' }));
  check('E3 érvénytelen SteamID: 400', bad.status === 400 && bad.data.error === 'invalid_request', JSON.stringify(bad));
  const ok = await jsonOf(await send({ v: 1, steamid: ERASED }));
  check('E4 sikeres törlés, a számok egyenként', ok.status === 200 && ok.data.ok
    && JSON.stringify(ok.data.removed) === JSON.stringify({ selections: 1, sessions: 1, profiles: 1, cards: 1, duels: 2, cardRequests: 1, linkSessions: 1 }),
  JSON.stringify(ok));
  const tables = ['skin_selections', 'skin_sessions', 'arena_profiles', 'card_requests', 'steam_link_sessions'];
  check('E5 a törölt játékosnak sehol nincs sora (kép sem)', tables.every((table) => count(table, ERASED) === 0) && cardCount(SLUG_E) === 0 && duelCount(SLUG_E) === 0,
    tables.map((table) => `${table}=${count(table, ERASED)}`).join(', '));
  check('E6 a másik játékos minden sora megvan', tables.every((table) => count(table, KEPT) === 1) && cardCount(SLUG_K) === 1 && duelCount(SLUG_K) === 2,
    tables.map((table) => `${table}=${count(table, KEPT)}`).join(', '));
  const again = await jsonOf(await send({ v: 1, steamid: ERASED }));
  check('E7 másodszor: rendben, nincs mit törölni', again.status === 200 && Object.values(again.data.removed).every((n) => n === 0), JSON.stringify(again));
}

// --- „Mikor érdemes jönni?” (public/arena-rhythm.js) ---------------------------------------------------------------
section('Heti ritmus: a számolás és a mondatok');
{
  const sandbox = { window: {}, document: { querySelector: () => null }, Intl, Number, Math, Array, Object, String };
  vm.runInNewContext(readFileSync(path.join(root, 'public', 'arena-rhythm.js'), 'utf8'), sandbox);
  const rhythm = sandbox.window.cs2hunRhythm;
  // Kamu hét: minden este 18–22 között 5 játékos (tizedekben 50), 17-kor 2, szombaton 20–2 óra között 9, máskor senki.
  const week = () => Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h >= 18 && h < 22 ? 50 : h === 17 ? 20 : 0)));
  const days = week();
  for (const h of [20, 21, 22, 23]) days[5][h] = 90;
  for (const h of [0, 1]) days[6][h] = 90;
  const hours = rhythm.flatten({ days });
  const SAT = 5 * 24;

  check('R1 hibás, hiányzó vagy üres adatnál nincs blokk', [null, undefined, {}, { days: [] }, { days: days.slice(1) },
    { days: days.map((row) => row.slice(1)) }, { days: days.map((row) => row.map(() => 'x')) }, { days: days.map((row) => row.map(() => 0)) }]
    .every((value) => rhythm.flatten(value) === null));
  check('R2 a budapesti óra: télen UTC+1, nyáron UTC+2, éjfélkor már az új nap',
    rhythm.slotOf(Date.UTC(2026, 11, 22, 17, 30)) === 24 + 18 && rhythm.slotOf(Date.UTC(2026, 6, 6, 17, 30)) === 19
      && rhythm.slotOf(Date.UTC(2026, 11, 20, 23, 0)) === 0 && rhythm.slotOf(Date.UTC(2026, 11, 20, 22, 59)) === 167);
  const top = rhythm.busiest(hours);
  check('R3 a hét csúcsa éjfélen át: szombat 20 – vasárnap 2 óra', top.start === SAT + 20 && top.end === SAT + 26 && top.average === 90, JSON.stringify(top));
  check('R4 idősáv szöveggel', rhythm.between(18, 22) === '18 és 22 óra között' && rhythm.between(20, 24) === '20 óra és éjfél között'
    && rhythm.between(24, 26) === 'éjfél és 2 óra között' && rhythm.between(SAT + 20, SAT + 26) === '20 és 2 óra között');
  const hints = {
    'kedd 10': [24 + 10, 'Ma 18 és 22 óra között szoktak a legtöbben játszani.'],
    'kedd 23': [24 + 23, 'Holnap 18 és 22 óra között szoktak a legtöbben játszani.'],
    'kedd 19': [24 + 19, 'Ilyenkor szoktak a legtöbben játszani, 22 óráig.'],
    'szombat 12': [SAT + 12, 'Ma 20 és 2 óra között szoktak a legtöbben játszani.'],
    'szombat 21': [SAT + 21, 'Ilyenkor szoktak a legtöbben játszani, 2 óráig.'],
  };
  const wrong = Object.entries(hints).filter(([, [slot, expected]]) => rhythm.hintText(hours, slot) !== expected)
    .map(([name, [slot, expected]]) => `${name}: „${rhythm.hintText(hours, slot)}” helyett „${expected}”`);
  check('R5 az üres aréna mondata: ma, holnap, ilyenkor', wrong.length === 0, wrong.join('\n'));
  const midnight = rhythm.flatten({ days: week().map((row) => row.map((_, h) => (h >= 21 ? 40 : 0))) });
  check('R6 éjfélig tartó sáv', rhythm.hintText(midnight, 22) === 'Ilyenkor szoktak a legtöbben játszani, éjfélig.'
    && rhythm.hintText(midnight, 5) === 'Ma 21 óra és éjfél között szoktak a legtöbben játszani.', rhythm.hintText(midnight, 22));
  const quiet = rhythm.flatten({ days: week().map((row) => row.map((_, h) => (h === 20 ? 7 : 0))) });
  check('R7 egynél kevesebb játékosos átlagnál nem ígér forgalmat', rhythm.hintText(quiet, 10) === null && rhythm.busiest(quiet) === null);
  const slot = rhythm.slotText(rhythm.flatten({ days: week().map((row) => row.map((_, h) => (h === 20 ? 25 : h === 21 ? 124 : 0))) }), SAT + 20);
  check('R8 egy óra felirata', slot.when === 'Szombat 20–21 óra' && slot.what === 'átlagosan 2,5 játékos'
    && rhythm.slotText(hours, 5).what === 'nem szoktak játszani', JSON.stringify(slot));
}

console.log(`\n${passed} sikeres, ${failed} hibás próba.`);
process.exit(failed ? 1 : 0);
