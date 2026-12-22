// Melyik szerveren dolgozik a bot. A bot nyilvános (bárki meghívhatja), a parancsai pedig minden szerveren megjelennek,
// ezért egy idegen szerver adminisztrátora a saját szerverén kiadott /admin paranccsal a mi adatainkhoz férne hozzá (az
// 1v1 ELO például mindig a fő szerveré). Ezért:
//   - RESTRICT_GUILD_ID megadva: csak az a szerver engedélyezett, minden másról ki is lép a bot;
//   - nincs megadva, de van GUILD_ID (ez az éles beállítás): csak a GUILD_ID szerverén dolgozik, az idegen szerverek
//     parancsait elutasítja, az eseményeit nem dolgozza fel. Kilépni nem lép ki (azt a tulajdonos dönti el).
//   - egyik sincs: nincs korlátozás.
// A privát üzenetből (szerver nélkül) érkező gombok és parancsok a GUILD_ID-s módban működnek, mint eddig.
function cleanId(value) {
  return String(value ?? '').trim() || null;
}

function createGuildPolicy({ restrictGuildId = null, homeGuildId = null } = {}) {
  const restricted = cleanId(restrictGuildId);
  const home = cleanId(homeGuildId);
  return {
    leavesForeignGuilds: Boolean(restricted),
    isAllowed(guildId) {
      if (restricted) return guildId === restricted;
      if (!home || guildId === null || guildId === undefined) return true;
      return String(guildId) === home;
    },
  };
}

module.exports = { createGuildPolicy };
