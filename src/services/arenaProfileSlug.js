// A weboldali játékosprofil címe (cs2hun.hu/jatekos/<slug>): a SteamID-ből a weboldal titkával (WEBSITE_SYNC_TOKEN)
// képzett, 10 jegyű lenyomat, így a SteamID nem kerül ki a címbe. Ha a titkot cserélik, a profilcímek is megváltoznak
// (a régi linkek „nincs ilyen játékos” oldalra visznek), ezért a titkot csak indokolt esetben cseréld.
const crypto = require('node:crypto');

function profileSlug(secret, steamId64) {
  return crypto.createHmac('sha256', String(secret)).update(`cs2hun-profile:${steamId64}`).digest('hex').slice(0, 10);
}

module.exports = { profileSlug };
