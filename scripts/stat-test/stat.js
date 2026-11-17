// /stat (2026-11-17): képes CS2- és FACEIT-kártya kamu Steam- és FACEIT-adatokkal. A parancs valódi, a Steam-, FACEIT- és
// összekötés-szolgáltatás kamu (nincs hálózat, nincs API-kulcs). A kártyarajzoló a folyamat-próbákban gyors helyettesítő
// (a megkapott adatokat megjegyzi), a valódit az ST4 próbálja ki.
// Futtatás: node scripts/stat-test/stat.js
const path = require('path');
const { boot, createRunner } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 7 });
  const { world } = env;
  const { check, section, finish, expectConsole } = createRunner(env);
  const SRC = path.join(__dirname, '..', '..', 'src', 'services');

  class SteamServiceError extends Error {
    constructor(message, { code } = {}) { super(message); this.code = code; }
  }
  class FaceitServiceError extends Error {
    constructor(message, { code } = {}) { super(message); this.code = code; }
  }
  const cs2Fixture = {
    steamId: '76561198000000001',
    displayName: 'Próba Játékos',
    profileUrl: 'https://steamcommunity.com/profiles/76561198000000001',
    avatar: null,
    level: 42,
    profileRank: 38,
    countryCode: 'HU',
    accountCreatedAt: 1399100000,
    statsFetchedAt: Date.now(),
    bans: { communityBanned: false, vacBans: 0, gameBans: 0, economyBan: 'none', daysSinceLastBan: 0 },
    totals: {
      kd: 1.24, winRate: 51.8, kills: 48213, deaths: 38880, headshotPercent: 47, knifeKills: 120,
      timePlayedSeconds: 4_622_400, mvps: 5120, matches: 2344, accuracy: 18.4,
    },
  };
  const faceitFixture = {
    nickname: 'probajatekos', steamId: cs2Fixture.steamId, avatar: null, faceitElo: 1842, skillLevel: 8, region: 'EU',
    lifetime: { matches: 812, winRate: 53, kdRatio: 1.18, headshotPercent: 49, recentResults: ['1', '1', '0', '1', '0', '0', '1', '1', '1', '0'] },
  };
  const state = { cs2: cs2Fixture, faceit: faceitFixture, faceitConfigured: true, links: new Map() };
  env.stubModule('services/steam.js', {
    async getCs2StatsBySteamId() { return JSON.parse(JSON.stringify(state.cs2)); },
    isSteamConfigured: () => true,
    async resolveSteamId64(value) { return value; },
    SteamServiceError,
  });
  env.stubModule('services/faceit.js', {
    async getFaceitStatsBySteamId() {
      if (!state.faceit) throw new FaceitServiceError('nincs', { code: 'FACEIT_PLAYER_NOT_FOUND' });
      return JSON.parse(JSON.stringify(state.faceit));
    },
    isFaceitConfigured: () => state.faceitConfigured,
    FaceitServiceError,
  });
  env.stubModule('services/steamLinkService.js', {
    SteamLinkConflictError: class extends Error {},
    async getLinkedSteamId(id) { return state.links.get(id)?.steamId ?? null; },
    async isLinkShared(id) { return Boolean(state.links.get(id)?.shared); },
    async removeLinkedSteamId(id) { return state.links.delete(id); },
    async setLinkShared(id, shared) { const link = state.links.get(id); if (link) link.shared = shared; },
    async setLinkedSteamId(id, steamId) { state.links.set(id, { steamId, shared: false }); },
  });
  const realCard = require(path.join(SRC, 'statCard.js'));
  const cards = { calls: [], fail: 0 };
  env.stubModule('services/statCard.js', {
    ...realCard,
    async renderCs2StatCard(view) {
      cards.calls.push({ kind: 'cs2', view });
      if (cards.fail > 0) { cards.fail -= 1; throw new Error('kamu rajzolási hiba'); }
      return Buffer.from('kamu-cs2');
    },
    async renderFaceitStatCard(view) {
      cards.calls.push({ kind: 'faceit', view });
      if (cards.fail > 0) { cards.fail -= 1; throw new Error('kamu rajzolási hiba'); }
      return Buffer.from('kamu-faceit');
    },
  });
  const stat = env.load('stat');
  const altOf = (message) => message?.attachments?.first()?.description ?? '';

  async function run(user, options) {
    const command = world.command(stat, user, options);
    await env.advance(2000);
    return command;
  }

  await section('ST1 CS2-kártya: adatok, egy kép, fülek és profil-linkek', async () => {
    const user = await env.user('Statos', 0);
    const before = cards.calls.length;
    const command = await run(user, { steam: cs2Fixture.steamId });
    const message = command.replyMessage;
    const cs2 = cards.calls.slice(before).find((call) => call.kind === 'cs2')?.view;
    check('a CS2-kártya adatai: név, szint, tiszta fiók, K/D jó, nyerési arány közepes, ország kód (zászló-emoji nélkül)',
      cs2?.name === 'Próba Játékos' && cs2.steamLevel === '42' && cs2.clean === true && cs2.hero[0].tone === 'good'
      && cs2.hero[1].tone === 'warn' && cs2.country === 'HU' && cs2.tiles.length === 6, JSON.stringify(cs2));
    check('a válasz egy képpel (CS2), leírással', message?.attachments?.size === 1 && message.attachments.first().name === 'cs2-statisztika.png'
      && /CS2 statisztika \| Próba Játékos \| K\/D: 1,24/.test(altOf(message)) && /Tiltás: nincs/.test(altOf(message)), altOf(message));
    const labels = message.buttons().map((button) => button.label);
    check('gombok: CS2 (aktív, tiltva), FACEIT, Steam-profil, FACEIT-profil', ['CS2', 'FACEIT', 'Steam-profil', 'FACEIT-profil'].every((label) => labels.includes(label))
      && message.buttons().find((button) => button.label === 'CS2').disabled === true, labels.join(', '));
    world.click(user, message, 'FACEIT');
    await env.advance(1000);
    check('FACEIT fülre váltva a FACEIT-kép látszik (egy kép)', message.attachments.size === 1 && message.attachments.first().name === 'faceit-statisztika.png'
      && /FACEIT statisztika \| probajatekos \| Szint: 8 \| ELO: 1[\s  ]?842/.test(altOf(message)) && /Utolsó 10 meccs: GY GY V/.test(altOf(message)), altOf(message));
    const faceit = cards.calls.slice(before).find((call) => call.kind === 'faceit')?.view;
    check('a FACEIT-kártya adatai: szint 8, 10 meccs, K/D jó', faceit?.level === 8 && faceit.recent.length === 10 && faceit.tiles[2].tone === 'good', JSON.stringify(faceit));
    check('a két kép előre elkészült, a váltás nem rajzolt újra', cards.calls.length - before === 2, `${cards.calls.length - before} rajzolás`);
  });

  await section('ST2 tiltott fiók és FACEIT nélkül: „TILTÁS”, nincs FACEIT fül', async () => {
    state.cs2 = { ...cs2Fixture, displayName: 'Csalo', bans: { communityBanned: false, vacBans: 1, gameBans: 0, economyBan: 'none', daysSinceLastBan: 412 } };
    state.faceit = null;
    const user = await env.user('Masik', 0);
    const before = cards.calls.length;
    const command = await run(user, { steam: '76561198000000002' });
    const view = cards.calls.slice(before).find((call) => call.kind === 'cs2')?.view;
    check('a kártyán TILTÁS, a VAC-nál a napok', view?.clean === false && view.bans.find((ban) => ban.label === 'VAC')?.banned === true
      && /412 napja/.test(view.bans.find((ban) => ban.label === 'VAC').detail), JSON.stringify(view?.bans));
    check('nincs FACEIT fül, a leírás a tiltást mutatja', !command.replyMessage.buttons().some((button) => button.label === 'FACEIT')
      && /Tiltás: VAC/.test(altOf(command.replyMessage)), altOf(command.replyMessage));
    state.cs2 = cs2Fixture;
    state.faceit = faceitFixture;
  });

  await section('ST3 a kép nem rajzolható: a régi szöveges kártya', async () => {
    expectConsole(/\/stat: a kártya nem rajzolható/);
    const user = await env.user('Tartalek', 0);
    cards.fail = 2;
    const command = await run(user, { steam: cs2Fixture.steamId });
    check('szöveges CS2-kártya, kép nélkül', command.replyMessage.attachments.size === 0 && /Azonosítók/.test(command.replyMessage.text()), command.replyMessage.text());
  });

  await section('ST4 a valódi rajzoló érvényes képet ad', async () => {
    let bad = 0;
    for (const call of cards.calls) {
      const fn = call.kind === 'cs2' ? realCard.renderCs2StatCard : realCard.renderFaceitStatCard;
      const png = await fn(call.view); // eslint-disable-line no-await-in-loop
      if (!(Buffer.isBuffer(png) && png.subarray(1, 4).toString() === 'PNG' && png.length > 20_000)) bad += 1;
    }
    check(`${cards.calls.length} kártya (CS2, tiltott CS2, FACEIT) érvényes PNG`, bad === 0 && cards.calls.length >= 4, `${bad} hibás`);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
