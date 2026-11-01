// Parancs-szobák: a játékok, a kredit/bolt és a statisztika-kártyák csak a #bot-parancsok szobában futnak, hogy ne
// teljenek meg velük a beszélgetős és a csapatkereső szobák. A /help, a /csapattárs (a hirdetése úgyis a mód szobájába
// kerül) és az /admin bárhol működik; a /pug lobbikártyája abba a szobába kerül, ahol elindították, ezért az a
// csapatkereső szobákban is mehet. Az adminok (Próbaidős Admintól felfelé) mindenhol használhatnak mindent.
// Rossz szobában csak a parancs kiadója kap egy rövid útbaigazítást, és a próbálkozás nem számít bele a várakozási időbe.
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('./commandAccess');
const { MODES } = require('./lfgModes');

const BOT_COMMANDS_CHANNEL_ID = '1112084191794958356';
const LFG_CHANNEL_IDS = Object.values(MODES).map((mode) => mode.channelId);

// A /nyereményjáték posztja mindig a nyereményjáték-szobába kerül, a válasza privát, ezért bárhol kiadható. A /event
// (az aktivitási event saját állása) is csak a kiadójának válaszol, és a felhívás is ezt ajánlja: szintén bárhol megy.
const ANYWHERE = new Set(['help', 'csapattars', 'admin', 'nyeremenyjatek', 'event']);
// Ami itt nem szerepel, az csak a #bot-parancsok szobában fut (az új parancsok is).
const CHANNELS_BY_COMMAND = new Map([
  ['pug', [BOT_COMMANDS_CHANNEL_ID, ...LFG_CHANNEL_IDS]],
]);

function allowedChannelIds(commandName) {
  if (ANYWHERE.has(commandName)) {
    return null;
  }
  return CHANNELS_BY_COMMAND.get(commandName) ?? [BOT_COMMANDS_CHANNEL_ID];
}

// Egy szál a szülő szobája szerint számít (pl. egy szál a #bot-parancsok alatt).
function effectiveChannelId(interaction) {
  const channel = interaction.channel ?? interaction.guild?.channels?.cache?.get(interaction.channelId) ?? null;
  if (channel?.isThread?.() && channel.parentId) {
    return channel.parentId;
  }
  return interaction.channelId;
}

function channelListText(channelIds) {
  const mentions = channelIds.map((id) => `<#${id}>`);
  if (mentions.length === 1) {
    return mentions[0];
  }
  return `${mentions.slice(0, -1).join(', ')} vagy ${mentions[mentions.length - 1]}`;
}

// null, ha a parancs itt futhat; különben a parancs kiadójának szóló útbaigazítás.
function getCommandChannelError(interaction) {
  if (!interaction?.inGuild?.()) {
    return null;
  }
  const allowed = allowedChannelIds(interaction.commandName);
  if (!allowed) {
    return null;
  }
  // Csak a létező szobák számítanak: ha a #bot-parancsok megszűnne, a parancsok ne álljanak le mindenhol.
  const existing = allowed.filter((id) => interaction.guild?.channels?.cache?.has(id));
  if (existing.length === 0 || existing.includes(effectiveChannelId(interaction))) {
    return null;
  }
  if (resolveMemberStaffLevel(interaction.member) > STAFF_LEVELS.NONE) {
    return null;
  }
  return `Ezt a parancsot itt tudod használni: ${channelListText(existing)}`;
}

module.exports = {
  getCommandChannelError,
};
