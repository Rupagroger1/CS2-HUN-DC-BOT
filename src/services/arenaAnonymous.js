// A törölt játékos (arenaPlayerErasure.js) párbajainak „játékosa” a párbajnaplóban (arena_duels): nem SteamID, így nincs
// hozzá profil, név és összekötés. A sor a másik játékos előzményében névtelen ellenfélként marad; a játékosonkénti listák
// (heti és aktív lista, heti királyok, játékidő-becslés, hányan játszottak) nem számolják játékosként.
const ANONYMOUS_ID = '0';

function isAnonymous(id) {
  return String(id) === ANONYMOUS_ID;
}

module.exports = { ANONYMOUS_ID, isAnonymous };
