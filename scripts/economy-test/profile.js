// /profil: a kártya adatai a valódi forrásokból (szint és helyezés mint a /rank, kredit, VIP-rang, Steam-kötés és 1v1 ELO,
// skinkvíz-rekord), más tag profilja, Steam-kötés nélkül, bot, kiesett ELO-szolgáltatás, kártyahiba, a valódi rajzoló.
// Csak olvas: a próba azt is ellenőrzi, hogy semmilyen egyenleg nem változik.
const path = require('path');
const { boot, createRunner } = require('./harness.js');

(async () => {
  const env = await boot({ seed: 83 });
  const { world } = env;
  const { check, section, expectConsole, finish } = createRunner(env);
  const src = (file) => path.join(__dirname, '..', '..', 'src', file);
  const realCard = require(src('services/profileCard.js'));
  const realBoard = require(src('services/leaderboardCard.js'));
  let cardFails = false;
  const rendered = [];
  env.stubModule('services/leaderboardCard.js', { ...realBoard, async loadAvatarImage() { return null; } });
  env.stubModule('services/profileCard.js', {
    ...realCard,
    async renderProfileCard(data) {
      rendered.push(data);
      if (cardFails) throw new Error('kamu rajzhiba');
      return Buffer.from('kamu-png');
    },
  });
  // 2026-11-18 óta nincs önálló /profil: a /rank kártya „Részletes profil” gombja nyitja (services/profilePanel.js). A
  // próbák a profil logikáját egy próbaparancson át futtatják (ugyanaz a showProfile), a gombot külön szakasz próbálja ki.
  const profilePanel = require(src('services/profilePanel.js'));
  const game = {
    data: { name: 'profil', toJSON: () => ({ name: 'profil' }) },
    execute: (interaction) => profilePanel.showProfile(interaction, interaction.options.getUser('tag') ?? interaction.user),
  };
  const scores = require(src('services/skinQuizScores.js'));
  const { VIP_ROLE_ID } = require(src('services/vipReward.js'));
  const raw = () => env.db.raw;
  // A valódi szervernek vannak rangjai (a szintszín a szint-rangból jön); a kamu szerveren üres lista.
  const { Collection } = require('discord.js');
  if (!world.guild.roles) world.guild.roles = { cache: new Collection() };

  const altOf = (message) => message?.attachments?.first()?.description ?? '';
  const fieldOf = (message, name) => {
    const match = new RegExp(`(?:^|\\| )${name}: ([^|]+)`).exec(altOf(message));
    // A számokban nem törő szóköz van (formatNumber): az összevetéshez sima szóközre cseréljük.
    return match ? match[1].trim().replace(/[\u00a0\u202f]/g, ' ') : null;
  };
  async function stats(user, { textXP = 0, voiceXP = 0, messages = 0, voiceSeconds = 0 } = {}) {
    await raw().run(
      `UPDATE user_stats SET text_xp = ?, voice_xp = ?, total_messages = ?, voice_seconds = ? WHERE guild_id = ? AND user_id = ?`,
      textXP, voiceXP, messages, voiceSeconds, world.guild.id, user.id,
    );
  }
  async function linkSteam(user, steamId64) {
    await raw().run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, ?, ?)', user.id, steamId64, Date.now(), Date.now());
  }
  const players = new Map();
  world.client.arenaRatings = {
    minDuels: 10,
    async getPlayer(steamId64) { return players.get(String(steamId64)) ?? null; },
  };
  async function profile(viewer, target) {
    const command = world.command(game, viewer, target ? { tag: target } : {});
    await env.advance(300);
    // Kész, ha a kártya kiment, vagy (hibánál) privát válasz jött – a bot a hibaüzeneteket privátban küldi.
    await env.until(() => (command.replyMessage && !command.replyMessage.loading) || command.privateTexts().length > 0, { maxMs: 30_000 });
    return command;
  }

  await section('PR1 teljes profil: szint, kredit, VIP, 1v1 ELO és mérleg, üzenetek, hang, skinkvíz', async () => {
    const user = await env.user('Profilos', 250_983);
    await stats(user, { textXP: 52_000, voiceXP: 31_000, messages: 12_840, voiceSeconds: 9200 * 60 });
    await linkSteam(user, '76561198000000001');
    players.set('76561198000000001', { steamId64: '76561198000000001', elo: 1342, rank: 5, wins: 87, losses: 54, duels: 141, minDuels: 10 });
    await scores.recordGame(world.guild.id, user.id, 'Profilos', { streak: 9, points: 45 });
    world.guild.members.cache.get(user.id).roles.cache.set(VIP_ROLE_ID, { id: VIP_ROLE_ID });
    const before = await env.balance(user);
    const { replyMessage: message } = await profile(user);
    const data = rendered[rendered.length - 1];
    check('a kártya kiment, alt-szöveggel', /^Profil \| Név: Profilos/.test(altOf(message)), altOf(message));
    check('kredit és VIP', fieldOf(message, 'Kredit') === '250 983' && fieldOf(message, 'VIP') === 'igen');
    check('1v1 ELO helyezéssel, mérleg', fieldOf(message, '1v1 ELO') === '1342 (#5)' && fieldOf(message, 'Mérleg') === '87–54', altOf(message));
    check('üzenetek, hangban töltött idő, skinkvíz', fieldOf(message, 'Üzenetek') === '12 840' && fieldOf(message, 'Hangban') === '153 óra' && fieldOf(message, 'Skinkvíz') === '9', altOf(message));
    check('a szint a /rank számításával egyezik (szöveg + hang)', Number(fieldOf(message, 'Szint')) === data.level && data.level > 0, `${fieldOf(message, 'Szint')}`);
    check('a rang (tier) neve és színe az ELO-ból', data.arena.tierName && /^#[0-9a-f]{6}$/i.test(data.arena.tierColor), JSON.stringify(data.arena));
    check('csak olvas: az egyenleg nem változott', (await env.balance(user)) === before);
  });

  await section('PR2 más tag profilja, Steam-kötés nélkül; bot; párbaj nélküli kötés', async () => {
    const viewer = await env.user('Nezo', 100);
    const target = await env.user('Celpont', 4321);
    await stats(target, { textXP: 900, messages: 40, voiceSeconds: 25 * 60 });
    const { replyMessage: message } = await profile(viewer, target);
    check('a megjelölt tag profilja jön', fieldOf(message, 'Név') === target.username && fieldOf(message, 'Kredit') === '4 321', altOf(message));
    check('Steam-kötés nélkül: „nincs Steam-kötés”, nem VIP', fieldOf(message, '1v1') === 'nincs Steam-kötés' && fieldOf(message, 'VIP') === 'nem');
    check('perces hangidő és üres skinkvíz', fieldOf(message, 'Hangban') === '25 perc' && fieldOf(message, 'Skinkvíz') === '–', altOf(message));
    const fresh = await env.user('Friss', 0);
    await linkSteam(fresh, '76561198000000002');
    const { replyMessage: freshMessage } = await profile(fresh);
    check('összekötött, de párbaj nélkül: „még nincs párbaja”', fieldOf(freshMessage, '1v1') === 'még nincs párbaja', altOf(freshMessage));
    const botTry = await profile(viewer, world.client.user);
    check('botnak nincs profilja (privát válasz)', /Botnak nincs profilja/.test(botTry.replyMessage?.text() ?? ''));
  });

  await section('PR3 kiesett ELO-szolgáltatás és kártyahiba: a parancs akkor is válaszol', async () => {
    expectConsole(/Profil: a kártya nem rajzolható/);
    const user = await env.user('Hibas', 777);
    await linkSteam(user, '76561198000000003');
    const saved = world.client.arenaRatings;
    world.client.arenaRatings = { minDuels: 10, async getPlayer() { throw new Error('adatbázis nem elérhető'); } };
    const { replyMessage: noArena } = await profile(user);
    check('ELO nélkül is kiment a kártya', fieldOf(noArena, '1v1') === 'még nincs párbaja' && fieldOf(noArena, 'Kredit') === '777', altOf(noArena));
    world.client.arenaRatings = null;
    const { replyMessage: noService } = await profile(user);
    check('ELO-szolgáltatás nélkül is kiment', fieldOf(noService, 'Kredit') === '777');
    world.client.arenaRatings = saved;
    expectConsole(/Profil: az adatok nem gyűjthetők/);
    const savedRoles = world.guild.roles;
    world.guild.roles = undefined;
    const broken = await profile(user);
    world.guild.roles = savedRoles;
    check('váratlan adathibánál is válaszol, privátban (nem marad „gondolkodik…”)', broken.privateTexts().some((text) => /most nem készíthető el/.test(text)),
      broken.privateTexts().join(' / '));
    cardFails = true;
    const { replyMessage: fallback } = await profile(user);
    cardFails = false;
    check('kártyahibánál szöveges tartalék', /Kredit: 777/.test(fallback.text()), fallback.text());
  });

  await section('PR4 a valódi kártya kirajzolódik (teljes, üres, hosszú név, rang nélkül)', async () => {
    const base = { name: 'Zsolt', seed: '1', level: 27, levelColor: '#4ade80', serverRank: 3, joinedAt: '2023-05-03T10:00:00Z', credits: 250983, messages: 12840, voiceMinutes: 9200, quizBest: 9 };
    const views = [
      { ...base, vip: true, arena: { linked: true, elo: 1342, rank: 5, tierName: 'Distinguished Master Guardian', tierColor: '#7fa8ff', wins: 87, losses: 54, duels: 141, minDuels: 10 } },
      { ...base, vip: false, arena: { linked: false }, quizBest: 0, name: 'NagyonHosszúNevűJátékosAkiNemFérKi' },
      { ...base, vip: false, arena: { linked: true, elo: 1000, rank: null, tierName: 'Gold Nova III', tierColor: '#e8bd54', wins: 3, losses: 2, duels: 5, minDuels: 10 }, serverRank: null, joinedAt: null },
    ];
    let ok = 0;
    for (const view of views) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await realCard.renderProfileCard(view);
      if (buffer.length > 10_000) ok += 1;
    }
    check('mind a három kártya elkészül', ok === views.length, `${ok}/${views.length}`);
  });

  await section('PR5 a /profil kártya (a /rank és a /kredit helyett) „Részletes profil” gombja', async () => {
    const rank = env.load('profil');
    const owner = await env.user('Rangos', 4321);
    await stats(owner, { textXP: 5000, voiceXP: 2000, messages: 321 });
    const command = world.command(rank, owner, {});
    // A rangkártya rajzolása valódi időt kér (a virtuális óra tekerése a rajzoló időkorlátját futtatná le): valódi időben várunk.
    const { real } = require('./clock.js');
    const deadline = real.dateNow() + 30_000;
    while (real.dateNow() < deadline && !(command.replyMessage && !command.replyMessage.loading && command.replyMessage.buttons().length > 0)) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { real.setTimeout(resolve, 20); });
    }
    const button = command.replyMessage?.buttons().find((b) => b.label === 'Részletes profil');
    check('a rangkártya alatt ott a „Részletes profil” gomb, a kártya gazdájára szólva', button?.customId === `profil:open:${owner.id}`, JSON.stringify(command.replyMessage?.buttons()));
    // Egy másik tag nyomja meg (az index.js kezeli): ő privátban kapja a kártya gazdájának profilját.
    const viewer = await env.user('Nezelodo', 0);
    const press = world.press(viewer, command.replyMessage, button.customId);
    check('a gombot a profil-kezelő ismeri fel', profilePanel.isProfileButton(button.customId));
    const done = profilePanel.handleProfileButton(press);
    await env.until(() => (press.replyMessage && !press.replyMessage.loading) || press.privateTexts().length > 0, { maxMs: 30_000 });
    await done;
    check('privát válasz (csak a megnyomó látja)', press.replyMessage?.ephemeral === true);
    check('a kártya gazdájának profilja (név, kredit)', /Név: Rangos/.test(altOf(press.replyMessage)) && fieldOf(press.replyMessage, 'Kredit') === '4 321', altOf(press.replyMessage));
    // 2026-11-18: a /rank és a /kredit a /profil lett: a kártya adataiban a kredit, a részletes profilban a kifizetés részletei.
    check('a /profil parancs neve', rank.data.toJSON().name === 'profil');
    const { collectRankCardData } = require(src('commands/profil.js'));
    const card = await collectRankCardData(world.guild, owner, world.guild.members.cache.get(owner.id));
    check('a kártya adataiban a kreditegyenleg (a jobb oszlopba)', card.cardOptions.creditBalance === 4321, String(card.cardOptions.creditBalance));
    const detail = rendered[rendered.length - 1];
    check('a részletes profilban a következő szintért járó jutalom és az utolsó kifizetés', Number.isFinite(detail?.nextReward) && detail.nextReward > 0
      && 'lastPayoutAt' in detail, JSON.stringify({ nextReward: detail?.nextReward, lastPayoutAt: detail?.lastPayoutAt }));
    const bogus = world.press(viewer, command.replyMessage, 'profil:open:123');
    await profilePanel.handleProfileButton(bogus);
    check('hibás azonosítóval nem történik semmi', !bogus.replyMessage);
  });

  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
