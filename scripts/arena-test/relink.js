// Egy tag átkötése egy másik 1v1-profilra (src/services/arenaRelink.js; a tulajdonos kérése, 2026-12-25) kamu adatokkal.
//   node scripts/arena-test/relink.js
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 7, start: Date.UTC(2026, 11, 25, 12, 0, 0) });
  const { check, section, finish } = createRunner(env);
  const { ArenaRatings } = require(src('services/arenaRatings.js'));
  const { getJsonState } = require(src('database.js'));
  const { profileSlug } = require(src('services/arenaProfileSlug.js'));
  const { getSteamLinkInfo, setLinkShared } = require(src('services/steamLinkService.js'));
  const { ArenaPresence } = require(src('services/arenaPresence.js'));
  const { runPlaytimeFixes, runRelinks, RELINK_KEY } = require(src('services/arenaRelink.js'));
  const guildId = env.world.guild.id;
  const db = env.db.raw;
  const ratings = new ArenaRatings({ guildId, pairDailyLimit: 20, minDuels: 1 });
  const [OLD, MAIN, OTHER] = ['76561198000000011', '76561198000000022', '76561198000000033'];
  const [ME, SOMEONE] = ['100000000000000011', '100000000000000033'];
  let seq = 0;
  const duel = async (winner, loser) => {
    seq += 1;
    await ratings.recordDuel({ winner: { steamId64: winner, name: winner.slice(-2) }, loser: { steamId64: loser, name: loser.slice(-2) }, weapon: 'ak47', headshot: true, occurredAt: Date.now(), eventKey: `e${seq}` });
    await env.advance(60_000);
  };
  await duel(OLD, OTHER);
  for (let i = 0; i < 4; i += 1) await duel(MAIN, OTHER);
  const link = (discordId, steamId) => db.run('INSERT INTO user_steam_links (discord_id, steam_id64, linked_at, updated_at) VALUES (?, ?, 1, 1)', discordId, steamId);
  await link(ME, OLD);
  await setLinkShared(ME, true);

  const TOKEN = 'kamu-titok';
  const slug = (id) => profileSlug(TOKEN, id);
  let refreshed = 0;
  const client = { arenaRatings: ratings, arenaWebsite: { token: TOKEN, lastFullAt: 5, refreshAll: async () => { refreshed += 1; } } };
  const run = async (request) => (await runRelinks(client, { requests: [request] }))[0].status;
  const stats = async () => JSON.stringify([await db.all('SELECT * FROM arena_players ORDER BY steam_id64'), await db.all('SELECT * FROM arena_duels'), await db.all('SELECT * FROM arena_playtime')]);
  const before = await stats();

  await section('Átkötés', async () => {
  check('ismeretlen profilnál nem történik semmi', await run({ id: 'x', from: slug(OLD), to: '0000000000' }) === 'not-found');
  check('összekötés nélküli forrásnál nem történik semmi', await run({ id: 'y', from: slug(OTHER), to: slug(MAIN) }) === 'not-linked');
  await link(SOMEONE, OTHER);
  check('más tag profilját nem veszi el', await run({ id: 'z', from: slug(OLD), to: slug(OTHER) }) === 'conflict');
  check('a sikertelenek után a tag a régi profilján van', (await getSteamLinkInfo(ME)).steamId === OLD);
  const guild = { id: guildId, ownerId: ME, members: { fetch: async (id) => ({ id, roles: { cache: new Map() } }) } };
  client.guilds = { cache: new Map([[guildId, guild]]) };
  check('admin átkötése így nem megy', await run({ id: 'w', from: slug(OLD), to: slug(MAIN) }) === 'staff');
  guild.ownerId = SOMEONE;
  const request = { id: 'a', from: slug(OLD), to: slug(MAIN) };
  check('a tag átkerül a másik profilra', await run(request) === 'done' && (await getSteamLinkInfo(ME)).steamId === MAIN);
  const info = await getSteamLinkInfo(ME);
  check('nem igazolt, és nincs megosztva', info.verified === false && info.shared === false);
  check('a profil a tag nevén szerepel a ranglistán', (await ratings.getRankedPlayers()).find((p) => p.steamId64 === MAIN)?.discordId === ME);
  check('ELO, párbajok, játékidő változatlan', await stats() === before);
  check('a korábbi összekötés megmarad a visszavonáshoz', (await getJsonState(`${RELINK_KEY}:a`)).from === OLD);
  check('a weboldal egyszer, teljesen frissül', refreshed === 1 && client.arenaWebsite.lastFullAt === 0);
  check('másodszorra nem fut le', await run(request) === 'already' && refreshed === 1);
  check('más tag összekötése nem változik', (await getSteamLinkInfo(SOMEONE)).steamId === OTHER);
  });

  await section('Játékidő pótlása', async () => {
    const presence = new ArenaPresence({ guildId });
    const fix = async (id, steamId) => (await runPlaytimeFixes(client, { requests: [{ id, slug: slug(steamId), seconds: 11_160 }] }))[0].status;
    const time = async (id) => (await presence.playtimeOf([id])).get(id);
    await db.run('INSERT INTO arena_playtime (guild_id, steam_id64, seconds, estimated_seconds, first_seen_at, last_seen_at) VALUES (?, ?, 100, 20, 1, 1)', guildId, OTHER);
    check('hiányzó játékidőnél pontosan 3,1 óra lesz', await fix('p', MAIN) === 'done' && await time(MAIN) === 11_160);
    check('másodszorra nem adódik hozzá', await fix('p', MAIN) === 'already' && await time(MAIN) === 11_160);
    check('a többiek játékideje nem változik', await time(OTHER) === 120 && await time(OLD) === undefined);
    check('meglévő időhöz hozzáadódik', await fix('q', OTHER) === 'done' && await time(OTHER) === 11_280);
  });
  await finish();
})().catch((error) => { console.error(error); process.exit(1); });
