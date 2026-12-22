// A csendes szintlépés: a kredit és a SZINT-rang jár, üzenet nem megy ki (csak ha külön visszakapcsolják).
// Futtatás: node scripts/economy-test/level-up.js
const { boot, createRunner, src } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 21 });
  const { check, section, expectConsole, finish } = createRunner(env);
  const { sendProfileLevelUpNotification } = require(src('services/levelUpNotification.js'));
  const levelRoles = require(src('services/levelRoles.js'));
  const { addExperience, getUserStats, XP_TYPES } = require(src('leveling.js'));
  const { calculateProfileLevelReward } = require(src('progression.js'));

  const GUILD_ID = '900000000000000001';
  const USER_ID = '920000000000000001';
  const sent = [];
  const channel = { id: '1393913569992638525', isTextBased: () => true, async send(payload) { sent.push(payload); return payload; } };
  const user = { id: USER_ID, username: 'tag', displayAvatarURL: () => null };
  const held = new Map();
  const role = { id: '1553751563649155093', name: 'SZINT 5', position: 1, managed: false, permissions: { has: () => false, any: () => false }, editable: true };
  const guild = {
    id: GUILD_ID,
    roles: { cache: new (require('discord.js').Collection)([[role.id, role]]), everyone: { id: GUILD_ID } },
    channels: { cache: new Map([[channel.id, channel]]), fetch: async () => channel },
    members: { me: { roles: { highest: { position: 99, comparePositionTo: () => 1 } }, permissions: { has: () => true } }, cache: new Map() },
  };
  const member = {
    id: USER_ID, user, guild, displayName: 'tag',
    roles: { cache: held, async add(added) { held.set(added.id, added); }, async remove(ids) { for (const id of ids) held.delete(id); } },
  };
  guild.members.cache.set(USER_ID, member);
  const credits = async () => Number((await env.database.initDatabase().then((db) => db.get('SELECT credit_balance AS credits FROM user_stats WHERE guild_id = ? AND user_id = ?', GUILD_ID, USER_ID)))?.credits ?? 0);

  // XP az adott profilszintig, majd a szintlépés feldolgozása.
  async function reach(level, options = {}) {
    let stats = await getUserStats(GUILD_ID, USER_ID);
    while (stats.profileLevel < level) {
      // eslint-disable-next-line no-await-in-loop
      await addExperience(GUILD_ID, USER_ID, 50, XP_TYPES.TEXT);
      // eslint-disable-next-line no-await-in-loop
      stats = await getUserStats(GUILD_ID, USER_ID);
    }
    return sendProfileLevelUpNotification({ guild, user, profileLevel: stats.profileLevel, fallbackChannel: channel, ...options });
  }

  await section('SZ1 a szintlépés jutalma csendben megérkezik', async () => {
    check('a próba SZINT-rangja kiosztható', levelRoles.getLevelRoles(guild).length === 1);
    const before = await credits();
    await reach(5);
    check('a kredit jóváírva', await credits() - before === calculateProfileLevelReward(5), String(await credits() - before));
    check('a SZINT 5 rang felkerült', held.has(role.id));
    check('nem ment ki üzenet', sent.length === 0);
    await sendProfileLevelUpNotification({ guild, user, profileLevel: 5, fallbackChannel: channel });
    check('ugyanazért a szintért nem fizet kétszer', await credits() - before === calculateProfileLevelReward(5));
  });

  await section('SZ2 sikertelen jóváírás: naplózva, üzenet nélkül', async () => {
    env.db.fail({ match: /SET credit_balance = credit_balance \+/ });
    expectConsole(/nem sikerült jóváírni/);
    const lines = env.consoleLines.length;
    await reach(6).catch(() => {});
    env.db.clearFaults();
    check('a hiba a naplóban', env.consoleLines.slice(lines).some((line) => /nem sikerült jóváírni/.test(line.text)));
    check('a csatornába nem ment semmi', sent.length === 0);
  });

  await section('SZ3 visszakapcsolva újra küld üzenetet', async () => {
    await reach(7, { messages: true });
    check('egy üzenet ment ki', sent.length === 1, String(sent.length));
  });

  finish();
})();
