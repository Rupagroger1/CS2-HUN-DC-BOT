// /admin csatorna átrendezés – a szerver új felépítése (services/serverLayout.js). A parancs csak előnézetet mutat az élő
// szerver alapján; változás kizárólag az „Alkalmazom” gombra történik, és a „Visszaállítás” gombbal visszavonható.
const crypto = require('node:crypto');
const { ButtonStyle } = require('discord.js');
const ui = require('./ui');
const access = require('./access');
const actions = require('./actions');
const { applyPlan, buildPlan, getBackup, restoreLayout } = require('../services/serverLayout');
const { listOpenTickets } = require('../tickets');

const KEY = 'csatorna atrendezes';
const TTL_MS = 10 * 60 * 1000;
const pending = new Map();
let running = false;

async function planFor(interaction) {
  const { client, guild } = interaction;
  if (!guild || !client.lfgManager || !client.tempVoiceManager || !client.ticketManager) actions.fail('A bot még indul, próbáld újra egy perc múlva.');
  const open = await listOpenTickets(guild.id);
  return buildPlan({
    guild, lfgManager: client.lfgManager, tempVoice: client.tempVoiceManager, ticketManager: client.ticketManager,
    openTicketChannelIds: open.map((ticket) => ticket.channel_id),
  });
}

function planSections(guild, plan) {
  const nameOf = (id) => plan.changes.find((change) => change.id === id && change.name)?.name ?? guild.channels.cache.get(id)?.name ?? '?';
  const rows = (kind) => plan.changes.filter((change) => change.kind === kind)
    .map((change) => `${change.oldName} → **${change.name ?? change.oldName}**${change.parentId ? ` (ide kerül: ${nameOf(change.parentId)})` : ''}`);
  const section = (title, lines) => (lines.length ? [`**${title}**`, ...lines] : null);
  return [
    section('Kategóriák', [
      ...rows('category'),
      ...(plan.createTicketCategory ? ['új, rejtett kategória: **TICKETEK**'] : []),
      ...(plan.ticketChannelIds.length ? [`${plan.ticketChannelIds.length} nyitott ticket átkerül a TICKETEK alá`] : []),
      ...plan.removeCategories.map((id) => `${guild.channels.cache.get(id).name} → **törlődik**, miután kiürült`),
    ]),
    section('Szöveges csatornák', rows('text')),
    section('Hangcsatornák', rows('voice')),
    section('Taglista', plan.roles.map((role) => `${role.name}: nem lesz külön csoport`)),
    section('Belépési kérdések', plan.prompts.map((prompt) => `${prompt.oldTitle} → **${prompt.title}**${prompt.leavesOnboarding ? ' (belépéskor nem jelenik meg)' : ''}`)),
    section('Nem találom, ezért kimarad', plan.missing),
  ].filter(Boolean);
}

async function layoutPreview(interaction, res) {
  await res.loading('A terv összeállítása…');
  const plan = await planFor(interaction);
  const backup = await getBackup(interaction.guildId);
  const token = crypto.randomBytes(6).toString('hex');
  for (const [key, entry] of pending) if (entry.expiresAt < Date.now()) pending.delete(key);
  pending.set(token, { actorId: interaction.user.id, expiresAt: Date.now() + TTL_MS });
  const sections = planSections(interaction.guild, plan);
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: 'A szerver új felépítése: előnézet',
    intro: plan.empty ? 'A szerver már a terv szerint néz ki.' : 'Még semmi nem változott. Az üzenetek és a jogosultságok megmaradnak, a mostani állapotot a bot elmenti.',
    sections: sections.length ? sections : [['Nincs változtatnivaló.']],
    footer: 'A gombok 10 percig élnek. Csak te látod ezt az üzenetet.',
    rows: [ui.row(
      plan.empty ? null : ui.button(`admin:sr:${token}:apply`, 'Alkalmazom', ButtonStyle.Success),
      backup ? ui.button(`admin:sr:${token}:restore`, 'Visszaállítás', ButtonStyle.Danger) : null,
      ui.button(`admin:sr:${token}:no`, 'Mégse', ButtonStyle.Secondary),
    )],
  }));
}

async function handleComponent(interaction) {
  const [, , token, answer] = interaction.customId.split(':');
  const entry = pending.get(token);
  if (!entry || entry.expiresAt < Date.now()) {
    pending.delete(token);
    await interaction.update(ui.noticeCard('Az előnézet lejárt, futtasd újra a parancsot.', 'Lejárt'));
    return;
  }
  if (entry.actorId !== interaction.user.id) {
    await interaction.reply({ ...ui.errorCard('Ezt az előnézetet nem te kérted.'), flags: ui.V2_EPHEMERAL });
    return;
  }
  const denial = access.denialText(interaction.member, KEY);
  if (denial) {
    await interaction.update(ui.errorCard(denial, 'Nincs jogosultságod'));
    return;
  }
  pending.delete(token);
  if (answer !== 'apply' && answer !== 'restore') {
    await interaction.update(ui.noticeCard('Nem történt változás.', 'Megszakítva'));
    return;
  }
  if (running) {
    await interaction.update(ui.errorCard('Már fut egy átrendezés, várd meg a végét.'));
    return;
  }
  running = true;
  try {
    await interaction.update(ui.loadingCard(answer === 'apply' ? 'Az új felépítés beállítása…' : 'A korábbi állapot visszaállítása…'));
    const { client, guild } = interaction;
    const services = { guild, ticketManager: client.ticketManager, lfgManager: client.lfgManager };
    // A tervet újraszámoljuk: az előnézet óta változhatott a szerver.
    const result = answer === 'apply' ? await applyPlan({ ...services, plan: await planFor(interaction) }) : await restoreLayout(services);
    if (!result) actions.fail('Nincs elmentett korábbi állapot.');
    await actions.logAdmin(client, guild, interaction.user.id, KEY, { metadata: { action: answer, done: result.done, failures: result.failures.length } }).catch(() => {});
    await interaction.editReply(ui.card({
      color: result.failures.length ? ui.COLORS.warn : ui.COLORS.success,
      title: answer === 'apply' ? 'Az új felépítés él' : 'A korábbi állapot visszaállt',
      intro: `${result.done} lépés kész${result.failures.length ? `, ${result.failures.length} nem sikerült` : ''}.`,
      sections: result.failures.length ? [['**Nem sikerült**', ...result.failures.slice(0, 15).map((line) => ui.clip(line, 200))]] : [],
      footer: result.failures.length ? 'Futtasd újra a parancsot: ami kész, azt nem ismétli meg.' : (answer === 'apply' ? 'Visszavonni ugyanezzel a paranccsal, a Visszaállítás gombbal lehet.' : null),
    }));
  } catch (error) {
    if (!error.userFacing) console.error(`/admin csatorna átrendezés hiba: ${error.message}`);
    await interaction.editReply(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error))).catch(() => {});
  } finally {
    running = false;
  }
}

module.exports = { handlers: { [KEY]: layoutPreview }, handleComponent, timeouts: { [KEY]: 60 * 1000 } };
