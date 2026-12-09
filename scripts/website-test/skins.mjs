// A weboldali skinválasztó (/skins) végpontjainak próbája kamu adatokkal: memóriás SQLite (a D1 helyett), kamu Steam
// (a belépés ellenőrzése és a profil), virtuális óra. Hálózat nincs. Futtatás a tároló gyökeréből:
//   node scripts/website-test/skins.mjs
//
// Végigjárja: a Steam-belépés (átirányítás, megszakítás, hamis és igazolt válasz, a kulcs csak lenyomatként tárolva,
// legfeljebb 5 eszköz), a /api/skins/me olvasás-mentés-kilépés (hibás és túl nagy választás, túl gyors mentés,
// lejárt belépés), a játékszervernek szóló /api/skins/loadouts, és hogy a katalógus minden eleme menthető.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'website');
const login = await import(path.join(root, 'functions/api/skins/login.js'));
const callback = await import(path.join(root, 'functions/api/skins/callback.js'));
const me = await import(path.join(root, 'functions/api/skins/me.js'));
const loadouts = await import(path.join(root, 'functions/api/skins/loadouts.js'));
const { parseLoadout, sha256Hex } = await import(path.join(root, 'lib/skinsApi.js'));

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

// --- Kamu D1 (a Cloudflare D1 felülete, amennyit a függvények használnak) ------------------------------------------
class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.rawSql = sql;
    // A D1 a ?1, ?2 … számozott paramétereket ismeri; ugyanaz a szám többször is szerepelhet.
    this.sql = sql.replace(/\?(\d+)/g, '?');
    this.order = [...sql.matchAll(/\?(\d+)/g)].map((match) => Number(match[1]) - 1);
    this.params = params;
  }
  bind(...params) {
    return new Statement(this.db, this.rawSql, params);
  }
  values() { return this.order.length ? this.order.map((i) => this.params[i]) : this.params; }
  first() { return Promise.resolve(this.db.raw.prepare(this.sql).get(...this.values()) ?? null); }
  all() { return Promise.resolve({ results: this.db.raw.prepare(this.sql).all(...this.values()) }); }
  run() {
    const info = this.db.raw.prepare(this.sql).run(...this.values());
    return Promise.resolve({ meta: { changes: Number(info.changes) } });
  }
  execute() {
    return /^\s*select/i.test(this.sql) ? this.all() : this.run();
  }
}
class FakeD1 {
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.statements = 0;
  }
  prepare(sql) {
    this.statements += 1;
    return new Statement(this, sql);
  }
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

// --- Virtuális óra és kamu Steam --------------------------------------------------------------------------------
let clock = Date.UTC(2026, 9, 28, 10, 0, 0);
Date.now = () => clock;
const advance = (ms) => { clock += ms; };

const STEAM_ID = '76561198000000001';
const OTHER_ID = '76561198000000002';
const steam = { valid: true, profile: 'ok', checks: [] };
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target === 'https://steamcommunity.com/openid/login' && init.method === 'POST') {
    const body = new URLSearchParams(String(init.body));
    steam.checks.push(body);
    const ok = steam.valid && body.get('openid.mode') === 'check_authentication' && body.get('openid.sig') === 'alairas';
    return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${ok}\n`);
  }
  const profile = /^https:\/\/steamcommunity\.com\/profiles\/(\d+)\/\?xml=1$/.exec(target);
  if (profile) {
    if (steam.profile === 'timeout') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return new Response(`<?xml version="1.0"?><profile><steamID64>${profile[1]}</steamID64><steamID><![CDATA[Rupa <b>\u0007]]></steamID>`
      + '<avatarMedium><![CDATA[https://avatars.fastly.steamstatic.com/c5d56249ee5d28a07db4ac9f7f60af961fab5426_medium.jpg]]></avatarMedium></profile>');
  }
  throw new Error(`váratlan hálózati kérés: ${target}`);
};

const ORIGIN = 'https://cs2hun.hu';
const env = { CARD_DB: new FakeD1() };
const request = (pathname, init = {}) => new Request(`${ORIGIN}${pathname}`, init);
const location = (response) => response.headers.get('location') ?? '';
const fragment = (response) => new URLSearchParams(location(response).split('#')[1] ?? '');

function steamReturn(state, overrides = {}) {
  const params = new URLSearchParams({
    state,
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${STEAM_ID}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${STEAM_ID}`,
    'openid.return_to': `${ORIGIN}/api/skins/callback?state=${state}`,
    'openid.response_nonce': `${new Date(clock).toISOString().slice(0, 19)}Zabc`,
    'openid.assoc_handle': '1234567890',
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'alairas',
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return callback.onRequestGet({ request: request(`/api/skins/callback?${params}`), env });
}

async function signIn(steamid = STEAM_ID) {
  const state = `allapot${'x'.repeat(12)}${steamid.slice(-2)}`;
  const response = await steamReturn(state, {
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${steamid}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${steamid}`,
  });
  return fragment(response).get('login');
}

const call = async (handler, method, token, body) => {
  const headers = token ? { 'x-skins-session': token } : {};
  const init = { method, headers };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const response = await handler({ request: request('/api/skins/me', init), env });
  return { status: response.status, data: await response.json() };
};

// --- Belépés ------------------------------------------------------------------------------------------------------
section('Steam-belépés');
{
  const bad = login.onRequestGet({ request: request('/api/skins/login?state=rossz') });
  check('L1 rossz state: vissza a skinoldalra hibával, Steam nélkül', bad.status === 302 && location(bad) === `${ORIGIN}/skins#error=state`, location(bad));
  const state = 'Ab3_dEf-GhIjKlMnOp12';
  const ok = login.onRequestGet({ request: request(`/api/skins/login?state=${state}`) });
  const target = new URL(location(ok));
  check('L2 átirányítás a Steam OpenID-re, a visszatérési cím a saját oldal a state-tel',
    ok.status === 302 && target.origin === 'https://steamcommunity.com' && target.pathname === '/openid/login'
    && target.searchParams.get('openid.mode') === 'checkid_setup' && target.searchParams.get('openid.realm') === ORIGIN
    && target.searchParams.get('openid.return_to') === `${ORIGIN}/api/skins/callback?state=${state}`, location(ok));

  const cancel = await steamReturn(state, { 'openid.mode': 'cancel' });
  check('L3 megszakított belépés: hibaüzenet, nincs munkamenet', fragment(cancel).get('error') === 'cancel');
  const forged = await steamReturn(state, { 'openid.claimed_id': 'https://evil.example/openid/id/76561198000000001' });
  check('L4 idegen azonosító (nem a Steamé): elutasítva, a Steamet meg sem kérdezzük', fragment(forged).get('error') === 'login' && steam.checks.length === 0);
  const otherReturn = await steamReturn(state, { 'openid.return_to': `${ORIGIN}/api/skins/callback?state=masikallapot123456` });
  check('L5 más state-re szóló válasz: elutasítva', fragment(otherReturn).get('error') === 'login');
  const mismatch = await steamReturn(state, { 'openid.identity': `https://steamcommunity.com/openid/id/${OTHER_ID}` });
  check('L6 eltérő identity és claimed_id: elutasítva', fragment(mismatch).get('error') === 'login');
  const unsigned = await steamReturn(state, { 'openid.signed': 'signed,op_endpoint,identity,return_to,response_nonce,assoc_handle' });
  check('L6b a Steam nem írta alá az azonosítót (claimed_id): elutasítva, a Steamet meg sem kérdezzük',
    fragment(unsigned).get('error') === 'login' && steam.checks.length === 0);
  const old = await steamReturn(state, { 'openid.response_nonce': `${new Date(clock - 6 * 60_000).toISOString().slice(0, 19)}Zregi` });
  const noNonce = await steamReturn(state, { 'openid.response_nonce': 'nincs-ido' });
  check('L6c 5 percnél régebbi (vagy idő nélküli) Steam-válasz: lejárt, nem lép be (kiszivárgott link)',
    fragment(old).get('error') === 'expired' && fragment(noNonce).get('error') === 'expired' && steam.checks.length === 0);
  const badSig = await steamReturn(state, { 'openid.sig': 'hamis' });
  check('L7 a Steam nem igazolja (hamis aláírás): elutasítva', fragment(badSig).get('error') === 'steam' && steam.checks.at(-1)?.get('openid.mode') === 'check_authentication');

  const good = await steamReturn(state);
  const token = fragment(good).get('login');
  check('L8 igazolt belépés: kulcs és a state a # után (nem a címben), Referer nélkül', /^[A-Za-z0-9_-]{43}$/.test(token ?? '')
    && fragment(good).get('state') === state && location(good).startsWith(`${ORIGIN}/skins#`) && good.headers.get('referrer-policy') === 'no-referrer', location(good));
  const rows = env.CARD_DB.raw.prepare('SELECT * FROM skin_sessions').all();
  check('L9 a kulcs csak SHA-256 lenyomatként tárolva, a név a profilból (vezérlőkarakter nélkül), a kép a Steam CDN-ről',
    rows.length === 1 && rows[0].token_hash === await sha256Hex(token) && !JSON.stringify(rows).includes(token)
    && rows[0].steamid === STEAM_ID && rows[0].name === 'Rupa <b>' && rows[0].avatar === 'c5d56249ee5d28a07db4ac9f7f60af961fab5426'
    && rows[0].expires_at === clock + 30 * 24 * 3600_000, JSON.stringify(rows));

  steam.profile = 'timeout';
  const slowProfile = await steamReturn(state);
  const slowRow = env.CARD_DB.raw.prepare('SELECT name, avatar FROM skin_sessions WHERE token_hash = ?').get(await sha256Hex(fragment(slowProfile).get('login')));
  check('L10 a Steam-profil nem válaszol: belép, név és kép nélkül', slowRow && slowRow.name === null && slowRow.avatar === null, JSON.stringify(slowRow));
  steam.profile = 'ok';

  for (let i = 0; i < 6; i += 1) {
    advance(1000);
    await steamReturn(state);
  }
  const count = env.CARD_DB.raw.prepare('SELECT COUNT(*) AS n FROM skin_sessions WHERE steamid = ?').get(STEAM_ID).n;
  check('L11 egy játékosnak legfeljebb 5 élő belépése (a legrégebbiek törlődnek)', count === 5, count);
}

// --- Saját adatok, mentés -------------------------------------------------------------------------------------------
section('/api/skins/me');
{
  const token = await signIn();
  const anonymous = await call(me.onRequestGet, 'GET', null);
  check('M1 kulcs nélkül: 401', anonymous.status === 401 && anonymous.data.error === 'unauthorized');
  const wrong = await call(me.onRequestGet, 'GET', 'x'.repeat(43));
  check('M2 ismeretlen kulccsal: 401', wrong.status === 401);
  const fresh = await call(me.onRequestGet, 'GET', token);
  check('M3 belépve: SteamID, név, profilkép, üres választás', fresh.status === 200 && fresh.data.user.steamid === STEAM_ID
    && fresh.data.user.avatar === 'https://avatars.fastly.steamstatic.com/c5d56249ee5d28a07db4ac9f7f60af961fab5426_medium.jpg'
    && JSON.stringify(fresh.data.loadout) === '{"t":{},"ct":{}}' && fresh.data.updatedAt === null, JSON.stringify(fresh.data));

  const loadout = {
    t: { skins: { 7: { p: 1449, w: 0.0123456789, s: 661, st: true }, 507: { p: 38, w: 0.01, s: 0, st: false }, 5032: { p: 10010, w: 0.2, s: 3, st: false } },
      knife: 'weapon_knife_karambit', glove: 5032, agent: 'tm_professional/tm_professional_varf5', music: 3, pin: 875 },
    ct: { skins: { 16: { p: 0, w: 0.01, s: 0, st: false } }, knife: 'weapon_knife', glove: 0, agent: '' },
  };
  const savedResult = await call(me.onRequestPut, 'PUT', token, { loadout });
  check('M4 mentés: rendben, a kopás 6 tizedesre kerekítve', savedResult.status === 200 && savedResult.data.updatedAt === clock
    && savedResult.data.loadout.t.skins['7'].w === 0.012346, JSON.stringify(savedResult.data));
  const reread = await call(me.onRequestGet, 'GET', token);
  check('M5 visszaolvasva ugyanaz', JSON.stringify(reread.data.loadout) === JSON.stringify(savedResult.data.loadout) && reread.data.updatedAt === clock);

  const tooFast = await call(me.onRequestPut, 'PUT', token, { loadout: { t: {}, ct: {} } });
  check('M6 2 mp-en belüli újabb mentés: 429, az előző marad', tooFast.status === 429
    && JSON.stringify((await call(me.onRequestGet, 'GET', token)).data.loadout) === JSON.stringify(savedResult.data.loadout));
  advance(2500);

  const invalid = [
    ['ismeretlen oldal', { t: {}, ct: {}, spec: {} }],
    ['nem objektum', []],
    ['kopás 1 fölött', { t: { skins: { 7: { p: 1, w: 1.5, s: 0, st: false } } } }],
    ['negatív minta', { t: { skins: { 7: { p: 1, w: 0.1, s: -1, st: false } } } }],
    ['tört festés', { t: { skins: { 7: { p: 1.5, w: 0.1, s: 0, st: false } } } }],
    ['szöveg StatTrak', { t: { skins: { 7: { p: 1, w: 0.1, s: 0, st: 'igen' } } } }],
    ['0-s fegyverazonosító', { t: { skins: { 0: { p: 1, w: 0.1, s: 0, st: false } } } }],
    ['túl nagy fegyverazonosító', { t: { skins: { 70000: { p: 1, w: 0.1, s: 0, st: false } } } }],
    ['nem kés', { t: { knife: 'weapon_ak47' } }],
    ['SQL-szerű ügynök', { ct: { agent: "x'; DROP TABLE wp_player_agents; --" } }],
    ['negatív kesztyű', { t: { glove: -1 } }],
    ['túl sok fegyver', { t: { skins: Object.fromEntries(Array.from({ length: 121 }, (_, i) => [String(i + 1), { p: 1, w: 0.1, s: 0, st: false }])) } }],
  ];
  const statuses = [];
  for (const [, bad] of invalid) statuses.push((await call(me.onRequestPut, 'PUT', token, { loadout: bad })).status);
  check('M7 hibás választás: mind 400, semmi nem íródik', statuses.every((status) => status === 400)
    && JSON.stringify((await call(me.onRequestGet, 'GET', token)).data.loadout) === JSON.stringify(savedResult.data.loadout), JSON.stringify(statuses));
  const huge = await call(me.onRequestPut, 'PUT', token, `{"loadout":{"t":{},"ct":{}},"pad":"${'x'.repeat(60 * 1024)}"}`);
  check('M8 túl nagy kérés: 400 (too_large)', huge.status === 400 && huge.data.error === 'too_large', JSON.stringify(huge.data));
  const brokenJson = await call(me.onRequestPut, 'PUT', token, '{"loadout":');
  check('M9 hibás JSON: 400', brokenJson.status === 400 && brokenJson.data.error === 'invalid_json');

  const other = await signIn(OTHER_ID);
  await call(me.onRequestPut, 'PUT', other, { loadout: { t: { music: 5 }, ct: { music: 5 } } });
  check('M10 a másik játékos mentése nem érinti az elsőét',
    JSON.stringify((await call(me.onRequestGet, 'GET', token)).data.loadout) === JSON.stringify(savedResult.data.loadout)
    && (await call(me.onRequestGet, 'GET', other)).data.loadout.t.music === 5);

  const out = await call(me.onRequestDelete, 'DELETE', token);
  const after = await call(me.onRequestGet, 'GET', token);
  check('M11 kilépés: a kulcs érvénytelen, a választás megmarad', out.status === 200 && after.status === 401
    && env.CARD_DB.raw.prepare('SELECT COUNT(*) AS n FROM skin_selections WHERE steamid = ?').get(STEAM_ID).n === 1);

  advance(31 * 24 * 3600_000);
  const expired = await call(me.onRequestGet, 'GET', other);
  check('M12 30 nap után a belépés lejár', expired.status === 401);
}

// --- A játékszerver lekérdezése --------------------------------------------------------------------------------
section('/api/skins/loadouts (a CS2HUN plugin kérdezi)');
{
  const ask = async (ids) => {
    const response = await loadouts.onRequestGet({ request: request(`/api/skins/loadouts?ids=${ids}`), env });
    return { status: response.status, data: await response.json() };
  };
  const both = await ask(`${STEAM_ID},${OTHER_ID},76561198000000003,${STEAM_ID}`);
  const ids = both.data.players?.map((player) => player.steamid).sort().join();
  check('S1 a kért játékosok mentett választása (ismétlés és mentés nélküli játékos nélkül), időbélyeggel',
    both.status === 200 && ids === [STEAM_ID, OTHER_ID].sort().join() && both.data.players.every((player) => Number.isInteger(player.updatedAt) && player.loadout.t),
    JSON.stringify(both.data).slice(0, 400));
  const statuses = [];
  for (const bad of ['', 'abc', '1234567890', `${STEAM_ID},x`, Array.from({ length: 65 }, (_, i) => `765611977${String(i).padStart(8, '0')}`).join(',')]) {
    statuses.push((await ask(bad)).status);
  }
  check('S2 hibás vagy 64-nél több azonosító: 400', statuses.every((status) => status === 400), JSON.stringify(statuses));
  const full = await ask(Array.from({ length: 64 }, (_, i) => `765611977${String(i).padStart(8, '0')}`).join(','));
  check('S3 64 azonosító (teljes szerver) még mehet', full.status === 200 && full.data.players.length === 0, JSON.stringify(full));
}

// --- A katalógus és a séma -------------------------------------------------------------------------------------
section('Katalógus és séma');
{
  const catalog = JSON.parse(readFileSync(path.join(root, 'public/skin-data/catalog.json'), 'utf8'));
  const sideFrom = (team) => {
    const side = { skins: {} };
    for (const weapon of [...catalog.groups.flatMap((group) => group.weapons), ...catalog.knives]) {
      side.skins[weapon.d] = { p: weapon.skins.at(-1)[0], w: 1, s: 1000, st: true };
    }
    for (const glove of catalog.gloves) side.skins[glove.d] = { p: glove.skins[0][0], w: 0, s: 0, st: false };
    side.knife = catalog.knives.at(-1).n;
    side.glove = catalog.gloves.at(-1).d;
    side.agent = catalog.agents[team].at(-1)[0];
    // A katalógusban 2026-12-10 óta nincs zenekészlet (az 1v1-ben nem hallani); a szerver API így is elfogadja.
    side.music = 1;
    side.pin = catalog.pins.at(-1)[0];
    return side;
  };
  const everything = { t: sideFrom('t'), ct: sideFrom('ct') };
  check('K1 a teljes katalógus (minden fegyver, kés, kesztyű egyszerre) menthető választás', parseLoadout(everything) !== null
    && JSON.stringify(everything).length < 48 * 1024, JSON.stringify(everything).length);
  const knivesOk = catalog.knives.every((knife) => parseLoadout({ t: { knife: knife.n } }));
  const agentsOk = [...catalog.agents.t, ...catalog.agents.ct].every((agent) => parseLoadout({ t: { agent: agent[0] } }));
  check('K2 minden kés és ügynök neve átmegy a szerver ellenőrzésén', knivesOk && agentsOk);
  // Csak az aréna fegyverei (2026-12-10): AK-47 7, M4A4 16, M4A1-S 60, AWP 9, SSG 08 40, USP-S 61, Glock-18 4,
  // Desert Eagle 1, R8 64; Zeus, Negev, Nova stb. nincs, és zenekészlet sincs.
  const defs = catalog.groups.flatMap((group) => group.weapons.map((weapon) => weapon.d)).sort((x, y) => x - y);
  check('K0 a katalógusban pontosan az aréna 9 fegyvere van, zenekészlet nélkül',
    JSON.stringify(defs) === JSON.stringify([1, 4, 7, 9, 16, 40, 60, 61, 64]) && !('music' in catalog), JSON.stringify(defs));
  const images = [...catalog.groups.flatMap((group) => group.weapons), ...catalog.knives].every((weapon) => weapon.img && weapon.skins.every((skin) => skin[2]));
  check('K3 minden fegyvernek és skinnek van képe', images && catalog.img.startsWith('https://raw.githubusercontent.com/'));
  const statementsBefore = env.CARD_DB.statements;
  await loadouts.onRequestGet({ request: request(`/api/skins/loadouts?ids=${STEAM_ID}`), env });
  check('K4 a sémát futtatópéldányonként egyszer hozza létre (utána kérésenként 1 lekérdezés)', env.CARD_DB.statements - statementsBefore === 1,
    env.CARD_DB.statements - statementsBefore);
  const migration = readFileSync(path.join(root, 'migrations/0003_skins.sql'), 'utf8');
  check('K5 a migráció ugyanazt a két táblát írja le', /CREATE TABLE IF NOT EXISTS skin_sessions/.test(migration) && /CREATE TABLE IF NOT EXISTS skin_selections/.test(migration));
}

console.log(`\n${passed} rendben, ${failed} hibás`);
process.exit(failed ? 1 : 0);
