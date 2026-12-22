// Az újraindulás előtti üzenetek gombjai (src/services/staleComponents.js): érthető válasz a Discord hibaüzenete helyett.
//
//   node scripts/boot-test/stale-buttons.js
const { MessageFlags, MessageFlagsBitField } = require('discord.js');
const { replyToStaleComponent } = require('../../src/services/staleComponents.js');

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  -> ${detail}`}`);
};

const STARTED = 1_000_000;
function press(customId, { age = -5000, v2 = false, handledAfter = null } = {}) {
  const calls = [];
  const interaction = {
    customId,
    replied: false,
    deferred: false,
    message: { createdTimestamp: STARTED + age, flags: new MessageFlagsBitField(v2 ? MessageFlags.IsComponentsV2 : 0) },
    async update(payload) { interaction.replied = true; calls.push(['update', payload]); },
    async reply(payload) { interaction.replied = true; calls.push(['reply', payload]); },
    async followUp(payload) { calls.push(['followUp', payload]); },
  };
  if (handledAfter !== null) setTimeout(() => { interaction.deferred = true; }, handledAfter);
  return { interaction, calls };
}
const run = ({ interaction }) => replyToStaleComponent(interaction, { startedAt: STARTED, graceMs: 40 });

(async () => {
  let test = press('bj:hit:1');
  check('régi játék gombja: a válasz a tétről is szól, a gombok lekerülnek', await run(test)
    && test.calls[0][0] === 'update' && test.calls[0][1].components.length === 0
    && test.calls[1][0] === 'followUp' && /visszajárt/.test(test.calls[1][1].content) && test.calls[1][1].flags === MessageFlags.Ephemeral, JSON.stringify(test.calls));

  test = press('toplista:2');
  check('régi lista gombja: újra kell indítani a parancsot, tétről nincs szó', await run(test) && !/tét/.test(test.calls[1][1].content), JSON.stringify(test.calls));

  test = press('raktar:next', { v2: true });
  check('V2-es üzenet: csak válaszol, a tartalmat nem bontja meg', await run(test) && test.calls.length === 1 && test.calls[0][0] === 'reply', JSON.stringify(test.calls));

  test = press('bj:hit:1', { age: 5000 });
  check('az indulás utáni üzenethez nem nyúl (azt a futó parancs kezeli)', !(await run(test)) && test.calls.length === 0);

  test = press('kh:accept:1', { handledAfter: 10 });
  check('ha közben más kezelte (újra figyelt kihívás), nem szól bele', !(await run(test)) && test.calls.length === 0);

  console.log(failed ? `\n${failed} hiba` : '\nElavult gombok: minden ellenőrzés rendben.');
  process.exitCode = failed ? 1 : 0;
})();
