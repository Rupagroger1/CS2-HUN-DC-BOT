// /profil: a kártya (a /rank és a /kredit helyett, 2026-11-18) adatai a valódi forrásokból – szint, helyezés és a kredit a jobb
// oszlopban –, a kártya alatti gombok (a Részletes profil 2026-11-29-én megszűnt, a régi gombja érthető választ kap), és hogy
// a parancs csak olvas: semmilyen egyenleg nem változik.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 83 });
  const { world } = env;
  const { check, section, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const raw = () => env.db.raw;
  // A valódi szervernek vannak rangjai (a szintszín a szint-rangból jön); a kamu szerveren üres lista.
  const { Collection } = require('discord.js');
  if (!world.guild.roles) world.guild.roles = { cache: new Collection() };

  async function stats(user, { textXP = 0, voiceXP = 0, messages = 0, voiceSeconds = 0 } = {}) {
    await raw().run(
      `UPDATE user_stats SET text_xp = ?, voice_xp = ?, total_messages = ?, voice_seconds = ? WHERE guild_id = ? AND user_id = ?`,
      textXP, voiceXP, messages, voiceSeconds, world.guild.id, user.id,
    );
  }
  const balances = async () => (await raw().all('SELECT user_id, credit_balance FROM user_stats ORDER BY user_id')).map((row) => `${row.user_id}:${row.credit_balance}`).join(',');

  // A rangkártya rajzolása valódi időt kér (a virtuális óra tekerése a rajzoló időkorlátját futtatná le): valódi időben várunk.
  const { real } = require('./clock.js');
  async function runProfil(viewer, target = null) {
    const command = world.command(env.load('profil'), viewer, target ? { tag: target } : {});
    const deadline = real.dateNow() + 30_000;
    while (real.dateNow() < deadline && !(command.replyMessage && !command.replyMessage.loading && command.replyMessage.attachments?.size)) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { real.setTimeout(resolve, 20); });
    }
    return command;
  }

  await section('PR1 a /profil kártya: szint, helyezés, kredit; csak olvas', async () => {
    const profil = env.load('profil');
    check('a parancs neve profil', profil.data.toJSON().name === 'profil');
    const owner = await env.user('Rangos', 4321);
    await stats(owner, { textXP: 5000, voiceXP: 2000, messages: 321 });
    const other = await env.user('Masik', 50);
    const before = await balances();
    const { collectRankCardData } = require(src('commands/profil.js'));
    const card = await collectRankCardData(world.guild, owner, world.guild.members.cache.get(owner.id));
    check('a kártya adataiban a kreditegyenleg (a jobb oszlopba)', card.cardOptions.creditBalance === 4321, String(card.cardOptions.creditBalance));
    check('a szint a chat- és a hangszint összege', card.cardOptions.profileStats.level === card.progress.text.level + card.progress.voice.level, JSON.stringify(card.cardOptions.profileStats));
    const command = await runProfil(owner);
    check('a kártya kiment képként', command.replyMessage?.attachments?.size === 1, JSON.stringify(command.replyMessage?.content ?? null));
    check('nincs Részletes profil gomb', !(command.replyMessage?.buttons?.() ?? []).some((button) => /Részletes profil/.test(button.label ?? '') || /^profil:open:/.test(button.customId ?? '')), JSON.stringify(command.replyMessage?.buttons?.()));
    const viewed = await runProfil(other, owner);
    check('más tag profilja is megnézhető', viewed.replyMessage?.attachments?.size === 1);
    check('a parancs semmilyen egyenleget nem változtat', (await balances()) === before);

    // A csapattársaktól kapott dicséretek (/rep): a kártyán megjelennek, és a gyorsítótárazott kép sem marad régi.
    const { addPraise } = require(src('services/praiseStore.js'));
    check('dicséret nélkül nincs jel a kártyán', card.cardOptions.extraStats.praises === 0);
    for (const reason of ['comms', 'mood']) {
      // eslint-disable-next-line no-await-in-loop
      await addPraise({ guildId: world.guild.id, fromUserId: other.id, toUserId: owner.id, reason, postId: 1, mode: 'premier', createdAt: Date.now() });
    }
    const praised = await collectRankCardData(world.guild, owner, world.guild.members.cache.get(owner.id));
    check('a kapott dicséretek száma a kártya adataiban', praised.cardOptions.extraStats.praises === 2, String(praised.cardOptions.extraStats.praises));
    check('új dicséret után a kártya újrarajzolódik', praised.signature !== card.signature, praised.signature);
    const image = (command2) => [...command2.replyMessage.attachments.values()][0];
    check('a dicsért tag kártyája is kimegy képként', Boolean(image(await runProfil(owner))));
  });

  await section('PR2 a régi üzeneteken maradt Részletes profil gomb érthető választ kap', async () => {
    const profil = env.load('profil');
    check('a régi gombot felismeri', profil.isRetiredProfileButton('profil:open:123') && !profil.isRetiredProfileButton('profil:mas'));
    const viewer = await env.user('Nezelodo', 0);
    const owner = await env.user('Regi', 10);
    const old = await runProfil(owner);
    const press = world.press(viewer, old.replyMessage, 'profil:open:123');
    await profil.replyRetiredProfileButton(press);
    check('privát, érthető válasz a /profil-ra mutatva', press.replyMessage?.ephemeral === true && /megszűnt/.test(press.privateTexts().join(' ')) && /\/profil/.test(press.privateTexts().join(' ')), JSON.stringify(press.privateTexts()));
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
