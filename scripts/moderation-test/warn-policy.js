// A figyelmeztetési lépcsők kamu adatos próbája (memóriás SQLite, kamu tagok): `node scripts/moderation-test/warn-policy.js`.
// 2026-12-03: négy lépcső – 1 óra, 8 óra, 1 nap timeout, majd végleges kitiltás; lejárat 2, 3, 4, 6 hónap.
const H = require('../economy-test/harness.js');
(async () => {
  const env = await H.boot();
  const say = env.print;
  const actions = require(H.src('admin/actions.js'));
  const ms = require(H.src('services/moderationService.js'));
  const HOUR = 3600e3, DAY = 24 * HOUR, MONTH = 30 * DAY;
  let ok = 0, bad = 0;
  const check = (name, cond, info = '') => { if (cond) ok++; else bad++; say(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  -> ${info}`}`); };

  const policy = ms.describeWarnPolicy();
  check('P1 négy lépcső', policy.length === 4, JSON.stringify(policy));
  const expect = [[1, 'timeout', HOUR, 2 * MONTH], [2, 'timeout', 8 * HOUR, 3 * MONTH], [3, 'timeout', DAY, 4 * MONTH], [4, 'ban', null, 6 * MONTH]];
  expect.forEach(([n, type, dur, exp], i) => check(`P2.${n} ${n}. lépcső`, policy[i].minimumWarns === n && policy[i].actionType === type
    && policy[i].durationMs === dur && policy[i].warnExpiresAfterMs === exp, JSON.stringify(policy[i])));
  check('P3 címkék', policy.map((p) => `${actions.consequenceLabel(p)}|${p.warnExpiresAfterLabel}`).join(';')
    === '1 óra timeout|2 hónap;8 óra timeout|3 hónap;1 nap timeout|4 hónap;végleges kitiltás|6 hónap', policy.map((p) => `${actions.consequenceLabel(p)}|${p.warnExpiresAfterLabel}`).join(';'));

  // Kamu szerver: a tulajdonos ad figyelmeztetést (admin szint), a bot mindent megtehet.
  const timeouts = [], bans = [], dms = [];
  const role = (pos) => ({ position: pos, comparePositionTo: (other) => pos - other.position });
  const perms = { has: () => true };
  const guild = { id: '700', ownerId: '1', name: 'Kamu', client: { user: { id: '9' }, users: { cache: new Map() } } };
  guild.members = { me: { id: '9', permissions: perms, roles: { highest: role(100) } }, cache: new Map() };
  guild.bans = { create: async (id, opts) => { bans.push({ id, opts }); } };
  const actor = { id: '1', user: { id: '1', tag: 'tulaj' }, roles: { highest: role(99), cache: new Map() }, permissions: perms, guild };
  const member = (id) => ({ id, user: { id, tag: `tag${id}`, send: async (p) => { dms.push({ id, p }); return {}; } }, roles: { highest: role(1) },
    communicationDisabledUntilTimestamp: null,
    async timeout(d, reason) { timeouts.push({ id, d, reason }); this.communicationDisabledUntilTimestamp = Date.now() + d; return this; } });
  const target = member('500');
  const results = [];
  for (let i = 1; i <= 4; i++) {
    const r = await actions.issueWarn({ guild, actor, targetMember: target, reason: `próba ${i}` });
    results.push(r);
    // Lejárjon a timeout, hogy a következő lépcső mindig új timeoutot adjon.
    target.communicationDisabledUntilTimestamp = null;
  }
  const now = Date.now();
  check('W1 1. figyelmeztetés: 1 óra timeout, 2 hónap múlva jár le', results[0].consequence.kind === 'timeout' && timeouts[0]?.d === HOUR
    && Math.abs(results[0].warnCase.expiresAt - (results[0].warnCase.createdAt + 2 * MONTH)) < 1000, JSON.stringify(results[0].consequence));
  check('W2 2.: 8 óra timeout, 3 hónap', results[1].consequence.kind === 'timeout' && timeouts[1]?.d === 8 * HOUR
    && results[1].warnCase.expiresAt - results[1].warnCase.createdAt === 3 * MONTH);
  check('W3 3.: 1 nap timeout, 4 hónap', results[2].consequence.kind === 'timeout' && timeouts[2]?.d === DAY
    && results[2].warnCase.expiresAt - results[2].warnCase.createdAt === 4 * MONTH);
  check('W4 4.: végleges kitiltás, az ügyek lezárulnak', results[3].consequence.kind === 'ban' && bans.length === 1 && bans[0].id === '500'
    && (await ms.getActiveWarns('700', '500')).length === 0, JSON.stringify(results[3].consequence));
  check('W5 a DM a következő lépcsőt írja', results[0].nextPolicy?.durationMs === 8 * HOUR && results[2].nextPolicy?.actionType === 'ban');
  check('W6 a figyelmeztetésről mindig ment DM (a kitiltás előtt is)', dms.filter((d) => d.id === '500').length === 4, dms.length);

  // Lejárat: 2 hónap után az első figyelmeztetés nem számít, a következő megint az 1. lépcső.
  const t2 = member('501');
  await actions.issueWarn({ guild, actor, targetMember: t2, reason: 'első' });
  await env.clock.advance(2 * MONTH + HOUR);
  t2.communicationDisabledUntilTimestamp = null;
  const again = await actions.issueWarn({ guild, actor, targetMember: t2, reason: 'újra' });
  check('W7 2 hónap után az első lejár: a következő megint 1 óra', again.warnCount === 1 && again.consequence.durationMs === HOUR, JSON.stringify({ c: again.warnCount, d: again.consequence }));
  say(`\n${ok}/${ok + bad} rendben`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
