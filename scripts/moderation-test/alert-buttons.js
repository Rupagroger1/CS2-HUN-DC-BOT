// A biztonsági riasztás gombjainak jogosultsága (src/services/securityGuard.js) kamu szerverrel: ki rúghat ki és tilthat ki kit.
//
//   node scripts/moderation-test/alert-buttons.js
const H = require('../economy-test/harness.js');

(async () => {
  const env = await H.boot();
  const { SecurityGuard } = require(H.src('services/securityGuard.js'));
  const access = require(H.src('services/commandAccess.js'));
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail = '') => {
    if (ok) passed += 1; else failed += 1;
    env.print(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${detail}`}`);
  };

  const OWNER = '100000000000000001';
  const BOT = '100000000000000009';
  const kicked = [];
  const banned = [];
  const members = new Map();
  const role = (id, position) => ({ id, position, comparePositionTo: (other) => position - other.position });
  const guild = { id: '700000000000000000', ownerId: OWNER, name: 'Kamu', client: { user: { id: BOT } } };
  guild.members = {
    cache: members,
    fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown Member'); return members.get(id); },
  };
  guild.bans = { create: async (id) => { banned.push(id); } };
  const add = (id, position, roleIds = []) => {
    const roles = new Map(roleIds.map((roleId) => [roleId, role(roleId, position)]));
    roles.some = (test) => [...roles.values()].some(test);
    const member = {
      id, guild, user: { id, tag: `tag${id.slice(-2)}` }, kickable: true, bannable: true,
      permissions: { has: () => false },
      roles: { highest: role(`r${position}`, position), cache: roles },
      send: async () => {},
      kick: async () => { kicked.push(id); },
      isCommunicationDisabled: () => false,
    };
    members.set(id, member);
    return member;
  };
  const probaRole = access.ROLE_IDS_BY_KEY.get('probaidos_admin');
  const adminRole = access.ROLE_IDS_BY_KEY.get('admin');
  add(OWNER, 50);
  const proba = add('100000000000000011', 10, [probaRole]);
  const admin = add('100000000000000012', 20, [adminRole]);
  add('100000000000000013', 20, [adminRole]);
  add('100000000000000014', 1);

  const guard = new SecurityGuard({ client: { user: { id: BOT }, guilds: { cache: new Map([[guild.id, guild]]) }, channels: { cache: new Map(), fetch: async () => null } } });
  const press = async (member, action, targetId) => {
    const replies = [];
    await guard.handleButton({
      customId: `secguard:${action}:${targetId}`,
      guild, member, user: member.user, channel: null, message: { id: '1' },
      memberPermissions: { has: () => true },
      reply: async (payload) => { replies.push(payload.content); },
      update: async (payload) => { replies.push(payload.content); },
    });
    return replies.join(' | ');
  };

  const up = await press(proba, 'confirm-kick', admin.id);
  check('Próbaidős Admin nem rúghat ki Admint', kicked.length === 0 && /rangja a tiéddel egyenlő vagy magasabb/.test(up), up);
  const ask = await press(proba, 'kick', admin.id);
  check('a megerősítést sem kapja meg', /rangja a tiéddel egyenlő vagy magasabb/.test(ask), ask);
  const same = await press(admin, 'confirm-ban', '100000000000000013');
  check('Admin nem tilthat ki azonos rangú Admint', banned.length === 0 && /rangja a tiéddel/.test(same), same);
  const boss = await press(admin, 'confirm-ban', OWNER);
  check('a tulajdonost senki', banned.length === 0 && /tulajdonosán/.test(boss), boss);
  await press(proba, 'confirm-kick', '100000000000000014');
  check('egyszerű tagot a Próbaidős Admin kirúghat', kicked.join() === '100000000000000014', kicked.join());
  const low = await press(proba, 'confirm-ban', '100000000000000014');
  check('kitiltani viszont nem', banned.length === 0 && /admin jogosultság/.test(low), low);
  await press(admin, 'confirm-ban', '100000000000000099');
  check('a szerverről már kilépett tag kitiltható', banned.join() === '100000000000000099', banned.join());

  env.print(`\n${passed}/${passed + failed} rendben`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
