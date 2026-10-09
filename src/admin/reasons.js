// Indok-javaslatok a szerver szabályzatából (assets/rules/szabalyzat.md). Az autocomplete csak segít:
// az adminisztrátor bármilyen saját szöveget is beírhat.
const RULE_REASONS = [
  'Szabályzat 1. pont: csalás használata vagy népszerűsítése',
  'Szabályzat 2. pont: több fiók (multiaccount) használata',
  'Szabályzat 3. pont: politikai, pornográf vagy erősen zavaró tartalom',
  'Szabályzat 4. pont: diszkrimináció',
  'Szabályzat 5. pont: trágár, obszcén vagy gyűlöletkeltő kifejezések',
  'Szabályzat 6. pont: mások privát adatainak közzététele',
  'Szabályzat 7. pont: tartalom nem a megfelelő csatornában',
  'Szabályzat 8. pont: hirdetés, promóció (privátban is)',
  'Szabályzat 9. pont: flood, spam, túlzott tagelés vagy emote',
  'Szabályzat 10. pont: provokáció, személyeskedés, vitaszítás',
  'Szabályzat 11. pont: zaklatás privát üzenetben',
  'Szabályzat 12. pont: adminok félrevezetése, provokálása, lejáratása',
  'Szabályzat 13. pont: visszaélés ranggal vagy jogosultsággal',
  'Hangszoba 1. pont: zenelejátszás megbeszélés nélkül',
  'Hangszoba 2. pont: zavaró soundboard-használat',
  'Hangszoba 3. pont: hangtorzító vagy zavaró külső program',
  'Hangszoba 4. pont: szándékos ki-be lépegetés',
  'Hangszoba 5. pont: távollét aktív hangcsatornában',
];

function normalize(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function suggestReasons(focused) {
  const typed = String(focused ?? '').trim();
  const query = normalize(typed);
  const words = query.split(/\s+/).filter(Boolean);
  const matches = RULE_REASONS.filter((reason) => {
    const haystack = normalize(reason);
    return words.every((word) => haystack.includes(word) || haystack.includes(`${word}. pont`));
  });

  const choices = [];
  // A beírt saját szöveg elöl (egy autocomplete-érték legfeljebb 100 karakter; a hosszabbat a Discord
  // választás nélkül, változatlanul küldi el).
  if (typed && typed.length <= 100 && !matches.some((reason) => normalize(reason) === query)) {
    choices.push({ name: typed, value: typed });
  }
  for (const reason of (words.length ? matches : RULE_REASONS)) {
    choices.push({ name: reason.slice(0, 100), value: reason.slice(0, 100) });
  }
  return choices.slice(0, 25);
}

module.exports = {
  RULE_REASONS,
  suggestReasons,
};
