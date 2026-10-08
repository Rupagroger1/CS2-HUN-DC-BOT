// A csapatkereső ping-szűrő emlékeztetője (teammateSearchRouter.js): rövid Components V2 kártya, egyből a lényegre, mert a
// tagok nem olvasnak végig hosszú szöveget. Csak megjelenítés, a döntés a szűrőé.
//
//   ┃ ### ℹ️ Rangok pingelése
//   ┃ @tag, a játékmódokat és a rangokat csak a `/csapattárs` paranccsal pingelheted.
//   ┃ Gyorsan: `/csapattárs mód:Premier`
//
// Ha a Discord elutasítja a kártyát, ugyanez a tartalom sima szövegként megy ki.
const {
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} = require('discord.js');

// Ugyanaz a paletta, mint a moderációs kártyáknál (admin/ui.js).
const COLORS = {
  info: 0x3b82f6,
};

// `modeLabels`: az érintett játékmódok nevei; egy mód esetén a gyors parancsot is megmutatja.
function reminderNotice({ authorId, modeLabels = [] }) {
  const lines = [`<@${authorId}>, a játékmódokat és a rangokat csak a \`/csapattárs\` paranccsal pingelheted.`];
  if (modeLabels.length === 1) lines.push(`Gyorsan: \`/csapattárs mód:${modeLabels[0]}\``);
  return {
    icon: 'ℹ️',
    title: 'Rangok pingelése',
    color: COLORS.info,
    lines,
  };
}

// Components V2 kártya. Csak a tag kap értesítést.
function toCardPayload(notice, authorId) {
  const container = new ContainerBuilder().setAccentColor(notice.color);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent([`### ${notice.icon} ${notice.title}`, ...notice.lines].join('\n')));
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: authorId ? [authorId] : [], roles: [] },
  };
}

// Tartalék: ugyanaz a tartalom sima szövegként.
function toPlainPayload(notice, authorId) {
  return {
    content: [`**${notice.icon} ${notice.title}**`, ...notice.lines].join('\n'),
    allowedMentions: { users: authorId ? [authorId] : [], roles: [] },
  };
}

module.exports = {
  COLORS,
  reminderNotice,
  toCardPayload,
  toPlainPayload,
};
