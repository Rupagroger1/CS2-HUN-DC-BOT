// Díszbetűs nevek a kártyákon (a tulajdonos jelezte, 2026-11-18: egy blackjack-párbaj kártyáján a név üres
// négyzetekként jelent meg). Végigjárja: a díszes ábécék sima betűvé alakulnak, a kirajzolhatatlan jelek kimaradnak,
// a sima, ékezetes és arab nevek nem változnak, a „…” megmarad; ha a becenévből szinte semmi nem rajzolható ki, a
// Discord-felhasználónév jön (cardDisplayName, és a ranglisták pickCompactDisplayName-je is).
//
//   node scripts/card-test/fancy-names.js
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const { toRenderableText, cardDisplayName } = require(path.join(root, 'src/services/cardText.js'));
const { pickCompactDisplayName, truncateToWidth } = require(path.join(root, 'src/services/leaderboardCard.js'));
const { createCanvas } = require('@napi-rs/canvas');

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) passed += 1; else failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${!condition && detail ? `  -> ${detail}` : ''}`);
}

const user = { username: 'spinus_' };
for (const [label, input] of [
  ['script', '𝓢𝓹𝓲𝓷𝓾𝓼'], ['félkövér', '𝐒𝐩𝐢𝐧𝐮𝐬'], ['fraktúr', '𝔖𝔭𝔦𝔫𝔲𝔰'], ['dupla', '𝕊𝕡𝕚𝕟𝕦𝕤'], ['széles', 'Ｓｐｉｎｕｓ'], ['karikás', 'Ⓢⓟⓘⓝⓤⓢ'],
]) {
  check(`díszes ábécé (${label}) → sima betűk`, toRenderableText(input) === 'Spinus', toRenderableText(input));
}
for (const input of ['Rupagroger', 'Kovács Béla', 'Dot.X', 'أبها الملوك', 'Félix…', 'nvragainq 2']) {
  check(`változatlan: ${input}`, toRenderableText(input) === input, toRenderableText(input));
}
check('emoji kimarad, a név marad', toRenderableText('Zsolt 🎮🔥') === 'Zsolt', toRenderableText('Zsolt 🎮🔥'));
check('kirajzolhatatlan becenév: a felhasználónév jön', cardDisplayName({ displayName: 'ᏕᎮᏆᏁᏬᏕ' }, user) === 'spinus_');
check('díszes becenév: a sima betűs változat jön', cardDisplayName({ displayName: '☩ 𝓢𝓹𝓲𝓷𝓾𝓼 ☩' }, user).includes('Spinus'));
check('tag nélkül: a felhasználó neve', cardDisplayName(null, { globalName: 'Béla', username: 'bela' }) === 'Béla');
check('semmi: a tartalék', cardDisplayName(null, null, 'Ismeretlen') === 'Ismeretlen');
check('ranglista: a kirajzolhatatlan jelölt kiesik', pickCompactDisplayName('テスト', null, 'spinus_') === 'spinus_', pickCompactDisplayName('テスト', null, 'spinus_'));

const ctx = createCanvas(10, 10).getContext('2d');
ctx.font = '22px "DejaVu Sans", sans-serif';
check('a kártya vágója is tisztít (truncateToWidth)', truncateToWidth(ctx, '𝓢𝓹𝓲𝓷𝓾𝓼', 500) === 'Spinus', truncateToWidth(ctx, '𝓢𝓹𝓲𝓷𝓾𝓼', 500));

console.log(`\n${passed}/${passed + failed} rendben`);
process.exit(failed ? 1 : 0);
