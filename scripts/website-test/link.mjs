// A Discord–Steam párosítás (/parositas) weboldali végpontjainak próbája kamu adatokkal: memóriás SQLite (a D1 helyett),
// kamu Steam (a belépés ellenőrzése és a profil), virtuális óra. Hálózat nincs. Futtatás a tároló gyökeréből:
//   node scripts/website-test/link.mjs
//
// Végigjárja: a bot munkamenet-nyitását (jogosultság, hibás adatok, csak lenyomat a tárolóban), az oldal lekérdezését,
// a belépési kísérletet (a Steam visszatérési címében csak a kísérlet van, a kód nem), a Steam visszatérését (megszakítás,
// hamis, lejárt, más címre szóló és igazolt válasz, visszajátszás), a bot lekérdezését és eredményét, az újabb párosítás
// és a lejárat hatását, a régi munkamenetek törlését, a tárolóhibát és a migrációt.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { FakeD1 } from './fakeD1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'website');
const session = await import(path.join(root, 'functions/api/link/session.js'));
const start = await import(path.join(root, 'functions/api/link/start.js'));
const callback = await import(path.join(root, 'functions/api/link/callback.js'));
const poll = await import(path.join(root, 'functions/api/link/poll.js'));
const result = await import(path.join(root, 'functions/api/link/result.js'));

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

// --- Virtuális óra és kamu Steam ------------------------------------------------------------------------------------
let clock = Date.UTC(2026, 10, 18, 12, 0, 0);
Date.now = () => clock;
const advance = (ms) => { clock += ms; };

const STEAM_ID = '76561198000000001';
const AVATAR = 'c5d56249ee5d28a07db4ac9f7f60af961fab5426';
const steam = { valid: true, profile: 'ok', checks: 0 };
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target === 'https://steamcommunity.com/openid/login' && init.method === 'POST') {
    steam.checks += 1;
    const body = new URLSearchParams(String(init.body));
    const ok = steam.valid && body.get('openid.mode') === 'check_authentication' && body.get('openid.sig') === 'alairas';
    return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${ok}\n`);
  }
  const profile = /^https:\/\/steamcommunity\.com\/profiles\/(\d+)\/\?xml=1$/.exec(target);
  if (profile) {
    if (steam.profile === 'timeout') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return new Response(`<?xml version="1.0"?><profile><steamID64>${profile[1]}</steamID64><steamID><![CDATA[Rupa\u0007 <b>]]></steamID>`
      + `<avatarMedium><![CDATA[https://avatars.fastly.steamstatic.com/${AVATAR}_medium.jpg]]></avatarMedium></profile>`);
  }
  throw new Error(`váratlan hálózati kérés: ${target}`);
};

const ORIGIN = 'https://cs2hun.hu';
const TOKEN = 'titkos-szinkron-kulcs';
const env = { CARD_DB: new FakeD1(), SYNC_TOKEN: TOKEN };
const request = (pathname, init = {}) => new Request(`${ORIGIN}${pathname}`, init);
const location = (response) => response.headers.get('location') ?? '';
const fragment = (response) => location(response).split('#')[1] ?? '';
const bot = (body, token = TOKEN) => ({
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const json = async (response) => response.json().catch(() => null);

let codeCounter = 0;
function newCode() {
  codeCounter += 1;
  return `kod${String(codeCounter).padStart(4, '0')}${'x'.repeat(36)}`;
}
async function open({ code = newCode(), userId = '200000000000000001', name = 'Rupa', avatar = 'https://cdn.discordapp.com/avatars/200000000000000001/abc.png?size=128', ttl = 10 * 60_000 } = {}) {
  const response = await session.onRequestPost({ request: request('/api/link/session', bot({ code, userId, name, avatar, expiresAt: clock + ttl })), env });
  return { code, response, body: await json(response) };
}
const getSession = async (code) => session.onRequestGet({ request: request('/api/link/session', { headers: { 'x-link-code': code } }), env });
async function begin(code) {
  const response = await start.onRequestPost({ request: request('/api/link/start', { method: 'POST', headers: { 'x-link-code': code } }), env });
  const body = await json(response);
  const steamUrl = body?.url ? new URL(body.url) : null;
  const returnTo = steamUrl?.searchParams.get('openid.return_to') ?? '';
  return { response, body, steamUrl, returnTo, attempt: new URL(returnTo || `${ORIGIN}/`).searchParams.get('a') };
}
function steamReturn(attempt, overrides = {}, steamid = STEAM_ID) {
  const params = new URLSearchParams({
    a: attempt,
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${steamid}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${steamid}`,
    'openid.return_to': `${ORIGIN}/api/link/callback?a=${attempt}`,
    'openid.response_nonce': `${new Date(clock).toISOString().slice(0, 19)}Zabc`,
    'openid.assoc_handle': '1234567890',
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'alairas',
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return callback.onRequestGet({ request: request(`/api/link/callback?${params}`), env });
}
const pollBot = async (token = TOKEN) => poll.onRequestPost({ request: request('/api/link/poll', bot({}, token)), env });
const report = async (body, token = TOKEN) => result.onRequestPost({ request: request('/api/link/result', bot(body, token)), env });
const rows = () => env.CARD_DB.raw.prepare('SELECT * FROM steam_link_sessions ORDER BY created_at').all();

// --- L1 munkamenet nyitása -------------------------------------------------------------------------------------------
section('L1 a bot munkamenetet nyit');
{
  const unauthorized = await session.onRequestPost({ request: request('/api/link/session', bot({ code: newCode(), userId: '200000000000000001', name: 'X', expiresAt: clock + 60_000 }, 'rossz')), env });
  check('hibás kulccsal 401', unauthorized.status === 401);
  const noToken = await session.onRequestPost({ request: request('/api/link/session', { method: 'POST', body: '{}' }), env });
  check('kulcs nélkül 401', noToken.status === 401);
  const unconfigured = await session.onRequestPost({ request: request('/api/link/session', bot({})), env: { CARD_DB: env.CARD_DB } });
  check('beállítás (SYNC_TOKEN) nélkül 503', unconfigured.status === 503);
  const bad = [
    { code: 'rovid', userId: '200000000000000001', name: 'X', expiresAt: clock + 60_000 },
    { code: newCode(), userId: 'abc', name: 'X', expiresAt: clock + 60_000 },
    { code: newCode(), userId: '200000000000000001', name: '   ', expiresAt: clock + 60_000 },
    { code: newCode(), userId: '200000000000000001', name: 'X', expiresAt: clock - 1 },
    { code: newCode(), userId: '200000000000000001', name: 'X', expiresAt: clock + 16 * 60_000 },
  ];
  const statuses = [];
  for (const body of bad) statuses.push((await session.onRequestPost({ request: request('/api/link/session', bot(body)), env })).status);
  check('hibás kód, azonosító, név vagy lejárat: 400', statuses.every((status) => status === 400), statuses.join(','));
  const big = await session.onRequestPost({ request: request('/api/link/session', bot({ code: newCode(), userId: '200000000000000001', name: 'x'.repeat(5000), expiresAt: clock + 60_000 })), env });
  check('túl nagy kérés: 400', big.status === 400);

  const { code, response, body } = await open({ name: 'Rupa\u0000‮<b>', avatar: 'https://evil.example/x.png' });
  check('érvényes munkamenet: rendben', response.status === 200 && body?.ok === true, JSON.stringify(body));
  const [row] = rows();
  check('a kód nincs a tárolóban, csak a lenyomata', row && !env.CARD_DB.dump().includes(code) && /^[0-9a-f]{64}$/.test(row.code_hash));
  check('a név vezérlőkarakterek nélkül, a nem Discordos kép eldobva', row?.discord_name === 'Rupa<b>' && row.discord_avatar === null, JSON.stringify(row));
  check('az állapot pending, SteamID nélkül', row?.status === 'pending' && row.steamid === null);
}

// --- L2 az oldal lekérdezése ----------------------------------------------------------------------------------------
section('L2 az oldal lekérdezi, kit köt össze a link');
{
  const { code } = await open({ userId: '200000000000000002', name: 'Béla' });
  const missing = await session.onRequestGet({ request: request('/api/link/session'), env });
  check('kód nélkül 400', missing.status === 400);
  const unknown = await getSession(`ismeretlen${'y'.repeat(33)}`);
  check('ismeretlen kóddal 404 (expired)', unknown.status === 404 && (await json(unknown))?.error === 'expired');
  const ok = await getSession(code);
  const body = await json(ok);
  check('a Discord-név és -kép, pending állapot, lejárat', ok.status === 200 && body.status === 'pending' && body.discord.name === 'Béla'
    && /^https:\/\/cdn\.discordapp\.com\//.test(body.discord.avatar) && body.steam === null && body.expiresAt === clock + 10 * 60_000, JSON.stringify(body));
  check('a válasz nem gyorsítótárazható', ok.headers.get('cache-control') === 'no-store');
}

// --- L3 a belépési kísérlet -----------------------------------------------------------------------------------------
section('L3 a „Bejelentkezés Steammel” gomb kísérletet indít');
let flow;
{
  const { code } = await open({ userId: '200000000000000003', name: 'Csaba' });
  const unknown = await start.onRequestPost({ request: request('/api/link/start', { method: 'POST', headers: { 'x-link-code': `ismeretlen${'y'.repeat(33)}` } }), env });
  check('ismeretlen kóddal 404', unknown.status === 404);
  const first = await begin(code);
  check('a Steam belépési oldalára mutat', first.response.status === 200 && first.steamUrl?.origin === 'https://steamcommunity.com'
    && first.steamUrl.searchParams.get('openid.mode') === 'checkid_setup' && first.steamUrl.searchParams.get('openid.realm') === ORIGIN, first.body?.url);
  check('a visszatérési címben csak a kísérlet van, a kód nincs', /^[A-Za-z0-9_-]{32}$/.test(first.attempt ?? '')
    && first.returnTo === `${ORIGIN}/api/link/callback?a=${first.attempt}` && !first.body.url.includes(code));
  check('a kísérletből is csak lenyomat kerül a tárolóba', !env.CARD_DB.dump().includes(first.attempt));
  const second = await begin(code);
  check('újabb kattintás: új kísérlet', second.attempt && second.attempt !== first.attempt);
  const stale = await steamReturn(first.attempt);
  check('az előző kísérlettel már nem lehet belépni', fragment(stale) === 'error=expired', location(stale));
  flow = { code, attempt: second.attempt };
}

// --- L4 a Steam visszatérése -----------------------------------------------------------------------------------------
section('L4 a Steam visszatérése');
{
  const { code, attempt } = flow;
  check('hibás kísérlet-azonosító: error=login', fragment(await callback.onRequestGet({ request: request('/api/link/callback?a=rossz'), env })) === 'error=login');
  check('megszakított belépés: error=cancel', fragment(await steamReturn(attempt, { 'openid.mode': 'cancel' })) === 'error=cancel');
  steam.valid = false;
  check('a Steam nem igazolja (hamis aláírás): error=steam', fragment(await steamReturn(attempt)) === 'error=steam');
  steam.valid = true;
  check('más címre szóló válasz: error=login', fragment(await steamReturn(attempt, { 'openid.return_to': `${ORIGIN}/api/link/callback?a=${'z'.repeat(32)}` })) === 'error=login');
  check('a claimed_id nincs aláírva: error=login', fragment(await steamReturn(attempt, { 'openid.signed': 'signed,op_endpoint,identity,return_to,response_nonce' })) === 'error=login');
  check('régi (6 perces) válasz: error=expired', fragment(await steamReturn(attempt, { 'openid.response_nonce': `${new Date(clock - 6 * 60_000).toISOString().slice(0, 19)}Zold` })) === 'error=expired');
  check('a hibák után a munkamenet még pending', (await json(await getSession(code))).status === 'pending');

  const ok = await steamReturn(attempt);
  check('igazolt belépés: vissza az oldalra (#steam=ok), Referer nélkül', location(ok) === `${ORIGIN}/parositas#steam=ok` && ok.headers.get('referrer-policy') === 'no-referrer', location(ok));
  const row = rows().find((r) => r.user_id === '200000000000000003');
  check('verified, a SteamID-vel, a megtisztított Steam-névvel és a profilkép lenyomatával',
    row?.status === 'verified' && row.steamid === STEAM_ID && row.steam_name === 'Rupa <b>' && row.steam_avatar === AVATAR && row.attempt_hash === null, JSON.stringify(row));
  check('ugyanaz a válasz még egyszer: error=expired (a kísérlet elfogyott)', fragment(await steamReturn(attempt)) === 'error=expired');
  const body = await json(await getSession(code));
  check('az oldal a Steam-nevet és a nagy profilképet mutatja', body.status === 'verified' && body.steam.name === 'Rupa <b>'
    && body.steam.avatar === `https://avatars.fastly.steamstatic.com/${AVATAR}_full.jpg`, JSON.stringify(body));
  const again = await start.onRequestPost({ request: request('/api/link/start', { method: 'POST', headers: { 'x-link-code': code } }), env });
  check('igazolt munkamenethez nem indítható újabb belépés', again.status === 404);
}

// --- L5 a bot lekérdezése és eredménye ------------------------------------------------------------------------------
section('L5 a bot lekérdezi és lezárja');
{
  check('hibás kulccsal a lekérdezés 401', (await pollBot('rossz')).status === 401);
  const body = await json(await pollBot());
  const row = body?.verified?.find((entry) => entry.userId === '200000000000000003');
  check('a lekérdezés hozza az igazoltat (azonosító, tag, SteamID, név, kép)', row && /^[0-9a-f]{64}$/.test(row.id) && row.steamid === STEAM_ID
    && row.steamName === 'Rupa <b>' && row.steamAvatar === AVATAR, JSON.stringify(body));
  check('a nyitott (pending) munkamenetek száma is benne van', body.pending === 2, body.pending);
  check('hibás eredmény: 400', (await report({ id: 'rossz', status: 'linked' })).status === 400 && (await report({ id: row.id, status: 'pending' })).status === 400);
  check('hibás kulccsal az eredmény 401', (await report({ id: row.id, status: 'linked' }, 'rossz')).status === 401);
  const done = await json(await report({ id: row.id, status: 'linked', message: 'Kész: összekötve.\u0000' }));
  check('az eredmény elmentve', done?.ok === true && done.updated === true);
  const twice = await json(await report({ id: row.id, status: 'failed', message: 'x' }));
  check('másodszor már nem írható át', twice?.updated === false);
  const page = await json(await getSession(flow.code));
  check('az oldal a lezárt állapotot és a bot üzenetét mutatja', page.status === 'linked' && page.message === 'Kész: összekötve.', JSON.stringify(page));
  const after = await json(await pollBot());
  check('a lekérdezés már nem hozza', !after.verified.some((entry) => entry.id === row.id));
}

// --- L6 újabb párosítás ugyanattól a tagtól -------------------------------------------------------------------------
section('L6 újabb párosítás ugyanattól a tagtól');
{
  const userId = '200000000000000004';
  const first = await open({ userId });
  const second = await open({ userId });
  check('az előző (pending) link érvénytelen', (await getSession(first.code)).status === 404 && (await getSession(second.code)).status === 200);
  // Igazolt, de a bot által még fel nem dolgozott munkamenet nem vész el egy újabb nyitástól.
  const { attempt } = await begin(second.code);
  await steamReturn(attempt);
  const third = await open({ userId });
  check('az igazolt, még fel nem dolgozott munkamenet megmarad', (await json(await getSession(second.code)))?.status === 'verified' && (await getSession(third.code)).status === 200);
  check('más tag munkamenetéhez nem nyúl', (await getSession(flow.code)).status === 200);
}

// --- L7 lejárat és takarítás ----------------------------------------------------------------------------------------
section('L7 lejárat és takarítás');
{
  const { code } = await open({ userId: '200000000000000005', ttl: 60_000 });
  const { attempt } = await begin(code);
  advance(61_000);
  check('lejárt link: az oldal 404-et kap', (await getSession(code)).status === 404);
  check('lejárt link: a belépés nem indítható', (await start.onRequestPost({ request: request('/api/link/start', { method: 'POST', headers: { 'x-link-code': code } }), env })).status === 404);
  check('lejárt link: a Steam visszatérése error=expired', fragment(await steamReturn(attempt)) === 'error=expired');
  // Az utolsó pillanatban igazolt munkamenetet a bot a lejárat után 5 percig még feldolgozhatja.
  const late = await open({ userId: '200000000000000006', ttl: 60_000 });
  await steamReturn((await begin(late.code)).attempt);
  advance(4 * 60_000);
  check('lejárat után 4 perccel a bot még megkapja', (await json(await pollBot())).verified.some((entry) => entry.userId === '200000000000000006'));
  advance(2 * 60_000);
  check('6 perccel már nem', !(await json(await pollBot())).verified.some((entry) => entry.userId === '200000000000000006'));
  const before = rows().length;
  advance(20 * 60_000);
  await pollBot();
  check('a régi munkamenetek törlődnek (lejárat + 15 perc után)', rows().length < before && rows().every((row) => row.expires_at >= clock - 15 * 60_000), `${before} → ${rows().length}`);
}

// --- L8 tárolóhiba és profil nélküli Steam --------------------------------------------------------------------------
section('L8 tárolóhiba és lassú Steam-profil');
{
  const { code } = await open({ userId: '200000000000000007' });
  const { attempt } = await begin(code);
  steam.profile = 'timeout';
  env.CARD_DB.fail(/UPDATE steam_link_sessions SET status = 'verified'/);
  check('a mentés hibája: error=storage', fragment(await steamReturn(attempt)) === 'error=storage');
  const retry = await begin(code);
  check('a profil nélküli belépés is sikerül (név és kép nélkül)', fragment(await steamReturn(retry.attempt)) === 'steam=ok'
    && rows().find((row) => row.user_id === '200000000000000007')?.steam_name === null);
  steam.profile = 'ok';
  env.CARD_DB.fail(/SELECT discord_name/);
  check('olvasási hiba: 503 (az oldal hibát mutat)', (await getSession(code)).status === 503);
  env.CARD_DB.fail(/DELETE FROM steam_link_sessions WHERE expires_at/);
  check('a lekérdezés tárolóhibája: 503', (await pollBot()).status === 503);
}

// --- L9 a migráció ---------------------------------------------------------------------------------------------------
section('L9 a migráció és a futás közbeni séma egyezik');
{
  const migration = readFileSync(path.join(root, 'migrations/0005_steam_link.sql'), 'utf8');
  const columns = env.CARD_DB.raw.prepare('PRAGMA table_info(steam_link_sessions)').all().map((column) => column.name);
  check('a migráció ugyanazt a táblát és minden oszlopot leírja', /CREATE TABLE IF NOT EXISTS steam_link_sessions/.test(migration)
    && columns.every((column) => new RegExp(`\\n  ${column} `).test(migration)), columns.join(','));
  const fresh = new FakeD1();
  fresh.raw.exec(migration);
  const freshColumns = fresh.raw.prepare('PRAGMA table_info(steam_link_sessions)').all().map((column) => column.name);
  check('a migrációval létrehozott tábla oszlopai azonosak', JSON.stringify(freshColumns) === JSON.stringify(columns));
}

console.log(`\n${passed} rendben, ${failed} hibás`);
process.exit(failed ? 1 : 0);
