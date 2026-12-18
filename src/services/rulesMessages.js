// A #szabályzat szabályzata (fejléckép: src/assets/panels, szöveg: assets/rules). A rangválasztó panel része
// (selfRoles.js): egyetlen üzenetben, felül a fejléckép és a szabályzat, alatta a rangválasztó. Ha a szöveget vagy a
// képet átírjuk, a panel magától újra kimegy.
const fs = require('node:fs');
const path = require('node:path');

const RULES_DIR = path.join(__dirname, '..', '..', 'assets', 'rules');
// A fejlécet a `node scripts/render-brand.js panels` állítja elő, a rangválasztóéval azonos sablonból. A src/ alatt
// van, hogy a telepítés felvigye.
const BANNER_PATH = path.join(__dirname, '..', 'assets', 'panels', 'szabalyzat-banner.png');
const TEXT_PATH = path.join(RULES_DIR, 'szabalyzat.md');
// Egy Components V2 üzenet összesen 4000 karakter szöveget bír; a rangválasztó részének is marad hely.
const MAX_TEXT_LENGTH = 3000;

function loadRules() {
  const banner = fs.readFileSync(BANNER_PATH);
  // Windowson szerkesztve CRLF is kerülhet a fájlba; a Discordnak egységesen LF megy.
  const text = fs.readFileSync(TEXT_PATH, 'utf8').replace(/\r\n/g, '\n').trim();
  if (!text) throw new Error('üres a szabályzat szövege');
  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(`a szabályzat ${text.length} karakter, legfeljebb ${MAX_TEXT_LENGTH} fér a panelbe`);
  }
  return { banner, text };
}

module.exports = {
  loadRules,
};
