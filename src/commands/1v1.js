// /1v1 – a közösségi 1v1 aréna szerver:
//   /1v1 állapot   – online-e, melyik pályán megy, kik játszanak, és hogyan lehet csatlakozni (services/arenaServer.js);
//   /1v1 toplista  – a legjobb játékosok ELO szerint (services/arenaRatings.js);
//   /1v1 profil    – egy tag ELO-ja, helyezése és legutóbbi párbajai (a /párosítás paranccsal összekötött Steam-fiók alapján).
// Minden válasz privát.
const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { getLinkedSteamId } = require('../services/steamLinkService');
const { cleanName, playerLabel } = require('../services/arenaServer');

const LEADERBOARD_SIZE = 10;
const COLOR = 0xf97316;
const unix = (ms) => Math.floor(Number(ms) / 1000);

function buildLeaderboardView(rows, { total, minDuels, title, season = null }) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(`🏆 ${title} – toplista (ELO)${season ? ` · ${season}` : ''}`);
  if (!rows.length) {
    embed.setDescription([
      'Még senki sem került fel a toplistára.',
      `A listára az kerül, akinek legalább **${minDuels}** párbaja van a szerveren.`,
    ].join('\n'));
    return { embeds: [embed] };
  }
  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((player) => {
    const place = medals[player.rank - 1] ?? `\`${String(player.rank).padStart(2, ' ')}.\``;
    // A győzelem–vereség mérleg nem jelenik meg (a tulajdonos döntése, 2026-11-01): csak a helyezés és az ELO.
    return `${place} ${playerLabel(player)} · **${player.elo}** ELO`;
  });
  embed.setDescription(lines.join('\n'));
  embed.setFooter({ text: `${total} játékos a listán · legalább ${minDuels} párbaj kell hozzá · saját helyed: /1v1 profil` });
  return { embeds: [embed] };
}

// Egy lezárt szezon sora a profilban: „Tesztszezon: 1182 ELO · 1. hely (34 játékosból)”.
function seasonLine(result) {
  const place = result.rank
    ? `${result.rank}. hely (${result.total} játékosból)`
    : `nem került a toplistára (${result.duels} párbaj)`;
  return `**${result.label}:** ${result.elo} ELO · ${place}`;
}

function buildProfileView({ user, player, recent, linked, self, title, season = null, seasons = [] }) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(`⚔️ ${title} – ${user.displayName ?? user.username}`);
  if (!linked) {
    embed.setDescription(self
      ? 'Még nem kötötted össze a Steam-fiókodat. Írd be a `/párosítás` parancsot (Steam-belépéssel, kb. 1 perc), és utána itt látod az 1v1 eredményeidet.'
      : 'Ez a tag még nem kötötte össze a Steam-fiókját (`/párosítás`), ezért az 1v1 eredményei nem láthatók itt.');
    return { embeds: [embed] };
  }
  if (!player) {
    embed.setDescription(self
      ? 'Még nincs párbajod a szerveren. Csatlakozz: `/1v1 állapot`.'
      : 'Ennek a tagnak még nincs párbaja a szerveren.');
    return { embeds: [embed] };
  }
  const rankText = player.rank
    ? `**${player.rank}.** hely`
    : `még nincs a toplistán (${player.duels}/${player.minDuels} párbaj)`;
  embed.addFields(
    { name: season ? `ELO · ${season}` : 'ELO', value: `**${player.elo}** (legjobb: ${player.bestElo})`, inline: true },
    { name: 'Helyezés', value: rankText, inline: true },
  );
  if (seasons.length) {
    embed.addFields({ name: 'Korábbi szezonok', value: seasons.map(seasonLine).join('\n').slice(0, 1024), inline: false });
  }
  if (recent.length) {
    const lines = recent.map((duel) => {
      const opponent = cleanName(duel.opponentName) || 'ismeretlen';
      const result = duel.won ? '✅' : '❌';
      let change = duel.rated ? `${duel.won ? '+' : '−'}${duel.change}` : 'nem számított';
      // A fejlövéses győzelem +1 pontot ér a győztesnek (a vesztestől nem von le többet).
      if (duel.rated && duel.bonus) change += ` (ebből fejlövés +${duel.bonus})`;
      const weapon = duel.weapon ? ` · ${cleanName(duel.weapon)}${duel.headshot ? ' (fejlövés)' : ''}` : '';
      return `${result} ${opponent} · ${change}${weapon} · <t:${unix(duel.occurredAt)}:R>`;
    });
    embed.addFields({ name: 'Legutóbbi párbajok', value: lines.join('\n').slice(0, 1024), inline: false });
  }
  // A napi párkorlát 2026-11-08 óta nincs: a „nem számított” csak az akkori, korlát miatti párbajoknál látszik.
  embed.setFooter({ text: 'Minden két ember közti párbaj számít (bot ellen nem). „Nem számított”: a 2026. november 8. előtti, napi korlát miatti párbaj.' });
  return { embeds: [embed] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('1v1')
    .setDescription('A közösségi 1v1 aréna szerver: állapot, toplista és profil.')
    .addSubcommand((sub) => sub
      .setName('allapot')
      .setNameLocalization('hu', 'állapot')
      .setDescription('Online-e a szerver, ki játszik, és hogyan csatlakozhatsz.'))
    .addSubcommand((sub) => sub
      .setName('toplista')
      .setDescription('A legjobb 1v1 játékosok ELO szerint.'))
    .addSubcommand((sub) => sub
      .setName('profil')
      .setDescription('ELO, helyezés és a legutóbbi párbajok (alapból a sajátod).')
      .addUserOption((option) => option
        .setName('tag')
        .setDescription('Kinek a profilját nézed meg (alapból a sajátodat).'))),

  buildLeaderboardView,
  buildProfileView,

  async execute(interaction) {
    const arena = interaction.client.arenaServer ?? null;
    const ratings = interaction.client.arenaRatings ?? null;
    const sub = interaction.options?.getSubcommand?.(false) ?? 'allapot';
    if (!arena) {
      await interaction.reply({ content: 'Az 1v1 szerver most nem elérhető.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!arena.configured) {
      await interaction.reply({ ...arena.buildView(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    // A lekérdezés néhány másodpercig is tarthat (offline szervernél kivárjuk a választ), ezért előbb jelezzük, hogy dolgozunk.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (sub === 'toplista') {
      const [rows, total] = await Promise.all([ratings.getLeaderboard(LEADERBOARD_SIZE), ratings.countRanked()]);
      await interaction.editReply({
        ...buildLeaderboardView(rows, { total, minDuels: ratings.minDuels, title: arena.title, season: ratings.currentSeason?.().label }),
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (sub === 'profil') {
      const user = interaction.options.getUser('tag') ?? interaction.user;
      const member = interaction.options.getMember?.('tag') ?? (user.id === interaction.user.id ? interaction.member : null);
      const steamId64 = await getLinkedSteamId(user.id);
      const player = steamId64 ? await ratings.getPlayer(steamId64) : null;
      const recent = player ? await ratings.getRecentDuels(steamId64, 5) : [];
      const seasons = steamId64 && ratings.getSeasonResults ? await ratings.getSeasonResults(steamId64) : [];
      await interaction.editReply({
        ...buildProfileView({
          user: { displayName: member?.displayName ?? user.globalName ?? user.username, username: user.username },
          player,
          recent,
          linked: Boolean(steamId64),
          self: user.id === interaction.user.id,
          title: arena.title,
          season: ratings.currentSeason?.().label,
          seasons,
        }),
        allowedMentions: { parse: [] },
      });
      return;
    }
    await arena.refreshTopThree();
    const status = await arena.getFreshStatus();
    await interaction.editReply({ ...arena.buildView(status), allowedMentions: { parse: [] } });
  },
};

// A próbáknak (scripts/arena-test/elo.js): a nézetek közvetlenül.
module.exports.buildProfileView = buildProfileView;
module.exports.buildLeaderboardView = buildLeaderboardView;
