// A parancsok magyar nevei minden Discord-kliensnyelven.
//
// A builderekben a magyar (ékezetes) név `hu` lokalizációként szerepel, a belső, ékezet nélküli név marad a
// kód azonosítója (commandName, getSubcommand, options.get*). Regisztráláskor a magyar nevet minden
// nyelvre kiterjesztjük, így az angol vagy más nyelvű Discordot használók is a magyar nevet látják.
// A belső név nem változik, ezért a parancsazonosítók és a hozzájuk kötött jogosultság-beállítások megmaradnak.
const { Locale } = require('discord.js');

const ALL_LOCALES = Object.values(Locale);

function withHungarianNames(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const next = { ...entry };
  const hungarianName = entry.name_localizations?.hu;
  if (hungarianName) {
    next.name_localizations = Object.fromEntries(ALL_LOCALES.map((locale) => [locale, hungarianName]));
  }
  if (Array.isArray(entry.options)) {
    next.options = entry.options.map(withHungarianNames);
  }
  return next;
}

module.exports = {
  withHungarianNames,
};
