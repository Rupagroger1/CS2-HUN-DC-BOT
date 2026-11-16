const {
  ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} = require('discord.js');
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('../services/commandAccess');
const giveawayTools = require('../admin/giveawayTools');
const ui = require('../admin/ui');

// /nyereményjáték: a Támogatók és az adminok ezzel indítanak nyereményjátékot (2026-11-16 óta ez az egyetlen indító
// parancs: az /admin nyereményjáték indítás beleolvadt, a tulajdonos kérésére). A poszt alapból a 🎁┃nyereményjátékok
// szobába kerül; más szobát (csatorna opció) csak admin választhat. A válasz csak a parancs kiadójának látszik. A lezárás,
// az újrasorsolás és a jelentkezőlista az adminoknál marad (/admin nyereményjáték).
//
// Kinek látszik: a Discord csak szerver-szintű joghoz tudja kötni, rangonként nem. Az "Áthelyezés" (Move Members)
// joga a Támogatónak és a stábnak van meg, a sima tagoknak nincs, ezért erre van kötve. Ha a Támogató rang elveszti
// ezt a jogot, a parancs eltűnik nála (a Szerverbeállítások → Integrációk alatt rangra is megadható).
const GIVEAWAY_CHANNEL_ID = '1112090826349236314';
const HOST_ROLE_IDS = new Set(['1119268525236817942']);
const START_KEY = 'nyeremenyjatek inditas';
const IGNORABLE_CODES = new Set([10062, 10008, 40060]);

function canHost(member) {
  if (resolveMemberStaffLevel(member) >= STAFF_LEVELS.PROBAIDOS_ADMIN) return true;
  const roles = member?.roles?.cache ?? null;
  if (roles) return [...HOST_ROLE_IDS].some((id) => roles.has(id));
  // Gyorsítótár nélküli tagnál (API-tag) a rangok azonosítótömbként jönnek.
  return Array.isArray(member?.roles) && member.roles.some((id) => HOST_ROLE_IDS.has(String(id)));
}

function isIgnorable(error) {
  return IGNORABLE_CODES.has(error?.code) || error?.code === 'InteractionAlreadyReplied';
}

async function resolveGiveawayChannel(guild) {
  return guild.channels.cache.get(GIVEAWAY_CHANNEL_ID)
    ?? await guild.channels.fetch(GIVEAWAY_CHANNEL_ID).catch(() => null);
}

const data = giveawayTools.addStartOptions(new SlashCommandBuilder()
  .setName('nyeremenyjatek')
  .setNameLocalization('hu', 'nyereményjáték')
  .setDescription('Nyereményjáték indítása (alapból a nyereményjáték-szobában).')
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.MoveMembers))
  .addChannelOption((option) => option
    .setName('csatorna')
    .setDescription('Csak adminoknak: más szoba (alapból a nyereményjáték-szoba).')
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setRequired(false));

function isAdmin(member) {
  return resolveMemberStaffLevel(member) >= STAFF_LEVELS.PROBAIDOS_ADMIN;
}

async function execute(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: 'Ez a parancs csak a szerveren használható.', flags: MessageFlags.Ephemeral });
    return;
  }
  const res = ui.createResponder(interaction);
  if (!canHost(interaction.member)) {
    await res.show(ui.errorCard('Nyereményjátékot a Támogatók és az adminok indíthatnak.', '⛔ Nincs jogosultságod'));
    return;
  }

  try {
    const chosen = interaction.options.getChannel?.('csatorna') ?? null;
    if (chosen && !isAdmin(interaction.member)) {
      await res.show(ui.errorCard('Más szobát csak admin választhat. Hagyd üresen a csatorna opciót: a nyereményjáték-szobába kerül.', '⛔ Nincs jogosultságod'));
      return;
    }
    const channel = chosen ?? await resolveGiveawayChannel(interaction.guild);
    if (!channel) {
      await res.show(ui.errorCard('Nem találom a nyereményjáték-szobát. Szólj egy adminnak.'));
      return;
    }
    await giveawayTools.start(interaction, res, { fixedChannel: channel });
  } catch (error) {
    if (isIgnorable(error)) return;
    if (!error.userFacing) console.error(`/nyereményjáték hiba: ${error.message}`);
    await res.show(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error))).catch(() => {});
  }
}

async function autocomplete(interaction) {
  let choices = [];
  if (canHost(interaction.member)) {
    try {
      choices = await giveawayTools.autocomplete(interaction, START_KEY);
    } catch (error) {
      if (!isIgnorable(error)) console.warn(`/nyereményjáték autocomplete hiba: ${error.message}`);
    }
  }
  await interaction.respond((choices ?? []).slice(0, 25)).catch(() => {});
}

module.exports = {
  data,
  execute,
  autocomplete,
  canHost,
  GIVEAWAY_CHANNEL_ID,
  // A válaszok láthatóságát a parancs maga intézi (mind csak a kiadónak szól), mint az /admin-nál.
  disablePrivateErrorTransport: true,
  preventConcurrentUsage: true,
  timeoutMs: 60 * 1000,
  resolveSlowWarnMs: () => 60 * 1000,
};
