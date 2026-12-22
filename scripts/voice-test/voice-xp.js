// A hangszobás XP elszámolása (src/voiceTracker.js) kamu szobákkal, memóriás adatbázissal és virtuális órával.
//
//   node scripts/voice-test/voice-xp.js
//
// Amit ellenőriz: a kilépésig, némításig és szobaváltásig bent töltött idő is jár (egész 30 mp-es egységekben); egyedül,
// némítva és AFK-szobában nem jár; a percenkénti kör és a kilépés nem számolja el kétszer ugyanazt az időt; egy sikertelen
// mentés ideje a következő körben pótlódik; az XP-booster a kör közben és kilépéskor is számít.
const path = require('path');
const { boot, createRunner } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 17 });
  const { check, section, finish } = createRunner(env);
  const { Collection } = require('discord.js');
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const VoiceTracker = require(src('voiceTracker.js'));
  const { setActiveEffect, EFFECT_TYPES } = require(src('services/activeEffects.js'));
  const { initDatabase } = env.database;

  const GUILD_ID = '1111997202513006613';
  const guild = { id: GUILD_ID };
  const channels = new Collection();
  const client = { channels: { cache: channels, fetch: async () => null }, emit: () => {} };
  const makeChannel = (id) => {
    const channel = { id, members: new Collection(), isVoiceBased: () => true };
    channels.set(id, channel);
    return channel;
  };
  const room = makeChannel('9001');
  const second = makeChannel('9002');
  const afk = makeChannel('9003');
  const tracker = () => new VoiceTracker(client, { xpPerMinute: 60, afkChannelIds: [afk.id], channelMultipliers: new Map(), maxAwardMultiplier: 1.2 });

  let counter = 5000;
  const makeMember = () => {
    counter += 1;
    const member = { id: String(counter), guild, user: { bot: false } };
    member.voice = { id: member.id, member, channel: null, channelId: null };
    return member;
  };
  // Állapotváltozás: a régi állapot másolata és az új, a szoba taglistájával együtt.
  async function change(voice, member, patch) {
    const before = { ...member.voice };
    const next = { ...member.voice, ...patch };
    if ('channel' in patch) next.channelId = patch.channel?.id ?? null;
    if (before.channel !== next.channel) {
      before.channel?.members.delete(member.id);
      next.channel?.members.set(member.id, member);
    }
    member.voice = next;
    await voice.handleVoiceStateUpdate(before, next);
  }
  const xpOf = async (member) => {
    const row = await env.db.raw.get('SELECT voice_xp AS xp, voice_seconds AS seconds FROM user_stats WHERE guild_id = ? AND user_id = ?', GUILD_ID, member.id);
    return { xp: Number(row?.xp ?? 0), seconds: Number(row?.seconds ?? 0) };
  };
  async function pair(voice, channel = room) {
    const a = makeMember();
    const b = makeMember();
    await change(voice, a, { channel });
    await change(voice, b, { channel });
    return [a, b];
  }
  async function leaveAll(voice, ...members) {
    for (const member of members) {
      // eslint-disable-next-line no-await-in-loop
      if (member.voice.channel) await change(voice, member, { channel: null });
    }
  }

  await section('HX1 kilépés: az utolsó kör óta bent töltött idő is jár', async () => {
    const voice = tracker();
    voice.start();
    const [a, b] = await pair(voice);
    await env.advance(60_000 + 45_000);
    await change(voice, a, { channel: null });
    const left = await xpOf(a);
    check('105 mp bent: 90 mp (3 egység) jár', left.seconds === 90 && left.xp === 90, JSON.stringify(left));
    const other = await xpOf(b);
    check('az egyedül maradt társ ideje is elszámolódik', other.seconds === 90 && other.xp === 90, JSON.stringify(other));
    await env.advance(5 * 60_000);
    check('egyedül és kilépve nem jár több', (await xpOf(b)).seconds === 90 && (await xpOf(a)).seconds === 90);
    await leaveAll(voice, b);
    voice.stop();
  });

  await section('HX2 némítás, szobaváltás, AFK, túl rövid idő', async () => {
    const voice = tracker();
    voice.start();
    const [a, b] = await pair(voice);
    await env.advance(40_000);
    await change(voice, a, { selfMute: true });
    check('40 mp után némítva: 30 mp jár', (await xpOf(a)).seconds === 30, JSON.stringify(await xpOf(a)));
    await env.advance(3 * 60_000);
    check('némítva nem jár', (await xpOf(a)).seconds === 30);
    await change(voice, a, { selfMute: false });
    await env.advance(20_000);
    await change(voice, a, { channel: null });
    check('a 20 mp-es visszatérés kevés (30 mp a legkisebb egység)', (await xpOf(a)).seconds === 30);
    await leaveAll(voice, b);

    const [c, d] = await pair(voice);
    await env.advance(35_000);
    await change(voice, c, { channel: afk });
    check('AFK-szobába lépve az addigi idő jár', (await xpOf(c)).seconds === 30);
    await env.advance(3 * 60_000);
    check('az AFK-szobában nem jár', (await xpOf(c)).seconds === 30);
    await leaveAll(voice, c, d);

    const [e, f] = await pair(voice);
    const [g, h] = await pair(voice, second);
    await env.advance(50_000);
    await change(voice, e, { channel: second });
    await env.advance(5 * 60_000);
    await leaveAll(voice, e, f, g, h);
    check('szobaváltásnál az idő folyamatosan számít', (await xpOf(e)).seconds === 330, JSON.stringify(await xpOf(e)));
    voice.stop();
  });

  await section('HX3 a percenkénti kör és a kilépés ugyanabban a pillanatban: nincs dupla elszámolás', async () => {
    const voice = tracker();
    let wrong = 0;
    for (let i = 0; i < 20; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const [a, b] = await pair(voice);
      // eslint-disable-next-line no-await-in-loop
      await env.advance(60_000);
      env.db.latencyMs = 40;
      const tick = voice.runTick();
      const leaving = change(voice, a, { channel: null });
      const back = change(voice, a, { channel: room });
      // eslint-disable-next-line no-await-in-loop
      await env.advance(10_000);
      // eslint-disable-next-line no-await-in-loop
      await Promise.all([tick, leaving, back]);
      env.db.latencyMs = 0;
      // eslint-disable-next-line no-await-in-loop
      if ((await xpOf(a)).seconds !== 60) wrong += 1;
      if (!voice.sessions.get(`${GUILD_ID}:${a.id}`)?.eligible) wrong += 1;
      // eslint-disable-next-line no-await-in-loop
      await leaveAll(voice, a, b);
    }
    check('20-ból 20-szor pontosan egyszer, és a visszalépő új munkamenete él', wrong === 0, `${wrong} eltérés`);
  });

  await section('HX4 sikertelen mentés: az idő a következő körben pótlódik', async () => {
    const voice = tracker();
    const [a, b] = await pair(voice);
    await env.advance(60_000);
    env.db.fail({ match: /voice_seconds = voice_seconds/, times: 1 });
    await voice.runTick();
    check('hiba: nem íródott jóvá', (await xpOf(a)).seconds === 0);
    await env.advance(60_000);
    await voice.runTick();
    check('a következő kör mindkét percet elszámolja', (await xpOf(a)).seconds === 120 && (await xpOf(b)).seconds === 120, JSON.stringify(await xpOf(a)));
    await leaveAll(voice, a, b);
  });

  await section('HX5 XP-booster: a körben és kilépéskor is', async () => {
    const voice = tracker();
    const [a, b] = await pair(voice);
    await setActiveEffect(await initDatabase(), GUILD_ID, a.id, EFFECT_TYPES.XP_BOOST, 0.5, 60 * 60_000);
    await env.advance(60_000);
    await voice.runTick();
    await env.advance(60_000);
    await leaveAll(voice, a, b);
    check('2 perc: 180 XP boosterrel, 120 nélküle', (await xpOf(a)).xp === 180 && (await xpOf(b)).xp === 120, JSON.stringify([await xpOf(a), await xpOf(b)]));
  });

  await section('HX6 megszűnt szoba: az addigi idő jár, a munkamenet lezárul', async () => {
    const voice = tracker();
    const temp = makeChannel('9009');
    const [a, b] = await pair(voice, temp);
    await env.advance(60_000);
    channels.delete(temp.id);
    await voice.runTick();
    check('jár a perc, a munkamenet törlődött', (await xpOf(a)).seconds === 60 && !voice.sessions.has(`${GUILD_ID}:${a.id}`) && !voice.sessions.has(`${GUILD_ID}:${b.id}`));
  });

  await section('HX7 újraindulás: a már bent ülőknek is számít az idő', async () => {
    const before = tracker();
    const [a, b] = await pair(before);
    const voice = tracker();
    voice.start();
    await voice.syncGuild({ channels: { cache: channels } });
    await env.advance(3 * 60_000);
    check('állapotváltozás nélkül is jár a 3 perc', (await xpOf(a)).seconds === 180 && (await xpOf(b)).seconds === 180, JSON.stringify(await xpOf(a)));
    await voice.syncGuild({ channels: { cache: channels } });
    await env.advance(60_000);
    check('az ismételt összevetés nem nullázza és nem duplázza', (await xpOf(a)).seconds === 240);
    voice.stop();
  });

  finish();
})();
