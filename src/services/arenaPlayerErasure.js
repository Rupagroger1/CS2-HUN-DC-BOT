// Egy játékos 1v1-adatainak (játékszerver) törlése, egyszer, a bot indulásakor. A tulajdonos kérése (2026-12-16): „teljesen
// törölnéd az összes hozzám kapcsolódó szerveradatot: az ELO-pontjaimat, rangomat, statisztikáimat, játékidőmet,
// előzményeimet, valamint minden tulajdonosi, adminisztrátori és egyéb jogosultságomat … amikor legközelebb felcsatlakozom
// a szerverre, a rendszer teljesen új játékosként kezeljen … A szerver működését és más játékosok adatait természetesen ne
// érintse a törlés.” A döntései: csak a játékszerver adatai (a Discord-oldali kredit, szint, tárgyak maradnak); a közös
// párbajok névtelenítve maradnak (a többiek előzménye ép); a Steam-összekötés is törlődik (a Discord-szerver tulajdonosa
// ezen át kapja a játékban a tulajdonosi rangot, arenaAdmins.js).
//
// 1. Adatbázis, egy tranzakcióban: az ELO-sor (arena_players: ELO, rang, győzelmek, vereségek, rejtett tudásérték), a
//    lezárt szezonok eredményei (arena_season_results), a játékidő (arena_playtime) és a Steam-összekötés
//    (user_steam_links) törlődik; a párbajnaplóban (arena_duels) a SteamID helyére ANONYMOUS_ID kerül: a sor a másik
//    játékos előzményében „névtelen” ellenfélként marad, az ő ELO-ja és győzelem/vereség-száma nem változik.
//    Utána az összekötés igazolása és megosztása (app_state; steamLinkService.removeLinkedSteamId), és ha a játékos a
//    múlt hét királya volt, a heti eredményből a sora (a hét maga lezárt marad, nem hirdet újra).
// 2. Weboldal (POST /api/arena/erase): a skinválasztás, a skinválasztó belépései, a profil, a rangkártya és -kérések, a
//    Steam-párosítás munkamenetei. Ha a weboldal nem érhető el, WEBSITE_RETRY_MS múlva újra (és a következő induláskor).
// 3. Azonnali frissítés: állapotkártya, weboldal-adat, és egy teljes profilszinkron (az a weboldalról a profilt is törli).
//
// A játékszerveren tárolt rész (admins.json, !guns-beállítás, a WeaponPaints és a SimpleAdmin adatbázisa) a CS2HUN plugin
// dolga (game-server/plugin/CS2HUN/PlayerErasure.cs). A régi adatbázis-mentésekhez (data/backups) ez nem nyúl.
//
// Egyszer fut kérésenként: a végét az app_state `arena_player_erasure:<kérés>` kulcsa jelzi (a SteamID nincs benne).
// Utána a játékos újra játszhat: új játékosként, 0 ELO-val, előzmények nélkül kezdi.
const { getJsonState, initDatabase, setJsonState, withTransaction } = require('../database');
const { removeLinkedSteamId } = require('./steamLinkService');
const { refreshEverywhere } = require('./arenaRefresh');
const { ANONYMOUS_ID } = require('./arenaAnonymous');

const ERASURE_KEY = 'arena_player_erasure';
const WEBSITE_RETRY_MS = 10 * 60_000;
const WEBSITE_MAX_RETRIES = 12;
const STEAM_ID64_PATTERN = /^7656119\d{10}$/;

// A törlési kérések (a kérés azonosítója, a játékos SteamID-je). Új kérés: új sor új azonosítóval.
const ERASURE_REQUESTS = Object.freeze([
  Object.freeze({ id: '2026-12-16-1', steamId64: '76561198272568412' }),
]);

const toInt = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
};

// { players, seasonResults, playtime, links, duelsWon, duelsLost, discordIds } – a törölt / névtelenített sorok száma.
async function eraseFromDatabase(steamId64) {
  const id = String(steamId64);
  return withTransaction('1v1 játékos adatainak törlése', async () => {
    const db = await initDatabase();
    const linked = await db.all('SELECT discord_id AS discordId FROM user_steam_links WHERE steam_id64 = ?', id);
    const players = await db.run('DELETE FROM arena_players WHERE steam_id64 = ?', id);
    const seasonResults = await db.run('DELETE FROM arena_season_results WHERE steam_id64 = ?', id);
    const playtime = await db.run('DELETE FROM arena_playtime WHERE steam_id64 = ?', id);
    const links = await db.run('DELETE FROM user_steam_links WHERE steam_id64 = ?', id);
    const duelsWon = await db.run('UPDATE arena_duels SET winner_steam_id64 = ? WHERE winner_steam_id64 = ?', ANONYMOUS_ID, id);
    const duelsLost = await db.run('UPDATE arena_duels SET loser_steam_id64 = ? WHERE loser_steam_id64 = ?', ANONYMOUS_ID, id);
    return {
      players: toInt(players?.changes),
      seasonResults: toInt(seasonResults?.changes),
      playtime: toInt(playtime?.changes),
      links: toInt(links?.changes),
      duelsWon: toInt(duelsWon?.changes),
      duelsLost: toInt(duelsLost?.changes),
      discordIds: [...new Set((linked ?? []).map((row) => String(row.discordId)))],
    };
  });
}

// A múlt hét királyai közül a játékos sora (ha ott volt). true: volt mit kivenni.
async function eraseFromWeeklyKings(client, steamId64) {
  const kings = client?.arenaWeeklyKings;
  const key = kings?.stateKey;
  if (!key) return false;
  const state = await getJsonState(key);
  const result = state?.result;
  if (!result) return false;
  const keep = (list) => (Array.isArray(list) ? list.filter((entry) => String(entry?.steamId64) !== String(steamId64)) : list);
  const next = { ...result, streak: keep(result.streak), headshot: keep(result.headshot) };
  if (next.streak?.length === result.streak?.length && next.headshot?.length === result.headshot?.length) return false;
  await setJsonState(key, { ...state, result: next });
  kings.lastResult = next;
  return true;
}

// 'done' | 'skipped' (nincs weboldal-szinkron beállítva) | 'failed'
async function eraseFromWebsite(client, steamId64) {
  const website = client?.arenaWebsite;
  if (!website?.enabled || typeof website.request !== 'function') return { status: 'skipped' };
  try {
    const response = await website.request('/api/arena/erase', { v: 1, steamid: String(steamId64) });
    if (!response?.ok) return { status: 'failed', error: response?.error ?? 'ismeretlen válasz' };
    return { status: 'done', removed: response.removed ?? null };
  } catch (error) {
    return { status: 'failed', error: error.message };
  }
}

// Egy kérés végrehajtása (ami még hátravan belőle). { status: 'erased' | 'already-done' | 'website-pending', state }
async function runErasure(client, request, { now = Date.now() } = {}) {
  const key = `${ERASURE_KEY}:${request.id}`;
  let state = await getJsonState(key);
  if (state?.db && (state.website === 'done' || state.website === 'skipped')) return { status: 'already-done', state };
  if (!state?.db) {
    const { discordIds, ...counts } = await eraseFromDatabase(request.steamId64);
    // Az összekötés igazolása és megosztása (app_state): a tranzakció után, a sor már nincs meg.
    for (const discordId of discordIds) {
      // eslint-disable-next-line no-await-in-loop
      await removeLinkedSteamId(discordId).catch((error) => {
        console.warn(`1v1 adattörlés (${request.id}): az összekötés jelöléseinek törlése nem sikerült: ${error.message}`);
      });
    }
    let kings = false;
    try {
      kings = await eraseFromWeeklyKings(client, request.steamId64);
    } catch (error) {
      console.warn(`1v1 adattörlés (${request.id}): a heti királyok közül nem sikerült kivenni: ${error.message}`);
    }
    // A játékosjelentések (arenaReports.js): a róla szólók a kártyájukkal együtt, a sajátjaiban a neve és a SteamID-je.
    let reports = 0;
    try {
      reports = await client?.arenaReports?.forget(request.steamId64) ?? 0;
    } catch (error) {
      console.warn(`1v1 adattörlés (${request.id}): a jelentésekből nem sikerült kivenni: ${error.message}`);
    }
    state = { at: now, db: counts, kings, reports, website: 'pending' };
    await setJsonState(key, state);
    console.log(`1v1 adattörlés (${request.id}): adatbázis kész – ELO-sor ${counts.players}, szezoneredmény `
      + `${counts.seasonResults}, játékidő ${counts.playtime}, Steam-összekötés ${counts.links}, névtelenített párbaj `
      + `${counts.duelsWon + counts.duelsLost}, heti király: ${kings ? 'kivéve' : 'nem volt'}.`);
    // A memóriában tartott párbajablak (heti és aktív lista): teljes újratöltés. Ha épp töltődik, előbb az fut le (a régi
    // adattal), utána ürül.
    const siteStats = client?.arenaSiteStats;
    if (siteStats) {
      await Promise.resolve(siteStats.inflight).catch(() => {});
      siteStats.rows = null;
    }
    // A profilok: ha épp fut egy szinkron (a törlés előtti adattal), megvárjuk, utána egy teljes szinkron a weboldalról is
    // törli a profilt (prune), és frissül az állapotkártya és a weboldal élő adata.
    const website = client?.arenaWebsite;
    if (website) {
      await Promise.resolve(website.profileInflight).catch(() => {});
      website.lastFullAt = 0;
    }
    await refreshEverywhere(client);
  }
  const website = await eraseFromWebsite(client, request.steamId64);
  state = { ...state, website: website.status, websiteAt: now, websiteRemoved: website.removed ?? null };
  await setJsonState(key, state);
  if (website.status === 'failed') {
    console.warn(`1v1 adattörlés (${request.id}): a weboldalon nem sikerült (${website.error}); később újra.`);
    return { status: 'website-pending', state };
  }
  console.log(`1v1 adattörlés (${request.id}): weboldal ${website.status === 'done' ? 'kész' : 'nincs beállítva, kimarad'}.`);
  return { status: 'erased', state };
}

// Minden kérés, ami még nincs kész; a weboldal-lépés hibájánál WEBSITE_RETRY_MS múlva újra (legfeljebb
// WEBSITE_MAX_RETRIES-szer; utána a következő induláskor).
async function runPlayerErasures(client, { now = () => Date.now(), retryMs = WEBSITE_RETRY_MS, maxRetries = WEBSITE_MAX_RETRIES,
  requests = ERASURE_REQUESTS, schedule = (fn, ms) => setTimeout(fn, ms).unref?.() } = {}) {
  const results = [];
  for (const request of requests) {
    if (!request?.id || !STEAM_ID64_PATTERN.test(String(request.steamId64))) continue;
    // eslint-disable-next-line no-await-in-loop
    const result = await runErasure(client, request, { now: now() });
    results.push({ id: request.id, status: result.status });
    if (result.status !== 'website-pending') continue;
    let tries = 0;
    const retry = async () => {
      tries += 1;
      const again = await runErasure(client, request, { now: now() }).catch((error) => {
        console.warn(`1v1 adattörlés (${request.id}): újrapróbálás hiba: ${error.message}`);
        return { status: 'website-pending' };
      });
      if (again.status === 'website-pending' && tries < maxRetries) schedule(retry, retryMs);
    };
    schedule(retry, retryMs);
  }
  return results;
}

module.exports = {
  ANONYMOUS_ID,
  ERASURE_KEY,
  ERASURE_REQUESTS,
  runErasure,
  runPlayerErasures,
};
