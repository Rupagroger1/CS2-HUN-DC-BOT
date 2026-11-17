// A /skinkvíz tartalék árlistája: src/services/skinQuizSnapshot.json. Ugyanazzal a kóddal tölti le a Steam piac
// népszerű skinjeit, amivel a bot 12 óránként frissít (src/services/skinQuizPool.js); a bot ezt csak akkor használja,
// ha még sosem sikerült élőben letöltenie a listát. Kb. 2 perc (kérésenként 4 mp szünet).
//
//   node scripts/skin-quiz/build-snapshot.js
const fs = require('fs');
const path = require('path');
const { fetchPool } = require('../../src/services/skinQuizPool.js');

(async () => {
  const items = await fetchPool();
  if (items.length < 60) {
    console.error(`Csak ${items.length} tétel jött le, a pillanatkép nem frissül.`);
    process.exit(1);
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  const out = path.join(__dirname, '..', '..', 'src', 'services', 'skinQuizSnapshot.json');
  fs.writeFileSync(out, `${JSON.stringify({ fetchedAt: Date.now(), items })}\n`);
  console.log(`${items.length} tétel → ${path.relative(process.cwd(), out)}`);
})();
