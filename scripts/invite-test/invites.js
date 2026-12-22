// A meghívók beazonosítása (src/services/inviteTracker.js) kamu szerverrel, memóriás adatbázissal és virtuális órával.
//
//   node scripts/invite-test/invites.js
//
// Amit ellenőriz: egyszerre belépő tagok közül mindenki a saját forrását kapja; egy sikertelen lekérdezés után a következő
// belépők nem az előző tag meghívóját kapják; az egyszer használatos és az ismeretlen meghívó is a helyén van.
const path = require('path');
const { boot, createRunner } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 9 });
  const { check, section, finish } = createRunner(env);
  const { Collection } = require('discord.js');
  const InviteTracker = require(path.join(__dirname, '..', '..', 'src', 'services', 'inviteTracker.js'));

  const GUILD_ID = '1111997202513006613';
  const uses = new Map([['aaa', { inviter: '801', uses: 3 }], ['bbb', { inviter: '802', uses: 5 }], ['ccc', { inviter: '803', uses: 1 }]]);
  let failing = false;
  const guild = {
    id: GUILD_ID,
    vanityURLCode: null,
    invites: {
      fetch: async () => {
        if (failing) throw new Error('próba: a Discord nem válaszolt');
        return new Collection([...uses].map(([code, invite]) => [code, {
          code, uses: invite.uses, maxUses: invite.maxUses ?? 0, temporary: false, inviter: { id: invite.inviter, tag: `t${invite.inviter}` },
        }]));
      },
    },
    fetchVanityData: async () => ({ code: null, uses: 0 }),
  };
  const client = { guilds: { cache: new Collection([[GUILD_ID, guild]]) } };
  const tracker = new InviteTracker(client);
  // Megvárja a műveletet, közben az óra is megy (a lekérdezések közti kötelező szünet miatt).
  async function settled(promise) {
    let done = false;
    promise.finally(() => { done = true; }).catch(() => {});
    await env.until(() => done);
    return promise;
  }
  await settled(tracker.init());

  let counter = 900;
  // Belépés a megadott meghívóval; a Discord a belépéskor számolja a használatot.
  const join = (code) => {
    counter += 1;
    if (code) uses.get(code).uses += 1;
    return { id: String(counter), guild, joinedTimestamp: Date.now(), user: { bot: false } };
  };
  const arrive = async (member) => (await settled(tracker.handleMemberAdd(member)))?.inviteCode ?? null;

  await section('MH1 egymás után és egyszerre belépők', async () => {
    check('sima belépés', await arrive(join('aaa')) === 'aaa');
    await env.advance(60_000);
    const a = join('bbb');
    const b = join('bbb');
    const c = join('bbb');
    const codes = [];
    for (const member of [a, b, c]) {
      // eslint-disable-next-line no-await-in-loop
      codes.push(await arrive(member));
    }
    check('három egyszerre belépő: mind a sajátját kapja', codes.join() === 'bbb,bbb,bbb', codes.join());
    await env.advance(60_000);
    check('utána a következő is', await arrive(join('ccc')) === 'ccc');
    await env.advance(60_000);
  });

  await section('MH2 sikertelen lekérdezés után nem csúszik el a sor', async () => {
    failing = true;
    check('a hiba alatt belépő forrása ismeretlen', await arrive(join('aaa')) === null);
    failing = false;
    await env.advance(5 * 60_000);
    // A lekérdezés most két használatot mutat (az előző tagét és az övét), a sorrend nem dönthető el.
    await arrive(join('bbb'));
    const codes = [];
    for (const code of ['ccc', 'bbb', 'ccc', 'aaa', 'bbb']) {
      // eslint-disable-next-line no-await-in-loop
      await env.advance(5 * 60_000);
      // eslint-disable-next-line no-await-in-loop
      codes.push(await arrive(join(code)));
    }
    check('a következő öt belépő mind a saját meghívóját kapja', codes.join() === 'ccc,bbb,ccc,aaa,bbb', codes.join());
    await env.advance(5 * 60_000);
    check('ismert meghívó nélkül belépő: ismeretlen', await arrive(join(null)) === null);
  });

  finish();
})();
