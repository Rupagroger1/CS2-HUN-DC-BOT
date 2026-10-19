const crypto = require('node:crypto');
const fs = require('node:fs');
const { AttachmentBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { buildAnnouncement, isAnnouncementMessage } = require('../services/milestoneAnnouncement');
const access = require('./access');
const actions = require('./actions');
const ui = require('./ui');

// /admin bejelentés-6000: a 6.000 tagos bejelentés (szöveg és képek: src/services/milestoneAnnouncement.js).
// Csatorna nélkül előnézet, amit csak a moderátor lát; csatornával megerősítés után oda küldi ki. Ha a kártya
// már kint van az adott csatornában, nem küldi el másodszor.

const KEY = 'bejelentes-6000';
const CONFIRM_TTL_MS = 5 * 60 * 1000;
const RECENT_MESSAGE_SCAN = 25;
const pendingConfirmations = new Map();

const REQUIRED_PERMISSIONS = [
  [PermissionFlagsBits.ViewChannel, 'Csatorna megtekintése'],
  [PermissionFlagsBits.SendMessages, 'Üzenetek küldése'],
  [PermissionFlagsBits.AttachFiles, 'Fájlok csatolása'],
];

// Kattintható /help a láblécben; ha nem található a parancs, sima szöveg marad.
async function helpMention(guild) {
  const guildCommands = await guild.commands.fetch().catch(() => null);
  const help = guildCommands?.find((command) => command.name === 'help')
    ?? (await guild.client.application?.commands.fetch().catch(() => null))?.find((command) => command.name === 'help');
  return help ? `</help:${help.id}>` : '/help';
}

async function prepare(interaction, { ping }) {
  const { guild } = interaction;
  const announcement = buildAnnouncement({
    botName: guild.client.user.globalName ?? guild.client.user.username,
    helpCommand: await helpMention(guild),
    ping,
  });
  if (announcement.problems.length) actions.fail(`A bejelentés nem küldhető:\n${announcement.problems.join('\n')}`);
  const sizeLimit = interaction.attachmentSizeLimit;
  const tooBig = Number.isFinite(sizeLimit)
    ? announcement.images.filter((image) => fs.statSync(image.path).size > sizeLimit)
    : [];
  if (tooBig.length) {
    actions.fail(`Túl nagy kép a szerver feltöltési korlátjához (${Math.round(sizeLimit / 1024 / 1024)} MB): ${tooBig.map((image) => image.name).join(', ')}`);
  }
  return {
    components: announcement.components,
    files: announcement.images.map((image) => new AttachmentBuilder(image.path, { name: image.name })),
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: ping ? ['everyone'] : [] },
  };
}

async function findExisting(channel) {
  const recent = await channel.messages.fetch({ limit: RECENT_MESSAGE_SCAN }).catch(() => null);
  return recent?.find((message) => isAnnouncementMessage(message, channel.client.user.id)) ?? null;
}

function requireSendable(channel, ping) {
  if (!channel.isTextBased()) actions.fail('Csak szöveges csatornába lehet küldeni.');
  const permissions = channel.permissionsFor(channel.guild.members.me);
  const needed = ping ? [...REQUIRED_PERMISSIONS, [PermissionFlagsBits.MentionEveryone, '@everyone említése']] : REQUIRED_PERMISSIONS;
  const missing = needed.filter(([flag]) => !permissions?.has(flag)).map(([, label]) => label);
  if (missing.length) actions.fail(`A botnak ebben a csatornában nincs joga ehhez: ${missing.join(', ')}.`);
}

async function announcement6000(interaction, res) {
  const channel = interaction.options.getChannel('csatorna');
  const ping = interaction.options.getBoolean('ping') === true;

  if (!channel) {
    await res.loading('Előnézet készül…');
    const payload = await prepare(interaction, { ping });
    // Az előnézetben a @everyone csak szövegként látszik, senkit nem értesít.
    await interaction.followUp({ ...payload, allowedMentions: { parse: [] }, flags: payload.flags | MessageFlags.Ephemeral });
    await res.show(ui.card({
      color: ui.COLORS.info,
      title: '👁️ 6.000 tagos bejelentés: előnézet',
      sections: [[
        ui.line('Hol', 'lent, csak te látod'),
        ui.line('Ping', ping ? '@everyone (az előnézetben nem értesít senkit)' : 'nincs'),
      ]],
      footer: 'Kiküldés: ugyanez a parancs a csatorna opcióval (megerősítés után megy ki).',
    }));
    return;
  }

  requireSendable(channel, ping);
  await res.loading('Csatorna ellenőrzése…');
  const existing = await findExisting(channel);
  if (existing) {
    await res.show(ui.noticeCard(`A bejelentés már kint van ebben a csatornában: [ugrás](${existing.url})\nMásodszor nem küldöm ki.`, 'ℹ️ Már kiküldve'));
    return;
  }

  const token = crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  for (const [key, value] of pendingConfirmations) {
    if (value.expiresAt < now) pendingConfirmations.delete(key);
  }
  pendingConfirmations.set(token, { actorId: interaction.user.id, channelId: channel.id, ping, expiresAt: now + CONFIRM_TTL_MS });

  await res.show(ui.card({
    color: ui.COLORS.warn,
    title: '📣 Biztosan kiküldöd?',
    intro: 'A 6.000 tagos bejelentés mindenki számára megjelenik. Kiküldés után csak törölni lehet.',
    sections: [[
      ui.line('Csatorna', `<#${channel.id}>`),
      ui.line('Ping', ping ? '@everyone' : 'nincs'),
    ]],
    footer: 'A megerősítés 5 percig érvényes. Előnézet: a parancs csatorna nélkül.',
    rows: [ui.row(
      ui.button(`admin:ann:${token}:yes`, 'Kiküldés', ButtonStyle.Success, { emoji: '📣' }),
      ui.button(`admin:ann:${token}:no`, 'Mégse', ButtonStyle.Secondary),
    )],
  }));
}

async function handleConfirmation(interaction) {
  const [, , token, answer] = interaction.customId.split(':');
  const pending = pendingConfirmations.get(token);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingConfirmations.delete(token);
    await interaction.update(ui.noticeCard('A megerősítés lejárt, futtasd újra a parancsot.', '⌛ Lejárt'));
    return;
  }
  if (pending.actorId !== interaction.user.id) {
    await interaction.reply({ ...ui.errorCard('Ezt a megerősítést nem te kérted.'), flags: ui.V2_EPHEMERAL });
    return;
  }
  pendingConfirmations.delete(token);
  if (answer !== 'yes') {
    await interaction.update(ui.noticeCard('Nem küldtem ki semmit.', '↩️ Megszakítva'));
    return;
  }
  const denial = access.denialText(interaction.member, KEY);
  if (denial) {
    await interaction.update(ui.errorCard(denial, '⛔ Nincs jogosultságod'));
    return;
  }

  await interaction.update(ui.loadingCard('Kiküldés…'));
  const show = (payload) => interaction.editReply(payload);
  try {
    const channel = await interaction.guild.channels.fetch(pending.channelId).catch(() => null);
    if (!channel) actions.fail('A csatorna már nem létezik.');
    requireSendable(channel, pending.ping);
    // A gomb megnyomásáig valaki más is kiküldhette.
    const existing = await findExisting(channel);
    if (existing) {
      await show(ui.noticeCard(`A bejelentés már kint van ebben a csatornában: [ugrás](${existing.url})\nMásodszor nem küldöm ki.`, 'ℹ️ Már kiküldve'));
      return;
    }
    const message = await channel.send(await prepare(interaction, { ping: pending.ping }));
    await actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, KEY, {
      metadata: { channelId: channel.id, messageUrl: message.url, ping: pending.ping },
    });
    await show(ui.card({
      color: ui.COLORS.success,
      title: '📣 Bejelentés kiküldve',
      sections: [[
        ui.line('Csatorna', `<#${channel.id}>`),
        ui.line('Üzenet', `[ugrás](${message.url})`),
        ui.line('Ping', pending.ping ? '@everyone' : 'nincs'),
      ]],
    }));
  } catch (error) {
    if (!error.userFacing) console.error(`/admin ${KEY} kiküldési hiba: ${error.message}`);
    await show(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error))).catch(() => {});
  }
}

module.exports = {
  handleConfirmation,
  handlers: {
    [KEY]: announcement6000,
  },
  // A négy kép együtt kb. 15 MB, a feltöltés eltarthat egy ideig.
  timeouts: {
    [KEY]: 2 * 60 * 1000,
  },
};
