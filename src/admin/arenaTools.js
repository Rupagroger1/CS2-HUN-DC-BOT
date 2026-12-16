const crypto = require('node:crypto');
const { ButtonStyle, MessageFlags } = require('discord.js');
const launchAnnouncement = require('../services/arenaLaunchAnnouncement');
const eloGuide = require('../services/arenaEloGuide');
const { refreshEverywhere } = require('../services/arenaLaunchReset');
const access = require('./access');
const actions = require('./actions');
const ui = require('./ui');

// /admin arena …: az 1v1 aréna nyilvános nyitása (a tulajdonos kérése, 2026-12-05).
//   - verseny-felhivas [csatorna] [ping]: a nyitás és a decemberi verseny bejelentése (services/arenaLaunchAnnouncement.js).
//     Csatorna nélkül csak te látod; csatornával oda megy ki; @everyone csak a "ping" bepipálásával.
//   - elo-nullazas: mindenki ELO-ja 0, archív nélkül (services/arenaRatings.js resetAllRatings), megerősítés után.
//   - elo-magyarazat [csatorna] [ping]: az ELO-rendszer magyarázata (services/arenaEloGuide.js; 2026-12-16). A bot
//     magától is kiteszi egyszer a #1v1-szerver csatornába; ezzel máshova (pl. a bejelentésekbe) is kiküldhető.

const CONFIRM_TTL_MS = 5 * 60 * 1000;
const pendingResets = new Map();

function previewChannel(interaction) {
  const channel = interaction.options.getChannel('csatorna');
  if (channel && !channel.isTextBased()) actions.fail('Csak szöveges csatornába lehet küldeni.');
  return channel;
}

async function contestAnnouncement(interaction, res) {
  const channel = previewChannel(interaction);
  const ping = interaction.options.getBoolean('ping') === true;
  if (ping && !channel) actions.fail('A pinghez add meg a csatornát is (az előnézet senkit nem pingel).');
  await res.loading('Verseny-felhívás…');
  const payload = launchAnnouncement.buildAnnouncement({ arenaServer: interaction.client.arenaServer, ping });
  let message = null;
  if (channel) message = await channel.send(payload);
  else await interaction.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
  if (channel) {
    await actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, 'arena verseny-felhivas', {
      metadata: { channelId: channel.id, ping },
    }).catch(() => {});
  }

  const ratings = interaction.client.arenaRatings;
  const stats = ratings ? await ratings.resetPreview().catch(() => null) : null;
  const where = channel
    ? `kiküldve ide: <#${channel.id}>${message?.url ? ` ([ugrás](${message.url}))` : ''}, ${ping ? '**@everyone pinggel**' : 'ping nélkül'}`
    : 'lent, csak te látod';
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '🏆 1v1 verseny-felhívás',
    sections: [[
      ui.line('Hol', where),
      ui.line('Verseny vége', ui.fullDate(launchAnnouncement.CONTEST_END_MS)),
      stats && stats.ranked > 0
        ? `-# ⚠️ A toplistán még ${stats.ranked} játékos van (legjobb: ${stats.topElo} ELO). A felhívás „mindenki 0 ELO-ról indul”-t ír: `
          + 'az éles kiküldés előtt futtasd az /admin arena elo-nullazas parancsot.'
        : null,
    ].filter(Boolean)],
  }));
}

async function eloGuidePost(interaction, res) {
  const channel = previewChannel(interaction);
  const ping = interaction.options.getBoolean('ping') === true;
  if (ping && !channel) actions.fail('A pinghez add meg a csatornát is (az előnézet senkit nem pingel).');
  await res.loading('ELO-magyarázat…');
  const { client } = interaction;
  let message = null;
  let tracked = false;
  if (channel) {
    // A #1v1-szerver csatornába küldött példány lesz a magától frissülő (a korábbi lekerül), és az állapotkártya alá kerül.
    ({ tracked, message = null } = await eloGuide.postTracked(client, channel, { ping }));
    if (tracked) await Promise.resolve(client.arenaServer?.updateCard?.({ force: true })).catch(() => {});
    else message = await channel.send(eloGuide.buildGuide({ arenaServer: client.arenaServer, ping }));
    await actions.logAdmin(client, interaction.guild, interaction.user.id, 'arena elo-magyarazat', {
      metadata: { channelId: channel.id, ping, tracked },
    }).catch(() => {});
  } else {
    const payload = eloGuide.buildGuide({ arenaServer: client.arenaServer });
    await interaction.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
  }
  const where = channel
    ? `kiküldve ide: <#${channel.id}>${message?.url ? ` ([ugrás](${message.url}))` : ''}, ${ping ? '**@everyone pinggel**' : 'ping nélkül'}`
    : 'lent, csak te látod';
  const note = tracked
    ? '-# Ez a magától frissülő példány: a korábbi lekerült, és az állapotkártya alá került.'
    : '-# A #1v1-szerver csatornában a bot magától is kint tartja (és a szabályok változásakor újra kiküldi); máshová '
      + 'kiküldött példányt nem frissít.';
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '📈 ELO-magyarázat',
    sections: [[ui.line('Hol', where), note]],
  }));
}

async function resetElo(interaction, res) {
  const ratings = interaction.client.arenaRatings;
  if (!ratings) actions.fail('Az 1v1 aréna ELO-rendszere nem fut.');
  await res.loading('Adatok betöltése…');
  const stats = await ratings.resetPreview();
  const now = Date.now();
  for (const [key, value] of pendingResets) {
    if (value.expiresAt < now) pendingResets.delete(key);
  }
  const token = crypto.randomBytes(6).toString('hex');
  pendingResets.set(token, { actorId: interaction.user.id, expiresAt: now + CONFIRM_TTL_MS });

  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: '⚠️ Biztosan nullázod mindenki ELO-ját?',
    intro: 'Mindenki **0 ELO**-ra, **0–0** mérlegre és **Silver I**-re áll, archív nélkül. A nevek és a Steam-összekötések '
      + 'megmaradnak, előtte adatbázis-mentés készül. **Ez nem vonható vissza.**',
    sections: [[
      ui.line('Játékos', `${ui.formatNumber(stats.players)} (ebből a toplistán: ${ui.formatNumber(stats.ranked)})`),
      ui.line('Most a legjobb', `${ui.formatNumber(stats.topElo)} ELO`),
      '-# A játékszerveren épp folyó párbajok eredménye már a 0-hoz adódik.',
    ]],
    footer: 'A megerősítés 5 percig érvényes.',
    rows: [ui.row(
      ui.button(`admin:ar:${token}:yes`, 'Igen, nullázom', ButtonStyle.Danger, { emoji: '🗑️' }),
      ui.button(`admin:ar:${token}:no`, 'Mégse', ButtonStyle.Secondary),
    )],
  }));
}

async function handleComponent(interaction) {
  const [, , token, answer] = interaction.customId.split(':');
  const pending = pendingResets.get(token);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingResets.delete(token);
    await interaction.update(ui.noticeCard('A megerősítés lejárt, futtasd újra a parancsot.', '⌛ Lejárt'));
    return;
  }
  if (pending.actorId !== interaction.user.id) {
    await interaction.reply({ ...ui.errorCard('Ezt a megerősítést nem te kérted.'), flags: ui.V2_EPHEMERAL });
    return;
  }
  pendingResets.delete(token);
  if (answer !== 'yes') {
    await interaction.update(ui.noticeCard('Nem történt változás.', '↩️ Megszakítva'));
    return;
  }
  const denial = access.denialText(interaction.member, 'arena elo-nullazas');
  if (denial) {
    await interaction.update(ui.errorCard(denial, '⛔ Nincs jogosultságod'));
    return;
  }
  const ratings = interaction.client.arenaRatings;
  if (!ratings) actions.fail('Az 1v1 aréna ELO-rendszere nem fut.');
  await interaction.deferUpdate();
  try {
    const result = await ratings.resetAllRatings({ reason: '1v1: ELO-nullázás a nyilvános nyitás előtt' });
    await refreshEverywhere(interaction.client);
    await actions.logAdmin(interaction.client, interaction.guild, interaction.user.id, 'arena elo-nullazas', {
      metadata: { players: result.players, ranked: result.ranked, topElo: result.topElo, backup: result.backup },
    }).catch(() => {});
    await interaction.editReply(ui.card({
      color: ui.COLORS.success,
      title: '🔄 Mindenki ELO-ja nullázva',
      sections: [[
        ui.line('Játékos', `${ui.formatNumber(result.players)} (ebből a toplistán volt: ${ui.formatNumber(result.ranked)})`),
        ui.line('Előtte a legjobb', `${ui.formatNumber(result.topElo)} ELO`),
        ui.line('Mentés', result.backup),
        '-# Az állapotkártya, a weboldal toplistája és a profilok frissítve; a játékszerver fél percen belül 0-t mutat.',
      ]],
    }));
  } catch (error) {
    if (!error.userFacing) console.error(`/admin arena elo-nullázás hiba: ${error.message}`);
    await interaction.editReply(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error)));
  }
}

module.exports = {
  handlers: {
    'arena verseny-felhivas': contestAnnouncement,
    'arena elo-nullazas': resetElo,
    'arena elo-magyarazat': eloGuidePost,
  },
  handleComponent,
};
