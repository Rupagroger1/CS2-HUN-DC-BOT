const { AttachmentBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { getWarnPolicyForCount, listGuildActiveWarns } = require('../services/moderationService');
const { withTimeout } = require('../services/asyncUtils');
const access = require('./access');
const actions = require('./actions');
const ui = require('./ui');

// /admin warnok-szerver: a szerver összes aktív figyelmeztetése tagonként csoportosítva, lapozva,
// a legtöbb figyelmeztetéssel rendelkezők elöl. A teljes lista TXT-ben is letölthető.

const PAGE_SIZE = 6;
const WARNS_PER_MEMBER = 3;
const READ_TIMEOUT_MS = 20_000;

function groupByUser(warns) {
  const groups = new Map();
  for (const warnCase of warns) {
    if (!groups.has(warnCase.userId)) groups.set(warnCase.userId, []);
    groups.get(warnCase.userId).push(warnCase);
  }
  return [...groups.entries()]
    .map(([userId, list]) => {
      const sorted = list.sort((left, right) => left.createdAt - right.createdAt);
      const nextExpiry = Math.min(...sorted.map((warnCase) => warnCase.expiresAt ?? Infinity));
      return { userId, warns: sorted, nextExpiry: Number.isFinite(nextExpiry) ? nextExpiry : null };
    })
    .sort((left, right) => (right.warns.length - left.warns.length) || ((left.nextExpiry ?? Infinity) - (right.nextExpiry ?? Infinity)));
}

async function displayName(guild, userId) {
  const member = guild.members.cache.get(userId);
  if (member) return { name: member.displayName, present: true };
  const user = guild.client.users.cache.get(userId) ?? await guild.client.users.fetch(userId).catch(() => null);
  return { name: user?.globalName ?? user?.username ?? `…${userId.slice(-4)}`, present: false };
}

async function loadGroups(guild) {
  const warns = await withTimeout(() => listGuildActiveWarns(guild.id), READ_TIMEOUT_MS, 'Szerver warnlista');
  return { warns, groups: groupByUser(warns) };
}

async function buildBoard(guild, page = 0) {
  const { warns, groups } = await loadGroups(guild);
  if (!groups.length) {
    return ui.card({ color: ui.COLORS.success, title: '✅ Nincs aktív figyelmeztetés', sections: [['A szerveren jelenleg senkinek nincs aktív figyelmeztetése.']] });
  }

  const pageCount = Math.ceil(groups.length / PAGE_SIZE);
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const slice = groups.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const highRisk = groups.filter((group) => group.warns.length >= 4).length;

  const sections = [];
  for (const [index, group] of slice.entries()) {
    const { name, present } = await displayName(guild, group.userId);
    const position = safePage * PAGE_SIZE + index + 1;
    const next = actions.consequenceLabel(getWarnPolicyForCount(group.warns.length + 1));
    const warnLines = group.warns.slice(0, WARNS_PER_MEMBER).map((warnCase) => (
      `\`#${warnCase.id}\` ${ui.plainText(warnCase.reason, 70) ?? 'nincs indok'} · lejár ${ui.relative(warnCase.expiresAt)}`
    ));
    if (group.warns.length > WARNS_PER_MEMBER) warnLines.push(`-# +${group.warns.length - WARNS_PER_MEMBER} további`);
    sections.push([
      `**${position}.** ${ui.userLink(group.userId, name)}${present ? '' : ' · 🚪 nincs a szerveren'} · **${group.warns.length}** aktív · következőnél: ${next}`,
      ...warnLines,
    ]);
  }

  return ui.card({
    color: ui.COLORS.warn,
    title: '⚠️ Aktív figyelmeztetések a szerveren',
    intro: [
      `**${ui.formatNumber(warns.length)}** aktív · **${ui.formatNumber(groups.length)}** érintett tag${highRisk ? ` · **${highRisk}** tag 4 vagy több figyelmeztetéssel` : ''}`,
      `-# ${safePage + 1}/${pageCount}. oldal · egy tag részleteihez: /admin taginfó`,
    ].join('\n'),
    sections,
    rows: [ui.row(
      ui.button(`admin:ws:${safePage - 1}`, 'Előző', ButtonStyle.Secondary, { emoji: '◀️', disabled: safePage <= 0 }),
      ui.button(`admin:ws:${safePage + 1}`, 'Következő', ButtonStyle.Secondary, { emoji: '▶️', disabled: safePage >= pageCount - 1 }),
      ui.button('admin:wsx', 'TXT-export', ButtonStyle.Secondary, { emoji: '📄' }),
    )],
  });
}

function isoDate(ms) {
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : '-';
}

async function buildExport(guild) {
  const { warns, groups } = await loadGroups(guild);
  const lines = [
    `Aktív figyelmeztetések – ${guild.name}`,
    `Készült: ${isoDate(Date.now())}`,
    `Összesen: ${warns.length} figyelmeztetés, ${groups.length} tag`,
    '',
  ];
  for (const group of groups) {
    const { name, present } = await displayName(guild, group.userId);
    lines.push(`${name} (${group.userId})${present ? '' : ' – nincs a szerveren'} – ${group.warns.length} aktív`);
    for (const warnCase of group.warns) {
      lines.push(`  #${warnCase.id} | kiadva: ${isoDate(warnCase.createdAt)} | lejár: ${isoDate(warnCase.expiresAt)} | adminisztrátor: ${warnCase.moderatorId}`);
      lines.push(`    indok: ${String(warnCase.reason ?? '').replace(/\s+/g, ' ')}`);
      if (warnCase.evidence) lines.push(`    bizonyíték: ${String(warnCase.evidence).replace(/\s+/g, ' ')}`);
    }
    lines.push('');
  }
  return new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name: `aktiv-figyelmeztetesek-${new Date().toISOString().slice(0, 10)}.txt` });
}

async function handleComponent(interaction) {
  const denial = access.denialText(interaction.member, 'warnok-szerver');
  if (denial) {
    await interaction.reply({ ...ui.errorCard(denial, '⛔ Nincs jogosultságod'), flags: ui.V2_EPHEMERAL });
    return;
  }
  if (interaction.customId === 'admin:wsx') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply({ content: '📄 Az összes aktív figyelmeztetés:', files: [await buildExport(interaction.guild)] });
    return;
  }
  const page = Number.parseInt(interaction.customId.split(':')[2], 10) || 0;
  await interaction.deferUpdate();
  await interaction.editReply(await buildBoard(interaction.guild, page));
}

module.exports = {
  buildBoard,
  handleComponent,
};
