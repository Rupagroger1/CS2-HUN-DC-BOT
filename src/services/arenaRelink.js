// Egy tag Discord-fiókjának átkötése egy másik 1v1-profilra, kérésenként egyszer, a bot indulásakor. A tulajdonos kérése
// (2026-12-25): egy játékos a Discordjával egy másik Steam-fiókjának a profilját látta; a saját (jobb) profilja kerüljön a
// neve alá. Csak a Steam-összekötés (user_steam_links) változik: a profilok ELO-ja, párbajai és játékideje érintetlen.
//
// - A profilokat a weboldali címük (slug, arenaProfileSlug.js) jelöli, így SteamID nem kerül a nyilvános kódba.
// - Nem igazolt összekötés lesz: a tag a /párosítás paranccsal erősítheti meg Steam-belépéssel. A megosztása kikapcsol.
// - Ha a célprofil közben valaki máshoz lett kötve, vagy a régi már nincs a taghoz kötve, nem történik semmi.
// - Admin átkötése így nem megy (a játékbeli admin jog is az összekötésen át jár): ahhoz Steam-belépés kell.
// - A korábbi összekötés az app_state-ben megmarad, így visszavonható.
//
// Ugyanitt: hiányzó játékidő pótlása (a tulajdonos kérése, 2026-12-25). Aki csak a mérés bevezetése (2026-12-07) előtt
// játszott, annak nincs játékidő-sora. A megadott idő a becsült részhez (estimated_seconds) adódik, egyszer.
const { getJsonState, initDatabase, setJsonState, withTransaction } = require('../database');
const { setLinkShared } = require('./steamLinkService');
const { profileSlug } = require('./arenaProfileSlug');
const { rankOf } = require('./arenaAdmins');
const { refreshEverywhere } = require('./arenaRefresh');

const RELINK_KEY = 'arena_relink';
const RELINK_REQUESTS = Object.freeze([
  Object.freeze({ id: '2026-12-25-1', from: 'ed3f75a5b7', to: 'e0a0680894' }),
]);

// { status: 'idle' | 'already' | 'not-found' | 'not-linked' | 'conflict' | 'staff' | 'done' }
async function runRelink(client, request, { now = Date.now() } = {}) {
  const guildId = client?.arenaRatings?.guildId;
  const token = client?.arenaWebsite?.token;
  if (!guildId || !token) return { status: 'idle' };
  const key = `${RELINK_KEY}:${request.id}`;
  if (await getJsonState(key)) return { status: 'already' };

  const db = await initDatabase();
  const rows = await db.all('SELECT steam_id64 AS steamId64 FROM arena_players WHERE guild_id = ?', guildId);
  const bySlug = new Map(rows.map((row) => [profileSlug(token, row.steamId64), String(row.steamId64)]));
  const from = bySlug.get(request.from);
  const to = bySlug.get(request.to);
  if (!from || !to) return { status: 'not-found' };

  const guild = client.guilds?.cache?.get(guildId);
  const owner = await db.get('SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ?', from);
  const member = owner ? await guild?.members?.fetch?.(String(owner.discordId)).catch(() => null) : null;
  if (member && rankOf(member, guild)) return { status: 'staff' };

  const outcome = await withTransaction('1v1-profil átkötése', async () => {
    const tx = await initDatabase();
    if ((await tx.all('SELECT discord_id FROM user_steam_links WHERE steam_id64 = ?', to)).length) return { status: 'conflict' };
    const links = await tx.all('SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ?', from);
    if (links.length !== 1) return { status: 'not-linked' };
    const discordId = String(links[0].discordId);
    await tx.run('UPDATE user_steam_links SET steam_id64 = ?, updated_at = ? WHERE discord_id = ?', to, now, discordId);
    return { status: 'done', discordId };
  });
  if (outcome.status !== 'done') return { status: outcome.status };
  await setJsonState(key, { at: now, discordId: outcome.discordId, from, to });
  await setLinkShared(outcome.discordId, false).catch(() => {});

  // A profilok: egy épp futó szinkron még a régi összekötéssel dolgozik, azt megvárjuk, utána teljes frissítés.
  const website = client.arenaWebsite;
  await Promise.resolve(website.profileInflight).catch(() => {});
  website.lastFullAt = 0;
  await refreshEverywhere(client);
  return { status: 'done' };
}

const PLAYTIME_KEY = 'arena_playtime_fix';
const PLAYTIME_REQUESTS = Object.freeze([
  Object.freeze({ id: '2026-12-25-1', slug: 'e0a0680894', seconds: 11_160 }),   // 3,1 óra
]);

// { status: 'idle' | 'already' | 'not-found' | 'done' }
async function runPlaytimeFix(client, request, { now = Date.now() } = {}) {
  const guildId = client?.arenaRatings?.guildId;
  const website = client?.arenaWebsite;
  if (!guildId || !website?.token) return { status: 'idle' };
  const key = `${PLAYTIME_KEY}:${request.id}`;
  const applied = async (db) => Boolean(await db.get('SELECT state_key FROM app_state WHERE state_key = ?', key));
  const status = await withTransaction('1v1 játékidő pótlása', async () => {
    const db = await initDatabase();
    if (await applied(db)) return 'already';
    const rows = await db.all('SELECT steam_id64 AS steamId64 FROM arena_players WHERE guild_id = ?', guildId);
    const steamId64 = rows.map((row) => String(row.steamId64)).find((id) => profileSlug(website.token, id) === request.slug);
    if (!steamId64) return 'not-found';
    await db.run(
      `INSERT INTO arena_playtime (guild_id, steam_id64, seconds, estimated_seconds, first_seen_at, last_seen_at)
       VALUES (?, ?, 0, ?, ?, ?)
       ON CONFLICT(guild_id, steam_id64) DO UPDATE SET estimated_seconds = estimated_seconds + excluded.estimated_seconds`,
      guildId, steamId64, request.seconds, now, now,
    );
    await db.run('INSERT INTO app_state (state_key, state_json, updated_at) VALUES (?, ?, ?)',
      key, JSON.stringify({ at: now, steamId64, seconds: request.seconds }), now);
    return 'done';
  });
  if (status === 'done') {
    await Promise.resolve(website.profileInflight).catch(() => {});
    website.lastFullAt = 0;
    await refreshEverywhere(client);
  }
  return { status };
}

async function runPlaytimeFixes(client, { requests = PLAYTIME_REQUESTS } = {}) {
  const results = [];
  for (const request of requests) {
    // eslint-disable-next-line no-await-in-loop
    const { status } = await runPlaytimeFix(client, request);
    if (status !== 'already') console.log(`1v1 játékidő pótlása (${request.id}): ${status}`);
    results.push({ id: request.id, status });
  }
  return results;
}

async function runRelinks(client, { requests = RELINK_REQUESTS, now } = {}) {
  const results = [];
  for (const request of requests) {
    // eslint-disable-next-line no-await-in-loop
    const { status } = await runRelink(client, request, now ? { now } : {});
    if (status !== 'already') console.log(`1v1-profil átkötése (${request.id}): ${status}`);
    results.push({ id: request.id, status });
  }
  return results;
}

module.exports = { PLAYTIME_KEY, PLAYTIME_REQUESTS, RELINK_KEY, RELINK_REQUESTS, runPlaytimeFixes, runRelink, runRelinks };
