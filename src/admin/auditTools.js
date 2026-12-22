// /admin csatorna átvizsgálás – a Discord-szerver átvizsgálása (services/serverAudit.js). Csak olvas; az összegzés és a
// letölthető jelentés is csak a parancsot kiadó főadminnak látszik.
const { AttachmentBuilder, FileBuilder } = require('discord.js');
const ui = require('./ui');
const { LEVELS, LEVEL_TITLES, analyze, collectSnapshot, countByLevel, renderReport } = require('../services/serverAudit');

const LISTED_PER_LEVEL = 8;

async function serverAudit(interaction, res) {
  await res.loading('A szerver átvizsgálása…');
  const snapshot = await collectSnapshot(interaction.guild);
  const findings = analyze(snapshot);
  const counts = countByLevel(findings);
  const fileName = `szerver-atvizsgalas-${new Date(snapshot.now).toISOString().slice(0, 10)}.md`;
  const sections = LEVELS.filter((level) => counts[level]).map((level) => {
    const list = findings.filter((finding) => finding.level === level);
    return [
      `**${LEVEL_TITLES[level]}** · ${list.length}`,
      ...list.slice(0, LISTED_PER_LEVEL).map((finding) => `- ${finding.title}${finding.items.length ? ` (${finding.items.length})` : ''}`),
      list.length > LISTED_PER_LEVEL ? `-# és még ${list.length - LISTED_PER_LEVEL}` : null,
    ];
  });
  const payload = ui.card({
    color: counts.critical ? ui.COLORS.error : counts.warning ? ui.COLORS.warn : ui.COLORS.success,
    title: '🔎 Szerver-átvizsgálás',
    intro: `**${snapshot.channels.length}** csatorna · **${snapshot.roles.length}** rang · **${ui.formatNumber(snapshot.server.members)}** tag`,
    sections: sections.length ? sections : [['Nincs javítanivaló.']],
    footer: 'Semmi nem változott a szerveren. A részletek a fájlban vannak; csak te látod, nyilvános helyre ne tedd ki.',
  });
  payload.components[0].addFileComponents(new FileBuilder().setURL(`attachment://${fileName}`));
  await res.show({ ...payload, files: [new AttachmentBuilder(Buffer.from(renderReport(snapshot, findings), 'utf8'), { name: fileName })] });
}

module.exports = {
  handlers: { 'csatorna atvizsgalas': serverAudit },
  timeouts: { 'csatorna atvizsgalas': 90 * 1000 },
};
