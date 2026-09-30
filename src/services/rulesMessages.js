// A #szabályzat csatorna szabályzat-üzenetei (logó, alatta a szöveg). A bot küldi ki és tartja karban
// a rangválasztó panellel együtt (selfRoles.js), a sorrend mindig: logó → szabályzat → rangválasztó.
// A tartalom az assets/rules mappában van; ha a szöveget vagy a képet átírjuk, a bot magától újraküldi.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { AttachmentBuilder, MessageFlags } = require('discord.js');

const RULES_DIR = path.join(__dirname, '..', '..', 'assets', 'rules');
const LOGO_PATH = path.join(RULES_DIR, 'szabalyzat-logo.png');
const TEXT_PATH = path.join(RULES_DIR, 'szabalyzat.md');
const MAX_MESSAGE_LENGTH = 2000;

function loadRules() {
  const logo = fs.readFileSync(LOGO_PATH);
  // Windowson szerkesztve CRLF is kerülhet a fájlba; a Discordnak és a hash-nek egységesen LF megy.
  const text = fs.readFileSync(TEXT_PATH, 'utf8').replace(/\r\n/g, '\n').trim();
  if (!text) throw new Error('üres a szabályzat szövege');
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new Error(`a szabályzat ${text.length} karakter, egy üzenetbe legfeljebb ${MAX_MESSAGE_LENGTH} fér`);
  }
  const hash = crypto.createHash('sha1').update(logo).update('\0').update(text).digest('hex');
  return { logo, text, hash };
}

// Két üzenet, mint az eredetiben: a képmelléklet a szöveg alá kerülne, ezért a logó külön megy előre.
async function postRules(channel, rules) {
  const logoMessage = await channel.send({
    files: [new AttachmentBuilder(rules.logo, { name: 'szabalyzat.png', description: 'Counter-Strike 2' })],
    allowedMentions: { parse: [] },
  });
  try {
    // A Discord és a Steam feltételeinek linkjei előnézet nélkül.
    const textMessage = await channel.send({
      content: rules.text,
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
    });
    return [logoMessage.id, textMessage.id];
  } catch (error) {
    await logoMessage.delete().catch(() => {});
    throw error;
  }
}

module.exports = {
  loadRules,
  postRules,
};
