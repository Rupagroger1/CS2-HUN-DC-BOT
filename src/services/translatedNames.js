// A fordítás előtt helyőrzőre cserélt nevek (csapatok, játékosok, pályák) visszaírása a magyar szövegbe, helyes
// névelővel és toldalékkal ("a G2-vel", "az Astralisnak", "MOUZ-zal"). A CS2-frissítések fordítója (cs2NewsTranslator.js)
// használja: a helyőrzők alakja "zq…x", a fordító ezeket nem bántja.

const BACK_VOWELS = 'aáoóuú';
const FRONT_ROUNDED_VOWELS = 'öőüű';
const NEUTRAL_VOWELS = 'eéiíy';
const ALL_VOWELS = `${BACK_VOWELS}${FRONT_ROUNDED_VOWELS}${NEUTRAL_VOWELS}`;

// A számra végződő neveket magyarul a számnév szerint ragozzuk ("G2" = "gé-kettő").
const DIGIT_ENDINGS = {
  0: { vowelFinal: true, harmony: 'back', consonant: '' },
  1: { vowelFinal: false, harmony: 'front', consonant: 'gy' },
  2: { vowelFinal: true, harmony: 'frontRounded', consonant: '' },
  3: { vowelFinal: false, harmony: 'back', consonant: 'm' },
  4: { vowelFinal: false, harmony: 'front', consonant: 'gy' },
  5: { vowelFinal: false, harmony: 'frontRounded', consonant: 't' },
  6: { vowelFinal: false, harmony: 'back', consonant: 't' },
  7: { vowelFinal: false, harmony: 'front', consonant: 't' },
  8: { vowelFinal: false, harmony: 'back', consonant: 'c' },
  9: { vowelFinal: false, harmony: 'front', consonant: 'c' },
};

function describeNameEnding(name) {
  const lastChar = name.slice(-1);
  if (/\d/.test(lastChar)) {
    return DIGIT_ENDINGS[lastChar];
  }
  const letters = name.toLowerCase().replace(/[^a-záéíóöőúüűy]/g, '');
  let harmony = 'front';
  for (let i = letters.length - 1; i >= 0; i -= 1) {
    const ch = letters[i];
    if (BACK_VOWELS.includes(ch)) {
      harmony = 'back';
      break;
    }
    if (FRONT_ROUNDED_VOWELS.includes(ch)) {
      harmony = 'frontRounded';
      break;
    }
  }
  const last = lastChar.toLowerCase();
  return {
    vowelFinal: ALL_VOWELS.includes(last),
    harmony,
    consonant: /[a-z]/.test(last) ? last : '',
  };
}

// [hátul képzett, elöl képzett, ajakkerekítéses elöl képzett]
const SUFFIX_CLASSES = [
  ['nak', 'nek', 'nek'],
  ['ban', 'ben', 'ben'],
  ['ba', 'be', 'be'],
  ['ból', 'ből', 'ből'],
  ['ra', 're', 're'],
  ['ról', 'ről', 'ről'],
  ['nál', 'nél', 'nél'],
  ['hoz', 'hez', 'höz'],
  ['tól', 'től', 'től'],
  ['on', 'en', 'ön'],
];
const ACCUSATIVE_FORMS = new Set(['t', 'ot', 'et', 'öt', 'at']);
const INSTRUMENTAL_RE = /^(?:[a-z]{0,2}al|[a-z]{0,2}el)$/;

function fixSuffix(name, suffix) {
  const lowerSuffix = suffix.toLowerCase();
  if (!lowerSuffix) {
    return '';
  }
  const ending = describeNameEnding(name);
  const harmonyIndex = ending.harmony === 'back' ? 0 : ending.harmony === 'frontRounded' ? 2 : 1;

  if (ACCUSATIVE_FORMS.has(lowerSuffix)) {
    if (ending.vowelFinal || ['s', 'z', 'n', 'l', 'r', 'j'].includes(ending.consonant)) {
      return 't';
    }
    return ['ot', 'et', 'öt'][harmonyIndex];
  }

  if (INSTRUMENTAL_RE.test(lowerSuffix)) {
    const vowel = ending.harmony === 'back' ? 'al' : 'el';
    if (ending.vowelFinal || !ending.consonant) {
      return `v${vowel}`;
    }
    // Hasonulás: "MOUZ-zal", "asap-pal", "S21-gyel", "3DMAX-szal" (az x kiejtése "iksz").
    const doubled = ending.consonant === 'x' ? 'sz' : ending.consonant;
    return `${doubled}${vowel}`;
  }

  for (const variants of SUFFIX_CLASSES) {
    if (variants.includes(lowerSuffix)) {
      return variants[harmonyIndex];
    }
  }
  return lowerSuffix;
}

function restoreNames(translated, entries) {
  if (!entries.length) {
    return { text: translated, complete: true };
  }
  const byToken = new Map(entries.map((entry) => [entry.token.toLowerCase(), entry.name]));
  const seen = new Set();
  const pattern = /(^|[\s("“„])([Aa]z?\s+)?(zq[a-z]{1,2}x)(?:-?([a-záéíóöőúüű]+))?/gi;
  const text = translated.replace(pattern, (match, lead, article, token, suffix) => {
    const name = byToken.get(token.toLowerCase());
    if (!name) {
      return match;
    }
    seen.add(token.toLowerCase());
    let prefix = '';
    if (article) {
      const firstLetter = name[0].toLowerCase();
      // Magánhangzóval kezdődő név, vagy 1-gyel / 5-tel kezdődő ("egy", "öt"): "az".
      const startsWithVowel = 'aáeéiíoóöőuúüű15'.includes(firstLetter);
      prefix = `${article[0] === 'A' ? 'A' : 'a'}${startsWithVowel ? 'z' : ''} `;
    }
    const fixed = suffix ? fixSuffix(name, suffix) : '';
    return `${lead}${prefix}${name}${fixed ? `-${fixed}` : ''}`;
  });
  const complete = seen.size === byToken.size && !/zq[a-z]{1,2}x/i.test(text);
  return { text, complete };
}

module.exports = {
  restoreNames,
};
