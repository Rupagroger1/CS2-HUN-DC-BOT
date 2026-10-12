// A ping-szűrő (tartalék) és az AutoMod-minták ellenőrzése.
const { PermissionFlagsBits } = require('discord.js');
const { PermissionsBitField, boot, cleanup, src } = require('./harness.js');

let failed = 0;
let total = 0;
function check(name, condition, detail = '') {
  total += 1;
  if (!condition) failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail && !condition ? `  -> ${detail}` : ''}`);
}

(async () => {
  const env = await boot();
  const { world, manager, channels } = env;
  const role = env.rolesByName;
  const { handleTeammateSearchMessage, ReminderLimiter } = require(src('services/teammateSearchRouter.js'));
  const { buildPatterns } = require(src('services/lfgAutoMod.js'));
  const routing = await manager.roleRouting(world.guild);

  // --- AutoMod minták (Rust regex -> JS) ---
  const modeNames = [...routing.values()].filter((e) => e.primary).map((e) => world.guild.roles.cache.get(e.roleId).name);
  const { patterns, dropped } = buildPatterns(modeNames, [...routing.keys()]);
  console.log(`AutoMod: ${patterns.length} minta, kimaradt: ${dropped}`);
  const toJs = (p) => new RegExp(p.replace(/^\(\?i\)/, ''), 'iu');
  const compiled = patterns.map(toJs);
  const blocked = (text) => compiled.some((re) => re.test(text));
  const premierId = role('Premier').id;
  const samples = [
    ['@Premier keresek', true], ['@premier keresek', true], ['sziasztok @Premier', true], ['@Versengő', true], ['@versengo', true], ['@Versengo kell valaki', true],
    ['@szarnysegéd', true], ['@szarnyseged', true], ['@Szárnysegéd', true], ['@Faceit', true], ['@FACEIT', true], [`<@&${premierId}> ping`, true],
    ['valaki@premier.hu', false], ['@Premierleague', false], ['Premier meccs', false], ['email@faceit.com', false], ['@everyone', false],
  ];
  for (const [text, expected] of samples) check(`AutoMod: "${text}" -> ${expected ? 'blokk' : 'átmegy'}`, blocked(text) === expected);

  // --- Tartalék szűrő ---
  const author = world.addMember('Peti', { roleIds: [premierId] });
  const staff = world.addMember('Moderátor', { staff: true });
  // a bot adminisztrátori szintjeit a szerepkörök adják; a próbában a Discord-adminisztrátori jog elég
  staff.permissions = new PermissionsBitField(PermissionFlagsBits.Administrator);
  const make = (member, content, mentionRoles = []) => {
    const deleted = { value: false };
    const sent = [];
    const message = {
      id: String(Math.floor(Math.random() * 1e12)), content, guild: world.guild, author: member.user, member,
      client: world.client,
      mentions: { roles: new Map(mentionRoles.map((id) => [id, world.guild.roles.cache.get(id)])) },
      channel: { send: async (payload) => { sent.push(payload); return { delete: async () => {} }; } },
      delete: async () => { deleted.value = true; },
    };
    return { message, deleted, sent };
  };
  const limiter = new ReminderLimiter();
  const run = async (member, content, mentions = []) => {
    const m = make(member, content, mentions);
    const handled = await handleTeammateSearchMessage(m.message, { limiter });
    return { handled, ...m };
  };

  let r = await run(author, '@Premier keresek 1 főt');
  check('begépelt @Premier: törlés + emlékeztető', r.handled && r.deleted.value && r.sent.length === 1, JSON.stringify({ h: r.handled, d: r.deleted.value, s: r.sent.length }));
  r = await run(author, '@Premier még egyszer');
  check('második próbálkozás: törlés, de nincs új emlékeztető 1 percen belül', r.handled && r.deleted.value && r.sent.length === 0);
  r = await run(author, 'ez egy sima üzenet');
  check('sima üzenet érintetlen', !r.handled && !r.deleted.value);
  r = await run(author, 'írj a valaki@premier.hu címre');
  check('e-mail cím érintetlen', !r.handled);
  r = await run(author, 'ping', [role('Premier 10k').id]);
  check('ténylegesen megpingelt rang: törlés', r.handled && r.deleted.value);
  r = await run(staff, '@Premier gyertek');
  check('moderátor mentes', !r.handled && !r.deleted.value);
  r = await run(world.addMember('Béla', { roleIds: [] }), '@szarnysegéd kell valaki');
  check('ékezet nélküli/ékezetes @szarnysegéd felismerve', r.handled && r.deleted.value);
  const sentText = JSON.stringify(r.sent);
  console.log('Emlékeztető-kártya tartalma:', sentText.slice(0, 400));
  check('nincs API-probléma', world.problems.length === 0, world.problems.join(' | '));
  console.log(`${total - failed}/${total} rendben`);
  cleanup(world);
  process.exit(failed ? 2 : 0);
})().catch((error) => { process.stderr.write('TESZT HIBA ' + (error.stack || error) + '\n'); process.exit(1); });
