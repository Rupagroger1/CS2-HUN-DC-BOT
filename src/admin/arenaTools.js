const crypto = require('node:crypto');
const { ButtonStyle, MessageFlags, escapeMarkdown } = require('discord.js');
const launchAnnouncement = require('../services/arenaLaunchAnnouncement');
const eloGuide = require('../services/arenaEloGuide');
const { formatPoints } = require('../services/arenaSkill');
const { refreshEverywhere } = require('../services/arenaRefresh');
const { MIN_PAIR_DUELS, reviewPairs } = require('../services/arenaFarmSignals');
const access = require('./access');
const actions = require('./actions');
const ui = require('./ui');

// /admin arena …: az 1v1 aréna nyilvános nyitása (a tulajdonos kérése, 2026-12-05).
//   - verseny-felhivas [csatorna] [ping]: a nyitás és a decemberi verseny bejelentése (services/arenaLaunchAnnouncement.js).
//     Csatorna nélkül csak te látod; csatornával oda megy ki; @everyone csak a "ping" bepipálásával.
//   - elo-nullazas: mindenki ELO-ja 0, archív nélkül (services/arenaRatings.js resetAllRatings), megerősítés után.
//   - elo-magyarazat [csatorna] [ping]: az ELO-rendszer magyarázata (services/arenaEloGuide.js; 2026-12-16). A bot
//     magától is kiteszi egyszer a #1v1-szerver csatornába; ezzel máshova (pl. a bejelentésekbe) is kiküldhető.
//   - jatekos-nullazas <játékos> [figyelmeztetés] [indok]: egy játékos ELO-jának nullázása (a tulajdonos kérése,
//     2026-12-21, csalás miatt): 0 ELO, 0–0, Silver I, a futó szezon pontot érő párbajai nem számítanak (ArenaRatings.
//     resetPlayer), megerősítés után. Ha a játékos összekötötte a Discord-fiókját, a bot privátban figyelmezteti.
//     A játékos a listából választható (név, Discord-név vagy SteamID szerint keres).
//   - gyanus-parok [játékos]: ELO-farmolásra utaló jelek a futó szezon párbajaiból (services/arenaFarmSignals.js; a tulajdonos
//     kérése, 2026-12-24). Csak olvas: jelzés, nem bizonyíték, semmit nem módosít.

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

// --- Egy játékos nullázása ---

const DEFAULT_PLAYER_RESET_REASON = 'csalás';

function memberNameOf(guild, discordId) {
  if (!discordId) return null;
  const member = guild?.members?.cache?.get?.(String(discordId));
  if (!member || member.user?.bot) return null;
  return member.displayName || member.user?.globalName || member.user?.username || null;
}

function cleanText(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

// A játékos neve, ahogy a toplistán látszik (Discord-név, ha összekötötte, különben a játékbeli), és a játékbeli neve.
function playerNames(guild, player) {
  const game = cleanText(player.name);
  const discord = cleanText(memberNameOf(guild, player.discordId));
  return { shown: discord || game || 'Névtelen játékos', game, discord };
}

function matchesQuery(guild, player, query) {
  if (!query) return true;
  if (player.steamId64 === query) return true;
  const { game, discord } = playerNames(guild, player);
  const needle = query.toLowerCase();
  return [game, discord].some((name) => name && name.toLowerCase().includes(needle));
}

function choiceLabel(guild, player) {
  const { shown, game } = playerNames(guild, player);
  const alias = game && game !== shown ? ` (játékban: ${game})` : '';
  const label = `${player.position}. ${shown}${alias} – ${player.elo} ELO, ${player.wins}–${player.losses}`;
  // A díszes betűk és az emojik két kódegységből állnak: ha a vágás kettészeli őket, a Discord az EGÉSZ listát elutasítja
  // („Beállítások betöltése sikertelen”). A fél karakter ezért kimarad.
  return ui.clip(label, 100).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}

// A választólistára a Discord 3 másodpercet vár. Ha az adatbázis lassú vagy hibázik, a legutóbbi ismert listát adjuk.
const CHOICES_WAIT_MS = 1_500;
const CHOICES_FIRST_WAIT_MS = 2_300; // amíg nincs korábbi lista
const lastPlayers = new WeakMap();

async function playersForChoices(ratings) {
  const cached = lastPlayers.get(ratings) ?? null;
  const fresh = ratings.listPlayersForAdmin().then((players) => {
    lastPlayers.set(ratings, players);
    return players;
  });
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, cached ? CHOICES_WAIT_MS : CHOICES_FIRST_WAIT_MS, cached); });
  try {
    const players = await Promise.race([fresh, late]);
    if (!players) console.warn('1v1 játékoskereső: az adatbázis nem válaszolt időben.');
    return players ?? [];
  } catch (error) {
    if (!cached) throw error;
    console.warn(`1v1 játékoskereső: ${error.message}; a korábbi listát adom.`);
    return cached;
  } finally {
    clearTimeout(timer);
    fresh.catch(() => {});
  }
}

async function autocomplete(interaction) {
  const ratings = interaction.client.arenaRatings;
  if (!ratings) return [];
  const query = String(interaction.options.getFocused() ?? '').trim();
  const players = await playersForChoices(ratings);
  const seen = new Set(); // egy Steam-fiók két Discord-fiókhoz kötve is csak egyszer
  return players
    .filter((player) => matchesQuery(interaction.guild, player, query) && !seen.has(player.steamId64) && seen.add(player.steamId64))
    .slice(0, 25)
    .map((player) => ({ name: choiceLabel(interaction.guild, player), value: player.steamId64 }));
}

// A beírt érték: a listából választott SteamID, vagy egy név (pontos egyezés a játékbeli vagy a Discord-névvel).
async function resolvePlayer(interaction, ratings, raw) {
  const value = String(raw ?? '').trim();
  if (/^\d{17}$/.test(value)) return value;
  const players = await ratings.listPlayersForAdmin(1000);
  const needle = value.toLowerCase();
  const exact = players.filter((player) => {
    const { game, discord } = playerNames(interaction.guild, player);
    return [game, discord].some((name) => name && name.toLowerCase() === needle);
  });
  if (exact.length === 1) return exact[0].steamId64;
  if (exact.length > 1) actions.fail(`Több játékosnak is ez a neve (${exact.length}). Válaszd ki a listából.`);
  actions.fail(`Nincs ilyen nevű játékos az 1v1 arénában: **${ui.clip(value, 60)}**. Válaszd ki a listából.`);
  return null;
}

async function resetPlayerCommand(interaction, res) {
  const ratings = interaction.client.arenaRatings;
  if (!ratings) actions.fail('Az 1v1 aréna ELO-rendszere nem fut.');
  await res.loading('Adatok betöltése…');
  const steamId64 = await resolvePlayer(interaction, ratings, interaction.options.getString('jatekos', true));
  const preview = await ratings.playerResetPreview(steamId64);
  if (!preview) actions.fail('Ez a játékos még nem játszott az 1v1 arénában.');
  const { player, ratedDuels } = preview;
  const warn = interaction.options.getBoolean('figyelmeztetes') !== false;
  const reason = cleanText(interaction.options.getString('indok')) ?? DEFAULT_PLAYER_RESET_REASON;
  const discordIds = await ratings.getDiscordIdsForSteam(steamId64);
  const { shown, game } = playerNames(interaction.guild, player);

  const now = Date.now();
  for (const [key, value] of pendingResets) {
    if (value.expiresAt < now) pendingResets.delete(key);
  }
  const token = crypto.randomBytes(6).toString('hex');
  pendingResets.set(token, {
    kind: 'player', actorId: interaction.user.id, expiresAt: now + CONFIRM_TTL_MS, steamId64, warn, reason, shown,
  });

  let dmLine;
  if (!warn) dmLine = 'nem küldök (kikapcsoltad)';
  else if (discordIds.length) dmLine = `igen, neki: ${discordIds.map((id) => `<@${id}>`).join(', ')}`;
  else dmLine = '**nem lehet**: nem kötötte össze a Discord-fiókját a Steam-fiókjával';
  await res.show(ui.card({
    color: ui.COLORS.sanction,
    title: `⚠️ Biztosan nullázod ${shown} ELO-ját?`,
    intro: '**0 ELO**-ra, **0–0** mérlegre és **Silver I**-re áll, a rejtett tudásértéke is újraindul, és a futó szezon '
      + 'pontot érő párbajai „nem számított”-ra állnak (a weboldal heti toplistájáról és a profiljáról is eltűnik). Az '
      + 'ellenfelek ELO-ja nem változik. Előtte adatbázis-mentés készül. **Ez nem vonható vissza.**',
    sections: [[
      ui.line('Játékos', `${shown}${game && game !== shown ? ` (játékban: ${game})` : ''}`),
      ui.line('Steam', `[${steamId64}](https://steamcommunity.com/profiles/${steamId64})`),
      ui.line('Most', `${ui.formatNumber(player.elo)} ELO (legjobb: ${ui.formatNumber(player.bestElo)}), `
        + `${player.wins}–${player.losses}${player.rank ? `, ${player.rank}. hely` : ''}`),
      ui.line('Nem számított lesz', `${ui.formatNumber(ratedDuels)} párbaj`),
      ui.line('Indok', reason),
      ui.line('Privát figyelmeztetés', dmLine),
    ]],
    footer: 'A megerősítés 5 percig érvényes.',
    rows: [ui.row(
      ui.button(`admin:ar:${token}:yes`, 'Igen, nullázom', ButtonStyle.Danger, { emoji: '🗑️' }),
      ui.button(`admin:ar:${token}:no`, 'Mégse', ButtonStyle.Secondary),
    )],
  }));
}

function warningDm(guild, client, reason) {
  return actions.dmCard(guild, {
    color: ui.COLORS.sanction,
    title: '⚠️ Figyelmeztetés – 1v1 aréna',
    lines: [
      'Az 1v1 arénában szerzett **ELO-dat nulláztuk**, mert szabálytalanul szerezted.',
      `**Indok:** ${ui.clip(reason, 300)}`,
      '',
      '**Ha ezt továbbra is folytatod, ki leszel tiltva a szerverről.**',
      '',
      actions.appealHint(client),
    ],
  });
}

async function confirmPlayerReset(interaction, pending) {
  const denial = access.denialText(interaction.member, 'arena jatekos-nullazas');
  if (denial) {
    await interaction.update(ui.errorCard(denial, '⛔ Nincs jogosultságod'));
    return;
  }
  const { client, guild } = interaction;
  const ratings = client.arenaRatings;
  if (!ratings) actions.fail('Az 1v1 aréna ELO-rendszere nem fut.');
  await interaction.deferUpdate();
  try {
    const result = await ratings.resetPlayer(pending.steamId64, {
      reason: `1v1: ${pending.shown} ELO-jának nullázása (${pending.reason})`,
    });
    if (!result) actions.fail('Ez a játékos már nincs az 1v1 aréna adatai között.');
    await Promise.resolve(client.arenaSiteStats?.invalidate?.()).catch(() => {});
    await refreshEverywhere(client);

    const discordIds = await ratings.getDiscordIdsForSteam(pending.steamId64);
    const sent = [];
    if (pending.warn) {
      for (const discordId of discordIds) {
        // eslint-disable-next-line no-await-in-loop
        const user = await client.users.fetch(discordId).catch(() => null);
        // eslint-disable-next-line no-await-in-loop
        if (user && await actions.sendDm(user, warningDm(guild, client, pending.reason))) sent.push(discordId);
      }
    }
    let dmLine;
    if (!pending.warn) dmLine = 'nem ment (kikapcsoltad)';
    else if (!discordIds.length) dmLine = '**nem ment**: nem kötötte össze a Discord-fiókját, így nem tudom, ki ő Discordon';
    else if (sent.length) dmLine = `elküldve: ${sent.map((id) => `<@${id}>`).join(', ')}`;
    else dmLine = '**nem ment**: a privát üzenetei zárva vannak (vagy már nincs a szerveren)';

    await actions.logAdmin(client, guild, interaction.user.id, 'arena jatekos-nullazas', {
      targetId: discordIds[0] ?? null,
      reason: pending.reason,
      metadata: {
        steamId64: pending.steamId64, name: result.name, elo: result.elo, bestElo: result.bestElo, wins: result.wins,
        losses: result.losses, voidedDuels: result.voidedDuels, backup: result.backup, dmSent: sent.length > 0,
      },
    }).catch(() => {});
    await interaction.editReply(ui.card({
      color: ui.COLORS.success,
      title: `🔄 ${pending.shown} ELO-ja nullázva`,
      sections: [[
        ui.line('Előtte', `${ui.formatNumber(result.elo)} ELO (legjobb: ${ui.formatNumber(result.bestElo)}), ${result.wins}–${result.losses}`),
        ui.line('Most', '0 ELO, 0–0, Silver I'),
        ui.line('Nem számított lett', `${ui.formatNumber(result.voidedDuels)} párbaj`),
        ui.line('Privát figyelmeztetés', dmLine),
        ui.line('Mentés', result.backup),
        '-# Az állapotkártya, a weboldal toplistája és a profilok frissítve; a játékszerver fél percen belül 0-t mutat.',
      ]],
    }));
  } catch (error) {
    if (!error.userFacing) console.error(`/admin arena jatekos-nullazas hiba: ${error.message}`);
    await interaction.editReply(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error)));
  }
}

// --- ELO-farmolásra utaló jelek ---

// Ennyi pár fér ki olvashatóan egy kártyára, és ennyi karakter a párokra (a Discord az egész kártyára 4000-et enged).
const PAIRS_SHOWN = 10;
const PAIRS_TEXT = 3200;
const SITE = 'https://cs2hun.hu';

async function suspiciousPairs(interaction, res) {
  const { client, guild } = interaction;
  const ratings = client.arenaRatings;
  if (!ratings) actions.fail('Az 1v1 aréna ELO-rendszere nem fut.');
  await res.loading('Párbajok átnézése…');
  const raw = interaction.options.getString('jatekos');
  const player = raw ? await resolvePlayer(interaction, ratings, raw) : null;
  const duels = await ratings.getSeasonDuels();
  const pairs = reviewPairs(duels, { player });

  const players = new Map((await ratings.listPlayersForAdmin(1000)).map((row) => [row.steamId64, row]));
  const nameOf = (id) => {
    const row = players.get(id);
    return row ? `${escapeMarkdown(ui.clip(playerNames(guild, row).shown, 32))} (${ui.formatNumber(row.elo)} ELO)` : 'Névtelen játékos';
  };
  const slugs = client.arenaWebsite?.eligible ?? new Map();
  const describe = (pair) => {
    const [one, two] = [slugs.get(pair.favourite), slugs.get(pair.other)];
    const strong = pair.signals.some((item) => item.strong);
    const mark = strong ? '🔴' : pair.signals.length ? '🟡' : '⚪';
    return [
      `${mark} **${nameOf(pair.favourite)}** – **${nameOf(pair.other)}**`,
      `${ui.formatNumber(pair.duels)} párbaj, ${pair.wins}–${pair.losses}, az első ${pair.points < 0 ? '−' : '+'}${formatPoints(Math.abs(pair.points))} ELO-t szerzett`
        + `${one && two ? ` · [párbajok](${SITE}/jatekos/${one}?parbajok=${two})` : ''}`,
      ...pair.signals.map((item) => `- ${item.text}`),
    ];
  };
  const sections = [];
  let length = 0;
  for (const pair of pairs.slice(0, PAIRS_SHOWN)) {
    const lines = describe(pair);
    length += lines.join('\n').length;
    if (length > PAIRS_TEXT) break;
    sections.push(lines);
  }
  const who = player ? nameOf(player) : null;
  let intro = `${ui.formatNumber(duels.length)} párbaj a futó szezonból. Ezek **jelek, nem bizonyítékok**: kevés játékosnál a párosítás is `
    + 'ugyanazokat hozza össze. Döntés előtt nézd meg a párbajaikat.';
  if (!pairs.length) {
    intro = who
      ? 'Ebben a szezonban még nem párbajozott.'
      : `${ui.formatNumber(duels.length)} párbajt néztem át a futó szezonból, feltűnő párt nem találtam (legalább ${MIN_PAIR_DUELS} közös párbajtól nézem).`;
  }
  const hidden = pairs.length - sections.length;
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: who ? `🔎 ${who} ellenfelei` : '🔎 Feltűnő párok az 1v1 arénában',
    intro,
    sections,
    footer: pairs.length
      ? `🔴 erős jel · 🟡 lehet ártatlan is${who ? ' · ⚪ nincs jel' : ''}${hidden > 0 ? ` · még ${hidden} pár${who ? '' : ' (egy játékosra a „játékos” mezővel szűkíthetsz)'}` : ''}`
      : null,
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
  if (pending.kind === 'player') {
    await confirmPlayerReset(interaction, pending);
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
    'arena jatekos-nullazas': resetPlayerCommand,
    'arena gyanus-parok': suspiciousPairs,
  },
  autocomplete,
  handleComponent,
};
