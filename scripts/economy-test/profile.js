// /profil: a kártya (a /rank és a /kredit helyett, 2026-11-18) adatai a valódi forrásokból – szint, helyezés, kredit,
// dicséretek –, a kártya alatti gombok (a Részletes profil 2026-11-29-én megszűnt, a régi gombja érthető választ kap), és hogy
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
    check('a kártya adataiban a kreditegyenleg', card.cardOptions.creditBalance === 4321, String(card.cardOptions.creditBalance));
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

  await section('PR3 a kártya rajza: kevés, jól olvasható adat (a tulajdonos kérése, 2027-01-01)', async () => {
    const { createCanvas } = require('@napi-rs/canvas');
    const { drawRankCard, RANK_CARD_WIDTH, RANK_CARD_HEIGHT } = require(src('rankCard.js'));
    const base = {
      username: 'Zsombor', userId: '1', overallRank: 3, profileStats: { level: 44 }, extraStats: { praises: 12 }, creditBalance: 124500,
      textStats: { level: 22, xpIntoLevel: 300, xpForNextLevel: 1200 }, voiceStats: { level: 22, xpIntoLevel: 900, xpForNextLevel: 1200 },
      levelTier: { color: '#ff0000' },
    };
    const draw = (overrides = {}) => {
      const canvas = createCanvas(RANK_CARD_WIDTH, RANK_CARD_HEIGHT);
      const ctx = canvas.getContext('2d');
      const texts = [];
      const fillText = ctx.fillText.bind(ctx);
      ctx.fillText = (text, x, y) => {
        const width = ctx.measureText(text).width;
        const left = ctx.textAlign === 'right' ? x - width : x;
        texts.push({ text: String(text).replace(/\s/g, ' '), left, right: left + width, y });
        fillText(text, x, y);
      };
      drawRankCard(ctx, { ...base, ...overrides });
      const row = ctx.getImageData(0, 263, RANK_CARD_WIDTH, 1).data;
      let filled = 0;
      for (let x = 0; x < RANK_CARD_WIDTH; x += 1) if (row[x * 4] > 200 && row[x * 4 + 1] < 60) filled += 1;
      return { texts, words: texts.map((item) => item.text).slice(-9), filled: filled / (RANK_CARD_WIDTH - 108) };
    };
    const normal = draw();
    check('pontosan ennyi szöveg van rajta', normal.words.filter((word) => word !== 'ZS').join('|') === 'Szint|44|Zsombor|#3|Helyezés|124 500|Kredit|12|Dicséret', normal.words.join('|'));
    check('a sáv a közelebbi szintlépést mutatja (75%)', Math.abs(normal.filled - 0.75) < 0.02, String(normal.filled));
    check('XP nélkül üres a sáv', draw({ textStats: {}, voiceStats: null }).filled === 0);
    check('dicséret nélkül a helye sem látszik', !draw({ extraStats: { praises: 0 } }).words.includes('Dicséret'));
    check('helyezés és kredit nélkül sincs üres felirat', !/Helyezés|Kredit/.test(draw({ overallRank: null, creditBalance: null }).words.join()));
    const fancy = draw({ username: '𝓢𝓹𝓲𝓷𝓾𝓼 🔥' }).words;
    check('díszbetűs névnél sima betű, emoji nélkül', fancy.includes('Spinus'), fancy.join('|'));
    const huge = draw({ username: 'W'.repeat(32), overallRank: 99999, profileStats: { level: 1234 }, creditBalance: 987654321, extraStats: { praises: 123456 } });
    const overlap = huge.texts.some((a, i) => huge.texts.some((b, j) => i < j && Math.abs(a.y - b.y) < 40 && a.left < b.right && b.left < a.right
      && !(/^(Szint|W)/.test(a.text) && /^(Szint|W)/.test(b.text)) && Math.abs(a.y - b.y) < 2));
    const name = huge.texts.find((item) => /^WW.*…$/.test(item.text));
    const level = huge.texts.find((item) => item.text === '1 234');
    check('szélsőséges adatoknál sem ér össze semmi, és nem lóg ki', !overlap && name && name.right < level.left && huge.texts.every((item) => item.left >= 50 && item.right <= RANK_CARD_WIDTH - 50), JSON.stringify(huge.texts));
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
